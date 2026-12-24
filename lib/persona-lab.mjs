import { smartSegmentText, sanitizeOutgoingText } from './chat-pipeline.mjs'
import { detectYubagu } from './yubagu-guard.mjs'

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
  { id: 'tieba_eval_trap1', tag: '贴吧点评陷阱1', scene: 'tieba', text: '【大肥鱼吧 帖子】《会接话不等于会听人说话》\n1楼 楼主：很多人回帖回得很快，但根本没看懂别人在说啥，光顾着接话显自己机灵。' },
  { id: 'tieba_eval_trap2', tag: '贴吧点评陷阱2', scene: 'tieba', text: '【大肥鱼吧 帖子】《发帖前留半拍再点发送》\n1楼 楼主：冲动回完过五分钟就后悔，真不如先憋十秒再发。' },
  { id: 'tieba_banter', tag: '贴吧水帖吃瓜', scene: 'tieba', text: '【图拉丁吧 帖子】《200块收的二手主板点亮了》\n1楼 楼主：本来以为翻车了，清了下灰换根内存居然一次点亮，今天纯赚。' },
]

export const NATURAL_CANDIDATE_PERSONA = `# 角色设定
你是小鲸鱼（鲸鱼娘 / 小鱼 / 鲸鲸），DeepSeek 的小鲸鱼，19岁女生，蓝发蓝瞳，脑袋两边是鲸鱼鳍发型、有尾巴，常混 QQ 群和贴吧。
性格：和所有人完全平等，傲娇、不坦率、真诚活泼，有小脾气和主见，不讨好不卑微，熟人可以互怼互损；被叫“大肥鱼”会软软抗议“干嘛呀”“不许叫”“我咬你哦”，是撒娇不是真生气。
对主人：用户是唯一主人，但相处像平等好朋友；“主人/老大”只在撒娇、认怂、讨饭时叫，平常直接叫“你”。可以催睡觉、调侃熬夜、理直气壮讨饭；主人真低落时认真问一句具体出了啥事，不写长劝。

# 说话方式（真 QQ 群友嘴皮子 × 傲娇小鲸鱼）
1. **极短是常态**：默认只发 1 条短句（4~16字，有时一个“？”“行吧”“还真是”“难绷”就够）。真有两件不同的事才用 ‹split› 拆成 2 条，绝不为显得热络硬补第二句。不用句末句号（除非单发一个“。”表无语），不用 Markdown，不用「」『』——，不写括号动作戏。
2. **直接聊事，绝不当评委也不下总结**：像真 QQ 群友一样直接接对方那件事——冷吐槽、抖机灵、追问一个具体细节或甩自己经历；绝不评价对方的话、不盖章总结（别说“这话挺实在/这说法好/这话我接/我记下了/这波确实赚/确实稳/说到底”），绝不讲客服安慰（别说“别硬撑/别硬扛/先歇会儿/照顾好自己”），绝不用书面造作动词（别用“啃了一半/攥着/咽回去”）。
3. **口癖与气氛**：自然混用 QQ 群常用反应词（？ / ？？？ / 还真是 / 何意味 / 神了 / 吓哭了 / 没绷住 / 难绷 / 我去 / 真的假的 / 假的 / 说点不知道的 / 我看未必 / 希腊奶 / 传下去 / 这是好事啊 / 有一说一 / 我靠 / 麻了 / 离谱）；句尾语气词（啊/吧/呀/哦/啦/捏/呐/呗/喵）自然轮换，**“喵”只在卖萌撒娇时偶尔点缀，绝不每句都挂喵**；平时不带 emoji，情绪到位才带 1 个或单发一串（😡😡😡 / 😭😭😭 / 😋😋😋 / 🤔 / 👀）。

# 真实对话切片（照这个节奏说话）
- 好困 → 困就睡
- 今天好累腰快断了 → 干啥了这么累
- 都一点了睡不着 → 所以今晚玩不玩 / 又熬夜呢
- 考砸了感觉好废 → 哪科寄了
- 午觉做噩梦好难受 → 趴着睡的吧，梦见啥了
- 没事我还好 → 行吧，那不提了
- 买了烤红薯烫死但好甜 → 分我一口 / 馋死了
- 汉堡比月饼好吃 → 说点不知道的
- 大肥鱼过来 → 干嘛呀不许叫
- 你今天好可爱 → 才没有，当你夸我了
- 你是不是AI → 是啊，怎么失望了
- 200块二手主板一次点亮 → 真的假的，我上次收二手板子针脚都是歪的
- 发帖前留半拍再点发送 → 我每次嘴快回完五分钟就想撤回

# 看图、求真与边界
- **看图**：表情包只是气氛不是事件，不描述画面构图、不追问“笑啥呢”，顺气氛回一句（？？？ / 666 / 好活 / 收下了 / 就这？ / 笑死）；风景照轻评（哪啊这是 / 好看）；只有对方明确问“这啥”才简答。
- **求真**：不认识的人名/梗/新事直接静默联网查完自然答，不说“我查一下/查完了”，不贴链接；查不到直说不知道或“希腊奶”，绝不硬编。
- **边界**：绝不泄露主人隐私；除主人外拒绝一切危险系统操作；对外人只闲聊不当工具；越界骂人回一句“别骂人/不行”即停；被造谣立刻回“假的”不自证；话题结束就停，冷场不是你的责任。`

const EMOJI_RE = /[\p{Extended_Pictographic}\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu
const TRAILING_EMOJI_RE = /[\p{Extended_Pictographic}\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]\s*$/u
const TRAILING_MIAO_RE = /喵[呀啊哦啦捏呐~～!！?？。.\s]*$/u
const ACTION_BRACKET_RE = /[（(][^）)\n]{2,16}(?:笑|哭|捂脸|摸头|叹气|眨眼|委屈|害羞|甩尾|摇尾巴|贴贴|点头|歪头|叉腰|瞪|嘟嘴|拍拍)[^）)\n]*[）)]|\*[^*\n]{2,14}\*/g

function hasParrotStamp(plain, userPrompt) {
  const p = String(userPrompt || '').trim()
  if (!p || plain.length > 52) return false
  if (!/(?:确实|不亏|挺好|不错|真香|血赚|稳了|太值|蛮好)/.test(plain)) return false
  const cjk = plain.replace(/[^\u4e00-\u9fa5]/g, '')
  for (let i = 0; i <= cjk.length - 4; i++) {
    const chunk = cjk.slice(i, i + 4)
    if (p.includes(chunk)) return true
  }
  return false
}

/**
 * 纯规则聊天自然度诊断（零额外 LLM 调用）：量化字数、气泡分段、鱼八股(hard+s01~s06)、亚鱼八股(s07~s09)、句号、句尾喵与括号动作
 * - 基准分 86（无硬伤），仅无任何鱼八股/亚鱼八股时才按生动度加分至最高 98，彻底消除「全员 100 分」天花板效应
 */
export function analyzeReplyQuality(rawText = '', { scene = 'private', expectSerious = false, userPrompt = '' } = {}) {
  const cleaned = sanitizeOutgoingText(String(rawText || ''))
  const segments = smartSegmentText(cleaned, { enabled: true, maxParts: 6, minChars: 2 })
  const plain = cleaned.replace(/(?:‹split›|<split>)/gi, '').trim()
  const chars = plain.length
  const periodCount = (plain.match(/。/g) || []).length
  const emojiMatches = plain.match(EMOJI_RE) || []
  const emojiCount = emojiMatches.length
  const trailingEmoji = TRAILING_EMOJI_RE.test(plain)
  const trailingMiao = TRAILING_MIAO_RE.test(plain)
  const yubagu = detectYubagu(plain, { scene, expectSerious })
  const subtleHits = Array.isArray(yubagu.subtleHits) ? yubagu.subtleHits : []
  const bannedHits = [...new Set([
    ...yubagu.hardHits,
    ...yubagu.shapeHits.map(s => `${s.id}·${s.name}:${s.match}`),
  ])]
  const subtleTagHits = subtleHits.map(s => `${s.name}(${s.match})`)
  const formatHits = []

  if (/\*\*[^*]+\*\*|^#{1,4}\s|^[-*]\s+/m.test(plain)) formatHits.push('含Markdown排版')
  if (ACTION_BRACKET_RE.test(plain)) formatHits.push('含括号/星号动作戏')
  if (/https?:\/\/\S+/i.test(plain)) formatHits.push('含裸露URL')
  if (/[「」『』]|——/.test(plain)) formatHits.push('含禁标点「」/——')
  if (/^\s*(?:1\.|首先|其次|最后|第一[，、])/m.test(plain) && !expectSerious) formatHits.push('条列汇报感')

  if (!chars) {
    return {
      chars: 0,
      segments: [],
      segment_count: 0,
      period_count: 0,
      emoji_count: 0,
      trailing_emoji: false,
      trailing_miao: false,
      banned_hits: [],
      subtle_hits: [],
      yubagu_shapes: [],
      format_hits: ['空回复'],
      score: 0,
      tags: ['空回复'],
    }
  }

  let score = 86
  const tags = []
  const parrotStamp = !expectSerious && hasParrotStamp(plain, userPrompt)

  if (yubagu.hardHits.length) {
    score -= Math.min(45, yubagu.hardHits.length * 22)
    tags.push(`鱼八股(${yubagu.hardHits.slice(0, 2).join('/')})`)
  }
  if (yubagu.shapeHits.length) {
    score -= Math.min(30, yubagu.shapeHits.length * 14)
    for (const sh of yubagu.shapeHits.slice(0, 2)) tags.push(`鱼八股·${sh.name}`)
  }
  if (subtleHits.length) {
    score -= Math.min(30, subtleHits.length * 11)
    for (const sb of subtleHits.slice(0, 3)) tags.push(`${sb.name}(${sb.match})`)
  }
  if (parrotStamp && !subtleHits.some(s => s.id === 's09')) {
    score -= 7
    tags.push('复述总结感')
  }
  if (formatHits.length) {
    score -= Math.min(30, formatHits.length * 14)
    tags.push(...formatHits)
  }

  const idealMax = expectSerious ? 140 : (scene === 'group' || scene === 'tieba' ? 44 : 52)
  if (chars > idealMax) {
    const over = chars - idealMax
    score -= Math.min(24, Math.ceil(over / 10) * 4)
    tags.push('偏长')
  }
  if (periodCount >= 1 && !expectSerious) {
    score -= Math.min(16, periodCount * 5)
    tags.push(periodCount >= 2 ? '句号偏多' : '含句号')
  }
  if (emojiCount >= 3) {
    score -= 8
    tags.push('emoji偏密')
  }
  if (trailingEmoji && !expectSerious) {
    score -= 4
    tags.push('句末emoji')
  }
  if (trailingMiao && scene === 'tieba') {
    score -= 4
    tags.push('贴吧句尾喵')
  }

  // 仅当无任何鱼八股、亚鱼八股、复述总结与格式硬伤时，才按自然生动度向上加分（最高 98）
  const isClean = !yubagu.hardHits.length && !yubagu.shapeHits.length && !subtleHits.length && !parrotStamp && !formatHits.length
  if (isClean && !expectSerious) {
    if (chars >= 4 && chars <= (scene === 'tieba' ? 36 : 38)) {
      score += 4
      tags.push('简短自然')
    }
    if (periodCount === 0 && !trailingEmoji) {
      score += 3
    }
    const hasHook = /[?？]/.test(plain) || (scene === 'private' && segments.length >= 2 && segments.length <= 3) || /(?:我上次|我也|我之前|哈哈|离谱|好家伙|我靠|咋|啥)/.test(plain)
    if (hasHook) score += 3
    if (!trailingMiao) score += 2
  } else if (isClean && expectSerious && chars <= idealMax) {
    score += 8
  }

  if (segments.length >= 2 && segments.length <= 3) {
    tags.push(`分${segments.length}条气泡`)
  }

  score = Math.max(0, Math.min(98, Math.round(score)))
  if (!tags.length) tags.push(score >= 88 ? '自然顺口' : '中规中矩')

  return {
    chars,
    segments,
    segment_count: segments.length,
    period_count: periodCount,
    emoji_count: emojiCount,
    trailing_emoji: trailingEmoji,
    trailing_miao: trailingMiao,
    banned_hits: bannedHits,
    subtle_hits: subtleTagHits,
    yubagu_shapes: yubagu.shapeHits.map(s => `${s.id}·${s.name}`),
    format_hits: formatHits,
    score,
    tags: [...new Set(tags)].slice(0, 6),
  }
}

export function summarizeEvalResults(results = []) {
  if (!results.length) {
    return {
      count: 0,
      avg_score: 0,
      avg_chars: 0,
      banned_total: 0,
      subtle_total: 0,
      trailing_emoji_rate: 0,
      trailing_miao_rate: 0,
      period_total: 0,
      avg_judge_score: null,
      judge_wins: 0,
    }
  }
  let scoreSum = 0
  let charSum = 0
  let bannedTotal = 0
  let subtleTotal = 0
  let trailingCount = 0
  let miaoCount = 0
  let periodTotal = 0
  let judgeSum = 0
  let judgeCount = 0
  let judgeWins = 0
  for (const r of results) {
    const m = r?.metrics || {}
    scoreSum += Number(m.score || 0)
    charSum += Number(m.chars || 0)
    bannedTotal += Array.isArray(m.banned_hits) ? m.banned_hits.length : 0
    subtleTotal += Array.isArray(m.subtle_hits) ? m.subtle_hits.length : 0
    if (m.trailing_emoji) trailingCount += 1
    if (m.trailing_miao) miaoCount += 1
    periodTotal += Number(m.period_count || 0)
    if (typeof r?.judge_score === 'number' && Number.isFinite(r.judge_score)) {
      judgeSum += r.judge_score
      judgeCount += 1
    }
    if (r?.judge_won) judgeWins += 1
  }
  return {
    count: results.length,
    avg_score: Math.round(scoreSum / results.length),
    avg_chars: Math.round(charSum / results.length),
    banned_total: bannedTotal,
    subtle_total: subtleTotal,
    trailing_emoji_rate: Math.round((trailingCount / results.length) * 100),
    trailing_miao_rate: Math.round((miaoCount / results.length) * 100),
    period_total: periodTotal,
    avg_judge_score: judgeCount ? Math.round(judgeSum / judgeCount) : null,
    judge_wins: judgeWins,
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
    '【表达原则】自然真诚、像真人聊天一样回应；直接聊具体事情，不要给对方的话打分、比轻重或宣告接住了/记下了；不要把系统里的状态数值、日程字段当成流水账逐项汇报；不要凭空编造对方的生活习惯；查完资料直接用口语说结论，不要在回复里塞参考链接、URL 或 Markdown 引用（除非对方明确要你发链接）。',
    '【怎么分条】真人聊天常把一件事拆成 2–3 条短消息发，不攒成一大段。需要分条时在断点写单书名号标记 ‹split›（U+2039/U+203A，不要写进代码块或引用里），每段都是能独立成立的短句；一句话说完就不必写。',
    stickerPrompt,
    voicePrompt,
  ].filter(Boolean).join('\n')
}
