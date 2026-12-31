/**
 * Tier 3 群聊整活、礼仪边界、发前时效复检、撤回回溯 & 手机结账 10 位哈希强确认
 * （借鉴 AstrBot private_companion group_repeat / joke_boundary / group_courtesy / freshness_gate / recalls / checkout）
 * ============================================================================
 * 零 LLM 额外开销、零人格稀释：
 *   - P49 createGroupRepeatEngine：群聊复读机跟风 / 俏皮打断（0 Token，带群冷却）
 *   - P51 createJokeBoundaryTracker：群成员玩笑敏感度边界（单群隔离，7 天半衰期）
 *   - P47 createGroupCourtesyGuard：群聊礼让静音（“闭嘴/不是叫你”→ 8m 短时静音）
 *   - P45 isGroupReplyStale：生成期间群被刷过 >=6 条非点名消息自动放弃，防迟到尬插楼
 *   - P37 createRecallVault：有界撤回摘要环（最多 5 条，仅主人明确追问“我撤回了啥”时私聊回溯）
 *   - P55 createEphemeralMemeRing：群聊内存 10m 偷图接梗环缓冲（最多 8 张，绝不落库）
 *   - P75 createCheckoutConfirmGuard：手机子代理支付/高危操作 10 位哈希口令二次确认
 */

import { randomBytes } from 'node:crypto'

/**
 * 1. P49：群聊复读机与零 Token 俏皮打断
 */
const DEFAULT_INTERRUPTS = Object.freeze([
  '打断施法！你们人类复读机又启动了是吧',
  '队形怎么这么整齐，我偏要歪一楼',
  '？复读机群石锤了',
  '好了好了别刷啦，再刷我也要跟着复读了',
])

export function createGroupRepeatEngine({
  minDistinctUsers = 3,
  cooldownMs = 15 * 60000,
  followProb = 0.45,
  interruptProb = 0.25,
  interrupts = DEFAULT_INTERRUPTS,
  now = () => Date.now(),
  rand = Math.random,
} = {}) {
  const streaks = new Map() // gid -> { norm, raw, users: Set<string>, lastAt }
  const lastFired = new Map() // gid -> timestamp

  return {
    observe({ groupId, userId, text = '' } = {}) {
      const gid = String(groupId || '')
      const uid = String(userId || '')
      const raw = String(text || '').trim()
      if (!gid || !uid || !raw || raw.length > 40 || /^[#/!]/.test(raw)) {
        streaks.delete(gid)
        return { action: 'none', reply: '' }
      }
      const norm = raw.toLowerCase().replace(/\s+/g, '')
      const t = now()
      const cur = streaks.get(gid)
      if (!cur || cur.norm !== norm || (t - cur.lastAt) > 3 * 60000) {
        streaks.set(gid, { norm, raw, users: new Set([uid]), lastAt: t })
        return { action: 'none', reply: '' }
      }
      cur.users.add(uid)
      cur.lastAt = t
      if (cur.users.size < minDistinctUsers) {
        return { action: 'none', reply: '' }
      }
      if (t - (lastFired.get(gid) || 0) < cooldownMs) {
        return { action: 'none', reply: '' }
      }
      lastFired.set(gid, t)
      streaks.delete(gid)
      const r = rand()
      if (r < followProb) {
        return { action: 'follow', reply: cur.raw }
      }
      if (r < followProb + interruptProb && interrupts.length) {
        const pick = interrupts[Math.floor(rand() * interrupts.length) % interrupts.length]
        return { action: 'interrupt', reply: pick }
      }
      return { action: 'none', reply: '' }
    },
  }
}

/**
 * 2. P51：群成员玩笑敏感度边界记忆（严格单群隔离，7 天半衰期自然衰减）
 */
const JOKE_SENSITIVE_RE = /(?:别开我玩笑|别调侃我|不好笑|别拿我开涮|认真点别皮|别老损我|我不喜欢这样开玩笑|别拿这事开玩笑)/
const JOKE_RECONCILE_RE = /(?:没事啦开玩笑的|哈哈不生气了|没往心里去|逗你的)/
const SEVEN_DAYS_MS = 7 * 86400000

export function createJokeBoundaryTracker({ maxUsersPerGroup = 128, now = () => Date.now() } = {}) {
  const byGroup = new Map() // gid -> Map<uid, { level: 0..1, updatedAt }>

  function decay(entry, t) {
    const dt = Math.max(0, t - entry.updatedAt)
    return entry.level * Math.pow(0.5, dt / SEVEN_DAYS_MS)
  }

  return {
    observe(groupId, userId, text = '', at = now()) {
      const gid = String(groupId || '')
      const uid = String(userId || '')
      const s = String(text || '').trim()
      if (!gid || !uid || !s) return 0
      let gMap = byGroup.get(gid)
      if (!gMap) { gMap = new Map(); byGroup.set(gid, gMap) }

      const prev = gMap.get(uid)
      let cur = prev ? decay(prev, at) : 0
      if (JOKE_SENSITIVE_RE.test(s)) {
        cur = Math.min(1, cur + 0.75)
        gMap.set(uid, { level: Number(cur.toFixed(3)), updatedAt: at })
        if (gMap.size > maxUsersPerGroup) gMap.delete(gMap.keys().next().value)
      } else if (prev && JOKE_RECONCILE_RE.test(s)) {
        cur = Math.max(0, cur * 0.35)
        gMap.set(uid, { level: Number(cur.toFixed(3)), updatedAt: at })
      }
      return Number(cur.toFixed(3))
    },

    getPromptHint(groupId, userId, at = now()) {
      const gMap = byGroup.get(String(groupId || ''))
      const entry = gMap?.get(String(userId || ''))
      if (!entry) return ''
      const lv = decay(entry, at)
      if (lv < 0.35) return ''
      return '【相处分寸】这位群友近期不太喜欢被调侃或开玩笑，回复请温和真诚一点，别损他。'
    },
  }
}

/**
 * 3. P47：群聊礼让静音（被群友说“闭嘴/别插嘴/不是叫你”时识趣短时安静 8 分钟）
 */
const COURTESY_MUTE_RE = /(?:闭嘴|别插嘴|不是叫你|没叫你|安静一会|别说话了|少插话|不用你回)/

export function createGroupCourtesyGuard({ muteMs = 8 * 60000, now = () => Date.now() } = {}) {
  const mutedUntil = new Map() // gid -> timestamp

  return {
    observe(groupId, text = '', { addressedToBot = false, at = now() } = {}) {
      const gid = String(groupId || '')
      if (!gid || !addressedToBot) return false
      if (COURTESY_MUTE_RE.test(String(text || ''))) {
        mutedUntil.set(gid, at + muteMs)
        return true
      }
      return false
    },

    isMuted(groupId, at = now()) {
      const until = mutedUntil.get(String(groupId || '')) || 0
      if (at < until) return true
      if (until) mutedUntil.delete(String(groupId || ''))
      return false
    },
  }
}

/**
 * 4. P45：群聊发前时效复检（生成期间被刷楼 >=6 条且非直接点名，放弃发送避免迟到尬插楼）
 */
export function isGroupReplyStale({ startSeq = 0, currentSeq = 0, directlyAddressed = false, maxDrift = 6 } = {}) {
  if (directlyAddressed) return false
  return (Number(currentSeq) - Number(startSeq)) >= maxDrift
}

/**
 * 5. P37：有界撤回摘要环（每会话最多 5 条，仅主人私聊明确追问“我撤回了啥”时回溯）
 */
const ASK_RECALL_RE = /(?:我(?:刚才|刚刚|刚才发了|刚)撤回(?:了)?(?:啥|什么)|撤回的是(?:啥|什么))/

export function createRecallVault({ maxPerScope = 5, ttlMs = 2 * 3600000, now = () => Date.now() } = {}) {
  const map = new Map() // scopeKey -> [{ excerpt, at }]

  return {
    record(scopeKey, excerpt = '', at = now()) {
      const k = String(scopeKey || '')
      const s = String(excerpt || '').trim().slice(0, 80)
      if (!k || !s) return
      const arr = (map.get(k) || []).filter(x => (at - x.at) <= ttlMs)
      arr.push({ excerpt: s, at })
      while (arr.length > maxPerScope) arr.shift()
      map.set(k, arr)
    },

    shouldRevealToOwner(userText = '') {
      return ASK_RECALL_RE.test(String(userText || '').trim())
    },

    buildOwnerRecallHint(scopeKey, at = now()) {
      const arr = (map.get(String(scopeKey || '')) || []).filter(x => (at - x.at) <= ttlMs)
      if (!arr.length) return ''
      const list = arr.map((x, i) => `${i + 1}.「${x.excerpt}」`).join('；')
      return `【主人近期撤回摘要（仅因主人明确追问而提供）】${list}`
    },
  }
}

/**
 * 6. P55：群聊内存 10 分钟「偷图接梗」环缓冲（最多 8 张、绝不落库）
 */
export function createEphemeralMemeRing({ maxItems = 8, maxGroups = 32, ttlMs = 10 * 60000, now = () => Date.now() } = {}) {
  const byGroup = new Map() // gid -> [{ id, bytes, mediaType, sender, at }]

  function pruneAll(at) {
    for (const [k, list] of byGroup.entries()) {
      const kept = list.filter(x => (at - x.at) <= ttlMs)
      if (kept.length) byGroup.set(k, kept)
      else byGroup.delete(k)
    }
    while (byGroup.size > maxGroups) {
      const oldest = byGroup.keys().next().value
      if (oldest === undefined) break
      byGroup.delete(oldest)
    }
  }

  return {
    push(groupId, { id = '', bytes, mediaType = 'image/jpeg', sender = '' } = {}, at = now()) {
      const gid = String(groupId || '')
      if (!gid || !bytes?.length) return
      pruneAll(at)
      const arr = (byGroup.get(gid) || []).filter(x => (at - x.at) <= ttlMs)
      arr.push({ id: id || randomBytes(4).toString('hex'), bytes, mediaType, sender: String(sender || ''), at })
      while (arr.length > maxItems) arr.shift()
      byGroup.set(gid, arr)
    },

    list(groupId, at = now()) {
      const gid = String(groupId || '')
      const arr = (byGroup.get(gid) || []).filter(x => (at - x.at) <= ttlMs)
      if (arr.length) byGroup.set(gid, arr)
      else byGroup.delete(gid)
      return arr
    },
  }
}

/**
 * 7. P75：手机子代理支付/结账/高危操作 10 位哈希口令二次确认闸门
 */
const HIGH_RISK_PHONE_ACTION_RE = /(?:支付|付款|结账|立即支付|确认支付|提交订单|转账|发红包|提现|卸载|格式化|恢复出厂|注销账号)/

export function createCheckoutConfirmGuard({ ttlMs = 5 * 60000, now = () => Date.now() } = {}) {
  const pending = new Map() // code(10hex) -> { taskId, action, label, requesterQq, createdAt, expiresAt, approved }

  function prune(t) {
    for (const [code, item] of pending.entries()) {
      if (t > item.expiresAt) pending.delete(code)
    }
  }

  return {
    isHighRisk(label = '') {
      return HIGH_RISK_PHONE_ACTION_RE.test(String(label || ''))
    },

    /** 生成 10 位十六进制一次性批准码 */
    createChallenge({ taskId = '', action = 'tap', label = '', requesterQq = '' } = {}) {
      const t = now()
      prune(t)
      const code = randomBytes(5).toString('hex').toUpperCase() // 10 chars hex
      const entry = {
        code,
        taskId: String(taskId || ''),
        action: String(action || 'tap'),
        label: String(label || '').slice(0, 80),
        requesterQq: String(requesterQq || ''),
        createdAt: t,
        expiresAt: t + ttlMs,
        approved: false,
      }
      pending.set(code, entry)
      return entry
    },

    /** 主人在私聊输入「确认操作 <10位码>」或「取消操作 <10位码>」 */
    handleOwnerReply(text = '', senderQq = '') {
      const t = now()
      prune(t)
      const m = /^(确认操作|批准操作|取消操作)\s+([0-9A-Fa-f]{10})$/.exec(String(text || '').trim())
      if (!m) return null
      const verb = m[1]
      const code = m[2].toUpperCase()
      const entry = pending.get(code)
      if (!entry) return { ok: false, message: `未找到或已过期的手机高危确认码 ${code}` }
      if (entry.requesterQq && String(senderQq || '') !== entry.requesterQq) {
        return { ok: false, message: '该确认码仅限发起任务的主人本人确认' }
      }
      if (verb === '取消操作') {
        pending.delete(code)
        return { ok: true, approved: false, code, message: `已取消手机高危操作「${entry.label}」(${code})` }
      }
      entry.approved = true
      return { ok: true, approved: true, code, entry, message: `已批准手机高危操作「${entry.label}」(${code})，该授权 5 分钟内有效一次。` }
    },

    consumeApproval({ label = '', requesterQq = '', taskId = '', action = '' } = {}) {
      const t = now()
      prune(t)
      const targetLabel = String(label || '').slice(0, 80)
      for (const [code, item] of pending.entries()) {
        if (!item.approved) continue
        if (item.label !== targetLabel) continue
        if (item.requesterQq && item.requesterQq !== String(requesterQq || '')) continue
        if (taskId && item.taskId && item.taskId !== String(taskId)) continue
        if (action && item.action && item.action !== String(action)) continue
        pending.delete(code)
        return { approved: true, code }
      }
      return { approved: false, code: '' }
    },
  }
}
