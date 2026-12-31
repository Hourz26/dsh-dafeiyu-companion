/**
 * QQ 小程序卡片 / JSON / XML 分享卡片解析器
 * 重点支持 B站、百度贴吧等 App 分享到 QQ 后变成的小程序卡片，自动提取并还原为干净的可访问网页链接。
 */

import { decodeHtmlEntities } from './shared/net-safe.mjs'

const SHORT_LINK_HOSTS = new Set([
  'b23.tv',
  'b23.wtf',
  'bili2233.cn',
  'jump2.bdimg.com',
  'xhslink.com',
  'v.douyin.com',
  't.cn',
])

const TRACKING_PARAMS = new Set([
  'share_source', 'share_medium', 'share_plat', 'share_session_id',
  'share_tag', 'share_times', 'share_from', 'bbid', 'ts', 'vd_source',
  'spm_id_from', 'from_spmid', 'buvid', 'unique_k', 'is_story_h5',
  'mid', 'p_ts', 'share_id', 'utm_source', 'utm_medium', 'utm_campaign',
  'utm_term', 'utm_content', 'from', 'isappinstalled', 'scene', 'subscene',
  'clicktime', 'enterid', 'pass_ticket', 'wx_header', 'tb_share_id',
  'share_token', 'client_type', 'fr',
])

function safeStr(v) {
  return typeof v === 'string' ? v.trim() : ''
}

function isHttpUrl(v) {
  return /^https?:\/\/[^\s"'<>]+/i.test(safeStr(v))
}

function isQqMiniJumpUrl(url) {
  return /^https?:\/\/m\.q\.qq\.com\//i.test(safeStr(url))
}

/** 清洗常见追踪参数，尽量保留干净直链 */
export function cleanShareUrl(rawUrl) {
  const s = safeStr(rawUrl).replace(/&amp;/g, '&')
  if (!isHttpUrl(s)) return s
  try {
    const u = new URL(s)
    // 贴吧帖子页：统一规范为 https://tieba.baidu.com/p/<tid>
    if (/(?:^|\.)tieba\.baidu\.com$/i.test(u.hostname)) {
      const m = u.pathname.match(/\/p\/(\d+)/)
      if (m) return `https://tieba.baidu.com/p/${m[1]}`
      const tid = u.searchParams.get('kz') || u.searchParams.get('tid') || u.searchParams.get('thread_id')
      if (tid && /^\d+$/.test(tid)) return `https://tieba.baidu.com/p/${tid}`
      const kw = u.searchParams.get('kw') || u.searchParams.get('word')
      if (kw && /^\/(?:f|mo\/q\/m)$/i.test(u.pathname)) {
        return `https://tieba.baidu.com/f?kw=${encodeURIComponent(kw)}`
      }
    }
    // B站视频页：去掉多余追踪参数，仅保留 p / t
    if (/(?:^|\.)bilibili\.com$/i.test(u.hostname)) {
      const bvidMatch = u.pathname.match(/\/video\/(BV[0-9A-Za-z]{10}|av\d+)/i)
      if (bvidMatch) {
        const keep = new URLSearchParams()
        for (const k of ['p', 't']) {
          if (u.searchParams.has(k)) keep.set(k, u.searchParams.get(k))
        }
        const qs = keep.toString()
        return `https://www.bilibili.com/video/${bvidMatch[1]}${qs ? `?${qs}` : ''}`
      }
    }
    for (const k of [...u.searchParams.keys()]) {
      if (TRACKING_PARAMS.has(k.toLowerCase())) u.searchParams.delete(k)
    }
    return u.toString()
  } catch {
    return s
  }
}

/** 从小程序内部 path/query 还原真实网页链接（B站、贴吧等） */
function convertMiniAppPathToUrl(pathStr, platformHint = '') {
  const raw = safeStr(pathStr)
  if (!raw) return ''
  const hint = String(platformHint || '').toLowerCase()
  const isBili = /bilibili|哔哩|b站|1109937557/.test(hint) || /bvid=|avid=|\/video\/BV/i.test(raw)
  const isTieba = /tieba|贴吧|1108291530/.test(hint) || /pages\/pb\/pb|pages\/frs\/frs|tieba\.baidu\.com/i.test(raw)

  let q = new URLSearchParams()
  const qIdx = raw.indexOf('?')
  if (qIdx >= 0) {
    try { q = new URLSearchParams(raw.slice(qIdx + 1).replace(/&amp;/g, '&')) } catch {}
  }

  if (isBili) {
    const bvid = q.get('bvid') || (raw.match(/\b(BV[0-9A-Za-z]{10,})\b/)?.[1] || '')
    if (bvid) return `https://www.bilibili.com/video/${bvid}`
    const avid = q.get('avid') || q.get('aid')
    if (avid && /^\d+$/.test(avid)) return `https://www.bilibili.com/video/av${avid}`
    const epId = q.get('ep_id') || q.get('epId')
    if (epId && /^\d+$/.test(epId)) return `https://www.bilibili.com/bangumi/play/ep${epId}`
    const ssId = q.get('season_id') || q.get('ss_id')
    if (ssId && /^\d+$/.test(ssId)) return `https://www.bilibili.com/bangumi/play/ss${ssId}`
    const roomId = q.get('roomid') || q.get('room_id')
    if (roomId && /^\d+$/.test(roomId)) return `https://live.bilibili.com/${roomId}`
    const cvId = q.get('cvid') || (raw.match(/\/read\/cv(\d+)/i)?.[1] || '')
    if (cvId && /^\d+$/.test(cvId)) return `https://www.bilibili.com/read/cv${cvId}`
    const opusId = q.get('id') || q.get('dyn_id')
    if (/opus|dynamic/i.test(raw) && opusId && /^\d+$/.test(opusId)) {
      return `https://www.bilibili.com/opus/${opusId}`
    }
  }

  if (isTieba) {
    const tid = q.get('tid') || q.get('kz') || q.get('thread_id') || q.get('pid_tid') || (raw.match(/\/p\/(\d+)/)?.[1] || '')
    if (tid && /^\d+$/.test(tid)) return `https://tieba.baidu.com/p/${tid}`
    const kw = q.get('kw') || q.get('forum_name') || q.get('word')
    if (kw) return `https://tieba.baidu.com/f?kw=${encodeURIComponent(kw)}`
  }

  // 通用：如果 path 本身藏着 url=https%3A%2F%2F...
  for (const key of ['url', 'jumpUrl', 'jump_url', 'target', 'link', 'web_url']) {
    const val = q.get(key)
    if (val && isHttpUrl(val)) return cleanShareUrl(val)
  }

  return ''
}

function detectPlatform({ app = '', source = '', title = '', desc = '', url = '', appid = '' }) {
  const hay = `${app} ${source} ${title} ${desc} ${url} ${appid}`.toLowerCase()
  if (/bilibili\.com|b23\.tv|b23\.wtf|哔哩哔哩|b站|1109937557/.test(hay)) return 'B站'
  if (/tieba\.baidu\.com|jump2\.bdimg\.com|百度贴吧|贴吧|1108291530/.test(hay)) return '贴吧'
  if (/zhihu\.com|知乎/.test(hay)) return '知乎'
  if (/xiaohongshu\.com|xhslink\.com|小红书/.test(hay)) return '小红书'
  if (/douyin\.com|抖音/.test(hay)) return '抖音'
  if (/weibo\.com|weibo\.cn|微博/.test(hay)) return '微博'
  if (/music\.163\.com|网易云音乐/.test(hay)) return '网易云音乐'
  if (/y\.qq\.com|qq音乐/.test(hay)) return 'QQ音乐'
  if (/mp\.weixin\.qq\.com|微信/.test(hay)) return '微信'
  if (/github\.com/.test(hay)) return 'GitHub'
  return ''
}

function pickBestUrl(candidates = [], platformHint = '') {
  const httpUrls = []
  const qqMiniUrls = []
  let converted = ''

  for (const raw of candidates) {
    const s = safeStr(raw).replace(/&amp;/g, '&')
    if (!s) continue
    if (isHttpUrl(s)) {
      if (isQqMiniJumpUrl(s)) {
        qqMiniUrls.push(s)
        const fromMini = convertMiniAppPathToUrl(s, platformHint)
        if (fromMini && !converted) converted = fromMini
      } else {
        httpUrls.push(cleanShareUrl(s))
      }
    } else {
      const fromPath = convertMiniAppPathToUrl(s, platformHint)
      if (fromPath && !converted) converted = fromPath
    }
  }

  // 若已从小程序 path 还原出规范站内直链，且 httpUrls 只是短链或中转链接，则优先规范直链
  if (converted) {
    const cleanConv = cleanShareUrl(converted)
    const firstIsShort = httpUrls.length > 0 && (() => {
      try { return SHORT_LINK_HOSTS.has(new URL(httpUrls[0]).hostname.toLowerCase()) } catch { return false }
    })()
    if (!httpUrls.length || firstIsShort) return cleanConv
  }
  if (httpUrls.length) return httpUrls[0]
  if (qqMiniUrls.length) return qqMiniUrls[0]
  return ''
}

/**
 * 同步解析 QQ JSON 卡片（OneBot json 段）
 * @returns {{ kind: 'json', platform: string, source: string, title: string, desc: string, url: string, prompt: string } | null}
 */
export function parseQqJsonCard(rawInput) {
  let obj = null
  if (rawInput && typeof rawInput === 'object') {
    obj = rawInput
  } else if (typeof rawInput === 'string' && rawInput.trim()) {
    try { obj = JSON.parse(rawInput) } catch { return null }
  }
  if (!obj || typeof obj !== 'object') return null

  const app = safeStr(obj.app)
  const prompt = safeStr(obj.prompt)
  const meta = obj.meta && typeof obj.meta === 'object' ? obj.meta : {}

  // 按常见 QQ 卡片 schema 优先级找主节点
  const preferredKeys = ['detail_1', 'news', 'detail', 'music', 'video', 'contact', 'notification']
  const node = preferredKeys.map(k => meta[k]).find(v => v && typeof v === 'object')
    || Object.values(meta).find(v => v && typeof v === 'object')
    || {}

  const appid = safeStr(node.appid || obj.appid)
  const source = safeStr(node.tag || (meta.detail_1 ? node.title : '') || obj.desc)
  let title = ''
  let desc = ''

  if (meta.detail_1 && node === meta.detail_1) {
    // 小程序卡片：detail_1.title 往往是 App 名（如“哔哩哔哩”“百度贴吧”），detail_1.desc 才是具体帖子/视频标题
    title = safeStr(node.desc) || safeStr(node.title)
  } else {
    title = safeStr(node.title) || safeStr(node.desc)
    desc = safeStr(node.desc) && safeStr(node.desc) !== title ? safeStr(node.desc) : ''
  }
  if (!title && prompt) {
    title = prompt.replace(/^\[(?:QQ小程序|分享|音乐|视频)\]\s*/i, '').trim()
  }

  const platformHint = `${app} ${appid} ${source} ${title} ${desc} ${prompt} ${safeStr(node.qqdocurl)} ${safeStr(node.jumpUrl)} ${safeStr(node.url)}`
  const urlCandidates = [
    node.qqdocurl,
    node.jumpUrl,
    node.pcJumpUrl,
    node.musicUrl,
    node.jump_url,
    node.url,
    node.link,
    node.path,
    node.page,
    obj.url,
  ]
  const url = pickBestUrl(urlCandidates, platformHint)
  const platform = detectPlatform({ app, source, title, desc, url, appid })

  if (!url && !title && !prompt) return null
  return {
    kind: 'json',
    platform,
    source: source || platform,
    title: title.slice(0, 140),
    desc: desc.slice(0, 180),
    url,
    prompt: prompt.slice(0, 120),
  }
}

/** 同步解析 QQ XML 分享卡片（OneBot xml 段） */
export function parseQqXmlCard(rawXml) {
  const xml = safeStr(rawXml)
  if (!xml || !xml.includes('<')) return null
  const decode = s => decodeHtmlEntities(s).trim()

  const urlAttr = decode(xml.match(/\burl="([^"]+)"/i)?.[1] || xml.match(/\bactionData="([^"]+)"/i)?.[1] || '')
  const briefAttr = decode(xml.match(/\bbrief="([^"]+)"/i)?.[1] || '')
  const titleTag = decode(xml.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || '')
  const summaryTag = decode(xml.match(/<summary>([\s\S]*?)<\/summary>/i)?.[1] || '')
  const sourceTag = decode(xml.match(/<source[^>]*\bname="([^"]+)"/i)?.[1] || '')

  const url = pickBestUrl([urlAttr], `${sourceTag} ${titleTag} ${summaryTag} ${briefAttr}`)
  const title = titleTag || briefAttr.replace(/^\[分享\]\s*/, '')
  const desc = summaryTag && summaryTag !== title ? summaryTag : ''
  const platform = detectPlatform({ source: sourceTag, title, desc, url })
  if (!url && !title) return null
  return {
    kind: 'xml',
    platform,
    source: sourceTag || platform,
    title: title.slice(0, 140),
    desc: desc.slice(0, 180),
    url,
    prompt: briefAttr.slice(0, 120),
  }
}

/** 解析短链（仅允许白名单短链域名，防 SSRF，3秒超时） */
export async function expandShortLink(url, { fetchImpl = globalThis.fetch, timeoutMs = 3500 } = {}) {
  const clean = cleanShareUrl(url)
  if (!isHttpUrl(clean) || typeof fetchImpl !== 'function') return clean
  let host = ''
  try { host = new URL(clean).hostname.toLowerCase() } catch { return clean }
  if (!SHORT_LINK_HOSTS.has(host)) return clean

  try {
    const res = await fetchImpl(clean, {
      method: 'GET',
      redirect: 'manual',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36',
      },
      signal: AbortSignal.timeout(timeoutMs),
    })
    const loc = res.headers?.get?.('location') || ''
    try { await res.body?.cancel?.() } catch {}
    if (loc && isHttpUrl(loc)) {
      return cleanShareUrl(loc)
    }
    if (loc && loc.startsWith('/')) {
      const resolved = new URL(loc, clean).toString()
      return cleanShareUrl(resolved)
    }
    // 若未手动重定向且 fetchImpl 自动跟随了重定向，取 res.url
    if (res.url && isHttpUrl(res.url) && res.url !== clean) {
      return cleanShareUrl(res.url)
    }
  } catch {}
  return clean
}

/** 批量展开卡片里的短链并格式化为给大肥鱼阅读的清晰文本 */
export async function resolveAndFormatCards(cards = [], { fetchImpl = globalThis.fetch, timeoutMs = 3500 } = {}) {
  if (!Array.isArray(cards) || !cards.length) return ''
  const lines = []
  for (const card of cards.slice(0, 4)) {
    if (!card) continue
    let url = card.url || ''
    if (url) {
      url = await expandShortLink(url, { fetchImpl, timeoutMs })
    }
    const platform = card.platform || detectPlatform({ ...card, url })
    const label = platform ? `[${platform}分享卡片]` : '[QQ分享卡片]'
    const parts = [label]
    if (card.title) parts.push(`标题：${card.title}`)
    if (card.desc && card.desc !== card.title) parts.push(`简介：${card.desc}`)
    if (url) parts.push(`链接：${url}`)
    else if (card.prompt) parts.push(card.prompt)
    lines.push(parts.join(' | '))
  }
  return lines.join('\n')
}
