/**
 * AGI 原生意图时间轴引擎（Unified AGI Agenda）
 * ============================================================================
 * 将日程从“独立盲盒 LLM 剧本生成器”收敛为 AGI 内核在时间轴上的自然投影：
 *   1. 硬锚层（anchor / realized）：
 *      - 生理节律窗（作息 + 午休 + 14天睡眠债），严禁活动侵入睡眠/午休时段
 *      - 真实约定（followups 到期提醒 + important_dates + 聊天中改写的 source='chat' 项）
 *      - 已发生真实行为（idle_activities：逛贴吧/刷B站/自主探索/读书，实时反写为 realized）
 *   2. 意图涌现层（intent）：
 *      - 直接读取 PurposeEngine 驱动向量、Exploration 课题、Bookshelf 在读书、
 *        EmotionState 情绪、实时天气、法定节假日/调休与主人活跃时段
 *      - 全程仅产出客观状态（title / kind / busy_level / location / source），
 *        彻底禁止预写带假想对话冲突的“角色原话感想”，防止污染前台回复
 *   3. 跨零点衔接 & 低侵入背景感知：
 *      - 睡眠/午休状态绝对优先，不被过期/冲突日程覆盖
 *      - 前台上下文绝不注入 note 字段，只输出极简客观背景
 */

import { shanghaiNow } from './store.mjs'

export const VALID_SCHEDULE_KINDS = Object.freeze(['anchor', 'routine', 'intent', 'realized'])
export const VALID_BUSY_LEVELS = Object.freeze(['free', 'light', 'busy'])

const BAD_WEATHER_RE = /(?:雨|雪|雷|台风|冰雹|大风|雾霾|沙尘|寒潮)/
const REALIZABLE_IDLE_KINDS = new Set([
  'tieba_browse',
  'tieba_interact',
  'bilibili_watch',
  'bilibili_interact',
  'explore',
  'bookshelf_read',
  'diary',
  'dream',
])

export function parseHhmmToMinutes(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim())
  if (!m) return -1
  const h = Number(m[1])
  const min = Number(m[2])
  if (!Number.isInteger(h) || !Number.isInteger(min) || h < 0 || h > 23 || min < 0 || min > 59) return -1
  return h * 60 + min
}

export function minutesToHhmm(totalMinutes) {
  const norm = ((Math.round(Number(totalMinutes) || 0) % 1440) + 1440) % 1440
  const hh = String(Math.floor(norm / 60)).padStart(2, '0')
  const mm = String(norm % 60).padStart(2, '0')
  return `${hh}:${mm}`
}

export function normalizeScheduleKind(kind) {
  const k = String(kind || '').trim().toLowerCase()
  return VALID_SCHEDULE_KINDS.includes(k) ? k : 'intent'
}

export function normalizeBusyLevel(level, title = '') {
  const lv = String(level || '').trim().toLowerCase()
  if (VALID_BUSY_LEVELS.includes(lv)) return lv
  if (/(?:专注|开会|上课|学习|写作业|工作|忙着|外出|出门|做饭|洗澡|运动|健身|赶路|打扫|采购)/.test(String(title || ''))) {
    return 'busy'
  }
  if (/(?:查查|调研|整理|写日记|记着|提醒|复习)/.test(String(title || ''))) {
    return 'light'
  }
  return 'free'
}

/**
 * 清洗标题：保证只保留客观简短的活动名，剔除任何引号、括号内心戏与假想对白。
 */
export function sanitizeObjectiveTitle(raw, fallback = '小屋日常') {
  let s = String(raw || '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/[“”"'「」『』]/g, '')
    .replace(/[（(][^）)]{0,120}[）)]/g, '')
    .replace(/(?:谁要是|少管我|我当场|才不管|哼|哈呀|别来烦).*/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!s) s = fallback
  return s.slice(0, 28)
}

/**
 * 根据作息设置、午休与睡眠债，计算当日严格合法的清醒时间窗列表（分钟区间 [start, end]，均在 0..1439）。
 */
export function computeAwakeWindows({ settings = {}, sleepDebt = null } = {}) {
  const lifeCfg = settings?.life || {}
  const wakeHour = Math.max(0, Math.min(23, Number(lifeCfg.wake_hour ?? 8)))
  const sleepHour = Math.max(0, Math.min(23, Number(lifeCfg.sleep_hour ?? lifeCfg.sleep_start_hour ?? 23)))
  const napEnabled = lifeCfg.nap_enabled !== false
  const napStart = Math.max(0, Math.min(23, Number(lifeCfg.nap_start_hour ?? 13)))
  const napEnd = Math.max(0, Math.min(23, Number(lifeCfg.nap_end_hour ?? 14)))

  // 若睡眠债较重（>= 4.5h），早晨起床后给 30 分钟自然缓冲
  const debtHours = Number(sleepDebt?.debtHours || 0)
  const wakeOffset = debtHours >= 4.5 ? 30 : 15

  let awakeStart = wakeHour * 60 + wakeOffset
  let awakeEnd
  if (sleepHour === wakeHour) {
    awakeStart = 8 * 60 + 15
    awakeEnd = 22 * 60 + 45
  } else if (sleepHour > wakeHour) {
    awakeEnd = Math.max(awakeStart + 60, sleepHour * 60 - 15)
  } else {
    // 跨午夜作息（如 wake=9, sleep=1）：当日清醒窗到 23:45
    awakeEnd = 23 * 60 + 45
  }
  awakeStart = Math.max(0, Math.min(1410, awakeStart))
  awakeEnd = Math.max(awakeStart + 60, Math.min(1435, awakeEnd))

  const napStartMin = napStart * 60
  const napEndMin = napEnd * 60
  if (napEnabled && napEndMin > napStartMin && napStartMin > awakeStart + 30 && napEndMin < awakeEnd - 30) {
    return [
      { start: awakeStart, end: napStartMin },
      { start: napEndMin, end: awakeEnd },
    ]
  }
  return [{ start: awakeStart, end: awakeEnd }]
}

/** 将占用区间从可用清醒窗中扣除，返回剩余空闲段 */
function subtractOccupied(windows, occupied) {
  let free = windows.map(w => ({ ...w }))
  for (const occ of occupied) {
    const next = []
    for (const seg of free) {
      if (occ.end <= seg.start || occ.start >= seg.end) {
        next.push(seg)
      } else {
        if (occ.start > seg.start) next.push({ start: seg.start, end: occ.start })
        if (occ.end < seg.end) next.push({ start: occ.end, end: seg.end })
      }
    }
    free = next
  }
  return free.filter(s => s.end - s.start >= 45)
}

/** 从 AGI 各子系统汇总今日事实、生理、动机与兴趣信号 */
export function collectAgiSignals({
  store,
  cal,
  settings = {},
  weather = null,
  sleepDebt = null,
  ownerRhythm = null,
  purposeEngine = null,
  emotionState = null,
  exploration = null,
  bookshelf = null,
  memoryAdapter = null,
  now = () => Date.now(),
} = {}) {
  const ownerQq = String(settings?.onebot?.owner_qq || '').trim()
  const locationDefault = String(settings?.life?.location_text || '大肥鱼的小屋').trim() || '大肥鱼的小屋'

  // 1. 今日到期的真实约定/提醒（followups）
  const followupsDueToday = []
  if (store && typeof store.listFollowups === 'function' && ownerQq) {
    try {
      const rows = store.listFollowups(ownerQq, ['open', 'followup_review']) || []
      for (const row of rows) {
        const dueAt = Number(row?.due_at || 0)
        if (dueAt > 0) {
          const dt = shanghaiNow(dueAt)
          if (dt.date === cal.date) {
            followupsDueToday.push({
              id: row.id,
              topic: String(row.topic || '').trim(),
              dueMin: dt.totalMinutes,
            })
          }
        }
      }
    } catch {}
  }

  // 2. 今日重要日子
  const importantDatesToday = []
  if (store && typeof store.listImportantDates === 'function') {
    try {
      for (const d of store.listImportantDates() || []) {
        if (Number(d.month) === cal.month && Number(d.day) === cal.day) {
          importantDatesToday.push({ id: d.id, title: String(d.title || '').trim(), kind: d.kind || 'custom' })
        }
      }
    } catch {}
  }

  // 3. PurposeEngine 驱动与高置信目标
  let dominantDrive = 'curious'
  let drives = {}
  let topGoals = []
  try {
    const snap = purposeEngine?.snapshot?.()
    if (snap?.drives) {
      drives = { ...snap.drives }
      let bestVal = -1
      for (const [k, v] of Object.entries(snap.drives)) {
        if (Number(v) > bestVal) {
          bestVal = Number(v)
          dominantDrive = k
        }
      }
    }
    if (Array.isArray(snap?.goals)) {
      topGoals = snap.goals
        .filter(g => g?.status !== 'stale' && Number(g?.confidence || 0) >= 0.5)
        .sort((a, b) => Number(b.confidence || 0) - Number(a.confidence || 0))
        .slice(0, 3)
    }
  } catch {}

  // 4. EmotionState 情绪
  let emotion = { valence: 0, arousal: 0, dominance: 0, mood: '平静' }
  try {
    const es = emotionState?.snapshot?.()
    if (es) emotion = { ...emotion, ...es }
  } catch {}

  // 5. Exploration 兴趣课题
  let exploreTopic = null
  try {
    const list = exploration?.list?.(8) || []
    exploreTopic = list.find(t => t?.status === 'queued') || list.find(t => t?.status === 'done') || null
  } catch {}

  // 6. Bookshelf 在读书目
  let readingBook = null
  try {
    const books = bookshelf?.snapshot?.(now())?.books || []
    readingBook = books.find(b => b?.status === 'reading') || books.find(b => b?.status === 'queued') || null
  } catch {}

  // 7. 当天已保存的“不可覆盖项”（聊天约定 source='chat' 与已发生 realized）
  const preservedItems = []
  if (store && typeof store.getSchedule === 'function') {
    try {
      for (const row of store.getSchedule(cal.date) || []) {
        if (row?.source === 'chat' || row?.kind === 'realized') {
          preservedItems.push(row)
        }
      }
    } catch {}
  }

  // 8. 当天已经发生的真实后台行为（idle_activities）
  const realizedIdle = []
  if (store && typeof store.listIdleActivities === 'function') {
    try {
      for (const act of store.listIdleActivities(16) || []) {
        if (!REALIZABLE_IDLE_KINDS.has(String(act?.kind || ''))) continue
        const at = Number(act?.created_at || 0)
        if (!at) continue
        const t = shanghaiNow(at)
        if (t.date !== cal.date) continue
        realizedIdle.push({
          id: act.id,
          kind: act.kind,
          summary: String(act.summary || '').trim(),
          startMin: t.totalMinutes,
        })
      }
    } catch {}
  }

  // 9. 最近日记 / 记忆线索（只做极短客观参考）
  let recentDiarySnippet = ''
  if (store && typeof store.listDiaries === 'function') {
    try {
      const latest = (store.listDiaries({ kind: 'diary', limit: 2 }) || [])[0]
      if (latest?.content) recentDiarySnippet = String(latest.content).slice(0, 70)
    } catch {}
  }

  let recentMemories = []
  try {
    const v5 = memoryAdapter?.engine?.listMemories?.({ personaId: 'default', layer: 'dynamic', limit: 4 })?.items || []
    recentMemories = v5.map(m => String(m?.content || '').slice(0, 48)).filter(Boolean)
  } catch {}

  return {
    cal,
    locationDefault,
    weather,
    sleepDebt: sleepDebt || { debtHours: 0, feeling: '' },
    ownerRhythm: ownerRhythm || null,
    followupsDueToday,
    importantDatesToday,
    dominantDrive,
    drives,
    topGoals,
    emotion,
    exploreTopic,
    readingBook,
    preservedItems,
    realizedIdle,
    recentDiarySnippet,
    recentMemories,
    tiebaEnabled: settings?.tieba?.enabled !== false,
    bilibiliEnabled: settings?.bilibili?.enabled === true,
  }
}

/** 将真实后台行为（idle_activities）映射为简洁客观的已发生日程标题 */
export function mapIdleActivityToRealizedTitle({ kind = '', summary = '' } = {}) {
  const k = String(kind || '').trim()
  const s = String(summary || '').trim()
  if (k === 'tieba_browse' || k === 'tieba_interact') {
    const bar = /(?:逛|刷|去)(?:了(?:会儿|一下)?|过)?([^\s，。！？,「」《》]{1,10}吧)/.exec(s)?.[1]
    return bar ? `逛了会儿${bar}` : '逛了会儿贴吧'
  }
  if (k === 'bilibili_watch' || k === 'bilibili_interact') return '刷了会儿B站视频'
  if (k === 'explore') {
    const topic = /[「《]([^」》]{2,14})[」》]/.exec(s)?.[1]
    return topic ? `查了「${topic}」资料` : '查了点兴趣资料'
  }
  if (k === 'bookshelf_read') {
    const book = /《([^》]{1,14})》/.exec(s)?.[1]
    return book ? `翻了会儿《${book}》` : '翻了会儿书'
  }
  if (k === 'diary') return '写了今天的日记'
  if (k === 'dream') return '记下了刚醒的梦境'
  return sanitizeObjectiveTitle(s, '在小屋忙了会儿')
}

/**
 * 纯确定性 AGI 意图时间轴构建器（零 LLM 也能产出高质量、完全贴合内核状态的日程）
 */
export function buildDeterministicAgiAgenda(signals, { settings = {} } = {}) {
  const awakeWindows = computeAwakeWindows({ settings, sleepDebt: signals.sleepDebt })
  const loc = signals.locationDefault || '大肥鱼的小屋'
  const anchors = []
  const occupied = []

  const pushUniqueAnchor = (item) => {
    const sMin = parseHhmmToMinutes(item.start_time)
    const eMin = parseHhmmToMinutes(item.end_time)
    if (sMin < 0 || eMin <= sMin) return
    if (item.source_ref && anchors.some(a => a.source_ref === item.source_ref)) return
    anchors.push(item)
    occupied.push({ start: sMin, end: eMin })
  }

  // A. 保留聊天中主动约定/修改的项 + 已有 realized 项
  for (const row of signals.preservedItems || []) {
    pushUniqueAnchor({
      start_time: String(row.start_time || '10:00').slice(0, 5),
      end_time: String(row.end_time || '11:00').slice(0, 5),
      title: sanitizeObjectiveTitle(row.title, '约定安排'),
      note: String(row.note || '').slice(0, 120),
      status: String(row.status || (row.kind === 'realized' ? 'done' : 'planned')),
      kind: normalizeScheduleKind(row.kind || (row.source === 'chat' ? 'anchor' : 'realized')),
      busy_level: normalizeBusyLevel(row.busy_level, row.title),
      location: String(row.location || loc).slice(0, 40),
      source: String(row.source || 'chat'),
      source_ref: String(row.source_ref || ''),
    })
  }

  // B. 今日到期的 followups（硬锚）
  for (const f of (signals.followupsDueToday || []).slice(0, 3)) {
    const sMin = Math.max(0, Math.min(1395, f.dueMin))
    const eMin = Math.min(1435, sMin + 35)
    pushUniqueAnchor({
      start_time: minutesToHhmm(sMin),
      end_time: minutesToHhmm(eMin),
      title: sanitizeObjectiveTitle(`记着：${f.topic}`, '提醒事项'),
      note: '来源：AGI约定提醒',
      status: 'planned',
      kind: 'anchor',
      busy_level: 'light',
      location: loc,
      source: 'followup',
      source_ref: `followup:${f.id}`,
    })
  }

  // C. 今日已发生的真实后台行为（realized）
  for (const act of (signals.realizedIdle || []).slice(0, 4)) {
    const sMin = Math.max(0, Math.min(1410, act.startMin))
    const eMin = Math.min(1435, sMin + 20)
    const ref = `idle:${act.id}`
    if (anchors.some(a => a.source_ref === ref)) continue
    // 合并 25 分钟内相邻的同类后台行为，避免列表碎片化
    const dupNear = anchors.find(a => a.kind === 'realized' && Math.abs(parseHhmmToMinutes(a.start_time) - sMin) <= 25)
    if (dupNear) continue
    pushUniqueAnchor({
      start_time: minutesToHhmm(sMin),
      end_time: minutesToHhmm(eMin),
      title: mapIdleActivityToRealizedTitle(act),
      note: '来源：今日真实动态',
      status: 'done',
      kind: 'realized',
      busy_level: 'free',
      location: loc,
      source: 'idle',
      source_ref: ref,
    })
  }

  // D. 构造候选意图池（严格按 AGI 真实状态排优先级）
  const coldOrBadWeather = Boolean(
    signals.weather && (
      Number(signals.weather.temp_c) <= 4 ||
      Number(signals.weather.temp_c) >= 35 ||
      BAD_WEATHER_RE.test(String(signals.weather.text || ''))
    )
  )
  const lowEnergyOrMood = Number(signals.sleepDebt?.debtHours || 0) >= 4 || Number(signals.emotion?.valence || 0) <= -0.25
  const isHoliday = Boolean(signals.cal?.is_holiday)
  const holidayTag = isHoliday ? String(signals.cal?.workday_label || '').replace(/^法定节假日·?/, '') : ''

  const intentPool = []

  if (signals.importantDatesToday?.length) {
    const d = signals.importantDatesToday[0]
    intentPool.push({
      title: sanitizeObjectiveTitle(`记着今天是${d.title}`),
      note: '来源：重要纪念日',
      busy_level: 'free',
      source: 'date',
      source_ref: `date:${d.id}`,
      prefBand: 'morning',
    })
  }

  if (signals.readingBook?.title) {
    intentPool.push({
      title: sanitizeObjectiveTitle(`在小屋翻会儿《${signals.readingBook.title}》`),
      note: '来源：AGI书架在读',
      busy_level: 'free',
      source: 'bookshelf',
      source_ref: `book:${signals.readingBook.id || signals.readingBook.title}`,
      prefBand: 'afternoon',
    })
  }

  if (signals.exploreTopic?.topic) {
    intentPool.push({
      title: sanitizeObjectiveTitle(`查查「${signals.exploreTopic.topic}」相关资料`),
      note: '来源：AGI好奇探索',
      busy_level: 'light',
      source: 'exploration',
      source_ref: `explore:${signals.exploreTopic.id || signals.exploreTopic.topic}`,
      prefBand: 'late_morning',
    })
  }

  if (signals.tiebaEnabled || signals.bilibiliEnabled) {
    const communityTitle = signals.tiebaEnabled && signals.bilibiliEnabled
      ? '逛贴吧、刷会儿B站'
      : signals.tiebaEnabled ? '逛贴吧看新鲜帖子' : '刷会儿B站视频'
    intentPool.push({
      title: communityTitle,
      note: `来源：AGI驱动(${signals.dominantDrive})`,
      busy_level: 'free',
      source: 'purpose',
      source_ref: `drive:${signals.dominantDrive}`,
      prefBand: 'afternoon',
    })
  }

  // 主人活跃高峰段：安排松弛陪伴/整理时段
  const ownerPeaks = Array.isArray(signals.ownerRhythm?.peak_hours) ? signals.ownerRhythm.peak_hours : []
  const eveningPeak = ownerPeaks.some(h => h >= 19 && h <= 23)
  intentPool.push({
    title: eveningPeak
      ? '晚间在小屋听歌摸鱼、顺便等主人聊天'
      : (isHoliday && holidayTag ? `${holidayTag}晚间在小屋听歌休息` : '晚间听歌发呆、整理今天记事'),
    note: eveningPeak ? '来源：主人活跃时段适配' : '来源：晚间节律',
    busy_level: 'free',
    source: 'rhythm',
    source_ref: 'rhythm:evening',
    prefBand: 'evening',
  })

  intentPool.push({
    title: lowEnergyOrMood
      ? '慢节奏开机、喝水缓神'
      : (coldOrBadWeather ? '窝在暖和的小屋喝水看窗外' : '醒来喝水、整理小屋桌面'),
    note: lowEnergyOrMood ? '来源：睡眠债/情绪缓冲' : (coldOrBadWeather ? '来源：天气适配' : '来源：晨间节律'),
    busy_level: 'free',
    source: 'rhythm',
    source_ref: 'rhythm:morning',
    prefBand: 'morning',
  })

  intentPool.push({
    title: coldOrBadWeather ? '宅在小屋听歌发呆' : '看会儿书、听歌放松',
    note: '来源：日常节律',
    busy_level: 'free',
    source: 'rhythm',
    source_ref: 'rhythm:midday',
    prefBand: 'afternoon',
  })

  // E. 把剩余空闲清醒段切成 3~5 个自然时间块（每块 90~180 分钟），按偏好段位匹配候选意图
  const freeGaps = subtractOccupied(awakeWindows, occupied)
  const slots = []
  for (const gap of freeGaps) {
    const len = gap.end - gap.start
    const count = len >= 330 ? 3 : len >= 180 ? 2 : 1
    const step = Math.floor(len / count)
    for (let i = 0; i < count; i++) {
      const s = gap.start + i * step
      const e = i === count - 1 ? gap.end : Math.min(gap.end, s + step - 10)
      if (e - s >= 45) slots.push({ start: s, end: e })
    }
  }

  const bandOf = (startMin) => {
    if (startMin < 10 * 60 + 30) return 'morning'
    if (startMin < 13 * 60) return 'late_morning'
    if (startMin < 18 * 60 + 30) return 'afternoon'
    return 'evening'
  }

  const usedPool = new Set()
  const intents = []
  for (const slot of slots.slice(0, 5)) {
    const band = bandOf(slot.start)
    let pickIdx = intentPool.findIndex((p, idx) => !usedPool.has(idx) && p.prefBand === band)
    if (pickIdx < 0) pickIdx = intentPool.findIndex((_, idx) => !usedPool.has(idx))
    if (pickIdx < 0) break
    usedPool.add(pickIdx)
    const picked = intentPool[pickIdx]
    intents.push({
      start_time: minutesToHhmm(slot.start),
      end_time: minutesToHhmm(slot.end),
      title: picked.title,
      note: picked.note,
      status: 'planned',
      kind: 'intent',
      busy_level: normalizeBusyLevel(picked.busy_level, picked.title),
      location: loc,
      source: picked.source,
      source_ref: picked.source_ref,
    })
  }

  const merged = [...anchors, ...intents].sort((a, b) => parseHhmmToMinutes(a.start_time) - parseHhmmToMinutes(b.start_time))
  return { items: merged, awakeWindows }
}

/**
 * 可选轻量 LLM 润色：仅对 intent 时段做自然客观的活动命名，绝不覆盖 anchor/chat/realized，
 * 严禁生成第一人称台词/感想/假想冲突，且严格校核时间落在清醒窗内。
 */
export async function planAgiAgenda({
  signals,
  settings = {},
  llmCall = null,
} = {}) {
  const { items: baseItems, awakeWindows } = buildDeterministicAgiAgenda(signals, { settings })
  if (typeof llmCall !== 'function') return baseItems

  const intentIndices = []
  baseItems.forEach((item, idx) => {
    if (item.kind === 'intent') intentIndices.push(idx)
  })
  if (!intentIndices.length) return baseItems

  const weatherText = signals.weather ? `${signals.weather.city || ''} ${signals.weather.text} ${signals.weather.temp_c}°C`.trim() : '未知'
  const slotsDesc = intentIndices.map((idx, n) => {
    const it = baseItems[idx]
    return `${n + 1}. ${it.start_time}-${it.end_time}（当前草稿：${it.title}，来源：${it.source}）`
  }).join('\n')

  const contextHints = [
    `日期：${signals.cal.date} ${signals.cal.weekday}（${signals.cal.workday_label}）`,
    `天气：${weatherText}`,
    signals.sleepDebt?.feeling ? `体感：${signals.sleepDebt.feeling}` : '',
    signals.readingBook?.title ? `在读书：《${signals.readingBook.title}》` : '',
    signals.exploreTopic?.topic ? `好奇课题：${signals.exploreTopic.topic}` : '',
    signals.importantDatesToday?.length ? `今日纪念日：${signals.importantDatesToday.map(d => d.title).join('、')}` : '',
    signals.recentMemories?.length ? `近期记忆线索：${signals.recentMemories.slice(0, 2).join('；')}` : '',
  ].filter(Boolean).join('\n')

  const prompt = `你是 AGI 生活意图规划器，为「${settings.role_name || '大肥鱼'}」润色今日清醒时段的客观活动名称。
背景事实：
${contextHints}

待润色时段（严格保持条数与时间不变，只优化 title 与 busy_level）：
${slotsDesc}

硬性规则：
1. 只返回纯 JSON 数组，长度必须为 ${intentIndices.length}，每项仅包含 {"title":"4-14字客观活动名","busy_level":"free|light|busy"}。
2. title 必须是客观简短状态描述（如“在小屋听歌翻书”“逛贴吧看热帖”“整理桌面喝热茶”），严禁写第一人称内心独白、台词、吐槽、感叹号或假想对话。
3. 结合天气、节假日与真实兴趣，天冷/恶劣天气以室内活动为主。`

  try {
    const raw = await llmCall(prompt, { usePersona: false, thinking: false, maxTokens: 280 })
    const match = String(raw || '').match(/\[[\s\S]*\]/)
    if (!match) return baseItems
    const parsed = JSON.parse(match[0])
    if (!Array.isArray(parsed) || parsed.length !== intentIndices.length) return baseItems

    const refined = baseItems.map(it => ({ ...it }))
    for (let i = 0; i < intentIndices.length; i++) {
      const idx = intentIndices[i]
      const cand = parsed[i]
      if (!cand || typeof cand !== 'object') continue
      const cleanTitle = sanitizeObjectiveTitle(cand.title, '')
      if (cleanTitle && cleanTitle.length >= 2) {
        refined[idx].title = cleanTitle
      }
      refined[idx].busy_level = normalizeBusyLevel(cand.busy_level, refined[idx].title)
    }
    // 再次确保全部 intent 落在合法清醒窗内
    return refined.filter(it => {
      if (it.kind !== 'intent') return true
      const s = parseHhmmToMinutes(it.start_time)
      const e = parseHhmmToMinutes(it.end_time)
      return awakeWindows.some(w => s >= w.start - 5 && e <= w.end + 5)
    })
  } catch {
    return baseItems
  }
}

/**
 * 同步某一日程列表各条目的 status（planned / active / done），并返回当前命中项与下一项。
 * 支持跨午夜衔接（00:00~03:59 查找前一日跨夜条）。
 */
export function resolveActiveAgendaItem({
  todayItems = [],
  yesterdayItems = [],
  curMin = 0,
  curTime = '00:00',
  sleepStage = 'awake',
} = {}) {
  const statusUpdates = []
  let active = null
  let next = null

  for (const item of todayItems || []) {
    if (item.status === 'cancelled') continue
    if (item.kind === 'realized') {
      if (item.status !== 'done') statusUpdates.push({ id: item.id, status: 'done' })
      continue
    }
    const sMin = parseHhmmToMinutes(item.start_time)
    const eMin = parseHhmmToMinutes(item.end_time)
    let nextStatus
    if (sMin >= 0 && eMin >= 0) {
      if (eMin >= sMin) {
        nextStatus = curMin < sMin ? 'planned' : curMin <= eMin ? 'active' : 'done'
      } else {
        nextStatus = (curMin >= sMin || curMin <= eMin) ? 'active' : 'planned'
      }
    } else {
      nextStatus = curTime < item.start_time ? 'planned' : curTime <= item.end_time ? 'active' : 'done'
    }
    if (nextStatus === 'active') {
      // 重叠时：硬锚点（anchor / chat）优先于普通意图；同类优先更具体（开始更晚或跨度更短）的条目
      const curPri = active ? (active.kind === 'anchor' ? 2 : 1) : 0
      const candPri = item.kind === 'anchor' ? 2 : 1
      if (!active || candPri > curPri || (candPri === curPri && sMin >= parseHhmmToMinutes(active.start_time))) {
        active = { ...item, status: nextStatus }
      }
    }
    if (nextStatus === 'planned' && !next) next = { ...item, status: nextStatus }
    if (nextStatus !== item.status) statusUpdates.push({ id: item.id, status: nextStatus })
  }

  // 凌晨 00:00~03:59 若今日无 active，检查昨日跨午夜时段（end < start 且 curMin <= end）
  if (!active && curMin < 240 && Array.isArray(yesterdayItems) && yesterdayItems.length) {
    for (const item of yesterdayItems) {
      if (item.status === 'cancelled' || item.kind === 'realized') continue
      const sMin = parseHhmmToMinutes(item.start_time)
      const eMin = parseHhmmToMinutes(item.end_time)
      if (sMin >= 0 && eMin >= 0 && eMin < sMin && curMin <= eMin) {
        active = { ...item, status: 'active' }
        break
      }
    }
  }

  // 睡眠或午休态绝对优先：绝不返回冲突的清醒活动
  if (sleepStage === 'sleeping' || sleepStage === 'napping') {
    active = null
  }

  return { active, next, statusUpdates }
}
