import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DafeiyuStore } from '../lib/store.mjs'
import { OneBotClient, extractOneBotMessage, sanitizeFileName } from '../lib/onebot.mjs'
import { parseQqJsonCard, parseQqXmlCard, resolveAndFormatCards, cleanShareUrl, expandShortLink } from '../lib/qq-card-parser.mjs'
import { PrivateChatPipeline } from '../lib/chat-pipeline.mjs'

test('QQ 小程序卡片解析：B站 b23.tv 短链展开与路径还原', async () => {
  // 1. 带 b23.tv 的 B站小程序卡片
  const biliShortCard = {
    app: 'com.tencent.miniapp_01',
    prompt: '[QQ小程序]哔哩哔哩',
    meta: {
      detail_1: {
        appid: '1109937557',
        title: '哔哩哔哩',
        desc: '【装机实测】2000元捡垃圾配出4K游戏神机',
        qqdocurl: 'https://b23.tv/AbCdEfG?share_medium=android&share_source=qq&bbid=12345',
        url: 'm.q.qq.com/a/s/123456',
      },
    },
  }
  const parsed1 = parseQqJsonCard(JSON.stringify(biliShortCard))
  assert.equal(parsed1.platform, 'B站')
  assert.equal(parsed1.title, '【装机实测】2000元捡垃圾配出4K游戏神机')
  assert.equal(parsed1.url, 'https://b23.tv/AbCdEfG')

  const mockFetch = async (url) => {
    assert.equal(url, 'https://b23.tv/AbCdEfG')
    return {
      status: 302,
      headers: new Headers({
        location: 'https://www.bilibili.com/video/BV1xx411c7mD?p=2&vd_source=abc&spm_id_from=333.1007',
      }),
    }
  }
  const formatted = await resolveAndFormatCards([parsed1], { fetchImpl: mockFetch })
  assert.match(formatted, /\[B站分享卡片\]/)
  assert.match(formatted, /https:\/\/www\.bilibili\.com\/video\/BV1xx411c7mD\?p=2/)
  assert.doesNotMatch(formatted, /vd_source|spm_id_from/)

  // 2. 只有小程序内部路径的 B站卡片
  const biliPathCard = {
    app: 'com.tencent.miniapp_01',
    meta: {
      detail_1: {
        appid: '1109937557',
        title: '哔哩哔哩',
        desc: '纯路径测试视频',
        url: 'pages/video/video?bvid=BV1Q541167Qg',
      },
    },
  }
  const parsed2 = parseQqJsonCard(biliPathCard)
  assert.equal(parsed2.platform, 'B站')
  assert.equal(parsed2.url, 'https://www.bilibili.com/video/BV1Q541167Qg')
})

test('QQ 小程序卡片解析：贴吧帖子/吧主页路径还原与链接清洗', async () => {
  const tiebaThreadCard = {
    app: 'com.tencent.miniapp_01',
    meta: {
      detail_1: {
        appid: '1108291530',
        title: '百度贴吧',
        desc: '老哥们帮看看这个配置值不值',
        url: 'pages/pb/pb?tid=9123456789&from=qq',
      },
    },
  }
  const p1 = parseQqJsonCard(tiebaThreadCard)
  assert.equal(p1.platform, '贴吧')
  assert.equal(p1.url, 'https://tieba.baidu.com/p/9123456789')

  const tiebaForumCard = {
    app: 'com.tencent.miniapp_01',
    meta: {
      detail_1: {
        title: '百度贴吧',
        desc: '图拉丁吧',
        url: 'pages/frs/frs?kw=图拉丁',
      },
    },
  }
  const p2 = parseQqJsonCard(tiebaForumCard)
  assert.equal(p2.platform, '贴吧')
  assert.equal(p2.url, 'https://tieba.baidu.com/f?kw=%E5%9B%BE%E6%8B%89%E4%B8%81')

  // 清洗带追踪参数的贴吧链接
  assert.equal(
    cleanShareUrl('https://tieba.baidu.com/p/8888777766?share=9105&fr=sharewise&share_from=qq'),
    'https://tieba.baidu.com/p/8888777766',
  )

  // XML 卡片解析 + 非白名单短链不发外网请求
  const xml = '<msg serviceID="1" url="https://tieba.baidu.com/p/77665544?fr=qq" brief="[分享] 贴吧热帖"><item><title>贴吧热帖标题</title><summary>来看看这个</summary></item><source name="百度贴吧"/></msg>'
  const p3 = parseQqXmlCard(xml)
  assert.equal(p3.platform, '贴吧')
  assert.equal(p3.url, 'https://tieba.baidu.com/p/77665544')

  let fetched = false
  const untouched = await expandShortLink('https://internal.example.local/secret', {
    fetchImpl: async () => { fetched = true; return {} },
  })
  assert.equal(fetched, false)
  assert.equal(untouched, 'https://internal.example.local/secret')
})

test('extractOneBotMessage 同时提取 file 与 json 卡片段', () => {
  const frame = {
    message: [
      { type: 'text', data: { text: '你看这个' } },
      { type: 'file', data: { file_id: 'f-100', name: 'report.md', file_size: 2048, file_hash: 'abc' } },
      {
        type: 'json',
        data: {
          data: JSON.stringify({
            app: 'com.tencent.miniapp_01',
            meta: { detail_1: { title: '百度贴吧', desc: '测试帖', url: 'pages/pb/pb?tid=123456' } },
          }),
        },
      },
    ],
  }
  const parsed = extractOneBotMessage(frame, '999')
  assert.equal(parsed.text, '你看这个')
  assert.equal(parsed.files.length, 1)
  assert.equal(parsed.files[0].file_id, 'f-100')
  assert.equal(parsed.files[0].name, 'report.md')
  assert.equal(parsed.cards.length, 1)
  assert.equal(parsed.cards[0].url, 'https://tieba.baidu.com/p/123456')
})

test('OneBotClient 文件下载到 inbox、小文本预览、大文件拦截与上传参数', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dafeiyu-file-'))
  const origFetch = globalThis.fetch
  try {
    const calls = []
    const client = new OneBotClient({ getConfig: () => ({}) })
    Object.defineProperty(client, 'connected', { get: () => true })
    client.call = async (action, params) => {
      calls.push({ action, params })
      if (action === 'get_private_file_url') return { status: 'ok', data: { url: 'https://files.example.test/hello.txt' } }
      if (action === 'upload_private_file') return { status: 'ok', data: { file_id: 'up-priv-1' } }
      if (action === 'upload_group_file') return { status: 'ok', data: { file_id: 'up-grp-1' } }
      return { status: 'ok', data: {} }
    }

    globalThis.fetch = async () => ({
      ok: true,
      headers: new Headers({ 'content-length': '22' }),
      arrayBuffer: async () => Buffer.from('hello from qq file\n123'),
    })

    const inbox = join(dir, 'qq-inbox')
    const dl = await client.downloadQqFile(
      { file_id: 'f-1', name: '../../evil/hello.txt', size: 22, file_hash: 'h1' },
      { targetType: 'private', targetId: '10001', inboxDir: inbox },
    )
    assert.equal(dl.ok, true)
    assert.equal(dl.name, 'hello.txt')
    assert.ok(dl.localPath.startsWith(inbox))
    assert.equal(existsSync(dl.localPath), true)
    assert.equal(readFileSync(dl.localPath, 'utf8'), 'hello from qq file\n123')
    assert.match(dl.preview, /hello from qq file/)

    // 超大文件直接拦截
    const tooBig = await client.downloadQqFile(
      { file_id: 'f-2', name: 'movie.mkv', size: 80 * 1024 * 1024 },
      { targetType: 'private', targetId: '10001', inboxDir: inbox },
    )
    assert.equal(tooBig.ok, false)
    assert.match(tooBig.reason, /超过下载上限/)

    // 上传私聊与群文件
    const samplePath = join(dir, 'out.txt')
    writeFileSync(samplePath, 'send me')
    const pUp = await client.uploadPrivateFile('10001', samplePath, { name: '笔记.txt' })
    assert.equal(pUp.file_id, 'up-priv-1')
    const gUp = await client.uploadGroupFile('601649385', samplePath, { name: '群资料.txt' })
    assert.equal(gUp.file_id, 'up-grp-1')
    assert.equal(calls.find(c => c.action === 'upload_private_file').params.file, `file://${samplePath}`)
    assert.equal(calls.find(c => c.action === 'upload_group_file').params.name, '群资料.txt')
    assert.equal(sanitizeFileName('../a/b:c?.txt'), 'b_c_.txt')
  } finally {
    globalThis.fetch = origFetch
    rmSync(dir, { recursive: true, force: true })
  }
})

test('PrivateChatPipeline 私聊卡片+文件自动注入 & 群文件 notice/message 去重', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dafeiyu-pipe-card-'))
  try {
    const store = new DafeiyuStore(dir)
    store.updateSettings({
      enabled: true,
      onebot: {
        owner_qq: '10001',
        allowed_private_qqs: ['10001'],
        group_enabled: true,
        allowed_group_qqs: ['601649385'],
        group_debounce_ms: 0,
        group_mention_debounce_ms: 0,
        group_reply_probability: 0,
      },
      chat: { debounce_enabled: false, segmentation_enabled: false },
    })

    let downloadCount = 0
    const mockOnebot = {
      on() {},
      sendPrivateText: async () => ({ message_id: 'm1' }),
      sendGroupText: async () => ({ message_id: 'g1' }),
      resolveCards: async cards => await resolveAndFormatCards(cards),
      downloadQqFile: async (f) => {
        downloadCount++
        return { ok: true, name: f.name, size: 10, localPath: join(store.workspaceDir, 'qq-inbox', f.name), preview: '文件内容ABC' }
      },
    }

    const receivedPrivate = []
    const pipeline = new PrivateChatPipeline({
      store,
      life: {},
      onebot: mockOnebot,
      sendToModel: async input => {
        receivedPrivate.push(input)
        return '我看到链接和文件啦'
      },
      sendGroupToModel: async () => '',
    })

    await pipeline.onPrivateMessage({
      user_id: '10001',
      message_id: 'pm-1',
      nickname: '主人',
      text: '',
      images: [],
      files: [{ file_id: 'pf-1', name: 'todo.txt', size: 10 }],
      cards: [{ kind: 'json', platform: '贴吧', title: '好帖', desc: '', url: 'https://tieba.baidu.com/p/555666', prompt: '' }],
    })

    assert.equal(receivedPrivate.length, 1)
    assert.match(receivedPrivate[0].text, /\[贴吧分享卡片\]/)
    assert.match(receivedPrivate[0].text, /https:\/\/tieba\.baidu\.com\/p\/555666/)
    assert.match(receivedPrivate[0].text, /\[收到QQ文件\].*todo\.txt/)
    assert.match(receivedPrivate[0].text, /文件内容ABC/)
    assert.equal(downloadCount, 1)

    // 群聊同一文件先来 group_upload 再来 group_message file 段，只下载一次
    await pipeline.onGroupFileUpload({
      group_id: '601649385',
      user_id: '20002',
      file: { id: 'gf-99', file_id: 'gf-99', name: 'demo.pdf', size: 1024 },
    })
    await pipeline.onGroupMessage({
      group_id: '601649385',
      user_id: '20002',
      message_id: 'gm-1',
      nickname: '群友',
      text: '',
      images: [],
      files: [{ id: 'gf-99', file_id: 'gf-99', name: 'demo.pdf', size: 1024 }],
      cards: [],
    })
    assert.equal(downloadCount, 2) // 私聊1次 + 群聊去重后仅1次
    store.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('OneBotClient.resolveReplyMessage & resolveForwardMessagesDetailed 展开引用原图与合并转发内嵌图片', async () => {
  const client = new OneBotClient({ getConfig: () => ({ enabled: false }) })
  client.selfId = '3799652874'
  client.ws = { readyState: 1 }

  client.call = async (action, params) => {
    if (action === 'get_msg' && String(params.message_id) === '-5870586') {
      return {
        status: 'ok',
        retcode: 0,
        data: {
          message_id: -5870586,
          user_id: 3799652874,
          sender: { user_id: 3799652874, nickname: '二六型大肥鱼' },
          message: [
            { type: 'image', data: { url: 'https://example.com/quoted.jpg', file: 'quoted.jpg' } },
          ],
        },
      }
    }
    if (action === 'get_forward_msg' && (params.id === 'fw-img-1' || params.message_id === 'fw-img-1')) {
      return {
        status: 'ok',
        retcode: 0,
        data: {
          messages: [
            {
              sender: { user_id: 1094950020, nickname: '诗岸', card: '' },
              message: [
                { type: 'image', data: { url: 'https://example.com/fw1.png', file: 'fw1.png' } },
                { type: 'text', data: { text: '宿傩已经被拿下' } },
              ],
            },
            {
              sender: { user_id: 20002, nickname: '路人甲', card: '群名片甲' },
              message: [
                { type: 'image', data: { url: 'https://example.com/fw2.jpg', file: 'fw2.jpg' } },
              ],
            },
          ],
        },
      }
    }
    return { status: 'failed', retcode: 100, data: null }
  }

  // 1. 私聊 _handleFrame 保留 reply_to_id
  let emittedPrivate = null
  client.on('private_message', evt => { emittedPrivate = evt })
  client._handleFrame(JSON.stringify({
    post_type: 'message',
    message_type: 'private',
    self_id: 3799652874,
    user_id: 3351763568,
    message_id: -994192560,
    sender: { nickname: '主人' },
    message: [
      { type: 'reply', data: { id: '-5870586' } },
      { type: 'text', data: { text: '不是啊，这个' } },
    ],
  }))
  assert.ok(emittedPrivate)
  assert.equal(emittedPrivate.reply_to_id, '-5870586')
  assert.equal(emittedPrivate.text, '不是啊，这个')

  // 2. resolveReplyMessage 解析负 ID 引用并带上原图
  const quoted = await client.resolveReplyMessage('-5870586')
  assert.equal(quoted.ok, true)
  assert.equal(quoted.is_self, true)
  assert.match(quoted.text, /\[引用 你\(大肥鱼\) 的消息：\[图片×1\]\]/)
  assert.equal(quoted.images.length, 1)
  assert.equal(quoted.images[0].url, 'https://example.com/quoted.jpg')

  // 3. resolveForwardMessagesDetailed 同时提取文字与合并转发里的图片
  const fw = await client.resolveForwardMessagesDetailed(['fw-img-1'])
  assert.match(fw.text, /【合并转发聊天记录】/)
  assert.match(fw.text, /诗岸：宿傩已经被拿下 \[图片×1\]/)
  assert.match(fw.text, /群名片甲：\[图片×1\]/)
  assert.equal(fw.images.length, 2)
  assert.equal(fw.images[0].url, 'https://example.com/fw1.png')
  assert.equal(fw.images[1].url, 'https://example.com/fw2.jpg')

  // 4. extractOneBotMessage 兼容 multimsg JSON 卡片与 CQ:reply
  const multiParsed = extractOneBotMessage({
    message: [{
      type: 'json',
      data: { data: JSON.stringify({ app: 'com.tencent.multimsg', meta: { detail: { resid: 'res-abc' } } }) },
    }],
  })
  assert.deepEqual(multiParsed.forwardIds, ['res-abc'])
  const cqParsed = extractOneBotMessage({ raw_message: '[CQ:reply,id=-5870586]不是啊' })
  assert.equal(cqParsed.replyToId, '-5870586')
  assert.equal(cqParsed.text, '不是啊')

  // 5. PrivateChatPipeline 完整串联：私聊引用原图 + 合并转发带图 + 群聊引用机器人旧消息触发回复
  const dir = mkdtempSync(join(tmpdir(), 'dafeiyu-pipe-rf-'))
  try {
    const store = new DafeiyuStore(dir)
    store.updateSettings({
      enabled: true,
      onebot: {
        owner_qq: '3351763568',
        allowed_private_qqs: ['3351763568'],
        group_enabled: true,
        allowed_group_qqs: ['601649385'],
        group_debounce_ms: 0,
        group_mention_debounce_ms: 0,
        group_reply_probability: 0,
      },
      chat: { debounce_enabled: false, segmentation_enabled: false },
    })

    const receivedPrivate = []
    const receivedGroup = []
    client.sendPrivateText = async () => ({ message_id: 'p-out-1' })
    client.sendGroupText = async () => ({ message_id: 'g-out-1' })
    const pipeline = new PrivateChatPipeline({
      store,
      life: {},
      onebot: client,
      sendToModel: async input => { receivedPrivate.push(input); return '看到了喵' },
      sendGroupToModel: async input => { receivedGroup.push(input); return '群里也看到了喵' },
    })

    await pipeline.onPrivateMessage(emittedPrivate)
    assert.equal(receivedPrivate.length, 1)
    assert.match(receivedPrivate[0].text, /\[引用 你\(大肥鱼\) 的消息：\[图片×1\]\]\n不是啊，这个/)
    assert.equal(receivedPrivate[0].images.length, 1)
    assert.equal(receivedPrivate[0].images[0].url, 'https://example.com/quoted.jpg')

    await pipeline.onPrivateMessage({
      user_id: '3351763568',
      self_id: '3799652874',
      message_id: 'pm-fw-1',
      nickname: '主人',
      text: '',
      images: [],
      files: [],
      cards: [],
      forward_ids: ['fw-img-1'],
    })
    assert.equal(receivedPrivate.length, 2)
    assert.match(receivedPrivate[1].text, /宿傩已经被拿下/)
    assert.equal(receivedPrivate[1].images.length, 2)

    // 群聊引用机器人旧消息（不在内存 groupBotMsgIds 里），靠 get_msg sender === self_id 依然识别为直接回复机器人
    await pipeline.onGroupMessage({
      group_id: '601649385',
      user_id: '20002',
      self_id: '3799652874',
      message_id: 'gm-reply-1',
      nickname: '群友',
      text: '这个图好好笑',
      images: [],
      files: [],
      cards: [],
      forward_ids: [],
      mentioned_self: false,
      mentioned_ids: [],
      reply_to_id: '-5870586',
    })
    assert.equal(receivedGroup.length, 1)
    assert.match(receivedGroup[0].text, /\[引用 你\(大肥鱼\) 的消息：\[图片×1\]\]/)
    assert.equal(receivedGroup[0].images.length, 1)
    store.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('DshCompanionBridge.noteAutoMediaSent 保留 file_path 且按轮次严格隔离防止表情包错位', async () => {
  const { DshCompanionBridge } = await import('../lib/dsh-bridge.mjs')
  const bridge = new DshCompanionBridge({ store: { getSettings: () => ({}) }, now: () => 100000 })

  // 第 1 轮发出表情 A
  bridge.noteAutoMediaSent({
    targetType: 'private',
    targetId: '3351763568',
    kind: 'sticker',
    name: '蓝毛小女仆',
    pack: '蓝色大肥鱼表情包',
    emotion: '委屈',
    file_path: '/tmp/maid.png',
    turnStartedAt: 90000,
    at: 91000,
  })
  const h1 = bridge._buildAutoMediaHint('private:3351763568')
  assert.match(h1, /\[图:系统自动贴/)
  assert.match(h1, /蓝毛小女仆/)
  assert.match(h1, /\/tmp\/maid\.png/)
  assert.match(h1, /read_image/)

  // 第 2 轮（即使 10 秒内且未调用 clear_before）发出表情 B，必须替换而非混入表情 A
  bridge.noteAutoMediaSent({
    targetType: 'private',
    targetId: '3351763568',
    kind: 'voice',
    text: '记住了',
    durationSec: 1.5,
    alsoSentText: true,
    turnStartedAt: 95000,
    at: 96000,
  })
  bridge.noteAutoMediaSent({
    targetType: 'private',
    targetId: '3351763568',
    kind: 'sticker',
    name: 'sticker_issue_13_001',
    pack: 'DeepSeek 二创表情包',
    emotion: '吐槽',
    file_path: '/tmp/0170_sticker_issue_13_001.png',
    turnStartedAt: 95000,
    at: 97000,
  })
  const h2 = bridge._buildAutoMediaHint('private:3351763568')
  assert.doesNotMatch(h2, /蓝毛小女仆/)
  assert.match(h2, /语音「记住了」/)
  assert.match(h2, /sticker_issue_13_001/)
  assert.match(h2, /\/tmp\/0170_sticker_issue_13_001\.png/)

  // 持久化验证：重启后重新实例化 DshCompanionBridge 仍能恢复上一轮兜底表情包与路径
  const dir = mkdtempSync(join(tmpdir(), 'dafeiyu-automedia-kv-'))
  try {
    const store = new DafeiyuStore(dir, { now: () => 100000 })
    const b1 = new DshCompanionBridge({ store, now: () => 100000 })
    b1.noteAutoMediaSent({
      targetType: 'private',
      targetId: '3351763568',
      kind: 'sticker',
      name: 'file_5614072',
      pack: '官方表情包1号',
      emotion: '通用',
      file_path: '/tmp/file_5614072.jpg',
      turnStartedAt: 98000,
      at: 99000,
    })
    const b2 = new DshCompanionBridge({ store, now: () => 100000 })
    const restored = b2._buildAutoMediaHint('private:3351763568')
    assert.match(restored, /file_5614072/)
    assert.match(restored, /\/tmp\/file_5614072\.jpg/)
    store.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
