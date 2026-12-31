/**
 * Tier 4 记忆健康诊所、30 天时光机变更账本、韧性 Embedding 缓存 & 历史聊天/JSONL 迁移
 * （借鉴 AstrBot memory_companion health_clinic / mutation_ledger / chat_import / shadow_embedding）
 * ============================================================================
 * 纯 Node.js + SQLite，零外部依赖：
 *   - M52 createMutationLedger：30 天滚动变更账本，支持单步原子回滚 + 冲突检测
 *   - M56 runMemoryHealthClinic：6 项毫秒级自检（空文本/坏向量/指纹冲突/出戏OOC/工具故障误固化/孤立实体）+ 幂等自愈
 *   - M54/M63 parseChatHistoryChunks + exportMemoriesJsonl + importMemoriesJsonl：聊天分段导入 & 全量可移植导出
 *   - M60 wrapResilientEmbedder：10 分钟 L1 向量缓存 + 连续失败 2 次自动熔断 30s
 */

import crypto from 'node:crypto';
import { decodeVector } from './store.mjs';
import { detectMetaOocNarrative } from './assertions.mjs';
import { isTransientToolFailureClaim } from './cognition.mjs';
import { redactSensitiveText } from '../chat-polish.mjs';
import { safeJsonParse } from '../shared/vector-text.mjs';

const MUTATIONS_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS mem_mutations (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  before_json TEXT NOT NULL DEFAULT '[]',
  after_ids_json TEXT NOT NULL DEFAULT '[]',
  rolled_back INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mem_mutations_time ON mem_mutations (created_at DESC);
`;

const THIRTY_DAYS_MS = 30 * 86400000;

/**
 * 1. M52：30 天记忆时光机变更账本
 */
export function createMutationLedger({ store, now = () => Date.now() } = {}) {
  let tableReady = false;
  function ensureTable() {
    store.ensureOpen();
    if (tableReady) return;
    store.db.exec(MUTATIONS_SCHEMA_SQL);
    tableReady = true;
  }

  return {
    ensureTable,

    record({ kind = 'batch', summary = '', beforeRows = [], afterIds = [] } = {}) {
      ensureTable();
      const t = now();
      // 自动滚动清理 30 天前过期账本
      store.db.prepare('DELETE FROM mem_mutations WHERE created_at < ?').run(t - THIRTY_DAYS_MS);
      const id = `mut_${crypto.randomBytes(6).toString('hex')}`;
      const compactBefore = (beforeRows || []).slice(0, 100).map((r) => ({
        id: r.id,
        status: r.status || 'active',
        strength: Number(r.strength ?? 1),
        mention_policy: r.mention_policy || r.mentionPolicy || 'direct',
        is_locked: r.is_locked ? 1 : (r.isLocked ? 1 : 0),
      }));
      store.db
        .prepare(
          `INSERT INTO mem_mutations (id, kind, summary, before_json, after_ids_json, rolled_back, created_at)
           VALUES (?, ?, ?, ?, ?, 0, ?)`
        )
        .run(id, String(kind), String(summary || '').slice(0, 160), JSON.stringify(compactBefore), JSON.stringify(afterIds || []), t);
      return { id, kind, summary, count: compactBefore.length, createdAt: t };
    },

    list(limit = 30) {
      ensureTable();
      const rows = store.db
        .prepare('SELECT * FROM mem_mutations ORDER BY created_at DESC LIMIT ?')
        .all(Math.max(1, Math.min(100, Number(limit) || 30)));
      return rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        summary: r.summary,
        beforeCount: safeJsonParse(r.before_json, []).length,
        afterCount: safeJsonParse(r.after_ids_json, []).length,
        rolledBack: Boolean(r.rolled_back),
        createdAt: r.created_at,
      }));
    },

    rollback(mutationId, { force = false } = {}) {
      ensureTable();
      const row = store.db.prepare('SELECT * FROM mem_mutations WHERE id = ?').get(String(mutationId || ''));
      if (!row) return { ok: false, error: '未找到该时光机变更记录' };
      if (row.rolled_back) return { ok: false, error: '该条变更记录已经回滚过啦' };

      const beforeRows = safeJsonParse(row.before_json, []);
      const afterIds = safeJsonParse(row.after_ids_json, []);
      const touchedSet = new Set([...beforeRows.map((x) => x.id), ...afterIds]);

      // 冲突检测：若此后还有未回滚批次修改了同一批记忆，默认拒绝乱序回滚（除非 force=true）
      if (!force && touchedSet.size) {
        const laterRows = store.db
          .prepare('SELECT id, before_json, after_ids_json FROM mem_mutations WHERE created_at > ? AND rolled_back = 0')
          .all(row.created_at);
        for (const lr of laterRows) {
          const lBefore = safeJsonParse(lr.before_json, []).map((x) => x.id);
          const lAfter = safeJsonParse(lr.after_ids_json, []);
          if ([...lBefore, ...lAfter].some((id) => touchedSet.has(id))) {
            return { ok: false, conflict: true, conflictMutationId: lr.id, error: `与更新的变更 ${lr.id} 存在重叠记忆，请先回滚更新批次或开启强制回滚` };
          }
        }
      }

      const t = now();
      let restored = 0;
      let archivedAfter = 0;
      store.db.exec('BEGIN');
      try {
        const restoreStmt = store.db.prepare(
          'UPDATE mem_items SET status = ?, strength = ?, mention_policy = ?, is_locked = ?, updated_at = ? WHERE id = ?'
        );
        const contentStmt = store.db.prepare('SELECT content FROM mem_items WHERE id = ?');
        for (const b of beforeRows) {
          const nextStatus = b.status || 'active';
          const info = restoreStmt.run(nextStatus, Number(b.strength ?? 1), b.mention_policy || 'direct', b.is_locked ? 1 : 0, t, b.id);
          const ch = Number(info?.changes || 0);
          restored += ch;
          if (ch > 0) {
            const cur = contentStmt.get(b.id);
            store._syncFts?.(b.id, cur?.content || '', nextStatus);
            if (nextStatus !== 'active') store._vecCache?.delete(b.id);
          }
        }

        const archiveAfterStmt = store.db.prepare("UPDATE mem_items SET status = 'archived', updated_at = ? WHERE id = ? AND is_locked = 0 AND layer != 'pinned'");
        for (const aid of afterIds) {
          const info = archiveAfterStmt.run(t, aid);
          const ch = Number(info?.changes || 0);
          archivedAfter += ch;
          if (ch > 0) {
            store._syncFts?.(aid, '', 'archived');
            store._vecCache?.delete(aid);
          }
        }

        store.db.prepare('UPDATE mem_mutations SET rolled_back = 1 WHERE id = ?').run(row.id);
        store.db.exec('COMMIT');
      } catch (err) {
        try { store.db.exec('ROLLBACK'); } catch {}
        throw err;
      }
      return { ok: true, id: row.id, restored, archivedAfter };
    },
  };
}

/**
 * 2. M56 + M55：记忆健康诊所（6 项毫秒级自检 + 一键幂等自愈，修复前自动落时光机快照）
 */
export function runMemoryHealthClinic({
  store,
  ledger = null,
  expectedEmbeddingModel = '',
  dryRun = true,
  now = Date.now(),
} = {}) {
  store.ensureOpen();

  const activeRows = store.db
    .prepare("SELECT id, layer, content, status, strength, mention_policy, is_locked FROM mem_items WHERE status = 'active'")
    .all();

  const emptyIds = [];
  const oocRows = [];
  const toolClaimRows = [];

  for (const r of activeRows) {
    if (r.layer === 'pinned' || r.is_locked) continue;
    const clean = String(r.content || '').replace(/[\s\p{P}\p{S}]+/gu, '');
    if (clean.length < 2) {
      emptyIds.push(r);
      continue;
    }
    if (r.layer === 'dynamic') {
      if (detectMetaOocNarrative(r.content).isMetaOoc) oocRows.push(r);
      else if (isTransientToolFailureClaim(r.content)) toolClaimRows.push(r);
    }
  }

  // 检查向量表：NaN/Inf/全零坏向量 + 模型指纹漂移
  const vecRows = store.db.prepare('SELECT memory_id, model, dim, norm, embedding FROM mem_vectors').all();
  const corruptVecIds = [];
  const mismatchVecIds = [];
  const modelFingerprints = new Set();

  for (const vr of vecRows) {
    modelFingerprints.add(`${vr.model || 'unknown'}::${vr.dim || 0}`);
    const vec = decodeVector(vr.embedding);
    let bad = !vec || !vec.length || !Number.isFinite(Number(vr.norm)) || Number(vr.norm) <= 0;
    if (!bad) {
      let hasNonZero = false;
      for (let i = 0; i < vec.length; i++) {
        if (!Number.isFinite(vec[i])) { bad = true; break; }
        if (vec[i] !== 0) hasNonZero = true;
      }
      if (!hasNonZero) bad = true;
    }
    if (bad) corruptVecIds.push(vr.memory_id);
    else if (expectedEmbeddingModel && vr.model && vr.model !== expectedEmbeddingModel && vr.model !== 'manual' && vr.model !== 'custom') {
      mismatchVecIds.push(vr.memory_id);
    }
  }

  // 孤立图谱实体数
  const orphanRow = store.db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM mem_entities e
       WHERE NOT EXISTS (SELECT 1 FROM mem_relations r WHERE r.source_id = e.id OR r.target_id = e.id)`
    )
    .get();
  const orphanEntities = Number(orphanRow?.cnt || 0);

  const checks = [
    { id: 'empty_memories', label: '空文本/纯符号垃圾记忆', count: emptyIds.length, severity: emptyIds.length ? 'warn' : 'ok' },
    { id: 'corrupt_vectors', label: '损坏向量 (NaN/Inf/全零)', count: corruptVecIds.length, severity: corruptVecIds.length ? 'error' : 'ok' },
    { id: 'model_fingerprint_mismatch', label: 'Embedding 模型指纹漂移', count: mismatchVecIds.length, severity: mismatchVecIds.length ? 'warn' : 'ok', fingerprints: Array.from(modelFingerprints) },
    { id: 'meta_ooc_summaries', label: '出戏元叙事摘要 (OOC)', count: oocRows.length, severity: oocRows.length ? 'warn' : 'ok' },
    { id: 'transient_tool_claims', label: '一次性工具故障误固化', count: toolClaimRows.length, severity: toolClaimRows.length ? 'warn' : 'ok' },
    { id: 'orphan_entities', label: '孤立知识图谱实体', count: orphanEntities, severity: orphanEntities > 0 ? 'info' : 'ok' },
  ];

  const totalIssues = checks.reduce((acc, c) => acc + c.count, 0);
  const repaired = { archivedMemories: 0, deletedVectors: 0, prunedEntities: 0, mutationId: '' };

  if (!dryRun && totalIssues > 0) {
    const toArchive = [...emptyIds, ...oocRows, ...toolClaimRows];
    if (toArchive.length) {
      if (ledger) {
        const mut = ledger.record({
          kind: 'clinic_repair',
          summary: `诊所自愈归档 ${toArchive.length} 条异常记忆（空文本${emptyIds.length}/出戏${oocRows.length}/故障${toolClaimRows.length}）`,
          beforeRows: toArchive,
          afterIds: [],
        });
        repaired.mutationId = mut.id;
      }
      repaired.archivedMemories = store.archiveMemoriesByIds(toArchive.map((x) => x.id), now);
    }
    if (corruptVecIds.length) {
      const delVec = store.db.prepare('DELETE FROM mem_vectors WHERE memory_id = ?');
      for (const id of corruptVecIds) {
        repaired.deletedVectors += Number(delVec.run(id)?.changes || 0);
        store._vecCache?.delete(id);
      }
    }
    if (orphanEntities > 0) {
      repaired.prunedEntities = store.pruneOrphanEntities();
    }
  }

  return {
    ok: true,
    dryRun,
    checkedAt: now,
    totalActiveMemories: activeRows.length,
    totalVectors: vecRows.length,
    totalIssues,
    healthy: totalIssues === 0,
    checks,
    repaired,
  };
}

/**
 * 3. M54：历史聊天文本智能分段解析（支持 TXT/导出文本，120s 同人合并 / 30m 软分 / 120m 硬分）
 */
const CHAT_LINE_RE = /^(?:\[(\d{4}[-/]\d{1,2}[-/]\d{1,2}\s+\d{1,2}:\d{2}(?::\d{2})?)\]\s*)?([^:：\n]{1,24})[:：]\s*(.+)$/;

export function parseChatHistoryChunks(rawText = '', { ownerNames = ['主人', '我'], botNames = ['大肥鱼', '小鲸鱼'] } = {}) {
  const lines = String(rawText || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const ownerSet = new Set(ownerNames.map((s) => String(s).toLowerCase()));
  const botSet = new Set(botNames.map((s) => String(s).toLowerCase()));
  const parsed = [];

  for (const line of lines.slice(0, 5000)) {
    const m = CHAT_LINE_RE.exec(line);
    if (!m) continue;
    const ts = m[1] ? Date.parse(m[1].replace(/\//g, '-')) || 0 : 0;
    const speaker = m[2].trim();
    const content = redactSensitiveText(m[3].trim());
    if (!content) continue;
    const low = speaker.toLowerCase();
    const role = botSet.has(low) ? 'assistant' : 'user';
    const isOwner = ownerSet.has(low);

    const prev = parsed[parsed.length - 1];
    // 120 秒内同人连发自动合并为 1 条逻辑发言
    if (prev && prev.speaker === speaker && (!ts || !prev.ts || Math.abs(ts - prev.ts) <= 120000)) {
      prev.content = `${prev.content}；${content}`.slice(0, 400);
      if (ts) prev.ts = ts;
    } else {
      parsed.push({ speaker, role, isOwner, content, ts });
    }
  }

  // 按时间 120m 硬分 / 30m 软分 / 每 chunk 最多 16 条切块
  const chunks = [];
  let cur = [];
  for (const msg of parsed) {
    const prev = cur[cur.length - 1];
    const dt = prev && msg.ts && prev.ts ? Math.abs(msg.ts - prev.ts) : 0;
    const hardSplit = dt >= 120 * 60000 || cur.length >= 16;
    const softSplit = dt >= 30 * 60000 && cur.length >= 4;
    if (cur.length && (hardSplit || softSplit)) {
      chunks.push(cur);
      cur = [msg];
    } else {
      cur.push(msg);
    }
  }
  if (cur.length) chunks.push(cur);
  return { totalMessages: parsed.length, chunks };
}

/**
 * 4. M63：UTF-8 JSONL 全量可移植导出 & 幂等导入
 */
export function exportMemoriesJsonl(store, { personaId = 'default' } = {}) {
  store.ensureOpen();
  const items = [];
  for (let offset = 0; offset < 20000; offset += 500) {
    const page = store.listMemories({ personaId, status: null, limit: 500, offset });
    if (!page.items?.length) break;
    items.push(...page.items);
    if (items.length >= page.total || page.items.length < 500) break;
  }
  let assertions = [];
  try {
    assertions = store.db
      .prepare('SELECT * FROM mem_assertions WHERE persona_id = ? ORDER BY created_at DESC LIMIT 10000')
      .all(personaId);
  } catch {
    assertions = typeof store.listAssertions === 'function'
      ? store.listAssertions({ personaId, includeHistorical: true, limit: 200 })
      : [];
  }
  const lines = [];
  for (const m of items) {
    lines.push(JSON.stringify({ _kind: 'memory', ...m, content: redactSensitiveText(m.content) }));
  }
  for (const a of assertions) {
    lines.push(JSON.stringify({ _kind: 'assertion', ...a }));
  }
  return { count: items.length, assertionCount: assertions.length, jsonl: lines.join('\n') };
}

export function importMemoriesJsonl(store, jsonlText = '', { personaId = 'default' } = {}) {
  store.ensureOpen();
  const lines = String(jsonlText || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let importedMemories = 0;
  let skippedMemories = 0;
  let importedAssertions = 0;
  for (const line of lines.slice(0, 10000)) {
    let obj;
    try { obj = JSON.parse(line); } catch { continue; }
    if (obj?._kind === 'assertion' && obj.dimension && obj.value && typeof store.upsertAssertion === 'function') {
      const r = store.upsertAssertion({
        personaId: obj.persona_id || personaId,
        sessionId: obj.session_id || 'global',
        userId: obj.user_id || null,
        dimension: obj.dimension,
        qualifier: obj.qualifier || '',
        value: redactSensitiveText(obj.value),
        stance: obj.stance || 'direct_fact',
        confidence: Number(obj.confidence || 0.8),
        sourceQuote: obj.source_quote || '',
      });
      if (r && !r.deduplicated) importedAssertions += 1;
      continue;
    }
    const content = redactSensitiveText(String(obj?.content || '').trim());
    if (!content) continue;
    if (store.findDuplicateByHash(obj.personaId || personaId, content)) {
      skippedMemories += 1;
      continue;
    }
    store.upsertMemory({
      layer: obj.layer === 'pinned' ? 'pinned' : 'dynamic',
      memoryType: obj.memoryType || 'episode',
      personaId: obj.personaId || personaId,
      channel: obj.channel || 'qq',
      sessionId: obj.sessionId || 'global',
      userId: obj.userId ?? null,
      content,
      importance: Number(obj.importance ?? 0.6),
      strength: Number(obj.strength ?? 0.85),
      isLocked: Boolean(obj.isLocked),
      eventValidFrom: obj.eventValidFrom ?? null,
      eventValidTo: obj.eventValidTo ?? null,
      relationOp: obj.relationOp,
      memorySector: obj.memorySector,
      tags: Array.isArray(obj.tags) ? obj.tags : undefined,
    });
    importedMemories += 1;
  }
  return { ok: true, importedMemories, skippedMemories, importedAssertions };
}

/**
 * 5. M60：韧性 Embedding 包装器（10 分钟 L1 短句缓存 + 连续失败 2 次自动熔断 30 秒）
 */
export function wrapResilientEmbedder(embedFn, {
  cacheTtlMs = 10 * 60000,
  maxCache = 128,
  failThreshold = 2,
  cooldownMs = 30000,
  now = () => Date.now(),
} = {}) {
  if (typeof embedFn !== 'function') return null;
  const cache = new Map(); // modelKey::text -> { vec, at }
  let consecutiveFails = 0;
  let openUntil = 0;

  const wrapped = async (text, cfg) => {
    const cleanText = String(text || '').trim();
    if (!cleanText) return null;
    const key = `${cfg?.baseUrl || ''}::${cfg?.model || ''}::${cleanText}`;
    const t = now();
    const hit = cache.get(key);
    if (hit && (t - hit.at) <= cacheTtlMs) {
      return hit.vec;
    }
    if (t < openUntil) {
      return null;
    }
    try {
      const vec = await embedFn(cleanText, cfg);
      consecutiveFails = 0;
      openUntil = 0;
      if (vec && vec.length) {
        cache.set(key, { vec, at: t });
        if (cache.size > maxCache) cache.delete(cache.keys().next().value);
      }
      return vec;
    } catch (err) {
      consecutiveFails += 1;
      if (consecutiveFails >= failThreshold) {
        openUntil = t + cooldownMs;
        consecutiveFails = 0;
      }
      throw err;
    }
  };
  wrapped.stats = () => ({ cached: cache.size, circuitOpen: now() < openUntil, openUntil });
  return wrapped;
}
