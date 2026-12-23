import { spawn, execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { existsSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import readline from 'node:readline'

const execFileAsync = promisify(execFile)
const __dirname = dirname(fileURLToPath(import.meta.url))
export const DEFAULT_VDISPLAY_DEX_PATH = join(__dirname, 'assets', 'dafeiyu-vdisplay.dex')
export const REMOTE_VDISPLAY_DEX_PATH = '/data/local/tmp/dafeiyu-vdisplay.dex'

export const VDISPLAY_APP_ALIASES = {
  'qq': ['com.tencent.mobileqq', 'com.tencent.tim', 'com.tencent.qqlite'],
  'tim': ['com.tencent.tim', 'com.tencent.mobileqq'],
  '微信': ['com.tencent.mm'],
  'wechat': ['com.tencent.mm'],
  'b站': ['tv.danmaku.bili', 'com.bilibili.app.in'],
  '哔哩哔哩': ['tv.danmaku.bili', 'com.bilibili.app.in'],
  'bilibili': ['tv.danmaku.bili', 'com.bilibili.app.in'],
  '贴吧': ['com.baidu.tieba'],
  '百度贴吧': ['com.baidu.tieba'],
  '设置': ['com.android.settings'],
  'settings': ['com.android.settings'],
  '时钟': ['com.android.deskclock', 'com.google.android.deskclock'],
  '闹钟': ['com.android.deskclock', 'com.google.android.deskclock'],
  '计算器': ['com.android.calculator2', 'com.google.android.calculator'],
  'chrome': ['com.android.chrome', 'mark.via', 'org.lineageos.jelly'],
  '相册': ['org.lineageos.glimpse', 'com.google.android.apps.photos', 'com.coloros.gallery3d', 'com.oneplus.gallery', 'com.miui.gallery', 'com.sec.android.gallery3d', 'com.android.gallery3d'],
  '图库': ['org.lineageos.glimpse', 'com.google.android.apps.photos', 'com.coloros.gallery3d', 'com.oneplus.gallery', 'com.miui.gallery', 'com.sec.android.gallery3d', 'com.android.gallery3d'],
  '照片': ['org.lineageos.glimpse', 'com.google.android.apps.photos', 'com.android.gallery3d'],
  'gallery': ['org.lineageos.glimpse', 'com.google.android.apps.photos', 'com.android.gallery3d'],
  'photos': ['org.lineageos.glimpse', 'com.google.android.apps.photos', 'com.android.gallery3d'],
  'com.android.gallery3d': ['com.android.gallery3d', 'org.lineageos.glimpse', 'com.google.android.apps.photos', 'com.coloros.gallery3d', 'com.oneplus.gallery', 'com.miui.gallery'],
  '日历': ['org.lineageos.etar', 'com.google.android.calendar', 'com.android.calendar'],
  'calendar': ['org.lineageos.etar', 'com.google.android.calendar', 'com.android.calendar'],
  '浏览器': ['mark.via', 'org.lineageos.jelly', 'com.android.chrome', 'com.android.browser', 'org.mozilla.firefox'],
  'via': ['mark.via'],
  '相机': ['org.lineageos.aperture', 'com.google.android.GoogleCamera', 'com.oplus.camera', 'com.android.camera', 'com.android.camera2'],
  'camera': ['org.lineageos.aperture', 'com.android.camera', 'com.android.camera2'],
  '文件管理': ['com.android.documentsui', 'com.google.android.documentsui'],
  '音乐': ['org.lineageos.twelve', 'com.netease.cloudmusic', 'com.tencent.qqmusic'],
  '短信': ['com.android.messaging', 'com.google.android.apps.messaging'],
  '信息': ['com.android.messaging', 'com.google.android.apps.messaging'],
  '电话': ['com.android.dialer', 'com.google.android.dialer'],
  '拨号': ['com.android.dialer', 'com.google.android.dialer'],
  '联系人': ['com.android.contacts', 'com.google.android.contacts'],
  '通讯录': ['com.android.contacts', 'com.google.android.contacts'],
  '录音': ['org.lineageos.recorder', 'com.android.soundrecorder'],
  '天气': ['org.omnirom.omnijaws'],
  '文件': ['com.android.documentsui', 'com.google.android.documentsui'],
  '抖音': ['com.ss.android.ugc.aweme'],
  '小红书': ['com.xingin.xhs'],
  '知乎': ['com.zhihu.android'],
  '微博': ['com.sina.weibo'],
  '网易云': ['com.netease.cloudmusic'],
  '网易云音乐': ['com.netease.cloudmusic'],
  'qq音乐': ['com.tencent.qqmusic'],
  '高德': ['com.autonavi.minimap'],
  '高德地图': ['com.autonavi.minimap'],
  '美团': ['com.sankuai.meituan'],
  '淘宝': ['com.taobao.taobao'],
  '京东': ['com.jingdong.app.mall'],
}

export const VDISPLAY_KEYCODES = {
  home: 3,
  back: 4,
  enter: 66,
  delete: 67,
  del: 67,
  recents: 187,
  app_switch: 187,
  volume_up: 24,
  volume_down: 25,
  mute: 164,
  media_play_pause: 85,
  media_next: 87,
  media_prev: 88,
  tab: 61,
  escape: 111,
  esc: 111,
}

/**
 * 基于 app_process64 + VirtualDisplay 的后台无头虚拟屏会话（参考 DSH-Go 不打扰模式）。
 * 支持息屏状态下保持物理 OLED 面板 OFF，同时让目标 App 在后台虚拟屏全帧渲染与响应触控。
 */
export class VirtualDisplaySession {
  constructor({
    adbPath = 'adb',
    serial = '172.28.0.1:5555',
    dexPath = DEFAULT_VDISPLAY_DEX_PATH,
    logger = console,
    execFileFn = execFileAsync,
    spawnFn = spawn,
  } = {}) {
    this.adbPath = adbPath || 'adb'
    this.serial = serial || ''
    this.dexPath = dexPath || DEFAULT_VDISPLAY_DEX_PATH
    this.logger = logger
    this.execFile = execFileFn
    this.spawn = spawnFn

    this.proc = null
    this.rl = null
    this.displayId = -1
    this.width = 720
    this.height = 1600
    this.density = 320
    this.startedWhileScreenOff = false
    this.physicalScreenOff = false
    this._lineQueue = []
    this._waiter = null
    this._cmdChain = Promise.resolve()
    this._launchableAppsCache = null
    this._pushedDexSize = -1
  }

  get isOpen() {
    return Boolean(this.proc && !this.proc.killed && this.displayId > 0)
  }

  async _runAdb(args, { timeoutMs = 12000 } = {}) {
    const full = this.serial ? ['-s', this.serial, ...args] : args
    return await this.execFile(this.adbPath, full, { timeout: timeoutMs, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })
  }

  async _ensureConnected() {
    const { stdout } = await this.execFile(this.adbPath, ['devices'], { timeout: 8000, encoding: 'utf8' })
    const online = String(stdout || '').split(/\r?\n/).slice(1)
      .map(l => l.trim().split(/\s+/))
      .filter(p => p[1] === 'device')
      .map(p => p[0])

    if (this.serial) {
      if (online.includes(this.serial)) return this.serial
      if (this.serial.includes(':')) {
        await this.execFile(this.adbPath, ['connect', this.serial], { timeout: 8000, encoding: 'utf8' }).catch(() => {})
        const re = await this.execFile(this.adbPath, ['devices'], { timeout: 6000, encoding: 'utf8' })
        const reOnline = String(re.stdout || '').split(/\r?\n/).slice(1)
          .map(l => l.trim().split(/\s+/))
          .filter(p => p[1] === 'device')
          .map(p => p[0])
        if (reOnline.includes(this.serial)) return this.serial
      }
      if (online.length === 1) {
        this.serial = online[0]
        return this.serial
      }
      throw new Error(`ADB 设备 ${this.serial} 未在线（当前在线：${online.join(', ') || '无'}）`)
    }
    if (online.length > 0) {
      this.serial = online[0]
      return this.serial
    }
    throw new Error('未检测到在线的 ADB 设备')
  }

  async _ensureDexPushed() {
    if (!existsSync(this.dexPath)) {
      throw new Error(`虚拟屏守护进程 DEX 缺失：${this.dexPath}`)
    }
    const localSize = statSync(this.dexPath).size
    if (this._pushedDexSize === localSize) return
    await this._runAdb(['push', this.dexPath, REMOTE_VDISPLAY_DEX_PATH], { timeoutMs: 12000 })
    this._pushedDexSize = localSize
  }

  _nextLine(timeoutMs = 15000) {
    if (this._lineQueue.length > 0) {
      return Promise.resolve(this._lineQueue.shift())
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this._waiter) this._waiter = null
        reject(new Error(`虚拟屏守护进程响应超时 (${timeoutMs}ms)`))
      }, timeoutMs)
      this._waiter = {
        resolve: line => { clearTimeout(timer); resolve(line) },
        reject: err => { clearTimeout(timer); reject(err) },
      }
    })
  }

  _send(cmdLine, timeoutMs = 15000) {
    const run = async () => {
      if (!this.proc || this.proc.killed) throw new Error('虚拟屏守护进程未运行')
      this.proc.stdin.write(cmdLine + '\n')
      const raw = await this._nextLine(timeoutMs)
      try {
        return JSON.parse(raw)
      } catch {
        throw new Error(`虚拟屏返回了非 JSON 内容：${String(raw).slice(0, 120)}`)
      }
    }
    const next = this._cmdChain.then(run, run)
    this._cmdChain = next.catch(() => {})
    return next
  }

  async open({ width = 720, height = 1600, density = 320, name = 'dafeiyu-bg', screenOffMode = true } = {}) {
    if (this.isOpen) {
      return {
        ok: true,
        reused: true,
        displayId: this.displayId,
        width: this.width,
        height: this.height,
        density: this.density,
        startedWhileScreenOff: this.startedWhileScreenOff,
        physicalScreenOff: this.physicalScreenOff,
      }
    }

    await this._ensureConnected()
    await this._ensureDexPushed()

    const w = Math.max(360, Math.min(1440, Math.round(Number(width) || 720)))
    const h = Math.max(640, Math.min(3200, Math.round(Number(height) || 1600)))
    const dpi = Math.max(160, Math.min(560, Math.round(Number(density) || 320)))

    const args = [
      ...(this.serial ? ['-s', this.serial] : []),
      'shell',
      `CLASSPATH=${REMOTE_VDISPLAY_DEX_PATH}`,
      'app_process64',
      '/',
      'DafeiyuVDisplay',
    ]
    this._lineQueue = []
    this._waiter = null
    this.proc = this.spawn(this.adbPath, args, { stdio: ['pipe', 'pipe', 'pipe'] })
    let stderrBuf = ''
    this.proc.stderr?.on('data', chunk => {
      stderrBuf = (stderrBuf + chunk.toString()).slice(-500)
    })
    this.proc.on('exit', (code, signal) => {
      this.displayId = -1
      if (this._waiter) {
        const wtr = this._waiter
        this._waiter = null
        wtr.reject(new Error(`虚拟屏守护进程提前退出 (code=${code}, signal=${signal})${stderrBuf ? ': ' + stderrBuf.trim() : ''}`))
      }
    })

    this.rl = readline.createInterface({ input: this.proc.stdout })
    this.rl.on('line', line => {
      const trimmed = String(line || '').trim()
      if (!trimmed || !trimmed.startsWith('{')) return
      if (this._waiter) {
        const wtr = this._waiter
        this._waiter = null
        wtr.resolve(trimmed)
      } else {
        this._lineQueue.push(trimmed)
      }
    })

    const readyRaw = await this._nextLine(10000)
    const ready = JSON.parse(readyRaw)
    if (ready.event !== 'ready') {
      await this.close()
      throw new Error(`虚拟屏守护进程初始化异常：${readyRaw}`)
    }

    const res = await this._send(`create\t${w}\t${h}\t${dpi}\t${String(name || 'dafeiyu-bg').replace(/\s+/g, '-')}\t${screenOffMode ? '1' : '0'}`, 12000)
    if (!res?.ok || !res.displayId) {
      await this.close()
      throw new Error(res?.error || '创建后台虚拟屏失败')
    }
    this.displayId = Number(res.displayId)
    this.width = Number(res.width || w)
    this.height = Number(res.height || h)
    this.density = Number(res.density || dpi)
    this.startedWhileScreenOff = Boolean(res.startedWhileScreenOff)
    this.physicalScreenOff = Boolean(res.physicalScreenOff)
    return res
  }

  async listLaunchableApps() {
    if (this._launchableAppsCache) return this._launchableAppsCache
    try {
      const { stdout } = await this._runAdb([
        'shell', 'cmd', 'package', 'query-activities',
        '-a', 'android.intent.action.MAIN',
        '-c', 'android.intent.category.LAUNCHER',
        '--brief',
      ], { timeoutMs: 8000 })
      const byPkg = new Map()
      for (const rawLine of String(stdout || '').split(/\r?\n/)) {
        const line = rawLine.trim()
        if (!line || !line.includes('/') || line.startsWith('priority=')) continue
        const comp = line.split(/\s+/)[0]
        const pkg = comp.split('/')[0]
        if (pkg && !byPkg.has(pkg)) {
          byPkg.set(pkg, { package: pkg, component: comp })
        }
      }
      const list = [...byPkg.values()]
      if (list.length > 0) {
        this._launchableAppsCache = list
        return list
      }
    } catch {}
    const { stdout } = await this._runAdb(['shell', 'pm', 'list', 'packages'], { timeoutMs: 8000 })
    const list = String(stdout || '')
      .split(/\r?\n/)
      .map(l => l.replace(/^package:/, '').trim())
      .filter(Boolean)
      .map(pkg => ({ package: pkg, component: '' }))
    this._launchableAppsCache = list
    return list
  }

  async resolvePackageName(rawApp) {
    const raw = String(rawApp || '').trim()
    if (!raw) return ''
    const low = raw.toLowerCase()
    const apps = await this.listLaunchableApps().catch(() => [])
    const pkgSet = new Set(apps.map(a => a.package))

    if (pkgSet.has(raw)) return raw

    const candidateLists = []
    if (VDISPLAY_APP_ALIASES[low]) candidateLists.push(VDISPLAY_APP_ALIASES[low])
    if (VDISPLAY_APP_ALIASES[raw]) candidateLists.push(VDISPLAY_APP_ALIASES[raw])
    for (const part of low.split(/[/\\、,，\s]+/).filter(Boolean)) {
      if (VDISPLAY_APP_ALIASES[part]) candidateLists.push(VDISPLAY_APP_ALIASES[part])
    }
    for (const [k, vals] of Object.entries(VDISPLAY_APP_ALIASES)) {
      if (k.length >= 2 && low.includes(k)) candidateLists.push(vals)
    }
    const candidates = [...new Set(candidateLists.flat())]
    for (const c of candidates) {
      if (pkgSet.has(c)) return c
    }
    if (candidates.length > 0 && apps.length === 0) return candidates[0]

    const fuzzy = apps.find(a => a.package.toLowerCase().includes(low))
    if (fuzzy) return fuzzy.package
    return candidates[0] || raw
  }

  async launchApp(rawApp) {
    if (!this.isOpen) throw new Error('虚拟屏未打开')
    const pkg = await this.resolvePackageName(rawApp)
    if (!pkg) throw new Error('请提供应用名称或包名')

    const apps = await this.listLaunchableApps().catch(() => [])
    let component = apps.find(a => a.package === pkg)?.component || ''
    if (!component) {
      try {
        const res = await this._runAdb(['shell', 'cmd', 'package', 'resolve-activity', '--brief', pkg], { timeoutMs: 6000 })
        const lines = String(res.stdout || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean)
        const compLine = lines.reverse().find(l => l.includes('/'))
        if (compLine && !compLine.startsWith('No activity')) component = compLine
      } catch {}
    }

    let startOut = ''
    if (component) {
      const r = await this._runAdb(['shell', 'am', 'start', '--display', String(this.displayId), '-W', '-n', component], { timeoutMs: 12000 })
      startOut = String(r.stdout || '').trim()
    } else {
      const r = await this._runAdb(['shell', 'am', 'start', '--display', String(this.displayId), '-a', 'android.intent.action.MAIN', '-c', 'android.intent.category.LAUNCHER', pkg], { timeoutMs: 12000 })
      startOut = String(r.stdout || '').trim()
    }
    if (this.physicalScreenOff) {
      await this._send('keepoff', 4000).catch(() => {})
    }
    return { ok: true, app: rawApp, package: pkg, component, displayId: this.displayId, output: startOut.slice(0, 200) }
  }

  async capture({ quality = 75, includeUi = true, maxElements = 40 } = {}) {
    if (!this.isOpen) throw new Error('虚拟屏未打开')
    const q = Math.max(35, Math.min(92, Math.round(Number(quality) || 75)))
    const maxEl = Math.max(10, Math.min(80, Math.round(Number(maxElements) || 40)))
    return await this._send(`capture\t${q}\t${includeUi ? '1' : '0'}\t${maxEl}`, 15000)
  }

  async tap(x, y) {
    if (!this.isOpen) throw new Error('虚拟屏未打开')
    return await this._send(`tap\t${Math.round(Number(x))}\t${Math.round(Number(y))}`, 8000)
  }

  async swipe(x1, y1, x2, y2, durationMs = 300) {
    if (!this.isOpen) throw new Error('虚拟屏未打开')
    const dur = Math.max(80, Math.min(2000, Math.round(Number(durationMs) || 300)))
    return await this._send(`swipe\t${Math.round(Number(x1))}\t${Math.round(Number(y1))}\t${Math.round(Number(x2))}\t${Math.round(Number(y2))}\t${dur}`, 10000)
  }

  async key(keyNameOrCode, metaState = 0) {
    if (!this.isOpen) throw new Error('虚拟屏未打开')
    let code = Number(keyNameOrCode)
    if (!Number.isFinite(code)) {
      const k = String(keyNameOrCode || '').trim().toLowerCase().replace(/^keycode_/, '')
      code = VDISPLAY_KEYCODES[k]
    }
    if (!Number.isFinite(code)) throw new Error(`不支持的按键：${keyNameOrCode}`)
    return await this._send(`key\t${Math.round(code)}\t${Math.round(Number(metaState) || 0)}`, 8000)
  }

  async inputText(text) {
    if (!this.isOpen) throw new Error('虚拟屏未打开')
    const str = String(text || '')
    if (!str) throw new Error('输入文本不能为空')
    const b64 = Buffer.from(str, 'utf8').toString('base64')
    return await this._send(`text\t${b64}`, 10000)
  }

  async close() {
    if (this.proc && !this.proc.killed) {
      try {
        await this._send('quit', 4000)
      } catch {}
      try { this.proc.kill('SIGTERM') } catch {}
    }
    if (this.rl) {
      try { this.rl.close() } catch {}
      this.rl = null
    }
    this.proc = null
    this.displayId = -1
    this._waiter = null
    this._lineQueue = []
  }
}
