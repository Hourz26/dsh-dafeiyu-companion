import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { basename, extname, join, resolve } from 'node:path'
import WebSocket, { WebSocketServer } from 'ws'
import { parseQqJsonCard, parseQqXmlCard, resolveAndFormatCards } from './qq-card-parser.mjs'
import { createOutbox } from './outbox.mjs'
import { extractOfficeOrPdfPreview, isOfficeDocumentName } from './media-docs-plus.mjs'

const TEXT_PREVIEW_EXTS = new Set([
  '.txt', '.md', '.markdown', '.json', '.jsonl', '.yaml', '.yml', '.toml', '.ini', '.cfg', '.conf',
  '.csv', '.tsv', '.log', '.xml', '.html', '.htm', '.css', '.js', '.mjs', '.cjs', '.ts', '.tsx',
  '.jsx', '.py', '.sh', '.bash', '.sql', '.java', '.go', '.rs', '.c', '.cpp', '.h', '.hpp', '.php',
  '.rb', '.swift', '.kt', '.vue', '.svelte',
])

export function sanitizeFileName(rawName, fallback = 'qq-file') {
  const base = basename(String(rawName || '').replace(/\\/g, '/')).trim()
  const cleaned = base
    .replace(/[\x00-\x1f\x7f<>:"/\\|?*]+/g, '_')
    .replace(/^\.+/, '')
    .trim()
  if (!cleaned) return fallback
  if (cleaned.length <= 120) return cleaned
  const ext = extname(cleaned).slice(0, 16)
  return `${cleaned.slice(0, 120 - ext.length)}${ext}`
}

export function formatFileSize(bytes = 0) {
  const n = Number(bytes || 0)
  if (!Number.isFinite(n) || n <= 0) return '未知大小'
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(2)} MB`
}

function tryExtractTextPreview(bytes, fileName = '', maxPreviewBytes = 64 * 1024, maxChars = 1800) {
  if (!bytes || !bytes.length || bytes.length > maxPreviewBytes) return ''
  const ext = extname(String(fileName || '')).toLowerCase()
  // 检查前 4KB 是否含空字节（二进制文件跳过）
  const sampleLen = Math.min(bytes.length, 4096)
  let nonPrintable = 0
  for (let i = 0; i < sampleLen; i++) {
    const b = bytes[i]
    if (b === 0) return ''
    if (b < 9 || (b > 13 && b < 32)) nonPrintable++
  }
  if (!TEXT_PREVIEW_EXTS.has(ext) && nonPrintable / sampleLen > 0.08) return ''
  const text = bytes.toString('utf8').replace(/\r\n/g, '\n').trim()
  if (!text) return ''
  return text.length > maxChars ? `${text.slice(0, maxChars)}\n...(已截断，完整内容请用 read 工具查看本地文件)` : text
}

export function detectImageMediaType(buf) {
  if (!buf || buf.length < 12) return ''
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png'
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg'
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return 'image/gif'
  if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
      buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50) return 'image/webp'
  return ''
}

export class OneBotClient extends EventEmitter {
  constructor({ getConfig, logger = console } = {}) {
    super()
    this.getConfig = getConfig
    this.logger = logger
    this.ws = null
    this.wss = null
    this.stopping = false
    this.reconnectTimer = null
    this.reconnectDelayMs = 2000
    this.pending = new Map()
    this.selfId = ''
    this.connectedAt = 0
    this.lastError = ''
    this.seenMsgIds = new Map() // message_id -> timestamp (防重复帧)
    this.outbox = createOutbox({
      maxAttempts: 2,
      baseMs: 350,
      deliver: async intent => {
        try {
          const res = await this.call(intent.action, intent.params, intent.timeoutMs || 20000)
          if (res?.status !== 'ok' && res?.retcode !== 0) {
            const retcode = Number(res?.retcode)
            // 非 0 业务错误大多不可重试（如禁言/风控/参数错）
            return {
              status: 'failed',
              raw: res,
              error: {
                message: res?.wording || res?.message || `${intent.errorPrefix || '发送失败'}(retcode=${res?.retcode})`,
                code: Number.isFinite(retcode) ? `RETCODE_${retcode}` : 'RETCODE_ERR',
                retryable: false,
              },
            }
          }
          return {
            status: 'delivered',
            message_id: String(res?.data?.message_id ?? ''),
            raw: res,
          }
        } catch (err) {
          if (err?.code === 'UNKNOWN_DELIVERY') {
            return {
              status: 'unconfirmed',
              error: { message: String(err?.message || err), code: 'UNKNOWN_DELIVERY', retryable: false },
            }
          }
          const msg = String(err?.message || err)
          const nonRetryable = msg.includes('尚未连接') || msg.includes('连接已关闭')
          return {
            status: 'failed',
            error: { message: msg, code: err?.code || 'SEND_ERR', retryable: !nonRetryable },
          }
        }
      },
    })
  }

  get connected() {
    return !!this.ws && this.ws.readyState === WebSocket.OPEN
  }

  status() {
    const cfg = this.getConfig()
    return {
      enabled: cfg.enabled === true,
      mode: cfg.mode || 'forward',
      connected: this.connected,
      self_id: this.selfId || cfg.self_id || '',
      connected_at: this.connectedAt,
      last_error: this.lastError,
      outbox: this.outbox.stats(),
      endpoint: cfg.mode === 'reverse' ? `ws://${cfg.reverse_host || '127.0.0.1'}:${cfg.reverse_port || 6199}` : (cfg.url || ''),
    }
  }

  start() {
    this.stopping = false
    const cfg = this.getConfig()
    if (!cfg.enabled) return
    if (cfg.mode === 'reverse') {
      this._startReverse(cfg)
    } else {
      this._connectForward()
    }
  }

  restart() {
    this.stop()
    this.start()
  }

  stop() {
    this.stopping = true
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    for (const [echo, entry] of this.pending.entries()) {
      clearTimeout(entry.timer)
      entry.reject(new Error('OneBot 连接已关闭'))
      this.pending.delete(echo)
    }
    if (this.ws) {
      const old = this.ws
      this.ws = null
      try { old.removeAllListeners() } catch {}
      try { old.terminate ? old.terminate() : old.close() } catch {}
    }
    if (this.wss) {
      const oldWss = this.wss
      this.wss = null
      try { oldWss.removeAllListeners() } catch {}
      try { oldWss.close() } catch {}
    }
  }

  _startReverse(cfg) {
    const host = cfg.reverse_host || '127.0.0.1'
    const port = Number(cfg.reverse_port || 6199)
    try {
      this.wss = new WebSocketServer({ host, port })
      this.wss.on('connection', (socket, req) => {
        const token = cfg.access_token || ''
        if (token) {
          const auth = req.headers.authorization || ''
          const url = new URL(req.url || '/', 'http://localhost')
          const qToken = url.searchParams.get('access_token') || ''
          if (auth !== `Bearer ${token}` && qToken !== token) {
            socket.close(1008, 'Unauthorized')
            return
          }
        }
        if (this.ws && this.ws !== socket) {
          try { this.ws.close() } catch {}
        }
        this._bindSocket(socket)
      })
      this.wss.on('error', err => {
        this.lastError = String(err?.message || err)
        this.logger.warn?.('[大肥鱼陪伴] OneBot 反向 WS 错误:', this.lastError)
      })
    } catch (err) {
      this.lastError = String(err?.message || err)
    }
  }

  _connectForward() {
    if (this.stopping) return
    const cfg = this.getConfig()
    if (!cfg.enabled || cfg.mode === 'reverse' || !cfg.url) return
    if (this.ws) {
      const old = this.ws
      this.ws = null
      try { old.removeAllListeners() } catch {}
      try { old.terminate ? old.terminate() : old.close() } catch {}
    }
    const headers = {}
    if (cfg.access_token) headers.Authorization = `Bearer ${cfg.access_token}`
    try {
      const socket = new WebSocket(cfg.url, { headers })
      this._bindSocket(socket)
    } catch (err) {
      this.lastError = String(err?.message || err)
      this._scheduleReconnect()
    }
  }

  _isDuplicateMsg(msgId) {
    const id = String(msgId || '').trim()
    if (!id) return false
    const now = Date.now()
    if (this.seenMsgIds.size > 300) {
      for (const [k, ts] of this.seenMsgIds.entries()) {
        if (now - ts > 15000) this.seenMsgIds.delete(k)
      }
    }
    const prev = this.seenMsgIds.get(id)
    if (prev && now - prev < 15000) return true
    this.seenMsgIds.set(id, now)
    return false
  }

  _bindSocket(socket) {
    this.ws = socket
    socket.on('open', () => {
      this.connectedAt = Date.now()
      this.reconnectDelayMs = 2000
      this.lastError = ''
      this.emit('connected')
      this.call('get_login_info').then(res => {
        if (res?.data?.user_id) this.selfId = String(res.data.user_id)
      }).catch(() => {})
    })
    socket.on('message', raw => this._handleFrame(raw))
    socket.on('close', () => {
      if (this.ws === socket) this.ws = null
      if (this.stopping) return
      this.emit('disconnected')
      let cfg = {}
      try { cfg = this.getConfig() } catch { return }
      if (cfg.enabled && cfg.mode !== 'reverse') {
        this._scheduleReconnect()
      }
    })
    socket.on('error', err => {
      this.lastError = String(err?.message || err)
    })
  }

  _scheduleReconnect() {
    if (this.stopping || this.reconnectTimer) return
    const delay = this.reconnectDelayMs
    this.reconnectDelayMs = Math.min(30000, Math.round(this.reconnectDelayMs * 1.6))
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      this._connectForward()
    }, delay)
  }

  _handleFrame(raw) {
    let data
    try { data = JSON.parse(String(raw)) } catch { return }
    if (!data || typeof data !== 'object') return

    if (data.echo && this.pending.has(data.echo)) {
      const entry = this.pending.get(data.echo)
      this.pending.delete(data.echo)
      clearTimeout(entry.timer)
      entry.resolve(data)
      return
    }

    if (data.self_id) this.selfId = String(data.self_id)
    let cfgSelfId = ''
    try { cfgSelfId = String(this.getConfig()?.self_id || '') } catch {}
    const effectiveSelfId = String(data.self_id || this.selfId || cfgSelfId || '')

    if (data.post_type === 'message' && data.message_type === 'private') {
      if (this._isDuplicateMsg(data.message_id)) return
      const { text, images, files, cards, forwardIds, forwardNodes, replyToId } = extractOneBotMessage(data, effectiveSelfId)
      this.emit('private_message', {
        user_id: String(data.user_id),
        self_id: effectiveSelfId,
        message_id: String(data.message_id ?? ''),
        nickname: String(data.sender?.nickname || data.sender?.card || ''),
        text,
        images,
        files,
        cards,
        forward_ids: forwardIds,
        forward_nodes: forwardNodes,
        reply_to_id: replyToId,
        raw: data,
        received_at: Date.now(),
      })
      return
    }

    if (data.post_type === 'message' && data.message_type === 'group') {
      if (this._isDuplicateMsg(data.message_id)) return
      const { text, images, files, cards, forwardIds, forwardNodes, mentionedSelf, mentionedIds, replyToId } = extractOneBotMessage(data, effectiveSelfId)
      if (effectiveSelfId && String(data.user_id) === effectiveSelfId) return
      this.emit('group_message', {
        group_id: String(data.group_id),
        user_id: String(data.user_id),
        self_id: effectiveSelfId,
        message_id: String(data.message_id ?? ''),
        nickname: String(data.sender?.card || data.sender?.nickname || data.user_id),
        text,
        images,
        files,
        cards,
        forward_ids: forwardIds,
        forward_nodes: forwardNodes,
        mentioned_self: mentionedSelf,
        mentioned_ids: mentionedIds,
        reply_to_id: replyToId,
        raw: data,
        received_at: Date.now(),
      })
      return
    }

    if (data.post_type === 'notice' && data.notice_type === 'group_upload') {
      if (effectiveSelfId && String(data.user_id) === effectiveSelfId) return
      const f = data.file || {}
      this.emit('group_upload', {
        group_id: String(data.group_id ?? ''),
        user_id: String(data.user_id ?? ''),
        self_id: effectiveSelfId,
        file: {
          id: String(f.id ?? f.file_id ?? ''),
          file_id: String(f.id ?? f.file_id ?? ''),
          name: String(f.name ?? f.file ?? ''),
          size: Number(f.size ?? f.file_size ?? 0) || 0,
          busid: f.busid,
          url: String(f.url ?? ''),
          file_hash: String(f.file_hash ?? ''),
        },
        time: Number(data.time || Math.floor(Date.now() / 1000)),
        raw: data,
        received_at: Date.now(),
      })
      return
    }

    if (data.post_type === 'notice' && data.notice_type === 'friend_recall') {
      this.emit('friend_recall', {
        user_id: String(data.user_id),
        message_id: String(data.message_id ?? ''),
        time: Number(data.time || Math.floor(Date.now() / 1000)),
      })
      return
    }

    if (data.post_type === 'notice' && data.notice_type === 'group_recall') {
      this.emit('group_recall', {
        group_id: String(data.group_id ?? ''),
        user_id: String(data.user_id ?? ''),
        operator_id: String(data.operator_id ?? ''),
        message_id: String(data.message_id ?? ''),
        time: Number(data.time || Math.floor(Date.now() / 1000)),
      })
      return
    }

    if (data.post_type === 'notice' && data.notice_type === 'notify' && data.sub_type === 'poke') {
      const targetId = String(data.target_id ?? '')
      const selfId = effectiveSelfId
      if (data.group_id) {
        this.emit('group_poke', {
          group_id: String(data.group_id),
          user_id: String(data.user_id),
          target_id: targetId,
          self_id: selfId,
        })
      } else {
        this.emit('poke', {
          user_id: String(data.user_id),
          target_id: targetId,
          self_id: selfId,
        })
      }
    }
  }

  call(action, params = {}, timeoutMs = 20000) {
    if (!this.connected) return Promise.reject(new Error('OneBot 尚未连接'))
    const echo = randomUUID()
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(echo)
        const err = new Error(`OneBot 请求 ${action} 超时（结果未知）`)
        err.code = 'UNKNOWN_DELIVERY'
        reject(err)
      }, timeoutMs)
      this.pending.set(echo, { resolve, reject, timer })
      try {
        this.ws.send(JSON.stringify({ action, params, echo }))
      } catch (err) {
        this.pending.delete(echo)
        clearTimeout(timer)
        reject(err)
      }
    })
  }

  async _sendViaOutbox(action, params, { intentId = '', timeoutMs = 20000, errorPrefix = '发送失败' } = {}) {
    const receipt = await this.outbox.send({
      id: intentId || undefined,
      action,
      params,
      timeoutMs,
      errorPrefix,
    })
    if (receipt.status === 'delivered') {
      return { message_id: receipt.message_id || '', raw: receipt.raw }
    }
    const err = new Error(receipt?.error?.message || `${errorPrefix}`)
    if (receipt.status === 'unconfirmed') err.code = 'UNKNOWN_DELIVERY'
    throw err
  }

  async sendPrivateText(userId, text, { intentId = '' } = {}) {
    return this._sendViaOutbox('send_private_msg', {
      user_id: Number(userId) || userId,
      message: [{ type: 'text', data: { text: String(text) } }],
    }, { intentId, errorPrefix: '发送失败' })
  }

  async _encodeImageFile(fileInput) {
    if (Buffer.isBuffer(fileInput)) return `base64://${fileInput.toString('base64')}`
    if (fileInput instanceof Uint8Array) return `base64://${Buffer.from(fileInput).toString('base64')}`
    const s = String(fileInput || '').trim()
    if (!s) throw new Error('缺少图片数据或文件路径')
    if (/^(?:base64|file|http|https):\/\//i.test(s)) return s
    const bytes = await readFile(s)
    return `base64://${bytes.toString('base64')}`
  }

  async sendPrivateImage(userId, filePath, { asSticker = false, intentId = '' } = {}) {
    const file = await this._encodeImageFile(filePath)
    const data = asSticker ? { file, sub_type: 1, summary: '[动画表情]' } : { file }
    return this._sendViaOutbox('send_private_msg', {
      user_id: Number(userId) || userId,
      message: [{ type: 'image', data }],
    }, { intentId, errorPrefix: '发图失败' })
  }

  async sendGroupText(groupId, text, { replyToId = '', intentId = '' } = {}) {
    const message = []
    if (replyToId) message.push({ type: 'reply', data: { id: String(replyToId) } })
    message.push({ type: 'text', data: { text: String(text) } })
    return this._sendViaOutbox('send_group_msg', {
      group_id: Number(groupId) || groupId,
      message,
    }, { intentId, errorPrefix: '群发送失败' })
  }

  async sendGroupImage(groupId, filePath, { asSticker = false, intentId = '' } = {}) {
    const file = await this._encodeImageFile(filePath)
    const data = asSticker ? { file, sub_type: 1, summary: '[动画表情]' } : { file }
    return this._sendViaOutbox('send_group_msg', {
      group_id: Number(groupId) || groupId,
      message: [{ type: 'image', data }],
    }, { intentId, errorPrefix: '群发图失败' })
  }

  async _encodeRecordFile(input) {
    if (Buffer.isBuffer(input)) return `base64://${input.toString('base64')}`
    if (input instanceof Uint8Array) return `base64://${Buffer.from(input).toString('base64')}`
    const s = String(input || '').trim()
    if (!s) throw new Error('缺少语音音频数据')
    if (/^(?:base64|file|http|https):\/\//i.test(s)) return s
    const bytes = await readFile(s)
    return `base64://${bytes.toString('base64')}`
  }

  /** 发送私聊语音消息（SnowLuma 内置 ffmpegAddon 自动转 NTQQ SILK） */
  async sendPrivateRecord(userId, audioInput) {
    const file = await this._encodeRecordFile(audioInput)
    const res = await this.call('send_private_msg', {
      user_id: Number(userId) || userId,
      message: [{ type: 'record', data: { file } }],
    }, 30000)
    if (res?.status !== 'ok' && res?.retcode !== 0) {
      throw new Error(res?.wording || res?.message || `发送私聊语音失败(retcode=${res?.retcode})`)
    }
    return { message_id: String(res?.data?.message_id ?? ''), raw: res }
  }

  /** 发送群聊语音消息（SnowLuma 内置 ffmpegAddon 自动转 NTQQ SILK） */
  async sendGroupRecord(groupId, audioInput) {
    const file = await this._encodeRecordFile(audioInput)
    const res = await this.call('send_group_msg', {
      group_id: Number(groupId) || groupId,
      message: [{ type: 'record', data: { file } }],
    }, 30000)
    if (res?.status !== 'ok' && res?.retcode !== 0) {
      throw new Error(res?.wording || res?.message || `发送群聊语音失败(retcode=${res?.retcode})`)
    }
    return { message_id: String(res?.data?.message_id ?? ''), raw: res }
  }

  /** 直接发送 QQ 账号收藏表情（SnowLuma send_custom_face，保留 QQ 原生表情样式） */
  async sendCustomFace({ targetType = 'private', targetId, emojiId, replyToId = '' }) {
    if (!targetId || !emojiId) throw new Error('sendCustomFace 需要 targetId 和 emojiId')
    const params = {
      emoji_id: String(emojiId),
      ...(targetType === 'group' ? { group_id: Number(targetId) || targetId } : { user_id: Number(targetId) || targetId }),
      ...(replyToId ? { reply_to: Number(replyToId) || replyToId } : {}),
    }
    const res = await this.call('send_custom_face', params, 15000)
    if (res?.status !== 'ok' && res?.retcode !== 0) {
      throw new Error(res?.wording || res?.message || '发送 QQ 收藏表情失败')
    }
    return { ok: true, message_id: String(res?.data?.message_id ?? ''), raw: res }
  }

  async sendFriendPoke(userId) {
    try {
      await this.call('friend_poke', { user_id: Number(userId) || userId }, 8000)
    } catch {
      await this.call('send_poke', { user_id: Number(userId) || userId }, 8000).catch(() => {})
    }
  }

  async sendGroupPoke(groupId, userId) {
    try {
      await this.call('group_poke', { group_id: Number(groupId) || groupId, user_id: Number(userId) || userId }, 8000)
    } catch {
      await this.call('send_poke', { group_id: Number(groupId) || groupId, user_id: Number(userId) || userId }, 8000).catch(() => {})
    }
  }

  async setMsgEmojiLike(messageId, emojiId, set = true) {
    if (!messageId) return
    await this.call('set_msg_emoji_like', {
      message_id: Number(messageId) || messageId,
      emoji_id: String(emojiId),
      set,
    }, 6000).catch(() => {})
  }

  /** 设置私聊输入状态（QQ Oidb0xcd4：eventType=1 为「对方正在输入...」，0 为「对方正在说话...」，发送消息后 QQ 会自动清除） */
  async setInputStatus(userId, eventType = 1) {
    if (!userId) return
    await this.call('set_input_status', {
      user_id: Number(userId) || userId,
      event_type: Number(eventType ?? 1),
    }, 5000).catch(() => {})
  }

  /**
   * 持续维持私聊输入/说话状态心跳（QQ 客户端约 4~5 秒自动超时清除，语音合成耗时较长时每 3.5 秒续一次）
   * 返回 stop()，务必在真正发送语音/消息之前调用 stop() 以免发完后又触发一次残余提示。
   */
  startInputStatusHeartbeat(userId, eventType = 0, intervalMs = 3500) {
    if (!userId) return () => {}
    let stopped = false
    const pulse = () => {
      if (stopped) return
      this.setInputStatus(userId, eventType).catch(() => {})
    }
    pulse()
    const timer = setInterval(pulse, Math.max(1500, Number(intervalMs) || 3500))
    timer.unref?.()
    return () => {
      if (stopped) return
      stopped = true
      clearInterval(timer)
    }
  }

  /** 修改 QQ 个性签名（SnowLuma set_self_longnick + 兜底 set_qq_profile） */
  async setSelfLongNick(text) {
    const clean = String(text ?? '').trim().slice(0, 80)
    try {
      const res = await this.call('set_self_longnick', { long_nick: clean, longNick: clean }, 10000)
      if (res?.status === 'ok' || res?.retcode === 0) return { ok: true, text: clean, raw: res }
    } catch {}
    const res = await this.call('set_qq_profile', { personal_note: clean }, 10000)
    if (res?.status !== 'ok' && res?.retcode !== 0) {
      throw new Error(res?.wording || res?.message || '设置 QQ 签名失败')
    }
    return { ok: true, text: clean, raw: res }
  }

  /** 设置标准 QQ 在线状态（10=在线, 30=离开, 40=隐身, 50=忙碌, 60=Q我吧, 70=请勿打扰） */
  async setOnlineStatus({ status = 10, ext_status = 0, battery_status = 100 } = {}) {
    const res = await this.call('set_online_status', {
      status: Number(status) || 10,
      ext_status: Number(ext_status) || 0,
      battery_status: Number(battery_status) || 100,
    }, 10000)
    if (res?.status !== 'ok' && res?.retcode !== 0) {
      throw new Error(res?.wording || res?.message || '设置 QQ 在线状态失败')
    }
    return { ok: true, status, ext_status, raw: res }
  }

  /** 设置 QQ 自定义在线状态（表情 ID + 自定义文案，如 14 微笑 + "午休中"） */
  async setDiyOnlineStatus({ face_id = 14, wording = '', face_type = 1 } = {}) {
    const res = await this.call('set_diy_online_status', {
      face_id: Number(face_id) || 14,
      face_type: Number(face_type) || 1,
      wording: String(wording || '').trim().slice(0, 20),
    }, 10000)
    if (res?.status !== 'ok' && res?.retcode !== 0) {
      throw new Error(res?.wording || res?.message || '设置自定义在线状态失败')
    }
    return { ok: true, face_id, wording, raw: res }
  }

  /** 拉取 QQ 收藏表情列表（详情含 emoji_id / url / md5 / desc） */
  async fetchCustomFaceDetail(count = 48) {
    const res = await this.call('fetch_custom_face_detail', { count: Math.max(1, Math.min(200, Number(count) || 48)) }, 15000)
    if (res?.status !== 'ok' && res?.retcode !== 0) {
      throw new Error(res?.wording || res?.message || '拉取 QQ 收藏表情失败')
    }
    return Array.isArray(res?.data) ? res.data : []
  }

  /** 添加图片到 QQ 收藏表情（支持本地文件路径或 URL） */
  async addCustomFace(filePathOrUrl) {
    let file = String(filePathOrUrl || '').trim()
    if (!file) throw new Error('缺少图片路径')
    if (!/^(?:https?:|file:|base64:)/i.test(file) && existsSync(file)) {
      file = `file://${file}`
    }
    const res = await this.call('add_custom_face', { file }, 15000)
    if (res?.status !== 'ok' && res?.retcode !== 0) {
      throw new Error(res?.wording || res?.message || '添加到 QQ 收藏表情失败')
    }
    return { ok: true, emoji_id: res?.data?.emoji_id || '', raw: res }
  }

  async deleteCustomFace(emojiId) {
    const res = await this.call('delete_custom_face', { emoji_id: String(emojiId) }, 10000)
    if (res?.status !== 'ok' && res?.retcode !== 0) {
      throw new Error(res?.wording || res?.message || '删除 QQ 收藏表情失败')
    }
    return { ok: true }
  }

  /** 读取 QQ 空间动态（支持查看自己、指定好友或好友空间主页） */
  async getQzoneFeeds({ target_uin = '', count = 10, cursor = '' } = {}) {
    const params = {}
    if (target_uin) params.target_uin = Number(target_uin) || String(target_uin)
    if (cursor) params.cursor = String(cursor)
    try {
      const res = await this.call('get_qzone_home_feeds', params, 15000)
      if (res?.status === 'ok' || res?.retcode === 0) {
        const feeds = Array.isArray(res?.data?.feeds) ? res.data.feeds : []
        return { ok: true, source: 'home_feeds', feeds: feeds.slice(0, count), has_more: !!res?.data?.has_more, next_cursor: res?.data?.next_cursor || null }
      }
    } catch {}
    const res = await this.call('get_qzone_msg_list', {
      ...(target_uin ? { target_uin: Number(target_uin) || String(target_uin) } : {}),
      num: Math.max(1, Math.min(20, Number(count) || 10)),
    }, 15000)
    if (res?.status !== 'ok' && res?.retcode !== 0) {
      throw new Error(res?.wording || res?.message || '读取 QQ 空间动态失败')
    }
    const list = Array.isArray(res?.data) ? res.data : (res?.data?.msglist || res?.data?.feeds || [])
    return { ok: true, source: 'msg_list', feeds: list.slice(0, count), has_more: false, next_cursor: null }
  }

  /** 发表 QQ 空间说说（ugc_right: 1=所有人, 4=好友可见, 64=仅自己可见） */
  async sendQzoneMsg({ content, images = [], ugc_right = 4 } = {}) {
    const text = String(content || '').trim()
    if (!text) throw new Error('说说正文不能为空')
    const validRight = [1, 4, 64].includes(Number(ugc_right)) ? Number(ugc_right) : 4
    const params = { content: text, ugc_right: validRight }
    if (Array.isArray(images) && images.length) {
      params.images = images.map(img => (!/^(?:https?:|file:|base64:)/i.test(img) && existsSync(img)) ? `file://${img}` : img)
    }
    const res = await this.call('send_qzone_msg', params, 25000)
    if (res?.status !== 'ok' && res?.retcode !== 0) {
      throw new Error(res?.wording || res?.message || '发表 QQ 空间说说失败')
    }
    return { ok: true, tid: res?.data?.tid || '', time: res?.data?.time || 0, raw: res }
  }

  async likeQzone({ tid, target_uin = '', abstime = 0 } = {}) {
    const params = { tid: String(tid) }
    if (target_uin) params.target_uin = Number(target_uin) || String(target_uin)
    if (abstime) params.abstime = Number(abstime)
    const res = await this.call('like_qzone', params, 10000)
    if (res?.status !== 'ok' && res?.retcode !== 0) {
      throw new Error(res?.wording || res?.message || '点赞说说失败')
    }
    return { ok: true }
  }

  async commentQzone({ tid, target_uin = '', content } = {}) {
    const params = { tid: String(tid), content: String(content || '').trim() }
    if (!params.content) throw new Error('评论内容不能为空')
    if (target_uin) params.target_uin = Number(target_uin) || String(target_uin)
    const res = await this.call('comment_qzone', params, 12000)
    if (res?.status !== 'ok' && res?.retcode !== 0) {
      throw new Error(res?.wording || res?.message || '评论说说失败')
    }
    return { ok: true, raw: res }
  }

  async deleteQzoneMsg(tid) {
    const res = await this.call('delete_qzone_msg', { tid: String(tid) }, 10000)
    if (res?.status !== 'ok' && res?.retcode !== 0) {
      throw new Error(res?.wording || res?.message || '删除说说失败')
    }
    return { ok: true }
  }

  /** 发送私聊文件（OneBot 11 upload_private_file） */
  async uploadPrivateFile(userId, filePath, { name = '' } = {}) {
    const absPath = resolve(String(filePath || ''))
    if (!absPath || !existsSync(absPath)) throw new Error(`待发送文件不存在: ${filePath}`)
    const fileName = sanitizeFileName(name || basename(absPath), basename(absPath) || 'file')
    const res = await this.call('upload_private_file', {
      user_id: Number(userId) || userId,
      file: `file://${absPath}`,
      name: fileName,
      upload_file: true,
    }, 60000)
    if (res?.status !== 'ok' && res?.retcode !== 0) {
      throw new Error(res?.wording || res?.message || `发送私聊文件失败(retcode=${res?.retcode})`)
    }
    return { ok: true, file_id: String(res?.data?.file_id ?? ''), name: fileName, raw: res }
  }

  /** 发送群文件（OneBot 11 upload_group_file） */
  async uploadGroupFile(groupId, filePath, { name = '', folder = '' } = {}) {
    const absPath = resolve(String(filePath || ''))
    if (!absPath || !existsSync(absPath)) throw new Error(`待发送文件不存在: ${filePath}`)
    const fileName = sanitizeFileName(name || basename(absPath), basename(absPath) || 'file')
    const params = {
      group_id: Number(groupId) || groupId,
      file: `file://${absPath}`,
      name: fileName,
      upload_file: true,
    }
    if (folder) params.folder = String(folder)
    const res = await this.call('upload_group_file', params, 60000)
    if (res?.status !== 'ok' && res?.retcode !== 0) {
      throw new Error(res?.wording || res?.message || `发送群文件失败(retcode=${res?.retcode})`)
    }
    return { ok: true, file_id: String(res?.data?.file_id ?? ''), name: fileName, raw: res }
  }

  async getPrivateFileUrl({ userId = '', fileId = '', fileHash = '' } = {}) {
    if (!fileId) return ''
    const params = { file_id: String(fileId) }
    if (userId) params.user_id = Number(userId) || userId
    if (fileHash) params.file_hash = String(fileHash)
    const res = await this.call('get_private_file_url', params, 15000)
    if (res?.status !== 'ok' && res?.retcode !== 0) return ''
    return String(res?.data?.url || '')
  }

  async getGroupFileUrl({ groupId = '', fileId = '', busid } = {}) {
    if (!groupId || !fileId) return ''
    const params = {
      group_id: Number(groupId) || groupId,
      file_id: String(fileId),
    }
    if (busid !== undefined && busid !== null && busid !== '') params.busid = Number(busid) || busid
    const res = await this.call('get_group_file_url', params, 15000)
    if (res?.status !== 'ok' && res?.retcode !== 0) return ''
    return String(res?.data?.url || '')
  }

  async getFile(fileId) {
    if (!fileId) return null
    const res = await this.call('get_file', { file_id: String(fileId), file: String(fileId) }, 12000)
    if (res?.status !== 'ok' && res?.retcode !== 0) return null
    return res?.data || null
  }

  /** 将收到的 QQ 文件下载到本地 inboxDir，并返回路径与小文本预览 */
  async downloadQqFile(fileInfo, { targetType = 'private', targetId = '', inboxDir = '', maxBytes = 25 * 1024 * 1024, parseOfficeDoc = true } = {}) {
    const name = sanitizeFileName(fileInfo?.name || fileInfo?.file || 'qq-file')
    const declaredSize = Number(fileInfo?.size || fileInfo?.file_size || 0) || 0
    if (declaredSize > maxBytes) {
      return {
        ok: false,
        name,
        size: declaredSize,
        reason: `文件体积(${formatFileSize(declaredSize)})超过下载上限(${formatFileSize(maxBytes)})`,
      }
    }

    let url = String(fileInfo?.url || '').trim()
    const fileId = String(fileInfo?.file_id || fileInfo?.id || '').trim()
    if (!/^https?:\/\//i.test(url) && fileId && this.connected) {
      if (targetType === 'group') {
        url = await this.getGroupFileUrl({ groupId: targetId, fileId, busid: fileInfo?.busid }).catch(() => '')
      } else {
        url = await this.getPrivateFileUrl({ userId: targetId, fileId, fileHash: fileInfo?.file_hash || '' }).catch(() => '')
      }
      if (!url) {
        const fallback = await this.getFile(fileId).catch(() => null)
        if (fallback?.file && existsSync(fallback.file)) {
          const st = await stat(fallback.file).catch(() => null)
          if (st && st.size <= maxBytes) {
            const bytes = await readFile(fallback.file)
            return await this._saveInboxFile({ bytes, name, inboxDir, parseOfficeDoc })
          }
        }
        url = String(fallback?.url || '')
      }
    }

    if (!/^https?:\/\//i.test(url)) {
      return { ok: false, name, size: declaredSize, reason: '未获取到有效的文件下载链接' }
    }

    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(30000),
      })
      if (!res.ok) return { ok: false, name, size: declaredSize, reason: `下载失败 HTTP ${res.status}` }
      const contentLength = Number(res.headers.get('content-length') || 0)
      if (contentLength > maxBytes) {
        return { ok: false, name, size: contentLength, reason: `文件体积(${formatFileSize(contentLength)})超过下载上限` }
      }
      const arr = await res.arrayBuffer()
      if (arr.byteLength > maxBytes) {
        return { ok: false, name, size: arr.byteLength, reason: `文件体积(${formatFileSize(arr.byteLength)})超过下载上限` }
      }
      const bytes = Buffer.from(arr)
      return await this._saveInboxFile({ bytes, name, inboxDir, parseOfficeDoc })
    } catch (err) {
      return { ok: false, name, size: declaredSize, reason: String(err?.message || err) }
    }
  }

  async _saveInboxFile({ bytes, name, inboxDir, parseOfficeDoc = true }) {
    const safeName = sanitizeFileName(name)
    const day = new Date().toISOString().slice(0, 10)
    const dir = inboxDir ? join(inboxDir, day) : join('/tmp', 'dafeiyu-qq-inbox', day)
    await mkdir(dir, { recursive: true })
    const savedName = `${Date.now()}-${safeName}`
    const localPath = join(dir, savedName)
    await writeFile(localPath, bytes)
    let preview = tryExtractTextPreview(bytes, safeName)
    if (!preview && parseOfficeDoc !== false && isOfficeDocumentName(safeName)) {
      preview = await extractOfficeOrPdfPreview(bytes, safeName, { maxChars: 2000 }).catch(() => '')
    }
    return {
      ok: true,
      name: safeName,
      size: bytes.length,
      localPath,
      preview,
    }
  }

  /** 解析 QQ 小程序/JSON/XML 卡片中的短链并格式化为可读文本 */
  async resolveCards(cards = []) {
    return await resolveAndFormatCards(cards)
  }

  /** 将 OneBot 图片段解析为真实图片字节和准确 mediaType */
  async resolveImage(img) {
    const MAX_BYTES = 12 * 1024 * 1024
    const tryLocal = async (p) => {
      if (!p || typeof p !== 'string') return null
      const clean = p.startsWith('file://') ? decodeURIComponent(p.slice(7)) : p
      if (!clean.startsWith('/') || !existsSync(clean)) return null
      const bytes = await readFile(clean)
      if (!bytes.length || bytes.length > MAX_BYTES) return null
      const mediaType = detectImageMediaType(bytes)
      return mediaType ? { bytes, mediaType, name: clean.split('/').pop() || 'qq-image' } : null
    }
    const tryUrl = async (url) => {
      if (!url || !/^https?:\/\//i.test(url)) return null
      const res = await fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(12000),
      })
      if (!res.ok) return null
      const arr = await res.arrayBuffer()
      if (!arr.byteLength || arr.byteLength > MAX_BYTES) return null
      const bytes = Buffer.from(arr)
      const mediaType = detectImageMediaType(bytes) || (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
      if (!['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(mediaType)) return null
      return { bytes, mediaType, name: img?.file ? String(img.file).split('/').pop().slice(0, 80) : 'qq-image' }
    }

    // 1. 同时检查本地缓存与远端原图（img.url / get_image），始终优先保留真 GIF 或体积更大的高清原图，避免 SnowLuma 本地缩略图覆盖原图
    const pickBetter = (a, b) => {
      if (!a) return b
      if (!b) return a
      if (b.mediaType === 'image/gif' && a.mediaType !== 'image/gif') return b
      if (a.mediaType === 'image/gif' && b.mediaType !== 'image/gif') return a
      return b.bytes.length > a.bytes.length ? b : a
    }

    let best = null
    for (const candidate of [img?.path, img?.file]) {
      const local = await tryLocal(candidate).catch(() => null)
      if (local) {
        best = pickBetter(best, local)
        break
      }
    }
    if (img?.url) {
      const fromUrl = await tryUrl(img?.url).catch(() => null)
      if (fromUrl) {
        const next = pickBetter(best, fromUrl)
        if (next === fromUrl && best && (fromUrl.mediaType === 'image/gif' && best.mediaType !== 'image/gif' || fromUrl.bytes.length > best.bytes.length * 1.1)) {
          console.log(`[大肥鱼陪伴] 图片自动升级为原图: ${best.mediaType}(${best.bytes.length}B) -> ${fromUrl.mediaType}(${fromUrl.bytes.length}B)`)
        }
        best = next
      }
    }
    // 若仍未拿到或本地/URL 仅拿到小图且无 URL，再回查 get_image 尝试获取远端原图
    if ((!best || (!img?.url && best.mediaType !== 'image/gif')) && img?.file && this.connected) {
      try {
        const res = await this.call('get_image', { file: img.file }, 10000)
        const d = res?.data || {}
        const local = await tryLocal(d.file || d.path).catch(() => null)
        const remote = await tryUrl(d.url).catch(() => null)
        const chosen = pickBetter(local, remote)
        if (chosen) {
          const next = pickBetter(best, chosen)
          if (next === chosen && best && (chosen.mediaType === 'image/gif' && best.mediaType !== 'image/gif' || chosen.bytes.length > best.bytes.length * 1.1)) {
            console.log(`[大肥鱼陪伴] get_image 升级为原图: ${best.mediaType}(${best.bytes.length}B) -> ${chosen.mediaType}(${chosen.bytes.length}B)`)
          }
          best = next
        }
      } catch {}
    }
    return best
  }

  /** 解析被引用的历史 QQ 消息（通过 OneBot get_msg 拉取原消息文本、发送者、图片与合并转发） */
  async resolveReplyMessage(replyToId, { selfId = '', maxImages = 4 } = {}) {
    const rid = String(replyToId ?? '').trim()
    if (!rid || !this.connected) return null
    let res = null
    const numericId = /^-?\d+$/.test(rid) ? Number(rid) : null
    try {
      res = await this.call('get_msg', { message_id: numericId !== null ? numericId : rid }, 8000)
    } catch {}
    if (!res?.data && numericId !== null) {
      try {
        res = await this.call('get_msg', { message_id: rid }, 8000)
      } catch {}
    }
    const d = res?.data
    if (!d || typeof d !== 'object') return null

    const effectiveSelf = String(selfId || this.selfId || d.self_id || '').trim()
    const senderId = String(d.sender?.user_id ?? d.user_id ?? '').trim()
    const senderName = String(d.sender?.card || d.sender?.nickname || senderId || '某人').trim()
    const isSelf = Boolean(effectiveSelf && senderId && senderId === effectiveSelf)
    const parsed = extractOneBotMessage(d, effectiveSelf)

    const parts = []
    if (parsed.text) parts.push(parsed.text)
    if (parsed.cards?.length) {
      const cardText = await resolveAndFormatCards(parsed.cards).catch(() => '')
      if (cardText) parts.push(cardText)
    }
    if (parsed.files?.length) {
      parts.push(parsed.files.map(f => `[文件:${f.name || '未命名'}(${formatFileSize(f.size)})]`).join(' '))
    }
    if (parsed.mediaTags?.length) {
      parts.push(parsed.mediaTags.join(' '))
    }

    const images = []
    const seenImg = new Set()
    const pushImg = (img) => {
      if (!img || images.length >= maxImages) return
      const key = String(img.url || img.file || img.path || '').trim()
      if (!key || seenImg.has(key)) return
      seenImg.add(key)
      images.push({ ...img, from_reply: true })
    }
    for (const img of parsed.images || []) pushImg(img)
    if (parsed.images?.length) parts.push(`[图片×${parsed.images.length}]`)

    let forwardText = ''
    if (parsed.forwardIds?.length || parsed.forwardNodes?.length) {
      const fw = await this.resolveForwardMessagesDetailed(parsed.forwardIds || [], {
        maxDepth: 2,
        maxNodes: 10,
        maxImages: Math.max(0, maxImages - images.length),
        fallbackMessageId: rid,
        inlineNodes: parsed.forwardNodes || [],
      }).catch(() => ({ text: '', images: [] }))
      if (fw?.text) forwardText = fw.text
      for (const img of fw?.images || []) pushImg(img)
    }

    const who = isSelf ? '你(大肥鱼)' : senderName
    const body = parts.join(' ').trim().slice(0, 320)
    const head = body
      ? `[引用 ${who} 的消息：${body}]`
      : (forwardText ? `[引用 ${who} 的合并转发消息]` : `[引用 ${who} 的一条消息]`)
    const text = forwardText ? `${head}\n${forwardText}` : head

    return {
      ok: true,
      message_id: rid,
      sender_id: senderId,
      sender_name: senderName,
      is_self: isSelf,
      text,
      images,
    }
  }

  /** 递归解析 QQ 合并转发聊天记录（同时返回文本摘要与内嵌图片列表，限深 3 层、最多 24 条节点） */
  async resolveForwardMessagesDetailed(forwardIds = [], { maxDepth = 3, maxNodes = 24, maxImages = 6, fallbackMessageId = '', inlineNodes = [] } = {}) {
    const ids = Array.isArray(forwardIds) ? forwardIds.map(x => String(x || '').trim()).filter(Boolean) : []
    const preloaded = Array.isArray(inlineNodes) ? inlineNodes.filter(Boolean) : []
    if (!ids.length && !preloaded.length) return { text: '', images: [], nodeCount: 0 }

    const lines = []
    const images = []
    const seenImg = new Set()
    const seenFids = new Set()

    const pushImg = (img, sender) => {
      if (!img || images.length >= maxImages) return
      const key = String(img.url || img.file || img.path || '').trim()
      if (!key || seenImg.has(key)) return
      seenImg.add(key)
      images.push({ ...img, from_forward: true, sender: String(sender || '') })
    }

    const processNodes = async (nodes, depth) => {
      if (!Array.isArray(nodes) || !nodes.length || depth > maxDepth || lines.length >= maxNodes) return
      const indent = '  '.repeat(depth)
      for (const node of nodes) {
        if (lines.length >= maxNodes) break
        const d = (node && typeof node === 'object' && node.data && typeof node.data === 'object' && !Array.isArray(node.data))
          ? node.data
          : (node || {})
        const sender = d.sender?.card || d.sender?.nickname || d.nickname || d.name || d.user_id || node?.sender?.card || node?.sender?.nickname || '某人'
        const content = d.content ?? d.message ?? node?.message ?? d.raw_message ?? node?.raw_message ?? ''
        const parsed = extractOneBotMessage(
          Array.isArray(content) ? { message: content } : { raw_message: String(content || '') },
          this.selfId
        )
        const parts = []
        if (parsed.text) parts.push(parsed.text)
        if (parsed.cards?.length) {
          const cardText = await resolveAndFormatCards(parsed.cards).catch(() => '')
          if (cardText) parts.push(cardText)
        }
        if (parsed.files?.length) {
          parts.push(parsed.files.map(f => `[文件:${f.name || '未命名'}(${formatFileSize(f.size)})]`).join(' '))
        }
        if (parsed.mediaTags?.length) {
          parts.push(parsed.mediaTags.join(' '))
        }
        if (parsed.images.length) {
          for (const img of parsed.images) pushImg(img, sender)
          parts.push(`[图片×${parsed.images.length}]`)
        }
        if (parts.length) {
          lines.push(`${indent}${sender}：${parts.join(' ').slice(0, 240)}`)
        } else if (parsed.forwardIds.length || parsed.forwardNodes.length) {
          lines.push(`${indent}${sender}：[嵌套合并转发]`)
        }
        if (parsed.forwardNodes.length) {
          await processNodes(parsed.forwardNodes, depth + 1)
        }
        for (const subId of parsed.forwardIds) {
          await walk(subId, depth + 1)
        }
      }
    }

    const fetchNodes = async (fid, depth) => {
      if (!this.connected) return []
      const attempts = [
        { id: String(fid), message_id: String(fid) },
        { id: String(fid) },
      ]
      if (depth === 0 && fallbackMessageId && String(fallbackMessageId) !== String(fid)) {
        attempts.push({ message_id: String(fallbackMessageId) })
      }
      for (const params of attempts) {
        try {
          const res = await this.call('get_forward_msg', params, 10000)
          const nodes = res?.data?.messages || res?.data?.message || (Array.isArray(res?.data) ? res.data : [])
          if (Array.isArray(nodes) && nodes.length) return nodes
        } catch {}
      }
      return []
    }

    const walk = async (fid, depth) => {
      if (!fid || depth > maxDepth || lines.length >= maxNodes || seenFids.has(fid)) return
      seenFids.add(fid)
      const nodes = await fetchNodes(fid, depth)
      if (!nodes.length) return
      await processNodes(nodes, depth)
    }

    if (preloaded.length) {
      await processNodes(preloaded, 0)
    }
    for (const fid of ids.slice(0, 3)) {
      await walk(fid, 0)
    }

    return {
      text: lines.length ? `【合并转发聊天记录】\n${lines.join('\n')}` : '',
      images,
      nodeCount: lines.length,
    }
  }

  /** 递归解析 QQ 合并转发聊天记录（纯文本兼容封装） */
  async resolveForwardMessages(forwardIds = [], { maxDepth = 3, maxNodes = 24, fallbackMessageId = '', inlineNodes = [] } = {}) {
    const res = await this.resolveForwardMessagesDetailed(forwardIds, { maxDepth, maxNodes, fallbackMessageId, inlineNodes })
    return res.text
  }
}

export function extractOneBotMessage(frame, selfId = '') {
  const images = []
  const files = []
  const cards = []
  const forwardIds = []
  const forwardNodes = []
  const mediaTags = []
  const mentionedIds = []
  let mentionedSelf = false
  let replyToId = ''
  let text = ''
  const pushForwardId = (id) => {
    const clean = String(id ?? '').trim()
    if (clean && !forwardIds.includes(clean)) forwardIds.push(clean)
  }
  const selfStr = String(selfId || frame.self_id || '').trim()
  if (Array.isArray(frame.message)) {
    const parts = []
    for (const seg of frame.message) {
      if (seg?.type === 'text' && seg.data?.text) parts.push(String(seg.data.text))
      else if (seg?.type === 'at') {
        const qq = String(seg.data?.qq ?? seg.data?.uin ?? seg.data?.id ?? '').trim()
        if (qq) {
          mentionedIds.push(qq)
          if (selfStr && qq === selfStr) mentionedSelf = true
        }
      } else if (seg?.type === 'reply' && seg.data?.id != null && String(seg.data.id).trim() !== '') {
        replyToId = String(seg.data.id).trim()
      } else if (seg?.type === 'forward') {
        if (seg.data?.id || seg.data?.res_id) {
          pushForwardId(seg.data.id || seg.data.res_id)
        }
        if (Array.isArray(seg.data?.content) && seg.data.content.length) {
          forwardNodes.push(...seg.data.content)
        }
      } else if (seg?.type === 'image' && (seg.data?.url || seg.data?.file || seg.data?.path)) {
        images.push({
          url: seg.data.url || '',
          file: seg.data.file || '',
          path: seg.data.path || '',
          summary: seg.data.summary || '',
        })
      } else if (seg?.type === 'mface' && seg.data?.url) {
        images.push({ url: seg.data.url, file: seg.data.emoji_id || 'mface', path: '', summary: seg.data.summary || '' })
      } else if (seg?.type === 'record') {
        mediaTags.push('[语音]')
      } else if (seg?.type === 'video') {
        mediaTags.push('[视频]')
      } else if (seg?.type === 'file') {
        const d = seg.data || {}
        const fileId = String(d.file_id ?? d.id ?? '').trim()
        const fileName = String(d.name ?? d.file ?? d.filename ?? '').trim()
        const fileUrl = String(d.url ?? '').trim()
        if (fileId || fileName || fileUrl) {
          files.push({
            id: fileId,
            file_id: fileId,
            name: fileName || '未命名文件',
            size: Number(d.file_size ?? d.size ?? 0) || 0,
            url: fileUrl,
            file_hash: String(d.file_hash ?? ''),
            busid: d.busid,
          })
        }
      } else if (seg?.type === 'json' && seg.data?.data) {
        let isMultiMsgForward = false
        try {
          const obj = typeof seg.data.data === 'string' ? JSON.parse(seg.data.data) : seg.data.data
          const resid = obj?.meta?.detail?.resid
          if (obj?.app === 'com.tencent.multimsg' && resid) {
            pushForwardId(resid)
            isMultiMsgForward = true
          }
        } catch {}
        if (!isMultiMsgForward) {
          const card = parseQqJsonCard(seg.data.data)
          if (card) cards.push(card)
        }
      } else if (seg?.type === 'xml' && seg.data?.data) {
        const card = parseQqXmlCard(seg.data.data)
        if (card) cards.push(card)
      }
    }
    text = parts.join('').trim()
  } else if (typeof frame.raw_message === 'string') {
    if (selfStr && (frame.raw_message.includes(`[CQ:at,qq=${selfStr}]`) || frame.raw_message.includes(`[CQ:at,qq=${selfStr},`))) {
      mentionedSelf = true
    }
    const replyMatch = frame.raw_message.match(/\[CQ:reply,[^\]]*id=([^,\]]+)/)
    if (replyMatch?.[1]) replyToId = replyMatch[1].trim()
    const fwRe = /\[CQ:forward,[^\]]*(?:id|res_id)=([^,\]]+)/g
    let m
    while ((m = fwRe.exec(frame.raw_message))) pushForwardId(m[1])
    const fileRe = /\[CQ:file,([^\]]+)\]/g
    while ((m = fileRe.exec(frame.raw_message))) {
      const kv = {}
      for (const pair of m[1].split(',')) {
        const idx = pair.indexOf('=')
        if (idx > 0) kv[pair.slice(0, idx).trim()] = pair.slice(idx + 1).trim()
      }
      if (kv.id || kv.file_id || kv.name || kv.url) {
        files.push({
          id: kv.file_id || kv.id || '',
          file_id: kv.file_id || kv.id || '',
          name: kv.name || kv.file || '未命名文件',
          size: Number(kv.size || kv.file_size || 0) || 0,
          url: kv.url || '',
          file_hash: kv.file_hash || '',
        })
      }
    }
    text = frame.raw_message.replace(/\[CQ:[^\]]+\]/g, '').trim()
  }
  return { text, images, files, cards, forwardIds, forwardNodes, mediaTags, mentionedSelf, mentionedIds, replyToId }
}
