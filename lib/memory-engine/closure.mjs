/**
 * 对话收尾切段判断（借鉴 SurfCore kernel/closure/index.js）
 * ============================================================================
 * 纯状态机：判断某会话的当前话题是否已经自然结束，便于记忆引擎精准触发总结归档：
 *   - 显式道别语（晚安/拜拜/先这样/睡了等）→ 立即收尾
 *   - 静默超过 idleMs → 视为上一段已结束，新消息按新一段计轮
 *   - 连续超过 maxTurns → 触发阶段性收尾切段
 */

const CLOSING_RE = /(晚安|拜拜|bye+|先这样|回头聊|明天见|睡了|下线|溜了|吃饭去了|先忙了)/i

export const DEFAULT_CLOSURE_CONFIG = Object.freeze({
  idleMs: 20 * 60 * 1000,
  maxTurns: 30,
})

export function createConversationClosure({ idleMs, maxTurns, now = () => Date.now() } = {}) {
  const cfg = {
    idleMs: Number(idleMs) > 0 ? Number(idleMs) : DEFAULT_CLOSURE_CONFIG.idleMs,
    maxTurns: Number(maxTurns) > 0 ? Number(maxTurns) : DEFAULT_CLOSURE_CONFIG.maxTurns,
  }

  /** sessionKey -> { lastAt, turns, closedAt } */
  const state = new Map()

  const of = key => {
    const k = String(key ?? '')
    if (!state.has(k)) state.set(k, { lastAt: 0, turns: 0, closedAt: 0 })
    return state.get(k)
  }

  return {
    touch(sessionKey, at) {
      const s = of(sessionKey)
      const t = Number(at) || now()
      if (s.lastAt && t - s.lastAt >= cfg.idleMs) {
        s.closedAt = s.lastAt + cfg.idleMs
        s.turns = 0
      }
      s.lastAt = t
      s.turns += 1
      return { ...s }
    },

    shouldClose({ sessionKey, text = '', at } = {}) {
      const s = of(sessionKey)
      const t = Number(at) || now()
      if (CLOSING_RE.test(String(text || ''))) {
        return { close: true, reason: 'explicit-farewell' }
      }
      if (s.lastAt && t - s.lastAt >= cfg.idleMs) {
        return { close: true, reason: 'idle' }
      }
      if (s.turns >= cfg.maxTurns) {
        return { close: true, reason: 'too-long' }
      }
      return { close: false, reason: s.turns ? 'ongoing' : 'not-started' }
    },

    closed(sessionKey, at) {
      const s = of(sessionKey)
      s.closedAt = Number(at) || now()
      s.turns = 0
      s.lastAt = 0
      return { ...s }
    },

    stats(sessionKey) {
      return { ...of(sessionKey), ...cfg }
    },
  }
}
