/**
 * 5 桶幂等 Token 账本（借鉴 SurfCore kernel/support/ledger.js，支持 SQLite 持久化）
 * ============================================================================
 * 1. 统一归一 OpenAI / DeepSeek / Anthropic 各种 usage 字段为五桶：
 *    cacheMiss / cacheHit / cacheWrite / output / reasoning
 * 2. 同一 (sessionId, turn, step, retry) 按单调递增 seq 幂等更新，防止重连旧采样覆盖缩水
 * 3. reasoning 仅用于展示，不重复计入计费总量（供应商 output 通常已包含）
 * 4. 传入 store 时自动落盘至 token_ledger_samples 表，服务重启不丢失当日/历史消耗账本
 */

export const TOKEN_BUCKET_KEYS = Object.freeze(['cacheMiss', 'cacheHit', 'cacheWrite', 'output', 'reasoning'])

const LEDGER_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS token_ledger_samples (
  sample_key TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  model TEXT NOT NULL,
  seq INTEGER NOT NULL,
  cache_miss INTEGER NOT NULL DEFAULT 0,
  cache_hit INTEGER NOT NULL DEFAULT 0,
  cache_write INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  reasoning_tokens INTEGER NOT NULL DEFAULT 0,
  total_tokens INTEGER NOT NULL DEFAULT 0,
  ttft_ms INTEGER NOT NULL DEFAULT 0,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_token_ledger_time ON token_ledger_samples (created_at DESC);
`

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
  const explicitMiss = usage.cacheMiss ?? usage.uncachedInputTokens ?? usage.prompt_cache_miss_tokens
  const prompt = Number(usage.prompt_tokens ?? usage.input_tokens ?? usage.inputTokens)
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

export function createTokenLedger({ store = null, now = () => Date.now(), maxSamples = 2000 } = {}) {
  const samples = new Map()
  let autoSeq = 0
  let writeCount = 0
  let dbReady = false

  function initDb() {
    if (!store?.db) return false
    if (dbReady) return true
    try {
      store.db.exec(LEDGER_SCHEMA_SQL)
      dbReady = true
      const rows = store.db
        .prepare('SELECT * FROM token_ledger_samples ORDER BY created_at DESC LIMIT ?')
        .all(Math.max(50, Number(maxSamples) || 2000))
      for (const r of rows) {
        samples.set(r.sample_key, {
          key: r.sample_key,
          sessionId: r.session_id,
          model: r.model,
          seq: Number(r.seq || 0),
          buckets: {
            cacheMiss: Number(r.cache_miss || 0),
            cacheHit: Number(r.cache_hit || 0),
            cacheWrite: Number(r.cache_write || 0),
            output: Number(r.output_tokens || 0),
            reasoning: Number(r.reasoning_tokens || 0),
          },
          total: Number(r.total_tokens || 0),
          ttftMs: Number(r.ttft_ms || 0),
          latencyMs: Number(r.latency_ms || 0),
          at: Number(r.created_at || 0),
        })
        if (Number(r.seq || 0) > autoSeq) autoSeq = Number(r.seq || 0)
      }
      return true
    } catch {
      return false
    }
  }

  initDb()

  function persistEntry(entry) {
    if (!initDb()) return
    try {
      store.db
        .prepare(
          `INSERT INTO token_ledger_samples
           (sample_key, session_id, model, seq, cache_miss, cache_hit, cache_write, output_tokens, reasoning_tokens, total_tokens, ttft_ms, latency_ms, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(sample_key) DO UPDATE SET
             seq = excluded.seq,
             cache_miss = excluded.cache_miss,
             cache_hit = excluded.cache_hit,
             cache_write = excluded.cache_write,
             output_tokens = excluded.output_tokens,
             reasoning_tokens = excluded.reasoning_tokens,
             total_tokens = excluded.total_tokens,
             ttft_ms = excluded.ttft_ms,
             latency_ms = excluded.latency_ms,
             created_at = excluded.created_at`
        )
        .run(
          entry.key,
          entry.sessionId,
          entry.model,
          entry.seq,
          entry.buckets.cacheMiss,
          entry.buckets.cacheHit,
          entry.buckets.cacheWrite,
          entry.buckets.output,
          entry.buckets.reasoning,
          entry.total,
          entry.ttftMs,
          entry.latencyMs,
          entry.at
        )
      // 每写入 50 次滚动裁剪超过 14 天的旧采样（用独立 writeCount 避免满容后每次写入都 DELETE）
      writeCount += 1
      if (writeCount % 50 === 0) {
        const cutoff = now() - 14 * 86400000
        store.db.prepare('DELETE FROM token_ledger_samples WHERE created_at < ?').run(cutoff)
      }
    } catch {}
  }

  function trimSamples() {
    while (samples.size > maxSamples) {
      const oldestKey = samples.keys().next().value
      if (oldestKey === undefined) break
      samples.delete(oldestKey)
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
      samples.delete(key)
      samples.set(key, entry)
      trimSamples()
      persistEntry(entry)
      return entry
    },

    summary({ sinceMs = 0 } = {}) {
      initDb()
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
      if (initDb()) {
        try { store.db.exec('DELETE FROM token_ledger_samples;') } catch {}
      }
    },
  }
}
