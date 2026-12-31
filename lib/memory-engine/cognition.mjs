/**
 * Tier 1B 记忆认知与人物理解引擎（借鉴 AstrBot memory_companion 2.6 + SurfCore narrative/initial）
 * ============================================================================
 * 全部纯 Node.js、零 LLM 额外开销、零人格稀释：
 *   - M40/M42 buildPersonCard：轻量人物卡 <=420字 / 6件事 + 尖括号防注入 + 群私称呼隔离
 *   - M41 computePersonWeight：证据驱动 6 档「心里分量秤」（只注人话永不念数字 + 按人调速遗忘 0.55x~2.4x）
 *   - M27/M29 extractRecentFactGuard + isCurrentStateQuery：近 3h 即时状态防遗忘锚点 + 禁旧总结抢答
 *   - M21 computeMultiTurnAssocScore：零 LLM 位置无关多轮滑窗 MAX 联想（3-5 轮）
 *   - M1/M18 evaluateSummaryWorthiness + isImportantShortTurn：总结前价值门控 + 短句大事不误杀
 *   - M49 isTransientToolFailureClaim：一次性工具故障永不固化为长期记忆
 *   - M6 createSummaryCircuitBreaker：总结提供方瞬态全局熔断器（5 次 5m→15m→30m，402 立冷 1h）
 *   - M33 createFrozenCoreCache：活跃会话内核心记忆 30 分钟 KV-Cache 前缀冻结
 *   - S14/M34/M38 formatFuzzyClarity + isLateNightLightCheckin：物理模糊截断 42/12字 + 四档策展 + 深夜轻校准
 */

import { redactSensitiveText } from '../chat-polish.mjs';

const ESCAPE_ANGLES = (s) => String(s ?? '').replace(/</g, '‹').replace(/>/g, '›');

/** 1. M41：证据驱动 6 档「心里分量秤」（仅把自然人话放心里，绝不向模型暴露分数数字） */
export const PERSON_WEIGHT_TIERS = Object.freeze([
  { id: 'passerby', min: 0, label: '路过的人', decayMultiplier: 0.55 },
  { id: 'acquaintance', min: 15, label: '认识的人', decayMultiplier: 0.8 },
  { id: 'familiar', min: 32, label: '熟人', decayMultiplier: 1.05 },
  { id: 'close', min: 52, label: '亲近的人', decayMultiplier: 1.4 },
  { id: 'important', min: 72, label: '很重要的人', decayMultiplier: 1.85 },
  { id: 'imprinted', min: 88, label: '刻骨的人', decayMultiplier: 2.4 },
]);

export function computePersonWeight({
  memoryCount = 0,
  importantCount = 0,
  lockedCount = 0,
  commitmentOrEmotionCount = 0,
  knownDays = 0,
  activeDays = 0,
  daysSinceLastActive = 0,
  isOwner = false,
} = {}) {
  if (isOwner) {
    return {
      score: 96,
      tier: 'imprinted',
      label: '刻骨的人',
      decayMultiplier: 2.4,
    };
  }
  const breadth = Math.min(25, Math.round(25 * (1 - Math.exp(-Math.max(0, memoryCount) / 14))));
  const depth = Math.min(35, lockedCount * 8 + importantCount * 2.5);
  const timeScore = Math.min(20, Math.min(12, Math.floor(Math.max(0, knownDays) / 5)) + Math.min(8, Math.max(0, activeDays)));
  const relScore = Math.min(20, Math.max(0, commitmentOrEmotionCount) * 3.5);
  let raw = breadth + depth + timeScore + relScore;

  // 久不来最多打 85 折，且留下过记忆永不归零（最低 1 分）
  if (daysSinceLastActive > 30) {
    const awayFactor = Math.max(0.85, 1 - Math.min(0.15, ((daysSinceLastActive - 30) / 180) * 0.15));
    raw *= awayFactor;
  }
  const score = memoryCount > 0 ? Math.max(1, Math.min(100, Math.round(raw))) : 0;

  let matched = PERSON_WEIGHT_TIERS[0];
  for (const tier of PERSON_WEIGHT_TIERS) {
    if (score >= tier.min) matched = tier;
  }
  return {
    score,
    tier: matched.id,
    label: matched.label,
    decayMultiplier: matched.decayMultiplier,
  };
}

/**
 * 2. M40 + M42：轻量人物卡 <person_memory>
 * - 上限 420 字、最多 6 件要紧事、每件 <=90 字
 * - 严格脱敏并转义 < > 防止 </person_memory> 标签逃逸
 * - 群聊严格执行空白名单：不泄露私聊专属称呼 preferredAddress 或私聊档案
 */
export function buildPersonCard({
  scene = 'private', // 'private' | 'group'
  displayName = '',
  preferredAddress = '',
  weightLabel = '',
  facts = [],
  maxChars = 420,
} = {}) {
  const isGroup = scene === 'group';
  const safeName = ESCAPE_ANGLES(redactSensitiveText(displayName || (isGroup ? '群友' : '主人'))).trim().slice(0, 28);
  const safeAddress = !isGroup && preferredAddress
    ? ESCAPE_ANGLES(redactSensitiveText(preferredAddress)).trim().slice(0, 20)
    : '';
  const safeWeight = ESCAPE_ANGLES(weightLabel || '').trim();

  // 群聊空白名单：严禁把私聊关系细节/地址/隐私界限写进群聊人物卡
  const headerParts = [`对象：${safeName}`];
  if (safeAddress && safeAddress !== safeName) headerParts.push(`平时称呼：${safeAddress}`);
  if (safeWeight && (!isGroup || safeWeight !== '路过的人')) headerParts.push(`心里分量：${safeWeight}`);
  const headerLine = headerParts.join('｜');

  const safeFacts = isGroup
    ? []
    : (facts || [])
        .map((f) => ESCAPE_ANGLES(redactSensitiveText(String(f || '').replace(/\s+/g, ' ').trim())).slice(0, 90))
        .filter((f) => f && !/^(?:updated_at|created_at|confidence|score)\s*[:：]/i.test(f))
        .slice(0, 6);

  if (!safeFacts.length && !safeAddress && !safeWeight) return '';

  const lines = [headerLine];
  let used = headerLine.length + 34; // <person_memory>\n...\n</person_memory>
  for (const fact of safeFacts) {
    const entry = `- ${fact}`;
    if (used + entry.length + 1 > maxChars) break;
    lines.push(entry);
    used += entry.length + 1;
  }
  return `<person_memory>\n${lines.join('\n')}\n</person_memory>`;
}

/**
 * 3. M27 + M29：近期私聊即时状态防遗忘锚点（近 3 小时、最多 24 条用户发言，提炼最多 4 条即时状态）
 */
const RECENT_STATE_RE = /(?:去洗澡|刚洗完澡|在洗澡|吃饭|吃晚饭|吃午饭|吃早饭|点了外卖|刚吃完|出门|刚到家|回家了|到公司|下班了|上班中|在地铁|在开车|在开会|去睡觉|准备睡|醒了|刚醒|头疼|发烧|胃疼|不舒服|在医院|去健身|在散步|刚买|在看电影|打游戏)/;
const CURRENT_STATE_QUERY_RE = /^(?:你?(?:现在)?在干[嘛吗啥][呀啊呢]?|干[嘛吗啥]呢?|吃(?:饭|晚饭|午饭|早饭)?了吗|睡了吗|醒了吗|忙不忙|在忙吗|今天穿[啥什么][呀啊呢]?)[?？!！~～\s]*$/;
const LATE_NIGHT_LIGHT_RE = /^(?:睡了吗|还没睡吗|在吗|在不在|醒着吗|睡了没|晚安)[?？!！~～\s]*$/;

export function extractRecentFactGuard(timelineRows = [], { now = Date.now(), windowMs = 3 * 3600000, maxItems = 4 } = {}) {
  const rows = (timelineRows || [])
    .filter((r) => r && r.role === 'user' && r.content && (now - Number(r.created_at || r.at || 0)) <= windowMs)
    .slice(-24);
  if (!rows.length) return '';

  const picked = [];
  const seen = new Set();
  for (let i = rows.length - 1; i >= 0 && picked.length < maxItems; i--) {
    const raw = redactSensitiveText(String(rows[i].content || '').replace(/\s+/g, ' ').trim());
    if (!raw || raw.length > 100 || !RECENT_STATE_RE.test(raw)) continue;
    const key = raw.slice(0, 12);
    if (seen.has(key)) continue;
    seen.add(key);
    const minsAgo = Math.max(1, Math.round((now - Number(rows[i].created_at || rows[i].at || now)) / 60000));
    picked.unshift(`约${minsAgo}分钟前对方提到「${raw.slice(0, 48)}」`);
  }
  if (!picked.length) return '';
  return `刚才聊过的近况：${picked.join('；')}`;
}

export function isCurrentStateQuery(text) {
  return CURRENT_STATE_QUERY_RE.test(String(text || '').trim());
}

export function isLateNightLightCheckin(text, hour = new Date(Date.now() + 8 * 3600000).getUTCHours()) {
  const isLate = hour >= 23 || hour < 5;
  return isLate && LATE_NIGHT_LIGHT_RE.test(String(text || '').trim());
}

/**
 * 4. M21：零 LLM 位置无关多轮滑动窗口 MAX 联想（近 3-5 轮用户发言，不衰减，取最大 bigram 重叠）
 */
function extractBigrams(text) {
  const clean = String(text || '').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');
  const set = new Set();
  for (const w of clean.match(/[a-z0-9]{2,}/g) || []) set.add(w);
  const zh = clean.match(/[\u4e00-\u9fa5]+/g) || [];
  for (const seg of zh) {
    if (seg.length === 1) continue;
    for (let i = 0; i < seg.length - 1; i++) set.add(seg.slice(i, i + 2));
  }
  return set;
}

export function computeMultiTurnAssocScore(recentTurns = [], candidateContent = '') {
  const turns = (recentTurns || []).map((t) => String(t || '').trim()).filter((t) => t.length >= 2).slice(-5);
  if (!turns.length || !candidateContent) return 0;
  const candSet = extractBigrams(candidateContent);
  if (!candSet.size) return 0;
  let best = 0;
  for (const turn of turns) {
    const tSet = extractBigrams(turn);
    if (!tSet.size) continue;
    let hits = 0;
    for (const bg of tSet) {
      if (candSet.has(bg)) hits += 1;
    }
    if (hits >= 2 || (tSet.size <= 2 && hits >= 1)) {
      const score = hits / Math.min(6, tSet.size);
      if (score > best) best = score;
    }
  }
  return Number(Math.min(1, best).toFixed(4));
}

/**
 * 5. M1 + M18：两层总结前价值门控 & 短句大事保护（绝不误杀“我阳了/买房了/发烧了”）
 */
const IMPORTANT_SHORT_EVENT_RE = /(?:阳了|发烧|确诊|住院|手术|生病|胃疼|买房|搬家|辞职|离职|入职|录取|挂科|分手|脱单|求婚|结婚|改名|中奖|丢了|被盗|出车祸|面试|答辩|考试|生日|周年|纪念日|答应|说好了|别忘|约定|忌口|过敏|讨厌吃|喜欢吃)/;
const PURE_CHATTER_RE = /^(?:早|早安|晚安|嗯|嗯嗯|哦|哦哦|好|好的|行|收到|谢谢|谢啦|哈哈+|呵呵+|笑死|ok|okay|拜拜|溜了|睡了|在吗|干嘛|贴贴|抱抱|摸摸|\[(?:图片|语音|表情|视频)[^\]]*\]|[~.!?。！？\s\p{Extended_Pictographic}]+)+$/u;

export function isImportantShortTurn(text) {
  return IMPORTANT_SHORT_EVENT_RE.test(String(text || '').trim());
}

export function evaluateSummaryWorthiness(turns = []) {
  const userLines = (turns || [])
    .filter((t) => t && t.role === 'user')
    .map((t) => String(t.content || '').trim())
    .filter(Boolean);
  if (!userLines.length) return { decision: 'skip_chatter', reason: 'no_user_lines' };
  for (const line of userLines) {
    if (IMPORTANT_SHORT_EVENT_RE.test(line)) {
      return { decision: 'worthy', reason: 'important_event_anchor' };
    }
    if (/\d{1,2}月\d{1,2}[日号]|\d{4}[-/.]\d{1,2}/.test(line)) {
      return { decision: 'worthy', reason: 'date_anchor' };
    }
  }
  const nonChatter = userLines.filter((l) => !PURE_CHATTER_RE.test(l) && l.length >= 6);
  if (!nonChatter.length) {
    return { decision: 'skip_chatter', reason: 'pure_chatter_batch' };
  }
  const totalMeaningfulChars = nonChatter.reduce((acc, s) => acc + s.length, 0);
  if (totalMeaningfulChars < 14 && nonChatter.length <= 1) {
    return { decision: 'skip_chatter', reason: 'too_short_low_info' };
  }
  return { decision: 'worthy', reason: 'substantive_turns' };
}

/**
 * 6. M49：识别一次性工具故障声明，严禁固化为长期能力缺陷幻觉
 */
const TRANSIENT_TOOL_FAILURE_RE = /(?:(?:画图|生图|搜索|查天气|语音|TTS|贴吧|B站|识图|手机|工具|接口|API|模型|网络).{0,12}(?:挂了|失败|报错|超时|不可用|用不了|连不上|401|402|429|500|502|503|504|error|timeout)|(?:暂时|今天|刚才)?(?:无法|不能)(?:画图|生图|看图|发语音|上网|联网|搜索|操控手机))/i;

export function isTransientToolFailureClaim(text) {
  return TRANSIENT_TOOL_FAILURE_RE.test(String(text || '').trim());
}

/**
 * 7. M6：总结提供方瞬态全局熔断器（5 次 5xx/429/超时 → 5m→15m→30m，402 立冷 1h）
 */
export function createSummaryCircuitBreaker({ now = () => Date.now(), threshold = 5 } = {}) {
  let consecutive = 0;
  let openUntil = 0;
  let backoffStep = 0;
  let lastReason = '';

  return {
    isOpen(at = now()) {
      return Number(at) < openUntil;
    },
    status(at = now()) {
      const open = this.isOpen(at);
      return { open, remainingMs: open ? Math.max(0, openUntil - Number(at)) : 0, consecutive, lastReason };
    },
    recordSuccess() {
      consecutive = 0;
      backoffStep = 0;
      openUntil = 0;
      lastReason = '';
    },
    recordError(errOrMsg, at = now()) {
      const msg = String(errOrMsg?.message || errOrMsg || '');
      const t = Number(at);
      if (/(?:401|402|403|invalid_api_key|unauthorized|insufficient_quota|balance|余额不足)/i.test(msg)) {
        openUntil = Math.max(openUntil, t + 3600000);
        lastReason = /401|403|invalid_api_key|unauthorized/i.test(msg) ? 'auth_error' : 'quota_exhausted_402';
        return { open: true, tripped: true, cooldownMs: 3600000 };
      }
      if (/(?:429|500|502|503|504|timeout|timed?\s*out|ECONN|fetch failed|network)/i.test(msg)) {
        consecutive += 1;
        lastReason = msg.slice(0, 100);
        if (consecutive >= threshold) {
          const steps = [5 * 60000, 15 * 60000, 30 * 60000];
          const cooldownMs = steps[Math.min(backoffStep, steps.length - 1)];
          backoffStep += 1;
          consecutive = 0;
          openUntil = Math.max(openUntil, t + cooldownMs);
          return { open: true, tripped: true, cooldownMs };
        }
      }
      return { open: this.isOpen(t), tripped: false, cooldownMs: 0 };
    },
  };
}

/**
 * 8. M33：核心记忆 KV-Cache 前缀冻结缓存（活跃会话内 30 分钟字节级恒定）
 */
export function createFrozenCoreCache({ ttlMs = 30 * 60000, now = () => Date.now() } = {}) {
  const map = new Map(); // key -> { text, frozenAt }

  return {
    getOrFreeze(key, builder) {
      const k = String(key || 'default');
      const t = now();
      const hit = map.get(k);
      if (hit && (t - hit.frozenAt) < ttlMs) {
        return { text: hit.text, hit: true };
      }
      const text = String(typeof builder === 'function' ? builder() : '');
      map.set(k, { text, frozenAt: t });
      if (map.size > 128) map.delete(map.keys().next().value);
      return { text, hit: false };
    },
    invalidate(key = null) {
      if (key === null) map.clear();
      else map.delete(String(key));
    },
  };
}

/**
 * 9. S14 + M34：五档清晰度物理截断渲染 & 四档可提及策略
 * - vivid / clear：完整呈现
 * - fuzzy (0.26~0.44)：物理截断前 42 字 + …，模拟“隐约记得个大概”
 * - trace (0.12~0.25)：物理截断前 12 字 + …，模拟“只剩一点模糊影儿”
 */
export function renderMemoryByClarity(content, strength = 1, { isLocked = false } = {}) {
  const clean = redactSensitiveText(String(content || '').trim());
  if (!clean) return { tier: 'archived', text: '' };
  const s = Number(strength ?? 1);
  if (isLocked || s >= 0.45) {
    return { tier: s >= 0.72 || isLocked ? 'vivid' : 'clear', text: clean };
  }
  if (s >= 0.26) {
    const cut = clean.length > 42 ? `${clean.slice(0, 42)}…` : clean;
    return { tier: 'fuzzy', text: cut };
  }
  const cut = clean.length > 12 ? `${clean.slice(0, 12)}…` : clean;
  return { tier: 'trace', text: cut };
}

/** 规范化去重键（S21：剥标点、全半角空白与大小写） */
export function normalizedDedupKey(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '')
    .trim();
}
