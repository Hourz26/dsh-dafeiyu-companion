// Theme detection that automatically follows DSH host light/dark mode
// while allowing manual override ('auto' | 'light' | 'dark').

const STORAGE_KEY = 'dafeiyu.webui.themeMode'

export function getSavedThemeMode() {
  try {
    const v = window.localStorage.getItem(STORAGE_KEY)
    if (v === 'light' || v === 'dark' || v === 'auto') return v
  } catch {}
  return 'auto'
}

export function saveThemeMode(mode) {
  try {
    window.localStorage.setItem(STORAGE_KEY, mode)
  } catch {}
}

function parseRgbLuminance(colorStr) {
  const m = String(colorStr || '').match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i)
  if (!m) return null
  const r = Number(m[1]) / 255
  const g = Number(m[2]) / 255
  const b = Number(m[3]) / 255
  // Transparent check
  const alphaM = String(colorStr || '').match(/rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*([\d.]+)/i)
  if (alphaM && Number(alphaM[1]) === 0) return null
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function detectHostTheme() {
  try {
    const docEl = document.documentElement
    const body = document.body
    const attrs = [
      docEl?.getAttribute('data-theme'),
      docEl?.getAttribute('data-color-mode'),
      body?.getAttribute('data-theme'),
      body?.getAttribute('data-color-mode'),
    ]
      .filter(Boolean)
      .map(s => String(s).toLowerCase())

    for (const a of attrs) {
      if (a.includes('dark')) return 'dark'
      if (a.includes('light')) return 'light'
    }

    const classes = `${docEl?.className || ''} ${body?.className || ''}`.toLowerCase()
    if (/\bdark\b/.test(classes) || /theme-dark/.test(classes)) return 'dark'
    if (/\blight\b/.test(classes) || /theme-light/.test(classes)) return 'light'

    // Check computed background color luminance of body / html
    for (const el of [body, docEl]) {
      if (!el) continue
      const bg = window.getComputedStyle(el).backgroundColor
      const lum = parseRgbLuminance(bg)
      if (lum !== null) return lum < 0.45 ? 'dark' : 'light'
    }

    if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
      return 'dark'
    }
  } catch {}
  return 'light'
}
