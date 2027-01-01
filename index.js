import './host-peers.mjs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { DafeiyuStore, DEFAULT_SETTINGS } from './lib/store.mjs'
import { LifeEngine } from './lib/life.mjs'
import { MemoryEngine } from './lib/memory-engine.mjs'
import { OneBotClient } from './lib/onebot.mjs'
import { WeChatVDisplayChannel } from './lib/wechat-channel.mjs'
import { ChannelHub } from './lib/channel-hub.mjs'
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
import { createAdminApi, installDynamicAdminGateway } from './lib/admin-api.mjs'
import { ProfileManager } from './lib/profile-manager.mjs'
import { createBridgeMultiplexer } from './lib/bridge-mux.mjs'
import { createCompanionMemoryAdapter } from './lib/memory-engine/adapter-companion.mjs'
import { createCompanionLearningAdapter } from './lib/learning-engine/adapter-companion.mjs'
import { createHostJsonSummarizer, resolveCloudServiceConfig, resolveRoleRoute } from './lib/host-model-router.mjs'
import { createPeopleAligner } from './lib/people-align.mjs'
import { createRelayEngine, createExplorationEngine, createGrowthTracker, createBookshelfEngine } from './lib/companion-life-plus.mjs'
import { createStickerBatchAnnotator } from './lib/media-docs-plus.mjs'
import { createAntiBrainwashGate, createHabitNotebook } from './lib/soul-habits-plus.mjs'
import { FailoverTransportManager, createMilkyHttpAdapter } from './lib/transport-adapter.mjs'

export const name = 'dafeiyu-companion'
export const inject = ['systemPrompt', 'tools', 'agents', 'sessions', 'agentDefaultModel', 'sessionPersistence', 'attachments', 'llm']

async function bootProfileRuntime(ctx, { rootDataDir, profile, profileHost, sharedTransports, bridgeMux, logger }) {
  const dataDir = profileHost.profileManager.resolveDataDir(profile)
  const profileId = profile.id
  const canHandleScene = scene => profileHost.profileManager.getOwnerProfileId(scene) === profileId
  const { onebot, wechat, vdisplayManager, channelHub, transportManager, syncStandbyTransport } = sharedTransports

  const store = new DafeiyuStore(dataDir, { rootDataDir, profileId })
  let bridge = null
  let memoryAdapter = null
  let learningAdapter = null
  let gengWiki = null
  let lifeTimer = null
  let proactive = null
  let pipeline = null
  let muxSlot = null
  let phoneSubAgent = null

  try {
  const llmCall = (prompt, opts) => bridge ? bridge.backgroundLlmCall(prompt, opts) : Promise.resolve('')

  const life = new LifeEngine({
    store,
    llmCall,
    syncQqStatus: payload => (canHandleScene('qq_private') && onebot.connected) ? onebot.setDiyOnlineStatus(payload) : Promise.resolve(),
    syncQqSignature: text => (canHandleScene('qq_private') && onebot.connected) ? onebot.setSelfLongNick(text) : Promise.resolve(),
  })
  const memoryEngine = new MemoryEngine({ store, llmCall, delegateDynamicMemory: true, delegateLearning: true })
  const tieba = new TiebaReader({ store })
  const bilibili = new BilibiliEngine({ store, logger })
  const stickerEngine = new StickerEngine({ store, logger })
  const memeEngine = new MemeEngine({ store, stickerEngine, logger })
  const lifeSemantic = new LifeSemanticEngine({ store, stickerEngine, logger })
  store.onDiaryAdded = row => lifeSemantic.indexDiary(row).catch(() => {})
  store.onIdleActivityRecorded = row => {
    lifeSemantic.indexIdleActivity(row).catch(() => {})
    life.recordRealizedActivity?.(row)
  }
  lifeSemantic.backfillMissing({ force: false }).then(res => {
    if (res?.ok && (res.diaryDone > 0 || res.idleDone > 0)) {
      logger.info?.(`[大肥鱼陪伴:${profile.name}] 日记/见闻向量已补齐：日记 ${res.diaryDone} 篇、见闻 ${res.idleDone} 条 (${res.model})`)
    }
  }).catch(() => {})
  const ttsEngine = new TtsEngine({ store, logger })
  const consentSummarizer = createHostJsonSummarizer({
    role: 'gate_consent',
    getBridge: () => bridge,
    getSettings: () => store.getSettings(),
  })
  const phoneController = new PhoneController({
    store,
    logger,
    askConsent: async (req) => {
      const route = resolveRoleRoute('gate_consent', store.getSettings())
      if (route.source !== 'host') return { decision: 'allow', reason: 'gate_consent_not_host_routed' }
      const parsed = await consentSummarizer({
        systemPrompt: '你是手机安全审计官。评估该高危手机动作是否安全合理。只输出 JSON：{"decision":"allow"|"deny","reason":"简短原因"}。涉及支付、转账、卸载、系统设置或明显越权时必须返回 deny。',
        userPrompt: JSON.stringify(req),
      })
      if (!parsed || typeof parsed !== 'object') return { decision: 'deny', reason: '双签模型未返回有效 JSON' }
      return { decision: parsed.decision === 'allow' ? 'allow' : 'deny', reason: String(parsed.reason || '') }
    },
  })
  const peopleAligner = createPeopleAligner({ store, requireApproval: true })
  const relayEngine = createRelayEngine({ store })
  const exploration = createExplorationEngine({ store })
  const growthTracker = createGrowthTracker({ store })
  const bookshelf = createBookshelfEngine({ store })
  const antiBrainwashGate = createAntiBrainwashGate({ store })
  const habitNotebook = createHabitNotebook({ store })
  life.growthTracker = growthTracker
  const stickerAnnotator = createStickerBatchAnnotator({ store, stickerEngine, logger })
  phoneSubAgent = new PhoneSubAgent({
    store,
    phoneController,
    vdisplayManager,
    logger,
    onTaskComplete: async task => {
      if (task?.status === 'completed' && store.getSettings().life?.growth_tree_enabled !== false) {
        growthTracker?.recordEvent?.('craft', 6, `完成后台手机任务：${String(task.goal || '').slice(0, 24)}`)
      }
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
          if (spokenText && channelHub.connected) {
            for (let i = 0; i < segments.length; i++) {
              await channelHub.sendPrivateText(targetQq, segments[i])
              if (i < segments.length - 1) {
                const waitMs = computeSegmentDelayMs(segments[i + 1], settings.chat?.segment_gap_ms ?? 1000)
                if (waitMs > 0) await new Promise(r => setTimeout(r, waitMs))
              }
            }
          }
        } catch (err) {
          logger.warn?.('[大肥鱼陪伴] 手机子Agent回传会话失败，降级直发:', err?.message || err)
        }
      }

      if (!spokenText) {
        spokenText = fallbackText
        if (channelHub.connected) {
          await channelHub.sendPrivateText(targetQq, fallbackText).catch(() => {})
          bridge?.mirrorQqExchangeToSession?.({ userId: targetQq, assistantText: fallbackText, reason: 'phone_subagent_fallback' }).catch(() => {})
        }
      }

      if (channelHub.connected && task.sendFinalScreenshot && task.finalImageBase64) {
        await channelHub.sendPrivateImage(targetQq, Buffer.from(task.finalImageBase64, 'base64')).catch(() => {})
      }
      if (task.finalImageBase64) task.finalImageBase64 = ''

      try {
        store.appendTimeline({ target_qq: targetQq, role: 'assistant', content: spokenText })
      } catch {}
      try {
        memoryAdapter?.afterReply({
          personaId: 'default',
          channel: String(targetQq).startsWith('wx_') ? 'wechat' : 'qq',
          sessionId: store.privateSessionId(targetQq),
          userId: targetQq,
          mergedUserText: `[后台手机任务] ${task.goal}`,
          assistantReply: spokenText,
        })
      } catch {}
    },
  })

  // 独立五阶段记忆引擎（按角色卡独立 memory-engine.sqlite；统一由 resolveCloudServiceConfig 解析云端/本机）
  const initSettings = store.getSettings()
  const resolvedEmb = resolveCloudServiceConfig('embedding', initSettings)
  const resolvedSum = resolveCloudServiceConfig('summary', initSettings)
  const embBase = resolvedEmb.baseUrl || 'http://127.0.0.1:11435/v1'
  const embKey = resolvedEmb.apiKey || 'local-bge'
  const embModel = resolvedEmb.model || 'bge-base-zh-v1.5'
  const sumBase = resolvedSum.baseUrl || 'http://127.0.0.1:3020/v1'
  const sumKey = resolvedSum.apiKey || 'workbuddy-local'
  const sumModel = resolvedSum.model || 'hy4flash'
  const hostMemorySummarizer = createHostJsonSummarizer({
    role: 'memory_summary',
    getBridge: () => bridge,
    getSettings: () => store.getSettings(),
  })
  memoryAdapter = createCompanionMemoryAdapter({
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
        store.addImportantDate({ title, month, day, kind: kind || 'interaction', note: sourceQuote || '', source_quote: sourceQuote || '' })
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
  tieba.memoryAdapter = memoryAdapter
  phoneSubAgent.memoryAdapter = memoryAdapter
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
        logger.info?.(`[大肥鱼陪伴:${profile.name}] 已迁移 ${mig.imported} 条旧核心记忆至五阶段记忆引擎 pinned 层`)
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
  learningAdapter = createCompanionLearningAdapter({
    dbPath: join(dataDir, 'learning-engine.sqlite'),
    hostChatJson: hostLearningSummarizer,
    antiBrainwashGate,
    config: {
      enabled: initSettings.learning?.enabled !== false,
      autoApproveHighConfidence: initSettings.learning?.auto_adopt_enabled === true,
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
  learningAdapter.engine.rebuildVectors({ force: false }).then(res => {
    if (res?.ok && (res.styleDone > 0 || res.jargonDone > 0)) {
      logger.info?.(`[大肥鱼陪伴:${profile.name}] 学习引擎已补齐向量：表达 ${res.styleDone} 条、黑话 ${res.jargonDone} 条 (${res.model})`)
    }
  }).catch(() => {})
  try {
    if (!learningAdapter.engine.store.getMeta('legacy_migrated_at')) {
      const legacyCards = store.listLearningCards({ limit: 500 })
      if (legacyCards.length) {
        const res = learningAdapter.migrateLegacyLearningCards(legacyCards)
        logger.info?.(`[大肥鱼陪伴:${profile.name}] 已迁移旧学习规则：黑话 ${res.jargonImported} 条、表达 ${res.styleImported} 条`)
      }
    }
  } catch (err) {
    logger.warn?.('[大肥鱼陪伴] 旧学习规则迁移跳过:', err?.message || err)
  }

  gengWiki = new GengWikiEngine({ store, stickerEngine, learningAdapter, logger })
  gengWiki.startPeriodicSync()
  const memeForge = new MemeForge({ store, logger })

  muxSlot = bridgeMux.forProfile(profileId, () => bridge)

  bridge = new DshCompanionBridge({
    ctx: muxSlot.ctx,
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
    onebot: channelHub,
    onManualStickerSent: (type, id) => pipeline?.noteManualStickerSent?.(type, id),
    onManualVoiceSent: (type, id, text) => pipeline?.noteManualVoiceSent?.(type, id, text),
    onUnmanagedPrivateReply: opts => pipeline?.forwardUnmanagedPrivateReply?.(opts),
    resolveImage: img => channelHub.resolveImage(img),
    sendSticker: (target, filePath, opts = {}) => {
      const asSticker = opts?.asSticker !== false
      return target.type === 'group'
        ? channelHub.sendGroupImage(target.id, filePath, { asSticker })
        : channelHub.sendPrivateImage(target.id, filePath, { asSticker })
    },
    sendVoice: (target, wavBytes) => target.type === 'group'
      ? channelHub.sendGroupRecord(target.id, wavBytes)
      : channelHub.sendPrivateRecord(target.id, wavBytes),
    logger,
  })
  bridge.install()

  const sendToModel = input => bridge.runPrivateTurn(input)
  const sendGroupToModel = input => bridge.runGroupTurn(input)

  proactive = new ProactiveEngine({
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
    exploration,
    bookshelf,
    growthTracker,
    peopleAligner,
    llmCall,
    onebot: channelHub,
    sendToModel,
    sendGroupToModel,
    canHandleScene,
    onGroupWarmSent: (gid, msgIds, text, startedAt) => pipeline?.noteGroupWarmSent?.(gid, msgIds, text, startedAt),
    onPrivateProactiveSent: (qq, text) => pipeline?.noteAssistantPrivateMessage?.(qq, text),
    onSuppressLastPrivateTurn: (qq, opts) => bridge?.suppressLastPrivateTurn?.(qq, opts),
    getManualVoiceSince: (type, id, sinceTs) => pipeline?.getManualVoiceSince?.(type, id, sinceTs) || null,
    maybeSendAutoVoice: opts => pipeline ? pipeline.maybeSendAutoVoice(opts) : Promise.resolve({ sent: false }),
    maybeSendAutoSticker: opts => pipeline ? pipeline.maybeSendAutoSticker(opts) : Promise.resolve({ sent: false }),
    onDreamMediaMaintain: () => bridge?.mediaLibrary?.maintain?.(),
    logger,
  })

  // 将 AGI 内核（目的引擎、三维情绪、探索课题、书架、记忆适配器）并入生活时间轴，统一投影今日日程
  life.attachAgiKernel({
    purposeEngine: proactive.purpose,
    emotionState: bridge.emotionState,
    exploration,
    bookshelf,
    memoryAdapter,
  })

  pipeline = new PrivateChatPipeline({
    store,
    life,
    memoryEngine,
    memoryAdapter,
    learningAdapter,
    onebot: channelHub,
    tieba,
    stickerEngine,
    memeEngine,
    gengWiki,
    ttsEngine,
    phoneSubAgent,
    relayEngine,
    growthTracker,
    habitNotebook,
    llmCall,
    sendToModel,
    sendGroupToModel,
    proactive,
    canHandleScene,
    onAutoMediaSent: info => bridge.noteAutoMediaSent(info),
    onMirrorQqToSession: opts => bridge.mirrorQqExchangeToSession({ ...opts, wakeIfSleeping: true }),
    onSuppressLastPrivateTurn: (qq, opts) => bridge.suppressLastPrivateTurn(qq, opts),
    onAbortPrivateTurn: qq => bridge.abortPrivateTurn(qq),
    consumeMediaArchiveText: sid => bridge.consumeLastMediaArchiveText(sid),
    logger,
  })
  pipeline.attach()

  const api = createAdminApi({
    store, life, memoryEngine, memoryAdapter, learningAdapter, tieba, bilibili,
    stickerEngine, memeEngine, gengWiki, memeForge, ttsEngine, phoneController,
    phoneSubAgent, vdisplayManager, peopleAligner, relayEngine, exploration,
    growthTracker, bookshelf, antiBrainwashGate, habitNotebook, stickerAnnotator,
    transportManager, syncStandbyTransport, canHandleScene,
    onebot, wechat, proactive, bridge, profileHost,
  })

  life.runDailyRoutines().catch(() => {})
  lifeTimer = setInterval(() => {
    life.runDailyRoutines().catch(() => {})
  }, 5 * 60000)
  lifeTimer.unref?.()

  proactive.start()

  let closed = false
  return {
    profile,
    store,
    bridge,
    pipeline,
    proactive,
    memoryAdapter,
    learningAdapter,
    api,
    async dispose() {
      if (closed) return
      closed = true
      if (lifeTimer) clearInterval(lifeTimer)
      gengWiki?.stopPeriodicSync?.()
      proactive?.stop?.()
      pipeline?.dispose?.()
      await phoneSubAgent?.dispose?.().catch(() => {})
      await bridge?.dispose?.().catch(() => {})
      muxSlot?.detach?.()
      await memoryAdapter?.close?.().catch(() => {})
      await learningAdapter?.close?.().catch(() => {})
      store.close()
    },
  }
  } catch (err) {
    if (lifeTimer) clearInterval(lifeTimer)
    try { gengWiki?.stopPeriodicSync?.() } catch {}
    try { proactive?.stop?.() } catch {}
    try { pipeline?.dispose?.() } catch {}
    await phoneSubAgent?.dispose?.().catch(() => {})
    await bridge?.dispose?.().catch(() => {})
    try { muxSlot?.detach?.() } catch {}
    await memoryAdapter?.close?.().catch(() => {})
    await learningAdapter?.close?.().catch(() => {})
    try { store.close() } catch {}
    throw err
  }
}

export async function apply(ctx, config = {}) {
  const dshHome = process.env.DSH_HOME || join(homedir(), '.dsh')
  const rootDataDir = config.dataDir || process.env.DSH_DAFEIYU_HOME || join(dshHome, 'dafeiyu-companion')
  const logger = ctx.logger || console

  const profileManager = new ProfileManager(rootDataDir, { logger })
  const bridgeMux = createBridgeMultiplexer(ctx)
  const runtimes = new Map() // profileId -> Runtime
  let opLock = Promise.resolve()

  const runExclusive = fn => {
    const next = opLock.then(fn, fn)
    opLock = next.catch(() => {})
    return next
  }

  const getActiveRuntime = () => runtimes.get(profileManager.getActiveId()) || runtimes.values().next().value || null

  // 共享底层传输层（OneBot + 微信虚拟屏）：多卡并存或切卡查看时永不掉线断连
  const getTransportSettings = (scene = 'qq_private') => {
    const ownerId = profileManager.getOwnerProfileId(scene)
    const rt = runtimes.get(ownerId) || runtimes.get('default') || getActiveRuntime()
    if (rt?.store) return rt.store.getSettings()
    return structuredClone(DEFAULT_SETTINGS)
  }

  const transportStoreProxy = {
    get dataDir() { return rootDataDir },
    get rootDataDir() { return rootDataDir },
    getSettings() { return getTransportSettings('wechat') },
  }

  const onebot = new OneBotClient({
    getConfig: () => getTransportSettings('qq_private').onebot || {},
    logger,
  })
  onebot.name = 'onebot-primary'
  onebot.protocol = 'onebot11'
  const transportManager = new FailoverTransportManager({ adapters: [onebot], logger })
  const syncStandbyTransport = (settingsOverride = null) => {
    const s = settingsOverride || getTransportSettings('qq_private')
    const tc = s?.transport || {}
    const nextAdapters = [onebot]
    if (tc.failover_enabled && tc.milky_enabled && String(tc.milky_base_url || '').trim()) {
      nextAdapters.push(createMilkyHttpAdapter({
        name: 'milky-standby',
        baseUrl: String(tc.milky_base_url || '').trim(),
        accessToken: String(tc.milky_access_token || '').trim(),
      }))
    }
    transportManager.setAdapters(nextAdapters)
    return transportManager.status()
  }
  const vdisplayManager = new VirtualDisplayManager({ store: transportStoreProxy, logger })
  const wechat = new WeChatVDisplayChannel({ store: transportStoreProxy, vdisplayManager, logger })
  const channelHub = new ChannelHub({ qq: onebot, wechat, qqTransport: transportManager })
  const sharedTransports = { onebot, wechat, vdisplayManager, channelHub, transportManager, syncStandbyTransport }

  async function reconcileRuntimes() {
    const needed = new Set(profileManager.getRequiredProfileIds())
    // 1. 先卸载不再需要的角色卡
    for (const [pid, rt] of [...runtimes.entries()]) {
      if (!needed.has(pid)) {
        runtimes.delete(pid)
        logger.info?.(`[大肥鱼陪伴] 卸载非活跃角色卡运行时: ${rt.profile?.name || pid} (${pid})`)
        await rt.dispose().catch(() => {})
      }
    }
    // 2. 启动缺失的必需角色卡
    for (const pid of needed) {
      if (runtimes.has(pid)) continue
      const prof = profileManager.getProfile(pid)
      if (!prof) continue
      logger.info?.(`[大肥鱼陪伴] 挂载角色卡运行时: ${prof.name} (${pid})`)
      const rt = await bootProfileRuntime(ctx, {
        rootDataDir,
        profile: prof,
        profileHost,
        sharedTransports,
        bridgeMux,
        logger,
      })
      runtimes.set(pid, rt)
    }
  }

  const profileHost = {
    profileManager,
    getSummary() {
      return {
        ...profileManager.getSummary(),
        mounted_ids: [...runtimes.keys()],
      }
    },
    async switchProfile(targetId) {
      return runExclusive(async () => {
        const target = profileManager.getProfile(targetId)
        if (!target) throw new Error(`角色卡不存在: ${targetId}`)
        const prevId = profileManager.getActiveId()
        if (prevId === target.id && runtimes.has(target.id)) {
          return { ok: true, switched: false, ...this.getSummary() }
        }
        logger.info?.(`[大肥鱼陪伴] 切换主控/面板角色卡: ${prevId} -> ${target.name} (${target.id})`)
        profileManager.setActiveId(target.id)
        try {
          await reconcileRuntimes()
          syncStandbyTransport()
          return { ok: true, switched: true, ...this.getSummary() }
        } catch (err) {
          logger.error?.('[大肥鱼陪伴] 切换角色卡失败，回滚:', err?.stack || err?.message || err)
          try {
            profileManager.setActiveId(prevId)
            await reconcileRuntimes()
            syncStandbyTransport()
          } catch {}
          throw err
        }
      })
    },
    async updateSceneRouting(patch = {}) {
      return runExclusive(async () => {
        const routing = profileManager.setSceneRouting(patch)
        await reconcileRuntimes()
        syncStandbyTransport()
        logger.info?.(`[大肥鱼陪伴] 场景分流已更新: enabled=${routing.enabled} qq_private=${routing.qq_private} qq_group=${routing.qq_group} wechat=${routing.wechat} tieba=${routing.tieba} bilibili=${routing.bilibili}`)
        return { ok: true, scene_routing: routing, ...this.getSummary() }
      })
    },
    async createProfile(opts = {}) {
      return runExclusive(async () => {
        const created = profileManager.createProfile(opts)
        let switched = false
        if (opts.switch_now === true) {
          profileManager.setActiveId(created.profile.id)
          await reconcileRuntimes()
          switched = true
        }
        return { ok: true, created: created.profile, copied_assets: created.copiedAssets, switched, ...this.getSummary() }
      })
    },
    async updateProfile(id, patch = {}) {
      return runExclusive(async () => {
        const updated = profileManager.updateProfile(id, patch)
        const rt = runtimes.get(updated.id)
        if (rt) {
          rt.profile = updated
          if (patch.name !== undefined && patch.sync_role_name !== false) {
            try { rt.store.updateSettings({ role_name: updated.name }) } catch {}
          }
        }
        return { ok: true, profile: updated, ...this.getSummary() }
      })
    },
    async deleteProfile(id) {
      return runExclusive(async () => {
        const targetId = String(id || '').trim()
        if (!targetId || targetId === 'default') {
          throw new Error('默认角色卡受保护，不允许删除')
        }
        if (!profileManager.getProfile(targetId)) {
          throw new Error(`角色卡不存在: ${targetId}`)
        }
        const wasActive = profileManager.getActiveId() === targetId
        const existingRt = runtimes.get(targetId)
        if (existingRt) {
          runtimes.delete(targetId)
          await existingRt.dispose().catch(() => {})
        }
        try {
          const removed = profileManager.deleteProfile(targetId)
          await reconcileRuntimes()
          syncStandbyTransport()
          return { ok: true, deleted: removed, switched_to_default: wasActive, ...this.getSummary() }
        } catch (err) {
          await reconcileRuntimes().catch(() => {})
          throw err
        }
      })
    },
  }

  await reconcileRuntimes()
  syncStandbyTransport()
  onebot.start()
  wechat.start()
  const gateway = installDynamicAdminGateway(ctx, {
    getRuntime: (profileId) => (profileId && runtimes.get(profileId)) || getActiveRuntime(),
    getActiveProfileId: () => profileManager.getActiveId(),
  })

  let closed = false
  return async () => {
    if (closed) return
    closed = true
    gateway.dispose()
    channelHub.dispose()
    wechat.stop()
    onebot.stop()
    await vdisplayManager.dispose().catch(() => {})
    for (const rt of [...runtimes.values()]) {
      await rt.dispose().catch(() => {})
    }
    runtimes.clear()
    bridgeMux.disposeAll()
  }
}
