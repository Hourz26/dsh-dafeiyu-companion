import React, { useEffect, useRef, useState } from 'react'
import { useApp } from '../context/AppContext.jsx'
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  NumberInput,
  SecretInput,
  Select,
  SliderField,
  StatusDot,
  Tabs,
  TagListInput,
  TextArea,
  TextInput,
  ToggleRow,
} from '../components/Primitives.jsx'
import { ExternalIcon, PlayIcon, PlusIcon, RefreshIcon, TrashIcon } from '../components/Icons.jsx'
import { formatRelativeTime, parseReplacementRulesText, stringifyReplacementRules } from '../lib/settings-utils.js'
import { extractActivityLinks } from '../lib/activity-grouping.js'

export function ChannelsPage() {
  const {
    snapshot,
    nav,
    navigate,
    profileVersion,
    getSetting,
    setSetting,
    isDirty,
    api,
    toast,
    runAction,
    registerProfileCleanup,
  } = useApp()

  const activeTab = nav.tab || 'qq'

  // --- QQ Social & Relay ---
  const [relays, setRelays] = useState([])
  const [relayForm, setRelayForm] = useState({ target_group_id: '', target_user_id: '', target_name: '', message: '', ttl_hours: 48 })
  const [sigText, setSigText] = useState('')
  const [qqStatusMode, setQqStatusMode] = useState('diy')
  const [qqStatusWording, setQqStatusWording] = useState('')
  const [qqStatusFaceId, setQqStatusFaceId] = useState(14)
  const [qqStdStatus, setQqStdStatus] = useState(10)
  const [qzoneFeeds, setQzoneFeeds] = useState([])
  const [qzonePostText, setQzonePostText] = useState('')
  const [qzoneCommentMap, setQzoneCommentMap] = useState({})
  const [customFaces, setCustomFaces] = useState([])

  // --- Chat & Compaction DAG ---
  const [rulesText, setRulesText] = useState(() => stringifyReplacementRules(getSetting('chat.replacement_rules', [])))
  const [dagQuery, setDagQuery] = useState('')
  const [dagItems, setDagItems] = useState([])
  const [compactBusy, setCompactBusy] = useState(false)

  // --- WeChat ---
  const [wxTarget, setWxTarget] = useState('文件传输助手')
  const [wxText, setWxText] = useState('喵~ 这是大肥鱼虚拟屏通道测试消息！')

  // --- Tieba & Bilibili QR & Tools ---
  const [tiebaQr, setTiebaQr] = useState(null)
  const [tiebaCookie, setTiebaCookie] = useState('')
  const [tiebaReplyForm, setTiebaReplyForm] = useState({ bar: '', thread_id: '', body: '', mode: 'dry' })
  const [tiebaPostForm, setTiebaPostForm] = useState({ bar: '', title: '', body: '', mode: 'dry' })
  const [biliQr, setBiliQr] = useState(null)
  const [biliCookie, setBiliCookie] = useState('')
  const [biliDigests, setBiliDigests] = useState({ dates: [], active_date: '', entries: [], content: '' })
  const [biliDmForm, setBiliDmForm] = useState({ recipient_uid: '', body: '', mode: 'dry' })

  const tiebaTimerRef = useRef(null)
  const biliTimerRef = useRef(null)

  const clearQrTimers = () => {
    if (tiebaTimerRef.current) { clearInterval(tiebaTimerRef.current); tiebaTimerRef.current = null }
    if (biliTimerRef.current) { clearInterval(biliTimerRef.current); biliTimerRef.current = null }
    setTiebaQr(null)
    setBiliQr(null)
  }

  // Red Line #1: Always cancel QR polling timers on character card switch or unmount
  useEffect(() => {
    const unregister = registerProfileCleanup(clearQrTimers)
    return () => {
      unregister()
      clearQrTimers()
    }
  }, [registerProfileCleanup])

  useEffect(() => {
    setRulesText(stringifyReplacementRules(getSetting('chat.replacement_rules', [])))
  }, [profileVersion])

  useEffect(() => {
    if (activeTab === 'qq') {
      api.v1Get('/relay/list').then(r => setRelays(r.items || [])).catch(() => {})
    } else if (activeTab === 'community') {
      api.v1Get('/bilibili/digests').then(r => setBiliDigests(r)).catch(() => {})
    }
  }, [activeTab, profileVersion, api])

  const startTiebaQr = async () => {
    clearQrTimers()
    try {
      const res = await api.v1Post('/tieba/login/start', {})
      setTiebaQr(res)
      if (res.login_id) {
        let inFlight = false
        tiebaTimerRef.current = setInterval(async () => {
          if (inFlight) return
          inFlight = true
          try {
            const p = await api.v1Post('/tieba/login/poll', { login_id: res.login_id })
            setTiebaQr(prev => ({ ...(prev || {}), ...p }))
            const terminal = ['confirmed', 'success', 'expired', 'cancelled', 'failed', 'error'].includes(p.status) || p.done
            if (terminal) {
              clearInterval(tiebaTimerRef.current)
              tiebaTimerRef.current = null
              if (p.status === 'confirmed' || p.status === 'success') {
                toast('贴吧扫码登录成功！', 'ok')
                runAction('', () => Promise.resolve())
              }
            }
          } catch (err) {
            clearInterval(tiebaTimerRef.current)
            tiebaTimerRef.current = null
            setTiebaQr(prev => prev ? { ...prev, status: 'expired', message: err?.message || '二维码已失效' } : null)
          } finally {
            inFlight = false
          }
        }, 2500)
      }
    } catch (e) { toast(e.message, 'err') }
  }

  const startBiliQr = async () => {
    clearQrTimers()
    try {
      const res = await api.v1Post('/bilibili/login/start', {})
      setBiliQr(res)
      if (res.login_id) {
        let inFlight = false
        biliTimerRef.current = setInterval(async () => {
          if (inFlight) return
          inFlight = true
          try {
            const p = await api.v1Post('/bilibili/login/poll', { login_id: res.login_id })
            setBiliQr(prev => ({ ...(prev || {}), ...p }))
            const terminal = ['confirmed', 'success', 'expired', 'cancelled', 'failed', 'error'].includes(p.status) || p.done
            if (terminal) {
              clearInterval(biliTimerRef.current)
              biliTimerRef.current = null
              if (p.status === 'confirmed' || p.status === 'success') {
                toast('B站扫码登录成功！', 'ok')
                runAction('', () => Promise.resolve())
              }
            }
          } catch (err) {
            clearInterval(biliTimerRef.current)
            biliTimerRef.current = null
            setBiliQr(prev => prev ? { ...prev, status: 'expired', message: err?.message || '二维码已失效' } : null)
          } finally {
            inFlight = false
          }
        }, 2500)
      }
    } catch (e) { toast(e.message, 'err') }
  }

  const tiebaBars = Array.isArray(getSetting('tieba.bars', [])) ? getSetting('tieba.bars', []) : []
  const toggleBarPerm = (path, barName) => {
    const cur = Array.isArray(getSetting(path, [])) ? getSetting(path, []) : []
    const next = cur.includes(barName) ? cur.filter(x => x !== barName) : [...cur, barName]
    setSetting(path, next)
  }

  const groups = Array.isArray(snapshot?.groups) ? snapshot.groups : []
  const compaction = snapshot?.compaction || null
  const obStatus = snapshot?.onebot || {}
  const wxStatus = snapshot?.wechat || {}
  const tbStatus = snapshot?.tieba_status || {}
  const blStatus = snapshot?.bilibili_status || {}

  return (
    <div className="df-list" style={{ gap: 16 }}>
      <Tabs
        active={activeTab}
        onChange={t => navigate('channels', t)}
        tabs={[
          { id: 'qq', label: 'QQ / OneBot · 群生态与空间' },
          { id: 'chat', label: '对话体验 · 替词与压缩 DAG' },
          { id: 'wechat', label: '微信无头虚拟屏' },
          { id: 'community', label: '贴吧 & B站自治渠道' },
        ]}
      />

      {/* 1. QQ / OneBot / Groups / Relay / QQ Social */}
      {activeTab === 'qq' && (
        <div className="df-list" style={{ gap: 14 }}>
          <div className="df-grid-2">
            <Card
              title="OneBot v11 连接与白名单"
              action={
                <Badge tone={obStatus.connected ? 'success' : 'warning'}>
                  <StatusDot state={obStatus.connected ? 'ok' : 'warn'} />
                  {obStatus.connected ? `已连接 (${obStatus.self_id || 'QQ'})` : '未连接'}
                </Badge>
              }
            >
              <ToggleRow label="QQ 渠道总开关" path="onebot.enabled" checked={getSetting('onebot.enabled', false)} dirty={isDirty('onebot.enabled')} onChange={v => setSetting('onebot.enabled', v)} />
              <div className="df-grid-2">
                <Field label="连接模式" dirty={isDirty('onebot.mode')}>
                  <Select value={getSetting('onebot.mode', 'forward')} onChange={v => setSetting('onebot.mode', v)} options={[{ value: 'forward', label: '正向 WebSocket' }, { value: 'reverse', label: '反向 WebSocket' }]} />
                </Field>
                <Field label="主人 QQ 号" dirty={isDirty('onebot.owner_qq')}>
                  <TextInput mono value={getSetting('onebot.owner_qq', '')} onChange={v => setSetting('onebot.owner_qq', v)} placeholder="主人的 QQ 号" />
                </Field>
                <Field label="正向 WS 地址" dirty={isDirty('onebot.url')}>
                  <TextInput mono value={getSetting('onebot.url', 'ws://127.0.0.1:3001')} onChange={v => setSetting('onebot.url', v)} />
                </Field>
                <Field label="反向监听地址 / 端口" dirty={isDirty('onebot.reverse_host') || isDirty('onebot.reverse_port')}>
                  <div className="df-row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                    <TextInput mono value={getSetting('onebot.reverse_host', '127.0.0.1')} onChange={v => setSetting('onebot.reverse_host', v)} />
                    <NumberInput value={getSetting('onebot.reverse_port', 6199)} onChange={v => setSetting('onebot.reverse_port', v)} style={{ width: 92 }} />
                  </div>
                </Field>
              </div>
              <Field label="OneBot Access Token" dirty={isDirty('onebot.access_token')}>
                <SecretInput value={getSetting('onebot.access_token', '')} onChange={v => setSetting('onebot.access_token', v)} />
              </Field>
              <Field label="额外允许私聊 QQ 白名单" dirty={isDirty('onebot.allowed_private_qqs')}>
                <TagListInput value={getSetting('onebot.allowed_private_qqs', [])} onChange={v => setSetting('onebot.allowed_private_qqs', v)} placeholder="QQ号，回车添加" />
              </Field>
              <Field label="允许参与的 QQ 群白名单" dirty={isDirty('onebot.allowed_group_qqs')}>
                <TagListInput value={getSetting('onebot.allowed_group_qqs', [])} onChange={v => setSetting('onebot.allowed_group_qqs', v)} placeholder="群号，回车添加" />
              </Field>
              <Field label="群内点名唤醒昵称列表" dirty={isDirty('onebot.group_address_names')}>
                <TagListInput value={getSetting('onebot.group_address_names', [])} onChange={v => setSetting('onebot.group_address_names', v)} />
              </Field>
            </Card>

            <Card title="QQ 群聊生态开关（13 项）与精力参数">
              <div className="df-toggle-list" style={{ maxHeight: 330, overflowY: 'auto' }}>
                {[
                  ['onebot.group_enabled', 'QQ 群聊总开关', '允许参与白名单群聊'],
                  ['onebot.group_auto_judge_enabled', '活跃窗口气氛自判', '自动判断群话题相关性再接话'],
                  ['onebot.group_energy_enabled', '群聊精力值守护', '发言耗精力、随时间恢复防刷屏'],
                  ['onebot.group_repeat_enabled', '群聊零 Token 跟风复读', 'P49 跟风复读或俏皮打断'],
                  ['onebot.group_smart_quote_enabled', '群聊智能引用', 'P48 被插楼时自动引用原消息'],
                  ['onebot.group_courtesy_mute_enabled', '群聊礼让静音', 'P47 被点名闭嘴时静音 8 分钟'],
                  ['onebot.group_freshness_gate_enabled', '过时回复新鲜度门控', 'P45 刷楼 >=6 条放弃过时回复'],
                  ['onebot.group_joke_boundary_enabled', '玩笑边界记忆', 'P51 群成员玩笑敏感度记忆（7 天半衰期）'],
                  ['onebot.group_fish_guard_enabled', '多 Bot 灌水保护', 'S29 多 Bot 或高频灌水自动闭嘴'],
                  ['onebot.group_spam_cmd_filter_enabled', '群指令过滤', 'S28 过滤非主人 #签到/#抽奖 等短指令'],
                  ['onebot.group_relay_enabled', '跨窗口递话/蹲人', 'P61 跨群/私聊递话并带回执'],
                  ['onebot.group_turn_guard_enabled', '单人刷屏轮次闸门', '限制群内单人高频连发触发回复'],
                  ['onebot.laya_gate_enabled', 'Laya 群聊快速门控', '本地 System-1 仲裁（与 laya.enabled 联动）'],
                ].map(([p, lbl, desc]) => (
                  <ToggleRow key={p} path={p} label={lbl} desc={desc} checked={getSetting(p, true)} dirty={isDirty(p)} onChange={v => setSetting(p, v)} />
                ))}
              </div>
              <SliderField
                label="旁听自然接话采样概率"
                value={getSetting('onebot.group_reply_probability', 0.72)}
                dirty={isDirty('onebot.group_reply_probability')}
                format={v => `${Math.round(v * 100)}%`}
                onChange={v => setSetting('onebot.group_reply_probability', v)}
              />
              <div className="df-grid-3">
                <Field label="空气护栏最大连说" dirty={isDirty('onebot.group_air_guard_max_turns')}><NumberInput min={1} max={20} value={getSetting('onebot.group_air_guard_max_turns', 5)} onChange={v => setSetting('onebot.group_air_guard_max_turns', v)} /></Field>
                <Field label="唤醒活跃时长(分)" dirty={isDirty('onebot.group_engagement_minutes')}><NumberInput min={1} max={120} value={getSetting('onebot.group_engagement_minutes', 12)} onChange={v => setSetting('onebot.group_engagement_minutes', v)} /></Field>
                <Field label="点名防抖(ms)" dirty={isDirty('onebot.group_mention_debounce_ms')}><NumberInput min={0} max={15000} value={getSetting('onebot.group_mention_debounce_ms', 0)} onChange={v => setSetting('onebot.group_mention_debounce_ms', v)} /></Field>
                <Field label="旁听合并防抖(ms)" dirty={isDirty('onebot.group_debounce_ms')}><NumberInput min={0} max={15000} value={getSetting('onebot.group_debounce_ms', 0)} onChange={v => setSetting('onebot.group_debounce_ms', v)} /></Field>
                <Field label="精力每分恢复" dirty={isDirty('onebot.group_energy_regen_per_min')}><NumberInput min={1} max={50} value={getSetting('onebot.group_energy_regen_per_min', 5)} onChange={v => setSetting('onebot.group_energy_regen_per_min', v)} /></Field>
                <Field label="接话最低精力" dirty={isDirty('onebot.group_energy_min_reply')}><NumberInput min={0} max={100} value={getSetting('onebot.group_energy_min_reply', 25)} onChange={v => setSetting('onebot.group_energy_min_reply', v)} /></Field>
              </div>
            </Card>
          </div>

          {/* Group Runtime Control & Relay */}
          <div className="df-grid-2">
            <Card title={`已记录 QQ 群控制（${groups.length}）`} desc="单群静音锁定、手动触发暖群测试与群晚安测试">
              {groups.length === 0 ? <EmptyState title="尚未记录到群聊状态" /> : (
                <div className="df-list" style={{ maxHeight: 280, overflowY: 'auto' }}>
                  {groups.map(g => (
                    <div key={g.group_id} className="df-list-item">
                      <div className="df-row-between">
                        <div>
                          <strong>{g.group_name || g.group_id}</strong> <span className="df-toggle-path">{g.group_id}</span>
                          {g.llm_blocked && <Badge tone="danger" style={{ marginLeft: 6 }}>已静音锁定</Badge>}
                        </div>
                        <div className="df-row" style={{ gap: 6 }}>
                          <Button size="sm" variant={g.llm_blocked ? 'teal' : 'danger'} onClick={() => runAction(g.llm_blocked ? '已恢复该群发言' : '已静音锁定该群', () => api.v1Post('/groups/llm', { group_id: g.group_id, blocked: !g.llm_blocked }))}>
                            {g.llm_blocked ? '解除静音' : '静音锁定'}
                          </Button>
                          <Button size="sm" onClick={() => runAction('已触发暖群测试', () => api.v1Post('/groups/warm-test', { group_id: g.group_id }))}>暖群测试</Button>
                          <Button size="sm" onClick={() => runAction('已触发群晚安测试', () => api.v1Post('/groups/goodnight-test', { group_id: g.group_id }))}>晚安测试</Button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card title={`P61 跨窗口递话 / 蹲人任务（${relays.length}）`}>
              <div className="df-grid-3">
                <TextInput mono value={relayForm.target_group_id} onChange={v => setRelayForm(f => ({ ...f, target_group_id: v }))} placeholder="目标群号（必填）" />
                <TextInput mono value={relayForm.target_user_id} onChange={v => setRelayForm(f => ({ ...f, target_user_id: v }))} placeholder="目标 QQ（与昵称二选一）" />
                <TextInput value={relayForm.target_name} onChange={v => setRelayForm(f => ({ ...f, target_name: v }))} placeholder="对方昵称（与QQ二选一）" />
              </div>
              <div className="df-row" style={{ gap: 6 }}>
                <TextInput value={relayForm.message} onChange={v => setRelayForm(f => ({ ...f, message: v }))} placeholder="要托大肥鱼转达的话..." style={{ flex: 1 }} />
                <Button size="sm" variant="primary" onClick={async () => {
                  if (!relayForm.target_group_id.trim()) return toast('请填写目标群号', 'err')
                  if (!relayForm.target_user_id.trim() && !relayForm.target_name.trim()) return toast('请填写目标 QQ 或对方昵称', 'err')
                  if (!relayForm.message.trim()) return toast('请填写递话内容', 'err')
                  await runAction('已创建跨窗口递话任务', () => api.v1Post('/relay/create', relayForm), { refresh: false })
                  const r = await api.v1Get('/relay/list')
                  setRelays(r.items || [])
                  setRelayForm(f => ({ ...f, message: '' }))
                }}>创建任务</Button>
              </div>
              <div className="df-list" style={{ maxHeight: 170, overflowY: 'auto' }}>
                {relays.map(t => (
                  <div key={t.id} className="df-list-item">
                    <div className="df-row-between">
                      <span><Badge>{t.status || 'pending'}</Badge> <strong>{t.targetName || t.target_name || t.targetUserId || t.targetGroupId}</strong>：{t.message}</span>
                      <Button size="sm" variant="ghost" onClick={async () => {
                        await api.v1Post('/relay/cancel', { id: t.id })
                        setRelays(cur => cur.filter(x => x.id !== t.id))
                        toast('已取消递话任务', 'info')
                      }}><TrashIcon size={13} /></Button>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          </div>

          {/* QQ Social & QZone & Custom Faces */}
          <div className="df-grid-2">
            <Card title="QQ 社交与空间开关（6 项）& 状态/签名操作">
              <div className="df-toggle-list">
                {[
                  ['qq_social.auto_sync_status', '自动同步 QQ 在线状态', '作息阶段变化自动同步'],
                  ['qq_social.auto_sync_signature', '自动同步 QQ 个性签名', '每日结合心情/节气更新'],
                  ['qq_social.typing_indicator_enabled', '私聊「正在输入」提示', '生成回复时显示输入态心跳'],
                  ['qq_social.qzone_enabled', 'QQ 空间总开关', '允许读写、点赞、评论说说'],
                  ['qq_social.qzone_auto_like_owner', '自动点赞主人说说', '发现主人新说说自动点赞'],
                  ['qq_social.qzone_auto_comment_owner', '自动评论主人说说', '发现主人新说说留一句短评'],
                ].map(([p, lbl, desc]) => (
                  <ToggleRow key={p} path={p} label={lbl} desc={desc} checked={getSetting(p, true)} dirty={isDirty(p)} onChange={v => setSetting(p, v)} />
                ))}
              </div>
              <Field label="发说说默认可见范围" dirty={isDirty('qq_social.qzone_default_right')}>
                <Select
                  value={String(getSetting('qq_social.qzone_default_right', 4))}
                  onChange={v => setSetting('qq_social.qzone_default_right', Number(v))}
                  options={[{ value: '1', label: '1 · 所有人可见' }, { value: '4', label: '4 · 仅好友可见' }, { value: '64', label: '64 · 仅自己可见' }]}
                />
              </Field>
              <div className="df-row" style={{ gap: 6 }}>
                <TextInput value={sigText} onChange={setSigText} placeholder="立即修改 QQ 个性签名..." style={{ flex: 1 }} />
                <Button size="sm" variant="primary" onClick={() => runAction('已更新 QQ 个性签名', () => api.v1Post('/qq/signature', { text: sigText }), { refresh: false })}>改个签</Button>
              </div>
              <div className="df-row" style={{ gap: 6 }}>
                <Select value={qqStatusMode} onChange={setQqStatusMode} style={{ width: 96 }} options={[{ value: 'diy', label: 'DIY 状态' }, { value: 'std', label: '标准状态' }]} />
                {qqStatusMode === 'diy' ? (
                  <>
                    <NumberInput value={qqStatusFaceId} onChange={setQqStatusFaceId} style={{ width: 68 }} aria-label="表情ID" />
                    <TextInput value={qqStatusWording} onChange={setQqStatusWording} placeholder="自定义在线状态文案..." style={{ flex: 1 }} />
                  </>
                ) : (
                  <Select value={String(qqStdStatus)} onChange={v => setQqStdStatus(Number(v))} style={{ flex: 1 }} options={[{ value: '10', label: '在线 (10)' }, { value: '30', label: '离开 (30)' }, { value: '50', label: '忙碌 (50)' }, { value: '60', label: 'Q我吧 (60)' }, { value: '70', label: '请勿打扰 (70)' }]} />
                )}
                <Button size="sm" variant="teal" onClick={() => runAction('已切换 QQ 在线状态', () => api.v1Post('/qq/status', qqStatusMode === 'diy' ? { mode: 'diy', face_id: qqStatusFaceId, wording: qqStatusWording } : { mode: 'std', status: qqStdStatus }), { refresh: false })}>切换状态</Button>
              </div>
            </Card>

            <Card
              title="QQ 空间动态 & QQ 收藏表情同步"
              action={
                <div className="df-row" style={{ gap: 6 }}>
                  <Button size="sm" onClick={async () => {
                    try { const r = await api.v1Get('/qq/qzone/feeds', { count: 8 }); setQzoneFeeds(r.feeds || []); toast(`已拉取 ${r.feeds?.length || 0} 条说说`, 'ok') }
                    catch (e) { toast(e.message, 'err') }
                  }}>拉取动态</Button>
                  <Button size="sm" variant="teal" onClick={async () => {
                    try { const r = await api.v1Post('/qq/custom-faces/sync', { count: 30 }); toast(`同步 QQ 收藏表情：导入 ${r.imported} / 跳过 ${r.skipped}`, 'ok') }
                    catch (e) { toast(e.message, 'err') }
                  }}>同步收藏表情</Button>
                </div>
              }
            >
              <div className="df-row" style={{ gap: 6 }}>
                <TextInput value={qzonePostText} onChange={setQzonePostText} placeholder="以大肥鱼身份发一条 QQ 空间说说..." style={{ flex: 1 }} />
                <Button size="sm" variant="primary" onClick={async () => {
                  if (!qzonePostText.trim()) return toast('说说内容不能为空', 'err')
                  await runAction('已发布 QQ 空间说说', () => api.v1Post('/qq/qzone/post', { content: qzonePostText.trim() }), { refresh: false })
                  setQzonePostText('')
                }}>发说说</Button>
              </div>
              <div className="df-list" style={{ maxHeight: 240, overflowY: 'auto' }}>
                {qzoneFeeds.length === 0 ? <EmptyState title="点击右上角拉取 QQ 空间动态" /> : qzoneFeeds.map(f => (
                  <div key={f.tid} className="df-list-item">
                    <div className="df-row-between">
                      <strong>{f.nickname || f.uin}</strong>
                      <div className="df-row" style={{ gap: 6 }}>
                        <Badge>赞 {f.like_count}</Badge>
                        <Button size="sm" onClick={() => runAction('已点赞该说说', () => api.v1Post('/qq/qzone/like', { tid: f.tid, target_uin: f.uin, abstime: f.created_time }), { refresh: false })}>点赞</Button>
                      </div>
                    </div>
                    <div style={{ fontSize: 12.5 }}>{f.content}</div>
                    <div className="df-row" style={{ gap: 6 }}>
                      <TextInput value={qzoneCommentMap[f.tid] || ''} onChange={v => setQzoneCommentMap(m => ({ ...m, [f.tid]: v }))} placeholder="评论一句..." style={{ flex: 1, padding: '4px 8px' }} />
                      <Button size="sm" onClick={async () => {
                        const c = (qzoneCommentMap[f.tid] || '').trim()
                        if (!c) return
                        await runAction('评论已发送', () => api.v1Post('/qq/qzone/comment', { tid: f.tid, target_uin: f.uin, content: c }), { refresh: false })
                        setQzoneCommentMap(m => ({ ...m, [f.tid]: '' }))
                      }}>评论</Button>
                    </div>
                  </div>
                ))}
              </div>
              <div className="df-row" style={{ gap: 6 }}>
                <Button size="sm" onClick={async () => {
                  try { const r = await api.v1Get('/qq/custom-faces', { count: 24 }); setCustomFaces(r.items || []); toast(`获取到 ${r.count || 0} 个 QQ 收藏表情`, 'ok') }
                  catch (e) { toast(e.message, 'err') }
                }}>预览 QQ 收藏表情 ({customFaces.length})</Button>
              </div>
            </Card>
          </div>
        </div>
      )}

      {/* 2. Chat Experience, Replacement Rules & Compaction DAG */}
      {activeTab === 'chat' && (
        <div className="df-grid-2">
          <Card title="对话体验与防稀释开关（14 项）">
            <div className="df-toggle-list">
              {[
                ['chat.debounce_enabled', '入站消息防抖合并', '语义防抖，合并用户连发短句'],
                ['chat.pre_first_token_steering_enabled', '首字前实时补话打断', 'P31 首字前收到补话自动打断重算'],
                ['chat.passive_cadence_guard_enabled', '被动对话防复读纠偏', 'P38 0ms 节奏反惯性检测'],
                ['chat.recall_vault_enabled', '撤回记忆环', 'P37 记住近 5 条撤回摘要，仅主人追问时轻声提'],
                ['chat.goodnight_silence_enabled', '晚安收尾静默', '互道晚安后自动收尾不继续打扰'],
                ['chat.recall_silence_enabled', '撤回后静默', '收到撤回事件默认静默不追问'],
                ['chat.segmentation_enabled', '多气泡分段发送', '拆分为多条自然短消息依次发出'],
                ['chat.pre_reply_reaction_enabled', '回复前表情回应', '回复前先给消息贴 QQ 表情'],
                ['chat.poke_enabled', '戳一戳互动', '响应戳一戳并按概率回戳'],
                ['chat.pure_companion_tools', '纯净陪伴防稀释模式', '私聊仅挂轻量工具，最大化人格浓度'],
                ['chat.cross_group_to_private', '群聊→私聊单向衔接', '群公开话题自然衔接私聊（私聊永不反向泄密）'],
                ['chat.emotion_engine_enabled', '三维连续情绪引擎', 'F1 情绪演化、温度尾注与检索微调'],
                ['chat.people_align_enabled', '跨平台受控认人', 'F2 QQ ↔ 贴吧/B站审批绑定熟人'],
                ['chat.compaction.enabled', '自动上下文无损压缩', '超阈值自动压缩旧历史并写入不可变 DAG'],
              ].map(([p, lbl, desc]) => (
                <ToggleRow key={p} path={p} label={lbl} desc={desc} checked={getSetting(p, true)} dirty={isDirty(p)} onChange={v => setSetting(p, v)} />
              ))}
            </div>
          </Card>

          <div className="df-list" style={{ gap: 14 }}>
            <Card title="防抖、分段、回应与出口替词规则">
              <div className="df-grid-3">
                <Field label="Agent 模式预设 ID" dirty={isDirty('chat.agent_preset_id')}><TextInput mono value={getSetting('chat.agent_preset_id', 'chat')} onChange={v => setSetting('chat.agent_preset_id', v)} /></Field>
                <Field label="回复前表情模式" dirty={isDirty('chat.pre_reply_reaction_mode')}>
                  <Select value={getSetting('chat.pre_reply_reaction_mode', 'emotional_keep')} onChange={v => setSetting('chat.pre_reply_reaction_mode', v)} options={[{ value: 'emotional_keep', label: '按情绪保留' }, { value: 'processing_ack', label: '发完撤回' }]} />
                </Field>
                <Field label="QQ 表情回应 ID" dirty={isDirty('chat.pre_reply_emoji_id')}><NumberInput value={getSetting('chat.pre_reply_emoji_id', 212)} onChange={v => setSetting('chat.pre_reply_emoji_id', v)} /></Field>
                <Field label="防抖下限(ms)" dirty={isDirty('chat.debounce_min_ms')}><NumberInput value={getSetting('chat.debounce_min_ms', 3500)} onChange={v => setSetting('chat.debounce_min_ms', v)} /></Field>
                <Field label="防抖上限(ms)" dirty={isDirty('chat.debounce_max_ms')}><NumberInput value={getSetting('chat.debounce_max_ms', 5500)} onChange={v => setSetting('chat.debounce_max_ms', v)} /></Field>
                <Field label="防抖总封顶(ms)" dirty={isDirty('chat.debounce_total_cap_ms')}><NumberInput value={getSetting('chat.debounce_total_cap_ms', 12000)} onChange={v => setSetting('chat.debounce_total_cap_ms', v)} /></Field>
                <Field label="最多拆分气泡 (1..8)" dirty={isDirty('chat.segment_max_parts')}><NumberInput min={1} max={8} value={getSetting('chat.segment_max_parts', 4)} onChange={v => setSetting('chat.segment_max_parts', v)} /></Field>
                <Field label="拆分最小字数" dirty={isDirty('chat.segment_min_chars')}><NumberInput min={1} max={100} value={getSetting('chat.segment_min_chars', 5)} onChange={v => setSetting('chat.segment_min_chars', v)} /></Field>
                <Field label="气泡停顿(ms)" dirty={isDirty('chat.segment_gap_ms')}><NumberInput min={0} max={10000} value={getSetting('chat.segment_gap_ms', 1000)} onChange={v => setSetting('chat.segment_gap_ms', v)} /></Field>
              </div>
              <div className="df-grid-2">
                <SliderField label="被戳回戳概率" value={getSetting('chat.poke_back_probability', 0.4)} dirty={isDirty('chat.poke_back_probability')} format={v => `${Math.round(v * 100)}%`} onChange={v => setSetting('chat.poke_back_probability', v)} />
                <SliderField label="动态上下文注入字数预算" min={500} max={2600} step={50} value={getSetting('chat.dynamic_context_budget', 800)} dirty={isDirty('chat.dynamic_context_budget')} format={v => `${v} 字`} onChange={v => setSetting('chat.dynamic_context_budget', v)} />
              </div>
              <Field label="出口替词规则（每行 原词=>替词，正则用 /pattern/=>替词）" dirty={isDirty('chat.replacement_rules')}>
                <TextArea
                  rows={3}
                  mono
                  value={rulesText}
                  onChange={v => {
                    setRulesText(v)
                    setSetting('chat.replacement_rules', parseReplacementRulesText(v))
                  }}
                  placeholder={'示例：\n作为AI=>本鱼\n/抱歉.*?帮不上/=>这事我也不太熟捏'}
                />
              </Field>
            </Card>

            <Card
              title="上下文无损压缩 & 不可变 DAG 检索"
              action={
                <Button size="sm" variant="primary" disabled={compactBusy} onClick={async () => {
                  setCompactBusy(true)
                  try { await runAction('已执行手动上下文压缩', () => api.v1Post('/compaction/compact', {})) }
                  finally { setCompactBusy(false) }
                }}>立即压缩当前会话</Button>
              }
            >
              <SliderField
                label="自动压缩触发窗口占比"
                min={0.03}
                max={0.8}
                step={0.01}
                value={getSetting('chat.compaction.thresholdRatio', 0.12)}
                dirty={isDirty('chat.compaction.thresholdRatio')}
                format={v => `${Math.round(v * 100)}%`}
                onChange={v => setSetting('chat.compaction.thresholdRatio', v)}
              />
              <div className="df-grid-2">
                <Field label="压缩后保留原文 tokens" hint="1000..120000" dirty={isDirty('chat.compaction.retainTokens')}>
                  <NumberInput min={1000} max={120000} step={500} value={getSetting('chat.compaction.retainTokens', 15000)} onChange={v => setSetting('chat.compaction.retainTokens', v)} />
                </Field>
                <Field label="交接摘要最大 tokens" hint="500..16384" dirty={isDirty('chat.compaction.maxTokens')}>
                  <NumberInput min={500} max={16384} step={256} value={getSetting('chat.compaction.maxTokens', 6000)} onChange={v => setSetting('chat.compaction.maxTokens', v)} />
                </Field>
              </div>
              {Array.isArray(compaction?.sessions) && compaction.sessions.length > 0 && (
                <div className="df-list" style={{ maxHeight: 120, overflowY: 'auto' }}>
                  {compaction.sessions.map((s, i) => {
                    const sid = s.session_id || s.sessionId || ''
                    return (
                      <div key={sid || i} className="df-list-item" style={{ padding: '6px 10px' }}>
                        <div className="df-row-between">
                          <span className="df-mono" style={{ fontSize: 11.5 }}>{sid}</span>
                          <Button size="sm" disabled={!sid} onClick={() => runAction('已压缩该会话', () => api.v1Post('/compaction/compact', { session_id: sid }))}>压缩</Button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
              <div className="df-row" style={{ gap: 6 }}>
                <TextInput value={dagQuery} onChange={setDagQuery} placeholder="检索不可变压缩历史 DAG 摘要..." style={{ flex: 1 }} />
                <Button size="sm" variant="teal" onClick={async () => {
                  const r = await api.v1Get('/compaction/dag', { q: dagQuery, limit: 15 })
                  setDagItems(r.items || [])
                }}>检索 DAG</Button>
              </div>
              {dagItems.length > 0 && (
                <div className="df-list" style={{ maxHeight: 180, overflowY: 'auto' }}>
                  {dagItems.map((n, i) => (
                    <div key={n.id || i} className="df-list-item">
                      {/* Spec Pitfall #5: n.summaryL0 */}
                      <div style={{ fontSize: 12.5 }}>{n.summaryL0 || n.summary || JSON.stringify(n)}</div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </div>
      )}

      {/* 3. WeChat Headless Virtual Display */}
      {activeTab === 'wechat' && (
        <div className="df-grid-2">
          <Card
            title="微信无头虚拟屏开关（9 项）"
            action={
              <Badge tone={wxStatus.running || wxStatus.connected ? 'success' : 'warning'}>
                <StatusDot state={wxStatus.running || wxStatus.connected ? 'ok' : 'warn'} />
                {wxStatus.running ? '运行中' : '未运行'}
              </Badge>
            }
          >
            <div className="df-toggle-list">
              {[
                ['wechat.enabled', '微信渠道总开关', '手机无头虚拟屏微信通道（与 QQ 并存）'],
                ['wechat.merge_owner_to_qq', '主人微信合并至 QQ 会话', '共享上下文与记忆，回信原路发回微信'],
                ['wechat.allow_all_private', '允许任意好友私聊', '关闭后仅响应好友私聊白名单'],
                ['wechat.group_enabled', '启用微信群聊', '是否响应微信群聊消息'],
                ['wechat.allow_all_groups', '允许任意微信群', '关闭后仅响应微信群白名单'],
                ['wechat.read_images', '自动读取入站图片/动画表情', '收到图片自动抓图喂给多模态模型'],
                ['wechat.send_stickers', '允许发送表情包与梗图', '通过固定相册流程在微信发图'],
                ['wechat.always_keep_vdisplay', '虚拟屏 24 小时常驻保活', '热态发信约 3~5 秒，遇高优任务自动让路'],
                ['wechat.keep_wechat_home', '发完自动退回微信首页', '确保后台系统通知栏持续触发'],
              ].map(([p, lbl, desc]) => (
                <ToggleRow key={p} path={p} label={lbl} desc={desc} checked={getSetting(p, true)} dirty={isDirty(p)} onChange={v => setSetting(p, v)} />
              ))}
            </div>
          </Card>

          <Card
            title="微信参数配置与发信调试"
            action={<Button size="sm" variant="teal" onClick={() => runAction('已执行一次微信通知轮询', () => api.v1Post('/wechat/poll-now', {}))}><RefreshIcon size={13} /> 立即轮询</Button>}
          >
            <div className="df-grid-2">
              <Field label="机器人自身微信昵称" dirty={isDirty('wechat.self_name')}><TextInput value={getSetting('wechat.self_name', '')} onChange={v => setSetting('wechat.self_name', v)} /></Field>
              <Field label="主人的微信备注或昵称" dirty={isDirty('wechat.owner_name')}><TextInput value={getSetting('wechat.owner_name', '')} onChange={v => setSetting('wechat.owner_name', v)} /></Field>
              <Field label="通知栏轮询间隔 (ms, >=1000)" dirty={isDirty('wechat.poll_interval_ms')}><NumberInput min={1000} max={30000} value={getSetting('wechat.poll_interval_ms', 1000)} onChange={v => setSetting('wechat.poll_interval_ms', v)} /></Field>
              <Field label="非常驻虚拟屏保留时长(ms)" dirty={isDirty('wechat.send_idle_release_ms')}><NumberInput min={5000} max={180000} value={getSetting('wechat.send_idle_release_ms', 25000)} onChange={v => setSetting('wechat.send_idle_release_ms', v)} /></Field>
            </div>
            <div className="df-grid-3">
              <Field label="虚拟屏宽度" dirty={isDirty('wechat.display_width')}><NumberInput value={getSetting('wechat.display_width', 720)} onChange={v => setSetting('wechat.display_width', v)} /></Field>
              <Field label="虚拟屏高度" dirty={isDirty('wechat.display_height')}><NumberInput value={getSetting('wechat.display_height', 1600)} onChange={v => setSetting('wechat.display_height', v)} /></Field>
              <Field label="虚拟屏 DPI" dirty={isDirty('wechat.display_density')}><NumberInput value={getSetting('wechat.display_density', 280)} onChange={v => setSetting('wechat.display_density', v)} /></Field>
            </div>
            <Field label="好友私聊白名单" dirty={isDirty('wechat.allowed_private_names')}><TagListInput value={getSetting('wechat.allowed_private_names', [])} onChange={v => setSetting('wechat.allowed_private_names', v)} /></Field>
            <Field label="好友私聊黑名单" dirty={isDirty('wechat.blocked_private_names')}><TagListInput value={getSetting('wechat.blocked_private_names', [])} onChange={v => setSetting('wechat.blocked_private_names', v)} /></Field>
            <Field label="微信群白名单" dirty={isDirty('wechat.allowed_group_names')}><TagListInput value={getSetting('wechat.allowed_group_names', [])} onChange={v => setSetting('wechat.allowed_group_names', v)} /></Field>
            <Field label="微信群黑名单" dirty={isDirty('wechat.blocked_group_names')}><TagListInput value={getSetting('wechat.blocked_group_names', [])} onChange={v => setSetting('wechat.blocked_group_names', v)} /></Field>

            <div style={{ borderTop: '1px solid var(--df-border)', paddingTop: 10 }}>
              <strong style={{ fontSize: 13 }}>实时发信 / 发图调试</strong>
              <div className="df-grid-2" style={{ marginTop: 6 }}>
                <TextInput value={wxTarget} onChange={setWxTarget} placeholder="目标会话名称（如 文件传输助手）" />
                <TextInput value={wxText} onChange={setWxText} placeholder="测试文本内容..." />
              </div>
              <div className="df-row" style={{ gap: 6, marginTop: 8 }}>
                <Button size="sm" variant="primary" onClick={() => runAction('微信测试文本已发送', () => api.v1Post('/wechat/test-send', { chat_name: wxTarget, text: wxText }))}>发送测试文字</Button>
                <Button size="sm" variant="teal" onClick={() => runAction('微信随机表情/梗图已发送', () => api.v1Post('/wechat/test-image', { chat_name: wxTarget }))}>发送测试图片</Button>
              </div>
            </div>
          </Card>
        </div>
      )}

      {/* 4. Tieba & Bilibili Autonomous Channels */}
      {activeTab === 'community' && (
        <div className="df-list" style={{ gap: 16 }}>
          {/* Tieba */}
          <Card
            title="贴吧自治渠道（8 项开关 · 分吧三权矩阵 · 扫码登录）"
            action={
              <div className="df-row" style={{ gap: 6 }}>
                <Badge tone={tbStatus.logged_in ? 'success' : 'warning'}>{tbStatus.logged_in ? `已登录 ${tbStatus.name || tbStatus.user_name || tbStatus.uid || ''}` : '未登录'}</Badge>
                <Button size="sm" variant="primary" onClick={startTiebaQr}>扫码登录</Button>
                <Button size="sm" onClick={() => runAction('贴吧登录态已验证', () => api.v1Post('/tieba/verify', {}))}>验证</Button>
                <Button size="sm" variant="teal" onClick={() => runAction('已执行贴吧每日签到', () => api.v1Post('/tieba/sign', {}))}>一键签到</Button>
                <Button size="sm" onClick={() => runAction('已检查贴吧收件箱', () => api.v1Post('/tieba/inbox', {}))}>查收件箱</Button>
                <Button size="sm" onClick={() => runAction('已清除贴吧退避冷却', () => api.v1Post('/tieba/clear-backoff', {}))}>清退避</Button>
                <Button size="sm" onClick={() => runAction('已触发逛吧读帖', () => api.v1Post('/idle/tieba', {}))}>逛吧一次</Button>
                <Button size="sm" onClick={() => runAction('已触发贴吧试互动(dry)', () => api.v1Post('/idle/tieba-interact', { mode: 'dry' }))}>试互动</Button>
              </div>
            }
          >
            {tiebaQr && (
              <div className="df-list-item">
                <div className="df-row-between">
                  <strong>贴吧扫码登录：{tiebaQr.status || '等待扫码'}</strong>
                  <Button size="sm" variant="danger" onClick={async () => { clearQrTimers(); await api.v1Post('/tieba/login/cancel', {}).catch(() => {}) }}>取消</Button>
                </div>
                {(tiebaQr.qr_data_url || tiebaQr.qr_url) && (
                  <img src={tiebaQr.qr_data_url || tiebaQr.qr_url} alt="贴吧登录二维码" style={{ width: 160, height: 160, borderRadius: 10 }} />
                )}
              </div>
            )}

            <div className="df-grid-2">
              <div className="df-toggle-list">
                {[
                  ['tieba.enabled', '贴吧渠道总开关', '贴吧巡逛与互动总开关'],
                  ['tieba.permissions.reply', '允许文字回帖', '在准回白名单吧回帖'],
                  ['tieba.permissions.image_reply', '允许带图回帖', '主楼回帖附带表情包或梗图'],
                  ['tieba.permissions.sub_reply', '允许回复楼中楼', '回复楼中楼权限'],
                  ['tieba.permissions.post', '允许主动发新帖', '在准发白名单吧发主题帖'],
                  ['tieba.permissions.sign', '允许每日签到', '自动每日贴吧签到'],
                  ['tieba.permissions.inbox_monitor', '回复通知收件箱监测', '定时轮询 @/回复通知'],
                  ['tieba.permissions.bar_style_learning', '各吧说话风格学习', '从逛吧内容学习表达风格'],
                ].map(([p, lbl, desc]) => (
                  <ToggleRow key={p} path={p} label={lbl} desc={desc} checked={getSetting(p, false)} dirty={isDirty(p)} onChange={v => setSetting(p, v)} />
                ))}
              </div>

              <div className="df-list" style={{ gap: 10 }}>
                <Field label="手动保存贴吧 Cookie (BDUSS/STOKEN)">
                  <div className="df-row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                    <SecretInput value={tiebaCookie} onChange={setTiebaCookie} placeholder="粘贴贴吧 Cookie..." />
                    <Button size="sm" variant="primary" onClick={async () => { await runAction('贴吧 Cookie 已保存并验证', () => api.v1Post('/tieba/cookie', { cookie: tiebaCookie })); setTiebaCookie('') }}>保存</Button>
                  </div>
                </Field>
                <Field label="关注贴吧列表" dirty={isDirty('tieba.bars')}>
                  <TagListInput value={tiebaBars} onChange={v => setSetting('tieba.bars', v.map(s => s.replace(/吧$/, '')))} placeholder="输入吧名回车添加" />
                </Field>
                {tiebaBars.length > 0 && (
                  <div className="df-table-wrap">
                    <table className="df-table">
                      <thead><tr><th>贴吧</th><th>准回帖</th><th>准发帖</th><th>准学习</th></tr></thead>
                      <tbody>
                        {tiebaBars.map(bar => (
                          <tr key={bar}>
                            <td><strong>{bar}吧</strong></td>
                            {['tieba.autonomous_reply_bars', 'tieba.proactive_post_bars', 'tieba.learning_bars'].map(p => (
                              <td key={p}>
                                <input type="checkbox" checked={(getSetting(p, []) || []).includes(bar)} onChange={() => toggleBarPerm(p, bar)} />
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                <SliderField label="贴吧回帖兜底配图概率" value={getSetting('tieba.image_reply_probability', 0.35)} dirty={isDirty('tieba.image_reply_probability')} format={v => `${Math.round(v * 100)}%`} onChange={v => setSetting('tieba.image_reply_probability', v)} />
                <div className="df-grid-3">
                  <Field label="每小时写上限" dirty={isDirty('tieba.limits.hourly_write_limit')}><NumberInput value={getSetting('tieba.limits.hourly_write_limit', 6)} onChange={v => setSetting('tieba.limits.hourly_write_limit', v)} /></Field>
                  <Field label="最小写间隔(秒)" dirty={isDirty('tieba.limits.min_write_interval_seconds')}><NumberInput value={getSetting('tieba.limits.min_write_interval_seconds', 120)} onChange={v => setSetting('tieba.limits.min_write_interval_seconds', v)} /></Field>
                  <Field label="读帖周期(分)" dirty={isDirty('tieba.browse_interval_minutes')}><NumberInput value={getSetting('tieba.browse_interval_minutes', 60)} onChange={v => setSetting('tieba.browse_interval_minutes', v)} /></Field>
                  <Field label="回帖周期(分)" dirty={isDirty('tieba.interact_interval_minutes')}><NumberInput value={getSetting('tieba.interact_interval_minutes', 30)} onChange={v => setSetting('tieba.interact_interval_minutes', v)} /></Field>
                  <Field label="发帖冷却(时)" dirty={isDirty('tieba.proactive_post_interval_hours')}><NumberInput value={getSetting('tieba.proactive_post_interval_hours', 12)} onChange={v => setSetting('tieba.proactive_post_interval_hours', v)} /></Field>
                </div>

                <div style={{ borderTop: '1px solid var(--df-border)', paddingTop: 8 }}>
                  <strong style={{ fontSize: 12.5 }}>手动回帖 / 发帖调试（默认预演 dry）</strong>
                  <div className="df-row" style={{ gap: 6, marginTop: 6 }}>
                    <TextInput value={tiebaReplyForm.bar} onChange={v => setTiebaReplyForm(f => ({ ...f, bar: v }))} placeholder="贴吧名" style={{ width: 92 }} />
                    <TextInput mono value={tiebaReplyForm.thread_id} onChange={v => setTiebaReplyForm(f => ({ ...f, thread_id: v }))} placeholder="帖子 tid" style={{ width: 110 }} />
                    <TextInput value={tiebaReplyForm.body} onChange={v => setTiebaReplyForm(f => ({ ...f, body: v }))} placeholder="回复内容..." style={{ flex: 1 }} />
                    <Select value={tiebaReplyForm.mode} onChange={v => setTiebaReplyForm(f => ({ ...f, mode: v }))} style={{ width: 82 }} options={[{ value: 'dry', label: '预演' }, { value: 'go', label: '实发' }]} />
                    <Button size="sm" variant="primary" onClick={() => runAction('贴吧回帖请求已执行', () => api.v1Post('/tieba/reply', tiebaReplyForm), { refresh: false })}>回帖</Button>
                  </div>
                  <div className="df-row" style={{ gap: 6, marginTop: 6 }}>
                    <TextInput value={tiebaPostForm.bar} onChange={v => setTiebaPostForm(f => ({ ...f, bar: v }))} placeholder="贴吧名" style={{ width: 92 }} />
                    <TextInput value={tiebaPostForm.title} onChange={v => setTiebaPostForm(f => ({ ...f, title: v }))} placeholder="帖子标题" style={{ width: 130 }} />
                    <TextInput value={tiebaPostForm.body} onChange={v => setTiebaPostForm(f => ({ ...f, body: v }))} placeholder="正文..." style={{ flex: 1 }} />
                    <Select value={tiebaPostForm.mode} onChange={v => setTiebaPostForm(f => ({ ...f, mode: v }))} style={{ width: 82 }} options={[{ value: 'dry', label: '预演' }, { value: 'go', label: '实发' }]} />
                    <Button size="sm" variant="teal" onClick={() => runAction('贴吧发帖请求已执行', () => api.v1Post('/tieba/post', tiebaPostForm), { refresh: false })}>发帖</Button>
                  </div>
                </div>
              </div>
            </div>

            {(snapshot?.tieba_outbox || []).length > 0 && (
              <div className="df-list-item" style={{ marginTop: 6 }}>
                <div className="df-row-between">
                  <strong>近期贴吧回帖 / 发帖记录（{(snapshot?.tieba_outbox || []).length}）</strong>
                  <Button size="sm" variant="ghost" onClick={() => navigate('home', 'activity')}>查看完整活动时间线 →</Button>
                </div>
                <div className="df-list" style={{ maxHeight: 190, overflowY: 'auto' }}>
                  {(snapshot?.tieba_outbox || []).slice(0, 8).map(item => {
                    const links = extractActivityLinks(item)
                    return (
                      <div key={item.id} style={{ padding: '6px 0', borderTop: '1px solid var(--df-border)', fontSize: 12.5 }}>
                        <div className="df-row-between">
                          <div className="df-row" style={{ gap: 6 }}>
                            <Badge tone="teal">{item.bar}吧</Badge>
                            <span style={{ color: 'var(--df-text-subtle)' }}>{formatRelativeTime(item.created_at)}</span>
                          </div>
                          <div className="df-row" style={{ gap: 6 }}>
                            {links.map(lk => (
                              <a key={lk.href} href={lk.href} target="_blank" rel="noopener noreferrer" className="df-btn df-btn-sm df-btn-teal" style={{ textDecoration: 'none' }}>
                                {lk.label} <ExternalIcon size={12} />
                              </a>
                            ))}
                          </div>
                        </div>
                        <div style={{ marginTop: 3 }}>{item.body}</div>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}
          </Card>

          {/* Bilibili */}
          <Card
            title="B站刷站与互动渠道（14 项开关 · 扫码登录 · 刷站日报）"
            action={
              <div className="df-row" style={{ gap: 6 }}>
                <Badge tone={blStatus.logged_in ? 'success' : 'warning'}>{blStatus.logged_in ? `已登录 ${blStatus.account?.name || blStatus.account?.mid || blStatus.uname || blStatus.uid || ''}` : '未登录'}</Badge>
                <Button size="sm" variant="primary" onClick={startBiliQr}>扫码登录</Button>
                <Button size="sm" onClick={() => runAction('B站登录态已验证', () => api.v1Post('/bilibili/verify', {}))}>验证</Button>
                <Button size="sm" variant="teal" onClick={() => runAction('已执行一轮 B站刷站', () => api.v1Post('/bilibili/scroll', {}))}><PlayIcon size={13} /> 刷站一次</Button>
                <Button size="sm" onClick={() => runAction('已拉取B站评论/@收件箱', () => api.v1Post('/bilibili/inbox', {}))}>拉通知</Button>
                <Button size="sm" onClick={() => runAction('已拉取B站私信', () => api.v1Post('/bilibili/dm/inbox', {}))}>拉私信</Button>
                <Button size="sm" onClick={() => runAction('已清除B站退避', () => api.v1Post('/bilibili/clear-backoff', {}))}>清退避</Button>
                <Button size="sm" variant="danger" onClick={() => runAction('已退出B站登录', () => api.v1Post('/bilibili/logout', {}))}>退出</Button>
              </div>
            }
          >
            {biliQr && (
              <div className="df-list-item">
                <div className="df-row-between">
                  <strong>B站扫码登录：{biliQr.status || '等待扫码'}</strong>
                  <Button size="sm" variant="danger" onClick={async () => { clearQrTimers(); await api.v1Post('/bilibili/login/cancel', {}).catch(() => {}) }}>取消</Button>
                </div>
                {(biliQr.qr_data_url || biliQr.qr_url) && (
                  <img src={biliQr.qr_data_url || biliQr.qr_url} alt="B站登录二维码" style={{ width: 160, height: 160, borderRadius: 10 }} />
                )}
              </div>
            )}

            <div className="df-grid-2">
              <div className="df-toggle-list">
                {[
                  ['bilibili.enabled', 'B站渠道与刷站总开关', '刷站、收件箱监听与互动写入总开关'],
                  ['bilibili.digest_enabled', '每日 B站 Markdown 日报', '自动生成每日刷站日报文件'],
                  ['bilibili.auto_learn', '字幕/热评自动学习', '提炼热梗/思维进自学习引擎'],
                  ['bilibili.permissions.comment', '允许视频下主动发评论', '写入权限'],
                  ['bilibili.permissions.reply', '允许回复评论/@通知', '自动回复收件箱通知'],
                  ['bilibili.permissions.image_reply', '允许评论/动态配图', '附带抽象梗图或表情包'],
                  ['bilibili.permissions.like', '允许视频点赞', '写入权限'],
                  ['bilibili.permissions.coin', '允许视频投币', '受每日投币上限保护'],
                  ['bilibili.permissions.dynamic', '允许发布 B站动态', '写入权限'],
                  ['bilibili.permissions.inbox_monitor', '轮询回复/@通知收件箱', '定时拉取通知'],
                  ['bilibili.permissions.direct_message', '允许发送/回复 B站私信', '写入权限'],
                  ['bilibili.permissions.dm_monitor', '轮询 B站私信收件箱', '定时拉取私信'],
                ].map(([p, lbl, desc]) => (
                  <ToggleRow key={p} path={p} label={lbl} desc={desc} checked={getSetting(p, false)} dirty={isDirty(p)} onChange={v => setSetting(p, v)} />
                ))}
              </div>

              <div className="df-list" style={{ gap: 10 }}>
                <Field label="手动保存 B站 Cookie (SESSDATA/bili_jct)">
                  <div className="df-row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                    <SecretInput value={biliCookie} onChange={setBiliCookie} placeholder="粘贴 B站 Cookie..." />
                    <Button size="sm" variant="primary" onClick={async () => { await runAction('B站 Cookie 已保存', () => api.v1Post('/bilibili/cookie', { cookie: biliCookie })); setBiliCookie('') }}>保存</Button>
                  </div>
                </Field>
                <div className="df-grid-2">
                  <Field label="刷站信息流模式" dirty={isDirty('bilibili.feed_mode')}>
                    <Select value={getSetting('bilibili.feed_mode', 'popular')} onChange={v => setSetting('bilibili.feed_mode', v)} options={[{ value: 'popular', label: '热门 popular' }, { value: 'recommend', label: '首页推荐 recommend' }, { value: 'ranking', label: '排行榜 ranking' }, { value: 'following', label: '关注动态 following' }, { value: 'keyword', label: '关键词搜索 keyword' }]} />
                  </Field>
                  <Field label="私信作用范围" dirty={isDirty('bilibili.dm_scope')}>
                    <Select value={getSetting('bilibili.dm_scope', 'allowlist')} onChange={v => setSetting('bilibili.dm_scope', v)} options={[{ value: 'allowlist', label: '仅白名单 UID' }, { value: 'all', label: '全部会话' }]} />
                  </Field>
                  <Field label="主人 B站数字 UID" dirty={isDirty('bilibili.owner_uid')}><TextInput mono value={getSetting('bilibili.owner_uid', '')} onChange={v => setSetting('bilibili.owner_uid', v)} /></Field>
                  <Field label="刷站周期(分, >=15)" dirty={isDirty('bilibili.scroll_interval_minutes')}><NumberInput min={15} max={720} value={getSetting('bilibili.scroll_interval_minutes', 90)} onChange={v => setSetting('bilibili.scroll_interval_minutes', v)} /></Field>
                  <Field label="单轮最多视频数" dirty={isDirty('bilibili.max_videos_per_scroll')}><NumberInput min={1} max={10} value={getSetting('bilibili.max_videos_per_scroll', 2)} onChange={v => setSetting('bilibili.max_videos_per_scroll', v)} /></Field>
                  <Field label="每日评论/投币上限" dirty={isDirty('bilibili.limits.write_daily') || isDirty('bilibili.limits.coin_daily')}>
                    <div className="df-row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                      <NumberInput min={0} max={50} value={getSetting('bilibili.limits.write_daily', 10)} onChange={v => setSetting('bilibili.limits.write_daily', v)} />
                      <NumberInput min={0} max={20} value={getSetting('bilibili.limits.coin_daily', 2)} onChange={v => setSetting('bilibili.limits.coin_daily', v)} />
                    </div>
                  </Field>
                </div>
                <Field label="关键词搜索词表" dirty={isDirty('bilibili.keywords')}><TagListInput value={getSetting('bilibili.keywords', [])} onChange={v => setSetting('bilibili.keywords', v)} /></Field>
                <Field label="B站私信白名单 UID" dirty={isDirty('bilibili.dm_allowed_uids')}><TagListInput value={getSetting('bilibili.dm_allowed_uids', [])} onChange={v => setSetting('bilibili.dm_allowed_uids', v)} /></Field>

                <div style={{ borderTop: '1px solid var(--df-border)', paddingTop: 8 }}>
                  <strong style={{ fontSize: 12.5 }}>测试发 B站私信</strong>
                  <div className="df-row" style={{ gap: 6, marginTop: 6 }}>
                    <TextInput mono value={biliDmForm.recipient_uid} onChange={v => setBiliDmForm(f => ({ ...f, recipient_uid: v }))} placeholder="收信 UID" style={{ width: 110 }} />
                    <TextInput value={biliDmForm.body} onChange={v => setBiliDmForm(f => ({ ...f, body: v }))} placeholder="私信正文..." style={{ flex: 1 }} />
                    <Select value={biliDmForm.mode} onChange={v => setBiliDmForm(f => ({ ...f, mode: v }))} style={{ width: 92 }} options={[{ value: 'dry', label: '预演' }, { value: 'go', label: '实发' }]} />
                    <Button size="sm" variant="primary" onClick={() => runAction('B站私信请求已执行', () => api.v1Post('/bilibili/dm/send', biliDmForm), { refresh: false })}>发送</Button>
                  </div>
                </div>
              </div>
            </div>

            {/* Bilibili Daily Digests & Watched Videos */}
            <div className="df-grid-2" style={{ marginTop: 6 }}>
              <div className="df-list-item">
                <div className="df-row-between">
                  <strong>B站每日刷站日报（{biliDigests.active_date || '暂无'}）</strong>
                  {biliDigests.dates?.length > 0 && (
                    <Select
                      value={biliDigests.active_date}
                      onChange={async d => { const r = await api.v1Get('/bilibili/digests', { date: d }); setBiliDigests(r) }}
                      style={{ width: 130, padding: '3px 6px' }}
                      options={biliDigests.dates.map(d => ({ value: d, label: d }))}
                    />
                  )}
                </div>
                <div className="df-list" style={{ maxHeight: 200, overflowY: 'auto' }}>
                  {(biliDigests.entries || []).length === 0 ? (
                    <div style={{ fontSize: 12, color: 'var(--df-text-subtle)' }}>暂无日报条目</div>
                  ) : (
                    biliDigests.entries.map((en, i) => (
                      <div key={i} style={{ padding: '6px 0', borderTop: i ? '1px solid var(--df-border)' : 'none' }}>
                        <a href={en.url} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--df-primary)', fontWeight: 600, textDecoration: 'none' }}>
                          {en.title} <ExternalIcon size={12} />
                        </a>
                        {en.review && <div style={{ fontSize: 12, color: 'var(--df-text-muted)' }}>锐评：{en.review}</div>}
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="df-list-item">
                <strong>近期已看视频（{(snapshot?.bilibili_watched || []).length}）</strong>
                <div className="df-list" style={{ maxHeight: 200, overflowY: 'auto' }}>
                  {(snapshot?.bilibili_watched || []).map((v, i) => (
                    <div key={v.bvid || i} style={{ padding: '6px 0', borderTop: i ? '1px solid var(--df-border)' : 'none', fontSize: 12.5 }}>
                      <div className="df-row-between">
                        <strong style={{ fontSize: 12.5, flex: 1 }}>{v.title || v.bvid}</strong>
                        <a
                          href={`https://www.bilibili.com/video/${encodeURIComponent(v.bvid || '')}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="df-btn df-btn-sm df-btn-primary"
                          style={{ textDecoration: 'none' }}
                        >
                          直达视频 <ExternalIcon size={12} />
                        </a>
                      </div>
                      {/* Spec Pitfall #4: author, NOT up_name */}
                      <div style={{ fontSize: 11.5, color: 'var(--df-text-subtle)', marginTop: 2 }}>
                        UP主：{v.author || '—'} · {formatRelativeTime(v.watched_at || v.created_at)}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </Card>
        </div>
      )}
    </div>
  )
}
