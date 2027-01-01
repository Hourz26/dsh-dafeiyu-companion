import { createMemoryEngine } from './index.mjs';
import { normalizeUserId } from '../shared/vector-text.mjs';

function safeDecodeParam(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

/**
 * 唯一粘合层：将 dsh-dafeiyu-companion 的渠道会话、旧记忆与 HTTP 面板路由桥接到独立记忆引擎。
 * 未来若拆分为独立 DSH 插件，只需替换本文件。
 */
export function createCompanionMemoryAdapter({
  dbPath,
  config = {},
  logger = console,
  embedder = null,
  summarizer = null,
  hostChatJson = null,
  getOwnerIds = null,
  onCoreUpdate = null,
  onImportantDate = null,
  enableTimers = true,
}) {
  const engine = createMemoryEngine({
    dbPath,
    config,
    logger,
    embedder,
    summarizer,
    hostChatJson,
    getOwnerIds,
    onCoreUpdate,
    onImportantDate,
    enableTimers,
  });

  engine.init();

  function normalizeScope(ctx = {}) {
    const channel = ctx.channel || 'qq';
    const personaId = ctx.personaId || 'default';
    const sessionId = ctx.sessionId || `${channel}:global`;
    const userId = ctx.userId ? normalizeUserId(channel, ctx.userId) : null;
    return { channel, personaId, sessionId, userId };
  }

  return {
    engine,

    /**
     * 幂等导入大肥鱼原有的静态记忆（每条字符串或对象都会进入 pinned 永不衰减层）
     */
    migrateLegacyMemories(legacyItems = [], personaId = 'default') {
      const normalized = legacyItems
        .map((item) => {
          if (typeof item === 'string') {
            return { personaId, sessionId: 'global', content: item, memoryType: 'core_rule' };
          }
          return {
            personaId: item.personaId || personaId,
            sessionId: item.sessionId || 'global',
            userId: item.userId ?? null,
            content: item.content || item.text || '',
            memoryType: item.memoryType || 'core_rule',
          };
        })
        .filter((x) => x.content && x.content.trim());
      return engine.importLegacyPinned(normalized);
    },

    /**
     * 幂等同步单条大肥鱼核心记忆到 pinned 层（同 label 更新时替换旧值，不残留过期副本）
     */
    async syncCoreMemory({ label, content, personaId = 'default', channel = 'qq', userId = null } = {}) {
      const cleanLabel = String(label || '').trim();
      const cleanContent = String(content || '').trim();
      if (!cleanLabel || !cleanContent) return null;
      const fullText = `${cleanLabel}：${cleanContent}`;
      const prefix = `${cleanLabel}：`;
      const existingPinned = engine.listMemories({ personaId, layer: 'pinned', limit: 500 }).items || [];
      let matchedExisting = null;
      for (const p of existingPinned) {
        if (p.content === fullText) {
          matchedExisting = p;
        } else if (String(p.content || '').startsWith(prefix)) {
          if (!matchedExisting) {
            matchedExisting = p;
          } else {
            engine.deleteMemory(p.id, { hardDelete: true });
          }
        }
      }
      if (matchedExisting && matchedExisting.content === fullText) return matchedExisting;
      return engine.upsertMemory({
        id: matchedExisting?.id,
        layer: 'pinned',
        memoryType: 'core_rule',
        personaId,
        channel,
        sessionId: 'global',
        userId: userId ? (String(userId).includes(':') ? String(userId) : `${channel}:${userId}`) : null,
        content: fullText,
        importance: 1.0,
        isLocked: true,
      });
    },

    /**
     * 在 lib/chat-pipeline.mjs 发给模型前调用，返回可直接拼入系统提示词的 promptBlock
     */
    async beforeReply({ personaId, channel, sessionId, userId, mergedUserText, extraSessionIds = [], groupUserIsolation = false, includePinned = true, emotionScoreBonus = null, mediaScopeId = '' }) {
      const scope = normalizeScope({ personaId, channel, sessionId, userId });
      const mergedExtra = Array.from(new Set([...(extraSessionIds || []), 'bot:self']));
      return engine.recall({
        ...scope,
        query: mergedUserText || '',
        extraSessionIds: mergedExtra,
        groupUserIsolation,
        includePinned,
        emotionScoreBonus,
        mediaScopeId: mediaScopeId || 'global',
        mode: 'chat',
      });
    },

    discardRecentTurn({ personaId = 'default', channel = 'qq', sessionId, text = '' } = {}) {
      const scope = normalizeScope({ personaId, channel, sessionId });
      return engine.discardRecentTurn({ personaId: scope.personaId, sessionId: scope.sessionId, text });
    },

    getPersonWeight({ personaId = 'default', channel = 'qq', userId } = {}) {
      const scope = normalizeScope({ personaId, channel, userId });
      return engine.getPersonWeight({ personaId: scope.personaId, userId: scope.userId });
    },

    previewCorrection({ personaId = 'default', channel = 'qq', sessionId = '', userId = null, targetQuery = '', newFact = '', instruction = '' } = {}) {
      const scope = normalizeScope({ personaId, channel, sessionId, userId });
      return engine.previewCorrection({ ...scope, targetQuery, newFact, instruction });
    },

    applyCorrection({ planToken, personaId = 'default', channel = 'qq', sessionId = '' } = {}) {
      const scope = normalizeScope({ personaId, channel, sessionId });
      return engine.applyCorrection({ planToken, personaId: scope.personaId, sessionId: scope.sessionId });
    },

    listAssertions({ personaId = 'default', channel = 'qq', userId = null, dimension = null, includeHistorical = false, limit = 50 } = {}) {
      const scope = normalizeScope({ personaId, channel, userId });
      return engine.listAssertions({ personaId: scope.personaId, userId: scope.userId, dimension, includeHistorical, limit });
    },

    runHealthClinic(opts = {}) {
      return engine.runHealthClinic(opts);
    },

    listMutations(limit = 30) {
      return engine.listMutations(limit);
    },

    rollbackMutation(mutationId, opts = {}) {
      return engine.rollbackMutation(mutationId, opts);
    },

    exportJsonl(opts = {}) {
      return engine.exportJsonl(opts);
    },

    importJsonl(jsonlText, opts = {}) {
      return engine.importJsonl(jsonlText, opts);
    },

    importChatText(opts = {}) {
      return engine.importChatText(opts);
    },

    async runDreamCycle(opts = {}) {
      return engine.runDreamCycle(opts);
    },

    listMemScenes(filter = {}) {
      return engine.listMemScenes(filter);
    },

    listTomBeliefs(filter = {}) {
      return engine.listTomBeliefs(filter);
    },

    recordTomBelief(input = {}) {
      return engine.recordTomBelief(input);
    },

    recordExperience(input = {}) {
      return engine.recordExperience(input);
    },

    recordExperienceOutcome(id, opts = {}) {
      return engine.recordExperienceOutcome(id, opts);
    },

    recallExperiences(filter = {}) {
      return engine.recallExperiences(filter);
    },

    listExperiences(filter = {}) {
      return engine.listExperiences(filter);
    },

    async linkMediaToEntity(input = {}) {
      return engine.linkMediaToEntity(input);
    },

    linkMedia(input = {}) {
      return engine.linkMedia(input);
    },

    findLinkedMediaIds(input = {}) {
      return engine.findLinkedMediaIds(input);
    },

    deleteMediaLinks(mediaId) {
      return engine.deleteMediaLinks(mediaId);
    },

    /**
     * 在 lib/chat-pipeline.mjs 每轮串行队列收尾后调用（纯同步缓冲，后台异步总结）
     */
    afterReply({ personaId, channel, sessionId, userId, mergedUserText, assistantReply }) {
      const scope = normalizeScope({ personaId, channel, sessionId, userId });
      return engine.ingestTurn({
        ...scope,
        userText: mergedUserText || '',
        assistantText: assistantReply || '',
      });
    },

    /**
     * 供大肥鱼 HTTP 服务器直接挂载的 REST 路由处理器（前缀默认 /api/memory）
     * 返回 { status, body } 或 null（非记忆路由）
     */
    async handleApiRequest({ method, pathname, query = {}, body = {}, headers = {}, prefix = '/api/memory' }) {
      if (!pathname || !pathname.startsWith(prefix)) return null;
      const subPath = pathname.slice(prefix.length) || '/';
      const upperMethod = String(method || 'GET').toUpperCase();

      // 外部只读授权校验（带 X-Memory-Grant-Token 时仅允许只读接口，且强制锁定到被授权 persona）
      const grantToken = headers['x-memory-grant-token'] || headers['X-Memory-Grant-Token'];
      let lockedPersonaId = null;
      if (grantToken) {
        const targetPersona = query.personaId || body.personaId || 'default';
        if (!engine.verifyReadGrant(grantToken, targetPersona)) {
          return { status: 403, body: { error: 'Invalid or revoked read grant token' } };
        }
        if (subPath === '/grants' || subPath.startsWith('/grants/') || subPath === '/config') {
          return { status: 403, body: { error: 'Read-only grant cannot access grants or config endpoints' } };
        }
        if (upperMethod !== 'GET' && subPath !== '/recall-test') {
          return { status: 403, body: { error: 'Read-only grant cannot mutate memories' } };
        }
        lockedPersonaId = targetPersona;
      }

      try {
        if (upperMethod === 'GET' && subPath === '/health') {
          return { status: 200, body: engine.getHealthStatus() };
        }
        if (upperMethod === 'GET' && subPath === '/config') {
          return { status: 200, body: engine.getConfig() };
        }
        if (upperMethod === 'PUT' && subPath === '/config') {
          engine.updateConfig(body || {});
          return { status: 200, body: engine.getConfig() };
        }
        if (upperMethod === 'GET' && subPath === '/items') {
          return {
            status: 200,
            body: engine.listMemories({
              personaId: lockedPersonaId ?? query.personaId,
              sessionId: query.sessionId,
              channel: query.channel,
              sourceGroup: query.sourceGroup,
              clarity: query.clarity,
              layer: query.layer,
              memoryType: query.memoryType,
              status: query.status,
              keyword: query.keyword,
              includeFacets: query.includeFacets === '1' || query.includeFacets === 'true',
              limit: query.limit ? Number(query.limit) : 50,
              offset: query.offset ? Number(query.offset) : 0,
            }),
          };
        }
        if (upperMethod === 'POST' && subPath === '/items') {
          const saved = await engine.upsertMemory(body || {});
          return { status: 200, body: saved };
        }
        if (upperMethod === 'DELETE' && subPath.startsWith('/items/')) {
          const id = safeDecodeParam(subPath.slice('/items/'.length));
          if (!id) return { status: 400, body: { error: 'Invalid memory item id encoding' } };
          return { status: 200, body: engine.deleteMemory(id, { hardDelete: query.soft !== '1' }) };
        }
        if (upperMethod === 'POST' && subPath === '/recall-test') {
          const res = await engine.recall({
            personaId: lockedPersonaId ?? (body.personaId || 'default'),
            channel: body.channel || 'qq',
            sessionId: body.sessionId || 'global',
            userId: body.userId ?? null,
            query: body.query || '',
            mode: 'test',
          });
          const { queryVector: _qv, ...safeRes } = res || {};
          return { status: 200, body: safeRes };
        }
        if (upperMethod === 'POST' && subPath === '/summarize') {
          const res = await engine.summarizeNow({
            personaId: body.personaId || 'default',
            sessionId: body.sessionId,
          });
          return { status: 200, body: res };
        }
        if (upperMethod === 'POST' && subPath === '/maintenance') {
          const res = await engine.runMaintenance({ dryRun: Boolean(body.dryRun) });
          return { status: 200, body: res };
        }
        if (upperMethod === 'POST' && subPath === '/dream') {
          const res = await engine.runDreamCycle({
            personaId: body.personaId || 'default',
            dryRun: Boolean(body.dryRun),
          });
          return { status: 200, body: res };
        }
        if (upperMethod === 'GET' && subPath === '/scenes') {
          return {
            status: 200,
            body: {
              scenes: engine.listMemScenes({
                personaId: lockedPersonaId ?? (query.personaId || 'default'),
                limit: query.limit ? Number(query.limit) : 20,
              }),
            },
          };
        }
        if (upperMethod === 'GET' && subPath === '/tom') {
          return {
            status: 200,
            body: {
              beliefs: engine.listTomBeliefs({
                personaId: lockedPersonaId ?? (query.personaId || 'default'),
                userId: query.userId || null,
                activeOnly: query.all !== '1',
                limit: query.limit ? Number(query.limit) : 20,
              }),
            },
          };
        }
        if (upperMethod === 'GET' && subPath === '/experiences') {
          return {
            status: 200,
            body: {
              experiences: engine.listExperiences({
                personaId: lockedPersonaId ?? (query.personaId || 'default'),
                domain: query.domain || '',
                includeRetired: query.all === '1',
                limit: query.limit ? Number(query.limit) : 30,
              }),
            },
          };
        }
        if (upperMethod === 'POST' && subPath === '/experiences') {
          const res = engine.recordExperience({
            personaId: body.personaId || 'default',
            domain: body.domain || 'general',
            triggerCue: body.triggerCue || '',
            lesson: body.lesson || '',
          });
          return { status: res.ok ? 200 : 400, body: res };
        }
        if (upperMethod === 'GET' && subPath === '/graph') {
          return {
            status: 200,
            body: engine.getGraph({
              personaId: lockedPersonaId ?? (query.personaId || 'default'),
              maxNodes: query.maxNodes ? Number(query.maxNodes) : 120,
            }),
          };
        }
        if (upperMethod === 'GET' && subPath === '/traces') {
          return {
            status: 200,
            body: {
              traces: engine.getRecallTraces({
                personaId: lockedPersonaId ?? query.personaId,
                sessionId: query.sessionId,
                limit: query.limit ? Number(query.limit) : 30,
              }),
            },
          };
        }
        if (upperMethod === 'GET' && subPath === '/grants') {
          return { status: 200, body: { grants: engine.listReadGrants() } };
        }
        if (upperMethod === 'POST' && subPath === '/grants') {
          const res = engine.createReadGrant({
            grantee: body.grantee || 'external',
            allowedPersonas: Array.isArray(body.allowedPersonas) ? body.allowedPersonas : ['*'],
          });
          return { status: 200, body: res };
        }
        if (upperMethod === 'DELETE' && subPath.startsWith('/grants/')) {
          const grantId = safeDecodeParam(subPath.slice('/grants/'.length));
          if (!grantId) return { status: 400, body: { error: 'Invalid grant id encoding' } };
          return { status: 200, body: { revoked: engine.revokeReadGrant(grantId) } };
        }

        return { status: 404, body: { error: `Unknown memory endpoint: ${upperMethod} ${subPath}` } };
      } catch (err) {
        logger.error?.('[memory-adapter] API error:', err?.message || err);
        return { status: 500, body: { error: err?.message || 'Internal memory error' } };
      }
    },

    async close() {
      await engine.close();
    },
  };
}
