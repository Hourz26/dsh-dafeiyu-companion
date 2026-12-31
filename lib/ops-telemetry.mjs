/**
 * Tier 4 运维哨兵与精确成本核算（借鉴 AstrBot private_companion kv_prefix_drift_guard + SurfCore prices.js）
 * ============================================================================
 *   - P92 createKvDriftSentinel：<0.05ms SHA-256 监测同日静态系统前缀意外漂移，精准定位破坏 Prompt Cache 的元凶
 *   - S45 estimateTokenCostCny：结合中国法定节假日与北京时间峰谷时段（工作日 9-12/14-18）精确算人民币账单与缓存省费额
 *   - S44 createAlertDeduper：高频告警状态跃迁去重，防止错误刷爆日志
 */

import { createHash } from 'node:crypto'
import { getCnWorkdayInfo } from './life-rhythm.mjs'

/**
 * 1. P92：KV-Cache 静态前缀漂移哨兵
 */
export function createKvDriftSentinel({ maxEvents = 40, now = () => Date.now() } = {}) {
  const baseline = new Map() // `${sessionId}::${date}` -> { hash, preview, length, firstSeenAt }
  const drifts = []

  function dateKeyOf(t) {
    const d = new Date(t + 8 * 3600000)
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`
  }

  function firstDiffLine(a, b) {
    const la = String(a || '').split('\n')
    const lb = String(b || '').split('\n')
    const max = Math.max(la.length, lb.length)
    for (let i = 0; i < max; i++) {
      if ((la[i] || '') !== (lb[i] || '')) {
        return { lineNo: i + 1, prev: String(la[i] || '').slice(0, 60), next: String(lb[i] || '').slice(0, 60) }
      }
    }
    return { lineNo: 0, prev: '', next: '' }
  }

  return {
    observe(sessionId, staticPrefixText = '', at = now()) {
      const sid = String(sessionId || 'global')
      const text = String(staticPrefixText || '')
      if (!text) return { drifted: false }
      const key = `${sid}::${dateKeyOf(at)}`
      const hash = createHash('sha256').update(text).digest('hex').slice(0, 16)
      const prev = baseline.get(key)
      if (!prev) {
        baseline.set(key, { hash, text, length: text.length, firstSeenAt: at })
        if (baseline.size > 128) baseline.delete(baseline.keys().next().value)
        return { drifted: false, hash }
      }
      if (prev.hash === hash) {
        return { drifted: false, hash }
      }
      const diff = firstDiffLine(prev.text, text)
      const evt = {
        sessionId: sid,
        at,
        prevHash: prev.hash,
        nextHash: hash,
        prevLen: prev.length,
        nextLen: text.length,
        diffLine: diff.lineNo,
        diffPreview: diff.next || diff.prev,
      }
      drifts.push(evt)
      if (drifts.length > maxEvents) drifts.shift()
      baseline.set(key, { hash, text, length: text.length, firstSeenAt: prev.firstSeenAt })
      return { drifted: true, event: evt }
    },

    summary() {
      return {
        trackedSessions: baseline.size,
        driftCount: drifts.length,
        healthy: drifts.length === 0,
        recentDrifts: drifts.slice(-10).reverse(),
      }
    },
  }
}

/**
 * 2. S45：结合中国法定节假日与北京时间峰谷时段的 5 桶人民币成本估算
 * 默认参考 DeepSeek 官方标准价（元 / 百万 tokens）：
 *   cacheMiss=2.0, cacheHit=0.2, cacheWrite=2.0, output=3.0, reasoning=3.0
 * 夜间谷时（北京时间 00:30~08:30）享受 0.5x 折价。
 */
export function isOffPeakBeijing(nowMs = Date.now()) {
  const local = new Date(nowMs + 8 * 3600000)
  const mins = local.getUTCHours() * 60 + local.getUTCMinutes()
  return mins >= 30 && mins < 8 * 60 + 30
}

export function isPeakWorkHourBeijing(nowMs = Date.now()) {
  const local = new Date(nowMs + 8 * 3600000)
  const dateStr = `${local.getUTCFullYear()}-${String(local.getUTCMonth() + 1).padStart(2, '0')}-${String(local.getUTCDate()).padStart(2, '0')}`
  const wd = getCnWorkdayInfo(dateStr)
  if (wd.isRestDay) return false
  const h = local.getUTCHours()
  return (h >= 9 && h < 12) || (h >= 14 && h < 18)
}

export function estimateTokenCostCny(ledgerSummary = {}, {
  nowMs = Date.now(),
  pricesPerMillion = { cacheMiss: 2.0, cacheHit: 0.2, cacheWrite: 2.0, output: 3.0, reasoning: 3.0 },
  includeReasoningSeparately = false,
} = {}) {
  const M = 1_000_000
  const miss = Number(ledgerSummary.cacheMiss || 0)
  const hit = Number(ledgerSummary.cacheHit || 0)
  const write = Number(ledgerSummary.cacheWrite || 0)
  const out = Number(ledgerSummary.output || 0)
  const reas = Number(ledgerSummary.reasoning || 0)
  // DeepSeek/OpenAI 的 output 已包含 reasoning_tokens，默认仅当 output===0 或显式开启时额外计费
  const billedOut = includeReasoningSeparately ? (out + reas) : Math.max(out, reas)

  const offPeak = isOffPeakBeijing(nowMs)
  const factor = offPeak ? 0.5 : 1.0
  const actualCny = (
    (miss / M) * pricesPerMillion.cacheMiss +
    (hit / M) * pricesPerMillion.cacheHit +
    (write / M) * pricesPerMillion.cacheWrite +
    (billedOut / M) * pricesPerMillion.output
  ) * factor

  // 若无 Prompt Cache，cacheHit 全部按 cacheMiss 计费，差值即为缓存省下的真金白银
  const savedByCacheCny = ((hit / M) * Math.max(0, pricesPerMillion.cacheMiss - pricesPerMillion.cacheHit)) * factor
  const roundedActual = Number(actualCny.toFixed(4))

  return {
    actualCny: roundedActual,
    totalCny: roundedActual,
    savedByCacheCny: Number(savedByCacheCny.toFixed(4)),
    periodLabel: offPeak ? '夜间谷时 (0.5x)' : (isPeakWorkHourBeijing(nowMs) ? '工作日高峰' : '平段'),
  }
}

/**
 * 3. S44：高频错误告警状态跃迁去重（同类错误连续触发只报一次，恢复正常后重置）
 */
export function createAlertDeduper() {
  const activeState = new Map() // channel -> lastErrorCode

  return {
    shouldEmit(channel, errorCode = 'ok') {
      const k = String(channel || 'default')
      const code = String(errorCode || 'ok')
      const prev = activeState.get(k) || 'ok'
      if (prev === code) return false
      activeState.set(k, code)
      return code !== 'ok'
    },
    reset(channel) {
      activeState.set(String(channel || 'default'), 'ok')
    },
  }
}
