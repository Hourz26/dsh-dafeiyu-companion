/**
 * 人格渐进演化提案 + 自动备份与回滚
 * 原则：绝不直接覆盖基础人设，只生成增量风格补丁（persona delta），经审查批准后生效。
 */
export async function minePersonaProposal({ store, llmJson, scopeId = 'global', messages = [], config = {} }) {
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
    const saved = store.createPersonaReview({
      scopeId,
      title: String(prop.title || '语气微调建议').slice(0, 24),
      proposedPatch: String(prop.proposed_patch || '').slice(0, 180),
      reason: String(prop.reason || '').slice(0, 140),
      evidence: Array.isArray(prop.evidence) ? prop.evidence.slice(0, 3).map(e => String(e).slice(0, 80)) : [],
      confidence: Number(prop.confidence ?? 0.68),
    });
    if (saved) created = 1;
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
