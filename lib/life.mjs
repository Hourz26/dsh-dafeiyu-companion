import { sign, createPrivateKey } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { shanghaiNow } from './store.mjs'
import { getCnWorkdayInfo, createSleepDebtTracker, detectWeatherShift } from './life-rhythm.mjs'
import { resolveSoulBehaviorKnobs } from './soul-habits-plus.mjs'

// 二十四节气（按常规公历月/日近似表，覆盖 1901-2099 误差 <= 1 天）
const SOLAR_TERMS = [
  ['小寒', 1, 5], ['大寒', 1, 20], ['立春', 2, 4], ['雨水', 2, 19],
  ['惊蛰', 3, 5], ['春分', 3, 20], ['清明', 4, 5], ['谷雨', 4, 20],
  ['立夏', 5, 5], ['小满', 5, 21], ['芒种', 6, 5], ['夏至', 6, 21],
  ['小暑', 7, 7], ['大暑', 7, 23], ['立秋', 8, 7], ['处暑', 8, 23],
  ['白露', 9, 7], ['秋分', 9, 23], ['寒露', 10, 8], ['霜降', 10, 23],
  ['立冬', 11, 7], ['小雪', 11, 22], ['大雪', 12, 7], ['冬至', 12, 22],
]

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

export function getCalendarInfo(now = Date.now(), { cnHolidaySync = true } = {}) {
  const t = shanghaiNow(now)
  const d = new Date(Date.UTC(t.year, t.month - 1, t.day))
  const dow = d.getUTCDay()
  const weekday = WEEKDAYS[dow]
  const dayCode = t.month * 100 + t.day
  let currentTerm = SOLAR_TERMS[SOLAR_TERMS.length - 1]
  let nextTerm = SOLAR_TERMS[0]
  for (let i = 0; i < SOLAR_TERMS.length; i++) {
    const [, m, day] = SOLAR_TERMS[i]
    const code = m * 100 + day
    if (code <= dayCode) {
      currentTerm = SOLAR_TERMS[i]
      nextTerm = SOLAR_TERMS[(i + 1) % SOLAR_TERMS.length]
    }
  }
  const [termName, termM, termD] = currentTerm
  const isSolarTermDay = (t.month === termM && t.day === termD)
  const termStartUtc = Date.UTC(termM > t.month ? t.year - 1 : t.year, termM - 1, termD)
  const daysSinceTerm = Math.max(0, Math.round((d.getTime() - termStartUtc) / 86400000))
  const solarTermLabel = isSolarTermDay ? `今天是${termName}` : `${termName}时节（已过${daysSinceTerm}天，今天不是${termName}）`
  const period = t.hour < 5 ? '凌晨' : t.hour < 9 ? '早晨' : t.hour < 12 ? '上午' : t.hour < 14 ? '中午' : t.hour < 18 ? '下午' : t.hour < 22 ? '晚上' : '深夜'
  const isWeekend = dow === 0 || dow === 6
  const workday = cnHolidaySync === false
    ? { label: isWeekend ? '周末' : '工作日', isHoliday: false, isMakeupWorkday: false, isRestDay: isWeekend }
    : getCnWorkdayInfo(t.date)
  return {
    ...t,
    weekday,
    period,
    workday_label: workday.label,
    is_holiday: workday.isHoliday,
    is_makeup_workday: workday.isMakeupWorkday,
    is_rest_day: workday.isRestDay,
    solar_term: termName,
    is_solar_term_day: isSolarTermDay,
    solar_term_label: solarTermLabel,
    next_solar_term: `${nextTerm[0]}(${nextTerm[1]}月${nextTerm[2]}日)`,
  }
}

export function isQuietHour(now, settings) {
  const t = shanghaiNow(now)
  const start = settings.life?.quiet_start_hour ?? 1
  const end = settings.life?.quiet_end_hour ?? 8
  if (start === end) return false
  return start < end ? (t.hour >= start && t.hour < end) : (t.hour >= start || t.hour < end)
}

export function isNightSleepHour(now, settings) {
  const t = shanghaiNow(now)
  const lifeCfg = settings?.life || {}
  const sleepHour = lifeCfg.sleep_hour ?? lifeCfg.sleep_start_hour ?? 23
  const wakeHour = lifeCfg.wake_hour ?? 8
  if (sleepHour === wakeHour) return false
  return sleepHour > wakeHour
    ? (t.hour >= sleepHour || t.hour < wakeHour)
    : (t.hour >= sleepHour && t.hour < wakeHour)
}

/** 过滤仅属于私聊的“被主人叫醒”等私密状态，避免泄露到公开群聊语境 */
export function sanitizePublicActivity(activity = '') {
  const text = String(activity || '').trim()
  if (!text) return ''
  if (/(?:主人|被.{0,8}(?:吵醒|叫醒)|私聊)/.test(text)) return ''
  return text
}

/** 将群聊/历史事件时间戳格式化为带相对时差的北京时间标签（如 "21:35 · 2小时前"） */
export function formatGroupEventTime(ts, now = Date.now()) {
  const tNum = Number(ts || 0)
  if (!Number.isFinite(tNum) || tNum <= 0) return '较早'
  const ev = shanghaiNow(tNum)
  const cur = shanghaiNow(now)
  const diffMs = Math.max(0, Number(now) - tNum)
  const diffMin = Math.floor(diffMs / 60000)
  if (ev.date !== cur.date) {
    return `${String(ev.month).padStart(2, '0')}-${String(ev.day).padStart(2, '0')} ${ev.time}`
  }
  if (diffMin < 2) return `${ev.time} · 刚刚`
  if (diffMin < 60) return `${ev.time} · ${diffMin}分钟前`
  const diffHours = Math.floor(diffMin / 60)
  return `${ev.time} · ${diffHours}小时前`
}

/** 按日期和盐值生成确定性自然抖动（0..maxMin 分钟），避免每天准点像闹钟一样触发 */
export function dailyJitterMinutes(dateStr = '', salt = '', maxMin = 20) {
  const cap = Math.max(0, Math.floor(Number(maxMin) || 0))
  if (cap === 0) return 0
  const input = `${dateStr}:${salt}`
  let h = 2166136261
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h >>> 0) % (cap + 1)
}

export function formatMinuteOfDay(min) {
  const m = Math.round(Number(min) || 0)
  const nextDay = m >= 1440
  const norm = ((m % 1440) + 1440) % 1440
  const hh = String(Math.floor(norm / 60)).padStart(2, '0')
  const mm = String(norm % 60).padStart(2, '0')
  return nextDay ? `次日 ${hh}:${mm}` : `${hh}:${mm}`
}

function medianNumber(arr) {
  if (!arr.length) return null
  const sorted = [...arr].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2)
}

/**
 * 基于主人最近 14 天真实发言时间戳学习的作息画像（零额外 LLM Token）：
 * - 按北京时间 04:00 作为昼夜逻辑日界线（00:30 发言归入前一夜睡前，不误判成凌晨起床）
 * - 自动推算主人通常起床时间、通常入睡时间、活跃高峰时段，以及自适应的早安/睡前晚安触发窗口
 */
export function analyzeUserRhythm(timestamps = [], { now = Date.now(), settings = {} } = {}) {
  const cal = getCalendarInfo(now)
  const lifeCfg = settings?.life || {}
  const proCfg = settings?.proactive || {}
  const wakeHour = Number(lifeCfg.wake_hour ?? 8)
  const sleepHour = Number(lifeCfg.sleep_hour ?? lifeCfg.sleep_start_hour ?? 23)
  const quietStartHour = Number(lifeCfg.quiet_start_hour ?? 1)
  const adaptEnabled = proCfg.rhythm_adapt_enabled !== false

  const defaultWakeMin = wakeHour * 60 + 15
  const defaultSleepMin = (sleepHour < 6 ? sleepHour + 24 : sleepHour) * 60
  const quietLimitMin = (quietStartHour < 8 ? quietStartHour + 24 : quietStartHour) * 60

  const hourlyCounts = new Array(24).fill(0)
  const byLogicalDay = new Map() // logicalDate -> { firstMin, lastMin, count }

  for (const rawTs of timestamps || []) {
    const ts = Number(rawTs || 0)
    if (!Number.isFinite(ts) || ts <= 0) continue
    const t = shanghaiNow(ts)
    hourlyCounts[t.hour] += 1
    // 00:00 ~ 03:59 归入前一个昼夜逻辑日（用 24:00~27:59 连续分钟表示）
    const shifted = t.hour < 4 ? shanghaiNow(ts - 4 * 3600000) : t
    const logicalDate = shifted.date
    const extMin = t.hour < 4 ? (t.totalMinutes + 1440) : t.totalMinutes
    const rec = byLogicalDay.get(logicalDate) || { firstMin: extMin, lastMin: extMin, count: 0 }
    if (extMin < rec.firstMin) rec.firstMin = extMin
    if (extMin > rec.lastMin) rec.lastMin = extMin
    rec.count += 1
    byLogicalDay.set(logicalDate, rec)
  }

  const wakeSamples = []
  const sleepSamples = []
  let activeDays = 0
  for (const rec of byLogicalDay.values()) {
    if (rec.count >= 2) activeDays += 1
    // 仅采纳当天 04:00 ~ 13:30 之间的首次发言作为起床参考，排除只晚上上线导致的偏差
    if (rec.firstMin >= 240 && rec.firstMin <= 810) wakeSamples.push(rec.firstMin)
    // 仅采纳 19:00 ~ 次日 03:59 之间的最后发言作为入睡参考
    if (rec.lastMin >= 1140 && rec.lastMin <= 1679) sleepSamples.push(rec.lastMin)
  }

  const rawWakeMed = medianNumber(wakeSamples)
  const rawSleepMed = medianNumber(sleepSamples)
  const sampleDays = byLogicalDay.size
  const hasEnoughData = activeDays >= 2 || sampleDays >= 3
  const wakeWeight = wakeSamples.length ? Math.min(1, wakeSamples.length / 4) : 0
  const sleepWeight = sleepSamples.length ? Math.min(1, sleepSamples.length / 4) : 0

  const typicalWakeMin = (adaptEnabled && rawWakeMed !== null && wakeWeight > 0)
    ? Math.round(defaultWakeMin * (1 - wakeWeight) + rawWakeMed * wakeWeight)
    : defaultWakeMin
  const typicalSleepMin = (adaptEnabled && rawSleepMed !== null && sleepWeight > 0)
    ? Math.round(defaultSleepMin * (1 - sleepWeight) + rawSleepMed * sleepWeight)
    : defaultSleepMin

  // 早安窗口：大肥鱼醒来后，尽量贴近主人习惯上线前 ~20 分钟，再叠加每日 0..20 分钟自然抖动
  const morningJitter = dailyJitterMinutes(cal.date, 'morning', 20)
  const baseMorningStart = (adaptEnabled && hasEnoughData)
    ? Math.max(wakeHour * 60, Math.min(11 * 60, typicalWakeMin - 20))
    : wakeHour * 60
  const morningStartMin = Math.min(11 * 60 + 20, baseMorningStart + morningJitter)
  const morningEndMin = Math.min(12 * 60 + 30, morningStartMin + 135)

  // 睡前晚安窗口：在大肥鱼作息 (sleepHour) 与主人习惯睡前 (typicalSleepMin - 15) 之间自然折中，
  // 既不会在早睡主人已入睡后打扰，也不会让大肥鱼硬熬到凌晨 2 点
  const gnJitter = dailyJitterMinutes(cal.date, 'goodnight', 14)
  const blendedSleepTarget = (adaptEnabled && hasEnoughData)
    ? Math.round(defaultSleepMin * 0.45 + (typicalSleepMin - 15) * 0.55)
    : (defaultSleepMin - 20)
  const clampedGnBase = Math.max(
    defaultSleepMin - 45,
    Math.min(defaultSleepMin + 45, quietLimitMin - 35, blendedSleepTarget)
  )
  const goodnightStartMin = Math.min(quietLimitMin - 20, clampedGnBase + gnJitter)
  const goodnightEndMin = Math.min(quietLimitMin - 5, goodnightStartMin + 50)

  const peakHours = hourlyCounts
    .map((count, hour) => ({ hour, count }))
    .filter(x => x.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, 6)
    .map(x => x.hour)
    .sort((a, b) => a - b)

  const isOwnerSleepBand = (curTotalMinutes = cal.totalMinutes) => {
    if (!adaptEnabled || !hasEnoughData) return false
    const ext = curTotalMinutes < 240 ? (curTotalMinutes + 1440) : curTotalMinutes
    return ext >= (typicalSleepMin + 25) || ext < (typicalWakeMin - 40)
  }

  const isPeakHour = hour => peakHours.includes(Number(hour))

  return {
    adapt_enabled: adaptEnabled,
    has_enough_data: hasEnoughData,
    sample_days: sampleDays,
    active_days: activeDays,
    sample_messages: (timestamps || []).length,
    typical_wake_min: typicalWakeMin,
    typical_wake_text: formatMinuteOfDay(typicalWakeMin),
    typical_sleep_min: typicalSleepMin,
    typical_sleep_text: formatMinuteOfDay(typicalSleepMin),
    peak_hours: peakHours,
    hourly_counts: hourlyCounts,
    morning_window: {
      start_min: morningStartMin,
      end_min: morningEndMin,
      start_text: formatMinuteOfDay(morningStartMin),
      end_text: formatMinuteOfDay(morningEndMin),
    },
    goodnight_window: {
      start_min: goodnightStartMin,
      end_min: goodnightEndMin,
      start_text: formatMinuteOfDay(goodnightStartMin),
      end_text: formatMinuteOfDay(goodnightEndMin),
    },
    isOwnerSleepBand,
    isPeakHour,
  }
}

function base64url(input) {
  return Buffer.from(input).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_')
}

export function signQWeatherJwt({ kid, sub, privateKeyPem, now = Date.now() }) {
  const iat = Math.floor(now / 1000) - 30
  const exp = iat + 900
  const header = base64url(JSON.stringify({ alg: 'EdDSA', kid }))
  const payload = base64url(JSON.stringify({ sub, iat, exp }))
  const signingInput = `${header}.${payload}`
  const key = createPrivateKey(privateKeyPem)
  const sig = sign(null, Buffer.from(signingInput), key)
  return `${signingInput}.${base64url(sig)}`
}

function isPrivateIp(ip) {
  if (!ip) return true
  if (ip === '::1' || ip === '0:0:0:0:0:0:0:1' || ip.startsWith('fe80:') || ip.startsWith('fc') || ip.startsWith('fd')) return true
  const v4 = ip.startsWith('::ffff:') ? ip.slice(7) : ip
  const parts = v4.split('.').map(Number)
  if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return true
  const [a, b] = parts
  if (a === 10 || a === 127 || a === 0) return true
  if (a === 169 && b === 254) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 168) return true
  if (a === 100 && b >= 64 && b <= 127) return true
  return false
}

export async function assertSafePublicUrl(rawUrl) {
  let url
  try { url = new URL(rawUrl) } catch { throw new Error('无效的网址格式') }
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('仅允许 http/https 协议')
  const host = url.hostname.toLowerCase()
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('禁止访问本机或内网地址')
  }
  if (isIP(host)) {
    if (isPrivateIp(host)) throw new Error('禁止访问私有或回环 IP')
    return url
  }
  const records = await lookup(host, { all: true })
  if (!records.length || records.some(r => isPrivateIp(r.address))) {
    throw new Error('目标域名解析到了受限内网地址')
  }
  return url
}

export class LifeEngine {
  constructor({ store, fetcher = globalThis.fetch, llmCall = null, syncQqStatus = null, syncQqSignature = null, growthTracker = null, now = () => Date.now() }) {
    this.store = store
    this.fetcher = fetcher
    this.llmCall = llmCall
    this.syncQqStatus = syncQqStatus
    this.syncQqSignature = syncQqSignature
    this.growthTracker = growthTracker
    this.now = now
    this.weatherCache = { at: 0, data: null }
    this.lastWeatherShift = null
    this.sleepDebt = createSleepDebtTracker({ store, now })
    this.newsCache = { at: 0, data: null }
    this.lastSyncedStatusKey = ''
    this.lastSignatureDay = ''
  }

  /** 睡醒后自动结算夜间睡眠负债或午休缓解 */
  _settleSleepDebt(prevStage, state, cal, settings, wakeAtMs = this.now()) {
    if (!this.sleepDebt) return
    try {
      const lifeCfg = settings?.life || {}
      const sleepHour = Number(lifeCfg.sleep_hour ?? lifeCfg.sleep_start_hour ?? 23)
      const wakeHour = Number(lifeCfg.wake_hour ?? 8)
      const defaultHours = ((wakeHour - sleepHour + 24) % 24) || 8
      const lastSleepAt = Number(state?.last_sleep_at || 0)

      if (prevStage === 'sleeping') {
        const snap = this.sleepDebt.snapshot()
        if (snap.lastDate === cal.date) return
        let sleptHours = defaultHours
        if (lastSleepAt > 0 && wakeAtMs > lastSleepAt) {
          const diffH = (wakeAtMs - lastSleepAt) / 3600000
          if (diffH >= 1.5 && diffH <= 16) sleptHours = diffH
        }
        this.sleepDebt.recordNightSleep({ date: cal.date, sleptHours: Number(sleptHours.toFixed(2)) })
      } else if (prevStage === 'napping') {
        let napMins = 30
        if (lastSleepAt > 0 && wakeAtMs > lastSleepAt) {
          const diffM = (wakeAtMs - lastSleepAt) / 60000
          if (diffM >= 5 && diffM <= 120) napMins = Math.round(diffM)
        }
        this.sleepDebt.recordNap(napMins)
      }
    } catch {}
  }

  /** 将当前作息/活动映射为简洁可爱的 QQ 自定义在线状态并去重同步 */
  syncQqOnlineStatusFromLife(state = null) {
    if (typeof this.syncQqStatus !== 'function') return
    const settings = this.store.getSettings()
    if (settings.qq_social?.auto_sync_status === false) return
    const st = state || this.store.getLifeState()
    let face_id = 14
    let wording = '在小屋摸鱼中'
    if (st.sleep_stage === 'sleeping') {
      face_id = 75 // 月亮
      wording = '正在睡觉呼呼'
    } else if (st.sleep_stage === 'napping') {
      face_id = 25 // 困
      wording = '午休眯一会儿'
    } else {
      const act = String(st.current_activity || '')
      if (/贴吧|逛/.test(act)) { face_id = 32; wording = '正在逛贴吧吃瓜' }
      else if (/饭|吃|零食|喝/.test(act)) { face_id = 53; wording = '干饭补充能量中' }
      else if (/书|听歌|发呆/.test(act)) { face_id = 21; wording = '听歌发呆中' }
      else if (/日记|记事/.test(act)) { face_id = 14; wording = '正在整理小屋' }
      else if (act) { face_id = 14; wording = act.replace(/（.*）/, '').slice(0, 10) }
    }
    const key = `${face_id}:${wording}`
    if (key === this.lastSyncedStatusKey) return
    this.lastSyncedStatusKey = key
    Promise.resolve(this.syncQqStatus({ face_id, wording, face_type: 1 })).catch(() => {
      this.lastSyncedStatusKey = ''
    })
  }

  tickLifeState() {
    const settings = this.store.getSettings()
    const lifeCfg = settings.life || {}
    const cal = getCalendarInfo(this.now(), { cnHolidaySync: lifeCfg.cn_holiday_sync_enabled !== false })
    const state = this.store.getLifeState()
    const sleepHour = lifeCfg.sleep_hour ?? lifeCfg.sleep_start_hour ?? 23
    const wakeHour = lifeCfg.wake_hour ?? 8
    const napEnabled = lifeCfg.nap_enabled !== false
    const napStart = lifeCfg.nap_start_hour ?? 13
    const napEnd = lifeCfg.nap_end_hour ?? 14
    const soulKnobs = resolveSoulBehaviorKnobs(settings)
    const isNightOwlHours = cal.hour >= 21 || cal.hour < 4
    const decayPerHour = Number(lifeCfg.energy_decay_per_hour ?? 2.5) * (isNightOwlHours ? (soulKnobs.nightEnergyDecayFactor || 1) : 1)
    const recoverPerHour = Number(lifeCfg.energy_recover_sleep_per_hour ?? 11)

    const inNightSleep = sleepHour !== wakeHour && (sleepHour > wakeHour
      ? (cal.hour >= sleepHour || cal.hour < wakeHour)
      : (cal.hour >= sleepHour && cal.hour < wakeHour))
    const inNap = napEnabled && !inNightSleep && napStart !== napEnd && (napStart < napEnd
      ? (cal.hour >= napStart && cal.hour < napEnd)
      : (cal.hour >= napStart || cal.hour < napEnd))

    const elapsedHours = Math.max(0, (this.now() - (state.updated_at || this.now())) / 3600000)
    const patch = {}

    if (inNightSleep && state.sleep_stage !== 'sleeping') {
      // 如果刚被主人叫醒不到 30 分钟，先保持清醒不立刻倒头睡
      if (!(state.last_wake_at > 0 && (this.now() - state.last_wake_at) < 30 * 60000)) {
        patch.sleep_stage = 'sleeping'
        patch.last_sleep_at = this.now()
        patch.current_activity = '正在睡觉休息，做着甜甜的梦'
      }
    } else if (inNap && state.sleep_stage === 'awake') {
      if (!(state.last_wake_at > 0 && (this.now() - state.last_wake_at) < 25 * 60000)) {
        patch.sleep_stage = 'napping'
        patch.last_sleep_at = this.now()
        patch.current_activity = '正在午休眯一会儿'
      }
    } else if (!inNightSleep && !inNap && (state.sleep_stage === 'sleeping' || state.sleep_stage === 'napping')) {
      patch.sleep_stage = 'awake'
      patch.last_wake_at = this.now()
      patch.energy = Math.min(100, Math.max(state.energy, state.sleep_stage === 'sleeping' ? 88 : Math.min(95, state.energy + 16)))
      patch.current_activity = state.sleep_stage === 'sleeping' ? '刚睡醒，伸个懒腰准备开始新的一天' : '午休睡醒啦，揉揉眼睛'
      this._settleSleepDebt(state.sleep_stage, state, cal, settings, patch.last_wake_at)
    } else if (elapsedHours >= 0.2) {
      if (state.sleep_stage === 'sleeping' || state.sleep_stage === 'napping') {
        patch.energy = Math.min(100, Number((state.energy + elapsedHours * recoverPerHour).toFixed(1)))
      } else {
        patch.energy = Math.max(15, Number((state.energy - elapsedHours * decayPerHour).toFixed(1)))
      }
    }

    // 若白天已清醒且今日尚未结算昨晚睡眠债（例如服务重启跨过了起床时刻），按已记录的 last_wake_at/作息补记一次今日基线
    if (!inNightSleep && (patch.sleep_stage ?? state.sleep_stage) === 'awake' && this.sleepDebt) {
      const snap = this.sleepDebt.snapshot()
      if (snap.lastDate !== cal.date && cal.hour >= wakeHour) {
        const wakeAt = (state.last_wake_at > 0 && getCalendarInfo(state.last_wake_at).date === cal.date)
          ? state.last_wake_at
          : this.now()
        this._settleSleepDebt('sleeping', state, cal, settings, wakeAt)
      }
    }

    // 同步今日节目单状态（仅当 auto_schedule_enabled 开启时接管 current_activity）
    if (lifeCfg.auto_schedule_enabled !== false) {
      const items = this.store.getSchedule(cal.date)
      let activeItem = null
      if (items.length) {
        const hhmm = cal.time
        for (const item of items) {
          const nextStatus = hhmm < item.start_time ? 'planned' : hhmm <= item.end_time ? 'active' : 'done'
          if (nextStatus === 'active') activeItem = item
          if (nextStatus !== item.status) {
            this.store.db.prepare('UPDATE daily_schedules SET status = ? WHERE id = ?').run(nextStatus, item.id)
          }
        }
        const effectiveStage = patch.sleep_stage ?? state.sleep_stage
        if (activeItem && effectiveStage === 'awake') {
          patch.current_activity = `${activeItem.title}${activeItem.note ? `（${activeItem.note}）` : ''}`
        }
      }
    }

    const nextState = Object.keys(patch).length ? this.store.updateLifeState(patch) : state
    this.syncQqOnlineStatusFromLife(nextState)
    return nextState
  }

  /** 睡眠或午休期间收到主人消息：留下真实的“刚被叫醒”状态余波 */
  onWokenUpByUser() {
    const state = this.store.getLifeState()
    if (state.sleep_stage === 'sleeping' || state.sleep_stage === 'napping') {
      const wasNight = state.sleep_stage === 'sleeping'
      const nowMs = this.now()
      this._settleSleepDebt(state.sleep_stage, state, getCalendarInfo(nowMs), this.store.getSettings(), nowMs)
      return this.store.updateLifeState({
        sleep_stage: 'awake',
        last_wake_at: nowMs,
        energy: Math.max(25, Number((state.energy - (wasNight ? 8 : 3)).toFixed(1))),
        current_activity: wasNight ? '睡梦中被主人消息吵醒，迷迷糊糊揉眼睛' : '午休时被主人叫醒，还有点困',
      })
    }
    return state
  }

  setSleepStageManual(stage) {
    if (!['awake', 'napping', 'sleeping'].includes(stage)) throw new Error('无效作息状态')
    const prev = this.store.getLifeState()
    const nowMs = this.now()
    if (stage === 'awake' && (prev.sleep_stage === 'sleeping' || prev.sleep_stage === 'napping')) {
      this._settleSleepDebt(prev.sleep_stage, prev, getCalendarInfo(nowMs), this.store.getSettings(), nowMs)
    }
    const actMap = {
      awake: '清醒状态，在小屋里活动',
      napping: '正在午休眯一会儿',
      sleeping: '正在睡觉休息',
    }
    return this.store.updateLifeState({
      sleep_stage: stage,
      ...(stage === 'awake' ? { last_wake_at: nowMs } : { last_sleep_at: nowMs }),
      current_activity: actMap[stage],
    })
  }

  isInWakeupGrace() {
    const settings = this.store.getSettings()
    const state = this.store.getLifeState()
    const graceMs = (settings.life?.wakeup_grace_minutes ?? 30) * 60000
    return state.last_wake_at > 0 && (this.now() - state.last_wake_at) < graceMs
  }

  async ensureTodaySchedule({ force = false } = {}) {
    const settings = this.store.getSettings()
    if (!force && settings.life?.auto_schedule_enabled === false) return []
    const cal = getCalendarInfo(this.now())
    const existing = this.store.getSchedule(cal.date)
    if (existing.length && !force) return existing

    let items = null
    if (typeof this.llmCall === 'function') {
      try {
        const prompt = `今天是 ${cal.date}（${cal.weekday}，节气：${cal.solar_term}）。你是「${settings.role_name}」，人设：${settings.persona.slice(0, 200)}。
请生成一份 5 条左右的今日生活「节目单」日程，返回纯 JSON 数组，每项包含 start_time(HH:MM)、end_time(HH:MM)、title(简短活动名)、note(一句角色原话感想)。不要输出 Markdown 代码块以外的废话。`
        const raw = await this.llmCall(prompt)
        const match = String(raw || '').match(/\[[\s\S]*\]/)
        if (match) {
          const parsed = JSON.parse(match[0])
          if (Array.isArray(parsed) && parsed.length >= 2) {
            items = parsed.slice(0, 8).map(row => ({
              start_time: String(row.start_time || '09:00').slice(0, 5),
              end_time: String(row.end_time || '10:00').slice(0, 5),
              title: String(row.title || '日常小事').slice(0, 60),
              note: String(row.note || '').slice(0, 120),
            }))
          }
        }
      } catch {
        // 回退到默认节目单
      }
    }

    if (!items) {
      items = [
        { start_time: '08:30', end_time: '10:00', title: '醒来喝水、看看窗外天气', note: '慢慢开机，今天也要轻松一点' },
        { start_time: '10:30', end_time: '12:00', title: '整理小屋和最近的记事', note: '翻翻之前的日记和备忘' },
        { start_time: '12:00', end_time: '13:30', title: '午饭与午休', note: '吃饱了稍微眯一会儿' },
        { start_time: '14:30', end_time: '17:30', title: '看书、听歌、发发呆', note: '顺便留意主人有没有来找我玩' },
        { start_time: '19:30', end_time: '22:30', title: '晚间闲聊与写日记', note: '把今天开心的事记下来' },
      ]
    }
    const saved = this.store.replaceSchedule(cal.date, items)
    this.tickLifeState()
    return saved
  }

  /** 夜间自动写日记（每天最多自动写 1 篇，回顾当天真实对话与见闻） */
  async maybeWriteNightlyDiary({ force = false } = {}) {
    const cal = getCalendarInfo(this.now())
    const settings = this.store.getSettings()
    if (!force && settings.life?.auto_diary_enabled === false) return null
    if (!force && cal.hour < 22) return null
    const existing = this.store.listDiaries({ kind: 'diary', limit: 3 }).find(d => d.date === cal.date && d.title.startsWith('晚安日记'))
    if (existing && !force) return existing

    const ownerQq = settings.onebot?.owner_qq || ''
    const recentChat = ownerQq ? this.store.unsummarizedTimeline(ownerQq, 16) : []
    const recentIdle = this.store.listIdleActivities(4)
    const snippet = [
      ...recentChat.slice(-8).map(e => `${e.role === 'user' ? '主人' : '我'}：${e.content.slice(0, 60)}`),
      ...recentIdle.slice(0, 2).map(a => `见闻：${a.summary.slice(0, 80)}`),
    ].join('\n')

    let content = ''
    if (typeof this.llmCall === 'function') {
      try {
        const prompt = `今天是 ${cal.date}（${cal.weekday}，节气：${cal.solar_term}）。你是「${settings.role_name}」。
请用第一人称写一篇 80-150 字的可爱睡前日记，自然回顾今天的真实片段（没有素材就写今天在小屋安静度过的小心情，绝不编造没发生的事，不写模板套话）。
今日真实片段：
${snippet || '今天在小屋安安静静地发呆休息。'}`
        content = String(await this.llmCall(prompt) || '').trim()
      } catch {}
    }
    if (!content) {
      content = `${cal.date} 晚安日记：今天在小屋里度过了安稳的一天，记录下此刻的心情，希望明天也能和主人聊很多开心的事。`
    }
    const saved = this.store.addDiary({ kind: 'diary', title: `晚安日记 · ${cal.date}`, content })
    if (settings.life?.growth_tree_enabled !== false) {
      this.growthTracker?.recordEvent?.('world', 4, `写完晚安日记 · ${cal.date}`)
    }
    return saved
  }

  /** 清晨自动做梦（每天最多自动记 1 篇，唤醒后充满生活感） */
  async maybeGenerateMorningDream({ force = false } = {}) {
    const cal = getCalendarInfo(this.now())
    const settings = this.store.getSettings()
    if (!force && settings.life?.auto_dream_enabled === false) return null
    if (!force && (cal.hour < 6 || cal.hour > 11)) return null
    const existing = this.store.listDiaries({ kind: 'dream', limit: 3 }).find(d => d.date === cal.date)
    if (existing && !force) return existing

    const ownerQq = settings.onebot?.owner_qq || ''
    const v5Mems = this.memoryAdapter?.engine?.listMemories?.({ personaId: 'default', layer: 'dynamic', limit: 4 })?.items || []
    const mems = v5Mems.length ? v5Mems : this.store.listMemories({ target_qq: ownerQq, limit: 4 })
    const seed = mems.map(m => String(m.content || '').slice(0, 40)).join('；')
    let content = ''
    if (typeof this.llmCall === 'function') {
      try {
        const prompt = `今天早上刚醒（${cal.date}，节气：${cal.solar_term}）。你是「${settings.role_name}」。
请写一段 60-120 字昨晚做过的天马行空又温柔的小梦境（第一人称，自然像刚睡醒随手记下的），可以轻轻化用一点点印象：${seed || '深蓝色的星空大海和小屋'}。不要加标题和多余解释。`
        content = String(await this.llmCall(prompt) || '').trim()
      } catch {}
    }
    if (!content) {
      content = '昨晚梦见自己漂在亮晶晶的蓝色海面上看星星，旁边还飘着一盘热乎乎的小零食，醒来嘴角还在笑。'
    }
    const saved = this.store.addDiary({ kind: 'dream', title: `清晨梦境 · ${cal.date}`, content })
    if (settings.life?.growth_tree_enabled !== false) {
      this.growthTracker?.recordEvent?.('world', 3, `记下清晨梦境 · ${cal.date}`)
    }
    return saved
  }

  /** 后台例行生活驱动：今日节目单、清晨梦境、睡前日记、每日自动备份 */
  async runDailyRoutines() {
    this.tickLifeState()
    await this.ensureTodaySchedule().catch(() => {})
    await this.maybeGenerateMorningDream().catch(() => {})
    await this.maybeWriteNightlyDiary().catch(() => {})
    // 可选：每日自动更新一次 QQ 个性签名（结合今日心情/节气）
    try {
      const settings = this.store.getSettings()
      const cal = getCalendarInfo(this.now())
      if (settings.qq_social?.auto_sync_signature === true && typeof this.syncQqSignature === 'function' && this.lastSignatureDay !== cal.date) {
        let sig = ''
        if (typeof this.llmCall === 'function') {
          const prompt = `你是「${settings.role_name || '小鲸鱼'}」。今天是 ${cal.date}（节气：${cal.solar_term}）。请写一句 10~22 字的可爱自然 QQ 个性签名，直接输出文案不要加引号。`
          sig = String(await this.llmCall(prompt) || '').trim().replace(/^["“]|["”]$/g, '').slice(0, 40)
        }
        if (sig) {
          await this.syncQqSignature(sig)
          this.lastSignatureDay = cal.date
        }
      }
    } catch {}
    try {
      const settings = this.store.getSettings()
      if (settings.backup?.auto_enabled !== false) {
        const cal = getCalendarInfo(this.now())
        const todayPrefix = `dafeiyu-${cal.date.replace(/-/g, '')}-`
        const hasToday = this.store.listBackups().some(b => b.filename.startsWith(todayPrefix))
        if (!hasToday) this.store.createBackup('auto')
      }
    } catch {}
  }

  getUpcomingDates(daysAhead = 7) {
    const cal = getCalendarInfo(this.now())
    const todayUtc = Date.UTC(cal.year, cal.month - 1, cal.day)
    const rows = this.store.listImportantDates()
    const result = []
    for (const row of rows) {
      let target = Date.UTC(cal.year, row.month - 1, row.day)
      if (target < todayUtc) target = Date.UTC(cal.year + 1, row.month - 1, row.day)
      const diffDays = Math.round((target - todayUtc) / 86400000)
      if (diffDays <= daysAhead) {
        result.push({ ...row, days_until: diffDays })
      }
    }
    return result.sort((a, b) => a.days_until - b.days_until)
  }

  async getWeather({ force = false } = {}) {
    if (!force && this.weatherCache.data && this.now() - this.weatherCache.at < 15 * 60000) {
      return this.weatherCache.data
    }
    const settings = this.store.getSettings()
    const p = settings.perception || {}
    let data = null

    if (p.weather_provider === 'qweather' && p.qweather_host && (p.qweather_api_key || (p.qweather_jwt_kid && p.qweather_jwt_sub && p.qweather_jwt_private_key))) {
      const host = p.qweather_host.replace(/^https?:\/\//, '').replace(/\/+$/, '')
      const url = `https://${host}/v7/weather/now?location=${encodeURIComponent(settings.life?.location || '101010100')}`
      const headers = {}
      if (p.qweather_jwt_kid && p.qweather_jwt_sub && p.qweather_jwt_private_key) {
        headers.Authorization = `Bearer ${signQWeatherJwt({ kid: p.qweather_jwt_kid, sub: p.qweather_jwt_sub, privateKeyPem: p.qweather_jwt_private_key, now: this.now() })}`
      } else {
        headers['X-QW-Api-Key'] = p.qweather_api_key
      }
      const res = await this.fetcher(url, { headers, signal: AbortSignal.timeout(8000) })
      if (res.ok) {
        const json = await res.json()
        if (json?.now) {
          data = {
            source: 'qweather',
            city: settings.life?.city || '本地',
            text: json.now.text,
            temp_c: json.now.temp,
            feels_like_c: json.now.feelsLike,
            humidity: json.now.humidity,
            wind_dir: json.now.windDir,
            observed_at: json.now.obsTime,
          }
        }
      }
    }

    if (!data) {
      const lat = Number(p.latitude ?? 39.9042)
      const lon = Number(p.longitude ?? 116.4074)
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,weather_code&timezone=Asia%2FShanghai`
      const res = await this.fetcher(url, { signal: AbortSignal.timeout(8000) })
      if (res.ok) {
        const json = await res.json()
        const cur = json?.current
        if (cur) {
          const codeMap = { 0: '晴', 1: '大部晴朗', 2: '多云', 3: '阴', 45: '雾', 51: '毛毛雨', 61: '小雨', 63: '中雨', 65: '大雨', 71: '小雪', 80: '阵雨', 95: '雷阵雨' }
          data = {
            source: 'open-meteo',
            city: settings.life?.city || '本地',
            text: codeMap[cur.weather_code] || `天气码${cur.weather_code}`,
            temp_c: cur.temperature_2m,
            humidity: cur.relative_humidity_2m,
            observed_at: cur.time,
          }
        }
      }
    }

    if (data) {
      const shift = settings.proactive?.weather_shift_alert_enabled !== false
        ? detectWeatherShift(this.weatherCache.data, data)
        : { alert: false }
      if (shift.alert) {
        this.lastWeatherShift = { ...shift, at: this.now(), consumed: false }
      }
      this.weatherCache = { at: this.now(), data }
    }
    return data
  }

  async getNews({ limit = 6, force = false } = {}) {
    if (!force && this.newsCache.data && this.now() - this.newsCache.at < 30 * 60000) {
      return this.newsCache.data.slice(0, limit)
    }
    const rssUrl = this.store.getSettings().perception?.news_rss_url
    if (!rssUrl) return []
    await assertSafePublicUrl(rssUrl)
    const res = await this.fetcher(rssUrl, { signal: AbortSignal.timeout(10000) })
    if (!res.ok) return []
    const xml = await res.text()
    const items = []
    const re = /<item>([\s\S]*?)<\/item>/gi
    let m
    while ((m = re.exec(xml)) !== null && items.length < 15) {
      const block = m[1]
      const title = (block.match(/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/i)?.[1] || '').trim()
      const link = (block.match(/<link>([\s\S]*?)<\/link>/i)?.[1] || '').trim()
      if (title) items.push({ title: title.slice(0, 120), link })
    }
    this.newsCache = { at: this.now(), data: items }
    return items.slice(0, limit)
  }

  async fetchWebPage(rawUrl) {
    const settings = this.store.getSettings()
    if (settings.perception?.web_fetch_enabled === false) {
      throw new Error('网页抓取功能未启用')
    }
    let current = rawUrl
    for (let hops = 0; hops < 4; hops++) {
      const url = await assertSafePublicUrl(current)
      const res = await this.fetcher(url.toString(), {
        redirect: 'manual',
        headers: { 'User-Agent': 'DafeiyuCompanion/0.1' },
        signal: AbortSignal.timeout(10000),
      })
      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        current = new URL(res.headers.get('location'), url).toString()
        continue
      }
      const html = await res.text()
      const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').replace(/\s+/g, ' ').trim()
      const text = html
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
      const limit = settings.perception?.web_fetch_max_chars ?? 4000
      return { url: url.toString(), title: title.slice(0, 160), excerpt: text.slice(0, limit) }
    }
    throw new Error('重定向次数过多')
  }

  async checkBalance() {
    const p = this.store.getSettings().perception || {}
    if (!p.balance_url || !p.balance_api_key) return { ok: false, reason: '未配置余额观测地址或密钥' }
    await assertSafePublicUrl(p.balance_url)
    const headers = { Authorization: `Bearer ${p.balance_api_key}` }
    if (p.balance_user_id) headers['New-Api-User'] = String(p.balance_user_id)
    const res = await this.fetcher(p.balance_url, { headers, signal: AbortSignal.timeout(8000) })
    if (!res.ok) return { ok: false, reason: `HTTP ${res.status}` }
    const json = await res.json()
    const rawQuota = json?.data?.quota ?? json?.total_available ?? json?.balance ?? null
    const divisor = Number(p.balance_divisor || 500000)
    const amount = typeof rawQuota === 'number' ? Number((rawQuota / divisor).toFixed(4)) : null
    return { ok: true, raw_quota: rawQuota, amount, data: json }
  }

  buildDynamicContext(target_qq = '', { omitMood = false } = {}) {
    const settings = this.store.getSettings()
    const cal = getCalendarInfo(this.now(), { cnHolidaySync: settings.life?.cn_holiday_sync_enabled !== false })
    const state = this.tickLifeState()
    const scheduleEnabled = settings.life?.auto_schedule_enabled !== false
    const schedule = scheduleEnabled ? this.store.getSchedule(cal.date) : []
    const active = schedule.find(s => s.status === 'active')
    const next = schedule.find(s => s.status === 'planned')
    const dates = this.getUpcomingDates(7)
    const workdayTag = cal.is_holiday || cal.is_makeup_workday ? `·${cal.workday_label}` : ''
    const sleepFeeling = this.sleepDebt?.snapshot?.().feeling || ''
    const stageTxt = state.sleep_stage === 'sleeping' ? '睡觉中' : state.sleep_stage === 'napping' ? '午休中' : ''
    const headParts = [
      `${cal.date} ${cal.weekday}${workdayTag} ${cal.time}`,
      `在${state.location_text}${stageTxt ? `（${stageTxt}）` : ''}`,
    ]
    if (!omitMood) headParts.push(`心情${state.mood_label}`)
    if (sleepFeeling) headParts.push(sleepFeeling)
    const lines = [`此刻：${headParts.join('，')}`]
    const publicActivity = target_qq ? state.current_activity : sanitizePublicActivity(state.current_activity)
    const activeTitle = active ? String(active.title || '').trim() : ''
    if (active) lines.push(`手头：${active.start_time}-${active.end_time} ${active.title}${active.note ? `（${active.note}）` : ''}`)
    else if (publicActivity) lines.push(`手头：${publicActivity}`)
    const nextTitle = next ? String(next.title || '').trim() : ''
    const dupNext = Boolean(nextTitle && (
      (activeTitle && nextTitle === activeTitle) ||
      (publicActivity && publicActivity.startsWith(nextTitle.slice(0, 6)))
    ))
    if (next && !dupNext) lines.push(`待会：${next.start_time} ${next.title}`)
    if (this.weatherCache.data) {
      const w = this.weatherCache.data
      lines.push(`天气（${w.city}）：${w.text} ${w.temp_c}°C`)
    }
    if (this.lastWeatherShift?.alert && !this.lastWeatherShift.consumed && (this.now() - Number(this.lastWeatherShift.at || 0)) < 4 * 3600000) {
      const shiftMsg = this.lastWeatherShift.reason || this.lastWeatherShift.summary || this.lastWeatherShift.message || ''
      if (shiftMsg) lines.push(`变天了：${shiftMsg}`)
    }
    if (dates.length) {
      const d = dates[0]
      lines.push(`记着日子：${d.days_until === 0 ? '今天是' : `${d.days_until}天后是`}「${d.title}」(${d.month}月${d.day}日)`)
    }
    if (target_qq) {
      const reviews = this.store.listFollowups(target_qq, ['followup_review'])
      if (reviews.length) {
        lines.push(`还没聊完的事：${reviews.map(r => `[${r.id.slice(0, 6)}] ${r.topic}`).join('；')}（聊过了就用 dafeiyu_followup 勾掉）`)
      }
    }
    return lines.join('\n').slice(0, 750)
  }

  getOwnerRhythm(targetQq = '') {
    const settings = this.store.getSettings()
    const qq = String(targetQq || settings.onebot?.owner_qq || '').trim()
    const timestamps = (qq && typeof this.store.listUserTimelineTimestamps === 'function')
      ? this.store.listUserTimelineTimestamps(qq, { days: 14, limit: 800 })
      : []
    return analyzeUserRhythm(timestamps, { now: this.now(), settings })
  }
}
