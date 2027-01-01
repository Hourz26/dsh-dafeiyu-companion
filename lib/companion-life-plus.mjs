/**
 * 陪伴增强模块组（P61 跨窗口递话 / P26 后台自主探索 / P5 忙碌回复闸门 / P10 成长技能树 / P11 自主书架与艾宾浩斯遗忘）
 * ============================================================================
 * 原则：
 *   1. 全程纯 Node.js + SQLite KV 持久化，零第三方依赖
 *   2. 严禁向主对话 Prompt 注入数值/等级/分数；只按需吐出极短自然人话提示
 *   3. 所有体验开关均可由 settings 实时控制
 */

import { randomUUID } from 'node:crypto'
import { hasHardCrisisSignal } from './life-rhythm.mjs'

const RELAY_KV = 'relay_tasks_v1'
const EXPLORE_KV = 'exploration_v1'
const GROWTH_KV = 'growth_tree_v1'
const BOOKSHELF_KV = 'bookshelf_v1'

const LN2 = Math.LN2

function makeId(prefix) {
  return `${prefix}_${randomUUID().slice(0, 8)}`
}

/* ============================================================================
 * 1. P61：跨窗口递话 / 蹲人带回执
 * ========================================================================== */

export function createRelayEngine({ store = null, now = () => Date.now() } = {}) {
  let tasks = []

  function load() {
    if (!store?.getKv) return
    try {
      const saved = store.getKv(RELAY_KV, null)
      if (Array.isArray(saved?.tasks)) tasks = saved.tasks
    } catch {}
  }

  function save() {
    if (!store?.setKv) return
    try {
      store.setKv(RELAY_KV, { version: 1, updatedAt: now(), tasks: tasks.slice(0, 60) })
    } catch {}
  }

  function pruneExpired(nowMs = now()) {
    let changed = false
    for (const t of tasks) {
      if ((t.status === 'watching' || t.status === 'delivered') && t.expiresAt && nowMs > t.expiresAt) {
        t.status = 'expired'
        changed = true
      }
    }
    if (changed) save()
  }

  load()

  return {
    createTask({
      requesterQq = '',
      targetGroupId = '',
      targetUserId = '',
      targetName = '',
      message = '',
      mode = 'watch',
      ttlHours = 48,
    } = {}) {
      const gid = String(targetGroupId || '').trim()
      const uid = String(targetUserId || '').trim()
      const name = String(targetName || '').trim().slice(0, 40)
      const msg = String(message || '').trim().slice(0, 220)
      if (!gid || (!uid && !name) || !msg) {
        return { ok: false, error: '请填写目标群号、目标人（QQ或昵称）以及递话内容' }
      }
      const nowMs = now()
      pruneExpired(nowMs)
      const activeCount = tasks.filter(t => t.status === 'watching').length
      if (activeCount >= 20) return { ok: false, error: '待蹲守递话任务已达上限（20条），请先清理旧任务' }

      const task = {
        id: makeId('relay'),
        requesterQq: String(requesterQq || '').trim(),
        targetGroupId: gid,
        targetUserId: uid,
        targetName: name || uid,
        message: msg,
        mode: mode === 'direct' ? 'direct' : 'watch',
        status: 'watching',
        createdAt: nowMs,
        expiresAt: nowMs + Math.max(1, Math.min(168, Number(ttlHours) || 48)) * 3600000,
        deliveredAt: 0,
        replyPreview: '',
        reportedAt: 0,
      }
      tasks.unshift(task)
      save()
      return { ok: true, task }
    },

    matchGroupActivity({ groupId = '', userId = '', nickname = '', text = '', nowMs = now() } = {}) {
      pruneExpired(nowMs)
      const gid = String(groupId || '').trim()
      const uid = String(userId || '').trim()
      const nick = String(nickname || '').trim().toLowerCase()
      if (!gid) return { toDeliver: [], toReport: [] }

      const toDeliver = []
      const toReport = []
      let dirty = false

      for (const t of tasks) {
        if (t.targetGroupId !== gid) continue
        const targetLow = String(t.targetName || '').trim().toLowerCase()
        const matchedUser = (t.targetUserId && uid && t.targetUserId === uid)
          || (targetLow && nick && (
            nick === targetLow
            || (targetLow.length >= 2 && nick.includes(targetLow))
          ))
        if (!matchedUser) continue

        if (t.status === 'watching') {
          toDeliver.push(t)
        } else if (t.status === 'delivered' && !t.reportedAt && t.deliveredAt && (nowMs - t.deliveredAt) <= 30 * 60000) {
          t.replyPreview = String(text || '').trim().slice(0, 140)
          t.status = 'reported'
          t.reportedAt = nowMs
          dirty = true
          toReport.push(t)
        }
      }
      if (dirty) save()
      return { toDeliver, toReport }
    },

    markDelivered(id, note = '') {
      const t = tasks.find(x => x.id === id)
      if (!t) return null
      t.status = 'delivered'
      t.deliveredAt = now()
      if (note) t.replyPreview = String(note).slice(0, 140)
      save()
      return t
    },

    markReported(id, replyPreview = '') {
      const t = tasks.find(x => x.id === id)
      if (!t) return null
      t.status = 'reported'
      t.reportedAt = now()
      if (replyPreview) t.replyPreview = String(replyPreview).slice(0, 140)
      save()
      return t
    },

    cancel(id) {
      const t = tasks.find(x => x.id === id)
      if (!t) return false
      t.status = 'cancelled'
      save()
      return true
    },

    remove(id) {
      const before = tasks.length
      tasks = tasks.filter(x => x.id !== id)
      if (tasks.length !== before) {
        save()
        return true
      }
      return false
    },

    list({ status = '', limit = 30 } = {}) {
      pruneExpired(now())
      const filtered = status ? tasks.filter(t => t.status === status) : tasks
      return filtered.slice(0, limit)
    },

    buildGroupRelayHint(matchedTasks = []) {
      if (!Array.isArray(matchedTasks) || !matchedTasks.length) return ''
      const t = matchedTasks[0]
      return `顺嘴替主人给对方带句话：${t.message}（别提私聊别的）`
    },
  }
}

/* ============================================================================
 * 2. P26：目标驱动后台自主探索 / 兴趣调研 (Exploration)
 * ========================================================================== */

const EXPLORE_TOPIC_STOP_RE = /^(?:背后的小故事|小故事|冷知识|小知识|相关资料|有趣习俗|纪念小知识或小点子|背后的|故事|资料|科普|介绍|什么|怎么|为什么)$/
const SHARE_BIGRAM_STOP = new Set([
  '其实', '觉得', '这个', '那个', '一个', '可以', '没有', '就是', '还是', '今天',
  '知道', '自己', '时候', '什么', '怎么', '因为', '所以', '但是', '不过', '如果',
  '然后', '我们', '你们', '他们', '已经', '有点', '一样', '不会', '不是', '一下',
  '刚才', '突然', '好像', '真的', '比较', '现在', '这里', '那里', '这样', '那样',
])
const CASUAL_IDLE_OPEN_RE = /(?:在干嘛|干嘛呢|在做什么|最近看啥|看啥书|读啥书|聊点啥|好无聊|有啥好玩|分享点|最近在忙啥|今天干了啥|有啥新鲜事)/

function extractCoreTopicKeywords(topic = '') {
  const raw = String(topic || '')
    .replace(/[《》「」『』“”"'()（）【】]/g, ' ')
    .replace(/(?:背后的小故事|小故事|纪念小知识或小点子|有趣习俗|冷知识|小知识|相关资料)/g, ' ')
    .trim()
  const parts = raw.split(/[\s,，。！？、:：;；/+-]+/).map(s => s.trim().toLowerCase()).filter(s => s.length >= 2 && !EXPLORE_TOPIC_STOP_RE.test(s))
  return [...new Set(parts)]
}

function cjkBigrams(text = '') {
  const cjk = String(text || '').replace(/[^\u4e00-\u9fa5]/g, '')
  const set = new Set()
  for (let i = 0; i < cjk.length - 1; i++) {
    const bg = cjk.slice(i, i + 2)
    if (!SHARE_BIGRAM_STOP.has(bg)) set.add(bg)
  }
  return set
}

/** 判断用户当前提问是否与某条自主探索见闻相关（或处于开放式闲聊起头） */
export function isQueryRelevantToDiscovery(query = '', item = null) {
  const q = String(query || '').trim().toLowerCase()
  if (!q || !item) return false
  if (CASUAL_IDLE_OPEN_RE.test(q)) return true
  const kws = extractCoreTopicKeywords(item.topic || item.title || '')
  if (kws.some(kw => q.includes(kw))) return true
  const qBigrams = cjkBigrams(q)
  if (!qBigrams.size) return false
  const targetBigrams = cjkBigrams(`${item.topic || item.title || ''} ${item.findings || item.note || ''}`)
  let hits = 0
  for (const bg of qBigrams) {
    if (targetBigrams.has(bg)) hits++
    if (hits >= 2) return true
  }
  return false
}

/** 校验助手实际发出的回复正文是否真的分享/提到了该探索主题或书架笔记，防止“塞进 Prompt 就算已分享” */
export function didReplyShareTopic(replyText = '', item = null) {
  const r = String(replyText || '').trim().toLowerCase()
  if (!r || !item) return false
  const kws = extractCoreTopicKeywords(item.topic || item.title || '')
  if (kws.some(kw => r.includes(kw))) return true
  const fText = String(item.findings || item.note || '').trim()
  if (!fText) return false
  const rBigrams = cjkBigrams(r)
  if (!rBigrams.size) return false
  const fBigrams = cjkBigrams(fText)
  let hits = 0
  for (const bg of rBigrams) {
    if (fBigrams.has(bg)) hits++
    if (hits >= 2) return true
  }
  return false
}

export function createExplorationEngine({ store = null, now = () => Date.now() } = {}) {
  let state = { topics: [], lastRunAt: 0 }

  function load() {
    if (!store?.getKv) return
    try {
      const saved = store.getKv(EXPLORE_KV, null)
      if (saved && Array.isArray(saved.topics)) {
        state = { topics: saved.topics, lastRunAt: Number(saved.lastRunAt || 0) }
      }
    } catch {}
  }

  function save() {
    if (!store?.setKv) return
    try {
      state.topics = state.topics.slice(0, 40)
      store.setKv(EXPLORE_KV, { version: 1, ...state })
    } catch {}
  }

  load()

  return {
    addTopic(topic, { source = 'manual' } = {}) {
      const clean = String(topic || '').trim().slice(0, 60)
      if (!clean) return { ok: false, error: '主题不能为空' }
      const norm = clean.toLowerCase()
      const nowMs = now()
      const SHARED_COOLDOWN_MS = 14 * 86400000
      const dup = state.topics.find(t => {
        if (t.topic.toLowerCase() !== norm) return false
        if (t.status !== 'shared') return true
        // 已分享主题 14 天内不重复入队，避免同一主题（如“小王子”）反复刷屏探索
        return !t.sharedAt || (nowMs - Number(t.sharedAt)) < SHARED_COOLDOWN_MS
      })
      if (dup) return { ok: true, topic: dup, duplicated: true }
      const item = {
        id: makeId('exp'),
        topic: clean,
        source,
        status: 'queued',
        findings: '',
        sourceUrl: '',
        createdAt: now(),
        exploredAt: 0,
        sharedAt: 0,
      }
      state.topics.unshift(item)
      save()
      return { ok: true, topic: item }
    },

    seedFromContext({ memories = [], upcomingDates = [] } = {}) {
      let added = 0
      const nowMs = now()
      for (const d of (upcomingDates || []).slice(0, 3)) {
        const dl = Number(d?.days_until ?? d?.days_left)
        if (dl >= 1 && dl <= 7 && d?.title) {
          const r = this.addTopic(`${d.title} 纪念小知识或小点子`, { source: 'anniversary' })
          if (r.ok && !r.duplicated) added++
        }
      }
      for (const m of (memories || []).slice(0, 8)) {
        const text = String(m?.content || '')
        const match = /(?:最近在玩|喜欢看|想学|入坑了|沉迷|打算去)\s*([^\s，。！？,.;；]{2,18})/.exec(text)
        if (match && match[1]) {
          const r = this.addTopic(match[1], { source: 'memory' })
          if (r.ok && !r.duplicated) {
            added++
            break
          }
        }
      }
      return { added, at: nowMs }
    },

    async exploreNext({ fetcher = globalThis.fetch, llmCall = null, extraFeeds = [] } = {}) {
      const target = state.topics.find(t => t.status === 'queued')
      if (!target) return { ok: false, reason: '当前没有待探索主题' }

      let rawSummary = ''
      let sourceUrl = ''
      const q = encodeURIComponent(target.topic)

      // 多源合规探索链：1) 中文维基摘要 -> 2) 维基搜索兜底 -> 3) 配置的合规公共 RSS/Atom 源（严格禁私网 SSRF）
      try {
        const res = await fetcher(`https://zh.wikipedia.org/api/rest_v1/page/summary/${q}`, {
          headers: { 'user-agent': 'dafeiyu-companion/0.6 (research)' },
          signal: AbortSignal.timeout(7000),
        })
        if (res?.ok) {
          const json = await res.json().catch(() => null)
          if (json?.extract) {
            rawSummary = String(json.extract).trim().slice(0, 500)
            sourceUrl = String(json?.content_urls?.desktop?.page || '')
          }
        }
      } catch {}

      if (!rawSummary) {
        try {
          const searchRes = await fetcher(`https://zh.wikipedia.org/w/api.php?action=opensearch&search=${q}&limit=2&namespace=0&format=json`, {
            headers: { 'user-agent': 'dafeiyu-companion/0.6 (research)' },
            signal: AbortSignal.timeout(7000),
          })
          if (searchRes?.ok) {
            const arr = await searchRes.json().catch(() => null)
            const desc = Array.isArray(arr?.[2]) ? arr[2].find(Boolean) : ''
            const link = Array.isArray(arr?.[3]) ? arr[3].find(Boolean) : ''
            if (desc) {
              rawSummary = String(desc).trim().slice(0, 420)
              sourceUrl = String(link || '')
            }
          }
        } catch {}
      }

      if (!rawSummary && Array.isArray(extraFeeds) && extraFeeds.length) {
        const kw = target.topic.toLowerCase().slice(0, 12)
        for (const feedUrl of extraFeeds.slice(0, 4)) {
          const u = String(feedUrl || '').trim()
          if (!/^https:\/\//i.test(u)) continue
          let parsedFeed
          try { parsedFeed = new URL(u) } catch { continue }
          const fh = parsedFeed.hostname.replace(/^\[|\]$/g, '').toLowerCase()
          if (
            fh === 'localhost' || fh === '0.0.0.0' || fh === '::1' || fh === '::'
            || fh.endsWith('.local') || fh.endsWith('.internal')
            || /^(?:127\.|10\.|192\.168\.|169\.254\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|172\.(?:1[6-9]|2\d|3[01])\.|0\.|\d+$|0x[0-9a-f]+$)/i.test(fh)
            || /^f[cd]/i.test(fh) || /^fe[89ab]/i.test(fh) || /^::ffff:/i.test(fh)
          ) continue
          try {
            const fRes = await fetcher(u, {
              redirect: 'manual',
              headers: { 'user-agent': 'dafeiyu-companion/0.6 (rss-reader)' },
              signal: AbortSignal.timeout(6000),
            })
            if (!fRes?.ok) continue
            const xml = (await fRes.text()).slice(0, 1024 * 1024)
            const items = [...xml.matchAll(/<(?:item|entry)>([\s\S]*?)<\/(?:item|entry)>/gi)]
            for (const m of items.slice(0, 20)) {
              const block = m[1] || ''
              const title = (/<title[^>]*>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/i.exec(block)?.[1] || '').replace(/<[^>]+>/g, '').trim()
              const desc = (/<(?:description|summary)[^>]*>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/(?:description|summary)>/i.exec(block)?.[1] || '').replace(/<[^>]+>/g, '').trim()
              const link = (/<link[^>]*href="([^"]+)"/i.exec(block)?.[1] || /<link[^>]*>([^<]+)<\/link>/i.exec(block)?.[1] || '').trim()
              if (title && (title.toLowerCase().includes(kw) || desc.toLowerCase().includes(kw))) {
                rawSummary = `${title}：${desc}`.slice(0, 420)
                sourceUrl = link || u
                break
              }
            }
            if (rawSummary) break
          } catch {}
        }
      }

      let findings = rawSummary
      if (typeof llmCall === 'function') {
        try {
          const prompt = rawSummary
            ? `请用60-110字自然口语提炼关于「${target.topic}」的一两个有趣冷知识或实用亮点（供闲聊顺口分享，不要说教、不列编号）：\n参考资料：${rawSummary}`
            : `请用60-100字自然口语写出关于「${target.topic}」的一个有趣小常识或聊聊看的角度（不编造具体假数据，不列编号）。`
          const out = await llmCall(prompt, { maxTokens: 180 })
          if (out && String(out).trim().length >= 10) {
            findings = String(out).replace(/\s+/g, ' ').trim().slice(0, 180)
          }
        } catch {}
      }

      if (!findings) {
        findings = `查了一下「${target.topic}」，记在小本本里，回头找机会和主人聊聊看。`
      }

      target.findings = findings.slice(0, 220)
      target.sourceUrl = sourceUrl
      target.status = 'done'
      target.exploredAt = now()
      state.lastRunAt = target.exploredAt
      save()
      return { ok: true, topic: target }
    },

    /** 只读查看未分享的探索见闻（绝不提前改状态为 shared）；requireRelevance=true 时仅在话题相关/闲聊起头返回 */
    peekUnsharedHint({ query = '', nowMs = now(), requireRelevance = false } = {}) {
      const doneItems = state.topics.filter(t => t.status === 'done' && t.findings)
      if (!doneItems.length) return null
      let item = null
      if (requireRelevance) {
        item = doneItems.find(t => isQueryRelevantToDiscovery(query, t)) || null
      } else {
        item = doneItems[0] || null
      }
      if (!item) return null
      return {
        id: item.id,
        topic: item.topic,
        findings: item.findings,
        at: nowMs,
        hint: `刚顺手翻到点小见闻（${item.topic}）：${item.findings.slice(0, 85)}`,
      }
    },

    /** 仅在回复正文确实聊到或主动消息确认投递后，正式标记为已分享 */
    markShared(id, nowMs = now()) {
      const item = state.topics.find(t => t.id === id)
      if (!item) return false
      if (item.status === 'shared') return true
      item.status = 'shared'
      item.sharedAt = nowMs
      save()
      return true
    },

    consumeUnsharedHint(nowMs = now()) {
      const hit = this.peekUnsharedHint({ nowMs, requireRelevance: false })
      if (!hit) return null
      this.markShared(hit.id, nowMs)
      return hit
    },

    remove(id) {
      const before = state.topics.length
      state.topics = state.topics.filter(t => t.id !== id)
      if (state.topics.length !== before) {
        save()
        return true
      }
      return false
    },

    list(limit = 20) {
      return state.topics.slice(0, limit)
    },

    snapshot() {
      return {
        queued: state.topics.filter(t => t.status === 'queued').length,
        done: state.topics.filter(t => t.status === 'done').length,
        shared: state.topics.filter(t => t.status === 'shared').length,
        lastRunAt: state.lastRunAt,
        items: state.topics.slice(0, 16),
      }
    },
  }
}

/* ============================================================================
 * 3. P5：忙碌回复闸门（日程表忙碌态 + 危机穿透）
 * ========================================================================== */

const BUSY_KEYWORDS_RE = /(?:专注|开会|上课|学习|写作业|工作|忙着|外出|出门|做饭|洗澡|运动|健身|排练|值班|写稿|剪辑|打扫|购物|赶路)/

function toMinutes(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim())
  if (!m) return -1
  return Number(m[1]) * 60 + Number(m[2])
}

export function evaluateBusyReplyGate({
  schedule = [],
  currentActivity = '',
  text = '',
  nowMinutes = null,
  enabled = false,
  deferMs = 8000,
} = {}) {
  const hardCrisis = hasHardCrisisSignal(text)
  if (!enabled || hardCrisis) {
    return { busy: false, hardCrisis, activityTitle: '', deferMs: 0, busyContextNote: '' }
  }

  let matchedTitle = ''
  if (Number.isFinite(nowMinutes) && Array.isArray(schedule)) {
    for (const item of schedule) {
      const start = toMinutes(item?.start_time)
      const end = toMinutes(item?.end_time)
      if (start >= 0 && end > start && nowMinutes >= start && nowMinutes < end) {
        const title = String(item?.title || '')
        const note = String(item?.note || '')
        if (item?.status === 'busy' || item?.busy_level === 'busy' || BUSY_KEYWORDS_RE.test(`${title} ${note}`)) {
          matchedTitle = title || '手头的事'
          break
        }
      }
    }
  }
  if (!matchedTitle && BUSY_KEYWORDS_RE.test(String(currentActivity || ''))) {
    matchedTitle = String(currentActivity).slice(0, 24)
  }
  if (!matchedTitle) {
    return { busy: false, hardCrisis: false, activityTitle: '', deferMs: 0, busyContextNote: '' }
  }

  return {
    busy: true,
    hardCrisis: false,
    activityTitle: matchedTitle,
    deferMs: Math.max(1500, Math.min(25000, Number(deferMs) || 8000)),
    busyContextNote: `（手头正抽空忙着「${matchedTitle}」，可以简短先应一声，不必强撑长聊）`,
  }
}

/* ============================================================================
 * 4. P10：角色长期成长技能树 (Growth) — 零数值进 Prompt
 * ========================================================================== */

export const GROWTH_BRANCHES = [
  { id: 'empathy', label: '共情倾听', desc: '接住情绪、哄人与细腻陪伴' },
  { id: 'humor', label: '整活造梗', desc: '贴吧/群聊接梗、抽象幽默与吐槽' },
  { id: 'world', label: '生活见闻', desc: '读书、自主探索、日记与B站视野' },
  { id: 'memory', label: '记事本领', desc: '记住约定、习惯与重要日子' },
  { id: 'craft', label: '动手帮办', desc: '手机代操、文件解析与递话跑腿' },
]

function levelForXp(xp) {
  return 1 + Math.floor(Math.sqrt(Math.max(0, Number(xp) || 0) / 25))
}

export function createGrowthTracker({ store = null, now = () => Date.now() } = {}) {
  let data = {
    xp: Object.fromEntries(GROWTH_BRANCHES.map(b => [b.id, 0])),
    history: [],
  }

  function load() {
    if (!store?.getKv) return
    try {
      const saved = store.getKv(GROWTH_KV, null)
      if (saved && typeof saved.xp === 'object') {
        for (const b of GROWTH_BRANCHES) {
          data.xp[b.id] = Math.max(0, Number(saved.xp[b.id] || 0))
        }
        data.history = Array.isArray(saved.history) ? saved.history.slice(0, 40) : []
      }
    } catch {}
  }

  function save() {
    if (!store?.setKv) return
    try {
      store.setKv(GROWTH_KV, { version: 1, updatedAt: now(), xp: data.xp, history: data.history.slice(0, 40) })
    } catch {}
  }

  load()

  return {
    recordEvent(branchId, delta = 5, reason = '') {
      if (!Object.prototype.hasOwnProperty.call(data.xp, branchId)) return null
      const add = Math.max(1, Math.min(50, Number(delta) || 5))
      const prevLevel = levelForXp(data.xp[branchId])
      data.xp[branchId] += add
      const nextLevel = levelForXp(data.xp[branchId])
      const entry = {
        id: makeId('xp'),
        branch: branchId,
        delta: add,
        reason: String(reason || '').slice(0, 60),
        leveledUp: nextLevel > prevLevel,
        level: nextLevel,
        at: now(),
      }
      data.history.unshift(entry)
      data.history = data.history.slice(0, 40)
      save()
      return entry
    },

    snapshot() {
      const branches = GROWTH_BRANCHES.map(b => {
        const xp = data.xp[b.id] || 0
        const level = levelForXp(xp)
        const curFloor = (level - 1) * (level - 1) * 25
        const nextCeil = level * level * 25
        const progress = nextCeil > curFloor ? Math.min(1, (xp - curFloor) / (nextCeil - curFloor)) : 1
        return { ...b, xp, level, nextXp: nextCeil, progress: Number(progress.toFixed(3)) }
      })
      const totalXp = branches.reduce((s, b) => s + b.xp, 0)
      return { totalXp, branches, recent: data.history.slice(0, 12) }
    },
  }
}

/* ============================================================================
 * 5. P11：自主书架阅读 + 艾宾浩斯遗忘曲线回忆（书 5 天 / 梦 1.8 天）
 * ========================================================================== */

export function computeEbbinghausRetention(elapsedMs, { halfLifeDays = 5.0 } = {}) {
  const days = Math.max(0, Number(elapsedMs || 0) / 86400000)
  const hl = Math.max(0.2, Number(halfLifeDays) || 5.0)
  return Math.exp((-days * LN2) / hl)
}

const STARTER_BOOKS = [
  { id: 'book_little_prince', title: '小王子', author: '圣埃克苏佩里', category: '童话哲思', totalChapters: 12, currentChapter: 2, status: 'reading', notes: [{ chapter: 1, summary: '驯养就是建立羁绊，用心才能看清真正重要的东西。', readAt: 0 }], lastReadAt: 0 },
  { id: 'book_cats_cradle', title: '银河系漫游指南', author: '道格拉斯·亚当斯', category: '科幻幽默', totalChapters: 16, currentChapter: 0, status: 'queued', notes: [], lastReadAt: 0 },
]

export function createBookshelfEngine({ store = null, now = () => Date.now() } = {}) {
  let books = []

  function load() {
    if (!store?.getKv) {
      books = structuredClone(STARTER_BOOKS)
      return
    }
    try {
      const saved = store.getKv(BOOKSHELF_KV, null)
      if (Array.isArray(saved?.books) && saved.books.length) {
        books = saved.books
      } else {
        const t = now()
        books = STARTER_BOOKS.map(b => ({
          ...structuredClone(b),
          lastReadAt: b.status === 'reading' ? t : 0,
          notes: b.notes.map(n => ({ ...n, readAt: n.readAt || t })),
        }))
        save()
      }
    } catch {
      books = structuredClone(STARTER_BOOKS)
    }
  }

  function save() {
    if (!store?.setKv) return
    try {
      store.setKv(BOOKSHELF_KV, { version: 1, updatedAt: now(), books: books.slice(0, 40) })
    } catch {}
  }

  load()

  return {
    addBook({ title = '', author = '', category = '随笔', totalChapters = 10 } = {}) {
      const clean = String(title || '').trim().slice(0, 50)
      if (!clean) return { ok: false, error: '书名不能为空' }
      const item = {
        id: makeId('book'),
        title: clean,
        author: String(author || '').trim().slice(0, 32),
        category: String(category || '随笔').trim().slice(0, 20),
        totalChapters: Math.max(1, Math.min(200, Number(totalChapters) || 10)),
        currentChapter: 0,
        status: 'queued',
        notes: [],
        lastReadAt: 0,
      }
      books.unshift(item)
      save()
      return { ok: true, book: item }
    },

    removeBook(id) {
      const before = books.length
      books = books.filter(b => b.id !== id)
      if (books.length !== before) {
        save()
        return true
      }
      return false
    },

    async readNextChapter({ bookId = '', llmCall = null } = {}) {
      const book = bookId
        ? books.find(b => b.id === bookId)
        : (books.find(b => b.status === 'reading') || books.find(b => b.status === 'queued'))
      if (!book) return { ok: false, error: '书架上没有待读的书啦' }

      book.currentChapter = Math.min(book.totalChapters, Number(book.currentChapter || 0) + 1)
      book.status = book.currentChapter >= book.totalChapters ? 'finished' : 'reading'
      book.lastReadAt = now()

      let summary = `刚翻完《${book.title}》第 ${book.currentChapter} 节，有点触动，记在心里慢慢回味。`
      if (typeof llmCall === 'function') {
        try {
          const out = await llmCall(
            `你是正在闲暇读书的小鲸鱼。请用 45~85 字写一条读完《${book.title}》${book.author ? `（${book.author}）` : ''}第 ${book.currentChapter}/${book.totalChapters} 节后的真实随笔感悟，口吻自然不做作，不要写书评套话。`,
            { maxTokens: 160 }
          )
          if (out && String(out).trim().length >= 8) {
            summary = String(out).replace(/\s+/g, ' ').trim().slice(0, 140)
          }
        } catch {}
      }

      book.notes = Array.isArray(book.notes) ? book.notes : []
      book.notes.unshift({ chapter: book.currentChapter, summary, readAt: book.lastReadAt })
      book.notes = book.notes.slice(0, 12)
      save()
      return { ok: true, book, note: book.notes[0] }
    },

    recallWithEbbinghaus({ query = '', nowMs = now(), halfLifeDays = 5.0 } = {}) {
      const q = String(query || '').toLowerCase()
      const hits = []
      for (const b of books) {
        if (!b.lastReadAt || !b.notes?.length) continue
        const retention = computeEbbinghausRetention(nowMs - b.lastReadAt, { halfLifeDays })
        if (retention < 0.18) continue
        const latest = b.notes[0]
        const titleLow = String(b.title || '').toLowerCase()
        const text = `${titleLow} ${b.author} ${b.category} ${latest.summary}`.toLowerCase()
        const matched = !q
          || text.includes(q)
          || (titleLow.length >= 2 && q.includes(titleLow))
          || q.split(/\s+/).some(w => w.length >= 2 && text.includes(w))
          || (() => {
            const cjk = q.replace(/[^\u4e00-\u9fa5]/g, '')
            let hits = 0
            for (let i = 0; i < cjk.length - 1; i++) {
              if (text.includes(cjk.slice(i, i + 2))) hits++
              if (hits >= 2) return true
            }
            return false
          })()
        if (!matched) continue
        const clarity = retention >= 0.45 ? 'vivid' : 'fuzzy'
        const snippet = clarity === 'vivid'
          ? `最近在看《${b.title}》，记得有一段挺有意思：${latest.summary.slice(0, 65)}`
          : `前几天好像翻过《${b.title}》，隐约记得一点：${latest.summary.slice(0, 32)}…`
        hits.push({ bookId: b.id, title: b.title, retention: Number(retention.toFixed(3)), clarity, snippet })
      }
      hits.sort((a, b) => b.retention - a.retention)
      return hits.slice(0, 2)
    },

    /** 返回最近一条尚未真正分享给主人的读书笔记（只读，不消费） */
    getLatestUnsharedNote(nowMs = now(), { maxAgeMs = 48 * 3600000 } = {}) {
      for (const b of books) {
        const latest = Array.isArray(b.notes) ? b.notes[0] : null
        if (!latest || latest.sharedAt) continue
        if (latest.readAt && (nowMs - Number(latest.readAt)) > maxAgeMs) continue
        return {
          bookId: b.id,
          title: b.title,
          author: b.author || '',
          chapter: latest.chapter,
          totalChapters: b.totalChapters,
          note: latest.summary || '',
          readAt: latest.readAt || 0,
        }
      }
      return null
    },

    /** 确认读书笔记已真正分享给主人后再打标 */
    markNoteShared(bookId, chapter, nowMs = now()) {
      const book = books.find(b => b.id === bookId)
      if (!book || !Array.isArray(book.notes)) return false
      const note = book.notes.find(n => Number(n.chapter) === Number(chapter))
      if (!note) return false
      note.sharedAt = nowMs
      save()
      return true
    },

    snapshot(nowMs = now()) {
      return {
        books: books.map(b => ({
          ...b,
          retention: b.lastReadAt ? Number(computeEbbinghausRetention(nowMs - b.lastReadAt, { halfLifeDays: 5.0 }).toFixed(3)) : 0,
        })),
      }
    },
  }
}
