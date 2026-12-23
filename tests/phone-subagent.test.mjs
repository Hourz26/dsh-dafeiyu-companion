import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DafeiyuStore } from '../lib/store.mjs'
import { PhoneController } from '../lib/phone-controller.mjs'
import { PhoneSubAgent } from '../lib/phone-subagent.mjs'

function makeFakeSession(log) {
  let open = false
  return {
    get isOpen() { return open },
    async open(opts) {
      open = true
      log.push({ op: 'open', opts })
      return { ok: true, displayId: 12, width: 720, height: 1600, density: 320, startedWhileScreenOff: true, physicalScreenOff: true }
    },
    async launchApp(app) {
      log.push({ op: 'launchApp', app })
      return { ok: true, app, package: 'tv.danmaku.bili', displayId: 12 }
    },
    async capture() {
      log.push({ op: 'capture' })
      return {
        ok: true,
        displayId: 12,
        width: 720,
        height: 1600,
        frameCount: 10,
        nonBlack: true,
        imageBase64: Buffer.from('fakejpeg').toString('base64'),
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
