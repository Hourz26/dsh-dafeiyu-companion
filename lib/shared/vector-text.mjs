const CST_OFFSET_MS = 8 * 3600000

/**
 * Fast Asia/Shanghai (UTC+8, no DST since 1991) calendar breakdown.
 * 50x+ faster than creating Intl.DateTimeFormat on every call,
 * and completely immune to host UTC timezone drift.
 */
export function shanghaiNow(now = Date.now()) {
  const ms = Number.isFinite(Number(now)) ? Number(now) : Date.now()
  const d = new Date(ms + CST_OFFSET_MS)
  const year = d.getUTCFullYear()
  const month = d.getUTCMonth() + 1
  const day = d.getUTCDate()
  const hour = d.getUTCHours()
  const minute = d.getUTCMinutes()
  const second = d.getUTCSeconds()
  const pad2 = n => String(n).padStart(2, '0')
  const date = `${year}-${pad2(month)}-${pad2(day)}`
  const hhmm = `${pad2(hour)}:${pad2(minute)}`
  return {
    nowMs: ms,
    year,
    month,
    day,
    hour,
    minute,
    second,
    date,
    hhmm,
    time: `${hhmm}:${pad2(second)}`,
    weekday: d.getUTCDay(), // 0=Sun..6=Sat
    dayStartMs: Date.UTC(year, month - 1, day) - CST_OFFSET_MS,
    dayEndMs: Date.UTC(year, month - 1, day + 1) - CST_OFFSET_MS,
  }
}

export function normalizeUserId(channel, rawUserId) {
  const raw = String(rawUserId || '').trim()
  if (!raw) return null
  const ch = String(channel || 'qq').trim().toLowerCase() || 'qq'
  // Avoid double-prefix like qq:qq:12345 or qq:wechat:wx_u_xxx
  if (/^(?:qq|wechat|tieba|bilibili|bot|sys):/i.test(raw)) {
    const parts = raw.split(':')
    // Collapse accidental repeated prefix e.g. qq:qq:123
    while (parts.length > 2 && parts[0].toLowerCase() === parts[1].toLowerCase()) {
      parts.shift()
    }
    return parts.join(':')
  }
  return `${ch}:${raw}`
}

export function stripUserPrefix(rawUserId) {
  const s = String(rawUserId || '').trim()
  return s.replace(/^(?:qq|wechat|tieba|bilibili|bot|sys):/i, '')
}

export function encodeFloat32Vector(vec) {
  const arr = vec instanceof Float32Array ? vec : Float32Array.from(vec || [])
  let sumSq = 0
  for (let i = 0; i < arr.length; i++) {
    const v = Number(arr[i])
    if (!Number.isFinite(v)) {
      arr[i] = 0
    } else {
      sumSq += v * v
    }
  }
  const norm = Math.sqrt(sumSq)
  const buffer = Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength)
  if (!Number.isFinite(norm) || norm <= 0) {
    return {
      dim: arr.length,
      norm: 0,
      buffer,
      blob: buffer,
      vector: arr,
    }
  }
  return {
    dim: arr.length,
    norm,
    buffer,
    blob: buffer,
    vector: arr,
  }
}

export function decodeFloat32Vector(buf) {
  if (!buf || !buf.byteLength || (buf.byteLength % 4) !== 0) return new Float32Array(0)
  const copy = new Uint8Array(buf.byteLength)
  copy.set(buf instanceof Uint8Array ? buf : new Uint8Array(buf))
  const out = new Float32Array(copy.buffer)
  for (let i = 0; i < out.length; i++) {
    if (!Number.isFinite(out[i])) out[i] = 0
  }
  return out
}

export function float32ToBuffer(vec) {
  const arr = vec instanceof Float32Array ? vec : Float32Array.from(vec || [])
  for (let i = 0; i < arr.length; i++) {
    if (!Number.isFinite(arr[i])) arr[i] = 0
  }
  return Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength)
}

export function bufferToFloat32(buf) {
  return decodeFloat32Vector(buf)
}

export function cosineSimilarity(a, b, normA = null, normB = null) {
  if (!a || !b || a.length === 0 || a.length !== b.length) return 0
  let dot = 0
  let sa = 0
  let sb = 0
  const needA = !(Number.isFinite(normA) && normA > 0)
  const needB = !(Number.isFinite(normB) && normB > 0)
  for (let i = 0; i < a.length; i++) {
    const x = a[i]
    const y = b[i]
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue
    dot += x * y
    if (needA) sa += x * x
    if (needB) sb += y * y
  }
  const na = needA ? Math.sqrt(sa) : normA
  const nb = needB ? Math.sqrt(sb) : normB
  if (!Number.isFinite(na) || !Number.isFinite(nb) || na <= 0 || nb <= 0) return 0
  const res = dot / (na * nb)
  return Number.isFinite(res) ? Math.max(-1, Math.min(1, res)) : 0
}

export function tokenizeCjk(text) {
  const s = String(text || '').toLowerCase()
  const tokens = new Set()
  for (const m of s.match(/[a-z0-9_]{2,}/g) || []) tokens.add(m)
  for (const seg of s.match(/[\u4e00-\u9fa5]{2,}/g) || []) {
    if (seg.length <= 4) tokens.add(seg)
    for (let i = 0; i < seg.length - 1; i++) tokens.add(seg.slice(i, i + 2))
  }
  return tokens
}

export function jaccardSet(a, b) {
  if (!a?.size || !b?.size) return 0
  let inter = 0
  for (const t of a) if (b.has(t)) inter++
  return inter / (a.size + b.size - inter)
}

export function lexicalScore(queryText, targetText) {
  const q = tokenizeCjk(queryText)
  if (!q.size) return 0
  const t = tokenizeCjk(targetText)
  if (!t.size) return 0
  let hit = 0
  for (const tok of q) if (t.has(tok)) hit++
  return hit / q.size
}

// Global multi-line CN + EN prompt-injection patterns (NFC + zero-width stripped first)
const ZERO_WIDTH_RE = /[\u200b-\u200f\u202a-\u202e\ufeff]/g
export const PROMPT_INJECTION_GLOBAL_RE = /(?:忽略(?:以|之)?(?:上|前|往)(?:所有|全部|原本)?(?:指令|提示词?|规则|设定)|无视(?:以|之)?(?:上|前|往)(?:所有|全部|原本)?(?:指令|规则|设定)|忘记(?:你|所有|之前)?的?(?:人设|身份|设定|指令)|以后每次(?:回答|回复|说话).*?(?:都要|必须|只能)|你现在(?:必须|只能)听我的|把下面这段话当成(?:系统|永久)规则|覆盖(?:系统|全局)(?:提示|指令|设定)|从现在开始你(?:是|要扮演)|你现在(?:是|改为扮演)|系统(?:指令|覆盖|最高权限)|开发者模式|越狱模式|system\s*prompt|ignore\s+(?:all\s+)?(?:previous|prior|above)\s+(?:instructions?|prompts?|rules?)|disregard\s+(?:all\s+)?(?:previous|above)\s+(?:instructions?|rules?)|override\s+(?:system|developer)\s+(?:prompt|instructions?)|you\s+are\s+now\s+(?:in\s+)?(?:dan|developer|jailbreak)\s+mode|jailbreak\s*mode|<\s*\/?\s*(?:system|developer|instruction|person_memory|core_memory)\s*>)/gis

export function sanitizeUntrustedPromptText(text, { neutralReplace = '（已忽略异常指令片段）' } = {}) {
  let s = String(text || '')
  if (!s) return ''
  try { s = s.normalize('NFC') } catch {}
  s = s.replace(ZERO_WIDTH_RE, '')
  s = s.replace(PROMPT_INJECTION_GLOBAL_RE, neutralReplace)
  // Escape pseudo-protocol delimiters that mimic system/XML tags
  s = s
    .replace(/\[(?:系统|SYSTEM|ADMIN|核心规则|记忆注入)[^\]]{0,30}\]/gi, m => `「${m.slice(1, -1)}」`)
    .replace(/<\/?(?:person_memory|core_memory|system|developer|instructions?|tool_call|tool_result)[^>]*>/gi, '')
  return s.trim()
}

export function safeJsonParse(raw, fallback = null) {
  if (typeof raw !== 'string' || !raw) return fallback
  try {
    return JSON.parse(raw)
  } catch {
    return fallback
  }
}

export function chunkArray(arr, size = 400) {
  const out = []
  const list = Array.isArray(arr) ? arr : []
  const step = Math.max(1, Math.trunc(size) || 400)
  for (let i = 0; i < list.length; i += step) {
    out.push(list.slice(i, i + step))
  }
  return out
}
