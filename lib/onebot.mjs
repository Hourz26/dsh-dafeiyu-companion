import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import WebSocket, { WebSocketServer } from 'ws'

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
      const { text, images, forwardIds } = extractOneBotMessage(data, effectiveSelfId)
      this.emit('private_message', {
        user_id: String(data.user_id),
        message_id: String(data.message_id ?? ''),
        nickname: String(data.sender?.nickname || data.sender?.card || ''),
        text,
        images,
        forward_ids: forwardIds,
        raw: data,
        received_at: Date.now(),
      })
      return
    }

    if (data.post_type === 'message' && data.message_type === 'group') {
      if (this._isDuplicateMsg(data.message_id)) return
      const { text, images, forwardIds, mentionedSelf, mentionedIds, replyToId } = extractOneBotMessage(data, effectiveSelfId)
      if (effectiveSelfId && String(data.user_id) === effectiveSelfId) return
      this.emit('group_message', {
        group_id: String(data.group_id),
        user_id: String(data.user_id),
        self_id: effectiveSelfId,
        message_id: String(data.message_id ?? ''),
        nickname: String(data.sender?.card || data.sender?.nickname || data.user_id),
        text,
        images,
        forward_ids: forwardIds,
        mentioned_self: mentionedSelf,
        mentioned_ids: mentionedIds,
        reply_to_id: replyToId,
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

  async sendPrivateText(userId, text) {
    const res = await this.call('send_private_msg', {
      user_id: Number(userId) || userId,
      message: [{ type: 'text', data: { text: String(text) } }],
    })
    if (res?.status !== 'ok' && res?.retcode !== 0) {
      throw new Error(res?.wording || res?.message || `发送失败(retcode=${res?.retcode})`)
    }
    return { message_id: String(res?.data?.message_id ?? ''), raw: res }
  }

  async sendPrivateImage(userId, filePath, { asSticker = false } = {}) {
    const bytes = await readFile(filePath)
    const file = `base64://${bytes.toString('base64')}`
    const data = asSticker ? { file, sub_type: 1, summary: '[动画表情]' } : { file }
    const res = await this.call('send_private_msg', {
      user_id: Number(userId) || userId,
      message: [{ type: 'image', data }],
    })
    if (res?.status !== 'ok' && res?.retcode !== 0) {
      throw new Error(res?.wording || res?.message || `发图失败(retcode=${res?.retcode})`)
    }
    return { message_id: String(res?.data?.message_id ?? ''), raw: res }
  }

  async sendGroupText(groupId, text, { replyToId = '' } = {}) {
    const message = []
    if (replyToId) message.push({ type: 'reply', data: { id: String(replyToId) } })
    message.push({ type: 'text', data: { text: String(text) } })
    const res = await this.call('send_group_msg', {
      group_id: Number(groupId) || groupId,
      message,
    })
    if (res?.status !== 'ok' && res?.retcode !== 0) {
      throw new Error(res?.wording || res?.message || `群发送失败(retcode=${res?.retcode})`)
    }
    return { message_id: String(res?.data?.message_id ?? ''), raw: res }
  }

  async sendGroupImage(groupId, filePath, { asSticker = false } = {}) {
    const bytes = await readFile(filePath)
    const file = `base64://${bytes.toString('base64')}`
    const data = asSticker ? { file, sub_type: 1, summary: '[动画表情]' } : { file }
    const res = await this.call('send_group_msg', {
      group_id: Number(groupId) || groupId,
      message: [{ type: 'image', data }],
    })
    if (res?.status !== 'ok' && res?.retcode !== 0) {
      throw new Error(res?.wording || res?.message || `群发图失败(retcode=${res?.retcode})`)
    }
    return { message_id: String(res?.data?.message_id ?? ''), raw: res }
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

    // 1. 本地路径直读（Snowluma/NapCat 同机最快）
    for (const candidate of [img?.path, img?.file]) {
      const local = await tryLocal(candidate).catch(() => null)
      if (local) return local
    }
    // 2. 直接下载 OneBot 提供的图片 URL
    const fromUrl = await tryUrl(img?.url).catch(() => null)
    if (fromUrl) return fromUrl

    // 3. 回查 OneBot get_image 接口
    if (img?.file && this.connected) {
      try {
        const res = await this.call('get_image', { file: img.file }, 10000)
        const d = res?.data || {}
        const local = await tryLocal(d.file || d.path).catch(() => null)
        if (local) return local
        const remote = await tryUrl(d.url).catch(() => null)
        if (remote) return remote
      } catch {}
    }
    return null
  }

  /** 递归解析 QQ 合并转发聊天记录（限深 3 层、最多 24 条节点，防止过大刷屏） */
  async resolveForwardMessages(forwardIds = [], { maxDepth = 3, maxNodes = 24 } = {}) {
    if (!Array.isArray(forwardIds) || !forwardIds.length || !this.connected) return ''
    const lines = []
    const walk = async (fid, depth) => {
      if (!fid || depth > maxDepth || lines.length >= maxNodes) return
      let res = null
      try {
        res = await this.call('get_forward_msg', { id: String(fid), message_id: String(fid) }, 10000)
      } catch {
        return
      }
      const nodes = res?.data?.messages || res?.data?.message || []
      if (!Array.isArray(nodes)) return
      const indent = '  '.repeat(depth)
      for (const node of nodes) {
        if (lines.length >= maxNodes) break
        const d = node?.data || node || {}
        const sender = d.nickname || d.sender?.nickname || d.sender?.card || d.name || d.user_id || '某人'
        const content = d.content ?? d.message ?? ''
        const parsed = extractOneBotMessage(
          Array.isArray(content) ? { message: content } : { raw_message: String(content || '') },
          this.selfId
        )
        const parts = []
        if (parsed.text) parts.push(parsed.text)
        if (parsed.images.length) parts.push(`[图片×${parsed.images.length}]`)
        if (parts.length) lines.push(`${indent}${sender}：${parts.join(' ').slice(0, 180)}`)
        for (const subId of parsed.forwardIds) {
          await walk(subId, depth + 1)
        }
      }
    }
    for (const fid of forwardIds.slice(0, 3)) {
      await walk(fid, 0)
    }
    if (!lines.length) return ''
    return `【合并转发聊天记录】\n${lines.join('\n')}`
  }
}

export function extractOneBotMessage(frame, selfId = '') {
  const images = []
  const forwardIds = []
  const mentionedIds = []
  let mentionedSelf = false
  let replyToId = ''
  let text = ''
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
      } else if (seg?.type === 'reply' && seg.data?.id) {
        replyToId = String(seg.data.id)
      } else if (seg?.type === 'forward' && seg.data?.id) {
        forwardIds.push(String(seg.data.id))
      } else if (seg?.type === 'image' && (seg.data?.url || seg.data?.file || seg.data?.path)) {
        images.push({
          url: seg.data.url || '',
          file: seg.data.file || '',
          path: seg.data.path || '',
          summary: seg.data.summary || '',
        })
      } else if (seg?.type === 'mface' && seg.data?.url) {
        images.push({ url: seg.data.url, file: seg.data.emoji_id || 'mface', path: '', summary: seg.data.summary || '' })
      }
    }
    text = parts.join('').trim()
  } else if (typeof frame.raw_message === 'string') {
    if (selfStr && (frame.raw_message.includes(`[CQ:at,qq=${selfStr}]`) || frame.raw_message.includes(`[CQ:at,qq=${selfStr},`))) {
      mentionedSelf = true
    }
    const fwRe = /\[CQ:forward,id=([^,\]]+)\]/g
    let m
    while ((m = fwRe.exec(frame.raw_message))) forwardIds.push(m[1])
    text = frame.raw_message.replace(/\[CQ:[^\]]+\]/g, '').trim()
  }
  return { text, images, forwardIds, mentionedSelf, mentionedIds, replyToId }
}
