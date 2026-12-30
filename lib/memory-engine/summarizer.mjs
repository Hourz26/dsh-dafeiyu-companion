import { redactSensitiveText } from '../chat-polish.mjs';
import { isTransientToolFailureClaim, normalizedDedupKey } from './cognition.mjs';
import { detectMetaOocNarrative, normalizeAssertionCandidate } from './assertions.mjs';
import { buildTopicSegmentationHint } from '../tier2b-enhancements.mjs';

const SUMMARY_SYSTEM_PROMPT = `你是聊天备忘录整理器。阅读对话片段，只记下「以后再聊时用得上」的事实、人物关系、约定或专属梗；不要编造没说过的话，不要记纯寒暄（如“早安”“哈哈”“好的”）。

严格输出 JSON 对象：
{
  "memories": [
    {
      "content": "25~75字口语大白话短笔记：直接写清谁干了啥、说了哪句关键原话或约了啥事，禁止公文/阅读理解/心理分析腔",
      "memoryType": "profile | preference | plan | fact | episode | meme",
      "importance": 0.1 到 1.0 之间的小数
    }
  ],
  "relations": [
    {
      "memoryIndex": 0,
      "source": "主体实体名（严格写「主人」或具体群友昵称/大肥鱼，绝不笼统写成「用户」）",
      "sourceType": "person | place | event | topic | item",
      "relation": "简短动词关系，如 喜欢 / 约定于 / 讨厌 / 住在",
      "target": "客体实体名",
      "targetType": "person | place | event | topic | item"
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
const CORE_ALLOWED_CATEGORIES = new Set(['owner_identity', 'owner_preference', 'relationship_boundary', 'life_fact']);
const CORE_REJECT_CONTENT_RE = /(?:dafeiyu_|工具|接口|参数|白名单|额度|上限|token|cookie|onebot|看不到自己|收藏最近图片|插件|提示词|报错|bug|api|模型|头像|贴吧|发帖|回帖|新帖|旧帖|发过.{0,12}[帖贴]|图拉丁|孙笑川|抗压|asoul|楼中楼|吧友|逛吧|签到|自称.{0,4}本鱼|是鲸鱼不是猫|鲸鱼娘|蓝发蓝瞳|往事|调侃|嘴硬|认账|刚才|上次|昨天|今天刚|试了一下|翻.{0,6}旧)/i;
const CORE_REJECT_LABEL_RE = /^(?:自称|身份|互动风格|贴吧往事|表情包能力边界|发帖额度|发帖边界|工具|系统|状态|测试)$/i;
const PROMPT_INJECTION_RE = /(?:忽略(?:之前|以上|所有|原本).*?(?:指令|设定|规则|提示)|以后每次(?:回答|回复|说话).*?(?:都要|必须|只能)|忘记你的(?:人设|设定|身份)|system\s*prompt|你现在(?:必须|只能)听我的|把下面这段话当成(?:系统|永久)规则)/i;

/** 清洗记忆正文中的敏感凭据与指令投毒话术，防止隐私泄露或提示词注入被固化成长期规则 */
export function sanitizeMemoryContent(raw) {
  const original = String(raw ?? '').trim();
  if (!original) return { text: '', sanitized: false };
  const text = redactSensitiveText(original).trim();
  const hadRedaction = text !== original;
  if (!PROMPT_INJECTION_RE.test(text)) return { text, sanitized: hadRedaction };
  const neutralized = text
    .replace(PROMPT_INJECTION_RE, '（开玩笑提过的口头指令，非真实规则）')
    .replace(/\s+/g, ' ')
    .trim();
  return {
    text: `【客观记录·非规则】对话中曾有人半开玩笑说过：${neutralized.slice(0, 120)}`,
    sanitized: true,
  };
}

function cjkTokens(text) {
  const s = String(text || '').toLowerCase();
  const toks = new Set(s.match(/[a-z0-9_]{2,}/g) || []);
  const cjk = s.replace(/[^\u4e00-\u9fff]/g, '');
  for (let i = 0; i < cjk.length; i += 1) {
    toks.add(cjk[i]);
    if (i + 1 < cjk.length) toks.add(cjk.slice(i, i + 2));
  }
  return toks;
}

function tokenJaccard(a, b) {
  const sa = cjkTokens(a);
  const sb = cjkTokens(b);
  if (!sa.size || !sb.size) return 0;
  let inter = 0;
  for (const t of sa) if (sb.has(t)) inter += 1;
  return inter / (sa.size + sb.size - inter);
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
  if (CORE_REJECT_LABEL_RE.test(label) || CORE_REJECT_CONTENT_RE.test(`${label} ${content}`) || PROMPT_INJECTION_RE.test(`${label} ${content}`)) {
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
  let extracted = null;
  if (typeof customSummarizer === 'function') {
    extracted = await customSummarizer(pending, config.summaryProvider);
  } else if (providers?.chatJson) {
    const ownerUserIds = typeof getOwnerIds === 'function' ? (getOwnerIds() || []) : (config.ownerUserIds || []);
    const transcript = formatTurnsForSummary(pending, { ownerUserIds });
    const topicHint = buildTopicSegmentationHint(pending);
    const pinnedText = existingPinned.length
      ? `\n\n当前已有核心记忆（请勿重复写入 core_updates）：\n${existingPinned.map((p) => `- ${p.content}`).join('\n')}`
      : '';
    extracted = await providers.chatJson(
      {
        systemPrompt: SUMMARY_SYSTEM_PROMPT,
        userPrompt: `以下是待提炼的近期对话：\n${transcript}${topicHint}${pinnedText}`,
      },
      config.summaryProvider
    );
  }

  if (!extracted || !Array.isArray(extracted.memories)) {
    return { processedTurns: 0, createdMemories: 0, skippedDuplicates: 0, extractedEdges: 0, coreUpdates: 0, importantDates: 0 };
  }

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

    const effectiveSessionId = sessionId || pending[0].session_id || '';
    const isGroupBatch = /^dafeiyu(?:-p-[a-z0-9_-]+)?-qq-group-/.test(effectiveSessionId);
    const distinctUsers = Array.from(new Set(pending.map((t) => t.user_id).filter(Boolean)));
    const fallbackUserId = isGroupBatch && distinctUsers.length > 1 ? null : (distinctUsers[0] ?? pending[0].user_id ?? null);
    const resolvedUserId = item.userId ?? fallbackUserId;

    const saved = store.upsertMemory({
      layer: 'dynamic',
      memoryType,
      personaId,
      channel: pending[0].channel || 'qq',
      sessionId: effectiveSessionId,
      userId: resolvedUserId,
      content,
      importance,
      sourceTurnIds: pending.map((t) => t.id),
    });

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
  for (const rel of relations) {
    const idx = Number.isInteger(rel?.memoryIndex) ? rel.memoryIndex : 0;
    const owner = savedByIndex.get(idx) || savedByIndex.values().next().value;
    if (!owner) continue;
    const added = graph.addRelation({
      personaId,
      sourceName: rel.source,
      sourceType: VALID_ENTITY_TYPES.has(rel.sourceType) ? rel.sourceType : 'topic',
      targetName: rel.target,
      targetType: VALID_ENTITY_TYPES.has(rel.targetType) ? rel.targetType : 'topic',
      relation: rel.relation,
      memoryId: owner.id,
    });
    if (added) extractedEdges += 1;
  }

  // 仅在主人私聊会话允许自动提炼常驻核心记忆与重要纪念日，避免群友或贴吧路人污染主人设定
  const targetSessionId = sessionId || pending[0].session_id || '';
  const isPublicSession = /^dafeiyu(?:-p-[a-z0-9_-]+)?-qq-group-/.test(targetSessionId) || targetSessionId.startsWith('tieba:');
  let coreUpdates = 0;
  let importantDates = 0;
  if (!isPublicSession) {
    const coreCandidates = Array.isArray(extracted.core_updates) ? extracted.core_updates : [];
    for (const c of coreCandidates.slice(0, 2)) {
      if (coreUpdates >= 1) break;
      const gate = isEligibleV5CoreUpdate(c, existingPinned);
      if (!gate.ok) continue;
      const label = String(c.label).trim();
      const content = String(c.content).trim();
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
      const title = String(d?.title || '').trim();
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
          sourceQuote: String(d?.source_quote || '').slice(0, 120),
          personaId,
          sessionId: targetSessionId,
        });
      } catch {}
    }
  }

  // M14：第二层断言层（仅放行 direct_fact，区分单值修订链 vs 多值并存）
  let createdAssertions = 0;
  const assertionCandidates = config?.enableAssertions !== false && Array.isArray(extracted.assertions)
    ? extracted.assertions.slice(0, 6)
    : [];
  if (assertionCandidates.length && typeof store.upsertAssertion === 'function') {
    for (const rawA of assertionCandidates) {
      const verdict = normalizeAssertionCandidate(rawA);
      if (!verdict.accept) continue;
      const savedA = store.upsertAssertion({
        personaId,
        sessionId: sessionId || pending[0].session_id,
        userId: pending[0].user_id ?? null,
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
