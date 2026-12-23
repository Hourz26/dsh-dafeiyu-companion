import { shanghaiNow } from './store.mjs'

export const TIEBA_QUERY_RE = /(?:贴吧|吧里|逛吧|读[帖贴]|回[帖贴]|发[帖贴]|发(?:过|了)?(?:的|新|主|水)?[帖贴]|新[帖贴]|主[帖贴]|水[帖贴]|发的[帖贴]|[帖贴]子|大肥鱼吧|图拉丁|孙笑川|抗压|asoul|楼中楼|吧友|签到|tieba\.baidu)/i

const CORE_ALLOWED_CATEGORIES = new Set(['owner_identity', 'owner_preference', 'relationship_boundary', 'life_fact'])
const CORE_REJECT_CONTENT_RE = /(?:dafeiyu_|工具|接口|参数|白名单|额度|上限|token|cookie|onebot|看不到自己|收藏最近图片|插件|提示词|报错|bug|api|模型|头像|贴吧|发帖|回帖|新帖|旧帖|发过.{0,12}[帖贴]|图拉丁|孙笑川|抗压|asoul|楼中楼|吧友|逛吧|签到|自称.{0,4}本鱼|是鲸鱼不是猫|鲸鱼娘|蓝发蓝瞳|往事|调侃|嘴硬|认账|刚才|上次|昨天|今天刚|试了一下|翻.{0,6}旧)/i
const CORE_REJECT_LABEL_RE = /^(?:自称|身份|互动风格|贴吧往事|表情包能力边界|发帖额度|发帖边界|工具|系统|状态|测试)$/i

/**
 * 严格判定自动总结提炼出的候选是否够格写入「常驻核心记忆」：
 * 仅允许极其稳定、跨会话持续重要的主人身份/长期偏好/生活事实/关系边界；
 * 拦截单次事件、贴吧动态、工具技术细节、角色自带设定与重复条目。
 */
export function isEligibleAutoCoreMemory(candidate, existingCores = []) {
  const label = String(candidate?.label || '').trim()
  const content = String(candidate?.content || '').trim()
  if (label.length < 2 || label.length > 16) return { ok: false, reason: '标签长度不合规范' }
  if (content.length < 4 || content.length > 120) return { ok: false, reason: '内容长度不合规范' }
  if (candidate?.confidence !== undefined && Number(candidate.confidence) < 0.85) {
    return { ok: false, reason: '置信度不足 0.85' }
  }
  if (candidate?.category !== undefined && !CORE_ALLOWED_CATEGORIES.has(String(candidate.category).trim())) {
    return { ok: false, reason: '不属于核心记忆允许类别' }
  }
  if (CORE_REJECT_LABEL_RE.test(label) || CORE_REJECT_CONTENT_RE.test(`${label} ${content}`)) {
    return { ok: false, reason: '属于单次事件/贴吧动态/工具细节或内置设定' }
  }
  const existingSameLabel = existingCores.find(e => String(e.label || '').trim() === label)
  if (!existingSameLabel && existingCores.length >= 8) {
    return { ok: false, reason: '自动核心记忆已达精简上限(8条)' }
  }
  const candToks = tokenize(content)
  for (const e of existingCores) {
    if (String(e.label || '').trim() === label) continue
    if (jaccardSimilarity(candToks, tokenize(e.content)) >= 0.55) {
      return { ok: false, reason: `与已有核心记忆「${e.label}」高度重复` }
    }
  }
  return { ok: true }
}

/** 中英文混合分词（英文/数字词元 + 中文单字与二元切词，兼顾短词和语义） */
export function tokenize(text) {
  const s = String(text || '').toLowerCase()
  const tokens = []
  const ascii = s.match(/[a-z0-9_]{2,}/g) || []
  tokens.push(...ascii)
  const cjk = s.replace(/[^\u4e00-\u9fff]/g, '')
  for (let i = 0; i < cjk.length; i++) {
    tokens.push(cjk[i])
    if (i + 1 < cjk.length) tokens.push(cjk.slice(i, i + 2))
  }
  return tokens
}

export function jaccardSimilarity(tokensA, tokensB) {
  const setA = new Set(tokensA)
  const setB = new Set(tokensB)
  if (!setA.size || !setB.size) return 0
  let inter = 0
  for (const t of setA) if (setB.has(t)) inter++
  return inter / (setA.size + setB.size - inter)
}

export class MemoryEngine {
  constructor({ store, llmCall = null, now = () => Date.now(), delegateDynamicMemory = false, delegateLearning = false, onCoreMemoryUpsert = null }) {
    this.store = store
    this.llmCall = llmCall
    this.now = now
    this.delegateDynamicMemory = Boolean(delegateDynamicMemory)
    this.delegateLearning = Boolean(delegateLearning)
    this.onCoreMemoryUpsert = typeof onCoreMemoryUpsert === 'function' ? onCoreMemoryUpsert : null
    this.lastQueryByTarget = new Map() // target_qq -> recent query text
  }

  rememberLastQuery(target_qq, text) {
    if (target_qq && text) this.lastQueryByTarget.set(String(target_qq), String(text).slice(0, 600))
  }

  /**
   * 拟人化衰减权重：
   * 忘得快慢看人（personWeight 0..100），不看固定日历；
   * imprint=1 永久烙印永不衰减；recall_count 越多越牢固。
   */
  computeDecay(row, personWeight = 85) {
    if (row.imprint) return 1.0
    const ageDays = Math.max(0, (this.now() - (row.updated_at || row.created_at || this.now())) / 86400000)
    // weight 0 -> 半衰期 30 天；weight 100 -> 半衰期 430 天
    const halfLifeDays = 30 + (Math.max(0, Math.min(100, personWeight)) / 100) * 400
    const reinforcementBoost = 1 + Math.min(1.2, (row.recall_count || 0) * 0.15)
    const effectiveHalfLife = halfLifeDays * reinforcementBoost
    return Math.pow(0.5, ageDays / effectiveHalfLife)
  }

  /**
   * BM25 + 显著度 + 分量衰减 + MMR 去重综合召回
   */
  recallMemories({ target_qq, query = '', kind = '', topK = 6, reinforce = false } = {}) {
    const settings = this.store.getSettings().memory || {}
    const kLimit = topK ?? settings.top_k ?? 6
    const candidates = this.store.listMemories({ target_qq, kind, includeForgotten: false, limit: 240 })
    if (!candidates.length) return []

    const profile = target_qq ? this.store.getPersonProfile(target_qq) : null
    const weight = profile?.weight ?? 85
    const qTokens = tokenize(query)
    const tiebaMentioned = TIEBA_QUERY_RE.test(String(query || ''))

    // 预计算文档词频与 IDF（真 BM25）
    const docs = candidates.map(row => {
      const toks = tokenize(`${row.content} ${row.source_quote || ''}`)
      const tf = new Map()
      for (const t of toks) tf.set(t, (tf.get(t) || 0) + 1)
      return { row, toks, tf, len: Math.max(1, toks.length) }
    })
    const avgLen = docs.reduce((s, d) => s + d.len, 0) / docs.length
    const df = new Map()
    for (const d of docs) {
      for (const t of d.tf.keys()) df.set(t, (df.get(t) || 0) + 1)
    }
    const N = docs.length
    const k1 = 1.2, b = 0.75

    const scored = docs.map(d => {
      let bm25 = 0
      if (qTokens.length) {
        const seenQ = new Set(qTokens)
        for (const qt of seenQ) {
          const f = d.tf.get(qt) || 0
          if (!f) continue
          const n = df.get(qt) || 0
          const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5))
          bm25 += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + b * (d.len / avgLen))))
        }
      }
      const normBm25 = bm25 / (bm25 + 3.5) // 归一化到 [0, 1)
      const decay = this.computeDecay(d.row, weight)
      const salience = Number(d.row.salience ?? 0.65)
      const imprintBonus = d.row.imprint ? 0.25 : 0
      // 未指定分类检索时：聊贴吧给 tieba 记忆加权，平时闲聊轻微降权避免挤占私聊核心记忆
      const kindAdjust = !kind && d.row.kind === 'tieba'
        ? (tiebaMentioned ? 0.16 : -0.14)
        : 0
      const baseScore = (qTokens.length
        ? normBm25 * 0.55 + salience * 0.2 + decay * 0.25 + imprintBonus
        : salience * 0.45 + decay * 0.55 + imprintBonus) + kindAdjust

      const ageDays = Math.max(0, (this.now() - (d.row.created_at || this.now())) / 86400000)
      const vividDays = settings.vivid_full_days ?? 180
      const fuzzyDays = settings.vivid_fuzzy_days ?? 540
      const clarity = d.row.imprint || ageDays <= vividDays
        ? 'vivid'
        : ageDays <= fuzzyDays
          ? 'fuzzy'
          : 'faded'

      return { ...d, score: baseScore, clarity }
    }).filter(x => x.clarity !== 'faded' || x.score > 0.5)

    // MMR 最大边界相关去重（lambda = 0.7）
    scored.sort((a, b) => b.score - a.score)
    const selected = []
    const pool = [...scored]
    const lambda = 0.7
    while (selected.length < kLimit && pool.length) {
      let bestIdx = 0
      let bestMmr = -Infinity
      for (let i = 0; i < Math.min(pool.length, 32); i++) {
        const cand = pool[i]
        let maxSim = 0
        for (const s of selected) {
          const sim = jaccardSimilarity(cand.toks, s.toks)
          if (sim > maxSim) maxSim = sim
        }
        const mmr = lambda * cand.score - (1 - lambda) * maxSim
        if (mmr > bestMmr) {
          bestMmr = mmr
          bestIdx = i
        }
      }
      selected.push(pool.splice(bestIdx, 1)[0])
    }

    if (reinforce && selected.length) {
      this.store.reinforceMemories(selected.map(s => s.row.id))
    }
    return selected.map(s => ({ ...s.row, clarity: s.clarity, score: Number(s.score.toFixed(3)) }))
  }

  /**
   * 表达学习规则按情境召回（参考「我会永远陪着你」）：
   * 仅召回 active 且未在冷却期内的规则；命中 avoid_in 时自动抑制。
   */
  selectLearningRules(query = '', { limit } = {}) {
    const cfg = this.store.getSettings().learning || {}
    if (cfg.enabled === false) return []
    const maxItems = limit ?? cfg.max_inject_per_turn ?? 2
    const now = this.now()

    // 自动释放冷却到期的卡片
    const all = this.store.listLearningCards({ limit: 80 })
    const active = []
    for (const card of all) {
      if (card.status === 'cooldown' && card.cooldown_until > 0 && card.cooldown_until <= now) {
        this.store.updateLearningCardStatus(card.id, 'active')
        active.push({ ...card, status: 'active' })
      } else if (card.status === 'active') {
        active.push(card)
      }
    }
    if (!active.length) return []

    const q = String(query || '').toLowerCase()
    const qTokens = new Set(tokenize(q))
    // 严肃求助/难受场景自动抑制纯玩梗
    const seriousMood = /(?:难受|哭了|崩了|出事|帮我查|报错|求助|严肃|别开玩笑|生病|发烧)/.test(q)

    const ranked = []
    for (const card of active) {
      if (seriousMood && card.kind === 'slang') continue
      if (card.avoid_in) {
        const avoids = card.avoid_in.split(/[、,，;；\s]+/).map(x => x.trim()).filter(x => x.length >= 2)
        if (avoids.some(a => q.includes(a.toLowerCase()))) continue
      }
      const ruleTokens = tokenize(`${card.situation} ${card.cues} ${card.applies_to} ${card.label} ${card.meaning}`)
      let hits = 0
      for (const t of ruleTokens) if (qTokens.has(t)) hits++
      const score = hits * 2 + Math.min(2, (card.observations || 1) * 0.4) - (card.negative_count || 0) * 1.5
      if (hits > 0 || !qTokens.size) {
        ranked.push({ card, score })
      }
    }

    ranked.sort((a, b) => b.score - a.score)
    return ranked.slice(0, maxItems).map(r => r.card)
  }

  /**
   * 阶段性时间线自动总结（参考「我会牢牢记住你」）：
   * 后台无状态 LLM 提炼长期记忆原子、核心记忆、互动纪念日与表达学习规则。
   */
  async consolidateTimeline(target_qq, { force = false } = {}) {
    const cfg = this.store.getSettings().memory || {}
    if (!force && cfg.auto_summary_enabled === false) return { ok: false, reason: '阶段性总结未开启' }
    if (!target_qq) return { ok: false, reason: '缺少目标 QQ' }

    const pending = this.store.unsummarizedTimeline(target_qq, 30)
    if (!pending.length) return { ok: false, reason: '没有待总结的对话事件' }

    const minEvents = cfg.summary_min_events ?? 8
    const intervalMs = (cfg.summary_interval_minutes ?? 30) * 60000
    const oldestAt = pending[0].created_at || this.now()
    if (!force && pending.length < minEvents && (this.now() - oldestAt) < intervalMs) {
      return { ok: false, reason: `待总结事件不足（${pending.length}/${minEvents}）` }
    }

    if (typeof this.llmCall !== 'function') {
      return { ok: false, reason: '后台模型服务尚未就绪' }
    }

    const transcript = pending.map(e => {
      const t = shanghaiNow(e.created_at)
      const who = e.role === 'user' ? '主人' : e.role === 'assistant' ? '大肥鱼' : '自我经历'
      return `[${t.date} ${t.time}] ${who}：${e.content}`
    }).join('\n').slice(0, 5000)

    const existingCores = this.store.listCoreMemory(target_qq)
    const existingCoreText = existingCores.length
      ? existingCores.map(c => `- ${c.label}：${c.content}`).join('\n')
      : '（暂无）'

    const memoriesSchemaLine = this.delegateDynamicMemory
      ? ''
      : `  "memories": [
    { "kind": "fact|experience|preference|milestone|tieba", "content": "简明事实或共同经历(<=80字；凡涉及贴吧/逛吧/回帖/发帖统一标为 tieba)", "source_quote": "对应原话摘录", "salience": 0.5到1.0, "imprint": true或false(仅亲密约定/第一次/重要节点为true) }
  ],
`

    const prompt = `你是「大肥鱼」的${this.delegateDynamicMemory ? '表达学习与纪念日反思中枢（常规动态记忆已交由独立五阶段引擎负责，请勿重复总结日常记忆）' : '长期记忆与表达反思中枢'}。请阅读下面这段真实对话时间线，严格只从原话中提炼值得保留的内容（严禁编造原话中没有的事实），返回纯 JSON 对象：
{
${memoriesSchemaLine}  "core_updates": [
    { "category": "owner_identity|owner_preference|relationship_boundary|life_fact", "label": "2~8字稳定标签", "content": "对未来每次对话都持续重要的主人核心事实或长期底线(<=60字)", "confidence": 0.85到1.0 }
  ],
  "important_dates": [
    { "title": "互动纪念日或生日名称", "month": 1到12, "day": 1到31, "kind": "interaction|birthday|anniversary", "source_quote": "原话依据" }
  ],
  "expressions": [
    { "kind": "slang|phrase|style", "situation": "适用情境", "label": "学到的说法或梗", "meaning": "含义", "avoid_in": "避用情境如严肃求助", "source_quote": "原话依据" }
  ]
}

【core_updates 极其严格的准入规则（90% 普通闲聊必须返回 []）】
1. 仅当对话里明确出现「主人的稳定身份/称呼/长期作息/强烈好恶/过敏忌口/重要家人宠物/明确提出的长期相处底线」时才允许写入，每轮最多 1 条。
2. 严禁写入 core_updates（应放普通 memories 或忽略）：
   - 任何单次聊天片段、往事、吐槽、调侃、互动段子；
   - 任何贴吧内容、发帖/回帖/白名单/额度/签到；
   - 任何插件/工具/接口/头像可见性/表情包用法/系统调试细节；
   - 大肥鱼自己本来就有的角色设定（如鲸鱼不是猫、自称本鱼、蓝发蓝瞳）；
   - 与下方已有核心记忆重复或换个标签说同一件事的内容。

当前已有核心记忆（请勿重复写入）：
${existingCoreText}

如果某一项没有值得提取的内容，返回空数组 []。

对话时间线：
${transcript}`

    let parsed = null
    try {
      const raw = await this.llmCall(prompt)
      const match = String(raw || '').match(/\{[\s\S]*\}/)
      if (match) parsed = JSON.parse(match[0])
    } catch (err) {
      return { ok: false, reason: `后台总结解析失败：${err?.message || err}` }
    }

    if (!parsed || typeof parsed !== 'object') {
      return { ok: false, reason: '模型未返回有效总结 JSON' }
    }

    let memCount = 0, coreCount = 0, coreSkipped = 0, dateCount = 0, exprCount = 0
    if (!this.delegateDynamicMemory) {
      for (const m of (parsed.memories || []).slice(0, 6)) {
        if (!m?.content) continue
        this.store.addMemory({
          target_qq,
          kind: m.kind || 'fact',
          content: m.content,
          source_quote: m.source_quote || '',
          salience: Number(m.salience ?? 0.7),
          imprint: m.imprint === true,
        })
        memCount++
      }
    }
    for (const c of (parsed.core_updates || []).slice(0, 2)) {
      if (coreCount >= 1) break
      if (!c?.label || !c?.content) continue
      const gate = isEligibleAutoCoreMemory(c, existingCores)
      if (!gate.ok) {
        coreSkipped++
        continue
      }
      const saved = this.store.upsertCoreMemory({ target_qq, label: c.label, content: c.content })
      if (saved) {
        const idx = existingCores.findIndex(x => x.label === saved.label)
        if (idx >= 0) existingCores[idx] = saved
        else existingCores.push(saved)
        if (this.onCoreMemoryUpsert) {
          try { await this.onCoreMemoryUpsert({ target_qq, item: saved }) } catch {}
        }
        coreCount++
      }
    }
    for (const d of (parsed.important_dates || []).slice(0, 2)) {
      if (!d?.title || !d?.month || !d?.day) continue
      this.store.addImportantDate({
        title: d.title,
        month: d.month,
        day: d.day,
        kind: d.kind || 'interaction',
        source_quote: d.source_quote || '',
      })
      dateCount++
    }
    if (!this.delegateLearning && this.store.getSettings().learning?.enabled !== false) {
      for (const e of (parsed.expressions || []).slice(0, 2)) {
        if (!e?.label) continue
        this.store.addLearningCard({
          kind: e.kind || 'phrase',
          situation: e.situation || '',
          label: e.label,
          meaning: e.meaning || '',
          avoid_in: e.avoid_in || '严肃求助、对方难受',
          source_type: 'chat',
          source_quote: e.source_quote || '',
        })
        exprCount++
      }
    }

    this.store.markTimelineSummarized(pending.map(p => p.id))
    const memSummaryPart = this.delegateDynamicMemory ? '动态记忆由五阶段引擎接管' : `记忆 +${memCount}`
    const summary = `阶段总结完成（消化 ${pending.length} 条对话）：${memSummaryPart}，核心记忆 +${coreCount}${coreSkipped ? `（拦截非核心 ${coreSkipped} 条）` : ''}，纪念日 +${dateCount}，表达规则 +${exprCount}`
    this.store.recordIdleActivity({ kind: 'memory_summary', summary, detail: { memCount, coreCount, coreSkipped, dateCount, exprCount, delegateDynamicMemory: this.delegateDynamicMemory } })
    return { ok: true, events: pending.length, memCount, coreCount, coreSkipped, dateCount, exprCount, summary }
  }

  /**
   * 组装「我会牢牢记住你」风格的分槽记忆包 + 本轮命中的表达规则
   */
  buildMemoryPack(target_qq, queryText = '') {
    const cfg = this.store.getSettings().memory || {}
    if (cfg.enabled === false) return ''
    const q = queryText || this.lastQueryByTarget.get(String(target_qq || '')) || ''
    const lines = []

    if (target_qq) {
      const profile = this.store.getPersonProfile(target_qq)
      if (profile) {
        lines.push(`【她记得的人】称呼：${profile.preferred_call || profile.nickname || target_qq}｜关系：${profile.relationship}｜分量：${profile.weight}/100${profile.notes ? `｜备注：${profile.notes}` : ''}`)
      }
    }

    // 1. 核心记忆（每轮常驻，不依赖 RAG 命中）
    const cores = this.store.listCoreMemory(target_qq)
    if (cores.length) {
      lines.push(`【核心记忆】${cores.slice(0, 6).map(c => `${c.label}：${c.content}`).join('；')}`)
    }

    // 2. 分层长期记忆（清晰 vs 模糊印象，个人记忆与贴吧记忆分槽不互相挤占）
    const tiebaMentioned = TIEBA_QUERY_RE.test(String(q || ''))
    const recalled = this.recallMemories({ target_qq, query: q, topK: cfg.top_k ?? 5, reinforce: false })
    const personal = recalled.filter(m => m.kind !== 'tieba')
    const vivid = personal.filter(m => m.clarity === 'vivid')
    const fuzzy = personal.filter(m => m.clarity === 'fuzzy')
    if (vivid.length) {
      lines.push(`【记得最牢的事】${vivid.slice(0, 4).map(m => `${m.imprint ? '★' : ''}${m.content}`).join('｜')}`)
    }
    if (fuzzy.length) {
      lines.push(`【隐约的旧印象】${fuzzy.slice(0, 2).map(m => m.content).join('｜')}`)
    }

    // 3. 贴吧见闻与回帖/发新帖记忆专槽：
    //    - 始终知晓自己近期亲手发过的新帖（tieba.post confirmed），避免「忘掉自己发过新帖」
    //    - 聊到贴吧/发帖/回帖时额外召回最多 4 条相关 tieba 记忆；平时只轻带 1 条防稀释
    const confirmedPosts = (this.store.listTiebaOutbox?.(25) || [])
      .filter(r => r.status === 'confirmed' && r.kind === 'tieba.post')
      .slice(0, tiebaMentioned ? 3 : 1)
    const recentPosts = tiebaMentioned
      ? confirmedPosts
      : confirmedPosts.filter(r => (this.now() - Number(r.created_at || 0)) <= 48 * 3600000)
    if (recentPosts.length) {
      lines.push(`【我发过的贴吧新帖】${recentPosts.map(p => `在「${p.bar}吧」发了新帖《${p.title}》(${String(p.body || '').slice(0, 48)})`).join('｜')}`)
    }

    const tiebaRecalled = tiebaMentioned
      ? this.recallMemories({ target_qq, query: q, kind: 'tieba', topK: 4, reinforce: false })
      : this.store.listMemories({ target_qq, kind: 'tieba', includeForgotten: false, limit: 1 })
    if (tiebaRecalled.length) {
      lines.push(`【贴吧见闻与回帖记忆】${tiebaRecalled.map(m => m.content.slice(0, 120)).join('｜')}`)
    }

    // 4. 本轮命中的表达学习规则（新版自学习引擎接管后停用旧版 learning_cards 注入）
    const rules = this.delegateLearning ? [] : this.selectLearningRules(q)
    if (rules.length) {
      lines.push(`【可选表达参考（仅自然贴合时使用，不硬玩梗）】${rules.map(r => `「${r.label}」(${r.situation || r.meaning}${r.avoid_in ? `；避用：${r.avoid_in}` : ''})`).join('；')}`)
    }

    return lines.join('\n').slice(0, cfg.max_pack_chars ?? 1800)
  }
}
