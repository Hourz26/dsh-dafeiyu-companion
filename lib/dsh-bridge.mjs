import { createHash, randomUUID } from 'node:crypto'
import { existsSync, realpathSync } from 'node:fs'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, join, relative, resolve } from 'node:path'
import { WORKSPACE_TITLE } from './store.mjs'
import { getCalendarInfo } from './life.mjs'
import { fitDynamicContext, charsBudgetToTokens } from './context-budget.mjs'
import { createEmotionState } from './emotion-state.mjs'
import { createTokenLedger } from './token-ledger.mjs'
import { createOtelTracer } from './trace-otel.mjs'
import { createMediaSense, computeMediaId, computeImageDHash } from './media-sense.mjs'
import { createMediaLibrary, formatTimestampImageFileName, formatShanghaiTimestamp } from './media-library.mjs'
import { canonicalMediaIdFromSha, formatMediaLine, normalizeMediaTags } from './shared/media-format.mjs'
import { createVisualMemory } from './visual-memory.mjs'
import { extractGifStoryboard } from './media-docs-plus.mjs'
import { createPassiveCadenceTracker, inspectImageBufferSafety } from './chat-polish.mjs'
import { didReplyShareTopic } from './companion-life-plus.mjs'
import { rewriteIfYubagu } from './yubagu-guard.mjs'
import { buildPersonCard, extractRecentFactGuard } from './memory-engine/cognition.mjs'
import { createGroupRegularsCache, createToolOutputFolder } from './tier2b-enhancements.mjs'
import { CompactionDagStore } from './compaction-dag.mjs'
import { createKvDriftSentinel, estimateTokenCostCny } from './ops-telemetry.mjs'
import { resolveCloudServiceConfig, resolveDynamicModelRoute } from './host-model-router.mjs'
import { sanitizeOutgoingText } from './chat-pipeline.mjs'
import { VDISPLAY_PRIORITY } from './phone-vdisplay.mjs'
import { findElementAtPoint } from './phone-controller.mjs'
import { sanitizeCompactionSettings } from './compaction-config.mjs'
import { detectImageMediaType, sanitizeFileName } from './onebot.mjs'
import { isWeChatId } from './wechat-channel.mjs'
import { buildStaticPersonaSection, analyzeReplyQuality, summarizeEvalResults, DEFAULT_LAB_SCENARIOS } from './persona-lab.mjs'
import { compileTavernPrompt } from './tavern-persona.mjs'
import {
  createDeepSeekImageSearcher,
  readLocalImageForSearch,
  shortImageId,
  collectSessionInboundImages,
  findSessionInboundImage,
  findInboundOriginalById,
} from './image-search.mjs'
import { assertSafeLocalPath, safeFetch, readResponseBufferLimited } from './shared/net-safe.mjs'
import { guardStreamIdle, resolveStreamIdleTimeoutMs } from './stream-idle-guard.mjs'

const sidOf = value => value?.agent?.session?.header?.id ?? value?.agent?.session?.id ?? value?.session?.header?.id ?? value?.session?.id ?? value?.header?.id ?? value?.id ?? ''
const svc = (ctx, key) => { try { return ctx.get?.(key) ?? ctx[key] } catch { return undefined } }

const DIRECT_SEND_TOOLS = new Set(['dafeiyu_voice', 'dafeiyu_media', 'dafeiyu_sticker', 'dafeiyu_meme', 'dafeiyu_meme_forge', 'dafeiyu_file'])
const TRAILING_EMOJI_RE = /[\p{Extended_Pictographic}\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]\s*$/u

// 主人私聊会话保留文件读写/检索 + 看图 + 联网，避免 bash/子代理稀释人设。
const SESSION_ALLOWED_EXACT = new Set([
  'read', 'read_image', 'write', 'edit', 'apply_patch', 'glob', 'grep',
  'web_search', 'web_fetch',
])
// 群聊与非主人私聊严禁暴露本地文件读写工具，防止诱导读写私聊或插件源码
const GROUP_ALLOWED_EXACT = new Set([
  'read_image',
  'web_search', 'web_fetch',
])
const SESSION_ALLOWED_PREFIXES = ['dafeiyu_']
const TOOL_BOUNDARY_NOTE = '工具只认本轮实际挂上的。'

export function selectCompanionSessionTools(names, { isGroup = false, isOwner = true } = {}) {
  const exactSet = (isGroup || !isOwner) ? GROUP_ALLOWED_EXACT : SESSION_ALLOWED_EXACT
  const out = []
  for (const name of names ?? []) {
    if (typeof name !== 'string' || !name) continue
    if (!SESSION_ALLOWED_PREFIXES.some(prefix => name.startsWith(prefix)) && !exactSet.has(name)) continue
    if (!out.includes(name)) out.push(name)
  }
  return out
}

function parseAssistantEvent(ev) {
  if (ev?.type !== 'assistant/message' && ev?.type !== 'message/assistant') return null
  const content = ev.data?.message?.content ?? ev.data?.content
  let text = ''
  let hasTool = false
  const toolNames = []
  if (typeof content === 'string') {
    text = content.trim()
  } else if (Array.isArray(content)) {
    const blocks = []
    for (const block of content) {
      if (block?.type === 'tool-call' || block?.type === 'question' || block?.type === 'approval-request') {
        hasTool = true
        if (block?.name) toolNames.push(String(block.name))
      }
      if (block?.type === 'text' && typeof block.text === 'string') blocks.push(block.text)
    }
    text = blocks.join('\n').trim()
  }
  return { text, hasTool, toolNames }
}

export function extractAssistantText(events, emittedEvents = null) {
  const preToolKeep = []
  let finalText = ''
  const fallback = []
  for (const ev of events) {
    if (emittedEvents?.has(ev)) continue
    const parsed = parseAssistantEvent(ev)
    if (!parsed || !parsed.text) continue
    fallback.push(parsed.text)
    if (!parsed.hasTool) {
      finalText = parsed.text
    } else if (parsed.toolNames.some(n => DIRECT_SEND_TOOLS.has(n))) {
      preToolKeep.push(parsed.text)
    }
  }
  if (preToolKeep.length && finalText) {
    const parts = [...preToolKeep, finalText].filter((v, i, arr) => v && arr.indexOf(v) === i)
    return parts.join('\n‹split›\n')
  }
  return finalText || preToolKeep.join('\n‹split›\n') || fallback.at(-1) || ''
}

export class DshCompanionBridge {
  constructor({ ctx, store, life, memoryEngine = null, memoryAdapter = null, learningAdapter = null, lifeSemantic = null, tieba = null, bilibili = null, stickerEngine = null, memeEngine = null, gengWiki = null, memeForge = null, ttsEngine = null, phoneController = null, phoneSubAgent = null, vdisplayManager = null, peopleAligner = null, mediaSense = null, relayEngine = null, exploration = null, growthTracker = null, bookshelf = null, habitNotebook = null, onebot = null, onManualStickerSent = null, onManualVoiceSent = null, onUnmanagedPrivateReply = null, resolveImage = null, sendSticker = null, sendVoice = null, logger = console, now = () => Date.now() }) {
    this.ctx = ctx
    this.store = store
    this.life = life
    this.memoryEngine = memoryEngine
    this.memoryAdapter = memoryAdapter
    this.learningAdapter = learningAdapter
    this.lifeSemantic = lifeSemantic
    this.tieba = tieba
    this.bilibili = bilibili || null
    this.stickerEngine = stickerEngine
    this.memeEngine = memeEngine
    this.gengWiki = gengWiki
    this.memeForge = memeForge
    this.ttsEngine = ttsEngine
    this.phoneController = phoneController
    this.phoneSubAgent = phoneSubAgent
    this.vdisplayManager = vdisplayManager
    this.peopleAligner = peopleAligner
    this.mediaSense = mediaSense || createMediaSense({ store, getSettings: () => store?.getSettings?.() || {}, now, logger })
    this.mediaLibrary = createMediaLibrary({
      store,
      workspaceDir: store?.workspaceDir || '',
      now,
      logger,
      getPhoneSerial: () => store?.getSettings?.()?.phone?.adb_serial || '',
      embedTexts: async (texts) => {
        if (this.stickerEngine && typeof this.stickerEngine.embedTexts === 'function') {
          return await this.stickerEngine.embedTexts(texts)
        }
        if (this.memeEngine && typeof this.memeEngine.embedTexts === 'function') {
          return await this.memeEngine.embedTexts(texts)
        }
        return null
      },
      getEmbeddingModel: () => {
        const s = store?.getSettings?.() || {}
        const cloud = resolveCloudServiceConfig('embedding', s)
        return String(cloud.model || s.stickers?.embedding_model || s.memory?.embedding?.model || 'BAAI/bge-m3')
      },
      describeImage: async ({ bytes, mediaType, contextText }) => {
        if (!this.mediaSense || !bytes?.byteLength) return null
        const res = await this.mediaSense.inspectImages([{ bytes, mediaType: mediaType || 'image/jpeg', name: 'asset' }], { text: contextText || '', maxImages: 1 }).catch(() => null)
        const item = res?.items?.[0]
        if (!item) return null
        return {
          label: String(item.userLabel || '').trim(),
          caption: String(item.caption || '').trim(),
          keywords: '',
        }
      },
    })
    try { this.mediaLibrary.syncLegacyTables() } catch {}
    try { this.mediaLibrary.backfillInboundOriginals() } catch {}
    try { this.mediaLibrary.syncWorkspaceIndex() } catch {}
    if (this.stickerEngine?.embedTexts || this.memeEngine?.embedTexts) {
      const t = setTimeout(() => {
        this.mediaLibrary?.embedMissing?.({ limit: 35, autoCaption: true }).catch(() => {})
      }, 4000)
      t.unref?.()
    }
    this.visualMemory = createVisualMemory({ store, mediaLibrary: this.mediaLibrary, now, logger })
    this.relayEngine = relayEngine
    this.exploration = exploration
    this.growthTracker = growthTracker
    this.bookshelf = bookshelf
    this.habitNotebook = habitNotebook
    this.onebot = onebot
    this.onManualStickerSent = onManualStickerSent
    this.onManualVoiceSent = onManualVoiceSent
    this.onUnmanagedPrivateReply = onUnmanagedPrivateReply
    this.resolveImage = resolveImage
    this.sendSticker = sendSticker
    this.sendVoice = sendVoice
    this.logger = logger
    this.now = now
    this.emotionState = createEmotionState({ store, now })
    this.tokenLedger = createTokenLedger({ store, now })
    this.tracer = createOtelTracer({ store, now })
    this.passiveCadence = createPassiveCadenceTracker()
    this.groupRegulars = createGroupRegularsCache({ now })
    this.toolOutputFolder = createToolOutputFolder({ maxChars: 3200, headChars: 1000, tailChars: 500, maxHandles: 32 })
    this._compactionDag = null
    this.kvDrift = createKvDriftSentinel({ now })
    this.handles = new Map() // sessionId -> AgentHandle
    this.disposers = []
    this.turnBuffers = new Map() // sessionId -> { resolve, events, preToolChain, steered }
    this.unmanagedTurnBuffers = new Map() // sessionId -> { qq, startSeq, events, emittedEvents, assistantSeqs }（捕获非插件托管的会话回复并自动转发至 QQ）
    this.timedOutSessions = new Map() // sessionId -> expiresAt（已超时/被打断的托管回合，防止其延迟 turn/end 掉入非托管通道重发）
    this.lastTurnSpans = new Map() // sessionId -> { startSeq, endSeq, assistantSeqs }（供鱼八股/撤回保护精准抹除未发出记录）
    this.sessionQueues = new Map() // sessionId -> Promise（按会话严格串行，防止并发覆盖吞回复）
    this.lastInboundImage = new Map() // sessionId -> { bytes, mediaType, name }（供大肥鱼主动偷图收藏/以图搜图，有界 LRU）
    this.imageSearcher = createDeepSeekImageSearcher()
    this.currentTurnHasImages = new Map() // sessionId -> boolean（仅限当前轮次是否带图，绝不永久锁死 multimodal 路由）
    this._turnAbortEpoch = new Map() // sessionId -> number（用于首字前补话打断在 ensureSession/beforeReply 阶段提前退出）
    this.lastGroupMessageId = new Map() // groupId -> 最新触发的群消息 message_id（供大肥鱼自主贴表情）
    this.lastMediaId = new Map() // sessionId -> string（最近收到的图片指纹 m_xxx，供大肥鱼自己改写图片描述/认领标签）
    this.lastMediaBrief = new Map() // sessionId -> string（本轮图片简洁媒体摘要）
    this.lastVisualRecallBlock = new Map() // sessionId -> string（统一图库向量按需召回块：仅文本+ID+路径，绝不硬塞原图）
    this.lastExploreHint = new Map() // sessionId -> string（每轮预消费 1 次自主探索小见闻，避免 getter 重复消耗）
    this.lastMediaArchiveText = new Map() // sessionId -> string（供 afterReply 写入长期记忆缓冲）
    this.lastMemPromptBlock = new Map() // sessionId -> string（五阶段记忆引擎本轮召回块）
    this.lastLearnPromptBlock = new Map() // sessionId -> string（自学习引擎本轮按需注入块）
    this.lastGengWikiHint = new Map() // sessionId -> string（梗Wiki语义命中热梗块）
    this.lastUserTurnText = new Map() // sessionId -> string（本轮用户消息，供酒馆世界书关键词触发）
    this.lastAutoMedia = new Map() // "private:<uid>" | "group:<gid>" -> { items, at, turnStartedAt }（上一轮兜底自动发出的语音/表情包，持久化防重启丢失）
    this._hydrateAutoMedia()
    this._inPhoneCallbackSessions = new Set() // sessionId（手机子Agent回调回报轮次中禁止重入派单）
    this.sdkCache = null
    this._toolMaskedAgents = new WeakMap()
  }

  _hydrateAutoMedia() {
    try {
      const saved = this.store?.getKv?.('last_auto_media', null)
      if (!saved || typeof saved !== 'object') return
      const now = this.now()
      for (const [k, rec] of Object.entries(saved)) {
        if (rec && Array.isArray(rec.items) && rec.items.length && now - Number(rec.at || 0) <= 30 * 60000) {
          this.lastAutoMedia.set(k, rec)
        }
      }
    } catch {}
  }

  _persistAutoMedia() {
    try {
      if (typeof this.store?.setKv !== 'function') return
      const obj = {}
      const now = this.now()
      for (const [k, rec] of this.lastAutoMedia.entries()) {
        if (rec && Array.isArray(rec.items) && rec.items.length && now - Number(rec.at || 0) <= 30 * 60000) {
          obj[k] = rec
        }
      }
      this.store.setKv('last_auto_media', obj)
    } catch {}
  }

  /** 记录或清理上一轮系统兜底概率自动发出的语音/表情包，让大肥鱼下一轮明确知道自己发了什么 */
  noteAutoMediaSent(info = {}) {
    const targetType = info?.targetType === 'group' ? 'group' : 'private'
    const targetId = String(info?.targetId || '').trim()
    if (!targetId) return
    const key = `${targetType}:${targetId}`
    if (info.kind === 'clear_before') {
      const cur = this.lastAutoMedia.get(key)
      if (cur && cur.at < Number(info.beforeTs || this.now())) {
        this.lastAutoMedia.delete(key)
        this._persistAutoMedia()
      }
      return
    }
    const at = Number(info.at || this.now())
    const turnStartedAt = Number(info.turnStartedAt || 0)
    const cur = this.lastAutoMedia.get(key)
    const sameTurn = Boolean(
      cur && (
        (turnStartedAt > 0 && cur.turnStartedAt > 0 && cur.turnStartedAt === turnStartedAt)
        || (turnStartedAt === 0 && cur.turnStartedAt === 0 && Math.abs(at - cur.at) <= 8000)
      )
    )
    const items = sameTurn ? [...cur.items] : []
    if (info.kind === 'voice') {
      items.push({
        kind: 'voice',
        text: String(info.text || '').trim().slice(0, 60),
        durationSec: Number(info.durationSec || 0),
        alsoSentText: Boolean(info.alsoSentText),
      })
    } else if (info.kind === 'sticker' || info.kind === 'media' || info.kind === 'meme') {
      const origin = info.origin === 'manual' ? 'manual' : 'auto'
      const action = origin === 'manual' ? '我发' : '系统自动贴'
      const tags = normalizeMediaTags(info.tags || [info.kind === 'meme' ? 'meme' : 'sticker', info.emotion || ''])
      const summary = [info.caption || info.name || '图片', info.visible_text ? `「${info.visible_text}」` : ''].filter(Boolean).join(' ')
      const unifiedLine = String(info.unifiedLine || '').trim() || formatMediaLine({
        action,
        id: String(info.mediaId || ''),
        at,
        tags,
        summary,
        filePath: String(info.file_path || '').trim(),
        includePath: true,
      })
      items.push({
        kind: 'sticker',
        origin,
        mediaId: String(info.mediaId || ''),
        name: String(info.name || '').trim().slice(0, 32),
        pack: String(info.pack || '').trim().slice(0, 24),
        emotion: String(info.emotion || '').trim().slice(0, 24),
        caption: String(info.caption || '').trim().slice(0, 80),
        visible_text: String(info.visible_text || '').trim().slice(0, 40),
        file_path: String(info.file_path || '').trim(),
        unifiedLine,
      })
    } else {
      return
    }
    this.lastAutoMedia.set(key, { items: items.slice(-4), at, turnStartedAt })
    this._persistAutoMedia()
  }

  _buildAutoMediaHint(targetKey) {
    const rec = this.lastAutoMedia.get(targetKey)
    if (!rec || !Array.isArray(rec.items) || !rec.items.length) return ''
    if (this.now() - Number(rec.at || 0) > 30 * 60000) {
      this.lastAutoMedia.delete(targetKey)
      this._persistAutoMedia()
      return ''
    }
    let hasMediaPath = false
    const lines = []
    for (const it of rec.items) {
      if (it.kind === 'voice') {
        const mode = it.alsoSentText ? '字+语音' : '语音直发'
        lines.push(`- 语音「${it.text}」(${mode})`)
        continue
      }
      if (it.file_path) hasMediaPath = true
      const line = it.unifiedLine || formatMediaLine({
        action: it.origin === 'manual' ? '我发' : '系统自动贴',
        id: it.mediaId || '',
        at: rec.at,
        tags: [it.emotion || 'sticker'],
        summary: [it.caption || it.name || '表情包', it.visible_text ? `「${it.visible_text}」` : ''].filter(Boolean).join(' '),
        filePath: it.file_path || '',
        includePath: true,
      })
      lines.push(`- ${line}`)
    }
    if (!lines.length) return ''
    const tip = hasMediaPath ? '（要细看图调 read_image(路径)，别瞎猜）' : ''
    return `[上轮已发媒体]${tip}\n${lines.join('\n')}`
  }

  async _sdk() {
    if (!this.sdkCache) {
      const [llm, agent] = await Promise.all([
        import('@deepseek-ai/dsh-llm').catch(() => ({})),
        import('@deepseek-ai/dsh-agent').catch(() => ({})),
      ])
      this.sdkCache = { ...llm, ...agent }
    }
    return this.sdkCache
  }

  /** 监测最近几条助手回复是否陷入“句末习惯性加 emoji”惯性，命中时给出轻量化临场纠偏 */
  _buildEmojiRhythmHint(qq) {
    if (!qq || typeof this.store.recentTimeline !== 'function') return ''
    try {
      const recentAssistant = this.store.recentTimeline(qq, 10)
        .filter(e => e.role === 'assistant')
        .map(e => String(e.content || '').replace(/^\[语音\]\s*/, '').trim())
        .filter(Boolean)
        .slice(-4)
      if (recentAssistant.length < 2) return ''
      const trailingFlags = recentAssistant.map(t => TRAILING_EMOJI_RE.test(t))
      const last3Count = trailingFlags.slice(-3).filter(Boolean).length
      const last4Count = trailingFlags.filter(Boolean).length
      const lastIsTrailing = trailingFlags.at(-1) === true
      if (last3Count >= 2 || (lastIsTrailing && last4Count >= 2)) {
        return '刚连着句尾带 emoji 了，这轮先纯文字，别拿 emoji 当句号。'
      }
    } catch {}
    return ''
  }

  _getCompactionDag() {
    if (!this._compactionDag && this.store?.dataDir) {
      this._compactionDag = new CompactionDagStore(join(this.store.dataDir, 'memory-engine.sqlite'))
      this._compactionDag.init()
    }
    return this._compactionDag
  }

  _canonicalWorkspaceDir() {
    try { return realpathSync(this.store.workspaceDir) } catch { return this.store.workspaceDir }
  }

  _sessionPrefix() {
    return this.store?.sessionPrefix || 'dafeiyu'
  }

  /** 判断某 sessionId 是否归属当前角色卡（精确匹配 -qq-private- / -qq-group- 边界，彻底消除 evil vs evil-otto 前缀碰撞） */
  _ownsSessionId(sid) {
    const s = String(sid || '').trim()
    if (!s) return false
    const prefix = this._sessionPrefix()
    if (s.startsWith(`${prefix}-qq-private-`) || s.startsWith(`${prefix}-qq-group-`)) return true
    if (prefix === 'dafeiyu') {
      return s.startsWith('dafeiyu-') && !s.startsWith('dafeiyu-p-')
    }
    return false
  }

  _privateSid(uid) {
    const u = String(uid || '').trim()
    return u ? `${this._sessionPrefix()}-qq-private-${u}` : ''
  }

  _groupSid(gid) {
    const g = String(gid || '').trim()
    return g ? `${this._sessionPrefix()}-qq-group-${g}` : ''
  }

  _matchPrivateSid(sid) {
    const prefix = `${this._sessionPrefix()}-qq-private-`
    const s = String(sid || '').trim()
    if (!s.startsWith(prefix)) return null
    const m = /^(wx_u_[0-9a-f]+|\d+)(?:-[a-z0-9]+)?$/i.exec(s.slice(prefix.length))
    return m ? m[1] : null
  }

  _matchGroupSid(sid) {
    const prefix = `${this._sessionPrefix()}-qq-group-`
    const s = String(sid || '').trim()
    if (!s.startsWith(prefix)) return null
    const m = /^(wx_g_[0-9a-f]+|\d+)(?:-[a-z0-9]+)?$/i.exec(s.slice(prefix.length))
    return m ? m[1] : null
  }

  isOurAgent(agent) {
    const session = agent?.session
    if (!session) return false
    const sid = sidOf(agent)
    if (this._ownsSessionId(sid)) return true
    // 若明确归属其他角色卡（dafeiyu-p-xxx）则绝不凭 cwd 越界认领
    if (/^dafeiyu-p-/i.test(sid)) return false
    const cwd = session.header?.cwd
    if (cwd && (cwd === this.store.workspaceDir || cwd === this._canonicalWorkspaceDir())) return true
    return false
  }

  isGroupAgent(agent) {
    const sid = sidOf(agent)
    return Boolean(this._matchGroupSid(sid)) || /-qq-group-/i.test(sid)
  }

  groupIdOf(agent) {
    return this._matchGroupSid(sidOf(agent)) || ''
  }

  isPrivateAgent(agent) {
    if (!this.isOurAgent(agent)) return false
    const sid = sidOf(agent)
    if (this.isGroupAgent(agent)) return false
    return Boolean(this._matchPrivateSid(sid)) || !sid.startsWith('dafeiyu-')
  }

  isOwnerUserId(userId = '') {
    const ownerQq = String(this.store?.getSettings?.()?.onebot?.owner_qq || '').trim()
    if (!ownerQq) return true
    return String(userId || '').trim() === ownerQq
  }

  isOwnerPrivateAgent(agent) {
    if (!this.isPrivateAgent(agent)) return false
    const qq = this.targetQqOf(agent)
    return this.isOwnerUserId(qq)
  }

  /** 给陪伴会话套上工具白名单：主人私聊留陪伴工具 + 文件读写/检索 + 联网；群聊与非主人私聊仅留陪伴 + 看图 + 联网。 */
  _applySessionToolAllowlist(agent, { force = false } = {}) {
    if (!agent) return
    if (!force && this._toolMaskedAgents.has(agent)) return
    const prevOff = this._toolMaskedAgents.get(agent)
    if (typeof prevOff === 'function') {
      try { prevOff() } catch {}
      this._toolMaskedAgents.delete(agent)
    }
    const scopedTools = agent.ctx?.tools
    if (!scopedTools || typeof scopedTools.restrict !== 'function') return
    const tools = svc(this.ctx, 'tools')
    if (!tools?.getAll && !tools?.names) return
    let visible = []
    try {
      visible = tools.getAll?.(agent) || []
    } catch (err) {
      console.warn('[大肥鱼陪伴] 读取会话工具列表失败，未设置工具白名单:', err?.message || err)
      return
    }
    // allow 名单要按「注册名」来定，不能只看本轮可见工具：
    // dafeiyu_tieba / dafeiyu_qq_social 等工具由 when 按话题显隐，若此刻没露出来也必须保留，后面话题对上了才能出现。
    let registeredNames = []
    try {
      const known = tools.names?.(agent)?.restrictable
      registeredNames = known ? [...known] : visible.map(t => t?.name)
    } catch {
      registeredNames = visible.map(t => t?.name)
    }
    const isGroup = this.isGroupAgent(agent)
    const isOwner = !isGroup && this.isOwnerPrivateAgent(agent)
    const allowed = selectCompanionSessionTools(registeredNames, { isGroup, isOwner })
    if (!allowed.length) {
      console.warn('[大肥鱼陪伴] 会话工具白名单为空，跳过设置')
      return
    }
    try {
      let off
      try {
        off = scopedTools.restrict({ allow: allowed })
      } catch (err) {
        // 个别工具若只属于当前作用域自身，allow 校验会拒收；退化为隐藏其余继承工具。
        const allowedSet = new Set(allowed)
        const deny = visible.map(t => t?.name).filter(n => n && !allowedSet.has(n))
        if (!deny.length) throw err
        off = scopedTools.restrict({ deny })
      }
      this._toolMaskedAgents.set(agent, typeof off === 'function' ? off : () => {})
      if (typeof off === 'function') this.disposers.push(off)
      console.log(`[大肥鱼陪伴] 会话工具已收敛为 ${allowed.length} 个(${isGroup ? 'group' : (isOwner ? 'owner' : 'private')}): ${allowed.join(', ')}`)
    } catch (err) {
      console.warn('[大肥鱼陪伴] 设置会话工具白名单失败:', err?.message || err)
    }
  }

  async _resolveSessionPreset(presets, { isOwner = false } = {}) {
    const chatCfg = this.store.getSettings().chat || {}
    const preferredPreset = chatCfg.agent_preset_id || 'chat'
    const wantOwnerFs = isOwner && chatCfg.owner_file_tools_enabled !== false
    if (!presets?.resolve) return wantOwnerFs ? 'chat-owner' : preferredPreset
    if (wantOwnerFs) {
      try {
        const resolvedOwner = await presets.resolve('chat-owner')
        if (resolvedOwner?.id) return resolvedOwner.id
      } catch {}
    }
    try {
      const resolved = await presets.resolve(preferredPreset)
      if (resolved?.id) return resolved.id
    } catch {}
    try {
      return (await presets.resolve(undefined))?.id
    } catch {
      return undefined
    }
  }

  /** 让已存活的大肥鱼 agent 重新绑定到当前对应预设（主人私聊自动升级为含文件读写的 chat-owner），并刷新白名单。 */
  async _recomposeAgentPreset(agent) {
    const presets = svc(this.ctx, 'agentPresets')
    if (!presets?.recompose || !agent?.ctx) return
    const isOwner = this.isOwnerPrivateAgent(agent)
    const presetId = isOwner
      ? (await this._resolveSessionPreset(presets, { isOwner: true })) || agent.session?.header?.agentPreset || 'chat'
      : (agent.session?.header?.agentPreset || this.store.getSettings().chat?.agent_preset_id || 'chat')
    try {
      await presets.recompose(agent.ctx, presetId)
      this._applySessionToolAllowlist(agent, { force: true })
    } catch (err) {
      console.warn(`[大肥鱼陪伴] 重新绑定预设 ${presetId} 失败:`, err?.message || err)
    }
  }

  _getCompactionSettings() {
    return sanitizeCompactionSettings(this.store.getSettings().chat?.compaction || {})
  }

  _findCompactionAgent(sessionId = '') {
    const agents = svc(this.ctx, 'agents')
    const list = (agents?.list?.() || []).filter(a => this.isOurAgent(a))
    if (sessionId) {
      const exact = list.find(a => sidOf(a) === sessionId)
      if (exact) return exact
      try {
        const got = agents?.get?.(sessionId)
        if (got && this.isOurAgent(got)) return got
      } catch {}
      return null
    }
    const ownerQq = String(this.store.getSettings().onebot?.owner_qq || '')
    if (ownerQq) {
      const priv = list.find(a => sidOf(a) === this._privateSid(ownerQq))
      if (priv) return priv
    }
    return list.find(a => this.isPrivateAgent(a)) || list[0] || null
  }

  _compactionEngineFor(agent) {
    try {
      const presets = svc(this.ctx, 'agentPresets')
      const engine = presets?.serviceFor?.(agent, 'compaction')
      if (engine?.compactNow) return engine
    } catch {}
    try {
      const engine = agent?.ctx?.get?.('compaction') ?? agent?.ctx?.compaction
      if (engine?.compactNow) return engine
    } catch {}
    try {
      const engine = svc(this.ctx, 'compaction')
      if (engine?.compactNow) return engine
    } catch {}
    return null
  }

  _compactionHistory(session) {
    const out = { compactions: 0, last_summary: '', last_at: 0, last_error: '', last_shadowed_tokens: 0, last_provider: '', last_model: '' }
    try {
      const end = Number(session?.seq || 0)
      for (let seq = 1; seq <= end; seq += 1) {
        const ev = session.eventAt(seq)
        if (!ev) continue
        if (ev.type === 'compaction/summary') {
          out.compactions += 1
          const summary = Array.isArray(ev.data?.summary) ? ev.data.summary : []
          out.last_summary = summary.map(b => b?.type === 'text' ? String(b.text || '') : '').join('\n').trim()
          out.last_at = Number(ev.time || 0) || out.last_at
          out.last_shadowed_tokens = Number(ev.data?.shadowedTokenCount || 0)
          out.last_provider = String(ev.data?.provider || '')
          out.last_model = String(ev.data?.model || '')
          out.last_error = ''
        } else if (ev.type === 'compaction/end' && ev.data?.error) {
          out.last_error = String(ev.data.error)
        }
      }
    } catch {}
    return out
  }

  async _measureCompaction(agent) {
    const session = agent.session
    const header = session.requestHeader?.()
    const cfg = header?.config || {}
    const sel = svc(this.ctx, 'agentDefaultModel')?.currentSelection?.() || {}
    const provider = cfg.provider || sel.provider || agent.options?.provider || ''
    const model = cfg.model || sel.model || agent.options?.model || ''
    let tokens = 0
    try {
      const meter = svc(this.ctx, 'tokenMeter')
      if (meter?.measure) tokens = Number(meter.measure(session, header).totalTokens || 0)
    } catch {}
    if (!tokens) {
      try {
        const end = Number(session.seq || 0)
        for (let seq = end; seq >= 1 && seq > end - 400; seq -= 1) {
          const ev = session.eventAt(seq)
          if (ev?.type !== 'assistant/message') continue
          const u = ev.data?.usage
          if (!u) continue
          tokens = Number(u.inputTokens || 0) + Number(u.cacheReadTokens || 0) + Number(u.cacheWriteTokens || 0) + Number(u.outputTokens || 0)
          break
        }
      } catch {}
    }
    let contextWindow = 1_000_000
    try {
      const llm = svc(this.ctx, 'llm')
      if (provider && model && llm?.resolveModelInfo) {
        const info = await llm.resolveModelInfo(provider, model)
        contextWindow = Number(info?.context?.contextWindow) || contextWindow
      }
    } catch {}
    return { tokens, context_window: contextWindow, provider, model }
  }

  async getCompactionStatus() {
    const settings = this._getCompactionSettings()
    const agents = svc(this.ctx, 'agents')
    const sessions = []
    const seen = new Set()
    for (const agent of agents?.list?.() || []) {
      if (!this.isOurAgent(agent)) continue
      const sid = sidOf(agent)
      if (!sid || seen.has(sid)) continue
      seen.add(sid)
      const info = await this._measureCompaction(agent)
      const hist = this._compactionHistory(agent.session)
      const thresholdTokens = Math.floor(info.context_window * settings.thresholdRatio)
      sessions.push({
        session_id: sid,
        kind: this.isGroupAgent(agent) ? 'group' : 'private',
        live: true,
        tokens: info.tokens,
        context_window: info.context_window,
        threshold_tokens: thresholdTokens,
        threshold_percent: Math.round(settings.thresholdRatio * 1000) / 10,
        percent: info.context_window ? Math.round((info.tokens / info.context_window) * 1000) / 10 : 0,
        provider: info.provider,
        model: info.model,
        compactions: hist.compactions,
        last_summary: hist.last_summary.slice(0, 800),
        last_at: hist.last_at,
        last_error: hist.last_error,
        last_shadowed_tokens: hist.last_shadowed_tokens,
        last_provider: hist.last_provider,
        last_model: hist.last_model,
      })
    }

    // 补充发现已持久化在磁盘上但尚未唤醒（休眠态）的大肥鱼会话
    const persisted = svc(this.ctx, 'sessionPersistence')
    const persistedSnaps = new Map()
    if (persisted?.list) {
      try {
        const listed = await persisted.list()
        const arr = Array.isArray(listed) ? listed : (listed && typeof listed[Symbol.asyncIterator] === 'function' ? await (async () => { const a = []; for await (const x of listed) a.push(x); return a })() : (listed && typeof listed[Symbol.iterator] === 'function' ? [...listed] : []))
        for (const snap of arr) {
          const id = String(snap?.header?.id || snap?.id || '').trim()
          if (!id || seen.has(id)) continue
          if (this._matchPrivateSid(id) || this._matchGroupSid(id)) {
            persistedSnaps.set(id, snap)
          }
        }
      } catch {}
    }
    // 兜底：若 persistence.list 不可用或未列全，按已配置主人 QQ 与白名单群探活
    if (persisted?.stat || persisted?.open) {
      const cfg = this.store.getSettings()
      const probeIds = []
      const ownerQq = String(cfg.onebot?.owner_qq || '').trim()
      if (ownerQq) probeIds.push(this._privateSid(ownerQq))
      for (const qq of (cfg.onebot?.allowed_private_qqs || [])) {
        const s = String(qq || '').trim()
        if (s) probeIds.push(this._privateSid(s))
      }
      for (const gid of (cfg.onebot?.allowed_group_qqs || [])) {
        const s = String(gid || '').trim()
        if (s) probeIds.push(this._groupSid(s))
      }
      for (const pid of probeIds) {
        if (seen.has(pid) || persistedSnaps.has(pid)) continue
        try {
          if (persisted.stat) {
            const st = await persisted.stat(pid).catch(() => null)
            if (st?.header?.id) persistedSnaps.set(pid, st)
          } else {
            const chk = await this._hasPersistedSession(pid)
            if (chk.exists) persistedSnaps.set(pid, { header: { id: pid } })
          }
        } catch {}
      }
    }

    if (persistedSnaps.size > 0) {
      const recentMetrics = typeof this.store.recentMetrics === 'function' ? this.store.recentMetrics(80) : []
      const metricBySid = new Map()
      for (const m of recentMetrics) {
        const msid = String(m.session_id || '')
        if (msid && !metricBySid.has(msid)) metricBySid.set(msid, m)
      }
      const sel = svc(this.ctx, 'agentDefaultModel')?.currentSelection?.() || {}
      let defaultContextWindow = 1_000_000
      try {
        const llm = svc(this.ctx, 'llm')
        if (sel.provider && sel.model && llm?.resolveModelInfo) {
          const info = await llm.resolveModelInfo(sel.provider, sel.model)
          defaultContextWindow = Number(info?.context?.contextWindow) || defaultContextWindow
        }
      } catch {}
      const thresholdTokens = Math.floor(defaultContextWindow * settings.thresholdRatio)

      for (const [sid, snap] of persistedSnaps.entries()) {
        const m = metricBySid.get(sid)
        const tokens = m ? (Number(m.input_tokens || 0) + Number(m.output_tokens || 0)) : 0
        sessions.push({
          session_id: sid,
          kind: this._matchGroupSid(sid) ? 'group' : 'private',
          live: false,
          tokens,
          context_window: defaultContextWindow,
          threshold_tokens: thresholdTokens,
          threshold_percent: Math.round(settings.thresholdRatio * 1000) / 10,
          percent: defaultContextWindow ? Math.round((tokens / defaultContextWindow) * 1000) / 10 : 0,
          provider: sel.provider || '',
          model: sel.model || '',
          compactions: 0,
          last_summary: '',
          last_at: Number(m?.created_at || snap?.header?.updatedAt || 0),
          last_error: '',
          last_shadowed_tokens: 0,
          last_provider: '',
          last_model: '',
          size_bytes: Number(snap?.sizeBytes || 0),
          event_count: Number(snap?.eventCount || 0),
        })
      }
    }

    sessions.sort((a, b) => {
      if (a.live !== b.live) return a.live ? -1 : 1
      if (a.kind !== b.kind) return (a.kind === 'group' ? 1 : 0) - (b.kind === 'group' ? 1 : 0)
      return (b.tokens || 0) - (a.tokens || 0)
    })
    return { settings, engine: 'dafeiyu-clean-summary', sessions }
  }

  async compactDafeiyuSession(sessionId = '') {
    let agent = this._findCompactionAgent(sessionId)
    if (!agent && sessionId) {
      // 若指定的是已持久化的休眠会话，自动唤醒后再压缩
      const privUid = this._matchPrivateSid(sessionId)
      const grpGid = this._matchGroupSid(sessionId)
      if (privUid) {
        const got = await this.ensurePrivateSession(privUid, '')
        agent = got?.agent || null
      } else if (grpGid) {
        const got = await this.ensureGroupSession(grpGid)
        agent = got?.agent || null
      }
    }
    if (!agent && sessionId) throw new Error('找不到这个会话；请先给大肥鱼发一条消息建立会话再压')
    if (!agent) {
      const ownerQq = String(this.store.getSettings().onebot?.owner_qq || '')
      if (!ownerQq) throw new Error('还没有配置主人 QQ，无法创建私聊会话')
      const got = await this.ensurePrivateSession(ownerQq, '主人')
      agent = got?.agent || null
    }
    if (!agent) throw new Error('当前没有存活的大肥鱼会话')
    const engine = this._compactionEngineFor(agent)
    if (!engine?.compactNow) throw new Error('当前会话没有挂载可用的压缩引擎（需要 chat 预设使用 dsh-dafeiyu-companion/compaction）')
    const before = await this._measureCompaction(agent)
    const ac = new AbortController()
    const timer = setTimeout(() => ac.abort(new Error('手动压缩超时（120 秒）')), 120000)
    try {
      const result = await engine.compactNow(agent, ac.signal)
      const after = await this._measureCompaction(agent)
      const hist = this._compactionHistory(agent.session)
      return {
        session_id: sidOf(agent),
        compacted: result !== null,
        before_tokens: before.tokens,
        after_tokens: after.tokens,
        shadowed_tokens: result?.shadowedTokenCount || hist.last_shadowed_tokens,
        compactions: hist.compactions,
        summary: hist.last_summary || (Array.isArray(result?.summary) ? result.summary.map(b => b?.text || '').join('\n') : ''),
      }
    } catch (err) {
      throw new Error('压缩失败：' + (err?.message || err))
    } finally {
      clearTimeout(timer)
    }
  }

  /**
   * 尝试抹除指定 seq 区间：
   * 注意：DSH 0.4 V4 会话格式将 developer/message 归为严格 step-scoped 事件（必须位于开放 turn/step 内且携带合法 turn/step），
   * 在 turn/end 之后向 session.append('developer/message', ...) 会直接触发持久化 worker 校验异常
   * （"developer/message turn must be a non-negative safe integer" / "does not match an open turn and step"）并打死会话写入器。
   * 因此此处安全跳过直接篡改底层日志，交由 DSH 原生 turn/end(aborted) 与新轮次自然衔接。
   */
  suppressSessionRange(sessionId, { startSeq, endSeq, reason = 'suppressed' } = {}) {
    const sid = String(sessionId || '').trim()
    if (!sid || !Number.isSafeInteger(startSeq) || !Number.isSafeInteger(endSeq) || endSeq < startSeq) {
      return { ok: false, reason: 'invalid_range' }
    }
    return { ok: false, reason: 'v4_immutable_turn_log', skipped: true, sid, reasonTag: String(reason || 'suppressed') }
  }

  /** 抹除指定私聊用户最近一轮被拦截（撤回沉默 / 鱼八股 / 主动静默 / 发送失败）的会话记录 */
  suppressLastPrivateTurn(userId, { reason = 'suppressed', includeUser = true } = {}) {
    const sid = this._privateSid(userId)
    const span = this.lastTurnSpans.get(sid)
    if (!span) return { ok: false, reason: 'no_span' }
    if (includeUser) {
      return this.suppressSessionRange(sid, { startSeq: span.startSeq, endSeq: span.endSeq, reason })
    }
    if (!Array.isArray(span.assistantSeqs) || !span.assistantSeqs.length) {
      return { ok: false, reason: 'no_assistant_seqs' }
    }
    return this.suppressSessionRange(sid, {
      startSeq: span.assistantSeqs[0],
      endSeq: span.assistantSeqs[span.assistantSeqs.length - 1],
      reason,
    })
  }

  /**
   * QQ 旁路消息同步占位：
   * DSH 0.4 V4 会话格式严禁在开放 turn/step 之外直接 session.append('assistant/message', { turn: 0, step: 0 })，
   * 否则会触发持久化 worker 校验失败并锁死整个会话。旁路快捷指令等记录统一由 SQLite timeline_events 持久保存。
   */
  async mirrorQqExchangeToSession({ userId, userText = '', assistantText = '', reason = 'qq-mirror' } = {}) {
    const qq = String(userId || '').trim()
    const uTxt = String(userText || '').trim()
    const aTxt = String(assistantText || '').trim()
    if (!qq || (!uTxt && !aTxt)) return { ok: false, reason: 'empty' }
    return { ok: false, reason: 'v4_immutable_turn_log', skipped: true, userSeq: null, assistantSeq: null, reasonTag: String(reason || 'qq-mirror') }
  }

  targetQqOf(agent) {
    if (this.isGroupAgent(agent)) return ''
    const sid = sidOf(agent)
    const matched = this._matchPrivateSid(sid)
    if (matched) return matched
    return this.store.getSettings().onebot?.owner_qq || ''
  }

  /** 解析当前轮次实际的回复通道目标（主人微信合并进 QQ 会话时，工具发表情/梗图仍准确发回微信） */
  activeReplyTargetOf(agent) {
    if (this.isGroupAgent(agent)) return { type: 'group', id: this.groupIdOf(agent) }
    const sid = sidOf(agent)
    const override = this.activePrivateReplyTarget?.get(sid)
    return { type: 'private', id: override || this.targetQqOf(agent) }
  }

  /** 无状态后台 LLM 调用（用于轻量贴吧互动、群聊自判、日记、记忆总结，绝不污染主会话） */
  async backgroundLlmCall(prompt, { usePersona = false, thinking = false, scene = 'tieba', provider = '', model = '', maxTokens = 0, timeoutMs = 90000 } = {}) {
    const llm = svc(this.ctx, 'llm')
    const selection = svc(this.ctx, 'agentDefaultModel')?.currentSelection?.()
    const targetProvider = String(provider || '').trim() || selection?.provider || ''
    const targetModel = String(model || '').trim() || selection?.model || ''
    if (!llm?.stream || !targetProvider || !targetModel) return ''

    const wantThinking = Boolean(usePersona || thinking)
    let reasoningEffort = (targetProvider === selection?.provider && targetModel === selection?.model)
      ? selection?.reasoningEffort
      : undefined
    try {
      if (typeof llm.prepareCall === 'function') {
        const prepared = await llm.prepareCall({ provider: targetProvider, model: targetModel })
        const efforts = prepared?.model?.reasoningEfforts || prepared?.reasoningEfforts || []
        if (Array.isArray(efforts) && efforts.length) {
          if (wantThinking) {
            // 贴吧发帖/回帖/热评学习开启思考（优先 medium/high），让模型能做出二层反转和抽象联想
            reasoningEffort = efforts.includes('medium')
              ? 'medium'
              : (efforts.includes('high') ? 'high' : efforts[Math.min(1, efforts.length - 1)])
          } else {
            // 日常轻量后台任务（群聊自判/日记等）选最低档，速度快、省 Token
            reasoningEffort = efforts[0]
          }
        }
      }
    } catch {}

    const s = this.store.getSettings()
    const roleLabel = String(s.role_name || '大肥鱼').trim() || '大肥鱼'
    let system = `你是${roleLabel}的后台轻量化助手，严格按要求直接输出结果，不输出多余解释。`
    if (usePersona && (s.persona || s.tavern_persona?.presets?.length)) {
      const compiled = compileTavernPrompt(s, {
        scene: scene || 'tieba',
        query: String(prompt || '').slice(0, 500),
        lifeState: this.life?.tickLifeState?.() || null,
        now: this.now(),
      })
      system = [compiled.systemPrompt, compiled.postHistoryPrompt].filter(Boolean).join('\n\n')
    }

    const explicitMax = Number(maxTokens)
    const resolvedMaxTokens = Number.isFinite(explicitMax) && explicitMax > 0
      ? Math.max(64, Math.min(16384, Math.round(explicitMax)))
      : (wantThinking ? 8192 : 1600)

    const controller = new AbortController()
    const safeTimeout = Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0 ? Number(timeoutMs) : 90000
    const timer = setTimeout(() => controller.abort(new Error(`后台模型调用超时 (${safeTimeout}ms)`)), safeTimeout)
    timer.unref?.()

    const request = {
      provider: targetProvider,
      model: targetModel,
      ...(reasoningEffort ? { reasoningEffort } : {}),
      system,
      messages: [
        { role: 'user', content: [{ type: 'text', text: String(prompt) }] },
      ],
      maxTokens: resolvedMaxTokens,
      signal: controller.signal,
    }
    let out = ''
    let finishErr = ''
    try {
      const stream = llm.stream(request)
      const iter = stream[Symbol.asyncIterator]()
      while (true) {
        const nextPromise = iter.next()
        const abortPromise = new Promise((_, rej) => {
          if (controller.signal.aborted) rej(controller.signal.reason || new Error('后台模型调用超时'))
          else controller.signal.addEventListener('abort', () => rej(controller.signal.reason || new Error('后台模型调用超时')), { once: true })
        })
        const { done, value: chunk } = await Promise.race([nextPromise, abortPromise])
        if (done) break
        if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') out += chunk.text
        if (chunk?.type === 'finish' && chunk?.reason?.kind === 'error') {
          finishErr = chunk.reason?.failure?.message || chunk.reason?.failure?.code || JSON.stringify(chunk.reason)
        }
      }
    } finally {
      clearTimeout(timer)
    }
    if (finishErr && !out.trim()) {
      console.warn('[大肥鱼陪伴] backgroundLlmCall 失败:', finishErr)
      throw new Error(`后台模型调用失败: ${finishErr}`)
    }
    return out.trim()
  }

  /**
   * 人设实验室：只读还原线上完整 System Prompt（静态人设 + 动态生活/记忆/学习上下文，绝不写库或污染会话）
   */
  async assembleFullPromptForLab({ persona = null, roleName = null, scene = 'private', query = '' } = {}) {
    const s = this.store.getSettings()
    const normScene = String(scene || 'private').toLowerCase()
    const isGroup = normScene === 'group'
    const isTieba = normScene === 'tieba'
    const role = String(roleName ?? s.role_name ?? '小鲸鱼')
    const personaText = String(persona !== null && persona !== undefined ? persona : (s.persona || ''))
    let staticPrompt = ''
    if (persona === null && s.tavern_persona?.enabled !== false && s.tavern_persona?.presets?.length) {
      const compiled = compileTavernPrompt({ ...s, role_name: role }, {
        scene: isTieba ? 'tieba' : (isGroup ? 'group' : 'private'),
        query: String(query || ''),
        lifeState: this.life?.tickLifeState?.() || null,
        now: this.now(),
      })
      staticPrompt = [compiled.systemPrompt, compiled.postHistoryPrompt].filter(Boolean).join('\n\n')
    } else {
      staticPrompt = isTieba
        ? [
            `【角色设定 · ${role}】`,
            personaText,
            '【当前场景：公开贴吧】你现在正在百度贴吧看帖、回帖或发帖，面对的是吧友而不是私聊主人。像普通爱吃瓜的熟人吧友一样直接聊帖子里的具体事情、接梗或吐个槽；不要每条回帖结尾都挂“喵”，不要使用「」『』——或句末句号，绝不泄露主人的私聊隐私；直接输出 1 句自然短回帖正文（12~50字），不输出多余解释。',
          ].join('\n')
        : buildStaticPersonaSection(s, { personaOverride: persona, roleNameOverride: roleName })
    }
    const ownerQq = String(s.onebot?.owner_qq || '').trim()
    const q = String(query || '').trim()

    let dynamicContext = ''
    if (isTieba) {
      const OWNER_PRIVACY_RE = /主人.{0,10}(自称|经济|不宽裕|喜欢|不玩|私聊|秘密|住|学校|专业|工作|家人|考试|感情|抑郁|生病)/
      const pubLife = this.life.buildDynamicContext('')
      let v5TiebaLines = []
      if (this.memoryAdapter && typeof this.memoryAdapter.beforeReply === 'function') {
        try {
          const rec = await this.memoryAdapter.beforeReply({
            personaId: 'default',
            channel: 'tieba',
            sessionId: 'tieba:public',
            userId: '',
            mergedUserText: q || '贴吧',
            extraSessionIds: ownerQq ? [this._privateSid(ownerQq)] : [],
          })
          const pubPinned = (rec?.pinned || []).map(m => String(m?.content || '').trim()).filter(c => c && !OWNER_PRIVACY_RE.test(c)).slice(0, 5)
          const v5Rec = (rec?.recalled || []).map(m => String(m?.content || '').trim()).filter(c => c && !OWNER_PRIVACY_RE.test(c)).slice(0, 4)
          if (pubPinned.length) v5TiebaLines.push('记住的底线：\n' + pubPinned.map(c => `- ${c}`).join('\n'))
          if (v5Rec.length) v5TiebaLines.push('以前在贴吧聊过：\n' + v5Rec.map(c => `- ${c.slice(0, 95)}`).join('\n'))
        } catch {}
      }
      const recentSelf = (this.store.listTiebaOutbox?.(15) || [])
        .filter(r => r.status === 'confirmed' && String(r.body || '').trim())
        .slice(0, 5)
        .map(r => `- [${r.bar || '贴吧'}吧] ${String(r.body || '').replace(/\s+/g, ' ').slice(0, 50)}`)
      const legacyTieba = (!this.memoryAdapter && this.memoryEngine && typeof this.memoryEngine.recallMemories === 'function')
        ? (this.memoryEngine.recallMemories({ target_qq: '', query: q || '贴吧', kind: 'tieba', topK: 4, reinforce: false }) || [])
            .map(m => String(m?.content || '').replace(/\s+/g, ' ').trim())
            .filter(c => c && !OWNER_PRIVACY_RE.test(c))
            .slice(0, 3)
            .map(c => `- ${c.slice(0, 95)}`)
        : []
      let v2TiebaLearn = ''
      if (this.learningAdapter && q) {
        try {
          const lr = typeof this.learningAdapter.beforeReplyAsync === 'function'
            ? await this.learningAdapter.beforeReplyAsync({ scopeId: 'tieba:lab', userId: '', query: q, recordUse: false })
            : this.learningAdapter.beforeReply({ scopeId: 'tieba:lab', userId: '', query: q, recordUse: false })
          v2TiebaLearn = String(lr?.promptBlock || '').slice(0, 280)
        } catch {}
      }
      dynamicContext = [
        pubLife ? pubLife.split('\n').slice(0, 4).join('\n') : '',
        ...v5TiebaLines,
        recentSelf.length ? `最近在贴吧回过：\n${recentSelf.join('\n')}` : '',
        legacyTieba.length ? `贴吧旧印象：\n${legacyTieba.join('\n')}` : '',
        v2TiebaLearn,
      ].filter(Boolean).join('\n\n')
    } else if (isGroup) {
      const lifeText = this.life.buildDynamicContext('')
      let v2GroupLearn = ''
      if (this.learningAdapter && q) {
        try {
          const lr = typeof this.learningAdapter.beforeReplyAsync === 'function'
            ? await this.learningAdapter.beforeReplyAsync({ chatType: 'group', targetId: 'lab', userId: '', query: q, recordUse: false })
            : this.learningAdapter.beforeReply({ chatType: 'group', targetId: 'lab', userId: '', query: q, recordUse: false })
          v2GroupLearn = lr?.promptBlock || ''
        } catch {}
      }
      const stickerCount = this.store.listStickers({ limit: 1 }).length
      dynamicContext = [
        lifeText,
        v2GroupLearn,
        TOOL_BOUNDARY_NOTE,
        '公开群里只聊群内事，不透主人私聊。',
        stickerCount ? '想配图/发梗图/查本群图库或偷图打标调 dafeiyu_media（每轮最多发一张）。' : '',
      ].filter(Boolean).join('\n').slice(0, 2200)
    } else {
      const chatCfg = s.chat || {}
      const budget = Math.max(500, Math.min(2600, Number(chatCfg.dynamic_context_budget ?? 1400)))
      const lifeText = this.life.buildDynamicContext(ownerQq)
      const rawLegacyMemText = (!this.memoryAdapter && this.memoryEngine) ? this.memoryEngine.buildMemoryPack(ownerQq, q) : ''
      let v5MemText = ''
      let v2LearnText = ''
      let sharedQueryVec = null
      if (this.memoryAdapter && ownerQq && q) {
        try {
          const rec = await this.memoryAdapter.beforeReply({
            personaId: 'default',
            channel: 'qq',
            sessionId: this._privateSid(ownerQq),
            userId: ownerQq,
            mergedUserText: q,
            extraSessionIds: /(?:贴吧|吧友|大肥鱼吧|图拉丁吧|发帖|回帖|巡楼|水帖)/.test(String(query || '')) ? ['tieba:public'] : [],
          })
          v5MemText = rec?.promptBlock || ''
          sharedQueryVec = rec?.queryVector || null
        } catch {}
      }
      if (this.learningAdapter && ownerQq) {
        try {
          const learnParams = {
            chatType: 'private',
            targetId: ownerQq,
            userId: ownerQq,
            query: q,
            recordUse: false,
            queryVector: sharedQueryVec,
          }
          const lr = typeof this.learningAdapter.beforeReplyAsync === 'function'
            ? await this.learningAdapter.beforeReplyAsync(learnParams)
            : this.learningAdapter.beforeReply(learnParams)
          v2LearnText = lr?.promptBlock || ''
        } catch {}
      }
      let vLifeRecallText = ''
      if (this.lifeSemantic && q) {
        try {
          const lifer = await this.lifeSemantic.recallRelated({ query: q, queryVector: sharedQueryVec, limit: 2 })
          vLifeRecallText = lifer?.promptBlock || ''
        } catch {}
      }
      const legacyMemText = rawLegacyMemText
        ? rawLegacyMemText
          .split('\n')
          .filter(line => !(v5MemText && line.startsWith('【核心记忆】')) && !(v2LearnText && line.startsWith('【可选表达参考')))
          .join('\n')
        : ''
      const memText = [v5MemText, v2LearnText, vLifeRecallText, legacyMemText].filter(Boolean).join('\n')
      let groupBridge = ''
      if (chatCfg.cross_group_to_private !== false) {
        const recentGroup = this.store.listRecentGroupPublicEvents(3, 120)
        if (recentGroup.length) {
          groupBridge = `刚瞄到群里聊：${recentGroup.map(e => `[群${e.group_id}]${e.speaker}:${e.text.slice(0, 36)}`).join('；').slice(0, 150)}`
        }
      }
      const stickerCount = this.store.listStickers({ limit: 1 }).length
      const stickerHint = stickerCount && s.stickers?.enabled !== false
        ? '想配图/发图/偷图打标调 dafeiyu_media（每轮最多发一张）；翻完整图片目录直接 read("media/INDEX.md")。'
        : ''
      const tailParts = [groupBridge, stickerHint, TOOL_BOUNDARY_NOTE].filter(Boolean)
      const fixedLen = lifeText.length + tailParts.reduce((n, str) => n + str.length + 1, 0) + 2
      const memBudget = Math.max(240, budget - fixedLen)
      const learnReserve = v2LearnText ? Math.min(v2LearnText.length, Math.min(260, Math.max(120, Math.floor(memBudget * 0.45)))) : 0
      const trimmedLearn = learnReserve ? v2LearnText.slice(0, learnReserve) : ''
      const restMemBudget = Math.max(120, memBudget - (trimmedLearn ? trimmedLearn.length + 1 : 0))
      const nonLearnMem = [v5MemText, vLifeRecallText, legacyMemText].filter(Boolean).join('\n')
      const trimmedNonLearn = nonLearnMem.length > restMemBudget ? nonLearnMem.slice(0, restMemBudget) : nonLearnMem
      const trimmedMem = [trimmedNonLearn, trimmedLearn].filter(Boolean).join('\n')
      dynamicContext = [lifeText, trimmedMem, ...tailParts].filter(Boolean).join('\n')
    }

    const fullSystemPrompt = `${staticPrompt}\n\n${dynamicContext}`.trim()
    const selection = svc(this.ctx, 'agentDefaultModel')?.currentSelection?.() || null
    return {
      scene: isTieba ? 'tieba' : (isGroup ? 'group' : 'private'),
      static_prompt: staticPrompt,
      dynamic_context: dynamicContext,
      full_system_prompt: fullSystemPrompt,
      static_chars: staticPrompt.length,
      dynamic_chars: dynamicContext.length,
      total_chars: fullSystemPrompt.length,
      model_info: selection ? { provider: selection.provider || '', model: selection.model || '', reasoningEffort: selection.reasoningEffort || '' } : null,
    }
  }

  /**
   * 人设实验室：使用大肥鱼当前配置的默认模型进行免污染沙盒对话（不落库、不写记忆、不触发 QQ 工具）
   */
  async runPersonaLabTurn({ persona = null, roleName = null, scene = 'private', messages = [], maxTokens = 480, expectSerious = false } = {}) {
    const llm = svc(this.ctx, 'llm')
    const selection = svc(this.ctx, 'agentDefaultModel')?.currentSelection?.()
    if (!llm?.stream || !selection?.provider || !selection?.model) {
      throw new Error('DSH 默认聊天模型尚未就绪，无法运行人设实验室')
    }
    const cleanMsgs = (Array.isArray(messages) ? messages : [])
      .map(m => ({
        role: m?.role === 'assistant' ? 'assistant' : 'user',
        text: String(m?.text ?? m?.content ?? '').trim(),
      }))
      .filter(m => m.text)
      .slice(-16)
    if (!cleanMsgs.length) throw new Error('请输入至少一条测试消息')

    const lastUser = [...cleanMsgs].reverse().find(m => m.role === 'user')?.text || ''
    const assembled = await this.assembleFullPromptForLab({ persona, roleName, scene, query: lastUser })
    const sandboxNotice = '【沙盒预览模式】当前在本地人设测试台，没有挂载外部发送工具，请直接用文字（可用 ‹split› 分条）回复对方，不要调用工具或假装已发语音/表情包。'
    const system = `${assembled.full_system_prompt}\n\n${sandboxNotice}`

    const formattedMessages = cleanMsgs.map(m => ({
      role: m.role,
      ...(m.role === 'assistant'
        ? { source: { kind: 'model', provider: selection.provider, model: selection.model } }
        : {}),
      content: [{
        type: 'text',
        text: (assembled.scene === 'group' && m.role === 'user' && !m.text.startsWith('['))
          ? `[群聊发言者:群友] ${m.text}`
          : m.text,
      }],
    }))

    const request = {
      provider: selection.provider,
      model: selection.model,
      ...(selection.reasoningEffort ? { reasoningEffort: selection.reasoningEffort } : {}),
      system,
      messages: formattedMessages,
      maxTokens: Math.max(120, Math.min(1200, Number(maxTokens) || 480)),
    }

    const t0 = this.now()
    let rawOut = ''
    let finishErr = ''
    for await (const chunk of llm.stream(request)) {
      if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') rawOut += chunk.text
      if (chunk?.type === 'finish' && chunk?.reason?.kind === 'error') {
        finishErr = chunk.reason?.failure?.message || chunk.reason?.failure?.code || JSON.stringify(chunk.reason)
      }
    }
    if (finishErr && !rawOut.trim()) {
      throw new Error(`沙盒模型调用失败：${finishErr}`)
    }

    const elapsedMs = Math.max(1, this.now() - t0)
    const reply = sanitizeOutgoingText(rawOut.trim())
    const metrics = analyzeReplyQuality(reply, { scene: assembled.scene, expectSerious, userPrompt: lastUser })
    return {
      ok: true,
      scene: assembled.scene,
      reply,
      segments: metrics.segments,
      metrics,
      elapsed_ms: elapsedMs,
      provider: selection.provider,
      model: selection.model,
      prompt_stats: {
        static_chars: assembled.static_chars,
        dynamic_chars: assembled.dynamic_chars,
        total_chars: assembled.total_chars,
      },
    }
  }

  /**
   * 一次批量调用的「毒舌真人感盲评判官」：每题随机打乱 A/B 顺序防位置偏见，专抓亚鱼八股/书面动词/劝诫腔/总结盖章
   */
  async judgePersonaLabAB(rows = []) {
    if (!Array.isArray(rows) || !rows.length) return false
    const llm = svc(this.ctx, 'llm')
    const selection = svc(this.ctx, 'agentDefaultModel')?.currentSelection?.()
    if (!llm?.stream || !selection?.provider || !selection?.model) return false

    const swapMap = new Map()
    const itemsText = rows.map((r, idx) => {
      const swapped = Math.random() < 0.5
      swapMap.set(r.id, swapped)
      const r1 = swapped ? r.b.reply : r.a.reply
      const r2 = swapped ? r.a.reply : r.b.reply
      const sceneLabel = r.scene === 'tieba' ? '百度贴吧公开回帖' : (r.scene === 'group' ? 'QQ群聊' : 'QQ私聊熟人')
      return [
        `[${idx + 1}] id=${r.id} | 场景=${sceneLabel}`,
        `原话：${String(r.text || '').replace(/\n+/g, ' ').slice(0, 140)}`,
        `甲：${String(r1 || '').replace(/\n+/g, ' ').slice(0, 160)}`,
        `乙：${String(r2 || '').replace(/\n+/g, ' ').slice(0, 160)}`,
      ].join('\n')
    }).join('\n\n')

    const system = [
      '你是一位极其挑剔的中文网感编辑，专门做「AI 去味盲评」。角色设定是 19 岁活泼傲娇的二次元女生在 QQ/贴吧聊天。',
      '请严格按“真人度”对比每题的「甲」与「乙」，重点揪出以下隐蔽 AI 味（只要中一条，该回复最高不超过 80 分）：',
      '1) 不常用的书面/造作具象动词（如“啃了一半/攥着/揣着/咽回去/砸进”）；',
      '2) AI 客服式暖心劝诫（如“别硬撑/别硬扛/先歇会儿/照顾好自己/早点睡/放过自己”）；',
      '3) 复述原话后盖章总结（如“这波确实赚/血赚/确实稳/说到底/属于是”）；',
      '4) 评委打分腔或报接球（如“这话挺实在/这说法好/这话我接/我记下了”）；',
      '5) 句尾机械挂“喵”或带句号、端着说话、刻意热络；',
      '6) 生硬硬套网络口癖或人称对象错位（例如对方考砸/累了却开头硬塞“麻了/乐/难绷”，像贴标签而不是真在回对方）。',
      '打分标准：90~96=几乎看不出AI、像真熟人随口回的；80~89=基本自然但略平淡或有小瑕疵；65~79=有明显亚鱼八股/书面词/总结腔；<65=重度AI味。绝不轻易给 95 以上。',
      '只输出纯 JSON，不要任何解释文字，评语中请统一用「甲」「乙」指代两个回复，格式如下：',
      '{"items":[{"id":"题目id","s1":82,"s2":91,"winner":"2","critique":"1句话毒舌点评，直接点出甲或乙用了什么不自然的词/句式（<=48字）"}]}',
    ].join('\n')

    try {
      let rawOut = ''
      for await (const chunk of llm.stream({
        provider: selection.provider,
        model: selection.model,
        system,
        messages: [{ role: 'user', content: [{ type: 'text', text: itemsText }] }],
        maxTokens: Math.min(1800, Math.max(400, rows.length * 160)),
      })) {
        if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') rawOut += chunk.text
      }
      const m = rawOut.match(/\{[\s\S]*\}/)
      if (!m) return false
      const parsed = JSON.parse(m[0])
      const list = Array.isArray(parsed?.items) ? parsed.items : []
      if (!list.length) return false

      const byId = new Map(list.map(it => [String(it?.id || ''), it]))
      let matched = 0
      for (const row of rows) {
        const it = byId.get(row.id)
        if (!it) continue
        const swapped = !!swapMap.get(row.id)
        const s1 = Math.max(0, Math.min(100, Math.round(Number(it.s1 ?? 0))))
        const s2 = Math.max(0, Math.min(100, Math.round(Number(it.s2 ?? 0))))
        const scoreA = swapped ? s2 : s1
        const scoreB = swapped ? s1 : s2
        const rawW = String(it.winner || '').trim().toLowerCase()
        let winner = 'tie'
        if (rawW === '1' || rawW === '甲') winner = swapped ? 'B' : 'A'
        else if (rawW === '2' || rawW === '乙') winner = swapped ? 'A' : 'B'
        else if (scoreA - scoreB >= 3) winner = 'A'
        else if (scoreB - scoreA >= 3) winner = 'B'

        // 将评语中的「甲/乙/回复1/回复2」还原为「A(线上)/B(草稿)」方便主人直接看懂
        let critique = String(it.critique || '').trim().slice(0, 120)
        if (critique) {
          critique = critique
            .replace(/(?:回复\s*1|甲)/g, swapped ? '__TMP_B__' : '__TMP_A__')
            .replace(/(?:回复\s*2|乙)/g, swapped ? '__TMP_A__' : '__TMP_B__')
            .replace(/__TMP_A__/g, 'A(线上)')
            .replace(/__TMP_B__/g, 'B(草稿)')
        }

        row.judge = { winner, score_a: scoreA, score_b: scoreB, critique }
        row.a.judge_score = scoreA
        row.a.judge_won = winner === 'A'
        row.b.judge_score = scoreB
        row.b.judge_won = winner === 'B'
        matched++
      }
      return matched > 0
    } catch {
      return false
    }
  }

  /**
   * 人设实验室：同题 A/B 对照评测（A=当前线上人设，B=草稿候选人设）
   */
  async runPersonaLabAB({ personaA = null, personaB = null, roleName = null, scenarios = null, useJudge = true } = {}) {
    const cur = this.store.getSettings()
    const aText = personaA !== null && personaA !== undefined ? String(personaA) : String(cur.persona || '')
    const bText = personaB !== null && personaB !== undefined ? String(personaB) : aText
    const rawList = Array.isArray(scenarios) && scenarios.length ? scenarios : DEFAULT_LAB_SCENARIOS.slice(0, 6)
    const picked = rawList.slice(0, 10).map((sc, idx) => ({
      id: String(sc?.id || `case_${idx + 1}`),
      tag: String(sc?.tag || `用例 ${idx + 1}`),
      scene: sc?.scene === 'group' ? 'group' : (sc?.scene === 'tieba' ? 'tieba' : 'private'),
      text: String(sc?.text || '').trim(),
      expectSerious: sc?.id === 'serious_help' || /排查|报错|ping|怎么修/.test(String(sc?.text || '')),
    })).filter(sc => sc.text)
    if (!picked.length) throw new Error('请至少选择 1 条评测用例')

    const rows = []
    for (const sc of picked) {
      const aRes = await this.runPersonaLabTurn({
        persona: aText,
        roleName,
        scene: sc.scene,
        messages: [{ role: 'user', text: sc.text }],
        expectSerious: sc.expectSerious,
      })
      const bRes = await this.runPersonaLabTurn({
        persona: bText,
        roleName,
        scene: sc.scene,
        messages: [{ role: 'user', text: sc.text }],
        expectSerious: sc.expectSerious,
      })
      rows.push({
        id: sc.id,
        tag: sc.tag,
        scene: sc.scene,
        text: sc.text,
        a: { reply: aRes.reply, segments: aRes.segments, metrics: aRes.metrics, elapsed_ms: aRes.elapsed_ms },
        b: { reply: bRes.reply, segments: bRes.segments, metrics: bRes.metrics, elapsed_ms: bRes.elapsed_ms },
      })
    }

    const judgeUsed = useJudge !== false ? await this.judgePersonaLabAB(rows) : false

    return {
      ok: true,
      count: rows.length,
      judge_used: judgeUsed,
      rows,
      summary_a: summarizeEvalResults(rows.map(r => r.a)),
      summary_b: summarizeEvalResults(rows.map(r => r.b)),
    }
  }

  install() {
    // 1. 静态稳定 System Prompt Section（保护 Prompt Cache）
    if (this.ctx.systemPrompt?.section) {
      const off = this.ctx.systemPrompt.section({
        name: 'dafeiyu:persona',
        order: 120,
        text: ({ agent } = {}) => {
          if (!this.isOurAgent(agent)) return ''
          const s = this.store.getSettings()
          let staticText = ''
          if (s.tavern_persona?.enabled !== false && s.tavern_persona?.presets?.length) {
            const isGroupScene = this.isGroupAgent(agent)
            const compiled = compileTavernPrompt(s, {
              scene: isGroupScene ? 'group' : 'private',
              userLabel: isGroupScene ? '大家' : '主人',
              query: '',
              lifeState: this.life?.tickLifeState?.() || null,
              now: this.now(),
            })
            staticText = compiled.systemPrompt
          } else {
            staticText = buildStaticPersonaSection(s)
          }
          try { this.kvDrift.observe(sidOf(agent), staticText, this.now()) } catch {}
          return staticText
        },
      })
      if (typeof off === 'function') this.disposers.push(off)
    }

    // 2. 动态每轮感知 Context（私聊含分槽记忆包；群聊严格隔离私聊秘密，只带公共生活状态）
    if (this.ctx.systemPrompt?.context) {
      const off = this.ctx.systemPrompt.context({
        name: 'dafeiyu:dynamic-life',
        order: 940,
        required: true,
        text: ({ agent } = {}) => {
          if (!this.isOurAgent(agent)) return ''
          if (this.isGroupAgent(agent)) {
            const lifeText = this.life.buildDynamicContext('')
            const hasStickers = typeof this.store.hasAnySticker === 'function' ? this.store.hasAnySticker() : this.store.listStickers({ limit: 1 }).length > 0
            const v5GroupMem = this.lastMemPromptBlock.get(sidOf(agent)) || ''
            const v2GroupLearn = this.lastLearnPromptBlock.get(sidOf(agent)) || ''
            const gwGroupHint = this.lastGengWikiHint.get(sidOf(agent)) || ''
            const groupMediaBrief = this.lastMediaBrief.get(sidOf(agent)) || ''
            const groupVisualRecall = this.lastVisualRecallBlock.get(sidOf(agent)) || ''
            const sGroup = this.store.getSettings()
            const groupCadenceHint = sGroup.chat?.passive_cadence_guard_enabled !== false
              ? this.passiveCadence.buildHint(sidOf(agent))
              : ''
            const gidHit = this._matchGroupSid(sidOf(agent))
            const groupAutoMediaHint = gidHit ? this._buildAutoMediaHint(`group:${gidHit}`) : ''
            const groupRegularsBlock = gidHit ? this.groupRegulars.getDailyBlock(gidHit, this.now()) : ''
            const rules = (!this.learningAdapter && !v2GroupLearn && this.memoryEngine) ? this.memoryEngine.selectLearningRules('', { limit: 2 }) : []
            const groupTavern = (sGroup.tavern_persona?.enabled !== false && sGroup.tavern_persona?.presets?.length)
              ? compileTavernPrompt(sGroup, {
                  scene: 'group',
                  query: this.lastUserTurnText.get(sidOf(agent)) || '',
                  userLabel: '群友',
                  lifeState: this.life?.tickLifeState?.() || null,
                  now: this.now(),
                })
              : null
            const groupPostHistory = [groupTavern?.dynamicSystemLore, groupTavern?.postHistoryPrompt].filter(Boolean).join('\n\n')
            const groupBudgetChars = Math.max(500, Math.min(2600, Number(sGroup.chat?.dynamic_context_budget ?? 1400)))
            const groupBudgetTokens = charsBudgetToTokens(groupBudgetChars, 950)
            const dedupGwGroup = (gwGroupHint && v2GroupLearn && (() => {
              const firstTerm = gwGroupHint.split('\n')[1]?.replace(/^-\s*/, '').split('：')[0]?.trim()
              return firstTerm && v2GroupLearn.includes(firstTerm)
            })()) ? '' : gwGroupHint
            const groupQueryText = this.lastUserTurnText.get(sidOf(agent)) || ''
            const groupSlopRec = typeof this.store.getKv === 'function' ? this.store.getKv('slop_forensics_report', null) : null
            const groupSlopHint = (groupSlopRec?.antiSlopHint && (this.now() - Number(groupSlopRec.at || groupSlopRec.scannedAt || 0)) <= 48 * 3600000)
              ? String(groupSlopRec.antiSlopHint).trim()
              : ''
            let groupExpHint = ''
            if (groupQueryText && this.memoryAdapter?.recallExperiences) {
              try {
                const exps = this.memoryAdapter.recallExperiences({ domain: 'group', query: groupQueryText, limit: 2 }) || []
                if (exps.length) groupExpHint = '[实战小经验]\n' + exps.map(e => `- ${e.lesson}`).join('\n')
              } catch {}
            }
            return fitDynamicContext({
              maxTokens: groupBudgetTokens,
              blocks: [
                { id: 'life', text: lifeText, priority: 2, minTokens: 70 },
                { id: 'group_regulars', text: groupRegularsBlock, priority: 3, minTokens: 25 },
                { id: 'v5_mem', text: v5GroupMem, priority: 4, minTokens: 90 },
                { id: 'v2_learn', text: v2GroupLearn, priority: 3, minTokens: 60 },
                { id: 'experiences', text: groupExpHint, priority: 4 },
                { id: 'slop_guard', text: groupSlopHint, priority: 3 },
                { id: 'media_brief', text: groupMediaBrief ? `发来的图：\n${groupMediaBrief}` : '', priority: 3 },
                { id: 'visual_recall', text: groupVisualRecall, priority: 4 },
                { id: 'gengwiki', text: dedupGwGroup, priority: 5 },
                { id: 'auto_media', text: groupAutoMediaHint, priority: 2, minTokens: 40 },
                { id: 'tool_boundary', text: TOOL_BOUNDARY_NOTE, priority: 2, minTokens: 16 },
                { id: 'group_privacy', text: '公开群里只聊群内事，不透主人私聊。', priority: 1, minTokens: 20 },
                { id: 'sticker_hint', text: hasStickers ? '想配图/发梗图/造梗/查本群图库或偷图打标调 dafeiyu_media（每轮最多发一张）。' : '', priority: 5 },
                { id: 'legacy_rules', text: rules.length ? `顺口表达：${rules.map(r => `「${r.label}」(${r.situation || r.meaning})`).join('；')}` : '', priority: 5 },
                { id: 'tavern_post', text: groupPostHistory, priority: 1, minTokens: 80 },
                { id: 'cadence', text: groupCadenceHint, priority: 1, minTokens: 45 },
              ],
            }).text
          }
          const qq = this.targetQqOf(agent)
          const chatCfg = this.store.getSettings().chat || {}
          const budget = Math.max(500, Math.min(2600, Number(chatCfg.dynamic_context_budget ?? 1400)))
          const sPriv = this.store.getSettings()
          const emotionEnabled = sPriv.chat?.emotion_engine_enabled !== false
          const emotionLine = emotionEnabled && this.emotionState ? this.emotionState.buildPromptLine(this.now()) : ''
          const lifeText = this.life.buildDynamicContext(qq, { omitMood: Boolean(emotionLine) })
          const rawLegacyMemText = (!this.memoryAdapter && this.memoryEngine) ? this.memoryEngine.buildMemoryPack(qq) : ''
          const v5MemText = this.lastMemPromptBlock.get(sidOf(agent)) || ''
          const v2LearnText = this.lastLearnPromptBlock.get(sidOf(agent)) || ''
          const gwPrivateHint = this.lastGengWikiHint.get(sidOf(agent)) || ''
          const vLifeRecallText = this.lastLifePromptBlock?.get(sidOf(agent)) || ''
          const privateMediaBrief = this.lastMediaBrief.get(sidOf(agent)) || ''
          const privateVisualRecall = this.lastVisualRecallBlock.get(sidOf(agent)) || ''
          const privateCadenceHint = chatCfg.passive_cadence_guard_enabled !== false
            ? this.passiveCadence.buildHint(sidOf(agent))
            : ''
          // 五阶段引擎已注入 pinned 核心层、或自学习引擎已注入表达参考时，去掉旧记忆包里重复行，避免双倍占用预算
          const legacyMemText = rawLegacyMemText
            ? rawLegacyMemText
              .split('\n')
              .filter(line => !(v5MemText && line.startsWith('【核心记忆】')) && !(v2LearnText && line.startsWith('【可选表达参考')))
              .join('\n')
            : ''
          const memText = [v5MemText, v2LearnText, vLifeRecallText, legacyMemText].filter(Boolean).join('\n')
          let groupBridge = ''
          if (chatCfg.cross_group_to_private !== false) {
            const recentGroup = this.store.listRecentGroupPublicEvents(3, 120)
            if (recentGroup.length) {
              groupBridge = `刚瞄到群里聊：${recentGroup.map(e => `[群${e.group_id}]${e.speaker}:${e.text.slice(0, 36)}`).join('；').slice(0, 140)}`
            }
          }
          let phoneTaskHint = ''
          if (this.phoneSubAgent) {
            const ps = this.phoneSubAgent.getStatusSummary()
            const active = ps?.active_task
            const recent = !active && ps?.recent_tasks?.[0]
            if (active && active.status === 'running') {
              phoneTaskHint = `后台手机正在跑：${active.goal}（第 ${active.step}/${active.max_steps} 步）`
            } else if (recent && (this.now() - Number(recent.finished_at || 0)) <= 15 * 60000) {
              const stLabel = recent.status === 'completed' ? '已完成' : recent.status === 'cancelled' ? '已取消' : '未完成'
              phoneTaskHint = `刚跑完的手机任务(${stLabel})：${recent.goal} → ${String(recent.summary || recent.error || '').slice(0, 110)}`
            }
          }
          const hasStickersPriv = typeof this.store.hasAnySticker === 'function' ? this.store.hasAnySticker() : this.store.listStickers({ limit: 1 }).length > 0
          const stickerHint = hasStickersPriv && this.store.getSettings().stickers?.enabled !== false
            ? '想配图/发图/偷图打标调 dafeiyu_media（每轮最多发一张）；翻相册目录直接 read("media/INDEX.md")。'
            : ''
          const emojiRhythmHint = this._buildEmojiRhythmHint(qq)
          const autoMediaHint = qq ? this._buildAutoMediaHint(`private:${qq}`) : ''
          const privateTavern = (sPriv.tavern_persona?.enabled !== false && sPriv.tavern_persona?.presets?.length)
            ? compileTavernPrompt(sPriv, {
                scene: 'private',
                query: this.lastUserTurnText.get(sidOf(agent)) || '',
                userLabel: '主人',
                lifeState: this.life?.tickLifeState?.() || null,
                now: this.now(),
              })
            : null
          const privatePostHistory = [privateTavern?.dynamicSystemLore, privateTavern?.postHistoryPrompt].filter(Boolean).join('\n\n')
          // M40/M41/M42：私聊轻量人物卡（<=420字，脱敏转义，群聊绝不透私聊称呼）
          let personCardBlock = ''
          if (qq) {
            try {
              const prof = typeof this.store.getPersonProfile === 'function' ? this.store.getPersonProfile(qq) : null
              const pw = this.memoryAdapter?.getPersonWeight?.({ channel: isWeChatId(qq) ? 'wechat' : 'qq', userId: qq })
              const coreFacts = typeof this.store.listCoreMemory === 'function'
                ? this.store.listCoreMemory(qq).slice(0, 5).map(c => `${c.label}：${c.content}`)
                : []
              personCardBlock = buildPersonCard({
                scene: 'private',
                displayName: prof?.nickname || '主人',
                preferredAddress: prof?.preferred_call || '',
                weightLabel: pw?.label || '',
                facts: v5MemText ? [] : coreFacts, // 已有 v5 核心记忆时不重复列事实，只补身份/分量/称呼
              })
            } catch {}
          }
          // M27：近 3 小时即时状态防遗忘锚点（根治刚说完去洗澡十分钟后又问在干嘛）
          let recentFactGuard = ''
          if (qq && sPriv.memory?.recent_fact_guard_enabled !== false && typeof this.store.recentTimeline === 'function') {
            try {
              recentFactGuard = extractRecentFactGuard(this.store.recentTimeline(qq, 24), { now: this.now() })
            } catch {}
          }
          // S42：习惯小本本（0ms 关键词命中才注入，平时 0 字符）
          const curQueryText = this.lastUserTurnText.get(sidOf(agent)) || ''
          const habitHint = (this.habitNotebook && sPriv.memory?.habit_notebook_enabled !== false)
            ? this.habitNotebook.buildContextHint(curQueryText, { enabled: true, limit: 2 })
            : ''
          // P11：自主书架艾宾浩斯遗忘曲线回忆（仅命中且保持度>=0.18时轻提）
          let bookHint = ''
          if (this.bookshelf && sPriv.life?.bookshelf_enabled !== false && curQueryText) {
            const bookHits = this.bookshelf.recallWithEbbinghaus({ query: curQueryText, nowMs: this.now() })
            if (bookHits.length) bookHint = `【最近翻过的书】${bookHits[0].snippet}`
          }
          // P26：读取本轮 runPrivateTurn 只读窥探到的相关自主探索小见闻（不提前标 shared，回复真提到后再确认）
          const pendingExp = this.lastExploreHint?.get(sidOf(agent)) || null
          const exploreHint = (sPriv.proactive?.exploration_enabled !== false)
            ? (typeof pendingExp === 'string' ? pendingExp : String(pendingExp?.hint || ''))
            : ''
          const privateBudgetTokens = charsBudgetToTokens(budget, 950)
          // 私聊中若已有 personCard，去掉 v2LearnText 开头重复的“熟人印象：...”行，省出预算给真正记忆
          const dedupLearnText = (personCardBlock && v2LearnText)
            ? v2LearnText.replace(/^熟人印象：[^\n]+\n*/m, '').trim()
            : v2LearnText
          const dedupGwPrivate = (gwPrivateHint && dedupLearnText && (() => {
            const firstTerm = gwPrivateHint.split('\n')[1]?.replace(/^-\s*/, '').split('：')[0]?.trim()
            return firstTerm && dedupLearnText.includes(firstTerm)
          })()) ? '' : gwPrivateHint
          const privSlopRec = typeof this.store.getKv === 'function' ? this.store.getKv('slop_forensics_report', null) : null
          const privSlopHint = (privSlopRec?.antiSlopHint && (this.now() - Number(privSlopRec.at || privSlopRec.scannedAt || 0)) <= 48 * 3600000)
            ? String(privSlopRec.antiSlopHint).trim()
            : ''
          let privExpHint = ''
          if (curQueryText && this.memoryAdapter?.recallExperiences) {
            try {
              const exps = this.memoryAdapter.recallExperiences({ domain: 'chat', query: curQueryText, limit: 2 }) || []
              if (exps.length) privExpHint = '[实战小经验]\n' + exps.map(e => `- ${e.lesson}`).join('\n')
            } catch {}
          }
          return fitDynamicContext({
            maxTokens: privateBudgetTokens,
            blocks: [
              { id: 'life', text: lifeText, priority: 2, minTokens: 70 },
              { id: 'person_card', text: personCardBlock, priority: 2, minTokens: 32 },
              { id: 'recent_fact', text: recentFactGuard, priority: 2, minTokens: 36 },
              { id: 'habit_note', text: habitHint, priority: 3 },
              { id: 'experiences', text: privExpHint, priority: 4 },
              { id: 'slop_guard', text: privSlopHint, priority: 3 },
              { id: 'book_recall', text: bookHint, priority: 4 },
              { id: 'exploration_hint', text: exploreHint, priority: 4 },
              { id: 'emotion', text: emotionLine, priority: 2, minTokens: 16 },
              { id: 'v5_mem', text: v5MemText, priority: 3, minTokens: 160 },
              { id: 'life_recall', text: vLifeRecallText, priority: 5 },
              { id: 'legacy_mem', text: legacyMemText, priority: 5 },
              { id: 'v2_learn', text: dedupLearnText, priority: 4, minTokens: 75 },
              { id: 'media_brief', text: privateMediaBrief ? `发来的图：\n${privateMediaBrief}` : '', priority: 3 },
              { id: 'visual_recall', text: privateVisualRecall, priority: 4 },
              { id: 'auto_media', text: autoMediaHint, priority: 2, minTokens: 45 },
              { id: 'gengwiki', text: dedupGwPrivate, priority: 5 },
              { id: 'phone_task', text: phoneTaskHint, priority: 3, minTokens: 36 },
              { id: 'group_bridge', text: groupBridge, priority: 5 },
              { id: 'emoji_rhythm', text: emojiRhythmHint, priority: 4 },
              { id: 'sticker_hint', text: stickerHint, priority: 5 },
              { id: 'tool_boundary', text: TOOL_BOUNDARY_NOTE, priority: 2, minTokens: 16 },
              { id: 'tavern_post', text: privatePostHistory, priority: 1, minTokens: 80 },
              { id: 'cadence', text: privateCadenceHint, priority: 1, minTokens: 45 },
            ],
          }).text
        },
      })
      if (typeof off === 'function') this.disposers.push(off)
    }

    // 3. 注册独立前缀 dafeiyu_* 工具（通过 when 严格限定在「大肥鱼的家」生效）
    this._registerTools()

    // 3.5 陪伴会话工具白名单：会话建立后只保留陪伴 / 本地文件 / 联网 / 生图工具
    if (typeof this.ctx.on === 'function') {
      const offCreated = this.ctx.on('agent/created', ({ agent } = {}) => {
        if (this.isOurAgent(agent)) this._applySessionToolAllowlist(agent)
      }, { global: true })
      if (typeof offCreated === 'function') this.disposers.push(offCreated)
      try {
        const registry = svc(this.ctx, 'agents')
        for (const agent of registry?.list?.() ?? []) {
          if (this.isOurAgent(agent)) {
            this._applySessionToolAllowlist(agent)
            this._recomposeAgentPreset(agent).catch(() => {})
          }
        }
      } catch (err) {
        console.warn('[大肥鱼陪伴] 遍历现有会话设置工具白名单失败:', err?.message || err)
      }
    }

    // 4. 监听 llm/stream：支持语义复杂度/预算动态模型路由 + TTFT / Token / OTel Span 链路追踪
    if (typeof this.ctx.on === 'function') {
      const offStream = this.ctx.on('llm/stream', (request, next) => {
        const sid = request?.sessionId || ''
        if (!this._ownsSessionId(sid)) return next()
        // Phase 2 闭环：仅当配置了 settings.brain.tiers 时按语义复杂度与当日预算动态路由模型
        try {
          const settings = this.store.getSettings()
          if (settings?.brain?.tiers && Object.keys(settings.brain.tiers).length > 0 && request && typeof request === 'object') {
            const lastText = this.lastUserTurnText.get(sid) || ''
            const hasImages = Boolean(this.currentTurnHasImages.get(sid))
            const isGroup = sid.includes('-group-')
            const todayStart = this.now() - 24 * 3600000
            const costEst = this.tokenLedger
              ? estimateTokenCostCny(this.tokenLedger.summary({ sinceMs: todayStart }).buckets, { nowMs: this.now() })
              : { actualCny: 0 }
            const dailyCostCny = Number(costEst.actualCny ?? costEst.totalCny ?? 0)
            const route = resolveDynamicModelRoute({
              text: lastText,
              hasImages,
              isGroup,
              settings,
              dailyCostCny,
            })
            if (route.routed && route.model) {
              if (route.provider) request.provider = route.provider
              request.model = route.model
            }
          }
        } catch {}
        const startedAt = this.now()
        const metricSource = sid.includes('-group-')
          ? 'qq_group'
          : (sid.includes('tieba') ? 'tieba'
            : (sid.includes('bilibili') ? 'bilibili' : 'qq_private'))
        const span = this.tracer ? this.tracer.startSpan({
          name: 'llm.stream',
          startMs: startedAt,
          attrs: {
            sessionId: sid,
            source: metricSource,
            model: request?.model || request?.provider || 'host',
          },
        }) : null
        const self = this
        return (async function* () {
          let firstTokenAt = 0
          let usage = null
          let streamErr = null
          let idleTimedOutMs = 0
          let idleTimedOutPhase = ''
          try {
            const guarded = guardStreamIdle(next(), {
              idleMs: resolveStreamIdleTimeoutMs(),
              onIdle: (ms, phase) => {
                idleTimedOutMs = ms
                idleTimedOutPhase = phase
                self.logger?.warn?.(`[大肥鱼陪伴] 会话 ${sid} 模型流${phase === 'first' ? '首字' : '空闲'}超时（${ms}ms），按 TIMEOUT 交回上层重试`)
              },
            })
            for await (const chunk of guarded) {
              if (!firstTokenAt && (chunk?.type === 'text-delta' || chunk?.type === 'reasoning-delta')) {
                firstTokenAt = self.now()
              }
              if (chunk?.usage) usage = chunk.usage
              if (chunk?.type === 'finish' && chunk?.usage) usage = chunk.usage
              yield chunk
            }
          } catch (err) {
            streamErr = err
            throw err
          } finally {
            const totalMs = self.now() - startedAt
            const ttftMs = firstTokenAt ? (firstTokenAt - startedAt) : totalMs
            const inTok = Number(usage?.inputTokens ?? usage?.prompt_tokens ?? 0)
            const cacheTok = Number(usage?.cacheReadTokens ?? usage?.prompt_tokens_details?.cached_tokens ?? 0)
            const outTok = Number(usage?.outputTokens ?? usage?.completion_tokens ?? 0)
            try {
              if (!streamErr && !idleTimedOutMs) {
                self.store.recordMetric({
                  session_id: sid,
                  source: metricSource,
                  ttft_ms: ttftMs,
                  total_ms: totalMs,
                  input_tokens: inTok,
                  cached_tokens: cacheTok,
                  output_tokens: outTok,
                })
                if (usage && self.tokenLedger) {
                  self.tokenLedger.ingest({
                    sessionId: sid,
                    turn: startedAt,
                    model: request?.model || request?.provider || 'host',
                    usage,
                    ttftMs,
                    latencyMs: totalMs,
                    at: self.now(),
                  })
                }
              }
              if (span) {
                span.end({
                  status: (streamErr || idleTimedOutMs) ? 'error' : 'ok',
                  error: streamErr
                    ? String(streamErr?.message || streamErr)
                    : (idleTimedOutMs ? `模型流${idleTimedOutPhase === 'first' ? '首字' : '空闲'}超时（${idleTimedOutMs}ms）` : ''),
                  attrs: { ttftMs, totalMs, inputTokens: inTok, cachedTokens: cacheTok, outputTokens: outTok },
                })
              }
            } catch {}
          }
        })()
      })
      if (typeof offStream === 'function') this.disposers.push(offStream)

      const offEvent = this.ctx.on('session/event', (session, event) => {
        const sid = sidOf(session)
        const waiter = this.turnBuffers.get(sid)
        if (waiter) {
          waiter.events.push(event)
          // 若助手在调用 dafeiyu_voice / dafeiyu_sticker 的同一轮提前写了给用户看的文字，按严格顺序串行发出以免乱序或被后一步覆盖
          if (!waiter.steered && typeof waiter.onPreToolText === 'function') {
            const parsed = parseAssistantEvent(event)
            if (parsed?.text && parsed.hasTool && parsed.toolNames.some(n => DIRECT_SEND_TOOLS.has(n))) {
              const cleanPre = sanitizeOutgoingText(parsed.text)
              if (cleanPre) {
                waiter.emittedEvents.add(event)
                waiter.preToolChain = (waiter.preToolChain || Promise.resolve())
                  .then(() => waiter.steered ? undefined : waiter.onPreToolText(cleanPre))
                  .catch(() => {})
              }
            }
          }
          if (event?.type === 'turn/end') {
            this.turnBuffers.delete(sid)
            const outText = extractAssistantText(waiter.events, waiter.emittedEvents)
            const endReason = event?.data?.reason
            if (!outText && endReason?.kind === 'error') {
              const errMsg = String(endReason?.error?.message || endReason?.error?.code || 'unknown')
              this.logger.warn?.(`[大肥鱼陪伴] 会话 ${sid} 本轮上游中断: ${errMsg}`)
              if (/content_filter/i.test(errMsg)) {
                waiter.contentFilterBlocked = true
              }
            }
            const finish = () => {
              if (waiter.steered) {
                const seqs = waiter.events.map(e => e?.seq).filter(Number.isSafeInteger)
                if (seqs.length) {
                  this.suppressSessionRange(sid, {
                    startSeq: Math.min(...seqs),
                    endSeq: Math.max(...seqs),
                    reason: 'steering_superseded',
                  })
                }
                waiter.resolve('')
                return
              }
              waiter.resolve(outText)
            }
            Promise.resolve(waiter.preToolChain).finally(finish)
          }
          return
        }

        // 已超时/被打断的托管回合在延迟收尾时直接吞掉，严禁误入非托管分支二次转发到 QQ
        const timedOutExp = this.timedOutSessions.get(sid)
        if (timedOutExp) {
          if (event?.type === 'turn/end' || this.now() > timedOutExp) {
            this.timedOutSessions.delete(sid)
          }
          return
        }

        // 非插件托管轮次（例如主人在 DSH WebUI 聊天窗直接对大肥鱼发消息）：
        // 统一监听 dafeiyu-qq-private-<qq> 里大肥鱼说的所有话并自动转发到 QQ，保证 DSH 会话 == 完整 QQ 记录
        const privUid = this._matchPrivateSid(sid)
        const privMatch = privUid ? [sid, privUid] : null
        if (!privMatch || typeof this.onUnmanagedPrivateReply !== 'function') return
        if (event?.data?.message?.source?.mirror_reason) return
        if (event?.data?.source?.kind === 'plugin:dafeiyu-qq-mirror') return
        if (event?.data?.message?.source?.kind === 'plugin:dafeiyu-suppress') return

        const qq = privMatch[1]
        let uWaiter = this.unmanagedTurnBuffers.get(sid)
        if (!uWaiter) {
          if (event?.type === 'user/message' || event?.type === 'turn/start' || event?.type === 'assistant/message') {
            uWaiter = {
              qq,
              startSeq: Number.isSafeInteger(event?.seq) ? event.seq : Math.max(0, Number(session?.seq || 1) - 1),
              events: [],
              emittedEvents: new Set(),
              assistantSeqs: [],
              userText: '',
            }
            this.unmanagedTurnBuffers.set(sid, uWaiter)
          } else {
            return
          }
        }
        uWaiter.events.push(event)
        if (event?.type === 'user/message') {
          const blocks = Array.isArray(event?.data?.content) ? event.data.content : []
          const ut = blocks.filter(b => b?.type === 'text' && b.text).map(b => b.text).join('\n').trim()
          if (ut && !/^<system-reminder>/i.test(ut)) uWaiter.userText = ut
        }
        if (event?.type === 'assistant/message' && Number.isSafeInteger(event?.seq)) {
          uWaiter.assistantSeqs.push(event.seq)
        }
        if (event?.type === 'turn/end') {
          this.unmanagedTurnBuffers.delete(sid)
          const rawOut = extractAssistantText(uWaiter.events, uWaiter.emittedEvents)
          const cleanOut = sanitizeOutgoingText(rawOut)
          const endSeq = Number.isSafeInteger(event?.seq) ? event.seq : Math.max(uWaiter.startSeq, Number(session?.seq || 1) - 1)
          const captured = { ...uWaiter, endSeq }
          if (!cleanOut || /^\s*(?:\[SILENCE\]|‹silence›|<silence>|NO_REPLY)\s*$/i.test(cleanOut)) {
            if (captured.assistantSeqs.length) {
              this.suppressSessionRange(sid, {
                startSeq: captured.assistantSeqs[0],
                endSeq: captured.assistantSeqs[captured.assistantSeqs.length - 1],
                reason: 'unmanaged_silence',
              })
            }
            return
          }
          // 走会话串行队列，避免异步重写与新 QQ 托管轮次互相踩踏
          this._enqueueSessionTurn(sid, async () => {
            let finalOut = cleanOut
            try {
              const guarded = await this._guardCasualReply({
                text: cleanOut,
                userPrompt: captured.userText || '',
                scene: 'private',
              })
              if (guarded && guarded !== cleanOut) {
                finalOut = guarded
                if (captured.assistantSeqs.length) {
                  this.suppressSessionRange(sid, {
                    startSeq: captured.assistantSeqs[0],
                    endSeq: captured.assistantSeqs[captured.assistantSeqs.length - 1],
                    reason: 'yubagu_rewrite',
                  })
                  await this.mirrorQqExchangeToSession({ userId: qq, assistantText: finalOut, reason: 'yubagu_rewrite' })
                }
              }
            } catch {}
            try {
              await this.onUnmanagedPrivateReply({ qq, text: finalOut, userText: captured.userText || '' })
            } catch (err) {
              this.logger.warn?.(`[大肥鱼陪伴] 转发 DSH 会话回复至 QQ(${qq}) 失败:`, err?.message || err)
            }
          }).catch(() => {})
        }
      })
      if (typeof offEvent === 'function') this.disposers.push(offEvent)

      for (const evName of ['session/disposed', 'agent/disposed']) {
        const off = this.ctx.on(evName, target => {
          const sid = sidOf(target)
          if (sid && this.handles.has(sid)) {
            this.handles.delete(sid)
            console.log(`[大肥鱼陪伴] 检测到会话已释放 (${evName}): ${sid}`)
          }
          if (sid && this.turnBuffers.has(sid)) {
            const waiter = this.turnBuffers.get(sid)
            this.turnBuffers.delete(sid)
            waiter?.reject?.(new Error(`会话已释放 (${evName})`))
          }
          if (sid) {
            this.unmanagedTurnBuffers.delete(sid)
            this.timedOutSessions.delete(sid)
          }
        })
        if (typeof off === 'function') this.disposers.push(off)
      }
    }

    // 5. 等待 workspaceRegistry 就绪后自动创建「大肥鱼的家」工作区，并将已有私聊会话归位
    if (typeof this.ctx.inject === 'function') {
      try {
        const off = this.ctx.inject(['workspaceRegistry'], () => {
          this._ensureHomeWorkspaceAndAttachExisting().catch(err => {
            console.error('[大肥鱼陪伴] 初始化「大肥鱼的家」工作区失败:', err?.message || err)
          })
        })
        if (typeof off === 'function') this.disposers.push(off)
      } catch {}
    }
  }

  async _attachHomeWorkspace(sessionId) {
    const registry = svc(this.ctx, 'workspaceRegistry')
    if (!registry?.resolveByPath || !registry?.create) {
      console.warn('[大肥鱼陪伴] workspaceRegistry 尚未就绪，暂未挂载工作区')
      return null
    }
    const cwd = this._canonicalWorkspaceDir()
    const isDefaultProfile = !this.store?.profileId || this.store.profileId === 'default'
    const wsTitle = isDefaultProfile ? WORKSPACE_TITLE : `${this.store.getSettings().role_name || this.store.profileId}的家`
    try {
      const entry = (await registry.resolveByPath(cwd)) ?? (await registry.create(cwd, wsTitle))
      if (entry.title !== wsTitle && typeof entry.setTitle === 'function') {
        await entry.setTitle(wsTitle)
      }
      if (sessionId) {
        await entry.attachSession(sessionId)
        console.log(`[大肥鱼陪伴] 会话 ${sessionId} 已归位到工作区「${entry.title}」`)
      } else {
        console.log(`[大肥鱼陪伴] 工作区「${entry.title}」已就绪 (${cwd})`)
      }
      return entry
    } catch (err) {
      console.error('[大肥鱼陪伴] 绑定「大肥鱼的家」工作区失败:', err?.stack || err?.message || err)
      return null
    }
  }

  async _ensureHomeWorkspaceAndAttachExisting() {
    const entry = await this._attachHomeWorkspace(null)
    if (!entry) return
    const ownerQq = this.store.getSettings().onebot?.owner_qq
    const candidates = []
    if (ownerQq) candidates.push(this._privateSid(ownerQq))
    for (const sid of candidates) {
      const persisted = await this._hasPersistedSession(sid)
      if (persisted.exists) {
        await this._attachHomeWorkspace(sid)
      }
    }
  }

  _registerTools() {
    if (!this.ctx.tools?.register) return
    const isPure = () => this.store.getSettings().chat?.pure_companion_tools === true
    const privateAll = ({ agent } = {}) => this.isPrivateAgent(agent) && !isPure()
    const privateCore = ({ agent } = {}) => this.isPrivateAgent(agent)
    const tiebaOrMentioned = ({ agent } = {}) => {
      if (!this.isPrivateAgent(agent) || isPure()) return false
      const qq = this.targetQqOf(agent)
      const lastQ = String(this.memoryEngine?.lastQueryByTarget?.get(qq) || '')
      return /(?:贴吧|吧里|逛吧|读[帖贴]|回[帖贴]|发[帖贴]|发(?:过|了)?(?:的|新|主|水)?[帖贴]|新[帖贴]|主[帖贴]|水[帖贴]|发的[帖贴]|[帖贴]子|大肥鱼吧|图拉丁|孙笑川|抗压|asoul|楼中楼|吧友|签到|tieba\.baidu)/i.test(lastQ)
    }
    const stickerWhen = ({ agent } = {}) => (this.isPrivateAgent(agent) || this.isGroupAgent(agent)) && this.store.getSettings().stickers?.enabled !== false
    const voiceWhen = ({ agent } = {}) => (this.isPrivateAgent(agent) || this.isGroupAgent(agent)) && this.store.getSettings().tts?.enabled !== false
    const phoneWhen = ({ agent } = {}) => {
      if ((!this.phoneController && !this.phoneSubAgent && !this.vdisplayManager) || !this.isPrivateAgent(agent)) return false
      if (this._inPhoneCallbackSessions.has(sidOf(agent))) return false
      const s = this.store.getSettings()
      if (s.phone?.enabled !== true) return false
      const ownerQq = String(s.onebot?.owner_qq || '').trim()
      const qq = String(this.targetQqOf(agent) || '').trim()
      if (ownerQq && qq && qq !== ownerQq) return false
      if (s.phone?.always_mount === true) return true
      const lastQ = String(this.memoryEngine?.lastQueryByTarget?.get(qq) || '')
      return /(?:手机|点一下|帮我点|帮我开|帮我看|帮我查|打开|启动|截屏|截图|看看屏幕|屏幕|滑一下|上滑|下滑|返回|主页|亮屏|锁屏|息屏|调音量|搜一下|微信|qq|贴吧|抖音|b站|哔哩哔哩|淘宝|京东|美团|网易云|小红书|高德|地图|闹钟|时钟|日历|计算器|备忘录|设置|相册|图库|后台|虚拟屏|子agent|子代理|任务进度|取消任务|app|adb)/i.test(lastQ)
    }
    const phoneTaskWhen = ctxObj => phoneWhen(ctxObj) && Boolean(this.phoneSubAgent && this.store.getSettings().phone?.subagent_enabled !== false)
    // dafeiyu_phone 已升级为默认走后台息屏虚拟屏（并直接回传截图给大肥鱼看），因此与 dafeiyu_phone_task 安全并存！
    const phoneDirectWhen = ctxObj => phoneWhen(ctxObj) && Boolean(this.vdisplayManager || this.phoneController)
    const qqSocialWhen = ({ agent } = {}) => {
      if (!this.isPrivateAgent(agent) || isPure()) return false
      const qq = this.targetQqOf(agent)
      const lastQ = String(this.memoryEngine?.lastQueryByTarget?.get(qq) || '')
      return /(?:空间|说说|动态|签名|在线状态|改状态|收藏表情|点赞|qzone)/i.test(lastQ)
    }
    const learningWhen = privateAll
    const diaryWhen = privateAll

    const rawJsonOutput = {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    }
    const jsonOutput = {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => {
        const raw = JSON.stringify(value)
        const folded = this.toolOutputFolder.fold(raw)
        if (!folded.folded) return [{ type: 'text', text: raw }]
        return [{ type: 'text', text: `${folded.text}\n（提示：如需查看完整内容可调 dafeiyu_memory_expand(id="${folded.handleId}")）` }]
      },
    }
    const tiebaOutput = {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => {
        const imageAttachments = Array.isArray(value?._imageAttachments) ? value._imageAttachments : []
        const rest = { ...(value || {}) }
        delete rest._imageAttachments
        const blocks = [{ type: 'text', text: JSON.stringify(rest) }]
        for (const item of imageAttachments) {
          const where = item.floor ? `第${item.floor}楼` : '楼中楼'
          blocks.push({ type: 'text', text: `【贴吧配图】${where}${item.author ? ` ${item.author}` : ''}` })
          if (item.attachment) blocks.push({ type: 'image', attachment: item.attachment })
        }
        return blocks
      },
    }
    const phoneOutput = {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => {
        const imgAtt = value?._phoneImageAttachment || null
        const caption = value?._phoneImageCaption || '【后台虚拟屏实时画面】'
        const rest = { ...(value || {}) }
        delete rest._phoneImageAttachment
        delete rest._phoneImageCaption
        const blocks = [{ type: 'text', text: JSON.stringify(rest) }]
        if (imgAtt) {
          blocks.push({ type: 'text', text: caption })
          blocks.push({ type: 'image', attachment: imgAtt })
        }
        return blocks
      },
    }
    const add = (name, description, parameters, execute, whenFn = privateAll, output = jsonOutput) => {
      const off = this.ctx.tools.register({ name, description, parameters, output, execute }, { when: whenFn })
      if (typeof off === 'function') this.disposers.push(off)
    }

    add('dafeiyu_memory_grep', '无损上下文归档反查（Lossless-Claw）：按关键词检索历史被压缩进 DAG 的对话节点（返回 node_id、L0 概览与命中原话片段），如需看完整原话再配 dafeiyu_memory_expand 展开。', {
      type: 'object',
      properties: {
        query: { type: 'string', description: '要反查的关键词或短语（为空时列出最近归档节点）' },
        limit: { type: 'integer', minimum: 1, maximum: 20 },
      },
    }, async (args, exec) => {
      const dag = this._getCompactionDag()
      if (!dag) return { ok: false, error: '归档 DAG 存储未就绪' }
      const sid = sidOf(exec?.agent) || ''
      const items = dag.grep({ sessionId: sid, query: String(args.query || ''), limit: args.limit || 8 })
      return { ok: true, count: items.length, items }
    }, privateCore)

    add('dafeiyu_memory_expand', '展开历史压缩归档节点（lcm_*）或被折叠的超长工具输出句柄（tr_*），按需分片无损回读完整原话。', {
      type: 'object',
      properties: {
        id: { type: 'string', description: '归档节点 id（lcm_*）或折叠工具句柄（tr_*）' },
        offset: { type: 'integer', minimum: 0, description: '分片字符偏移量（默认 0）' },
        max_chars: { type: 'integer', minimum: 200, maximum: 8000, description: '单次返回最大字符数（默认 3200）' },
      },
      required: ['id'],
    }, async (args, exec) => {
      const id = String(args.id || '').trim()
      if (!id) return { ok: false, error: '请提供 id' }
      const offset = Math.max(0, Number(args.offset) || 0)
      const maxChars = Math.max(200, Math.min(8000, Number(args.max_chars) || 3200))
      if (id.startsWith('tr_')) {
        const full = this.toolOutputFolder.read(id)
        if (full === null) return { ok: false, error: `未找到或已过期工具输出句柄 ${id}` }
        const chunk = full.slice(offset, offset + maxChars)
        const hasMore = offset + chunk.length < full.length
        return {
          ok: true,
          kind: 'tool_output',
          id,
          totalChars: full.length,
          offset,
          hasMore,
          nextOffset: hasMore ? offset + chunk.length : null,
          content: chunk,
        }
      }
      const dag = this._getCompactionDag()
      if (!dag) return { ok: false, error: '归档 DAG 存储未就绪' }
      const sid = sidOf(exec?.agent) || ''
      return dag.expand({ nodeId: id, sessionId: sid, offset, maxChars })
    }, privateCore, rawJsonOutput)

    add('dafeiyu_life', '读取或更新大肥鱼当前的生活状态（心情、精力、位置、正在做的事、午休/清醒）。', {
      type: 'object',
      properties: {
        operation: { type: 'string', enum: ['status', 'update'] },
        mood_label: { type: 'string' },
        mood_score: { type: 'number', minimum: 0, maximum: 100 },
        location_text: { type: 'string' },
        current_activity: { type: 'string' },
        sleep_stage: { type: 'string', enum: ['awake', 'napping', 'sleeping'] },
      },
      required: ['operation'],
    }, async args => {
      if (args.operation === 'status') return { ok: true, state: this.life.tickLifeState() }
      const patch = {}
      for (const k of ['mood_label', 'mood_score', 'location_text', 'current_activity', 'sleep_stage']) {
        if (args[k] !== undefined) patch[k] = args[k]
      }
      return { ok: true, state: this.store.updateLifeState(patch) }
    })

    add('dafeiyu_schedule', '查看、刷新或实时调整大肥鱼的今日 AGI 意图时间轴（支持对话中改计划/加约定/标完成）。', {
      type: 'object',
      properties: {
        operation: { type: 'string', enum: ['list', 'refresh', 'add', 'update', 'complete', 'cancel'] },
        id: { type: 'string', description: 'update/complete/cancel 时指定条目 id' },
        start_time: { type: 'string', description: '开始时间 HH:MM（add/update 时）' },
        end_time: { type: 'string', description: '结束时间 HH:MM（add/update 时）' },
        title: { type: 'string', description: '简短客观的活动名（勿写台词或吐槽）' },
        busy_level: { type: 'string', enum: ['free', 'light', 'busy'] },
        location: { type: 'string' },
      },
      required: ['operation'],
    }, async args => {
      if (args.operation === 'list' || args.operation === 'refresh') {
        const items = await this.life.ensureTodaySchedule({ force: args.operation === 'refresh' })
        return { ok: true, items }
      }
      return this.life.mutateScheduleItem(args)
    })

    add('dafeiyu_diary', '读写大肥鱼的日记、梦境或创作笔记。', {
      type: 'object',
      properties: {
        operation: { type: 'string', enum: ['list', 'write'] },
        kind: { type: 'string', enum: ['diary', 'dream', 'creation'] },
        title: { type: 'string' },
        content: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 20 },
      },
      required: ['operation'],
    }, async args => {
      if (args.operation === 'list') return { ok: true, items: this.store.listDiaries({ kind: args.kind, limit: args.limit ?? 5 }) }
      if (!args.content) throw new Error('写入内容不能为空')
      return { ok: true, item: this.store.addDiary({ kind: args.kind || 'diary', title: args.title || '', content: args.content }) }
    }, diaryWhen)

    const imageSearchWhen = ({ agent } = {}) =>
      (this.isPrivateAgent(agent) || this.isGroupAgent(agent)) &&
      this.store.getSettings().chat?.image_search_enabled !== false

    add('dafeiyu_image_search', 'DeepSeek 官方以图搜图/以文搜图（仅在对方明确问图里人物/梗图/番剧/商品且一眼认不准时调用，闲聊勿调）。遇到带文字模板的梗图、拼接图或聊天截图时，务必传 region（0~1 归一化坐标，如 {x_min:0.2,y_min:0.55,x_max:0.8,y_max:1}）只框出目标主体，且 image_to_image 时 query 留空最准；直接传 [图:...] 里的 file_path（省略默认最新一张）。', {
      type: 'object',
      properties: {
        mode: { type: 'string', enum: ['image_to_image', 'text_to_image'] },
        file_path: { type: 'string', description: '要反搜的本地图片路径（[图:...] 里的路径；省略默认最新一张）' },
        image_id: { type: 'string', description: '可选兼容参数：图片编号（ma_xxx 或 sha256 前缀），推荐直接传 file_path' },
        query: { type: 'string', description: 'text_to_image 必填；image_to_image 强烈建议留空' },
        region: {
          type: 'object',
          description: '局部框选裁剪（梗图/截图强烈建议必填！归一化 0~1）',
          properties: {
            x_min: { type: 'number', minimum: 0, maximum: 1 },
            y_min: { type: 'number', minimum: 0, maximum: 1 },
            x_max: { type: 'number', minimum: 0, maximum: 1 },
            y_max: { type: 'number', minimum: 0, maximum: 1 },
          },
        },
        image_url: { type: 'string' },
        count: { type: 'integer', minimum: 1, maximum: 15 },
      },
    }, async (args = {}, exec) => {
      const sid = sidOf(exec?.agent)
      const isPrivate = this.isPrivateAgent(exec?.agent)
      const groupIdHit = !isPrivate ? this._matchGroupSid(sid) : ''
      const mode = args.mode === 'text_to_image' ? 'text_to_image' : 'image_to_image'
      let imageBytes = null
      let imageUrl = ''
      let imageSource = ''
      let searchedImage = null

      try {
        if (mode === 'image_to_image') {
          const rawUrl = String(args.image_url || '').trim()
          const rawPath = String(args.file_path || '').trim()
          const reqImageId = String(args.image_id || '').trim()
          const attachments = svc(this.ctx, 'attachments')

          if (rawUrl) {
            imageUrl = rawUrl
            imageSource = 'url'
          } else if (rawPath) {
            const baseDir = this.store?.workspaceDir || this.store?.dataDir || process.cwd()
            const candidatePath = resolve(baseDir, rawPath)
            const allowedRoots = [this.store?.dataDir, this.store?.workspaceDir].filter(Boolean)
            const resolvedPath = allowedRoots.length
              ? assertSafeLocalPath(candidatePath, allowedRoots, { mustExist: true, denySensitive: true })
              : candidatePath
            if (!isPrivate) {
              // 群聊仅允许反搜已入库且属于 global 或当前群的图片，严禁越权读私聊/工作区文件
              const asset = this.mediaLibrary?.get?.(resolvedPath) || this.mediaLibrary?.get?.(rawPath)
              const scopeOk = asset && (asset.scope_id === 'global' || (groupIdHit && asset.scope_id === `group:${groupIdHit}`))
              if (!scopeOk) {
                return { ok: false, error: '群聊仅允许反搜本群或公共图库中的图片路径' }
              }
            }
            imageBytes = await readLocalImageForSearch(resolvedPath)
            imageSource = 'file'
            searchedImage = { file_path: resolvedPath }
          } else if (reqImageId) {
            if (this.mediaLibrary) {
              const asset = this.mediaLibrary.get(reqImageId)
              const scopeOk = asset && (isPrivate || asset.scope_id === 'global' || (groupIdHit && asset.scope_id === `group:${groupIdHit}`))
              if (scopeOk && asset.file_path && existsSync(asset.file_path)) {
                imageBytes = await readLocalImageForSearch(asset.file_path)
                imageSource = 'media_library'
                searchedImage = { image_id: asset.id, file_path: asset.file_path }
              }
            }
            if (!imageBytes && isPrivate && this.store?.dataDir) {
              const diskHit = await findInboundOriginalById(this.store.dataDir, reqImageId)
              if (diskHit?.bytes?.byteLength) {
                imageBytes = diskHit.bytes
                imageSource = 'inbound_original'
                searchedImage = { image_id: diskHit.image_id, file_path: diskHit.filePath }
              }
            }
            if (!imageBytes) {
              return { ok: false, error: `未找到指定图片 ${reqImageId}，请直接传聊天记录里附带的 file_path` }
            }
          } else {
            const cached = this.lastInboundImage.get(sid)
            if (cached?.bytes?.byteLength) {
              imageBytes = cached.bytes
              imageSource = 'last_inbound'
              searchedImage = { file_path: cached.filePath || '', name: cached.name || '' }
            } else {
              const msgs = typeof exec?.agent?.session?.deriveMessages === 'function'
                ? exec.agent.session.deriveMessages()
                : []
              const latest = collectSessionInboundImages(msgs, { limit: 1 })[0] || null
              if (latest && attachments && typeof attachments.readImage === 'function') {
                const stored = await attachments.readImage(latest.attachment, exec?.signal)
                if (stored?.data?.byteLength) {
                  imageBytes = Buffer.from(stored.data)
                  imageSource = 'session_attachment'
                  searchedImage = { image_id: latest.image_id, name: latest.name }
                }
              }
            }
          }
          if (!imageBytes && !imageUrl) {
            return { ok: false, error: '没有找到可反搜的图片，请传入聊天记录里的 file_path' }
          }
        }

        const route = exec?.agent?.session?.requestContext?.()?.provider
        const oriQuestion = String(this.lastUserTurnText.get(sid) || '').trim()
        const res = await this.imageSearcher.search({
          mode,
          query: args.query || '',
          imageBytes,
          imageUrl,
          region: args.region,
          count: args.count ?? 8,
          oriQuestion,
          deepseekAuth: svc(this.ctx, 'deepseekAuth'),
          route,
          signal: exec?.signal,
        })
        const hint = (mode === 'image_to_image' && !args.region && (res.count <= 2))
          ? `当前整图反搜仅命中 ${res.count} 条（梗图外框/文字模板或手机截图边缘常会淹没主体）。建议先用 read_image 确认目标在画面中的位置，传 region:{x_min,y_min,x_max,y_max} 只框出目标主体区域并留空 query 再搜一次！`
          : undefined
        return {
          ...res,
          source: imageSource || 'text',
          ...(searchedImage ? { searched_image: searchedImage } : {}),
          ...(hint ? { hint } : {}),
        }
      } catch (err) {
        return { ok: false, error: err?.message || String(err) }
      }
    }, imageSearchWhen)

    add('dafeiyu_memory', '「我会牢牢记住你」四层记忆工具（图片保存/打标已收敛到 dafeiyu_media）：search 按BM25+衰减+MMR检索；history 按时间戳或原话关键词分页翻阅原始私聊记录（含统一 [图:...] 记录，支持 order="asc|desc"、date/start_date/end_date、keyword、offset、limit<=50）；remember 记住普通事实/共同经历/贴吧记忆(imprint=true永不淡忘)；core_set/core_list 仅用于长期稳定的主人核心事实或底线；correct_preview/correct_apply 两步自然语言纠错或遗忘；forget/restore；portrait 查看或更新人物关系；align_propose 提交跨平台认人候选；consolidate 手动阶段总结。', {
      type: 'object',
      properties: {
        operation: { type: 'string', enum: ['search', 'history', 'remember', 'core_set', 'core_list', 'correct_preview', 'correct_apply', 'forget', 'restore', 'portrait', 'align_propose', 'consolidate'] },
        id: { type: 'string' },
        query: { type: 'string' },
        order: { type: 'string', enum: ['asc', 'desc'], description: 'history 排序：asc=最早，desc=最近' },
        date: { type: 'string', description: 'history 单日筛选：YYYY-MM-DD（北京时间）' },
        start_date: { type: 'string', description: 'history 起始日期：YYYY-MM-DD' },
        end_date: { type: 'string', description: 'history 结束日期：YYYY-MM-DD' },
        keyword: { type: 'string', description: 'history 原话关键词子串搜索（含 [图:...] 标记）' },
        offset: { type: 'integer', minimum: 0, description: 'history 分页偏移量' },
        limit: { type: 'integer', minimum: 1, maximum: 50, description: 'history 返回条数（默认 15，最大 50）' },
        label: { type: 'string' },
        kind: { type: 'string', enum: ['fact', 'experience', 'milestone', 'preference', 'tieba'] },
        content: { type: 'string' },
        source_quote: { type: 'string' },
        salience: { type: 'number', minimum: 0, maximum: 1 },
        imprint: { type: 'boolean' },
        preferred_call: { type: 'string' },
        relationship: { type: 'string' },
        weight: { type: 'integer', minimum: 0, maximum: 100 },
        notes: { type: 'string' },
        platform: { type: 'string', enum: ['tieba', 'bilibili'], description: 'align_propose 目标外部平台' },
        external_id: { type: 'string', description: 'align_propose 外部平台账号/UID/用户名' },
        external_name: { type: 'string', description: 'align_propose 外部平台公开昵称' },
        qq_id: { type: 'string', description: 'align_propose 对应的 QQ 号' },
        qq_name: { type: 'string', description: 'align_propose 对应的 QQ 昵称' },
        reason: { type: 'string', description: 'align_propose 提议理由' },
      },
      required: ['operation'],
    }, async (args, exec) => {
      const qq = this.targetQqOf(exec?.agent)
      const memChan = isWeChatId(qq) ? 'wechat' : 'qq'
      if (args.operation === 'correct_preview') {
        if (!this.memoryAdapter?.previewCorrection) return { ok: false, error: '五阶段记忆引擎未启用' }
        const sid = sidOf(exec?.agent) || (qq ? this._privateSid(qq) : 'qq:global')
        return this.memoryAdapter.previewCorrection({
          personaId: 'default',
          channel: memChan,
          sessionId: sid,
          userId: qq || null,
          targetQuery: String(args.query || ''),
          newFact: String(args.content || ''),
          instruction: String(args.notes || args.query || ''),
        })
      }
      if (args.operation === 'correct_apply') {
        if (!this.memoryAdapter?.applyCorrection) return { ok: false, error: '五阶段记忆引擎未启用' }
        const sid = sidOf(exec?.agent) || (qq ? this._privateSid(qq) : 'qq:global')
        return this.memoryAdapter.applyCorrection({
          planToken: String(args.id || ''),
          personaId: 'default',
          channel: memChan,
          sessionId: sid,
        })
      }
      if (args.operation === 'history') {
        const res = this.store.queryTimelineHistory({
          target_qq: qq,
          order: args.order === 'desc' ? 'desc' : 'asc',
          date: args.date || '',
          start_date: args.start_date || '',
          end_date: args.end_date || '',
          keyword: args.keyword || '',
          offset: args.offset || 0,
          limit: args.limit || 15,
        })
        return {
          ok: true,
          order: args.order === 'desc' ? 'desc' : 'asc',
          date: args.date || null,
          start_date: args.start_date || null,
          end_date: args.end_date || null,
          keyword: args.keyword || null,
          total: res.total,
          offset: res.offset,
          limit: res.limit,
          has_more: res.has_more,
          next_offset: res.has_more ? res.offset + res.items.length : null,
          count: res.items.length,
          items: res.items.map(r => ({
            time: new Date(Number(r.created_at || 0) + 8 * 3600000).toISOString().replace('T', ' ').slice(0, 19),
            role: r.role,
            content: String(r.content || '').slice(0, 300),
          })),
        }
      }
      if (args.operation === 'search') {
        const q = String(args.query || '').trim()
        const seen = new Set()
        const merged = []
        let v5Count = 0
        if (this.memoryAdapter?.beforeReply && q) {
          try {
            const sid = sidOf(exec?.agent) || (qq ? this._privateSid(qq) : 'qq:global')
            const rec = await this.memoryAdapter.beforeReply({
              personaId: 'default',
              channel: memChan,
              sessionId: sid,
              userId: qq || null,
              mergedUserText: q,
              extraSessionIds: ['tieba:public'],
            })
            const v5List = [
              ...(Array.isArray(rec?.items) ? rec.items : []),
              ...(Array.isArray(rec?.recalled) ? rec.recalled : []),
            ]
            for (const it of v5List) {
              const c = String(it?.content || '').trim()
              if (!c || seen.has(c)) continue
              seen.add(c)
              v5Count++
              merged.push({
                id: it.id,
                source: 'v5_vector',
                kind: it.memoryType || it.memory_type || 'fact',
                content: c,
                score: Number((it.score ?? it.finalScore ?? 0).toFixed?.(3) || 0),
                created_at: it.createdAt || it.created_at || 0,
              })
            }
          } catch {}
        } else if (!q && this.memoryAdapter?.engine?.store?.listMemories) {
          try {
            const sid = sidOf(exec?.agent) || (qq ? this._privateSid(qq) : 'qq:global')
            const recent = this.memoryAdapter.engine.store.listMemories({
              personaId: 'default',
              sessionId: sid,
              status: 'active',
              limit: 10,
            })?.items || []
            for (const it of recent) {
              const c = String(it?.content || '').trim()
              if (!c || seen.has(c)) continue
              seen.add(c)
              v5Count++
              merged.push({
                id: it.id,
                source: 'v5_recent',
                kind: it.memoryType || 'fact',
                content: c,
                score: Number((it.strength ?? 0.5).toFixed?.(3) || 0),
                created_at: it.createdAt || 0,
              })
            }
          } catch {}
        }
        let legacyCount = 0
        if (!this.memoryAdapter) {
          const legacyItems = this.memoryEngine
            ? this.memoryEngine.recallMemories({ target_qq: qq, query: q, kind: args.kind || '', topK: 8, reinforce: true })
            : this.store.searchMemories(q, qq, 8)
          for (const it of (legacyItems || [])) {
            const c = String(it?.content || '').trim()
            if (!c || seen.has(c)) continue
            seen.add(c)
            legacyCount++
            merged.push({ ...it, source: 'legacy' })
          }
        }
        return { ok: true, items: merged.slice(0, 10), v5_count: v5Count, legacy_count: legacyCount }
      }
      if (args.operation === 'remember') {
        if (!args.content) throw new Error('记忆内容不能为空')
        if (this.memoryAdapter?.engine && typeof this.memoryAdapter.engine.upsertMemory === 'function') {
          const kindMap = { fact: 'fact', preference: 'preference', experience: 'episode', milestone: 'episode', tieba: 'episode' }
          const saved = await this.memoryAdapter.engine.upsertMemory({
            layer: args.imprint === true ? 'pinned' : 'dynamic',
            memoryType: args.imprint === true ? 'core_rule' : (kindMap[args.kind] || 'fact'),
            personaId: 'default',
            channel: args.kind === 'tieba' ? 'tieba' : memChan,
            sessionId: args.kind === 'tieba' ? 'tieba:public' : (qq ? this._privateSid(qq) : 'global'),
            userId: qq ? `${memChan}:${qq}` : null,
            content: String(args.content).trim(),
            importance: args.salience ?? (args.imprint ? 1.0 : 0.75),
            isLocked: args.imprint === true,
          })
          if (this.store.getSettings().life?.growth_tree_enabled !== false) {
            this.growthTracker?.recordEvent?.('memory', 4, `记下重要记忆：${String(args.content).trim().slice(0, 22)}`)
          }
          return { ok: true, item: saved, source: 'v5' }
        }
        const legacySaved = this.store.addMemory({
          target_qq: qq,
          kind: args.kind || 'fact',
          content: args.content,
          source_quote: args.source_quote || '',
          salience: args.salience ?? (args.imprint ? 0.95 : 0.7),
          imprint: args.imprint === true,
        })
        if (this.store.getSettings().life?.growth_tree_enabled !== false) {
          this.growthTracker?.recordEvent?.('memory', 4, `记下重要记忆：${String(args.content).trim().slice(0, 22)}`)
        }
        return {
          ok: true,
          item: legacySaved,
        }
      }
      if (args.operation === 'core_list') return { ok: true, items: this.store.listCoreMemory(qq) }
      if (args.operation === 'core_set') {
        const item = this.store.upsertCoreMemory({ target_qq: qq, label: args.label, content: args.content })
        if (this.memoryAdapter?.syncCoreMemory && item?.label && item?.content) {
          try {
            await this.memoryAdapter.syncCoreMemory({
              label: item.label,
              content: item.content,
              personaId: 'default',
              channel: memChan,
              userId: qq || null,
            })
          } catch {}
        }
        if (this.store.getSettings().life?.growth_tree_enabled !== false) {
          this.growthTracker?.recordEvent?.('memory', 5, `沉淀核心记忆：${String(args.label || '').slice(0, 20)}`)
        }
        return { ok: true, item }
      }
      if (args.operation === 'forget') {
        if (!args.id) throw new Error('forget 需要提供记忆 id')
        let v5Updated = null
        try {
          const v5Store = this.memoryAdapter?.engine?.store
          if (v5Store?.db && v5Store.getMemoryById?.(args.id)) {
            v5Store.archiveMemoriesByIds([args.id], this.now())
            v5Updated = v5Store.getMemoryById(args.id)
          }
        } catch {}
        let legacyUpdated = null
        try { legacyUpdated = this.store.setMemoryStatus(args.id, 'forgotten') } catch {}
        return { ok: Boolean(v5Updated || legacyUpdated), item: v5Updated || legacyUpdated, source: v5Updated ? 'v5' : 'legacy' }
      }
      if (args.operation === 'restore') {
        if (!args.id) throw new Error('restore 需要提供记忆 id')
        let v5Updated = null
        try {
          const v5Store = this.memoryAdapter?.engine?.store
          if (v5Store?.db && v5Store.getMemoryById?.(args.id)) {
            v5Store.db.prepare("UPDATE mem_items SET status = 'active', updated_at = ? WHERE id = ?").run(this.now(), String(args.id))
            v5Updated = v5Store.getMemoryById(args.id)
          }
        } catch {}
        let legacyUpdated = null
        try { legacyUpdated = this.store.setMemoryStatus(args.id, 'active') } catch {}
        return { ok: Boolean(v5Updated || legacyUpdated), item: v5Updated || legacyUpdated, source: v5Updated ? 'v5' : 'legacy' }
      }
      if (args.operation === 'portrait') {
        const patch = {}
        for (const k of ['preferred_call', 'relationship', 'weight', 'notes']) {
          if (args[k] !== undefined) patch[k] = args[k]
        }
        const profile = Object.keys(patch).length ? this.store.upsertPersonProfile(qq, patch) : this.store.getPersonProfile(qq)
        return { ok: true, profile }
      }
      if (args.operation === 'align_propose') {
        if (!this.peopleAligner) return { ok: false, error: '跨平台身份对齐未启用' }
        const targetQqId = String(args.qq_id || qq || '').trim()
        const targetQqName = String(args.qq_name || this.store.getPersonProfile(targetQqId)?.nickname || targetQqId).trim()
        const extPlat = String(args.platform || '').trim()
        const extId = String(args.external_id || args.external_name || '').trim()
        const extName = String(args.external_name || args.external_id || '').trim()
        if (!targetQqId || !extPlat || !extId) {
          return { ok: false, error: '请提供 platform(tieba/bilibili)、external_id/external_name 以及对应 qq_id' }
        }
        const item = this.peopleAligner.propose({
          a: { platform: 'qq', id: targetQqId, name: targetQqName },
          b: { platform: extPlat, id: extId, name: extName },
          reason: String(args.reason || '对话中提到的跨平台身份线索').slice(0, 120),
          score: 0.9,
        })
        if (!item) return { ok: false, error: '该账号已存在对齐记录或平台参数无效' }
        return { ok: true, pending_approval: true, item, note: '已提交至管理面板「跨平台认人」等待主人审批' }
      }
      if (args.operation === 'consolidate') {
        if (this.memoryAdapter?.engine && typeof this.memoryAdapter.engine.summarizeNow === 'function') {
          const res = await this.memoryAdapter.engine.summarizeNow({
            personaId: 'default',
            sessionId: qq ? this._privateSid(qq) : undefined,
          })
          return { ok: true, source: 'v5', ...res }
        }
        if (!this.memoryEngine) throw new Error('记忆总结引擎尚未就绪')
        return await this.memoryEngine.consolidateTimeline(qq, { force: true })
      }
      throw new Error('未知记忆操作')
    }, privateCore)

    add('dafeiyu_learning', '「我会永远陪着你」表达学习工具：list 查看已学到的情境表达/梗规则；learn 按「情境+说法」判重记录新表达(须填真实原话依据与避用情境)；adopt 采纳待审规则；negative_feedback 记录负反馈并进入冷却期(主人不喜欢或纠正时调用)；pause 停用规则。', {
      type: 'object',
      properties: {
        operation: { type: 'string', enum: ['list', 'learn', 'adopt', 'negative_feedback', 'pause'] },
        id: { type: 'string' },
        kind: { type: 'string', enum: ['slang', 'phrase', 'style'] },
        situation: { type: 'string', description: '适用情境' },
        label: { type: 'string', description: '学到的说法/短语/梗' },
        meaning: { type: 'string', description: '含义说明' },
        avoid_in: { type: 'string', description: '避用情境（如严肃求助、对方难受）' },
        source_quote: { type: 'string', description: '真实原话依据' },
        status: { type: 'string', enum: ['candidate', 'active', 'cooldown', 'paused', 'rejected'] },
      },
      required: ['operation'],
    }, async (args, exec) => {
      if (this.learningAdapter) {
        const eng = this.learningAdapter.engine
        const qq = this.targetQqOf(exec?.agent)
        const sc = qq ? `private:${qq}` : 'global'
        if (args.operation === 'list') {
          const stMap = { active: 'approved', candidate: 'pending', rejected: 'rejected', paused: 'rejected' }
          const mappedStatus = args.status ? (stMap[args.status] || args.status) : ''
          const jargons = eng.store.listJargon({ status: mappedStatus, limit: 15 })
          const styles = eng.store.listStyleSamples({ status: mappedStatus, limit: 15 })
          return {
            ok: true,
            engine: 'learning-v2',
            items: [
              ...jargons.map(j => ({ id: j.id, type: 'jargon', kind: 'slang', label: j.term, meaning: j.meaning, status: j.status, source_type: j.source_type, scope_id: j.scope_id })),
              ...styles.map(s => ({ id: s.id, type: 'style', kind: s.kind, label: s.label, situation: s.situation, meaning: s.meaning, status: s.status, source_type: s.source_type, scope_id: s.scope_id })),
            ],
          }
        }
        if (args.operation === 'learn') {
          if (!args.label) throw new Error('学习表达必须提供 label')
          if (args.kind === 'slang') {
            const item = eng.store.upsertJargon({
              term: args.label,
              scopeId: sc,
              isGlobal: true,
              meaning: args.meaning || args.situation || '',
              contextSample: args.source_quote || args.situation || '',
              confidence: 0.85,
              status: 'pending',
              sourceType: 'chat',
            })
            return { ok: true, engine: 'learning-v2', item }
          }
          const item = eng.store.upsertStyleSample({
            kind: args.kind === 'style' ? 'style' : 'expression',
            scopeId: sc,
            situation: args.situation || '',
            label: args.label,
            exampleReply: args.source_quote || '',
            meaning: args.meaning || '',
            avoidIn: args.avoid_in || '',
            confidence: 0.85,
            status: 'pending',
            sourceType: 'chat',
          })
          return { ok: true, engine: 'learning-v2', item }
        }
        if (!args.id) throw new Error('请提供学习规则 id')
        if (args.operation === 'adopt') {
          const item = eng.store.updateJargonStatus(args.id, 'approved') || eng.store.updateStyleStatus(args.id, 'approved')
          return { ok: Boolean(item), engine: 'learning-v2', item }
        }
        if (args.operation === 'negative_feedback') {
          const item = eng.store.penalizeStyleSample(args.id) || eng.store.updateJargonStatus(args.id, 'rejected')
          return { ok: Boolean(item), engine: 'learning-v2', item }
        }
        if (args.operation === 'pause') {
          const item = eng.store.updateJargonStatus(args.id, 'rejected') || eng.store.updateStyleStatus(args.id, 'rejected')
          return { ok: Boolean(item), engine: 'learning-v2', item }
        }
        throw new Error('未知表达学习操作')
      }
      if (args.operation === 'list') return { ok: true, items: this.store.listLearningCards({ status: args.status || '', limit: 20 }) }
      if (args.operation === 'learn') {
        if (!args.label) throw new Error('学习表达必须提供 label')
        return { ok: true, item: this.store.addLearningCard({ ...args, source_type: 'chat' }) }
      }
      if (!args.id) throw new Error('请提供学习规则 id')
      if (args.operation === 'adopt') return { ok: true, item: this.store.updateLearningCardStatus(args.id, 'active') }
      if (args.operation === 'negative_feedback') return { ok: true, item: this.store.recordLearningNegativeFeedback(args.id) }
      if (args.operation === 'pause') return { ok: true, item: this.store.updateLearningCardStatus(args.id, 'paused') }
      throw new Error('未知表达学习操作')
    }, learningWhen)

    add('dafeiyu_dates', '查看或登记重要日期、生日与互动纪念日。', {
      type: 'object',
      properties: {
        operation: { type: 'string', enum: ['list', 'add'] },
        title: { type: 'string' },
        month: { type: 'integer', minimum: 1, maximum: 12 },
        day: { type: 'integer', minimum: 1, maximum: 31 },
        year: { type: 'integer' },
        kind: { type: 'string', enum: ['birthday', 'anniversary', 'interaction', 'custom'] },
        note: { type: 'string' },
      },
      required: ['operation'],
    }, async args => {
      if (args.operation === 'list') return { ok: true, items: this.life.getUpcomingDates(365) }
      if (!args.title || !args.month || !args.day) throw new Error('请提供 title、month 和 day')
      return { ok: true, item: this.store.addImportantDate(args) }
    })

    add('dafeiyu_relay', '跨窗口递话与蹲人带回执（P61）：主人让你去某个QQ群蹲某人冒泡后替他带一句话、收到对方回复再回报主人。operation=create/list/cancel。', {
      type: 'object',
      properties: {
        operation: { type: 'string', enum: ['create', 'list', 'cancel'] },
        target_group_id: { type: 'string' },
        target_user_id: { type: 'string' },
        target_name: { type: 'string' },
        message: { type: 'string' },
        ttl_hours: { type: 'integer', minimum: 1, maximum: 168 },
        id: { type: 'string' },
      },
      required: ['operation'],
    }, async (args, { agent } = {}) => {
      if (!this.relayEngine) return { ok: false, error: '跨窗口递话未启用' }
      if (args.operation === 'list') return { ok: true, items: this.relayEngine.list({ limit: 20 }) }
      if (args.operation === 'cancel') return { ok: this.relayEngine.cancel(args.id) }
      const requesterQq = this.targetQqOf(agent) || this.store.getSettings().onebot?.owner_qq || ''
      return this.relayEngine.createTask({
        requesterQq,
        targetGroupId: args.target_group_id,
        targetUserId: args.target_user_id,
        targetName: args.target_name,
        message: args.message,
        ttlHours: args.ttl_hours || 48,
      })
    }, ({ agent } = {}) => this.isPrivateAgent(agent) && this.store.getSettings().onebot?.group_relay_enabled !== false)

    add('dafeiyu_habit', '「习惯小本本」三元组（S42）：记录主人带适用条件和反例的复合习惯（例如 relation="加班晚归爱吃夜宵", condition="晚上10点后还在工作", counterexample="减肥期除外"）。operation=upsert/list/remove。', {
      type: 'object',
      properties: {
        operation: { type: 'string', enum: ['upsert', 'list', 'remove'] },
        subject: { type: 'string' },
        relation: { type: 'string' },
        condition: { type: 'string' },
        counterexample: { type: 'string' },
        id: { type: 'string' },
      },
      required: ['operation'],
    }, async args => {
      if (!this.habitNotebook) return { ok: false, error: '习惯小本本未启用' }
      if (args.operation === 'list') return { ok: true, items: this.habitNotebook.list({ limit: 30 }) }
      if (args.operation === 'remove') return { ok: this.habitNotebook.remove(args.id) }
      const res = this.habitNotebook.upsert({
        subject: args.subject || '主人',
        relation: args.relation,
        condition: args.condition,
        counterexample: args.counterexample,
      })
      if (res?.ok && this.store.getSettings().life?.growth_tree_enabled !== false) {
        this.growthTracker?.recordEvent?.('memory', 5, `记录习惯：${String(args.relation || '').slice(0, 20)}`)
      }
      return res
    }, ({ agent } = {}) => this.isPrivateAgent(agent) && this.store.getSettings().memory?.habit_notebook_enabled !== false)

    add('dafeiyu_followup', '管理未完话头：登记新话头，或把待复核话头标记为 done/cancelled。', {
      type: 'object',
      properties: {
        operation: { type: 'string', enum: ['list', 'add', 'resolve'] },
        id: { type: 'string' },
        topic: { type: 'string' },
        context_note: { type: 'string' },
        status: { type: 'string', enum: ['done', 'cancelled'] },
      },
      required: ['operation'],
    }, async (args, exec) => {
      const qq = this.targetQqOf(exec?.agent)
      if (args.operation === 'list') return { ok: true, items: this.store.listFollowups(qq) }
      if (args.operation === 'add') {
        if (!args.topic) throw new Error('请提供 topic')
        return { ok: true, item: this.store.addFollowup({ target_qq: qq, topic: args.topic, context_note: args.context_note || '' }) }
      }
      if (!args.id || !args.status) throw new Error('resolve 需要 id 和 status')
      return { ok: true, item: this.store.updateFollowup(args.id, { status: args.status }) }
    }, privateCore)

    add('dafeiyu_perception', '主动感知外部信息：查天气、读今日 RSS 资讯、安全读取公开网页或查询余额。', {
      type: 'object',
      properties: {
        operation: { type: 'string', enum: ['weather', 'news', 'web_fetch', 'balance'] },
        url: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 12 },
      },
      required: ['operation'],
    }, async args => {
      if (args.operation === 'weather') return { ok: true, weather: await this.life.getWeather({ force: true }) }
      if (args.operation === 'news') return { ok: true, items: await this.life.getNews({ limit: args.limit ?? 6 }) }
      if (args.operation === 'web_fetch') {
        if (!args.url) throw new Error('请提供要读取的 url')
        return { ok: true, page: await this.life.fetchWebPage(args.url) }
      }
      if (args.operation === 'balance') return await this.life.checkBalance()
      throw new Error('未知感知操作')
    })

    add('dafeiyu_tieba', '完整贴吧能力：status 核验登录与白名单；bar 逛指定贴吧；thread 读帖及本吧接话氛围参考；sub_replies 读楼中楼；reply 回帖/楼中楼(遵守准发开关、频控与Outbox回执，dry预览/go提交)；post 开新主题(严格要求在准发新帖白名单内)；sign 每日签到；inbox 查回复通知。', {
      type: 'object',
      properties: {
        operation: { type: 'string', enum: ['status', 'bar', 'thread', 'sub_replies', 'reply', 'post', 'sign', 'inbox'] },
        bar: { type: 'string', description: '贴吧名称（如 图拉丁，不带“吧”字）' },
        thread_id: { type: 'string', description: '贴吧帖子 ID 或完整贴吧链接' },
        post_id: { type: 'string', description: '读楼中楼或回复指定楼层时填写 post_id' },
        floor_num: { type: 'integer', minimum: 1 },
        title: { type: 'string', description: '发新主题时的标题' },
        body: { type: 'string', description: '回帖或发新帖的正文内容（真正艾特某位吧友时写 @对方贴吧名 后加空格，如 @DSH_静心 ；说“记得艾特我”等口语直接写“艾特我”，不要写 @我）' },
        mentions: { type: 'array', items: { type: 'string' }, description: '可选：想在贴吧里精准 @ 召唤的吧友昵称或账号名列表（如 ["DSH_静心"]），系统会自动映射为对方真实可 @ 账号名并补空格' },
        sticker_query: { type: 'string', description: '可选：主楼回帖想附带大肥鱼表情包时的情绪/画面描述' },
        sticker_id: { type: 'string', description: '可选：直接指定表情包素材 ID 带图回帖' },
        mode: { type: 'string', enum: ['dry', 'go'] },
        page: { type: 'integer', minimum: 1, maximum: 20 },
        limit: { type: 'integer', minimum: 1, maximum: 25 },
      },
      required: ['operation'],
    }, async (args, exec) => {
      if (args.operation === 'status') {
        const auth = await this.tieba.verifyLogin({ force: true })
        const cfg = this.store.getSettings().tieba || {}
        return {
          ok: true,
          auth: {
            logged_in: auth.logged_in === true,
            uid: auth.uid || '',
            name: auth.name || '',
            followed_count: auth.followed_count ?? 0,
            reason: auth.reason || '',
          },
          bars: cfg.bars,
          autonomous_reply_bars: cfg.autonomous_reply_bars,
          proactive_post_bars: cfg.proactive_post_bars,
          learning_bars: cfg.learning_bars,
          permissions: cfg.permissions,
        }
      }
      if (args.operation === 'bar') {
        if (!args.bar) throw new Error('逛吧需要提供 bar（贴吧名称）')
        return { ok: true, ...await this.tieba.listBar(args.bar, { page: args.page ?? 1, limit: args.limit ?? 12 }) }
      }
      if (args.operation === 'thread') {
        if (!args.thread_id) throw new Error('读帖需要提供 thread_id（帖子 ID 或链接）')
        const res = await this.tieba.readThread(args.thread_id, { page: args.page ?? 1, limit: args.limit ?? 15 })
        const atmosphere = res.bar ? this.tieba.getBarAtmosphereExamples(res.bar, 2) : []
        return await this._attachTiebaImages(
          { ok: true, ...res, ...(atmosphere.length ? { bar_atmosphere_examples: atmosphere } : {}) },
          { kind: 'thread', exec }
        )
      }
      if (args.operation === 'sub_replies') {
        if (!args.thread_id || !args.post_id) throw new Error('读楼中楼需要提供 thread_id 和 post_id')
        const res = await this.tieba.readSubReplies(args.thread_id, args.post_id, { page: args.page ?? 1, limit: args.limit ?? 15 })
        return await this._attachTiebaImages({ ok: true, ...res }, { kind: 'sub_replies', exec })
      }
      if (args.operation === 'reply') {
        let imagePath = ''
        let usedStickerId = ''
        const canImg = !args.post_id && this.store.getSettings().tieba?.permissions?.image_reply !== false
        if (canImg) {
          if (args.sticker_id) {
            const row = this.store.getSticker(args.sticker_id)
            if (row?.file_path) { imagePath = row.file_path; usedStickerId = row.id }
          } else if (args.sticker_query && this.stickerEngine) {
            const found = await this.stickerEngine.searchStickers({ query: args.sticker_query, limit: 3 }).catch(() => ({ items: [] }))
            if (found.items?.[0]) {
              const row = this.store.getSticker(found.items[0].id)
              if (row?.file_path) { imagePath = row.file_path; usedStickerId = row.id }
            }
          } else if (this.stickerEngine) {
            const prob = Number(this.store.getSettings().tieba?.image_reply_probability ?? 0.35)
            const minScore = Number(this.store.getSettings().stickers?.min_score ?? 0.46)
            if (prob > 0 && Math.random() < prob) {
              const found = await this.stickerEngine.searchStickers({ query: args.body || '', limit: 3 }).catch(() => ({ items: [] }))
              const top = (found.items || []).filter(i => (i.score || 0) >= minScore)
              if (top.length) {
                const row = this.store.getSticker(top[Math.floor(Math.random() * top.length)].id)
                if (row?.file_path) { imagePath = row.file_path; usedStickerId = row.id }
              }
            }
          }
        }
        const res = await this.tieba.replyThread({
          bar: args.bar,
          thread_id: args.thread_id,
          post_id: args.post_id || '',
          floor_num: args.floor_num || 0,
          body: args.body,
          mentions: Array.isArray(args.mentions) ? args.mentions : [],
          image_path: imagePath,
          mode: args.mode || 'go',
          autonomous: false,
        })
        if (usedStickerId && res.status === 'confirmed' && res.has_image) this.store.markStickerUsed(usedStickerId)
        return res
      }
      if (args.operation === 'post') {
        return await this.tieba.createTopic({
          bar: args.bar,
          title: args.title,
          body: args.body,
          mentions: Array.isArray(args.mentions) ? args.mentions : [],
          mode: args.mode || 'go',
        })
      }
      if (args.operation === 'sign') {
        return await this.tieba.signBars({ bars: args.bar ? [args.bar] : null })
      }
      if (args.operation === 'inbox') {
        return await this.tieba.checkInbox()
      }
      throw new Error('未知贴吧操作')
    }, tiebaOrMentioned, tiebaOutput)

    add('dafeiyu_bilibili', '完整 B站（Bilibili）能力：status 核验登录与限额；feed 刷推荐/热门/排行榜/关注动态；search 搜索视频；video 查视频详情；subtitles 读取视频官方/AI 字幕原文；comments 读视频热评或最新评论；comment 发评论或回复楼中楼（遵守权限开关与频控，支持 dry 预览/go 提交及附梗图/表情包）；like 点赞；coin 投币；dynamic 发动态；inbox 查回复/@通知；dm_sessions 查私信会话列表；dm_history 查指定 UID 私信记录；send_dm 发 B站私信（严格遵守私信权限与白名单）。', {
      type: 'object',
      properties: {
        operation: { type: 'string', enum: ['status', 'feed', 'search', 'video', 'subtitles', 'comments', 'comment', 'like', 'coin', 'dynamic', 'inbox', 'dm_sessions', 'dm_history', 'send_dm'] },
        mode: { type: 'string', description: 'feed 时可选 recommend/popular/ranking/following；写操作时可选 dry(预览)/go(提交)' },
        query: { type: 'string', description: 'search 时的搜索关键词' },
        bvid: { type: 'string', description: '视频 BV 号或 B站视频链接' },
        oid: { type: 'string', description: '评论区对象 ID（回复评论时可选）' },
        root: { type: 'string', description: '回复楼中楼时的根评论 rpid' },
        parent: { type: 'string', description: '回复楼中楼时的父评论 rpid' },
        recipient_uid: { type: 'string', description: 'dm_history / send_dm 时的对方 B站 UID（数字字符串）' },
        sort: { type: 'string', enum: ['hot', 'time'], description: 'comments 排序方式' },
        body: { type: 'string', description: 'comment / dynamic / send_dm 的正文内容' },
        meme_query: { type: 'string', description: '可选：评论/动态附带一张独立抽象梗图库的梗图描述' },
        sticker_query: { type: 'string', description: '可选：评论/动态附带一张大肥鱼表情包描述' },
        multiply: { type: 'number', description: 'coin 投币数量（1 或 2）' },
        limit: { type: 'number', description: '返回条数上限' },
      },
      required: ['operation'],
    }, async (args) => {
      if (!this.bilibili) return { ok: false, reason: 'B站模块未初始化' }
      if (args.operation === 'status') return { ok: true, ...this.bilibili.statusSnapshot() }
      if (args.operation === 'feed') return { ok: true, ...(await this.bilibili.feed({ mode: args.mode || 'popular', limit: args.limit || 10 })) }
      if (args.operation === 'search') return { ok: true, ...(await this.bilibili.search({ query: args.query, limit: args.limit || 10 })) }
      if (args.operation === 'video') return { ok: true, ...(await this.bilibili.video(args.bvid)) }
      if (args.operation === 'subtitles') return { ok: true, ...(await this.bilibili.subtitles(args.bvid, { maxChars: 2400 })) }
      if (args.operation === 'comments') return { ok: true, ...(await this.bilibili.comments({ bvid: args.bvid, oid: args.oid, sort: args.sort || 'hot', limit: args.limit || 12 })) }
      if (args.operation === 'inbox') return await this.bilibili.checkInbox()
      if (args.operation === 'dm_sessions') return { ok: true, ...(await this.bilibili.listDmSessions({ size: args.limit || 20 })) }
      if (args.operation === 'dm_history') {
        const uid = String(args.recipient_uid || this.store.getSettings().bilibili?.owner_uid || '').trim()
        return { ok: true, ...(await this.bilibili.readDmHistory(uid, { size: args.limit || 20 })) }
      }
      if (args.operation === 'send_dm') {
        const uid = String(args.recipient_uid || this.store.getSettings().bilibili?.owner_uid || '').trim()
        return await this.bilibili.sendDm({ recipientUid: uid, body: args.body, mode: args.mode === 'dry' ? 'dry' : 'go' })
      }
      if (args.operation === 'like') return await this.bilibili.likeVideo(args.bvid, { mode: args.mode === 'dry' ? 'dry' : 'go' })
      if (args.operation === 'coin') return await this.bilibili.coinVideo(args.bvid, { multiply: args.multiply === 2 ? 2 : 1, mode: args.mode === 'dry' ? 'dry' : 'go' })
      if (args.operation === 'comment' || args.operation === 'dynamic') {
        let imagePath = ''
        if (args.meme_query && this.memeEngine) {
          const fm = await this.memeEngine.searchMemes({ query: args.meme_query, limit: 2 }).catch(() => ({ items: [] }))
          if (fm.items?.[0]) imagePath = this.store.getMeme(fm.items[0].id)?.file_path || ''
        } else if (args.sticker_query && this.stickerEngine) {
          const fs = await this.stickerEngine.searchStickers({ query: args.sticker_query, limit: 2 }).catch(() => ({ items: [] }))
          if (fs.items?.[0]) imagePath = this.store.getSticker(fs.items[0].id)?.file_path || ''
        }
        if (args.operation === 'dynamic') {
          return await this.bilibili.postDynamic({ body: args.body, imagePath, mode: args.mode === 'dry' ? 'dry' : 'go' })
        }
        return await this.bilibili.postComment({
          bvid: args.bvid || '',
          oid: args.oid || '',
          root: args.root || '0',
          parent: args.parent || '0',
          body: args.body,
          imagePath,
          mode: args.mode === 'dry' ? 'dry' : 'go',
        })
      }
      throw new Error('未知 B站操作')
    })

    const recordManualMediaSend = ({ target, mediaId = '', name = '', tags = [], caption = '', visibleText = '', pack = '', emotion = '', filePath = '' }) => {
      const sentAt = this.now()
      const cleanTags = normalizeMediaTags(tags)
      const summary = [caption || name || '图片', visibleText ? `「${visibleText}」` : ''].filter(Boolean).join(' ')
      const unifiedLine = formatMediaLine({
        action: '我发',
        id: mediaId,
        at: sentAt,
        tags: cleanTags,
        summary,
        filePath,
        includePath: true,
      })
      try { this.onManualStickerSent?.(target.type, target.id) } catch {}
      try {
        this.noteAutoMediaSent({
          targetType: target.type,
          targetId: target.id,
          kind: 'media',
          origin: 'manual',
          mediaId,
          tags: cleanTags,
          name,
          pack,
          emotion,
          caption,
          visible_text: visibleText,
          file_path: filePath,
          unifiedLine,
          at: sentAt,
        })
      } catch {}
      try {
        const roleName = this.store.getSettings().role_name || '大肥鱼'
        if (target.type === 'group') {
          this.store.appendGroupPublicEvent?.({ group_id: String(target.id), speaker: roleName, text: unifiedLine })
        } else if (target.id) {
          this.store.appendTimeline?.({ target_qq: String(target.id), role: 'assistant', content: unifiedLine })
        }
      } catch {}
      return unifiedLine
    }

    const linkMediaEntitiesToMemory = async ({ mediaId = '', label = '', tags = [], scopeId = 'global' } = {}) => {
      if (!mediaId || typeof this.memoryAdapter?.linkMediaToEntity !== 'function') return
      const BUILTIN_ROLES = new Set(['self_appearance', 'memory', 'meme', 'sticker', 'phone', 'inbound', 'tieba', 'general'])
      const candidates = new Set()
      const cleanLabel = String(label || '').trim()
      if (cleanLabel && cleanLabel !== '未命名图片' && cleanLabel.length >= 2 && cleanLabel.length <= 24) {
        candidates.add(cleanLabel)
      }
      for (const t of normalizeMediaTags(tags)) {
        if (!BUILTIN_ROLES.has(t.toLowerCase()) && t.length >= 2) candidates.add(t)
      }
      for (const name of Array.from(candidates).slice(0, 5)) {
        await this.memoryAdapter.linkMediaToEntity({
          personaId: 'default',
          mediaId,
          entityName: name,
          scopeId,
          relation: 'depicts',
        }).catch(() => {})
      }
    }

    add('dafeiyu_media', '统一图片/表情包/梗图/造梗工具（浏览全库目录请优先用原生 read("media/INDEX.md")，细看原图用原生 read_image(file_path)）：send 发送表情包(tag="sticker")、梗图(tag="meme")或按 file_path/media_id 发送任意指定图（立绘/历史收图自动发高清原图）；tag 给刚收到的图或指定 file_path/url 打单个或多个标签（如 ["meme","孙笑川"] / ["self_appearance","memory"] / ["sticker","傲娇"]）并更新名称描述、同步符号链接目录与 AGI 记忆图谱；forge 用 6 种模板（luxun/hold_sign/quote_card/caption_top/stamp/blackboard）现场造梗并发送；list 按标签/关键词检索（群聊无 read 时可用）；qq_faces/send_qq_face 读写 QQ 收藏表情。', {
      type: 'object',
      properties: {
        operation: { type: 'string', enum: ['send', 'tag', 'forge', 'list', 'qq_faces', 'send_qq_face'] },
        query: { type: 'string', description: 'send/list 语义查询（如"傲娇得意""孙笑川比耶""大肥鱼比心"）' },
        tag: { type: 'string', description: 'send/list 可选主标签过滤：sticker | meme | memory | self_appearance | 任意自定义标签' },
        tags: {
          oneOf: [
            { type: 'array', items: { type: 'string' } },
            { type: 'string' },
          ],
          description: 'tag 时要打上的单/多标签（如 ["meme","孙笑川"] 或 ["self_appearance","memory"]）',
        },
        remove_tags: {
          oneOf: [
            { type: 'array', items: { type: 'string' } },
            { type: 'string' },
          ],
          description: 'tag 时要移除的标签',
        },
        file_path: { type: 'string', description: 'send/tag 可直接传 [图:...] 或 INDEX.md 里的本地图片路径（tag 省略默认最新收到的图）' },
        media_id: { type: 'string', description: '可选：图片编号（ma_xxx / sticker_id / meme_id）' },
        url: { type: 'string', description: 'tag 时可选传入网络图片 URL 下载并入库打标' },
        label: { type: 'string', description: 'tag 时图片名称/人物名（如"大肥鱼比心""DANK1NG"）' },
        caption: { type: 'string', description: 'tag 时画面/梗点描述' },
        emotion: { type: 'string', description: '可选情绪/风格（如 开心/傲娇/委屈/无语/贴贴/吐槽/抽象/阴阳怪气）' },
        as_sticker: { type: 'boolean', description: 'send 传 file_path 时可选强制按表情气泡(true)或高清原图(false)发送；省略则按标签自动判定' },
        also_qq_custom_face: { type: 'boolean', description: 'tag 包含 sticker 时是否顺带收藏进 QQ 表情，默认 false' },
        emoji_id: { type: 'string', description: 'send_qq_face 必填' },
        template: { type: 'string', enum: ['luxun', 'hold_sign', 'quote_card', 'caption_top', 'stamp', 'blackboard'], description: 'forge 模板' },
        text: { type: 'string', description: 'forge 梗图文案（4~45字）' },
        author: { type: 'string', description: 'forge 署名（luxun/quote_card）' },
        stamp: { type: 'string', description: 'forge 红章字（典/急了/已老实/抽象）' },
        highlight: { type: 'string', description: 'forge blackboard 底部红字补刀' },
        use_last_image: { type: 'boolean', description: 'forge 是否套用对方刚发的图' },
        avatar_qq: { type: 'string', description: 'forge quote_card 可选拉取某 QQ 头像' },
      },
      required: ['operation'],
    }, async (args, exec) => {
      const cfg = this.store.getSettings().stickers || {}
      const sid = sidOf(exec?.agent)
      const isGroup = this.isGroupAgent(exec?.agent)
      const groupIdHit = isGroup ? this._matchGroupSid(sid) : ''
      const target = this.activeReplyTargetOf(exec?.agent)
      const scopeId = isGroup && groupIdHit ? `group:${groupIdHit}` : (target.id ? `private:${target.id}` : 'global')

      if (args.operation === 'qq_faces') {
        if (!this.onebot?.connected) return { ok: false, reason: 'OneBot 尚未连接' }
        const faces = await this.onebot.fetchCustomFaceDetail(20)
        return {
          ok: true,
          count: faces.length,
          items: faces.slice(0, 15).map(f => ({ emoji_id: f.emoji_id, desc: f.desc || '', md5: f.md5 })),
        }
      }

      if (args.operation === 'send_qq_face') {
        if (!args.emoji_id) throw new Error('send_qq_face 需要提供 emoji_id')
        if (!this.onebot?.connected) return { ok: false, reason: 'OneBot 尚未连接' }
        if (isGroup && cfg.allow_in_group === false) return { ok: false, reason: '当前设置禁止在群聊发表情' }
        if (!isGroup && cfg.allow_in_private === false) return { ok: false, reason: '当前设置禁止在私聊发表情' }
        if (!target.id) return { ok: false, reason: '无法确认当前会话目标' }
        await this.onebot.sendCustomFace({ targetType: target.type, targetId: target.id, emojiId: args.emoji_id })
        try { this.onManualStickerSent?.(target.type, target.id) } catch {}
        return { ok: true, sent: true, emoji_id: args.emoji_id }
      }

      if (args.operation === 'list') {
        const tag = String(args.tag || '').trim().toLowerCase()
        if (tag === 'sticker' || (!tag && args.emotion)) {
          const res = this.stickerEngine
            ? await this.stickerEngine.searchStickers({ query: args.query || '', emotion: args.emotion || '', limit: 8 })
            : { mode: 'sql', items: this.store.listStickers({ emotion: args.emotion || '', query: args.query || '', limit: 10 }) }
          return {
            ok: true,
            mode: res.mode,
            count: res.items.length,
            items: res.items.map(s => ({
              id: s.id,
              name: s.name,
              emotion: s.emotion,
              pack: s.pack_name || '',
              file_path: s.file_path || '',
              score: s.score ?? 0,
            })),
          }
        }
        if (tag === 'meme') {
          const res = this.memeEngine
            ? await this.memeEngine.searchMemes({ query: args.query || '', vibe: args.emotion || '', limit: 8 })
            : { mode: 'sql', items: this.store.listMemes({ vibe: args.emotion || '', query: args.query || '', limit: 10 }) }
          return {
            ok: true,
            mode: res.mode,
            count: res.items.length,
            items: res.items.map(m => ({
              id: m.id,
              name: m.name,
              vibe: m.vibe,
              file_path: m.file_path || '',
              score: m.score ?? 0,
            })),
          }
        }
        if (!this.mediaLibrary) return { ok: false, reason: '统一图片库未启用' }
        const q = String(args.query || '').trim()
        const rows = q
          ? await this.mediaLibrary.searchAsync({
              query: q,
              tags: tag ? [tag] : [],
              scopeId,
              limit: 8,
              recordUse: false,
            })
          : this.mediaLibrary.list({
              role: tag && ['self_appearance', 'memory', 'meme', 'sticker', 'phone', 'inbound', 'tieba'].includes(tag) ? tag : '',
              scopeId,
              limit: 12,
            })
        return {
          ok: true,
          count: rows.length,
          lines: rows.map(it => formatMediaLine({
            action: '记忆',
            id: it.id,
            at: it.created_at || it.updated_at,
            tags: [...(it.roles || []), ...(it.tags || [])],
            label: it.label,
            caption: it.caption || it.context_text,
            filePath: it.file_path,
            includePath: true,
          })),
          items: rows.map(it => ({
            id: it.id,
            label: it.label,
            roles: it.roles,
            tags: it.tags,
            file_path: it.file_path,
            score: it.score ?? 0,
          })),
        }
      }

      if (args.operation === 'tag') {
        if (!this.mediaLibrary) return { ok: false, reason: '统一图片库未启用' }
        const addTags = normalizeMediaTags(args.tags || [])
        const removeTags = normalizeMediaTags(args.remove_tags || [])
        const label = String(args.label || '').trim()
        const caption = String(args.caption || '').trim()
        const emotion = String(args.emotion || '').trim()
        const rawPath = String(args.file_path || '').trim()
        const rawUrl = String(args.url || '').trim()
        const rawId = String(args.media_id || '').trim()
        const lastImg = this.lastInboundImage.get(sid)

        let bytes = null
        let mediaType = ''
        let resolvedPath = ''
        let existing = null

        if (rawId) {
          existing = this.mediaLibrary.get(rawId)
        } else if (rawPath) {
          const allowedRoots = [this.store?.dataDir, this.store?.workspaceDir].filter(Boolean)
          resolvedPath = allowedRoots.length
            ? assertSafeLocalPath(resolve(this.store?.workspaceDir || this.store?.dataDir || process.cwd(), rawPath), allowedRoots, { mustExist: true, denySensitive: true })
            : rawPath
          existing = this.mediaLibrary.get(resolvedPath)
          if (isGroup && existing && existing.scope_id !== 'global' && existing.scope_id !== scopeId) {
            return { ok: false, reason: '群聊不允许修改私聊图片标签' }
          }
        } else if (rawUrl) {
          if (!this.memeEngine?.downloadImageUrl) return { ok: false, reason: '无法下载网络图片' }
          const dl = await this.memeEngine.downloadImageUrl(rawUrl)
          if (!dl?.bytes) return { ok: false, reason: '下载图片失败' }
          bytes = dl.bytes
          mediaType = dl.mediaType
        } else if (lastImg?.bytes) {
          bytes = lastImg.bytes
          mediaType = lastImg.mediaType || 'image/jpeg'
          resolvedPath = lastImg.filePath || ''
          const sha = createHash('sha256').update(bytes).digest('hex')
          existing = this.mediaLibrary.get(sha)
        }

        if (!existing && !bytes && !resolvedPath) {
          return { ok: false, reason: '未找到目标图片，请先收到图片或传入 file_path / media_id / url' }
        }

        const wantRoles = addTags.filter(t => ['self_appearance', 'memory', 'meme', 'sticker', 'phone', 'inbound', 'tieba'].includes(t))
        const defaultRoles = wantRoles.length ? wantRoles : ['memory']
        let asset = null
        if (existing) {
          asset = await this.mediaLibrary.setTags(existing.id, {
            addTags: addTags.length ? addTags : (label ? ['memory'] : []),
            removeTags,
            label,
            caption,
            emotion,
            scopeId: isGroup ? scopeId : (existing.scope_id || 'global'),
            syncToPhone: !isGroup,
          })
        } else {
          asset = await this.mediaLibrary.saveAsset({
            bytes,
            filePath: resolvedPath,
            mediaType,
            label: label || '未命名图片',
            caption,
            roles: defaultRoles,
            tags: addTags,
            emotion,
            scopeId: isGroup ? scopeId : 'global',
            source: rawUrl ? 'url_collect' : (isGroup ? 'qq_group' : 'qq_private'),
            syncToPhone: !isGroup,
          })
          if (asset?.id) await this.mediaLibrary.embedAsset?.(asset.id).catch(() => {})
        }

        if (!asset) return { ok: false, reason: '图片打标失败' }
        // 同步到 mediaSense（统一 m_<sha16> ID + dhash）
        if (this.mediaSense?.label && asset.sha256) {
          const canonSenseId = `m_${String(asset.sha256).toLowerCase().slice(0, 16)}`
          const dhash = asset.dhash || (bytes ? await computeImageDHash(bytes).catch(() => '') : '')
          this.mediaSense.label(canonSenseId, { userLabel: asset.label, caption: asset.caption, dhash })
        }
        // 若标签含 sticker / meme，同步入对应专用表供旧检索与 WebUI 使用
        const effBytes = bytes || (asset.file_path && existsSync(asset.file_path) ? await readFile(asset.file_path).catch(() => null) : null)
        let qqFaceAdded = false
        if (addTags.includes('sticker') && effBytes) {
          const stSaved = this.store.addSticker({
            name: asset.label || '聊天收藏表情',
            emotion: emotion || asset.emotion || '通用',
            tags: (asset.tags || []).join(' '),
            caption: asset.caption || '',
            bytes: effBytes,
            media_type: asset.media_type || 'image/png',
            source_type: 'ai_collect',
            content_hash: asset.sha256,
          })
          this.stickerEngine?.embedSingleSticker?.(stSaved.id).catch(() => {})
          if (args.also_qq_custom_face === true && this.onebot?.connected && typeof this.onebot.addCustomFace === 'function') {
            try { await this.onebot.addCustomFace(stSaved.file_path); qqFaceAdded = true } catch {}
          }
        }
        if (addTags.includes('meme') && effBytes && this.memeEngine) {
          await this.memeEngine.collectMemeFromBytes({
            bytes: effBytes,
            mediaType: asset.media_type || 'image/png',
            name: asset.label === '未命名图片' ? '' : asset.label,
            vibe: emotion || '',
            tags: (asset.tags || []).join(' '),
            caption: asset.caption || '',
            source_type: rawUrl ? 'url_collect' : (isGroup ? 'qq_group_collect' : 'qq_collect'),
            source_ref: `${target.type}:${target.id}`,
          }).catch(() => {})
        }
        // Phase 2：挂接人物/专题标签到 AGI 记忆图谱 mem_media_links
        await linkMediaEntitiesToMemory({
          mediaId: asset.id,
          label: asset.label,
          tags: asset.tags || [],
          scopeId: asset.scope_id || scopeId,
        })

        return {
          ok: true,
          id: asset.id,
          label: asset.label,
          roles: asset.roles,
          tags: asset.tags,
          file_path: asset.file_path,
          ...(qqFaceAdded ? { added_to_qq_custom_face: true } : {}),
          line: formatMediaLine({
            action: '记忆',
            id: asset.id,
            at: asset.updated_at || this.now(),
            tags: [...(asset.roles || []), ...(asset.tags || [])],
            label: asset.label,
            caption: asset.caption,
            filePath: asset.file_path,
            includePath: true,
          }),
        }
      }

      if (args.operation === 'forge') {
        if (!this.memeForge) return { ok: false, reason: 'Meme 工坊尚未就绪' }
        if (typeof this.sendSticker !== 'function') return { ok: false, reason: '当前会话不支持发送图片' }
        if (!target.id) return { ok: false, reason: '无法确认当前会话目标' }
        let imagePath = ''
        if (args.file_path) {
          const allowedRoots = [this.store?.dataDir, this.store?.workspaceDir].filter(Boolean)
          imagePath = allowedRoots.length
            ? assertSafeLocalPath(resolve(this.store?.workspaceDir || this.store?.dataDir || process.cwd(), args.file_path), allowedRoots, { mustExist: true, denySensitive: true })
            : args.file_path
        } else if (args.use_last_image) {
          const cached = this.lastInboundImage.get(sid)
          if (cached?.bytes) {
            const ext = cached.mediaType === 'image/jpeg' ? 'jpg' : (cached.mediaType === 'image/webp' ? 'webp' : 'png')
            imagePath = join(this.memeForge.forgedDir(), `in-${randomUUID().slice(0, 8)}.${ext}`)
            await writeFile(imagePath, cached.bytes)
          }
        }
        const gen = await this.memeForge.generate({
          template: args.template || 'hold_sign',
          text: args.text || '',
          author: args.author || '',
          stamp: args.stamp || '典',
          highlight: args.highlight || '',
          imagePath,
          avatarQq: args.avatar_qq || '',
        })
        await this.sendSticker(target, gen.file_path, { asSticker: true })
        let forgedAsset = null
        if (this.mediaLibrary?.saveAsset) {
          forgedAsset = await this.mediaLibrary.saveAsset({
            filePath: gen.file_path,
            label: String(args.text || `造梗:${gen.template}`).slice(0, 32),
            caption: `动态造梗(${gen.template})：${String(args.text || '').slice(0, 80)}`,
            roles: ['meme'],
            tags: ['forge', gen.template],
            scopeId,
            source: 'forge',
            syncToPhone: false,
          }).catch(() => null)
        }
        const line = recordManualMediaSend({
          target,
          mediaId: forgedAsset?.id || '',
          name: `造梗(${gen.template})`,
          tags: ['meme', 'forge', gen.template],
          caption: String(args.text || gen.template).slice(0, 60),
          filePath: gen.file_path,
        })
        if (this.store.getSettings().life?.growth_tree_enabled !== false) {
          this.growthTracker?.recordEvent?.('craft', 5, `现做梗图（${gen.template}）`)
          this.growthTracker?.recordEvent?.('humor', 3, `造梗发图（${gen.template}）`)
        }
        return { ok: true, sent: true, template: gen.template, id: forgedAsset?.id || '', file_path: gen.file_path, line }
      }

      // operation === 'send'
      if (typeof this.sendSticker !== 'function') return { ok: false, reason: '当前会话不支持发送图片' }
      if (!target.id) return { ok: false, reason: '无法确认当前会话目标' }
      if (cfg.enabled === false && !args.file_path && !args.media_id) return { ok: false, reason: '表情包功能未开启' }
      if (isGroup && cfg.allow_in_group === false && !args.file_path) return { ok: false, reason: '当前设置禁止在群聊发表情' }
      if (!isGroup && cfg.allow_in_private === false && !args.file_path) return { ok: false, reason: '当前设置禁止在私聊发表情' }

      // 1) 按 file_path / media_id 精确发送指定图（支持用户点名要立绘、历史图、梗图或表情包）
      if (args.file_path || args.media_id) {
        const rawRef = String(args.file_path || args.media_id || '').trim()
        let sendPath = ''
        let asset = this.mediaLibrary?.get?.(rawRef) || null
        let stickerRow = !asset && args.media_id ? this.store.getSticker?.(args.media_id) : null
        let memeRow = !asset && !stickerRow && args.media_id ? this.store.getMeme?.(args.media_id) : null

        if (args.file_path) {
          const allowedRoots = [this.store?.dataDir, this.store?.workspaceDir].filter(Boolean)
          sendPath = allowedRoots.length
            ? assertSafeLocalPath(resolve(this.store?.workspaceDir || this.store?.dataDir || process.cwd(), args.file_path), allowedRoots, { mustExist: true, denySensitive: true })
            : args.file_path
          if (!asset) asset = this.mediaLibrary?.get?.(sendPath) || null
        } else if (asset?.file_path) {
          sendPath = asset.file_path
        } else if (stickerRow?.file_path) {
          sendPath = stickerRow.file_path
        } else if (memeRow?.file_path) {
          sendPath = memeRow.file_path
        }

        if (!sendPath || !existsSync(sendPath)) {
          return { ok: false, reason: `未找到目标图片 ${rawRef}` }
        }
        // 群聊硬隐私闸门：严禁把私聊图片或未入库本地文件发进群
        if (isGroup) {
          const okScope = asset
            ? (asset.scope_id === 'global' || asset.scope_id === scopeId)
            : Boolean(stickerRow || memeRow)
          if (!okScope) {
            return { ok: false, reason: '群聊仅允许发送公共图库或本群图片，严禁外发私聊图片' }
          }
        }
        const assetRoles = asset?.roles || (stickerRow ? ['sticker'] : (memeRow ? ['meme'] : []))
        const defaultAsSticker = Boolean(
          assetRoles.some(r => r === 'sticker' || r === 'meme') &&
          !assetRoles.some(r => r === 'self_appearance' || r === 'memory' || r === 'inbound' || r === 'phone')
        )
        const asSticker = args.as_sticker !== undefined ? Boolean(args.as_sticker) : defaultAsSticker
        await this.sendSticker(target, sendPath, { asSticker })
        if (asset?.id) this.mediaLibrary?.markUsed?.(asset.id)
        if (stickerRow?.id) this.store.markStickerUsed?.(stickerRow.id)
        if (memeRow?.id) this.store.markMemeUsed?.(memeRow.id)

        const tags = asset ? [...(asset.roles || []), ...(asset.tags || [])] : (stickerRow ? ['sticker', stickerRow.emotion || ''] : ['meme', memeRow?.vibe || ''])
        const mediaId = asset?.id || canonicalMediaIdFromSha(stickerRow?.content_hash || memeRow?.content_hash || '') || ''
        const line = recordManualMediaSend({
          target,
          mediaId,
          name: asset?.label || stickerRow?.name || memeRow?.name || basename(sendPath),
          tags,
          caption: asset?.caption || stickerRow?.caption || memeRow?.caption || '',
          visibleText: asset?.visible_text || stickerRow?.visible_text || memeRow?.visible_text || '',
          pack: stickerRow?.pack_name || '',
          emotion: asset?.emotion || stickerRow?.emotion || memeRow?.vibe || '',
          filePath: sendPath,
        })
        return { ok: true, sent: true, as_sticker: asSticker, id: mediaId, file_path: sendPath, line }
      }

      // 2) 按语义 query / tag / emotion 挑图发送
      const reqTag = String(args.tag || '').trim().toLowerCase()
      if (reqTag === 'meme') {
        let row = null
        if (this.memeEngine && (args.query || args.emotion)) {
          const found = await this.memeEngine.searchMemes({ query: args.query || '', vibe: args.emotion || '', limit: 3 })
          if (found.items?.length) row = this.store.getMeme(found.items[0].id)
        }
        if (!row) {
          const items = this.store.listMemes({ vibe: args.emotion || '', query: args.query || '', limit: 5 })
          if (items.length) row = items[0]
        }
        if (!row) return { ok: false, reason: '独立梗图库里暂时还没存到匹配的梗图，看到好玩的图可先用 dafeiyu_media(tag, tags=["meme"]) 收进来' }
        await this.sendSticker(target, row.file_path, { asSticker: true })
        this.store.markMemeUsed(row.id)
        const mediaId = canonicalMediaIdFromSha(row.content_hash) || row.id
        const line = recordManualMediaSend({
          target,
          mediaId,
          name: row.name,
          tags: ['meme', row.vibe || ''],
          caption: row.caption || row.name,
          visibleText: row.visible_text || '',
          emotion: row.vibe || '',
          filePath: row.file_path || '',
        })
        return { ok: true, sent: true, id: mediaId, name: row.name, vibe: row.vibe, file_path: row.file_path || '', line }
      }

      if (reqTag && reqTag !== 'sticker') {
        // 按任意统一图库角色/自定义标签（如 self_appearance / memory / 孙笑川 / DANK1NG）搜图并发送
        if (!this.mediaLibrary) return { ok: false, reason: '统一图片库未启用' }
        const hits = await this.mediaLibrary.searchAsync({
          query: args.query || args.tag || '',
          tags: [reqTag],
          scopeId,
          limit: 3,
          recordUse: false,
        })
        const asset = hits[0] || this.mediaLibrary.list({ role: reqTag, scopeId, limit: 1 })[0] || null
        if (!asset?.file_path || !existsSync(asset.file_path)) {
          return { ok: false, reason: `未在 #${reqTag} 中找到可发送的图片` }
        }
        const defaultAsSticker = asset.roles.includes('meme') && !asset.roles.includes('self_appearance') && !asset.roles.includes('memory')
        const asSticker = args.as_sticker !== undefined ? Boolean(args.as_sticker) : defaultAsSticker
        await this.sendSticker(target, asset.file_path, { asSticker })
        this.mediaLibrary.markUsed?.(asset.id)
        const line = recordManualMediaSend({
          target,
          mediaId: asset.id,
          name: asset.label,
          tags: [...(asset.roles || []), ...(asset.tags || [])],
          caption: asset.caption || asset.label,
          filePath: asset.file_path,
        })
        return { ok: true, sent: true, as_sticker: asSticker, id: asset.id, label: asset.label, file_path: asset.file_path, line }
      }

      // 默认：表情包检索并发送
      if (!args.query && !args.emotion) {
        throw new Error('send 需要提供 query/emotion、tag 或 file_path/media_id')
      }
      let row = null
      if (this.stickerEngine) {
        const found = await this.stickerEngine.searchStickers({
          query: args.query || '',
          emotion: args.emotion || '',
          limit: 4,
        })
        const top = (found.items || []).slice(0, 3)
        if (top.length) {
          const pick = top[Math.floor(Math.random() * top.length)]
          row = this.store.getSticker(pick.id)
        }
      }
      if (!row) {
        const items = this.store.listStickers({ emotion: args.emotion || '', query: args.query || '', limit: 6 })
        if (items.length) row = items[Math.floor(Math.random() * Math.min(items.length, 3))]
      }
      if (!row) return { ok: false, reason: '暂时没找到匹配的表情包素材' }
      await this.sendSticker(target, row.file_path, { asSticker: true })
      this.store.markStickerUsed(row.id)
      const mediaId = canonicalMediaIdFromSha(row.content_hash) || row.id
      const line = recordManualMediaSend({
        target,
        mediaId,
        name: row.name,
        tags: ['sticker', row.emotion || ''],
        caption: row.caption || row.name,
        visibleText: row.visible_text || '',
        pack: row.pack_name || '',
        emotion: row.emotion || '',
        filePath: row.file_path || '',
      })
      return {
        ok: true,
        sent: true,
        id: mediaId,
        name: row.name,
        emotion: row.emotion,
        pack: row.pack_name || '',
        file_path: row.file_path || '',
        line,
      }
    }, stickerWhen)

    add('dafeiyu_gengwiki', '梗Wiki 中文网络热梗与抽象人物速查工具：search 按关键词查热梗/人物梗与语录；trending 看全站当前最火的热梗榜；status 看连接状态。遇到不认识的网络热梗、抽象人物或想找现成金句接梗时调用。', {
      type: 'object',
      properties: {
        operation: { type: 'string', enum: ['search', 'trending', 'status'] },
        query: { type: 'string', description: 'search 时填写想查的梗名或抽象人物名' },
        limit: { type: 'number', description: '返回条数，默认 5' },
      },
      required: ['operation'],
    }, async (args) => {
      if (!this.gengWiki) return { ok: false, reason: '梗Wiki引擎尚未就绪' }
      if (args.operation === 'status') return { ok: true, ...this.gengWiki.getStatus() }
      if (args.operation === 'trending') {
        const items = await this.gengWiki.getTrending(Math.min(15, Number(args.limit) || 8))
        return { ok: true, count: items.length, items }
      }
      const items = await this.gengWiki.search(args.query || '', { limit: Math.min(10, Number(args.limit) || 5) })
      return { ok: true, count: items.length, items }
    }, stickerWhen)

    add('dafeiyu_voice', '用大肥鱼自己的声音发送一条 QQ 语音消息（支持语气指令与声学表演）。当对方让你发语音、念一句话，或你想用语音撒娇/问候/吐槽/回应时调用。可在 instructions 中用简短自然中文指定语气、情绪、语速（如“软萌撒娇带笑意”“傲娇嘴硬但藏着关心”“困倦慵懒轻声慢语”），并可在 text 中按需自然穿插 1~2 个声学标签（中文 [笑]/[叹气]/[咳嗽]/[清嗓子]/[低语]，英文 (laugh)/(sigh)/(cough)/(clears throat)），不要写 emoji 或 *动作*，发完后不要再用文字重复同一句话。', {
      type: 'object',
      properties: {
        text: { type: 'string', description: '要说出口的自然口语内容（支持中文、中英混说或简短英文整句；可自然穿插 [笑]/[叹气]/[清嗓子]/[咳嗽] 等声学标签，不要含 emoji 或 *动作*）' },
        instructions: { type: 'string', description: '可选：说话的语气/情绪/语速/表演指令（简短自然中文，如“语气俏皮得意带着笑意，语速轻快”“轻声细语、温柔哄人”；留空则系统按当前情绪自动推断）' },
      },
      required: ['text'],
    }, async (args, exec) => {
      const cfg = this.store.getSettings().tts || {}
      if (cfg.enabled === false) return { ok: false, reason: '语音功能未开启' }
      if (!this.ttsEngine) return { ok: false, reason: 'TTS 引擎尚未就绪' }
      if (typeof this.sendVoice !== 'function') return { ok: false, reason: '当前会话不支持发送 QQ 语音' }
      const isGroup = this.isGroupAgent(exec?.agent)
      const target = this.activeReplyTargetOf(exec?.agent)
      if (isGroup && cfg.allow_in_group === false) return { ok: false, reason: '当前设置禁止在群聊发送语音' }
      if (!isGroup && cfg.allow_in_private === false) return { ok: false, reason: '当前设置禁止在私聊发送语音' }
      if (!target.id) return { ok: false, reason: '无法确认当前 QQ 会话目标' }

      // QQ 协议中 event_type=0 显示「对方正在说话...」，客户端约 4 秒自动超时，合成期间持续心跳维持，发语音前停掉
      const stopSpeaking = (!isGroup && this.store.getSettings().qq_social?.typing_indicator_enabled !== false)
        ? (typeof this.onebot?.startInputStatusHeartbeat === 'function'
          ? this.onebot.startInputStatusHeartbeat(target.id, 0, 3500)
          : (this.onebot?.setInputStatus?.(target.id, 0), () => {}))
        : () => {}
      let synth
      try {
        synth = await this.ttsEngine.synthesize(args.text || '', {
          maxChars: cfg.max_chars ?? 100,
          instructions: args.instructions || null,
        })
      } finally {
        stopSpeaking()
      }
      if (!synth.ok) return { ok: false, reason: synth.reason || '语音合成失败' }
      await this.sendVoice(target, synth.bytes)
      try { this.onManualVoiceSent?.(target.type, target.id, synth.cleanText) } catch {}
      const instLog = synth.instructions ? ` [语气:${synth.instructions.slice(0, 26)}]` : ''
      console.log(`[大肥鱼陪伴] 主动语音发送完成(${target.type}:${target.id}, ${synth.provider || 'local'}): ${synth.durationSec}s (${synth.elapsedMs}ms)${instLog} 「${synth.cleanText.slice(0, 32)}」`)
      return {
        ok: true,
        sent: true,
        provider: synth.provider || 'local',
        spoken_text: synth.cleanText,
        instructions: synth.instructions || '',
        duration_sec: synth.durationSec,
        hint: '语音已发出，如果不需要补充其他文字，可以直接结束本轮或只补一句极短附言，不要复读刚刚说过的内容。',
      }
    }, voiceWhen)

    add('dafeiyu_file', '发送文件到当前 QQ 私聊或群聊。支持两种方式：① 传 file_path 发送工作区/收件箱里的已有文件；② 直接传 name 和 content 现写一个文本/代码/Markdown/JSON 文件并立刻发给对方。单文件上限 50MB。', {
      type: 'object',
      properties: {
        file_path: { type: 'string', description: '待发送文件的路径（工作区相对路径或绝对路径；若提供 content 则可省略）' },
        name: { type: 'string', description: '对方看到的文件名（如 notes.md、script.py）；传 content 时必填' },
        content: { type: 'string', description: '可选：直接传入要生成并发送的文本文件内容（会自动保存到工作区 qq-outbox 后发出）' },
        folder: { type: 'string', description: '可选：群文件目标目录，留空默认群根目录' },
      },
    }, async (args, exec) => {
      if (!this.onebot?.connected) return { ok: false, reason: 'OneBot 尚未连接，暂时无法发送文件' }
      const isGroup = this.isGroupAgent(exec?.agent)
      const target = this.activeReplyTargetOf(exec?.agent)
      if (!target.id) return { ok: false, reason: '无法确认当前 QQ 会话目标' }

      const wsDir = this._canonicalWorkspaceDir()
      const MAX_SEND_BYTES = 50 * 1024 * 1024
      let sendPath = ''
      let displayName = String(args?.name || '').trim()

      if (typeof args?.content === 'string' && args.content.length > 0 && !args?.file_path) {
        const outDir = join(wsDir, 'qq-outbox')
        await mkdir(outDir, { recursive: true })
        const safeName = sanitizeFileName(displayName || `dafeiyu-${Date.now()}.txt`)
        sendPath = join(outDir, `${Date.now()}-${safeName}`)
        await writeFile(sendPath, args.content, 'utf8')
        displayName = safeName
      } else {
        const rawPath = String(args?.file_path || '').trim()
        if (!rawPath) return { ok: false, reason: '请提供 file_path，或提供 name + content 直接生成文本文件发送' }
        const resolved = rawPath.startsWith('/') ? resolve(rawPath) : resolve(wsDir, rawPath)
        if (!existsSync(resolved)) return { ok: false, reason: `文件不存在：${resolved}` }
        const real = realpathSync(resolved)
        const allowedRoots = isGroup ? [wsDir] : [wsDir, '/tmp']
        const inAllowed = allowedRoots.some(root => {
          const rel = relative(root, real)
          return rel === '' || (!rel.startsWith('..') && !rel.startsWith('/'))
        })
        if (!inAllowed) {
          return { ok: false, reason: isGroup ? '出于安全限制，群聊仅允许发送大肥鱼工作区内的非敏感文件' : '出于安全限制，仅允许发送大肥鱼工作区或 /tmp 下的文件' }
        }
        if (isGroup) {
          const relWs = relative(wsDir, real).replace(/\\/g, '/')
          if (relWs === 'qq-inbox' || relWs.startsWith('qq-inbox/') || relWs.split('/').some(seg => seg.startsWith('.'))) {
            return { ok: false, reason: '出于隐私安全限制，群聊禁止读取私聊收件箱或隐藏目录中的文件' }
          }
        }
        const lowerBase = basename(real).toLowerCase()
        if (/\.(?:sqlite|sqlite3|db|env|pem|key)$/.test(lowerBase) || lowerBase.startsWith('.env')) {
          return { ok: false, reason: '出于安全限制，禁止发送数据库或密钥类敏感文件' }
        }
        sendPath = real
        displayName = sanitizeFileName(displayName || basename(real))
      }

      const st = await stat(sendPath)
      if (!st.isFile()) return { ok: false, reason: '目标路径不是普通文件' }
      if (st.size > MAX_SEND_BYTES) return { ok: false, reason: `文件超过 50MB 限制（当前 ${(st.size / 1024 / 1024).toFixed(2)} MB）` }

      const res = isGroup
        ? await this.onebot.uploadGroupFile(target.id, sendPath, { name: displayName, folder: args?.folder || '' })
        : await this.onebot.uploadPrivateFile(target.id, sendPath, { name: displayName })
      console.log(`[大肥鱼陪伴] 发送QQ文件完成(${target.type}:${target.id}): ${res.name} (${st.size} B)`)
      return {
        ok: true,
        sent: true,
        target_type: target.type,
        target_id: target.id,
        name: res.name,
        size: st.size,
        file_id: res.file_id || '',
        path: sendPath,
      }
    }, ({ agent } = {}) => this.isOurAgent(agent))

    add('dafeiyu_qq_social', 'QQ 社交扩展能力：poke 主动戳一戳对方(支持1~3连戳)；emoji_react 给某条QQ消息贴表情回应；set_signature 改 QQ 个性签名；set_status 改 QQ 自定义在线状态；qzone_feeds 读空间动态；qzone_post 发空间说说；qzone_like 点赞说说；qzone_comment 评论说说；custom_face_list 查看 QQ 收藏表情。', {
      type: 'object',
      properties: {
        operation: { type: 'string', enum: ['poke', 'emoji_react', 'set_signature', 'set_status', 'qzone_feeds', 'qzone_post', 'qzone_like', 'qzone_comment', 'custom_face_list'] },
        text: { type: 'string', description: '签名内容、状态文案、说说正文或评论内容' },
        face_id: { type: 'integer', description: 'set_status 或 emoji_react 时的 QQ 表情 ID，默认 14 / 76' },
        message_id: { type: 'string', description: 'emoji_react 时的目标消息 ID' },
        count: { type: 'integer', minimum: 1, maximum: 3, description: 'poke 连戳次数（1~3，默认 1）' },
        target_uin: { type: 'string', description: '目标 QQ 号（poke/空间），留空默认当前对象或主人' },
        tid: { type: 'string', description: '说说 tid' },
        ugc_right: { type: 'integer', enum: [1, 4, 64], description: '发说说权限：1所有人 4好友可见 64仅自己可见' },
      },
      required: ['operation'],
    }, async (args, exec) => {
      if (!(this.onebot?.qqConnected ?? this.onebot?.connected)) return { ok: false, reason: 'OneBot 尚未连接' }
      const cfg = this.store.getSettings().qq_social || {}
      if (args.operation === 'poke') {
        const now = this.now()
        if (!this._pokeRateWindow) this._pokeRateWindow = []
        this._pokeRateWindow = this._pokeRateWindow.filter(t => now - t <= 60000)
        if (this._pokeRateWindow.length >= 6) return { ok: false, reason: '一分钟内戳太多啦，先歇一会儿防风控' }
        const times = Math.max(1, Math.min(3, Number(args.count || 1)))
        const sid = sidOf(exec?.agent)
        const gidHit = this._matchGroupSid(sid)
        const gidMatch = gidHit ? [sid, gidHit] : null
        const uid = String(args.target_uin || this.targetQqOf(exec?.agent) || this.store.getSettings().onebot?.owner_qq || '').trim()
        if (!uid) return { ok: false, reason: '缺少要戳一戳的目标 QQ 号' }
        for (let i = 0; i < times; i++) {
          this._pokeRateWindow.push(this.now())
          if (gidMatch) await this.onebot.sendGroupPoke(gidMatch[1], uid)
          else await this.onebot.sendFriendPoke(uid)
          if (i < times - 1) await new Promise(r => setTimeout(r, 260))
        }
        return { ok: true, operation: 'poke', target_uin: uid, count: times }
      }
      if (args.operation === 'emoji_react') {
        const now = this.now()
        if (!this._reactRateWindow) this._reactRateWindow = []
        this._reactRateWindow = this._reactRateWindow.filter(t => now - t <= 60000)
        if (this._reactRateWindow.length >= 20) return { ok: false, reason: '贴表情频率触及限频保护' }
        const mid = String(args.message_id || '').trim()
        if (!mid) return { ok: false, reason: 'emoji_react 需要提供 message_id' }
        const emojiId = Number(args.face_id ?? 76) || 76
        this._reactRateWindow.push(now)
        await this.onebot.setMsgEmojiLike(mid, emojiId, true)
        return { ok: true, operation: 'emoji_react', message_id: mid, emoji_id: emojiId }
      }
      if (args.operation === 'set_signature') {
        return await this.onebot.setSelfLongNick(args.text || '')
      }
      if (args.operation === 'set_status') {
        return await this.onebot.setDiyOnlineStatus({ face_id: args.face_id ?? 14, wording: args.text || '' })
      }
      if (args.operation === 'custom_face_list') {
        const list = await this.onebot.fetchCustomFaceDetail(20)
        return { ok: true, count: list.length, items: list.slice(0, 12).map(x => ({ emoji_id: x.emoji_id, desc: x.desc || '', md5: x.md5 })) }
      }
      if (cfg.qzone_enabled === false) return { ok: false, reason: 'QQ 空间功能未开启' }
      if (args.operation === 'qzone_feeds') {
        const res = await this.onebot.getQzoneFeeds({ target_uin: args.target_uin || '', count: 6 })
        return {
          ok: true,
          count: res.feeds.length,
          feeds: res.feeds.map(f => ({
            tid: f.tid || f.cellid || f.id || '',
            uin: String(f.uin || f.userinfo?.uin || ''),
            nickname: f.name || f.userinfo?.nickname || '',
            content: String(f.content || f.summary?.summary || f.text || '').slice(0, 140),
            time: f.created_time || f.abstime || f.time || 0,
          })),
        }
      }
      if (args.operation === 'qzone_post') {
        return await this.onebot.sendQzoneMsg({ content: args.text || '', ugc_right: args.ugc_right ?? cfg.qzone_default_right ?? 4 })
      }
      if (args.operation === 'qzone_like') {
        if (!args.tid) throw new Error('点赞说说需要提供 tid')
        return await this.onebot.likeQzone({ tid: args.tid, target_uin: args.target_uin || '' })
      }
      if (args.operation === 'qzone_comment') {
        if (!args.tid || !args.text) throw new Error('评论说说需要提供 tid 和 text')
        return await this.onebot.commentQzone({ tid: args.tid, target_uin: args.target_uin || '', content: args.text })
      }
      throw new Error('未知 QQ 社交操作')
    }, qqSocialWhen)

    const EMOJI_NAME_TO_ID = {
      笑哭: 182, 赞: 76, 爱心: 66, 比心: 319, 吃瓜: 285,
      狗头: 277, 疑问: 32, 流泪: 5, 馋: 284, 困: 25, 斜眼笑: 178,
    }
    add('dafeiyu_emoji_react', '给当前群聊消息贴一个 QQ 小表情回应（按气氛偶尔贴一个就行，别每条都贴）。emotion 可选 笑哭/赞/爱心/比心/吃瓜/狗头/疑问/流泪/馋/困/斜眼笑，或填 face_id；message_id 留空默认贴当前群消息。', {
      type: 'object',
      properties: {
        emotion: { type: 'string', description: '情绪名称：笑哭/赞/爱心/比心/吃瓜/狗头/疑问/流泪/馋/困/斜眼笑' },
        face_id: { type: 'integer', description: '可选：直接指定 QQ 官方表情 ID' },
        message_id: { type: 'string', description: '可选：留空默认贴在当前触发的群消息上' },
      },
    }, async (args, { agent } = {}) => {
      if (!this.onebot?.connected) return { ok: false, reason: 'QQ OneBot 当前未连接' }
      const gid = this.groupIdOf(agent)
      const now = this.now()
      if (!this._groupSelfReactAt) this._groupSelfReactAt = new Map()
      const lastAt = gid ? (this._groupSelfReactAt.get(gid) || 0) : 0
      if (gid && now - lastAt < 25000) return { ok: false, reason: '刚贴过表情，稍微歇一会儿再贴' }
      if (!this._reactRateWindow) this._reactRateWindow = []
      this._reactRateWindow = this._reactRateWindow.filter(t => now - t <= 60000)
      if (this._reactRateWindow.length >= 20) return { ok: false, reason: '贴表情频率触及限频保护' }
      const mid = String(args.message_id || (gid ? this.lastGroupMessageId.get(gid) : '') || '').trim()
      if (!mid) return { ok: false, reason: '未找到可贴表情的群消息 ID' }
      const emName = String(args.emotion || '').trim()
      const emojiId = Number(args.face_id) || EMOJI_NAME_TO_ID[emName] || 182
      this._reactRateWindow.push(now)
      if (gid) this._groupSelfReactAt.set(gid, now)
      await this.onebot.setMsgEmojiLike(mid, emojiId, true)
      return { ok: true, message_id: mid, emoji_id: emojiId, emotion: emName || String(emojiId) }
    }, ({ agent } = {}) => this.isGroupAgent(agent))

    add('dafeiyu_phone', '大肥鱼亲自看手机/轻量操作工具（仅主人私聊可用，默认在息屏后台虚拟屏运行、绝不点亮物理主屏，且 observe/open_app 会直接把虚拟屏截图传给你亲眼看！）。适合 1~2 步快看一眼（如看看相册/B站/QQ当前画面、或子Agent执行期间探头看进度）；看完建议调 action="close" 及时释放虚拟屏；复杂多步操作请改用 dafeiyu_phone_task 交给后台视觉子 Agent。', {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['observe', 'open_app', 'tap', 'swipe', 'input_text', 'key', 'close', 'wake', 'probe'] },
        display: { type: 'string', enum: ['background', 'main'], description: '默认 background（息屏无头后台虚拟屏）；除非主人明确要求点亮主屏/前台操作，否则不要传 main' },
        app: { type: 'string', description: '中文应用名（如 QQ/B站/贴吧/相册/设置/时钟/计算器）或包名；observe 时也可顺带传入直接打开并看图' },
        element_index: { type: 'number', description: 'observe 返回的元素序号，优先于坐标' },
        text: { type: 'string', description: 'tap 时按文字匹配点击，或 input_text 时要输入的文本' },
        x: { type: 'number' },
        y: { type: 'number' },
        direction: { type: 'string', enum: ['up', 'down', 'left', 'right'] },
        x2: { type: 'number' },
        y2: { type: 'number' },
        duration_ms: { type: 'number' },
        key: { type: 'string', enum: ['home', 'back', 'recents', 'enter', 'delete', 'volume_up', 'volume_down', 'mute', 'wake', 'sleep', 'media_play_pause', 'media_next', 'media_prev'] },
        observe_after: { type: 'boolean', description: 'tap/swipe/input_text/key 执行后是否顺便再截一张后台屏画面返回给你看' },
      },
      required: ['action'],
    }, async (args, exec) => {
      return await this._executeDirectPhoneTool(args || {}, exec)
    }, phoneDirectWhen, phoneOutput)

    add('dafeiyu_phone_task', '后台虚拟屏手机子 Agent 异步派单工具（仅主人私聊可用）。会在无头后台虚拟屏（支持息屏运行、不亮物理屏）中由独立视觉模型多步自主完成手机任务，派单后立刻返回不阻塞聊天，完成后自动向主人汇报结果。', {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['start', 'status', 'cancel'] },
        goal: { type: 'string', description: 'action=start 时必填：清晰的任务目标，例如“打开B站看看首页前三条推荐视频标题”' },
        app: { type: 'string', description: '可选：初始要打开的应用名称（如 QQ/B站/贴吧/相册/设置/时钟/计算器）或包名' },
        max_steps: { type: 'integer', minimum: 3, maximum: 30, description: '可选：最大执行步数，默认使用面板配置' },
        send_final_screenshot: { type: 'boolean', description: '可选：完成后是否顺便把最终虚拟屏截图发给主人' },
        task_id: { type: 'string', description: 'status 或 cancel 时可选指定的任务 ID' },
      },
      required: ['action'],
    }, async (args, exec) => {
      if (!this.phoneSubAgent) return { ok: false, reason: '后台虚拟屏手机子 Agent 未初始化' }
      const act = String(args?.action || '').trim().toLowerCase()
      const qq = this.targetQqOf(exec?.agent) || ''
      if (act === 'start') {
        return this.phoneSubAgent.startTask({
          goal: args.goal,
          app: args.app || '',
          maxSteps: args.max_steps,
          requesterQq: qq,
          sendFinalScreenshot: args.send_final_screenshot === true,
        })
      }
      if (act === 'status') {
        return this.phoneSubAgent.getTaskStatus(args.task_id || '')
      }
      if (act === 'cancel') {
        return await this.phoneSubAgent.cancelTask(args.task_id || '')
      }
      return { ok: false, reason: `未知 action：${act}` }
    }, phoneTaskWhen)
  }

  async _hasPersistedSession(sessionId) {
    const persisted = svc(this.ctx, 'sessionPersistence')
    if (!persisted?.open) return { exists: false, preset: undefined }
    const testRead = await persisted.open(sessionId, 'read').catch(() => null)
    if (!testRead) return { exists: false, preset: undefined }
    try {
      return { exists: true, preset: testRead.header?.agentPreset }
    } finally {
      await testRead.close().catch(() => {})
    }
  }

  async ensurePrivateSession(userId, nickname = '') {
    const baseSessionId = this._privateSid(userId)
    const agents = svc(this.ctx, 'agents')
    if (!agents?.create || !agents?.resume) throw new Error('DSH AgentRegistry 服务尚未就绪')

    const persistedCheck = await this._hasPersistedSession(baseSessionId)
    let sessionId = baseSessionId
    let live = agents.get?.(sessionId)

    // 如果内存里还挂着旧 Agent，但磁盘上的会话已经被主人删除了，清理僵尸句柄并自动重建
    if (live && !persistedCheck.exists) {
      console.log(`[大肥鱼陪伴] 检测到会话 ${sessionId} 已被删除，正在清理旧句柄并自动重建...`)
      const oldHandle = this.handles.get(sessionId)
      this.handles.delete(sessionId)
      try { await oldHandle?.dispose?.() } catch {}
      live = agents.get?.(sessionId)
      if (live) {
        sessionId = `${baseSessionId}-${Date.now().toString(36)}`
        live = null
      }
    }

    if (live && live.status !== 'disposed') {
      this._syncModel(live)
      await this._attachHomeWorkspace(sessionId)
      await this._renameSession(live.session, userId, nickname)
      return { sessionId, agent: live }
    }

    const cwd = this._canonicalWorkspaceDir()
    const registry = svc(this.ctx, 'workspaceRegistry')
    const presets = svc(this.ctx, 'agentPresets')
    const selection = svc(this.ctx, 'agentDefaultModel')?.currentSelection?.()
    const model = selection ? { provider: selection.provider, model: selection.model, ...(selection.reasoningEffort ? { reasoningEffort: selection.reasoningEffort } : {}) } : {}
    const api = await this._sdk()

    const isOwner = this.isOwnerUserId(userId)
    const preset = await this._resolveSessionPreset(presets, { isOwner })

    const makeSetup = (usePreset) => async (agentCtx) => {
      if (usePreset && presets?.mount) {
        try { await presets.mount(agentCtx, usePreset) } catch (err) {
          console.warn('[大肥鱼陪伴] presets.mount 跳过:', err?.message)
        }
      }
      if (selection && api.installModelSelection) {
        api.installModelSelection(agentCtx, { current: selection, assembled: undefined })
      }
    }

    let handle = null
    if (sessionId === baseSessionId && persistedCheck.exists) {
      const resumePreset = (isOwner && preset === 'chat-owner') ? preset : (persistedCheck.preset || preset)
      await registry?.unarchiveSession?.(sessionId).catch(() => {})
      try {
        handle = await agents.resume({ resumeSessionId: sessionId, agentOptions: model, setup: makeSetup(resumePreset) })
      } catch (err) {
        console.error('[大肥鱼陪伴] agents.resume 失败，尝试重建新会话:', err?.message || err)
        sessionId = `${baseSessionId}-${Date.now().toString(36)}`
      }
    }

    if (!handle) {
      console.log(`[大肥鱼陪伴] 自动拉起私聊会话 ${sessionId} (preset=${preset || 'default'})`)
      handle = await agents.create({
        sessionId,
        meta: { cwd, ...(preset ? { agentPreset: preset } : {}) },
        agentOptions: model,
        setup: makeSetup(preset),
      })
      await handle.agent.whenIdle?.()
    }

    await this._attachHomeWorkspace(sessionId)
    await this._renameSession(handle.agent.session, userId, nickname)

    this.handles.set(sessionId, handle)
    return { sessionId, agent: handle.agent }
  }

  async _renameSession(session, userId, nickname = '') {
    try {
      const titles = svc(this.ctx, 'sessionTitle')
      if (!titles?.rename || !session) return
      const ownerQq = String(this.store.getSettings().onebot?.owner_qq || '')
      const isOwner = ownerQq && String(userId) === ownerQq
      const wxName = isWeChatId(userId) ? (nickname || this.onebot?.wechat?.resolveChatName?.(userId) || '') : ''
      const title = isOwner
        ? `主人私聊（${userId}）`
        : isWeChatId(userId)
          ? (wxName ? `微信私聊 · ${wxName}` : `微信私聊（${userId}）`)
          : nickname
            ? `私聊 · ${nickname}（${userId}）`
            : `私聊（${userId}）`
      const cur = titles.get?.(session)
      if (cur?.source?.kind === 'user') return
      if (cur?.title === title) return
      titles.rename(session, title)
      await svc(this.ctx, 'sessions')?.flush?.(session)
    } catch (err) {
      console.error('[大肥鱼陪伴] 会话命名失败:', err?.message || err)
    }
  }

  _syncModel(agent) {
    const next = svc(this.ctx, 'agentDefaultModel')?.currentSelection?.()
    const cur = agent.model?.current?.()
    if (next && cur && typeof agent.model?.select === 'function') {
      if (cur.provider !== next.provider || cur.model !== next.model || cur.reasoningEffort !== next.reasoningEffort) {
        agent.model.select(next)
      }
    }
  }

  async _modelSupportsImageInput(exec) {
    try {
      const llm = svc(this.ctx, 'llm')
      const sel = exec?.agent?.model?.current?.() ?? svc(this.ctx, 'agentDefaultModel')?.currentSelection?.()
      if (llm?.prepareCall && sel?.provider && sel?.model) {
        const cap = await llm.prepareCall({ provider: sel.provider, model: sel.model })
        if (Array.isArray(cap?.inputModalities) && !cap.inputModalities.includes('image')) return false
      }
    } catch {}
    return true
  }

  /** 把贴吧帖子里的图片转成真正的图像附件；只返回 JSON 文本模型是看不到图内容的 */
  async _attachTiebaImages(result, { kind = 'thread', exec } = {}) {
    const posts = kind === 'sub_replies' ? result?.replies : result?.posts
    if (!Array.isArray(posts)) return result
    const picks = []
    const seen = new Set()
    const maxImages = 6
    for (const post of posts) {
      for (const url of post.images || []) {
        if (picks.length >= maxImages) break
        if (typeof url !== 'string' || !/^https?:\/\//i.test(url) || seen.has(url)) continue
        try {
          const host = new URL(url).hostname.toLowerCase()
          if (!(host === 'baidu.com' || host.endsWith('.baidu.com'))) continue
        } catch {
          continue
        }
        seen.add(url)
        picks.push({
          url,
          floor: post.floor || 0,
          post_id: post.post_id || post.sub_reply_id || '',
          author: post.author || '',
        })
      }
      if (picks.length >= maxImages) break
    }
    if (!picks.length) return result

    const attachments = svc(this.ctx, 'attachments')
    if (typeof attachments?.saveImages !== 'function') {
      return { ...result, _imageNote: '当前环境无法保存贴吧图片附件，只能提供图片链接。' }
    }
    if (!(await this._modelSupportsImageInput(exec))) {
      return { ...result, _imageNote: '当前模型不支持直接看图，贴吧图片只能提供链接。' }
    }

    const loaded = []
    let failed = 0
    for (const pick of picks) {
      try {
        const res = await safeFetch(pick.url, {
          allowedHostSuffixes: ['baidu.com'],
          headers: {
            'User-Agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
            Referer: 'https://tieba.baidu.com/',
          },
          timeoutMs: 12000,
        })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const bytes = await readResponseBufferLimited(res, 12 * 1024 * 1024)
        if (!bytes.length) throw new Error('图片为空')
        const mediaType = detectImageMediaType(bytes) ||
          String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
        if (!['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(mediaType)) {
          throw new Error(`不支持的图片格式 ${mediaType || 'unknown'}`)
        }
        const ext = mediaType === 'image/jpeg' ? 'jpg' : mediaType.split('/')[1]
        const refs = await attachments.saveImages([{
          data: bytes,
          mediaType,
          name: `tieba-${pick.post_id || 'img'}.${ext}`,
        }])
        if (!refs?.[0]?.attachmentId) throw new Error('图片附件保存失败')
        loaded.push({ ...pick, attachment: refs[0] })
        // 贴吧看过的图同步归档进统一图库并后台向量化（不同步手机相册）
        if (this.mediaLibrary?.ingestObservedImage) {
          this.mediaLibrary.ingestObservedImage({
            bytes,
            mediaType,
            contextText: [result?.title || '', pick.author ? `吧友 ${pick.author}` : '', pick.floor ? `第${pick.floor}楼` : ''].filter(Boolean).join(' · '),
            role: 'tieba',
            scopeId: 'global',
            source: 'tieba',
            autoCaption: true,
          }).catch(() => {})
        }
      } catch (err) {
        failed++
        this.logger?.warn?.('[大肥鱼陪伴] 加载贴吧图片失败:', err?.message || err)
      }
    }

    const out = { ...result }
    if (loaded.length) out._imageAttachments = loaded
    if (failed > 0) {
      out._imageNote = `${failed} 张贴吧图片未能加载${loaded.length ? '，其余配图已附在图片附件中' : '，请勿假装看过'}`
    }
    return out
  }

  _sleep(ms) {
    const wait = Math.max(0, Number(ms || 0))
    if (!wait) return Promise.resolve()
    return new Promise(resolve => setTimeout(resolve, wait))
  }

  async _savePhoneImageAttachment(base64, exec = null) {
    if (!base64) return { attachment: null, note: '未能截到虚拟屏画面' }
    const attachments = svc(this.ctx, 'attachments')
    if (typeof attachments?.saveImages !== 'function') {
      return { attachment: null, note: '当前环境无法保存手机截图附件，仅返回界面元素列表' }
    }
    if (!(await this._modelSupportsImageInput(exec))) {
      return { attachment: null, note: '当前主对话模型不支持直接看图，已仅返回界面元素；需要看图操作请用 dafeiyu_phone_task 交给后台视觉子 Agent' }
    }
    try {
      const bytes = Buffer.from(String(base64), 'base64')
      if (!bytes.length) return { attachment: null, note: '截图内容为空' }
      const mediaType = detectImageMediaType(bytes) || 'image/jpeg'
      const ext = mediaType === 'image/png' ? 'png' : 'jpg'
      const refs = await attachments.saveImages([{
        data: bytes,
        mediaType,
        name: `phone-bg-${this.now().toString(36)}.${ext}`,
      }])
      if (refs?.[0]?.attachmentId) return { attachment: refs[0], note: '' }
      return { attachment: null, note: '截图附件保存失败' }
    } catch (err) {
      this.logger?.warn?.('[大肥鱼陪伴] 保存后台虚拟屏截图附件失败:', err?.message || err)
      return { attachment: null, note: `截图附件保存失败：${err?.message || err}` }
    }
  }

  async _captureVDisplayAndAttach(session, { source = 'direct', caption = '【后台虚拟屏实时画面】', exec = null, quality = 75, maxElements = 40 } = {}) {
    const cap = await session.capture({ quality, includeUi: true, maxElements })
    const elements = Array.isArray(cap?.elements) ? cap.elements : []
    const width = Number(cap?.width || session.width || 720)
    const height = Number(cap?.height || session.height || 1600)
    const imageBase64 = String(cap?.imageBase64 || '')

    this.vdisplayManager?.recordFrame?.({
      source,
      displayId: session.displayId,
      width,
      height,
      imageBase64,
      elements,
    })

    const imgRes = await this._savePhoneImageAttachment(imageBase64, exec)
    const compactElements = elements.map(e => `[${e.index}] ${e.label} (${e.x},${e.y})${e.editable ? ' [可输入]' : ''}`)
    const out = {
      display_id: session.displayId,
      screen: { width, height },
      physical_screen_off: Boolean(session.physicalScreenOff),
      elements_count: elements.length,
      elements: compactElements,
    }
    if (imgRes.attachment) {
      out._phoneImageAttachment = imgRes.attachment
      out._phoneImageCaption = caption
    }
    if (imgRes.note) out.image_note = imgRes.note
    return out
  }

  async _executeDirectPhoneTool(args = {}, exec = null) {
    const settings = this.store.getSettings()
    const phoneCfg = settings.phone || {}
    if (phoneCfg.enabled !== true) {
      return { ok: false, reason: '手机操控功能未开启，请先在「小屋总览 → 手机操控」中打开开关' }
    }

    const act = String(args.action || '').trim().toLowerCase()
    if (!act) return { ok: false, reason: '缺少 action 参数' }

    // 未挂载后台虚拟屏调度器时，保持与旧版 PhoneController 完全兼容
    if (!this.vdisplayManager) {
      if (!this.phoneController) return { ok: false, reason: '手机操控模块未初始化' }
      return await this.phoneController.executeAction(args)
    }

    if (act === 'probe') {
      const probeRes = this.phoneController ? await this.phoneController.probe() : { ok: true }
      return { ...probeRes, vdisplay: this.vdisplayManager.getStatus() }
    }

    const reqDisplay = String(args.display || 'background').trim().toLowerCase()
    const qq = this.targetQqOf(exec?.agent)
    const lastQ = String(this.memoryEngine?.lastQueryByTarget?.get(qq) || '')
    const explicitMain = /(?:主屏|前台|亮屏|点亮屏幕|直接点主屏|唤醒屏幕)/i.test(lastQ)
    const screenOffGuard = phoneCfg.screen_off_mode !== false

    if (reqDisplay === 'main' || act === 'wake') {
      if (screenOffGuard && !explicitMain) {
        return {
          ok: false,
          blocked_by_screen_off_guard: true,
          reason: '当前处于息屏后台模式，且主人没有明确要求点亮主屏。请保持默认 display="background" 在息屏后台虚拟屏查看或操作，不要点亮物理主屏。',
        }
      }
      if (!this.phoneController) return { ok: false, reason: '物理主屏操控器未初始化' }
      return await this.phoneController.executeAction(args)
    }

    if (act === 'close') {
      if (this.vdisplayManager.activeLease && this.vdisplayManager.activeLease.ownerId !== 'dafeiyu-direct') {
        return {
          ok: true,
          action: 'close',
          closed: false,
          message: `后台虚拟屏当前正由 ${this.vdisplayManager.activeLease.kind} 任务使用中，未打断其运行`,
          vdisplay: this.vdisplayManager.getStatus(),
        }
      }
      const rel = await this.vdisplayManager.release('dafeiyu-direct', { forceClose: true })
      this.phoneController?._recordAction?.({ action: 'bg:close', ok: true, detail: rel.closed ? '已关闭后台虚拟屏' : '未开启' })
      return {
        ok: true,
        action: 'close',
        display: 'background',
        closed: rel.closed,
        message: rel.closed ? '已关闭后台虚拟屏并恢复息屏' : '后台虚拟屏当前未开启',
      }
    }

    // 零冲突探头：当后台视觉子 Agent 正在占用虚拟屏时，大肥鱼调 observe 可直接读取最新一帧画面与进度，绝不打断子 Agent
    if (act === 'observe' && !args.app && this.vdisplayManager.activeLease && this.vdisplayManager.activeLease.ownerId !== 'dafeiyu-direct') {
      const vf = this.vdisplayManager.getLatestFrame()
      const sf = this.phoneSubAgent?.getLatestFrame?.()
      const frame = (vf?.imageBase64 && (!sf?.at || (vf.at || 0) >= sf.at)) ? vf : (sf?.imageBase64 ? sf : vf)
      const subStatus = this.phoneSubAgent?.getTaskStatus?.() || null
      const subTask = subStatus?.active_task || subStatus?.task || null
      const holder = this.vdisplayManager.getStatus().holder
      const activeTaskInfo = subTask ? {
        id: subTask.id,
        status: subTask.status,
        goal: subTask.goal,
        step: subTask.step,
        max_steps: subTask.max_steps,
      } : null

      if (frame?.imageBase64) {
        const imgRes = await this._savePhoneImageAttachment(frame.imageBase64, exec)
        const elements = Array.isArray(frame.elements) ? frame.elements : []
        const compactElements = elements.map(e => `[${e.index}] ${e.label} (${e.x},${e.y})${e.editable ? ' [可输入]' : ''}`)
        const out = {
          ok: true,
          action: 'observe',
          mode: 'peek_active_subagent',
          display: 'background',
          display_id: Number(frame.displayId || this.vdisplayManager.getStatus().display_id || 0),
          frame_age_ms: Math.max(0, this.now() - Number(frame.at || this.now())),
          active_holder: holder,
          elements_count: elements.length,
          elements: compactElements,
        }
        if (activeTaskInfo) out.active_task = activeTaskInfo
        if (imgRes.attachment) {
          out._phoneImageAttachment = imgRes.attachment
          out._phoneImageCaption = `【后台虚拟屏探头画面 · 子Agent执行中${activeTaskInfo ? ` (第${activeTaskInfo.step}/${activeTaskInfo.max_steps}步)` : ''}】`
        }
        if (imgRes.note) out.image_note = imgRes.note
        return out
      }
      const pendingOut = {
        ok: true,
        action: 'observe',
        mode: 'peek_active_subagent',
        display: 'background',
        pending_frame: true,
        active_holder: holder,
        message: '后台视觉子 Agent 刚启动，第一帧画面还在渲染中，稍等 2 秒再看或查 dafeiyu_phone_task(action="status")',
      }
      if (activeTaskInfo) pendingOut.active_task = activeTaskInfo
      return pendingOut
    }

    if (act !== 'observe' && this.phoneController?._checkRateLimit) {
      const rate = this.phoneController._checkRateLimit()
      if (!rate.ok) return rate
    }

    const idleMs = this.vdisplayManager.directIdleCloseMs || 60000
    const lease = await this.vdisplayManager.acquire({
      ownerId: 'dafeiyu-direct',
      kind: 'direct',
      priority: VDISPLAY_PRIORITY.direct,
      idleCloseMs: idleMs,
    })
    if (!lease.ok) {
      return {
        ok: false,
        busy: true,
        reason: lease.reason,
        holder: lease.holder,
        hint: '后台视觉子 Agent 正在执行更高优先级的主人任务；你可以调 dafeiyu_phone(action="observe") 零冲突探头查看当前画面，或用 dafeiyu_phone_task(action="status") 查进度。',
      }
    }

    const session = lease.session
    const postLaunchWaitMs = this._phonePostLaunchWaitMs ?? 1500
    const postActionWaitMs = this._phonePostActionWaitMs ?? 900
    const gateEnabled = this.store?.getSettings?.()?.phone?.action_gate_enabled !== false
    const checkBgGate = async (actionName, params, level = 2, desc = '') => {
      if (!gateEnabled || !this.phoneController?.actionGate) return { allow: true }
      const gate = await this.phoneController.actionGate.evaluate({
        domain: 'phone',
        action: `bg_${actionName}`,
        scope: { source: 'vdisplay_direct', ...params },
        parameters: params,
        level,
        description: desc || `后台虚拟屏 ${actionName}`,
      })
      if (!gate.allow) {
        this.phoneController._recordAction?.({ action: `bg:${actionName}`, ok: false, detail: gate.reason })
      }
      return gate
    }

    try {
      if (act === 'open_app') {
        const rawApp = String(args.app || '').trim()
        if (!rawApp) return { ok: false, reason: 'open_app 需要提供应用名称或包名 (app)' }
        const pkg = typeof session.resolvePackageName === 'function'
          ? await session.resolvePackageName(rawApp)
          : rawApp
        if (this.phoneController?._checkSafety) {
          const safe = this.phoneController._checkSafety({ pkg })
          if (!safe.ok) {
            this.phoneController._recordAction?.({ action: 'bg:open_app', ok: false, detail: safe.reason })
            return safe
          }
        }
        const gate = await checkBgGate('open_app', { app: rawApp, package: pkg }, 1, `后台虚拟屏打开应用 ${rawApp} (${pkg})`)
        if (!gate.allow) return { ok: false, reason: gate.reason || '动作闸门拦截', gate }
        const launched = await session.launchApp(rawApp)
        await this._sleep(postLaunchWaitMs)
        const cap = await this._captureVDisplayAndAttach(session, {
          source: 'direct',
          caption: `【后台虚拟屏画面 · 已打开 ${rawApp}】`,
          exec,
        })
        this.phoneController?._recordAction?.({ action: 'bg:open_app', ok: true, detail: `${rawApp} (${launched.package || pkg})` })
        return {
          ok: true,
          action: 'open_app',
          display: 'background',
          app: rawApp,
          package: launched.package || pkg,
          ...cap,
        }
      }

      if (act === 'observe') {
        let openedPkg = ''
        if (args.app) {
          const rawApp = String(args.app).trim()
          const pkg = typeof session.resolvePackageName === 'function'
            ? await session.resolvePackageName(rawApp)
            : rawApp
          if (this.phoneController?._checkSafety) {
            const safe = this.phoneController._checkSafety({ pkg })
            if (!safe.ok) {
              this.phoneController._recordAction?.({ action: 'bg:observe', ok: false, detail: safe.reason })
              return safe
            }
          }
          const launched = await session.launchApp(rawApp)
          openedPkg = launched.package || pkg
          await this._sleep(postLaunchWaitMs)
        }
        const cap = await this._captureVDisplayAndAttach(session, {
          source: 'direct',
          caption: args.app ? `【后台虚拟屏画面 · ${args.app}】` : '【后台虚拟屏实时画面】',
          exec,
        })
        this.phoneController?._recordAction?.({ action: 'bg:observe', ok: true, detail: `display=${session.displayId} · ${cap.elements_count} 个元素` })
        const out = {
          ok: true,
          action: 'observe',
          display: 'background',
          ...cap,
        }
        if (openedPkg) out.package = openedPkg
        return out
      }

      if (act === 'tap') {
        const lastEls = Array.isArray(this.vdisplayManager.lastElements) ? this.vdisplayManager.lastElements : []
        let tx = Number(args.x)
        let ty = Number(args.y)
        let targetLabel = ''
        if (args.element_index != null && lastEls.length) {
          const found = lastEls.find(e => e.index === Number(args.element_index))
          if (found) { tx = found.x; ty = found.y; targetLabel = found.label }
        } else if (args.text && lastEls.length) {
          const needle = String(args.text).trim().toLowerCase()
          const found = lastEls.find(e => String(e.label || '').toLowerCase().includes(needle))
          if (found) { tx = found.x; ty = found.y; targetLabel = found.label }
        }
        if (!Number.isFinite(tx) || !Number.isFinite(ty)) {
          return { ok: false, reason: 'tap 需要提供有效坐标 (x, y)，或先 observe 后提供 element_index / text' }
        }
        // 纯坐标点击时反查附近 UI 元素文案，防止绕过高危按钮拦截
        if (!targetLabel && lastEls.length) {
          const bestEl = findElementAtPoint(lastEls, tx, ty, 90)
          if (bestEl?.label) targetLabel = bestEl.label
        }
        const effLabel = targetLabel || String(args.text || '')
        const checkoutGuard = this.phoneSubAgent?.checkoutGuard
        let checkoutApproved = false
        if (gateEnabled && effLabel && checkoutGuard?.isHighRisk?.(effLabel)) {
          const requesterQq = this.targetQqOf(exec?.agent) || String(this.store?.getSettings?.()?.onebot?.owner_qq || '')
          const approved = checkoutGuard.consumeApproval({ label: effLabel, requesterQq })
          if (!approved.approved) {
            const ch = checkoutGuard.createChallenge({ taskId: 'vdisplay-direct', action: 'tap', label: effLabel, requesterQq })
            const msg = `触发高危支付/敏感操作确认闸门：即将点击「${effLabel}」，已暂停执行。如需继续请私聊发送「确认操作 ${ch.code}」（5分钟内有效），或发送「取消操作 ${ch.code}」中止。`
            this.phoneController?._recordAction?.({ action: 'bg:tap', ok: false, detail: msg })
            return { ok: false, reason: msg, challenge_code: ch.code }
          }
          checkoutApproved = true
        }
        if (!checkoutApproved && this.phoneController?._checkSafety) {
          const safe = this.phoneController._checkSafety({ label: effLabel })
          if (!safe.ok) {
            this.phoneController._recordAction?.({ action: 'bg:tap', ok: false, detail: safe.reason })
            return safe
          }
        }
        const tapGate = await checkBgGate('tap', { label: effLabel, x: Math.round(tx), y: Math.round(ty) }, checkoutApproved ? 2 : (effLabel && checkoutGuard?.isHighRisk?.(effLabel) ? 1 : 2), effLabel ? `后台虚拟屏点击「${effLabel}」` : `后台虚拟屏点击(${Math.round(tx)},${Math.round(ty)})`)
        if (!tapGate.allow) return { ok: false, reason: tapGate.reason || '动作闸门拦截', gate: tapGate }
        await session.tap(tx, ty)
        this.phoneController?._recordAction?.({ action: 'bg:tap', ok: true, detail: targetLabel ? `${targetLabel} (${tx},${ty})` : `(${tx},${ty})` })
        let extraCap = {}
        if (args.observe_after === true) {
          await this._sleep(postActionWaitMs)
          extraCap = await this._captureVDisplayAndAttach(session, {
            source: 'direct',
            caption: `【后台虚拟屏画面 · 点击 ${targetLabel || `(${tx},${ty})`} 后】`,
            exec,
          })
        }
        const out = { ok: true, action: 'tap', display: 'background', x: Math.round(tx), y: Math.round(ty), ...extraCap }
        if (targetLabel) out.label = targetLabel
        return out
      }

      if (act === 'swipe') {
        const w = Number(session.width || 720)
        const h = Number(session.height || 1600)
        let sx1 = Number(args.x), sy1 = Number(args.y), sx2 = Number(args.x2), sy2 = Number(args.y2)
        if (![sx1, sy1, sx2, sy2].every(Number.isFinite)) {
          const dir = String(args.direction || 'up').toLowerCase()
          if (dir === 'up') { sx1 = Math.round(w * 0.5); sy1 = Math.round(h * 0.72); sx2 = Math.round(w * 0.5); sy2 = Math.round(h * 0.28) }
          else if (dir === 'down') { sx1 = Math.round(w * 0.5); sy1 = Math.round(h * 0.28); sx2 = Math.round(w * 0.5); sy2 = Math.round(h * 0.72) }
          else if (dir === 'left') { sx1 = Math.round(w * 0.8); sy1 = Math.round(h * 0.5); sx2 = Math.round(w * 0.2); sy2 = Math.round(h * 0.5) }
          else { sx1 = Math.round(w * 0.2); sy1 = Math.round(h * 0.5); sx2 = Math.round(w * 0.8); sy2 = Math.round(h * 0.5) }
        }
        const dur = Math.max(80, Math.min(2000, Number(args.duration_ms || 300)))
        await session.swipe(sx1, sy1, sx2, sy2, dur)
        this.phoneController?._recordAction?.({ action: 'bg:swipe', ok: true, detail: `(${sx1},${sy1})->(${sx2},${sy2})` })
        let extraCap = {}
        if (args.observe_after === true) {
          await this._sleep(postActionWaitMs)
          extraCap = await this._captureVDisplayAndAttach(session, {
            source: 'direct',
            caption: '【后台虚拟屏画面 · 滑动后】',
            exec,
          })
        }
        return { ok: true, action: 'swipe', display: 'background', from: [sx1, sy1], to: [sx2, sy2], ...extraCap }
      }

      if (act === 'input_text') {
        const text = String(args.text || '')
        if (!text) return { ok: false, reason: 'input_text 需要提供非空 text' }
        if (this.phoneController?._checkSafety) {
          const safe = this.phoneController._checkSafety({ label: text })
          if (!safe.ok) return safe
        }
        const inGate = await checkBgGate('input_text', { text: text.slice(0, 60) }, 1, `后台虚拟屏输入文字 (${text.length}字)`)
        if (!inGate.allow) return { ok: false, reason: inGate.reason || '动作闸门拦截', gate: inGate }
        await session.inputText(text)
        this.phoneController?._recordAction?.({ action: 'bg:input_text', ok: true, detail: `输入 ${text.length} 字` })
        let extraCap = {}
        if (args.observe_after === true) {
          await this._sleep(postActionWaitMs)
          extraCap = await this._captureVDisplayAndAttach(session, {
            source: 'direct',
            caption: '【后台虚拟屏画面 · 输入文字后】',
            exec,
          })
        }
        return { ok: true, action: 'input_text', display: 'background', length: text.length, ...extraCap }
      }

      if (act === 'key') {
        const keyName = String(args.key || '').trim()
        if (!keyName) return { ok: false, reason: 'key 操作需要提供 key 参数' }
        await session.key(keyName)
        this.phoneController?._recordAction?.({ action: 'bg:key', ok: true, detail: keyName })
        let extraCap = {}
        if (args.observe_after === true) {
          await this._sleep(postActionWaitMs)
          extraCap = await this._captureVDisplayAndAttach(session, {
            source: 'direct',
            caption: `【后台虚拟屏画面 · 按键 ${keyName} 后】`,
            exec,
          })
        }
        return { ok: true, action: 'key', display: 'background', key: keyName, ...extraCap }
      }

      return { ok: false, reason: `不支持的后台虚拟屏操作：${act}` }
    } finally {
      this.vdisplayManager.touch('dafeiyu-direct', idleMs)
    }
  }

  consumeLastMediaArchiveText(sessionId) {
    const val = this.lastMediaArchiveText.get(String(sessionId || '')) || ''
    this.lastMediaArchiveText.delete(String(sessionId || ''))
    return val
  }

  async _buildImageBlocks(images, agent, { resolvedOut = null } = {}) {
    if (!images?.length) return []
    const attachments = svc(this.ctx, 'attachments')
    const blocks = []
    let loaded = 0
    let failed = 0

    for (const img of images.slice(0, 6)) {
      try {
        const resolved = typeof this.resolveImage === 'function' ? await this.resolveImage(img) : null
        if (!resolved?.bytes || !resolved?.mediaType || typeof attachments?.saveImages !== 'function') {
          failed++
          continue
        }
        const imgSafety = inspectImageBufferSafety(resolved.bytes)
        if (!imgSafety.ok) {
          this.logger.warn?.(`[大肥鱼陪伴] 拦截异常图片(${imgSafety.reason})，避免内存或解码风险`)
          failed++
          continue
        }
        // 自动按发送时间（北京时间 YYYYMMDD_HHMMSS_<sha8>.<ext>）留存未压缩原图，便于按聊天时间戳定位
        const recvTs = this.now()
        const fullSha = createHash('sha256').update(resolved.bytes).digest('hex')
        let savedOrigPath = ''
        let existingAsset = null
        if (this.store?.dataDir) {
          try {
            const origDir = join(this.store.dataDir, 'inbound-originals')
            const ext = resolved.mediaType === 'image/gif' ? 'gif'
              : resolved.mediaType === 'image/png' ? 'png'
                : resolved.mediaType === 'image/webp' ? 'webp' : 'jpg'
            // 若该图片已在统一图库落盘，优先复用其路径避免重复落盘；否则按发送时间命名
            existingAsset = this.mediaLibrary?.get?.(fullSha) || null
            if (existingAsset?.file_path && existsSync(existingAsset.file_path)) {
              savedOrigPath = existingAsset.file_path
            } else {
              const fname = formatTimestampImageFileName({ timestampMs: recvTs, sha256: fullSha, ext })
              savedOrigPath = join(origDir, fname)
              if (!existsSync(savedOrigPath)) {
                await mkdir(origDir, { recursive: true })
                await writeFile(savedOrigPath, resolved.bytes)
              }
            }
          } catch {}
        }
        const mediaId = existingAsset?.id || canonicalMediaIdFromSha(fullSha)
        if (Array.isArray(resolvedOut)) {
          resolvedOut.push({
            bytes: resolved.bytes,
            mediaType: resolved.mediaType,
            name: resolved.name || 'qq-image',
            filePath: savedOrigPath,
            sha256: fullSha,
            mediaId,
            recvTs,
            existingAsset,
          })
        }
        const sid = sidOf(agent)
        if (sid) {
          this.lastInboundImage.delete(sid)
          this.lastInboundImage.set(sid, { bytes: resolved.bytes, mediaType: resolved.mediaType, name: resolved.name || 'qq-image', filePath: savedOrigPath, mediaId, sha256: fullSha })
          if (this.lastInboundImage.size > 16) {
            const oldestKey = this.lastInboundImage.keys().next().value
            if (oldestKey !== undefined) this.lastInboundImage.delete(oldestKey)
          }
        }
        let attachBytes = resolved.bytes
        let attachMime = resolved.mediaType
        let gifHint = ''
        if (attachMime === 'image/gif' && this.store?.getSettings?.()?.perception?.gif_storyboard_enabled !== false) {
          const gif = await extractGifStoryboard(resolved.bytes).catch(() => null)
          if (gif?.isAnimated && gif?.bytes?.length) {
            attachBytes = gif.bytes
            attachMime = gif.mediaType || 'image/jpeg'
            gifHint = `【系统提示】这张 GIF 动图已为你抽出 4 帧（${gif.frameCount} 帧中按时间从左到右、从上到下排列成 2×2 四格故事板），请按时序看懂整段动作/剧情变化。`
          }
        }
        const refs = await attachments.saveImages([{
          data: attachBytes,
          mediaType: attachMime,
          name: resolved.name || 'qq-image',
        }])
        if (refs?.[0]?.attachmentId) {
          blocks.push({
            type: 'text',
            text: formatMediaLine({
              action: '对方发',
              id: mediaId,
              at: recvTs,
              tags: existingAsset ? [...(existingAsset.roles || ['inbound']), ...(existingAsset.tags || [])] : ['inbound'],
              label: existingAsset?.label || '',
              caption: existingAsset?.caption || '',
              filePath: savedOrigPath,
              includePath: Boolean(savedOrigPath),
            }),
          })
          blocks.push({ type: 'image', attachment: refs[0] })
          if (gifHint) blocks.push({ type: 'text', text: gifHint })
          loaded++
        } else {
          failed++
        }
      } catch (err) {
        console.warn('[大肥鱼陪伴] 加载 QQ 图片失败:', err?.message || err)
        failed++
      }
    }

    // 核对当前所选模型是否支持图像模态，避免纯文本模型假装看见图片
    if (loaded > 0) {
      let supportsImage = true
      try {
        const llm = svc(this.ctx, 'llm')
        const sel = agent?.model?.current?.() ?? svc(this.ctx, 'agentDefaultModel')?.currentSelection?.()
        if (llm?.prepareCall && sel?.provider && sel?.model) {
          const cap = await llm.prepareCall({ provider: sel.provider, model: sel.model })
          if (Array.isArray(cap?.inputModalities) && !cap.inputModalities.includes('image')) {
            supportsImage = false
          }
        }
      } catch {}
      if (!supportsImage) {
        blocks.push({ type: 'text', text: `【系统提示】对方发来了 ${loaded} 张图片（已保存为附件），但你当前运行的模型不支持直接看图。请如实、自然地告诉主人你现在看不到图片内容，不要猜测图片里是什么。` })
      }
    }
    if (failed > 0) {
      blocks.push({ type: 'text', text: `【系统提示】对方另有 ${failed} 张图片未能成功拉取，请勿假装已经看到。` })
    }
    console.log(`[大肥鱼陪伴] 图片处理完成: loaded=${loaded} failed=${failed}`)
    return blocks
  }

  async _appendVisualMemoryBlocks({ query = '', scopeId = 'global', sessionId = '', blocks = [] } = {}) {
    if (!this.visualMemory?.recallForQuery || !query) return []
    const existingImages = blocks.filter(b => b?.type === 'image').length
    if (existingImages >= 1) return []
    const attachments = svc(this.ctx, 'attachments')
    if (typeof attachments?.saveImages !== 'function') return []
    const hits = this.visualMemory.recallForQuery({ query, scopeId, sessionId, limit: 1, recordUse: false })
    if (!hits.length) return []
    const qClean = String(query || '').trim()
    const hasAppearanceCue = /(?:长啥样|长什么样|样子|外貌|照片|自拍|立绘|头像|比心|画你|画个|穿搭|女仆|裙子|蓝发|呆毛|头发|耳朵|尾巴|看看你|你长|你穿|写真|形象|人设图|那张图|之前.*图)/i.test(qClean)
    const attached = []
    for (const hit of hits) {
      const isSelfAppearance = hit.category === 'self_appearance' || (Array.isArray(hit.roles) && hit.roles.includes('self_appearance'))
      if (isSelfAppearance && !hasAppearanceCue) continue
      try {
        const bytes = await readFile(hit.file_path)
        if (!bytes?.length) continue
        const refs = await attachments.saveImages([{
          data: bytes,
          mediaType: hit.media_type || 'image/jpeg',
          name: `visual-memory-${hit.id}`,
        }])
        if (refs?.[0]?.attachmentId) {
          this.visualMemory?.mediaLibrary?.markUsed?.(hit.id)
          blocks.push({
            type: 'text',
            text: `【系统视觉回忆 · 非对方发送】对方本轮并未发这张图，下面仅是系统从你自己的视觉记忆库调出的「${hit.label}」${hit.caption ? `（${hit.caption}）` : ''}供回忆参考；严禁误认为对方发了这张图，也不要复述本提示。`,
          })
          blocks.push({ type: 'image', attachment: refs[0] })
          attached.push(hit)
        }
      } catch (err) {
        this.logger.warn?.('[大肥鱼陪伴] 视觉记忆附挂原图跳过:', err?.message || err)
      }
    }
    return attached
  }

  async _appendLastSentStickerBlock({ targetKey = '', query = '', blocks = [] } = {}) {
    if (!targetKey || !query) return false
    const rec = this.lastAutoMedia.get(targetKey)
    if (!rec || !Array.isArray(rec.items) || !rec.items.length) return false
    if (this.now() - Number(rec.at || 0) > 15 * 60000) return false
    const lastSticker = [...rec.items].reverse().find(it => it.kind === 'sticker' && it.file_path && existsSync(it.file_path))
    if (!lastSticker) return false
    const qClean = String(query || '').trim()
    const asksAboutSticker = /(?:表情|表情包|发了啥|发的啥|什么图|啥图|那张图|这张图|刚发|上一条|画的啥|写的啥|配字|图里|上面写|笑死|好可爱|发这个|发的什么|发的是啥)/i.test(qClean)
    if (!asksAboutSticker) return false
    const existingImages = blocks.filter(b => b?.type === 'image').length
    if (existingImages >= 2) return false
    if (existingImages >= 1 && !/(?:表情包|你发的表情|你刚发|你上一条发)/i.test(qClean)) return false
    const attachments = svc(this.ctx, 'attachments')
    if (typeof attachments?.saveImages !== 'function') return false
    try {
      const bytes = await readFile(lastSticker.file_path)
      if (!bytes?.length) return false
      const mediaType = detectImageMediaType(bytes) || 'image/png'
      const refs = await attachments.saveImages([{
        data: bytes,
        mediaType,
        name: `last-sent-sticker-${lastSticker.name || 'sticker'}`,
      }])
      if (refs?.[0]?.attachmentId) {
        blocks.push({
          type: 'text',
          text: `【系统回看 · 你自己发出的表情包，非对方发送】以下不是对方发来的图，而是你上一条自己发给对方的表情包「${lastSticker.name}」原图；严禁误认为对方发了这张图，也不要复述本提示。`,
        })
        blocks.push({ type: 'image', attachment: refs[0] })
        return true
      }
    } catch (err) {
      this.logger.warn?.('[大肥鱼陪伴] 附挂上一轮表情包原图跳过:', err?.message || err)
    }
    return false
  }

  async _renameCustomSession(session, title) {
    try {
      const titles = svc(this.ctx, 'sessionTitle')
      if (!titles?.rename || !session) return
      const cur = titles.get?.(session)
      if (cur?.source?.kind === 'user' || cur?.title === title) return
      titles.rename(session, title)
      await svc(this.ctx, 'sessions')?.flush?.(session)
    } catch {}
  }

  _formatGroupSessionTitle(groupId) {
    if (isWeChatId(groupId)) {
      const wxTitle = this.onebot?.wechat?.resolveChatName?.(groupId) || ''
      return wxTitle ? `微信群 · ${wxTitle}` : `微信群（${groupId}）`
    }
    const gsName = String(this.store?.getGroupState?.(groupId)?.group_name || '').trim()
    return gsName ? `QQ群 · ${gsName}（${groupId}）` : `群聊（${groupId}）`
  }

  async ensureGroupSession(groupId) {
    const baseSessionId = this._groupSid(groupId)
    const agents = svc(this.ctx, 'agents')
    if (!agents?.create || !agents?.resume) throw new Error('DSH AgentRegistry 服务尚未就绪')

    const persistedCheck = await this._hasPersistedSession(baseSessionId)
    let sessionId = baseSessionId
    let live = agents.get?.(sessionId)

    if (live && !persistedCheck.exists) {
      const oldHandle = this.handles.get(sessionId)
      this.handles.delete(sessionId)
      try { await oldHandle?.dispose?.() } catch {}
      live = agents.get?.(sessionId)
      if (live) {
        sessionId = `${baseSessionId}-${Date.now().toString(36)}`
        live = null
      }
    }

    if (live && live.status !== 'disposed') {
      this._syncModel(live)
      await this._attachHomeWorkspace(sessionId)
      await this._renameCustomSession(live.session, this._formatGroupSessionTitle(groupId))
      return { sessionId, agent: live }
    }

    const cwd = this._canonicalWorkspaceDir()
    const registry = svc(this.ctx, 'workspaceRegistry')
    const presets = svc(this.ctx, 'agentPresets')
    const selection = svc(this.ctx, 'agentDefaultModel')?.currentSelection?.()
    const model = selection ? { provider: selection.provider, model: selection.model, ...(selection.reasoningEffort ? { reasoningEffort: selection.reasoningEffort } : {}) } : {}
    const api = await this._sdk()
    const preferredPreset = this.store.getSettings().chat?.agent_preset_id || 'chat'
    let preset
    if (presets?.resolve) {
      try { preset = (await presets.resolve(preferredPreset))?.id } catch {
        try { preset = (await presets.resolve(undefined))?.id } catch {}
      }
    }
    const makeSetup = (usePreset) => async (agentCtx) => {
      if (usePreset && presets?.mount) {
        try { await presets.mount(agentCtx, usePreset) } catch {}
      }
      if (selection && api.installModelSelection) {
        api.installModelSelection(agentCtx, { current: selection, assembled: undefined })
      }
    }

    let handle = null
    if (sessionId === baseSessionId && persistedCheck.exists) {
      await registry?.unarchiveSession?.(sessionId).catch(() => {})
      try {
        handle = await agents.resume({ resumeSessionId: sessionId, agentOptions: model, setup: makeSetup(persistedCheck.preset || preset) })
      } catch {
        sessionId = `${baseSessionId}-${Date.now().toString(36)}`
      }
    }
    if (!handle) {
      handle = await agents.create({
        sessionId,
        meta: { cwd, ...(preset ? { agentPreset: preset } : {}) },
        agentOptions: model,
        setup: makeSetup(preset),
      })
      await handle.agent.whenIdle?.()
    }
    await this._attachHomeWorkspace(sessionId)
    await this._renameCustomSession(handle.agent.session, this._formatGroupSessionTitle(groupId))
    this.handles.set(sessionId, handle)
    return { sessionId, agent: handle.agent }
  }

  async runGroupTurn({ groupId, userId = '', messageId = '', nickname = '', knownNames = [], text = '', images = [], mentionedSelf = false, directlyAddressed = false, judgeMeta = null, recentContext = '', isProactiveWarm = false, onPreToolText = null }) {
    if (groupId && messageId) this.lastGroupMessageId.set(String(groupId), String(messageId))
    const { sessionId, agent } = await this.ensureGroupSession(groupId)
    const api = await this._sdk()
    const cal = getCalendarInfo(this.now())
    const isDirect = Boolean(mentionedSelf || directlyAddressed)
    const ctxHeader = isProactiveWarm
      ? '[群内较早的历史消息（并非刚刚发的）]'
      : (isDirect ? '[近期群内上下文]' : '[近期群内上下文（先看清谁在问谁、谁在答谁）]')
    const ctxPrefix = recentContext ? `${ctxHeader}\n${recentContext}\n` : ''
    let bodyText = ''
    if (isProactiveWarm) {
      bodyText = `${ctxPrefix}【群聊冷场主动暖群 · ${cal.time}】${text}`
    } else {
      if (userId) this.groupRegulars.observe(groupId, userId, nickname || userId, this.now())
      const aliasText = knownNames.length > 1 ? `（曾用群名片：${knownNames.slice(0, 4).join('/')}）` : ''
      const alignEnabled = this.store?.getSettings?.()?.chat?.people_align_enabled !== false
      const alignedName = alignEnabled && this.peopleAligner && userId ? this.peopleAligner.displayName('qq', String(userId)) : ''
      const alignedText = alignedName ? `（他在其他平台叫：${alignedName}）` : ''
      const bystanderNote = !isDirect && judgeMeta
        ? ` [未@你·旁听${judgeMeta.contextNote ? `·${judgeMeta.contextNote}` : (judgeMeta.reason ? `·${judgeMeta.reason}` : '')}]`
        : ''
      const hint = isDirect
        ? ''
        : '\n（没@你，楼上俩人一问一答呢；真有梗可插再顺嘴接一句，没必要搭茬就直接回 [SILENCE]）'
      const header = `${ctxPrefix}[${cal.time} 群聊发言者:${nickname || userId} QQ:${userId}${aliasText}${alignedText}${mentionedSelf ? ' [提及你]' : bystanderNote}] `
      bodyText = header + (text || '（发了图片）') + hint
    }
    const blocks = [{ type: 'text', text: bodyText }]
    const resolvedImages = []
    if (images.length) {
      const imgBlocks = await this._buildImageBlocks(images, agent, { resolvedOut: resolvedImages })
      blocks.push(...imgBlocks)
    }
    if (!isProactiveWarm && text) {
      await this._appendLastSentStickerBlock({ targetKey: `group:${groupId}`, query: text, blocks }).catch(() => {})
    }
    const source = { kind: isProactiveWarm ? 'plugin:dafeiyu-group-warm' : 'plugin:dafeiyu-qq-group', group_id: String(groupId), user_id: String(userId || ''), request_id: randomUUID() }
    const userMsg = typeof api.createUserMessage === 'function'
      ? api.createUserMessage({ content: blocks, source })
      : { id: randomUUID(), role: 'user', content: blocks, source }

    return await this._enqueueSessionTurn(sessionId, async () => {
      this.currentTurnHasImages.set(sessionId, resolvedImages.length > 0)
      try {
      const mediaInspect = resolvedImages.length && this.mediaSense
        ? await this.mediaSense.inspectImages(resolvedImages, { text: text || '', maxImages: 2 })
        : { brief: '', recallQueryText: text || '', memoryArchiveText: text || '', captions: [] }
      const effectiveQuery = mediaInspect.recallQueryText || text || ''
      if (mediaInspect.items?.[0]?.id) this.lastMediaId.set(sessionId, mediaInspect.items[0].id)
      const labeledBrief = (mediaInspect.items || []).filter(x => x?.userLabel).map(x => `[${x.id}] 你已认领记住：${x.userLabel}`).join('\n')
        this.lastMediaBrief.set(sessionId, labeledBrief)
      if (resolvedImages.length) {
        const archiveMediaLines = resolvedImages.map((ri, idx) => {
          const mi = mediaInspect.items?.[idx] || null
          const lbl = mi?.userLabel || ri.existingAsset?.label || ''
          const cap = mi?.caption || ri.existingAsset?.caption || ''
          return formatMediaLine({
            action: '对方发',
            id: ri.mediaId || '',
            at: ri.recvTs || this.now(),
            tags: ri.existingAsset ? [...(ri.existingAsset.roles || ['inbound']), ...(ri.existingAsset.tags || [])] : ['inbound'],
            label: lbl,
            caption: cap,
            unverified: !lbl && Boolean(cap),
            includePath: false,
          })
        })
        const baseGrpText = String(text || '').trim()
        this.lastMediaArchiveText.set(sessionId, [baseGrpText, ...archiveMediaLines].filter(Boolean).join('\n'))
      } else {
        this.lastMediaArchiveText.delete(sessionId)
      }
      // 群聊收到的所有图片自动归档进统一图库并后台建向量索引（识别为表情包/梗图时零额外 VLM 顺手标 #meme 入梗图库，绝不自动乱发）
      if (resolvedImages.length && this.mediaLibrary?.ingestObservedImage) {
        for (let idx = 0; idx < resolvedImages.length; idx++) {
          const ri = resolvedImages[idx]
          const mi = mediaInspect.items?.[idx] || null
          const cap = String(mi?.caption || '').trim()
          const isMemeCap = /^(?:表情包|梗图)[：:]/.test(cap)
          this.mediaLibrary.ingestObservedImage({
            bytes: ri.bytes,
            filePath: ri.filePath || '',
            mediaType: ri.mediaType,
            label: mi?.userLabel || '',
            caption: cap,
            contextText: `${nickname || userId || '群友'}: ${text || ''}`.trim(),
            roles: isMemeCap ? ['inbound', 'meme'] : ['inbound'],
            scopeId: `group:${groupId}`,
            source: 'qq_group',
            autoCaption: !cap,
          }).catch(() => {})
          if (isMemeCap && this.memeEngine?.collectMemeFromBytes) {
            const cleanBody = cap.replace(/^(?:表情包|梗图)[：:]\s*/, '').trim()
            const vibe = /(?:阴阳|讽刺|嘲讽)/.test(cleanBody) ? '嘲讽'
              : /(?:无语|汗|麻了)/.test(cleanBody) ? '无语'
                : /(?:笑|乐|搞笑)/.test(cleanBody) ? '乐子' : '抽象'
            this.memeEngine.collectMemeFromBytes({
              bytes: ri.bytes,
              mediaType: ri.mediaType,
              name: (mi?.userLabel || cleanBody).slice(0, 18) || '偷来的梗图',
              vibe,
              caption: cleanBody,
              use_when: cleanBody,
              source_type: 'qq_group_auto_meme',
              source_ref: `group:${groupId}`,
              autoDescribe: false,
            }).catch(() => {})
          }
        }
      }
      const sGrp = this.store?.getSettings?.() || {}
      const ownerQq = String(sGrp.onebot?.owner_qq || '').trim()
      const isOwner = Boolean(ownerQq && String(userId) === ownerQq)
      const emotionEnabled = sGrp.chat?.emotion_engine_enabled !== false
      if (emotionEnabled && !isProactiveWarm && this.emotionState && effectiveQuery) {
        this.emotionState.observeEvent({
          text: effectiveQuery,
          isOwner,
          scope: `group:${groupId}`,
          at: this.now(),
        })
      }
      let sharedQueryVec = null
      let linkedMediaIds = []
      const grpChan = isWeChatId(groupId) || isWeChatId(userId) ? 'wechat' : 'qq'
      if (this.memoryAdapter) {
        try {
          const rec = await this.memoryAdapter.beforeReply({
            personaId: 'default',
            channel: grpChan,
            sessionId,
            userId: userId || '',
            mergedUserText: effectiveQuery,
            extraSessionIds: /(?:贴吧|吧友|大肥鱼吧|图拉丁吧|发帖|回帖|巡楼|水帖)/.test(String(effectiveQuery || '')) ? ['tieba:public'] : [],
            groupUserIsolation: true,
            includePinned: isOwner,
            mediaScopeId: `group:${groupId}`,
            emotionScoreBonus: emotionEnabled && this.emotionState ? (item => this.emotionState.scoreMemoryBonus(item, this.now())) : null,
          })
          this.lastMemPromptBlock.set(sessionId, rec?.promptBlock || '')
          sharedQueryVec = rec?.queryVector || null
          linkedMediaIds = Array.isArray(rec?.linkedMediaIds) ? rec.linkedMediaIds : []
        } catch (err) {
          this.logger.warn?.('[大肥鱼陪伴] 群聊五阶段记忆召回跳过:', err?.message || err)
        }
      }
      // 群聊统一图库向量+AGI图谱关联按需召回（严格限于 global + 当前群，绝不泄漏私聊图）
      try {
        const curShas = resolvedImages.map(ri => ri?.sha256 || (ri?.bytes ? createHash('sha256').update(ri.bytes).digest('hex') : '')).filter(Boolean)
        const vRec = (!isProactiveWarm && this.mediaLibrary?.recallForPrompt)
          ? this.mediaLibrary.recallForPrompt({ query: effectiveQuery, queryVector: sharedQueryVec, scopeId: `group:${groupId}`, limit: 2, excludeSha256: curShas, linkedMediaIds })
          : { promptBlock: '' }
        this.lastVisualRecallBlock.set(sessionId, vRec?.promptBlock || '')
      } catch {
        this.lastVisualRecallBlock.delete(sessionId)
      }
      if (this.learningAdapter) {
        try {
          const learnParams = {
            chatType: 'group',
            targetId: String(groupId),
            userId: String(userId || ''),
            query: effectiveQuery,
            queryVector: sharedQueryVec,
          }
          const lr = typeof this.learningAdapter.beforeReplyAsync === 'function'
            ? await this.learningAdapter.beforeReplyAsync(learnParams)
            : this.learningAdapter.beforeReply(learnParams)
          this.lastLearnPromptBlock.set(sessionId, lr?.promptBlock || '')
        } catch (err) {
          this.logger.warn?.('[大肥鱼陪伴] 群聊自学习注入跳过:', err?.message || err)
        }
      }
      this.lastUserTurnText.set(sessionId, String(effectiveQuery))
      if (this.gengWiki && effectiveQuery) {
        try {
          const gw = await this.gengWiki.buildPromptHint(effectiveQuery, { maxItems: 1, queryVector: sharedQueryVec })
          this.lastGengWikiHint.set(sessionId, gw || '')
        } catch {
          this.lastGengWikiHint.set(sessionId, '')
        }
      } else {
        this.lastGengWikiHint.set(sessionId, '')
      }
      const first = await this._submitAndWaitTurn(sessionId, agent, userMsg, {
        onPreToolText,
        timeoutMs: 120000,
        timeoutLabel: '群聊回复超时',
      })
      if (!first.text && first.contentFilterBlocked) {
        this.logger.warn?.(`[大肥鱼陪伴] 群聊 ${sessionId} 触发 content_filter，告知大肥鱼避开敏感词重说 1 次`)
        const retryMsg = this._buildContentFilterRetryMsg(api, 'plugin:dafeiyu-qq-group-retry', { group_id: String(groupId) })
        const retry = await this._submitAndWaitTurn(sessionId, agent, retryMsg, {
          onPreToolText,
          timeoutMs: 60000,
          timeoutLabel: '群聊重试超时',
        }).catch(() => ({ text: '', contentFilterBlocked: false }))
        if (retry.text) this.passiveCadence.record(sessionId, retry.text)
        return retry.text || ''
      }
      if (!first.text && !first.contentFilterBlocked && !first.hadDirectSendTool && first.hadEmptyAssistant) {
        this.logger.warn?.(`[大肥鱼陪伴] 群聊 ${sessionId} 推理后正文为空，触发原地 1 次续写自愈`)
        const contMsg = this._buildThinkingContinuationMsg(api, 'plugin:dafeiyu-qq-group-continue', { group_id: String(groupId) })
        const cont = await this._submitAndWaitTurn(sessionId, agent, contMsg, {
          onPreToolText,
          timeoutMs: 45000,
          timeoutLabel: '群聊续写超时',
        }).catch(() => ({ text: '' }))
        if (cont.text) this.passiveCadence.record(sessionId, cont.text)
        return cont.text || ''
      }
      let finalGroupText = first.text
      if (finalGroupText && !first.hadDirectSendTool) {
        finalGroupText = await this._guardCasualReply({
          text: finalGroupText,
          userPrompt: effectiveQuery,
          scene: 'group',
        })
      }
      if (finalGroupText) this.passiveCadence.record(sessionId, finalGroupText)
      return finalGroupText
      } finally {
        this.currentTurnHasImages.delete(sessionId)
      }
    })
  }

  /** 将私聊输入送入「大肥鱼的家」专属 DSH 会话并等待本轮回复文本 */
  async runPrivateTurn({ userId, replyTargetId = '', nickname = '', text, images = [], sourceKind = 'plugin:dafeiyu-qq', onPreToolText = null }) {
    const isPhoneCallback = sourceKind === 'plugin:dafeiyu-phone-subagent'
    const privSidExpected = this._privateSid(userId)
    const myEpoch = this._turnAbortEpoch.get(privSidExpected) || 0
    if (text && !isPhoneCallback && this.memoryEngine) this.memoryEngine.rememberLastQuery(userId, text)
    const { sessionId, agent } = await this.ensurePrivateSession(userId, nickname)
    if ((this._turnAbortEpoch.get(sessionId) || 0) !== myEpoch) return ''
    const effectiveReplyTarget = String(replyTargetId || userId || '').trim()
    const api = await this._sdk()
    const blocks = []
    if (text) blocks.push({ type: 'text', text })

    const resolvedImages = []
    if (images.length) {
      const imgBlocks = await this._buildImageBlocks(images, agent, { resolvedOut: resolvedImages })
      if (!blocks.length) blocks.push({ type: 'text', text: `（对方发来了 ${images.length} 张图片）` })
      blocks.push(...imgBlocks)
    }
    if (!blocks.length) blocks.push({ type: 'text', text: '（空消息）' })
    if (!isPhoneCallback && text) {
      await this._appendLastSentStickerBlock({ targetKey: `private:${userId}`, query: text, blocks }).catch(() => {})
    }
    if ((this._turnAbortEpoch.get(sessionId) || 0) !== myEpoch) return ''

    const source = { kind: sourceKind, user_id: String(userId), request_id: randomUUID() }
    const userMsg = typeof api.createUserMessage === 'function'
      ? api.createUserMessage({ content: blocks, source })
      : { id: randomUUID(), role: 'user', content: blocks, source }

    return await this._enqueueSessionTurn(sessionId, async () => {
      if ((this._turnAbortEpoch.get(sessionId) || 0) !== myEpoch) return ''
      this.timedOutSessions.delete(sessionId)
      this.currentTurnHasImages.set(sessionId, resolvedImages.length > 0)
      if (!this.activePrivateReplyTarget) this.activePrivateReplyTarget = new Map()
      const prevReplyTarget = this.activePrivateReplyTarget.get(sessionId)
      if (effectiveReplyTarget) this.activePrivateReplyTarget.set(sessionId, effectiveReplyTarget)
      if (isPhoneCallback) this._inPhoneCallbackSessions.add(sessionId)
      try {
        const mediaInspect = (!isPhoneCallback && resolvedImages.length && this.mediaSense)
          ? await this.mediaSense.inspectImages(resolvedImages, { text: text || '', maxImages: 2 })
          : { brief: '', recallQueryText: text || '', memoryArchiveText: text || '', captions: [] }
        const effectiveQuery = mediaInspect.recallQueryText || text || ''
        if (mediaInspect.items?.[0]?.id) this.lastMediaId.set(sessionId, mediaInspect.items[0].id)
        const labeledBrief = (mediaInspect.items || []).filter(x => x?.userLabel).map(x => `[${x.id}] 你已认领记住：${x.userLabel}`).join('\n')
        this.lastMediaBrief.set(sessionId, labeledBrief)
        if (!isPhoneCallback && resolvedImages.length) {
          const archiveMediaLines = []
          const timelineMediaLines = []
          for (let idx = 0; idx < resolvedImages.length; idx++) {
            const ri = resolvedImages[idx]
            const mi = mediaInspect.items?.[idx] || null
            const lbl = mi?.userLabel || ri.existingAsset?.label || ''
            const cap = mi?.caption || ri.existingAsset?.caption || ''
            const tags = ri.existingAsset ? [...(ri.existingAsset.roles || ['inbound']), ...(ri.existingAsset.tags || [])] : ['inbound']
            archiveMediaLines.push(formatMediaLine({
              action: '对方发',
              id: ri.mediaId || '',
              at: ri.recvTs || this.now(),
              tags,
              label: lbl,
              caption: cap,
              unverified: !lbl && Boolean(cap),
              includePath: false,
            }))
            timelineMediaLines.push(formatMediaLine({
              action: '对方发',
              id: ri.mediaId || '',
              at: ri.recvTs || this.now(),
              tags,
              label: lbl,
              caption: cap,
              filePath: ri.filePath || '',
              includePath: Boolean(ri.filePath),
            }))
          }
          const basePrivText = String(text || '').trim()
          this.lastMediaArchiveText.set(sessionId, [basePrivText, ...archiveMediaLines].filter(Boolean).join('\n'))
          try {
            this.store.appendTimeline?.({ target_qq: String(userId), role: 'user', content: timelineMediaLines.join('\n') })
          } catch {}
        } else {
          this.lastMediaArchiveText.delete(sessionId)
        }
        // 私聊收到的所有图片自动归档进统一图库并后台建向量索引（识别为表情包/梗图时零额外 VLM 顺手标 #meme 进梗图库，仅主动发送、绝不概率乱发）
        if (!isPhoneCallback && resolvedImages.length && this.mediaLibrary?.ingestObservedImage) {
          for (let idx = 0; idx < resolvedImages.length; idx++) {
            const ri = resolvedImages[idx]
            const mi = mediaInspect.items?.[idx] || null
            const cap = String(mi?.caption || '').trim()
            const isMemeCap = /^(?:表情包|梗图)[：:]/.test(cap)
            this.mediaLibrary.ingestObservedImage({
              bytes: ri.bytes,
              filePath: ri.filePath || '',
              mediaType: ri.mediaType,
              label: mi?.userLabel || '',
              caption: cap,
              contextText: text || '',
              roles: isMemeCap ? ['inbound', 'meme'] : ['inbound'],
              scopeId: `private:${userId}`,
              source: 'qq_private',
              autoCaption: !cap,
            }).catch(() => {})
            if (isMemeCap && this.memeEngine?.collectMemeFromBytes) {
              const cleanBody = cap.replace(/^(?:表情包|梗图)[：:]\s*/, '').trim()
              const vibe = /(?:阴阳|讽刺|嘲讽)/.test(cleanBody) ? '嘲讽'
                : /(?:无语|汗|麻了)/.test(cleanBody) ? '无语'
                  : /(?:笑|乐|搞笑)/.test(cleanBody) ? '乐子' : '抽象'
              this.memeEngine.collectMemeFromBytes({
                bytes: ri.bytes,
                mediaType: ri.mediaType,
                name: (mi?.userLabel || cleanBody).slice(0, 18) || '收到的表情梗图',
                vibe,
                caption: cleanBody,
                use_when: cleanBody,
                source_type: 'qq_private_auto_meme',
                source_ref: `private:${userId}`,
                autoDescribe: false,
              }).catch(() => {})
            }
          }
        }
        const sPrivTurn = this.store?.getSettings?.() || {}
        const ownerQq = String(sPrivTurn.onebot?.owner_qq || '').trim()
        const isOwner = !ownerQq || String(userId) === ownerQq
        const emotionEnabled = sPrivTurn.chat?.emotion_engine_enabled !== false
        if (emotionEnabled && !isPhoneCallback && this.emotionState && effectiveQuery) {
          this.emotionState.observeEvent({
            text: effectiveQuery,
            isOwner,
            scope: 'private',
            at: this.now(),
          })
        }
        let sharedQueryVec = null
        let linkedMediaIds = []
        const privChan = isWeChatId(userId) || isWeChatId(effectiveReplyTarget) ? 'wechat' : 'qq'
        if (this.memoryAdapter) {
          try {
            const rec = await this.memoryAdapter.beforeReply({
              personaId: 'default',
              channel: privChan,
              sessionId,
              userId,
              mergedUserText: effectiveQuery,
              extraSessionIds: /(?:贴吧|吧友|大肥鱼吧|图拉丁吧|发帖|回帖|巡楼|水帖)/.test(String(effectiveQuery || '')) ? ['tieba:public'] : [],
              includePinned: isOwner,
              mediaScopeId: `private:${userId}`,
              emotionScoreBonus: emotionEnabled && this.emotionState ? (item => this.emotionState.scoreMemoryBonus(item, this.now())) : null,
            })
            this.lastMemPromptBlock.set(sessionId, rec?.promptBlock || '')
            sharedQueryVec = rec?.queryVector || null
            linkedMediaIds = Array.isArray(rec?.linkedMediaIds) ? rec.linkedMediaIds : []
          } catch (err) {
            this.logger.warn?.('[大肥鱼陪伴] 私聊五阶段记忆召回跳过:', err?.message || err)
          }
        }
        // 私聊统一图库向量+AGI图谱关联按需召回（直接复用五阶段记忆的 sharedQueryVec 与 linkedMediaIds，0 额外网络开销）
        try {
          const curShas = resolvedImages.map(ri => ri?.sha256 || (ri?.bytes ? createHash('sha256').update(ri.bytes).digest('hex') : '')).filter(Boolean)
          const vRec = (!isPhoneCallback && this.mediaLibrary?.recallForPrompt)
            ? this.mediaLibrary.recallForPrompt({ query: effectiveQuery, queryVector: sharedQueryVec, scopeId: `private:${userId}`, limit: 2, excludeSha256: curShas, linkedMediaIds })
            : { promptBlock: '' }
          this.lastVisualRecallBlock.set(sessionId, vRec?.promptBlock || '')
        } catch {
          this.lastVisualRecallBlock.delete(sessionId)
        }
        if (this.learningAdapter) {
          try {
            const learnParams = {
              chatType: 'private',
              targetId: String(userId),
              userId: String(userId),
              query: effectiveQuery,
              queryVector: sharedQueryVec,
            }
            const lr = typeof this.learningAdapter.beforeReplyAsync === 'function'
              ? await this.learningAdapter.beforeReplyAsync(learnParams)
              : this.learningAdapter.beforeReply(learnParams)
            this.lastLearnPromptBlock.set(sessionId, lr?.promptBlock || '')
          } catch (err) {
            this.logger.warn?.('[大肥鱼陪伴] 私聊自学习注入跳过:', err?.message || err)
          }
        }
        this.lastUserTurnText.set(sessionId, String(effectiveQuery))
        if (!this.lastExploreHint) this.lastExploreHint = new Map()
        if (!isPhoneCallback && this.exploration && sPrivTurn.proactive?.exploration_enabled !== false && effectiveQuery && effectiveQuery.length >= 2) {
          const expHit = typeof this.exploration.peekUnsharedHint === 'function'
            ? this.exploration.peekUnsharedHint({ query: effectiveQuery, nowMs: this.now(), requireRelevance: true })
            : null
          this.lastExploreHint.set(sessionId, expHit || null)
        } else {
          this.lastExploreHint.set(sessionId, null)
        }
        if (this.gengWiki && effectiveQuery) {
          try {
            const gw = await this.gengWiki.buildPromptHint(effectiveQuery, { maxItems: 1, queryVector: sharedQueryVec })
            this.lastGengWikiHint.set(sessionId, gw || '')
          } catch {
            this.lastGengWikiHint.set(sessionId, '')
          }
        } else {
          this.lastGengWikiHint.set(sessionId, '')
        }
        if (this.lifeSemantic) {
          try {
            if (!this.lastLifePromptBlock) this.lastLifePromptBlock = new Map()
            const lifer = await this.lifeSemantic.recallRelated({
              query: effectiveQuery,
              queryVector: sharedQueryVec,
              limit: 2,
            })
            this.lastLifePromptBlock.set(sessionId, lifer?.promptBlock || '')
          } catch (err) {
            this.logger.warn?.('[大肥鱼陪伴] 私聊日记见闻联想跳过:', err?.message || err)
          }
        }
        const turnStartSeq = Number.isSafeInteger(agent?.session?.seq) ? agent.session.seq : 0
        const first = await this._submitAndWaitTurn(sessionId, agent, userMsg, {
          onPreToolText,
          timeoutMs: 120000,
          timeoutLabel: '模型回复超时',
        })
        const recordTurnSpan = (resObj) => {
          const endSeq = Number.isSafeInteger(agent?.session?.seq) ? Math.max(turnStartSeq, agent.session.seq - 1) : turnStartSeq
          this.lastTurnSpans.set(sessionId, {
            startSeq: turnStartSeq,
            endSeq,
            assistantSeqs: Array.isArray(resObj?.assistantSeqs) ? [...resObj.assistantSeqs] : [],
          })
        }
        recordTurnSpan(first)

        if (!first.text && first.contentFilterBlocked) {
          this.logger.warn?.(`[大肥鱼陪伴] 私聊 ${sessionId} 触发 content_filter，告知大肥鱼避开敏感词重说 1 次`)
          const retryMsg = this._buildContentFilterRetryMsg(api, `${sourceKind}-retry`, { user_id: String(userId) })
          const retry = await this._submitAndWaitTurn(sessionId, agent, retryMsg, {
            onPreToolText,
            timeoutMs: 60000,
            timeoutLabel: '私聊重试超时',
          }).catch(() => ({ text: '', contentFilterBlocked: true, assistantSeqs: [] }))
          recordTurnSpan(retry)
          if (retry.text) {
            this.passiveCadence.record(sessionId, retry.text)
            return retry.text
          }
          if (retry.contentFilterBlocked) return '诶我刚才话到嘴边连着被审核吞了两次，你换个说法再问我呀'
        }
        if (!first.text && !first.contentFilterBlocked && !first.hadDirectSendTool && first.hadEmptyAssistant) {
          this.logger.warn?.(`[大肥鱼陪伴] 私聊 ${sessionId} 推理后正文为空，触发原地 1 次续写自愈`)
          const contMsg = this._buildThinkingContinuationMsg(api, `${sourceKind}-continue`, { user_id: String(userId) })
          const cont = await this._submitAndWaitTurn(sessionId, agent, contMsg, {
            onPreToolText,
            timeoutMs: 45000,
            timeoutLabel: '私聊续写超时',
          }).catch(() => ({ text: '', assistantSeqs: [] }))
          recordTurnSpan(cont)
          if (cont.text) {
            this.passiveCadence.record(sessionId, cont.text)
            return cont.text
          }
        }
        let finalPrivateText = first.text
        if (finalPrivateText && !isPhoneCallback && !first.hadDirectSendTool) {
          finalPrivateText = await this._guardCasualReply({
            text: finalPrivateText,
            userPrompt: effectiveQuery,
            scene: 'private',
          })
          // 若鱼八股拦截器重写了回复：抹除会话里的旧鱼八股草稿，并写入真正发到 QQ 的改写终稿
          if (finalPrivateText && finalPrivateText !== first.text && Array.isArray(first.assistantSeqs) && first.assistantSeqs.length) {
            this.suppressSessionRange(sessionId, {
              startSeq: first.assistantSeqs[0],
              endSeq: first.assistantSeqs[first.assistantSeqs.length - 1],
              reason: 'yubagu_rewrite',
            })
            const mirrored = await this.mirrorQqExchangeToSession({
              userId,
              assistantText: finalPrivateText,
              reason: 'yubagu_rewrite',
            })
            const endSeq = Number.isSafeInteger(agent?.session?.seq) ? Math.max(turnStartSeq, agent.session.seq - 1) : turnStartSeq
            this.lastTurnSpans.set(sessionId, {
              startSeq: turnStartSeq,
              endSeq,
              assistantSeqs: Number.isSafeInteger(mirrored?.assistantSeq) ? [mirrored.assistantSeq] : [],
            })
          }
        }
        if (finalPrivateText) {
          this.passiveCadence.record(sessionId, finalPrivateText)
          // 真分享闭环：只有当回复正文确实提到了本轮注入的探索见闻时，才正式标为 shared
          const pendingExp = this.lastExploreHint?.get(sessionId)
          if (pendingExp && typeof pendingExp === 'object' && pendingExp.id && didReplyShareTopic(finalPrivateText, pendingExp)) {
            try { this.exploration?.markShared?.(pendingExp.id, this.now()) } catch {}
          }
        }
        this.lastExploreHint?.delete(sessionId)
        return finalPrivateText
      } finally {
        this.currentTurnHasImages.delete(sessionId)
        if (prevReplyTarget) this.activePrivateReplyTarget.set(sessionId, prevReplyTarget)
        else this.activePrivateReplyTarget.delete(sessionId)
        if (isPhoneCallback) this._inPhoneCallbackSessions.delete(sessionId)
      }
    })
  }

  async _guardCasualReply({ text, userPrompt = '', scene = 'private' } = {}) {
    const raw = String(text || '').trim()
    if (!raw || raw.length > 180) return raw
    const up = String(userPrompt || '').trim()
    const expectSerious = /(?:代码|报错|bug|配置|原理|怎么写|难过|难受|崩溃|哭了|生病|医院|帮我查|帮我算|分析一下)/i.test(up)
    try {
      const res = await rewriteIfYubagu({
        text: raw,
        scene,
        expectSerious,
        userPrompt: up,
        maxRetries: 1,
        skipOnHardFail: false,
        logger: this.logger,
        retryFn: async (retryPrompt) => {
          const isProactivePrompt = /^【主动联系/.test(up)
          const contextLine = up
            ? (isProactivePrompt ? `当前主动触发背景：${up.slice(0, 800)}` : `对方刚刚发来：${up.slice(0, 800)}`)
            : ''
          const fullPrompt = [
            contextLine,
            retryPrompt,
            '要求：直接输出重写后的口语回复正文（单句一条优先，不要拆两段，不要任何解释或引号）。',
          ].filter(Boolean).join('\n')
          return await this.backgroundLlmCall(fullPrompt, { usePersona: true, thinking: false, scene })
        },
      })
      return res?.text || raw
    } catch (err) {
      this.logger.warn?.(`[大肥鱼陪伴] ${scene} 鱼八股拦截跳过:`, err?.message || err)
      return raw
    }
  }

  _buildContentFilterRetryMsg(api, sourceKind, extra = {}) {
    const notice = '（系统提示：你刚才那一轮的思考或草稿触发了上游平台内容审核 content_filter，整句被拦截没有发出去。请立刻避开容易撞审核的敏感人名、地狱梗或敏感联想，用你自己的口吻自然简短重回对方一句，也可以顺口吐槽一下刚被审核卡吞了。）'
    const blocks = [{ type: 'text', text: notice }]
    const source = { kind: sourceKind, ...extra, request_id: randomUUID() }
    return typeof api.createUserMessage === 'function'
      ? api.createUserMessage({ content: blocks, source })
      : { id: randomUUID(), role: 'user', content: blocks, source }
  }

  _buildThinkingContinuationMsg(api, sourceKind, extra = {}) {
    const notice = '（系统提示：你刚刚想完了但漏输出给对方看的回复正文，直接把你想对对方说的话发出来就行，不用解释。）'
    const blocks = [{ type: 'text', text: notice }]
    const source = { kind: sourceKind, ...extra, request_id: randomUUID() }
    return typeof api.createUserMessage === 'function'
      ? api.createUserMessage({ content: blocks, source })
      : { id: randomUUID(), role: 'user', content: blocks, source }
  }

  /** 首字前补话打断：尝试真中止正在思考的私聊回合，并在其结束时抹除旧轮次防止重发 */
  async abortPrivateTurn(userId) {
    const sid = this._privateSid(userId)
    // 推进 epoch，确保仍在 ensurePrivateSession/beforeReply 准备阶段的旧轮次立即放弃进入队列
    this._turnAbortEpoch.set(sid, (this._turnAbortEpoch.get(sid) || 0) + 1)
    const waiter = this.turnBuffers.get(sid)
    if (waiter) {
      waiter.steered = true
      this.timedOutSessions.set(sid, this.now() + 60000)
    }
    const agents = svc(this.ctx, 'agents')
    const agent = agents?.get?.(sid)
    if (agent) {
      try {
        // DSH ReactLoopAgent 的 cancel(cause) 强校验结构化 AgentCancelCause；传 undefined 会触发 assertNever 导致 turn/end 缺失并锁死会话
        if (typeof agent.cancel === 'function') await agent.cancel({ kind: 'user' })
        else if (typeof agent.abort === 'function') await agent.abort()
        else if (typeof agent.interrupt === 'function') await agent.interrupt()
      } catch (err) {
        this.logger.warn?.(`[大肥鱼陪伴] 中止私聊回合失败 (${sid}):`, err?.message || err)
      }
      if (typeof agent.whenIdle === 'function') {
        await Promise.race([agent.whenIdle().catch(() => {}), new Promise(r => setTimeout(r, 4000))])
      }
    }
    // 若 agent.cancel() 未触发 turn/end，主动释放旧 waiter，绝不让后续轮次卡死 120s
    if (waiter && this.turnBuffers.get(sid) === waiter) {
      this.turnBuffers.delete(sid)
      waiter.resolve?.('')
    }
  }

  async _submitAndWaitTurn(sessionId, agent, userMsg, { onPreToolText = null, timeoutMs = 120000, timeoutLabel = '模型回复超时' } = {}) {
    // 若当前会话正有非托管 WebUI 轮次运行，先等其安静再发起托管轮次，避免互相劫持回复
    if (this.unmanagedTurnBuffers.has(sessionId) && typeof agent?.whenIdle === 'function') {
      await Promise.race([agent.whenIdle().catch(() => {}), new Promise(r => setTimeout(r, 15000))])
    }
    let entry
    const replyPromise = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        if (this.turnBuffers.get(sessionId) === entry) {
          this.turnBuffers.delete(sessionId)
          this.timedOutSessions.set(sessionId, this.now() + 90000)
          try {
            if (typeof agent?.cancel === 'function') agent.cancel({ kind: 'user' })
            else agent?.abort?.()
          } catch {}
          const partial = extractAssistantText(entry.events, entry.emittedEvents)
          if (partial) resolve({ text: sanitizeOutgoingText(partial), contentFilterBlocked: false, hadDirectSendTool: false, hadEmptyAssistant: false, assistantSeqs: [] })
          else reject(new Error(timeoutLabel))
        }
      }, timeoutMs)

      entry = {
        events: [],
        emittedEvents: new Set(),
        onPreToolText,
        preToolChain: Promise.resolve(),
        steered: false,
        contentFilterBlocked: false,
        resolve: value => {
          clearTimeout(timeout)
          const clean = sanitizeOutgoingText(value)
          const parsedList = (entry?.events || []).map(parseAssistantEvent).filter(Boolean)
          const assistantSeqs = (entry?.events || [])
            .filter(ev => (ev?.type === 'assistant/message' || ev?.type === 'message/assistant') && Number.isSafeInteger(ev?.seq))
            .map(ev => ev.seq)
          const hadDirectSendTool = parsedList.some(p => p.toolNames.some(n => DIRECT_SEND_TOOLS.has(n)))
          const hadEmptyAssistant = !clean && parsedList.length > 0 && !hadDirectSendTool
          resolve({
            text: clean,
            contentFilterBlocked: Boolean(entry?.contentFilterBlocked),
            hadDirectSendTool,
            hadEmptyAssistant,
            assistantSeqs,
          })
        },
        reject: err => {
          clearTimeout(timeout)
          reject(err)
        },
      }
      this.turnBuffers.set(sessionId, entry)
    })

    try {
      agent.followup(userMsg)
    } catch (err) {
      if (this.turnBuffers.get(sessionId) === entry) this.turnBuffers.delete(sessionId)
      entry?.reject?.(err)
    }
    return await replyPromise
  }

  async _enqueueSessionTurn(sessionId, fn) {
    const prev = this.sessionQueues.get(sessionId) || Promise.resolve()
    let release
    const gate = new Promise(r => { release = r })
    const chained = prev.catch(() => {}).then(() => gate)
    this.sessionQueues.set(sessionId, chained)
    await prev.catch(() => {})
    try {
      return await fn()
    } finally {
      release()
      if (this.sessionQueues.get(sessionId) === chained) {
        this.sessionQueues.delete(sessionId)
      }
    }
  }

  async dispose() {
    for (const off of this.disposers.splice(0).reverse()) {
      try { off() } catch {}
    }
    for (const handle of this.handles.values()) {
      try { await handle.dispose?.() } catch {}
    }
    try { this._compactionDag?.close?.() } catch {}
    this._compactionDag = null
    for (const [sid, waiter] of this.turnBuffers.entries()) {
      this.turnBuffers.delete(sid)
      waiter?.reject?.(new Error('插件已卸载'))
    }
    this.handles.clear()
    this.unmanagedTurnBuffers.clear()
    this.timedOutSessions.clear()
    this.sessionQueues.clear()
    this.lastInboundImage.clear()
    this.currentTurnHasImages.clear()
    this.lastTurnSpans.clear()
    this.lastMemPromptBlock.clear()
    this.lastLearnPromptBlock.clear()
    this.lastGengWikiHint.clear()
    this.lastUserTurnText.clear()
    this.lastMediaBrief.clear()
    this.lastVisualRecallBlock.clear()
    this.lastMediaArchiveText.clear()
  }
}
