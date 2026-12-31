import { EventEmitter } from 'node:events'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createHash } from 'node:crypto'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { detectImageMediaType } from './onebot.mjs'
import { assertSafeLocalPath } from './shared/net-safe.mjs'
import { posixQuote } from './shared/adb-utils.mjs'

const ALLOWED_IMAGE_MIME_EXT = Object.freeze({
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/gif': '.gif',
  'image/webp': '.webp',
})

function readFileHeaderBytes(filePath, maxBytes = 16) {
  const fd = openSync(filePath, 'r')
  try {
    const buf = Buffer.alloc(maxBytes)
    const n = readSync(fd, buf, 0, maxBytes, 0)
    return buf.subarray(0, n)
  } finally {
    try { closeSync(fd) } catch {}
  }
}

const execFileAsync = promisify(execFile)

export const WECHAT_PACKAGE = 'com.tencent.mm'
export const WECHAT_SELF_ID = 'wx_self'

const DEFAULT_BLOCKED_PRIVATE_NAMES = [
  '微信',
  '微信团队',
  '微信支付',
  '微信运动',
  '公众号',
  '服务通知',
  '订阅号消息',
  '腾讯新闻',
]

const ONGOING_IGNORE_RE = /(?:正在后台运行|微信已登录|电脑微信已登录|Mac\s*微信已登录|正在通话|语音通话中|视频通话中|等待对方接受邀请)/i
const SUMMARY_TEXT_RE = /^\d+个联系人发来\d+条消息$/
const URL_SCHEME_RE = /^(?:https?|ftp|mailto|file|tel|weixin)$/i
const MEDIA_NOTIF_RE = /\[(图片|动画表情)\]/g

export function classifyWeChatMediaNotice(rawText) {
  const text = String(rawText || '').trim()
  if (!text) return { hasMedia: false, isPhoto: false, isSticker: false, strippedText: '' }
  let isPhoto = false
  let isSticker = false
  for (const m of text.matchAll(MEDIA_NOTIF_RE)) {
    if (m[1] === '图片') isPhoto = true
    if (m[1] === '动画表情') isSticker = true
  }
  const hasMedia = isPhoto || isSticker
  const strippedText = hasMedia ? text.replace(MEDIA_NOTIF_RE, '').trim() : text
  return { hasMedia, isPhoto, isSticker, strippedText }
}

export function isWeChatId(id) {
  return typeof id === 'string' && /^wx_[ug]_[0-9a-f]{8,}$/i.test(id.trim())
}

export function isWeChatPrivateId(id) {
  return typeof id === 'string' && /^wx_u_[0-9a-f]{8,}$/i.test(id.trim())
}

export function isWeChatGroupId(id) {
  return typeof id === 'string' && /^wx_g_[0-9a-f]{8,}$/i.test(id.trim())
}

export function normalizeWeChatChatName(raw) {
  return String(raw || '')
    .replace(/\u200b|\u200e|\u200f|\ufeff/g, '')
    .trim()
    .replace(/\s*[(\（]\d+[)\）]\s*$/, '')
    .trim()
}

function hashChatKey(prefix, name) {
  const norm = normalizeWeChatChatName(name)
  const hex = createHash('sha1').update(`${prefix}:${norm}`).digest('hex').slice(0, 12)
  return `${prefix}_${hex}`
}

export function makeWeChatPrivateId(chatName) {
  return hashChatKey('wx_u', chatName)
}

export function makeWeChatGroupId(groupName) {
  return hashChatKey('wx_g', groupName)
}

function extractExtraValue(block, extraKey) {
  const escaped = extraKey.replace(/\./g, '\\.')
  // 支持 Android dumpsys 多行 String (...) 值，直到下一个 android.* 字段或闭合括号
  const re = new RegExp(`${escaped}=(?:(String|SpannableString|SpannableStringBuilder|CharSequence)\\s*\\(([\\s\\S]*?)\\)(?=\\r?\\n\\s*(?:android\\.|\\}|$))|([^\\r\\n]+))`, 'm')
  const m = re.exec(block)
  if (!m) return ''
  let val = (m[2] !== undefined ? m[2] : (m[3] || '')).trim()
  if (m[2] === undefined) {
    const wrapped = /^(?:String|SpannableString|SpannableStringBuilder|CharSequence)\s*\(([\s\S]*)\)$/.exec(val)
    if (wrapped) val = wrapped[1]
  }
  val = val.trim()
  if (val === 'null' || val === '<null>') return ''
  return val
}

function stripLeadingBadges(rawText) {
  let text = String(rawText || '').trim()
  let unreadCount = 1
  let mentionedSelf = false
  let hasGroupBadge = false

  for (let i = 0; i < 4; i++) {
    const before = text
    const atM = /^\[(有人@我|有全体消息|@我)\]\s*/.exec(text)
    if (atM) {
      mentionedSelf = true
      hasGroupBadge = true
      text = text.slice(atM[0].length).trim()
    }
    const cntM = /^\[(\d+)条\]\s*/.exec(text)
    if (cntM) {
      unreadCount = Math.max(1, Number(cntM[1]) || 1)
      text = text.slice(cntM[0].length).trim()
    }
    const draftM = /^\[草稿\]\s*/.exec(text)
    if (draftM) {
      text = text.slice(draftM[0].length).trim()
    }
    if (text === before) break
  }
  return { text, unreadCount, mentionedSelf, hasGroupBadge }
}

/**
 * 解析 Android `dumpsys notification --noredact` 中的微信通知记录。
 * 纯函数，便于单测与离线回放。
 */
export function parseWeChatNotifications(dumpsysText, {
  selfNames = [],
  knownGroupNames = [],
  knownPrivateNames = [],
} = {}) {
  const raw = String(dumpsysText || '')
  if (!raw.includes(WECHAT_PACKAGE)) return []

  const knownGroups = new Set((knownGroupNames || []).map(normalizeWeChatChatName).filter(Boolean))
  const knownPrivates = new Set((knownPrivateNames || []).map(normalizeWeChatChatName).filter(Boolean))
  const lowerSelfNames = (selfNames || []).map(s => String(s || '').trim().toLowerCase()).filter(Boolean)

  // 只截取 Notification List 区域（若有），避免误扫历史 Archive / ZenRule
  let body = raw
  const listIdx = raw.indexOf('Notification List:')
  if (listIdx !== -1) {
    const afterList = raw.slice(listIdx)
    const endIdx = afterList.search(/\n\s*(?:Notification listeners|Snoozed notifications|Historical Notifications|Archive|Ranking Config):/)
    body = endIdx !== -1 ? afterList.slice(0, endIdx) : afterList
  }

  const chunks = body.split(/(?=NotificationRecord\()/g)
  const results = []

  for (const block of chunks) {
    if (!block.startsWith('NotificationRecord(')) continue
    if (!block.includes(`pkg=${WECHAT_PACKAGE}`)) continue

    // 跳过常驻前台服务 / 音视频通话通知
    if (/flags=[^\n]*(?:ONGOING_EVENT|FOREGROUND_SERVICE)/i.test(block)) continue
    if (/isOngoing=true/i.test(block)) continue

    const channelM = /channel=(?:NotificationChannel\{mId='([^']+)'|([^\s,}]+))/i.exec(block)
    const channelId = (channelM?.[1] || channelM?.[2] || '').trim()
    if (/voip|call/i.test(channelId)) continue

    const keyM = /key=([^\s\r\n]+)/.exec(block)
    const notifKey = keyM ? keyM[1].trim() : ''
    const postTimeM = /postTime=(\d+)/.exec(block)
    const whenM = /\bwhen=(\d+)/.exec(block)
    const postTime = Number(postTimeM?.[1] || whenM?.[1] || 0)

    const rawTitle = extractExtraValue(block, 'android.title')
    const rawText = extractExtraValue(block, 'android.text')
    const convTitle = extractExtraValue(block, 'android.conversationTitle')

    const titleRaw = (convTitle || rawTitle || '').trim()
    if (!titleRaw || !rawText) continue
    if (titleRaw === '微信' && (SUMMARY_TEXT_RE.test(rawText.trim()) || ONGOING_IGNORE_RE.test(rawText))) continue
    if (ONGOING_IGNORE_RE.test(rawText) || ONGOING_IGNORE_RE.test(titleRaw)) continue

    const hasGroupCountSuffix = /[(\（]\d+[)\）]\s*$/.test(titleRaw)
    const chatName = normalizeWeChatChatName(titleRaw)
    if (!chatName || chatName === '微信') continue

    const badge = stripLeadingBadges(rawText)
    let text = badge.text
    let mentionedSelf = badge.mentionedSelf
    if (!text) continue

    let chatType = 'private'
    let sender = chatName

    // 检测 "<发言人>: <内容>" 结构（微信安卓群通知标准格式，私聊带 [N条] 时也会出现 "<联系人>: <内容>"）
    const colonM = /^([^:\n：]{1,32}):\s+([\s\S]+)$/.exec(text)
    if (colonM) {
      const candidateSender = colonM[1].trim()
      const candidateBody = colonM[2].trim()
      const isTimeOrUrl = URL_SCHEME_RE.test(candidateSender) || /^\d{1,2}$/.test(candidateSender)
      if (!isTimeOrUrl && candidateBody) {
        const normSender = normalizeWeChatChatName(candidateSender)
        if (normSender === chatName) {
          // 私聊多条未读折叠格式: "[2条] 张三: 内容"
          chatType = knownGroups.has(chatName) ? 'group' : 'private'
          sender = normSender
          text = candidateBody
        } else if (
          badge.hasGroupBadge
          || hasGroupCountSuffix
          || knownGroups.has(chatName)
          || (!knownPrivates.has(chatName) && badge.unreadCount >= 2 && candidateSender.length <= 20)
        ) {
          chatType = 'group'
          sender = normSender || candidateSender
          text = candidateBody
        }
      }
    } else if (badge.hasGroupBadge || hasGroupCountSuffix || knownGroups.has(chatName)) {
      chatType = 'group'
      sender = '群友'
    }

    // 检查正文中是否显式 @大肥鱼 / @小鲸鱼
    if (!mentionedSelf && lowerSelfNames.length) {
      const lowText = text.toLowerCase()
      for (const nm of lowerSelfNames) {
        if (lowText.includes(`@${nm}`) || lowText.includes(`＠${nm}`)) {
          mentionedSelf = true
          break
        }
      }
    }

    results.push({
      key: notifKey || `${chatType}:${chatName}`,
      channelId,
      postTime,
      chatType,
      chatName,
      sender,
      text,
      unreadCount: badge.unreadCount,
      mentionedSelf,
      rawTitle: titleRaw,
      rawText,
    })
  }

  return results
}

/**
 * 解析 `adb shell dumpsys activity com.tencent.mm` 的 View Hierarchy，
 * 通过缩进树累加父节点偏移得到每个可见控件的精确屏幕坐标。
 */
export function parseWeChatViewTree(dumpText) {
  const lines = String(dumpText || '').split(/\r?\n/)
  const stack = []
  const views = []
  let inHierarchy = false
  let curActivity = ''

  for (const raw of lines) {
    const am = raw.match(/^\s*ACTIVITY\s+(\S+)/)
    if (am) {
      curActivity = am[1]
      inHierarchy = false
      stack.length = 0
      continue
    }
    if (raw.includes('View Hierarchy:')) {
      inHierarchy = true
      stack.length = 0
      continue
    }
    if (!inHierarchy) continue
    const m = raw.match(/^(\s*)([\w.$]+)\{([0-9a-f]+)\s+([VIG])[\w.]+\s+[\w.]+\s+(-?\d+),(-?\d+)-(-?\d+),(-?\d+)(?:\s+#[0-9a-f]+\s+(\S+))?\}/)
    if (!m) {
      if (raw.trim() && !raw.startsWith(' ')) {
        inHierarchy = false
        stack.length = 0
      }
      continue
    }
    const indent = m[1].length
    const cls = m[2]
    const vis = m[4]
    const l = Number(m[5])
    const t = Number(m[6])
    const r = Number(m[7])
    const b = Number(m[8])
    const id = m[9] || ''

    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop()
    const parent = stack.length ? stack[stack.length - 1] : null
    const ax = (parent ? parent.ax : 0) + l
    const ay = (parent ? parent.ay : 0) + t
    const visOk = (parent ? parent.visOk : true) && vis === 'V'
    const w = r - l
    const h = b - t

    const node = {
      activity: curActivity,
      indent,
      cls,
      vis,
      visOk,
      id,
      l, t, r, b,
      ax,
      ay,
      ax2: ax + w,
      ay2: ay + h,
      cx: Math.round(ax + w / 2),
      cy: Math.round(ay + h / 2),
      w,
      h,
    }
    stack.push(node)
    if (visOk && w > 0 && h > 0) {
      views.push(node)
    }
  }
  return views
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

/**
 * 基于宿主机 Android 通知流 + DafeiyuVDisplay 无头虚拟屏的微信通道（文本版 v1）。
 * 与 OneBotClient (QQ) 共享同一套事件模型，可并行运行。
 */
export class WeChatVDisplayChannel extends EventEmitter {
  constructor({
    store,
    vdisplayManager,
    logger = console,
    now = () => Date.now(),
    execFileFn = execFileAsync,
    sleepFn = sleep,
  } = {}) {
    super()
    this.store = store
    this.vdisplayManager = vdisplayManager
    this.logger = logger
    this.now = now
    this.execFile = execFileFn
    this.sleep = sleepFn

    this.running = false
    this.pollTimer = null
    this.polling = false
    this.baselineSeeded = false
    this.seenNotifs = new Map() // key -> { sig, postTime, at }
    this.recentInboundRing = new Map() // dedupeKey -> at
    this.recentOutboundEcho = [] // [{ chatName, text, at }]
    this.recentEvents = []

    this.chatRegistry = new Map() // id (wx_u_* / wx_g_*) -> { id, chatType, chatName, updatedAt }
    this.knownGroups = new Set()
    this.knownPrivates = new Set()
    this._registryPath = store?.dataDir ? join(store.dataDir, 'wechat-chats.json') : ''

    this.sendChain = Promise.resolve()
    this.currentChatName = ''
    this.currentChatAt = 0
    this.returnHomeTimer = null
    this._lastStandbyCheckAt = 0
    this._standbyWarming = false
    this._lastWorkingSearchCoord = null
    this.lastError = ''
    this.pollCount = 0
    this.lastPollAt = 0
    this.receivedCount = 0
    this.sentCount = 0

    this._loadRegistry()
  }

  _cfg() {
    return this.store?.getSettings?.()?.wechat || {}
  }

  _phoneCfg() {
    return this.store?.getSettings?.()?.phone || {}
  }

  _adbBin() {
    return String(this._phoneCfg().adb_path || 'adb').trim() || 'adb'
  }

  _serial() {
    return String(this._phoneCfg().serial || '172.28.0.1:5555').trim()
  }

  get enabled() {
    return this._cfg().enabled === true
  }

  get connected() {
    return this.enabled && this.running && !this.lastError
  }

  _loadRegistry() {
    if (!this._registryPath || !existsSync(this._registryPath)) return
    try {
      const raw = JSON.parse(readFileSync(this._registryPath, 'utf8'))
      const items = Array.isArray(raw?.chats) ? raw.chats : []
      for (const it of items) {
        if (!it?.id || !it?.chatName) continue
        this.chatRegistry.set(String(it.id), {
          id: String(it.id),
          chatType: it.chatType === 'group' ? 'group' : 'private',
          chatName: normalizeWeChatChatName(it.chatName),
          updatedAt: Number(it.updatedAt || 0),
        })
        if (it.chatType === 'group') this.knownGroups.add(normalizeWeChatChatName(it.chatName))
        else this.knownPrivates.add(normalizeWeChatChatName(it.chatName))
      }
    } catch {}
  }

  _saveRegistry() {
    if (!this._registryPath) return
    try {
      mkdirSync(dirname(this._registryPath), { recursive: true })
      const chats = [...this.chatRegistry.values()].slice(-400)
      const tmp = `${this._registryPath}.tmp.${process.pid}`
      writeFileSync(tmp, JSON.stringify({ updated_at: this.now(), chats }, null, 2), { mode: 0o600 })
      renameSync(tmp, this._registryPath)
    } catch {}
  }

  _pruneTempDir(dir, prefix, maxKeep = 20) {
    try {
      const files = readdirSync(dir)
        .filter(f => f.startsWith(prefix))
        .map(f => {
          const full = join(dir, f)
          try { return { full, mt: statSync(full).mtimeMs } } catch { return null }
        })
        .filter(Boolean)
        .sort((a, b) => b.mt - a.mt)
      for (const old of files.slice(maxKeep)) {
        try { unlinkSync(old.full) } catch {}
      }
    } catch {}
  }

  registerChat(chatType, rawName) {
    const chatName = normalizeWeChatChatName(rawName)
    if (!chatName) return ''
    const isGroup = chatType === 'group'
    const id = isGroup ? makeWeChatGroupId(chatName) : makeWeChatPrivateId(chatName)
    const prev = this.chatRegistry.get(id)
    const changed = !prev || prev.chatName !== chatName || prev.chatType !== (isGroup ? 'group' : 'private')
    this.chatRegistry.set(id, {
      id,
      chatType: isGroup ? 'group' : 'private',
      chatName,
      updatedAt: this.now(),
    })
    if (isGroup) this.knownGroups.add(chatName)
    else this.knownPrivates.add(chatName)
    if (changed) this._saveRegistry()
    return id
  }

  resolveChatName(idOrName) {
    const key = String(idOrName || '').trim()
    if (!key) return ''
    const hit = this.chatRegistry.get(key)
    if (hit?.chatName) return hit.chatName
    if (isWeChatId(key)) return ''
    return normalizeWeChatChatName(key)
  }

  isAllowedPrivateChat(chatName) {
    const cfg = this._cfg()
    const name = normalizeWeChatChatName(chatName)
    if (!name) return false
    const blocked = new Set([
      ...DEFAULT_BLOCKED_PRIVATE_NAMES,
      ...(Array.isArray(cfg.blocked_private_names) ? cfg.blocked_private_names : []),
    ].map(normalizeWeChatChatName).filter(Boolean))
    if (blocked.has(name)) return false
    const owner = normalizeWeChatChatName(cfg.owner_name || '')
    if (owner && name === owner) return true
    if (cfg.allow_all_private !== false) return true
    const allowed = new Set((Array.isArray(cfg.allowed_private_names) ? cfg.allowed_private_names : []).map(normalizeWeChatChatName).filter(Boolean))
    return allowed.has(name)
  }

  isAllowedGroupChat(groupName) {
    const cfg = this._cfg()
    if (cfg.group_enabled === false) return false
    const name = normalizeWeChatChatName(groupName)
    if (!name) return false
    const blocked = new Set((Array.isArray(cfg.blocked_group_names) ? cfg.blocked_group_names : []).map(normalizeWeChatChatName).filter(Boolean))
    if (blocked.has(name)) return false
    if (cfg.allow_all_groups !== false) return true
    const allowed = new Set((Array.isArray(cfg.allowed_group_names) ? cfg.allowed_group_names : []).map(normalizeWeChatChatName).filter(Boolean))
    return allowed.has(name)
  }

  status() {
    const cfg = this._cfg()
    return {
      enabled: cfg.enabled === true,
      running: this.running,
      connected: this.connected,
      serial: this._serial(),
      self_name: String(cfg.self_name || ''),
      owner_name: String(cfg.owner_name || ''),
      merge_owner_to_qq: cfg.merge_owner_to_qq !== false,
      allow_all_private: cfg.allow_all_private !== false,
      allow_all_groups: cfg.allow_all_groups !== false,
      group_enabled: cfg.group_enabled !== false,
      read_images: cfg.read_images !== false,
      send_stickers: cfg.send_stickers !== false,
      always_keep_vdisplay: cfg.always_keep_vdisplay !== false,
      vdisplay_open: Boolean(this.vdisplayManager?.session?.isOpen),
      poll_interval_ms: Math.max(1000, Number(cfg.poll_interval_ms || 2500)),
      poll_count: this.pollCount,
      last_poll_at: this.lastPollAt,
      received_count: this.receivedCount,
      sent_count: this.sentCount,
      current_chat: this.currentChatName || '',
      known_chats_count: this.chatRegistry.size,
      known_chats: [...this.chatRegistry.values()].slice(-20).reverse(),
      recent_events: this.recentEvents.slice(0, 12),
      last_error: this.lastError,
    }
  }

  start() {
    if (!this.enabled) {
      this.stop()
      return
    }
    if (this.running) return
    this.running = true
    this.baselineSeeded = false
    this.lastError = ''
    this._scheduleNextPoll(150)
    if (this._cfg().always_keep_vdisplay !== false) {
      this.ensureStandby().catch(err => {
        this.logger.warn?.('[大肥鱼陪伴] 微信虚拟屏常驻预热失败:', err?.message || err)
      })
    }
  }

  stop() {
    this.running = false
    if (this.pollTimer) {
      clearTimeout(this.pollTimer)
      this.pollTimer = null
    }
    if (this.returnHomeTimer) {
      clearTimeout(this.returnHomeTimer)
      this.returnHomeTimer = null
    }
    this.currentChatName = ''
    if (this.vdisplayManager?.activeLease?.ownerId === 'wechat-channel' && typeof this.vdisplayManager.release === 'function') {
      this.vdisplayManager.release('wechat-channel', { forceClose: true }).catch(() => {})
    }
  }

  /** 全天候保活：当未有高优先级任务占用虚拟屏时，自动在息屏后台虚拟屏保持微信首页常驻热态 */
  async ensureStandby() {
    if (!this.running || !this.enabled || !this.vdisplayManager) return { skipped: true }
    if (this._cfg().always_keep_vdisplay === false) return { skipped: true }
    if (this._standbyWarming) return { skipped: true }
    const holder = this.vdisplayManager.activeLease
    if (holder && holder.ownerId !== 'wechat-channel') {
      return { skipped: true, busy: true }
    }
    if (holder?.ownerId === 'wechat-channel' && this.vdisplayManager.session?.isOpen) {
      return { ok: true, reused: true }
    }
    this._standbyWarming = true
    try {
      return await this._enqueue(async () => {
        if (!this.running || !this.enabled) return { skipped: true }
        const curHolder = this.vdisplayManager.activeLease
        if (curHolder && curHolder.ownerId !== 'wechat-channel') return { skipped: true, busy: true }
        const cfg = this._cfg()
        const acq = await this.vdisplayManager.acquire({
          ownerId: 'wechat-channel',
          kind: 'wechat',
          priority: 10,
          idleCloseMs: 0,
          displayOpts: {
            width: Number(cfg.display_width || 720),
            height: Number(cfg.display_height || 1600),
            density: Number(cfg.display_density || 280),
            name: 'dafeiyu-bg',
            screenOffMode: this._phoneCfg().screen_off_mode !== false,
          },
          onPreempt: async () => {
            this.currentChatName = ''
            if (this.returnHomeTimer) {
              clearTimeout(this.returnHomeTimer)
              this.returnHomeTimer = null
            }
          },
        })
        if (!acq?.ok || !acq.session) return { ok: false, busy: Boolean(acq?.busy) }
        await this._ensureWeChatHome(acq.session).catch(() => {})
        await this._parkWeChatInBackground(acq.session).catch(() => {})
        this.currentChatName = ''
        return { ok: true, displayId: acq.session.displayId }
      })
    } finally {
      this._standbyWarming = false
    }
  }

  /**
   * 关键机制：将微信切到后台热保活态（PAUSED, visible=false）而非留在虚拟屏前台。
   * 微信只要在前台 RESUMED 就会静默吞掉所有安卓系统通知；用轻量系统页顶在虚拟屏上层后，
   * 微信会立刻恢复正常弹窗通知，且仍常驻内存（下次 HOT 切回仅需 ~210ms，零冷启）。
   */
  async _parkWeChatInBackground(session) {
    if (!session?.isOpen) return false
    const focus = await this._getFocusedWindow(session.displayId).catch(() => '')
    if (focus.includes('ChattingUI') || focus.includes('FTSMainUI') || focus.includes('PopupWindow')) {
      await session.key('back').catch(() => {})
      await this.sleep(300)
      const f2 = await this._getFocusedWindow(session.displayId).catch(() => '')
      if (f2.includes('ChattingUI') || f2.includes('FTSMainUI') || f2.includes('PopupWindow')) {
        await session.key('back').catch(() => {})
        await this.sleep(250)
      }
    }
    await this._runAdb([
      'shell', 'am', 'start', '--display', String(session.displayId),
      '-n', 'com.android.settings/.Settings',
    ], { timeoutMs: 8000 }).catch(() => {})
    if (session.physicalScreenOff) {
      await session._send?.('keepoff', 4000).catch(() => {})
    }
    return true
  }

  restart() {
    this.stop()
    this.start()
  }

  _scheduleNextPoll(delayMs = null) {
    if (!this.running) return
    if (this.pollTimer) clearTimeout(this.pollTimer)
    const interval = delayMs ?? Math.max(1000, Number(this._cfg().poll_interval_ms || 2500))
    this.pollTimer = setTimeout(async () => {
      this.pollTimer = null
      if (!this.running) return
      try {
        await this.pollOnce()
      } catch (err) {
        this.lastError = String(err?.message || err).slice(0, 200)
      }
      this._scheduleNextPoll()
    }, interval)
    this.pollTimer.unref?.()
  }

  async _runAdb(args, { timeoutMs = 10000 } = {}) {
    const serial = this._serial()
    const full = serial ? ['-s', serial, ...args] : args
    const { stdout } = await this.execFile(this._adbBin(), full, {
      timeout: timeoutMs,
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    })
    return String(stdout || '')
  }

  _recordEvent(entry) {
    this.recentEvents.unshift({ at: this.now(), ...entry })
    if (this.recentEvents.length > 30) this.recentEvents.length = 30
  }

  _isSelfEcho(chatName, text) {
    const now = this.now()
    const normName = normalizeWeChatChatName(chatName)
    const normText = String(text || '').trim()
    this.recentOutboundEcho = this.recentOutboundEcho.filter(e => now - e.at < 20000)
    return this.recentOutboundEcho.some(e => e.chatName === normName && e.text === normText)
  }

  _selfNames() {
    const s = this.store?.getSettings?.() || {}
    const cfg = s.wechat || {}
    return [
      cfg.self_name,
      s.role_name,
      ...(Array.isArray(s.onebot?.group_address_names) ? s.onebot.group_address_names : []),
    ].map(x => String(x || '').trim()).filter(Boolean)
  }

  async pollOnce({ emitOnSeed = false } = {}) {
    if (this.polling) return { skipped: true }
    this.polling = true
    try {
      const stdout = await this._runAdb(['shell', 'dumpsys', 'notification', '--noredact'], { timeoutMs: 10000 })
      this.pollCount++
      this.lastPollAt = this.now()
      this.lastError = ''

      // 若开启全天候虚拟屏常驻，每 15 秒自检一次：若高优先级任务刚释放或虚拟屏异常退出，自动重新热备微信
      if (this.running && this._cfg().always_keep_vdisplay !== false) {
        const nowCheck = this.now()
        if (nowCheck - this._lastStandbyCheckAt >= 15000) {
          this._lastStandbyCheckAt = nowCheck
          const holder = this.vdisplayManager?.activeLease
          const needWarm = !this.vdisplayManager?.session?.isOpen || !holder
          if (needWarm && (!holder || holder.ownerId === 'wechat-channel')) {
            this.ensureStandby().catch(() => {})
          }
        }
      }

      const cfg = this._cfg()
      const parsed = parseWeChatNotifications(stdout, {
        selfNames: this._selfNames(),
        knownGroupNames: [...this.knownGroups, ...(cfg.allowed_group_names || [])],
        knownPrivateNames: [...this.knownPrivates, ...(cfg.allowed_private_names || []), cfg.owner_name || ''],
      })

      const activeKeys = new Set(parsed.map(p => p.key))
      for (const oldKey of [...this.seenNotifs.keys()]) {
        if (!activeKeys.has(oldKey)) this.seenNotifs.delete(oldKey)
      }

      if (!this.baselineSeeded && !emitOnSeed) {
        this.baselineSeeded = true
        for (const item of parsed) {
          const sig = `${item.chatType}|${item.chatName}|${item.sender}|${item.text}|${item.unreadCount}`
          this.seenNotifs.set(item.key, { sig, postTime: item.postTime, at: this.now() })
          this.registerChat(item.chatType, item.chatName)
        }
        return { ok: true, seeded: parsed.length, emitted: 0 }
      }
      this.baselineSeeded = true

      let emitted = 0
      const selfNameNorm = normalizeWeChatChatName(cfg.self_name || '')
      const nowTs = this.now()

      // 清理过期入站去重记录
      for (const [k, ts] of this.recentInboundRing.entries()) {
        if (nowTs - ts > 15000) this.recentInboundRing.delete(k)
      }

      for (const item of parsed) {
        const sig = `${item.chatType}|${item.chatName}|${item.sender}|${item.text}|${item.unreadCount}`
        const prev = this.seenNotifs.get(item.key)
        if (prev && prev.sig === sig && (!item.postTime || prev.postTime === item.postTime)) {
          continue
        }
        this.seenNotifs.set(item.key, { sig, postTime: item.postTime, at: nowTs })

        // 过滤自己发出的回声
        if (selfNameNorm && normalizeWeChatChatName(item.sender) === selfNameNorm) continue
        if (this._isSelfEcho(item.chatName, item.text)) continue

        const mediaInfo = classifyWeChatMediaNotice(item.text)
        // 连续多张 [图片]/[动画表情] 的文本完全相同，把 postTime/unreadCount 拼入去重键防吞后续图片
        const contentKey = mediaInfo.hasMedia
          ? `${item.chatType}|${item.chatName}|${item.sender}|${item.text}|${item.postTime || 0}|${item.unreadCount || 1}`
          : `${item.chatType}|${item.chatName}|${item.sender}|${item.text}`
        if (this.recentInboundRing.has(contentKey)) continue
        this.recentInboundRing.set(contentKey, nowTs)

        const images = []
        let outboundText = item.text
        if (mediaInfo.hasMedia && cfg.read_images !== false && this.vdisplayManager) {
          try {
            const cap = await this.captureLatestChatImage(item.chatName, {
              isSticker: mediaInfo.isSticker && !mediaInfo.isPhoto,
            })
            if (cap?.ok && cap.path) {
              images.push({ path: cap.path })
              outboundText = mediaInfo.strippedText || (mediaInfo.isSticker && !mediaInfo.isPhoto ? '[发来了一个表情包]' : '')
            }
          } catch (err) {
            this.logger.warn?.(`[大肥鱼陪伴] 微信抓图降级为纯文本(${item.chatName}):`, err?.message || err)
          }
        }

        if (item.chatType === 'group') {
          if (!this.isAllowedGroupChat(item.chatName)) continue
          const gid = this.registerChat('group', item.chatName)
          const uid = makeWeChatPrivateId(item.sender || '群友')
          const evt = {
            platform: 'wechat',
            group_id: gid,
            group_name: item.chatName,
            user_id: uid,
            self_id: WECHAT_SELF_ID,
            message_id: `wxm-${nowTs}-${emitted}`,
            nickname: item.sender || '群友',
            text: outboundText,
            raw_text: item.text,
            images,
            files: [],
            cards: [],
            mentioned_self: Boolean(item.mentionedSelf),
            mentioned_ids: item.mentionedSelf ? [WECHAT_SELF_ID] : [],
            reply_to_id: '',
            received_at: item.postTime || nowTs,
          }
          this.receivedCount++
          this._recordEvent({ dir: 'in', chatType: 'group', chatName: item.chatName, sender: item.sender, text: `${images.length ? '[图]' : ''}${item.text.slice(0, 60)}` })
          this.emit('group_message', evt)
          emitted++
        } else {
          if (!this.isAllowedPrivateChat(item.chatName)) continue
          const uid = this.registerChat('private', item.chatName)
          const evt = {
            platform: 'wechat',
            user_id: uid,
            self_id: WECHAT_SELF_ID,
            message_id: `wxm-${nowTs}-${emitted}`,
            nickname: item.chatName,
            text: outboundText,
            raw_text: item.text,
            images,
            files: [],
            cards: [],
            reply_to_id: '',
            received_at: item.postTime || nowTs,
          }
          this.receivedCount++
          this._recordEvent({ dir: 'in', chatType: 'private', chatName: item.chatName, sender: item.chatName, text: `${images.length ? '[图]' : ''}${item.text.slice(0, 60)}` })
          this.emit('private_message', evt)
          emitted++
        }
      }

      return { ok: true, count: parsed.length, emitted }
    } catch (err) {
      this.lastError = String(err?.message || err).slice(0, 200)
      throw err
    } finally {
      this.polling = false
    }
  }

  async _getFocusedWindow(displayId) {
    const out = await this._runAdb(['shell', 'dumpsys', 'window', 'displays'], { timeoutMs: 6000 })
    const blocks = out.split(/Display:\s*mDisplayId=/g)
    for (const b of blocks) {
      if (b.startsWith(`${displayId} `) || b.startsWith(`${displayId}\n`) || b.startsWith(`${displayId}\r`)) {
        const m = /mCurrentFocus=Window\{[^\}]*\s+([^\s\}]+)\}/.exec(b)
        return m ? m[1] : ''
      }
    }
    const fallback = new RegExp(`mCurrentFocus=Window\\{[^\\}]*\\s+(${WECHAT_PACKAGE}[^\\s\\}]+)\\}`).exec(out)
    return fallback ? fallback[1] : ''
  }

  async _dumpWeChatViews() {
    const out = await this._runAdb(['shell', 'dumpsys', 'activity', WECHAT_PACKAGE], { timeoutMs: 8000 })
    return parseWeChatViewTree(out)
  }

  _findChatControls(views, height = 1600) {
    const minY = Math.round(height * 0.45)
    const edit = views.find(v => v.ay >= minY && (v.id === 'app:id/bkk' || /MMFlexEditText|MMEditText/.test(v.cls)))
    const voiceToggle = views.find(v => v.ay >= minY && v.id === 'app:id/bpe')
    const sendBtn = views.find(v => v.ay >= minY && (v.id === 'app:id/bql' || (/Button$/.test(v.cls) && v.ax >= 500 && v.w >= 60 && v.w <= 180)))
    return { edit, voiceToggle, sendBtn }
  }

  async _ensureWeChatHome(session) {
    for (let attempt = 0; attempt < 4; attempt++) {
      const focus = await this._getFocusedWindow(session.displayId)
      if (!focus.includes(WECHAT_PACKAGE)) {
        await session.launchApp(WECHAT_PACKAGE)
        for (let i = 0; i < 14; i++) {
          const f2 = await this._getFocusedWindow(session.displayId)
          if (f2.includes('LauncherUI') || f2.includes('ChattingUI')) break
          await this.sleep(180)
        }
        continue
      }
      if (focus.includes('WeChatSplashActivity')) {
        await this.sleep(450)
        continue
      }
      if (focus.includes('LauncherUI')) {
        const views = await this._dumpWeChatViews()
        const { edit } = this._findChatControls(views, session.height)
        if (!edit) return true
      }
      await session.key('back')
      await this.sleep(240)
    }
    const finalFocus = await this._getFocusedWindow(session.displayId)
    return finalFocus.includes('LauncherUI')
  }

  async _openChatRoom(session, rawChatName) {
    const chatName = normalizeWeChatChatName(rawChatName)
    if (!chatName) throw new Error('微信目标会话名称为空')

    // 快速通道：已在同一会话的 ChattingUI 中（预热命中或连发 ‹split› 分段气泡）
    if (this.currentChatName === chatName && this.now() - this.currentChatAt < 35000) {
      const focus = await this._getFocusedWindow(session.displayId)
      if (focus.includes('ChattingUI') || focus.includes('LauncherUI')) {
        const views = await this._dumpWeChatViews()
        const { edit, voiceToggle } = this._findChatControls(views, session.height)
        if (edit || voiceToggle) return { reused: true, views }
      }
    }

    const okHome = await this._ensureWeChatHome(session)
    if (!okHome) throw new Error('未能回到微信主界面')
    await this.sleep(100)

    const w = session.width || 720
    const h = session.height || 1600
    const dpiScale = (session.density || 280) / 280

    // 点击顶部搜索图标进入 FTSMainUI（优先复用上次命中的坐标，兼容不同 DPI 缩放，误触「+」菜单自动按返回重试）
    const baseCandidates = [
      [Math.round(w * 0.66), Math.round(44 * dpiScale)],
      [Math.round(w * 0.828), Math.round(44 * dpiScale)],
      [Math.round(w * 0.66), Math.round(188 * dpiScale)],
      [Math.round(w * 0.828), Math.round(188 * dpiScale)],
    ]
    const searchCandidates = this._lastWorkingSearchCoord
      ? [this._lastWorkingSearchCoord, ...baseCandidates.filter(([x, y]) => x !== this._lastWorkingSearchCoord[0] || y !== this._lastWorkingSearchCoord[1])]
      : baseCandidates
    let inSearch = false
    for (const [sx, sy] of searchCandidates) {
      await session.tap(sx, sy)
      for (let i = 0; i < 8; i++) {
        await this.sleep(180)
        const f = await this._getFocusedWindow(session.displayId)
        if (f.includes('FTSMainUI') || f.includes('Search')) {
          inSearch = true
          this._lastWorkingSearchCoord = [sx, sy]
          break
        }
        if (f.includes('PopupWindow')) {
          await session.key('back')
          await this.sleep(220)
          break
        }
      }
      if (inSearch) break
    }
    if (!inSearch) throw new Error('未能打开微信搜索页 (FTSMainUI)')

    await this.sleep(120)
    await session.inputText(chatName)

    // 动态轮询 FTSMainUI View Hierarchy（每 180ms 检查一次，一搜出 app:id/odf 或 app:id/a_4 立刻秒点）
    let dynamicTargets = []
    let sawNonEmptyFtsViews = false
    for (let i = 0; i < 6; i++) {
      await this.sleep(180)
      const ftsViews = (await this._dumpWeChatViews()).filter(v => /FTS|Search/i.test(v.activity))
      if (ftsViews.length > 0) sawNonEmptyFtsViews = true
      const firstTitle = ftsViews.find(v => v.id === 'app:id/odf' && v.ay >= 100 && v.ay < h - 80)
      const firstAvatar = ftsViews.find(v => v.id === 'app:id/a_4' && v.ay >= 100 && v.ay < h - 80)
      if (firstTitle) dynamicTargets.push([firstTitle.cx, firstTitle.cy])
      if (firstAvatar) dynamicTargets.push([firstAvatar.cx, firstAvatar.cy])
      if (dynamicTargets.length) break
    }
    if (!dynamicTargets.length) {
      if (sawNonEmptyFtsViews) {
        await session.key('back').catch(() => {})
        throw new Error(`微信搜索「${chatName}」无匹配联系人/群聊结果，已中止防错发给其他联系人`)
      }
      // 仅在 dumpsys activity 未返回 FTS 控件树（如精简 ROM 或单测 mock）时保留保守兜底坐标
      dynamicTargets.push([Math.round(w * 0.42), Math.round(265 * dpiScale)])
      dynamicTargets.push([Math.round(w * 0.42), Math.round(335 * dpiScale)])
    }

    for (const [rx, ry] of dynamicTargets) {
      await session.tap(rx, ry)
      for (let i = 0; i < 8; i++) {
        await this.sleep(180)
        const f = await this._getFocusedWindow(session.displayId)
        if (f.includes('ChattingUI')) {
          const views = await this._dumpWeChatViews()
          this.currentChatName = chatName
          this.currentChatAt = this.now()
          return { reused: false, views }
        }
      }
    }
    throw new Error(`微信搜索「${chatName}」后未能进入聊天窗口`)
  }

  _scheduleReturnHome(delayMs = 6500) {
    if (this.returnHomeTimer) clearTimeout(this.returnHomeTimer)
    if (this._cfg().keep_wechat_home === false) return
    this.returnHomeTimer = setTimeout(() => {
      this.returnHomeTimer = null
      this._enqueue(async () => {
        if (!this.vdisplayManager?.session?.isOpen) return
        if (this.vdisplayManager?.activeLease?.ownerId !== 'wechat-channel') return
        const session = this.vdisplayManager.session
        await this._parkWeChatInBackground(session).catch(() => {})
        this.currentChatName = ''
      }).catch(() => {})
    }, Math.max(1500, Number(delayMs) || 6500))
    this.returnHomeTimer.unref?.()
  }

  _enqueue(fn) {
    const next = this.sendChain.then(fn, fn)
    this.sendChain = next.catch(() => {})
    return next
  }

  /**
   * 并行预热：在大模型刚开始思考回复时提前把微信热切进目标 ChattingUI，
   * 让“切微信+搜名字”与“模型思考”完全并行；等回复出炉时直接原地 1 秒内发出！
   */
  async prewarmChat(idOrName) {
    const targetName = this.resolveChatName(idOrName)
    if (!targetName || !this.enabled || !this.vdisplayManager) return { skipped: true }
    const holder = this.vdisplayManager.activeLease
    if (holder && holder.ownerId !== 'wechat-channel') return { skipped: true, busy: true }
    if (this.currentChatName === targetName && this.now() - this.currentChatAt < 25000) {
      this._scheduleReturnHome(15000)
      return { ok: true, reused: true }
    }
    if (this.returnHomeTimer) {
      clearTimeout(this.returnHomeTimer)
      this.returnHomeTimer = null
    }
    return await this._enqueue(async () => {
      const cfg = this._cfg()
      const keepAlive = cfg.always_keep_vdisplay !== false
      const idleCloseMs = keepAlive ? 0 : Math.max(15000, Number(cfg.send_idle_release_ms ?? 25000))
      const acq = await this.vdisplayManager.acquire({
        ownerId: 'wechat-channel',
        kind: 'wechat',
        priority: 10,
        idleCloseMs,
        displayOpts: {
          width: Number(cfg.display_width || 720),
          height: Number(cfg.display_height || 1600),
          density: Number(cfg.display_density || 280),
          name: 'dafeiyu-bg',
          screenOffMode: this._phoneCfg().screen_off_mode !== false,
        },
        onPreempt: async () => {
          this.currentChatName = ''
          if (this.returnHomeTimer) {
            clearTimeout(this.returnHomeTimer)
            this.returnHomeTimer = null
          }
        },
      })
      if (!acq?.ok || !acq.session) return { ok: false, busy: Boolean(acq?.busy) }
      const { views } = await this._openChatRoom(acq.session, targetName)
      const ctrls = this._findChatControls(views, acq.session.height)
      if (!ctrls.edit && ctrls.voiceToggle) {
        await acq.session.tap(ctrls.voiceToggle.cx, ctrls.voiceToggle.cy).catch(() => {})
      }
      // 15 秒兜底：如果模型决定静默不回复或超时，自动退回后台保证后续通知正常弹出
      this._scheduleReturnHome(15000)
      return { ok: true, prewarmed: targetName }
    })
  }

  async sendChatText(chatName, text) {
    const targetName = normalizeWeChatChatName(chatName)
    const msg = String(text || '').trim()
    if (!targetName) throw new Error('微信目标会话名称为空')
    if (!msg) return { ok: false, skipped: true, reason: 'empty_text' }
    if (!this.vdisplayManager) throw new Error('未挂载 VirtualDisplayManager，无法发送微信消息')

    if (this.returnHomeTimer) {
      clearTimeout(this.returnHomeTimer)
      this.returnHomeTimer = null
    }

    return await this._enqueue(async () => {
      const cfg = this._cfg()
      const keepAlive = cfg.always_keep_vdisplay !== false
      const idleCloseMs = keepAlive ? 0 : Math.max(5000, Number(cfg.send_idle_release_ms ?? 25000))
      const acq = await this.vdisplayManager.acquire({
        ownerId: 'wechat-channel',
        kind: 'wechat',
        priority: 10,
        idleCloseMs,
        displayOpts: {
          width: Number(cfg.display_width || 720),
          height: Number(cfg.display_height || 1600),
          density: Number(cfg.display_density || 280),
          name: 'dafeiyu-bg',
          screenOffMode: this._phoneCfg().screen_off_mode !== false,
        },
        onPreempt: async () => {
          this.currentChatName = ''
          if (this.returnHomeTimer) {
            clearTimeout(this.returnHomeTimer)
            this.returnHomeTimer = null
          }
        },
      })
      if (!acq?.ok || !acq.session) {
        throw new Error(acq?.reason || '后台虚拟屏正被高优先级任务占用')
      }

      const session = acq.session
      const { views: initViews } = await this._openChatRoom(session, targetName)
      let views = initViews
      let ctrls = this._findChatControls(views, session.height)

      // 若当前处于语音输入模式（bkk 不可见），点左下角切换键盘
      if (!ctrls.edit && ctrls.voiceToggle) {
        await session.tap(ctrls.voiceToggle.cx, ctrls.voiceToggle.cy)
        await this.sleep(250)
        views = await this._dumpWeChatViews()
        ctrls = this._findChatControls(views, session.height)
      }
      if (!ctrls.edit) {
        throw new Error(`在「${targetName}」聊天页未找到文字输入框 (app:id/bkk)`)
      }

      await session.tap(ctrls.edit.cx, ctrls.edit.cy)
      await this.sleep(130)
      await session.inputText(msg)
      await this.sleep(180)

      views = await this._dumpWeChatViews()
      ctrls = this._findChatControls(views, session.height)
      if (!ctrls.sendBtn) {
        await this.sleep(220)
        views = await this._dumpWeChatViews()
        ctrls = this._findChatControls(views, session.height)
      }
      if (!ctrls.sendBtn) {
        throw new Error(`输入文字后未检测到微信发送按钮 (app:id/bql)，已中止防误触`)
      }

      // 写入回声防护，避免通知回扫误判
      this.recentOutboundEcho.push({ chatName: targetName, text: msg, at: this.now() })
      await session.tap(ctrls.sendBtn.cx, ctrls.sendBtn.cy)
      await this.sleep(140)

      this.currentChatName = targetName
      this.currentChatAt = this.now()
      this.sentCount++
      if (idleCloseMs > 0) this.vdisplayManager.touch?.('wechat-channel', idleCloseMs)
      this._recordEvent({ dir: 'out', chatType: 'chat', chatName: targetName, text: msg.slice(0, 60) })
      this._scheduleReturnHome()

      return {
        ok: true,
        status: 'ok',
        retcode: 0,
        data: { message_id: `wxs-${this.now()}` },
        chatName: targetName,
      }
    })
  }

  async sendPrivateText(userIdOrName, text) {
    const name = this.resolveChatName(userIdOrName)
    if (!name) throw new Error(`未知的微信私聊目标：${userIdOrName}`)
    return await this.sendChatText(name, text)
  }

  async sendGroupText(groupIdOrName, text) {
    const name = this.resolveChatName(groupIdOrName)
    if (!name) throw new Error(`未知的微信群聊目标：${groupIdOrName}`)
    return await this.sendChatText(name, text)
  }

  _inboundImageDir() {
    const dir = this.store?.dataDir
      ? join(this.store.dataDir, 'inbound-originals')
      : join(tmpdir(), 'dafeiyu-wx-inbound')
    mkdirSync(dir, { recursive: true })
    return dir
  }

  async _cropChatImageFile(srcPath, dstPath, { topRatio = 0.11, bottomRatio = 0.88 } = {}) {
    try {
      await this.execFile('python3', [
        '-c',
        'import sys; from PIL import Image; im=Image.open(sys.argv[1]); w,h=im.size; im.crop((0,int(h*float(sys.argv[3])),w,int(h*float(sys.argv[4])))).save(sys.argv[2], "JPEG", quality=86)',
        srcPath,
        dstPath,
        String(topRatio),
        String(bottomRatio),
      ], { timeout: 5000 })
      return dstPath
    } catch {
      return srcPath
    }
  }

  /**
   * 固定流程读图：仅在收到 [图片]/[动画表情] 通知时触发。
   * 1) 热切进对应 ChattingUI；
   * 2) 若为 [图片]，按 app:id/bkm 定位最新收到的图片气泡点开全屏原图截屏再返回；
   * 3) 若为 [动画表情] 或未进入全屏预览，直接截取聊天窗口并裁掉顶/底栏，供多模态模型识图。
   */
  async captureLatestChatImage(chatName, { isSticker = false } = {}) {
    const targetName = normalizeWeChatChatName(chatName)
    if (!targetName) throw new Error('微信读图目标会话为空')
    if (!this.vdisplayManager) throw new Error('未挂载 VirtualDisplayManager，无法读图')

    if (this.returnHomeTimer) {
      clearTimeout(this.returnHomeTimer)
      this.returnHomeTimer = null
    }

    return await this._enqueue(async () => {
      const cfg = this._cfg()
      const keepAlive = cfg.always_keep_vdisplay !== false
      const idleCloseMs = keepAlive ? 0 : Math.max(12000, Number(cfg.send_idle_release_ms ?? 25000))
      const acq = await this.vdisplayManager.acquire({
        ownerId: 'wechat-channel',
        kind: 'wechat',
        priority: 10,
        idleCloseMs,
        displayOpts: {
          width: Number(cfg.display_width || 720),
          height: Number(cfg.display_height || 1600),
          density: Number(cfg.display_density || 280),
          name: 'dafeiyu-bg',
          screenOffMode: this._phoneCfg().screen_off_mode !== false,
        },
        onPreempt: async () => {
          this.currentChatName = ''
          if (this.returnHomeTimer) {
            clearTimeout(this.returnHomeTimer)
            this.returnHomeTimer = null
          }
        },
      })
      if (!acq?.ok || !acq.session) {
        throw new Error(acq?.reason || '后台虚拟屏正被高优先级任务占用')
      }

      const session = acq.session
      const w = session.width || 720
      const h = session.height || 1600
      await this._openChatRoom(session, targetName)
      await this.sleep(650)

      let mode = 'bubble_crop'
      let rawB64 = ''

      // 普通图片：尝试点击最新收到的图片气泡（app:id/bkm / app:id/bko）进入全屏高清查看
      if (!isSticker) {
        const views = (await this._dumpWeChatViews()).filter(v => v.activity.includes('ChattingUI'))
        const imgBubbles = views.filter(v =>
          (v.id === 'app:id/bkm' || v.id === 'app:id/bko')
          && v.w >= 80 && v.h >= 80
          && v.ay >= 120 && v.ay < h - 140
        )
        const incoming = imgBubbles.filter(v => v.ax < w * 0.45)
        const pool = incoming.length ? incoming : imgBubbles
        const newest = pool.sort((a, b) => b.ay2 - a.ay2)[0]
        if (newest) {
          const tapY = Math.max(180, Math.min(h - 220, newest.cy))
          await session.tap(newest.cx, tapY)
          let inGallery = false
          for (let i = 0; i < 5; i++) {
            await this.sleep(320)
            const f = await this._getFocusedWindow(session.displayId)
            if (/ImageGallery|MediaPreview|Gallery|PhotoView|SubSampling/i.test(f)) {
              inGallery = true
              break
            }
          }
          if (inGallery) {
            await this.sleep(350)
            const cap = await session.capture({ quality: 82, includeUi: false })
            if (cap?.imageBase64) {
              rawB64 = cap.imageBase64
              mode = 'gallery'
            }
            await session.key('back').catch(() => {})
            await this.sleep(350)
          }
        }
      }

      // 表情包或兜底：直接截取聊天页并裁掉顶栏/输入栏
      if (!rawB64) {
        const cap = await session.capture({ quality: 82, includeUi: false })
        rawB64 = cap?.imageBase64 || ''
        mode = 'bubble_crop'
      }
      if (!rawB64) throw new Error('虚拟屏截屏返回空画面')

      const dir = this._inboundImageDir()
      const ts = this.now()
      const rawPath = join(dir, `wx-raw-${ts}.jpg`)
      writeFileSync(rawPath, Buffer.from(rawB64, 'base64'))
      const finalPath = mode === 'gallery'
        ? rawPath
        : await this._cropChatImageFile(rawPath, join(dir, `wx-crop-${ts}.jpg`), { topRatio: 0.11, bottomRatio: 0.88 })
      if (finalPath !== rawPath) {
        try { unlinkSync(rawPath) } catch {}
      }
      this._pruneTempDir(dir, 'wx-', 30)

      this.currentChatName = targetName
      this.currentChatAt = this.now()
      // 保留 15 秒聊天页热态，让大肥鱼看完图思考完直接原地发回复，省去二次搜群
      this._scheduleReturnHome(15000)
      return { ok: true, path: finalPath, mode, chatName: targetName }
    })
  }

  async _prepareOutboundImage(filePathOrBuf) {
    let localPath = ''
    let ext = '.jpg'
    const tempFilesToClean = []
    const cacheDir = this.store?.dataDir ? join(this.store.dataDir, 'cache') : join(tmpdir(), 'dafeiyu-wx-out')
    mkdirSync(cacheDir, { recursive: true })

    if (Buffer.isBuffer(filePathOrBuf)) {
      const mime = detectImageMediaType(filePathOrBuf)
      if (!mime || !ALLOWED_IMAGE_MIME_EXT[mime]) {
        throw new Error('待发送图片缓冲不是受支持的图片格式 (jpeg/png/gif/webp)')
      }
      ext = ALLOWED_IMAGE_MIME_EXT[mime]
      localPath = join(cacheDir, `wx-out-${this.now()}${ext}`)
      writeFileSync(localPath, filePathOrBuf)
      tempFilesToClean.push(localPath)
    } else {
      localPath = String(filePathOrBuf || '').trim()
      if (localPath.startsWith('file://')) {
        try { localPath = decodeURIComponent(localPath.slice(7)) } catch { throw new Error('无效的文件路径编码') }
      }
      const allowedRoots = [this.store?.dataDir, tmpdir()].filter(Boolean)
      localPath = assertSafeLocalPath(localPath, allowedRoots, { mustExist: true, denySensitive: true })
      const head = readFileHeaderBytes(localPath, 16)
      const mime = detectImageMediaType(head)
      if (!mime || !ALLOWED_IMAGE_MIME_EXT[mime]) {
        throw new Error('待发送文件魔数校验未通过，拒绝推送非图片文件')
      }
      ext = ALLOWED_IMAGE_MIME_EXT[mime]
    }

    try {
      // 微信相册对 webp 兼容不佳，遇到 webp 自动转为 png
      if (ext === '.webp') {
        const pngPath = join(cacheDir, `wx-conv-${this.now()}.png`)
        await this.execFile('python3', [
          '-c',
          'import sys; from PIL import Image; Image.open(sys.argv[1]).convert("RGBA").save(sys.argv[2], "PNG")',
          localPath,
          pngPath,
        ], { timeout: 8000 })
        localPath = pngPath
        ext = '.png'
        tempFilesToClean.push(pngPath)
      }

      const remoteDir = '/sdcard/Pictures/DafeiyuOutbox'
      const remoteFile = `${remoteDir}/wx_send_${this.now()}${ext}`
      await this._runAdb(['shell', `mkdir -p ${posixQuote(remoteDir)}`], { timeoutMs: 6000 })
      await this._runAdb(['push', localPath, remoteFile], { timeoutMs: 15000 })
      // Android 11+ 同步刷新 MediaStore，微信相册立刻把这张图排在「最近」第 1 格
      await this._runAdb(['shell', `content call --uri content://media --method scan_file --arg ${posixQuote(remoteFile)}`], { timeoutMs: 8000 })
      // 异步清理旧图，只保留最近 5 张防止占满手机空间（全部安全引用防 shell 注入）
      this._runAdb(['shell', `ls -1t ${posixQuote(remoteDir)} | tail -n +6 | while IFS= read -r f; do rm -f ${posixQuote(remoteDir)}"/$f"; done`], { timeoutMs: 6000 }).catch(() => {})
      return { localPath, remoteFile, ext }
    } finally {
      for (const f of tempFilesToClean) {
        try { unlinkSync(f) } catch {}
      }
    }
  }

  /**
   * 固定流程发送表情包/图片（零视觉模型开销）：
   * 1) 在串行队列内 adb push 到手机相册 + 同步 MediaStore scan_file（避免并发覆盖第 1 格）；
   * 2) 进 ChattingUI → 点「+」(app:id/bjz) → 点「相册」；
   * 3) 在 LocalMediaPickerUI 里勾选最近第 1 格 (app:id/lqa 顶部第 1 格圆圈) → 点「发送」(app:id/m3m)。
   */
  async sendChatImage(chatName, filePathOrBuf) {
    const targetName = normalizeWeChatChatName(chatName)
    if (!targetName) throw new Error('微信目标会话名称为空')
    if (this._cfg().send_stickers === false) {
      return { ok: false, skipped: true, reason: 'wechat_stickers_disabled' }
    }
    if (!this.vdisplayManager) throw new Error('未挂载 VirtualDisplayManager，无法发送微信图片')

    if (this.returnHomeTimer) {
      clearTimeout(this.returnHomeTimer)
      this.returnHomeTimer = null
    }

    return await this._enqueue(async () => {
      const prepared = await this._prepareOutboundImage(filePathOrBuf)
      const cfg = this._cfg()
      const keepAlive = cfg.always_keep_vdisplay !== false
      const idleCloseMs = keepAlive ? 0 : Math.max(5000, Number(cfg.send_idle_release_ms ?? 25000))
      const acq = await this.vdisplayManager.acquire({
        ownerId: 'wechat-channel',
        kind: 'wechat',
        priority: 10,
        idleCloseMs,
        displayOpts: {
          width: Number(cfg.display_width || 720),
          height: Number(cfg.display_height || 1600),
          density: Number(cfg.display_density || 280),
          name: 'dafeiyu-bg',
          screenOffMode: this._phoneCfg().screen_off_mode !== false,
        },
        onPreempt: async () => {
          this.currentChatName = ''
          if (this.returnHomeTimer) {
            clearTimeout(this.returnHomeTimer)
            this.returnHomeTimer = null
          }
        },
      })
      if (!acq?.ok || !acq.session) {
        throw new Error(acq?.reason || '后台虚拟屏正被高优先级任务占用')
      }

      const session = acq.session
      const w = session.width || 720
      const h = session.height || 1600
      await this._openChatRoom(session, targetName)

      const vChat = (await this._dumpWeChatViews()).filter(v => v.activity.includes('ChattingUI'))
      const plusBtn = vChat.find(v => v.id === 'app:id/bjz')
      if (!plusBtn) throw new Error(`在「${targetName}」聊天页未找到「+」按钮 (app:id/bjz)`)

      await session.tap(plusBtn.cx, plusBtn.cy)
      await this.sleep(700)

      // 点击「+」面板左上角第 1 格「相册」
      const albumX = Math.round(w * 0.185)
      const albumY = Math.round(h * 0.588)
      await session.tap(albumX, albumY)

      let inPicker = false
      for (let i = 0; i < 8; i++) {
        await this.sleep(350)
        const f = await this._getFocusedWindow(session.displayId)
        if (/LocalMediaPickerUI|AlbumPreviewUI|Gallery/i.test(f)) {
          inPicker = true
          break
        }
      }
      if (!inPicker) {
        await session.key('back').catch(() => {})
        throw new Error('未能打开微信相册选择器 (LocalMediaPickerUI)')
      }

      // 等待底部相册抽屉滑出稳定
      await this.sleep(650)
      const vPicker = (await this._dumpWeChatViews()).filter(v => /LocalMediaPickerUI|AlbumPreviewUI/i.test(v.activity))
      const grid = vPicker.find(v => v.id === 'app:id/lqa' || /RecyclerView/.test(v.cls))
      const sendBtn = vPicker.find(v => v.id === 'app:id/m3m')
        || vPicker.find(v => /Button$/.test(v.cls) && v.ay >= h * 0.8 && v.ax >= w * 0.5)
      if (!sendBtn) {
        await session.key('back').catch(() => {})
        throw new Error('微信相册选择器中未找到发送按钮 (app:id/m3m)')
      }

      const gridLeft = grid ? grid.ax : 0
      const gridTop = grid ? grid.ay : Math.round(h * 0.394)
      const gridWidth = grid ? grid.w : w
      // 4 列网格的第 1 格中心（圆圈选择框正中心）
      const tileX = Math.round(gridLeft + gridWidth / 8)
      const tileY = Math.round(gridTop + gridWidth / 8)

      await session.tap(tileX, tileY)
      await this.sleep(450)
      if (this.vdisplayManager?.activeLease && this.vdisplayManager.activeLease.ownerId !== 'wechat-channel') {
        throw new Error('微信发图期间后台虚拟屏已被高优先级任务抢占')
      }
      this.recentOutboundEcho.push({ chatName: targetName, text: '[图片]', at: this.now() })
      await session.tap(sendBtn.cx, sendBtn.cy)

      // 等待切回 ChattingUI 并让图片开始发出
      for (let i = 0; i < 6; i++) {
        await this.sleep(350)
        const f = await this._getFocusedWindow(session.displayId)
        if (f.includes('ChattingUI')) break
      }
      await this.sleep(600)

      this.currentChatName = targetName
      this.currentChatAt = this.now()
      this.sentCount++
      if (idleCloseMs > 0) this.vdisplayManager.touch?.('wechat-channel', idleCloseMs)
      this._recordEvent({ dir: 'out', chatType: 'image', chatName: targetName, text: `[图片/表情包] ${prepared.ext}` })
      this._scheduleReturnHome()

      return {
        ok: true,
        status: 'ok',
        retcode: 0,
        data: { message_id: `wxi-${this.now()}` },
        chatName: targetName,
        remoteFile: prepared.remoteFile,
      }
    })
  }

  async sendPrivateImage(userIdOrName, filePathOrBuf) {
    const name = this.resolveChatName(userIdOrName)
    if (!name) throw new Error(`未知的微信私聊目标：${userIdOrName}`)
    return await this.sendChatImage(name, filePathOrBuf)
  }

  async sendGroupImage(groupIdOrName, filePathOrBuf) {
    const name = this.resolveChatName(groupIdOrName)
    if (!name) throw new Error(`未知的微信群聊目标：${groupIdOrName}`)
    return await this.sendChatImage(name, filePathOrBuf)
  }
}
