/**
 * DeepSeek 官方 Search API 以图搜图 / 以文搜图客户端
 *
 * 直连 POST https://api.deepseek.com/v1/tools/search（与 DeepSeek 网页端同源），
 * 复用 DSH 官方 ctx.deepseekAuth 凭据（账号登录或 DEEPSEEK_API_KEY），
 * 支持：
 *   - image_to_image（反向搜图，支持裸传 base64 免图床 + region 局部框选裁剪 + 可选 query 图文混搜）
 *   - text_to_image（以文搜图）
 */

import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'

export const DEEPSEEK_SEARCH_PATH = '/v1/tools/search'
export const DEFAULT_DEEPSEEK_SEARCH_ENDPOINT = 'https://api.deepseek.com/v1/tools/search'
export const MAX_IMAGE_BYTES = 32 * 1024 * 1024 // DeepSeek Search API 32 MiB 上限
export const MAX_IMAGE_URL_CHARS = 8192
export const MAX_ORI_QUESTION_CHARS = 128
const DEFAULT_TIMEOUT_MS = 20_000
const USER_AGENT = 'deepseek-harness/0.4.0'

/** 从 attachmentId ("sha256:xxxx...") 或 sha256 生成稳定短编号 "img_xxxxxxxx" */
export function shortImageId(attachmentIdOrSha) {
  const raw = String(attachmentIdOrSha || '').trim().toLowerCase()
  const hex = raw.startsWith('sha256:') ? raw.slice(7) : raw
  const clean = hex.replace(/[^a-f0-9]/g, '')
  return clean.length >= 8 ? `img_${clean.slice(0, 8)}` : ''
}

/** 判断附件名是否属于系统注入（视觉记忆 / 自己发出的表情包），而非对方发来的图 */
export function isSystemInjectedAttachmentName(name) {
  const nm = String(name || '').trim().toLowerCase()
  return nm.startsWith('visual-memory-') || nm.startsWith('last-sent-sticker')
}

/** 提取一条 user 消息里真正属于对方说的话的简短预览（跳过系统提示和括号注入） */
function extractUserContextPreview(content, maxChars = 64) {
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const blk of content) {
    if (blk?.type !== 'text') continue
    const t = String(blk.text || '').trim()
    if (!t) continue
    if (t.startsWith('<system-reminder>') || t.startsWith('【系统') || t.startsWith('[视觉记忆参考图') || t.startsWith('[你上一条刚发给对方的表情包') || t.startsWith('[对方发来的图片')) continue
    parts.push(t.replace(/\s+/gu, ' '))
  }
  const joined = parts.join(' ').trim()
  if (!joined) return ''
  return joined.length > maxChars ? `${joined.slice(0, maxChars)}…` : joined
}

/**
 * 从会话消息中倒序收集「真正由对方发来的图片」列表（1=最新，按 attachmentId 去重，自动跳过视觉记忆和自己发的表情包）
 */
export function collectSessionInboundImages(messages, { limit = 12 } = {}) {
  if (!Array.isArray(messages) || messages.length === 0) return []
  const maxItems = Math.max(1, Math.min(30, Number(limit) || 12))
  const seen = new Set()
  const out = []
  for (let i = messages.length - 1; i >= 0 && out.length < maxItems; i--) {
    const m = messages[i]
    if (m?.role !== 'user' || !Array.isArray(m.content)) continue
    const ctxText = extractUserContextPreview(m.content)
    for (let j = m.content.length - 1; j >= 0 && out.length < maxItems; j--) {
      const blk = m.content[j]
      if (blk?.type !== 'image' || !blk.attachment?.attachmentId) continue
      const att = blk.attachment
      if (isSystemInjectedAttachmentName(att.name)) continue
      const aid = String(att.attachmentId)
      if (seen.has(aid)) continue
      seen.add(aid)
      out.push({
        index: out.length + 1,
        image_id: shortImageId(aid) || `img_${out.length + 1}`,
        attachment_id: aid,
        attachment: att,
        name: String(att.name || ''),
        width: Number.isFinite(att.width) ? att.width : null,
        height: Number.isFinite(att.height) ? att.height : null,
        context: ctxText,
      })
    }
  }
  return out
}

/** 按 image_id（支持 img_xxxxxxxx / xxxxxxxx / sha256:xxxx 前缀）或 1-based index 定位目标图片 */
export function findSessionInboundImage(items, { imageId = '', index = null } = {}) {
  if (!Array.isArray(items) || items.length === 0) return null
  const rawId = String(imageId || '').trim().toLowerCase()
  if (rawId) {
    const cleanHex = rawId.replace(/^#/, '').replace(/^img_/, '').replace(/^sha256:/, '')
    const hit = items.find(it => {
      const idLow = String(it.image_id || '').toLowerCase()
      const aidLow = String(it.attachment_id || '').toLowerCase()
      const aidHex = aidLow.startsWith('sha256:') ? aidLow.slice(7) : aidLow
      return idLow === rawId || idLow === `img_${cleanHex}` || aidLow === rawId || (cleanHex.length >= 6 && aidHex.startsWith(cleanHex))
    })
    return hit || null
  }
  if (index != null && index !== '') {
    const idx = Math.round(Number(index))
    if (Number.isInteger(idx) && idx >= 1 && idx <= items.length) {
      return items[idx - 1]
    }
    return null
  }
  return items[0]
}

/** 兜底从 dataDir/inbound-originals 目录按 image_id 前缀找回被压缩出上下文的历史原图 */
export async function findInboundOriginalById(dataDir, imageId) {
  const dir = dataDir ? join(dataDir, 'inbound-originals') : ''
  const cleanHex = String(imageId || '').trim().toLowerCase().replace(/^#/, '').replace(/^img_/, '').replace(/^sha256:/, '')
  if (!dir || cleanHex.length < 6 || !/^[a-f0-9]+$/.test(cleanHex)) return null
  try {
    const names = await readdir(dir)
    const prefix8 = cleanHex.slice(0, 8)
    const match = names.find(n => {
      const low = n.toLowerCase()
      if (low.startsWith(cleanHex)) return true
      // 兼容北京时间命名：YYYYMMDD_HHMMSS_<sha8>.<ext>
      const m = /^\d{8}_\d{6}_([a-f0-9]{8,})\./.exec(low)
      return Boolean(m && (m[1].startsWith(prefix8) || cleanHex.startsWith(m[1])))
    })
    if (!match) return null
    const full = join(dir, match)
    const bytes = await readLocalImageForSearch(full)
    return { bytes, filePath: full, name: match, image_id: `img_${cleanHex.slice(0, 8)}` }
  } catch {
    return null
  }
}

/** 校验并归一化 region 裁剪框（归一化坐标 0..1，全图时省略） */
export function normalizeRegion(region) {
  if (region == null) return undefined
  if (typeof region !== 'object' || Array.isArray(region)) {
    throw new Error('region 必须是包含 x_min/y_min/x_max/y_max 的对象')
  }
  const xMin = region.x_min === undefined ? 0 : Number(region.x_min)
  const yMin = region.y_min === undefined ? 0 : Number(region.y_min)
  const xMax = region.x_max === undefined ? 1 : Number(region.x_max)
  const yMax = region.y_max === undefined ? 1 : Number(region.y_max)
  for (const [k, v] of [['x_min', xMin], ['y_min', yMin], ['x_max', xMax], ['y_max', yMax]]) {
    if (!Number.isFinite(v) || v < 0 || v > 1) {
      throw new Error(`region.${k} 必须是 0 到 1 之间的数字`)
    }
  }
  if (xMin >= xMax || yMin >= yMax) {
    throw new Error('region 必须满足 x_min < x_max 且 y_min < y_max')
  }
  if (xMin === 0 && yMin === 0 && xMax === 1 && yMax === 1) return undefined
  return {
    x_min: Number(xMin.toFixed(4)),
    y_min: Number(yMin.toFixed(4)),
    x_max: Number(xMax.toFixed(4)),
    y_max: Number(yMax.toFixed(4)),
  }
}

/** 校验图片外链（仅允许 http/https，无认证信息，<= 8192 字符） */
export function validateImageUrl(raw) {
  const s = String(raw || '').trim()
  if (!s) throw new Error('image_url 不能为空')
  if (s.length > MAX_IMAGE_URL_CHARS) throw new Error(`image_url 长度不能超过 ${MAX_IMAGE_URL_CHARS} 字符`)
  let parsed
  try { parsed = new URL(s) } catch { throw new Error('image_url 不是合法的 URL') }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('image_url 仅支持 http/https 协议')
  }
  if (parsed.username || parsed.password) {
    throw new Error('image_url 不允许包含用户名或密码')
  }
  return s
}

/** 剥离 data:image/...;base64, 前缀，返回裸 base64 */
export function stripBase64Prefix(raw) {
  const s = String(raw || '').trim()
  const idx = s.indexOf(';base64,')
  if (s.startsWith('data:') && idx !== -1) return s.slice(idx + 8).trim()
  return s
}

/** 把原始问题裁剪到 DeepSeek API 的 128 字符限制内 */
export function boundOriginalQuestion(question) {
  const collapsed = String(question || '').replace(/\s+/gu, ' ').trim()
  if (!collapsed) return undefined
  return Array.from(collapsed).slice(0, MAX_ORI_QUESTION_CHARS).join('')
}

/** 规范化 URL 用于结果去重（合并仅 percent-encoding 大小写不同的同一网页） */
export function canonicalizeResultUrl(raw) {
  const s = String(raw || '').trim()
  if (!s) return ''
  try {
    const u = new URL(s)
    let path = u.pathname
    try { path = decodeURIComponent(path) } catch {}
    return `${u.protocol}//${u.host.toLowerCase()}${path}${u.search}`.replace(/\/+$/, '')
  } catch {
    return s.toLowerCase()
  }
}

/** 精简并去重 DeepSeek Search API 返回结果，控制上下文占用 */
export function normalizeImageSearchResults(payload, { maxSnippetChars = 280 } = {}) {
  const rawList = Array.isArray(payload?.results) ? payload.results : []
  const seen = new Set()
  const results = []
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue
    const url = String(item.url || '').trim()
    if (!url) continue
    const canon = canonicalizeResultUrl(url)
    if (canon && seen.has(canon)) continue
    if (canon) seen.add(canon)

    const title = String(item.title || '').trim()
    const site = String(item.site_name || item.source || '').trim()
    const date = typeof item.date === 'string' && item.date.trim() ? item.date.trim() : undefined
    const rawSnippet = String(item.snippet || item.summary || '').replace(/\s+/gu, ' ').trim()
    const snippet = rawSnippet.length > maxSnippetChars
      ? `${rawSnippet.slice(0, maxSnippetChars)}…`
      : rawSnippet
    const imgField = item.image
    const imageUrl = typeof imgField === 'string'
      ? imgField.trim()
      : (imgField && typeof imgField === 'object' && typeof imgField.url === 'string' ? imgField.url.trim() : '')

    const entry = { title, url }
    if (site) entry.site = site
    if (date) entry.date = date
    if (snippet) entry.snippet = snippet
    if (imageUrl) entry.image_url = imageUrl
    results.push(entry)
  }
  return results
}

/** 通过 DSH 官方 ctx.deepseekAuth（或环境变量 DEEPSEEK_API_KEY）解析请求凭据与端点 */
export async function resolveDeepSeekSearchAuth({ deepseekAuth = null, route = undefined, env = process.env, signal = undefined } = {}) {
  if (deepseekAuth && typeof deepseekAuth.authorize === 'function') {
    const auth = await deepseekAuth.authorize({
      consumer: 'dsh-dafeiyu-companion',
      accepts: ['account', 'api-key'],
      billing: 'auto',
      route,
      destination: { path: DEEPSEEK_SEARCH_PATH },
    }, signal)
    if (auth?.endpoint && auth?.headers) {
      return {
        endpoint: auth.endpoint,
        headers: { ...auth.headers },
        kind: auth.kind || 'account',
        reject: typeof auth.reject === 'function' ? auth.reject : null,
        revoked: auth.revoked || null,
      }
    }
  }
  const apiKey = String(env?.DEEPSEEK_API_KEY || '').trim()
  if (apiKey) {
    return {
      endpoint: DEFAULT_DEEPSEEK_SEARCH_ENDPOINT,
      headers: { authorization: `Bearer ${apiKey}` },
      kind: 'api-key',
      reject: null,
      revoked: null,
    }
  }
  throw new Error('未找到可用的 DeepSeek 凭据：请先在 DSH 登录 DeepSeek 账号，或配置 DEEPSEEK_API_KEY')
}

/** 构造请求体（纯函数，便于单测验证严格符合 DeepSeek Search API 契约） */
export function buildDeepSeekImageSearchBody({
  mode = 'image_to_image',
  query = '',
  imageBytes = null,
  imageBase64 = '',
  imageUrl = '',
  region = undefined,
  count = 8,
  oriQuestion = '',
  needContent = false,
} = {}) {
  const m = mode === 'text_to_image' ? 'text_to_image' : 'image_to_image'
  const clampedCount = Math.max(1, Math.min(20, Math.round(Number(count) || 8)))
  const q = String(query || '').trim()
  const ori = boundOriginalQuestion(oriQuestion)

  if (m === 'text_to_image') {
    if (!q) throw new Error('text_to_image 模式必须提供搜索关键词 query')
    const body = {
      type: 'text_to_image',
      query: q.slice(0, 10_000),
      count: clampedCount,
      need_content: Boolean(needContent),
    }
    if (ori) body.ori_question = ori
    return body
  }

  // image_to_image
  const image = {}
  if (imageBytes && imageBytes.byteLength > 0) {
    if (imageBytes.byteLength > MAX_IMAGE_BYTES) {
      throw new Error(`图片超过 32 MiB 上限（当前 ${(imageBytes.byteLength / 1024 / 1024).toFixed(1)} MiB）`)
    }
    image.base64 = Buffer.from(imageBytes).toString('base64')
  } else if (imageBase64) {
    const clean = stripBase64Prefix(imageBase64)
    if (!clean) throw new Error('图片 base64 内容为空')
    const approxBytes = Math.floor(clean.length * 3 / 4)
    if (approxBytes > MAX_IMAGE_BYTES) throw new Error('图片超过 32 MiB 上限')
    image.base64 = clean
  } else if (imageUrl) {
    image.url = validateImageUrl(imageUrl)
  } else {
    throw new Error('image_to_image 模式需要提供图片（当前会话暂无已收到的图片，也没有传入 file_path 或 image_url）')
  }

  const normRegion = normalizeRegion(region)
  if (normRegion) image.region = normRegion

  const body = {
    type: 'image_to_image',
    image,
    count: clampedCount,
    need_content: Boolean(needContent),
  }
  if (q) body.query = q.slice(0, 10_000)
  if (ori) body.ori_question = ori
  return body
}

/** 检测图片魔数头（防止误把非图片文件当作图片上传） */
export function isSupportedImageBytes(buf) {
  if (!buf || buf.byteLength < 12) return false
  const b = buf instanceof Uint8Array ? buf : Buffer.from(buf)
  // JPEG: FF D8 FF
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return true
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return true
  // GIF: GIF8
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return true
  // WebP: RIFF....WEBP
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
      b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return true
  return false
}

/** 读取本地图片文件并校验大小与图片魔数头 */
export async function readLocalImageForSearch(filePath) {
  const st = await stat(filePath)
  if (!st.isFile()) throw new Error('file_path 不是有效文件')
  if (st.size <= 0) throw new Error('图片文件为空')
  if (st.size > MAX_IMAGE_BYTES) {
    throw new Error(`图片文件超过 32 MiB 上限（当前 ${(st.size / 1024 / 1024).toFixed(1)} MiB）`)
  }
  const bytes = await readFile(filePath)
  if (!isSupportedImageBytes(bytes)) {
    throw new Error('file_path 不是支持的图片格式（仅支持 JPEG/PNG/GIF/WebP）')
  }
  return bytes
}

/** 创建带轻量限速（<=4 QPS）的 DeepSeek 以图搜图客户端 */
export function createDeepSeekImageSearcher({ fetchImpl = globalThis.fetch, now = () => Date.now(), maxQps = 4, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const recentStarts = []

  async function waitSlot() {
    const limit = Math.max(1, Number(maxQps) || 4)
    for (;;) {
      const t = now()
      while (recentStarts.length > 0 && recentStarts[0] < t - 1000) recentStarts.shift()
      if (recentStarts.length < limit) {
        recentStarts.push(t)
        return
      }
      const waitMs = Math.max(20, recentStarts[0] + 1005 - t)
      await new Promise(resolve => setTimeout(resolve, waitMs))
    }
  }

  return {
    async search({
      mode = 'image_to_image',
      query = '',
      imageBytes = null,
      imageBase64 = '',
      imageUrl = '',
      region = undefined,
      count = 8,
      oriQuestion = '',
      deepseekAuth = null,
      route = undefined,
      env = process.env,
      signal = undefined,
    } = {}) {
      const body = buildDeepSeekImageSearchBody({
        mode, query, imageBytes, imageBase64, imageUrl, region, count, oriQuestion,
      })
      const auth = await resolveDeepSeekSearchAuth({ deepseekAuth, route, env, signal })
      await waitSlot()

      const signals = []
      if (signal) signals.push(signal)
      if (auth.revoked) signals.push(auth.revoked)
      if (typeof AbortSignal?.timeout === 'function' && timeoutMs > 0) {
        signals.push(AbortSignal.timeout(timeoutMs))
      }
      const combinedSignal = signals.length > 1 && typeof AbortSignal?.any === 'function'
        ? AbortSignal.any(signals)
        : signals[0]

      const resp = await fetchImpl(auth.endpoint, {
        method: 'POST',
        redirect: 'error',
        headers: {
          ...auth.headers,
          'content-type': 'application/json',
          accept: 'application/json',
          'user-agent': USER_AGENT,
        },
        body: JSON.stringify(body),
        ...(combinedSignal ? { signal: combinedSignal } : {}),
      })

      if (!resp.ok) {
        let detail = ''
        try {
          const errJson = await resp.json()
          detail = typeof errJson?.error === 'string'
            ? errJson.error
            : (errJson?.error?.message || errJson?.message || '')
        } catch {}
        if (resp.status === 401 && auth.reject) {
          try { await auth.reject() } catch {}
        }
        throw new Error(`DeepSeek 识图搜索请求失败 (HTTP ${resp.status})${detail ? `: ${detail}` : ''}`)
      }

      const json = await resp.json()
      const results = normalizeImageSearchResults(json)
      return {
        ok: true,
        mode: body.type,
        region: body.image?.region || null,
        count: results.length,
        results,
      }
    },
  }
}
