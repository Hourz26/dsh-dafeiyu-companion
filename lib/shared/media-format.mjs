/**
 * 统一媒体格式化与视觉配置共享基础模块
 * ============================================================================
 * 1. 统一所有聊天记录 / 记忆归档 / Prompt 召回 / INDEX.md 的单行媒体格式：
 *      [图:<动作> <id> | <时间> | #<标签...> | <简述> | <file_path>]
 *    动作枚举：对方发 | 我发 | 系统自动贴 | 记忆
 * 2. 提供 sanitizeCaption / resolveVisionConfig 打破 media-sense <-> media-docs-plus 循环依赖
 */

import { resolveCloudServiceConfig } from '../host-model-router.mjs'
import { shanghaiNow } from './vector-text.mjs'

export const DEFAULT_VISION_TIMEOUT_MS = 12000

export function sanitizeCaption(raw, maxChars = 90) {
  return String(raw || '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/[\[\]<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxChars)
}

/**
 * 解析视觉识别端点配置：
 * 优先使用 cloud_apis.vision，其次 perception.vision_*，最后复用 phone.vision_*。
 */
export function resolveVisionConfig(settings = {}) {
  const p = settings?.perception || {}
  const ph = settings?.phone || {}
  if (p.media_sense_enabled === false) {
    return { enabled: false, baseUrl: '', apiKey: '', model: '', timeoutMs: DEFAULT_VISION_TIMEOUT_MS }
  }
  const cloud = resolveCloudServiceConfig('vision', settings)
  const baseUrl = cloud.mode === 'cloud' && cloud.baseUrl
    ? cloud.baseUrl
    : String(p.vision_api_base || ph.vision_api_base || '').trim().replace(/\/+$/, '')
  const apiKey = cloud.mode === 'cloud' && cloud.baseUrl
    ? cloud.apiKey
    : String(p.vision_api_key || ph.vision_api_key || '').trim()
  const model = cloud.mode === 'cloud' && cloud.model
    ? cloud.model
    : String(p.vision_model || ph.vision_model || '').trim()
  const timeoutMs = Math.max(1500, Math.min(12000, Number(p.vision_timeout_ms || DEFAULT_VISION_TIMEOUT_MS)))
  return {
    enabled: Boolean(baseUrl && model),
    baseUrl,
    apiKey,
    model,
    timeoutMs,
  }
}

/** 从 sha256 生成确定性统一媒体 ID：ma_<sha256[:16]> */
export function canonicalMediaIdFromSha(sha256 = '') {
  const clean = String(sha256 || '').trim().toLowerCase().replace(/[^a-f0-9]/g, '')
  return clean.length >= 16 ? `ma_${clean.slice(0, 16)}` : ''
}

export function sanitizeMediaTag(raw) {
  return String(raw || '')
    .trim()
    .replace(/^#+/, '')
    .replace(/[\s|[\]<>\\/:*?"'`\u0000-\u001f]+/g, '')
    .slice(0, 24)
}

export function normalizeMediaTags(raw, { maxTags = 24 } = {}) {
  let list = []
  if (Array.isArray(raw)) {
    list = raw
  } else if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed)
        if (Array.isArray(parsed)) list = parsed
      } catch {}
    }
    if (!list.length && trimmed) {
      list = trimmed.split(/[,，、;；|\s]+/)
    }
  }
  const out = []
  const seen = new Set()
  for (const item of list) {
    const tag = sanitizeMediaTag(item)
    if (!tag || tag === 'general') continue
    const key = tag.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(tag)
    if (out.length >= maxTags) break
  }
  return out
}

function formatMediaTime(at, { fullDate = false } = {}) {
  const ts = Number(at || 0)
  if (!Number.isFinite(ts) || ts <= 0) return ''
  const cal = shanghaiNow(ts)
  return fullDate ? `${cal.date} ${cal.hhmm}` : `${cal.date.slice(5)} ${cal.hhmm}`
}

/**
 * 构造全局统一单行媒体标记：
 *   [图:<动作> <id> | <时间> | #<标签1> #<标签2> | <简述> | <file_path>]
 * - action: '对方发' | '我发' | '系统自动贴' | '记忆'
 * - includePath: 记忆长期缓冲省略路径防污染语义向量；聊天上下文/timeline/INDEX.md 保留路径供原生 read_image / send
 */
export function formatMediaLine({
  action = '记忆',
  id = '',
  at = 0,
  fullDate = false,
  tags = [],
  label = '',
  caption = '',
  summary = '',
  filePath = '',
  unverified = false,
  includePath = true,
  maxSummaryChars = 84,
} = {}) {
  const act = String(action || '记忆').trim()
  const cleanId = String(id || '').trim()
  const head = cleanId ? `图:${act} ${cleanId}` : `图:${act}`

  const parts = [head]
  const timeStr = formatMediaTime(at, { fullDate })
  if (timeStr) parts.push(timeStr)

  const normTags = normalizeMediaTags(tags, { maxTags: 5 })
  if (normTags.length) {
    parts.push(normTags.map(t => `#${t}`).join(' '))
  }

  let desc = sanitizeCaption(summary, maxSummaryChars)
  if (!desc) {
    const cleanLabel = sanitizeCaption(label, 36)
    const cleanCap = sanitizeCaption(caption, maxSummaryChars)
    const usableLabel = cleanLabel && cleanLabel !== '未命名图片' ? cleanLabel : ''
    if (usableLabel && cleanCap && !cleanCap.includes(usableLabel)) {
      desc = `${usableLabel}：${cleanCap}`.slice(0, maxSummaryChars)
    } else {
      desc = (cleanCap || usableLabel || '图片').slice(0, maxSummaryChars)
    }
  }
  if (unverified && desc && !desc.startsWith('未核实:') && !desc.startsWith('视觉初识:')) {
    desc = `未核实:${desc}`.slice(0, maxSummaryChars + 4)
  }
  if (desc) parts.push(desc)

  const cleanPath = String(filePath || '').trim()
  if (includePath && cleanPath) {
    parts.push(cleanPath)
  }

  return `[${parts.join(' | ')}]`
}

/** 从任意文本中提取所有统一媒体 ID（ma_<hex>） */
export function extractMediaIdsFromText(text = '') {
  const s = String(text || '')
  if (!s) return []
  const re = /\b(ma_[a-f0-9]{8,24})\b/gi
  const seen = new Set()
  const out = []
  let m
  while ((m = re.exec(s)) !== null) {
    const id = m[1].toLowerCase()
    if (!seen.has(id)) {
      seen.add(id)
      out.push(id)
    }
  }
  return out
}
