import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { existsSync, realpathSync } from 'node:fs'
import { resolve, relative, sep, basename } from 'node:path'

const NATIVE_FETCH = globalThis.fetch
const SENSITIVE_NAME_RE = /(?:(?:^|\/)(?:\.env(?:\..+)?|\.secrets(?:\/|$)|\.ssh(?:\/|$)|\.git(?:\/|$)|id_rsa|id_ed25519|authorized_keys|shadow|passwd|token|secret|cookie|private[_-]?key)|(?:\.sqlite(?:-wal|-shm)?|\.pem|\.key)$)/i

function isPrivateIpv4(ip) {
  const parts = String(ip || '').split('.').map(Number)
  if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return true
  const [a, b] = parts
  if (a === 0 || a === 10 || a === 127) return true
  if (a === 169 && b === 254) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 168) return true
  if (a === 100 && b >= 64 && b <= 127) return true
  if (a === 198 && (b === 18 || b === 19)) return true
  if (a >= 224) return true // multicast / reserved
  return false
}

function expandIpv6MappedIpv4(low) {
  // Handle ::ffff:a.b.c.d or ::ffff:xxxx:yyyy
  const mDot = /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(low)
  if (mDot) return mDot[1]
  const mHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(low)
  if (mHex) {
    const hi = parseInt(mHex[1], 16)
    const lo = parseInt(mHex[2], 16)
    return `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`
  }
  return null
}

/**
 * Checks if an IPv4 or IPv6 address is private, loopback, link-local, multicast,
 * or reserved. Properly allows valid global-unicast IPv6 addresses!
 */
export function isPrivateIp(ip) {
  const raw = String(ip || '').trim().replace(/^\[|\]$/g, '').split('%')[0].toLowerCase()
  if (!raw) return true
  const kind = isIP(raw)
  if (kind === 4) return isPrivateIpv4(raw)
  if (kind === 6) {
    const mappedV4 = expandIpv6MappedIpv4(raw)
    if (mappedV4) return isPrivateIpv4(mappedV4)
    if (raw === '::' || raw === '::1') return true
    // Normalize leading group (e.g. 0:0:0:0:0:0:0:1)
    const groups = raw.split(':')
    if (groups.every(g => g === '' || /^0+$/.test(g))) return true
    const nonEmpty = groups.filter(Boolean)
    if (nonEmpty.length === 1 && /^0*1$/.test(nonEmpty[0]) && raw.endsWith(':1')) return true
    const first = parseInt(groups[0] || '0', 16)
    if (Number.isNaN(first)) return true
    // fc00::/7 unique local, fe80::/10 link-local, fec0::/10 site-local, ff00::/8 multicast, 0000::/8
    if ((first & 0xfe00) === 0xfc00) return true
    if ((first & 0xffc0) === 0xfe80) return true
    if ((first & 0xffc0) === 0xfec0) return true
    if ((first & 0xff00) === 0xff00) return true
    if (first === 0 && !raw.startsWith('::ffff:')) return true
    // 2001:db8::/32 documentation
    if (first === 0x2001 && parseInt(groups[1] || '0', 16) === 0x0db8) return true
    return false
  }
  return true
}

export function isPrivateOrLocalHost(hostname) {
  const h = String(hostname || '').trim().replace(/^\[|\]$/g, '').toLowerCase()
  if (!h) return true
  if (
    h === 'localhost'
    || h === '0.0.0.0'
    || h.endsWith('.localhost')
    || h.endsWith('.local')
    || h.endsWith('.internal')
  ) return true
  if (isIP(h)) return isPrivateIp(h)
  // Reject integer/hex/octal obfuscated IPv4 hostnames like 2130706433 or 0x7f000001
  if (/^(?:0x[0-9a-f]+|0[0-7]+|\d+)$/i.test(h)) return true
  return false
}

export function isLocalhostUrl(urlStr) {
  try {
    const u = new URL(String(urlStr || '').trim())
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false
    const h = u.hostname.replace(/^\[|\]$/g, '').toLowerCase()
    return h === '127.0.0.1' || h === 'localhost' || h === '::1'
  } catch {
    return false
  }
}

export async function assertSafePublicUrl(rawUrl, { httpsOnly = false, allowedHostSuffixes = null, skipDnsIfMocked = false } = {}) {
  const u = new URL(String(rawUrl || '').trim())
  if (httpsOnly ? u.protocol !== 'https:' : (u.protocol !== 'http:' && u.protocol !== 'https:')) {
    throw new Error(`仅允许 http/https 协议: ${u.protocol}`)
  }
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (!host) throw new Error('无效主机名')
  if (Array.isArray(allowedHostSuffixes) && allowedHostSuffixes.length) {
    const okHost = allowedHostSuffixes.some(sfx => {
      const s = String(sfx || '').toLowerCase().replace(/^\./, '')
      return host === s || host.endsWith('.' + s)
    })
    if (!okHost) throw new Error(`域名不在允许白名单: ${host}`)
  }
  if (isPrivateOrLocalHost(host)) throw new Error(`禁止访问本机或内网（私有或回环）地址: ${host}`)
  if (!isIP(host)) {
    try {
      const records = await lookup(host, { all: true })
      if (!records.length || records.some(r => isPrivateIp(r.address))) {
        throw new Error(`目标域名解析到内网地址: ${host}`)
      }
    } catch (err) {
      if (skipDnsIfMocked && (err?.code === 'ENOTFOUND' || err?.code === 'EAI_AGAIN' || err?.code === 'EAI_NONAME')) {
        return u
      }
      throw err
    }
  }
  return u
}

/**
 * Validates configurable service/provider endpoints (LLM, Embedding, TTS, Vision, GengWiki, Laya).
 * Allows localhost/127.0.0.1/::1 when allowLocalhost=true, blocks cloud metadata & invalid schemes.
 */
export function assertSafeProviderUrl(rawUrl, { allowLocalhost = true, allowPrivateLan = true } = {}) {
  const u = new URL(String(rawUrl || '').trim())
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error(`不允许的协议: ${u.protocol}`)
  }
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (!host) throw new Error('无效主机名')
  // Always block cloud metadata endpoints (AWS/GCP/Azure/Alibaba IMDS)
  if (
    host === '169.254.169.254'
    || host === '100.100.100.200'
    || host === 'metadata.google.internal'
    || host.startsWith('fd00:ec2::')
  ) {
    throw new Error(`禁止访问云元数据地址: ${host}`)
  }
  const local = host === 'localhost' || host === '127.0.0.1' || host === '::1'
  if (local) {
    if (!allowLocalhost) throw new Error(`禁止访问本机地址: ${host}`)
    return u
  }
  if (!allowPrivateLan && isPrivateOrLocalHost(host)) {
    throw new Error(`禁止访问内网地址: ${host}`)
  }
  return u
}

export async function readResponseBufferLimited(res, maxBytes = 8 * 1024 * 1024) {
  const cl = Number(res.headers?.get?.('content-length') || 0)
  if (cl > 0 && cl > maxBytes) {
    try { await res.body?.cancel?.() } catch {}
    throw new Error(`响应体超过上限 (${cl} > ${maxBytes})`)
  }
  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader()
    const chunks = []
    let total = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (!value) continue
        total += value.byteLength
        if (total > maxBytes) {
          try { await reader.cancel() } catch {}
          throw new Error(`响应体超过上限 (>${maxBytes} 字节)`)
        }
        chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength))
      }
      return Buffer.concat(chunks, total)
    } finally {
      try { reader.releaseLock() } catch {}
    }
  }
  const buf = Buffer.from(await res.arrayBuffer())
  if (buf.length > maxBytes) throw new Error(`响应体超过上限 (${buf.length} > ${maxBytes})`)
  return buf
}

export async function readResponseTextLimited(res, maxBytes = 2 * 1024 * 1024) {
  const buf = await readResponseBufferLimited(res, maxBytes)
  return buf.toString('utf8')
}

/**
 * SSRF-hardened fetch with hop-by-hop manual redirect validation & timeout.
 */
export async function safeFetch(rawUrl, opts = {}) {
  const {
    fetcher = fetch,
    timeoutMs = 12000,
    maxRedirects = 3,
    httpsOnly = false,
    allowedHostSuffixes = null,
    allowPrivate = false,
    headers = {},
    method = 'GET',
    body = undefined,
    stripAuthOnCrossHost = true,
  } = opts

  let curUrl = String(rawUrl || '').trim()
  let curHeaders = { ...headers }
  let initialOrigin = ''

  const isMockedFetcher = fetcher !== NATIVE_FETCH

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const parsed = allowPrivate
      ? assertSafeProviderUrl(curUrl)
      : await assertSafePublicUrl(curUrl, { httpsOnly, allowedHostSuffixes, skipDnsIfMocked: isMockedFetcher })
    if (!initialOrigin) initialOrigin = parsed.origin
    if (stripAuthOnCrossHost && parsed.origin !== initialOrigin) {
      for (const k of Object.keys(curHeaders)) {
        if (/^(?:authorization|cookie|x-api-key|xi-api-key|x-qw-api-key)$/i.test(k)) {
          delete curHeaders[k]
        }
      }
    }

    const res = await fetcher(parsed.toString(), {
      method,
      headers: curHeaders,
      body,
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    })

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers?.get?.('location')
      try { await res.body?.cancel?.() } catch {}
      if (!loc || hop >= maxRedirects) {
        throw new Error(`重定向过多或缺少 Location (HTTP ${res.status})`)
      }
      curUrl = new URL(loc, parsed).toString()
      continue
    }
    return res
  }
  throw new Error('重定向超出上限')
}

/**
 * Validates that a local file path resides within one of the allowed root directories,
 * resolving symlinks to prevent traversal and optionally rejecting sensitive files.
 */
export function assertSafeLocalPath(rawPath, allowedRoots = [], {
  mustExist = false,
  denySensitive = true,
  allowDir = false,
} = {}) {
  const input = String(rawPath || '').trim()
  if (!input || input.includes('\0')) throw new Error('文件路径非法')
  const abs = resolve(input)
  const effective = (existsSync(abs)) ? (() => { try { return realpathSync(abs) } catch { return abs } })() : abs
  if (mustExist && !existsSync(effective)) throw new Error(`文件不存在: ${basename(abs)}`)

  const roots = (Array.isArray(allowedRoots) ? allowedRoots : [allowedRoots])
    .filter(Boolean)
    .map(r => {
      const ar = resolve(String(r))
      try { return existsSync(ar) ? realpathSync(ar) : ar } catch { return ar }
    })

  if (roots.length > 0) {
    const inside = roots.some(root => {
      const rel = relative(root, effective)
      if (!rel) return allowDir
      return !rel.startsWith('..') && !rel.startsWith(sep) && rel !== '..'
    })
    if (!inside) {
      throw new Error('路径超出允许目录白名单，已拦截')
    }
  }

  if (denySensitive) {
    const norm = effective.replace(/\\/g, '/')
    if (SENSITIVE_NAME_RE.test(norm)) {
      throw new Error('敏感文件路径已拦截')
    }
  }
  return effective
}

export function sanitizeFileName(raw, fallback = 'file') {
  const cleaned = String(raw || '')
    .replace(/[\x00-\x1f\\/:*?"<>|]+/g, '_')
    .replace(/\.{2,}/g, '_')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 80)
  return cleaned || fallback
}

/**
 * Safe HTML/XML entity decoder:
 * - Numeric entities guarded to valid Unicode scalar range [0..0x10FFFF]
 * - &amp; decoded LAST to prevent double-unescaping
 */
export function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&#(\d+);/g, (_, d) => {
      const cp = Number.parseInt(d, 10)
      return Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ''
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => {
      const cp = Number.parseInt(h, 16)
      return Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ''
    })
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
}
