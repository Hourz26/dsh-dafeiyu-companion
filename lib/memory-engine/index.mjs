import { MemoryStore } from './store.mjs';
import { createOpenAIProviders } from './providers.mjs';
import { MemoryGraph } from './graph.mjs';
import { runSummarization } from './summarizer.mjs';
import { runLifecycleMaintenance } from './lifecycle.mjs';
import { executeRecall } from './retriever.mjs';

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
    recall: {
      topK: 5,
      recentCount: 2,
      minScore: 0.54,
      minSemantic: 0.38,
      enableGraphBoost: true,
      maxPromptChars: 1800,
    },
    ...initialConfig,
    recall: {
      topK: 5,
      recentCount: 2,
      minScore: 0.54,
      minSemantic: 0.38,
      enableGraphBoost: true,
      maxPromptChars: 1800,
      ...(initialConfig.recall || {}),
    },
  };

  const store = new MemoryStore(dbPath);
  const graph = new MemoryGraph(store);
  const providers = createOpenAIProviders({
    embeddingConfig: config.embeddingProvider,
    summaryConfig: config.summaryProvider,
  });

  const inFlightJobs = new Set();
  const inFlightSummaries = new Set();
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
            engine.summarizeNow({ personaId: s.personaId, sessionId: s.sessionId }).catch((err) => {
              logger.warn?.('[memory-engine] idle summarize failed:', err?.message || err);
            })
          );
        }
      }, 60 * 1000);
      idleTimer.unref?.();
    }

    if (!maintenanceTimer && config.maintenanceIntervalMs > 0) {
      maintenanceTimer = setInterval(() => {
        try {
          runLifecycleMaintenance({ store });
        } catch (err) {
          logger.warn?.('[memory-engine] scheduled maintenance failed:', err?.message || err);
        }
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
          const mergeProvider = (baseP, savedP) => {
            if (!savedP) return baseP;
            const merged = { ...(baseP || {}), ...savedP };
            if (!merged.apiKey || merged.apiKey === '***') {
              merged.apiKey = baseP?.apiKey ?? '';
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
      const nextEmb =
        patch.embeddingProvider !== undefined
          ? {
              ...(config.embeddingProvider || {}),
              ...patch.embeddingProvider,
              apiKey:
                patch.embeddingProvider?.apiKey === '***'
                  ? config.embeddingProvider?.apiKey
                  : patch.embeddingProvider?.apiKey ?? config.embeddingProvider?.apiKey,
            }
          : config.embeddingProvider;

      const nextSum =
        patch.summaryProvider !== undefined
          ? {
              ...(config.summaryProvider || {}),
              ...patch.summaryProvider,
              apiKey:
                patch.summaryProvider?.apiKey === '***'
                  ? config.summaryProvider?.apiKey
                  : patch.summaryProvider?.apiKey ?? config.summaryProvider?.apiKey,
            }
          : config.summaryProvider;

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
      return executeRecall({
        store,
        graph,
        providers,
        customEmbedder: embedder,
        config,
        input,
        logger,
      });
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
      let triggeredSummary = false;

      if (pendingCount >= threshold && hasSummarizerBackend()) {
        triggeredSummary = true;
        trackBackground(
          engine.summarizeNow({ personaId, sessionId }).catch((err) => {
            logger.warn?.('[memory-engine] async summarize failed:', err?.message || err);
          })
        );
      }

      return { buffered: true, triggeredSummary };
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
      inFlightSummaries.add(sessionKey);
      try {
        return await runSummarization({
          store,
          graph,
          providers,
          customSummarizer: summarizer,
          customEmbedder: embedder,
          getOwnerIds,
          onCoreUpdate,
          onImportantDate,
          config,
          personaId,
          sessionId: filter.sessionId,
          logger,
        });
      } finally {
        inFlightSummaries.delete(sessionKey);
      }
    },

    async upsertMemory(input) {
      const prev = input.id ? store.getMemoryById(input.id) : null;
      const saved = store.upsertMemory(input);
      if (input.vector && input.vector.length) {
        store.upsertVector(saved.id, input.vector, input.vectorModel || config.embeddingProvider?.model || 'manual');
      } else if (saved.layer === 'dynamic') {
        const contentUnchanged = Boolean(prev && prev.content === saved.content);
        const alreadyHasVec = contentUnchanged && store.getVectorsByIds([saved.id]).has(saved.id);
        if (!alreadyHasVec) {
          const embedFn =
            typeof embedder === 'function'
              ? embedder
              : (text) => providers.embed(text, config.embeddingProvider);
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
      return saved;
    },

    findDuplicateByHash(personaId, content, layer = null) {
      return store.findDuplicateByHash(personaId, content, layer);
    },

    addRelation(input) {
      return graph.addRelation(input);
    },

    deleteMemory(id, opts) {
      return store.deleteMemory(id, opts);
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
      return runLifecycleMaintenance({ store, ...opts });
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
