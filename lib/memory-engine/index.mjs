import { MemoryStore } from './store.mjs';
import { createOpenAIProviders } from './providers.mjs';
import { MemoryGraph } from './graph.mjs';
import { runSummarization } from './summarizer.mjs';
import { runLifecycleMaintenance } from './lifecycle.mjs';
import { executeRecall } from './retriever.mjs';
import { scoreTurnImportance } from './scoring.mjs';
import { createConversationClosure } from './closure.mjs';
import {
  computePersonWeight,
  createFrozenCoreCache,
  createSummaryCircuitBreaker,
  evaluateSummaryWorthiness,
} from './cognition.mjs';
import { classifyMemoryReaction, createCorrectionCascade } from './assertions.mjs';
import {
  createMutationLedger,
  exportMemoriesJsonl,
  importMemoriesJsonl,
  parseChatHistoryChunks,
  runMemoryHealthClinic,
  wrapResilientEmbedder,
} from './clinic-ledger.mjs';
import { createTomDialectic } from './tom-dialectic.mjs';
import { listMemScenes, runDreamCycle } from './dreaming.mjs';
import { createExperienceLibrary } from './experience-library.mjs';
import { extractMediaIdsFromText } from '../shared/media-format.mjs';

const SUMMARY_TURN_THRESHOLDS = {
  lean: 16,
  standard: 10,
  dense: 6,
};

export function createMemoryEngine(options) {
  const {
    dbPath,
    config: initialConfig = {},
    logger = console,
    embedder = null,
    summarizer = null,
    hostChatJson = null,
    getOwnerIds = null,
    onCoreUpdate = null,
    onImportantDate = null,
    enableTimers = false,
  } = options;

  let config = {
    enabled: true,
    scopeMode: 'session',
    summaryFrequency: 'standard',
    idleFlushMinutes: 15,
    maintenanceIntervalMs: 6 * 3600 * 1000,
    embeddingProvider: null,
    summaryProvider: null,
    semanticDedupThreshold: 0.90,
    enableAssertions: true,
    enableReactionFeedback: true,
    recall: {
      topK: 5,
      recentCount: 2,
      minScore: 0.54,
      minSemantic: 0.38,
      enableGraphBoost: true,
      enableFrozenCore: true,
      enableCsls: true,
      enableEvtGate: true,
      enableRrf: true,
      enableTimeIntent: true,
      maxPromptChars: 1800,
    },
    ...initialConfig,
    recall: {
      topK: 5,
      recentCount: 2,
      minScore: 0.54,
      minSemantic: 0.38,
      enableGraphBoost: true,
      enableFrozenCore: true,
      enableCsls: true,
      enableEvtGate: true,
      enableRrf: true,
      enableTimeIntent: true,
      maxPromptChars: 1800,
      ...(initialConfig.recall || {}),
    },
  };

  const store = new MemoryStore(dbPath);
  const graph = new MemoryGraph(store);
  const providers = createOpenAIProviders({
    embeddingConfig: config.embeddingProvider,
    summaryConfig: config.summaryProvider,
    hostChatJson,
  });

  const inFlightJobs = new Set();
  const inFlightSummaries = new Set();
  const closure = createConversationClosure();
  const summaryCircuit = createSummaryCircuitBreaker();
  const frozenCoreCache = createFrozenCoreCache();
  const correctionCascade = createCorrectionCascade({ store });
  const mutationLedger = createMutationLedger({ store });
  const tom = createTomDialectic({ store });
  const experiences = createExperienceLibrary({ store });
  const resilientEmbedder = wrapResilientEmbedder(
    typeof embedder === 'function' ? embedder : (text, cfg) => providers.embed(text, cfg)
  );
  const lastInjectedBySession = new Map(); // sessionKey -> string[]（供下轮 M35 用户反应反馈闭环）
  let idleTimer = null;
  let maintenanceTimer = null;

  function trackBackground(promise) {
    inFlightJobs.add(promise);
    promise.finally(() => inFlightJobs.delete(promise));
    return promise;
  }

  function hasSummarizerBackend() {
    return (
      typeof summarizer === 'function' ||
      typeof hostChatJson === 'function' ||
      Boolean(config.summaryProvider?.baseUrl && config.summaryProvider?.model)
    );
  }

  function startTimers() {
    if (!enableTimers) return;
    if (!idleTimer && config.idleFlushMinutes > 0) {
      idleTimer = setInterval(() => {
        if (!config.enabled || !hasSummarizerBackend()) return;
        const idleBefore = Date.now() - config.idleFlushMinutes * 60 * 1000;
        const sessions = store.listIdlePendingSessions(idleBefore);
        for (const s of sessions) {
          trackBackground(
            engine.summarizeNow({ personaId: s.personaId, sessionId: s.sessionId, auto: true }).catch((err) => {
              logger.warn?.('[memory-engine] idle summarize failed:', err?.message || err);
            })
          );
        }
      }, 60 * 1000);
      idleTimer.unref?.();
    }

    if (!maintenanceTimer && config.maintenanceIntervalMs > 0) {
      maintenanceTimer = setInterval(() => {
        trackBackground(
          Promise.resolve(engine.runMaintenance()).catch((err) => {
            logger.warn?.('[memory-engine] scheduled maintenance failed:', err?.message || err);
          })
        );
      }, config.maintenanceIntervalMs);
      maintenanceTimer.unref?.();
    }
  }

  function stopTimers() {
    if (idleTimer) {
      clearInterval(idleTimer);
      idleTimer = null;
    }
    if (maintenanceTimer) {
      clearInterval(maintenanceTimer);
      maintenanceTimer = null;
    }
  }

  const engine = {
    init() {
      store.init();
      const persisted = store.getMeta('config_json');
      if (persisted) {
        try {
          const saved = JSON.parse(persisted);
          // 宿主启动配置(baseP)为权威来源，防止旧持久化 config_json 反向覆盖云端/本机模型端点导致维度错配或向旧 URL 泄钥
          const mergeProvider = (baseP, savedP) => {
            if (baseP?.baseUrl && baseP?.model) {
              return { ...baseP };
            }
            if (!savedP) return baseP;
            const sameUrl = !savedP.baseUrl || !baseP?.baseUrl || String(savedP.baseUrl).replace(/\/+$/, '') === String(baseP.baseUrl).replace(/\/+$/, '');
            const merged = { ...(baseP || {}), ...savedP };
            if (!merged.apiKey || merged.apiKey === '***') {
              merged.apiKey = sameUrl ? (baseP?.apiKey ?? '') : '';
            }
            return merged;
          };
          config = {
            ...config,
            ...saved,
            embeddingProvider: mergeProvider(config.embeddingProvider, saved.embeddingProvider),
            summaryProvider: mergeProvider(config.summaryProvider, saved.summaryProvider),
            recall: {
              ...config.recall,
              ...(saved.recall || {}),
            },
          };
          providers.update({
            embeddingConfig: config.embeddingProvider,
            summaryConfig: config.summaryProvider,
          });
        } catch {}
      }
      startTimers();
    },

    getConfig() {
      return {
        ...config,
        embeddingProvider: config.embeddingProvider
          ? { ...config.embeddingProvider, apiKey: config.embeddingProvider.apiKey ? '***' : '' }
          : null,
        summaryProvider: config.summaryProvider
          ? { ...config.summaryProvider, apiKey: config.summaryProvider.apiKey ? '***' : '' }
          : null,
      };
    },

    updateConfig(patch = {}) {
      const mergeUpdatedProvider = (curP, patchP) => {
        if (patchP === undefined) return curP;
        if (!patchP) return null;
        const curUrl = String(curP?.baseUrl || '').trim().replace(/\/+$/, '');
        const nextUrl = String(patchP?.baseUrl ?? curUrl).trim().replace(/\/+$/, '');
        const urlChanged = Boolean(curUrl && nextUrl && curUrl !== nextUrl);
        // baseUrl 变更时绝不跨域名继承旧 apiKey，防止 SSRF 窃钥
        let nextKey;
        if (patchP?.apiKey === '***') {
          nextKey = urlChanged ? '' : (curP?.apiKey ?? '');
        } else if (patchP?.apiKey !== undefined) {
          nextKey = patchP.apiKey;
        } else {
          nextKey = urlChanged ? '' : (curP?.apiKey ?? '');
        }
        return {
          ...(curP || {}),
          ...patchP,
          apiKey: nextKey,
        };
      };

      const prevIdle = config.idleFlushMinutes;
      const prevMaint = config.maintenanceIntervalMs;
      const nextEmb = mergeUpdatedProvider(config.embeddingProvider, patch.embeddingProvider);
      const nextSum = mergeUpdatedProvider(config.summaryProvider, patch.summaryProvider);

      config = {
        ...config,
        ...patch,
        embeddingProvider: nextEmb,
        summaryProvider: nextSum,
        recall: {
          ...config.recall,
          ...(patch.recall || {}),
        },
      };

      providers.update({
        embeddingConfig: config.embeddingProvider,
        summaryConfig: config.summaryProvider,
      });

      if (enableTimers && (config.idleFlushMinutes !== prevIdle || config.maintenanceIntervalMs !== prevMaint)) {
        stopTimers();
        startTimers();
      }

      if (store.db) {
        const toPersist = {
          ...config,
          embeddingProvider: config.embeddingProvider
            ? { ...config.embeddingProvider, apiKey: undefined }
            : null,
          summaryProvider: config.summaryProvider
            ? { ...config.summaryProvider, apiKey: undefined }
            : null,
        };
        store.setMeta('config_json', JSON.stringify(toPersist));
      }
    },

    async close() {
      stopTimers();
      if (inFlightJobs.size > 0) {
        await Promise.allSettled(Array.from(inFlightJobs));
      }
      store.close();
    },

    async recall(input) {
      // M35：记忆提及后的下一轮用户反应反馈闭环（0ms 轻量判定，尴尬/否认自动切 avoid_unless_asked，感动则强化）
      const sessKey = `${input?.personaId || 'default'}::${input?.sessionId || 'global'}`;
      if (config.enableReactionFeedback !== false && input?.mode === 'chat' && input?.query) {
        const prevIds = lastInjectedBySession.get(sessKey);
        if (prevIds?.length) {
          const rx = classifyMemoryReaction(input.query);
          if (rx.action === 'downgrade_avoid') {
            store.setMentionPolicy(prevIds, 'avoid_unless_asked', { strengthDelta: -0.18 });
          } else if (rx.action === 'reinforce') {
            store.markRecalled(prevIds, Date.now(), { reinforce: true });
          }
        }
      }
      const res = await executeRecall({
        store,
        graph,
        tom,
        providers,
        customEmbedder: resilientEmbedder || embedder,
        frozenCoreCache,
        config,
        input,
        logger,
      });
      if (input?.mode === 'chat') {
        const dynIds = (res.recalled || []).filter((m) => m.layer === 'dynamic').map((m) => m.id);
        if (dynIds.length) {
          lastInjectedBySession.set(sessKey, dynIds.slice(0, 5));
          if (lastInjectedBySession.size > 128) {
            lastInjectedBySession.delete(lastInjectedBySession.keys().next().value);
          }
        } else {
          lastInjectedBySession.delete(sessKey);
        }
      }
      return res;
    },

    previewCorrection(input) {
      return correctionCascade.preview(input);
    },

    applyCorrection(input) {
      const res = correctionCascade.apply(input);
      if (res?.ok) {
        frozenCoreCache.invalidate();
        try {
          mutationLedger.record({
            kind: 'correction',
            summary: `两步纠错(${res.actionType})：归档 ${res.archivedCount} 条${res.createdMemoryId ? '并写入新事实' : ''}`,
            beforeRows: Array.isArray(res.beforeRows) ? res.beforeRows : [],
            afterIds: res.createdMemoryId ? [res.createdMemoryId] : [],
          });
        } catch {}
        // 为纠错产生的新事实异步补齐向量，避免后续仅靠字面召回
        if (res.createdMemoryId && res.createdContent) {
          const embedFn = typeof resilientEmbedder === 'function'
            ? resilientEmbedder
            : (typeof embedder === 'function' ? embedder : (text) => providers.embed(text, config.embeddingProvider));
          if (typeof embedFn === 'function') {
            trackBackground(
              Promise.resolve(embedFn(res.createdContent, config.embeddingProvider))
                .then((vec) => {
                  if (vec && vec.length) {
                    store.upsertVector(res.createdMemoryId, vec, config.embeddingProvider?.model || 'custom');
                  }
                })
                .catch(() => {})
            );
          }
        }
      }
      return res;
    },

    runHealthClinic({ dryRun = true } = {}) {
      return runMemoryHealthClinic({
        store,
        ledger: mutationLedger,
        expectedEmbeddingModel: config.embeddingProvider?.model || '',
        dryRun,
      });
    },

    listMutations(limit = 30) {
      return mutationLedger.list(limit);
    },

    rollbackMutation(mutationId, opts = {}) {
      const res = mutationLedger.rollback(mutationId, opts);
      if (res?.ok) frozenCoreCache.invalidate();
      return res;
    },

    exportJsonl({ personaId = 'default' } = {}) {
      return exportMemoriesJsonl(store, { personaId });
    },

    importJsonl(jsonlText, { personaId = 'default' } = {}) {
      const res = importMemoriesJsonl(store, jsonlText, { personaId });
      frozenCoreCache.invalidate();
      return res;
    },

    importChatText({ rawText = '', personaId = 'default', channel = 'qq', sessionId = 'global', userId = null } = {}) {
      const parsed = parseChatHistoryChunks(rawText);
      let buffered = 0;
      const baseTs = Date.now();
      for (let ci = 0; ci < parsed.chunks.length; ci++) {
        for (let mi = 0; mi < parsed.chunks[ci].length; mi++) {
          const msg = parsed.chunks[ci][mi];
          store.appendTurn({
            personaId,
            channel,
            sessionId,
            userId: msg.role === 'user' ? userId : null,
            role: msg.role,
            content: msg.content,
            createdAt: msg.ts || (baseTs + ci * 1000 + mi),
          });
          buffered += 1;
        }
      }
      return { ok: true, totalMessages: parsed.totalMessages, chunks: parsed.chunks.length, buffered };
    },

    upsertAssertion(input) {
      return store.upsertAssertion(input);
    },

    listAssertions(filter) {
      return store.listAssertions(filter);
    },

    discardRecentTurn(input) {
      return store.discardRecentTurn(input);
    },

    getPersonWeight({ personaId = 'default', userId } = {}) {
      const ownerIds = typeof getOwnerIds === 'function' ? (getOwnerIds() || []) : [];
      const bare = String(userId || '').replace(/^[^:]+:/, '');
      const isOwner = Boolean(bare && ownerIds.map(String).includes(bare));
      const stats = store.getPersonMemoryStats({ personaId, userId });
      return computePersonWeight({ ...stats, isOwner });
    },

    ingestTurn(input) {
      if (!config.enabled) {
        return { buffered: false, triggeredSummary: false };
      }
      const personaId = input.personaId || 'default';
      const channel = input.channel || 'qq';
      const sessionId = input.sessionId || 'global';
      const userId = input.userId ?? null;
      const ts = input.timestamp ?? Date.now();

      if (input.userText) {
        store.appendTurn({
          personaId,
          channel,
          sessionId,
          userId,
          role: 'user',
          content: input.userText,
          createdAt: ts,
        });
        if (userId) {
          try {
            tom.observeText({ personaId, userId, sessionId, text: input.userText, at: ts });
          } catch {}
        }
      }
      if (input.assistantText) {
        store.appendTurn({
          personaId,
          channel,
          sessionId,
          userId,
          role: 'assistant',
          content: input.assistantText,
          createdAt: ts + 1,
        });
      }

      const threshold = SUMMARY_TURN_THRESHOLDS[config.summaryFrequency] ?? 10;
      const pendingCount = store.countPendingTurns({ personaId, sessionId });
      const ownerIds = typeof getOwnerIds === 'function' ? (getOwnerIds() || []) : [];
      const rawUid = String(userId || '').replace(/^[^:]+:/, '');
      const isOwner = Boolean(rawUid && ownerIds.map(String).includes(rawUid));
      const isPrivate = !String(sessionId).includes('group');
      const turnScore = scoreTurnImportance({
        text: input.userText || '',
        isOwner,
        isPrivate,
        hasMedia: Boolean(input.hasMedia),
      });
      const closureKey = `${personaId}::${sessionId}`;
      const closureVerdict = closure.shouldClose({ sessionKey: closureKey, text: input.userText || '', at: ts });
      closure.touch(closureKey, ts);

      let triggeredSummary = false;
      const shouldFlushByClosure = closureVerdict.close && closureVerdict.reason === 'explicit-farewell' && pendingCount >= 2;
      const shouldFlushByHighValue = turnScore.score >= 82 && pendingCount >= 4;

      if ((pendingCount >= threshold || shouldFlushByClosure || shouldFlushByHighValue) && hasSummarizerBackend()) {
        triggeredSummary = true;
        if (shouldFlushByClosure) closure.closed(closureKey, ts);
        trackBackground(
          engine.summarizeNow({ personaId, sessionId, auto: true }).catch((err) => {
            logger.warn?.('[memory-engine] async summarize failed:', err?.message || err);
          })
        );
      }

      return {
        buffered: true,
        triggeredSummary,
        turnScore: turnScore.score,
        turnSignals: turnScore.signals,
        closureReason: closureVerdict.reason,
      };
    },

    async summarizeNow(filter = {}) {
      const personaId = filter.personaId || 'default';
      const sessionKey = `${personaId}::${filter.sessionId || '*'}`;
      const wildcardKey = `${personaId}::*`;
      if (
        inFlightSummaries.has(sessionKey) ||
        inFlightSummaries.has(wildcardKey) ||
        (!filter.sessionId && Array.from(inFlightSummaries).some((k) => k.startsWith(`${personaId}::`)))
      ) {
        return { processedTurns: 0, createdMemories: 0, skippedDuplicates: 0, extractedEdges: 0, skippedReason: 'busy' };
      }
      if (!filter.force && summaryCircuit.isOpen()) {
        return { processedTurns: 0, createdMemories: 0, skippedDuplicates: 0, extractedEdges: 0, skippedReason: 'circuit_open' };
      }
      if (filter.auto === true && !filter.force && filter.sessionId && typeof store.getPendingTurns === 'function') {
        const pendingPreview = store.getPendingTurns({ personaId, sessionId: filter.sessionId, limit: 40 });
        if (pendingPreview.length) {
          const worth = evaluateSummaryWorthiness(pendingPreview);
          if (worth.decision === 'skip_chatter') {
            store.markTurnsSummarized(pendingPreview.map((t) => t.id));
            return { processedTurns: 0, createdMemories: 0, skippedDuplicates: 0, extractedEdges: 0, skippedReason: worth.reason };
          }
        }
      }
      inFlightSummaries.add(sessionKey);
      try {
        const res = await runSummarization({
          store,
          graph,
          providers,
          customSummarizer: summarizer,
          customEmbedder: resilientEmbedder || embedder,
          getOwnerIds,
          onCoreUpdate,
          onImportantDate,
          config,
          personaId,
          sessionId: filter.sessionId,
          logger,
        });
        summaryCircuit.recordSuccess();
        return res;
      } catch (err) {
        const cb = summaryCircuit.recordError(err);
        if (cb?.tripped) {
          logger.warn?.(`[memory-engine] 总结模型连续瞬态故障，全局熔断冷却 ${Math.round(cb.cooldownMs / 60000)} 分钟`);
        }
        throw err;
      } finally {
        inFlightSummaries.delete(sessionKey);
      }
    },

    async upsertMemory(input) {
      const prev = input.id ? store.getMemoryById(input.id) : null;
      const saved = store.upsertMemory(input);
      if (saved.layer === 'pinned' || prev?.layer === 'pinned') {
        frozenCoreCache.invalidate();
      }
      if (input.vector && input.vector.length) {
        store.upsertVector(saved.id, input.vector, input.vectorModel || config.embeddingProvider?.model || 'manual');
      } else if (saved.layer === 'dynamic') {
        const contentUnchanged = Boolean(prev && prev.content === saved.content);
        const alreadyHasVec = contentUnchanged && store.getVectorsByIds([saved.id]).has(saved.id);
        if (!alreadyHasVec) {
          const embedFn =
            resilientEmbedder ||
            (typeof embedder === 'function'
              ? embedder
              : (text) => providers.embed(text, config.embeddingProvider));
          try {
            const vec = await embedFn(saved.content, config.embeddingProvider);
            if (vec && vec.length) {
              store.upsertVector(saved.id, vec, config.embeddingProvider?.model || 'custom');
            }
          } catch (err) {
            logger.warn?.('[memory-engine] embed on upsert failed:', err?.message || err);
          }
        }
      }
      if (saved?.id && saved?.content && typeof store.linkMedia === 'function') {
        const mediaIds = extractMediaIdsFromText(saved.content);
        if (mediaIds.length) {
          const scopeId = saved.sessionId && (saved.sessionId.includes('private') || saved.sessionId.includes('group'))
            ? (saved.userId ? `private:${String(saved.userId).replace(/^[^:]+:/, '')}` : 'global')
            : 'global';
          for (const mid of mediaIds) {
            try {
              store.linkMedia({
                personaId: saved.personaId || 'default',
                mediaId: mid,
                memoryId: saved.id,
                relation: 'attached_in',
                scopeId,
              });
            } catch {}
          }
        }
      }
      return saved;
    },

    async linkMediaToEntity({
      personaId = 'default',
      mediaId = '',
      entityName = '',
      entityType = 'topic',
      aliases = [],
      scopeId = 'global',
      relation = 'depicts',
    } = {}) {
      const cleanName = String(entityName || '').trim();
      const mid = String(mediaId || '').trim().toLowerCase();
      if (!mid || !cleanName) return { ok: false };
      let embedding = null;
      const embedFn = typeof resilientEmbedder === 'function'
        ? resilientEmbedder
        : (typeof embedder === 'function' ? embedder : (text) => providers?.embed?.(text, config.embeddingProvider));
      if (typeof embedFn === 'function') {
        try {
          const vec = await embedFn(cleanName, config.embeddingProvider);
          if (vec && vec.length) embedding = vec;
        } catch {}
      }
      const entityId = graph.upsertEntity({ personaId, name: cleanName, entityType, aliases, embedding });
      if (!entityId) return { ok: false };
      store.linkMedia({ personaId, mediaId: mid, entityId, relation, scopeId });
      return { ok: true, entityId, mediaId: mid };
    },

    linkMedia(input) {
      return store.linkMedia(input);
    },

    findLinkedMediaIds(input) {
      return store.findLinkedMediaIds(input);
    },

    deleteMediaLinks(mediaId) {
      return store.deleteMediaLinks(mediaId);
    },

    findDuplicateByHash(personaId, content, layer = null) {
      return store.findDuplicateByHash(personaId, content, layer);
    },

    addRelation(input) {
      return graph.addRelation(input);
    },

    upsertEntityEmbedding(input) {
      return graph.upsertEntityEmbedding(input);
    },

    searchFtsBm25(input) {
      return store.searchFtsBm25(input);
    },

    supersedeMemory(oldId, newId, opts) {
      frozenCoreCache.invalidate();
      return store.supersedeMemory(oldId, newId, opts);
    },

    upsertMemoryLink(input) {
      return store.upsertMemoryLink(input);
    },

    recordTomBelief(input) {
      return tom.recordBelief(input);
    },

    listTomBeliefs(filter) {
      return tom.listBeliefs(filter);
    },

    predictCalibrate(input) {
      return tom.predictCalibrate(input);
    },

    listMemScenes(filter) {
      return listMemScenes(store, filter);
    },

    recordExperience(input) {
      return experiences.recordExperience(input);
    },

    recordExperienceOutcome(id, opts) {
      return experiences.recordOutcome(id, opts);
    },

    recallExperiences(filter) {
      return experiences.recallExperiences(filter);
    },

    listExperiences(filter) {
      return experiences.listExperiences(filter);
    },

    async runDreamCycle(opts = {}) {
      const weightCache = new Map();
      const defaultRelationWeight = (row) => {
        if (!row?.user_id) return 1;
        const k = `${row.persona_id || 'default'}::${row.user_id}`;
        if (!weightCache.has(k)) {
          weightCache.set(k, engine.getPersonWeight({ personaId: row.persona_id || 'default', userId: row.user_id }).decayMultiplier);
        }
        return weightCache.get(k);
      };
      const res = await runDreamCycle({
        store,
        tom,
        ledger: mutationLedger,
        getRelationWeight: opts.getRelationWeight || defaultRelationWeight,
        ...opts,
      });
      if (!opts.dryRun) frozenCoreCache.invalidate();
      return res;
    },

    deleteMemory(id, opts) {
      frozenCoreCache.invalidate();
      return store.deleteMemory(id, opts);
    },

    purgeUserMemories(opts) {
      frozenCoreCache.invalidate();
      return store.purgeUserMemories(opts);
    },

    listMemories(filter) {
      return store.listMemories(filter);
    },

    importLegacyPinned(entries) {
      return store.importLegacyPinned(entries);
    },

    getGraph(filter) {
      return graph.getGraph(filter);
    },

    getRecallTraces(filter) {
      return store.getRecallTraces(filter);
    },

    getHealthStatus() {
      return store.getHealthStatus(config.embeddingProvider?.model || null);
    },

    async runMaintenance(opts = {}) {
      const weightCache = new Map();
      const defaultRelationWeight = (row) => {
        if (!row?.user_id) return 1;
        const k = `${row.persona_id || 'default'}::${row.user_id}`;
        if (!weightCache.has(k)) {
          weightCache.set(k, engine.getPersonWeight({ personaId: row.persona_id || 'default', userId: row.user_id }).decayMultiplier);
        }
        return weightCache.get(k);
      };
      return runLifecycleMaintenance({
        store,
        getRelationWeight: opts.getRelationWeight || defaultRelationWeight,
        ...opts,
      });
    },

    createReadGrant(input) {
      return store.createReadGrant(input);
    },

    listReadGrants() {
      return store.listReadGrants();
    },

    revokeReadGrant(grantId) {
      return store.revokeReadGrant(grantId);
    },

    verifyReadGrant(token, personaId) {
      return store.verifyReadGrant(token, personaId);
    },
  };

  return engine;
}
