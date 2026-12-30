import { createHash } from 'node:crypto'
import { detectImageMediaType } from './onebot.mjs'
import { resolveCloudServiceConfig } from './host-model-router.mjs'

function isPrivateOrLocalHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '')
  if (!h || h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return true
  if (h === '::1' || h.startsWith('fe80:') || h.startsWith('fc') || h.startsWith('fd')) return true
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h)
  if (!m) return false
  const [a, b] = [Number(m[1]), Number(m[2])]
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)
}

function float32ToBuffer(vec) {
  const f = Float32Array.from(vec)
  return Buffer.from(f.buffer, f.byteOffset, f.byteLength)
}

function bufferToFloat32(buf) {
  if (!buf) return null
  const u8 = buf instanceof Uint8Array ? buf : Buffer.from(buf)
  if (u8.byteLength < 4 || u8.byteLength % 4 !== 0) return null
  const copy = new Uint8Array(u8.byteLength)
  copy.set(u8)
  return new Float32Array(copy.buffer)
}

function cosineSimilarity(a, b) {
  if (!a || !b || a.length !== b.length || !a.length) return 0
  let dot = 0, na = 0, nb = 0
  for (let i = 0; i < a.length; i++) {
    const x = a[i], y = b[i]
    dot += x * y
    na += x * x
    nb += y * y
  }
  if (!na || !nb) return 0
  return dot / (Math.sqrt(na) * Math.sqrt(nb))
}

function tokenize(text) {
  const s = String(text || '').toLowerCase()
  const out = new Set()
  for (const w of (s.match(/[a-z0-9_]{2,}/g) || [])) out.add(w)
  const cjk = s.replace(/[^\u4e00-\u9fff]/g, '')
  for (let i = 0; i < cjk.length; i++) {
    out.add(cjk[i])
    if (i + 1 < cjk.length) out.add(cjk.slice(i, i + 2))
  }
  return out
}

function lexicalScore(queryTokens, docText) {
  if (!queryTokens.size || !docText) return 0
  const docTokens = tokenize(docText)
  if (!docTokens.size) return 0
  let hits = 0
  for (const t of queryTokens) if (docTokens.has(t)) hits++
  return hits / Math.sqrt(queryTokens.size * Math.max(4, docTokens.size * 0.35))
}

/**
 * 独立梗图库引擎（Meme Vault）：
 * - 与大肥鱼二次元表情包（sticker_assets）完全独立；
 * - 绝不参与概率兜底乱发，仅由大肥鱼主动收集与主动调用发送；
 * - 支持用视觉模型（hy4flash）自动看图提炼梗点/画面文字/阴阳怪气用法，并用 bge-base-zh-v1.5 建立语义向量索引；
 * - 同时提供贴吧主楼看图能力（describeTiebaImage），让贴吧回帖能看懂图贴。
 */
export class MemeEngine {
  constructor({ store, stickerEngine = null, fetcher = globalThis.fetch, logger = console } = {}) {
    this.store = store
    this.stickerEngine = stickerEngine
    this.fetcher = fetcher
    this.logger = logger
    this.queryVecCache = new Map()
  }

  _embeddingConfig() {
    const settings = this.store.getSettings()
    const cloud = resolveCloudServiceConfig('embedding', settings)
    if (cloud.mode === 'cloud' && cloud.baseUrl && cloud.model) {
      return {
        base: cloud.baseUrl,
        key: cloud.apiKey,
        model: cloud.model,
      }
    }
    const cfg = settings.stickers || {}
    return {
      base: String(cfg.embedding_api_base || 'http://127.0.0.1:11435/v1').replace(/\/+$/, ''),
      key: String(cfg.embedding_api_key || 'local-bge'),
      model: String(cfg.embedding_model || 'bge-base-zh-v1.5'),
    }
  }

  _visionConfig() {
    const s = this.store.getSettings()
    const cloud = resolveCloudServiceConfig('vision', s)
    if (cloud.mode === 'cloud' && cloud.baseUrl && cloud.model) {
      return {
        base: cloud.baseUrl,
        key: cloud.apiKey,
        model: cloud.model,
      }
    }
    const p = s.phone || {}
    return {
      base: String(p.vision_api_base || s.memory?.summary_api_base || 'http://127.0.0.1:3020/v1').replace(/\/+$/, ''),
      key: String(p.vision_api_key || s.memory?.summary_api_key || 'workbuddy-local'),
      model: String(p.vision_model || 'hy4flash'),
    }
  }

  async embedTexts(texts) {
    if (this.stickerEngine && typeof this.stickerEngine.embedTexts === 'function') {
      return await this.stickerEngine.embedTexts(texts)
    }
    const list = (texts || []).map(t => String(t || '').trim() || '梗图')
    if (!list.length) return []
    const { base, key, model } = this._embeddingConfig()
    const res = await this.fetcher(`${base}/embeddings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(key ? { Authorization: `Bearer ${key}` } : {}),
      },
      body: JSON.stringify({ model, input: list }),
      signal: AbortSignal.timeout(15000),
    })
    if (!res.ok) throw new Error(`Embedding HTTP ${res.status}`)
    const json = await res.json()
    return (json?.data || []).sort((a, b) => a.index - b.index).map(d => d.embedding)
  }

  _buildEmbeddingDoc(m) {
    return [
      m.name ? `名称:${m.name}` : '',
      m.vibe ? `风格:${m.vibe}` : '',
      m.visible_text ? `图上文字:${m.visible_text}` : '',
      m.caption ? `画面与梗点:${m.caption}` : '',
      m.use_when ? `适用场景:${m.use_when}` : '',
      m.tags ? `标签:${m.tags}` : '',
    ].filter(Boolean).join('；')
  }

  async embedSingleMeme(id) {
    const row = this.store.getMeme(id)
    if (!row) return false
    try {
      const { model } = this._embeddingConfig()
      const vecs = await this.embedTexts([this._buildEmbeddingDoc(row)])
      if (vecs?.[0]?.length) {
        this.store.updateMemeEmbedding(row.id, float32ToBuffer(vecs[0]), model)
        return true
      }
    } catch (err) {
      this.logger.warn?.('[大肥鱼陪伴] 梗图向量化跳过:', err?.message || err)
    }
    return false
  }

  async rebuildMissingEmbeddings({ force = false } = {}) {
    const all = this.store.listAllMemesWithEmbeddings()
    const { model } = this._embeddingConfig()
    const targets = force ? all : all.filter(r => !r.embedding_blob || r.embedding_model !== model)
    let done = 0
    for (let i = 0; i < targets.length; i += 16) {
      const batch = targets.slice(i, i + 16)
      try {
        const vecs = await this.embedTexts(batch.map(r => this._buildEmbeddingDoc(r)))
        for (let j = 0; j < batch.length; j++) {
          if (vecs?.[j]?.length) {
            this.store.updateMemeEmbedding(batch[j].id, float32ToBuffer(vecs[j]), model)
            done++
          }
        }
      } catch (err) {
        return { ok: false, done, total: targets.length, reason: err?.message || String(err) }
      }
    }
    return { ok: true, done, total: targets.length, model }
  }

  async _callVision(bytes, mediaType, prompt, { timeoutMs = 30000 } = {}) {
    const { base, key, model } = this._visionConfig()
    if (!base || !model) return ''
    const b64 = Buffer.from(bytes).toString('base64')
    const mime = mediaType || detectImageMediaType(bytes) || 'image/jpeg'
    const res = await this.fetcher(`${base}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(key ? { Authorization: `Bearer ${key}` } : {}),
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        max_tokens: 400,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: prompt },
              { type: 'image_url', image_url: { url: `data:${mime};base64,${b64}` } },
            ],
          },
        ],
      }),
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!res.ok) throw new Error(`Vision HTTP ${res.status}`)
    const json = await res.json()
    return String(json?.choices?.[0]?.message?.content || '').trim()
  }

  /** 看图提炼梗图语义元数据（人物/动作/图上文字/抽象反转梗点/阴阳怪气用法） */
  async describeMemeBytes(bytes, mediaType, { hint = '' } = {}) {
    const prompt = `请仔细看这张聊天梗图/抽象图${hint ? `（参考线索：${hint}）` : ''}，直接返回纯 JSON 对象：
{
  "name": "4~14字精炼梗图名（如 孙笑川西装蹲比耶 / 熊猫头质疑 / 抽象微笑）",
  "vibe": "选一个主风格：抽象 | 阴阳怪气 | 嘲讽 | 反转 | 同构类比 | 无语 | 攻击 | 乐子",
  "visible_text": "图里所有看得清的配字原文（没字填 ""）",
  "caption": "25~90字描述画面里的人物/角色/动作表情以及它的搞笑或抽象反转点",
  "use_when": "20~70字说明最适合在什么聊天/贴吧情境下甩出这张图（比如反讽、阴阳怪气、装傻、拆台、一图杀帖）",
  "tags": "4~8个空格分隔的关键词（含人物名/梗名/情绪）"
}`
    try {
      const raw = await this._callVision(bytes, mediaType, prompt)
      const m = raw.match(/\{[\s\S]*\}/)
      if (m) return JSON.parse(m[0])
    } catch (err) {
      this.logger.warn?.('[大肥鱼陪伴] 梗图视觉解析跳过:', err?.message || err)
    }
    return null
  }

  /** 读取贴吧帖子配图内容（提取图上文字 + 关键画面梗点，让贴吧回帖不再是瞎子） */
  async describeTiebaImageUrl(url, { threadTitle = '' } = {}) {
    const downloaded = await this.downloadImageUrl(url)
    if (!downloaded?.bytes) return ''
    const prompt = `这是一篇百度贴吧帖子${threadTitle ? `《${threadTitle.slice(0, 40)}》` : ''}里的配图。请用 1~2 句精炼中文（<=120字）说明：1) 图里画了什么人物/场景/动作；2) 图上最关键的文字要求或笑点梗点是什么。直接输出描述，不要寒暄。`
    try {
      return await this._callVision(downloaded.bytes, downloaded.mediaType, prompt, { timeoutMs: 25000 })
    } catch (err) {
      this.logger.warn?.('[大肥鱼陪伴] 贴吧看图跳过:', err?.message || err)
      return ''
    }
  }

  async downloadImageUrl(url) {
    const u = String(url || '').trim()
    if (!/^https?:\/\//i.test(u)) return null
    let parsed
    try { parsed = new URL(u) } catch { return null }
    if (isPrivateOrLocalHost(parsed.hostname)) return null
    const host = parsed.hostname.toLowerCase()
    const referer = /(?:baidu\.com|bdstatic\.com|bcebos\.com)$/.test(host)
      ? 'https://tieba.baidu.com/'
      : (/(?:hdslb\.com|bilibili\.com)$/.test(host) ? 'https://www.bilibili.com/' : '')
    try {
      const res = await this.fetcher(u, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          ...(referer ? { Referer: referer } : {}),
        },
        signal: AbortSignal.timeout(12000),
      })
      if (!res.ok) return null
      const arr = new Uint8Array(await res.arrayBuffer())
      if (!arr.length || arr.length > 8 * 1024 * 1024) return null
      const buf = Buffer.from(arr)
      const mediaType = detectImageMediaType(buf)
      if (!mediaType) return null
      return { bytes: buf, mediaType }
    } catch {
      return null
    }
  }

  /**
   * 视觉自动判梗并入库（供贴吧高赞回复 / QQ 群聊后台顺手偷梗图使用）：
   * - 先算 SHA-256 hash 去重（已有直接跳过，零视觉消耗）
   * - 视觉模型一步判断是否为好玩梗图/抽象吊图/表情包（排除聊天长截图、系统报错、风景/自拍/广告），是则自动入库并建向量
   */
  async autoHarvestMemeFromBytes(bytes, mediaType = '', { source_type = 'auto_harvest', source_ref = '', hint = '' } = {}) {
    if (!bytes || !bytes.length) return { ok: false, skipped: true, reason: 'empty' }
    const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes)
    if (buf.length < 1500 || buf.length > 6 * 1024 * 1024) {
      return { ok: false, skipped: true, reason: 'size_out_of_range' }
    }
    const detectedType = mediaType || detectImageMediaType(buf) || 'image/jpeg'
    const hash = createHash('sha256').update(buf).digest('hex')
    const existing = this.store.findMemeByHash(hash)
    if (existing) return { ok: true, duplicate: true, item: existing }

    const prompt = `请判断这张图是不是适合放进“聊天/贴吧抽象梗图库”的梗图、表情包或搞笑吊图${hint ? `（来源线索：${hint.slice(0, 50)}）` : ''}。
- is_meme=true：抽象梗图、熊猫头/表情包、动画/人物搞笑名场面、阴阳怪气配字图、猫鼠队/孙笑川等网络吊图、二创沙雕图；
- is_meme=false：普通聊天记录长截图、游戏界面/数值/榜单截图、软件报错截图、普通风景照/美食照/自拍、纯文字公告/广告二维码。
只返回纯 JSON：
{
  "is_meme": true或false,
  "name": "4~14字精炼梗图名",
  "vibe": "抽象 | 阴阳怪气 | 嘲讽 | 反转 | 同构类比 | 无语 | 攻击 | 乐子",
  "visible_text": "图上配字原文（没字填 \"\"）",
  "caption": "25~80字画面与笑点描述",
  "use_when": "20~60字适用吐槽/反讽情境",
  "tags": "4~8个空格分隔关键词"
}`
    let meta = null
    try {
      const raw = await this._callVision(buf, detectedType, prompt, { timeoutMs: 25000 })
      const m = raw.match(/\{[\s\S]*\}/)
      if (m) meta = JSON.parse(m[0])
    } catch (err) {
      this.logger.warn?.(`[大肥鱼陪伴] 自动判梗跳过(${source_type}):`, err?.message || err)
      return { ok: false, skipped: true, reason: err?.message || 'vision_failed' }
    }
    if (!meta || meta.is_meme !== true) {
      return { ok: true, skipped: true, reason: 'not_a_meme' }
    }
    const saved = this.store.addMeme({
      name: String(meta.name || '偷来的梗图').trim().slice(0, 32),
      vibe: String(meta.vibe || '抽象').trim().slice(0, 16),
      tags: String(meta.tags || '').trim().slice(0, 120),
      caption: String(meta.caption || '').trim().slice(0, 220),
      visible_text: String(meta.visible_text || '').trim().slice(0, 120),
      use_when: String(meta.use_when || '').trim().slice(0, 180),
      bytes: buf,
      media_type: detectedType,
      source_type,
      source_ref: String(source_ref || '').slice(0, 240),
      content_hash: hash,
    })
    await this.embedSingleMeme(saved.id)
    this.logger.info?.(`[大肥鱼陪伴] 偷到新梗图(${source_type}): 「${saved.name}」(${saved.vibe})`)
    return { ok: true, harvested: true, item: this.store.getMeme(saved.id) || saved }
  }

  async autoHarvestMemeFromUrl(url, opts = {}) {
    const dl = await this.downloadImageUrl(url)
    if (!dl?.bytes) return { ok: false, skipped: true, reason: 'download_failed' }
    return await this.autoHarvestMemeFromBytes(dl.bytes, dl.mediaType, {
      ...opts,
      source_ref: opts.source_ref || String(url).slice(0, 240),
    })
  }

  async collectMemeFromBytes({
    bytes,
    mediaType = '',
    name = '',
    vibe = '',
    tags = '',
    caption = '',
    visible_text = '',
    use_when = '',
    source_type = 'qq_collect',
    source_ref = '',
    autoDescribe = true,
    hint = '',
  }) {
    if (!bytes || !bytes.length) throw new Error('梗图数据为空')
    const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes)
    const detectedType = mediaType || detectImageMediaType(buf) || 'image/png'
    const hash = createHash('sha256').update(buf).digest('hex')
    const existing = this.store.findMemeByHash(hash)
    if (existing) return { ok: true, duplicate: true, item: existing }

    let meta = null
    if (autoDescribe && (!caption || !use_when)) {
      meta = await this.describeMemeBytes(buf, detectedType, { hint: hint || name || tags })
    }
    const saved = this.store.addMeme({
      name: name || meta?.name || '收集梗图',
      vibe: vibe || meta?.vibe || '抽象',
      tags: [tags, meta?.tags].filter(Boolean).join(' ').trim(),
      caption: caption || meta?.caption || '',
      visible_text: visible_text || meta?.visible_text || '',
      use_when: use_when || meta?.use_when || '',
      bytes: buf,
      media_type: detectedType,
      source_type,
      source_ref,
      content_hash: hash,
    })
    await this.embedSingleMeme(saved.id)
    return { ok: true, duplicate: false, item: this.store.getMeme(saved.id) || saved }
  }

  async collectMemeFromUrl(url, opts = {}) {
    const dl = await this.downloadImageUrl(url)
    if (!dl?.bytes) return { ok: false, reason: '未能下载到有效图片（可能链接无效或超出大小限制）' }
    return await this.collectMemeFromBytes({
      ...opts,
      bytes: dl.bytes,
      mediaType: dl.mediaType,
      source_ref: opts.source_ref || String(url).slice(0, 240),
    })
  }

  async searchMemes({ query = '', vibe = '', limit = 6 } = {}) {
    const all = this.store.listAllMemesWithEmbeddings()
    const candidates = vibe && vibe !== 'all' ? all.filter(r => r.vibe === vibe) : all
    if (!candidates.length) return { mode: 'empty', items: [] }

    const cleanQuery = String(query || '').trim()
    if (!cleanQuery) {
      return {
        mode: 'recent',
        items: candidates.slice(0, limit).map(r => this._formatResult(r, 0.5)),
      }
    }

    let queryVec = null
    let mode = 'lexical'
    const cached = this.queryVecCache.get(cleanQuery)
    if (cached && (Date.now() - cached.at) < 10 * 60000) {
      queryVec = cached.vec
      mode = 'hybrid_vector'
    } else {
      try {
        const vecs = await this.embedTexts([cleanQuery])
        if (vecs?.[0]?.length) {
          queryVec = Float32Array.from(vecs[0])
          mode = 'hybrid_vector'
          this.queryVecCache.set(cleanQuery, { vec: queryVec, at: Date.now() })
          if (this.queryVecCache.size > 100) {
            this.queryVecCache.delete(this.queryVecCache.keys().next().value)
          }
        }
      } catch {}
    }

    const qTokens = tokenize(cleanQuery)
    const scored = candidates.map(row => {
      const doc = this._buildEmbeddingDoc(row)
      const lex = lexicalScore(qTokens, doc)
      let vecScore = 0
      if (queryVec && row.embedding_blob) {
        const rv = bufferToFloat32(row.embedding_blob)
        if (rv && rv.length === queryVec.length) {
          vecScore = Math.max(0, cosineSimilarity(queryVec, rv))
        }
      }
      const score = queryVec && vecScore > 0 ? (vecScore * 0.72 + lex * 0.28) : lex
      return { row, score }
    })
    scored.sort((a, b) => b.score - a.score)
    return {
      mode,
      items: scored.slice(0, limit).map(({ row, score }) => this._formatResult(row, score)),
    }
  }

  _formatResult(r, score) {
    return {
      id: r.id,
      name: r.name,
      vibe: r.vibe,
      tags: r.tags,
      visible_text: r.visible_text,
      caption: (r.caption || '').slice(0, 120),
      use_when: (r.use_when || '').slice(0, 100),
      file_path: r.file_path || '',
      source_type: r.source_type,
      use_count: r.use_count || 0,
      has_embedding: r.embedding_blob ? 1 : 0,
      score: Number(score.toFixed(3)),
    }
  }
}
