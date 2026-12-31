/**
 * Tier 2A 断言层、防出戏 OOC 门控、记忆反应反馈闭环 & 两步模糊纠错级联
 * （借鉴 AstrBot memory_companion assertions.py / write_gates.py / correction_cascade.py）
 * ============================================================================
 *   - M14 16 维断言层：区分单值修订链（改口封口 valid_to 保留历史）vs 多值并存 + 6 种认识论立场防玩笑入档
 *   - M2  meta_ooc 出戏元叙事检测：拦截「用户与AI角色扮演」类总结反噬人格
 *   - M35 记忆提及后下一轮用户反应 8 类反馈闭环（尴尬/否认自动切 avoid_unless_asked）
 *   - M47 两步自然语言模糊纠错（10 分钟一次性作用域绑定 planToken + 级联清除旧摘要残影）
 */

import { randomBytes } from 'node:crypto';
import { redactSensitiveText } from '../chat-polish.mjs';
import { contentDiceSimilarity } from './retrieval-math.mjs';

export const SINGLE_VALUE_DIMENSIONS = new Set([
  'birthday',
  'occupation',
  'residence',
  'preferred_address',
  'wake_time',
  'sleep_time',
  'relationship_status',
]);

export const MULTI_VALUE_DIMENSIONS = new Set([
  'preference',
  'dislike',
  'allergy',
  'boundary',
  'habit',
  'commitment',
  'pet',
  'family',
  'hobby',
]);

export const ALL_ASSERTION_DIMENSIONS = new Set([
  ...SINGLE_VALUE_DIMENSIONS,
  ...MULTI_VALUE_DIMENSIONS,
]);

export const EPISTEMIC_STANCES = new Set([
  'direct_fact',
  'joke_or_sarcasm',
  'roleplay',
  'hypothetical',
  'third_party_report',
  'fleeting_mood',
]);

/**
 * 1. M14：断言准入门控（只有 direct_fact 才允许晋升为稳定人物断言，防把玩笑/反话/RP 当真）
 */
export function normalizeAssertionCandidate(raw = {}) {
  const dimension = String(raw?.dimension || '').trim().toLowerCase();
  const value = redactSensitiveText(String(raw?.value || '').trim()).slice(0, 120);
  const stance = String(raw?.stance || 'direct_fact').trim().toLowerCase();
  const subject = String(raw?.subject || 'speaker_self').trim().toLowerCase();
  const qualifier = String(raw?.qualifier || '').trim().slice(0, 32);

  if (!ALL_ASSERTION_DIMENSIONS.has(dimension) || !value) {
    return { accept: false, reason: 'invalid_dimension_or_value' };
  }
  if (!EPISTEMIC_STANCES.has(stance)) {
    return { accept: false, reason: 'invalid_stance' };
  }
  if (stance !== 'direct_fact') {
    return { accept: false, reason: `non_factual_stance:${stance}` };
  }
  if (subject === 'third_party') {
    return { accept: false, reason: 'third_party_not_personal_profile' };
  }
  return {
    accept: true,
    assertion: {
      dimension,
      isSingleValue: SINGLE_VALUE_DIMENSIONS.has(dimension),
      qualifier,
      value,
      stance,
      subject,
      confidence: Math.min(1, Math.max(0.3, Number(raw?.confidence ?? 0.8))),
      sourceQuote: redactSensitiveText(String(raw?.source_quote || raw?.sourceQuote || '').trim()).slice(0, 120),
    },
  };
}

/**
 * 2. M2：防出戏元叙事（meta_ooc）门控
 */
const META_OOC_RE = /(?:(?:用户|玩家|主人).{0,8}(?:与|和|对)\s*(?:AI|人工智能|助手|机器人|大语言模型|LLM|角色).{0,10}(?:角色扮演|互动|对话|测试|扮演)|作为(?:一个)?(?:AI|人工智能|语言模型)|在本次(?:角色扮演|模拟对话|测试会话)中|系统提示词(?:设定|要求)|(?:AI|模型)(?:顺着|配合|保持)人设)/i;

export function detectMetaOocNarrative(text) {
  const s = String(text || '').trim();
  if (!s) return { isMetaOoc: false, reason: '' };
  if (META_OOC_RE.test(s)) {
    return { isMetaOoc: true, reason: 'meta_ooc_framing' };
  }
  return { isMetaOoc: false, reason: '' };
}

/**
 * 3. M35：记忆提及后的下一轮用户反应 0ms 轻量分类
 * 返回 { reaction, action: 'reinforce' | 'downgrade_avoid' | 'none' }
 */
const REACTION_DENIED_RE = /(?:你记错了|我没说过|才不是|胡说|记混了吧|哪有这回事|搞错了吧|不是我说的|别瞎记)/;
const REACTION_AWKWARD_RE = /(?:别提了|别再提|尴尬死|不想提|求别说|忘了吧|快忘掉|黑历史|别翻旧账)/;
const REACTION_TOUCHED_RE = /(?:你还记得|居然还记得|亏你记得|好暖|感动|真细心|谢谢你记得|记性真好|爱死你)/;

export function classifyMemoryReaction(userText = '') {
  const s = String(userText || '').trim();
  if (!s || s.length > 140) return { reaction: 'none', action: 'none' };
  if (REACTION_DENIED_RE.test(s)) return { reaction: 'denied', action: 'downgrade_avoid' };
  if (REACTION_AWKWARD_RE.test(s)) return { reaction: 'awkward', action: 'downgrade_avoid' };
  if (REACTION_TOUCHED_RE.test(s)) return { reaction: 'touched', action: 'reinforce' };
  return { reaction: 'none', action: 'none' };
}

/**
 * 4. M47：两步自然语言模糊纠错 + 级联失效刷新
 * - preview：定位受影响记忆/断言，判定 supersede_value / rectify_error / retract_forget，签发 10 分钟一次性作用域绑定 planToken
 * - apply：核验 token 后原子执行并把旧摘要归档防幽灵复读
 */
const RETRACT_RE = /(?:忘掉|忘了|删掉|删除|别记|清除|抹掉)/;
const RECTIFY_RE = /(?:记错了|写错了|搞错了|不是那样|其实是|弄混了)/;

export function createCorrectionCascade({ store, now = () => Date.now(), ttlMs = 10 * 60000 } = {}) {
  const plans = new Map(); // token -> { personaId, sessionId, userId, items, newFact, mode, expiresAt }

  function pruneExpired(t) {
    for (const [tok, p] of plans.entries()) {
      if (t > p.expiresAt) plans.delete(tok);
    }
  }

  return {
    preview({ personaId = 'default', sessionId = '', userId = null, targetQuery = '', newFact = '', instruction = '' } = {}) {
      const t = now();
      pruneExpired(t);
      const queryText = String(targetQuery || instruction || '').trim();
      if (!queryText) return { ok: false, error: '缺少需要纠错或遗忘的关键词' };

      const allActive = [];
      for (let offset = 0; offset < 2000; offset += 500) {
        const page = store.listMemories({ personaId, status: 'active', limit: 500, offset });
        if (!page.items?.length) break;
        allActive.push(...page.items);
        if (allActive.length >= page.total || page.items.length < 500) break;
      }
      const candidates = allActive.filter((m) => {
        if (m.layer === 'pinned') return false;
        if (sessionId && m.sessionId !== sessionId && m.sessionId !== 'global') return false;
        if (userId && m.userId && m.userId !== userId && m.userId !== String(userId).replace(/^[^:]+:/, '')) return false;
        return true;
      });

      const scored = candidates
        .map((m) => {
          const directHit = m.content.includes(queryText) ? 0.95 : 0;
          const sim = Math.max(directHit, contentDiceSimilarity(queryText, m.content));
          return { memory: m, sim };
        })
        .filter((x) => x.sim >= 0.22)
        .sort((a, b) => b.sim - a.sim)
        .slice(0, 6);

      if (!scored.length) {
        return { ok: true, matched: 0, planToken: '', confirmSummary: '没找到和这件事相关的旧记录呢。', items: [] };
      }

      const fullInst = `${instruction} ${newFact}`.trim();
      const actionType = RETRACT_RE.test(fullInst) && !newFact
        ? 'retract_forget'
        : RECTIFY_RE.test(fullInst)
          ? 'rectify_error'
          : newFact
            ? 'supersede_value'
            : 'retract_forget';

      const items = scored.map((x) => ({
        id: x.memory.id,
        layer: x.memory.layer,
        content: x.memory.content,
        action: actionType,
        similarity: Number(x.sim.toFixed(3)),
      }));

      const planToken = `corr_${randomBytes(8).toString('hex')}`;
      plans.set(planToken, {
        personaId,
        sessionId,
        userId,
        targetQuery: queryText,
        items,
        newFact: redactSensitiveText(String(newFact || '').trim()).slice(0, 160),
        actionType,
        expiresAt: t + ttlMs,
      });

      const verb = actionType === 'retract_forget' ? '忘掉' : actionType === 'rectify_error' ? '更正' : '更新';
      const firstPreview = items[0].content.slice(0, 26);
      const confirmSummary = `找到 ${items.length} 条相关记忆（如「${firstPreview}…」），确认要帮你${verb}吗？`.slice(0, 80);

      return { ok: true, matched: items.length, planToken, actionType, confirmSummary, items };
    },

    apply({ planToken, personaId = 'default', sessionId = '' } = {}) {
      const t = now();
      pruneExpired(t);
      const plan = plans.get(String(planToken || ''));
      if (!plan) return { ok: false, error: '纠错确认已过期或无效，请重新预览' };
      plans.delete(String(planToken));

      if (plan.personaId !== personaId || (plan.sessionId && sessionId && plan.sessionId !== sessionId)) {
        return { ok: false, error: '作用域不匹配，已拒绝跨会话修改' };
      }

      const affectedIds = plan.items.map((x) => x.id);
      let beforeRows = [];
      if (affectedIds.length && store?.db) {
        try {
          const ph = affectedIds.map(() => '?').join(',');
          beforeRows = store.db.prepare(`SELECT * FROM mem_items WHERE id IN (${ph})`).all(...affectedIds);
        } catch {}
      }
      // 级联软归档旧记录与旧摘要残影（用户显式二次确认可更正 dynamic 记忆，仍严格保护 pinned 核心记忆）
      const archived = store.archiveMemoriesByIds(affectedIds, t, { includeLockedDynamic: true });
      // 同步封口与旧事实相关的活跃断言（valid_to = t），限定同一 user_id 防止跨人误封口
      if (store?.db && (plan.items.length || plan.targetQuery)) {
        try {
          const clauses = ['persona_id = ?', 'valid_to IS NULL'];
          const scopeParams = [plan.personaId];
          if (plan.sessionId) {
            clauses.push('(session_id = ? OR session_id = ?)');
            scopeParams.push(plan.sessionId, 'global');
          }
          if (plan.userId) {
            const rawU = String(plan.userId);
            const bareU = rawU.replace(/^[^:]+:/, '');
            clauses.push('(user_id = ? OR user_id = ?)');
            scopeParams.push(rawU, bareU);
          }
          const activeRows = store.db
            .prepare(
              `SELECT id, dimension, qualifier, value, source_quote FROM mem_assertions
               WHERE ${clauses.join(' AND ')}`
            )
            .all(...scopeParams);
          const itemTexts = plan.items.map((x) => String(x.content || '').trim()).filter(Boolean);
          const queryClean = String(plan.targetQuery || '').trim();
          const sealIds = [];
          for (const row of activeRows) {
            const val = String(row.value || '').trim();
            const qual = String(row.qualifier || '').trim();
            const quote = String(row.source_quote || '').trim();
            const hay = `${qual} ${val} ${quote}`.trim();
            if (!hay) continue;
            const queryHit =
              queryClean.length >= 2 &&
              (hay.includes(queryClean) || (val.length >= 2 && queryClean.includes(val)));
            const itemHit = itemTexts.some(
              (ct) =>
                (val.length >= 2 && ct.includes(val)) ||
                (ct.length >= 2 && hay.includes(ct)) ||
                contentDiceSimilarity(ct, hay) >= 0.45
            );
            if (queryHit || itemHit) sealIds.push(row.id);
          }
          if (sealIds.length) {
            const sealStmt = store.db.prepare('UPDATE mem_assertions SET valid_to = ? WHERE id = ?');
            for (const sid of sealIds) sealStmt.run(t, sid);
          }
        } catch {}
      }
      let created = null;
      if (plan.newFact && (plan.actionType === 'supersede_value' || plan.actionType === 'rectify_error')) {
        created = store.upsertMemory({
          layer: 'dynamic',
          memoryType: 'fact',
          personaId: plan.personaId,
          channel: 'qq',
          sessionId: plan.sessionId || 'global',
          userId: plan.userId,
          content: plan.newFact,
          importance: 0.85,
          strength: 1.0,
        });
      }

      return {
        ok: true,
        actionType: plan.actionType,
        archivedCount: archived,
        beforeRows,
        createdMemoryId: created?.id || null,
        createdContent: created?.content || '',
      };
    },
  };
}
