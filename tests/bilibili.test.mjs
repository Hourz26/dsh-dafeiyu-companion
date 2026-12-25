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

test('B站私信 ‹split› 分气泡发送 + 完整双向历史上下文注入 + 合并多条未读 + 过滤陈年旧私信', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dafeiyu-bili-dm-'))
  try {
    const nowMs = 1798209000000
    const nowSec = Math.floor(nowMs / 1000)
    const store = new DafeiyuStore(dir, { now: () => nowMs })
    const sentPayloads = []
    const fakeFetcher = async (url, opts = {}) => {
      const okJson = (data) => ({
        ok: true,
        status: 200,
        headers: { getSetCookie: () => [] },
        text: async () => JSON.stringify(data),
      })
      if (url.includes('/x/web-interface/nav')) {
        return okJson({
          code: 0,
          data: {
            isLogin: true,
            mid: 88888,
            uname: '大肥鱼测试号',
            wbi_img: {
              img_url: 'https://i0.hdslb.com/bfs/wbi/7cd084941338484aae1ad9425b84077c.png',
              sub_url: 'https://i0.hdslb.com/bfs/wbi/4932caff0ff746eab6f01bf08b70ac45.png',
            },
          },
        })
      }
      if (url.includes('/svr_sync/v1/svr_sync/fetch_session_msgs')) {
        return okJson({
          code: 0,
          data: {
            messages: [
              // 3 天前的老消息（应标 handled=1 不回复）
              { msg_key: '100', msg_seqno: 1, sender_uid: 12345, timestamp: nowSec - 86400 * 3, msg_type: 1, content: JSON.stringify({ content: '三天前的旧消息' }) },
              // 大肥鱼刚发出的分享
              { msg_key: '101', msg_seqno: 2, sender_uid: 88888, timestamp: nowSec - 120, msg_type: 1, content: JSON.stringify({ content: '分享个视频给你：影视飓风美食' }) },
              // 对方连发两条未读消息 + 一张图片
              { msg_key: '102', msg_seqno: 3, sender_uid: 12345, timestamp: nowSec - 60, msg_type: 1, content: JSON.stringify({ content: '看到了看到了' }) },
              { msg_key: '103', msg_seqno: 4, sender_uid: 12345, timestamp: nowSec - 30, msg_type: 1, content: JSON.stringify({ content: '你在b站用split试试' }) },
              { msg_key: '104', msg_seqno: 5, sender_uid: 12345, timestamp: nowSec - 20, msg_type: 2, content: JSON.stringify({ url: 'https://i0.hdslb.com/test.png' }) },
            ],
          },
        })
      }
      if (url.includes('/web_im/v1/web_im/send_msg')) {
        const sp = new URLSearchParams(String(opts.body || ''))
        const contentObj = JSON.parse(sp.get('msg[content]') || '{}')
        sentPayloads.push(contentObj.content)
        return okJson({ code: 0, data: { msg_key_str: `sent_${sentPayloads.length}` } })
      }
      return okJson({ code: 0, data: {} })
    }

    store.updateSettings({
      onebot: { ...store.getSettings().onebot, owner_qq: '3351763568' },
      bilibili: {
        ...store.getSettings().bilibili,
        enabled: true,
        min_write_interval_sec: 60,
        owner_uid: '12345',
        dm_scope: 'allowlist',
        dm_allowed_uids: [],
        permissions: { ...store.getSettings().bilibili.permissions, direct_message: true },
      },
    })

    const bili = new BilibiliEngine({ store, fetcher: fakeFetcher, now: () => nowMs })
    await bili.saveCookie('SESSDATA=sess_ok; bili_jct=0123456789abcdef0123456789abcdef; DedeUserID=88888')

    // 1. 拉取私信收件箱：owner_uid 自动纳入轮询；三天前老消息不入未读，三条新消息全部入未读
    const inbox = await bili.checkDmInbox()
    assert.equal(inbox.ok, true)
    assert.equal(inbox.fresh_count, 3)
    const unhandled = store.listUnhandledBilibiliInbox(10)
    assert.equal(unhandled.length, 3)
    assert.equal(unhandled[0].content, '看到了看到了')
    assert.equal(unhandled[1].content, '你在b站用split试试')
    assert.equal(unhandled[2].content, '[图片]')

    // 2. 自动回复：认出主人 + 映射到 QQ owner_qq 记忆 + 注入完整历史上下文 + 合并三条未读 + ‹split› 分气泡发送 + 整批标记已读
    let capturedPrompt = ''
    let memBeforeArgs = null
    let memAfterArgs = null
    const proactive = new ProactiveEngine({
      store,
      life: { tickLifeState: () => ({ sleep_stage: 'awake' }) },
      bilibili: bili,
      memoryAdapter: {
        beforeReply: async (a) => { memBeforeArgs = a; return { promptBlock: '【主人记忆】最爱吃烤冷面' } },
        afterReply: (a) => { memAfterArgs = a },
      },
      onebot: {},
      sendToModel: async () => '',
      llmCall: async (p) => {
        capturedPrompt = p
        return '哼哼‹split›现在能分条发啦‹split›看到影视飓风那个视频没呀'
      },
      now: () => nowMs,
    })

    // 加速 sendDm 气泡停顿
    const origSendDm = bili.sendDm.bind(bili)
    bili.sendDm = (opts) => origSendDm({ ...opts, sleepFn: async () => {} })

    const res = await proactive.replyUnhandledBilibiliInboxOnce()
    assert.equal(res.ok, true)
    assert.equal(res.is_owner, true)
    assert.equal(res.handled_count, 3)
    assert.equal(memBeforeArgs?.userId, '3351763568')
    assert.equal(memAfterArgs?.userId, '3351763568')
    assert.match(capturedPrompt, /和你的主人（B站 UID:12345）聊天/)
    assert.match(capturedPrompt, /最爱吃烤冷面/)
    assert.match(capturedPrompt, /分享个视频给你：影视飓风美食/)
    assert.match(capturedPrompt, /看到了看到了/)
    assert.match(capturedPrompt, /你在b站用split试试/)
    assert.deepEqual(sentPayloads, ['哼哼', '现在能分条发啦', '看到影视飓风那个视频没呀'])
    assert.equal(store.listUnhandledBilibiliInbox(10).length, 0)

    store.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('单轨自主意识唤醒（Unified Heartbeat）：每次只做 1 件事 + 间隔门控 + 休息零外部调用', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dafeiyu-hb-'))
  try {
    // 北京时间 15:00（UTC 07:00）
    let currentNow = Date.UTC(2026, 11, 25, 7, 0, 0)
    const store = new DafeiyuStore(dir, { now: () => currentNow })
    store.updateSettings({
      onebot: { ...store.getSettings().onebot, owner_qq: '3351763568' },
      proactive: {
        ...store.getSettings().proactive,
        enabled: true,
        unified_heartbeat_enabled: true,
        heartbeat_interval_minutes: 45,
        idle_enabled: true,
        idle_tieba_enabled: true,
      },
      tieba: {
        ...store.getSettings().tieba,
        enabled: true,
        bars: ['大肥鱼'],
        autonomous_reply_bars: ['大肥鱼'],
        permissions: { ...store.getSettings().tieba.permissions, reply: true },
      },
      bilibili: { ...store.getSettings().bilibili, enabled: true },
    })

    const executed = []
    let nextDecision = { action: 'bilibili_scroll', reason: '下午无聊去B站摸个视频看' }
    const proactive = new ProactiveEngine({
      store,
      life: { tickLifeState: () => ({ sleep_stage: 'awake', activity: '发呆', energy: 80, mood: '开心' }), getUpcomingDates: () => [], isInWakeupGrace: () => false },
      onebot: { connected: true },
      tieba: {},
      bilibili: {},
      sendToModel: async () => '',
      llmCall: async () => JSON.stringify(nextDecision),
      now: () => currentNow,
    })

    proactive.runIdleBilibiliScroll = async () => { executed.push('bilibili_scroll'); return { ok: true } }
    proactive.runTiebaInteract = async () => { executed.push('tieba_interact'); return { ok: true } }
    proactive.runIdleTiebaBrowse = async () => { executed.push('tieba_browse'); return { ok: true } }
    proactive.evaluateOnce = async () => { executed.push('qq_private'); return { sent: true } }
    proactive.evaluateGroupWarmOnce = async () => { executed.push('qq_group'); return { sent: true } }

    // 1. 首次唤醒：选 bilibili_scroll，只执行 B站 1 件事，绝不触发贴吧/QQ
    const r1 = await proactive.runUnifiedHeartbeat({ manual: false })
    assert.equal(r1.ok, true)
    assert.equal(r1.action, 'bilibili_scroll')
    assert.deepEqual(executed, ['bilibili_scroll'])
    assert.ok(r1.available.includes('bilibili_scroll'))
    assert.ok(r1.available.includes('tieba_interact'))
    assert.ok(r1.available.includes('rest'))

    // 2. 10 分钟后再次 tick：未到 45 分钟唤醒间隔，直接跳过（0 LLM 调用）
    currentNow += 10 * 60000
    const r2 = await proactive.runUnifiedHeartbeat({ manual: false })
    assert.equal(r2.skipped, true)
    assert.deepEqual(executed, ['bilibili_scroll'])

    // 3. 55 分钟后再次唤醒：选 rest，不调用任何平台
    currentNow += 55 * 60000
    nextDecision = { action: 'rest', reason: '累了发会呆' }
    const r3 = await proactive.runUnifiedHeartbeat({ manual: false })
    assert.equal(r3.ok, true)
    assert.equal(r3.action, 'rest')
    assert.deepEqual(executed, ['bilibili_scroll'])

    store.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('贴吧每日自动签到（每天仅 1 次）与读帖学习防重复刷同一帖', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dafeiyu-tbsign-'))
  try {
    let currentNow = Date.UTC(2026, 11, 25, 1, 0, 0) // 北京时间 09:00
    const store = new DafeiyuStore(dir, { now: () => currentNow })
    store.updateSettings({
      enabled: true,
      proactive: { ...store.getSettings().proactive, enabled: true, unified_heartbeat_enabled: true, heartbeat_interval_minutes: 90 },
      tieba: {
        ...store.getSettings().tieba,
        enabled: true,
        bars: ['大肥鱼'],
        learning_bars: ['大肥鱼'],
        permissions: { ...store.getSettings().tieba.permissions, sign: true },
      },
    })

    let signCalls = 0
    const fakeTieba = {
      signBars: async () => { signCalls++; return { ok: true, results: [{ bar: '大肥鱼', ok: true }] } },
      listBar: async () => ({ threads: [{ thread_id: 'tid_dup_1', title: '贴吧23周年晒吧龄', reply_count: 50 }] }),
      readThread: async () => ({ bar: '大肥鱼', title: '贴吧23周年晒吧龄', url: 'https://tieba.baidu.com/p/tid_dup_1', posts: [{ floor: 1, author: '楼主', text: '来晒吧龄' }] }),
      canLearnBar: () => true,
      canReplyBar: () => ({ ok: false }),
    }
    const proactive = new ProactiveEngine({
      store,
      life: { tickLifeState: () => ({ sleep_stage: 'awake', activity: '空闲', energy: 80, mood: '开心' }), getUpcomingDates: () => [], isInWakeupGrace: () => false },
      tieba: fakeTieba,
      onebot: {},
      sendToModel: async () => '',
      llmCall: async () => JSON.stringify({ action: 'rest', reason: '休息' }),
      now: () => currentNow,
    })

    // 1. 当天连续两次 tick：自动签到只触发 1 次
    await proactive.tick()
    await proactive.tick()
    assert.equal(signCalls, 1)
    assert.equal(store.getKv('tieba_auto_sign_date'), '2026-12-25')

    // 2. 跨天后再 tick：次日自动签到再次触发
    currentNow += 24 * 3600000
    await proactive.tick()
    assert.equal(signCalls, 2)
    assert.equal(store.getKv('tieba_auto_sign_date'), '2026-12-26')

    // 3. 读帖学习防重复刷同一 tid_dup_1
    store.recordIdleActivity({ kind: 'tieba_browse', summary: '已读', detail: { bar: '大肥鱼', thread_id: 'tid_dup_1' }, shared_to_owner: false })
    const bRes = await proactive.runIdleTiebaBrowse({ manual: false, bar: '大肥鱼' })
    assert.equal(bRes.skipped, true)

    store.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
