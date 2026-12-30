import crypto from 'node:crypto';
import { cosineSimilarity, decodeVector, encodeVector, normalizeText } from './store.mjs';

/** 单值/状态类关系谓词：出现新目标时自动软失效旧边（保留时间历史） */
const FUNCTIONAL_RELATIONS = new Set([
  '住在',
  '居住于',
  '搬到',
  '搬去',
  '工作于',
  '就职于',
  '任职于',
  '就读于',
  '毕业于',
  '担任',
  '位于',
  '感情状态',
  '平时称呼',
  '改名为',
  'live_in',
  'works_at',
  'lives_in',
]);

export class MemoryGraph {
  constructor(store) {
    this.store = store;
  }

  upsertEntity({ personaId = 'default', name, entityType = 'topic', aliases = [], embedding = null }) {
    this.store.ensureOpen();
    const cleanName = String(name ?? '').trim();
    if (!cleanName) return null;
    const now = Date.now();
    const canonicalName = normalizeText(cleanName);
    const existing = this.store.db
      .prepare('SELECT * FROM mem_entities WHERE persona_id = ? AND canonical_name = ?')
      .get(personaId, canonicalName);

    let entityId = null;
    if (existing) {
      const mergedAliases = Array.from(
        new Set([...JSON.parse(existing.aliases_json || '[]'), ...aliases.map((a) => String(a).trim()).filter(Boolean)])
      );
      this.store.db
        .prepare(
          `UPDATE mem_entities
           SET aliases_json = ?, weight = MIN(20.0, weight + 0.25), updated_at = ?
           WHERE id = ?`
        )
        .run(JSON.stringify(mergedAliases), now, existing.id);
      entityId = existing.id;
    } else {
      entityId = crypto.randomUUID();
      this.store.db
        .prepare(
          `INSERT INTO mem_entities (id, persona_id, name, canonical_name, entity_type, aliases_json, weight, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 1.0, ?, ?)`
        )
        .run(
          entityId,
          personaId,
          cleanName,
          canonicalName,
          entityType || 'topic',
          JSON.stringify(aliases.map((a) => String(a).trim()).filter(Boolean)),
          now,
          now
        );
    }

    if (embedding && embedding.length) {
      this.upsertEntityEmbedding({ personaId, entityId, vector: embedding });
    }
    return entityId;
  }

  /** 为实体写入向量并自动建同义实体边（cos >= 0.86，HippoRAG 2 synonymy edge） */
  upsertEntityEmbedding({ personaId = 'default', entityId, vector, synonymThreshold = 0.86 } = {}) {
    this.store.ensureOpen();
    if (!entityId || !vector || !vector.length) return { linked: 0 };
    const now = Date.now();
    const { blob, dim, norm } = encodeVector(vector);
    if (!norm) return { linked: 0 };
    this.store.db
      .prepare('UPDATE mem_entities SET embedding = ?, embedding_dim = ?, embedding_norm = ?, updated_at = ? WHERE id = ?')
      .run(blob, dim, norm, now, entityId);

    const vecArr = vector instanceof Float32Array ? vector : Float32Array.from(vector);
    const others = this.store.db
      .prepare(
        `SELECT id, embedding, embedding_norm
         FROM mem_entities
         WHERE persona_id = ? AND id != ? AND embedding_dim = ? AND embedding IS NOT NULL`
      )
      .all(personaId, entityId, dim);

    const stmt = this.store.db.prepare(
      `INSERT INTO mem_entity_synonyms (persona_id, source_id, target_id, similarity, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(persona_id, source_id, target_id)
       DO UPDATE SET similarity = excluded.similarity, updated_at = excluded.updated_at`
    );

    let linked = 0;
    for (const o of others) {
      const ov = decodeVector(o.embedding);
      const sim = cosineSimilarity(vecArr, norm, ov, Number(o.embedding_norm || 0));
      if (sim >= synonymThreshold) {
        const s = Number(sim.toFixed(4));
        stmt.run(personaId, entityId, o.id, s, now);
        stmt.run(personaId, o.id, entityId, s, now);
        linked += 1;
      }
    }
    return { linked };
  }

  /**
   * 写入双时态关系边（Graphiti Bi-Temporal）：
   * - 对单值/状态类关系（如 住在/工作于/就读于），若出现新 target，自动把旧活跃边标 invalid_at 保留历史，绝不粗暴删除。
   */
  addRelation({
    personaId = 'default',
    sourceName,
    sourceType = 'topic',
    targetName,
    targetType = 'topic',
    relation,
    memoryId,
    weight = 1.0,
    validAt = null,
    evidenceQuote = '',
    supersedeConflicting = true,
    now = Date.now(),
  }) {
    this.store.ensureOpen();
    const cleanRel = String(relation ?? '').trim();
    if (!sourceName || !targetName || !cleanRel || !memoryId) return null;
    const sourceId = this.upsertEntity({ personaId, name: sourceName, entityType: sourceType });
    const targetId = this.upsertEntity({ personaId, name: targetName, entityType: targetType });
    if (!sourceId || !targetId || sourceId === targetId) return null;

    const effectiveValidAt = Number.isFinite(Number(validAt)) && Number(validAt) > 0 ? Number(validAt) : now;
    const quote = String(evidenceQuote || '').trim().slice(0, 160);

    const existing = this.store.db
      .prepare(
        `SELECT id FROM mem_relations
         WHERE persona_id = ? AND source_id = ? AND target_id = ? AND relation = ? AND memory_id = ? AND invalid_at IS NULL
         LIMIT 1`
      )
      .get(personaId, sourceId, targetId, cleanRel, memoryId);
    if (existing) {
      return { id: existing.id, sourceId, targetId, invalidated: 0 };
    }

    let invalidated = 0;
    if (supersedeConflicting && FUNCTIONAL_RELATIONS.has(cleanRel)) {
      const invRes = this.store.db
        .prepare(
          `UPDATE mem_relations
           SET invalid_at = ?, expired_at = ?, updated_at = ?
           WHERE persona_id = ? AND source_id = ? AND relation = ? AND target_id != ? AND invalid_at IS NULL`
        )
        .run(effectiveValidAt, now, now, personaId, sourceId, cleanRel, targetId);
      invalidated = Number(invRes?.changes || 0);
    }

    const id = crypto.randomUUID();
    this.store.db
      .prepare(
        `INSERT INTO mem_relations
         (id, persona_id, source_id, target_id, relation, memory_id, weight, valid_at, invalid_at, expired_at, evidence_quote, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?)`
      )
      .run(id, personaId, sourceId, targetId, cleanRel, memoryId, weight, effectiveValidAt, quote, now, now);
    return { id, sourceId, targetId, invalidated };
  }

  /**
   * HippoRAG 2 风格 20 步稀疏图个性化 PageRank（纯 JS，零外部依赖）：
   * - 在 实体↔实体（关系 + 同义边）+ 实体↔记忆 + 记忆↔记忆（A-MEM 联想边）异构稀疏图上做多跳传播
   * - 默认仅走有效边（invalid_at IS NULL）；若用户追问“以前/曾经”可开 includeHistorical 追溯失效边
   */
  findBoostedMemoryIds({
    personaId = 'default',
    query = '',
    queryVec = null,
    queryNorm = 0,
    seedMemoryIds = [],
    includeHistorical = false,
    steps = 20,
    damping = 0.85,
  } = {}) {
    this.store.ensureOpen();
    const normQuery = normalizeText(query);
    if (!normQuery && !queryVec && !(seedMemoryIds && seedMemoryIds.length)) return new Map();

    const entities = this.store.db
      .prepare('SELECT id, name, canonical_name, aliases_json, weight, embedding, embedding_dim, embedding_norm FROM mem_entities WHERE persona_id = ?')
      .all(personaId);

    const seedWeights = new Map(); // nodeKey -> raw personalization weight
    const addSeed = (key, w) => {
      if (!key || !(w > 0)) return;
      seedWeights.set(key, Math.max(seedWeights.get(key) || 0, w));
    };

    for (const ent of entities) {
      let matched = false;
      if (normQuery && ent.canonical_name && ent.canonical_name.length >= 2 && normQuery.includes(ent.canonical_name)) {
        addSeed(`E:${ent.id}`, 1.0);
        matched = true;
      }
      if (!matched && normQuery) {
        const aliases = JSON.parse(ent.aliases_json || '[]');
        for (const alias of aliases) {
          const normAlias = normalizeText(alias);
          if (normAlias.length >= 2 && normQuery.includes(normAlias)) {
            addSeed(`E:${ent.id}`, 0.9);
            matched = true;
            break;
          }
        }
      }
      if (!matched && queryVec && queryNorm > 0 && ent.embedding && ent.embedding_dim === queryVec.length) {
        const ev = decodeVector(ent.embedding);
        const sim = cosineSimilarity(queryVec, queryNorm, ev, Number(ent.embedding_norm || 0));
        if (sim >= 0.72) {
          addSeed(`E:${ent.id}`, Number(sim.toFixed(4)));
        }
      }
    }

    for (const mid of seedMemoryIds || []) {
      if (mid) addSeed(`M:${mid}`, 0.45);
    }

    if (!seedWeights.size) return new Map();

    const relSql = includeHistorical
      ? 'SELECT source_id, target_id, memory_id, weight FROM mem_relations WHERE persona_id = ?'
      : 'SELECT source_id, target_id, memory_id, weight FROM mem_relations WHERE persona_id = ? AND invalid_at IS NULL';
    const rels = this.store.db.prepare(relSql).all(personaId);

    let synRows = [];
    try {
      synRows = this.store.db
        .prepare('SELECT source_id, target_id, similarity FROM mem_entity_synonyms WHERE persona_id = ?')
        .all(personaId);
    } catch {}

    let memLinks = [];
    try {
      memLinks = this.store.db
        .prepare('SELECT source_memory_id, target_memory_id, weight FROM mem_memory_links WHERE persona_id = ?')
        .all(personaId);
    } catch {}

    if (!rels.length && !memLinks.length) return new Map();

    // 构建无向加权邻接表
    const adj = new Map(); // nodeKey -> Map<neighborKey, weight>
    const addEdge = (u, v, w = 1.0) => {
      if (!u || !v || u === v || !(w > 0)) return;
      let mu = adj.get(u);
      if (!mu) { mu = new Map(); adj.set(u, mu); }
      mu.set(v, (mu.get(v) || 0) + w);
      let mv = adj.get(v);
      if (!mv) { mv = new Map(); adj.set(v, mv); }
      mv.set(u, (mv.get(u) || 0) + w);
    };

    for (const r of rels) {
      const eSrc = `E:${r.source_id}`;
      const eTgt = `E:${r.target_id}`;
      const mNode = `M:${r.memory_id}`;
      const w = Math.max(0.1, Number(r.weight || 1.0));
      addEdge(eSrc, eTgt, w);
      addEdge(eSrc, mNode, w * 1.15);
      addEdge(eTgt, mNode, w * 1.15);
    }

    for (const s of synRows) {
      addEdge(`E:${s.source_id}`, `E:${s.target_id}`, Math.max(0.5, Number(s.similarity || 0.86)));
    }

    for (const l of memLinks) {
      addEdge(`M:${l.source_memory_id}`, `M:${l.target_memory_id}`, Math.max(0.2, Number(l.weight || 0.5)));
    }

    // 归一化 personalization 向量（仅保留存在于图中的种子）
    const p0 = new Map();
    let seedSum = 0;
    for (const [k, w] of seedWeights.entries()) {
      if (adj.has(k)) {
        p0.set(k, w);
        seedSum += w;
      }
    }
    if (seedSum <= 0) return new Map();
    for (const [k, w] of p0.entries()) p0.set(k, w / seedSum);

    // 预计算每个节点的出权和
    const outSum = new Map();
    for (const [u, nbrs] of adj.entries()) {
      let sum = 0;
      for (const w of nbrs.values()) sum += w;
      outSum.set(u, sum);
    }

    // 幂迭代 PPR（默认 20 步）
    let prob = new Map(p0);
    const iterCount = Math.max(5, Math.min(40, Number(steps) || 20));
    const alpha = Math.max(0.1, Math.min(0.95, Number(damping) || 0.85));
    const teleport = 1 - alpha;

    for (let it = 0; it < iterCount; it += 1) {
      const next = new Map();
      for (const [k, w] of p0.entries()) {
        next.set(k, teleport * w);
      }
      for (const [u, pu] of prob.entries()) {
        if (pu < 1e-7) continue;
        const nbrs = adj.get(u);
        const denom = outSum.get(u) || 0;
        if (!nbrs || denom <= 0) continue;
        const share = alpha * pu / denom;
        for (const [v, w] of nbrs.entries()) {
          next.set(v, (next.get(v) || 0) + share * w);
        }
      }
      prob = next;
    }

    // 抽取记忆节点概率并单调映射到 [0.04, 0.28]（兼容原 0.1~0.2 区间同时区分直接命中与多跳）
    const memRaw = [];
    let maxProb = 0;
    for (const [k, val] of prob.entries()) {
      if (!k.startsWith('M:') || val <= 1e-5) continue;
      const mid = k.slice(2);
      memRaw.push([mid, val]);
      if (val > maxProb) maxProb = val;
    }
    if (!memRaw.length || maxProb <= 0) return new Map();

    const memoryBoosts = new Map();
    for (const [mid, val] of memRaw) {
      const ratio = val / maxProb;
      if (ratio < 0.05) continue;
      const boost = Number((0.05 + 0.23 * Math.sqrt(ratio)).toFixed(4));
      memoryBoosts.set(mid, boost);
    }
    return memoryBoosts;
  }

  getGraph({ personaId = 'default', maxNodes = 120, includeHistorical = false } = {}) {
    this.store.ensureOpen();
    const nodes = this.store.db
      .prepare(
        `SELECT id, name, entity_type AS type, aliases_json, weight
         FROM mem_entities
         WHERE persona_id = ?
         ORDER BY weight DESC, updated_at DESC
         LIMIT ?`
      )
      .all(personaId, Math.min(Math.max(Number(maxNodes || 120), 1), 500))
      .map((r) => ({
        id: r.id,
        name: r.name,
        type: r.type,
        aliases: JSON.parse(r.aliases_json || '[]'),
        weight: Number(r.weight.toFixed(2)),
      }));

    if (!nodes.length) return { nodes: [], edges: [] };
    const nodeIds = new Set(nodes.map((n) => n.id));
    const edgeSql = includeHistorical
      ? `SELECT id, source_id AS source, target_id AS target, relation, memory_id AS memoryId, weight, valid_at AS validAt, invalid_at AS invalidAt, evidence_quote AS evidenceQuote
         FROM mem_relations
         WHERE persona_id = ?`
      : `SELECT id, source_id AS source, target_id AS target, relation, memory_id AS memoryId, weight, valid_at AS validAt, invalid_at AS invalidAt, evidence_quote AS evidenceQuote
         FROM mem_relations
         WHERE persona_id = ? AND invalid_at IS NULL`;
    const edges = this.store.db
      .prepare(edgeSql)
      .all(personaId)
      .filter((e) => nodeIds.has(e.source) && nodeIds.has(e.target));

    return { nodes, edges };
  }
}
