/**
 * 本地 Laya System-1 快速决策客户端（对接 /opt/laya-decide :11436）
 * ============================================================================
 * 灵感来源：NandhaKishorM/laya（mmBERT-base INT8 ONNX，~10-25ms CPU 决策）
 * 特点：
 *   1. 纯零依赖 fetch + 严格超时（默认 1200ms，适配 aarch64 CPU 实测 180~450ms）+ 60 秒熔断器；
 *   2. 服务未启动或不可达时静默降级返回 null，绝不阻塞主流程；
 *   3. 当 Laya RL-Agent 输出高置信度且 escalate_probability <= 0.45 时直接采纳 System-1 决策
 *      （如群聊 4 路仲裁 reply / react_emoji / wait_more / silent），不确定时平滑升级到 System-2 LLM。
 */

import { assertSafeProviderUrl } from './shared/net-safe.mjs'

const VALID_GROUP_CHOICES = new Set(['reply', 'react_emoji', 'wait_more', 'silent'])

export function createLayaGate({
  endpoint = process.env.LAYA_DECIDE_URL || 'http://127.0.0.1:11436',
  timeoutMs = 1200,
  cooldownMs = 60000,
  failThreshold = 2,
  now = () => Date.now(),
  fetchImpl = globalThis.fetch,
} = {}) {
  const baseUrl = String(endpoint || 'http://127.0.0.1:11436').replace(/\/+$/, '')
  const circuits = new Map() // targetBase -> { failures, openUntil }

  function getCircuit(target) {
    let c = circuits.get(target)
    if (!c) {
      c = { failures: 0, openUntil: 0 }
      circuits.set(target, c)
    }
    return c
  }

  function recordFail(target, immediate = false) {
    const c = getCircuit(target)
    c.failures += 1
    if (immediate || c.failures >= Math.max(1, Number(failThreshold) || 2)) {
      c.openUntil = now() + cooldownMs
    }
  }

  async function querySystemOne(state, questions, { endpoint: overrideEndpoint = '', timeoutMs: overrideTimeout = 0 } = {}) {
    if (typeof fetchImpl !== 'function') return null
    const targetBase = String(overrideEndpoint || baseUrl || 'http://127.0.0.1:11436').trim().replace(/\/+$/, '')
    try { assertSafeProviderUrl(targetBase, { allowLocalhost: true, allowPrivateLan: true }) } catch { return null }
    const circuit = getCircuit(targetBase)
    const t = now()
    if (t < circuit.openUntil) return null

    const effTimeout = Math.max(100, Number(overrideTimeout || timeoutMs) || 1200)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), effTimeout)
    timer.unref?.()
    try {
      const resp = await fetchImpl(`${targetBase}/v1/system_one`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state: String(state || '').slice(0, 1800), questions }),
        redirect: 'error',
        signal: controller.signal,
      })
      if (!resp.ok) {
        recordFail(targetBase, false)
        return null
      }
      const data = await resp.json()
      circuit.failures = 0
      circuit.openUntil = 0
      return data
    } catch (err) {
      const isTimeout = err?.name === 'AbortError' || /abort|timeout/i.test(String(err?.message || ''))
      recordFail(targetBase, !isTimeout)
      return null
    } finally {
      clearTimeout(timer)
    }
  }

  /**
   * 群聊轻 PFC 4 路快速仲裁（reply | react_emoji | wait_more | silent）
   * 仅在 System-1 置信度足够高且未要求 escalate 时直接定锤；否则返回 null 交给 System-2 LLM。
   */
  async function arbitrateGroup({
    transcript = '',
    roleName = '大肥鱼',
    inActiveWindow = false,
    minConfidence = 0.72,
    maxEscalateProb = 0.45,
    endpoint = '',
    timeoutMs: overrideTimeout = 0,
  } = {}) {
    if (!transcript) return null
    const state = `角色名：${roleName}\n状态：${inActiveWindow ? '在场活跃聊天' : '离场旁听潜水'}\n最近群聊：\n${transcript}`
    const res = await querySystemOne(state, {
      action: {
        type: 'choice',
        instructions: 'Decide the most natural social action for the AI companion in this group chat.',
        criteria: {
          reply: 'Join or continue the conversation naturally because the topic invites participation or responds to the bot',
          react_emoji: 'The message is funny, cute, or expressive enough for a quick emoji reaction without sending text',
          wait_more: 'Users are still mid-thought or in a 1-on-1 Q&A, wait quietly for more context',
          silent: 'Unrelated, spam, pure filler like ok/haha, or inappropriate to interrupt',
        },
      },
    }, { endpoint, timeoutMs: overrideTimeout })
    const ans = res?.answers?.action
    if (!ans || !VALID_GROUP_CHOICES.has(ans.choice)) return null
    const conf = Number(ans.answer_confidence ?? ans.confidence ?? NaN)
    const esc = Number(ans.rl_agent?.escalate_probability ?? 0)
    if (!Number.isFinite(conf) || !Number.isFinite(esc) || conf < minConfidence || esc > maxEscalateProb) {
      return { escalate: true, choice: ans.choice, confidence: Number.isFinite(conf) ? conf : 0, escalateProbability: Number.isFinite(esc) ? esc : 1, latencyMs: res.latency_ms }
    }
    const strategy = ans.choice === 'reply' ? (inActiveWindow ? 'stay' : 'chime') : ans.choice
    return {
      escalate: false,
      reply: ans.choice === 'reply',
      strategy,
      reason: `laya_s1(${ans.choice},${conf.toFixed(2)})`,
      contextNote: '',
      confidence: conf,
      latencyMs: res.latency_ms,
    }
  }

  return {
    querySystemOne,
    arbitrateGroup,
    isCircuitOpen: (ep = '') => now() < getCircuit(String(ep || baseUrl).trim().replace(/\/+$/, '')).openUntil,
    resetCircuit: (ep = '') => {
      if (ep) circuits.delete(String(ep).trim().replace(/\/+$/, ''))
      else circuits.clear()
    },
  }
}
