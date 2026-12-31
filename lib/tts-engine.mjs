/**
 * 语音合成客户端：
 * - 支持优先调用云端 Breeze Blue API（默认 breeze-tts-2.6，24kHz 原生 WAV）
 * - 云端未启用、余额不足、限流、网络超时或音频异常时，自动无缝回退本机离线 /opt/custom-zh-tts（32kHz GPT-SoVITS v2 ONNX）
 * - 自动清洗不适合朗读的符号（Emoji、Markdown、URL、‹split› 等）
 * - 本机兜底保留 S11 多参考音色按三维情绪 + 文本特征自动轮换（score - uses * 0.1 防单调）
 * - 串行队列执行合成，防止并发调用导致手机端 CPU 争抢或内存飙升
 */

import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { resolveCloudServiceConfig } from './host-model-router.mjs'
import { assertSafeProviderUrl } from './shared/net-safe.mjs'

const EMOTION_KV_KEY = 'emotion_state_v1'
const EMOTION_HALF_LIFE_MS = Object.freeze({
  valence: 3 * 3600 * 1000,
  arousal: 2 * 3600 * 1000,
  unfinished: 12 * 3600 * 1000,
})
const USE_DECAY_HALF_LIFE_MS = 30 * 60 * 1000

/**
 * S11 参考音色画像表：
 * - 每个 ref_id 对应本机兜底 /opt/custom-zh-tts/refs/<ref_id>.npz（default 对应 ref_prompt.npz）
 * - 同时为云端 Breeze TTS 2.6 提供自然中文语气指令（breezeInstruct），实现 0-Token 自动情绪表演
 */
export const TTS_REF_PROFILES = Object.freeze({
  default: {
    label: '日常保底',
    valence: 0.0,
    arousal: 0.25,
    unfinished: 0.1,
    regex: null,
    breezeInstruct: '语气自然松弛、像平时随口聊天的日常口语，语速适中',
  },
  happy_smug: {
    label: '开心得意',
    valence: 0.7,
    arousal: 0.65,
    unfinished: 0.05,
    regex: /(?:哈哈|嘻嘻|嘿嘿|太棒|厉害|绝了|太爽|得意|可造之才|冲啊|赢麻|牛逼|好耶)/,
    breezeInstruct: '语气开心得意、俏皮有活力，带着明显笑意，语速偏轻快',
  },
  happy_praise: {
    label: '开心夸夸',
    valence: 0.65,
    arousal: 0.5,
    unfinished: 0.1,
    regex: /(?:真棒|辛苦|夸夸|加油|乖啦|不错|棒棒|吃饭|好吃|谢谢|太好了)/,
    breezeInstruct: '语气温暖明快、真诚夸赞，声音里带着甜甜的笑意',
  },
  tsundere_care: {
    label: '傲娇关切',
    valence: 0.25,
    arousal: 0.45,
    unfinished: 0.45,
    regex: /(?:哼|才不是|毕竟|笨蛋|别熬夜|早点睡|照顾|晕倒|担心|良苦用心|记得|别忘)/,
    breezeInstruct: '语气傲娇嘴硬、微微带点嗔怪，但底色藏着关心和柔软',
  },
  coquettish_pamper: {
    label: '撒娇要哄',
    valence: 0.45,
    arousal: 0.45,
    unfinished: 0.2,
    regex: /(?:嘛|按摩|陪我|哄哄|抱抱|合理吗|贴贴|人家|求你|给我|想要)/,
    breezeInstruct: '语气软萌撒娇、尾音微微拉长上扬，亲昵黏人',
  },
  coquettish_shy: {
    label: '害羞温柔',
    valence: 0.8,
    arousal: 0.35,
    unfinished: 0.15,
    regex: /(?:害羞|喜欢|爱你|包容|温柔|暖暖|感动|可爱|想你|么么|脸红)/,
    breezeInstruct: '语气温柔害羞、声线轻软细腻，语速稍慢，带着一点不好意思',
  },
  aggrieved_rant: {
    label: '委屈闹脾气',
    valence: -0.65,
    arousal: 0.7,
    unfinished: 0.35,
    regex: /(?:混蛋|讨厌|气死|过分|生气|糊弄|听好了|烦死|不理你|破防)/,
    breezeInstruct: '语气气鼓鼓地吐槽闹小脾气，语速稍快，带点委屈和不服气',
  },
  aggrieved_anxious: {
    label: '委屈着急',
    valence: -0.4,
    arousal: 0.6,
    unfinished: 0.6,
    regex: /(?:怎么嘛|明明|着急|差一点|怎么办|委屈|难过|呜|急死|焦虑)/,
    breezeInstruct: '语气委屈焦急、微微带着哭腔或急促感，想向对方倾诉',
  },
  sleepy_tipsy: {
    label: '微醺慵懒',
    valence: 0.1,
    arousal: 0.12,
    unfinished: 0.1,
    regex: /(?:困|睡觉|晚安|好累|迷糊|清醒|晕乎|躺平|熬夜|哈欠|喝多)/,
    breezeInstruct: '语气困倦慵懒、轻声慢语、尾音绵软放松，像快睡着了一样',
  },
  sleepy_bored: {
    label: '无聊懒洋洋',
    valence: -0.1,
    arousal: 0.1,
    unfinished: 0.1,
    regex: /(?:无聊|好闲|懒得|算了|发呆|摸鱼|提不起劲|不想动)/,
    breezeInstruct: '语气懒洋洋的、拖着一点小尾音，百无聊赖但很自然',
  },
  teasing_wake: {
    label: '嘴硬调侃',
    valence: 0.3,
    arousal: 0.7,
    unfinished: 0.1,
    regex: /(?:杂鱼|起床|懒虫|睡懒觉|醒醒|快起来|太菜|活该|笑死)/,
    breezeInstruct: '语气调侃促狭、元气十足、故意逗人玩，节奏干脆利落',
  },
  teasing_smug: {
    label: '坏笑威胁',
    valence: 0.35,
    arousal: 0.55,
    unfinished: 0.15,
    regex: /(?:诶|秘密|别让别人知道|黑历史|抓到|威胁|坏笑|把柄|小样)/,
    breezeInstruct: '语气神秘兮兮带着坏笑和得意，像抓到对方小把柄一样压低一点声线',
  },
  flustered_panic: {
    label: '慌张认怂',
    valence: -0.25,
    arousal: 0.8,
    unfinished: 0.4,
    regex: /(?:那个|不好意思|走神|我错了|救命|别呀|吓死|对不起|抱歉|完蛋|糟了)/,
    breezeInstruct: '语气有点慌张局促、语速偏快、带着小声认怂和心虚',
  },
  sulky_jealous: {
    label: '嫌弃吃醋',
    valence: -0.55,
    arousal: 0.45,
    unfinished: 0.3,
    regex: /(?:差劲|鬼混|吃醋|跟谁|无语|嫌弃|呵|白眼|滚|随便你)/,
    breezeInstruct: '语气闷闷的带着一点吃醋和嫌弃，表面冷淡其实在意',
  },
})

/** Breeze TTS 2 / 2.6 支持的内联非语言声学事件（中文方括号 / 英文圆括号） */
const BREEZE_VOCAL_EVENT_RE = /(?:\[(?:笑|轻笑|大笑|窃笑|叹气|咳嗽|清嗓子|低语|抽泣|哽咽|打哈欠|哈欠|哼)\]|(?:\((?:laugh|laughs|chuckle|sigh|sighs|cough|coughs|clears throat|whisper|whispers|yawn)\)))/gi

export function stripVocalEventsForLocal(text = '') {
  return String(text || '')
    .replace(BREEZE_VOCAL_EVENT_RE, '')
    .replace(/[，,]{2,}/g, '，')
    .replace(/^[，,、。.!！?？\s]+/, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export function cleanTextForTts(raw, { maxChars = 100, keepVocalEvents = true } = {}) {
  let s = String(raw || '')
  // 去掉内部控制标签与代码块、链接（兼容 ‹split› / <split> / [split] 变体）
  s = s.replace(/(?:‹split›|<split>|\[split\])/gi, '，')
  s = s.replace(/\[(?:SILENCE|SKIP|图片|表情|动画表情|语音|转发消息)\]/gi, ' ')
  s = s.replace(/```[\s\S]*?```/g, ' ')
  s = s.replace(/`([^`]+)`/g, '$1')
  s = s.replace(/https?:\/\/\S+/gi, ' ')
  // 去掉动作舞台提示（如 *摸头*）与 Markdown 装饰符号
  s = s.replace(/[*_~#>]+/g, '')
  // 若不需要保留 Breeze 声学事件（如本机离线兜底），提前剥离避免被直白念出
  if (!keepVocalEvents) {
    s = s.replace(BREEZE_VOCAL_EVENT_RE, '')
  }
  // 去掉 Emoji / 颜文字常见扩展符号（保留中英文、数字、常见标点及合法声学标签）
  s = s.replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE00}-\u{FE0F}\u{200D}]/gu, '')
  // 合并空白与重复标点
  s = s.replace(/\r?\n+/g, '，')
  s = s.replace(/\s+/g, ' ').trim()
  s = s.replace(/[，,]{2,}/g, '，').replace(/^[，,、。.!！?？\s]+/, '').trim()
  const baseLimit = Math.max(12, Math.min(300, Number(maxChars) || 100))
  // 纯英文或英文占比高时，按语音时长适当放宽字符上限，避免长英文句在半句被截断
  const asciiCount = (s.match(/[A-Za-z0-9\s]/g) || []).length
  const limit = asciiCount > s.length * 0.6 ? Math.min(280, Math.round(baseLimit * 1.8)) : baseLimit
  if (s.length > limit) {
    // 尽量在标点或空格处截断，避免把 [叹气] 这类方括号标签从中间截断
    let cut = s.slice(0, limit)
    const openBracket = cut.lastIndexOf('[')
    const closeBracket = cut.lastIndexOf(']')
    if (openBracket > closeBracket) cut = cut.slice(0, openBracket)
    const openParen = cut.lastIndexOf('(')
    const closeParen = cut.lastIndexOf(')')
    if (openParen > closeParen) cut = cut.slice(0, openParen)
    const lastPunct = Math.max(cut.lastIndexOf('。'), cut.lastIndexOf('！'), cut.lastIndexOf('？'), cut.lastIndexOf('，'), cut.lastIndexOf('!'), cut.lastIndexOf('?'), cut.lastIndexOf('.'), cut.lastIndexOf(','))
    const lastSpace = asciiCount > s.length * 0.6 ? cut.lastIndexOf(' ') : -1
    const splitAt = lastPunct >= Math.floor(limit * 0.5) ? lastPunct + 1 : (lastSpace >= Math.floor(limit * 0.5) ? lastSpace : -1)
    s = (splitAt > 0 ? cut.slice(0, splitAt) : cut).trim()
  }
  return s
}

function readDecayedEmotion(store, nowMs) {
  if (!store || typeof store.getKv !== 'function') {
    return { valence: 0, arousal: 0.2, unfinished: 0 }
  }
  try {
    const saved = store.getKv(EMOTION_KV_KEY, null)
    if (!saved || typeof saved !== 'object') {
      return { valence: 0, arousal: 0.2, unfinished: 0 }
    }
    const updatedAt = Number(saved.updatedAt) || nowMs
    const elapsed = Math.max(0, nowMs - updatedAt)
    const valence = (Number(saved.valence) || 0) * Math.pow(0.5, elapsed / EMOTION_HALF_LIFE_MS.valence)
    const arousal = Math.max(0.05, (Number(saved.arousal) || 0.15) * Math.pow(0.5, elapsed / EMOTION_HALF_LIFE_MS.arousal))
    const unfinished = (Number(saved.unfinished) || 0) * Math.pow(0.5, elapsed / EMOTION_HALF_LIFE_MS.unfinished)
    return { valence, arousal, unfinished }
  } catch {
    return { valence: 0, arousal: 0.2, unfinished: 0 }
  }
}

/**
 * 将三维情绪态 (valence, arousal, unfinished) 映射为 8 维解耦情感向量（兼容 IndexTTS 2.5 / CosyVoice / Qwen3-TTS）
 * 顺序：[happy, angry, sad, afraid, disgusted, melancholic, surprised, calm]
 */
export function buildEmotionVector8(emotion = null, text = '') {
  const v = Number(emotion?.valence ?? 0)
  const a = Number(emotion?.arousal ?? 0.25)
  const u = Number(emotion?.unfinished ?? 0)
  const raw = String(text || '')
  const vec = {
    happy: Math.max(0, Math.min(1, Math.max(0, v * 0.85) + (/(?:哈哈|开心|太棒|好耶)/.test(raw) ? 0.2 : 0))),
    angry: Math.max(0, Math.min(1, v < -0.25 && a > 0.5 ? Math.abs(v) * a : (/(?:气死|讨厌|过分)/.test(raw) ? 0.55 : 0))),
    sad: Math.max(0, Math.min(1, v < -0.2 && a <= 0.55 ? Math.abs(v) * 0.8 : (/(?:难过|委屈|哭)/.test(raw) ? 0.55 : 0))),
    afraid: Math.max(0, Math.min(1, /(?:吓死|害怕|救命|糟了)/.test(raw) ? 0.5 : 0)),
    disgusted: Math.max(0, Math.min(1, /(?:无语|嫌弃|恶心)/.test(raw) ? 0.45 : 0)),
    melancholic: Math.max(0, Math.min(1, u * 0.5 + (v < 0 && a < 0.3 ? 0.35 : 0))),
    surprised: Math.max(0, Math.min(1, a > 0.65 && /[!?！？]/.test(raw) ? 0.55 : (/(?:哇|居然|竟然|天哪)/.test(raw) ? 0.5 : 0))),
    calm: Math.max(0.1, Math.min(1, 1 - Math.abs(v) * 0.5 - a * 0.45)),
  }
  const ordered = [vec.happy, vec.angry, vec.sad, vec.afraid, vec.disgusted, vec.melancholic, vec.surprised, vec.calm]
    .map((x) => Number(x.toFixed(3)))
  return { named: vec, array: ordered }
}

export class TtsEngine {
  constructor({ store, fetcher = globalThis.fetch, logger = console, now = () => Date.now() }) {
    this.store = store
    this.fetcher = fetcher
    this.logger = logger
    this.now = now
    this._queue = Promise.resolve()
    this._healthCache = { at: 0, data: null }
    this._refsCache = { at: 0, refs: ['default'] }
    this._refUsage = new Map() // refId -> { uses: number, updatedAt: number }
    this._breezeCooldownUntil = 0
    this._breezeLastError = ''
    this._cloudCooldownUntil = 0
    this._cloudLastError = ''
    this._breezeKeyFileCache = { path: '', mtimeMs: -1, value: '' }
  }

  _cfg() {
    return this.store.getSettings().tts || {}
  }

  apiBase() {
    return String(this._cfg().api_base || 'http://127.0.0.1:9880').trim().replace(/\/+$/, '')
  }

  _readBreezeApiKey(cfg = null) {
    const c = cfg || this._cfg()
    const direct = String(c.breeze_api_key || process.env.BREEZE_API_KEY || '').trim()
    if (direct) return direct
    const dataDir = this.store?.dataDir || ''
    const rootDir = this.store?.rootDataDir || ''
    for (const dir of [dataDir, rootDir]) {
      if (!dir) continue
      const fp = join(dir, '.secrets', 'breeze-api-key.txt')
      try {
        const st = statSync(fp)
        if (this._breezeKeyFileCache.path === fp && this._breezeKeyFileCache.mtimeMs === st.mtimeMs) {
          if (this._breezeKeyFileCache.value) return this._breezeKeyFileCache.value
        }
        const val = readFileSync(fp, 'utf8').trim()
        this._breezeKeyFileCache = { path: fp, mtimeMs: st.mtimeMs, value: val }
        if (val) return val
      } catch {}
    }
    return ''
  }

  _breezeConfig() {
    const cfg = this._cfg()
    const enabled = cfg.breeze_enabled === true
    const apiBase = String(cfg.breeze_api_base || 'https://api.breeze.blue').trim().replace(/\/+$/, '')
    const modelId = String(cfg.breeze_model_id || 'breeze-tts-2.6').trim()
    const rawVoiceId = String(cfg.breeze_voice_id || '').trim()
    const rawPool = Array.isArray(cfg.breeze_voice_pool) ? cfg.breeze_voice_pool : []
    let voicePool = rawPool
      .map(item => ({
        voice_id: String(item?.voice_id || item?.voiceId || '').trim(),
        weight: Math.max(0.01, Number(item?.weight) || 1),
        label: String(item?.label || '').trim().slice(0, 24),
        instructions: String(item?.instructions || '').trim().slice(0, 180),
      }))
      .filter(item => item.voice_id)
    if (!voicePool.length && rawVoiceId) {
      const ids = rawVoiceId.split(/[,，;\n]+/).map(s => s.trim()).filter(Boolean)
      voicePool = ids.map(id => ({ voice_id: id, weight: 1, label: '', instructions: '' }))
    }
    const voiceId = voicePool[0]?.voice_id || ''
    const apiKey = enabled ? this._readBreezeApiKey(cfg) : ''
    const timeoutMs = Math.max(5000, Math.min(60000, Number(cfg.breeze_timeout_ms) || 20000))
    const fallbackLocal = cfg.breeze_fallback_local !== false
    const autoInstructions = cfg.breeze_auto_instructions !== false
    const defaultInstructions = String(cfg.breeze_default_instructions || '').trim().slice(0, 180)
    return {
      enabled,
      ready: Boolean(enabled && apiBase && voiceId && apiKey),
      apiBase,
      modelId,
      voiceId,
      voicePool,
      apiKey,
      timeoutMs,
      fallbackLocal,
      autoInstructions,
      defaultInstructions,
    }
  }

  _pickBreezeVoice(breeze, rng = Math.random) {
    const pool = Array.isArray(breeze?.voicePool) ? breeze.voicePool : []
    if (!pool.length) {
      return { voice_id: breeze?.voiceId || '', label: '', instructions: '' }
    }
    if (pool.length === 1) return pool[0]
    const total = pool.reduce((sum, x) => sum + (Number(x.weight) > 0 ? Number(x.weight) : 1), 0)
    let r = (typeof rng === 'function' ? rng() : Math.random()) * total
    for (const item of pool) {
      const w = Number(item.weight) > 0 ? Number(item.weight) : 1
      if (r < w) return item
      r -= w
    }
    return pool[pool.length - 1]
  }

  /**
   * 为 Breeze TTS 2.6 构建最终语气指令（instructions）：
   * - 优先使用调用方显式传入的 instructions（模型调用 dafeiyu_voice 或面板试听）
   * - 未显式指定且开启 breeze_auto_instructions 时，0-Token 按三维情绪 + 文本特征自动选择贴合语境的语气指令
   * - 若配置了 breeze_default_instructions，则作为声线/风格底色融合
   */
  resolveBreezeInstructions({ text = '', emotion = null, instructions = null, breeze = null } = {}) {
    const b = breeze || this._breezeConfig()
    const explicit = String(instructions || '').trim().slice(0, 200)
    const baseStyle = b.defaultInstructions || ''
    if (explicit) {
      const merged = baseStyle && !explicit.includes(baseStyle) ? `${baseStyle}；${explicit}` : explicit
      return { instructions: merged.slice(0, 240), profileId: 'explicit' }
    }
    if (!b.autoInstructions) {
      return { instructions: baseStyle, profileId: baseStyle ? 'default_base' : '' }
    }
    const allIds = Object.keys(TTS_REF_PROFILES)
    const pickedId = this.selectRef({ text, emotion, availableRefs: allIds })
    const prof = TTS_REF_PROFILES[pickedId] || TTS_REF_PROFILES.default
    const parts = []
    if (baseStyle) parts.push(baseStyle)
    if (prof.breezeInstruct) parts.push(prof.breezeInstruct)
    const raw = String(text || '')
    if (/(?:\.{2,}|……)/.test(raw) && !/稍慢|慢语/.test(prof.breezeInstruct || '')) {
      parts.push('停顿自然、语速略放缓')
    } else if (/[?？]/.test(raw) && !/上扬/.test(prof.breezeInstruct || '')) {
      parts.push('句尾自然带一点询问上扬感')
    }
    return {
      instructions: parts.join('；').slice(0, 240),
      profileId: pickedId,
    }
  }

  async listRefs({ force = false } = {}) {
    const base = this.apiBase()
    if (!force && (this.now() - this._refsCache.at) < 60000 && this._refsCache.refs.length > 0) {
      return this._refsCache.refs
    }
    try {
      const res = await this.fetcher(`${base}/refs`, { signal: AbortSignal.timeout(2500) })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const json = await res.json().catch(() => ({}))
      const refs = Array.isArray(json?.refs) && json.refs.length > 0
        ? json.refs.map((r) => String(r).trim()).filter(Boolean)
        : ['default']
      this._refsCache = { at: this.now(), refs }
      return refs
    } catch {
      return this._refsCache.refs.length > 0 ? this._refsCache.refs : ['default']
    }
  }

  _decayedUses(refId, nowMs) {
    const rec = this._refUsage.get(refId)
    if (!rec) return 0
    const elapsed = Math.max(0, nowMs - rec.updatedAt)
    return rec.uses * Math.pow(0.5, elapsed / USE_DECAY_HALF_LIFE_MS)
  }

  _recordUse(refId, nowMs) {
    const cur = this._decayedUses(refId, nowMs)
    this._refUsage.set(refId, { uses: cur + 1, updatedAt: nowMs })
  }

  /**
   * S11 多参考音色评分选择器：score - uses * 0.1
   */
  selectRef({ text = '', emotion = null, availableRefs = null } = {}) {
    const refs = Array.isArray(availableRefs) && availableRefs.length > 0 ? availableRefs : this._refsCache.refs
    if (!refs || refs.length <= 1) return refs?.[0] || 'default'

    const nowMs = this.now()
    const emo = emotion && typeof emotion === 'object'
      ? {
          valence: Number(emotion.valence) || 0,
          arousal: Number(emotion.arousal) || 0.2,
          unfinished: Number(emotion.unfinished) || 0,
        }
      : readDecayedEmotion(this.store, nowMs)

    const rawText = String(text || '')
    const hasExclaim = /[!！]/.test(rawText)
    const hasSoftEnd = /(?:[~～]|嘛|啦|呀|呢|哦|呜)/.test(rawText)
    const hasEllipsis = /(?:\.{2,}|……)/.test(rawText)

    let bestRef = refs[0]
    let bestScore = -Infinity

    for (const refId of refs) {
      const profile = TTS_REF_PROFILES[refId] || TTS_REF_PROFILES.default
      const dv = (emo.valence - profile.valence) * 1.0
      const da = (emo.arousal - profile.arousal) * 0.9
      const du = (emo.unfinished - (profile.unfinished ?? 0.1)) * 0.35
      const dist = Math.sqrt(dv * dv + da * da + du * du)
      let score = 1.2 - dist

      if (profile.regex && profile.regex.test(rawText)) {
        score += 0.3
      }
      if (hasExclaim && profile.arousal >= 0.55) {
        score += 0.12
      }
      if (hasSoftEnd && (refId.startsWith('coquettish') || refId.startsWith('happy'))) {
        score += 0.12
      }
      if (hasEllipsis && (refId.startsWith('sleepy') || refId.startsWith('aggrieved'))) {
        score += 0.12
      }

      const uses = this._decayedUses(refId, nowMs)
      score -= uses * 0.1

      if (score > bestScore) {
        bestScore = score
        bestRef = refId
      }
    }

    return bestRef
  }

  async health({ force = false } = {}) {
    const cfg = this._cfg()
    const base = this.apiBase()
    const breeze = this._breezeConfig()
    const fullSettings = this.store?.getSettings?.() || {}
    const unifiedCloud = fullSettings?.cloud_apis?.tts?.enabled === true
      ? resolveCloudServiceConfig('tts', fullSettings)
      : null
    const cloudReady = Boolean(unifiedCloud && unifiedCloud.mode === 'cloud' && unifiedCloud.baseUrl)
    const activeProvider = cloudReady
      ? `${unifiedCloud.provider || 'cloud'}/${unifiedCloud.model || 'tts'}`
      : (breeze.ready ? breeze.modelId : 'local')
    if (!force && this._healthCache.data && (this.now() - this._healthCache.at) < 15000) {
      return this._healthCache.data
    }
    try {
      const res = await this.fetcher(`${base}/health`, { signal: AbortSignal.timeout(3000) })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const json = await res.json().catch(() => ({}))
      if (Array.isArray(json?.refs) && json.refs.length > 0) {
        this._refsCache = { at: this.now(), refs: json.refs.map((r) => String(r).trim()).filter(Boolean) }
      }
      const data = {
        ok: json?.status === 'ok' || breeze.ready || cloudReady,
        enabled: cfg.enabled !== false,
        provider: activeProvider,
        cloud_tts_enabled: cloudReady,
        cloud_cooldown_sec: Math.max(0, Math.ceil((this._cloudCooldownUntil - this.now()) / 1000)),
        breeze_enabled: breeze.ready,
        breeze_model_id: breeze.ready ? breeze.modelId : '',
        breeze_cooldown_sec: Math.max(0, Math.ceil((this._breezeCooldownUntil - this.now()) / 1000)),
        api_base: base,
        sample_rate: (cloudReady || breeze.ready) ? 24000 : Number(json?.sample_rate || 32000),
        status: (cloudReady || breeze.ready) ? 'ok' : (json?.status || 'unknown'),
        local_status: json?.status || 'unknown',
        refs: this._refsCache.refs,
      }
      this._healthCache = { at: this.now(), data }
      return data
    } catch (err) {
      const data = {
        ok: breeze.ready || cloudReady,
        enabled: cfg.enabled !== false,
        provider: activeProvider,
        cloud_tts_enabled: cloudReady,
        cloud_cooldown_sec: Math.max(0, Math.ceil((this._cloudCooldownUntil - this.now()) / 1000)),
        breeze_enabled: breeze.ready,
        breeze_model_id: breeze.ready ? breeze.modelId : '',
        breeze_cooldown_sec: Math.max(0, Math.ceil((this._breezeCooldownUntil - this.now()) / 1000)),
        api_base: base,
        sample_rate: (cloudReady || breeze.ready) ? 24000 : 0,
        status: (cloudReady || breeze.ready) ? 'ok' : 'offline',
        local_status: 'offline',
        error: String(err?.message || err),
      }
      this._healthCache = { at: this.now(), data }
      return data
    }
  }

  /** 给 16-bit PCM WAV 首尾追加静音填充（含 5ms 淡入淡出防爆音），防止 QQ/NTQQ 转 SILK 播放吞头尾字 */
  _padWavSilence(bytes, padSec = 0.5) {
    const sec = Math.max(0, Math.min(2.0, Number(padSec) || 0))
    if (sec <= 0 || !bytes || bytes.length < 44 || bytes.subarray(0, 4).toString('ascii') !== 'RIFF') {
      return bytes
    }
    const audioFormat = bytes.readUInt16LE(20)
    const numChannels = bytes.readUInt16LE(22) || 1
    const sampleRate = bytes.readUInt32LE(24) || 24000
    const bitsPerSample = bytes.readUInt16LE(34) || 16
    if (audioFormat !== 1 || bitsPerSample !== 16) return bytes

    let dataStart = 44
    let dataSize = bytes.length - 44
    if (bytes.subarray(36, 40).toString('ascii') === 'data') {
      dataSize = Math.min(bytes.readUInt32LE(40), bytes.length - 44)
    } else {
      let off = 12
      while (off + 8 <= bytes.length) {
        const id = bytes.subarray(off, off + 4).toString('ascii')
        const sz = bytes.readUInt32LE(off + 4)
        if (id === 'data') {
          dataStart = off + 8
          dataSize = Math.min(sz, bytes.length - dataStart)
          break
        }
        off += 8 + sz + (sz % 2)
      }
    }
    if (dataSize <= 0) return bytes

    const blockAlign = numChannels * (bitsPerSample / 8)
    const pcm = Buffer.from(bytes.subarray(dataStart, dataStart + dataSize))
    const totalFrames = Math.floor(pcm.length / blockAlign)
    const fadeFrames = Math.min(Math.round(sampleRate * 0.005), Math.floor(totalFrames / 4))
    if (fadeFrames > 1) {
      for (let i = 0; i < fadeFrames; i++) {
        const g = i / fadeFrames
        for (let ch = 0; ch < numChannels; ch++) {
          const headOff = (i * numChannels + ch) * 2
          pcm.writeInt16LE(Math.round(pcm.readInt16LE(headOff) * g), headOff)
          const tailFrame = totalFrames - 1 - i
          const tailOff = (tailFrame * numChannels + ch) * 2
          pcm.writeInt16LE(Math.round(pcm.readInt16LE(tailOff) * g), tailOff)
        }
      }
    }

    const padBytesLen = Math.round(sec * sampleRate) * blockAlign
    const padBuf = Buffer.alloc(padBytesLen)
    const newDataSize = pcm.length + padBytesLen * 2
    const header = Buffer.alloc(44)
    header.write('RIFF', 0, 'ascii')
    header.writeUInt32LE(36 + newDataSize, 4)
    header.write('WAVE', 8, 'ascii')
    header.write('fmt ', 12, 'ascii')
    header.writeUInt32LE(16, 16)
    header.writeUInt16LE(1, 20)
    header.writeUInt16LE(numChannels, 22)
    header.writeUInt32LE(sampleRate, 24)
    header.writeUInt32LE(sampleRate * blockAlign, 28)
    header.writeUInt16LE(blockAlign, 32)
    header.writeUInt16LE(bitsPerSample, 34)
    header.write('data', 36, 'ascii')
    header.writeUInt32LE(newDataSize, 40)
    return Buffer.concat([header, padBuf, pcm, padBuf])
  }

  /** 检测 16-bit PCM WAV 能量与有效语音占比（支持 RIFF chunk 遍历与多声道，0ms 无外部进程） */
  _inspectWav(bytes) {
    if (!bytes || bytes.length < 64 || bytes.subarray(0, 4).toString('ascii') !== 'RIFF') {
      return { valid: false, reason: '非有效 WAV' }
    }
    const numChannels = Math.max(1, Math.min(8, bytes.readUInt16LE(22) || 1))
    const headerSr = bytes.readUInt32LE(24)
    const sampleRate = (headerSr >= 8000 && headerSr <= 96000) ? headerSr : 32000
    let pcmStart = 44
    let pcmBytes = bytes.length - 44
    // 按 RIFF chunk 链表准确查找 data chunk，避免 metadata 中的 "data" 字符串误匹配
    let off = 12
    while (off + 8 <= bytes.length) {
      const id = bytes.subarray(off, off + 4).toString('ascii')
      const sz = bytes.readUInt32LE(off + 4)
      if (id === 'data') {
        pcmStart = off + 8
        pcmBytes = Math.min(sz > 0 ? sz : (bytes.length - pcmStart), bytes.length - pcmStart)
        break
      }
      const next = off + 8 + sz + (sz % 2)
      if (next <= off) break
      off = next
    }
    const frameBytes = 2 * numChannels
    const frameCount = Math.floor(pcmBytes / frameBytes)
    if (frameCount <= 0) return { valid: false, reason: '空音频数据' }
    const durationSec = Number((frameCount / sampleRate).toFixed(2))
    let sumSq = 0
    let activeWindows = 0
    let totalWindows = 0
    const winActive = []
    const winSize = Math.max(160, Math.round(sampleRate * 0.05)) // 50ms 窗口
    for (let i = 0; i < frameCount; i += winSize) {
      const end = Math.min(frameCount, i + winSize)
      let wSq = 0
      for (let j = i; j < end; j++) {
        let mono = 0
        for (let ch = 0; ch < numChannels; ch++) {
          mono += bytes.readInt16LE(pcmStart + j * frameBytes + ch * 2) / 32768
        }
        mono /= numChannels
        const sq = mono * mono
        sumSq += sq
        wSq += sq
      }
      const wRms = Math.sqrt(wSq / Math.max(1, end - i))
      const isAct = wRms > 0.01 // > -40 dBFS
      if (isAct) activeWindows++
      winActive.push(isAct)
      totalWindows++
    }
    // 剔除首尾默认 0.5s 静音填充后，检测中间连续静音空洞
    const padWin = durationSec > 1.8 ? 10 : 0
    let maxSilRun = 0
    let curSilRun = 0
    for (let k = padWin; k < winActive.length - padWin; k++) {
      if (!winActive[k]) {
        curSilRun++
        if (curSilRun > maxSilRun) maxSilRun = curSilRun
      } else {
        curSilRun = 0
      }
    }
    const maxSilentRunSec = Number((maxSilRun * 0.05).toFixed(2))
    const rms = Math.sqrt(sumSq / frameCount)
    const nonSilentRatio = activeWindows / Math.max(1, totalWindows)
    const silent = rms < 0.012 || nonSilentRatio < 0.22
    return { valid: true, sampleRate, numChannels, durationSec, rms: Number(rms.toFixed(4)), nonSilentRatio: Number(nonSilentRatio.toFixed(2)), maxSilentRunSec, silent }
  }

  async _synthesizeBreeze(clean, { breeze, maxReasonableSec, spokenLen, instructions = null }) {
    const nowMs = this.now()
    if (this._breezeCooldownUntil > nowMs) {
      const leftSec = Math.ceil((this._breezeCooldownUntil - nowMs) / 1000)
      return { ok: false, reason: `Breeze 冷却中(${leftSec}s: ${this._breezeLastError || '上次异常'})` }
    }
    const url = `${breeze.apiBase}/v1/text-to-speech/${encodeURIComponent(breeze.voiceId)}?output_format=wav_24000`
    const body = {
      text: clean,
      model_id: breeze.modelId,
      language_code: 'zh',
    }
    if (instructions && String(instructions).trim()) {
      body.instructions = String(instructions).trim()
    }
    try {
      const res = await this.fetcher(url, {
        method: 'POST',
        headers: {
          'xi-api-key': breeze.apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(breeze.timeoutMs),
      })
      if (!res.ok) {
        const msg = await res.text().catch(() => '')
        const reason = `Breeze HTTP ${res.status}${msg ? `: ${msg.slice(0, 120)}` : ''}`
        // 余额不足(402)或鉴权失败(401/403)冷却 5 分钟；限流(429)冷却 60 秒，避免每条消息白等
        if (res.status === 402 || res.status === 401 || res.status === 403) {
          this._breezeCooldownUntil = this.now() + 300000
          this._breezeLastError = reason
        } else if (res.status === 429) {
          this._breezeCooldownUntil = this.now() + 60000
          this._breezeLastError = reason
        }
        return { ok: false, reason }
      }
      const bytes = Buffer.from(await res.arrayBuffer())
      const stats = this._inspectWav(bytes)
      if (!stats.valid) return { ok: false, reason: `Breeze 返回无效 WAV(${stats.reason})` }
      if (stats.silent) {
        return { ok: false, reason: `Breeze 返回静音音频(rms=${stats.rms}, active=${stats.nonSilentRatio})` }
      }
      if (stats.durationSec > maxReasonableSec * 1.6) {
        return { ok: false, reason: `Breeze 音频异常拖长(${stats.durationSec}s，文本 ${spokenLen} 字)` }
      }
      const padSec = Number(this._cfg().breeze_pad_sec ?? process.env.TTS_PAD_SEC ?? 0.5)
      const paddedBytes = padSec > 0 ? this._padWavSilence(bytes, padSec) : bytes
      const paddedStats = padSec > 0
        ? { ...stats, durationSec: Number((stats.durationSec + padSec * 2).toFixed(2)) }
        : stats
      this._breezeCooldownUntil = 0
      this._breezeLastError = ''
      return { ok: true, bytes: paddedBytes, stats: paddedStats, provider: breeze.modelId }
    } catch (err) {
      return { ok: false, reason: `Breeze 请求异常: ${err?.message || err}` }
    }
  }

  /**
   * 统一云端多 Provider 情感 TTS（支持 Fish-Speech S2 / IndexTTS 2.5 / CosyVoice 3 / Qwen3-TTS / OpenAI-compat）
   * 通过 settings.cloud_apis.tts 统一配置，失败时自动无缝回退 Breeze 或本机 TTS。
   */
  async _synthesizeCloudProvider(clean, { cloudCfg, instructions = '', emotionVec = null, maxReasonableSec = 30, spokenLen = 10 } = {}) {
    const nowMs = this.now()
    if (this._cloudCooldownUntil > nowMs) {
      const leftSec = Math.ceil((this._cloudCooldownUntil - nowMs) / 1000)
      return { ok: false, reason: `CloudTTS 冷却中(${leftSec}s: ${this._cloudLastError || '上次异常'})` }
    }
    const provider = String(cloudCfg.provider || 'openai_compat').toLowerCase()
    const base = String(cloudCfg.baseUrl || '').trim().replace(/\/+$/, '')
    try { assertSafeProviderUrl(base) } catch (err) { return { ok: false, reason: `CloudTTS URL 非法: ${err?.message || err}` } }
    const headers = { 'Content-Type': 'application/json' }
    if (cloudCfg.apiKey) headers.Authorization = `Bearer ${cloudCfg.apiKey}`

    let url = base
    if (/\/(?:audio\/speech|tts)$/i.test(base)) {
      url = base
    } else if (/\/v1$/i.test(base)) {
      url = provider === 'fish_speech' ? `${base}/tts` : `${base}/audio/speech`
    } else {
      url = provider === 'fish_speech' ? `${base}/v1/tts` : `${base}/v1/audio/speech`
    }

    let body
    if (provider === 'fish_speech') {
      body = {
        text: clean,
        reference_id: cloudCfg.voice || undefined,
        format: 'wav',
        model: cloudCfg.model || 'speech-2',
      }
    } else if (provider === 'indextts') {
      body = {
        model: cloudCfg.model || 'indextts-2.5',
        input: clean,
        voice: cloudCfg.voice || 'default',
        emo_vector: emotionVec?.array || [0, 0, 0, 0, 0, 0, 0, 0.8],
        response_format: 'wav',
      }
    } else {
      // cosyvoice3 / qwen3_tts / openai_compat
      body = {
        model: cloudCfg.model || 'cosyvoice-v3',
        input: clean,
        voice: cloudCfg.voice || 'default',
        instructions: instructions || undefined,
        response_format: 'wav',
      }
    }

    try {
      const res = await this.fetcher(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(25000),
      })
      if (!res.ok) {
        const msg = await res.text().catch(() => '')
        const reason = `CloudTTS(${provider}) HTTP ${res.status}${msg ? `: ${msg.slice(0, 100)}` : ''}`
        if (res.status === 401 || res.status === 402 || res.status === 403) {
          this._cloudCooldownUntil = this.now() + 300000
          this._cloudLastError = reason
        } else if (res.status === 429) {
          this._cloudCooldownUntil = this.now() + 60000
          this._cloudLastError = reason
        }
        return { ok: false, reason }
      }
      const bytes = Buffer.from(await res.arrayBuffer())
      const stats = this._inspectWav(bytes)
      if (!stats.valid) return { ok: false, reason: `CloudTTS(${provider}) 返回无效 WAV(${stats.reason})` }
      if (stats.silent) return { ok: false, reason: `CloudTTS(${provider}) 返回静音音频` }
      if ((stats.maxSilentRunSec || 0) > 1.8) return { ok: false, reason: `CloudTTS(${provider}) 音频含异常长静音(${stats.maxSilentRunSec}s)` }
      if (stats.durationSec > maxReasonableSec * 1.6) {
        return { ok: false, reason: `CloudTTS(${provider}) 音频异常拖长(${stats.durationSec}s/${spokenLen}字)` }
      }
      const padSec = Number(this._cfg().breeze_pad_sec ?? process.env.TTS_PAD_SEC ?? 0.5)
      const paddedBytes = padSec > 0 ? this._padWavSilence(bytes, padSec) : bytes
      const paddedStats = padSec > 0
        ? { ...stats, durationSec: Number((stats.durationSec + padSec * 2).toFixed(2)) }
        : stats
      this._cloudCooldownUntil = 0
      this._cloudLastError = ''
      return { ok: true, bytes: paddedBytes, stats: paddedStats, provider: `${provider}/${cloudCfg.model}` }
    } catch (err) {
      return { ok: false, reason: `CloudTTS(${provider}) 请求异常: ${err?.message || err}` }
    }
  }

  /**
   * 将文本串行合成为 WAV Buffer：
   * 0. 若配置了统一云端多 Provider 情感 TTS（cloud_apis.tts，如 IndexTTS 2.5 / Fish-Speech S2 / CosyVoice 3 / Qwen3-TTS），最先尝试；
   * 1. 其次若启用 Breeze Cloud（breeze-tts-2.6），走云端 24kHz WAV 合成；
   * 2. 云端失败/余额不足/超时或未启用时，自动回退本机离线 /opt/custom-zh-tts（32kHz GPT-SoVITS v2 + S11 情绪参考）
   */
  synthesize(text, { maxChars, timeoutMs = 65000, ref = null, emotion = null, instructions = null } = {}) {
    const run = async () => {
      const cfg = this._cfg()
      const clean = cleanTextForTts(text, { maxChars: maxChars ?? cfg.max_chars ?? 100, keepVocalEvents: true })
      const plainForLen = stripVocalEventsForLocal(clean)
      if (!plainForLen || plainForLen.length < 2) {
        return { ok: false, reason: '清洗后没有可朗读的有效文本' }
      }
      const t0 = this.now()
      // 正常中文口语约 0.2~0.32s/字；超过 max(4.0s, 0.34s/字 + 1.0s) 视为异常拖长/停顿幻觉
      const spokenLen = plainForLen.replace(/[\s，,。.!！?？、~～]/g, '').length
      const maxReasonableSec = Math.max(4.0, spokenLen * 0.34 + 1.0)

      // 0) 统一云端多 Provider 情感 TTS（settings.cloud_apis.tts）
      const fullSettings = this.store?.getSettings?.() || {}
      const unifiedCloud = fullSettings?.cloud_apis?.tts?.enabled === true
        ? resolveCloudServiceConfig('tts', fullSettings)
        : null
      if (unifiedCloud && unifiedCloud.mode === 'cloud' && !ref) {
        const emoState = emotion || readDecayedEmotion(this.store, this.now())
        const emoVec = buildEmotionVector8(emoState, plainForLen)
        const resolvedInst = instructions || this.resolveBreezeInstructions({ text: clean, emotion: emoState, instructions }).instructions || ''
        const cloudRes = await this._synthesizeCloudProvider(plainForLen, {
          cloudCfg: unifiedCloud,
          instructions: resolvedInst,
          emotionVec: emoVec,
          maxReasonableSec,
          spokenLen,
        })
        if (cloudRes.ok) {
          return {
            ok: true,
            bytes: cloudRes.bytes,
            cleanText: plainForLen,
            instructions: resolvedInst,
            emotionVector: emoVec.array,
            ref: cloudRes.provider,
            provider: cloudRes.provider,
            elapsedMs: this.now() - t0,
            durationSec: cloudRes.stats.durationSec,
            size: cloudRes.bytes.length,
          }
        }
        this.logger.warn?.(`[大肥鱼陪伴] 统一云端情感 TTS 失败(${cloudRes.reason})，继续尝试下一顺位`)
      }

      // 1) 优先云端 Breeze TTS 2.6（未强制指定本机 ref 时走云端；支持多音色池按权重随机抽选）
      const breeze = this._breezeConfig()
      if (breeze.ready && !ref) {
        const pickedVoice = this._pickBreezeVoice(breeze)
        const breezeForCall = {
          ...breeze,
          voiceId: pickedVoice.voice_id || breeze.voiceId,
          defaultInstructions: pickedVoice.instructions || breeze.defaultInstructions,
        }
        const resolvedInst = this.resolveBreezeInstructions({ text: clean, emotion, instructions, breeze: breezeForCall })
        const cloud = await this._synthesizeBreeze(clean, {
          breeze: breezeForCall,
          maxReasonableSec,
          spokenLen,
          instructions: resolvedInst.instructions || null,
        })
        if (cloud.ok) {
          if (resolvedInst.profileId && TTS_REF_PROFILES[resolvedInst.profileId]) {
            this._recordUse(resolvedInst.profileId, this.now())
          }
          const elapsedMs = this.now() - t0
          const providerTag = pickedVoice.label ? `${breeze.modelId}/${pickedVoice.label}` : breeze.modelId
          return {
            ok: true,
            bytes: cloud.bytes,
            cleanText: plainForLen,
            rawBreezeText: clean,
            instructions: resolvedInst.instructions || '',
            instructProfile: resolvedInst.profileId || '',
            voiceId: breezeForCall.voiceId,
            voiceLabel: pickedVoice.label || '',
            ref: providerTag,
            provider: providerTag,
            elapsedMs,
            durationSec: cloud.stats.durationSec,
            size: cloud.bytes.length,
          }
        }
        this.logger.warn?.(`[大肥鱼陪伴] 云端 ${breeze.modelId} 合成失败(${cloud.reason})${breeze.fallbackLocal ? '，自动回退本机 custom-zh-tts' : ''}`)
        if (!breeze.fallbackLocal) {
          return { ok: false, reason: cloud.reason }
        }
      }

      // 2) 本机离线 /opt/custom-zh-tts 兜底（剥离 [笑]/[叹气] 等 Breeze 专属声学事件，防止被本机模型直接念出来）
      const localClean = plainForLen
      const base = this.apiBase()
      let chosenRef = ref ? String(ref).trim() : null
      if (!chosenRef && cfg.multi_ref !== false) {
        const availableRefs = await this.listRefs()
        chosenRef = this.selectRef({ text: localClean, emotion, availableRefs })
      }
      const doCall = async (useRef) => {
        const body = useRef && useRef !== 'default' ? { text: localClean, ref: useRef } : { text: localClean }
        const res = await this.fetcher(`${base}/tts`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(Math.max(10000, Number(timeoutMs) || 65000)),
        })
        if (!res.ok) {
          const msg = await res.text().catch(() => '')
          return { ok: false, reason: `TTS 合成失败(HTTP ${res.status}${msg ? `: ${msg.slice(0, 80)}` : ''})` }
        }
        const bytes = Buffer.from(await res.arrayBuffer())
        const stats = this._inspectWav(bytes)
        if (!stats.valid) return { ok: false, reason: `TTS 返回的不是有效 WAV 音频(${stats.reason})` }
        const actualRef = res.headers?.get?.('x-tts-ref') || useRef || 'default'
        return { ok: true, bytes, stats, actualRef }
      }
      try {
        let attempt = await doCall(chosenRef)
        if (!attempt.ok) return attempt
        const isStretched = attempt.stats.durationSec > maxReasonableSec
        const hasBlankGap = (attempt.stats.maxSilentRunSec || 0) > 1.2
        if ((attempt.stats.silent || isStretched || hasBlankGap) && attempt.actualRef !== 'default') {
          this.logger.warn?.(`[大肥鱼陪伴] TTS 音频异常(ref=${attempt.actualRef}, dur=${attempt.stats.durationSec}s/${maxReasonableSec.toFixed(1)}s, maxSil=${attempt.stats.maxSilentRunSec}s, silent=${attempt.stats.silent})，自动回退 default 重试`)
          const retry = await doCall('default')
          const retryBetter = retry.ok && !retry.stats.silent && (
            attempt.stats.silent
            || (retry.stats.durationSec <= maxReasonableSec * 1.35 && (retry.stats.maxSilentRunSec || 0) <= 1.8)
            || retry.stats.durationSec < attempt.stats.durationSec
          )
          if (retryBetter) {
            attempt = retry
          }
        }
        if (attempt.stats.silent) {
          return { ok: false, reason: `TTS 音频静音/有效语音过低(rms=${attempt.stats.rms}, active=${attempt.stats.nonSilentRatio})，已跳过发送` }
        }
        if ((attempt.stats.maxSilentRunSec || 0) > 1.8) {
          return { ok: false, reason: `TTS 音频含异常长静音(${attempt.stats.maxSilentRunSec}s)，已跳过发送` }
        }
        if (attempt.stats.durationSec > maxReasonableSec * 1.35) {
          return { ok: false, reason: `TTS 音频异常拖长(${attempt.stats.durationSec}s，文本仅 ${spokenLen} 字)，已跳过发送` }
        }
        this._recordUse(attempt.actualRef, this.now())
        const elapsedMs = this.now() - t0
        return {
          ok: true,
          bytes: attempt.bytes,
          cleanText: localClean,
          ref: attempt.actualRef,
          provider: 'local',
          elapsedMs,
          durationSec: attempt.stats.durationSec,
          size: attempt.bytes.length,
        }
      } catch (err) {
        return { ok: false, reason: `TTS 请求异常：${err?.message || err}` }
      }
    }
    const task = this._queue.then(run, run)
    this._queue = task.catch(() => {})
    return task
  }
}
