import { join } from 'node:path'
import { getCalendarInfo, formatGroupEventTime } from './life.mjs'
import { formatFileSize } from './onebot.mjs'
import { isWeChatId, normalizeWeChatChatName } from './wechat-channel.mjs'
import { canonicalMediaIdFromSha, formatMediaLine } from './shared/media-format.mjs'
import { createTurnGuard } from './turn-guard.mjs'
import {
  stripTrailingBubbleComma,
  isGroupSpamCommand,
  createFishDensityGuard,
  classifyTurnFailure,
} from './chat-polish.mjs'
import { createGroupEngagedWindow } from './tier2b-enhancements.mjs'
import { createLayaGate } from './laya-gate.mjs'
import {
  createGroupRepeatEngine,
  createJokeBoundaryTracker,
  createGroupCourtesyGuard,
  isGroupReplyStale,
  createRecallVault,
  createEphemeralMemeRing,
} from './group-vibe.mjs'
import { evaluateRestGate } from './life-rhythm.mjs'
import { evaluateBusyReplyGate } from './companion-life-plus.mjs'
import { resolveSoulBehaviorKnobs } from './soul-habits-plus.mjs'

const FAREWELL_RE = /^(?:晚安+|安安+|早点睡|去睡了|睡了+|先睡了|拜拜+|再见+|88+|好的+|嗯嗯+|嗯+|好哒+|好哦+|收到+|ok+|okay+|哈哈+|嘿嘿+)[~～!！。.、\s]*$/i
const ASSISTANT_FAREWELL_RE = /(?:晚安|好梦|早点睡|先去睡|明天见|拜拜|再见|快去睡)/
const SPLIT_MARKER_RE = /(?:[‹›<>]split[‹›<>])/i
const SPLIT_MARKER_GLOBAL_RE = /(?:[‹›<>]split[‹›<>])/gi

/** 计算拟真分段发送延迟（1s~4s 对数平滑曲线）：baseGapMs <= 0 时不延迟；默认下限 1000ms、上限 4000ms */
export function computeSegmentDelayMs(nextText = '', baseGapMs = 1000) {
  const minMs = Number(baseGapMs)
  if (!Number.isFinite(minMs) || minMs <= 0) return 0
  const maxMs = Math.max(minMs + 1000, minMs * 4)
  const len = Math.max(1, String(nextText || '').trim().length)
  const ratio = Math.min(1, Math.log(1 + len) / Math.log(1 + 60))
  const base = minMs + (maxMs - minMs) * ratio
  const jittered = Math.round(base * (0.92 + Math.random() * 0.16))
  return Math.max(minMs, Math.min(maxMs, jittered))
}

const INCOMPLETE_TAIL_RE = /(?:[，,、：:…—-]$|^(?:诶|欸|嗯|喂|那个|等等|等下|在吗|在不在|大肥鱼|小鲸鱼|肥鱼|我跟你说|跟你说个事|对了|还有|另外)[~～\s]*$|(?:但是|不过|而且|然后|就是|因为|所以|如果|虽然)$)/i
const COMPLETE_TAIL_RE = /(?:[？?！!。]$|(?:晚安|拜拜|再见|谢谢|感谢|好的|收到)[~～!！。]*$)/i

/**
 * 计算私聊防抖等待时长（对数平滑曲线 + 零成本启发式语义收口）：
 * - 短句/半截话（以逗号、连接词或纯呼唤结尾）自动延长等待，避免打断用户补话
 * - 完整问句/感叹句/道别语适当提速收口，提升响应丝滑度
 */
export function computeDebounceDelayMs(text = '', { minWait = 3500, maxWait = 5500, hasImages = false, semanticAware = true } = {}) {
  if (hasImages) return Math.min(300, Math.max(0, Number(minWait) || 300))
  const lo = Math.max(0, Math.min(Number(minWait) || 0, Number(maxWait) || 0))
  const hi = Math.max(lo, Number(maxWait) || lo)
  const trimmed = String(text || '').trim()
  const len = trimmed.length
  const ratio = Math.min(1, Math.log(1 + len) / Math.log(1 + 40))
  const base = Math.round(hi - (hi - lo) * ratio)
  if (!semanticAware || !trimmed || hi <= 0) return base
  if (INCOMPLETE_TAIL_RE.test(trimmed)) {
    return Math.min(12000, Math.round(Math.max(base, hi) * 1.35))
  }
  if (len >= 6 && COMPLETE_TAIL_RE.test(trimmed)) {
    return Math.max(Math.min(lo, 1200), Math.round(base * 0.78))
  }
  return base
}

const _replacementReCache = new Map()
function getCachedReplacementRegex(pattern) {
  const key = String(pattern || '')
  if (!key || key.length > 160) return null
  if (/(?:\([^)]*[+*][^)]*\)[+*]|\[[^\]]*\][+*]{2,})/.test(key)) return null
  if (_replacementReCache.has(key)) return _replacementReCache.get(key)
  let re = null
  try { re = new RegExp(key, 'g') } catch { re = null }
  if (_replacementReCache.size > 128) _replacementReCache.delete(_replacementReCache.keys().next().value)
  _replacementReCache.set(key, re)
  return re
}

/** 执行用户自定义的出口替词规则（支持字面替换和正则替换，异常/超长正则自动跳过并缓存编译结果） */
export function applyReplacementRules(raw, rules = []) {
  let out = String(raw ?? '')
  if (!out || !Array.isArray(rules) || !rules.length) return out
  for (const r of rules) {
    if (!r || !r.find) continue
    try {
      if (r.regex) {
        const re = getCachedReplacementRegex(r.find)
        if (re) {
          re.lastIndex = 0
          out = out.replace(re, String(r.replace ?? ''))
        }
      } else {
        out = out.split(String(r.find)).join(String(r.replace ?? ''))
      }
    } catch {}
  }
  return out
}

/** 清理内部控制标签并折叠整段完全复读 */
export function sanitizeOutgoingText(raw) {
  let text = String(raw ?? '')
    .replace(/[（(\[【]\s*换行\s*[）)\]】]/g, '\n')
    .replace(/<\/?pc_[a-z0-9_:-]+(?:\s[^>]*)?>/gi, '')
    .replace(/<pc_[a-z0-9_:-]+(?:\s[^>]*)?$/gi, '')
    .replace(/(?:\s*[‹›<>]split[‹›<>]\s*){2,}/gi, '‹split›')
    .replace(/^(?:\s*[‹›<>]split[‹›<>]\s*)+|(?:\s*[‹›<>]split[‹›<>]\s*)+$/gi, '')
    .trim()
  const paras = text.split(/\n{2,}/).map(s => s.trim()).filter(Boolean)
  const deduped = []
  for (const p of paras) {
    if (deduped.length && deduped[deduped.length - 1] === p) continue
    deduped.push(p)
  }
  return deduped.join('\n\n')
}

/**
 * 保护引文与代码块的智能分段：
 * 绝不在引号（“”「」『』""）、括号（()（））或 ``` 代码块内部强行断句。
 */
export function smartSegmentText(raw, { enabled = true, maxParts = 4, minChars = 5 } = {}) {
  const text = sanitizeOutgoingText(raw)
  if (!text) return []
  if (!enabled || maxParts <= 1) return [text]
  if (text.includes('```')) return [text]

  // 1. 先无条件尊重显式 ‹split› / ›split‹ / <split> 标记（即使某段是单标点“？”或单串 emoji 也不得合并）
  if (SPLIT_MARKER_RE.test(text)) {
    const parts = text.split(SPLIT_MARKER_GLOBAL_RE).map(s => stripTrailingBubbleComma(s.trim())).filter(Boolean)
    if (parts.length > 1) return parts.slice(0, maxParts)
  }

  // 2. 尊重模型显式换行分段（非代码块的多行短气泡，允许单标点/单串 emoji 独立成条）
  if (text.includes('\n')) {
    const lines = text.split(/\n+/).map(s => stripTrailingBubbleComma(s.trim())).filter(Boolean)
    if (lines.length > 1 && lines.length <= maxParts) return lines
    if (lines.length > maxParts) {
      return [...lines.slice(0, maxParts - 1), stripTrailingBubbleComma(lines.slice(maxParts - 1).join('\n'))]
    }
  }

  if (text.length <= minChars * 2) return [stripTrailingBubbleComma(text)]

  const openToClose = { '“': '”', '「': '」', '『': '』', '（': '）', '(': ')', '"': '"' }
  const closeSet = new Set(Object.values(openToClose))
  const breakChars = new Set(['。', '！', '？', '!', '?', '…', '~', '～', '\n'])
  const stack = []
  const chunks = []
  let buf = ''

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    buf += ch
    if (ch === '"') {
      if (stack.length && stack[stack.length - 1] === '"') stack.pop()
      else stack.push('"')
      continue
    }
    if (openToClose[ch]) {
      stack.push(openToClose[ch])
      continue
    }
    if (closeSet.has(ch) && stack.length && stack[stack.length - 1] === ch) {
      stack.pop()
      continue
    }
    if (stack.length === 0 && breakChars.has(ch)) {
      // 吞掉连续标点（如 ？！、……、~~）
      while (i + 1 < text.length && breakChars.has(text[i + 1]) && text[i + 1] !== '\n') {
        i++
        buf += text[i]
      }
      const trimmed = buf.trim()
      if (trimmed) {
        if (chunks.length && trimmed.length < minChars) {
          chunks[chunks.length - 1] += trimmed
        } else {
          chunks.push(trimmed)
        }
      }
      buf = ''
    }
  }
  if (buf.trim()) {
    if (chunks.length && buf.trim().length < minChars) chunks[chunks.length - 1] += buf.trim()
    else chunks.push(buf.trim())
  }

  if (chunks.length <= 1) return [stripTrailingBubbleComma(text)]
  if (chunks.length <= maxParts) return chunks.map(stripTrailingBubbleComma)

  // 超出 maxParts 时，把多余尾部合并进最后一段
  const head = chunks.slice(0, maxParts - 1).map(stripTrailingBubbleComma)
  const tail = stripTrailingBubbleComma(chunks.slice(maxParts - 1).join(''))
  return [...head, tail]
}

export class PrivateChatPipeline {
  constructor({ store, life, memoryEngine = null, memoryAdapter = null, learningAdapter = null, onebot, tieba = null, stickerEngine = null, memeEngine = null, gengWiki = null, ttsEngine = null, phoneSubAgent = null, relayEngine = null, growthTracker = null, habitNotebook = null, peopleAligner = null, llmCall = null, sendToModel, sendGroupToModel = null, proactive, onAutoMediaSent = null, onMirrorQqToSession = null, onSuppressLastPrivateTurn = null, onAbortPrivateTurn = null, consumeMediaArchiveText = null, canHandleScene = null, logger = console, now = () => Date.now() }) {
    this.store = store
    this.life = life
    this.memoryEngine = memoryEngine
    this.memoryAdapter = memoryAdapter
    this.learningAdapter = learningAdapter
    this.onebot = onebot
    this.tieba = tieba
    this.stickerEngine = stickerEngine
    this.memeEngine = memeEngine
    this.gengWiki = gengWiki
    this.ttsEngine = ttsEngine
    this.phoneSubAgent = phoneSubAgent
    this.relayEngine = relayEngine
    this.growthTracker = growthTracker
    this.habitNotebook = habitNotebook
    this.peopleAligner = peopleAligner
    this.llmCall = llmCall
    this.sendToModel = sendToModel
    this.sendGroupToModel = sendGroupToModel
    this.proactive = proactive
    this.onAutoMediaSent = onAutoMediaSent
    this.onMirrorQqToSession = onMirrorQqToSession
    this.onSuppressLastPrivateTurn = onSuppressLastPrivateTurn
    this.onAbortPrivateTurn = onAbortPrivateTurn
    this.consumeMediaArchiveText = consumeMediaArchiveText
    this.canHandleScene = typeof canHandleScene === 'function' ? canHandleScene : () => true
    this._attachedHandlers = []
    this.logger = logger
    this.now = now
    this._growthThrottle = new Map()

    this.debounceBuckets = new Map() // userId -> { messages, startedAt, timer }
    this.lastAssistantText = new Map() // userId -> { text, at }
    this.activeTurns = new Map() // userId -> { messageIds: Set<string>, cancelled: boolean }
    this.recentInboundText = new Map() // messageId -> { userId, text }
    this.groupAirTurns = new Map() // groupId -> consecutive autonomous turns without @/address
    this.groupActiveUntil = new Map() // groupId -> timestamp (被唤醒后的活跃旁听截止时间)
    this.groupRecentBuffer = new Map() // groupId -> [{ speaker, text, isBot, at }]
    this.groupBotMsgIds = new Set() // 机器人自己在群里发出的 message_id（用于识别引用回复）
    this.activeGroups = new Set() // 正在评估或回复中的群，防止连发消息并发刷屏
    this.groupDebounceBuckets = new Map() // groupId -> { items, directlyAddressed, startedAt, timer }
    this.groupEnergy = new Map() // groupId -> { value, updatedAt } (天使之心式精力值 0..100)
    this.groupDecisions = new Map() // groupId -> [{ at, mode, energy, reply, strategy, reason, preview }]
    this.lastAutoStickerAt = new Map() // targetKey -> timestamp
    this.recentAutoStickerIds = [] // 最近自动发过的表情 ID，避免连续复读同一张
    this.turnGuard = createTurnGuard({ now }) // 防单人短时刷屏守卫（minGapMs=0，不误杀正常连发）
    this.fishGuard = createFishDensityGuard({ now }) // 鱼群保护（防多Bot/灌水号互刷）
    this.groupEngagedWindow = createGroupEngagedWindow({ now }) // M3：群聊静默纯 RAM 环缓冲 + 尾窗采集
    this.layaGate = createLayaGate({ now }) // Phase 1.3：可选本地 Laya System-1 快速决策客户端
    this.groupRepeat = createGroupRepeatEngine({ now }) // P49：群聊复读机与零 Token 俏皮打断
    this.jokeBoundary = createJokeBoundaryTracker({ now }) // P51：群成员玩笑敏感度边界（7天半衰期）
    this.groupCourtesy = createGroupCourtesyGuard({ now }) // P47：群聊礼让静音
    this.recallVault = createRecallVault({ now }) // P37：有界撤回摘要环
    this.ephemeralMemes = createEphemeralMemeRing({ now }) // P55：群聊内存 10m 偷图环缓冲
    this.groupMsgSeq = new Map() // groupId -> monotonic inbound msg seq（供 smart_pushed 插楼引用判定）
    this.lastManualStickerAt = new Map() // targetKey -> timestamp（本轮模型主动发图时避免再自动发第二张）
    this.lastAutoVoiceAt = new Map() // targetKey -> timestamp
    this.lastManualVoice = new Map() // targetKey -> { at, text }
    this.lastGroupReact = new Map() // groupId -> { at, emojiId }（防群聊连刷贴表情或连贴同一个）
    this.seenFileKeys = new Map() // scope:fileId/name -> timestamp（防 group_upload 与 group_message file 段重复）
  }

  /** QQ 回复前气泡表情双轨制（借鉴 Private Companion qq_pre_reply_reaction）：
   * - processing_ack：思考前贴固定提示表情（如 212），发完或静默后自动撤回
   * - emotional_keep：仅当文本命中明确情绪时从对应候选池挑表情（绝不兜底硬塞 212），且带同群 90s 冷却与避重轮换
   */
  _pickPreReplyEmojiId(text = '', chatCfg = {}, { groupId = '' } = {}) {
    const mode = String(chatCfg.pre_reply_reaction_mode || 'emotional_keep')
    const fallback = Number(chatCfg.pre_reply_emoji_id ?? 212) || 212
    if (mode === 'processing_ack') return fallback

    // emotional_keep 模式：同群 90 秒冷却，宁缺毋滥不刷屏
    const prev = groupId ? this.lastGroupReact.get(groupId) : null
    if (prev && (this.now() - prev.at) < 90000) return 0

    const s = String(text || '')
    const rules = [
      { re: /(?:哈哈|笑死|离谱|逆天|乐死|草|蚌埠|666|绝了|笑麻|xswl|抽象)/i, ids: [182, 178, 277] }, // 笑哭 / 斜眼笑 / 汪汪
      { re: /(?:爱你|喜欢|抱抱|贴贴|么么|晚安|早安|谢谢|辛苦|感谢|可爱)/, ids: [66, 319, 297] }, // 爱心 / 比心 / 拜谢
      { re: /(?:牛|厉害|太强|赞|好耶|棒|恭喜|稳|真香|拿下|赢了|太酷|nb|tql)/i, ids: [76, 319, 144] }, // 赞 / 比心 / 喝彩
      { re: /(?:震惊|卧槽|我擦|啊这|居然|竟然|啥情况|真的假的|离大谱|吃瓜|好家伙)/, ids: [32, 265, 285] }, // 疑问 / 睁大眼 / 吃瓜
      { re: /(?:难过|委屈|哭|累死|崩溃|呜呜|头疼|难受|寄了|完蛋|麻了|emo|破防)/i, ids: [5, 9, 106] }, // 流泪 / 大哭 / 无聊
      { re: /(?:饿了|干饭|吃饭|夜宵|火锅|奶茶|烧烤|好吃|外卖|咖啡)/, ids: [284, 53, 187] }, // 馋 / 蛋糕 / 干杯
      { re: /(?:困了|睡觉|熬夜|通宵|早睡|睡不着|打盹)/, ids: [8, 75, 25] }, // 睡 / 月亮 / 困
      { re: /(?:狗头|差不多得了|急了|典|就这|滑稽|懂的都懂)/, ids: [277, 178, 179] }, // 狗头 / 斜眼笑 / doge
    ]
    for (const r of rules) {
      if (r.re.test(s)) {
        const pool = prev?.emojiId ? r.ids.filter(id => id !== prev.emojiId) : r.ids
        const pick = pool.length ? pool[Math.floor(Math.random() * pool.length)] : r.ids[0]
        return pick
      }
    }
    // 未命中任何明确情绪时返回 0（不贴表情），绝不硬塞同一个 fallback！
    return 0
  }

  noteManualStickerSent(targetType, targetId) {
    this.lastManualStickerAt.set(`${targetType}:${targetId}`, this.now())
  }

  noteManualVoiceSent(targetType, targetId, spokenText = '') {
    this.lastManualVoice.set(`${targetType}:${targetId}`, { at: this.now(), text: String(spokenText || '') })
  }

  /** 主动私聊（尤其是睡前晚安）发送后同步写入 lastAssistantText，确保主人回一句“晚安”触发收尾沉默 */
  noteAssistantPrivateMessage(userId, text = '') {
    if (!userId || !text) return
    this.lastAssistantText.set(String(userId), { text: String(text), at: this.now() })
  }

  getManualVoiceSince(targetType, targetId, sinceTs = 0) {
    const rec = this.lastManualVoice.get(`${targetType}:${targetId}`)
    if (rec && rec.at >= sinceTs) return rec
    return null
  }

  /** 主动暖群发出后同步群内状态：登记消息 ID（便于接住引用回复）、写入短期缓冲、开启活跃旁听窗口并按概率附带表情包 */
  async noteGroupWarmSent(groupId, msgIds = [], text = '', startedAt = 0) {
    const gid = String(groupId || '')
    if (!gid) return
    const settings = this.store.getSettings()
    for (const id of msgIds || []) {
      if (id) {
        this._rememberGroupBotMsgId(id)
        if (this.groupBotMsgIds.size > 200) {
          this.groupBotMsgIds.delete(this.groupBotMsgIds.values().next().value)
        }
      }
    }
    if (text) {
      this._pushGroupHistory(gid, { speaker: settings.role_name || '大肥鱼', text, isBot: true })
    }
    const engageMs = Math.max(0, Number(settings.onebot?.group_engagement_minutes ?? 12)) * 60000
    if (engageMs > 0) this.groupActiveUntil.set(gid, this.now() + engageMs)
    if (text) {
      await this.maybeSendAutoSticker({ targetType: 'group', targetId: gid, userText: '', replyText: text, settings, turnStartedAt: startedAt || this.now() })
    }
  }

  /**
   * 统一语音路线：模型主动调 dafeiyu_voice -> 若模型未调且开启 auto_voice_enabled，按概率自动转语音
   * 支持多气泡 ‹split› 回复自然拼接为带停顿的一条语音（自动剔除纯 emoji/标点气泡）。
   */
  async maybeSendAutoVoice({ targetType, targetId, replyText = '', rawReplyText = '', settings = null, turnStartedAt = 0 }) {
    if (isWeChatId(targetId)) return { sent: false, reason: 'wechat_text_only_v1' }
    const s = settings || this.store.getSettings()
    const cfg = s.tts || {}
    if (cfg.enabled === false || cfg.auto_voice_enabled !== true) return { sent: false, reason: 'disabled' }
    if (targetType === 'private' && cfg.allow_in_private === false) return { sent: false, reason: 'private_disabled' }
    if (targetType === 'group' && cfg.allow_in_group === false) return { sent: false, reason: 'group_disabled' }
    if (!this.ttsEngine) return { sent: false, reason: 'no_engine' }

    const key = `${targetType}:${targetId}`
    const manualVoice = this.lastManualVoice.get(key)
    if (turnStartedAt > 0 && manualVoice && manualVoice.at >= turnStartedAt) {
      return { sent: false, reason: 'manual_already_sent' }
    }
    const prob = Number(targetType === 'group' ? (cfg.group_probability ?? 0.1) : (cfg.private_probability ?? 0.2))
    if (!(prob > 0) || Math.random() >= prob) return { sent: false, reason: 'probability_skip' }

    const cooldownMs = Math.max(0, Number(cfg.cooldown_seconds ?? 30)) * 1000
    const lastAt = this.lastAutoVoiceAt.get(key) || 0
    if (cooldownMs > 0 && (this.now() - lastAt) < cooldownMs) return { sent: false, reason: 'cooldown' }

    // 把多气泡分段（‹split› / 换行）拼接为自然带停顿的口语长句，剔除纯标点/纯 emoji 气泡
    const spokenLines = String(replyText || rawReplyText || '')
      .replace(SPLIT_MARKER_GLOBAL_RE, '\n')
      .split(/\r?\n+/)
      .map(line => line.trim())
      .filter(line => /[\u4e00-\u9fa5A-Za-z0-9]/.test(line))
    const text = spokenLines
      .map((line, idx) => (idx < spokenLines.length - 1 && !/[，。！？、,.!?~～…]$/.test(line)) ? `${line}，` : line)
      .join('')
      .trim()
    const maxChars = Number(cfg.max_chars ?? 100)
    if (!text || text.length < 2 || text.length > maxChars * 1.4) return { sent: false, reason: 'length_skip' }

    const stopSpeaking = (targetType === 'private' && s.qq_social?.typing_indicator_enabled !== false)
      ? (typeof this.onebot.startInputStatusHeartbeat === 'function'
        ? this.onebot.startInputStatusHeartbeat(targetId, 0, 3500)
        : (this.onebot.setInputStatus?.(targetId, 0), () => {}))
      : () => {}
    try {
      let synth
      try {
        synth = await this.ttsEngine.synthesize(text, { maxChars })
      } finally {
        stopSpeaking()
      }
      if (!synth.ok) return { sent: false, reason: synth.reason || 'synth_failed' }
      if (targetType === 'group') await this.onebot.sendGroupRecord(targetId, synth.bytes)
      else await this.onebot.sendPrivateRecord(targetId, synth.bytes)
      this.lastAutoVoiceAt.set(key, this.now())
      try {
        this.onAutoMediaSent?.({
          targetType,
          targetId,
          kind: 'voice',
          text: synth.cleanText,
          durationSec: synth.durationSec,
          alsoSentText: cfg.also_send_text === true,
          turnStartedAt: Number(turnStartedAt || 0),
          at: this.now(),
        })
      } catch {}
      const instLog = synth.instructions ? ` [语气:${synth.instructions.slice(0, 26)}]` : ''
      console.log(`[大肥鱼陪伴] 自动概率语音(${key}, ${synth.provider || 'local'}): ${synth.durationSec}s (${synth.elapsedMs}ms)${instLog} 「${synth.cleanText.slice(0, 28)}」`)
      return { sent: true, durationSec: synth.durationSec, cleanText: synth.cleanText }
    } catch (err) {
      console.warn(`[大肥鱼陪伴] 自动语音发送失败(${key}):`, err?.message || err)
      return { sent: false, reason: String(err?.message || err) }
    }
  }

  /**
   * 像 meme_manager 一样：消息发送后按固定概率自动用 bge-m3 向量挑一张最贴切的表情发出（0 大模型 Token，绝不稀释人格）
   */
  async maybeSendAutoSticker({ targetType, targetId, userText = '', replyText = '', settings = null, turnStartedAt = 0 }) {
    const s = settings || this.store.getSettings()
    if (isWeChatId(targetId) && s.wechat?.send_stickers === false) {
      return { sent: false, reason: 'wechat_stickers_disabled' }
    }
    const cfg = s.stickers || {}
    if (cfg.enabled === false || cfg.auto_reply_enabled === false) return { sent: false, reason: 'disabled' }
    if (targetType === 'private' && cfg.allow_in_private === false) return { sent: false, reason: 'private_disabled' }
    if (targetType === 'group' && cfg.allow_in_group === false) return { sent: false, reason: 'group_disabled' }
    if (!this.stickerEngine) return { sent: false, reason: 'no_engine' }

    const key = `${targetType}:${targetId}`
    const now = this.now()
    if (turnStartedAt > 0 && (this.lastManualStickerAt.get(key) || 0) >= turnStartedAt) {
      return { sent: false, reason: 'already_sent_by_tool' }
    }
    const cooldownMs = Math.max(0, Number(cfg.cooldown_seconds ?? 15)) * 1000
    if (cooldownMs > 0 && now - (this.lastAutoStickerAt.get(key) || 0) < cooldownMs) {
      return { sent: false, reason: 'cooldown' }
    }

    const baseProb = targetType === 'group'
      ? Number(cfg.group_probability ?? 0.35)
      : Number(cfg.private_probability ?? 0.45)
    const soulKnobs = resolveSoulBehaviorKnobs(s)
    const spAffinity = Number(s?.soul_profile?.sticker_affinity ?? 0.45)
    const prob = baseProb <= 0
      ? 0
      : (targetType === 'private'
        ? soulKnobs.stickerPrivateProbability
        : (soulKnobs.enabled ? Math.max(0, Math.min(1, baseProb * (0.65 + spAffinity * 0.7))) : baseProb))
    if (prob <= 0 || Math.random() >= prob) return { sent: false, reason: 'prob_skip' }

    const query = [String(replyText || '').slice(0, 90), String(userText || '').slice(0, 50)].filter(Boolean).join(' ')
    if (!query.trim()) return { sent: false, reason: 'empty_query' }

    try {
      const res = await this.stickerEngine.searchStickers({ query, limit: 6 })
      const minScore = Number(cfg.min_score ?? 0.46)
      const eligible = (res.items || []).filter(it => (it.score || 0) >= minScore)
      if (!eligible.length) return { sent: false, reason: 'below_min_score' }

      // 优先避开最近刚发过的 4 张表情，防复读
      const fresh = eligible.filter(it => !this.recentAutoStickerIds.includes(it.id))
      const pool = (fresh.length ? fresh : eligible).slice(0, 3)
      const chosen = pool[Math.floor(Math.random() * pool.length)]
      const row = this.store.getSticker(chosen.id)
      if (!row?.file_path) return { sent: false, reason: 'missing_file' }

      const gap = computeSegmentDelayMs(row.name, Math.min(900, s.chat?.segment_gap_ms ?? 1000))
      if (gap > 0) await new Promise(r => setTimeout(r, Math.min(1400, gap)))

      if (targetType === 'group') {
        await this.onebot.sendGroupImage(targetId, row.file_path, { asSticker: true })
      } else {
        await this.onebot.sendPrivateImage(targetId, row.file_path, { asSticker: true })
      }
      const sentAt = this.now()
      this.store.markStickerUsed(row.id)
      this.lastAutoStickerAt.set(key, sentAt)
      this.recentAutoStickerIds.push(row.id)
      if (this.recentAutoStickerIds.length > 6) this.recentAutoStickerIds.shift()
      const autoMediaId = canonicalMediaIdFromSha(row.content_hash) || `st_${String(row.id || '').slice(0, 12)}`
      const autoTags = ['sticker', row.emotion || ''].filter(Boolean)
      const autoSummary = [row.caption || row.name || '表情包', row.visible_text ? `「${row.visible_text}」` : ''].filter(Boolean).join(' ')
      const unifiedLine = formatMediaLine({
        action: '系统自动贴',
        id: autoMediaId,
        at: sentAt,
        tags: autoTags,
        summary: autoSummary,
        filePath: row.file_path || '',
        includePath: true,
      })
      try {
        this.onAutoMediaSent?.({
          targetType,
          targetId,
          kind: 'sticker',
          origin: 'auto',
          mediaId: autoMediaId,
          tags: autoTags,
          name: row.name,
          pack: row.pack_name || '',
          emotion: row.emotion || '',
          caption: row.caption || '',
          visible_text: row.visible_text || '',
          file_path: row.file_path || '',
          unifiedLine,
          turnStartedAt: Number(turnStartedAt || 0),
          at: sentAt,
        })
      } catch {}
      try {
        if (targetType === 'group') {
          const roleName = s.role_name || '大肥鱼'
          this._pushGroupHistory(String(targetId), { speaker: roleName, text: unifiedLine, isBot: true })
          this.store.appendGroupPublicEvent({ group_id: String(targetId), speaker: roleName, text: unifiedLine })
        } else {
          this.store.appendTimeline({ target_qq: String(targetId), role: 'assistant', content: unifiedLine })
        }
      } catch {}
      console.log(`[大肥鱼陪伴] 自动概率配图(${targetType}:${targetId}): 「${row.name}」(${row.pack_name}, score=${chosen.score})`)
      return { sent: true, sticker: chosen }
    } catch (err) {
      this.logger.warn?.('[大肥鱼陪伴] 自动配图发送跳过:', err?.message || err)
      return { sent: false, reason: String(err?.message || err) }
    }
  }

  _rememberGroupBotMsgId(msgId) {
    if (!msgId) return
    const key = String(msgId)
    this.groupBotMsgIds.add(key)
    if (this.groupBotMsgIds.size > 500) {
      const oldest = this.groupBotMsgIds.values().next().value
      if (oldest !== undefined) this.groupBotMsgIds.delete(oldest)
    }
  }

  dispose() {
    for (const [evtName, fn] of this._attachedHandlers.splice(0)) {
      try { this.onebot?.off?.(evtName, fn) } catch {}
    }
    for (const bucket of this.debounceBuckets.values()) {
      if (bucket?.timer) clearTimeout(bucket.timer)
    }
    this.debounceBuckets.clear()
    for (const gbucket of this.groupDebounceBuckets.values()) {
      if (gbucket?.timer) clearTimeout(gbucket.timer)
    }
    this.groupDebounceBuckets.clear()
    this.activeTurns.clear()
    this.activeGroups.clear()
  }

  attach() {
    const bind = (evtName, fn) => {
      this._attachedHandlers.push([evtName, fn])
      this.onebot.on(evtName, fn)
    }
    bind('private_message', evt => {
      const scene = isWeChatId(evt?.user_id) ? 'wechat' : 'qq_private'
      if (!this.canHandleScene(scene)) return
      console.log(`[大肥鱼陪伴:${this.store?.profileId || 'default'}] 收到私聊 user=${evt.user_id} msg=${evt.message_id} len=${(evt.text || '').length} imgs=${(evt.images || []).length} files=${(evt.files || []).length} cards=${(evt.cards || []).length}`)
      this.onPrivateMessage(evt).catch(err => console.error('[大肥鱼陪伴] onPrivateMessage 异常:', err?.stack || err))
    })
    bind('group_message', evt => {
      const scene = isWeChatId(evt?.group_id) ? 'wechat' : 'qq_group'
      if (!this.canHandleScene(scene)) return
      this.onGroupMessage(evt).catch(err => console.error('[大肥鱼陪伴] onGroupMessage 异常:', err?.stack || err))
    })
    bind('group_upload', evt => {
      const scene = isWeChatId(evt?.group_id) ? 'wechat' : 'qq_group'
      if (!this.canHandleScene(scene)) return
      this.onGroupFileUpload(evt).catch(err => console.error('[大肥鱼陪伴] onGroupFileUpload 异常:', err?.stack || err))
    })
    bind('friend_recall', evt => {
      const scene = isWeChatId(evt?.user_id) ? 'wechat' : 'qq_private'
      if (!this.canHandleScene(scene)) return
      try { this.onFriendRecall(evt) } catch (err) { console.error('[大肥鱼陪伴] onFriendRecall 异常:', err) }
    })
    bind('group_recall', evt => {
      const scene = isWeChatId(evt?.group_id) ? 'wechat' : 'qq_group'
      if (!this.canHandleScene(scene)) return
      try { this.onGroupRecall(evt) } catch (err) { console.error('[大肥鱼陪伴] onGroupRecall 异常:', err) }
    })
    bind('poke', evt => {
      const scene = isWeChatId(evt?.user_id) ? 'wechat' : 'qq_private'
      if (!this.canHandleScene(scene)) return
      this.onPoke(evt).catch(err => console.error('[大肥鱼陪伴] onPoke 异常:', err))
    })
    bind('group_poke', evt => {
      const scene = isWeChatId(evt?.group_id) ? 'wechat' : 'qq_group'
      if (!this.canHandleScene(scene)) return
      this.onGroupPoke(evt).catch(err => console.error('[大肥鱼陪伴] onGroupPoke 异常:', err))
    })
  }

  _isOwnerIdentity(userId, nickname = '') {
    const s = this.store.getSettings()
    if (isWeChatId(userId)) {
      const ownerWx = normalizeWeChatChatName(s.wechat?.owner_name || '')
      if (!ownerWx) return false
      const resolved = normalizeWeChatChatName(nickname || this.onebot?.wechat?.resolveChatName?.(userId) || '')
      return Boolean(resolved && resolved === ownerWx)
    }
    const ownerQq = String(s.onebot?.owner_qq || '').trim()
    return Boolean(ownerQq && String(userId) === ownerQq)
  }

  /** 若开启主人微信合并进 QQ 会话，则返回 QQ owner_qq 作为大脑/记忆会话键；回信仍用原始 userId 走微信 */
  _resolvePrivateBrainTarget(userId, nickname = '') {
    const s = this.store.getSettings()
    const isWx = isWeChatId(userId)
    if (isWx && s.wechat?.merge_owner_to_qq !== false && this._isOwnerIdentity(userId, nickname)) {
      const ownerQq = String(s.onebot?.owner_qq || '').trim()
      if (ownerQq) {
        return { brainUserId: ownerQq, channel: 'wechat', mergedFromWechat: true }
      }
    }
    return { brainUserId: String(userId), channel: isWx ? 'wechat' : 'qq', mergedFromWechat: false }
  }

  isAllowedUser(userId, evt = null) {
    if (isWeChatId(userId)) {
      const wcfg = this.store.getSettings().wechat || {}
      if (wcfg.enabled !== true) return false
      const chatName = normalizeWeChatChatName(evt?.nickname || this.onebot?.wechat?.resolveChatName?.(userId) || '')
      if (this.onebot?.wechat?.isAllowedPrivateChat && chatName) {
        return this.onebot.wechat.isAllowedPrivateChat(chatName)
      }
      return wcfg.allow_all_private !== false
    }
    const cfg = this.store.getSettings().onebot || {}
    const list = (cfg.allowed_private_qqs || []).map(String).filter(Boolean)
    if (cfg.owner_qq) list.push(String(cfg.owner_qq))
    return list.includes(String(userId))
  }

  onGroupRecall(evt) {
    const gid = String(evt?.group_id || '')
    const mid = String(evt?.message_id || '')
    if (!gid || !mid) return
    this.groupEngagedWindow.discardMessage(gid, mid)
    const bucket = this.groupDebounceBuckets.get(gid)
    if (bucket) {
      bucket.items = bucket.items.filter(it => String(it.evt?.message_id || '') !== mid)
    }
  }

  async onPoke(evt) {
    const settings = this.store.getSettings()
    if (!settings.enabled || !settings.chat?.poke_enabled) return
    if (!this.isAllowedUser(evt.user_id)) return
    if (evt.self_id && evt.target_id && evt.target_id !== evt.self_id) return
    const callName = settings.role_name || '大肥鱼'
    const soulKnobs = resolveSoulBehaviorKnobs(settings)
    if (Math.random() < soulKnobs.pokeBackProbability) {
      this.onebot.sendFriendPoke?.(evt.user_id).catch(() => {})
    }
    // 戳一戳直接走正常私聊消息路线，当成轻轻叫了自己的名字
    await this.onPrivateMessage({
      user_id: String(evt.user_id),
      message_id: `poke-${this.now()}`,
      nickname: '',
      text: callName,
      images: [],
      received_at: this.now(),
    })
  }

  async onGroupPoke(evt) {
    const settings = this.store.getSettings()
    if (!settings.enabled || !settings.chat?.poke_enabled) return
    if (!evt.group_id || !this.isAllowedGroup(evt.group_id)) return
    if (evt.self_id && evt.target_id && evt.target_id !== evt.self_id) return
    if (evt.self_id && String(evt.user_id) === String(evt.self_id)) return
    const callName = settings.role_name || '大肥鱼'
    // 群聊戳一戳同样走正常群聊消息路线，当成在群里叫了自己的名字
    await this.onGroupMessage({
      group_id: String(evt.group_id),
      user_id: String(evt.user_id),
      self_id: String(evt.self_id || ''),
      message_id: `gpoke-${this.now()}`,
      nickname: '',
      text: callName,
      images: [],
      mentioned_self: true,
      received_at: this.now(),
    })
  }

  onFriendRecall(evt) {
    const settings = this.store.getSettings()
    if (!this.isAllowedUser(evt.user_id)) return
    const cached = this.recentInboundText.get(evt.message_id)
    this.store.recordRecall({
      target_qq: evt.user_id,
      message_id: evt.message_id,
      content_excerpt: cached?.text || '',
    })
    // M9：撤回消息同步从待总结记忆队列剔除，防止已撤回内容被沉淀进长期记忆
    if (cached?.text) {
      this.recallVault.record(`private:${evt.user_id}`, cached.text, this.now())
      try {
        this.memoryAdapter?.discardRecentTurn?.({
          personaId: 'default',
          channel: 'qq',
          sessionId: this.store.privateSessionId(evt.user_id),
          text: cached.text,
        })
      } catch {}
    }
    if (settings.chat?.recall_silence_enabled === false) return

    // 1. 从防抖缓冲中移除被撤回的消息
    const bucket = this.debounceBuckets.get(evt.user_id)
    if (bucket) {
      bucket.messages = bucket.messages.filter(m => m.message_id !== evt.message_id)
      if (!bucket.messages.length) {
        clearTimeout(bucket.timer)
        this.debounceBuckets.delete(evt.user_id)
      }
    }
    // 2. 如果正在生成回复且触发消息被撤回，标记本轮取消
    const active = this.activeTurns.get(evt.user_id)
    if (active && active.messageIds.has(evt.message_id)) {
      active.cancelled = true
    }
  }

  _isDuplicateFileEvent(scope, fileInfo) {
    const id = String(fileInfo?.file_id || fileInfo?.id || '').trim()
    const key = id
      ? `${scope}:id:${id}`
      : `${scope}:name:${String(fileInfo?.name || '')}:${Number(fileInfo?.size || 0)}`
    const now = this.now()
    if (this.seenFileKeys.size > 200) {
      for (const [k, ts] of this.seenFileKeys.entries()) {
        if (now - ts > 15000) this.seenFileKeys.delete(k)
      }
    }
    const prev = this.seenFileKeys.get(key)
    if (prev && now - prev < 12000) return true
    this.seenFileKeys.set(key, now)
    return false
  }

  /** 统一展开入站消息中的消息引用、小程序/JSON/XML卡片、QQ文件与合并转发记录 */
  async _enrichIncomingEvent(evt, { targetType, targetId }) {
    const prefixes = []
    const extras = []
    const extraImages = []
    let replyTargetIsSelf = Boolean(evt.reply_target_is_self)
    let replySummary = ''

    if (evt.reply_to_id && typeof this.onebot?.resolveReplyMessage === 'function') {
      const quoted = await this.onebot.resolveReplyMessage(evt.reply_to_id, {
        selfId: evt.self_id || '',
      }).catch(() => null)
      if (quoted?.ok) {
        if (quoted.is_self) replyTargetIsSelf = true
        if (quoted.text) {
          replySummary = quoted.text
          prefixes.push(quoted.text)
        }
        if (quoted.images?.length) {
          extraImages.push(...quoted.images)
        }
      }
    }

    if (evt.cards?.length && typeof this.onebot?.resolveCards === 'function') {
      const cardText = await this.onebot.resolveCards(evt.cards).catch(() => '')
      if (cardText) extras.push(cardText)
    }
    if (evt.files?.length) {
      const inboxDir = this.store?.workspaceDir ? join(this.store.workspaceDir, 'qq-inbox') : ''
      const scope = `${targetType}:${targetId}`
      for (const f of evt.files.slice(0, 3)) {
        if (this._isDuplicateFileEvent(scope, f)) continue
        if (typeof this.onebot?.downloadQqFile === 'function') {
          const parseOfficeDoc = this.store?.getSettings?.()?.perception?.office_doc_parse_enabled !== false
          const dl = await this.onebot.downloadQqFile(f, { targetType, targetId, inboxDir, parseOfficeDoc }).catch(err => ({
            ok: false,
            name: f?.name || '未命名文件',
            size: f?.size || 0,
            reason: String(err?.message || err),
          }))
          if (dl?.ok) {
            const head = `[收到QQ文件] 文件名：${dl.name} | 大小：${formatFileSize(dl.size)} | 本地路径：${dl.localPath}`
            extras.push(dl.preview
              ? `${head}\n【文件内容预览】\n${dl.preview}`
              : `${head}（可用 read 工具查看内容）`)
          } else {
            extras.push(`[收到QQ文件] 文件名：${dl?.name || f?.name || '未命名文件'} | 大小：${formatFileSize(dl?.size || f?.size || 0)} | 未自动下载（${dl?.reason || '未知原因'}）`)
          }
        } else {
          extras.push(`[收到QQ文件] 文件名：${f?.name || '未命名文件'} | 大小：${formatFileSize(f?.size || 0)}`)
        }
      }
    }
    if ((evt.forward_ids?.length || evt.forward_nodes?.length)) {
      if (typeof this.onebot?.resolveForwardMessagesDetailed === 'function') {
        const fw = await this.onebot.resolveForwardMessagesDetailed(evt.forward_ids || [], {
          fallbackMessageId: evt.message_id || '',
          inlineNodes: evt.forward_nodes || [],
        }).catch(() => ({ text: '', images: [] }))
        if (fw?.text) extras.push(fw.text)
        else extras.push('[收到合并转发聊天记录（暂时未能拉取到具体内容）]')
        if (fw?.images?.length) extraImages.push(...fw.images)
      } else if (typeof this.onebot?.resolveForwardMessages === 'function') {
        const fwText = await this.onebot.resolveForwardMessages(evt.forward_ids || []).catch(() => '')
        if (fwText) extras.push(fwText)
        else extras.push('[收到合并转发聊天记录（暂时未能拉取到具体内容）]')
      } else {
        extras.push('[收到合并转发聊天记录]')
      }
    }

    if (!prefixes.length && !extras.length && !extraImages.length && replyTargetIsSelf === Boolean(evt.reply_target_is_self)) {
      return evt
    }

    // 合并图片：优先保留当前消息本身的图片，再补充被引用消息或合并转发中的图片（去重、上限 6 张）
    let mergedImages = evt.images || []
    if (extraImages.length) {
      const seen = new Set()
      const out = []
      for (const img of [...(evt.images || []), ...extraImages]) {
        if (!img || out.length >= 6) break
        const key = String(img.url || img.file || img.path || '').trim()
        if (!key || seen.has(key)) continue
        seen.add(key)
        out.push(img)
      }
      mergedImages = out
    }

    return {
      ...evt,
      raw_text: evt.raw_text ?? evt.text,
      text: [...prefixes, evt.text, ...extras].filter(Boolean).join('\n'),
      images: mergedImages,
      reply_target_is_self: replyTargetIsSelf,
      ...(replySummary ? { reply_summary: replySummary } : {}),
    }
  }

  async onGroupFileUpload(evt) {
    const settings = this.store.getSettings()
    if (!settings.enabled) return
    if (!evt?.group_id || !this.isAllowedGroup(evt.group_id)) return
    if (!evt.file) return
    await this.onGroupMessage({
      group_id: String(evt.group_id),
      user_id: String(evt.user_id || ''),
      self_id: String(evt.self_id || ''),
      message_id: `gupload-${evt.file.id || this.now()}`,
      nickname: '',
      text: '',
      images: [],
      files: [evt.file],
      cards: [],
      mentioned_self: false,
      mentioned_ids: [],
      reply_to_id: '',
      from_group_upload: true,
      received_at: evt.received_at || this.now(),
    })
  }

  async onPrivateMessage(evt) {
    const settings = this.store.getSettings()
    if (!settings.enabled) return
    if (!this.isAllowedUser(evt.user_id, evt)) return
    this.proactive?.noteUserActivity?.()
    try { this.life?.onWokenUpByUser?.() } catch {}
    if (evt.nickname) {
      try { this.store.upsertPersonProfile(evt.user_id, { nickname: evt.nickname }) } catch {}
    }

    // 卡片转真实链接、文件自动下载到工作区 inbox、合并转发自动展开
    evt = await this._enrichIncomingEvent(evt, { targetType: 'private', targetId: evt.user_id })

    if (evt.message_id) {
      this.recentInboundText.set(evt.message_id, { userId: evt.user_id, text: evt.text })
      if (this.recentInboundText.size > 200) {
        const firstKey = this.recentInboundText.keys().next().value
        this.recentInboundText.delete(firstKey)
      }
    }

    // 私聊收藏表情包快捷入口：发送或引用图片并附带「收藏表情 <名称/情绪>」（零 Token）
    const cmdText = String(evt.raw_text ?? evt.text ?? '').trim()
    if (evt.images?.length && /^收藏表情(?:\s+(.*))?$/.test(cmdText)) {
      const arg = cmdText.replace(/^收藏表情\s*/, '').trim()
      const parts = arg ? arg.split(/\s+/) : []
      const name = parts[0] || `私聊表情_${new Date().toTimeString().slice(0, 5).replace(':', '')}`
      const emotion = parts[1] || '通用'
      const tags = parts.slice(2).join(' ')
      try {
        const resolved = await this.onebot.resolveImage(evt.images[0])
        if (!resolved?.bytes) {
          const msg = '收藏失败：没拉取到图片数据，稍后再试试吧~'
          await this.onebot.sendPrivateText(evt.user_id, msg)
          Promise.resolve(this.onMirrorQqToSession?.({ userId: evt.user_id, userText: evt.text, assistantText: msg, reason: 'shortcut_sticker' })).catch(() => {})
          return
        }
        const saved = this.store.addSticker({
          name,
          emotion,
          tags,
          bytes: resolved.bytes,
          media_type: resolved.mediaType || 'image/png',
          source_type: 'qq_collect',
        })
        this.stickerEngine?.embedSingleSticker?.(saved.id).catch(() => {})
        this.onebot.addCustomFace?.(saved.file_path).catch(() => {})
        const okMsg = `已收藏表情包「${saved.name}」（情绪：${saved.emotion}）并尝试同步到 QQ 收藏表情！以后聊天合适的时候我会拿出来用~`
        await this.onebot.sendPrivateText(evt.user_id, okMsg)
        Promise.resolve(this.onMirrorQqToSession?.({ userId: evt.user_id, userText: evt.text, assistantText: okMsg, reason: 'shortcut_sticker' })).catch(() => {})
      } catch (err) {
        const errMsg = `收藏表情失败：${err?.message || err}`
        await this.onebot.sendPrivateText(evt.user_id, errMsg)
        Promise.resolve(this.onMirrorQqToSession?.({ userId: evt.user_id, userText: evt.text, assistantText: errMsg, reason: 'shortcut_sticker' })).catch(() => {})
      }
      return
    }

    // 快捷指令立即响应（不走防抖、不消耗模型 Token；同时镜像同步到 QQ 主会话保持记录一致）
    const cmdBrainUserId = this._resolvePrivateBrainTarget(evt.user_id, evt.nickname || '').brainUserId
    if (evt.text && !evt.images?.length) {
      // P75：手机高危支付/结账 10 位哈希口令二次确认（零 Token 即时生效，兼容微信合并主人态）
      const checkoutReply = this.phoneSubAgent?.checkoutGuard?.handleOwnerReply?.(evt.text, cmdBrainUserId)
      if (checkoutReply?.message) {
        await this.onebot.sendPrivateText(evt.user_id, checkoutReply.message)
        Promise.resolve(this.onMirrorQqToSession?.({ userId: cmdBrainUserId, userText: evt.text, assistantText: checkoutReply.message, reason: 'shortcut_checkout' })).catch(() => {})
        return
      }
      // P12：零 Token 临时暂停/恢复主动联系快捷指令
      const pauseMatch = /^(?:暂停主动|暂停联系|闭关)(?:\s+(\d{1,3})\s*(?:小时|h)?)?$/.exec(String(evt.text || '').trim())
      if (pauseMatch && this.proactive?.contactPause) {
        const hrs = Math.max(1, Math.min(336, Number(pauseMatch[1] || 24)))
        this.proactive.contactPause.pause(cmdBrainUserId, { durationHours: hrs, reason: '主人快捷暂停' })
        const pauseMsg = `好嘞，接下来 ${hrs} 小时先不主动打扰你，想随时叫我就直接发消息，或发「恢复联系」提前解除喵～`
        await this.onebot.sendPrivateText(evt.user_id, pauseMsg)
        Promise.resolve(this.onMirrorQqToSession?.({ userId: cmdBrainUserId, userText: evt.text, assistantText: pauseMsg, reason: 'shortcut_pause' })).catch(() => {})
        return
      }
      if (/^(?:恢复主动|恢复联系)$/.test(String(evt.text || '').trim()) && this.proactive?.contactPause) {
        this.proactive.contactPause.resume(cmdBrainUserId)
        const resumeMsg = '收到，已经恢复日常主动找你聊天啦！'
        await this.onebot.sendPrivateText(evt.user_id, resumeMsg)
        Promise.resolve(this.onMirrorQqToSession?.({ userId: cmdBrainUserId, userText: evt.text, assistantText: resumeMsg, reason: 'shortcut_resume' })).catch(() => {})
        return
      }
      const shortcutReply = await this.handleShortcutCommand(evt.user_id, evt.text, cmdBrainUserId)
      if (shortcutReply !== null) {
        if (shortcutReply) {
          await this.onebot.sendPrivateText(evt.user_id, shortcutReply)
          Promise.resolve(this.onMirrorQqToSession?.({ userId: cmdBrainUserId, userText: evt.text, assistantText: shortcutReply, reason: 'shortcut_cmd' })).catch(() => {})
        }
        return
      }
    }

    // 未完话头：48 小时内用户首次回复，自动将已发送的 open 话头标为 followup_review
    this._promoteFollowupsForReview(evt.user_id)

    const chat = settings.chat || {}
    const now = this.now()

    // 若关闭防抖且当前没有正在进行的回复轮次，直接发送；若已有轮次在跑，仍入桶排队避免并发吞回复
    if (!chat.debounce_enabled && !this.activeTurns.has(evt.user_id)) {
      await this._flushBatch(evt.user_id, [evt])
      return
    }

    let bucket = this.debounceBuckets.get(evt.user_id)
    if (!bucket) {
      bucket = { messages: [], startedAt: now, timer: null }
      this.debounceBuckets.set(evt.user_id, bucket)
    }
    bucket.messages.push(evt)
    if (bucket.timer) {
      clearTimeout(bucket.timer)
      bucket.timer = null
    }

    // 上一轮模型仍在思考/发送中：
    // 若尚未发出首条气泡且未用过本轮打断，触发 Pre-first-token Steering 合并补话原地重跑（每轮最多 1 次）
    const activeTurn = this.activeTurns.get(evt.user_id)
    if (activeTurn) {
      if (
        chat.pre_first_token_steering_enabled !== false &&
        !activeTurn.firstBubbleSent &&
        !activeTurn.steeringUsed &&
        !activeTurn.cancelled
      ) {
        activeTurn.steered = true
        activeTurn.abortSteering?.()
      }
      return
    }

    const elapsed = now - bucket.startedAt
    const cap = chat.debounce_total_cap_ms ?? 12000
    const remainingCap = Math.max(0, cap - elapsed)
    const minWait = chat.debounce_min_ms ?? 3500
    const maxWait = chat.debounce_max_ms ?? 5500
    const hasImages = Boolean(evt.images && evt.images.length > 0)
    // 对数平滑曲线：短句多等一拍，长句平滑收敛到 minWait；带图消息短延迟合并前文
    const adaptive = computeDebounceDelayMs(evt.text, { minWait, maxWait, hasImages })
    const delay = Math.min(adaptive, remainingCap)

    this._scheduleBucketFlush(evt.user_id, delay)
  }

  _scheduleBucketFlush(userId, delayMs) {
    const bucket = this.debounceBuckets.get(userId)
    if (!bucket) return
    if (bucket.timer) clearTimeout(bucket.timer)
    bucket.timer = setTimeout(() => {
      this._drainUserBucket(userId)
    }, Math.max(0, delayMs))
  }

  _drainUserBucket(userId) {
    const current = this.debounceBuckets.get(userId)
    if (!current) return
    current.timer = null
    if (this.activeTurns.has(userId)) return
    this.debounceBuckets.delete(userId)
    if (current.messages.length) {
      this._flushBatch(userId, current.messages).catch(err => {
        console.error('[大肥鱼陪伴] 处理私聊批次失败:', err?.stack || err?.message || err)
        this.logger.warn?.('[大肥鱼陪伴] 处理私聊批次失败:', err?.message)
      })
    }
  }

  _promoteFollowupsForReview(userId) {
    const settings = this.store.getSettings()
    const windowMs = (settings.proactive?.followup_window_hours ?? 48) * 3600000
    const openRows = this.store.listFollowups(userId, ['open'])
    const now = this.now()
    for (const row of openRows) {
      if (row.sent_at > 0 && now - row.sent_at <= windowMs) {
        this.store.updateFollowup(row.id, { status: 'followup_review' })
      }
    }
  }

  shouldGoodnightSilence(userId, mergedText, hasImages) {
    const settings = this.store.getSettings()
    if (!settings.chat?.goodnight_silence_enabled) return false
    if (hasImages || !mergedText || /[?？]/.test(mergedText)) return false
    const last = this.lastAssistantText.get(userId)
    if (!last || this.now() - last.at > 30 * 60000) return false
    return ASSISTANT_FAREWELL_RE.test(last.text) && FAREWELL_RE.test(mergedText)
  }

  async _flushBatch(userId, messages, { steeringUsed = false, timelineRecordedCount = 0 } = {}) {
    const mergedText = messages.map(m => m.text).filter(Boolean).join('\n').trim()
    const images = messages.flatMap(m => m.images || [])
    if (!mergedText && !images.length) return

    if (this.shouldGoodnightSilence(userId, mergedText, images.length > 0)) {
      this.logger.info?.(`[大肥鱼陪伴] 私聊收尾沉默：跳过回复 ${userId}`)
      return
    }

    const messageIds = new Set(messages.map(m => m.message_id).filter(Boolean))
    const lastMsgId = messages[messages.length - 1]?.message_id || ''
    let resolveSteerAbort = null
    const steerAbortPromise = new Promise(resolve => { resolveSteerAbort = resolve })
    const turnState = {
      messageIds,
      cancelled: false,
      firstBubbleSent: false,
      steeringUsed,
      steered: false,
      preToolTexts: [],
      abortSteering: () => resolveSteerAbort?.('__STEERED__'),
    }
    this.activeTurns.set(userId, turnState)

    const settings = this.store.getSettings()
    const turnStartedAt = this.now()
    if (settings.qq_social?.typing_indicator_enabled !== false) {
      this.onebot.setInputStatus?.(userId, 1)
    }

    try {
      const nickname = messages[0]?.nickname || ''
      const { brainUserId, channel: msgChannel, mergedFromWechat } = this._resolvePrivateBrainTarget(userId, nickname)
      const unrecordedMsgs = messages.slice(Math.max(0, Number(timelineRecordedCount) || 0))
      const unrecordedText = unrecordedMsgs.map(m => m.text).filter(Boolean).join('\n').trim()
      if (unrecordedText) this.store.appendTimeline({ target_qq: brainUserId, role: 'user', content: mergedFromWechat ? `[微信] ${unrecordedText}` : unrecordedText })
      // P3：睡眠回复闸门与硬危机穿透检测（开启 sleep_rest_gate_enabled 时非急事柔缓处理）
      const lifeState = typeof this.life?.tickLifeState === 'function' ? this.life.tickLifeState() : null
      const restVerdict = evaluateRestGate({
        sleepStage: lifeState?.sleep_stage || 'awake',
        text: mergedText,
        restGateEnabled: settings.life?.sleep_rest_gate_enabled === true,
      })
      if (restVerdict.defer) {
        this.logger.info?.(`[大肥鱼陪伴] 睡眠回复闸门：大肥鱼睡着中，暂缓回复 ${userId}`)
        return
      }
      // P5：忙碌回复闸门（日程表处于忙碌时段且非危机时，柔缓简短先应一声）
      const todayKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(this.now())
      const bjParts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(this.now()).split(':')
      const nowMins = Number(bjParts[0] || 0) * 60 + Number(bjParts[1] || 0)
      const busyVerdict = evaluateBusyReplyGate({
        schedule: (settings.life?.auto_schedule_enabled !== false && typeof this.store.getSchedule === 'function') ? this.store.getSchedule(todayKey) : [],
        currentActivity: lifeState?.current_activity || '',
        text: mergedText,
        nowMinutes: nowMins,
        enabled: settings.life?.busy_reply_gate_enabled === true,
      })
      // P37：仅当主人明确追问“我刚才撤回了啥”时附带最近 5 条撤回摘要
      const recallNote = (settings.chat?.recall_vault_enabled !== false && this.recallVault.shouldRevealToOwner(mergedText))
        ? this.recallVault.buildOwnerRecallHint(`private:${brainUserId}`, this.now())
        : ''
      const sourcePrefix = mergedFromWechat ? '[来自微信私聊，回复文字和表情包都将直接发到微信] ' : ''
      const enrichedPrivateText = [sourcePrefix + mergedText, restVerdict.sleepContextNote, busyVerdict.busyContextNote, recallNote].filter(Boolean).join('\n')
      // 微信并行预热：模型思考的同时提前切进该聊天窗，回复出炉后直接原地秒发
      if (isWeChatId(userId)) this.onebot.prewarmTarget?.(userId)
      const modelPromise = this.sendToModel({
        userId: brainUserId,
        replyTargetId: userId,
        nickname,
        text: enrichedPrivateText,
        images,
        messageIds: [...messageIds],
        onPreToolText: async preText => {
          if (turnState.cancelled || turnState.steered || !preText) return
          turnState.firstBubbleSent = true
          const cleanedPre = applyReplacementRules(preText, settings.chat?.replacement_rules)
          const preSegs = smartSegmentText(cleanedPre, {
            enabled: settings.chat?.segmentation_enabled !== false,
            maxParts: settings.chat?.segment_max_parts ?? 4,
            minChars: settings.chat?.segment_min_chars ?? 5,
          })
          for (const seg of preSegs) {
            if (turnState.cancelled || turnState.steered) break
            await this.onebot.sendPrivateText(userId, seg)
            turnState.preToolTexts.push(seg)
          }
          if (preSegs.length && !turnState.cancelled && !turnState.steered) {
            this.store.appendTimeline({ target_qq: brainUserId, role: 'assistant', content: preSegs.join('\n') })
          }
        },
      })
      modelPromise.catch(() => {})
      let replyText
      try {
        replyText = await Promise.race([modelPromise, steerAbortPromise])
      } catch (err) {
        const failure = classifyTurnFailure(err)
        this.logger.warn?.(`[大肥鱼陪伴] 私聊模型调用失败(${failure.kind}):`, err?.message || err)
        if (failure.kind === 'transient' && failure.userMessage && !turnState.cancelled && !turnState.steered) {
          await this.onebot.sendPrivateText(userId, failure.userMessage).catch(() => {})
          Promise.resolve(this.onMirrorQqToSession?.({ userId: brainUserId, assistantText: failure.userMessage, reason: 'transient_fallback' })).catch(() => {})
        }
        return
      }

      if (turnState.steered || replyText === '__STEERED__') {
        const pending = this.debounceBuckets.get(userId)
        this.debounceBuckets.delete(userId)
        if (pending?.timer) clearTimeout(pending.timer)
        const combined = [...messages, ...(pending?.messages || [])]
        // 先真中止并抹除旧的半成品回合，避免旧回合继续调工具或留下脏上下文
        try { await this.onAbortPrivateTurn?.(brainUserId) } catch {}
        this.activeTurns.delete(userId)
        this.logger.info?.(`[大肥鱼陪伴] 首字前补话打断：合并 ${combined.length} 条消息原地重跑 (${userId})`)
        await this._flushBatch(userId, combined, { steeringUsed: true, timelineRecordedCount: messages.length })
        return
      }

      if (turnState.cancelled) {
        this.logger.info?.(`[大肥鱼陪伴] 撤回沉默：触发消息已撤回，拦截发往 ${userId} 的回复并抹除会话记录`)
        try { this.onSuppressLastPrivateTurn?.(brainUserId, { reason: 'recall_silence', includeUser: true }) } catch {}
        return
      }
      turnState.firstBubbleSent = true
      const manualVoice = this.lastManualVoice.get(`private:${userId}`)
      const spokeManually = Boolean(manualVoice && manualVoice.at >= turnStartedAt)
      const sentStickerManually = (this.lastManualStickerAt.get(`private:${userId}`) || 0) >= turnStartedAt
      const preToolCombined = turnState.preToolTexts.join('\n').trim()
      try { this.onAutoMediaSent?.({ targetType: 'private', targetId: userId, kind: 'clear_before', beforeTs: turnStartedAt }) } catch {}

      const isSilenceReply = /^\s*(?:\[SILENCE\]|‹silence›|<silence>|NO_REPLY)\s*$/i.test(String(replyText || ''))
      if (!replyText || isSilenceReply) {
        const deliveredSummary = [preToolCombined, spokeManually && manualVoice.text ? manualVoice.text : ''].filter(Boolean).join('\n').trim()
        if (deliveredSummary || sentStickerManually) {
          if (deliveredSummary) this.lastAssistantText.set(userId, { text: deliveredSummary, at: this.now() })
          if (spokeManually && manualVoice.text) {
            this.store.appendTimeline({ target_qq: brainUserId, role: 'assistant', content: `[语音] ${manualVoice.text}` })
          }
          const memReply = deliveredSummary || '[已发表情/媒体回应]'
          try {
            this.memoryAdapter?.afterReply({
              personaId: 'default',
              channel: msgChannel,
              sessionId: this.store.privateSessionId(brainUserId),
              userId: brainUserId,
              mergedUserText: mergedText,
              assistantReply: memReply,
            })
          } catch {}
          try {
            if (mergedText) {
              this.learningAdapter?.ingestMessage({
                channel: msgChannel,
                chatType: 'private',
                targetId: String(brainUserId),
                userId: String(brainUserId),
                userName: String(nickname || brainUserId),
                role: 'user',
                content: mergedText,
              })
            }
            if (deliveredSummary) {
              this.learningAdapter?.ingestMessage({
                channel: msgChannel,
                chatType: 'private',
                targetId: String(brainUserId),
                userId: 'assistant',
                userName: settings.role_name || '大肥鱼',
                role: 'assistant',
                content: deliveredSummary,
              })
            }
          } catch {}
        } else {
          // 未发出任何消息（如模型返回 [SILENCE]）：去掉会话里的沉默助手草稿，保留用户已发出的原话
          try { this.onSuppressLastPrivateTurn?.(brainUserId, { reason: 'private_silence', includeUser: false }) } catch {}
        }
        return
      }

      const cleanedReply = applyReplacementRules(replyText, settings.chat?.replacement_rules)
      const segments = smartSegmentText(cleanedReply, {
        enabled: settings.chat?.segmentation_enabled !== false,
        maxParts: settings.chat?.segment_max_parts ?? 4,
        minChars: settings.chat?.segment_min_chars ?? 5,
      })
      const joined = segments.join('\n')

      // 若开启自动转语音且命中概率，根据 also_send_text 决定发纯语音或语音+文字
      const autoVoice = await this.maybeSendAutoVoice({ targetType: 'private', targetId: userId, replyText: joined, rawReplyText: replyText, settings, turnStartedAt })
      const skipText = autoVoice.sent && settings.tts?.also_send_text !== true

      if (!skipText) {
        for (let i = 0; i < segments.length; i++) {
          if (turnState.cancelled) break
          await this.onebot.sendPrivateText(userId, segments[i])
          if (i < segments.length - 1) {
            if (settings.qq_social?.typing_indicator_enabled !== false) {
              this.onebot.setInputStatus?.(userId, 1)
            }
            const waitMs = computeSegmentDelayMs(segments[i + 1], settings.chat?.segment_gap_ms ?? 1000)
            if (waitMs > 0) await new Promise(r => setTimeout(r, waitMs))
          }
        }
      }
      this.lastAssistantText.set(userId, { text: joined, at: this.now() })
      if (joined) {
        this.store.appendTimeline({ target_qq: brainUserId, role: 'assistant', content: autoVoice.sent ? `[语音] ${joined}` : joined })
        try {
          const privSid = this.store.privateSessionId(brainUserId)
          const archivedUserText = this.consumeMediaArchiveText?.(privSid) || mergedText
          this.memoryAdapter?.afterReply({
            personaId: 'default',
            channel: msgChannel,
            sessionId: privSid,
            userId: brainUserId,
            mergedUserText: archivedUserText,
            assistantReply: joined,
          })
        } catch (err) {
          this.logger.warn?.('[大肥鱼陪伴] 五阶段记忆写入跳过:', err?.message || err)
        }
        try {
          if (mergedText) {
            this.learningAdapter?.ingestMessage({
              channel: msgChannel,
              chatType: 'private',
              targetId: String(brainUserId),
              userId: String(brainUserId),
              userName: String(nickname || brainUserId),
              role: 'user',
              content: mergedText,
            })
          }
          this.learningAdapter?.ingestMessage({
            channel: msgChannel,
            chatType: 'private',
            targetId: String(brainUserId),
            userId: 'assistant',
            userName: settings.role_name || '大肥鱼',
            role: 'assistant',
            content: joined,
          })
        } catch (err) {
          this.logger.warn?.('[大肥鱼陪伴] 私聊自学习采集跳过:', err?.message || err)
        }
      }
      if (!turnState.cancelled && joined) {
        await this.maybeSendAutoSticker({ targetType: 'private', targetId: userId, userText: mergedText, replyText: joined, settings, turnStartedAt })
      }
      if (!turnState.cancelled && joined) {
        this._recordPrivateGrowthAndExtract({ userId: brainUserId, userText: mergedText, replyText: joined, settings })
      }
    } finally {
      if (this.activeTurns.get(userId) === turnState) this.activeTurns.delete(userId)
      // 本轮彻底结束后，若期间有新消息蓄水在防抖桶里，自动接续触发下一轮，绝不丢消息也不吞回复
      const pending = this.debounceBuckets.get(userId)
      if (pending?.messages?.length && !this.activeTurns.has(userId) && !pending.timer) {
        const chatCfg = this.store.getSettings().chat || {}
        const elapsed = this.now() - pending.startedAt
        const cap = chatCfg.debounce_total_cap_ms ?? 12000
        const tailDelay = !chatCfg.debounce_enabled || elapsed >= cap ? 0 : 350
        this._scheduleBucketFlush(userId, tailDelay)
      }
      // 注意：QQ 底层 Oidb0xcd4 中 event_type=0 表示「对方正在说话...」而非清除；
      // 发出消息后 QQ 客户端会自动清除「正在输入...」，绝不再发送 event_type=0
    }
  }

  /** 转发非插件托管轮次（例如在 DSH WebUI 聊天框直接触发的回复）到 QQ，确保会话里大肥鱼说的每句话都能送到 QQ */
  async forwardUnmanagedPrivateReply({ qq, text, userText = '' } = {}) {
    const userId = String(qq || '').trim()
    const rawText = String(text || '').trim()
    if (!userId || !rawText || !this.onebot?.connected) return { sent: false }
    const settings = this.store.getSettings()
    const cleaned = applyReplacementRules(rawText, settings.chat?.replacement_rules)
    const segments = smartSegmentText(cleaned, {
      enabled: settings.chat?.segmentation_enabled !== false,
      maxParts: settings.chat?.segment_max_parts ?? 4,
      minChars: settings.chat?.segment_min_chars ?? 5,
    })
    if (!segments.length) return { sent: false }
    for (let i = 0; i < segments.length; i++) {
      await this.onebot.sendPrivateText(userId, segments[i])
      if (i < segments.length - 1) {
        if (settings.qq_social?.typing_indicator_enabled !== false) {
          this.onebot.setInputStatus?.(userId, 1)
        }
        const waitMs = computeSegmentDelayMs(segments[i + 1], settings.chat?.segment_gap_ms ?? 1000)
        if (waitMs > 0) await new Promise(r => setTimeout(r, waitMs))
      }
    }
    const joined = segments.join('\n')
    this.lastAssistantText.set(userId, { text: joined, at: this.now() })
    try {
      if (userText) this.store.appendTimeline({ target_qq: userId, role: 'user', content: userText })
      this.store.appendTimeline({ target_qq: userId, role: 'assistant', content: joined })
    } catch {}
    const fwdChan = isWeChatId(userId) ? 'wechat' : 'qq'
    try {
      this.memoryAdapter?.afterReply?.({
        personaId: 'default',
        channel: fwdChan,
        sessionId: this.store.privateSessionId(userId),
        userId,
        mergedUserText: userText || '',
        assistantReply: joined,
      })
    } catch {}
    try {
      if (userText) {
        this.learningAdapter?.ingestMessage?.({
          channel: fwdChan,
          chatType: 'private',
          targetId: userId,
          userId,
          role: 'user',
          content: userText,
        })
      }
      this.learningAdapter?.ingestMessage?.({
        channel: fwdChan,
        chatType: 'private',
        targetId: userId,
        userId: 'assistant',
        userName: settings.role_name || '大肥鱼',
        role: 'assistant',
        content: joined,
      })
    } catch {}
    this.logger.info?.(`[大肥鱼陪伴] 已将 DSH 主会话回复同步转发至 QQ(${userId}): ${joined.slice(0, 48)}`)
    return { sent: true, text: joined }
  }

  _recordGrowth(branch, delta, reason, { minGapMs = 25 * 60000 } = {}) {
    if (!this.growthTracker?.recordEvent) return null
    try {
      if (this.store.getSettings().life?.growth_tree_enabled === false) return null
      const nowMs = this.now()
      const last = this._growthThrottle.get(branch) || 0
      if (minGapMs > 0 && nowMs - last < minGapMs) return null
      this._growthThrottle.set(branch, nowMs)
      return this.growthTracker.recordEvent(branch, delta, reason)
    } catch {
      return null
    }
  }

  _recordPrivateGrowthAndExtract({ userId, userText = '', replyText = '', settings = null } = {}) {
    const cfg = settings || this.store.getSettings()
    const uText = String(userText || '').trim()
    const rText = String(replyText || '').trim()

    // 1. 成长树共情陪伴分支（带节流，绝不刷屏）
    if (uText.length >= 10 || rText.length >= 18) {
      const hasEmotion = /(?:难过|累|焦虑|崩溃|烦死了|委屈|开心|压力|失眠|孤单|想你|抱抱|安慰|生病|发烧|头疼|心情)/.test(uText)
      this._recordGrowth('empathy', hasEmotion ? 4 : 3, hasEmotion ? '接住主人情绪陪伴倾听' : '和主人日常暖心聊天', { minGapMs: 25 * 60000 })
    }

    // 2. 0-Token 强信号预筛：仅当用户明确提到未来待办或稳定习惯时，异步轻量提取未完话头 / 习惯小本本
    if (!uText || uText.length < 6 || typeof this.llmCall !== 'function') return
    const wantFollowup = cfg.proactive?.followup_enabled !== false
      && /(?:明天|后天|大后天|今晚|晚上|一会儿|等会|待会|下周|周末|过几天|回头|下个月|星期[一二三四五六日天]|周[一二三四五六日天]|礼拜[一二三四五六日天])/.test(uText)
      && /(?:要去|打算|准备|约了|面试|考试|体检|看病|复查|出差|比赛|开会|汇报|答辩|聚餐|去买|去修|去拿|去看|出发|旅游|交稿|发版|上线|提车|签合同|搬家|值班)/.test(uText)
    const wantHabit = Boolean(this.habitNotebook)
      && cfg.memory?.habit_notebook_enabled !== false
      && /(?:(?:我|咱)(?:一般|平时|通常|习惯|每次|总是|向来|从来不|最怕|最讨厌|最爱|一到|只要|很少|基本不)|习惯(?:了|在|用|吃|喝|睡|先|后))/.test(uText)

    if (!wantFollowup && !wantHabit) return

    this._extractFollowupAndHabitAsync({ userId, userText: uText, replyText: rText, wantFollowup, wantHabit }).catch(err => {
      this.logger.warn?.('[大肥鱼陪伴] 习惯/未完话头轻量提取跳过:', err?.message || err)
    })
  }

  async _extractFollowupAndHabitAsync({ userId, userText, replyText, wantFollowup, wantHabit }) {
    const prompt = [
      '请从下面这轮主人私聊发言中，克制、精准地判断是否包含可落盘的「未完话头」或「个人习惯三元组」。',
      '要求：宁缺毋滥，没有明确证据就返回 null；只输出纯 JSON，不要任何解释或代码块标记。',
      `输出格式：{"followup":${wantFollowup ? '{"topic":"15字内具体待跟进事件","due_hours":24,"context_note":"简短背景"} 或 null' : 'null'},"habit":${wantHabit ? '{"relation":"主人长期稳定习惯/偏好(6~36字)","condition":"适用条件(可空)","counterexample":"已知反例(可空)"} 或 null' : 'null'}}`,
      `主人说：${userText.slice(0, 260)}`,
      replyText ? `大肥鱼回复：${replyText.slice(0, 140)}` : '',
    ].filter(Boolean).join('\n')

    const raw = String(await this.llmCall(prompt, { maxTokens: 220 }) || '').trim()
    const match = raw.match(/\{[\s\S]*\}/)
    if (!match) return { followup: null, habit: null }
    let parsed = null
    try { parsed = JSON.parse(match[0]) } catch { return { followup: null, habit: null } }

    let addedFollowup = null
    let addedHabit = null

    if (wantFollowup && parsed?.followup && typeof parsed.followup === 'object') {
      const topic = String(parsed.followup.topic || '').trim().slice(0, 60)
      if (topic.length >= 3) {
        const existing = this.store.listFollowups(userId, ['open', 'followup_review']) || []
        const normTopic = topic.toLowerCase()
        const dup = existing.some(e => {
          const et = String(e.topic || '').trim().toLowerCase()
          return et && (et === normTopic || et.includes(normTopic) || normTopic.includes(et))
        })
        if (!dup) {
          const dueHours = Math.max(2, Math.min(168, Number(parsed.followup.due_hours) || 24))
          addedFollowup = this.store.addFollowup({
            target_qq: userId,
            topic,
            context_note: String(parsed.followup.context_note || userText).slice(0, 120),
            due_at: this.now() + dueHours * 3600000,
          })
          this._recordGrowth('memory', 4, `自动记下未完话头：${topic.slice(0, 18)}`, { minGapMs: 5 * 60000 })
        }
      }
    }

    if (wantHabit && this.habitNotebook && parsed?.habit && typeof parsed.habit === 'object') {
      const relation = String(parsed.habit.relation || '').trim().slice(0, 80)
      if (relation.length >= 4) {
        const res = this.habitNotebook.upsert({
          subject: '主人',
          relation,
          condition: String(parsed.habit.condition || '').trim().slice(0, 80),
          counterexample: String(parsed.habit.counterexample || '').trim().slice(0, 80),
        })
        if (res?.ok) {
          addedHabit = res.habit
          this._recordGrowth('memory', 5, `记录主人习惯：${relation.slice(0, 20)}`, { minGapMs: 5 * 60000 })
        }
      }
    }
    return { followup: addedFollowup, habit: addedHabit }
  }

  isAllowedGroup(groupId, evt = null) {
    if (isWeChatId(groupId)) {
      const wcfg = this.store.getSettings().wechat || {}
      if (wcfg.enabled !== true || wcfg.group_enabled === false) return false
      const groupName = normalizeWeChatChatName(evt?.group_name || this.onebot?.wechat?.resolveChatName?.(groupId) || '')
      if (this.onebot?.wechat?.isAllowedGroupChat && groupName) {
        return this.onebot.wechat.isAllowedGroupChat(groupName)
      }
      return wcfg.allow_all_groups !== false
    }
    const cfg = this.store.getSettings().onebot || {}
    if (cfg.group_enabled === false) return false
    const list = (cfg.allowed_group_qqs || []).map(String).filter(Boolean)
    return list.includes(String(groupId))
  }

  async handleGroupShortcutCommand(evt) {
    const text = String(evt.text || '').trim()
    const gid = String(evt.group_id)
    const uid = String(evt.user_id)
    const isOwner = this._isOwnerIdentity(uid, evt.nickname || '')

    if (text === '陪伴群 帮助') {
      return [
        '【大肥鱼陪伴 · 群聊指令】',
        '• 陪伴群 状态 — 查看本群白名单、LLM状态与空气守卫计数',
        '• 陪伴群 LLM状态 — 查看本群是否允许自动调用大模型',
        '• 陪伴群 好感度 — 查看大肥鱼对你的好感度档案',
        '• /remember 语境 => 表达 — 教大肥鱼记住一条群内表达',
        '• 陪伴群 关闭LLM / 禁用LLM — 仅主人可用，锁定本群静默',
        '• 陪伴群 开启LLM / 恢复LLM — 仅主人可用，恢复本群对话',
      ].join('\n')
    }
    if (text === '陪伴群 好感度' && this.learningAdapter) {
      return this.learningAdapter.queryAffection({ chatType: 'group', targetId: gid, userId: uid, fallbackName: evt.nickname || uid })
    }
    const remGroupMatch = text.match(/^(?:\/remember|记住表达)\s+(.+?)\s*(?:=>|->|：|:)\s*(.+)$/)
    if (remGroupMatch && this.learningAdapter) {
      const saved = this.learningAdapter.rememberExpression({
        chatType: 'group',
        targetId: gid,
        situation: remGroupMatch[1].trim(),
        label: remGroupMatch[2].trim().slice(0, 20),
        exampleReply: remGroupMatch[2].trim(),
      })
      return saved ? `记住啦！以后遇到「${saved.situation}」的时候，我会参考「${saved.example_reply}」这种表达~` : '没有解析到有效的表达内容。'
    }
    if (text === '陪伴群 状态' || text === '陪伴群 LLM状态') {
      const gs = this.store.getGroupState(gid)
      const turns = this.groupAirTurns.get(gid) || 0
      const cap = this.store.getSettings().onebot?.group_air_guard_max_turns ?? 5
      const activeLeft = Math.max(0, Math.ceil(((this.groupActiveUntil.get(gid) || 0) - this.now()) / 60000))
      const energy = Math.round(this._getGroupEnergy(gid))
      const lastDec = (this.groupDecisions.get(gid) || []).at(-1)
      const decBrief = lastDec ? `｜最近判定：${lastDec.reply ? '接话' : '静默'}(${lastDec.reason})` : ''
      return `【群 ${gid} 状态】LLM：${gs.llm_blocked ? '已关闭（静默）' : '已开启'}｜状态：${activeLeft > 0 ? `在场(余${activeLeft}分)` : '离场旁听'}｜精力：${energy}/100｜连聊：${turns}/${cap}${decBrief}`
    }
    if (text === '陪伴群 关闭LLM' || text === '陪伴群 禁用LLM') {
      if (!isOwner) return '只有主人可以切换群聊 LLM 开关哦。'
      this.store.setGroupLlmBlocked(gid, true, uid)
      return '已关闭本群 LLM 回复，接下来我会在本群保持静默。'
    }
    if (text === '陪伴群 开启LLM' || text === '陪伴群 恢复LLM') {
      if (!isOwner) return '只有主人可以切换群聊 LLM 开关哦。'
      this.store.setGroupLlmBlocked(gid, false, uid)
      this.groupAirTurns.set(gid, 0)
      return '已恢复本群 LLM 回复！'
    }
    return null
  }

  _ensureGroupHistoryHydrated(gid) {
    if (this.groupRecentBuffer.has(gid)) return
    const list = []
    try {
      const roleName = this.store.getSettings().role_name || '大肥鱼'
      const rows = this.store.listGroupPublicEventsByGroup?.(gid, 10) || []
      for (const r of rows.slice().reverse()) {
        list.push({
          speaker: r.speaker || '群友',
          text: r.text || '',
          isBot: r.speaker === roleName || r.speaker === '大肥鱼' || r.speaker === '小鲸鱼',
          at: Number(r.created_at || this.now()),
        })
      }
    } catch {}
    this.groupRecentBuffer.set(gid, list)
  }

  _pushGroupHistory(gid, entry) {
    this._ensureGroupHistoryHydrated(gid)
    const list = this.groupRecentBuffer.get(gid)
    list.push({ ...entry, at: this.now() })
    if (list.length > 14) list.splice(0, list.length - 14)
  }

  _getGroupEnergy(gid) {
    const onebotCfg = this.store.getSettings().onebot || {}
    const regenPerMin = Math.max(0, Number(onebotCfg.group_energy_regen_per_min ?? 5))
    const nowTs = this.now()
    const state = this.groupEnergy.get(gid)
    if (!state) {
      const init = { value: 100, updatedAt: nowTs }
      this.groupEnergy.set(gid, init)
      return 100
    }
    const elapsedMin = Math.max(0, (nowTs - state.updatedAt) / 60000)
    const recovered = Math.min(100, state.value + elapsedMin * regenPerMin)
    state.value = recovered
    state.updatedAt = nowTs
    return recovered
  }

  _consumeGroupEnergy(gid, replyText = '') {
    const cur = this._getGroupEnergy(gid)
    const cost = 14 + Math.min(20, String(replyText || '').length * 0.25)
    const next = Math.max(0, cur - cost)
    this.groupEnergy.set(gid, { value: next, updatedAt: this.now() })
    return next
  }

  _boostGroupEnergy(gid, floor = 60) {
    const cur = this._getGroupEnergy(gid)
    const next = Math.max(cur, floor)
    this.groupEnergy.set(gid, { value: next, updatedAt: this.now() })
    return next
  }

  _recordGroupDecision(gid, entry) {
    let list = this.groupDecisions.get(gid)
    if (!list) {
      list = []
      this.groupDecisions.set(gid, list)
    }
    list.push({ at: this.now(), ...entry })
    if (list.length > 10) list.splice(0, list.length - 10)
  }

  getGroupDiagnostics(gid = '') {
    const gids = gid ? [String(gid)] : [...new Set([...this.groupActiveUntil.keys(), ...this.groupEnergy.keys(), ...this.groupDecisions.keys()])]
    return gids.map(id => ({
      group_id: id,
      in_active_window: this.now() < (this.groupActiveUntil.get(id) || 0),
      active_left_min: Math.max(0, Math.ceil(((this.groupActiveUntil.get(id) || 0) - this.now()) / 60000)),
      energy: Math.round(this._getGroupEnergy(id)),
      air_turns: this.groupAirTurns.get(id) || 0,
      recent_decisions: (this.groupDecisions.get(id) || []).slice(-5),
    }))
  }

  /** 轻 PFC 4 路群聊语义仲裁（reply[stay/chime] | react_emoji | wait_more | silent），可选走本地 Laya System-1 预判 */
  async judgeGroupTopicRelevance(gid, { inActiveWindow = false } = {}) {
    this._ensureGroupHistoryHydrated(gid)
    const settings = this.store.getSettings()
    const roleName = settings.role_name || '小鲸鱼'
    const names = (settings.onebot?.group_address_names || ['大肥鱼', '小鲸鱼', '肥鱼']).join('/')
    const history = (this.groupRecentBuffer.get(gid) || []).slice(-10)
    if (!history.length) return { reply: false, strategy: 'silent', reason: 'empty' }
    const nowTs = this.now()
    const transcript = history.map(h => `[${formatGroupEventTime(h.at, nowTs)}] ${h.isBot ? `[你(${roleName})]` : h.speaker}：${h.text}`).join('\n')

    // 可选本地 Laya System-1 快速门控（仅在显式开启时调用，离线自动熔断降级至 System-2）
    const layaEnabled = settings.laya?.enabled === true || settings.onebot?.laya_gate_enabled === true
    if (layaEnabled && this.layaGate) {
      const s1 = await this.layaGate.arbitrateGroup({
        transcript,
        roleName,
        inActiveWindow,
        endpoint: settings.laya?.endpoint || '',
        timeoutMs: Number(settings.laya?.timeout_ms || 0),
      }).catch(() => null)
      if (s1 && !s1.escalate) {
        return {
          reply: Boolean(s1.reply),
          strategy: s1.strategy,
          reason: s1.reason,
          contextNote: s1.contextNote || '',
        }
      }
    }

    if (typeof this.llmCall !== 'function') return { reply: false, strategy: 'silent', reason: 'no_llm' }
    const modeRule = inActiveWindow
      ? `当前状态：你刚刚在群里发过言，正处于【在场活跃聊天】中。
- 先判断“最后一条消息是谁在对谁说”：如果 B 只是在简短回答 A 刚才问的问题（比如回一个人名/词/解释），并没有在叫你或问你 -> 优先 reply: false, strategy: "wait_more" 或 "silent"。
- 只有当群友明确在回应你、延续你刚参与的梗或话题、向全群抛话题/提问、或你顺着楼上完整上下文插嘴完全不突兀 -> reply: true, strategy: "stay"
- 如果群友发了好笑/可爱/共鸣的内容但没必要长篇接话，只贴个表情附和最自然 -> reply: false, strategy: "react_emoji"
- 群友两人私下对接事务、枯燥公告、或单发“嗯/好的/收到/哈哈/666”等无实质敷衍短词 -> reply: false, strategy: "silent"`
      : `当前状态：你目前在【离场旁听】潜水，支持在真正合适时「顺话题自然插一嘴」。
- **第一原则（先分清对话对象）**：如果最后一条消息只是 B 在简短回答 A 刚才的问题（例如 A 问“这是啥”，B 回了一个词/名字），这是 A 和 B 的问答，不是在叫你 -> reply: false, strategy: "wait_more" 或 "silent"！
- 如果群里大家正在公开展开好玩的话题、玩梗吐槽、聊游戏/二次元/吃喝日常、分享带文字的趣图或向全群提问，你作为旁观者顺着完整上下文补一句有趣的话很自然 -> reply: true, strategy: "chime"
- 如果只是特别好笑/可爱的瞬间，不适合打断说话但贴个小表情很到位 -> reply: false, strategy: "react_emoji"
- 两人一对一问答/私事对接、严肃吵架、正式通知、无字纯图刷屏、或“哈哈/嗯/好/666”等纯敷衍短词 -> reply: false, strategy: "silent"`
    const prompt = `你是群聊轻 PFC 四路仲裁器。群里的拟人 AI 角色叫「${roleName}」（别名：${names}）。
${modeRule}
只返回纯 JSON：{"reply": true或false, "strategy": "stay|chime|react_emoji|wait_more|silent", "reason": "12字以内原因", "context_note": "8~20字说明楼上谁在跟谁聊什么，避免误会对方在叫自己"}

最近群聊：
${transcript}`
    try {
      const raw = await this.llmCall(prompt)
      const m = String(raw || '').match(/\{[\s\S]*\}/)
      if (!m) return { reply: false, strategy: 'silent', reason: 'parse_empty', contextNote: '' }
      const parsed = JSON.parse(m[0])
      const rawStrat = String(parsed.strategy || '').trim()
      if (rawStrat === 'react_emoji' || rawStrat === 'wait_more') {
        return {
          reply: false,
          strategy: rawStrat,
          reason: String(parsed.reason || '').slice(0, 30),
          contextNote: String(parsed.context_note || parsed.contextNote || '').slice(0, 40),
        }
      }
      const reply = parsed.reply === true
      const strategy = reply ? (rawStrat === 'chime' ? 'chime' : 'stay') : 'silent'
      return {
        reply,
        strategy,
        reason: String(parsed.reason || '').slice(0, 30),
        contextNote: String(parsed.context_note || parsed.contextNote || '').slice(0, 40),
      }
    } catch {
      return { reply: false, strategy: 'silent', reason: 'judge_error', contextNote: '' }
    }
  }

  async onGroupMessage(evt) {
    const settings = this.store.getSettings()
    if (!settings.enabled) return
    if (!evt.group_id || !this.isAllowedGroup(evt.group_id, evt)) return
    if (evt.self_id && String(evt.user_id) === String(evt.self_id)) return

    const gid = String(evt.group_id)
    const uid = String(evt.user_id)
    if (evt.nickname) {
      try { this.store.recordGroupMemberName(uid, gid, evt.nickname) } catch {}
    }
    // 卡片转真实链接、群文件自动下载到工作区 inbox、合并转发自动展开
    evt = await this._enrichIncomingEvent(evt, { targetType: 'group', targetId: gid })

    const text = String(evt.text || '').trim()
    const hasImages = Boolean(evt.images && evt.images.length)
    const isReplyToBot = Boolean(evt.reply_target_is_self || (evt.reply_to_id && this.groupBotMsgIds.has(String(evt.reply_to_id))))

    if (text || hasImages) {
      const recordText = text || `[图片×${evt.images.length}]`
      this._pushGroupHistory(gid, { speaker: evt.nickname || uid, text: recordText, isBot: false })
      this.groupEngagedWindow.pushSilent(gid, {
        msgId: evt?.message_id || '',
        userId: uid,
        nickname: evt.nickname || uid,
        text: recordText,
        at: this.now(),
      })
      try { this.store.appendGroupPublicEvent({ group_id: gid, speaker: evt.nickname || uid, text: recordText }) } catch {}
      // 白名单群聊收到群友发图时，后台异步抽第 1 张让本地视觉模型判梗偷进独立梗图库（零阻塞群聊）
      if (hasImages && this.memeEngine && typeof this.memeEngine.autoHarvestMemeFromBytes === 'function') {
        const firstImg = evt.images[0]
        const imgHint = text ? text.slice(0, 40) : `QQ群${gid} ${evt.nickname || uid}`
        Promise.resolve().then(async () => {
          const resolved = await this.onebot.resolveImage(firstImg).catch(() => null)
          if (resolved?.bytes?.length) {
            await this.memeEngine.autoHarvestMemeFromBytes(resolved.bytes, resolved.mediaType || '', {
              source_type: 'qq_group_auto',
              source_ref: `qq:group:${gid}:${uid}`,
              hint: imgHint,
            })
          }
        }).catch(() => {})
      }
      if (text) {
        const groupChan = isWeChatId(gid) ? 'wechat' : 'qq'
        try {
          this.learningAdapter?.ingestMessage({
            channel: groupChan,
            chatType: 'group',
            targetId: gid,
            userId: uid,
            userName: evt.nickname || uid,
            role: 'user',
            content: text,
          })
        } catch {}
      }
    }

    console.log(`[大肥鱼陪伴] 收到群聊 gid=${gid} uid=${uid} mentioned=${!!evt.mentioned_self} replyBot=${isReplyToBot} text=${JSON.stringify(text.slice(0, 60))}`)

    if (text && !hasImages) {
      const cmdReply = await this.handleGroupShortcutCommand(evt)
      if (cmdReply !== null) {
        await this.onebot.sendGroupText(gid, cmdReply, { replyToId: evt.message_id })
        return
      }
    }

    const groupState = this.store.getGroupState(gid)
    if (groupState.llm_blocked === 1) return

    const onebotCfg = settings.onebot || {}
    const isOwner = this._isOwnerIdentity(uid, evt.nickname || '')
    const addressNames = (onebotCfg.group_address_names || ['大肥鱼', '小鲸鱼', '肥鱼']).filter(Boolean)
    const addressedByName = Boolean(text && addressNames.some(n => text.includes(n)))
    const directlyAddressed = Boolean(evt.mentioned_self || addressedByName || isReplyToBot)

    // 记录群聊消息递增序号（供 smart_pushed 判断回复前是否被插楼）与鱼群密度观测
    const curSeq = (this.groupMsgSeq.get(gid) || 0) + 1
    this.groupMsgSeq.set(gid, curSeq)
    if (text) {
      if (settings.onebot?.group_fish_guard_enabled !== false) {
        this.fishGuard.observe(gid, uid, text, this.now())
      }
      if (settings.onebot?.group_joke_boundary_enabled !== false) {
        this.jokeBoundary.observe(gid, uid, text, this.now())
      }
      // P61：跨窗口递话回执监测（已递话的目标对象 30 分钟内回复后自动回报主人）
      if (this.relayEngine && settings.onebot?.group_relay_enabled !== false) {
        const relayOwnerQq = String(onebotCfg.owner_qq || '').trim()
        const relayMatch = this.relayEngine.matchGroupActivity({ groupId: gid, userId: uid, nickname: evt.nickname || '', text, nowMs: this.now() })
        for (const rep of relayMatch.toReport || []) {
          const destQq = rep.requesterQq || relayOwnerQq
          if (destQq && this.onebot?.connected) {
            const relayNotice = `刚刚在群 ${gid} 蹲到 ${rep.targetName} 回复啦：「${rep.replyPreview || text.slice(0, 100)}」`
            this.onebot.sendPrivateText(destQq, relayNotice).catch(() => {})
            Promise.resolve(this.onMirrorQqToSession?.({ userId: destQq, assistantText: relayNotice, reason: 'group_relay_receipt' })).catch(() => {})
            if (settings.life?.growth_tree_enabled !== false) {
              this.growthTracker?.recordEvent?.('craft', 6, `完成群 ${gid} 递话回执`)
            }
          }
        }
      }
      // P47：群聊礼让静音（被点名说“闭嘴/别插嘴/不是叫你”时识趣安静 8 分钟）
      if (settings.onebot?.group_courtesy_mute_enabled !== false && this.groupCourtesy.observe(gid, text, { addressedToBot: directlyAddressed, at: this.now() })) {
        this.logger.info?.(`[大肥鱼陪伴] 群聊 ${gid} 触发礼让静音 8 分钟`)
        return
      }
      // P49：群聊复读机与零 Token 俏皮打断（不触发大模型；受 soul_profile.tease_playfulness 调控）
      if (!directlyAddressed && settings.onebot?.group_repeat_enabled !== false) {
        const rep = this.groupRepeat.observe({ groupId: gid, userId: uid, text })
        const repeatProb = resolveSoulBehaviorKnobs(settings).groupRepeatProbability ?? 0.425
        if (rep.action !== 'none' && rep.reply && Math.random() < repeatProb) {
          const sentRep = await this.onebot.sendGroupText(gid, rep.reply).catch(() => null)
          if (sentRep?.message_id) this._rememberGroupBotMsgId(sentRep.message_id)
          this._pushGroupHistory(gid, { speaker: settings.role_name || '大肥鱼', text: rep.reply, isBot: true })
          if (settings.life?.growth_tree_enabled !== false) {
            this.growthTracker?.recordEvent?.('humor', 3, '群聊复读接梗')
          }
          return
        }
      }
    }

    // S28：群聊非主人未点名的 #签到 / #抽奖 等短指令直接放过，不浪费记忆与回复
    if (!hasImages && settings.onebot?.group_spam_cmd_filter_enabled !== false && isGroupSpamCommand(text, { isOwner, directlyAddressed })) {
      return
    }

    // 天使之心式双防抖：合并群友几秒内连发的图文/合并转发/多句补话，再统一裁决与回复
    const engageMs = Math.max(0, Number(onebotCfg.group_engagement_minutes ?? 12)) * 60000
    const inActiveWindow = engageMs > 0 && this.now() < (this.groupActiveUntil.get(gid) || 0)
    const mentionDelay = Math.max(0, Number(onebotCfg.group_mention_debounce_ms ?? 0))
    const passiveDelay = Math.max(0, Number(onebotCfg.group_debounce_ms ?? 0))
    const debounceMs = directlyAddressed
      ? mentionDelay
      : (inActiveWindow ? Math.round(passiveDelay * 0.8) : passiveDelay)

    if (debounceMs > 0) {
      let bucket = this.groupDebounceBuckets.get(gid)
      if (!bucket) {
        bucket = { items: [], directlyAddressed: false, startedAt: this.now(), timer: null }
        this.groupDebounceBuckets.set(gid, bucket)
      }
      bucket.items.push({ evt, text, hasImages, isReplyToBot, directlyAddressed })
      if (directlyAddressed) bucket.directlyAddressed = true
      if (bucket.timer) clearTimeout(bucket.timer)
      const capMs = 6000
      const remainingCap = Math.max(200, capMs - (this.now() - bucket.startedAt))
      const waitMs = Math.min(debounceMs, remainingCap)
      bucket.timer = setTimeout(() => {
        const flushed = this.groupDebounceBuckets.get(gid)
        this.groupDebounceBuckets.delete(gid)
        if (!flushed || !flushed.items.length) return
        this._processGroupBatch(gid, flushed).catch(err => {
          console.error('[大肥鱼陪伴] 群聊防抖批次处理异常:', err?.stack || err)
        })
      }, waitMs)
      bucket.timer.unref?.()
      return
    }

    await this._processGroupBatch(gid, {
      items: [{ evt, text, hasImages, isReplyToBot, directlyAddressed }],
      directlyAddressed,
    })
  }

  async _processGroupBatch(gid, bucket) {
    const settings = this.store.getSettings()
    if (!settings.enabled) return
    const groupState = this.store.getGroupState(gid)
    if (groupState.llm_blocked === 1) return

    const items = bucket.items || []
    if (!items.length) return
    const batchSeq = this.groupMsgSeq.get(gid) || 0
    const lastItem = items[items.length - 1]
    const evt = lastItem.evt
    const uid = String(evt.user_id)
    const isReplyToBot = items.some(it => it.isReplyToBot)
    const mentionedSelfUnion = items.some(it => it.evt?.mentioned_self)
    const directlyAddressed = Boolean(bucket.directlyAddressed || mentionedSelfUnion || isReplyToBot || items.some(it => it.directlyAddressed))
    const mergedTexts = items.map(it => it.text).filter(Boolean)
    // 若同一批次内有多人发言，保留发言人前缀，避免主模型混淆是谁说了什么
    const distinctUsers = new Set(items.map(it => String(it.evt.user_id)))
    const text = distinctUsers.size > 1
      ? items.map(it => `${it.evt.nickname || it.evt.user_id}：${it.text || (it.hasImages ? '[图片]' : '')}`).filter(Boolean).join('\n')
      : mergedTexts.join('\n')
    const mergedImages = items.flatMap(it => it.evt.images || []).slice(-6)
    const hasImages = mergedImages.length > 0

    const onebotCfg = settings.onebot || {}
    const engageMs = Math.max(0, Number(onebotCfg.group_engagement_minutes ?? 12)) * 60000
    const autoJudge = onebotCfg.group_auto_judge_enabled !== false
    const inActiveWindow = engageMs > 0 && this.now() < (this.groupActiveUntil.get(gid) || 0)
    const energyEnabled = onebotCfg.group_energy_enabled !== false
    const minEnergy = Math.max(0, Number(onebotCfg.group_energy_min_reply ?? 25))
    const curEnergy = this._getGroupEnergy(gid)

    // 轮次守卫：防非主人群友短时间高密度刷屏消耗回复（minGapMs=0，不误杀正常连发，兼容微信群主人）
    const ownerQq = String(onebotCfg.owner_qq || '').trim()
    const hasOwnerInBatch = Boolean(items.some(it => this._isOwnerIdentity(String(it.evt?.user_id || ''), it.evt?.nickname || '')))
    if (onebotCfg.group_turn_guard_enabled !== false && uid && !hasOwnerInBatch) {
      const tg = this.turnGuard.check({
        actor: `group:${gid}:${uid}`,
        now: this.now(),
        windowMs: Number(onebotCfg.group_turn_guard_window_ms ?? 60000),
        maxPerWindow: Number(onebotCfg.group_turn_guard_max_turns ?? 6),
      })
      if (!tg.allow) {
        console.log(`[大肥鱼陪伴] 群聊 ${gid} 触发轮次守卫: uid=${uid} reason=${tg.reason} (${tg.count}/${tg.max})`)
        this._recordGroupDecision(gid, { mode: directlyAddressed ? 'direct' : (inActiveWindow ? 'active' : 'passive'), energy: Math.round(curEnergy), reply: false, strategy: 'silent', reason: `轮次守卫(${tg.count}/${tg.max})`, preview: text.slice(0, 30) })
        return
      }
    }

    // S29 鱼群保护：非点名且非主人时，若群内 10 分钟内充斥多 Bot/灌水短句互刷，自动闭嘴省钱
    if (!directlyAddressed && !hasOwnerInBatch) {
      if (this.groupCourtesy.isMuted(gid, this.now())) {
        this._recordGroupDecision(gid, { mode: inActiveWindow ? 'active' : 'passive', energy: Math.round(curEnergy), reply: false, strategy: 'silent', reason: '礼让静音中', preview: text.slice(0, 30) })
        return
      }
      const fish = this.fishGuard.evaluate(gid, this.now())
      if (fish.quiet) {
        console.log(`[大肥鱼陪伴] 群聊 ${gid} 触发鱼群保护自动静默 (fish=${fish.fishCount}/${fish.actorCount}, ratio=${fish.ratio})`)
        this._recordGroupDecision(gid, { mode: inActiveWindow ? 'active' : 'passive', energy: Math.round(curEnergy), reply: false, strategy: 'silent', reason: `鱼群保护(${fish.fishCount}/${fish.actorCount})`, preview: text.slice(0, 30) })
        return
      }
    }

    let judgeMeta = null
    let engagedPreContext = []
    if (directlyAddressed) {
      engagedPreContext = this.groupEngagedWindow.engage(gid, this.now())
      this.groupAirTurns.set(gid, 0)
      this._boostGroupEnergy(gid, 60)
      if (engageMs > 0) this.groupActiveUntil.set(gid, this.now() + engageMs)
      this._recordGroupDecision(gid, { mode: 'direct', energy: Math.round(this._getGroupEnergy(gid)), reply: true, strategy: 'stay', reason: '被点名/@/引用', preview: text.slice(0, 30) })
    } else {
      // 当前群正在自判或生成上一轮回复时，非点名消息不再并发触发新一轮自判或刷屏（先占位防 TOCTOU）
      if (this.activeGroups.has(gid)) return
      const maxTurns = Number(onebotCfg.group_air_guard_max_turns ?? 5)
      const curTurns = this.groupAirTurns.get(gid) || 0
      if (curTurns >= maxTurns) {
        console.log(`[大肥鱼陪伴] 群聊 ${gid} 触发空气守卫硬停 (${curTurns}/${maxTurns})`)
        this._recordGroupDecision(gid, { mode: inActiveWindow ? 'active' : 'passive', energy: Math.round(curEnergy), reply: false, strategy: 'silent', reason: `空气守卫上限(${curTurns}/${maxTurns})`, preview: text.slice(0, 30) })
        return
      }
      if (energyEnabled && curEnergy < minEnergy) {
        console.log(`[大肥鱼陪伴] 群聊 ${gid} 精力不足暂歇 (${Math.round(curEnergy)}/${minEnergy})`)
        this._recordGroupDecision(gid, { mode: inActiveWindow ? 'active' : 'passive', energy: Math.round(curEnergy), reply: false, strategy: 'silent', reason: `精力休息中(${Math.round(curEnergy)}/${minEnergy})`, preview: text.slice(0, 30) })
        return
      }

      this.activeGroups.add(gid)
      let passJudge = false
      const maybeQuickEmojiReact = async (verdict) => {
        if (verdict?.strategy !== 'react_emoji' || !evt?.message_id) return
        const emojiId = this._pickPreReplyEmojiId(text, settings.chat, { groupId: gid }) || 76
        if (emojiId) {
          await this.onebot?.setMsgEmojiLike?.(evt.message_id, emojiId, true).catch?.(() => {})
        }
      }
      const layaGateOn = settings.laya?.enabled === true || settings.onebot?.laya_gate_enabled === true
      try {
        if (inActiveWindow && autoJudge && (typeof this.llmCall === 'function' || layaGateOn)) {
          const verdict = await this.judgeGroupTopicRelevance(gid, { inActiveWindow: true })
          console.log(`[大肥鱼陪伴] 群聊 ${gid} 活跃窗口自判: reply=${verdict.reply} strategy=${verdict.strategy} reason=${verdict.reason}`)
          this._recordGroupDecision(gid, { mode: 'active', energy: Math.round(curEnergy), reply: verdict.reply, strategy: verdict.strategy, reason: verdict.reason, preview: text.slice(0, 30) })
          if (!verdict.reply) {
            await maybeQuickEmojiReact(verdict)
            return
          }
          engagedPreContext = this.groupEngagedWindow.engage(gid, this.now())
          judgeMeta = verdict
          this.groupAirTurns.set(gid, curTurns + 1)
          this.groupActiveUntil.set(gid, this.now() + engageMs)
          passJudge = true
        } else {
          const soulKnobs = resolveSoulBehaviorKnobs(settings)
          const prob = soulKnobs.groupReplyProbability
          if (Math.random() >= prob) {
            this._recordGroupDecision(gid, { mode: 'passive', energy: Math.round(curEnergy), reply: false, strategy: 'silent', reason: `概率未命中(${prob})`, preview: text.slice(0, 30) })
            return
          }
          let verdict = { reply: true, strategy: 'chime', reason: '概率放行', contextNote: '' }
          if (autoJudge && (typeof this.llmCall === 'function' || layaGateOn)) {
            verdict = await this.judgeGroupTopicRelevance(gid, { inActiveWindow: false })
            console.log(`[大肥鱼陪伴] 群聊 ${gid} 旁听自判: reply=${verdict.reply} strategy=${verdict.strategy} reason=${verdict.reason}`)
            this._recordGroupDecision(gid, { mode: 'passive', energy: Math.round(curEnergy), reply: verdict.reply, strategy: verdict.strategy, reason: verdict.reason, preview: text.slice(0, 30) })
            if (!verdict.reply) {
              await maybeQuickEmojiReact(verdict)
              return
            }
          }
          engagedPreContext = this.groupEngagedWindow.engage(gid, this.now())
          judgeMeta = verdict
          this.groupAirTurns.set(gid, curTurns + 1)
          if (engageMs > 0) this.groupActiveUntil.set(gid, this.now() + engageMs)
          passJudge = true
        }
      } finally {
        if (!passJudge) this.activeGroups.delete(gid)
      }
    }

    if (typeof this.sendGroupToModel !== 'function') {
      this.activeGroups.delete(gid)
      return
    }
    if (!text && !hasImages && !directlyAddressed) {
      this.activeGroups.delete(gid)
      return
    }

    this._ensureGroupHistoryHydrated(gid)
    const nowTs = this.now()
    let recentContext = (this.groupRecentBuffer.get(gid) || [])
      .slice(-9, -Math.max(1, items.length))
      .map(h => `[${formatGroupEventTime(h.at, nowTs)}] ${h.isBot ? (settings.role_name || '大肥鱼') : h.speaker}：${h.text}`)
      .join('\n')
    if (!recentContext && engagedPreContext.length > 1) {
      recentContext = engagedPreContext
        .slice(0, -1)
        .map(h => `[${formatGroupEventTime(h.at, nowTs)}] ${h.nickname || h.userId}：${h.text}`)
        .join('\n')
    }

    const callName = settings.role_name || '大肥鱼'
    const jokeHint = settings.onebot?.group_joke_boundary_enabled !== false
      ? this.jokeBoundary.getPromptHint(gid, uid, this.now())
      : ''
    // P61：群内蹲到被递话对象时注入 1 句顺口递话提示（扫描批内全部发言人），发完自动标记已递话
    const relaySeenIds = new Set()
    let relayMatched = []
    let relayHint = ''
    if (this.relayEngine && settings.onebot?.group_relay_enabled !== false) {
      for (const it of items) {
        const ie = it.evt || {}
        const m = this.relayEngine.matchGroupActivity({
          groupId: gid,
          userId: String(ie.user_id || ''),
          nickname: ie.nickname || '',
          text: String(ie.text || ''),
          nowMs: this.now(),
        })
        for (const rt of m.toDeliver || []) {
          if (!relaySeenIds.has(rt.id)) {
            relaySeenIds.add(rt.id)
            relayMatched.push(rt)
          }
        }
      }
      relayHint = this.relayEngine.buildGroupRelayHint(relayMatched)
    }
    const effectiveText = [text || (hasImages ? '' : callName), jokeHint, relayHint].filter(Boolean).join('\n')
    const groupTurnStartedAt = this.now()
    const reactEnabled = settings.chat?.pre_reply_reaction_enabled === true
    const reactMode = String(settings.chat?.pre_reply_reaction_mode || 'emotional_keep')
    const reactMsgId = evt?.message_id || ''
    // 仅 processing_ack（思考指示灯）在调模型前贴上，发完或静默后自动撤回；
    // emotional_keep 等确认要回复且命中真实情绪再贴，避免每条必贴或静默时误贴
    const ackEmojiId = (reactEnabled && reactMsgId && reactMode === 'processing_ack')
      ? this._pickPreReplyEmojiId(text, settings.chat, { groupId: gid })
      : 0
    if (ackEmojiId && reactMsgId) {
      this.onebot.setMsgEmojiLike?.(reactMsgId, ackEmojiId, true).catch?.(() => {})
    }
    this.activeGroups.add(gid)
    // 微信群聊并行预热：确认要调大模型回复时，提前切进该群窗口与模型思考并行
    if (isWeChatId(gid)) this.onebot.prewarmTarget?.(gid)
    let replyText = ''
    try {
      replyText = await this.sendGroupToModel({
      groupId: gid,
      userId: uid,
      messageId: evt?.message_id || '',
      nickname: evt.nickname || '',
      knownNames: this.store.getKnownNames(uid),
      text: effectiveText,
      images: mergedImages,
      mentionedSelf: Boolean(items.some(it => it.evt.mentioned_self) || isReplyToBot),
      directlyAddressed,
      judgeMeta,
      recentContext,
      onPreToolText: async preText => {
        if (!preText) return
        const cleanedPre = applyReplacementRules(preText, settings.chat?.replacement_rules)
        const preSegs = smartSegmentText(cleanedPre, {
          enabled: settings.chat?.segmentation_enabled !== false,
          maxParts: Math.min(3, settings.chat?.segment_max_parts ?? 4),
          minChars: settings.chat?.segment_min_chars ?? 5,
        })
        for (const seg of preSegs) {
          const sent = await this.onebot.sendGroupText(gid, seg)
          if (sent?.message_id) this._rememberGroupBotMsgId(sent.message_id)
        }
        if (preSegs.length) {
          this._pushGroupHistory(gid, { speaker: settings.role_name || '大肥鱼', text: preSegs.join(' '), isBot: true })
          try { this.store.appendGroupPublicEvent({ group_id: gid, speaker: settings.role_name || '大肥鱼', text: preSegs.join(' ') }) } catch {}
        }
      },
    })
    } finally {
      this.activeGroups.delete(gid)
      if (ackEmojiId && reactMsgId) {
        this.onebot.setMsgEmojiLike?.(reactMsgId, ackEmojiId, false).catch?.(() => {})
      }
    }
    const groupManualVoice = this.lastManualVoice.get(`group:${gid}`)
    const groupSpokeManually = Boolean(groupManualVoice && groupManualVoice.at >= groupTurnStartedAt)
    try { this.onAutoMediaSent?.({ targetType: 'group', targetId: gid, kind: 'clear_before', beforeTs: groupTurnStartedAt }) } catch {}
    if (!replyText) {
      if (groupSpokeManually && groupManualVoice.text) {
        if (relayMatched.length) {
          for (const rt of relayMatched) this.relayEngine?.markDelivered?.(rt.id)
        }
        this._consumeGroupEnergy(gid, groupManualVoice.text)
        this._pushGroupHistory(gid, { speaker: settings.role_name || '大肥鱼', text: `[语音] ${groupManualVoice.text}`, isBot: true })
        try { this.store.appendGroupPublicEvent({ group_id: gid, speaker: settings.role_name || '大肥鱼', text: `[语音] ${groupManualVoice.text}` }) } catch {}
        const groupChan = isWeChatId(gid) ? 'wechat' : 'qq'
        try {
          const groupMemUserText = String(effectiveText || '').startsWith('[群聊发言者:')
            ? effectiveText
            : `[群聊发言者:${evt.nickname || uid}] ${effectiveText}`
          this.memoryAdapter?.afterReply({
            personaId: 'default',
            channel: groupChan,
            sessionId: this.store.groupSessionId(gid),
            userId: uid,
            mergedUserText: groupMemUserText,
            assistantReply: groupManualVoice.text,
          })
        } catch {}
        try {
          this.learningAdapter?.ingestMessage({
            channel: groupChan,
            chatType: 'group',
            targetId: gid,
            userId: 'assistant',
            userName: settings.role_name || '大肥鱼',
            role: 'assistant',
            content: groupManualVoice.text,
          })
        } catch {}
      }
      return
    }
    if (/^\s*(?:\[SILENCE\]|‹silence›|<silence>|NO_REPLY)\s*$/i.test(replyText)) {
      console.log(`[大肥鱼陪伴] 群聊 ${gid} 模型主动选择静默不抢话`)
      return
    }
    // P45：群聊发前时效复检（生成期间被刷楼 >=6 条且非直接点名，放弃发送避免迟到尬插楼）
    if (settings.onebot?.group_freshness_gate_enabled !== false && isGroupReplyStale({ startSeq: batchSeq, currentSeq: this.groupMsgSeq.get(gid) || 0, directlyAddressed })) {
      this.logger.info?.(`[大肥鱼陪伴] 群聊 ${gid} 生成期间已被刷楼翻篇，放弃迟到回复`)
      return
    }
    // emotional_keep：确认要回复且未刷楼放弃时，若命中真实情绪且过冷却再贴表情
    if (reactEnabled && reactMsgId && reactMode === 'emotional_keep') {
      const keepEmojiId = this._pickPreReplyEmojiId(`${text || ''} ${replyText || ''}`, settings.chat, { groupId: gid })
      if (keepEmojiId) {
        this.lastGroupReact.set(gid, { at: this.now(), emojiId: keepEmojiId })
        this.onebot.setMsgEmojiLike?.(reactMsgId, keepEmojiId, true).catch?.(() => {})
      }
    }

    const cleanedGroupReply = applyReplacementRules(replyText, settings.chat?.replacement_rules)
    const segments = smartSegmentText(cleanedGroupReply, {
      enabled: settings.chat?.segmentation_enabled !== false,
      maxParts: Math.min(3, settings.chat?.segment_max_parts ?? 4),
      minChars: settings.chat?.segment_min_chars ?? 5,
    })
    const joined = segments.join(' ')
    if (joined) this._consumeGroupEnergy(gid, joined)
    const groupAutoVoice = await this.maybeSendAutoVoice({ targetType: 'group', targetId: gid, replyText: joined, rawReplyText: replyText, settings, turnStartedAt: groupTurnStartedAt })
    const skipGroupText = groupAutoVoice.sent && settings.tts?.also_send_text !== true

    if (!skipGroupText) {
      // P48 smart_pushed 智能引用：紧挨着原消息不刷屏引用；中间若被其他人插楼或直接 @ 且被刷过楼，自动精准引用
      const smartQuoteOn = settings.onebot?.group_smart_quote_enabled !== false
      const pushedByOthers = (this.groupMsgSeq.get(gid) || 0) > batchSeq
      const shouldQuoteFirst = Boolean(smartQuoteOn && evt.message_id && (pushedByOthers || (directlyAddressed && distinctUsers.size > 1)))
      for (let i = 0; i < segments.length; i++) {
        const sent = await this.onebot.sendGroupText(gid, segments[i], { replyToId: i === 0 && shouldQuoteFirst ? evt.message_id : '' })
        if (sent?.message_id) {
          this._rememberGroupBotMsgId(sent.message_id)
        }
        if (i < segments.length - 1) {
          const waitMs = computeSegmentDelayMs(segments[i + 1], settings.chat?.segment_gap_ms ?? 1000)
          if (waitMs > 0) await new Promise(r => setTimeout(r, waitMs))
        }
      }
    }
    if (!skipGroupText || groupAutoVoice.sent) {
      for (const rt of relayMatched) {
        this.relayEngine?.markDelivered?.(rt.id)
      }
    }
    if (segments.length) {
      this._pushGroupHistory(gid, { speaker: settings.role_name || '大肥鱼', text: groupAutoVoice.sent ? `[语音] ${joined}` : joined, isBot: true })
      try { this.store.appendGroupPublicEvent({ group_id: gid, speaker: settings.role_name || '大肥鱼', text: joined }) } catch {}
      const groupChan = isWeChatId(gid) ? 'wechat' : 'qq'
      try {
        const grpSid = this.store.groupSessionId(gid)
        const archivedGrpText = this.consumeMediaArchiveText?.(grpSid) || effectiveText
        const groupMemUserText = String(archivedGrpText || '').startsWith('[群聊发言者:')
          ? archivedGrpText
          : `[群聊发言者:${evt.nickname || uid}] ${archivedGrpText}`
        this.memoryAdapter?.afterReply({
          personaId: 'default',
          channel: groupChan,
          sessionId: grpSid,
          userId: uid,
          mergedUserText: groupMemUserText,
          assistantReply: joined,
        })
      } catch (err) {
        this.logger.warn?.('[大肥鱼陪伴] 群聊五阶段记忆写入跳过:', err?.message || err)
      }
      try {
        this.learningAdapter?.ingestMessage({
          channel: groupChan,
          chatType: 'group',
          targetId: gid,
          userId: 'assistant',
          userName: settings.role_name || '大肥鱼',
          role: 'assistant',
          content: joined,
        })
      } catch {}
      await this.maybeSendAutoSticker({ targetType: 'group', targetId: gid, userText: text, replyText: joined, settings, turnStartedAt: groupTurnStartedAt })
    }
  }

  async handleShortcutCommand(userId, rawText, brainUserId = userId) {
    const text = rawText.trim()
    if (text === '陪伴 帮助') {
      return [
        '【大肥鱼陪伴 · 快捷指令】',
        '• 陪伴 状态 — 查看当前精力、心情、午休/作息与活动',
        '• 陪伴 日程 / 刷新日程 — 查看或重新生成今日节目单',
        '• 陪伴 日记 / 陪伴 写日记 / 陪伴 梦境 — 查看或立即写日记/梦境',
        '• 陪伴 备份 — 立即备份本地陪伴数据库',
        '• 陪伴 记忆 <关键词> — 检索长期记忆（BM25+衰减）',
        '• 陪伴 核心记忆 / 陪伴 记忆总结 — 查看核心记忆或手动整理记忆',
        '• 陪伴 学习 / 陪伴 好感度 — 查看自学习词典统计或当前好感度',
        '• /remember 语境 => 表达 — 手动教大肥鱼记住一条表达/回复风格',
        '• 发图片配文「收藏表情 <名称> <情绪>」 — 收藏到表情包素材库',
        '• 陪伴 纪念日 — 查看重要日期与互动纪念日',
        '• 陪伴 天气 — 查看当前城市实况天气',
        '• 陪伴 逛吧 <吧名> / 陪伴 空闲逛吧 — 逛贴吧或触发一次自主逛吧学习',
        '• 陪伴 读帖 <帖子ID或链接> — 查看贴吧帖子内容',
        '• 陪伴 撤回 — 查看最近 5 条撤回记录',
        '• 陪伴 主动测试 — 立即评估一次主动联系候选',
        '• 群聊内可用：陪伴群 帮助 / 陪伴群 状态 / 陪伴群 关闭LLM / 陪伴群 开启LLM',
      ].join('\n')
    }

    if (text === '陪伴 状态') {
      const cal = getCalendarInfo(this.now())
      const st = this.life.tickLifeState()
      const stageLabel = st.sleep_stage === 'sleeping' ? '睡觉中' : st.sleep_stage === 'napping' ? '午休中' : '清醒'
      return `【大肥鱼状态】${cal.date} ${cal.weekday} ${cal.time}${cal.is_solar_term_day ? `（${cal.solar_term}）` : ''}\n状态：${stageLabel}｜精力：${Math.round(st.energy)}｜心情：${st.mood_label}(${Math.round(st.mood_score)})\n位置：${st.location_text}\n此刻：${st.current_activity}`
    }

    if (text === '陪伴 日程' || text === '陪伴 查看日程') {
      const items = await this.life.ensureTodaySchedule()
      const icon = { done: '✓', active: '▶', planned: '○' }
      return `【今日节目单】\n${items.map(i => `${icon[i.status] || '○'} ${i.start_time}-${i.end_time} ${i.title}${i.note ? `（${i.note}）` : ''}`).join('\n')}`
    }

    if (text === '刷新日程' || text === '生成日程' || text === '重新生成日程') {
      const items = await this.life.ensureTodaySchedule({ force: true })
      return `已刷新今日节目单（共 ${items.length} 项）：\n${items.map(i => `• ${i.start_time}-${i.end_time} ${i.title}`).join('\n')}`
    }

    if (text === '陪伴 写日记') {
      const d = await this.life.maybeWriteNightlyDiary({ force: true })
      return d ? `已写好今天的日记啦：\n${d.content}` : '写日记未完成。'
    }

    if (text.startsWith('陪伴 签名 ')) {
      const sig = text.slice('陪伴 签名 '.length).trim()
      if (!sig) return '请在后面写上新的 QQ 个性签名内容~'
      try {
        await this.onebot.setSelfLongNick(sig)
        return `已更新 QQ 个性签名：「${sig}」`
      } catch (err) {
        return `更新签名失败：${err?.message || err}`
      }
    }

    if (text.startsWith('陪伴 发动态 ')) {
      const content = text.slice('陪伴 发动态 '.length).trim()
      if (!content) return '请在后面写上说说内容~'
      try {
        const right = this.store.getSettings().qq_social?.qzone_default_right ?? 4
        const res = await this.onebot.sendQzoneMsg({ content, ugc_right: right })
        return `已发好 QQ 空间动态（tid:${res.tid || 'ok'}）！`
      } catch (err) {
        return `发空间动态失败：${err?.message || err}`
      }
    }

    if (text.startsWith('陪伴 语音') && this.ttsEngine) {
      const rawSay = text.slice('陪伴 语音'.length).trim()
      if (!rawSay) return '请在后面写上想让我念的句子，例如：陪伴 语音 主人晚上好呀（也支持：陪伴 语音 软萌撒娇 | [笑]主人晚上好呀）'
      let customInstructions = null
      let say = rawSay
      const pipeIdx = rawSay.indexOf('|')
      if (pipeIdx > 0 && pipeIdx < rawSay.length - 1) {
        customInstructions = rawSay.slice(0, pipeIdx).trim()
        say = rawSay.slice(pipeIdx + 1).trim()
      }
      const stopSpeaking = this.store.getSettings().qq_social?.typing_indicator_enabled !== false && typeof this.onebot.startInputStatusHeartbeat === 'function'
        ? this.onebot.startInputStatusHeartbeat(userId, 0, 3500)
        : () => {}
      let synth
      try {
        synth = await this.ttsEngine.synthesize(say, { instructions: customInstructions })
      } finally {
        stopSpeaking()
      }
      if (!synth.ok) return `语音合成失败：${synth.reason}`
      await this.onebot.sendPrivateRecord(userId, synth.bytes)
      return ''
    }

    if (text === '陪伴 备份') {
      const b = this.store.createBackup('qq')
      return `已完成数据库备份：${b.filename}（${Math.round(b.size / 1024)} KB）`
    }

    if (text === '陪伴 日记' || text === '陪伴 梦境') {
      const kind = text.includes('梦境') ? 'dream' : 'diary'
      const rows = this.store.listDiaries({ kind, limit: 3 })
      if (!rows.length) return kind === 'dream' ? '最近还没有记录过梦境呢。' : '最近还没有写过日记呢。'
      return rows.map(r => `[${r.date}] ${r.title ? `${r.title}：` : ''}${r.content.slice(0, 120)}`).join('\n\n')
    }

    if (text === '陪伴 核心记忆') {
      const cores = this.store.listCoreMemory(brainUserId)
      if (!cores.length) return '还没有登记常驻核心记忆。'
      return '【常驻核心记忆】\n' + cores.map(c => `• ${c.label}：${c.content}`).join('\n')
    }

    if (text === '陪伴 记忆总结') {
      if (this.memoryAdapter?.engine && typeof this.memoryAdapter.engine.summarizeNow === 'function') {
        const res = await this.memoryAdapter.engine.summarizeNow({
          personaId: 'default',
          sessionId: userId ? this.store.privateSessionId(userId) : undefined,
        })
        return `v5 记忆总结完成：处理 ${res.processedTurns || 0} 条对话，新增 ${res.createdMemories || 0} 条记忆、${res.extractedEdges || 0} 条关系${res.coreUpdates ? `、${res.coreUpdates} 条核心记忆` : ''}${res.importantDates ? `、${res.importantDates} 条纪念日` : ''}。`
      }
      if (this.memoryEngine) {
        const res = await this.memoryEngine.consolidateTimeline(userId, { force: true })
        return res.ok ? res.summary : `暂未总结：${res.reason}`
      }
    }

    if (text === '陪伴 好感度' && this.learningAdapter) {
      return this.learningAdapter.queryAffection({ chatType: 'private', targetId: String(userId), userId: String(userId) })
    }

    const remMatch = text.match(/^(?:\/remember|记住表达)\s+(.+?)\s*(?:=>|->|：|:)\s*(.+)$/)
    if (remMatch && this.learningAdapter) {
      const saved = this.learningAdapter.rememberExpression({
        chatType: 'private',
        targetId: String(userId),
        situation: remMatch[1].trim(),
        label: remMatch[2].trim().slice(0, 20),
        exampleReply: remMatch[2].trim(),
      })
      return saved ? `记住啦！以后遇到「${saved.situation}」的时候，我会参考「${saved.example_reply}」这种表达~` : '没有解析到有效的表达内容。'
    }

    if (text === '陪伴 学习') {
      if (this.learningAdapter) {
        const st = this.learningAdapter.engine.store.getStats()
        const jargons = this.learningAdapter.engine.store.listJargon({ status: 'approved', limit: 4 })
        const styles = this.learningAdapter.engine.store.listStyleSamples({ status: 'approved', limit: 4 })
        const lines = [
          `【大肥鱼自学习引擎】待审查 ${st.totalPendingReviews} 条｜已批准黑话 ${st.jargonApproved} 条｜表达样本 ${st.styleApproved} 条｜人格微调 ${st.personaApproved} 条`,
        ]
        if (jargons.length) lines.push('最近黑话：' + jargons.map(j => `「${j.term}」(${j.meaning.slice(0, 18)})`).join('、'))
        if (styles.length) lines.push('最近表达：' + styles.map(s => `「${s.label}」`).join('、'))
        return lines.join('\n')
      }
      const cards = this.store.listLearningCards({ limit: 8 })
      if (!cards.length) return '还没有学到新的表达规则呢，你可以聊天教我或让我逛逛贴吧~'
      return '【已学表达规则】\n' + cards.map(c => `• [${c.status}] 「${c.label}」(${c.situation || c.meaning || '日常'})`).join('\n')
    }

    if (text.startsWith('陪伴 空闲逛吧') && this.proactive) {
      const bar = text.slice('陪伴 空闲逛吧'.length).trim()
      const res = await this.proactive.runIdleTiebaBrowse({ manual: true, bar, targetQq: userId, share: false })
      if (!res.ok) return `逛吧未完成：${res.reason}`
      return `${res.summary}${res.learned ? `\n顺便学到一个表达：「${res.learned.label}」(${res.learned.status})` : ''}`
    }

    if (text.startsWith('陪伴 记忆')) {
      const q = text.slice('陪伴 记忆'.length).trim()
      if (this.memoryAdapter) {
        if (q && typeof this.memoryAdapter.beforeReply === 'function') {
          const rec = await this.memoryAdapter.beforeReply({
            personaId: 'default',
            channel: 'qq',
            sessionId: userId ? this.store.privateSessionId(userId) : 'global',
            userId: userId || '',
            mergedUserText: q,
            extraSessionIds: ['tieba:public'],
          })
          const items = [...(rec?.recalled || []), ...(rec?.pinned || [])].slice(0, 6)
          if (!items.length) return `没有找到与「${q}」相关的记忆。`
          return items.map(r => `• ${r.isLocked ? '★' : ''}[${r.memoryType || 'mem'}] ${r.content}`).join('\n')
        }
        const list = this.memoryAdapter.engine?.listMemories?.({ personaId: 'default', layer: 'dynamic', limit: 6 })?.items || []
        if (!list.length) return '还没有存下什么记忆呢。'
        return list.map(r => `• ${r.isLocked ? '★' : ''}[${r.memoryType || 'mem'}] ${r.content}`).join('\n')
      }
      const rows = this.memoryEngine
        ? this.memoryEngine.recallMemories({ target_qq: userId, query: q, topK: 5 })
        : this.store.searchMemories(q, userId, 5)
      if (!rows.length) return q ? `没有找到包含「${q}」的记忆。` : '还没有存下什么记忆呢。'
      return rows.map(r => `• ${r.imprint ? '★' : ''}[${r.clarity || 'vivid'}] ${r.content}`).join('\n')
    }

    if (text === '/热梗' && this.gengWiki) {
      const list = await this.gengWiki.getTrending(10)
      if (!list.length) return '暂时没拉到梗Wiki热门热梗，稍后再试~'
      return '【梗Wiki 热门热梗】\n' + list.map((m, i) => `${i + 1}. ${m.title}：${m.summary.slice(0, 48)}`).join('\n')
    }

    if (text.startsWith('/梗 ') && this.gengWiki) {
      const q = text.slice('/梗 '.length).trim()
      const hits = await this.gengWiki.search(q, { limit: 3 })
      if (!hits.length) return `梗Wiki 里没查到「${q}」相关的梗~`
      return hits.map(h => `• [${h.kind === 'person' ? '人物' : '热梗'}] ${h.title}：${h.summary.slice(0, 100)}${h.quotes?.length ? `\n  语录：「${h.quotes[0]}」` : ''}`).join('\n')
    }

    if (text === '陪伴 纪念日' || text === '陪伴 日期列表') {
      const rows = this.life.getUpcomingDates(365)
      if (!rows.length) return '还没有登记重要日期或互动纪念日。'
      return rows.slice(0, 8).map(d => `• ${d.month}月${d.day}日「${d.title}」（${d.days_until === 0 ? '就是今天！' : `还有 ${d.days_until} 天`}）`).join('\n')
    }

    if (text === '陪伴 天气') {
      const w = await this.life.getWeather({ force: true })
      if (!w) return '暂时没有获取到天气信息，请检查天气配置。'
      return `【${w.city}天气】${w.text}，当前 ${w.temp_c}°C，湿度 ${w.humidity ?? '-'}%（来源：${w.source}）`
    }

    if (text.startsWith('陪伴 逛吧') && this.tieba) {
      const bar = text.slice('陪伴 逛吧'.length).trim()
      if (!bar) return '请在后面加上贴吧名字，例如：陪伴 逛吧 图拉丁'
      try {
        const res = await this.tieba.listBar(bar, { limit: 8 })
        return `【${res.bar}吧 · 最新帖子】\n` + res.threads.map((t, i) => `${i + 1}. ${t.title}（${t.reply_count}回 · id:${t.thread_id}）`).join('\n')
      } catch (err) {
        return `逛吧失败：${err?.message || err}`
      }
    }

    if (text.startsWith('陪伴 读帖') && this.tieba) {
      const target = text.slice('陪伴 读帖'.length).trim()
      if (!target) return '请在后面加上贴吧帖子 ID 或链接，例如：陪伴 读帖 10707741591'
      try {
        const th = await this.tieba.readThread(target, { limit: 5 })
        const head = `【${th.bar ? `${th.bar}吧 · ` : ''}${th.title || th.thread_id}】`
        const body = th.posts.map(p => `${p.floor}楼 ${p.author}：${(p.text || '[图片]').slice(0, 140)}`).join('\n')
        return `${head}\n${body}`
      } catch (err) {
        return `读帖失败：${err?.message || err}`
      }
    }

    if (text === '陪伴 撤回') {
      const rows = this.store.recentRecalls(userId, 5)
      if (!rows.length) return '最近没有撤回记录。'
      return rows.map((r, idx) => `${idx + 1}. ${r.content_excerpt || '（非纯文本或未缓存内容）'}`).join('\n')
    }

    if (text === '陪伴 主动测试' && this.proactive) {
      const res = await this.proactive.evaluateOnce({ manual: true, targetQq: userId })
      return res.sent ? `已触发主动联系（${res.kind}）！` : `本次未发送主动消息：${res.reason}`
    }

    return null
  }
}
