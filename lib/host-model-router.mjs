/**
 * DSH 宿主模型按职责路由 + 语义复杂度分级路由 + 统一云端 API 配置解析
 * ============================================================================
 * 灵感来源：SurfCore kernel/brain/config.js + ClawRouter + semantic-router
 * 功能：
 *   1. 按职责路由（memory_summary / learning_summary / gate_consent / background / dreaming / experience）
 *   2. 0ms 语义复杂度分级（simple / standard / complex / multimodal）+ 每日预算自适应降级
 *   3. 统一云端/本地服务配置解析（embedding / tts / vision / summary），未配置云端 API Key 时自动回退本机
 */

import { extractJsonObject } from './memory-engine/providers.mjs'

export const HOST_MODEL_ROLES = Object.freeze([
  'memory_summary',
  'learning_summary',
  'gate_consent',
  'background',
  'dreaming',
  'experience',
])

const SIMPLE_CHATTER_RE = /^(?:早|早安|午安|晚安|在吗|在不在|干嘛呢?|哈哈+|嘿嘿+|笑死|嗯嗯?|哦哦?|好[的哒呀啦]?|行吧?|收到|谢谢|谢啦|抱抱|贴贴|摸摸|晚点聊|拜拜|溜了|睡了|吃饭了吗|吃啥了|ok|okay|666|[呀啊呢哦嘛啦哈喵]|\p{Extended_Pictographic}+|[~.!?。！？\s])+$/iu
const COMPLEX_INTENT_RE = /(?:代码|报错|bug|debug|架构|设计方案|重构|算法|数学|证明|推导|对比分析|写一篇|长文|总结一下|翻译成|规划.*(?:行程|方案|计划)|帮我查|排查|为什么会|原理是什么|sql|python|javascript|typescript|rust|linux|systemd|docker|nginx|api)/i

/**
 * 0ms 确定性复杂度分级器（simple | standard | complex | multimodal）
 */
export function classifyTurnComplexity({
  text = '',
  hasImages = false,
  hasFiles = false,
  hasToolsNeeded = false,
  isGroup = false,
} = {}) {
  const raw = String(text || '').trim()
  if (hasImages || hasFiles) {
    return { tier: 'multimodal', score: 0.85, reason: hasImages ? 'contains_images' : 'contains_files' }
  }
  if (!raw || (raw.length <= 14 && SIMPLE_CHATTER_RE.test(raw))) {
    return { tier: 'simple', score: 0.15, reason: 'short_chatter' }
  }
  if (COMPLEX_INTENT_RE.test(raw) || raw.length >= 140 || hasToolsNeeded) {
    return { tier: 'complex', score: 0.88, reason: raw.length >= 140 ? 'long_input' : 'complex_keywords' }
  }
  if (isGroup && raw.length <= 24 && !/[?？为什么怎么]/.test(raw)) {
    return { tier: 'simple', score: 0.28, reason: 'brief_group_banter' }
  }
  return { tier: 'standard', score: 0.50, reason: 'normal_conversation' }
}

/**
 * 基于复杂度 + 每日成本预算的动态模型路由（未配置 tiers 时返回 null 保持默认模型不变）
 */
export function resolveDynamicModelRoute({
  text = '',
  hasImages = false,
  hasFiles = false,
  hasToolsNeeded = false,
  isGroup = false,
  settings = {},
  dailyCostCny = 0,
} = {}) {
  const cls = classifyTurnComplexity({ text, hasImages, hasFiles, hasToolsNeeded, isGroup })
  const brain = settings?.brain || {}
  const tiers = brain?.tiers || {}
  const softBudget = Number(brain?.daily_budget_cny || 0)
  const overSoftBudget = softBudget > 0 && Number(dailyCostCny || 0) >= softBudget * 0.8

  let effectiveTier = cls.tier
  let budgetDegraded = false
  if (overSoftBudget && effectiveTier === 'standard' && tiers.simple?.model) {
    effectiveTier = 'simple'
    budgetDegraded = true
  }

  const chosen = tiers[effectiveTier] || tiers.standard || null
  if (!chosen || !chosen.model) {
    return {
      routed: false,
      tier: effectiveTier,
      originalTier: cls.tier,
      budgetDegraded,
      reason: cls.reason,
      provider: '',
      model: '',
    }
  }
  return {
    routed: true,
    tier: effectiveTier,
    originalTier: cls.tier,
    budgetDegraded,
    reason: budgetDegraded ? `${cls.reason}+budget_downgrade` : cls.reason,
    provider: String(chosen.provider || '').trim(),
    model: String(chosen.model || '').trim(),
  }
}

/**
 * 统一解析云端 / 本机 API 服务配置（embedding / tts / vision / summary）
 * 规则：若配置了云端 baseUrl 且（非本地地址时）已填有效 apiKey，则优先走云端；否则优雅回退到本机服务。
 */
export function resolveCloudServiceConfig(service = 'embedding', settings = {}) {
  const cloud = settings?.cloud_apis?.[service] || {}
  const cloudEnabled = cloud.enabled === true
  const cloudUrl = String(cloud.base_url || cloud.baseUrl || '').trim().replace(/\/+$/, '')
  const cloudKey = String(cloud.api_key || cloud.apiKey || '').trim()
  const cloudModel = String(cloud.model || '').trim()

  const isLocalHost = /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?/i.test(cloudUrl)
  const cloudReady = Boolean(cloudEnabled && cloudUrl && cloudModel && (isLocalHost || (cloudKey && cloudKey !== '***')))

  if (cloudReady) {
    return {
      service,
      mode: 'cloud',
      baseUrl: cloudUrl,
      apiKey: cloudKey,
      model: cloudModel,
      voice: String(cloud.voice || '').trim(),
      provider: String(cloud.provider || 'openai_compat').trim(),
    }
  }

  // 回退本机 / 现有分散配置（100% 兼容现有 settings 结构）
  if (service === 'embedding') {
    const emb = settings?.memory?.embedding || {}
    return {
      service,
      mode: 'local',
      baseUrl: String(emb.base_url || 'http://127.0.0.1:11435/v1').trim().replace(/\/+$/, ''),
      apiKey: String(emb.api_key || '').trim(),
      model: String(emb.model || 'bge-small-zh-v1.5').trim(),
      provider: 'local_bge',
    }
  }
  if (service === 'tts') {
    const tts = settings?.tts || {}
    return {
      service,
      mode: tts.provider && tts.provider !== 'local' ? 'cloud' : 'local',
      baseUrl: String(tts.api_base || tts.local_url || 'http://127.0.0.1:9880').trim().replace(/\/+$/, ''),
      apiKey: String(tts.api_key || '').trim(),
      model: String(tts.model || tts.provider || 'local').trim(),
      voice: String(tts.voice || '').trim(),
      provider: String(tts.provider || 'local').trim(),
    }
  }
  if (service === 'vision') {
    const phone = settings?.phone || {}
    return {
      service,
      mode: 'local',
      baseUrl: String(phone.vision_api_base || 'http://127.0.0.1:3020/v1').trim().replace(/\/+$/, ''),
      apiKey: String(phone.vision_api_key || '').trim(),
      model: String(phone.vision_model || '').trim(),
      provider: 'vision_compat',
    }
  }
  const memSum = settings?.memory?.summary || {}
  return {
    service,
    mode: 'local',
    baseUrl: String(memSum.base_url || '').trim().replace(/\/+$/, ''),
    apiKey: String(memSum.api_key || '').trim(),
    model: String(memSum.model || '').trim(),
    provider: 'summary_compat',
  }
}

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
