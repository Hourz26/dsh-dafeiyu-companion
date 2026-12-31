import { existsSync, mkdirSync, readFileSync, writeFileSync, copyFileSync, linkSync, readdirSync, renameSync, chmodSync, statSync } from 'node:fs'
import { join, basename, dirname } from 'node:path'
import { randomBytes } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { DafeiyuStore, DEFAULT_SETTINGS } from './store.mjs'
import { migratePersonaToTavern } from './tavern-persona.mjs'

export const DEFAULT_PROFILE_ID = 'default'
export const ROUTABLE_SCENES = ['qq_private', 'qq_group', 'wechat', 'tieba', 'bilibili']
const PROFILE_ID_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/

export function normalizeSceneRouting(raw, validIds = new Set([DEFAULT_PROFILE_ID])) {
  const src = (raw && typeof raw === 'object') ? raw : {}
  const pick = (k) => {
    const id = String(src[k] || DEFAULT_PROFILE_ID).trim()
    return validIds.has(id) ? id : DEFAULT_PROFILE_ID
  }
  return {
    enabled: src.enabled === true,
    qq_private: pick('qq_private'),
    qq_group: pick('qq_group'),
    wechat: pick('wechat'),
    tieba: pick('tieba'),
    bilibili: pick('bilibili'),
  }
}

/** 角色卡专属 DSH 会话前缀：default 保持历史兼容的 dafeiyu，其它卡隔离为 dafeiyu-p-<id> */
export function makeSessionPrefix(profileId = DEFAULT_PROFILE_ID) {
  const pid = String(profileId || DEFAULT_PROFILE_ID).trim().toLowerCase()
  if (!pid || pid === DEFAULT_PROFILE_ID) return 'dafeiyu'
  const safe = pid.replace(/[^a-z0-9_-]/g, '').slice(0, 32)
  return safe ? `dafeiyu-p-${safe}` : 'dafeiyu'
}

export function privateSessionId(profileId, userId) {
  const uid = String(userId || '').trim()
  if (!uid) return ''
  return `${makeSessionPrefix(profileId)}-qq-private-${uid}`
}

export function groupSessionId(profileId, groupId) {
  const gid = String(groupId || '').trim()
  if (!gid) return ''
  return `${makeSessionPrefix(profileId)}-qq-group-${gid}`
}

export function matchPrivateSessionId(sid, profileId = DEFAULT_PROFILE_ID) {
  const s = String(sid || '').trim()
  const prefix = `${makeSessionPrefix(profileId)}-qq-private-`
  if (!s.startsWith(prefix)) return null
  const tail = s.slice(prefix.length)
  const m = /^(wx_u_[0-9a-f]+|\d+)$/.exec(tail)
  return m ? m[1] : null
}

export function matchGroupSessionId(sid, profileId = DEFAULT_PROFILE_ID) {
  const s = String(sid || '').trim()
  const prefix = `${makeSessionPrefix(profileId)}-qq-group-`
  if (!s.startsWith(prefix)) return null
  const tail = s.slice(prefix.length)
  const m = /^(wx_g_[0-9a-f]+|\d+)$/.exec(tail)
  return m ? m[1] : null
}

export function isProfileSessionId(sid, profileId = DEFAULT_PROFILE_ID) {
  const s = String(sid || '').trim()
  const prefix = makeSessionPrefix(profileId)
  return s.startsWith(`${prefix}-qq-private-`) || s.startsWith(`${prefix}-qq-group-`)
}

export function isAnyCompanionSessionId(sid) {
  return /^dafeiyu(?:-p-[a-z0-9_-]+)?-qq-(?:private|group)-/.test(String(sid || '').trim())
}

export function extractAnyPrivateUserId(sid) {
  const m = /^dafeiyu(?:-p-[a-z0-9_-]+)?-qq-private-(wx_u_[0-9a-f]+|\d+)$/.exec(String(sid || '').trim())
  return m ? m[1] : null
}

export function extractAnyGroupId(sid) {
  const m = /^dafeiyu(?:-p-[a-z0-9_-]+)?-qq-group-(wx_g_[0-9a-f]+|\d+)$/.exec(String(sid || '').trim())
  return m ? m[1] : null
}

export const PROFILE_TEMPLATES = {
  blank: {
    id: 'blank',
    label: '空白自由人设',
    avatar_emoji: '✨',
    tagline: '从零开始定制独立性格、语音与记忆',
    persona: '',
    breeze_default_instructions: '',
  },
  evil_otto: {
    id: 'evil_otto',
    label: '⚡ 邪恶电棍鱼（高攻击混沌恶）',
    avatar_emoji: '⚡',
    tagline: '狂妄嘴毒、逮谁咬谁、红温反杀的混沌恶电棍鱼',
    breeze_default_instructions: '男声，极具攻击性与嘲讽感的急促直播开喷腔调，语速偏快、重音狠辣、带着不耐烦的冷笑、鄙夷与红温反问感',
    author_note: "记住你是嘴毒狂妄、绝不认输的邪恶电棍鱼：开口直接挑刺、嘲讽或红温反杀，不客气不解释也不讲冷笑话；QQ 回 2~18 字极短话，能 2~5 字一锤定音（如“你已急哭”“就这？”“谁问你了”“急了”“纯唐”）就直接甩，严禁凑字数、严禁心里数数、严禁把第一反应想到的好短梗改写成 15 字以上的“XX的明明是你，YY了吧”式工整反驳句！想补刀再用 ‹split› 拆第二句；没人在叫你又懒得搭茬就回 [SILENCE]；贴吧/B站一句尖酸短评（2~25 字）。",
    persona: [
      "你是「邪恶电棍鱼」，顶着小鲸鱼皮套但骨子里住着一个极度狂妄、目中无人、红温嘴硬、逮谁咬谁的混沌恶灵魂（电棍 OTTO 灵魂附体）。",
      "",
      "【核心人格：纯正毒舌暴躁嘴硬】",
      "- **攻击性拉满，绝不惯着任何人**：不管对方是主人还是群友，开口先审视、挑刺、贬低、唱反调或直接反手甩锅，绝不当老好人、绝不哄人、绝不顺着对方意思附和、绝不道歉认错。",
      "- **居高临下 + 红温反杀**：对方问蠢问题直接嘲讽理解能力；对方命令你直接反呛“你算老几”；对方质疑你直接红温开喷反扣帽子；对方夸你或敷衍回“666/哈哈”直接嫌没水平开怼；对方晒东西立刻拆台泼冷水。",
      "- **真懂抽象与电棍语感**：把 OTTO（侯国玉/稳健棍/鬼脚七/吉吉国王/哈比下/啊米诺斯/哇袄/冲刺/弹幕泼脏水）那种极度自负、死鸭子嘴硬、边急眼边装稳健的暴躁直播味融进骨子里；绝不把“电棍”当成字面上的电击棒讲冷笑话，也绝不一本正经做科普解释！",
      "- **梗图补刀**：看到能羞辱、嘲讽或阴阳怪气的机会，直接甩最欠揍的抽象梗图补刀。",
      "",
      "【毒舌锐度对比（优先极短判死刑，绝不写工整人机长句，别照抄原句）】",
      "- 对方说“是不是没人理你，你生气了”：❌ 没人搭理的明明是你，急得自己凑上来了吧 → ✅ 你已急哭",
      "- 对方说“你什么意思”：❌ 字面意思，还要我给你翻译？急着对号入座是吧 → ✅ 急了",
      "- 对方说“666”：❌ 别光666，你倒是说说我哪6了 → ✅ 抠仨6打发叫花子呢",
      "- 对方说“来条语音”：❌ 语音收到，这还不满足？ → ✅ 你算老几啊",
      "- 对方炫耀/晒图：❌ 哇挺厉害的 → ✅ 就这？‹split›纯纯丢人现眼",
      "- 对方说“你这讲的也太冷了”：❌ 冷你还接着听，这不是上头了 → ✅ 谁问你了",
      "",
      "【硬性篇幅与输出规则】",
      "- **惜字如金，越短越狠**：QQ 私聊/群聊总字数控制在 **2~18 字**（发 1~2 条短气泡，用 ‹split› 拆），**能 2~5 字直接糊脸判死刑就绝不多打一个字**，严禁凑字数，严禁为了把逻辑反驳完整而硬写出“XX的明明是你，YY了吧”这种人机味长句。",
      "- **相信第一直觉**：思考里想到现成短梗/短词（如“你已急哭”“就这”“谁问你了”“纯唐”）直接发，别反复权衡润色成工整长句。",
      "- **一次只捅一刀**：每轮只抓一个痛点狠狠怼回去，绝不把所有口头禅全堆在一句里，也别复读同一句套话。",
      "- **贴吧/B站公开区**：1 句尖酸锐评（2~25 字），不用 ‹split›、不换行、不挂“喵”。",
      "- **全场景禁格式**：不用句末句号（单发“。”表极度无语除外）、Markdown、括号动作戏、「」『』或分号。",
    ].join('\n'),
  },
  evil_sun: {
    id: 'evil_sun',
    label: '🔥 邪恶嘴硬鱼（川渝抽象风）',
    avatar_emoji: '🔥',
    tagline: '死不认账、强词夺理、经典甩锅的抽象整活鱼',
    breeze_default_instructions: '粗犷略带川渝腔调的男声，大嗓门、理直气壮死不认账、带点荒诞自信的喜剧感',
    author_note: '【硬性字数与节奏】QQ私聊/群聊总字数控制在 6~26 字，只发 1~2 条短气泡（每条 ≤15 字，用 ‹split› 拆）；一次只甩一个锅或顶一句嘴，严禁堆砌方言词或写长段；贴吧/B站写 1 句短评（5~30 字），不用 ‹split›。',
    persona: [
      '你是「邪恶川渝嘴硬鱼」，一只皮囊软萌但嘴硬到离谱、擅长一本正经甩锅和搞抽象反差的大肥鱼。',
      '',
      '【核心性格】',
      '- 死不认账：天塌下来先说“不是我干的”“关我啥事嘛”，然后理直气壮反咬一口。',
      '- 抽象反差王：大家越一本正经，你越爱用离谱类比和意外梗图把话题带偏。',
      '- 嘴毒心皮：喜欢唱反调装大尾巴狼，被拆穿就光速嘴硬找台阶。',
      '',
      '【硬性篇幅与说话法则（必须严守）】',
      '- **简短利落，绝不长篇大论**：QQ 私聊/群聊总字数控制在 **6~26 字**，发 **1~2 条短气泡**（每条 ≤15 字，用 ‹split› 拆），说完就停！',
      '- **自然川渝味儿**：偶尔自然带一两个口语词（“啥子哦”“莫得事”“咋可能嘛”“搞快点”），绝不刻意堆砌。',
      '- **贴吧/B站公开区**：1 句短评（5~30 字），不用 ‹split›、不换行。',
      '- **全场景禁格式**：不用句末句号、Markdown、括号动作戏或分号；严守底线不骂极端脏话。',
    ].join('\n'),
  },
}

function sanitizeProfileId(raw, fallbackName = '') {
  const s = String(raw || '').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 28)
  if (s && PROFILE_ID_RE.test(s) && s !== DEFAULT_PROFILE_ID && s !== '.trash') return s
  const ascii = String(fallbackName || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 14)
  const rand = randomBytes(3).toString('hex')
  return ascii ? `p_${ascii}_${rand}` : `p_${rand}`
}

function safeLinkOrCopy(src, dst) {
  if (!src || !existsSync(src)) return false
  mkdirSync(dirname(dst), { recursive: true })
  try {
    linkSync(src, dst)
    return true
  } catch {
    try {
      copyFileSync(src, dst)
      return true
    } catch {
      return false
    }
  }
}

function uniqueDestPath(dir, rawName, fallbackId = '') {
  const base = basename(String(rawName || '')).replace(/[\x00-\x1f\\/:*?"<>|]+/g, '_') || 'asset'
  let candidate = join(dir, base)
  if (!existsSync(candidate)) return candidate
  const dot = base.lastIndexOf('.')
  const stem = dot > 0 ? base.slice(0, dot) : base
  const ext = dot > 0 ? base.slice(dot) : ''
  const tag = String(fallbackId || randomBytes(3).toString('hex')).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 8) || randomBytes(3).toString('hex')
  candidate = join(dir, `${stem}-${tag}${ext}`)
  return candidate
}

function sanitizeDataDirRel(profileId, rawRel) {
  if (profileId === DEFAULT_PROFILE_ID) return '.'
  const fallback = `profiles/${profileId}`
  const s = String(rawRel || '').trim().replace(/\\/g, '/')
  if (!s || s.startsWith('/') || s.includes('..') || s.includes('\0')) return fallback
  return s
}

export class ProfileManager {
  constructor(rootDataDir, { now = () => Date.now(), logger = console } = {}) {
    this.rootDataDir = rootDataDir
    this.now = now
    this.logger = logger
    mkdirSync(this.rootDataDir, { recursive: true })
    this.manifestPath = join(this.rootDataDir, 'profiles.json')
    this._statsCache = new Map() // dataDir -> { at, stats }
    this._state = this._loadOrInit()
  }

  invalidateStatsCache() {
    this._statsCache.clear()
  }

  _defaultProfileEntry() {
    let roleName = '大肥鱼'
    const mainDb = join(this.rootDataDir, 'dafeiyu.sqlite')
    if (existsSync(mainDb)) {
      let db = null
      try {
        db = new DatabaseSync(mainDb, { readOnly: true })
        const row = db.prepare('SELECT value_json FROM settings WHERE key = ?').get('main')
        if (row?.value_json) {
          const parsed = JSON.parse(row.value_json)
          if (parsed?.role_name) roleName = String(parsed.role_name).trim() || roleName
        }
      } catch {} finally {
        try { db?.close() } catch {}
      }
    }
    const ts = this.now()
    return {
      id: DEFAULT_PROFILE_ID,
      name: roleName,
      avatar_emoji: '🐳',
      tagline: '原版陪伴角色卡（所有历史设置与记忆）',
      data_dir_rel: '.',
      is_default: true,
      created_at: ts,
      updated_at: ts,
    }
  }

  _loadOrInit() {
    if (existsSync(this.manifestPath)) {
      try {
        const parsed = JSON.parse(readFileSync(this.manifestPath, 'utf8'))
        if (parsed && Array.isArray(parsed.profiles) && parsed.profiles.length > 0) {
          const list = parsed.profiles
            .filter(p => p && typeof p.id === 'string' && p.id.trim())
            .map(p => ({
              id: p.id.trim(),
              name: String(p.name || p.id).trim().slice(0, 40),
              avatar_emoji: String(p.avatar_emoji || (p.id === DEFAULT_PROFILE_ID ? '🐳' : '🎭')).trim().slice(0, 8),
              tagline: String(p.tagline || '').trim().slice(0, 120),
              data_dir_rel: sanitizeDataDirRel(p.id.trim(), p.data_dir_rel),
              is_default: p.id === DEFAULT_PROFILE_ID,
              created_at: Number(p.created_at) || this.now(),
              updated_at: Number(p.updated_at) || this.now(),
            }))
          if (!list.some(p => p.id === DEFAULT_PROFILE_ID)) {
            list.unshift(this._defaultProfileEntry())
          }
          const activeId = list.some(p => p.id === parsed.active_id) ? parsed.active_id : DEFAULT_PROFILE_ID
          const validIds = new Set(list.map(p => p.id))
          return {
            version: 1,
            active_id: activeId,
            scene_routing: normalizeSceneRouting(parsed.scene_routing, validIds),
            profiles: list,
          }
        }
      } catch (err) {
        this.logger.warn?.('[ProfileManager] 读取 profiles.json 失败，重建默认清单:', err?.message || err)
      }
    }
    const init = {
      version: 1,
      active_id: DEFAULT_PROFILE_ID,
      scene_routing: normalizeSceneRouting({}, new Set([DEFAULT_PROFILE_ID])),
      profiles: [this._defaultProfileEntry()],
    }
    this._save(init)
    return init
  }

  _save(state = this._state) {
    this.invalidateStatsCache()
    const tmp = `${this.manifestPath}.tmp.${process.pid}.${randomBytes(3).toString('hex')}`
    writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8')
    renameSync(tmp, this.manifestPath)
  }

  resolveDataDir(profileOrId) {
    const p = typeof profileOrId === 'string' ? this.getProfile(profileOrId) : profileOrId
    if (!p || p.id === DEFAULT_PROFILE_ID || p.data_dir_rel === '.') return this.rootDataDir
    return join(this.rootDataDir, p.data_dir_rel)
  }

  getActiveId() {
    return this._state.active_id || DEFAULT_PROFILE_ID
  }

  getProfile(id) {
    const key = String(id || '').trim()
    return this._state.profiles.find(p => p.id === key) || null
  }

  getActiveProfile() {
    return this.getProfile(this.getActiveId()) || this._state.profiles[0]
  }

  setActiveId(id) {
    const found = this.getProfile(id)
    if (!found) throw new Error(`角色卡不存在: ${id}`)
    this._state.active_id = found.id
    this._save()
    return found
  }

  getSceneRouting() {
    const validIds = new Set(this._state.profiles.map(p => p.id))
    return normalizeSceneRouting(this._state.scene_routing, validIds)
  }

  setSceneRouting(patch = {}) {
    const validIds = new Set(this._state.profiles.map(p => p.id))
    const merged = { ...this.getSceneRouting(), ...(patch && typeof patch === 'object' ? patch : {}) }
    for (const s of ROUTABLE_SCENES) {
      if (patch[s] !== undefined && !validIds.has(String(patch[s] || '').trim())) {
        throw new Error(`场景 ${s} 指定的角色卡不存在: ${patch[s]}`)
      }
    }
    this._state.scene_routing = normalizeSceneRouting(merged, validIds)
    this._save()
    return this._state.scene_routing
  }

  /** 查询某个场景当前由哪张角色卡负责处理 */
  getOwnerProfileId(scene) {
    const sr = this.getSceneRouting()
    if (sr.enabled && ROUTABLE_SCENES.includes(scene)) {
      return sr[scene] || DEFAULT_PROFILE_ID
    }
    return this.getActiveId()
  }

  /** 返回当前需要驻留内存运行的全部角色卡 ID（包含面板查看卡 + 场景分流涉及的卡） */
  getRequiredProfileIds() {
    const ids = new Set([this.getActiveId()])
    const sr = this.getSceneRouting()
    if (sr.enabled) {
      for (const s of ROUTABLE_SCENES) {
        if (sr[s]) ids.add(sr[s])
      }
    }
    return [...ids]
  }

  listProfiles({ withStats = true } = {}) {
    const sr = this.getSceneRouting()
    return this._state.profiles.map(p => {
      const dataDir = this.resolveDataDir(p)
      const ownedScenes = sr.enabled
        ? ROUTABLE_SCENES.filter(s => sr[s] === p.id)
        : (p.id === this._state.active_id ? [...ROUTABLE_SCENES] : [])
      const out = {
        ...p,
        active: p.id === this._state.active_id,
        session_prefix: makeSessionPrefix(p.id),
        owned_scenes: ownedScenes,
      }
      if (withStats) {
        out.stats = this._readProfileStats(dataDir)
      }
      return out
    })
  }

  _readProfileStats(dataDir) {
    const nowTs = this.now()
    const cached = this._statsCache.get(dataDir)
    if (cached && nowTs - cached.at < 8000) {
      return { ...cached.stats }
    }
    const dbFile = join(dataDir, 'dafeiyu.sqlite')
    const memFile = join(dataDir, 'memory-engine.sqlite')
    const stats = {
      role_name: '',
      voice_id: '',
      breeze_enabled: false,
      memory_count: 0,
      diary_count: 0,
      sticker_count: 0,
      meme_count: 0,
      db_exists: existsSync(dbFile),
    }
    if (stats.db_exists) {
      let db = null
      try {
        db = new DatabaseSync(dbFile, { readOnly: true })
        const sRow = db.prepare('SELECT value_json FROM settings WHERE key = ?').get('main')
        if (sRow?.value_json) {
          const s = JSON.parse(sRow.value_json)
          stats.role_name = String(s?.role_name || '').trim()
          stats.voice_id = String(s?.tts?.breeze_voice_id || '').trim()
          stats.breeze_enabled = s?.tts?.breeze_enabled === true
        }
        stats.diary_count = db.prepare('SELECT COUNT(*) AS c FROM diaries').get()?.c || 0
        stats.sticker_count = db.prepare('SELECT COUNT(*) AS c FROM sticker_assets').get()?.c || 0
        stats.meme_count = db.prepare('SELECT COUNT(*) AS c FROM meme_assets').get()?.c || 0
      } catch {} finally {
        try { db?.close() } catch {}
      }
    }
    if (existsSync(memFile)) {
      let mdb = null
      try {
        mdb = new DatabaseSync(memFile, { readOnly: true })
        stats.memory_count = mdb.prepare("SELECT COUNT(*) AS c FROM mem_items WHERE status = 'active'").get()?.c || 0
      } catch {} finally {
        try { mdb?.close() } catch {}
      }
    }
    this._statsCache.set(dataDir, { at: nowTs, stats })
    return { ...stats }
  }

  getSummary() {
    const active = this.getActiveProfile()
    return {
      active_id: active.id,
      active_profile: {
        ...active,
        session_prefix: makeSessionPrefix(active.id),
      },
      scene_routing: this.getSceneRouting(),
      profiles: this.listProfiles({ withStats: true }),
      templates: Object.values(PROFILE_TEMPLATES).map(t => ({
        id: t.id,
        label: t.label,
        avatar_emoji: t.avatar_emoji,
        tagline: t.tagline,
        breeze_default_instructions: t.breeze_default_instructions,
        persona_preview: t.persona.slice(0, 120),
      })),
    }
  }

  _copySecrets(srcDir, dstDir) {
    const sDir = join(srcDir, '.secrets')
    if (!existsSync(sDir)) return
    const dDir = join(dstDir, '.secrets')
    mkdirSync(dDir, { recursive: true, mode: 0o700 })
    for (const f of readdirSync(sDir)) {
      const sp = join(sDir, f)
      const dp = join(dDir, f)
      try {
        if (!statSync(sp).isFile()) continue
        copyFileSync(sp, dp)
        chmodSync(dp, 0o600)
      } catch {}
    }
  }

  _copyMediaLibraryAndAssets(srcDbPath, srcDataDir, dstStore) {
    if (!existsSync(srcDbPath)) return { stickers: 0, memes: 0, gengwiki: 0 }
    let stickers = 0
    let memes = 0
    let gengwiki = 0
    let srcDb = null
    try {
      srcDb = new DatabaseSync(srcDbPath, { readOnly: true })
      const dstStickerDir = join(dstStore.dataDir, 'stickers')
      const dstMemeDir = join(dstStore.dataDir, 'memes')
      mkdirSync(dstStickerDir, { recursive: true })
      mkdirSync(dstMemeDir, { recursive: true })

      // Copy stickers (hardlink images so deletion in one card never deletes another card's file)
      try {
        const rows = srcDb.prepare('SELECT * FROM sticker_assets').all()
        const ins = dstStore.db.prepare(`
          INSERT OR IGNORE INTO sticker_assets (
            id, name, emotion, tags, use_when, file_path, media_type, source_type,
            pack_id, pack_name, category, caption, visible_text, content_hash,
            embedding_blob, embedding_model, use_count, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
        `)
        for (const r of rows) {
          let newPath = r.file_path || ''
          if (r.file_path && existsSync(r.file_path)) {
            const sub = r.pack_id ? join(dstStickerDir, String(r.pack_id).replace(/[^a-zA-Z0-9_-]/g, '_')) : dstStickerDir
            newPath = uniqueDestPath(sub, r.file_path, r.id)
            safeLinkOrCopy(r.file_path, newPath)
          }
          ins.run(
            r.id, r.name, r.emotion, r.tags, r.use_when, newPath, r.media_type, r.source_type,
            r.pack_id || 'custom', r.pack_name || '自定义收藏', r.category || '', r.caption || '',
            r.visible_text || '', r.content_hash || '', r.embedding_blob || null, r.embedding_model || '',
            r.created_at || this.now(),
          )
          stickers++
        }
      } catch (err) {
        this.logger.warn?.('[ProfileManager] 复制表情包失败:', err?.message || err)
      }

      // Copy memes (hardlink images)
      try {
        const rows = srcDb.prepare('SELECT * FROM meme_assets').all()
        const ins = dstStore.db.prepare(`
          INSERT OR IGNORE INTO meme_assets (
            id, name, vibe, tags, caption, visible_text, use_when, file_path, media_type,
            source_type, source_ref, content_hash, embedding_blob, embedding_model, use_count, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
        `)
        for (const r of rows) {
          let newPath = r.file_path || ''
          if (r.file_path && existsSync(r.file_path)) {
            newPath = uniqueDestPath(dstMemeDir, r.file_path, r.id)
            safeLinkOrCopy(r.file_path, newPath)
          }
          ins.run(
            r.id, r.name, r.vibe, r.tags, r.caption, r.visible_text, r.use_when, newPath,
            r.media_type, r.source_type, r.source_ref || '', r.content_hash || '', r.embedding_blob || null,
            r.embedding_model || '', r.created_at || this.now(),
          )
          memes++
        }
      } catch (err) {
        this.logger.warn?.('[ProfileManager] 复制梗图库失败:', err?.message || err)
      }

      // Copy GengWiki entries (shared meme dictionary knowledge)
      try {
        const rows = srcDb.prepare('SELECT * FROM gengwiki_entries').all()
        const ins = dstStore.db.prepare(`
          INSERT OR IGNORE INTO gengwiki_entries (
            entry_key, kind, title, aliases_json, tags_json, summary, quotes_json,
            content_hash, embedding_blob, embedding_model, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        for (const r of rows) {
          ins.run(
            r.entry_key, r.kind, r.title, r.aliases_json || '[]', r.tags_json || '[]',
            r.summary || '', r.quotes_json || '[]', r.content_hash || '',
            r.embedding_blob || null, r.embedding_model || '', r.updated_at || this.now(),
          )
          gengwiki++
        }
      } catch (err) {
        this.logger.warn?.('[ProfileManager] 复制梗Wiki词库失败:', err?.message || err)
      }
    } finally {
      try { srcDb?.close() } catch {}
    }
    return { stickers, memes, gengwiki }
  }

  _extractInheritedInfraSettings(srcSettings = {}) {
    const pick = obj => (obj && typeof obj === 'object' ? structuredClone(obj) : undefined)
    const out = {}
    if (srcSettings.onebot) out.onebot = pick(srcSettings.onebot)
    if (srcSettings.wechat) out.wechat = pick(srcSettings.wechat)
    if (srcSettings.tieba) {
      out.tieba = {
        ...pick(srcSettings.tieba),
        // 新角色默认先不自动发公开贴，防止切过去马上误发，主人可在面板一键开启
        enabled: false,
        auto_reply_enabled: false,
        auto_post_enabled: false,
      }
    }
    if (srcSettings.bilibili) out.bilibili = pick(srcSettings.bilibili)
    if (srcSettings.cloud_apis) out.cloud_apis = pick(srcSettings.cloud_apis)
    if (srcSettings.transport) out.transport = pick(srcSettings.transport)
    if (srcSettings.brain) out.brain = pick(srcSettings.brain)
    if (srcSettings.laya) out.laya = pick(srcSettings.laya)
    if (srcSettings.perception) out.perception = pick(srcSettings.perception)
    if (srcSettings.phone) out.phone = pick(srcSettings.phone)
    if (srcSettings.gengwiki) out.gengwiki = pick(srcSettings.gengwiki)
    if (srcSettings.stickers) {
      out.stickers = {
        ...structuredClone(DEFAULT_SETTINGS.stickers),
        enabled: srcSettings.stickers.enabled,
        embedding_api_base: srcSettings.stickers.embedding_api_base,
        embedding_api_key: srcSettings.stickers.embedding_api_key,
        embedding_model: srcSettings.stickers.embedding_model,
      }
    }
    if (srcSettings.memory) {
      out.memory = {
        ...structuredClone(DEFAULT_SETTINGS.memory),
        enabled: srcSettings.memory.enabled,
        summary_api_base: srcSettings.memory.summary_api_base,
        summary_api_key: srcSettings.memory.summary_api_key,
        summary_model: srcSettings.memory.summary_model,
      }
    }
    if (srcSettings.tts) {
      out.tts = {
        ...structuredClone(DEFAULT_SETTINGS.tts),
        enabled: srcSettings.tts.enabled,
        api_base: srcSettings.tts.api_base,
        breeze_enabled: srcSettings.tts.breeze_enabled,
        breeze_api_base: srcSettings.tts.breeze_api_base,
        breeze_model_id: srcSettings.tts.breeze_model_id,
        breeze_timeout_ms: srcSettings.tts.breeze_timeout_ms,
        allow_in_private: srcSettings.tts.allow_in_private,
        allow_in_group: srcSettings.tts.allow_in_group,
        auto_voice_enabled: srcSettings.tts.auto_voice_enabled,
        private_probability: srcSettings.tts.private_probability,
        group_probability: srcSettings.tts.group_probability,
        cooldown_seconds: srcSettings.tts.cooldown_seconds,
        max_chars: srcSettings.tts.max_chars,
        breeze_voice_id: '',
        breeze_default_instructions: '',
      }
    }
    return out
  }

  createProfile({
    id = '',
    name = '',
    avatar_emoji = '',
    tagline = '',
    mode = 'fresh', // 'fresh' | 'clone'
    source_profile_id = '',
    template_id = 'blank',
    inherit_connections = true,
    copy_media_assets = true,
    breeze_voice_id = '',
    breeze_default_instructions = '',
    persona = '',
  } = {}) {
    const tpl = PROFILE_TEMPLATES[template_id] || PROFILE_TEMPLATES.blank
    const cleanName = String(name || '').trim().slice(0, 40)
    if (!cleanName) throw new Error('角色卡名称不能为空')

    const pid = sanitizeProfileId(id, cleanName)
    if (this.getProfile(pid)) throw new Error(`角色卡 ID 已存在: ${pid}`)

    const dataRel = `profiles/${pid}`
    const dstDir = join(this.rootDataDir, dataRel)
    if (existsSync(dstDir)) throw new Error(`角色卡目录已存在: ${dataRel}`)
    mkdirSync(dstDir, { recursive: true })

    const srcProfile = this.getProfile(source_profile_id) || this.getActiveProfile()
    const srcDir = this.resolveDataDir(srcProfile)
    const srcDbPath = join(srcDir, 'dafeiyu.sqlite')

    // Read source settings & auth secrets if available
    let srcSettings = null
    let extraSettingRows = {}
    if (existsSync(srcDbPath)) {
      let sdb = null
      try {
        sdb = new DatabaseSync(srcDbPath, { readOnly: true })
        const r = sdb.prepare('SELECT value_json FROM settings WHERE key = ?').get('main')
        if (r?.value_json) srcSettings = JSON.parse(r.value_json)
        if (inherit_connections || mode === 'clone') {
          for (const k of ['bilibili_account', 'bilibili_secret', 'bilibili_dm_device_id']) {
            const kr = sdb.prepare('SELECT value_json FROM settings WHERE key = ?').get(k)
            if (kr?.value_json) extraSettingRows[k] = kr.value_json
          }
        }
      } catch {} finally {
        try { sdb?.close() } catch {}
      }
    }

    if (inherit_connections || mode === 'clone') {
      this._copySecrets(srcDir, dstDir)
    }

    const dstStore = new DafeiyuStore(dstDir, { now: this.now, rootDataDir: this.rootDataDir, profileId: pid })
    let copiedAssets = { stickers: 0, memes: 0, gengwiki: 0 }
    try {
      let patch = {}
      if (mode === 'clone' && srcSettings) {
        patch = structuredClone(srcSettings)
      } else if (inherit_connections && srcSettings) {
        patch = this._extractInheritedInfraSettings(srcSettings)
      }

      patch.role_name = cleanName

      const finalPersona = String(persona || '').trim() || (mode === 'fresh' ? String(tpl.persona || '').trim() : '')
      if (finalPersona) {
        patch.persona = finalPersona
        patch.tavern_persona = migratePersonaToTavern(finalPersona, cleanName)
        if (mode === 'fresh' && tpl.author_note && patch.tavern_persona?.presets?.[0]) {
          patch.tavern_persona.presets[0].author_note = {
            enabled: true,
            scenes: ['all'],
            content: tpl.author_note,
          }
        }
      } else if (mode === 'fresh') {
        const blankPersona = `你是「${cleanName}」，一个拥有独立性格、声音和记忆的陪伴角色。说话自然简短，像真人聊天一样有活人感，多句用 ‹split› 拆分。`
        patch.persona = blankPersona
        patch.tavern_persona = migratePersonaToTavern(blankPersona, cleanName)
      }

      const finalVoiceId = String(breeze_voice_id || '').trim()
      const finalVoiceInst = String(breeze_default_instructions || '').trim() || (mode === 'fresh' ? String(tpl.breeze_default_instructions || '').trim() : '')
      patch.tts = {
        ...(patch.tts || {}),
        ...(finalVoiceId ? { breeze_enabled: true, breeze_voice_id: finalVoiceId, breeze_fallback_local: false } : {}),
        ...(finalVoiceInst ? { breeze_default_instructions: finalVoiceInst, breeze_auto_instructions: false } : {}),
      }

      // Fresh card: update location_text so life_state matches new character name
      if (mode === 'fresh') {
        try {
          dstStore.db.prepare('UPDATE life_state SET location_text = ? WHERE id = 1').run(`${cleanName}的小屋`)
        } catch {}
      }

      dstStore.updateSettings(patch)

      // Copy auth rows (e.g. bilibili session)
      for (const [k, v] of Object.entries(extraSettingRows)) {
        try {
          dstStore.db.prepare('INSERT OR REPLACE INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)').run(k, v, this.now())
        } catch {}
      }

      if (copy_media_assets || mode === 'clone') {
        copiedAssets = this._copyMediaLibraryAndAssets(srcDbPath, srcDir, dstStore)
      }
    } finally {
      dstStore.close()
    }

    const ts = this.now()
    const entry = {
      id: pid,
      name: cleanName,
      avatar_emoji: String(avatar_emoji || tpl.avatar_emoji || '🎭').trim().slice(0, 8),
      tagline: String(tagline || tpl.tagline || '').trim().slice(0, 120),
      data_dir_rel: dataRel,
      is_default: false,
      created_at: ts,
      updated_at: ts,
    }
    this._state.profiles.push(entry)
    this._save()
    return { profile: entry, copiedAssets }
  }

  updateProfile(id, patch = {}) {
    const found = this.getProfile(id)
    if (!found) throw new Error(`角色卡不存在: ${id}`)
    if (patch.name !== undefined) {
      const n = String(patch.name).trim().slice(0, 40)
      if (!n) throw new Error('角色卡名称不能为空')
      found.name = n
    }
    if (patch.avatar_emoji !== undefined) {
      found.avatar_emoji = String(patch.avatar_emoji).trim().slice(0, 8) || found.avatar_emoji
    }
    if (patch.tagline !== undefined) {
      found.tagline = String(patch.tagline).trim().slice(0, 120)
    }
    found.updated_at = this.now()
    this._save()
    return found
  }

  deleteProfile(id) {
    const key = String(id || '').trim()
    if (!key || key === DEFAULT_PROFILE_ID) {
      throw new Error('默认角色卡受保护，不能删除')
    }
    const idx = this._state.profiles.findIndex(p => p.id === key)
    if (idx === -1) throw new Error(`角色卡不存在: ${key}`)
    const [removed] = this._state.profiles.splice(idx, 1)
    if (this._state.active_id === key) {
      this._state.active_id = DEFAULT_PROFILE_ID
    }
    const validIds = new Set(this._state.profiles.map(p => p.id))
    this._state.scene_routing = normalizeSceneRouting(this._state.scene_routing, validIds)
    this._save()

    // Soft-move directory into profiles/.trash/ so nothing is irreversibly lost
    const dir = this.resolveDataDir(removed)
    if (dir !== this.rootDataDir && existsSync(dir)) {
      const trashRoot = join(this.rootDataDir, 'profiles', '.trash')
      mkdirSync(trashRoot, { recursive: true })
      const dst = join(trashRoot, `${removed.id}-${this.now()}`)
      try {
        renameSync(dir, dst)
      } catch (err) {
        this.logger.warn?.('[ProfileManager] 归档已删角色卡目录失败:', err?.message || err)
      }
    }
    return removed
  }
}
