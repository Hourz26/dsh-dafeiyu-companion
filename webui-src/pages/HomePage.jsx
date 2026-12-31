import React, { useState } from 'react'
import { useApp } from '../context/AppContext.jsx'
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  KpiTile,
  NumberInput,
  Select,
  StatusDot,
  Tabs,
  TagListInput,
  TextArea,
  TextInput,
  ToggleRow,
} from '../components/Primitives.jsx'
import { BookIcon, CompassIcon, ExternalIcon, PauseIcon, PlayIcon, PlusIcon, RefreshIcon, SparkleIcon, TrashIcon } from '../components/Icons.jsx'
import { formatRelativeTime, formatTime } from '../lib/settings-utils.js'
import { ACTIVITY_KIND_META, extractActivityLinks, groupActivityEpisodes } from '../lib/activity-grouping.js'

const STAGE_META = {
  awake: { label: '清醒陪伴中', tone: 'teal' },
  napping: { label: '午休小憩中', tone: 'warning' },
  sleeping: { label: '熟睡梦乡中', tone: 'primary' },
}

export function HomePage() {
  const {
    snapshot,
    nav,
    navigate,
    getSetting,
    setSetting,
    isDirty,
    api,
    runAction,
    toast,
  } = useApp()

  const activeTab = nav.tab || 'overview'
  const [busyKey, setBusyKey] = useState('')
  const [actFilter, setActFilter] = useState('all')
  const [actSearch, setActSearch] = useState('')
  const [hideRest, setHideRest] = useState(false)

  // Quick interactive form states
  const [diaryKind, setDiaryKind] = useState('diary')
  const [diaryText, setDiaryText] = useState('')
  const [dateTitle, setDateTitle] = useState('')
  const [dateMonth, setDateMonth] = useState(1)
  const [dateDay, setDateDay] = useState(1)
  const [topicInput, setTopicInput] = useState('')
  const [bookTitle, setBookTitle] = useState('')
  const [bookAuthor, setBookAuthor] = useState('')
  const [pauseHours, setPauseHours] = useState(8)
  const [pauseReason, setPauseReason] = useState('暂时专注忙一会儿')

  const life = snapshot?.life || {}
  const cal = snapshot?.calendar || {}
  const weather = snapshot?.weather || null
  const emotion = snapshot?.emotion_state || null
  const rhythm = snapshot?.owner_rhythm || null
  const tier = snapshot?.tier_telemetry || {}
  const pauseInfo = tier.contact_pause || { blocked: false }
  const sleepDebt = tier.sleep_debt || {}
  const costCny = tier.cost_cny || {}
  const growth = tier.growth || { totalXp: 0, branches: [], recent: [] }
  const exploration = tier.exploration || { queued: 0, done: 0, shared: 0, items: [] }
  const bookshelf = tier.bookshelf || { books: [] }
  const schedule = Array.isArray(snapshot?.schedule) ? snapshot.schedule : []
  const dates = Array.isArray(snapshot?.dates) ? snapshot.dates : []
  const diaries = Array.isArray(snapshot?.diaries) ? snapshot.diaries : []
  const followups = Array.isArray(snapshot?.followups) ? snapshot.followups : []
  const recalls = Array.isArray(snapshot?.recalls) ? snapshot.recalls : []
  const proactiveLogs = Array.isArray(snapshot?.proactive) ? snapshot.proactive : []
  const idleActivities = Array.isArray(snapshot?.idle_activities) ? snapshot.idle_activities : []
  const tiebaOutbox = Array.isArray(snapshot?.tieba_outbox) ? snapshot.tieba_outbox : []
  const tiebaInbox = Array.isArray(snapshot?.tieba_inbox) ? snapshot.tieba_inbox : []
  const tiebaSigns = Array.isArray(snapshot?.tieba_signs) ? snapshot.tieba_signs : []
  const biliOutbox = Array.isArray(snapshot?.bilibili_outbox) ? snapshot.bilibili_outbox : []
  const biliInbox = Array.isArray(snapshot?.bilibili_inbox) ? snapshot.bilibili_inbox : []
  const turnMetrics = Array.isArray(snapshot?.metrics) ? snapshot.metrics : []
  const pendingLearning = Number(snapshot?.learning_v2_stats?.totalPendingReviews || 0)

  const episodes = groupActivityEpisodes(idleActivities, proactiveLogs)

  const filteredEpisodes = episodes.filter(ep => {
    if (hideRest && ep.type === 'rest') return false
    if (actFilter !== 'all' && !ep.groups.includes(actFilter)) return false
    if (actSearch.trim()) {
      const q = actSearch.trim().toLowerCase()
      const hay = [
        ep.title,
        ep.reason,
        ep.summary,
        ep.badge?.label,
        ...ep.steps.map(s => `${s.kind} ${s.summary} ${s.detail?.bar || ''} ${s.detail?.title || ''} ${s.detail?.bvid || ''}`),
      ].join(' ').toLowerCase()
      if (!hay.includes(q)) return false
    }
    return true
  })

  const renderJumpButtons = links => {
    if (!Array.isArray(links) || !links.length) return null
    return links.map(lk => (
      <a
        key={lk.href}
        href={lk.href}
        target="_blank"
        rel="noopener noreferrer"
        className={`df-btn df-btn-sm ${lk.platform === 'bilibili' ? 'df-btn-primary' : 'df-btn-teal'}`}
        style={{ textDecoration: 'none' }}
      >
        <span>{lk.label}</span>
        <ExternalIcon size={12} />
      </a>
    ))
  }

  const renderEpisodeCard = ep => (
    <div key={ep.id} className="df-list-item" style={{ gap: 8, padding: '12px 14px' }}>
      <div className="df-row-between">
        <div className="df-row" style={{ gap: 6 }}>
          <Badge tone={ep.badge?.tone || 'default'}>{ep.badge?.label || '活动'}</Badge>
          <strong style={{ fontSize: 13.5 }}>{ep.title}</strong>
          {ep.steps.length > 1 && <Badge tone="default">{ep.steps.length} 个动作</Badge>}
          {ep.shared_to_owner && <Badge tone="success">已分享主人</Badge>}
        </div>
        <div className="df-row" style={{ gap: 6 }}>
          {ep.steps.length <= 1 && renderJumpButtons(ep.links)}
          <span style={{ fontSize: 11.5, color: 'var(--df-text-subtle)' }}>
            {formatTime(ep.created_at)}（{formatRelativeTime(ep.created_at)}）
          </span>
        </div>
      </div>

      {ep.reason && (
        <div style={{ fontSize: 12.5, color: 'var(--df-text-muted)' }}>
          念头：{ep.reason}
        </div>
      )}

      {ep.steps.length === 0 && ep.summary && (
        <div style={{ fontSize: 13 }}>{ep.summary}</div>
      )}

      {ep.steps.length > 0 && (
        <div className="df-list" style={{ gap: 6, paddingLeft: 10, borderLeft: '2px solid var(--df-border-strong)' }}>
          {ep.steps.map(st => {
            const meta = ACTIVITY_KIND_META[st.kind] || { label: st.kind, tone: 'default' }
            const rcpt = st.detail?.receipt || st.detail?.reply_receipt
            const statusText = rcpt?.status === 'blocked'
              ? `已拦截：${rcpt?.reason || '限流'}`
              : ''
            return (
              <div
                key={st.id}
                style={{
                  background: 'var(--df-surface)',
                  border: '1px solid var(--df-border)',
                  borderRadius: 10,
                  padding: '8px 10px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                }}
              >
                <div className="df-row-between">
                  <div className="df-row" style={{ gap: 6 }}>
                    <Badge tone={meta.tone}>{meta.label}</Badge>
                    {st.detail?.bar && <Badge>{st.detail.bar}吧</Badge>}
                    {st.detail?.author && <span style={{ fontSize: 12, color: 'var(--df-text-muted)' }}>@{st.detail.author}</span>}
                    {statusText && <Badge tone="warning">{statusText}</Badge>}
                  </div>
                  <div className="df-row" style={{ gap: 6 }}>
                    {renderJumpButtons(st.links)}
                  </div>
                </div>
                <div style={{ fontSize: 13, whiteSpace: 'pre-wrap' }}>{st.summary}</div>
                {st.detail?.reply_body && !String(st.summary || '').includes(st.detail.reply_body) && (
                  <div style={{ fontSize: 12, color: 'var(--df-text-muted)' }}>回复：{st.detail.reply_body}</div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )

  const stageKey = life.sleep_stage || life.stage || 'awake'
  const stageInfo = STAGE_META[stageKey] || STAGE_META.awake
  const energyPct = Math.max(0, Math.min(100, Math.round(Number(life.energy ?? 80))))

  const wrapBusy = async (key, label, fn, opts) => {
    setBusyKey(key)
    try {
      return await runAction(label, fn, opts)
    } finally {
      setBusyKey('')
    }
  }

  return (
    <div className="df-list" style={{ gap: 16 }}>
      <Tabs
        active={activeTab}
        onChange={t => navigate('home', t)}
        tabs={[
          { id: 'overview', label: '小屋总览' },
          { id: 'activity', label: '活动记录', badge: episodes.length },
          { id: 'proactive', label: '主动意识与暖群配置（18 项开关）' },
        ]}
      />

      {activeTab === 'overview' && (
        <>
          {/* Hero Bento Row */}
          <div className="df-bento-12">
            <Card
              hero
              span={8}
              title={`${getSetting('role_name', '小鲸鱼')}的小屋状态`}
              desc={[cal.date, cal.weekday, cal.workday_label, cal.solar_term_label].filter(Boolean).join(' · ') || '今日作息与实时情绪一览'}
              action={
                <div className="df-row" style={{ gap: 6 }}>
                  {['awake', 'napping', 'sleeping'].map(st => (
                    <Button
                      key={st}
                      size="sm"
                      variant={stageKey === st ? 'primary' : 'default'}
                      disabled={busyKey === `stage-${st}`}
                      onClick={() => wrapBusy(`stage-${st}`, `已切换为「${STAGE_META[st].label}」`, () => api.v1Post('/life/stage', { stage: st }))}
                    >
                      {st === 'awake' ? '清醒' : st === 'napping' ? '午休' : '睡眠'}
                    </Button>
                  ))}
                </div>
              }
            >
              <div className="df-row" style={{ gap: 8 }}>
                <Badge tone={stageInfo.tone}>{stageInfo.label}</Badge>
                {life.current_activity && <Badge tone="default">正在：{life.current_activity}</Badge>}
                {pauseInfo.blocked ? (
                  <Badge tone="warning">主动联系已暂停{pauseInfo.reason ? `（${pauseInfo.reason}）` : ''}</Badge>
                ) : (
                  <Badge tone="success">主动心跳待命中</Badge>
                )}
                {Number(sleepDebt.debtHours || 0) > 0 && (
                  <Badge tone="warning">睡眠债 {Number(sleepDebt.debtHours).toFixed(1)}h</Badge>
                )}
              </div>

              <div className="df-grid-2" style={{ gap: 12 }}>
                <div className="df-list-item">
                  <div className="df-row-between">
                    <span style={{ fontSize: 12.5, fontWeight: 600 }}>当前精力值</span>
                    <span className="df-mono" style={{ fontWeight: 700, color: 'var(--df-teal)' }}>{energyPct}%</span>
                  </div>
                  <div className="df-bar"><div className="df-bar-fill teal" style={{ width: `${energyPct}%` }} /></div>
                  <div style={{ fontSize: 11.5, color: 'var(--df-text-subtle)' }}>
                    {life.mood_label ? `当下心情：${life.mood_label}` : '随作息自然消耗与恢复'}
                  </div>
                </div>

                <div className="df-list-item">
                  <div className="df-row-between">
                    <span style={{ fontSize: 12.5, fontWeight: 600 }}>三维连续情绪</span>
                    <Badge tone="primary">{emotion?.moodLabel || '平稳温暖'}</Badge>
                  </div>
                  <div className="df-row" style={{ gap: 10, fontSize: 12, color: 'var(--df-text-muted)' }}>
                    <span>愉悦 <strong className="df-mono">{Number(emotion?.valence ?? 0).toFixed(2)}</strong></span>
                    <span>唤醒 <strong className="df-mono">{Number(emotion?.arousal ?? 0).toFixed(2)}</strong></span>
                    <span>挂念 <strong className="df-mono">{Number(emotion?.unfinished ?? 0).toFixed(2)}</strong></span>
                    {emotion?.temperature && <Badge>{emotion.temperature}</Badge>}
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--df-text-subtle)' }}>
                    {rhythm?.has_enough_data
                      ? `主人常在 ${rhythm.typical_wake_text || '—'} 起床 · ${rhythm.typical_sleep_text || '—'} 睡`
                      : '正在温和观察主人的日常作息节律'}
                  </div>
                </div>
              </div>

              <div className="df-row" style={{ gap: 8, paddingTop: 4 }}>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={busyKey === 'heartbeat'}
                  onClick={() => wrapBusy('heartbeat', '已执行一次单轨自主意识唤醒', () => api.v1Post('/proactive/heartbeat', {}))}
                >
                  <SparkleIcon size={14} />
                  <span>执行单轨唤醒</span>
                </Button>
                <Button
                  size="sm"
                  variant="teal"
                  disabled={busyKey === 'proactive-test'}
                  onClick={() => wrapBusy('proactive-test', '已触发一次主动联系评估', () => api.v1Post('/proactive/test', {}))}
                >
                  <PlayIcon size={14} />
                  <span>触发主动联系</span>
                </Button>
                {pauseInfo.blocked ? (
                  <Button
                    size="sm"
                    disabled={busyKey === 'resume'}
                    onClick={() => wrapBusy('resume', '已恢复主动联系', () => api.v1Post('/proactive/resume', {}))}
                  >
                    恢复主动联系
                  </Button>
                ) : (
                  <div className="df-row" style={{ gap: 6 }}>
                    <input
                      type="number"
                      className="df-input df-mono"
                      style={{ width: 64, padding: '4px 8px', fontSize: 12 }}
                      min={1}
                      max={336}
                      value={pauseHours}
                      onChange={e => setPauseHours(Number(e.target.value) || 8)}
                      aria-label="暂停小时数"
                    />
                    <Button
                      size="sm"
                      disabled={busyKey === 'pause'}
                      onClick={() => wrapBusy('pause', `已暂停主动联系 ${pauseHours} 小时`, () => api.v1Post('/proactive/pause', { hours: pauseHours, reason: pauseReason }))}
                    >
                      <PauseIcon size={13} />
                      <span>暂停 {pauseHours}h</span>
                    </Button>
                  </div>
                )}
              </div>
            </Card>

            <Card
              span={4}
              title="天气与总控"
              action={
                <Button
                  size="sm"
                  disabled={busyKey === 'weather'}
                  onClick={() => wrapBusy('weather', '实况天气已刷新', () => api.v1Post('/weather/refresh', {}))}
                >
                  <RefreshIcon size={13} />
                  <span>刷新</span>
                </Button>
              }
            >
              <div className="df-list-item">
                <div className="df-row-between">
                  <strong>{getSetting('life.city', '北京')}</strong>
                  <Badge tone="teal">{weather?.text || weather?.condition || '暂无实况'}</Badge>
                </div>
                <div style={{ fontSize: 22, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                  {weather?.temp_c !== undefined ? `${weather.temp_c}°C` : '—'}
                </div>
                <div style={{ fontSize: 12, color: 'var(--df-text-muted)' }}>
                  {weather?.humidity !== undefined ? `湿度 ${weather.humidity}%` : ''}
                  {weather?.wind_dir ? ` · ${weather.wind_dir}` : ''}
                  {weather?.feels_like_c !== undefined ? ` · 体感 ${weather.feels_like_c}°C` : ''}
                  {!weather ? '点击右上角立即拉取当前城市天气' : ''}
                </div>
              </div>

              <ToggleRow
                label="插件全局总开关"
                path="enabled"
                desc="总控开关，关闭后暂停全部陪伴行为"
                checked={getSetting('enabled', true)}
                dirty={isDirty('enabled')}
                onChange={v => setSetting('enabled', v)}
              />
              <ToggleRow
                label="主动联系总开关"
                path="proactive.enabled"
                desc="早安/晚安/空闲搭话/暖群总开关"
                checked={getSetting('proactive.enabled', true)}
                dirty={isDirty('proactive.enabled')}
                onChange={v => setSetting('proactive.enabled', v)}
              />
            </Card>
          </div>

          {/* KPI Strip */}
          <div className="df-grid-4">
            <KpiTile
              label="多渠道在线状态"
              value={[
                snapshot?.onebot?.connected ? 'QQ' : null,
                snapshot?.wechat?.connected ? '微信' : null,
                snapshot?.tieba_status?.logged_in ? '贴吧' : null,
                snapshot?.bilibili_status?.logged_in ? 'B站' : null,
              ].filter(Boolean).join(' · ') || '离线待配'}
              sub={`QQ 群 ${snapshot?.groups?.length || 0} 个 · 手机 ${snapshot?.phone_status?.enabled ? '已启' : '未启'}`}
              badge={<StatusDot state={snapshot?.onebot?.connected || snapshot?.wechat?.connected ? 'ok' : 'warn'} />}
            />
            <KpiTile
              label="记忆与钉选核心"
              value={`${snapshot?.core_memory?.length || 0} / ${snapshot?.memories?.length || 0}`}
              sub={`核心钉选 / 近期记忆 · 表情包 ${snapshot?.sticker_total || 0} 张`}
              badge={<Button size="sm" variant="ghost" onClick={() => navigate('memory', 'items')}>进入记忆库</Button>}
            />
            <KpiTile
              label="自学习待审条目"
              value={pendingLearning}
              accent={pendingLearning > 0 ? 'var(--df-primary)' : undefined}
              sub={pendingLearning > 0 ? '有新黑话 / 表达 / 人格提案待审' : '审核队列清爽干净'}
              badge={<Button size="sm" variant="ghost" onClick={() => navigate('memory', 'learning')}>去审核</Button>}
            />
            <KpiTile
              label={costCny.periodLabel || '近期费用估算'}
              value={`¥${Number(costCny.actualCny || 0).toFixed(3)}`}
              sub={`缓存已省 ¥${Number(costCny.savedByCacheCny || 0).toFixed(3)} · KV漂移 ${tier.kv_drift?.driftCount || 0}`}
              badge={<Button size="sm" variant="ghost" onClick={() => navigate('system', 'agi')}>看路由</Button>}
            />
          </div>

          {/* Schedule & Diaries Row */}
          <div className="df-bento-12">
            <Card
              span={6}
              title="今日节目单 & 重要纪念日"
              action={
                <Button
                  size="sm"
                  disabled={busyKey === 'sched'}
                  onClick={() => wrapBusy('sched', '今日节目单已重新规划', () => api.v1Post('/schedule/refresh', {}))}
                >
                  <RefreshIcon size={13} />
                  <span>刷新节目单</span>
                </Button>
              }
            >
              {schedule.length === 0 ? (
                <EmptyState title="今天还没有生成节目单" desc="点击右上角按钮让小鲸鱼规划今天的日常吧" />
              ) : (
                <div className="df-list" style={{ maxHeight: 220, overflowY: 'auto' }}>
                  {schedule.map((item, i) => {
                    const timeStr = item.start_time
                      ? `${item.start_time}${item.end_time ? `-${item.end_time}` : ''}`
                      : (item.time || item.slot || '')
                    return (
                      <div key={item.id || i} className="df-list-item">
                        <div className="df-row-between">
                          <strong>{timeStr ? `${timeStr} · ` : ''}{item.title || item.activity}</strong>
                          {item.status && <Badge tone={item.status === 'active' ? 'primary' : item.status === 'done' ? 'success' : 'default'}>{item.status}</Badge>}
                        </div>
                        {item.note && <div style={{ fontSize: 12, color: 'var(--df-text-muted)' }}>{item.note}</div>}
                      </div>
                    )
                  })}
                </div>
              )}

              <div style={{ borderTop: '1px solid var(--df-border)', paddingTop: 10 }}>
                <div className="df-row-between" style={{ marginBottom: 8 }}>
                  <strong style={{ fontSize: 13 }}>重要纪念日（{dates.length}）</strong>
                </div>
                <div className="df-row" style={{ gap: 6, marginBottom: 8 }}>
                  <TextInput value={dateTitle} onChange={setDateTitle} placeholder="纪念日名称（如：主人破壳日）" style={{ flex: 2 }} />
                  <NumberInput value={dateMonth} onChange={setDateMonth} min={1} max={12} style={{ width: 64 }} aria-label="月" />
                  <NumberInput value={dateDay} onChange={setDateDay} min={1} max={31} style={{ width: 64 }} aria-label="日" />
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={busyKey === 'add-date'}
                    onClick={async () => {
                      if (!dateTitle.trim()) return toast('请填写纪念日名称', 'err')
                      await wrapBusy('add-date', '已添加纪念日', () => api.v1Post('/dates', { title: dateTitle.trim(), month: dateMonth, day: dateDay }))
                      setDateTitle('')
                    }}
                  >
                    <PlusIcon size={14} /> 添加
                  </Button>
                </div>
                <div className="df-row" style={{ gap: 6 }}>
                  {dates.slice(0, 10).map(d => (
                    <span key={d.id || `${d.month}-${d.day}-${d.title}`} className="df-tag-chip">
                      <span>{d.month}月{d.day}日 · {d.title}</span>
                      {d.id && (
                        <button
                          type="button"
                          aria-label={`删除 ${d.title}`}
                          onClick={() => wrapBusy(`del-date-${d.id}`, '已删除纪念日', () => api.v1Post('/dates', { operation: 'delete', id: d.id }))}
                        >
                          ×
                        </button>
                      )}
                    </span>
                  ))}
                </div>
              </div>
            </Card>

            <Card
              span={6}
              title="晚安日记与清晨梦境"
              action={
                <div className="df-row" style={{ gap: 6 }}>
                  <Button
                    size="sm"
                    variant="teal"
                    disabled={busyKey === 'auto-diary'}
                    onClick={() => wrapBusy('auto-diary', '已生成今日晚安日记', () => api.v1Post('/diaries/auto', { kind: 'diary' }))}
                  >
                    自动写日记
                  </Button>
                  <Button
                    size="sm"
                    disabled={busyKey === 'auto-dream'}
                    onClick={() => wrapBusy('auto-dream', '已生成清晨梦境随记', () => api.v1Post('/diaries/auto', { kind: 'dream' }))}
                  >
                    生成梦境
                  </Button>
                </div>
              }
            >
              <div className="df-row" style={{ gap: 6 }}>
                <Select
                  value={diaryKind}
                  onChange={setDiaryKind}
                  style={{ width: 110 }}
                  options={[
                    { value: 'diary', label: '晚安日记' },
                    { value: 'dream', label: '清晨梦境' },
                  ]}
                />
                <TextInput
                  value={diaryText}
                  onChange={setDiaryText}
                  placeholder="手写一条日记或梦境随记..."
                  style={{ flex: 1 }}
                />
                <Button
                  size="sm"
                  variant="primary"
                  disabled={busyKey === 'add-diary'}
                  onClick={async () => {
                    if (!diaryText.trim()) return toast('内容不能为空', 'err')
                    await wrapBusy('add-diary', '已记入小屋手账', () => api.v1Post('/diaries', { kind: diaryKind, content: diaryText.trim() }))
                    setDiaryText('')
                  }}
                >
                  写下
                </Button>
              </div>
              <div className="df-list" style={{ maxHeight: 270, overflowY: 'auto' }}>
                {diaries.length === 0 ? (
                  <EmptyState title="手账本还是空的" desc="每天睡前和醒来会自动记录，也可以在这里手动触发" />
                ) : (
                  diaries.map(d => (
                    <div key={d.id} className="df-list-item">
                      <div className="df-row-between">
                        <Badge tone={d.kind === 'dream' ? 'primary' : 'teal'}>
                          {d.kind === 'dream' ? '梦境' : '日记'}
                        </Badge>
                        <span style={{ fontSize: 11.5, color: 'var(--df-text-subtle)' }}>{formatTime(d.created_at)}</span>
                      </div>
                      <div style={{ fontSize: 13, whiteSpace: 'pre-wrap' }}>{d.content}</div>
                    </div>
                  ))
                )}
              </div>
            </Card>
          </div>

          {/* Exploration, Bookshelf & Growth Row */}
          <div className="df-bento-12">
            <Card
              span={6}
              title="自主探索队列 & 自主书架"
              icon={<CompassIcon size={16} />}
              action={
                <div className="df-row" style={{ gap: 6 }}>
                  <Button
                    size="sm"
                    variant="teal"
                    disabled={busyKey === 'exp-run'}
                    onClick={() => wrapBusy('exp-run', '已完成一轮后台探索', () => api.v1Post('/exploration/run', {}))}
                  >
                    探索下一条
                  </Button>
                  <Button
                    size="sm"
                    disabled={busyKey === 'book-read'}
                    onClick={() => wrapBusy('book-read', '已推进一节书架阅读', () => api.v1Post('/bookshelf/read', {}))}
                  >
                    <BookIcon size={13} /> 读下一节
                  </Button>
                </div>
              }
            >
              <div className="df-row" style={{ gap: 6 }}>
                <TextInput value={topicInput} onChange={setTopicInput} placeholder="给小鲸鱼加一个感兴趣去调研的话题..." style={{ flex: 1 }} />
                <Button
                  size="sm"
                  variant="primary"
                  disabled={busyKey === 'exp-add'}
                  onClick={async () => {
                    if (!topicInput.trim()) return toast('请输入话题', 'err')
                    await wrapBusy('exp-add', '已加入自主探索队列', () => api.v1Post('/exploration/add', { topic: topicInput.trim() }))
                    setTopicInput('')
                  }}
                >
                  加话题
                </Button>
              </div>
              <div className="df-list" style={{ maxHeight: 150, overflowY: 'auto' }}>
                {(exploration.items || []).length === 0 ? (
                  <div style={{ fontSize: 12.5, color: 'var(--df-text-subtle)' }}>暂无探索话题（待探 {exploration.queued || 0} / 已完成 {exploration.done || 0}）</div>
                ) : (
                  (exploration.items || []).map(it => (
                    <div key={it.id} className="df-list-item">
                      <div className="df-row-between">
                        <div className="df-row" style={{ gap: 6 }}>
                          <Badge tone={it.status === 'done' || it.status === 'shared' ? 'success' : 'primary'}>{it.status || 'queued'}</Badge>
                          <strong style={{ fontSize: 13 }}>{it.topic}</strong>
                        </div>
                        <Button size="sm" variant="ghost" onClick={() => wrapBusy(`exp-del-${it.id}`, '已移除探索话题', () => api.v1Post('/exploration/delete', { id: it.id }))}>
                          <TrashIcon size={13} />
                        </Button>
                      </div>
                      {(it.findings || it.summary) && <div style={{ fontSize: 12, color: 'var(--df-text-muted)' }}>{it.findings || it.summary}</div>}
                    </div>
                  ))
                )}
              </div>

              <div style={{ borderTop: '1px solid var(--df-border)', paddingTop: 10 }}>
                <div className="df-row" style={{ gap: 6, marginBottom: 8 }}>
                  <TextInput value={bookTitle} onChange={setBookTitle} placeholder="书名（如：海底两万里）" style={{ flex: 2 }} />
                  <TextInput value={bookAuthor} onChange={setBookAuthor} placeholder="作者（可选）" style={{ flex: 1 }} />
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={busyKey === 'book-add'}
                    onClick={async () => {
                      if (!bookTitle.trim()) return toast('请填写书名', 'err')
                      await wrapBusy('book-add', '已加入自主书架', () => api.v1Post('/bookshelf/add', { title: bookTitle.trim(), author: bookAuthor.trim() }))
                      setBookTitle('')
                      setBookAuthor('')
                    }}
                  >
                    加书
                  </Button>
                </div>
                <div className="df-list" style={{ maxHeight: 140, overflowY: 'auto' }}>
                  {(bookshelf.books || []).map(b => (
                    <div key={b.id} className="df-list-item">
                      <div className="df-row-between">
                        <span><strong>《{b.title}》</strong>{b.author ? ` · ${b.author}` : ''}</span>
                        <div className="df-row" style={{ gap: 6 }}>
                          <Badge tone="teal">{b.currentChapter || 0}/{b.totalChapters || 10} 节</Badge>
                          <Button size="sm" variant="ghost" onClick={() => wrapBusy(`book-del-${b.id}`, '已从书架移除', () => api.v1Post('/bookshelf/delete', { id: b.id }))}>
                            <TrashIcon size={13} />
                          </Button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </Card>

            <Card span={6} title="成长技能树 · 近期动态与撤回环">
              <div className="df-row-between">
                <strong style={{ fontSize: 13 }}>长期成长技能树（总 XP：{growth.totalXp || 0}）</strong>
                <span style={{ fontSize: 11.5, color: 'var(--df-text-subtle)' }}>纯程序记录，零数值进 Prompt</span>
              </div>
              <div className="df-grid-2" style={{ gap: 8 }}>
                {(growth.branches || []).map(br => (
                  <div key={br.id || br.key} className="df-list-item" style={{ padding: '8px 10px' }}>
                    <div className="df-row-between">
                      <span style={{ fontSize: 12.5, fontWeight: 600 }}>{br.label || br.name || br.key}</span>
                      <Badge tone="primary">Lv.{br.level ?? 1} · {br.xp ?? 0} XP</Badge>
                    </div>
                    <div className="df-bar"><div className="df-bar-fill" style={{ width: `${Math.round(Math.max(0, Math.min(1, Number(br.progress ?? ((Number(br.xp || 0) % 100) / 100)))) * 100)}%` }} /></div>
                  </div>
                ))}
              </div>

              {followups.length > 0 && (
                <div>
                  <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 6 }}>未完话头跟进（{followups.length}）</div>
                  <div className="df-list" style={{ maxHeight: 110, overflowY: 'auto' }}>
                    {followups.slice(0, 5).map(f => (
                      <div key={f.id} className="df-list-item" style={{ padding: '7px 10px', fontSize: 12.5 }}>
                        {f.topic || f.summary || f.content}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 6 }}>近期主动联系（{proactiveLogs.length}）</div>
                <div className="df-list" style={{ maxHeight: 120, overflowY: 'auto' }}>
                  {proactiveLogs.length === 0 ? (
                    <div style={{ fontSize: 12, color: 'var(--df-text-subtle)' }}>暂无主动联系记录</div>
                  ) : (
                    proactiveLogs.slice(0, 6).map((p, i) => (
                      <div key={p.id || i} className="df-list-item" style={{ padding: '7px 10px' }}>
                        <div className="df-row-between">
                          <Badge>{p.kind || p.trigger_type || '主动'}</Badge>
                          <span style={{ fontSize: 11, color: 'var(--df-text-subtle)' }}>{formatRelativeTime(p.created_at)}</span>
                        </div>
                        {/* Spec Pitfall #2: use result_text, NOT sent_text */}
                        <div style={{ fontSize: 12.5 }}>{p.result_text || p.summary || p.status || '—'}</div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {recalls.length > 0 && (
                <div>
                  <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 6 }}>撤回记忆环（近 {recalls.length} 条）</div>
                  <div className="df-list" style={{ maxHeight: 100, overflowY: 'auto' }}>
                    {recalls.map((r, i) => (
                      <div key={r.id || i} className="df-list-item" style={{ padding: '6px 10px', fontSize: 12 }}>
                        <div className="df-row-between">
                          <span>{r.content_excerpt || r.summary || r.content || '（已记录撤回）'}</span>
                          {/* Spec Pitfall #3: use recalled_at, NOT created_at */}
                          <span style={{ color: 'var(--df-text-subtle)' }}>{formatRelativeTime(r.recalled_at)}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </Card>

            {/* Recent Autonomous Activity Preview Bento */}
            <Card
              span={12}
              title={`大肥鱼近期活动记录（已归并 ${episodes.length} 次活动）`}
              desc="同一次单轨唤醒的逛吧、刷B站与互动已合并为单条卡片，贴吧与B站均支持一键直达"
              action={
                <Button size="sm" variant="primary" onClick={() => navigate('home', 'activity')}>
                  查看全部活动与收发件箱 →
                </Button>
              }
            >
              {episodes.length === 0 ? (
                <EmptyState title="暂无自主活动记录" desc="当大肥鱼触发单轨唤醒、逛贴吧或刷 B站后，足迹会实时记在这里" />
              ) : (
                <div className="df-list">
                  {episodes.slice(0, 5).map(renderEpisodeCard)}
                </div>
              )}
            </Card>
          </div>
        </>
      )}

      {activeTab === 'activity' && (
        <div className="df-list" style={{ gap: 14 }}>
          <Card
            title={`大肥鱼活动时间线（共 ${filteredEpisodes.length} 次活动）`}
            desc="单次唤醒产生的所有子动作已自动归并为一条卡片；每条贴吧/B站记录均带一键跳转按钮"
          >
            <div className="df-row-between" style={{ gap: 8 }}>
              <div className="df-row" style={{ gap: 6 }}>
                {[
                  ['all', '全部'],
                  ['heartbeat', '单轨唤醒'],
                  ['tieba', '贴吧'],
                  ['bilibili', 'B站'],
                  ['memory', '记忆总结'],
                  ['life', '探索与读书'],
                ].map(([k, lbl]) => (
                  <Button key={k} size="sm" variant={actFilter === k ? 'primary' : 'default'} onClick={() => setActFilter(k)}>
                    {lbl}
                  </Button>
                ))}
                <Button size="sm" variant={hideRest ? 'teal' : 'default'} onClick={() => setHideRest(v => !v)}>
                  {hideRest ? '已隐藏纯摸鱼' : '隐藏纯摸鱼'}
                </Button>
              </div>
              <TextInput
                value={actSearch}
                onChange={setActSearch}
                placeholder="搜索贴吧名、BV号、关键词..."
                style={{ width: 220 }}
              />
            </div>

            {filteredEpisodes.length === 0 ? (
              <EmptyState title="当前筛选下没有活动记录" />
            ) : (
              <div className="df-list" style={{ maxHeight: 540, overflowY: 'auto' }}>
                {filteredEpisodes.map(renderEpisodeCard)}
              </div>
            )}
          </Card>

          <div className="df-grid-2">
            <Card title={`贴吧活动记录（发件箱 ${tiebaOutbox.length} · 收件箱 ${tiebaInbox.length} · 今日签到 ${tiebaSigns.length}）`}>
              {tiebaSigns.length > 0 && (
                <div className="df-row" style={{ gap: 6 }}>
                  <span style={{ fontSize: 12, color: 'var(--df-text-muted)' }}>今日签到：</span>
                  {tiebaSigns.slice(0, 12).map((s, i) => (
                    <a
                      key={i}
                      href={`https://tieba.baidu.com/f?kw=${encodeURIComponent(String(s.bar || '').replace(/吧$/, ''))}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ textDecoration: 'none' }}
                    >
                      <Badge tone={s.status === 'confirmed' ? 'success' : 'warning'}>{s.bar}吧</Badge>
                    </a>
                  ))}
                </div>
              )}
              <div className="df-list" style={{ maxHeight: 300, overflowY: 'auto' }}>
                {tiebaOutbox.length === 0 ? (
                  <EmptyState title="暂无贴吧发件箱记录" />
                ) : (
                  tiebaOutbox.map(item => (
                    <div key={item.id} className="df-list-item">
                      <div className="df-row-between">
                        <div className="df-row" style={{ gap: 6 }}>
                          <Badge tone="teal">{item.bar}吧</Badge>
                          <Badge tone={item.status === 'confirmed' ? 'success' : 'warning'}>{item.kind || item.status}</Badge>
                        </div>
                        <div className="df-row" style={{ gap: 6 }}>
                          {renderJumpButtons(extractActivityLinks(item))}
                          <span style={{ fontSize: 11.5, color: 'var(--df-text-subtle)' }}>{formatRelativeTime(item.created_at)}</span>
                        </div>
                      </div>
                      {item.title && <strong style={{ fontSize: 12.5 }}>{item.title}</strong>}
                      <div style={{ fontSize: 12.5, whiteSpace: 'pre-wrap' }}>{item.body}</div>
                    </div>
                  ))
                )}
              </div>
            </Card>

            <Card title={`B站互动记录（发件箱 ${biliOutbox.length} · 收件箱 ${biliInbox.length}）`}>
              <div className="df-list" style={{ maxHeight: 300, overflowY: 'auto' }}>
                {biliOutbox.length === 0 && biliInbox.length === 0 ? (
                  <EmptyState title="暂无 B站收发件箱记录" />
                ) : (
                  <>
                    {biliOutbox.map(item => (
                      <div key={item.id} className="df-list-item">
                        <div className="df-row-between">
                          <div className="df-row" style={{ gap: 6 }}>
                            <Badge tone="primary">发出 · {item.kind}</Badge>
                            <strong style={{ fontSize: 12.5 }}>{item.title || item.bvid || item.oid}</strong>
                          </div>
                          <div className="df-row" style={{ gap: 6 }}>
                            {renderJumpButtons(extractActivityLinks(item))}
                            <span style={{ fontSize: 11.5, color: 'var(--df-text-subtle)' }}>{formatRelativeTime(item.created_at)}</span>
                          </div>
                        </div>
                        <div style={{ fontSize: 12.5, whiteSpace: 'pre-wrap' }}>{item.body}</div>
                      </div>
                    ))}
                    {biliInbox.map((item, i) => (
                      <div key={item.reply_key || i} className="df-list-item">
                        <div className="df-row-between">
                          <div className="df-row" style={{ gap: 6 }}>
                            <Badge tone="teal">收到 · {item.kind}</Badge>
                            <strong style={{ fontSize: 12.5 }}>{item.author_name || item.author_uid}</strong>
                          </div>
                          <div className="df-row" style={{ gap: 6 }}>
                            {renderJumpButtons(extractActivityLinks(item))}
                            <span style={{ fontSize: 11.5, color: 'var(--df-text-subtle)' }}>{formatRelativeTime(item.created_at)}</span>
                          </div>
                        </div>
                        <div style={{ fontSize: 12.5 }}>{item.content}</div>
                      </div>
                    ))}
                  </>
                )}
              </div>
            </Card>
          </div>

          <Card title={`近期对话响应与缓存指标（${turnMetrics.length} 轮）`}>
            {turnMetrics.length === 0 ? (
              <EmptyState title="暂无对话性能记录" />
            ) : (
              <div className="df-table-wrap">
                <table className="df-table">
                  <thead>
                    <tr>
                      <th>时间</th>
                      <th>来源</th>
                      <th>首字 TTFT</th>
                      <th>总耗时</th>
                      <th>输入 / 缓存命中 / 输出 Tokens</th>
                    </tr>
                  </thead>
                  <tbody>
                    {turnMetrics.map((m, i) => (
                      <tr key={m.id || i}>
                        <td className="df-mono">{formatTime(m.created_at)}</td>
                        <td><Badge>{m.source || '—'}</Badge></td>
                        <td className="df-mono">{m.ttft_ms ?? '—'} ms</td>
                        <td className="df-mono">{m.total_ms ?? '—'} ms</td>
                        <td className="df-mono">
                          {m.input_tokens ?? 0} / <strong style={{ color: 'var(--df-teal)' }}>{m.cached_tokens ?? 0}</strong> / {m.output_tokens ?? 0}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}

      {activeTab === 'proactive' && (
        <div className="df-grid-2">
          <Card title="自主意识与主动联系开关（18 项）" desc="控制早晚安、饭点、空闲巡逛、探索、目的引擎与暖群">
            <div className="df-toggle-list">
              {[
                ['proactive.enabled', '主动联系总开关', '所有主动联系与心跳调度总开关'],
                ['proactive.unified_heartbeat_enabled', '单轨自主意识唤醒', '每次心跳仅自主挑选 1 件事做，大幅省 Token'],
                ['proactive.rhythm_adapt_enabled', '自适应主人作息时机', '学习主人活跃规律动态调整早安/晚安/搭话时机'],
                ['proactive.morning_greeting_enabled', '早安问候', '贴合起床节奏主动问早'],
                ['proactive.goodnight_enabled', '私聊睡前晚安', '睡前向主人主动道晚安'],
                ['proactive.group_goodnight_enabled', '白名单群睡前晚安', '活跃白名单群睡前自然道晚安'],
                ['proactive.meal_share_enabled', '饭点分享', '饭点主动关心或分享干饭日常'],
                ['proactive.anniversary_enabled', '重要日期/纪念日提醒', '命中纪念日/生日主动提醒'],
                ['proactive.followup_enabled', '未完话头跟进', '48h 内跟进未聊完的承诺或话头'],
                ['proactive.idle_enabled', '空闲自主活动总开关', '长时间安静后触发空闲行为'],
                ['proactive.idle_chat_enabled', '空闲主动搭话', '空闲时主动找主人闲聊'],
                ['proactive.idle_tieba_enabled', '空闲逛贴吧读帖', '空闲自己刷贴吧见闻并去重'],
                ['proactive.idle_share_to_owner', '空闲见闻分享给主人', '刷到有趣内容时分享给主人'],
                ['proactive.idle_learn_enabled', '空闲巡逛顺手学习', '巡逛时自动提炼热梗与表达习惯'],
                ['proactive.exploration_enabled', '目标驱动后台自主探索', 'P26 按主人兴趣或纪念日调研公开资料'],
                ['proactive.weather_shift_alert_enabled', '天气剧变/灾害预警关心', 'P23 暴雨/台风/降温时主动关心'],
                ['proactive.purpose_engine_enabled', '目的引擎（6 维驱动）', 'F4 驱动演化、冷启动缓冲与同类话题 6h 冷却'],
                ['proactive.group_warm_enabled', '白名单群冷场主动暖群', '群安静超阈值时主动冒泡暖群'],
              ].map(([p, lbl, desc]) => (
                <ToggleRow
                  key={p}
                  path={p}
                  label={lbl}
                  desc={desc}
                  checked={getSetting(p, true)}
                  dirty={isDirty(p)}
                  onChange={v => setSetting(p, v)}
                />
              ))}
            </div>
          </Card>

          <Card title="主动频率、空闲与暖群数值参数">
            <div className="df-grid-2">
              <Field label="单轨自主唤醒间隔（分钟）" hint="建议 15..360" dirty={isDirty('proactive.heartbeat_interval_minutes')}>
                <NumberInput min={15} max={360} value={getSetting('proactive.heartbeat_interval_minutes', 45)} onChange={v => setSetting('proactive.heartbeat_interval_minutes', v)} />
              </Field>
              <Field label="两次主动最小间隔（分钟）" dirty={isDirty('proactive.min_interval_minutes')}>
                <NumberInput min={10} max={720} value={getSetting('proactive.min_interval_minutes', 90)} onChange={v => setSetting('proactive.min_interval_minutes', v)} />
              </Field>
              <Field label="每日主动联系上限" dirty={isDirty('proactive.daily_limit')}>
                <NumberInput min={0} max={30} value={getSetting('proactive.daily_limit', 5)} onChange={v => setSetting('proactive.daily_limit', v)} />
              </Field>
              <Field label="18:00 前晚间预留额度" hint="0..2" dirty={isDirty('proactive.evening_quota_reserve')}>
                <NumberInput min={0} max={2} value={getSetting('proactive.evening_quota_reserve', 1)} onChange={v => setSetting('proactive.evening_quota_reserve', v)} />
              </Field>
              <Field label="连续未回应暂缓次数" hint="1..5" dirty={isDirty('proactive.max_unanswered_private')}>
                <NumberInput min={1} max={5} value={getSetting('proactive.max_unanswered_private', 2)} onChange={v => setSetting('proactive.max_unanswered_private', v)} />
              </Field>
              <Field label="未完话头有效窗口（小时）" dirty={isDirty('proactive.followup_window_hours')}>
                <NumberInput min={6} max={168} value={getSetting('proactive.followup_window_hours', 48)} onChange={v => setSetting('proactive.followup_window_hours', v)} />
              </Field>
              <Field label="安静多久进入空闲活动（分钟）" dirty={isDirty('proactive.idle_after_minutes')}>
                <NumberInput min={5} max={240} value={getSetting('proactive.idle_after_minutes', 30)} onChange={v => setSetting('proactive.idle_after_minutes', v)} />
              </Field>
              <Field label="群冷场判定时长（分钟）" hint=">=10" dirty={isDirty('proactive.group_warm_idle_minutes')}>
                <NumberInput min={10} max={1440} value={getSetting('proactive.group_warm_idle_minutes', 120)} onChange={v => setSetting('proactive.group_warm_idle_minutes', v)} />
              </Field>
              <Field label="同群暖群冷却（分钟）" hint=">=15" dirty={isDirty('proactive.group_warm_cooldown_minutes')}>
                <NumberInput min={15} max={1440} value={getSetting('proactive.group_warm_cooldown_minutes', 180)} onChange={v => setSetting('proactive.group_warm_cooldown_minutes', v)} />
              </Field>
              <Field label="单群每日暖群上限" dirty={isDirty('proactive.group_warm_daily_limit')}>
                <NumberInput min={0} max={10} value={getSetting('proactive.group_warm_daily_limit', 2)} onChange={v => setSetting('proactive.group_warm_daily_limit', v)} />
              </Field>
              <Field label="暖群无人接话停发上限" dirty={isDirty('proactive.group_warm_max_unanswered')}>
                <NumberInput min={1} max={5} value={getSetting('proactive.group_warm_max_unanswered', 1)} onChange={v => setSetting('proactive.group_warm_max_unanswered', v)} />
              </Field>
            </div>

            <Field label="空闲逛吧列表" hint="输入贴吧名回车添加" dirty={isDirty('proactive.idle_tieba_bars')}>
              <TagListInput value={getSetting('proactive.idle_tieba_bars', [])} onChange={v => setSetting('proactive.idle_tieba_bars', v)} placeholder="如：图拉丁、抗压背锅" />
            </Field>
            <Field label="限定暖群群号（留空默认全部白名单群）" dirty={isDirty('proactive.group_warm_groups')}>
              <TagListInput value={getSetting('proactive.group_warm_groups', [])} onChange={v => setSetting('proactive.group_warm_groups', v)} placeholder="输入 QQ 群号回车添加" />
            </Field>
          </Card>
        </div>
      )}
    </div>
  )
}
