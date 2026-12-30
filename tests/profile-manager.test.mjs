import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  ProfileManager,
  makeSessionPrefix,
  privateSessionId,
  groupSessionId,
  matchPrivateSessionId,
  matchGroupSessionId,
  isAnyCompanionSessionId,
} from '../lib/profile-manager.mjs'
import { DafeiyuStore } from '../lib/store.mjs'
import { TtsEngine } from '../lib/tts-engine.mjs'
import { isDafeiyuCompanionSession } from '../lib/compaction.mjs'
import { apply as applyPlugin } from '../index.js'

test('Session ID namespacing preserves default compatibility and isolates non-default cards', () => {
  assert.equal(makeSessionPrefix('default'), 'dafeiyu')
  assert.equal(privateSessionId('default', '3351763568'), 'dafeiyu-qq-private-3351763568')
  assert.equal(groupSessionId('default', '601649385'), 'dafeiyu-qq-group-601649385')
  assert.equal(matchPrivateSessionId('dafeiyu-qq-private-3351763568', 'default'), '3351763568')
  assert.equal(matchGroupSessionId('dafeiyu-qq-group-601649385', 'default'), '601649385')

  assert.equal(makeSessionPrefix('evil_otto'), 'dafeiyu-p-evil_otto')
  assert.equal(privateSessionId('evil_otto', '3351763568'), 'dafeiyu-p-evil_otto-qq-private-3351763568')
  assert.equal(groupSessionId('evil_otto', '601649385'), 'dafeiyu-p-evil_otto-qq-group-601649385')
  assert.equal(matchPrivateSessionId('dafeiyu-p-evil_otto-qq-private-3351763568', 'evil_otto'), '3351763568')
  assert.equal(matchPrivateSessionId('dafeiyu-qq-private-3351763568', 'evil_otto'), null)
  assert.equal(matchPrivateSessionId('dafeiyu-p-evil_otto-qq-private-3351763568', 'default'), null)

  assert.equal(isAnyCompanionSessionId('dafeiyu-qq-private-3351763568'), true)
  assert.equal(isAnyCompanionSessionId('dafeiyu-p-evil_otto-qq-group-601649385'), true)
  assert.equal(isDafeiyuCompanionSession('dafeiyu-p-evil_otto-qq-private-3351763568'), true)
})

test('ProfileManager creates isolated character cards, inherits infra & secrets, isolates settings/memories, and soft-deletes', () => {
  const root = mkdtempSync(join(tmpdir(), 'dfy-profiles-test-'))
  try {
    // Seed default store with owner settings, memories, secrets, and a meme file
    const defStore = new DafeiyuStore(root)
    defStore.updateSettings({
      role_name: '大肥鱼',
      persona: '我是原版大肥鱼',
      onebot: { enabled: true, url: 'ws://127.0.0.1:3001', owner_qq: '3351763568', allowed_group_qqs: ['601649385'] },
      tts: { enabled: true, breeze_enabled: true, breeze_voice_id: 'voc_dafeiyu_orig', breeze_fallback_local: true },
    })
    defStore.addMemory({ target_qq: '3351763568', kind: 'fact', content: '主人喜欢喝乌龙茶', weight: 1 })
    defStore.addDiary({ date: '2026-12-30', kind: 'diary', content: '原版日记' })
    const secretDir = join(root, '.secrets')
    mkdirSync(secretDir, { recursive: true })
    writeFileSync(join(secretDir, 'breeze-api-key.txt'), 'brz_test_secret_123', 'utf8')
    defStore.setTiebaCookie('BDUSS=abc123; STOKEN=xyz789')
    const memeDir = join(root, 'memes')
    mkdirSync(memeDir, { recursive: true })
    const origMemePath = join(memeDir, 'sun.jpg')
    writeFileSync(origMemePath, 'fake-jpg-bytes')
    defStore.db.prepare(`
      INSERT INTO meme_assets (id, name, vibe, tags, caption, visible_text, use_when, file_path, media_type, source_type, content_hash, created_at)
      VALUES ('m1', '孙笑川比耶', '抽象', '孙笑川', '比耶', '', '整活', ?, 'image/jpeg', 'custom', 'hash1', 1000)
    `).run(origMemePath)
    defStore.close()

    const pm = new ProfileManager(root)
    assert.equal(pm.getActiveId(), 'default')
    assert.equal(pm.listProfiles().length, 1)
    assert.equal(pm.getActiveProfile().name, '大肥鱼')

    // Create chaotic evil OTTO card
    const { profile: evil, copiedAssets } = pm.createProfile({
      id: 'evil_otto',
      name: '邪恶电棍鱼',
      avatar_emoji: '⚡',
      mode: 'fresh',
      template_id: 'evil_otto',
      inherit_connections: true,
      copy_media_assets: true,
      breeze_voice_id: 'voc_otto_demo',
    })
    assert.equal(evil.id, 'evil_otto')
    assert.equal(copiedAssets.memes, 1)

    const evilDir = pm.resolveDataDir(evil)
    assert.notEqual(evilDir, root)
    assert.equal(existsSync(join(evilDir, 'dafeiyu.sqlite')), true)

    // Open evil store and verify full isolation + infra inheritance
    const evilStore = new DafeiyuStore(evilDir, { rootDataDir: root, profileId: evil.id })
    const es = evilStore.getSettings()
    assert.equal(es.role_name, '邪恶电棍鱼')
    assert.match(es.persona, /邪恶电棍鱼/)
    assert.equal(es.onebot.owner_qq, '3351763568')
    assert.equal(es.tts.breeze_voice_id, 'voc_otto_demo')
    assert.equal(es.tts.breeze_fallback_local, false)
    assert.equal(evilStore.privateSessionId('3351763568'), 'dafeiyu-p-evil_otto-qq-private-3351763568')
    assert.equal(evilStore.listMemories({ target_qq: '3351763568' }).length, 0)
    assert.equal(evilStore.listDiaries().length, 0)
    assert.equal(evilStore.getTiebaCookie(), 'BDUSS=abc123; STOKEN=xyz789')

    // Verify TtsEngine reads breeze key cleanly on new profile
    const tts = new TtsEngine({ store: evilStore })
    assert.equal(tts._breezeConfig().ready, true)

    // Verify deleting copied meme in evil card does NOT delete default card's original file!
    const evilMeme = evilStore.getMeme('m1')
    assert.ok(evilMeme)
    assert.notEqual(evilMeme.file_path, origMemePath)
    evilStore.deleteMeme('m1')
    assert.equal(existsSync(origMemePath), true)
    assert.equal(readFileSync(origMemePath, 'utf8'), 'fake-jpg-bytes')
    evilStore.close()

    // Default card remains completely untouched
    const defAgain = new DafeiyuStore(root)
    assert.equal(defAgain.getSettings().role_name, '大肥鱼')
    assert.equal(defAgain.getSettings().tts.breeze_voice_id, 'voc_dafeiyu_orig')
    assert.equal(defAgain.listMemories({ target_qq: '3351763568' }).length, 1)
    defAgain.close()

    // Switch, update, soft-delete
    pm.setActiveId('evil_otto')
    assert.equal(pm.getActiveId(), 'evil_otto')
    pm.updateProfile('evil_otto', { name: '混沌电棍鱼' })
    assert.equal(pm.getProfile('evil_otto').name, '混沌电棍鱼')

    assert.throws(() => pm.deleteProfile('default'), /默认角色卡受保护/)
    pm.deleteProfile('evil_otto')
    assert.equal(pm.getActiveId(), 'default')
    assert.equal(pm.listProfiles().length, 1)
    assert.equal(existsSync(evilDir), false)
    assert.equal(existsSync(join(root, 'profiles', '.trash')), true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('apply() dynamic admin gateway hot-swaps character cards end-to-end without leaking routes or memories', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dfy-hotswap-test-'))
  const registeredExact = new Map()
  const registeredPrefix = new Map()
  const registeredTools = new Map()
  const registeredSections = new Map()
  const registeredContexts = new Map()

  const mockCtx = {
    logger: { info() {}, warn() {}, error() {} },
    webServer: {
      register(spec) {
        if (spec.kind === 'exact') {
          registeredExact.set(spec.path, spec.handler)
          return () => registeredExact.delete(spec.path)
        }
        registeredPrefix.set(spec.path, spec.handler)
        return () => registeredPrefix.delete(spec.path)
      },
    },
    systemPrompt: {
      section(def) {
        assert.equal(registeredSections.has(def.name), false, `duplicate section registration: ${def.name}`)
        registeredSections.set(def.name, def)
        return () => registeredSections.delete(def.name)
      },
      context(def) {
        assert.equal(registeredContexts.has(def.name), false, `duplicate context registration: ${def.name}`)
        registeredContexts.set(def.name, def)
        return () => registeredContexts.delete(def.name)
      },
    },
    tools: {
      register(def, opts) {
        assert.equal(registeredTools.has(def.name), false, `duplicate tool registration: ${def.name}`)
        registeredTools.set(def.name, { def, opts })
        return () => registeredTools.delete(def.name)
      },
    },
    on() { return () => {} },
    get(k) { return this[k] },
  }

  const callRoute = async (method, path, body = null) => {
    const handler = registeredExact.get(path)
    assert.ok(handler, `route missing: ${path}`)
    let status = 200
    let raw = ''
    const req = {
      method,
      url: path,
      headers: {},
      socket: { remoteAddress: '127.0.0.1' },
      body: body ? JSON.stringify(body) : '{}',
    }
    const res = {
      writableEnded: false,
      writeHead(code) { status = code },
      end(chunk) { raw += String(chunk || ''); this.writableEnded = true },
    }
    await handler(req, res)
    return { status, json: JSON.parse(raw) }
  }

  let dispose = null
  try {
    dispose = await applyPlugin(mockCtx, { dataDir: root })
    const toolCountBefore = registeredTools.size
    assert.ok(toolCountBefore > 0)

    const s0 = await callRoute('GET', '/api/dafeiyu/v1/snapshot')
    assert.equal(s0.status, 200)
    assert.equal(s0.json.character_cards.active_id, 'default')

    // Create + immediately hot-switch to evil_otto
    const c1 = await callRoute('POST', '/api/dafeiyu/v1/character-cards/create', {
      id: 'evil_otto',
      name: '邪恶电棍鱼',
      avatar_emoji: '⚡',
      mode: 'fresh',
      template_id: 'evil_otto',
      switch_now: true,
    })
    assert.equal(c1.status, 200)
    assert.equal(c1.json.ok, true)
    assert.equal(c1.json.switched, true)
    assert.equal(c1.json.active_id, 'evil_otto')
    assert.equal(registeredTools.size, toolCountBefore)

    const s1 = await callRoute('GET', '/api/dafeiyu/v1/snapshot')
    assert.equal(s1.json.character_cards.active_id, 'evil_otto')
    assert.equal(s1.json.settings.role_name, '邪恶电棍鱼')
    assert.match(s1.json.settings.persona, /邪恶电棍鱼/)

    // Switch back to default
    const sw = await callRoute('POST', '/api/dafeiyu/v1/character-cards/switch', { id: 'default' })
    assert.equal(sw.status, 200)
    assert.equal(sw.json.active_id, 'default')
    assert.equal(registeredTools.size, toolCountBefore)

    const s2 = await callRoute('GET', '/api/dafeiyu/v1/snapshot')
    assert.equal(s2.json.character_cards.active_id, 'default')
    assert.equal(s2.json.settings.role_name, s0.json.settings.role_name)

    // Enable co-resident split-scene routing: qq_private -> default, everything else -> evil_otto
    const rtRes = await callRoute('POST', '/api/dafeiyu/v1/character-cards/routing', {
      enabled: true,
      qq_private: 'default',
      qq_group: 'evil_otto',
      wechat: 'evil_otto',
      tieba: 'evil_otto',
      bilibili: 'evil_otto',
    })
    assert.equal(rtRes.status, 200)
    assert.equal(rtRes.json.ok, true)
    assert.equal(rtRes.json.scene_routing.enabled, true)
    assert.deepEqual(rtRes.json.mounted_ids.sort(), ['default', 'evil_otto'])
    // Tool names and systemPrompt sections MUST stay single-registered (zero collisions!)
    assert.equal(registeredTools.size, toolCountBefore)
    assert.equal(registeredSections.size, 1)

    // Verify BridgeMultiplexer dispatches private QQ prompt to default and group QQ prompt to evil_otto!
    const personaSec = registeredSections.get('dafeiyu:persona')
    const defPrompt = personaSec.text({ agent: { session: { id: 'dafeiyu-qq-private-3351763568', header: { id: 'dafeiyu-qq-private-3351763568' } } } })
    const evilPrompt = personaSec.text({ agent: { session: { id: 'dafeiyu-p-evil_otto-qq-group-601649385', header: { id: 'dafeiyu-p-evil_otto-qq-group-601649385' } } } })
    assert.ok(defPrompt && !defPrompt.includes('邪恶电棍鱼'))
    assert.match(evilPrompt, /邪恶电棍鱼/)
  } finally {
    if (dispose) await dispose()
    rmSync(root, { recursive: true, force: true })
  }
})

test('TtsEngine breeze_voice_pool selects voices 50/50 with per-voice instructions', () => {
  const root = mkdtempSync(join(tmpdir(), 'dfy-tts-pool-'))
  try {
    const store = new DafeiyuStore(root)
    store.updateSettings({
      tts: {
        enabled: true,
        breeze_enabled: true,
        breeze_api_key: 'brz_fake_key',
        breeze_auto_instructions: false,
        breeze_voice_id: 'voc_otto',
        breeze_voice_pool: [
          { voice_id: 'voc_otto', weight: 0.5, label: '电棍', instructions: '急促讽刺男声' },
          { voice_id: 'voc_sun', weight: 0.5, label: '孙笑川', instructions: '川渝嘴硬男声' },
        ],
      },
    })
    const tts = new TtsEngine({ store })
    const b = tts._breezeConfig()
    assert.equal(b.ready, true)
    assert.equal(b.voicePool.length, 2)
    const p1 = tts._pickBreezeVoice(b, () => 0.1)
    const p2 = tts._pickBreezeVoice(b, () => 0.75)
    assert.equal(p1.voice_id, 'voc_otto')
    assert.equal(p1.instructions, '急促讽刺男声')
    assert.equal(p2.voice_id, 'voc_sun')
    assert.equal(p2.instructions, '川渝嘴硬男声')
    store.close()
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
