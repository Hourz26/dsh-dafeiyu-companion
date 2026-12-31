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
  SecretInput,
  Select,
  StatusDot,
  Tabs,
  TextInput,
  ToggleRow,
} from '../components/Primitives.jsx'
import { PlayIcon, RefreshIcon, ShieldIcon, SparkleIcon } from '../components/Icons.jsx'
import { formatBytes, formatTime } from '../lib/settings-utils.js'

const CLOUD_SERVICES = [
  { key: 'embedding', label: '云端 Embedding 向量服务', desc: '覆盖记忆、表情包、梗图与自学习向量（关闭回退本机）', providers: [{ value: 'openai_compat', label: 'OpenAI 兼容' }] },
  {
    key: 'tts',
    label: '云端情感 TTS 服务',
    desc: '支持 8 轴情感语音合成（关闭回退 Breeze / 本机）',
    hasVoice: true,
    providers: [
      { value: 'indextts', label: 'IndexTTS 2.5' },
      { value: 'fish_speech', label: 'Fish-Speech S2' },
      { value: 'cosyvoice3', label: 'CosyVoice 3' },
      { value: 'qwen3_tts', label: 'Qwen3-TTS' },
      { value: 'openai_compat', label: 'OpenAI 兼容' },
    ],
  },
  { key: 'vision', label: '云端视觉 VLM 服务', desc: '覆盖入站识图与手机虚拟屏 VLM', providers: [{ value: 'openai_compat', label: 'OpenAI 兼容' }] },
  { key: 'summary', label: '云端后台总结 LLM 服务', desc: '覆盖记忆提炼、夜间 Dreaming 与自学习挖掘', providers: [{ value: 'openai_compat', label: 'OpenAI 兼容' }] },
]

export function SystemAgiPage() {
  const {
    snapshot,
    nav,
    navigate,
    getSetting,
    setSetting,
    isDirty,
    api,
    toast,
    runAction,
  } = useApp()

  const activeTab = nav.tab || 'cloud'

  const [layaHealth, setLayaHealth] = useState(null)
  const [dreamResult, setDreamResult] = useState(null)
  const [slopReport, setSlopReport] = useState(null)
  const [benchResult, setBenchResult] = useState(null)
  const [transportLive, setTransportLive] = useState(null)
  const [busy, setBusy] = useState('')

  const cloudResolved = snapshot?.cloud_resolved || {}
  const tier = snapshot?.tier_telemetry || {}
  const costCny = tier.cost_cny || {}
  const kvDrift = tier.kv_drift || { trackedSessions: 0, driftCount: 0, healthy: true }
  const otelTraces = Array.isArray(tier.otel_traces) ? tier.otel_traces : []
  const cachedSlop = slopReport || tier.slop_forensics || null
  const backups = Array.isArray(snapshot?.backups) ? snapshot.backups : []
  const transportStatus = transportLive || snapshot?.transport_status || null

  return (
    <div className="df-list" style={{ gap: 16 }}>
      <Tabs
        active={activeTab}
        onChange={t => navigate('system', t)}
        tabs={[
          { id: 'cloud', label: '云端 API 配置中心' },
          { id: 'agi', label: 'AGI 路由 · 预算与 Laya 门控' },
          { id: 'ops', label: 'AGI 运维评测与 OTel 可观测性' },
          { id: 'backup', label: '多协议热备与 SQLite 备份' },
        ]}
      />

      {/* 1. Unified Cloud APIs */}
      {activeTab === 'cloud' && (
        <div className="df-grid-2">
          {CLOUD_SERVICES.map(svc => {
            const base = `cloud_apis.${svc.key}`
            const resolved = cloudResolved[svc.key] || null
            const isCloud = resolved?.mode === 'cloud'
            return (
              <Card
                key={svc.key}
                title={svc.label}
                desc={svc.desc}
                action={
                  <Badge tone={isCloud ? 'primary' : 'teal'}>
                    生效态：{isCloud ? `云端 (${resolved.provider || 'cloud'})` : `本机兜底 (${resolved?.provider || 'local'})`}
                  </Badge>
                }
              >
                <ToggleRow
                  label={`启用${svc.label}`}
                  path={`${base}.enabled`}
                  desc={resolved?.baseUrl ? `当前生效端点：${resolved.baseUrl}${resolved.model ? ` · ${resolved.model}` : ''}` : '未开启或未填 Key 时自动无感回退本机服务'}
                  checked={getSetting(`${base}.enabled`, false)}
                  dirty={isDirty(`${base}.enabled`)}
                  onChange={v => setSetting(`${base}.enabled`, v)}
                />
                <div className="df-grid-2">
                  <Field label="Provider" dirty={isDirty(`${base}.provider`)}>
                    <Select value={getSetting(`${base}.provider`, svc.providers[0].value)} onChange={v => setSetting(`${base}.provider`, v)} options={svc.providers} />
                  </Field>
                  <Field label="模型名称" dirty={isDirty(`${base}.model`)}>
                    <TextInput mono value={getSetting(`${base}.model`, '')} onChange={v => setSetting(`${base}.model`, v)} placeholder="例如：bge-m3 / qwen-vl" />
                  </Field>
                </div>
                <Field label="Base URL" dirty={isDirty(`${base}.base_url`)}>
                  <TextInput mono value={getSetting(`${base}.base_url`, '')} onChange={v => setSetting(`${base}.base_url`, v)} placeholder="https://api.example.com/v1" />
                </Field>
                <Field label="API Key" dirty={isDirty(`${base}.api_key`)}>
                  <SecretInput value={getSetting(`${base}.api_key`, '')} onChange={v => setSetting(`${base}.api_key`, v)} />
                </Field>
                {svc.hasVoice && (
                  <Field label="音色 / Voice" dirty={isDirty(`${base}.voice`)}>
                    <TextInput mono value={getSetting(`${base}.voice`, '')} onChange={v => setSetting(`${base}.voice`, v)} placeholder="可选默认音色名或 ID" />
                  </Field>
                )}
              </Card>
            )
          })}
        </div>
      )}

      {/* 2. AGI Routing, Budget & Laya Gate */}
      {activeTab === 'agi' && (
        <div className="df-grid-2">
          <Card title="4 级语义复杂度分流路由 & 每日软预算" desc="留空默认走 DSH 宿主模型；达每日软预算 80% 时自动将 standard 降级至 simple">
            <div className="df-grid-2">
              <KpiTile
                label={costCny.periodLabel || '近期实际估算费用'}
                value={`¥${Number(costCny.actualCny || 0).toFixed(4)}`}
                sub={`Prompt Cache 已省 ¥${Number(costCny.savedByCacheCny || 0).toFixed(4)}`}
              />
              <Field label="每日软预算（元，0 = 不限）" dirty={isDirty('brain.daily_budget_cny')}>
                <NumberInput min={0} max={1000} step={0.5} value={getSetting('brain.daily_budget_cny', 0)} onChange={v => setSetting('brain.daily_budget_cny', v)} />
              </Field>
            </div>
            {[
              ['simple', 'Simple · 轻量闲聊 / 简单确认'],
              ['standard', 'Standard · 日常陪伴对话'],
              ['complex', 'Complex · 深度思考 / 长文规划'],
              ['multimodal', 'Multimodal · 图片 / 多模态理解'],
            ].map(([tierKey, title]) => (
              <div key={tierKey} className="df-list-item">
                <strong style={{ fontSize: 12.5 }}>{title}</strong>
                <div className="df-grid-2">
                  <Field label="Provider" dirty={isDirty(`brain.tiers.${tierKey}.provider`)}>
                    <TextInput mono value={getSetting(`brain.tiers.${tierKey}.provider`, '')} onChange={v => setSetting(`brain.tiers.${tierKey}.provider`, v)} placeholder="留空走宿主默认" />
                  </Field>
                  <Field label="Model" dirty={isDirty(`brain.tiers.${tierKey}.model`)}>
                    <TextInput mono value={getSetting(`brain.tiers.${tierKey}.model`, '')} onChange={v => setSetting(`brain.tiers.${tierKey}.model`, v)} placeholder="留空走宿主默认" />
                  </Field>
                </div>
              </div>
            ))}
          </Card>

          <Card
            title="Laya System-1 快速群聊门控"
            desc="本地 mmBERT INT8 四路仲裁服务（开关与 onebot.laya_gate_enabled 自动联动保存）"
            action={
              <Button
                size="sm"
                variant="teal"
                disabled={busy === 'laya'}
                onClick={async () => {
                  setBusy('laya')
                  try {
                    const r = await api.v1Get('/agi/laya-health')
                    setLayaHealth(r)
                    toast(r.online ? `Laya 在线 (${r.latency_ms}ms)` : `Laya 未连通：${r.error || 'offline'}`, r.online ? 'ok' : 'err')
                  } catch (e) { toast(e.message, 'err') } finally { setBusy('') }
                }}
              >
                <RefreshIcon size={13} /> 健康探测
              </Button>
            }
          >
            <ToggleRow
              label="启用 Laya System-1 门控"
              path="laya.enabled"
              desc="开启后将同步打开 onebot.laya_gate_enabled"
              checked={getSetting('laya.enabled', false)}
              dirty={isDirty('laya.enabled')}
              onChange={v => setSetting('laya.enabled', v)}
            />
            <div className="df-grid-2">
              <Field label="Laya 门控服务地址" dirty={isDirty('laya.endpoint')}>
                <TextInput mono value={getSetting('laya.endpoint', 'http://127.0.0.1:11436')} onChange={v => setSetting('laya.endpoint', v)} />
              </Field>
              <Field label="超时时间 (ms, 200..5000)" dirty={isDirty('laya.timeout_ms')}>
                <NumberInput min={200} max={5000} value={getSetting('laya.timeout_ms', 1200)} onChange={v => setSetting('laya.timeout_ms', v)} />
              </Field>
            </div>
            {layaHealth && (
              <div className="df-list-item">
                <div className="df-row-between">
                  <Badge tone={layaHealth.online ? 'success' : 'danger'}>
                    <StatusDot state={layaHealth.online ? 'ok' : 'err'} />
                    {layaHealth.online ? `在线 · ${layaHealth.latency_ms}ms` : '离线'}
                  </Badge>
                  <span className="df-toggle-path">{layaHealth.endpoint}</span>
                </div>
                <pre className="df-pre" style={{ maxHeight: 150 }}>{JSON.stringify(layaHealth.detail || layaHealth.error || layaHealth, null, 2)}</pre>
              </div>
            )}
          </Card>
        </div>
      )}

      {/* 3. AGI Ops, Benchmarks & OTel Observability */}
      {activeTab === 'ops' && (
        <div className="df-list" style={{ gap: 14 }}>
          <div className="df-grid-3">
            <Card
              title="三阶段夜间 Dreaming"
              desc="Light 诊所修复 → REM 故事场景 → Deep 经验晋升"
              action={
                <Button size="sm" variant="primary" disabled={busy === 'dream'} onClick={async () => {
                  setBusy('dream')
                  try {
                    const r = await api.v1Post('/agi/dream', {})
                    setDreamResult(r.result)
                    toast(`Dreaming 完成：修复 ${r.result?.light?.clinicRepaired ?? 0} · 场景 ${r.result?.rem?.scenesCreated ?? 0} · 晋升 ${r.result?.deep?.promotedIds?.length ?? 0}`, 'ok')
                  } catch (e) { toast(e.message, 'err') } finally { setBusy('') }
                }}><SparkleIcon size={13} /> 立即执行</Button>
              }
            >
              {dreamResult ? (
                <div className="df-list">
                  <div className="df-row" style={{ gap: 6 }}>
                    <Badge tone="teal">修复 {dreamResult?.light?.clinicRepaired ?? 0}</Badge>
                    <Badge tone="primary">新场景 {dreamResult?.rem?.scenesCreated ?? 0}</Badge>
                    <Badge tone="success">晋升 {dreamResult?.deep?.promotedIds?.length ?? 0}</Badge>
                  </div>
                  <pre className="df-pre" style={{ maxHeight: 160 }}>{JSON.stringify(dreamResult, null, 2)}</pre>
                </div>
              ) : (
                <EmptyState title="尚未在本次会话运行 Dreaming" desc="点击右上角手动触发三阶段记忆巩固" />
              )}
            </Card>

            <Card
              title="Slop-Forensics 去 AI 味体检"
              desc="扫描最近 80 条回复，检出客服套话与机械句式"
              action={
                <Button size="sm" variant="teal" disabled={busy === 'slop'} onClick={async () => {
                  setBusy('slop')
                  try {
                    const r = await api.v1Post('/agi/slop-scan', {})
                    setSlopReport(r.report)
                    toast('去 AI 味体检扫描完成', 'ok')
                  } catch (e) { toast(e.message, 'err') } finally { setBusy('') }
                }}><PlayIcon size={13} /> 立即扫描</Button>
              }
            >
              {cachedSlop ? (
                <pre className="df-pre" style={{ maxHeight: 180 }}>{JSON.stringify(cachedSlop, null, 2)}</pre>
              ) : (
                <EmptyState title="暂无扫描报告" desc="点击「立即扫描」分析近期对话自然度" />
              )}
            </Card>

            <Card
              title="5 维 AGI 认知基准评测"
              desc="本地端到端评测大肥鱼核心认知引擎指标"
              action={
                <Button size="sm" disabled={busy === 'bench'} onClick={async () => {
                  setBusy('bench')
                  try {
                    const r = await api.v1Post('/agi/eval-benchmark', {})
                    setBenchResult(r.result)
                    toast('5 维 AGI 评测完成', 'ok')
                  } catch (e) { toast(e.message, 'err') } finally { setBusy('') }
                }}>运行基准</Button>
              }
            >
              {benchResult ? (
                <pre className="df-pre" style={{ maxHeight: 180 }}>{JSON.stringify(benchResult, null, 2)}</pre>
              ) : (
                <EmptyState title="点击右上角运行 5 维认知评测" />
              )}
            </Card>
          </div>

          <div className="df-grid-2">
            <Card title="KV-Cache 前缀漂移监控">
              <div className="df-grid-3">
                <KpiTile label="追踪会话数" value={kvDrift.trackedSessions ?? 0} />
                <KpiTile label="漂移告警次数" value={kvDrift.driftCount ?? 0} accent={kvDrift.driftCount > 0 ? 'var(--df-warning)' : undefined} />
                <KpiTile label="缓存健康态" value={kvDrift.healthy !== false ? '健康' : '存在漂移'} />
              </div>
            </Card>

            <Card title={`OTel 近期追踪日志（${otelTraces.length}）`}>
              <div className="df-list" style={{ maxHeight: 220, overflowY: 'auto' }}>
                {otelTraces.length === 0 ? <EmptyState title="暂无 OTel Trace 记录" /> : otelTraces.map((tr, i) => (
                  <div key={tr.traceId || i} className="df-list-item" style={{ padding: '7px 10px' }}>
                    <div className="df-row-between">
                      <strong style={{ fontSize: 12.5 }}>{tr.rootName || tr.name || tr.operation || tr.traceId}</strong>
                      <Badge tone={tr.status === 'error' ? 'danger' : 'default'}>
                        {tr.totalDurationMs ?? tr.durationMs ?? tr.duration_ms ?? '—'}ms
                      </Badge>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          </div>
        </div>
      )}

      {/* 4. Multi-Protocol Failover & SQLite Backups */}
      {activeTab === 'backup' && (
        <div className="df-grid-2">
          <Card
            title="OneBot / Milky 多协议热备转移"
            icon={<ShieldIcon size={16} />}
            action={
              <Button size="sm" onClick={async () => {
                const r = await api.v1Get('/transport/status')
                setTransportLive(r.transport)
                toast('已刷新传输通道热备状态', 'ok')
              }}><RefreshIcon size={13} /> 刷新状态</Button>
            }
          >
            <div className="df-toggle-list">
              <ToggleRow label="QQ 多协议故障热备转移" path="transport.failover_enabled" desc="OneBot 掉线时自动热切至备用通道" checked={getSetting('transport.failover_enabled', false)} dirty={isDirty('transport.failover_enabled')} onChange={v => setSetting('transport.failover_enabled', v)} />
              <ToggleRow label="Milky HTTP/SSE 备用通道" path="transport.milky_enabled" desc="启用 Milky 协议适配器" checked={getSetting('transport.milky_enabled', false)} dirty={isDirty('transport.milky_enabled')} onChange={v => setSetting('transport.milky_enabled', v)} />
            </div>
            <Field label="Milky 通道地址" dirty={isDirty('transport.milky_base_url')}>
              <TextInput mono value={getSetting('transport.milky_base_url', '')} onChange={v => setSetting('transport.milky_base_url', v)} placeholder="http://127.0.0.1:3002" />
            </Field>
            <Field label="Milky Access Token" dirty={isDirty('transport.milky_access_token')}>
              <SecretInput value={getSetting('transport.milky_access_token', '')} onChange={v => setSetting('transport.milky_access_token', v)} />
            </Field>
            {transportStatus && (
              <pre className="df-pre" style={{ maxHeight: 150 }}>{JSON.stringify(transportStatus, null, 2)}</pre>
            )}
          </Card>

          <Card
            title={`SQLite 一致性备份（${backups.length}）`}
            desc="每日定时 VACUUM INTO 一致性热备，保障全部人格与记忆资产安全"
            action={
              <Button size="sm" variant="primary" onClick={() => runAction('已创建手动一致性备份', () => api.v1Post('/backup/create', {}))}>
                立即创建备份
              </Button>
            }
          >
            <ToggleRow
              label="每日 SQLite 自动备份"
              path="backup.auto_enabled"
              checked={getSetting('backup.auto_enabled', true)}
              dirty={isDirty('backup.auto_enabled')}
              onChange={v => setSetting('backup.auto_enabled', v)}
            />
            <Field label="备份最多保留份数" dirty={isDirty('backup.retention_count')}>
              <NumberInput min={1} max={100} value={getSetting('backup.retention_count', 10)} onChange={v => setSetting('backup.retention_count', v)} />
            </Field>
            <div className="df-list" style={{ maxHeight: 280, overflowY: 'auto' }}>
              {backups.length === 0 ? <EmptyState title="暂无备份文件" /> : backups.map(b => (
                <div key={b.filename} className="df-list-item">
                  <div className="df-row-between">
                    <span className="df-mono" style={{ fontSize: 12 }}>{b.filename}</span>
                    <Badge>{formatBytes(b.size)}</Badge>
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--df-text-subtle)' }}>{formatTime(b.mtime_ms)}</div>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}
    </div>
  )
}
