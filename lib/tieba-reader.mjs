import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { shanghaiNow } from './store.mjs'
import { assertSafeLocalPath, decodeHtmlEntities } from './shared/net-safe.mjs'
import { detectImageMediaType } from './onebot.mjs'

const TIEBA_HOST = 'https://tieba.baidu.com'
const TIEBA_APP = 'https://tiebac.baidu.com'
const MOBILE_UA = 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36'
const PC_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'

export function appSignature(params) {
  return createHash('md5')
    .update(Object.keys(params).sort().map(k => `${k}=${params[k]}`).join('') + 'tiebaclient!!!')
    .digest('hex')
}

function pcSignature(params) {
  return createHash('md5')
    .update(Object.keys(params).filter(k => k !== 'sign' && k !== 'sig').sort().map(k => `${k}=${params[k]}`).join('') + '36770b1f34c9bbf2e7d1a99d2b82fa9e')
    .digest('hex')
}

function decodeHtml(value) {
  return decodeHtmlEntities(
    String(value ?? '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, '')
  )
}

function pbVarint(input) {
  let value = BigInt(input)
  const bytes = []
  while (value > 127n) {
    bytes.push(Number(value & 127n) | 128)
    value >>= 7n
  }
  bytes.push(Number(value))
  return Buffer.from(bytes)
}
const pbInt = (field, value) => Buffer.concat([pbVarint(field * 8), pbVarint(value)])
const pbBytes = (field, value) => Buffer.concat([pbVarint(field * 8 + 2), pbVarint(value.length), Buffer.from(value)])
const pbString = (field, value) => pbBytes(field, Buffer.from(String(value)))

function pbFields(input) {
  const bytes = Buffer.from(input)
  const rows = []
  let pos = 0
  const readVarint = () => {
    let val = 0n
    for (let i = 0; i < 10; i++) {
      if (pos >= bytes.length) throw new Error('protobuf 响应截断')
      const b = bytes[pos++]
      val |= BigInt(b & 127) << BigInt(i * 7)
      if (!(b & 128)) return val
    }
    throw new Error('protobuf 整数无效')
  }
  while (pos < bytes.length) {
    const tag = readVarint()
    const field = Number(tag >> 3n)
    const wire = Number(tag & 7n)
    if (wire === 0) {
      rows.push({ field, wire, value: readVarint() })
    } else if (wire === 2) {
      const size = Number(readVarint())
      if (pos + size > bytes.length) throw new Error('protobuf 响应截断')
      rows.push({ field, wire, bytes: bytes.subarray(pos, pos + size) })
      pos += size
    } else if (wire === 1) {
      pos += 8
    } else if (wire === 5) {
      pos += 4
    } else {
      break
    }
  }
  return rows
}

const utf8 = bytes => new TextDecoder('utf-8', { fatal: false }).decode(bytes)
const commonPb = (version = '12.64.1.1', bduss = '') => Buffer.concat([
  pbInt(1, 2),
  pbString(2, version),
  ...(bduss ? [pbString(10, bduss)] : []),
])

function encodePageRequest({ threadId, page = 1, limit = 20, sort = 0, bduss = '' }) {
  return pbBytes(1, Buffer.concat([
    pbBytes(25, commonPb('12.64.1.1', bduss)),
    pbInt(4, threadId),
    pbInt(5, 0),
    pbInt(6, sort),
    pbInt(13, limit),
    pbInt(18, page),
    pbInt(8, 0),
    pbInt(9, 0),
    pbInt(74, 1),
  ]))
}

function encodeSubRequest({ threadId, postId, page = 1, bduss = '' }) {
  return pbBytes(1, Buffer.concat([
    pbInt(1, threadId),
    pbInt(2, postId),
    pbInt(4, page),
    pbBytes(9, commonPb('22.12.1.0', bduss)),
  ]))
}

export function parseContentParts(partBuffers) {
  const texts = []
  const images = []
  for (const buf of partBuffers) {
    const rows = pbFields(buf)
    const type = Number(rows.find(r => r.field === 1)?.value ?? 0n)
    const text = rows.filter(r => r.field === 2 && r.bytes).map(r => utf8(r.bytes)).join('')
    const c = rows.find(r => r.field === 11 && r.bytes)?.bytes
    if (type === 2) {
      const em = c ? utf8(c) : text
      if (em) texts.push(`[表情:${em}]`)
    } else if (type === 3) {
      // 贴吧图片 URL 字段随版本变化：新版在 25（原图）/9/8/36，旧版在 4
      const urlBytes = [25, 9, 8, 36, 4]
        .map(field => rows.find(r => r.field === field && r.bytes)?.bytes)
        .find(Boolean)
      const url = urlBytes ? utf8(urlBytes).trim() : ''
      if (/^https?:\/\//.test(url)) images.push(url)
    } else if (text) {
      texts.push(text)
    }
  }
  return { text: texts.join('').trim(), images }
}

function parseUserMap(dataFields) {
  const users = new Map()
  for (const row of dataFields) {
    if (row.field === 13 && row.bytes) {
      let uid = '', name = '', nameShow = ''
      for (const f of pbFields(row.bytes)) {
        if (f.field === 2 && f.value !== undefined) uid = f.value.toString()
        else if (f.field === 3 && f.bytes) name = utf8(f.bytes)
        else if (f.field === 4 && f.bytes) nameShow = utf8(f.bytes)
      }
      if (uid) {
        const cleanName = String(name || '').trim()
        const cleanShow = String(nameShow || '').trim()
        users.set(uid, {
          uid,
          name: cleanName,
          nickname: cleanShow || cleanName || uid,
          display: cleanShow || cleanName || uid,
        })
      }
    }
  }
  return users
}

const COLLOQUIAL_AT_RE = /^(?:我|你|他|她|它|咱|咱们|大家|所有人|全体|楼主|层主|吧主|小吧|楼上|楼下|一下|个|某人)(?:[^A-Za-z0-9_]|$)/
const MOJIBAKE_TIEBA_RE = /(?:璐村惂鐢ㄦ埛|馃[\u4e00-\u9fff])/

function normalizeUserMatchKey(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[\s_\-·.。、]+/g, '')
}

export function extractTiebaThreadId(input) {
  const s = String(input ?? '').trim()
  if (/^[1-9]\d{4,20}$/.test(s)) return s
  const m = /(?:tieba\.baidu\.com\/p\/|\/p\/|[?&]kz=)([1-9]\d{4,20})/.exec(s)
  return m ? m[1] : ''
}

export function normalizeBarName(input) {
  return String(input ?? '').trim().replace(/吧$/, '').trim()
}

export function extractCookieField(cookie, key) {
  const re = new RegExp(`(?:^|;\\s*)${key}=([^;]+)`, 'i')
  return re.exec(String(cookie || ''))?.[1] || ''
}

export function assertCleanTiebaBody(text, { allowEmpty = false } = {}) {
  let body = String(text ?? '')
    // 贴吧不支持 QQ 气泡分段标记与字面“（换行）”动作提示：清理时保留空格，绝不吞字粘连
    .replace(/^(?:[ \t]*[‹›<>]split[‹›<>][ \t]*\r?\n?)+|(?:[ \t]*\r?\n?[‹›<>]split[‹›<>][ \t]*)+$/gi, '')
    .replace(/\r?\n[ \t]*[‹›<>]split[‹›<>][ \t]*\r?\n/gi, '\n')
    .replace(/[ \t]*[‹›<>]split[‹›<>][ \t]*/gi, ' ')
    .replace(/[ \t]*[（(\[【]\s*(?:换行|分段|回车|另起一行)\s*[）)\]】][ \t]*/gi, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
  if (!body) {
    if (allowEmpty) return ''
    throw new Error('发表正文不能为空')
  }
  if (/<\/?pc_[a-z0-9_:-]+/i.test(body)) throw new Error('正文包含内部控制标签，已拦截发表')
  if (/\bimage_emoticon\d*\b/i.test(body)) throw new Error('正文包含未渲染的贴吧内部表情标记，已拦截发表')
  return body
}

function classifySampleCategory(text) {
  if (/(?:求助|请问|咋办|怎么办|求推荐|大佬帮看|有没有懂的|报错|配置)/.test(text)) return 'help'
  if (/(?:笑死|绷不住|抽象|离谱|逆天|哈哈|乐子|典|急了)/.test(text)) return 'joke'
  return 'chat'
}

export class TiebaReader {
  constructor({ store = null, memoryAdapter = null, fetcher = globalThis.fetch, now = () => Date.now() } = {}) {
    this.store = store
    this.memoryAdapter = memoryAdapter
    this.fetcher = fetcher
    this.now = now
    this.authCache = { at: 0, data: null }
    this.forumIdCache = new Map()
    this.backoffUntil = 0
    this.backoffReason = ''
    this.inboxInitialized = false
    this._submittingMainThreads = new Set()
    this.qrSession = null
    this.knownUsers = new Map() // key(uid || name || nickname) -> { uid, name, nickname, updated_at }
    this.panelVerifyCache = new Map() // un -> { ok, name, nickname, at }
    this._lastKnownUsersPersistAt = 0
    this._hydrateKnownUsers()
  }

  _hydrateKnownUsers() {
    try {
      const saved = this.store?.getKv?.('tieba_known_users_v1', null)
      if (!Array.isArray(saved)) return
      for (const u of saved) {
        if (!u || (!u.name && !u.nickname)) continue
        const key = String(u.uid || u.name || u.nickname)
        this.knownUsers.set(key, {
          uid: String(u.uid || ''),
          name: String(u.name || '').trim(),
          nickname: String(u.nickname || u.name || '').trim(),
          updated_at: Number(u.updated_at || 0),
        })
      }
    } catch {}
  }

  _persistKnownUsers() {
    try {
      if (!this.store?.setKv) return
      const rows = [...this.knownUsers.values()]
        .sort((a, b) => (b.updated_at || 0) - (a.updated_at || 0))
        .slice(0, 300)
      this.store.setKv('tieba_known_users_v1', rows)
    } catch {}
  }

  rememberKnownUsers(list = [], { persist = true } = {}) {
    let changed = false
    const nowMs = this.now()
    for (const raw of list) {
      if (!raw) continue
      const uid = String(raw.uid || raw.author_uid || '').trim()
      const name = String(raw.name ?? raw.author_username ?? '').trim()
      const nickname = String(raw.nickname || raw.author || raw.name_show || name || '').trim()
      if (!nickname || nickname === '未知用户' || nickname === uid) continue
      const key = uid || name || nickname
      const prev = this.knownUsers.get(key)
      if (!prev || prev.name !== name || prev.nickname !== nickname || (nowMs - (prev.updated_at || 0)) > 600000) {
        this.knownUsers.set(key, {
          uid: uid || prev?.uid || '',
          name: name || prev?.name || '',
          nickname: nickname || prev?.nickname || name,
          updated_at: nowMs,
        })
        changed = true
      }
    }
    if (this.knownUsers.size > 360) {
      const sorted = [...this.knownUsers.entries()].sort((a, b) => (b[1].updated_at || 0) - (a[1].updated_at || 0)).slice(0, 300)
      this.knownUsers = new Map(sorted)
      changed = true
    }
    if (changed && persist && (nowMs - this._lastKnownUsersPersistAt >= 10000 || this._lastKnownUsersPersistAt === 0)) {
      this._lastKnownUsersPersistAt = nowMs
      this._persistKnownUsers()
    }
  }

  async _verifyPanelUsername(un) {
    const clean = String(un || '').trim()
    if (!clean || clean.length > 32) return null
    const cached = this.panelVerifyCache.get(clean)
    if (cached && (this.now() - cached.at) < 30 * 60000) return cached.data
    try {
      const res = await this.fetcher(`${TIEBA_HOST}/home/get/panel?ie=utf-8&un=${encodeURIComponent(clean)}`, {
        headers: {
          'User-Agent': PC_UA,
          ...(this._cookie() ? { Cookie: this._cookie() } : {}),
        },
        signal: AbortSignal.timeout(4000),
      })
      if (!res.ok) return null
      const json = await res.json().catch(() => null)
      const d = json?.no === 0 ? json?.data : null
      const name = String(d?.name || '').trim()
      const show = String(d?.show_nickname || d?.name_show || name).trim()
      const valid = Boolean(name && !MOJIBAKE_TIEBA_RE.test(show) && !MOJIBAKE_TIEBA_RE.test(name))
      const data = valid ? { name, nickname: show } : null
      this.panelVerifyCache.set(clean, { data, at: this.now() })
      if (this.panelVerifyCache.size > 200) {
        this.panelVerifyCache.delete(this.panelVerifyCache.keys().next().value)
      }
      if (data) this.rememberKnownUsers([data])
      return data
    } catch {
      return null
    }
  }

  async resolveMentionTarget(rawToken, { threadUsers = [], verifyRemote = true } = {}) {
    const token = String(rawToken || '').trim().replace(/^@+/, '')
    if (!token) return { kind: 'ignore', replacement: '' }
    // 1. 口语虚指（@我/@我来看/@你/@楼主 等）绝不召唤贴吧陌生路人
    if (COLLOQUIAL_AT_RE.test(token)) {
      return { kind: 'colloquial', replacement: `艾特${token}` }
    }

    // 2. 在当前帖子参与者 + 本地已知贴吧熟人表中精确/模糊/前缀匹配
    const pool = []
    const seenKeys = new Set()
    const pushCand = (u) => {
      if (!u) return
      const k = `${u.uid || ''}|${u.name || ''}|${u.nickname || ''}`
      if (seenKeys.has(k)) return
      seenKeys.add(k)
      pool.push(u)
    }
    for (const u of threadUsers) pushCand(u)
    for (const u of [...this.knownUsers.values()].sort((a, b) => (b.updated_at || 0) - (a.updated_at || 0))) {
      pushCand(u)
    }

    const tokenNorm = normalizeUserMatchKey(token)
    // 2a. 精确（忽略大小写/下划线）匹配
    const exact = pool.find(u => {
      const k1 = normalizeUserMatchKey(u.nickname)
      const k2 = normalizeUserMatchKey(u.name)
      return (k1 && k1 === tokenNorm) || (k2 && k2 === tokenNorm)
    })
    if (exact) {
      if (exact.name) {
        return { kind: 'mention', handle: exact.name, displayName: exact.nickname || exact.name, tail: '' }
      }
      return { kind: 'no_handle', displayName: exact.nickname, replacement: exact.nickname }
    }

    // 2b. 前缀匹配（防止写成「@dsh静心来看」漏空格时粘连后缀文字）
    let bestPrefix = null
    let bestLen = 0
    for (const u of pool) {
      for (const alias of [u.nickname, u.name]) {
        const cleanAlias = String(alias || '').trim()
        if (cleanAlias.length < 2) continue
        const aliasNorm = normalizeUserMatchKey(cleanAlias)
        if (!aliasNorm || aliasNorm.length < 2) continue
        // 原始大小写/下划线宽容前缀匹配
        const escaped = cleanAlias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[\s_-]+/g, '[\\s_-]*')
        const m = new RegExp(`^(${escaped})(.*)$`, 'i').exec(token)
        if (m && aliasNorm.length > bestLen) {
          bestLen = aliasNorm.length
          bestPrefix = { user: u, tail: m[2] || '' }
        }
      }
    }
    if (bestPrefix) {
      const { user, tail } = bestPrefix
      if (user.name) {
        return { kind: 'mention', handle: user.name, displayName: user.nickname || user.name, tail }
      }
      return { kind: 'no_handle', displayName: user.nickname, replacement: `${user.nickname}${tail}` }
    }

    // 3. 远程精确核验（支持直接写贴吧账号名，如首次见到但尚未读帖的 @DSH_静心）
    if (verifyRemote) {
      const verified = await this._verifyPanelUsername(token)
      if (verified?.name) {
        return { kind: 'mention', handle: verified.name, displayName: verified.nickname || verified.name, tail: '' }
      }
    }

    return { kind: 'unverified', replacement: `艾特${token}` }
  }

  /**
   * 规范化贴吧正文中的所有 @ 艾特，并支持显式 mentions 目标数组：
   * - 合法已知/已验用户 → 转为 `@真实唯一账号名 `（强制尾随半角空格，触发贴吧真蓝链与 atme 提醒）
   * - 口语虚指（@我/@你/@楼主 等）或无法验证的路人 → 安全转为「艾特...」不误召唤陌生人
   */
  async normalizeTiebaMentions(body, { mentions = [], threadUsers = [], verifyRemote = true } = {}) {
    const rawText = String(body || '')
    const resolvedMentions = []
    const blockedMentions = []

    const atRe = /(?<![A-Za-z0-9._-])@([^\s@，。！？,!?；;：:（）()\[\]【】"'“”‘’]+)/g
    const matches = [...rawText.matchAll(atRe)]
    let out = rawText
    if (matches.length) {
      let cursor = 0
      const parts = []
      for (const m of matches) {
        const idx = m.index ?? 0
        const full = m[0]
        const tok = m[1]
        parts.push(rawText.slice(cursor, idx))
        const res = await this.resolveMentionTarget(tok, { threadUsers, verifyRemote })
        const nextChar = rawText[idx + full.length] || ''
        if (res.kind === 'mention') {
          resolvedMentions.push({ input: tok, handle: res.handle, displayName: res.displayName })
          const tail = res.tail || ''
          // 贴吧协议要求 @用户名 后必须紧跟一个半角空格，防止与正文粘连
          const needSpace = tail ? ' ' : (nextChar === ' ' ? '' : ' ')
          parts.push(`@${res.handle}${needSpace}${tail}`)
        } else {
          blockedMentions.push({ input: tok, kind: res.kind })
          parts.push(res.replacement)
        }
        cursor = idx + full.length
      }
      parts.push(rawText.slice(cursor))
      out = parts.join('')
    }

    // 处理显式 mentions 参数（如 mentions: ['dsh静心']）
    const explicitList = Array.isArray(mentions) ? mentions : (mentions ? [mentions] : [])
    const prefixHandles = []
    for (const target of explicitList) {
      const clean = String(target || '').trim().replace(/^@+/, '')
      if (!clean) continue
      const res = await this.resolveMentionTarget(clean, { threadUsers, verifyRemote })
      if (res.kind === 'mention') {
        resolvedMentions.push({ input: clean, handle: res.handle, displayName: res.displayName })
        if (!out.includes(`@${res.handle}`)) {
          prefixHandles.push(`@${res.handle}`)
        }
      } else {
        blockedMentions.push({ input: clean, kind: res.kind })
      }
    }
    if (prefixHandles.length) {
      out = `${prefixHandles.join(' ')} ${out.trimStart()}`
    }

    out = out.replace(/[ \t]{2,}/g, ' ').trim()
    // 若结尾正好是 @用户名，保留尾随空格以符合贴吧解析要求（trim 后补回）
    if (resolvedMentions.length && /@[^\s]+$/.test(out)) {
      out = `${out} `
    }
    return { text: out, resolvedMentions, blockedMentions }
  }

  _cookie() {
    const raw = String(this.store?.getTiebaCookie?.() || '').replace(/[\r\n]/g, '')
    if (!raw) return ''
    return raw
      .split(';')
      .map(s => s.trim())
      .filter(s => /^[A-Za-z0-9_.-]+=[^;\r\n]+$/.test(s) && !/=undefined$/i.test(s))
      .join('; ')
  }

  _tiebaConfig() {
    return this.store?.getSettings?.().tieba || {
      enabled: true,
      bars: [],
      autonomous_reply_bars: [],
      proactive_post_bars: [],
      learning_bars: [],
      permissions: { reply: false, sub_reply: false, post: false, sign: true, inbox_monitor: false, bar_style_learning: true },
      limits: { hourly_write_limit: 6, min_write_interval_seconds: 120 },
    }
  }

  /** 准学白名单校验 */
  canLearnBar(bar) {
    const cfg = this._tiebaConfig()
    if (!cfg.enabled || cfg.permissions?.bar_style_learning === false) return false
    const clean = normalizeBarName(bar)
    return (cfg.learning_bars || []).map(normalizeBarName).includes(clean)
  }

  /** 准回帖白名单校验（严格硬约束，任何自动/手动/工具入口都不可绕过） */
  canReplyBar(bar) {
    const cfg = this._tiebaConfig()
    if (!cfg.enabled || cfg.permissions?.reply !== true) return { ok: false, reason: '贴吧回帖权限未开启' }
    const clean = normalizeBarName(bar)
    if (!(cfg.autonomous_reply_bars || []).map(normalizeBarName).includes(clean)) {
      return { ok: false, reason: `「${clean}吧」不在准回帖白名单中（已拦截，请在贴吧管理勾选并保存）` }
    }
    return { ok: true }
  }

  /** 准发新帖白名单校验 */
  canPostBar(bar) {
    const cfg = this._tiebaConfig()
    if (!cfg.enabled || cfg.permissions?.post !== true) return { ok: false, reason: '贴吧发新帖权限未开启' }
    const clean = normalizeBarName(bar)
    if (!(cfg.proactive_post_bars || []).map(normalizeBarName).includes(clean)) {
      return { ok: false, reason: `「${clean}吧」不在允许主动发新帖白名单中` }
    }
    return { ok: true }
  }

  /** 手机贴吧 / 百度 App 官方扫码自动登录（自动获取 BDUSS + STOKEN 并入库核验） */
  async startQrLogin() {
    const now = this.now()
    if (this.qrSession && this.qrSession.expiresAt > now && (now - this.qrSession.createdAt) < 2000 && ['waiting', 'scanned'].includes(this.qrSession.status)) {
      return {
        ok: true,
        login_id: this.qrSession.id,
        status: this.qrSession.status,
        qr_data_url: this.qrSession.qrDataUrl,
        message: this.qrSession.message,
        expires_at: this.qrSession.expiresAt,
      }
    }
    this.cancelQrLogin()
    const gid = randomUUID().toUpperCase()
    const qrMetaUrl = `https://passport.baidu.com/v2/api/getqrcode?lp=pc&qrloginfrom=pc&tpl=tb&gid=${encodeURIComponent(gid)}&apiver=v3&tt=${now}`
    const r1 = await this.fetcher(qrMetaUrl, {
      headers: { 'User-Agent': PC_UA, Referer: `${TIEBA_HOST}/` },
      signal: AbortSignal.timeout(10000),
    })
    const j1 = await r1.json().catch(() => null)
    if (!r1.ok || !j1 || Number(j1.errno) !== 0 || !j1.sign || !j1.imgurl) {
      throw new Error(`获取贴吧登录二维码失败 (errno=${j1?.errno ?? r1.status})`)
    }
    const rawImgUrl = String(j1.imgurl).startsWith('http') ? String(j1.imgurl) : `https://${j1.imgurl}`
    const parsedImg = new URL(rawImgUrl)
    if (parsedImg.protocol !== 'https:' || parsedImg.hostname !== 'passport.baidu.com') {
      throw new Error('二维码地址协议或域名校验失败')
    }
    const r2 = await this.fetcher(parsedImg.href, {
      headers: { 'User-Agent': PC_UA, Referer: `${TIEBA_HOST}/` },
      signal: AbortSignal.timeout(10000),
    })
    if (!r2.ok) throw new Error(`下载贴吧二维码图片失败 (HTTP ${r2.status})`)
    const imgBuf = Buffer.from(await r2.arrayBuffer())
    const mime = String(r2.headers?.get?.('content-type') || 'image/png').split(';')[0]
    const qrDataUrl = `data:${mime};base64,${imgBuf.toString('base64')}`

    const sess = {
      id: randomUUID(),
      sign: String(j1.sign),
      qrDataUrl,
      status: 'waiting',
      message: '请打开手机贴吧 App 或百度 App 扫一扫登录…',
      createdAt: now,
      expiresAt: now + 180000,
      auth: null,
      cancelled: false,
      abortController: new AbortController(),
    }
    this.qrSession = sess
    this._runQrPollLoop(sess).catch(() => {})
    return {
      ok: true,
      login_id: sess.id,
      status: sess.status,
      qr_data_url: sess.qrDataUrl,
      message: sess.message,
      expires_at: sess.expiresAt,
    }
  }

  async _runQrPollLoop(sess) {
    let consecutiveErrors = 0
    while (!sess.cancelled && this.qrSession === sess && sess.expiresAt > this.now() && ['waiting', 'scanned'].includes(sess.status)) {
      const roundAc = new AbortController()
      const onParentAbort = () => roundAc.abort()
      sess.abortController.signal.addEventListener('abort', onParentAbort, { once: true })
      const timer = setTimeout(() => roundAc.abort(), 28000)
      timer.unref?.()
      try {
        const url = `https://passport.baidu.com/channel/unicast?channel_id=${encodeURIComponent(sess.sign)}&tpl=tb&apiver=v3&tt=${this.now()}&callback=cb`
        const res = await this.fetcher(url, {
          headers: { 'User-Agent': PC_UA, Referer: `${TIEBA_HOST}/` },
          signal: roundAc.signal,
        })
        const raw = await res.text()
        consecutiveErrors = 0
        const jsonStr = raw.trim().replace(/^cb\s*\(/, '').replace(/\)\s*;?$/, '')
        let data = null
        try { data = JSON.parse(jsonStr) } catch {}
        if (!data) continue
        const errno = Number(data.errno)
        if (errno === 1) continue // 正常长轮询超时，继续等扫码
        if (errno === 2) {
          sess.status = 'expired'
          sess.message = '二维码已过期，请重新生成'
          break
        }
        if (errno === 0 && data.channel_v) {
          let cv = null
          try { cv = typeof data.channel_v === 'string' ? JSON.parse(data.channel_v) : data.channel_v } catch {}
          const st = Number(cv?.status)
          if (st === 1) {
            sess.status = 'scanned'
            sess.message = '已扫码，请在手机上点击确认登录…'
            continue
          }
          if (st === 2) {
            sess.status = 'expired'
            sess.message = '已在手机端取消登录'
            break
          }
          if (st === 0 && cv?.v) {
            sess.message = '确认成功，正在获取贴吧登录凭证…'
            const auth = await this._completeQrLogin(String(cv.v))
            sess.auth = auth
            sess.status = 'confirmed'
            sess.message = auth?.logged_in
              ? `扫码登录成功：${auth.name || auth.uid || '已登录'}`
              : (auth?.reason || '已写入 Cookie，请点击重新核验')
            break
          }
        }
      } catch (err) {
        if (sess.cancelled || sess.abortController.signal.aborted) break
        if (err?.name !== 'AbortError') {
          consecutiveErrors += 1
          if (consecutiveErrors >= 3) {
            sess.status = 'expired'
            sess.message = `扫码登录失败：${err?.message || err}`
            break
          }
          await new Promise(r => setTimeout(r, 1500))
        }
      } finally {
        clearTimeout(timer)
        sess.abortController.signal.removeEventListener('abort', onParentAbort)
      }
    }
    if (!sess.cancelled && ['waiting', 'scanned'].includes(sess.status) && sess.expiresAt <= this.now()) {
      sess.status = 'expired'
      sess.message = '二维码已过期，请重新生成'
    }
  }

  _collectSetCookies(res, jar) {
    const list = res?.headers?.getSetCookie?.() || []
    for (const ck of list) {
      const pair = String(ck || '').split(';', 1)[0]
      const eq = pair.indexOf('=')
      if (eq > 0) {
        const k = pair.slice(0, eq).trim()
        const v = pair.slice(eq + 1).trim()
        if (k && v && !/^deleted$/i.test(v)) jar[k] = v
      }
    }
  }

  async _completeQrLogin(tempV) {
    const now = this.now()
    const jar = {}
    const loginUrl = `https://passport.baidu.com/v3/login/main/qrbdusslogin?v=${now}&bduss=${encodeURIComponent(tempV)}&u=${encodeURIComponent(`${TIEBA_HOST}/index.html`)}&loginVersion=v4&qrcode=1&tpl=tb&apiver=v3&tt=${now}&alg=v1&time=${Math.floor(now / 1000)}`
    const r1 = await this.fetcher(loginUrl, {
      headers: { 'User-Agent': PC_UA, Referer: `${TIEBA_HOST}/` },
      redirect: 'manual',
      signal: AbortSignal.timeout(12000),
    })
    this._collectSetCookies(r1, jar)
    const rawText = await r1.text().catch(() => '')
    const parsed = (() => {
      try { return JSON.parse(rawText) } catch {}
      try {
        // 某些接口返回单引号 JS 对象风格，兜底用正则抽 bduss/stoken
        const bdussM = rawText.match(/["']bduss["']\s*:\s*["']([^"']+)["']/i)
        const ptokenM = rawText.match(/["']ptoken["']\s*:\s*["']([^"']+)["']/i)
        const tbStokenM = rawText.match(/tb#([A-Za-z0-9_-]+)/)
        return {
          code: 0,
          data: {
            session: {
              bduss: bdussM?.[1] || '',
              ptoken: ptokenM?.[1] || '',
              stokenList: tbStokenM ? [`tb#${tbStokenM[1]}`] : [],
            },
          },
        }
      } catch { return null }
    })()
    const sessData = parsed?.data?.session || parsed?.session || {}
    if (!jar.BDUSS && sessData.bduss) jar.BDUSS = String(sessData.bduss)
    if (!jar.PTOKEN && sessData.ptoken) jar.PTOKEN = String(sessData.ptoken)
    if (!jar.STOKEN && Array.isArray(sessData.stokenList)) {
      const tbEntry = sessData.stokenList.find(x => String(x || '').startsWith('tb#'))
      if (tbEntry) jar.STOKEN = String(tbEntry).slice(3)
    }

    // 若尚未拿到贴吧域 STOKEN，通过官方 auth 跳转与贴吧接口补齐
    if (jar.BDUSS && !jar.STOKEN) {
      const authUrls = [
        `https://passport.baidu.com/v3/login/api/auth/?tpl=tb&return_type=5&u=${encodeURIComponent(`${TIEBA_HOST}/`)}`,
        `${TIEBA_HOST}/f/user/json_userinfo`,
      ]
      for (const startUrl of authUrls) {
        if (jar.STOKEN) break
        let curUrl = startUrl
        for (let hop = 0; hop < 4 && curUrl; hop++) {
          try {
            const ckHeader = Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ')
            const rHop = await this.fetcher(curUrl, {
              headers: { 'User-Agent': PC_UA, Cookie: ckHeader, Referer: `${TIEBA_HOST}/` },
              redirect: 'manual',
              signal: AbortSignal.timeout(8000),
            })
            this._collectSetCookies(rHop, jar)
            try { await rHop.body?.cancel?.() } catch {}
            const loc = rHop.headers?.get?.('location')
            if (loc && rHop.status >= 300 && rHop.status < 400) {
              const nextU = new URL(loc, curUrl)
              if (nextU.protocol === 'https:' && (nextU.hostname.endsWith('.baidu.com') || nextU.hostname === 'baidu.com')) {
                curUrl = nextU.href
                continue
              }
            }
          } catch {}
          break
        }
      }
    }

    if (!jar.BDUSS) {
      throw new Error('扫码完成但未提取到 BDUSS，请重试或手动粘贴 Cookie')
    }
    const orderedKeys = ['BDUSS', 'STOKEN', 'PTOKEN', 'BAIDUID', 'PSTM', 'BIDUPSID']
    const cookieParts = []
    for (const k of orderedKeys) {
      if (jar[k]) cookieParts.push(`${k}=${jar[k]}`)
    }
    const cookieStr = cookieParts.join('; ')
    if (this.store?.setTiebaCookie) {
      this.store.setTiebaCookie(cookieStr)
    }
    return await this.verifyLogin({ force: true })
  }

  pollQrLogin(loginId = '') {
    const sess = this.qrSession
    if (!sess || (loginId && sess.id !== loginId)) {
      return { ok: false, status: 'expired', message: '登录会话已失效，请重新生成二维码' }
    }
    if (sess.expiresAt <= this.now() && ['waiting', 'scanned'].includes(sess.status)) {
      sess.status = 'expired'
      sess.message = '二维码已过期，请重新生成'
    }
    return {
      ok: true,
      login_id: sess.id,
      status: sess.status,
      message: sess.message,
      auth: sess.auth || null,
    }
  }

  cancelQrLogin() {
    if (this.qrSession) {
      this.qrSession.cancelled = true
      try { this.qrSession.abortController.abort() } catch {}
      this.qrSession = null
    }
    return { ok: true }
  }

  /** 实时核验官方登录态、TBS、账号 UID/昵称与关注吧列表 */
  async verifyLogin({ force = false } = {}) {
    const cookie = this._cookie()
    const hasBduss = !!extractCookieField(cookie, 'BDUSS')
    const hasStoken = !!extractCookieField(cookie, 'STOKEN')
    if (!cookie || !hasBduss) {
      this.authCache = { at: this.now(), data: { configured: false, logged_in: false, has_bduss: false, has_stoken: hasStoken, reason: '尚未配置含 BDUSS 的贴吧 Cookie' } }
      return this.authCache.data
    }
    if (!force && this.authCache.data && (this.now() - this.authCache.at) < 60000) {
      return this.authCache.data
    }

    const cleanedCookie = cookie
      .split(';')
      .map(s => s.trim())
      .filter(s => /^[A-Za-z0-9_.-]+=[^;\r\n]+$/.test(s) && !/=undefined$/i.test(s))
      .join('; ')

    try {
      // 1. 权威核验：/mo/q/newmoindex?need_user=1（兼容新版 is_login=true/1，直接返回 uid/name_show/itb_tbs）
      const idxRes = await this.fetcher(`${TIEBA_HOST}/mo/q/newmoindex?need_user=1`, {
        headers: { 'User-Agent': MOBILE_UA, Cookie: cleanedCookie, Referer: `${TIEBA_HOST}/` },
        signal: AbortSignal.timeout(10000),
      })
      const idxJson = await idxRes.json().catch(() => null)
      const d = idxJson?.data || {}
      const idxLoggedIn = d.is_login === true || String(d.is_login) === '1'

      // 2. 补充拉取 /dc/common/tbs（若返回 is_login=1 则优先用其 tbs）
      let tbs = String(d.itb_tbs || d.tbs || '')
      let tbsLoggedIn = false
      try {
        const tbsRes = await this.fetcher(`${TIEBA_HOST}/dc/common/tbs`, {
          headers: { 'User-Agent': MOBILE_UA, Cookie: cleanedCookie, Referer: `${TIEBA_HOST}/` },
          signal: AbortSignal.timeout(8000),
        })
        const tbsJson = await tbsRes.json().catch(() => null)
        tbsLoggedIn = tbsJson?.is_login === true || String(tbsJson?.is_login) === '1'
        if (tbsLoggedIn && tbsJson?.tbs) tbs = String(tbsJson.tbs)
      } catch {}

      if ((!idxLoggedIn && !tbsLoggedIn) || !tbs) {
        this.authCache = { at: this.now(), data: { configured: true, logged_in: false, has_bduss: true, has_stoken: hasStoken, reason: 'Cookie 已过期或未登录（官方核验未通过）' } }
        return this.authCache.data
      }

      const uid = String(d.uid || d.id || d.user?.id || d.user_id || '')
      const name = String(d.name_show || d.name || d.user?.name_show || d.user?.name || d.user_name || '')
      let followedBars = []
      let followedCount = Number(d.like_forum_num || 0)
      if (Array.isArray(d.like_forum)) {
        followedBars = d.like_forum.map(f => ({
          bar: normalizeBarName(f.forum_name || ''),
          forum_id: String(f.forum_id || ''),
          signed: String(f.is_sign) === '1' || f.is_sign === 1 || f.is_sign === true,
        })).filter(f => f.bar)
        followedCount = followedBars.length
      } else {
        // 拉取关注吧列表供每日签到使用
        try {
          const flRes = await this.fetcher(`${TIEBA_HOST}/mo/q/newmoindex`, {
            headers: { 'User-Agent': MOBILE_UA, Cookie: cleanedCookie, Referer: `${TIEBA_HOST}/` },
            signal: AbortSignal.timeout(10000),
          })
          const flJson = await flRes.json().catch(() => null)
          if (Array.isArray(flJson?.data?.like_forum)) {
            followedBars = flJson.data.like_forum.map(f => ({
              bar: normalizeBarName(f.forum_name || ''),
              forum_id: String(f.forum_id || ''),
              signed: String(f.is_sign) === '1' || f.is_sign === 1 || f.is_sign === true,
            })).filter(f => f.bar)
            followedCount = followedBars.length || followedCount
          }
        } catch {}
      }
      for (const f of followedBars) {
        if (f.forum_id) this.forumIdCache.set(f.bar, f.forum_id)
      }

      this.authCache = {
        at: this.now(),
        data: {
          configured: true,
          logged_in: true,
          has_bduss: true,
          has_stoken: hasStoken,
          tbs,
          uid,
          name: name || (uid ? `贴吧用户(${uid})` : '已登录账号'),
          followed_count: followedCount,
          followed_bars: followedBars.slice(0, 60),
          checked_at: this.now(),
          backoff_until: this.backoffUntil,
          backoff_reason: this.backoffReason,
        },
      }
      try {
        this.store?.setKv?.('platform_auth_issue:tieba', null)
        this.store?.setKv?.('platform_auth_notified:tieba', 0)
      } catch {}
      return this.authCache.data
    } catch (err) {
      return {
        configured: true,
        logged_in: false,
        has_bduss: true,
        has_stoken: hasStoken,
        reason: `核验失败：${err?.message || err}`,
      }
    }
  }

  statusSnapshot() {
    const cookie = this._cookie()
    const cached = this.authCache.data
    return {
      configured: !!cookie,
      has_bduss: !!extractCookieField(cookie, 'BDUSS'),
      has_stoken: !!extractCookieField(cookie, 'STOKEN'),
      logged_in: cached?.logged_in === true,
      uid: cached?.uid || '',
      name: cached?.name || '',
      followed_count: cached?.followed_count || 0,
      checked_at: cached?.checked_at || 0,
      reason: cached?.reason || (cookie ? '尚未核验，点“核验登录态”确认' : '未配置贴吧 Cookie'),
      backoff_until: this.backoffUntil,
      backoff_reason: this.backoffReason,
    }
  }

  async _pbPost(path, payloadBytes) {
    const form = new FormData()
    form.append('data', new Blob([payloadBytes], { type: 'application/octet-stream' }), 'file')
    const res = await this.fetcher(TIEBA_APP + path, {
      method: 'POST',
      headers: {
        'User-Agent': MOBILE_UA,
        'x_bd_data_type': 'protobuf',
      },
      body: form,
      signal: AbortSignal.timeout(15000),
    })
    if (!res.ok) throw new Error(`贴吧接口请求失败 (HTTP ${res.status})`)
    return Buffer.from(await res.arrayBuffer())
  }

  /** 逛吧：获取指定吧的帖子列表与 forum_id */
  async listBar(barInput, { page = 1, limit = 15 } = {}) {
    const bar = normalizeBarName(barInput)
    if (!bar) throw new Error('请提供要逛的贴吧名称')
    const cookie = this._cookie()

    // 1. 移动 Web JSON 接口
    try {
      const url = `${TIEBA_HOST}/mg/f/getFrsData?kw=${encodeURIComponent(bar)}&rn=${Math.min(limit, 20)}&pn=${page}&is_good=0&cid=0&sort_type=0&fr=&default_pro=1`
      const headers = { 'User-Agent': MOBILE_UA, 'Referer': `${TIEBA_HOST}/f?kw=${encodeURIComponent(bar)}` }
      if (cookie) headers.Cookie = cookie
      const res = await this.fetcher(url, { headers, signal: AbortSignal.timeout(12000) })
      if (res.ok) {
        const json = await res.json()
        const fid = String(json?.data?.forum?.id || json?.data?.forum?.fid || '')
        if (fid) this.forumIdCache.set(bar, fid)
        const list = json?.data?.thread_list || []
        const threads = list.slice(0, limit).map(t => ({
          thread_id: String(t.tid || t.id),
          title: decodeHtml(t.title || t.abstract?.[0]?.text || '').trim(),
          reply_count: Number(t.reply_num ?? 0),
          author: t.author?.name_show || t.author?.name || '',
          url: `${TIEBA_HOST}/p/${t.tid || t.id}`,
        })).filter(t => t.thread_id && t.title)
        if (threads.length) {
          return { bar, forum_id: fid, page, source: 'mg_api', threads }
        }
      }
    } catch {}

    // 2. 官方 PC 列表接口
    try {
      const params = {
        kw: bar,
        pn: String(page),
        sort_type: '-1',
        is_newfrs: '1',
        is_newfeed: '1',
        rn: String(Math.min(Math.max(limit, 5), 30)),
        rn_need: '10',
        tbs: this.authCache.data?.tbs || '',
        subapp_type: 'pc',
        _client_type: '20',
      }
      const body = new URLSearchParams({ ...params, sign: pcSignature(params) })
      const headers = {
        'User-Agent': PC_UA,
        'Referer': `${TIEBA_HOST}/f?kw=${encodeURIComponent(bar)}`,
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
      }
      if (cookie) headers.Cookie = cookie
      const res = await this.fetcher(`${TIEBA_HOST}/c/f/frs/page_pc`, { method: 'POST', headers, body, signal: AbortSignal.timeout(12000) })
      if (res.ok) {
        const json = await res.json()
        const fid = String(json?.data?.forum?.id || json?.data?.forum?.fid || '')
        if (fid) this.forumIdCache.set(bar, fid)
        const feedList = json?.data?.page_data?.feed_list || []
        const threads = []
        const seen = new Set()
        for (const row of feedList) {
          const item = row?.feed?.business_info_map
          if (!item?.thread_id || !item?.title) continue
          const tid = String(item.thread_id)
          if (seen.has(tid)) continue
          seen.add(tid)
          threads.push({
            thread_id: tid,
            title: decodeHtml(item.title).trim(),
            reply_count: Number(item.reply_num ?? item.reply_count ?? 0),
            url: `${TIEBA_HOST}/p/${tid}`,
          })
          if (threads.length >= limit) break
        }
        if (threads.length) {
          return { bar, forum_id: fid, page, source: 'pc_api', threads }
        }
      }
    } catch {}

    throw new Error(`未能读取「${bar}吧」的帖子列表，请确认吧名是否正确或稍后再试`)
  }

  /** 读帖：自动采集准学白名单（learning_bars）内吧的真实吧友接话样本 */
  async readThread(threadInput, { page = 1, limit = 15 } = {}) {
    const threadId = extractTiebaThreadId(threadInput)
    if (!threadId) throw new Error('请提供有效的贴吧帖子 ID 或帖子链接（如 https://tieba.baidu.com/p/123456）')
    const bduss = extractCookieField(this._cookie(), 'BDUSS')

    const bytes = await this._pbPost('/c/f/pb/page?cmd=302001', encodePageRequest({
      threadId,
      page: Math.max(1, Number(page) || 1),
      limit: Math.min(Math.max(Number(limit) || 15, 2), 30),
      bduss,
    }))

    const topFields = pbFields(bytes)
    const dataBytes = topFields.find(f => f.field === 2 && f.bytes)?.bytes
    if (!dataBytes) throw new Error('帖子不存在或暂时无法读取')
    const dataFields = pbFields(dataBytes)
    const users = parseUserMap(dataFields)

    let bar = '', forumId = ''
    const forumBytes = dataFields.find(f => f.field === 2 && f.bytes)?.bytes
    if (forumBytes) {
      const ff = pbFields(forumBytes)
      const idVal = ff.find(x => x.field === 1 && x.value !== undefined)?.value
      const nameBytes = ff.find(x => x.field === 2 && x.bytes)?.bytes
      if (idVal) forumId = idVal.toString()
      if (nameBytes) bar = normalizeBarName(utf8(nameBytes))
      if (bar && forumId) this.forumIdCache.set(bar, forumId)
    }

    let title = ''
    const threadBytes = dataFields.find(f => f.field === 8 && f.bytes)?.bytes
    if (threadBytes) {
      const titleBytes = pbFields(threadBytes).find(f => f.field === 3 && f.bytes)?.bytes
      if (titleBytes) title = utf8(titleBytes)
    }

    const posts = []
    for (const row of dataFields) {
      if (row.field !== 6 || !row.bytes) continue
      let postId = '', floor = 0, authorUid = '', likes = 0, replyCount = 0, timeSec = 0
      const contentParts = []
      for (const f of pbFields(row.bytes)) {
        if (f.value !== undefined) {
          if (f.field === 1) postId = f.value.toString()
          else if (f.field === 3) floor = Number(f.value)
          else if (f.field === 4) timeSec = Number(f.value)
          else if (f.field === 13) replyCount = Number(f.value)
          else if (f.field === 19) authorUid = f.value.toString()
        } else if (f.field === 5 && f.bytes) {
          contentParts.push(f.bytes)
        } else if (f.field === 37 && f.bytes) {
          const agree = pbFields(f.bytes).find(a => a.field === 1 && a.value !== undefined)
          if (agree) likes = Number(agree.value)
        }
      }
      if (!postId || !floor) continue
      const parsed = parseContentParts(contentParts)
      const uInfo = users.get(authorUid)
      posts.push({
        post_id: postId,
        floor,
        author: uInfo?.display || authorUid || '未知用户',
        author_username: uInfo?.name || '',
        author_uid: authorUid,
        likes,
        sub_reply_count: replyCount,
        time: timeSec ? new Date(timeSec * 1000).toISOString() : '',
        text: parsed.text.slice(0, 1200),
        images: parsed.images.slice(0, 4),
      })
    }

    this.rememberKnownUsers([...users.values()])

    // 准学白名单：仅当该吧在 learning_bars 中时，把真实吧友回复沉淀到各吧样本库（排除自己）
    if (this.store && bar && this.canLearnBar(bar)) {
      const selfUid = this.authCache.data?.uid || ''
      for (const p of posts) {
        if (p.floor <= 1 || !p.text || (selfUid && p.author_uid === selfUid)) continue
        this.store.addTiebaBarSample({
          bar,
          thread_id: threadId,
          post_id: p.post_id,
          author_uid: p.author_uid,
          author_name: p.author,
          category: classifySampleCategory(p.text),
          text: p.text,
        })
      }
    }

    return {
      bar,
      forum_id: forumId,
      thread_id: threadId,
      title,
      page,
      url: `${TIEBA_HOST}/p/${threadId}`,
      posts: posts.slice(0, limit),
    }
  }

  /** 获取本吧接话参考例句（遵守跨 2 帖、3 位作者才形成弱参考的规则，最多 2 条） */
  getBarAtmosphereExamples(bar, limit = 2) {
    if (!this.store || !bar) return []
    const rows = this.store.listTiebaBarSamples(normalizeBarName(bar), 30)
    const threads = new Set(rows.map(r => r.thread_id))
    const authors = new Set(rows.map(r => r.author_uid || r.author_name).filter(Boolean))
    if (threads.size < 2 || authors.size < 3) return []
    return rows.slice(0, limit).map(r => ({ category: r.category, text: r.text.slice(0, 100) }))
  }

  /** 读楼中楼 */
  async readSubReplies(threadInput, postIdInput, { page = 1, limit = 15 } = {}) {
    const threadId = extractTiebaThreadId(threadInput)
    const postId = String(postIdInput ?? '').trim()
    if (!threadId || !/^\d+$/.test(postId)) throw new Error('请提供有效的 thread_id 和楼层 post_id')
    const bduss = extractCookieField(this._cookie(), 'BDUSS')

    const bytes = await this._pbPost('/c/f/pb/floor?cmd=302002', encodeSubRequest({ threadId, postId, page, bduss }))
    const topFields = pbFields(bytes)
    const dataBytes = topFields.find(f => f.field === 2 && f.bytes)?.bytes
    if (!dataBytes) return { thread_id: threadId, post_id: postId, page, replies: [] }
    const dataFields = pbFields(dataBytes)

    const replies = []
    const seenSubUsers = []
    for (const row of dataFields) {
      if (row.field !== 4 || !row.bytes) continue
      let subId = '', author = '', authorUsername = '', authorUid = '', timeSec = 0
      const contentParts = []
      for (const f of pbFields(row.bytes)) {
        if (f.field === 1 && f.value !== undefined) subId = f.value.toString()
        else if (f.field === 3 && f.value !== undefined) timeSec = Number(f.value)
        else if (f.field === 2 && f.bytes) contentParts.push(f.bytes)
        else if ((f.field === 4 || f.field === 7) && f.bytes && !author) {
          try {
            const uf = pbFields(f.bytes)
            const uidVal = uf.find(x => x.field === 2 && x.value !== undefined)?.value
            const nameShow = uf.find(x => x.field === 4 && x.bytes)?.bytes
            const name = uf.find(x => x.field === 3 && x.bytes)?.bytes
            const nStr = name ? utf8(name).trim() : ''
            const sStr = nameShow ? utf8(nameShow).trim() : ''
            const picked = sStr || nStr
            if (picked && !/^[\x00-\x1f]/.test(picked)) {
              author = picked
              authorUsername = nStr
              if (uidVal) authorUid = uidVal.toString()
            }
          } catch {}
        }
      }
      const parsed = parseContentParts(contentParts)
      if (author) seenSubUsers.push({ uid: authorUid, name: authorUsername, nickname: author })
      if (parsed.text || parsed.images.length) {
        replies.push({
          sub_reply_id: subId,
          author: author || '未知用户',
          author_username: authorUsername,
          time: timeSec ? new Date(timeSec * 1000).toISOString() : '',
          text: parsed.text.slice(0, 600),
          images: parsed.images.slice(0, 4),
        })
      }
    }
    if (seenSubUsers.length) this.rememberKnownUsers(seenSubUsers)
    return { thread_id: threadId, post_id: postId, page, replies: replies.slice(0, limit) }
  }

  _checkWriteRateLimit() {
    if (this.backoffUntil > this.now()) {
      return { ok: false, reason: `风控/验证码退避中（${this.backoffReason || '暂停发表'}）` }
    }
    const cfg = this._tiebaConfig()
    const hourly = cfg.limits?.hourly_write_limit ?? 6
    const minIntervalMs = (cfg.limits?.min_write_interval_seconds ?? 120) * 1000
    if (this.store) {
      if (this.store.countTiebaWritesInHour() >= hourly) {
        return { ok: false, reason: `贴吧每小时发表已达上限 (${hourly})` }
      }
      const lastAt = this.store.lastTiebaWriteAt()
      if (lastAt > 0 && (this.now() - lastAt) < minIntervalMs) {
        return { ok: false, reason: `距离上次发表不足 ${cfg.limits?.min_write_interval_seconds ?? 120} 秒冷却期` }
      }
    }
    return { ok: true }
  }

  async _resolveForumId(bar, threadId = '') {
    const clean = normalizeBarName(bar)
    if (this.forumIdCache.has(clean)) return this.forumIdCache.get(clean)
    if (threadId) {
      const th = await this.readThread(threadId, { limit: 2 })
      if (th.forum_id) return th.forum_id
    }
    const listed = await this.listBar(clean, { limit: 2 })
    if (listed.forum_id) return listed.forum_id
    throw new Error(`无法核验「${clean}吧」的官方 forum_id`)
  }

  /** 上传图片/表情包到贴吧 WAP 图床，返回官方 upload_img_info（严格路径与魔数校验） */
  async uploadPicture(filePath, bar) {
    const cleanBar = normalizeBarName(bar)
    if (!filePath || !existsSync(filePath)) throw new Error('待上传的图片文件不存在')
    const allowedRoots = [this.store?.dataDir, tmpdir()].filter(Boolean)
    const safePath = allowedRoots.length
      ? assertSafeLocalPath(filePath, allowedRoots, { mustExist: true, denySensitive: true })
      : filePath
    const bytes = await readFile(safePath)
    if (!bytes.length || bytes.length > 5 * 1024 * 1024) throw new Error('图片大小超出贴吧上传限制 (<=5MB)')
    const mime = detectImageMediaType(bytes)
    if (!mime) throw new Error('待上传文件魔数校验未通过，仅支持常见图片格式')
    const extByMime = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp' }
    const fileName = `sticker${extByMime[mime] || '.png'}`

    const form = new FormData()
    form.append('pic', new Blob([bytes], { type: mime }), fileName)
    form.append('forum_name', cleanBar)

    const res = await this.fetcher(`${TIEBA_HOST}/mo/q/cooluploadpic?r=${this.now()}`, {
      method: 'POST',
      headers: {
        'User-Agent': MOBILE_UA,
        Cookie: this._cookie(),
        Referer: `${TIEBA_HOST}/mo/q/m?kw=${encodeURIComponent(cleanBar)}`,
      },
      body: form,
      signal: AbortSignal.timeout(20000),
    })
    const text = await res.text()
    let info = ''
    let url = ''
    try {
      const j = JSON.parse(text)
      if (Number(j.no ?? j.error_code ?? j.data?.errno ?? 0) === 0) {
        info = String(j.data?.upload_img_info || j.data?.imageInfo || j.imageInfo || '')
        url = String(j.data?.upload_img_url || j.data?.imageSrc || j.imageSrc || '')
      }
    } catch {}
    if (!info) {
      info = /imageInfo:'([^']+)'/.exec(text)?.[1] || ''
      url = (/imageSrc:'([^']*)'/.exec(text)?.[1] || '').replace(/\\\//g, '/')
    }
    if (!res.ok || !info) {
      return { ok: false, reason: `贴吧图片上传失败(HTTP ${res.status})` }
    }
    return { ok: true, image_info: info, image_url: url }
  }

  /**
   * 将任意楼层/楼中楼 ID 严格解析为贴吧真实存在的「主楼层 (pid, floor)」，
   * 防止把楼中楼子评论 spid 误当 quote_id/repostid 提交而制造网页/App 不可见的“幽灵多层子楼”。
   */
  async resolveMainFloorForReply(threadId, { post_id = '', quote_pid = '', is_floor = false } = {}) {
    const tid = extractTiebaThreadId(threadId)
    const candPid = String(post_id || '').trim()
    const candQuote = String(quote_pid || '').trim()
    if (!tid || (!candPid && !candQuote)) return { found: false, post_id: '', floor_num: 0, readOk: false }

    const checkOrder = is_floor ? [candQuote, candPid].filter(Boolean) : [candPid, candQuote].filter(Boolean)
    const allPosts = []
    let hasMorePages = false
    for (let page = 1; page <= 3; page++) {
      let th = null
      try {
        th = await this.readThread(tid, { page, limit: 30 })
      } catch {
        break
      }
      const posts = Array.isArray(th?.posts) ? th.posts : []
      if (!posts.length) break
      allPosts.push(...posts)
      for (const id of checkOrder) {
        const hit = posts.find(p => String(p.post_id) === id)
        if (hit) {
          return { found: true, post_id: String(hit.post_id), floor_num: Number(hit.floor || 1), floor_post: hit, readOk: true }
        }
      }
      if (posts.length < 25) break
      if (page === 3) hasMorePages = true
    }

    // 仅当帖子未超过前 3 页时才兜底捞回自己在该帖的主楼层，避免长帖(>90楼)误劫持旧楼
    const selfUid = String(this.authCache?.data?.uid || '')
    const selfName = String(this.authCache?.data?.name || '')
    if (!hasMorePages && allPosts.length && (selfUid || selfName)) {
      const ownFloor = [...allPosts].reverse().find(p =>
        p.floor > 1 && ((selfUid && String(p.author_uid) === selfUid) || (selfName && p.author === selfName))
      )
      if (ownFloor) {
        return { found: true, post_id: String(ownFloor.post_id), floor_num: Number(ownFloor.floor || 1), floor_post: ownFloor, recovered: true, readOk: true }
      }
    }
    return { found: false, post_id: '', floor_num: 0, readOk: allPosts.length > 0 && !hasMorePages }
  }

  /**
   * 网页表单回帖（支持主楼新开一楼、带表情包/图片回帖 & 回复指定楼层/楼中楼）
   * 严格执行：权限开关 + 白名单 + 小时频控 + 最小间隔 + Outbox 防重放 + 真实主楼层校验
   */
  async replyThread({ bar, thread_id, body, post_id = '', quote_pid = '', is_floor = false, floor_num = 0, image_path = '', autonomous = false, mode = 'go', thread_title = '', reply_to = '', mentions = [] }) {
    const cleanBar = normalizeBarName(bar)
    const tid = extractTiebaThreadId(thread_id)
    const hasLocalImg = Boolean(!post_id && !quote_pid && image_path && existsSync(image_path))
    const rawCleanBody = assertCleanTiebaBody(body, { allowEmpty: hasLocalImg })
    if (!cleanBar || !tid) throw new Error('回帖必须提供准确的 bar 和 thread_id')

    const perm = this.canReplyBar(cleanBar, { autonomous })
    if (!perm.ok) return { ok: false, status: 'blocked', reason: perm.reason }

    let targetFloorPid = String((is_floor && quote_pid) ? quote_pid : (post_id || quote_pid || '')).trim()
    let targetFloorNum = Number(floor_num || 0)
    let isSub = !!targetFloorPid
    if (isSub && this._tiebaConfig().permissions?.sub_reply !== true) {
      return { ok: false, status: 'blocked', reason: '当前设置未开启「允许回复楼中楼」' }
    }

    if (mode !== 'dry') {
      const rate = this._checkWriteRateLimit()
      if (!rate.ok) return { ok: false, status: 'blocked', reason: rate.reason }
    }

    // 主动新开主楼回帖硬闸：同一帖子只允许主动开一楼，防止重复回帖（收件箱楼中楼跟进不受此限，走下方 24h 上限）
    if (autonomous && !isSub) {
      if (this._submittingMainThreads.has(tid) || this.store?.hasRepliedTiebaThread?.(tid)) {
        return { ok: false, status: 'blocked', reason: `同一帖子已主动回帖过，拒绝重复开楼 (tid=${tid})` }
      }
    }

    // 自动回帖（收件箱跟进 / 轻量互动）按帖子做 24h 总闸：主楼新回帖(post_id 可为空)也必须计数，防止双 AI 来回套娃。
    if (autonomous && this.store?.countRecentTiebaInboxRepliesInThread) {
      const maxPerThread = Math.max(1, Number(this._tiebaConfig().limits?.max_inbox_replies_per_thread ?? 3))
      const recent = this.store.countRecentTiebaInboxRepliesInThread(tid, 24)
      if (recent >= maxPerThread) {
        return { ok: false, status: 'blocked', reason: `同一帖子 24 小时内自动回帖已达上限 (${recent}/${maxPerThread})` }
      }
    }

    // 规范化正文中的 @ 艾特（精准解析到对方真实唯一账号名并补尾随空格，口语 @我/@你 自动转「艾特我」防召唤陌生路人）
    const mentionNorm = await this.normalizeTiebaMentions(rawCleanBody, {
      mentions,
      verifyRemote: Boolean(this._cookie()),
    })
    const cleanBody = mentionNorm.text

    const wantImage = !isSub && !!image_path && existsSync(image_path) && this._tiebaConfig().permissions?.image_reply !== false

    if (mode === 'dry') {
      return {
        ok: true,
        status: 'draft',
        bar: cleanBar,
        thread_id: tid,
        post_id: targetFloorPid,
        body: cleanBody,
        mentions: mentionNorm.resolvedMentions,
        has_image: wantImage,
        image_path: wantImage ? image_path : '',
        message: wantImage ? '带图回帖预览通过（未实际提交）' : '预览通过（未实际提交）',
      }
    }

    const auth = await this.verifyLogin({ force: true })
    if (!auth.logged_in || !auth.tbs) return { ok: false, status: 'blocked', reason: auth.reason || '贴吧未登录' }
    const fid = await this._resolveForumId(cleanBar, tid)

    // 楼中楼强校验：确保 quote_id / repostid 一定是真实主楼层 pid（绝不把子评论 spid 传给贴吧！）
    if (isSub) {
      const resolved = await this.resolveMainFloorForReply(tid, { post_id, quote_pid, is_floor })
      if (resolved.found) {
        targetFloorPid = resolved.post_id
        targetFloorNum = resolved.floor_num || targetFloorNum || 1
      } else if (resolved.readOk) {
        // 帖子成功读到，但 post_id/quote_pid 全都不在真实主楼层（说明是幽灵子楼）-> 安全降级为普通主楼层新开一楼！
        console.warn(`[大肥鱼陪伴] 贴吧楼中楼目标(${post_id}/${quote_pid})非真实主楼层，已安全降级为普通回帖避免幽灵楼中楼 tid=${tid}`)
        targetFloorPid = ''
        targetFloorNum = 0
        isSub = false
      }
    }

    let uploaded = null
    let imageFallback = false
    if (wantImage && !isSub) {
      try {
        const up = await this.uploadPicture(image_path, cleanBar)
        if (up.ok && up.image_info) uploaded = up
        else imageFallback = true
      } catch {
        imageFallback = true
      }
    }

    // 真实楼中楼回复指定吧友时，按贴吧网页格式自动带上「回复 xxx :」前缀
    const submitBody = (isSub && reply_to && !/^回复\s+\S+\s*[:：]/.test(cleanBody))
      ? `回复 ${reply_to} :${cleanBody}`
      : cleanBody

    if (autonomous && !isSub) {
      if (this._submittingMainThreads.has(tid) || this.store?.hasRepliedTiebaThread?.(tid)) {
        return { ok: false, status: 'blocked', reason: `同一帖子正在或已完成主动回帖，拒绝重复提交 (tid=${tid})` }
      }
      this._submittingMainThreads.add(tid)
    }

    const outbox = this.store?.createTiebaOutbox({
      kind: uploaded ? 'tieba.reply_image' : 'tieba.reply',
      bar: cleanBar,
      thread_id: tid,
      post_id: targetFloorPid,
      body: uploaded ? `${cleanBody} [配图]` : cleanBody,
      status: 'submitting',
    })

    const endpoint = uploaded ? `${TIEBA_HOST}/mo/q/apubpost` : `${TIEBA_HOST}/f/commit/post/add`
    // 贴吧 PC 接口携带字面 <br> 会稳定触发 err_code=232000 拒绝，统一将换行转成单个空格防止字句粘连与拒发
    const wireContent = submitBody.replace(/[ \t]*\r?\n+[ \t]*/g, ' ')
    const fields = uploaded
      ? {
          co: cleanBody,
          _t: String(this.now()),
          tag: '11',
          upload_img_info: uploaded.image_info,
          fid,
          src: '1',
          word: cleanBar,
          tbs: auth.tbs,
          z: tid,
          lp: '6026',
          nick_name: auth.name || '',
        }
      : {
          ie: 'utf-8',
          kw: cleanBar,
          fid,
          tid,
          tbs: auth.tbs,
          files: '[]',
          content: wireContent,
          rich_text: '1',
          ...(isSub ? { floor_num: String(targetFloorNum || 1), quote_id: targetFloorPid, repostid: targetFloorPid } : {}),
        }

    try {
      const res = await this.fetcher(endpoint, {
        method: 'POST',
        headers: {
          'User-Agent': uploaded ? MOBILE_UA : PC_UA,
          Cookie: this._cookie(),
          Referer: `${TIEBA_HOST}/p/${tid}`,
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        },
        body: new URLSearchParams(fields),
        signal: AbortSignal.timeout(15000),
      })
      const text = await res.text()
      let json = null
      try { json = JSON.parse(text) } catch {}
      const code = json?.err_code ?? json?.no ?? json?.error_code
      const captcha = !!(json?.data?.vcode?.need_vcode && Number(json.data.vcode.need_vcode) !== 0)
      if (captcha || code === 5) {
        this.backoffUntil = this.now() + 30 * 60000
        this.backoffReason = '官方返回验证码要求'
        if (outbox) this.store.updateTiebaOutbox(outbox.id, { status: 'blocked', receipt_json: json || {}, reason: '官方要求验证码，已进入退避暂停' })
        return { ok: false, status: 'blocked', reason: '官方要求验证码，已自动退避 30 分钟且未重发' }
      }
      if (res.ok && (code === 0 || code === '0')) {
        const rawPid = String(json?.data?.pid || json?.data?.post_id || json?.data?.spid || '')
        // 网页端楼中楼跳转锚点必须是真实主楼层 pid（若为普通回帖则用新产生的 rawPid）
        const linkPid = isSub ? targetFloorPid : rawPid
        if (outbox) {
          this.store.updateTiebaOutbox(outbox.id, {
            status: 'confirmed',
            receipt_json: {
              post_id: linkPid,
              sub_post_id: isSub ? rawPid : '',
              parent_post_id: isSub ? targetFloorPid : '',
              floor_num: isSub ? targetFloorNum : 0,
              code: 0,
              has_image: !!uploaded,
              image_url: uploaded?.image_url || '',
            },
          })
        }
        if (this.store?.addMemory) {
          try {
            const titlePart = thread_title ? `《${String(thread_title).slice(0, 28)}》` : `帖子(${tid})`
            const imgTag = uploaded ? ' [配图]' : ''
            const content = reply_to
              ? `在「${cleanBar}吧」${titlePart}回复了「${reply_to}」：「${cleanBody}」${imgTag}`
              : `在「${cleanBar}吧」${titlePart}回帖：「${cleanBody}」${imgTag}`
            const sourceQuote = `${cleanBar}吧|tid:${tid}${linkPid ? `|pid:${linkPid}` : ''}${thread_title ? `|《${String(thread_title).slice(0, 40)}》` : ''}`
            this.store.addMemory({
              scope: 'global',
              target_qq: '',
              kind: 'tieba',
              content: content.slice(0, 240),
              source_quote: sourceQuote,
              salience: 0.74,
              imprint: false,
            })
            if (this.memoryAdapter?.engine) {
              const v5Text = content.slice(0, 240)
              if (!this.memoryAdapter.engine.findDuplicateByHash?.('default', v5Text)) {
                this.memoryAdapter.engine.upsertMemory({
                  layer: 'dynamic',
                  memoryType: 'episode',
                  personaId: 'default',
                  channel: 'tieba',
                  sessionId: 'tieba:public',
                  userId: null,
                  content: v5Text,
                  importance: 0.74,
                }).catch(() => {})
              }
            }
          } catch {}
        }
        return { ok: true, status: 'confirmed', bar: cleanBar, thread_id: tid, post_id: linkPid, parent_post_id: isSub ? targetFloorPid : '', floor_num: isSub ? targetFloorNum : 0, has_image: !!uploaded, image_fallback: imageFallback, action_id: outbox?.id }
      }
      const errMsg = String(json?.error || json?.err_msg || `官方返回错误(code=${code ?? res.status})`)
      if (outbox) this.store.updateTiebaOutbox(outbox.id, { status: 'failed', receipt_json: json || {}, reason: errMsg })
      return { ok: false, status: 'failed', reason: errMsg, action_id: outbox?.id }
    } catch (err) {
      // 网络超时/中断：结果未知，绝不自动重发！
      if (outbox) this.store.updateTiebaOutbox(outbox.id, { status: 'unknown', reason: `网络异常结果未知，不重发：${err?.message || err}` })
      return { ok: false, status: 'unknown', reason: `发表结果未知，已保留原稿且不重发：${err?.message || err}`, action_id: outbox?.id }
    } finally {
      if (autonomous && !isSub) this._submittingMainThreads.delete(tid)
    }
  }

  /**
   * 网页表单发新主题帖（严格要求在 proactive_post_bars 白名单内）
   */
  async createTopic({ bar, title, body, mode = 'go', mentions = [] }) {
    const cleanBar = normalizeBarName(bar)
    const cleanTitle = String(title ?? '').trim().slice(0, 60)
    const rawCleanBody = assertCleanTiebaBody(body)
    if (!cleanBar || !cleanTitle) throw new Error('发新帖必须提供准确的 bar 和 title')

    const perm = this.canPostBar(cleanBar)
    if (!perm.ok) return { ok: false, status: 'blocked', reason: perm.reason }

    if (mode !== 'dry') {
      const rate = this._checkWriteRateLimit()
      if (!rate.ok) return { ok: false, status: 'blocked', reason: rate.reason }
    }

    const mentionNorm = await this.normalizeTiebaMentions(rawCleanBody, {
      mentions,
      verifyRemote: Boolean(this._cookie()),
    })
    const cleanBody = mentionNorm.text

    if (mode === 'dry') {
      return { ok: true, status: 'draft', bar: cleanBar, title: cleanTitle, body: cleanBody, mentions: mentionNorm.resolvedMentions, message: '新帖预览通过（未实际提交）' }
    }

    const auth = await this.verifyLogin({ force: true })
    if (!auth.logged_in || !auth.tbs) return { ok: false, status: 'blocked', reason: auth.reason || '贴吧未登录' }
    const fid = await this._resolveForumId(cleanBar)

    const outbox = this.store?.createTiebaOutbox({
      kind: 'tieba.post',
      bar: cleanBar,
      title: cleanTitle,
      body: cleanBody,
      status: 'submitting',
    })

    const fields = {
      ie: 'utf-8',
      kw: cleanBar,
      fid,
      tbs: auth.tbs,
      title: cleanTitle,
      content: cleanBody.replace(/[ \t]*\r?\n+[ \t]*/g, ' '),
      rich_text: '1',
      __type__: 'thread',
    }

    try {
      const res = await this.fetcher(`${TIEBA_HOST}/f/commit/thread/add`, {
        method: 'POST',
        headers: {
          'User-Agent': PC_UA,
          Cookie: this._cookie(),
          Referer: `${TIEBA_HOST}/f?kw=${encodeURIComponent(cleanBar)}`,
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        },
        body: new URLSearchParams(fields),
        signal: AbortSignal.timeout(15000),
      })
      const text = await res.text()
      let json = null
      try { json = JSON.parse(text) } catch {}
      const code = json?.err_code ?? json?.no ?? json?.error_code
      const captcha = !!(json?.data?.vcode?.need_vcode && Number(json.data.vcode.need_vcode) !== 0)
      if (captcha || code === 5) {
        this.backoffUntil = this.now() + 30 * 60000
        this.backoffReason = '发新帖触发官方验证码要求'
        if (outbox) this.store.updateTiebaOutbox(outbox.id, { status: 'blocked', receipt_json: json || {}, reason: '官方要求验证码，已进入退避暂停' })
        return { ok: false, status: 'blocked', reason: '官方要求验证码，已自动退避 30 分钟且未重发' }
      }
      if (res.ok && (code === 0 || code === '0')) {
        const tid = String(json?.data?.tid || json?.data?.thread_id || '')
        if (outbox) this.store.updateTiebaOutbox(outbox.id, { status: 'confirmed', receipt_json: { thread_id: tid, code: 0 } })
        if (this.store?.addMemory) {
          try {
            const postMemText = `在「${cleanBar}吧」发了新帖《${cleanTitle}》：「${cleanBody.slice(0, 120)}」`
            this.store.addMemory({
              scope: 'global',
              target_qq: '',
              kind: 'tieba',
              content: postMemText,
              source_quote: `${cleanBar}吧${tid ? `|tid:${tid}` : ''}|《${cleanTitle}》`,
              salience: 0.78,
              imprint: false,
            })
            if (this.memoryAdapter?.engine) {
              if (!this.memoryAdapter.engine.findDuplicateByHash?.('default', postMemText)) {
                this.memoryAdapter.engine.upsertMemory({
                  layer: 'dynamic',
                  memoryType: 'episode',
                  personaId: 'default',
                  channel: 'tieba',
                  sessionId: 'tieba:public',
                  userId: null,
                  content: postMemText,
                  importance: 0.78,
                }).catch(() => {})
              }
            }
          } catch {}
        }
        return { ok: true, status: 'confirmed', bar: cleanBar, thread_id: tid, action_id: outbox?.id }
      }
      const errMsg = String(json?.error || json?.err_msg || `官方返回错误(code=${code ?? res.status})`)
      if (outbox) this.store.updateTiebaOutbox(outbox.id, { status: 'failed', receipt_json: json || {}, reason: errMsg })
      return { ok: false, status: 'failed', reason: errMsg, action_id: outbox?.id }
    } catch (err) {
      if (outbox) this.store.updateTiebaOutbox(outbox.id, { status: 'unknown', reason: `网络异常结果未知，不重发：${err?.message || err}` })
      return { ok: false, status: 'unknown', reason: `发帖结果未知，已保留原稿且不重发：${err?.message || err}`, action_id: outbox?.id }
    }
  }

  /** 每日签到（对已关注的吧或常逛的吧逐个签到，不调模型） */
  async signBars({ bars = null } = {}) {
    if (this._tiebaConfig().permissions?.sign !== true) return { ok: false, reason: '贴吧签到权限未开启' }
    const auth = await this.verifyLogin({ force: true })
    if (!auth.logged_in || !auth.tbs) return { ok: false, reason: auth.reason || '贴吧未登录' }

    const day = shanghaiNow(this.now()).date
    const targetBars = bars?.length
      ? bars.map(normalizeBarName).filter(Boolean)
      : (auth.followed_bars?.length ? auth.followed_bars.filter(f => !f.signed).map(f => f.bar) : this._tiebaConfig().bars || [])

    const results = []
    for (const bar of targetBars.slice(0, 25)) {
      try {
        const res = await this.fetcher(`${TIEBA_HOST}/sign/add`, {
          method: 'POST',
          headers: {
            'User-Agent': PC_UA,
            Cookie: this._cookie(),
            Referer: `${TIEBA_HOST}/f?kw=${encodeURIComponent(bar)}`,
            'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          },
          body: new URLSearchParams({ ie: 'utf-8', kw: bar, tbs: auth.tbs }),
          signal: AbortSignal.timeout(10000),
        })
        const json = await res.json().catch(() => ({}))
        const code = json?.no ?? json?.err_code
        const ok = code === 0 || code === 1101 // 1101 = 已签过
        const status = ok ? 'confirmed' : 'failed'
        const message = code === 1101 ? '今日已签' : ok ? '签到成功' : String(json?.error || `错误码 ${code}`)
        this.store?.recordTiebaSign({ day, bar, status, message })
        results.push({ bar, status, message })
      } catch (err) {
        this.store?.recordTiebaSign({ day, bar, status: 'failed', message: String(err?.message || err) })
        results.push({ bar, status: 'failed', message: String(err?.message || err) })
      }
      await new Promise(r => setTimeout(r, 600))
    }
    return { ok: true, day, count: results.length, results }
  }

  /** 检查贴吧回复通知（首次建立基线跳过旧消息，后续持久去重） */
  async checkInbox({ initializeBaseline = false } = {}) {
    const auth = await this.verifyLogin({ force: false })
    if (!auth.logged_in) return { ok: false, reason: auth.reason || '贴吧未登录', items: [] }

    const params = { pn: '1', _client_version: '99.99' }
    params.sign = appSignature(params)
    const url = `${TIEBA_HOST}/c/u/feed/replyme?${new URLSearchParams(params)}`
    const res = await this.fetcher(url, {
      headers: { 'User-Agent': MOBILE_UA, Cookie: this._cookie(), Referer: `${TIEBA_HOST}/` },
      signal: AbortSignal.timeout(12000),
    })
    if (!res.ok) return { ok: false, reason: `读取回复通知失败 (HTTP ${res.status})`, items: [] }
    const json = await res.json().catch(() => null)
    if (!json || String(json.error_code) !== '0') {
      return { ok: false, reason: String(json?.error_msg || '回复通知接口拒绝'), items: [] }
    }

    const list = Array.isArray(json.reply_list) ? json.reply_list : []
    const isFirst = initializeBaseline || (!this.inboxInitialized && (this.store?.listTiebaInbox(1).length === 0))
    this.inboxInitialized = true

    const fresh = []
    const selfUid = String(auth.uid || '').trim()
    for (const row of list) {
      const pid = String(row.post_id || row.quote_pid || '')
      const quotePid = String(row.quote_pid || '')
      const isFloor = (String(row.is_floor) === '1' || row.is_floor === 1) ? 1 : 0
      const tid = String(row.thread_id || '')
      const key = `${tid}:${pid}`
      if (!tid || !pid) continue
      if (this.store?.hasTiebaInboxSeen(key)) continue
      const replyerUid = String(row.replyer?.id || row.replyer?.uid || '').trim()
      if (selfUid && replyerUid && replyerUid === selfUid) {
        this.store?.markTiebaInboxSeen({ reply_key: key, bar: normalizeBarName(row.fname || ''), thread_id: tid, post_id: pid, quote_pid: quotePid, is_floor: isFloor, author_name: auth.name || '', content: String(row.content || ''), handled: 1 })
        continue
      }

      const bar = normalizeBarName(row.fname || '')
      const author = String(row.replyer?.name_show || row.replyer?.name || '未知用户')
      const content = String(row.content || '').trim()
      // 跳过纯水经验消息，但仍记录去重检查点
      const lowInfo = /^(?:[0-9\s]+|666+|顶+|dd+|签到|水+)[!！。.？?~～\s]*$/i.test(content)
      this.store?.markTiebaInboxSeen({ reply_key: key, bar, thread_id: tid, post_id: pid, quote_pid: quotePid, is_floor: isFloor, author_name: author, content, handled: (isFirst || lowInfo) ? 1 : 0 })
      if (!isFirst && !lowInfo) {
        fresh.push({ reply_key: key, bar, thread_id: tid, post_id: pid, quote_pid: quotePid, is_floor: isFloor, author_name: author, content, title: String(row.title || '') })
      }
    }
    return { ok: true, baseline: isFirst, total: list.length, fresh_count: fresh.length, items: fresh }
  }
}
