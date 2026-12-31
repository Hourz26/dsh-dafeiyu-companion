/**
 * 三维连续情绪状态引擎（借鉴 AstrBot memory_companion emotion_state + private_companion affect_dynamics/reply_temperature）
 * ============================================================================
 * 零 LLM 成本、按真实时间半衰期自然消退 + SQLite 持久化：
 *   - valence（愉悦度 -1.0 ~ +1.0，半衰期 3 小时，单轮限幅防抽风）
 *   - arousal（唤醒度 0.0 ~ 1.0，半衰期 2 小时）
 *   - unfinished（未结心事/挂念 0.0 ~ 1.0，半衰期 12 小时）
 *   - 真诚道歉 / 哄人平滑修复因子：委屈态下 1~3 轮真实软化
 *   - 四档回复温度投影（guarded | neutral | warm | close），中性返回空串（+0 字）
 */

const KV_KEY = 'emotion_state_v1'

const HALF_LIFE_MS = Object.freeze({
  valence: 3 * 3600 * 1000,
  arousal: 2 * 3600 * 1000,
  unfinished: 12 * 3600 * 1000,
})

const MAX_VALENCE_STEP = 0.35

const WARM_RE = /(?:开心|喜欢|爱你|抱抱|贴贴|哈哈|太好了|真棒|谢谢|夸夸|感动|可爱|想你|么么|辛苦啦)/g
const UPSET_RE = /(?:烦死|讨厌|滚|闭嘴|生气|气死|无语|委屈|难过|崩溃|焦虑|失眠|好累|压力|破防)/g
const NEGATED_WARM_RE = /(?:不|没|没有|不太|并不|一点都不|算不上|才不|毫不|怎么会)\s*(?:开心|高兴|喜欢|爱)/
const NEGATION_PREFIX_RE = /(?:不|没|没有|别|不要|并不|不太|一点都不|算不上|并非|才不|毫不|怎么会|不算)\s*$/
const EXCITED_RE = /([!！]{2,}|卧槽|绝了|太爽|冲啊|哇塞|急死|救命)/
const APOLOGY_RE = /(?:对不起|抱歉|我错了|别生气|是我不好|原谅我|不该那样)/
const SOOTHE_RE = /(?:摸摸|乖啦|抱抱|别难过|哄哄|请你吃|给你买|消消气|顺顺毛)/
const UNFINISHED_RE = /(?:明天|待会儿|晚点|回头|等一下|下次|记得|别忘|面试|考试|答辩|看病|出差|答应|说好了)/
const RESOLVED_RE = /(?:搞定了|结束了|顺利|没事了|已经好了|考完了|面完了|放心吧)/

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))

/** 跳过被前导否定词反转的匹配（例如“我不开心”不触发 WARM_RE，“别生气”不触发 UPSET_RE） */
function hasNonNegatedMatch(text, globalRe) {
  globalRe.lastIndex = 0
  let m
  while ((m = globalRe.exec(text)) !== null) {
    const before = text.slice(Math.max(0, m.index - 5), m.index)
    if (!NEGATION_PREFIX_RE.test(before)) return true
  }
  return false
}

export function createEmotionState({ store = null, now = () => Date.now() } = {}) {
  const state = {
    valence: 0,
    arousal: 0.15,
    unfinished: 0,
    unfinishedTopic: '',
    updatedAt: now(),
  }
  let lastPersistedAt = 0

  function persist(force = false) {
    if (!store || typeof store.setKv !== 'function') return
    const t = now()
    if (!force && lastPersistedAt && (t - lastPersistedAt) < 60000) return
    lastPersistedAt = t
    try {
      store.setKv(KV_KEY, {
        valence: Number(state.valence.toFixed(4)),
        arousal: Number(state.arousal.toFixed(4)),
        unfinished: Number(state.unfinished.toFixed(4)),
        unfinishedTopic: state.unfinishedTopic,
        updatedAt: state.updatedAt,
      })
    } catch {}
  }

  function restore(saved) {
    if (!saved || typeof saved !== 'object') return
    if (Number.isFinite(Number(saved.valence))) state.valence = clamp(Number(saved.valence), -1, 1)
    if (Number.isFinite(Number(saved.arousal))) state.arousal = clamp(Number(saved.arousal), 0, 1)
    if (Number.isFinite(Number(saved.unfinished))) state.unfinished = clamp(Number(saved.unfinished), 0, 1)
    if (typeof saved.unfinishedTopic === 'string') state.unfinishedTopic = saved.unfinishedTopic.slice(0, 40)
    if (Number.isFinite(Number(saved.updatedAt)) && Number(saved.updatedAt) > 0) {
      state.updatedAt = Number(saved.updatedAt)
    }
  }

  if (store && typeof store.getKv === 'function') {
    try { restore(store.getKv(KV_KEY, null)) } catch {}
  }

  function decayTo(at = now()) {
    const t = Number(at) || now()
    const elapsed = Math.max(0, t - state.updatedAt)
    if (elapsed > 0) {
      state.valence *= Math.pow(0.5, elapsed / HALF_LIFE_MS.valence)
      state.arousal *= Math.pow(0.5, elapsed / HALF_LIFE_MS.arousal)
      state.unfinished *= Math.pow(0.5, elapsed / HALF_LIFE_MS.unfinished)
      if (Math.abs(state.valence) < 0.02) state.valence = 0
      if (state.arousal < 0.05) state.arousal = 0.05
      if (state.unfinished < 0.08) {
        state.unfinished = 0
        state.unfinishedTopic = ''
      }
      state.updatedAt = t
    }
    return state
  }

  function temperatureOf(s) {
    if (s.valence <= -0.35) return 'guarded'
    if (s.valence >= 0.65) return 'close'
    if (s.valence >= 0.35) return 'warm'
    return 'neutral'
  }

  function moodLabelOf(s) {
    if (s.unfinished >= 0.45) return '心头有挂念的事'
    if (s.valence >= 0.4) return s.arousal >= 0.55 ? '兴致勃勃很开心' : '心情暖暖的很放松'
    if (s.valence <= -0.35) return s.arousal >= 0.55 ? '有点闹情绪或替对方着急' : '有点低落想安安静静陪着'
    return '平和'
  }

  return {
    restore,

    snapshot(at = now()) {
      const s = decayTo(at)
      return {
        valence: Number(s.valence.toFixed(3)),
        arousal: Number(s.arousal.toFixed(3)),
        unfinished: Number(s.unfinished.toFixed(3)),
        unfinishedTopic: s.unfinishedTopic,
        temperature: temperatureOf(s),
        moodLabel: moodLabelOf(s),
        updatedAt: s.updatedAt,
      }
    },

    observeEvent({ text = '', isOwner = false, scope = 'private', at = now() } = {}) {
      const s = decayTo(at)
      const msg = String(text || '').trim()
      if (!msg) return this.snapshot(at)
      const isGroupScope = String(scope || '').startsWith('group:')
      const prevV = s.valence
      const prevA = s.arousal
      const prevU = s.unfinished
      const prevTopic = s.unfinishedTopic
      const weight = isOwner ? 1.0 : (isGroupScope ? 0.35 : 0.55)

      let valenceDelta = 0
      if (hasNonNegatedMatch(msg, WARM_RE)) {
        valenceDelta += 0.30 * weight
        s.arousal = clamp(s.arousal + 0.16 * weight, 0, 1)
      } else if (NEGATED_WARM_RE.test(msg)) {
        valenceDelta -= 0.22 * weight
        s.arousal = clamp(s.arousal + 0.10 * weight, 0, 1)
      }
      if (hasNonNegatedMatch(msg, UPSET_RE)) {
        valenceDelta -= 0.34 * weight
        s.arousal = clamp(s.arousal + 0.20 * weight, 0, 1)
      }
      // 委屈/低落态下，真诚道歉或安抚哄人触发平滑修复（1~3 轮真实揉散）
      if (s.valence < -0.08) {
        if (APOLOGY_RE.test(msg)) {
          valenceDelta += 0.35 * weight
          s.arousal = clamp(s.arousal - 0.10, 0.05, 1)
        } else if (SOOTHE_RE.test(msg)) {
          valenceDelta += 0.25 * weight
          s.arousal = clamp(s.arousal - 0.08, 0.05, 1)
        }
      }

      if (valenceDelta !== 0) {
        const bounded = clamp(valenceDelta, -MAX_VALENCE_STEP, MAX_VALENCE_STEP)
        s.valence = clamp(s.valence + bounded, -1, 1)
      }

      if (EXCITED_RE.test(msg)) {
        s.arousal = clamp(s.arousal + 0.24 * weight, 0, 1)
      }
      // 群聊路人发言绝不覆写主人私聊挂念心事（unfinishedTopic）
      if (!isGroupScope || isOwner) {
        if (UNFINISHED_RE.test(msg)) {
          s.unfinished = clamp(s.unfinished + 0.45 * weight, 0, 1)
          s.unfinishedTopic = msg.slice(0, 32)
        } else if (RESOLVED_RE.test(msg) && s.unfinished > 0) {
          s.unfinished = 0
          s.unfinishedTopic = ''
          s.valence = clamp(s.valence + 0.18 * weight, -1, 1)
        }
      }

      const changed = Math.abs(s.valence - prevV) >= 0.01 || Math.abs(s.arousal - prevA) >= 0.01 || Math.abs(s.unfinished - prevU) >= 0.01 || s.unfinishedTopic !== prevTopic
      if (changed) persist(true)
      else persist(false)
      return this.snapshot(at)
    },

    /** 仅在情绪显著偏离中性或有挂念时输出极简状态底色（只说心情，不强行规定客气语气）；中性返回空串（+0 字） */
    buildPromptLine(at = now()) {
      const snap = this.snapshot(at)
      if (snap.unfinished >= 0.42 && snap.unfinishedTopic) {
        return `心里还挂着「${snap.unfinishedTopic.slice(0, 20)}」这事`
      }
      if (snap.temperature === 'guarded' || snap.temperature === 'close' || snap.temperature === 'warm') {
        return `这会儿心情：${snap.moodLabel}`
      }
      return ''
    },

    /** 情绪联动记忆检索微调（±0.05 以内，绝不压过语义相关度） */
    scoreMemoryBonus(item, at = now()) {
      const snap = this.snapshot(at)
      const type = String(item?.memoryType || item?.memory_type || '')
      const content = String(item?.content || '')
      let bonus = 0
      if (snap.unfinished >= 0.35) {
        if (type === 'plan') bonus += 0.04
        if (snap.unfinishedTopic && content.includes(snap.unfinishedTopic.slice(0, 6))) bonus += 0.03
      }
      if (snap.valence <= -0.35 && type === 'meme') {
        bonus -= 0.03 // 情绪低落时轻微压低纯搞笑梗，避免不合时宜地玩梗
      }
      if (snap.valence >= 0.35 && (type === 'episode' || type === 'preference')) {
        bonus += 0.02
      }
      return Math.max(-0.05, Math.min(0.05, Number(bonus.toFixed(4))))
    },
  }
}
