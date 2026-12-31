/**
 * 18 类中文情绪词典 + 对称邻近矩阵（借鉴 SurfCore kernel/sticker/semantics.js）
 * ============================================================================
 * 零 LLM 成本的表情包语义兜底与排序微调：
 *   1. 18 类标准中文情绪 + 丰富口语/颜文字/类别同义词映射
 *   2. 严格对称的邻近情绪矩阵（精确命中 = 1.0，对称邻近 = 0.45，未命中 = 0）
 *   3. 已知情绪 vs 未知情绪严格区分，绝不硬凑无关表情
 *   4. 使用频次温和衰减（usagePenalty），防止连发同一张表情包复读
 */

export const STICKER_EMOTIONS = Object.freeze([
  '开心', '骄傲', '害羞', '喜爱', '撒娇', '感动',
  '调皮', '委屈', '难过', '焦虑', '生气', '傲娇',
  '无语', '震惊', '疑惑', '疲惫', '吃瓜', '吐槽',
])

const ALIAS_TO_CANONICAL = Object.freeze({
  // 开心
  开心: '开心', 高兴: '开心', 快乐: '开心', 哈哈: '开心', 欢呼: '开心', 庆祝: '开心', 愉快: '开心', 耶: '开心', happy: '开心', joy: '开心', celebrate: '开心', praise: '开心',
  // 骄傲
  骄傲: '骄傲', 得意: '骄傲', 厉害: '骄傲', 夸夸: '骄傲', 叉腰: '骄傲', 自信: '骄傲', 牛: '骄傲', proud: '骄傲',
  // 害羞
  害羞: '害羞', 脸红: '害羞', 不好意思: '害羞', 羞涩: '害羞', 社恐: '害羞', shy: '害羞', blush: '害羞',
  // 喜爱
  喜爱: '喜爱', 喜欢: '喜爱', 爱你: '喜爱', 比心: '喜爱', 贴贴: '喜爱', 抱抱: '喜爱', 亲亲: '喜爱', 暖心: '喜爱', love: '喜爱', affection: '喜爱', comfort: '喜爱', encourage: '喜爱',
  // 撒娇
  撒娇: '撒娇', 卖萌: '撒娇', 蹭蹭: '撒娇', 哼唧: '撒娇', 求抱: '撒娇', 想要: '撒娇', cute: '撒娇',
  // 感动
  感动: '感动', 谢谢: '感动', 泪目: '感动', 感谢: '感动', 暖: '感动', touched: '感动', thanks: '感动',
  // 调皮
  调皮: '调皮', 坏笑: '调皮', 搞怪: '调皮', 整活: '调皮', 偷笑: '调皮', 滑稽: '调皮', 嘿嘿: '调皮', teasing: '调皮', funny: '调皮',
  // 委屈
  委屈: '委屈', 呜呜: '委屈', 哭哭: '委屈', 可怜: '委屈', 道歉: '委屈', 对不起: '委屈', 错了: '委屈', apology: '委屈',
  // 难过
  难过: '难过', 伤心: '难过', 失落: '难过', 抑郁: '难过', 心碎: '难过', 崩溃: '难过', 叹气: '难过', sad: '难过', cry: '难过',
  // 焦虑
  焦虑: '焦虑', 紧张: '焦虑', 慌: '焦虑', 急了: '焦虑', 害怕: '焦虑', 救命: '焦虑', 压力: '焦虑', anxious: '焦虑', panic: '焦虑',
  // 生气
  生气: '生气', 愤怒: '生气', 气死: '生气', 炸毛: '生气', 恼火: '生气', 烦死: '生气', angry: '生气', rage: '生气',
  // 傲娇
  傲娇: '傲娇', 哼: '傲娇', 才不是: '傲娇', 切: '傲娇', 别管我: '傲娇', tsundere: '傲娇',
  // 无语
  无语: '无语', 汗颜: '无语', 流汗: '无语', 沉默: '无语', 麻了: '无语', 地铁老人: '无语', speechless: '无语',
  // 震惊
  震惊: '震惊', 惊讶: '震惊', 卧槽: '震惊', 啊这: '震惊', 离谱: '震惊', 吓死: '震惊', surprised: '震惊', shock: '震惊',
  // 疑惑
  疑惑: '疑惑', 问号: '疑惑', 懵: '疑惑', 啥: '疑惑', 困惑: '疑惑', 不懂: '疑惑', confused: '疑惑', question: '疑惑',
  // 疲惫
  疲惫: '疲惫', 好累: '疲惫', 困了: '疲惫', 晚安: '疲惫', 睡觉: '疲惫', 摆烂: '疲惫', 摸鱼: '疲惫', 躺平: '疲惫', sleep: '疲惫', tired: '疲惫',
  // 吃瓜
  吃瓜: '吃瓜', 围观: '吃瓜', 看戏: '吃瓜', 干饭: '吃瓜', 好吃: '吃瓜', 炫饭: '吃瓜', food: '吃瓜', eat: '吃瓜',
  // 吐槽
  吐槽: '吐槽', 阴阳: '吐槽', 嘲讽: '吐槽', 笑死: '吐槽', 逆天: '吐槽', 典: '吐槽', 急: '吐槽', work: '吐槽', money: '吐槽',
})

const RAW_NEIGHBOR_PAIRS = [
  ['开心', '骄傲'], ['开心', '喜爱'], ['开心', '感动'], ['开心', '调皮'],
  ['骄傲', '傲娇'], ['骄傲', '调皮'],
  ['害羞', '喜爱'], ['害羞', '撒娇'], ['害羞', '傲娇'],
  ['喜爱', '撒娇'], ['喜爱', '感动'],
  ['撒娇', '委屈'], ['撒娇', '傲娇'],
  ['委屈', '难过'], ['委屈', '傲娇'],
  ['难过', '疲惫'], ['难过', '焦虑'],
  ['焦虑', '震惊'], ['焦虑', '疲惫'],
  ['生气', '傲娇'], ['生气', '无语'], ['生气', '吐槽'],
  ['无语', '吐槽'], ['无语', '疑惑'], ['无语', '疲惫'],
  ['震惊', '疑惑'], ['震惊', '吃瓜'],
  ['调皮', '吐槽'], ['调皮', '吃瓜'],
  ['吃瓜', '吐槽'],
]

// 构造严格对称的邻接表
const NEIGHBOR_MAP = (() => {
  const m = new Map()
  for (const e of STICKER_EMOTIONS) m.set(e, new Set())
  for (const [a, b] of RAW_NEIGHBOR_PAIRS) {
    m.get(a)?.add(b)
    m.get(b)?.add(a)
  }
  return m
})()

export const NEIGHBOR_SCORE = 0.45

const ASCII_WORD_RE = /^[a-z]+$/
const ALIAS_MATCHERS = Object.entries(ALIAS_TO_CANONICAL).map(([alias, canon]) => ({
  alias,
  canon,
  isAscii: ASCII_WORD_RE.test(alias),
  re: ASCII_WORD_RE.test(alias) ? new RegExp(`(?<![a-z])${alias}(?![a-z])`, 'i') : null,
}))

export function canonicalizeEmotion(input) {
  const s = String(input || '').trim().toLowerCase()
  if (!s) return ''
  if (ALIAS_TO_CANONICAL[s]) return ALIAS_TO_CANONICAL[s]
  for (const { alias, canon, re } of ALIAS_MATCHERS) {
    if (re ? re.test(s) : s.includes(alias)) return canon
  }
  return ''
}

export function detectEmotionFromText(text) {
  const s = String(text || '').trim().toLowerCase()
  if (!s) return ''
  const hits = new Map()
  for (const { alias, canon, re } of ALIAS_MATCHERS) {
    if (alias.length < 2 && !/[哼切懵啥急典牛耶暖慌]/.test(alias)) continue
    if (re ? re.test(s) : s.includes(alias)) {
      hits.set(canon, (hits.get(canon) || 0) + (alias.length >= 2 ? 2 : 1))
    }
  }
  let best = ''
  let bestScore = 0
  for (const [canon, sc] of hits.entries()) {
    if (sc > bestScore) {
      bestScore = sc
      best = canon
    }
  }
  return best
}

export function emotionSimilarity(a, b) {
  const ca = canonicalizeEmotion(a)
  const cb = canonicalizeEmotion(b)
  if (!ca || !cb) return 0
  if (ca === cb) return 1.0
  if (NEIGHBOR_MAP.get(ca)?.has(cb)) return NEIGHBOR_SCORE
  return 0
}

export function getEmotionNeighbors(emotion) {
  const c = canonicalizeEmotion(emotion)
  if (!c) return []
  return Array.from(NEIGHBOR_MAP.get(c) || [])
}

/**
 * 计算单张表情与目标情绪/原话的语义匹配度（0 ~ 1.0）
 */
export function scoreStickerSemantics({ queryEmotion = '', queryText = '', row = {} } = {}) {
  const explicit = String(queryEmotion || '').trim()
  const target = explicit ? canonicalizeEmotion(explicit) : detectEmotionFromText(queryText)
  if (!target) {
    return { targetEmotion: '', known: !explicit, score: 0 }
  }
  const rowCandidates = [
    canonicalizeEmotion(row.emotion),
    canonicalizeEmotion(row.category),
    detectEmotionFromText(`${row.tags || ''} ${row.use_when || ''} ${row.name || ''}`),
  ].filter(Boolean)

  let best = 0
  for (const rc of rowCandidates) {
    const sim = emotionSimilarity(target, rc)
    if (sim > best) best = sim
  }
  return { targetEmotion: target, known: true, score: best }
}

/** 温和的使用频次衰减（防表情包复读机，封顶 0.22） */
export function stickerUsagePenalty(useCount = 0) {
  const n = Math.max(0, Number(useCount) || 0)
  return Math.min(0.22, Number((n * 0.012).toFixed(4)))
}
