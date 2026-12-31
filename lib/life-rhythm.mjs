/**
 * Tier 3 拟人作息深化引擎（借鉴 AstrBot private_companion physiology / rest_gate / annual_calendar / contact_pause / weather_change）
 * ============================================================================
 * 纯 Node.js 数学与确定性日历引擎，零 LLM、零人格稀释：
 *   - P6  getCnWorkdayInfo：2026-2027 中国法定节假日与周末调休上班日识别
 *   - P2  createSleepDebtTracker：双过程 14 天指数衰减睡眠债 + 午休缓解（只输出自然体感词，永不报数值）
 *   - P3  evaluateRestGate：睡眠回复闸门 + 硬危机/急事 100% 穿透唤醒
 *   - P7/P12 createContactPauseGuard：临时暂停主动联系约定 + 约前 45 分钟静默保护窗
 *   - P23 detectWeatherShift：同地温差 >=8℃ 或暴雨/雷暴/台风/大雪剧变检测
 */

const SLEEP_DEBT_KV = 'sleep_debt_v1'
const CONTACT_PAUSE_KV = 'contact_pause_v1'

// 2026-2027 中国法定节假日与调休上班日表（YYYY-MM-DD）
const CN_HOLIDAYS = Object.freeze({
  // 2026
  '2026-01-01': '元旦', '2026-01-02': '元旦', '2026-01-03': '元旦',
  '2026-02-15': '春节', '2026-02-16': '除夕', '2026-02-17': '春节', '2026-02-18': '春节',
  '2026-02-19': '春节', '2026-02-20': '春节', '2026-02-21': '春节', '2026-02-22': '春节', '2026-02-23': '春节',
  '2026-04-04': '清明节', '2026-04-05': '清明节', '2026-04-06': '清明节',
  '2026-05-01': '劳动节', '2026-05-02': '劳动节', '2026-05-03': '劳动节', '2026-05-04': '劳动节', '2026-05-05': '劳动节',
  '2026-06-19': '端午节', '2026-06-20': '端午节', '2026-06-21': '端午节',
  '2026-09-25': '中秋节', '2026-09-26': '中秋节', '2026-09-27': '中秋节',
  '2026-10-01': '国庆节', '2026-10-02': '国庆节', '2026-10-03': '国庆节', '2026-10-04': '国庆节',
  '2026-10-05': '国庆节', '2026-10-06': '国庆节', '2026-10-07': '国庆节',
  // 2027
  '2027-01-01': '元旦', '2027-01-02': '元旦', '2027-01-03': '元旦',
  '2027-02-05': '除夕', '2027-02-06': '春节', '2027-02-07': '春节', '2027-02-08': '春节',
  '2027-02-09': '春节', '2027-02-10': '春节', '2027-02-11': '春节',
  '2027-04-03': '清明节', '2027-04-04': '清明节', '2027-04-05': '清明节',
  '2027-05-01': '劳动节', '2027-05-02': '劳动节', '2027-05-03': '劳动节', '2027-05-04': '劳动节', '2027-05-05': '劳动节',
  '2027-06-09': '端午节', '2027-06-10': '端午节', '2027-06-11': '端午节',
  '2027-09-15': '中秋节', '2027-09-16': '中秋节', '2027-09-17': '中秋节',
  '2027-10-01': '国庆节', '2027-10-02': '国庆节', '2027-10-03': '国庆节', '2027-10-04': '国庆节',
  '2027-10-05': '国庆节', '2027-10-06': '国庆节', '2027-10-07': '国庆节',
})

const CN_MAKEUP_WORKDAYS = new Set([
  '2026-01-04', '2026-02-14', '2026-02-28', '2026-05-09', '2026-09-20', '2026-10-10',
  '2027-02-14', '2027-05-08', '2027-09-26', '2027-10-09',
])

/**
 * 1. P6：识别指定北京时间日期是否为法定节假日 / 周末调休上班日 / 普通周末 / 工作日
 */
export function getCnWorkdayInfo(dateStr = '') {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || '').trim())
  if (!m) return { isHoliday: false, isMakeupWorkday: false, isRestDay: false, label: '工作日' }
  const key = `${m[1]}-${m[2]}-${m[3]}`
  if (CN_HOLIDAYS[key]) {
    return { isHoliday: true, isMakeupWorkday: false, isRestDay: true, label: `法定节假日·${CN_HOLIDAYS[key]}` }
  }
  if (CN_MAKEUP_WORKDAYS.has(key)) {
    return { isHoliday: false, isMakeupWorkday: true, isRestDay: false, label: '调休上班日' }
  }
  const dow = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay()
  const isWeekend = dow === 0 || dow === 6
  return {
    isHoliday: false,
    isMakeupWorkday: false,
    isRestDay: isWeekend,
    label: isWeekend ? '周末休息日' : '工作日',
  }
}

/**
 * 2. P2：双过程 14 天指数衰减睡眠债引擎（只输出自然体感词，永不吐冷冰冰数值）
 */
export function createSleepDebtTracker({ store = null, targetHours = 7.5, now = () => Date.now() } = {}) {
  const state = {
    debtHours: 0, // 0 ~ 14 小时
    lastDate: '',
    napMinutesToday: 0,
    updatedAt: now(),
  }

  function persist() {
    if (!store || typeof store.setKv !== 'function') return
    try { store.setKv(SLEEP_DEBT_KV, state) } catch {}
  }

  if (store && typeof store.getKv === 'function') {
    try {
      const saved = store.getKv(SLEEP_DEBT_KV, null)
      if (saved && typeof saved === 'object') {
        state.debtHours = Math.max(0, Math.min(14, Number(saved.debtHours || 0)))
        state.lastDate = String(saved.lastDate || '')
        state.napMinutesToday = Math.max(0, Math.min(60, Number(saved.napMinutesToday || 0)))
        state.updatedAt = Number(saved.updatedAt || now())
      }
    } catch {}
  }

  return {
    recordNightSleep({ date = '', sleptHours = 7.5 } = {}) {
      const h = Math.max(0, Math.min(14, Number(sleptHours) || 0))
      const deficit = Math.max(0, targetHours - h)
      // 睡饱一夜按 0.85 指数偿还历史睡眠债，熬夜则累加
      const next = h >= targetHours
        ? state.debtHours * 0.85 - Math.min(1.5, (h - targetHours) * 0.6)
        : state.debtHours * 0.92 + deficit
      state.debtHours = Number(Math.max(0, Math.min(14, next)).toFixed(2))
      if (date) state.lastDate = String(date)
      state.napMinutesToday = 0
      state.updatedAt = now()
      persist()
      return this.snapshot()
    },

    recordNap(minutes = 30) {
      const m = Math.max(0, Math.min(60 - state.napMinutesToday, Number(minutes) || 0))
      if (m <= 0) return this.snapshot()
      state.napMinutesToday += m
      state.debtHours = Number(Math.max(0, state.debtHours - (m / 60) * 0.65).toFixed(2))
      state.updatedAt = now()
      persist()
      return this.snapshot()
    },

    snapshot() {
      const d = state.debtHours
      const feeling = d >= 5.5
        ? '连着熬夜眼皮直打架，有点困顿'
        : d >= 2.5
          ? '昨天睡得稍浅，略微有点犯困'
          : d <= 0.6
            ? '睡得很足，精神头挺好'
            : ''
      return {
        debtHours: state.debtHours,
        napMinutesToday: state.napMinutesToday,
        feeling,
        lastDate: state.lastDate,
      }
    },
  }
}

/**
 * 3. P3：睡眠回复闸门（睡着时硬危机 100% 穿透唤醒；非急事可按开关延期或带刚被吵醒体感）
 */
const HARD_CRISIS_RE = /(?:救命|急事|出事|出大事|医院|急诊|晕倒|发烧|流血|车祸|着火|被盗|报警|崩溃|受不了了|大哭|快醒醒|紧急|SOS)/i

export function hasHardCrisisSignal(text = '') {
  return HARD_CRISIS_RE.test(String(text || '').trim())
}

export function evaluateRestGate({ sleepStage = 'awake', text = '', restGateEnabled = false } = {}) {
  if (sleepStage !== 'sleeping') {
    return { defer: false, crisisBypass: false, sleepContextNote: '' }
  }
  if (hasHardCrisisSignal(text)) {
    return {
      defer: false,
      crisisBypass: true,
      sleepContextNote: '【刚被紧急消息惊醒】对方发来急事，你立刻清醒认真接住，先安抚和帮忙。',
    }
  }
  if (restGateEnabled) {
    return { defer: true, crisisBypass: false, sleepContextNote: '' }
  }
  return {
    defer: false,
    crisisBypass: false,
    sleepContextNote: '【刚被半夜消息轻轻吵醒】你本来睡着了，回复可以带一点迷迷糊糊的自然感。',
  }
}

/**
 * 4. P7 + P12：临时暂停主动联系约定 & 约前 45 分钟静默保护窗
 */
export function createContactPauseGuard({ store = null, now = () => Date.now() } = {}) {
  const pauses = new Map() // userId -> { until, reason, setAt }

  function persist() {
    if (!store || typeof store.setKv !== 'function') return
    try {
      const obj = {}
      const t = now()
      for (const [k, v] of pauses.entries()) {
        if (v.until > t) obj[k] = v
      }
      store.setKv(CONTACT_PAUSE_KV, obj)
    } catch {}
  }

  if (store && typeof store.getKv === 'function') {
    try {
      const saved = store.getKv(CONTACT_PAUSE_KV, null)
      if (saved && typeof saved === 'object') {
        const t = now()
        for (const [k, v] of Object.entries(saved)) {
          if (v && Number(v.until) > t) pauses.set(k, v)
        }
      }
    } catch {}
  }

  return {
    pause(userId, { durationHours = 24, reason = '用户约定临时暂停' } = {}) {
      const uid = String(userId || '')
      if (!uid) return null
      const t = now()
      const hrs = Math.max(0.5, Math.min(24 * 14, Number(durationHours) || 24))
      const entry = { until: t + hrs * 3600000, reason: String(reason || '').slice(0, 60), setAt: t }
      pauses.set(uid, entry)
      persist()
      return entry
    },

    resume(userId) {
      const uid = String(userId || '')
      const had = pauses.delete(uid)
      if (had) persist()
      return had
    },

    checkBlocked(userId, { upcomingFollowups = [], nowMs = now(), preWindowMs = 45 * 60000 } = {}) {
      const uid = String(userId || '')
      const p = pauses.get(uid)
      if (p) {
        if (nowMs < p.until) {
          return { blocked: true, reason: `临时暂停主动联系中（${p.reason}）`, until: p.until }
        }
        pauses.delete(uid)
        persist()
      }
      // P7：约前静默保护窗（未来 45 分钟内有正式提醒/约定，挡住无关闲聊式主动消息）
      for (const f of upcomingFollowups || []) {
        const due = Number(f?.due_at || f?.remind_at || 0)
        if (due > nowMs && (due - nowMs) <= preWindowMs) {
          return { blocked: true, reason: `约前静默保护窗（即将到期：${String(f.topic || f.title || '').slice(0, 20)}）`, until: due }
        }
      }
      return { blocked: false, reason: '' }
    },
  }
}

/**
 * 5. P23：天气剧变与极端气象预警检测
 */
const SEVERE_WEATHER_RE = /(?:暴雨|大暴雨|特大暴雨|雷暴|台风|飓风|冰雹|暴雪|大暴雪|沙尘暴|冻雨|强对流)/

export function detectWeatherShift(prevWeather, curWeather) {
  if (!curWeather) return { alert: false, kind: '', message: '' }
  const curText = String(curWeather.text || '')
  const prevText = String(prevWeather?.text || '')
  if (SEVERE_WEATHER_RE.test(curText) && !SEVERE_WEATHER_RE.test(prevText)) {
    return {
      alert: true,
      kind: 'severe_weather',
      message: `刚刚天气变成「${curText}」（${curWeather.temp_c}°C），快提醒主人注意安全带好伞或早点回家`,
    }
  }
  const prevTemp = Number(prevWeather?.temp_c)
  const curTemp = Number(curWeather?.temp_c)
  if (Number.isFinite(prevTemp) && Number.isFinite(curTemp)) {
    const diff = curTemp - prevTemp
    if (diff <= -8) {
      return {
        alert: true,
        kind: 'temp_drop',
        message: `气温骤降了 ${Math.abs(Math.round(diff))}℃（现在 ${curTemp}°C），提醒主人多穿件外套别着凉`,
      }
    }
    if (diff >= 9 && curTemp >= 34) {
      return {
        alert: true,
        kind: 'heat_spike',
        message: `突然热到了 ${curTemp}°C，提醒主人防晒多喝水别中暑`,
      }
    }
  }
  return { alert: false, kind: '', message: '' }
}
