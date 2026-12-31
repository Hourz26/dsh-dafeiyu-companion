import { createHash } from 'node:crypto'
import { cosineSimilarity } from './shared/vector-text.mjs'

function normalizeVec(arr) {
  const f = arr instanceof Float32Array ? arr : Float32Array.from(arr)
  let sum = 0
  for (let i = 0; i < f.length; i++) sum += f[i] * f[i]
  const norm = Math.sqrt(sum)
  if (norm > 0) {
    const out = new Float32Array(f.length)
    for (let i = 0; i < f.length; i++) out[i] = f[i] / norm
    return { vec: out, norm: 1 }
  }
  return { vec: f, norm: 0 }
}

function hashText(s) {
  return createHash('sha1').update(String(s || '').trim()).digest('hex')
}

export function buildDiarySemanticText(row) {
  const kindLabel = row.kind === 'dream' ? '梦境' : row.kind === 'creation' ? '创作' : '日记'
  return `[${kindLabel} ${row.date || ''}] ${row.title || ''}：${row.content || ''}`.trim().slice(0, 600)
}

export function buildIdleSemanticText(row) {
  return String(row.summary || '').trim().slice(0, 500)
}

const EXCLUDED_IDLE_KINDS = new Set(['memory_summary', 'unified_heartbeat', 'tieba_sign'])

export function isMeaningfulIdleRow(row) {
  if (!row || !row.id) return false
  if (EXCLUDED_IDLE_KINDS.has(row.kind)) return false
  const s = String(row.summary || '').trim()
  if (s.length < 8 || s.includes('（SKIP）')) return false
  return true
}

/**
 * 本地向量能力扩展引擎：
 * 1. 贴吧回帖 & 主动私聊防复读语义去重（高相似度自动触发换角度重写）
 * 2. 日记 / 梦境 / 近期闲逛见闻的语义联想召回（零延迟复用记忆引擎查询向量）
 */
export class LifeSemanticEngine {
  constructor({ store, stickerEngine = null, embedTexts = null, logger = console, now = () => Date.now() } = {}) {
    this.store = store
    this.stickerEngine = stickerEngine
    this.customEmbedTexts = embedTexts
    this.logger = logger
    this.now = now
    this.textVecCache = new Map() // sha1 -> Float32Array (normalized)
    this.queryVecCache = new Map() // `${model}:${query}` -> { vec, at }
    this._vecMemCache = new Map() // `${type}:${id}` -> { model, dim, norm, vector }
  }

  _cacheLifeVec(type, id, vec, model) {
    const key = `${type}:${id}`
    this._vecMemCache.set(key, { model, dim: vec.length, norm: 1, vector: vec })
    if (this._vecMemCache.size > 320) {
      this._vecMemCache.delete(this._vecMemCache.keys().next().value)
    }
  }

  _getLifeVecsCached(type, ids) {
    const out = new Map()
    const missing = []
    for (const id of ids) {
      const hit = this._vecMemCache.get(`${type}:${id}`)
      if (hit) out.set(id, hit)
      else missing.push(id)
    }
    if (missing.length) {
      const loaded = this.store.getLifeVectors(type, missing)
      for (const [id, ve] of loaded.entries()) {
        out.set(id, ve)
        this._vecMemCache.set(`${type}:${id}`, ve)
        if (this._vecMemCache.size > 320) {
          this._vecMemCache.delete(this._vecMemCache.keys().next().value)
        }
      }
    }
    return out
  }

  _modelName() {
    const embModel = this.stickerEngine?._embedConfig?.()?.model
    if (embModel) return String(embModel)
    const cfg = this.store?.getSettings?.()?.stickers || {}
    return String(cfg.embedding_model || 'bge-base-zh-v1.5')
  }

  async _embedTexts(texts) {
    if (!texts.length) return []
    let raw = null
    if (typeof this.customEmbedTexts === 'function') {
      raw = await this.customEmbedTexts(texts)
    } else if (this.stickerEngine && typeof this.stickerEngine.embedTexts === 'function') {
      raw = await this.stickerEngine.embedTexts(texts)
    }
    if (!Array.isArray(raw) || raw.length !== texts.length) return null
    return raw.map(v => normalizeVec(v).vec)
  }

  async _embedCachedTexts(texts) {
    const clean = texts.map(t => String(t || '').trim())
    const missingIdx = []
    const missingTexts = []
    const results = new Array(clean.length).fill(null)

    for (let i = 0; i < clean.length; i++) {
      if (!clean[i]) continue
      const key = hashText(clean[i])
      const hit = this.textVecCache.get(key)
      if (hit) results[i] = hit
      else {
        missingIdx.push(i)
        missingTexts.push(clean[i])
      }
    }

    if (missingTexts.length) {
      const vecs = await this._embedTexts(missingTexts)
      if (!vecs) return results
      for (let j = 0; j < missingIdx.length; j++) {
        const idx = missingIdx[j]
        const vec = vecs[j]
        results[idx] = vec
        const key = hashText(clean[idx])
        this.textVecCache.set(key, vec)
        if (this.textVecCache.size > 300) {
          this.textVecCache.delete(this.textVecCache.keys().next().value)
        }
      }
    }
    return results
  }

  async _getQueryVec(query, externalVec = null) {
    if (externalVec && externalVec.length) {
      return normalizeVec(externalVec).vec
    }
    const clean = String(query || '').trim()
    if (!clean) return null
    const cacheKey = `${this._modelName()}:${clean}`
    const hit = this.queryVecCache.get(cacheKey)
    if (hit && this.now() - hit.at < 120000) return hit.vec
    try {
      const vecs = await this._embedTexts([clean])
      if (vecs?.[0]) {
        this.queryVecCache.set(cacheKey, { vec: vecs[0], at: this.now() })
        if (this.queryVecCache.size > 100) {
          this.queryVecCache.delete(this.queryVecCache.keys().next().value)
        }
        return vecs[0]
      }
    } catch (err) {
      this.logger.warn?.('[life-semantic] query embed skipped:', err?.message || err)
    }
    return null
  }

  // === 1. 防复读语义去重（贴吧回帖 & 主动私聊） ===
  async checkRepeatAgainstList(candidateText, recentTexts = [], { threshold = 0.82 } = {}) {
    const cleanCand = String(candidateText || '').replace(/^\[语音\]\s*/, '').trim()
    if (cleanCand.length < 6) return { repeated: false, similarity: 0, matchedText: '' }
    const validRecent = recentTexts
      .map(t => String(t || '').replace(/^\[语音\]\s*/, '').trim())
      .filter(t => t.length >= 6)
    if (!validRecent.length) return { repeated: false, similarity: 0, matchedText: '' }

    try {
      const all = [cleanCand, ...validRecent]
      const vecs = await this._embedCachedTexts(all)
      const candVec = vecs[0]
      if (!candVec) return { repeated: false, similarity: 0, matchedText: '' }

      let bestSim = 0
      let bestText = ''
      for (let i = 0; i < validRecent.length; i++) {
        const rv = vecs[i + 1]
        if (!rv || rv.length !== candVec.length) continue
        const sim = cosineSimilarity(candVec, rv, 1, 1)
        if (sim > bestSim) {
          bestSim = sim
          bestText = validRecent[i]
        }
      }
      return {
        repeated: bestSim >= threshold,
        similarity: Number(bestSim.toFixed(4)),
        matchedText: bestText,
      }
    } catch (err) {
      this.logger.warn?.('[life-semantic] repeat check skipped:', err?.message || err)
      return { repeated: false, similarity: 0, matchedText: '' }
    }
  }

  async checkTiebaRepeat(candidateText, { limit = 20, threshold = 0.82 } = {}) {
    const rows = (this.store.listTiebaOutbox?.(limit * 2) || [])
      .filter(r => r.status === 'confirmed' && r.kind !== 'tieba.sign' && String(r.body || '').trim())
      .slice(0, limit)
    return this.checkRepeatAgainstList(candidateText, rows.map(r => r.body), { threshold })
  }

  async checkProactiveRepeat(candidateText, { targetQq = '', kind = '', limit = 12, threshold = null } = {}) {
    const effThreshold = threshold ?? (kind === 'goodnight' ? 0.86 : 0.80)
    const rows = this.store.listConfirmedProactive?.({ target_qq: targetQq, limit }) || []
    return this.checkRepeatAgainstList(candidateText, rows.map(r => r.result_text), { threshold: effThreshold })
  }

  // === 2. 日记 & 闲逛见闻向量索引与语义联想 ===
  async indexDiary(row) {
    if (!row?.id) return false
    const text = buildDiarySemanticText(row)
    if (!text) return false
    try {
      const vecs = await this._embedTexts([text])
      if (vecs?.[0]) {
        const model = this._modelName()
        this.store.upsertLifeVector('diary', row.id, vecs[0], model)
        this._cacheLifeVec('diary', row.id, vecs[0], model)
        return true
      }
    } catch {}
    return false
  }

  async indexIdleActivity(row) {
    if (!isMeaningfulIdleRow(row)) return false
    const text = buildIdleSemanticText(row)
    try {
      const vecs = await this._embedTexts([text])
      if (vecs?.[0]) {
        const model = this._modelName()
        this.store.upsertLifeVector('idle', row.id, vecs[0], model)
        this._cacheLifeVec('idle', row.id, vecs[0], model)
        return true
      }
    } catch {}
    return false
  }

  async backfillMissing({ force = false, maxDiaries = 60, maxIdle = 120, batchSize = 16 } = {}) {
    const model = this._modelName()
    const diaries = this.store.listDiaries({ limit: maxDiaries })
    const idles = this.store.listMeaningfulIdleActivities(maxIdle)

    const diaryVecs = force ? new Map() : this.store.getLifeVectors('diary', diaries.map(d => d.id))
    const idleVecs = force ? new Map() : this.store.getLifeVectors('idle', idles.map(i => i.id))

    const todo = []
    for (const d of diaries) {
      const cur = diaryVecs.get(d.id)
      if (!cur || cur.model !== model) {
        todo.push({ type: 'diary', id: d.id, text: buildDiarySemanticText(d) })
      }
    }
    for (const it of idles) {
      const cur = idleVecs.get(it.id)
      if (!cur || cur.model !== model) {
        todo.push({ type: 'idle', id: it.id, text: buildIdleSemanticText(it) })
      }
    }

    let diaryDone = 0
    let idleDone = 0
    let failed = 0
    for (let i = 0; i < todo.length; i += batchSize) {
      const slice = todo.slice(i, i + batchSize)
      try {
        const vecs = await this._embedTexts(slice.map(x => x.text))
        if (!vecs) { failed += slice.length; break }
        for (let j = 0; j < slice.length; j++) {
          this.store.upsertLifeVector(slice[j].type, slice[j].id, vecs[j], model)
          this._cacheLifeVec(slice[j].type, slice[j].id, vecs[j], model)
          if (slice[j].type === 'diary') diaryDone++
          else idleDone++
        }
      } catch (err) {
        failed += slice.length
        this.logger.warn?.('[life-semantic] backfill batch skipped:', err?.message || err)
        break
      }
    }
    return { ok: true, model, diaryDone, idleDone, failed }
  }

  async recallRelated({ query = '', queryVector = null, limit = 2, minScore = 0.48 } = {}) {
    const clean = String(query || '').trim()
    if (clean.length < 3 && (!queryVector || !queryVector.length)) {
      return { items: [], promptBlock: '' }
    }
    const qVec = await this._getQueryVec(clean, queryVector)
    if (!qVec) return { items: [], promptBlock: '' }

    const diaries = this.store.listDiaries({ limit: 40 })
    const idles = this.store.listMeaningfulIdleActivities(120)
    const dVecs = this._getLifeVecsCached('diary', diaries.map(d => d.id))
    const iVecs = this._getLifeVecsCached('idle', idles.map(i => i.id))

    const nowTs = this.now()
    const scored = []

    for (const d of diaries) {
      const ve = dVecs.get(d.id)
      if (!ve || ve.dim !== qVec.length) continue
      const sim = Math.max(0, cosineSimilarity(qVec, ve.vector, 1, ve.norm))
      if (sim < minScore) continue
      const ageDays = Math.max(0, (nowTs - Number(d.created_at || nowTs)) / 86400000)
      const recencyBonus = 0.05 * Math.exp(-ageDays / 10)
      const tag = d.kind === 'dream' ? '梦境' : d.kind === 'creation' ? '创作' : '日记'
      scored.push({
        type: 'diary',
        id: d.id,
        date: d.date,
        tag,
        similarity: Number(sim.toFixed(4)),
        score: Number((sim + recencyBonus).toFixed(4)),
        snippet: `[${tag} ${d.date}] ${String(d.content || '').replace(/\s+/g, ' ').slice(0, 95)}`,
      })
    }

    for (const it of idles) {
      const ve = iVecs.get(it.id)
      if (!ve || ve.dim !== qVec.length) continue
      const sim = Math.max(0, cosineSimilarity(qVec, ve.vector, 1, ve.norm))
      if (sim < minScore) continue
      const ageDays = Math.max(0, (nowTs - Number(it.created_at || nowTs)) / 86400000)
      const recencyBonus = 0.04 * Math.exp(-ageDays / 7)
      scored.push({
        type: 'idle',
        id: it.id,
        tag: '见闻',
        similarity: Number(sim.toFixed(4)),
        score: Number((sim + recencyBonus).toFixed(4)),
        snippet: `[见闻] ${String(it.summary || '').replace(/\s+/g, ' ').slice(0, 95)}`,
      })
    }

    scored.sort((a, b) => b.score - a.score)
    // 去重：避免相同开头内容占满名额（如两条一模一样的兜底梦境）
    const picked = []
    const seenPrefix = new Set()
    for (const item of scored) {
      const key = item.snippet.replace(/^\[[^\]]+\]\s*/, '').slice(0, 22)
      if (seenPrefix.has(key)) continue
      seenPrefix.add(key)
      picked.push(item)
      if (picked.length >= limit) break
    }

    const promptBlock = picked.length
      ? `最近记过相关的事：\n` + picked.map(p => `- ${p.snippet}`).join('\n')
      : ''
    return { items: picked, promptBlock }
  }
}
