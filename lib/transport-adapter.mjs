/**
 * 多协议通道抽象与热备故障转移层（借鉴 LuckyLilliaBot / NapCatQQ / Avilla / Milky）
 * ============================================================================
 * 1. 抽象统一 TransportAdapter 接口（sendPrivateText / sendGroupText / call / status）
 * 2. 支持主备多端点热切换（例如主通道 SnowLuma/NapCat OneBot11 + 备用 LLBot OneBot11 / Milky HTTP）
 * 3. 自动健康追踪：主通道断连或连续失败 >= failThreshold 时自动无缝切至健康备通道，
 *    主通道恢复后平滑回切，绝不丢单。
 */

import { EventEmitter } from 'node:events'
import { assertSafeProviderUrl } from './shared/net-safe.mjs'

/** Milky HTTP/REST 兼容轻量适配器（可作为 OneBot11 故障时的只发/收热备通道） */
export function createMilkyHttpAdapter({
  name = 'milky-standby',
  baseUrl = '',
  accessToken = '',
  fetcher = globalThis.fetch,
  timeoutMs = 10000,
} = {}) {
  const root = String(baseUrl || '').trim().replace(/\/+$/, '')
  let lastOk = Boolean(root)
  let lastError = ''

  async function callApi(endpoint, payload = {}) {
    if (!root || typeof fetcher !== 'function') throw new Error('Milky 备用通道未配置')
    assertSafeProviderUrl(root, { allowLocalhost: true, allowPrivateLan: true })
    const headers = { 'content-type': 'application/json' }
    if (accessToken) headers.authorization = `Bearer ${accessToken}`
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    timer.unref?.()
    try {
      const res = await fetcher(`${root}${endpoint}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        redirect: 'error',
        signal: controller.signal,
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || (json.retcode !== undefined && json.retcode !== 0)) {
        throw new Error(json.message || `Milky HTTP ${res.status}`)
      }
      lastOk = true
      lastError = ''
      return json
    } catch (err) {
      lastOk = false
      lastError = String(err?.message || err)
      throw err
    } finally {
      clearTimeout(timer)
    }
  }

  return {
    name,
    protocol: 'milky',
    // HTTP 无状态适配器只要配置了有效端点即可参与 FailoverTransportManager 的熔断/半开探测，
    // 绝不因单次失败就永久置 connected=false 导致无法自动恢复！
    get connected() {
      return Boolean(root)
    },
    status() {
      return { name, protocol: 'milky', connected: this.connected, healthy: lastOk, endpoint: root, last_error: lastError }
    },
    async sendPrivateText(userId, text, _opts = {}) {
      const res = await callApi('/api/send_private_message', {
        user_id: Number(userId) || userId,
        message: [{ type: 'text', data: { text: String(text || '') } }],
      })
      return { message_id: String(res?.data?.message_seq ?? res?.data?.message_id ?? '') }
    },
    async sendGroupText(groupId, text, _opts = {}) {
      const res = await callApi('/api/send_group_message', {
        group_id: Number(groupId) || groupId,
        message: [{ type: 'text', data: { text: String(text || '') } }],
      })
      return { message_id: String(res?.data?.message_seq ?? res?.data?.message_id ?? '') }
    },
    async setMsgEmojiLike(messageId, emojiId, set = true, groupId = null) {
      return callApi('/api/send_group_message_reaction', {
        ...(groupId ? { group_id: Number(groupId) || groupId } : {}),
        message_seq: Number(messageId) || messageId,
        reaction: String(emojiId),
        is_add: Boolean(set),
      })
    },
    markHealthy(v = true) {
      lastOk = Boolean(v)
    },
  }
}

/**
 * 统一多通道热备路由管理器（FailoverTransportManager）
 * 接收按优先级排列的 TransportAdapter 列表（如 [onebotPrimary, onebotStandby, milkyHttp]）
 */
export class FailoverTransportManager extends EventEmitter {
  constructor({ adapters = [], failThreshold = 2, cooldownMs = 60000, now = () => Date.now(), logger = console } = {}) {
    super()
    this.adapters = []
    this.failThreshold = Math.max(1, Number(failThreshold) || 2)
    this.cooldownMs = Math.max(5000, Number(cooldownMs) || 60000)
    this.now = now
    this.logger = logger
    this.health = new Map() // name -> { failures, openUntil, lastUsedAt, lastError }
    this.activeName = ''
    for (const a of adapters || []) this.register(a)
  }

  register(adapter) {
    if (!adapter) return
    const name = String(adapter.name || `adapter_${this.adapters.length + 1}`)
    if (!adapter.name) adapter.name = name
    this.adapters.push(adapter)
    if (!this.health.has(name)) {
      this.health.set(name, { failures: 0, openUntil: 0, lastUsedAt: 0, lastError: '' })
    }
    if (!this.activeName) this.activeName = name
  }

  setAdapters(adapters = []) {
    const next = (adapters || []).filter(Boolean)
    const keepNames = new Set(next.map((a, idx) => String(a.name || `adapter_${idx + 1}`)))
    for (const k of [...this.health.keys()]) {
      if (!keepNames.has(k)) this.health.delete(k)
    }
    this.adapters = []
    this.activeName = keepNames.has(this.activeName) ? this.activeName : ''
    for (const a of next) this.register(a)
  }

  get connected() {
    return this.adapters.some((a) => Boolean(a.connected))
  }

  _orderedCandidates() {
    const t = this.now()
    const ready = []
    const cooling = []
    for (const a of this.adapters) {
      const h = this.health.get(a.name) || { openUntil: 0 }
      if (!a.connected) continue
      if (t < h.openUntil) cooling.push(a)
      else ready.push(a)
    }
    return [...ready, ...cooling]
  }

  async _dispatch(method, args) {
    const candidates = this._orderedCandidates()
    if (!candidates.length) {
      throw new Error('所有消息通道均未连接（无可用主/备适配器）')
    }

    let lastErr = null
    for (const adapter of candidates) {
      if (typeof adapter[method] !== 'function') continue
      const h = this.health.get(adapter.name)
      try {
        const res = await adapter[method](...args)
        h.failures = 0
        h.openUntil = 0
        h.lastUsedAt = this.now()
        h.lastError = ''
        if (this.activeName !== adapter.name) {
          const prev = this.activeName
          this.activeName = adapter.name
          this.emit('failover', { from: prev, to: adapter.name, at: this.now() })
        }
        return { ...res, _transport: adapter.name }
      } catch (err) {
        lastErr = err
        h.failures += 1
        h.lastError = String(err?.message || err)
        if (h.failures >= this.failThreshold) {
          h.openUntil = this.now() + this.cooldownMs
          this.logger.warn?.(`[transport] 通道 ${adapter.name} 连续失败 ${h.failures} 次，切换备用通道`)
        }
      }
    }
    throw lastErr || new Error(`通道方法 ${method} 全部尝试失败`)
  }

  sendPrivateText(userId, text, opts = {}) {
    return this._dispatch('sendPrivateText', [userId, text, opts])
  }

  sendGroupText(groupId, text, opts = {}) {
    return this._dispatch('sendGroupText', [groupId, text, opts])
  }

  setMsgEmojiLike(messageId, emojiId, set = true, groupId = null) {
    return this._dispatch('setMsgEmojiLike', groupId != null ? [messageId, emojiId, set, groupId] : [messageId, emojiId, set])
  }

  status() {
    const t = this.now()
    return {
      connected: this.connected,
      active: this.activeName,
      adapters: this.adapters.map((a) => {
        const h = this.health.get(a.name) || {}
        return {
          name: a.name,
          protocol: a.protocol || 'onebot11',
          connected: Boolean(a.connected),
          cooling: t < Number(h.openUntil || 0),
          failures: Number(h.failures || 0),
          lastError: h.lastError || '',
          detail: typeof a.status === 'function' ? a.status() : null,
        }
      }),
    }
  }
}
