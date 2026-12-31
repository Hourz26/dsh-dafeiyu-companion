import React, { useCallback, useEffect, useState } from 'react'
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
  SliderField,
  Tabs,
  TextArea,
  TextInput,
  ToggleRow,
} from '../components/Primitives.jsx'
import { KnowledgeGraphCanvas } from '../components/KnowledgeGraphCanvas.jsx'
import { CheckIcon, DownloadIcon, PlayIcon, PlusIcon, RefreshIcon, SaveIcon, ShieldIcon, TrashIcon, UploadIcon } from '../components/Icons.jsx'
import { formatTime } from '../lib/settings-utils.js'

export function MemoryLearningPage() {
  const {
    snapshot,
    nav,
    navigate,
    profileVersion,
    sessionPrefix,
    getSetting,
    setSetting,
    isDirty,
    api,
    toast,
    runAction,
  } = useApp()

  const activeTab = nav.tab || 'items'
  const ownerQq = getSetting('onebot.owner_qq', '')
  const defaultSessionId = ownerQq ? `${sessionPrefix}-qq-private-${ownerQq}` : 'global'

  // --- Tab 1: Memory V5 Items & Recall ---
  const [memHealth, setMemHealth] = useState(null)
  const [memItems, setMemItems] = useState([])
  const [memTotal, setMemTotal] = useState(0)
  const [memFilter, setMemFilter] = useState({ layer: '', status: 'active', memoryType: '', keyword: '', offset: 0 })
  const [newMem, setNewMem] = useState({ layer: 'dynamic', memoryType: 'fact', content: '', importance: 0.75, isLocked: false })
  const [recallQuery, setRecallQuery] = useState('')
  const [recallRes, setRecallRes] = useState(null)
  const [memBusy, setMemBusy] = useState('')

  // --- Tab 2: Graph & Cognition ---
  const [graphData, setGraphData] = useState({ nodes: [], edges: [] })
  const [selectedNode, setSelectedNode] = useState(null)
  const [scenes, setScenes] = useState([])
  const [tomBeliefs, setTomBeliefs] = useState([])
  const [experiences, setExperiences] = useState([])
  const [traces, setTraces] = useState([])
  const [expForm, setExpForm] = useState({ domain: 'general', triggerCue: '', lesson: '' })

  // --- Tab 3: Clinic / Mutations / Import-Export / Purge / Grants ---
  const [clinic, setClinic] = useState(null)
  const [mutations, setMutations] = useState([])
  const [importJsonlText, setImportJsonlText] = useState('')
  const [importChatText, setImportChatText] = useState('')
  const [purgeUserId, setPurgeUserId] = useState('')
  const [purgeNonce, setPurgeNonce] = useState(null)
  const [grants, setGrants] = useState([])
  const [grantName, setGrantName] = useState('')
  const [issuedToken, setIssuedToken] = useState('')

  // --- Tab 4: Learning Engine v2 ---
  const [learnStats, setLearnStats] = useState(null)
  const [reviews, setReviews] = useState({ jargon: [], styles: [], persona: [] })
  const [jargonList, setJargonList] = useState([])
  const [styleList, setStyleList] = useState([])
  const [personaReviews, setPersonaReviews] = useState([])
  const [personaBackups, setPersonaBackups] = useState([])
  const [affectionList, setAffectionList] = useState([])
  const [learnSub, setLearnSub] = useState('reviews')
  const [jargonForm, setJargonForm] = useState({ term: '', meaning: '', contextSample: '' })
  const [styleForm, setStyleForm] = useState({ kind: 'expression', label: '', situation: '', exampleReply: '', meaning: '' })
  const [affForm, setAffForm] = useState({ userId: '', userName: '', score: 50, moodTag: '', impression: '' })
  const [injectQuery, setInjectQuery] = useState('')
  const [injectPreview, setInjectPreview] = useState(null)

  // --- Tab 5: Sub-engine Configs ---
  const [memCfg, setMemCfg] = useState(null)
  const [learnCfg, setLearnCfg] = useState(null)

  const loadMemoryItems = useCallback(async () => {
    try {
      const [h, list] = await Promise.all([
        api.memGet('/health'),
        api.memGet('/items', {
          personaId: 'default',
          layer: memFilter.layer,
          status: memFilter.status,
          memoryType: memFilter.memoryType,
          keyword: memFilter.keyword,
          includeFacets: '1',
          limit: 25,
          offset: memFilter.offset,
        }),
      ])
      setMemHealth(h)
      setMemItems(list.items || [])
      setMemTotal(list.total ?? (list.items || []).length)
    } catch (err) {
      if (err?.name !== 'AbortError') toast(err.message, 'err')
    }
  }, [api, memFilter, toast])

  useEffect(() => {
    if (activeTab === 'items') loadMemoryItems()
  }, [activeTab, profileVersion, loadMemoryItems])

  useEffect(() => {
    if (activeTab !== 'graph') return
    let cancelled = false
    Promise.all([
      api.memGet('/graph', { personaId: 'default', maxNodes: 120 }).catch(() => ({ nodes: [], edges: [] })),
      api.memGet('/scenes', { personaId: 'default', limit: 20 }).catch(() => ({ scenes: [] })),
      api.memGet('/tom', { personaId: 'default', limit: 20 }).catch(() => ({ beliefs: [] })),
      api.memGet('/experiences', { personaId: 'default', limit: 30 }).catch(() => ({ experiences: [] })),
      api.memGet('/traces', { personaId: 'default', limit: 20 }).catch(() => ({ traces: [] })),
    ]).then(([g, s, t, e, tr]) => {
      if (cancelled) return
      setGraphData({ nodes: g.nodes || [], edges: g.edges || [] })
      setScenes(s.scenes || [])
      setTomBeliefs(t.beliefs || [])
      setExperiences(e.experiences || [])
      setTraces(tr.traces || [])
    })
    return () => { cancelled = true }
  }, [activeTab, profileVersion, api])

  useEffect(() => {
    if (activeTab !== 'clinic') return
    let cancelled = false
    Promise.all([
      api.v1Get('/memory/clinic').catch(() => null),
      api.v1Get('/memory/mutations').catch(() => ({ items: [] })),
      api.memGet('/grants').catch(() => ({ grants: [] })),
    ]).then(([c, m, g]) => {
      if (cancelled) return
      setClinic(c)
      setMutations(m.items || [])
      setGrants(g.grants || [])
    })
    return () => { cancelled = true }
  }, [activeTab, profileVersion, api])

  const loadLearningAll = useCallback(async () => {
    try {
      const [st, rev, jg, sty, pr, aff] = await Promise.all([
        api.learnGet('/stats'),
        api.learnGet('/reviews', { status: 'pending' }),
        api.learnGet('/jargon', { limit: 100 }),
        api.learnGet('/styles', { limit: 100 }),
        api.learnGet('/persona/reviews'),
        api.learnGet('/affection', { limit: 80 }),
      ])
      setLearnStats(st)
      setReviews({ jargon: rev.jargon || [], styles: rev.styles || [], persona: rev.persona || [] })
      setJargonList(jg.items || [])
      setStyleList(sty.items || [])
      setPersonaReviews(pr.items || [])
      setPersonaBackups(pr.backups || [])
      setAffectionList(aff.items || [])
    } catch (err) {
      if (err?.name !== 'AbortError') toast(err.message, 'err')
    }
  }, [api, toast])

  useEffect(() => {
    if (activeTab === 'learning') loadLearningAll()
  }, [activeTab, profileVersion, loadLearningAll])

  useEffect(() => {
    if (activeTab !== 'config') return
    let cancelled = false
    Promise.all([
      api.memGet('/config').catch(() => null),
      api.learnGet('/stats').catch(() => null),
    ]).then(([mc, ls]) => {
      if (cancelled) return
      setMemCfg(mc)
      setLearnCfg(ls?.config || null)
    })
    return () => { cancelled = true }
  }, [activeTab, profileVersion, api])

  const totalPending = Number(snapshot?.learning_v2_stats?.totalPendingReviews || (reviews.jargon.length + reviews.styles.length + reviews.persona.length))

  return (
    <div className="df-list" style={{ gap: 16 }}>
      <Tabs
        active={activeTab}
        onChange={t => navigate('memory', t)}
        tabs={[
          { id: 'items', label: '五阶段记忆库与召回' },
          { id: 'graph', label: '2D/3D 知识图谱与认知' },
          { id: 'clinic', label: '诊所 · 时光机 · 擦除与授权' },
          { id: 'learning', label: '自学习 v2 审核中心', badge: totalPending },
          { id: 'config', label: '记忆与自学习引擎配置' },
        ]}
      />

      {/* 1. 5-Stage Memory Library & Recall Debugger */}
      {activeTab === 'items' && (
        <div className="df-list" style={{ gap: 14 }}>
          <div className="df-grid-4">
            <KpiTile label="核心钉选 (Pinned)" value={memHealth?.pinnedMemories ?? '—'} sub="永不衰减核心记忆" />
            <KpiTile label="活跃动态记忆" value={memHealth?.activeMemories ?? '—'} sub={`当前筛选命中 ${memTotal} 条`} />
            <KpiTile label="待总结缓冲轮次" value={memHealth?.pendingTurns ?? '—'} sub="达到阈值后后台自动提炼" />
            <KpiTile label="知识图谱实体数" value={memHealth?.entityCount ?? '—'} sub="支持一跳与 PPR 扩散" />
          </div>

          <Card
            title="五阶段记忆管理与运维操作"
            action={
              <div className="df-row" style={{ gap: 6 }}>
                <Button size="sm" variant="teal" disabled={memBusy === 'sum'} onClick={async () => {
                  setMemBusy('sum')
                  try { await api.memPost('/summarize', { personaId: 'default' }); toast('已触发待总结缓冲提炼', 'ok'); loadMemoryItems() }
                  catch (e) { toast(e.message, 'err') } finally { setMemBusy('') }
                }}>立即总结</Button>
                <Button size="sm" disabled={memBusy === 'maint'} onClick={async () => {
                  setMemBusy('maint')
                  try { await api.memPost('/maintenance', {}); toast('衰减清理维护完成', 'ok'); loadMemoryItems() }
                  catch (e) { toast(e.message, 'err') } finally { setMemBusy('') }
                }}>衰减维护</Button>
                <Button size="sm" variant="primary" disabled={memBusy === 'dream'} onClick={async () => {
                  setMemBusy('dream')
                  try {
                    const r = await api.memPost('/dream', { personaId: 'default' })
                    toast(`夜间 Dreaming 完成：修复 ${r?.light?.clinicRepaired ?? 0} · 场景 ${r?.rem?.scenesCreated ?? 0} · 晋升 ${r?.deep?.promotedIds?.length ?? 0}`, 'ok')
                    loadMemoryItems()
                  } catch (e) { toast(e.message, 'err') } finally { setMemBusy('') }
                }}>三阶段 Dreaming</Button>
                <Button size="sm" disabled={memBusy === 'sync'} onClick={async () => {
                  setMemBusy('sync')
                  try {
                    const r = await api.v1Post('/memories/sync-v5', {})
                    toast(`旧库同步完成：核心 +${r.result?.coreImported || 0} / 动态 +${r.result?.dynamicImported || 0}`, 'ok')
                    loadMemoryItems()
                  } catch (e) { toast(e.message, 'err') } finally { setMemBusy('') }
                }}>同步旧库至 V5</Button>
              </div>
            }
          >
            <div className="df-grid-4">
              <Select
                value={memFilter.layer}
                onChange={v => setMemFilter(f => ({ ...f, layer: v, offset: 0 }))}
                options={[{ value: '', label: '全部层级' }, { value: 'pinned', label: 'Pinned 核心' }, { value: 'dynamic', label: 'Dynamic 动态' }]}
              />
              <Select
                value={memFilter.status}
                onChange={v => setMemFilter(f => ({ ...f, status: v, offset: 0 }))}
                options={[{ value: '', label: '全部状态' }, { value: 'active', label: '活跃 Active' }, { value: 'archived', label: '归档 Archived' }]}
              />
              <Select
                value={memFilter.memoryType}
                onChange={v => setMemFilter(f => ({ ...f, memoryType: v, offset: 0 }))}
                options={[
                  { value: '', label: '全部类型' },
                  { value: 'fact', label: '事实 Fact' },
                  { value: 'preference', label: '偏好 Preference' },
                  { value: 'episode', label: '经历 Episode' },
                  { value: 'core_rule', label: '核心规则' },
                ]}
              />
              <TextInput
                value={memFilter.keyword}
                onChange={v => setMemFilter(f => ({ ...f, keyword: v, offset: 0 }))}
                placeholder="关键词筛选记忆..."
              />
            </div>

            <div className="df-list" style={{ maxHeight: 360, overflowY: 'auto' }}>
              {memItems.length === 0 ? (
                <EmptyState title="当前筛选下暂无记忆条目" />
              ) : (
                memItems.map(it => (
                  <div key={it.id} className="df-list-item">
                    <div className="df-row-between">
                      <div className="df-row" style={{ gap: 6 }}>
                        <Badge tone={it.layer === 'pinned' ? 'primary' : 'teal'}>{it.layer}</Badge>
                        <Badge>{it.memoryType || 'fact'}</Badge>
                        {it.isLocked && <Badge tone="warning">永不衰减锁定</Badge>}
                        <span style={{ fontSize: 11.5, color: 'var(--df-text-subtle)' }}>
                          权重 {Number(it.importance ?? 0.5).toFixed(2)} · {formatTime(it.updatedAt || it.createdAt)}
                        </span>
                      </div>
                      <div className="df-row" style={{ gap: 6 }}>
                        {it.layer !== 'pinned' && (
                          <Button
                            size="sm"
                            onClick={async () => {
                              await api.memPost('/items', { ...it, isLocked: !it.isLocked })
                              toast(it.isLocked ? '已解除锁定' : '已设为永不衰减锁定', 'ok')
                              loadMemoryItems()
                            }}
                          >
                            {it.isLocked ? '解锁' : '锁定'}
                          </Button>
                        )}
                        {it.layer !== 'pinned' && it.status !== 'archived' && (
                          <Button
                            size="sm"
                            onClick={async () => {
                              await api.memPost('/items', { ...it, status: 'archived' })
                              toast('已归档该记忆', 'info')
                              loadMemoryItems()
                            }}
                          >
                            归档
                          </Button>
                        )}
                        {it.status === 'archived' && (
                          <Button
                            size="sm"
                            variant="teal"
                            onClick={async () => {
                              await api.memPost('/items', { ...it, status: 'active' })
                              toast('已恢复该记忆为活跃态', 'ok')
                              loadMemoryItems()
                            }}
                          >
                            恢复
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={async () => {
                            await api.memDelete(`/items/${encodeURIComponent(it.id)}`)
                            toast('已彻底删除该记忆', 'ok')
                            loadMemoryItems()
                          }}
                        >
                          <TrashIcon size={13} />
                        </Button>
                      </div>
                    </div>
                    <div style={{ fontSize: 13 }}>{it.content}</div>
                  </div>
                ))
              )}
            </div>

            <div className="df-row-between">
              <span style={{ fontSize: 12, color: 'var(--df-text-muted)' }}>
                显示 {memFilter.offset + 1}–{Math.min(memTotal, memFilter.offset + memItems.length)} / 共 {memTotal} 条
              </span>
              <div className="df-row" style={{ gap: 6 }}>
                <Button size="sm" disabled={memFilter.offset === 0} onClick={() => setMemFilter(f => ({ ...f, offset: Math.max(0, f.offset - 25) }))}>上一页</Button>
                <Button size="sm" disabled={memFilter.offset + 25 >= memTotal} onClick={() => setMemFilter(f => ({ ...f, offset: f.offset + 25 }))}>下一页</Button>
              </div>
            </div>
          </Card>

          <div className="df-grid-2">
            <Card title="手动新增一条记忆">
              <div className="df-grid-3">
                <Select value={newMem.layer} onChange={v => setNewMem(m => ({ ...m, layer: v }))} options={[{ value: 'dynamic', label: 'Dynamic 动态' }, { value: 'pinned', label: 'Pinned 核心' }]} />
                <Select value={newMem.memoryType} onChange={v => setNewMem(m => ({ ...m, memoryType: v }))} options={[{ value: 'fact', label: '事实' }, { value: 'preference', label: '偏好' }, { value: 'episode', label: '经历' }, { value: 'core_rule', label: '核心规则' }]} />
                <ToggleRow label="永不衰减" checked={newMem.isLocked} onChange={v => setNewMem(m => ({ ...m, isLocked: v }))} />
              </div>
              <TextArea rows={3} value={newMem.content} onChange={v => setNewMem(m => ({ ...m, content: v }))} placeholder="写下想让角色记住的事实或偏好..." />
              <Button
                size="sm"
                variant="primary"
                onClick={async () => {
                  if (!newMem.content.trim()) return toast('内容不能为空', 'err')
                  await api.memPost('/items', { ...newMem, personaId: 'default', sessionId: defaultSessionId })
                  toast('已写入五阶段记忆库', 'ok')
                  setNewMem(m => ({ ...m, content: '' }))
                  loadMemoryItems()
                }}
              >
                <PlusIcon size={14} /> 写入记忆
              </Button>
            </Card>

            <Card title="语义召回实时调试（Recall Test）" desc={`当前角色卡私聊会话前缀：${defaultSessionId}`}>
              <div className="df-row" style={{ gap: 6 }}>
                <TextInput value={recallQuery} onChange={setRecallQuery} placeholder="输入模拟对话，查看召回条目与打分明细..." style={{ flex: 1 }} />
                <Button
                  size="sm"
                  variant="primary"
                  onClick={async () => {
                    if (!recallQuery.trim()) return toast('请输入查询内容', 'err')
                    try {
                      const res = await api.memPost('/recall-test', {
                        personaId: 'default',
                        sessionId: defaultSessionId,
                        query: recallQuery.trim(),
                      })
                      setRecallRes(res)
                    } catch (e) { toast(e.message, 'err') }
                  }}
                >
                  测试召回
                </Button>
              </div>
              {recallRes && (
                <pre className="df-pre" style={{ maxHeight: 210 }}>
                  {recallRes.promptBlock || JSON.stringify(recallRes, null, 2)}
                </pre>
              )}
            </Card>
          </div>
        </div>
      )}

      {/* 2. Knowledge Graph & Cognition */}
      {activeTab === 'graph' && (
        <div className="df-list" style={{ gap: 14 }}>
          <Card title="实体关系知识图谱（交互式 2D / 3D Canvas）" desc="支持滚轮缩放、拖拽旋转/平移、点击节点查看详情">
            <KnowledgeGraphCanvas nodes={graphData.nodes} edges={graphData.edges} onSelectNode={setSelectedNode} />
            {selectedNode && (
              <div className="df-list-item">
                <strong>选中实体：{selectedNode.name || selectedNode.id}</strong>
                <pre className="df-pre" style={{ maxHeight: 120 }}>{JSON.stringify(selectedNode, null, 2)}</pre>
              </div>
            )}
          </Card>

          <div className="df-grid-2">
            <Card title={`跨天故事场景 MemScenes（${scenes.length}）`}>
              <div className="df-list" style={{ maxHeight: 240, overflowY: 'auto' }}>
                {scenes.length === 0 ? <EmptyState title="暂无故事场景" /> : scenes.map((s, i) => (
                  <div key={s.id || i} className="df-list-item">
                    <strong>{s.title || s.theme || `场景 #${i + 1}`}</strong>
                    <div style={{ fontSize: 12.5, color: 'var(--df-text-muted)' }}>{s.themeSummary || s.summary || s.content || '—'}</div>
                  </div>
                ))}
              </div>
            </Card>

            <Card title={`ToM 心智信念（${tomBeliefs.length}） & 16 维稳定断言（${(snapshot?.tier_telemetry?.assertions || []).length}）`}>
              <div className="df-list" style={{ maxHeight: 240, overflowY: 'auto' }}>
                {tomBeliefs.map((b, i) => (
                  <div key={b.id || i} className="df-list-item">
                    <div className="df-row-between">
                      <strong>{b.hypothesis || b.topic || b.belief || b.statement || '—'}</strong>
                      <div className="df-row" style={{ gap: 4 }}>
                        {b.category && <Badge>{b.category}</Badge>}
                        <Badge tone="teal">佐证 {Array.isArray(b.evidence) ? b.evidence.length : 0} 次</Badge>
                      </div>
                    </div>
                    {b.confidence !== undefined && (
                      <div style={{ fontSize: 11.5, color: 'var(--df-text-muted)' }}>
                        置信度 {Math.round(Number(b.confidence) * 100)}% · 状态 {b.status || 'active'}
                      </div>
                    )}
                  </div>
                ))}
                {(snapshot?.tier_telemetry?.assertions || []).map((a, i) => (
                  <div key={a.id || `a-${i}`} className="df-list-item">
                    <Badge tone="primary">{a.dimension || '断言'}</Badge> {a.value || a.content}
                  </div>
                ))}
              </div>
            </Card>
          </div>

          <div className="df-grid-2">
            <Card title={`避坑经验库（${experiences.length}）`}>
              <div className="df-grid-3">
                <TextInput value={expForm.domain} onChange={v => setExpForm(f => ({ ...f, domain: v }))} placeholder="领域（如 chat/phone）" />
                <TextInput value={expForm.triggerCue} onChange={v => setExpForm(f => ({ ...f, triggerCue: v }))} placeholder="触发线索 triggerCue" />
                <TextInput value={expForm.lesson} onChange={v => setExpForm(f => ({ ...f, lesson: v }))} placeholder="避坑经验 lesson" />
              </div>
              <Button
                size="sm"
                variant="primary"
                onClick={async () => {
                  if (!expForm.triggerCue.trim() || !expForm.lesson.trim()) return toast('请填写触发线索与经验教训', 'err')
                  await api.memPost('/experiences', { personaId: 'default', ...expForm })
                  toast('已写入避坑经验库', 'ok')
                  setExpForm(f => ({ ...f, triggerCue: '', lesson: '' }))
                  const res = await api.memGet('/experiences', { personaId: 'default', limit: 30 })
                  setExperiences(res.experiences || [])
                }}
              >
                写入一条避坑经验
              </Button>
              <div className="df-list" style={{ maxHeight: 220, overflowY: 'auto' }}>
                {experiences.map((ex, i) => (
                  <div key={ex.id || i} className="df-list-item">
                    <div className="df-row-between">
                      {/* Spec Pitfall #8: triggerCue */}
                      <strong>线索：{ex.triggerCue || '—'}</strong>
                      <Badge>{ex.domain || 'general'}</Badge>
                    </div>
                    <div style={{ fontSize: 12.5, color: 'var(--df-text-muted)' }}>{ex.lesson}</div>
                  </div>
                ))}
              </div>
            </Card>

            <Card title={`近期召回追踪日志（${traces.length}）`}>
              <div className="df-list" style={{ maxHeight: 280, overflowY: 'auto' }}>
                {traces.length === 0 ? <EmptyState title="暂无召回追踪记录" /> : traces.map((tr, i) => (
                  <div key={tr.id || i} className="df-list-item">
                    <div className="df-row-between">
                      <strong>{String(tr.query || '').slice(0, 48)}</strong>
                      <span style={{ fontSize: 11, color: 'var(--df-text-subtle)' }}>{formatTime(tr.createdAt)}</span>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--df-text-muted)' }}>
                      {tr.skippedReason
                        ? `跳过：${tr.skippedReason} · 耗时 ${tr.latencyMs ?? '—'}ms`
                        : `注入 ${Array.isArray(tr.injectedIds) ? tr.injectedIds.length : 0} 条 · 候选 ${Array.isArray(tr.candidates) ? tr.candidates.length : 0} 条 · 耗时 ${tr.latencyMs ?? '—'}ms`}
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          </div>
        </div>
      )}

      {/* 3. Clinic, Time-machine Mutations, Import/Export, Nonce Purge & Grants */}
      {activeTab === 'clinic' && (
        <div className="df-grid-2">
          <Card
            title="记忆健康诊所 & 30 天时光机回滚"
            action={
              <div className="df-row" style={{ gap: 6 }}>
                <Button size="sm" onClick={async () => { const c = await api.v1Get('/memory/clinic'); setClinic(c); toast('体检完成', 'ok') }}>重新体检</Button>
                <Button size="sm" variant="primary" onClick={async () => { const c = await api.v1Post('/memory/clinic/repair', {}); setClinic(c); toast('已执行一键修复', 'ok') }}>一键修复</Button>
              </div>
            }
          >
            {clinic && <pre className="df-pre" style={{ maxHeight: 160 }}>{JSON.stringify(clinic, null, 2)}</pre>}
            <strong style={{ fontSize: 13 }}>近期变更时光机（{mutations.length}）</strong>
            <div className="df-list" style={{ maxHeight: 260, overflowY: 'auto' }}>
              {mutations.length === 0 ? <EmptyState title="暂无可回滚变更记录" /> : mutations.map(m => (
                <div key={m.id} className="df-list-item" style={{ opacity: m.rolledBack ? 0.6 : 1 }}>
                  <div className="df-row-between">
                    <div>
                      <Badge tone={m.rolledBack ? 'default' : 'primary'}>{m.kind || m.op || 'mutation'}</Badge>
                      <span style={{ marginLeft: 8, fontSize: 12.5 }}>{m.summary || m.reason || m.id}</span>
                    </div>
                    {m.rolledBack ? (
                      <Badge>已回滚</Badge>
                    ) : (
                      <Button
                        size="sm"
                        onClick={async () => {
                          await api.v1Post('/memory/mutations/rollback', { id: m.id })
                          toast('已回滚该条记忆变更', 'ok')
                          const res = await api.v1Get('/memory/mutations')
                          setMutations(res.items || [])
                        }}
                      >
                        回滚
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </Card>

          <div className="df-list" style={{ gap: 14 }}>
            <Card
              title="JSONL 导入导出 & 历史聊天导入"
              action={
                <Button
                  size="sm"
                  variant="teal"
                  onClick={async () => {
                    const res = await api.v1Get('/memory/export-jsonl')
                    const blob = new Blob([res.jsonl || ''], { type: 'application/x-ndjson' })
                    const u = URL.createObjectURL(blob)
                    const a = document.createElement('a')
                    a.href = u
                    a.download = `dafeiyu-memories-${Date.now()}.jsonl`
                    a.click()
                    URL.revokeObjectURL(u)
                    toast(`已导出 ${res.count ?? 0} 条 JSONL 记忆`, 'ok')
                  }}
                >
                  <DownloadIcon size={14} /> 导出 JSONL
                </Button>
              }
            >
              <Field label="导入 JSONL 记忆备份">
                <TextArea rows={2} mono value={importJsonlText} onChange={setImportJsonlText} placeholder="每行一条 JSON 记忆..." />
              </Field>
              <Button size="sm" onClick={async () => {
                if (!importJsonlText.trim()) return toast('请粘贴 JSONL 内容', 'err')
                const r = await api.v1Post('/memory/import-jsonl', { jsonl: importJsonlText })
                toast(`JSONL 导入完成：记忆 +${r.importedMemories ?? r.imported ?? 0}，断言 +${r.importedAssertions ?? 0}（跳过 ${r.skippedMemories ?? 0}）`, 'ok')
                setImportJsonlText('')
              }}><UploadIcon size={13} /> 导入 JSONL</Button>

              <Field label="导入历史聊天记录文本（自动提炼记忆）">
                <TextArea rows={2} value={importChatText} onChange={setImportChatText} placeholder="粘贴历史 QQ / 微信聊天记录..." />
              </Field>
              <Button size="sm" onClick={async () => {
                if (!importChatText.trim()) return toast('请粘贴聊天文本', 'err')
                const r = await api.v1Post('/memory/import-chat', { text: importChatText, sessionId: defaultSessionId })
                toast(`聊天记录导入完成`, 'ok')
                setImportChatText('')
              }}>导入并提炼</Button>
            </Card>

            <Card title="一次性 Nonce 两步隐私擦除" icon={<ShieldIcon size={15} />}>
              <div className="df-row" style={{ gap: 6 }}>
                <TextInput mono value={purgeUserId} onChange={setPurgeUserId} placeholder="用户标识（如 qq:123456）" style={{ flex: 1 }} />
                <Button
                  size="sm"
                  onClick={async () => {
                    if (!purgeUserId.trim()) return toast('请输入目标用户 ID', 'err')
                    const r = await api.v1Post('/security/nonce', { action: 'purge_user_memories', target: purgeUserId.trim() })
                    setPurgeNonce(r)
                    toast('已签发一次性确认 Nonce，请在过期前确认擦除', 'info')
                  }}
                >
                  1. 申请确认码
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  disabled={!purgeNonce?.nonce}
                  onClick={async () => {
                    const r = await api.v1Post('/memories/purge-user', { user_id: purgeUserId.trim(), nonce: purgeNonce.nonce })
                    toast(`已擦除记忆 ${r.deletedMemories || 0} 条 + 旧库 ${r.legacyDeleted || 0} 条`, 'ok')
                    setPurgeNonce(null)
                  }}
                >
                  2. 确认彻底擦除
                </Button>
              </div>
              {purgeNonce?.nonce && (
                <div style={{ fontSize: 12, color: 'var(--df-warning)' }}>
                  已就绪一次性 Nonce：<code className="df-mono">{purgeNonce.nonce}</code>
                </div>
              )}
            </Card>

            <Card title={`外部只读记忆凭证 Grants（${grants.length}）`}>
              <div className="df-row" style={{ gap: 6 }}>
                <TextInput value={grantName} onChange={setGrantName} placeholder="被授权方名称（如：obsidian-sync）" style={{ flex: 1 }} />
                <Button size="sm" variant="primary" onClick={async () => {
                  const r = await api.memPost('/grants', { grantee: grantName.trim() || 'external', allowedPersonas: ['*'] })
                  setIssuedToken(r.token || '')
                  setGrantName('')
                  const g = await api.memGet('/grants')
                  setGrants(g.grants || [])
                  toast('已签发只读凭证（请立即保存）', 'ok')
                }}>签发凭证</Button>
              </div>
              {issuedToken && (
                <div className="df-list-item">
                  <strong style={{ fontSize: 12 }}>新签发 Token（仅展示一次）：</strong>
                  <code className="df-mono" style={{ wordBreak: 'break-all' }}>{issuedToken}</code>
                </div>
              )}
              <div className="df-list">
                {grants.map((g, i) => {
                  const gid = g.grantId || g.id || ''
                  return (
                    <div key={gid || i} className="df-list-item" style={{ opacity: g.revoked ? 0.55 : 1 }}>
                      <div className="df-row-between">
                        <span><strong>{g.grantee}</strong> <span className="df-toggle-path">{gid}</span></span>
                        {g.revoked ? (
                          <Badge>已吊销</Badge>
                        ) : (
                          <Button size="sm" variant="danger" disabled={!gid} onClick={async () => {
                            await api.memDelete(`/grants/${encodeURIComponent(gid)}`)
                            setGrants(cur => cur.map(x => (x.grantId || x.id) === gid ? { ...x, revoked: true } : x))
                            toast('已吊销外部凭证', 'ok')
                          }}>吊销</Button>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            </Card>
          </div>
        </div>
      )}

      {/* 4. Learning Engine v2 Review Center */}
      {activeTab === 'learning' && (
        <div className="df-list" style={{ gap: 14 }}>
          <Card
            title="自学习引擎 v2 工作台"
            desc="统一待审队列、黑话词典、表达 Few-shot、人格演化备份与多用户社交好感度"
            action={
              <div className="df-row" style={{ gap: 6 }}>
                <Button size="sm" variant="primary" onClick={async () => { await api.learnPost('/run', { force: true }); toast('已完成一轮自学习挖掘', 'ok'); loadLearningAll() }}>立即挖掘</Button>
                <Button size="sm" variant="teal" onClick={async () => { await api.learnPost('/distill-mindsets', {}); toast('已完成思维模式提炼', 'ok'); loadLearningAll() }}>提炼思维模式</Button>
                <Button size="sm" onClick={async () => { await api.learnPost('/rebuild-vectors', {}); toast('已重建学习向量', 'ok') }}>重建向量</Button>
                <Button size="sm" onClick={async () => { await api.learnPost('/migrate-legacy', {}); toast('旧学习卡已迁移', 'ok'); loadLearningAll() }}>迁移旧卡</Button>
              </div>
            }
          >
            <Tabs
              active={learnSub}
              onChange={setLearnSub}
              tabs={[
                { id: 'reviews', label: '待审队列', badge: reviews.jargon.length + reviews.styles.length + reviews.persona.length },
                { id: 'jargon', label: `黑话词典 (${jargonList.length})` },
                { id: 'styles', label: `表达样本 (${styleList.length})` },
                { id: 'persona', label: `人格演化 (${personaReviews.length})` },
                { id: 'affection', label: `好感度档案 (${affectionList.length})` },
                { id: 'preview', label: '注入预览调试' },
              ]}
            />

            {learnSub === 'reviews' && (
              <div className="df-list" style={{ gap: 12 }}>
                {[
                  { key: 'jargon', type: 'jargon', title: '待审黑话', items: reviews.jargon, render: x => `${x.term} — ${x.meaning}` },
                  { key: 'styles', type: 'style', title: '待审表达 / Few-shot', items: reviews.styles, render: x => `${x.label}（${x.situation || '通用'}）→ ${x.example_reply || x.exampleReply || x.meaning}` },
                  { key: 'persona', type: 'persona', title: '待审人格演化提案', items: reviews.persona, render: x => `${x.title}：${x.proposed_patch || x.proposedPatch}` },
                ].map(grp => (
                  <div key={grp.key} className="df-list-item">
                    <div className="df-row-between">
                      <strong>{grp.title}（{grp.items.length}）</strong>
                      {grp.items.length > 0 && (
                        <div className="df-row" style={{ gap: 6 }}>
                          <Button size="sm" variant="primary" onClick={async () => {
                            await api.learnPost('/reviews/batch', { type: grp.type, ids: grp.items.map(i => i.id), action: 'approve' })
                            toast(`已批量通过 ${grp.items.length} 条`, 'ok')
                            loadLearningAll()
                          }}>全部通过</Button>
                          <Button size="sm" variant="danger" onClick={async () => {
                            await api.learnPost('/reviews/batch', { type: grp.type, ids: grp.items.map(i => i.id), action: 'reject' })
                            toast(`已批量拒绝 ${grp.items.length} 条`, 'info')
                            loadLearningAll()
                          }}>全部拒绝</Button>
                        </div>
                      )}
                    </div>
                    {grp.items.length === 0 ? (
                      <div style={{ fontSize: 12, color: 'var(--df-text-subtle)' }}>暂无待审项</div>
                    ) : (
                      <div className="df-list">
                        {grp.items.map(it => (
                          <div key={it.id} className="df-row-between" style={{ padding: '6px 0', borderTop: '1px solid var(--df-border)' }}>
                            <span style={{ fontSize: 13 }}>{grp.render(it)}</span>
                            <div className="df-row" style={{ gap: 6 }}>
                              <Button size="sm" variant="teal" onClick={async () => {
                                await api.learnPost('/reviews/batch', { type: grp.type, ids: [it.id], action: 'approve' })
                                loadLearningAll()
                              }}><CheckIcon size={13} /> 通过</Button>
                              <Button size="sm" variant="danger" onClick={async () => {
                                await api.learnPost('/reviews/batch', { type: grp.type, ids: [it.id], action: 'reject' })
                                loadLearningAll()
                              }}>拒绝</Button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {learnSub === 'jargon' && (
              <div className="df-list" style={{ gap: 10 }}>
                <div className="df-grid-3">
                  <TextInput value={jargonForm.term} onChange={v => setJargonForm(f => ({ ...f, term: v }))} placeholder="黑话词条" />
                  <TextInput value={jargonForm.meaning} onChange={v => setJargonForm(f => ({ ...f, meaning: v }))} placeholder="释义说明" />
                  <div className="df-row" style={{ gap: 6 }}>
                    <TextInput value={jargonForm.contextSample} onChange={v => setJargonForm(f => ({ ...f, contextSample: v }))} placeholder="语境示例" style={{ flex: 1 }} />
                    <Button size="sm" variant="primary" onClick={async () => {
                      if (!jargonForm.term.trim()) return toast('请填写词条', 'err')
                      await api.learnPost('/jargon', jargonForm)
                      setJargonForm({ term: '', meaning: '', contextSample: '' })
                      toast('已添加黑话词条', 'ok')
                      loadLearningAll()
                    }}>添加</Button>
                  </div>
                </div>
                <div className="df-list" style={{ maxHeight: 340, overflowY: 'auto' }}>
                  {jargonList.map(j => (
                    <div key={j.id} className="df-list-item">
                      <div className="df-row-between">
                        <div>
                          <strong>{j.term}</strong> <Badge tone={j.status === 'approved' ? 'success' : 'warning'}>{j.status}</Badge>
                          <div style={{ fontSize: 12.5, color: 'var(--df-text-muted)' }}>{j.meaning}</div>
                        </div>
                        <Button size="sm" variant="ghost" onClick={async () => { await api.learnDelete(`/jargon/${encodeURIComponent(j.id)}`); loadLearningAll() }}><TrashIcon size={13} /></Button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {learnSub === 'styles' && (
              <div className="df-list" style={{ gap: 10 }}>
                <div className="df-grid-4">
                  <Select value={styleForm.kind} onChange={v => setStyleForm(f => ({ ...f, kind: v }))} options={[{ value: 'expression', label: '表达' }, { value: 'few_shot', label: 'Few-shot' }, { value: 'style', label: '思维风格' }]} />
                  <TextInput value={styleForm.label} onChange={v => setStyleForm(f => ({ ...f, label: v }))} placeholder="表达标题" />
                  <TextInput value={styleForm.situation} onChange={v => setStyleForm(f => ({ ...f, situation: v }))} placeholder="适用语境" />
                  <div className="df-row" style={{ gap: 6 }}>
                    <TextInput value={styleForm.exampleReply} onChange={v => setStyleForm(f => ({ ...f, exampleReply: v }))} placeholder="示例回复" style={{ flex: 1 }} />
                    <Button size="sm" variant="primary" onClick={async () => {
                      if (!styleForm.label.trim()) return toast('请填写表达标题', 'err')
                      await api.learnPost('/styles', styleForm)
                      setStyleForm({ kind: 'expression', label: '', situation: '', exampleReply: '', meaning: '' })
                      toast('已添加表达样本', 'ok')
                      loadLearningAll()
                    }}>添加</Button>
                  </div>
                </div>
                <div className="df-list" style={{ maxHeight: 340, overflowY: 'auto' }}>
                  {styleList.map(s => (
                    <div key={s.id} className="df-list-item">
                      <div className="df-row-between">
                        <div>
                          <strong>{s.label}</strong> <Badge>{s.kind}</Badge> <Badge tone={s.status === 'approved' ? 'success' : 'warning'}>{s.status}</Badge>
                          <div style={{ fontSize: 12.5, color: 'var(--df-text-muted)' }}>{s.situation} · {s.example_reply || s.exampleReply || s.meaning}</div>
                        </div>
                        <div className="df-row" style={{ gap: 6 }}>
                          <Button size="sm" onClick={async () => { await api.learnPost(`/styles/${encodeURIComponent(s.id)}/penalize`, {}); toast('已负反馈降权', 'info'); loadLearningAll() }}>降权</Button>
                          <Button size="sm" variant="ghost" onClick={async () => { await api.learnDelete(`/styles/${encodeURIComponent(s.id)}`); loadLearningAll() }}><TrashIcon size={13} /></Button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {learnSub === 'persona' && (
              <div className="df-grid-2">
                <div className="df-list">
                  <strong style={{ fontSize: 13 }}>人格演化提案（{personaReviews.length}）</strong>
                  {personaReviews.map(p => (
                    <div key={p.id} className="df-list-item">
                      <div className="df-row-between">
                        <strong>{p.title}</strong>
                        <Badge tone={p.status === 'approved' ? 'success' : 'warning'}>{p.status}</Badge>
                      </div>
                      <div style={{ fontSize: 12.5 }}>{p.proposed_patch || p.proposedPatch}</div>
                      <div className="df-row" style={{ gap: 6 }}>
                        {p.status !== 'approved' && <Button size="sm" variant="primary" onClick={async () => { await api.learnPost(`/persona/reviews/${encodeURIComponent(p.id)}/approve`, {}); loadLearningAll() }}>批准</Button>}
                        {p.status === 'approved' && <Button size="sm" onClick={async () => { await api.learnPost(`/persona/reviews/${encodeURIComponent(p.id)}/revert`, {}); loadLearningAll() }}>回滚</Button>}
                        <Button size="sm" variant="danger" onClick={async () => { await api.learnDelete(`/persona/reviews/${encodeURIComponent(p.id)}`); loadLearningAll() }}>删除</Button>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="df-list">
                  <strong style={{ fontSize: 13 }}>自动快照备份（{personaBackups.length}）</strong>
                  {personaBackups.map(b => (
                    <div key={b.id} className="df-list-item">
                      <div className="df-row-between">
                        <span>{b.reason || b.id} · {formatTime(b.created_at)}</span>
                        <Button size="sm" onClick={async () => { await api.learnPost(`/persona/backups/${encodeURIComponent(b.id)}/restore`, {}); toast('已恢复人格演化快照', 'ok'); loadLearningAll() }}>恢复</Button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {learnSub === 'affection' && (
              <div className="df-list" style={{ gap: 10 }}>
                <div className="df-grid-4">
                  <TextInput mono value={affForm.userId} onChange={v => setAffForm(f => ({ ...f, userId: v }))} placeholder="用户 ID（如 QQ号）" />
                  <TextInput value={affForm.userName} onChange={v => setAffForm(f => ({ ...f, userName: v }))} placeholder="昵称" />
                  <NumberInput min={0} max={100} value={affForm.score} onChange={v => setAffForm(f => ({ ...f, score: v }))} />
                  <Button size="sm" variant="primary" onClick={async () => {
                    const uid = String(affForm.userId || '').trim()
                    if (!uid) return toast('请填写 userId', 'err')
                    const matched = affectionList.find(a => String(a.user_id || a.userId || '') === uid)
                    const payload = {
                      userId: uid,
                      scopeId: matched?.scope_id || matched?.scopeId || (/^\d+$/.test(uid) ? `private:${uid}` : 'global'),
                      score: Number(affForm.score),
                    }
                    if (String(affForm.userName || '').trim()) payload.userName = affForm.userName.trim()
                    if (String(affForm.moodTag || '').trim()) payload.moodTag = affForm.moodTag.trim()
                    if (String(affForm.impression || '').trim()) payload.impression = affForm.impression.trim()
                    await api.learnPost('/affection', payload)
                    toast('已更新好感度档案', 'ok')
                    loadLearningAll()
                  }}>调整好感度</Button>
                </div>
                <div className="df-grid-3">
                  {affectionList.map((a, i) => (
                    <div
                      key={a.id || i}
                      className="df-list-item"
                      style={{ cursor: 'pointer' }}
                      title="点击带入上方表单微调"
                      onClick={() => setAffForm(f => ({
                        ...f,
                        userId: String(a.user_id || a.userId || ''),
                        userName: String(a.user_name || a.userName || ''),
                        score: Number(a.score ?? 50),
                        moodTag: '',
                        impression: '',
                      }))}
                    >
                      <div className="df-row-between">
                        <strong>{a.user_name || a.userName || a.user_id || a.userId}</strong>
                        <Badge tone="primary">{a.score ?? 0} 分</Badge>
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--df-text-muted)' }}>
                        {a.scope_id || 'global'} · {a.mood_tag || a.moodTag || '—'} · {a.impression || '暂无印象描述'}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {learnSub === 'preview' && (
              <div className="df-list" style={{ gap: 10 }}>
                <div className="df-row" style={{ gap: 6 }}>
                  <TextInput value={injectQuery} onChange={setInjectQuery} placeholder="输入一句模拟群聊/私聊消息，预览自学习注入效果..." style={{ flex: 1 }} />
                  <Button size="sm" variant="primary" onClick={async () => {
                    const r = await api.learnPost('/preview-injection', { query: injectQuery, scopeId: 'global', userId: ownerQq })
                    setInjectPreview(r)
                  }}>测试注入</Button>
                </div>
                {injectPreview && <pre className="df-pre">{injectPreview.promptBlock || JSON.stringify(injectPreview, null, 2)}</pre>}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* 5. Sub-engine & Main Store Memory/Learning Config */}
      {activeTab === 'config' && (
        <div className="df-grid-2">
          <Card
            title="五阶段长期记忆引擎配置（11 项）"
            desc="独立写入 PUT /api/memory/config"
            action={
              <Button
                size="sm"
                variant="primary"
                disabled={!memCfg}
                onClick={async () => {
                  const saved = await api.memPut('/config', memCfg)
                  setMemCfg(saved)
                  toast('五阶段记忆引擎配置已保存', 'ok')
                }}
              >
                <SaveIcon size={14} /> 保存记忆引擎配置
              </Button>
            }
          >
            {!memCfg ? <div style={{ color: 'var(--df-text-muted)' }}>加载中...</div> : (
              <div className="df-list" style={{ gap: 10 }}>
                <ToggleRow label="智能记忆引擎总开关" path="enabled" checked={memCfg.enabled !== false} onChange={v => setMemCfg(c => ({ ...c, enabled: v }))} />
                <div className="df-grid-2">
                  <Field label="记忆隔离作用域">
                    <Select value={memCfg.scopeMode || 'session'} onChange={v => setMemCfg(c => ({ ...c, scopeMode: v }))} options={[{ value: 'session', label: '按会话 (session)' }, { value: 'user', label: '按用户 (user)' }, { value: 'persona', label: '按角色全局 (persona)' }]} />
                  </Field>
                  <Field label="自动总结频率">
                    <Select value={memCfg.summaryFrequency || 'standard'} onChange={v => setMemCfg(c => ({ ...c, summaryFrequency: v }))} options={[{ value: 'lean', label: '省流 (16 轮)' }, { value: 'standard', label: '标准 (10 轮)' }, { value: 'dense', label: '高频 (6 轮)' }]} />
                  </Field>
                </div>
                <div className="df-toggle-list">
                  <ToggleRow label="16 维稳定人物断言提炼" path="enableAssertions" checked={memCfg.enableAssertions !== false} onChange={v => setMemCfg(c => ({ ...c, enableAssertions: v }))} />
                  <ToggleRow label="记忆提及反馈闭环 (M35)" path="enableReactionFeedback" checked={memCfg.enableReactionFeedback !== false} onChange={v => setMemCfg(c => ({ ...c, enableReactionFeedback: v }))} />
                  {[
                    ['enableGraphBoost', '知识图谱扩散加权', '实体关系一跳与 PPR 扩散联想'],
                    ['enableFrozenCore', '核心记忆 30 分钟前缀冻结', '稳住 Prompt Cache 命中率'],
                    ['enableCsls', 'CSLS 枢纽度去偏', '压制泛泛老印象霸榜'],
                    ['enableEvtGate', 'Gumbel EVT 统计噪声门控', '相关性不显著时拒绝硬塞旧记忆'],
                    ['enableRrf', '多路 RRF 融合排序', '语义、滑窗、权重与近期度融合'],
                    ['enableTimeIntent', '中文时间意图与阶梯退避', '识别「昨晚/上周」按时间窗精准检索'],
                  ].map(([k, lbl, desc]) => (
                    <ToggleRow
                      key={k}
                      path={`recall.${k}`}
                      label={lbl}
                      desc={desc}
                      checked={memCfg.recall?.[k] !== false}
                      onChange={v => setMemCfg(c => ({ ...c, recall: { ...(c.recall || {}), [k]: v } }))}
                    />
                  ))}
                </div>
              </div>
            )}
          </Card>

          <div className="df-list" style={{ gap: 14 }}>
            <Card
              title="自学习引擎 v2 配置（7 项开关 + 7 项阈值）"
              desc="提交 PUT /api/learning/config 时自动剥离 Provider 字段"
              action={
                <Button
                  size="sm"
                  variant="primary"
                  disabled={!learnCfg}
                  onClick={async () => {
                    const res = await api.learnPutConfig(learnCfg)
                    setLearnCfg(res.config || learnCfg)
                    toast('自学习 v2 配置已保存', 'ok')
                  }}
                >
                  <SaveIcon size={14} /> 保存自学习配置
                </Button>
              }
            >
              {!learnCfg ? <div style={{ color: 'var(--df-text-muted)' }}>加载中...</div> : (
                <div className="df-list" style={{ gap: 10 }}>
                  <div className="df-toggle-list">
                    {[
                      ['enabled', '自学习引擎总开关'],
                      ['jargonEnabled', '黑话挖掘与注入'],
                      ['styleEnabled', '表达风格与 Few-shot'],
                      ['personaEvolutionEnabled', '人格渐进演化'],
                      ['affectionEnabled', '多用户社交好感度'],
                      ['vectorRecallEnabled', '向量语义检索'],
                      ['autoApproveHighConfidence', '高置信度自动批准'],
                    ].map(([k, lbl]) => (
                      <ToggleRow
                        key={k}
                        path={k}
                        label={lbl}
                        checked={Boolean(learnCfg[k])}
                        onChange={v => setLearnCfg(c => ({ ...c, [k]: v }))}
                      />
                    ))}
                  </div>
                  <SliderField
                    label="自动批准置信度阈值"
                    min={0.5}
                    max={1}
                    step={0.01}
                    value={learnCfg.autoApproveThreshold ?? 0.88}
                    format={v => v.toFixed(2)}
                    onChange={v => setLearnCfg(c => ({ ...c, autoApproveThreshold: v }))}
                  />
                  <div className="df-grid-3">
                    <Field label="批次最少消息数"><NumberInput min={2} max={100} value={learnCfg.batchMinMessages ?? 10} onChange={v => setLearnCfg(c => ({ ...c, batchMinMessages: v }))} /></Field>
                    <Field label="黑话最少出现次"><NumberInput min={1} max={20} value={learnCfg.jargonMinOccurrences ?? 2} onChange={v => setLearnCfg(c => ({ ...c, jargonMinOccurrences: v }))} /></Field>
                    <Field label="挖掘周期(分钟)"><NumberInput min={5} max={240} value={learnCfg.batchIntervalMinutes ?? 20} onChange={v => setLearnCfg(c => ({ ...c, batchIntervalMinutes: v }))} /></Field>
                    <Field label="最多注入黑话"><NumberInput min={0} max={20} value={learnCfg.maxInjectedJargon ?? 4} onChange={v => setLearnCfg(c => ({ ...c, maxInjectedJargon: v }))} /></Field>
                    <Field label="最多注入表达"><NumberInput min={0} max={20} value={learnCfg.maxInjectedStyles ?? 3} onChange={v => setLearnCfg(c => ({ ...c, maxInjectedStyles: v }))} /></Field>
                    <Field label="最多人格补丁"><NumberInput min={0} max={20} value={learnCfg.maxInjectedPersonaPatches ?? 5} onChange={v => setLearnCfg(c => ({ ...c, maxInjectedPersonaPatches: v }))} /></Field>
                  </div>
                </div>
              )}
            </Card>

            <Card title="主存储记忆/学习桥接与抗洗脑参数">
              <div className="df-toggle-list">
                <ToggleRow label="主存储记忆总开关" path="memory.enabled" checked={getSetting('memory.enabled', true)} dirty={isDirty('memory.enabled')} onChange={v => setSetting('memory.enabled', v)} />
                <ToggleRow label="旧库兼容定时总结" path="memory.auto_summary_enabled" checked={getSetting('memory.auto_summary_enabled', true)} dirty={isDirty('memory.auto_summary_enabled')} onChange={v => setSetting('memory.auto_summary_enabled', v)} />
                <ToggleRow label="近 3 小时即时状态防遗忘 (M27)" path="memory.recent_fact_guard_enabled" checked={getSetting('memory.recent_fact_guard_enabled', true)} dirty={isDirty('memory.recent_fact_guard_enabled')} onChange={v => setSetting('memory.recent_fact_guard_enabled', v)} />
                <ToggleRow label="习惯小本本条件注入 (S42)" path="memory.habit_notebook_enabled" checked={getSetting('memory.habit_notebook_enabled', true)} dirty={isDirty('memory.habit_notebook_enabled')} onChange={v => setSetting('memory.habit_notebook_enabled', v)} />
                <ToggleRow label="主存储学习总开关" path="learning.enabled" checked={getSetting('learning.enabled', true)} dirty={isDirty('learning.enabled')} onChange={v => setSetting('learning.enabled', v)} />
                <ToggleRow label="自动采纳高置信度表达/黑话" path="learning.auto_adopt_enabled" checked={getSetting('learning.auto_adopt_enabled', true)} dirty={isDirty('learning.auto_adopt_enabled')} onChange={v => setSetting('learning.auto_adopt_enabled', v)} />
                <ToggleRow label="抗洗脑人格演变门槛 (S41)" path="learning.anti_brainwash_enabled" checked={getSetting('learning.anti_brainwash_enabled', true)} dirty={isDirty('learning.anti_brainwash_enabled')} onChange={v => setSetting('learning.anti_brainwash_enabled', v)} />
              </div>
              <div className="df-grid-2">
                <Field label="记忆总结模型来源" dirty={isDirty('memory.summary_source')}>
                  <Select value={getSetting('memory.summary_source', 'custom')} onChange={v => setSetting('memory.summary_source', v)} options={[{ value: 'custom', label: '自定义 / 云端' }, { value: 'host', label: 'DSH 宿主模型' }]} />
                </Field>
                <Field label="自学习总结模型来源" dirty={isDirty('learning.summary_source')}>
                  <Select value={getSetting('learning.summary_source', 'custom')} onChange={v => setSetting('learning.summary_source', v)} options={[{ value: 'custom', label: '自定义 / 云端' }, { value: 'host', label: 'DSH 宿主模型' }]} />
                </Field>
                <Field label="抗洗脑最少独立经历次数 (1..10)" dirty={isDirty('learning.anti_brainwash_min_occurrences')}>
                  <NumberInput min={1} max={10} value={getSetting('learning.anti_brainwash_min_occurrences', 3)} onChange={v => setSetting('learning.anti_brainwash_min_occurrences', v)} />
                </Field>
                <Field label="抗洗脑最少跨越天数 (1..180)" dirty={isDirty('learning.anti_brainwash_min_days')}>
                  <NumberInput min={1} max={180} value={getSetting('learning.anti_brainwash_min_days', 30)} onChange={v => setSetting('learning.anti_brainwash_min_days', v)} />
                </Field>
              </div>
            </Card>
          </div>
        </div>
      )}
    </div>
  )
}
