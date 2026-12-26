/**
 * DSH 宿主模型按职责路由（借鉴 SurfCore kernel/brain/config.js）
 * ============================================================================
 * 允许大肥鱼的后台任务（记忆总结、自学习提炼、高危动作双签等）直接复用 DSH 宿主模型，
 * 无需额外重复配置独立 OpenAI 兼容 API Base 与明文 API Key；同时完全兼容旧版自定义后端。
 */

import { extractJsonObject } from './memory-engine/providers.mjs'

export const HOST_MODEL_ROLES = Object.freeze([
  'memory_summary',
  'learning_summary',
  'gate_consent',
  'background',
])

/**
 * 解析某后台职责应使用的模型来源：
 * - 若 settings.memory?.summary_source === 'host'（或 role 对应配置为 'host'），走 DSH 宿主模型
 * - 否则走旧版自定义 OpenAI 兼容端点（完全向后兼容）
 */
export function resolveRoleRoute(role, settings = {}) {
  const brain = settings?.brain || {}
  const roleCfg = brain?.roles?.[role] || {}
  if (roleCfg.source === 'host') {
    return {
      source: 'host',
      provider: String(roleCfg.provider || '').trim(),
      model: String(roleCfg.model || '').trim(),
      timeoutMs: Number(roleCfg.timeoutMs) || 45000,
    }
  }
  if (role === 'memory_summary' && settings?.memory?.summary_source === 'host') {
    return {
      source: 'host',
      provider: String(settings.memory?.host_provider || '').trim(),
      model: String(settings.memory?.host_model || '').trim(),
      timeoutMs: 45000,
    }
  }
  if (role === 'learning_summary' && settings?.learning?.summary_source === 'host') {
    return {
      source: 'host',
      provider: String(settings.learning?.host_provider || '').trim(),
      model: String(settings.learning?.host_model || '').trim(),
      timeoutMs: 45000,
    }
  }
  return { source: 'custom', provider: '', model: '', timeoutMs: 45000 }
}

/**
 * 创建基于 DSH 宿主模型的后台 JSON 总结器（供 memory-engine / learning-engine 直接注入）
 */
export function createHostJsonSummarizer({ role = 'memory_summary', getBridge, getSettings } = {}) {
  return async function hostJsonSummarizer({ systemPrompt, userPrompt }) {
    const settings = typeof getSettings === 'function' ? (getSettings() || {}) : {}
    const route = resolveRoleRoute(role, settings)
    if (route.source !== 'host') return null

    const bridge = typeof getBridge === 'function' ? getBridge() : null
    if (!bridge || typeof bridge.backgroundLlmCall !== 'function') return null

    const combinedPrompt = [
      systemPrompt ? `【系统指令】\n${systemPrompt}` : '',
      userPrompt ? `【待处理内容】\n${userPrompt}` : '',
      '请严格只输出合法 JSON 对象，不要包含额外解释或 Markdown 前后缀。',
    ].filter(Boolean).join('\n\n')

    const raw = await bridge.backgroundLlmCall(combinedPrompt, {
      usePersona: false,
      maxTokens: 1600,
      ...(route.provider ? { provider: route.provider } : {}),
      ...(route.model ? { model: route.model } : {}),
    })
    return extractJsonObject(raw)
  }
}
