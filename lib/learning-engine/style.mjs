function tokenizeForMatch(text) {
  const s = String(text || '').toLowerCase();
  const toks = new Set();
  for (const w of (s.match(/[a-z0-9_]{2,}/g) || [])) toks.add(w);
  const cjk = s.replace(/[^\u4e00-\u9fff]/g, '');
  for (let i = 0; i < cjk.length; i++) {
    toks.add(cjk[i]);
    if (i + 1 < cjk.length) toks.add(cjk.slice(i, i + 2));
  }
  return toks;
}

function overlapScore(aSet, bSet) {
  if (!aSet.size || !bSet.size) return 0;
  let inter = 0;
  for (const t of aSet) if (bSet.has(t)) inter++;
  return inter / Math.sqrt(aSet.size * bSet.size);
}

/**
 * 从真实对话时间线中提炼表达风格与 Few-shot 示范样本
 */
export async function mineStyleBatch({ store, llmJson, scopeId, messages, config }) {
  const started = Date.now();
  if (messages.length < 2 || typeof llmJson !== 'function') {
    return { created: 0, latencyMs: Date.now() - started };
  }

  const transcript = messages
    .slice(-24)
    .map(m => `${m.role === 'assistant' ? '大肥鱼' : (m.user_name || m.user_id || '用户')}：${m.content}`)
    .join('\n')
    .slice(0, 3200);

  const systemPrompt = `你是拟人化聊天助手「大肥鱼」的表达风格与 Few-shot 提炼器。
请从对话中提炼真正自然、有网感、值得复用的「口癖/短语表达」或「经典一问一答 Few-shot 示范」，严格过滤普通无聊的陈述句和系统提示。
必须输出纯 JSON：
{"items":[{"kind":"expression|few_shot|style","situation":"适用情境(<=25字)","label":"简短说法或标题(<=16字)","example_user":"触发语境示例(可空)","example_reply":"自然示范回复(<=45字)","meaning":"语气或用法说明(<=40字)","avoid_in":"避用情境如严肃求助","confidence":0.0到1.0}]}`;

  const userPrompt = `请从以下对话中提炼最多 3 条高质量表达/Few-shot 样本（没有值得学的就返回 {"items":[]}）：\n${transcript}`;

  const parsed = await llmJson({ systemPrompt, userPrompt });
  const items = Array.isArray(parsed?.items) ? parsed.items : [];
  const autoThreshold = config.autoApproveHighConfidence ? (config.autoApproveThreshold ?? 0.88) : 2.0;

  let created = 0;
  for (const it of items.slice(0, 3)) {
    const label = String(it?.label || '').trim();
    const conf = Number(it?.confidence ?? 0.65);
    if (!label || conf < 0.55) continue;
    const kind = ['expression', 'few_shot', 'style'].includes(it?.kind) ? it.kind : 'expression';
    const status = conf >= autoThreshold ? 'approved' : 'pending';
    const saved = store.upsertStyleSample({
      kind,
      scopeId,
      situation: it.situation || '',
      label,
      exampleUser: it.example_user || '',
      exampleReply: it.example_reply || '',
      meaning: it.meaning || '',
      avoidIn: it.avoid_in || '严肃求助、对方难过时',
      confidence: conf,
      status,
      sourceType: 'auto',
    });
    if (saved) created++;
  }

  const latencyMs = Date.now() - started;
  store.recordBatch({
    batchType: 'style',
    scopeId,
    processedMessages: messages.length,
    createdCount: created,
    detail: `分析 ${messages.length} 条对话，提炼 ${created} 条表达/Few-shot 样本`,
    latencyMs,
  });
  return { created, latencyMs };
}

const SERIOUS_OR_SAD_RE = /(?:难受|哭了|崩了|崩溃|出事|帮我查|报错|求助|严肃|别开玩笑|生病|发烧|住院|抑郁|失恋|焦虑|委屈|难过)/i;

/**
 * 回复前挑选最契合语境的已批准表达与 Few-shot 样本（含避用情境过滤、防复读冷却与真实 use_count 统计）
 */
export function selectApprovedStyles(store, query = '', scopeId = 'global', { limit = 3, recordUse = true } = {}) {
  const now = Date.now();
  const qLower = String(query || '').toLowerCase();
  const isSeriousOrSad = SERIOUS_OR_SAD_RE.test(qLower);

  const approved = store.listStyleSamples({ status: 'approved', scopeId, limit: 120 })
    .filter(s => {
      if (Number(s.cooldown_until || 0) > now) return false;
      const avoidRaw = String(s.avoid_in || '').trim();
      if (avoidRaw) {
        if (isSeriousOrSad && /(?:严肃|求助|难过|难受|生气|焦虑|紧急)/.test(avoidRaw)) return false;
        const avoids = avoidRaw.split(/[、,，;；\s]+/).map(x => x.trim().toLowerCase()).filter(x => x.length >= 2);
        if (avoids.some(a => qLower.includes(a))) return false;
      }
      return true;
    });
  if (!approved.length) return [];

  const qToks = tokenizeForMatch(query);
  const scored = approved.map(item => {
    const hay = `${item.situation} ${item.label} ${item.example_user} ${item.meaning}`;
    const sim = qToks.size ? overlapScore(qToks, tokenizeForMatch(hay)) : 0;
    const scopeBonus = item.scope_id === scopeId && scopeId !== 'global' ? 0.15 : 0;
    const fewShotBonus = item.kind === 'few_shot' && item.example_reply ? 0.08 : 0;
    const freshnessBonus = 0.05 / (1 + Number(item.use_count || 0) * 0.25);
    return { item, score: sim + scopeBonus + fewShotBonus + freshnessBonus };
  });

  scored.sort((a, b) => b.score - a.score);
  const picked = scored
    .filter(x => x.score >= (qToks.size ? 0.12 : 0))
    .slice(0, limit)
    .map(x => x.item);

  if (recordUse && picked.length) {
    store.markStyleUsed(picked.map(p => p.id), 8 * 60 * 1000);
  }
  return picked;
}
