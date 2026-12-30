import { cosineSim, encodeLearnVector } from './store.mjs';

const GENERIC_SITUATIONS = new Set(['日常聊天', '日常', '聊天', '通用', 'general']);

export function buildStyleSemanticText(item = {}) {
  const sit = String(item.situation || '').trim();
  // 按需语境招式（mindset）：只对「触发语境 + 真实触发原话」建向量，避免抽象招式正文造成跨层语义鸿沟
  if (item.source_type === 'mindset') {
    const parts = [
      sit && !GENERIC_SITUATIONS.has(sit.toLowerCase()) ? `触发语境：${sit}` : '',
      item.example_user ? `触发原话：${item.example_user}` : '',
    ].filter(Boolean);
    if (parts.length) return parts.join('；').slice(0, 600);
  }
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

const SERIOUS_OR_SAD_RE = /(?:难受|哭了|崩了|崩溃|出事|帮我查|报错|求助|严肃|别开玩笑|生病|发烧|住院|抑郁|失恋|焦虑|委屈|难过|考砸|好废|丢包|\bping\b|连不上网|排查|怎么修|睡不着|好累|腰.*断|帮我写|提醒我)/i;
const SHORT_OR_GREETING_RE = /^(?:嗯+|哦+|好+|好的|行|行吧|晚安|早安|在吗|在干嘛|在干嘛呢|干嘛呢|收到|明白|ok|kk|hh+|哈哈+)[。！!？?~～]*$/i;
const styleRotationsByStore = new WeakMap();
const fallbackStyleRotation = createStyleRotation();
function getStyleRotationFor(store) {
  if (!store || typeof store !== 'object') return fallbackStyleRotation;
  let rot = styleRotationsByStore.get(store);
  if (!rot) {
    rot = createStyleRotation();
    styleRotationsByStore.set(store, rot);
  }
  return rot;
}

/**
 * 回复前挑选最契合语境的已批准表达、Few-shot 与按需语境招式（mindset）
 * 含 0ms 语境短路过滤（严肃/低落/短敷衍）、mindset 独立高阈值+Top-1 上限+60m 冷却与防复读轮换
 */
export function selectApprovedStyles(
  store,
  query = '',
  scopeId = 'global',
  { limit = 3, recordUse = true, queryVector = null, minVectorScore = 0.44, mindsetMinVectorScore = 0.56 } = {}
) {
  const now = Date.now();
  const qClean = String(query || '').trim();
  const qLower = qClean.toLowerCase();
  const isSeriousOrSad = SERIOUS_OR_SAD_RE.test(qLower);
  const isShortOrGreeting = !qClean || qClean.length <= 3 || SHORT_OR_GREETING_RE.test(qLower);

  const approved = store.listStyleSamples({ status: 'approved', scopeId, limit: 120 })
    .filter(s => {
      if (Number(s.cooldown_until || 0) > now) return false;
      // 招式心法（mindset）：在严肃/难过/短回复/打招呼语境下 0ms 硬短路，绝不硬抖机灵
      if (s.source_type === 'mindset' && (isSeriousOrSad || isShortOrGreeting)) return false;
      const avoidRaw = String(s.avoid_in || '').trim();
      if (avoidRaw) {
        if (isSeriousOrSad && /(?:严肃|求助|难过|难受|生气|焦虑|紧急|排查)/.test(avoidRaw)) return false;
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

  const styleRotation = getStyleRotationFor(store);
  const scored = approved.map(item => {
    const isMindset = item.source_type === 'mindset';
    // mindset 词法匹配也只看触发语境与触发例句，不拿抽象招式正文硬凑
    const hay = isMindset
      ? `${item.situation} ${item.example_user}`
      : `${item.situation} ${item.label} ${item.example_user} ${item.meaning}`;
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
    return { item, isMindset, score: (baseSim + scopeBonus + fewShotBonus + freshnessBonus) * rotFactor, vecSim, lexSim, usedVector };
  });

  scored.sort((a, b) => b.score - a.score);
  const picked = [];
  let mindsetCount = 0;
  const effMindsetVecThreshold = Math.max(Number(minVectorScore) || 0.44, Number(mindsetMinVectorScore) || 0.56);

  for (const x of scored) {
    if (picked.length >= limit) break;
    if (x.isMindset) {
      if (mindsetCount >= 1) continue; // 每轮最多 1 条招式，宁缺毋滥
      if (!qToks.size && !qArr) continue; // 无语境绝不盲塞招式
      const pass = x.usedVector
        ? (x.vecSim >= effMindsetVecThreshold || x.lexSim >= 0.24)
        : (x.lexSim >= 0.22);
      if (!pass) continue;
      mindsetCount++;
      picked.push(x.item);
    } else {
      const pass = (!qToks.size && !qArr)
        ? true
        : (x.usedVector ? (x.vecSim >= minVectorScore || x.lexSim >= 0.18) : (x.score >= 0.12));
      if (!pass) continue;
      picked.push(x.item);
    }
  }

  if (recordUse && picked.length) {
    const mindsetIds = picked.filter(p => p.source_type === 'mindset').map(p => p.id);
    const normalIds = picked.filter(p => p.source_type !== 'mindset').map(p => p.id);
    styleRotation.markUsed(picked.map(p => p.id), now);
    if (normalIds.length) store.markStyleUsed(normalIds, 8 * 60 * 1000);
    if (mindsetIds.length) store.markStyleUsed(mindsetIds, 60 * 60 * 1000); // 招式冷却 60 分钟防复读
  }
  return picked;
}
