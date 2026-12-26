/**
 * 记忆重要度启发式初筛（借鉴 SurfCore kernel/memory/scoring.js）
 * ============================================================================
 * 零 LLM 成本纯函数，对一轮对话给出 0~100 的重要度分值：
 *   - 重点捕捉：主人身份、情绪词、承诺/约定词、矛盾/改口词、带图媒体、过短惩罚
 *   - 用于记忆写入/提炼前的优先级判断，不往主聊天提示词增加任何字符
 */

export const MEMORY_SCORE_WEIGHTS = Object.freeze({
  base: 8,
  ownerPrivate: 42,
  ownerGroup: 32,
  direct: 8,
  emotionMax: 24,
  firstTime: 30,
  promise: 16,
  contradiction: 14,
  self: 5,
  media: 6,
  shortPenalty: -12,
})

const EMOTION_RE = /([!！]{2,}|哈哈|嘿嘿|呜|哭|气死|开心|难过|喜欢|讨厌|太好了|烦|怕|惊|感动|委屈)/g
const PROMISE_RE = /(约|答应|说好|见面|周末|明天|下周|记得|一定|别忘|下次|保证)/
const CONTRADICTION_RE = /(但是|可是|不过|其实|改口|不是这样|说错了|换了|不吃了|不想)/
const SELF_RE = /(你|你自己|大肥鱼|小鲸鱼)/

function clamp(n) {
  return Math.max(0, Math.min(100, Math.round(n)))
}

/**
 * 评估单轮发言的重要度（0~100）
 * @param {object} input
 * @returns {{ score:number, signals:string[] }}
 */
export function scoreTurnImportance({
  text = '',
  isOwner = false,
  isPrivate = true,
  isDirect = false,
  hasMedia = false,
  isFirstTime = false,
  pinned = false,
  channelHint = 8,
} = {}) {
  if (pinned) return { score: 100, signals: ['pinned'] }
  const s = String(text ?? '').trim()
  let score = MEMORY_SCORE_WEIGHTS.base
  const signals = []

  if (isOwner) {
    score += isPrivate ? MEMORY_SCORE_WEIGHTS.ownerPrivate : MEMORY_SCORE_WEIGHTS.ownerGroup
    signals.push(isPrivate ? 'owner_private' : 'owner_group')
  }
  if (isDirect) {
    score += MEMORY_SCORE_WEIGHTS.direct
    signals.push('direct')
  }

  const emotions = (s.match(EMOTION_RE) ?? []).length
  if (emotions > 0) {
    score += Math.min(MEMORY_SCORE_WEIGHTS.emotionMax, emotions * 8)
    signals.push('emotion')
  }

  if (PROMISE_RE.test(s)) {
    score += MEMORY_SCORE_WEIGHTS.promise
    signals.push('promise')
  }
  if (CONTRADICTION_RE.test(s)) {
    score += MEMORY_SCORE_WEIGHTS.contradiction
    signals.push('contradiction')
  }
  if (SELF_RE.test(s)) {
    score += MEMORY_SCORE_WEIGHTS.self
    signals.push('self')
  }
  if (hasMedia) {
    score += MEMORY_SCORE_WEIGHTS.media
    signals.push('media')
  }
  if (isFirstTime) {
    score += MEMORY_SCORE_WEIGHTS.firstTime
    signals.push('first_time')
  }
  if (s.length > 0 && s.length < 8) {
    score += MEMORY_SCORE_WEIGHTS.shortPenalty
    signals.push('short_penalty')
  }

  const hint = Number(channelHint)
  if (Number.isFinite(hint) && hint > MEMORY_SCORE_WEIGHTS.base) {
    score += hint - MEMORY_SCORE_WEIGHTS.base
    signals.push('channel_hint')
  }

  return { score: clamp(score), signals }
}
