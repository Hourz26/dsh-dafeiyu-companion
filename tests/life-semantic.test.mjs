import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DafeiyuStore } from '../lib/store.mjs'
import { LifeEngine } from '../lib/life.mjs'
import { ProactiveEngine } from '../lib/proactive.mjs'
import { LifeSemanticEngine } from '../lib/life-semantic.mjs'

function makeMockEmbedder() {
  let calls = 0
  const embedTexts = async (texts) => {
    calls++
    return texts.map(t => {
      const s = String(t || '')
      if (s.includes('白菜面') || s.includes('煮碗面') || s.includes('饿得')) return Float32Array.from([0.98, 0.04, 0.02, 0.02])
      if (s.includes('梦境') || s.includes('梦见') || s.includes('做梦')) return Float32Array.from([0.04, 0.98, 0.02, 0.02])
      if (s.includes('图拉丁') || s.includes('换U') || s.includes('CPU')) return Float32Array.from([0.02, 0.04, 0.98, 0.02])
      return Float32Array.from([0.02, 0.02, 0.02, 0.99])
    })
  }
  return { embedTexts, getCalls: () => calls }
}

test('LifeSemanticEngine: diary/idle backfill & zero-cost queryVector recall, plus proactive/tieba repeat guard rewrite', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dfy-life-sem-'))
  try {
    const store = new DafeiyuStore(dir)
    const mock = makeMockEmbedder()
    const lifeSem = new LifeSemanticEngine({ store, embedTexts: mock.embedTexts })

    // 1. 写入日记、见闻及应被忽略的噪音项
    store.addDiary({ kind: 'dream', title: '清晨梦境 · 2026-12-24', content: '昨晚梦见主人给我挂了小工具，游到床边把卫衣烘暖暖的。', date: '2026-12-24' })
    store.recordIdleActivity({ kind: 'tieba_browse', summary: '逛「图拉丁吧」《12100F想换U求老哥指点》：吧友一半劝14490F省事' })
    store.recordIdleActivity({ kind: 'memory_summary', summary: '阶段总结完成：动态记忆由五阶段引擎接管' })
    store.recordIdleActivity({ kind: 'tieba_interact', summary: '巡了「大肥鱼吧」判断不适合接话（SKIP）' })

    const bf = await lifeSem.backfillMissing()
    assert.equal(bf.ok, true)
    assert.equal(bf.diaryDone, 1)
    assert.equal(bf.idleDone, 1, 'memory_summary 与 SKIP 应被跳过，仅索引有效见闻')
    assert.equal(store.getLifeVectorStats().diaryVectors, 1)
    assert.equal(store.getLifeVectorStats().idleVectors, 1)

    // 2. 零额外推理复用外部 queryVector 召回梦境与逛吧见闻
    const callsBefore = mock.getCalls()
    const dreamHit = await lifeSem.recallRelated({
      query: '昨晚做梦了没',
      queryVector: Float32Array.from([0.04, 0.98, 0.02, 0.02]),
      limit: 2,
    })
    assert.equal(mock.getCalls(), callsBefore, '传入 queryVector 时不应重复请求 embedding')
    assert.equal(dreamHit.items.length, 1)
    assert.equal(dreamHit.items[0].type, 'diary')
    assert.ok(dreamHit.promptBlock.includes('卫衣烘暖暖的'))

    const tiebaHit = await lifeSem.recallRelated({
      query: '最近贴吧有人问换CPU吗',
      queryVector: Float32Array.from([0.02, 0.04, 0.98, 0.02]),
      limit: 2,
    })
    assert.equal(tiebaHit.items.length, 1)
    assert.equal(tiebaHit.items[0].type, 'idle')
    assert.ok(tiebaHit.promptBlock.includes('12100F想换U'))

    // 3. 无关技术句 0 误触
    const noHit = await lifeSem.recallRelated({
      query: '超导材料迈斯纳效应',
      queryVector: Float32Array.from([0.02, 0.02, 0.02, 0.99]),
      limit: 2,
    })
    assert.equal(noHit.items.length, 0)
    assert.equal(noHit.promptBlock, '')

    // 4. 主动私聊防复读重写：与历史 confirmed 消息语义雷同时自动触发一次重写
    const ob1 = store.recordProactive({ dedupe_key: 'meal-prev', target_qq: '10086', kind: 'meal', prompt_hint: '午饭', status: 'confirmed' })
    store.updateProactive(ob1.id, { status: 'confirmed', result_text: '上午活磨完了饿得眼前发黑，打算煮碗白菜面吃' })

    const sentTexts = []
    let modelCalls = 0
    const proactive = new ProactiveEngine({
      store,
      life: new LifeEngine({ store }),
      lifeSemantic: lifeSem,
      onebot: {
        connected: true,
        async sendPrivateText(_qq, text) { sentTexts.push(text) },
      },
      sendToModel: async ({ text }) => {
        modelCalls++
        if (modelCalls === 1) return '上午两件事弄完了饿得前胸贴后背，煮碗面吃完晒太阳'
        assert.ok(text.includes('防复读重写'), '第二次调用应附带防复读重写提示')
        return '刚把阳台的绿植浇了水，窗外风吹得树叶沙沙响'
      },
    })

    const res = await proactive._deliverProactive({
      qq: '10086',
      kind: 'meal',
      dedupe_key: 'meal-now',
      prompt_hint: '中午到了打个招呼',
      settings: store.getSettings(),
    })
    assert.equal(res.sent, true)
    assert.equal(modelCalls, 2, '语义雷同的主动私聊应触发 1 次换角度重写')
    assert.ok(sentTexts.join('').includes('绿植'), '最终发出的应是重写后的新鲜内容')

    // 5. 贴吧出站防复读检测
    store.db.prepare(`
      INSERT INTO tieba_outbox (id, dedupe_key, kind, bar, thread_id, post_id, title, body, status, created_at, updated_at)
      VALUES ('tb1', 'dk1', 'tieba.reply', '图拉丁', '123', '', '换U', '12100F换U直接上14490F省事', 'confirmed', ?, ?)
    `).run(Date.now(), Date.now())
    const tbRep = await lifeSem.checkTiebaRepeat('图拉丁吧换U建议直接上14490F最省事')
    assert.equal(tbRep.repeated, true)
    assert.ok(tbRep.similarity >= 0.82)
    const tbFresh = await lifeSem.checkTiebaRepeat('今天外面阳光晒在书桌上暖洋洋的')
    assert.equal(tbFresh.repeated, false)

    store.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
