/**
 * 灵魂档案、抗洗脑门槛与习惯小本本（P40 Soul Profile / S41 抗洗脑演变门槛 / S42 习惯三元组）
 * ============================================================================
 * 原则：
 *   - P40 灵魂档案绝对不向 Prompt 注入任何数字，仅作程序行为调节参数
 *   - S41 核心人格/偏好演进须满足「>=3次独立经历 + 跨>=30天」防单次玩笑带偏
 *   - S42 习惯小本本（关系 / 适用条件 / 已知反例）仅在当前话头命中关键词时极轻注入
 */

import { randomUUID } from 'node:crypto'

const LEDGER_KV = 'persona_evolution_ledger_v1'
const HABITS_KV = 'habit_notebook_v1'

function clamp01(v, fallback = 0.5) {
  const n = Number(v)
  if (!Number.isFinite(n)) return fallback
  return Math.max(0, Math.min(1, n))
}

/* ============================================================================
 * 1. P40：灵魂程序化行为档案 (Soul Profile) — 铁律零 Prompt 注入
 * ========================================================================== */

export const DEFAULT_SOUL_PROFILE = {
  enabled: true,
  curiosity_rate: 0.45, // 探索/追问好奇度 (0..1)
  night_owl_level: 0.35, // 夜猫子系数 (0..1)
  poke_back_bias: 0.45, // 回戳与连戳积极度 (0..1)
  chattiness: 0.55, // 群聊活跃与气泡拆分倾向 (0..1)
  tease_playfulness: 0.50, // 群聊复读/打断玩心 (0..1)
  sticker_affinity: 0.45, // 表情包亲和度 (0..1)
}

export function sanitizeSoulProfile(raw = {}) {
  return {
    enabled: raw?.enabled !== false,
    curiosity_rate: clamp01(raw?.curiosity_rate, DEFAULT_SOUL_PROFILE.curiosity_rate),
    night_owl_level: clamp01(raw?.night_owl_level, DEFAULT_SOUL_PROFILE.night_owl_level),
    poke_back_bias: clamp01(raw?.poke_back_bias, DEFAULT_SOUL_PROFILE.poke_back_bias),
    chattiness: clamp01(raw?.chattiness, DEFAULT_SOUL_PROFILE.chattiness),
    tease_playfulness: clamp01(raw?.tease_playfulness, DEFAULT_SOUL_PROFILE.tease_playfulness),
    sticker_affinity: clamp01(raw?.sticker_affinity, DEFAULT_SOUL_PROFILE.sticker_affinity),
  }
}

/**
 * 将 Soul Profile 安全折算为运行时程序参数（绝不生成任何提示词）
 */
export function resolveSoulBehaviorKnobs(settings = {}) {
  const sp = sanitizeSoulProfile(settings?.soul_profile || {})
  const basePoke = Number(settings?.chat?.poke_back_probability ?? 0.4)
  const baseGroupProb = Number(settings?.onebot?.group_reply_probability ?? 0.72)
  const baseStickerPriv = Number(settings?.stickers?.private_probability ?? 0.45)

  if (!sp.enabled) {
    return {
      enabled: false,
      pokeBackProbability: basePoke,
      groupReplyProbability: baseGroupProb,
      stickerPrivateProbability: baseStickerPriv,
      groupRepeatProbability: 0.35,
      explorationChance: 0.25,
      nightEnergyDecayFactor: 1.0,
    }
  }

  return {
    enabled: true,
    pokeBackProbability: clamp01(basePoke * 0.5 + sp.poke_back_bias * 0.5, basePoke),
    groupReplyProbability: clamp01(baseGroupProb * (0.7 + sp.chattiness * 0.55), baseGroupProb),
    stickerPrivateProbability: clamp01(baseStickerPriv * (0.65 + sp.sticker_affinity * 0.7), baseStickerPriv),
    groupRepeatProbability: clamp01(0.15 + sp.tease_playfulness * 0.55, 0.4),
    explorationChance: clamp01(0.1 + sp.curiosity_rate * 0.5, 0.3),
    nightEnergyDecayFactor: Number((1.15 - sp.night_owl_level * 0.4).toFixed(3)),
  }
}

/* ============================================================================
 * 2. S41：核心偏好/人格“抗洗脑”演变门槛（>=3 次独立经历 + >=30 天）
 * ========================================================================== */

function normalizeProposalTheme(title = '', patch = '') {
  return `${title} ${patch}`
    .toLowerCase()
    .replace(/[\s，。！？,.!?:：;；"'“”‘’()（）\[\]]+/g, '')
    .slice(0, 28)
}

function themeBigrams(str = '') {
  const s = String(str || '').toLowerCase().replace(/[\s，。！？,.!?:：;；"'“”‘’()（）\[\]]+/g, '')
  const out = new Set()
  if (s.length < 2) {
    if (s) out.add(s)
    return out
  }
  for (let i = 0; i < s.length - 1; i++) out.add(s.slice(i, i + 2))
  return out
}

function bigramJaccard(a, b) {
  const sa = themeBigrams(a)
  const sb = themeBigrams(b)
  if (!sa.size || !sb.size) return 0
  let hit = 0
  for (const x of sa) if (sb.has(x)) hit++
  return hit / (sa.size + sb.size - hit)
}

export function createAntiBrainwashGate({ store = null, now = () => Date.now() } = {}) {
  let entries = []

  function load() {
    if (!store?.getKv) return
    try {
      const saved = store.getKv(LEDGER_KV, null)
      if (Array.isArray(saved?.entries)) entries = saved.entries
    } catch {}
  }

  function save() {
    if (!store?.setKv) return
    try {
      store.setKv(LEDGER_KV, { version: 1, updatedAt: now(), entries: entries.slice(0, 60) })
    } catch {}
  }

  load()

  return {
    /**
     * 记录一次人格/偏好演进证据，判断是否已跨过“抗洗脑”门槛。
     */
    evaluate({
      title = '',
      proposedPatch = '',
      evidence = [],
      sessionId = '',
      enabled = true,
      minOccurrences = 3,
      minSpanDays = 30,
      minGapHours = 6,
      nowMs = now(),
    } = {}) {
      if (!enabled) {
        return { allowed: true, bypassed: true, occurrences: 1, spanDays: 0, requiredOccurrences: minOccurrences, requiredDays: minSpanDays }
      }
      const key = normalizeProposalTheme(title, proposedPatch)
      if (!key) return { allowed: false, reason: '提案内容为空' }

      let entry = entries.find(e => e.key === key)
      if (!entry) {
        const probeText = `${title} ${proposedPatch}`.trim()
        let bestScore = 0
        for (const e of entries) {
          const score = Math.max(
            bigramJaccard(probeText, `${e.title || ''} ${e.proposedPatch || ''}`),
            bigramJaccard(title, e.title || '')
          )
          if (score >= 0.45 && score > bestScore) {
            bestScore = score
            entry = e
          }
        }
      }
      const quote = Array.isArray(evidence) && evidence[0] ? String(evidence[0]).slice(0, 80) : String(proposedPatch).slice(0, 80)
      if (!entry) {
        entry = {
          id: `abw_${randomUUID().slice(0, 8)}`,
          key,
          title: String(title || '偏好观察').slice(0, 30),
          proposedPatch: String(proposedPatch || '').slice(0, 180),
          firstSeenAt: nowMs,
          lastSeenAt: nowMs,
          occurrences: [{ at: nowMs, sessionId: String(sessionId || ''), quote }],
        }
        entries.unshift(entry)
      } else {
        const last = entry.occurrences[entry.occurrences.length - 1]
        const distinctEnough = !last
          || (nowMs - Number(last.at || 0)) >= minGapHours * 3600000
          || (sessionId && last.sessionId && sessionId !== last.sessionId)
        if (distinctEnough) {
          entry.occurrences.push({ at: nowMs, sessionId: String(sessionId || ''), quote })
          entry.occurrences = entry.occurrences.slice(-12)
        }
        entry.lastSeenAt = nowMs
        if (proposedPatch) entry.proposedPatch = String(proposedPatch).slice(0, 180)
      }
      save()

      const occCount = entry.occurrences.length
      const spanDays = Number(((nowMs - entry.firstSeenAt) / 86400000).toFixed(1))
      const allowed = occCount >= minOccurrences && spanDays >= minSpanDays
      return {
        allowed,
        entry,
        occurrences: occCount,
        spanDays,
        requiredOccurrences: minOccurrences,
        requiredDays: minSpanDays,
        reason: allowed
          ? '已通过长期独立证据验证'
          : `抗洗脑观察中（独立经历 ${occCount}/${minOccurrences} 次，跨度 ${spanDays}/${minSpanDays} 天）`,
      }
    },

    list(limit = 20) {
      const nowMs = now()
      return entries.slice(0, limit).map(e => ({
        ...e,
        occurrenceCount: e.occurrences?.length || 0,
        spanDays: Number(((nowMs - Number(e.firstSeenAt || nowMs)) / 86400000).toFixed(1)),
      }))
    },

    remove(id) {
      const before = entries.length
      entries = entries.filter(e => e.id !== id)
      if (entries.length !== before) {
        save()
        return true
      }
      return false
    },
  }
}

/* ============================================================================
 * 3. S42：“习惯小本本”三元组（关系 / 适用条件 / 已知反例）
 * ========================================================================== */

function extractKeywords(text) {
  const s = String(text || '').toLowerCase()
  const out = new Set()
  for (const w of s.match(/[a-z0-9_]{2,}/g) || []) out.add(w)
  for (const seg of s.match(/[\u4e00-\u9fa5]{2,}/g) || []) {
    if (seg.length <= 3) out.add(seg)
    else {
      for (let i = 0; i < seg.length - 1; i++) out.add(seg.slice(i, i + 2))
    }
  }
  return out
}

export function createHabitNotebook({ store = null, now = () => Date.now() } = {}) {
  let habits = []

  function load() {
    if (!store?.getKv) return
    try {
      const saved = store.getKv(HABITS_KV, null)
      if (Array.isArray(saved?.habits)) habits = saved.habits
    } catch {}
  }

  function save() {
    habits = habits.slice(0, 80)
    if (!store?.setKv) return
    try {
      store.setKv(HABITS_KV, { version: 1, updatedAt: now(), habits })
    } catch {}
  }

  load()

  return {
    upsert({ subject = '主人', relation = '', condition = '', counterexample = '' } = {}) {
      const sub = String(subject || '主人').trim().slice(0, 24)
      const rel = String(relation || '').trim().slice(0, 80)
      const cond = String(condition || '').trim().slice(0, 80)
      const anti = String(counterexample || '').trim().slice(0, 80)
      if (!rel) return { ok: false, error: '习惯/关系描述不能为空' }

      const key = `${sub.toLowerCase()}::${rel.toLowerCase()}`
      const nowMs = now()
      const existing = habits.find(h => `${h.subject.toLowerCase()}::${h.relation.toLowerCase()}` === key)
      if (existing) {
        if (cond) existing.condition = cond
        if (anti) existing.counterexample = anti
        existing.evidenceCount = (existing.evidenceCount || 1) + 1
        existing.updatedAt = nowMs
        save()
        return { ok: true, habit: existing, updated: true }
      }

      const item = {
        id: `hab_${randomUUID().slice(0, 8)}`,
        subject: sub,
        relation: rel,
        condition: cond,
        counterexample: anti,
        evidenceCount: 1,
        createdAt: nowMs,
        updatedAt: nowMs,
      }
      habits.unshift(item)
      save()
      return { ok: true, habit: item, updated: false }
    },

    remove(id) {
      const before = habits.length
      habits = habits.filter(h => h.id !== id)
      if (habits.length !== before) {
        save()
        return true
      }
      return false
    },

    list({ subject = '', limit = 50 } = {}) {
      const list = subject ? habits.filter(h => h.subject === subject) : habits
      return list.slice(0, limit)
    },

    /**
     * 0ms 词面命中检索：只有当前话头真的提到相关习惯或条件才输出极短提醒，平时 0 字符！
     */
    buildContextHint(queryText = '', { enabled = true, limit = 2, maxChars = 170 } = {}) {
      if (!enabled || !habits.length) return ''
      const qTokens = extractKeywords(queryText)
      if (!qTokens.size) return ''

      const scored = []
      const HABIT_COMMON_STOP = new Set(['时候', '喜欢', '晚上', '早上', '今天', '明天', '最近', '一般', '平时', '觉得', '没有', '不是', '这个', '那个'])
      for (const h of habits) {
        const hay = extractKeywords(`${h.relation} ${h.condition} ${h.counterexample}`)
        let overlap = 0
        let specificHit = false
        for (const t of qTokens) {
          if (hay.has(t)) {
            overlap++
            if (!HABIT_COMMON_STOP.has(t) && t.length >= 2) specificHit = true
          }
        }
        if (overlap >= 2 || (overlap === 1 && specificHit)) {
          scored.push({ h, score: overlap + Math.min(0.5, (h.evidenceCount || 1) * 0.1) })
        }
      }
      if (!scored.length) return ''
      scored.sort((a, b) => b.score - a.score)

      const lines = scored.slice(0, limit).map(({ h }) => {
        const parts = [`${h.subject}：${h.relation}`]
        if (h.condition) parts.push(`条件=${h.condition}`)
        if (h.counterexample) parts.push(`反例=${h.counterexample}`)
        return `- ${parts.join('｜')}`
      })
      const text = `【习惯小本本】\n${lines.join('\n')}`
      return text.length > maxChars ? `${text.slice(0, maxChars - 1)}…` : text
    },
  }
}
