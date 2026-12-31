import { calcAffectionLevel } from './store.mjs';

const POSITIVE_PATTERNS = [
  /谢谢|感谢|多谢|辛苦啦|辛苦了|爱死|(?<![不别没])爱你|(?<![不别没])喜欢你|(?<![不别没])抱抱|(?<![不别没])贴贴|(?<![不别没])亲亲|夸夸|真棒|厉害|太好了|好开心|哈哈哈|笑死|晚安|早安|想你|陪我|有你在|乖|(?<![不别没])可爱/i,
];
const NEGATIVE_PATTERNS = [
  /(?:^|[^\u4e00-\u9fff])滚(?:蛋|开|粗|啊|吧|走|！|!|\s|$)|闭嘴|烦死|好烦|讨厌|别吵|傻逼|智障|有病|滚蛋|少废话|别烦我|真蠢|无语死了|拉黑/i,
];
const SAD_OR_STRESSED_PATTERNS = [
  /难过|委屈|好累|崩溃|焦虑|压力好大|睡不着|失眠|哭了|心情不好|emo|烦躁|郁闷/i,
];

/**
 * 轻量实时好感度与情绪分析（零 LLM 延迟、带限流防刷屏）
 */
export class AffectionTracker {
  constructor(store, { cooldownMs = 20000 } = {}) {
    this.store = store;
    this.cooldownMs = cooldownMs;
    this._lastScoredAt = new Map(); // `${scopeId}:${userId}` -> ts
  }

  evaluateMessage({ scopeId = 'global', userId, userName = '', text = '' }) {
    const uid = String(userId || '').trim();
    const content = String(text || '').trim();
    if (!uid || !content) return null;

    const key = `${scopeId}:${uid}`;
    const now = Date.now();
    const lastTs = this._lastScoredAt.get(key) || 0;
    const withinCooldown = (now - lastTs) < this.cooldownMs;

    let delta = 0.25; // 正常互动小幅升温
    let isPositive = false;
    let isNegative = false;
    let moodTag = '平和';

    if (NEGATIVE_PATTERNS.some(re => re.test(content))) {
      delta = -2.2;
      isNegative = true;
      moodTag = '有点闹别扭';
    } else if (SAD_OR_STRESSED_PATTERNS.some(re => re.test(content))) {
      delta = 0.6;
      isPositive = true;
      moodTag = '需要安抚';
    } else if (POSITIVE_PATTERNS.some(re => re.test(content))) {
      delta = 1.15;
      isPositive = true;
      moodTag = '开心亲近';
    } else if (content.length >= 25) {
      delta = 0.45;
      moodTag = '聊得来';
    }

    if (withinCooldown && delta > 0) {
      delta = 0.05; // 刷屏时微弱计数，防暴涨
    } else {
      this._lastScoredAt.delete(key);
      this._lastScoredAt.set(key, now);
      if (this._lastScoredAt.size > 1000) {
        const oldest = this._lastScoredAt.keys().next().value;
        if (oldest !== undefined) this._lastScoredAt.delete(oldest);
      }
    }

    return this.store.upsertAffection({
      scopeId,
      userId: uid,
      userName,
      scoreDelta: delta,
      moodTag,
      isPositive,
      isNegative,
    });
  }

  getUserAffection(scopeId, userId) {
    return this.store.getAffection(scopeId, String(userId || ''));
  }

  buildSocialContext(scopeId, userId) {
    const rec = this.getUserAffection(scopeId, userId);
    if (!rec) return '';
    const lvl = rec.level || calcAffectionLevel(rec.score);
    const moodNote = rec.mood_tag && rec.mood_tag !== '平和' ? `，最近偏「${rec.mood_tag}」` : '';
    const imp = rec.impression ? `｜印象：${rec.impression}` : '';
    return `${rec.user_name || rec.user_id}（${lvl}${moodNote}）${imp}`;
  }

  formatChatStatus(scopeId, userId, fallbackName = '') {
    const rec = this.getUserAffection(scopeId, userId);
    if (!rec) {
      return `我和${fallbackName || '你'}刚认识不久呢～ 当前好感度 50.0/100（初识），多聊聊天就会越来越熟啦。`;
    }
    const name = rec.user_name || fallbackName || rec.user_id;
    const barFilled = Math.round(Math.max(0, Math.min(100, Number(rec.score))) / 10);
    const bar = '♥'.repeat(barFilled) + '♡'.repeat(10 - barFilled);
    return [
      `【大肥鱼好感度档案】`,
      `对象：${name}`,
      `等级：${rec.level}（${Number(rec.score).toFixed(1)} / 100） ${bar}`,
      `累计互动：${rec.interaction_count} 次（暖心 ${rec.positive_count} / 别扭 ${rec.negative_count}）`,
      `当前氛围：${rec.mood_tag || '平和'}`,
      rec.impression ? `印象标签：${rec.impression}` : '',
    ].filter(Boolean).join('\n');
  }
}
