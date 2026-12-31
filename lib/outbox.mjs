/**
 * 发件箱 Outbox（借鉴 SurfCore runtime/outbox.js）
 * ============================================================================
 * 三条铁律：
 *   1. `unconfirmed` 永不重试：请求已发出但超时无回执，重试极易导致 QQ 重复发两条
 *   2. 只重试 retryable 的瞬态失败：鉴权/参数错误/离线直接返回，不空撞墙
 *   3. 同一 intent.id 幂等去重：避免上层重入导致重复投递
 */

export const DEFAULT_OUTBOX = Object.freeze({
  maxAttempts: 3,
  baseMs: 400,
  factor: 2,
  maxMs: 4000,
  maxHistory: 500,
})

export function createOutbox({ deliver, ...options } = {}) {
  if (typeof deliver !== 'function') {
    throw new Error('createOutbox 需要 deliver(intent) 函数')
  }
  const cfg = { ...DEFAULT_OUTBOX, ...options }
  const sleep = cfg.sleep ?? (ms => new Promise(r => setTimeout(r, ms)))
  const now = cfg.now ?? (() => Date.now())

  /** intent.id -> 最终回执（仅记 delivered / unconfirmed，不毒化明确 failed） */
  const done = new Map()
  /** intent.id -> 正在发送中的 Promise，消除并发同 id 双发竞态 */
  const inFlight = new Map()
  const stats = { sent: 0, retried: 0, failed: 0, unconfirmed: 0, skipped: 0 }

  function remember(id, receipt) {
    if (!id) return
    done.set(id, receipt)
    if (done.size > cfg.maxHistory) {
      const oldest = done.keys().next().value
      if (oldest !== undefined) done.delete(oldest)
    }
  }

  async function executeSend(intent, id) {
    let attempt = 0
    let last = null
    while (attempt < cfg.maxAttempts) {
      attempt += 1
      try {
        last = await deliver(intent)
      } catch (err) {
        const isUnconfirmed = err?.code === 'UNKNOWN_DELIVERY'
        last = {
          status: isUnconfirmed ? 'unconfirmed' : 'failed',
          error: {
            message: String(err?.message || err),
            code: err?.code || '',
            retryable: !isUnconfirmed && err?.retryable !== false,
          },
        }
      }

      const status = last?.status
      if (status === 'delivered') {
        stats.sent += 1
        const receipt = { ...last, attempts: attempt, at: now() }
        remember(id, receipt)
        return receipt
      }

      if (status === 'unconfirmed') {
        stats.unconfirmed += 1
        stats.failed += 1
        const receipt = {
          ...last,
          attempts: attempt,
          at: now(),
          note: '已发出但无法确认回执：为防止重复发送不再重试',
        }
        remember(id, receipt)
        return receipt
      }

      const retryable = last?.error?.retryable !== false
      if (status === 'unsupported' || !retryable) break

      if (attempt < cfg.maxAttempts) {
        stats.retried += 1
        const wait = Math.min(cfg.maxMs, cfg.baseMs * (cfg.factor ** (attempt - 1)))
        if (wait > 0) await sleep(wait)
      }
    }

    stats.failed += 1
    // 确定未发出的失败（如断连/参数错）绝不写入 done，允许恢复后以同 id 重试
    return { ...(last ?? { status: 'failed' }), attempts: attempt, at: now() }
  }

  return {
    async send(intent = {}) {
      const id = intent?.id ? String(intent.id) : null
      if (id && done.has(id)) {
        stats.skipped += 1
        return { ...done.get(id), deduplicated: true }
      }
      if (id && inFlight.has(id)) {
        stats.skipped += 1
        const res = await inFlight.get(id)
        return { ...res, deduplicated: true }
      }
      const p = executeSend(intent, id)
      if (id) inFlight.set(id, p)
      try {
        return await p
      } finally {
        if (id) inFlight.delete(id)
      }
    },

    stats() {
      return { ...stats, cached: done.size }
    },

    clearDelivered() {
      done.clear()
    },
  }
}
