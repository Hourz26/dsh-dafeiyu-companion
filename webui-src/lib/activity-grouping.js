// Groups fragmented idle_activities + proactive logs into clean per-episode cards
// and extracts safe one-click jump links for Tieba & Bilibili items.

export const ACTIVITY_KIND_META = {
  unified_heartbeat: { label: '单轨唤醒', tone: 'primary', group: 'heartbeat' },
  tieba_browse: { label: '贴吧逛吧', tone: 'teal', group: 'tieba' },
  tieba_interact: { label: '贴吧互动', tone: 'teal', group: 'tieba' },
  tieba_inbox_reply: { label: '贴吧回通知', tone: 'teal', group: 'tieba' },
  tieba_post: { label: '贴吧发帖', tone: 'teal', group: 'tieba' },
  tieba_sign: { label: '贴吧签到', tone: 'success', group: 'tieba' },
  bilibili_scroll: { label: 'B站刷站', tone: 'primary', group: 'bilibili' },
  memory_summary: { label: '记忆总结', tone: 'default', group: 'memory' },
  exploration: { label: '自主探索', tone: 'warning', group: 'life' },
  bookshelf_read: { label: '书架阅读', tone: 'warning', group: 'life' },
  qq_private: { label: 'QQ 主动私聊', tone: 'primary', group: 'heartbeat' },
  qq_group: { label: 'QQ 主动群聊', tone: 'primary', group: 'heartbeat' },
}

const ACTION_NAME_MAP = {
  tieba_browse: '贴吧逛吧',
  tieba_interact: '贴吧回帖',
  tieba_post: '贴吧发帖',
  bilibili_scroll: 'B站刷站',
  qq_private: 'QQ私聊',
  qq_group: 'QQ群聊',
  rest: '摸鱼休息',
  exploration: '自主探索',
  bookshelf_read: '书架阅读',
}

export function safeParseDetail(detailJson) {
  if (!detailJson) return {}
  if (typeof detailJson === 'object') return detailJson
  try {
    const parsed = JSON.parse(detailJson)
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function safeHttpsUrl(raw) {
  const s = String(raw || '').trim()
  if (/^https:\/\/(?:www\.bilibili\.com|space\.bilibili\.com|tieba\.baidu\.com)\//i.test(s)) {
    return s
  }
  return ''
}

/**
 * Extract safe one-click jump links for Tieba / Bilibili records.
 * Returns Array<{ label: string, href: string, platform: 'tieba'|'bilibili' }>
 */
export function extractActivityLinks(item = {}, detailOverride = null) {
  const detail = detailOverride || safeParseDetail(item.detail_json)
  const receipt = safeParseDetail(item.receipt_json)
  const links = []
  const seen = new Set()
  const push = (label, href, platform) => {
    if (!href || seen.has(href)) return
    seen.add(href)
    links.push({ label, href, platform })
  }

  // 1. Tieba links (cover idle_activities detail_json, reply_receipt, AND tieba_outbox receipt_json)
  const threadId = String(
    detail.thread_id ||
    detail.receipt?.thread_id ||
    detail.reply_receipt?.thread_id ||
    receipt.thread_id ||
    item.thread_id ||
    ''
  ).trim()
  const postId = String(
    detail.post_id ||
    detail.receipt?.post_id ||
    detail.reply_receipt?.post_id ||
    receipt.post_id ||
    item.post_id ||
    ''
  ).trim()
  const bar = String(detail.bar || receipt.bar || item.bar || '').trim().replace(/吧$/, '')

  if (threadId && /^\d+$/.test(threadId)) {
    if (postId && /^\d+$/.test(postId)) {
      push(
        '直达原楼',
        `https://tieba.baidu.com/p/${encodeURIComponent(threadId)}?pid=${encodeURIComponent(postId)}#${encodeURIComponent(postId)}`,
        'tieba',
      )
    } else {
      push('直达原帖', `https://tieba.baidu.com/p/${encodeURIComponent(threadId)}`, 'tieba')
    }
  } else if (bar) {
    push(`去${bar}吧`, `https://tieba.baidu.com/f?kw=${encodeURIComponent(bar)}`, 'tieba')
  }

  // 2. Bilibili links
  let bvid = String(detail.bvid || item.bvid || '').trim()
  if (!bvid) {
    const bodyHay = `${item.body || ''} ${item.summary || ''} ${detail.url || ''}`
    const bvMatch = bodyHay.match(/\b(BV[0-9A-Za-z]{8,16})\b/)
    if (bvMatch) bvid = bvMatch[1]
  }
  if (bvid) {
    push('直达视频', `https://www.bilibili.com/video/${encodeURIComponent(bvid)}`, 'bilibili')
  } else if (detail.url) {
    const safeUrl = safeHttpsUrl(detail.url)
    if (safeUrl) push('直达链接', safeUrl, safeUrl.includes('tieba') ? 'tieba' : 'bilibili')
  }

  const uid = String(detail.author_uid || item.author_uid || (item.kind === 'dm' ? item.oid : '') || '').trim()
  if (uid && /^\d+$/.test(uid) && !bvid) {
    push('B站主页', `https://space.bilibili.com/${encodeURIComponent(uid)}`, 'bilibili')
  }

  return links
}

/**
 * Group idle_activities + proactive logs into unified single-activity episode cards.
 * Backend writes individual action rows first, then writes `unified_heartbeat` at the end
 * of the same tick (typically 0~120s later). We fold matching child actions into their parent heartbeat.
 */
export function groupActivityEpisodes(idleActivities = [], proactiveLogs = []) {
  const rows = (Array.isArray(idleActivities) ? idleActivities : [])
    .map(r => {
      const detail = safeParseDetail(r.detail_json)
      return {
        ...r,
        detail,
        links: extractActivityLinks(r, detail),
        ts: Number(r.created_at || 0),
      }
    })
    .sort((a, b) => b.ts - a.ts)

  const usedIds = new Set()
  const usedProactiveIds = new Set()
  const episodes = []

  const pLogs = (Array.isArray(proactiveLogs) ? proactiveLogs : [])
    .map(p => ({ ...p, ts: Number(p.created_at || 0) }))

  // Pass 1: Build episodes anchored by unified_heartbeat
  const heartbeats = rows.filter(r => r.kind === 'unified_heartbeat')
  for (const hb of heartbeats) {
    usedIds.add(hb.id)
    const actions = Array.isArray(hb.detail?.actions)
      ? hb.detail.actions
      : (hb.detail?.action ? [hb.detail.action] : [])
    const actionSet = new Set(actions)
    const children = []

    // Attach child idle_activities that occurred right before this heartbeat summary (within 4 min)
    for (const r of rows) {
      if (usedIds.has(r.id) || r.kind === 'unified_heartbeat') continue
      const dt = hb.ts - r.ts
      if (dt < -15000 || dt > 4 * 60 * 1000) continue
      const matchesAction = actionSet.has(r.kind) ||
        (r.kind.startsWith('tieba_') && (actionSet.has('tieba_browse') || actionSet.has('tieba_interact') || actionSet.has('tieba_post'))) ||
        (r.kind === 'bilibili_scroll' && actionSet.has('bilibili_scroll'))
      if (matchesAction) {
        usedIds.add(r.id)
        children.push(r)
      }
    }

    // Attach matching QQ proactive message if heartbeat decided qq_private (exclude group kinds)
    const isGroupProactive = p => p.kind === 'group_warm' || p.kind === 'group_goodnight'
    if (actionSet.has('qq_private')) {
      const matchP = pLogs.find(p => !usedProactiveIds.has(p.id) && !isGroupProactive(p) && Math.abs(hb.ts - p.ts) <= 3 * 60 * 1000)
      if (matchP) {
        usedProactiveIds.add(matchP.id)
        children.push({
          id: `pro-${matchP.id}`,
          kind: 'qq_private',
          summary: matchP.result_text || matchP.summary || '已向主人发送主动私聊',
          detail: {},
          links: [],
          ts: matchP.ts,
          created_at: matchP.created_at,
        })
      }
    }
    if (actionSet.has('qq_group')) {
      const matchG = pLogs.find(p => !usedProactiveIds.has(p.id) && isGroupProactive(p) && Math.abs(hb.ts - p.ts) <= 3 * 60 * 1000)
      if (matchG) {
        usedProactiveIds.add(matchG.id)
        children.push({
          id: `prog-${matchG.id}`,
          kind: 'qq_group',
          summary: matchG.result_text || matchG.summary || '已在白名单群主动暖群/道晚安',
          detail: {},
          links: [],
          ts: matchG.ts,
          created_at: matchG.created_at,
        })
      }
    }

    // Order children chronologically inside the episode
    children.sort((a, b) => a.ts - b.ts)

    const isRestOnly = actions.length === 1 && actions[0] === 'rest' && children.length === 0
    const actionLabels = actions.map(a => ACTION_NAME_MAP[a] || a).filter(Boolean)
    const groups = new Set(['heartbeat'])
    for (const c of children) {
      const g = ACTIVITY_KIND_META[c.kind]?.group
      if (g) groups.add(g)
    }
    if (actions.some(a => a.startsWith('tieba'))) groups.add('tieba')
    if (actions.includes('bilibili_scroll')) groups.add('bilibili')

    episodes.push({
      id: hb.id,
      ts: hb.ts,
      created_at: hb.created_at,
      type: isRestOnly ? 'rest' : 'heartbeat',
      badge: isRestOnly ? { label: '摸鱼休息', tone: 'default' } : { label: '单轨唤醒', tone: 'primary' },
      title: actionLabels.length ? actionLabels.join(' + ') : '单轨自主唤醒',
      reason: hb.detail?.reason || '',
      summary: hb.summary,
      shared_to_owner: Boolean(hb.shared_to_owner) || children.some(c => Boolean(c.shared_to_owner)),
      groups: [...groups],
      steps: children,
      links: children.flatMap(c => c.links),
    })
  }

  // Pass 2: Remaining standalone activities (group consecutive inbox replies on same thread within 15 min)
  const leftovers = rows.filter(r => !usedIds.has(r.id))
  for (const r of leftovers) {
    if (usedIds.has(r.id)) continue
    usedIds.add(r.id)
    const meta = ACTIVITY_KIND_META[r.kind] || { label: r.kind || '活动', tone: 'default', group: 'other' }

    const steps = [r]
    // Merge same-thread tieba_inbox_reply burst within 15 minutes
    if (r.kind === 'tieba_inbox_reply' && r.detail?.thread_id) {
      for (const other of leftovers) {
        if (usedIds.has(other.id)) continue
        if (other.kind === 'tieba_inbox_reply' && other.detail?.thread_id === r.detail.thread_id && Math.abs(r.ts - other.ts) <= 15 * 60 * 1000) {
          usedIds.add(other.id)
          steps.push(other)
        }
      }
      steps.sort((a, b) => a.ts - b.ts)
    }

    const barLabel = r.detail?.bar ? `${r.detail.bar}吧` : ''
    const title = steps.length > 1
      ? `${barLabel ? `${barLabel} · ` : ''}连续回复 ${steps.length} 条通知`
      : (r.detail?.title ? `${barLabel ? `${barLabel} · ` : ''}《${r.detail.title}》` : (barLabel || meta.label))

    episodes.push({
      id: r.id,
      ts: r.ts,
      created_at: r.created_at,
      type: 'standalone',
      badge: { label: meta.label, tone: meta.tone },
      title,
      reason: r.detail?.share_angle || '',
      summary: steps.length === 1 ? r.summary : '',
      shared_to_owner: steps.some(s => Boolean(s.shared_to_owner)),
      groups: [meta.group],
      steps,
      links: steps.flatMap(s => s.links),
    })
  }

  episodes.sort((a, b) => b.ts - a.ts)
  return episodes
}
