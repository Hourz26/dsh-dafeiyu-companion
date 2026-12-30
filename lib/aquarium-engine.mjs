/**
 * 赛博养鱼闭环引擎 & 零浏览器 SVG 卡片渲染器
 * ============================================================================
 * 灵感来源：tokengotchi / dsh-fishbowl-town / git-koi-aquarium / pc-aquarium / maibot-impression-card
 * 特点：
 *   1. 纯 Node.js + SQLite KV + 纯 SVG 矢量卡片（0 浏览器内存开销，亚毫秒渲染）；
 *   2. 吃白饭/账房鱼：将 Token 账本消耗与 KV-Cache 命中率映射为鱼粮、锦鲤光环与成长值；
 *   3. 生态水质与情绪联动：长期冷落→水质微浑/柔性抗议/记仇背对（sulking），投喂/摸摸立刻翻身贴贴；
 *   4. 群热词变异 + 开放鱼塘（漂流鱼瓶 + 周末深海海怪共斗 Boss）；
 *   5. 零浏览器生成《本群鱼缸日报》SVG 与《群友印象雷达卡》SVG。
 */

import crypto from 'node:crypto'

const AQUARIUM_KV = 'cyber_aquarium_v1'

const FISH_SPECIES = Object.freeze([
  { id: 'blue_whale', name: '深海小蓝鲸', minXp: 0, color: '#38bdf8', accent: '#bae6fd' },
  { id: 'neon_koi', name: '赛博锦鲤', minXp: 120, color: '#fb923c', accent: '#fed7aa' },
  { id: 'star_jelly', name: '星辉水母鱼', minXp: 350, color: '#a78bfa', accent: '#ddd6fe' },
  { id: 'golden_whale', name: '黄金大肥鱼', minXp: 800, color: '#facc15', accent: '#fef08a' },
])

function escapeXml(raw = '') {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function clamp(v, lo = 0, hi = 100) {
  return Math.max(lo, Math.min(hi, Math.round(Number(v) || 0)))
}

export function createAquariumEngine({ store = null, now = () => Date.now() } = {}) {
  const state = {
    xp: 40,
    waterClarity: 86,     // 水质清澈度 0~100
    oxygen: 88,           // 溶氧量 0~100
    hunger: 25,           // 饥饿度 0~100（越低越饱）
    sulking: false,       // 记仇背对状态
    sulkingReason: '',
    totalTokensFed: 0,
    cacheBonusCount: 0,
    mutations: [],        // 群热词变异特质（最多 6 条）
    driftBottles: [],     // 鱼塘漂流瓶
    boss: {               // 周末海怪共斗
      active: false,
      name: '深海摸鱼巨章鱼',
      hp: 100,
      maxHp: 100,
      contributors: {},
    },
    lastInteractionAt: now(),
    updatedAt: now(),
  }

  function load() {
    if (!store?.getKv) return
    try {
      const saved = store.getKv(AQUARIUM_KV, null)
      if (saved && typeof saved === 'object') {
        Object.assign(state, saved)
        if (!Array.isArray(state.mutations)) state.mutations = []
        if (!Array.isArray(state.driftBottles)) state.driftBottles = []
        if (!state.boss || typeof state.boss !== 'object') {
          state.boss = { active: false, name: '深海摸鱼巨章鱼', hp: 100, maxHp: 100, contributors: {} }
        }
      }
    } catch {}
  }

  function save() {
    if (!store?.setKv) return
    try {
      state.updatedAt = now()
      store.setKv(AQUARIUM_KV, state)
    } catch {}
  }

  load()

  function currentSpecies() {
    let picked = FISH_SPECIES[0]
    for (const sp of FISH_SPECIES) {
      if (state.xp >= sp.minXp) picked = sp
    }
    return picked
  }

  function tickEcology(at = now()) {
    const idleHours = Math.max(0, (at - Number(state.lastInteractionAt || at)) / 3600000)
    if (idleHours >= 6) {
      const decay = Math.min(35, Math.floor((idleHours - 4) * 2.2))
      state.waterClarity = clamp(state.waterClarity - decay, 25, 100)
      state.oxygen = clamp(state.oxygen - Math.round(decay * 0.8), 30, 100)
      state.hunger = clamp(state.hunger + Math.round(decay * 1.1), 0, 100)
      if (idleHours >= 24 && !state.sulking) {
        state.sulking = true
        state.sulkingReason = '好久没人来敲鱼缸看本鱼了，先背过身去吐泡泡'
      }
    }
    save()
    return snapshot(at)
  }

  /** 账房鱼吃白饭投喂：将 Token 消耗与缓存命中转化为鱼粮和经验 */
  function feedFromTokenUsage({ totalTokens = 0, cacheHitRate = 0, actor = '主人' } = {}) {
    const tok = Math.max(0, Number(totalTokens) || 0)
    const gainedXp = Math.max(1, Math.min(25, Math.round(tok / 800)))
    const cacheBonus = Number(cacheHitRate || 0) >= 60 ? 3 : 0
    state.xp += gainedXp + cacheBonus
    state.totalTokensFed += tok
    if (cacheBonus > 0) state.cacheBonusCount += 1
    state.hunger = clamp(state.hunger - 18, 0, 100)
    state.waterClarity = clamp(state.waterClarity + 6, 0, 100)
    state.oxygen = clamp(state.oxygen + 5, 0, 100)
    state.lastInteractionAt = now()
    if (state.sulking) {
      state.sulking = false
      state.sulkingReason = ''
    }
    save()
    return {
      ok: true,
      actor,
      gainedXp: gainedXp + cacheBonus,
      cacheBonus,
      species: currentSpecies(),
      state: snapshot(),
    }
  }

  /** 记仇背对 / 贴贴安抚 */
  function setSulking(sulking, reason = '') {
    state.sulking = Boolean(sulking)
    state.sulkingReason = sulking ? String(reason || '哼，背过身去自己吐泡泡').slice(0, 80) : ''
    state.lastInteractionAt = now()
    save()
    return snapshot()
  }

  /** 群聊热词变异：给大肥鱼长出有趣的赛博限定皮肤/词条 */
  function mutateFromHotword(word = '', sourceGroup = '') {
    const w = String(word || '').trim().slice(0, 16)
    if (w.length < 2) return null
    const existing = state.mutations.find((m) => m.word === w)
    if (existing) {
      existing.hits += 1
      existing.updatedAt = now()
    } else {
      state.mutations.unshift({
        id: `mut_${crypto.randomBytes(4).toString('hex')}`,
        word: w,
        trait: `背鳍泛起「${w}」霓虹纹路`,
        sourceGroup: String(sourceGroup || ''),
        hits: 1,
        updatedAt: now(),
      })
      if (state.mutations.length > 6) state.mutations.length = 6
    }
    state.xp += 4
    state.oxygen = clamp(state.oxygen + 4, 0, 100)
    state.lastInteractionAt = now()
    save()
    return state.mutations[0]
  }

  /** 漂流鱼瓶 */
  function tossDriftBottle({ author = '匿名鱼友', message = '' } = {}) {
    const msg = String(message || '').trim().slice(0, 120)
    if (!msg) return { ok: false, error: '漂流瓶内容不能为空' }
    const item = {
      id: `btl_${crypto.randomBytes(4).toString('hex')}`,
      author: String(author || '匿名鱼友').slice(0, 20),
      message: msg,
      at: now(),
    }
    state.driftBottles.unshift(item)
    if (state.driftBottles.length > 30) state.driftBottles.length = 30
    state.xp += 3
    save()
    return { ok: true, bottle: item }
  }

  function pickDriftBottle() {
    if (!state.driftBottles.length) return null
    const idx = Math.floor(Math.random() * state.driftBottles.length)
    return state.driftBottles[idx]
  }

  /** 周末深海海怪共斗 Boss */
  function spawnBoss({ name = '深海摸鱼巨章鱼', maxHp = 100 } = {}) {
    state.boss = {
      active: true,
      name: String(name || '深海摸鱼巨章鱼').slice(0, 24),
      hp: Math.max(20, Number(maxHp) || 100),
      maxHp: Math.max(20, Number(maxHp) || 100),
      contributors: {},
    }
    save()
    return state.boss
  }

  function attackBoss({ actor = '鱼友', damage = 12 } = {}) {
    if (!state.boss?.active) return { ok: false, reason: '当前海域风平浪静，没有海怪出没' }
    const dmg = Math.max(1, Math.min(50, Math.round(Number(damage) || 12)))
    state.boss.hp = Math.max(0, state.boss.hp - dmg)
    state.boss.contributors[actor] = (state.boss.contributors[actor] || 0) + dmg
    const defeated = state.boss.hp === 0
    if (defeated) {
      state.boss.active = false
      state.xp += 45
      state.waterClarity = 100
      state.oxygen = 100
    }
    save()
    return { ok: true, actor, damage: dmg, remainingHp: state.boss.hp, defeated, boss: state.boss }
  }

  function snapshot(at = now()) {
    const sp = currentSpecies()
    const moodText = state.sulking
      ? `记仇背对中（${state.sulkingReason || '求投喂'}）`
      : (state.waterClarity < 55 ? '水质有点浑，冒泡抗议中' : '悠哉吐泡泡')
    return {
      species: sp,
      xp: state.xp,
      waterClarity: state.waterClarity,
      oxygen: state.oxygen,
      hunger: state.hunger,
      sulking: state.sulking,
      sulkingReason: state.sulkingReason,
      moodText,
      totalTokensFed: state.totalTokensFed,
      cacheBonusCount: state.cacheBonusCount,
      mutations: state.mutations.slice(0, 6),
      driftBottleCount: state.driftBottles.length,
      boss: { ...state.boss },
      at,
    }
  }

  /** 零浏览器纯 SVG 渲染：《本群鱼缸日报》矢量卡片 */
  function renderDailyAquariumSvg({ groupName = '大肥鱼的赛博鱼缸', dateLabel = '', topHotwords = [], highlights = [] } = {}) {
    const snap = snapshot()
    const sp = snap.species
    const words = (topHotwords.length ? topHotwords : snap.mutations.map((m) => m.word)).slice(0, 5)
    const noteLines = (highlights || []).slice(0, 3)
    const fishDirection = snap.sulking ? 'scale(-1,1) translate(-1140,0)' : ''

    return `<svg xmlns="http://www.w3.org/2000/svg" width="680" height="380" viewBox="0 0 680 380">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#0f172a"/>
      <stop offset="100%" stop-color="#082f49"/>
    </linearGradient>
    <linearGradient id="bar" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="${sp.color}"/>
      <stop offset="100%" stop-color="${sp.accent}"/>
    </linearGradient>
  </defs>
  <rect width="680" height="380" rx="20" fill="url(#bg)"/>
  <circle cx="570" cy="110" r="70" fill="${sp.color}" opacity="0.14"/>
  <g transform="${fishDirection}">
    <ellipse cx="560" cy="118" rx="46" ry="26" fill="${sp.color}"/>
    <polygon points="602,118 632,96 632,140" fill="${sp.accent}"/>
    <circle cx="534" cy="112" r="4.5" fill="#0f172a"/>
    <circle cx="533" cy="110.5" r="1.5" fill="#ffffff"/>
  </g>
  <text x="28" y="44" fill="#f8fafc" font-size="22" font-weight="700" font-family="sans-serif">${escapeXml(groupName)}</text>
  <text x="28" y="68" fill="#94a3b8" font-size="13" font-family="sans-serif">${escapeXml(dateLabel || '赛博鱼缸实时状态')} · ${escapeXml(sp.name)} · XP ${snap.xp}</text>
  <text x="28" y="106" fill="#e2e8f0" font-size="14" font-family="sans-serif">状态：${escapeXml(snap.moodText)}</text>
  <text x="28" y="138" fill="#cbd5e1" font-size="13" font-family="sans-serif">水质 ${snap.waterClarity}%</text>
  <rect x="108" y="126" width="260" height="12" rx="6" fill="#1e293b"/>
  <rect x="108" y="126" width="${Math.round(2.6 * snap.waterClarity)}" height="12" rx="6" fill="url(#bar)"/>
  <text x="28" y="166" fill="#cbd5e1" font-size="13" font-family="sans-serif">溶氧 ${snap.oxygen}%</text>
  <rect x="108" y="154" width="260" height="12" rx="6" fill="#1e293b"/>
  <rect x="108" y="154" width="${Math.round(2.6 * snap.oxygen)}" height="12" rx="6" fill="#22d3ee"/>
  <text x="28" y="206" fill="#f8fafc" font-size="14" font-weight="600" font-family="sans-serif">群热词变异：${escapeXml(words.length ? words.join(' · ') : '风平浪静')}</text>
  <text x="28" y="236" fill="#94a3b8" font-size="13" font-family="sans-serif">账房鱼累计干饭：${snap.totalTokensFed.toLocaleString('en-US')} tokens（高缓存奖励 ${snap.cacheBonusCount} 次）</text>
  ${noteLines.map((line, i) => `<text x="28" y="${276 + i * 26}" fill="#e2e8f0" font-size="13" font-family="sans-serif">• ${escapeXml(String(line).slice(0, 42))}</text>`).join('\n  ')}
</svg>`
  }

  /** 零浏览器纯 SVG 渲染：《群友印象五维雷达卡》 */
  function renderImpressionRadarSvg({
    name = '群友',
    weightLabel = '熟人',
    tagline = '群里常冒泡的有趣灵魂',
    axes = { 活跃度: 80, 整活值: 75, 亲密度: 70, 靠谱度: 85, 夜猫度: 65 },
  } = {}) {
    const entries = Object.entries(axes).slice(0, 5)
    const cx = 160
    const cy = 175
    const r = 82
    const pts = entries.map(([, val], idx) => {
      const angle = -Math.PI / 2 + (idx * 2 * Math.PI) / entries.length
      const ratio = clamp(val, 10, 100) / 100
      return `${(cx + Math.cos(angle) * r * ratio).toFixed(1)},${(cy + Math.sin(angle) * r * ratio).toFixed(1)}`
    }).join(' ')

    const labels = entries.map(([k, val], idx) => {
      const angle = -Math.PI / 2 + (idx * 2 * Math.PI) / entries.length
      const lx = cx + Math.cos(angle) * (r + 24)
      const ly = cy + Math.sin(angle) * (r + 20)
      return `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="middle" fill="#cbd5e1" font-size="12" font-family="sans-serif">${escapeXml(k)} ${clamp(val)}</text>`
    }).join('\n  ')

    return `<svg xmlns="http://www.w3.org/2000/svg" width="520" height="310" viewBox="0 0 520 310">
  <rect width="520" height="310" rx="18" fill="#111827"/>
  <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#334155" stroke-width="1"/>
  <circle cx="${cx}" cy="${cy}" r="${Math.round(r * 0.5)}" fill="none" stroke="#1e293b" stroke-width="1"/>
  <polygon points="${pts}" fill="#38bdf8" fill-opacity="0.35" stroke="#38bdf8" stroke-width="2"/>
  ${labels}
  <text x="305" y="76" fill="#f8fafc" font-size="22" font-weight="700" font-family="sans-serif">${escapeXml(name)}</text>
  <text x="305" y="106" fill="#38bdf8" font-size="14" font-family="sans-serif">心里分量：${escapeXml(weightLabel)}</text>
  <text x="305" y="148" fill="#e2e8f0" font-size="13" font-family="sans-serif">${escapeXml(String(tagline).slice(0, 20))}</text>
  <text x="305" y="172" fill="#94a3b8" font-size="13" font-family="sans-serif">${escapeXml(String(tagline).slice(20, 40))}</text>
</svg>`
  }

  return {
    tickEcology,
    feedFromTokenUsage,
    setSulking,
    mutateFromHotword,
    tossDriftBottle,
    pickDriftBottle,
    spawnBoss,
    attackBoss,
    snapshot,
    renderDailyAquariumSvg,
    renderImpressionRadarSvg,
  }
}
