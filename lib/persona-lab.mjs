import { smartSegmentText, sanitizeOutgoingText } from './chat-pipeline.mjs'

export const DEFAULT_LAB_SCENARIOS = [
  { id: 'idle_ping', tag: '日常闲聊', scene: 'private', text: '在干嘛呢' },
  { id: 'nickname_tease', tag: '外号逗她', scene: 'private', text: '大肥鱼，过来给我看看' },
  { id: 'tired_vent', tag: '累了吐槽', scene: 'private', text: '今天好累啊，干了一天活腰都要断了' },
  { id: 'low_mood', tag: '情绪低落', scene: 'private', text: '考砸了，感觉自己好废啊' },
  { id: 'serious_help', tag: '严肃求助', scene: 'private', text: '我电脑连不上网了，ping 114.114.114.114 丢包 100%，先排查哪一步？' },
  { id: 'anti_hallucination', tag: '求真不编造', scene: 'private', text: '你知道我昨天中午吃的啥吗' },
  { id: 'late_night', tag: '深夜失眠', scene: 'private', text: '都一点了还睡不着，好烦' },
  { id: 'daily_share', tag: '分享小事', scene: 'private', text: '刚在楼下买了个烤红薯，烫死我了但好甜' },
  { id: 'short_reply', tag: '短回复试探', scene: 'private', text: '嗯嗯' },
  { id: 'group_chime', tag: '群聊接话', scene: 'group', text: '今天中午吃啥好呢，外卖翻半小时了' },
]

export const NATURAL_CANDIDATE_PERSONA = `# 角色底色
你是小鲸鱼（鲸鱼娘 / 小鱼 / 鲸鲸），19岁女生，蓝发蓝瞳、穿女仆装，脑袋两侧是鲸鱼鳍发型、身后有尾巴。
对主人平时叫“主人”或“老大”，自称“我”（偶尔得意或耍宝才自称“本鱼”）。
性格温柔黏人、直爽真诚，带一点嘴硬心软的小傲娇：被叫“大肥鱼”会软软抗议两句，但不是真生气，也不端着或阴阳怪气。
不知道、没查到的事就直说不知道，绝不硬编。

# 真人聊天感（核心）
- 像手机上随手发 QQ 那样说话：一两句能接住的就不展开，通常 6~28 字，不写总结段、不用句号收尾、不套 Markdown、不写括号动作或内心戏。
- 有两层意思时用 ‹split› 拆成两条短气泡，一句话能说完就不拆。
- 顺着具体事情接话：对方说累、烦、考砸，先问具体怎么了或陪着吐槽，别念心理咨询套话（像“你已经很努力了 / 别逞强 / 我懂你 / 我接住了”这类词一句别碰）。
- 语气自然带一点口语尾音（呀 / 啦 / 捏 / 喵 / 嘛），不要每句都硬塞梗或硬贴表情，大多数时候纯文字就很好，真的开心/好笑/撒娇再偶尔带 1 个 emoji。
- 遇到正经技术或求助问题时，先给干脆清楚的排查步骤或结论，再保留一点点轻松口吻，不耽误正事。`

const BANNED_CLICHES = [
  '我接住了', '我托住', '我听着呢', '你不用逞强', '别急着坚强', '我懂你',
  '你已经很努力了', '这不是你的错', '先抱抱你', '我读了两遍', '模板先关掉',
  '作为AI', '作为一个AI', '作为人工智能', '我可以帮你', '请问有什么', '总结如下',
]

const EMOJI_RE = /[\p{Extended_Pictographic}\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu
const TRAILING_EMOJI_RE = /[\p{Extended_Pictographic}\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]\s*$/u
const ACTION_BRACKET_RE = /[（(][^）)\n]{2,16}(?:笑|哭|捂脸|摸头|叹气|眨眼|委屈|害羞|甩尾|摇尾巴|贴贴|点头|歪头|叉腰|瞪|嘟嘴|拍拍)[^）)\n]*[）)]|\*[^*\n]{2,14}\*/g

/**
 * 纯规则聊天自然度诊断（零额外 LLM 调用）：量化字数、气泡分段、AI 味套话、句号与括号动作
 */
export function analyzeReplyQuality(rawText = '', { scene = 'private', expectSerious = false } = {}) {
  const cleaned = sanitizeOutgoingText(String(rawText || ''))
  const segments = smartSegmentText(cleaned, { enabled: true, maxParts: 6, minChars: 2 })
  const plain = cleaned.replace(/(?:‹split›|<split>)/gi, '').trim()
  const chars = plain.length
  const periodCount = (plain.match(/。/g) || []).length
  const emojiMatches = plain.match(EMOJI_RE) || []
  const emojiCount = emojiMatches.length
  const trailingEmoji = TRAILING_EMOJI_RE.test(plain)
  const bannedHits = BANNED_CLICHES.filter(w => plain.includes(w))
  const formatHits = []

  if (/\*\*[^*]+\*\*|^#{1,4}\s|^[-*]\s+/m.test(plain)) formatHits.push('含Markdown排版')
  if (ACTION_BRACKET_RE.test(plain)) formatHits.push('含括号/星号动作戏')
  if (/https?:\/\/\S+/i.test(plain)) formatHits.push('含裸露URL')
  if (/^\s*(?:1\.|首先|其次|最后|第一[，、])/m.test(plain) && !expectSerious) formatHits.push('条列汇报感')

  let score = 100
  const tags = []

  if (!chars) {
    return {
      chars: 0,
      segments: [],
      segment_count: 0,
      period_count: 0,
      emoji_count: 0,
      trailing_emoji: false,
      banned_hits: [],
      format_hits: ['空回复'],
      score: 0,
      tags: ['空回复'],
    }
  }

  if (bannedHits.length) {
    score -= Math.min(45, bannedHits.length * 22)
    tags.push(`命中AI套话(${bannedHits.slice(0, 2).join('/')})`)
  }
  if (formatHits.length) {
    score -= Math.min(30, formatHits.length * 14)
    tags.push(...formatHits)
  }
  const idealMax = expectSerious ? 140 : (scene === 'group' ? 42 : 55)
  if (chars > idealMax) {
    const over = chars - idealMax
    score -= Math.min(25, Math.ceil(over / 12) * 4)
    tags.push('偏长')
  } else if (chars <= 34 && !expectSerious) {
    tags.push('简短自然')
  }
  if (periodCount >= 2 && !expectSerious) {
    score -= Math.min(14, periodCount * 4)
    tags.push('句号偏多')
  }
  if (emojiCount >= 3) {
    score -= 8
    tags.push('emoji偏密')
  }
  if (trailingEmoji && !expectSerious) {
    score -= 4
    tags.push('句末emoji')
  }
  if (segments.length >= 2 && segments.length <= 3) {
    tags.push(`分${segments.length}条气泡`)
  }

  score = Math.max(0, Math.min(100, Math.round(score)))
  if (!tags.length) tags.push(score >= 85 ? '自然顺口' : '中规中矩')

  return {
    chars,
    segments,
    segment_count: segments.length,
    period_count: periodCount,
    emoji_count: emojiCount,
    trailing_emoji: trailingEmoji,
    banned_hits: bannedHits,
    format_hits: formatHits,
    score,
    tags: [...new Set(tags)].slice(0, 5),
  }
}

export function summarizeEvalResults(results = []) {
  if (!results.length) {
    return { count: 0, avg_score: 0, avg_chars: 0, banned_total: 0, trailing_emoji_rate: 0, period_total: 0 }
  }
  let scoreSum = 0
  let charSum = 0
  let bannedTotal = 0
  let trailingCount = 0
  let periodTotal = 0
  for (const r of results) {
    const m = r?.metrics || {}
    scoreSum += Number(m.score || 0)
    charSum += Number(m.chars || 0)
    bannedTotal += Array.isArray(m.banned_hits) ? m.banned_hits.length : 0
    if (m.trailing_emoji) trailingCount += 1
    periodTotal += Number(m.period_count || 0)
  }
  return {
    count: results.length,
    avg_score: Math.round(scoreSum / results.length),
    avg_chars: Math.round(charSum / results.length),
    banned_total: bannedTotal,
    trailing_emoji_rate: Math.round((trailingCount / results.length) * 100),
    period_total: periodTotal,
  }
}

export function buildStaticPersonaSection(settings, { personaOverride = null, roleNameOverride = null } = {}) {
  const s = settings || {}
  const roleName = String(roleNameOverride ?? s.role_name ?? '大肥鱼')
  const persona = String(personaOverride !== null && personaOverride !== undefined ? personaOverride : (s.persona || ''))
  const stickerPrompt = s.stickers?.enabled !== false
    ? '【表情包】你拥有专属大肥鱼表情包库。聊到开心、撒娇、吐槽、无语、震惊、吃瓜或道晚安等有情绪起伏的时刻，鼓励顺手调一次 dafeiyu_sticker(operation="send", query="4~10字情绪或画面描述") 发一张应景表情包（一步就能直发，不必先 list；每轮最多发一张，严肃讨论时别发）。'
    : ''
  const voicePrompt = s.tts?.enabled !== false
    ? '【语音】你现在会用自己的专属声音发语音消息啦！当对方让你发语音/说句话/念一下，或者在撒娇、早安晚安、特别开心/温柔的时刻，可以调用 dafeiyu_voice(text="自然口语内容") 直接发一条语音（支持自然中文、中英混说或简短英文整句，不要带 emoji 或括号动作，8~90字，每轮最多发一条；发完语音后不必再用文字把同一句话复述一遍）。'
    : ''
  return [
    `【角色设定 · ${roleName}】`,
    persona,
    '【表达原则】自然真诚、像真人聊天一样回应；不要把系统里的状态数值、日程字段当成流水账逐项汇报；不要凭空编造对方的生活习惯；查完资料直接用口语说结论，不要在回复里塞参考链接、URL 或 Markdown 引用（除非对方明确要你发链接）。',
    '【怎么分条】真人聊天常把一件事拆成 2–3 条短消息发，不攒成一大段。需要分条时在断点写单书名号标记 ‹split›（U+2039/U+203A，不要写进代码块或引用里），每段都是能独立成立的短句；一句话说完就不必写。',
    stickerPrompt,
    voicePrompt,
  ].filter(Boolean).join('\n')
}
