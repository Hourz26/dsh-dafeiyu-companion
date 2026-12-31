import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, extname, join, dirname } from 'node:path'
import { createHash } from 'node:crypto'
import { scoreStickerSemantics, stickerUsagePenalty } from './sticker-semantics.mjs'
import { resolveCloudServiceConfig } from './host-model-router.mjs'
import { bufferToFloat32, cosineSimilarity, tokenizeCjk } from './shared/vector-text.mjs'
import { assertSafeProviderUrl } from './shared/net-safe.mjs'

const CATEGORY_TO_EMOTION = {
  happy: '开心',
  joy: '开心',
  celebrate: '开心',
  angry: '傲娇',
  rage: '傲娇',
  sad: '委屈',
  cry: '委屈',
  confused: '无语',
  question: '无语',
  speechless: '无语',
  surprised: '震惊',
  shock: '震惊',
  shy: '贴贴',
  affection: '贴贴',
  love: '贴贴',
  comfort: '贴贴',
  sleep: '晚安',
  tired: '晚安',
  food: '吃瓜',
  eat: '吃瓜',
  money: '吐槽',
  work: '吐槽',
  teasing: '吐槽',
  funny: '吐槽',
  greeting: '通用',
  entertainment: '开心',
  praise: '开心',
  apology: '委屈',
  encourage: '贴贴',
}

const EXT_TO_MEDIA = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
}

function normalizeVector(arr) {
  const f = arr instanceof Float32Array ? arr : Float32Array.from(arr)
  let sum = 0
  for (let i = 0; i < f.length; i++) {
    if (!Number.isFinite(f[i])) f[i] = 0
    sum += f[i] * f[i]
  }
  const norm = Math.sqrt(sum)
  if (norm > 0) {
    for (let i = 0; i < f.length; i++) f[i] /= norm
  }
  return f
}

export function buildStickerSemanticText(row) {
  const parts = [
    row.name ? `名称：${row.name}` : '',
    row.emotion ? `情绪：${row.emotion}` : '',
    row.category ? `分类：${row.category}` : '',
    row.tags ? `标签：${row.tags}` : '',
    row.visible_text ? `图内文字：${row.visible_text}` : '',
    row.caption ? `画面描述：${row.caption}` : '',
    row.use_when ? `适用场景：${row.use_when}` : '',
  ].filter(Boolean)
  return parts.join('；').slice(0, 900)
}

export class StickerEngine {
  constructor({ store, fetcher = globalThis.fetch, logger = console } = {}) {
    this.store = store
    this.fetcher = fetcher
    this.logger = logger
    this.queryVecCache = new Map() // `${model}:${query}` -> { vec, at }
    this._vecCache = new Map() // `${id}:${embedding_model}` -> Float32Array
    this.embeddingRunning = false
    this.lastEmbedProgress = { running: false, total: 0, done: 0, failed: 0, lastError: '' }
  }

  _embedConfig() {
    const settings = this.store.getSettings()
    const s = settings.stickers || {}
    const cloud = resolveCloudServiceConfig('embedding', settings)
    if (cloud.mode === 'cloud' && cloud.baseUrl && cloud.model) {
      return {
        enabled: s.embedding_enabled !== false,
        base: cloud.baseUrl,
        key: cloud.apiKey,
        model: cloud.model,
      }
    }
    return {
      enabled: s.embedding_enabled !== false,
      base: String(s.embedding_api_base || 'http://127.0.0.1:11435/v1').replace(/\/+$/, ''),
      key: String(s.embedding_api_key || 'local-bge'),
      model: String(s.embedding_model || 'bge-base-zh-v1.5'),
    }
  }

  async embedTexts(texts) {
    const cfg = this._embedConfig()
    if (!cfg.enabled || !cfg.base || !texts.length) return null
    assertSafeProviderUrl(cfg.base)
    const headers = { 'content-type': 'application/json' }
    if (cfg.key) headers.authorization = `Bearer ${cfg.key}`
    const res = await this.fetcher(`${cfg.base}/embeddings`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ model: cfg.model, input: texts }),
      redirect: 'error',
      signal: AbortSignal.timeout(45000),
    })
    if (!res.ok) {
      const detail = await res.text().catch(() => '')
      throw new Error(`Embedding HTTP ${res.status}: ${detail.slice(0, 160)}`)
    }
    const json = await res.json()
    const rows = Array.isArray(json?.data) ? json.data : []
    rows.sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    if (rows.length !== texts.length) throw new Error(`Embedding 返回数量不匹配 (${rows.length}/${texts.length})`)
    return rows.map(r => normalizeVector(r.embedding))
  }

  async embedSingleSticker(stickerId) {
    const row = this.store.getSticker(stickerId)
    if (!row) return false
    const cfg = this._embedConfig()
    if (!cfg.enabled) return false
    try {
      const vecs = await this.embedTexts([buildStickerSemanticText(row)])
      if (vecs?.[0]) {
        this.store.setStickerEmbedding(row.id, vecs[0], cfg.model)
        return true
      }
    } catch (err) {
      this.logger.warn?.('[大肥鱼陪伴] 单张表情向量化跳过:', err?.message || err)
    }
    return false
  }

  async buildMissingEmbeddings({ batchSize = 24, maxBatches = 100 } = {}) {
    if (this.embeddingRunning) return { ok: false, reason: '向量索引正在后台构建中', progress: this.lastEmbedProgress }
    const cfg = this._embedConfig()
    if (!cfg.enabled) return { ok: false, reason: '未开启向量检索' }
    this.embeddingRunning = true
    const missingTotal = this.store.listStickersMissingEmbedding(5000, cfg.model).length
    this.lastEmbedProgress = { running: true, total: missingTotal, done: 0, failed: 0, lastError: '' }
    try {
      for (let b = 0; b < maxBatches; b++) {
        const batch = this.store.listStickersMissingEmbedding(batchSize, cfg.model)
        if (!batch.length) break
        const texts = batch.map(buildStickerSemanticText)
        try {
          const vecs = await this.embedTexts(texts)
          for (let i = 0; i < batch.length; i++) {
            this.store.setStickerEmbedding(batch[i].id, vecs[i], cfg.model)
            this.lastEmbedProgress.done++
          }
        } catch (err) {
          this.lastEmbedProgress.failed += batch.length
          this.lastEmbedProgress.lastError = String(err?.message || err)
          break
        }
      }
      return { ok: true, progress: { ...this.lastEmbedProgress, running: false } }
    } finally {
      this.embeddingRunning = false
      this.lastEmbedProgress.running = false
    }
  }

  /** 导入 AstrBot meme_manager 根目录（或单个 pack 目录）下的全部表情包与 semantic_metadata.json */
  importFromMemeManagerDir(rootDir, { copyFiles = true } = {}) {
    if (!rootDir || !existsSync(rootDir)) throw new Error(`目录不存在：${rootDir}`)
    const subdirs = existsSync(join(rootDir, 'manifest.json'))
      ? [rootDir]
      : readdirSync(rootDir)
          .map(name => join(rootDir, name))
          .filter(p => {
            try { return statSync(p).isDirectory() && existsSync(join(p, 'memes')) } catch { return false }
          })

    const summary = { packs: [], total_imported: 0, total_updated: 0, total_skipped: 0 }
    const packDestRoot = join(this.store.stickerDir(), 'packs')
    mkdirSync(packDestRoot, { recursive: true })

    for (const packDir of subdirs) {
      const packId = basename(packDir)
      let manifest = {}
      let memesData = {}
      let semMeta = { images: {} }
      try { manifest = JSON.parse(readFileSync(join(packDir, 'manifest.json'), 'utf8')) } catch {}
      try { memesData = JSON.parse(readFileSync(join(packDir, 'memes_data.json'), 'utf8')) } catch {}
      try { semMeta = JSON.parse(readFileSync(join(packDir, 'semantic_metadata.json'), 'utf8')) } catch {}

      const packName = String(manifest.name || manifest.title || packId)
      const byRelPath = new Map()
      for (const entry of Object.values(semMeta.images || {})) {
        if (entry?.relative_path) byRelPath.set(String(entry.relative_path).replace(/\\/g, '/'), entry)
      }

      const memesDir = join(packDir, 'memes')
      const foundFiles = []
      const walk = (d, relBase, depth = 0) => {
        if (depth > 6) return
        for (const name of readdirSync(d)) {
          const full = join(d, name)
          const rel = relBase ? `${relBase}/${name}` : name
          const st = lstatSync(full)
          if (st.isSymbolicLink()) continue
          if (st.isDirectory()) walk(full, rel, depth + 1)
          else if (st.isFile() && EXT_TO_MEDIA[extname(name).toLowerCase()]) foundFiles.push({ full, rel })
        }
      }
      walk(memesDir, 'memes')

      let inserted = 0, updated = 0, skipped = 0
      for (const f of foundFiles) {
        const ext = extname(f.full).toLowerCase()
        const mediaType = EXT_TO_MEDIA[ext] || 'image/png'
        const meta = byRelPath.get(f.rel) || {}
        const segs = f.rel.split('/')
        const category = String(meta.category || (segs.length >= 3 ? segs[1] : '') || '').trim()
        const emotion = CATEGORY_TO_EMOTION[category.toLowerCase()] || '通用'
        const rawBaseName = basename(f.full, ext).replace(/^\d+[_-]/, '').trim() || category || '表情'
        const tagsArr = Array.isArray(meta.tags)
          ? meta.tags.map(t => String(t).replace(/^category:/, '').trim()).filter(Boolean)
          : []
        const caption = String(meta.manual_caption || meta.caption || meta.auto_caption || '').trim()
        const visibleText = String(meta.manual_visible_text || meta.visible_text || meta.auto_visible_text || '').trim()
        const useWhen = String(meta.category_description || memesData[category] || '').trim()

        let contentHash = String(meta.content_sha256 || '').trim()
        if (!contentHash) {
          contentHash = createHash('sha256').update(readFileSync(f.full)).digest('hex')
        }

        let targetPath = f.full
        if (copyFiles) {
          targetPath = join(packDestRoot, packId, f.rel.replace(/^memes\//, ''))
          mkdirSync(dirname(targetPath), { recursive: true })
          if (!existsSync(targetPath)) copyFileSync(f.full, targetPath)
        }

        const res = this.store.upsertPackSticker({
          pack_id: packId,
          pack_name: packName,
          category,
          name: rawBaseName,
          emotion,
          tags: tagsArr.slice(0, 16).join(' '),
          use_when: useWhen,
          caption,
          visible_text: visibleText,
          content_hash: contentHash,
          file_path: targetPath,
          media_type: mediaType,
        })
        if (res.inserted) inserted++
        else updated++
      }

      summary.packs.push({ pack_id: packId, pack_name: packName, total: foundFiles.length, inserted, updated, skipped })
      summary.total_imported += inserted
      summary.total_updated += updated
      summary.total_skipped += skipped
    }
    return summary
  }

  /** 混合语义检索（bge-m3 向量余弦相似度 0.65 + BM25 词项/情绪/分类命中 0.35；向量服务不可用自动优雅降级） */
  async searchStickers({ query = '', emotion = '', pack_id = '', limit = 8 } = {}) {
    const cfg = this.store.getSettings().stickers || {}
    const enabledPacks = pack_id
      ? [pack_id]
      : (Array.isArray(cfg.enabled_packs) && cfg.enabled_packs.length ? cfg.enabled_packs : null)

    const candidates = this.store.listStickersForSearch({ enabledPacks })
    if (!candidates.length) return { mode: 'empty', items: [] }

    const cleanQuery = [String(emotion || '').trim(), String(query || '').trim()].filter(Boolean).join(' ')
    if (!cleanQuery) {
      // 无查询词时，优先返回最常用或随机多样化样本
      const sorted = candidates.slice().sort((a, b) => (b.use_count || 0) - (a.use_count || 0))
      return {
        mode: 'browse',
        items: sorted.slice(0, limit).map(r => this._formatResult(r, 0)),
      }
    }

    // 1. 尝试获取查询向量（2 分钟缓存，按模型隔离防切模型串维）
    let queryVec = null
    let mode = 'bm25'
    const embCfg = this._embedConfig()
    if (embCfg.enabled) {
      const qCacheKey = `${embCfg.model || 'default'}:${cleanQuery}`
      const cached = this.queryVecCache.get(qCacheKey)
      if (cached && Date.now() - cached.at < 120000) {
        queryVec = cached.vec
        mode = 'hybrid_vector'
      } else {
        try {
          const vecs = await this.embedTexts([cleanQuery])
          if (vecs?.[0]) {
            queryVec = vecs[0]
            mode = 'hybrid_vector'
            this.queryVecCache.set(qCacheKey, { vec: queryVec, at: Date.now() })
            if (this.queryVecCache.size > 120) {
              this.queryVecCache.delete(this.queryVecCache.keys().next().value)
            }
          }
        } catch (err) {
          this.logger.warn?.('[大肥鱼陪伴] 表情向量查询降级为关键词检索:', err?.message || err)
        }
      }
    }

    const qTokens = tokenizeCjk(cleanQuery)
    const emLower = String(emotion || '').trim().toLowerCase()
    const scored = []

    for (const row of candidates) {
      let vecScore = 0
      if (queryVec && row.embedding_blob) {
        const vk = `${row.id}:${row.embedding_model || ''}`
        let vec = this._vecCache.get(vk)
        if (!vec) {
          vec = bufferToFloat32(row.embedding_blob)
          if (vec && vec.length) {
            this._vecCache.set(vk, vec)
            if (this._vecCache.size > 2000) this._vecCache.delete(this._vecCache.keys().next().value)
          }
        }
        if (vec && vec.length === queryVec.length) {
          vecScore = Math.max(0, cosineSimilarity(queryVec, vec, 1))
        }
      }

      const hay = `${row.name} ${row.emotion} ${row.category} ${row.tags} ${row.visible_text} ${row.use_when} ${row.caption}`.toLowerCase()
      let lexHits = 0
      for (const tok of qTokens) {
        if (hay.includes(tok)) lexHits++
      }
      const lexScore = qTokens.size ? Math.min(1, lexHits / Math.min(4, qTokens.size)) : 0
      const sem = scoreStickerSemantics({ queryEmotion: emotion, queryText: cleanQuery, row })
      // 若调用方显式传了未知情绪词且未命中词面，不硬凑完全无关表情
      const emBonus = emLower && (row.emotion.toLowerCase() === emLower || row.category.toLowerCase() === emLower) ? 0.15 : 0
      const packBonus = row.pack_id === 'blue-fat-fish-meme-pack' ? 0.04 : (row.pack_id === 'deepseek-fanart-meme-pack' ? 0.02 : 0)
      const usePen = stickerUsagePenalty(row.use_count || 0)

      const rawScore = queryVec && row.embedding_blob
        ? vecScore * 0.65 + lexScore * 0.23 + sem.score * 0.10 + emBonus + packBonus
        : lexScore * 0.56 + sem.score * 0.36 + emBonus + packBonus
      const score = Math.max(0, rawScore - usePen)

      if (score > 0.08) {
        scored.push({ row, score })
      }
    }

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
      pack_id: r.pack_id,
      pack_name: r.pack_name,
      emotion: r.emotion,
      category: r.category,
      tags: r.tags,
      visible_text: r.visible_text,
      caption: (r.caption || '').slice(0, 120),
      use_when: (r.use_when || '').slice(0, 100),
      file_path: r.file_path || '',
      use_count: r.use_count || 0,
      has_embedding: r.embedding_blob ? 1 : 0,
      score: Number(score.toFixed(3)),
    }
  }
}
