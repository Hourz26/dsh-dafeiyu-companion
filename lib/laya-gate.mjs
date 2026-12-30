/**
 * 本地 Laya System-1 快速决策客户端（对接 /opt/laya-decide :11436）
 * ============================================================================
 * 灵感来源：NandhaKishorM/laya（mmBERT-base INT8 ONNX，~10-25ms CPU 决策）
 * 特点：
 *   1. 纯零依赖 fetch + 严格超时（默认 1200ms，适配 aarch64 CPU 实测 180~450ms）+ 60 秒熔断器；
 *   2. 服务未启动或不可达时静默降级返回 null，绝不阻塞主流程；
 *   3. 当 Laya RL-Agent 输出高置信度且 escalate_probability <= 0.45 时直接采纳 System-1 决策
 *      （如群聊 4 路仲裁 reply / react_emoji / wait_more / silent），不确定时平滑升级到 System-2 LLM。
 */

export function createLayaGate({
  endpoint = process.env.LAYA_DECIDE_URL || 'http://127.0.0.1:11436',
  timeoutMs = 1200,
  cooldownMs = 60000,
  now = () => Date.now(),
  fetchImpl = globalThis.fetch,
} = {}) {
  const baseUrl = String(endpoint || 'http://127.0.0.1:11436').replace(/\/+$/, '')
  let circuitOpenUntil = 0

  async function querySystemOne(state, questions, { endpoint: overrideEndpoint = '', timeoutMs: overrideTimeout = 0 } = {}) {
    if (typeof fetchImpl !== 'function') return null
    const t = now()
    if (t < circuitOpenUntil) return null

    const targetBase = String(overrideEndpoint || baseUrl || 'http://127.0.0.1:11436').trim().replace(/\/+$/, '')
    const effTimeout = Math.max(100, Number(overrideTimeout || timeoutMs) || 1200)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), effTimeout)
    timer.unref?.()
    try {
      const resp = await fetchImpl(`${targetBase}/v1/system_one`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state: String(state || '').slice(0, 1800), questions }),
        signal: controller.signal,
      })
      if (!resp.ok) {
        circuitOpenUntil = now() + cooldownMs
        return null
      }
      const data = await resp.json()
      circuitOpenUntil = 0
      return data
    } catch {
      circuitOpenUntil = now() + cooldownMs
      return null
    } finally {
      clearTimeout(timer)
    }
  }

  /**
   * 群聊轻 PFC 4 路快速仲裁（reply | react_emoji | wait_more | silent）
   * 仅在 System-1 置信度足够高且未要求 escalate 时直接定锤；否则返回 null 交给 System-2 LLM。
   */
  async function arbitrateGroup({
    transcript = '',
    roleName = '大肥鱼',
    inActiveWindow = false,
    minConfidence = 0.72,
    maxEscalateProb = 0.45,
    endpoint = '',
    timeoutMs: overrideTimeout = 0,
  } = {}) {
    if (!transcript) return null
    const state = `角色名：${roleName}\n状态：${inActiveWindow ? '在场活跃聊天' : '离场旁听潜水'}\n最近群聊：\n${transcript}`
    const res = await querySystemOne(state, {
      action: {
        type: 'choice',
        instructions: 'Decide the most natural social action for the AI companion in this group chat.',
        criteria: {
          reply: 'Join or continue the conversation naturally because the topic invites participation or responds to the bot',
          react_emoji: 'The message is funny, cute, or expressive enough for a quick emoji reaction without sending text',
          wait_more: 'Users are still mid-thought or in a 1-on-1 Q&A, wait quietly for more context',
          silent: 'Unrelated, spam, pure filler like ok/haha, or inappropriate to interrupt',
        },
      },
    }, { endpoint, timeoutMs: overrideTimeout })
    const ans = res?.answers?.action
    if (!ans || !ans.choice) return null
    const conf = Number(ans.answer_confidence ?? ans.confidence ?? 0)
    const esc = Number(ans.rl_agent?.escalate_probability ?? 0)
    if (conf < minConfidence || esc > maxEscalateProb) {
      return { escalate: true, choice: ans.choice, confidence: conf, escalateProbability: esc, latencyMs: res.latency_ms }
    }
    const strategy = ans.choice === 'reply' ? (inActiveWindow ? 'stay' : 'chime') : ans.choice
    return {
      escalate: false,
      reply: ans.choice === 'reply',
      strategy,
      reason: `laya_s1(${ans.choice},${conf.toFixed(2)})`,
      contextNote: '',
      confidence: conf,
      latencyMs: res.latency_ms,
    }
  }

  return {
    querySystemOne,
    arbitrateGroup,
    isCircuitOpen: () => now() < circuitOpenUntil,
    resetCircuit: () => { circuitOpenUntil = 0 },
  }
}
