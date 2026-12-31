import { cosineSimilarity } from './store.mjs';

/** 五档记忆清晰度阶梯（借鉴 SurfCore decay-card 与 AstrBot memory_companion 2.6） */
export const CLARITY_ORDER = Object.freeze(['vivid', 'clear', 'fuzzy', 'trace', 'archived']);
const CLARITY_FLOORS = Object.freeze({
  vivid: 0.72,
  clear: 0.45,
  fuzzy: 0.26,
  trace: 0.12,
  archived: 0.0,
});

export function clarityOfStrength(strength = 1) {
  const s = Number(strength ?? 0);
  if (s >= CLARITY_FLOORS.vivid) return 'vivid';
  if (s >= CLARITY_FLOORS.clear) return 'clear';
  if (s >= CLARITY_FLOORS.fuzzy) return 'fuzzy';
  if (s >= CLARITY_FLOORS.trace) return 'trace';
  return 'archived';
}

const SECTOR_DECAY_MULTIPLIER = Object.freeze({
  boundary: 2.5,    // 0.4x decay speed (底线/忌口/雷点极慢衰减)
  commitment: 2.5,  // 0.4x decay speed (约定/承诺极慢衰减)
  emotional: 2.2,   // ~0.45x decay speed (高情绪共鸣事件慢衰减)
  semantic: 1.2,    // 稳定事实略慢衰减
  episodic: 1.0,    // 普通日常按默认曲线衰减
});

export function runLifecycleMaintenance({
  store,
  now = Date.now(),
  archiveThreshold = 0.12,
  mergeSimilarityThreshold = 0.93,
  steppedClarity = true,
  getRelationWeight = null,
  dryRun = false,
}) {
  store.ensureOpen();

  const rows = store.db
    .prepare(
      `SELECT id, persona_id, session_id, user_id, content, strength, half_life_days,
              importance, access_count, last_recalled_at, last_decayed_at, created_at, updated_at, is_locked, memory_sector
       FROM mem_items
       WHERE status = 'active' AND layer = 'dynamic'`
    )
    .all();

  let decayed = 0;
  let archived = 0;
  const updateStmt = store.db.prepare(
    'UPDATE mem_items SET strength = ?, status = ?, last_decayed_at = ? WHERE id = ?'
  );
  const coolAccessStmt = store.db.prepare(
    'UPDATE mem_items SET access_count = ? WHERE id = ?'
  );

  const activeAfterDecay = [];

  for (const row of rows) {
    if (row.is_locked) {
      activeAfterDecay.push(row);
      continue;
    }
    // 按距上次衰减/更新/召回/创建的增量时间衰减，绝不覆写 updated_at（保护时间检索、近度打分与 30 天热度降温）
    const decayAnchor = Math.max(
      Number(row.last_decayed_at || 0),
      Number(row.updated_at || 0),
      Number(row.last_recalled_at || 0),
      Number(row.created_at || 0)
    );
    const elapsedDays = Math.max(0, (now - decayAnchor) / 86400000);
    let nextStrength = row.strength;
    if (elapsedDays > 0) {
      const relWeight = typeof getRelationWeight === 'function' ? Number(getRelationWeight(row) || 1) : 1;
      const sectorMult = SECTOR_DECAY_MULTIPLIER[row.memory_sector] || 1.0;
      const effectiveHalfLife = Math.max(1, row.half_life_days) * Math.max(0.5, Math.min(3.0, relWeight)) * sectorMult;
      const factor = Math.pow(0.5, elapsedDays / effectiveHalfLife);
      let rawNext = Number((row.strength * factor).toFixed(4));
      if (steppedClarity && elapsedDays <= 2) {
        // 单日最多褪色一档，避免“昨天还记得清清楚楚，今天就突然彻底消失”
        const curTier = CLARITY_ORDER.indexOf(clarityOfStrength(row.strength));
        const maxNextTier = Math.min(CLARITY_ORDER.length - 1, curTier + 1);
        const floor = CLARITY_FLOORS[CLARITY_ORDER[maxNextTier]];
        if (rawNext < floor) rawNext = floor;
      }
      nextStrength = rawNext;
    }
    // M36：强化热度 30 天半衰期降温（基准仅看真实回顾/更新/创建时间，不受定时衰减干扰）
    const idleAnchor = Math.max(Number(row.last_recalled_at || 0), Number(row.updated_at || 0), Number(row.created_at || 0));
    const idleDays = Math.max(0, (now - idleAnchor) / 86400000);
    if (!dryRun && idleDays >= 30 && Number(row.access_count || 0) > 3) {
      const cooled = Math.max(1, Math.floor(Number(row.access_count) * Math.pow(0.5, idleDays / 30)));
      if (cooled < Number(row.access_count)) coolAccessStmt.run(cooled, row.id);
    }
    const nextStatus = nextStrength < archiveThreshold ? 'archived' : 'active';
    if (nextStrength !== row.strength || nextStatus !== 'active') {
      decayed += 1;
      if (nextStatus === 'archived') archived += 1;
      if (!dryRun) {
        updateStmt.run(nextStrength, nextStatus, now, row.id);
        if (nextStatus === 'archived') {
          store._syncFts?.(row.id, '', 'archived');
          store._vecCache?.delete(row.id);
        }
      }
    }
    if (nextStatus === 'active') {
      activeAfterDecay.push({ ...row, strength: nextStrength });
    }
  }

  // Near-duplicate merge within the same persona + session using stored vectors
  let merged = 0;
  const ids = activeAfterDecay.map((r) => r.id);
  const vecMap = store.getVectorsByIds(ids);
  const archivedByMerge = new Set();

  for (let i = 0; i < activeAfterDecay.length; i += 1) {
    const a = activeAfterDecay[i];
    if (archivedByMerge.has(a.id) || a.is_locked) continue;
    const va = vecMap.get(a.id);
    if (!va) continue;

    for (let j = i + 1; j < activeAfterDecay.length; j += 1) {
      const b = activeAfterDecay[j];
      if (archivedByMerge.has(b.id) || b.is_locked) continue;
      if (a.persona_id !== b.persona_id || a.session_id !== b.session_id) continue;
      const vb = vecMap.get(b.id);
      if (!vb || va.dim !== vb.dim) continue;

      const sim = cosineSimilarity(va.vector, va.norm, vb.vector, vb.norm);
      if (sim >= mergeSimilarityThreshold) {
        // Keep the stronger / newer entry and archive the older duplicate
        const loser = a.strength >= b.strength ? b : a;
        const winner = loser.id === b.id ? a : b;
        archivedByMerge.add(loser.id);
        merged += 1;
        if (!dryRun) {
          store.db
            .prepare("UPDATE mem_items SET status = 'archived', updated_at = ? WHERE id = ?")
            .run(now, loser.id);
          store._syncFts?.(loser.id, '', 'archived');
          store._vecCache?.delete(loser.id);
          store.db
            .prepare('UPDATE mem_items SET strength = MIN(1.0, strength + 0.08), updated_at = ? WHERE id = ?')
            .run(now, winner.id);
        }
        if (loser.id === a.id) break;
      }
    }
  }

  const prunedEntities = dryRun ? 0 : store.pruneOrphanEntities();
  const prunedTurns = dryRun ? 0 : (store.pruneSummarizedTurns?.(7, now) || 0);
  return { decayed, archived, merged, prunedEntities, prunedTurns };
}
