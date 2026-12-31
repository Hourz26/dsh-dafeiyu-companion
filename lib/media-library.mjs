import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { join, extname, basename, resolve, sep } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { computeImageDHash } from './media-sense.mjs'
import { tokenizeCjk } from './shared/vector-text.mjs'
import { posixQuote, assertSafeAndroidDir } from './shared/adb-utils.mjs'
import { assertSafeLocalPath } from './shared/net-safe.mjs'

const execFileAsync = promisify(execFile)

export const DEFAULT_PHONE_GALLERY_DIR = '/sdcard/Pictures/Dafeiyu'
export const PHONE_SYNC_ROLES = new Set(['self_appearance', 'memory', 'meme', 'phone'])
export const SELF_LABEL_RE = /(?:自拍|立绘|长相|长啥样|头像|全身照|大肥鱼|小鲸鱼|我自己.*样子|自己的样子|自己的照片)/
const VALID_ROLES = new Set(['self_appearance', 'memory', 'meme', 'sticker', 'phone', 'inbound'])
const SELF_APPEARANCE_RE = /(?:你长啥样|你长什么样|你长什么样子|你的样子|你的长相|长啥样|立绘|自拍|全身照|你穿的|女仆装|鲸鱼尾|蓝发|呆毛|鱼鳍|看看你|画.*自己|画一张.*你|画张.*你|你自己的照片)/i

function extFromMime(mime = '', fallbackPath = '') {
  const m = String(mime || '').toLowerCase()
  if (m.includes('png')) return 'png'
  if (m.includes('webp')) return 'webp'
  if (m.includes('gif')) return 'gif'
  if (m.includes('jpeg') || m.includes('jpg')) return 'jpg'
  const ext = extname(String(fallbackPath || '')).replace(/^\./, '').toLowerCase()
  if (['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext)) return ext === 'jpeg' ? 'jpg' : ext
  return 'jpg'
}

function mimeFromExt(ext = '') {
  const e = String(ext || '').replace(/^\./, '').toLowerCase()
  if (e === 'png') return 'image/png'
  if (e === 'webp') return 'image/webp'
  if (e === 'gif') return 'image/gif'
  return 'image/jpeg'
}

function parseRoles(raw) {
  if (Array.isArray(raw)) {
    return [...new Set(raw.map(x => String(x || '').trim()).filter(x => VALID_ROLES.has(x)))]
  }
  try {
    const arr = JSON.parse(String(raw || '[]'))
    if (Array.isArray(arr)) return [...new Set(arr.map(x => String(x || '').trim()).filter(x => VALID_ROLES.has(x)))]
  } catch {}
  return []
}

function mergeRoles(a = [], b = []) {
  return [...new Set([...parseRoles(a), ...parseRoles(b)])]
}

function shouldSyncRolesToPhone(roles = []) {
  const list = parseRoles(roles)
  if (!list.length) return false
  // 表情包不同步到手机相册；仅当包含 self_appearance / memory / meme / phone 角色时才同步
  return list.some(r => PHONE_SYNC_ROLES.has(r))
}

function safePhoneFileName(id, ext) {
  const cleanId = String(id || 'img').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'img'
  const cleanExt = String(ext || 'jpg').replace(/[^a-z0-9]/gi, '').toLowerCase() || 'jpg'
  return `${cleanId}.${cleanExt}`
}

function overlap(aSet, bSet) {
  if (!aSet.size || !bSet.size) return 0
  let hit = 0
  for (const t of aSet) if (bSet.has(t)) hit++
  return hit / Math.sqrt(aSet.size * bSet.size)
}

function hydrateRow(row) {
  if (!row) return null
  return {
    ...row,
    roles: parseRoles(row.roles_json),
  }
}

export function createMediaLibrary({
  store,
  now = () => Date.now(),
  logger = console,
  getPhoneSerial = null,
  phoneDir = DEFAULT_PHONE_GALLERY_DIR,
} = {}) {
  const db = store?.db || null
  const dataDir = store?.dataDir || ''
  const libDir = dataDir ? join(dataDir, 'media-library') : ''
  const sessionCooldowns = new Map()

  if (db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS media_assets (
        id TEXT PRIMARY KEY,
        sha256 TEXT NOT NULL UNIQUE,
        dhash TEXT NOT NULL DEFAULT '',
        file_path TEXT NOT NULL,
        phone_path TEXT NOT NULL DEFAULT '',
        media_type TEXT NOT NULL DEFAULT 'image/jpeg',
        label TEXT NOT NULL DEFAULT '',
        caption TEXT NOT NULL DEFAULT '',
        keywords TEXT NOT NULL DEFAULT '',
        roles_json TEXT NOT NULL DEFAULT '[]',
        category TEXT NOT NULL DEFAULT 'general',
        scope_id TEXT NOT NULL DEFAULT 'global',
        source TEXT NOT NULL DEFAULT 'local',
        use_count INTEGER NOT NULL DEFAULT 0,
        last_used_at INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_media_assets_scope ON media_assets (scope_id, category, updated_at);
      CREATE INDEX IF NOT EXISTS idx_media_assets_phone ON media_assets (phone_path);
    `)
  }

  async function _runAdb(args, { serial = '', timeoutMs = 15000 } = {}) {
    const effSerial = String(serial || (typeof getPhoneSerial === 'function' ? getPhoneSerial() : '') || '').trim()
    const fullArgs = effSerial ? ['-s', effSerial, ...args] : args
    const { stdout, stderr } = await execFileAsync('adb', fullArgs, { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 })
    return { stdout: String(stdout || ''), stderr: String(stderr || '') }
  }

  async function _resolveActiveSerial(explicitSerial = '') {
    const s = String(explicitSerial || (typeof getPhoneSerial === 'function' ? getPhoneSerial() : '') || '').trim()
    if (s) return s
    const { stdout } = await execFileAsync('adb', ['devices'], { timeout: 6000 })
    const line = String(stdout || '')
      .split(/\r?\n/)
      .slice(1)
      .map(x => x.trim())
      .find(x => /\tdevice$/.test(x))
    return line ? line.split('\t')[0].trim() : ''
  }

  function isSafePhonePath(remotePath, baseDir = phoneDir) {
    const cleanBase = String(baseDir || '').replace(/\/+$/, '')
    const cleanPath = String(remotePath || '').trim()
    if (!cleanBase || !cleanPath) return false
    if (/[\0\r\n$`'";|&<>]/.test(cleanPath) || cleanPath.split('/').includes('..')) return false
    return cleanPath.startsWith(`${cleanBase}/`) && cleanPath.length > cleanBase.length + 1
  }

  async function pushAssetToPhone(row, { serial = '', targetDir = phoneDir } = {}) {
    if (!db || !row?.file_path || !existsSync(row.file_path)) return { ok: false, reason: '本地文件不存在' }
    const roles = parseRoles(row.roles_json || row.roles)
    if (!shouldSyncRolesToPhone(roles)) return { ok: false, skipped: true, reason: '表情包不同步到手机相册' }
    const activeSerial = await _resolveActiveSerial(serial).catch(() => '')
    if (!activeSerial) return { ok: false, reason: '未检测到在线 ADB 手机设备' }

    let cleanDir
    try {
      cleanDir = assertSafeAndroidDir(targetDir || phoneDir)
    } catch {
      return { ok: false, reason: '非法的手机目标目录' }
    }
    const ext = extFromMime(row.media_type, row.file_path)
    const candidatePath = row.phone_path && isSafePhonePath(row.phone_path, cleanDir)
      ? row.phone_path
      : `${cleanDir}/${safePhoneFileName(row.id, ext)}`
    const remotePath = candidatePath
    await _runAdb(['shell', `mkdir -p ${posixQuote(cleanDir)}`], { serial: activeSerial })
    await _runAdb(['push', row.file_path, remotePath], { serial: activeSerial, timeoutMs: 25000 })
    await _runAdb(
      ['shell', `am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d ${posixQuote(`file://${remotePath}`)}`],
      { serial: activeSerial, timeoutMs: 8000 }
    ).catch(() => {})
    db.prepare('UPDATE media_assets SET phone_path = ?, updated_at = ? WHERE id = ?').run(remotePath, now(), row.id)
    return { ok: true, phone_path: remotePath }
  }

  async function saveAsset({
    bytes = null,
    filePath = '',
    mediaType = '',
    label = '',
    caption = '',
    keywords = '',
    roles = ['memory'],
    category = 'general',
    scopeId = '',
    source = 'local',
    phonePath = '',
    syncToPhone = true,
  } = {}) {
    if (!db) throw new Error('统一图片库数据库未就绪')
    let buf = bytes ? (Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes)) : null
    let safeInputPath = ''
    if (filePath) {
      safeInputPath = assertSafeLocalPath(filePath, [], { mustExist: false, denySensitive: true })
    }
    if (!buf && safeInputPath && existsSync(safeInputPath)) {
      buf = readFileSync(safeInputPath)
    }
    if (!buf || !buf.length) throw new Error('没有可用的图片数据')
    if (buf.length > 10 * 1024 * 1024) throw new Error('图片体积超过 10MB 上限')

    const rawLabel = String(label || '').trim().slice(0, 80)
    const cleanLabel = rawLabel || '未命名图片'
    const cleanCaption = String(caption || '').trim().slice(0, 260)
    const cleanKeywords = String(keywords || '').trim().slice(0, 200)
    const rawCat = String(category || '').trim()
    const cleanCat = (rawCat && rawCat !== 'general' && ['self_appearance', 'owner', 'pet', 'item', 'scene', 'meme', 'sticker', 'phone'].includes(rawCat))
      ? rawCat
      : (SELF_LABEL_RE.test(cleanLabel) ? 'self_appearance' : 'general')
    const baseRoles = mergeRoles(roles, cleanCat === 'self_appearance' ? ['self_appearance', 'memory'] : [])
    const finalRoles = baseRoles.length ? baseRoles : ['memory']
    const rawScope = String(scopeId || '').trim()
    const cleanScope = rawScope || 'global'

    const sha = createHash('sha256').update(buf).digest('hex')
    const ext = extFromMime(mediaType, safeInputPath)
    const mime = mediaType || mimeFromExt(ext)
    const dhash = await computeImageDHash(buf).catch(() => '')

    let savedPath = safeInputPath
    if ((!savedPath || !existsSync(savedPath)) && libDir) {
      mkdirSync(libDir, { recursive: true })
      savedPath = join(libDir, `${sha.slice(0, 24)}.${ext}`)
      if (!existsSync(savedPath)) {
        writeFileSync(savedPath, buf)
      }
    }

    const ts = now()
    const existing = db.prepare('SELECT * FROM media_assets WHERE sha256 = ?').get(sha)
    let row = null
    if (existing) {
      const mergedRoles = mergeRoles(existing.roles_json, finalRoles)
      const nextCat = cleanCat !== 'general' ? cleanCat : existing.category
      const nextLabel = (rawLabel && rawLabel !== '未命名图片') ? rawLabel : (existing.label || cleanLabel)
      const nextScope = rawScope ? cleanScope : (existing.scope_id || 'global')
      db.prepare(`
        UPDATE media_assets
        SET label = ?, caption = ?, keywords = ?, roles_json = ?, category = ?,
            file_path = ?, media_type = ?, dhash = ?, phone_path = ?, scope_id = ?, updated_at = ?
        WHERE id = ?
      `).run(
        nextLabel,
        cleanCaption || existing.caption,
        cleanKeywords || existing.keywords,
        JSON.stringify(mergedRoles),
        nextCat,
        savedPath || existing.file_path,
        mime || existing.media_type,
        dhash || existing.dhash,
        phonePath || existing.phone_path,
        nextScope,
        ts,
        existing.id
      )
      row = db.prepare('SELECT * FROM media_assets WHERE id = ?').get(existing.id)
    } else {
      const id = `ma_${randomUUID().replace(/-/g, '').slice(0, 12)}`
      db.prepare(`
        INSERT INTO media_assets
          (id, sha256, dhash, file_path, phone_path, media_type, label, caption, keywords, roles_json, category, scope_id, source, use_count, last_used_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)
      `).run(
        id, sha, dhash, savedPath, String(phonePath || ''), mime,
        cleanLabel, cleanCaption, cleanKeywords, JSON.stringify(finalRoles),
        cleanCat, cleanScope, String(source || 'local'), ts, ts
      )
      row = db.prepare('SELECT * FROM media_assets WHERE id = ?').get(id)
    }

    if (syncToPhone && row && !row.phone_path && shouldSyncRolesToPhone(row.roles_json)) {
      await pushAssetToPhone(row).catch(() => {})
      row = db.prepare('SELECT * FROM media_assets WHERE id = ?').get(row.id)
    }
    return hydrateRow(row)
  }

  /**
   * 幂等索引旧表（visual_memories / meme_assets / sticker_assets）到统一 media_assets，不移动/破坏原文件
   */
  function syncLegacyTables() {
    if (!db) return { visual: 0, meme: 0, sticker: 0 }
    const ts = now()
    const counts = { visual: 0, meme: 0, sticker: 0 }
    const tableExists = (name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name))

    const upsertIndexed = ({ sha, dhash = '', filePath, mediaType = 'image/jpeg', label = '', caption = '', keywords = '', roles = [], category = 'general', scopeId = 'global', source = 'legacy', useCount = 0, createdAt = ts }) => {
      if (!filePath || !existsSync(filePath)) return false
      let effSha = String(sha || '').trim()
      if (!effSha) {
        try { effSha = createHash('sha256').update(readFileSync(filePath)).digest('hex') } catch { return false }
      }
      const existing = db.prepare('SELECT * FROM media_assets WHERE sha256 = ?').get(effSha)
      if (existing) {
        const merged = mergeRoles(existing.roles_json, roles)
        db.prepare(`
          UPDATE media_assets
          SET roles_json = ?, label = CASE WHEN label = '' OR label = '未命名图片' THEN ? ELSE label END,
              caption = CASE WHEN caption = '' THEN ? ELSE caption END,
              keywords = CASE WHEN keywords = '' THEN ? ELSE keywords END,
              dhash = CASE WHEN dhash = '' THEN ? ELSE dhash END
          WHERE id = ?
        `).run(JSON.stringify(merged), label, caption, keywords, dhash, existing.id)
        return false
      }
      const id = `ma_${randomUUID().replace(/-/g, '').slice(0, 12)}`
      db.prepare(`
        INSERT INTO media_assets
          (id, sha256, dhash, file_path, phone_path, media_type, label, caption, keywords, roles_json, category, scope_id, source, use_count, last_used_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
      `).run(
        id, effSha, dhash, filePath, mediaType || mimeFromExt(extname(filePath)),
        String(label || '').slice(0, 80) || basename(filePath),
        String(caption || '').slice(0, 260),
        String(keywords || '').slice(0, 200),
        JSON.stringify(mergeRoles([], roles)),
        category, scopeId, source, Number(useCount || 0), Number(createdAt || ts), ts
      )
      return true
    }

    if (tableExists('visual_memories')) {
      for (const r of db.prepare('SELECT * FROM visual_memories').all()) {
        const roles = r.category === 'self_appearance' ? ['self_appearance', 'memory'] : ['memory']
        if (upsertIndexed({
          sha: r.sha256, dhash: r.dhash || '', filePath: r.file_path, mediaType: r.media_type,
          label: r.label, caption: r.caption, keywords: r.keywords, roles,
          category: r.category || 'general', scopeId: r.scope_id || 'global',
          source: 'visual_memory', useCount: r.use_count, createdAt: r.created_at,
        })) counts.visual++
      }
    }

    if (tableExists('meme_assets')) {
      for (const r of db.prepare('SELECT * FROM meme_assets').all()) {
        const kw = [r.vibe, r.tags, r.visible_text].filter(Boolean).join(',')
        if (upsertIndexed({
          sha: r.content_hash, filePath: r.file_path, mediaType: r.media_type,
          label: r.name, caption: r.caption || r.use_when || '', keywords: kw, roles: ['meme'],
          category: 'meme', scopeId: 'global', source: r.source_type || 'meme',
          useCount: r.use_count, createdAt: r.created_at,
        })) counts.meme++
      }
    }

    if (tableExists('sticker_assets')) {
      for (const r of db.prepare('SELECT * FROM sticker_assets').all()) {
        const kw = [r.emotion, r.tags, r.pack_name].filter(Boolean).join(',')
        if (upsertIndexed({
          sha: r.content_hash, filePath: r.file_path, mediaType: r.media_type,
          label: r.name, caption: r.caption || r.use_when || '', keywords: kw, roles: ['sticker'],
          category: 'sticker', scopeId: 'global', source: r.source_type || 'sticker',
          useCount: r.use_count, createdAt: r.created_at,
        })) counts.sticker++
      }
    }
    return counts
  }

  function list({ role = '', category = '', scopeId = '', limit = 50 } = {}) {
    if (!db) return []
    const conds = []
    const params = []
    if (scopeId) {
      conds.push('(scope_id = ? OR scope_id = ?)')
      params.push('global', scopeId)
    }
    if (category) {
      conds.push('category = ?')
      params.push(category)
    }
    const wantRoles = role ? (Array.isArray(role) ? role.map(String).filter(Boolean) : [String(role)]) : []
    if (wantRoles.length) {
      // 在 SQL 层先过滤 roles_json 再 LIMIT，防止大量表情包挤掉视觉记忆/自拍
      const roleConds = wantRoles.map(() => 'roles_json LIKE ?')
      conds.push(`(${roleConds.join(' OR ')})`)
      for (const wr of wantRoles) params.push(`%"${wr}"%`)
    }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : ''
    let rows = db.prepare(`SELECT * FROM media_assets ${where} ORDER BY updated_at DESC LIMIT ?`)
      .all(...params, Math.max(1, Math.min(500, Number(limit) || 50)))
      .map(hydrateRow)
    if (wantRoles.length) {
      rows = rows.filter(r => r.roles.some(x => wantRoles.includes(x)))
    }
    return rows
  }

  function get(id) {
    if (!db || !id) return null
    return hydrateRow(db.prepare('SELECT * FROM media_assets WHERE id = ?').get(String(id)))
  }

  async function remove(id, { deleteFile = false, deleteFromPhone = false } = {}) {
    if (!db || !id) return { ok: false, deleted: false }
    const row = get(id)
    if (!row) return { ok: true, deleted: false }
    db.prepare('DELETE FROM media_assets WHERE id = ?').run(row.id)
    const absLib = libDir ? resolve(libDir) : ''
    const absFile = row.file_path ? resolve(row.file_path) : ''
    if (deleteFile && absFile && absLib && absFile.startsWith(absLib + sep) && existsSync(absFile)) {
      try {
        const refCnt = db.prepare('SELECT count(*) AS n FROM media_assets WHERE file_path = ?').get(row.file_path)?.n || 0
        if (refCnt === 0) unlinkSync(absFile)
      } catch {}
    }
    if (deleteFromPhone && row.phone_path && isSafePhonePath(row.phone_path, phoneDir)) {
      const activeSerial = await _resolveActiveSerial().catch(() => '')
      if (activeSerial) {
        await _runAdb(['shell', `rm -f ${posixQuote(row.phone_path)}`], { serial: activeSerial }).catch(() => {})
      }
    }
    return { ok: true, deleted: true, id: row.id }
  }

  function search({
    query = '',
    roles = [],
    category = '',
    scopeId = 'global',
    sessionId = '',
    cooldownMs = 0,
    limit = 3,
    recordUse = false,
  } = {}) {
    if (!db) return []
    const qClean = String(query || '').trim()
    if (qClean.length < 2) return []
    const qLower = qClean.toLowerCase()
    const qToks = tokenizeCjk(qClean)
    const ts = now()
    const wantRoles = Array.isArray(roles) ? roles.filter(Boolean) : (roles ? [String(roles)] : [])

    const candidates = list({ role: wantRoles.length ? wantRoles : '', category, scopeId, limit: 500 })
      .filter(r => {
        if (!r.file_path || !existsSync(r.file_path)) return false
        if (sessionId && cooldownMs > 0) {
          const lastAt = sessionCooldowns.get(`${sessionId}:${r.id}`) || 0
          if (ts - lastAt < cooldownMs) return false
        }
        return true
      })
    if (!candidates.length) return []

    const askSelfAppearance = SELF_APPEARANCE_RE.test(qClean)
    const scored = []
    for (const r of candidates) {
      let score = 0
      const labelLower = String(r.label || '').toLowerCase()
      const isSelf = r.category === 'self_appearance' || r.roles.includes('self_appearance')
      if (isSelf && askSelfAppearance) {
        score = Math.max(score, 0.92)
      }
      if (labelLower.length >= 2 && qLower.includes(labelLower)) {
        score = Math.max(score, 0.88)
      }
      const kwList = String(r.keywords || '')
        .split(/[,，、;\s|]+/)
        .map(x => x.trim().toLowerCase())
        .filter(x => x.length >= 2)
      if (kwList.some(k => qLower.includes(k))) {
        score = Math.max(score, 0.85)
      }
      const lex = overlap(qToks, tokenizeCjk(`${r.label} ${r.keywords} ${r.caption}`))
      if (lex >= 0.34) {
        score = Math.max(score, lex)
      }
      if (score >= 0.34) {
        scored.push({ ...r, score: Number(score.toFixed(3)) })
      }
    }

    scored.sort((a, b) => b.score - a.score || b.updated_at - a.updated_at)
    const picked = scored.slice(0, Math.max(1, Number(limit) || 1))
    if (recordUse && picked.length) {
      for (const p of picked) {
        try {
          db.prepare('UPDATE media_assets SET use_count = use_count + 1, last_used_at = ? WHERE id = ?').run(ts, p.id)
          if (sessionId) {
            if (sessionCooldowns.size >= 500) {
              const oldestKey = sessionCooldowns.keys().next().value
              if (oldestKey !== undefined) sessionCooldowns.delete(oldestKey)
            }
            sessionCooldowns.set(`${sessionId}:${p.id}`, ts)
          }
        } catch (err) {
          logger.warn?.('[media-library] mark used failed:', err?.message || err)
        }
      }
    }
    return picked
  }

  /**
   * 与手机专用相册目录（默认 /sdcard/Pictures/Dafeiyu）双向同步：
   * - push：仅推送 self_appearance / memory / meme（绝不推送 sticker 表情包）
   * - pull：拉取手机专用目录里新增的图片并入库（roles=['phone','memory']）
   */
  async function syncPhoneGallery({ serial = '', targetDir = phoneDir, direction = 'both' } = {}) {
    if (!db) return { ok: false, reason: '数据库未就绪' }
    const activeSerial = await _resolveActiveSerial(serial).catch(() => '')
    if (!activeSerial) return { ok: false, reason: '未检测到在线 ADB 手机设备', phoneDir: targetDir }

    let cleanDir
    try {
      cleanDir = assertSafeAndroidDir(targetDir || phoneDir)
    } catch {
      return { ok: false, reason: '非法的手机同步目录' }
    }
    await _runAdb(['shell', `mkdir -p ${posixQuote(cleanDir)}`], { serial: activeSerial })

    const pushed = []
    const pulled = []
    const errors = []

    // 列出手机专用目录中已有文件名
    const { stdout: lsOut } = await _runAdb(['shell', `ls -1 ${posixQuote(cleanDir)} 2>/dev/null || true`], { serial: activeSerial })
    const remoteFiles = new Set(
      lsOut.split(/\r?\n/).map(x => x.trim()).filter(x => /\.(png|jpe?g|webp|gif)$/i.test(x))
    )

    // 1. Local -> Phone (仅推送 memory / self_appearance / meme，跳过 sticker)
    if (direction === 'both' || direction === 'push') {
      const all = list({ limit: 500 })
      for (const item of all) {
        if (!shouldSyncRolesToPhone(item.roles)) continue
        if (!item.file_path || !existsSync(item.file_path)) continue
        const expectedName = item.phone_path ? basename(item.phone_path) : safePhoneFileName(item.id, extFromMime(item.media_type, item.file_path))
        if (remoteFiles.has(expectedName) && item.phone_path) continue
        try {
          const res = await pushAssetToPhone(item, { serial: activeSerial, targetDir: cleanDir })
          if (res.ok) {
            pushed.push({ id: item.id, label: item.label, phone_path: res.phone_path })
            remoteFiles.add(basename(res.phone_path))
          }
        } catch (err) {
          errors.push(`push ${item.id}: ${err?.message || err}`)
        }
      }
    }

    // 2. Phone -> Local (拉取手机专用目录里的新图)
    if (direction === 'both' || direction === 'pull') {
      const knownPhonePaths = new Set(
        db.prepare("SELECT phone_path FROM media_assets WHERE phone_path != ''").all().map(r => r.phone_path)
      )
      if (libDir) mkdirSync(libDir, { recursive: true })
      for (const fname of remoteFiles) {
        const remotePath = `${cleanDir}/${fname}`
        if (knownPhonePaths.has(remotePath)) continue
        const tmpLocal = join(libDir || '/tmp', `phone_pull_${Date.now()}_${fname.replace(/[^a-zA-Z0-9._-]/g, '_')}`)
        try {
          await _runAdb(['pull', remotePath, tmpLocal], { serial: activeSerial, timeoutMs: 25000 })
          if (!existsSync(tmpLocal)) continue
          const buf = readFileSync(tmpLocal)
          try { unlinkSync(tmpLocal) } catch {}
          const stem = fname.replace(/\.[^.]+$/, '')
          const saved = await saveAsset({
            bytes: buf,
            mediaType: mimeFromExt(extname(fname)),
            label: stem,
            caption: `来自手机相册 ${cleanDir}/${fname}`,
            keywords: `手机相册,${stem}`,
            roles: ['phone', 'memory'],
            category: 'phone',
            scopeId: 'global',
            source: 'phone_gallery',
            phonePath: remotePath,
            syncToPhone: false,
          })
          pulled.push({ id: saved.id, label: saved.label, phone_path: remotePath })
        } catch (err) {
          try { if (existsSync(tmpLocal)) unlinkSync(tmpLocal) } catch {}
          errors.push(`pull ${fname}: ${err?.message || err}`)
        }
      }
    }

    return {
      ok: true,
      serial: activeSerial,
      phoneDir: cleanDir,
      pushedCount: pushed.length,
      pulledCount: pulled.length,
      pushed,
      pulled,
      errors,
    }
  }

  function stats() {
    if (!db) return { total: 0, byRole: {}, syncedToPhone: 0 }
    const rows = db.prepare('SELECT roles_json, phone_path FROM media_assets').all()
    const byRole = {}
    let syncedToPhone = 0
    for (const r of rows) {
      if (r.phone_path) syncedToPhone++
      for (const role of parseRoles(r.roles_json)) {
        byRole[role] = (byRole[role] || 0) + 1
      }
    }
    return { total: rows.length, byRole, syncedToPhone, phoneDir }
  }

  return {
    saveAsset,
    syncLegacyTables,
    list,
    get,
    remove,
    search,
    pushAssetToPhone,
    syncPhoneGallery,
    stats,
    libDir,
    phoneDir,
  }
}
