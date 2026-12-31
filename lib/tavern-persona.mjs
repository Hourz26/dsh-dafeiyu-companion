/**
 * 酒馆（SillyTavern）式模块化人格管理引擎
 * - 积木式提示词预设（Prompt Blocks：开关 / 排序 / 分场景 / System 顶部 vs 底部贴脸 Author's Note）
 * - 世界书（World Info / Lorebook：关键词/正则触发 + 常驻条目 + 优先级与字数预算）
 * - 宏变量自动替换（{{char}} / {{user}} / {{scene}} / {{time}} / {{date}} / {{mood}} / {{activity}}）
 * - 多预设管理 + SillyTavern V2 角色卡 JSON 导入导出 + 旧版纯文本 persona 无损自动迁移
 */
import { randomUUID } from 'node:crypto'

export const TAVERN_SCENES = ['all', 'private', 'group', 'tieba', 'bilibili']

const SCENE_LABELS = {
  all: '全渠道',
  private: 'QQ私聊',
  group: 'QQ群聊',
  tieba: '百度贴吧',
  bilibili: 'B站',
}

function makeId(prefix = 'blk') {
  return `${prefix}_${randomUUID().slice(0, 8)}`
}

export function normalizeScenes(scenes) {
  if (!Array.isArray(scenes) || !scenes.length) return ['all']
  const clean = [...new Set(scenes.map(s => String(s || '').trim().toLowerCase()).filter(s => TAVERN_SCENES.includes(s)))]
  if (!clean.length || clean.includes('all')) return ['all']
  return clean
}

export function matchesScene(scenes, targetScene = 'private') {
  const norm = normalizeScenes(scenes)
  if (norm.includes('all')) return true
  return norm.includes(String(targetScene || 'private').toLowerCase())
}

const LORE_REGEX_CACHE = new Map()
function getSafeLoreRegex(pattern, rawFlags) {
  const pat = String(pattern || '')
  if (!pat || pat.length > 128) return null
  // 拦截典型回溯型嵌套量词（防 ReDoS）
  if (/(?:\([^)]*[+*][^)]*\)[+*?{]|\[[^\]]*\][+*]{2,}|\([^)]*\|[^)]*\)[+*]{1,})/.test(pat)) return null
  const flags = [...new Set(String(rawFlags || 'i').replace(/[^ium]/g, ''))].join('') || 'i'
  const key = `/${pat}/${flags}`
  if (LORE_REGEX_CACHE.has(key)) return LORE_REGEX_CACHE.get(key)
  let re = null
  try { re = new RegExp(pat, flags) } catch { re = null }
  if (LORE_REGEX_CACHE.size > 128) LORE_REGEX_CACHE.delete(LORE_REGEX_CACHE.keys().next().value)
  LORE_REGEX_CACHE.set(key, re)
  return re
}

/** 宏变量替换（公开场景自动脱敏私聊活动状态） */
export function expandTavernMacros(text = '', ctx = {}) {
  let out = String(text || '')
  if (!out) return ''
  const now = typeof ctx.now === 'number' ? ctx.now : Date.now()
  const bj = new Date(now + 8 * 3600000)
  const dateStr = bj.toISOString().slice(0, 10)
  const timeStr = bj.toISOString().slice(11, 16)
  const sceneKey = String(ctx.scene || 'private').toLowerCase()
  const rawAct = String(ctx.lifeState?.current_activity || ctx.lifeState?.activity || '空闲')
  const safeAct = sceneKey === 'private'
    ? rawAct
    : (/(?:主人|私聊|吵醒|找你|陪你)/.test(rawAct) ? '自由摸鱼发呆中' : rawAct)
  const map = {
    char: String(ctx.charName || '大肥鱼'),
    user: String(ctx.userLabel || '主人'),
    scene: SCENE_LABELS[sceneKey] || sceneKey,
    date: dateStr,
    time: timeStr,
    mood: String(ctx.lifeState?.mood_label || ctx.lifeState?.mood || '平静'),
    activity: safeAct,
  }
  return out.replace(/\{\{\s*(char|user|scene|date|time|mood|activity)\s*\}\}/gi, (_, k) => map[k.toLowerCase()] ?? '')
}

/**
 * 将旧版纯文本 persona 无损按 Markdown 章节拆分为酒馆积木预设，
 * 并附带分场景覆盖积木与底部贴脸提醒（Author's Note）
 */
export function migratePersonaToTavern(personaText = '', roleName = '大肥鱼') {
  const raw = String(personaText || '').trim()
  const blocks = []

  if (raw) {
    // 按 ## 标题切分，保留全部原文不丢字
    const lines = raw.split(/\r?\n/)
    let curTitle = '核心说话方式与底设'
    let curLines = []
    const flush = () => {
      const content = curLines.join('\n').trim()
      if (!content) return
      blocks.push({
        id: makeId('blk'),
        title: curTitle.slice(0, 32),
        enabled: true,
        position: 'system',
        scenes: ['all'],
        content,
      })
    }
    for (const line of lines) {
      const m = /^#{1,2}\s+(.+)$/.exec(line.trim())
      if (m) {
        if (curLines.length) flush()
        curTitle = m[1].replace(/[（(][^）)]*[）)]/g, '').trim() || m[1].trim()
        curLines = [line]
      } else {
        curLines.push(line)
      }
    }
    flush()
  }

  if (!blocks.length) {
    blocks.push({
      id: makeId('blk'),
      title: '角色底设',
      enabled: true,
      position: 'system',
      scenes: ['all'],
      content: `你是 ${roleName}，嘴硬傲娇、护食爱吃瓜、敢搞抽象的活泼陪伴体。`,
    })
  }

  // 增加分场景专属覆写积木（酒馆核心优势：不同渠道不串戏、不浪费 Token）
  blocks.push({
    id: makeId('blk'),
    title: '贴吧/B站公开区专属口风',
    enabled: true,
    position: 'system',
    scenes: ['tieba', 'bilibili'],
    content: '现在在{{scene}}公开区，对面是网友不是私聊{{user}}。像爱吃瓜敢搞抽象的熟人老哥一样直接接梗、拆台或吐槽；1~2 句口语，不挂“喵”，不用「」『』——和句末句号，不透{{user}}私聊隐私。',
  })

  blocks.push({
    id: makeId('blk'),
    title: 'QQ群聊边界与节奏',
    enabled: true,
    position: 'system',
    scenes: ['group'],
    content: '现在在QQ群聊，只聊群里公开话题，不透{{user}}私聊秘密；短句接梗互损，不刷长段。',
  })

  const defaultPreset = {
    id: 'preset_default',
    name: `${roleName} · 默认酒馆预设`,
    description: '由原有人格无损拆分迁移，支持积木开关、排序与分场景注入',
    blocks,
    author_note: {
      enabled: true,
      scenes: ['all'],
      content: '记住你是鲜活有脾气的{{char}}，直接聊眼前事或甩梗吐槽；QQ私聊/群聊平时一句说完，想补刀再用 ‹split› 拆第二句，贴吧/B站 1~2 句短评，不写括号动作戏。',
    },
  }

  return {
    enabled: true,
    active_preset_id: defaultPreset.id,
    lorebook_budget: 600,
    presets: [defaultPreset],
    lorebook: [
      {
        id: makeId('lore'),
        title: '称呼与外号反应',
        enabled: true,
        constant: false,
        keys: ['大肥鱼', '肥鱼', '胖鱼', '蓝鲸'],
        scenes: ['all'],
        priority: 80,
        position: 'post_history',
        content: '你已经坦然接受“大肥鱼/本鱼”这个外号，平时还挺得意地自称“本鱼”；只有被说笨、慢或被无视时才会炸毛怼回去。',
      },
    ],
  }
}

/** 校验并补全 tavern_persona 结构 */
export function ensureTavernPersona(rawTavern, { fallbackPersona = '', roleName = '大肥鱼' } = {}) {
  if (!rawTavern || typeof rawTavern !== 'object' || !Array.isArray(rawTavern.presets) || !rawTavern.presets.length) {
    return migratePersonaToTavern(fallbackPersona, roleName)
  }
  const presets = rawTavern.presets.map((p, idx) => ({
    id: String(p?.id || makeId('preset')),
    name: String(p?.name || `预设 ${idx + 1}`).slice(0, 48),
    description: String(p?.description || '').slice(0, 160),
    blocks: (Array.isArray(p?.blocks) ? p.blocks : []).map((b, bi) => ({
      id: String(b?.id || makeId('blk')),
      title: String(b?.title || `积木 ${bi + 1}`).slice(0, 40),
      enabled: b?.enabled !== false,
      position: b?.position === 'post_history' ? 'post_history' : 'system',
      scenes: normalizeScenes(b?.scenes),
      content: String(b?.content || ''),
    })),
    author_note: {
      enabled: p?.author_note?.enabled !== false,
      scenes: normalizeScenes(p?.author_note?.scenes),
      content: String(p?.author_note?.content || ''),
    },
  }))
  const activeId = presets.some(p => p.id === rawTavern.active_preset_id)
    ? rawTavern.active_preset_id
    : presets[0].id

  const lorebook = (Array.isArray(rawTavern.lorebook) ? rawTavern.lorebook : []).map((e, ei) => ({
    id: String(e?.id || makeId('lore')),
    title: String(e?.title || `世界书 ${ei + 1}`).slice(0, 48),
    enabled: e?.enabled !== false,
    constant: e?.constant === true,
    keys: (Array.isArray(e?.keys)
      ? e.keys
      : String(e?.keys || '').split(/[,，\n]+/)
    ).map(k => String(k || '').trim()).filter(Boolean).slice(0, 20),
    scenes: normalizeScenes(e?.scenes),
    priority: Math.max(0, Math.min(100, Number(e?.priority ?? 50))),
    position: e?.position === 'system' ? 'system' : 'post_history',
    content: String(e?.content || ''),
  }))

  return {
    enabled: rawTavern.enabled !== false,
    active_preset_id: activeId,
    lorebook_budget: Math.max(150, Math.min(2000, Number(rawTavern.lorebook_budget ?? 600))),
    presets,
    lorebook,
  }
}

/** 匹配世界书触发条目 */
export function matchLorebookEntries(lorebook = [], { query = '', scene = 'private', budget = 600 } = {}) {
  const q = String(query || '').trim().slice(0, 500)
  const qLower = q.toLowerCase()
  const matched = []
  const sorted = [...(Array.isArray(lorebook) ? lorebook : [])]
    .filter(e => e && e.enabled !== false && e.content && matchesScene(e.scenes, scene))
    .sort((a, b) => Number(b.priority || 0) - Number(a.priority || 0))

  let usedChars = 0
  for (const entry of sorted) {
    let hitKey = ''
    if (entry.constant) {
      hitKey = '(常驻)'
    } else if (q && Array.isArray(entry.keys) && entry.keys.length) {
      for (const k of entry.keys) {
        const cleanK = String(k || '').trim()
        if (!cleanK) continue
        if (cleanK.startsWith('/') && cleanK.lastIndexOf('/') > 0) {
          const lastSlash = cleanK.lastIndexOf('/')
          const pattern = cleanK.slice(1, lastSlash)
          const flags = cleanK.slice(lastSlash + 1) || 'i'
          const re = getSafeLoreRegex(pattern, flags)
          if (re && re.test(q)) {
            hitKey = cleanK
            break
          }
        } else if (qLower.includes(cleanK.toLowerCase())) {
          hitKey = cleanK
          break
        }
      }
    }
    if (!hitKey) continue
    const len = entry.content.length
    if (matched.length > 0 && usedChars + len > budget) continue
    usedChars += len
    matched.push({ ...entry, hit_key: hitKey })
  }
  return matched
}

/**
 * 编译酒馆完整提示词（按场景输出 systemPrompt + postHistoryPrompt）
 */
export function compileTavernPrompt(settings = {}, {
  scene = 'private',
  query = '',
  userLabel = '主人',
  lifeState = null,
  now = Date.now(),
  tavernOverride = null,
} = {}) {
  const roleName = String(settings.role_name || '大肥鱼')
  const tavern = ensureTavernPersona(tavernOverride || settings.tavern_persona, {
    fallbackPersona: settings.persona || '',
    roleName,
  })
  const macroCtx = { charName: roleName, userLabel, scene, lifeState, now }

  if (!tavern.enabled) {
    const raw = expandTavernMacros(settings.persona || '', macroCtx)
    return {
      enabled: false,
      presetId: '',
      presetName: '纯文本模式',
      systemPrompt: `【角色设定 · ${roleName}】\n${raw}`.trim(),
      dynamicSystemLore: '',
      postHistoryPrompt: '',
      matchedLore: [],
      activeBlockCount: 1,
      totalChars: raw.length,
    }
  }

  const preset = tavern.presets.find(p => p.id === tavern.active_preset_id) || tavern.presets[0]
  const sysParts = [`【角色设定 · ${roleName}】`]
  const postParts = []
  let activeBlockCount = 0

  for (const b of (preset?.blocks || [])) {
    if (!b.enabled || !String(b.content || '').trim()) continue
    if (!matchesScene(b.scenes, scene)) continue
    const expanded = expandTavernMacros(b.content, macroCtx).trim()
    if (!expanded) continue
    activeBlockCount++
    if (b.position === 'post_history') postParts.push(expanded)
    else sysParts.push(expanded)
  }

  const matchedLore = matchLorebookEntries(tavern.lorebook, {
    query,
    scene,
    budget: tavern.lorebook_budget,
  })
  let dynamicSystemLore = ''
  if (matchedLore.length) {
    const sysLore = matchedLore.filter(e => e.position === 'system')
    const postLore = matchedLore.filter(e => e.position !== 'system')
    const dynamicSysLore = sysLore.filter(e => !e.constant)
    if (sysLore.length) {
      sysParts.push('相关底设：\n' + sysLore.map(e => `- ${e.title}：${expandTavernMacros(e.content, macroCtx)}`).join('\n'))
    }
    if (dynamicSysLore.length) {
      dynamicSystemLore = '相关底设：\n' + dynamicSysLore.map(e => `- ${e.title}：${expandTavernMacros(e.content, macroCtx)}`).join('\n')
    }
    if (postLore.length) {
      postParts.push('顺带记住：\n' + postLore.map(e => `- ${e.title}：${expandTavernMacros(e.content, macroCtx)}`).join('\n'))
    }
  }

  const an = preset?.author_note
  if (an?.enabled && String(an.content || '').trim() && matchesScene(an.scenes, scene)) {
    postParts.push(expandTavernMacros(an.content, macroCtx).trim())
  }

  const systemPrompt = sysParts.join('\n\n').trim()
  const postHistoryPrompt = postParts.join('\n\n').trim()
  return {
    enabled: true,
    presetId: preset?.id || '',
    presetName: preset?.name || '默认预设',
    systemPrompt,
    dynamicSystemLore,
    postHistoryPrompt,
    matchedLore: matchedLore.map(e => ({ id: e.id, title: e.title, hit_key: e.hit_key, position: e.position })),
    activeBlockCount,
    totalChars: systemPrompt.length + postHistoryPrompt.length,
  }
}

/** 导出为标准 SillyTavern Character Card V2 JSON */
export function exportSillyTavernCardV2(settings = {}) {
  const roleName = String(settings.role_name || '大肥鱼')
  const tavern = ensureTavernPersona(settings.tavern_persona, {
    fallbackPersona: settings.persona || '',
    roleName,
  })
  const preset = tavern.presets.find(p => p.id === tavern.active_preset_id) || tavern.presets[0]
  const sysText = (preset?.blocks || []).filter(b => b.enabled && b.position === 'system').map(b => b.content).join('\n\n')
  const postText = [
    ...(preset?.blocks || []).filter(b => b.enabled && b.position === 'post_history').map(b => b.content),
    preset?.author_note?.enabled ? preset.author_note.content : '',
  ].filter(Boolean).join('\n\n')

  return {
    spec: 'chara_card_v2',
    spec_version: '2.0',
    data: {
      name: roleName,
      description: sysText,
      personality: preset?.description || '',
      post_history_instructions: postText,
      character_book: {
        name: `${roleName} 世界书`,
        entries: (tavern.lorebook || []).map((e, i) => ({
          id: i,
          comment: e.title,
          keys: e.keys,
          content: e.content,
          enabled: e.enabled !== false,
          constant: e.constant === true,
          priority: Number(e.priority ?? 50),
          position: e.position === 'system' ? 'before_char' : 'after_char',
        })),
      },
      extensions: {
        dafeiyu_tavern: {
          preset_name: preset?.name || roleName,
          blocks: preset?.blocks || [],
          author_note: preset?.author_note || { enabled: false, scenes: ['all'], content: '' },
        },
      },
    },
  }
}

/** 导入 SillyTavern Character Card V2 JSON（或单预设 JSON）并生成新预设与世界书增量 */
export function importSillyTavernCardV2(cardJson) {
  const obj = typeof cardJson === 'string' ? JSON.parse(cardJson) : cardJson
  if (!obj || typeof obj !== 'object') throw new Error('无效的角色卡 JSON')
  const d = obj.data && typeof obj.data === 'object' ? obj.data : obj
  const name = String(d.extensions?.dafeiyu_tavern?.preset_name || d.name || '导入角色预设').trim().slice(0, 48)

  let blocks = []
  let authorNote = { enabled: false, scenes: ['all'], content: '' }

  if (Array.isArray(d.extensions?.dafeiyu_tavern?.blocks) && d.extensions.dafeiyu_tavern.blocks.length) {
    blocks = d.extensions.dafeiyu_tavern.blocks.map(b => ({
      id: makeId('blk'),
      title: String(b.title || '积木').slice(0, 40),
      enabled: b.enabled !== false,
      position: b.position === 'post_history' ? 'post_history' : 'system',
      scenes: normalizeScenes(b.scenes),
      content: String(b.content || ''),
    }))
    if (d.extensions.dafeiyu_tavern.author_note) {
      authorNote = {
        enabled: d.extensions.dafeiyu_tavern.author_note.enabled !== false,
        scenes: normalizeScenes(d.extensions.dafeiyu_tavern.author_note.scenes),
        content: String(d.extensions.dafeiyu_tavern.author_note.content || ''),
      }
    }
  } else {
    if (d.description) blocks.push({ id: makeId('blk'), title: '角色设定 (Description)', enabled: true, position: 'system', scenes: ['all'], content: String(d.description) })
    if (d.personality) blocks.push({ id: makeId('blk'), title: '性格概要 (Personality)', enabled: true, position: 'system', scenes: ['all'], content: String(d.personality) })
    if (d.scenario) blocks.push({ id: makeId('blk'), title: '背景场景 (Scenario)', enabled: true, position: 'system', scenes: ['all'], content: String(d.scenario) })
    if (d.mes_example) blocks.push({ id: makeId('blk'), title: '对话示例 (Example)', enabled: true, position: 'system', scenes: ['all'], content: String(d.mes_example) })
    if (d.system_prompt) blocks.push({ id: makeId('blk'), title: '系统覆写 (System)', enabled: true, position: 'system', scenes: ['all'], content: String(d.system_prompt) })
    if (d.post_history_instructions) {
      authorNote = { enabled: true, scenes: ['all'], content: String(d.post_history_instructions) }
    }
  }

  if (!blocks.length) throw new Error('角色卡中未找到可用的设定字段（description / personality / blocks）')

  const rawBook = d.character_book?.entries || d.lorebook || []
  const importedLore = (Array.isArray(rawBook) ? rawBook : Object.values(rawBook || {}))
    .filter(e => e && String(e.content || '').trim())
    .map((e, i) => ({
      id: makeId('lore'),
      title: String(e.comment || e.title || `导入世界书 ${i + 1}`).slice(0, 48),
      enabled: e.enabled !== false && e.disable !== true,
      constant: e.constant === true,
      keys: (Array.isArray(e.keys || e.key) ? (e.keys || e.key) : String(e.keys || '').split(/[,，]+/)).map(k => String(k || '').trim()).filter(Boolean),
      scenes: ['all'],
      priority: Math.max(0, Math.min(100, Number(e.priority ?? e.insertion_order ?? 50))),
      position: e.position === 'before_char' || e.position === 'system' ? 'system' : 'post_history',
      content: String(e.content || ''),
    }))

  return {
    preset: {
      id: makeId('preset'),
      name,
      description: String(d.creator_notes || d.personality || '从 SillyTavern 角色卡导入').slice(0, 140),
      blocks,
      author_note: authorNote,
    },
    lorebook: importedLore,
  }
}
