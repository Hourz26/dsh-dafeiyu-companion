import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createActionGate } from './action-gate.mjs'
import { checkAppJail, redactUiElementsPii } from './phone-safety.mjs'
import { posixQuote, SAFE_PKG_RE } from './shared/adb-utils.mjs'

const execFileAsync = promisify(execFile)

const APP_PACKAGE_ALIASES = {
  '微信': 'com.tencent.mm',
  'wechat': 'com.tencent.mm',
  'qq': 'com.tencent.mobileqq',
  '抖音': 'com.ss.android.ugc.aweme',
  'b站': 'tv.danmaku.bili',
  '哔哩哔哩': 'tv.danmaku.bili',
  'bilibili': 'tv.danmaku.bili',
  '小红书': 'com.xingin.xhs',
  '贴吧': 'com.baidu.tieba',
  '百度贴吧': 'com.baidu.tieba',
  '淘宝': 'com.taobao.taobao',
  '京东': 'com.jingdong.app.mall',
  '美团': 'com.sankuai.meituan',
  '饿了么': 'me.ele',
  '拼多多': 'com.xunmeng.pinduoduo',
  '网易云': 'com.netease.cloudmusic',
  '网易云音乐': 'com.netease.cloudmusic',
  'qq音乐': 'com.tencent.qqmusic',
  '酷狗': 'com.kugou.android',
  '支付宝': 'com.eg.android.AlipayGphone',
  'alipay': 'com.eg.android.AlipayGphone',
  '高德': 'com.autonavi.minimap',
  '高德地图': 'com.autonavi.minimap',
  '百度地图': 'com.baidu.BaiduMap',
  '知乎': 'com.zhihu.android',
  '微博': 'com.sina.weibo',
  '设置': 'com.android.settings',
  'settings': 'com.android.settings',
  '相机': 'com.android.camera',
  '浏览器': 'com.android.browser',
  'chrome': 'com.android.chrome',
  '时钟': 'com.android.deskclock',
  '闹钟': 'com.android.deskclock',
  '计算器': 'com.android.calculator2',
  '日历': 'com.android.calendar',
}

const KEYCODE_MAP = {
  home: 'KEYCODE_HOME',
  back: 'KEYCODE_BACK',
  recents: 'KEYCODE_APP_SWITCH',
  enter: 'KEYCODE_ENTER',
  delete: 'KEYCODE_DEL',
  volume_up: 'KEYCODE_VOLUME_UP',
  volume_down: 'KEYCODE_VOLUME_DOWN',
  mute: 'KEYCODE_VOLUME_MUTE',
  power: 'KEYCODE_POWER',
  wake: 'KEYCODE_WAKEUP',
  sleep: 'KEYCODE_SLEEP',
  media_play_pause: 'KEYCODE_MEDIA_PLAY_PAUSE',
  media_next: 'KEYCODE_MEDIA_NEXT',
  media_prev: 'KEYCODE_MEDIA_PREVIOUS',
}

const SENSITIVE_TEXT_RE = /(?:确认支付|立即支付|付款|转账|发红包|提现|免密支付|立即购买|提交订单|卸载|恢复出厂|清除所有数据|格式化|注销账号|删除全部)/i

const DEFAULT_SENSITIVE_PACKAGES = new Set([
  'com.eg.android.AlipayGphone',
  'com.unionpay',
  'com.icbc',
  'com.chinamworld.main',
  'com.android.bankabc',
  'cmb.pb',
])
const DEFAULT_SENSITIVE_PACKAGES_LOWER = new Set([...DEFAULT_SENSITIVE_PACKAGES].map(s => s.toLowerCase()))
const SAFE_KEYCODE_RE = /^(?:KEYCODE_[A-Z0-9_]+|\d{1,3})$/

function parseBounds(boundsStr) {
  const m = String(boundsStr || '').match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/)
  if (!m) return null
  const x1 = Number(m[1]), y1 = Number(m[2]), x2 = Number(m[3]), y2 = Number(m[4])
  return {
    x1, y1, x2, y2,
    cx: Math.round((x1 + x2) / 2),
    cy: Math.round((y1 + y2) / 2),
    w: x2 - x1,
    h: y2 - y1,
  }
}

export function parseUiHierarchyXml(xml, maxItems = 45) {
  const items = []
  const nodeRe = /<node\b([^>]+?)\/?>/g
  const attrRe = /([a-zA-Z0-9_-]+)="([^"]*)"/g
  let m
  while ((m = nodeRe.exec(String(xml || ''))) !== null) {
    const attrs = {}
    let am
    while ((am = attrRe.exec(m[1])) !== null) {
      attrs[am[1]] = am[2]
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#10;/g, ' ')
    }
    const text = String(attrs.text || '').trim()
    const desc = String(attrs['content-desc'] || '').trim()
    const clickable = attrs.clickable === 'true'
    const editable = /EditText/i.test(String(attrs.class || ''))
    const bounds = parseBounds(attrs.bounds)
    if (!bounds || bounds.w <= 0 || bounds.h <= 0) continue
    if (!text && !desc && !clickable && !editable) continue
    const label = text || desc || (editable ? '输入框' : '')
    if (!label) continue
    items.push({
      index: items.length + 1,
      label: label.slice(0, 60),
      clickable,
      editable,
      x: bounds.cx,
      y: bounds.cy,
      bounds: `[${bounds.x1},${bounds.y1}][${bounds.x2},${bounds.y2}]`,
    })
    if (items.length >= maxItems) break
  }
  return items
}

const BOUNDS_STR_RE = /^\[\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\]\[\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\]$/

/** 解析 UI 元素 bounds（兼容字符串 "[x1,y1][x2,y2]" 与对象 {x1,y1,x2,y2}） */
export function parseBoundsRect(bounds) {
  if (!bounds) return null
  if (typeof bounds === 'string') {
    const m = BOUNDS_STR_RE.exec(bounds.trim())
    if (!m) return null
    return { x1: Number(m[1]), y1: Number(m[2]), x2: Number(m[3]), y2: Number(m[4]) }
  }
  if (typeof bounds === 'object') {
    const x1 = Number(bounds.x1)
    const y1 = Number(bounds.y1)
    const x2 = Number(bounds.x2)
    const y2 = Number(bounds.y2)
    if (Number.isFinite(x1) && Number.isFinite(y1) && Number.isFinite(x2) && Number.isFinite(y2)) {
      return { x1, y1, x2, y2 }
    }
  }
  return null
}

/** 命中坐标所在的 UI 元素（先精确矩形匹配，未命中再回退中心 90px 邻域） */
export function findElementAtPoint(elements, tx, ty, maxDist = 90) {
  if (!Array.isArray(elements) || !elements.length) return null
  let best = null
  let bestDist = maxDist
  for (const el of elements) {
    const rect = parseBoundsRect(el?.bounds)
    if (rect && tx >= rect.x1 && tx <= rect.x2 && ty >= rect.y1 && ty <= rect.y2) {
      return el
    }
    const d = Math.hypot(Number(el?.x) - tx, Number(el?.y) - ty)
    if (d < bestDist) {
      bestDist = d
      best = el
    }
  }
  return best
}

export class PhoneController {
  constructor({ store, logger = console, now = () => Date.now(), execFileFn = execFileAsync, actionGate = null, askConsent = null } = {}) {
    this.store = store
    this.logger = logger
    this.now = now
    this.execFile = execFileFn
    this.lastElements = []
    this.lastScreenSize = { width: 1080, height: 2400 }
    this.recentActions = []
    this.actionTimestamps = []
    this.actionGate = actionGate || createActionGate({
      getPolicy: () => this._cfg().reflex_policy || null,
      askConsent,
      now: this.now,
    })
  }

  _cfg() {
    const s = this.store?.getSettings?.() || {}
    return s.phone || {}
  }

  _adbBin() {
    return String(this._cfg().adb_path || 'adb').trim() || 'adb'
  }

  _serial() {
    return String(this._cfg().serial || '127.0.0.1:5555').trim()
  }

  _recordAction(entry) {
    const row = {
      at: this.now(),
      ...entry,
    }
    this.recentActions.unshift(row)
    if (this.recentActions.length > 40) this.recentActions.length = 40
    return row
  }

  getStatusSummary() {
    const cfg = this._cfg()
    return {
      enabled: cfg.enabled === true,
      adb_path: this._adbBin(),
      serial: this._serial(),
      recent_actions: this.recentActions.slice(0, 15),
      action_gate_audit: this.actionGate.getAuditLog(10),
    }
  }

  _checkRateLimit() {
    const maxPerMin = Math.max(1, Number(this._cfg().max_actions_per_minute ?? 20))
    const cutoff = this.now() - 60000
    this.actionTimestamps = this.actionTimestamps.filter(t => t >= cutoff)
    if (this.actionTimestamps.length >= maxPerMin) {
      return { ok: false, reason: `手机操控频率已达每分钟上限 (${maxPerMin} 次)，请稍后再试` }
    }
    this.actionTimestamps.push(this.now())
    return { ok: true }
  }

  async _runAdb(args, { timeoutMs = 12000, encoding = 'utf8', maxBuffer = 16 * 1024 * 1024 } = {}) {
    const bin = this._adbBin()
    const { stdout, stderr } = await this.execFile(bin, args, { timeout: timeoutMs, encoding, maxBuffer })
    return { stdout, stderr }
  }

  async _runDevice(args, opts = {}) {
    const serial = await this.ensureConnected()
    const fullArgs = serial ? ['-s', serial, ...args] : args
    return await this._runAdb(fullArgs, opts)
  }

  async ensureConnected() {
    const target = this._serial()
    const { stdout } = await this._runAdb(['devices'], { timeoutMs: 8000 })
    const lines = String(stdout || '').split(/\r?\n/).slice(1).map(l => l.trim()).filter(Boolean)
    const online = lines
      .map(l => l.split(/\s+/))
      .filter(parts => parts[1] === 'device')
      .map(parts => parts[0])

    if (target) {
      if (online.includes(target)) return target
      if (target.includes(':')) {
        await this._runAdb(['connect', target], { timeoutMs: 8000 }).catch(() => {})
        const recheck = await this._runAdb(['devices'], { timeoutMs: 6000 })
        const reOnline = String(recheck.stdout || '').split(/\r?\n/).slice(1)
          .map(l => l.trim().split(/\s+/))
          .filter(p => p[1] === 'device')
          .map(p => p[0])
        if (reOnline.includes(target)) return target
      }
      throw new Error(`ADB 设备 ${target} 未在线（当前在线设备：${online.join(', ') || '无'}）`)
    }

    if (online.length > 0) return online[0]
    throw new Error('未检测到在线的 ADB 设备，请先在手机开启本地 ADB 或无线调试')
  }

  async probe() {
    try {
      const verRes = await this._runAdb(['version'], { timeoutMs: 5000 })
      const adbVersion = String(verRes.stdout || '').split(/\r?\n/)[0]?.trim() || 'adb'
      const serial = await this.ensureConnected()
      const [sizeRes, powerRes, focusRes] = await Promise.all([
        this._runDevice(['shell', 'wm', 'size'], { timeoutMs: 5000 }).catch(() => ({ stdout: '' })),
        this._runDevice(['shell', 'dumpsys power | grep -E "mWakefulness|Display Power" | head -n 4'], { timeoutMs: 5000 }).catch(() => ({ stdout: '' })),
        this._runDevice(['shell', 'dumpsys window | grep -E "mCurrentFocus|mFocusedApp" | head -n 2'], { timeoutMs: 5000 }).catch(() => ({ stdout: '' })),
      ])

      const sizeMatch = String(sizeRes.stdout || '').match(/(\d+)x(\d+)/)
      if (sizeMatch) {
        this.lastScreenSize = { width: Number(sizeMatch[1]), height: Number(sizeMatch[2]) }
      }
      const wakeMatch = String(powerRes.stdout || '').match(/mWakefulness=(\w+)/)
      const wakefulness = wakeMatch ? wakeMatch[1] : 'unknown'
      const focusText = String(focusRes.stdout || '').trim()
      const pkgMatch = focusText.match(/([a-zA-Z0-9_.]+\/[a-zA-Z0-9_.$-]+)/)
      const foreground = pkgMatch ? pkgMatch[1] : (focusText.slice(0, 80) || 'unknown')

      return {
        ok: true,
        connected: true,
        adb_version: adbVersion,
        serial,
        screen: this.lastScreenSize,
        wakefulness,
        foreground,
      }
    } catch (err) {
      return {
        ok: false,
        connected: false,
        serial: this._serial(),
        error: String(err?.message || err),
      }
    }
  }

  _checkSafety({ pkg = '', label = '' } = {}) {
    const cfg = this._cfg()
    if (cfg.allow_sensitive_actions === true) return { ok: true }
    const blockedCustomLower = new Set((cfg.blocked_packages || []).map(s => String(s).trim().toLowerCase()).filter(Boolean))
    const rawPkg = String(pkg || '').split('/')[0].trim()
    const cleanPkg = APP_PACKAGE_ALIASES[rawPkg.toLowerCase()] || APP_PACKAGE_ALIASES[rawPkg] || rawPkg
    const cleanPkgLower = cleanPkg.toLowerCase()
    if (cleanPkgLower) {
      if (DEFAULT_SENSITIVE_PACKAGES_LOWER.has(cleanPkgLower) || blockedCustomLower.has(cleanPkgLower)) {
        return { ok: false, reason: `安全拦截：禁止自动操作敏感应用 ${cleanPkg}` }
      }
      const allowedPkgsLower = (cfg.allowed_packages || []).map(s => String(s).trim().toLowerCase()).filter(Boolean)
      if (allowedPkgsLower.length > 0 && !allowedPkgsLower.includes(cleanPkgLower)) {
        return { ok: false, reason: `白名单拦截：${cleanPkg} 不在允许操控的应用白名单内` }
      }
      const jail = checkAppJail(cleanPkg, {
        allowlist: [...(cfg.allowed_packages || []), ...(cfg.app_jail_allowlist || [])],
        denylist: [...(cfg.blocked_packages || []), ...(cfg.app_jail_denylist || [])],
      })
      if (!jail.ok) {
        return { ok: false, reason: `安全拦截：${jail.reason}` }
      }
    }
    if (label && SENSITIVE_TEXT_RE.test(label)) {
      return { ok: false, reason: `安全拦截：禁止自动点击高风险按钮「${label.slice(0, 24)}」` }
    }
    return { ok: true }
  }

  async observe({ includeScreenshot = false } = {}) {
    const info = await this.probe()
    if (!info.ok) return info

    let elements = []
    let uiError = ''
    const tmpXml = '/data/local/tmp/dafeiyu_ui.xml'
    try {
      await this._runDevice(['shell', 'uiautomator', 'dump', tmpXml], { timeoutMs: 10000 })
      const xmlRes = await this._runDevice(['shell', 'cat', tmpXml], { timeoutMs: 8000 })
      const rawEls = parseUiHierarchyXml(xmlRes.stdout, 45)
      this.lastElements = rawEls
      elements = this._cfg().pii_redaction_enabled !== false ? redactUiElementsPii(rawEls) : rawEls
    } catch (err) {
      uiError = String(err?.message || err)
    } finally {
      this._runDevice(['shell', 'rm', '-f', tmpXml], { timeoutMs: 3000 }).catch(() => {})
    }

    let screenshotBase64 = ''
    if (includeScreenshot) {
      try {
        const cap = await this._runDevice(['exec-out', 'screencap', '-p'], { timeoutMs: 10000, encoding: 'buffer' })
        if (Buffer.isBuffer(cap.stdout) && cap.stdout.length > 100) {
          screenshotBase64 = cap.stdout.toString('base64')
        }
      } catch {}
    }

    const compactElements = elements.map(e => `[${e.index}] ${e.label} (${e.x},${e.y})${e.editable ? ' [可输入]' : ''}`)
    this._recordAction({ action: 'observe', ok: true, detail: `${info.foreground} · ${elements.length} 个元素` })
    const result = {
      ok: true,
      serial: info.serial,
      screen: info.screen,
      wakefulness: info.wakefulness,
      foreground: info.foreground,
      elements_count: elements.length,
      elements: compactElements,
    }
    // 工具返回值必须是严格 lossless JSON：可选字段缺省时省略键，不能显式放 undefined。
    if (uiError) result.ui_error = uiError
    if (screenshotBase64) result.screenshot_data_url = `data:image/png;base64,${screenshotBase64}`
    return result
  }

  async executeAction({ action, x, y, element_index, text, direction, x2, y2, duration_ms, key, app, screenshot = false } = {}) {
    const cfg = this._cfg()
    if (cfg.enabled !== true) {
      return { ok: false, reason: '手机操控功能未开启，请先在「小屋总览 → 手机操控」中打开开关' }
    }

    const act = String(action || '').trim().toLowerCase()
    if (!act) return { ok: false, reason: '缺少 action 参数' }
    if (act === 'probe') return await this.probe()
    if (act === 'observe') return await this.observe({ includeScreenshot: screenshot === true })

    const rate = this._checkRateLimit()
    if (!rate.ok) return rate

    if (cfg.action_gate_enabled !== false) {
      const gateRes = await this.actionGate.evaluate({
        domain: 'phone',
        action: act,
        parameters: {
          app: String(app || ''),
          text: String(text || ''),
          key: String(key || ''),
          direction: String(direction || ''),
        },
        level: (act === 'open_app' || act === 'input_text') ? 1 : 2,
        description: `手机操控 ${act} ${app || text || key || ''}`.trim(),
      })
      if (!gateRes.allow) {
        this._recordAction({ action: act, ok: false, detail: gateRes.reason })
        return { ok: false, reason: gateRes.reason, gate: gateRes }
      }
    }

    if (act === 'wake') {
      await this._runDevice(['shell', 'input', 'keyevent', 'KEYCODE_WAKEUP'])
      this._recordAction({ action: 'wake', ok: true, detail: '唤醒屏幕' })
      return { ok: true, action: 'wake', message: '已发送亮屏唤醒指令' }
    }

    if (act === 'key') {
      const kName = String(key || '').trim().toLowerCase()
      const code = KEYCODE_MAP[kName] || (kName.startsWith('keycode_') ? kName.toUpperCase() : '')
      if (!code || !SAFE_KEYCODE_RE.test(code)) return { ok: false, reason: `不支持的按键：${key}` }
      await this._runDevice(['shell', 'input', 'keyevent', code])
      this._recordAction({ action: 'key', ok: true, detail: kName })
      return { ok: true, action: 'key', key: kName }
    }

    if (act === 'open_app') {
      const rawApp = String(app || '').trim()
      if (!rawApp) return { ok: false, reason: '请提供应用名称或包名' }
      const pkg = APP_PACKAGE_ALIASES[rawApp.toLowerCase()] || APP_PACKAGE_ALIASES[rawApp] || rawApp
      const safe = this._checkSafety({ pkg })
      if (!safe.ok) {
        this._recordAction({ action: 'open_app', ok: false, detail: safe.reason })
        return safe
      }
      if (!SAFE_PKG_RE.test(pkg)) {
        return { ok: false, reason: `无效的应用包名：${pkg}` }
      }
      await this._runDevice(['shell', 'monkey', '-p', pkg, '-c', 'android.intent.category.LAUNCHER', '1'], { timeoutMs: 10000 })
      this._recordAction({ action: 'open_app', ok: true, detail: `${rawApp} (${pkg})` })
      return { ok: true, action: 'open_app', app: rawApp, package: pkg }
    }

    if (act === 'tap') {
      let tx = Number(x)
      let ty = Number(y)
      let matchedLabel = ''
      if (element_index !== undefined && element_index !== null) {
        const hit = this.lastElements.find(e => e.index === Number(element_index))
        if (!hit) return { ok: false, reason: `未找到序号 ${element_index} 的界面元素，请先调用 observe 刷新屏幕` }
        tx = hit.x
        ty = hit.y
        matchedLabel = hit.label
      } else if (text && (!Number.isFinite(tx) || !Number.isFinite(ty))) {
        const kw = String(text).trim().toLowerCase()
        const hit = this.lastElements.find(e => e.label.toLowerCase().includes(kw))
        if (!hit) return { ok: false, reason: `当前屏幕元素中未找到「${text}」，请先调用 observe 刷新` }
        tx = hit.x
        ty = hit.y
        matchedLabel = hit.label
      }
      if (!Number.isFinite(tx) || !Number.isFinite(ty)) {
        return { ok: false, reason: 'tap 需要提供 (x, y) 坐标、element_index 或 text' }
      }
      // 纯坐标点击反查附近 UI 元素文案，防止绕过高危按钮拦截
      if (!matchedLabel && Array.isArray(this.lastElements) && this.lastElements.length) {
        const best = findElementAtPoint(this.lastElements, tx, ty, 90)
        if (best?.label) matchedLabel = best.label
      }
      const safe = this._checkSafety({ label: matchedLabel || String(text || '') })
      if (!safe.ok) {
        this._recordAction({ action: 'tap', ok: false, detail: safe.reason })
        return safe
      }
      await this._runDevice(['shell', 'input', 'tap', String(Math.round(tx)), String(Math.round(ty))])
      this._recordAction({ action: 'tap', ok: true, detail: matchedLabel ? `${matchedLabel} (${tx},${ty})` : `(${tx},${ty})` })
      const result = { ok: true, action: 'tap', x: Math.round(tx), y: Math.round(ty) }
      if (matchedLabel) result.label = matchedLabel
      return result
    }

    if (act === 'swipe') {
      const { width, height } = this.lastScreenSize
      let sx1 = Number(x), sy1 = Number(y), sx2 = Number(x2), sy2 = Number(y2)
      const dir = String(direction || '').trim().toLowerCase()
      if (dir === 'up') {
        sx1 = width * 0.5; sy1 = height * 0.72; sx2 = width * 0.5; sy2 = height * 0.28
      } else if (dir === 'down') {
        sx1 = width * 0.5; sy1 = height * 0.28; sx2 = width * 0.5; sy2 = height * 0.72
      } else if (dir === 'left') {
        sx1 = width * 0.8; sy1 = height * 0.5; sx2 = width * 0.2; sy2 = height * 0.5
      } else if (dir === 'right') {
        sx1 = width * 0.2; sy1 = height * 0.5; sx2 = width * 0.8; sy2 = height * 0.5
      }
      if (![sx1, sy1, sx2, sy2].every(Number.isFinite)) {
        return { ok: false, reason: 'swipe 需要提供 direction (up/down/left/right) 或完整坐标 (x,y,x2,y2)' }
      }
      const dur = Math.max(80, Math.min(2000, Number(duration_ms || 320)))
      await this._runDevice(['shell', 'input', 'swipe', String(Math.round(sx1)), String(Math.round(sy1)), String(Math.round(sx2)), String(Math.round(sy2)), String(dur)])
      this._recordAction({ action: 'swipe', ok: true, detail: dir || `${Math.round(sx1)},${Math.round(sy1)}->${Math.round(sx2)},${Math.round(sy2)}` })
      return { ok: true, action: 'swipe', direction: dir || 'custom' }
    }

    if (act === 'input_text') {
      const val = String(text || '').trim()
      if (!val) return { ok: false, reason: '缺少要输入的 text 内容' }
      const isAscii = /^[\x20-\x7E]+$/.test(val)
      if (isAscii) {
        const encoded = val.replace(/ /g, '%s')
        const safeArg = /^[A-Za-z0-9._%/@:+=,-]+$/.test(encoded) ? encoded : posixQuote(encoded)
        await this._runDevice(['shell', 'input', 'text', safeArg])
        this._recordAction({ action: 'input_text', ok: true, detail: val.slice(0, 30) })
        return { ok: true, action: 'input_text', method: 'adb_input' }
      }
      // 中文输入：优先尝试 ADBKeyboard 广播，失败则提示安装 ADBKeyboard
      const safeB64 = Buffer.from(val, 'utf8').toString('base64')
      try {
        await this._runDevice(['shell', 'am', 'broadcast', '-a', 'ADB_INPUT_B64', '--es', 'msg', safeB64], { timeoutMs: 6000 })
        this._recordAction({ action: 'input_text', ok: true, detail: val.slice(0, 30) })
        return { ok: true, action: 'input_text', method: 'adb_keyboard_b64', note: '已通过 ADBKeyboard 广播输入中文（若输入框未出现文字，请确认手机当前输入法已切换为 ADBKeyboard）' }
      } catch (err) {
        return { ok: false, reason: `中文输入失败：${err?.message || err}（建议在手机安装并启用 ADBKeyboard）` }
      }
    }

    return { ok: false, reason: `未知动作：${act}` }
  }
}
