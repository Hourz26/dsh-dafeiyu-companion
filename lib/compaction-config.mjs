import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const DEFAULT_COMPACTION_SETTINGS = Object.freeze({
  enabled: true,
  thresholdRatio: 0.12, // 上下文达到模型窗口的 12% 时自动压；当前模型窗口 1M，即约 12 万 tokens
  retainTokens: 15000, // 压完保留最近约 1.5 万 tokens 的原文
  maxTokens: 6000, // 干净摘要最多输出 6000 tokens
})

export function compactionDataDir() {
  if (process.env.DSH_DAFEIYU_HOME) return process.env.DSH_DAFEIYU_HOME
  return join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'dafeiyu-companion')
}

/** 按 sessionId 解析所属角色卡的数据目录与场景类型 */
export function resolveCompactionSessionMeta(sessionOrId, baseDir = compactionDataDir()) {
  const sid = typeof sessionOrId === 'string'
    ? sessionOrId
    : (sessionOrId?.header?.id || sessionOrId?.id || sessionOrId?.session?.header?.id || sessionOrId?.session?.id || '')
  const s = String(sid || '')
  const m = /^dafeiyu-p-([a-z0-9_-]+)-qq-/i.exec(s)
  const profileId = m ? m[1] : 'default'
  const isGroup = s.includes('-qq-group-')
  const dataDir = profileId !== 'default' ? join(baseDir, 'profiles', profileId) : baseDir
  return { profileId, isGroup, dataDir }
}

export function sanitizeCompactionSettings(raw = {}, base = DEFAULT_COMPACTION_SETTINGS) {
  const src = raw && typeof raw === 'object' ? raw : {}
  const enabled = src.enabled === undefined ? base.enabled !== false : src.enabled !== false
  const ratioRaw = Number(src.thresholdRatio ?? base.thresholdRatio)
  const thresholdRatio = Number.isFinite(ratioRaw) ? Math.max(0.03, Math.min(0.8, ratioRaw)) : base.thresholdRatio
  const retainRaw = Number(src.retainTokens ?? base.retainTokens)
  const retainTokens = Number.isFinite(retainRaw) ? Math.max(1000, Math.min(120000, Math.round(retainRaw))) : base.retainTokens
  const maxRaw = Number(src.maxTokens ?? base.maxTokens)
  const maxTokens = Number.isFinite(maxRaw) ? Math.max(500, Math.min(16384, Math.round(maxRaw))) : base.maxTokens
  return { enabled, thresholdRatio, retainTokens, maxTokens }
}

/** 读取指定目录（或角色卡）的压缩配置与角色名；失败时回退默认值。 */
export function readCompactionProfile(sessionOrId = null, baseDir = compactionDataDir()) {
  const meta = sessionOrId
    ? resolveCompactionSessionMeta(sessionOrId, baseDir)
    : { profileId: 'default', isGroup: false, dataDir: baseDir }
  try {
    const dbPath = join(meta.dataDir, 'dafeiyu.sqlite')
    if (!existsSync(dbPath)) {
      return { ...meta, roleName: '大肥鱼', settings: sanitizeCompactionSettings() }
    }
    let db
    try { db = new DatabaseSync(dbPath, { readOnly: true }) } catch { db = new DatabaseSync(dbPath) }
    try {
      const row = db.prepare("SELECT value_json FROM settings WHERE key = 'main'").get()
      if (!row?.value_json) {
        return { ...meta, roleName: '大肥鱼', settings: sanitizeCompactionSettings() }
      }
      const main = JSON.parse(row.value_json)
      const roleName = String(main?.role_name || '大肥鱼').trim() || '大肥鱼'
      return { ...meta, roleName, settings: sanitizeCompactionSettings(main?.chat?.compaction || {}) }
    } finally {
      try { db.close() } catch {}
    }
  } catch {
    return { ...meta, roleName: '大肥鱼', settings: sanitizeCompactionSettings() }
  }
}

/** 读取 SQLite settings.main.chat.compaction；只读失败时回退默认值。 */
export function readCompactionSettings(dataDir = compactionDataDir()) {
  return readCompactionProfile(null, dataDir).settings
}

export function saveCompactionSettingsPatch(patch) {
  // helper only for callers that already hold a DafeiyuStore; kept here to centralize shape
  return sanitizeCompactionSettings(patch)
}
