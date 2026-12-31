import { createLearningEngine } from './index.mjs';

function safeDecodeParam(raw) {
  try { return decodeURIComponent(raw); } catch { return null; }
}

function clampLimit(raw, fallback = 120, max = 500) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.max(1, Math.min(max, Math.round(n)));
}

export function createCompanionLearningAdapter({
  dbPath,
  config = {},
  llmJson = null,
  hostChatJson = null,
  antiBrainwashGate = null,
  embedder = null,
  logger = console,
  enableTimers = false,
  getLegacyCards = null,
} = {}) {
  const engine = createLearningEngine({ dbPath, config, llmJson, hostChatJson, antiBrainwashGate, embedder, logger, enableTimers });

  function buildScopeId({ chatType = 'private', targetId = '', scopeId = '' } = {}) {
    if (scopeId) return scopeId;
    if (chatType === 'group' && targetId) return `group:${targetId}`;
    if (targetId) return `private:${targetId}`;
    return 'global';
  }

  function ingestMessage({ channel = 'qq', chatType = 'private', targetId = '', scopeId = '', userId = '', userName = '', role = 'user', content = '' }) {
    const sc = buildScopeId({ chatType, targetId, scopeId });
    return engine.ingestMessage({ channel, scopeId: sc, userId, userName, role, content });
  }

  function beforeReply({ chatType = 'private', targetId = '', scopeId = '', userId = '', query = '', recordUse = true, queryVector = null } = {}) {
    const sc = buildScopeId({ chatType, targetId, scopeId });
    return engine.buildPromptInjection({ query, scopeId: sc, userId, recordUse, queryVector });
  }

  async function beforeReplyAsync({ chatType = 'private', targetId = '', scopeId = '', userId = '', query = '', recordUse = true, queryVector = null } = {}) {
    const sc = buildScopeId({ chatType, targetId, scopeId });
    return engine.buildPromptInjectionAsync({ query, scopeId: sc, userId, recordUse, queryVector });
  }

  function rememberExpression({ chatType = 'private', targetId = '', scopeId = '', situation = '', label = '', exampleReply = '', meaning = '' }) {
    const sc = buildScopeId({ chatType, targetId, scopeId });
    return engine.rememberExpression({ scopeId: sc, situation, label, exampleReply, meaning });
  }

  /** 贴吧逛吧提炼的黑话/表达/高赞思维套路直接写入新版学习引擎 v2（进入统一审查队列，不污染 QQ 社交好感度） */
  function ingestTiebaLearning({ bar = '', kind = 'phrase', label = '', situation = '', meaning = '', avoidIn = '', sourceQuote = '', exampleUser = '', globalStyle = false, confidence = 0.78 } = {}) {
    const cfg = engine.getConfig();
    if (!cfg.enabled) return null;
    const cleanLabel = String(label || '').trim().slice(0, 60);
    if (!cleanLabel) return null;
    const k = String(kind || 'phrase').toLowerCase();
    const isThinkingStyle = k === 'few_shot' || k === 'style' || globalStyle === true;
    const sc = isThinkingStyle ? 'global' : (bar ? `tieba:${String(bar).trim()}` : 'tieba');
    const conf = Number.isFinite(Number(confidence)) ? Number(confidence) : 0.78;
    const autoApprove = Boolean(cfg.autoApproveHighConfidence) && conf >= Number(cfg.autoApproveThreshold ?? 0.88);
    const status = autoApprove ? 'approved' : 'pending';

    if (k === 'slang') {
      if (!cfg.jargonEnabled) return null;
      const item = engine.store.upsertJargon({
        term: cleanLabel,
        scopeId: sc,
        isGlobal: true,
        meaning: String(meaning || situation || '').trim().slice(0, 300),
        contextSample: String(sourceQuote || situation || '').trim().slice(0, 300),
        confidence: conf,
        status,
        sourceType: 'tieba',
      });
      if (item) engine.embedJargonItem(item).catch(() => {});
      return item ? { id: item.id, type: 'jargon', kind: 'slang', label: item.term, status: item.status, scope_id: sc, item } : null;
    }

    if (!cfg.styleEnabled) return null;
    const item = engine.store.upsertStyleSample({
      kind: k === 'few_shot' ? 'few_shot' : (k === 'style' ? 'style' : 'expression'),
      scopeId: sc,
      situation: String(situation || '').trim().slice(0, 120),
      label: cleanLabel,
      exampleUser: String(exampleUser || '').trim().slice(0, 160),
      exampleReply: String(sourceQuote || '').trim().slice(0, 300),
      meaning: String(meaning || '').trim().slice(0, 300),
      avoidIn: String(avoidIn || '严肃求助、对方难受').trim().slice(0, 200),
      confidence: conf,
      status,
      sourceType: 'tieba',
    });
    if (item) engine.embedStyleItem(item).catch(() => {});
    // 每净增 5 条贴吧思维样本自动在后台触发一次元归纳（用 meta 记数防重复触发）
    if (item && item.kind === 'few_shot' && item.status !== 'rejected' && typeof engine.distillMindsets === 'function') {
      try {
        const fsCount = engine.store.listStyleSamples({ limit: 500 }).filter(s => s.kind === 'few_shot' && s.source_type === 'tieba' && s.status !== 'rejected').length;
        const lastCount = Number(engine.store.getMeta('last_distill_fewshot_count') || 0);
        if (fsCount >= 5 && fsCount - lastCount >= 5) {
          engine.store.setMeta('last_distill_fewshot_count', String(fsCount));
          engine.distillMindsets({ minSamples: 5 }).catch(() => {});
        }
      } catch {}
    }
    return item ? { id: item.id, type: 'style', kind: item.kind, label: item.label, status: item.status, scope_id: sc, item } : null;
  }

  function queryAffection({ chatType = 'private', targetId = '', scopeId = '', userId = '', fallbackName = '' }) {
    const sc = buildScopeId({ chatType, targetId, scopeId });
    return engine.affection.formatChatStatus(sc, userId, fallbackName);
  }

  function migrateLegacyLearningCards(cards) {
    return engine.migrateLegacyLearningCards(cards);
  }

  /**
   * 处理 /api/learning/* 管理端 HTTP 请求
   */
  async function handleApiRequest({ method = 'GET', path = '/', query = {}, body = {} } = {}) {
    const m = String(method || 'GET').toUpperCase();
    const p = String(path || '/').replace(/\/+$/, '') || '/';

    try {
      // 1. 概览统计
      if (m === 'GET' && p === '/stats') {
        return {
          status: 200,
          body: {
            ok: true,
            stats: engine.store.getStats(),
            config: sanitizeConfig(engine.getConfig()),
            recentBatches: engine.store.listBatches(12),
          },
        };
      }

      // 2. 配置读写
      if (m === 'GET' && p === '/config') {
        return { status: 200, body: { ok: true, config: sanitizeConfig(engine.getConfig()) } };
      }
      if (m === 'PUT' && p === '/config') {
        const next = engine.updateConfig(body || {});
        return { status: 200, body: { ok: true, config: sanitizeConfig(next) } };
      }

      // 3. 统一审查队列
      if (m === 'GET' && p === '/reviews') {
        const status = query.status || 'pending';
        return {
          status: 200,
          body: {
            ok: true,
            jargon: engine.store.listJargon({ status, limit: 80 }),
            styles: engine.store.listStyleSamples({ status, limit: 80 }),
            persona: engine.store.listPersonaReviews({ status, limit: 50 }),
          },
        };
      }

      // 批量审查操作
      if (m === 'POST' && p === '/reviews/batch') {
        const { type, ids, action = 'approve' } = body || {};
        if (!Array.isArray(ids)) return { status: 400, body: { ok: false, error: 'ids 必须是数组' } };
        const nextStatus = action === 'reject' ? 'rejected' : 'approved';
        let affected = 0;
        for (const id of ids.slice(0, 200)) {
          if (type === 'jargon') {
            if (engine.store.updateJargonStatus(id, nextStatus)) affected++;
          } else if (type === 'style') {
            if (engine.store.updateStyleStatus(id, nextStatus)) affected++;
          } else if (type === 'persona') {
            if (action === 'approve') {
              if (engine.store.approvePersonaReview(id)) affected++;
            } else if (engine.store.updatePersonaReviewStatus(id, 'rejected')) {
              affected++;
            }
          }
        }
        return { status: 200, body: { ok: true, affected } };
      }

      // 4. 黑话词典 CRUD
      if (m === 'GET' && p === '/jargon') {
        const items = engine.store.listJargon({
          status: query.status || '',
          scopeId: query.scopeId || '',
          keyword: query.keyword || '',
          limit: clampLimit(query.limit, 120, 500),
        });
        return { status: 200, body: { ok: true, items } };
      }
      if (m === 'POST' && p === '/jargon') {
        const item = engine.store.upsertJargon({
          id: body.id || null,
          term: body.term,
          scopeId: body.scopeId || 'global',
          isGlobal: Boolean(body.isGlobal ?? true),
          meaning: body.meaning || '',
          contextSample: body.contextSample || '',
          confidence: Number(body.confidence ?? 0.9),
          status: body.status || 'approved',
          sourceType: body.sourceType || 'manual',
        });
        if (!item) return { status: 400, body: { ok: false, error: '词条不能为空' } };
        engine.embedJargonItem(item).catch(() => {});
        return { status: 200, body: { ok: true, item } };
      }
      const jargonMatch = p.match(/^\/jargon\/([^/]+)(?:\/(approve|reject))?$/);
      if (jargonMatch) {
        const id = safeDecodeParam(jargonMatch[1]);
        if (!id) return { status: 400, body: { ok: false, error: '无效的词条 ID 编码' } };
        const sub = jargonMatch[2];
        if (m === 'POST' && sub) {
          const item = engine.store.updateJargonStatus(id, sub === 'approve' ? 'approved' : 'rejected');
          return { status: 200, body: { ok: true, item } };
        }
        if (m === 'DELETE') {
          return { status: 200, body: { ok: true, ...engine.store.deleteJargon(id) } };
        }
      }

      // 5. 表达与 Few-shot 样本 CRUD
      if (m === 'GET' && p === '/styles') {
        const items = engine.store.listStyleSamples({
          status: query.status || '',
          scopeId: query.scopeId || '',
          kind: query.kind || '',
          keyword: query.keyword || '',
          limit: clampLimit(query.limit, 120, 500),
        });
        return { status: 200, body: { ok: true, items } };
      }
      if (m === 'POST' && p === '/styles') {
        const item = engine.store.upsertStyleSample({
          id: body.id || null,
          kind: body.kind || 'expression',
          scopeId: body.scopeId || 'global',
          situation: body.situation || '',
          label: body.label,
          exampleUser: body.exampleUser || '',
          exampleReply: body.exampleReply || '',
          meaning: body.meaning || '',
          avoidIn: body.avoidIn || '',
          confidence: Number(body.confidence ?? 0.9),
          status: body.status || 'approved',
          sourceType: body.sourceType || 'manual',
        });
        if (!item) return { status: 400, body: { ok: false, error: '表达标题不能为空' } };
        engine.embedStyleItem(item).catch(() => {});
        return { status: 200, body: { ok: true, item } };
      }
      const styleMatch = p.match(/^\/styles\/([^/]+)(?:\/(approve|reject|penalize))?$/);
      if (styleMatch) {
        const id = safeDecodeParam(styleMatch[1]);
        if (!id) return { status: 400, body: { ok: false, error: '无效的样本 ID 编码' } };
        const sub = styleMatch[2];
        if (m === 'POST' && sub === 'penalize') {
          return { status: 200, body: { ok: true, item: engine.store.penalizeStyleSample(id) } };
        }
        if (m === 'POST' && sub) {
          return { status: 200, body: { ok: true, item: engine.store.updateStyleStatus(id, sub === 'approve' ? 'approved' : 'rejected') } };
        }
        if (m === 'DELETE') {
          return { status: 200, body: { ok: true, ...engine.store.deleteStyleSample(id) } };
        }
      }

      // 6. 人格演化与自动备份/回滚
      if (m === 'GET' && p === '/persona/reviews') {
        return {
          status: 200,
          body: {
            ok: true,
            items: engine.store.listPersonaReviews({ status: query.status || '', limit: 60 }),
            backups: engine.store.listPersonaBackups(20),
          },
        };
      }
      if (m === 'POST' && p === '/persona/reviews') {
        const item = engine.store.createPersonaReview({
          scopeId: body.scopeId || 'global',
          title: body.title || '手动风格微调',
          proposedPatch: body.proposedPatch || '',
          reason: body.reason || '手动添加',
          evidence: Array.isArray(body.evidence) ? body.evidence : [],
          confidence: Number(body.confidence ?? 1.0),
        });
        return { status: 200, body: { ok: true, item } };
      }
      if (m === 'POST' && p === '/distill-mindsets') {
        const res = await engine.distillMindsets({ minSamples: Number(body.minSamples ?? 2) });
        return { status: 200, body: res };
      }
      const personaMatch = p.match(/^\/persona\/reviews\/([^/]+)(?:\/(approve|reject|revert))?$/);
      if (personaMatch) {
        const id = safeDecodeParam(personaMatch[1]);
        if (!id) return { status: 400, body: { ok: false, error: '无效的提案 ID 编码' } };
        const sub = personaMatch[2];
        if (m === 'POST' && sub === 'approve') {
          const res = engine.store.approvePersonaReview(id);
          if (!res) return { status: 404, body: { ok: false, error: '人格演化提案不存在' } };
          return { status: 200, body: { ok: true, ...res } };
        }
        if (m === 'POST' && (sub === 'reject' || sub === 'revert')) {
          const item = engine.store.updatePersonaReviewStatus(id, sub === 'reject' ? 'rejected' : 'reverted');
          if (!item) return { status: 404, body: { ok: false, error: '人格演化提案不存在' } };
          return { status: 200, body: { ok: true, item } };
        }
        if (m === 'DELETE') {
          return { status: 200, body: { ok: true, ...engine.store.deletePersonaReview(id) } };
        }
      }
      const backupRestoreMatch = p.match(/^\/persona\/backups\/([^/]+)\/restore$/);
      if (m === 'POST' && backupRestoreMatch) {
        const bid = safeDecodeParam(backupRestoreMatch[1]);
        if (!bid) return { status: 400, body: { ok: false, error: '无效的备份 ID 编码' } };
        const res = engine.store.restorePersonaBackup(bid);
        if (!res) return { status: 404, body: { ok: false, error: '备份不存在' } };
        return { status: 200, body: { ok: true, ...res } };
      }

      // 7. 社交好感度
      if (m === 'GET' && p === '/affection') {
        const items = engine.store.listAffection({
          scopeId: query.scopeId || '',
          limit: clampLimit(query.limit, 80, 300),
        });
        return { status: 200, body: { ok: true, items } };
      }
      if (m === 'POST' && p === '/affection') {
        const item = engine.store.upsertAffection({
          scopeId: body.scopeId || 'global',
          userId: body.userId,
          userName: body.userName || '',
          absoluteScore: body.score !== undefined ? Number(body.score) : null,
          scoreDelta: body.scoreDelta !== undefined ? Number(body.scoreDelta) : 0,
          moodTag: body.moodTag ?? null,
          impression: body.impression ?? null,
        });
        if (!item) return { status: 400, body: { ok: false, error: '缺少 userId' } };
        return { status: 200, body: { ok: true, item } };
      }

      // 8. 手动触发学习批次 / 历史迁移 / 注入预览
      if (m === 'POST' && p === '/run') {
        const res = await engine.runLearningCycle({ scopeId: body.scopeId || '', force: Boolean(body.force ?? true) });
        return { status: 200, body: { ok: true, ...res } };
      }
      if (m === 'POST' && p === '/migrate-legacy') {
        const cards = typeof getLegacyCards === 'function' ? getLegacyCards() : [];
        const res = engine.migrateLegacyLearningCards(cards);
        return { status: 200, body: { ok: true, totalLegacy: cards.length, ...res } };
      }
      if (m === 'POST' && p === '/preview-injection') {
        const res = await beforeReplyAsync({
          scopeId: body.scopeId || 'global',
          userId: body.userId || '',
          query: body.query || '',
          recordUse: false,
        });
        return { status: 200, body: { ok: true, ...res } };
      }
      if (m === 'POST' && p === '/rebuild-vectors') {
        const res = await engine.rebuildVectors({ force: Boolean(body.force) });
        return { status: 200, body: res };
      }

      return { status: 404, body: { ok: false, error: `Unknown learning endpoint: ${m} ${p}` } };
    } catch (err) {
      logger.warn?.('[learning-engine] API error:', err?.message || err);
      return { status: 500, body: { ok: false, error: err?.message || String(err) } };
    }
  }

  return {
    engine,
    ingestMessage,
    ingestTiebaLearning,
    beforeReply,
    beforeReplyAsync,
    rememberExpression,
    queryAffection,
    migrateLegacyLearningCards,
    handleApiRequest,
    close: () => engine.close(),
  };
}

function sanitizeConfig(cfg) {
  const copy = { ...cfg };
  if (copy.summaryProvider) {
    copy.summaryProvider = { ...copy.summaryProvider };
    if (copy.summaryProvider.apiKey) copy.summaryProvider.apiKey = '***';
  }
  if (copy.embeddingProvider) {
    copy.embeddingProvider = { ...copy.embeddingProvider };
    if (copy.embeddingProvider.apiKey) copy.embeddingProvider.apiKey = '***';
  }
  return copy;
}
