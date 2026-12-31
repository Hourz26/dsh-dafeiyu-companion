import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { assertSafeLocalPath, readResponseBufferLimited, safeFetch } from './shared/net-safe.mjs'

const execFileAsync = promisify(execFile)
const __dirname = dirname(fileURLToPath(import.meta.url))
const SCRIPT_PATH = join(__dirname, '..', 'scripts', 'meme_forge.py')

export const MEME_FORGE_TEMPLATES = [
  { id: 'luxun', name: '鲁迅说名言', desc: '复古黑白名言卡片，适合一本正经胡说八道或反讽（可自定义署名如 鲁迅 / 我没说过）' },
  { id: 'hold_sign', name: '举牌大字报', desc: '白底粗黑字举牌，适合短促暴论、抗议或阴阳怪气' },
  { id: 'quote_card', name: '群友暴论语录卡', desc: '把某人的经典暴论（可带头像/图片）做成黑白语录实录打脸' },
  { id: 'caption_top', name: '顶栏配字梗图', desc: '给对方刚发的图或指定图片顶部加上白底黑字神吐槽配字' },
  { id: 'stamp', name: '红章盖戳', desc: '给图片或一句话狠狠盖上红色大印章（如 典 / 急了 / 已老实 / 抽象 / 一眼真）' },
  { id: 'blackboard', name: '黑底爆裂金句', desc: '黑底白字+红字补刀，适合高能反转或阴阳总结' },
]

/**
 * 动态造梗图工坊（Meme Forge）：
 * 现场把吐槽文案、对方刚发的图或 QQ 头像合成为经典中文梗图，输出到 dataDir/memes/forged/。
 */
export class MemeForge {
  constructor({ store, fetcher = globalThis.fetch, logger = console } = {}) {
    this.store = store
    this.fetcher = fetcher
    this.logger = logger
  }

  forgedDir() {
    const dir = join(this.store.dataDir, 'memes', 'forged')
    mkdirSync(dir, { recursive: true })
    return dir
  }

  listTemplates() {
    return MEME_FORGE_TEMPLATES
  }

  async _downloadQqAvatar(qq) {
    const clean = String(qq || '').replace(/\D+/g, '')
    if (!clean) return ''
    try {
      const res = await safeFetch(`https://q1.qlogo.cn/g?b=qq&nk=${clean}&s=640`, {
        fetcher: this.fetcher,
        timeoutMs: 8000,
        maxRedirects: 2,
        allowedHostSuffixes: ['qlogo.cn', 'qq.com'],
      })
      if (!res.ok) return ''
      const buf = await readResponseBufferLimited(res, 2 * 1024 * 1024)
      if (buf.length < 200) return ''
      const p = join(this.forgedDir(), `av-${clean}.jpg`)
      writeFileSync(p, buf)
      return p
    } catch {
      return ''
    }
  }

  _pruneForged(maxKeep = 60) {
    try {
      const dir = this.forgedDir()
      const list = readdirSync(dir)
        .map(f => {
          const full = join(dir, f)
          try { return { full, mt: statSync(full).mtimeMs } } catch { return null }
        })
        .filter(Boolean)
        .sort((a, b) => b.mt - a.mt)
      for (const old of list.slice(maxKeep)) {
        try { unlinkSync(old.full) } catch {}
      }
    } catch {}
  }

  async generate({ template = 'hold_sign', text = '', author = '', stamp = '典', highlight = '', imagePath = '', avatarQq = '' } = {}) {
    const tpl = MEME_FORGE_TEMPLATES.some(t => t.id === template) ? template : 'hold_sign'
    let resolvedImg = ''
    if (imagePath && existsSync(imagePath)) {
      resolvedImg = assertSafeLocalPath(imagePath, [this.store.dataDir, tmpdir()], { mustExist: true, denySensitive: true })
    }
    if (!resolvedImg && avatarQq) {
      resolvedImg = await this._downloadQqAvatar(avatarQq)
    }
    const outPath = join(this.forgedDir(), `${tpl}-${randomUUID().slice(0, 8)}.png`)
    const payload = JSON.stringify({
      template: tpl,
      text: String(text || '').slice(0, 140),
      author: String(author || '').slice(0, 30),
      stamp: String(stamp || '典').slice(0, 8),
      highlight: String(highlight || '').slice(0, 40),
      image_path: resolvedImg,
      out_path: outPath,
    })

    const child = execFileAsync('python3', [SCRIPT_PATH], {
      timeout: 15000,
      maxBuffer: 2 * 1024 * 1024,
    })
    child.child.stdin?.on('error', () => {})
    child.child.stdin?.end(payload)
    const { stdout } = await child
    const parsed = JSON.parse(String(stdout || '{}').trim() || '{}')
    if (!parsed?.ok || !existsSync(outPath)) {
      throw new Error('造梗图渲染失败')
    }
    this._pruneForged(60)
    return { ok: true, template: tpl, file_path: outPath }
  }
}
