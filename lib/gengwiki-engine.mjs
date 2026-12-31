import { createHash } from 'node:crypto'
import {
  bufferToFloat32,
  cosineSimilarity,
  float32ToBuffer,
  tokenizeCjk,
} from './shared/vector-text.mjs'
import { assertSafeProviderUrl } from './shared/net-safe.mjs'
import { resolveCloudServiceConfig } from './host-model-router.mjs'

function lexicalScore(qTokens, doc) {
  if (!qTokens.size || !doc) return 0
  const dTokens = tokenizeCjk(doc)
  if (!dTokens.size) return 0
  let hits = 0
  for (const t of qTokens) if (dTokens.has(t)) hits++
  return hits / Math.sqrt(qTokens.size * Math.max(4, dTokens.size * 0.35))
}

function hashEntry(obj) {
  return createHash('sha256').update(JSON.stringify(obj)).digest('hex').slice(0, 24)
}

/**
 * 梗Wiki（https://gengwiki.com）本地持久化增量同步引擎：
 * - 定期自动分页增量拉取 /v1/trending、/v1/memes（有 Key 或公开可用时）与 /v1/people 落库到 SQLite gengwiki_entries；
 * - 按 content_hash 增量对比，只写入新增/变更词条，只对缺失向量词条补算 bge-base-zh-v1.5 向量；
 * - 启动即从本地 SQLite 秒级加载，离线/断网照样可用；仅高相关时按需注入 1~2 条，绝不膨胀提示词。
 */
export class GengWikiEngine {
  constructor({ store, stickerEngine = null, learningAdapter = null, fetcher = globalThis.fetch, logger = console, now = () => Date.now() } = {}) {
    this.store = store
    this.stickerEngine = stickerEngine
    this.learningAdapter = learningAdapter
    this.fetcher = fetcher
    this.logger = logger
    this.now = now
    this.cache = {
      memes: [],
      people: [],
      vectors: new Map(), // entry_key -> Float32Array
      fetchedAt: 0,
      lastError: '',
      lastSyncResult: null,
    }
    this._syncing = null
    this._timer = null
    this._bootTimer = null
    this._queryVecCache = new Map() // `${model}::${q}` -> { vec, at }
    this._loadFromStore()
  }

  _embeddingModel() {
    const s = this.store?.getSettings?.() || {}
    return String(resolveCloudServiceConfig('embedding', s).model || s.stickers?.embedding_model || 'bge-base-zh-v1.5')
  }

  _cfg() {
    const s = this.store?.getSettings?.() || {}
    const g = s.gengwiki || {}
    const ttlMin = Number(g.cache_ttl_minutes)
    const syncIntervalMs = (Number.isFinite(ttlMin) && ttlMin > 0)
      ? Math.max(5, ttlMin) * 60000
      : Math.max(1, Number(g.sync_interval_hours || 6)) * 3600000
    return {
      enabled: g.enabled !== false,
      autoInject: g.auto_inject !== false,
      apiBase: String(g.api_base || 'https://api.gengwiki.com').replace(/\/+$/, ''),
      apiKey: String(g.api_key || '').trim(),
      syncIntervalMs,
    }
  }

  _loadFromStore() {
    if (!this.store || typeof this.store.listGengWikiEntries !== 'function') return
    try {
      const rows = this.store.listGengWikiEntries({ limit: 5000 })
      const memes = []
      const people = []
      const vectors = new Map()
      for (const r of rows) {
        if (r.embedding_blob) {
          const vec = bufferToFloat32(r.embedding_blob)
          if (vec) vectors.set(r.entry_key, vec)
        }
        if (r.kind === 'person') {
          people.push({ id: r.entry_key, name: r.title, aliases: r.aliases, tags: r.tags, bio: r.summary, quotes: r.quotes })
        } else {
          memes.push({ slug: r.title, title: r.title, aliases: r.aliases, tags: r.tags, summary: r.summary })
        }
      }
      this.cache.memes = memes
      this.cache.people = people
      this.cache.vectors = vectors
    } catch {}
  }

  startPeriodicSync() {
    this.stopPeriodicSync()
    const { enabled, syncIntervalMs } = this._cfg()
    if (!enabled) return
    // 启动 12 秒后静默做一次增量同步，之后每 6 小时自动增量同步
    this._bootTimer = setTimeout(() => {
      this._bootTimer = null
      this.syncIncremental({ force: false }).catch(() => {})
    }, 12000)
    this._bootTimer.unref?.()
    this._timer = setInterval(() => {
      this.syncIncremental({ force: false }).catch(() => {})
    }, syncIntervalMs)
    this._timer.unref?.()
  }

  stopPeriodicSync() {
    if (this._bootTimer) { clearTimeout(this._bootTimer); this._bootTimer = null }
    if (this._timer) { clearInterval(this._timer); this._timer = null }
  }

  async _fetchJson(path) {
    const { apiBase, apiKey } = this._cfg()
    const safeBase = assertSafeProviderUrl(apiBase, { allowLocalhost: true, allowPrivateLan: false }).toString().replace(/\/+$/, '')
    const res = await this.fetcher(`${safeBase}${path}`, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'dsh-dafeiyu-companion/0.4',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    })
    if (!res.ok) throw new Error(`GengWiki HTTP ${res.status}`)
    return await res.json()
  }

  async _fetchAllPages(endpoint, { pageSize = 100, maxPages = 20 } = {}) {
    const out = []
    for (let page = 0; page < maxPages; page++) {
      const offset = page * pageSize
      const sep = endpoint.includes('?') ? '&' : '?'
      let raw
      try {
        raw = await this._fetchJson(`${endpoint}${sep}limit=${pageSize}&offset=${offset}`)
      } catch {
        break
      }
      const list = Array.isArray(raw) ? raw : (Array.isArray(raw?.items) ? raw.items : [])
      if (!list.length) break
      out.push(...list)
      if (list.length < pageSize) break
    }
    return out
  }

  async refresh({ force = false } = {}) {
    return await this.syncIncremental({ force })
  }

  /** 分页增量拉取梗Wiki 全量词条入本地 SQLite，并只对新增/变更词条补算向量 */
  async syncIncremental({ force = false, maxPages = 20 } = {}) {
    const cfg = this._cfg()
    if (!cfg.enabled) return { ok: false, reason: '梗Wiki未启用' }
    if (!force && this.cache.fetchedAt && (this.now() - this.cache.fetchedAt) < cfg.syncIntervalMs && (this.cache.memes.length || this.cache.people.length)) {
      return { ok: true, cached: true, ...this.getStatus() }
    }
    if (this._syncing) return await this._syncing

    this._syncing = (async () => {
      let added = 0
      let updated = 0
      let unchanged = 0
      const needEmbed = []
      try {
        const [trendingRaw, searchedRaw, tagsRaw, pagedPeople, linkedPeopleRaw] = await Promise.all([
          this._fetchJson('/v1/trending?limit=100').catch(() => []),
          this._fetchAllPages('/v1/memes/search?q=', { pageSize: 100, maxPages }).catch(() => []),
          this._fetchJson('/v1/tags').catch(() => []),
          this._fetchAllPages('/v1/people', { pageSize: 100, maxPages }).catch(() => []),
          this._fetchJson('/v1/people/linked').catch(() => []),
        ])
        const trendingList = Array.isArray(trendingRaw) ? trendingRaw : (Array.isArray(trendingRaw?.items) ? trendingRaw.items : [])
        const tagsList = Array.isArray(tagsRaw) ? tagsRaw : []
        // 按标签补充拉取全站各分类热梗（3 路并发批处理加速，避免 25 次串行等待）
        const tagMemes = []
        const tagNames = tagsList.slice(0, 25).map(t => String(t?.name || '').trim()).filter(Boolean)
        for (let i = 0; i < tagNames.length; i += 3) {
          const batch = tagNames.slice(i, i + 3)
          const resList = await Promise.all(
            batch.map(tName => this._fetchJson(`/v1/trending?tag=${encodeURIComponent(tName)}&limit=100`).catch(() => []))
          )
          for (const tm of resList) {
            if (Array.isArray(tm)) tagMemes.push(...tm)
          }
        }
        const allMemes = [...trendingList, ...searchedRaw, ...tagMemes]
        const seenMemeKeys = new Set()
        const linkedPeople = Array.isArray(linkedPeopleRaw) ? linkedPeopleRaw : []
        const seenPeopleKeys = new Set()

        const runUpserts = () => {
          for (const m of allMemes) {
            const title = String(m?.title || m?.slug || '').trim()
            if (!title) continue
            const entryKey = `m:${title}`
            if (seenMemeKeys.has(entryKey)) continue
            seenMemeKeys.add(entryKey)
            const aliases = Array.isArray(m.aliases) ? m.aliases.map(String) : []
            const tags = Array.isArray(m.tags) ? m.tags.map(String) : (Array.isArray(m.categories) ? m.categories.map(String) : [])
            const rawSum = String(m.summary || m.description || '').trim()
            const usage = String(m.usage_scenario || '').replace(/\s+/g, ' ').trim()
            const summary = (usage ? `${rawSum.slice(0, 180)}｜用法：${usage.slice(0, 130)}` : rawSum).slice(0, 340)
            const ch = hashEntry({ title, aliases, tags, summary })
            if (this.store?.upsertGengWikiEntry) {
              const r = this.store.upsertGengWikiEntry({ entry_key: entryKey, kind: 'meme', title, aliases, tags, summary, quotes: [], content_hash: ch })
              if (r.status === 'added') added++
              else if (r.status === 'updated') updated++
              else unchanged++
              if (r.needsEmbedding) needEmbed.push({ key: entryKey, text: `${title} ${aliases.join(' ')} ${tags.join(' ')} ${summary}` })
            }
          }

          for (const p of [...pagedPeople, ...linkedPeople]) {
            const name = String(p?.name || '').trim()
            if (!name) continue
            const entryKey = `p:${name}`
            if (seenPeopleKeys.has(entryKey)) continue
            seenPeopleKeys.add(entryKey)
            const aliases = Array.isArray(p.aliases) ? p.aliases.map(String) : []
            const tags = Array.isArray(p.tags) ? p.tags.map(String) : []
            const bio = String(p.bio || '').slice(0, 300)
            const quotes = Array.isArray(p.quotes) ? p.quotes.map(q => typeof q === 'string' ? q : String(q?.text || q?.content || '')).filter(Boolean).slice(0, 8) : []
            const ch = hashEntry({ name, aliases, tags, bio, quotes })
            if (this.store?.upsertGengWikiEntry) {
              const r = this.store.upsertGengWikiEntry({ entry_key: entryKey, kind: 'person', title: name, aliases, tags, summary: bio, quotes, content_hash: ch })
              if (r.status === 'added') added++
              else if (r.status === 'updated') updated++
              else unchanged++
              if (r.needsEmbedding) needEmbed.push({ key: entryKey, text: `${name} ${aliases.join(' ')} ${tags.join(' ')} ${bio} ${quotes.join(' ')}` })
            }
          }
        }
        if (typeof this.store?.withTransaction === 'function') this.store.withTransaction(runUpserts)
        else runUpserts()

        let embedded = 0
        if (needEmbed.length && this.stickerEngine && typeof this.stickerEngine.embedTexts === 'function') {
          const modelName = this._embeddingModel()
          for (let i = 0; i < needEmbed.length; i += 24) {
            const batch = needEmbed.slice(i, i + 24)
            try {
              const vecs = await this.stickerEngine.embedTexts(batch.map(b => b.text))
              for (let j = 0; j < batch.length; j++) {
                if (vecs?.[j]?.length) {
                  this.store?.updateGengWikiEmbedding?.(batch[j].key, float32ToBuffer(vecs[j]), modelName)
                  embedded++
                }
              }
            } catch {
              break
            }
          }
        }

        this._loadFromStore()
        const syncedToLearning = this.syncAllToLearning()
        this.cache.fetchedAt = this.now()
        this.cache.lastError = ''
        const summaryRes = {
          ok: true,
          added,
          updated,
          unchanged,
          embedded,
          syncedToLearning,
          memes: this.cache.memes.length,
          people: this.cache.people.length,
          guest: !cfg.apiKey,
        }
        this.cache.lastSyncResult = summaryRes
        if (added > 0 || updated > 0) {
          this.logger.info?.(`[大肥鱼陪伴] 梗Wiki 增量同步完成: 新增 ${added} / 更新 ${updated} / 未变 ${unchanged} / 向量化 ${embedded}（本地共 ${summaryRes.memes} 梗 + ${summaryRes.people} 人物）`)
        }
        return summaryRes
      } catch (err) {
        this.cache.lastError = err?.message || String(err)
        return { ok: false, reason: this.cache.lastError }
      } finally {
        this._syncing = null
      }
    })()
    return await this._syncing
  }

  getStatus() {
    const cfg = this._cfg()
    const dbStats = this.store?.getGengWikiStats?.() || { memes: this.cache.memes.length, people: this.cache.people.length, embedded: this.cache.vectors.size }
    return {
      enabled: cfg.enabled,
      auto_inject: cfg.autoInject,
      guest: !cfg.apiKey,
      memes: dbStats.memes,
      people: dbStats.people,
      vectors: dbStats.embedded,
      fetched_at: this.cache.fetchedAt,
      last_error: this.cache.lastError,
      last_sync: this.cache.lastSyncResult,
    }
  }

  async getTrending(limit = 10) {
    if (!this.cache.memes.length) await this.syncIncremental({ force: false })
    return this.cache.memes.slice(0, limit)
  }

  async search(query = '', { limit = 5, queryVector = null } = {}) {
    if (!this.cache.memes.length && !this.cache.people.length) {
      await this.syncIncremental({ force: false })
    }
    const q = String(query || '').trim()
    const all = [
      ...this.cache.memes.map(m => ({
        kind: 'meme',
        key: `m:${m.title}`,
        title: m.title,
        doc: `${m.title} ${m.aliases.join(' ')} ${m.tags.join(' ')} ${m.summary}`,
        summary: m.summary,
        tags: m.tags,
      })),
      ...this.cache.people.map(p => ({
        kind: 'person',
        key: `p:${p.name}`,
        title: p.name,
        doc: `${p.name} ${p.aliases.join(' ')} ${p.tags.join(' ')} ${p.bio} ${p.quotes.join(' ')}`,
        summary: p.bio,
        quotes: p.quotes,
        tags: p.tags,
      })),
    ]
    if (!q) return all.slice(0, limit)

    let qVec = queryVector
    if (!qVec && this.stickerEngine && typeof this.stickerEngine.embedTexts === 'function' && this.cache.vectors.size > 0) {
      const ck = `${this._embeddingModel()}::${q}`
      const hit = this._queryVecCache.get(ck)
      if (hit && this.now() - hit.at < 120000) {
        qVec = hit.vec
      } else {
        try {
          const vecs = await this.stickerEngine.embedTexts([q])
          if (vecs?.[0]?.length) {
            qVec = Float32Array.from(vecs[0])
            this._queryVecCache.set(ck, { vec: qVec, at: this.now() })
            if (this._queryVecCache.size > 64) this._queryVecCache.delete(this._queryVecCache.keys().next().value)
          }
        } catch {}
      }
    }

    const qLower = q.toLowerCase()
    const qTokens = tokenizeCjk(q)
    const scored = all.map(item => {
      const titleLow = item.title.toLowerCase()
      const exactBonus = (qLower.length >= 2 && titleLow.length >= 2 && (titleLow.includes(qLower) || qLower.includes(titleLow))) ? 0.45 : 0
      const lex = lexicalScore(qTokens, item.doc)
      let vecScore = 0
      if (qVec) {
        const iv = this.cache.vectors.get(item.key)
        if (iv && iv.length === qVec.length) vecScore = Math.max(0, cosineSimilarity(qVec, iv))
      }
      const score = (qVec && vecScore > 0 ? (vecScore * 0.68 + lex * 0.32) : lex) + exactBonus
      return { ...item, score: Number(score.toFixed(3)) }
    })
    scored.sort((a, b) => b.score - a.score)
    return scored.slice(0, limit)
  }

  /**
   * 将本地梗Wiki 词条统一合并进 Learning Engine v2 黑话词典（learn_jargon，source_type='gengwiki'，全局生效），
   * 并直接复用本地已算好的 768 维向量；若用户曾手动暂停/拒绝某词条，尊重选择绝不覆盖复活。
   */
  syncAllToLearning() {
    const lStore = this.learningAdapter?.engine?.store
    if (!lStore || typeof lStore.upsertJargon !== 'function') return 0
    const rows = this.store?.listGengWikiEntries?.({ limit: 5000 }) || []
    if (!rows.length) return 0
    const existingAll = lStore.listJargon({ limit: 5000 }) || []
    const existingByTerm = new Map()
    const blockedTerms = new Set()
    for (const j of existingAll) {
      const k = String(j.term || '').trim().toLowerCase()
      if (!k) continue
      if (j.scope_id === 'global' && (j.status === 'rejected' || j.status === 'paused')) {
        blockedTerms.add(k)
      }
      if (j.scope_id === 'global' && !existingByTerm.has(k)) {
        existingByTerm.set(k, j)
      }
    }
    const modelName = this._embeddingModel()
    let count = 0
    for (const r of rows) {
      const term = String(r.title || '').trim()
      const termLower = term.toLowerCase()
      if (!term || blockedTerms.has(termLower)) continue
      const quoteStr = r.quotes?.length ? `｜代表语录：「${r.quotes[0]}」` : ''
      const meaning = `${r.kind === 'person' ? '[人物梗] ' : ''}${String(r.summary || '').trim()}${quoteStr}`.slice(0, 300)
      const ctxSample = [
        r.aliases?.length ? `别名:${r.aliases.slice(0, 3).join('/')}` : '',
        r.tags?.length ? `标签:${r.tags.slice(0, 4).join('/')}` : '',
      ].filter(Boolean).join('；').slice(0, 200)
      // 增量保护：已同步且释义/标签未变化的梗Wiki词条绝不重复刷写 updated_at，避免每 6 小时把 260+ 词条顶到最前挤爆聊天自学习黑话
      const prev = existingByTerm.get(termLower)
      if (prev && prev.status === 'approved' && prev.meaning === meaning && (prev.context_sample || '') === ctxSample) {
        continue
      }
      const saved = lStore.upsertJargon({
        term,
        scopeId: 'global',
        isGlobal: true,
        meaning,
        contextSample: ctxSample,
        confidence: 0.9,
        status: 'approved',
        sourceType: 'gengwiki',
      })
      if (saved) {
        count++
        const vec = r.embedding_blob ? bufferToFloat32(r.embedding_blob) : this.cache.vectors.get(r.entry_key)
        if (vec && vec.length && typeof lStore.upsertVector === 'function') {
          try { lStore.upsertVector('jargon', saved.id, vec, r.embedding_model || modelName) } catch {}
        }
      }
    }
    return count
  }

  /** 按需语义召回：挂载 Learning Engine v2 后已合并为单轨黑话词典统一召回，避免重复注入；未挂载时降级本地召回 */
  async buildPromptHint(query = '', { maxItems = 2, minScore = 0.56, queryVector = null } = {}) {
    if (this.learningAdapter) return ''
    const cfg = this._cfg()
    if (!cfg.enabled || !cfg.autoInject) return ''
    const q = String(query || '').trim()
    if (q.length < 2) return ''
    if (!this.cache.memes.length && !this.cache.people.length) {
      this.syncIncremental({ force: false }).catch(() => {})
      return ''
    }
    const hits = (await this.search(q, { limit: maxItems + 1, queryVector }))
      .filter(h => h.score >= minScore)
      .slice(0, maxItems)
    if (!hits.length) return ''
    const lines = hits.map(h => {
      if (h.kind === 'person') {
        const qStr = h.quotes?.length ? `｜常说：「${h.quotes[0]}」` : ''
        return `- ${h.title}：${h.summary.slice(0, 62)}${qStr}`
      }
      return `- ${h.title}：${h.summary.slice(0, 68)}`
    })
    return `顺手能接的热梗：\n${lines.join('\n')}`
  }
}
