/**
 * 人格渐进演化提案 + 自动备份与回滚
 * 原则：绝不直接覆盖基础人设，只生成增量风格补丁（persona delta），经审查批准后生效。
 */
export async function minePersonaProposal({ store, llmJson, scopeId = 'global', messages = [], config = {}, antiBrainwashGate = null } = {}) {
  const started = Date.now();
  if (messages.length < 6 || typeof llmJson !== 'function') {
    return { created: 0, latencyMs: Date.now() - started };
  }

  const existing = store.listPersonaReviews({ limit: 30 })
    .filter(r => r.status === 'pending' || r.status === 'approved')
    .map(r => `- [${r.status}] ${r.title}: ${r.proposed_patch}`)
    .join('\n');

  const transcript = messages
    .slice(-30)
    .map(m => `${m.role === 'assistant' ? '大肥鱼' : (m.user_name || m.user_id || '用户')}：${m.content}`)
    .join('\n')
    .slice(0, 3600);

  const systemPrompt = `你是拟人化伴侣「大肥鱼」的人格演化顾问。
请仅基于「人类用户对大肥鱼的明确偏好反馈、风格纠正或稳定互动习惯」（例如用户提出少用 emoji、喜欢更简短或更温柔），判断是否值得提出 1 条轻量级、渐进式的「语气/互动习惯微调补丁」（不会破坏原有核心人设，也不与已有补丁重复）。
严禁把大肥鱼自己说过的口头禅、工具/手机操作话术或单次偶然玩笑当作人格演化提案！
如果人类用户没有表现出明确的风格偏好或纠正反馈，必须返回 {"proposal": null}。
必须输出纯 JSON：
{"proposal":{"title":"<=14字标题","proposed_patch":"<=80字具体可执行的说话/互动风格补充","reason":"<=60字提出理由","evidence":["用户原话证据1","用户原话证据2"],"confidence":0.0到1.0}}`;

  const userPrompt = `${existing ? `已有补丁：\n${existing}\n\n` : ''}最近对话：\n${transcript}`;

  const parsed = await llmJson({ systemPrompt, userPrompt });
  const prop = parsed?.proposal;
  let created = 0;

  if (prop && prop.proposed_patch && Number(prop.confidence ?? 0.6) >= 0.6) {
    // S41：抗洗脑演变门槛（需 >=3 次独立经历 + 跨 >=30 天才进入正式人格审查）
    let gatePassed = true
    let gateReason = ''
    if (antiBrainwashGate && config?.antiBrainwashEnabled !== false) {
      const verdict = antiBrainwashGate.evaluate({
        title: String(prop.title || '语气微调建议').slice(0, 24),
        proposedPatch: String(prop.proposed_patch || '').slice(0, 180),
        evidence: Array.isArray(prop.evidence) ? prop.evidence : [],
        sessionId: scopeId,
        enabled: true,
        minOccurrences: Number(config?.antiBrainwashMinOccurrences || 3),
        minSpanDays: Number(config?.antiBrainwashMinDays || 30),
      })
      gatePassed = Boolean(verdict.allowed)
      gateReason = verdict.reason || ''
    }
    if (gatePassed) {
      const saved = store.createPersonaReview({
        scopeId,
        title: String(prop.title || '语气微调建议').slice(0, 24),
        proposedPatch: String(prop.proposed_patch || '').slice(0, 180),
        reason: String(prop.reason || '').slice(0, 140),
        evidence: Array.isArray(prop.evidence) ? prop.evidence.slice(0, 3).map(e => String(e).slice(0, 80)) : [],
        confidence: Number(prop.confidence ?? 0.68),
      })
      if (saved) created = 1
    } else if (gateReason) {
      store.recordBatch({
        batchType: 'persona_guard',
        scopeId,
        processedMessages: messages.length,
        createdCount: 0,
        detail: `${prop.title || '偏好微调'}：${gateReason}`,
        latencyMs: Date.now() - started,
      })
    }
  }

  const latencyMs = Date.now() - started;
  store.recordBatch({
    batchType: 'persona',
    scopeId,
    processedMessages: messages.length,
    createdCount: created,
    detail: created ? `生成人格演化提案「${prop.title}」` : '本次对话暂无新增人格演化建议',
    latencyMs,
  });
  return { created, latencyMs };
}

/**
 * 构建已批准的人格演化增量提示词
 */
export function buildActivePersonaDelta(store, scopeId = 'global', { maxPatches = 5 } = {}) {
  const approved = store.listPersonaReviews({ status: 'approved', limit: 30 })
    .filter(r => r.scope_id === 'global' || r.scope_id === scopeId)
    .slice(0, maxPatches);
  if (!approved.length) return '';
  return approved.map(r => `- ${r.title}：${r.proposed_patch}`).join('\n');
}

/**
 * 第二层元归纳（案例 → 按语境向量召回的招式/思维心法卡片）：
 * 从积累的贴吧高赞热评 / 表达样本中剥离具体话题，蒸馏出 1~2 条带「触发语境 + 真实触发原话」的心法卡片，
 * 写入 learn_style_samples (kind='style', source_type='mindset') 并对其触发条件建向量。
 * 不再常驻污染 system prompt，只在聊天语境命中、非严肃/低落/短回复且不在冷却期时按需 Top-1 软注入。
 */
export async function distillThinkingMindsets({ store, llmJson, embedFn = null, config = {}, minSamples = 3 } = {}) {
  const started = Date.now();
  if (typeof llmJson !== 'function') {
    return { ok: false, created: 0, reason: '学习总结模型尚未就绪', latencyMs: 0 };
  }
  const allStyles = store.listStyleSamples({ limit: 500 });
  const tiebaSamples = allStyles.filter(s =>
    s.source_type !== 'mindset' &&
    (s.source_type === 'tieba' || s.kind === 'few_shot') &&
    (s.status === 'approved' || s.status === 'pending') &&
    (s.meaning || s.example_reply)
  );
  if (tiebaSamples.length < minSamples) {
    return {
      ok: false,
      created: 0,
      sampleCount: tiebaSamples.length,
      reason: `可用高赞/表达样本不足（当前 ${tiebaSamples.length} 条，至少需要 ${minSamples} 条）`,
      latencyMs: Date.now() - started,
    };
  }

  const existingMindsets = allStyles
    .filter(s => s.source_type === 'mindset' && (s.status === 'pending' || s.status === 'approved'))
    .map(s => `- [${s.status}] ${s.label}（触发：${s.situation}）：${s.meaning}`);
  const existing = existingMindsets.join('\n');

  const sampleText = tiebaSamples
    .slice(0, 20)
    .map((s, idx) => `${idx + 1}. 情境「${s.situation || s.label}」${s.example_user ? `｜上文：${s.example_user}` : ''}｜套路：${s.meaning || s.label}${s.example_reply ? `｜原话：${s.example_reply}` : ''}`)
    .join('\n')
    .slice(0, 4200);

  const systemPrompt = `你是「大肥鱼」的按需语境招式提炼器。
下面是一批她从贴吧/群聊攒下的高赞神回复案例。请你提炼出 **1~2 条按语境按需召回的喜剧脑回路/接梗招式卡片**（不会常驻主提示词，只在匹配到类似语境时才召回）。

要求：
1. 必须把「触发语境（trigger_cues）」和「真实对方原话例句（trigger_examples，2~3条）」写具体，方便向量模型精准匹配语境。
2. 招式本身（tactic）控制在 20~55 字，直接给角度不讲大道理，严禁“先夸再转折/先肯定再反转”类鱼八股模板。
3. 严禁与「已有招式卡片」重复。
4. 严格输出纯 JSON：
{"proposals":[{"title":"<=12字招式名","trigger_cues":"<=45字适用语境描述（什么话题/气氛下才触发）","trigger_examples":["真实触发原话1","真实触发原话2"],"tactic":"20~55字简短切入角度","demo":"<=35字极短示范句","avoid_in":"严肃求助、对方难过、技术排查、短回复","confidence":0.75到0.98}]}`;

  const userPrompt = `${existing ? `已有招式卡片（禁止重复）：\n${existing}\n\n` : ''}待归纳的高赞神回复案例（共 ${tiebaSamples.length} 条）：\n${sampleText}`;

  const parsed = await llmJson({ systemPrompt, userPrompt });
  const list = Array.isArray(parsed?.proposals) ? parsed.proposals : (parsed?.proposal ? [parsed.proposal] : []);
  let created = 0;
  const createdItems = [];

  for (const prop of list.slice(0, 2)) {
    const tactic = String(prop?.tactic || prop?.proposed_patch || '').trim();
    if (!tactic || Number(prop?.confidence ?? 0.7) < 0.65) continue;
    const title = String(prop?.title || '语境接梗招式').trim().slice(0, 20);
    const triggerCues = String(prop?.trigger_cues || prop?.reason || title).trim().slice(0, 80);
    const rawExamples = Array.isArray(prop?.trigger_examples)
      ? prop.trigger_examples
      : (Array.isArray(prop?.evidence) ? prop.evidence : []);
    const exampleUser = rawExamples
      .map(x => String(x || '').trim().slice(0, 60))
      .filter(Boolean)
      .slice(0, 3)
      .join(' | ');
    const demo = String(prop?.demo || '').trim().slice(0, 60);
    const avoidIn = String(prop?.avoid_in || '严肃求助、对方难过、技术排查、短回复').trim().slice(0, 60);

    const saved = store.upsertStyleSample({
      kind: 'style',
      scopeId: 'global',
      situation: triggerCues,
      label: title,
      exampleUser,
      exampleReply: demo,
      meaning: tactic.slice(0, 120),
      avoidIn,
      confidence: Number(prop?.confidence ?? 0.8),
      status: 'pending',
      sourceType: 'mindset',
    });
    if (saved && saved.status !== 'rejected') {
      created += 1;
      createdItems.push(saved);
      if (typeof embedFn === 'function') {
        try {
          const triggerText = [triggerCues ? `触发语境：${triggerCues}` : '', exampleUser ? `触发原话：${exampleUser}` : ''].filter(Boolean).join('；').slice(0, 600);
          if (triggerText) {
            const vec = await embedFn(triggerText);
            if (vec && vec.length && typeof store.upsertVector === 'function') {
              store.upsertVector('style', saved.id, vec, config?.embeddingProvider?.model || 'bge-base-zh-v1.5');
            }
          }
        } catch {}
      }
    }
  }

  const latencyMs = Date.now() - started;
  store.recordBatch({
    batchType: 'mindset_distill',
    scopeId: 'global',
    processedMessages: tiebaSamples.length,
    createdCount: created,
    detail: created ? `从 ${tiebaSamples.length} 条案例提炼 ${created} 条按需语境招式卡片` : `分析 ${tiebaSamples.length} 条案例，暂无新增不重复招式卡片`,
    latencyMs,
  });
  return { ok: true, created, sampleCount: tiebaSamples.length, items: createdItems, latencyMs };
}
