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

CREATE TABLE IF NOT EXISTS mem_assertions (
  id TEXT PRIMARY KEY,
  persona_id TEXT NOT NULL DEFAULT 'default',
  session_id TEXT NOT NULL DEFAULT 'global',
  user_id TEXT,
  dimension TEXT NOT NULL,
  qualifier TEXT NOT NULL DEFAULT '',
  value TEXT NOT NULL,
  stance TEXT NOT NULL DEFAULT 'direct_fact',
  confidence REAL NOT NULL DEFAULT 0.8,
  source_quote TEXT NOT NULL DEFAULT '',
  valid_from INTEGER NOT NULL,
  valid_to INTEGER,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mem_assertions_lookup
  ON mem_assertions (persona_id, user_id, dimension, valid_to);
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
    mentionPolicy: row.mention_policy || 'direct',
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
    // 幂等补列：为旧库平滑增加 mention_policy（四档拟人可提及策略）与 last_decayed_at（避免衰减覆写 updated_at）
    const cols = this.db.prepare('PRAGMA table_info(mem_items)').all();
    if (!cols.some((c) => c.name === 'mention_policy')) {
      this.db.exec("ALTER TABLE mem_items ADD COLUMN mention_policy TEXT NOT NULL DEFAULT 'direct';");
    }
    if (!cols.some((c) => c.name === 'last_decayed_at')) {
      this.db.exec('ALTER TABLE mem_items ADD COLUMN last_decayed_at INTEGER NOT NULL DEFAULT 0;');
    }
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
    const SOURCE_GROUP_SQL = {
      qq_private: "(channel = 'private' OR (channel = 'qq' AND session_id LIKE '%private%'))",
      qq_group: "(channel = 'qq' AND session_id LIKE '%group%')",
      tieba: "channel = 'tieba'",
      bilibili: "channel = 'bilibili'",
      self: "channel = 'self'",
    };
    const CLARITY_SQL = {
      locked: 'is_locked = 1',
      vivid: 'is_locked = 0 AND strength >= 0.72',
      clear: 'is_locked = 0 AND strength >= 0.45 AND strength < 0.72',
      fuzzy: 'is_locked = 0 AND strength >= 0.26 AND strength < 0.45',
      trace: 'is_locked = 0 AND strength >= 0.12 AND strength < 0.26',
    };

    const buildWhere = ({
      includeStatus = true,
      includeClarity = true,
      includeSourceGroup = true,
      includeType = true,
      includeKeyword = true,
      forceStatus = null,
    } = {}) => {
      const clauses = [];
      const params = [];
      const effClarity = includeClarity ? filter.clarity : null;
      const effStatus = forceStatus !== null
        ? forceStatus
        : (effClarity === 'archived' ? 'archived' : filter.status);

      if (includeStatus) {
        if (effStatus && effStatus !== 'all') {
          clauses.push('status = ?');
          params.push(effStatus);
        } else {
          clauses.push("status != 'deleted'");
        }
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
      if (filter.channel) {
        clauses.push('channel = ?');
        params.push(filter.channel);
      }
      if (filter.layer) {
        clauses.push('layer = ?');
        params.push(filter.layer);
      }
      if (includeSourceGroup && filter.sourceGroup && filter.sourceGroup !== 'all') {
        if (SOURCE_GROUP_SQL[filter.sourceGroup]) {
          clauses.push(SOURCE_GROUP_SQL[filter.sourceGroup]);
        } else if (filter.sourceGroup === 'other') {
          clauses.push(`NOT (${Object.values(SOURCE_GROUP_SQL).join(' OR ')})`);
        }
      }
      if (includeClarity && effClarity && effClarity !== 'all' && effClarity !== 'archived' && CLARITY_SQL[effClarity]) {
        clauses.push(CLARITY_SQL[effClarity]);
      }
      if (includeType && filter.memoryType && filter.memoryType !== 'all') {
        clauses.push('memory_type = ?');
        params.push(filter.memoryType);
      }
      if (includeKeyword && filter.keyword) {
        clauses.push('content LIKE ?');
        params.push(`%${filter.keyword}%`);
      }
      return {
        where: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '',
        params,
      };
    };

    const mainQ = buildWhere();
    const limit = Math.min(Math.max(Number(filter.limit ?? 50), 1), 500);
    const offset = Math.max(Number(filter.offset ?? 0), 0);

    const totalRow = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM mem_items ${mainQ.where}`)
      .get(...mainQ.params);
    const rows = this.db
      .prepare(
        `SELECT * FROM mem_items ${mainQ.where}
         ORDER BY CASE WHEN layer = 'pinned' THEN 0 ELSE 1 END, updated_at DESC
         LIMIT ? OFFSET ?`
      )
      .all(...mainQ.params, limit, offset);

    const result = {
      items: rows.map(rowToMemory),
      total: totalRow.cnt,
    };

    if (filter.includeFacets) {
      const totalActiveQ = buildWhere({
        includeClarity: false,
        includeSourceGroup: false,
        includeType: false,
        includeKeyword: false,
        forceStatus: 'active',
      });
      const totalActive = this.db
        .prepare(`SELECT COUNT(*) AS cnt FROM mem_items ${totalActiveQ.where}`)
        .get(...totalActiveQ.params).cnt;

      const typeQ = buildWhere({ includeType: false });
      const typeRows = this.db
        .prepare(`SELECT memory_type, COUNT(*) AS cnt FROM mem_items ${typeQ.where} GROUP BY memory_type`)
        .all(...typeQ.params);
      const typeCounts = {};
      let typeTotal = 0;
      for (const r of typeRows) {
        typeCounts[r.memory_type] = r.cnt;
        typeTotal += r.cnt;
      }

      const sourceQ = buildWhere({ includeSourceGroup: false, includeType: false });
      const sourceRows = this.db
        .prepare(
          `SELECT CASE
             WHEN ${SOURCE_GROUP_SQL.qq_private} THEN 'qq_private'
             WHEN ${SOURCE_GROUP_SQL.qq_group} THEN 'qq_group'
             WHEN ${SOURCE_GROUP_SQL.tieba} THEN 'tieba'
             WHEN ${SOURCE_GROUP_SQL.bilibili} THEN 'bilibili'
             WHEN ${SOURCE_GROUP_SQL.self} THEN 'self'
             ELSE 'other'
           END AS grp, COUNT(*) AS cnt
           FROM mem_items ${sourceQ.where}
           GROUP BY grp`
        )
        .all(...sourceQ.params);
      const sourceCounts = {};
      let sourceTotal = 0;
      for (const r of sourceRows) {
        sourceCounts[r.grp] = r.cnt;
        sourceTotal += r.cnt;
      }

      const clarityQ = buildWhere({ includeStatus: false, includeClarity: false, includeType: false });
      const clarityRows = this.db
        .prepare(
          `SELECT CASE
             WHEN status = 'archived' THEN 'archived'
             WHEN is_locked = 1 THEN 'locked'
             WHEN strength >= 0.72 THEN 'vivid'
             WHEN strength >= 0.45 THEN 'clear'
             WHEN strength >= 0.26 THEN 'fuzzy'
             ELSE 'trace'
           END AS tier, COUNT(*) AS cnt
           FROM mem_items ${clarityQ.where}
           GROUP BY tier`
        )
        .all(...clarityQ.params);
      const clarityCounts = {};
      let clarityActiveTotal = 0;
      for (const r of clarityRows) {
        clarityCounts[r.tier] = r.cnt;
        if (r.tier !== 'archived') clarityActiveTotal += r.cnt;
      }

      result.facets = {
        totalActive,
        typeTotal,
        typeCounts,
        sourceTotal,
        sourceCounts,
        clarityActiveTotal,
        clarityCounts,
      };
    }

    return result;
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

  markRecalled(memoryIds, now = Date.now(), { reinforce = false } = {}) {
    this.ensureOpen();
    if (!memoryIds.length) return;
    // M36：默认被动聊天注入只记统计，不抬高 strength 也不刷新 last_recalled_at（根治老梗马太效应）
    // 只有显式 reinforce=true（主动工具回忆或正向反馈）才强化记忆权重
    const stmt = reinforce
      ? this.db.prepare(
          `UPDATE mem_items
           SET access_count = access_count + 1,
               last_recalled_at = ?,
               strength = CASE WHEN layer = 'pinned' OR is_locked = 1 THEN 1.0 ELSE MIN(1.0, strength + 0.12) END
           WHERE id = ?`
        )
      : this.db.prepare(
          `UPDATE mem_items
           SET access_count = access_count + 1
           WHERE id = ?`
        );
    for (const id of memoryIds) {
      if (reinforce) stmt.run(now, id);
      else stmt.run(id);
    }
  }

  /** M9：消息撤回时从待总结队列中剔除未总结原文 */
  discardRecentTurn({ personaId = 'default', sessionId, text = '' } = {}) {
    this.ensureOpen();
    const clean = String(text || '').trim();
    if (!sessionId || !clean) return 0;
    const row = this.db
      .prepare(
        `SELECT id FROM mem_turn_buffer
         WHERE persona_id = ? AND session_id = ? AND role = 'user' AND summarized = 0 AND content = ?
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(personaId, sessionId, clean);
    if (!row) return 0;
    this.db.prepare('DELETE FROM mem_turn_buffer WHERE id = ?').run(row.id);
    return 1;
  }

  /** M21：取同会话最近 N 条用户发言供零 LLM 位置无关多轮滑窗 MAX 联想 */
  listRecentUserTurns({ personaId = 'default', sessionId, limit = 5 } = {}) {
    this.ensureOpen();
    if (!sessionId) return [];
    const rows = this.db
      .prepare(
        `SELECT content FROM mem_turn_buffer
         WHERE persona_id = ? AND session_id = ? AND role = 'user'
         ORDER BY created_at DESC LIMIT ?`
      )
      .all(personaId, sessionId, Math.max(1, Math.min(10, Number(limit) || 5)));
    return rows.map((r) => String(r.content || '')).reverse();
  }

  /** M41：聚合某用户在当前 persona 下的记忆统计，用于 6 档心里分量秤 */
  getPersonMemoryStats({ personaId = 'default', userId } = {}) {
    this.ensureOpen();
    if (!userId) return { memoryCount: 0, importantCount: 0, lockedCount: 0, commitmentOrEmotionCount: 0, knownDays: 0, activeDays: 0, daysSinceLastActive: 0 };
    const raw = String(userId).trim();
    const bare = raw.replace(/^[^:]+:/, '');
    const row = this.db
      .prepare(
        `SELECT
           COUNT(*) AS cnt,
           SUM(CASE WHEN importance >= 0.75 THEN 1 ELSE 0 END) AS imp_cnt,
           SUM(CASE WHEN is_locked = 1 OR layer = 'pinned' THEN 1 ELSE 0 END) AS lock_cnt,
           SUM(CASE WHEN memory_type IN ('plan', 'episode', 'preference') THEN 1 ELSE 0 END) AS rel_cnt,
           MIN(created_at) AS first_at,
           MAX(updated_at) AS last_at,
           COUNT(DISTINCT CAST(created_at / 86400000 AS INTEGER)) AS active_days
         FROM mem_items
         WHERE persona_id = ? AND status = 'active' AND (user_id = ? OR user_id = ?)`
      )
      .get(personaId, raw, bare);
    const now = Date.now();
    const firstAt = Number(row?.first_at || 0);
    const lastAt = Number(row?.last_at || 0);
    return {
      memoryCount: Number(row?.cnt || 0),
      importantCount: Number(row?.imp_cnt || 0),
      lockedCount: Number(row?.lock_cnt || 0),
      commitmentOrEmotionCount: Number(row?.rel_cnt || 0),
      knownDays: firstAt > 0 ? Math.max(0, (now - firstAt) / 86400000) : 0,
      activeDays: Number(row?.active_days || 0),
      daysSinceLastActive: lastAt > 0 ? Math.max(0, (now - lastAt) / 86400000) : 0,
    };
  }

  /** S15：确保某主人最早一条长期记忆自动锁定为初遇（永不衰减淘汰） */
  ensureFirstMeetLocked({ personaId = 'default', userId } = {}) {
    this.ensureOpen();
    if (!userId) return null;
    const existing = this.getMeta(`first_meet:${personaId}`);
    if (existing) return existing;
    const raw = String(userId).trim();
    const bare = raw.replace(/^[^:]+:/, '');
    const first = this.db
      .prepare(
        `SELECT id FROM mem_items
         WHERE persona_id = ? AND status = 'active' AND layer = 'dynamic' AND (user_id = ? OR user_id = ?)
         ORDER BY created_at ASC LIMIT 1`
      )
      .get(personaId, raw, bare);
    if (!first?.id) return null;
    this.db
      .prepare('UPDATE mem_items SET is_locked = 1, importance = 1.0, strength = 1.0 WHERE id = ?')
      .run(first.id);
    this.setMeta(`first_meet:${personaId}`, first.id);
    return first.id;
  }

  /** M35：设置记忆可提及策略（direct | soft_echo | tone_only | avoid_unless_asked） */
  setMentionPolicy(memoryIds = [], policy = 'direct', { strengthDelta = 0 } = {}) {
    this.ensureOpen();
    if (!memoryIds.length) return 0;
    const valid = new Set(['direct', 'soft_echo', 'tone_only', 'avoid_unless_asked']);
    const p = valid.has(policy) ? policy : 'direct';
    const stmt = this.db.prepare(
      `UPDATE mem_items
       SET mention_policy = ?,
           strength = CASE WHEN is_locked = 1 OR layer = 'pinned' THEN strength ELSE MAX(0.15, MIN(1.0, strength + ?)) END
       WHERE id = ?`
    );
    let updated = 0;
    for (const id of memoryIds) {
      const info = stmt.run(p, Number(strengthDelta || 0), id);
      updated += Number(info?.changes || 0);
    }
    return updated;
  }

  /** M47：批量软归档记忆（级联纠错/遗忘） */
  archiveMemoriesByIds(memoryIds = [], now = Date.now()) {
    this.ensureOpen();
    if (!memoryIds.length) return 0;
    const stmt = this.db.prepare("UPDATE mem_items SET status = 'archived', updated_at = ? WHERE id = ? AND status = 'active'");
    let count = 0;
    for (const id of memoryIds) {
      const info = stmt.run(now, id);
      count += Number(info?.changes || 0);
    }
    return count;
  }

  /** M14：写入断言（单值维度改口自动给旧记录封口 valid_to 保留历史修订链；多值维度并存去重） */
  upsertAssertion({
    personaId = 'default',
    sessionId = 'global',
    userId = null,
    dimension,
    qualifier = '',
    value,
    stance = 'direct_fact',
    confidence = 0.8,
    sourceQuote = '',
    isSingleValue = false,
    now = Date.now(),
  }) {
    this.ensureOpen();
    if (!dimension || !value) return null;
    const uid = userId ? String(userId) : '';
    const qual = String(qualifier || '');

    // 同维度同值去重
    const dup = this.db
      .prepare(
        `SELECT id FROM mem_assertions
         WHERE persona_id = ? AND COALESCE(user_id, '') = ? AND dimension = ? AND qualifier = ? AND value = ? AND valid_to IS NULL
         LIMIT 1`
      )
      .get(personaId, uid, dimension, qual, value);
    if (dup) return { id: dup.id, deduplicated: true };

    // 单值维度：给当前活跃旧值封口 valid_to = now，保留历史可查
    if (isSingleValue) {
      this.db
        .prepare(
          `UPDATE mem_assertions SET valid_to = ?
           WHERE persona_id = ? AND COALESCE(user_id, '') = ? AND dimension = ? AND qualifier = ? AND valid_to IS NULL`
        )
        .run(now, personaId, uid, dimension, qual);
    }

    const id = `asrt_${crypto.randomBytes(8).toString('hex')}`;
    this.db
      .prepare(
        `INSERT INTO mem_assertions
         (id, persona_id, session_id, user_id, dimension, qualifier, value, stance, confidence, source_quote, valid_from, valid_to, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`
      )
      .run(id, personaId, sessionId, userId ?? null, dimension, qual, value, stance, Number(confidence) || 0.8, sourceQuote, now, now);
    return { id, deduplicated: false };
  }

  listAssertions({ personaId = 'default', userId = null, dimension = null, includeHistorical = false, limit = 50 } = {}) {
    this.ensureOpen();
    const clauses = ['persona_id = ?'];
    const params = [personaId];
    if (userId) {
      const bare = String(userId).replace(/^[^:]+:/, '');
      clauses.push('(user_id = ? OR user_id = ?)');
      params.push(String(userId), bare);
    }
    if (dimension) {
      clauses.push('dimension = ?');
      params.push(String(dimension));
    }
    if (!includeHistorical) {
      clauses.push('valid_to IS NULL');
    }
    params.push(Math.max(1, Math.min(200, Number(limit) || 50)));
    return this.db
      .prepare(
        `SELECT * FROM mem_assertions
         WHERE ${clauses.join(' AND ')}
         ORDER BY created_at DESC LIMIT ?`
      )
      .all(...params);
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

  /** 彻底级联擦除某用户的全部记忆条目、向量、关系边、待总结轮次与孤立实体 */
  purgeUserMemories({ personaId = 'default', userId } = {}) {
    this.ensureOpen();
    const uid = String(userId ?? '').trim();
    if (!uid) return { deletedMemories: 0, deletedTurns: 0, prunedEntities: 0 };
    const candidates = [uid];
    if (!uid.includes(':')) candidates.push(`qq:${uid}`);
    else candidates.push(uid.replace(/^[^:]+:/, ''));
    const uniq = Array.from(new Set(candidates));
    const placeholders = uniq.map(() => '?').join(',');

    const delItems = this.db
      .prepare(`DELETE FROM mem_items WHERE persona_id = ? AND user_id IN (${placeholders})`)
      .run(personaId, ...uniq);
    const delTurns = this.db
      .prepare(`DELETE FROM mem_turn_buffer WHERE persona_id = ? AND user_id IN (${placeholders})`)
      .run(personaId, ...uniq);
    let delAssertions = 0;
    try {
      const aRes = this.db
        .prepare(`DELETE FROM mem_assertions WHERE persona_id = ? AND user_id IN (${placeholders})`)
        .run(personaId, ...uniq);
      delAssertions = aRes.changes || 0;
    } catch {}
    const prunedEntities = this.pruneOrphanEntities();
    return {
      deletedMemories: delItems.changes || 0,
      deletedTurns: delTurns.changes || 0,
      deletedAssertions: delAssertions,
      prunedEntities,
    };
  }
}
