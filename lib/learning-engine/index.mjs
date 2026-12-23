import { LearningStore } from './store.mjs';
import { mineJargonBatch, queryMatchingJargon } from './jargon.mjs';
import { mineStyleBatch, selectApprovedStyles } from './style.mjs';
import { minePersonaProposal, buildActivePersonaDelta } from './persona-review.mjs';
import { AffectionTracker } from './affection.mjs';
import { createOpenAIProviders } from '../memory-engine/providers.mjs';

export const DEFAULT_LEARNING_CONFIG = {
  enabled: true,
  jargonEnabled: true,
  styleEnabled: true,
  personaEvolutionEnabled: true,
  affectionEnabled: true,
  autoApproveHighConfidence: false,
  autoApproveThreshold: 0.88,
  jargonMinOccurrences: 2,
  batchMinMessages: 10,
  batchIntervalMinutes: 20,
  maxInjectedJargon: 4,
  maxInjectedStyles: 3,
  maxInjectedPersonaPatches: 5,
  summaryProvider: {
    baseUrl: 'http://127.0.0.1:3020/v1',
    apiKey: 'workbuddy-local',
    model: 'hy4flash',
    useJsonMode: false,
    timeoutMs: 60000,
  },
};

function mergeConfig(base, patch = {}) {
  return {
    ...base,
    ...patch,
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
      // 保留用户面板保存的偏好与模型设置，同时保留运行时显式传入的凭证（未持久化 apiKey）
      const mergedSummary = {
        ...(currentConfig.summaryProvider || {}),
        ...(saved.summaryProvider || {}),
      };
      if (!mergedSummary.apiKey || mergedSummary.apiKey === '***') {
        mergedSummary.apiKey = config.summaryProvider?.apiKey ?? currentConfig.summaryProvider?.apiKey ?? '';
      }
      currentConfig = mergeConfig(currentConfig, {
        ...saved,
        summaryProvider: mergedSummary,
      });
    } catch {}
  }

  const providers = createOpenAIProviders({
    summaryConfig: currentConfig.summaryProvider,
  });

  const callLlmJson = async (payload) => {
    if (typeof llmJson === 'function') return llmJson(payload);
    return providers.chatJson(payload, currentConfig.summaryProvider);
  };

  const affection = new AffectionTracker(store);
  let runningBatch = false;
  let timer = null;

  function getConfig() {
    return mergeConfig(currentConfig, {});
  }

  function updateConfig(patch = {}) {
    const safePatch = { ...patch };
    if (safePatch.summaryProvider) {
      const sp = { ...safePatch.summaryProvider };
      if (sp.apiKey === undefined || sp.apiKey === null || sp.apiKey === '' || sp.apiKey === '***') {
        sp.apiKey = currentConfig.summaryProvider?.apiKey;
      }
      safePatch.summaryProvider = sp;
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
    providers.update({ summaryConfig: currentConfig.summaryProvider });
    const toPersist = { ...currentConfig };
    if (toPersist.summaryProvider) {
      toPersist.summaryProvider = { ...toPersist.summaryProvider };
      delete toPersist.summaryProvider.apiKey;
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
            const r = await mineJargonBatch({ store, llmJson: callLlmJson, scopeId: sc.scope_id, messages: msgs, config: currentConfig });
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
            const r = await mineStyleBatch({ store, llmJson: callLlmJson, scopeId: sc.scope_id, messages: msgs, config: currentConfig });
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
            const r = await minePersonaProposal({ store, llmJson: callLlmJson, scopeId: sc.scope_id, messages: msgs, config: currentConfig });
            summary.personaCreated += r.created;
            store.markMessagesProcessed('persona', msgs.map(m => m.id));
          } catch (err) {
            logger.warn?.('[learning-engine] persona batch failed:', err?.message || err);
            store.recordBatch({ batchType: 'persona', scopeId: sc.scope_id, processedMessages: msgs.length, status: 'error', detail: err?.message || String(err) });
          }
        }
      }

      store.pruneOldRawMessages(1500);
      return summary;
    } finally {
      runningBatch = false;
    }
  }

  /**
   * 回复前按需组装注入块（黑话解释 + 契合语境的 Few-shot/表达 + 已批准人格微调 + 社交好感度）
   */
  function buildPromptInjection({ query = '', scopeId = 'global', userId = '', recordUse = true } = {}) {
    if (!currentConfig.enabled) return { promptBlock: '', jargon: [], styles: [], personaDelta: '', socialContext: '' };

    const jargon = currentConfig.jargonEnabled
      ? queryMatchingJargon(store, query, scopeId, { maxItems: currentConfig.maxInjectedJargon ?? 4, recordUse })
      : [];
    const styles = currentConfig.styleEnabled
      ? selectApprovedStyles(store, query, scopeId, { limit: currentConfig.maxInjectedStyles ?? 3, recordUse })
      : [];
    const personaDelta = currentConfig.personaEvolutionEnabled
      ? buildActivePersonaDelta(store, scopeId, { maxPatches: currentConfig.maxInjectedPersonaPatches ?? 5 })
      : '';
    const socialContext = (currentConfig.affectionEnabled && userId)
      ? affection.buildSocialContext(scopeId, userId)
      : '';

    const sections = [];
    if (socialContext) {
      sections.push(`【当前对象与好感度】\n${socialContext}`);
    }
    if (personaDelta) {
      sections.push(`【已生效的风格微调】\n${personaDelta}`);
    }
    if (jargon.length) {
      sections.push(
        `【本轮命中的黑话/梗词典】\n` +
        jargon.map(j => `- ${j.term}：${j.meaning}`).join('\n')
      );
    }
    if (styles.length) {
      sections.push(
        `【可自然参考的表达与回复示范（禁止生硬套用或复读）】\n` +
        styles.map(s => {
          if (s.kind === 'few_shot' && s.example_reply) {
            return `- 情境「${s.situation || s.label}」${s.example_user ? `（如：${s.example_user}）` : ''} → 可参考语气：${s.example_reply}`;
          }
          return `- 「${s.label}」：${s.meaning || s.example_reply || s.situation}${s.avoid_in ? `（避用：${s.avoid_in}）` : ''}`;
        }).join('\n')
      );
    }

    return {
      promptBlock: sections.join('\n\n'),
      jargon,
      styles,
      personaDelta,
      socialContext,
    };
  }

  /**
   * 聊天内快捷教学：直接记住一条表达或 Few-shot（手动教学直接进入 approved）
   */
  function rememberExpression({ scopeId = 'global', situation = '', label = '', exampleReply = '', meaning = '' }) {
    const cleanLabel = String(label || exampleReply || '').trim().slice(0, 24);
    if (!cleanLabel) return null;
    return store.upsertStyleSample({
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

  if (enableTimers) {
    const intervalMs = Math.max(5, Number(currentConfig.batchIntervalMinutes || 20)) * 60 * 1000;
    timer = setInterval(() => {
      runLearningCycle({ force: false }).catch(err => logger.warn?.('[learning-engine] timer cycle error:', err?.message || err));
    }, intervalMs);
    timer.unref?.();
  }

  async function close() {
    if (timer) {
      clearInterval(timer);
      timer = null;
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
    rememberExpression,
    migrateLegacyLearningCards,
    close,
  };
}
