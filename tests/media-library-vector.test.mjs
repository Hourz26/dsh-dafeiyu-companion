import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, existsSync, readFileSync, readdirSync, lstatSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { createMediaLibrary, formatTimestampImageFileName, formatShanghaiTimestamp } from '../lib/media-library.mjs'
import { formatMediaLine, extractMediaIdsFromText } from '../lib/shared/media-format.mjs'
import { createMemoryEngine } from '../lib/memory-engine/index.mjs'
import { DafeiyuStore } from '../lib/store.mjs'
import { LifeEngine } from '../lib/life.mjs'
import { DshCompanionBridge } from '../lib/dsh-bridge.mjs'

function makeFakeJpeg(seed = 1) {
  return Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, seed & 0xff, (seed >> 8) & 0xff, 0xff, 0xd9])
}

// Deterministic toy 4-dim semantic encoder for testing cosine vector recall
function fakeEmbed(texts) {
  return texts.map(raw => {
    const s = String(raw || '').toLowerCase()
    const v = [
      /(以撒|mom|妈妈|菜刀|简笔画|isaac)/.test(s) ? 1 : 0.05,
      /(大肥鱼|立绘|女仆|比心|鲸鱼)/.test(s) ? 1 : 0.05,
      /(贴吧|开箱|显卡|图拉丁)/.test(s) ? 1 : 0.05,
      /(小猫|宠物|三花|猫猫)/.test(s) ? 1 : 0.05,
    ]
    const n = Math.hypot(...v) || 1
    return Float32Array.from(v.map(x => x / n))
  })
}

test('media-library ingests inbound & tieba images, embeds vectors, and recalls ID + file_path with strict scope isolation', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dfy-ml-vec-'))
  const db = new DatabaseSync(join(dir, 'test.sqlite'))
  try {
    const lib = createMediaLibrary({
      store: { db, dataDir: dir },
      embedTexts: async texts => fakeEmbed(texts),
      getEmbeddingModel: () => 'test-bge-m3',
      describeImage: async ({ contextText }) => ({
        label: '以撒妈妈梗图',
        caption: `红底金字梗图，下方黑白简笔画 Mom 举刀（${contextText || '自动描述'}）`,
        keywords: '以撒,Mom,简笔画',
      }),
    })

    // 1. Ingest private inbound image (auto-caption + auto-embed in background)
    const privImg = await lib.ingestObservedImage({
      bytes: makeFakeJpeg(101),
      mediaType: 'image/jpeg',
      contextText: '这是以撒里的妈妈',
      role: 'inbound',
      scopeId: 'private:3351763568',
      source: 'qq_private',
      autoCaption: true,
    })
    assert.ok(privImg?.id?.startsWith('ma_'))

    // 2. Ingest Tieba image (global scope)
    const tiebaImg = await lib.ingestObservedImage({
      bytes: makeFakeJpeg(202),
      mediaType: 'image/jpeg',
      label: '图拉丁显卡开箱',
      caption: '图拉丁吧捡垃圾显卡开箱图',
      role: 'tieba',
      scopeId: 'global',
      source: 'tieba',
      autoCaption: false,
    })
    assert.ok(tiebaImg?.id?.startsWith('ma_'))

    // 3. Save self_appearance image (global scope)
    const selfImg = await lib.saveAsset({
      bytes: makeFakeJpeg(303),
      mediaType: 'image/jpeg',
      label: '大肥鱼比心',
      caption: '蓝发蓝瞳鲸鱼娘女仆装比心',
      keywords: '大肥鱼,鲸鱼娘,女仆装,比心',
      roles: ['self_appearance', 'memory'],
      category: 'self_appearance',
      scopeId: 'global',
      syncToPhone: false,
    })
    await lib.embedAsset(selfImg.id)

    // 4. Save a pure sticker (must NEVER appear in visual memory recall)
    const sticker = await lib.saveAsset({
      bytes: makeFakeJpeg(404),
      mediaType: 'image/jpeg',
      label: '以撒哭哭表情包',
      caption: '以撒哭哭',
      roles: ['sticker'],
      category: 'sticker',
      scopeId: 'global',
      syncToPhone: false,
    })
    await lib.embedAsset(sticker.id)

    // Wait briefly for serialized async enrichment queue
    await new Promise(r => setTimeout(r, 80))

    // Verify private recall by vector hits the Isaac inbound image (with ID + file_path) and NOT sticker
    const [qVecIsaac] = fakeEmbed(['前面那张以撒妈妈简笔画'])
    const recPriv = lib.recallForPrompt({
      query: '前面那张以撒妈妈简笔画',
      queryVector: qVecIsaac,
      scopeId: 'private:3351763568',
      limit: 2,
    })
    assert.equal(recPriv.items.length, 1)
    assert.equal(recPriv.items[0].id, privImg.id)
    assert.ok(recPriv.promptBlock.includes(privImg.file_path))
    assert.ok(recPriv.promptBlock.includes('read_image'))
    assert.ok(recPriv.promptBlock.includes('dafeiyu_image_search(file_path='))

    // Verify strict group privacy isolation: group scope must NEVER recall private:3351763568 image!
    const recGroup = lib.recallForPrompt({
      query: '前面那张以撒妈妈简笔画',
      queryVector: qVecIsaac,
      scopeId: 'group:99999',
      limit: 2,
    })
    assert.equal(recGroup.items.some(it => it.id === privImg.id), false)

    // Verify Tieba image (global) IS recalled in group scope
    const [qVecGpu] = fakeEmbed(['图拉丁捡垃圾显卡开箱'])
    const recTieba = lib.recallForPrompt({
      query: '图拉丁捡垃圾显卡开箱',
      queryVector: qVecGpu,
      scopeId: 'group:99999',
      limit: 2,
    })
    assert.equal(recTieba.items[0]?.id, tiebaImg.id)

    // Verify self_appearance is NOT falsely recalled when user only calls name "大肥鱼" without appearance cue
    const [qVecNameOnly] = fakeEmbed(['今天吃什么'])
    const recNameOnly = lib.recallForPrompt({
      query: '大肥鱼',
      queryVector: qVecNameOnly,
      scopeId: 'private:3351763568',
      limit: 2,
    })
    assert.equal(recNameOnly.items.some(it => it.id === selfImg.id), false)

    // Verify self_appearance IS recalled when user actually asks about appearance
    const [qVecLook] = fakeEmbed(['你长啥样，女仆装立绘'])
    const recLook = lib.recallForPrompt({
      query: '你长啥样',
      queryVector: qVecLook,
      scopeId: 'private:3351763568',
      limit: 2,
    })
    assert.equal(recLook.items[0]?.id, selfImg.id)

    // Verify lookup by sha256 short id ("img_xxxxxxxx") works via lib.get()
    const shortId = `img_${privImg.sha256.slice(0, 8)}`
    assert.equal(lib.get(shortId)?.id, privImg.id)

    // Verify markUsed increments use_count and updates last_used_at
    const beforeUse = lib.get(privImg.id)?.use_count || 0
    assert.equal(lib.markUsed(privImg.id), true)
    assert.equal(lib.get(privImg.id)?.use_count, beforeUse + 1)
    assert.ok((lib.get(privImg.id)?.last_used_at || 0) > 0)
    assert.equal(lib.markUsed('ma_nonexistent'), false)
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('backfillInboundOriginals renames legacy hex files to Beijing timestamp names and updates media_assets idempotently', () => {
  assert.equal(formatTimestampImageFileName({ timestampMs: Date.UTC(2027, 0, 1, 7, 38, 27), sha256: '9e3079dc3538a285', ext: 'jpg' }), '20270101_153827_9e3079dc.jpg')
  assert.equal(formatShanghaiTimestamp(Date.UTC(2027, 0, 1, 7, 38, 27)), '2027-01-01 15:38:27')

  const dir = mkdtempSync(join(tmpdir(), 'dfy-ml-bf-'))
  const db = new DatabaseSync(join(dir, 'test.sqlite'))
  try {
    const origDir = join(dir, 'inbound-originals')
    mkdirSync(origDir, { recursive: true })
    writeFileSync(join(origDir, 'aabbccdd1122334455667788.jpg'), makeFakeJpeg(7))
    writeFileSync(join(origDir, 'notes.txt'), 'not an image')

    const lib = createMediaLibrary({ store: { db, dataDir: dir } })
    const r1 = lib.backfillInboundOriginals()
    assert.equal(r1.scanned, 1)
    assert.equal(r1.inserted, 1)
    assert.equal(r1.renamed, 1)
    const rows = lib.list({ role: 'inbound' })
    assert.equal(rows.length, 1)
    assert.match(rows[0].file_path, /\/\d{8}_\d{6}_[a-f0-9]{8}\.jpg$/)

    const r2 = lib.backfillInboundOriginals()
    assert.equal(r2.inserted, 0)
    assert.equal(r2.renamed, 0)
    assert.equal(lib.get(rows[0].file_path)?.id, rows[0].id)
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Phase 1 & 2: unified tags, workspace INDEX.md + symlinks, canonical format, dafeiyu_media send/tag, AGI mem_media_links & Dreaming hook', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dfy-unified-media-'))
  const wsDir = join(dir, 'workspaces', 'home')
  mkdirSync(wsDir, { recursive: true })
  const store = new DafeiyuStore(dir)
  const memEngine = createMemoryEngine({
    dbPath: join(dir, 'memory-engine.sqlite'),
    enableTimers: false,
    embedder: async t => fakeEmbed([t])[0],
  })
  memEngine.init()
  const life = new LifeEngine({ store })
  try {
    // 1. Canonical format + media ID extractor
    const line = formatMediaLine({
      action: '对方发',
      id: 'ma_bc62f8367a14d4ce',
      at: Date.UTC(2027, 0, 1, 2, 9, 0),
      tags: ['inbound', '孙笑川'],
      label: '孙笑川黑西装抬腿舞',
      filePath: '/tmp/20261227_184745_bc62f836.gif',
    })
    assert.match(line, /^\[图:对方发 ma_bc62f8367a14d4ce \| 01-01 10:09 \| #inbound #孙笑川 \| 孙笑川黑西装抬腿舞 \| \/tmp\/20261227_184745_bc62f836\.gif\]$/)
    assert.deepEqual(extractMediaIdsFromText(`刚才发的 ${line}`), ['ma_bc62f8367a14d4ce'])

    // 2. Wire DshCompanionBridge with unified dafeiyu_media & always-mounted dafeiyu_image_search
    const tools = new Map()
    const toolWhens = new Map()
    const sentMedia = []
    const bridge = new DshCompanionBridge({
      ctx: {
        systemPrompt: { section() {}, context() {} },
        tools: {
          register(spec, opts) {
            tools.set(spec.name, spec)
            toolWhens.set(spec.name, opts?.when)
          },
        },
        on() {},
      },
      store,
      life,
      memoryAdapter: {
        beforeReply: opts => memEngine.recall(opts),
        linkMediaToEntity: opts => memEngine.linkMediaToEntity(opts),
        runDreamCycle: opts => memEngine.runDreamCycle(opts),
      },
      sendSticker: async (target, filePath, opts) => {
        sentMedia.push({ target, filePath, asSticker: opts?.asSticker })
      },
    })
    bridge.install()

    assert.ok(tools.has('dafeiyu_media'), '应注册统一 dafeiyu_media')
    assert.ok(tools.has('dafeiyu_image_search'), 'dafeiyu_image_search 应常驻注册')
    assert.equal(tools.has('dafeiyu_gallery'), false, '应移除冗余 dafeiyu_gallery')
    assert.equal(tools.has('dafeiyu_sticker'), false, '应移除冗余 dafeiyu_sticker')
    assert.equal(tools.has('dafeiyu_meme'), false, '应移除冗余 dafeiyu_meme')
    assert.equal(tools.has('dafeiyu_meme_forge'), false, '应移除冗余 dafeiyu_meme_forge')

    const privExec = { agent: { session: { id: 'dafeiyu-qq-private-3351763568' } } }
    const grpExec = { agent: { session: { id: 'dafeiyu-qq-group-888888' } } }
    assert.equal(toolWhens.get('dafeiyu_image_search')(privExec), true)
    assert.equal(toolWhens.get('dafeiyu_image_search')(grpExec), true)

    // 3. Tag an inbound image with multi-tags -> creates INDEX.md + by-tag symlinks + AGI mem_media_links
    const imgBytes = makeFakeJpeg(77)
    bridge.lastInboundImage.set('dafeiyu-qq-private-3351763568', {
      bytes: imgBytes,
      mediaType: 'image/jpeg',
      name: 'dank1ng.jpg',
    })
    const mediaExec = tools.get('dafeiyu_media').execute
    const tagRes = await mediaExec({
      operation: 'tag',
      label: 'DANK1NG',
      caption: '中国CS2选手抱臂定妆照',
      tags: ['memory', 'CS2选手', 'DANK1NG'],
    }, privExec)
    assert.equal(tagRes.ok, true)
    assert.ok(tagRes.id.startsWith('ma_'))
    assert.ok(tagRes.roles.includes('memory'))
    assert.ok(tagRes.tags.includes('CS2选手'))

    // Sync workspace INDEX.md & by-tag symlinks explicitly and inspect
    const idxRes = bridge.mediaLibrary.syncWorkspaceIndex()
    assert.equal(idxRes.ok, true)
    const indexMd = readFileSync(join(store.workspaceDir, 'media', 'INDEX.md'), 'utf8')
    assert.ok(indexMd.includes(tagRes.id))
    assert.ok(indexMd.includes('DANK1NG'))
    assert.ok(indexMd.includes('#CS2选手'))
    const cs2Dir = join(store.workspaceDir, 'media', 'by-tag', 'CS2选手')
    assert.equal(existsSync(cs2Dir), true)
    const links = readdirSync(cs2Dir)
    assert.equal(links.length, 1)
    assert.equal(lstatSync(join(cs2Dir, links[0])).isSymbolicLink(), true)

    // 4. Send specific photo by file_path -> HD original (asSticker=false) & unified [图:我发 ...] in timeline
    const sendRes = await mediaExec({
      operation: 'send',
      file_path: tagRes.file_path,
    }, privExec)
    assert.equal(sendRes.ok, true)
    assert.equal(sendRes.sent, true)
    assert.equal(sendRes.as_sticker, false)
    assert.equal(sentMedia.length, 1)
    assert.equal(sentMedia[0].asSticker, false)
    assert.match(sendRes.line, /^\[图:我发 ma_/)
    const timeline = store.recentTimeline('3351763568', 5)
    assert.ok(timeline.some(t => t.role === 'assistant' && t.content.includes('[图:我发') && t.content.includes(tagRes.id)))

    // 5. Group privacy gate blocks sending private-scoped photo
    const privOnly = await bridge.mediaLibrary.saveAsset({
      bytes: makeFakeJpeg(88),
      mediaType: 'image/jpeg',
      label: '主人私密截图',
      roles: ['inbound'],
      scopeId: 'private:3351763568',
      syncToPhone: false,
    })
    const grpBlocked = await mediaExec({
      operation: 'send',
      file_path: privOnly.file_path,
    }, grpExec)
    assert.equal(grpBlocked.ok, false)
    assert.match(grpBlocked.reason, /严禁外发私聊图片/)

    // 6. AGI mem_media_links recall: mentioning "DANK1NG" recalls linked mediaId even without saying "图片"
    const rec = await memEngine.recall({
      personaId: 'default',
      sessionId: 'dafeiyu-qq-private-3351763568',
      query: 'DANK1NG 最近打比赛怎么样',
      mediaScopeId: 'private:3351763568',
    })
    assert.ok(rec.linkedMediaIds.includes(tagRes.id), 'AGI 实体命中应通过 mem_media_links 带出关联图片 ID')
    const promptRec = bridge.mediaLibrary.recallForPrompt({
      query: 'DANK1NG 最近打比赛怎么样',
      scopeId: 'private:3351763568',
      linkedMediaIds: rec.linkedMediaIds,
    })
    assert.equal(promptRec.items[0]?.id, tagRes.id)
    assert.match(promptRec.promptBlock, /\[图:记忆 ma_/)

    // 7. Dreaming Light stage invokes mediaLibrary.maintain()
    let maintained = false
    const dreamRes = await memEngine.runDreamCycle({
      personaId: 'default',
      onLightMediaMaintain: async () => {
        maintained = true
        return bridge.mediaLibrary.maintain()
      },
    })
    assert.equal(maintained, true)
    assert.equal(dreamRes.light.mediaMaintained?.ok, true)

    // 8. Inbound image captioned as "表情包：..." auto-tags #meme with auto_send=0; explicit tag(['sticker']) promotes auto_send=1
    const autoMeme = await bridge.mediaLibrary.ingestObservedImage({
      bytes: makeFakeJpeg(99),
      mediaType: 'image/jpeg',
      caption: '表情包：震惊赞叹，这期神了！',
      scopeId: 'private:3351763568',
      source: 'qq_private',
      autoCaption: false,
    })
    assert.ok(autoMeme.roles.includes('inbound'))
    assert.ok(autoMeme.roles.includes('meme'))
    assert.equal(autoMeme.auto_send, 0)
    const promoted = await bridge.mediaLibrary.setTags(autoMeme.id, { addTags: ['sticker'], removeTags: ['meme'] })
    assert.ok(promoted.roles.includes('sticker'))
    assert.equal(promoted.auto_send, 1)
  } finally {
    memEngine.close()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
