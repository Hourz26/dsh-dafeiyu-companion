import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  normalizeRegion,
  validateImageUrl,
  stripBase64Prefix,
  boundOriginalQuestion,
  normalizeImageSearchResults,
  buildDeepSeekImageSearchBody,
  resolveDeepSeekSearchAuth,
  createDeepSeekImageSearcher,
  readLocalImageForSearch,
  isSupportedImageBytes,
  shortImageId,
  isSystemInjectedAttachmentName,
  collectSessionInboundImages,
  findSessionInboundImage,
  findInboundOriginalById,
} from '../lib/image-search.mjs'
import { selectCompanionSessionTools } from '../lib/dsh-bridge.mjs'

test('normalizeRegion validates bounds and omits full-frame [0,0,1,1]', () => {
  assert.equal(normalizeRegion(undefined), undefined)
  assert.equal(normalizeRegion({ x_min: 0, y_min: 0, x_max: 1, y_max: 1 }), undefined)
  assert.deepEqual(
    normalizeRegion({ x_min: 0.22, y_min: 0.56, x_max: 0.8, y_max: 1 }),
    { x_min: 0.22, y_min: 0.56, x_max: 0.8, y_max: 1 }
  )
  assert.throws(() => normalizeRegion({ x_min: 0.8, y_min: 0.2, x_max: 0.3, y_max: 0.9 }), /x_min < x_max/)
  assert.throws(() => normalizeRegion({ x_min: -0.1, y_min: 0, x_max: 0.5, y_max: 0.5 }), /0 到 1/)
  assert.throws(() => normalizeRegion({ x_min: 0, y_min: 0, x_max: 1.2, y_max: 1 }), /0 到 1/)
})

test('validateImageUrl rejects non-http protocols and embedded credentials', () => {
  assert.equal(validateImageUrl('https://example.com/a.jpg'), 'https://example.com/a.jpg')
  assert.throws(() => validateImageUrl('file:///etc/passwd'), /http\/https/)
  assert.throws(() => validateImageUrl('https://user:pass@example.com/a.jpg'), /用户名或密码/)
})

test('buildDeepSeekImageSearchBody builds valid image_to_image and text_to_image payloads', () => {
  const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1])
  const body = buildDeepSeekImageSearchBody({
    mode: 'image_to_image',
    imageBytes: bytes,
    region: { x_min: 0.2, y_min: 0.5, x_max: 0.8, y_max: 1 },
    oriQuestion: 'a'.repeat(200),
    count: 6,
  })
  assert.equal(body.type, 'image_to_image')
  assert.equal(body.count, 6)
  assert.equal(body.image.base64, bytes.toString('base64'))
  assert.deepEqual(body.image.region, { x_min: 0.2, y_min: 0.5, x_max: 0.8, y_max: 1 })
  assert.equal(body.ori_question.length, 128)
  assert.equal('query' in body, false)

  const t2i = buildDeepSeekImageSearchBody({ mode: 'text_to_image', query: '以撒的结合 妈妈', count: 5 })
  assert.equal(t2i.type, 'text_to_image')
  assert.equal(t2i.query, '以撒的结合 妈妈')
  assert.equal('image' in t2i, false)
  assert.throws(() => buildDeepSeekImageSearchBody({ mode: 'text_to_image', query: '  ' }), /必须提供/)
  assert.equal(stripBase64Prefix('data:image/jpeg;base64,ABCD=='), 'ABCD==')
  assert.equal(boundOriginalQuestion('  hello   world  '), 'hello world')
})

test('normalizeImageSearchResults deduplicates percent-encoding case variants and trims snippets', () => {
  const list = normalizeImageSearchResults({
    results: [
      {
        title: '开场动画',
        site_name: '灰机wiki',
        url: 'https://isaac.huijiwiki.com/wiki/%E5%BC%80%E5%9C%BA%E5%8A%A8%E7%94%BB',
        snippet: '在以撒的结合中，玩家在进入游戏时会观看一段开场动画。' + 'x'.repeat(300),
      },
      {
        title: '开场动画',
        site_name: '灰机wiki',
        url: 'https://isaac.huijiwiki.com/wiki/%e5%bc%80%e5%9c%ba%e5%8a%a8%e7%94%bb',
        snippet: '重复项应被去重',
      },
      {
        title: 'Mom',
        site_name: 'VS Battles Wiki',
        url: 'https://vsbattles.fandom.com/wiki/Mom',
        summary: 'Mom is the main antagonist of The Binding of Isaac.',
        image: { url: 'https://img.example/mom.png' },
      },
    ],
  }, { maxSnippetChars: 80 })

  assert.equal(list.length, 2)
  assert.equal(list[0].site, '灰机wiki')
  assert.ok(list[0].snippet.endsWith('…'))
  assert.ok(list[0].snippet.length <= 81)
  assert.equal(list[1].image_url, 'https://img.example/mom.png')
})

test('resolveDeepSeekSearchAuth prefers ctx.deepseekAuth and falls back to DEEPSEEK_API_KEY', async () => {
  let calledWith = null
  const mockAuth = {
    async authorize(req) {
      calledWith = req
      return {
        endpoint: 'https://api.deepseek.com/v1/tools/search',
        headers: { 'x-dsh-auth-token': 'tok-123' },
        kind: 'account',
      }
    },
  }
  const a1 = await resolveDeepSeekSearchAuth({ deepseekAuth: mockAuth, route: 'workbuddy', env: {} })
  assert.equal(a1.endpoint, 'https://api.deepseek.com/v1/tools/search')
  assert.equal(a1.headers['x-dsh-auth-token'], 'tok-123')
  assert.equal(calledWith.destination.path, '/v1/tools/search')

  const a2 = await resolveDeepSeekSearchAuth({ deepseekAuth: null, env: { DEEPSEEK_API_KEY: 'sk-test' } })
  assert.equal(a2.headers.authorization, 'Bearer sk-test')

  await assert.rejects(() => resolveDeepSeekSearchAuth({ deepseekAuth: null, env: {} }), /未找到可用的 DeepSeek 凭据/)
})

test('createDeepSeekImageSearcher dispatches POST and calls auth.reject on HTTP 401', async () => {
  let captured = null
  const searcher = createDeepSeekImageSearcher({
    fetchImpl: async (url, init) => {
      captured = { url, init }
      return new Response(JSON.stringify({
        type: 'image_to_image',
        results: [{ title: '开场动画', site_name: '灰机wiki', url: 'https://isaac.huijiwiki.com/wiki/1', snippet: '以撒的妈妈' }],
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    },
  })
  const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1])
  const res = await searcher.search({
    imageBytes: jpegBytes,
    region: { x_min: 0.2, y_min: 0.55, x_max: 0.8, y_max: 1 },
    env: { DEEPSEEK_API_KEY: 'sk-mock' },
  })
  assert.equal(res.ok, true)
  assert.equal(res.count, 1)
  assert.equal(res.results[0].title, '开场动画')
  assert.equal(captured.url, 'https://api.deepseek.com/v1/tools/search')
  const sentBody = JSON.parse(captured.init.body)
  assert.equal(sentBody.type, 'image_to_image')
  assert.deepEqual(sentBody.image.region, { x_min: 0.2, y_min: 0.55, x_max: 0.8, y_max: 1 })

  let rejected = false
  const searcher401 = createDeepSeekImageSearcher({
    fetchImpl: async () => new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 }),
  })
  await assert.rejects(() => searcher401.search({
    imageBytes: jpegBytes,
    deepseekAuth: {
      async authorize() {
        return {
          endpoint: 'https://api.deepseek.com/v1/tools/search',
          headers: { 'x-dsh-auth-token': 'bad' },
          kind: 'account',
          reject: async () => { rejected = true },
        }
      },
    },
  }), /HTTP 401/)
  assert.equal(rejected, true)
})

test('readLocalImageForSearch accepts valid JPEG and rejects non-image text files', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dfy-imgsearch-'))
  try {
    const imgPath = join(dir, 'ok.jpg')
    const txtPath = join(dir, 'secret.yaml')
    await writeFile(imgPath, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1]))
    await writeFile(txtPath, 'token: should-never-upload\n')

    const bytes = await readLocalImageForSearch(imgPath)
    assert.equal(isSupportedImageBytes(bytes), true)
    await assert.rejects(() => readLocalImageForSearch(txtPath), /不是支持的图片格式/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('selectCompanionSessionTools allows dafeiyu_image_search in both private and group chats, and restricts file read/write tools to owner private sessions', () => {
  assert.deepEqual(selectCompanionSessionTools(['dafeiyu_image_search', 'bash'], { isGroup: false }), ['dafeiyu_image_search'])
  assert.deepEqual(selectCompanionSessionTools(['dafeiyu_image_search', 'write'], { isGroup: true }), ['dafeiyu_image_search'])
  const all = ['read', 'read_image', 'write', 'edit', 'apply_patch', 'glob', 'grep', 'bash', 'web_search', 'web_fetch', 'dafeiyu_image_search', 'dafeiyu_media']
  const privOwner = selectCompanionSessionTools(all, { isGroup: false, isOwner: true })
  const privNonOwner = selectCompanionSessionTools(all, { isGroup: false, isOwner: false })
  const grp = selectCompanionSessionTools(all, { isGroup: true, isOwner: false })
  for (const t of ['read', 'write', 'edit', 'apply_patch', 'glob', 'grep']) {
    assert.ok(privOwner.includes(t), `owner private should include ${t}`)
    assert.equal(privNonOwner.includes(t), false, `non-owner private must NOT include ${t}`)
    assert.equal(grp.includes(t), false, `group must NOT include ${t}`)
  }
  assert.equal(privOwner.includes('bash'), false)
})

test('collectSessionInboundImages indexes user images newest-first, skips bot-injected images, and locates earlier image by id or index', async () => {
  assert.equal(shortImageId('sha256:d9043b0d78ec0a87c106989eceba7479d32e57fcd28d9794df29853e921adef1'), 'img_d9043b0d')
  assert.equal(isSystemInjectedAttachmentName('visual-memory-ma_046e7224a5bc'), true)
  assert.equal(isSystemInjectedAttachmentName('last-sent-sticker-呆 1'), true)
  assert.equal(isSystemInjectedAttachmentName('11FB5EA4517BEACDBE0F721EACBDE266.jpg'), false)

  const msgs = [
    {
      role: 'user',
      content: [
        { type: 'text', text: '大肥鱼' },
        { type: 'text', text: '【系统视觉回忆 · 非对方发送】...' },
        { type: 'image', attachment: { attachmentId: 'sha256:2e9f8c8916e2400d9a450ca1e0eceb54', name: 'visual-memory-ma_046e7224a5bc', width: 1280, height: 1920 } },
      ],
    },
    {
      role: 'user',
      content: [
        { type: 'text', text: '[对方发来的图片 #img_d9043b0d]' },
        { type: 'text', text: '不是，什么玩意吉蛙，我说的是这图里下面这个黑白的' },
        { type: 'image', attachment: { attachmentId: 'sha256:d9043b0d78ec0a87c106989eceba7479', name: '11FB5EA4517BEACDBE0F721EACBDE266.jpg', width: 640, height: 360 } },
        { type: 'text', text: '【系统回看 · 你自己发出的表情包，非对方发送】...' },
        { type: 'image', attachment: { attachmentId: 'sha256:d90e39e0ef010483f3dce8fc763f043f', name: 'last-sent-sticker-呆 1', width: 500, height: 500 } },
      ],
    },
    {
      role: 'user',
      content: [
        { type: 'text', text: '为啥网页版deepseek都认得出' },
        { type: 'image', attachment: { attachmentId: 'sha256:71f4cd35f967a72fdfe2279214a30bb5', name: 'E32C9D42.jpg', width: 873, height: 1920 } },
      ],
    },
  ]

  const items = collectSessionInboundImages(msgs)
  assert.equal(items.length, 2)
  assert.equal(items[0].index, 1)
  assert.equal(items[0].image_id, 'img_71f4cd35')
  assert.equal(items[1].index, 2)
  assert.equal(items[1].image_id, 'img_d9043b0d')
  assert.match(items[1].context, /下面这个黑白的/)

  // Lookup earlier Isaac image by short id, hex prefix, or 1-based index
  assert.equal(findSessionInboundImage(items, { imageId: 'img_d9043b0d' })?.image_id, 'img_d9043b0d')
  assert.equal(findSessionInboundImage(items, { imageId: 'd9043b0d' })?.image_id, 'img_d9043b0d')
  assert.equal(findSessionInboundImage(items, { index: 2 })?.image_id, 'img_d9043b0d')
  assert.equal(findSessionInboundImage(items, {})?.image_id, 'img_71f4cd35')

  // Disk fallback in inbound-originals
  const dir = await mkdtemp(join(tmpdir(), 'dfy-orig-'))
  try {
    const origDir = join(dir, 'inbound-originals')
    await import('node:fs/promises').then(fs => fs.mkdir(origDir, { recursive: true }))
    const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1])
    await writeFile(join(origDir, 'd9043b0d78ec0a87c106989e.jpg'), jpegBytes)
    const found = await findInboundOriginalById(dir, 'img_d9043b0d')
    assert.equal(found?.image_id, 'img_d9043b0d')
    assert.equal(found?.bytes?.byteLength, jpegBytes.byteLength)

    // Timestamped Beijing filename format: YYYYMMDD_HHMMSS_<sha8>.<ext>
    await writeFile(join(origDir, '20270101_153827_a1b2c3d4.jpg'), jpegBytes)
    const foundTs = await findInboundOriginalById(dir, 'img_a1b2c3d4e5f6')
    assert.equal(foundTs?.image_id, 'img_a1b2c3d4')
    assert.equal(foundTs?.name, '20270101_153827_a1b2c3d4.jpg')
    assert.equal(foundTs?.bytes?.byteLength, jpegBytes.byteLength)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
