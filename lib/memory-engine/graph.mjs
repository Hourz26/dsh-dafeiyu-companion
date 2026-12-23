import crypto from 'node:crypto';
import { normalizeText } from './store.mjs';

export class MemoryGraph {
  constructor(store) {
    this.store = store;
  }

  upsertEntity({ personaId = 'default', name, entityType = 'topic', aliases = [] }) {
    this.store.ensureOpen();
    const cleanName = String(name ?? '').trim();
    if (!cleanName) return null;
    const now = Date.now();
    const canonicalName = normalizeText(cleanName);
    const existing = this.store.db
      .prepare('SELECT * FROM mem_entities WHERE persona_id = ? AND canonical_name = ?')
      .get(personaId, canonicalName);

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
      return existing.id;
    }

    const id = crypto.randomUUID();
    this.store.db
      .prepare(
        `INSERT INTO mem_entities (id, persona_id, name, canonical_name, entity_type, aliases_json, weight, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 1.0, ?, ?)`
      )
      .run(
        id,
        personaId,
        cleanName,
        canonicalName,
        entityType || 'topic',
        JSON.stringify(aliases.map((a) => String(a).trim()).filter(Boolean)),
        now,
        now
      );
    return id;
  }

  addRelation({
    personaId = 'default',
    sourceName,
    sourceType = 'topic',
    targetName,
    targetType = 'topic',
    relation,
    memoryId,
    weight = 1.0,
  }) {
    this.store.ensureOpen();
    const cleanRel = String(relation ?? '').trim();
    if (!sourceName || !targetName || !cleanRel || !memoryId) return null;
    const sourceId = this.upsertEntity({ personaId, name: sourceName, entityType: sourceType });
    const targetId = this.upsertEntity({ personaId, name: targetName, entityType: targetType });
    if (!sourceId || !targetId || sourceId === targetId) return null;

    const existing = this.store.db
      .prepare(
        `SELECT id FROM mem_relations
         WHERE persona_id = ? AND source_id = ? AND target_id = ? AND relation = ? AND memory_id = ?
         LIMIT 1`
      )
      .get(personaId, sourceId, targetId, cleanRel, memoryId);
    if (existing) {
      return { id: existing.id, sourceId, targetId };
    }

    const now = Date.now();
    const id = crypto.randomUUID();
    this.store.db
      .prepare(
        `INSERT INTO mem_relations (id, persona_id, source_id, target_id, relation, memory_id, weight, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, personaId, sourceId, targetId, cleanRel, memoryId, weight, now, now);
    return { id, sourceId, targetId };
  }

  /**
   * 1-hop graph boost: matches entities mentioned in query (name or alias),
   * then collects all memory IDs connected to those entities or their direct 1-hop neighbors.
   */
  findBoostedMemoryIds({ personaId = 'default', query }) {
    this.store.ensureOpen();
    const normQuery = normalizeText(query);
    if (!normQuery) return new Map();

    const entities = this.store.db
      .prepare('SELECT id, name, canonical_name, aliases_json, weight FROM mem_entities WHERE persona_id = ?')
      .all(personaId);

    const matchedIds = new Set();
    for (const ent of entities) {
      if (ent.canonical_name && ent.canonical_name.length >= 2 && normQuery.includes(ent.canonical_name)) {
        matchedIds.add(ent.id);
        continue;
      }
      const aliases = JSON.parse(ent.aliases_json || '[]');
      for (const alias of aliases) {
        const normAlias = normalizeText(alias);
        if (normAlias.length >= 2 && normQuery.includes(normAlias)) {
          matchedIds.add(ent.id);
          break;
        }
      }
    }

    if (!matchedIds.size) return new Map();

    const rels = this.store.db
      .prepare('SELECT source_id, target_id, memory_id, weight FROM mem_relations WHERE persona_id = ?')
      .all(personaId);

    const neighborIds = new Set();
    const memoryBoosts = new Map();

    for (const r of rels) {
      const hitSource = matchedIds.has(r.source_id);
      const hitTarget = matchedIds.has(r.target_id);
      if (hitSource || hitTarget) {
        memoryBoosts.set(r.memory_id, Math.max(memoryBoosts.get(r.memory_id) || 0, 0.2));
        if (hitSource) neighborIds.add(r.target_id);
        if (hitTarget) neighborIds.add(r.source_id);
      }
    }

    for (const r of rels) {
      if (neighborIds.has(r.source_id) || neighborIds.has(r.target_id)) {
        if (!memoryBoosts.has(r.memory_id)) {
          memoryBoosts.set(r.memory_id, 0.1);
        }
      }
    }

    return memoryBoosts;
  }

  getGraph({ personaId = 'default', maxNodes = 120 } = {}) {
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
    const edges = this.store.db
      .prepare(
        `SELECT id, source_id AS source, target_id AS target, relation, memory_id AS memoryId, weight
         FROM mem_relations
         WHERE persona_id = ?`
      )
      .all(personaId)
      .filter((e) => nodeIds.has(e.source) && nodeIds.has(e.target));

    return { nodes, edges };
  }
}
