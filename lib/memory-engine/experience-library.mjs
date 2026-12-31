/**
 * 自我进化经验与技能库（借鉴 Hermes Self-Evolution + Voyager Skill Library）
 * ============================================================================
 * 专门沉淀大肥鱼在真实交互/工具调用/手机操作/群聊读空气中验证过的“可复用经验教训”：
 *   1. 写入前强制过 antiBrainwashGate 反洗脑闸门（拦截指令注入、OOC、临时工具报错）；
 *   2. 同域高相似经验自动合流，累计 success_count / fail_count；
 *   3. 失败率超阈值（fail_count >= 3 且 fail_count > success_count）自动降级退休（retired），实现可验证不退化的自演化；
 *   4. 零外部依赖，纯 Node.js + node:sqlite。
 */

import crypto from 'node:crypto';
import { contentDiceSimilarity } from './retrieval-math.mjs';
import { antiBrainwashGate } from './dreaming.mjs';
import { escapePromptInjectionDelimiters, redactSensitiveText } from '../chat-polish.mjs';

export const EXPERIENCE_DOMAINS = Object.freeze([
  'chat',
  'group',
  'phone',
  'tool',
  'tieba',
  'bilibili',
  'general',
]);

const EXP_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS mem_experiences (
  id TEXT PRIMARY KEY,
  persona_id TEXT NOT NULL DEFAULT 'default',
  domain TEXT NOT NULL DEFAULT 'general',
  trigger_cue TEXT NOT NULL DEFAULT '',
  lesson TEXT NOT NULL,
  success_count INTEGER NOT NULL DEFAULT 1,
  fail_count INTEGER NOT NULL DEFAULT 0,
  confidence REAL NOT NULL DEFAULT 0.65,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'retired')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mem_exp_lookup
  ON mem_experiences (persona_id, domain, status, confidence DESC);
`;

function rowToExperience(r) {
  if (!r) return null;
  return {
    id: r.id,
    personaId: r.persona_id,
    domain: r.domain,
    triggerCue: r.trigger_cue,
    lesson: r.lesson,
    successCount: Number(r.success_count || 0),
    failCount: Number(r.fail_count || 0),
    confidence: Number(r.confidence || 0),
    status: r.status,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function createExperienceLibrary({ store, now = () => Date.now() } = {}) {
  let tableReady = false;
  function ensureTable() {
    store.ensureOpen();
    if (tableReady) return;
    store.db.exec(EXP_SCHEMA_SQL);
    tableReady = true;
  }

  function recordExperience({
    personaId = 'default',
    domain = 'general',
    triggerCue = '',
    lesson = '',
    at = now(),
  } = {}) {
    ensureTable();
    const cleanLesson = escapePromptInjectionDelimiters(redactSensitiveText(String(lesson || '').trim())).slice(0, 180);
    const cleanCue = escapePromptInjectionDelimiters(redactSensitiveText(String(triggerCue || '').trim())).slice(0, 80);
    const gate = antiBrainwashGate(cleanLesson);
    if (!gate.pass) {
      return { ok: false, blocked: true, reason: gate.reason };
    }
    if (cleanCue) {
      const cueGate = antiBrainwashGate(cleanCue, { minLen: 1 });
      if (!cueGate.pass && cueGate.reason !== 'too_short') {
        return { ok: false, blocked: true, reason: `cue:${cueGate.reason}` };
      }
    }
    const dom = EXPERIENCE_DOMAINS.includes(domain) ? domain : 'general';

    const existingRows = store.db
      .prepare("SELECT * FROM mem_experiences WHERE persona_id = ? AND domain = ? AND status = 'active'")
      .all(personaId, dom);
    const dup = existingRows.find(
      (r) => r.lesson === cleanLesson || contentDiceSimilarity(r.lesson, cleanLesson) >= 0.65
    );
    if (dup) {
      const nextSucc = Number(dup.success_count || 1) + 1;
      const nextConf = Math.min(0.98, Number((Number(dup.confidence || 0.65) + 0.08).toFixed(3)));
      store.db
        .prepare('UPDATE mem_experiences SET success_count = ?, confidence = ?, updated_at = ? WHERE id = ?')
        .run(nextSucc, nextConf, at, dup.id);
      return {
        ok: true,
        merged: true,
        experience: rowToExperience(store.db.prepare('SELECT * FROM mem_experiences WHERE id = ?').get(dup.id)),
      };
    }

    const id = `exp_${crypto.randomBytes(6).toString('hex')}`;
    store.db
      .prepare(
        `INSERT INTO mem_experiences
         (id, persona_id, domain, trigger_cue, lesson, success_count, fail_count, confidence, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 1, 0, 0.65, 'active', ?, ?)`
      )
      .run(id, personaId, dom, cleanCue, cleanLesson, at, at);
    return {
      ok: true,
      merged: false,
      experience: rowToExperience(store.db.prepare('SELECT * FROM mem_experiences WHERE id = ?').get(id)),
    };
  }

  function recordOutcome(id, { success = true, at = now() } = {}) {
    ensureTable();
    const row = store.db.prepare('SELECT * FROM mem_experiences WHERE id = ?').get(String(id || ''));
    if (!row) return { ok: false, error: '未找到该经验记录' };
    const succ = Number(row.success_count || 0) + (success ? 1 : 0);
    const fail = Number(row.fail_count || 0) + (success ? 0 : 1);
    const ratio = succ / Math.max(1, succ + fail);
    const conf = Number(Math.max(0.1, Math.min(0.98, 0.25 + 0.7 * ratio)).toFixed(3));
    const status = (fail >= 3 && fail > succ) ? 'retired' : 'active';
    store.db
      .prepare('UPDATE mem_experiences SET success_count = ?, fail_count = ?, confidence = ?, status = ?, updated_at = ? WHERE id = ?')
      .run(succ, fail, conf, status, at, row.id);
    return {
      ok: true,
      experience: rowToExperience(store.db.prepare('SELECT * FROM mem_experiences WHERE id = ?').get(row.id)),
    };
  }

  function recallExperiences({ personaId = 'default', domain = '', query = '', limit = 3 } = {}) {
    ensureTable();
    const clauses = ['persona_id = ?', "status = 'active'"];
    const params = [personaId];
    if (domain && EXPERIENCE_DOMAINS.includes(domain)) {
      clauses.push('(domain = ? OR domain = ?)');
      params.push(domain, 'general');
    }
    const rows = store.db
      .prepare(`SELECT * FROM mem_experiences WHERE ${clauses.join(' AND ')} ORDER BY confidence DESC, updated_at DESC LIMIT 60`)
      .all(...params)
      .map(rowToExperience);

    const q = String(query || '').trim();
    const cap = Math.max(1, Math.min(10, Number(limit) || 3));
    if (!q) return rows.slice(0, cap);

    const scored = rows
      .map((exp) => {
        const hay = `${exp.triggerCue} ${exp.lesson}`;
        const sim = contentDiceSimilarity(q, hay);
        const directHit = exp.triggerCue && q.toLowerCase().includes(exp.triggerCue.toLowerCase()) ? 0.35 : 0;
        const score = Number(((sim + directHit) * exp.confidence).toFixed(4));
        return { ...exp, relevanceScore: score };
      })
      .filter((x) => x.relevanceScore >= 0.12)
      .sort((a, b) => b.relevanceScore - a.relevanceScore);

    return scored.slice(0, cap);
  }

  function listExperiences({ personaId = 'default', domain = '', includeRetired = false, limit = 30 } = {}) {
    ensureTable();
    const clauses = ['persona_id = ?'];
    const params = [personaId];
    if (domain && EXPERIENCE_DOMAINS.includes(domain)) {
      clauses.push('domain = ?');
      params.push(domain);
    }
    if (!includeRetired) clauses.push("status = 'active'");
    params.push(Math.max(1, Math.min(100, Number(limit) || 30)));
    return store.db
      .prepare(`SELECT * FROM mem_experiences WHERE ${clauses.join(' AND ')} ORDER BY confidence DESC, updated_at DESC LIMIT ?`)
      .all(...params)
      .map(rowToExperience);
  }

  return {
    ensureTable,
    recordExperience,
    recordOutcome,
    recallExperiences,
    listExperiences,
  };
}
