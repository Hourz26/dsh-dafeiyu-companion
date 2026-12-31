/**
 * 声明式条件反射 + 分级动作闸门（借鉴 SurfCore kernel/reflex/policy.js & kernel/gates/persona-consent.js）
 * ============================================================================
 * 1. 条件反射（level 2.5）：纯声明式 JSON 规则（eq / in / range），不执行代码、不调模型，毫秒级硬拦截
 * 2. 一级高危闸门（level 1）：规则闸门 + 独立人格/二次确认双签，均同意才放行
 * 3. 全程不往主聊天 System Prompt 注入任何字符，并保留最近审计日志供排查
 */

const FORBIDDEN_KEYS = new Set(['constructor', 'prototype', '__proto__'])

const isPlainObj = v => {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return false
  const proto = Object.getPrototypeOf(v)
  return proto === Object.prototype || proto === null
}
const isValidId = v => typeof v === 'string' && /^[a-z][a-z0-9._-]{0,95}$/.test(v)
const isScalar = v => typeof v === 'boolean' || (typeof v === 'string' && v.length <= 2000) || (typeof v === 'number' && Number.isFinite(v) && !Object.is(v, -0))

function validConditions(list) {
  return Array.isArray(list) && list.length <= 32 && list.every(c => {
    if (!isPlainObj(c) || !Array.isArray(c.path) || c.path.length < 2 || c.path.length > 10) return false
    if (!['scope', 'parameters'].includes(c.path[0])) return false
    if (c.path.some(k => typeof k !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(k) || FORBIDDEN_KEYS.has(k))) return false
    if (c.op === 'eq') return isScalar(c.value)
    if (c.op === 'in') return Array.isArray(c.values) && c.values.length > 0 && c.values.length <= 64 && c.values.every(isScalar)
    if (c.op === 'range') return typeof c.min === 'number' && typeof c.max === 'number' && Number.isFinite(c.min) && Number.isFinite(c.max) && c.min <= c.max
    return false
  })
}

export function validReflexPolicy(policy) {
  if (!isPlainObj(policy)) return false
  if (policy.schema !== 'dafeiyu.reflex-policy/1') return false
  if (!['allow', 'deny'].includes(policy.otherwise)) return false
  if (!Array.isArray(policy.arcs) || !policy.arcs.length || policy.arcs.length > 32) return false
  const ids = new Set()
  return policy.arcs.every(a => {
    if (!isPlainObj(a) || !isValidId(a.id) || ids.has(a.id)) return false
    if (!validConditions(a.scope) || !validConditions(a.when)) return false
    if (!['allow', 'deny'].includes(a.decision)) return false
    ids.add(a.id)
    return true
  })
}

function matchConditions(list, request) {
  let unknown = false
  for (const c of list) {
    let value = request
    for (const k of c.path) {
      const desc = isPlainObj(value) ? Object.getOwnPropertyDescriptor(value, k) : null
      value = desc && Object.hasOwn(desc, 'value') ? desc.value : undefined
    }
    if (value === undefined) {
      unknown = true
      continue
    }
    const ok = c.op === 'eq'
      ? value === c.value
      : c.op === 'in'
        ? c.values.some(v => v === value)
        : typeof value === 'number' && Number.isFinite(value) && value >= c.min && value <= c.max
    if (!ok) return false
  }
  return unknown ? null : true
}

export function evaluateReflexPolicy(policy, request = {}) {
  if (!validReflexPolicy(policy)) {
    return { decision: 'fault', code: 'reflex.policy.invalid', checks: [] }
  }
  for (const arc of policy.arcs) {
    const scopeRes = matchConditions(arc.scope, request)
    // scope 不匹配或缺少该 arc 限定的可选作用域字段时，跳过该 arc 而不是全局报错拦截所有动作
    if (scopeRes === false || scopeRes === null) continue
    const whenRes = matchConditions(arc.when, request)
    if (whenRes === null) return { decision: 'fault', code: 'reflex.context.missing', checks: [arc.id] }
    if (whenRes) return { decision: arc.decision, code: 'reflex.matched', checks: [arc.id] }
  }
  return { decision: policy.otherwise, code: 'reflex.unmatched', checks: [] }
}

/**
 * 统一动作闸门：先跑零成本声明式反射弧，高危一级动作再可选走独立人格/二次确认双签
 */
export function createActionGate({ getPolicy = null, askConsent = null, now = () => Date.now(), maxAudit = 100 } = {}) {
  const audit = []

  function record(entry) {
    audit.push({ ...entry, at: now() })
    if (audit.length > maxAudit) audit.shift()
  }

  return {
    async evaluate({ domain = 'unknown', action = '', scope = {}, parameters = {}, level = 2, description = '' } = {}) {
      const request = {
        scope: { domain, action, ...scope },
        parameters: { ...parameters },
      }

      const policy = typeof getPolicy === 'function' ? getPolicy(domain) : null
      if (policy) {
        const reflex = evaluateReflexPolicy(policy, request)
        if (reflex.decision === 'deny' || reflex.decision === 'fault') {
          const out = {
            allow: false,
            decision: reflex.decision,
            stage: 'reflex',
            code: reflex.code,
            checks: reflex.checks,
            reason: reflex.decision === 'deny'
              ? `触发条件反射拦截(${reflex.checks.join(',') || 'default'})`
              : `条件反射策略校验未通过(${reflex.code})`,
          }
          record({ domain, action, level, ...out })
          return out
        }
      }

      // 一级高危动作：可选二次人格/管家确认（独立小回合严格 JSON 判定，不污染主会话）
      if (level === 1 && typeof askConsent === 'function') {
        try {
          const verdict = await askConsent({ domain, action, scope: request.scope, parameters: request.parameters, description })
          if (verdict?.decision !== 'allow') {
            const out = {
              allow: false,
              decision: verdict?.decision || 'deny',
              stage: 'consent',
              code: 'gate.consent.denied',
              reason: verdict?.reason || '高危动作未通过独立双签确认',
            }
            record({ domain, action, level, ...out })
            return out
          }
        } catch (err) {
          const out = {
            allow: false,
            decision: 'fault',
            stage: 'consent',
            code: 'gate.consent.error',
            reason: `双签确认异常：${String(err?.message || err)}`,
          }
          record({ domain, action, level, ...out })
          return out
        }
      }

      const out = { allow: true, decision: 'allow', stage: 'passed', code: 'gate.allowed', reason: 'ok' }
      record({ domain, action, level, ...out })
      return out
    },

    getAuditLog(limit = 30) {
      return audit.slice(-Math.max(1, Number(limit) || 30))
    },

    clearAudit() {
      audit.length = 0
    },
  }
}
