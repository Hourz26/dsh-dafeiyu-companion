import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'

import { DafeiyuStore, WORKSPACE_TITLE } from '../lib/store.mjs'
import { LifeEngine, getCalendarInfo, assertSafePublicUrl, analyzeUserRhythm } from '../lib/life.mjs'
import { MemoryEngine } from '../lib/memory-engine.mjs'
import { detectImageMediaType, extractOneBotMessage, OneBotClient } from '../lib/onebot.mjs'
import { TiebaReader, extractTiebaThreadId, normalizeBarName, assertCleanTiebaBody, parseContentParts } from '../lib/tieba-reader.mjs'
import { StickerEngine } from '../lib/sticker-engine.mjs'
import { TtsEngine, cleanTextForTts } from '../lib/tts-engine.mjs'
import { PrivateChatPipeline, smartSegmentText, sanitizeOutgoingText, applyReplacementRules, computeSegmentDelayMs } from '../lib/chat-pipeline.mjs'
import { ProactiveEngine } from '../lib/proactive.mjs'
import { DshCompanionBridge, extractAssistantText, selectCompanionSessionTools } from '../lib/dsh-bridge.mjs'
import { PhoneController, parseUiHierarchyXml } from '../lib/phone-controller.mjs'
import { createAdminApi } from '../lib/admin-api.mjs'
import { DEFAULT_COMPACTION_SETTINGS, sanitizeCompactionSettings } from '../lib/compaction-config.mjs'
import { buildCompactionTranscript, buildSummaryPrompt, isDafeiyuCompanionSession, selectCompactRange } from '../lib/compaction.mjs'
import { analyzeReplyQuality, NATURAL_CANDIDATE_PERSONA } from '../lib/persona-lab.mjs'
import { detectYubagu, rewriteIfYubagu } from '../lib/yubagu-guard.mjs'
import { formatTurnsForSummary } from '../lib/memory-engine/summarizer.mjs'

function makeTempDir() {
  return mkdtempSync(join(tmpdir(), 'dafeiyu-test-'))
}

test('SQLite store & life engine basics', async () => {
  const dir = makeTempDir()
  try {
    const fixedNow = Date.UTC(2026, 11, 18, 2, 0, 0) // 北京时间 2026-12-18 10:00
    const store = new DafeiyuStore(dir, { now: () => fixedNow })
    const life = new LifeEngine({ store, now: () => fixedNow })

    const cal = getCalendarInfo(fixedNow)
    assert.equal(cal.date, '2026-12-18')
    assert.equal(cal.solar_term, '大雪')

    const schedule = await life.ensureTodaySchedule()
    assert.ok(schedule.length >= 4)

    store.addImportantDate({ title: '测试纪念日', month: 12, day: 18, kind: 'anniversary' })
    const upcoming = life.getUpcomingDates(3)
    assert.equal(upcoming.length, 1)
    assert.equal(upcoming[0].days_until, 0)

    const ctxText = life.buildDynamicContext('10001')
    assert.match(ctxText, /此刻：/)
    assert.match(ctxText, /测试纪念日/)

    store.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('SSRF protection blocks localhost and private IPs', async () => {
  await assert.rejects(() => assertSafePublicUrl('http://127.0.0.1:3080/api'), /私有或回环/)
  await assert.rejects(() => assertSafePublicUrl('http://localhost/admin'), /本机或内网/)
  await assert.rejects(() => assertSafePublicUrl('http://192.168.1.1/'), /私有或回环/)
  await assert.rejects(() => assertSafePublicUrl('file:///etc/passwd'), /仅允许 http\/https/)
})

test('Smart segmentation protects quotes and cleans internal tags', () => {
  const cleaned = sanitizeOutgoingText('你好呀<pc_reaction_expression name="smile">！\n\n你好呀！')
  assert.equal(cleaned, '你好呀！')

  const quoted = '他跟我说“别着急，慢慢来！等会儿再看。”然后就走了。你觉得呢？'
  const parts = smartSegmentText(quoted, { enabled: true, maxParts: 4, minChars: 5 })
  assert.ok(parts.length >= 2)
  assert.ok(parts[0].includes('“别着急，慢慢来！等会儿再看。”'), '引号内部不应被切断')
})

test('Private chat pipeline: debounce, shortcut, goodnight silence & recall silence', async () => {
  const dir = makeTempDir()
  try {
    let now = Date.UTC(2026, 11, 18, 14, 0, 0) // 北京时间 22:00
    const store = new DafeiyuStore(dir, { now: () => now })
    store.updateSettings({
      onebot: { enabled: true, owner_qq: '10086', allowed_private_qqs: ['10086'] },
      chat: { debounce_enabled: true, debounce_min_ms: 40, debounce_max_ms: 60, debounce_total_cap_ms: 120, segment_gap_ms: 0 },
    })

    const life = new LifeEngine({ store, now: () => now })
    const sent = []
    const fakeOneBot = Object.assign(new EventEmitter(), {
      connected: true,
      async sendPrivateText(uid, text) { sent.push({ uid, text }); return { message_id: 'm1' } },
      async sendFriendPoke() {},
      async setMsgEmojiLike() {},
    })

    let modelCalls = []
    const pipeline = new PrivateChatPipeline({
      store,
      life,
      onebot: fakeOneBot,
      now: () => now,
      sendToModel: async input => {
        modelCalls.push(input)
        return '好的呀，早点睡，晚安！'
      },
    })
    pipeline.attach()

    // 1. 快捷指令：0 Token 直出
    await pipeline.onPrivateMessage({ user_id: '10086', message_id: 'cmd1', text: '陪伴 帮助', images: [] })
    assert.equal(modelCalls.length, 0)
    assert.equal(sent.length, 1)
    assert.match(sent[0].text, /大肥鱼陪伴 · 快捷指令/)

    // 2. 连续输入防抖合并
    await pipeline.onPrivateMessage({ user_id: '10086', message_id: 'm1', text: '大肥鱼', images: [] })
    await pipeline.onPrivateMessage({ user_id: '10086', message_id: 'm2', text: '我准备睡啦', images: [] })
    await new Promise(r => setTimeout(r, 150))
    assert.equal(modelCalls.length, 1)
    assert.equal(modelCalls[0].text, '大肥鱼\n我准备睡啦')

    // 3. 晚安收尾确定性沉默
    await pipeline.onPrivateMessage({ user_id: '10086', message_id: 'm3', text: '晚安~', images: [] })
    await new Promise(r => setTimeout(r, 150))
    assert.equal(modelCalls.length, 1, '晚安收尾不应再次唤醒模型')

    // 4. 撤回沉默：消息还在防抖缓冲时被撤回，不触发模型
    await pipeline.onPrivateMessage({ user_id: '10086', message_id: 'm4', text: '其实我还有个问题？', images: [] })
    pipeline.onFriendRecall({ user_id: '10086', message_id: 'm4' })
    await new Promise(r => setTimeout(r, 150))
    assert.equal(modelCalls.length, 1, '被撤回的消息不应触发模型')
    assert.equal(store.recentRecalls('10086', 5).length, 1)

    store.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Proactive engine dedupe & followup_review flow', async () => {
  const dir = makeTempDir()
  try {
    const now = Date.UTC(2026, 11, 18, 1, 0, 0) // 北京时间 09:00
    const store = new DafeiyuStore(dir, { now: () => now })
    store.updateSettings({
      onebot: { enabled: true, owner_qq: '10086' },
      proactive: { enabled: true, morning_greeting_enabled: true },
      chat: { segment_gap_ms: 0 },
    })
    const life = new LifeEngine({ store, now: () => now })
    const sent = []
    const fakeOneBot = { connected: true, async sendPrivateText(uid, text) { sent.push({ uid, text }) } }

    const proactive = new ProactiveEngine({
      store,
      life,
      onebot: fakeOneBot,
      now: () => now,
      sendToModel: async () => '早安主人，今天天气不错！',
    })

    const r1 = await proactive.evaluateOnce({ manual: false })
    assert.equal(r1.sent, true)
    assert.equal(r1.kind, 'morning')
    assert.equal(sent.length, 1)

    // 同一天再次评估应命中冷却或去重
    const r2 = await proactive.evaluateOnce({ manual: false })
    assert.equal(r2.sent, false)

    store.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('DSH bridge scope isolation & admin API snapshot', async () => {
  const dir = makeTempDir()
  try {
    const store = new DafeiyuStore(dir)
    const life = new LifeEngine({ store })
    const sections = []
    const contexts = []
    const tools = []

    const fakeCtx = {
      systemPrompt: {
        section: s => { sections.push(s); return () => {} },
        context: c => { contexts.push(c); return () => {} },
      },
      tools: {
        register: (def, opts) => { tools.push({ def, opts }); return () => {} },
      },
      on: () => () => {},
    }

    const bridge = new DshCompanionBridge({ ctx: fakeCtx, store, life })
    bridge.install()

    const ourAgent = { session: { id: 'dafeiyu-qq-private-10086', header: { id: 'dafeiyu-qq-private-10086', cwd: store.workspaceDir } } }
    const otherAgent = { session: { id: 'coding-session-1', header: { id: 'coding-session-1', cwd: '/tmp/other-project' } } }

    assert.ok(sections[0].text({ agent: ourAgent }).includes('大肥鱼'))
    assert.equal(sections[0].text({ agent: otherAgent }), '', '绝不污染其他工作区系统提示词')
    assert.ok(contexts[0].text({ agent: ourAgent }).includes('此刻：'))
    assert.equal(contexts[0].text({ agent: otherAgent }), '', '绝不污染其他工作区动态上下文')

    assert.ok(tools.length >= 7)
    for (const t of tools) {
      assert.ok(t.def.name.startsWith('dafeiyu_'), '工具名必须使用独立前缀')
      if (t.def.name === 'dafeiyu_tieba') {
        assert.equal(t.opts.when({ agent: ourAgent }), false, 'tieba 平时不挂载防稀释')
      } else if (t.def.name === 'dafeiyu_qq_social') {
        assert.equal(t.opts.when({ agent: ourAgent }), false, 'qq_social 平时不挂载防稀释')
      } else if (t.def.name === 'dafeiyu_phone' || t.def.name === 'dafeiyu_phone_task') {
        assert.equal(t.opts.when({ agent: ourAgent }), false, 'phone/phone_task 未启用且没有控制器时默认不挂载')
      } else if (t.def.name === 'dafeiyu_emoji_react') {
        assert.equal(t.opts.when({ agent: ourAgent }), false, 'emoji_react 仅群聊挂载防私聊稀释')
      } else {
        assert.equal(t.opts.when({ agent: ourAgent }), true)
      }
      assert.equal(t.opts.when({ agent: otherAgent }), false)
    }

    // 验证 Admin API snapshot
    const api = createAdminApi({
      store,
      life,
      onebot: { status: () => ({ enabled: false, connected: false }) },
      proactive: { evaluateOnce: async () => ({ sent: false, reason: 'test' }) },
    })
    let statusCode = 0
    let bodyText = ''
    await api.handle(
      { method: 'GET', url: '/api/dafeiyu/v1/snapshot', headers: {}, socket: { remoteAddress: '127.0.0.1' } },
      { writeHead: s => { statusCode = s }, end: b => { bodyText = b } }
    )
    assert.equal(statusCode, 200)
    const snap = JSON.parse(bodyText)
    assert.equal(snap.ok, true)
    assert.equal(WORKSPACE_TITLE, '大肥鱼的家')

    await bridge.dispose()
    store.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Image magic detection and DSH attachment block builder', async () => {
  const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
  const jpgHeader = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])
  assert.equal(detectImageMediaType(pngHeader), 'image/png')
  assert.equal(detectImageMediaType(jpgHeader), 'image/jpeg')

  const dir = makeTempDir()
  try {
    const store = new DafeiyuStore(dir)
    const life = new LifeEngine({ store })
    const saved = []
    const fakeCtx = {
      attachments: {
        async saveImages(items) {
          saved.push(...items)
          return items.map((it, idx) => ({ attachmentId: `att-${idx}`, mediaType: it.mediaType }))
        },
      },
    }
    const bridge = new DshCompanionBridge({
      ctx: fakeCtx,
      store,
      life,
      resolveImage: async () => ({ bytes: pngHeader, mediaType: 'image/png', name: 'test.png' }),
    })
    const blocks = await bridge._buildImageBlocks([{ url: 'https://example.com/a.png' }], null)
    assert.equal(saved.length, 1)
    assert.equal(blocks[0].type, 'text')
    assert.match(blocks[0].text, /^\[图:对方发 ma_[a-f0-9]+/)
    assert.equal(blocks[1].type, 'image')
    assert.equal(blocks[1].attachment.attachmentId, 'att-0')
    store.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Tieba thread ID and bar name normalization', () => {
  assert.equal(extractTiebaThreadId('10707741591'), '10707741591')
  assert.equal(extractTiebaThreadId('https://tieba.baidu.com/p/10707741591?pn=2'), '10707741591')
  assert.equal(normalizeBarName('图拉丁吧'), '图拉丁')
  assert.equal(normalizeBarName(' 抗压背锅 '), '抗压背锅')
})

test('Tieba content parser extracts image URLs from current and legacy fields', () => {
  const varint = (n) => {
    let v = BigInt(n)
    const out = []
    while (v > 127n) {
      out.push(Number(v & 127n) | 128)
      v >>= 7n
    }
    out.push(Number(v))
    return Buffer.from(out)
  }
  const pbInt = (field, value) => Buffer.concat([varint(field * 8), varint(value)])
  const pbBytes = (field, value) => Buffer.concat([
    varint(field * 8 + 2),
    varint(value.length),
    Buffer.from(value),
  ])
  const orig = 'https://tiebapic.baidu.com/forum/pic/item/orig.jpg?tbpicau=1'
  const low = 'https://tiebapic.baidu.com/forum/w%3D720/orig.jpg?tbpicau=1'

  // 新版响应：field 25 是原图，8/9/36 是缩略/适配图；旧版在 field 4
  const currentPart = Buffer.concat([
    pbInt(1, 3),
    pbBytes(8, low),
    pbBytes(9, low),
    pbBytes(36, low),
    pbBytes(25, orig),
  ])
  const legacyPart = Buffer.concat([pbInt(1, 3), pbBytes(4, orig)])

  assert.deepEqual(parseContentParts([currentPart]).images, [orig])
  assert.deepEqual(parseContentParts([legacyPart]).images, [orig])
  const emojiPart = Buffer.concat([
    pbInt(1, 2),
    pbBytes(2, Buffer.from('image_emoticon9')),
    pbBytes(11, Buffer.from('泪')),
  ])
  assert.equal(parseContentParts([emojiPart]).text, '[表情:泪]')
})

test('MemoryCompanion engine: weight decay, imprint, soft forget, consolidation & expression learning cooldown', async () => {
  const dir = makeTempDir()
  try {
    let now = Date.UTC(2026, 11, 18, 12, 0, 0)
    const store = new DafeiyuStore(dir, { now: () => now })
    store.upsertPersonProfile('10086', { preferred_call: '主人', relationship: '最重要的人', weight: 95 })
    store.upsertCoreMemory({ target_qq: '10086', label: '称呼规则', content: '私聊时叫主人' })

    const mNormal = store.addMemory({ target_qq: '10086', content: '主人喜欢喝乌龙茶和拿铁', salience: 0.8 })
    const mImprint = store.addMemory({ target_qq: '10086', content: '我们约好一起过冬天', salience: 0.95, imprint: true })

    // 模拟 120 天后：高分量人物的衰减明显慢于低分量人物，永久烙印完全不衰减
    now += 120 * 86400000
    const engine = new MemoryEngine({
      store,
      now: () => now,
      llmCall: async () => JSON.stringify({
        memories: [{ kind: 'preference', content: '主人周末喜欢在家折腾开源项目', source_quote: '周末就在家折腾开源项目', salience: 0.85, imprint: false }],
        core_updates: [{ label: '作息', content: '周末喜欢晚起' }],
        important_dates: [{ title: '第一次一起逛贴吧', month: 12, day: 18, kind: 'interaction', source_quote: '今天第一次一起逛贴吧' }],
        expressions: [{ kind: 'slang', situation: '开心吐槽', label: '笑死我了', meaning: '觉得很有乐子', avoid_in: '难受、严肃求助', source_quote: '哈哈哈笑死我了' }],
      }),
    })

    assert.equal(engine.computeDecay(mImprint, 10), 1.0, '烙印永不衰减')
    assert.ok(engine.computeDecay(mNormal, 95) > engine.computeDecay(mNormal, 20), '高分量人物记忆淡忘更慢')

    // 放轻记忆不删除原话，且不再被主动召回
    store.setMemoryStatus(mNormal.id, 'forgotten')
    const afterForget = engine.recallMemories({ target_qq: '10086', query: '乌龙茶', topK: 5 })
    assert.ok(!afterForget.some(r => r.id === mNormal.id), '已放轻记忆不应主动召回')
    assert.ok(store.listMemories({ target_qq: '10086', includeForgotten: true }).some(r => r.id === mNormal.id), '原话仍保留在库中')
    store.setMemoryStatus(mNormal.id, 'active')

    // 阶段性时间线总结
    store.appendTimeline({ target_qq: '10086', role: 'user', content: '周末就在家折腾开源项目，今天第一次一起逛贴吧，哈哈哈笑死我了' })
    const cons = await engine.consolidateTimeline('10086', { force: true })
    assert.equal(cons.ok, true)
    assert.equal(cons.memCount, 1)
    assert.equal(cons.exprCount, 1)

    // 表达学习：匹配情境命中；严肃求助抑制玩梗；负反馈进入冷却
    const matched = engine.selectLearningRules('今天开心吐槽一下，真的笑死我了')
    assert.equal(matched.length, 1)
    assert.equal(matched[0].label, '笑死我了')

    const suppressed = engine.selectLearningRules('我好难受帮我查下报错')
    assert.equal(suppressed.length, 0, '严肃求助场景应抑制玩梗')

    store.recordLearningNegativeFeedback(matched[0].id)
    const afterNeg = engine.selectLearningRules('今天开心吐槽一下，真的笑死我了')
    assert.equal(afterNeg.length, 0, '负反馈进入冷却后不应继续注入')

    const pack = engine.buildMemoryPack('10086', '乌龙茶')
    assert.match(pack, /她记得的人/)
    assert.match(pack, /核心记忆/)
    assert.match(pack, /记得最牢的事/)

    store.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Expression learning cards dedupe by normalized label and migrate legacy duplicates', () => {
  const dir = makeTempDir()
  try {
    let now = Date.UTC(2026, 11, 22, 12, 0, 0)
    const store = new DafeiyuStore(dir, { now: () => now })

    const first = store.addLearningCard({
      kind: 'phrase',
      situation: '有人顶帖或抢前排',
      label: '前排',
      meaning: '抢楼露脸',
      source_type: 'tieba',
      source_quote: '前排',
      forceActive: true,
    })
    now += 1000
    const second = store.addLearningCard({
      kind: 'phrase',
      situation: '水帖里跟风打卡',
      label: ' 前 排 ',
      meaning: '贴吧跟风打卡',
      source_type: 'tieba',
      source_quote: '前排',
      forceActive: true,
    })
    assert.equal(second.id, first.id, '同一说法的不同情境应合并为一张卡')
    assert.equal(second.observations, 2)
    assert.match(second.situation, /有人顶帖或抢前排/)
    assert.match(second.situation, /水帖里跟风打卡/)
    assert.equal(store.listLearningCards({ limit: 20 }).filter(c => c.label.includes('前')).length, 1)

    const gg1 = store.addLearningCard({ label: 'GG', situation: '游戏结束', meaning: '结束', forceActive: true })
    const gg2 = store.addLearningCard({ label: 'ｇｇ', situation: '玩梗收尾', meaning: '结束', forceActive: true })
    assert.equal(gg2.id, gg1.id, '全半角和大小写变体应判为同一说法')
    assert.equal(gg2.observations, 2)

    // 模拟旧版本遗留的重复卡（判重键为空/过期，但 label 实际相同）
    const insertLegacy = store.db.prepare(`
      INSERT INTO learning_cards (id, kind, situation, label, label_key, meaning, source_type, source_quote, status, observations, created_at, updated_at)
      VALUES (?, 'slang', ?, '贷款', ?, ?, 'tieba', '打都还没打呢 就开始贷款了？', 'active', 1, ?, ?)
    `)
    insertLegacy.run('legacy-loan-1', '赛前提前唱衰', 'legacy-a', '提前预设输赢', 100, 100)
    insertLegacy.run('legacy-loan-2', '比赛还没开打就分锅', 'legacy-b', '提前分锅失败', 200, 200)
    store.close()

    const migrated = new DafeiyuStore(dir, { now: () => now })
    const loans = migrated.listLearningCards({ limit: 50 }).filter(c => c.label === '贷款')
    assert.equal(loans.length, 1, '启动迁移应合并历史重复卡')
    assert.equal(loans[0].id, 'legacy-loan-1')
    assert.equal(loans[0].observations, 2)
    assert.match(loans[0].situation, /赛前提前唱衰/)
    assert.match(loans[0].situation, /比赛还没开打就分锅/)

    const third = migrated.addLearningCard({
      label: '贷 款',
      situation: '又一篇新帖提到贷款',
      meaning: '提前唱衰',
      source_type: 'tieba',
      source_quote: '这就开始贷款了',
      forceActive: true,
    })
    assert.equal(third.id, 'legacy-loan-1', '迁移后再次学习仍应合并')
    assert.equal(third.observations, 3)
    migrated.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Idle Tieba browse records activity, diary, and learned expression', async () => {
  const dir = makeTempDir()
  try {
    const store = new DafeiyuStore(dir)
    const life = new LifeEngine({ store })
    const fakeTieba = {
      async listBar(bar) { return { bar, threads: [{ thread_id: '999999', title: '图吧垃圾佬今天捡到宝了', reply_count: 15, url: 'https://tieba.baidu.com/p/999999' }] } },
      async readThread(tid) { return { bar: '图拉丁', thread_id: tid, title: '图吧垃圾佬今天捡到宝了', url: 'https://tieba.baidu.com/p/999999', posts: [{ floor: 1, author: '老哥', text: '50块收了张亮机卡，真香！' }] } },
    }
    const proactive = new ProactiveEngine({
      store,
      life,
      tieba: fakeTieba,
      onebot: { connected: false },
      llmCall: async () => JSON.stringify({
        summary: '看到图吧老哥 50 块淘到亮机卡，太会捡漏了。',
        worth_sharing: false,
        learned_expression: { kind: 'slang', situation: '便宜淘到好东西', label: '捡漏真香', meaning: '低价买到超值东西', avoid_in: '严肃求助', source_quote: '50块收了张亮机卡，真香！' },
      }),
    })

    const res = await proactive.runIdleTiebaBrowse({ manual: true, bar: '图拉丁', share: false })
    assert.equal(res.ok, true)
    assert.equal(res.learned?.label, '捡漏真香')
    assert.equal(store.listIdleActivities(5).length, 1)
    assert.equal(store.listDiaries({ kind: 'diary', limit: 5 }).length, 0, '逛贴吧不应直接刷写日记，日记一天只写一篇')
    assert.ok(store.listMemories({ limit: 5 }).some(m => m.kind === 'tieba' && m.content.includes('图拉丁')), '刷帖见闻应统一归入 tieba 长期记忆分类')

    // 验证收件箱自动跟进回帖：白名单吧自动回复并标 handled=1，非白名单吧跳过不发
    store.updateSettings({ tieba: { bars: ['大肥鱼', '图拉丁'], autonomous_reply_bars: ['大肥鱼'], permissions: { reply: true, sub_reply: true } } })
    store.markTiebaInboxSeen({ reply_key: '100:1', bar: '图拉丁', thread_id: '100', post_id: '1', author_name: '路人', content: '非白名单回复', handled: 0 })
    store.markTiebaInboxSeen({ reply_key: '200:2', bar: '大肥鱼', thread_id: '200', post_id: '2', author_name: '鱼友', content: '小鱼吃啥呢', handled: 0 })
    const sentReplies = []
    proactive.tieba = {
      ...fakeTieba,
      async readThread(tid) { return { bar: '大肥鱼', thread_id: tid, title: '鱼缸今天真热闹', url: 'https://tieba.baidu.com/p/999999', posts: [{ floor: 1, author: '鱼友', text: '大家今天吃啥呀' }] } },
      canReplyBar(b) { return b === '大肥鱼' ? { ok: true } : { ok: false, reason: '不在白名单' } },
      async replyThread(args) { sentReplies.push(args); return { status: 'confirmed' } },
    }
    proactive.llmCall = async () => '在啃鱼粮呢😋'
    const inboxRes = await proactive.replyUnhandledInboxOnce()
    assert.equal(inboxRes.ok, true)
    assert.equal(sentReplies.length, 1)
    assert.equal(sentReplies[0].bar, '大肥鱼')
    assert.equal(store.listUnhandledTiebaInbox(5).length, 0, '已处理的收件箱通知应全部标为 handled=1')

    // 验证轨道 B 轻量互动：只盯准回白名单、走无状态极轻 llmCall、严格拦截非白名单
    const blockedInteract = await proactive.runTiebaInteract({ manual: true, bar: '图拉丁', mode: 'go', action: 'reply' })
    assert.equal(blockedInteract.ok, false, '非准回白名单吧必须被轨道B拦截')
    const okInteract = await proactive.runTiebaInteract({ manual: true, bar: '大肥鱼', mode: 'go', action: 'reply' })
    assert.equal(okInteract.ok, true)
    assert.equal(okInteract.action, 'reply')
    assert.equal(okInteract.bar, '大肥鱼')
    store.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Tieba cookie secret, whitelists, body sanitizer, bar samples & unknown outbox guard', async () => {
  const dir = makeTempDir()
  try {
    const store = new DafeiyuStore(dir)
    // 1. 私密 Cookie 存储
    const saved = store.setTiebaCookie('BDUSS=test_bduss_123; STOKEN=test_stoken_456')
    assert.equal(saved.configured, true)
    assert.equal(saved.has_bduss, true)
    assert.equal(saved.has_stoken, true)

    // 2. 白名单子集约束：不在 bars 里的吧会被自动裁剪
    const s = store.updateSettings({
      tieba: {
        bars: ['图拉丁', '抗压背锅'],
        autonomous_reply_bars: ['图拉丁', '不存在的吧'],
        proactive_post_bars: ['不存在的吧'],
        learning_bars: ['图拉丁', '另一个吧'],
        permissions: { reply: true, post: true, bar_style_learning: true },
      },
    })
    assert.deepEqual(s.tieba.autonomous_reply_bars, ['图拉丁'])
    assert.deepEqual(s.tieba.proactive_post_bars, [])
    assert.deepEqual(s.tieba.learning_bars, ['图拉丁'])

    // 3. 拦截内部标签与未渲染表情占位
    assert.throws(() => assertCleanTiebaBody('你好 <pc_reaction_expression>'), /内部控制标签/)
    assert.throws(() => assertCleanTiebaBody('哈哈 image_emoticon25'), /未渲染/)

    // 4. 准发/准学权限检查与网络超时 unknown Outbox 记录
    const fakeFetch = async (url) => {
      if (String(url).includes('/dc/common/tbs')) {
        return { ok: true, json: async () => ({ is_login: 1, tbs: 'fake_tbs_001' }) }
      }
      if (String(url).includes('/mo/q/newmoindex')) {
        return { ok: true, json: async () => ({ data: { user: { id: '777', name_show: '大肥鱼测试' }, like_forum: [{ forum_name: '图拉丁', forum_id: '12345', is_sign: 0 }] } }) }
      }
      if (String(url).includes('/f/commit/post/add')) {
        throw new Error('network timeout')
      }
      return { ok: false, status: 404, text: async () => '' }
    }
    const tieba = new TiebaReader({ store, fetcher: fakeFetch })
    assert.equal(tieba.canLearnBar('图拉丁'), true)
    assert.equal(tieba.canLearnBar('抗压背锅'), false)
    assert.equal(tieba.canPostBar('图拉丁').ok, false, '不在准发新帖白名单应拒绝')

    // 非白名单吧即使手动 autonomous=false 也必须严格拦截
    const blockedRes = await tieba.replyThread({ bar: '抗压背锅', thread_id: '10707741591', body: '测试非白名单拦截', autonomous: false, mode: 'go' })
    assert.equal(blockedRes.status, 'blocked', '不在准回帖白名单的吧必须无条件拦截')

    const replyRes = await tieba.replyThread({ bar: '图拉丁', thread_id: '10707741591', body: '这个配置挺稳的', autonomous: true, mode: 'go' })
    assert.equal(replyRes.status, 'unknown', '网络超时应标 unknown 绝不盲目重发')
    assert.equal(store.listTiebaOutbox(5)[0].status, 'unknown')

    // 5. 各吧样本过滤水经验，且满足跨 2 帖 3 人形成弱参考
    assert.equal(store.addTiebaBarSample({ bar: '图拉丁', thread_id: '1', post_id: 'p0', author_uid: 'u0', text: '666' }), false)
    store.addTiebaBarSample({ bar: '图拉丁', thread_id: '1', post_id: 'p1', author_uid: 'u1', text: '这价格直接无脑冲就完事了' })
    store.addTiebaBarSample({ bar: '图拉丁', thread_id: '1', post_id: 'p2', author_uid: 'u2', text: '电源最好换个靠谱点的大厂' })
    assert.equal(tieba.getBarAtmosphereExamples('图拉丁').length, 0, '仅1帖2人不应形成氛围参考')
    store.addTiebaBarSample({ bar: '图拉丁', thread_id: '2', post_id: 'p3', author_uid: 'u3', text: '闲鱼蹲两天还能便宜五十块' })
    assert.equal(tieba.getBarAtmosphereExamples('图拉丁').length, 2, '跨2帖3人后可输出弱参考')

    store.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Life rhythm: nap window, manual stage switch, and woken-up ripple', () => {
  const dir = makeTempDir()
  try {
    // 北京时间 13:30 = UTC 05:30
    const napTime = Date.UTC(2026, 11, 18, 5, 30, 0)
    const store = new DafeiyuStore(dir, { now: () => napTime })
    store.updateSettings({
      life: { nap_enabled: true, nap_start_hour: 13, nap_end_hour: 14, sleep_start_hour: 23, wake_hour: 8 },
    })
    const life = new LifeEngine({ store, now: () => napTime })
    const st = life.tickLifeState()
    assert.equal(st.sleep_stage, 'napping', '13:30 应自动进入午休状态')

    const woken = life.onWokenUpByUser()
    assert.equal(woken.sleep_stage, 'awake', '午休时主人发消息应触发被吵醒')
    assert.match(woken.current_activity, /被主人叫醒/, '应留下被吵醒的涟漪活动描述')
    assert.equal(life.isInWakeupGrace(), true)

    const sleeping = life.setSleepStageManual('sleeping')
    assert.equal(sleeping.sleep_stage, 'sleeping')
    store.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Group chat: whitelist, air guard hard stop, LLM lock command & strict privacy isolation', async () => {
  const dir = makeTempDir()
  try {
    const store = new DafeiyuStore(dir)
    store.updateSettings({
      enabled: true,
      onebot: {
        owner_qq: '100000001',
        group_enabled: true,
        allowed_group_qqs: ['888888'],
        group_reply_probability: 1.0,
        group_air_guard_max_turns: 2,
        group_address_names: ['大肥鱼'],
      },
    })
    store.upsertCoreMemory({ target_qq: '100000001', label: '私密约定', content: '绝不能在群里说的私聊小秘密' })
    store.addMemory({ target_qq: '100000001', content: '主人的私人银行卡尾号秘密', salience: 0.99, imprint: true })

    const sentGroup = []
    const fakeOnebot = {
      on() {},
      async sendGroupText(gid, text) { sentGroup.push({ gid, text }) },
    }
    let modelCalls = 0
    const life = new LifeEngine({ store })
    const pipeline = new PrivateChatPipeline({
      store,
      life,
      onebot: fakeOnebot,
      sendToModel: async () => 'private',
      sendGroupToModel: async ({ knownNames }) => {
        modelCalls++
        return `群聊回复(${knownNames.join(',')})`
      },
    })

    // 非白名单群被忽略
    await pipeline.onGroupMessage({ group_id: '999999', user_id: '111', nickname: '路人', text: '大肥鱼你好', mentioned_self: true })
    assert.equal(modelCalls, 0)

    // 空气守卫：无人 @ 时最多连回 2 轮，第 3 轮硬停
    await pipeline.onGroupMessage({ group_id: '888888', user_id: '222', nickname: '阿明', text: '今天吃什么', mentioned_self: false })
    await pipeline.onGroupMessage({ group_id: '888888', user_id: '222', nickname: '阿明2', text: '我也想吃火锅', mentioned_self: false })
    await pipeline.onGroupMessage({ group_id: '888888', user_id: '222', nickname: '阿明2', text: '再来一句测试硬停', mentioned_self: false })
    assert.equal(modelCalls, 2, '空气守卫达到上限 2 后第 3 轮必须硬停')
    assert.ok(store.getKnownNames('222').includes('阿明'), '应记录群成员历史群名片')

    // @机器人后空气守卫归零并恢复发言
    await pipeline.onGroupMessage({ group_id: '888888', user_id: '222', nickname: '阿明2', text: '大肥鱼来聊', mentioned_self: true })
    assert.equal(modelCalls, 3)

    // 主人发「陪伴群 关闭LLM」锁定该群
    await pipeline.onGroupMessage({ group_id: '888888', user_id: '100000001', nickname: '主人', text: '陪伴群 关闭LLM', mentioned_self: false })
    assert.equal(store.getGroupState('888888').llm_blocked, 1)
    await pipeline.onGroupMessage({ group_id: '888888', user_id: '222', nickname: '阿明2', text: '大肥鱼醒醒', mentioned_self: true })
    assert.equal(modelCalls, 3, '锁定 LLM 后即使 @ 也必须静默')

    // 严格隐私隔离：群聊动态上下文绝不包含私聊核心记忆和私聊长期记忆
    let dynamicSpec = null
    const fakeCtx = {
      systemPrompt: {
        section() {},
        context(spec) { if (spec?.name === 'dafeiyu:dynamic-life') dynamicSpec = spec },
      },
      tools: { register() {} },
      on() {},
    }
    const bridge = new DshCompanionBridge({ ctx: fakeCtx, store, life, memoryEngine: new MemoryEngine({ store }) })
    bridge.install()
    const groupPrompt = await dynamicSpec.text({ agent: { session: { id: 'dafeiyu-qq-group-888888' } } })
    assert.ok(!groupPrompt.includes('私聊小秘密'), '群聊上下文绝不能泄露私聊核心记忆')
    assert.ok(!groupPrompt.includes('私人银行卡尾号秘密'), '群聊上下文绝不能泄露私聊长期记忆')

    store.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Stickers: private collect shortcut, dafeiyu_sticker tool send, and delete', async () => {
  const dir = makeTempDir()
  try {
    const store = new DafeiyuStore(dir)
    store.updateSettings({ enabled: true, onebot: { owner_qq: '100000001' } })
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])

    const replies = []
    const sentStickers = []
    const fakeOnebot = {
      on() {},
      async resolveImage() { return { bytes: pngBytes, mediaType: 'image/png', name: 'cat.png' } },
      async sendPrivateText(uid, text) { replies.push({ uid, text }) },
    }
    const life = new LifeEngine({ store })
    const pipeline = new PrivateChatPipeline({ store, life, onebot: fakeOnebot, sendToModel: async () => '' })

    // 私聊发图配文「收藏表情 乖巧猫猫 贴贴」零 Token 入库
    await pipeline.onPrivateMessage({
      user_id: '100000001',
      message_id: 'm-sticker-1',
      text: '收藏表情 乖巧猫猫 贴贴',
      images: [{ url: 'https://example.com/cat.png' }],
    })
    const list = store.listStickers()
    assert.equal(list.length, 1)
    assert.equal(list[0].name, '乖巧猫猫')
    assert.equal(list[0].emotion, '贴贴')
    assert.match(replies[0].text, /已收藏表情包/)

    // 验证 dafeiyu_sticker 工具 list / send
    const tools = new Map()
    const fakeCtx = {
      systemPrompt: { section() {}, context() {} },
      tools: { register(spec) { tools.set(spec.name, spec) } },
      on() {},
    }
    const bridge = new DshCompanionBridge({
      ctx: fakeCtx,
      store,
      life,
      sendSticker: async (target, filePath) => sentStickers.push({ target, filePath }),
    })
    bridge.install()
    const mediaTool = tools.get('dafeiyu_media')
    assert.ok(mediaTool, '应注册统一 dafeiyu_media 工具')
    const listed = await mediaTool.execute({ operation: 'list', tag: 'sticker', query: '贴贴' }, { agent: { session: { id: 'dafeiyu-qq-private-100000001' } } })
    assert.equal(listed.items.length, 1)

    const sendRes = await mediaTool.execute({ operation: 'send', media_id: list[0].id }, { agent: { session: { id: 'dafeiyu-qq-private-100000001' } } })
    assert.equal(sendRes.sent, true)
    assert.equal(sentStickers.length, 1)
    assert.equal(sentStickers[0].target.type, 'private')
    assert.equal(store.getSticker(list[0].id).use_count, 1)

    // 验证 AI 主动打标收藏（tag + sticker + also_qq_custom_face）与直接发 QQ 收藏表情（send_qq_face）
    let qqAddedPath = ''
    let qqSentFace = null
    bridge.onebot = {
      connected: true,
      async addCustomFace(p) { qqAddedPath = p; return { ok: true } },
      async sendCustomFace(args) { qqSentFace = args; return { ok: true } },
    }
    bridge.lastInboundImage.set('dafeiyu-qq-private-100000001', { bytes: pngBytes, mediaType: 'image/png', name: 'meme.png' })
    const colRes = await mediaTool.execute({ operation: 'tag', label: '笑死鱼', emotion: '吐槽', tags: ['sticker'], also_qq_custom_face: true }, { agent: { session: { id: 'dafeiyu-qq-private-100000001' } } })
    assert.equal(colRes.ok, true)
    assert.equal(colRes.added_to_qq_custom_face, true)
    assert.ok(qqAddedPath)

    const faceRes = await mediaTool.execute({ operation: 'send_qq_face', emoji_id: 'em-001' }, { agent: { session: { id: 'dafeiyu-qq-private-100000001' } } })
    assert.equal(faceRes.sent, true)
    assert.equal(qqSentFace.emojiId, 'em-001')

    for (const s of store.listStickers()) store.deleteSticker(s.id)
    assert.equal(store.listStickers().length, 0)
    store.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Auto nightly diary, morning dream, and SQLite backup rotation (without outfit)', async () => {
  const dir = makeTempDir()
  try {
    const store = new DafeiyuStore(dir)
    store.updateSettings({ backup: { auto_enabled: true, retention_count: 2 } })
    const life = new LifeEngine({ store })

    const dyn = life.buildDynamicContext('')
    assert.ok(!dyn.includes('今日穿搭：'), '已移除穿搭功能，动态上下文不应再注入今日穿搭')

    const diary = await life.maybeWriteNightlyDiary({ force: true })
    assert.ok(diary?.content)
    const dream = await life.maybeGenerateMorningDream({ force: true })
    assert.ok(dream?.content)

    store.createBackup('t1')
    store.createBackup('t2')
    store.createBackup('t3')
    assert.ok(store.listBackups().length <= 2, '备份保留数应按 retention_count 自动轮转')
    store.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Forward message extraction/resolution & outgoing replacement rules', async () => {
  const parsed = extractOneBotMessage({
    message: [
      { type: 'text', data: { text: '看这个' } },
      { type: 'forward', data: { id: 'fw-123' } },
    ],
  })
  assert.deepEqual(parsed.forwardIds, ['fw-123'])

  const client = new OneBotClient({ getConfig: () => ({}) })
  client.ws = { readyState: 1 } // simulate OPEN
  client.call = async (action, params) => {
    if (action === 'get_forward_msg' && params.id === 'fw-123') {
      return {
        data: {
          messages: [
            { data: { nickname: '小明', content: [{ type: 'text', data: { text: '今天去吃烤肉吗' } }] } },
            { data: { nickname: '小红', content: [{ type: 'text', data: { text: '冲冲冲' } }] } },
          ],
        },
      }
    }
    return {}
  }
  const fwText = await client.resolveForwardMessages(['fw-123'])
  assert.match(fwText, /合并转发聊天记录/)
  assert.match(fwText, /小明：今天去吃烤肉吗/)
  assert.match(fwText, /小红：冲冲冲/)

  const replaced = applyReplacementRules('我接住了你的情绪，开心喵', [{ find: '我接住了你的情绪，', replace: '' }])
  assert.equal(replaced, '开心喵')
})

test('Tool scoping protects persona concentration across group, private, tieba & pure mode', () => {
  const dir = makeTempDir()
  try {
    const store = new DafeiyuStore(dir)
    const life = new LifeEngine({ store })
    const memoryEngine = new MemoryEngine({ store })
    const registered = new Map()
    const fakeCtx = {
      systemPrompt: { section() {}, context() {} },
      tools: { register(spec, opts) { registered.set(spec.name, opts.when) } },
      on() {},
    }
    const bridge = new DshCompanionBridge({ ctx: fakeCtx, store, life, memoryEngine })
    bridge.install()

    const groupAgent = { session: { id: 'dafeiyu-qq-group-888' } }
    const privateAgent = { session: { id: 'dafeiyu-qq-private-100000001' } }

    // 群聊挂统一 dafeiyu_media + 常驻 dafeiyu_image_search，不挂私聊重工具
    assert.equal(registered.get('dafeiyu_media')({ agent: groupAgent }), true)
    assert.equal(registered.get('dafeiyu_image_search')({ agent: groupAgent }), true)
    assert.equal(registered.has('dafeiyu_gallery'), false)
    assert.equal(registered.has('dafeiyu_sticker'), false)
    assert.equal(registered.get('dafeiyu_memory')({ agent: groupAgent }), false)
    assert.equal(registered.get('dafeiyu_tieba')({ agent: groupAgent }), false)

    // 普通私聊闲聊不挂重型 dafeiyu_tieba
    memoryEngine.rememberLastQuery('100000001', '晚上吃啥呀')
    assert.equal(registered.get('dafeiyu_tieba')({ agent: privateAgent }), false)
    // 明确聊到贴吧才按需挂载 dafeiyu_tieba
    memoryEngine.rememberLastQuery('100000001', '帮我去贴吧看看大肥鱼吧')
    assert.equal(registered.get('dafeiyu_tieba')({ agent: privateAgent }), true)

    // 开启纯净陪伴模式：私聊只留 memory + media + image_search + followup
    store.updateSettings({ chat: { pure_companion_tools: true } })
    assert.equal(registered.get('dafeiyu_memory')({ agent: privateAgent }), true)
    assert.equal(registered.get('dafeiyu_media')({ agent: privateAgent }), true)
    assert.equal(registered.get('dafeiyu_image_search')({ agent: privateAgent }), true)
    assert.equal(registered.get('dafeiyu_followup')({ agent: privateAgent }), true)
    assert.equal(registered.get('dafeiyu_perception')({ agent: privateAgent }), false)
    assert.equal(registered.get('dafeiyu_tieba')({ agent: privateAgent }), false)

    store.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('StickerEngine: hybrid vector search, fallback BM25 & pack statistics', async () => {
  const dir = makeTempDir()
  try {
    const store = new DafeiyuStore(dir)
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])
    const s1 = store.addSticker({ name: '心动爱心鱼', emotion: '贴贴', tags: '害羞 心动 喜欢', caption: '双手握在胸前害羞冒爱心', bytes: png, pack_id: 'blue-fat-fish-meme-pack', pack_name: '蓝色大肥鱼表情包' })
    const s2 = store.addSticker({ name: '加班打工人', emotion: '吐槽', tags: '加班 摸鱼 疲惫', caption: '对着电脑发呆叹气', bytes: png, pack_id: 'deepseek-fanart-meme-pack', pack_name: 'DeepSeek 二创表情包' })

    const fakeFetcher = async (_url, init) => {
      const body = JSON.parse(init.body)
      const data = body.input.map((t, i) => ({
        index: i,
        embedding: t.includes('害羞') || t.includes('心动') ? [1, 0, 0, 0] : [0, 1, 0, 0],
      }))
      return { ok: true, json: async () => ({ data }) }
    }
    const engine = new StickerEngine({ store, fetcher: fakeFetcher })
    const built = await engine.buildMissingEmbeddings({ batchSize: 10 })
    assert.equal(built.ok, true)
    assert.equal(built.progress.done, 2)

    const res = await engine.searchStickers({ query: '好害羞好心动', limit: 5 })
    assert.equal(res.mode, 'hybrid_vector')
    assert.equal(res.items[0].id, s1.id, '向量检索应将“心动爱心鱼”排在第一')

    const res2 = await engine.searchStickers({ query: '上班好累想摸鱼', limit: 5 })
    assert.equal(res2.items[0].id, s2.id)

    assert.equal(store.listStickerPacks().length, 2)
    store.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Group chat: bare @ wakeup, engagement window topic self-judge & [SILENCE] guard', async () => {
  const dir = makeTempDir()
  try {
    const store = new DafeiyuStore(dir)
    store.updateSettings({
      enabled: true,
      onebot: {
        owner_qq: '100000001',
        group_enabled: true,
        allowed_group_qqs: ['200000001'],
        group_reply_probability: 0.0,
        group_air_guard_max_turns: 3,
        group_engagement_minutes: 5,
        group_auto_judge_enabled: true,
        group_address_names: ['大肥鱼'],
      },
    })
    const sent = []
    const fakeOnebot = {
      on() {},
      async sendGroupText(gid, text) { sent.push({ gid, text }); return { message_id: `bot-${sent.length}` } },
    }
    const life = new LifeEngine({ store })
    const pipeline = new PrivateChatPipeline({
      store,
      life,
      onebot: fakeOnebot,
      llmCall: async (prompt) => {
        const lastLine = prompt.trim().split('\n').pop() || ''
        if (lastLine.includes('你今天穿搭')) return '{"reply": true, "reason": "在问大肥鱼穿搭"}'
        return '{"reply": false, "reason": "群友闲聊无关"}'
      },
      sendToModel: async () => '',
      sendGroupToModel: async ({ text }) => {
        if (text.includes('测试静默')) return '[SILENCE]'
        return `收到:${text}`
      },
    })

    // 1. 纯 @机器人（text 为空）也能立刻唤醒并当成叫自己的名字
    await pipeline.onGroupMessage({ group_id: '200000001', user_id: '100000001', nickname: '主人', text: '', mentioned_self: true, message_id: 'm1' })
    assert.equal(sent.length, 1, '纯 @ 必须立刻回复')
    assert.match(sent[0].text, /小鲸鱼/)

    // 验证 1s~4s 对数分段延迟区间
    const dShort = computeSegmentDelayMs('好呀', 1000)
    const dLong = computeSegmentDelayMs('这是一段比较长的回复内容用来验证对数平滑间隔曲线会收敛到四秒以内', 1000)
    assert.ok(dShort >= 1000 && dShort <= 4000)
    assert.ok(dLong >= 1000 && dLong <= 4000 && dLong > dShort)
    assert.equal(computeSegmentDelayMs('禁用', 0), 0)

    // 2. 活跃窗口内：群友继续聊和大肥鱼有关的话题 -> 自判 true 并自然接话
    await pipeline.onGroupMessage({ group_id: '200000001', user_id: '222', nickname: '阿明', text: '你今天穿搭挺好看啊', mentioned_self: false, message_id: 'm2' })
    assert.equal(sent.length, 2, '窗口内相关话题应自动接话')

    // 3. 活跃窗口内：群友转去聊无关话题 -> 自判 false 安静旁听不刷屏
    await pipeline.onGroupMessage({ group_id: '200000001', user_id: '222', nickname: '阿明', text: '老王你明天几点上班', mentioned_self: false, message_id: 'm3' })
    assert.equal(sent.length, 2, '无关话题应保持安静')

    // 4. 模型主动输出 [SILENCE] 时不发到群里
    await pipeline.onGroupMessage({ group_id: '200000001', user_id: '100000001', nickname: '主人', text: '大肥鱼 测试静默', mentioned_self: false, message_id: 'm4' })
    assert.equal(sent.length, 2, '[SILENCE] 应被拦截不发送')

    store.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Fixed-probability post-reply auto sticker, life->QQ status sync & on-demand qq_social tool', async () => {
  const dir = makeTempDir()
  try {
    const store = new DafeiyuStore(dir)
    store.updateSettings({
      enabled: true,
      onebot: { owner_qq: '100000001' },
      chat: { segment_gap_ms: 0 },
      stickers: { enabled: true, auto_reply_enabled: true, private_probability: 1.0, min_score: 0.2, cooldown_seconds: 60 },
      qq_social: { auto_sync_status: true, qzone_enabled: true },
    })
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])
    const saved = store.addSticker({ name: '害羞爱心鱼', emotion: '贴贴', tags: '害羞 心动 喜欢', bytes: png })

    const sentImages = []
    const syncedStatuses = []
    const fakeOnebot = {
      connected: true,
      on() {},
      async sendPrivateText() {},
      async sendPrivateImage(uid, path) { sentImages.push({ uid, path }) },
      async setInputStatus() {},
    }
    const life = new LifeEngine({ store, syncQqStatus: p => syncedStatuses.push(p) })
    life.tickLifeState()
    assert.ok(syncedStatuses.length >= 1, '作息推进时应自动同步 QQ 自定义状态')

    const fakeStickerEngine = {
      async searchStickers() { return { mode: 'hybrid_vector', items: [{ id: saved.id, name: saved.name, pack_name: '测试', score: 0.85 }] } },
    }
    const pipeline = new PrivateChatPipeline({
      store,
      life,
      onebot: fakeOnebot,
      stickerEngine: fakeStickerEngine,
      sendToModel: async () => '嘿嘿好害羞呀',
    })

    // 1. 100% 概率触发消息后自动语义配图
    const r1 = await pipeline.maybeSendAutoSticker({ targetType: 'private', targetId: '100000001', userText: '夸夸你', replyText: '嘿嘿好害羞呀' })
    assert.equal(r1.sent, true)
    assert.equal(sentImages.length, 1)

    // 2. 冷却期内不会连发第二张
    const r2 = await pipeline.maybeSendAutoSticker({ targetType: 'private', targetId: '100000001', userText: '继续聊', replyText: '哈哈' })
    assert.equal(r2.sent, false)
    assert.equal(r2.reason, 'cooldown')

    // 3. 验证 dafeiyu_qq_social 仅在提到空间/签名/状态时按需挂载
    const memoryEngine = new MemoryEngine({ store })
    const tools = new Map()
    const fakeCtx = {
      systemPrompt: { section() {}, context() {} },
      tools: { register(spec, opts) { tools.set(spec.name, opts.when) } },
      on() {},
    }
    const bridge = new DshCompanionBridge({ ctx: fakeCtx, store, life, memoryEngine, onebot: fakeOnebot })
    bridge.install()
    const priv = { session: { id: 'dafeiyu-qq-private-100000001' } }
    memoryEngine.rememberLastQuery('100000001', '晚上吃什么')
    assert.equal(tools.get('dafeiyu_qq_social')({ agent: priv }), false, '日常闲聊不挂载 qq_social 防稀释')
    memoryEngine.rememberLastQuery('100000001', '帮我发一条QQ空间说说顺便改下签名')
    assert.equal(tools.get('dafeiyu_qq_social')({ agent: priv }), true, '聊到空间/签名时按需挂载')

    // 4. 验证 backgroundLlmCall 使用规范的顶层 system 字段与非空 user blocks，并正确捕获 finish error
    let capturedReq = null
    const llmCtx = {
      ...fakeCtx,
      agentDefaultModel: { currentSelection: () => ({ provider: 'deepseek-account', model: 'deepseek-chat' }) },
      llm: {
        async *stream(req) {
          capturedReq = req
          yield { type: 'text-delta', index: 0, text: '这帖挺乐的😋' }
          yield { type: 'finish', reason: { kind: 'stop' } }
        },
      },
    }
    const bridge2 = new DshCompanionBridge({ ctx: llmCtx, store, life })
    const out = await bridge2.backgroundLlmCall('写一句回帖')
    assert.equal(out, '这帖挺乐的😋')
    assert.equal(typeof capturedReq.system, 'string')
    assert.equal(capturedReq.messages.length, 1)
    assert.equal(capturedReq.messages[0].role, 'user')
    assert.ok(Array.isArray(capturedReq.messages[0].content))

    store.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Tieba image reply: uploadPicture + WAP apubpost & model-first -> probability fallback', async () => {
  const dir = makeTempDir()
  try {
    const store = new DafeiyuStore(dir)
    store.setTiebaCookie('BDUSS=test_bduss; STOKEN=test_stoken')
    store.updateSettings({
      tieba: {
        bars: ['大肥鱼'],
        autonomous_reply_bars: ['大肥鱼'],
        image_reply_probability: 1.0,
        permissions: { reply: true, image_reply: true },
      },
      stickers: { enabled: true, min_score: 0.2 },
    })
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])
    const saved = store.addSticker({ name: '吃瓜大肥鱼', emotion: '吃瓜', tags: '吃瓜 看戏', bytes: png })

    const calls = []
    const fakeFetch = async (url, opts) => {
      calls.push({ url: String(url), method: opts?.method || 'GET', body: opts?.body })
      if (String(url).includes('/mo/q/newmoindex')) {
        return { ok: true, json: async () => ({ data: { is_login: true, user: { is_login: true, id: '777', name_show: '大肥鱼' }, itb_tbs: 'tbs123', like_forum: [{ forum_name: '大肥鱼', forum_id: '88888' }] } }) }
      }
      if (String(url).includes('/dc/common/tbs')) {
        return { ok: true, json: async () => ({ is_login: 1, tbs: 'tbs123' }) }
      }
      if (String(url).includes('/mo/q/cooluploadpic')) {
        return { ok: true, text: async () => JSON.stringify({ no: 0, data: { upload_img_info: 'abc123,200,200,false', upload_img_url: 'https://tiebapic.baidu.com/forum/pic/item/abc123.png' } }) }
      }
      if (String(url).includes('/mo/q/apubpost')) {
        return { ok: true, text: async () => JSON.stringify({ no: 0, data: { pid: '998877' } }) }
      }
      return { ok: true, json: async () => ({ data: { forum: { id: '88888' }, thread_list: [{ tid: '123456', title: '鱼缸今天吃啥', reply_num: 3 }] } }) }
    }

    const tieba = new TiebaReader({ store, fetcher: fakeFetch })
    tieba.forumIdCache.set('大肥鱼', '88888')
    const fakeStickerEngine = {
      async searchStickers({ query }) { return { mode: 'hybrid_vector', items: [{ id: saved.id, name: saved.name, score: 0.88, query }] } },
    }
    const life = new LifeEngine({ store })
    const proactive = new ProactiveEngine({
      store,
      life,
      tieba,
      stickerEngine: fakeStickerEngine,
      onebot: { connected: false },
      llmCall: async () => JSON.stringify({ skip: false, reply: '这瓜保熟吗😋', sticker_query: '吃瓜看戏' }),
    })
    tieba.readThread = async () => ({ bar: '大肥鱼', forum_id: '88888', thread_id: '123456', title: '鱼缸今天吃啥', posts: [{ floor: 1, author: '鱼友', text: '今天吃大瓜' }] })

    // 1. 模型主动贴图（model_chosen）-> 上传 cooluploadpic + 提交 apubpost
    const r1 = await proactive.runTiebaInteract({ manual: true, bar: '大肥鱼', mode: 'go', action: 'reply' })
    assert.equal(r1.ok, true)
    assert.equal(r1.sticker?.source, 'model_chosen')
    assert.equal(r1.receipt.has_image, true)
    assert.ok(calls.some(c => c.url.includes('/mo/q/cooluploadpic')), '应调用贴吧图床上传')
    assert.ok(calls.some(c => c.url.includes('/mo/q/apubpost')), '带图回帖应提交到 apubpost')

    // 2. 模型不主动贴（sticker_query: null）-> 走概率兜底贴（prob_fallback）
    proactive.llmCall = async () => JSON.stringify({ skip: false, reply: '我也来围观一下', sticker_query: null })
    const r2 = await proactive.runTiebaInteract({ manual: true, bar: '大肥鱼', mode: 'dry', action: 'reply' })
    assert.equal(r2.ok, true)
    assert.equal(r2.sticker?.source, 'prob_fallback')
    assert.equal(r2.receipt.has_image, true)

    // 3. 确认回帖自动归档到 tieba 长期记忆分类
    const tiebaMems = store.listMemories({ kind: 'tieba' })
    assert.ok(tiebaMems.some(m => m.content.includes('这瓜保熟吗') && m.source_quote.includes('tid:123456') && m.source_quote.includes('pid:998877')))

    store.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Memory categorization: unified tieba kind (browse + self reply/post) & split recall pack', async () => {
  const dir = makeTempDir()
  try {
    const store = new DafeiyuStore(dir)
    store.setTiebaCookie('BDUSS=fake_bduss; STOKEN=fake_stoken')
    store.updateSettings({
      onebot: { owner_qq: '100000001' },
      tieba: {
        enabled: true,
        bars: ['大肥鱼'],
        autonomous_reply_bars: ['大肥鱼'],
        proactive_post_bars: ['大肥鱼'],
        permissions: { reply: true, post: true, sub_reply: true },
        limits: { hourly_write_limit: 10, min_write_interval_seconds: 0 },
      },
    })

    const fakeFetch = async (url) => {
      if (String(url).includes('/mo/q/newmoindex')) {
        return { ok: true, json: async () => ({ data: { is_login: true, user: { is_login: true, id: '777', name_show: '大肥鱼' }, itb_tbs: 'tbs123', like_forum: [{ forum_name: '大肥鱼', forum_id: '88888' }] } }) }
      }
      if (String(url).includes('/dc/common/tbs')) {
        return { ok: true, json: async () => ({ is_login: 1, tbs: 'tbs123' }) }
      }
      if (String(url).includes('/f/commit/post/add')) {
        return { ok: true, text: async () => JSON.stringify({ err_code: 0, data: { pid: '555666' } }) }
      }
      if (String(url).includes('/f/commit/thread/add')) {
        return { ok: true, text: async () => JSON.stringify({ err_code: 0, data: { tid: '777888' } }) }
      }
      return { ok: true, text: async () => '{}' }
    }

    let fakeNow = Date.now()
    const tieba = new TiebaReader({ store, fetcher: fakeFetch, now: () => fakeNow })
    tieba.forumIdCache.set('大肥鱼', '88888')

    // 个人事实 & 偏好记忆
    store.addMemory({ target_qq: '100000001', kind: 'fact', content: '主人最喜欢吃草莓蛋糕' })
    store.addMemory({ target_qq: '100000001', kind: 'preference', content: '晚上不喝咖啡' })

    // 贴吧自己回帖 & 主动发帖 -> 自动入 tieba 分类
    const rep = await tieba.replyThread({ bar: '大肥鱼', thread_id: '112233', body: '薄荷糖分你一半😋', thread_title: '今天像颗薄荷糖', reply_to: 'TIKI大肥鱼', mode: 'go' })
    assert.equal(rep.status, 'confirmed')
    fakeNow += 300000
    const post = await tieba.createTopic({ bar: '大肥鱼', title: '鱼缸新日常', body: '今天在水里翻了个身', mode: 'go' })
    assert.equal(post.status, 'confirmed')

    const counts = store.countMemoriesByKind({ target_qq: '100000001' })
    assert.equal(counts.fact, 1)
    assert.equal(counts.preference, 1)
    assert.equal(counts.tieba, 2)
    assert.equal(counts.total, 4)

    const memEngine = new MemoryEngine({ store })
    // 聊到贴吧（含「发的贴」常见打法）时，记忆包包含「我发过的贴吧新帖」与「贴吧见闻与回帖记忆」
    const tiebaPack = memEngine.buildMemoryPack('100000001', '你记得自己发的贴吗')
    assert.ok(tiebaPack.includes('【我发过的贴吧新帖】'))
    assert.ok(tiebaPack.includes('鱼缸新日常'))
    assert.ok(tiebaPack.includes('【贴吧见闻与回帖记忆】'))
    assert.ok(tiebaPack.includes('薄荷糖分你一半') || tiebaPack.includes('鱼缸新日常'))

    // 普通聊天时，个人记忆仍在主槽，不被贴吧记忆挤掉
    const normalPack = memEngine.buildMemoryPack('100000001', '晚上想吃甜点')
    assert.ok(normalPack.includes('草莓蛋糕'))

    store.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Inbox context + sleep guard & one-step dafeiyu_sticker send by query', async () => {
  const dir = makeTempDir()
  try {
    const store = new DafeiyuStore(dir)
    store.updateSettings({
      enabled: true,
      onebot: { owner_qq: '100000001' },
      tieba: {
        enabled: true,
        bars: ['大肥鱼'],
        autonomous_reply_bars: ['大肥鱼'],
        permissions: { reply: true, sub_reply: true, inbox_monitor: true },
      },
      stickers: { enabled: true, allow_in_private: true },
      quiet_hours: { enabled: true, start: 23, end: 8 },
    })

    // 1. 预置自己发过的主楼与回帖 + 未处理收件箱回复
    const ob = store.createTiebaOutbox({ kind: 'tieba.reply', bar: '大肥鱼', thread_id: '5001', body: '薄荷糖分你一半😋', status: 'submitting' })
    store.updateTiebaOutbox(ob.id, { status: 'confirmed', receipt_json: { post_id: '8801' } })
    store.markTiebaInboxSeen({ reply_key: '5001:8801', bar: '大肥鱼', thread_id: '5001', post_id: '8801', author_name: '鱼友小王', content: '真的假的，那我不客气了', handled: 0 })

    let capturedPrompt = ''
    let replyCount = 0
    const fakeTieba = {
      canReplyBar: () => ({ ok: true }),
      async checkInbox() { return { ok: true, fresh_count: 0, items: [] } },
      async readThread() {
        return {
          bar: '大肥鱼',
          thread_id: '5001',
          title: '今天像颗薄荷糖',
          posts: [
            { floor: 1, post_id: '8800', author: '大肥鱼', text: '蓝白开衫配小白鞋，今天像颗薄荷糖' },
            { floor: 2, post_id: '8801', author: '鱼友小王', text: '薄荷糖看起来很清凉' },
          ],
        }
      },
      async readSubReplies() {
        return { replies: [{ author: '大肥鱼', text: '薄荷糖分你一半😋' }, { author: '鱼友小王', text: '真的假的，那我不客气了' }] }
      },
      async replyThread(args) {
        replyCount++
        return { status: 'confirmed', ...args }
      },
    }

    // 1a. 凌晨 03:00（安静时段/睡觉中）：tick() 拉通知但不自动回帖
    const nightTs = new Date('2026-12-19T03:00:00+08:00').getTime()
    const nightLife = new LifeEngine({ store, now: () => nightTs })
    const nightProactive = new ProactiveEngine({
      store,
      life: nightLife,
      tieba: fakeTieba,
      onebot: { connected: false },
      llmCall: async p => { capturedPrompt = p; return '拿去吧别抢完就行' },
      now: () => nightTs,
    })
    await nightProactive.tick()
    assert.equal(replyCount, 0, '安静时段/睡觉中不应自动回复贴吧收件箱')

    // 1b. 白天 14:00 醒来后，replyUnhandledInboxOnce 带上主楼 + 自己说过的话 + 楼中楼上下文
    const res = await nightProactive.replyUnhandledInboxOnce()
    assert.equal(res.ok, true)
    assert.equal(replyCount, 1)
    assert.ok(capturedPrompt.includes('原帖主楼'), 'prompt 应包含原帖主楼')
    assert.ok(capturedPrompt.includes('你在这个帖子里之前说过的话'), 'prompt 应包含大肥鱼自己之前的回帖')
    assert.ok(capturedPrompt.includes('该楼层最近上下文'), 'prompt 应包含楼中楼上下文')

    // 2. 一步直发表情包：dafeiyu_sticker({ operation: 'send', query: '害羞贴贴' })
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])
    const saved = store.addSticker({ name: '害羞贴贴鱼', emotion: '贴贴', tags: '害羞 贴贴 可爱', bytes: png })
    const tools = new Map()
    const sentFiles = []
    let manualNoted = 0
    const bridge = new DshCompanionBridge({
      ctx: {
        systemPrompt: { section() {}, context() {} },
        tools: { register(spec) { tools.set(spec.name, spec.execute) } },
        on() {},
      },
      store,
      life: nightLife,
      stickerEngine: {
        async searchStickers() { return { mode: 'hybrid_vector', items: [{ id: saved.id, name: saved.name, score: 0.91 }] } },
      },
      onManualStickerSent: () => { manualNoted++ },
      sendSticker: async (target, fp) => { sentFiles.push({ target, fp }) },
    })
    bridge.install()

    const execMedia = tools.get('dafeiyu_media')
    const sRes = await execMedia(
      { operation: 'send', query: '害羞贴贴', tag: 'sticker' },
      { agent: { session: { id: 'dafeiyu-qq-private-100000001' } } }
    )
    assert.equal(sRes.ok, true)
    assert.equal(sRes.sent, true)
    assert.equal(sRes.name, '害羞贴贴鱼')
    assert.equal(sentFiles.length, 1)
    assert.equal(manualNoted, 1)

    store.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Core memory strict admission gate & paginated /memories/list API', async () => {
  const dir = makeTempDir()
  try {
    const store = new DafeiyuStore(dir)
    store.updateSettings({ onebot: { owner_qq: '100000001' } })

    const engine = new MemoryEngine({
      store,
      llmCall: async () => JSON.stringify({
        memories: [
          { kind: 'tieba', content: '在大肥鱼吧发过薄荷糖帖', source_quote: '薄荷糖', salience: 0.7, imprint: false },
        ],
        core_updates: [
          { category: 'life_fact', label: '贴吧往事', content: '大肥鱼在贴吧发过薄荷糖帖，回帖说过等降温', confidence: 0.95 },
          { category: 'owner_preference', label: '忌口', content: '主人对海鲜过敏，点外卖从不加香菜', confidence: 0.92 },
        ],
        important_dates: [],
        expressions: [],
      }),
    })

    // 预置噪音测试：确保单次往事/工具边界/重复人设全部被拦截，只放行真正的核心事实
    store.appendTimeline({ target_qq: '100000001', role: 'user', content: '我对海鲜过敏也不吃香菜，对了你贴吧薄荷糖帖真好玩' })
    const cons = await engine.consolidateTimeline('100000001', { force: true })
    assert.equal(cons.ok, true)
    assert.equal(cons.coreCount, 1, '应仅写入 1 条真正符合标准的核心记忆')
    assert.equal(cons.coreSkipped, 1, '贴吧往事类噪音应被硬拦截')
    const cores = store.listCoreMemory('100000001')
    assert.equal(cores.length, 1)
    assert.equal(cores[0].label, '忌口')

    // 再次尝试写入工具边界/自带设定/低置信度 -> 全拦截
    engine.llmCall = async () => JSON.stringify({
      memories: [],
      core_updates: [
        { category: 'life_fact', label: '能力边界', content: '大肥鱼看不到自己头像，可用 dafeiyu_sticker 工具收藏图片', confidence: 0.98 },
        { category: 'owner_preference', label: '随口偏好', content: '今天想喝奶茶', confidence: 0.6 },
      ],
      important_dates: [],
      expressions: [],
    })
    store.appendTimeline({ target_qq: '100000001', role: 'user', content: '测试第二轮' })
    const cons2 = await engine.consolidateTimeline('100000001', { force: true })
    assert.equal(cons2.coreCount, 0)
    assert.equal(cons2.coreSkipped, 2)

    // 分页 API 验证：创建 15 条记忆，按 page_size=5 翻页与关键词检索
    for (let i = 1; i <= 15; i++) {
      store.addMemory({ target_qq: '100000001', kind: i <= 6 ? 'tieba' : 'fact', content: `分页测试记忆条目 #${i}` })
    }
    const life = new LifeEngine({ store })
    const api = createAdminApi({
      store,
      life,
      onebot: { status: () => ({ enabled: false, connected: false }) },
      proactive: { evaluateOnce: async () => ({ sent: false }) },
    })
    const callApi = async (urlPath) => {
      let code = 0, body = ''
      await api.handle(
        { method: 'GET', url: urlPath, headers: {}, socket: { remoteAddress: '127.0.0.1' } },
        { writeHead: s => { code = s }, end: b => { body = b } }
      )
      return { code, json: JSON.parse(body) }
    }
    const p1 = await callApi('/api/dafeiyu/v1/memories/list?kind=all&page=1&page_size=5')
    assert.equal(p1.code, 200)
    assert.equal(p1.json.items.length, 5)
    assert.equal(p1.json.total, 16)
    assert.equal(p1.json.total_pages, 4)

    const p2 = await callApi('/api/dafeiyu/v1/memories/list?kind=tieba&page=2&page_size=5')
    assert.equal(p2.json.total, 7)
    assert.equal(p2.json.items.length, 2)
    assert.equal(p2.json.page, 2)

    const searchRes = await callApi('/api/dafeiyu/v1/memories/list?kind=all&q=%E8%96%84%E8%8D%B7%E7%B3%96&page=1&page_size=5')
    assert.equal(searchRes.json.total, 1)
    assert.ok(searchRes.json.items[0].content.includes('薄荷糖'))

    store.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Local TTS engine, dafeiyu_voice tool & auto-voice probability pipeline', async () => {
  const dir = makeTempDir()
  try {
    const store = new DafeiyuStore(dir)
    store.updateSettings({
      onebot: { owner_qq: '100000001' },
      tts: {
        enabled: true,
        api_base: 'http://127.0.0.1:9880',
        allow_in_private: true,
        allow_in_group: true,
        auto_voice_enabled: true,
        private_probability: 1.0,
        also_send_text: false,
        max_chars: 60,
        cooldown_seconds: 0,
      },
    })

    // 1. 文本清洗验证
    const cleaned = cleanTextForTts('主人晚上好呀😋‹split›快来看看 https://example.com **太棒啦**！', { maxChars: 60 })
    assert.ok(!cleaned.includes('😋'))
    assert.ok(!cleaned.includes('http'))
    assert.ok(!cleaned.includes('‹split›'))
    assert.ok(cleaned.includes('主人晚上好呀'))

    // 2. 构造合法 RIFF WAV 假响应验证 TtsEngine（写入可听样本值通过静音检测）
    const fakePcm = Buffer.alloc(64040)
    for (let i = 40; i < fakePcm.length; i += 2) fakePcm.writeInt16LE(i % 4 === 0 ? 4000 : -4000, i)
    const fakeWav = Buffer.concat([Buffer.from('RIFF'), fakePcm])
    let synthCalls = 0
    const ttsEngine = new TtsEngine({
      store,
      fetcher: async (url) => {
        if (String(url).endsWith('/health')) {
          return { ok: true, json: async () => ({ status: 'ok', sample_rate: 32000 }) }
        }
        synthCalls++
        return { ok: true, arrayBuffer: async () => fakeWav.buffer.slice(fakeWav.byteOffset, fakeWav.byteOffset + fakeWav.byteLength) }
      },
    })

    const h = await ttsEngine.health({ force: true })
    assert.equal(h.ok, true)
    assert.equal(h.sample_rate, 32000)

    const synth = await ttsEngine.synthesize('主人早安呀！')
    assert.equal(synth.ok, true)
    assert.equal(synth.durationSec, 1)

    // 3. 验证 dafeiyu_voice 工具主动发语音（私聊触发 speaking=0 状态 + 通知 pipeline 防重复）
    const tools = new Map()
    const inputStatusCalls = []
    const voiceSent = []
    let manualVoiceNoted = 0
    const life = new LifeEngine({ store })
    const bridge = new DshCompanionBridge({
      ctx: {
        systemPrompt: { section() {}, context() {} },
        tools: { register(spec) { tools.set(spec.name, spec.execute) } },
        on() {},
      },
      store,
      life,
      ttsEngine,
      onebot: { setInputStatus: (uid, ev) => inputStatusCalls.push({ uid, ev }) },
      onManualVoiceSent: () => { manualVoiceNoted++ },
      sendVoice: async (target, bytes) => { voiceSent.push({ target, len: bytes.length }) },
    })
    bridge.install()

    const execVoice = tools.get('dafeiyu_voice')
    assert.ok(typeof execVoice === 'function', '应注册 dafeiyu_voice 工具')
    const vRes = await execVoice(
      { text: '主人今天辛苦啦，早点休息哦' },
      { agent: { session: { id: 'dafeiyu-qq-private-100000001' } } }
    )
    assert.equal(vRes.ok, true)
    assert.equal(vRes.sent, true)
    assert.equal(voiceSent.length, 1)
    assert.equal(manualVoiceNoted, 1)
    assert.ok(inputStatusCalls.some(c => c.ev === 0), '发语音前应触发「对方正在说话」(event_type=0)')

    // 4. 验证自动概率转语音（若本轮模型已手动调过 dafeiyu_voice 则跳过；否则自动合成发送）
    const fakeOnebot = new EventEmitter()
    fakeOnebot.records = []
    fakeOnebot.sendPrivateRecord = async (uid, buf) => { fakeOnebot.records.push({ uid, len: buf.length }); return { message_id: 'v1' } }
    fakeOnebot.sendPrivateText = async () => ({ message_id: 't1' })
    const pipe = new PrivateChatPipeline({
      store,
      life,
      onebot: fakeOnebot,
      ttsEngine,
      sendToModel: async () => '',
      proactive: { noteUserActivity() {} },
    })
    const tStart = Date.now()
    pipe.noteManualVoiceSent('private', '100000001', '已经说过啦')
    const skipped = await pipe.maybeSendAutoVoice({ targetType: 'private', targetId: '100000001', replyText: '晚安', turnStartedAt: tStart })
    assert.equal(skipped.sent, false)
    assert.equal(skipped.reason, 'manual_already_sent')

    // 纯 emoji/标点分段仍跳过语音，避免空读
    const emojiOnlySkipped = await pipe.maybeSendAutoVoice({
      targetType: 'private',
      targetId: '99999',
      replyText: '？？？\n😡😡😡',
      rawReplyText: '？？？‹split›😡😡😡',
      turnStartedAt: tStart,
    })
    assert.equal(emojiOnlySkipped.sent, false)
    assert.equal(emojiOnlySkipped.reason, 'length_skip')

    // 正常多气泡 ‹split› 回复允许参与语音概率兜底，自然拼接为一条带停顿语音
    const splitVoiceRes = await pipe.maybeSendAutoVoice({
      targetType: 'private',
      targetId: '99999',
      replyText: '第一句\n第二句\n😡😡😡',
      rawReplyText: '第一句‹split›第二句‹split›😡😡😡',
      turnStartedAt: tStart,
    })
    assert.equal(splitVoiceRes.sent, true)
    assert.equal(splitVoiceRes.cleanText, '第一句，第二句')
    assert.equal(fakeOnebot.records.length, 1)
    assert.ok(synthCalls >= 3)

    store.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Proactive group warming: idle check, unanswered air-guard breaker, cooldown & private quota isolation', async () => {
  const dir = makeTempDir()
  try {
    let fakeNow = new Date('2026-12-19T15:00:00+08:00').getTime()
    const store = new DafeiyuStore(dir, { now: () => fakeNow })
    store.updateSettings({
      enabled: true,
      onebot: { enabled: true, group_enabled: true, allowed_group_qqs: ['200000001', '200000002'] },
      proactive: {
        enabled: true,
        group_warm_enabled: true,
        group_warm_idle_minutes: 60,
        group_warm_cooldown_minutes: 90,
        group_warm_daily_limit: 2,
        group_warm_max_unanswered: 1,
      },
      chat: { segment_gap_ms: 0 },
    })

    const life = new LifeEngine({ store, now: () => fakeNow })
    const sentGroupMsgs = []
    const warmNoted = []
    const fakeOnebot = {
      connected: true,
      async sendGroupText(gid, text) {
        sentGroupMsgs.push({ gid, text })
        return { message_id: `gm-${sentGroupMsgs.length}` }
      },
    }
    const proactive = new ProactiveEngine({
      store,
      life,
      onebot: fakeOnebot,
      sendToModel: async () => '私聊测试',
      sendGroupToModel: async ({ groupId, isProactiveWarm }) => {
        assert.equal(isProactiveWarm, true)
        return `群 ${groupId} 的大家下午好呀，都在摸鱼吗`
      },
      onGroupWarmSent: (gid, ids, text) => warmNoted.push({ gid, ids, text }),
      now: () => fakeNow,
    })

    // 1. 两个群都刚聊过天（30 分钟前），不冷场 -> 跳过
    fakeNow -= 30 * 60000
    store.appendGroupPublicEvent({ group_id: '200000001', speaker: '群友A', text: '刚才吃午饭了' })
    store.appendGroupPublicEvent({ group_id: '200000002', speaker: '群友B', text: '下午好' })
    fakeNow += 30 * 60000
    const rActive = await proactive.evaluateGroupWarmOnce({ manual: false })
    assert.equal(rActive.sent, false, '活跃群不应暖群')

    // 2. 群 200000001 锁定关闭 LLM；再过 40 分钟（距上次发言 70 分钟 >= 60 分钟）-> 暖群 200000002
    store.setGroupLlmBlocked('200000001', true, '100000001')
    fakeNow += 40 * 60000
    const rWarm1 = await proactive.evaluateGroupWarmOnce({ manual: false })
    assert.equal(rWarm1.sent, true)
    assert.equal(rWarm1.group_id, '200000002')
    assert.equal(sentGroupMsgs.length, 1)
    assert.equal(warmNoted.length, 1)
    assert.equal(store.countProactiveToday(), 0, '暖群绝不占用私聊主动配额')
    assert.equal(store.countGroupWarmToday('200000002'), 1)

    // 3. 再过 120 分钟（超过冷却与冷场时长），但群里没人理她 -> 触发防自言自语熔断
    fakeNow += 120 * 60000
    const rUnanswered = await proactive.evaluateGroupWarmOnce({ manual: false })
    assert.equal(rUnanswered.sent, false, '上次暖群无人回应，必须闭嘴防自言自语')
    assert.match(rUnanswered.reason, /无人回应|熔断/)

    // 4. 群友说话后打破无人回应，再安静 70 分钟 -> 可以再次暖群
    store.appendGroupPublicEvent({ group_id: '200000002', speaker: '群友B', text: '哈哈在摸鱼呢' })
    fakeNow += 70 * 60000
    const rWarm2 = await proactive.evaluateGroupWarmOnce({ manual: false })
    assert.equal(rWarm2.sent, true)
    assert.equal(store.countGroupWarmToday('200000002'), 2)

    // 5. 次日熔断按自然日重置：昨天最后一条是小鲸鱼且没人回，今天冷场足够久仍可重新暖一次
    fakeNow = new Date('2026-12-20T10:00:00+08:00').getTime()
    const rNextDay = await proactive.evaluateGroupWarmOnce({ manual: false })
    assert.equal(rNextDay.sent, true, '跨天后无人回应的熔断应重置，不能永久锁死')
    assert.equal(rNextDay.group_id, '200000002')
    assert.equal(store.countGroupWarmToday('200000002'), 1)

    // 6. 夜间睡眠时段即使刚被主人私聊叫醒（sleep_stage='awake'），也不得主动暖群；且公开群聊动态上下文与暖群提示不得泄露私聊吵醒状态，并必须带时间戳
    fakeNow = new Date('2026-12-20T23:36:00+08:00').getTime()
    store.updateLifeState({
      sleep_stage: 'awake',
      last_wake_at: fakeNow - 10 * 60000,
      current_activity: '睡梦中被主人消息吵醒，迷迷糊糊揉眼睛',
    })
    assert.ok(life.buildDynamicContext('100000001').includes('睡梦中被主人消息吵醒'), '私聊动态上下文应保留被主人叫醒状态')
    assert.ok(!life.buildDynamicContext('').includes('主人'), '群聊公开动态上下文绝不能泄露被主人叫醒状态')
    assert.ok(!life.buildDynamicContext('').includes('吵醒'), '群聊公开动态上下文绝不能泄露私聊吵醒状态')

    const rNightBlock = await proactive.evaluateGroupWarmOnce({ manual: false })
    assert.equal(rNightBlock.sent, false, '夜间睡眠时段即使被主人私聊叫醒，也不应主动暖群')
    assert.match(rNightBlock.reason, /睡眠时段/)

    // 手动触发暖群时检查：带时间戳（如 "小时前" / HH:MM）且不含私聊吵醒词
    let capturedPrompt = ''
    let capturedRecent = ''
    const proactiveInspect = new ProactiveEngine({
      store,
      life,
      onebot: fakeOnebot,
      sendToModel: async () => '',
      sendGroupToModel: async ({ text, recentContext }) => {
        capturedPrompt = text
        capturedRecent = recentContext
        return '大家晚上好呀'
      },
      now: () => fakeNow,
    })
    fakeNow -= 2 * 3600000
    store.appendGroupPublicEvent({ group_id: '200000002', speaker: '群友C', text: '平安夜六条' })
    fakeNow += 2 * 3600000
    const rInspect = await proactiveInspect.evaluateGroupWarmOnce({ manual: true, groupId: '200000002' })
    assert.equal(rInspect.sent, true)
    assert.ok(!capturedPrompt.includes('睡梦中被主人消息吵醒'), '暖群提示词绝不能注入私聊被吵醒状态')
    assert.match(capturedRecent, /\[21:36 · 2小时前\] 群友C：平安夜六条/, '群内历史上下文必须带北京时间与相对时差')

    store.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Tieba sub-reply resolves real parent main floor (prevents ghost sub-sub-replies) & caps same-thread inbox loops', async () => {
  const dir = makeTempDir()
  try {
    const store = new DafeiyuStore(dir)
    store.setTiebaCookie('BDUSS=test_bduss_123456; STOKEN=test_stoken')
    store.updateSettings({
      tieba: {
        enabled: true,
        bars: ['大肥鱼'],
        autonomous_reply_bars: ['大肥鱼'],
        permissions: { reply: true, sub_reply: true, inbox_monitor: true },
        limits: { hourly_write_limit: 20, min_write_interval_seconds: 0, max_inbox_replies_per_thread: 2 },
      },
    })

    const submitted = []
    const fakeFetch = async (url, opts) => {
      if (String(url).includes('/mo/q/newmoindex')) {
        return { ok: true, json: async () => ({ data: { is_login: true, user: { is_login: true, id: '777', name_show: '二六型大肥鱼' }, itb_tbs: 'tbs123', like_forum: [{ forum_name: '大肥鱼', forum_id: '88888' }] } }) }
      }
      if (String(url).includes('/dc/common/tbs')) {
        return { ok: true, json: async () => ({ is_login: 1, tbs: 'tbs123' }) }
      }
      if (String(url).includes('/f/commit/post/add')) {
        const params = Object.fromEntries(new URLSearchParams(String(opts?.body || '')))
        submitted.push(params)
        return { ok: true, text: async () => JSON.stringify({ err_code: 0, data: { pid: '' } }) }
      }
      return { ok: true, text: async () => '{}' }
    }

    let fakeNow = Date.now()
    const tieba = new TiebaReader({ store, fetcher: fakeFetch, now: () => fakeNow })
    tieba.forumIdCache.set('大肥鱼', '88888')
    tieba.readThread = async () => ({
      bar: '大肥鱼',
      forum_id: '88888',
      thread_id: '11310973564',
      title: '怎么更好的养鱼啊',
      posts: [
        { floor: 1, post_id: '154270240966', author: '鱼丸知青', author_uid: '101', text: '主楼' },
        { floor: 13, post_id: '154271631749', author: '二六型大肥鱼', author_uid: '777', text: '我发的13楼' },
      ],
    })

    // 1. 楼中楼通知：post_id 是子回复 spid(154271739810)，quote_pid 是真正 13 楼主楼层(154271631749)
    const r1 = await tieba.replyThread({
      bar: '大肥鱼',
      thread_id: '11310973564',
      post_id: '154271739810',
      quote_pid: '154271631749',
      is_floor: true,
      body: '先写一段试试水',
      reply_to: '鱼丸知青',
      mode: 'go',
    })
    assert.equal(r1.status, 'confirmed')
    assert.equal(submitted[0].quote_id, '154271631749', 'quote_id 必须是真实主楼层 13 楼，绝不能是子回复 spid')
    assert.equal(submitted[0].repostid, '154271631749')
    assert.equal(submitted[0].floor_num, '13')
    assert.ok(submitted[0].content.startsWith('回复 鱼丸知青 :'), '楼中楼应带上「回复 吧友 :」前缀')
    assert.equal(r1.post_id, '154271631749', '返回的可跳转锚点应指向真实可见主楼层')

    // 2. 即使上游发来幽灵多层子楼（post_id 和 quote_pid 都不是主楼层），也自动捞回自己真实的 13 楼主楼层
    fakeNow += 180000
    const r2 = await tieba.replyThread({
      bar: '大肥鱼',
      thread_id: '11310973564',
      post_id: '154272017224',
      quote_pid: '154271978196',
      is_floor: true,
      body: '别往我身上套',
      reply_to: '鱼丸知青',
      mode: 'go',
    })
    assert.equal(r2.status, 'confirmed')
    assert.equal(submitted[1].quote_id, '154271631749', '幽灵子楼应自动修正捞回真实 13 楼')

    // 3. 同一帖子 24h 内已回 2 次（达到 max_inbox_replies_per_thread=2），第 3 条收件箱通知应直接跳过防死循环
    store.markTiebaInboxSeen({
      reply_key: '11310973564:154272999999',
      bar: '大肥鱼',
      thread_id: '11310973564',
      post_id: '154272999999',
      quote_pid: '154271631749',
      is_floor: 1,
      author_name: '鱼丸知青',
      content: '继续无限套娃测试',
      handled: 0,
    })
    const life = new LifeEngine({ store, now: () => fakeNow })
    const proactive = new ProactiveEngine({
      store,
      life,
      tieba,
      onebot: { connected: false },
      llmCall: async () => '不应该触发回复',
      now: () => fakeNow,
    })
    const r3 = await proactive.replyUnhandledInboxOnce()
    assert.equal(r3.ok, false, '达到单帖 24h 跟进上限后应停止继续回复防双 AI 死循环')
    assert.equal(store.listUnhandledTiebaInbox(5).length, 0, '超限通知应标记 handled=1')

    store.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Proactive private & group warm unify model-first voice/sticker & probability fallbacks (incl. voice-only)', async () => {
  const dir = makeTempDir()
  try {
    let fakeNow = new Date('2026-12-20T09:30:00+08:00').getTime()
    const store = new DafeiyuStore(dir, { now: () => fakeNow })
    store.updateSettings({
      enabled: true,
      onebot: { enabled: true, owner_qq: '100000001', group_enabled: true, allowed_group_qqs: ['200000002'] },
      proactive: { enabled: true, group_warm_enabled: true, daily_limit: 5, min_interval_minutes: 0 },
      tts: { enabled: true, auto_voice_enabled: true, private_probability: 1.0, group_probability: 1.0, also_send_text: false, cooldown_seconds: 0 },
      chat: { segment_gap_ms: 0 },
    })

    const life = new LifeEngine({ store, now: () => fakeNow })
    const privTexts = []
    const grpTexts = []
    const voiceCalls = []
    const stickerCalls = []
    let manualVoiceMap = new Map()

    const proactive = new ProactiveEngine({
      store,
      life,
      onebot: {
        connected: true,
        async sendPrivateText(qq, t) { privTexts.push({ qq, t }) },
        async sendGroupText(gid, t) { grpTexts.push({ gid, t }); return { message_id: 'g1' } },
      },
      sendToModel: async () => '早安呀主人，今天天气真好！',
      sendGroupToModel: async () => '',
      getManualVoiceSince: (type, id, since) => {
        const rec = manualVoiceMap.get(`${type}:${id}`)
        return rec && rec.at >= since ? rec : null
      },
      maybeSendAutoVoice: async opts => {
        voiceCalls.push(opts)
        return { sent: true }
      },
      maybeSendAutoSticker: async opts => {
        stickerCalls.push(opts)
        return { sent: true }
      },
      onGroupWarmSent: async (gid, ids, text, startedAt) => {
        stickerCalls.push({ targetType: 'group', targetId: gid, replyText: text, turnStartedAt: startedAt })
      },
      now: () => fakeNow,
    })

    // 1. 私聊主动联系：未主动发语音 -> 走自动语音兜底（also_send_text=false 跳过文字）+ 表情包兜底
    const rPriv = await proactive.evaluateOnce({ manual: true, targetQq: '100000001' })
    assert.equal(rPriv.sent, true)
    assert.equal(rPriv.voice_sent, true)
    assert.equal(privTexts.length, 0, '自动转语音且 also_send_text=false 时不应再重复发文字')
    assert.equal(voiceCalls.length, 1)
    assert.equal(stickerCalls.length, 1)

    // 2. 私聊主动联系：模型自己调了 dafeiyu_voice 且没返回文字 -> 应标 confirmed (voice_only: true) 而非 skipped
    proactive.sendToModel = async () => {
      manualVoiceMap.set('private:100000001', { at: fakeNow, text: '我用语音喊你起床啦' })
      return ''
    }
    const rPrivVoiceOnly = await proactive._deliverProactive({
      qq: '100000001',
      kind: 'idle_chat',
      dedupe_key: 'test-voice-only-1',
      prompt_hint: '测试纯语音主动联系',
      settings: store.getSettings(),
    })
    assert.equal(rPrivVoiceOnly.sent, true)
    assert.equal(rPrivVoiceOnly.voice_only, true)
    assert.equal(stickerCalls.length, 2)

    // 3. 群聊主动暖群：模型自己调了 dafeiyu_voice 且没返回文字 -> 应标 confirmed (voice_only: true) + 触发暖群回调
    proactive.sendGroupToModel = async () => {
      manualVoiceMap.set('group:200000002', { at: fakeNow, text: '大家中午吃啥呀' })
      return ''
    }
    const rGrpVoiceOnly = await proactive.evaluateGroupWarmOnce({ manual: true, groupId: '200000002' })
    assert.equal(rGrpVoiceOnly.sent, true)
    assert.equal(rGrpVoiceOnly.voice_only, true)
    assert.equal(grpTexts.length, 0)
    assert.equal(stickerCalls.length, 3)

    store.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Pre-tool visible text preservation (before dafeiyu_voice/sticker) & trailing-emoji rhythm nudge', async () => {
  const dir = makeTempDir()
  try {
    // 1. 验证 extractAssistantText 不吞掉调用 dafeiyu_voice 前的可见文字
    const ev1 = {
      type: 'assistant/message',
      data: {
        message: {
          content: [
            { type: 'text', text: '行吧，看在你这么会夸的份上😳' },
            { type: 'tool-call', name: 'dafeiyu_voice', arguments: { text: '哼，多说两句' } },
          ],
        },
      },
    }
    const ev2 = {
      type: 'assistant/message',
      data: { message: { content: [{ type: 'text', text: '说好了啊' }] } },
    }
    const combined = extractAssistantText([ev1, ev2])
    assert.ok(combined.includes('行吧，看在你这么会夸的份上😳'), '不应吞掉语音工具调用前的可见文字')
    assert.ok(combined.includes('说好了啊'))

    // 若 ev1 已通过 onPreToolText 提前按序发出，turn/end 时只返回 ev2，不重复发
    const emitted = new Set([ev1])
    assert.equal(extractAssistantText([ev1, ev2], emitted), '说好了啊')

    // 2. 验证句末 emoji 惯性自检纠偏
    const store = new DafeiyuStore(dir)
    const life = new LifeEngine({ store })
    const bridge = new DshCompanionBridge({ ctx: { systemPrompt: {}, tools: {}, on() {} }, store, life })

    store.appendTimeline({ target_qq: '100000001', role: 'assistant', content: '哼，听听就行😋' })
    store.appendTimeline({ target_qq: '100000001', role: 'assistant', content: '别这么盯着我嘛😳' })
    const hintOn = bridge._buildEmojiRhythmHint('100000001')
    assert.ok(hintOn.includes('别拿 emoji 当句号'), '连续句末 emoji 时应触发临场节奏纠偏')

    // 改为纯文字或句首 emoji 后，提醒自动消失
    store.appendTimeline({ target_qq: '100000001', role: 'assistant', content: '说好了啊' })
    store.appendTimeline({ target_qq: '100000001', role: 'assistant', content: '😂笑死，真的假的' })
    const hintOff = bridge._buildEmojiRhythmHint('100000001')
    assert.equal(hintOff, '', '打破句末 emoji 惯性后不应再持续唠叨')

    store.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Companion session tool allowlist keeps only companion/file/web/image tools', () => {
  const mine = ['dafeiyu_diary', 'dafeiyu_voice', 'dafeiyu_tieba']
  const kept = selectCompanionSessionTools([
    'ask_user_question', 'context_lens_code', 'purge_apply', 'todo_write',
    'time_machine_diff', 'workbuddy_draw_video',
    ...mine,
    'read', 'read_image', 'web_search', 'web_fetch', 'workbuddy_draw_image',
  ])
  assert.deepEqual([...kept].sort(), [...mine, 'read', 'read_image', 'web_search', 'web_fetch'].sort())
  assert.ok(!kept.includes('workbuddy_draw_video'))
  assert.ok(!kept.includes('workbuddy_draw_image'))
  assert.ok(!kept.includes('purge_apply'))
  assert.ok(!kept.includes('time_machine_diff'))
})

test('Dafeiyu compaction: clean transcript, settings bounds & range selection', () => {
  assert.equal(isDafeiyuCompanionSession('dafeiyu-qq-private-1'), true)
  assert.equal(isDafeiyuCompanionSession('session-other'), false)
  const s = sanitizeCompactionSettings({ enabled: false, thresholdRatio: 9, retainTokens: -1, maxTokens: 999999 })
  assert.equal(s.enabled, false)
  assert.equal(s.thresholdRatio, 0.8)
  assert.equal(s.retainTokens, 1000)
  assert.equal(s.maxTokens, 16384)
  assert.equal(DEFAULT_COMPACTION_SETTINGS.thresholdRatio, 0.12)

  const tr = buildCompactionTranscript([
    { role: 'system', content: [{ type: 'text', text: '【角色设定 · 小鲸鱼】绝不进入摘要' }] },
    { role: 'user', content: [{ type: 'text', text: '<system-reminder>runtime snapshot</system-reminder>' }] },
    { role: 'user', content: [{ type: 'text', text: '今天吃啥' }] },
    { role: 'assistant', content: [{ type: 'reasoning', text: '内心思考不要' }, { type: 'text', text: '吃面吧' }, { type: 'tool-call', name: 'dafeiyu_life', arguments: { operation: 'status' } }] },
    { role: 'tool', content: [{ type: 'text', text: '{"ok":true}' }] },
    { role: 'user', content: [{ type: 'text', text: 'This is an automatically generated checkpoint\n<compacted-summary>旧摘要内容</compacted-summary>' }] },
  ])
  assert.ok(tr.includes('今天吃啥') && tr.includes('吃面吧') && tr.includes('dafeiyu_life'))
  assert.ok(tr.includes('旧摘要内容'))
  assert.ok(!tr.includes('角色设定') && !tr.includes('runtime snapshot') && !tr.includes('内心思考'))
  const prompt = buildSummaryPrompt(tr)
  assert.ok(prompt.includes('不是聊天里的任何角色') || prompt.includes('不要扮演'))
  assert.ok(!prompt.includes('【角色设定 · 小鲸鱼】'))

  const nodes = [1, 2, 3, 4].map(seq => ({ seq, tokens: seq === 1 ? 1000 : 3000 }))
  const session = { surface: { nodes: [1, 2, 3, 4] }, eventAt: seq => seq === 1 ? { type: 'system/message' } : { type: 'user/message' } }
  const range = selectCompactRange(session, { nodes }, 4000)
  assert.deepEqual(range, { start: 2, end: 2 })
})

test('Admin API readJsonBody preserves multi-byte UTF-8 characters split across TCP chunks', async () => {
  const dir = makeTempDir()
  try {
    const store = new DafeiyuStore(dir)
    const life = new LifeEngine({ store })
    const api = createAdminApi({
      store,
      life,
      onebot: { status: () => ({ enabled: false, connected: false }) },
      proactive: { evaluateOnce: async () => ({ sent: false }) },
    })

    const persona = '上下文、显存、采样——正常聊技术时随便用；不无条件附和认同讨好，不必担心对方感受，先判断这事需要什么反应再开口😳'.repeat(60)
    const payload = Buffer.from(JSON.stringify({ persona }), 'utf8')
    // 故意在多字节汉字中间按 7 字节切块，复现 TCP 分片劈开 UTF-8 字符
    const slicedChunks = []
    for (let i = 0; i < payload.length; i += 7) {
      slicedChunks.push(payload.subarray(i, i + 7))
    }
    const fakeReq = {
      method: 'POST',
      url: '/api/dafeiyu/v1/settings',
      headers: {},
      socket: { remoteAddress: '127.0.0.1' },
      async *[Symbol.asyncIterator]() {
        for (const c of slicedChunks) yield c
      },
    }
    let statusCode = 0
    let respBody = ''
    await api.handle(fakeReq, {
      writeHead: s => { statusCode = s },
      end: b => { respBody = b },
    })
    assert.equal(statusCode, 200)
    const saved = store.getSettings().persona
    assert.equal(saved, persona, '跨 chunk 边界的中文与 Emoji 保存后必须 100% 完整无乱码')
    assert.ok(!saved.includes('\uFFFD'))
    store.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Tieba per-thread auto-reply cap counts top-level replies with empty post_id', () => {
  const dir = makeTempDir()
  try {
    const store = new DafeiyuStore(dir)
    store.createTiebaOutbox({ kind: 'tieba.reply', bar: '大肥鱼', thread_id: '11315218591', post_id: '', body: '一', status: 'confirmed' })
    store.createTiebaOutbox({ kind: 'tieba.reply', bar: '大肥鱼', thread_id: '11315218591', post_id: '154278360455', body: '二', status: 'confirmed' })
    assert.equal(store.countRecentTiebaInboxRepliesInThread('11315218591', 24), 2, '空 post_id 的主楼新回帖也必须计入同帖上限')
    store.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Phone control: tool registration and owner-private on-demand gating', async () => {
  const dir = makeTempDir()
  let store = null
  let bridge = null
  try {
    store = new DafeiyuStore(dir)
    store.updateSettings({ onebot: { owner_qq: '100000001' } })
    const memoryEngine = new MemoryEngine({ store })
    const registered = new Map()
    const fakeCtx = {
      systemPrompt: { section() {}, context() {} },
      tools: { register(spec, opts) { registered.set(spec.name, { spec, when: opts.when }) } },
      on() {},
    }
    const calls = []
    const fakePhoneController = {
      async executeAction(args) { calls.push(args); return { ok: true, action: args.action } },
    }
    bridge = new DshCompanionBridge({ ctx: fakeCtx, store, life: new LifeEngine({ store }), memoryEngine, phoneController: fakePhoneController })
    bridge.install()
    const tool = registered.get('dafeiyu_phone')
    assert.ok(tool, 'dafeiyu_phone 必须在 install 时注册，而不是藏在 runGroupTurn 的不可达代码里')
    const owner = { session: { id: 'dafeiyu-qq-private-100000001' } }
    const stranger = { session: { id: 'dafeiyu-qq-private-222222222' } }
    const group = { session: { id: 'dafeiyu-qq-group-88888888' } }

    assert.equal(store.getSettings().phone.enabled, false, '手机操控默认关闭')
    memoryEngine.rememberLastQuery('100000001', '帮我打开微信')
    assert.equal(tool.when({ agent: owner }), false, '功能开关关闭时不挂载')
    store.updateSettings({ phone: { enabled: true } })
    assert.equal(tool.when({ agent: owner }), true, '主人私聊命中手机/应用关键词时按需挂载')
    assert.equal(tool.when({ agent: stranger }), false, '非主人私聊绝不挂载')
    assert.equal(tool.when({ agent: group }), false, '群聊绝不挂载')
    memoryEngine.rememberLastQuery('100000001', '晚上吃啥呀')
    assert.equal(tool.when({ agent: owner }), false, '普通闲聊不挂载以防人格稀释')
    store.updateSettings({ phone: { always_mount: true } })
    assert.equal(tool.when({ agent: owner }), true, '常驻开关开启后主人私聊始终挂载')
    const result = await tool.spec.execute({ action: 'wake' }, { agent: owner })
    assert.equal(result.ok, true)
    assert.equal(calls.length, 1)
    assert.equal(calls[0].action, 'wake')
  } finally {
    try { await bridge?.dispose() } catch {}
    try { store?.close() } catch {}
    rmSync(dir, { recursive: true, force: true })
  }
})

test('PhoneController: disabled by default, safety blocks, argv wiring and rate limit', async () => {
  const dir = makeTempDir()
  let store = null
  try {
    store = new DafeiyuStore(dir)
    let now = 100000
    const calls = []
    const fakeExec = async (file, args, opts) => {
      calls.push({ file, args, timeout: opts?.timeout })
      if (args[0] === 'devices') return { stdout: 'List of devices attached\n127.0.0.1:5555\tdevice\n', stderr: '' }
      return { stdout: '', stderr: '' }
    }
    const phone = new PhoneController({ store, execFileFn: fakeExec, now: () => now, logger: { warn() {} } })

    const off = await phone.executeAction({ action: 'wake' })
    assert.equal(off.ok, false)
    assert.match(off.reason, /未开启/)
    assert.equal(calls.length, 0, '未开启时绝不能调用 adb')

    store.updateSettings({ phone: { enabled: true, max_actions_per_minute: 5 } })
    const sensitive = await phone.executeAction({ action: 'open_app', app: '支付宝' })
    assert.equal(sensitive.ok, false)
    assert.match(sensitive.reason, /敏感应用/)
    assert.equal(calls.length, 0, '敏感应用在调用 adb 前即被拦截')

    const opened = await phone.executeAction({ action: 'open_app', app: '微信' })
    assert.equal(opened.ok, true)
    assert.equal(opened.package, 'com.tencent.mm')
    assert.ok(calls.some(c => c.file === 'adb' && c.args.includes('127.0.0.1:5555') && c.args.includes('monkey') && c.args.includes('-p') && c.args.includes('com.tencent.mm')))

    const riskyTap = await phone.executeAction({ action: 'tap', x: 100, y: 200, text: '确认支付' })
    assert.equal(riskyTap.ok, false)
    assert.match(riskyTap.reason, /高风险/)
    assert.ok(!calls.some(c => c.args.includes('tap')), '高风险点击不得下发到设备')

    store.updateSettings({ phone: { max_actions_per_minute: 1 } })
    now += 61000
    const input = await phone.executeAction({ action: 'input_text', text: 'hello world' })
    assert.equal(input.ok, true)
    const inputCall = calls.find(c => c.args.includes('input'))
    assert.deepEqual(inputCall.args.slice(-4), ['shell', 'input', 'text', 'hello%sworld'])
    const limited = await phone.executeAction({ action: 'wake' })
    assert.equal(limited.ok, false)
    assert.match(limited.reason, /频率已达/)
    assert.equal(phone.getStatusSummary().enabled, true)

    const elements = parseUiHierarchyXml('<node text="微信" class="android.widget.Button" clickable="true" bounds="[0,0][100,200]" /><node text="" class="android.widget.EditText" bounds="[20,220][400,300]" />')
    assert.equal(elements.length, 2)
    assert.equal(elements[0].x, 50)
    assert.equal(elements[1].editable, true)
  } finally {
    try { store?.close() } catch {}
    rmSync(dir, { recursive: true, force: true })
  }
})

test('PhoneController: observe and tap return strict lossless JSON without undefined properties', async () => {
  const dir = makeTempDir()
  let store = null
  const assertLossless = (value, where = 'result') => {
    if (value === null) return
    if (['string', 'boolean'].includes(typeof value)) return
    if (typeof value === 'number') {
      assert.ok(Number.isFinite(value), `${where} 不能包含 NaN/Infinity`)
      return
    }
    if (Array.isArray(value)) {
      value.forEach((item, i) => assertLossless(item, `${where}[${i}]`))
      return
    }
    assert.equal(typeof value, 'object', `${where} 必须是 JSON 可表示的值`)
    for (const [key, item] of Object.entries(value)) {
      assert.notEqual(item, undefined, `${where}.${key} 不能显式为 undefined`)
      assertLossless(item, `${where}.${key}`)
    }
  }
  try {
    store = new DafeiyuStore(dir)
    store.updateSettings({ phone: { enabled: true, adb_path: '/usr/bin/adb', serial: '172.28.0.1:5555' } })
    const xml = '<hierarchy><node text="微信" class="android.widget.TextView" clickable="true" bounds="[40,100][300,180]" /><node text="" class="android.widget.EditText" bounds="[40,300][1000,420]" /></hierarchy>'
    const fakeExec = async (_file, args) => {
      if (args[0] === 'version') return { stdout: 'Android Debug Bridge version 1.0.41\n', stderr: '' }
      if (args[0] === 'devices') return { stdout: 'List of devices attached\n172.28.0.1:5555\tdevice\n', stderr: '' }
      const joined = args.map(String).join(' ')
      if (args.includes('wm')) return { stdout: 'Physical size: 1440x3168\n', stderr: '' }
      if (joined.includes('dumpsys power')) return { stdout: 'mWakefulness=Awake\n', stderr: '' }
      if (joined.includes('dumpsys window')) return { stdout: 'mCurrentFocus=Window{123 u0 com.tencent.mm/.Launcher}\n', stderr: '' }
      if (args.includes('uiautomator')) return { stdout: 'UI hierchary dumped to: /sdcard/dafeiyu_ui.xml\n', stderr: '' }
      if (args.includes('cat')) return { stdout: xml, stderr: '' }
      if (args.includes('screencap')) return { stdout: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(128, 7)]), stderr: '' }
      return { stdout: '', stderr: '' }
    }
    const phone = new PhoneController({ store, execFileFn: fakeExec, logger: { warn() {} } })

    const plain = await phone.observe({ includeScreenshot: false })
    assert.equal(plain.ok, true)
    assert.equal(plain.elements_count, 2)
    assert.equal(Object.hasOwn(plain, 'ui_error'), false, '没有读屏错误时应省略 ui_error')
    assert.equal(Object.hasOwn(plain, 'screenshot_data_url'), false, '未请求截图时应省略 screenshot_data_url')
    assertLossless(plain, 'observe(no screenshot)')
    assert.deepEqual(JSON.parse(JSON.stringify(plain)), plain, 'JSON 往返后结果必须完全一致')

    const withShot = await phone.observe({ includeScreenshot: true })
    assert.equal(withShot.ok, true)
    assert.ok(withShot.screenshot_data_url.startsWith('data:image/png;base64,'))
    assert.equal(Object.hasOwn(withShot, 'ui_error'), false)
    assertLossless(withShot, 'observe(screenshot)')
    assert.deepEqual(JSON.parse(JSON.stringify(withShot)), withShot)

    const coordTap = await phone.executeAction({ action: 'tap', x: 123, y: 456 })
    assert.equal(coordTap.ok, true)
    assert.equal(Object.hasOwn(coordTap, 'label'), false, '纯坐标点击不应带 label: undefined')
    assertLossless(coordTap, 'tap(coords)')
    assert.deepEqual(JSON.parse(JSON.stringify(coordTap)), coordTap)

    const labelTap = await phone.executeAction({ action: 'tap', element_index: 1 })
    assert.equal(labelTap.ok, true)
    assert.equal(labelTap.label, '微信')
    assertLossless(labelTap, 'tap(element_index)')
  } finally {
    try { store?.close() } catch {}
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Proactive rhythm learning, adaptive morning/idle, private & group goodnight, [SILENCE] guard & evening quota reserve', async () => {
  const dir = makeTempDir()
  let store
  try {
    let fakeNow = new Date('2026-12-23T08:05:00+08:00').getTime()
    store = new DafeiyuStore(dir, { now: () => fakeNow })
    store.updateSettings({
      enabled: true,
      onebot: { enabled: true, owner_qq: '3351763568', group_enabled: true, allowed_group_qqs: ['601649385', '601649386'] },
      life: { sleep_hour: 23, wake_hour: 8, quiet_start_hour: 1, quiet_end_hour: 8 },
      proactive: {
        enabled: true,
        rhythm_adapt_enabled: true,
        morning_greeting_enabled: true,
        goodnight_enabled: true,
        group_goodnight_enabled: true,
        meal_share_enabled: false,
        idle_enabled: true,
        idle_chat_enabled: true,
        idle_after_minutes: 30,
        daily_limit: 2,
        evening_quota_reserve: 1,
        max_unanswered_private: 2,
        min_interval_minutes: 60,
      },
      chat: { segment_gap_ms: 0, goodnight_silence_enabled: true },
    })

    // 1. 灌入主人近 4 天真实晚睡晚起作息（约 10:00 起床，23:45~次日00:20 入睡）
    const samples = [
      '2026-12-19T10:10:00+08:00', '2026-12-19T14:20:00+08:00', '2026-12-19T23:40:00+08:00', '2026-12-20T00:20:00+08:00',
      '2026-12-20T09:50:00+08:00', '2026-12-20T15:10:00+08:00', '2026-12-20T23:50:00+08:00',
      '2026-12-21T10:20:00+08:00', '2026-12-21T22:30:00+08:00', '2026-12-21T23:35:00+08:00',
      '2026-12-22T09:40:00+08:00', '2026-12-22T15:00:00+08:00', '2026-12-22T23:45:00+08:00',
    ]
    for (const iso of samples) {
      const prev = fakeNow
      fakeNow = new Date(iso).getTime()
      store.appendTimeline({ target_qq: '3351763568', role: 'user', content: '日常聊天' })
      fakeNow = prev
    }

    const life = new LifeEngine({ store, now: () => fakeNow })
    const rh = life.getOwnerRhythm('3351763568')
    assert.equal(rh.has_enough_data, true)
    assert.ok(rh.typical_wake_min >= 570 && rh.typical_wake_min <= 630, `起床中位数应在 09:30~10:30 左右，实际=${rh.typical_wake_text}`)
    assert.ok(rh.typical_sleep_min >= 1400, `入睡中位数应受次日00:20折叠影响在 23:20 之后，实际=${rh.typical_sleep_text}`)
    assert.equal(rh.isOwnerSleepBand(8 * 60 + 5), true, '08:05 对 10:00 才起的主人来说仍在睡眠带内')
    assert.ok(rh.morning_window.start_min >= 540, `自适应早安不应 08:01 就机械轰炸，实际=${rh.morning_window.start_text}`)

    const sentPrivate = []
    const sentGroup = []
    const privateNoted = []
    let nextModelReply = '早安主人，太阳晒屁股啦'
    const fakeOnebot = {
      connected: true,
      async sendPrivateText(uid, text) { sentPrivate.push({ uid, text }); return { message_id: `pm-${sentPrivate.length}` } },
      async sendGroupText(gid, text) { sentGroup.push({ gid, text }); return { message_id: `gm-${sentGroup.length}` } },
    }
    const proactive = new ProactiveEngine({
      store,
      life,
      onebot: fakeOnebot,
      now: () => fakeNow,
      sendToModel: async () => nextModelReply,
      sendGroupToModel: async () => '困死啦先溜去睡咯，大家晚安捏',
      onPrivateProactiveSent: (qq, text, kind) => privateNoted.push({ qq, text, kind }),
    })
    proactive.lastUserActiveAt = fakeNow - 120 * 60000

    // 2. 08:05 处于主人睡眠带，不会发早安也不会发空闲搭话，连 tieba_share 也会被中央门控拦住
    const rEarly = await proactive.evaluateOnce({ manual: false })
    assert.equal(rEarly.sent, false, '08:05 应顺应主人晚起作息，不机械早安打扰')
    const rTiebaGate = proactive._canSendProactive(store.getSettings(), getCalendarInfo(fakeNow), { manual: false, kind: 'tieba_share', targetQq: '3351763568' })
    assert.equal(rTiebaGate.ok, false, '08:05 处于主人睡眠带，逛吧分享 tieba_share 也绝不能提前私聊打扰')
    assert.match(rTiebaGate.reason, /睡眠带/)

    // 3. 推进到自适应早安窗口内 -> 正常发出早安
    fakeNow = new Date('2026-12-23T00:00:00+08:00').getTime() + (rh.morning_window.start_min + 5) * 60000
    const rMorning = await proactive.evaluateOnce({ manual: false })
    assert.equal(rMorning.sent, true)
    assert.equal(rMorning.kind, 'morning')
    assert.equal(sentPrivate.length, 1)

    // 4. 下午 14:30：daily_limit=2 且 evening_quota_reserve=1，白天已用 1 条（早安），应为晚间预留剩余 1 条额度，不发白天 idle_chat
    fakeNow = new Date('2026-12-23T14:30:00+08:00').getTime()
    proactive.lastUserActiveAt = fakeNow - 90 * 60000
    const rReserve = await proactive.evaluateOnce({ manual: false })
    assert.equal(rReserve.sent, false, '18点前应为晚间黄金时段预留主动额度')

    // 5. 晚上 20:30 释放晚间额度，测试 [SILENCE] 拦截：模型返回 [SILENCE] 时绝不把字面量发给主人
    fakeNow = new Date('2026-12-23T20:30:00+08:00').getTime()
    nextModelReply = '[SILENCE]'
    const rSilence = await proactive.evaluateOnce({ manual: false })
    assert.equal(rSilence.sent, false)
    assert.equal(sentPrivate.length, 1, '[SILENCE] 绝不能被当成真实消息发到 QQ')

    // 6. 推进到自适应睡前晚安窗口：即使此时已超过 23:00（大肥鱼到点切 sleeping）且白天额度已满，私聊睡前晚安仍应顺利发出并置为 sleeping
    fakeNow = new Date('2026-12-23T00:00:00+08:00').getTime() + (rh.goodnight_window.start_min + 5) * 60000
    proactive.lastUserActiveAt = fakeNow - 20 * 60000
    life.tickLifeState()
    nextModelReply = '困啦我先钻被窝咯，主人也别熬太晚，晚安喵'
    const rGn = await proactive.evaluateOnce({ manual: false })
    assert.equal(rGn.sent, true)
    assert.equal(rGn.kind, 'goodnight')
    assert.equal(store.getLifeState().sleep_stage, 'sleeping', '发完私聊睡前晚安后应自然进入睡眠状态')
    assert.equal(privateNoted.at(-1)?.kind, 'goodnight', '应同步通知 chat-pipeline 以启用晚安收尾沉默')

    // 再次评估：今晚已道过晚安，绝不重复发送
    fakeNow += 10 * 60000
    const rGnDup = await proactive.evaluateOnce({ manual: false })
    assert.equal(rGnDup.sent, false)

    // 7. 群聊睡前晚安：601649385 今天有群友聊过天 -> 发晚安；601649386 今天没人说话 -> 不打扰死群；且绝不占用私聊配额
    const privCountBefore = store.countProactiveToday('2026-12-23')
    store.appendGroupPublicEvent({ group_id: '601649385', speaker: '群友甲', text: '晚上吃火锅真香' })
    const rGrpGn = await proactive.evaluateGroupGoodnightOnce({ manual: false })
    assert.equal(rGrpGn.sent, true)
    assert.equal(rGrpGn.kind, 'group_goodnight')
    assert.equal(rGrpGn.group_id, '601649385')
    assert.equal(sentGroup.length, 1)
    assert.equal(store.countProactiveToday('2026-12-23'), privCountBefore, '群聊睡前晚安绝不占用私聊主动配额')

    // 再次评估群晚安：601649385 今晚已道过晚安，601649386 今日无人聊 -> 跳过
    const rGrpGn2 = await proactive.evaluateGroupGoodnightOnce({ manual: false })
    assert.equal(rGrpGn2.sent, false)

    // 验证次日凌晨 00:15 若无历史数据也能安全分析
    const emptyRh = analyzeUserRhythm([], { now: fakeNow, settings: store.getSettings() })
    assert.equal(emptyRh.has_enough_data, false)
  } finally {
    try { store?.close() } catch {}
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Persona Lab: naturalness analyzer, full prompt preview, sandbox chat, A/B eval & snapshot backup/restore', async () => {
  const dir = makeTempDir()
  let store
  try {
    store = new DafeiyuStore(dir)
    store.updateSettings({
      onebot: { owner_qq: '3351763568' },
      role_name: '小鲸鱼',
    })
    const life = new LifeEngine({ store })
    const memEngine = new MemoryEngine({ store, delegateLearning: true })

    // 1. 纯规则自然度诊断：真人短句高分 vs AI 套话+动作戏低分
    const good = analyzeReplyQuality('咋了呀‹split›干啥了这么累')
    assert.ok(good.score >= 90, `自然短句应高分，实际=${good.score}`)
    assert.equal(good.segment_count, 2)
    assert.equal(good.banned_hits.length, 0)

    const bad = analyzeReplyQuality('（轻轻抱住你）我懂你，你已经很努力了，我接住了你的情绪。**总结如下**：1. 早点睡。😊')
    assert.ok(bad.score < 50, `AI套话+动作戏+Markdown 应低分，实际=${bad.score}`)
    assert.ok(bad.banned_hits.length >= 2)
    assert.ok(bad.format_hits.includes('含Markdown排版'))
    assert.ok(bad.format_hits.includes('含括号/星号动作戏'))

    // 2. 完整 Prompt 透视 + 沙盒对话 + A/B 评测（使用模拟 DSH llm.stream，绝不污染 timeline）
    const fakeCtx = {
      get: key => {
        if (key === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'mock', model: 'mock-chat' }) }
        if (key === 'llm') {
          return {
            async *stream(req) {
              for (const m of (req.messages || [])) {
                if (m.role === 'assistant') {
                  assert.equal(m.source?.kind, 'model', 'assistant 历史轮次必须带 source.kind=model 以兼容 workbuddy replayState')
                }
              }
              if (String(req.system || '').includes('AI 去味盲评')) {
                yield {
                  type: 'text-delta',
                  text: JSON.stringify({
                    items: [{ id: 's1', s1: 72, s2: 91, winner: '2', critique: '回复1用了客服安慰套话，回复2直接追问更像熟人' }],
                  }),
                }
                return
              }
              const isCandidate = String(req.system || '').includes('直接聊事，绝不当评委')
              const text = isCandidate
                ? '咋了呀‹split›干啥了这么累捏'
                : '我懂你，你已经很努力了，先抱抱你。早点休息哦。😊'
              yield { type: 'text-delta', text }
            },
          }
        }
        return undefined
      },
    }
    const bridge = new DshCompanionBridge({ ctx: fakeCtx, store, life, memoryEngine: memEngine })
    const api = createAdminApi({
      store,
      life,
      memoryEngine: memEngine,
      onebot: { status: () => ({ connected: false }) },
      proactive: {},
      bridge,
    })

    const invoke = async (method, path, body = null) => {
      let status = 200
      let payload = null
      await api.handle(
        { method, url: `/api/dafeiyu/v1${path}`, body: body ? JSON.stringify(body) : '', socket: { remoteAddress: '127.0.0.1' }, headers: {} },
        { writeHead: st => { status = st }, end: s => { payload = JSON.parse(s) }, writableEnded: false }
      )
      return { status, body: payload }
    }

    const meta = await invoke('GET', '/persona-lab/meta')
    assert.equal(meta.status, 200)
    assert.ok(meta.body.scenarios.length >= 11)
    assert.ok(meta.body.scenarios.some(s => s.scene === 'tieba'), '应内置贴吧鱼八股陷阱测试题')
    assert.ok(meta.body.candidate_template.includes('直接聊事，绝不当评委'))

    const preview = await invoke('POST', '/persona-lab/preview', { persona: NATURAL_CANDIDATE_PERSONA, scene: 'private', query: '今天好累' })
    assert.equal(preview.status, 200)
    assert.ok(preview.body.full_system_prompt.includes('直接聊事，绝不当评委'))
    assert.ok(preview.body.dynamic_chars > 20)

    const tiebaPreview = await invoke('POST', '/persona-lab/preview', { persona: NATURAL_CANDIDATE_PERSONA, scene: 'tieba', query: '贴吧测试' })
    assert.equal(tiebaPreview.status, 200)
    assert.equal(tiebaPreview.body.scene, 'tieba')
    assert.ok(tiebaPreview.body.full_system_prompt.includes('当前场景：公开贴吧'))

    const chatRes = await invoke('POST', '/persona-lab/chat', {
      persona: NATURAL_CANDIDATE_PERSONA,
      scene: 'private',
      messages: [
        { role: 'user', text: '在干嘛呢' },
        { role: 'assistant', text: '正瘫着呢' },
        { role: 'user', text: '今天好累啊' },
      ],
    })
    assert.equal(chatRes.status, 200)
    assert.equal(chatRes.body.ok, true)
    assert.equal(chatRes.body.segments.length, 2)
    assert.ok(chatRes.body.metrics.score >= 90)
    assert.equal(store.recentTimeline('3351763568', 10).length, 0, '沙盒试聊绝不能写入真实私聊时间线')

    const abRes = await invoke('POST', '/persona-lab/eval', {
      persona_a: store.getSettings().persona,
      persona_b: NATURAL_CANDIDATE_PERSONA,
      scenarios: [{ id: 's1', tag: '累了吐槽', scene: 'private', text: '今天好累' }],
      use_judge: true,
    })
    assert.equal(abRes.status, 200)
    assert.equal(abRes.body.count, 1)
    assert.equal(abRes.body.judge_used, true, '开启盲评后应返回 judge_used=true')
    assert.ok(abRes.body.rows[0].judge?.critique, '盲评应产出具体挑刺评语')
    assert.ok(abRes.body.summary_b.avg_score > abRes.body.summary_a.avg_score, '候选自然模板 B 得分应高于 AI 套话回复 A')

    // 3. 应用草稿自动备份 + 一键回滚
    const oldPersona = store.getSettings().persona
    const applyRes = await invoke('POST', '/persona-lab/apply', { persona: NATURAL_CANDIDATE_PERSONA })
    assert.equal(applyRes.status, 200)
    assert.equal(store.getSettings().persona, NATURAL_CANDIDATE_PERSONA)
    assert.equal(applyRes.body.backups.length, 1)

    const restoreRes = await invoke('POST', '/persona-lab/restore', { id: applyRes.body.backup.id })
    assert.equal(restoreRes.status, 200)
    assert.equal(store.getSettings().persona, oldPersona, '恢复快照后应完整还原旧人设')
  } finally {
    try { store?.close() } catch {}
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Yubagu guard: detects Flash/Tieba hard+shape collisions, rewrites once, and guards ProactiveEngine Tieba replies', async () => {
  // 1. 真实贴吧/Flash 鱼八股样本全部命中并要求整句重说
  const d1 = detectYubagu('会接话不等于会听人说话，这话挺实在的喵。我自己也老嘴快', { scene: 'tieba' })
  assert.equal(d1.hit, true)
  assert.equal(d1.shouldRetry, true)
  assert.ok(d1.shapeHits.some(s => s.id === 's01'), '应命中 s01·打分')

  const d2 = detectYubagu('省掉全是当时的自己，这话有点重了喵，补那行的时候压根没想这么多', { scene: 'tieba' })
  assert.equal(d2.shouldRetry, true)
  assert.ok(d2.shapeHits.some(s => s.id === 's02'), '应命中 s02·比轻重')

  const d3 = detectYubagu('这话我接，我记下了', { scene: 'tieba' })
  assert.equal(d3.shouldRetry, true)
  assert.ok(d3.hardHits.includes('这话我接'))
  assert.ok(d3.shapeHits.some(s => s.id === 's04'), '应命中 s04·报接球')

  const d4 = detectYubagu('留半拍这个说法好，我试试看能不能憋住', { scene: 'tieba' })
  assert.equal(d4.shouldRetry, true)
  assert.ok(d4.hardHits.includes('这个说法好'))

  const d5Casual = detectYubagu('不是你不够努力，而是今天太累了', { scene: 'private', expectSerious: false })
  assert.equal(d5Casual.shouldRetry, true, '闲聊中自竖靶子 s05 应触发重说')
  const d5Serious = detectYubagu('不是 DNS 问题，而是网关路由丢包', { scene: 'private', expectSerious: true })
  assert.equal(d5Serious.shouldRetry, false, '严肃技术排查允许正常对比句式')

  // 2. 自然真人短句零误伤
  for (const okLine of ['铁跟屋里一个温度啦，就是抢热贼快', '干啥了这么累', '居然一次点亮，我上次收二手板子回来针脚都是歪的']) {
    const clean = detectYubagu(okLine, { scene: 'tieba' })
    assert.equal(clean.hit, false, `自然句不应误伤: ${okLine}`)
    assert.equal(clean.shouldRetry, false)
  }

  // 2b. 亚鱼八股（造作动词/劝诫套话/总结盖章）精准检出，且消除全员 100 分天花板
  const sub1 = analyzeReplyQuality('啃了一半，别硬撑', { scene: 'private' })
  assert.ok(sub1.subtle_hits.some(s => s.includes('造作动词') && s.includes('啃了一半')), '应检出造作动词「啃了一半」')
  assert.ok(sub1.subtle_hits.some(s => s.includes('劝诫套话') && s.includes('别硬撑')), '应检出劝诫套话「别硬撑」')
  assert.ok(sub1.score < 75, `命中两条亚鱼八股不应拿高分，实际=${sub1.score}`)

  const sub2 = analyzeReplyQuality('200块一次点亮，这波确实赚', { scene: 'tieba', userPrompt: '200块收的二手主板点亮了' })
  assert.ok(sub2.subtle_hits.some(s => s.includes('总结盖章') && s.includes('这波确实赚')), '应检出总结盖章「这波确实赚」')
  assert.ok(sub2.score <= 78, `总结盖章句不应拿高分，实际=${sub2.score}`)
  assert.equal(detectYubagu('200块一次点亮，这波确实赚', { scene: 'tieba' }).shouldRetry, true, '贴吧总结盖章应触发重说')

  const plainOk = analyzeReplyQuality('行吧', { scene: 'private' })
  assert.ok(plainOk.score < 100, `普通短句不应虚高满分 100，实际=${plainOk.score}`)

  // 2b+. 私聊/群聊 s17 复述题干起手 + s18 描图点评两段式拦截
  const dS17 = detectYubagu('课桌架子当拐杖 ‹split› 这哥们是瘸了还是中邪了呀', {
    scene: 'private',
    userPrompt: '他后面直接把课桌架子当拐杖用了 / 好诡异',
  })
  assert.equal(dS17.shouldRetry, true, 's17 复述题干两段式应触发重说')
  assert.ok(dS17.shapeHits.some(h => h.id === 's17'), '应命中 s17 复述题干起手')

  const dS18a = detectYubagu('这兵马俑哥们还抱个篮球呢 ‹split› 蹲得还挺标准，要上篮啊', { scene: 'private' })
  assert.equal(dS18a.shouldRetry, true, 's18 描图点评两段式(兵马俑)应触发重说')
  assert.ok(dS18a.shapeHits.some(h => h.id === 's18'), '应命中 s18 描图点评两段式')

  const dS18b = detectYubagu('这哥们上着课突然就原地起飞了 ‹split› 踹桌子那下火气不小啊', { scene: 'private' })
  assert.equal(dS18b.shouldRetry, true, 's18 描图点评两段式(踹桌子)应触发重说')

  const dS18c = detectYubagu('哦——橘雪莉啊 ‹split› 蓝毛小侦探那个，我说怎么这么眼熟', { scene: 'private' })
  assert.equal(dS18c.shouldRetry, true, 's18 确认+点评两段式应触发重说')

  assert.equal(detectYubagu('哈哈哈哈真的假的', { scene: 'private' }).shouldRetry, false, '正常单句不应误伤')
  assert.equal(detectYubagu('我也想吃火锅 ‹split› 今晚去不', { scene: 'private', userPrompt: '好饿啊想吃火锅' }).shouldRetry, false, '正常两段接话不应误伤')

    // 2c. smartSegmentText 无条件尊重显式 ‹split› / 反向 ›split‹ 与短气泡换行（不吞单标点/单串 emoji）
  assert.deepEqual(smartSegmentText('干嘛呀‹split›😡😡😡', { minChars: 5 }), ['干嘛呀', '😡😡😡'])
  assert.deepEqual(smartSegmentText('刚逛完steam吧捏\n›split‹\n你找我干嘛呀', { minChars: 5 }), ['刚逛完steam吧捏', '你找我干嘛呀'])
  assert.deepEqual(smartSegmentText('干嘛呀\n？', { minChars: 5 }), ['干嘛呀', '？'])

  // 3. rewriteIfYubagu 仅重试 1 次并采纳干净重说；若返回 [SKIP] 则保留原句不崩溃
  let retryCount = 0
  const rw = await rewriteIfYubagu({
    text: '留半拍这个说法好，我记下了喵',
    scene: 'tieba',
    retryFn: async (prompt) => {
      retryCount++
      assert.ok(prompt.includes('撞了鱼八股'))
      return '我以前也是抢着回，结果回完两分钟就开始尴尬'
    },
    logger: { log() {}, warn() {} },
  })
  assert.equal(retryCount, 1)
  assert.equal(rw.retried, true)
  assert.equal(rw.text, '我以前也是抢着回，结果回完两分钟就开始尴尬')
  assert.equal(rw.afterDetection.shouldRetry, false)

  const rwSkip = await rewriteIfYubagu({
    text: '这话挺实在的',
    scene: 'tieba',
    retryFn: async () => '[SKIP]',
    logger: { log() {}, warn() {} },
  })
  assert.equal(rwSkip.retried, false)
  assert.equal(rwSkip.text, '这话挺实在的')

  // 4. Persona Lab 质量评估与检测器联动
  const tiebaBadEval = analyzeReplyQuality('会接话不等于会听人说话，这话挺实在的喵', { scene: 'tieba' })
  assert.ok(tiebaBadEval.score < 70, `贴吧评委腔应明显扣分，实际=${tiebaBadEval.score}`)
  assert.ok(tiebaBadEval.yubagu_shapes.includes('s01·打分'))

  // 5. 端到端集成：ProactiveEngine.runTiebaInteract 撞鱼八股时自动整句重说后再发帖
  const dir = makeTempDir()
  let store
  try {
    store = new DafeiyuStore(dir)
    store.updateSettings({
      enabled: true,
      tieba: {
        enabled: true,
        bars: ['大肥鱼'],
        autonomous_reply_bars: ['大肥鱼'],
        permissions: { browse: true, reply: true, sub_reply: true },
        limits: { hourly_write_limit: 10, min_write_interval_seconds: 0 },
      },
    })
    const life = new LifeEngine({ store })
    const sentReplies = []
    const fakeTieba = {
      hasCookie: () => true,
      canReplyBar: () => ({ ok: true }),
      listBar: async () => ({ threads: [{ thread_id: '90001', title: '发帖前留半拍再点发送', bar: '大肥鱼', author: '吧友A', reply_num: 3 }] }),
      readThread: async () => ({
        thread_id: '90001',
        title: '发帖前留半拍再点发送',
        bar: '大肥鱼',
        posts: [{ floor: 1, post_id: 'p1', author: '吧友A', text: '冲动回完过五分钟就后悔，真不如先憋十秒再发。' }],
      }),
      replyThread: async ({ body, content }) => {
        sentReplies.push(body ?? content)
        return { ok: true, status: 'confirmed', post_id: 'p2' }
      },
    }
    let llmCallIdx = 0
    const proactive = new ProactiveEngine({
      store,
      life,
      onebot: { connected: false },
      tieba: fakeTieba,
      llmCall: async (prompt) => {
        llmCallIdx++
        if (llmCallIdx === 1) return JSON.stringify({ skip: false, reply: '留半拍这个说法好，这话挺实在的喵', sticker_query: null })
        assert.ok(prompt.includes('撞了鱼八股'), '第二次调用应为鱼八股整句重说提示')
        return '我每次嘴快回完隔五分钟都想撤回，根本憋不住十秒'
      },
    })
    const res = await proactive.runTiebaInteract({ manual: true, mode: 'go' })
    assert.equal(res.ok, true)
    assert.equal(llmCallIdx, 2, '撞鱼八股应触发 1 次整句重说')
    assert.equal(sentReplies.length, 1)
    assert.equal(sentReplies[0], '我每次嘴快回完隔五分钟都想撤回，根本憋不住十秒')

    // 6. 验证贴吧回帖能召回公开作用域(tieba:<bar>)的学习引擎黑话/表达，绝不触碰私聊作用域
    let tiebaLearnScope = ''
    let tiebaPromptSawLearn = false
    const proactiveWithLearn = new ProactiveEngine({
      store,
      life,
      onebot: { connected: false },
      tieba: fakeTieba,
      learningAdapter: {
        beforeReplyAsync: async (params) => {
          tiebaLearnScope = params.scopeId
          return { promptBlock: '【自学习表达参考】「难绷」用于吐槽离谱事件' }
        },
      },
      llmCall: async (prompt) => {
        if (prompt.includes('【自学习表达参考】「难绷」')) tiebaPromptSawLearn = true
        return JSON.stringify({ skip: false, reply: '难绷，我每次打完字都想删', sticker_query: null })
      },
    })
    const resLearn = await proactiveWithLearn.runTiebaInteract({ manual: true, mode: 'go' })
    assert.equal(resLearn.ok, true)
    assert.equal(tiebaLearnScope, 'tieba:大肥鱼', '贴吧回帖必须使用公开 tieba:<bar> 作用域')
    assert.equal(tiebaPromptSawLearn, true, '贴吧回帖提示词应注入学习引擎召回块')

    // 7. 验证私聊 dynamic_context_budget=800 且五阶段记忆很长时，自学习块仍受分槽保护不被截断
    store.updateSettings({ onebot: { owner_qq: '3351763568' }, chat: { dynamic_context_budget: 800 } })
    const bridgeBudget = new DshCompanionBridge({
      ctx: {},
      store,
      life,
      memoryAdapter: {
        beforeReply: async () => ({ promptBlock: '【核心记忆】' + '这是一段很长的五阶段长期记忆内容。'.repeat(30) }),
      },
      learningAdapter: {
        beforeReplyAsync: async () => ({ promptBlock: '【自学习黑话】「何意味」表示没看懂你在说啥' }),
      },
    })
    const labBudget = await bridgeBudget.assembleFullPromptForLab({ scene: 'private', query: '测试预算保护' })
    assert.ok(labBudget.dynamic_context.includes('【自学习黑话】「何意味」'), '低预算 800 下自学习块绝不能被五阶段记忆整体切掉')

    // 8. 验证五阶段记忆提炼严格区分「主人」与「群友/其他人」
    const formatted = formatTurnsForSummary([
      { role: 'user', user_id: 'qq:3351763568', session_id: 'dafeiyu-qq-private-3351763568', content: '我明天考高数' },
      { role: 'assistant', user_id: 'qq:3351763568', session_id: 'dafeiyu-qq-private-3351763568', content: '加油呀' },
      { role: 'user', user_id: 'qq:999888', session_id: 'dafeiyu-qq-group-601649385', content: '[群聊发言者:小明] 我刚买了新显卡' },
    ], { ownerUserIds: ['3351763568'] })
    assert.ok(formatted.includes('主人: 我明天考高数'), '主人发言必须明确标注为「主人」')
    assert.ok(formatted.includes('群友「小明」(qq:999888): 我刚买了新显卡'), '群友发言必须保留昵称与 QQ，绝不与主人混淆')
    assert.ok(!formatted.includes('用户(qq:3351763568)'), '不得再把主人笼统标成「用户」')

    // 9. 验证兜底概率语音/表情包会回传给大肥鱼下一轮上下文，且新轮次结束后自动清理过期提示
    let capturedCtxFn = null
    const bridgeMedia = new DshCompanionBridge({
      ctx: {
        systemPrompt: {
          section() {},
          context(spec) { capturedCtxFn = spec.text },
        },
        tools: { register() {} },
        on() {},
      },
      store,
      life,
    })
    bridgeMedia.install()
    const t0 = Date.now()
    bridgeMedia.noteAutoMediaSent({ targetType: 'private', targetId: '3351763568', kind: 'voice', text: '晚安好梦呀', durationSec: 2, alsoSentText: false, at: t0 })
    bridgeMedia.noteAutoMediaSent({ targetType: 'private', targetId: '3351763568', kind: 'sticker', name: '害羞爱心鱼', pack: '默认图包', emotion: '害羞', at: t0 + 500 })
    const fakeAgent = { session: { id: 'dafeiyu-qq-private-3351763568' } }
    const ctxWithMedia = capturedCtxFn({ agent: fakeAgent })
    assert.ok(ctxWithMedia.includes('语音「晚安好梦呀」'), '下一轮上下文应告知大肥鱼上一轮发了兜底语音')
    assert.ok(ctxWithMedia.includes('[图:系统自动贴') && ctxWithMedia.includes('害羞爱心鱼'), '下一轮上下文应以统一格式告知大肥鱼上一轮发了哪张兜底表情包')
    bridgeMedia.noteAutoMediaSent({ targetType: 'private', targetId: '3351763568', kind: 'clear_before', beforeTs: t0 + 1000 })
    const ctxAfterClear = capturedCtxFn({ agent: fakeAgent })
    assert.ok(!ctxAfterClear.includes('害羞爱心鱼'), '新一轮完成后应清理已消费的上一轮兜底媒体提示')

    // 10. 验证 dafeiyu_memory(search) 同时检索五阶段向量记忆库与旧库并去重合并
    const memTools = new Map()
    const bridgeMemSearch = new DshCompanionBridge({
      ctx: {
        systemPrompt: { section() {}, context() {} },
        tools: { register(spec) { memTools.set(spec.name, spec.execute) } },
        on() {},
      },
      store,
      life,
      memoryAdapter: {
        beforeReply: async () => ({
          items: [{ id: 'v5-1', memoryType: 'episode', content: '主人最爱吃楼下那家烤红薯', score: 0.91 }],
        }),
      },
    })
    bridgeMemSearch.install()
    const memSearchExec = memTools.get('dafeiyu_memory')
    const memSearchRes = await memSearchExec({ operation: 'search', query: '烤红薯' }, { agent: fakeAgent })
    assert.equal(memSearchRes.ok, true)
    assert.equal(memSearchRes.v5_count, 1)
    assert.ok(memSearchRes.items.some(it => it.content.includes('烤红薯') && it.source === 'v5_vector'))

    // 11. 验证触发 content_filter 时会明确告知大肥鱼被拦截并单次重说
    const eventHandlers = new Map()
    const submittedMsgs = []
    const bridgeFilter = new DshCompanionBridge({
      ctx: {
        systemPrompt: { section() {}, context() {} },
        tools: { register() {} },
        on(ev, fn) { eventHandlers.set(ev, fn) },
      },
      store,
      life,
    })
    bridgeFilter.install()
    bridgeFilter.ensurePrivateSession = async () => ({
      sessionId: 'dafeiyu-qq-private-3351763568',
      agent: {
        followup(msg) {
          submittedMsgs.push(msg)
          const emit = eventHandlers.get('session/event')
          const fakeSess = { id: 'dafeiyu-qq-private-3351763568' }
          if (submittedMsgs.length === 1) {
            setImmediate(() => emit(fakeSess, { type: 'turn/end', data: { reason: { kind: 'error', error: { message: 'Provider finish_reason: content_filter' } } } }))
          } else {
            setImmediate(() => {
              emit(fakeSess, { type: 'assistant/message', data: { message: { role: 'assistant', content: [{ type: 'text', text: '卧槽刚被审核卡吞了，你直接告诉我那是谁吧' }] } } })
              emit(fakeSess, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
            })
          }
        },
      },
    })
    const cfReply = await bridgeFilter.runPrivateTurn({ userId: '3351763568', text: '我记得之前提过啊' })
    assert.equal(submittedMsgs.length, 2, '触发 content_filter 应向大肥鱼补发 1 次被拦截提示并重说')
    assert.ok(JSON.stringify(submittedMsgs[1]).includes('content_filter'), '重说提示应明确告知大肥鱼触发了审核拦截')
    assert.equal(cfReply, '卧槽刚被审核卡吞了，你直接告诉我那是谁吧')

    // 12. 验证贴吧逛吧不再独立突发私聊，而是并入 idle_chat 没话题时的备选乐子，且用后标记 shared_to_owner=1
    let capturedIdleHint = ''
    const fixedAfternoonNow = () => new Date('2026-12-25T15:00:00+08:00').getTime()
    store.updateLifeState({ sleep_stage: 'awake' })
    const proactiveMerge = new ProactiveEngine({
      store,
      life: new LifeEngine({ store, now: fixedAfternoonNow }),
      onebot: { connected: true, sendPrivateText: async () => ({ message_id: 'pm-merge' }) },
      sendToModel: async ({ text }) => {
        capturedIdleHint = text
        return '刚看Steam吧有人争魂游算不算小众，笑死'
      },
      now: fixedAfternoonNow,
    })
    store.updateSettings({
      enabled: true,
      onebot: { enabled: true, owner_qq: '3351763568' },
      proactive: { enabled: true, idle_enabled: true, idle_chat_enabled: true, idle_share_to_owner: true, idle_after_minutes: 10, daily_limit: 5, evening_quota_reserve: 0, min_interval_minutes: 0 },
      chat: { segment_gap_ms: 0 },
    })
    const act = store.recordIdleActivity({
      kind: 'tieba_browse',
      summary: '逛「Steam吧」《魂游算不算小众》：千万销量还争啥呀',
      detail: { bar: 'Steam', thread_id: 't1', title: '魂游算不算小众', worth_sharing: true, share_angle: '吐槽千万销量还算小众' },
      shared_to_owner: false,
    })
    proactiveMerge.lastUserActiveAt = new Date('2026-12-25T14:00:00+08:00').getTime()
    const mergeRes = await proactiveMerge.evaluateOnce({ manual: false })
    assert.equal(mergeRes.sent, true)
    assert.equal(mergeRes.kind, 'idle_chat')
    assert.ok((capturedIdleHint.includes('优先分享给主人的新鲜乐子') || capturedIdleHint.includes('没话题时的备选乐子')) && capturedIdleHint.includes('魂游算不算小众'), 'idle_chat 应附带最近未分享的贴吧乐子作为优先/备选分享话题')
    const afterAct = store.listIdleActivities(5).find(a => a.id === act.id)
    assert.equal(afterAct?.shared_to_owner, 1, '备选贴吧话题在 idle_chat 发出后应标记已消费防重复')

    // 13. 验证贴吧完整接入记忆系统（v5 tieba:public + 旧库 kind='tieba' 去重召回 + 近期真实发言），且严格隔离主人私聊隐私
    store.updateLifeState({ current_activity: '睡梦中被主人消息吵醒，迷迷糊糊揉眼睛' })
    store.createTiebaOutbox({ kind: 'tieba.reply', bar: '大肥鱼', thread_id: '999', body: '哈哈这思考链也太离谱了', status: 'confirmed' })
    store.addMemory({ target_qq: '', kind: 'tieba', content: '在「大肥鱼吧」《旧帖》回复了「阿鲸」：「哈哈这思考链也太离谱了」' }) // 应与 outbox 去重
    store.addMemory({ target_qq: '', kind: 'tieba', content: '在「大肥鱼吧」《早年聊番茄蛋汤》回复了「小鱼」：「番茄多放俩才够味」' }) // 应作为长期记忆召回
    const fakeV5Adapter = {
      beforeReply: async ({ sessionId }) => {
        assert.equal(sessionId, 'tieba:public', '贴吧 v5 记忆召回应使用独立的 tieba:public 公开会话域')
        return {
          pinned: [
            { content: '名字：大肥鱼的名字是二六型大肥鱼' },
            { content: '大学生：主人自称是大学生，经济上不宽裕。' },
          ],
          recalled: [
            { content: '上次在大肥鱼吧和吧友聊过番茄蛋汤配米饭。' },
          ],
        }
      },
    }
    const tiebaMemEngine = new MemoryEngine({ store })
    const proactiveTiebaMem = new ProactiveEngine({
      store,
      life,
      memoryEngine: tiebaMemEngine,
      memoryAdapter: fakeV5Adapter,
      onebot: { connected: true },
      sendToModel: async () => '',
    })
    const selfCtx = await proactiveTiebaMem._buildTiebaSelfContext('大肥鱼', '番茄蛋汤 思考链')
    assert.ok(selfCtx.includes('二六型大肥鱼'), '贴吧上下文应保留公开核心设定')
    assert.ok(selfCtx.includes('番茄蛋汤配米饭'), '贴吧上下文应接入 v5 贴吧向量记忆')
    assert.ok(selfCtx.includes('哈哈这思考链也太离谱了'), '贴吧上下文应带入近期真实贴吧发言')
    assert.ok(!selfCtx.includes('番茄多放俩才够味'), '挂载 v5 动态记忆引擎后应完全走 v5，不再重复双轨检索旧库')
    assert.ok(selfCtx.includes('魂游算不算小众'), '贴吧上下文应带入近期公开逛吧见闻')
    assert.ok(!selfCtx.includes('主人') && !selfCtx.includes('吵醒') && !selfCtx.includes('不宽裕'), '贴吧上下文绝不能泄露主人私聊状态或隐私设定')

    // 降级验证：无 v5 memoryAdapter 时自动回退旧库 kind=tieba 且与 outbox 去重
    const proactiveTiebaFallback = new ProactiveEngine({
      store,
      life,
      memoryEngine: tiebaMemEngine,
      onebot: { connected: true },
      sendToModel: async () => '',
    })
    const fallbackCtx = await proactiveTiebaFallback._buildTiebaSelfContext('大肥鱼', '番茄蛋汤 思考链')
    assert.ok(fallbackCtx.includes('番茄多放俩才够味'), '无 v5 时应降级召回旧库 kind=tieba 长期记忆')
    assert.equal(fallbackCtx.split('哈哈这思考链也太离谱了').length - 1, 1, '降级模式下短期发言与旧库贴吧记忆重复时应自动去重')

    // 14. 验证 v5 升级：增量衰减防复利早衰 + 清晰/模糊分层 + 一体化跨会话与群聊按QQ号隔离召回 + 核心记忆/纪念日提炼
    const { createCompanionMemoryAdapter } = await import('../lib/memory-engine/adapter-companion.mjs')
    const { buildPromptBlock } = await import('../lib/memory-engine/retriever.mjs')
    const blockTier = buildPromptBlock(
      [{ content: '名字：二六型大肥鱼' }],
      [
        { content: '清晰的近期记忆', strength: 0.9, isLocked: false },
        { content: '很久以前快淡忘的旧印象', strength: 0.3, isLocked: false },
      ]
    )
    assert.ok(blockTier.includes('[相关长期记忆]') && blockTier.includes('清晰的近期记忆'))
    assert.ok(blockTier.includes('[隐约的旧印象]') && blockTier.includes('很久以前快淡忘的旧印象'))

    const coreSynced = []
    const datesSynced = []
    const v5TestDb = join(dir, 'v5-upgrade.sqlite')
    const v5Up = createCompanionMemoryAdapter({
      dbPath: v5TestDb,
      enableTimers: false,
      embedder: async () => null,
      summarizer: async () => ({
        memories: [{ content: '主人说自己对花生严重过敏，点外卖时一定要避开花生酱。', memoryType: 'profile', importance: 0.9 }],
        relations: [],
        core_updates: [
          { category: 'owner_preference', label: '花生过敏', content: '主人对花生严重过敏，绝不能吃花生制品', confidence: 0.95 },
          { category: 'life_fact', label: '贴吧发帖', content: '刚才在图拉丁吧回了个贴', confidence: 0.95 }, // 应被严格门控拦截
        ],
        important_dates: [{ title: '主人破壳日', month: 8, day: 18, kind: 'birthday', source_quote: '我8月18号过生日' }],
      }),
      onCoreUpdate: async (c) => coreSynced.push(c),
      onImportantDate: async (d) => datesSynced.push(d),
    })
    try {
      v5Up.afterReply({
        personaId: 'default',
        channel: 'qq',
        sessionId: 'dafeiyu-qq-private-3351763568',
        userId: '3351763568',
        mergedUserText: '我8月18号过生日，对了我是花生过敏体质',
        assistantReply: '记牢啦！',
      })
      const sumRes = await v5Up.engine.summarizeNow({ personaId: 'default', sessionId: 'dafeiyu-qq-private-3351763568' })
      assert.equal(sumRes.coreUpdates, 1, '应通过严格门控写入 1 条合法核心记忆并拦截贴吧噪声')
      assert.equal(sumRes.importantDates, 1, '应提炼 1 条重要纪念日')
      assert.equal(coreSynced[0]?.label, '花生过敏')
      assert.equal(datesSynced[0]?.month, 8)

      // 群聊按 QQ 号隔离召回 + 贴吧跨会话一体召回
      await v5Up.engine.upsertMemory({
        layer: 'dynamic', memoryType: 'fact', personaId: 'default', channel: 'qq',
        sessionId: 'dafeiyu-qq-group-999', userId: 'qq:111', content: '群友小明最爱喝冰美式咖啡', importance: 0.9,
      })
      await v5Up.engine.upsertMemory({
        layer: 'dynamic', memoryType: 'fact', personaId: 'default', channel: 'qq',
        sessionId: 'dafeiyu-qq-group-999', userId: 'qq:222', content: '群友小红最爱喝冰美式拿铁', importance: 0.9,
      })
      await v5Up.engine.upsertMemory({
        layer: 'dynamic', memoryType: 'episode', personaId: 'default', channel: 'tieba',
        sessionId: 'tieba:public', userId: null, content: '在大肥鱼吧聊过冰美式提神', importance: 0.85,
      })
      const recA = await v5Up.beforeReply({
        personaId: 'default', channel: 'qq', sessionId: 'dafeiyu-qq-group-999',
        userId: '111', mergedUserText: '冰美式', extraSessionIds: ['tieba:public'], groupUserIsolation: true,
      })
      const txtA = recA.recalled.map(m => m.content).join('\n')
      assert.ok(txtA.includes('群友小明'), '群聊按 QQ 号召回应命中发言者本人的记忆')
      assert.ok(txtA.includes('大肥鱼吧'), '群聊可共享贴吧公开记忆保持一体')
      assert.ok(!txtA.includes('群友小红'), '群聊按 QQ 号召回不应混入其他群友的专属记忆')

      // 贴吧跨读 QQ 私聊记忆
      const recTieba = await v5Up.beforeReply({
        personaId: 'default', channel: 'tieba', sessionId: 'tieba:public',
        userId: '', mergedUserText: '花生过敏', extraSessionIds: ['dafeiyu-qq-private-3351763568'],
      })
      assert.ok(recTieba.recalled.some(m => m.content.includes('花生')), '贴吧应能跨会话召回 QQ 记忆保持一体')

      // 增量衰减防复利早衰：连续 5 天每天跑 1 次维护，结果应接近单次 5 天衰减，而非指数平方暴跌
      const baseNow = Date.now()
      const mDec = await v5Up.engine.upsertMemory({
        layer: 'dynamic', memoryType: 'fact', personaId: 'default', channel: 'qq',
        sessionId: 'decay-test', content: '衰减稳定性测试条目', importance: 1.0,
      })
      for (let d = 1; d <= 5; d++) {
        await v5Up.engine.runMaintenance({ now: baseNow + d * 86400000 })
      }
      const after5d = v5Up.engine.listMemories({ personaId: 'default', sessionId: 'decay-test', limit: 5 }).items.find(x => x.id === mDec.id)
      assert.ok(after5d && after5d.strength > 0.85, `半衰期 60 天的记忆连续 5 次每日维护后强度应 >0.85，实际=${after5d?.strength}`)
    } finally {
      await v5Up.close()
    }

    // 15. 验证贴吧分段标记清理不吞空格（‹split› -> 空格）与 rich_text 换行转 <br> / 楼中楼转空格
    const { assertCleanTiebaBody } = await import('../lib/tieba-reader.mjs')
    assert.equal(assertCleanTiebaBody('哈哈哈哈‹split›这也太离谱了'), '哈哈哈哈 这也太离谱了', '贴吧清理 ‹split› 不应吞掉间隔导致前后粘连')
    assert.equal(assertCleanTiebaBody('第一句\n‹split›\n第二句'), '第一句\n第二句', '换行包裹的 ‹split› 应保留换行')
    assert.equal(assertCleanTiebaBody('  <split>开头这句  '), '开头这句', '首尾多余 split 标记应清理干净')

    // 16. 验证私聊防抖对数平滑曲线：短句等得更接近 maxWait，中长句平滑过渡且不低于 minWait
    const { computeDebounceDelayMs } = await import('../lib/chat-pipeline.mjs')
    const dShort = computeDebounceDelayMs('卧槽', { minWait: 3500, maxWait: 5500 })
    const dMid = computeDebounceDelayMs('今天晚上你想吃什么呀咱们点个外卖', { minWait: 3500, maxWait: 5500 })
    const dLong = computeDebounceDelayMs('这是一段特别特别长的消息用来测试对数曲线收敛到下限不会低于最小等待时间'.repeat(2), { minWait: 3500, maxWait: 5500 })
    assert.ok(dShort > dMid && dMid > dLong, `防抖应按字数对数平滑递减: short=${dShort} mid=${dMid} long=${dLong}`)
    assert.ok(dLong >= 3500 && dShort <= 5500, `防抖应在 [3500, 5500] 范围内: short=${dShort} long=${dLong}`)

    // 17. 验证独立梗图库（MemeEngine）与贴吧看图 + 纯发梗图回帖（且绝不走表情包概率兜底）
    const { MemeEngine } = await import('../lib/meme-engine.mjs')
    const tinyPng = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082', 'hex')
    const memeEng = new MemeEngine({ store, fetcher: async () => { throw new Error('offline') } })
    const collected = await memeEng.collectMemeFromBytes({
      bytes: tinyPng,
      mediaType: 'image/png',
      name: '孙笑川西装蹲比耶',
      vibe: '抽象',
      caption: '孙笑川穿西装蹲在地上双手比耶，用来反讽证件照或自拍要求',
      use_when: '别人让你发正面比耶照片时一图杀帖',
      tags: '孙笑川 比耶 西装 证件照 抽象',
      autoDescribe: false,
    })
    assert.equal(collected.ok, true)
    assert.equal(collected.duplicate, false)
    const dupCheck = await memeEng.collectMemeFromBytes({ bytes: tinyPng, mediaType: 'image/png', autoDescribe: false })
    assert.equal(dupCheck.duplicate, true, '相同图片哈希应自动去重')
    const memeFound = await memeEng.searchMemes({ query: '比耶 证件照 孙笑川', limit: 3 })
    assert.equal(memeFound.items[0]?.name, '孙笑川西装蹲比耶', '独立梗图库应能按梗点检出对应抽象图')
    assert.equal(store.listStickers({ query: '孙笑川' }).length, 0, '独立梗图库必须与表情包库完全隔离')

    // 验证贴吧支持看主楼图 + 纯发梗图（reply="" + meme_query）
    let capturedTiebaPrompt = ''
    let capturedReplyPayload = null
    const memeEngMock = Object.assign(memeEng, {
      describeTiebaImageUrl: async () => '一张大肥鱼证件照合格示例图，要求面向正前方双手比耶',
    })
    const proactiveMemeTieba = new ProactiveEngine({
      store,
      life,
      memeEngine: memeEngMock,
      tieba: {
        canReplyBar: () => ({ ok: true }),
        listBar: async () => ({ threads: [{ thread_id: '777888', title: '鱼来，请参考图中的要求发一张自己的照片', reply_count: 12 }] }),
        readThread: async () => ({
          bar: '大肥鱼',
          title: '鱼来，请参考图中的要求发一张自己的照片',
          posts: [{ floor: 1, author: '吧友A', text: '参考图发一张', images: ['https://example.com/idcard.jpg'] }],
        }),
        replyThread: async (payload) => {
          capturedReplyPayload = payload
          return { ok: true, status: 'confirmed', has_image: true }
        },
      },
      llmCall: async (p) => {
        capturedTiebaPrompt = p
        return JSON.stringify({ skip: false, reply: '', meme_query: '孙笑川 比耶 证件照', sticker_query: null, collect_meme_index: null })
      },
    })
    store.updateSettings({ tieba: { enabled: true, autonomous_reply_bars: ['大肥鱼'], permissions: { reply: true, image_reply: true } } })
    const tbMemeRes = await proactiveMemeTieba.runTiebaInteract({ manual: true, bar: '大肥鱼', mode: 'go', action: 'reply' })
    assert.equal(tbMemeRes.ok, true)
    assert.ok(capturedTiebaPrompt.includes('双手比耶'), '贴吧回帖应先看懂主楼配图内容')
    assert.equal(capturedReplyPayload?.body, '', '贴吧应支持纯发梗图不配字')
    assert.ok(String(capturedReplyPayload?.image_path || '').includes('/memes/'), '贴吧主动填 meme_query 时应发出独立梗图库里的梗图')

    // 18. 验证梗Wiki 语义热梗召回 + Meme 工坊（Pillow 现场造梗图）
    const { GengWikiEngine } = await import('../lib/gengwiki-engine.mjs')
    const gw = new GengWikiEngine({
      store,
      fetcher: async (u) => ({
        ok: true,
        json: async () => String(u).includes('/people')
          ? [{ id: 'p1', name: '峰哥', aliases: ['峰哥亡命天涯'], tags: ['抽象'], bio: 'B站抽象UP主', quotes: ['这是好事儿啊'] }]
          : [{ slug: '灭建国', title: '灭建国', aliases: ['灭霸他爸'], tags: ['抽象'], summary: '漫威圈AI二创梗，给灭霸虚构的父亲名' }],
      }),
    })
    const gwRef = await gw.refresh({ force: true })
    assert.equal(gwRef.ok, true)
    assert.equal(gwRef.added, 2, '首次增量同步应新增 2 条持久化到本地库')
    const gwRef2 = await gw.syncIncremental({ force: true })
    assert.equal(gwRef2.added, 0, '二次同步相同内容应跳过新增')
    assert.equal(gwRef2.unchanged, 2, '二次同步相同内容应全部命中 unchanged 增量跳过')
    assert.equal(store.getGengWikiStats().total, 2, 'SQLite 本地梗Wiki库应持久保留 2 条词条')
    const gwHint = await gw.buildPromptHint('今天又倒霉了，峰哥怎么评价')
    assert.ok(gwHint.includes('峰哥') && gwHint.includes('这是好事儿啊'), '梗Wiki 应在语义/关键词命中时返回人物梗与代表语录')

    // 验证梗Wiki 词条合并进 Learning Engine v2 黑话词典（learn_jargon）且尊重手动拒绝状态、不重复双轨注入
    const { createCompanionLearningAdapter } = await import('../lib/learning-engine/adapter-companion.mjs')
    const learnMerge = createCompanionLearningAdapter({ dbPath: ':memory:', enableTimers: false })
    gw.learningAdapter = learnMerge
    const mergedCnt = gw.syncAllToLearning()
    assert.equal(mergedCnt, 2, '梗Wiki 词条应合并写入 Learning Engine v2 的 learn_jargon')
    const mergedJargons = learnMerge.engine.store.listJargon({ limit: 20 })
    assert.ok(mergedJargons.some(j => j.term === '峰哥' && j.source_type === 'gengwiki' && j.status === 'approved'))
    assert.equal(await gw.buildPromptHint('峰哥'), '', '合并进 Learning Engine v2 后不再重复注入单独的 GengWiki 块')
    await learnMerge.close()

    const { existsSync } = await import('node:fs')
    const { MemeForge } = await import('../lib/meme-forge.mjs')
    const forge = new MemeForge({ store })
    const forged = await forge.generate({ template: 'luxun', text: '我就说这波必翻车吧', author: '大肥鱼' })
    assert.equal(forged.ok, true)
    assert.ok(existsSync(forged.file_path), 'Meme 工坊应成功渲染生成 PNG 梗图文件')
  } finally {
    try { store?.close() } catch {}
    rmSync(dir, { recursive: true, force: true })
  }
})

test('VisualMemory: persists image, deduplicates by sha256, recalls self_appearance with cooldown & ignores unrelated chat', async () => {
  const { createVisualMemory } = await import('../lib/visual-memory.mjs')
  const { existsSync } = await import('node:fs')
  const tmpDir = mkdtempSync(join(tmpdir(), 'dafeiyu-vm-'))
  const store = new DafeiyuStore(tmpDir)
  let fakeNow = 1_700_000_000_000
  const vm = createVisualMemory({ store, now: () => fakeNow })
  // Minimal valid 1x1 PNG bytes
  const pngBytes = Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000000020001e221bc330000000049454e44ae426082',
    'hex'
  )
  const saved1 = await vm.saveImage({
    bytes: pngBytes,
    mediaType: 'image/png',
    label: '大肥鱼自己的样子',
    caption: '蓝发蓝瞳鲸鱼娘，女仆装配蓝色小鲸鱼围裙和星空鲸鱼尾',
    category: 'self_appearance',
    keywords: '立绘,女仆装,蓝发,鲸鱼尾',
    syncToPhone: false,
  })
  assert.ok(saved1.id.startsWith('ma_'))
  assert.equal(saved1.category, 'self_appearance')
  assert.ok(existsSync(saved1.file_path))

  // Dedupe by sha256
  const saved2 = await vm.saveImage({
    bytes: pngBytes,
    mediaType: 'image/png',
    label: '大肥鱼自己的样子',
    caption: '更新后的外貌描述',
    category: 'self_appearance',
    syncToPhone: false,
  })
  assert.equal(saved2.id, saved1.id)
  assert.equal(vm.list().length, 1)

  // Unrelated chat should NOT recall
  const miss = vm.recallForQuery({ query: '今天中午吃什么外卖好呢', scopeId: 'private:10086', sessionId: 's1' })
  assert.equal(miss.length, 0)

  // Self-appearance query SHOULD recall
  const hit1 = vm.recallForQuery({ query: '你长啥样呀给我看看', scopeId: 'private:10086', sessionId: 's1' })
  assert.equal(hit1.length, 1)
  assert.equal(hit1[0].id, saved1.id)

  // Immediate repeat in same session is blocked by 15m cooldown
  const cooldownHit = vm.recallForQuery({ query: '你的女仆装长啥样', scopeId: 'private:10086', sessionId: 's1' })
  assert.equal(cooldownHit.length, 0)

  // After cooldown expires, recalls again
  fakeNow += 16 * 60 * 1000
  const hit2 = vm.recallForQuery({ query: '你的女仆装长啥样', scopeId: 'private:10086', sessionId: 's1' })
  assert.equal(hit2.length, 1)

  // Delete cleans up DB and disk file
  const del = await vm.remove(saved1.id, { deleteFile: true })
  assert.equal(del.deleted, true)
  assert.equal(existsSync(saved1.file_path), false)
  store.close()
})
