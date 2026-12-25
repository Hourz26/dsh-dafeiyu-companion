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

function lexicalScore(qTokens, doc) {
  if (!qTokens.size || !doc) return 0
  const dTokens = tokenize(doc)
  if (!dTokens.size) return 0
  let hits = 0
  for (const t of qTokens) if (dTokens.has(t)) hits++
  return hits / Math.sqrt(qTokens.size * Math.max(4, dTokens.size * 0.35))
}

/**
 * 梗Wiki（https://gengwiki.com）轻量接入引擎：
 * - 支持免 Key 游客模式（拉取全站前 20 热门热梗 + 10 位抽象人物与语录）；
 * - 填入个人 API Key 后自动解锁更多词条与绑定人物；
 * - 复用本地 bge-base-zh-v1.5 向量做语义筛选，仅高相关时按需注入 1~2 条，绝不膨胀提示词。
 */
export class GengWikiEngine {
  constructor({ store, stickerEngine = null, fetcher = globalThis.fetch, logger = console, now = () => Date.now() } = {}) {
    this.store = store
    this.stickerEngine = stickerEngine
    this.fetcher = fetcher
    this.logger = logger
    this.now = now
    this.cache = {
      memes: [],
      people: [],
      vectors: new Map(), // key -> Float32Array
      fetchedAt: 0,
      lastError: '',
    }
    this._refreshing = null
  }

  _cfg() {
    const s = this.store?.getSettings?.() || {}
    const g = s.gengwiki || {}
    return {
      enabled: g.enabled !== false,
      autoInject: g.auto_inject !== false,
      apiBase: String(g.api_base || 'https://api.gengwiki.com').replace(/\/+$/, ''),
      apiKey: String(g.api_key || '').trim(),
      ttlMs: Math.max(5, Number(g.cache_ttl_minutes || 30)) * 60000,
    }
  }

  async _fetchJson(path) {
    const { apiBase, apiKey } = this._cfg()
    const res = await this.fetcher(`${apiBase}${path}`, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'dsh-dafeiyu-companion/0.4',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      signal: AbortSignal.timeout(12000),
    })
    if (!res.ok) throw new Error(`GengWiki HTTP ${res.status}`)
    return await res.json()
  }

  async refresh({ force = false } = {}) {
    const cfg = this._cfg()
    if (!cfg.enabled) return { ok: false, reason: '梗Wiki未启用' }
    if (!force && this.cache.fetchedAt && (this.now() - this.cache.fetchedAt) < cfg.ttlMs && (this.cache.memes.length || this.cache.people.length)) {
      return { ok: true, cached: true, memes: this.cache.memes.length, people: this.cache.people.length }
    }
    if (this._refreshing) return await this._refreshing
    this._refreshing = (async () => {
      try {
        const [trendingRaw, peopleRaw] = await Promise.all([
          this._fetchJson('/v1/trending?limit=25').catch(() => []),
          this._fetchJson('/v1/people?limit=20').catch(() => []),
        ])
        const memes = Array.isArray(trendingRaw) ? trendingRaw : (Array.isArray(trendingRaw?.items) ? trendingRaw.items : [])
        const people = Array.isArray(peopleRaw) ? peopleRaw : (Array.isArray(peopleRaw?.items) ? peopleRaw.items : [])
        if (memes.length || people.length) {
          this.cache.memes = memes.map(m => ({
            slug: String(m.slug || m.title || ''),
            title: String(m.title || m.slug || ''),
            aliases: Array.isArray(m.aliases) ? m.aliases.map(String) : [],
            tags: Array.isArray(m.tags) ? m.tags.map(String) : [],
            summary: String(m.summary || m.description || '').slice(0, 220),
          })).filter(m => m.title)
          this.cache.people = people.map(p => ({
            id: String(p.id || p.name || ''),
            name: String(p.name || ''),
            aliases: Array.isArray(p.aliases) ? p.aliases.map(String) : [],
            tags: Array.isArray(p.tags) ? p.tags.map(String) : [],
            bio: String(p.bio || '').slice(0, 200),
            quotes: Array.isArray(p.quotes) ? p.quotes.map(q => typeof q === 'string' ? q : String(q?.text || q?.content || '')).filter(Boolean).slice(0, 6) : [],
          })).filter(p => p.name)
          this.cache.fetchedAt = this.now()
          this.cache.lastError = ''
          this._embedCacheAsync().catch(() => {})
        }
        return { ok: true, memes: this.cache.memes.length, people: this.cache.people.length, guest: !cfg.apiKey }
      } catch (err) {
        this.cache.lastError = err?.message || String(err)
        return { ok: false, reason: this.cache.lastError }
      } finally {
        this._refreshing = null
      }
    })()
    return await this._refreshing
  }

  async _embedCacheAsync() {
    if (!this.stickerEngine || typeof this.stickerEngine.embedTexts !== 'function') return
    const items = [
      ...this.cache.memes.map(m => ({ key: `m:${m.title}`, text: `${m.title} ${m.aliases.join(' ')} ${m.tags.join(' ')} ${m.summary}` })),
      ...this.cache.people.map(p => ({ key: `p:${p.name}`, text: `${p.name} ${p.aliases.join(' ')} ${p.bio} ${p.quotes.join(' ')}` })),
    ].filter(it => !this.cache.vectors.has(it.key))
    if (!items.length) return
    for (let i = 0; i < items.length; i += 20) {
      const batch = items.slice(i, i + 20)
      try {
        const vecs = await this.stickerEngine.embedTexts(batch.map(b => b.text))
        for (let j = 0; j < batch.length; j++) {
          if (vecs?.[j]?.length) this.cache.vectors.set(batch[j].key, Float32Array.from(vecs[j]))
        }
      } catch {
        break
      }
    }
  }

  getStatus() {
    const cfg = this._cfg()
    return {
      enabled: cfg.enabled,
      auto_inject: cfg.autoInject,
      guest: !cfg.apiKey,
      memes: this.cache.memes.length,
      people: this.cache.people.length,
      vectors: this.cache.vectors.size,
      fetched_at: this.cache.fetchedAt,
      last_error: this.cache.lastError,
    }
  }

  async getTrending(limit = 10) {
    await this.refresh({ force: false })
    return this.cache.memes.slice(0, limit)
  }

  async search(query = '', { limit = 5, queryVector = null } = {}) {
    await this.refresh({ force: false })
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
      try {
        const vecs = await this.stickerEngine.embedTexts([q])
        if (vecs?.[0]?.length) qVec = Float32Array.from(vecs[0])
      } catch {}
    }

    const qLower = q.toLowerCase()
    const qTokens = tokenize(q)
    const scored = all.map(item => {
      const exactBonus = item.title.toLowerCase().includes(qLower) || qLower.includes(item.title.toLowerCase()) ? 0.45 : 0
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

  /** 按需语义召回（仅高相关时返回 1~2 条，绝不挤占提示词） */
  async buildPromptHint(query = '', { maxItems = 2, minScore = 0.56, queryVector = null } = {}) {
    const cfg = this._cfg()
    if (!cfg.enabled || !cfg.autoInject) return ''
    const q = String(query || '').trim()
    if (q.length < 2) return ''
    // 不阻塞首轮：如果缓存为空则后台拉取，本轮直接返回空
    if (!this.cache.memes.length && !this.cache.people.length) {
      this.refresh({ force: false }).catch(() => {})
      return ''
    }
    const hits = (await this.search(q, { limit: maxItems + 1, queryVector }))
      .filter(h => h.score >= minScore)
      .slice(0, maxItems)
    if (!hits.length) return ''
    const lines = hits.map(h => {
      if (h.kind === 'person') {
        const qStr = h.quotes?.length ? `｜代表语录：「${h.quotes[0]}」` : ''
        return `- [人物梗] ${h.title}：${h.summary.slice(0, 80)}${qStr}`
      }
      return `- [热梗] ${h.title}：${h.summary.slice(0, 95)}`
    })
    return `【梗Wiki 语境热梗参考（自然顺口时可接梗，切忌生硬背诵）】\n${lines.join('\n')}`
  }
}
