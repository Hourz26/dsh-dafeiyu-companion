import { cosineSimilarity } from './store.mjs';

export function runLifecycleMaintenance({
  store,
  now = Date.now(),
  archiveThreshold = 0.12,
  mergeSimilarityThreshold = 0.93,
  dryRun = false,
}) {
  store.ensureOpen();

  const rows = store.db
    .prepare(
      `SELECT id, persona_id, session_id, content, strength, half_life_days,
              importance, last_recalled_at, created_at, updated_at, is_locked
       FROM mem_items
       WHERE status = 'active' AND layer = 'dynamic'`
    )
    .all();

  let decayed = 0;
  let archived = 0;
  const updateStmt = store.db.prepare(
    'UPDATE mem_items SET strength = ?, status = ?, updated_at = ? WHERE id = ?'
  );

  const activeAfterDecay = [];

  for (const row of rows) {
    if (row.is_locked) {
      activeAfterDecay.push(row);
      continue;
    }
    // 按距上次更新/召回/创建的增量时间衰减，避免每 6 小时重复叠乘导致记忆早衰
    const anchor = Math.max(Number(row.updated_at || 0), Number(row.last_recalled_at || 0), Number(row.created_at || 0));
    const elapsedDays = Math.max(0, (now - anchor) / 86400000);
    let nextStrength = row.strength;
    if (elapsedDays > 0) {
      const factor = Math.pow(0.5, elapsedDays / Math.max(1, row.half_life_days));
      nextStrength = Number((row.strength * factor).toFixed(4));
    }
    const nextStatus = nextStrength < archiveThreshold ? 'archived' : 'active';
    if (nextStrength !== row.strength || nextStatus !== 'active') {
      decayed += 1;
      if (nextStatus === 'archived') archived += 1;
      if (!dryRun) {
        updateStmt.run(nextStrength, nextStatus, now, row.id);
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
          store.db
            .prepare('UPDATE mem_items SET strength = MIN(1.0, strength + 0.08), updated_at = ? WHERE id = ?')
            .run(now, winner.id);
        }
        if (loser.id === a.id) break;
      }
    }
  }

  const prunedEntities = dryRun ? 0 : store.pruneOrphanEntities();
  return { decayed, archived, merged, prunedEntities };
}
