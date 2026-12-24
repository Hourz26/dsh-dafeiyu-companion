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
