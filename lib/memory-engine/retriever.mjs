import { cosineSimilarity, normalizeText } from './store.mjs';

const TRIVIAL_PATTERNS = new Set([
  '好的',
  '好',
  '嗯',
  '嗯嗯',
  '哦',
  '哦哦',
  '行',
  '收到',
  '谢谢',
  'ok',
  'okay',
  '继续',
  '哈哈',
  '哈哈哈',
  '早',
  '早安',
  '晚安',
]);

export function isTrivialPrompt(text) {
  const norm = normalizeText(text);
  if (!norm) return true;
  if (norm.startsWith('/')) return true;
  return TRIVIAL_PATTERNS.has(norm);
}

export function lexicalOverlapScore(query, content) {
  const q = normalizeText(query);
  const c = normalizeText(content);
  if (!q || !c) return 0;
  if (c.includes(q)) return 0.9;
  const chars = Array.from(new Set(q.replace(/\s+/g, '').split(''))).filter(Boolean);
  if (!chars.length) return 0;
  let hits = 0;
  for (const ch of chars) {
    if (c.includes(ch)) hits += 1;
  }
  return hits / chars.length;
}

export function buildPromptBlock(pinned, recalled, maxChars = 1800) {
  const sections = [];
  if (pinned.length) {
    sections.push('[核心记忆]\n' + pinned.map((m) => `- ${m.content}`).join('\n'));
  }
  if (recalled.length) {
    sections.push('[相关长期记忆]\n' + recalled.map((m) => `- ${m.content}`).join('\n'));
  }
  const joined = sections.join('\n\n');
  if (!maxChars || joined.length <= maxChars) return joined;
  return joined.slice(0, Math.max(0, maxChars - 1)) + '…';
}

export async function executeRecall({
  store,
  graph,
  providers,
  customEmbedder = null,
  config,
  input,
  logger = console,
}) {
  const started = Date.now();
  const mode = input.mode === 'test' ? 'test' : 'chat';
  const personaId = input.personaId || 'default';
  const sessionId = input.sessionId || 'global';
  const userId = input.userId ?? null;
  const query = String(input.query ?? '');

  if (!config.enabled && mode === 'chat') {
    const latencyMs = Date.now() - started;
    const traceId = store.recordRecallTrace({
      personaId,
      sessionId,
      query,
      mode,
      skippedReason: 'disabled',
      latencyMs,
    });
    return { pinned: [], recalled: [], promptBlock: '', traceId, skippedReason: 'disabled', latencyMs };
  }

  try {
    const pinned = store.queryScopedActiveMemories({
      personaId,
      sessionId,
      userId,
      scopeMode: config.scopeMode,
      layer: 'pinned',
    });

    if (mode === 'chat' && isTrivialPrompt(query)) {
      const promptBlock = buildPromptBlock(pinned, [], config.recall.maxPromptChars);
      const latencyMs = Date.now() - started;
      const traceId = store.recordRecallTrace({
        personaId,
        sessionId,
        query,
        mode,
        skippedReason: 'trivial_input',
        injectedIds: pinned.map((m) => m.id),
        latencyMs,
      });
      return { pinned, recalled: [], promptBlock, traceId, skippedReason: 'trivial_input', latencyMs };
    }

    const dynamics = store.queryScopedActiveMemories({
      personaId,
      sessionId,
      userId,
      scopeMode: config.scopeMode,
      layer: 'dynamic',
    });

    const embedFn =
      typeof customEmbedder === 'function'
        ? customEmbedder
        : (text) => providers?.embed?.(text, config.embeddingProvider);

    let queryVec = null;
    let queryNorm = 0;
    if (typeof embedFn === 'function' && query.trim()) {
      try {
        const raw = await embedFn(query, config.embeddingProvider);
        if (raw && raw.length) {
          queryVec = raw instanceof Float32Array ? raw : Float32Array.from(raw);
          let sumSq = 0;
          for (let i = 0; i < queryVec.length; i += 1) sumSq += queryVec[i] * queryVec[i];
          queryNorm = Math.sqrt(sumSq);
        }
      } catch (err) {
        logger.warn?.('[memory-engine] embedding failed, falling back to lexical match:', err?.message || err);
      }
    }

    const vectorMap = queryVec ? store.getVectorsByIds(dynamics.map((m) => m.id)) : new Map();
    const graphBoosts = config.recall.enableGraphBoost
      ? graph.findBoostedMemoryIds({ personaId, query })
      : new Map();

    const now = Date.now();
    const minSemantic = Number(config.recall.minSemantic ?? 0.38);
    const scored = dynamics.map((item) => {
      const vecEntry = vectorMap.get(item.id);
      const usedVector = Boolean(queryVec && vecEntry && vecEntry.dim === queryVec.length);
      const semanticScore = usedVector
        ? Math.max(0, cosineSimilarity(queryVec, queryNorm, vecEntry.vector, vecEntry.norm))
        : lexicalOverlapScore(query, item.content);
      const ageDays = Math.max(0, (now - item.updatedAt) / 86400000);
      const recencyScore = Math.exp(-ageDays / 14);
      const graphBoost = graphBoosts.get(item.id) || 0;
      const finalScore = Number(
        Math.min(1.5, semanticScore * 0.58 + item.strength * 0.22 + recencyScore * 0.1 + graphBoost).toFixed(4)
      );
      return {
        ...item,
        _usedVector: usedVector,
        scores: {
          semantic: Number(semanticScore.toFixed(4)),
          recency: Number(recencyScore.toFixed(4)),
          strength: Number(item.strength.toFixed(4)),
          graphBoost: Number(graphBoost.toFixed(4)),
          final: finalScore,
        },
      };
    });

    scored.sort((a, b) => b.scores.final - a.scores.final);
    const topSemantic = scored
      .filter((item) => {
        if (item.scores.final < config.recall.minScore) return false;
        if (item._usedVector && minSemantic > 0 && item.scores.semantic < minSemantic && item.scores.graphBoost <= 0) {
          return false;
        }
        return true;
      })
      .slice(0, config.recall.topK);

    const pickedIds = new Set(topSemantic.map((m) => m.id));
    const recentExtras = dynamics
      .filter((m) => !pickedIds.has(m.id))
      .slice(0, config.recall.recentCount)
      .map((item) => ({
        ...item,
        scores: { semantic: 0, recency: 1, strength: item.strength, graphBoost: 0, final: item.strength },
      }));

    const recalled = [...topSemantic, ...recentExtras];
    if (mode === 'chat' && topSemantic.length) {
      store.markRecalled(topSemantic.map((m) => m.id), now);
    }

    const promptBlock = buildPromptBlock(pinned, recalled, config.recall.maxPromptChars);
    const latencyMs = Date.now() - started;
    const traceId = store.recordRecallTrace({
      personaId,
      sessionId,
      query,
      mode,
      candidates: scored.slice(0, 15).map((m) => ({
        id: m.id,
        content: m.content.slice(0, 80),
        memoryType: m.memoryType,
        scores: m.scores,
        selected: pickedIds.has(m.id),
      })),
      injectedIds: [...pinned.map((m) => m.id), ...recalled.map((m) => m.id)],
      latencyMs,
    });

    return { pinned, recalled, promptBlock, traceId, latencyMs, queryVector: queryVec };
  } catch (err) {
    logger.error?.('[memory-engine] recall degraded gracefully:', err?.message || err);
    const latencyMs = Date.now() - started;
    return { pinned: [], recalled: [], promptBlock: '', traceId: '', skippedReason: 'internal_error', latencyMs };
  }
}
