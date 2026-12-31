/**
 * 跨平台身份对齐 PeopleAligner（借鉴 SurfCore kernel/support/people.js）
 * ============================================================================
 * 四条铁律：
 *   1. 只存「平台账号 ↔ 平台账号 + 公开昵称」，绝不存任何聊天内容
 *   2. 候选默认必须主人审批（requireApproval = true），绝不把猜测当成事实
 *   3. 跨平台展示时只返回对方公开昵称，绝不暴露私有账号 ID
 *   4. 与记忆同步解耦：即使不同步私聊记忆，也能认出“贴吧里这位是群友小明”
 */

const KV_KEY = 'people_align_v1'
const FORBIDDEN_PLATFORMS = new Set(['__proto__', 'constructor', 'prototype'])
const clean = (s, max = 40) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max)
const cleanPlatform = (s) => {
  const p = clean(s, 20).toLowerCase()
  if (!p || FORBIDDEN_PLATFORMS.has(p) || !/^[a-z0-9_-]{1,20}$/.test(p)) return ''
  return p
}

export function createPeopleAligner({
  store = null,
  requireApproval = true,
  maxCandidates = 200,
  maxLinks = 500,
  now = () => Date.now(),
} = {}) {
  /** { id, identities: { [platform]: { id, name } }, createdAt } */
  const links = []
  /** { id, a, b, reason, score, at, _k } */
  const candidates = []
  let seq = 0

  function persist() {
    if (!store || typeof store.setKv !== 'function') return
    try {
      store.setKv(KV_KEY, {
        seq,
        links: links.map(l => ({ id: l.id, identities: JSON.parse(JSON.stringify(l.identities)), createdAt: l.createdAt })),
        candidates: candidates.map(c => ({ ...c })),
      })
    } catch {}
  }

  const keyOf = (platform, actorId) => `${String(platform ?? '')}:${String(actorId ?? '')}`

  function personOf(platform, actorId) {
    const k = keyOf(platform, actorId)
    for (const link of links) {
      for (const [p, ident] of Object.entries(link.identities)) {
        if (keyOf(p, ident.id) === k) return link
      }
    }
    return null
  }

  function restoreFrom(saved) {
    if (!saved || typeof saved !== 'object') return
    links.length = 0
    candidates.length = 0
    seq = Number(saved.seq) || 0
    for (const l of saved.links || []) links.push(l)
    for (const c of saved.candidates || []) candidates.push(c)
  }

  if (store && typeof store.getKv === 'function') {
    try { restoreFrom(store.getKv(KV_KEY, null)) } catch {}
  }

  return {
    resolve(platform, actorId) {
      const link = personOf(platform, actorId)
      if (!link) return null
      const others = {}
      for (const [p, ident] of Object.entries(link.identities)) {
        if (keyOf(p, ident.id) !== keyOf(platform, actorId)) {
          others[p] = { name: ident.name }
        }
      }
      return { personId: link.id, others }
    },

    propose({ a, b, reason = '', score = 0 } = {}) {
      const norm = x => {
        if (!x || !x.platform || !x.id) return null
        const platform = cleanPlatform(x.platform)
        const id = clean(x.id, 48)
        if (!platform || !id) return null
        return { platform, id, name: clean(x.name, 40) }
      }
      const A = norm(a)
      const B = norm(b)
      if (!A || !B || A.platform === B.platform) return null
      const pA = personOf(A.platform, A.id)
      const pB = personOf(B.platform, B.id)
      // 已绑定为同一人，或两端已分属不同人、或已有同平台冲突账号时拒绝；允许已绑定 2 平台的人继续提议绑定第 3 平台
      if (pA && pB) return null
      const existOwner = pA || pB
      if (existOwner) {
        const added = pA ? B : A
        if (existOwner.identities[added.platform]) return null
      }

      const dupKey = [keyOf(A.platform, A.id), keyOf(B.platform, B.id)].sort().join('|')
      const exist = candidates.find(c => c._k === dupKey)
      if (exist) {
        exist.score = Math.max(exist.score, Number(score) || 0)
        exist.at = Number(now())
        persist()
        const { _k, ...pub } = exist
        return pub
      }

      seq += 1
      const item = {
        id: `c${seq}`,
        a: A,
        b: B,
        reason: clean(reason, 120),
        score: Number(score) || 0,
        at: Number(now()),
        _k: dupKey,
      }
      candidates.push(item)
      while (candidates.length > maxCandidates) candidates.shift()
      persist()
      const pub = { id: item.id, a: item.a, b: item.b, reason: item.reason, score: item.score, at: item.at }
      if (!requireApproval) {
        this.approve(item.id)
      }
      return pub
    },

    approve(candidateId) {
      const idx = candidates.findIndex(c => c.id === String(candidateId))
      if (idx < 0) return null
      const [c] = candidates.splice(idx, 1)
      const pA = personOf(c.a.platform, c.a.id)
      const pB = personOf(c.b.platform, c.b.id)
      if (pA && pB && pA !== pB) {
        persist()
        return null
      }
      const existing = pA ?? pB
      if (existing) {
        const adding = pA ? c.b : c.a
        if (existing.identities[adding.platform] && existing.identities[adding.platform].id !== adding.id) {
          persist()
          return null
        }
        existing.identities[adding.platform] = { id: adding.id, name: adding.name }
        persist()
        return existing
      }
      seq += 1
      const identities = Object.create(null)
      identities[c.a.platform] = { id: c.a.id, name: c.a.name }
      identities[c.b.platform] = { id: c.b.id, name: c.b.name }
      const link = {
        id: `p${seq}`,
        identities: { ...identities },
        createdAt: Number(now()),
      }
      links.push(link)
      while (links.length > maxLinks) links.shift()
      persist()
      return link
    },

    reject(candidateId) {
      const idx = candidates.findIndex(c => c.id === String(candidateId))
      if (idx < 0) return false
      candidates.splice(idx, 1)
      persist()
      return true
    },

    /** 跨平台安全昵称展示（绝不暴露对方私有账号 ID） */
    displayName(platform, actorId) {
      const link = personOf(platform, actorId)
      if (!link) return ''
      const names = Object.entries(link.identities)
        .filter(([p]) => p !== String(platform ?? ''))
        .map(([, ident]) => ident.name)
        .filter(Boolean)
      return names[0] ?? ''
    },

    pending() {
      return candidates.map(({ _k, ...rest }) => rest)
    },

    list() {
      return links.map(l => ({ id: l.id, identities: JSON.parse(JSON.stringify(l.identities)), createdAt: l.createdAt }))
    },

    stats() {
      return { links: links.length, candidates: candidates.length, requireApproval }
    },

    snapshot() {
      return { seq, links: this.list(), candidates: candidates.map(c => ({ ...c })) }
    },

    restore(saved) {
      if (!saved || typeof saved !== 'object') return
      links.length = 0
      candidates.length = 0
      seq = Number(saved.seq) || 0
      for (const l of saved.links || []) links.push(l)
      for (const c of saved.candidates || []) candidates.push(c)
      persist()
    },
  }
}
