import test from 'node:test'
import assert from 'node:assert/strict'

import {
  guardStreamIdle,
  resolveStreamIdleTimeoutMs,
  DEFAULT_STREAM_IDLE_TIMEOUT_MS,
} from '../lib/stream-idle-guard.mjs'

test('resolveStreamIdleTimeoutMs: 默认 30 秒，合法环境变量覆盖，非法值回落', () => {
  assert.equal(resolveStreamIdleTimeoutMs({}), DEFAULT_STREAM_IDLE_TIMEOUT_MS)
  assert.equal(resolveStreamIdleTimeoutMs({ DSH_DAFEIYU_STREAM_IDLE_TIMEOUT_MS: '45000' }), 45000)
  assert.equal(resolveStreamIdleTimeoutMs({ DSH_DAFEIYU_STREAM_IDLE_TIMEOUT_MS: '1000' }), DEFAULT_STREAM_IDLE_TIMEOUT_MS)
  assert.equal(resolveStreamIdleTimeoutMs({ DSH_DAFEIYU_STREAM_IDLE_TIMEOUT_MS: 'abc' }), DEFAULT_STREAM_IDLE_TIMEOUT_MS)
})

test('guardStreamIdle: 正常流原样透传且不触发超时', async () => {
  async function* source() {
    yield { type: 'text-delta', index: 0, text: 'a' }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
  let idleCalled = false
  const out = []
  for await (const chunk of guardStreamIdle(source(), { idleMs: 200, onIdle: () => { idleCalled = true } })) {
    out.push(chunk)
  }
  assert.equal(out.length, 2)
  assert.equal(out[0].text, 'a')
  assert.equal(out[1].reason.kind, 'stop')
  assert.equal(idleCalled, false)
})

test('guardStreamIdle: 流沉默超过 idleMs 时产出 TIMEOUT finish 分片并结束', async () => {
  async function* stalling() {
    yield { type: 'text-delta', index: 0, text: 'half' }
    await new Promise(() => {}) // 永远等不到下一片（复现上游卡住）
  }
  let idleMsSeen = 0
  const out = []
  for await (const chunk of guardStreamIdle(stalling(), {
    idleMs: 30,
    onIdle: (ms) => { idleMsSeen = ms },
  })) {
    out.push(chunk)
  }
  assert.equal(idleMsSeen, 30)
  assert.equal(out.length, 2)
  assert.equal(out[0].text, 'half')
  assert.equal(out[1].type, 'finish')
  assert.equal(out[1].reason.kind, 'error')
  assert.equal(out[1].reason.failure.code, 'TIMEOUT')
})

test('guardStreamIdle: 首个分片迟迟不来时按 firstIdleMs 超时', async () => {
  async function* silent() {
    await new Promise(() => {})
  }
  const phases = []
  const out = []
  for await (const chunk of guardStreamIdle(silent(), {
    idleMs: 5_000,
    firstIdleMs: 30,
    onIdle: (ms, phase) => phases.push([ms, phase]),
  })) {
    out.push(chunk)
  }
  assert.deepEqual(phases, [[30, 'first']])
  assert.equal(out.length, 1)
  assert.equal(out[0].type, 'finish')
  assert.equal(out[0].reason.kind, 'error')
  assert.equal(out[0].reason.failure.code, 'TIMEOUT')
  assert.match(out[0].reason.failure.message, /首字超时/)
})

test('guardStreamIdle: 源流出错时原样抛出', async () => {
  async function* failing() {
    yield { type: 'text-delta', index: 0, text: 'x' }
    throw new Error('stream ended without finish_reason')
  }
  const seen = []
  await assert.rejects(async () => {
    for await (const chunk of guardStreamIdle(failing(), { idleMs: 200 })) seen.push(chunk)
  }, /without finish_reason/)
  assert.equal(seen.length, 1)
})

test('guardStreamIdle: 消费方提前停止时关闭源流', async () => {
  let closedByReturn = 0
  async function* source() {
    try {
      yield { type: 'text-delta', index: 0, text: 'a' }
      yield { type: 'text-delta', index: 0, text: 'b' }
    } finally {
      closedByReturn += 1
    }
  }
  for await (const chunk of guardStreamIdle(source(), { idleMs: 200 })) {
    assert.equal(chunk.text, 'a')
    break
  }
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(closedByReturn, 1)
})
