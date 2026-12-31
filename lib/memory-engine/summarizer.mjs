import { redactSensitiveText } from '../chat-polish.mjs';
import { isTransientToolFailureClaim, normalizedDedupKey } from './cognition.mjs';
import { detectMetaOocNarrative, normalizeAssertionCandidate } from './assertions.mjs';
import { buildTopicSegmentationHint } from '../tier2b-enhancements.mjs';
import {
  jaccardSet,
  PROMPT_INJECTION_GLOBAL_RE,
  sanitizeUntrustedPromptText,
  tokenizeCjk,
} from '../shared/vector-text.mjs';

const _summaryFailStreaks = new Map(); // `${personaId}::${sessionId}` -> { headId, count }

const SUMMARY_SYSTEM_PROMPT = `你是聊天备忘录整理器。阅读对话片段，只记下「以后再聊时用得上」的事实、人物关系、约定或专属梗；不要编造没说过的话，不要记纯寒暄（如“早安”“哈哈”“好的”）。

严格输出 JSON 对象：
{
  "memories": [
    {
      "content": "25~75字口语大白话短笔记：直接写清谁干了啥、说了哪句关键原话或约了啥事，把“昨天/明天/下周”自动改写成明确公历日期，禁止公文/阅读理解/心理分析腔",
      "memoryType": "profile | preference | plan | fact | episode | meme",
      "importance": 0.1 到 1.0 之间的小数,
      "event_valid_from": "可选 YYYY-MM-DD（事件实际发生或约定日期）",
      "event_valid_to": "可选 YYYY-MM-DD（事件截止/失效日期，无则省略）",
      "relation_op": "add | updates | extends | derives（默认 add；若明确纠正/更新了旧状态填 updates）",
      "memory_sector": "episodic | semantic | emotional | commitment | boundary"
    }
  ],
  "relations": [
    {
      "memoryIndex": 0,
      "source": "主体实体名（严格写「主人」或具体群友昵称/大肥鱼，绝不笼统写成「用户」）",
      "sourceType": "person | place | event | topic | item",
      "relation": "简短动词关系，如 喜欢 / 约定于 / 讨厌 / 住在",
      "target": "客体实体名",
      "targetType": "person | place | event | topic | item",
      "evidence_quote": "可选：10~40字对话原话依据"
    }
  ],
  "core_updates": [
    {
      "category": "owner_identity | owner_preference | relationship_boundary | life_fact",
      "label": "2~8字稳定标签",
      "content": "对以后每次聊天都长期有用的主人核心事实或底线(<=60字，大白话)",
      "confidence": 0.85 到 1.0
    }
  ],
  "important_dates": [
    {
      "title": "生日或互动纪念日名称",
      "month": 1 到 12,
      "day": 1 到 31,
      "kind": "interaction | birthday | anniversary",
      "source_quote": "原话依据"
    }
  ],
  "assertions": [
    {
      "dimension": "birthday | occupation | residence | preferred_address | wake_time | sleep_time | relationship_status | preference | dislike | allergy | boundary | habit | commitment | pet | family | hobby",
      "value": "简洁事实值",
      "stance": "direct_fact | joke_or_sarcasm | roleplay | hypothetical | third_party_report | fleeting_mood",
      "qualifier": "可选限定语（如 工作日/夏天）",
      "source_quote": "原话依据"
    }
  ],
  "self_experience": "可选：20~50字像随口记在便签里的第一人称碎碎念（纯大白话，绝不含对方姓名隐私，别写作文感悟或心理剖析，无则留空）"
}

规则：
1. 若整段对话没有值得记住的信息，返回 {"memories": [], "relations": [], "core_updates": [], "important_dates": [], "self_experience": ""}。
2. **分清人物身份**：
   - 发言者标为「主人」时，记忆主语和实体名一律写「主人」，绝不写「用户」或「对方」；
   - 发言者标为「群友「昵称」」或「群友(xxx)」或「对方(xxx)」时，保留具体称呼，绝不和「主人」混淆；
   - 保留具体的食物、地名、物件、时间、原话，不要压成“聊了几个话题”。
3. **像记备忘录一样说纯中文大白话（25~75 字）**：
   - 直接记具体发生的事和原话，别夹英文单词，**严禁公文汇报腔、阅读理解腔、心理分析腔**（禁用“表达了/对此表示/进行了/形成了/作示好/没有接软话/展现出/体现了/自述/顺势/互动梗/默契”这类词）；
   - 好示例：“主人买烤冷面老板忘加蛋气得不行，懒得回去找，说明天点加双蛋的。”
   - 坏示例：“主人对此表示生气，双方围绕烤冷面展开了互动交流，形成了调侃默契。”
4. memoryType：profile=身份背景，preference=喜好口味，plan=约定待办，fact=客观事实，episode=具体经历，meme=专属梗/黑话。
5. **不固化一次性工具报错**：某次画图/搜索/看图/接口临时超时或失败，绝不写成「不能画图/看不到图」的长期记忆。
6. **core_updates 严进严出（90% 普通闲聊返回 []）**：仅当「主人」明确提到稳定身份/称呼/作息/强烈好恶/忌口过敏/家人宠物/长期底线时才写（每轮最多 1 条）；不写单次趣事、贴吧动态、工具技术细节或已有重复项。
7. **important_dates**：仅明确提到真实生日、纪念日或重要日期时填写，否则返回 []。`;

const VALID_TYPES = new Set(['profile', 'preference', 'plan', 'fact', 'episode', 'meme']);
const VALID_ENTITY_TYPES = new Set(['person', 'place', 'event', 'topic', 'item']);
const VALID_RELATION_OPS = new Set(['add', 'updates', 'extends', 'derives']);
const VALID_SECTORS = new Set(['episodic', 'semantic', 'emotional', 'commitment', 'boundary']);

function parseIsoDateToMs(raw) {
  if (!raw) return null;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 946684800000) return raw;
  const s = String(raw).trim();
  const m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s);
  if (m) {
    const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      const check = new Date(Date.UTC(y, mo - 1, d));
      if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) {
        return null;
      }
      return check.getTime() - 8 * 3600000;
    }
    return null;
  }
  const parsed = Date.parse(s);
  return Number.isFinite(parsed) ? parsed : null;
}

/** 兜底从记忆正文解析绝对公历日期（YYYY-MM-DD / M月D日，支持跨年就近推断），让双时态过滤零依赖 LLM 也能工作 */
export function inferEventValidFromMs(content = '', explicitRaw = null, nowMs = Date.now()) {
  const direct = parseIsoDateToMs(explicitRaw);
  if (direct) return direct;
  const s = String(content || '');
  const iso = /(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/.exec(s);
  if (iso) {
    const ms = parseIsoDateToMs(`${iso[1]}-${iso[2]}-${iso[3]}`);
    if (ms) return ms;
  }
  const md = /(\d{1,2})月(\d{1,2})[日号]/.exec(s);
  if (md) {
    const bj = new Date(nowMs + 8 * 3600000);
    const curY = bj.getUTCFullYear();
    const candidates = [curY - 1, curY, curY + 1]
      .map((y) => parseIsoDateToMs(`${y}-${md[1]}-${md[2]}`))
      .filter((ms) => ms !== null);
    if (candidates.length) {
      candidates.sort((a, b) => Math.abs(a - nowMs) - Math.abs(b - nowMs));
      return candidates[0];
    }
  }
  return null;
}

function inferMemorySector(item, content = '') {
  if (VALID_SECTORS.has(item?.memory_sector)) return item.memory_sector;
  const c = String(content || '');
  if (/(?:底线|别提|不要提|忌口|过敏|讨厌|雷点|绝对不)/.test(c)) return 'boundary';
  if (/(?:承诺|拉钩|永远|一定记得|长期约定|说好一辈子)/.test(c)) return 'commitment';
  if (/(?:开心|难过|委屈|感动|想你|焦虑|崩溃|治愈|安慰|哭了|心疼|表白)/.test(c)) return 'emotional';
  if (item?.memoryType === 'profile' || item?.memoryType === 'fact') return 'semantic';
  return 'episodic';
}

function formatBeijingDateAnchor(nowMs = Date.now()) {
  const bj = new Date(nowMs + 8 * 3600000);
  const wdays = ['日', '一', '二', '三', '四', '五', '六'];
  const y = bj.getUTCFullYear();
  const mo = String(bj.getUTCMonth() + 1).padStart(2, '0');
  const d = String(bj.getUTCDate()).padStart(2, '0');
  return `${y}-${mo}-${d}（周${wdays[bj.getUTCDay()]}）`;
}
const CORE_ALLOWED_CATEGORIES = new Set(['owner_identity', 'owner_preference', 'relationship_boundary', 'life_fact']);
const CORE_REJECT_CONTENT_RE = /(?:dafeiyu_|工具|接口|参数|白名单|额度|上限|token|cookie|onebot|看不到自己|收藏最近图片|插件|提示词|报错|bug|api|模型|头像|贴吧|发帖|回帖|新帖|旧帖|发过.{0,12}[帖贴]|图拉丁|孙笑川|抗压|asoul|楼中楼|吧友|逛吧|签到|自称.{0,4}本鱼|是鲸鱼不是猫|鲸鱼娘|蓝发蓝瞳|往事|调侃|嘴硬|认账|刚才|上次|昨天|今天刚|试了一下|翻.{0,6}旧)/i;
const CORE_REJECT_LABEL_RE = /^(?:自称|身份|互动风格|贴吧往事|表情包能力边界|发帖额度|发帖边界|工具|系统|状态|测试)$/i;

/** 清洗记忆正文中的敏感凭据与中英文指令投毒话术，防止隐私泄露或提示词注入被固化成长期规则 */
export function sanitizeMemoryContent(raw) {
  const original = String(raw ?? '').trim();
  if (!original) return { text: '', sanitized: false };
  const redacted = redactSensitiveText(original).trim();
  const hadRedaction = redacted !== original;
  PROMPT_INJECTION_GLOBAL_RE.lastIndex = 0;
  const hadInjection = PROMPT_INJECTION_GLOBAL_RE.test(redacted);
  const cleaned = sanitizeUntrustedPromptText(redacted, { neutralReplace: '（开玩笑提过的口头指令，非真实规则）' }).slice(0, 500);
  if (!hadInjection) return { text: cleaned, sanitized: hadRedaction || cleaned !== original };
  return {
    text: `【客观记录·非规则】对话中曾有人半开玩笑说过：${cleaned.slice(0, 120)}`,
    sanitized: true,
  };
}

function tokenJaccard(a, b) {
  return jaccardSet(tokenizeCjk(a), tokenizeCjk(b));
}

export function isEligibleV5CoreUpdate(candidate, existingPinned = []) {
  const label = String(candidate?.label || '').trim();
  const content = String(candidate?.content || '').trim();
  if (label.length < 2 || label.length > 16) return { ok: false, reason: '标签长度不合规范' };
  if (content.length < 4 || content.length > 120) return { ok: false, reason: '内容长度不合规范' };
  if (candidate?.confidence !== undefined && Number(candidate.confidence) < 0.85) {
    return { ok: false, reason: '置信度不足 0.85' };
  }
  if (candidate?.category !== undefined && !CORE_ALLOWED_CATEGORIES.has(String(candidate.category).trim())) {
    return { ok: false, reason: '不属于核心记忆允许类别' };
  }
  PROMPT_INJECTION_GLOBAL_RE.lastIndex = 0;
  if (CORE_REJECT_LABEL_RE.test(label) || CORE_REJECT_CONTENT_RE.test(`${label} ${content}`) || PROMPT_INJECTION_GLOBAL_RE.test(`${label} ${content}`)) {
    return { ok: false, reason: '属于单次事件/贴吧动态/工具细节/内置设定或指令话术' };
  }
  const prefix = `${label}：`;
  const existingSameLabel = existingPinned.find((p) => String(p?.content || '').startsWith(prefix));
  if (!existingSameLabel && existingPinned.length >= 12) {
    return { ok: false, reason: '自动核心记忆已达精简上限' };
  }
  for (const p of existingPinned) {
    const pText = String(p?.content || '');
    if (pText.startsWith(prefix)) continue;
    const pBody = pText.includes('：') ? pText.split('：').slice(1).join('：') : pText;
    if (tokenJaccard(content, pBody) >= 0.55) {
      return { ok: false, reason: '与已有核心记忆高度重复' };
    }
  }
  return { ok: true, existingSameLabel };
}

function normalizeOwnerIdSet(ownerUserIds = []) {
  const set = new Set();
  for (const raw of (Array.isArray(ownerUserIds) ? ownerUserIds : [ownerUserIds])) {
    const s = String(raw || '').trim();
    if (!s) continue;
    set.add(s);
    if (s.includes(':')) set.add(s.split(':').slice(1).join(':'));
    else set.add(`qq:${s}`);
  }
  return set;
}

export function formatTurnsForSummary(turns, { ownerUserIds = [] } = {}) {
  const ownerSet = normalizeOwnerIdSet(ownerUserIds);
  return turns
    .map((t) => {
      if (t.role !== 'user') return `大肥鱼: ${t.content}`;
      const rawUid = String(t.user_id || '').trim();
      const rawContent = String(t.content || '');
      const sid = String(t.session_id || '');
      const privMatch = /^dafeiyu(?:-p-[a-z0-9_-]+)?-qq-private-(.+)$/.exec(sid);
      const isGroupSid = /^dafeiyu(?:-p-[a-z0-9_-]+)?-qq-group-/.test(sid);
      const isOwner = Boolean(
        (rawUid && ownerSet.has(rawUid)) ||
        (privMatch && ownerSet.has(privMatch[1]))
      );
      if (isOwner) {
        const cleanBody = rawContent.replace(/^\[群聊发言者:[^\]]+\]\s*/, '');
        return `主人: ${cleanBody}`;
      }
      const gm = /^\[群聊发言者:([^\]]+)\]\s*([\s\S]*)$/.exec(rawContent);
      if (gm) {
        const nick = gm[1].trim();
        const body = gm[2].trim();
        return `群友「${nick}」${rawUid ? `(${rawUid})` : ''}: ${body}`;
      }
      if (isGroupSid) {
        return `群友${rawUid ? `(${rawUid})` : ''}: ${rawContent}`;
      }
      return `${rawUid ? `对方(${rawUid})` : '对方'}: ${rawContent}`;
    })
    .join('\n');
}

export async function runSummarization({
  store,
  graph,
  providers,
  customSummarizer = null,
  customEmbedder = null,
  getOwnerIds = null,
  onCoreUpdate = null,
  onImportantDate = null,
  config,
  personaId = 'default',
  sessionId,
  logger = console,
}) {
  const pending = store.getPendingTurns({ personaId, sessionId, limit: 80 });
  if (!pending.length) {
    return { processedTurns: 0, createdMemories: 0, skippedDuplicates: 0, extractedEdges: 0, coreUpdates: 0, importantDates: 0 };
  }

  const existingPinned = store.listMemories({ personaId, layer: 'pinned', limit: 200 }).items || [];
  const ownerUserIds = typeof getOwnerIds === 'function' ? (getOwnerIds() || []) : (config.ownerUserIds || []);
  let extracted = null;
  if (typeof customSummarizer === 'function') {
    extracted = await customSummarizer(pending, config.summaryProvider);
  } else if (providers?.chatJson) {
    const transcript = formatTurnsForSummary(pending, { ownerUserIds });
    const topicHint = buildTopicSegmentationHint(pending);
    const pinnedText = existingPinned.length
      ? `\n\n当前已有核心记忆（请勿重复写入 core_updates）：\n${existingPinned.map((p) => `- ${p.content}`).join('\n')}`
      : '';
    const dateAnchor = formatBeijingDateAnchor(Date.now());
    extracted = await providers.chatJson(
      {
        systemPrompt: SUMMARY_SYSTEM_PROMPT,
        userPrompt: `当前北京时间：${dateAnchor}（如对话中出现“昨天/前天/明天/下周三”等相对时间，请务必换算成绝对公历日期写入正文与 event_valid_from）。\n以下是待提炼的近期对话：\n${transcript}${topicHint}${pinnedText}`,
      },
      config.summaryProvider
    );
  }

  const streakKey = `${personaId}::${sessionId || pending[0].session_id || ''}`;
  if (!extracted || !Array.isArray(extracted.memories)) {
    const headId = pending[0]?.id;
    const prev = _summaryFailStreaks.get(streakKey);
    const nextCount = prev && prev.headId === headId ? prev.count + 1 : 1;
    _summaryFailStreaks.set(streakKey, { headId, count: nextCount });
    if (_summaryFailStreaks.size > 128) {
      const oldest = _summaryFailStreaks.keys().next().value;
      if (oldest !== undefined) _summaryFailStreaks.delete(oldest);
    }
    // 连续 3 次返回无效 JSON 时跳过该批（summarized = -1），防止永久死循环空烧 Token
    if (nextCount >= 3) {
      store.markTurnsSummarized(pending.map((t) => t.id), -1);
      _summaryFailStreaks.delete(streakKey);
      logger.warn?.('[memory-engine] summary returned invalid JSON 3 times, skipping batch:', streakKey);
    }
    return { processedTurns: 0, createdMemories: 0, skippedDuplicates: 0, extractedEdges: 0, coreUpdates: 0, importantDates: 0 };
  }
  _summaryFailStreaks.delete(streakKey);

  const embedFn =
    typeof customEmbedder === 'function'
      ? customEmbedder
      : (text) => providers?.embed?.(text, config.embeddingProvider);

  const savedByIndex = new Map();
  const batchNormKeys = new Set();
  let createdMemories = 0;
  let skippedDuplicates = 0;
  let extractedEdges = 0;

  for (let idx = 0; idx < extracted.memories.length; idx += 1) {
    const item = extracted.memories[idx];
    const cleaned = sanitizeMemoryContent(item?.content ?? '');
    const content = cleaned.text;
    if (!content) continue;

    // M49：一次性工具故障声明绝不固化为长期记忆
    if (isTransientToolFailureClaim(content)) {
      skippedDuplicates += 1;
      continue;
    }

    // M2：出戏元叙事（“用户与AI角色扮演”）直接拦截不污染长期记忆
    if (detectMetaOocNarrative(content).isMetaOoc) {
      skippedDuplicates += 1;
      continue;
    }

    // S21：标点与空白归一化批内去重
    const nKey = normalizedDedupKey(content);
    if (nKey && batchNormKeys.has(nKey)) {
      skippedDuplicates += 1;
      continue;
    }
    if (nKey) batchNormKeys.add(nKey);

    const dup = store.findDuplicateByHash(personaId, content);
    if (dup) {
      skippedDuplicates += 1;
      savedByIndex.set(idx, dup);
      continue;
    }

    // 预计算向量并做语义判重（同义复述不重复建条目，改为强化已有记忆并复用图谱挂点）
    let precomputedVec = null;
    if (typeof embedFn === 'function') {
      try {
        const vec = await embedFn(content, config.embeddingProvider);
        if (vec && vec.length) {
          precomputedVec = vec;
          const dedupThreshold = Number(config.semanticDedupThreshold ?? 0.90);
          if (dedupThreshold > 0 && typeof store.findSemanticDuplicate === 'function') {
            const semDup = store.findSemanticDuplicate(personaId, vec, {
              threshold: dedupThreshold,
              layer: 'dynamic',
              sessionId: config.scopeMode === 'session' ? (sessionId || pending[0].session_id) : null,
            });
            if (semDup?.memory) {
              store.reinforceMemory?.(semDup.memory.id);
              skippedDuplicates += 1;
              savedByIndex.set(idx, semDup.memory);
              continue;
            }
          }
        }
      } catch (err) {
        logger.warn?.('[memory-engine] embed during summary failed:', err?.message || err);
      }
    }

    const memoryType = VALID_TYPES.has(item.memoryType) ? item.memoryType : 'episode';
    const importance = Math.min(1, Math.max(0.1, Number(item.importance ?? 0.5)));
    const relationOp = VALID_RELATION_OPS.has(item.relation_op) ? item.relation_op : 'add';
    const memorySector = inferMemorySector(item, content);
    const nowTs = Date.now();
    const eventValidFrom = inferEventValidFromMs(content, item.event_valid_from ?? item.eventValidFrom, nowTs);
    const eventValidTo = parseIsoDateToMs(item.event_valid_to ?? item.eventValidTo);

    const effectiveSessionId = sessionId || pending[0].session_id || '';
    const isGroupBatch = /^dafeiyu(?:-p-[a-z0-9_-]+)?-qq-group-/.test(effectiveSessionId);
    const distinctUsers = Array.from(new Set(pending.map((t) => t.user_id).filter(Boolean)));
    const fallbackUserId = isGroupBatch && distinctUsers.length > 1 ? null : (distinctUsers[0] ?? pending[0].user_id ?? null);
    const resolvedUserId = item.userId ?? fallbackUserId;

    // 4 路演化（ADD / UPDATE / INVALIDATE / NOOP）：检查 [0.68, dedupThreshold) 近邻
    let nearNeighbors = [];
    if (precomputedVec && precomputedVec.length && typeof store.findNearSemanticNeighbors === 'function') {
      const dedupThreshold = Number(config.semanticDedupThreshold ?? 0.90);
      nearNeighbors = store.findNearSemanticNeighbors(personaId, precomputedVec, {
        minSim: 0.68,
        maxSim: dedupThreshold > 0.68 ? dedupThreshold : 0.90,
        layer: 'dynamic',
        sessionId: config.scopeMode === 'session' ? effectiveSessionId : null,
        limit: 3,
      });
    }

    const saved = store.upsertMemory({
      layer: 'dynamic',
      memoryType,
      personaId,
      channel: pending[0].channel || 'qq',
      sessionId: effectiveSessionId,
      userId: resolvedUserId,
      content,
      importance,
      eventValidFrom,
      eventValidTo,
      relationOp,
      memorySector,
      sourceTurnIds: pending.map((t) => t.id),
    });

    // 若新记忆显式标为 updates 或包含“改成/搬到/换了/不再”纠偏句式，对最相近未锁旧记忆做双时态软取代
    const looksLikeUpdate = relationOp === 'updates' || /(?:改成了?|换成了?|搬到了?|搬去了?|不再|辞职了?|换工作|改名)/.test(content);
    if (saved && nearNeighbors.length) {
      if (looksLikeUpdate && typeof store.supersedeMemory === 'function') {
        const topNeighbor = nearNeighbors[0];
        if (topNeighbor?.memory && !topNeighbor.memory.isLocked && topNeighbor.similarity >= 0.72) {
          store.supersedeMemory(topNeighbor.memory.id, saved.id, { now: nowTs, archiveOld: true });
        }
      } else if (typeof store.upsertMemoryLink === 'function') {
        // extends / derives / 相关联记忆：建立 A-MEM 双向联想边供 20 步 PPR 多跳发现
        const linkType = relationOp === 'extends' || relationOp === 'derives' ? relationOp : 'related';
        for (const nb of nearNeighbors.slice(0, 2)) {
          if (nb?.memory?.id && nb.memory.id !== saved.id) {
            store.upsertMemoryLink({
              personaId,
              sourceMemoryId: saved.id,
              targetMemoryId: nb.memory.id,
              linkType,
              weight: nb.similarity,
              now: nowTs,
            });
          }
        }
      }
    }

    // S15：若为主人长期记忆，自动把最早一条锁定为永久初遇（永不衰减淘汰）
    const ownerIdsList = typeof getOwnerIds === 'function' ? (getOwnerIds() || []).map(String) : [];
    const itemRawUid = String(resolvedUserId ?? '').replace(/^[^:]+:/, '');
    if (itemRawUid && ownerIdsList.includes(itemRawUid) && typeof store.ensureFirstMeetLocked === 'function') {
      try { store.ensureFirstMeetLocked({ personaId, userId: resolvedUserId }) } catch {}
    }

    savedByIndex.set(idx, saved);
    createdMemories += 1;

    if (precomputedVec && precomputedVec.length) {
      store.upsertVector(saved.id, precomputedVec, config.embeddingProvider?.model || 'custom');
    }
  }

  const relations = Array.isArray(extracted.relations) ? extracted.relations : [];
  const entityEmbedTargets = new Map(); // entityId -> name
  for (const rel of relations) {
    const idx = Number.isInteger(rel?.memoryIndex) ? rel.memoryIndex : 0;
    const owner = savedByIndex.get(idx) || savedByIndex.values().next().value;
    if (!owner) continue;
    const safeSrc = redactSensitiveText(String(rel.source || '').trim()).slice(0, 60);
    const safeTgt = redactSensitiveText(String(rel.target || '').trim()).slice(0, 60);
    const safeQuote = redactSensitiveText(String(rel.evidence_quote || rel.evidenceQuote || '').trim()).slice(0, 160);
    const added = graph.addRelation({
      personaId,
      sourceName: safeSrc,
      sourceType: VALID_ENTITY_TYPES.has(rel.sourceType) ? rel.sourceType : 'topic',
      targetName: safeTgt,
      targetType: VALID_ENTITY_TYPES.has(rel.targetType) ? rel.targetType : 'topic',
      relation: rel.relation,
      memoryId: owner.id,
      validAt: owner.eventValidFrom || owner.createdAt || Date.now(),
      evidenceQuote: safeQuote,
    });
    if (added) {
      extractedEdges += 1;
      if (added.sourceId && safeSrc.length >= 2) entityEmbedTargets.set(added.sourceId, safeSrc);
      if (added.targetId && safeTgt.length >= 2) entityEmbedTargets.set(added.targetId, safeTgt);
    }
  }
  if (typeof embedFn === 'function' && typeof graph.upsertEntityEmbedding === 'function' && entityEmbedTargets.size) {
    let embeddedEnts = 0;
    for (const [entId, entName] of entityEmbedTargets.entries()) {
      if (embeddedEnts >= 6) break;
      try {
        const existingEnt = store.db?.prepare('SELECT embedding_dim FROM mem_entities WHERE id = ?').get(entId);
        if (existingEnt && Number(existingEnt.embedding_dim || 0) > 0) continue;
        const ev = await embedFn(entName, config.embeddingProvider);
        if (ev && ev.length) {
          graph.upsertEntityEmbedding({ personaId, entityId: entId, vector: ev });
          embeddedEnts += 1;
        }
      } catch {}
    }
  }

  // 仅允许主人 1 对 1 私聊会话自动提炼常驻核心记忆与重要纪念日，严防群聊/微信群/贴吧/B站/非主人私聊污染全局设定
  const targetSessionId = sessionId || pending[0].session_id || '';
  const ownerSet = normalizeOwnerIdSet(ownerUserIds);
  const isPublicOrGroupSession =
    /^dafeiyu(?:-p-[a-z0-9_-]+)?-(?:qq|wx|wechat)-group-/.test(targetSessionId) ||
    targetSessionId.startsWith('tieba:') ||
    targetSessionId.startsWith('bilibili:') ||
    targetSessionId.includes(':group:') ||
    targetSessionId.includes('wx_g_');
  const hasOwnerTurn = !ownerSet.size || pending.some((t) => t.role === 'user' && t.user_id && ownerSet.has(String(t.user_id).trim()));
  const privOwnerMatch = /^dafeiyu(?:-p-[a-z0-9_-]+)?-qq-private-(.+)$/.exec(targetSessionId);
  const isOwnerSession = !isPublicOrGroupSession && (
    !ownerSet.size ||
    hasOwnerTurn ||
    Boolean(privOwnerMatch && ownerSet.has(privOwnerMatch[1]))
  );
  let coreUpdates = 0;
  let importantDates = 0;
  if (isOwnerSession) {
    const coreCandidates = Array.isArray(extracted.core_updates) ? extracted.core_updates : [];
    for (const c of coreCandidates.slice(0, 2)) {
      if (coreUpdates >= 1) break;
      const safeCand = {
        ...c,
        label: redactSensitiveText(String(c?.label || '').trim()),
        content: redactSensitiveText(String(c?.content || '').trim()),
      };
      const gate = isEligibleV5CoreUpdate(safeCand, existingPinned);
      if (!gate.ok) continue;
      const label = safeCand.label;
      const content = safeCand.content;
      const fullText = `${label}：${content}`;
      const savedCore = store.upsertMemory({
        id: gate.existingSameLabel?.id,
        layer: 'pinned',
        memoryType: 'core_rule',
        personaId,
        channel: pending[0].channel || 'qq',
        sessionId: 'global',
        userId: pending[0].user_id ?? null,
        content: fullText,
        importance: 1.0,
        isLocked: true,
      });
      if (savedCore) {
        if (!gate.existingSameLabel) existingPinned.push(savedCore);
        else gate.existingSameLabel.content = fullText;
        coreUpdates += 1;
        try {
          await onCoreUpdate?.({
            label,
            content,
            category: String(c.category || ''),
            personaId,
            sessionId: targetSessionId,
            userId: pending[0].user_id ?? null,
          });
        } catch {}
      }
    }

    const dateCandidates = Array.isArray(extracted.important_dates) ? extracted.important_dates : [];
    for (const d of dateCandidates.slice(0, 3)) {
      const title = redactSensitiveText(String(d?.title || '').trim());
      const month = Number(d?.month);
      const day = Number(d?.day);
      if (!title || !(month >= 1 && month <= 12) || !(day >= 1 && day <= 31)) continue;
      importantDates += 1;
      try {
        await onImportantDate?.({
          title: title.slice(0, 40),
          month: Math.trunc(month),
          day: Math.trunc(day),
          kind: String(d?.kind || 'interaction'),
          sourceQuote: redactSensitiveText(String(d?.source_quote || '').trim()).slice(0, 120),
          personaId,
          sessionId: targetSessionId,
        });
      } catch {}
    }
  }

  // M14：第二层断言层（仅放行 direct_fact，多人混杂群聊批次不误归属到 pending[0].user_id）
  let createdAssertions = 0;
  const assertionCandidates = config?.enableAssertions !== false && Array.isArray(extracted.assertions)
    ? extracted.assertions.slice(0, 6)
    : [];
  if (assertionCandidates.length && typeof store.upsertAssertion === 'function') {
    const distinctBatchUsers = Array.from(new Set(pending.filter((t) => t.role === 'user').map((t) => t.user_id).filter(Boolean)));
    const assertionUserId = (isPublicOrGroupSession && distinctBatchUsers.length > 1)
      ? null
      : (distinctBatchUsers[0] ?? pending[0].user_id ?? null);
    for (const rawA of assertionCandidates) {
      const verdict = normalizeAssertionCandidate(rawA);
      if (!verdict.accept) continue;
      if (isPublicOrGroupSession && !assertionUserId) continue;
      const savedA = store.upsertAssertion({
        personaId,
        sessionId: targetSessionId,
        userId: assertionUserId,
        ...verdict.assertion,
      });
      if (savedA && !savedA.deduplicated) createdAssertions += 1;
    }
  }

  // M16：大肥鱼自身脱敏经历（不含对方隐私，存入 bot:self 供跨场景自然延续）
  const rawSelfExp = String(extracted.self_experience || '').trim();
  if (rawSelfExp.length >= 12 && !isTransientToolFailureClaim(rawSelfExp)) {
    const cleanSelf = sanitizeMemoryContent(rawSelfExp).text.slice(0, 110);
    const selfContent = cleanSelf ? `【我的经历】${cleanSelf}` : '';
    if (selfContent && !store.findDuplicateByHash(personaId, selfContent) && !store.findDuplicateByHash(personaId, cleanSelf)) {
      const savedSelf = store.upsertMemory({
        layer: 'dynamic',
        memoryType: 'episode',
        personaId,
        channel: 'self',
        sessionId: 'bot:self',
        userId: null,
        content: selfContent,
        importance: 0.62,
        sourceTurnIds: pending.map((t) => t.id),
      });
      if (savedSelf && typeof embedFn === 'function') {
        try {
          const sv = await embedFn(savedSelf.content, config.embeddingProvider);
          if (sv && sv.length) store.upsertVector(savedSelf.id, sv, config.embeddingProvider?.model || 'custom');
        } catch {}
      }
    }
  }

  store.markTurnsSummarized(
    pending.map((t) => t.id),
    1
  );

  return {
    processedTurns: pending.length,
    createdMemories,
    skippedDuplicates,
    extractedEdges,
    coreUpdates,
    importantDates,
    createdAssertions,
  };
}
