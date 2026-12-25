/**
 * 鱼八股碰撞拦截器（借鉴 dsh-yubagu 的 hard + s01~s06 形态筛查与“整句退回重说”铁律）
 * - 纯规则 0ms 碰撞，不消耗额外 Token
 * - 命中时不简单替词，而是整句退回给模型重说一次（最多 1 次，零死循环风险）
 */

export const YUBAGU_HARD_PHRASES = [
  // 经典 AI 共情/托举套话
  '我接住了', '我托住', '我听着呢', '你不用逞强', '别急着坚强', '我懂你',
  '你已经很努力了', '这不是你的错', '先抱抱你', '摸到你现在的情绪',
  '不让这些话掉在地上', '不会让这些话掉在地上', '我听见了，不只是听到了',
  '作为AI', '作为一个AI', '作为人工智能', '总而言之', '综上所述', '值得一提的是',
  // DeepSeek v4.1 Flash 高频“鱼八股”评委/认领腔
  '这话我接', '这句我接', '这条我认', '这个我认', '这话我认',
  '本鱼才不认', '本鱼不认', '我不认', '才不认',
  '这话我收下', '这句我收下', '图我收下了', '我收下了', '这话我记下', '我记下了', '我接下了',
  '这话挺实在', '这句话很实在', '这话很实在', '这话实在', '这句挺实在', '说得太实在',
  '这个说法好', '这说法挺好', '这说法好', '这话有点重', '这句有点重',
  '这话在理', '接得漂亮', '接得真好', '份量很重', '分量很重',
]

export const YUBAGU_SHAPE_RULES = [
  {
    id: 's01',
    name: '打分',
    retry: true,
    pattern: /(?:这话|这句|这句话|这说法|这观点|你这句|你说的|楼主这句).{0,6}(?:挺|很|太|真|确实)?(?:实在|在理|通透|到位|精准|漂亮|稳|戳心|扎心|绝了|好|对|准)|[，,。\n]\s*这话(?:倒是|说得|说的|听着|没毛病|不假|确实|挺|真|也)/g,
    question: '我是在回对方聊的事，还是在用“，这话...”给对方说的话当评委打分？',
  },
  {
    id: 's02',
    name: '比轻重',
    retry: true,
    pattern: /(?:这话|这句|这说法).{0,6}(?:有点重|太重|够重|偏重|比刚才|比之前|分量|份量)/g,
    question: '对方问过轻重对比吗？没问就别评。',
  },
  {
    id: 's03',
    name: '在场宣告',
    retry: true,
    pattern: /(?:我一直都在|我在这儿呢|今晚我替你守着|不会掉线|你的停顿我也|空白先不补全)/g,
    question: '删掉这句对方也不会以为我走了，别宣告在场。',
  },
  {
    id: 's04',
    name: '报接球',
    retry: true,
    pattern: /(?:这话|这句|这条|这球|这笔账).{0,4}(?:我接|我认|我不认|收下了|接住|托住|记下了|听见了)|(?:^|[，,。\n\s])我记下了(?:[，,。!！\n\s]|$)|(?:^|[，,。\n])[^，,。\n]{1,12}(?:我认|我不认|才不认|，认了|,认了|我收下了)(?:[，,。!！\n]|$)/g,
    question: '别用“XX我认/我不认/才不认/我收下了/我记下了”这种评委认领腔，直接接梗或吐槽。',
  },
  {
    id: 's05',
    name: '自竖靶子',
    retry: false, // 仅在闲聊/贴吧场景触发重说，严肃技术解释允许正常对比
    retryInCasual: true,
    pattern: /不是[^，,。!！?\n]{2,14}[，,]\s*而是/g,
    question: '「不是X，而是Y」里的 X 是自己编出来打的吗？直接说事实。',
  },
  {
    id: 's06',
    name: '讨签字',
    retry: false, // 软提醒，避免误伤正常反问
    pattern: /(?:你认吗|你说呢|你觉得呢)[?？]?\s*$/g,
    question: '这问句是真想知道，还是怕自己站不住讨点头？',
  },
]

export const YUBAGU_SUBTLE_RULES = [
  {
    id: 's07',
    name: '造作动词',
    retryInTieba: false,
    pattern: /(?:啃了一半|啃不动|硬啃|啃完(?:这|那)?|攥着|揣着|咽回去|揉进|裹着|砸进|蹲守半天|翻来覆去地)/g,
    question: '真人日常聊天会用“啃了一半/攥着/咽回去”这种书面比喻动词吗？换最普通的日常大白话。',
  },
  {
    id: 's08',
    name: '劝诫套话',
    retryInTieba: true,
    pattern: /(?:别硬撑|别硬扛|别太勉强|别勉强自己|先歇会儿|先喘口气|好好歇着|照顾好自己|放过自己|对自己好点|慢慢来不急|先放一放|别太逼自己|别把自己逼太紧)/g,
    question: '别当客服/爹味哄人说“别硬撑/照顾好自己”，直接顺着对方聊具体事。',
  },
  {
    id: 's09',
    name: '总结盖章',
    retryInTieba: true,
    pattern: /(?:这波(?:确实|纯|血|真|挺)?(?:赚|香|稳|不亏|值)|确实(?:赚|稳|香|值|在理)|稳赚不赔|纯赚不亏|说白了就是|说到底还是|归根结底|总体来说|属于是.{0,6}了)/g,
    question: '别像写结语一样给对方盖章说“这波确实赚/说到底”，直接抛自己的反应或经历。',
  },
  {
    id: 's10',
    name: '套板转折',
    retryInTieba: true,
    pattern: /但是[^，,。\n]{0,4}先别急/g,
    question: '别每条都机械套用“但是先别急”这种固定模板，换更自然直接的吐槽方式。',
  },
]

export function detectYubagu(rawText = '', { scene = 'private', expectSerious = false } = {}) {
  const text = String(rawText || '').trim()
  if (!text) {
    return { hit: false, shouldRetry: false, hardHits: [], shapeHits: [], subtleHits: [], reasons: [] }
  }

  const hardHits = YUBAGU_HARD_PHRASES.filter(p => text.includes(p))
  const shapeHits = []
  const subtleHits = []
  let shouldRetry = hardHits.length > 0

  for (const rule of YUBAGU_SHAPE_RULES) {
    rule.pattern.lastIndex = 0
    const m = rule.pattern.exec(text)
    if (!m) continue
    shapeHits.push({
      id: rule.id,
      name: rule.name,
      match: m[0],
      question: rule.question,
    })
    if (rule.retry) shouldRetry = true
    else if (rule.retryInCasual && !expectSerious && (scene === 'tieba' || scene === 'private' || scene === 'group')) {
      shouldRetry = true
    }
  }

  for (const rule of YUBAGU_SUBTLE_RULES) {
    rule.pattern.lastIndex = 0
    const m = rule.pattern.exec(text)
    if (!m) continue
    subtleHits.push({
      id: rule.id,
      name: rule.name,
      match: m[0],
      question: rule.question,
    })
    if (rule.retryInTieba && scene === 'tieba' && !expectSerious) {
      shouldRetry = true
    }
  }

  const reasons = [
    ...hardHits.slice(0, 3).map(h => `硬命中「${h}」`),
    ...shapeHits.map(s => `${s.id}·${s.name}(「${s.match}」)`),
    ...subtleHits.map(s => `${s.id}·${s.name}(「${s.match}」)`),
  ]

  return {
    hit: hardHits.length > 0 || shapeHits.length > 0 || subtleHits.length > 0,
    shouldRetry,
    hardHits,
    shapeHits,
    subtleHits,
    reasons: [...new Set(reasons)],
  }
}

/**
 * 遵循 dsh-yubagu 铁律：固定一句提醒、绝不简单换词，整句退回回到「本来想聊的事」重说
 */
export function buildYubaguRetryPrompt(originalReply, detection) {
  const reasons = (detection?.reasons || []).slice(0, 3).join('；') || '评委腔/接话套话'
  const hintQ = detection?.shapeHits?.[0]?.question
    || detection?.subtleHits?.[0]?.question
    || '直接聊对方说的具体事情，不要评价对方的话或宣告自己接住了。'
  return [
    `你刚才那句「${String(originalReply || '').slice(0, 80)}」撞了鱼八股（${reasons}）。`,
    `自查：${hintQ}`,
    '不要只换几个字敷衍，把刚才那句整句丢掉，直接回到「针对这件事本身想跟对方说什么」，用 1 句简短自然的口语重新说（不要在句尾固定加喵，不要输出多余解释）：',
  ].join('\n')
}

/**
 * 出口前统一碰撞拦截与单次整句重写（最多重试 1 次）
 */
export async function rewriteIfYubagu({ text, scene = 'tieba', expectSerious = false, retryFn = null, logger = console } = {}) {
  const raw = String(text || '').trim()
  const detection = detectYubagu(raw, { scene, expectSerious })
  if (!detection.shouldRetry || typeof retryFn !== 'function') {
    return { text: raw, retried: false, original: raw, detection, afterDetection: detection }
  }
  try {
    const retryPrompt = buildYubaguRetryPrompt(raw, detection)
    const rewrittenRaw = await retryFn(retryPrompt, detection)
    const rewritten = String(rewrittenRaw || '').trim().replace(/^["“]|["”]$/g, '')
    if (!rewritten || /^\[SKIP\]$/i.test(rewritten)) {
      return { text: raw, retried: false, original: raw, detection, afterDetection: detection }
    }
    const afterDetection = detectYubagu(rewritten, { scene, expectSerious })
    // 只要新句没更差（命中数减少或不再触发硬重试），即采用新句
    const oldBad = detection.hardHits.length + detection.shapeHits.length + (detection.subtleHits?.length || 0)
    const newBad = afterDetection.hardHits.length + afterDetection.shapeHits.length + (afterDetection.subtleHits?.length || 0)
    const adopted = !afterDetection.shouldRetry || newBad < oldBad
    if (adopted) {
      logger?.log?.(`[大肥鱼陪伴] 鱼八股拦截重说(${scene}): ${detection.reasons.join('、')} | 原="${raw.slice(0, 36)}" -> 新="${rewritten.slice(0, 36)}"`)
      return { text: rewritten, retried: true, original: raw, detection, afterDetection }
    }
    return { text: raw, retried: false, original: raw, detection, afterDetection }
  } catch (err) {
    logger?.warn?.('[大肥鱼陪伴] 鱼八股拦截重说跳过:', err?.message || err)
    return { text: raw, retried: false, original: raw, detection, afterDetection: detection }
  }
}
