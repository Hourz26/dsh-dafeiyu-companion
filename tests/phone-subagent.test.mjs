import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DafeiyuStore } from '../lib/store.mjs'
import { PhoneController } from '../lib/phone-controller.mjs'
import { VirtualDisplayManager, VDISPLAY_PRIORITY } from '../lib/phone-vdisplay.mjs'
import { PhoneSubAgent } from '../lib/phone-subagent.mjs'
import { DshCompanionBridge } from '../lib/dsh-bridge.mjs'
import { createAdminApi } from '../lib/admin-api.mjs'

function makeFakeSession(log) {
  let open = false
  return {
    displayId: 12,
    width: 720,
    height: 1600,
    physicalScreenOff: true,
    get isOpen() { return open },
    async open(opts) {
      open = true
      log.push({ op: 'open', opts })
      return { ok: true, displayId: 12, width: 720, height: 1600, density: 320, startedWhileScreenOff: true, physicalScreenOff: true }
    },
    async resolvePackageName(app) {
      if (app === 'B站') return 'tv.danmaku.bili'
      if (app === '支付宝') return 'com.eg.android.AlipayGphone'
      return app
    },
    async launchApp(app) {
      log.push({ op: 'launchApp', app })
      return { ok: true, app, package: app === 'B站' ? 'tv.danmaku.bili' : app, displayId: 12 }
    },
    async capture() {
      log.push({ op: 'capture' })
      // Valid minimal JPEG header so detectImageMediaType detects image/jpeg
      const fakeJpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('fakejpegdata')])
      return {
        ok: true,
        displayId: 12,
        width: 720,
        height: 1600,
        frameCount: 10,
        nonBlack: true,
        imageBase64: fakeJpeg.toString('base64'),
        elements: [
          { index: 1, label: '搜索框', clickable: true, editable: true, x: 360, y: 120 },
          { index: 2, label: '推荐', clickable: true, editable: false, x: 180, y: 220 },
        ],
      }
    },
    async tap(x, y) { log.push({ op: 'tap', x, y }); return { ok: true } },
    async swipe(x1, y1, x2, y2, dur) { log.push({ op: 'swipe', x1, y1, x2, y2, dur }); return { ok: true } },
    async key(k) { log.push({ op: 'key', k }); return { ok: true } },
    async inputText(t) { log.push({ op: 'inputText', t }); return { ok: true, method: 'clipboard_paste' } },
    async close() { open = false; log.push({ op: 'close' }) },
  }
}

test('PhoneSubAgent: validation, multi-step vision loop, screen-off lifecycle, notification & concurrency lock', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dfy-psub-'))
  const store = new DafeiyuStore(dir)
  try {
    const controller = new PhoneController({ store })
    const sessionLog = []
    const completed = []
    let turn = 0

    const sub = new PhoneSubAgent({
      store,
      phoneController: controller,
      createSession: () => makeFakeSession(sessionLog),
      visionCall: async ({ model, messages }) => {
        assert.equal(model, 'mock-vlm-72b')
        assert.ok(Array.isArray(messages[1].content), 'should pass multimodal image+text content')
        turn += 1
        if (turn === 1) {
          return JSON.stringify({ thought: '先点搜索框', action: 'tap', element_index: 1 })
        }
        if (turn === 2) {
          return JSON.stringify({ thought: '输入关键词', action: 'input_text', text: '大肥鱼' })
        }
        return JSON.stringify({ thought: '已经看到结果', action: 'finish', summary: 'B站首页已查到三条推荐视频' })
      },
      onTaskComplete: async task => { completed.push(task) },
    })
    sub._sleep = async () => {}

    // 1. 默认未开启时拒绝
    const r0 = sub.startTask({ goal: '看看B站' })
    assert.equal(r0.ok, false)

    // 2. 开启但未配置视觉模型时拒绝
    store.updateSettings({ phone: { enabled: true, subagent_enabled: true, vision_model: '' } })
    const r1 = sub.startTask({ goal: '看看B站' })
    assert.equal(r1.ok, false)
    assert.match(r1.reason, /视觉模型/)

    // 3. 配置独立视觉模型后异步派单成功
    store.updateSettings({
      phone: {
        enabled: true,
        subagent_enabled: true,
        screen_off_mode: true,
        vision_api_base: 'http://127.0.0.1:3020/v1',
        vision_model: 'mock-vlm-72b',
        max_steps: 8,
      },
    })
    const started = sub.startTask({ goal: '打开B站搜大肥鱼', app: 'B站', requesterQq: '10001' })
    assert.equal(started.ok, true)
    assert.equal(started.status, 'running')

    // 等待后台异步任务结束
    for (let i = 0; i < 40 && completed.length === 0; i++) {
      await new Promise(r => setTimeout(r, 20))
    }

    assert.equal(completed.length, 1)
    const done = completed[0]
    assert.equal(done.status, 'completed')
    assert.equal(done.summary, 'B站首页已查到三条推荐视频')
    assert.equal(done.startedWhileScreenOff, true)
    assert.equal(done.physicalScreenOff, true)
    assert.ok(sessionLog.some(e => e.op === 'launchApp' && e.app === 'B站'))
    assert.ok(sessionLog.some(e => e.op === 'tap' && e.x === 360 && e.y === 120))
    assert.ok(sessionLog.some(e => e.op === 'inputText' && e.t === '大肥鱼'))
    assert.equal(sessionLog[sessionLog.length - 1].op, 'close', 'virtual display must always be closed')

    const frame = sub.getLatestFrame()
    assert.ok(frame?.dataUrl?.startsWith('data:image/jpeg;base64,'))

    const st = sub.getTaskStatus(started.task_id)
    assert.equal(st.ok, true)
    assert.equal(st.task.status, 'completed')
    await sub.dispose()
  } finally {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('VirtualDisplayManager: lease reuse, priority preemption & idle auto-close', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dfy-vdm-'))
  const store = new DafeiyuStore(dir)
  try {
    const log = []
    const vdm = new VirtualDisplayManager({
      store,
      createSession: () => makeFakeSession(log),
      directIdleCloseMs: 80,
    })

    // 1. 低优先级 proactive 获取租约
    let preemptedBy = ''
    const l1 = await vdm.acquire({
      ownerId: 'proactive-1',
      kind: 'proactive',
      priority: VDISPLAY_PRIORITY.proactive,
      onPreempt: async ({ preemptedBy: who }) => { preemptedBy = who },
    })
    assert.equal(l1.ok, true)
    assert.equal(vdm.getStatus().holder.kind, 'proactive')

    // 2. direct 优先级高于 proactive，可优雅抢占并复用同一底层 session
    const l2 = await vdm.acquire({
      ownerId: 'dafeiyu-direct',
      kind: 'direct',
      priority: VDISPLAY_PRIORITY.direct,
      idleCloseMs: 80,
    })
    assert.equal(l2.ok, true)
    assert.equal(preemptedBy, 'dafeiyu-direct')
    assert.equal(vdm.getStatus().holder.owner_id, 'dafeiyu-direct')

    // 3. owner 任务可抢占 direct
    const l3 = await vdm.acquire({
      ownerId: 'ptask-1',
      kind: 'owner',
      priority: VDISPLAY_PRIORITY.owner,
    })
    assert.equal(l3.ok, true)
    assert.equal(vdm.getStatus().holder.owner_id, 'ptask-1')

    // 4. direct 不能抢占 owner（返回 busy）
    const l4 = await vdm.acquire({
      ownerId: 'dafeiyu-direct',
      kind: 'direct',
      priority: VDISPLAY_PRIORITY.direct,
    })
    assert.equal(l4.ok, false)
    assert.equal(l4.busy, true)

    // 5. owner 释放后关闭虚拟屏
    await vdm.release('ptask-1', { forceClose: true })
    assert.equal(vdm.getStatus().open, false)
    assert.equal(vdm.getStatus().holder, null)

    // 6. direct 空闲超时后自动释放并关闭虚拟屏
    const l5 = await vdm.acquire({
      ownerId: 'dafeiyu-direct',
      kind: 'direct',
      priority: VDISPLAY_PRIORITY.direct,
      idleCloseMs: 80,
    })
    assert.equal(l5.ok, true)
    assert.equal(vdm.getStatus().open, true)
    await new Promise(r => setTimeout(r, 140))
    assert.equal(vdm.getStatus().open, false)
    assert.equal(vdm.getStatus().holder, null)

    await vdm.dispose()
  } finally {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Coexistence: dafeiyu_phone direct background vision, screen-off guard & zero-conflict peek during PhoneSubAgent', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dfy-coexist-'))
  const store = new DafeiyuStore(dir)
  try {
    store.updateSettings({
      onebot: { owner_qq: '10001' },
      phone: {
        enabled: true,
        subagent_enabled: true,
        screen_off_mode: true,
        vision_api_base: 'http://127.0.0.1:3020/v1',
        vision_model: 'mock-vlm-72b',
      },
    })

    const sessionLog = []
    const vdm = new VirtualDisplayManager({
      store,
      createSession: () => makeFakeSession(sessionLog),
      directIdleCloseMs: 5000,
    })
    const controller = new PhoneController({ store })

    // 模拟一个正在运行中的子 Agent（在第一轮截图后暂停等待手动放行）
    let releaseSubagent = null
    const subGate = new Promise(resolve => { releaseSubagent = resolve })
    let subTurn = 0
    const subDone = []
    const sub = new PhoneSubAgent({
      store,
      phoneController: controller,
      vdisplayManager: vdm,
      visionCall: async () => {
        subTurn += 1
        if (subTurn === 1) {
          await subGate
          return JSON.stringify({ thought: '完成任务', action: 'finish', summary: '已看完B站首页' })
        }
        return JSON.stringify({ thought: '完成', action: 'finish', summary: '完成' })
      },
      onTaskComplete: async t => { subDone.push(t) },
    })
    sub._sleep = async () => {}

    // 注册模拟 DSH ctx，收集工具定义和图片附件调用
    const registeredTools = new Map()
    const savedImages = []
    const fakeCtx = {
      tools: {
        register: (def, opts) => {
          registeredTools.set(def.name, { def, opts })
          return () => registeredTools.delete(def.name)
        },
      },
      get: key => {
        if (key === 'attachments') {
          return {
            saveImages: async items => items.map((it, idx) => {
              savedImages.push(it)
              return { attachmentId: `att-${savedImages.length}-${idx}`, mediaType: it.mediaType }
            }),
          }
        }
        return undefined
      },
    }

    const fakeMemoryEngine = { lastQueryByTarget: new Map([['10001', '帮我看看B站首页']]) }
    const bridge = new DshCompanionBridge({
      ctx: fakeCtx,
      store,
      life: { tickLifeState: () => ({}), buildDynamicContext: () => '' },
      memoryEngine: fakeMemoryEngine,
      phoneController: controller,
      phoneSubAgent: sub,
      vdisplayManager: vdm,
    })
    bridge._phonePostLaunchWaitMs = 0
    bridge._phonePostActionWaitMs = 0
    bridge.install()

    const phoneTool = registeredTools.get('dafeiyu_phone')
    assert.ok(phoneTool, 'dafeiyu_phone tool should be registered')
    const fakeExec = { agent: { session: { header: { id: 'dafeiyu-qq-private-10001' } } } }

    // 1. 主人没要求主屏时，拦截 display="main" 与 action="wake"，防止误亮物理屏
    const mainBlocked = await phoneTool.def.execute({ action: 'observe', display: 'main' }, fakeExec)
    assert.equal(mainBlocked.ok, false)
    assert.equal(mainBlocked.blocked_by_screen_off_guard, true)

    const wakeBlocked = await phoneTool.def.execute({ action: 'wake' }, fakeExec)
    assert.equal(wakeBlocked.ok, false)
    assert.equal(wakeBlocked.blocked_by_screen_off_guard, true)

    // 2. 大肥鱼直接后台看 B 站：打开后台虚拟屏 + 自动截图 + 保存附件 + phoneOutput 渲染出 image 块
    const openRes = await phoneTool.def.execute({ action: 'open_app', app: 'B站' }, fakeExec)
    assert.equal(openRes.ok, true)
    assert.equal(openRes.display, 'background')
    assert.equal(openRes.physical_screen_off, true)
    assert.ok(openRes._phoneImageAttachment?.attachmentId)
    assert.equal(openRes.elements_count, 2)

    const rendered = phoneTool.def.output.render({}, openRes)
    assert.equal(rendered.some(b => b.type === 'image' && b.attachment?.attachmentId === openRes._phoneImageAttachment.attachmentId), true)
    const renderedJson = JSON.parse(rendered[0].text)
    assert.equal(renderedJson._phoneImageAttachment, undefined, 'attachment metadata should be stripped from JSON text')

    // 3. 大肥鱼直接按 element_index 点击并 observe_after=true
    const tapRes = await phoneTool.def.execute({ action: 'tap', element_index: 1, observe_after: true }, fakeExec)
    assert.equal(tapRes.ok, true)
    assert.equal(tapRes.x, 360)
    assert.equal(tapRes.y, 120)
    assert.equal(tapRes.label, '搜索框')
    assert.ok(tapRes._phoneImageAttachment?.attachmentId)

    // 4. 安全拦截：禁止后台打开敏感支付应用
    const blockedPay = await phoneTool.def.execute({ action: 'open_app', app: '支付宝' }, fakeExec)
    assert.equal(blockedPay.ok, false)
    assert.match(blockedPay.reason, /安全拦截/)

    // 5. Admin API /phone/subagent/frame 能读到大肥鱼直看模式留下的最新画面
    const api = createAdminApi({
      store,
      life: { tickLifeState: () => ({}), weatherCache: {}, getUpcomingDates: () => [] },
      phoneController: controller,
      phoneSubAgent: sub,
      vdisplayManager: vdm,
      onebot: { status: () => ({ connected: false }) },
      proactive: {},
    })
    let frameBody = null
    await api.handle(
      { method: 'GET', url: '/api/dafeiyu/v1/phone/subagent/frame', socket: { remoteAddress: '127.0.0.1' }, headers: {} },
      { writeHead: () => {}, end: s => { frameBody = JSON.parse(s) }, writableEnded: false }
    )
    assert.equal(frameBody?.ok, true)
    assert.ok(frameBody?.frame?.dataUrl?.startsWith('data:image/jpeg;base64,'))

    // 6. 大肥鱼主动关闭后台虚拟屏
    const closeRes = await phoneTool.def.execute({ action: 'close' }, fakeExec)
    assert.equal(closeRes.ok, true)
    assert.equal(closeRes.closed, true)
    assert.equal(vdm.getStatus().open, false)

    // 7. 启动后台子 Agent，测试并发共存：
    //    - observe 零冲突探头看子 Agent 最新画面
    //    - tap 返回 busy 不抢屏
    //    - close 不会误关子 Agent 的虚拟屏
    const taskRes = sub.startTask({ goal: '帮我看B站首页', app: 'B站', requesterQq: '10001' })
    assert.equal(taskRes.ok, true)
    // 等待子 Agent 捕获第 1 帧并停在 visionCall 的 subGate 上
    for (let i = 0; i < 40 && subTurn === 0; i++) {
      await new Promise(r => setTimeout(r, 15))
    }
    assert.equal(subTurn, 1)
    assert.equal(vdm.getStatus().holder.kind, 'owner')

    const peekRes = await phoneTool.def.execute({ action: 'observe' }, fakeExec)
    assert.equal(peekRes.ok, true)
    assert.equal(peekRes.mode, 'peek_active_subagent')
    assert.equal(peekRes.active_task?.id, taskRes.task_id)
    assert.ok(peekRes._phoneImageAttachment?.attachmentId, 'peek should attach latest subagent frame')

    const busyTap = await phoneTool.def.execute({ action: 'tap', x: 100, y: 100 }, fakeExec)
    assert.equal(busyTap.ok, false)
    assert.equal(busyTap.busy, true)

    const safeClose = await phoneTool.def.execute({ action: 'close' }, fakeExec)
    assert.equal(safeClose.ok, true)
    assert.equal(safeClose.closed, false)
    assert.equal(vdm.getStatus().open, true, 'close must not kill active subagent display')

    // 放行子 Agent 完成并释放虚拟屏
    releaseSubagent()
    for (let i = 0; i < 40 && subDone.length === 0; i++) {
      await new Promise(r => setTimeout(r, 15))
    }
    assert.equal(subDone.length, 1)
    assert.equal(subDone[0].status, 'completed')
    assert.equal(vdm.getStatus().open, false)

    await sub.dispose()
    await vdm.dispose()
  } finally {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
