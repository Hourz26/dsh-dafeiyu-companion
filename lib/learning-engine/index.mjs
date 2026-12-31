import { LearningStore } from './store.mjs';
import { mineJargonBatch, queryMatchingJargon, buildJargonSemanticText } from './jargon.mjs';
import { mineStyleBatch, selectApprovedStyles, buildStyleSemanticText } from './style.mjs';
import { minePersonaProposal, buildActivePersonaDelta, distillThinkingMindsets } from './persona-review.mjs';
import { AffectionTracker } from './affection.mjs';
import { createOpenAIProviders } from '../memory-engine/providers.mjs';
import { escapePromptInjectionDelimiters } from '../chat-polish.mjs';
import { sanitizeUntrustedPromptText } from '../shared/vector-text.mjs';

function sameProviderBase(a, b) {
  return String(a || '').trim().replace(/\/+$/, '').toLowerCase() === String(b || '').trim().replace(/\/+$/, '').toLowerCase();
}

export const DEFAULT_LEARNING_CONFIG = {
  enabled: true,
  jargonEnabled: true,
  styleEnabled: true,
  personaEvolutionEnabled: true,
  affectionEnabled: true,
  vectorRecallEnabled: true,
  styleMinVectorScore: 0.52,
  jargonSemanticThreshold: 0.62,
  styleDedupThreshold: 0.87,
  autoApproveHighConfidence: false,
  autoApproveThreshold: 0.88,
  jargonMinOccurrences: 2,
  batchMinMessages: 10,
  batchIntervalMinutes: 20,
  maxInjectedJargon: 4,
  maxInjectedStyles: 3,
  maxInjectedPersonaPatches: 5,
  embeddingProvider: null,
  summaryProvider: {
    baseUrl: 'http://127.0.0.1:3020/v1',
    apiKey: 'workbuddy-local',
    model: 'hy4flash',
    useJsonMode: false,
    timeoutMs: 60000,
  },
};

function mergeConfig(base, patch = {}) {
  const mergedEmb =
    patch.embeddingProvider !== undefined
      ? (patch.embeddingProvider === null ? null : { ...(base.embeddingProvider || {}), ...patch.embeddingProvider })
      : (base.embeddingProvider ? { ...base.embeddingProvider } : null);
  return {
    ...base,
    ...patch,
    embeddingProvider: mergedEmb,
    summaryProvider: {
      ...(base.summaryProvider || {}),
      ...(patch.summaryProvider || {}),
    },
  };
}

export function createLearningEngine({
  dbPath,
  config = {},
  llmJson = null,
  hostChatJson = null,
  antiBrainwashGate = null,
  embedder = null,
  logger = console,
  enableTimers = false,
} = {}) {
  const store = new LearningStore(dbPath || ':memory:');
  store.init();

  let currentConfig = mergeConfig(DEFAULT_LEARNING_CONFIG, config);
  const persisted = store.getMeta('config_json');
  if (persisted) {
    try {
      const saved = JSON.parse(persisted);
      // 宿主显式传入的 provider（来自主 settings.json）优先于 DB 旧快照，严防过期模型/地址覆盖或跨 host 错带 apiKey
      const hostSummary = config.summaryProvider && config.summaryProvider.baseUrl ? config.summaryProvider : null;
      const mergedSummary = hostSummary
        ? { ...(saved.summaryProvider || {}), ...hostSummary }
        : { ...(currentConfig.summaryProvider || {}), ...(saved.summaryProvider || {}) };
      if (!mergedSummary.apiKey || mergedSummary.apiKey === '***') {
        mergedSummary.apiKey = sameProviderBase(mergedSummary.baseUrl, config.summaryProvider?.baseUrl)
          ? (config.summaryProvider?.apiKey ?? '')
          : (sameProviderBase(mergedSummary.baseUrl, DEFAULT_LEARNING_CONFIG.summaryProvider?.baseUrl)
            ? (DEFAULT_LEARNING_CONFIG.summaryProvider?.apiKey ?? '')
            : '');
      }
      const hostEmb = config.embeddingProvider && config.embeddingProvider.baseUrl ? config.embeddingProvider : null;
      let mergedEmb = currentConfig.embeddingProvider;
      if (hostEmb) {
        mergedEmb = { ...(saved.embeddingProvider || {}), ...hostEmb };
      } else if (saved.embeddingProvider) {
        mergedEmb = { ...(currentConfig.embeddingProvider || {}), ...saved.embeddingProvider };
      }
      if (mergedEmb && (!mergedEmb.apiKey || mergedEmb.apiKey === '***')) {
        mergedEmb.apiKey = sameProviderBase(mergedEmb.baseUrl, config.embeddingProvider?.baseUrl)
          ? (config.embeddingProvider?.apiKey ?? '')
          : '';
      }
      currentConfig = mergeConfig(currentConfig, {
        ...saved,
        embeddingProvider: mergedEmb,
        summaryProvider: mergedSummary,
      });
    } catch {}
  }

  const providers = createOpenAIProviders({
    embeddingConfig: currentConfig.embeddingProvider,
    summaryConfig: currentConfig.summaryProvider,
  });

  const callLlmJson = async (payload) => {
    if (typeof llmJson === 'function') return llmJson(payload);
    if (typeof hostChatJson === 'function') {
      try {
        const hostRes = await hostChatJson(payload);
        if (hostRes && typeof hostRes === 'object') return hostRes;
      } catch (err) {
        logger.warn?.('[learning-engine] hostChatJson failed, falling back to summaryProvider:', err?.message || err);
      }
    }
    return providers.chatJson(payload, currentConfig.summaryProvider);
  };

  const hasEmbedBackend = () =>
    typeof embedder === 'function' ||
    Boolean(currentConfig.embeddingProvider?.baseUrl && currentConfig.embeddingProvider?.model);

  const callEmbed = async (text) => {
    const clean = String(text || '').trim();
    if (!clean || !hasEmbedBackend()) return null;
    if (typeof embedder === 'function') return embedder(clean, currentConfig.embeddingProvider);
    return providers.embed(clean, currentConfig.embeddingProvider);
  };

  const queryVecCache = new Map(); // `${model}::${query}` -> { vec, at }
  const getCachedQueryVector = async (query) => {
    const clean = String(query || '').trim();
    if (!clean || !currentConfig.vectorRecallEnabled || !hasEmbedBackend()) return null;
    const cacheKey = `${currentConfig.embeddingProvider?.model || 'default'}::${clean}`;
    const hit = queryVecCache.get(cacheKey);
    if (hit && Date.now() - hit.at < 120000) return hit.vec;
    try {
      const vec = await callEmbed(clean);
      if (vec && vec.length) {
        queryVecCache.set(cacheKey, { vec, at: Date.now() });
        if (queryVecCache.size > 120) {
          queryVecCache.delete(queryVecCache.keys().next().value);
        }
        return vec;
      }
    } catch (err) {
      logger.warn?.('[learning-engine] query embedding skipped (fallback lexical):', err?.message || err);
    }
    return null;
  };

  const affection = new AffectionTracker(store);
  let runningBatch = false;
  let runningPromise = null;
  let timer = null;

  function startOrRestartTimer() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    if (!enableTimers) return;
    const intervalMs = Math.max(5, Number(currentConfig.batchIntervalMinutes || 20)) * 60 * 1000;
    timer = setInterval(() => {
      runLearningCycle({ force: false }).catch(err => logger.warn?.('[learning-engine] timer cycle error:', err?.message || err));
    }, intervalMs);
    timer.unref?.();
  }

  function getConfig() {
    return mergeConfig(currentConfig, {});
  }

  function updateConfig(patch = {}) {
    const prevInterval = currentConfig.batchIntervalMinutes;
    const prevEmbKey = `${currentConfig.embeddingProvider?.baseUrl || ''}::${currentConfig.embeddingProvider?.model || ''}`;
    const safePatch = { ...patch };
    if (safePatch.summaryProvider) {
      const sp = { ...safePatch.summaryProvider };
      const sameHost = !sp.baseUrl || sameProviderBase(sp.baseUrl, currentConfig.summaryProvider?.baseUrl);
      if (sp.apiKey === undefined || sp.apiKey === null || sp.apiKey === '' || sp.apiKey === '***') {
        sp.apiKey = sameHost ? currentConfig.summaryProvider?.apiKey : '';
      }
      safePatch.summaryProvider = sp;
    }
    if (safePatch.embeddingProvider) {
      const ep = { ...safePatch.embeddingProvider };
      const sameHost = !ep.baseUrl || sameProviderBase(ep.baseUrl, currentConfig.embeddingProvider?.baseUrl);
      if (ep.apiKey === undefined || ep.apiKey === null || ep.apiKey === '' || ep.apiKey === '***') {
        ep.apiKey = sameHost ? currentConfig.embeddingProvider?.apiKey : '';
      }
      safePatch.embeddingProvider = ep;
    }
    if (safePatch.autoApproveThreshold !== undefined) {
      const v = Number(safePatch.autoApproveThreshold);
      safePatch.autoApproveThreshold = Number.isFinite(v) ? Math.max(0.5, Math.min(1, v)) : currentConfig.autoApproveThreshold;
    }
    if (safePatch.batchMinMessages !== undefined) {
      const v = Number(safePatch.batchMinMessages);
      safePatch.batchMinMessages = Number.isFinite(v) ? Math.max(2, Math.min(200, Math.round(v))) : currentConfig.batchMinMessages;
    }
    if (safePatch.jargonMinOccurrences !== undefined) {
      const v = Number(safePatch.jargonMinOccurrences);
      safePatch.jargonMinOccurrences = Number.isFinite(v) ? Math.max(1, Math.min(20, Math.round(v))) : currentConfig.jargonMinOccurrences;
    }
    currentConfig = mergeConfig(currentConfig, safePatch);
    const nextEmbKey = `${currentConfig.embeddingProvider?.baseUrl || ''}::${currentConfig.embeddingProvider?.model || ''}`;
    if (nextEmbKey !== prevEmbKey) queryVecCache.clear();
    providers.update({
      embeddingConfig: currentConfig.embeddingProvider,
      summaryConfig: currentConfig.summaryProvider,
    });
    if (enableTimers && currentConfig.batchIntervalMinutes !== prevInterval) {
      startOrRestartTimer();
    }
    const toPersist = { ...currentConfig };
    if (toPersist.summaryProvider) {
      toPersist.summaryProvider = { ...toPersist.summaryProvider };
      delete toPersist.summaryProvider.apiKey;
    }
    if (toPersist.embeddingProvider) {
      toPersist.embeddingProvider = { ...toPersist.embeddingProvider };
      delete toPersist.embeddingProvider.apiKey;
    }
    store.setMeta('config_json', JSON.stringify(toPersist));
    return getConfig();
  }

  /**
   * 写入一条真实对话消息（用户或助手），并实时更新好感度；达到阈值时异步触发学习批次
   */
  function ingestMessage({ channel = 'qq', scopeId = 'global', userId = '', userName = '', role = 'user', content = '', createdAt = Date.now() }) {
    if (!currentConfig.enabled) return { stored: false };
    const id = store.appendRawMessage({ channel, scopeId, userId, userName, role, content, createdAt });
    let affectionRow = null;
    if (role === 'user' && currentConfig.affectionEnabled && userId) {
      affectionRow = affection.evaluateMessage({ scopeId, userId, userName, text: content });
    }
    return { stored: Boolean(id), messageId: id, affection: affectionRow };
  }

  /**
   * 触发一轮学习（黑话挖掘 + 表达/Few-shot提炼 + 人格演化提案）
   */
  async function runLearningCycle({ scopeId = '', force = false } = {}) {
    if (!currentConfig.enabled || runningBatch) {
      return { skipped: true, reason: runningBatch ? 'busy' : 'disabled' };
    }
    runningBatch = true;
    const task = (async () => {
      const summary = { jargonCreated: 0, styleCreated: 0, personaCreated: 0, scopesProcessed: [] };
      try {
        const minMsgs = force ? 2 : (currentConfig.batchMinMessages ?? 10);

        // 1. 黑话挖掘（按 scope 分别统计，跳过 bot 自身消息）
        if (currentConfig.jargonEnabled) {
          const scopes = scopeId
            ? [{ scope_id: scopeId, cnt: store.listPendingMessages('jargon', { scopeId, limit: 80 }).length }]
            : store.listDistinctPendingScopes('jargon');
          for (const sc of scopes) {
            if (Number(sc.cnt || 0) < minMsgs) continue;
            const msgs = store.listPendingMessages('jargon', { scopeId: sc.scope_id, limit: 60 });
            try {
              const r = await mineJargonBatch({
                store,
                llmJson: callLlmJson,
                embedFn: hasEmbedBackend() ? callEmbed : null,
                scopeId: sc.scope_id,
                messages: msgs,
                config: currentConfig,
              });
              summary.jargonCreated += r.created;
              store.markMessagesProcessed('jargon', msgs.map(m => m.id));
              if (!summary.scopesProcessed.includes(sc.scope_id)) summary.scopesProcessed.push(sc.scope_id);
            } catch (err) {
              logger.warn?.('[learning-engine] jargon batch failed:', err?.message || err);
              store.recordBatch({ batchType: 'jargon', scopeId: sc.scope_id, processedMessages: msgs.length, status: 'error', detail: err?.message || String(err) });
            }
          }
        }

        // 2. 表达与 Few-shot 样本提炼
        if (currentConfig.styleEnabled) {
          const scopes = scopeId
            ? [{ scope_id: scopeId, cnt: store.listPendingMessages('style', { scopeId, limit: 80 }).length }]
            : store.listDistinctPendingScopes('style');
          for (const sc of scopes) {
            if (Number(sc.cnt || 0) < minMsgs) continue;
            const msgs = store.listPendingMessages('style', { scopeId: sc.scope_id, limit: 40 });
            try {
              const r = await mineStyleBatch({
                store,
                llmJson: callLlmJson,
                embedFn: hasEmbedBackend() ? callEmbed : null,
                scopeId: sc.scope_id,
                messages: msgs,
                config: currentConfig,
              });
              summary.styleCreated += r.created;
              store.markMessagesProcessed('style', msgs.map(m => m.id));
              if (!summary.scopesProcessed.includes(sc.scope_id)) summary.scopesProcessed.push(sc.scope_id);
            } catch (err) {
              logger.warn?.('[learning-engine] style batch failed:', err?.message || err);
              store.recordBatch({ batchType: 'style', scopeId: sc.scope_id, processedMessages: msgs.length, status: 'error', detail: err?.message || String(err) });
            }
          }
        }

        // 3. 人格渐进演化提案（门槛更高，避免频繁骚扰审查队列）
        if (currentConfig.personaEvolutionEnabled) {
          const personaMin = force ? 6 : Math.max(24, minMsgs * 2);
          const scopes = scopeId
            ? [{ scope_id: scopeId, cnt: store.listPendingMessages('persona', { scopeId, limit: 80 }).length }]
            : store.listDistinctPendingScopes('persona');
          for (const sc of scopes) {
            if (Number(sc.cnt || 0) < personaMin) continue;
            const msgs = store.listPendingMessages('persona', { scopeId: sc.scope_id, limit: 40 });
            try {
              const r = await minePersonaProposal({ store, llmJson: callLlmJson, scopeId: sc.scope_id, messages: msgs, config: currentConfig, antiBrainwashGate });
              summary.personaCreated += r.created;
              store.markMessagesProcessed('persona', msgs.map(m => m.id));
            } catch (err) {
              logger.warn?.('[learning-engine] persona batch failed:', err?.message || err);
              store.recordBatch({ batchType: 'persona', scopeId: sc.scope_id, processedMessages: msgs.length, status: 'error', detail: err?.message || String(err) });
            }
          }
        }

        store.pruneOldRawMessages(1500);
        store.pruneMaintenance?.();
        return summary;
      } finally {
        runningBatch = false;
        runningPromise = null;
      }
    })();
    runningPromise = task;
    return task;
  }

  async function embedStyleItem(item) {
    if (!item?.id || !hasEmbedBackend()) return false;
    try {
      const text = buildStyleSemanticText(item);
      if (!text) return false;
      const vec = await callEmbed(text);
      if (vec && vec.length) {
        store.upsertVector('style', item.id, vec, currentConfig.embeddingProvider?.model || 'bge-base-zh-v1.5');
        return true;
      }
    } catch (err) {
      logger.warn?.('[learning-engine] embed style skipped:', err?.message || err);
    }
    return false;
  }

  async function embedJargonItem(item) {
    if (!item?.id || !hasEmbedBackend()) return false;
    try {
      const text = buildJargonSemanticText(item);
      if (!text) return false;
      const vec = await callEmbed(text);
      if (vec && vec.length) {
        store.upsertVector('jargon', item.id, vec, currentConfig.embeddingProvider?.model || 'bge-base-zh-v1.5');
        return true;
      }
    } catch (err) {
      logger.warn?.('[learning-engine] embed jargon skipped:', err?.message || err);
    }
    return false;
  }

  async function rebuildVectors({ force = false } = {}) {
    if (!hasEmbedBackend()) {
      return { ok: false, reason: '未配置向量模型', styleDone: 0, jargonDone: 0, failed: 0 };
    }
    const model = currentConfig.embeddingProvider?.model || 'bge-base-zh-v1.5';
    const styles = store.listItemsMissingVector('style', model, { force, limit: 1000 });
    const jargons = store.listItemsMissingVector('jargon', model, { force, limit: 1000 });
    let styleDone = 0;
    let jargonDone = 0;
    let failed = 0;
    for (const s of styles) {
      if (await embedStyleItem(s)) styleDone++;
      else failed++;
    }
    for (const j of jargons) {
      if (await embedJargonItem(j)) jargonDone++;
      else failed++;
    }
    return { ok: true, model, styleDone, jargonDone, failed };
  }

  /**
   * 回复前按需组装注入块（黑话解释 + 契合语境的 Few-shot/表达 + 已批准人格微调 + 社交好感度）
   * 若外部传入 queryVector（例如复用记忆引擎算好的向量），可直接同步执行零延迟向量混合召回。
   */
  function buildPromptInjection({ query = '', scopeId = 'global', userId = '', recordUse = true, queryVector = null } = {}) {
    if (!currentConfig.enabled) return { promptBlock: '', jargon: [], styles: [], personaDelta: '', socialContext: '' };

    const useVec = currentConfig.vectorRecallEnabled !== false ? queryVector : null;
    const jargonThreshold = Math.max(0.2, Math.min(0.99, Number(currentConfig.jargonSemanticThreshold ?? 0.62)));
    const styleThreshold = Math.max(0.2, Math.min(0.99, Number(currentConfig.styleMinVectorScore ?? 0.52)));
    const jargon = currentConfig.jargonEnabled
      ? queryMatchingJargon(store, query, scopeId, {
          maxItems: currentConfig.maxInjectedJargon ?? 4,
          recordUse,
          queryVector: useVec,
          semanticThreshold: jargonThreshold,
        })
      : [];
    const styles = currentConfig.styleEnabled
      ? selectApprovedStyles(store, query, scopeId, {
          limit: currentConfig.maxInjectedStyles ?? 3,
          recordUse,
          queryVector: useVec,
          minVectorScore: styleThreshold,
        })
      : [];
    const personaDelta = currentConfig.personaEvolutionEnabled
      ? buildActivePersonaDelta(store, scopeId, { maxPatches: currentConfig.maxInjectedPersonaPatches ?? 5 })
      : '';
    const socialContext = (currentConfig.affectionEnabled && userId)
      ? affection.buildSocialContext(scopeId, userId)
      : '';

    const safePromptField = (raw = '', maxLen = 220) => {
      const cleaned = sanitizeUntrustedPromptText(String(raw || '')).slice(0, maxLen);
      return escapePromptInjectionDelimiters(cleaned);
    };

    const compactJargonMeaning = (raw = '') => {
      const s = String(raw || '').replace(/\s+/g, ' ').trim();
      if (!s) return '';
      const noTag = s.replace(/^\[(?:人物梗|热梗|黑话|梗)\]\s*/, '');
      const noFullQuote = noTag.replace(/完整文案如下[\s\S]*?(?=｜用法|$)/, '').replace(/｜代表语录：[\s\S]*/, '').trim();
      const cleaned = noFullQuote.replace(/^20\d{2}年(?:上半年|下半年|\d+月)?(?:左右|起)?(?:开始)?(?:爆火|病毒式传播|流行)的/, '');
      return cleaned.length > 56 ? `${cleaned.slice(0, 54)}…` : cleaned;
    };

    const sections = [];
    if (socialContext) {
      sections.push(`熟人印象：${safePromptField(socialContext, 180)}`);
    }
    if (personaDelta) {
      sections.push(`平时习惯：\n${safePromptField(personaDelta, 800)}`);
    }
    if (jargon.length) {
      sections.push(
        `顺嘴能用的梗：\n` +
        jargon.map(j => `- ${safePromptField(j.term, 40)}：${safePromptField(compactJargonMeaning(j.meaning), 80)}`).join('\n')
      );
    }
    const mindsetStyles = styles.filter(s => s.source_type === 'mindset');
    const normalStyles = styles.filter(s => s.source_type !== 'mindset');
    if (mindsetStyles.length) {
      sections.push(
        `顺手接话角度：\n` +
        mindsetStyles.map(s => `- ${safePromptField(s.label, 40)}：${safePromptField(s.meaning, 140)}${s.example_reply ? `（例：${safePromptField(s.example_reply, 80)}）` : ''}`).join('\n')
      );
    }
    if (normalStyles.length) {
      sections.push(
        `顺口表达：\n` +
        normalStyles.map(s => {
          if (s.kind === 'few_shot' && s.example_reply) {
            return `- ${safePromptField(s.situation || s.label, 60)} → ${safePromptField(s.example_reply, 120)}${s.meaning ? `（${safePromptField(s.meaning, 80)}）` : ''}`;
          }
          return `- ${safePromptField(s.label, 40)}：${safePromptField(s.meaning || s.example_reply || s.situation, 140)}${s.avoid_in ? `（别用在：${safePromptField(s.avoid_in, 60)}）` : ''}`;
        }).join('\n')
      );
    }

    return {
      promptBlock: sections.join('\n\n'),
      jargon,
      styles,
      personaDelta,
      socialContext,
      vectorUsed: Boolean(useVec && useVec.length),
    };
  }

  /**
   * 异步增强版注入：优先复用外部传入的 queryVector，否则自动调用本地向量模型（失败时无缝降级为词法匹配）
   */
  async function buildPromptInjectionAsync({ query = '', scopeId = 'global', userId = '', recordUse = true, queryVector = null } = {}) {
    if (!currentConfig.enabled) return { promptBlock: '', jargon: [], styles: [], personaDelta: '', socialContext: '', vectorUsed: false };
    let qVec = queryVector;
    if ((!qVec || !qVec.length) && query && currentConfig.vectorRecallEnabled !== false && hasEmbedBackend()) {
      qVec = await getCachedQueryVector(query);
    }
    return buildPromptInjection({ query, scopeId, userId, recordUse, queryVector: qVec });
  }

  /**
   * 聊天内快捷教学：直接记住一条表达或 Few-shot（手动教学直接进入 approved）
   */
  function rememberExpression({ scopeId = 'global', situation = '', label = '', exampleReply = '', meaning = '' }) {
    const cleanLabel = String(label || exampleReply || '').trim().slice(0, 24);
    if (!cleanLabel) return null;
    const saved = store.upsertStyleSample({
      kind: exampleReply ? 'few_shot' : 'expression',
      scopeId,
      situation: String(situation || '日常聊天').trim(),
      label: cleanLabel,
      exampleReply: String(exampleReply || cleanLabel).trim(),
      meaning: String(meaning || '用户手动教学的常用表达').trim(),
      confidence: 1.0,
      status: 'approved',
      sourceType: 'manual',
    });
    if (saved) embedStyleItem(saved).catch(() => {});
    return saved;
  }

  /**
   * 幂等迁移旧版 dafeiyu.sqlite 的 learning_cards（清洗普通长句噪音 -> pending 复核，黑话入词典，表达入风格库）
   */
  function migrateLegacyLearningCards(cards = []) {
    if (!Array.isArray(cards) || !cards.length) return { jargonImported: 0, styleImported: 0, skipped: 0 };
    let jargonImported = 0;
    let styleImported = 0;
    let skipped = 0;

    for (const c of cards) {
      const label = String(c?.label || '').trim();
      const meaning = String(c?.meaning || '').trim();
      if (!label || label.length > 40) { skipped++; continue; }
      const kind = String(c?.kind || 'phrase').toLowerCase();
      // 含逗号/句号且超过 8 字的普通陈述句大概率是旧版抓进来的噪音，迁移为 pending 待人工确认
      const looksNoisy = label.length > 8 && /[，。！？,.!?]/.test(label);
      const status = looksNoisy ? 'pending' : (c.status === 'active' ? 'approved' : 'pending');

      if (kind === 'slang') {
        const saved = store.upsertJargon({
          term: label,
          scopeId: 'global',
          isGlobal: true,
          meaning: meaning || '历史迁移词条',
          contextSample: String(c.source_quote || c.example || ''),
          confidence: looksNoisy ? 0.55 : 0.78,
          status,
          sourceType: `legacy_${c.source_type || 'chat'}`,
        });
        if (saved) jargonImported++;
      } else {
        const saved = store.upsertStyleSample({
          kind: kind === 'style' ? 'style' : 'expression',
          scopeId: 'global',
          situation: String(c.situation || c.when_to_use || '日常聊天'),
          label,
          exampleReply: String(c.source_quote || c.example || ''),
          meaning,
          avoidIn: String(c.avoid_in || ''),
          confidence: looksNoisy ? 0.55 : 0.75,
          status,
          sourceType: `legacy_${c.source_type || 'chat'}`,
        });
        if (saved) styleImported++;
      }
    }
    store.setMeta('legacy_migrated_at', String(Date.now()));
    return { jargonImported, styleImported, skipped };
  }

  startOrRestartTimer();

  async function distillMindsets({ minSamples = 3 } = {}) {
    return await distillThinkingMindsets({
      store,
      llmJson: callLlmJson,
      embedFn: hasEmbedBackend() ? callEmbed : null,
      config: currentConfig,
      minSamples,
    });
  }

  async function close() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    if (runningPromise) {
      try { await runningPromise; } catch {}
    }
    store.close();
  }

  return {
    store,
    affection,
    getConfig,
    updateConfig,
    ingestMessage,
    runLearningCycle,
    buildPromptInjection,
    buildPromptInjectionAsync,
    embedStyleItem,
    embedJargonItem,
    rebuildVectors,
    rememberExpression,
    distillMindsets,
    migrateLegacyLearningCards,
    close,
  };
}
