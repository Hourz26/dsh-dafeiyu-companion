import { cosineSimilarity, normalizeText } from './store.mjs';
import { escapePromptInjectionDelimiters, redactSensitiveText } from '../chat-polish.mjs';
import {
  computeMultiTurnAssocScore,
  isCurrentStateQuery,
  isImportantShortTurn,
  isLateNightLightCheckin,
  renderMemoryByClarity,
} from './cognition.mjs';
import {
  computeCslsMap,
  computeRrfBonusMap,
  dedupeRecalledContent,
  evaluateEvtSignificance,
  filterByTimeWindowWithBackoff,
  isHistoricalQuery,
  parseTimeIntent,
  sourceSurfaceMultiplier,
} from './retrieval-math.mjs';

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
  const raw = String(text ?? '').trim();
  if (isImportantShortTurn(raw)) return false;
  const norm = normalizeText(raw);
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

const ASSERTION_DIM_LABELS = Object.freeze({
  birthday: '生日',
  occupation: '职业',
  residence: '常住地',
  preferred_address: '平时称呼',
  wake_time: '起床时间',
  sleep_time: '睡觉时间',
  relationship_status: '感情状态',
  preference: '偏好',
  dislike: '不喜欢',
  allergy: '过敏/忌口',
  boundary: '底线',
  habit: '习惯',
  commitment: '约定',
  pet: '宠物',
  family: '家人',
  hobby: '爱好',
});

export function formatAssertionsBlock(assertions = [], existingText = '') {
  if (!Array.isArray(assertions) || !assertions.length) return '';
  const normExisting = normalizeText(existingText || '');
  const lines = [];
  const seen = new Set();
  for (const a of assertions) {
    const val = redactSensitiveText(String(a?.value || '').trim());
    if (!val) continue;
    const dim = String(a?.dimension || '').trim().toLowerCase();
    const label = ASSERTION_DIM_LABELS[dim] || dim || '信息';
    const qual = redactSensitiveText(String(a?.qualifier || '').trim());
    const key = `${dim}::${qual}::${normalizeText(val)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (normExisting && val.length >= 4 && normExisting.includes(normalizeText(val))) continue;
    const prefix = qual ? `${label}(${qual})` : label;
    lines.push(`- ${prefix}：${val}`);
    if (lines.length >= 8) break;
  }
  return lines.length ? `[已确认人物档案]\n${lines.join('\n')}` : '';
}

export function buildPromptBlock(pinned, recalled, maxChars = 1800, { frozenCoreBlock = '', assertions = [], tomBlock = '' } = {}) {
  const safe = (text) => escapePromptInjectionDelimiters(redactSensitiveText(text));
  const sections = [];
  if (frozenCoreBlock) {
    sections.push(frozenCoreBlock);
  } else if (pinned.length) {
    sections.push('[核心记忆]\n' + pinned.map((m) => `- ${safe(m.content)}`).join('\n'));
  }
  const existingCoreAndRecalled = [
    ...sections,
    ...(recalled || []).map((m) => m.content || ''),
  ].join('\n');
  const assertionBlock = formatAssertionsBlock(assertions, existingCoreAndRecalled);
  if (assertionBlock) {
    sections.push(assertionBlock);
  }
  if (tomBlock) {
    sections.push(tomBlock);
  }
  if (recalled.length) {
    const vividLines = [];
    const fuzzyLines = [];
    const traceLines = [];
    for (const m of recalled) {
      const displayRaw = escapePromptInjectionDelimiters(String(m.content || '').replace(/^【我的经历】\s*/, ''));
      const rendered = renderMemoryByClarity(displayRaw, m.strength, { isLocked: Boolean(m.isLocked) });
      if (!rendered.text) continue;
      if (rendered.tier === 'vivid' || rendered.tier === 'clear') {
        vividLines.push(`- ${rendered.text}`);
      } else if (rendered.tier === 'fuzzy') {
        fuzzyLines.push(`- 隐约记得：${rendered.text}`);
      } else if (rendered.tier === 'trace') {
        traceLines.push(`- 模糊印象：${rendered.text}`);
      }
    }
    if (vividLines.length) {
      sections.push('[相关长期记忆]\n' + vividLines.join('\n'));
    }
    if (fuzzyLines.length || traceLines.length) {
      sections.push('[隐约的旧印象]\n' + [...fuzzyLines, ...traceLines.slice(0, 2)].join('\n'));
    }
  }
  const joined = sections.join('\n\n');
  if (!maxChars || joined.length <= maxChars) return joined;
  return joined.slice(0, Math.max(0, maxChars - 1)) + '…';
}

/** 基于向量余弦（缺向量时回退词面重叠）的 MMR 最大边界相关重排，避免 top-K 被同义记忆占满 */
function selectWithMmr(candidates, topK, vectorMap, lambda = 0.72) {
  const pool = candidates.slice(0, 32);
  const selected = [];
  while (selected.length < topK && pool.length) {
    let bestIdx = 0;
    let bestMmr = -Infinity;
    for (let i = 0; i < pool.length; i += 1) {
      const cand = pool[i];
      const vc = vectorMap.get(cand.id);
      let maxSim = 0;
      for (const s of selected) {
        const vs = vectorMap.get(s.id);
        const sim =
          vc && vs && vc.dim === vs.dim
            ? Math.max(0, cosineSimilarity(vc.vector, vc.norm, vs.vector, vs.norm))
            : lexicalOverlapScore(cand.content, s.content);
        if (sim > maxSim) maxSim = sim;
      }
      const mmr = lambda * cand.scores.final - (1 - lambda) * maxSim;
      if (mmr > bestMmr) {
        bestMmr = mmr;
        bestIdx = i;
      }
    }
    selected.push(pool.splice(bestIdx, 1)[0]);
  }
  return selected;
}

export async function executeRecall({
  store,
  graph,
  tom = null,
  providers,
  customEmbedder = null,
  frozenCoreCache = null,
  config,
  input,
  logger = console,
}) {
  const started = Date.now();
  const mode = input.mode === 'test' ? 'test' : 'chat';
  const personaId = input.personaId || 'default';
  const sessionId = input.sessionId || 'global';
  const userId = input.userId ?? null;
  const extraSessionIds = Array.isArray(input.extraSessionIds) ? input.extraSessionIds : [];
  const groupUserIsolation = Boolean(input.groupUserIsolation);
  const includePinned = input.includePinned !== false;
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
    const pinned = includePinned
      ? store.queryScopedActiveMemories({
          personaId,
          sessionId,
          userId,
          scopeMode: config.scopeMode,
          layer: 'pinned',
          extraSessionIds,
          groupUserIsolation,
        })
      : [];

    // M33：活跃会话内核心记忆 30 分钟 KV-Cache 前缀冻结（键包含 userId 防跨用户复用）
    const buildCoreText = () =>
      pinned.length ? '[核心记忆]\n' + pinned.map((m) => `- ${escapePromptInjectionDelimiters(redactSensitiveText(m.content))}`).join('\n') : '';
    const frozenCoreBlock = !includePinned
      ? ''
      : (mode === 'chat' && config.recall?.enableFrozenCore !== false && frozenCoreCache
          ? frozenCoreCache.getOrFreeze(`${personaId}::${sessionId}::${userId || ''}`, buildCoreText).text
          : buildCoreText());

    const skipReason =
      mode === 'chat'
        ? (isTrivialPrompt(query)
          ? 'trivial_input'
          : isLateNightLightCheckin(query)
            ? 'late_night_light_checkin'
            : isCurrentStateQuery(query)
              ? 'current_state_query'
              : '')
        : '';

    // M14：接通活跃结构化断言读取（必须有明确 userId 才读，严防空 userId 跨人泄密）
    const activeAssertions = (includePinned && !groupUserIsolation && userId && typeof store.listAssertions === 'function')
      ? store.listAssertions({ personaId, userId, includeHistorical: false, limit: 12 })
      : [];
    // Phase 1.3：Honcho 辩证心智模型（仅在私聊有明确 userId 时注入）
    const tomBlock = (includePinned && !groupUserIsolation && userId && tom && typeof tom.buildPromptBlock === 'function')
      ? tom.buildPromptBlock({ personaId, userId, maxItems: 3 })
      : '';

    if (skipReason) {
      const promptBlock = buildPromptBlock(pinned, [], config.recall.maxPromptChars, { frozenCoreBlock, assertions: activeAssertions, tomBlock });
      const latencyMs = Date.now() - started;
      const traceId = store.recordRecallTrace({
        personaId,
        sessionId,
        query,
        mode,
        skippedReason: skipReason,
        injectedIds: pinned.map((m) => m.id),
        latencyMs,
      });
      return { pinned, recalled: [], assertions: activeAssertions, promptBlock, traceId, skippedReason: skipReason, latencyMs };
    }

    const rawDynamics = store.queryScopedActiveMemories({
      personaId,
      sessionId,
      userId,
      scopeMode: config.scopeMode,
      layer: 'dynamic',
      extraSessionIds,
      groupUserIsolation,
    });

    const now = Date.now();
    const askHistorical = isHistoricalQuery(query);
    // M26：自然语言时间意图过滤 + strict → buffer → recent_2d 阶梯退避（优先按双时态 eventValidFrom 过滤）
    const timeIntent = mode === 'chat' && config.recall?.enableTimeIntent !== false
      ? parseTimeIntent(query, now)
      : { hasIntent: false };
    const { items: timeScopedDynamics } = filterByTimeWindowWithBackoff(rawDynamics, timeIntent, now, {
      includeHistorical: askHistorical,
    });

    // M34/M35：被标为 avoid_unless_asked 的尴尬/纠偏记忆不主动翻出来，除非用户明确点词追问
    const dynamics = timeScopedDynamics.filter((m) => {
      if (m.mentionPolicy !== 'avoid_unless_asked') return true;
      return query.trim().length >= 4 && lexicalOverlapScore(query, m.content) >= 0.65;
    });

    const embedFn =
      typeof customEmbedder === 'function'
        ? customEmbedder
        : (text) => providers?.embed?.(text, config.embeddingProvider);

    let queryVec = null;
    let queryNorm = 0;
    if (typeof embedFn === 'function' && query.trim()) {
      let embedTimer = null;
      try {
        // M39：远程 Embedding 超时隔离（最多等 4.5s，超时秒切词面不阻塞主回复）
        const embedTimeoutMs = Math.max(1500, Math.min(8000, Number(config.recall?.embedTimeoutMs ?? 4500)));
        const raw = await Promise.race([
          Promise.resolve(embedFn(query, config.embeddingProvider)),
          new Promise((_, rej) => {
            embedTimer = setTimeout(() => rej(new Error(`embed_timeout_${embedTimeoutMs}ms`)), embedTimeoutMs);
            embedTimer.unref?.();
          }),
        ]);
        if (raw && raw.length) {
          queryVec = raw instanceof Float32Array ? raw : Float32Array.from(raw);
          let sumSq = 0;
          for (let i = 0; i < queryVec.length; i += 1) sumSq += queryVec[i] * queryVec[i];
          queryNorm = Math.sqrt(sumSq);
        }
      } catch (err) {
        logger.warn?.('[memory-engine] embedding failed, falling back to lexical match:', err?.message || err);
      } finally {
        if (embedTimer) clearTimeout(embedTimer);
      }
    }

    const vectorMap = queryVec ? store.getVectorsByIds(dynamics.map((m) => m.id)) : new Map();
    // M20：CSLS 枢纽度去偏（当池 >= 6 条时压制“聊什么都沾边”的泛泛老印象）
    const cslsMap = queryVec && config.recall?.enableCsls !== false
      ? computeCslsMap(queryVec, queryNorm, dynamics, vectorMap)
      : new Map();
    // Phase 1.1：SQLite FTS5 trigram BM25 精准词法通道（作为第 5 路 RRF 信号）
    const bm25Map = typeof store.searchFtsBm25 === 'function' && query.trim().length >= 2
      ? store.searchFtsBm25({ query, personaId, candidateIds: dynamics.map((m) => m.id), limit: 60 })
      : new Map();
    // 挑选高相关向量/BM25 种子喂给 PPR，让 A-MEM 记忆边即使在无实体精确命中时也能多跳扩散
    const pprSeeds = [];
    if (queryVec) {
      const topVecSeeds = [];
      for (const item of dynamics) {
        const ve = vectorMap.get(item.id);
        if (!ve || ve.dim !== queryVec.length) continue;
        const sim = cosineSimilarity(queryVec, queryNorm, ve.vector, ve.norm);
        if (sim >= 0.55) topVecSeeds.push([item.id, sim]);
      }
      topVecSeeds.sort((a, b) => b[1] - a[1]);
      for (const [id] of topVecSeeds.slice(0, 3)) pprSeeds.push(id);
    }
    for (const [id, score] of bm25Map.entries()) {
      if (score >= 0.65 && pprSeeds.length < 5 && !pprSeeds.includes(id)) pprSeeds.push(id);
    }
    // Phase 1.1：HippoRAG 2 风格 20 步稀疏图个性化 PageRank（含实体同义边与 A-MEM 记忆边）
    const graphBoosts = config.recall.enableGraphBoost
      ? graph.findBoostedMemoryIds({
          personaId,
          query,
          queryVec,
          queryNorm,
          seedMemoryIds: pprSeeds,
          includeHistorical: askHistorical,
        })
      : new Map();
    // M21：零 LLM 位置无关多轮滑窗 MAX 联想（近 5 轮用户发言）
    const recentUserTurns =
      mode === 'chat' && typeof store.listRecentUserTurns === 'function'
        ? store.listRecentUserTurns({ personaId, sessionId, limit: 5 })
        : [];

    const minSemantic = Number(config.recall.minSemantic ?? 0.38);
    const baseScored = dynamics.map((item) => {
      const vecEntry = vectorMap.get(item.id);
      const usedVector = Boolean(queryVec && vecEntry && vecEntry.dim === queryVec.length);
      const semanticScore = usedVector
        ? (cslsMap.has(item.id) ? cslsMap.get(item.id) : Math.max(0, cosineSimilarity(queryVec, queryNorm, vecEntry.vector, vecEntry.norm)))
        : lexicalOverlapScore(query, item.content);
      const bm25Score = bm25Map.get(item.id) || 0;
      const multiTurnScore = recentUserTurns.length ? computeMultiTurnAssocScore(recentUserTurns, item.content) : 0;
      const ageDays = Math.max(0, (now - item.updatedAt) / 86400000);
      const recencyScore = Math.exp(-ageDays / 14);
      const graphBoost = graphBoosts.get(item.id) || 0;
      const emotionBoost = typeof input.emotionScoreBonus === 'function'
        ? Math.max(-0.06, Math.min(0.06, Number(input.emotionScoreBonus(item) || 0)))
        : 0;
      const surfaceMult = sourceSurfaceMultiplier(item, input.channel || 'qq');
      const rawFinal = Math.max(
        0,
        (semanticScore * 0.54 + bm25Score * 0.14 + item.strength * 0.18 + recencyScore * 0.10 + multiTurnScore * 0.14 + graphBoost + emotionBoost) * surfaceMult
      );
      return {
        ...item,
        _usedVector: usedVector,
        scores: {
          semantic: Number(semanticScore.toFixed(4)),
          bm25: Number(bm25Score.toFixed(4)),
          multiTurn: multiTurnScore,
          recency: Number(recencyScore.toFixed(4)),
          strength: Number(item.strength.toFixed(4)),
          graphBoost: Number(graphBoost.toFixed(4)),
          surfaceMult,
          final: Number(Math.min(1.5, rawFinal).toFixed(4)),
        },
      };
    });

    // M23：尺度不变多路 RRF 一致性加成
    const rrfMap = config.recall?.enableRrf !== false ? computeRrfBonusMap(baseScored) : new Map();
    const scored = baseScored.map((item) => {
      const rrf = rrfMap.get(item.id) || 0;
      return {
        ...item,
        scores: {
          ...item.scores,
          rrf,
          final: Number(Math.min(1.5, item.scores.final + rrf).toFixed(4)),
        },
      };
    });

    scored.sort((a, b) => b.scores.final - a.scores.final);

    // M19：Gumbel EVT 统计背景噪声门控（防止低分弱相关池硬凑无关旧记忆）
    const vecSims = scored.filter((x) => x._usedVector).map((x) => x.scores.semantic);
    const evt = mode === 'chat' && config.recall?.enableEvtGate !== false && vecSims.length >= 8
      ? evaluateEvtSignificance(vecSims)
      : { significant: true, reason: 'bypass' };

    const eligible = evt.significant
      ? scored.filter((item) => {
          if (item.scores.final < config.recall.minScore) return false;
          // S19：有查询向量时，零相似且无 BM25/图谱/滑窗联想的绝不因“很新”强塞进 Prompt
          if (item._usedVector && item.scores.semantic <= 0 && item.scores.bm25 < 0.5 && item.scores.graphBoost <= 0 && item.scores.multiTurn < 0.45) {
            return false;
          }
          if (item._usedVector && minSemantic > 0 && item.scores.semantic < minSemantic && item.scores.bm25 < 0.65 && item.scores.graphBoost <= 0 && item.scores.multiTurn < 0.45) {
            return false;
          }
          return true;
        })
      : [];
    const topSemantic = dedupeRecalledContent(selectWithMmr(eligible, config.recall.topK, vectorMap, 0.72), { threshold: 0.85 });

    const pickedIds = new Set(topSemantic.map((m) => m.id));
    // 尊重 Gumbel EVT 噪声门控：若整池未通过显著性检验，不用 recentExtras 绕过门控塞无关旧记忆
    const recentExtras = !evt.significant
      ? []
      : dynamics
          .filter((m) => !pickedIds.has(m.id) && (mode === 'test' || m.sessionId === sessionId))
          .slice(0, config.recall.recentCount)
          .map((item) => ({
            ...item,
            scores: { semantic: 0, recency: 1, strength: item.strength, graphBoost: 0, final: item.strength },
          }));

    const recalled = dedupeRecalledContent([...topSemantic, ...recentExtras], { threshold: 0.85 });
    if (mode === 'chat' && topSemantic.length) {
      // M36：被动注入与主动访问解耦，不抬高 strength 防马太效应
      store.markRecalled(topSemantic.map((m) => m.id), now, { reinforce: false });
    }

    const promptBlock = buildPromptBlock(pinned, recalled, config.recall.maxPromptChars, { frozenCoreBlock, assertions: activeAssertions, tomBlock });
    // Phase 2：通过 AGI 图谱命中实体 + 召回记忆反查关联图片 ID（严格遵守 mediaScopeId 隐私边界）
    let linkedMediaIds = [];
    if (typeof store.findLinkedMediaIds === 'function') {
      try {
        const matchedEntities = typeof graph?.findMatchedEntityIds === 'function'
          ? graph.findMatchedEntityIds({ personaId, query, queryVec, queryNorm, limit: 8 })
          : [];
        const recalledMemIds = Array.from(new Set([...recalled.map((m) => m.id), ...pprSeeds]));
        linkedMediaIds = store.findLinkedMediaIds({
          personaId,
          entityIds: matchedEntities,
          memoryIds: recalledMemIds,
          scopeId: input.mediaScopeId || 'global',
          limit: 6,
        });
      } catch {}
    }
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

    return { pinned, recalled, assertions: activeAssertions, promptBlock, traceId, latencyMs, queryVector: queryVec, linkedMediaIds };
  } catch (err) {
    logger.error?.('[memory-engine] recall degraded gracefully:', err?.message || err);
    const latencyMs = Date.now() - started;
    return { pinned: [], recalled: [], promptBlock: '', traceId: '', skippedReason: 'internal_error', latencyMs };
  }
}
