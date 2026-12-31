import { EventEmitter } from 'node:events'
import { isWeChatId } from './wechat-channel.mjs'

const FORWARDED_EVENTS = [
  'private_message',
  'group_message',
  'group_upload',
  'friend_recall',
  'group_recall',
  'poke',
  'group_poke',
]

/**
 * 多通道消息路由器：让 QQ (OneBot v11) 与微信 (虚拟屏 ADB) 并存，
 * 对外保持与 OneBotClient 一致的事件与发送接口，零侵入接入 PrivateChatPipeline。
 */
export class ChannelHub extends EventEmitter {
  constructor({ qq, wechat = null, qqTransport = null } = {}) {
    super()
    this.qq = qq
    this.wechat = wechat
    this.qqTransport = qqTransport
    this._listeners = []
    this._bindSource(qq)
    this._bindSource(wechat)
  }

  _bindSource(src) {
    if (!src || typeof src.on !== 'function') return
    for (const evtName of FORWARDED_EVENTS) {
      const fn = payload => this.emit(evtName, payload)
      src.on(evtName, fn)
      this._listeners.push([src, evtName, fn])
    }
  }

  dispose() {
    for (const [src, evtName, fn] of this._listeners) {
      try { src.off?.(evtName, fn) || src.removeListener?.(evtName, fn) } catch {}
    }
    this._listeners = []
  }

  get qqConnected() {
    return Boolean(this.qq?.connected || this.qqTransport?.connected)
  }

  get connected() {
    return Boolean(this.qqConnected || this.wechat?.connected)
  }

  get selfId() {
    return this.qq?.selfId || ''
  }

  get outbox() {
    return this.qq?.outbox
  }

  status() {
    return this.qq?.status ? this.qq.status() : { enabled: false, connected: false }
  }

  wechatStatus() {
    return this.wechat?.status ? this.wechat.status() : { enabled: false, running: false, connected: false }
  }

  start() {
    this.qq?.start?.()
    this.wechat?.start?.()
  }

  stop() {
    this.qq?.stop?.()
    this.wechat?.stop?.()
  }

  restart() {
    this.qq?.restart?.()
    this.wechat?.restart?.()
  }

  prewarmTarget(targetId) {
    if (isWeChatId(targetId) && typeof this.wechat?.prewarmChat === 'function') {
      this.wechat.prewarmChat(targetId).catch(() => {})
    }
  }

  async sendPrivateText(userId, text, opts = {}) {
    if (isWeChatId(userId)) {
      if (!this.wechat) throw new Error('微信通道未初始化')
      return await this.wechat.sendPrivateText(userId, text, opts)
    }
    if (this.qqTransport && (this.qqTransport.adapters?.length || 0) > 1) {
      return await this.qqTransport.sendPrivateText(userId, text, opts)
    }
    return await this.qq.sendPrivateText(userId, text, opts)
  }

  async sendGroupText(groupId, text, opts = {}) {
    if (isWeChatId(groupId)) {
      if (!this.wechat) throw new Error('微信通道未初始化')
      return await this.wechat.sendGroupText(groupId, text, opts)
    }
    if (this.qqTransport && (this.qqTransport.adapters?.length || 0) > 1) {
      return await this.qqTransport.sendGroupText(groupId, text, opts)
    }
    return await this.qq.sendGroupText(groupId, text, opts)
  }

  async sendPrivateImage(userId, filePathOrBuf, opts = {}) {
    if (isWeChatId(userId)) {
      if (!this.wechat) throw new Error('微信通道未初始化')
      return await this.wechat.sendPrivateImage(userId, filePathOrBuf, opts)
    }
    return await this.qq.sendPrivateImage(userId, filePathOrBuf, opts)
  }

  async sendGroupImage(groupId, filePathOrBuf, opts = {}) {
    if (isWeChatId(groupId)) {
      if (!this.wechat) throw new Error('微信通道未初始化')
      return await this.wechat.sendGroupImage(groupId, filePathOrBuf, opts)
    }
    return await this.qq.sendGroupImage(groupId, filePathOrBuf, opts)
  }

  async sendPrivateRecord(userId, audioBytes, opts = {}) {
    if (isWeChatId(userId)) return { ok: false, skipped: true, reason: 'wechat_text_only_v1' }
    return await this.qq.sendPrivateRecord(userId, audioBytes, opts)
  }

  async sendGroupRecord(groupId, audioBytes, opts = {}) {
    if (isWeChatId(groupId)) return { ok: false, skipped: true, reason: 'wechat_text_only_v1' }
    return await this.qq.sendGroupRecord(groupId, audioBytes, opts)
  }

  async sendFriendPoke(userId) {
    if (isWeChatId(userId)) return { ok: false, skipped: true }
    return (await this.qq?.sendFriendPoke?.(userId)) ?? { ok: false, reason: 'qq_unavailable' }
  }

  async sendGroupPoke(groupId, userId) {
    if (isWeChatId(groupId) || isWeChatId(userId)) return { ok: false, skipped: true }
    return (await this.qq?.sendGroupPoke?.(groupId, userId)) ?? { ok: false, reason: 'qq_unavailable' }
  }

  async setMsgEmojiLike(messageId, emojiId, set = true) {
    if (String(messageId || '').startsWith('wxm-')) return { ok: false, skipped: true }
    if (this.qqTransport && (this.qqTransport.adapters?.length || 0) > 1) {
      return await this.qqTransport.setMsgEmojiLike(messageId, emojiId, set)
    }
    return (await this.qq?.setMsgEmojiLike?.(messageId, emojiId, set)) ?? { ok: false, reason: 'qq_unavailable' }
  }

  setInputStatus(userId, eventType = 1) {
    if (isWeChatId(userId)) return Promise.resolve({ ok: false, skipped: true })
    return this.qq?.setInputStatus?.(userId, eventType) ?? Promise.resolve({ ok: false, reason: 'qq_unavailable' })
  }

  startInputStatusHeartbeat(userId, eventType = 1, intervalMs = 3500) {
    if (isWeChatId(userId)) return () => {}
    return typeof this.qq?.startInputStatusHeartbeat === 'function'
      ? this.qq.startInputStatusHeartbeat(userId, eventType, intervalMs)
      : () => {}
  }

  async resolveImage(img) {
    return this.qq?.resolveImage ? await this.qq.resolveImage(img) : null
  }

  async resolveReplyMessage(msgId, opts) {
    if (String(msgId || '').startsWith('wxm-')) return null
    return this.qq?.resolveReplyMessage ? await this.qq.resolveReplyMessage(msgId, opts) : null
  }

  async resolveCards(cards, opts) {
    return this.qq?.resolveCards ? await this.qq.resolveCards(cards, opts) : []
  }

  async downloadQqFile(fileInfo, opts) {
    return this.qq?.downloadQqFile ? await this.qq.downloadQqFile(fileInfo, opts) : null
  }

  async resolveForwardMessagesDetailed(forwardId, opts) {
    return this.qq?.resolveForwardMessagesDetailed ? await this.qq.resolveForwardMessagesDetailed(forwardId, opts) : null
  }

  async resolveForwardMessages(forwardId, opts) {
    return this.qq?.resolveForwardMessages ? await this.qq.resolveForwardMessages(forwardId, opts) : []
  }

  async uploadPrivateFile(userId, filePath, opts) {
    if (isWeChatId(userId)) throw new Error('微信文字通道 v1 暂不支持发送文件')
    return await this.qq.uploadPrivateFile(userId, filePath, opts)
  }

  async uploadGroupFile(groupId, filePath, opts) {
    if (isWeChatId(groupId)) throw new Error('微信文字通道 v1 暂不支持发送文件')
    return await this.qq.uploadGroupFile(groupId, filePath, opts)
  }

  async sendCustomFace(opts) {
    if (isWeChatId(opts?.targetId)) return { ok: false, skipped: true, reason: 'wechat_text_only_v1' }
    return await this.qq.sendCustomFace(opts)
  }

  async addCustomFace(filePath) { return (await this.qq?.addCustomFace?.(filePath)) ?? { ok: false } }
  async fetchCustomFaceDetail(count) { return (await this.qq?.fetchCustomFaceDetail?.(count)) ?? [] }
  async setSelfLongNick(text) { return (await this.qq?.setSelfLongNick?.(text)) ?? { ok: false } }
  async setOnlineStatus(opts) { return (await this.qq?.setOnlineStatus?.(opts)) ?? { ok: false } }
  async setDiyOnlineStatus(opts) { return (await this.qq?.setDiyOnlineStatus?.(opts)) ?? { ok: false } }
  async getQzoneFeeds(opts) { return (await this.qq?.getQzoneFeeds?.(opts)) ?? [] }
  async sendQzoneMsg(opts) { return (await this.qq?.sendQzoneMsg?.(opts)) ?? { ok: false } }
  async likeQzone(opts) { return (await this.qq?.likeQzone?.(opts)) ?? { ok: false } }
  async commentQzone(opts) { return (await this.qq?.commentQzone?.(opts)) ?? { ok: false } }
}
