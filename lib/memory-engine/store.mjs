import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  chunkArray,
  cosineSimilarity as sharedCosineSimilarity,
  decodeFloat32Vector,
  encodeFloat32Vector,
  safeJsonParse,
} from '../shared/vector-text.mjs';

export const SCHEMA_VERSION = '2';

export const DEFAULT_HALF_LIFE_DAYS = {
  core_rule: 36500,
  profile: 180,
  preference: 90,
  plan: 21,
  fact: 60,
  episode: 14,
  meme: 30,
};

export const MEMORY_SECTORS = Object.freeze(['episodic', 'semantic', 'emotional', 'commitment', 'boundary']);
export const RELATION_OPS = Object.freeze(['add', 'updates', 'extends', 'derives']);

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
CREATE INDEX IF NOT EXISTS idx_mem_buffer_recent_user
  ON mem_turn_buffer (persona_id, session_id, role, created_at DESC);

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
CREATE INDEX IF NOT EXISTS idx_mem_rel_source
  ON mem_relations (source_id);
CREATE INDEX IF NOT EXISTS idx_mem_rel_target
  ON mem_relations (target_id);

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

CREATE INDEX IF NOT EXISTS idx_mem_grants_token
  ON mem_grants (token_hash);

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

CREATE TABLE IF NOT EXISTS mem_entity_synonyms (
  persona_id TEXT NOT NULL DEFAULT 'default',
  source_id TEXT NOT NULL REFERENCES mem_entities(id) ON DELETE CASCADE,
  target_id TEXT NOT NULL REFERENCES mem_entities(id) ON DELETE CASCADE,
  similarity REAL NOT NULL DEFAULT 0.86,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (persona_id, source_id, target_id)
);

CREATE TABLE IF NOT EXISTS mem_memory_links (
  persona_id TEXT NOT NULL DEFAULT 'default',
  source_memory_id TEXT NOT NULL REFERENCES mem_items(id) ON DELETE CASCADE,
  target_memory_id TEXT NOT NULL REFERENCES mem_items(id) ON DELETE CASCADE,
  link_type TEXT NOT NULL DEFAULT 'related',
  weight REAL NOT NULL DEFAULT 0.5,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (persona_id, source_memory_id, target_memory_id, link_type)
);

CREATE INDEX IF NOT EXISTS idx_mem_links_src
  ON mem_memory_links (persona_id, source_memory_id);
CREATE INDEX IF NOT EXISTS idx_mem_links_tgt
  ON mem_memory_links (persona_id, target_memory_id);

CREATE TABLE IF NOT EXISTS mem_media_links (
  persona_id TEXT NOT NULL DEFAULT 'default',
  media_id TEXT NOT NULL,
  entity_id TEXT NOT NULL DEFAULT '',
  memory_id TEXT NOT NULL DEFAULT '',
  relation TEXT NOT NULL DEFAULT 'depicts',
  scope_id TEXT NOT NULL DEFAULT 'global',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (persona_id, media_id, entity_id, memory_id, relation)
);

CREATE INDEX IF NOT EXISTS idx_mem_media_entity
  ON mem_media_links (persona_id, entity_id, scope_id);
CREATE INDEX IF NOT EXISTS idx_mem_media_memory
  ON mem_media_links (persona_id, memory_id, scope_id);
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
  return encodeFloat32Vector(vec);
}

export function decodeVector(blob) {
  return decodeFloat32Vector(blob);
}

export function cosineSimilarity(vecA, normA, vecB, normB) {
  return sharedCosineSimilarity(vecA, vecB, normA, normB);
}

export function rowToMemory(row) {
  if (!row) return null;
  const parsedTags = safeJsonParse(row.tags_json, []);
  const tags = Array.isArray(parsedTags) ? parsedTags : [];
  const parsedTurnIds = safeJsonParse(row.source_turn_ids, []);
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
    sourceTurnIds: Array.isArray(parsedTurnIds) ? parsedTurnIds : [],
    status: row.status,
    eventValidFrom: row.event_valid_from ?? null,
    eventValidTo: row.event_valid_to ?? null,
    relationOp: row.relation_op || 'add',
    supersededBy: row.superseded_by ?? null,
    memorySector: row.memory_sector || 'episodic',
    tags,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class MemoryStore {
  constructor(dbPath) {
    this.dbPath = dbPath;
    this.db = null;
    this._vecCache = new Map();
    this._traceWriteCount = 0;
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
    this.db.exec('PRAGMA temp_store = MEMORY;');
    this.db.exec(SCHEMA_SQL);
    // 幂等补列：为旧库平滑增加 mention_policy、last_decayed_at、双时态与认知分区字段
    const cols = this.db.prepare('PRAGMA table_info(mem_items)').all();
    const hasCol = (list, name) => list.some((c) => c.name === name);
    if (!hasCol(cols, 'mention_policy')) {
      this.db.exec("ALTER TABLE mem_items ADD COLUMN mention_policy TEXT NOT NULL DEFAULT 'direct';");
    }
    if (!hasCol(cols, 'last_decayed_at')) {
      this.db.exec('ALTER TABLE mem_items ADD COLUMN last_decayed_at INTEGER NOT NULL DEFAULT 0;');
    }
    if (!hasCol(cols, 'event_valid_from')) {
      this.db.exec('ALTER TABLE mem_items ADD COLUMN event_valid_from INTEGER;');
    }
    if (!hasCol(cols, 'event_valid_to')) {
      this.db.exec('ALTER TABLE mem_items ADD COLUMN event_valid_to INTEGER;');
    }
    if (!hasCol(cols, 'relation_op')) {
      this.db.exec("ALTER TABLE mem_items ADD COLUMN relation_op TEXT NOT NULL DEFAULT 'add';");
    }
    if (!hasCol(cols, 'superseded_by')) {
      this.db.exec('ALTER TABLE mem_items ADD COLUMN superseded_by TEXT;');
    }
    if (!hasCol(cols, 'memory_sector')) {
      this.db.exec("ALTER TABLE mem_items ADD COLUMN memory_sector TEXT NOT NULL DEFAULT 'episodic';");
    }
    if (!hasCol(cols, 'tags_json')) {
      this.db.exec("ALTER TABLE mem_items ADD COLUMN tags_json TEXT NOT NULL DEFAULT '[]';");
    }

    const relCols = this.db.prepare('PRAGMA table_info(mem_relations)').all();
    if (!hasCol(relCols, 'valid_at')) {
      this.db.exec('ALTER TABLE mem_relations ADD COLUMN valid_at INTEGER NOT NULL DEFAULT 0;');
    }
    if (!hasCol(relCols, 'invalid_at')) {
      this.db.exec('ALTER TABLE mem_relations ADD COLUMN invalid_at INTEGER;');
    }
    if (!hasCol(relCols, 'expired_at')) {
      this.db.exec('ALTER TABLE mem_relations ADD COLUMN expired_at INTEGER;');
    }
    if (!hasCol(relCols, 'evidence_quote')) {
      this.db.exec("ALTER TABLE mem_relations ADD COLUMN evidence_quote TEXT NOT NULL DEFAULT '';");
    }

    const entCols = this.db.prepare('PRAGMA table_info(mem_entities)').all();
    if (!hasCol(entCols, 'embedding')) {
      this.db.exec('ALTER TABLE mem_entities ADD COLUMN embedding BLOB;');
    }
    if (!hasCol(entCols, 'embedding_dim')) {
      this.db.exec('ALTER TABLE mem_entities ADD COLUMN embedding_dim INTEGER NOT NULL DEFAULT 0;');
    }
    if (!hasCol(entCols, 'embedding_norm')) {
      this.db.exec('ALTER TABLE mem_entities ADD COLUMN embedding_norm REAL NOT NULL DEFAULT 0;');
    }

    // 初始化 FTS5 trigram 全文索引（供中文精准实体/数字/专名 BM25 检索）
    this.ftsEnabled = false;
    try {
      this.db.exec(
        "CREATE VIRTUAL TABLE IF NOT EXISTS mem_items_fts USING fts5(memory_id UNINDEXED, content, tokenize='trigram');"
      );
      this.ftsEnabled = true;
      const ftsCount = this.db.prepare('SELECT COUNT(*) AS cnt FROM mem_items_fts').get()?.cnt || 0;
      const activeCount = this.db.prepare("SELECT COUNT(*) AS cnt FROM mem_items WHERE status = 'active'").get()?.cnt || 0;
      if (ftsCount === 0 && activeCount > 0) {
        this.rebuildFtsIndex();
      }
    } catch {
      this.ftsEnabled = false;
    }

    this.setMeta('schema_version', SCHEMA_VERSION);
  }

  rebuildFtsIndex() {
    this.ensureOpen();
    if (!this.ftsEnabled) return 0;
    this.db.exec('DELETE FROM mem_items_fts;');
    const rows = this.db.prepare("SELECT id, content FROM mem_items WHERE status = 'active'").all();
    const stmt = this.db.prepare('INSERT INTO mem_items_fts (memory_id, content) VALUES (?, ?)');
    for (const r of rows) {
      if (r.content) stmt.run(r.id, String(r.content));
    }
    return rows.length;
  }

  _syncFts(memoryId, content, status = 'active') {
    if (!this.ftsEnabled || !memoryId) return;
    try {
      this.db.prepare('DELETE FROM mem_items_fts WHERE memory_id = ?').run(memoryId);
      if (status === 'active' && content) {
        this.db.prepare('INSERT INTO mem_items_fts (memory_id, content) VALUES (?, ?)').run(memoryId, String(content));
      }
    } catch {}
  }

  /**
   * SQLite FTS5 trigram BM25 检索（支持 >=2 字短词回退与 active/persona 前置过滤）
   */
  searchFtsBm25({ query = '', personaId = null, candidateIds = null, limit = 60 } = {}) {
    this.ensureOpen();
    const out = new Map();
    const raw = String(query || '').replace(/[\x00-\x1f]/g, ' ').trim();
    if (raw.length < 2) return out;
    const allowedSet = Array.isArray(candidateIds) ? new Set(candidateIds) : null;
    const effLimit = Math.max(10, Math.min(300, Number(limit) || 60));

    // 拆词为连续中文段/字母数字词
    const allParts = raw
      .replace(/["'`*(){}[\]^~:]/g, ' ')
      .split(/[\s,，。！？!?、;；/\\|+-]+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2);
    const parts = allParts.filter((s) => s.length >= 3);

    const phrases = new Set();
    for (const p of parts) {
      if (p.length <= 12) {
        phrases.add(p);
      } else {
        phrases.add(p.slice(0, 6));
        for (let i = 0; i <= p.length - 4 && phrases.size < 10; i += 3) {
          phrases.add(p.slice(i, i + 4));
        }
      }
      if (phrases.size >= 10) break;
    }

    if (this.ftsEnabled && phrases.size) {
      const matchExpr = Array.from(phrases)
        .map((p) => `"${p.replace(/"/g, '')}"`)
        .join(' OR ');

      try {
        const personaSql = personaId ? 'AND i.persona_id = ?' : '';
        const sqlParams = personaId ? [matchExpr, personaId, effLimit] : [matchExpr, effLimit];
        const rows = this.db
          .prepare(
            `SELECT f.memory_id, bm25(mem_items_fts) AS rank
             FROM mem_items_fts f
             JOIN mem_items i ON i.id = f.memory_id
             WHERE mem_items_fts MATCH ? AND i.status = 'active' ${personaSql}
             ORDER BY rank ASC
             LIMIT ?`
          )
          .all(...sqlParams);

        const filtered = allowedSet ? rows.filter((r) => allowedSet.has(r.memory_id)) : rows;
        if (filtered.length) {
          const bestRank = Math.min(...filtered.map((r) => Number(r.rank || 0)));
          const worstRank = Math.max(...filtered.map((r) => Number(r.rank || 0)));
          const span = worstRank - bestRank;
          for (const r of filtered) {
            const rank = Number(r.rank || 0);
            const rel = filtered.length === 1 || span < 1e-6
              ? 0.85
              : (0.35 + 0.65 * ((worstRank - rank) / span));
            out.set(r.memory_id, Number(Math.max(0.1, Math.min(1.0, rel)).toFixed(4)));
          }
        }
      } catch {}
    }

    // 2 字短词（如人名/食物）无法触发 trigram：做安全 LIKE 回退补全
    if (!out.size) {
      const shortTokens = allParts.filter((s) => s.length >= 2 && s.length <= 10).slice(0, 4);
      if (shortTokens.length) {
        try {
          const likeClauses = shortTokens.map(() => "content LIKE ? ESCAPE '\\'");
          const likeParams = shortTokens.map((t) => `%${t.replace(/[\\%_]/g, '\\$&')}%`);
          const whereParts = ["status = 'active'", `(${likeClauses.join(' OR ')})`];
          const params = [...likeParams];
          if (personaId) {
            whereParts.unshift('persona_id = ?');
            params.unshift(personaId);
          }
          const rows = this.db
            .prepare(`SELECT id FROM mem_items WHERE ${whereParts.join(' AND ')} ORDER BY updated_at DESC LIMIT ?`)
            .all(...params, effLimit);
          for (const r of rows) {
            if (!allowedSet || allowedSet.has(r.id)) out.set(r.id, 0.72);
          }
        } catch {}
      }
    }
    return out;
  }

  close() {
    if (!this.db) return;
    this._vecCache.clear();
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
    const status = input.status ?? existing?.status ?? 'active';
    const eventValidFrom = input.eventValidFrom !== undefined
      ? (input.eventValidFrom === null ? null : Number(input.eventValidFrom))
      : (existing?.event_valid_from ?? null);
    const eventValidTo = input.eventValidTo !== undefined
      ? (input.eventValidTo === null ? null : Number(input.eventValidTo))
      : (existing?.event_valid_to ?? null);
    const relationOp = RELATION_OPS.includes(input.relationOp)
      ? input.relationOp
      : (existing?.relation_op || 'add');
    const supersededBy = input.supersededBy !== undefined
      ? (input.supersededBy ?? null)
      : (existing?.superseded_by ?? null);
    const memorySector = MEMORY_SECTORS.includes(input.memorySector)
      ? input.memorySector
      : (existing?.memory_sector || ((memoryType === 'profile' || memoryType === 'fact') ? 'semantic' : 'episodic'));
    const tagsJson = input.tags !== undefined
      ? JSON.stringify(Array.isArray(input.tags) ? input.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 12) : [])
      : (existing?.tags_json || '[]');

    if (existing) {
      this.db
        .prepare(
          `UPDATE mem_items
           SET layer = ?, memory_type = ?, persona_id = ?, channel = ?, session_id = ?,
               user_id = ?, content = ?, summary_hash = ?, importance = ?, strength = ?,
               half_life_days = ?, is_locked = ?, source_turn_ids = ?, status = ?,
               event_valid_from = ?, event_valid_to = ?, relation_op = ?, superseded_by = ?,
               memory_sector = ?, tags_json = ?, updated_at = ?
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
          status,
          eventValidFrom,
          eventValidTo,
          relationOp,
          supersededBy,
          memorySector,
          tagsJson,
          now,
          id
        );
    } else {
      this.db
        .prepare(
          `INSERT INTO mem_items (
             id, layer, memory_type, persona_id, channel, session_id, user_id,
             content, summary_hash, importance, strength, half_life_days, is_locked,
             access_count, last_recalled_at, source_turn_ids, status,
             event_valid_from, event_valid_to, relation_op, superseded_by,
             memory_sector, tags_json, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
          status,
          eventValidFrom,
          eventValidTo,
          relationOp,
          supersededBy,
          memorySector,
          tagsJson,
          now,
          now
        );
    }

    this._syncFts(id, content, status);
    return this.getMemoryById(id);
  }

  /** 双时态取代：保留旧记忆历史，标明 event_valid_to / superseded_by 并归档 */
  supersedeMemory(oldId, newId, { now = Date.now(), archiveOld = true } = {}) {
    this.ensureOpen();
    if (!oldId || !newId || oldId === newId) return false;
    const nextStatus = archiveOld ? 'archived' : 'active';
    const info = this.db
      .prepare(
        `UPDATE mem_items
         SET superseded_by = ?, event_valid_to = COALESCE(event_valid_to, ?), status = ?, updated_at = ?
         WHERE id = ? AND status = 'active' AND is_locked = 0`
      )
      .run(newId, now, nextStatus, now, oldId);
    if ((info?.changes || 0) > 0) {
      if (archiveOld) {
        this._syncFts(oldId, '', 'archived');
        this._vecCache.delete(oldId);
      }
      return true;
    }
    return false;
  }

  /** 记录记忆之间的联想/演化边（A-MEM / SimpleMem extends/derives） */
  upsertMemoryLink({ personaId = 'default', sourceMemoryId, targetMemoryId, linkType = 'related', weight = 0.6, now = Date.now() } = {}) {
    this.ensureOpen();
    if (!sourceMemoryId || !targetMemoryId || sourceMemoryId === targetMemoryId) return false;
    try {
      this.db
        .prepare(
          `INSERT INTO mem_memory_links (persona_id, source_memory_id, target_memory_id, link_type, weight, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(persona_id, source_memory_id, target_memory_id, link_type)
           DO UPDATE SET weight = MAX(weight, excluded.weight), updated_at = excluded.updated_at`
        )
        .run(personaId, sourceMemoryId, targetMemoryId, String(linkType || 'related'), Number(weight || 0.6), now);
      return true;
    } catch {
      return false;
    }
  }

  listMemoryLinks({ personaId = 'default' } = {}) {
    this.ensureOpen();
    return this.db
      .prepare('SELECT source_memory_id AS sourceId, target_memory_id AS targetId, link_type AS linkType, weight FROM mem_memory_links WHERE persona_id = ?')
      .all(personaId);
  }

  /** 查找 [minSim, maxSim) 区间内的近邻记忆（供 4 路 ADD/UPDATE/INVALIDATE/NOOP 演化与 A-MEM 联想） */
  findNearSemanticNeighbors(personaId, vector, { minSim = 0.68, maxSim = 0.90, layer = 'dynamic', sessionId = null, excludeId = null, limit = 5 } = {}) {
    this.ensureOpen();
    if (!vector || !vector.length) return [];
    const { norm: qNorm } = encodeVector(vector);
    if (!qNorm) return [];
    const qArr = vector instanceof Float32Array ? vector : Float32Array.from(vector);
    const clauses = ["i.persona_id = ?", "i.status = 'active'", 'v.dim = ?'];
    const params = [personaId || 'default', qArr.length];
    if (layer) {
      clauses.push('i.layer = ?');
      params.push(layer);
    }
    if (sessionId) {
      clauses.push('i.session_id = ?');
      params.push(sessionId);
    }
    if (excludeId) {
      clauses.push('i.id != ?');
      params.push(excludeId);
    }
    const rows = this.db
      .prepare(
        `SELECT i.*, v.embedding, v.norm
         FROM mem_items i
         JOIN mem_vectors v ON i.id = v.memory_id
         WHERE ${clauses.join(' AND ')}`
      )
      .all(...params);
    const hits = [];
    for (const row of rows) {
      const vec = decodeVector(row.embedding);
      const sim = cosineSimilarity(qArr, qNorm, vec, row.norm);
      if (sim >= minSim && sim < maxSim) {
        hits.push({ memory: rowToMemory(row), similarity: Number(sim.toFixed(4)) });
      }
    }
    hits.sort((a, b) => b.similarity - a.similarity);
    return hits.slice(0, Math.max(1, Math.min(20, Number(limit) || 5)));
  }

  getMemoryById(id) {
    this.ensureOpen();
    const row = this.db.prepare('SELECT * FROM mem_items WHERE id = ?').get(id);
    return rowToMemory(row);
  }

  upsertVector(memoryId, vector, model) {
    this.ensureOpen();
    const now = Date.now();
    const { blob, dim, norm, vector: vecArr } = encodeVector(vector);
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
    this._cacheVector(memoryId, { model, dim, norm, vector: vecArr });
    this.setMeta('embedding_model', model);
    this.setMeta('embedding_dim', String(dim));
    return { memoryId, dim, norm };
  }

  _cacheVector(memoryId, entry) {
    if (!memoryId || !entry?.vector) return;
    this._vecCache.delete(memoryId);
    this._vecCache.set(memoryId, entry);
    if (this._vecCache.size > 4000) {
      const oldest = this._vecCache.keys().next().value;
      if (oldest !== undefined) this._vecCache.delete(oldest);
    }
  }

  getVectorsByIds(memoryIds) {
    this.ensureOpen();
    if (!memoryIds || !memoryIds.length) return new Map();
    const map = new Map();
    const missing = [];
    for (const id of memoryIds) {
      if (!id) continue;
      const cached = this._vecCache.get(id);
      if (cached) {
        map.set(id, cached);
      } else {
        missing.push(id);
      }
    }
    if (missing.length) {
      for (const batch of chunkArray(missing, 400)) {
        const placeholders = batch.map(() => '?').join(', ');
        const rows = this.db
          .prepare(
            `SELECT memory_id, model, dim, norm, embedding
             FROM mem_vectors
             WHERE memory_id IN (${placeholders})`
          )
          .all(...batch);
        for (const row of rows) {
          const vector = decodeVector(row.embedding);
          if (!vector) continue;
          const entry = {
            model: row.model,
            dim: row.dim,
            norm: row.norm,
            vector,
          };
          this._cacheVector(row.memory_id, entry);
          map.set(row.memory_id, entry);
        }
      }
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
      this.db.prepare('DELETE FROM mem_vectors WHERE memory_id = ?').run(id);
    }
    this._vecCache.delete(id);
    this._syncFts(id, '', 'deleted');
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

  /** M47：批量软归档记忆（默认严格保护 pinned 与 is_locked；仅用户显式二次确认纠错 dynamic 记忆时可传 includeLockedDynamic: true） */
  archiveMemoriesByIds(memoryIds = [], now = Date.now(), { includeLocked = false, includeLockedDynamic = false } = {}) {
    this.ensureOpen();
    if (!memoryIds.length) return 0;
    const stmt = includeLocked
      ? this.db.prepare("UPDATE mem_items SET status = 'archived', updated_at = ? WHERE id = ? AND status = 'active'")
      : includeLockedDynamic
        ? this.db.prepare("UPDATE mem_items SET status = 'archived', updated_at = ? WHERE id = ? AND status = 'active' AND layer != 'pinned'")
        : this.db.prepare("UPDATE mem_items SET status = 'archived', updated_at = ? WHERE id = ? AND status = 'active' AND is_locked = 0 AND layer != 'pinned'");
    let count = 0;
    for (const id of memoryIds) {
      const info = stmt.run(now, id);
      const changed = Number(info?.changes || 0);
      if (changed > 0) {
        this._syncFts(id, '', 'archived');
        this._vecCache.delete(id);
      }
      count += changed;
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
    if (!turnIds || !turnIds.length) return;
    for (const batch of chunkArray(turnIds, 400)) {
      const placeholders = batch.map(() => '?').join(', ');
      this.db
        .prepare(`UPDATE mem_turn_buffer SET summarized = ? WHERE id IN (${placeholders})`)
        .run(state, ...batch);
    }
  }

  /** 清理超过 retentionDays 天且已总结/已跳过的历史对话缓冲，控制 DB 体积 */
  pruneSummarizedTurns(retentionDays = 7, now = Date.now()) {
    this.ensureOpen();
    const cutoff = now - Math.max(1, Number(retentionDays) || 7) * 86400000;
    const res = this.db
      .prepare('DELETE FROM mem_turn_buffer WHERE summarized != 0 AND created_at < ?')
      .run(cutoff);
    return Number(res?.changes || 0);
  }

  recordRecallTrace(trace, maxRows = 150) {
    this.ensureOpen();
    const id = trace.id || crypto.randomUUID();
    const now = trace.createdAt ?? Date.now();
    const compactCandidates = Array.isArray(trace.candidates) ? trace.candidates.slice(0, 8) : [];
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
        String(trace.query || '').slice(0, 300),
        trace.mode || 'chat',
        trace.skippedReason ?? null,
        JSON.stringify(compactCandidates),
        JSON.stringify(trace.injectedIds || []),
        trace.latencyMs ?? 0,
        now
      );

    this._traceWriteCount += 1;
    if (maxRows !== 150 || this._traceWriteCount % 25 === 0) {
      this.db
        .prepare(
          `DELETE FROM mem_recall_traces
           WHERE id NOT IN (
             SELECT id FROM mem_recall_traces ORDER BY created_at DESC LIMIT ?
           )`
        )
        .run(maxRows);
    }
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
      candidates: safeJsonParse(r.candidates_json, []),
      injectedIds: safeJsonParse(r.injected_ids_json, []),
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
        allowedPersonas: safeJsonParse(r.allowed_personas_json, []),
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
    const allowed = safeJsonParse(row.allowed_personas_json, []);
    return Array.isArray(allowed) && (allowed.includes('*') || allowed.includes(personaId));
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

  /** 轻量桥接：将统一图片库的 media_id (ma_xxx) 挂接到实体或情节记忆（无跨库外键） */
  linkMedia({
    personaId = 'default',
    mediaId = '',
    entityId = '',
    memoryId = '',
    relation = 'depicts',
    scopeId = 'global',
  } = {}) {
    this.ensureOpen();
    const mid = String(mediaId || '').trim().toLowerCase();
    const eid = String(entityId || '').trim();
    const memId = String(memoryId || '').trim();
    if (!mid || (!eid && !memId)) return false;
    const rel = String(relation || 'depicts').trim().slice(0, 32) || 'depicts';
    const sc = String(scopeId || 'global').trim() || 'global';
    this.db
      .prepare(
        `INSERT INTO mem_media_links (persona_id, media_id, entity_id, memory_id, relation, scope_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(persona_id, media_id, entity_id, memory_id, relation)
         DO UPDATE SET scope_id = CASE WHEN mem_media_links.scope_id = 'global' THEN excluded.scope_id ELSE mem_media_links.scope_id END, created_at = excluded.created_at`
      )
      .run(personaId, mid, eid, memId, rel, sc, Date.now());
    return true;
  }

  /** 按命中的实体与记忆 ID 反查关联图片 ID（严格按 scope_id 做隐私硬过滤） */
  findLinkedMediaIds({
    personaId = 'default',
    entityIds = [],
    memoryIds = [],
    scopeId = 'global',
    limit = 6,
  } = {}) {
    this.ensureOpen();
    const eids = Array.from(new Set((entityIds || []).map((x) => String(x || '').trim()).filter(Boolean)));
    const mids = Array.from(new Set((memoryIds || []).map((x) => String(x || '').trim()).filter(Boolean)));
    if (!eids.length && !mids.length) return [];
    const sc = String(scopeId || 'global').trim() || 'global';
    const scopeClause = sc !== 'global' ? "(scope_id = 'global' OR scope_id = ?)" : "scope_id = 'global'";
    const scopeParams = sc !== 'global' ? [sc] : [];
    const matchClauses = [];
    const matchParams = [];
    if (eids.length) {
      matchClauses.push(`entity_id IN (${eids.map(() => '?').join(',')})`);
      matchParams.push(...eids);
    }
    if (mids.length) {
      matchClauses.push(`memory_id IN (${mids.map(() => '?').join(',')})`);
      matchParams.push(...mids);
    }
    const rows = this.db
      .prepare(
        `SELECT media_id, MAX(created_at) AS latest_at
         FROM mem_media_links
         WHERE persona_id = ? AND ${scopeClause} AND (${matchClauses.join(' OR ')})
         GROUP BY media_id
         ORDER BY latest_at DESC
         LIMIT ?`
      )
      .all(personaId, ...scopeParams, ...matchParams, Math.max(1, Math.min(20, Number(limit) || 6)));
    return rows.map((r) => r.media_id);
  }

  deleteMediaLinks(mediaId) {
    this.ensureOpen();
    const mid = String(mediaId || '').trim().toLowerCase();
    if (!mid) return 0;
    return this.db.prepare('DELETE FROM mem_media_links WHERE media_id = ?').run(mid).changes || 0;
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

    const delIds = this.db
      .prepare(`SELECT id FROM mem_items WHERE persona_id = ? AND user_id IN (${placeholders})`)
      .all(personaId, ...uniq)
      .map((r) => r.id);
    const delItems = this.db
      .prepare(`DELETE FROM mem_items WHERE persona_id = ? AND user_id IN (${placeholders})`)
      .run(personaId, ...uniq);
    for (const id of delIds) {
      this._syncFts(id, '', 'deleted');
      this._vecCache.delete(id);
    }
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
