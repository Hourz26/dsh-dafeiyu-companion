/**
 * 本地离线 TTS 语音合成客户端（对接 /opt/custom-zh-tts 32kHz GPT-SoVITS v2 ONNX 服务）
 * - 自动清洗不适合朗读的符号（Emoji、Markdown、URL、‹split› 等）
 * - 串行队列执行合成，防止并发调用导致手机端 CPU 争抢或内存飙升
 * - 支持健康探活缓存与自定义超时
 */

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

export class TtsEngine {
  constructor({ store, fetcher = globalThis.fetch, logger = console, now = () => Date.now() }) {
    this.store = store
    this.fetcher = fetcher
    this.logger = logger
    this.now = now
    this._queue = Promise.resolve()
    this._healthCache = { at: 0, data: null }
  }

  _cfg() {
    return this.store.getSettings().tts || {}
  }

  apiBase() {
    return String(this._cfg().api_base || 'http://127.0.0.1:9880').trim().replace(/\/+$/, '')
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
      const data = {
        ok: json?.status === 'ok',
        enabled: cfg.enabled !== false,
        api_base: base,
        sample_rate: Number(json?.sample_rate || 32000),
        status: json?.status || 'unknown',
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

  /**
   * 将文本串行合成为 32kHz WAV Buffer
   */
  synthesize(text, { maxChars, timeoutMs = 65000 } = {}) {
    const run = async () => {
      const cfg = this._cfg()
      const clean = cleanTextForTts(text, { maxChars: maxChars ?? cfg.max_chars ?? 100 })
      if (!clean || clean.length < 2) {
        return { ok: false, reason: '清洗后没有可朗读的有效文本' }
      }
      const base = this.apiBase()
      const t0 = this.now()
      try {
        const res = await this.fetcher(`${base}/tts`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: clean }),
          signal: AbortSignal.timeout(Math.max(10000, Number(timeoutMs) || 65000)),
        })
        if (!res.ok) {
          const msg = await res.text().catch(() => '')
          return { ok: false, reason: `TTS 合成失败(HTTP ${res.status}${msg ? `: ${msg.slice(0, 80)}` : ''})` }
        }
        const ab = await res.arrayBuffer()
        const bytes = Buffer.from(ab)
        if (bytes.length < 64 || bytes.subarray(0, 4).toString('ascii') !== 'RIFF') {
          return { ok: false, reason: 'TTS 返回的不是有效 WAV 音频' }
        }
        const elapsedMs = this.now() - t0
        // 32kHz 16-bit mono -> 64000 bytes/sec
        const durationSec = Number((Math.max(0, bytes.length - 44) / 64000).toFixed(2))
        return { ok: true, bytes, cleanText: clean, elapsedMs, durationSec, size: bytes.length }
      } catch (err) {
        return { ok: false, reason: `TTS 请求异常：${err?.message || err}` }
      }
    }
    const task = this._queue.then(run, run)
    this._queue = task.catch(() => {})
    return task
  }
}
