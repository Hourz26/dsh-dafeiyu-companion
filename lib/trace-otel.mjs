/**
 * 轻量级 SQLite OTel Span 瀑布流链路追踪器（借鉴 Langfuse / OpenTelemetry）
 * ============================================================================
 * 零第三方依赖，将单轮对话、记忆召回、PPR、LLM 流式推理与工具调用记录为父子 Span 瀑布树，
 * 自动滚动保留最近 500 条 Span，方便在小屋面板做毫秒级延迟与缓存归因排查。
 */

import crypto from 'node:crypto'
import { redactSensitiveText } from './chat-polish.mjs'

function redactAttrValues(obj) {
  if (!obj || typeof obj !== 'object') return {}
  const out = {}
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === 'string') out[k] = redactSensitiveText(v).slice(0, 300)
    else if (typeof v === 'number' || typeof v === 'boolean' || v === null) out[k] = v
    else {
      try { out[k] = redactSensitiveText(JSON.stringify(v)).slice(0, 300) } catch {}
    }
  }
  return out
}

const OTEL_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS otel_spans (
  span_id TEXT PRIMARY KEY,
  trace_id TEXT NOT NULL,
  parent_span_id TEXT,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ok',
  error TEXT NOT NULL DEFAULT '',
  start_ms INTEGER NOT NULL,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  attrs_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_otel_spans_trace ON otel_spans (trace_id, start_ms ASC);
CREATE INDEX IF NOT EXISTS idx_otel_spans_time ON otel_spans (start_ms DESC);
`

export function createOtelTracer({ store = null, now = () => Date.now(), maxSpans = 500 } = {}) {
  const memSpans = []
  let dbReady = false
  let writeCount = 0

  function initDb() {
    if (!store?.db) return false
    if (dbReady) return true
    try {
      store.db.exec(OTEL_SCHEMA_SQL)
      dbReady = true
      return true
    } catch {
      return false
    }
  }

  initDb()

  function saveSpan(span) {
    memSpans.push(span)
    if (memSpans.length > maxSpans) memSpans.splice(0, memSpans.length - maxSpans)
    if (initDb()) {
      try {
        store.db
          .prepare(
            `INSERT OR REPLACE INTO otel_spans
             (span_id, trace_id, parent_span_id, name, status, error, start_ms, duration_ms, attrs_json)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            span.spanId,
            span.traceId,
            span.parentSpanId || null,
            span.name,
            span.status,
            span.error,
            span.startMs,
            span.durationMs,
            JSON.stringify(span.attrs || {})
          )
        writeCount += 1
        if (writeCount % 50 === 0) {
          store.db
            .prepare(
              `DELETE FROM otel_spans WHERE span_id NOT IN (
                SELECT span_id FROM otel_spans ORDER BY start_ms DESC LIMIT ?
              )`
            )
            .run(Math.max(100, Number(maxSpans) || 500))
        }
      } catch {}
    }
  }

  function startSpan({
    traceId = '',
    parentSpanId = null,
    name = 'span',
    attrs = {},
    startMs: customStartMs = null,
  } = {}) {
    const tid = String(traceId || `trc_${crypto.randomBytes(6).toString('hex')}`)
    const sid = `spn_${crypto.randomBytes(5).toString('hex')}`
    const startMs = Number.isFinite(Number(customStartMs)) && Number(customStartMs) > 0
      ? Math.round(Number(customStartMs))
      : now()
    const mergedAttrs = { ...(attrs || {}) }
    let ended = false

    return {
      traceId: tid,
      spanId: sid,
      parentSpanId: parentSpanId || null,
      setAttr(k, v) {
        if (k) mergedAttrs[String(k)] = v
      },
      end({ status = 'ok', error = '', attrs: endAttrs = null } = {}) {
        if (ended) return null
        ended = true
        if (endAttrs && typeof endAttrs === 'object') Object.assign(mergedAttrs, endAttrs)
        const durationMs = Math.max(0, Math.round(now() - startMs))
        const span = {
          spanId: sid,
          traceId: tid,
          parentSpanId: parentSpanId || null,
          name: String(name || 'span').slice(0, 64),
          status: status === 'error' ? 'error' : 'ok',
          error: redactSensitiveText(String(error || '')).slice(0, 200),
          startMs,
          durationMs,
          attrs: redactAttrValues(mergedAttrs),
        }
        saveSpan(span)
        return span
      },
    }
  }

  function listTraces({ limit = 20 } = {}) {
    const cap = Math.max(1, Math.min(50, Number(limit) || 20))
    let rows = []
    if (initDb()) {
      try {
        const traceIds = store.db
          .prepare('SELECT trace_id FROM otel_spans GROUP BY trace_id ORDER BY MAX(start_ms) DESC LIMIT ?')
          .all(cap)
          .map((r) => r.trace_id)
        if (traceIds.length) {
          const ph = traceIds.map(() => '?').join(', ')
          rows = store.db
            .prepare(`SELECT * FROM otel_spans WHERE trace_id IN (${ph}) ORDER BY start_ms ASC`)
            .all(...traceIds)
            .map((r) => ({
              spanId: r.span_id,
              traceId: r.trace_id,
              parentSpanId: r.parent_span_id || null,
              name: r.name,
              status: r.status,
              error: r.error || '',
              startMs: Number(r.start_ms || 0),
              durationMs: Number(r.duration_ms || 0),
              attrs: (() => { try { return JSON.parse(r.attrs_json || '{}') } catch { return {} } })(),
            }))
        }
      } catch {}
    }
    if (!rows.length && memSpans.length) {
      rows = memSpans.slice().reverse()
    }

    const byTrace = new Map()
    for (const sp of rows) {
      let grp = byTrace.get(sp.traceId)
      if (!grp) {
        grp = { traceId: sp.traceId, startMs: sp.startMs, totalDurationMs: 0, status: 'ok', spans: [] }
        byTrace.set(sp.traceId, grp)
      }
      grp.spans.push(sp)
      if (sp.startMs < grp.startMs) grp.startMs = sp.startMs
      if (sp.status === 'error') grp.status = 'error'
    }

    const out = []
    for (const grp of byTrace.values()) {
      grp.spans.sort((a, b) => a.startMs - b.startMs)
      const maxEnd = grp.spans.reduce((mx, s) => Math.max(mx, s.startMs + s.durationMs), grp.startMs)
      grp.totalDurationMs = Math.max(0, maxEnd - grp.startMs)
      grp.rootName = grp.spans.find((s) => !s.parentSpanId)?.name || grp.spans[0]?.name || 'trace'
      out.push(grp)
    }
    out.sort((a, b) => b.startMs - a.startMs)
    return out.slice(0, Math.max(1, Math.min(50, Number(limit) || 20)))
  }

  return {
    startSpan,
    listTraces,
  }
}
