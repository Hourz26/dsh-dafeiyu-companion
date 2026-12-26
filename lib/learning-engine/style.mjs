import { cosineSim, encodeLearnVector } from './store.mjs';

const GENERIC_SITUATIONS = new Set(['日常聊天', '日常', '聊天', '通用', 'general']);

export function buildStyleSemanticText(item = {}) {
  const sit = String(item.situation || '').trim();
  const parts = [
    sit && !GENERIC_SITUATIONS.has(sit.toLowerCase()) ? `情境：${sit}` : '',
    item.label ? `表达：${item.label}` : '',
    item.meaning ? `含义：${item.meaning}` : '',
    item.example_user ? `触发示例：${item.example_user}` : '',
    item.example_reply ? `参考回复：${item.example_reply}` : '',
  ].filter(Boolean);
  return parts.join('；').slice(0, 600);
}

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
 * 从真实人类用户对话中提炼表达风格与常用说法（严格过滤 assistant 自身消息，防止 AI 左脚踩右脚自我强化）
 */
export async function mineStyleBatch({ store, llmJson, embedFn = null, scopeId, messages, config }) {
  const started = Date.now();
  const userMsgs = messages.filter(m => m.role === 'user' && String(m.content || '').trim().length >= 2);
  const assistantTexts = messages
    .filter(m => m.role === 'assistant')
    .map(m => String(m.content || '').trim())
    .filter(Boolean);

  if (userMsgs.length < 2 || typeof llmJson !== 'function') {
    return { created: 0, latencyMs: Date.now() - started };
  }

  const transcript = userMsgs
    .slice(-24)
    .map(m => `${m.user_name || m.user_id || '用户'}：${m.content}`)
    .join('\n')
    .slice(0, 3200);

  const systemPrompt = `你是拟人化聊天助手「大肥鱼」的真实人类表达学习提炼器（仅从人类发言学习，严禁自我学习或复读助手回复）。
请只从以下真实人类（主人/群友）的发言中，提炼真正有网感、有意思、值得参考的「人类口癖/短语表达/风格」或用户明确示范的 Few-shot 表达；严格过滤普通问答陈述句、工具/报错/任务进度催促（如“报错了”“好了莫”“子agent”）。
宁缺毋滥：没有真正值得学的新表达就必须返回 {"items":[]}。
必须输出纯 JSON：
{"items":[{"kind":"expression|few_shot|style","situation":"适用情境(<=25字)","label":"从人类原话提炼的简短说法(<=16字)","example_user":"对应人类原话摘录(必填)","example_reply":"自然参考用法(<=45字，可空)","meaning":"语气或用法说明(<=40字)","avoid_in":"避用情境如严肃求助","confidence":0.0到1.0}]}`;

  const userPrompt = `请仅从以下真实人类发言中提炼最多 3 条高质量表达样本（不要编造，没有就返回 {"items":[]}）：\n${transcript}`;

  const parsed = await llmJson({ systemPrompt, userPrompt });
  const items = Array.isArray(parsed?.items) ? parsed.items : [];
  const autoThreshold = config.autoApproveHighConfidence ? (config.autoApproveThreshold ?? 0.88) : 2.0;

  const userCorpus = userMsgs.map(m => String(m.content || '')).join('\n').toLowerCase();
  const assistantCorpus = assistantTexts.join('\n').toLowerCase();
  const isSelfEcho = (label, reply) => {
    const l = String(label || '').trim().toLowerCase();
    const r = String(reply || '').trim().toLowerCase();
    if (/^(?:本鱼|派个小弟|换入口)/.test(l)) return true;
    // 若 label 或完整回复直接来自 assistant 自身台词且未在人类发言中出现，坚决拦截防自循环
    if (l.length >= 3 && assistantCorpus.includes(l) && !userCorpus.includes(l)) return true;
    if (r.length >= 6 && assistantCorpus.includes(r) && !userCorpus.includes(r)) return true;
    return false;
  };

  let created = 0;
  for (const it of items.slice(0, 3)) {
    const label = String(it?.label || '').trim();
    const conf = Number(it?.confidence ?? 0.65);
    if (!label || conf < 0.55) continue;
    if (isSelfEcho(label, it?.example_reply)) continue;
    const kind = ['expression', 'few_shot', 'style'].includes(it?.kind) ? it.kind : 'expression';
    const status = conf >= autoThreshold ? 'approved' : 'pending';
    const candidateDraft = {
      situation: it.situation || '',
      label,
      example_user: it.example_user || '',
      example_reply: it.example_reply || '',
      meaning: it.meaning || '',
    };
    let vec = null;
    if (typeof embedFn === 'function') {
      try {
        const semText = buildStyleSemanticText(candidateDraft);
        if (semText) {
          vec = await embedFn(semText);
          const dedupThreshold = Number(config.styleDedupThreshold ?? 0.87);
          if (vec && vec.length && dedupThreshold > 0 && typeof store.findSemanticDuplicateStyle === 'function') {
            const semDup = store.findSemanticDuplicateStyle(vec, { scopeId, threshold: dedupThreshold });
            if (semDup) continue;
          }
        }
      } catch {}
    }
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
    if (saved) {
      created++;
      if (vec && vec.length && typeof store.upsertVector === 'function') {
        store.upsertVector('style', saved.id, vec, config.embeddingProvider?.model || 'bge-base-zh-v1.5');
      }
    }
  }

  const latencyMs = Date.now() - started;
  store.recordBatch({
    batchType: 'style',
    scopeId,
    processedMessages: userMsgs.length,
    createdCount: created,
    detail: `分析 ${userMsgs.length} 条人类发言（已排除助手自说），提炼 ${created} 条表达样本`,
    latencyMs,
  });
  return { created, latencyMs };
}

import { createStyleRotation } from '../tier2b-enhancements.mjs';

const SERIOUS_OR_SAD_RE = /(?:难受|哭了|崩了|崩溃|出事|帮我查|报错|求助|严肃|别开玩笑|生病|发烧|住院|抑郁|失恋|焦虑|委屈|难过)/i;
const styleRotation = createStyleRotation();

/**
 * 回复前挑选最契合语境的已批准表达与 Few-shot 样本（含避用情境过滤、防复读冷却与真实 use_count 统计）
 */
export function selectApprovedStyles(
  store,
  query = '',
  scopeId = 'global',
  { limit = 3, recordUse = true, queryVector = null, minVectorScore = 0.44 } = {}
) {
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
  const qArr = queryVector && queryVector.length
    ? (queryVector instanceof Float32Array ? queryVector : Float32Array.from(queryVector))
    : null;
  const qNorm = qArr ? encodeLearnVector(qArr).norm : 0;
  const vectorMap = (qArr && qNorm && typeof store.getVectorsByIds === 'function')
    ? store.getVectorsByIds('style', approved.map(x => x.id))
    : new Map();

  const scored = approved.map(item => {
    const hay = `${item.situation} ${item.label} ${item.example_user} ${item.meaning}`;
    const lexSim = qToks.size ? overlapScore(qToks, tokenizeForMatch(hay)) : 0;
    const vecEntry = vectorMap.get(item.id);
    const usedVector = Boolean(qArr && qNorm && vecEntry && vecEntry.dim === qArr.length);
    const vecSim = usedVector ? Math.max(0, cosineSim(qArr, qNorm, vecEntry.vector, vecEntry.norm)) : 0;
    const baseSim = usedVector ? (vecSim * 0.68 + lexSim * 0.32) : lexSim;
    const scopeBonus = item.scope_id === scopeId && scopeId !== 'global' ? 0.15 : 0;
    const fewShotBonus = item.kind === 'few_shot' && item.example_reply ? 0.08 : 0;
    const freshnessBonus = 0.05 / (1 + Number(item.use_count || 0) * 0.25);
    // P62：表达权重复原轮换（刚用过降权至 0.45x，按 45m 平滑复原，避免反复复读同一批梗）
    const rotFactor = styleRotation.factor(item.id, now);
    return { item, score: (baseSim + scopeBonus + fewShotBonus + freshnessBonus) * rotFactor, vecSim, lexSim, usedVector };
  });

  scored.sort((a, b) => b.score - a.score);
  const picked = scored
    .filter(x => {
      if (!qToks.size && !qArr) return true;
      if (x.usedVector) {
        return x.vecSim >= minVectorScore || x.lexSim >= 0.18;
      }
      return x.score >= 0.12;
    })
    .slice(0, limit)
    .map(x => x.item);

  if (recordUse && picked.length) {
    const pickedIds = picked.map(p => p.id);
    styleRotation.markUsed(pickedIds, now);
    store.markStyleUsed(pickedIds, 8 * 60 * 1000);
  }
  return picked;
}
