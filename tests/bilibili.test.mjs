import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DafeiyuStore } from '../lib/store.mjs'
import { ProactiveEngine } from '../lib/proactive.mjs'
import {
  BilibiliEngine,
  signedWbi,
  trustedBiliUrl,
  normalizeBvid,
  parseBiliCookieString,
} from '../lib/bilibili-engine.mjs'

test('Bilibili 协议原语：WBI 签名、BV 号提取、域名白名单与 Cookie 解析', () => {
  assert.equal(normalizeBvid('https://www.bilibili.com/video/BV1xx411c7mD?p=1'), 'BV1xx411c7mD')
  assert.throws(() => normalizeBvid('not-a-bvid'))

  const qs = signedWbi({ keyword: 'DeepSeek', page: 1 }, {
    img_url: 'https://i0.hdslb.com/bfs/wbi/7cd084941338484aae1ad9425b84077c.png',
    sub_url: 'https://i0.hdslb.com/bfs/wbi/4932caff0ff746eab6f01bf08b70ac45.png',
  }, 1700000000000)
  assert.match(qs, /keyword=DeepSeek/)
  assert.match(qs, /wts=1700000000/)
  assert.match(qs, /w_rid=[0-9a-f]{32}/)

  assert.equal(trustedBiliUrl('https://api.bilibili.com/x/web-interface/popular').hostname, 'api.bilibili.com')
  assert.throws(() => trustedBiliUrl('https://evil.example.com/x/web-interface/popular'))
  assert.throws(() => trustedBiliUrl('http://api.bilibili.com/x/web-interface/popular'))

  const ck = parseBiliCookieString('SESSDATA=abc123; bili_jct=0123456789abcdef0123456789abcdef; buvid3=xyz')
  assert.equal(ck.sessdata, 'abc123')
  assert.equal(ck.bili_jct, '0123456789abcdef0123456789abcdef')
  assert.equal(ck.buvid3, 'xyz')
})

test('BilibiliEngine 扫码登录 + 读视频/字幕/热评 + 权限门控 + Dry-Run BiliScroll 与日报写入', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dafeiyu-bili-'))
  try {
    const store = new DafeiyuStore(dir)
    const calls = []
    const fakeFetcher = async (url, opts = {}) => {
      calls.push({ url, method: opts.method || 'GET' })
      const okJson = (data, headers = {}) => ({
        ok: true,
        status: 200,
        headers: { getSetCookie: () => headers.setCookie || [] },
        text: async () => JSON.stringify(data),
      })
      if (url.includes('/qrcode/generate')) {
        return okJson({ code: 0, data: { qrcode_key: 'qr-k-1', url: 'https://passport.bilibili.com/h5-app/passport/login/scan?navhide=1&qrcode_key=qr-k-1' } })
      }
      if (url.includes('/qrcode/poll')) {
        return okJson(
          { code: 0, data: { code: 0, url: '' } },
          { setCookie: ['SESSDATA=sess_ok; Path=/', 'bili_jct=0123456789abcdef0123456789abcdef; Path=/', 'DedeUserID=88888; Path=/'] }
        )
      }
      if (url.includes('/x/web-interface/nav')) {
        return okJson({
          code: 0,
          data: {
            isLogin: true,
            mid: 88888,
            uname: '大肥鱼测试号',
            money: 12,
            level_info: { current_level: 5 },
            wbi_img: {
              img_url: 'https://i0.hdslb.com/bfs/wbi/7cd084941338484aae1ad9425b84077c.png',
              sub_url: 'https://i0.hdslb.com/bfs/wbi/4932caff0ff746eab6f01bf08b70ac45.png',
            },
          },
        })
      }
      if (url.includes('/x/web-interface/popular')) {
        return okJson({
          code: 0,
          data: {
            list: [{ bvid: 'BV1xx411c7mD', aid: 123456, title: 'DeepSeek 整活实测', owner: { mid: 999, name: '科技UP' }, stat: { view: 99999, like: 8888, reply: 320 } }],
          },
        })
      }
      if (url.includes('/x/web-interface/wbi/view') || url.includes('/x/web-interface/view')) {
        return okJson({
          code: 0,
          data: {
            bvid: 'BV1xx411c7mD',
            aid: 123456,
            cid: 654321,
            title: 'DeepSeek 整活实测',
            desc: '看看大肥鱼有多抽象',
            duration: 180,
            tname: '科技',
            owner: { mid: 999, name: '科技UP' },
            stat: { view: 99999, like: 8888, reply: 320, coin: 120, favorite: 300, danmaku: 50 },
          },
        })
      }
      if (url.includes('/x/player/wbi/v2')) {
        return okJson({
          code: 0,
          data: {
            subtitle: {
              subtitles: [{ lan: 'ai-zh', subtitle_url: '//aisubtitle.hdslb.com/bfs/ai_subtitle/test.json' }],
            },
          },
        })
      }
      if (url.includes('aisubtitle.hdslb.com')) {
        return okJson({ body: [{ content: '大家好今天来测大肥鱼' }, { content: '这波直接起飞了' }] })
      }
      if (url.includes('/x/v2/reply')) {
        return okJson({
          code: 0,
          data: {
            replies: [{ rpid_str: '9001', mid: 777, member: { uname: '热评老哥' }, content: { message: '我已启动！' }, like: 520 }],
          },
        })
      }
      return okJson({ code: 0, data: {} })
    }

    const bili = new BilibiliEngine({
      store,
      fetcher: fakeFetcher,
      qrRenderer: async () => 'data:image/png;base64,AAAA',
    })

    // 1. 扫码登录全流程
    const qr = await bili.startQrLogin()
    assert.equal(qr.ok, true)
    assert.equal(qr.status, 'waiting')
    assert.equal(qr.qr_data_url, 'data:image/png;base64,AAAA')

    const polled = await bili.pollQrLogin(qr.login_id)
    assert.equal(polled.status, 'confirmed')
    assert.equal(polled.account.name, '大肥鱼测试号')
    assert.equal(bili.statusSnapshot().logged_in, true)

    // 2. 默认权限关闭时拦截真实评论写入
    const blocked = await bili.postComment({ bvid: 'BV1xx411c7mD', body: '好活', mode: 'go' })
    assert.equal(blocked.ok, false)
    assert.equal(blocked.status, 'blocked')

    // 3. ProactiveEngine BiliScroll Dry-Run（读字幕 + 读热评 + 日报 Markdown + 记录已看）
    const proactive = new ProactiveEngine({
      store,
      life: { tickLifeState: () => ({ sleep_stage: 'awake' }) },
      bilibili: bili,
      onebot: {},
      sendToModel: async () => '',
      llmCall: async () => JSON.stringify({
        summary: '这UP测大肥鱼整活笑死我了',
        why_watch: '节奏很快，字幕里全是梗',
        worth_sharing: true,
        share_angle: '快看这个UP测大肥鱼',
        want_like: true,
        comment_body: '我已启动，这波直接起飞了呗',
        meme_query: null,
        sticker_query: null,
        learned_expression: null,
        learned_style: null,
      }),
    })

    const res = await proactive.runIdleBilibiliScroll({ manual: true, mode: 'popular', testComment: true, commentMode: 'dry' })
    assert.equal(res.ok, true)
    assert.equal(res.video.bvid, 'BV1xx411c7mD')
    assert.equal(res.video.has_subtitles, true)
    assert.equal(res.comment_receipt.status, 'dry_run')
    assert.equal(store.hasWatchedBilibili('BV1xx411c7mD'), true)
    assert.ok(res.digest_path && existsSync(res.digest_path))
    assert.match(readFileSync(res.digest_path, 'utf8'), /DeepSeek 整活实测/)

    // 4. B站私信权限与白名单门控 + 发送验证
    const dmNoPerm = await bili.sendDm({ recipientUid: '12345', body: '你好呀', mode: 'go' })
    assert.equal(dmNoPerm.ok, false)
    assert.match(dmNoPerm.reason, /权限未开启/)

    store.updateSettings({
      bilibili: {
        ...store.getSettings().bilibili,
        enabled: true,
        dm_scope: 'allowlist',
        dm_allowed_uids: ['12345'],
        permissions: { ...store.getSettings().bilibili.permissions, direct_message: true },
      },
    })
    const dmNotInList = await bili.sendDm({ recipientUid: '99999', body: '陌生人你好', mode: 'go' })
    assert.equal(dmNotInList.ok, false)
    assert.match(dmNotInList.reason, /白名单/)

    const dmSent = await bili.sendDm({ recipientUid: '12345', body: '主人我来啦', mode: 'go' })
    assert.equal(dmSent.ok, true)
    assert.equal(dmSent.status, 'confirmed')
    assert.ok(calls.some(c => c.url.includes('/web_im/v1/web_im/send_msg') && c.method === 'POST'))

    store.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
