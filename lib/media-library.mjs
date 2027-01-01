import { createHash, randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, statSync, symlinkSync, writeFileSync, unlinkSync } from 'node:fs'
import { join, extname, basename, resolve, sep } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { computeImageDHash } from './media-sense.mjs'
import { tokenizeCjk, float32ToBuffer, bufferToFloat32, cosineSimilarity, shanghaiNow } from './shared/vector-text.mjs'
import { canonicalMediaIdFromSha, formatMediaLine, normalizeMediaTags, sanitizeMediaTag } from './shared/media-format.mjs'
import { posixQuote, assertSafeAndroidDir } from './shared/adb-utils.mjs'
import { assertSafeLocalPath } from './shared/net-safe.mjs'

const execFileAsync = promisify(execFile)

export const DEFAULT_PHONE_GALLERY_DIR = '/sdcard/Pictures/Dafeiyu'
export const PHONE_SYNC_ROLES = new Set(['self_appearance', 'memory', 'meme', 'phone'])
export const SELF_LABEL_RE = /(?:自拍|立绘|长相|长啥样|头像|全身照|大肥鱼|小鲸鱼|我自己.*样子|自己的样子|自己的照片)/
const VALID_ROLES = new Set(['self_appearance', 'memory', 'meme', 'sticker', 'phone', 'inbound', 'tieba'])
export const VISUAL_MEMORY_ROLES = ['self_appearance', 'memory', 'inbound', 'tieba', 'meme', 'phone']
const SELF_APPEARANCE_RE = /(?:你长啥样|你长什么样|你长什么样子|你的样子|你的长相|长啥样|立绘|自拍|全身照|你穿的|女仆装|鲸鱼尾|蓝发|呆毛|鱼鳍|看看你|画.*自己|画一张.*你|画张.*你|你自己的照片)/i

/** 生成按北京时间排序的图片文件名：YYYYMMDD_HHMMSS_<sha8>.<ext> */
export function formatTimestampImageFileName({ timestampMs = Date.now(), sha256 = '', ext = 'jpg' } = {}) {
  const cal = shanghaiNow(timestampMs)
  const ymd = cal.date.replace(/-/g, '')
  const hms = cal.time.replace(/:/g, '')
  const shortSha = String(sha256 || '').toLowerCase().replace(/[^a-f0-9]/g, '').slice(0, 8) || randomUUID().slice(0, 8)
  const cleanExt = String(ext || 'jpg').replace(/^\./, '').toLowerCase() || 'jpg'
  return `${ymd}_${hms}_${shortSha}.${cleanExt}`
}

/** 生成北京时间展示时间戳：YYYY-MM-DD HH:MM:SS */
export function formatShanghaiTimestamp(timestampMs = Date.now()) {
  const cal = shanghaiNow(timestampMs)
  return `${cal.date} ${cal.time}`
}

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

function computeDefaultAutoSend(roles = []) {
  const list = parseRoles(roles)
  // 只有纯表情包允许 0-Token 概率自动发送；一旦带 meme/memory/inbound/self_appearance 均严禁自动乱发
  return list.includes('sticker') && !list.some(r => r === 'meme' || r === 'memory' || r === 'inbound' || r === 'self_appearance')
    ? 1
    : 0
}

function hydrateRow(row) {
  if (!row) return null
  const { embedding_blob, ...rest } = row
  const roles = parseRoles(row.roles_json)
  const tags = normalizeMediaTags(row.tags_json || [])
  return {
    ...rest,
    has_embedding: Boolean(embedding_blob && embedding_blob.byteLength > 0),
    roles,
    tags,
    auto_send: Number(row.auto_send || 0) ? 1 : 0,
    sync_phone: Number(row.sync_phone ?? (shouldSyncRolesToPhone(roles) ? 1 : 0)) ? 1 : 0,
  }
}

function buildEmbeddingDoc(row) {
  if (!row) return ''
  const parts = []
  const label = String(row.label || '').trim()
  if (label && label !== '未命名图片') parts.push(label)
  const emotion = String(row.emotion || '').trim()
  if (emotion && emotion !== '通用') parts.push(`情绪:${emotion}`)
  const visible = String(row.visible_text || '').trim()
  if (visible) parts.push(`配字:${visible}`)
  const caption = String(row.caption || '').trim()
  if (caption) parts.push(caption)
  const tags = normalizeMediaTags(row.tags_json || row.tags || [])
  if (tags.length) parts.push(tags.join(' '))
  const kw = String(row.keywords || '').trim()
  if (kw) parts.push(kw)
  const ctx = String(row.context_text || '').trim()
  if (ctx) parts.push(ctx)
  return parts.join(' | ').trim().slice(0, 560)
}

function safeSymlinkStem(raw = '') {
  const s = String(raw || '')
    .trim()
    .replace(/[\u0000-\u001f\\/:*?"<>|\s]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 24)
  return s && s !== '未命名图片' ? s : ''
}

function formatSourceTag(row) {
  const roles = parseRoles(row.roles_json || row.roles)
  const src = String(row.source || '')
  let kind = '图片记忆'
  if (roles.includes('self_appearance')) kind = '你的立绘'
  else if (roles.includes('tieba') || src === 'tieba') kind = '贴吧看过的图'
  else if (roles.includes('meme')) kind = '梗图'
  else if (roles.includes('phone') || src === 'phone_gallery') kind = '手机相册'
  else if (roles.includes('inbound') || src.startsWith('qq_') || src === 'inbound_backfill') kind = '对方发来'
  const ts = Number(row.created_at || row.updated_at || 0)
  if (!ts || roles.includes('self_appearance')) return kind
  const cal = shanghaiNow(ts)
  return `${kind} · ${cal.date.slice(5)} ${cal.hhmm}`
}

export function createMediaLibrary({
  store,
  workspaceDir = '',
  profileId = '',
  now = () => Date.now(),
  logger = console,
  getPhoneSerial = null,
  phoneDir = DEFAULT_PHONE_GALLERY_DIR,
  embedTexts = null,
  getEmbeddingModel = null,
  describeImage = null,
} = {}) {
  const db = store?.db || null
  const dataDir = store?.dataDir || ''
  const resolvedWorkspaceDir = String(workspaceDir || store?.workspaceDir || '').trim()
  const libDir = dataDir ? join(dataDir, 'media-library') : ''
  const sessionCooldowns = new Map()
  const vectorCache = new Map() // `${id}:${model}:${updated_at}` -> Float32Array
  let enrichChain = Promise.resolve()
  let workspaceSyncTimer = null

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
        context_text TEXT NOT NULL DEFAULT '',
        roles_json TEXT NOT NULL DEFAULT '[]',
        tags_json TEXT NOT NULL DEFAULT '[]',
        category TEXT NOT NULL DEFAULT 'general',
        scope_id TEXT NOT NULL DEFAULT 'global',
        source TEXT NOT NULL DEFAULT 'local',
        auto_send INTEGER NOT NULL DEFAULT 0,
        sync_phone INTEGER NOT NULL DEFAULT 0,
        profile_id TEXT NOT NULL DEFAULT '',
        pack_id TEXT NOT NULL DEFAULT '',
        emotion TEXT NOT NULL DEFAULT '',
        visible_text TEXT NOT NULL DEFAULT '',
        embedding_blob BLOB,
        embedding_model TEXT NOT NULL DEFAULT '',
        use_count INTEGER NOT NULL DEFAULT 0,
        last_used_at INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_media_assets_scope ON media_assets (scope_id, category, updated_at);
      CREATE INDEX IF NOT EXISTS idx_media_assets_phone ON media_assets (phone_path);
    `)
    // 安全增量迁移旧表缺失列
    try {
      const cols = new Set(db.prepare('PRAGMA table_info(media_assets)').all().map(c => c.name))
      if (!cols.has('context_text')) db.exec("ALTER TABLE media_assets ADD COLUMN context_text TEXT NOT NULL DEFAULT ''")
      if (!cols.has('embedding_blob')) db.exec('ALTER TABLE media_assets ADD COLUMN embedding_blob BLOB')
      if (!cols.has('embedding_model')) db.exec("ALTER TABLE media_assets ADD COLUMN embedding_model TEXT NOT NULL DEFAULT ''")
      if (!cols.has('tags_json')) db.exec("ALTER TABLE media_assets ADD COLUMN tags_json TEXT NOT NULL DEFAULT '[]'")
      if (!cols.has('auto_send')) {
        db.exec('ALTER TABLE media_assets ADD COLUMN auto_send INTEGER NOT NULL DEFAULT 0')
        db.exec("UPDATE media_assets SET auto_send = 1 WHERE roles_json LIKE '%\"sticker\"%' AND roles_json NOT LIKE '%\"meme\"%' AND roles_json NOT LIKE '%\"inbound\"%' AND roles_json NOT LIKE '%\"memory\"%'")
      }
      if (!cols.has('sync_phone')) {
        db.exec('ALTER TABLE media_assets ADD COLUMN sync_phone INTEGER NOT NULL DEFAULT 0')
        db.exec("UPDATE media_assets SET sync_phone = 1 WHERE roles_json LIKE '%\"self_appearance\"%' OR roles_json LIKE '%\"memory\"%' OR roles_json LIKE '%\"meme\"%' OR roles_json LIKE '%\"phone\"%'")
      }
      if (!cols.has('profile_id')) db.exec("ALTER TABLE media_assets ADD COLUMN profile_id TEXT NOT NULL DEFAULT ''")
      if (!cols.has('pack_id')) db.exec("ALTER TABLE media_assets ADD COLUMN pack_id TEXT NOT NULL DEFAULT ''")
      if (!cols.has('emotion')) db.exec("ALTER TABLE media_assets ADD COLUMN emotion TEXT NOT NULL DEFAULT ''")
      if (!cols.has('visible_text')) db.exec("ALTER TABLE media_assets ADD COLUMN visible_text TEXT NOT NULL DEFAULT ''")
    } catch (err) {
      logger.warn?.('[media-library] migrate columns skipped:', err?.message || err)
    }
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
    contextText = '',
    roles = ['memory'],
    tags = [],
    category = 'general',
    scopeId = '',
    source = 'local',
    phonePath = '',
    autoSend = null,
    syncPhone = null,
    assetProfileId = '',
    packId = '',
    emotion = '',
    visibleText = '',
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
    const cleanContext = String(contextText || '').replace(/\s+/gu, ' ').trim().slice(0, 220)
    const cleanEmotion = String(emotion || '').trim().slice(0, 30)
    const cleanVisible = String(visibleText || '').trim().slice(0, 200)
    const cleanPack = String(packId || '').trim().slice(0, 80)
    const cleanProfile = String(assetProfileId || profileId || '').trim().slice(0, 60)
    const rawCat = String(category || '').trim()
    const cleanCat = (rawCat && rawCat !== 'general' && ['self_appearance', 'owner', 'pet', 'item', 'scene', 'meme', 'sticker', 'phone', 'inbound', 'tieba'].includes(rawCat))
      ? rawCat
      : (SELF_LABEL_RE.test(cleanLabel) ? 'self_appearance' : 'general')
    const inputTags = normalizeMediaTags(tags)
    const roleTagsFromInput = inputTags.filter(t => VALID_ROLES.has(t))
    const openTags = inputTags.filter(t => !VALID_ROLES.has(t))
    const baseRoles = mergeRoles(roles, [...roleTagsFromInput, ...(cleanCat === 'self_appearance' ? ['self_appearance', 'memory'] : [])])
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
      const mergedTags = normalizeMediaTags([...normalizeMediaTags(existing.tags_json || []), ...openTags])
      const nextCat = cleanCat !== 'general' ? cleanCat : existing.category
      const nextLabel = (rawLabel && rawLabel !== '未命名图片') ? rawLabel : (existing.label || cleanLabel)
      const nextScope = rawScope && existing.scope_id === 'global'
        ? cleanScope
        : (rawScope ? cleanScope : (existing.scope_id || 'global'))
      const nextCaption = cleanCaption || existing.caption
      const nextKeywords = cleanKeywords || existing.keywords
      const nextContext = cleanContext || existing.context_text || ''
      const nextEmotion = cleanEmotion || existing.emotion || ''
      const nextVisible = cleanVisible || existing.visible_text || ''
      const nextPack = cleanPack || existing.pack_id || ''
      const nextProfile = cleanProfile || existing.profile_id || ''
      const nextAutoSend = autoSend === null || autoSend === undefined ? computeDefaultAutoSend(mergedRoles) : (autoSend ? 1 : 0)
      const nextSyncPhone = syncPhone === null || syncPhone === undefined ? (shouldSyncRolesToPhone(mergedRoles) ? 1 : 0) : (syncPhone ? 1 : 0)
      const textChanged = nextLabel !== existing.label || nextCaption !== existing.caption || nextKeywords !== existing.keywords || nextContext !== (existing.context_text || '') || JSON.stringify(mergedTags) !== (existing.tags_json || '[]')
      db.prepare(`
        UPDATE media_assets
        SET label = ?, caption = ?, keywords = ?, context_text = ?, roles_json = ?, tags_json = ?, category = ?,
            file_path = ?, media_type = ?, dhash = ?, phone_path = ?, scope_id = ?,
            auto_send = ?, sync_phone = ?, profile_id = ?, pack_id = ?, emotion = ?, visible_text = ?, updated_at = ?
            ${textChanged ? ", embedding_blob = NULL, embedding_model = ''" : ''}
        WHERE id = ?
      `).run(
        nextLabel,
        nextCaption,
        nextKeywords,
        nextContext,
        JSON.stringify(mergedRoles),
        JSON.stringify(mergedTags),
        nextCat,
        savedPath || existing.file_path,
        mime || existing.media_type,
        dhash || existing.dhash,
        phonePath || existing.phone_path,
        nextScope,
        nextAutoSend,
        nextSyncPhone,
        nextProfile,
        nextPack,
        nextEmotion,
        nextVisible,
        ts,
        existing.id
      )
      row = db.prepare('SELECT * FROM media_assets WHERE id = ?').get(existing.id)
    } else {
      const id = canonicalMediaIdFromSha(sha) || `ma_${randomUUID().replace(/-/g, '').slice(0, 12)}`
      const effAutoSend = autoSend === null || autoSend === undefined ? computeDefaultAutoSend(finalRoles) : (autoSend ? 1 : 0)
      const effSyncPhone = syncPhone === null || syncPhone === undefined ? (shouldSyncRolesToPhone(finalRoles) ? 1 : 0) : (syncPhone ? 1 : 0)
      db.prepare(`
        INSERT INTO media_assets
          (id, sha256, dhash, file_path, phone_path, media_type, label, caption, keywords, context_text, roles_json, tags_json, category, scope_id, source, auto_send, sync_phone, profile_id, pack_id, emotion, visible_text, use_count, last_used_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)
      `).run(
        id, sha, dhash, savedPath, String(phonePath || ''), mime,
        cleanLabel, cleanCaption, cleanKeywords, cleanContext, JSON.stringify(finalRoles), JSON.stringify(openTags),
        cleanCat, cleanScope, String(source || 'local'),
        effAutoSend, effSyncPhone, cleanProfile, cleanPack, cleanEmotion, cleanVisible,
        ts, ts
      )
      row = db.prepare('SELECT * FROM media_assets WHERE id = ?').get(id)
    }

    if (syncToPhone && row && !row.phone_path && (Number(row.sync_phone) === 1 || shouldSyncRolesToPhone(row.roles_json))) {
      await pushAssetToPhone(row).catch(() => {})
      row = db.prepare('SELECT * FROM media_assets WHERE id = ?').get(row.id)
    }
    scheduleWorkspaceSync()
    return hydrateRow(row)
  }

  function _upsertLegacyIndexed({
    sha,
    dhash = '',
    filePath,
    mediaType = 'image/jpeg',
    label = '',
    caption = '',
    keywords = '',
    roles = [],
    tags = [],
    category = 'general',
    scopeId = 'global',
    source = 'legacy',
    packId = '',
    emotion = '',
    visibleText = '',
    embeddingBlob = null,
    embeddingModel = '',
    useCount = 0,
    createdAt = now(),
  }) {
    if (!db || !filePath || !existsSync(filePath)) return false
    let effSha = String(sha || '').trim()
    if (!effSha) {
      try { effSha = createHash('sha256').update(readFileSync(filePath)).digest('hex') } catch { return false }
    }
    const ts = now()
    const cleanTags = normalizeMediaTags(tags).filter(t => !VALID_ROLES.has(t))
    const existing = db.prepare('SELECT * FROM media_assets WHERE sha256 = ?').get(effSha)
    const hasIncomingBlob = Boolean(embeddingBlob && embeddingBlob.byteLength > 0 && embeddingModel)
    if (existing) {
      const mergedRoles = mergeRoles(existing.roles_json, roles)
      const mergedTags = normalizeMediaTags([...normalizeMediaTags(existing.tags_json || []), ...cleanTags])
      const copyEmb = hasIncomingBlob && (!existing.embedding_blob || !existing.embedding_blob.byteLength)
      db.prepare(`
        UPDATE media_assets
        SET roles_json = ?, tags_json = ?,
            label = CASE WHEN label = '' OR label = '未命名图片' THEN ? ELSE label END,
            caption = CASE WHEN caption = '' THEN ? ELSE caption END,
            keywords = CASE WHEN keywords = '' THEN ? ELSE keywords END,
            dhash = CASE WHEN dhash = '' THEN ? ELSE dhash END,
            pack_id = CASE WHEN pack_id = '' THEN ? ELSE pack_id END,
            emotion = CASE WHEN emotion = '' THEN ? ELSE emotion END,
            visible_text = CASE WHEN visible_text = '' THEN ? ELSE visible_text END,
            auto_send = ?, sync_phone = ?
            ${copyEmb ? ', embedding_blob = ?, embedding_model = ?' : ''}
        WHERE id = ?
      `).run(
        JSON.stringify(mergedRoles),
        JSON.stringify(mergedTags),
        String(label || '').slice(0, 80),
        String(caption || '').slice(0, 260),
        String(keywords || '').slice(0, 200),
        dhash,
        String(packId || '').slice(0, 80),
        String(emotion || '').slice(0, 30),
        String(visibleText || '').slice(0, 200),
        computeDefaultAutoSend(mergedRoles),
        shouldSyncRolesToPhone(mergedRoles) ? 1 : 0,
        ...(copyEmb ? [embeddingBlob, String(embeddingModel)] : []),
        existing.id
      )
      return false
    }
    const id = canonicalMediaIdFromSha(effSha) || `ma_${randomUUID().replace(/-/g, '').slice(0, 12)}`
    const finalRoles = mergeRoles([], roles)
    db.prepare(`
      INSERT INTO media_assets
        (id, sha256, dhash, file_path, phone_path, media_type, label, caption, keywords, roles_json, tags_json, category, scope_id, source, auto_send, sync_phone, pack_id, emotion, visible_text, embedding_blob, embedding_model, use_count, last_used_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
    `).run(
      id, effSha, dhash, filePath, mediaType || mimeFromExt(extname(filePath)),
      String(label || '').slice(0, 80) || basename(filePath),
      String(caption || '').slice(0, 260),
      String(keywords || '').slice(0, 200),
      JSON.stringify(finalRoles),
      JSON.stringify(cleanTags),
      category, scopeId, source,
      computeDefaultAutoSend(finalRoles),
      shouldSyncRolesToPhone(finalRoles) ? 1 : 0,
      String(packId || '').slice(0, 80),
      String(emotion || '').slice(0, 30),
      String(visibleText || '').slice(0, 200),
      hasIncomingBlob ? embeddingBlob : null,
      hasIncomingBlob ? String(embeddingModel) : '',
      Number(useCount || 0), Number(createdAt || ts), ts
    )
    return true
  }

  function syncStickerRow(r) {
    if (!r || !r.file_path) return false
    const kw = [r.emotion, r.tags, r.pack_name].filter(Boolean).join(',')
    const ok = _upsertLegacyIndexed({
      sha: r.content_hash,
      filePath: r.file_path,
      mediaType: r.media_type,
      label: r.name,
      caption: r.caption || r.use_when || '',
      keywords: kw,
      roles: ['sticker'],
      tags: normalizeMediaTags([r.emotion, r.category, ...(String(r.tags || '').split(/\s+/))]),
      category: 'sticker',
      scopeId: 'global',
      source: r.source_type || 'sticker',
      packId: r.pack_id || '',
      emotion: r.emotion || '',
      visibleText: r.visible_text || '',
      embeddingBlob: r.embedding_blob || null,
      embeddingModel: r.embedding_model || '',
      useCount: r.use_count,
      createdAt: r.created_at,
    })
    scheduleWorkspaceSync()
    return ok
  }

  function syncMemeRow(r) {
    if (!r || !r.file_path) return false
    const kw = [r.vibe, r.tags, r.visible_text].filter(Boolean).join(',')
    const ok = _upsertLegacyIndexed({
      sha: r.content_hash,
      filePath: r.file_path,
      mediaType: r.media_type,
      label: r.name,
      caption: r.caption || r.use_when || '',
      keywords: kw,
      roles: ['meme'],
      tags: normalizeMediaTags([r.vibe, ...(String(r.tags || '').split(/\s+/))]),
      category: 'meme',
      scopeId: 'global',
      source: r.source_type || 'meme',
      emotion: r.vibe || '',
      visibleText: r.visible_text || '',
      embeddingBlob: r.embedding_blob || null,
      embeddingModel: r.embedding_model || '',
      useCount: r.use_count,
      createdAt: r.created_at,
    })
    scheduleWorkspaceSync()
    return ok
  }

  /**
   * 幂等索引旧表（visual_memories / meme_assets / sticker_assets）到统一 media_assets，不移动/破坏原文件，同时复用已有向量
   */
  function syncLegacyTables() {
    if (!db) return { visual: 0, meme: 0, sticker: 0 }
    const counts = { visual: 0, meme: 0, sticker: 0 }
    const tableExists = (name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name))

    if (tableExists('visual_memories')) {
      for (const r of db.prepare('SELECT * FROM visual_memories').all()) {
        const roles = r.category === 'self_appearance' ? ['self_appearance', 'memory'] : ['memory']
        if (_upsertLegacyIndexed({
          sha: r.sha256, dhash: r.dhash || '', filePath: r.file_path, mediaType: r.media_type,
          label: r.label, caption: r.caption, keywords: r.keywords, roles,
          tags: normalizeMediaTags(r.keywords),
          category: r.category || 'general', scopeId: r.scope_id || 'global',
          source: 'visual_memory', useCount: r.use_count, createdAt: r.created_at,
        })) counts.visual++
      }
    }

    if (tableExists('meme_assets')) {
      for (const r of db.prepare('SELECT * FROM meme_assets').all()) {
        if (syncMemeRow(r)) counts.meme++
      }
    }

    if (tableExists('sticker_assets')) {
      for (const r of db.prepare('SELECT * FROM sticker_assets').all()) {
        if (syncStickerRow(r)) counts.sticker++
      }
    }
    return counts
  }

  // 注册 store 实时双写钩子：运行时新增/更新/向量化表情包与梗图自动同步到统一 media_assets
  if (store && typeof store.setMediaSyncHook === 'function') {
    store.setMediaSyncHook((kind, row) => {
      if (kind === 'sticker') syncStickerRow(row)
      else if (kind === 'meme') syncMemeRow(row)
    })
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
    const raw = String(id).trim()
    let row = db.prepare('SELECT * FROM media_assets WHERE id = ?').get(raw)
    if (!row) {
      row = db.prepare('SELECT * FROM media_assets WHERE file_path = ? ORDER BY updated_at DESC LIMIT 1').get(raw)
    }
    if (!row) {
      const cleanHex = raw.toLowerCase().replace(/^#/, '').replace(/^(?:img_|ma_|m_)/, '').replace(/^sha256:/, '')
      if (cleanHex.length >= 6 && /^[a-f0-9]+$/.test(cleanHex)) {
        row = db.prepare('SELECT * FROM media_assets WHERE sha256 LIKE ? ORDER BY updated_at DESC LIMIT 1').get(`${cleanHex}%`)
      }
    }
    return hydrateRow(row)
  }

  function _decodeCachedVector(row) {
    if (!row?.embedding_blob || !row.embedding_blob.byteLength) return null
    const key = `${row.id}:${row.embedding_model || ''}:${row.updated_at || 0}`
    let vec = vectorCache.get(key)
    if (!vec) {
      vec = bufferToFloat32(row.embedding_blob)
      if (!vec.length) return null
      if (vectorCache.size >= 600) {
        const oldest = vectorCache.keys().next().value
        if (oldest !== undefined) vectorCache.delete(oldest)
      }
      vectorCache.set(key, vec)
    }
    return vec
  }

  function _currentEmbedModel() {
    try {
      const m = typeof getEmbeddingModel === 'function' ? String(getEmbeddingModel() || '').trim() : ''
      return m || 'BAAI/bge-m3'
    } catch {
      return 'BAAI/bge-m3'
    }
  }

  /** 为单条图片资产计算并落库语义向量 */
  async function embedAsset(id) {
    if (!db || !id || typeof embedTexts !== 'function') return { ok: false, skipped: true }
    const row = db.prepare('SELECT * FROM media_assets WHERE id = ?').get(String(id))
    if (!row) return { ok: false, reason: 'not_found' }
    const doc = buildEmbeddingDoc(row)
    if (!doc) return { ok: false, skipped: true, reason: 'empty_doc' }
    try {
      const vecs = await embedTexts([doc])
      const vec = vecs?.[0]
      if (!vec || !vec.length) return { ok: false, reason: 'empty_vector' }
      const model = _currentEmbedModel()
      const blob = float32ToBuffer(vec)
      db.prepare('UPDATE media_assets SET embedding_blob = ?, embedding_model = ? WHERE id = ?').run(blob, model, row.id)
      vectorCache.set(`${row.id}:${model}:${row.updated_at || 0}`, vec instanceof Float32Array ? vec : Float32Array.from(vec))
      return { ok: true, id: row.id, dim: vec.length, model }
    } catch (err) {
      logger.warn?.('[media-library] embedAsset 跳过:', err?.message || err)
      return { ok: false, error: err?.message || String(err) }
    }
  }

  /** 后台批量为缺向量的非纯表情包图片补齐描述与语义向量 */
  async function embedMissing({ roles = VISUAL_MEMORY_ROLES, limit = 30, autoCaption = true } = {}) {
    if (!db) return { ok: false, processed: 0 }
    const model = _currentEmbedModel()
    const roleConds = roles.map(() => 'roles_json LIKE ?').join(' OR ')
    const params = roles.map(r => `%"${r}"%`)
    const rows = db.prepare(`
      SELECT * FROM media_assets
      WHERE (${roleConds}) AND (embedding_blob IS NULL OR embedding_model != ?)
      ORDER BY updated_at DESC
      LIMIT ?
    `).all(...params, model, Math.max(1, Math.min(100, Number(limit) || 30)))

    let captioned = 0
    let embedded = 0
    for (const row of rows) {
      let cur = row
      if (autoCaption && !String(cur.caption || '').trim() && typeof describeImage === 'function' && cur.file_path && existsSync(cur.file_path)) {
        try {
          const bytes = readFileSync(cur.file_path)
          const desc = await describeImage({ bytes, mediaType: cur.media_type, contextText: cur.context_text || '' })
          const cap = String(desc?.caption || '').trim().slice(0, 260)
          const lbl = String(desc?.label || '').trim().slice(0, 80)
          const kw = String(desc?.keywords || '').trim().slice(0, 200)
          if (cap || lbl) {
            const nextLabel = (cur.label && cur.label !== '未命名图片' && !/^[a-f0-9]{12,}/i.test(cur.label)) ? cur.label : (lbl || cur.label)
            db.prepare('UPDATE media_assets SET label = ?, caption = ?, keywords = ?, updated_at = ? WHERE id = ?')
              .run(nextLabel, cap || cur.caption, kw || cur.keywords, now(), cur.id)
            cur = db.prepare('SELECT * FROM media_assets WHERE id = ?').get(cur.id)
            captioned++
          }
        } catch {}
      }
      if (buildEmbeddingDoc(cur)) {
        const res = await embedAsset(cur.id)
        if (res.ok) embedded++
      }
    }
    return { ok: true, scanned: rows.length, captioned, embedded }
  }

  /** 更新已有图片的标签/描述/上下文并重算向量（纠错或反搜认出人物后调用） */
  async function updateAssetMeta(idOrSha, { label = '', caption = '', keywords = '', contextText = '', addTags = [], removeTags = [] } = {}) {
    return await setTags(idOrSha, { label, caption, keywords, contextText, addTags, removeTags, syncToPhone: false })
  }

  /**
   * 统一多标签与元数据更新：
   * - addTags / removeTags 同时识别内置角色（self_appearance/memory/meme/sticker/phone/inbound/tieba）与开放语义标签（人物/IP/梗点）
   * - 自动维护 auto_send / sync_phone 硬策略，重算向量，并刷新工作区 INDEX.md 与 by-tag/ 符号链接
   */
  async function setTags(idOrSha, {
    addTags = [],
    removeTags = [],
    label = '',
    caption = '',
    keywords = '',
    contextText = '',
    emotion = '',
    visibleText = '',
    scopeId = '',
    autoSend = null,
    syncPhone = null,
    syncToPhone = true,
  } = {}) {
    const row = get(idOrSha)
    if (!row || !db) return null
    const rawAdd = normalizeMediaTags(addTags)
    const rawRemove = new Set(normalizeMediaTags(removeTags).map(t => t.toLowerCase()))

    let nextRoles = parseRoles(row.roles_json || row.roles).filter(r => !rawRemove.has(r.toLowerCase()))
    let nextTags = normalizeMediaTags(row.tags_json || row.tags || []).filter(t => !rawRemove.has(t.toLowerCase()))
    for (const t of rawAdd) {
      if (VALID_ROLES.has(t)) {
        if (!nextRoles.includes(t)) nextRoles.push(t)
      } else {
        nextTags.push(t)
      }
    }
    if (!nextRoles.length) nextRoles = ['memory']
    nextTags = normalizeMediaTags(nextTags).filter(t => !VALID_ROLES.has(t))

    const nextLabel = String(label || '').trim().slice(0, 80) || row.label
    const nextCaption = String(caption || '').trim().slice(0, 260) || row.caption
    const mergedKw = keywords
      ? String(keywords).trim().slice(0, 200)
      : (row.keywords || nextTags.join(',').slice(0, 200))
    const nextContext = String(contextText || '').replace(/\s+/gu, ' ').trim().slice(0, 220) || row.context_text || ''
    const nextEmotion = String(emotion || '').trim().slice(0, 30) || row.emotion || ''
    const nextVisible = String(visibleText || '').trim().slice(0, 200) || row.visible_text || ''
    const nextScope = String(scopeId || '').trim() || row.scope_id || 'global'
    let nextCat = row.category || 'general'
    if (nextRoles.includes('self_appearance') || SELF_LABEL_RE.test(nextLabel)) {
      if (!nextRoles.includes('self_appearance')) nextRoles.push('self_appearance')
      nextCat = 'self_appearance'
    } else if (nextRoles.includes('meme')) {
      nextCat = 'meme'
    } else if (nextRoles.includes('memory')) {
      nextCat = 'memory'
    }
    const explicitSticker = rawAdd.includes('sticker') && !rawAdd.includes('meme') && !rawAdd.includes('self_appearance')
    const nextAutoSend = autoSend === null || autoSend === undefined
      ? (explicitSticker ? 1 : computeDefaultAutoSend(nextRoles))
      : (autoSend ? 1 : 0)
    const nextSyncPhone = syncPhone === null || syncPhone === undefined ? (shouldSyncRolesToPhone(nextRoles) ? 1 : 0) : (syncPhone ? 1 : 0)

    db.prepare(`
      UPDATE media_assets
      SET label = ?, caption = ?, keywords = ?, context_text = ?,
          roles_json = ?, tags_json = ?, category = ?, scope_id = ?,
          emotion = ?, visible_text = ?, auto_send = ?, sync_phone = ?,
          embedding_blob = NULL, embedding_model = '', updated_at = ?
      WHERE id = ?
    `).run(
      nextLabel, nextCaption, mergedKw, nextContext,
      JSON.stringify(nextRoles), JSON.stringify(nextTags), nextCat, nextScope,
      nextEmotion, nextVisible, nextAutoSend, nextSyncPhone,
      now(), row.id
    )
    if (typeof embedTexts === 'function') {
      await embedAsset(row.id).catch(() => {})
    }
    let updated = db.prepare('SELECT * FROM media_assets WHERE id = ?').get(row.id)
    if (syncToPhone && updated && !updated.phone_path && Number(updated.sync_phone) === 1) {
      await pushAssetToPhone(updated).catch(() => {})
      updated = db.prepare('SELECT * FROM media_assets WHERE id = ?').get(row.id)
    }
    scheduleWorkspaceSync()
    return hydrateRow(updated)
  }

  /**
   * 统一观测图片自动入库（QQ 收图 / 贴吧图 / 手机图）：
   * - 同步落库去重（不阻塞聊天、不同步普通聊天图到手机相册）
   * - 后台串行异步补画面描述 + 写 bge-m3 向量
   */
  async function ingestObservedImage({
    bytes = null,
    filePath = '',
    mediaType = '',
    label = '',
    caption = '',
    keywords = '',
    contextText = '',
    role = 'inbound',
    roles = [],
    category = '',
    scopeId = 'global',
    source = 'qq_inbound',
    autoCaption = true,
  } = {}) {
    if (!db) return null
    const isStickerLikeCaption = /^(?:表情包|梗图)[：:]/.test(String(caption || '').trim())
    const baseRoles = Array.isArray(roles) && roles.length ? [...roles] : [role]
    if (isStickerLikeCaption && !baseRoles.includes('meme')) baseRoles.push('meme')
    const saved = await saveAsset({
      bytes,
      filePath,
      mediaType,
      label: label || (caption ? caption.replace(/^(?:表情包|梗图)[：:]\s*/, '').slice(0, 28) : '未命名图片'),
      caption,
      keywords,
      contextText,
      roles: baseRoles,
      category: category || (isStickerLikeCaption ? 'meme' : role),
      scopeId,
      source,
      autoSend: 0,
      syncPhone: 0,
      syncToPhone: false,
    })
    if (!saved?.id) return null

    const targetId = saved.id
    const needCaption = autoCaption && !String(saved.caption || '').trim() && typeof describeImage === 'function'
    const needEmbed = typeof embedTexts === 'function'
    if (needCaption || needEmbed) {
      enrichChain = enrichChain.then(async () => {
        try {
          if (needCaption && saved.file_path && existsSync(saved.file_path)) {
            const buf = bytes && bytes.byteLength ? bytes : readFileSync(saved.file_path)
            const desc = await describeImage({ bytes: buf, mediaType: saved.media_type, contextText })
            const cap = String(desc?.caption || '').trim().slice(0, 260)
            const lbl = String(desc?.label || '').trim().slice(0, 80)
            const kw = String(desc?.keywords || '').trim().slice(0, 200)
            if (cap || lbl) {
              const cur = db.prepare('SELECT * FROM media_assets WHERE id = ?').get(targetId)
              if (cur) {
                const nextLabel = (cur.label && cur.label !== '未命名图片') ? cur.label : (lbl || cap.replace(/^(?:表情包|梗图)[：:]\s*/, '').slice(0, 28) || cur.label)
                const nextRoles = parseRoles(cur.roles_json)
                if (/^(?:表情包|梗图)[：:]/.test(cap) && !nextRoles.includes('meme')) nextRoles.push('meme')
                db.prepare('UPDATE media_assets SET label = ?, caption = ?, keywords = ?, roles_json = ?, updated_at = ? WHERE id = ?')
                  .run(nextLabel, cap || cur.caption, kw || cur.keywords, JSON.stringify(nextRoles), now(), targetId)
                scheduleWorkspaceSync()
              }
            }
          }
          if (needEmbed) await embedAsset(targetId)
        } catch (err) {
          logger.warn?.('[media-library] 后台图片向量化跳过:', err?.message || err)
        }
      })
    }
    return saved
  }

  /**
   * 将 dataDir/inbound-originals 目录中已有的历史 QQ 原图按 mtime 规范化命名为 YYYYMMDD_HHMMSS_<sha8>.<ext>，
   * 并幂等回填/同步 media_assets.file_path（文件名自带北京时间，按聊天时间戳一眼定位）
   */
  function backfillInboundOriginals() {
    if (!db || !dataDir) return { scanned: 0, inserted: 0, renamed: 0 }
    const origDir = join(dataDir, 'inbound-originals')
    if (!existsSync(origDir)) return { scanned: 0, inserted: 0, renamed: 0 }
    const ts = now()
    let scanned = 0
    let inserted = 0
    let renamed = 0
    let files = []
    try { files = readdirSync(origDir) } catch { return { scanned: 0, inserted: 0, renamed: 0 } }
    for (const fname of files) {
      if (!/\.(png|jpe?g|webp|gif)$/i.test(fname)) continue
      const oldPath = join(origDir, fname)
      scanned++
      try {
        const st = statSync(oldPath)
        if (!st.isFile() || st.size <= 0 || st.size > 10 * 1024 * 1024) continue
        const buf = readFileSync(oldPath)
        const sha = createHash('sha256').update(buf).digest('hex')
        const mtime = Math.round(st.mtimeMs || ts)
        let fullPath = oldPath
        // 若旧文件还是纯哈希名（不含 YYYYMMDD_HHMMSS_ 前缀），按 mtime 重命名为北京时间文件名
        if (!/^\d{8}_\d{6}_[a-f0-9]{8}\./i.test(fname)) {
          const ext = extFromMime('', fname)
          const nextName = formatTimestampImageFileName({ timestampMs: mtime, sha256: sha, ext })
          const nextPath = join(origDir, nextName)
          if (nextPath !== oldPath && !existsSync(nextPath)) {
            renameSync(oldPath, nextPath)
            fullPath = nextPath
            renamed++
          }
        }
        const existing = db.prepare('SELECT id, file_path FROM media_assets WHERE sha256 = ?').get(sha)
        if (existing) {
          if (existing.file_path !== fullPath && (existing.file_path === oldPath || !existsSync(existing.file_path))) {
            db.prepare('UPDATE media_assets SET file_path = ? WHERE id = ?').run(fullPath, existing.id)
          }
          continue
        }
        const id = canonicalMediaIdFromSha(sha) || `ma_${randomUUID().replace(/-/g, '').slice(0, 12)}`
        db.prepare(`
          INSERT INTO media_assets
            (id, sha256, dhash, file_path, phone_path, media_type, label, caption, keywords, context_text, roles_json, tags_json, category, scope_id, source, auto_send, sync_phone, use_count, last_used_at, created_at, updated_at)
          VALUES (?, ?, '', ?, '', ?, '未命名图片', '', '', '', '["inbound"]', '[]', 'inbound', 'global', 'inbound_backfill', 0, 0, 0, 0, ?, ?)
        `).run(id, sha, fullPath, mimeFromExt(extname(fullPath)), mtime, mtime)
        inserted++
      } catch {}
    }
    if (inserted > 0 || renamed > 0) scheduleWorkspaceSync()
    return { scanned, inserted, renamed }
  }

  /**
   * 同步工作区原生 Agent 图片索引：
   * - <workspaceDir>/media/INDEX.md（L0 紧凑统计 + L1 近期与已认领图片统一单行目录，供原生 read 秒翻）
   * - <workspaceDir>/media/by-tag/<tag>/（零拷贝符号链接多标签视图，文件名含时间戳+人类可读名+短哈希）
   */
  function syncWorkspaceIndex({ maxIndexRows = 120 } = {}) {
    if (!db || !resolvedWorkspaceDir || store?._closed || db.isOpen === false) return { ok: false, skipped: true }
    try {
      const mediaRoot = join(resolvedWorkspaceDir, 'media')
      const byTagRoot = join(mediaRoot, 'by-tag')
      mkdirSync(byTagRoot, { recursive: true })

      const allRows = db.prepare(`
        SELECT id, sha256, file_path, media_type, label, caption, keywords, context_text,
               roles_json, tags_json, category, scope_id, source, pack_id, emotion, visible_text,
               use_count, created_at, updated_at
        FROM media_assets
        ORDER BY COALESCE(NULLIF(created_at, 0), updated_at) DESC
      `).all()

      const roleCounts = {}
      const stickerEmotionCounts = {}
      const nonPureStickers = []
      const customStickers = []
      const desiredLinks = new Map() // tagName -> Map<linkName, targetFilePath>
      const customTagCounts = new Map()

      const addLink = (tagDirName, linkName, targetPath) => {
        const cleanTag = sanitizeMediaTag(tagDirName)
        if (!cleanTag) return
        let m = desiredLinks.get(cleanTag)
        if (!m) { m = new Map(); desiredLinks.set(cleanTag, m) }
        m.set(linkName, targetPath)
      }

      for (const raw of allRows) {
        if (!raw.file_path || !existsSync(raw.file_path)) continue
        const roles = parseRoles(raw.roles_json)
        const tags = normalizeMediaTags(raw.tags_json || [])
        for (const r of roles) roleCounts[r] = (roleCounts[r] || 0) + 1
        const isPureSticker = roles.length === 1 && roles[0] === 'sticker'
        if (isPureSticker) {
          const em = String(raw.emotion || '通用').trim() || '通用'
          stickerEmotionCounts[em] = (stickerEmotionCounts[em] || 0) + 1
          if (!raw.pack_id || raw.pack_id === 'custom' || raw.pack_id === 'qq-custom-faces') {
            customStickers.push({ ...raw, roles, tags })
          }
          continue
        }
        const item = { ...raw, roles, tags }
        nonPureStickers.push(item)

        const ts = Number(raw.created_at || raw.updated_at || now())
        const cal = shanghaiNow(ts)
        const ymd = cal.date.replace(/-/g, '')
        const hms = cal.time.replace(/:/g, '')
        const ext = extFromMime(raw.media_type, raw.file_path)
        const sha8 = String(raw.sha256 || '').slice(0, 8) || raw.id.slice(-8)
        const stem = safeSymlinkStem(raw.label)
        const linkName = stem ? `${ymd}_${hms}_${stem}_${sha8}.${ext}` : `${ymd}_${hms}_${sha8}.${ext}`

        for (const r of roles) addLink(r, linkName, raw.file_path)
        for (const t of tags) {
          addLink(t, linkName, raw.file_path)
          customTagCounts.set(t, (customTagCounts.get(t) || 0) + 1)
        }
      }

      // 表情包软链视图：整包目录只建 1 条 packs 软链 + 单独链接自定义收藏表情，避免平铺 768 条软链
      const packsDir = dataDir ? join(dataDir, 'stickers', 'packs') : ''
      if (packsDir && existsSync(packsDir)) {
        addLink('sticker', 'packs', packsDir)
      }
      for (const cs of customStickers) {
        const ext = extFromMime(cs.media_type, cs.file_path)
        const sha8 = String(cs.sha256 || '').slice(0, 8) || cs.id.slice(-8)
        const stem = safeSymlinkStem(cs.label) || 'sticker'
        addLink('sticker', `${stem}_${sha8}.${ext}`, cs.file_path)
      }

      // 1. 同步 by-tag/<tag>/ 符号链接（只增删 symlink，绝不删真实文件）
      let existingTagDirs = []
      try { existingTagDirs = readdirSync(byTagRoot) } catch {}
      for (const dirName of existingTagDirs) {
        const fullDir = join(byTagRoot, dirName)
        let st
        try { st = lstatSync(fullDir) } catch { continue }
        if (!st.isDirectory()) continue
        const want = desiredLinks.get(dirName) || new Map()
        let entries = []
        try { entries = readdirSync(fullDir) } catch {}
        for (const e of entries) {
          const lp = join(fullDir, e)
          try {
            if (!lstatSync(lp).isSymbolicLink()) continue
            if (!want.has(e)) unlinkSync(lp)
          } catch {}
        }
        if (!want.size) {
          try { rmdirSync(fullDir) } catch {}
        }
      }
      let linkCount = 0
      for (const [tagName, map] of desiredLinks.entries()) {
        const tagDir = join(byTagRoot, tagName)
        mkdirSync(tagDir, { recursive: true })
        for (const [linkName, targetPath] of map.entries()) {
          const lp = join(tagDir, linkName)
          try {
            if (existsSync(lp) || (() => { try { lstatSync(lp); return true } catch { return false } })()) {
              if (!lstatSync(lp).isSymbolicLink()) continue
            } else {
              symlinkSync(targetPath, lp)
            }
            linkCount++
          } catch {}
        }
      }

      // 2. 原子写入 L0/L1 总目录 INDEX.md
      const topEmotions = Object.entries(stickerEmotionCounts)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 12)
        .map(([k, v]) => `${k}×${v}`)
        .join(' ')
      const roleSummary = ['self_appearance', 'memory', 'meme', 'inbound', 'tieba', 'phone']
        .map(r => `${r}:${roleCounts[r] || 0}`)
        .join(' | ')
      const topCustomTags = Array.from(customTagCounts.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 20)
        .map(([k, v]) => `#${k}(${v})`)
        .join(' ')

      const lines = [
        '# 大肥鱼统一图片目录（Agent 原生索引）',
        '用法：细看原图调 `read_image(路径)`；发给对方调 `dafeiyu_media(operation="send", file_path="路径")`；反搜出处调 `dafeiyu_image_search(file_path="路径")`；打标签/改名调 `dafeiyu_media(operation="tag", file_path="路径", tags=[...], label="...")`。',
        '',
        '## 分类概览 (L0)',
        `- 表情包(${roleCounts.sticker || 0})：${topEmotions || '无'}`,
        `- 其他图片：${roleSummary}`,
      ]
      if (topCustomTags) {
        lines.push(`- 专题/人物标签目录（by-tag/）：${topCustomTags}`)
      }
      lines.push('', '## 最近与已认领图片（按北京时间倒序，L1）')

      for (const it of nonPureStickers.slice(0, maxIndexRows)) {
        const allTags = [...it.roles, ...it.tags]
        lines.push(`- ${formatMediaLine({
          action: '记忆',
          id: it.id,
          at: it.created_at || it.updated_at,
          fullDate: true,
          tags: allTags,
          label: it.label,
          caption: it.caption || it.context_text,
          filePath: it.file_path,
          includePath: true,
        })}`)
      }
      if (!nonPureStickers.length) {
        lines.push('- （暂无非表情包图片）')
      }

      const indexPath = join(mediaRoot, 'INDEX.md')
      const tmpPath = `${indexPath}.tmp.${process.pid}`
      writeFileSync(tmpPath, `${lines.join('\n')}\n`, 'utf8')
      renameSync(tmpPath, indexPath)
      return { ok: true, indexPath, rows: Math.min(nonPureStickers.length, maxIndexRows), links: linkCount }
    } catch (err) {
      logger.warn?.('[media-library] syncWorkspaceIndex 跳过:', err?.message || err)
      return { ok: false, error: err?.message || String(err) }
    }
  }

  function scheduleWorkspaceSync(delayMs = 250) {
    if (!resolvedWorkspaceDir || !db) return
    if (workspaceSyncTimer) clearTimeout(workspaceSyncTimer)
    workspaceSyncTimer = setTimeout(() => {
      workspaceSyncTimer = null
      syncWorkspaceIndex()
    }, delayMs)
    workspaceSyncTimer.unref?.()
  }

  /**
   * 像普通记忆一样「向量 + 词法 + AGI 图谱关联混合按需召回」图片记忆，输出统一单行索引：
   *   [图:记忆 ma_xxx | MM-DD HH:MM | #标签 | 简述 | /path/to/file]
   * 绝不往 user 消息里硬塞原图；Agent 需要看细节时用原生 read_image(file_path)，发图用 dafeiyu_media，反搜用 dafeiyu_image_search
   */
  function recallForPrompt({
    query = '',
    queryVector = null,
    scopeId = 'global',
    roles = VISUAL_MEMORY_ROLES,
    limit = 2,
    minScore = 0.44,
    excludeSha256 = [],
    linkedMediaIds = [],
  } = {}) {
    if (!db) return { items: [], promptBlock: '' }
    const qClean = String(query || '').trim()
    const hasVec = Boolean(queryVector && queryVector.length > 0)
    const linkedSet = new Set((Array.isArray(linkedMediaIds) ? linkedMediaIds : []).map(x => String(x || '').trim().toLowerCase()).filter(Boolean))
    if (qClean.length < 2 && !hasVec && !linkedSet.size) return { items: [], promptBlock: '' }
    const qLower = qClean.toLowerCase()
    const qToks = tokenizeCjk(qClean)
    const qVec = hasVec ? (queryVector instanceof Float32Array ? queryVector : Float32Array.from(queryVector)) : null
    const skipSha = new Set((excludeSha256 || []).map(x => String(x || '').toLowerCase()))
    const ts = now()

    const roleConds = roles.map(() => 'roles_json LIKE ?').join(' OR ')
    const params = roles.map(r => `%"${r}"%`)
    const scopeSql = scopeId && scopeId !== 'global'
      ? '(scope_id = ? OR scope_id = ?)'
      : 'scope_id = ?'
    const scopeParams = scopeId && scopeId !== 'global' ? ['global', scopeId] : ['global']

    const rawRows = db.prepare(`
      SELECT * FROM media_assets
      WHERE ${scopeSql} AND (${roleConds})
      ORDER BY updated_at DESC
      LIMIT 400
    `).all(...scopeParams, ...params)

    const askSelfAppearance = SELF_APPEARANCE_RE.test(qClean)
    const scored = []
    for (const r of rawRows) {
      if (!r.file_path || !existsSync(r.file_path)) continue
      if (skipSha.has(String(r.sha256 || '').toLowerCase())) continue
      const rowRoles = parseRoles(r.roles_json)
      if (!rowRoles.some(x => roles.includes(x))) continue
      const docText = buildEmbeddingDoc(r)
      const rowTags = normalizeMediaTags(r.tags_json || [])
      const canonId = canonicalMediaIdFromSha(r.sha256)
      const isGraphLinked = linkedSet.has(String(r.id || '').toLowerCase()) || (canonId && linkedSet.has(canonId))
      if (!docText && !isGraphLinked) continue

      const isSelf = r.category === 'self_appearance' || rowRoles.includes('self_appearance')
      let lex = docText ? overlap(qToks, tokenizeCjk(docText)) : 0
      const labelLower = String(r.label || '').toLowerCase()
      let exactBoost = 0
      if (isSelf && askSelfAppearance) exactBoost = Math.max(exactBoost, 0.85)
      if (labelLower.length >= 2 && labelLower !== '未命名图片' && qLower.includes(labelLower)) {
        exactBoost = Math.max(exactBoost, 0.78)
      }
      if (!isSelf && rowTags.some(t => t.length >= 2 && qLower.includes(t.toLowerCase()))) {
        exactBoost = Math.max(exactBoost, 0.76)
      }
      const kwList = String(r.keywords || '')
        .split(/[,，、;\s|]+/)
        .map(x => x.trim().toLowerCase())
        .filter(x => x.length >= 2)
      // 自身立绘避免仅因喊一句名字就误召回（需真正聊外貌或高向量分）
      if (!isSelf && kwList.some(k => qLower.includes(k))) {
        exactBoost = Math.max(exactBoost, 0.72)
      }

      let vecScore = null
      if (qVec) {
        const rv = _decodeCachedVector(r)
        if (rv && rv.length === qVec.length) {
          vecScore = Math.max(0, cosineSimilarity(qVec, rv))
        }
      }

      // 自身立绘在未提及外貌时适当提高阈值，避免无关日常误出
      let finalScore = vecScore !== null
        ? (0.72 * vecScore + 0.28 * Math.max(lex, exactBoost))
        : Math.max(lex, exactBoost)
      if (exactBoost >= 0.75) finalScore = Math.max(finalScore, exactBoost * 0.92)
      if (isGraphLinked) finalScore = Math.max(finalScore + 0.28, minScore + 0.14)
      if (isSelf && !askSelfAppearance) finalScore *= 0.78

      const ageMs = Math.max(0, ts - Number(r.updated_at || r.created_at || 0))
      if (!isSelf && ageMs <= 24 * 3600 * 1000) finalScore += 0.03

      if (finalScore >= minScore) {
        scored.push({
          ...hydrateRow(r),
          score: Number(finalScore.toFixed(3)),
          vecScore: vecScore !== null ? Number(vecScore.toFixed(3)) : null,
          graphLinked: Boolean(isGraphLinked),
          sourceTag: formatSourceTag(r),
        })
      }
    }

    scored.sort((a, b) => b.score - a.score || b.updated_at - a.updated_at)
    const items = scored.slice(0, Math.max(1, Math.min(5, Number(limit) || 2)))
    if (!items.length) return { items: [], promptBlock: '' }

    const lines = items.map(it => `- ${formatMediaLine({
      action: '记忆',
      id: it.id,
      at: it.roles.includes('self_appearance') ? 0 : (it.created_at || it.updated_at),
      tags: [...it.roles, ...it.tags],
      label: it.label,
      caption: it.caption || it.context_text,
      filePath: it.file_path,
      includePath: true,
    })}`)
    const promptBlock = `[相关图片记忆]（看图用 read_image(路径)；发图用 dafeiyu_media(send, file_path="路径")；反搜用 dafeiyu_image_search(file_path="路径")）\n${lines.join('\n')}`
    return { items, promptBlock }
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
    scheduleWorkspaceSync()
    return { ok: true, deleted: true, id: row.id }
  }

  function search({
    query = '',
    queryVector = null,
    roles = [],
    tags = [],
    category = '',
    scopeId = 'global',
    autoSendOnly = false,
    sessionId = '',
    cooldownMs = 0,
    limit = 3,
    recordUse = false,
  } = {}) {
    if (!db) return []
    const qClean = String(query || '').trim()
    const hasVec = Boolean(queryVector && queryVector.length > 0)
    const wantTags = normalizeMediaTags(tags).map(t => t.toLowerCase())
    if (qClean.length < 2 && !hasVec && !wantTags.length) return []
    const qLower = qClean.toLowerCase()
    const qToks = tokenizeCjk(qClean)
    const qVec = hasVec ? (queryVector instanceof Float32Array ? queryVector : Float32Array.from(queryVector)) : null
    const ts = now()
    const wantRoles = Array.isArray(roles) ? roles.filter(Boolean) : (roles ? [String(roles)] : [])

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
    if (autoSendOnly) {
      conds.push('auto_send = 1')
    }
    if (wantRoles.length) {
      conds.push(`(${wantRoles.map(() => 'roles_json LIKE ?').join(' OR ')})`)
      for (const wr of wantRoles) params.push(`%"${wr}"%`)
    }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : ''
    const rawRows = db.prepare(`SELECT * FROM media_assets ${where} ORDER BY updated_at DESC LIMIT 800`).all(...params)

    const candidates = rawRows.filter(r => {
      if (!r.file_path || !existsSync(r.file_path)) return false
      const rowRoles = parseRoles(r.roles_json)
      if (wantRoles.length && !rowRoles.some(x => wantRoles.includes(x))) return false
      if (wantTags.length) {
        const allLow = new Set([...rowRoles, ...normalizeMediaTags(r.tags_json || [])].map(x => x.toLowerCase()))
        if (!wantTags.some(t => allLow.has(t))) return false
      }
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
      const hydrated = hydrateRow(r)
      let lexScore = wantTags.length && qClean.length < 2 ? 0.65 : 0
      const labelLower = String(r.label || '').toLowerCase()
      const isSelf = r.category === 'self_appearance' || hydrated.roles.includes('self_appearance')
      if (isSelf && askSelfAppearance) lexScore = Math.max(lexScore, 0.92)
      if (labelLower.length >= 2 && labelLower !== '未命名图片' && qLower.includes(labelLower)) {
        lexScore = Math.max(lexScore, 0.88)
      }
      if (hydrated.tags.some(t => t.length >= 2 && qLower.includes(t.toLowerCase()))) {
        lexScore = Math.max(lexScore, 0.86)
      }
      const kwList = String(r.keywords || '')
        .split(/[,，、;\s|]+/)
        .map(x => x.trim().toLowerCase())
        .filter(x => x.length >= 2)
      if (kwList.some(k => qLower.includes(k))) {
        lexScore = Math.max(lexScore, 0.85)
      }
      const lex = qToks.size ? overlap(qToks, tokenizeCjk(buildEmbeddingDoc(r))) : 0
      if (lex >= 0.30) lexScore = Math.max(lexScore, lex)

      let vecScore = null
      if (qVec) {
        const rv = _decodeCachedVector(r)
        if (rv && rv.length === qVec.length) {
          vecScore = Math.max(0, cosineSimilarity(qVec, rv))
        }
      }
      const score = vecScore !== null
        ? Math.max(0.72 * vecScore + 0.28 * lexScore, lexScore >= 0.85 ? lexScore * 0.92 : 0)
        : lexScore
      if (score >= 0.34) {
        scored.push({ ...hydrated, score: Number(score.toFixed(3)), ...(vecScore !== null ? { vecScore: Number(vecScore.toFixed(3)) } : {}) })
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

  /** 异步混合检索：自动调用 embedTexts 获取查询向量，向量服务不可用自动降级词法 */
  async function searchAsync(opts = {}) {
    let qVec = opts.queryVector || null
    const q = String(opts.query || '').trim()
    if (!qVec && q.length >= 2 && typeof embedTexts === 'function') {
      try {
        const vecs = await embedTexts([q])
        if (vecs?.[0]?.length) qVec = Float32Array.from(vecs[0])
      } catch {}
    }
    return search({ ...opts, queryVector: qVec })
  }

  /** 夜间做梦 Light 阶段例行维护：回填原图 + 同步旧表向量 + 补齐缺向量 + 刷新原生目录软链 */
  async function maintain({ embedLimit = 35 } = {}) {
    const backfill = backfillInboundOriginals()
    const legacy = syncLegacyTables()
    const embed = typeof embedTexts === 'function'
      ? await embedMissing({ limit: embedLimit, autoCaption: true }).catch(() => ({ ok: false, embedded: 0 }))
      : { ok: true, skipped: true, embedded: 0 }
    const index = syncWorkspaceIndex()
    return { ok: true, backfill, legacy, embed, index }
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

  function markUsed(id) {
    if (!db || !id) return false
    const row = get(id)
    if (!row) return false
    db.prepare('UPDATE media_assets SET use_count = use_count + 1, last_used_at = ? WHERE id = ?').run(now(), row.id)
    return true
  }

  function stats() {
    if (!db) return { total: 0, byRole: {}, syncedToPhone: 0, embedded: 0 }
    const rows = db.prepare('SELECT roles_json, phone_path, embedding_blob FROM media_assets').all()
    const byRole = {}
    let syncedToPhone = 0
    let embedded = 0
    for (const r of rows) {
      if (r.phone_path) syncedToPhone++
      if (r.embedding_blob && r.embedding_blob.byteLength > 0) embedded++
      for (const role of parseRoles(r.roles_json)) {
        byRole[role] = (byRole[role] || 0) + 1
      }
    }
    return { total: rows.length, byRole, syncedToPhone, embedded, phoneDir }
  }

  return {
    saveAsset,
    syncLegacyTables,
    syncStickerRow,
    syncMemeRow,
    list,
    get,
    remove,
    search,
    searchAsync,
    setTags,
    embedAsset,
    embedMissing,
    updateAssetMeta,
    ingestObservedImage,
    backfillInboundOriginals,
    syncWorkspaceIndex,
    scheduleWorkspaceSync,
    recallForPrompt,
    markUsed,
    maintain,
    pushAssetToPhone,
    syncPhoneGallery,
    stats,
    libDir,
    phoneDir,
    workspaceDir: resolvedWorkspaceDir,
  }
}
