/**
 * 5 桶幂等 Token 账本（借鉴 SurfCore kernel/support/ledger.js）
 * ============================================================================
 * 1. 统一归一 OpenAI / DeepSeek / Anthropic 各种 usage 字段为五桶：
 *    cacheMiss / cacheHit / cacheWrite / output / reasoning
 * 2. 同一 (sessionId, turn, step, retry) 按单调递增 seq 幂等更新，防止重连旧采样覆盖缩水
 * 3. reasoning 仅用于展示，不重复计入计费总量（供应商 output 通常已包含）
 */

export const TOKEN_BUCKET_KEYS = Object.freeze(['cacheMiss', 'cacheHit', 'cacheWrite', 'output', 'reasoning'])

function intOf(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0
}

export function normalizeUsage(usage) {
  if (!usage || typeof usage !== 'object') {
    return { cacheMiss: 0, cacheHit: 0, cacheWrite: 0, output: 0, reasoning: 0 }
  }
  const cacheHit = intOf(
    usage.cacheHit ?? usage.cacheReadTokens ?? usage.prompt_cache_hit_tokens ?? usage.prompt_tokens_details?.cached_tokens
  )
  const explicitMiss = usage.cacheMiss ?? usage.uncachedInputTokens ?? usage.inputTokens ?? usage.prompt_cache_miss_tokens
  const prompt = Number(usage.prompt_tokens ?? usage.input_tokens)
  const cacheMiss = explicitMiss !== undefined
    ? intOf(explicitMiss)
    : (Number.isFinite(prompt) ? Math.max(0, Math.round(prompt) - cacheHit) : 0)

  return {
    cacheMiss,
    cacheHit,
    cacheWrite: intOf(usage.cacheWrite ?? usage.cacheWriteTokens ?? usage.prompt_cache_write_tokens),
    output: intOf(usage.output ?? usage.outputTokens ?? usage.completion_tokens ?? usage.output_tokens),
    reasoning: intOf(usage.reasoning ?? usage.reasoningTokens ?? usage.completion_tokens_details?.reasoning_tokens),
  }
}

export function totalTokensOf(buckets) {
  return (buckets?.cacheMiss ?? 0) + (buckets?.cacheHit ?? 0) + (buckets?.cacheWrite ?? 0) + (buckets?.output ?? 0)
}

export function createTokenLedger({ now = () => Date.now(), maxSamples = 2000 } = {}) {
  const samples = new Map()
  let autoSeq = 0

  function trimSamples() {
    if (samples.size <= maxSamples) return
    const rows = [...samples.values()].sort((a, b) => a.at - b.at)
    for (const r of rows.slice(0, samples.size - maxSamples)) {
      samples.delete(r.key)
    }
  }

  return {
    ingest({
      sessionId = 'dafeiyu',
      turn = 0,
      step = 0,
      retry = 0,
      model = 'unknown',
      at = now(),
      usage,
      seq,
      ttftMs = 0,
      latencyMs = 0,
    } = {}) {
      const buckets = normalizeUsage(usage)
      const total = totalTokensOf(buckets)
      if (total <= 0 && buckets.reasoning <= 0) return null

      const key = `${sessionId}|${turn}|${step}|${retry}`
      const effectiveSeq = Number.isFinite(Number(seq)) ? Number(seq) : ++autoSeq
      const prev = samples.get(key)
      if (prev && effectiveSeq <= prev.seq) {
        return prev
      }

      const entry = {
        key,
        sessionId: String(sessionId),
        model: String(model || 'unknown'),
        seq: effectiveSeq,
        buckets,
        total,
        ttftMs: Math.max(0, Math.round(Number(ttftMs) || 0)),
        latencyMs: Math.max(0, Math.round(Number(latencyMs) || 0)),
        at: Number(at) || now(),
      }
      samples.set(key, entry)
      trimSamples()
      return entry
    },

    summary({ sinceMs = 0 } = {}) {
      const totals = { cacheMiss: 0, cacheHit: 0, cacheWrite: 0, output: 0, reasoning: 0 }
      const byModel = {}
      let count = 0
      let ttftSum = 0
      let ttftCount = 0

      for (const s of samples.values()) {
        if (sinceMs > 0 && s.at < sinceMs) continue
        count += 1
        for (const k of TOKEN_BUCKET_KEYS) totals[k] += s.buckets[k]
        if (s.ttftMs > 0) {
          ttftSum += s.ttftMs
          ttftCount += 1
        }
        if (!byModel[s.model]) {
          byModel[s.model] = { calls: 0, totalTokens: 0, cacheHit: 0, output: 0 }
        }
        byModel[s.model].calls += 1
        byModel[s.model].totalTokens += s.total
        byModel[s.model].cacheHit += s.buckets.cacheHit
        byModel[s.model].output += s.buckets.output
      }

      const promptTotal = totals.cacheMiss + totals.cacheHit + totals.cacheWrite
      const cacheHitRate = promptTotal > 0 ? Number(((totals.cacheHit / promptTotal) * 100).toFixed(1)) : 0

      return {
        calls: count,
        buckets: totals,
        totalTokens: totalTokensOf(totals),
        cacheHitRate,
        avgTtftMs: ttftCount > 0 ? Math.round(ttftSum / ttftCount) : 0,
        byModel,
        recent: [...samples.values()]
          .sort((a, b) => b.at - a.at)
          .slice(0, 20)
          .map(({ key, ...rest }) => rest),
      }
    },

    clear() {
      samples.clear()
    },
  }
}
