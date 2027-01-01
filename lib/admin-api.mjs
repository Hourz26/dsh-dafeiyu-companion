import { existsSync } from 'node:fs'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { getCalendarInfo } from './life.mjs'
import { sanitizeCompactionSettings } from './compaction-config.mjs'
import { DEFAULT_LAB_SCENARIOS, NATURAL_CANDIDATE_PERSONA } from './persona-lab.mjs'
import { createNonceGuard } from './nonce-guard.mjs'
import { ensureTavernPersona, compileTavernPrompt, exportSillyTavernCardV2, importSillyTavernCardV2 } from './tavern-persona.mjs'
import { estimateTokenCostCny } from './ops-telemetry.mjs'
import { resolveCloudServiceConfig } from './host-model-router.mjs'
import { analyzeSlopForensics } from './slop-forensics.mjs'
import { runAgiFiveDimBenchmark } from './agi-eval-benchmark.mjs'
import { assertSafeLocalPath, assertSafeProviderUrl, sanitizeFileName } from './shared/net-safe.mjs'

const WORKBENCH_JS_PATH = join(dirname(fileURLToPath(import.meta.url)), '..', 'client', 'memory-workbench.js')
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

export const API_BASE = '/api/dafeiyu/v1'

const isLocalAddr = v => ['localhost', '127.0.0.1', '[::1]', '::1', '::ffff:127.0.0.1'].includes(String(v || '').toLowerCase())

function isAllowedRequest(req) {
  const remote = req.socket?.remoteAddress || req.connection?.remoteAddress
  if (remote && !isLocalAddr(remote)) return false
  if (req.headers?.['sec-fetch-site'] === 'cross-site') return false
  const method = String(req.method || 'GET').toUpperCase()
  const hostHeader = String(req.headers?.host || '').trim()
  if (hostHeader && !/^[a-zA-Z0-9.:\[\]-]{1,255}$/.test(hostHeader)) return false
  if (['POST', 'PUT', 'DELETE', 'PATCH'].includes(method)) {
    const origin = String(req.headers?.origin || '').trim()
    if (origin && hostHeader) {
      try {
        const ou = new URL(origin)
        const hostOnly = hostHeader.replace(/:\d+$/, '').replace(/^\[|\]$/g, '').toLowerCase()
        const originHost = ou.hostname.replace(/^\[|\]$/g, '').toLowerCase()
        if (originHost !== hostOnly && !(isLocalAddr(originHost) && isLocalAddr(hostOnly))) return false
      } catch {
        return false
      }
    }
  }
  return true
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(JSON.stringify(data))
}

async function readJsonBody(req, maxBytes = 262144) {
  if (typeof req.body === 'string') {
    if (Buffer.byteLength(req.body, 'utf8') > maxBytes) throw Object.assign(new Error('请求体过大'), { statusCode: 413 })
    return req.body ? JSON.parse(req.body) : {}
  }
  if (Buffer.isBuffer(req.body)) {
    if (req.body.length > maxBytes) throw Object.assign(new Error('请求体过大'), { statusCode: 413 })
    const s = req.body.toString('utf8')
    return s ? JSON.parse(s) : {}
  }
  if (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) {
    return req.body
  }
  const chunks = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8')
    total += buf.length
    if (total > maxBytes) throw Object.assign(new Error('请求体过大'), { statusCode: 413 })
    chunks.push(buf)
  }
  const raw = Buffer.concat(chunks, total).toString('utf8')
  return raw ? JSON.parse(raw) : {}
}

const SECRET_MASK = '***'
const SECRET_FIELD_RE = /(?:(?:^|_)(?:access_token|api_key|private_key|secret|password|cookie|sessdata|bili_jct|refresh_token)|(?:accessToken|apiKey|privateKey|refreshToken))$/i

export function maskSecretSettings(obj) {
  if (!obj || typeof obj !== 'object') return obj
  if (Array.isArray(obj)) return obj.map(item => maskSecretSettings(item))
  const out = {}
  for (const [k, v] of Object.entries(obj)) {
    if (FORBIDDEN_KEYS.has(k)) continue
    if (SECRET_FIELD_RE.test(k) && typeof v === 'string') {
      out[k] = v.trim() ? SECRET_MASK : ''
    } else if (v && typeof v === 'object') {
      out[k] = maskSecretSettings(v)
    } else {
      out[k] = v
    }
  }
  return out
}

export function restoreMaskedSecrets(patch, current) {
  if (!patch || typeof patch !== 'object') return patch
  if (Array.isArray(patch)) {
    const curArr = Array.isArray(current) ? current : []
    return patch.map((item, idx) => (item && typeof item === 'object') ? restoreMaskedSecrets(item, curArr[idx]) : item)
  }
  const out = {}
  for (const [k, v] of Object.entries(patch)) {
    if (FORBIDDEN_KEYS.has(k)) continue
    const curVal = current && typeof current === 'object' ? current[k] : undefined
    if (SECRET_FIELD_RE.test(k) && typeof v === 'string' && v.trim() === SECRET_MASK) {
      if (typeof curVal === 'string') out[k] = curVal
    } else if (v && typeof v === 'object') {
      out[k] = restoreMaskedSecrets(v, curVal)
    } else {
      out[k] = v
    }
  }
  return out
}

function syncActiveTavernPrimaryPrompt(store, nextPersona, nextRoleName = '') {
  try {
    const cur = store.getSettings()
    const tp = cur?.tavern_persona
    if (!tp || tp.enabled === false || !Array.isArray(tp.presets) || !tp.presets.length) return
    const active = tp.presets.find(p => p.id === tp.active_preset_id) || tp.presets[0]
    if (!active || !Array.isArray(active.blocks)) return
    const updatedPresets = tp.presets.map(p => {
      if (p.id !== active.id) return p
      const blocks = p.blocks.map(b => (b.id === 'main_persona' || b.role === 'system') && b.id === 'main_persona'
        ? { ...b, content: nextPersona }
        : b)
      const hasMain = blocks.some(b => b.id === 'main_persona')
      if (!hasMain && blocks.length) {
        const idx = blocks.findIndex(b => b.enabled !== false)
        if (idx >= 0) blocks[idx] = { ...blocks[idx], content: nextPersona }
      }
      return { ...p, ...(nextRoleName ? { name: p.name } : {}), blocks }
    })
    store.updateSettings({ tavern_persona: { ...tp, presets: updatedPresets } })
  } catch {}
}

export function createAdminApi({ store, life, memoryEngine = null, memoryAdapter = null, learningAdapter = null, tieba = null, bilibili = null, stickerEngine = null, memeEngine = null, gengWiki = null, memeForge = null, ttsEngine = null, phoneController = null, phoneSubAgent = null, vdisplayManager = null, peopleAligner = null, relayEngine = null, exploration = null, growthTracker = null, bookshelf = null, antiBrainwashGate = null, habitNotebook = null, stickerAnnotator = null, transportManager = null, syncStandbyTransport = null, canHandleScene = null, onebot, wechat = null, proactive, bridge = null, profileHost = null }) {
  const routes = new Map()
  const nonceGuard = createNonceGuard({ now: () => store.now() })
  let cachedClinic = { at: 0, value: null }
  const allowedMediaRoots = () => [store.dataDir, store.rootDataDir, store.workspaceDir].filter(Boolean)
  const add = (method, suffix, fn) => {
    const path = API_BASE + suffix
    const key = `${method} ${path}`
    routes.set(key, fn)
  }

  add('POST', '/security/nonce', async req => {
    const body = await readJsonBody(req)
    const action = String(body?.action || '').trim()
    const target = String(body?.target || '').trim()
    if (!action) return { ok: false, error: '缺少 action 参数' }
    return { ok: true, ...nonceGuard.issue({ action, target }) }
  })

  add('POST', '/memories/purge-user', async req => {
    const body = await readJsonBody(req)
    const userId = String(body?.user_id || '').trim()
    const nonce = String(body?.nonce || '').trim()
    if (!userId) return { ok: false, error: '缺少 user_id 参数' }
    const check = nonceGuard.consume({ nonce, action: 'purge_user_memories', target: userId })
    if (!check.ok) return { ok: false, error: check.reason }
    const result = memoryAdapter?.engine?.purgeUserMemories
      ? memoryAdapter.engine.purgeUserMemories({ personaId: body?.persona_id || 'default', userId })
      : { deletedMemories: 0, deletedTurns: 0, prunedEntities: 0 }
    // 同步清理旧表遗留数据，避免旧表残留该用户隐私
    const bareId = userId.replace(/^(?:qq|wechat|tieba|bilibili):/i, '')
    let legacyDeleted = 0
    try {
      const ids = [...new Set([userId, bareId].filter(Boolean))]
      for (const tid of ids) {
        legacyDeleted += store.db.prepare('DELETE FROM memories WHERE target_qq = ?').run(tid).changes || 0
        legacyDeleted += store.db.prepare('DELETE FROM core_memory WHERE target_qq = ?').run(tid).changes || 0
        legacyDeleted += store.db.prepare('DELETE FROM timeline_events WHERE target_qq = ?').run(tid).changes || 0
        legacyDeleted += store.db.prepare('DELETE FROM person_profiles WHERE target_qq = ?').run(tid).changes || 0
      }
    } catch {}
    return { ok: true, user_id: userId, ...result, legacyDeleted }
  })

  add('POST', '/people/align/propose', async req => {
    if (!peopleAligner) return { ok: false, error: '跨平台身份对齐未启用' }
    const body = await readJsonBody(req)
    const item = peopleAligner.propose({
      a: body?.a,
      b: body?.b,
      reason: body?.reason || '面板手动提议',
      score: Number(body?.score ?? 1),
    })
    if (!item) return { ok: false, error: '参数不完整、同平台或已存在绑定' }
    return { ok: true, candidate: item }
  })

  add('POST', '/people/align/approve', async req => {
    if (!peopleAligner) return { ok: false, error: '跨平台身份对齐未启用' }
    const body = await readJsonBody(req)
    const link = peopleAligner.approve(body?.id)
    if (!link) return { ok: false, error: '未找到该待审候选' }
    return { ok: true, link }
  })

  add('POST', '/people/align/reject', async req => {
    if (!peopleAligner) return { ok: false, error: '跨平台身份对齐未启用' }
    const body = await readJsonBody(req)
    const ok = peopleAligner.reject(body?.id)
    return { ok, error: ok ? undefined : '未找到该待审候选' }
  })

  // Tier 4：记忆健康诊所 / 30 天时光机回滚 / 历史聊天与 JSONL 导入导出 / 临时暂停主动联系
  add('GET', '/memory/clinic', async () => {
    if (!memoryAdapter?.runHealthClinic) return { ok: false, error: '五阶段记忆引擎未启用' }
    return memoryAdapter.runHealthClinic({ dryRun: true })
  })

  add('POST', '/memory/clinic/repair', async () => {
    if (!memoryAdapter?.runHealthClinic) return { ok: false, error: '五阶段记忆引擎未启用' }
    return memoryAdapter.runHealthClinic({ dryRun: false })
  })

  add('GET', '/memory/mutations', async () => {
    if (!memoryAdapter?.listMutations) return { ok: true, items: [] }
    return { ok: true, items: memoryAdapter.listMutations(30) }
  })

  add('POST', '/memory/mutations/rollback', async req => {
    if (!memoryAdapter?.rollbackMutation) return { ok: false, error: '五阶段记忆引擎未启用' }
    const body = await readJsonBody(req)
    return memoryAdapter.rollbackMutation(body?.id, { force: Boolean(body?.force) })
  })

  add('GET', '/memory/export-jsonl', async () => {
    if (!memoryAdapter?.exportJsonl) return { ok: false, error: '五阶段记忆引擎未启用' }
    return { ok: true, ...memoryAdapter.exportJsonl({ personaId: 'default' }) }
  })

  add('POST', '/memory/import-jsonl', async req => {
    if (!memoryAdapter?.importJsonl) return { ok: false, error: '五阶段记忆引擎未启用' }
    const body = await readJsonBody(req, 16 * 1024 * 1024)
    return memoryAdapter.importJsonl(String(body?.jsonl || ''), { personaId: 'default' })
  })

  add('POST', '/memory/import-chat', async req => {
    if (!memoryAdapter?.importChatText) return { ok: false, error: '五阶段记忆引擎未启用' }
    const body = await readJsonBody(req, 16 * 1024 * 1024)
    const ownerQq = store.getSettings().onebot?.owner_qq || ''
    const sid = String(body?.sessionId || (ownerQq ? store.privateSessionId(ownerQq) : 'global'))
    return memoryAdapter.importChatText({
      rawText: String(body?.text || ''),
      personaId: 'default',
      channel: 'qq',
      sessionId: sid,
      userId: ownerQq ? `qq:${ownerQq}` : null,
    })
  })

  add('POST', '/proactive/pause', async req => {
    if (!proactive?.contactPause) return { ok: false, error: '暂停守卫未启用' }
    const body = await readJsonBody(req)
    const ownerQq = String(body?.target_qq || store.getSettings().onebot?.owner_qq || '').trim()
    if (!ownerQq) return { ok: false, error: '未配置目标 QQ' }
    const hrs = Math.max(0.5, Math.min(336, Number(body?.hours ?? 24)))
    const entry = proactive.contactPause.pause(ownerQq, { durationHours: hrs, reason: String(body?.reason || '面板手动暂停') })
    return { ok: true, entry }
  })

  add('POST', '/proactive/resume', async req => {
    if (!proactive?.contactPause) return { ok: false, error: '暂停守卫未启用' }
    const body = await readJsonBody(req)
    const ownerQq = String(body?.target_qq || store.getSettings().onebot?.owner_qq || '').trim()
    if (!ownerQq) return { ok: false, error: '未配置目标 QQ' }
    proactive.contactPause.resume(ownerQq)
    return { ok: true }
  })

  // P61：跨窗口递话与蹲人带回执
  add('GET', '/relay/list', async () => ({ ok: true, items: relayEngine ? relayEngine.list({ limit: 30 }) : [] }))
  add('POST', '/relay/create', async req => {
    if (!relayEngine) return { ok: false, error: '跨窗口递话未启用' }
    const body = await readJsonBody(req)
    const ownerQq = String(body?.requester_qq || store.getSettings().onebot?.owner_qq || '').trim()
    return relayEngine.createTask({
      requesterQq: ownerQq,
      targetGroupId: body?.target_group_id,
      targetUserId: body?.target_user_id,
      targetName: body?.target_name,
      message: body?.message,
      ttlHours: Number(body?.ttl_hours || 48),
    })
  })
  add('POST', '/relay/cancel', async req => {
    if (!relayEngine) return { ok: false, error: '跨窗口递话未启用' }
    const body = await readJsonBody(req)
    return { ok: relayEngine.cancel(body?.id) }
  })

  // P26：目标驱动后台自主探索
  add('GET', '/exploration/list', async () => ({ ok: true, ...(exploration ? exploration.snapshot() : { queued: 0, done: 0, shared: 0, items: [] }) }))
  add('POST', '/exploration/add', async req => {
    if (!exploration) return { ok: false, error: '自主探索未启用' }
    const body = await readJsonBody(req)
    return exploration.addTopic(body?.topic, { source: 'manual' })
  })
  add('POST', '/exploration/run', async () => {
    if (!exploration) return { ok: false, error: '自主探索未启用' }
    const llmCall = bridge ? (p, o) => bridge.backgroundLlmCall(p, o) : null
    const res = await exploration.exploreNext({ llmCall })
    if (res?.ok && store.getSettings().life?.growth_tree_enabled !== false) {
      growthTracker?.recordEvent?.('world', 6, `自主探索「${res.topic?.topic || ''}」`)
    }
    return res
  })
  add('POST', '/exploration/delete', async req => {
    if (!exploration) return { ok: false, error: '自主探索未启用' }
    const body = await readJsonBody(req)
    return { ok: exploration.remove(body?.id) }
  })

  // P11：自主书架阅读与艾宾浩斯遗忘曲线
  add('GET', '/bookshelf/list', async () => ({ ok: true, ...(bookshelf ? bookshelf.snapshot(store.now()) : { books: [] }) }))
  add('POST', '/bookshelf/add', async req => {
    if (!bookshelf) return { ok: false, error: '自主书架未启用' }
    const body = await readJsonBody(req)
    return bookshelf.addBook({
      title: body?.title,
      author: body?.author,
      category: body?.category,
      totalChapters: Number(body?.total_chapters || 10),
    })
  })
  add('POST', '/bookshelf/read', async req => {
    if (!bookshelf) return { ok: false, error: '自主书架未启用' }
    const body = await readJsonBody(req).catch(() => ({}))
    const llmCall = bridge ? (p, o) => bridge.backgroundLlmCall(p, o) : null
    const res = await bookshelf.readNextChapter({ bookId: body?.book_id || '', llmCall })
    if (res?.ok && store.getSettings().life?.growth_tree_enabled !== false) {
      growthTracker?.recordEvent?.('world', 5, `阅读《${res.book?.title || ''}》第${res.book?.currentChapter || 1}节`)
    }
    return res
  })
  add('POST', '/bookshelf/delete', async req => {
    if (!bookshelf) return { ok: false, error: '自主书架未启用' }
    const body = await readJsonBody(req)
    return { ok: bookshelf.removeBook(body?.id) }
  })

  // S42：“习惯小本本”三元组（关系 / 条件 / 反例）
  add('GET', '/habits/list', async () => ({ ok: true, items: habitNotebook ? habitNotebook.list({ limit: 50 }) : [] }))
  add('POST', '/habits/upsert', async req => {
    if (!habitNotebook) return { ok: false, error: '习惯小本本未启用' }
    const body = await readJsonBody(req)
    return habitNotebook.upsert({
      subject: body?.subject || '主人',
      relation: body?.relation,
      condition: body?.condition,
      counterexample: body?.counterexample,
    })
  })
  add('POST', '/habits/delete', async req => {
    if (!habitNotebook) return { ok: false, error: '习惯小本本未启用' }
    const body = await readJsonBody(req)
    return { ok: habitNotebook.remove(body?.id) }
  })

  // S41：抗洗脑观察账本
  add('GET', '/persona/anti-brainwash', async () => ({ ok: true, items: antiBrainwashGate ? antiBrainwashGate.list(30) : [] }))
  add('POST', '/persona/anti-brainwash/delete', async req => {
    if (!antiBrainwashGate) return { ok: false, error: '抗洗脑守卫未启用' }
    const body = await readJsonBody(req)
    return { ok: antiBrainwashGate.remove(body?.id) }
  })

  // P72：表情库一键批量识图补全空白标签（严格保护人工标注）
  add('POST', '/stickers/batch-annotate', async req => {
    if (!stickerAnnotator) return { ok: false, error: '表情批量补标器未就绪' }
    const body = await readJsonBody(req).catch(() => ({}))
    return await stickerAnnotator.run({
      limit: Number(body?.limit || 12),
      packId: String(body?.pack_id || ''),
    })
  })

  add('GET', '/snapshot', async () => {
    const cal = getCalendarInfo(store.now())
    const lifeState = life.tickLifeState()
    const settingsNow = store.getSettings()
    const ownerQq = settingsNow.onebot?.owner_qq || ''
    if (ownerQq) store.getPersonProfile(ownerQq)
    const rawRhythm = typeof life.getOwnerRhythm === 'function' ? life.getOwnerRhythm(ownerQq) : null
    const ownerRhythm = rawRhythm ? {
      adapt_enabled: rawRhythm.adapt_enabled,
      has_enough_data: rawRhythm.has_enough_data,
      sample_days: rawRhythm.sample_days,
      active_days: rawRhythm.active_days,
      sample_messages: rawRhythm.sample_messages,
      typical_wake_text: rawRhythm.typical_wake_text,
      typical_sleep_text: rawRhythm.typical_sleep_text,
      peak_hours: rawRhythm.peak_hours,
      morning_window: rawRhythm.morning_window,
      goodnight_window: rawRhythm.goodnight_window,
    } : null
    // 并行执行耗时异步探测，并给全表向量体检加 60s 缓存，防止每次面板刷新阻塞事件循环
    const [ttsStatus, compactionStatus] = await Promise.all([
      ttsEngine ? ttsEngine.health().catch(() => ({ ok: false, enabled: false, status: 'error' })) : Promise.resolve({ ok: false, enabled: false, status: 'disabled' }),
      bridge
        ? bridge.getCompactionStatus().catch(err => ({ settings: sanitizeCompactionSettings(settingsNow.chat?.compaction || {}), engine: 'dafeiyu-clean-summary', sessions: [], error: String(err?.message || err) }))
        : Promise.resolve(null),
    ])
    const nowTs = store.now()
    let clinicResult = cachedClinic.value
    if (memoryAdapter?.runHealthClinic && (!clinicResult || nowTs - cachedClinic.at > 60000)) {
      clinicResult = memoryAdapter.runHealthClinic({ dryRun: true })
      cachedClinic = { at: nowTs, value: clinicResult }
    }
    const ledgerSummary = bridge?.tokenLedger ? bridge.tokenLedger.summary() : null
    const pickCloud = svc => {
      const r = resolveCloudServiceConfig(svc, settingsNow)
      return { service: r.service, mode: r.mode, provider: r.provider, baseUrl: r.baseUrl, model: r.model, voice: r.voice || '' }
    }
    return {
      ok: true,
      character_cards: profileHost ? profileHost.getSummary() : null,
      calendar: cal,
      settings: maskSecretSettings(settingsNow),
      cloud_resolved: {
        embedding: pickCloud('embedding'),
        tts: pickCloud('tts'),
        vision: pickCloud('vision'),
        summary: pickCloud('summary'),
      },
      laya_status: {
        enabled: settingsNow.laya?.enabled === true || settingsNow.onebot?.laya_gate_enabled === true,
        endpoint: String(settingsNow.laya?.endpoint || process.env.LAYA_DECIDE_URL || 'http://127.0.0.1:11436').trim(),
        timeout_ms: Number(settingsNow.laya?.timeout_ms || 1200),
      },
      transport_status: transportManager ? transportManager.status() : null,
      onebot: onebot.status(),
      wechat: wechat ? wechat.status() : { enabled: false, running: false, connected: false },
      tts_status: ttsStatus,
      life: lifeState,
      owner_rhythm: ownerRhythm,
      schedule: store.getSchedule(cal.date),
      weather: life.weatherCache.data,
      dates: life.getUpcomingDates(365),
      followups: store.listFollowups('', ['open', 'followup_review']),
      profiles: store.listPersonProfiles(),
      core_memory: store.listCoreMemory(ownerQq),
      memories: store.listMemories({ target_qq: ownerQq, includeForgotten: true, limit: 100 }),
      memory_counts: store.countMemoriesByKind({ target_qq: ownerQq, includeForgotten: true }),
      learning_cards: store.listLearningCards({ limit: 30 }),
      learning_v2_stats: learningAdapter ? learningAdapter.engine.store.getStats() : null,
      idle_activities: store.listIdleActivities(40),
      tieba_status: tieba ? tieba.statusSnapshot() : { configured: false, logged_in: false },
      bilibili_status: bilibili ? bilibili.statusSnapshot() : { enabled: false, configured: false, logged_in: false },
      bilibili_watched: store.listBilibiliWatched(20),
      bilibili_outbox: store.listBilibiliOutbox(20),
      bilibili_inbox: store.listBilibiliInbox(15),
      phone_status: phoneController ? phoneController.getStatusSummary() : { enabled: false, serial: '127.0.0.1:5555', recent_actions: [] },
      emotion_state: bridge?.emotionState ? bridge.emotionState.snapshot(nowTs) : null,
      token_ledger: ledgerSummary,
      people_align: peopleAligner ? { stats: peopleAligner.stats(), pending: peopleAligner.pending(), links: peopleAligner.list() } : null,
      tier_telemetry: {
        kv_drift: bridge?.kvDrift ? bridge.kvDrift.summary() : { trackedSessions: 0, driftCount: 0, healthy: true, recentDrifts: [] },
        cost_cny: estimateTokenCostCny(ledgerSummary ? ledgerSummary.buckets : {}, { nowMs: nowTs }),
        sleep_debt: life?.sleepDebt ? life.sleepDebt.snapshot() : { debtHours: 0, napMinutesToday: 0, feeling: '' },
        contact_pause: (ownerQq && proactive?.contactPause) ? proactive.contactPause.checkBlocked(ownerQq, { nowMs: nowTs }) : { blocked: false, reason: '' },
        proactive_circuit: proactive?.sendCircuit ? proactive.sendCircuit.status(nowTs) : { open: false, remainingMs: 0, recentFailures: 0 },
        media_sense: bridge?.mediaSense ? bridge.mediaSense.stats() : { cached: 0 },
        assertions: memoryAdapter?.listAssertions ? memoryAdapter.listAssertions({ userId: ownerQq || null, limit: 16 }) : [],
        clinic: clinicResult,
        mutations: memoryAdapter?.listMutations ? memoryAdapter.listMutations(12) : [],
        relay_tasks: relayEngine ? relayEngine.list({ limit: 20 }) : [],
        exploration: exploration ? exploration.snapshot() : { queued: 0, done: 0, shared: 0, items: [] },
        growth: growthTracker ? growthTracker.snapshot() : { totalXp: 0, branches: [], recent: [] },
        bookshelf: bookshelf ? bookshelf.snapshot(nowTs) : { books: [] },
        habits: habitNotebook ? habitNotebook.list({ limit: 30 }) : [],
        anti_brainwash: antiBrainwashGate ? antiBrainwashGate.list(20) : [],
        sticker_annotate: stickerAnnotator ? stickerAnnotator.getProgress() : { running: false, total: 0, done: 0, skipped: 0, failed: 0 },
        otel_traces: bridge?.tracer ? bridge.tracer.listTraces({ limit: 15 }) : [],
        slop_forensics: store.getKv?.('slop_forensics_report', null) || null,
        tom_beliefs: memoryAdapter?.listTomBeliefs ? memoryAdapter.listTomBeliefs({ userId: ownerQq || null, limit: 10 }) : [],
        mem_scenes: memoryAdapter?.listMemScenes ? memoryAdapter.listMemScenes({ limit: 10 }) : [],
        experiences: memoryAdapter?.listExperiences ? memoryAdapter.listExperiences({ limit: 15 }) : [],
      },
      phone_subagent: phoneSubAgent ? phoneSubAgent.getStatusSummary() : null,
      vdisplay_status: vdisplayManager ? vdisplayManager.getStatus() : null,
      tieba_outbox: store.listTiebaOutbox(30),
      tieba_samples: store.listTiebaBarSamples('', 15),
      tieba_inbox: store.listTiebaInbox(15),
      tieba_signs: store.listTiebaSignLogs(cal.date),
      diaries: store.listDiaries({ limit: 12 }),
      recalls: store.recentRecalls(ownerQq, 5),
      proactive: store.listProactive(15),
      metrics: store.recentMetrics(15),
      stickers: store.listStickers({ limit: 24, offset: 0 }),
      sticker_total: store.countStickers(),
      sticker_packs: store.listStickerPacks(),
      sticker_embed_progress: stickerEngine?.lastEmbedProgress || { running: false, total: 0, done: 0, failed: 0, lastError: '' },
      groups: store.listGroupStates(),
      backups: store.listBackups().slice(0, 10).map(b => ({ filename: b.filename, size: b.size, mtime_ms: b.mtime_ms })),
      compaction: compactionStatus,
    }
  })

  add('GET', '/stickers/list', async (_req, url) => {
    const packId = url.searchParams.get('pack_id') || ''
    const q = (url.searchParams.get('q') || '').trim()
    const semantic = url.searchParams.get('semantic') === '1'
    const page = Math.max(1, Number(url.searchParams.get('page') || 1))
    const pageSize = Math.max(6, Math.min(60, Number(url.searchParams.get('page_size') || 24)))
    if (semantic && q && stickerEngine) {
      const res = await stickerEngine.searchStickers({ query: q, pack_id: packId, limit: pageSize })
      return {
        ok: true,
        mode: res.mode,
        items: res.items,
        total: res.items.length,
        page: 1,
        page_size: pageSize,
      }
    }
    const total = store.countStickers({ pack_id: packId, query: q })
    const items = store.listStickers({ pack_id: packId, query: q, limit: pageSize, offset: (page - 1) * pageSize })
    return { ok: true, mode: 'browse', items, total, page, page_size: pageSize }
  })

  add('POST', '/stickers/rebuild-embeddings', async () => {
    if (!stickerEngine) throw new Error('表情包向量引擎未就绪')
    const result = await stickerEngine.buildMissingEmbeddings({ batchSize: 24, maxBatches: 100 })
    return { ok: true, result, packs: store.listStickerPacks() }
  })

  add('POST', '/stickers/import-local', async req => {
    if (!stickerEngine) throw new Error('表情包导入引擎未就绪')
    const body = await readJsonBody(req).catch(() => ({}))
    const rawDir = String(body.dir || '').trim()
    if (!rawDir) throw new Error('请指定待导入的本地表情包目录')
    const safeDir = assertSafeLocalPath(rawDir, [...allowedMediaRoots(), '/tmp', '/var/tmp'], { mustExist: true, allowDir: true, denySensitive: true })
    const imported = await stickerEngine.importFromMemeManagerDir(safeDir, { copyFiles: true })
    if (body.build_embeddings !== false) {
      stickerEngine.buildMissingEmbeddings({ batchSize: 24, maxBatches: 100 }).catch(() => {})
    }
    return { ok: true, imported, packs: store.listStickerPacks() }
  })

  add('POST', '/diaries/auto', async req => {
    const body = await readJsonBody(req).catch(() => ({}))
    const item = body.kind === 'dream'
      ? await life.maybeGenerateMorningDream({ force: true })
      : await life.maybeWriteNightlyDiary({ force: true })
    return { ok: true, item }
  })

  add('POST', '/backup/create', async () => {
    const backup = store.createBackup('manual')
    return { ok: true, backup: { filename: backup.filename, size: backup.size } }
  })

  add('POST', '/life/stage', async req => {
    const body = await readJsonBody(req)
    const stage = body.stage
    if (!['awake', 'napping', 'sleeping'].includes(stage)) throw new Error('无效的作息阶段')
    const state = life.setSleepStageManual(stage)
    return { ok: true, life: state }
  })

  add('POST', '/stickers/upload', async req => {
    const body = await readJsonBody(req, 7 * 1024 * 1024)
    const dataUrl = String(body.data_url || '')
    const m = dataUrl.match(/^data:(image\/(?:png|jpeg|jpg|gif|webp));base64,(.+)$/i)
    if (!m) throw new Error('请上传有效的 PNG/JPG/GIF/WEBP 图片')
    const mediaType = m[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : m[1].toLowerCase()
    const bytes = Buffer.from(m[2], 'base64')
    if (!bytes.length) throw new Error('图片内容为空')
    if (bytes.length > 5 * 1024 * 1024) throw new Error('图片超过 5MB 上限')
    const item = store.addSticker({
      name: body.name || '未命名表情',
      emotion: body.emotion || '通用',
      tags: body.tags || '',
      use_when: body.use_when || '',
      bytes,
      media_type: mediaType,
      source_type: 'upload',
    })
    stickerEngine?.embedSingleSticker?.(item.id).catch(() => {})
    return { ok: true, item }
  })

  add('GET', '/stickers/preview', async (_req, url, res) => {
    const id = url.searchParams.get('id') || ''
    const row = id ? store.getSticker(id) : null
    if (!row || !row.file_path || !existsSync(row.file_path)) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
      res.end('not found')
      return null
    }
    const bytes = await readFile(row.file_path)
    res.writeHead(200, {
      'content-type': row.media_type || 'image/png',
      'cache-control': 'private, max-age=3600',
    })
    res.end(bytes)
    return null
  })

  add('POST', '/stickers/delete', async req => {
    const body = await readJsonBody(req)
    if (!body.id) throw new Error('缺少表情包 id')
    return { ok: true, deleted: store.deleteSticker(body.id) }
  })

  // 独立抽象梗图库（Meme Vault）管理路由
  add('GET', '/memes/preview', async (_req, url, res) => {
    const id = url.searchParams.get('id') || ''
    const row = id ? store.getMeme(id) : null
    if (!row || !row.file_path || !existsSync(row.file_path)) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
      res.end('not found')
      return null
    }
    const bytes = await readFile(row.file_path)
    res.writeHead(200, {
      'content-type': row.media_type || 'image/png',
      'cache-control': 'private, max-age=3600',
    })
    res.end(bytes)
    return null
  })

  add('GET', '/memes/list', async (_req, u) => {
    const vibe = u.searchParams.get('vibe') || ''
    const query = u.searchParams.get('query') || ''
    const limit = Math.min(200, Math.max(1, Number(u.searchParams.get('limit') || 60)))
    const offset = Math.max(0, Number(u.searchParams.get('offset') || 0))
    const items = store.listMemes({ vibe, query, limit, offset }).map(m => ({
      id: m.id,
      name: m.name,
      vibe: m.vibe,
      tags: m.tags,
      caption: m.caption,
      visible_text: m.visible_text,
      use_when: m.use_when,
      source_type: m.source_type,
      use_count: m.use_count,
      has_embedding: m.embedding_blob ? 1 : 0,
      created_at: m.created_at,
    }))
    return { ok: true, items, stats: store.getMemeStats() }
  })

  add('POST', '/memes/upload', async req => {
    const body = await readJsonBody(req, 7 * 1024 * 1024)
    const dataUrl = String(body.data_url || '')
    const m = dataUrl.match(/^data:(image\/(?:png|jpeg|jpg|gif|webp));base64,(.+)$/i)
    if (!m) throw new Error('请上传有效的 PNG/JPG/GIF/WEBP 梗图')
    const mediaType = m[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : m[1].toLowerCase()
    const bytes = Buffer.from(m[2], 'base64')
    if (!bytes.length) throw new Error('图片内容为空')
    if (bytes.length > 5 * 1024 * 1024) throw new Error('图片超过 5MB 上限')
    if (memeEngine) {
      return await memeEngine.collectMemeFromBytes({
        bytes,
        mediaType,
        name: body.name || '',
        vibe: body.vibe || '',
        tags: body.tags || '',
        caption: body.caption || '',
        visible_text: body.visible_text || '',
        use_when: body.use_when || '',
        hint: body.hint || '',
        source_type: 'upload',
      })
    }
    const item = store.addMeme({ name: body.name || '上传梗图', vibe: body.vibe || '抽象', tags: body.tags || '', bytes, media_type: mediaType, source_type: 'upload' })
    return { ok: true, item }
  })

  add('POST', '/memes/delete', async req => {
    const body = await readJsonBody(req)
    if (!body.id) throw new Error('缺少梗图 id')
    return { ok: true, deleted: store.deleteMeme(body.id) }
  })

  add('POST', '/memes/rebuild-vectors', async req => {
    if (!memeEngine) throw new Error('梗图引擎尚未就绪')
    const body = await readJsonBody(req)
    return await memeEngine.rebuildMissingEmbeddings({ force: body.force === true })
  })

  // 梗Wiki 热梗状态、刷新与搜索
  add('GET', '/gengwiki/status', async () => {
    if (!gengWiki) return { ok: false, reason: '梗Wiki未就绪' }
    return { ok: true, status: gengWiki.getStatus(), trending: (await gengWiki.getTrending(8)) }
  })

  add('POST', '/gengwiki/refresh', async () => {
    if (!gengWiki) throw new Error('梗Wiki未就绪')
    const res = await gengWiki.syncIncremental({ force: true })
    return { ...res, status: gengWiki.getStatus() }
  })

  // Meme 工坊模板列表、预览生成与保存进梗图库
  add('GET', '/memes/forge/templates', async () => {
    return { ok: true, templates: memeForge ? memeForge.listTemplates() : [] }
  })

  add('POST', '/memes/forge/generate', async req => {
    if (!memeForge) throw new Error('Meme 工坊尚未就绪')
    const body = await readJsonBody(req)
    const gen = await memeForge.generate({
      template: body.template || 'hold_sign',
      text: body.text || '就这？',
      author: body.author || '',
      stamp: body.stamp || '典',
      highlight: body.highlight || '',
      avatarQq: body.avatar_qq || '',
    })
    const bytes = await readFile(gen.file_path)
    return {
      ok: true,
      template: gen.template,
      file_path: gen.file_path,
      data_url: `data:image/png;base64,${bytes.toString('base64')}`,
    }
  })

  add('POST', '/groups/llm', async req => {
    const body = await readJsonBody(req)
    if (!body.group_id) throw new Error('缺少 group_id')
    const group = store.setGroupLlmBlocked(body.group_id, body.blocked === true, 'admin-ui')
    return { ok: true, group }
  })

  // --- QQ 社交扩展接口（签名 / 在线状态 / QQ 空间动态 / QQ 表情收藏） ---
  add('POST', '/qq/signature', async req => {
    if (!onebot.connected) throw new Error('OneBot 尚未连接')
    const body = await readJsonBody(req)
    const result = await onebot.setSelfLongNick(body.text || '')
    return { ok: true, result }
  })

  add('POST', '/qq/status', async req => {
    if (!onebot.connected) throw new Error('OneBot 尚未连接')
    const body = await readJsonBody(req)
    if (body.mode === 'std') {
      const result = await onebot.setOnlineStatus({ status: body.status ?? 10, ext_status: body.ext_status ?? 0, battery_status: body.battery_status ?? 100 })
      return { ok: true, result }
    }
    const result = await onebot.setDiyOnlineStatus({ face_id: body.face_id ?? 14, wording: body.wording || '', face_type: body.face_type ?? 1 })
    return { ok: true, result }
  })

  add('GET', '/qq/qzone/feeds', async (_req, url) => {
    if (!onebot.connected) throw new Error('OneBot 尚未连接')
    const targetUin = url.searchParams.get('target_uin') || ''
    const count = Math.max(1, Math.min(20, Number(url.searchParams.get('count') || 8)))
    const res = await onebot.getQzoneFeeds({ target_uin: targetUin, count })
    return {
      ok: true,
      source: res.source,
      feeds: (res.feeds || []).map(f => ({
        tid: String(f.tid || f.cellid || f.id || ''),
        uin: String(f.uin || f.userinfo?.uin || targetUin || ''),
        nickname: String(f.name || f.userinfo?.nickname || ''),
        content: String(f.content || f.summary?.summary || f.text || '').slice(0, 300),
        created_time: Number(f.created_time || f.abstime || f.time || 0),
        like_count: Number(f.like?.num ?? f.likenum ?? 0),
        comment_count: Number(f.comment?.num ?? f.cmtnum ?? 0),
      })),
    }
  })

  add('POST', '/qq/qzone/post', async req => {
    if (!onebot.connected) throw new Error('OneBot 尚未连接')
    const body = await readJsonBody(req)
    const right = body.ugc_right ?? store.getSettings().qq_social?.qzone_default_right ?? 4
    const safeImages = (Array.isArray(body.images) ? body.images : []).map(img => {
      const s = String(img || '').trim()
      if (!s || /^(?:https?:|base64:)/i.test(s)) return s
      return assertSafeLocalPath(s, allowedMediaRoots(), { mustExist: true, denySensitive: true })
    }).filter(Boolean)
    const result = await onebot.sendQzoneMsg({ content: body.content || '', images: safeImages, ugc_right: right })
    return { ok: true, result }
  })

  add('POST', '/qq/qzone/like', async req => {
    if (!onebot.connected) throw new Error('OneBot 尚未连接')
    const body = await readJsonBody(req)
    if (!body.tid) throw new Error('缺少说说 tid')
    const result = await onebot.likeQzone({ tid: body.tid, target_uin: body.target_uin || '', abstime: body.abstime || 0 })
    return { ok: true, result }
  })

  add('POST', '/qq/qzone/comment', async req => {
    if (!onebot.connected) throw new Error('OneBot 尚未连接')
    const body = await readJsonBody(req)
    if (!body.tid || !body.content) throw new Error('缺少 tid 或评论内容')
    const result = await onebot.commentQzone({ tid: body.tid, target_uin: body.target_uin || '', content: body.content })
    return { ok: true, result }
  })

  add('GET', '/qq/custom-faces', async (_req, url) => {
    if (!onebot.connected) throw new Error('OneBot 尚未连接')
    const count = Math.max(1, Math.min(100, Number(url.searchParams.get('count') || 48)))
    const items = await onebot.fetchCustomFaceDetail(count)
    return { ok: true, count: items.length, items }
  })

  add('POST', '/qq/custom-faces/add', async req => {
    if (!onebot.connected) throw new Error('OneBot 尚未连接')
    const body = await readJsonBody(req)
    let file = String(body.file || '').trim()
    if (!file && body.sticker_id) {
      const row = store.getSticker(body.sticker_id)
      if (!row?.file_path) throw new Error('找不到该表情包素材')
      file = row.file_path
    } else if (file && !/^(?:https?:|base64:)/i.test(file)) {
      file = assertSafeLocalPath(file, allowedMediaRoots(), { mustExist: true, denySensitive: true })
    }
    const result = await onebot.addCustomFace(file)
    return { ok: true, result }
  })

  add('POST', '/qq/custom-faces/sync', async req => {
    if (!onebot.connected) throw new Error('OneBot 尚未连接')
    const body = await readJsonBody(req).catch(() => ({}))
    const count = Math.max(1, Math.min(60, Number(body.count || 30)))
    const list = await onebot.fetchCustomFaceDetail(count)
    let imported = 0
    let skipped = 0
    for (const face of list) {
      if (!face?.url) { skipped++; continue }
      try {
        const resolved = await onebot.resolveImage({ url: face.url, file: face.emoji_id || '' })
        if (!resolved?.bytes) { skipped++; continue }
        const extMap = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }
        const ext = extMap[resolved.mediaType] || 'png'
        const rawHash = String(face.md5 || face.emoji_id || '')
        const safeHash = sanitizeFileName(rawHash, `idx_${imported}`).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64)
        const filePath = join(store.stickerDir(), `qqface-${safeHash || imported}.${ext}`)
        if (!existsSync(filePath)) await writeFile(filePath, resolved.bytes)
        const res = store.upsertPackSticker({
          pack_id: 'qq-custom-faces',
          pack_name: 'QQ 收藏表情',
          category: 'custom',
          name: (face.desc || `QQ收藏_${safeHash.slice(0, 6) || imported + 1}`).slice(0, 40),
          emotion: '通用',
          tags: `QQ收藏 ${face.desc || ''}`.trim(),
          use_when: '从 QQ 账号同步的个人收藏表情',
          content_hash: rawHash,
          file_path: filePath,
          media_type: resolved.mediaType || 'image/png',
        })
        if (res.inserted) imported++
        else skipped++
      } catch {
        skipped++
      }
    }
    if (imported > 0 && stickerEngine) {
      stickerEngine.buildMissingEmbeddings({ batchSize: 24, maxBatches: 10 }).catch(() => {})
    }
    return { ok: true, total: list.length, imported, skipped, packs: store.listStickerPacks() }
  })

  add('POST', '/tieba/login/start', async () => {
    if (!tieba) throw new Error('贴吧服务未就绪')
    return await tieba.startQrLogin()
  })

  add('POST', '/tieba/login/poll', async req => {
    if (!tieba) throw new Error('贴吧服务未就绪')
    const body = await readJsonBody(req).catch(() => ({}))
    return tieba.pollQrLogin(body.login_id || '')
  })

  add('POST', '/tieba/login/cancel', async () => {
    if (!tieba) throw new Error('贴吧服务未就绪')
    return tieba.cancelQrLogin()
  })

  add('POST', '/tieba/cookie', async req => {
    const body = await readJsonBody(req)
    const saved = store.setTiebaCookie(body.cookie || '')
    const auth = tieba ? await tieba.verifyLogin({ force: true }) : saved
    return { ok: true, saved, auth }
  })

  add('POST', '/tieba/verify', async () => {
    if (!tieba) throw new Error('贴吧服务未就绪')
    const auth = await tieba.verifyLogin({ force: true })
    return { ok: true, auth }
  })

  add('POST', '/tieba/sign', async () => {
    if (!tieba) throw new Error('贴吧服务未就绪')
    const result = await tieba.signBars()
    return { ok: true, result }
  })

  add('POST', '/tieba/inbox', async () => {
    if (!tieba) throw new Error('贴吧服务未就绪')
    const result = await tieba.checkInbox()
    return { ok: true, result }
  })

  add('POST', '/tieba/clear-backoff', async () => {
    if (!tieba) throw new Error('贴吧服务未就绪')
    tieba.backoffUntil = 0
    tieba.backoffReason = ''
    return { ok: true, status: tieba.statusSnapshot() }
  })

  add('POST', '/tieba/reply', async req => {
    if (!tieba) throw new Error('贴吧服务未就绪')
    const body = await readJsonBody(req)
    let imagePath = ''
    if (body.sticker_id) {
      const row = store.getSticker(body.sticker_id)
      if (row?.file_path) imagePath = row.file_path
    } else if (body.sticker_query && stickerEngine) {
      const found = await stickerEngine.searchStickers({ query: String(body.sticker_query), limit: 3 }).catch(() => ({ items: [] }))
      if (found.items?.[0]) {
        const row = store.getSticker(found.items[0].id)
        if (row?.file_path) imagePath = row.file_path
      }
    }
    const result = await tieba.replyThread({
      bar: body.bar,
      thread_id: body.thread_id,
      post_id: body.post_id || '',
      floor_num: Number(body.floor_num || 0),
      body: body.body,
      image_path: imagePath,
      mode: body.mode === 'go' ? 'go' : 'dry',
      autonomous: false,
    })
    return { ok: true, result }
  })

  add('POST', '/tieba/post', async req => {
    if (!tieba) throw new Error('贴吧服务未就绪')
    const body = await readJsonBody(req)
    const result = await tieba.createTopic({
      bar: body.bar,
      title: body.title,
      body: body.body,
      mode: body.mode === 'go' ? 'go' : 'dry',
    })
    return { ok: true, result }
  })

  // ===================== B站（Bilibili）管理接口 =====================
  add('GET', '/bilibili/status', async () => {
    if (!bilibili) return { ok: false, reason: 'B站服务未就绪' }
    return {
      ok: true,
      status: bilibili.statusSnapshot(),
      watched: store.listBilibiliWatched(20),
      outbox: store.listBilibiliOutbox(20),
      inbox: store.listBilibiliInbox(15),
    }
  })

  add('POST', '/bilibili/login/start', async () => {
    if (!bilibili) throw new Error('B站服务未就绪')
    return await bilibili.startQrLogin()
  })

  add('POST', '/bilibili/login/poll', async req => {
    if (!bilibili) throw new Error('B站服务未就绪')
    const body = await readJsonBody(req).catch(() => ({}))
    return await bilibili.pollQrLogin(body.login_id || '')
  })

  add('POST', '/bilibili/login/cancel', async () => {
    if (!bilibili) throw new Error('B站服务未就绪')
    return bilibili.cancelQrLogin()
  })

  add('POST', '/bilibili/cookie', async req => {
    if (!bilibili) throw new Error('B站服务未就绪')
    const body = await readJsonBody(req)
    const result = await bilibili.saveCookie(body.cookie || '')
    return { ok: true, result, status: bilibili.statusSnapshot() }
  })

  add('POST', '/bilibili/verify', async () => {
    if (!bilibili) throw new Error('B站服务未就绪')
    const result = await bilibili.verifyLogin({ force: true })
    return { ok: true, result, status: bilibili.statusSnapshot() }
  })

  add('POST', '/bilibili/logout', async () => {
    if (!bilibili) throw new Error('B站服务未就绪')
    bilibili.logout()
    return { ok: true, status: bilibili.statusSnapshot() }
  })

  add('POST', '/bilibili/clear-backoff', async () => {
    if (!bilibili) throw new Error('B站服务未就绪')
    bilibili.clearBackoff()
    return { ok: true, status: bilibili.statusSnapshot() }
  })

  add('POST', '/proactive/heartbeat', async () => {
    if (!proactive) throw new Error('主动引擎未就绪')
    const result = await proactive.runUnifiedHeartbeat({ manual: true })
    return { ok: true, result }
  })

  // ========== 酒馆（SillyTavern）式模块化人格管理 ==========
  add('GET', '/tavern/state', async () => {
    const s = store.getSettings()
    const tavern = ensureTavernPersona(s.tavern_persona, {
      fallbackPersona: s.persona || '',
      roleName: s.role_name || '大肥鱼',
    })
    const lifeState = life?.tickLifeState?.() || null
    const summaries = {}
    for (const sc of ['private', 'group', 'tieba', 'bilibili']) {
      const c = compileTavernPrompt({ ...s, tavern_persona: tavern }, { scene: sc, lifeState })
      summaries[sc] = { chars: c.totalChars, blocks: c.activeBlockCount }
    }
    return { ok: true, tavern, summaries, role_name: s.role_name || '大肥鱼' }
  })

  add('POST', '/tavern/save', async req => {
    const body = await readJsonBody(req)
    const s = store.getSettings()
    const nextTavern = ensureTavernPersona(body.tavern, {
      fallbackPersona: s.persona || '',
      roleName: s.role_name || '大肥鱼',
    })
    if (body.save_backup !== false) {
      store.savePersonaBackup('保存酒馆人格预设前自动备份')
    }
    const activePreset = nextTavern.presets.find(p => p.id === nextTavern.active_preset_id) || nextTavern.presets[0]
    const syncedPersona = (activePreset?.blocks || [])
      .filter(b => b.enabled && b.position === 'system' && (b.scenes.includes('all') || b.scenes.includes('private')))
      .map(b => b.content)
      .join('\n\n')
      .trim()
    store.updateSettings({
      tavern_persona: nextTavern,
      ...(syncedPersona ? { persona: syncedPersona } : {}),
    })
    return { ok: true, tavern: nextTavern }
  })

  add('POST', '/tavern/preview', async req => {
    const body = await readJsonBody(req)
    const s = store.getSettings()
    const compiled = compileTavernPrompt(s, {
      scene: String(body.scene || 'private'),
      query: String(body.query || ''),
      userLabel: String(body.user_label || '主人'),
      lifeState: life?.tickLifeState?.() || null,
      tavernOverride: body.tavern || null,
    })
    return { ok: true, compiled }
  })

  add('GET', '/tavern/export-card', async () => {
    const s = store.getSettings()
    return { ok: true, card: exportSillyTavernCardV2(s) }
  })

  add('POST', '/tavern/import-card', async req => {
    const body = await readJsonBody(req)
    const rawCard = body.card ?? body.json ?? body
    const imported = importSillyTavernCardV2(rawCard)
    const s = store.getSettings()
    const cur = ensureTavernPersona(s.tavern_persona, {
      fallbackPersona: s.persona || '',
      roleName: s.role_name || '大肥鱼',
    })
    const nextPresets = [...cur.presets, imported.preset]
    const existingLoreTitles = new Set(cur.lorebook.map(e => e.title))
    const mergedLore = [
      ...cur.lorebook,
      ...imported.lorebook.filter(e => !existingLoreTitles.has(e.title)),
    ]
    const nextTavern = {
      ...cur,
      active_preset_id: body.activate !== false ? imported.preset.id : cur.active_preset_id,
      presets: nextPresets,
      lorebook: mergedLore,
    }
    store.savePersonaBackup(`导入角色卡「${imported.preset.name}」前自动备份`)
    store.updateSettings({ tavern_persona: nextTavern })
    return { ok: true, tavern: nextTavern, imported_preset: imported.preset, imported_lore_count: imported.lorebook.length }
  })

  add('GET', '/bilibili/digests', async (_req, u) => {
    const dir = store?.workspaceDir ? join(store.workspaceDir, 'bili-digest') : ''
    if (!dir || !existsSync(dir)) {
      return { ok: true, dir, dates: [], active_date: '', content: '', entries: [] }
    }
    const dates = (await readdir(dir))
      .filter(f => /^\d{4}-\d{2}-\d{2}\.md$/.test(f))
      .map(f => f.slice(0, 10))
      .sort()
      .reverse()
    const reqDate = String(u.searchParams.get('date') || '').trim()
    const activeDate = (/^\d{4}-\d{2}-\d{2}$/.test(reqDate) && dates.includes(reqDate)) ? reqDate : (dates[0] || '')
    let content = ''
    const entries = []
    if (activeDate) {
      try {
        content = await readFile(join(dir, `${activeDate}.md`), 'utf8')
        const blocks = content.split(/\n(?=###\s+\[)/).map(b => b.trim()).filter(Boolean)
        for (const blk of blocks) {
          const lines = blk.split('\n').map(l => l.trim()).filter(Boolean)
          const hm = lines[0]?.match(/^###\s+\[(.+?)\]\((https?:\/\/[^\s)]+)\)/)
          if (!hm) continue
          const entry = { title: hm[1], url: hm[2], meta: '', review: '', why_watch: '', comment: '' }
          for (const ln of lines.slice(1)) {
            if (ln.startsWith('- **UP主**：')) entry.meta = ln.replace(/^-\s*/, '').replace(/\*\*/g, '')
            else if (ln.startsWith('- **大肥鱼锐评**：')) entry.review = ln.replace(/^- \*\*大肥鱼锐评\*\*：/, '')
            else if (ln.startsWith('- **值不值得看**：')) entry.why_watch = ln.replace(/^- \*\*值不值得看\*\*：/, '')
            else if (ln.startsWith('- **我的评论')) entry.comment = ln.replace(/^- \*\*我的评论[^*]*\*\*：/, '')
          }
          entries.push(entry)
        }
      } catch {}
    }
    return { ok: true, dir, dates, active_date: activeDate, content, entries }
  })

  add('POST', '/bilibili/scroll', async req => {
    if (!proactive) throw new Error('主动引擎未就绪')
    const body = await readJsonBody(req).catch(() => ({}))
    const result = await proactive.runIdleBilibiliScroll({
      manual: true,
      mode: body.mode || '',
      keyword: body.keyword || '',
      testComment: body.test_comment === true,
      commentMode: body.comment_mode === 'go' ? 'go' : 'dry',
    })
    return { ok: true, result }
  })

  add('POST', '/bilibili/inbox', async () => {
    if (!bilibili) throw new Error('B站服务未就绪')
    const result = await bilibili.checkInbox()
    return { ok: true, result }
  })

  add('POST', '/bilibili/dm/inbox', async () => {
    if (!bilibili) throw new Error('B站服务未就绪')
    const result = await bilibili.checkDmInbox()
    return { ok: true, result }
  })

  add('POST', '/bilibili/dm/send', async req => {
    if (!bilibili) throw new Error('B站服务未就绪')
    const body = await readJsonBody(req)
    const result = await bilibili.sendDm({
      recipientUid: body.recipient_uid || '',
      body: body.body || '',
      mode: body.mode === 'go' ? 'go' : 'dry',
    })
    return { ok: true, result }
  })

  add('POST', '/profile', async req => {
    const body = await readJsonBody(req)
    const qq = body.target_qq || store.getSettings().onebot?.owner_qq || ''
    if (!qq) throw new Error('缺少 target_qq')
    const profile = store.upsertPersonProfile(qq, body)
    return { ok: true, profile }
  })

  add('POST', '/core-memory', async req => {
    const body = await readJsonBody(req)
    const ownerQq = store.getSettings().onebot?.owner_qq || ''
    const targetQq = body.target_qq ?? ownerQq
    if (body.operation === 'delete' && body.id) {
      let targetContent = ''
      try {
        const existing = store.listCoreMemory(targetQq).find(c => String(c.id) === String(body.id))
        if (existing) targetContent = `${existing.label}：${existing.content}`
      } catch {}
      const deleted = store.deleteCoreMemory(body.id)
      if (targetContent && memoryAdapter?.engine) {
        try {
          const pinned = memoryAdapter.engine.listMemories({ personaId: 'default', layer: 'pinned', limit: 500 }).items || []
          for (const p of pinned) {
            if (p.content === targetContent) memoryAdapter.engine.deleteMemory(p.id, { hardDelete: true })
          }
        } catch {}
      }
      return { ok: true, deleted }
    }
    const item = store.upsertCoreMemory({
      target_qq: targetQq,
      label: body.label,
      content: body.content,
    })
    if (memoryAdapter?.syncCoreMemory && item?.label && item?.content) {
      try {
        await memoryAdapter.syncCoreMemory({
          label: item.label,
          content: item.content,
          personaId: 'default',
          channel: 'qq',
          userId: targetQq || null,
        })
      } catch {}
    }
    return { ok: true, item }
  })

  add('POST', '/memories/sync-v5', async () => {
    if (!memoryAdapter?.engine) throw new Error('五阶段记忆引擎未初始化')
    const ownerQq = store.getSettings().onebot?.owner_qq || ''
    const defaultSession = ownerQq ? store.privateSessionId(ownerQq) : 'global'
    const defaultUser = ownerQq ? `qq:${ownerQq}` : null
    // 1. 同步核心记忆到 pinned 层
    const legacyCore = store.listCoreMemory(ownerQq).map(c => ({
      personaId: 'default',
      sessionId: 'global',
      userId: defaultUser,
      content: `${c.label}：${c.content}`,
      memoryType: 'core_rule',
    }))
    const coreRes = legacyCore.length ? memoryAdapter.migrateLegacyMemories(legacyCore, 'default') : { imported: 0, skippedDuplicates: 0 }

    // 2. 幂等同步全部旧库活跃记忆（含个人记忆与贴吧记忆）到 dynamic 层并补齐向量（基于 summary_hash 全库判重）
    const legacyMems = store.listMemories({ target_qq: ownerQq, kind: 'all', includeForgotten: false, limit: 2000, offset: 0 })
      .filter(m => String(m.content || '').trim())
    const typeMap = { fact: 'fact', experience: 'episode', preference: 'preference', milestone: 'fact', tieba: 'episode' }
    let importedDynamic = 0
    let skippedDynamic = 0
    for (const m of legacyMems) {
      const content = String(m.content || '').trim()
      if (memoryAdapter.engine.findDuplicateByHash?.('default', content)) {
        skippedDynamic++
        continue
      }
      const isTieba = m.kind === 'tieba'
      await memoryAdapter.engine.upsertMemory({
        layer: 'dynamic',
        memoryType: typeMap[m.kind] || 'fact',
        personaId: 'default',
        channel: isTieba ? 'tieba' : 'qq',
        sessionId: isTieba ? 'tieba:public' : defaultSession,
        userId: isTieba ? null : defaultUser,
        content,
        importance: m.imprint || m.kind === 'milestone' ? 0.9 : (isTieba ? 0.72 : 0.65),
        isLocked: Boolean(m.imprint || m.kind === 'milestone'),
        now: Number(m.created_at) || undefined,
      })
      importedDynamic++
    }
    return {
      ok: true,
      result: {
        coreImported: coreRes.imported,
        coreSkipped: coreRes.skippedDuplicates,
        dynamicImported: importedDynamic,
        dynamicSkipped: skippedDynamic,
        health: memoryAdapter.engine.getHealthStatus(),
      },
    }
  })

  add('GET', '/memories/list', async (_req, url) => {
    const ownerQq = store.getSettings().onebot?.owner_qq || ''
    const kind = url.searchParams.get('kind') || 'all'
    const q = (url.searchParams.get('q') || '').trim()
    const includeForgotten = url.searchParams.get('include_forgotten') !== '0'
    const page = Math.max(1, Number(url.searchParams.get('page') || 1))
    const pageSize = Math.max(5, Math.min(50, Number(url.searchParams.get('page_size') || 12)))
    const total = store.countMemories({ target_qq: ownerQq, kind, query: q, includeForgotten })
    const totalPages = Math.max(1, Math.ceil(total / pageSize))
    const safePage = Math.min(page, totalPages)
    const items = store.listMemories({
      target_qq: ownerQq,
      kind,
      query: q,
      includeForgotten,
      limit: pageSize,
      offset: (safePage - 1) * pageSize,
    })
    return {
      ok: true,
      items,
      total,
      page: safePage,
      page_size: pageSize,
      total_pages: totalPages,
      counts: store.countMemoriesByKind({ target_qq: ownerQq, includeForgotten }),
    }
  })

  add('POST', '/memories/status', async req => {
    const body = await readJsonBody(req)
    if (!body.id || !body.status) throw new Error('需要 id 和 status')
    const item = store.setMemoryStatus(body.id, body.status)
    return { ok: true, item }
  })

  add('POST', '/memories/kind', async req => {
    const body = await readJsonBody(req)
    if (!body.id || !body.kind) throw new Error('需要 id 和 kind')
    const item = store.setMemoryKind(body.id, body.kind)
    return { ok: true, item }
  })

  add('POST', '/memories/consolidate', async () => {
    const qq = store.getSettings().onebot?.owner_qq || ''
    let v5Result = null
    let legacyResult = null
    if (memoryAdapter?.engine?.summarizeNow) {
      v5Result = await memoryAdapter.engine.summarizeNow({ personaId: 'default', force: true }).catch(err => ({ error: err?.message || String(err) }))
    }
    if (memoryEngine?.consolidateTimeline) {
      legacyResult = await memoryEngine.consolidateTimeline(qq, { force: true }).catch(err => ({ error: err?.message || String(err) }))
    }
    if (!v5Result && !legacyResult) throw new Error('记忆总结引擎未就绪')
    return { ok: true, result: v5Result || legacyResult, v5: v5Result, legacy: legacyResult }
  })

  add('POST', '/learning', async req => {
    const body = await readJsonBody(req)
    if (body.operation === 'delete' && body.id) return { ok: true, deleted: store.deleteLearningCard(body.id) }
    if (body.operation === 'negative' && body.id) return { ok: true, item: store.recordLearningNegativeFeedback(body.id) }
    if (body.operation === 'status' && body.id && body.status) return { ok: true, item: store.updateLearningCardStatus(body.id, body.status) }
    const item = store.addLearningCard({ ...body, source_type: body.source_type || 'manual', forceActive: true })
    return { ok: true, item }
  })

  add('POST', '/idle/tieba', async req => {
    const body = await readJsonBody(req).catch(() => ({}))
    const result = await proactive.runIdleTiebaBrowse({
      manual: true,
      bar: body.bar || '',
      share: body.share === true,
      testReply: body.test_reply === true,
      replyMode: body.reply_mode === 'go' ? 'go' : 'dry',
    })
    return { ok: true, result }
  })

  add('POST', '/idle/tieba-interact', async req => {
    const body = await readJsonBody(req).catch(() => ({}))
    const result = await proactive.runTiebaInteract({
      manual: true,
      bar: body.bar || '',
      mode: body.mode === 'go' ? 'go' : 'dry',
      action: body.action || 'reply',
    })
    return { ok: true, result }
  })

  add('POST', '/diaries', async req => {
    const body = await readJsonBody(req)
    if (!body.content) throw new Error('内容不能为空')
    const item = store.addDiary({ kind: body.kind || 'diary', title: body.title || '', content: body.content })
    return { ok: true, item }
  })

  add('POST', '/memories', async req => {
    const body = await readJsonBody(req)
    if (!body.content) throw new Error('记忆内容不能为空')
    const item = store.addMemory({
      target_qq: store.getSettings().onebot?.owner_qq || '',
      kind: body.kind || 'fact',
      content: body.content,
      imprint: body.imprint === true,
    })
    return { ok: true, item }
  })

  add('POST', '/settings', async req => {
    const rawPatch = await readJsonBody(req)
    const prevSettings = store.getSettings()
    const patch = restoreMaskedSecrets(rawPatch, prevSettings)
    const prev = prevSettings.onebot || {}
    const prevWechat = prevSettings.wechat || {}
    const next = store.updateSettings(patch)
    if (patch?.learning && learningAdapter?.engine?.updateConfig) {
      learningAdapter.engine.updateConfig({
        enabled: next.learning?.enabled !== false,
        autoApproveHighConfidence: next.learning?.auto_adopt_enabled === true,
        antiBrainwashEnabled: next.learning?.anti_brainwash_enabled !== false,
        antiBrainwashMinOccurrences: Number(next.learning?.anti_brainwash_min_occurrences ?? 3),
        antiBrainwashMinDays: Number(next.learning?.anti_brainwash_min_days ?? 30),
      })
    }
    if (patch?.cloud_apis || patch?.memory || patch?.stickers) {
      const emb = resolveCloudServiceConfig('embedding', next)
      const sum = resolveCloudServiceConfig('summary', next)
      const embCfg = { baseUrl: emb.baseUrl, apiKey: emb.apiKey, model: emb.model }
      const sumCfg = { baseUrl: sum.baseUrl, apiKey: sum.apiKey, model: sum.model }
      try {
        memoryAdapter?.engine?.updateConfig?.({
          ...(patch?.memory?.enabled !== undefined ? { enabled: next.memory?.enabled !== false } : {}),
          embeddingProvider: embCfg,
          summaryProvider: sumCfg,
        })
      } catch {}
      try { learningAdapter?.engine?.updateConfig?.({ embeddingProvider: embCfg, summaryProvider: sumCfg }) } catch {}
    }
    const ownsQq = typeof canHandleScene === 'function' ? canHandleScene('qq_private') : true
    const ownsWechat = typeof canHandleScene === 'function' ? canHandleScene('wechat') : true
    if (patch?.transport && ownsQq && typeof syncStandbyTransport === 'function') {
      try { syncStandbyTransport(next) } catch {}
    }
    const cur = next.onebot || {}
    const connKeys = ['enabled', 'mode', 'url', 'reverse_host', 'reverse_port', 'access_token']
    const connChanged = connKeys.some(k => prev[k] !== cur[k])
    if (connChanged && ownsQq) onebot.restart()
    if (wechat && ownsWechat) {
      const curWechat = next.wechat || {}
      const wxKeys = ['enabled', 'poll_interval_ms', 'self_name', 'owner_name', 'allow_all_private', 'allow_all_groups', 'group_enabled', 'always_keep_vdisplay']
      if (wxKeys.some(k => prevWechat[k] !== curWechat[k])) {
        wechat.restart()
      }
    }
    return { ok: true, settings: maskSecretSettings(next), onebot: onebot.status(), wechat: wechat ? wechat.status() : null }
  })

  add('POST', '/schedule/refresh', async () => {
    const items = await life.ensureTodaySchedule({ force: true })
    return { ok: true, schedule: items }
  })

  add('POST', '/weather/refresh', async () => {
    const weather = await life.getWeather({ force: true })
    return { ok: true, weather }
  })

  add('POST', '/proactive/test', async req => {
    const body = await readJsonBody(req).catch(() => ({}))
    const res = await proactive.evaluateOnce({ manual: true, targetQq: body.target_qq || '' })
    return { ok: true, result: res }
  })

  add('POST', '/groups/warm-test', async req => {
    const body = await readJsonBody(req).catch(() => ({}))
    const res = await proactive.evaluateGroupWarmOnce({ manual: true, groupId: body.group_id || '' })
    return { ok: true, result: res }
  })

  add('POST', '/groups/goodnight-test', async req => {
    const body = await readJsonBody(req).catch(() => ({}))
    const res = await proactive.evaluateGroupGoodnightOnce({ manual: true, groupId: body.group_id || '' })
    return { ok: true, result: res }
  })

  add('POST', '/tts/test', async req => {
    if (!ttsEngine) throw new Error('TTS 引擎尚未就绪')
    const body = await readJsonBody(req).catch(() => ({}))
    const text = String(body.text || '主人晚上好呀，大肥鱼现在会说话啦！').trim()
    const instructions = String(body.instructions || '').trim() || null
    const sendToQq = body.send_to_qq === true
    const ownerQq = String(body.target_qq || store.getSettings().onebot?.owner_qq || '').trim()
    const stopSpeaking = (sendToQq && ownerQq && onebot?.connected && typeof onebot.startInputStatusHeartbeat === 'function')
      ? onebot.startInputStatusHeartbeat(ownerQq, 0, 3500)
      : () => {}
    let synth
    try {
      synth = await ttsEngine.synthesize(text, { instructions })
    } finally {
      stopSpeaking()
    }
    if (!synth.ok) throw new Error(synth.reason || 'TTS 合成失败')
    if (sendToQq) {
      if (!onebot?.connected) throw new Error('OneBot 尚未连接，无法发到 QQ')
      if (!ownerQq) throw new Error('未配置主人 QQ 号')
      const sent = await onebot.sendPrivateRecord(ownerQq, synth.bytes)
      return {
        ok: true,
        sent: true,
        target_qq: ownerQq,
        message_id: sent.message_id,
        provider: synth.provider || 'local',
        instructions: synth.instructions || '',
        duration_sec: synth.durationSec,
        elapsed_ms: synth.elapsedMs,
        clean_text: synth.cleanText,
      }
    }
    return {
      ok: true,
      sent: false,
      provider: synth.provider || 'local',
      instructions: synth.instructions || '',
      duration_sec: synth.durationSec,
      elapsed_ms: synth.elapsedMs,
      clean_text: synth.cleanText,
      audio_data_url: `data:audio/wav;base64,${synth.bytes.toString('base64')}`,
    }
  })

  add('POST', '/dates', async req => {
    const body = await readJsonBody(req)
    if (body.operation === 'delete') {
      if (!body.id) throw new Error('缺少纪念日 id')
      store.deleteImportantDate(body.id)
      return { ok: true, deleted: true, id: body.id }
    }
    if (!body.title || !body.month || !body.day) throw new Error('请填写标题、月份与日期')
    const item = store.addImportantDate(body)
    return { ok: true, item }
  })

  add('GET', '/compaction/status', async () => {
    if (!bridge) throw new Error('压缩状态服务未就绪')
    return { ok: true, ...(await bridge.getCompactionStatus()) }
  })

  add('POST', '/compaction/settings', async req => {
    const body = await readJsonBody(req).catch(() => ({}))
    const cur = store.getSettings().chat?.compaction || {}
    const next = sanitizeCompactionSettings({ ...cur, ...body }, sanitizeCompactionSettings(cur))
    store.updateSettings({ chat: { compaction: next } })
    return { ok: true, compaction: next }
  })

  add('POST', '/compaction/compact', async req => {
    if (!bridge) throw new Error('压缩服务未就绪')
    const body = await readJsonBody(req).catch(() => ({}))
    const result = await bridge.compactDafeiyuSession(body.session_id || '')
    return { ok: true, result }
  })

  add('POST', '/phone/probe', async () => {
    if (!phoneController) throw new Error('手机操控模块未就绪')
    return await phoneController.probe()
  })

  add('GET', '/wechat/status', async () => {
    if (!wechat) throw new Error('微信虚拟屏通道未就绪')
    return { ok: true, wechat: wechat.status() }
  })

  add('POST', '/wechat/poll-now', async req => {
    if (!wechat) throw new Error('微信虚拟屏通道未就绪')
    const body = await readJsonBody(req).catch(() => ({}))
    const res = await wechat.pollOnce({ emitOnSeed: body.emit_on_seed === true })
    return { ok: true, result: res, wechat: wechat.status() }
  })

  add('POST', '/wechat/test-send', async req => {
    if (!wechat) throw new Error('微信虚拟屏通道未就绪')
    const body = await readJsonBody(req).catch(() => ({}))
    const chatName = String(body.chat_name || '文件传输助手').trim()
    const text = String(body.text || '喵~这是来自大肥鱼虚拟屏微信通道的测试消息！').trim()
    if (!chatName || !text) throw new Error('请填写目标会话名称与发送文本')
    const res = await wechat.sendChatText(chatName, text)
    return { ok: true, result: res, wechat: wechat.status() }
  })

  add('POST', '/wechat/test-image', async req => {
    if (!wechat) throw new Error('微信虚拟屏通道未就绪')
    const body = await readJsonBody(req).catch(() => ({}))
    const chatName = String(body.chat_name || '文件传输助手').trim()
    let filePath = String(body.file_path || '').trim()
    if (filePath) {
      filePath = assertSafeLocalPath(filePath, allowedMediaRoots(), { mustExist: true, denySensitive: true })
    } else {
      const stickers = store.listStickers({ limit: 8 }).filter(s => s?.file_path)
      const memes = store.listMemes ? store.listMemes({ limit: 8 }).filter(m => m?.file_path) : []
      const pool = stickers.length ? stickers : memes
      if (!pool.length) throw new Error('本地表情包/梗图库为空，请先上传一张表情包')
      filePath = pool[Math.floor(Math.random() * pool.length)].file_path
    }
    const res = await wechat.sendChatImage(chatName, filePath)
    return { ok: true, result: res, wechat: wechat.status() }
  })

  add('POST', '/phone/action', async req => {
    if (!phoneController) throw new Error('手机操控模块未就绪')
    const body = await readJsonBody(req).catch(() => ({}))
    return await phoneController.executeAction(body || {})
  })

  add('GET', '/phone/subagent/status', async (_req, url) => {
    if (!phoneSubAgent) throw new Error('后台手机子 Agent 未就绪')
    const taskId = url.searchParams.get('task_id') || ''
    return phoneSubAgent.getTaskStatus(taskId)
  })

  add('POST', '/phone/subagent/start', async req => {
    if (!phoneSubAgent) throw new Error('后台手机子 Agent 未就绪')
    const body = await readJsonBody(req).catch(() => ({}))
    const ownerQq = store.getSettings().onebot?.owner_qq || ''
    return phoneSubAgent.startTask({
      goal: body.goal,
      app: body.app || '',
      maxSteps: body.max_steps,
      requesterQq: body.requester_qq ?? ownerQq,
      sendFinalScreenshot: body.send_final_screenshot === true,
    })
  })

  add('POST', '/phone/subagent/cancel', async req => {
    if (!phoneSubAgent) throw new Error('后台手机子 Agent 未就绪')
    const body = await readJsonBody(req).catch(() => ({}))
    return await phoneSubAgent.cancelTask(body.task_id || '')
  })

  add('GET', '/phone/subagent/frame', async () => {
    if (!phoneSubAgent && !vdisplayManager) throw new Error('后台手机虚拟屏未就绪')
    const subFrame = phoneSubAgent?.getLatestFrame?.() || null
    const vdFrame = vdisplayManager?.getLatestFrame?.() || null
    if (vdFrame?.imageBase64 && (!subFrame?.at || (vdFrame.at || 0) > subFrame.at)) {
      return {
        ok: true,
        frame: {
          taskId: vdFrame.source || 'direct',
          step: 0,
          at: vdFrame.at || 0,
          width: vdFrame.width || 720,
          height: vdFrame.height || 1600,
          elementsCount: Array.isArray(vdFrame.elements) ? vdFrame.elements.length : 0,
          dataUrl: `data:image/jpeg;base64,${vdFrame.imageBase64}`,
        },
      }
    }
    return { ok: true, frame: subFrame || null }
  })

  // --- 人设实验室（本地完整 Prompt 透视、免污染沙盒试聊、A/B 对照评测与人设快照回滚） ---
  add('GET', '/persona-lab/meta', async () => {
    const s = store.getSettings()
    return {
      ok: true,
      scenarios: DEFAULT_LAB_SCENARIOS,
      candidate_template: NATURAL_CANDIDATE_PERSONA,
      current_role_name: s.role_name || '小鲸鱼',
      current_persona: s.persona || '',
      backups: typeof store.listPersonaBackups === 'function' ? store.listPersonaBackups() : [],
    }
  })

  add('POST', '/persona-lab/preview', async req => {
    if (!bridge?.assembleFullPromptForLab) throw new Error('人设实验室预览服务未就绪')
    const body = await readJsonBody(req).catch(() => ({}))
    const data = await bridge.assembleFullPromptForLab({
      persona: body.persona !== undefined ? String(body.persona) : null,
      roleName: body.role_name !== undefined ? String(body.role_name) : null,
      scene: body.scene || 'private',
      query: body.query || '',
    })
    return { ok: true, ...data }
  })

  add('POST', '/persona-lab/chat', async req => {
    if (!bridge?.runPersonaLabTurn) throw new Error('人设实验室沙盒对话服务未就绪')
    const body = await readJsonBody(req).catch(() => ({}))
    return await bridge.runPersonaLabTurn({
      persona: body.persona !== undefined ? String(body.persona) : null,
      roleName: body.role_name !== undefined ? String(body.role_name) : null,
      scene: body.scene || 'private',
      messages: Array.isArray(body.messages) ? body.messages : [],
      maxTokens: body.max_tokens,
    })
  })

  add('POST', '/persona-lab/eval', async req => {
    if (!bridge?.runPersonaLabAB) throw new Error('人设实验室 A/B 评测服务未就绪')
    const body = await readJsonBody(req).catch(() => ({}))
    return await bridge.runPersonaLabAB({
      personaA: body.persona_a !== undefined ? String(body.persona_a) : null,
      personaB: body.persona_b !== undefined ? String(body.persona_b) : null,
      roleName: body.role_name !== undefined ? String(body.role_name) : null,
      scenarios: Array.isArray(body.scenarios) ? body.scenarios : null,
      useJudge: body.use_judge !== false,
    })
  })

  add('POST', '/persona-lab/apply', async req => {
    const body = await readJsonBody(req).catch(() => ({}))
    const nextPersona = String(body.persona || '').trim()
    if (!nextPersona) throw new Error('要应用的人格提示词不能为空')
    const backup = store.savePersonaBackup(body.backup_label || '人设实验室应用前自动备份')
    const patch = { persona: nextPersona }
    const nextRole = body.role_name && String(body.role_name).trim() ? String(body.role_name).trim() : ''
    if (nextRole) patch.role_name = nextRole
    store.updateSettings(patch)
    syncActiveTavernPrimaryPrompt(store, nextPersona, nextRole)
    return { ok: true, backup, backups: store.listPersonaBackups(), settings: maskSecretSettings(store.getSettings()) }
  })

  add('GET', '/media-library', async (_req, url) => {
    if (!bridge?.mediaLibrary?.list) return { ok: true, items: [], stats: {} }
    const role = url.searchParams.get('role') || ''
    const category = url.searchParams.get('category') || ''
    const q = url.searchParams.get('q') || ''
    const limit = Number(url.searchParams.get('limit') || 50)
    const items = q
      ? bridge.mediaLibrary.search({ query: q, roles: role ? [role] : [], category, limit, recordUse: false })
      : bridge.mediaLibrary.list({ role, category, limit })
    return { ok: true, stats: bridge.mediaLibrary.stats(), items }
  })

  add('POST', '/media-library', async req => {
    if (!bridge?.mediaLibrary?.saveAsset) throw new Error('统一图片库未就绪')
    const body = await readJsonBody(req, 16 * 1024 * 1024)
    const b64 = String(body.image_base64 || '').replace(/^data:[^;]+;base64,/, '').trim()
    const bytes = b64 ? Buffer.from(b64, 'base64') : null
    const rawFilePath = String(body.file_path || '').trim()
    const safeFilePath = rawFilePath ? assertSafeLocalPath(rawFilePath, allowedMediaRoots(), { mustExist: true, denySensitive: true }) : ''
    const item = await bridge.mediaLibrary.saveAsset({
      bytes,
      filePath: safeFilePath,
      mediaType: String(body.media_type || '').trim(),
      label: String(body.label || '').trim(),
      caption: String(body.caption || '').trim(),
      keywords: String(body.keywords || '').trim(),
      roles: Array.isArray(body.roles) ? body.roles : (body.role ? [body.role] : ['memory']),
      category: String(body.category || 'general').trim(),
      scopeId: String(body.scope_id || 'global').trim(),
      syncToPhone: body.sync_to_phone !== false,
    })
    return { ok: true, item }
  })

  add('POST', '/media-library/sync-phone', async req => {
    if (!bridge?.mediaLibrary?.syncPhoneGallery) throw new Error('统一图片库未就绪')
    const body = await readJsonBody(req).catch(() => ({}))
    return await bridge.mediaLibrary.syncPhoneGallery({
      direction: String(body.direction || 'both'),
      targetDir: body.phone_dir ? String(body.phone_dir) : undefined,
    })
  })

  add('POST', '/media-library/delete', async req => {
    if (!bridge?.mediaLibrary?.remove) throw new Error('统一图片库未就绪')
    const body = await readJsonBody(req).catch(() => ({}))
    return await bridge.mediaLibrary.remove(String(body.id || '').trim(), {
      deleteFile: true,
      deleteFromPhone: body.delete_from_phone !== false,
    })
  })

  add('GET', '/visual-memories', async () => {
    if (!bridge?.visualMemory?.list) return { ok: true, items: [] }
    return { ok: true, items: bridge.visualMemory.list({ limit: 50 }) }
  })

  add('POST', '/visual-memories', async req => {
    if (!bridge?.visualMemory?.saveImage) throw new Error('视觉记忆模块未就绪')
    const body = await readJsonBody(req, 16 * 1024 * 1024)
    const b64 = String(body.image_base64 || '').replace(/^data:[^;]+;base64,/, '').trim()
    const bytes = b64 ? Buffer.from(b64, 'base64') : null
    const rawFilePath = String(body.file_path || '').trim()
    const safeFilePath = rawFilePath ? assertSafeLocalPath(rawFilePath, allowedMediaRoots(), { mustExist: true, denySensitive: true }) : ''
    const item = await bridge.visualMemory.saveImage({
      bytes,
      filePath: safeFilePath,
      mediaType: String(body.media_type || '').trim(),
      label: String(body.label || '').trim(),
      caption: String(body.caption || '').trim(),
      category: String(body.category || 'general').trim(),
      keywords: String(body.keywords || '').trim(),
      scopeId: String(body.scope_id || 'global').trim(),
    })
    return { ok: true, item }
  })

  add('POST', '/visual-memories/delete', async req => {
    if (!bridge?.visualMemory?.remove) throw new Error('视觉记忆模块未就绪')
    const body = await readJsonBody(req).catch(() => ({}))
    return bridge.visualMemory.remove(String(body.id || '').trim(), { deleteFile: true })
  })

  add('POST', '/persona-lab/restore', async req => {
    const body = await readJsonBody(req).catch(() => ({}))
    if (!body.id) throw new Error('请提供要恢复的快照 id')
    const res = store.restorePersonaBackup(String(body.id))
    if (!res) throw new Error('找不到对应的人设快照')
    if (res.settings?.persona) {
      syncActiveTavernPrimaryPrompt(store, res.settings.persona, res.settings.role_name || '')
    }
    return { ok: true, ...res, settings: maskSecretSettings(store.getSettings()) }
  })

  // --- 全局角色卡管理（所有设置与记忆按角色卡完全隔离、顶层一键切换） ---
  add('GET', '/character-cards', async () => {
    if (!profileHost) return { ok: true, active_id: 'default', active_profile: { id: 'default', name: store.getSettings().role_name || '大肥鱼', avatar_emoji: '🐳', is_default: true }, profiles: [], templates: [] }
    return { ok: true, ...profileHost.getSummary() }
  })

  add('POST', '/character-cards/create', async req => {
    if (!profileHost) throw new Error('多角色卡管理未启用')
    const body = await readJsonBody(req)
    return await profileHost.createProfile(body || {})
  })

  add('POST', '/character-cards/switch', async req => {
    if (!profileHost) throw new Error('多角色卡管理未启用')
    const body = await readJsonBody(req)
    const id = String(body?.id || '').trim()
    if (!id) throw new Error('缺少角色卡 id')
    return await profileHost.switchProfile(id)
  })

  add('POST', '/character-cards/update', async req => {
    if (!profileHost) throw new Error('多角色卡管理未启用')
    const body = await readJsonBody(req)
    const id = String(body?.id || '').trim()
    if (!id) throw new Error('缺少角色卡 id')
    return await profileHost.updateProfile(id, body || {})
  })

  add('POST', '/character-cards/delete', async req => {
    if (!profileHost) throw new Error('多角色卡管理未启用')
    const body = await readJsonBody(req)
    const id = String(body?.id || '').trim()
    if (!id) throw new Error('缺少角色卡 id')
    return await profileHost.deleteProfile(id)
  })

  add('POST', '/character-cards/routing', async req => {
    if (!profileHost) throw new Error('多角色卡管理未启用')
    const body = await readJsonBody(req)
    return await profileHost.updateSceneRouting(body || {})
  })

  // Phase 1~3 AGI 认知、Laya 门控、Slop-Forensics、5 维评测、LCM DAG 与多协议热备管理端点
  add('GET', '/agi/laya-health', async () => {
    const s = store.getSettings()
    const endpoint = String(s.laya?.endpoint || process.env.LAYA_DECIDE_URL || 'http://127.0.0.1:11436').trim().replace(/\/+$/, '')
    const enabled = s.laya?.enabled === true || s.onebot?.laya_gate_enabled === true
    const startedAt = Date.now()
    try {
      assertSafeProviderUrl(endpoint, { allowLocalhost: true, allowPrivateLan: true })
      const resp = await fetch(`${endpoint}/health`, { redirect: 'error', signal: AbortSignal.timeout(2500) })
      const json = await resp.json().catch(() => ({}))
      return {
        ok: true,
        enabled,
        endpoint,
        online: resp.ok && json.ok !== false,
        latency_ms: Date.now() - startedAt,
        detail: json,
      }
    } catch (err) {
      return {
        ok: true,
        enabled,
        endpoint,
        online: false,
        latency_ms: Date.now() - startedAt,
        error: String(err?.message || err),
      }
    }
  })

  add('POST', '/agi/dream', async () => {
    if (!memoryAdapter?.runDreamCycle) return { ok: false, error: '五阶段记忆引擎 Dreaming 未就绪' }
    const res = await memoryAdapter.runDreamCycle({ personaId: 'default' })
    return { ok: true, result: res }
  })

  add('POST', '/agi/slop-scan', async () => {
    let lines = []
    try {
      const rows = store.db
        .prepare("SELECT content FROM timeline_events WHERE role = 'assistant' ORDER BY created_at DESC LIMIT 80")
        .all()
      lines = rows.map(r => String(r.content || '')).filter(Boolean)
    } catch {}
    const report = analyzeSlopForensics(lines)
    report.scannedAt = store.now()
    try { store.setKv('slop_forensics_report', report) } catch {}
    return { ok: true, report }
  })

  add('POST', '/agi/eval-benchmark', async () => {
    const result = await runAgiFiveDimBenchmark()
    return { ok: true, result }
  })

  add('GET', '/compaction/dag', async (_req, url) => {
    const dag = bridge?._getCompactionDag?.()
    if (!dag) return { ok: true, items: [] }
    const q = String(url.searchParams.get('q') || '').trim()
    const sid = String(url.searchParams.get('session_id') || '').trim()
    const limit = Math.max(1, Math.min(30, Number(url.searchParams.get('limit') || 15)))
    const items = dag.grep({ sessionId: sid, query: q, limit })
    return { ok: true, items }
  })

  add('GET', '/transport/status', async () => ({
    ok: true,
    transport: transportManager ? transportManager.status() : null,
  }))

  // 重启本机 DSH Web 服务（systemd 托管，Restart=always 会自动拉起）。
  // 先回响应，再延迟触发 systemctl，避免连接被自己掐断导致前端误报失败。
  add('POST', '/system/restart-dsh', async req => {
    const body = await readJsonBody(req)
    if (body?.confirm !== true) return { ok: false, error: '请确认后再重启 DSH 服务' }
    setTimeout(() => {
      try {
        const child = spawn('systemctl', ['restart', 'dsh-web.service'], {
          detached: true,
          stdio: 'ignore',
        })
        child.on?.('error', () => {
          try { process.kill(process.pid, 'SIGTERM') } catch {}
        })
        child.unref?.()
      } catch {
        try { process.kill(process.pid, 'SIGTERM') } catch {}
      }
    }, 400).unref?.()
    return { ok: true, message: 'DSH 服务正在重启，约 10 秒后自动恢复，请稍候刷新页面' }
  })

  const paths = [...new Set([...routes.keys()].map(k => k.split(' ')[1]))]

  async function handle(req, res, forcedPath) {
    if (!isAllowedRequest(req)) return sendJson(res, 403, { ok: false, error: '仅允许本机访问' })
    const url = new URL(req.url || forcedPath || '/', 'http://localhost')
    const key = `${(req.method || 'GET').toUpperCase()} ${forcedPath || url.pathname}`
    const fn = routes.get(key)
    if (!fn) return sendJson(res, 404, { ok: false, error: '接口不存在' })
    try {
      const data = await fn(req, url, res)
      if (data !== null && !res.writableEnded) sendJson(res, 200, data)
    } catch (err) {
      const code = Number(err?.statusCode) || 400
      if (!res.writableEnded) sendJson(res, code, { ok: false, error: String(err?.message || err) })
    }
  }

  return { paths, handle }
}

/**
 * 持久化管理网关：HTTP 路由只挂载一次，内部按当前激活角色卡（或 X-Dafeiyu-Profile 校验）动态路由，支持不停服热切换角色卡。
 */
export function installDynamicAdminGateway(ctx, { getRuntime, getActiveProfileId = null }) {
  const disposers = []
  let mounted = false
  let timer = null
  let workbenchJsCache = null

  const resolveRequestRuntime = (req, res, pathname = '') => {
    const reqProfile = String(req.headers?.['x-dafeiyu-profile'] || '').trim()
    const allowProfileAgnostic = pathname.startsWith(`${API_BASE}/character-cards`)
      || pathname === `${API_BASE}/snapshot`
      || pathname === `${API_BASE}/system/restart-dsh`
    if (reqProfile && !allowProfileAgnostic && typeof getActiveProfileId === 'function') {
      const activeId = getActiveProfileId()
      const targetRt = getRuntime?.(reqProfile)
      if (!targetRt && activeId && reqProfile !== activeId) {
        sendJson(res, 409, { ok: false, error: `角色卡已切换为 ${activeId}，请刷新页面后再操作` })
        return null
      }
      if (targetRt) return targetRt
    }
    const cur = getRuntime?.()
    if (!cur) {
      sendJson(res, 503, { ok: false, error: '角色卡正在切换，请稍候重试' })
      return null
    }
    return cur
  }

  const parseWriteBody = async (req, res, method) => {
    if (!['POST', 'PUT', 'PATCH'].includes(method)) return {}
    try {
      return await readJsonBody(req)
    } catch (err) {
      const code = Number(err?.statusCode) || 400
      sendJson(res, code, { ok: false, error: `请求体解析失败: ${String(err?.message || err)}` })
      return null
    }
  }

  const handleLearningReq = async (req, res) => {
    try {
      if (!isAllowedRequest(req)) return sendJson(res, 403, { error: '仅允许本机访问' })
      const url = new URL(req.url || '/api/learning', 'http://localhost')
      const rt = resolveRequestRuntime(req, res, url.pathname)
      if (!rt) return
      const learningAdapter = rt.learningAdapter || null
      if (!learningAdapter) return sendJson(res, 503, { error: '自学习引擎未初始化' })
      const subPath = url.pathname.startsWith('/api/learning')
        ? (url.pathname.slice('/api/learning'.length) || '/')
        : url.pathname
      const method = (req.method || 'GET').toUpperCase()
      const body = await parseWriteBody(req, res, method)
      if (body === null) return
      const query = Object.fromEntries(url.searchParams.entries())
      const out = await learningAdapter.handleApiRequest({ method, path: subPath, query, body })
      if (!out) return sendJson(res, 404, { error: '接口不存在' })
      return sendJson(res, out.status, out.body)
    } catch (err) {
      if (!res.writableEnded) return sendJson(res, 500, { ok: false, error: String(err?.message || err) })
    }
  }

  const handleMemoryReq = async (req, res) => {
    try {
      if (!isAllowedRequest(req)) return sendJson(res, 403, { error: '仅允许本机访问' })
      const url = new URL(req.url || '/api/memory', 'http://localhost')
      if (url.pathname === '/api/memory/workbench.js' && (req.method || 'GET').toUpperCase() === 'GET') {
        if (!existsSync(WORKBENCH_JS_PATH)) {
          res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
          return res.end('not found')
        }
        if (workbenchJsCache === null) workbenchJsCache = await readFile(WORKBENCH_JS_PATH, 'utf8')
        res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8', 'cache-control': 'no-store' })
        return res.end(workbenchJsCache)
      }
      const rt = resolveRequestRuntime(req, res, url.pathname)
      if (!rt) return
      const memoryAdapter = rt.memoryAdapter || null
      if (!memoryAdapter) return sendJson(res, 503, { error: '五阶段记忆引擎未初始化' })
      const method = (req.method || 'GET').toUpperCase()
      const body = await parseWriteBody(req, res, method)
      if (body === null) return
      const query = Object.fromEntries(url.searchParams.entries())
      const out = await memoryAdapter.handleApiRequest({
        method,
        pathname: url.pathname,
        query,
        body,
        headers: req.headers || {},
        prefix: '/api/memory',
      })
      if (!out) return sendJson(res, 404, { error: '接口不存在' })
      return sendJson(res, out.status, out.body)
    } catch (err) {
      if (!res.writableEnded) return sendJson(res, 500, { ok: false, error: String(err?.message || err) })
    }
  }

  const mount = () => {
    if (mounted) return
    let server
    try { server = ctx.get?.('webServer') ?? ctx.webServer } catch { return }
    const initRt = getRuntime?.()
    if (!server?.register || !initRt?.api?.paths) return
    mounted = true
    if (timer) { clearInterval(timer); timer = null }
    for (const path of initRt.api.paths) {
      const off = server.register({
        kind: 'exact',
        path,
        handler: (req, res) => {
          const cur = resolveRequestRuntime(req, res, path)
          if (!cur?.api) return
          return cur.api.handle(req, res, path)
        },
      })
      if (typeof off === 'function') disposers.push(off)
    }
    const offMem = server.register({ kind: 'prefix', path: '/api/memory', handler: handleMemoryReq })
    if (typeof offMem === 'function') disposers.push(offMem)
    const offLearn = server.register({ kind: 'prefix', path: '/api/learning', handler: handleLearningReq })
    if (typeof offLearn === 'function') disposers.push(offLearn)
    console.log(`[大肥鱼陪伴] 多角色卡动态管理网关已挂载 (${initRt.api.paths.length} routes at ${API_BASE}, prefix /api/memory, /api/learning)`)
  }

  mount()
  if (!mounted) {
    timer = setInterval(mount, 500)
    timer.unref?.()
    if (typeof ctx.inject === 'function') {
      try {
        const off = ctx.inject(['webServer'], () => { mount() })
        if (typeof off === 'function') disposers.push(off)
      } catch {}
    }
  }

  return {
    dispose() {
      if (timer) { clearInterval(timer); timer = null }
      for (const off of disposers.splice(0).reverse()) {
        try { off() } catch {}
      }
    },
  }
}

export function installAdminApi(ctx, deps) {
  const api = createAdminApi(deps)
  const runtime = { ...(deps || {}), api }
  const gw = installDynamicAdminGateway(ctx, { getRuntime: () => runtime })
  return { api, dispose: () => gw.dispose() }
}
