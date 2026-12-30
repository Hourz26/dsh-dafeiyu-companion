/**
 * 目的机制 PurposeEngine（借鉴 SurfCore kernel/purpose/index.js + ProactiveAgent 退避与预期账本）
 * ============================================================================
 * 六个核心思想：
 *   1. 驱动向量：share / ask / invite / confide / curious / followup 随时间以不同速率升高
 *   2. 目标假设：带置信度与归属，不是“看一眼就立刻冲动发消息”
 *   3. 观察账本：同一话题被观察多次才抬高置信度（封顶 0.9），压住“一次见闻=永久执念”
 *   4. 语义级话题冷却：除 16 字前缀归一键外，支持 BGE 向量余弦 >= 0.80 及词面 Dice >= 0.72 语义防重
 *   5. 指数退避（Exponential Backoff）：连续主动未被回应时按 1.0 → 1.5 → 2.25 → 3.5（封顶 4.0）拉长间隔
 *   6. 预期承诺账本（purpose_foresights）：跟踪“周三面试/周末看展”等前瞻事件，到期温和关怀
 */

import { contentDiceSimilarity } from './memory-engine/retrieval-math.mjs'
import { cosineSimilarity } from './memory-engine/store.mjs'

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

/** 话题归一键：去空白/标点/符号后取前 16 字，用于快速话题去重 */
export function topicKey(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '')
    .slice(0, 16)
}

function normOfVector(vec) {
  if (!vec || !vec.length) return 0
  let s = 0
  for (let i = 0; i < vec.length; i += 1) s += vec[i] * vec[i]
  return Math.sqrt(s)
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
    foresights: [],   // { id, owner, text, triggerAt, source, status, createdAt, doneAt }
    ignoredStreak: 0,
    lastDriveAt: now(),
  }

  // 纯内存向量缓存，不膨胀 KV JSON 存储（key -> { vec, norm, at }）
  const historyVectors = new Map()

  function persist() {
    if (!store || typeof store.setKv !== 'function') return
    try {
      store.setKv(KV_KEY, {
        drives: { ...state.drives },
        goals: state.goals.slice(-40),
        observations: state.observations.slice(-120),
        history: state.history.slice(-60),
        foresights: state.foresights.slice(-40),
        ignoredStreak: Math.max(0, Number(state.ignoredStreak) || 0),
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
    if (Array.isArray(saved.foresights)) state.foresights = saved.foresights.slice(-40)
    if (Number.isFinite(Number(saved.ignoredStreak))) {
      state.ignoredStreak = Math.max(0, Math.min(10, Math.trunc(Number(saved.ignoredStreak))))
    }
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
        foresights: state.foresights.slice(-40),
        ignoredStreak: state.ignoredStreak,
        lastDriveAt: state.lastDriveAt,
      }
    },

    /** 启动冷启动保护：刚重启服务默认 30 分钟内不冲动秒发非紧急主动消息 */
    isColdStart(at = now()) {
      const ms = Math.max(0, Number(coldStartMs) || 0)
      return ms > 0 && (Number(at) - startedAt) < ms
    },

    /** 指数退避倍率（连续未回 0→1.0x, 1→1.5x, 2→2.25x, 3→3.38x, >=4→4.0x） */
    getBackoffMultiplier() {
      const n = Math.max(0, Number(state.ignoredStreak) || 0)
      if (n === 0) return 1.0
      return Number(Math.min(4.0, Math.pow(1.5, n)).toFixed(2))
    },

    recordIgnored() {
      state.ignoredStreak = Math.min(8, (Number(state.ignoredStreak) || 0) + 1)
      persist()
      return this.getBackoffMultiplier()
    },

    resetIgnored() {
      if (state.ignoredStreak > 0) {
        state.ignoredStreak = 0
        persist()
      }
      return 1.0
    },

    /** 预期承诺账本：登记前瞻关怀事件（如周三下午面试、周末看展） */
    addForesight({ text = '', triggerAt = 0, owner = 'owner', source = 'chat' } = {}) {
      const clean = String(text || '').trim().slice(0, 140)
      const trig = Number(triggerAt || 0)
      if (!clean || !(trig > 0)) return null
      const tk = topicKey(clean)
      const existing = state.foresights.find((f) => f.status === 'pending' && (topicKey(f.text) === tk || contentDiceSimilarity(f.text, clean) >= 0.72))
      if (existing) {
        existing.triggerAt = trig
        persist()
        return existing
      }
      const item = {
        id: `fs_${now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        owner: owner === 'self' ? 'self' : 'owner',
        text: clean,
        triggerAt: trig,
        source: String(source || 'chat').slice(0, 24),
        status: 'pending',
        createdAt: now(),
        doneAt: 0,
      }
      state.foresights.push(item)
      if (state.foresights.length > 40) state.foresights = state.foresights.slice(-40)
      persist()
      return item
    },

    listDueForesights(at = now()) {
      const t = Number(at)
      return state.foresights.filter((f) => f.status === 'pending' && Number(f.triggerAt || 0) <= t)
    },

    markForesightDone(id, at = now()) {
      const found = state.foresights.find((f) => f.id === id)
      if (!found) return false
      found.status = 'done'
      found.doneAt = Number(at)
      persist()
      return true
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

    /** 同步检查该话题是否在冷却期内（16 字归一键 + Dice >= 0.72 + 可选向量余弦 >= 0.80） */
    isTopicCooling(text, { vector = null, cosineThreshold = 0.80, diceThreshold = 0.72 } = {}) {
      const raw = String(text || '').trim()
      const tk = topicKey(raw)
      if (!tk) return false
      const t = now()
      const recent = state.history.filter(h => (t - Number(h.at || 0)) <= repeatMs)
      if (!recent.length) return false
      const qArr = vector && vector.length ? (vector instanceof Float32Array ? vector : Float32Array.from(vector)) : null
      const qNorm = qArr ? normOfVector(qArr) : 0

      for (const h of recent) {
        if (h.key === tk) return true
        if (h.text && raw.length >= 6 && contentDiceSimilarity(raw, h.text) >= diceThreshold) return true
        if (qArr && qNorm > 0) {
          const hv = historyVectors.get(h.key)
          if (hv && hv.vec.length === qArr.length && hv.norm > 0) {
            const sim = cosineSimilarity(qArr, qNorm, hv.vec, hv.norm)
            if (sim >= cosineThreshold) return true
          }
        }
      }
      return false
    },

    /** 异步语义冷却检查（自动调用 BGE embedder 判余弦 >= 0.80，失败平滑回退同步判定） */
    async isTopicCoolingSemantic(text, { embedFn = null, cosineThreshold = 0.80 } = {}) {
      if (this.isTopicCooling(text)) return true
      if (typeof embedFn !== 'function') return false
      try {
        const vec = await embedFn(String(text || '').trim())
        if (vec && vec.length) {
          return this.isTopicCooling(text, { vector: vec, cosineThreshold })
        }
      } catch {}
      return false
    },

    /** 从一组候选里按 置信度 × 驱动 挑选最优项（自动剔除冷却期内话题） */
    selectBest(candidates = []) {
      let best = null
      let bestScore = -1
      for (const c of candidates || []) {
        const rawTopic = String(c?.topic ?? c?.text ?? '')
        const tk = topicKey(rawTopic)
        if (rawTopic && this.isTopicCooling(rawTopic, { vector: c?.vector || null })) continue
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
    recordDispatch({ text = '', need = 'share', sent = true, vector = null } = {}) {
      const t = now()
      const tk = topicKey(text)
      const validNeed = PURPOSE_NEEDS.includes(need) ? need : 'share'
      if (tk) {
        state.history.push({ key: tk, need: validNeed, text: String(text).slice(0, 80), sent: Boolean(sent), at: t })
        if (state.history.length > 60) state.history = state.history.slice(-60)
        if (vector && vector.length) {
          const arr = vector instanceof Float32Array ? vector : Float32Array.from(vector)
          const norm = normOfVector(arr)
          if (norm > 0) {
            historyVectors.set(tk, { vec: arr, norm, at: t })
            if (historyVectors.size > 80) historyVectors.delete(historyVectors.keys().next().value)
          }
        }
      }
      // 投递后对应驱动自然回落，避免连续触发同类动机
      const cur = Number(state.drives[validNeed]) || 0.3
      state.drives[validNeed] = Math.max(DRIVE_MIN, Number((cur * (sent ? 0.55 : 0.75)).toFixed(4)))
      persist()
      return { key: tk, need: validNeed, drive: state.drives[validNeed] }
    },

    /**
     * 闭环反馈（借鉴 SurfCore kernel/purpose/index.js）：
     * - positive = true：主人回应了 → 目标置信度 +0.15 并标记 confirmed，重置忽略退避计数
     * - positive = false：主人未回 → 该旧话题置信度 -0.20 标 stale 并累加指数退避，
     *   但对应心理需求反向 +0.12（过段时间换新话题再来找主人）
     */
    feedback({ text = '', positive = true, need = '' } = {}) {
      const lastHist = state.history.at(-1)
      const tk = text ? topicKey(text) : (lastHist?.key || '')
      const targetNeed = PURPOSE_NEEDS.includes(need) ? need : (lastHist?.need || '')
      const goal = tk ? state.goals.find(g => g.topicKey === tk) : null
      if (positive) {
        state.ignoredStreak = 0
      } else {
        state.ignoredStreak = Math.min(8, (Number(state.ignoredStreak) || 0) + 1)
      }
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
      persist()
      return goal
    },
  }
}
