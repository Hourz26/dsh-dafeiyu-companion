/**
 * 上下文预算器（借鉴 SurfCore context-budget 设计）
 * ============================================================================
 * 独立管理动态上下文 Token 预算，彻底避免某块召回暴涨把隐私边界或人设挤爆：
 *   - 估算方式：CJK 按 ~1.6 字/token，ASCII/其他按 ~4 字/token（零第三方依赖）
 *   - 裁剪顺序由 priority 决定（数值越小越受保护，数值越大越先被裁剪）
 *   - 最终拼接保持传入时的展示顺序不变
 */

/** 粗略估算中英文混排 Token 数 */
export function estimateTokens(text) {
  const s = String(text ?? '')
  if (!s) return 0
  let cjk = 0
  let other = 0
  for (const ch of s) {
    if (/[\u3000-\u9fff\uf900-\ufaff\uff00-\uffef]/.test(ch)) cjk += 1
    else other += 1
  }
  return Math.ceil(cjk / 1.6 + other / 4)
}

/** 按 token 上限二分截断文本（保留开头，尾部加省略号） */
export function trimToTokens(text, maxTokens) {
  const s = String(text ?? '')
  const limit = Math.max(0, Math.floor(Number(maxTokens) || 0))
  if (!s || limit <= 0) return { text: '', trimmed: Boolean(s) }
  if (estimateTokens(s) <= limit) return { text: s, trimmed: false }

  let lo = 0
  let hi = s.length
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (estimateTokens(s.slice(0, mid)) <= limit) lo = mid
    else hi = mid - 1
  }
  const cut = Math.max(0, lo - 1)
  return { text: cut > 0 ? `${s.slice(0, cut)}…` : '', trimmed: true }
}

/**
 * 将一组带优先级的动态上下文块装入 Token 预算内。
 *
 * @param {object} input
 * @param {Array<{id?:string, text:string, priority?:number, minTokens?:number}>} input.blocks
 *   priority 越小越受保护（默认 5）：
 *   1 = 隐私/安全/工具边界（永不先裁）
 *   2 = 当前生活状态/作息
 *   3 = 自学习表达/黑话风格
 *   4 = 临时提示/梗百科/群动态
 *   5 = 长期记忆/语义召回（最先裁剪）
 * @param {number} [input.maxTokens=1000] 总 Token 上限
 * @param {string} [input.separator='\n'] 拼接分隔符
 * @returns {{ text:string, tokens:number, trimmedIds:string[], droppedIds:string[] }}
 */
export function fitDynamicContext({ blocks = [], maxTokens = 1000, separator = '\n' } = {}) {
  const cap = Math.max(64, Math.floor(Number(maxTokens) || 1000))
  const items = (blocks || [])
    .map((b, idx) => ({
      idx,
      id: String(b?.id || `block_${idx}`),
      text: String(b?.text || '').trim(),
      priority: Number.isFinite(Number(b?.priority)) ? Number(b.priority) : 5,
      minTokens: Math.max(0, Math.floor(Number(b?.minTokens) || 0)),
    }))
    .filter(b => b.text.length > 0)

  if (!items.length) {
    return { text: '', tokens: 0, trimmedIds: [], droppedIds: [] }
  }

  for (const it of items) {
    it.tokens = estimateTokens(it.text)
    it.currentText = it.text
  }

  const totalTokens = () => items.reduce((sum, it) => sum + it.tokens, 0)
  const trimmedIds = []
  const droppedIds = []

  if (totalTokens() > cap) {
    // 优先级数字越大（越不重要）越先被裁剪；同优先级按靠后者先裁
    const trimOrder = [...items].sort((a, b) => (b.priority - a.priority) || (b.idx - a.idx))

    for (const it of trimOrder) {
      const overflow = totalTokens() - cap
      if (overflow <= 0) break

      // 第一轮尽量保留 minTokens
      const target = Math.max(it.minTokens, it.tokens - overflow)
      if (target < it.tokens) {
        if (target <= 0) {
          it.currentText = ''
          it.tokens = 0
          droppedIds.push(it.id)
        } else {
          const cut = trimToTokens(it.currentText, target)
          it.currentText = cut.text
          it.tokens = estimateTokens(cut.text)
          if (cut.trimmed) trimmedIds.push(it.id)
        }
      }
    }

    // 如果保底 minTokens 之后仍然超预算，按同样逆序继续压缩（仍尽量最后动 priority=1）
    if (totalTokens() > cap) {
      for (const it of trimOrder) {
        const overflow = totalTokens() - cap
        if (overflow <= 0) break
        if (!it.tokens) continue
        const target = Math.max(0, it.tokens - overflow)
        if (target <= 0) {
          it.currentText = ''
          it.tokens = 0
          if (!droppedIds.includes(it.id)) droppedIds.push(it.id)
        } else {
          const cut = trimToTokens(it.currentText, target)
          it.currentText = cut.text
          it.tokens = estimateTokens(cut.text)
          if (cut.trimmed && !trimmedIds.includes(it.id)) trimmedIds.push(it.id)
        }
      }
    }
  }

  const finalText = items
    .map(it => it.currentText)
    .filter(Boolean)
    .join(separator)

  return {
    text: finalText,
    tokens: estimateTokens(finalText),
    trimmedIds,
    droppedIds,
  }
}

/** 将历史字符预算平滑换算为 Token 预算（兼容旧版 dynamic_context_budget 配置） */
export function charsBudgetToTokens(charBudget, fallbackTokens = 1000) {
  const n = Number(charBudget)
  if (!Number.isFinite(n) || n <= 0) return fallbackTokens
  // 中文主导场景约 1.5~1.7 字符/token，取 1.55 保证不会比原字符预算更紧
  return Math.max(180, Math.round(n / 1.55))
}
