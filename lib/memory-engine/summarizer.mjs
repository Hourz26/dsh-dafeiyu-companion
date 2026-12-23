const SUMMARY_SYSTEM_PROMPT = `你是陪伴型 AI 的长期记忆提炼器。请阅读对话片段，只提取「未来再次聊天时有价值」的长期记忆和实体关系，不要编造未提及的事实，不要记录纯寒暄（如“早安”“哈哈”“好的”）。

严格输出 JSON 对象，格式如下：
{
  "memories": [
    {
      "content": "一句简洁清晰的中文陈述（包含主语、时间或条件）",
      "memoryType": "profile | preference | plan | fact | episode | meme",
      "importance": 0.1 到 1.0 之间的小数
    }
  ],
  "relations": [
    {
      "memoryIndex": 0,
      "source": "主体实体名",
      "sourceType": "person | place | event | topic | item",
      "relation": "简短动词关系，如 喜欢 / 约定于 / 讨厌 / 住在",
      "target": "客体实体名",
      "targetType": "person | place | event | topic | item"
    }
  ]
}

规则：
1. 若整段对话没有值得记住的信息，返回 {"memories": [], "relations": []}。
2. memoryType 含义：profile=人物身份/背景，preference=口味喜好，plan=约定/待办/日程，fact=客观事实，episode=具体经历，meme=专属梗/黑话。
3. 每条记忆控制在 60 字以内，不要合并成流水账。`;

const VALID_TYPES = new Set(['profile', 'preference', 'plan', 'fact', 'episode', 'meme']);
const VALID_ENTITY_TYPES = new Set(['person', 'place', 'event', 'topic', 'item']);

export function formatTurnsForSummary(turns) {
  return turns
    .map((t) => {
      const speaker = t.role === 'user' ? (t.user_id ? `用户(${t.user_id})` : '用户') : '大肥鱼';
      return `${speaker}: ${t.content}`;
    })
    .join('\n');
}

export async function runSummarization({
  store,
  graph,
  providers,
  customSummarizer = null,
  customEmbedder = null,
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
    const transcript = formatTurnsForSummary(pending);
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

    if (typeof embedFn === 'function') {
      try {
        const vec = await embedFn(saved.content, config.embeddingProvider);
        if (vec && vec.length) {
          store.upsertVector(saved.id, vec, config.embeddingProvider?.model || 'custom');
        }
      } catch (err) {
        logger.warn?.('[memory-engine] embed after summary failed:', err?.message || err);
      }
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
