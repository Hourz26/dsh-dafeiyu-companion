/**
 * Tier 1A 对话活人感 & 防踩坑微工具集（纯 Node.js、零 LLM、零人格稀释）
 * ============================================================================
 * 汇总借鉴自 SurfCore & AstrBot Private/Memory Companion 的高价值确定性微机制：
 *   - P34 stripTrailingBubbleComma：剥离口语短气泡末尾孤立逗号/顿号/分号（保护引号与代码块）
 *   - P38 createPassiveCadenceTracker：0ms 检测近 3-5 轮连续反问/同开头/客服收尾，仅命中时轻提醒
 *   - P14 analyzeProactiveCadence：0ms 检测近 3-5 次主动消息套路单调性
 *   - S16/M62 redactSensitiveText：双写双读敏感凭据脱敏（API Key / Bearer / URL token / 手机号 / 身份证）
 *   - S32 escapePromptInjectionDelimiters：群黑话/外部词条转义方括号与尖括号，防伪造协议段
 *   - S28/S29 isGroupSpamCommand + createFishDensityGuard：群 `#指令` 过滤与多 Bot/灌水号鱼群保护
 *   - P29 createSendCircuitBreaker：QQ 1200 风控连续拒发自动 2h 熔断保号
 *   - S33 classifyTurnFailure：模型故障分级降级（临时故障说人话 / 永久故障静默）
 *   - S5 inspectImageBufferSafety：零依赖纯 JS 图片头尺寸校验（防 >8192px / >32MP 像素炸弹与超限 OOM）
 */

const CUSTOMER_SERVICE_CLOSER_RE = /(?:有什么(?:需要|问题|想聊的)?(?:随时|都可以)(?:告诉我|找我|问我)|如果还有什么(?:需要|问题)|希望(?:这|这些)?能帮到你|随时为你效劳|有事随时叫我)/
const JUST_OPENER_RE = /^(?:刚|刚才|刚刚|刚才还)/
const TRAILING_Q_RE = /[?？]\s*$/

/**
 * 1. P34：安全剥离口语短气泡末尾孤立的逗号/顿号/分号（保护代码块、引号、省略号、纯标点）
 */
export function stripTrailingBubbleComma(seg) {
  const s = String(seg ?? '')
  if (!s || s.length <= 2) return s
  if (s.includes('```')) return s
  // 仅当末尾是孤立的中文/英文逗号、顿号、分号（且前一个字符不是同类标点或省略号）时剥离
  const match = s.match(/^(.*?)([，,、；;])\s*$/)
  if (!match) return s
  const body = match[1].trimEnd()
  if (!body) return s
  // 保护未闭合引号或括号内片段
  const openQuotes = (body.match(/[“「『(（]/g) || []).length
  const closeQuotes = (body.match(/[”」』)）]/g) || []).length
  if (openQuotes !== closeQuotes) return s
  return body
}

/**
 * 2. P38：0ms 被动聊天防复读节奏纠偏（平时返回空串 +0 字，仅检测到惯性坏毛病时轻提醒）
 */
export function createPassiveCadenceTracker({ maxHistory = 5 } = {}) {
  const sessions = new Map() // sessionId -> string[]

  return {
    record(sessionId, replyText) {
      const sid = String(sessionId || '')
      const txt = String(replyText || '').trim()
      if (!sid || !txt) return
      let arr = sessions.get(sid)
      if (!arr) {
        arr = []
        sessions.set(sid, arr)
      }
      arr.push(txt)
      while (arr.length > maxHistory) arr.shift()
      if (sessions.size > 200) {
        sessions.delete(sessions.keys().next().value)
      }
    },

    buildHint(sessionId) {
      const arr = sessions.get(String(sessionId || ''))
      if (!arr || arr.length < 2) return ''
      const recent = arr.slice(-4)
      const issues = []

      // ① 连续 2 轮及以上都以问号反问结尾
      let qStreak = 0
      for (let i = recent.length - 1; i >= 0; i--) {
        if (TRAILING_Q_RE.test(recent[i])) qStreak++
        else break
      }
      if (qStreak >= 2) {
        issues.push('刚连着问了好几句了，这轮直接陈述或吐槽，别再丢问号')
      }

      // ② 连续 2 轮用「刚/刚才/刚刚」开头
      if (recent.length >= 2 && JUST_OPENER_RE.test(recent[recent.length - 1]) && JUST_OPENER_RE.test(recent[recent.length - 2])) {
        issues.push('别再用「刚/刚才」起头')
      }

      // ③ 最近一轮命中客服式收尾套话
      if (CUSTOMER_SERVICE_CLOSER_RE.test(recent[recent.length - 1])) {
        issues.push('别像客服一样说“随时找我”')
      }

      // ④ 连续 2 轮前 4 个有效汉字完全相同开头（无词表自检）
      const normHead = s => s.replace(/^[\s\p{P}\p{S}]+/u, '').slice(0, 4)
      const h1 = normHead(recent[recent.length - 1])
      const h2 = normHead(recent[recent.length - 2])
      if (h1.length >= 3 && h1 === h2) {
        issues.push(`换个起头，别老用「${h1}」`)
      }

      // ⑤ 连续 2 轮及以上都是两段式拆泡（‹split› 或换行）
      const isTwoBubble = s => s.split(/\s*[‹›<>]split[‹›<>]\s*|\n+/).map(x => x.trim()).filter(Boolean).length >= 2
      if (recent.length >= 2 && isTwoBubble(recent[recent.length - 1]) && isTwoBubble(recent[recent.length - 2])) {
        issues.push('刚连着发了好几次两段气泡，这轮干脆直接单句一条发完，别再用 ‹split› 拆两条')
      }

      // ⑥ 连续两轮以「这(哥们/人/张/个/图)」开头描图
      if (recent.length >= 2 && /^这(?:个|张|位|哥们|人|图|兵马俑)/.test(recent[recent.length - 1]) && /^这(?:个|张|位|哥们|人|图|兵马俑)/.test(recent[recent.length - 2])) {
        issues.push('别再用「这哥们/这张图」起头描图')
      }

      if (!issues.length) return ''
      return `换换节奏：${issues.slice(0, 2).join('；')}。`
    },

    clear(sessionId) {
      sessions.delete(String(sessionId || ''))
    },
  }
}

/**
 * 3. P14：0ms 主动消息节奏防单调遥测（分析近 3-5 条已发主动消息）
 */
export function analyzeProactiveCadence(recentTexts = []) {
  const list = (recentTexts || []).map(x => String(x || '').trim()).filter(Boolean).slice(0, 5)
  if (list.length < 2) return ''
  const hints = []
  const qCount = list.filter(t => TRAILING_Q_RE.test(t)).length
  if (qCount >= Math.min(3, list.length)) {
    hints.push('最近几次主动联系都在发问句，这次可以改用随口分享一个小念头/感受，不一定要提问')
  }
  const heads = list.map(t => t.replace(/^[\s\p{P}\p{S}]+/u, '').slice(0, 3)).filter(h => h.length >= 2)
  if (heads.length >= 2 && heads[0] === heads[1]) {
    hints.push(`别再用「${heads[0]}」起手`)
  }
  if (!hints.length) return ''
  return `（防单调提醒：${hints.join('；')}）`
}

/**
 * 4. S16/M62：双写双读敏感凭据脱敏（手机号 / 身份证 / API Key / Bearer / URL 密码与 token 参数）
 */
export function redactSensitiveText(raw) {
  let s = String(raw ?? '')
  if (!s) return ''
  // PEM 私钥块（如 qweather_jwt_private_key / SSH 私钥）
  s = s.replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, '[已隐藏私钥]')
  // 常见 API Key / Token 前缀
  s = s.replace(/\b(?:sk-[a-zA-Z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,}|gh[pous]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{16,}|xox[baprs]-[0-9A-Za-z-]{16,}|AKIA[0-9A-Z]{16})\b/g, '[已隐藏密钥]')
  // JWT 三段令牌
  s = s.replace(/\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[已隐藏JWT]')
  // Cookie 中的核心登录凭据（百度贴吧 / B站）
  s = s.replace(/\b(BDUSS|PTOKEN|STOKEN|SESSDATA|bili_jct|DedeUserID__ckMd5|ac_time_value)=([^;\s]+)/gi, '$1=[已隐藏]')
  // Authorization Bearer / Basic token
  s = s.replace(/\b((?:Bearer|Basic)\s+)[A-Za-z0-9+/=._-]{12,}/gi, '$1[已隐藏令牌]')
  // URL 内 user:pass@ 凭证
  s = s.replace(/(https?:\/\/)([^/\s:@]+):([^/\s@]+)@/gi, '$1[已隐藏凭证]@')
  // URL 查询参数敏感字段
  s = s.replace(/([?&](?:access_token|api_key|apikey|token|secret|password|passwd|signature|sig|key)=)([^&\s#]+)/gi, '$1[已隐藏]')
  // 18 位中国大陆身份证号（前后非数字）
  s = s.replace(/(?<!\d)([1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx])(?!\d)/g, '[已隐藏证件号]')
  // 11 位中国大陆手机号（避免误伤长 QQ 号/时间戳：前后均不能紧邻数字）
  s = s.replace(/(?<!\d)(1[3-9]\d)(\d{4})(\d{4})(?!\d)/g, '$1****$3')
  return s
}

/**
 * 5. S32：转义群黑话/外部学习词条里的方括号与尖括号，防止伪造 [系统指令] / <tag> 协议段
 */
export function escapePromptInjectionDelimiters(raw) {
  return String(raw ?? '')
    .replace(/\[/g, '&#91;')
    .replace(/\]/g, '&#93;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

/**
 * 6. S28：判断是否为群聊非主人短指令刷屏（如 #签到 / #抽奖 / /menu）
 */
export function isGroupSpamCommand(text, { isOwner = false, directlyAddressed = false } = {}) {
  if (isOwner || directlyAddressed) return false
  const s = String(text || '').trim()
  if (!s || s.length > 24) return false
  return /^[#/!！][\u4e00-\u9fa5a-zA-Z0-9_-]{1,20}(?:\s+\S{1,12})?$/.test(s)
}

/**
 * 7. S29：群聊鱼群保护（多 Bot / 复读灌水号 10 分钟内高频短句互刷时自动闭嘴）
 */
export function createFishDensityGuard({ windowMs = 10 * 60000, maxEventsPerGroup = 120, now = () => Date.now() } = {}) {
  const byGroup = new Map() // gid -> [{ uid, len, hasQ, at }]

  function prune(gid, t) {
    const list = byGroup.get(gid)
    if (!list) return []
    const kept = list.filter(e => (t - e.at) <= windowMs)
    if (kept.length !== list.length) byGroup.set(gid, kept)
    return kept
  }

  return {
    observe(groupId, userId, text, at = now()) {
      const gid = String(groupId || '')
      const uid = String(userId || '')
      if (!gid || !uid) return
      const list = prune(gid, at)
      const s = String(text || '').trim()
      list.push({ uid, len: s.length, hasQ: /[?？]/.test(s), at })
      while (list.length > maxEventsPerGroup) list.shift()
      byGroup.set(gid, list)
    },

    evaluate(groupId, at = now()) {
      const gid = String(groupId || '')
      const list = prune(gid, at)
      if (list.length < 6) return { quiet: false, fishCount: 0, actorCount: 0, ratio: 0 }
      const perActor = new Map()
      for (const e of list) {
        let st = perActor.get(e.uid)
        if (!st) { st = { count: 0, shortNoQ: 0 }; perActor.set(e.uid, st) }
        st.count += 1
        if (e.len > 0 && e.len < 12 && !e.hasQ) st.shortNoQ += 1
      }
      let fishCount = 0
      for (const st of perActor.values()) {
        if (st.count >= 3 && st.shortNoQ === st.count) fishCount += 1
      }
      const actorCount = perActor.size
      const ratio = actorCount > 0 ? fishCount / actorCount : 0
      const quiet = fishCount >= 3 || (actorCount >= 3 && ratio >= 0.6)
      return { quiet, fishCount, actorCount, ratio: Number(ratio.toFixed(2)) }
    },
  }
}

/**
 * 8. P29：QQ 主动发送风控熔断器（10 分钟内连续 3 次 1200/风控拒发 → 自动熔断 2 小时并持久化）
 */
const CIRCUIT_KV_KEY = 'qq_proactive_circuit_v1'
const RISK_ERROR_RE = /(?:1200|qq_eventchecker|风控|被限制|发送过于频繁|retcode[:=\s]+1200)/i

export function createSendCircuitBreaker({
  store = null,
  windowMs = 10 * 60000,
  threshold = 3,
  cooldownMs = 2 * 3600000,
  now = () => Date.now(),
} = {}) {
  const state = { failures: [], openUntil: 0, lastError: '' }

  function persist() {
    if (!store || typeof store.setKv !== 'function') return
    try { store.setKv(CIRCUIT_KV_KEY, state) } catch {}
  }

  if (store && typeof store.getKv === 'function') {
    try {
      const saved = store.getKv(CIRCUIT_KV_KEY, null)
      if (saved && typeof saved === 'object') {
        state.failures = Array.isArray(saved.failures) ? saved.failures : []
        state.openUntil = Number(saved.openUntil) || 0
        state.lastError = String(saved.lastError || '')
      }
    } catch {}
  }

  return {
    isOpen(at = now()) {
      return Number(at) < state.openUntil
    },

    status(at = now()) {
      const open = this.isOpen(at)
      return {
        open,
        remainingMs: open ? Math.max(0, state.openUntil - Number(at)) : 0,
        recentFailures: state.failures.filter(t => Number(at) - t <= windowMs).length,
        lastError: state.lastError,
      }
    },

    recordSuccess() {
      if (state.failures.length) {
        state.failures = []
        persist()
      }
    },

    recordError(errOrMsg, at = now()) {
      const msg = String(errOrMsg?.message || errOrMsg || '')
      if (!RISK_ERROR_RE.test(msg)) return { tripped: false, open: this.isOpen(at) }
      const t = Number(at)
      state.failures = state.failures.filter(ts => (t - ts) <= windowMs)
      state.failures.push(t)
      state.lastError = msg.slice(0, 120)
      let tripped = false
      if (state.failures.length >= threshold) {
        state.openUntil = Math.max(state.openUntil, t + cooldownMs)
        state.failures = []
        tripped = true
      }
      persist()
      return { tripped, open: this.isOpen(t), openUntil: state.openUntil }
    },
  }
}

/**
 * 9. S33：模型故障分级降级（临时故障返回短人话，永久鉴权/余额故障静默留日志）
 */
export function classifyTurnFailure(errOrMsg) {
  const msg = String(errOrMsg?.message || errOrMsg || '')
  if (/(?:401|402|403|invalid_api_key|unauthorized|insufficient_quota|balance|余额不足|鉴权)/i.test(msg)) {
    return { kind: 'permanent', userMessage: '' }
  }
  if (/(?:timeout|timed?\s*out|超时|ECONNRESET|ECONNREFUSED|ETIMEDOUT|fetch failed|network|502|503|504|429|empty)/i.test(msg)) {
    return { kind: 'transient', userMessage: '我这边刚才卡了一下，等我缓两秒再接你话呀' }
  }
  return { kind: 'unknown', userMessage: '' }
}

/**
 * 10. S5：零依赖纯 JS 图片头安全预检（解析 PNG/JPEG/GIF/WebP 宽高，拦截像素炸弹与超大包）
 */
export function inspectImageBufferSafety(bytes, {
  maxBytes = 20 * 1024 * 1024,
  maxDimension = 8192,
  maxPixels = 32_000_000,
} = {}) {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes || [])
  if (!buf.length) return { ok: false, reason: 'empty_buffer' }
  if (buf.length > maxBytes) {
    return { ok: false, reason: `file_too_large(${buf.length}>${maxBytes})`, bytes: buf.length }
  }

  let width = 0
  let height = 0
  let format = 'unknown'

  // PNG: 89 50 4E 47 0D 0A 1A 0A, IHDR width@16, height@20
  if (buf.length >= 24 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    format = 'png'
    width = buf.readUInt32BE(16)
    height = buf.readUInt32BE(20)
  }
  // GIF: GIF87a / GIF89a, width@6, height@8 (LE)
  else if (buf.length >= 10 && buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) {
    format = 'gif'
    width = buf.readUInt16LE(6)
    height = buf.readUInt16LE(8)
  }
  // JPEG: FF D8, scan SOF0..SOF3/SOF5..SOF7/SOF9..SOF11/SOF13..SOF15
  else if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    format = 'jpeg'
    let i = 2
    let steps = 0
    let hitSegmentLimit = false
    while (i + 2 <= buf.length) {
      if (++steps > 512) { hitSegmentLimit = true; break }
      if (buf[i] !== 0xff) { i++; continue }
      while (i < buf.length && buf[i] === 0xff) i++
      if (i >= buf.length) break
      const marker = buf[i++]
      if (marker === 0xd9 || marker === 0xda) break // EOI / SOS
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue // 无长度独立标记
      if (i + 2 > buf.length) break
      const segLen = buf.readUInt16BE(i)
      if (segLen < 2 || i + segLen > buf.length) break
      const isSof = (marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) || (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf)
      if (isSof && i + 7 <= buf.length) {
        height = buf.readUInt16BE(i + 3)
        width = buf.readUInt16BE(i + 5)
        break
      }
      i += segLen
    }
    if (hitSegmentLimit && (width === 0 || height === 0)) {
      return { ok: false, reason: 'jpeg_segment_flood', format, width: 0, height: 0, bytes: buf.length }
    }
  }
  // WebP: RIFF....WEBP
  else if (buf.length >= 30 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    format = 'webp'
    const chunk = buf.toString('ascii', 12, 16)
    if (chunk === 'VP8X' && buf.length >= 30) {
      width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16))
      height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16))
    } else if (chunk === 'VP8 ' && buf.length >= 30 && buf[23] === 0x9d && buf[24] === 0x01 && buf[25] === 0x2a) {
      width = buf.readUInt16LE(26) & 0x3fff
      height = buf.readUInt16LE(28) & 0x3fff
    } else if (chunk === 'VP8L' && buf.length >= 25) {
      const bits = buf.readUInt32LE(21)
      width = (bits & 0x3fff) + 1
      height = ((bits >> 14) & 0x3fff) + 1
    }
  }

  if (format !== 'unknown' && (width === 0 || height === 0) && buf.length > 2048) {
    return { ok: false, reason: 'unparseable_image_dimensions', format, width: 0, height: 0, bytes: buf.length }
  }
  if (width > 0 && height > 0) {
    const pixels = width * height
    if (width > maxDimension || height > maxDimension || pixels > maxPixels) {
      return { ok: false, reason: `image_dimensions_exceeded(${width}x${height})`, format, width, height, bytes: buf.length }
    }
  }
  return { ok: true, format, width, height, bytes: buf.length }
}
