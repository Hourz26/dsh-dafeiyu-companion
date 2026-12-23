import { normalizeKey } from './store.mjs';

const STOP_WORDS = new Set([
  '的', '了', '是', '我', '你', '他', '她', '它', '们', '这', '那', '在', '有', '和', '就', '都', '也', '还', '很', '不', '没', '吗', '呢', '吧', '啊', '呀', '哦', '嗯', '哈', '哈哈', '哈哈哈',
  '什么', '怎么', '为什么', '可以', '不是', '没有', '一个', '这个', '那个', '现在', '今天', '明天', '昨天', '时候', '觉得', '知道', '喜欢', '一下', '还是', '因为', '所以', '但是', '如果', '已经', '其实', '真的', '好像', '感觉', '应该', '可能', '问题', '大家', '我们', '你们', '他们', '自己', '东西', '事情', '然后', '比较', '非常', '直接', '出来', '起来', '下去', 'ok', 'yes', 'no', 'http', 'https', 'www', 'com', '大肥鱼', '小鲸鱼', '肥鱼',
]);

/**
 * 零成本统计预筛：从用户消息中提取高频或突发候选词（自动跳过 bot 自身消息）
 */
export function extractJargonCandidates(messages = [], { minOccurrences = 2, maxCandidates = 12 } = {}) {
  const userMsgs = messages.filter(m => m.role === 'user' && String(m.content || '').trim().length >= 2);
  const stats = new Map(); // termKey -> { term, count, users: Set, samples: [] }

  const addCandidate = (rawTerm, msg) => {
    const term = String(rawTerm || '').trim();
    const key = normalizeKey(term);
    if (!key || key.length < 2 || key.length > 10) return;
    if (/^\d+$/.test(key)) return;
    if (STOP_WORDS.has(key)) return;
    let entry = stats.get(key);
    if (!entry) {
      entry = { term, key, count: 0, users: new Set(), samples: [] };
      stats.set(key, entry);
    }
    entry.count++;
    if (msg.user_id) entry.users.add(String(msg.user_id));
    if (entry.samples.length < 3) {
      const sample = String(msg.content || '').trim().slice(0, 80);
      if (!entry.samples.includes(sample)) entry.samples.push(sample);
    }
  };

  for (const msg of userMsgs) {
    const text = String(msg.content || '');
    // 1. 英文/数字梗或缩写（如 gkd, yyds, xswl, 666, emo）
    const asciiMatches = text.match(/\b[a-zA-Z][a-zA-Z0-9_-]{1,10}\b/g) || [];
    for (const w of asciiMatches) addCandidate(w, msg);
    // 2. 引号/书名号内显式强调的新词
    const quoted = text.match(/[「『“"《]([^」』”"》]{2,8})[」』”"》]/g) || [];
    for (const q of quoted) addCandidate(q.slice(1, -1), msg);
    // 3. 2~4 字中文片段（短消息或感叹句中高频重复词）
    const cjkChunks = text.match(/[\u4e00-\u9fff]{2,12}/g) || [];
    for (const chunk of cjkChunks) {
      if (chunk.length <= 4) {
        addCandidate(chunk, msg);
      } else {
        for (let len = 2; len <= 4; len++) {
          for (let i = 0; i <= chunk.length - len; i++) {
            addCandidate(chunk.slice(i, i + len), msg);
          }
        }
      }
    }
  }

  return [...stats.values()]
    .filter(c => c.count >= minOccurrences)
    .sort((a, b) => ((b.count * 2 + b.users.size) - (a.count * 2 + a.users.size)) || (b.term.length - a.term.length))
    .slice(0, maxCandidates);
}

/**
 * 调用轻量总结模型结合上下文推断黑话含义，默认写入审查队列
 */
export async function mineJargonBatch({ store, llmJson, scopeId, messages, config }) {
  const started = Date.now();
  const candidates = extractJargonCandidates(messages, {
    minOccurrences: config.jargonMinOccurrences ?? 2,
    maxCandidates: 10,
  });

  if (!candidates.length || typeof llmJson !== 'function') {
    return { created: 0, candidates: candidates.length, latencyMs: Date.now() - started };
  }

  const existingKeys = new Set(
    store.listJargon({ scopeId, limit: 300 }).map(j => j.term_key)
  );
  const fresh = candidates.filter(c => !existingKeys.has(c.key));
  if (!fresh.length) {
    return { created: 0, candidates: 0, latencyMs: Date.now() - started };
  }

  const systemPrompt = `你是中文互联网与群聊黑话/梗词典分析器。
只提取真正的「网络黑话、群内专属梗、特殊缩写或圈层暗语」，严格剔除普通日常词（如“今天”“吃饭”“电脑”“上班”“谢谢”）。
必须输出纯 JSON：
{"items":[{"term":"原词","meaning":"<=40字通俗解释","confidence":0.0到1.0,"is_global":true或false}]}`;

  const userPrompt = `请从以下候选词及其真实聊天上下文中筛选真正的黑话/梗：\n` +
    fresh.map(c => `- 候选词「${c.term}」（出现${c.count}次）：${c.samples.join(' / ')}`).join('\n');

  const parsed = await llmJson({ systemPrompt, userPrompt });
  const items = Array.isArray(parsed?.items) ? parsed.items : [];
  const autoThreshold = config.autoApproveHighConfidence ? (config.autoApproveThreshold ?? 0.88) : 2.0;

  let created = 0;
  for (const it of items.slice(0, 6)) {
    const term = String(it?.term || '').trim();
    const meaning = String(it?.meaning || '').trim();
    const conf = Number(it?.confidence ?? 0.65);
    if (!term || !meaning || conf < 0.55) continue;
    const matchCand = fresh.find(c => c.key === normalizeKey(term));
    const status = conf >= autoThreshold ? 'approved' : 'pending';
    const saved = store.upsertJargon({
      term,
      scopeId,
      isGlobal: Boolean(it.is_global),
      meaning,
      contextSample: matchCand?.samples?.[0] || '',
      occurrences: matchCand?.count || 1,
      confidence: conf,
      status,
      sourceType: 'auto',
    });
    if (saved) created++;
  }

  const latencyMs = Date.now() - started;
  store.recordBatch({
    batchType: 'jargon',
    scopeId,
    processedMessages: messages.length,
    createdCount: created,
    detail: `预筛 ${fresh.length} 候选，提取 ${created} 条黑话`,
    latencyMs,
  });
  return { created, candidates: fresh.length, latencyMs };
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 回复前精准命中查询：仅注入已批准的黑话解释
 */
export function queryMatchingJargon(store, text, scopeId = 'global', { maxItems = 4, recordUse = true } = {}) {
  const raw = String(text || '').toLowerCase();
  if (!raw.trim()) return [];
  const approved = store.listJargon({ status: 'approved', scopeId, limit: 300 });
  const matched = [];
  for (const item of approved) {
    const t = String(item.term || '').toLowerCase().trim();
    if (!t || t.length < 2) continue;
    const hit = /^[a-z0-9_-]+$/.test(t)
      ? new RegExp(`(?<![a-z0-9_])${escapeRegExp(t)}(?![a-z0-9_])`, 'i').test(raw)
      : raw.includes(t);
    if (hit) {
      matched.push(item);
      if (matched.length >= maxItems) break;
    }
  }
  if (recordUse && matched.length) {
    store.markJargonUsed(matched.map(m => m.id));
  }
  return matched;
}
