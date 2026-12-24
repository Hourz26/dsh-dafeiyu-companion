import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DafeiyuStore } from '../lib/store.mjs'
import { LifeEngine } from '../lib/life.mjs'
import { PrivateChatPipeline } from '../lib/chat-pipeline.mjs'

test('Group chat AngelHeart mechanics: cold-start history hydration, dual-debounce coalescing, energy regen/gate & direct-mention bypass', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dfy-grp-ah-'))
  try {
    let fakeNow = new Date('2026-12-24T12:00:00+08:00').getTime()
    const store = new DafeiyuStore(dir, { now: () => fakeNow })
    store.updateSettings({
      enabled: true,
      role_name: '小鲸鱼',
      onebot: {
        enabled: true,
        group_enabled: true,
        allowed_group_qqs: ['601649385'],
        group_reply_probability: 1.0,
        group_air_guard_max_turns: 5,
        group_engagement_minutes: 12,
        group_auto_judge_enabled: true,
        group_mention_debounce_ms: 40,
        group_debounce_ms: 60,
        group_energy_enabled: true,
        group_energy_regen_per_min: 5,
        group_energy_min_reply: 25,
        group_address_names: ['小鲸鱼', '大肥鱼', '鱼'],
      },
      chat: { segment_gap_ms: 0 },
    })

    // 预写入历史群聊事件（模拟服务重启前 SQLite 里的历史，验证重启不失忆）
    store.appendGroupPublicEvent({ group_id: '601649385', speaker: '小鲸鱼', text: '我一条鱼拿头打宿傩啊' })
    fakeNow += 5 * 60000

    const sent = []
    const judgePrompts = []
    const modelInputs = []
    const pipe = new PrivateChatPipeline({
      store,
      life: new LifeEngine({ store, now: () => fakeNow }),
      onebot: {
        connected: true,
        async sendGroupText(gid, text) {
          sent.push({ gid, text })
          return { message_id: `gm-${sent.length}` }
        },
      },
      llmCall: async (prompt) => {
        judgePrompts.push(prompt)
        return JSON.stringify({ reply: true, strategy: 'chime', reason: '宿傩梗自然插一嘴' })
      },
      sendToModel: async () => '私聊',
      sendGroupToModel: async (input) => {
        modelInputs.push(input)
        return '好耶那不用本鱼上场啦'
      },
      now: () => fakeNow,
    })

    // 1. 连发两条消息（合并转发 + 补充文字），应通过群聊防抖合并为 1 次裁判 + 1 次回复，且冷启动带上历史“宿傩”
    await pipe.onGroupMessage({
      group_id: '601649385',
      user_id: '222',
      nickname: '阿伟',
      message_id: 'm1',
      text: '【合并转发】诗岸：宿傩已经被拿下',
      images: [{ url: 'http://example.com/a.jpg' }],
    })
    await pipe.onGroupMessage({
      group_id: '601649385',
      user_id: '222',
      nickname: '阿伟',
      message_id: 'm2',
      text: '这下稳了',
    })
    await new Promise(r => setTimeout(r, 120))

    assert.equal(judgePrompts.length, 1, '双防抖应把连发消息合并为 1 次秘书裁决')
    assert.ok(judgePrompts[0].includes('我一条鱼拿头打宿傩啊'), '冷启动应从 SQLite 自动回填近期群聊上下文')
    assert.equal(modelInputs.length, 1, '应只触发 1 次主模型回复')
    assert.ok(modelInputs[0].text.includes('宿傩已经被拿下') && modelInputs[0].text.includes('这下稳了'), '合并后的正文应同时包含两条消息')
    assert.equal(modelInputs[0].images.length, 1, '合并批次应保留图片')
    assert.equal(sent.length, 1)

    // 2. 验证精力消耗与精力不足拦截，以及被直接 @ 时绕过精力限制并回血
    pipe.groupEnergy.set('601649385', { value: 10, updatedAt: fakeNow })
    await pipe.onGroupMessage({
      group_id: '601649385',
      user_id: '222',
      nickname: '阿伟',
      message_id: 'm3',
      text: '晚上吃啥呢大家',
    })
    await new Promise(r => setTimeout(r, 100))
    assert.equal(sent.length, 1, '精力不足(10 < 25)时非点名消息应自动休息不抢话')

    // 直接点名“小鲸鱼”应绕过精力限制且回血 >= 60
    await pipe.onGroupMessage({
      group_id: '601649385',
      user_id: '222',
      nickname: '阿伟',
      message_id: 'm4',
      text: '小鲸鱼你吃啥',
      mentioned_self: true,
    })
    await new Promise(r => setTimeout(r, 100))
    assert.equal(sent.length, 2, '直接点名必须绕过精力限制正常回应')

    // 3. 验证「陪伴群 状态」展示精力与最近判定，且随时间自动恢复精力
    fakeNow += 10 * 60000 // +10分钟 -> 恢复 50 点精力
    const statusText = await pipe.handleGroupShortcutCommand({ group_id: '601649385', user_id: '222', text: '陪伴群 状态' })
    assert.ok(statusText.includes('精力：'), '群状态指令应展示精力值')
    assert.ok(statusText.includes('最近判定：'), '群状态指令应展示最近判定原因')
    assert.ok(pipe._getGroupEnergy('601649385') >= 85, '经过 10 分钟后精力应自动恢复')

    pipe.dispose()
    store.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
