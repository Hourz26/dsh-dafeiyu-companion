/**
 * Tier 2B 群聊认知滑窗、主题分段、表达轮换与省费套件（纯 Node.js、零 LLM、零人格稀释）
 * ============================================================================
 *   - M5  buildTopicSegmentationHint：0ms 相邻轮语义低谷 + 时间谷值分段提示，单次总结拆多条纯粹话题记忆
 *   - M3  createGroupEngagedWindow：群聊静默纯 RAM 环缓冲（8条/5m），唤醒倒灌前文 + 后 3m/6条尾窗采集
 *   - M46 createGroupRegularsCache：按自然日冻结 <group_regulars>（<=12人/480字），不破 KV-Cache、零私聊泄密
 *   - P62 StyleRotationTracker：表达用后降权至 0.45x，按 45 分钟平滑复原至 1.0x，根治复读旧梗
 *   - P86 foldLongToolOutput：超长工具结果无损头尾保留折叠（存句柄可随时回读）
 *   - P15 createNightBurstRunner：夜间共享热前缀任务 60s 窗口内串行合并连跑
 */

import { tokenizeCjk, jaccardSet } from './shared/vector-text.mjs'

function toBigrams(text) {
  return tokenizeCjk(text)
}

function jaccard(a, b) {
  return jaccardSet(a, b)
}

/**
 * 1. M5：0ms 本地主题分段检测
 * 仅在确实检测到 >=2 个独立话题段时输出极简 <topic_segmentation_hint> 供 summarizer 顺带拆条。
 */
export function buildTopicSegmentationHint(turns = [], { gapMs = 25 * 60000 } = {}) {
  const userTurns = (turns || []).filter((t) => t && t.role === 'user' && String(t.content || '').trim().length >= 4);
  if (userTurns.length < 4) return '';

  const segments = [[userTurns[0]]];
  for (let i = 1; i < userTurns.length; i++) {
    const prev = userTurns[i - 1];
    const cur = userTurns[i];
    const dt = Number(cur.created_at || 0) - Number(prev.created_at || 0);
    const sim = jaccard(toBigrams(prev.content), toBigrams(cur.content));
    const isTimeBreak = dt >= gapMs;
    const isSemanticValley = sim < 0.05 && dt >= 4 * 60000 && segments[segments.length - 1].length >= 2;
    if (isTimeBreak || isSemanticValley) {
      segments.push([cur]);
    } else {
      segments[segments.length - 1].push(cur);
    }
  }

  if (segments.length < 2) return '';
  const brief = segments
    .slice(0, 4)
    .map((seg, idx) => `话题${idx + 1}(${seg.length}句)：${String(seg[0].content || '').replace(/\s+/g, ' ').slice(0, 22)}`)
    .join('；');
  return `\n<topic_segmentation_hint>检测到本批对话包含约 ${segments.length} 个独立话题（${brief}），请尽量按话题分别提炼独立的 memories 条目，不要揉成一条杂烩。</topic_segmentation_hint>`;
}

/**
 * 2. M3：群聊互动前后滑窗采集器（静默纯 RAM 零写盘，唤醒倒灌前文并延后采集尾窗）
 */
export function createGroupEngagedWindow({
  preMaxItems = 8,
  preTtlMs = 5 * 60000,
  tailMaxItems = 6,
  tailTtlMs = 3 * 60000,
  maxGroups = 128,
  now = () => Date.now(),
} = {}) {
  const rings = new Map(); // gid -> [{ msgId, userId, nickname, text, at }]
  const tails = new Map(); // gid -> { until, remaining }

  function pruneRing(gid, t) {
    const arr = rings.get(gid) || [];
    const kept = arr.filter((x) => (t - x.at) <= preTtlMs).slice(-preMaxItems);
    rings.set(gid, kept);
    return kept;
  }

  return {
    pushSilent(groupId, entry = {}) {
      const gid = String(groupId || '');
      if (!gid || !entry.text) return { tailActive: false };
      const t = Number(entry.at || now());
      const ring = pruneRing(gid, t);
      ring.push({
        msgId: String(entry.msgId || ''),
        userId: String(entry.userId || ''),
        nickname: String(entry.nickname || entry.userId || ''),
        text: String(entry.text || '').slice(0, 200),
        at: t,
      });
      while (ring.length > preMaxItems) ring.shift();
      rings.set(gid, ring);
      if (rings.size > maxGroups) rings.delete(rings.keys().next().value);

      const tail = tails.get(gid);
      if (tail && t <= tail.until && tail.remaining > 0) {
        tail.remaining -= 1;
        if (tail.remaining <= 0) tails.delete(gid);
        return { tailActive: true };
      }
      if (tail && t > tail.until) tails.delete(gid);
      return { tailActive: false };
    },

    discardMessage(groupId, msgId) {
      const gid = String(groupId || '');
      const mid = String(msgId || '');
      if (!gid || !mid) return false;
      const ring = rings.get(gid);
      if (!ring) return false;
      const before = ring.length;
      rings.set(gid, ring.filter((x) => x.msgId !== mid));
      return rings.get(gid).length < before;
    },

    /** 群聊唤醒时：取出前 5 分钟铺垫铺底上下文，同时开启后 3 分钟最多 6 条尾窗 */
    engage(groupId, at = now()) {
      const gid = String(groupId || '');
      if (!gid) return [];
      const pre = pruneRing(gid, at).slice();
      tails.set(gid, { until: at + tailTtlMs, remaining: tailMaxItems });
      return pre;
    },

    isTailActive(groupId, at = now()) {
      const tail = tails.get(String(groupId || ''));
      return Boolean(tail && at <= tail.until && tail.remaining > 0);
    },
  };
}

/**
 * 3. M46：群聊熟人按自然日冻结锚点（<group_regulars>，<=12 人 / 480 字，绝不破 KV-Cache）
 */
export function createGroupRegularsCache({ maxRegulars = 12, maxChars = 480, now = () => Date.now() } = {}) {
  const activity = new Map(); // gid -> Map<uid, { name, count, lastAt }>
  const dailyFrozen = new Map(); // `${gid}::${YYYY-MM-DD}` -> string

  function dateKeyOf(t) {
    const d = new Date(t + 8 * 3600000);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  }

  return {
    observe(groupId, userId, nickname = '', at = now()) {
      const gid = String(groupId || '');
      const uid = String(userId || '');
      if (!gid || !uid) return;
      let m = activity.get(gid);
      if (!m) {
        m = new Map();
        activity.set(gid, m);
        if (activity.size > 128) activity.delete(activity.keys().next().value);
      }
      const prev = m.get(uid) || { name: '', count: 0, lastAt: 0 };
      prev.name = String(nickname || prev.name || uid).replace(/[<>]/g, '').slice(0, 20);
      prev.count += 1;
      prev.lastAt = at;
      m.set(uid, prev);
      if (m.size > 200) {
        // 清理最老的非常驻成员
        const oldest = Array.from(m.entries()).sort((a, b) => a[1].lastAt - b[1].lastAt)[0];
        if (oldest) m.delete(oldest[0]);
      }
    },

    getDailyBlock(groupId, at = now()) {
      const gid = String(groupId || '');
      if (!gid) return '';
      const dk = `${gid}::${dateKeyOf(at)}`;
      if (dailyFrozen.has(dk)) return dailyFrozen.get(dk);

      const m = activity.get(gid);
      if (!m || m.size < 2) return '';
      const cutoff = at - 30 * 86400000;
      const top = Array.from(m.entries())
        .filter(([, v]) => v.lastAt >= cutoff && v.count >= 2 && v.name)
        .sort((a, b) => b[1].count - a[1].count)
        .slice(0, maxRegulars);
      if (!top.length) return '';

      const names = top.map(([, v]) => v.name);
      let body = `本群常冒泡熟人：${names.join('、')}`;
      if (body.length > maxChars - 36) body = `${body.slice(0, maxChars - 37)}…`;
      const block = `<group_regulars>\n${body}\n</group_regulars>`;
      dailyFrozen.set(dk, block);
      if (dailyFrozen.size > 64) dailyFrozen.delete(dailyFrozen.keys().next().value);
      return block;
    },
  };
}

/**
 * 4. P62：表达学习权重复原轮换（刚用过降权至 0.45x，按 45 分钟平滑复原至 1.0x）
 */
export function createStyleRotation({ recoveryMs = 45 * 60000, floorFactor = 0.45, now = () => Date.now() } = {}) {
  const usedAt = new Map(); // styleId -> timestamp

  return {
    markUsed(ids = [], at = now()) {
      for (const id of ids || []) {
        if (id) usedAt.set(String(id), at);
      }
      if (usedAt.size > 300) {
        const entries = Array.from(usedAt.entries()).sort((a, b) => a[1] - b[1]);
        for (let i = 0; i < 60; i++) usedAt.delete(entries[i][0]);
      }
    },

    factor(id, at = now()) {
      const ts = usedAt.get(String(id || ''));
      if (!ts) return 1.0;
      const elapsed = Math.max(0, at - ts);
      if (elapsed >= recoveryMs) return 1.0;
      const progress = elapsed / recoveryMs;
      return Number((floorFactor + (1 - floorFactor) * progress).toFixed(4));
    },
  };
}

/**
 * 5. P86：超长工具结果无损头尾折叠（保留句柄可随时回读，省大量上下文 Token）
 */
export function createToolOutputFolder({ maxChars = 2400, headChars = 600, tailChars = 350, maxHandles = 24 } = {}) {
  const store = new Map();
  let seq = 0;

  return {
    fold(rawText) {
      const text = String(rawText ?? '');
      if (text.length <= maxChars) return { folded: false, text, handleId: '' };
      seq += 1;
      const handleId = `tr_${seq}`;
      store.set(handleId, text);
      if (store.size > maxHandles) store.delete(store.keys().next().value);
      const safeHead = Math.min(headChars, Math.floor(maxChars * 0.6))
      const safeTail = Math.min(tailChars, Math.max(0, maxChars - safeHead))
      const omitted = Math.max(0, text.length - safeHead - safeTail)
      const summary = `${text.slice(0, safeHead)}\n\n…[中段省略 ${omitted} 字，完整输出句柄 ${handleId}]…\n\n${safeTail > 0 ? text.slice(-safeTail) : ''}`;
      return { folded: true, text: summary, handleId, omitted };
    },

    read(handleId) {
      return store.get(String(handleId || '')) || null;
    },
  };
}

/**
 * 6. P15：NightBurst 夜间热前缀合并器（串行顺序执行多个共享系统前缀的夜间维护任务）
 */
export async function runNightBurst(tasks = [], { taskTimeoutMs = 90000 } = {}) {
  const results = [];
  for (const task of tasks || []) {
    if (!task || typeof task.run !== 'function') continue;
    const t0 = Date.now();
    let timer = null;
    try {
      const value = await Promise.race([
        Promise.resolve().then(() => task.run()),
        new Promise((_, rej) => {
          timer = setTimeout(() => rej(new Error(`夜间任务超时 (${taskTimeoutMs}ms)`)), taskTimeoutMs);
          timer.unref?.();
        }),
      ]);
      results.push({ name: task.name || 'task', ok: true, elapsedMs: Date.now() - t0, value });
    } catch (err) {
      results.push({ name: task.name || 'task', ok: false, elapsedMs: Date.now() - t0, error: String(err?.message || err) });
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  return results;
}
