/**
 * Lossless-Claw (LCM) 无损压缩 DAG 存储引擎
 * ============================================================================
 * 灵感来源：Martian-Engineering/lossless-claw
 * 核心思想：
 *   1. 每次上下文压缩不仅生成摘要，还把完整原始 transcript 无损持久化为不可变 Level-0 叶子节点；
 *   2. 同会话每累积 >=4 个未归并叶子节点，自动生成 1 个 Level-1 摘要汇聚节点，形成分层 DAG；
 *   3. 配套 SQLite FTS5 trigram 全文索引，支持模型通过 dafeiyu_memory_grep / dafeiyu_memory_expand
 *      随时按关键词反查数天/数周前的压缩原话，实现“压缩但永不真正遗忘”并保护 KV-Cache 前缀只追加。
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { safeJsonParse } from './shared/vector-text.mjs'

const DAG_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS compaction_nodes (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  level INTEGER NOT NULL DEFAULT 0,
  parent_id TEXT,
  children_json TEXT NOT NULL DEFAULT '[]',
  turn_count INTEGER NOT NULL DEFAULT 0,
  summary_l0 TEXT NOT NULL DEFAULT '',
  summary_l1 TEXT NOT NULL DEFAULT '',
  raw_transcript TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_compaction_nodes_sess
  ON compaction_nodes (session_id, level, created_at DESC);
`

/** 从完整交接摘要生成 L0 一句话概览（<=160字，无断词） */
export function buildL0Abstract(summaryText = '', maxChars = 160) {
  const lines = String(summaryText || '')
    .split(/\r?\n/)
    .map((l) => l.replace(/^[\s#*\-•\d.、]+/, '').trim())
    .filter((l) => l.length >= 4 && !/^\[归档节点/.test(l))
  if (!lines.length) return String(summaryText || '').trim().slice(0, maxChars)
  let out = ''
  for (const line of lines) {
    const piece = line.length > 72 ? `${line.slice(0, 71)}…` : line
    if (!out) {
      out = piece
    } else if (out.length + piece.length + 1 <= maxChars) {
      out += `；${piece}`
    } else {
      break
    }
  }
  return out.slice(0, maxChars)
}

function buildSafeFtsExpr(query = '') {
  const parts = String(query || '')
    .replace(/[\x00-\x1f"'`*(){}[\]^~:]/g, ' ')
    .split(/[\s,，。！？!?、;；/\\|+-]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 3)
  if (!parts.length) return ''
  const phrases = []
  for (const p of parts) {
    phrases.push(p.length <= 12 ? p : p.slice(0, 8))
    if (phrases.length >= 6) break
  }
  return phrases.map((p) => `"${p.replace(/"/g, '')}"`).join(' OR ')
}

function extractMatchSnippet(text = '', query = '', maxLen = 180) {
  const raw = String(text || '')
  if (!raw) return ''
  const q = String(query || '').trim()
  const idx = q ? raw.toLowerCase().indexOf(q.toLowerCase()) : -1
  if (idx < 0) return raw.slice(0, maxLen) + (raw.length > maxLen ? '…' : '')
  const start = Math.max(0, idx - 50)
  const end = Math.min(raw.length, start + maxLen)
  return `${start > 0 ? '…' : ''}${raw.slice(start, end)}${end < raw.length ? '…' : ''}`
}

export class CompactionDagStore {
  constructor(dbPath) {
    this.dbPath = dbPath
    this.db = null
    this.ftsEnabled = false
  }

  init() {
    if (this.db) return
    if (this.dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(path.resolve(this.dbPath)), { recursive: true })
    }
    this.db = new DatabaseSync(this.dbPath)
    this.db.exec('PRAGMA journal_mode = WAL;')
    this.db.exec('PRAGMA synchronous = NORMAL;')
    this.db.exec('PRAGMA busy_timeout = 5000;')
    this.db.exec(DAG_SCHEMA_SQL)
    try {
      this.db.exec(
        "CREATE VIRTUAL TABLE IF NOT EXISTS compaction_nodes_fts USING fts5(node_id UNINDEXED, summary_l1, raw_transcript, tokenize='trigram');"
      )
      this.ftsEnabled = true
    } catch {
      this.ftsEnabled = false
    }
  }

  close() {
    if (!this.db) return
    try { this.db.close() } catch {}
    this.db = null
  }

  ensureOpen() {
    if (!this.db) this.init()
  }

  /**
   * 写入一条不可变 Level-0 压缩叶节点；若当前会话未归并叶节点达到 rollupThreshold（默认 4），
   * 自动生成一条 Level-1 DAG 汇总父节点。
   */
  recordLeafNode({
    sessionId,
    summaryText = '',
    rawTranscript = '',
    turnCount = 0,
    rollupThreshold = 4,
    now = Date.now(),
  } = {}) {
    this.ensureOpen()
    const sid = String(sessionId || 'global').trim() || 'global'
    const summaryL1 = String(summaryText || '').trim()
    const transcript = String(rawTranscript || '')
    const summaryL0 = buildL0Abstract(summaryL1)
    const id = `lcm_${crypto.randomBytes(6).toString('hex')}`
    let rollupNode = null

    this.db.exec('BEGIN')
    try {
      this.db
        .prepare(
          `INSERT INTO compaction_nodes
           (id, session_id, level, parent_id, children_json, turn_count, summary_l0, summary_l1, raw_transcript, created_at)
           VALUES (?, ?, 0, NULL, '[]', ?, ?, ?, ?, ?)`
        )
        .run(id, sid, Math.max(0, Number(turnCount) || 0), summaryL0, summaryL1, transcript, now)

      if (this.ftsEnabled) {
        try {
          this.db
            .prepare('INSERT INTO compaction_nodes_fts (node_id, summary_l1, raw_transcript) VALUES (?, ?, ?)')
            .run(id, summaryL1, transcript)
        } catch {}
      }

      if (rollupThreshold >= 2) {
        const orphans = this.db
          .prepare(
            `SELECT id, turn_count, summary_l0, created_at
             FROM compaction_nodes
             WHERE session_id = ? AND level = 0 AND parent_id IS NULL
             ORDER BY created_at ASC`
          )
          .all(sid)
        if (orphans.length >= rollupThreshold) {
          const batch = orphans.slice(0, rollupThreshold)
          const rollupId = `lcm1_${crypto.randomBytes(6).toString('hex')}`
          const childIds = batch.map((b) => b.id)
          const totalTurns = batch.reduce((s, b) => s + Number(b.turn_count || 0), 0)
          const rollupL1 = batch
            .map((b, idx) => `${idx + 1}. [${b.id}] ${b.summary_l0}`)
            .join('\n')
          const rollupL0 = buildL0Abstract(rollupL1, 160)
          this.db
            .prepare(
              `INSERT INTO compaction_nodes
               (id, session_id, level, parent_id, children_json, turn_count, summary_l0, summary_l1, raw_transcript, created_at)
               VALUES (?, ?, 1, NULL, ?, ?, ?, ?, '', ?)`
            )
            .run(rollupId, sid, JSON.stringify(childIds), totalTurns, rollupL0, rollupL1, now + 1)

          const updParent = this.db.prepare('UPDATE compaction_nodes SET parent_id = ? WHERE id = ?')
          for (const cid of childIds) updParent.run(rollupId, cid)

          if (this.ftsEnabled) {
            try {
              this.db
                .prepare('INSERT INTO compaction_nodes_fts (node_id, summary_l1, raw_transcript) VALUES (?, ?, ?)')
                .run(rollupId, rollupL1, '')
            } catch {}
          }
          rollupNode = { id: rollupId, level: 1, children: childIds, summaryL0: rollupL0 }
        }
      }

      // 单会话超过 80 个叶节点时，裁剪最老节点的 raw_transcript（保留 summary_l0/l1）控体积
      const oldLeaves = this.db
        .prepare(
          `SELECT id FROM compaction_nodes
           WHERE session_id = ? AND level = 0 AND raw_transcript != ''
           ORDER BY created_at DESC LIMIT -1 OFFSET 80`
        )
        .all(sid)
      if (oldLeaves.length) {
        const trimStmt = this.db.prepare("UPDATE compaction_nodes SET raw_transcript = '' WHERE id = ?")
        for (const o of oldLeaves) trimStmt.run(o.id)
      }
      this.db.exec('COMMIT')
    } catch (err) {
      try { this.db.exec('ROLLBACK') } catch {}
      throw err
    }

    return {
      id,
      sessionId: sid,
      level: 0,
      summaryL0,
      turnCount: Math.max(0, Number(turnCount) || 0),
      createdAt: now,
      rollupNode,
    }
  }

  /** 按关键词反查历史压缩节点（FTS5 作用域前置过滤并保留 BM25 排序，短词/兜底走安全 LIKE） */
  grep({ sessionId = '', query = '', limit = 8 } = {}) {
    this.ensureOpen()
    const q = String(query || '').replace(/[\x00-\x1f]/g, ' ').trim()
    const cap = Math.max(1, Math.min(20, Number(limit) || 8))
    if (!q) return this.listNodes({ sessionId, limit: cap })

    let matchedRows = []
    const ftsExpr = this.ftsEnabled ? buildSafeFtsExpr(q) : ''
    if (ftsExpr) {
      try {
        const sql = sessionId
          ? `SELECT n.*
             FROM compaction_nodes_fts f
             JOIN compaction_nodes n ON n.id = f.node_id
             WHERE compaction_nodes_fts MATCH ? AND n.session_id = ?
             ORDER BY bm25(compaction_nodes_fts) ASC, n.created_at DESC
             LIMIT ?`
          : `SELECT n.*
             FROM compaction_nodes_fts f
             JOIN compaction_nodes n ON n.id = f.node_id
             WHERE compaction_nodes_fts MATCH ?
             ORDER BY bm25(compaction_nodes_fts) ASC, n.created_at DESC
             LIMIT ?`
        matchedRows = sessionId
          ? this.db.prepare(sql).all(ftsExpr, sessionId, cap)
          : this.db.prepare(sql).all(ftsExpr, cap)
      } catch {}
    }

    if (!matchedRows.length) {
      const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`
      const sql = sessionId
        ? `SELECT * FROM compaction_nodes
           WHERE session_id = ? AND (summary_l1 LIKE ? ESCAPE '\\' OR raw_transcript LIKE ? ESCAPE '\\')
           ORDER BY created_at DESC LIMIT ?`
        : `SELECT * FROM compaction_nodes
           WHERE summary_l1 LIKE ? ESCAPE '\\' OR raw_transcript LIKE ? ESCAPE '\\'
           ORDER BY created_at DESC LIMIT ?`
      matchedRows = sessionId
        ? this.db.prepare(sql).all(sessionId, like, like, cap)
        : this.db.prepare(sql).all(like, like, cap)
    }

    return matchedRows.map((r) => ({
      id: r.id,
      sessionId: r.session_id,
      level: r.level,
      parentId: r.parent_id || null,
      children: safeJsonParse(r.children_json, []),
      turnCount: r.turn_count,
      summaryL0: r.summary_l0,
      snippet: extractMatchSnippet(r.raw_transcript || r.summary_l1, q, 220),
      createdAt: r.created_at,
    }))
  }

  /** 展开指定压缩节点（严格校验 sessionId 隔离，防跨会话读取原文） */
  expand({ nodeId = '', sessionId = '', allowCrossSession = false, offset = 0, maxChars = 3600 } = {}) {
    this.ensureOpen()
    const id = String(nodeId || '').trim()
    if (!id) return { ok: false, error: '请提供压缩归档节点 node_id（可先用 dafeiyu_memory_grep 查找）' }
    const row = this.db.prepare('SELECT * FROM compaction_nodes WHERE id = ?').get(id)
    if (!row) return { ok: false, error: `未找到归档节点 ${id}` }
    if (sessionId && !allowCrossSession && row.session_id !== sessionId) {
      return { ok: false, error: '无权跨会话展开其他会话的归档节点' }
    }

    const childrenIds = safeJsonParse(row.children_json, [])
    let children = []
    if (Array.isArray(childrenIds) && childrenIds.length) {
      const placeholders = childrenIds.map(() => '?').join(', ')
      children = this.db
        .prepare(`SELECT id, level, turn_count, summary_l0, created_at FROM compaction_nodes WHERE id IN (${placeholders}) ORDER BY created_at ASC`)
        .all(...childrenIds)
        .map((c) => ({
          id: c.id,
          level: c.level,
          turnCount: c.turn_count,
          summaryL0: c.summary_l0,
          createdAt: c.created_at,
        }))
    }

    const raw = String(row.raw_transcript || '')
    const start = Math.max(0, Number(offset) || 0)
    const cap = Math.max(200, Math.min(12000, Number(maxChars) || 3600))
    const chunk = raw.slice(start, start + cap)
    const hasMore = start + cap < raw.length

    return {
      ok: true,
      id: row.id,
      sessionId: row.session_id,
      level: row.level,
      parentId: row.parent_id || null,
      turnCount: row.turn_count,
      summaryL0: row.summary_l0,
      summaryL1: row.summary_l1,
      children,
      rawTranscriptChunk: chunk,
      totalRawChars: raw.length,
      offset: start,
      hasMore,
      nextOffset: hasMore ? start + chunk.length : null,
      createdAt: row.created_at,
    }
  }

  listNodes({ sessionId = '', level = null, limit = 20 } = {}) {
    this.ensureOpen()
    const clauses = []
    const params = []
    if (sessionId) {
      clauses.push('session_id = ?')
      params.push(sessionId)
    }
    if (level !== null && level !== undefined) {
      clauses.push('level = ?')
      params.push(Number(level))
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
    const rows = this.db
      .prepare(`SELECT id, session_id, level, parent_id, children_json, turn_count, summary_l0, created_at FROM compaction_nodes ${where} ORDER BY created_at DESC LIMIT ?`)
      .all(...params, Math.max(1, Math.min(100, Number(limit) || 20)))
    return rows.map((r) => ({
      id: r.id,
      sessionId: r.session_id,
      level: r.level,
      parentId: r.parent_id || null,
      children: safeJsonParse(r.children_json, []),
      turnCount: r.turn_count,
      summaryL0: r.summary_l0,
      createdAt: r.created_at,
    }))
  }
}
