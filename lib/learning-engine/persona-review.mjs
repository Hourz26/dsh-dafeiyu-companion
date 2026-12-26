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
 * 第二层元归纳（案例 → 跨话题通用思维心法）：
 * 从积累的贴吧高赞热评 / 表达样本中剥离具体话题，蒸馏出 1~2 条跨话题通用的
 * 「喜剧脑回路 / 阴阳怪气原则 / 发图选型直觉」，写入 global 人格演化审查队列，
 * 批准后作为常驻额外提示词（persona_delta）每轮生效，让大肥鱼真正举一反三。
 */
export async function distillThinkingMindsets({ store, llmJson, minSamples = 3 } = {}) {
  const started = Date.now();
  if (typeof llmJson !== 'function') {
    return { ok: false, created: 0, reason: '学习总结模型尚未就绪', latencyMs: 0 };
  }
  const allStyles = store.listStyleSamples({ limit: 80 });
  const tiebaSamples = allStyles.filter(s =>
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

  const existing = store.listPersonaReviews({ limit: 40 })
    .filter(r => r.status === 'pending' || r.status === 'approved')
    .map(r => `- [${r.status}] ${r.title}：${r.proposed_patch}`)
    .join('\n');

  const sampleText = tiebaSamples
    .slice(0, 20)
    .map((s, idx) => `${idx + 1}. 情境「${s.situation || s.label}」${s.example_user ? `｜上文：${s.example_user}` : ''}｜套路：${s.meaning || s.label}${s.example_reply ? `｜原话：${s.example_reply}` : ''}`)
    .join('\n')
    .slice(0, 4200);

  const systemPrompt = `你是「大肥鱼」的思维方式元归纳器。
下面是一批她从贴吧/群聊攒下的具体高赞神回复案例。请你**彻底剥离具体话题**，分析这些高赞回复**为什么好笑、用了什么可迁移的思维机制或选图直觉**（例如：结构类比降维如猫鼠队同构画面、字面精准反杀如满足规则却换最违和载体、先夸半句再补刀、何时该发同构动画图 vs 抽象吊图 vs 角色表情包），提炼出 **1~2 条跨话题通用的常驻思维心法**。

要求：
1. 必须能直接指导她在**全新陌生话题**下举一反三，绝不能写成“聊到XX话题时说YY”这种死规则。
2. 严禁与「已有常驻心法/微调补丁」重复。
3. 每条 proposed_patch 控制在 35~95 字，口吻直接、可执行。
4. 严格输出纯 JSON：
{"proposals":[{"title":"<=14字心法名（如：字面反杀交卷 / 动画同构降维 / 三类图选型直觉）","proposed_patch":"35~95字跨话题通用的思考方式或选图心法","reason":"<=60字归纳自哪些案例的共性","evidence":["提炼依据1","提炼依据2"],"confidence":0.75到0.98}]}`;

  const userPrompt = `${existing ? `已有常驻心法/微调补丁（禁止重复）：\n${existing}\n\n` : ''}待归纳的高赞神回复案例（共 ${tiebaSamples.length} 条）：\n${sampleText}`;

  const parsed = await llmJson({ systemPrompt, userPrompt });
  const list = Array.isArray(parsed?.proposals) ? parsed.proposals : (parsed?.proposal ? [parsed.proposal] : []);
  let created = 0;
  const createdItems = [];

  for (const prop of list.slice(0, 2)) {
    if (!prop?.proposed_patch || Number(prop.confidence ?? 0.7) < 0.65) continue;
    const saved = store.createPersonaReview({
      scopeId: 'global',
      title: String(prop.title || '贴吧思维心法').slice(0, 24),
      proposedPatch: String(prop.proposed_patch || '').slice(0, 180),
      reason: String(prop.reason || '由多条高赞神回复跨话题元归纳提炼').slice(0, 140),
      evidence: Array.isArray(prop.evidence) ? prop.evidence.slice(0, 3).map(e => String(e).slice(0, 80)) : [],
      confidence: Number(prop.confidence ?? 0.8),
    });
    if (saved) {
      created += 1;
      createdItems.push(saved);
    }
  }

  const latencyMs = Date.now() - started;
  store.recordBatch({
    batchType: 'mindset_distill',
    scopeId: 'global',
    processedMessages: tiebaSamples.length,
    createdCount: created,
    detail: created ? `从 ${tiebaSamples.length} 条案例提炼 ${created} 条常驻思维心法` : `分析 ${tiebaSamples.length} 条案例，暂无新增不重复思维心法`,
    latencyMs,
  });
  return { ok: true, created, sampleCount: tiebaSamples.length, items: createdItems, latencyMs };
}
