import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { mkdirSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  chunkArray,
  cosineSimilarity,
  decodeFloat32Vector,
  encodeFloat32Vector,
  safeJsonParse,
} from '../shared/vector-text.mjs';

export function normalizeKey(str) {
  return String(str ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '');
}

export function encodeLearnVector(vector) {
  return encodeFloat32Vector(vector);
}

export function decodeLearnVector(blob) {
  return decodeFloat32Vector(blob);
}

export function cosineSim(vecA, normA, vecB, normB) {
  return cosineSimilarity(vecA, vecB, normA, normB);
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS learn_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS learn_raw_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel TEXT NOT NULL DEFAULT 'qq',
  scope_id TEXT NOT NULL,
  user_id TEXT NOT NULL DEFAULT '',
  user_name TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL,
  processed_jargon INTEGER NOT NULL DEFAULT 0,
  processed_style INTEGER NOT NULL DEFAULT 0,
  processed_persona INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_learn_raw_scope ON learn_raw_messages (scope_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_learn_raw_pending ON learn_raw_messages (processed_jargon, processed_style, scope_id);

CREATE TABLE IF NOT EXISTS learn_jargon (
  id TEXT PRIMARY KEY,
  term TEXT NOT NULL,
  term_key TEXT NOT NULL,
  scope_id TEXT NOT NULL DEFAULT 'global',
  is_global INTEGER NOT NULL DEFAULT 0,
  meaning TEXT NOT NULL DEFAULT '',
  context_sample TEXT NOT NULL DEFAULT '',
  occurrences INTEGER NOT NULL DEFAULT 1,
  confidence REAL NOT NULL DEFAULT 0.6,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  source_type TEXT NOT NULL DEFAULT 'auto',
  use_count INTEGER NOT NULL DEFAULT 0,
  last_used_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (scope_id, term_key)
);
CREATE INDEX IF NOT EXISTS idx_learn_jargon_status ON learn_jargon (status, scope_id, is_global);

CREATE TABLE IF NOT EXISTS learn_style_samples (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL DEFAULT 'expression' CHECK (kind IN ('expression', 'few_shot', 'style')),
  scope_id TEXT NOT NULL DEFAULT 'global',
  situation TEXT NOT NULL DEFAULT '',
  label TEXT NOT NULL,
  label_key TEXT NOT NULL,
  example_user TEXT NOT NULL DEFAULT '',
  example_reply TEXT NOT NULL DEFAULT '',
  meaning TEXT NOT NULL DEFAULT '',
  avoid_in TEXT NOT NULL DEFAULT '',
  confidence REAL NOT NULL DEFAULT 0.65,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  source_type TEXT NOT NULL DEFAULT 'auto',
  use_count INTEGER NOT NULL DEFAULT 0,
  negative_count INTEGER NOT NULL DEFAULT 0,
  cooldown_until INTEGER NOT NULL DEFAULT 0,
  last_used_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (scope_id, label_key)
);
CREATE INDEX IF NOT EXISTS idx_learn_style_status ON learn_style_samples (status, scope_id, cooldown_until);

CREATE TABLE IF NOT EXISTS learn_persona_reviews (
  id TEXT PRIMARY KEY,
  scope_id TEXT NOT NULL DEFAULT 'global',
  title TEXT NOT NULL,
  proposed_patch TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  evidence_json TEXT NOT NULL DEFAULT '[]',
  confidence REAL NOT NULL DEFAULT 0.65,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'reverted')),
  backup_id TEXT,
  applied_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_learn_persona_status ON learn_persona_reviews (status, created_at DESC);

CREATE TABLE IF NOT EXISTS learn_persona_backups (
  id TEXT PRIMARY KEY,
  reason TEXT NOT NULL DEFAULT '',
  active_patches_json TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS learn_social_affection (
  id TEXT PRIMARY KEY,
  scope_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  user_name TEXT NOT NULL DEFAULT '',
  score REAL NOT NULL DEFAULT 50.0,
  level TEXT NOT NULL DEFAULT '初识',
  mood_tag TEXT NOT NULL DEFAULT '平和',
  interaction_count INTEGER NOT NULL DEFAULT 0,
  positive_count INTEGER NOT NULL DEFAULT 0,
  negative_count INTEGER NOT NULL DEFAULT 0,
  impression TEXT NOT NULL DEFAULT '',
  last_interacted_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (scope_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_learn_affection_score ON learn_social_affection (scope_id, score DESC);

CREATE TABLE IF NOT EXISTS learn_batches (
  id TEXT PRIMARY KEY,
  batch_type TEXT NOT NULL,
  scope_id TEXT NOT NULL DEFAULT 'global',
  processed_messages INTEGER NOT NULL DEFAULT 0,
  created_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ok',
  detail TEXT NOT NULL DEFAULT '',
  latency_ms INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_learn_batches_time ON learn_batches (created_at DESC);

CREATE TABLE IF NOT EXISTS learn_vectors (
  item_type TEXT NOT NULL CHECK (item_type IN ('style', 'jargon')),
  item_id TEXT NOT NULL,
  model TEXT NOT NULL,
  dim INTEGER NOT NULL,
  norm REAL NOT NULL,
  embedding BLOB NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (item_type, item_id)
);
CREATE INDEX IF NOT EXISTS idx_learn_vectors_model ON learn_vectors (item_type, model);
`;

export function calcAffectionLevel(score) {
  const s = Number(score ?? 50);
  if (s >= 90) return '挚爱';
  if (s >= 78) return '挚友';
  if (s >= 65) return '好友';
  if (s >= 52) return '熟人';
  if (s >= 35) return '初识';
  return '戒备';
}

export class LearningStore {
  constructor(dbPath) {
    this.dbPath = dbPath;
    this.db = null;
    this._vecCache = new Map(); // `${itemType}:${itemId}` -> { model, dim, norm, vector }
  }

  init() {
    if (this.db) return;
    if (this.dbPath !== ':memory:') {
      mkdirSync(dirname(this.dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(this.dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this.db.exec('PRAGMA temp_store = MEMORY;');
    this.db.exec(SCHEMA_SQL);
    this.setMeta('schema_version', '1');
  }

  close() {
    this._vecCache.clear();
    if (this.db) {
      this.db.close();
      this.db = null;
    }
  }

  setMeta(key, value) {
    this.db.prepare(
      'INSERT INTO learn_meta (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at'
    ).run(String(key), String(value), Date.now());
  }

  getMeta(key) {
    const row = this.db.prepare('SELECT value FROM learn_meta WHERE key = ?').get(String(key));
    return row ? row.value : null;
  }

  // === Raw Messages ===
  appendRawMessage({ channel = 'qq', scopeId = 'global', userId = '', userName = '', role = 'user', content = '', createdAt = Date.now() }) {
    const text = String(content || '').trim();
    if (!text) return null;
    const info = this.db.prepare(
      `INSERT INTO learn_raw_messages (channel, scope_id, user_id, user_name, role, content, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(channel, scopeId, String(userId || ''), String(userName || ''), role, text.slice(0, 1200), createdAt);
    return Number(info.lastInsertRowid);
  }

  listPendingMessages(kind = 'jargon', { scopeId = '', limit = 60 } = {}) {
    const col = kind === 'style' ? 'processed_style' : kind === 'persona' ? 'processed_persona' : 'processed_jargon';
    if (scopeId) {
      return this.db.prepare(
        `SELECT * FROM learn_raw_messages WHERE ${col} = 0 AND scope_id = ? ORDER BY id ASC LIMIT ?`
      ).all(scopeId, limit);
    }
    return this.db.prepare(
      `SELECT * FROM learn_raw_messages WHERE ${col} = 0 ORDER BY id ASC LIMIT ?`
    ).all(limit);
  }

  markMessagesProcessed(kind, ids = []) {
    if (!ids.length) return;
    const col = kind === 'style' ? 'processed_style' : kind === 'persona' ? 'processed_persona' : 'processed_jargon';
    const stmt = this.db.prepare(`UPDATE learn_raw_messages SET ${col} = 1 WHERE id = ?`);
    for (const id of ids) stmt.run(id);
  }

  listDistinctPendingScopes(kind = 'jargon') {
    const col = kind === 'style' ? 'processed_style' : kind === 'persona' ? 'processed_persona' : 'processed_jargon';
    return this.db.prepare(
      `SELECT scope_id, count(*) AS cnt FROM learn_raw_messages WHERE ${col} = 0 GROUP BY scope_id`
    ).all();
  }

  pruneOldRawMessages(keepMax = 1500, maxAgeDays = 14) {
    let deleted = 0;
    const cutoffTs = Date.now() - Math.max(1, Number(maxAgeDays) || 14) * 86400000;
    const oldInfo = this.db.prepare('DELETE FROM learn_raw_messages WHERE created_at < ?').run(cutoffTs);
    deleted += Number(oldInfo.changes || 0);
    const row = this.db.prepare('SELECT count(*) AS n FROM learn_raw_messages').get();
    if ((row?.n || 0) <= keepMax) return deleted;
    const cut = this.db.prepare(
      'SELECT id FROM learn_raw_messages ORDER BY id DESC LIMIT 1 OFFSET ?'
    ).get(keepMax);
    if (!cut) return deleted;
    const info = this.db.prepare(
      'DELETE FROM learn_raw_messages WHERE id < ? AND processed_jargon = 1 AND processed_style = 1 AND processed_persona = 1'
    ).run(cut.id);
    return deleted + Number(info.changes || 0);
  }

  pruneMaintenance({ maxBatches = 200, maxBackups = 30 } = {}) {
    try {
      this.db.prepare(
        'DELETE FROM learn_batches WHERE id NOT IN (SELECT id FROM learn_batches ORDER BY created_at DESC LIMIT ?)'
      ).run(Math.max(20, maxBatches));
      this.db.prepare(
        'DELETE FROM learn_persona_backups WHERE id NOT IN (SELECT id FROM learn_persona_backups ORDER BY created_at DESC LIMIT ?)'
      ).run(Math.max(5, maxBackups));
      // 清理已拒绝项的孤儿向量释放存储体积
      this.db.prepare(
        "DELETE FROM learn_vectors WHERE (item_type = 'jargon' AND item_id IN (SELECT id FROM learn_jargon WHERE status = 'rejected')) OR (item_type = 'style' AND item_id IN (SELECT id FROM learn_style_samples WHERE status = 'rejected'))"
      ).run();
    } catch {}
  }

  // === Jargon ===
  upsertJargon({
    id = null,
    term,
    scopeId = 'global',
    isGlobal = false,
    meaning = '',
    contextSample = '',
    occurrences = 1,
    confidence = 0.6,
    status = 'pending',
    sourceType = 'auto',
  }) {
    const cleanTerm = String(term || '').trim();
    const termKey = normalizeKey(cleanTerm);
    if (!cleanTerm || !termKey) return null;
    const now = Date.now();
    const effScope = isGlobal ? 'global' : (scopeId || 'global');
    const existing = id
      ? this.db.prepare('SELECT * FROM learn_jargon WHERE id = ?').get(id)
      : (this.db.prepare('SELECT * FROM learn_jargon WHERE scope_id = ? AND term_key = ?').get(effScope, termKey)
        || this.db.prepare("SELECT * FROM learn_jargon WHERE term_key = ? AND status = 'rejected' LIMIT 1").get(termKey));

    if (existing) {
      if (!id && existing.status === 'rejected') {
        return existing;
      }
      const nextStatus = id ? status : (existing.status === 'approved' ? 'approved' : status);
      const nextMeaning = String(meaning || '').trim() || existing.meaning;
      const nextCtx = String(contextSample || '').trim() || existing.context_sample;
      const nextOcc = id ? Math.max(1, Number(occurrences || existing.occurrences)) : (existing.occurrences + Math.max(1, Number(occurrences || 1)));
      const nextConf = Math.max(Number(existing.confidence || 0), Number(confidence || 0.6));
      // 避免跨 scope 改键触发 UNIQUE(scope_id, term_key) 崩溃
      const conflict = (existing.scope_id !== effScope || existing.term_key !== termKey)
        ? this.db.prepare('SELECT id FROM learn_jargon WHERE scope_id = ? AND term_key = ? AND id != ?').get(effScope, termKey, existing.id)
        : null;
      const safeScope = conflict ? existing.scope_id : effScope;
      const safeTermKey = conflict ? existing.term_key : termKey;
      this.db.prepare(
        `UPDATE learn_jargon
         SET term=?, term_key=?, scope_id=?, is_global=?, meaning=?, context_sample=?, occurrences=?, confidence=?, status=?, updated_at=?
         WHERE id=?`
      ).run(cleanTerm, safeTermKey, safeScope, isGlobal ? 1 : 0, nextMeaning, nextCtx, nextOcc, nextConf, nextStatus, now, existing.id);
      if (nextStatus === 'rejected') this.deleteVector('jargon', existing.id);
      return this.db.prepare('SELECT * FROM learn_jargon WHERE id = ?').get(existing.id);
    }

    const newId = id || randomUUID();
    this.db.prepare(
      `INSERT INTO learn_jargon (id, term, term_key, scope_id, is_global, meaning, context_sample, occurrences, confidence, status, source_type, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      newId, cleanTerm, termKey, effScope, isGlobal ? 1 : 0,
      String(meaning || '').trim(), String(contextSample || '').trim(),
      Math.max(1, Number(occurrences || 1)), Number(confidence || 0.6),
      status, sourceType, now, now
    );
    return this.db.prepare('SELECT * FROM learn_jargon WHERE id = ?').get(newId);
  }

  listJargon({ status = '', scopeId = '', keyword = '', limit = 100 } = {}) {
    const conds = [];
    const params = [];
    if (status) { conds.push('status = ?'); params.push(status); }
    if (scopeId) { conds.push("(scope_id = ? OR is_global = 1 OR scope_id = 'global')"); params.push(scopeId); }
    if (keyword) {
      conds.push('(term LIKE ? OR meaning LIKE ?)');
      const kw = `%${keyword}%`;
      params.push(kw, kw);
    }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    return this.db.prepare(
      `SELECT * FROM learn_jargon ${where} ORDER BY updated_at DESC LIMIT ?`
    ).all(...params, limit);
  }

  updateJargonStatus(id, status) {
    this.db.prepare('UPDATE learn_jargon SET status = ?, updated_at = ? WHERE id = ?').run(status, Date.now(), id);
    if (status === 'rejected') this.deleteVector('jargon', id);
    return this.db.prepare('SELECT * FROM learn_jargon WHERE id = ?').get(id);
  }

  markJargonUsed(ids = []) {
    if (!ids.length) return;
    const now = Date.now();
    const stmt = this.db.prepare('UPDATE learn_jargon SET use_count = use_count + 1, last_used_at = ?, updated_at = ? WHERE id = ?');
    for (const id of ids) stmt.run(now, now, id);
  }

  deleteJargon(id) {
    const info = this.db.prepare('DELETE FROM learn_jargon WHERE id = ?').run(id);
    this.deleteVector('jargon', id);
    return { deleted: Number(info.changes || 0) > 0 };
  }

  // === Style & Few-shot Samples ===
  upsertStyleSample({
    id = null,
    kind = 'expression',
    scopeId = 'global',
    situation = '',
    label,
    exampleUser = '',
    exampleReply = '',
    meaning = '',
    avoidIn = '',
    confidence = 0.65,
    status = 'pending',
    sourceType = 'auto',
  }) {
    const cleanLabel = String(label || '').trim();
    const labelKey = normalizeKey(cleanLabel || `${situation}_${exampleReply}`);
    if (!cleanLabel || !labelKey) return null;
    const now = Date.now();
    const effScope = scopeId || 'global';
    const cleanReply = String(exampleReply || '').trim();
    const existing = id
      ? this.db.prepare('SELECT * FROM learn_style_samples WHERE id = ?').get(id)
      : (this.db.prepare('SELECT * FROM learn_style_samples WHERE scope_id = ? AND label_key = ?').get(effScope, labelKey)
        || this.db.prepare("SELECT * FROM learn_style_samples WHERE label_key = ? AND status = 'rejected' LIMIT 1").get(labelKey)
        || (cleanReply.length >= 6
          ? this.db.prepare("SELECT * FROM learn_style_samples WHERE example_reply = ? ORDER BY CASE status WHEN 'rejected' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END LIMIT 1").get(cleanReply)
          : null));

    if (existing) {
      if (!id && existing.status === 'rejected') {
        return existing;
      }
      const nextStatus = id ? status : (existing.status === 'approved' ? 'approved' : status);
      // 若通过 example_reply 命中其他 scope 的已有记录，先检查唯一键防 UNIQUE(scope_id, label_key) 崩溃
      const conflict = (existing.scope_id !== effScope || existing.label_key !== labelKey)
        ? this.db.prepare('SELECT id FROM learn_style_samples WHERE scope_id = ? AND label_key = ? AND id != ?').get(effScope, labelKey, existing.id)
        : null;
      const safeScope = conflict ? existing.scope_id : effScope;
      const safeLabelKey = conflict ? existing.label_key : labelKey;
      this.db.prepare(
        `UPDATE learn_style_samples
         SET kind=?, scope_id=?, situation=?, label=?, label_key=?, example_user=?, example_reply=?, meaning=?, avoid_in=?, confidence=?, status=?, updated_at=?
         WHERE id=?`
      ).run(
        kind || existing.kind,
        safeScope,
        String(situation || '').trim() || existing.situation,
        cleanLabel,
        safeLabelKey,
        String(exampleUser || '').trim() || existing.example_user,
        String(exampleReply || '').trim() || existing.example_reply,
        String(meaning || '').trim() || existing.meaning,
        String(avoidIn || '').trim() || existing.avoid_in,
        Math.max(Number(existing.confidence || 0), Number(confidence || 0.65)),
        nextStatus,
        now,
        existing.id
      );
      if (nextStatus === 'rejected') this.deleteVector('style', existing.id);
      return this.db.prepare('SELECT * FROM learn_style_samples WHERE id = ?').get(existing.id);
    }

    const newId = id || randomUUID();
    this.db.prepare(
      `INSERT INTO learn_style_samples
       (id, kind, scope_id, situation, label, label_key, example_user, example_reply, meaning, avoid_in, confidence, status, source_type, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      newId, kind, effScope, String(situation || '').trim(), cleanLabel, labelKey,
      String(exampleUser || '').trim(), String(exampleReply || '').trim(),
      String(meaning || '').trim(), String(avoidIn || '').trim(),
      Number(confidence || 0.65), status, sourceType, now, now
    );
    return this.db.prepare('SELECT * FROM learn_style_samples WHERE id = ?').get(newId);
  }

  listStyleSamples({ status = '', scopeId = '', kind = '', keyword = '', limit = 100 } = {}) {
    const conds = [];
    const params = [];
    if (status) { conds.push('status = ?'); params.push(status); }
    if (kind) { conds.push('kind = ?'); params.push(kind); }
    if (scopeId) { conds.push("(scope_id = ? OR scope_id = 'global')"); params.push(scopeId); }
    if (keyword) {
      conds.push('(label LIKE ? OR situation LIKE ? OR meaning LIKE ? OR example_reply LIKE ?)');
      const kw = `%${keyword}%`;
      params.push(kw, kw, kw, kw);
    }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    return this.db.prepare(
      `SELECT * FROM learn_style_samples ${where} ORDER BY updated_at DESC LIMIT ?`
    ).all(...params, limit);
  }

  updateStyleStatus(id, status) {
    this.db.prepare('UPDATE learn_style_samples SET status = ?, cooldown_until = 0, updated_at = ? WHERE id = ?').run(status, Date.now(), id);
    if (status === 'rejected') this.deleteVector('style', id);
    return this.db.prepare('SELECT * FROM learn_style_samples WHERE id = ?').get(id);
  }

  markStyleUsed(ids = [], cooldownMs = 10 * 60 * 1000) {
    if (!ids.length) return;
    const now = Date.now();
    const stmt = this.db.prepare(
      'UPDATE learn_style_samples SET use_count = use_count + 1, last_used_at = ?, cooldown_until = ?, updated_at = ? WHERE id = ?'
    );
    for (const id of ids) stmt.run(now, now + cooldownMs, now, id);
  }

  penalizeStyleSample(id, cooldownMs = 24 * 60 * 60 * 1000) {
    const cur = this.db.prepare('SELECT * FROM learn_style_samples WHERE id = ?').get(id);
    if (!cur) return null;
    const now = Date.now();
    const nextNeg = Number(cur.negative_count || 0) + 1;
    const nextStatus = nextNeg >= 3 ? 'rejected' : cur.status;
    this.db.prepare(
      'UPDATE learn_style_samples SET negative_count = ?, status = ?, cooldown_until = ?, updated_at = ? WHERE id = ?'
    ).run(nextNeg, nextStatus, now + cooldownMs, now, id);
    if (nextStatus === 'rejected') this.deleteVector('style', id);
    return this.db.prepare('SELECT * FROM learn_style_samples WHERE id = ?').get(id);
  }

  deleteStyleSample(id) {
    const info = this.db.prepare('DELETE FROM learn_style_samples WHERE id = ?').run(id);
    this.deleteVector('style', id);
    return { deleted: Number(info.changes || 0) > 0 };
  }

  // === Vectors (Style & Jargon) ===
  _cacheVec(itemType, itemId, entry) {
    const key = `${itemType}:${itemId}`;
    this._vecCache.delete(key);
    this._vecCache.set(key, entry);
    if (this._vecCache.size > 3000) {
      const oldest = this._vecCache.keys().next().value;
      if (oldest !== undefined) this._vecCache.delete(oldest);
    }
  }

  upsertVector(itemType, itemId, vector, model = 'bge-base-zh-v1.5') {
    if (!vector || !vector.length) return null;
    const now = Date.now();
    const { blob, dim, norm, vector: vecArr } = encodeLearnVector(vector);
    this.db.prepare(
      `INSERT INTO learn_vectors (item_type, item_id, model, dim, norm, embedding, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(item_type, item_id) DO UPDATE SET
         model = excluded.model,
         dim = excluded.dim,
         norm = excluded.norm,
         embedding = excluded.embedding,
         updated_at = excluded.updated_at`
    ).run(itemType, String(itemId), String(model), dim, norm, blob, now);
    this._cacheVec(itemType, String(itemId), { model: String(model), dim, norm, vector: vecArr });
    this.setMeta('embedding_model', String(model));
    this.setMeta('embedding_dim', String(dim));
    return { itemType, itemId: String(itemId), dim, norm };
  }

  deleteVector(itemType, itemId) {
    this._vecCache.delete(`${itemType}:${itemId}`);
    this.db.prepare('DELETE FROM learn_vectors WHERE item_type = ? AND item_id = ?').run(itemType, String(itemId));
  }

  getVectorsByIds(itemType, ids = []) {
    if (!ids || !ids.length) return new Map();
    const map = new Map();
    const missing = [];
    for (const rawId of ids) {
      const id = String(rawId || '');
      if (!id) continue;
      const hit = this._vecCache.get(`${itemType}:${id}`);
      if (hit) map.set(id, hit);
      else missing.push(id);
    }
    if (missing.length) {
      for (const batch of chunkArray(missing, 400)) {
        const placeholders = batch.map(() => '?').join(', ');
        const rows = this.db.prepare(
          `SELECT item_id, model, dim, norm, embedding
           FROM learn_vectors
           WHERE item_type = ? AND item_id IN (${placeholders})`
        ).all(itemType, ...batch);
        for (const row of rows) {
          const vec = decodeLearnVector(row.embedding);
          if (vec) {
            const entry = { model: row.model, dim: row.dim, norm: row.norm, vector: vec };
            this._cacheVec(itemType, row.item_id, entry);
            map.set(row.item_id, entry);
          }
        }
      }
    }
    return map;
  }

  listItemsMissingVector(itemType, model = '', { force = false, limit = 500 } = {}) {
    const table = itemType === 'jargon' ? 'learn_jargon' : 'learn_style_samples';
    if (force || !model) {
      return this.db.prepare(
        `SELECT t.* FROM ${table} t
         ${force
           ? "WHERE t.status != 'rejected'"
           : "LEFT JOIN learn_vectors v ON v.item_type = ? AND v.item_id = t.id WHERE t.status != 'rejected' AND v.item_id IS NULL"}
         ORDER BY t.updated_at DESC LIMIT ?`
      ).all(...(force ? [limit] : [itemType, limit]));
    }
    return this.db.prepare(
      `SELECT t.* FROM ${table} t
       LEFT JOIN learn_vectors v ON v.item_type = ? AND v.item_id = t.id
       WHERE t.status != 'rejected' AND (v.item_id IS NULL OR v.model != ?)
       ORDER BY t.updated_at DESC LIMIT ?`
    ).all(itemType, String(model), limit);
  }

  findSemanticDuplicateStyle(vector, { scopeId = 'global', threshold = 0.87 } = {}) {
    if (!vector || !vector.length || !(threshold > 0)) return null;
    const { norm: qNorm } = encodeLearnVector(vector);
    if (!qNorm) return null;
    const qArr = vector instanceof Float32Array ? vector : Float32Array.from(vector);
    const rows = this.db.prepare(
      `SELECT s.*, v.embedding, v.norm
       FROM learn_style_samples s
       JOIN learn_vectors v ON v.item_type = 'style' AND v.item_id = s.id
       WHERE s.status != 'rejected'
         AND (s.scope_id = ? OR s.scope_id = 'global')
         AND v.dim = ?`
    ).all(scopeId || 'global', qArr.length);
    let best = null;
    for (const row of rows) {
      const vec = decodeLearnVector(row.embedding);
      const sim = cosineSim(qArr, qNorm, vec, row.norm);
      if (sim >= threshold && (!best || sim > best.similarity)) {
        best = { item: row, similarity: Number(sim.toFixed(4)) };
      }
    }
    return best;
  }

  // === Persona Reviews & Backups ===
  createPersonaReview({ scopeId = 'global', title, proposedPatch, reason = '', evidence = [], confidence = 0.65 }) {
    const now = Date.now();
    const id = randomUUID();
    this.db.prepare(
      `INSERT INTO learn_persona_reviews (id, scope_id, title, proposed_patch, reason, evidence_json, confidence, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`
    ).run(id, scopeId || 'global', String(title || '人格演化提案').trim(), String(proposedPatch || '').trim(), String(reason || '').trim(), JSON.stringify(evidence || []), Number(confidence || 0.65), now, now);
    return this.db.prepare('SELECT * FROM learn_persona_reviews WHERE id = ?').get(id);
  }

  listPersonaReviews({ status = '', limit = 50 } = {}) {
    const rows = status
      ? this.db.prepare('SELECT * FROM learn_persona_reviews WHERE status = ? ORDER BY updated_at DESC LIMIT ?').all(status, limit)
      : this.db.prepare('SELECT * FROM learn_persona_reviews ORDER BY updated_at DESC LIMIT ?').all(limit);
    return rows.map(r => ({ ...r, evidence: safeJsonParse(r.evidence_json, []) }));
  }

  createPersonaBackup(reason = '自动备份') {
    const active = this.db.prepare("SELECT id, scope_id, title, proposed_patch FROM learn_persona_reviews WHERE status = 'approved' ORDER BY applied_at ASC").all();
    const id = randomUUID();
    const now = Date.now();
    this.db.prepare(
      'INSERT INTO learn_persona_backups (id, reason, active_patches_json, created_at) VALUES (?, ?, ?, ?)'
    ).run(id, reason, JSON.stringify(active), now);
    return this.db.prepare('SELECT * FROM learn_persona_backups WHERE id = ?').get(id);
  }

  listPersonaBackups(limit = 20) {
    return this.db.prepare('SELECT * FROM learn_persona_backups ORDER BY created_at DESC LIMIT ?').all(limit)
      .map(b => ({ ...b, active_patches: safeJsonParse(b.active_patches_json, []) }));
  }

  approvePersonaReview(id) {
    const row = this.db.prepare('SELECT * FROM learn_persona_reviews WHERE id = ?').get(id);
    if (!row) return null;
    const backup = this.createPersonaBackup(`批准提案「${row.title}」前快照`);
    const now = Date.now();
    this.db.prepare(
      "UPDATE learn_persona_reviews SET status = 'approved', backup_id = ?, applied_at = ?, updated_at = ? WHERE id = ?"
    ).run(backup.id, now, now, id);
    return {
      review: this.db.prepare('SELECT * FROM learn_persona_reviews WHERE id = ?').get(id),
      backup,
    };
  }

  updatePersonaReviewStatus(id, status) {
    this.db.prepare('UPDATE learn_persona_reviews SET status = ?, updated_at = ? WHERE id = ?').run(status, Date.now(), id);
    return this.db.prepare('SELECT * FROM learn_persona_reviews WHERE id = ?').get(id);
  }

  restorePersonaBackup(backupId) {
    const backup = this.db.prepare('SELECT * FROM learn_persona_backups WHERE id = ?').get(backupId);
    if (!backup) return null;
    const targetPatches = safeJsonParse(backup.active_patches_json, []);
    const targetIds = new Set(targetPatches.map(p => p.id));
    const now = Date.now();
    const allApproved = this.db.prepare("SELECT id FROM learn_persona_reviews WHERE status = 'approved'").all();
    for (const r of allApproved) {
      if (!targetIds.has(r.id)) {
        this.db.prepare("UPDATE learn_persona_reviews SET status = 'reverted', updated_at = ? WHERE id = ?").run(now, r.id);
      }
    }
    for (const id of targetIds) {
      this.db.prepare("UPDATE learn_persona_reviews SET status = 'approved', updated_at = ? WHERE id = ?").run(now, id);
    }
    return { restoredBackupId: backupId, activeCount: targetIds.size };
  }

  deletePersonaReview(id) {
    const info = this.db.prepare('DELETE FROM learn_persona_reviews WHERE id = ?').run(id);
    return { deleted: Number(info.changes || 0) > 0 };
  }

  // === Social Affection ===
  getAffection(scopeId, userId) {
    return this.db.prepare('SELECT * FROM learn_social_affection WHERE scope_id = ? AND user_id = ?').get(scopeId, String(userId));
  }

  upsertAffection({ scopeId = 'global', userId, userName = '', scoreDelta = 0, absoluteScore = null, moodTag = null, impression = null, isPositive = false, isNegative = false }) {
    const uid = String(userId || '').trim();
    if (!uid) return null;
    const now = Date.now();
    const cur = this.getAffection(scopeId, uid);
    const hasAbsolute = absoluteScore !== null && absoluteScore !== undefined && Number.isFinite(Number(absoluteScore));
    const safeDelta = Number.isFinite(Number(scoreDelta)) ? Number(scoreDelta) : 0;
    if (cur) {
      const curScore = Number.isFinite(Number(cur.score)) ? Number(cur.score) : 50;
      const nextScore = hasAbsolute
        ? Math.max(0, Math.min(100, Number(absoluteScore)))
        : Math.max(0, Math.min(100, curScore + safeDelta));
      const nextLevel = calcAffectionLevel(nextScore);
      this.db.prepare(
        `UPDATE learn_social_affection
         SET user_name=?, score=?, level=?, mood_tag=?, interaction_count=interaction_count+?, positive_count=positive_count+?, negative_count=negative_count+?, impression=?, last_interacted_at=?, updated_at=?
         WHERE id=?`
      ).run(
        String(userName || '').trim() || cur.user_name,
        Number(nextScore.toFixed(2)),
        nextLevel,
        moodTag ?? cur.mood_tag,
        hasAbsolute ? 0 : 1,
        isPositive ? 1 : 0,
        isNegative ? 1 : 0,
        impression !== null && impression !== undefined ? String(impression) : cur.impression,
        now,
        now,
        cur.id
      );
      return this.db.prepare('SELECT * FROM learn_social_affection WHERE id = ?').get(cur.id);
    }

    const initScore = hasAbsolute
      ? Math.max(0, Math.min(100, Number(absoluteScore)))
      : Math.max(0, Math.min(100, 50 + safeDelta));
    const id = randomUUID();
    this.db.prepare(
      `INSERT INTO learn_social_affection
       (id, scope_id, user_id, user_name, score, level, mood_tag, interaction_count, positive_count, negative_count, impression, last_interacted_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id, scopeId, uid, String(userName || '').trim(),
      Number(initScore.toFixed(2)), calcAffectionLevel(initScore),
      moodTag || '平和', hasAbsolute ? 0 : 1,
      isPositive ? 1 : 0, isNegative ? 1 : 0,
      impression ? String(impression) : '', now, now, now
    );
    return this.db.prepare('SELECT * FROM learn_social_affection WHERE id = ?').get(id);
  }

  listAffection({ scopeId = '', limit = 50 } = {}) {
    if (scopeId) {
      return this.db.prepare('SELECT * FROM learn_social_affection WHERE scope_id = ? ORDER BY score DESC, interaction_count DESC LIMIT ?').all(scopeId, limit);
    }
    return this.db.prepare('SELECT * FROM learn_social_affection ORDER BY score DESC, interaction_count DESC LIMIT ?').all(limit);
  }

  // === Batches & Stats ===
  recordBatch({ batchType, scopeId = 'global', processedMessages = 0, createdCount = 0, status = 'ok', detail = '', latencyMs = 0 }) {
    const id = randomUUID();
    this.db.prepare(
      `INSERT INTO learn_batches (id, batch_type, scope_id, processed_messages, created_count, status, detail, latency_ms, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, batchType, scopeId, processedMessages, createdCount, status, String(detail || '').slice(0, 500), Math.round(latencyMs), Date.now());
    return id;
  }

  listBatches(limit = 20) {
    return this.db.prepare('SELECT * FROM learn_batches ORDER BY created_at DESC LIMIT ?').all(limit);
  }

  getStats() {
    let dbSizeBytes = 0;
    try { if (this.dbPath !== ':memory:') dbSizeBytes = statSync(this.dbPath).size; } catch {}
    const count = (sql) => Number(this.db.prepare(sql).get()?.n || 0);
    return {
      dbSizeBytes,
      pendingMessagesJargon: count('SELECT count(*) AS n FROM learn_raw_messages WHERE processed_jargon = 0'),
      pendingMessagesStyle: count('SELECT count(*) AS n FROM learn_raw_messages WHERE processed_style = 0'),
      jargonApproved: count("SELECT count(*) AS n FROM learn_jargon WHERE status = 'approved'"),
      jargonPending: count("SELECT count(*) AS n FROM learn_jargon WHERE status = 'pending'"),
      styleApproved: count("SELECT count(*) AS n FROM learn_style_samples WHERE status = 'approved'"),
      stylePending: count("SELECT count(*) AS n FROM learn_style_samples WHERE status = 'pending'"),
      personaApproved: count("SELECT count(*) AS n FROM learn_persona_reviews WHERE status = 'approved'"),
      personaPending: count("SELECT count(*) AS n FROM learn_persona_reviews WHERE status = 'pending'"),
      personaBackups: count('SELECT count(*) AS n FROM learn_persona_backups'),
      affectionUsers: count('SELECT count(*) AS n FROM learn_social_affection'),
      styleVectors: count("SELECT count(*) AS n FROM learn_vectors WHERE item_type = 'style'"),
      jargonVectors: count("SELECT count(*) AS n FROM learn_vectors WHERE item_type = 'jargon'"),
      embeddingModel: this.getMeta('embedding_model') || '',
      embeddingDim: Number(this.getMeta('embedding_dim') || 0),
      totalPendingReviews:
        count("SELECT count(*) AS n FROM learn_jargon WHERE status = 'pending'") +
        count("SELECT count(*) AS n FROM learn_style_samples WHERE status = 'pending'") +
        count("SELECT count(*) AS n FROM learn_persona_reviews WHERE status = 'pending'"),
    };
  }
}
