import './host-peers.mjs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { DafeiyuStore } from './lib/store.mjs'
import { LifeEngine } from './lib/life.mjs'
import { MemoryEngine } from './lib/memory-engine.mjs'
import { OneBotClient } from './lib/onebot.mjs'
import { PrivateChatPipeline, applyReplacementRules, smartSegmentText, computeSegmentDelayMs } from './lib/chat-pipeline.mjs'
import { ProactiveEngine } from './lib/proactive.mjs'
import { DshCompanionBridge } from './lib/dsh-bridge.mjs'
import { TiebaReader } from './lib/tieba-reader.mjs'
import { BilibiliEngine } from './lib/bilibili-engine.mjs'
import { StickerEngine } from './lib/sticker-engine.mjs'
import { MemeEngine } from './lib/meme-engine.mjs'
import { GengWikiEngine } from './lib/gengwiki-engine.mjs'
import { MemeForge } from './lib/meme-forge.mjs'
import { LifeSemanticEngine } from './lib/life-semantic.mjs'
import { TtsEngine } from './lib/tts-engine.mjs'
import { PhoneController } from './lib/phone-controller.mjs'
import { VirtualDisplayManager } from './lib/phone-vdisplay.mjs'
import { PhoneSubAgent } from './lib/phone-subagent.mjs'
import { installAdminApi } from './lib/admin-api.mjs'
import { createCompanionMemoryAdapter } from './lib/memory-engine/adapter-companion.mjs'
import { createCompanionLearningAdapter } from './lib/learning-engine/adapter-companion.mjs'
import { createHostJsonSummarizer } from './lib/host-model-router.mjs'
import { createPeopleAligner } from './lib/people-align.mjs'
import { createRelayEngine, createExplorationEngine, createGrowthTracker, createBookshelfEngine } from './lib/companion-life-plus.mjs'
import { createStickerBatchAnnotator } from './lib/media-docs-plus.mjs'
import { createAntiBrainwashGate, createHabitNotebook } from './lib/soul-habits-plus.mjs'

export const name = 'dafeiyu-companion'
export const inject = ['systemPrompt', 'tools', 'agents', 'sessions', 'agentDefaultModel', 'sessionPersistence', 'attachments', 'llm']

export async function apply(ctx, config = {}) {
  const dshHome = process.env.DSH_HOME || join(homedir(), '.dsh')
  const dataDir = config.dataDir || process.env.DSH_DAFEIYU_HOME || join(dshHome, 'dafeiyu-companion')
  const logger = ctx.logger || console

  const store = new DafeiyuStore(dataDir)
  let bridge = null

  const onebot = new OneBotClient({
    getConfig: () => store.getSettings().onebot || {},
    logger,
  })

  const llmCall = (prompt, opts) => bridge ? bridge.backgroundLlmCall(prompt, opts) : Promise.resolve('')

  const life = new LifeEngine({
    store,
    llmCall,
    syncQqStatus: payload => onebot.connected ? onebot.setDiyOnlineStatus(payload) : Promise.resolve(),
    syncQqSignature: text => onebot.connected ? onebot.setSelfLongNick(text) : Promise.resolve(),
  })
  const memoryEngine = new MemoryEngine({ store, llmCall, delegateDynamicMemory: true, delegateLearning: true })
  const tieba = new TiebaReader({ store })
  const bilibili = new BilibiliEngine({ store, logger })
  const stickerEngine = new StickerEngine({ store, logger })
  const memeEngine = new MemeEngine({ store, stickerEngine, logger })
  const lifeSemantic = new LifeSemanticEngine({ store, stickerEngine, logger })
  store.onDiaryAdded = row => lifeSemantic.indexDiary(row).catch(() => {})
  store.onIdleActivityRecorded = row => lifeSemantic.indexIdleActivity(row).catch(() => {})
  lifeSemantic.backfillMissing({ force: false }).then(res => {
    if (res?.ok && (res.diaryDone > 0 || res.idleDone > 0)) {
      logger.info?.(`[大肥鱼陪伴] 日记/见闻向量已补齐：日记 ${res.diaryDone} 篇、见闻 ${res.idleDone} 条 (${res.model})`)
    }
  }).catch(() => {})
  const ttsEngine = new TtsEngine({ store, logger })
  const phoneController = new PhoneController({ store, logger })
  const vdisplayManager = new VirtualDisplayManager({ store, logger })
  const peopleAligner = createPeopleAligner({ store, requireApproval: true })
  const relayEngine = createRelayEngine({ store })
  const exploration = createExplorationEngine({ store })
  const growthTracker = createGrowthTracker({ store })
  const bookshelf = createBookshelfEngine({ store })
  const antiBrainwashGate = createAntiBrainwashGate({ store })
  const habitNotebook = createHabitNotebook({ store })
  const stickerAnnotator = createStickerBatchAnnotator({ store, stickerEngine, logger })
  const phoneSubAgent = new PhoneSubAgent({
    store,
    phoneController,
    vdisplayManager,
    logger,
    onTaskComplete: async task => {
      const targetQq = task.requesterQq || store.getSettings().onebot?.owner_qq || ''
      if (!targetQq) return
      const settings = store.getSettings()
      const statusLabel = task.status === 'completed' ? '已完成' : task.status === 'cancelled' ? '已取消' : '未完成'
      const stepsBrief = (task.steps || [])
        .slice(-6)
        .map(s => `#${s.step} ${s.action}: ${s.detail}`)
        .join('；')
      const fallbackText = `【后台手机任务${statusLabel}】${task.goal}\n${task.summary || task.error || ''}（共 ${task.step} 步）`.trim()

      let spokenText = ''
      if (bridge && task.status !== 'cancelled') {
        const callbackPrompt = [
          '【系统回调 · 后台手机子Agent任务已结束（请直接用你平时跟主人聊天的自然口吻把结果告诉主人，不要复述系统回调格式，也不要重复再次派单）】',
          `- 任务ID：${task.id}`,
          `- 任务目标：${task.goal}`,
          `- 执行状态：${statusLabel}（共 ${task.step} 步）`,
          stepsBrief ? `- 执行步骤：${stepsBrief}` : '',
          `- 结果汇总：${task.summary || task.error || '无详细信息'}`,
        ].filter(Boolean).join('\n')
        try {
          const replyText = await bridge.runPrivateTurn({
            userId: targetQq,
            nickname: '主人',
            text: callbackPrompt,
            images: [],
            sourceKind: 'plugin:dafeiyu-phone-subagent',
          })
          const cleaned = applyReplacementRules(replyText || '', settings.chat?.replacement_rules)
          const segments = smartSegmentText(cleaned, {
            enabled: settings.chat?.segmentation_enabled !== false,
            maxParts: settings.chat?.segment_max_parts ?? 4,
            minChars: settings.chat?.segment_min_chars ?? 5,
          })
          spokenText = segments.join('\n').trim()
          if (spokenText && onebot.connected) {
            for (let i = 0; i < segments.length; i++) {
              await onebot.sendPrivateText(targetQq, segments[i])
              if (i < segments.length - 1) {
                const waitMs = computeSegmentDelayMs(segments[i + 1], settings.chat?.segment_gap_ms ?? 1000)
                if (waitMs > 0) await new Promise(r => setTimeout(r, waitMs))
              }
            }
          }
        } catch (err) {
          logger.warn?.('[大肥鱼陪伴] 手机子Agent回传大肥鱼会话失败，降级直发:', err?.message || err)
        }
      }

      if (!spokenText) {
        spokenText = fallbackText
        if (onebot.connected) {
          await onebot.sendPrivateText(targetQq, fallbackText).catch(() => {})
        }
      }

      if (onebot.connected && task.sendFinalScreenshot && task.finalImageBase64) {
        await onebot.sendPrivateImage(targetQq, Buffer.from(task.finalImageBase64, 'base64')).catch(() => {})
      }

      try {
        store.appendTimeline({ target_qq: targetQq, role: 'assistant', content: spokenText })
      } catch {}
      try {
        memoryAdapter?.afterReply({
          personaId: 'default',
          channel: 'qq',
          sessionId: `dafeiyu-qq-private-${targetQq}`,
          userId: targetQq,
          mergedUserText: `[后台手机任务] ${task.goal}`,
          assistantReply: spokenText,
        })
      } catch {}
    },
  })

  // 独立五阶段记忆引擎（向量 + 图谱 + 生命周期衰减 + 混合召回 + 诊断）
  const initSettings = store.getSettings()
  const embBase = String(initSettings.stickers?.embedding_api_base || 'http://127.0.0.1:11435/v1').replace(/\/+$/, '')
  const embKey = String(initSettings.stickers?.embedding_api_key || 'local-bge')
  const embModel = String(initSettings.stickers?.embedding_model || 'bge-base-zh-v1.5')
  const sumBase = String(initSettings.memory?.summary_api_base || 'http://127.0.0.1:3020/v1').replace(/\/+$/, '')
  const sumKey = String(initSettings.memory?.summary_api_key || 'workbuddy-local')
  const sumModel = String(initSettings.memory?.summary_model || 'hy4flash')
  const hostMemorySummarizer = createHostJsonSummarizer({
    role: 'memory_summary',
    getBridge: () => bridge,
    getSettings: () => store.getSettings(),
  })
  const memoryAdapter = createCompanionMemoryAdapter({
    dbPath: join(dataDir, 'memory-engine.sqlite'),
    hostChatJson: hostMemorySummarizer,
    getOwnerIds: () => {
      const oq = String(store.getSettings()?.onebot?.owner_qq || '').trim()
      return oq ? [oq] : []
    },
    onCoreUpdate: async ({ label, content }) => {
      const oq = String(store.getSettings()?.onebot?.owner_qq || '').trim()
      if (label && content) store.upsertCoreMemory({ target_qq: oq, label, content })
    },
    onImportantDate: async ({ title, month, day, kind, sourceQuote }) => {
      if (title && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
        store.upsertImportantDate({ title, month, day, kind: kind || 'interaction', note: sourceQuote || '' })
      }
    },
    config: {
      enabled: initSettings.memory?.enabled !== false,
      scopeMode: 'session',
      summaryFrequency: 'standard',
      idleFlushMinutes: 15,
      embeddingProvider: {
        baseUrl: embBase,
        apiKey: embKey,
        model: embModel,
        timeoutMs: 12000,
      },
      summaryProvider: {
        baseUrl: sumBase,
        apiKey: sumKey,
        model: sumModel,
        useJsonMode: false,
        timeoutMs: 60000,
      },
    },
    logger,
    enableTimers: true,
  })
  life.memoryAdapter = memoryAdapter
  memoryEngine.onCoreMemoryUpsert = async ({ target_qq, item }) => {
    if (!item?.label || !item?.content) return
    await memoryAdapter.syncCoreMemory({
      label: item.label,
      content: item.content,
      personaId: 'default',
      channel: 'qq',
      userId: target_qq || null,
    })
  }
  try {
    const ownerQq = initSettings.onebot?.owner_qq || ''
    const legacyCore = store.listCoreMemory(ownerQq).map(c => ({
      personaId: 'default',
      sessionId: 'global',
      userId: ownerQq ? `qq:${ownerQq}` : null,
      content: `${c.label}：${c.content}`,
      memoryType: 'core_rule',
    }))
    if (legacyCore.length) {
      const mig = memoryAdapter.migrateLegacyMemories(legacyCore, 'default')
      if (mig.imported > 0) {
        logger.info?.(`[大肥鱼陪伴] 已迁移 ${mig.imported} 条旧核心记忆至五阶段记忆引擎 pinned 层`)
      }
    }
  } catch (err) {
    logger.warn?.('[大肥鱼陪伴] 旧核心记忆迁移跳过:', err?.message || err)
  }

  const hostLearningSummarizer = createHostJsonSummarizer({
    role: 'learning_summary',
    getBridge: () => bridge,
    getSettings: () => store.getSettings(),
  })
  const learningAdapter = createCompanionLearningAdapter({
    dbPath: join(dataDir, 'learning-engine.sqlite'),
    hostChatJson: hostLearningSummarizer,
    antiBrainwashGate,
    config: {
      enabled: true,
      antiBrainwashEnabled: initSettings.learning?.anti_brainwash_enabled !== false,
      antiBrainwashMinOccurrences: Number(initSettings.learning?.anti_brainwash_min_occurrences ?? 3),
      antiBrainwashMinDays: Number(initSettings.learning?.anti_brainwash_min_days ?? 30),
      embeddingProvider: {
        baseUrl: embBase,
        apiKey: embKey,
        model: embModel,
        timeoutMs: 12000,
      },
      summaryProvider: {
        baseUrl: sumBase,
        apiKey: sumKey,
        model: sumModel,
        useJsonMode: false,
        timeoutMs: 60000,
      },
    },
    logger,
    enableTimers: true,
    getLegacyCards: () => store.listLearningCards({ limit: 500 }),
  })
  // 启动后后台静默补齐学习引擎缺失的向量（不阻塞启动）
  learningAdapter.engine.rebuildVectors({ force: false }).then(res => {
    if (res?.ok && (res.styleDone > 0 || res.jargonDone > 0)) {
      logger.info?.(`[大肥鱼陪伴] 学习引擎已补齐向量：表达 ${res.styleDone} 条、黑话 ${res.jargonDone} 条 (${res.model})`)
    }
  }).catch(() => {})
  try {
    if (!learningAdapter.engine.store.getMeta('legacy_migrated_at')) {
      const legacyCards = store.listLearningCards({ limit: 500 })
      if (legacyCards.length) {
        const res = learningAdapter.migrateLegacyLearningCards(legacyCards)
        logger.info?.(`[大肥鱼陪伴] 已迁移旧学习规则：黑话 ${res.jargonImported} 条、表达 ${res.styleImported} 条`)
      }
    }
  } catch (err) {
    logger.warn?.('[大肥鱼陪伴] 旧学习规则迁移跳过:', err?.message || err)
  }

  const gengWiki = new GengWikiEngine({ store, stickerEngine, learningAdapter, logger })
  gengWiki.startPeriodicSync()
  const memeForge = new MemeForge({ store, logger })

  let pipeline = null

  bridge = new DshCompanionBridge({
    ctx,
    store,
    life,
    memoryEngine,
    memoryAdapter,
    learningAdapter,
    lifeSemantic,
    tieba,
    bilibili,
    stickerEngine,
    memeEngine,
    gengWiki,
    memeForge,
    ttsEngine,
    phoneController,
    phoneSubAgent,
    vdisplayManager,
    peopleAligner,
    relayEngine,
    exploration,
    growthTracker,
    bookshelf,
    habitNotebook,
    onebot,
    onManualStickerSent: (type, id) => pipeline?.noteManualStickerSent?.(type, id),
    onManualVoiceSent: (type, id, text) => pipeline?.noteManualVoiceSent?.(type, id, text),
    resolveImage: img => onebot.resolveImage(img),
    sendSticker: (target, filePath) => target.type === 'group'
      ? onebot.sendGroupImage(target.id, filePath, { asSticker: true })
      : onebot.sendPrivateImage(target.id, filePath, { asSticker: true }),
    sendVoice: (target, wavBytes) => target.type === 'group'
      ? onebot.sendGroupRecord(target.id, wavBytes)
      : onebot.sendPrivateRecord(target.id, wavBytes),
    logger,
  })
  bridge.install()

  const sendToModel = input => bridge.runPrivateTurn(input)
  const sendGroupToModel = input => bridge.runGroupTurn(input)

  const proactive = new ProactiveEngine({
    store,
    life,
    memoryEngine,
    memoryAdapter,
    learningAdapter,
    tieba,
    bilibili,
    stickerEngine,
    memeEngine,
    gengWiki,
    lifeSemantic,
    llmCall,
    onebot,
    sendToModel,
    sendGroupToModel,
    onGroupWarmSent: (gid, msgIds, text, startedAt) => pipeline?.noteGroupWarmSent?.(gid, msgIds, text, startedAt),
    onPrivateProactiveSent: (qq, text) => pipeline?.noteAssistantPrivateMessage?.(qq, text),
    getManualVoiceSince: (type, id, sinceTs) => pipeline?.getManualVoiceSince?.(type, id, sinceTs) || null,
    maybeSendAutoVoice: opts => pipeline ? pipeline.maybeSendAutoVoice(opts) : Promise.resolve({ sent: false }),
    maybeSendAutoSticker: opts => pipeline ? pipeline.maybeSendAutoSticker(opts) : Promise.resolve({ sent: false }),
    logger,
  })

  pipeline = new PrivateChatPipeline({
    store,
    life,
    memoryEngine,
    memoryAdapter,
    learningAdapter,
    onebot,
    tieba,
    bilibili,
    stickerEngine,
    memeEngine,
    gengWiki,
    ttsEngine,
    phoneSubAgent,
    relayEngine,
    growthTracker,
    llmCall,
    sendToModel,
    sendGroupToModel,
    proactive,
    onAutoMediaSent: info => bridge.noteAutoMediaSent(info),
    consumeMediaArchiveText: sid => bridge.consumeLastMediaArchiveText(sid),
    logger,
  })
  pipeline.attach()

  const admin = installAdminApi(ctx, { store, life, memoryEngine, memoryAdapter, learningAdapter, tieba, bilibili, stickerEngine, memeEngine, gengWiki, memeForge, ttsEngine, phoneController, phoneSubAgent, vdisplayManager, peopleAligner, relayEngine, exploration, growthTracker, bookshelf, antiBrainwashGate, habitNotebook, stickerAnnotator, onebot, proactive, bridge })

  // 启动后台服务（生活状态定时推进、今日节目单、自动日记/梦境与每日备份）
  life.runDailyRoutines().catch(() => {})
  const lifeTimer = setInterval(() => {
    life.runDailyRoutines().catch(() => {})
  }, 5 * 60000)

  onebot.start()
  proactive.start()

  let closed = false
  return async () => {
    if (closed) return
    closed = true
    clearInterval(lifeTimer)
    gengWiki.stopPeriodicSync()
    proactive.stop()
    pipeline.dispose()
    onebot.stop()
    admin.dispose()
    await phoneSubAgent.dispose().catch(() => {})
    await vdisplayManager.dispose().catch(() => {})
    await bridge.dispose()
    await memoryAdapter.close().catch(() => {})
    await learningAdapter.close().catch(() => {})
    store.close()
  }
}
