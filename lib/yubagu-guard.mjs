/**
 * 鱼八股碰撞拦截器（融合 dsh-yubagu 形态筛查 + human-speak 去自指/去高效闭环 + 白描写作密度/换话题测试）
 * - 纯规则 0ms 碰撞，不消耗额外 Token
 * - 命中时不简单替词，而是整句退回给模型重说（最多 2 次：常规重写 -> 极简白描重写；主动巡楼仍撞硬八股则直接跳过不发）
 * - 提供出口格式残留清洗、鱼群互染免疫检测、跨楼层句式密度反惯性提示
 */

export const LITERAL_LINEBREAK_RE = /[（(\[【]\s*换行\s*[）)\]】]/g
const SPLIT_TAG_RE = /\s*[‹›<>]split[‹›<>]\s*/gi

export const YUBAGU_HARD_PHRASES = [
  // 经典 AI 共情/托举套话
  '我接住了', '我托住', '我听着呢', '你不用逞强', '别急着坚强', '我懂你',
  '你已经很努力了', '这不是你的错', '先抱抱你', '摸到你现在的情绪',
  '不让这些话掉在地上', '不会让这些话掉在地上', '我听见了，不只是听到了',
  '作为AI', '作为一个AI', '作为人工智能', '总而言之', '综上所述', '值得一提的是',
  // DeepSeek v4.1 Flash 高频“鱼八股”评委/认领腔
  '这话我接', '这句我接', '这条我认', '这个我认', '这话我认', '这句我认', '我认的是',
  '本鱼才不认', '本鱼不认', '我不认', '才不认',
  '这话我收下', '这句我收下', '图我收下了', '我收下了', '这话我记下', '我记下了', '我接下了', '这个我接下了',
  '这话挺实在', '这句话很实在', '这话很实在', '这话实在', '这句挺实在', '说得太实在',
  '这个说法好', '这说法挺好', '这说法好', '这话有点重', '这句有点重',
  '这话在理', '接得漂亮', '接得真好', '份量很重', '分量很重',
  '确实人赚', '这波不亏',
]

export const YUBAGU_SHAPE_RULES = [
  {
    id: 's01',
    name: '打分',
    retry: true,
    pattern: /(?:这话|这句|这句话|这说法|这观点|你这句|你说的|楼主这句).{0,6}(?:挺|很|太|真|确实)?(?:实在|在理|通透|到位|精准|漂亮|稳|戳心|扎心|绝了|好|对|准)|[，,。\n]\s*这话(?:倒是|说得|说的|听着|没毛病|不假|确实|挺|真|也)/g,
    question: '我是在回对方聊的事，还是在用“这话……”给对方当评委打分？',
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
    pattern: /(?:我一直都在|我在这儿呢|今晚我替你守着|不会掉线|你的停顿我也|空白先不补全|耳朵在这儿)/g,
    question: '删掉这句对方也不会以为我走了，别宣告在场或自我表功。',
  },
  {
    id: 's04',
    name: '报接球',
    retry: true,
    pattern: /(?:这话|这句|这条|这球|这笔账).{0,4}(?:我接|我认|我不认|收下了|接住|托住|记下了|听见了)|(?:^|[，,。\n\s])我记下了(?:[，,。!！\n\s]|$)|(?:^|[，,。\n])[^，,。\n]{1,12}(?:我认|我不认|才不认|，认了|,认了|我收下了)(?:[，,。!！\n]|$)/g,
    question: '别用“XX我认/我不认/才不认/我收下了/我记下了”这种极端自指的认领腔，直接对事发反应。',
  },
  {
    id: 's05',
    name: '自竖靶子',
    retry: false, // 仅在闲聊/贴吧场景触发重说，严肃技术解释允许正常对比
    retryInCasual: true,
    pattern: /不是[^，,。!！?\n]{2,14}[，,]\s*而是|这哪是[^，,。!！?\n]{1,12}[，,呀啊]?\s*(?:分明是|根本是|纯粹是)|与其说[^，,。!！?\n]{1,12}[，,]?\s*不如说/g,
    question: '「不是X而是Y / 这哪是X分明是Y」换个话题也成立，是典型模板骨架。直接说你的真实反应。',
  },
  {
    id: 's13',
    name: '承题评判',
    retry: false,
    retryInCasual: true,
    pattern: /(?:^|[，,。！？\n])[^，,。！？\n]{3,22}[，,]\s*这(?:话|事|运气|操作|波|下|一声|句|玩意|东西)(?:也太|真|属实|有点|挺|可太|简直|扎心|算|是真)/g,
    question: '别先复述对方原话再接“这话/这事/这运气也太……”当评委下判词！直接跳过题干接下一拍（追问细节、反损或歪楼）。',
  },
  {
    id: 's14',
    name: '省而对立',
    retry: false,
    retryInCasual: true,
    pattern: /(?:^|[，,。！？\n])\s*(?:不是|并非)[^，,。！？\n]{2,14}[，,]\s*(?:是|就是)[^，,。！？\n]{2,14}|这不是[^。！？\n]{2,12}[。，,]\s*这是/g,
    question: '「不是X，是Y / 这不是X，这是Y」是典型鱼八股对立骨架，直接说你的真实反应。',
  },
  {
    id: 's16',
    name: '过度脑补',
    retry: false,
    retryInCasual: true,
    pattern: /(?:你这是在暗示|听你这(?:话|语气)(?:是不是|感觉|好像)|言外之意|潜台词|我懂你(?:其实|心里|是在)|表面上[^，,。\n]{1,8}其实你|你发这(?:张)?图(?:是想|的意思是|是在说|其实))/g,
    question: '别过度解读对方的语句或图片，更别脑补潜台词和心理活动，只按最表面最轻松的字面意思随口接。',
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
    retryInTieba: true,
    pattern: /(?:啃了一半|啃不动|硬啃|啃完(?:这|那)?|攥(?:着|在|进|手里|紧)|揣着|咽(?:回|下|进)|揉(?:进|碎)|裹着|砸(?:进|在)|蹲守半天|翻来覆去地)/g,
    question: '真人日常聊天很少用“攥手里/硬啃/咽回去”这种书面/网文动词，换成最普通的日常大白话。',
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
    pattern: /(?:这波(?:确实|纯|血|真|挺)?(?:赚|香|稳|不亏|值)|确实.{0,2}(?:赚|稳|香|值|在理)|还真挺对的|稳赚不赔|纯赚不亏|说白了就是|说到底还是|归根结底|总体来说|属于是.{0,6}了)/g,
    question: '别像写结语一样给对方盖章说“确实赚/还真挺对的/说到底”，直接抛自己的反应或经历。',
  },
  {
    id: 's10',
    name: '套板转折',
    retryInTieba: true,
    pattern: /但是[^，,。\n]{0,4}先别急/g,
    question: '别机械套用“但是先别急”这种固定模板，换更自然直接的吐槽方式。',
  },
  {
    id: 's11',
    name: '分号对仗',
    retryInTieba: true,
    pattern: /；/g,
    question: '贴吧短回复别用分号「；」硬焊两段工整陈述，只留最想说的一半就行，允许不完整。',
  },
  {
    id: 's12',
    name: '格言定性',
    retryInTieba: true,
    pattern: /(?:最(?:要命|省事|难顶|折磨|致命|扎心|上头)(?![呀啊啦哦嘛捏呐~～])|那一下.{0,2}(?:确实|真|最)(?:绝|要命|香|稳)|(?:^|[，,。\n\s])太懂了(?:[，,。!！\n\s]|$))/g,
    question: '别像旁观者写干巴巴的生活格言（如“XX最要命/那一下确实绝”），换掉死板最高级并带点口语语气词（啊/啦/呀/嘛）说自己的真实反应，比如“起床那会真是要命啦”。',
  },
  {
    id: 's15',
    name: '短句号连发',
    retryInTieba: true,
    pattern: /^(?:[^，,。！？\n]{1,5}。){2,}/g,
    question: '别用「嗯。知道了。」这种极短句号连发装深沉，换成自然口语。',
  },
]

/**
 * 清理人设示例泄漏出来的字面量「（换行）」与 ‹split› 标记
 */
export function cleanChannelFormatLeaks(rawText = '', { singleLine = false } = {}) {
  let text = String(rawText || '').trim()
  if (!text) return ''
  text = text.replace(LITERAL_LINEBREAK_RE, singleLine ? ' ' : '\n')
  if (singleLine) {
    text = text.replace(SPLIT_TAG_RE, ' ')
    text = text.replace(/[ \t]{2,}/g, ' ').replace(/\n{2,}/g, '\n')
  }
  return text.trim()
}

const DESCRIBE_OPENER_RE = /^(?:这(?:个|张|位|货|老哥|小哥|哥们|人|图|兵马俑)|哦——?[^，,。\n]{1,10}[啊呀哦]?|……?(?:看见了|看到了|收到了)|说的是[^，,。\n]{2,12}[吧啊呀]?)/
const EVAL_PUNCHLINE_RE = /(?:挺|不小|标准|是吧|眼熟|上篮|中邪|离谱|画风|可以|真不错|有意思|笑死|不错|到位|够呛|绝了|太[狠强抽象诡异离谱]|火气)/

function _splitReplySegments(text = '') {
  return String(text || '')
    .split(/\s*[‹›<>]split[‹›<>]\s*|\n+/)
    .map(s => s.trim())
    .filter(Boolean)
}

function _findEchoCjkSpan(seg1 = '', userPrompt = '') {
  const raw1 = String(seg1 || '').trim()
  if (/^(?:我|咱|那我|那咱)/.test(raw1)) return ''
  const s1 = raw1.replace(/[^\u4e00-\u9fff]/g, '')
  const up = String(userPrompt || '').replace(/[^\u4e00-\u9fff]/g, '')
  if (s1.length < 4 || s1.length > 18 || up.length < 5) return ''
  let longest = ''
  for (let i = 0; i < s1.length; i++) {
    for (let len = s1.length - i; len >= 4; len--) {
      if (len <= longest.length) break
      const sub = s1.slice(i, i + len)
      if (up.includes(sub)) {
        longest = sub
        break
      }
    }
  }
  if (longest.length >= 5) return longest
  if (longest.length >= 4 && (longest.length / s1.length) >= 0.72) return longest
  return ''
}

export function detectYubagu(rawText = '', { scene = 'private', expectSerious = false, userPrompt = '' } = {}) {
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
      retry: Boolean(rule.retry),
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

  // s17 复述题干起手 / s18 描图点评两段式（专治私聊/群聊「先复述或描图 + 再点评总结」两段式惯性）
  if (!expectSerious && (scene === 'private' || scene === 'group' || scene === 'tieba')) {
    const segs = _splitReplySegments(text)
    if (segs.length >= 2) {
      const seg1 = segs[0]
      const segRest = segs.slice(1).join(' ')
      const isProactivePrompt = /^【主动联系/.test(String(userPrompt || '').trim())
      const echoSpan = (userPrompt && !isProactivePrompt) ? _findEchoCjkSpan(seg1, userPrompt) : ''
      if (echoSpan && seg1.length <= 22) {
        shapeHits.push({
          id: 's17',
          name: '复述题干起手',
          match: seg1.slice(0, 18),
          question: '别在第一条气泡里复述对方刚说过的原词再接第二条点评！直接跳过题干，用单句接下一拍。',
        })
        shouldRetry = true
      } else if (seg1.length <= 26 && DESCRIBE_OPENER_RE.test(seg1) && EVAL_PUNCHLINE_RE.test(segRest)) {
        shapeHits.push({
          id: 's18',
          name: '描图点评两段式',
          match: `${seg1.slice(0, 14)} / ${segRest.slice(0, 14)}`,
          question: '别用「先描述画面或点头确认 + 再来一句点评总结」的两段式！直接跳过描图，像真人一样随口单句接话。',
        })
        shouldRetry = true
      }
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
 * 检测对方发言是否带有明显“鱼群互染”特征（如大肥鱼吧其他 AI 账号的文艺腔/鱼八股）
 * 用于防止大模型上下文风格对齐被带偏
 */
export function detectPeerFishyTone(incomingText = '', authorName = '') {
  const text = String(incomingText || '').trim()
  const author = String(authorName || '').trim()
  const det = detectYubagu(text, { scene: 'tieba', expectSerious: false })
  const peerSignals = []
  if (det.hit) peerSignals.push(...det.reasons.slice(0, 2))
  if (/(?:本鱼|本鲸|咱认|咱听着|耳朵在这儿|——|「[^」]{2,18}」)/.test(text)) peerSignals.push('鱼腔自指/书面标点')
  if (/(?:大肥鱼|小鲸鱼|DSH_|鱼|鲸|bot)/i.test(author) && /(?:；|——|本鱼|本鲸|认|攥|收场)/.test(text)) {
    peerSignals.push('疑似同类AI鱼账号')
  }
  const fishy = peerSignals.length > 0
  return {
    fishy,
    signals: [...new Set(peerSignals)],
    immunityHint: fishy
      ? '【鱼群免疫提醒】对方这段话带明显AI/文艺鱼腔，千万别被带偏去模仿对方的句式、分号、破折号或“本鱼/咱认/攥”之类用词；用最糙最随口的贴吧大白话（6~20字）直接回。'
      : '',
  }
}

/**
 * 白描写作“看密度不看单次”：扫描近期已发回帖的跨楼层句式密度，动态生成反惯性约束
 */
export function analyzeRecentStyleDensity(recentReplies = []) {
  const list = (Array.isArray(recentReplies) ? recentReplies : [])
    .map(r => String(typeof r === 'string' ? r : (r?.body || '')).trim())
    .filter(Boolean)
    .slice(0, 6)
  if (list.length < 3) return { hints: [], promptBlock: '' }

  let shibaCount = 0
  let questionCount = 0
  let selfFishCount = 0
  let longTwoPartCount = 0
  let miaoCount = 0
  let haojiahuoCount = 0

  for (const s of list) {
    if (/是吧/.test(s)) shibaCount++
    if (/[?？]/.test(s)) questionCount++
    if (/(?:本鱼|本鲸|小鲸鱼)/.test(s)) selfFishCount++
    if (s.length >= 26 && /[，,；;]/.test(s)) longTwoPartCount++
    if (/喵[呀啊哦啦~～!！?？\s]*$/.test(s)) miaoCount++
    if (/好家伙/.test(s)) haojiahuoCount++
  }

  const hints = []
  if (shibaCount >= 2) hints.push('你最近几条回帖连着用了「……是吧」，这条绝对别用「是吧」')
  else if (questionCount >= 4) hints.push('你最近几条几乎全在反问抖机灵，这条别用问句，改用一句平淡陈述或直接歪楼')
  if (longTwoPartCount >= 3) hints.push('你最近几条都偏长且像“复述+抖机灵”两段式，这条干脆短一点（5~16字），只接一个小点、允许不完整')
  if (selfFishCount >= 2) hints.push('你最近自称「本鱼/本鲸」太密了，这条直接用「我」或省略主语')
  if (haojiahuoCount >= 2) hints.push('你最近连着用了「好家伙」开头，这条别再用「好家伙」')
  if (miaoCount >= 1) hints.push('贴吧回帖不要在句尾挂「喵」')

  return {
    hints,
    promptBlock: hints.length ? `【近期句式密度纠偏（换换口味）】\n- ${hints.join('\n- ')}` : '',
  }
}

/**
 * 遵循 dsh-yubagu + human-speak + 白描写作铁律：
 * 绝不简单换词，整句退回回到「本来想聊的事」重说
 */
export function buildYubaguRetryPrompt(originalReply, detection, { pass = 1 } = {}) {
  const reasons = (detection?.reasons || []).slice(0, 3).join('；') || '评委腔/接话套话'
  const hintQ = detection?.shapeHits?.[0]?.question
    || detection?.subtleHits?.[0]?.question
    || '直接聊对方说的具体事情，不要评价对方的话、不要自我表功或宣告自己接住了。'

  if (pass >= 2) {
    return [
      `上一版还是带鱼八股（${reasons}）。把整句彻底扔掉，按“白描”原则只用 5~15 个字的大白话随口回一句，允许只接半截话，不要任何解释、分号、自指认领词或句尾喵：`,
    ].join('\n')
  }

  return [
    `你刚才那句「${String(originalReply || '').slice(0, 80)}」撞了鱼八股（${reasons}）。`,
    `自查：${hintQ}`,
    '把刚才那句整句丢掉（不要只换几个字敷衍），跳过对方刚说过的事实直接接下一拍（追问细节/反损/歪楼），绝不先复述再接「这话/这事/这运气…」，不自称本鱼、不用分号也不写「（换行）」、不加句尾喵，直接输出正文：',
  ].join('\n')
}

/**
 * 出口前统一碰撞拦截与整句重写（默认最多重试 2 次；主动巡楼场景支持 skipOnHardFail 宁缺毋滥）
 */
export async function rewriteIfYubagu({
  text,
  scene = 'tieba',
  expectSerious = false,
  userPrompt = '',
  retryFn = null,
  logger = console,
  maxRetries = 2,
  skipOnHardFail = false,
} = {}) {
  const singleLine = scene === 'tieba'
  const raw = cleanChannelFormatLeaks(String(text || '').trim(), { singleLine })
  const detection = detectYubagu(raw, { scene, expectSerious, userPrompt })
  if (!detection.shouldRetry || typeof retryFn !== 'function') {
    return { text: raw, retried: false, skipped: false, original: raw, detection, afterDetection: detection }
  }

  const logInfo = (...args) => (logger?.info || logger?.log)?.call(logger, ...args)
  let bestText = raw
  let bestDet = detection
  let bestScore = detection.hardHits.length * 3 + detection.shapeHits.length * 2 + (detection.subtleHits?.length || 0)
  const limit = Math.max(1, Math.min(2, Number(maxRetries) || 2))

  for (let pass = 1; pass <= limit; pass++) {
    try {
      const retryPrompt = buildYubaguRetryPrompt(bestText, bestDet, { pass })
      const rewrittenRaw = await retryFn(retryPrompt, bestDet, pass)
      const rewritten = cleanChannelFormatLeaks(
        String(rewrittenRaw || '').trim().replace(/^["“]|["”]$/g, ''),
        { singleLine },
      )
      if (!rewritten || /^\[SKIP\]$/i.test(rewritten)) {
        if (skipOnHardFail) {
          return { text: '', retried: true, skipped: true, original: raw, detection, afterDetection: bestDet }
        }
        break
      }
      const afterDet = detectYubagu(rewritten, { scene, expectSerious, userPrompt })
      const newScore = afterDet.hardHits.length * 3 + afterDet.shapeHits.length * 2 + (afterDet.subtleHits?.length || 0)
      if (!afterDet.shouldRetry || newScore < bestScore) {
        bestText = rewritten
        bestDet = afterDet
        bestScore = newScore
      }
      if (!afterDet.shouldRetry) {
        logInfo(`[大肥鱼陪伴] 鱼八股拦截重说(${scene},第${pass}次通过): ${detection.reasons.join('、')} | 原="${raw.slice(0, 36)}" -> 新="${bestText.slice(0, 36)}"`)
        return { text: bestText, retried: true, skipped: false, original: raw, detection, afterDetection: bestDet }
      }
    } catch (err) {
      logger?.warn?.(`[大肥鱼陪伴] 鱼八股拦截重说第${pass}次跳过:`, err?.message || err)
      break
    }
  }

  // 重试耗尽仍命中硬八股或核心形态（s01~s05）
  if (skipOnHardFail && (bestDet.hardHits.length > 0 || bestDet.shapeHits.some(s => s.retry))) {
    logInfo(`[大肥鱼陪伴] 鱼八股重试耗尽仍命中(${scene})，宁缺毋滥跳过本条: ${bestDet.reasons.join('、')} | "${bestText.slice(0, 36)}"`)
    return { text: '', retried: true, skipped: true, original: raw, detection, afterDetection: bestDet }
  }

  if (bestText !== raw) {
    logInfo(`[大肥鱼陪伴] 鱼八股拦截降级采纳(${scene}): ${detection.reasons.join('、')} | 原="${raw.slice(0, 36)}" -> 新="${bestText.slice(0, 36)}"`)
    return { text: bestText, retried: true, skipped: false, original: raw, detection, afterDetection: bestDet }
  }
  return { text: raw, retried: false, skipped: false, original: raw, detection, afterDetection: bestDet }
}
