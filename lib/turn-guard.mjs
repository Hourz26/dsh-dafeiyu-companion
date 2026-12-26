/**
 * 轮次守卫 TurnGuard（借鉴 SurfCore kernel/attention/turn-guard.js）
 * ============================================================================
 * 纯状态机：只判断“同一个人短时间内的轮次是否过密”，不干预该不该唤醒的语义判断。
 * minGapMs 默认为 0：正常用户连发两条消息由防抖合批处理，不在此处误杀。
 */

export const DEFAULT_TURN_GUARD = Object.freeze({
  windowMs: 60000,
  maxPerWindow: 6,
  minGapMs: 0,
})

export function createTurnGuard({ windowMs, maxPerWindow, minGapMs, now = () => Date.now() } = {}) {
  const cfg = {
    windowMs: Number.isFinite(Number(windowMs)) && Number(windowMs) > 0 ? Number(windowMs) : DEFAULT_TURN_GUARD.windowMs,
    maxPerWindow: Number.isFinite(Number(maxPerWindow)) && Number(maxPerWindow) > 0 ? Number(maxPerWindow) : DEFAULT_TURN_GUARD.maxPerWindow,
    minGapMs: Number.isFinite(Number(minGapMs)) && Number(minGapMs) >= 0 ? Number(minGapMs) : DEFAULT_TURN_GUARD.minGapMs,
  }

  /** actorKey -> number[] */
  const recent = new Map()

  function prune(actor, t) {
    const list = (recent.get(actor) ?? []).filter(x => t - x <= cfg.windowMs)
    if (list.length) recent.set(actor, list)
    else recent.delete(actor)
    return list
  }

  return {
    check({ actor, now: at, maxPerWindow: overrideMax, windowMs: overrideWin } = {}) {
      const t = Number.isFinite(at) ? at : now()
      const key = String(actor ?? '').trim()
      if (!key) return { allow: true, reason: 'no-actor', count: 0 }

      const win = Number.isFinite(Number(overrideWin)) && Number(overrideWin) > 0 ? Number(overrideWin) : cfg.windowMs
      const max = Number.isFinite(Number(overrideMax)) && Number(overrideMax) > 0 ? Number(overrideMax) : cfg.maxPerWindow

      const list = (recent.get(key) ?? []).filter(x => t - x <= win)
      if (list.length >= max) {
        recent.set(key, list)
        return { allow: false, reason: 'too-many-turns', count: list.length, max }
      }
      const last = list[list.length - 1]
      if (cfg.minGapMs > 0 && last !== undefined && t - last < cfg.minGapMs) {
        recent.set(key, list)
        return { allow: false, reason: 'too-fast', count: list.length, max }
      }
      list.push(t)
      recent.set(key, list)
      return { allow: true, reason: 'ok', count: list.length, max }
    },

    countOf(actor) {
      return prune(String(actor ?? '').trim(), now()).length
    },

    config() {
      return { ...cfg }
    },

    configure(patch = {}) {
      if (Number.isFinite(Number(patch.windowMs)) && Number(patch.windowMs) > 0) cfg.windowMs = Number(patch.windowMs)
      if (Number.isFinite(Number(patch.maxPerWindow)) && Number(patch.maxPerWindow) > 0) cfg.maxPerWindow = Number(patch.maxPerWindow)
      if (Number.isFinite(Number(patch.minGapMs)) && Number(patch.minGapMs) >= 0) cfg.minGapMs = Number(patch.minGapMs)
      return { ...cfg }
    },

    reset() {
      recent.clear()
    },
  }
}
