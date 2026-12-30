import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { DafeiyuStore } from '../lib/store.mjs'
import { PrivateChatPipeline } from '../lib/chat-pipeline.mjs'
import {
  isWeChatId,
  isWeChatPrivateId,
  isWeChatGroupId,
  makeWeChatPrivateId,
  makeWeChatGroupId,
  normalizeWeChatChatName,
  classifyWeChatMediaNotice,
  parseWeChatNotifications,
  parseWeChatViewTree,
  WeChatVDisplayChannel,
} from '../lib/wechat-channel.mjs'
import { ChannelHub } from '../lib/channel-hub.mjs'

const SAMPLE_NOTIF_DUMP = `
Notification List:
  NotificationRecord(0x111: pkg=com.tencent.mm user=UserHandle{0} id=4097 tag=null key=0|com.tencent.mm|4097|null|10222)
    channel=NotificationChannel{mId='message_channel_new_id', mName=新消息通知}
    flags=0x0
    postTime=1798605000001
    extras={
      android.title=String (张三)
      android.text=String ([2条] 张三: 晚上一起打游戏吗)
    }
  NotificationRecord(0x222: pkg=com.tencent.mm user=UserHandle{0} id=4098 tag=null key=0|com.tencent.mm|4098|null|10222)
    channel=NotificationChannel{mId='message_channel_new_id', mName=新消息通知}
    flags=0x0
    postTime=1798605000002
    extras={
      android.title=String (快乐吃瓜群 (6))
      android.text=String ([有人@我] [3条] 小明: @小鲸鱼 快出来聊天)
    }
  NotificationRecord(0x333: pkg=com.tencent.mm user=UserHandle{0} id=4099 tag=null key=0|com.tencent.mm|4099|null|10222)
    channel=NotificationChannel{mId='message_channel_new_id', mName=新消息通知}
    flags=0x2 (ONGOING_EVENT)
    postTime=1798605000003
    extras={
      android.title=String (微信)
      android.text=String (微信正在后台运行)
    }
  NotificationRecord(0x444: pkg=com.tencent.mm user=UserHandle{0} id=4100 tag=null key=0|com.tencent.mm|4100|null|10222)
    channel=NotificationChannel{mId='message_channel_new_id', mName=新消息通知}
    flags=0x0
    postTime=1798605000004
    extras={
      android.title=String (微信)
      android.text=String (2个联系人发来5条消息)
    }
  NotificationRecord(0x555: pkg=com.tencent.mm user=UserHandle{0} id=4101 tag=null key=0|com.tencent.mm|4101|null|10222)
    channel=NotificationChannel{mId='voip_norify_channel', mName=音视频通话邀请通知}
    flags=0x0
    postTime=1798605000005
    extras={
      android.title=String (张三)
      android.text=String (邀请你语音通话)
    }
Historical Notifications:
  NotificationRecord(0x999: pkg=com.tencent.mm user=UserHandle{0} id=9999 key=old)
    postTime=1700000000000
    extras={
      android.title=String (历史幽灵)
      android.text=String (不该被解析)
    }
`

const SAMPLE_ACTIVITY_DUMP = `
  ACTIVITY com.tencent.mm/.ui.chatting.ChattingUI eb22fed pid=11498 userId=0 uid=10222 displayId=39(type=VIRTUAL)
    View Hierarchy:
      com.android.internal.policy.DecorView{111 V.E...... ........ 0,0-720,1600}
        android.widget.LinearLayout{222 V.E...... ........ 0,1500-720,1600}
          com.tencent.mm.ui.widget.imageview.WeImageButton{333 VFED..C.. ........ 14,21-72,79 #7f0a1086 app:id/bpe}
          com.tencent.mm.ui.widget.cedit.api.MMFlexEditText{444 V.E...... ........ 86,12-523,86 #7f0a0f9b app:id/bkk}
          android.widget.Button{555 VFED..C.. ........ 612,21-702,79 #7f0a10bf app:id/bql}
          android.widget.Button{666 GFED..C.. ........ 0,0-0,0 #7f0a71e4 app:id/p6x}
`

test('WeChat ID helpers and chat name normalization', () => {
  assert.equal(normalizeWeChatChatName('快乐吃瓜群 (12)'), '快乐吃瓜群')
  assert.equal(normalizeWeChatChatName('测试群（5）'), '测试群')
  const pid = makeWeChatPrivateId('张三')
  const gid = makeWeChatGroupId('快乐吃瓜群 (12)')
  assert.ok(isWeChatId(pid) && isWeChatPrivateId(pid) && !isWeChatGroupId(pid))
  assert.ok(isWeChatId(gid) && isWeChatGroupId(gid) && !isWeChatPrivateId(gid))
  assert.equal(gid, makeWeChatGroupId('快乐吃瓜群'))
  assert.equal(isWeChatId('123456789'), false)
})

test('parseWeChatNotifications distinguishes private folded msgs, group @mentions, and ignores system/ongoing/history', () => {
  const parsed = parseWeChatNotifications(SAMPLE_NOTIF_DUMP, { selfNames: ['小鲸鱼', '大肥鱼'] })
  assert.equal(parsed.length, 2)

  const priv = parsed[0]
  assert.equal(priv.chatType, 'private')
  assert.equal(priv.chatName, '张三')
  assert.equal(priv.sender, '张三')
  assert.equal(priv.text, '晚上一起打游戏吗')
  assert.equal(priv.unreadCount, 2)

  const grp = parsed[1]
  assert.equal(grp.chatType, 'group')
  assert.equal(grp.chatName, '快乐吃瓜群')
  assert.equal(grp.sender, '小明')
  assert.equal(grp.text, '@小鲸鱼 快出来聊天')
  assert.equal(grp.unreadCount, 3)
  assert.equal(grp.mentionedSelf, true)
})

test('parseWeChatViewTree computes exact screen coordinates and filters GONE views', () => {
  const views = parseWeChatViewTree(SAMPLE_ACTIVITY_DUMP)
  const bkk = views.find(v => v.id === 'app:id/bkk')
  const bql = views.find(v => v.id === 'app:id/bql')
  const gone = views.find(v => v.id === 'app:id/p6x')
  assert.ok(bkk)
  assert.equal(bkk.ax, 86)
  assert.equal(bkk.ay, 1512)
  assert.equal(bkk.ax2, 523)
  assert.equal(bkk.ay2, 1586)
  assert.ok(bql)
  assert.equal(bql.cx, 657)
  assert.equal(bql.cy, 1550)
  assert.equal(gone, undefined)
})

test('WeChatVDisplayChannel baseline seeding, dedupe, echo guard & ChannelHub dual coexistence with QQ', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dafeiyu-wx-test-'))
  const store = new DafeiyuStore(dir)
  try {
    store.updateSettings({
      enabled: true,
      onebot: {
        enabled: true,
        owner_qq: '10001',
        allowed_private_qqs: ['10001'],
        group_enabled: true,
        allowed_group_qqs: ['20001'],
        group_mention_debounce_ms: 0,
        group_debounce_ms: 0,
      },
      wechat: {
        enabled: true,
        self_name: '小鲸鱼',
        owner_name: '张三',
        allow_all_private: true,
        allow_all_groups: true,
        group_enabled: true,
        keep_wechat_home: false,
      },
      chat: {
        debounce_enabled: false,
        segmentation_enabled: false,
        goodnight_silence_enabled: false,
      },
      stickers: { enabled: false },
      tts: { enabled: false },
    })

    let notifDump = ''
    const wxSent = []
    const qqSent = []

    const fakeQq = new EventEmitter()
    fakeQq.connected = true
    fakeQq.sendPrivateText = async (uid, text) => { qqSent.push({ type: 'private', id: uid, text }); return { status: 'ok', retcode: 0, data: { message_id: 'qm1' } } }
    fakeQq.sendGroupText = async (gid, text) => { qqSent.push({ type: 'group', id: gid, text }); return { status: 'ok', retcode: 0, data: { message_id: 'qm2' } } }
    fakeQq.status = () => ({ enabled: true, connected: true })

    let currentFocus = 'com.tencent.mm/com.tencent.mm.ui.LauncherUI'
    const fakeSession = {
      isOpen: true,
      displayId: 39,
      width: 720,
      height: 1600,
      density: 280,
      launchApp: async () => { currentFocus = 'com.tencent.mm/com.tencent.mm.ui.LauncherUI'; return { ok: true } },
      tap: async (x, y) => {
        if (currentFocus.includes('LauncherUI') && y < 220) currentFocus = 'com.tencent.mm/com.tencent.mm.plugin.fts.ui.FTSMainUI'
        else if (currentFocus.includes('FTSMainUI') && y >= 200) currentFocus = 'com.tencent.mm/com.tencent.mm.ui.chatting.ChattingUI'
        return { ok: true }
      },
      key: async (k) => {
        if (k === 'back') currentFocus = 'com.tencent.mm/com.tencent.mm.ui.LauncherUI'
        return { ok: true }
      },
      inputText: async () => ({ ok: true }),
    }
    const fakeVdManager = {
      session: fakeSession,
      activeLease: { ownerId: 'wechat-channel' },
      acquire: async () => ({ ok: true, ownerId: 'wechat-channel', session: fakeSession }),
      touch: () => {},
    }

    const execMock = async (_bin, args) => {
      const joined = args.join(' ')
      if (joined.includes('dumpsys notification')) return { stdout: notifDump, stderr: '' }
      if (joined.includes('dumpsys window displays')) {
        return { stdout: `Display: mDisplayId=39 (organized)\n  mCurrentFocus=Window{1 u0 ${currentFocus}}\n`, stderr: '' }
      }
      if (joined.includes('dumpsys activity com.tencent.mm')) {
        return { stdout: currentFocus.includes('ChattingUI') ? SAMPLE_ACTIVITY_DUMP : '', stderr: '' }
      }
      return { stdout: '', stderr: '' }
    }

    const wechat = new WeChatVDisplayChannel({
      store,
      vdisplayManager: fakeVdManager,
      execFileFn: execMock,
      sleepFn: async () => {},
    })
    const origSend = wechat.sendChatText.bind(wechat)
    wechat.sendChatText = async (chatName, text) => {
      wxSent.push({ chatName, text })
      return await origSend(chatName, text)
    }

    const hub = new ChannelHub({ qq: fakeQq, wechat })
    const pipeline = new PrivateChatPipeline({
      store,
      life: { tickLifeState: () => ({ state: 'awake' }), onWokenUpByUser: () => {} },
      onebot: hub,
      sendToModel: async ({ userId, text }) => `私聊回(${userId}): ${text}`,
      sendGroupToModel: async ({ groupId, text }) => `群聊回(${groupId}): ${text}`,
    })
    pipeline.attach()

    // 1. 首次轮询建立基线，不触发旧消息
    notifDump = SAMPLE_NOTIF_DUMP
    const seedRes = await wechat.pollOnce()
    assert.equal(seedRes.seeded, 2)
    assert.equal(seedRes.emitted, 0)

    // 2. 同一条通知再次轮询，去重不重复发射
    const dupRes = await wechat.pollOnce()
    assert.equal(dupRes.emitted, 0)

    // 3. 微信新消息进来（同时测试私聊与任意群聊）
    notifDump = `
Notification List:
  NotificationRecord(0x111: pkg=com.tencent.mm user=UserHandle{0} id=4097 key=0|com.tencent.mm|4097|null|10222)
    channel=NotificationChannel{mId='message_channel_new_id'}
    flags=0x0
    postTime=1798605999001
    extras={
      android.title=String (张三)
      android.text=String (在吗小鲸鱼)
    }
  NotificationRecord(0x222: pkg=com.tencent.mm user=UserHandle{0} id=4098 key=0|com.tencent.mm|4098|null|10222)
    channel=NotificationChannel{mId='message_channel_new_id'}
    flags=0x0
    postTime=1798605999002
    extras={
      android.title=String (随机新群 (8))
      android.text=String ([有人@我] 路人甲: @小鲸鱼 晚上吃啥)
    }
`
    // 预设当前窗口在 LauncherUI -> Search -> ChattingUI 会话模拟：简化用直接模拟 ChattingUI
    wechat.currentChatName = '张三'
    wechat.currentChatAt = Date.now()
    const pollRes = await wechat.pollOnce()
    assert.equal(pollRes.emitted, 2)

    // 4. 同时 QQ 发来一条私聊消息，验证双通道并行互不干扰
    fakeQq.emit('private_message', {
      user_id: '10001',
      message_id: 'qq-1',
      nickname: 'QQ主人',
      text: 'QQ这边也在哦',
      images: [],
      received_at: Date.now(),
    })

    await new Promise(r => setTimeout(r, 150))

    assert.equal(qqSent.length, 1)
    assert.equal(qqSent[0].id, '10001')
    assert.match(qqSent[0].text, /QQ这边也在哦/)

    // 验证主人微信私聊（张三 === owner_name）已合并进 QQ 主人会话 10001，但回复仍原路发回微信！
    assert.ok(wxSent.some(x => x.chatName === '张三' && x.text.includes('私聊回(10001)') && x.text.includes('来自微信私聊') && x.text.includes('在吗小鲸鱼')))
    assert.ok(wxSent.some(x => x.chatName === '随机新群' && x.text.includes('晚上吃啥')))

    pipeline.dispose()
    wechat.stop()
  } finally {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('WeChatVDisplayChannel always_keep_vdisplay keeps idleCloseMs=0 and respects higher-priority leases', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dafeiyu-wx-keep-'))
  const store = new DafeiyuStore(dir)
  try {
    store.updateSettings({
      wechat: { enabled: true, always_keep_vdisplay: true, poll_interval_ms: 60000 },
    })
    const acquiredOpts = []
    let released = false
    const fakeSession = {
      isOpen: true,
      displayId: 55,
      width: 720,
      height: 1600,
      density: 280,
      launchApp: async () => ({ ok: true }),
      key: async () => ({ ok: true }),
    }
    const fakeVd = {
      session: null,
      activeLease: null,
      acquire: async (opts) => {
        acquiredOpts.push(opts)
        fakeVd.session = fakeSession
        fakeVd.activeLease = { ownerId: opts.ownerId, priority: opts.priority }
        return { ok: true, ownerId: opts.ownerId, session: fakeSession }
      },
      release: async (oid) => {
        if (fakeVd.activeLease?.ownerId === oid) {
          released = true
          fakeVd.activeLease = null
          fakeVd.session = null
        }
        return { ok: true }
      },
    }
    const execMock = async (_bin, args) => {
      const joined = args.join(' ')
      if (joined.includes('dumpsys window displays')) {
        return { stdout: 'Display: mDisplayId=55 (organized)\n  mCurrentFocus=Window{1 u0 com.tencent.mm/com.tencent.mm.ui.LauncherUI}\n', stderr: '' }
      }
      return { stdout: '', stderr: '' }
    }
    const wx = new WeChatVDisplayChannel({ store, vdisplayManager: fakeVd, execFileFn: execMock, sleepFn: async () => {} })
    wx.running = true
    const r1 = await wx.ensureStandby()
    assert.equal(r1.ok, true)
    assert.equal(acquiredOpts.length, 1)
    assert.equal(acquiredOpts[0].idleCloseMs, 0)
    assert.equal(wx.status().vdisplay_open, true)

    // 高优先级任务占用时，ensureStandby 礼让不抢占
    fakeVd.activeLease = { ownerId: 'phone-subagent-1', priority: 20 }
    const r2 = await wx.ensureStandby()
    assert.equal(r2.busy, true)
    assert.equal(acquiredOpts.length, 1)

    // 恢复归属并 stop 时自动释放虚拟屏
    fakeVd.activeLease = { ownerId: 'wechat-channel', priority: 10 }
    wx.stop()
    assert.equal(released, true)
  } finally {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('WeChat fixed pipelines: classifyWeChatMediaNotice, captureLatestChatImage, sendChatImage & ChannelHub image routing', async () => {
  assert.deepEqual(classifyWeChatMediaNotice('[图片]'), { hasMedia: true, isPhoto: true, isSticker: false, strippedText: '' })
  assert.deepEqual(classifyWeChatMediaNotice('[动画表情]'), { hasMedia: true, isPhoto: false, isSticker: true, strippedText: '' })
  assert.deepEqual(classifyWeChatMediaNotice('快看这个 [图片]'), { hasMedia: true, isPhoto: true, isSticker: false, strippedText: '快看这个' })
  assert.equal(classifyWeChatMediaNotice('普通文字').hasMedia, false)

  const dir = mkdtempSync(join(tmpdir(), 'dafeiyu-wx-media-'))
  const store = new DafeiyuStore(dir)
  try {
    store.updateSettings({
      wechat: { enabled: true, read_images: true, send_stickers: true, keep_wechat_home: false },
    })

    // 构造最小合法 1x1 JPEG buffer
    const tinyJpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xd9])
    const tinyB64 = tinyJpg.toString('base64')
    let curFocus = 'com.tencent.mm/com.tencent.mm.ui.chatting.ChattingUI'
    const adbCalls = []

    const CHATTING_IMG_DUMP = `
  ACTIVITY com.tencent.mm/.ui.chatting.ChattingUI 111 pid=1 userId=0 uid=10222 displayId=56(type=VIRTUAL)
    View Hierarchy:
      com.android.internal.policy.DecorView{1 V.E...... ........ 0,0-720,1600}
        android.widget.ImageView{2 V.E...... ........ 110,900-350,1200 #7f0a0001 app:id/bkm}
        com.tencent.mm.ui.widget.imageview.WeImageButton{3 VFED..C.. ........ 576,1442-691,1557 #7f0a0f7d app:id/bjz}
        com.tencent.mm.ui.widget.cedit.api.MMFlexEditText{4 V.E...... ........ 86,1512-523,1586 #7f0a0f9b app:id/bkk}
`
    const PICKER_DUMP = `
  ACTIVITY com.tencent.mm/.plugin.picker.LocalMediaPickerUI 222 pid=1 userId=0 uid=10222 displayId=56(type=VIRTUAL)
    View Hierarchy:
      com.android.internal.policy.DecorView{1 V.E...... ........ 0,0-720,1600}
        com.tencent.mm.view.recyclerview.WxRecyclerView{2 V.E...... ........ 0,630-720,1398 #7f0a0002 app:id/lqa}
        android.widget.Button{3 VFED..C.. ........ 446,1441-662,1556 #7f0a0003 app:id/m3m}
`
    const fakeSession = {
      isOpen: true,
      displayId: 56,
      width: 720,
      height: 1600,
      density: 280,
      launchApp: async () => ({ ok: true }),
      tap: async (x, y) => {
        if (curFocus.includes('ChattingUI') && x < 400 && y > 800 && y < 1300) {
          if (y > 920 && y < 960 && x < 160) curFocus = 'com.tencent.mm/com.tencent.mm.plugin.picker.LocalMediaPickerUI'
          else curFocus = 'com.tencent.mm/com.tencent.mm.ui.chatting.gallery.ImageGalleryUI'
        } else if (curFocus.includes('LocalMediaPickerUI') && y > 1400) {
          curFocus = 'com.tencent.mm/com.tencent.mm.ui.chatting.ChattingUI'
        }
        return { ok: true }
      },
      key: async (k) => {
        if (k === 'back') curFocus = 'com.tencent.mm/com.tencent.mm.ui.chatting.ChattingUI'
        return { ok: true }
      },
      inputText: async () => ({ ok: true }),
      capture: async () => ({ ok: true, imageBase64: tinyB64 }),
    }
    const fakeVd = {
      session: fakeSession,
      activeLease: { ownerId: 'wechat-channel' },
      acquire: async () => ({ ok: true, ownerId: 'wechat-channel', session: fakeSession }),
      touch: () => {},
      release: async () => ({ ok: true }),
    }
    const execMock = async (bin, args) => {
      adbCalls.push([bin, ...args].join(' '))
      const joined = args.join(' ')
      if (joined.includes('dumpsys window displays')) {
        return { stdout: `Display: mDisplayId=56 (organized)\n  mCurrentFocus=Window{1 u0 ${curFocus}}\n`, stderr: '' }
      }
      if (joined.includes('dumpsys activity com.tencent.mm')) {
        return { stdout: curFocus.includes('LocalMediaPickerUI') ? PICKER_DUMP : CHATTING_IMG_DUMP, stderr: '' }
      }
      return { stdout: '', stderr: '' }
    }

    const wx = new WeChatVDisplayChannel({ store, vdisplayManager: fakeVd, execFileFn: execMock, sleepFn: async () => {} })
    const uid = wx.registerChat('private', '测试好友')
    wx.currentChatName = '测试好友'
    wx.currentChatAt = Date.now()

    // 1. 读图固定流程：点 app:id/bkm 进入 ImageGalleryUI 截全屏图
    const capRes = await wx.captureLatestChatImage('测试好友', { isSticker: false })
    assert.equal(capRes.ok, true)
    assert.equal(capRes.mode, 'gallery')
    assert.ok(capRes.path.endsWith('.jpg'))

    // 2. 发图固定流程 + ChannelHub 路由验证
    const qqImgCalls = []
    const fakeQq = new EventEmitter()
    fakeQq.sendPrivateImage = async (...a) => { qqImgCalls.push(a); return { ok: true } }
    fakeQq.sendGroupImage = async (...a) => { qqImgCalls.push(a); return { ok: true } }
    const hub = new ChannelHub({ qq: fakeQq, wechat: wx })

    const sendRes = await hub.sendPrivateImage(uid, tinyJpg)
    assert.equal(sendRes.ok, true)
    assert.equal(qqImgCalls.length, 0)
    assert.ok(adbCalls.some(c => c.includes('push') && c.includes('/sdcard/Pictures/DafeiyuOutbox/wx_send_')))
    assert.ok(adbCalls.some(c => c.includes('content call') && c.includes('scan_file')))

    wx.stop()
  } finally {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
