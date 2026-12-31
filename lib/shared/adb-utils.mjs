/**
 * Shared ADB shell quoting and package/component validation utilities.
 */

export const SAFE_PKG_RE = /^[a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_]+)+$/
export const SAFE_COMP_RE = /^[a-zA-Z0-9_.]+\/[a-zA-Z0-9_.$-]+$/

/**
 * Safely single-quotes an argument for POSIX /system/bin/sh (used by `adb shell`).
 * Neutralizes $, `, ;, |, &, *, ?, [], ~, #, quotes, spaces, newlines.
 */
export function posixQuote(arg) {
  return `'${String(arg ?? '').replace(/'/g, `'\\''`)}'`
}

/**
 * Validates that an Android remote path is strictly within allowed safe directories
 * (e.g., /sdcard/Pictures, /storage/emulated/0/Pictures, /data/local/tmp) with no traversal.
 */
export function assertSafeAndroidDir(dirPath, allowedPrefixes = ['/sdcard/Pictures', '/storage/emulated/0/Pictures', '/sdcard/DCIM', '/storage/emulated/0/DCIM']) {
  const p = String(dirPath || '').trim().replace(/\/+$/, '')
  if (!p || p.includes('..') || p.includes('\0') || /[\r\n$`'";|&<>]/.test(p)) {
    throw new Error(`非法的手机目录路径: ${p}`)
  }
  const ok = allowedPrefixes.some(pre => p === pre || p.startsWith(pre + '/'))
  if (!ok) {
    throw new Error(`手机目录不在安全白名单内: ${p}`)
  }
  return p
}
