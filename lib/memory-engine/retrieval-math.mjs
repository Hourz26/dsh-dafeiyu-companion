/**
 * Tier 2A 检索数学与时间意图引擎（借鉴 AstrBot memory_companion csls_index / evt_probe_pool / score_fusion / time_intent / source_surface）
 * ============================================================================
 * 纯 Node.js 数学算法，零 LLM 成本，<1ms 延迟：
 *   - M20 CSLS 枢纽度去偏：2*cos(q,x) - r_T(x)，压制泛泛老记忆霸榜
 *   - M19 Gumbel EVT 统计闲聊门控：中位数 + MAD 估计背景噪声，显著度不足拒注
 *   - M23 尺度不变多路 RRF 融合 + 0.85 内容级原地去冗余
 *   - M26 自然语言 10 档中文时间意图解析 + strict → buffer → same_day 阶梯退避
 *   - M30 多来源面温和加权（QQ 主场景 / 自我经历 / 贴吧 / B站 / 手机）
 */

import { cosineSimilarity } from './store.mjs';

/**
 * 1. M20：CSLS 枢纽度去偏
 * 对候选集内有向量的项计算平均 k 近邻相似度 r_T(x)，输出保序映射回 [0, 1] 的去偏语义分。
 */
export function computeCslsMap(queryVec, queryNorm, candidates = [], vectorMap = new Map(), { k = 8 } = {}) {
  const out = new Map();
  if (!queryVec || !queryNorm) return out;

  const valid = [];
  for (const c of candidates) {
    const v = vectorMap.get(c.id);
    if (v && v.dim === queryVec.length && v.norm > 0) {
      const sim = Math.max(0, cosineSimilarity(queryVec, queryNorm, v.vector, v.norm));
      valid.push({ id: c.id, v, sim });
    }
  }
  if (valid.length < 6) {
    for (const item of valid) out.set(item.id, item.sim);
    return out;
  }

  // 限制计算上限防超大池 O(N^2) 抖动：取按原始余弦排序前 64 条，利用对称性将点积减半
  const pool = valid.length > 64
    ? valid.slice().sort((a, b) => b.sim - a.sim).slice(0, 64)
    : valid;
  const n = pool.length;
  const rTMap = new Map();
  const rTValues = [];
  const topK = Math.min(k, Math.max(1, n - 1));
  const simMatrix = Array.from({ length: n }, () => new Float32Array(n));

  for (let i = 0; i < n; i++) {
    const a = pool[i];
    for (let j = i + 1; j < n; j++) {
      const b = pool[j];
      const raw = cosineSimilarity(a.v.vector, a.v.norm, b.v.vector, b.v.norm);
      const s = Number.isFinite(raw) ? Math.max(0, raw) : 0;
      simMatrix[i][j] = s;
      simMatrix[j][i] = s;
    }
  }

  for (let i = 0; i < n; i++) {
    const row = simMatrix[i];
    const sims = [];
    for (let j = 0; j < n; j++) {
      if (i !== j) sims.push(row[j]);
    }
    sims.sort((x, y) => y - x);
    let sum = 0;
    for (let t = 0; t < topK; t++) sum += sims[t];
    const rT = sum / topK;
    rTMap.set(pool[i].id, rT);
    rTValues.push(rT);
  }

  rTValues.sort((a, b) => a - b);
  const medianRT = rTValues[Math.floor(rTValues.length / 2)] || 0;

  for (const item of valid) {
    const rT = rTMap.has(item.id) ? rTMap.get(item.id) : medianRT;
    const cslsRaw = 2 * item.sim - rT;
    // 保序校准回 [0, 1] 兼容原 minSemantic 阈值
    const calibrated = Math.max(0, Math.min(1, 0.5 * (cslsRaw + medianRT)));
    out.set(item.id, Number(calibrated.toFixed(4)));
  }
  return out;
}

/**
 * 2. M19：Gumbel EVT 鲁棒背景显著度检测（中位数 + MAD）
 * 仅在样本数 >= 8 且最高分不高（<0.52）时做防噪声门控，高相关命中永远直接放行。
 */
export function evaluateEvtSignificance(similarities = [], { highPass = 0.52, minZ = 1.35 } = {}) {
  const vals = (similarities || []).filter((x) => Number.isFinite(x) && x > 0);
  if (vals.length < 8) {
    return { significant: true, reason: 'small_pool', zScore: 0, top: vals.length ? Math.max(...vals) : 0 };
  }
  const sorted = vals.slice().sort((a, b) => a - b);
  const top = sorted[sorted.length - 1];
  if (top >= highPass) {
    return { significant: true, reason: 'high_direct_match', zScore: 9.9, top };
  }
  const med = sorted[Math.floor(sorted.length / 2)];
  const devs = sorted.map((v) => Math.abs(v - med)).sort((a, b) => a - b);
  const mad = devs[Math.floor(devs.length / 2)];
  const sigma = Math.max(0.015, mad * 1.4826);
  const zScore = Number(((top - med) / sigma).toFixed(3));
  const significant = zScore >= minZ;
  return {
    significant,
    reason: significant ? 'evt_pass' : 'evt_background_noise',
    zScore,
    median: Number(med.toFixed(4)),
    top: Number(top.toFixed(4)),
  };
}

/**
 * 3. M23：尺度不变多路 RRF 融合（semantic / bm25 / multiTurn / graph / recency）
 */
export function computeRrfBonusMap(scoredItems = [], { k = 30 } = {}) {
  const bonus = new Map();
  if (scoredItems.length <= 1) return bonus;

  const rankChannel = (selector, weight) => {
    const active = scoredItems
      .map((it) => ({ id: it.id, val: Number(selector(it) || 0) }))
      .filter((x) => x.val > 0)
      .sort((a, b) => b.val - a.val);
    for (let idx = 0; idx < active.length; idx++) {
      const id = active[idx].id;
      bonus.set(id, (bonus.get(id) || 0) + weight * (1 / (k + idx + 1)));
    }
  };

  rankChannel((it) => it.scores?.semantic, 1.0);
  rankChannel((it) => it.scores?.bm25, 0.75);
  rankChannel((it) => it.scores?.multiTurn, 0.55);
  rankChannel((it) => it.scores?.graphBoost, 0.75);
  rankChannel((it) => it.scores?.recency, 0.25);

  // 归一化到 [0, 0.14] 作为平滑一致性加成，不颠覆主相关度阈值
  let maxVal = 0;
  for (const v of bonus.values()) if (v > maxVal) maxVal = v;
  if (maxVal > 0) {
    for (const [id, v] of bonus.entries()) {
      bonus.set(id, Number(((v / maxVal) * 0.14).toFixed(4)));
    }
  }
  return bonus;
}

function charBigrams(text) {
  const clean = String(text || '').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');
  const s = new Set();
  for (let i = 0; i < clean.length - 1; i++) s.add(clean.slice(i, i + 2));
  return s;
}

export function contentDiceSimilarity(a, b) {
  const sa = charBigrams(a);
  const sb = charBigrams(b);
  if (!sa.size || !sb.size) return 0;
  let inter = 0;
  for (const x of sa) if (sb.has(x)) inter += 1;
  return (2 * inter) / (sa.size + sb.size);
}

/** M23：注入前按 0.85 内容相似度原地去冗余（保留排序靠前的高分项） */
export function dedupeRecalledContent(items = [], { threshold = 0.85 } = {}) {
  const kept = [];
  for (const item of items || []) {
    const dup = kept.some((k) => contentDiceSimilarity(k.content, item.content) >= threshold);
    if (!dup) kept.push(item);
  }
  return kept;
}

/**
 * 4. M26：自然语言 10 档时间意图解析 + strict → buffer → same_day 阶梯退避
 */
const HABITUAL_RE = /(?:每天|平时|一般|总是|习惯|每次|通常|经常)/;
const FUTURE_RE = /(?:明天|后天|下周|下个月|待会儿|一会儿|今晚打算|准备去)/;
const CN_NUM = { 一: 1, 两: 2, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };

function parseCnOrDigit(tok) {
  if (!tok) return 0;
  const s = String(tok).trim();
  if (/^\d+$/.test(s)) return Number(s);
  if (CN_NUM[s]) return CN_NUM[s];
  if (s.includes('十')) {
    const [left, right] = s.split('十');
    const tens = left ? (CN_NUM[left] || 0) : 1;
    const ones = right ? (CN_NUM[right] || 0) : 0;
    return tens * 10 + ones;
  }
  return 0;
}

export function parseTimeIntent(query = '', nowMs = Date.now()) {
  const q = String(query || '').trim();
  if (!q || HABITUAL_RE.test(q) || FUTURE_RE.test(q)) {
    return { hasIntent: false, kind: 'none', startMs: 0, endMs: 0, strictOnly: false };
  }

  // 使用北京时间 (+08:00) 锚定自然日与子日时段
  const offsetMs = 8 * 3600000;
  const local = new Date(nowMs + offsetMs);
  const dayStartUtc = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - offsetMs;
  const H = 3600000;
  const D = 24 * H;

  const hoursAgo = q.match(/([一两二三四五六七八九十\d]{1,3})\s*个?小时前/);
  if (hoursAgo) {
    const n = Math.min(48, Math.max(1, parseCnOrDigit(hoursAgo[1])));
    return { hasIntent: true, kind: 'recent_moments', startMs: nowMs - (n + 1.5) * H, endMs: nowMs, strictOnly: false };
  }

  const daysAgo = q.match(/([一两二三四五六七八九十\d]{1,3})\s*天前/);
  if (daysAgo) {
    const n = Math.min(60, Math.max(1, parseCnOrDigit(daysAgo[1])));
    const targetStart = dayStartUtc - n * D;
    return { hasIntent: true, kind: 'specific_past', startMs: targetStart, endMs: targetStart + D, strictOnly: true };
  }

  if (/前天/.test(q)) {
    return { hasIntent: true, kind: 'specific_past', startMs: dayStartUtc - 2 * D, endMs: dayStartUtc - D, strictOnly: true };
  }
  if (/昨晚|昨天晚上|昨夜/.test(q)) {
    return { hasIntent: true, kind: 'yesterday_evening', startMs: dayStartUtc - 6 * H, endMs: dayStartUtc + 2 * H, strictOnly: false };
  }
  if (/昨天/.test(q)) {
    return { hasIntent: true, kind: 'yesterday', startMs: dayStartUtc - D, endMs: dayStartUtc, strictOnly: true };
  }
  if (/今早|今天早上|今天上午/.test(q)) {
    return { hasIntent: true, kind: 'today_morning', startMs: dayStartUtc + 4 * H, endMs: dayStartUtc + 12 * H, strictOnly: false };
  }
  if (/今天中午|中午/.test(q)) {
    return { hasIntent: true, kind: 'today_noon', startMs: dayStartUtc + 11 * H, endMs: dayStartUtc + 14.5 * H, strictOnly: false };
  }
  if (/今天下午/.test(q)) {
    return { hasIntent: true, kind: 'today_afternoon', startMs: dayStartUtc + 13 * H, endMs: dayStartUtc + 18.5 * H, strictOnly: false };
  }
  if (/今晚|今天晚上/.test(q)) {
    return { hasIntent: true, kind: 'today_evening', startMs: dayStartUtc + 17.5 * H, endMs: dayStartUtc + D, strictOnly: false };
  }
  if (/今天/.test(q)) {
    return { hasIntent: true, kind: 'today_all', startMs: dayStartUtc, endMs: nowMs, strictOnly: false };
  }
  if (/最近几天|这几天|这周|前阵子/.test(q)) {
    return { hasIntent: true, kind: 'recent_days', startMs: dayStartUtc - 7 * D, endMs: nowMs, strictOnly: false };
  }

  return { hasIntent: false, kind: 'none', startMs: 0, endMs: 0, strictOnly: false };
}

const HISTORICAL_QUERY_RE = /(?:以前|曾经|原来|之前|过去|早先|当年|旧的|换之前|搬之前|以前住|以前喜欢|以前用)/;

export function isHistoricalQuery(query = '') {
  return HISTORICAL_QUERY_RE.test(String(query || '').trim());
}

export function filterByTimeWindowWithBackoff(items = [], intent, nowMs = Date.now(), { includeHistorical = false } = {}) {
  // 默认过滤已被新事实取代或事件期已结束的旧条目，除非用户明确追问“以前/曾经”
  const validScoped = includeHistorical
    ? items
    : (items || []).filter((m) => !m?.supersededBy && (!m?.eventValidTo || Number(m.eventValidTo) >= nowMs));

  if (!intent?.hasIntent || !validScoped.length) {
    return { items: validScoped, stage: 'none' };
  }
  const eventTsOf = (m) => {
    const ev = Number(m?.eventValidFrom || 0);
    if (ev > 0) return ev;
    return Number(m?.updatedAt || m?.createdAt || 0);
  };
  const inRange = (s, e) => validScoped.filter((m) => {
    const ts = eventTsOf(m);
    if (ts >= s && ts <= e) return true;
    // 日期级 eventValidFrom（北京时间 00:00:00 零点）与子日窗口同天时也视为命中
    const ev = Number(m?.eventValidFrom || 0);
    if (ev > 0 && ((ev + 8 * 3600000) % 86400000) === 0) {
      const dayEnd = ev + 86400000 - 1;
      if (ev <= e && dayEnd >= s) return true;
    }
    return false;
  });

  const strict = inRange(intent.startMs, intent.endMs);
  if (strict.length) return { items: strict, stage: 'strict' };

  if (intent.strictOnly) {
    // 明确指定某天（如“昨天/前天/3天前”）仅做轻量 ±3h 缓冲，不乱退回半年旧账
    const soft = inRange(intent.startMs - 3 * 3600000, intent.endMs + 3 * 3600000);
    return { items: soft.length ? soft : validScoped, stage: soft.length ? 'buffer' : 'fallback_all' };
  }

  const buffered = inRange(intent.startMs - 6 * 3600000, Math.min(nowMs, intent.endMs + 6 * 3600000));
  if (buffered.length) return { items: buffered, stage: 'buffer' };

  const recent2d = inRange(nowMs - 48 * 3600000, nowMs);
  if (recent2d.length) return { items: recent2d, stage: 'recent_2d' };

  return { items: validScoped, stage: 'fallback_all' };
}

/**
 * 5. M30：多来源面温和加权（大肥鱼跨 QQ / 自我经历 / 贴吧 / B站 / 手机）
 */
export function sourceSurfaceMultiplier(item, currentChannel = 'qq') {
  const ch = String(item?.channel || 'qq').toLowerCase();
  const sid = String(item?.sessionId || '').toLowerCase();
  if (sid === 'bot:self' || ch === 'self') return 0.96;
  if (ch === String(currentChannel || 'qq').toLowerCase()) return 1.0;
  if (ch === 'tieba' || sid.startsWith('tieba:')) return 0.88;
  if (ch === 'bilibili' || sid.startsWith('bilibili:')) return 0.88;
  if (ch === 'phone') return 0.92;
  return 0.95;
}
