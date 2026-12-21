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

/** 读取 SQLite settings.main.chat.compaction；只读失败时回退默认值。 */
export function readCompactionSettings(dataDir = compactionDataDir()) {
  try {
    const dbPath = join(dataDir, 'dafeiyu.sqlite')
    if (!existsSync(dbPath)) return sanitizeCompactionSettings()
    let db
    try { db = new DatabaseSync(dbPath, { readOnly: true }) } catch { db = new DatabaseSync(dbPath) }
    try {
      const row = db.prepare("SELECT value_json FROM settings WHERE key = 'main'").get()
      if (!row?.value_json) return sanitizeCompactionSettings()
      const main = JSON.parse(row.value_json)
      return sanitizeCompactionSettings(main?.chat?.compaction || {})
    } finally {
      try { db.close() } catch {}
    }
  } catch {
    return sanitizeCompactionSettings()
  }
}

export function saveCompactionSettingsPatch(patch) {
  // helper only for callers that already hold a DafeiyuStore; kept here to centralize shape
  return sanitizeCompactionSettings(patch)
}
