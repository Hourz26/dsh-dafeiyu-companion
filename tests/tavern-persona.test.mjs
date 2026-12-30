import test from 'node:test'
import assert from 'node:assert/strict'
import {
  migratePersonaToTavern,
  compileTavernPrompt,
  exportSillyTavernCardV2,
  importSillyTavernCardV2,
  expandTavernMacros,
} from '../lib/tavern-persona.mjs'

test('酒馆式人格引擎：无损迁移 + 分场景积木 + 世界书关键词/正则触发 + 宏变量 + V2 角色卡导入导出', () => {
  const legacyPersona = [
    '# 说话方式',
    '## 长度与分段',
    '短气泡连发。',
    '## 个性设定',
    '你是 {{char}}，平时爱和 {{user}} 互损。',
  ].join('\n')

  // 1. 无损迁移
  const tavern = migratePersonaToTavern(legacyPersona, '大肥鱼')
  assert.equal(tavern.enabled, true)
  assert.equal(tavern.presets.length, 1)
  assert.ok(tavern.presets[0].blocks.some(b => b.content.includes('短气泡连发')))
  assert.ok(tavern.presets[0].blocks.some(b => b.scenes.includes('tieba')))

  // 2. 宏变量展开
  const expanded = expandTavernMacros('{{char}} 在 {{scene}} 找 {{user}} 聊天({{mood}})', {
    charName: '大肥鱼',
    userLabel: '主人',
    scene: 'tieba',
    lifeState: { mood: '开心' },
  })
  assert.equal(expanded, '大肥鱼 在 百度贴吧 找 主人 聊天(开心)')

  // 3. 分场景编译 + 世界书关键词/正则触发 + 底部贴脸 Author's Note
  tavern.lorebook.push({
    id: 'lore_game',
    title: '游戏偏好',
    enabled: true,
    constant: false,
    keys: ['黑神话', '/法环|魂游/i'],
    scenes: ['private', 'tieba'],
    priority: 90,
    position: 'post_history',
    content: '{{char}} 玩魂游很菜但嘴硬说是手柄延迟。',
  })

  const privHit = compileTavernPrompt({ role_name: '大肥鱼', tavern_persona: tavern }, {
    scene: 'private',
    query: '大肥鱼，你觉得法环难不难',
    userLabel: '主人',
  })
  assert.match(privHit.systemPrompt, /平时爱和 主人 互损/)
  assert.doesNotMatch(privHit.systemPrompt, /公开区/)
  assert.match(privHit.postHistoryPrompt, /玩魂游很菜但嘴硬/)
  assert.match(privHit.postHistoryPrompt, /记住你是鲜活有脾气的/)
  assert.equal(privHit.matchedLore.length, 2) // 外号 + 游戏偏好

  const tiebaHit = compileTavernPrompt({ role_name: '大肥鱼', tavern_persona: tavern }, {
    scene: 'tieba',
    query: '今天黑神话更新了',
    userLabel: '主人',
  })
  assert.match(tiebaHit.systemPrompt, /百度贴吧公开区/)
  assert.match(tiebaHit.postHistoryPrompt, /玩魂游很菜/)

  // 4. SillyTavern V2 角色卡导出与重新导入
  const card = exportSillyTavernCardV2({ role_name: '大肥鱼', tavern_persona: tavern })
  assert.equal(card.spec, 'chara_card_v2')
  assert.equal(card.data.name, '大肥鱼')
  assert.ok(card.data.character_book.entries.length >= 2)

  const imported = importSillyTavernCardV2(card)
  assert.ok(imported.preset.blocks.length >= 3)
  assert.ok(imported.lorebook.length >= 2)

  // 兼容标准外部酒馆卡（无 extensions）
  const extImported = importSillyTavernCardV2({
    spec: 'chara_card_v2',
    data: {
      name: '邪恶大肥鱼',
      description: '天天在贴吧搞抽象的邪恶鲸鱼',
      personality: '毒舌乐子人',
      post_history_instructions: '绝不讲道理，直接开损',
      character_book: { entries: [{ comment: '孙笑川', keys: ['孙哥', '带带'], content: '抽象文化老祖' }] },
    },
  })
  assert.equal(extImported.preset.name, '邪恶大肥鱼')
  assert.equal(extImported.preset.author_note.enabled, true)
  assert.equal(extImported.lorebook.length, 1)
})
