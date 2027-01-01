import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { DafeiyuStore } from '../lib/store.mjs'
import { parseBoundsRect, findElementAtPoint, PhoneController } from '../lib/phone-controller.mjs'
import { createEmotionState } from '../lib/emotion-state.mjs'
import { createExplorationEngine } from '../lib/companion-life-plus.mjs'
import { compileTavernPrompt, expandTavernMacros } from '../lib/tavern-persona.mjs'
import { resolveCompactionSessionMeta, readCompactionProfile } from '../lib/compaction-config.mjs'
import { createMemoryEngine } from '../lib/memory-engine/index.mjs'
import { DshCompanionBridge } from '../lib/dsh-bridge.mjs'
import { createCheckoutConfirmGuard } from '../lib/group-vibe.mjs'
import { selectApprovedStyles } from '../lib/learning-engine/style.mjs'
import { LearningStore } from '../lib/learning-engine/store.mjs'
import { maskSecretSettings, restoreMaskedSecrets } from '../lib/admin-api.mjs'

function makeTempDir(prefix = 'dafeiyu-p0-') {
  return mkdtempSync(join(tmpdir(), prefix))
}

test('P0-1/2: parseBoundsRect & findElementAtPoint parse string "[x1,y1][x2,y2]" and catch wide button edges', () => {
  assert.deepEqual(parseBoundsRect('[10,20][500,120]'), { x1: 10, y1: 20, x2: 500, y2: 120 })
  assert.deepEqual(parseBoundsRect({ x1: 1, y1: 2, x2: 3, y2: 4 }), { x1: 1, y1: 2, x2: 3, y2: 4 })
  assert.equal(parseBoundsRect('invalid'), null)

  // 宽按钮（宽 800px），中心在 x=440，用户点击最左侧边缘 x=60（距中心 380px > 90px）仍必须命中“立即支付”
  const elements = [
    { index: 1, label: '取消', x: 100, y: 300, bounds: '[20,260][180,340]' },
    { index: 2, label: '立即支付 ¥99.00', x: 440, y: 800, bounds: '[40,760][840,840]' },
  ]
  const hit = findElementAtPoint(elements, 60, 800, 90)
  assert.equal(hit?.label, '立即支付 ¥99.00')
})

test('P0-3: abortPrivateTurn resolves _privateSid and aborts active agent without throwing', async () => {
  const dir = makeTempDir()
  const store = new DafeiyuStore(dir)
  try {
    let abortedSid = ''
    let cancelCause = null
    const fakeCtx = {
      agents: {
        get(sid) {
          return {
            async abort() { abortedSid = sid },
          }
        },
      },
    }
    const bridge = new DshCompanionBridge({ ctx: fakeCtx, store })
    const sid = bridge._privateSid('10086')
    const waiter = { steered: false }
    bridge.turnBuffers.set(sid, waiter)

    await bridge.abortPrivateTurn('10086')
    assert.equal(abortedSid, sid)
    assert.equal(waiter.steered, true)

    // DSH ReactLoopAgent exposes cancel(cause) requiring structured AgentCancelCause ({ kind: 'user' })
    const fakeCtxCancel = {
      agents: {
        get() {
          return {
            cancel(cause) { cancelCause = cause },
            whenIdle() { return Promise.resolve() },
          }
        },
      },
    }
    const bridge2 = new DshCompanionBridge({ ctx: fakeCtxCancel, store })
    await bridge2.abortPrivateTurn('10086')
    assert.deepEqual(cancelCause, { kind: 'user' })

    // DSH 0.4 V4 格式禁止在开放 turn/step 之外直接 append developer/message 或 assistant/message
    let illegalAppends = 0
    const fakeCtxSession = {
      agents: {
        get() {
          return {
            session: {
              surface: { nodes: [1, 2, 3] },
              append() { illegalAppends++ },
            },
          }
        },
        list() { return [] },
      },
    }
    const bridge3 = new DshCompanionBridge({ ctx: fakeCtxSession, store })
    const supRes = bridge3.suppressSessionRange(sid, { startSeq: 1, endSeq: 3, reason: 'steering_superseded' })
    assert.equal(supRes.ok, false)
    const mirRes = await bridge3.mirrorQqExchangeToSession({ userId: '10086', userText: 'hi', assistantText: 'hello' })
    assert.equal(mirRes.ok, false)
    assert.equal(illegalAppends, 0, 'must never append step-scoped events outside an open V4 turn/step')
  } finally {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('P0-4: emotion-state handles Chinese negation ("我不开心"/"不喜欢"/"别生气") without flipping valence', () => {
  const emo = createEmotionState()
  const s1 = emo.observeEvent({ text: '今天我不开心，也不喜欢这个安排', isOwner: true })
  assert.ok(s1.valence < 0, `expected negative valence for "我不开心", got ${s1.valence}`)

  const emo2 = createEmotionState()
  const s2 = emo2.observeEvent({ text: '没事啦不生气也不难过', isOwner: true })
  assert.ok(s2.valence >= 0, `expected non-negative valence for "不生气也不难过", got ${s2.valence}`)

  const emo3 = createEmotionState()
  const s3 = emo3.observeEvent({ text: '好开心呀太喜欢啦', isOwner: true })
  assert.ok(s3.valence > 0.25, `expected positive valence, got ${s3.valence}`)
})

test('P0-5: mem_assertions is read into recall promptBlock and invalidated cleanly by correction cascade', async () => {
  const dir = makeTempDir()
  const engine = createMemoryEngine({
    dbPath: join(dir, 'memory-engine.sqlite'),
    embedder: async () => Float32Array.from([1, 0, 0, 0]),
    enableTimers: false,
  })
  engine.init()
  try {
    engine.upsertAssertion({
      personaId: 'default',
      sessionId: 'dafeiyu-qq-private-10086',
      userId: 'qq:10086',
      dimension: 'residence',
      value: '杭州西湖区',
      stance: 'direct_fact',
      confidence: 0.9,
      sourceQuote: '我住在杭州西湖区',
    })
    engine.upsertAssertion({
      personaId: 'default',
      sessionId: 'dafeiyu-qq-private-10086',
      userId: 'qq:10086',
      dimension: 'allergy',
      value: '对花生过敏',
      stance: 'direct_fact',
      confidence: 0.95,
      sourceQuote: '我对花生过敏',
    })
    // 也写入一条对应动态记忆以便测试两步模糊纠错级联封口断言 + 同值自动去重
    await engine.upsertMemory({
      layer: 'dynamic',
      memoryType: 'fact',
      personaId: 'default',
      channel: 'qq',
      sessionId: 'dafeiyu-qq-private-10086',
      userId: 'qq:10086',
      content: '主人目前住在杭州西湖区',
      importance: 0.8,
      strength: 0.95,
    })

    const rec = await engine.recall({
      personaId: 'default',
      channel: 'qq',
      sessionId: 'dafeiyu-qq-private-10086',
      userId: 'qq:10086',
      query: '周末去哪玩',
      mode: 'chat',
      includePinned: true,
    })
    assert.ok(Array.isArray(rec.assertions) && rec.assertions.length === 2)
    assert.match(rec.promptBlock, /\[已确认人物档案\]/)
    assert.match(rec.promptBlock, /过敏\/忌口：对花生过敏/)
    // 已在动态记忆中出现的“杭州西湖区”不应在人物档案里重复占用预算
    assert.doesNotMatch(rec.promptBlock, /常住地：杭州西湖区/)

    // 群聊用户隔离模式下严禁泄露私聊人物断言
    const groupRec = await engine.recall({
      personaId: 'default',
      channel: 'qq',
      sessionId: 'dafeiyu-qq-group-999',
      userId: 'qq:10086',
      query: '周末去哪玩',
      mode: 'chat',
      includePinned: false,
      groupUserIsolation: true,
    })
    assert.equal(groupRec.assertions.length, 0)
    assert.doesNotMatch(groupRec.promptBlock, /对花生过敏/)

    // 两步纠错应正确封口对应 mem_assertions（valid_to 非 NULL），且不影响无关的过敏断言
    const prev = engine.previewCorrection({
      personaId: 'default',
      sessionId: 'dafeiyu-qq-private-10086',
      userId: 'qq:10086',
      targetQuery: '杭州西湖区',
      newFact: '主人搬到了上海徐汇区',
    })
    assert.equal(prev.ok, true)
    assert.ok(prev.planToken)
    const applied = engine.applyCorrection({
      planToken: prev.planToken,
      personaId: 'default',
      sessionId: 'dafeiyu-qq-private-10086',
    })
    assert.equal(applied.ok, true)
    const activeAfter = engine.listAssertions({ personaId: 'default', userId: 'qq:10086', includeHistorical: false })
    assert.equal(activeAfter.length, 1, 'expected only residence assertion to be sealed while allergy remains')
    assert.equal(activeAfter[0].dimension, 'allergy')
  } finally {
    await engine.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('P0-6/7: backgroundLlmCall respects {provider, model, maxTokens} & _ownsSessionId isolates multi-profile llm/stream', async () => {
  const dirDefault = makeTempDir('dafeiyu-p0-def-')
  const dirAlt = makeTempDir('dafeiyu-p0-alt-')
  const storeDefault = new DafeiyuStore(dirDefault, { rootDataDir: dirDefault, profileId: 'default' })
  const storeAlt = new DafeiyuStore(dirAlt, { rootDataDir: dirDefault, profileId: 'evil_otto' })
  try {
    let capturedReq = null
    const fakeCtx = {
      agentDefaultModel: {
        currentSelection: () => ({ provider: 'default-prov', model: 'default-model' }),
      },
      llm: {
        async *stream(req) {
          capturedReq = req
          yield { type: 'text-delta', text: '{"ok":true}' }
        },
      },
    }
    const bridgeDefault = new DshCompanionBridge({ ctx: fakeCtx, store: storeDefault })
    const bridgeAlt = new DshCompanionBridge({ ctx: fakeCtx, store: storeAlt })

    const out = await bridgeDefault.backgroundLlmCall('hello', {
      provider: 'custom-prov',
      model: 'fast-flash',
      maxTokens: 320,
    })
    assert.equal(out, '{"ok":true}')
    assert.equal(capturedReq.provider, 'custom-prov')
    assert.equal(capturedReq.model, 'fast-flash')
    assert.equal(capturedReq.maxTokens, 320)

    // 多角色卡会话归属严格隔离，互不抢流
    assert.equal(bridgeDefault._ownsSessionId('dafeiyu-qq-private-10001'), true)
    assert.equal(bridgeDefault._ownsSessionId('dafeiyu-p-evil_otto-qq-group-888'), false)
    assert.equal(bridgeAlt._ownsSessionId('dafeiyu-p-evil_otto-qq-group-888'), true)
    assert.equal(bridgeAlt._ownsSessionId('dafeiyu-qq-private-10001'), false)
  } finally {
    storeDefault.close()
    storeAlt.close()
    rmSync(dirDefault, { recursive: true, force: true })
    rmSync(dirAlt, { recursive: true, force: true })
  }
})

test('P0-9: multi-profile compaction resolves per-profile DB and roleName without hardcoding 大肥鱼', () => {
  const rootDir = makeTempDir('dafeiyu-p0-comp-')
  const altDir = join(rootDir, 'profiles', 'evil_otto')
  const storeDefault = new DafeiyuStore(rootDir, { rootDataDir: rootDir, profileId: 'default' })
  const storeAlt = new DafeiyuStore(altDir, { rootDataDir: rootDir, profileId: 'evil_otto' })
  try {
    storeDefault.updateSettings({ role_name: '小鲸鱼', chat: { compaction: { retainTokens: 12000 } } })
    storeAlt.updateSettings({ role_name: '邪恶电棍鱼', chat: { compaction: { retainTokens: 22000 } } })

    const metaDef = resolveCompactionSessionMeta('dafeiyu-qq-private-10001', rootDir)
    assert.equal(metaDef.profileId, 'default')
    assert.equal(metaDef.isGroup, false)

    const metaAlt = resolveCompactionSessionMeta('dafeiyu-p-evil_otto-qq-group-555', rootDir)
    assert.equal(metaAlt.profileId, 'evil_otto')
    assert.equal(metaAlt.isGroup, true)

    const profDef = readCompactionProfile('dafeiyu-qq-private-10001', rootDir)
    const profAlt = readCompactionProfile('dafeiyu-p-evil_otto-qq-group-555', rootDir)
    assert.equal(profDef.roleName, '小鲸鱼')
    assert.equal(profDef.settings.retainTokens, 12000)
    assert.equal(profAlt.roleName, '邪恶电棍鱼')
    assert.equal(profAlt.settings.retainTokens, 22000)
  } finally {
    storeDefault.close()
    storeAlt.close()
    rmSync(rootDir, { recursive: true, force: true })
  }
})

test('P0-10/11: exploration dedupes shared topics within 14d & Tavern {{mood}} + dynamicSystemLore work', () => {
  const dir = makeTempDir()
  const store = new DafeiyuStore(dir)
  try {
    let nowMs = Date.UTC(2026, 11, 30, 12, 0, 0)
    const exp = createExplorationEngine({ store, now: () => nowMs })
    const r1 = exp.addTopic('小王子 背后的小故事')
    assert.equal(r1.ok, true)
    assert.equal(r1.duplicated, undefined)
    // 模拟探索完毕并分享
    r1.topic.status = 'done'
    r1.topic.findings = '玫瑰花象征着驯养与羁绊'
    const consumed = exp.consumeUnsharedHint(nowMs)
    assert.ok(consumed?.hint)
    // 14 天内再次尝试入队同一主题应被判重拦截
    const r2 = exp.addTopic('小王子 背后的小故事')
    assert.equal(r2.duplicated, true)

    // Tavern {{mood}} 正确读取 mood_label，且 position='system' 非常驻世界书输出 dynamicSystemLore
    const expanded = expandTavernMacros('心情={{mood}}', { lifeState: { mood_label: '兴致勃勃很开心' } })
    assert.equal(expanded, '心情=兴致勃勃很开心')

    const compiled = compileTavernPrompt({
      role_name: '小鲸鱼',
      tavern_persona: {
        enabled: true,
        active_preset_id: 'p1',
        presets: [{ id: 'p1', name: '默认', blocks: [{ id: 'b1', title: '核', enabled: true, position: 'system', scenes: ['all'], content: '你是{{char}}，心情{{mood}}' }] }],
        lorebook: [
          { id: 'l1', title: '海底秘境', enabled: true, constant: false, position: 'system', scenes: ['all'], keys: ['深海'], content: '深海里有发光水母' },
        ],
      },
    }, { scene: 'private', query: '今天去深海看看', lifeState: { mood_label: '暖暖的' } })
    assert.match(compiled.systemPrompt, /心情暖暖的/)
    assert.match(compiled.dynamicSystemLore, /发光水母/)
  } finally {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('P0-13: store.createBackup backs up all 3 SQLite DBs & prunes companion files with retention', () => {
  const dir = makeTempDir()
  const store = new DafeiyuStore(dir)
  try {
    store.updateSettings({ backup: { retention_count: 2 } })
    writeFileSync(join(dir, 'memory-engine.sqlite'), 'mem-data-v1')
    writeFileSync(join(dir, 'learning-engine.sqlite'), 'learn-data-v1')

    let t = Date.UTC(2026, 11, 30, 10, 0, 0)
    store.now = () => t
    const b1 = store.createBackup('r1')
    assert.equal(b1.companions.length, 2)
    assert.equal(existsSync(b1.companions[0].path), true)
    assert.equal(existsSync(b1.companions[1].path), true)

    t += 61000
    const b2 = store.createBackup('r2')
    t += 61000
    const b3 = store.createBackup('r3')

    assert.equal(store.listBackups().length, 2)
    assert.equal(existsSync(b1.path), false)
    assert.equal(existsSync(b1.companions[0].path), false)
    assert.equal(existsSync(b1.companions[1].path), false)
    assert.equal(existsSync(b3.companions[0].path), true)
    assert.equal(existsSync(b2.companions[0].path), true)
  } finally {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('P0-14: styleRotation is isolated per LearningStore instance across profiles', () => {
  const dir1 = makeTempDir('dafeiyu-style1-')
  const dir2 = makeTempDir('dafeiyu-style2-')
  const s1 = new LearningStore(join(dir1, 'l1.sqlite'))
  const s2 = new LearningStore(join(dir2, 'l2.sqlite'))
  s1.init()
  s2.init()
  try {
    // 写入同 ID 的模拟风格样本分别到两张角色卡库，验证互不污染轮换降权
    const ins = (st) => {
      st.db.prepare(`
        INSERT INTO learn_style_samples (id, kind, situation, label, label_key, meaning, example_user, example_reply, status, scope_id, source_type, created_at, updated_at)
        VALUES ('same_id', 'few_shot', '晚上打招呼', '晚好呀', '晚好呀', '打招呼', '晚上好', '晚好呀刚冒泡', 'approved', 'global', 'chat', 1000, 1000)
      `).run()
    }
    ins(s1)
    ins(s2)
    const p1 = selectApprovedStyles(s1, '晚上好呀', 'global', { limit: 1, recordUse: true })
    assert.equal(p1.length, 1)
    // s2 独立存储不应受 s1 使用记录影响
    const p2 = selectApprovedStyles(s2, '晚上好呀', 'global', { limit: 1, recordUse: false })
    assert.equal(p2.length, 1)
  } finally {
    s1.close()
    s2.close()
    rmSync(dir1, { recursive: true, force: true })
    rmSync(dir2, { recursive: true, force: true })
  }
})

test('P0-15: maskSecretSettings hides all tokens/keys and restoreMaskedSecrets preserves real secrets on save', () => {
  const real = {
    onebot: { url: 'ws://127.0.0.1:3001', access_token: 'super-secret-token' },
    perception: { qweather_api_key: 'qw-key-123', vision_api_key: '', city: '杭州' },
    bilibili_secret: { sessdata: 'sess-xyz', bili_jct: 'jct-abc' },
    phone: { vision_api_key: 'sk-phone-secret' },
  }
  const masked = maskSecretSettings(real)
  assert.equal(masked.onebot.access_token, '***')
  assert.equal(masked.onebot.url, 'ws://127.0.0.1:3001')
  assert.equal(masked.perception.qweather_api_key, '***')
  assert.equal(masked.perception.vision_api_key, '')
  assert.equal(masked.bilibili_secret.sessdata, '***')
  assert.equal(masked.bilibili_secret.bili_jct, '***')
  assert.equal(masked.phone.vision_api_key, '***')

  // 前端回传 '***' 时保留原真实密钥，回传新值时正常更新，回传 '' 时允许清空
  const incomingPatch = {
    onebot: { access_token: '***' },
    perception: { qweather_api_key: 'new-qw-key' },
    phone: { vision_api_key: '' },
  }
  const restored = restoreMaskedSecrets(incomingPatch, real)
  assert.equal(restored.onebot.access_token, 'super-secret-token')
  assert.equal(restored.perception.qweather_api_key, 'new-qw-key')
  assert.equal(restored.phone.vision_api_key, '')
})
