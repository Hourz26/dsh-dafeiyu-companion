/**
 * 高危操作一次性 Nonce 守卫（借鉴 AstrBot memory_companion 2.6.1）
 * ============================================================================
 * 替代固定口令：每次高危操作（如彻底擦除某人记忆、重置安全策略）前先签发一个
 * 2 分钟有效、绑定具体 action + target 的一次性随机 nonce，用后即废。
 */

import { randomBytes } from 'node:crypto'

export function createNonceGuard({ ttlMs = 120000, now = () => Date.now(), maxActive = 100 } = {}) {
  const safeTtlMs = Number.isFinite(Number(ttlMs)) && Number(ttlMs) > 0 ? Number(ttlMs) : 120000
  const safeMaxActive = Number.isFinite(Number(maxActive)) && Number(maxActive) > 0 ? Math.trunc(Number(maxActive)) : 100
  const active = new Map()

  function prune(t = now()) {
    for (const [k, v] of active.entries()) {
      if (t > v.expiresAt) active.delete(k)
    }
  }

  return {
    issue({ action = '', target = '' } = {}) {
      const t = now()
      prune(t)
      const nonce = randomBytes(12).toString('hex')
      const expiresAt = t + safeTtlMs
      active.set(nonce, { action: String(action), target: String(target), expiresAt })
      if (active.size > safeMaxActive) {
        const oldest = active.keys().next().value
        if (oldest !== undefined) active.delete(oldest)
      }
      return { nonce, expiresAt, ttlMs: safeTtlMs }
    },

    consume({ nonce = '', action = '', target = '' } = {}) {
      const t = now()
      prune(t)
      const key = String(nonce || '').trim()
      if (!key) return { ok: false, reason: '缺少一次性确认凭证(nonce)' }
      const entry = active.get(key)
      if (!entry) return { ok: false, reason: '确认凭证无效或已过期，请重新获取' }
      active.delete(key)
      if (t > entry.expiresAt) return { ok: false, reason: '确认凭证已过期' }
      if (entry.action !== String(action) || entry.target !== String(target)) {
        return { ok: false, reason: '确认凭证与当前高危操作目标不匹配' }
      }
      return { ok: true, reason: 'ok' }
    },

    size() {
      prune()
      return active.size
    },
  }
}
