import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const SCHEMA_VERSION = '1';

export const DEFAULT_HALF_LIFE_DAYS = {
  core_rule: 36500,
  profile: 180,
  preference: 90,
  plan: 21,
  fact: 60,
  episode: 14,
  meme: 30,
};

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS mem_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS mem_items (
  id TEXT PRIMARY KEY,
  layer TEXT NOT NULL CHECK (layer IN ('pinned', 'dynamic')),
  memory_type TEXT NOT NULL CHECK (
    memory_type IN ('core_rule', 'profile', 'preference', 'plan', 'fact', 'episode', 'meme')
  ),
  persona_id TEXT NOT NULL DEFAULT 'default',
  channel TEXT NOT NULL DEFAULT 'qq',
  session_id TEXT NOT NULL,
  user_id TEXT,
  content TEXT NOT NULL,
  summary_hash TEXT,
  importance REAL NOT NULL DEFAULT 0.5,
  strength REAL NOT NULL DEFAULT 1.0,
  half_life_days REAL NOT NULL DEFAULT 14.0,
  is_locked INTEGER NOT NULL DEFAULT 0,
  access_count INTEGER NOT NULL DEFAULT 0,
  last_recalled_at INTEGER,
  source_turn_ids TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived', 'deleted')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mem_items_scope
  ON mem_items (status, persona_id, layer, session_id, user_id);
CREATE INDEX IF NOT EXISTS idx_mem_items_hash
  ON mem_items (persona_id, summary_hash);

CREATE TABLE IF NOT EXISTS mem_vectors (
  memory_id TEXT PRIMARY KEY REFERENCES mem_items(id) ON DELETE CASCADE,
  model TEXT NOT NULL,
  dim INTEGER NOT NULL,
  norm REAL NOT NULL,
  embedding BLOB NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS mem_turn_buffer (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  persona_id TEXT NOT NULL DEFAULT 'default',
  channel TEXT NOT NULL,
  session_id TEXT NOT NULL,
  user_id TEXT,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL,
  summarized INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mem_buffer_pending
  ON mem_turn_buffer (summarized, persona_id, session_id, created_at);

CREATE TABLE IF NOT EXISTS mem_entities (
  id TEXT PRIMARY KEY,
  persona_id TEXT NOT NULL DEFAULT 'default',
  name TEXT NOT NULL,
  canonical_name TEXT NOT NULL,
  entity_type TEXT NOT NULL DEFAULT 'topic',
  aliases_json TEXT NOT NULL DEFAULT '[]',
  weight REAL NOT NULL DEFAULT 1.0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (persona_id, canonical_name)
);

CREATE TABLE IF NOT EXISTS mem_relations (
  id TEXT PRIMARY KEY,
  persona_id TEXT NOT NULL DEFAULT 'default',
  source_id TEXT NOT NULL REFERENCES mem_entities(id) ON DELETE CASCADE,
  target_id TEXT NOT NULL REFERENCES mem_entities(id) ON DELETE CASCADE,
  relation TEXT NOT NULL,
  memory_id TEXT NOT NULL REFERENCES mem_items(id) ON DELETE CASCADE,
  weight REAL NOT NULL DEFAULT 1.0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mem_rel_nodes
  ON mem_relations (persona_id, source_id, target_id);
CREATE INDEX IF NOT EXISTS idx_mem_rel_memory
  ON mem_relations (memory_id);

CREATE TABLE IF NOT EXISTS mem_recall_traces (
  id TEXT PRIMARY KEY,
  persona_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  query TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('chat', 'test')),
  skipped_reason TEXT,
  candidates_json TEXT NOT NULL DEFAULT '[]',
  injected_ids_json TEXT NOT NULL DEFAULT '[]',
  latency_ms INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mem_traces_time
  ON mem_recall_traces (created_at DESC);

CREATE TABLE IF NOT EXISTS mem_grants (
  grant_id TEXT PRIMARY KEY,
  grantee TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  allowed_personas_json TEXT NOT NULL DEFAULT '["*"]',
  permissions TEXT NOT NULL DEFAULT 'read',
  revoked INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
`;

export function normalizeText(text) {
  return String(text ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

export function hashText(text) {
  return crypto.createHash('sha256').update(normalizeText(text)).digest('hex');
}

export function encodeVector(vec) {
  const arr = vec instanceof Float32Array ? vec : Float32Array.from(vec);
  let sumSq = 0;
  for (let i = 0; i < arr.length; i += 1) {
    sumSq += arr[i] * arr[i];
  }
  const norm = Math.sqrt(sumSq);
  const bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
  return {
    blob: Buffer.from(bytes),
    dim: arr.length,
    norm,
  };
}

export function decodeVector(blob) {
  if (!blob) return null;
  const view = blob instanceof Uint8Array ? blob : new Uint8Array(blob);
  const aligned = new Uint8Array(view.byteLength);
  aligned.set(view);
  return new Float32Array(aligned.buffer);
}

export function cosineSimilarity(vecA, normA, vecB, normB) {
  if (!vecA || !vecB || vecA.length !== vecB.length || normA === 0 || normB === 0) {
    return 0;
  }
  let dot = 0;
  for (let i = 0; i < vecA.length; i += 1) {
    dot += vecA[i] * vecB[i];
  }
  return dot / (normA * normB);
}

export function rowToMemory(row) {
  if (!row) return null;
  return {
    id: row.id,
    layer: row.layer,
    memoryType: row.memory_type,
    personaId: row.persona_id,
    channel: row.channel,
    sessionId: row.session_id,
    userId: row.user_id ?? null,
    content: row.content,
    summaryHash: row.summary_hash ?? null,
    importance: row.importance,
    strength: row.strength,
    halfLifeDays: row.half_life_days,
    isLocked: Boolean(row.is_locked),
    accessCount: row.access_count,
    lastRecalledAt: row.last_recalled_at ?? null,
    sourceTurnIds: JSON.parse(row.source_turn_ids || '[]'),
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class MemoryStore {
  constructor(dbPath) {
    this.dbPath = dbPath;
    this.db = null;
  }

  init() {
    if (this.db) return;
    if (this.dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(path.resolve(this.dbPath)), { recursive: true });
    }
    this.db = new DatabaseSync(this.dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this.db.exec(SCHEMA_SQL);
    this.setMeta('schema_version', SCHEMA_VERSION);
  }

  close() {
    if (!this.db) return;
    this.db.close();
    this.db = null;
  }

  ensureOpen() {
    if (!this.db) {
      throw new Error('MemoryStore is not initialized. Call init() first.');
    }
  }

  setMeta(key, value) {
    this.ensureOpen();
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO mem_meta (key, value, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run(key, String(value), now);
  }

  getMeta(key) {
    this.ensureOpen();
    const row = this.db.prepare('SELECT value FROM mem_meta WHERE key = ?').get(key);
    return row ? row.value : null;
  }

  findDuplicateByHash(personaId, content, layer = null) {
    this.ensureOpen();
    const summaryHash = hashText(content);
    if (layer) {
      const row = this.db
        .prepare(
          `SELECT * FROM mem_items
           WHERE persona_id = ? AND layer = ? AND summary_hash = ? AND status != 'deleted'
           LIMIT 1`
        )
        .get(personaId || 'default', layer, summaryHash);
      return rowToMemory(row);
    }
    const row = this.db
      .prepare(
        `SELECT * FROM mem_items
         WHERE persona_id = ? AND summary_hash = ? AND status != 'deleted'
         LIMIT 1`
      )
      .get(personaId || 'default', summaryHash);
    return rowToMemory(row);
  }

  upsertMemory(input) {
    this.ensureOpen();
    const now = input.now ?? Date.now();
    const id = input.id || crypto.randomUUID();
    const existing = this.db.prepare('SELECT * FROM mem_items WHERE id = ?').get(id);
    const layer = input.layer !== undefined
      ? (input.layer === 'pinned' ? 'pinned' : 'dynamic')
      : (existing?.layer || 'dynamic');
    const memoryType = input.memoryType ?? existing?.memory_type ?? (layer === 'pinned' ? 'core_rule' : 'episode');
    const halfLifeDays =
      input.halfLifeDays ?? existing?.half_life_days ?? DEFAULT_HALF_LIFE_DAYS[memoryType] ?? 14.0;
    const strength = layer === 'pinned'
      ? 1.0
      : (input.strength ?? existing?.strength ?? 1.0);
    const isLocked = layer === 'pinned'
      ? 1
      : (input.isLocked !== undefined ? (input.isLocked ? 1 : 0) : (existing?.is_locked ?? 0));
    const content = input.content !== undefined
      ? String(input.content ?? '').trim()
      : (existing?.content || '');
    const summaryHash = hashText(content);

    if (existing) {
      this.db
        .prepare(
          `UPDATE mem_items
           SET layer = ?, memory_type = ?, persona_id = ?, channel = ?, session_id = ?,
               user_id = ?, content = ?, summary_hash = ?, importance = ?, strength = ?,
               half_life_days = ?, is_locked = ?, source_turn_ids = ?, status = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(
          layer,
          memoryType,
          input.personaId ?? existing.persona_id ?? 'default',
          input.channel ?? existing.channel ?? 'manual',
          input.sessionId ?? existing.session_id ?? 'global',
          input.userId !== undefined ? input.userId : existing.user_id,
          content,
          summaryHash,
          input.importance ?? existing.importance ?? 0.5,
          strength,
          halfLifeDays,
          isLocked,
          input.sourceTurnIds !== undefined ? JSON.stringify(input.sourceTurnIds || []) : existing.source_turn_ids,
          input.status ?? existing.status ?? 'active',
          now,
          id
        );
    } else {
      this.db
        .prepare(
          `INSERT INTO mem_items (
             id, layer, memory_type, persona_id, channel, session_id, user_id,
             content, summary_hash, importance, strength, half_life_days, is_locked,
             access_count, last_recalled_at, source_turn_ids, status, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?, ?, ?)`
        )
        .run(
          id,
          layer,
          memoryType,
          input.personaId || 'default',
          input.channel || 'manual',
          input.sessionId || 'global',
          input.userId ?? null,
          content,
          summaryHash,
          input.importance ?? 0.5,
          strength,
          halfLifeDays,
          isLocked,
          JSON.stringify(input.sourceTurnIds || []),
          input.status || 'active',
          now,
          now
        );
    }

    return this.getMemoryById(id);
  }

  getMemoryById(id) {
    this.ensureOpen();
    const row = this.db.prepare('SELECT * FROM mem_items WHERE id = ?').get(id);
    return rowToMemory(row);
  }

  upsertVector(memoryId, vector, model) {
    this.ensureOpen();
    const now = Date.now();
    const { blob, dim, norm } = encodeVector(vector);
    this.db
      .prepare(
        `INSERT INTO mem_vectors (memory_id, model, dim, norm, embedding, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(memory_id) DO UPDATE SET
           model = excluded.model,
           dim = excluded.dim,
           norm = excluded.norm,
           embedding = excluded.embedding,
           updated_at = excluded.updated_at`
      )
      .run(memoryId, model, dim, norm, blob, now);
    this.setMeta('embedding_model', model);
    this.setMeta('embedding_dim', String(dim));
    return { memoryId, dim, norm };
  }

  getVectorsByIds(memoryIds) {
    this.ensureOpen();
    if (!memoryIds.length) return new Map();
    const placeholders = memoryIds.map(() => '?').join(', ');
    const rows = this.db
      .prepare(
        `SELECT memory_id, model, dim, norm, embedding
         FROM mem_vectors
         WHERE memory_id IN (${placeholders})`
      )
      .all(...memoryIds);
    const map = new Map();
    for (const row of rows) {
      map.set(row.memory_id, {
        model: row.model,
        dim: row.dim,
        norm: row.norm,
        vector: decodeVector(row.embedding),
      });
    }
    return map;
  }

  findSemanticDuplicate(personaId, vector, { threshold = 0.90, layer = 'dynamic', sessionId = null } = {}) {
    this.ensureOpen();
    if (!vector || !vector.length || !(threshold > 0)) return null;
    const { norm: qNorm } = encodeVector(vector);
    if (!qNorm) return null;
    const qArr = vector instanceof Float32Array ? vector : Float32Array.from(vector);
    const clauses = ["i.persona_id = ?", "i.status = 'active'", "v.dim = ?"];
    const params = [personaId || 'default', qArr.length];
    if (layer) {
      clauses.push('i.layer = ?');
      params.push(layer);
    }
    if (sessionId) {
      clauses.push('i.session_id = ?');
      params.push(sessionId);
    }
    const rows = this.db
      .prepare(
        `SELECT i.*, v.embedding, v.norm
         FROM mem_items i
         JOIN mem_vectors v ON i.id = v.memory_id
         WHERE ${clauses.join(' AND ')}`
      )
      .all(...params);
    let best = null;
    for (const row of rows) {
      const vec = decodeVector(row.embedding);
      const sim = cosineSimilarity(qArr, qNorm, vec, row.norm);
      if (sim >= threshold && (!best || sim > best.similarity)) {
        best = { memory: rowToMemory(row), similarity: Number(sim.toFixed(4)) };
      }
    }
    return best;
  }

  reinforceMemory(id, { now = Date.now(), boost = 0.08 } = {}) {
    this.ensureOpen();
    this.db
      .prepare(
        `UPDATE mem_items
         SET strength = MIN(1.0, strength + ?),
             access_count = access_count + 1,
             updated_at = ?
         WHERE id = ?`
      )
      .run(boost, now, id);
    return this.getMemoryById(id);
  }

  deleteMemory(id, { hardDelete = true } = {}) {
    this.ensureOpen();
    let changes = 0;
    if (hardDelete) {
      const res = this.db.prepare('DELETE FROM mem_items WHERE id = ?').run(id);
      changes = res.changes;
    } else {
      const res = this.db
        .prepare("UPDATE mem_items SET status = 'deleted', updated_at = ? WHERE id = ?")
        .run(Date.now(), id);
      changes = res.changes;
      this.db.prepare('DELETE FROM mem_relations WHERE memory_id = ?').run(id);
    }
    const prunedEntities = this.pruneOrphanEntities();
    return { deleted: changes > 0, prunedEntities };
  }

  pruneOrphanEntities() {
    this.ensureOpen();
    const res = this.db
      .prepare(
        `DELETE FROM mem_entities
         WHERE id NOT IN (SELECT source_id FROM mem_relations)
           AND id NOT IN (SELECT target_id FROM mem_relations)`
      )
      .run();
    return res.changes;
  }

  listMemories(filter = {}) {
    this.ensureOpen();
    const clauses = [];
    const params = [];

    if (filter.status) {
      clauses.push('status = ?');
      params.push(filter.status);
    } else {
      clauses.push("status != 'deleted'");
    }
    if (filter.personaId) {
      clauses.push('persona_id = ?');
      params.push(filter.personaId);
    }
    if (filter.sessionId) {
      clauses.push('session_id = ?');
      params.push(filter.sessionId);
    }
    if (filter.userId) {
      clauses.push('user_id = ?');
      params.push(filter.userId);
    }
    if (filter.layer) {
      clauses.push('layer = ?');
      params.push(filter.layer);
    }
    if (filter.memoryType) {
      clauses.push('memory_type = ?');
      params.push(filter.memoryType);
    }
    if (filter.keyword) {
      clauses.push('content LIKE ?');
      params.push(`%${filter.keyword}%`);
    }

    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.min(Math.max(Number(filter.limit ?? 50), 1), 500);
    const offset = Math.max(Number(filter.offset ?? 0), 0);

    const totalRow = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM mem_items ${where}`)
      .get(...params);
    const rows = this.db
      .prepare(
        `SELECT * FROM mem_items ${where}
         ORDER BY CASE WHEN layer = 'pinned' THEN 0 ELSE 1 END, updated_at DESC
         LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset);

    return {
      items: rows.map(rowToMemory),
      total: totalRow.cnt,
    };
  }

  queryScopedActiveMemories({
    personaId,
    sessionId,
    userId,
    scopeMode = 'session',
    layer,
    extraSessionIds = [],
    groupUserIsolation = false,
  }) {
    this.ensureOpen();
    const clauses = ["status = 'active'", 'persona_id = ?'];
    const params = [personaId || 'default'];

    if (layer) {
      clauses.push('layer = ?');
      params.push(layer);
    }

    const extras = Array.isArray(extraSessionIds)
      ? Array.from(new Set(extraSessionIds.map((s) => String(s || '').trim()).filter(Boolean)))
      : [];

    if (groupUserIsolation && sessionId) {
      // QQ 群聊按发言者 QQ 号精准召回：
      // 1) 当前群里无特定人归属的公共群记忆或属于该发言者的记忆；
      // 2) 该发言者在其他会话（如私聊）沉淀的个人记忆；
      // 3) 额外允许的公开会话（如 tieba:public）与 global 核心记忆。
      const orParts = ["session_id = 'global'"];
      if (userId) {
        orParts.push('(session_id = ? AND (user_id IS NULL OR user_id = ?))');
        params.push(sessionId, userId);
        orParts.push('user_id = ?');
        params.push(userId);
      } else {
        orParts.push('(session_id = ? AND user_id IS NULL)');
        params.push(sessionId);
      }
      if (extras.length) {
        orParts.push(`session_id IN (${extras.map(() => '?').join(', ')})`);
        params.push(...extras);
      }
      clauses.push(`(${orParts.join(' OR ')})`);
    } else if (scopeMode === 'session' && sessionId) {
      const allowedSessions = Array.from(new Set([sessionId, 'global', ...extras]));
      clauses.push(`session_id IN (${allowedSessions.map(() => '?').join(', ')})`);
      params.push(...allowedSessions);
    } else if (scopeMode === 'user' && userId) {
      const allowedSessions = Array.from(new Set(['global', ...extras]));
      clauses.push(`(user_id = ? OR session_id IN (${allowedSessions.map(() => '?').join(', ')}))`);
      params.push(userId, ...allowedSessions);
    }

    const rows = this.db
      .prepare(
        `SELECT * FROM mem_items
         WHERE ${clauses.join(' AND ')}
         ORDER BY updated_at DESC`
      )
      .all(...params);
    return rows.map(rowToMemory);
  }

  markRecalled(memoryIds, now = Date.now()) {
    this.ensureOpen();
    if (!memoryIds.length) return;
    const stmt = this.db.prepare(
      `UPDATE mem_items
       SET access_count = access_count + 1,
           last_recalled_at = ?,
           strength = CASE WHEN layer = 'pinned' OR is_locked = 1 THEN 1.0 ELSE MIN(1.0, strength + 0.12) END
       WHERE id = ?`
    );
    for (const id of memoryIds) {
      stmt.run(now, id);
    }
  }

  importLegacyPinned(entries = []) {
    this.ensureOpen();
    let imported = 0;
    let skippedDuplicates = 0;
    for (const entry of entries) {
      const content = String(entry?.content ?? '').trim();
      if (!content) continue;
      const personaId = entry.personaId || 'default';
      if (this.findDuplicateByHash(personaId, content, 'pinned')) {
        skippedDuplicates += 1;
        continue;
      }
      this.upsertMemory({
        layer: 'pinned',
        memoryType: entry.memoryType || 'core_rule',
        personaId,
        channel: 'manual',
        sessionId: entry.sessionId || 'global',
        userId: entry.userId ?? null,
        content,
        importance: 1.0,
        isLocked: true,
      });
      imported += 1;
    }
    return { imported, skippedDuplicates };
  }

  appendTurn({ personaId = 'default', channel = 'qq', sessionId, userId = null, role, content, createdAt = Date.now() }) {
    this.ensureOpen();
    const res = this.db
      .prepare(
        `INSERT INTO mem_turn_buffer (persona_id, channel, session_id, user_id, role, content, summarized, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?)`
      )
      .run(personaId, channel, sessionId, userId, role, String(content ?? ''), createdAt);
    return Number(res.lastInsertRowid);
  }

  getPendingTurns({ personaId = 'default', sessionId, limit = 100 } = {}) {
    this.ensureOpen();
    if (sessionId) {
      return this.db
        .prepare(
          `SELECT * FROM mem_turn_buffer
           WHERE summarized = 0 AND persona_id = ? AND session_id = ?
           ORDER BY created_at ASC, id ASC
           LIMIT ?`
        )
        .all(personaId, sessionId, limit);
    }
    return this.db
      .prepare(
        `SELECT * FROM mem_turn_buffer
         WHERE summarized = 0 AND persona_id = ?
         ORDER BY created_at ASC, id ASC
         LIMIT ?`
      )
      .all(personaId, limit);
  }

  listIdlePendingSessions(idleBeforeMs) {
    this.ensureOpen();
    return this.db
      .prepare(
        `SELECT persona_id AS personaId, session_id AS sessionId, COUNT(*) AS cnt, MAX(created_at) AS lastTurnAt
         FROM mem_turn_buffer
         WHERE summarized = 0
         GROUP BY persona_id, session_id
         HAVING lastTurnAt <= ? AND cnt >= 2`
      )
      .all(idleBeforeMs);
  }

  countPendingTurns({ personaId = 'default', sessionId } = {}) {
    this.ensureOpen();
    if (sessionId) {
      const row = this.db
        .prepare(
          'SELECT COUNT(*) AS cnt FROM mem_turn_buffer WHERE summarized = 0 AND persona_id = ? AND session_id = ?'
        )
        .get(personaId, sessionId);
      return row.cnt;
    }
    const row = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM mem_turn_buffer WHERE summarized = 0 AND persona_id = ?')
      .get(personaId);
    return row.cnt;
  }

  markTurnsSummarized(turnIds, state = 1) {
    this.ensureOpen();
    if (!turnIds.length) return;
    const placeholders = turnIds.map(() => '?').join(', ');
    this.db
      .prepare(`UPDATE mem_turn_buffer SET summarized = ? WHERE id IN (${placeholders})`)
      .run(state, ...turnIds);
  }

  recordRecallTrace(trace, maxRows = 500) {
    this.ensureOpen();
    const id = trace.id || crypto.randomUUID();
    const now = trace.createdAt ?? Date.now();
    this.db
      .prepare(
        `INSERT INTO mem_recall_traces (
           id, persona_id, session_id, query, mode, skipped_reason,
           candidates_json, injected_ids_json, latency_ms, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        trace.personaId || 'default',
        trace.sessionId || 'global',
        trace.query || '',
        trace.mode || 'chat',
        trace.skippedReason ?? null,
        JSON.stringify(trace.candidates || []),
        JSON.stringify(trace.injectedIds || []),
        trace.latencyMs ?? 0,
        now
      );

    this.db
      .prepare(
        `DELETE FROM mem_recall_traces
         WHERE id NOT IN (
           SELECT id FROM mem_recall_traces ORDER BY created_at DESC LIMIT ?
         )`
      )
      .run(maxRows);
    return id;
  }

  getRecallTraces({ personaId, sessionId, limit = 30 } = {}) {
    this.ensureOpen();
    const clauses = [];
    const params = [];
    if (personaId) {
      clauses.push('persona_id = ?');
      params.push(personaId);
    }
    if (sessionId) {
      clauses.push('session_id = ?');
      params.push(sessionId);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = this.db
      .prepare(`SELECT * FROM mem_recall_traces ${where} ORDER BY created_at DESC LIMIT ?`)
      .all(...params, Math.min(Math.max(limit, 1), 200));

    return rows.map((r) => ({
      id: r.id,
      personaId: r.persona_id,
      sessionId: r.session_id,
      query: r.query,
      mode: r.mode,
      skippedReason: r.skipped_reason ?? null,
      candidates: JSON.parse(r.candidates_json || '[]'),
      injectedIds: JSON.parse(r.injected_ids_json || '[]'),
      latencyMs: r.latency_ms,
      createdAt: r.created_at,
    }));
  }

  createReadGrant({ grantee, allowedPersonas = ['*'] }) {
    this.ensureOpen();
    const grantId = crypto.randomUUID();
    const token = `dfy_mem_${crypto.randomBytes(24).toString('hex')}`;
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    this.db
      .prepare(
        `INSERT INTO mem_grants (grant_id, grantee, token_hash, allowed_personas_json, permissions, revoked, created_at)
         VALUES (?, ?, ?, ?, 'read', 0, ?)`
      )
      .run(grantId, grantee, tokenHash, JSON.stringify(allowedPersonas), Date.now());
    return { grantId, token };
  }

  listReadGrants() {
    this.ensureOpen();
    return this.db
      .prepare('SELECT grant_id AS grantId, grantee, allowed_personas_json, permissions, revoked, created_at AS createdAt FROM mem_grants ORDER BY created_at DESC')
      .all()
      .map((r) => ({
        grantId: r.grantId,
        grantee: r.grantee,
        allowedPersonas: JSON.parse(r.allowed_personas_json || '[]'),
        permissions: r.permissions,
        revoked: Boolean(r.revoked),
        createdAt: r.createdAt,
      }));
  }

  revokeReadGrant(grantId) {
    this.ensureOpen();
    const res = this.db.prepare('UPDATE mem_grants SET revoked = 1 WHERE grant_id = ?').run(grantId);
    return res.changes > 0;
  }

  verifyReadGrant(token, personaId = 'default') {
    this.ensureOpen();
    if (!token) return false;
    const tokenHash = crypto.createHash('sha256').update(String(token)).digest('hex');
    const row = this.db
      .prepare('SELECT allowed_personas_json FROM mem_grants WHERE token_hash = ? AND revoked = 0 LIMIT 1')
      .get(tokenHash);
    if (!row) return false;
    const allowed = JSON.parse(row.allowed_personas_json || '[]');
    return allowed.includes('*') || allowed.includes(personaId);
  }

  getHealthStatus(expectedModel = null) {
    this.ensureOpen();
    const activeMemories = this.db
      .prepare("SELECT COUNT(*) AS cnt FROM mem_items WHERE status = 'active' AND layer = 'dynamic'")
      .get().cnt;
    const pinnedMemories = this.db
      .prepare("SELECT COUNT(*) AS cnt FROM mem_items WHERE status = 'active' AND layer = 'pinned'")
      .get().cnt;
    const archivedMemories = this.db
      .prepare("SELECT COUNT(*) AS cnt FROM mem_items WHERE status = 'archived'")
      .get().cnt;
    const pendingTurns = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM mem_turn_buffer WHERE summarized = 0')
      .get().cnt;
    const entityCount = this.db.prepare('SELECT COUNT(*) AS cnt FROM mem_entities').get().cnt;
    const relationCount = this.db.prepare('SELECT COUNT(*) AS cnt FROM mem_relations').get().cnt;
    const embeddingModel = this.getMeta('embedding_model');
    const dimRaw = this.getMeta('embedding_dim');
    const embeddingDim = dimRaw ? Number(dimRaw) : null;
    const dbSizeBytes =
      this.dbPath !== ':memory:' && fs.existsSync(this.dbPath)
        ? fs.statSync(this.dbPath).size
        : 0;

    return {
      dbSizeBytes,
      activeMemories,
      pinnedMemories,
      archivedMemories,
      pendingTurns,
      entityCount,
      relationCount,
      embeddingModel,
      embeddingDim,
      dimMismatch: Boolean(expectedModel && embeddingModel && expectedModel !== embeddingModel),
    };
  }
}
