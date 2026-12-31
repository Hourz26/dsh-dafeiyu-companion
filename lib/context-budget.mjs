/**
 * 上下文预算器（借鉴 SurfCore context-budget + OpenViking L0/L1/L2 分层上下文）
 * ============================================================================
 * 独立管理动态上下文 Token 预算，彻底避免某块召回暴涨把隐私边界或人设挤爆：
 *   - 估算方式：CJK 按 ~1.6 字/token，ASCII/其他按 ~4 字/token（零第三方依赖）
 *   - 优先按语义分级优雅降级：L2（完整正文）→ L1（结构化概览，整行保留绝不半句腰斩）→ L0（单行锚点摘要）
 *   - 仅当所有可降级块都降到 L0 仍超预算时，才回退到保守的 token 截断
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
  let cut = Math.max(0, lo - 1)
  // 防止在 UTF-16 代理对中间切断导致 Emoji 乱码
  if (cut > 0) {
    const code = s.charCodeAt(cut - 1)
    if (code >= 0xd800 && code <= 0xdbff) cut -= 1
  }
  return { text: cut > 0 ? `${s.slice(0, cut)}…` : '', trimmed: true }
}

/**
 * 为任意多行/结构化块自动派生语义 L1（概览）与 L0（单行锚点），避免硬切腰斩句子。
 * 若调用方已显式提供 l1Text / l0Text，则直接采用调用方版本。
 */
export function deriveSemanticTiers(fullText, { l1Text = '', l0Text = '' } = {}) {
  const l2 = String(fullText || '').trim()
  if (!l2) return { l2: '', l1: '', l0: '' }

  let l1 = String(l1Text || '').trim()
  if (!l1) {
    const lines = l2.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
    if (lines.length >= 4) {
      // 保留小节标题（[xxx] / <xxx> / 【xxx】）与前若干完整条目，避免留下孤立空标题
      const compact = []
      let itemBudget = Math.max(2, Math.ceil(lines.length * 0.55))
      let pendingHeader = ''
      for (const line of lines) {
        const isHeader = /^(?:\[[^\]]+\]|【[^】]+】|<\/?[a-z_]+>)$/.test(line)
        if (isHeader) {
          if (/^<\/[a-z_]+>$/.test(line)) {
            if (compact.length) compact.push(line)
          } else {
            pendingHeader = line
          }
          continue
        }
        if (itemBudget > 0) {
          if (pendingHeader) {
            compact.push(pendingHeader)
            pendingHeader = ''
          }
          compact.push(line.length > 64 ? `${line.slice(0, 63)}…` : line)
          itemBudget -= 1
        }
      }
      const candidate = compact.join('\n').trim()
      if (candidate && estimateTokens(candidate) < estimateTokens(l2)) {
        l1 = candidate
      }
    } else if (l2.length > 140) {
      // 单段长文本按完整分句保留前半段
      const sentences = l2.split(/(?<=[。！？；\n])/).filter(Boolean)
      if (sentences.length >= 2) {
        const half = sentences.slice(0, Math.max(1, Math.ceil(sentences.length / 2))).join('').trim()
        if (half && estimateTokens(half) < estimateTokens(l2)) l1 = half
      }
    }
  }

  let l0 = String(l0Text || '').trim()
  if (!l0) {
    const lines = l2
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !/^<\/?[a-z_]+>$/.test(l))
    if (lines.length >= 2) {
      const head = lines[0].slice(0, 36)
      const second = (lines[1] || '').replace(/^[-•*]\s*/, '').slice(0, 44)
      const candidate = second ? `${head} ${second}${lines.length > 2 ? `（共${lines.length - 1}项）` : ''}` : head
      if (candidate && estimateTokens(candidate) < estimateTokens(l1 || l2)) {
        l0 = candidate
      }
    } else if (l2.length > 72) {
      const firstSentence = l2.split(/[。！？；]/)[0] || l2.slice(0, 48)
      const candidate = firstSentence.length > 56 ? `${firstSentence.slice(0, 55)}…` : firstSentence
      if (candidate && estimateTokens(candidate) < estimateTokens(l1 || l2)) {
        l0 = candidate
      }
    }
  }

  return { l2, l1, l0 }
}

/**
 * 将一组带优先级的动态上下文块装入 Token 预算内。
 *
 * @param {object} input
 * @param {Array<{id?:string, text:string, l1Text?:string, l0Text?:string, priority?:number, minTokens?:number}>} input.blocks
 *   priority 越小越受保护（默认 5）：
 *   1 = 隐私/安全/工具边界（永不先裁）
 *   2 = 当前生活状态/作息
 *   3 = 长期记忆 / 自学习表达
 *   4 = 临时提示/群动态
 *   5 = 扩展参考/梗百科（最先降级或裁剪）
 * @param {number} [input.maxTokens=1000] 总 Token 上限
 * @param {string} [input.separator='\n'] 拼接分隔符
 * @returns {{ text:string, tokens:number, trimmedIds:string[], droppedIds:string[], degradedTiers:Record<string,string> }}
 */
export function fitDynamicContext({ blocks = [], maxTokens = 1000, separator = '\n' } = {}) {
  const cap = Math.max(64, Math.floor(Number(maxTokens) || 1000))
  const items = (blocks || [])
    .map((b, idx) => {
      const rawText = String(b?.text || '').trim()
      const tiers = deriveSemanticTiers(rawText, { l1Text: b?.l1Text, l0Text: b?.l0Text })
      return {
        idx,
        id: String(b?.id || `block_${idx}`),
        text: rawText,
        l1Text: tiers.l1,
        l0Text: tiers.l0,
        tier: 'L2',
        priority: Number.isFinite(Number(b?.priority)) ? Number(b.priority) : 5,
        minTokens: Math.max(0, Math.floor(Number(b?.minTokens) || 0)),
      }
    })
    .filter((b) => b.text.length > 0)

  if (!items.length) {
    return { text: '', tokens: 0, trimmedIds: [], droppedIds: [], degradedTiers: {} }
  }

  for (const it of items) {
    it.tokens = estimateTokens(it.text)
    it.currentText = it.text
  }

  const sepTokens = estimateTokens(separator)
  const totalTokens = () => {
    let sum = 0
    let active = 0
    for (const it of items) {
      if (it.tokens > 0) {
        sum += it.tokens
        active += 1
      }
    }
    return sum + Math.max(0, active - 1) * sepTokens
  }
  const trimmedIds = []
  const droppedIds = []
  const degradedTiers = {}

  if (totalTokens() > cap) {
    // 优先级数字越大（越不重要）越先被降级/裁剪；同优先级按靠后者先处理
    const trimOrder = [...items].sort((a, b) => (b.priority - a.priority) || (b.idx - a.idx))

    // Pass 1：L2 → L1 语义概览降级（保护 priority=1，优先不动硬规则）
    for (const it of trimOrder) {
      if (totalTokens() <= cap) break
      if (it.priority <= 1 || !it.l1Text) continue
      const l1Toks = estimateTokens(it.l1Text)
      if (l1Toks < it.tokens && l1Toks >= it.minTokens) {
        it.currentText = it.l1Text
        it.tokens = l1Toks
        it.tier = 'L1'
        degradedTiers[it.id] = 'L1'
        if (!trimmedIds.includes(it.id)) trimmedIds.push(it.id)
      }
    }

    // Pass 2：L1/L2 → L0 单行语义锚点降级
    if (totalTokens() > cap) {
      for (const it of trimOrder) {
        if (totalTokens() <= cap) break
        if (it.priority <= 1 || !it.l0Text) continue
        const l0Toks = estimateTokens(it.l0Text)
        if (l0Toks < it.tokens && l0Toks >= Math.min(it.minTokens, l0Toks)) {
          if (it.minTokens > 0 && l0Toks < it.minTokens) continue
          it.currentText = it.l0Text
          it.tokens = l0Toks
          it.tier = 'L0'
          degradedTiers[it.id] = 'L0'
          if (!trimmedIds.includes(it.id)) trimmedIds.push(it.id)
        }
      }
    }

    // Pass 3：仍超预算时，第一轮尽量保留 minTokens，并继续保护 priority <= 1
    if (totalTokens() > cap) {
      for (const it of trimOrder) {
        if (it.priority <= 1) continue
        const overflow = totalTokens() - cap
        if (overflow <= 0) break

        const target = Math.max(it.minTokens, it.tokens - overflow)
        if (target < it.tokens) {
          if (target <= 0) {
            it.currentText = ''
            it.tokens = 0
            degradedTiers[it.id] = 'dropped'
            if (!droppedIds.includes(it.id)) droppedIds.push(it.id)
          } else {
            const cut = trimToTokens(it.currentText, target)
            it.currentText = cut.text
            it.tokens = estimateTokens(cut.text)
            if (cut.trimmed) {
              degradedTiers[it.id] = 'trimmed'
              if (!trimmedIds.includes(it.id)) trimmedIds.push(it.id)
            }
          }
        }
      }
    }

    // Pass 4：如果保底 minTokens 之后仍然超预算，按同样逆序继续压缩（仍尽量最后动 priority=1）
    if (totalTokens() > cap) {
      for (const it of trimOrder) {
        const overflow = totalTokens() - cap
        if (overflow <= 0) break
        if (!it.tokens) continue
        const target = Math.max(0, it.tokens - overflow)
        if (target <= 0) {
          it.currentText = ''
          it.tokens = 0
          degradedTiers[it.id] = 'dropped'
          if (!droppedIds.includes(it.id)) droppedIds.push(it.id)
        } else {
          const cut = trimToTokens(it.currentText, target)
          it.currentText = cut.text
          it.tokens = estimateTokens(cut.text)
          if (cut.trimmed) {
            degradedTiers[it.id] = 'trimmed'
            if (!trimmedIds.includes(it.id)) trimmedIds.push(it.id)
          }
        }
      }
    }
  }

  const finalText = items
    .map((it) => it.currentText)
    .filter(Boolean)
    .join(separator)

  return {
    text: finalText,
    tokens: estimateTokens(finalText),
    trimmedIds,
    droppedIds,
    degradedTiers,
  }
}

/** 将历史字符预算平滑换算为 Token 预算（兼容旧版 dynamic_context_budget 配置） */
export function charsBudgetToTokens(charBudget, fallbackTokens = 1000) {
  const n = Number(charBudget)
  if (!Number.isFinite(n) || n <= 0) return fallbackTokens
  // 中文主导场景约 1.5~1.7 字符/token，取 1.55 保证不会比原字符预算更紧
  return Math.max(180, Math.round(n / 1.55))
}
