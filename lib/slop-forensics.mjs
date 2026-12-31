/**
 * 数据化鱼八股自动挖掘器（借鉴 slop-forensics + Humanizer-zh）
 * ============================================================================
 * 零 LLM 统计扫描最近回复历史（私聊 / 群聊 / 贴吧），自动揪出高频复读的口头禅、
 * 固定开头起手式、句尾收尾套话与高频 AI 腔短语，输出可落盘的诊断报告与极简纠偏提示。
 */

const HARMLESS_STOP = new Set([
  '哈哈哈', '哈哈哈哈', '什么东西', '不知道', '差不多', '有没有', '为什么', '的时候', '一下子',
  '其实我', '我觉得', '我也是', '你也是', '怎么说', '是不是', '应该吧', '还可以', '还可以吧',
])

function cleanUtterance(raw = '') {
  return String(raw || '')
    .replace(/^\[语音\]\s*/, '')
    .replace(/\[(?:图片|表情|语音)[^\]]*\]/g, '')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function extractCjkPhrases(text = '', minLen = 3, maxLen = 6) {
  const segs = String(text || '').match(/[\u4e00-\u9fa5]{3,}/g) || []
  const set = new Set()
  for (const seg of segs) {
    const cap = Math.min(seg.length, 28)
    for (let len = minLen; len <= maxLen; len += 1) {
      for (let i = 0; i <= cap - len; i += 1) {
        const p = seg.slice(i, i + len)
        if (!HARMLESS_STOP.has(p)) set.add(p)
      }
    }
  }
  return set
}

/**
 * 分析一批近期发言，自动挖掘超标复读短语与开/结尾套话。
 */
export function analyzeSlopForensics(utterances = [], {
  minSamples = 6,
  minRatio = 0.25,
  minCount = 3,
} = {}) {
  const cleaned = (utterances || []).map(cleanUtterance).filter((s) => s.length >= 6)
  const total = cleaned.length
  if (total < minSamples) {
    return {
      ok: true,
      sampleCount: total,
      slopScore: 0,
      overusedPhrases: [],
      repeatedOpeners: [],
      antiSlopHint: '',
    }
  }

  const phraseDocs = new Map()
  const openerDocs = new Map()

  for (const line of cleaned) {
    const phrases = extractCjkPhrases(line, 3, 6)
    for (const p of phrases) {
      phraseDocs.set(p, (phraseDocs.get(p) || 0) + 1)
    }
    const openerMatch = /^([\u4e00-\u9fa5]{2,5})/.exec(line)
    if (openerMatch) {
      const head = openerMatch[1]
      const seenHead = new Set()
      for (let l = 2; l <= Math.min(4, head.length); l++) {
        const sub = head.slice(0, l)
        if (!HARMLESS_STOP.has(sub) && !seenHead.has(sub)) {
          seenHead.add(sub)
          openerDocs.set(sub, (openerDocs.get(sub) || 0) + 1)
        }
      }
    }
  }

  // 过滤出达到最小次数且占比超标的高频短语，并合并被更长短语包含的子串
  const rawOverused = Array.from(phraseDocs.entries())
    .map(([phrase, count]) => ({ phrase, count, ratio: Number((count / total).toFixed(3)) }))
    .filter((x) => x.count >= minCount && x.ratio >= minRatio)
    .sort((a, b) => (b.count - a.count) || (b.phrase.length - a.phrase.length))

  const overusedPhrases = []
  for (const cand of rawOverused) {
    const subsumed = overusedPhrases.some(
      (kept) => kept.phrase.includes(cand.phrase) && kept.count >= cand.count * 0.8
    )
    if (!subsumed) overusedPhrases.push(cand)
    if (overusedPhrases.length >= 8) break
  }

  const rawOpeners = Array.from(openerDocs.entries())
    .map(([opener, count]) => ({ opener, count, ratio: Number((count / total).toFixed(3)) }))
    .filter((x) => x.count >= minCount && x.ratio >= minRatio)
    .sort((a, b) => (b.count - a.count) || (b.opener.length - a.opener.length))

  const repeatedOpeners = []
  for (const cand of rawOpeners) {
    const subsumed = repeatedOpeners.some(
      (kept) => (kept.opener.startsWith(cand.opener) || cand.opener.startsWith(kept.opener)) && kept.count >= cand.count * 0.85
    )
    if (!subsumed) repeatedOpeners.push(cand)
    if (repeatedOpeners.length >= 5) break
  }

  const maxRatio = Math.max(
    overusedPhrases[0]?.ratio || 0,
    repeatedOpeners[0]?.ratio || 0
  )
  const slopScore = Math.min(100, Math.round(overusedPhrases.length * 10 + repeatedOpeners.length * 8 + maxRatio * 45))

  const banList = Array.from(
    new Set([
      ...overusedPhrases.slice(0, 3).map((x) => x.phrase),
      ...repeatedOpeners.slice(0, 2).map((x) => x.opener),
    ])
  ).slice(0, 4)

  const antiSlopHint = banList.length
    ? `最近连着高频用到「${banList.join(' / ')}」，这几轮换换说法别复读。`
    : ''

  return {
    ok: true,
    sampleCount: total,
    slopScore,
    overusedPhrases,
    repeatedOpeners,
    antiSlopHint,
  }
}
