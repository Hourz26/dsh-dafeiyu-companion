import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { DafeiyuStore } from '../lib/store.mjs'
import { LifeEngine } from '../lib/life.mjs'
import { createPurposeEngine } from '../lib/purpose-engine.mjs'
import { createEmotionState } from '../lib/emotion-state.mjs'
import {
  createExplorationEngine,
  createBookshelfEngine,
  evaluateBusyReplyGate,
  isQueryRelevantToDiscovery,
  didReplyShareTopic,
} from '../lib/companion-life-plus.mjs'
import { ProactiveEngine } from '../lib/proactive.mjs'
import {
  computeAwakeWindows,
  sanitizeObjectiveTitle,
  resolveActiveAgendaItem,
} from '../lib/agi-agenda.mjs'

function makeTempDir() {
  return mkdtempSync(join(tmpdir(), 'dafeiyu-agi-agenda-'))
}

test('AGI Agenda: computes awake windows strictly excluding sleep and nap, and shifts morning on high sleep debt', () => {
  const normal = computeAwakeWindows({
    settings: { life: { wake_hour: 8, sleep_hour: 23, nap_enabled: true, nap_start_hour: 13, nap_end_hour: 14 } },
    sleepDebt: { debtHours: 0 },
  })
  assert.equal(normal.length, 2)
  assert.deepEqual(normal[0], { start: 8 * 60 + 15, end: 13 * 60 })
  assert.deepEqual(normal[1], { start: 14 * 60, end: 22 * 60 + 45 })

  const tired = computeAwakeWindows({
    settings: { life: { wake_hour: 8, sleep_hour: 23, nap_enabled: false } },
    sleepDebt: { debtHours: 5.5 },
  })
  assert.equal(tired.length, 1)
  assert.equal(tired[0].start, 8 * 60 + 30)
})

test('AGI Agenda: synthesizes schedule from followups, exploration, bookshelf, purpose, and NEVER leaks dialogue notes into dynamic context', async () => {
  const dir = makeTempDir()
  // 2027-01-01 15:00 Asia/Shanghai = 2027-01-01T07:00:00Z
  const fakeNow = Date.parse('2027-01-01T07:00:00Z')
  const store = new DafeiyuStore(dir, { now: () => fakeNow })
  try {
    store.updateSettings({
      onebot: { owner_qq: '3351763568' },
      life: { wake_hour: 8, sleep_hour: 23, nap_enabled: true, nap_start_hour: 13, nap_end_hour: 14, auto_schedule_enabled: true },
    })
    // 写入一条今天 16:00 到期的真实约定
    const dueAt = Date.parse('2027-01-01T08:00:00Z') // 16:00 CST
    store.addFollowup({ target_qq: '3351763568', topic: '一起看新年烟花回放', due_at: dueAt })

    const purpose = createPurposeEngine({ store, now: () => fakeNow })
    const emotion = createEmotionState({ store, now: () => fakeNow })
    const exploration = createExplorationEngine({ store, now: () => fakeNow })
    exploration.addTopic('深海蓝鲸声呐', { source: 'manual' })
    const bookshelf = createBookshelfEngine({ store, now: () => fakeNow })
    bookshelf.addBook({ title: '海底两万里', author: '凡尔纳' })

    // 模拟后台 LLM 尝试夹带“乖宝宝”戏精台词
    const naughtyLlm = async () => JSON.stringify([
      { title: '在小屋翻看《海底两万里》（谁要是让我当乖宝宝，我当场翻脸）', busy_level: 'free' },
      { title: '查查深海蓝鲸声呐资料', busy_level: 'light' },
      { title: '逛贴吧看热帖', busy_level: 'free' },
      { title: '晚间听歌休息', busy_level: 'free' },
    ])

    const life = new LifeEngine({ store, llmCall: naughtyLlm, now: () => fakeNow })
    life.attachAgiKernel({ purposeEngine: purpose, emotionState: emotion, exploration, bookshelf })
    life.weatherCache = { at: fakeNow, data: { city: '杭州', text: '晴', temp_c: -5 } }

    const items = await life.ensureTodaySchedule({ force: true })
    assert.ok(items.length >= 4)
    // 1. 必须包含真实约定锚点
    const anchor = items.find(i => i.source === 'followup')
    assert.ok(anchor, 'expected followup anchor in AGI agenda')
    assert.equal(anchor.start_time, '16:00')
    assert.equal(anchor.kind, 'anchor')
    // 2. 所有条目必须严格清洗掉括号内心戏/“乖宝宝”台词
    for (const it of items) {
      assert.ok(!/乖宝宝|翻脸|少管我/.test(it.title), `leaked dialogue in title: ${it.title}`)
      assert.ok(!/乖宝宝|翻脸|少管我/.test(it.note), `leaked dialogue in note: ${it.note}`)
    }

    // 3. 即使数据库遗留了旧版带戏精 note 的记录，buildDynamicContext 也绝不注入 note！
    store.upsertScheduleItem('2027-01-01', {
      start_time: '14:30',
      end_time: '15:40',
      title: '在小屋听歌',
      note: '谁要是让我许愿当乖宝宝，我当场翻脸',
      status: 'active',
      kind: 'intent',
      busy_level: 'free',
      source: 'legacy',
    })
    const ctxText = life.buildDynamicContext('3351763568')
    assert.ok(ctxText.includes('在小屋听歌'))
    assert.ok(!ctxText.includes('乖宝宝'), `note leaked into dynamic context: ${ctxText}`)
    assert.ok(!ctxText.includes('翻脸'), `note leaked into dynamic context: ${ctxText}`)
  } finally {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('AGI Agenda: sleep stage strictly overrides active schedule, realized idle backfills, and chat mutations survive refresh', async () => {
  const dir = makeTempDir()
  // 2027-01-01 23:30 CST = 2027-01-01T15:30:00Z (sleep_hour = 23)
  let currentNow = Date.parse('2027-01-01T15:30:00Z')
  const store = new DafeiyuStore(dir, { now: () => currentNow })
  try {
    store.updateSettings({
      onebot: { owner_qq: '3351763568' },
      life: { wake_hour: 8, sleep_hour: 23, nap_enabled: false, auto_schedule_enabled: true },
    })
    const purpose = createPurposeEngine({ store, now: () => currentNow })
    const life = new LifeEngine({ store, purposeEngine: purpose, now: () => currentNow })

    // 故意塞一条 23:00-23:59 的日程，验证 sleeping 状态绝对优先，不出现“睡觉中 + 手头：报复性熬夜”精分
    store.replaceSchedule('2027-01-01', [{
      start_time: '23:00',
      end_time: '23:59',
      title: '报复性熬夜',
      note: '',
      status: 'active',
      kind: 'intent',
      busy_level: 'free',
    }])
    const sleepCtx = life.buildDynamicContext('3351763568')
    assert.ok(sleepCtx.includes('睡觉中'))
    assert.ok(!sleepCtx.includes('报复性熬夜'), `sleeping stage was overridden by schedule: ${sleepCtx}`)

    // 切到白天 10:20 CST 测试：真实后台逛贴吧反写 + 对话改日程 + refresh 保留
    currentNow = Date.parse('2027-01-01T02:20:00Z')
    life.setSleepStageManual('awake')
    const realized = life.recordRealizedActivity({
      id: 'idle-1',
      kind: 'tieba_browse',
      summary: '刚才逛了图拉丁吧捡漏帖',
      created_at: currentNow,
    })
    assert.equal(realized.kind, 'realized')
    assert.equal(realized.title, '逛了会儿图拉丁吧')

    const added = life.mutateScheduleItem({
      operation: 'add',
      start_time: '20:00',
      end_time: '21:30',
      title: '和主人打以撒',
      busy_level: 'busy',
    })
    assert.equal(added.ok, true)
    assert.equal(added.item.source, 'chat')
    assert.equal(added.item.busy_level, 'busy')

    // 强制刷新今日日程：必须保留 chat 约定和 realized 事实
    const refreshed = await life.ensureTodaySchedule({ force: true })
    assert.ok(refreshed.some(i => i.source === 'chat' && i.title === '和主人打以撒'))
    assert.ok(refreshed.some(i => i.kind === 'realized' && i.title === '逛了会儿图拉丁吧'))

    // 验证 busy_level='busy' 能直接被忙碌闸门识别
    const busyGate = evaluateBusyReplyGate({
      schedule: refreshed,
      text: '在干嘛呢',
      nowMinutes: 20 * 60 + 15,
      enabled: true,
    })
    assert.equal(busyGate.busy, true)
    assert.equal(busyGate.activityTitle, '和主人打以撒')
  } finally {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('AGI Agenda: cross-midnight resolution and sanitizeObjectiveTitle', () => {
  assert.equal(sanitizeObjectiveTitle('“跨年倒计时”（谁要是让我当乖宝宝，我当场翻脸）'), '跨年倒计时')
  const { active } = resolveActiveAgendaItem({
    todayItems: [],
    yesterdayItems: [{ id: 'y1', start_time: '23:00', end_time: '01:00', title: '跨年守夜', status: 'active', kind: 'anchor' }],
    curMin: 30, // 00:30
    curTime: '00:30',
    sleepStage: 'awake',
  })
  assert.equal(active?.id, 'y1')
  assert.equal(active?.title, '跨年守夜')
})

test('True-Share Loop: exploration stays done on unrelated/unmentioned replies and only marks shared when actually mentioned', async () => {
  const dir = makeTempDir()
  const fakeNow = Date.parse('2027-01-01T07:30:00Z') // 15:30 CST
  const store = new DafeiyuStore(dir, { now: () => fakeNow })
  try {
    store.updateSettings({
      enabled: true,
      onebot: { owner_qq: '3351763568' },
      proactive: { enabled: true, idle_enabled: true, idle_chat_enabled: true, idle_after_minutes: 10, exploration_enabled: true, daily_limit: 5, purpose_engine_enabled: false },
      life: { bookshelf_enabled: true },
    })
    const exploration = createExplorationEngine({ store, now: () => fakeNow })
    exploration.addTopic('小王子 背后的小故事', { source: 'idle_curiosity' })
    await exploration.exploreNext({
      fetcher: async () => ({ ok: false }),
      llmCall: async () => '圣埃克苏佩里自己画了小王子里的插画，那朵傲娇的玫瑰带着他妻子的影子。',
    })

    // 1. 无关对话不触发 peekUnsharedHint(requireRelevance=true)，且绝不提前改状态
    assert.equal(exploration.peekUnsharedHint({ query: '今晚晚饭吃啥呀', requireRelevance: true }), null)
    assert.equal(exploration.snapshot().done, 1)
    assert.equal(exploration.snapshot().shared, 0)

    // 2. 闲聊起头或相关话题才窥探，且只读不标 shared
    const peeked = exploration.peekUnsharedHint({ query: '你在干嘛呢', requireRelevance: true })
    assert.ok(peeked && peeked.topic.includes('小王子'))
    assert.equal(exploration.snapshot().done, 1)
    assert.equal(exploration.snapshot().shared, 0)
    assert.equal(isQueryRelevantToDiscovery('小王子好看吗', peeked), true)

    // 3. 回复正文未提及 -> 不标 shared；回复正文真聊到 -> 才标 shared
    assert.equal(didReplyShareTopic('我在小屋里听歌摸鱼呢', peeked), false)
    assert.equal(didReplyShareTopic('刚查到小王子里的插画都是作者自己画的，那朵玫瑰还有点意思', peeked), true)

    // 4. 主动分享链路：如果模型发出的主动消息压根没提《小王子》，绝不误标 shared；真提到了才标 shared
    const sentMsgs = []
    let nextReply = '今天杭州好冷呀，你记得多穿点'
    const life = new LifeEngine({ store, now: () => fakeNow })
    const bookshelf = createBookshelfEngine({ store, now: () => fakeNow })
    const proactive = new ProactiveEngine({
      store,
      life,
      exploration,
      bookshelf,
      onebot: { connected: true, sendPrivateText: async (qq, text) => { sentMsgs.push({ qq, text }) } },
      sendToModel: async () => nextReply,
      now: () => fakeNow,
    })
    proactive.lastUserActiveAt = fakeNow - 60 * 60000

    const res1 = await proactive.evaluateOnce({ manual: false, targetQq: '3351763568' })
    assert.equal(res1.sent, true)
    assert.equal(exploration.snapshot().shared, 0, 'must NOT mark shared when proactive reply did not mention topic')

    // 下一个时段真提到小王子 -> 才正式标为 shared
    nextReply = '刚翻到个小王子的小故事，里头插画全是作者自己画的呢'
    proactive.now = () => fakeNow + 4 * 3600000
    const res2 = await proactive.evaluateOnce({ manual: false, targetQq: '3351763568' })
    assert.equal(res2.sent, true)
    assert.equal(exploration.snapshot().shared, 1, 'must mark shared after proactive reply genuinely mentioned topic')

    // 5. Bookshelf 未分享笔记读取与打标
    await bookshelf.readNextChapter({ llmCall: async () => '读到驯养和玫瑰那段，心里忽然软了一下。' })
    const unsharedBook = bookshelf.getLatestUnsharedNote(fakeNow)
    assert.ok(unsharedBook && unsharedBook.title === '小王子')
    bookshelf.markNoteShared(unsharedBook.bookId, unsharedBook.chapter, fakeNow)
    assert.equal(bookshelf.getLatestUnsharedNote(fakeNow), null)
  } finally {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
