import { createMediaLibrary, SELF_LABEL_RE } from './media-library.mjs'

/**
 * 视觉记忆薄适配层：统一委托给全域图片库（media_assets），
 * 仅筛选/写入 roles 含 memory / self_appearance 的图片，避免多库冗余。
 */
export function createVisualMemory({ store, mediaLibrary = null, now = () => Date.now(), logger = console } = {}) {
  const lib = mediaLibrary || createMediaLibrary({ store, now, logger })

  async function saveImage({
    bytes = null,
    filePath = '',
    mediaType = '',
    label = '',
    caption = '',
    category = 'general',
    keywords = '',
    scopeId = 'global',
    syncToPhone = true,
  } = {}) {
    const cleanLabel = String(label || '').trim()
    if (!cleanLabel) throw new Error('请填写图片标签（label），例如“大肥鱼自己的样子”')
    const isSelf = category === 'self_appearance' || SELF_LABEL_RE.test(cleanLabel)
    const roles = isSelf ? ['self_appearance', 'memory'] : ['memory']
    return await lib.saveAsset({
      bytes,
      filePath,
      mediaType,
      label: cleanLabel,
      caption,
      keywords,
      roles,
      category: isSelf ? 'self_appearance' : category,
      scopeId,
      source: 'visual_memory',
      syncToPhone,
    })
  }

  function list({ scopeId = '', category = '', limit = 30 } = {}) {
    return lib.list({ role: ['self_appearance', 'memory'], scopeId, category, limit })
  }

  function get(id) {
    return lib.get(id)
  }

  async function remove(id, { deleteFile = false, deleteFromPhone = false } = {}) {
    return await lib.remove(id, { deleteFile, deleteFromPhone })
  }

  function recallForQuery({
    query = '',
    scopeId = 'global',
    sessionId = '',
    cooldownMs = 15 * 60 * 1000,
    limit = 1,
    recordUse = true,
  } = {}) {
    return lib.search({
      query,
      roles: ['self_appearance', 'memory'],
      scopeId,
      sessionId,
      cooldownMs,
      limit,
      recordUse,
    })
  }

  return {
    saveImage,
    list,
    get,
    remove,
    recallForQuery,
    imgDir: lib.libDir,
    mediaLibrary: lib,
  }
}
