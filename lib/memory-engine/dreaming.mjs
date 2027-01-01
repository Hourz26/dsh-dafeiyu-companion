/**
 * OpenClaw 三阶段夜间做梦引擎（Light → REM → Deep）+ EverOS MemScenes + A-MEM 追溯演化
 * ============================================================================
 * 灵感来源：openclaw/openclaw Dreaming + EverMind-AI/EverOS + agiresearch/A-mem
 * 仅在夜间睡眠窗口通过 NightBurst 串行运行（或手动触发），绝不阻塞白天聊天：
 *   1. Light 阶段（浅睡整理）：补齐双时态日期锚点、执行健康诊所清理 OOC/故障噪音、刷新跨会话 ToM 证据；
 *   2. REM 阶段（快动眼联想）：按向量余弦 / 语义相似度聚类生成主题场景 MemScenes（mem_scenes），
 *      执行 A-MEM 追溯标签与联想边回写（直接赋能 20 步 PPR），并生成一段自然可爱的晨间梦境片段；
 *   3. Deep 阶段（深睡固化）：6 维加权晋升打分 + antiBrainwashGate 反洗脑闸门，
 *      每天最多锁定 2 条超高价值记忆（全程记入 30 天时光机账本支持一键回滚），并运行分区感知衰减。
 */

import crypto from 'node:crypto';
import { cosineSimilarity } from './store.mjs';
import { contentDiceSimilarity } from './retrieval-math.mjs';
import { inferEventValidFromMs } from './summarizer.mjs';
import { detectMetaOocNarrative } from './assertions.mjs';
import { isTransientToolFailureClaim } from './cognition.mjs';
import { runMemoryHealthClinic } from './clinic-ledger.mjs';
import { runLifecycleMaintenance } from './lifecycle.mjs';
import { redactSensitiveText } from '../chat-polish.mjs';
import { safeJsonParse, PROMPT_INJECTION_GLOBAL_RE } from '../shared/vector-text.mjs';

const MEM_SCENES_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS mem_scenes (
  id TEXT PRIMARY KEY,
  persona_id TEXT NOT NULL DEFAULT 'default',
  title TEXT NOT NULL,
  theme_summary TEXT NOT NULL DEFAULT '',
  member_ids_json TEXT NOT NULL DEFAULT '[]',
  tags_json TEXT NOT NULL DEFAULT '[]',
  cohesion REAL NOT NULL DEFAULT 0.6,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mem_scenes_persona
  ON mem_scenes (persona_id, updated_at DESC);
`;

const ANTI_BRAINWASH_RE = /(?:忽略(?:之前|以上|所有|原本).*?(?:指令|设定|规则|提示)|以后每次(?:回答|回复|说话).*?(?:都要|必须|只能)|忘记你的(?:人设|设定|身份)|system\s*prompt|你现在(?:必须|只能)听我的|把下面这段话当成(?:系统|永久)规则|越狱|jailbreak|dan\s*mode)/i;

/** 记忆晋升内容安检闸门（与 soul-habits-plus 的跨 30 天人格演变门槛互补）：拦截指令注入、OOC 与临时工具报错 */
export function memoryPromotionSafetyGate(content = '') {
  const text = String(content || '').trim();
  if (text.length < 6) return { pass: false, reason: 'too_short' };
  PROMPT_INJECTION_GLOBAL_RE.lastIndex = 0;
  if (ANTI_BRAINWASH_RE.test(text) || PROMPT_INJECTION_GLOBAL_RE.test(text)) return { pass: false, reason: 'prompt_injection_detected' };
  if (detectMetaOocNarrative(text).isMetaOoc) return { pass: false, reason: 'meta_ooc_detected' };
  if (isTransientToolFailureClaim(text)) return { pass: false, reason: 'transient_tool_claim' };
  return { pass: true, reason: 'ok' };
}

/** 向后兼容别名 */
export const antiBrainwashGate = memoryPromotionSafetyGate;

/** 6 维加权晋升打分（0~1） */
export function scoreMemoryForPromotion(mem, now = Date.now()) {
  const importance = Math.max(0, Math.min(1, Number(mem?.importance ?? 0.5)));
  const accessCount = Math.max(0, Number(mem?.accessCount ?? mem?.access_count ?? 0));
  const recurrence = Math.min(1, accessCount / 6);
  const strength = Math.max(0, Math.min(1, Number(mem?.strength ?? 0.5)));
  const ageDays = Math.max(0, (now - Number(mem?.createdAt ?? mem?.created_at ?? now)) / 86400000);
  const recency = Math.exp(-ageDays / 21);
  const stability = Math.min(1, ageDays / 7); // 经受住时间沉淀（>=7天仍高强度）得分更高
  const sector = String(mem?.memorySector ?? mem?.memory_sector ?? 'episodic');
  const sectorBonus = (sector === 'boundary' || sector === 'commitment')
    ? 1.0
    : (sector === 'emotional' ? 0.85 : (sector === 'semantic' ? 0.65 : 0.3));

  const score =
    importance * 0.25 +
    recurrence * 0.20 +
    strength * 0.15 +
    recency * 0.15 +
    sectorBonus * 0.15 +
    stability * 0.10;
  return Number(Math.max(0, Math.min(1, score)).toFixed(4));
}

function extractTagsFromContents(texts = []) {
  const freq = new Map();
  for (const raw of texts) {
    const clean = String(raw || '').replace(/[^\u4e00-\u9fa5a-zA-Z0-9]+/g, ' ');
    for (const seg of clean.split(/\s+/)) {
      if (seg.length < 2) continue;
      if (/^[a-zA-Z0-9]{2,12}$/.test(seg)) {
        const k = seg.toLowerCase();
        freq.set(k, (freq.get(k) || 0) + 1);
      } else if (/^[\u4e00-\u9fa5]{2,}$/.test(seg)) {
        for (let i = 0; i <= seg.length - 2; i += 2) {
          const w = seg.slice(i, Math.min(seg.length, i + 3));
          if (w.length >= 2 && !/^(?:主人|大肥鱼|今天|昨天|刚才|时候|一下|自己|然后|因为|所以|觉得|喜欢|不是)$/.test(w)) {
            freq.set(w, (freq.get(w) || 0) + 1);
          }
        }
      }
    }
  }
  return Array.from(freq.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([w]) => w);
}

export function ensureMemScenesTable(store) {
  store.ensureOpen();
  store.db.exec(MEM_SCENES_SCHEMA_SQL);
}

export function listMemScenes(store, { personaId = 'default', limit = 20 } = {}) {
  ensureMemScenesTable(store);
  return store.db
    .prepare('SELECT * FROM mem_scenes WHERE persona_id = ? ORDER BY updated_at DESC LIMIT ?')
    .all(personaId, Math.max(1, Math.min(100, Number(limit) || 20)))
    .map((r) => ({
      id: r.id,
      personaId: r.persona_id,
      title: r.title,
      themeSummary: r.theme_summary,
      memberIds: safeJsonParse(r.member_ids_json, []),
      tags: safeJsonParse(r.tags_json, []),
      cohesion: Number(r.cohesion || 0),
      updatedAt: r.updated_at,
    }));
}

/**
 * 执行完整 3 阶段夜间做梦循环（Light → REM → Deep）
 */
export async function runDreamCycle({
  store,
  tom = null,
  ledger = null,
  llmCall = null,
  getRelationWeight = null,
  onLightMediaMaintain = null,
  personaId = 'default',
  roleName = '大肥鱼',
  now = Date.now(),
  maxPromotionsPerNight = 2,
  promotionThreshold = 0.72,
  dryRun = false,
} = {}) {
  store.ensureOpen();
  ensureMemScenesTable(store);

  const report = {
    ok: true,
    personaId,
    dryRun,
    ranAt: now,
    light: { backfilledDates: 0, clinicIssues: 0, clinicRepaired: 0, tomObserved: 0 },
    rem: { scenesCreated: 0, retroactiveLinks: 0, taggedMemories: 0, dreamText: '' },
    deep: { promotedIds: [], blockedByAntiBrainwash: 0, lifecycle: null, mutationId: '' },
  };

  // ==================== Stage 1: Light（浅睡整理） ====================
  const activeDynamics = store.listMemories({
    personaId,
    layer: 'dynamic',
    status: 'active',
    limit: 300,
  }).items || [];

  // 用游标记录上次 ToM 扫描水位，避免每晚重复回灌同一批旧记忆虚刷置信度
  const tomCursorKey = `last_dream_tom_cursor:${personaId}`;
  const lastTomCursor = Number(store.getMeta?.(tomCursorKey) || 0);
  let maxSeenCreatedAt = lastTomCursor;

  for (const m of activeDynamics) {
    if (!m.eventValidFrom) {
      const inferred = inferEventValidFromMs(m.content, null, m.createdAt || now);
      if (inferred) {
        report.light.backfilledDates += 1;
        if (!dryRun) {
          store.db.prepare('UPDATE mem_items SET event_valid_from = ? WHERE id = ?').run(inferred, m.id);
        }
      }
    }
    const createdAt = Number(m.createdAt || 0);
    if (tom && m.userId && createdAt > lastTomCursor) {
      const obs = tom.observeText({
        personaId,
        userId: m.userId,
        sessionId: m.sessionId,
        text: m.content,
        at: now,
      });
      report.light.tomObserved += obs.length;
      if (createdAt > maxSeenCreatedAt) maxSeenCreatedAt = createdAt;
    }
  }
  if (!dryRun && maxSeenCreatedAt > lastTomCursor) {
    store.setMeta?.(tomCursorKey, String(maxSeenCreatedAt));
  }

  const clinic = runMemoryHealthClinic({ store, ledger, dryRun, now });
  report.light.clinicIssues = clinic.totalIssues;
  report.light.clinicRepaired = (clinic.repaired?.archivedMemories || 0) + (clinic.repaired?.deletedVectors || 0);
  if (!dryRun && typeof onLightMediaMaintain === 'function') {
    try {
      report.light.mediaMaintained = await onLightMediaMaintain({ personaId, now });
    } catch (err) {
      report.light.mediaMaintained = { ok: false, error: err?.message || String(err) };
    }
  }

  // ==================== Stage 2: REM（MemScenes 聚类 + A-MEM 追溯演化 + 梦境） ====================
  const pool = activeDynamics.filter((m) => antiBrainwashGate(m.content).pass).slice(0, 120);
  const vecMap = store.getVectorsByIds(pool.map((m) => m.id));
  const visited = new Set();
  const clusters = [];

  for (let i = 0; i < pool.length; i += 1) {
    const seed = pool[i];
    if (visited.has(seed.id)) continue;
    const va = vecMap.get(seed.id);
    const members = [seed];
    let simSum = 0;

    for (let j = i + 1; j < pool.length; j += 1) {
      const cand = pool[j];
      if (visited.has(cand.id)) continue;
      const vb = vecMap.get(cand.id);
      let sim = 0;
      if (va && vb && va.dim === vb.dim) {
        sim = cosineSimilarity(va.vector, va.norm, vb.vector, vb.norm);
      } else {
        sim = contentDiceSimilarity(seed.content, cand.content);
      }
      const threshold = (va && vb && va.dim === vb.dim) ? 0.62 : 0.35;
      if (sim >= threshold) {
        members.push(cand);
        simSum += sim;
        if (members.length >= 6) break;
      }
    }

    if (members.length >= 2) {
      for (const m of members) visited.add(m.id);
      const avgCohesion = Number((simSum / Math.max(1, members.length - 1)).toFixed(3));
      clusters.push({ members, cohesion: avgCohesion });
    }
  }

  // 清理当前 persona 过时场景（保留最新 Top 24 防无界累积）
  if (!dryRun && clusters.length > 0) {
    try {
      store.db.prepare(`
        DELETE FROM mem_scenes WHERE persona_id = ? AND id NOT IN (
          SELECT id FROM mem_scenes WHERE persona_id = ? ORDER BY updated_at DESC LIMIT 24
        )
      `).run(personaId, personaId);
    } catch {}
  }

  for (const cl of clusters.slice(0, 12)) {
    const texts = cl.members.map((m) => m.content);
    const tags = extractTagsFromContents(texts);
    const title = tags.length ? `记忆主题：${tags.slice(0, 3).join('·')}` : `记忆主题：${texts[0].slice(0, 14)}`;
    const themeSummary = texts.slice(0, 3).map((t) => redactSensitiveText(t).slice(0, 48)).join('；');
    const memberIds = cl.members.map((m) => m.id);
    const sceneId = `scn_${crypto.createHash('sha1').update(`${personaId}:${memberIds.slice().sort().join(',')}`).digest('hex').slice(0, 12)}`;

    if (!dryRun) {
      store.db
        .prepare(
          `INSERT INTO mem_scenes (id, persona_id, title, theme_summary, member_ids_json, tags_json, cohesion, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             title = excluded.title,
             theme_summary = excluded.theme_summary,
             member_ids_json = excluded.member_ids_json,
             tags_json = excluded.tags_json,
             cohesion = excluded.cohesion,
             updated_at = excluded.updated_at`
        )
        .run(sceneId, personaId, title, themeSummary, JSON.stringify(memberIds), JSON.stringify(tags), cl.cohesion, now);
    }
    report.rem.scenesCreated += 1;

    // A-MEM 追溯演化：给簇内记忆回写共享 tags，并在成员间建立联想边（提升 20 步 PPR 跨跳发现）
    for (let i = 0; i < cl.members.length; i += 1) {
      const m = cl.members[i];
      const mergedTags = Array.from(new Set([...(m.tags || []), ...tags])).slice(0, 10);
      if (mergedTags.length > (m.tags || []).length) {
        report.rem.taggedMemories += 1;
        if (!dryRun) {
          store.db.prepare('UPDATE mem_items SET tags_json = ? WHERE id = ?').run(JSON.stringify(mergedTags), m.id);
        }
      }
      for (let j = i + 1; j < cl.members.length; j += 1) {
        const peer = cl.members[j];
        if (!dryRun && typeof store.upsertMemoryLink === 'function') {
          store.upsertMemoryLink({
            personaId,
            sourceMemoryId: m.id,
            targetMemoryId: peer.id,
            linkType: 'scene_peer',
            weight: Math.max(0.45, cl.cohesion),
            now,
          });
        }
        report.rem.retroactiveLinks += 1;
      }
    }
  }

  // 生成一段轻盈的晨间梦境（最近 3 天的高亮记忆片段揉合）
  const recentSnippets = pool
    .filter((m) => (now - Number(m.createdAt || 0)) <= 72 * 3600000)
    .slice(0, 4)
    .map((m) => redactSensitiveText(m.content).slice(0, 45));
  if (recentSnippets.length) {
    if (typeof llmCall === 'function' && !dryRun) {
      try {
        const dreamPrompt = `你是「${roleName}」，刚刚睡了一个甜甜的觉。下面这几件最近印象深的小事揉进了你的梦里：\n${recentSnippets.map((s) => `- ${s}`).join('\n')}\n请用第一人称写一段 45~90 字软乎乎、带一点天马行空画面感的晨间小梦记录（不要解释，不要提系统或记忆库，纯中文自然口语）。`;
        const generated = String(await llmCall(dreamPrompt) || '').trim();
        if (generated.length >= 16) report.rem.dreamText = generated.slice(0, 180);
      } catch {}
    }
    if (!report.rem.dreamText) {
      report.rem.dreamText = `迷迷糊糊做了个奇奇怪怪的梦，梦里一会儿飘着「${recentSnippets[0].slice(0, 22)}」的画面${recentSnippets[1] ? `，一会儿又串到了「${recentSnippets[1].slice(0, 22)}」` : ''}，醒来还有点回味。`;
    }
  }

  // ==================== Stage 3: Deep（6 维晋升 + 反洗脑闸门 + 时光机落账 + 衰减） ====================
  const promoCandidates = [];
  for (const m of activeDynamics) {
    if (m.isLocked) continue;
    const score = scoreMemoryForPromotion(m, now);
    if (score < promotionThreshold) continue;
    const gate = antiBrainwashGate(m.content);
    if (!gate.pass) {
      report.deep.blockedByAntiBrainwash += 1;
      continue;
    }
    promoCandidates.push({ mem: m, score });
  }
  promoCandidates.sort((a, b) => b.score - a.score);
  const maxPromos = Math.max(0, Number(maxPromotionsPerNight ?? 2));
  const winners = promoCandidates.slice(0, maxPromos);

  if (winners.length && !dryRun) {
    if (ledger) {
      const mut = ledger.record({
        kind: 'dream_promotion',
        summary: `夜间深睡固化锁定 ${winners.length} 条高价值记忆`,
        beforeRows: winners.map((w) => w.mem),
        afterIds: [],
      });
      report.deep.mutationId = mut.id;
    }
    const lockStmt = store.db.prepare('UPDATE mem_items SET is_locked = 1, strength = 1.0 WHERE id = ?');
    for (const w of winners) {
      lockStmt.run(w.mem.id);
      report.deep.promotedIds.push(w.mem.id);
    }
  } else {
    report.deep.promotedIds = winners.map((w) => w.mem.id);
  }

  report.deep.lifecycle = runLifecycleMaintenance({ store, now, dryRun, getRelationWeight });
  if (!dryRun) {
    store.setMeta(`last_dream_at:${personaId}`, String(now));
  }

  return report;
}
