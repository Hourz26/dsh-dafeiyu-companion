/**
 * 目的机制 PurposeEngine（借鉴 SurfCore kernel/purpose/index.js）
 * ============================================================================
 * 四个核心思想：
 *   1. 驱动向量：share / ask / invite / confide / curious / followup 随时间以不同速率升高
 *   2. 目标假设：带置信度与归属，不是“看一眼就立刻冲动发消息”
 *   3. 观察账本：同一话题被观察多次才抬高置信度（封顶 0.9），压住“一次见闻=永久执念”
 *   4. 话题冷却与闭环反馈：6 小时内不重复同一话题；主人回复会反向调节置信度
 */

export const PURPOSE_NEEDS = Object.freeze(['share', 'ask', 'invite', 'confide', 'curious', 'followup'])

const DRIVE_RISE_PER_HOUR = Object.freeze({
  share: 0.012,
  ask: 0.01,
  invite: 0.008,
  confide: 0.006,
  curious: 0.018,
  followup: 0.009,
})

const KV_KEY = 'purpose_engine_v1'
const DRIVE_MIN = 0.05
const DRIVE_MAX = 1
export const TOPIC_REPEAT_MS = 6 * 60 * 60 * 1000
export const DEFAULT_COLD_START_MS = 30 * 60 * 1000

/** 话题归一键：去空白/标点/符号后取前 16 字，仅用于 6 小时话题去重 */
export function topicKey(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '')
    .slice(0, 16)
}

export function createPurposeEngine({
  store = null,
  now = () => Date.now(),
  topicRepeatMs = TOPIC_REPEAT_MS,
  coldStartMs = DEFAULT_COLD_START_MS,
} = {}) {
  const repeatMs = Number.isFinite(Number(topicRepeatMs)) && Number(topicRepeatMs) > 0
    ? Number(topicRepeatMs)
    : TOPIC_REPEAT_MS
  const startedAt = now()

  const state = {
    drives: { share: 0.4, ask: 0.3, invite: 0.3, confide: 0.2, curious: 0.5, followup: 0.25 },
    goals: [],        // { id, owner, need, text, topicKey, observationKey, confidence, status, at }
    observations: [], // { key, hits, at }
    history: [],      // { key, need, text, sent, at }
    lastDriveAt: now(),
  }

  function persist() {
    if (!store || typeof store.setKv !== 'function') return
    try {
      store.setKv(KV_KEY, {
        drives: { ...state.drives },
        goals: state.goals.slice(-40),
        observations: state.observations.slice(-120),
        history: state.history.slice(-60),
        lastDriveAt: state.lastDriveAt,
      })
    } catch {}
  }

  function restore(saved) {
    if (!saved || typeof saved !== 'object') return
    if (saved.drives && typeof saved.drives === 'object') {
      for (const k of PURPOSE_NEEDS) {
        if (Number.isFinite(Number(saved.drives[k]))) {
          state.drives[k] = Math.max(DRIVE_MIN, Math.min(DRIVE_MAX, Number(saved.drives[k])))
        }
      }
    }
    if (Array.isArray(saved.goals)) state.goals = saved.goals.slice(-40)
    if (Array.isArray(saved.observations)) state.observations = saved.observations.slice(-120)
    if (Array.isArray(saved.history)) state.history = saved.history.slice(-60)
    if (Number.isFinite(Number(saved.lastDriveAt)) && Number(saved.lastDriveAt) > 0) {
      state.lastDriveAt = Number(saved.lastDriveAt)
    }
  }

  if (store && typeof store.getKv === 'function') {
    try { restore(store.getKv(KV_KEY, null)) } catch {}
  }

  return {
    get state() {
      return state
    },

    restore,

    snapshot() {
      return {
        drives: { ...state.drives },
        goals: state.goals.slice(-40),
        observations: state.observations.slice(-120),
        history: state.history.slice(-60),
        lastDriveAt: state.lastDriveAt,
      }
    },

    /** 启动冷启动保护：刚重启服务默认 30 分钟内不冲动秒发非紧急主动消息 */
    isColdStart(at = now()) {
      const ms = Math.max(0, Number(coldStartMs) || 0)
      return ms > 0 && (Number(at) - startedAt) < ms
    },

    /** 按经过的小时数推进 6 维驱动值 */
    tickDrives({ hours } = {}) {
      const t = now()
      const h = Number.isFinite(Number(hours))
        ? Math.max(0, Math.min(24, Number(hours)))
        : Math.max(0, Math.min(24, (t - (Number(state.lastDriveAt) || t)) / 3600000))
      if (h > 0) {
        for (const k of PURPOSE_NEEDS) {
          const cur = Number(state.drives[k]) || 0.2
          state.drives[k] = Math.max(DRIVE_MIN, Math.min(DRIVE_MAX, cur + (DRIVE_RISE_PER_HOUR[k] ?? 0.01) * h))
        }
      }
      state.lastDriveAt = Math.max(Number(state.lastDriveAt) || 0, t)
      persist()
      return { ...state.drives }
    },

    /** 写入观察账本并更新目标假设置信度（封顶 0.9） */
    observe(materials = []) {
      const t = now()
      const fresh = []
      for (const m of (materials || []).slice(0, 20)) {
        const rawText = String(m?.text ?? m?.topic ?? '').trim()
        const tk = topicKey(rawText)
        if (!tk) continue
        const owner = m?.owner === 'owner' ? 'owner' : 'self'
        const obsKey = `${owner}:${tk}`
        const seen = state.observations.find(o => o.key === obsKey)
        if (seen) {
          seen.hits += 1
          seen.at = t
        } else {
          state.observations.push({ key: obsKey, hits: 1, at: t })
          fresh.push({
            id: `g_${state.goals.length + fresh.length + 1}`,
            owner,
            need: PURPOSE_NEEDS.includes(m?.need) ? m.need : 'share',
            text: rawText.slice(0, 120),
            topicKey: tk,
            observationKey: obsKey,
            confidence: 0.4,
            status: 'hypothesis',
            at: t,
          })
        }
      }
      for (const g of state.goals) {
        const o = state.observations.find(x => x.key === g.observationKey)
        if (o) g.confidence = Math.min(0.9, 0.4 + o.hits * 0.1)
      }
      for (const g of fresh) {
        const o = state.observations.find(x => x.key === g.observationKey)
        if (o) g.confidence = Math.min(0.9, 0.4 + o.hits * 0.1)
      }
      state.goals = [...state.goals, ...fresh].slice(-40)
      if (state.observations.length > 120) {
        state.observations = state.observations.slice(-120)
      }
      persist()
      return state.goals
    },

    /** 检查该话题是否在 6 小时冷却期内 */
    isTopicCooling(text) {
      const tk = topicKey(text)
      if (!tk) return false
      const t = now()
      return state.history.some(h => h.key === tk && (t - Number(h.at || 0)) <= repeatMs)
    },

    /** 从一组候选里按 置信度 × 驱动 挑选最优项（自动剔除冷却期内话题） */
    selectBest(candidates = []) {
      const t = now()
      const recentKeys = new Set(
        state.history
          .filter(h => (t - Number(h.at || 0)) <= repeatMs)
          .map(h => h.key)
      )
      let best = null
      let bestScore = -1
      for (const c of candidates || []) {
        const tk = topicKey(c?.topic ?? c?.text ?? '')
        if (tk && recentKeys.has(tk)) continue
        const need = PURPOSE_NEEDS.includes(c?.need) ? c.need : 'share'
        const drive = Number(state.drives[need]) || 0.3
        const conf = Number.isFinite(Number(c?.confidence)) ? Number(c.confidence) : 0.5
        const score = conf * drive
        if (score > bestScore) {
          bestScore = score
          best = { ...c, need, topicKey: tk, score }
        }
      }
      return best
    },

    /** 记录一次主动投递（无论最终是否发出，只要消耗了回合就记录冷却并回落对应驱动） */
    recordDispatch({ text = '', need = 'share', sent = true } = {}) {
      const t = now()
      const tk = topicKey(text)
      const validNeed = PURPOSE_NEEDS.includes(need) ? need : 'share'
      if (tk) {
        state.history.push({ key: tk, need: validNeed, text: String(text).slice(0, 80), sent: Boolean(sent), at: t })
        if (state.history.length > 60) state.history = state.history.slice(-60)
      }
      // 投递后对应驱动自然回落，避免连续触发同类动机
      const cur = Number(state.drives[validNeed]) || 0.3
      state.drives[validNeed] = Math.max(DRIVE_MIN, Number((cur * (sent ? 0.55 : 0.75)).toFixed(4)))
      persist()
      return { key: tk, need: validNeed, drive: state.drives[validNeed] }
    },

    /**
     * 闭环反馈（借鉴 SurfCore kernel/purpose/index.js）：
     * - positive = true：主人回应了 → 目标置信度 +0.15 并标记 confirmed
     * - positive = false：主人未回 → 该旧话题置信度 -0.20 标 stale 不再纠缠，
     *   但对应心理需求反向 +0.12（过段时间换新话题再来找主人）
     */
    feedback({ text = '', positive = true, need = '' } = {}) {
      const lastHist = state.history.at(-1)
      const tk = text ? topicKey(text) : (lastHist?.key || '')
      const targetNeed = PURPOSE_NEEDS.includes(need) ? need : (lastHist?.need || '')
      const goal = tk ? state.goals.find(g => g.topicKey === tk) : null
      if (goal) {
        if (positive) {
          goal.confidence = Math.min(0.95, Number((goal.confidence + 0.15).toFixed(3)))
          goal.status = 'confirmed'
        } else {
          goal.confidence = Math.max(0.05, Number((goal.confidence - 0.2).toFixed(3)))
          goal.status = 'stale'
        }
      }
      if (!positive && targetNeed) {
        const cur = Number(state.drives[targetNeed]) || 0.3
        state.drives[targetNeed] = Math.min(DRIVE_MAX, Number((cur + 0.12).toFixed(4)))
      }
      if (goal || (!positive && targetNeed)) persist()
      return goal
    },
  }
}
