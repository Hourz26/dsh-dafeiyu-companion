// Pure settings utilities enforcing all DSH frontend engineering red lines.

export function deepClone(val) {
  if (val === null || val === undefined || typeof val !== 'object') return val
  if (Array.isArray(val)) return val.map(deepClone)
  const out = {}
  for (const k of Object.keys(val)) out[k] = deepClone(val[k])
  return out
}

export function getByPath(obj, path, fallback = undefined) {
  if (!obj || !path) return fallback
  const parts = String(path).split('.')
  let cur = obj
  for (const p of parts) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return fallback
    cur = cur[p]
  }
  return cur === undefined ? fallback : cur
}

export function setByPathImmutable(obj, path, value) {
  const parts = String(path).split('.')
  const root = deepClone(obj && typeof obj === 'object' ? obj : {})
  let cur = root
  for (let i = 0; i < parts.length - 1; i++) {
    const k = parts[i]
    if (!cur[k] || typeof cur[k] !== 'object' || Array.isArray(cur[k])) {
      cur[k] = {}
    }
    cur = cur[k]
  }
  cur[parts[parts.length - 1]] = deepClone(value)
  return root
}

export function valuesEqual(a, b) {
  if (a === b) return true
  if (typeof a !== typeof b) return false
  if (a === null || b === null) return false
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) {
      if (!valuesEqual(a[i], b[i])) return false
    }
    return true
  }
  if (typeof a === 'object') {
    const ka = Object.keys(a)
    const kb = Object.keys(b)
    if (ka.length !== kb.length) return false
    for (const k of ka) {
      if (!Object.prototype.hasOwnProperty.call(b, k)) return false
      if (!valuesEqual(a[k], b[k])) return false
    }
    return true
  }
  return false
}

/**
 * Merge a freshly fetched server settings object into local draft WITHOUT
 * overwriting any path currently tracked in dirtyPaths (Red Line #3).
 */
export function mergeServerPreservingDirty(serverSettings, localDraft, dirtyPaths) {
  if (!dirtyPaths || dirtyPaths.size === 0) return deepClone(serverSettings || {})
  let merged = deepClone(serverSettings || {})
  for (const p of dirtyPaths) {
    if (p === 'persona' || p.startsWith('persona.')) continue
    const localVal = getByPath(localDraft, p)
    merged = setByPathImmutable(merged, p, localVal)
  }
  return merged
}

/**
 * Build minimal nested patch object containing ONLY modified paths.
 * Strictly strips `persona` (Red Line #2) and keeps `laya.enabled` synced with `onebot.laya_gate_enabled`.
 */
export function buildSettingsPatch(draftSettings, dirtyPaths) {
  let patch = {}
  const paths = Array.from(dirtyPaths || [])
  for (const p of paths) {
    if (!p || p === 'persona' || p.startsWith('persona.')) continue
    const val = getByPath(draftSettings, p)
    patch = setByPathImmutable(patch, p, val)
  }
  // Keep laya.enabled & onebot.laya_gate_enabled synchronized when either changes
  if (dirtyPaths.has('laya.enabled') && !dirtyPaths.has('onebot.laya_gate_enabled')) {
    patch = setByPathImmutable(patch, 'onebot.laya_gate_enabled', Boolean(getByPath(draftSettings, 'laya.enabled')))
  } else if (dirtyPaths.has('onebot.laya_gate_enabled') && !dirtyPaths.has('laya.enabled')) {
    patch = setByPathImmutable(patch, 'laya.enabled', Boolean(getByPath(draftSettings, 'onebot.laya_gate_enabled')))
  }
  delete patch.persona
  return patch
}

export function formatTime(ts) {
  if (!ts) return '—'
  const ms = Number(ts) < 1e12 ? Number(ts) * 1000 : Number(ts)
  const d = new Date(ms)
  if (Number.isNaN(d.getTime())) return String(ts)
  const pad = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function formatRelativeTime(ts) {
  if (!ts) return '—'
  const ms = Number(ts) < 1e12 ? Number(ts) * 1000 : Number(ts)
  const diff = Date.now() - ms
  if (diff < 0) return '刚刚'
  const sec = Math.floor(diff / 1000)
  if (sec < 60) return `${sec}秒前`
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min}分钟前`
  const hr = Math.floor(min / 60)
  if (hr < 24) return `${hr}小时前`
  const day = Math.floor(hr / 24)
  return `${day}天前`
}

export function formatBytes(bytes) {
  const n = Number(bytes || 0)
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(2)} MB`
}

export function parseReplacementRulesText(text) {
  const lines = String(text || '').split('\n').map(l => l.trim()).filter(Boolean)
  const out = []
  for (const line of lines) {
    const idx = line.indexOf('=>')
    if (idx <= 0) continue
    const rawFind = line.slice(0, idx).trim()
    const replace = line.slice(idx + 2).trim()
    if (!rawFind) continue
    if (rawFind.startsWith('/') && rawFind.endsWith('/') && rawFind.length > 2) {
      out.push({ find: rawFind.slice(1, -1), replace, regex: true })
    } else {
      out.push({ find: rawFind, replace, regex: false })
    }
  }
  return out
}

export function stringifyReplacementRules(rules) {
  if (!Array.isArray(rules) || !rules.length) return ''
  return rules
    .filter(r => r && r.find)
    .map(r => `${r.regex ? `/${r.find}/` : r.find}=>${r.replace ?? ''}`)
    .join('\n')
}
