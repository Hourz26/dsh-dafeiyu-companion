/**
 * 本地离线 TTS 语音合成客户端（对接 /opt/custom-zh-tts 32kHz GPT-SoVITS v2 ONNX 服务）
 * - 自动清洗不适合朗读的符号（Emoji、Markdown、URL、‹split› 等）
 * - S11 多参考音色按三维情绪 + 文本特征自动轮换（score - uses * 0.1 防单调）
 * - 串行队列执行合成，防止并发调用导致手机端 CPU 争抢或内存飙升
 * - 支持健康探活缓存、可用音色列表缓存与自定义超时
 */

const EMOTION_KV_KEY = 'emotion_state_v1'
const EMOTION_HALF_LIFE_MS = Object.freeze({
  valence: 3 * 3600 * 1000,
  arousal: 2 * 3600 * 1000,
  unfinished: 12 * 3600 * 1000,
})
const USE_DECAY_HALF_LIFE_MS = 30 * 60 * 1000

/**
 * S11 参考音色画像表：
 * 每个 ref_id 对应 /opt/custom-zh-tts/refs/<ref_id>.npz（default 对应 ref_prompt.npz）
 */
export const TTS_REF_PROFILES = Object.freeze({
  default: {
    label: '日常保底',
    valence: 0.0,
    arousal: 0.25,
    unfinished: 0.1,
    regex: null,
  },
  happy_smug: {
    label: '开心得意',
    valence: 0.7,
    arousal: 0.65,
    unfinished: 0.05,
    regex: /(?:哈哈|嘻嘻|嘿嘿|太棒|厉害|绝了|太爽|得意|可造之才|冲啊|赢麻|牛逼|好耶)/,
  },
  happy_praise: {
    label: '开心夸夸',
    valence: 0.65,
    arousal: 0.5,
    unfinished: 0.1,
    regex: /(?:真棒|辛苦|夸夸|加油|乖啦|不错|棒棒|吃饭|好吃|谢谢|太好了)/,
  },
  tsundere_care: {
    label: '傲娇关切',
    valence: 0.25,
    arousal: 0.45,
    unfinished: 0.45,
    regex: /(?:哼|才不是|毕竟|笨蛋|别熬夜|早点睡|照顾|晕倒|担心|良苦用心|记得|别忘)/,
  },
  coquettish_pamper: {
    label: '撒娇要哄',
    valence: 0.45,
    arousal: 0.45,
    unfinished: 0.2,
    regex: /(?:嘛|按摩|陪我|哄哄|抱抱|合理吗|贴贴|人家|求你|给我|想要)/,
  },
  coquettish_shy: {
    label: '害羞温柔',
    valence: 0.8,
    arousal: 0.35,
    unfinished: 0.15,
    regex: /(?:害羞|喜欢|爱你|包容|温柔|暖暖|感动|可爱|想你|么么|脸红)/,
  },
  aggrieved_rant: {
    label: '委屈闹脾气',
    valence: -0.65,
    arousal: 0.7,
    unfinished: 0.35,
    regex: /(?:混蛋|讨厌|气死|过分|生气|糊弄|听好了|烦死|不理你|破防)/,
  },
  aggrieved_anxious: {
    label: '委屈着急',
    valence: -0.4,
    arousal: 0.6,
    unfinished: 0.6,
    regex: /(?:怎么嘛|明明|着急|差一点|怎么办|委屈|难过|呜|急死|焦虑)/,
  },
  sleepy_tipsy: {
    label: '微醺慵懒',
    valence: 0.1,
    arousal: 0.12,
    unfinished: 0.1,
    regex: /(?:困|睡觉|晚安|好累|迷糊|清醒|晕乎|躺平|熬夜|哈欠|喝多)/,
  },
  sleepy_bored: {
    label: '无聊懒洋洋',
    valence: -0.1,
    arousal: 0.1,
    unfinished: 0.1,
    regex: /(?:无聊|好闲|懒得|算了|发呆|摸鱼|提不起劲|不想动)/,
  },
  teasing_wake: {
    label: '嘴硬调侃',
    valence: 0.3,
    arousal: 0.7,
    unfinished: 0.1,
    regex: /(?:杂鱼|起床|懒虫|睡懒觉|醒醒|快起来|太菜|活该|笑死)/,
  },
  teasing_smug: {
    label: '坏笑威胁',
    valence: 0.35,
    arousal: 0.55,
    unfinished: 0.15,
    regex: /(?:诶|秘密|别让别人知道|黑历史|抓到|威胁|坏笑|把柄|小样)/,
  },
  flustered_panic: {
    label: '慌张认怂',
    valence: -0.25,
    arousal: 0.8,
    unfinished: 0.4,
    regex: /(?:那个|不好意思|走神|我错了|救命|别呀|吓死|对不起|抱歉|完蛋|糟了)/,
  },
  sulky_jealous: {
    label: '嫌弃吃醋',
    valence: -0.55,
    arousal: 0.45,
    unfinished: 0.3,
    regex: /(?:差劲|鬼混|吃醋|跟谁|无语|嫌弃|呵|白眼|滚|随便你)/,
  },
})

export function cleanTextForTts(raw, { maxChars = 100 } = {}) {
  let s = String(raw || '')
  // 去掉内部控制标签与代码块、链接
  s = s.replace(/‹split›/g, '，')
  s = s.replace(/\[(?:SILENCE|SKIP|图片|表情|动画表情|语音|转发消息)\]/gi, ' ')
  s = s.replace(/```[\s\S]*?```/g, ' ')
  s = s.replace(/`([^`]+)`/g, '$1')
  s = s.replace(/https?:\/\/\S+/gi, ' ')
  // 去掉动作舞台提示（如 *摸头*）与 Markdown 装饰符号
  s = s.replace(/[*_~#>]+/g, '')
  // 去掉 Emoji / 颜文字常见扩展符号（保留中英文、数字与常见标点）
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
    // 尽量在标点或空格处截断，听起来更自然
    const cut = s.slice(0, limit)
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
  }

  _cfg() {
    return this.store.getSettings().tts || {}
  }

  apiBase() {
    return String(this._cfg().api_base || 'http://127.0.0.1:9880').trim().replace(/\/+$/, '')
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
        ok: json?.status === 'ok',
        enabled: cfg.enabled !== false,
        api_base: base,
        sample_rate: Number(json?.sample_rate || 32000),
        status: json?.status || 'unknown',
        refs: this._refsCache.refs,
      }
      this._healthCache = { at: this.now(), data }
      return data
    } catch (err) {
      const data = {
        ok: false,
        enabled: cfg.enabled !== false,
        api_base: base,
        sample_rate: 0,
        status: 'offline',
        error: String(err?.message || err),
      }
      this._healthCache = { at: this.now(), data }
      return data
    }
  }

  /** 检测 16-bit PCM WAV 能量与有效语音占比（0ms 无外部进程） */
  _inspectWav(bytes) {
    if (!bytes || bytes.length < 64 || bytes.subarray(0, 4).toString('ascii') !== 'RIFF') {
      return { valid: false, reason: '非有效 WAV' }
    }
    const pcmStart = 44
    const sampleCount = Math.floor((bytes.length - pcmStart) / 2)
    if (sampleCount <= 0) return { valid: false, reason: '空音频数据' }
    const durationSec = Number((sampleCount / 32000).toFixed(2))
    let sumSq = 0
    let activeWindows = 0
    let totalWindows = 0
    const winActive = []
    const winSize = 1600 // 50ms @ 32kHz
    for (let i = 0; i < sampleCount; i += winSize) {
      const end = Math.min(sampleCount, i + winSize)
      let wSq = 0
      for (let j = i; j < end; j++) {
        const s = bytes.readInt16LE(pcmStart + j * 2) / 32768
        const sq = s * s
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
    const rms = Math.sqrt(sumSq / sampleCount)
    const nonSilentRatio = activeWindows / Math.max(1, totalWindows)
    const silent = rms < 0.012 || nonSilentRatio < 0.22
    return { valid: true, durationSec, rms: Number(rms.toFixed(4)), nonSilentRatio: Number(nonSilentRatio.toFixed(2)), maxSilentRunSec, silent }
  }

  /**
   * 将文本串行合成为 32kHz WAV Buffer（自动按 S11 选择参考音色；带静音与异常拉伸检测，异常时自动回退 default 重试）
   */
  synthesize(text, { maxChars, timeoutMs = 65000, ref = null, emotion = null } = {}) {
    const run = async () => {
      const cfg = this._cfg()
      const clean = cleanTextForTts(text, { maxChars: maxChars ?? cfg.max_chars ?? 100 })
      if (!clean || clean.length < 2) {
        return { ok: false, reason: '清洗后没有可朗读的有效文本' }
      }
      const base = this.apiBase()
      const t0 = this.now()
      let chosenRef = ref ? String(ref).trim() : null
      if (!chosenRef && cfg.multi_ref !== false) {
        const availableRefs = await this.listRefs()
        chosenRef = this.selectRef({ text: clean, emotion, availableRefs })
      }
      const doCall = async (useRef) => {
        const body = useRef && useRef !== 'default' ? { text: clean, ref: useRef } : { text: clean }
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
      // 正常中文口语约 0.2~0.32s/字；超过 max(4.0s, 0.34s/字 + 1.0s) 视为异常拖长/停顿幻觉
      const spokenLen = clean.replace(/[\s，,。.!！?？、~～]/g, '').length
      const maxReasonableSec = Math.max(4.0, spokenLen * 0.34 + 1.0)
      try {
        let attempt = await doCall(chosenRef)
        if (!attempt.ok) return attempt
        const isStretched = attempt.stats.durationSec > maxReasonableSec
        const hasBlankGap = (attempt.stats.maxSilentRunSec || 0) > 1.2
        if ((attempt.stats.silent || isStretched || hasBlankGap) && attempt.actualRef !== 'default') {
          this.logger.warn?.(`[大肥鱼陪伴] TTS 音频异常(ref=${attempt.actualRef}, dur=${attempt.stats.durationSec}s/${maxReasonableSec.toFixed(1)}s, maxSil=${attempt.stats.maxSilentRunSec}s, silent=${attempt.stats.silent})，自动回退 default 重试`)
          const retry = await doCall('default')
          if (retry.ok && !retry.stats.silent) {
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
          cleanText: clean,
          ref: attempt.actualRef,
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
