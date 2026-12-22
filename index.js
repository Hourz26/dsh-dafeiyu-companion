import './host-peers.mjs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { DafeiyuStore } from './lib/store.mjs'
import { LifeEngine } from './lib/life.mjs'
import { MemoryEngine } from './lib/memory-engine.mjs'
import { OneBotClient } from './lib/onebot.mjs'
import { PrivateChatPipeline } from './lib/chat-pipeline.mjs'
import { ProactiveEngine } from './lib/proactive.mjs'
import { DshCompanionBridge } from './lib/dsh-bridge.mjs'
import { TiebaReader } from './lib/tieba-reader.mjs'
import { StickerEngine } from './lib/sticker-engine.mjs'
import { TtsEngine } from './lib/tts-engine.mjs'
import { PhoneController } from './lib/phone-controller.mjs'
import { installAdminApi } from './lib/admin-api.mjs'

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
  const memoryEngine = new MemoryEngine({ store, llmCall })
  const tieba = new TiebaReader({ store })
  const stickerEngine = new StickerEngine({ store, logger })
  const ttsEngine = new TtsEngine({ store, logger })
  const phoneController = new PhoneController({ store, logger })
  let pipeline = null

  bridge = new DshCompanionBridge({
    ctx,
    store,
    life,
    memoryEngine,
    tieba,
    stickerEngine,
    ttsEngine,
    phoneController,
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
    tieba,
    stickerEngine,
    llmCall,
    onebot,
    sendToModel,
    sendGroupToModel,
    onGroupWarmSent: (gid, msgIds, text, startedAt) => pipeline?.noteGroupWarmSent?.(gid, msgIds, text, startedAt),
    getManualVoiceSince: (type, id, sinceTs) => pipeline?.getManualVoiceSince?.(type, id, sinceTs) || null,
    maybeSendAutoVoice: opts => pipeline ? pipeline.maybeSendAutoVoice(opts) : Promise.resolve({ sent: false }),
    maybeSendAutoSticker: opts => pipeline ? pipeline.maybeSendAutoSticker(opts) : Promise.resolve({ sent: false }),
    logger,
  })

  pipeline = new PrivateChatPipeline({
    store,
    life,
    memoryEngine,
    onebot,
    tieba,
    stickerEngine,
    ttsEngine,
    llmCall,
    sendToModel,
    sendGroupToModel,
    proactive,
    logger,
  })
  pipeline.attach()

  const admin = installAdminApi(ctx, { store, life, memoryEngine, tieba, stickerEngine, ttsEngine, phoneController, onebot, proactive, bridge })

  // 启动后台服务（生活状态定时推进、今日节目单、今日穿搭、自动日记/梦境与每日备份）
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
    proactive.stop()
    pipeline.dispose()
    onebot.stop()
    admin.dispose()
    await bridge.dispose()
    store.close()
  }
}
