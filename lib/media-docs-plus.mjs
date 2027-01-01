/**
 * 多模态、办公文档与表情库批量补标工具组（P67 GIF抽帧 / S12 识别副本压缩 / P69 办公文档解析 / P72 表情批量补标）
 * ============================================================================
 * 零 npm 额外依赖：优先用系统原生 ffmpeg / convert / unzip / node:zlib，
 * 任一外部命令缺失或失败时自动安全降级，绝不中断主流程。
 */

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { inflateSync } from 'node:zlib'
import { inspectImageBufferSafety } from './chat-polish.mjs'
import { resolveVisionConfig, sanitizeCaption } from './shared/media-format.mjs'
import { decodeHtmlEntities, assertSafeProviderUrl } from './shared/net-safe.mjs'

const execFileAsync = promisify(execFile)
const MAX_OFFICE_DOC_BYTES = 15 * 1024 * 1024
const MAX_PDF_INFLATE_BYTES = 2 * 1024 * 1024

/* ============================================================================
 * 1. P67：GIF 动图多帧检测 + 2×2 时序拼图抽帧
 * ========================================================================== */

/**
 * 纯二进制扫描 GIF 是否包含多帧图像（Image Descriptor 0x2C 计数）
 */
export function countGifFrames(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 14) return 0
  const sig = buf.subarray(0, 6).toString('ascii')
  if (sig !== 'GIF87a' && sig !== 'GIF89a') return 0

  let pos = 10
  const packed = buf[pos]
  pos += 3 // packed + bgColor + pixelAspect
  if (packed & 0x80) {
    const gctSize = 3 * (1 << ((packed & 0x07) + 1))
    pos += gctSize
  }

  let frames = 0
  while (pos < buf.length && frames < 120) {
    const introducer = buf[pos++]
    if (introducer === 0x3b) break // Trailer
    if (introducer === 0x2c) {
      // Image Descriptor
      frames++
      if (pos + 9 > buf.length) break
      const imgPacked = buf[pos + 8]
      pos += 9
      if (imgPacked & 0x80) {
        pos += 3 * (1 << ((imgPacked & 0x07) + 1))
      }
      pos += 1 // LZW minimum code size
      while (pos < buf.length) {
        const blockLen = buf[pos++]
        if (!blockLen) break
        pos += blockLen
      }
    } else if (introducer === 0x21) {
      // Extension Block
      pos += 1 // label
      while (pos < buf.length) {
        const blockLen = buf[pos++]
        if (!blockLen) break
        pos += blockLen
      }
    } else {
      break
    }
  }
  return frames
}

/**
 * 将多帧 GIF 抽 4 帧（起/33%/66%/尾）拼为 2×2 JPEG 故事板送 VLM，
 * 让大肥鱼真正看懂动图剧情而不仅仅看静止第 1 帧。
 */
export async function extractGifStoryboard(bytes, { tileSize = 360, timeoutMs = 8000 } = {}) {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes || [])
  const safeTile = Math.max(120, Math.min(720, Math.trunc(Number(tileSize) || 360)))
  const frameCount = countGifFrames(buf)
  if (frameCount <= 1 || buf.length > MAX_OFFICE_DOC_BYTES) {
    return { isAnimated: frameCount > 1, frameCount, bytes: buf, mediaType: 'image/gif', promptSuffix: '' }
  }

  let workDir = ''
  try {
    workDir = await mkdtemp(join(tmpdir(), 'df-gif-'))
    const inPath = join(workDir, 'in.gif')
    const outPath = join(workDir, 'grid.jpg')
    await writeFile(inPath, buf)

    // 优先 ffmpeg：按帧号均匀采 4 帧并 2x2 拼图
    const step = Math.max(1, Math.floor(frameCount / 4))
    const vf = `select='not(mod(n\\,${step}))',scale=${safeTile}:${safeTile}:force_original_aspect_ratio=decrease,pad=${safeTile}:${safeTile}:(ow-iw)/2:(oh-ih)/2:color=white,tile=2x2`
    let ok = false
    try {
      await execFileAsync('ffmpeg', [
        '-y', '-v', 'error', '-i', inPath,
        '-vf', vf, '-frames:v', '1', '-q:v', '4', outPath,
      ], { timeout: timeoutMs })
      ok = existsSync(outPath)
    } catch {}

    // 备用 ImageMagick convert
    if (!ok) {
      const indices = [0, Math.floor(frameCount * 0.33), Math.floor(frameCount * 0.66), Math.max(0, frameCount - 1)]
      const unique = [...new Set(indices)]
      try {
        await execFileAsync('convert', [
          `${inPath}[${unique.join(',')}]`,
          '-coalesce',
          '-thumbnail', `${safeTile}x${safeTile}`,
          '-background', 'white',
          '-gravity', 'center',
          '-extent', `${safeTile}x${safeTile}`,
          '+append',
          '-quality', '82',
          outPath,
        ], { timeout: timeoutMs })
        ok = existsSync(outPath)
      } catch {}
    }

    if (ok) {
      const gridBytes = await readFile(outPath)
      if (gridBytes.length > 0) {
        return {
          isAnimated: true,
          frameCount,
          bytes: gridBytes,
          mediaType: 'image/jpeg',
          promptSuffix: '（这是动图的连续4帧时序拼图，请概括动作变化和表情）',
        }
      }
    }
  } catch {} finally {
    if (workDir) await rm(workDir, { recursive: true, force: true }).catch(() => {})
  }

  return { isAnimated: true, frameCount, bytes: buf, mediaType: 'image/gif', promptSuffix: '' }
}

/* ============================================================================
 * 2. S12：原图留底 + 压缩识别副本分离（<= maxDim px 再送 VLM 省视觉 Token）
 * ========================================================================== */

export async function prepareVisionCopy(bytes, {
  mediaType = 'image/jpeg',
  enabled = true,
  maxDim = 1024,
  maxBytesTrigger = 450 * 1024,
  timeoutMs = 7000,
} = {}) {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes || [])
  if (!enabled || !buf.length) {
    return { bytes: buf, mediaType, compressed: false, originalBytes: buf.length, copyBytes: buf.length }
  }

  // GIF 动图优先走 P67 抽帧，不压扁为单帧静态图
  if (mediaType === 'image/gif' && countGifFrames(buf) > 1) {
    return { bytes: buf, mediaType, compressed: false, originalBytes: buf.length, copyBytes: buf.length }
  }

  const safeDim = Math.max(256, Math.min(2048, Math.trunc(Number(maxDim) || 1024)))
  const info = inspectImageBufferSafety(buf)
  const needsResize = ((info.width || 0) > safeDim || (info.height || 0) > safeDim || buf.length > maxBytesTrigger)
  if (!needsResize) {
    return { bytes: buf, mediaType, compressed: false, originalBytes: buf.length, copyBytes: buf.length }
  }

  let workDir = ''
  try {
    workDir = await mkdtemp(join(tmpdir(), 'df-vis-'))
    const ext = mediaType === 'image/png' ? '.png' : mediaType === 'image/webp' ? '.webp' : '.jpg'
    const inPath = join(workDir, `orig${ext}`)
    const outPath = join(workDir, 'copy.jpg')
    await writeFile(inPath, buf)

    let ok = false
    try {
      await execFileAsync('convert', [
        inPath, '-auto-orient', '-resize', `${safeDim}x${safeDim}>`, '-strip', '-quality', '82', outPath,
      ], { timeout: timeoutMs })
      ok = existsSync(outPath)
    } catch {}

    if (!ok) {
      try {
        await execFileAsync('ffmpeg', [
          '-y', '-v', 'error', '-i', inPath,
          '-vf', `scale='min(${safeDim},iw)':'min(${safeDim},ih)':force_original_aspect_ratio=decrease`,
          '-q:v', '4', outPath,
        ], { timeout: timeoutMs })
        ok = existsSync(outPath)
      } catch {}
    }

    if (ok) {
      const outBuf = await readFile(outPath)
      if (outBuf.length > 0 && outBuf.length < buf.length) {
        return {
          bytes: outBuf,
          mediaType: 'image/jpeg',
          compressed: true,
          originalBytes: buf.length,
          copyBytes: outBuf.length,
        }
      }
    }
  } catch {} finally {
    if (workDir) await rm(workDir, { recursive: true, force: true }).catch(() => {})
  }

  return { bytes: buf, mediaType, compressed: false, originalBytes: buf.length, copyBytes: buf.length }
}

/* ============================================================================
 * 3. P69：4 类办公文档解析 (.pdf / .docx / .xlsx / .pptx)
 * ========================================================================== */

const OFFICE_EXTS = new Set(['.pdf', '.docx', '.xlsx', '.pptx'])

export function isOfficeDocumentName(fileName = '') {
  return OFFICE_EXTS.has(extname(String(fileName || '')).toLowerCase())
}

function decodeXmlEntities(s) {
  return decodeHtmlEntities(s)
}

async function listZipEntries(zipPath) {
  try {
    const { stdout } = await execFileAsync('unzip', ['-Z1', zipPath], { timeout: 6000, maxBuffer: 2 * 1024 * 1024 })
    return String(stdout || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean)
  } catch {
    return []
  }
}

async function readZipEntry(zipPath, entry) {
  try {
    const { stdout } = await execFileAsync('unzip', ['-p', zipPath, entry], {
      timeout: 6000,
      maxBuffer: 4 * 1024 * 1024,
    })
    return String(stdout || '')
  } catch {
    return ''
  }
}

async function parseDocx(filePath) {
  const xml = await readZipEntry(filePath, 'word/document.xml')
  if (!xml) return ''
  const paras = xml
    .replace(/<w:tab\b[^>]*\/>/g, '\t')
    .replace(/<w:br\b[^>]*\/>/g, '\n')
    .split(/<\/w:p>/)
    .map(seg => decodeXmlEntities(seg.replace(/<[^>]+>/g, '')).trim())
    .filter(Boolean)
  return paras.join('\n')
}

async function parsePptx(filePath) {
  const entries = (await listZipEntries(filePath))
    .filter(e => /^ppt\/slides\/slide\d+\.xml$/i.test(e))
    .sort((a, b) => Number(a.match(/(\d+)/)?.[1] || 0) - Number(b.match(/(\d+)/)?.[1] || 0))
  const slides = []
  for (let i = 0; i < Math.min(entries.length, 40); i++) {
    const xml = await readZipEntry(filePath, entries[i])
    const texts = [...xml.matchAll(/<a:t\b[^>]*>([\s\S]*?)<\/a:t>/g)]
      .map(m => decodeXmlEntities(m[1]).trim())
      .filter(Boolean)
    if (texts.length) slides.push(`[第${i + 1}页] ${texts.join(' ')}`)
  }
  return slides.join('\n')
}

async function parseXlsx(filePath) {
  const sharedXml = await readZipEntry(filePath, 'xl/sharedStrings.xml')
  const shared = []
  if (sharedXml) {
    for (const m of sharedXml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) {
      const txt = [...m[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)]
        .map(x => decodeXmlEntities(x[1]))
        .join('')
      shared.push(txt)
    }
  }
  const entries = (await listZipEntries(filePath))
    .filter(e => /^xl\/worksheets\/sheet\d+\.xml$/i.test(e))
    .sort((a, b) => Number(a.match(/(\d+)/)?.[1] || 0) - Number(b.match(/(\d+)/)?.[1] || 0))

  const lines = []
  for (let s = 0; s < Math.min(entries.length, 3); s++) {
    const xml = await readZipEntry(filePath, entries[s])
    const rows = []
    for (const rmMatch of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      const cells = []
      for (const cm of rmMatch[1].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
        const attrs = cm[1] || ''
        const body = cm[2] || ''
        const isShared = /\bt="s"/.test(attrs)
        const isInline = /\bt="inlineStr"/.test(attrs)
        if (isInline) {
          const val = [...body.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(x => decodeXmlEntities(x[1])).join('')
          if (val) cells.push(val.trim())
        } else {
          const vm = /<v>([\s\S]*?)<\/v>/.exec(body)
          if (vm) {
            const raw = vm[1].trim()
            const val = isShared ? (shared[Number(raw)] ?? raw) : raw
            if (val) cells.push(String(val).trim())
          }
        }
      }
      if (cells.length) rows.push(cells.join(' | '))
      if (rows.length >= 40) break
    }
    if (rows.length) {
      lines.push(`[工作表${s + 1}]\n${rows.join('\n')}`)
    }
  }
  return lines.join('\n\n')
}

function extractPdfTextPureJs(buf) {
  const latin = buf.toString('latin1')
  const streams = []
  // 解压 FlateDecode 流并收集未压缩内容
  const streamRe = /stream\r?\n([\s\S]*?)\r?\nendstream/g
  let totalInflated = 0
  let m
  while ((m = streamRe.exec(latin)) !== null) {
    const rawSlice = buf.subarray(m.index + m[0].indexOf('\n') + 1, m.index + m[0].lastIndexOf('endstream')).subarray(0, 512 * 1024)
    try {
      const inflated = inflateSync(rawSlice, { maxOutputLength: MAX_PDF_INFLATE_BYTES })
      totalInflated += inflated.length
      streams.push(inflated.toString('latin1'))
    } catch {
      totalInflated += rawSlice.length
      streams.push(rawSlice.toString('latin1'))
    }
    if (streams.length >= 40 || totalInflated >= 4 * 1024 * 1024) break
  }
  const source = streams.length ? streams.join('\n') : latin
  const out = []
  const literalRe = /\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*(?:Tj|'|")/g
  while ((m = literalRe.exec(source)) !== null) {
    const unescaped = m[1]
      .replace(/\\n/g, '\n')
      .replace(/\\r/g, '')
      .replace(/\\t/g, '\t')
      .replace(/\\([()\\])/g, '$1')
      .trim()
    if (unescaped && /[a-zA-Z0-9\u4e00-\u9fa5]/.test(unescaped)) out.push(unescaped)
    if (out.length >= 200) break
  }
  // 同时抽取 TJ 数组中的字符串
  const tjRe = /\[([^\]]{2,800})\]\s*TJ/g
  while ((m = tjRe.exec(source)) !== null) {
    const segs = [...m[1].matchAll(/\(([^()\\]*(?:\\.[^()\\]*)*)\)/g)]
      .map(x => x[1].replace(/\\([()\\])/g, '$1'))
      .join('')
      .trim()
    if (segs && /[a-zA-Z0-9\u4e00-\u9fa5]/.test(segs)) out.push(segs)
    if (out.length >= 250) break
  }
  return out.join(' ').replace(/\s+/g, ' ').trim()
}

async function parsePdf(filePath, buf) {
  // 优先尝试 pdftotext（如系统装有 poppler）
  try {
    const { stdout } = await execFileAsync('pdftotext', ['-enc', 'UTF-8', filePath, '-'], {
      timeout: 8000,
      maxBuffer: 4 * 1024 * 1024,
    })
    const clean = String(stdout || '').trim()
    if (clean) return clean
  } catch {}
  // 其次尝试 python3 pypdf / fitz
  try {
    const py = [
      'import sys',
      'p = sys.argv[1]',
      'txt = ""',
      'try:',
      '  import fitz',
      '  doc = fitz.open(p)',
      '  txt = "\\n".join(page.get_text() for page in list(doc)[:12])',
      'except Exception:',
      '  try:',
      '    from pypdf import PdfReader',
      '    r = PdfReader(p)',
      '    txt = "\\n".join((pg.extract_text() or "") for pg in r.pages[:12])',
      '  except Exception:',
      '    pass',
      'sys.stdout.write(txt)',
    ].join('\n')
    const { stdout } = await execFileAsync('python3', ['-c', py, filePath], {
      timeout: 8000,
      maxBuffer: 4 * 1024 * 1024,
    })
    const clean = String(stdout || '').trim()
    if (clean) return clean
  } catch {}
  // 最后纯 JS FlateDecode + Tj/TJ 兜底
  return extractPdfTextPureJs(buf)
}

/**
 * 解析 .pdf / .docx / .xlsx / .pptx 办公文档正文预览（截断保护，绝不撑爆上下文）
 */
export async function extractOfficeOrPdfPreview(bytes, fileName = '', { maxChars = 2000 } = {}) {
  const ext = extname(String(fileName || '')).toLowerCase()
  if (!OFFICE_EXTS.has(ext) || !bytes?.length) return ''
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes)
  if (buf.length > MAX_OFFICE_DOC_BYTES) return ''

  let workDir = ''
  try {
    workDir = await mkdtemp(join(tmpdir(), 'df-doc-'))
    const tempPath = join(workDir, `doc${ext}`)
    await writeFile(tempPath, buf)

    let text = ''
    if (ext === '.docx') text = await parseDocx(tempPath)
    else if (ext === '.pptx') text = await parsePptx(tempPath)
    else if (ext === '.xlsx') text = await parseXlsx(tempPath)
    else if (ext === '.pdf') text = await parsePdf(tempPath, buf)

    const cleaned = String(text || '').replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
    if (!cleaned) return ''
    return cleaned.length > maxChars
      ? `${cleaned.slice(0, maxChars)}\n...(办公文档预览已截断，完整内容请用 read 工具按需查看)`
      : cleaned
  } catch {
    return ''
  } finally {
    if (workDir) await rm(workDir, { recursive: true, force: true }).catch(() => {})
  }
}

/* ============================================================================
 * 4. P72：表情库一键批量识图补全空白标签（严格保护人工标注）
 * ========================================================================== */

const STICKER_ANNOTATE_PROMPT = [
  '你是表情包整理助手。请根据这张表情包输出严格纯 JSON（不要 markdown 代码块），包含以下字段：',
  '{"emotion":"从 开心/委屈/傲娇/贴贴/无语/震惊/吃瓜/吐槽/晚安/通用 中选1个","caption":"15-35字客观画面描述","visible_text":"图中可见文字，没有则留空","tags":"3-6个空格分隔的中文关键词","use_when":"12-30字适用聊天场景"}',
].join('\n')

function parseJsonSafe(raw) {
  const s = String(raw || '').trim()
  const match = /\{[\s\S]*\}/.exec(s)
  if (!match) return null
  try { return JSON.parse(match[0]) } catch { return null }
}

export function createStickerBatchAnnotator({
  store,
  stickerEngine = null,
  fetcher = globalThis.fetch,
  logger = console,
} = {}) {
  let progress = { running: false, total: 0, done: 0, skipped: 0, failed: 0, lastError: '' }

  return {
    getProgress() {
      return { ...progress }
    },

    /**
     * 仅扫描 caption 或 tags 为空的表情，绝不覆盖已有人工填写的字段。
     */
    async run({ limit = 12, packId = '' } = {}) {
      if (progress.running) return { ok: false, error: '批量识图补标正在进行中', progress: { ...progress } }
      const settings = store.getSettings()
      const cfg = resolveVisionConfig(settings)
      if (!cfg.enabled) {
        return { ok: false, error: '尚未配置视觉模型（请在感知设置或手机子代理中配置 vision_api_base 与 vision_model）' }
      }
      try {
        assertSafeProviderUrl(cfg.baseUrl)
      } catch (err) {
        return { ok: false, error: `视觉接口地址不安全: ${err?.message || err}` }
      }

      const all = store.listStickers({ pack_id: packId, limit: 2000, offset: 0 })
      const targets = all.filter(s => {
        const missingCaption = !String(s.caption || '').trim()
        const missingTags = !String(s.tags || '').trim()
        return (missingCaption || missingTags) && s.file_path && existsSync(s.file_path)
      }).slice(0, Math.max(1, Math.min(40, Number(limit) || 12)))

      if (!targets.length) {
        return { ok: true, message: '所有表情的标签与描述都已完整，无需补全', progress: { running: false, total: 0, done: 0, skipped: 0, failed: 0, lastError: '' } }
      }

      progress = { running: true, total: targets.length, done: 0, skipped: 0, failed: 0, lastError: '' }
      const updatedIds = []

      try {
        for (const row of targets) {
          try {
            let bytes = await readFile(row.file_path)
            let mediaType = row.media_type || 'image/png'
            let extraHint = ''
            if (mediaType === 'image/gif') {
              const gif = await extractGifStoryboard(bytes)
              bytes = gif.bytes
              mediaType = gif.mediaType
              extraHint = gif.promptSuffix
            } else {
              const copy = await prepareVisionCopy(bytes, { mediaType, maxDim: 768 })
              bytes = copy.bytes
              mediaType = copy.mediaType
            }

            const headers = { 'content-type': 'application/json' }
            if (cfg.apiKey) headers.authorization = `Bearer ${cfg.apiKey}`
            const res = await fetcher(`${cfg.baseUrl}/chat/completions`, {
              method: 'POST',
              headers,
              redirect: 'error',
              signal: AbortSignal.timeout(Math.max(cfg.timeoutMs, 15000)),
              body: JSON.stringify({
                model: cfg.model,
                temperature: 0.1,
                max_tokens: 220,
                messages: [{
                  role: 'user',
                  content: [
                    { type: 'text', text: `${STICKER_ANNOTATE_PROMPT}${extraHint}` },
                    { type: 'image_url', image_url: { url: `data:${mediaType};base64,${bytes.toString('base64')}` } },
                  ],
                }],
              }),
            })
            if (!res.ok) throw new Error(`VLM HTTP ${res.status}`)
            const json = await res.json().catch(() => null)
            const content = json?.choices?.[0]?.message?.content
            const rawText = typeof content === 'string'
              ? content
              : Array.isArray(content) ? content.map(p => p?.text || '').join(' ') : ''
            const parsed = parseJsonSafe(rawText)
            if (!parsed) throw new Error('VLM 未返回有效 JSON')

            // 严格保护人工标注：仅回填当前为空的字段
            const patch = {}
            if (!String(row.caption || '').trim() && parsed.caption) {
              patch.caption = sanitizeCaption(parsed.caption, 80)
            }
            if (!String(row.tags || '').trim() && parsed.tags) {
              patch.tags = sanitizeCaption(parsed.tags, 80)
            }
            if (!String(row.visible_text || '').trim() && parsed.visible_text) {
              patch.visible_text = sanitizeCaption(parsed.visible_text, 60)
            }
            if (!String(row.use_when || '').trim() && parsed.use_when) {
              patch.use_when = sanitizeCaption(parsed.use_when, 60)
            }
            if ((!row.emotion || row.emotion === '通用') && parsed.emotion) {
              patch.emotion = sanitizeCaption(parsed.emotion, 12)
            }

            if (Object.keys(patch).length && typeof store.updateStickerMeta === 'function') {
              store.updateStickerMeta(row.id, patch)
              updatedIds.push(row.id)
              if (stickerEngine?.embedSingleSticker) {
                await stickerEngine.embedSingleSticker(row.id).catch(() => {})
              }
              progress.done++
            } else {
              progress.skipped++
            }
          } catch (err) {
            progress.failed++
            progress.lastError = String(err?.message || err).slice(0, 120)
            logger.warn?.('[大肥鱼陪伴] 单张表情补标失败:', progress.lastError)
          }
        }
      } finally {
        progress.running = false
      }

      return { ok: true, updatedIds, progress: { ...progress } }
    },
  }
}
