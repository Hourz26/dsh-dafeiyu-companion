/**
 * B站（Bilibili）原生引擎
 * - 协议原语（WBI 签名、二维码扫码登录、Cookie 鉴权、字幕/评论/热榜/搜索/评论发图/点赞/投币/动态/消息通知、风控退避）
 *   参考 dsh-companion-unified (MIT dsh-bili-whale)；
 * - 刷站选片、读字幕摘要、日报与自动学习流程融合 dsh-biliscroll 思路。
 */
import { createHash, randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { smartSegmentText, computeSegmentDelayMs } from './chat-pipeline.mjs'
import { assertSafeLocalPath, decodeHtmlEntities } from './shared/net-safe.mjs'

const execFileAsync = promisify(execFile)

const HOST = 'https://api.bilibili.com'
const DM_HOST = 'https://api.vc.bilibili.com'
const PASSPORT = 'https://passport.bilibili.com'
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const WBI_MIXIN = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35,
  27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13,
  37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4,
  22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52,
]

export const BILIBILI_RISK_CODES = new Set([-412, -352, -799, -509, -10403])

export class BilibiliError extends Error {
  constructor(message, { code = 'unavailable', http_status = 0, server_code = null } = {}) {
    super(message)
    this.name = 'BilibiliError'
    this.code = code
    this.http_status = http_status
    this.server_code = server_code
  }
}

export function exactJson(text) {
  return JSON.parse(text, (_key, value, context) => (
    typeof value === 'number' && Number.isInteger(value) && !Number.isSafeInteger(value)
      ? context.source
      : value
  ))
}

export function biliId(value, { zero = false } = {}) {
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) throw new BilibiliError('平台ID必须保持精确字符串', { code: 'invalid_target' })
    value = String(value)
  }
  if (typeof value !== 'string' || !/^\d{1,100}$/.test(value) || (!zero && /^0+$/.test(value))) {
    throw new BilibiliError('平台ID必须为完整非零数字字符串', { code: 'invalid_target' })
  }
  return value
}

export function normalizeBvid(input) {
  const s = String(input || '').trim()
  const m = s.match(/(BV[A-Za-z0-9]{10})/)
  if (!m) throw new BilibiliError('需要有效的 BV 号（如 BV1xx411c7mD）', { code: 'invalid_target' })
  return m[1]
}

export function signedWbi(params, wbiImg, now = Date.now()) {
  const keyOf = url => String(url ?? '').split('/').at(-1).split('.')[0]
  const raw = keyOf(wbiImg?.img_url) + keyOf(wbiImg?.sub_url)
  if (raw.length !== 64) throw new BilibiliError('B站 WBI 签名密钥尚未就绪', { code: 'wbi_unavailable' })
  const mixin = WBI_MIXIN.map(i => raw[i]).join('').slice(0, 32)
  const values = { ...params, wts: Math.floor(now / 1000) }
  delete values.w_rid
  const query = Object.keys(values)
    .sort()
    .map(k => `${encodeURIComponent(k)}=${encodeURIComponent(String(values[k]).replace(/[!'()*]/g, ''))}`)
    .join('&')
  const wRid = createHash('md5').update(query + mixin).digest('hex')
  return `${query}&w_rid=${wRid}`
}

export function trustedBiliUrl(input, { cdn = false, login = false } = {}) {
  let url
  try {
    url = new URL(String(input).startsWith('//') ? `https:${input}` : String(input))
  } catch {
    throw new BilibiliError('B站返回了无效地址', { code: 'invalid_remote_url' })
  }
  const host = url.hostname.toLowerCase()
  const allowed = cdn
    ? ['bilibili.com', 'hdslb.com', 'bilivideo.com', 'bilivideo.cn'].some(r => host === r || host.endsWith(`.${r}`))
    : login
      ? ['passport.bilibili.com', 'account.bilibili.com'].includes(host)
      : ['api.bilibili.com', 'api.vc.bilibili.com', 'api.live.bilibili.com', 'passport.bilibili.com'].includes(host)
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443') || !allowed) {
    throw new BilibiliError('B站返回了不受信任的地址', { code: 'invalid_remote_url' })
  }
  return url
}

export function cleanHtmlText(value, max = 4000) {
  return decodeHtmlEntities(String(value ?? '').replace(/<[^>]*>/g, ''))
    .trim()
    .slice(0, max)
}

export function detectBiliImageInfo(bytes) {
  const data = Buffer.from(bytes)
  if (data.length >= 24 && data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    return { media_type: 'image/png', extension: 'png', width: data.readUInt32BE(16), height: data.readUInt32BE(20) }
  }
  if (data.length >= 10 && /^GIF8[79]a$/.test(data.subarray(0, 6).toString('ascii'))) {
    return { media_type: 'image/gif', extension: 'gif', width: data.readUInt16LE(6), height: data.readUInt16LE(8) }
  }
  if (data.length >= 4 && data[0] === 0xff && data[1] === 0xd8) {
    let at = 2
    while (at + 9 < data.length) {
      if (data[at] !== 0xff) { at++; continue }
      const marker = data[at + 1]
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { media_type: 'image/jpeg', extension: 'jpg', width: data.readUInt16BE(at + 7), height: data.readUInt16BE(at + 5) }
      }
      const len = data.readUInt16BE(at + 2)
      if (len < 2) break
      at += 2 + len
    }
    return { media_type: 'image/jpeg', extension: 'jpg', width: 0, height: 0 }
  }
  throw new BilibiliError('B站仅支持 PNG、JPG 或 GIF 图片上传', { code: 'invalid_asset' })
}

export function parseBiliCookieString(raw = '') {
  const map = {}
  for (const part of String(raw || '').split(';')) {
    const idx = part.indexOf('=')
    if (idx <= 0) continue
    const k = part.slice(0, idx).trim()
    const v = part.slice(idx + 1).trim()
    if (k && v) map[k] = v
  }
  const sessdata = map.SESSDATA || map.sessdata || ''
  const bili_jct = map.bili_jct || map.BILI_JCT || ''
  const buvid3 = map.buvid3 || map.BUVID3 || ''
  const dede_user_id = map.DedeUserID || map.dedeuserid || ''
  return { sessdata, bili_jct, buvid3, dede_user_id }
}

export function buildCookieHeader(cred = {}) {
  const parts = []
  if (cred.sessdata) parts.push(`SESSDATA=${cred.sessdata}`)
  if (cred.bili_jct) parts.push(`bili_jct=${cred.bili_jct}`)
  if (cred.buvid3) parts.push(`buvid3=${cred.buvid3}`)
  if (cred.dede_user_id) parts.push(`DedeUserID=${cred.dede_user_id}`)
  return parts.join('; ')
}

export async function renderQrDataUrl(text) {
  try {
    const py = [
      'import sys, io, base64, qrcode',
      'img = qrcode.make(sys.argv[1])',
      'buf = io.BytesIO()',
      'img.save(buf, format="PNG")',
      'print("data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii"))',
    ].join('; ')
    const { stdout } = await execFileAsync('python3', ['-c', py, String(text)], { timeout: 6000 })
    const out = String(stdout || '').trim()
    if (out.startsWith('data:image/png;base64,')) return out
  } catch {}
  return ''
}

export class BilibiliEngine {
  constructor({ store, fetcher = globalThis.fetch, qrRenderer = renderQrDataUrl, logger = console, now = () => Date.now() } = {}) {
    this.store = store
    this.fetcher = fetcher
    this.qrRenderer = qrRenderer
    this.logger = logger
    this.now = now
    this.wbiCache = { img: null, expiresAt: 0 }
    this.authSession = null
    this.backoffUntil = 0
    this.backoffStreak = 0
    this.backoffReason = ''
    this.lastWriteAt = 0
    this.lastReadAt = 0
    this._writeInFlight = false
    this.lastAccount = null
    this._hydrateAuthCache()
  }

  _hydrateAuthCache() {
    const saved = this.store?.getKv?.('bilibili_account', null)
    if (saved && saved.mid) this.lastAccount = saved
  }

  _cfg() {
    return this.store?.getSettings?.()?.bilibili || {}
  }

  _cred() {
    const raw = this.store?.getKv?.('bilibili_secret', null)
    if (!raw || typeof raw !== 'object') return null
    if (!raw.sessdata || !raw.bili_jct) return null
    return raw
  }

  _todayStr() {
    return new Date(this.now() + 8 * 3600000).toISOString().slice(0, 10)
  }

  _checkBackoff() {
    if (this.backoffUntil > this.now()) {
      const waitSec = Math.ceil((this.backoffUntil - this.now()) / 1000)
      throw new BilibiliError(`B站风控退避中（剩余 ${waitSec}s）：${this.backoffReason || '触发限流'}`, { code: 'risk_pause' })
    }
  }

  _triggerBackoff(reason = '') {
    this.backoffStreak = Math.min(5, (this.backoffStreak || 0) + 1)
    const minutes = Math.min(30, 5 * (2 ** (this.backoffStreak - 1)))
    this.backoffUntil = this.now() + minutes * 60000
    this.backoffReason = String(reason || '触发 B站风控或频控').slice(0, 120)
  }

  clearBackoff() {
    this.backoffUntil = 0
    this.backoffStreak = 0
    this.backoffReason = ''
  }

  statusSnapshot() {
    const cfg = this._cfg()
    const cred = this._cred()
    const today = this._todayStr()
    const stats = this.store?.getBilibiliDailyStats?.(today) || { watched: 0, writes: 0, coins: 0 }
    const limits = cfg.limits || {}
    return {
      enabled: cfg.enabled === true,
      configured: Boolean(cred?.sessdata && cred?.bili_jct),
      logged_in: Boolean(cred?.sessdata && cred?.bili_jct && this.lastAccount?.mid),
      account: this.lastAccount || null,
      backoff_active: this.backoffUntil > this.now(),
      backoff_until: this.backoffUntil || 0,
      backoff_reason: this.backoffReason || '',
      daily_stats: stats,
      daily_limits: {
        write_daily: Number(limits.write_daily ?? 10),
        coin_daily: Number(limits.coin_daily ?? 2),
      },
      qr_login: this.authSession ? {
        login_id: this.authSession.id,
        status: this.authSession.status,
        expires_at: this.authSession.expiresAt,
      } : null,
    }
  }

  async _httpJson(url, { method = 'GET', body = undefined, cred = null, cdn = false, login = false, contentType = '', referer = 'https://www.bilibili.com/' } = {}) {
    const target = trustedBiliUrl(url, { cdn, login })
    if (!login) this._checkBackoff()
    const gap = 250 - (this.now() - this.lastReadAt)
    if (method === 'GET' && !login && this.lastReadAt > 0 && gap > 0) {
      await new Promise(r => setTimeout(r, Math.min(gap, 1000)))
    }
    const headers = {
      'user-agent': UA,
      referer,
    }
    if (cred && !cdn) {
      const ck = buildCookieHeader(cred)
      if (ck) headers.cookie = ck
    }
    if (method === 'POST') {
      headers.origin = referer.replace(/\/+$/, '')
      if (contentType) headers['content-type'] = contentType
    }
    const res = await this.fetcher(target.href, {
      method,
      headers,
      ...(body !== undefined ? { body } : {}),
      signal: AbortSignal.timeout(20000),
    })
    if (method === 'GET') this.lastReadAt = this.now()
    const text = await res.text()
    let payload
    try {
      payload = exactJson(text)
    } catch {
      if (res.status === 412 || res.status === 429) this._triggerBackoff(`HTTP ${res.status}`)
      throw new BilibiliError(`B站响应解析失败 (HTTP ${res.status})`, { code: 'invalid_response', http_status: res.status })
    }
    const code = typeof payload?.code === 'number' ? payload.code : null
    if (code === -101) {
      this.lastAccount = null
      this.store?.setKv?.('bilibili_account', null)
    }
    if (res.status === 412 || res.status === 429 || BILIBILI_RISK_CODES.has(code)) {
      this._triggerBackoff(`HTTP ${res.status}, code=${code}`)
    }
    return { response: res, payload, code }
  }

  async _getWbiKeys(cred = null) {
    if (this.wbiCache.img && this.wbiCache.expiresAt > this.now()) return this.wbiCache.img
    const { payload } = await this._httpJson(`${HOST}/x/web-interface/nav`, { cred })
    const img = payload?.data?.wbi_img
    if (!img?.img_url || !img?.sub_url) {
      throw new BilibiliError('未能获取 B站 WBI 签名密钥', { code: 'wbi_unavailable' })
    }
    this.wbiCache = { img, expiresAt: this.now() + 10 * 60000 }
    return img
  }

  async _apiGet(path, params = {}, { signed = false, authRequired = false, host = HOST } = {}) {
    const cred = this._cred()
    if (authRequired && !cred) {
      throw new BilibiliError('请先扫码或配置 Cookie 登录 B站账号', { code: 'authentication_required' })
    }
    let query = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString()
    if (signed) {
      const wbi = await this._getWbiKeys(cred)
      query = signedWbi(params, wbi, this.now())
    }
    const { response, payload, code } = await this._httpJson(`${host}${path}${query ? `?${query}` : ''}`, { cred })
    if (!response.ok || code !== 0) {
      const isAuthErr = code === -101
      throw new BilibiliError(
        isAuthErr
          ? `B站登录已失效 (code=-101): ${payload?.message || '账号未登录'}`
          : `B站读取失败 (HTTP ${response.status}, code=${code}): ${payload?.message || ''}`.trim(),
        {
          code: isAuthErr ? 'authentication_required' : (BILIBILI_RISK_CODES.has(code) ? 'risk_pause' : 'read_failed'),
          http_status: response.status,
          server_code: code,
      })
    }
    return payload.data || {}
  }

  // ===================== 登录与鉴权 =====================

  async startQrLogin() {
    if (this.authSession && this.authSession.expiresAt > this.now() && this.now() - this.authSession.createdAt < 2000) {
      return {
        ok: true,
        login_id: this.authSession.id,
        status: this.authSession.status,
        qr_url: this.authSession.qrUrl,
        qr_data_url: this.authSession.qrDataUrl,
        expires_at: this.authSession.expiresAt,
      }
    }
    const { response, payload } = await this._httpJson(`${PASSPORT}/x/passport-login/web/qrcode/generate`, { login: true })
    if (!response.ok || payload?.code !== 0 || !payload?.data?.qrcode_key || !payload?.data?.url) {
      throw new BilibiliError('生成 B站登录二维码失败', { code: 'login_failed' })
    }
    const qrUrl = trustedBiliUrl(payload.data.url, { login: true }).href
    const qrDataUrl = await this.qrRenderer(qrUrl).catch(() => '')
    this.authSession = {
      id: randomUUID(),
      key: String(payload.data.qrcode_key),
      qrUrl,
      qrDataUrl,
      status: 'waiting',
      createdAt: this.now(),
      expiresAt: this.now() + 180000,
      account: null,
    }
    return {
      ok: true,
      login_id: this.authSession.id,
      status: 'waiting',
      qr_url: qrUrl,
      qr_data_url: qrDataUrl,
      expires_at: this.authSession.expiresAt,
    }
  }

  async pollQrLogin(loginId) {
    const sess = this.authSession
    if (!sess || (loginId && sess.id !== loginId)) {
      return { ok: false, status: 'expired', message: '登录会话已失效，请重新生成二维码' }
    }
    if (sess.expiresAt <= this.now()) {
      sess.status = 'expired'
      return { ok: true, login_id: sess.id, status: 'expired', message: '二维码已过期，请重新生成' }
    }
    if (sess.status === 'confirmed') {
      return { ok: true, login_id: sess.id, status: 'confirmed', account: sess.account }
    }
    const { response, payload } = await this._httpJson(
      `${PASSPORT}/x/passport-login/web/qrcode/poll?qrcode_key=${encodeURIComponent(sess.key)}`,
      { login: true }
    )
    if (!response.ok || payload?.code !== 0) {
      throw new BilibiliError('查询扫码状态失败', { code: 'login_failed' })
    }
    const code = Number(payload?.data?.code)
    if (code === 86101) {
      return { ok: true, login_id: sess.id, status: 'waiting', message: '等待手机 B站 App 扫码…' }
    }
    if (code === 86090) {
      sess.status = 'scanned'
      return { ok: true, login_id: sess.id, status: 'scanned', message: '已扫码，请在手机上点击确认登录…' }
    }
    if (code === 86038) {
      sess.status = 'expired'
      return { ok: true, login_id: sess.id, status: 'expired', message: '二维码已过期' }
    }
    if (code === 0) {
      const cookies = {}
      const setCookies = response.headers?.getSetCookie?.() || []
      for (const ck of setCookies) {
        const pair = ck.split(';', 1)[0]
        const eq = pair.indexOf('=')
        if (eq > 0) cookies[pair.slice(0, eq).trim()] = pair.slice(eq + 1).trim()
      }
      // 某些环境 Cookie 在 URL 参数中返回，也顺带兜底提取
      if ((!cookies.SESSDATA || !cookies.bili_jct) && payload?.data?.url) {
        try {
          const u = new URL(payload.data.url)
          if (!cookies.SESSDATA && u.searchParams.get('SESSDATA')) cookies.SESSDATA = u.searchParams.get('SESSDATA')
          if (!cookies.bili_jct && u.searchParams.get('bili_jct')) cookies.bili_jct = u.searchParams.get('bili_jct')
          if (!cookies.DedeUserID && u.searchParams.get('DedeUserID')) cookies.DedeUserID = u.searchParams.get('DedeUserID')
        } catch {}
      }
      const cred = {
        sessdata: cookies.SESSDATA || '',
        bili_jct: cookies.bili_jct || '',
        buvid3: cookies.buvid3 || '',
        dede_user_id: cookies.DedeUserID || '',
      }
      if (!cred.sessdata || !cred.bili_jct) {
        throw new BilibiliError('扫码成功但未能提取完整 Cookie（SESSDATA / bili_jct）', { code: 'login_failed' })
      }
      this.store?.setKv?.('bilibili_secret', cred)
      const verified = await this.verifyLogin({ force: true })
      sess.status = 'confirmed'
      sess.account = verified.account
      return { ok: true, login_id: sess.id, status: 'confirmed', account: verified.account, message: `已登录 B站账号：${verified.account?.name || ''}` }
    }
    return { ok: true, login_id: sess.id, status: 'waiting', code }
  }

  cancelQrLogin() {
    if (this.authSession) {
      this.authSession.status = 'cancelled'
      this.authSession = null
    }
    return { ok: true, status: 'cancelled' }
  }

  async saveCookie(rawCookie = '') {
    const parsed = parseBiliCookieString(rawCookie)
    if (!parsed.sessdata || !parsed.bili_jct) {
      throw new BilibiliError('Cookie 至少需包含 SESSDATA 与 bili_jct', { code: 'invalid_input' })
    }
    this.store?.setKv?.('bilibili_secret', parsed)
    this.wbiCache = { img: null, expiresAt: 0 }
    return await this.verifyLogin({ force: true })
  }

  logout() {
    this.store?.setKv?.('bilibili_secret', null)
    this.store?.setKv?.('bilibili_account', null)
    this.lastAccount = null
    this.wbiCache = { img: null, expiresAt: 0 }
    this.cancelQrLogin()
    return { ok: true }
  }

  async verifyLogin({ force = false } = {}) {
    const cred = this._cred()
    if (!cred) {
      this.lastAccount = null
      return { ok: false, logged_in: false, reason: '尚未配置 B站登录态' }
    }
    const VERIFY_TTL_MS = 15 * 60000
    if (!force && this.lastAccount?.mid && (this.now() - Number(this.lastAccount.verified_at || 0)) < VERIFY_TTL_MS) {
      return { ok: true, logged_in: true, account: this.lastAccount }
    }
    const { payload } = await this._httpJson(`${HOST}/x/web-interface/nav`, { cred })
    const d = payload?.data || {}
    if (d.wbi_img?.img_url && d.wbi_img?.sub_url) {
      this.wbiCache = { img: d.wbi_img, expiresAt: this.now() + 10 * 60000 }
    }
    if (d.isLogin !== true) {
      this.lastAccount = null
      this.store?.setKv?.('bilibili_account', null)
      return { ok: false, logged_in: false, reason: 'B站 Cookie 已失效，请重新扫码登录' }
    }
    const account = {
      mid: String(d.mid || ''),
      name: cleanHtmlText(d.uname || '', 80),
      level: Number(d.level_info?.current_level || 0),
      coins: Number(d.money || 0),
      face: String(d.face || ''),
      verified_at: this.now(),
    }
    this.lastAccount = account
    this.store?.setKv?.('bilibili_account', account)
    return { ok: true, logged_in: true, account }
  }

  // ===================== 读取能力（刷站 / 搜索 / 详情 / 字幕 / 评论 / 通知） =====================

  async feed({ mode = 'popular', page = 1, limit = 12 } = {}) {
    const cred = this._cred()
    const effectiveMode = (!cred && (mode === 'recommend' || mode === 'following')) ? 'popular' : mode
    const routes = {
      recommend: ['/x/web-interface/wbi/index/top/feed/rcmd', { fresh_type: 3, ps: limit, fresh_idx: page }, true, true],
      popular: ['/x/web-interface/popular', { pn: page, ps: limit }, false, false],
      ranking: ['/x/web-interface/ranking/v2', { rid: 0, type: 'all' }, false, false],
      following: ['/x/polymer/web-dynamic/v1/feed/all', { type: 'video', page }, false, true],
    }
    const route = routes[effectiveMode] || routes.popular
    const data = await this._apiGet(route[0], route[1], { signed: route[2], authRequired: route[3] })
    const rows = data.item || data.list || data.items || []
    const items = []
    for (const row of rows) {
      const archive = row?.modules?.module_dynamic?.major?.archive || row
      const author = row?.modules?.module_author || archive?.owner || {}
      const bvid = archive?.bvid
      if (!bvid || !/^BV[A-Za-z0-9]{10}$/.test(bvid)) continue
      items.push({
        bvid,
        aid: String(archive.aid || archive.id || ''),
        title: cleanHtmlText(archive.title, 140),
        author: cleanHtmlText(author.name || row.author || '', 60),
        author_uid: String(author.mid || author.uid || ''),
        duration: archive.duration || archive.duration_text || 0,
        view: Number(archive.stat?.view || 0),
        like: Number(archive.stat?.like || 0),
        reply: Number(archive.stat?.reply || 0),
        pic: String(archive.pic || archive.cover || ''),
        desc: cleanHtmlText(archive.desc || '', 200),
      })
      if (items.length >= limit) break
    }
    return { mode: effectiveMode, page, items }
  }

  async search({ query, page = 1, limit = 10, order = 'totalrank' } = {}) {
    const q = String(query || '').trim()
    if (!q) throw new BilibiliError('搜索关键词不能为空', { code: 'invalid_input' })
    const data = await this._apiGet('/x/web-interface/wbi/search/type', {
      search_type: 'video',
      keyword: q,
      order: ['totalrank', 'click', 'pubdate', 'dm', 'stow'].includes(order) ? order : 'totalrank',
      page,
      page_size: Math.min(30, Math.max(1, Number(limit) || 10)),
    }, { signed: true, authRequired: false })
    const rows = Array.isArray(data.result) ? data.result : []
    const items = rows
      .filter(r => r?.bvid && /^BV[A-Za-z0-9]{10}$/.test(r.bvid))
      .slice(0, limit)
      .map(r => ({
        bvid: r.bvid,
        aid: String(r.aid || ''),
        title: cleanHtmlText(r.title, 140),
        author: cleanHtmlText(r.author || '', 60),
        author_uid: String(r.mid || ''),
        duration: r.duration || '',
        view: Number(r.play || 0),
        like: Number(r.like || 0),
        reply: Number(r.review || 0),
        pubdate: Number(r.pubdate || 0),
        pic: String(r.pic || '').startsWith('//') ? `https:${r.pic}` : String(r.pic || ''),
        desc: cleanHtmlText(r.description || '', 200),
      }))
    return { query: q, page, items }
  }

  async video(bvidInput) {
    const bvid = normalizeBvid(bvidInput)
    const cred = this._cred()
    const data = await this._apiGet(
      cred ? '/x/web-interface/wbi/view' : '/x/web-interface/view',
      { bvid },
      { signed: Boolean(cred), authRequired: false }
    )
    return {
      bvid: data.bvid || bvid,
      aid: String(data.aid || ''),
      cid: String(data.cid || ''),
      title: cleanHtmlText(data.title, 200),
      desc: cleanHtmlText(data.desc, 1000),
      duration: Number(data.duration || 0),
      tname: cleanHtmlText(data.tname || '', 40),
      pic: String(data.pic || ''),
      owner: {
        uid: String(data.owner?.mid || ''),
        name: cleanHtmlText(data.owner?.name || '', 80),
      },
      stat: {
        view: Number(data.stat?.view || 0),
        danmaku: Number(data.stat?.danmaku || 0),
        reply: Number(data.stat?.reply || 0),
        favorite: Number(data.stat?.favorite || 0),
        coin: Number(data.stat?.coin || 0),
        like: Number(data.stat?.like || 0),
      },
      url: `https://www.bilibili.com/video/${data.bvid || bvid}`,
    }
  }

  async subtitles(bvidInput, { language = 'ai-zh', maxChars = 2400 } = {}) {
    const v = await this.video(bvidInput)
    const cred = this._cred()
    let tracks = []
    if (cred) {
      try {
        const primary = await this._apiGet('/x/player/wbi/v2', { bvid: v.bvid, cid: v.cid }, { signed: true, authRequired: true })
        tracks = primary?.subtitle?.subtitles || []
      } catch {}
    }
    if (!tracks.length && cred) {
      try {
        const extra = await this._apiGet('/x/v2/subtitle/web/view', {
          oid: v.aid,
          pid: v.aid,
          context_ext: JSON.stringify({ video_type: 1 }),
          type: 1,
          cur_production_type: 0,
          preferred_language: language,
          playlist_switch: 0,
        }, { signed: false, authRequired: true })
        tracks = extra?.subtitle?.subtitles || []
      } catch {}
    }
    const track = tracks.find(t => t.lan === language)
      || tracks.find(t => String(t.lan || '').startsWith('zh'))
      || tracks[0]
    if (!track?.subtitle_url) {
      return { available: false, bvid: v.bvid, title: v.title, text: '', reason: cred ? '该视频没有官方或 AI 字幕' : '未登录 B站，无法拉取 AI 字幕' }
    }
    const { response, payload } = await this._httpJson(track.subtitle_url, { cdn: true })
    if (!response.ok || !Array.isArray(payload?.body)) {
      return { available: false, bvid: v.bvid, title: v.title, text: '', reason: '字幕文件解析失败' }
    }
    const lines = payload.body.map(r => cleanHtmlText(r.content || '', 300)).filter(Boolean)
    const fullText = lines.join('\n')
    return {
      available: true,
      bvid: v.bvid,
      title: v.title,
      language: String(track.lan || ''),
      line_count: lines.length,
      text: fullText.slice(0, maxChars),
      truncated: fullText.length > maxChars,
    }
  }

  async comments({ bvid = '', oid = '', type = '1', sort = 'hot', page = 1, limit = 15 } = {}) {
    let targetOid = oid ? biliId(oid) : ''
    if (!targetOid) {
      const v = await this.video(bvid)
      targetOid = v.aid
    }
    const data = await this._apiGet('/x/v2/reply', {
      type: biliId(type),
      oid: targetOid,
      pn: Math.max(1, Number(page) || 1),
      ps: Math.min(30, Math.max(1, Number(limit) || 15)),
      sort: sort === 'time' ? 0 : 2,
    })
    const rows = Array.isArray(data.replies) ? data.replies : []
    const items = rows.map(row => ({
      rpid: String(row.rpid_str || row.rpid || ''),
      uid: String(row.mid || row.member?.mid || ''),
      name: cleanHtmlText(row.member?.uname || '', 60),
      root: String(row.root_str || row.root || '0'),
      parent: String(row.parent_str || row.parent || '0'),
      text: cleanHtmlText(row.content?.message || '', 500),
      likes: Number(row.like || 0),
      ctime: Number(row.ctime || 0),
      pictures: (row.content?.pictures || []).slice(0, 3).map(p => String(p?.img_src || '')).filter(Boolean),
    }))
    return { oid: targetOid, type: String(type), sort, page, items }
  }

  async checkInbox() {
    const cred = this._cred()
    if (!cred) return { ok: false, reason: '尚未登录 B站账号', fresh: [] }
    let selfMid = this.lastAccount?.mid || ''
    if (!selfMid || (this.now() - Number(this.lastAccount?.verified_at || 0)) >= 15 * 60000) {
      const v = await this.verifyLogin({ force: true })
      if (!v.ok) return { ok: false, reason: v.reason || 'B站登录已失效', fresh: [] }
      selfMid = v.account?.mid || ''
    }
    const fresh = []
    for (const kind of ['reply', 'at']) {
      try {
        const data = await this._apiGet(`/x/msgfeed/${kind}`, { platform: 'web', build: 0, mobi_app: 'web' }, { authRequired: true })
        const items = Array.isArray(data.items) ? data.items : []
        for (const it of items.slice(0, 15)) {
          const id = String(it.id || '')
          const itemObj = it.item || {}
          const businessId = String(itemObj.business_id || '1')
          const oid = String(itemObj.subject_id || '')
          const sourceId = String(itemObj.source_id || '')
          const rootId = String(itemObj.root_id || sourceId || '0')
          const authorUid = String(it.user?.mid || '')
          const authorName = cleanHtmlText(it.user?.nickname || '', 60)
          const content = cleanHtmlText(itemObj.source_content || itemObj.title || '', 260)
          const title = cleanHtmlText(itemObj.title || '', 120)
          if (!id || !oid || !sourceId || (selfMid && authorUid === selfMid)) continue
          const replyKey = `bili:${kind}:${id}`
          const isNew = this.store?.markBilibiliInboxSeen?.({
            reply_key: replyKey,
            kind,
            object_type: /^\d+$/.test(businessId) ? businessId : '1',
            oid,
            root_id: rootId === '0' ? sourceId : rootId,
            parent_id: sourceId,
            author_uid: authorUid,
            author_name: authorName,
            title,
            content,
            handled: 0,
          })
          if (isNew) {
            fresh.push({ reply_key: replyKey, kind, oid, root_id: rootId, parent_id: sourceId, author_uid: authorUid, author_name: authorName, title, content })
          }
        }
      } catch (err) {
        if (err?.code === 'authentication_required' || err?.server_code === -101 || /未登录|-101|登录已失效/.test(String(err?.message || ''))) {
          this.lastAccount = null
          this.store?.setKv?.('bilibili_account', null)
          return { ok: false, reason: err?.message || 'B站登录已失效 (-101)', fresh }
        }
        this.logger.warn?.(`[大肥鱼陪伴] B站收件箱(${kind})拉取失败:`, err?.message || err)
      }
    }
    return { ok: true, fresh_count: fresh.length, fresh }
  }

  // ===================== 写入能力（严格权限门控 + 频控 + Outbox 回执） =====================

  _assertWriteQuota({ isCoin = false, coinCount = 1, bypassDailyLimit = false } = {}) {
    const cfg = this._cfg()
    const limits = cfg.limits || {}
    const writeDaily = Number(limits.write_daily ?? 10)
    const coinDaily = Number(limits.coin_daily ?? 2)
    const writeGapMs = Number(limits.write_gap_ms ?? 90000)
    const stats = this.store?.getBilibiliDailyStats?.(this._todayStr()) || { writes: 0, coins: 0 }
    if (!bypassDailyLimit && stats.writes >= writeDaily) {
      throw new BilibiliError(`今日 B站写入已达上限 (${stats.writes}/${writeDaily})`, { code: 'daily_limit' })
    }
    if (isCoin && stats.coins + coinCount > coinDaily) {
      throw new BilibiliError(`今日 B站投币已达上限 (${stats.coins}/${coinDaily})`, { code: 'coin_limit' })
    }
    if (this._writeInFlight) {
      throw new BilibiliError('B站已有写入请求进行中，请稍后再试', { code: 'minimum_gap' })
    }
    const effectiveGapMs = bypassDailyLimit ? Math.min(writeGapMs, 5000) : writeGapMs
    if (this.lastWriteAt > 0 && this.now() - this.lastWriteAt < effectiveGapMs) {
      const waitSec = Math.ceil((effectiveGapMs - (this.now() - this.lastWriteAt)) / 1000)
      throw new BilibiliError(`B站写入冷却中（剩余 ${waitSec}s）`, { code: 'minimum_gap' })
    }
  }

  async _uploadImage(filePath, cred) {
    if (!filePath || !existsSync(filePath)) return null
    const allowedRoots = [this.store?.dataDir, tmpdir()].filter(Boolean)
    const safePath = allowedRoots.length
      ? assertSafeLocalPath(filePath, allowedRoots, { mustExist: true, denySensitive: true })
      : filePath
    const bytes = await readFile(safePath)
    if (!bytes.length || bytes.length > 8 * 1024 * 1024) return null
    const info = detectBiliImageInfo(bytes)
    const form = new FormData()
    form.append('file_up', new Blob([bytes], { type: info.media_type }), `upload.${info.extension}`)
    form.append('category', 'daily')
    form.append('csrf', cred.bili_jct)
    const { response, payload } = await this._httpJson(`${HOST}/x/dynamic/feed/draw/upload_bfs`, {
      method: 'POST',
      body: form,
      cred,
    })
    if (!response.ok || payload?.code !== 0 || !payload?.data?.image_url) {
      throw new BilibiliError(`B站图片上传失败: ${payload?.message || response.status}`, { code: 'upload_failed' })
    }
    return {
      img_src: trustedBiliUrl(payload.data.image_url, { cdn: true }).href,
      img_width: Number(payload.data.image_width) || info.width,
      img_height: Number(payload.data.image_height) || info.height,
    }
  }

  async postComment({ bvid = '', oid = '', type = '1', root = '0', parent = '0', body = '', imagePath = '', mode = 'go', videoTitle = '' } = {}) {
    const cfg = this._cfg()
    const isSub = String(parent || '0') !== '0'
    const cleanBody = String(body || '').replace(/‹split›/g, ' ').trim().slice(0, 900)
    if (!cleanBody) return { ok: false, status: 'blocked', reason: '评论正文不能为空' }
    if (mode !== 'dry') {
      if (isSub && cfg.permissions?.reply !== true) return { ok: false, status: 'blocked', reason: 'B站回复通知权限未开启' }
      if (!isSub && cfg.permissions?.comment !== true) return { ok: false, status: 'blocked', reason: 'B站发评论权限未开启' }
    }

    let targetOid = oid ? biliId(oid) : ''
    let resolvedBvid = bvid ? normalizeBvid(bvid) : ''
    if (!targetOid && resolvedBvid) {
      const v = await this.video(resolvedBvid)
      targetOid = v.aid
      if (!videoTitle) videoTitle = v.title
    }
    if (!targetOid) return { ok: false, status: 'blocked', reason: '缺少有效的 bvid 或 oid' }

    const wantImg = Boolean(imagePath && existsSync(imagePath) && cfg.permissions?.image_reply !== false)
    if (mode === 'dry') {
      const rec = this.store?.recordBilibiliOutbox?.({
        kind: isSub ? 'reply' : 'comment',
        bvid: resolvedBvid,
        oid: targetOid,
        title: videoTitle,
        body: cleanBody,
        has_image: wantImg ? 1 : 0,
        status: 'dry_run',
      })
      return { ok: true, status: 'dry_run', bvid: resolvedBvid, oid: targetOid, body: cleanBody, has_image: wantImg, outbox_id: rec?.id }
    }

    const cred = this._cred()
    if (!cred) return { ok: false, status: 'blocked', reason: '尚未登录 B站账号' }
    this._checkBackoff()
    this._assertWriteQuota()
    this._writeInFlight = true
    try {
      const params = {
        oid: targetOid,
        type: biliId(type),
        root: biliId(String(root || '0'), { zero: true }),
        parent: biliId(String(parent || '0'), { zero: true }),
        message: cleanBody,
        plat: '1',
        csrf: cred.bili_jct,
      }
      let uploaded = null
      if (wantImg) {
        try { uploaded = await this._uploadImage(imagePath, cred) } catch (err) {
          this.logger.warn?.('[大肥鱼陪伴] B站评论配图上传失败，降级纯文字评论:', err?.message || err)
        }
        if (uploaded) params.pictures = JSON.stringify([uploaded])
      }

      const wbi = await this._getWbiKeys(cred)
      const sig = new URLSearchParams(signedWbi(params, wbi, this.now()))
      const qs = new URLSearchParams({ w_rid: sig.get('w_rid'), wts: sig.get('wts') }).toString()
      const { response, payload, code } = await this._httpJson(`${HOST}/x/v2/reply/add?${qs}`, {
        method: 'POST',
        body: new URLSearchParams(params).toString(),
        cred,
        contentType: 'application/x-www-form-urlencoded',
      })
      const ok = response.ok && code === 0
      const rpid = String(payload?.data?.rpid_str || payload?.data?.rpid || '')
      if (ok) this.lastWriteAt = this.now()
      const rec = this.store?.recordBilibiliOutbox?.({
        kind: isSub ? 'reply' : 'comment',
        bvid: resolvedBvid,
        oid: targetOid,
        rpid,
        title: videoTitle,
        body: cleanBody,
        has_image: uploaded ? 1 : 0,
        status: ok ? 'confirmed' : 'failed',
        error: ok ? '' : `HTTP ${response.status} code=${code} ${payload?.message || ''}`.trim(),
      })
      return {
        ok,
        status: ok ? 'confirmed' : 'failed',
        bvid: resolvedBvid,
        oid: targetOid,
        rpid,
        body: cleanBody,
        has_image: Boolean(uploaded),
        outbox_id: rec?.id,
        error: ok ? '' : (payload?.message || `code=${code}`),
      }
    } finally {
      this._writeInFlight = false
    }
  }

  async likeVideo(bvidInput, { like = true, mode = 'go', videoTitle = '' } = {}) {
    const cfg = this._cfg()
    const bvid = normalizeBvid(bvidInput)
    if (mode !== 'dry' && cfg.permissions?.like !== true) {
      return { ok: false, status: 'blocked', reason: 'B站自动点赞权限未开启' }
    }
    if (mode === 'dry') return { ok: true, status: 'dry_run', bvid, like }
    const cred = this._cred()
    if (!cred) return { ok: false, status: 'blocked', reason: '尚未登录 B站账号' }
    this._checkBackoff()
    this._assertWriteQuota()
    this._writeInFlight = true
    try {
      const { response, payload, code } = await this._httpJson(`${HOST}/x/web-interface/archive/like`, {
        method: 'POST',
        body: new URLSearchParams({ bvid, like: like ? '1' : '2', csrf: cred.bili_jct }).toString(),
        cred,
        contentType: 'application/x-www-form-urlencoded',
      })
      const already = code === 65006
      const ok = response.ok && (code === 0 || already)
      if (ok && !already) this.lastWriteAt = this.now()
      if (!already) {
        this.store?.recordBilibiliOutbox?.({
          kind: 'like',
          bvid,
          title: videoTitle,
          body: like ? '点赞视频' : '取消点赞',
          status: ok ? 'confirmed' : 'failed',
          error: ok ? '' : `code=${code} ${payload?.message || ''}`.trim(),
        })
      }
      return { ok, status: ok ? 'confirmed' : 'failed', bvid, already }
    } finally {
      this._writeInFlight = false
    }
  }

  async coinVideo(bvidInput, { multiply = 1, selectLike = true, mode = 'go', videoTitle = '' } = {}) {
    const cfg = this._cfg()
    const bvid = normalizeBvid(bvidInput)
    const count = multiply === 2 ? 2 : 1
    if (mode !== 'dry' && cfg.permissions?.coin !== true) {
      return { ok: false, status: 'blocked', reason: 'B站自动投币权限未开启' }
    }
    if (mode === 'dry') return { ok: true, status: 'dry_run', bvid, multiply: count }
    const cred = this._cred()
    if (!cred) return { ok: false, status: 'blocked', reason: '尚未登录 B站账号' }
    this._checkBackoff()
    this._assertWriteQuota({ isCoin: true, coinCount: count })
    this._writeInFlight = true
    try {
      const { response, payload, code } = await this._httpJson(`${HOST}/x/web-interface/coin/add`, {
        method: 'POST',
        body: new URLSearchParams({ bvid, multiply: String(count), select_like: selectLike ? '1' : '0', csrf: cred.bili_jct }).toString(),
        cred,
        contentType: 'application/x-www-form-urlencoded',
      })
      const already = code === 34005
      const ok = response.ok && (code === 0 || already)
      if (ok && !already) this.lastWriteAt = this.now()
      if (!already) {
        this.store?.recordBilibiliOutbox?.({
          kind: 'coin',
          bvid,
          title: videoTitle,
          body: `投币 ×${count}`,
          status: ok ? 'confirmed' : 'failed',
          error: ok ? '' : `code=${code} ${payload?.message || ''}`.trim(),
        })
      }
      return { ok, status: ok ? 'confirmed' : 'failed', bvid, multiply: count, already }
    } finally {
      this._writeInFlight = false
    }
  }

  _getDmDeviceId() {
    let devId = this.store?.getKv?.('bilibili_dm_device_id', '')
    if (!devId) {
      devId = randomUUID()
      this.store?.setKv?.('bilibili_dm_device_id', devId)
    }
    return devId
  }

  _isDmUidAllowed(uid) {
    const cfg = this._cfg()
    const clean = String(uid || '').trim()
    const ownerUid = String(cfg.owner_uid || '').trim()
    if (ownerUid && clean === ownerUid) return true
    const scope = cfg.dm_scope || 'allowlist'
    if (scope === 'all') return true
    const list = (Array.isArray(cfg.dm_allowed_uids) ? cfg.dm_allowed_uids : []).map(x => String(x || '').trim()).filter(Boolean)
    return list.includes(clean)
  }

  async listDmSessions({ size = 20 } = {}) {
    const data = await this._apiGet('/session_svr/v1/session_svr/get_sessions', {
      session_type: 4,
      group_fold: 0,
      unfollow_fold: 0,
      sort_rule: 2,
      size: Math.min(50, Math.max(1, Number(size) || 20)),
      build: 0,
      mobi_app: 'web',
    }, { host: DM_HOST, authRequired: true })
    const rows = Array.isArray(data.session_list) ? data.session_list : []
    return {
      items: rows
        .filter(r => Number(r.session_type) === 1 && !Number(r.system_msg_type || 0))
        .map(r => {
          let preview = ''
          try {
            const c = JSON.parse(String(r.last_msg?.content || '{}'))
            preview = cleanHtmlText(c.content || c.text || '', 120)
          } catch {}
          return {
            talker_uid: String(r.talker_id || ''),
            unread_count: Number(r.unread_count || 0),
            last_timestamp: Number(r.last_msg?.timestamp || 0),
            last_text: preview,
          }
        }),
    }
  }

  async readDmHistory(talkerUid, { size = 20 } = {}) {
    const uid = biliId(String(talkerUid || '').trim())
    const data = await this._apiGet('/svr_sync/v1/svr_sync/fetch_session_msgs', {
      talker_id: uid,
      session_type: 1,
      size: Math.min(30, Math.max(1, Number(size) || 20)),
      begin_seqno: '0',
    }, { host: DM_HOST, signed: true, authRequired: true })
    const rawMsgs = Array.isArray(data.messages) ? data.messages : []
    const withdrawn = new Set()
    const parsed = rawMsgs.map(row => {
      const type = Number(row.msg_type ?? 1)
      const key = String(row.msg_key ?? row.msg_seqno ?? '')
      const seqno = Number(row.msg_seqno || 0)
      let text = String(row.content ?? '')
      try {
        const obj = exactJson(text)
        if (type === 5) {
          withdrawn.add(String(obj.msg_key_str ?? obj.msg_key ?? obj))
        } else if (type === 1) {
          text = String(obj.content ?? obj.text ?? text)
        } else if (type === 2) {
          text = '[图片]'
        } else if (type === 7 || type === 10 || type === 11 || type === 12) {
          const title = String(obj.title || obj.content || obj.text || '').trim()
          const bvid = String(obj.bvid || obj.id || '').trim()
          text = title ? `[分享: ${title}${bvid ? ` (${bvid})` : ''}]` : '[分享卡片]'
        } else {
          text = String(obj.content ?? obj.text ?? obj.title ?? '').trim()
        }
      } catch {
        if (type === 2) text = '[图片]'
        else if (type !== 1) text = ''
      }
      return {
        msg_key: key,
        msg_seqno: seqno,
        sender_uid: String(row.sender_uid || ''),
        timestamp: Number(row.timestamp || 0),
        msg_type: type,
        text: cleanHtmlText(text, 600),
      }
    })
    const SUPPORTED_DM_TYPES = new Set([1, 2, 7, 10, 11, 12])
    const messages = parsed
      .filter(m => SUPPORTED_DM_TYPES.has(m.msg_type) && !withdrawn.has(m.msg_key) && m.text)
      .sort((a, b) => (a.timestamp - b.timestamp) || (a.msg_seqno - b.msg_seqno))
    return { talker_uid: uid, messages }
  }

  async checkDmInbox() {
    const cred = this._cred()
    if (!cred) return { ok: false, reason: '尚未登录 B站账号', fresh: [] }
    const cfg = this._cfg()
    let selfMid = this.lastAccount?.mid || ''
    if (!selfMid || (this.now() - Number(this.lastAccount?.verified_at || 0)) >= 15 * 60000) {
      const v = await this.verifyLogin({ force: true })
      if (!v.ok) return { ok: false, reason: v.reason || 'B站登录已失效', fresh: [] }
      selfMid = v.account?.mid || ''
    }
    const scope = cfg.dm_scope || 'allowlist'
    const ownerUid = String(cfg.owner_uid || '').trim()
    let targetUids = []
    if (scope === 'allowlist') {
      targetUids = [
        ...( /^\d+$/.test(ownerUid) ? [ownerUid] : [] ),
        ...(Array.isArray(cfg.dm_allowed_uids) ? cfg.dm_allowed_uids : []).map(x => String(x || '').trim()).filter(x => /^\d+$/.test(x)),
      ]
    } else {
      try {
        const sess = await this.listDmSessions({ size: 20 })
        targetUids = sess.items.map(s => s.talker_uid).filter(Boolean)
      } catch (err) {
        if (err?.code === 'authentication_required' || err?.server_code === -101 || /未登录|-101|登录已失效/.test(String(err?.message || ''))) {
          this.lastAccount = null
          this.store?.setKv?.('bilibili_account', null)
          return { ok: false, reason: err?.message || 'B站登录已失效 (-101)', fresh: [] }
        }
        throw err
      }
    }
    const nowMs = this.now()
    const STALE_DM_MS = 2 * 3600 * 1000 // 超过 2 小时前的历史老私信仅留档标已读，不翻旧账回复
    const fresh = []
    for (const uid of [...new Set(targetUids)].slice(0, 15)) {
      try {
        const hist = await this.readDmHistory(uid, { size: 15 })
        for (const m of hist.messages) {
          if (selfMid && m.sender_uid === selfMid) continue
          const msgMs = m.timestamp > 0 ? m.timestamp * 1000 : nowMs
          const isStale = (nowMs - msgMs) > STALE_DM_MS
          const replyKey = `bili:dm:${uid}:${m.msg_key || m.timestamp}`
          const isNew = this.store?.markBilibiliInboxSeen?.({
            reply_key: replyKey,
            kind: 'dm',
            object_type: 'dm',
            oid: uid,
            root_id: uid,
            parent_id: m.msg_key || String(m.timestamp),
            author_uid: m.sender_uid,
            author_name: `UID:${m.sender_uid}`,
            title: 'B站私信',
            content: m.text,
            handled: isStale ? 1 : 0,
            created_at: msgMs,
          })
          if (isNew && !isStale) {
            fresh.push({ reply_key: replyKey, kind: 'dm', author_uid: m.sender_uid, content: m.text, timestamp: m.timestamp })
          }
        }
      } catch (err) {
        if (err?.code === 'authentication_required' || err?.server_code === -101 || /未登录|-101|登录已失效/.test(String(err?.message || ''))) {
          this.lastAccount = null
          this.store?.setKv?.('bilibili_account', null)
          return { ok: false, reason: err?.message || 'B站登录已失效 (-101)', fresh }
        }
        this.logger.warn?.(`[大肥鱼陪伴] B站私信拉取失败 (uid=${uid}):`, err?.message || err)
      }
    }
    return { ok: true, checked_uids: targetUids.length, fresh_count: fresh.length, fresh }
  }

  async sendDm({ recipientUid = '', body = '', mode = 'go', split = true, maxParts = 4, sleepFn = null, bypassDailyLimit = false } = {}) {
    const cfg = this._cfg()
    const uid = biliId(String(recipientUid || '').trim())
    const rawBody = String(body || '').trim()
    if (!rawBody) return { ok: false, status: 'blocked', reason: '私信内容不能为空（1~300字）' }
    const parts = (split !== false
      ? smartSegmentText(rawBody, { enabled: true, maxParts: Math.max(1, Math.min(6, Number(maxParts) || 4)), minChars: 4 })
      : [rawBody.replace(/[‹›<>]split[‹›<>]/gi, ' ').trim()]
    ).map(p => String(p || '').trim().slice(0, 300)).filter(Boolean)
    if (!parts.length) return { ok: false, status: 'blocked', reason: '私信内容不能为空（1~300字）' }
    const joinedBody = parts.join('\n').slice(0, 900)

    if (mode !== 'dry') {
      if (cfg.permissions?.direct_message !== true) {
        return { ok: false, status: 'blocked', reason: 'B站发私信权限未开启（请在面板「B站渠道」勾选允许发私信）' }
      }
      if (!this._isDmUidAllowed(uid)) {
        return { ok: false, status: 'blocked', reason: `目标 UID ${uid} 不在 B站私信白名单内，已拦截发送` }
      }
    }
    if (mode === 'dry') {
      const rec = this.store?.recordBilibiliOutbox?.({
        kind: 'dm',
        oid: uid,
        title: `私信 UID:${uid}`,
        body: joinedBody,
        status: 'dry_run',
      })
      return { ok: true, status: 'dry_run', recipient_uid: uid, body: joinedBody, parts, outbox_id: rec?.id }
    }

    const cred = this._cred()
    if (!cred) return { ok: false, status: 'blocked', reason: '尚未登录 B站账号' }
    this._checkBackoff()
    this._assertWriteQuota({ bypassDailyLimit })

    const senderUid = this.lastAccount?.mid || (await this.verifyLogin({ force: true })).account?.mid || cred.dede_user_id
    if (!senderUid) return { ok: false, status: 'blocked', reason: '未能确认发送者 B站 UID' }

    const waiter = typeof sleepFn === 'function' ? sleepFn : (ms => new Promise(r => setTimeout(r, ms)))
    const msgKeys = []
    let lastError = ''
    let sentCount = 0

    for (let i = 0; i < parts.length; i++) {
      const chunk = parts[i]
      if (i > 0) {
        const delayMs = Math.min(2200, computeSegmentDelayMs(chunk, 800))
        if (delayMs > 0) await waiter(delayMs)
      }
      const params = {
        'msg[sender_uid]': biliId(String(senderUid)),
        'msg[receiver_id]': uid,
        'msg[receiver_type]': '1',
        'msg[msg_type]': '1',
        'msg[msg_status]': '0',
        'msg[timestamp]': String(Math.floor(this.now() / 1000)),
        'msg[dev_id]': this._getDmDeviceId(),
        'msg[content]': JSON.stringify({ content: chunk }),
        csrf: cred.bili_jct,
      }
      const { response, payload, code } = await this._httpJson(`${DM_HOST}/web_im/v1/web_im/send_msg`, {
        method: 'POST',
        body: new URLSearchParams(params).toString(),
        cred,
        contentType: 'application/x-www-form-urlencoded',
        referer: 'https://message.bilibili.com/',
      })
      const ok = response.ok && code === 0
      if (ok) {
        sentCount++
        const mk = String(payload?.data?.msg_key_str || payload?.data?.msg_key || '')
        if (mk) msgKeys.push(mk)
      } else {
        lastError = `HTTP ${response.status} code=${code} ${payload?.message || ''}`.trim()
        break
      }
    }

    const ok = sentCount > 0 && sentCount === parts.length
    const status = ok ? 'confirmed' : (sentCount > 0 ? 'partial' : 'failed')
    if (sentCount > 0) this.lastWriteAt = this.now()
    const rec = this.store?.recordBilibiliOutbox?.({
      kind: 'dm',
      oid: uid,
      rpid: msgKeys[msgKeys.length - 1] || '',
      title: `私信 UID:${uid}`,
      body: joinedBody,
      status,
      error: ok ? '' : lastError,
    })
    return {
      ok,
      status,
      recipient_uid: uid,
      msg_key: msgKeys[msgKeys.length - 1] || '',
      msg_keys: msgKeys,
      parts,
      sent_count: sentCount,
      body: joinedBody,
      outbox_id: rec?.id,
      error: ok ? '' : lastError,
    }
  }

  async postDynamic({ body = '', imagePath = '', mode = 'go' } = {}) {
    const cfg = this._cfg()
    const cleanBody = String(body || '').trim().slice(0, 1500)
    if (!cleanBody) return { ok: false, status: 'blocked', reason: '动态正文不能为空' }
    if (mode !== 'dry' && cfg.permissions?.dynamic !== true) {
      return { ok: false, status: 'blocked', reason: 'B站发动态权限未开启' }
    }
    const wantImg = Boolean(imagePath && existsSync(imagePath) && cfg.permissions?.image_reply !== false)
    if (mode === 'dry') {
      this.store?.recordBilibiliOutbox?.({ kind: 'dynamic', body: cleanBody, has_image: wantImg ? 1 : 0, status: 'dry_run' })
      return { ok: true, status: 'dry_run', body: cleanBody, has_image: wantImg }
    }
    const cred = this._cred()
    if (!cred) return { ok: false, status: 'blocked', reason: '尚未登录 B站账号' }
    this._checkBackoff()
    this._assertWriteQuota()
    let uploaded = null
    if (wantImg) {
      try { uploaded = await this._uploadImage(imagePath, cred) } catch {}
    }
    const reqBody = {
      csrf: cred.bili_jct,
      dyn_req: {
        content: { contents: [{ raw_text: cleanBody, type: 1, biz_id: '' }] },
        scene: uploaded ? 2 : 1,
        ...(uploaded ? { pics: [uploaded] } : {}),
        meta: { app_meta: { from: 'create.dynamic.web', mobi_app: 'web' } },
      },
    }
    const wbi = await this._getWbiKeys(cred)
    const sig = new URLSearchParams(signedWbi({ platform: 'web', csrf: cred.bili_jct }, wbi, this.now()))
    const qs = new URLSearchParams({ w_rid: sig.get('w_rid'), wts: sig.get('wts'), platform: 'web', csrf: cred.bili_jct }).toString()
    const { response, payload, code } = await this._httpJson(`${HOST}/x/dynamic/feed/create/dyn?${qs}`, {
      method: 'POST',
      body: JSON.stringify(reqBody),
      cred,
      contentType: 'application/json',
      referer: 'https://t.bilibili.com/',
    })
    const ok = response.ok && code === 0
    const dynId = String(payload?.data?.dyn_id_str || payload?.data?.dyn_id || '')
    if (ok) this.lastWriteAt = this.now()
    this.store?.recordBilibiliOutbox?.({
      kind: 'dynamic',
      rpid: dynId,
      body: cleanBody,
      has_image: uploaded ? 1 : 0,
      status: ok ? 'confirmed' : 'failed',
      error: ok ? '' : `code=${code} ${payload?.message || ''}`.trim(),
    })
    return { ok, status: ok ? 'confirmed' : 'failed', dyn_id: dynId, body: cleanBody, has_image: Boolean(uploaded) }
  }
}
