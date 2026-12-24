const SUMMARY_SYSTEM_PROMPT = `你是大肥鱼（小鲸鱼）的长期记忆提炼器。请阅读对话片段，只提取「未来再次聊天时有价值」的长期记忆和实体关系，不要编造未提及的事实，不要记录纯寒暄（如“早安”“哈哈”“好的”）。

严格输出 JSON 对象，格式如下：
{
  "memories": [
    {
      "content": "一段信息完整、自然清晰的中文记忆陈述（明确写出主语是谁，保留具体背景、起因、细节、情绪态度、原话梗或后续约定）",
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
  ]
}

规则：
1. 若整段对话没有值得记住的信息，返回 {"memories": [], "relations": []}。
2. **严格区分人物身份**：
   - 发言者标为「主人」时，记忆主语和实体名一律写「主人」，绝不能泛写成「用户」或「当前聊天用户」；
   - 发言者标为「群友「昵称」」或「群友(xxx)」或「对方(xxx)」时，记忆主语和实体名必须保留具体称呼（如「群友「小明」」或「群友(qq:xxx)」），绝不能和「主人」混淆，也不要笼统写成「用户」。
3. memoryType 含义：profile=人物身份/背景，preference=口味喜好，plan=约定/待办/日程，fact=客观事实，episode=具体经历，meme=专属梗/黑话。
4. **内容写详细饱满（建议 40~140 字）**：不要压成干巴巴的一句电报，尽量把「谁、在什么背景/时间下、说了或做了什么具体细节、有什么情绪或后续约定」交代清楚，但不要把多件无关小事揉成流水账。`;

const VALID_TYPES = new Set(['profile', 'preference', 'plan', 'fact', 'episode', 'meme']);
const VALID_ENTITY_TYPES = new Set(['person', 'place', 'event', 'topic', 'item']);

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
      const isOwner = Boolean(
        (rawUid && ownerSet.has(rawUid)) ||
        (sid.startsWith('dafeiyu-qq-private-') && ownerSet.has(sid.slice('dafeiyu-qq-private-'.length)))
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
      if (sid.startsWith('dafeiyu-qq-group-')) {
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
  config,
  personaId = 'default',
  sessionId,
  logger = console,
}) {
  const pending = store.getPendingTurns({ personaId, sessionId, limit: 80 });
  if (!pending.length) {
    return { processedTurns: 0, createdMemories: 0, skippedDuplicates: 0, extractedEdges: 0 };
  }

  let extracted = null;
  if (typeof customSummarizer === 'function') {
    extracted = await customSummarizer(pending, config.summaryProvider);
  } else if (providers?.chatJson) {
    const ownerUserIds = typeof getOwnerIds === 'function' ? (getOwnerIds() || []) : (config.ownerUserIds || []);
    const transcript = formatTurnsForSummary(pending, { ownerUserIds });
    extracted = await providers.chatJson(
      {
        systemPrompt: SUMMARY_SYSTEM_PROMPT,
        userPrompt: `以下是待提炼的近期对话：\n${transcript}`,
      },
      config.summaryProvider
    );
  }

  if (!extracted || !Array.isArray(extracted.memories)) {
    return { processedTurns: 0, createdMemories: 0, skippedDuplicates: 0, extractedEdges: 0 };
  }

  const embedFn =
    typeof customEmbedder === 'function'
      ? customEmbedder
      : (text) => providers?.embed?.(text, config.embeddingProvider);

  const savedByIndex = new Map();
  let createdMemories = 0;
  let skippedDuplicates = 0;
  let extractedEdges = 0;

  for (let idx = 0; idx < extracted.memories.length; idx += 1) {
    const item = extracted.memories[idx];
    const content = String(item?.content ?? '').trim();
    if (!content) continue;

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

    const saved = store.upsertMemory({
      layer: 'dynamic',
      memoryType,
      personaId,
      channel: pending[0].channel || 'qq',
      sessionId: sessionId || pending[0].session_id,
      userId: item.userId ?? pending[0].user_id ?? null,
      content,
      importance,
      sourceTurnIds: pending.map((t) => t.id),
    });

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

  store.markTurnsSummarized(
    pending.map((t) => t.id),
    1
  );

  return {
    processedTurns: pending.length,
    createdMemories,
    skippedDuplicates,
    extractedEdges,
  };
}
