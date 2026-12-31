/**
 * Honcho 辩证心智模型（Theory of Mind）+ Nemori Predict-Calibrate 预测校准过滤器
 * ============================================================================
 * 灵感来源：plastic-labs/honcho + nemori-ai/nemori
 * 核心原则：
 *   1. 5 类稳定心智假设（沟通偏好 / 情绪节律 / 价值取向 / 常见压力源 / 人际边界），
 *      必须跨 >= 2 个独立会话出现证据（distinctSessions >= 2）才从 candidate 晋升为 active，
 *      防止把一次随口吐槽当成永久标签；
 *   2. 支持反例链（counterexamples）：反例累积时自动降权为 weakened / retired；
 *   3. Predict-Calibrate：评估新记忆相对已有心智假设与旧记忆的“意外度（surprise）”，
 *      优先保留打破预期的新变化，过滤高度可预测的重复废话；
 *   4. 零人格稀释：渲染出的 [相处默契] 只有自然中文短句，绝不暴露分数、类别 ID 或术语。
 */

import crypto from 'node:crypto';
import { contentDiceSimilarity } from './retrieval-math.mjs';
import { redactSensitiveText, escapePromptInjectionDelimiters } from '../chat-polish.mjs';
import { stripUserPrefix } from '../shared/vector-text.mjs';

export const TOM_CATEGORIES = Object.freeze([
  'communication_style',
  'emotional_pattern',
  'value_priority',
  'recurring_stress',
  'interpersonal_boundary',
]);

const TOM_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS mem_tom_beliefs (
  id TEXT PRIMARY KEY,
  persona_id TEXT NOT NULL DEFAULT 'default',
  user_id TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL,
  hypothesis TEXT NOT NULL,
  evidence_json TEXT NOT NULL DEFAULT '[]',
  counterexamples_json TEXT NOT NULL DEFAULT '[]',
  session_ids_json TEXT NOT NULL DEFAULT '[]',
  confidence REAL NOT NULL DEFAULT 0.45,
  status TEXT NOT NULL DEFAULT 'candidate' CHECK (status IN ('candidate', 'active', 'weakened', 'retired')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mem_tom_lookup
  ON mem_tom_beliefs (persona_id, user_id, status, confidence DESC);
`;

const LIGHTWEIGHT_TOM_RULES = [
  {
    category: 'communication_style',
    re: /(?:直接说|别绕弯|简单点|说重点|长话短说)/,
    hypothesis: '对方聊正事时更喜欢直截了当、少绕弯子',
  },
  {
    category: 'communication_style',
    re: /(?:陪我聊聊|听我说|别给建议|我就想吐槽|倾听就好)/,
    hypothesis: '对方吐槽时往往更需要共情倾听，而不是立刻讲道理给方案',
  },
  {
    category: 'emotional_pattern',
    re: /(?:熬夜|失眠|睡不着).{0,16}(?:烦|难受|焦虑|emo|空虚)/,
    hypothesis: '对方深夜失眠或晚睡时情绪更容易低落敏感',
  },
  {
    category: 'recurring_stress',
    re: /(?:加班|赶工|需求又改|甲方|ddl|截止|改稿|考前|期末|面试).{0,16}(?:累|烦|崩溃|压抑|头大|焦虑)/i,
    hypothesis: '工作/学业临近截止或加班常是对方的主要压力来源',
  },
  {
    category: 'interpersonal_boundary',
    re: /(?:别催我|别问了|不想提|别提这事|不喜欢被管|最烦别人说教)/,
    hypothesis: '对方比较反感被反复催促或说教，需要保留呼吸空间',
  },
  {
    category: 'value_priority',
    re: /(?:性价比|实用|省事|不折腾|靠谱最重要)/,
    hypothesis: '对方做决定时很看重务实、省心和靠谱',
  },
];

function parseJsonArr(raw) {
  try {
    const v = JSON.parse(raw || '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

function rowToBelief(r) {
  if (!r) return null;
  return {
    id: r.id,
    personaId: r.persona_id,
    userId: r.user_id,
    category: r.category,
    hypothesis: r.hypothesis,
    evidence: parseJsonArr(r.evidence_json),
    counterexamples: parseJsonArr(r.counterexamples_json),
    sessionIds: parseJsonArr(r.session_ids_json),
    confidence: Number(r.confidence || 0),
    status: r.status,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function createTomDialectic({ store, now = () => Date.now() } = {}) {
  let tableReady = false;
  function ensureTable() {
    if (tableReady) return;
    store.ensureOpen();
    store.db.exec(TOM_SCHEMA_SQL);
    tableReady = true;
  }

  function computeStatus(evidenceCount, counterCount, distinctSessions, confidence) {
    if (counterCount >= Math.max(2, evidenceCount)) return 'retired';
    if (counterCount > 0 && counterCount >= evidenceCount - 1 && confidence < 0.55) return 'weakened';
    if (distinctSessions >= 2 && confidence >= 0.65) return 'active';
    return 'candidate';
  }

  function recordBelief({
    personaId = 'default',
    userId = '',
    sessionId = 'global',
    category = 'communication_style',
    hypothesis = '',
    evidence = '',
    isCounterexample = false,
    at = now(),
  } = {}) {
    ensureTable();
    const cleanHyp = redactSensitiveText(String(hypothesis || '').trim()).slice(0, 120);
    if (cleanHyp.length < 4) return null;
    const cat = TOM_CATEGORIES.includes(category) ? category : 'communication_style';
    const uid = stripUserPrefix(userId);
    const sid = String(sessionId || 'global').trim() || 'global';
    const cleanEv = redactSensitiveText(String(evidence || '').trim()).slice(0, 120);

    // 在同人同类别下查找高度相近的已有假设进行辩证合流（兼容带前缀与裸号）
    const rawUid = String(userId || '').trim();
    const existingRows = store.db
      .prepare('SELECT * FROM mem_tom_beliefs WHERE persona_id = ? AND (user_id = ? OR user_id = ?) AND category = ?')
      .all(personaId, uid, rawUid, cat);
    const matched = existingRows.find(
      (r) => r.hypothesis === cleanHyp || contentDiceSimilarity(r.hypothesis, cleanHyp) >= 0.62
    );

    if (matched) {
      const evs = parseJsonArr(matched.evidence_json);
      const ctrs = parseJsonArr(matched.counterexamples_json);
      const sids = new Set(parseJsonArr(matched.session_ids_json));
      const hadSession = sids.has(sid);
      sids.add(sid);
      let conf = Number(matched.confidence || 0.45);
      if (isCounterexample) {
        const isNewCtr = Boolean(cleanEv && !ctrs.includes(cleanEv));
        if (isNewCtr) ctrs.push(cleanEv);
        if (isNewCtr || !cleanEv) {
          conf = Math.max(0.1, Number((conf - 0.18).toFixed(3)));
        }
      } else {
        const isNewEv = Boolean(cleanEv && !evs.includes(cleanEv));
        if (isNewEv) evs.push(cleanEv);
        // 仅当出现新证据或新会话时才提升置信度，防止重复回灌旧记忆刷爆置信度
        if (isNewEv || !hadSession) {
          const sessionBonus = !hadSession && sids.size >= 2 ? 0.16 : 0.08;
          conf = Math.min(0.95, Number((conf + sessionBonus).toFixed(3)));
        }
      }
      const status = computeStatus(evs.length, ctrs.length, sids.size, conf);
      store.db
        .prepare(
          `UPDATE mem_tom_beliefs
           SET evidence_json = ?, counterexamples_json = ?, session_ids_json = ?, confidence = ?, status = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(
          JSON.stringify(evs.slice(-8)),
          JSON.stringify(ctrs.slice(-6)),
          JSON.stringify(Array.from(sids).slice(-12)),
          conf,
          status,
          at,
          matched.id
        );
      return rowToBelief(store.db.prepare('SELECT * FROM mem_tom_beliefs WHERE id = ?').get(matched.id));
    }

    if (isCounterexample) return null;
    const id = `tom_${crypto.randomBytes(6).toString('hex')}`;
    const evs = cleanEv ? [cleanEv] : [];
    const sids = [sid];
    const conf = 0.50;
    const status = computeStatus(evs.length, 0, sids.length, conf);
    store.db
      .prepare(
        `INSERT INTO mem_tom_beliefs
         (id, persona_id, user_id, category, hypothesis, evidence_json, counterexamples_json, session_ids_json, confidence, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, '[]', ?, ?, ?, ?, ?)`
      )
      .run(id, personaId, uid, cat, cleanHyp, JSON.stringify(evs), JSON.stringify(sids), conf, status, at, at);
    return rowToBelief(store.db.prepare('SELECT * FROM mem_tom_beliefs WHERE id = ?').get(id));
  }

  /** 零 LLM 轻量观察用户发言，沉淀跨会话证据链 */
  function observeText({ personaId = 'default', userId = '', sessionId = 'global', text = '', at = now() } = {}) {
    const raw = String(text || '').trim();
    if (raw.length < 4) return [];
    const updated = [];
    for (const rule of LIGHTWEIGHT_TOM_RULES) {
      if (rule.re.test(raw)) {
        const res = recordBelief({
          personaId,
          userId,
          sessionId,
          category: rule.category,
          hypothesis: rule.hypothesis,
          evidence: raw.slice(0, 80),
          isCounterexample: false,
          at,
        });
        if (res) updated.push(res);
      }
    }
    return updated;
  }

  function listBeliefs({ personaId = 'default', userId = null, activeOnly = true, limit = 12 } = {}) {
    ensureTable();
    const clauses = ['persona_id = ?'];
    const params = [personaId];
    if (userId !== null && userId !== undefined && userId !== '') {
      const raw = String(userId).trim();
      const bare = raw.replace(/^[^:]+:/, '');
      clauses.push('(user_id = ? OR user_id = ?)');
      params.push(raw, bare);
    }
    if (activeOnly) {
      clauses.push("status = 'active'");
    }
    params.push(Math.max(1, Math.min(50, Number(limit) || 12)));
    return store.db
      .prepare(
        `SELECT * FROM mem_tom_beliefs
         WHERE ${clauses.join(' AND ')}
         ORDER BY confidence DESC, updated_at DESC
         LIMIT ?`
      )
      .all(...params)
      .map(rowToBelief);
  }

  /** Nemori Predict-Calibrate：评估新内容相对已有心智假设与记忆的预测误差/新颖度 */
  function predictCalibrate({ candidateText = '', existingBeliefs = [], existingMemories = [] } = {}) {
    const text = String(candidateText || '').trim();
    if (!text) return { novel: false, surpriseScore: 0, matchedPredictors: [] };
    let maxOverlap = 0;
    const matchedPredictors = [];
    for (const b of existingBeliefs || []) {
      const sim = contentDiceSimilarity(text, b?.hypothesis || '');
      if (sim > maxOverlap) maxOverlap = sim;
      if (sim >= 0.45) matchedPredictors.push(b.hypothesis);
    }
    for (const m of existingMemories || []) {
      const sim = contentDiceSimilarity(text, typeof m === 'string' ? m : (m?.content || ''));
      if (sim > maxOverlap) maxOverlap = sim;
      if (sim >= 0.55) matchedPredictors.push(typeof m === 'string' ? m.slice(0, 40) : String(m.content || '').slice(0, 40));
    }
    const surpriseScore = Number(Math.max(0, Math.min(1, 1 - maxOverlap)).toFixed(4));
    return {
      novel: surpriseScore >= 0.35,
      surpriseScore,
      matchedPredictors: matchedPredictors.slice(0, 3),
    };
  }

  /** 渲染成零元术语、零数字的极简 [相处默契] 块（必须指定 userId 防跨用户泄密，且转义定界符） */
  function buildPromptBlock({ personaId = 'default', userId = null, maxItems = 3 } = {}) {
    if (!String(userId || '').trim()) return '';
    const active = listBeliefs({ personaId, userId, activeOnly: true, limit: maxItems });
    if (!active.length) return '';
    return '[相处默契]\n' + active.map((b) => `- ${escapePromptInjectionDelimiters(redactSensitiveText(b.hypothesis))}`).join('\n');
  }

  return {
    ensureTable,
    recordBelief,
    observeText,
    listBeliefs,
    predictCalibrate,
    buildPromptBlock,
  };
}
