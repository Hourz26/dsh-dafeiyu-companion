import React, { useEffect, useState } from 'react'
import { useApp } from '../context/AppContext.jsx'
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  NumberInput,
  Select,
  SliderField,
  Tabs,
  TagListInput,
  TextArea,
  TextInput,
  ToggleRow,
} from '../components/Primitives.jsx'
import { DownloadIcon, PlayIcon, PlusIcon, RefreshIcon, SaveIcon, TrashIcon, UploadIcon } from '../components/Icons.jsx'
import { formatTime } from '../lib/settings-utils.js'

const SCENES = [
  { value: 'all', label: '全场景' },
  { value: 'private', label: '私聊' },
  { value: 'group', label: '群聊' },
  { value: 'tieba', label: '贴吧' },
  { value: 'bilibili', label: 'B站' },
]

export function PersonaPage() {
  const {
    snapshot,
    nav,
    navigate,
    profileVersion,
    activeProfileId,
    switchProfile,
    setCardModalOpen,
    getSetting,
    setSetting,
    isDirty,
    api,
    toast,
    runAction,
    refreshSnapshot,
  } = useApp()

  const activeTab = nav.tab || 'tavern'

  // --- Tavern State ---
  const [tavern, setTavern] = useState(null)
  const [tavernSummaries, setTavernSummaries] = useState({})
  const [tavernPreviewScene, setTavernPreviewScene] = useState('private')
  const [tavernPreviewQuery, setTavernPreviewQuery] = useState('')
  const [tavernCompiled, setTavernCompiled] = useState(null)
  const [tavernImportText, setTavernImportText] = useState('')
  const [tavernBusy, setTavernBusy] = useState(false)

  // --- Persona Lab State ---
  const [labMeta, setLabMeta] = useState(null)
  const [labPersona, setLabPersona] = useState('')
  const [labRoleName, setLabRoleName] = useState('')
  const [labScene, setLabScene] = useState('private')
  const [labQuery, setLabQuery] = useState('晚上好呀，今天累不累？')
  const [labPromptPreview, setLabPromptPreview] = useState(null)
  const [labChatInput, setLabChatInput] = useState('')
  const [labMessages, setLabMessages] = useState([])
  const [labEvalRes, setLabEvalRes] = useState(null)
  const [labBusy, setLabBusy] = useState('')

  // --- Soul / Owner Profile / Core Memory ---
  const ownerQq = getSetting('onebot.owner_qq', '')
  const ownerProf = (snapshot?.profiles || []).find(p => String(p.target_qq) === String(ownerQq)) || {}
  const [profForm, setProfForm] = useState({
    target_qq: ownerQq,
    preferred_call: ownerProf.preferred_call || '',
    relationship: ownerProf.relationship || '',
    weight: ownerProf.weight ?? 100,
    notes: ownerProf.notes || '',
  })
  const [coreLabel, setCoreLabel] = useState('')
  const [coreContent, setCoreContent] = useState('')

  // --- Habits / Anti-Brainwash / People Align ---
  const [habits, setHabits] = useState([])
  const [habitForm, setHabitForm] = useState({ subject: '主人', relation: '', condition: '', counterexample: '' })
  const [antiBw, setAntiBw] = useState([])
  const [alignA, setAlignA] = useState('')
  const [alignB, setAlignB] = useState('')
  const [alignReason, setAlignReason] = useState('')

  // --- Multi-card routing & edit ---
  const cards = snapshot?.character_cards || {}
  const profiles = Array.isArray(cards.profiles) ? cards.profiles : []
  const resolveRouting = sr => ({
    enabled: Boolean(sr?.enabled),
    qq_private: sr?.qq_private || 'default',
    qq_group: sr?.qq_group || 'default',
    wechat: sr?.wechat || 'default',
    tieba: sr?.tieba || 'default',
    bilibili: sr?.bilibili || 'default',
  })
  const [routing, setRouting] = useState(() => resolveRouting(cards.scene_routing || cards.routing))
  const [editCardId, setEditCardId] = useState('')
  const [editCardForm, setEditCardForm] = useState({ name: '', avatar_emoji: '🐳', tagline: '', sync_role_name: true })

  useEffect(() => {
    setRouting(resolveRouting(cards.scene_routing || cards.routing))
  }, [snapshot?.character_cards])

  useEffect(() => {
    const p = (snapshot?.profiles || []).find(x => String(x.target_qq) === String(ownerQq)) || {}
    setProfForm({
      target_qq: ownerQq,
      preferred_call: p.preferred_call || '',
      relationship: p.relationship || '',
      weight: p.weight ?? 100,
      notes: p.notes || '',
    })
  }, [ownerQq, snapshot?.profiles])

  // Load Tavern when tab active or profile switched
  useEffect(() => {
    if (activeTab !== 'tavern') return
    let cancelled = false
    api.v1Get('/tavern/state').then(res => {
      if (cancelled) return
      setTavern(res.tavern || null)
      setTavernSummaries(res.summaries || {})
    }).catch(err => {
      if (!cancelled && err?.name !== 'AbortError') toast(err.message, 'err')
    })
    return () => { cancelled = true }
  }, [activeTab, profileVersion, api, toast])

  // Load Lab meta
  useEffect(() => {
    if (activeTab !== 'lab') return
    let cancelled = false
    api.v1Get('/persona-lab/meta').then(res => {
      if (cancelled) return
      setLabMeta(res)
      setLabPersona(res.current_persona || '')
      setLabRoleName(res.current_role_name || '')
      setLabMessages([])
      setLabEvalRes(null)
      setLabPromptPreview(null)
    }).catch(err => {
      if (!cancelled && err?.name !== 'AbortError') toast(err.message, 'err')
    })
    return () => { cancelled = true }
  }, [activeTab, profileVersion, api, toast])

  // Load Habits & Anti-Brainwash
  useEffect(() => {
    if (activeTab !== 'habits') return
    let cancelled = false
    Promise.all([
      api.v1Get('/habits/list').catch(() => ({ items: [] })),
      api.v1Get('/persona/anti-brainwash').catch(() => ({ items: [] })),
    ]).then(([h, ab]) => {
      if (cancelled) return
      setHabits(h.items || [])
      setAntiBw(ab.items || [])
    })
    return () => { cancelled = true }
  }, [activeTab, profileVersion, api])

  const activePreset = tavern?.presets?.find(p => p.id === tavern.active_preset_id) || tavern?.presets?.[0] || null

  const updateActivePresetBlocks = updater => {
    if (!tavern || !activePreset) return
    setTavern(prev => ({
      ...prev,
      presets: prev.presets.map(p => (p.id === activePreset.id ? { ...p, blocks: updater(p.blocks || []) } : p)),
    }))
  }

  const moveBlock = (idx, dir) => {
    updateActivePresetBlocks(blocks => {
      const next = [...blocks]
      const target = idx + dir
      if (target < 0 || target >= next.length) return next
      const [item] = next.splice(idx, 1)
      next.splice(target, 0, item)
      return next.map((b, i) => ({ ...b, order: i }))
    })
  }

  const toggleBlockScene = (idx, sc) => {
    updateActivePresetBlocks(blocks => blocks.map((b, i) => {
      if (i !== idx) return b
      const cur = Array.isArray(b.scenes) ? b.scenes : ['all']
      if (sc === 'all') return { ...b, scenes: ['all'] }
      const withoutAll = cur.filter(x => x !== 'all')
      const next = withoutAll.includes(sc) ? withoutAll.filter(x => x !== sc) : [...withoutAll, sc]
      return { ...b, scenes: next.length ? next : ['all'] }
    }))
  }

  const peopleAlign = snapshot?.people_align || { stats: {}, pending: [], links: [] }

  return (
    <div className="df-list" style={{ gap: 16 }}>
      <Tabs
        active={activeTab}
        onChange={t => navigate('persona', t)}
        tabs={[
          { id: 'tavern', label: '酒馆模块化人格' },
          { id: 'lab', label: '人设实验室' },
          { id: 'soul', label: '灵魂档案与作息画像' },
          { id: 'habits', label: '习惯本 · 抗洗脑 · 认人', badge: peopleAlign.pending?.length || 0 },
          { id: 'cards', label: '多角色卡与场景分流', badge: profiles.length },
        ]}
      />

      {/* 1. Tavern Modular Persona */}
      {activeTab === 'tavern' && (
        <div className="df-list" style={{ gap: 14 }}>
          <Card
            title="酒馆（SillyTavern）模块化人格编辑器"
            desc="通过提示词积木与世界书精细控制各场景人格（保存自动备份，严禁在主设置覆盖 persona）"
            action={
              <div className="df-row" style={{ gap: 6 }}>
                <Button
                  size="sm"
                  onClick={async () => {
                    try {
                      const res = await api.v1Get('/tavern/export-card')
                      const blob = new Blob([JSON.stringify(res.card, null, 2)], { type: 'application/json' })
                      const url = URL.createObjectURL(blob)
                      const a = document.createElement('a')
                      a.href = url
                      a.download = `${getSetting('role_name', 'dafeiyu')}-card-v2.json`
                      a.click()
                      URL.revokeObjectURL(url)
                      toast('已导出 SillyTavern V2 角色卡 JSON', 'ok')
                    } catch (err) { toast(err.message, 'err') }
                  }}
                >
                  <DownloadIcon size={14} /> 导出 V2 卡
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={tavernBusy || !tavern}
                  onClick={async () => {
                    setTavernBusy(true)
                    try {
                      const res = await api.v1Post('/tavern/save', { tavern, save_backup: true })
                      setTavern(res.tavern || tavern)
                      toast('酒馆人格与世界书已保存（已自动备份）', 'ok')
                    } catch (err) { toast(err.message, 'err') }
                    finally { setTavernBusy(false) }
                  }}
                >
                  <SaveIcon size={14} /> {tavernBusy ? '保存中...' : '保存酒馆人格'}
                </Button>
              </div>
            }
          >
            {!tavern ? (
              <div style={{ color: 'var(--df-text-muted)' }}>正在加载酒馆人格状态...</div>
            ) : (
              <>
                <div className="df-grid-3">
                  <ToggleRow
                    label="启用酒馆模块化人格"
                    path="tavern.enabled"
                    desc="关闭回退纯文本兼容模式"
                    checked={tavern.enabled !== false}
                    onChange={v => setTavern(t => ({ ...t, enabled: v }))}
                  />
                  <Field label="当前激活预设">
                    <Select
                      value={tavern.active_preset_id || ''}
                      onChange={v => setTavern(t => ({ ...t, active_preset_id: v }))}
                      options={(tavern.presets || []).map(p => ({ value: p.id, label: p.name || p.id }))}
                    />
                  </Field>
                  <Field label="世界书注入字数预算" hint="默认 600">
                    <NumberInput
                      min={100}
                      max={4000}
                      value={tavern.lorebook_budget ?? 600}
                      onChange={v => setTavern(t => ({ ...t, lorebook_budget: v }))}
                    />
                  </Field>
                </div>

                <div className="df-row" style={{ gap: 8 }}>
                  {['private', 'group', 'tieba', 'bilibili'].map(sc => {
                    const info = tavernSummaries[sc]
                    return (
                      <Badge key={sc} tone="teal">
                        {sc}: {info ? `${info.blocks} 积木 / ${info.chars} 字` : '—'}
                      </Badge>
                    )
                  })}
                </div>
              </>
            )}
          </Card>

          {tavern && activePreset && (
            <div className="df-grid-2">
              <Card
                title={`提示词积木（${(activePreset.blocks || []).length}）`}
                desc="支持上下排序、逐块开关、位置切换与分场景生效"
                action={
                  <Button
                    size="sm"
                    variant="teal"
                    onClick={() => updateActivePresetBlocks(blocks => [
                      ...blocks,
                      {
                        id: `blk_${Date.now()}`,
                        title: '新提示词积木',
                        content: '',
                        enabled: true,
                        position: 'system',
                        scenes: ['all'],
                        order: blocks.length,
                      },
                    ])}
                  >
                    <PlusIcon size={13} /> 新增积木
                  </Button>
                }
              >
                <div className="df-list" style={{ maxHeight: 540, overflowY: 'auto' }}>
                  {(activePreset.blocks || []).map((blk, idx) => (
                    <div key={blk.id || idx} className="df-list-item" style={{ gap: 8 }}>
                      <div className="df-row-between">
                        <div className="df-row" style={{ gap: 6, flex: 1 }}>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={blk.enabled !== false}
                            className="df-switch"
                            onClick={() => updateActivePresetBlocks(arr => arr.map((b, i) => i === idx ? { ...b, enabled: !(b.enabled !== false) } : b))}
                          >
                            <span className="df-switch-thumb" />
                          </button>
                          <TextInput
                            value={blk.title || ''}
                            onChange={v => updateActivePresetBlocks(arr => arr.map((b, i) => i === idx ? { ...b, title: v } : b))}
                            style={{ flex: 1, padding: '5px 8px' }}
                          />
                        </div>
                        <div className="df-row" style={{ gap: 4 }}>
                          <Select
                            value={blk.position || 'system'}
                            onChange={v => updateActivePresetBlocks(arr => arr.map((b, i) => i === idx ? { ...b, position: v } : b))}
                            style={{ width: 108, padding: '4px 6px', fontSize: 12 }}
                            options={[
                              { value: 'system', label: '前置 System' },
                              { value: 'post_history', label: '后置锚点' },
                            ]}
                          />
                          <Button size="sm" onClick={() => moveBlock(idx, -1)} disabled={idx === 0}>↑</Button>
                          <Button size="sm" onClick={() => moveBlock(idx, 1)} disabled={idx === activePreset.blocks.length - 1}>↓</Button>
                          <Button size="sm" variant="danger" onClick={() => updateActivePresetBlocks(arr => arr.filter((_, i) => i !== idx))}>
                            <TrashIcon size={13} />
                          </Button>
                        </div>
                      </div>
                      <div className="df-row" style={{ gap: 4 }}>
                        {SCENES.map(sc => {
                          const on = (blk.scenes || ['all']).includes(sc.value)
                          return (
                            <Button
                              key={sc.value}
                              size="sm"
                              variant={on ? 'primary' : 'default'}
                              onClick={() => toggleBlockScene(idx, sc.value)}
                            >
                              {sc.label}
                            </Button>
                          )
                        })}
                      </div>
                      <TextArea
                        rows={3}
                        value={blk.content || ''}
                        onChange={v => updateActivePresetBlocks(arr => arr.map((b, i) => i === idx ? { ...b, content: v } : b))}
                      />
                    </div>
                  ))}
                </div>
              </Card>

              <div className="df-list" style={{ gap: 14 }}>
                <Card
                  title={`世界书词条（${(tavern.lorebook || []).length}）`}
                  desc="支持关键词 / 正则触发与每轮常驻注入"
                  action={
                    <Button
                      size="sm"
                      variant="teal"
                      onClick={() => setTavern(t => ({
                        ...t,
                        lorebook: [
                          ...(t.lorebook || []),
                          { id: `lore_${Date.now()}`, title: '新世界书词条', keys: [], constant: false, enabled: true, priority: 10, content: '' },
                        ],
                      }))}
                    >
                      <PlusIcon size={13} /> 新增词条
                    </Button>
                  }
                >
                  <div className="df-list" style={{ maxHeight: 320, overflowY: 'auto' }}>
                    {(tavern.lorebook || []).length === 0 ? (
                      <EmptyState title="暂无世界书词条" desc="添加关键词触发设定或常驻背景" />
                    ) : (
                      (tavern.lorebook || []).map((entry, idx) => (
                        <div key={entry.id || idx} className="df-list-item" style={{ gap: 8 }}>
                          <div className="df-row-between">
                            <div className="df-row" style={{ gap: 6, flex: 1 }}>
                              <button
                                type="button"
                                role="switch"
                                aria-checked={entry.enabled !== false}
                                className="df-switch"
                                onClick={() => setTavern(t => ({ ...t, lorebook: t.lorebook.map((e, i) => i === idx ? { ...e, enabled: !(e.enabled !== false) } : e) }))}
                              >
                                <span className="df-switch-thumb" />
                              </button>
                              <TextInput
                                value={entry.title || ''}
                                onChange={v => setTavern(t => ({ ...t, lorebook: t.lorebook.map((e, i) => i === idx ? { ...e, title: v } : e) }))}
                                style={{ flex: 1, padding: '5px 8px' }}
                              />
                            </div>
                            <div className="df-row" style={{ gap: 6 }}>
                              <Button
                                size="sm"
                                variant={entry.constant ? 'primary' : 'default'}
                                onClick={() => setTavern(t => ({ ...t, lorebook: t.lorebook.map((e, i) => i === idx ? { ...e, constant: !e.constant } : e) }))}
                              >
                                {entry.constant ? '常驻' : '触发'}
                              </Button>
                              <NumberInput
                                value={entry.priority ?? 10}
                                onChange={v => setTavern(t => ({ ...t, lorebook: t.lorebook.map((e, i) => i === idx ? { ...e, priority: v } : e) }))}
                                style={{ width: 64, padding: '4px 6px' }}
                                aria-label="优先级"
                              />
                              <Button
                                size="sm"
                                variant="danger"
                                onClick={() => setTavern(t => ({ ...t, lorebook: t.lorebook.filter((_, i) => i !== idx) }))}
                              >
                                <TrashIcon size={13} />
                              </Button>
                            </div>
                          </div>
                          {!entry.constant && (
                            <TagListInput
                              value={entry.keys || []}
                              onChange={v => setTavern(t => ({ ...t, lorebook: t.lorebook.map((e, i) => i === idx ? { ...e, keys: v } : e) }))}
                              placeholder="触发关键词（回车添加，正则请写成 /pattern/i）"
                            />
                          )}
                          <TextArea
                            rows={2}
                            value={entry.content || ''}
                            onChange={v => setTavern(t => ({ ...t, lorebook: t.lorebook.map((e, i) => i === idx ? { ...e, content: v } : e) }))}
                          />
                        </div>
                      ))
                    )}
                  </div>
                </Card>

                <Card title="实时编译预览 & 导入 ST V2 角色卡">
                  <div className="df-row" style={{ gap: 6 }}>
                    <Select value={tavernPreviewScene} onChange={setTavernPreviewScene} style={{ width: 110 }} options={SCENES.filter(s => s.value !== 'all')} />
                    <TextInput value={tavernPreviewQuery} onChange={setTavernPreviewQuery} placeholder="模拟用户消息（测试世界书触发）..." style={{ flex: 1 }} />
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={async () => {
                        try {
                          const res = await api.v1Post('/tavern/preview', { scene: tavernPreviewScene, query: tavernPreviewQuery, tavern })
                          setTavernCompiled(res.compiled)
                        } catch (err) { toast(err.message, 'err') }
                      }}
                    >
                      编译预览
                    </Button>
                  </div>
                  {tavernCompiled && (
                    <pre className="df-pre">
                      {`[命中积木 ${tavernCompiled.activeBlockCount || 0} / 总字数 ${tavernCompiled.totalChars || 0}]\n\n${tavernCompiled.systemPrompt || tavernCompiled.prompt || JSON.stringify(tavernCompiled, null, 2)}`}
                    </pre>
                  )}
                  <div style={{ borderTop: '1px solid var(--df-border)', paddingTop: 10 }}>
                    <Field label="导入 SillyTavern V2 角色卡 JSON">
                      <TextArea rows={2} mono value={tavernImportText} onChange={setTavernImportText} placeholder="粘贴角色卡 JSON 内容..." />
                    </Field>
                    <div className="df-row" style={{ marginTop: 8 }}>
                      <Button
                        size="sm"
                        variant="teal"
                        onClick={async () => {
                          if (!tavernImportText.trim()) return toast('请粘贴角色卡 JSON', 'err')
                          try {
                            const parsed = JSON.parse(tavernImportText)
                            const res = await api.v1Post('/tavern/import-card', { card: parsed, activate: true })
                            setTavern(res.tavern)
                            setTavernImportText('')
                            toast(`已导入角色卡并合并 ${res.imported_lore_count || 0} 条世界书`, 'ok')
                          } catch (err) { toast(`导入失败：${err.message}`, 'err') }
                        }}
                      >
                        <UploadIcon size={13} /> 导入并激活
                      </Button>
                    </div>
                  </div>
                </Card>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 2. Persona Lab */}
      {activeTab === 'lab' && (
        <div className="df-grid-2">
          <Card
            title="人设实验室 · 候选人格与快照回滚"
            desc="免污染沙盒试聊、Prompt 透视、A/B 对照评测与一键安全应用"
            action={
              <div className="df-row" style={{ gap: 6 }}>
                <Button size="sm" onClick={() => labMeta?.candidate_template && setLabPersona(labMeta.candidate_template)}>
                  载入自然模板
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={labBusy === 'apply'}
                  onClick={async () => {
                    setLabBusy('apply')
                    try {
                      const res = await api.v1Post('/persona-lab/apply', { persona: labPersona, role_name: labRoleName })
                      setLabMeta(m => ({
                        ...(m || {}),
                        current_persona: labPersona,
                        current_role_name: labRoleName,
                        backups: res.backups || m?.backups || [],
                      }))
                      toast('新人设已应用（旧人设已自动快照备份）', 'ok')
                      await refreshSnapshot({ silent: true, resetDirty: false })
                    } catch (err) { toast(err.message, 'err') }
                    finally { setLabBusy('') }
                  }}
                >
                  应用新人设
                </Button>
              </div>
            }
          >
            <div className="df-grid-2">
              <Field label="试测角色名">
                <TextInput value={labRoleName} onChange={setLabRoleName} />
              </Field>
              <Field label="试测场景">
                <Select value={labScene} onChange={setLabScene} options={SCENES.filter(s => s.value !== 'all' && s.value !== 'bilibili')} />
              </Field>
            </div>
            <Field label="候选人格正文（仅作用于实验室，点击「应用新人设」才写入正式生效）">
              <TextArea rows={10} value={labPersona} onChange={setLabPersona} />
            </Field>
            <div className="df-row" style={{ gap: 8 }}>
              <TextInput value={labQuery} onChange={setLabQuery} placeholder="透视时的模拟输入..." style={{ flex: 1 }} />
              <Button
                size="sm"
                disabled={labBusy === 'preview'}
                onClick={async () => {
                  setLabBusy('preview')
                  try {
                    const res = await api.v1Post('/persona-lab/preview', { persona: labPersona, role_name: labRoleName, scene: labScene, query: labQuery })
                    setLabPromptPreview(res)
                  } catch (err) { toast(err.message, 'err') }
                  finally { setLabBusy('') }
                }}
              >
                透视完整 Prompt
              </Button>
              <Button
                size="sm"
                variant="teal"
                disabled={labBusy === 'eval'}
                onClick={async () => {
                  setLabBusy('eval')
                  try {
                    const res = await api.v1Post('/persona-lab/eval', {
                      persona_a: labMeta?.current_persona || '',
                      persona_b: labPersona,
                      role_name: labRoleName,
                      use_judge: true,
                    })
                    setLabEvalRes(res)
                    toast('A/B 评测已完成', 'ok')
                  } catch (err) { toast(err.message, 'err') }
                  finally { setLabBusy('') }
                }}
              >
                <PlayIcon size={13} /> {labBusy === 'eval' ? 'A/B 评测中...' : '运行 A/B 评测'}
              </Button>
            </div>

            <div style={{ borderTop: '1px solid var(--df-border)', paddingTop: 10 }}>
              <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 6 }}>
                人设快照备份（{(labMeta?.backups || []).length}）
              </div>
              <div className="df-list" style={{ maxHeight: 160, overflowY: 'auto' }}>
                {(labMeta?.backups || []).map(b => (
                  <div key={b.id} className="df-list-item">
                    <div className="df-row-between">
                      <div>
                        <strong style={{ fontSize: 12.5 }}>{b.label || b.reason || b.id}</strong>
                        <div style={{ fontSize: 11, color: 'var(--df-text-subtle)' }}>{formatTime(b.created_at)}</div>
                      </div>
                      <Button
                        size="sm"
                        onClick={async () => {
                          const res = await runAction('已回滚至该人设快照', () => api.v1Post('/persona-lab/restore', { id: b.id }))
                          const nextPersona = res?.settings?.persona ?? res?.restored?.persona
                          const nextRole = res?.settings?.role_name ?? res?.restored?.role_name
                          if (nextPersona !== undefined) setLabPersona(nextPersona)
                          if (nextRole !== undefined) setLabRoleName(nextRole)
                          setLabMeta(m => ({
                            ...(m || {}),
                            ...(nextPersona !== undefined ? { current_persona: nextPersona } : {}),
                            ...(nextRole !== undefined ? { current_role_name: nextRole } : {}),
                            backups: res?.backups || m?.backups || [],
                          }))
                        }}
                      >
                        恢复快照
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </Card>

          <div className="df-list" style={{ gap: 14 }}>
            <Card
              title="免污染沙盒试聊"
              desc="不写入记忆库与真实聊天记录，随时验证语气"
              action={<Button size="sm" onClick={() => setLabMessages([])}>清空对话</Button>}
            >
              <div className="df-list" style={{ minHeight: 180, maxHeight: 280, overflowY: 'auto' }}>
                {labMessages.length === 0 ? (
                  <EmptyState title="输入一句话试试新人设的语气吧" />
                ) : (
                  labMessages.map((m, i) => (
                    <div
                      key={i}
                      className="df-list-item"
                      style={{
                        background: m.role === 'user' ? 'var(--df-primary-soft)' : 'var(--df-surface-muted)',
                      }}
                    >
                      <strong style={{ fontSize: 11.5, color: 'var(--df-text-muted)' }}>{m.role === 'user' ? '主人' : (labRoleName || '候选人格')}</strong>
                      <div style={{ whiteSpace: 'pre-wrap' }}>{m.content}</div>
                    </div>
                  ))
                )}
              </div>
              <div className="df-row" style={{ gap: 6 }}>
                <TextInput
                  value={labChatInput}
                  onChange={setLabChatInput}
                  placeholder="输入测试消息..."
                  style={{ flex: 1 }}
                  onKeyDown={e => { if (e.key === 'Enter') document.getElementById('df-lab-send-btn')?.click() }}
                />
                <Button
                  id="df-lab-send-btn"
                  size="sm"
                  variant="primary"
                  disabled={labBusy === 'chat'}
                  onClick={async () => {
                    if (!labChatInput.trim()) return
                    const nextMsgs = [...labMessages, { role: 'user', content: labChatInput.trim() }]
                    setLabMessages(nextMsgs)
                    setLabChatInput('')
                    setLabBusy('chat')
                    try {
                      const res = await api.v1Post('/persona-lab/chat', {
                        persona: labPersona,
                        role_name: labRoleName,
                        scene: labScene,
                        messages: nextMsgs,
                      })
                      setLabMessages(cur => [...cur, { role: 'assistant', content: res.reply || res.text || JSON.stringify(res) }])
                    } catch (err) { toast(err.message, 'err') }
                    finally { setLabBusy('') }
                  }}
                >
                  {labBusy === 'chat' ? '生成中...' : '发送'}
                </Button>
              </div>
            </Card>

            {labPromptPreview && (
              <Card title={`完整 Prompt 透视结果${labPromptPreview.total_chars ? `（共 ${labPromptPreview.total_chars} 字）` : ''}`}>
                <pre className="df-pre">{labPromptPreview.full_system_prompt || labPromptPreview.fullPrompt || labPromptPreview.systemPrompt || JSON.stringify(labPromptPreview, null, 2)}</pre>
              </Card>
            )}

            {labEvalRes && (
              <Card title="A/B 对照评测报告">
                <pre className="df-pre">{JSON.stringify(labEvalRes, null, 2)}</pre>
              </Card>
            )}
          </div>
        </div>
      )}

      {/* 3. Soul Profile, Life Schedule, Owner Profile & Core Memory */}
      {activeTab === 'soul' && (
        <div className="df-grid-2">
          <div className="df-list" style={{ gap: 14 }}>
            <Card title="灵魂程序化行为档案（P40）" desc="6 维白盒滑杆调制概率与节律，零数值进 Prompt">
              <Field label="角色显示名" dirty={isDirty('role_name')}>
                <TextInput value={getSetting('role_name', '小鲸鱼')} onChange={v => setSetting('role_name', v)} />
              </Field>
              <ToggleRow
                label="启用灵魂程序化行为档案"
                path="soul_profile.enabled"
                checked={getSetting('soul_profile.enabled', true)}
                dirty={isDirty('soul_profile.enabled')}
                onChange={v => setSetting('soul_profile.enabled', v)}
              />
              {[
                ['soul_profile.curiosity_rate', '好奇与探索欲', 0.45],
                ['soul_profile.night_owl_level', '夜猫子系数', 0.35],
                ['soul_profile.poke_back_bias', '回戳积极度', 0.45],
                ['soul_profile.chattiness', '群聊活跃度', 0.55],
                ['soul_profile.tease_playfulness', '群聊玩心 / 接梗倾向', 0.50],
                ['soul_profile.sticker_affinity', '表情包亲和度', 0.45],
              ].map(([p, lbl, def]) => (
                <SliderField
                  key={p}
                  label={lbl}
                  value={getSetting(p, def)}
                  dirty={isDirty(p)}
                  min={0}
                  max={1}
                  step={0.01}
                  format={v => `${Math.round(v * 100)}%`}
                  onChange={v => setSetting(p, v)}
                />
              ))}
            </Card>

            <Card title="生活作息与节律开关（9 项）">
              <div className="df-toggle-list">
                {[
                  ['life.nap_enabled', '午休小憩窗口', '每日午休时段进入小憩状态'],
                  ['life.auto_schedule_enabled', '每日自动生成节目单', '早晨自动规划当日作息与小活动'],
                  ['life.auto_diary_enabled', '自动晚安日记', '每日睡前自动写日记'],
                  ['life.auto_dream_enabled', '自动清晨梦境', '醒来自动生成梦境随记'],
                  ['life.sleep_rest_gate_enabled', '睡眠回复闸门', 'P3 睡着时非急事延后或带困意轻答，硬危机 100% 穿透'],
                  ['life.busy_reply_gate_enabled', '忙碌回复闸门', 'P5 忙碌时段简短先应一声，硬危机 100% 穿透'],
                  ['life.cn_holiday_sync_enabled', '中国法定节假日联动', 'P6 自动识别节假日与调休工作日'],
                  ['life.bookshelf_enabled', '自主书架与遗忘回忆', 'P11 阅读书架与艾宾浩斯遗忘曲线回忆'],
                  ['life.growth_tree_enabled', '长期成长技能树', 'P10 纯程序统计成长经验，零数值进 Prompt'],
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
              <div className="df-grid-3" style={{ marginTop: 6 }}>
                <Field label="所在城市名" dirty={isDirty('life.city')}>
                  <TextInput value={getSetting('life.city', '北京')} onChange={v => setSetting('life.city', v)} />
                </Field>
                <Field label="和风城市编码" dirty={isDirty('life.location')}>
                  <TextInput mono value={getSetting('life.location', '101010100')} onChange={v => setSetting('life.location', v)} />
                </Field>
                <Field label="起床缓冲（分钟）" dirty={isDirty('life.wakeup_grace_minutes')}>
                  <NumberInput min={0} max={180} value={getSetting('life.wakeup_grace_minutes', 30)} onChange={v => setSetting('life.wakeup_grace_minutes', v)} />
                </Field>
                <Field label="睡觉小时 (0..23)" dirty={isDirty('life.sleep_hour')}>
                  <NumberInput min={0} max={23} value={getSetting('life.sleep_hour', 23)} onChange={v => setSetting('life.sleep_hour', v)} />
                </Field>
                <Field label="起床小时 (0..23)" dirty={isDirty('life.wake_hour')}>
                  <NumberInput min={0} max={23} value={getSetting('life.wake_hour', 8)} onChange={v => setSetting('life.wake_hour', v)} />
                </Field>
                <Field label="午休起/止小时" dirty={isDirty('life.nap_start_hour') || isDirty('life.nap_end_hour')}>
                  <div className="df-row" style={{ gap: 4, flexWrap: 'nowrap' }}>
                    <NumberInput min={0} max={23} value={getSetting('life.nap_start_hour', 13)} onChange={v => setSetting('life.nap_start_hour', v)} />
                    <NumberInput min={0} max={23} value={getSetting('life.nap_end_hour', 14)} onChange={v => setSetting('life.nap_end_hour', v)} />
                  </div>
                </Field>
                <Field label="免打扰起/止小时" dirty={isDirty('life.quiet_start_hour') || isDirty('life.quiet_end_hour')}>
                  <div className="df-row" style={{ gap: 4, flexWrap: 'nowrap' }}>
                    <NumberInput min={0} max={23} value={getSetting('life.quiet_start_hour', 1)} onChange={v => setSetting('life.quiet_start_hour', v)} />
                    <NumberInput min={0} max={23} value={getSetting('life.quiet_end_hour', 8)} onChange={v => setSetting('life.quiet_end_hour', v)} />
                  </div>
                </Field>
                <Field label="精力每小时消耗" dirty={isDirty('life.energy_decay_per_hour')}>
                  <NumberInput step={0.5} min={0.5} max={20} value={getSetting('life.energy_decay_per_hour', 2.5)} onChange={v => setSetting('life.energy_decay_per_hour', v)} />
                </Field>
                <Field label="睡眠每小时恢复" dirty={isDirty('life.energy_recover_sleep_per_hour')}>
                  <NumberInput step={0.5} min={1} max={30} value={getSetting('life.energy_recover_sleep_per_hour', 11)} onChange={v => setSetting('life.energy_recover_sleep_per_hour', v)} />
                </Field>
              </div>
            </Card>
          </div>

          <div className="df-list" style={{ gap: 14 }}>
            <Card
              title="主人关系画像"
              action={
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => runAction('主人关系画像已更新', () => api.v1Post('/profile', profForm))}
                >
                  保存画像
                </Button>
              }
            >
              <div className="df-grid-2">
                <Field label="目标 QQ 号">
                  <TextInput mono value={profForm.target_qq} onChange={v => setProfForm(f => ({ ...f, target_qq: v }))} />
                </Field>
                <Field label="亲密称呼">
                  <TextInput value={profForm.preferred_call} onChange={v => setProfForm(f => ({ ...f, preferred_call: v }))} placeholder="主人 / 老大" />
                </Field>
                <Field label="关系定位">
                  <TextInput value={profForm.relationship} onChange={v => setProfForm(f => ({ ...f, relationship: v }))} placeholder="最信任的主人" />
                </Field>
                <Field label="重要权重">
                  <NumberInput min={0} max={100} value={profForm.weight} onChange={v => setProfForm(f => ({ ...f, weight: v }))} />
                </Field>
              </div>
              <Field label="备注与偏好">
                <TextArea rows={3} value={profForm.notes} onChange={v => setProfForm(f => ({ ...f, notes: v }))} />
              </Field>
            </Card>

            <Card title={`核心钉选记忆（${(snapshot?.core_memory || []).length}）`} desc="写入后同步进入五阶段记忆 Pinned 永不衰减层">
              <div className="df-row" style={{ gap: 6 }}>
                <TextInput value={coreLabel} onChange={setCoreLabel} placeholder="标签（如：饮食忌口）" style={{ width: 150 }} />
                <TextInput value={coreContent} onChange={setCoreContent} placeholder="内容..." style={{ flex: 1 }} />
                <Button
                  size="sm"
                  variant="primary"
                  onClick={async () => {
                    if (!coreLabel.trim() || !coreContent.trim()) return toast('请填写标签与内容', 'err')
                    await runAction('已钉选核心记忆', () => api.v1Post('/core-memory', { label: coreLabel.trim(), content: coreContent.trim() }))
                    setCoreLabel('')
                    setCoreContent('')
                  }}
                >
                  钉选
                </Button>
              </div>
              <div className="df-list" style={{ maxHeight: 320, overflowY: 'auto' }}>
                {(snapshot?.core_memory || []).length === 0 ? (
                  <EmptyState title="暂无核心钉选记忆" />
                ) : (
                  (snapshot?.core_memory || []).map(cm => (
                    <div key={cm.id} className="df-list-item">
                      <div className="df-row-between">
                        <div>
                          <Badge tone="primary">{cm.label}</Badge>
                          <span style={{ marginLeft: 8 }}>{cm.content}</span>
                        </div>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => runAction('已删除核心记忆', () => api.v1Post('/core-memory', { operation: 'delete', id: cm.id }))}
                        >
                          <TrashIcon size={13} />
                        </Button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </Card>
          </div>
        </div>
      )}

      {/* 4. Habits, Anti-Brainwash & Cross-Platform People Align */}
      {activeTab === 'habits' && (
        <div className="df-grid-2">
          <Card title="S42 习惯小本本（三元组条件注入）" desc="仅当对话命中条件时才精准注入，带反例防误触发">
            <ToggleRow
              label="启用习惯小本本条件注入"
              path="memory.habit_notebook_enabled"
              checked={getSetting('memory.habit_notebook_enabled', true)}
              dirty={isDirty('memory.habit_notebook_enabled')}
              onChange={v => setSetting('memory.habit_notebook_enabled', v)}
            />
            <div className="df-grid-2">
              <Field label="对象">
                <TextInput value={habitForm.subject} onChange={v => setHabitForm(f => ({ ...f, subject: v }))} />
              </Field>
              <Field label="关系/习惯结论">
                <TextInput value={habitForm.relation} onChange={v => setHabitForm(f => ({ ...f, relation: v }))} placeholder="熬夜后喜欢喝热美式" />
              </Field>
              <Field label="触发条件">
                <TextInput value={habitForm.condition} onChange={v => setHabitForm(f => ({ ...f, condition: v }))} placeholder="加班、熬夜、困" />
              </Field>
              <Field label="反例排除（可选）">
                <TextInput value={habitForm.counterexample} onChange={v => setHabitForm(f => ({ ...f, counterexample: v }))} placeholder="胃不舒服时别提咖啡" />
              </Field>
            </div>
            <Button
              size="sm"
              variant="primary"
              onClick={async () => {
                if (!habitForm.relation.trim()) return toast('请填写习惯内容', 'err')
                await runAction('已记入习惯小本本', () => api.v1Post('/habits/upsert', habitForm), { refresh: false })
                const res = await api.v1Get('/habits/list')
                setHabits(res.items || [])
                setHabitForm(f => ({ ...f, relation: '', condition: '', counterexample: '' }))
              }}
            >
              写入习惯三元组
            </Button>
            <div className="df-list" style={{ maxHeight: 280, overflowY: 'auto' }}>
              {habits.map(h => (
                <div key={h.id} className="df-list-item">
                  <div className="df-row-between">
                    <strong>{h.subject || '主人'} · {h.relation}</strong>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={async () => {
                        await runAction('已删除习惯条', () => api.v1Post('/habits/delete', { id: h.id }), { refresh: false })
                        setHabits(list => list.filter(x => x.id !== h.id))
                      }}
                    >
                      <TrashIcon size={13} />
                    </Button>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--df-text-muted)' }}>
                    条件：{h.condition || '—'} {h.counterexample ? `· 反例：${h.counterexample}` : ''}
                  </div>
                </div>
              ))}
            </div>
          </Card>

          <div className="df-list" style={{ gap: 14 }}>
            <Card title="F2 跨平台受控认人（QQ ↔ 贴吧 / B站）" desc="仅审批通过后才跨平台关联，严禁主动泄露另一端账号">
              <ToggleRow
                label="启用跨平台受控认人"
                path="chat.people_align_enabled"
                checked={getSetting('chat.people_align_enabled', true)}
                dirty={isDirty('chat.people_align_enabled')}
                onChange={v => setSetting('chat.people_align_enabled', v)}
              />
              <div className="df-grid-3">
                <TextInput value={alignA} onChange={setAlignA} placeholder="平台A，如 qq:12345" mono />
                <TextInput value={alignB} onChange={setAlignB} placeholder="平台B，如 bilibili:6789" mono />
                <TextInput value={alignReason} onChange={setAlignReason} placeholder="关联理由" />
              </div>
              <Button
                size="sm"
                variant="teal"
                onClick={async () => {
                  const parseIdentity = raw => {
                    const s = String(raw || '').trim()
                    const idx = s.indexOf(':')
                    if (idx <= 0) return null
                    const platform = s.slice(0, idx).trim().toLowerCase()
                    const rest = s.slice(idx + 1).trim()
                    if (!platform || !rest) return null
                    const [id, name] = rest.split('/').map(x => x.trim())
                    return id ? { platform, id, name: name || '' } : null
                  }
                  const aObj = parseIdentity(alignA)
                  const bObj = parseIdentity(alignB)
                  if (!aObj || !bObj) return toast('请按「平台:账号ID」格式填写两端标识，例如 qq:12345 与 bilibili:6789', 'err')
                  await runAction('已提交跨平台身份对齐提议', () => api.v1Post('/people/align/propose', { a: aObj, b: bObj, reason: alignReason.trim() }))
                  setAlignA(''); setAlignB(''); setAlignReason('')
                }}
              >
                手动提议绑定
              </Button>
              {(peopleAlign.pending || []).length > 0 && (
                <div className="df-list">
                  <strong style={{ fontSize: 12.5 }}>待审批候选（{peopleAlign.pending.length}）</strong>
                  {peopleAlign.pending.map(c => {
                    const fmtSide = side => typeof side === 'string'
                      ? side
                      : (side ? `${side.platform || '?'}:${side.id || '?'}${side.name ? `(${side.name})` : ''}` : '—')
                    return (
                      <div key={c.id} className="df-list-item">
                        <div className="df-row-between">
                          <span className="df-mono">{fmtSide(c.a)} ↔ {fmtSide(c.b)}</span>
                          <div className="df-row" style={{ gap: 6 }}>
                            <Button size="sm" variant="primary" onClick={() => runAction('已批准绑定', () => api.v1Post('/people/align/approve', { id: c.id }))}>批准</Button>
                            <Button size="sm" variant="danger" onClick={() => runAction('已拒绝绑定', () => api.v1Post('/people/align/reject', { id: c.id }))}>拒绝</Button>
                          </div>
                        </div>
                        {c.reason && <div style={{ fontSize: 12, color: 'var(--df-text-muted)' }}>{c.reason}</div>}
                      </div>
                    )
                  })}
                </div>
              )}
              {(peopleAlign.links || []).length > 0 && (
                <div className="df-row" style={{ gap: 6 }}>
                  {peopleAlign.links.map((lk, i) => {
                    const label = lk.identities && typeof lk.identities === 'object'
                      ? Object.entries(lk.identities).map(([plat, info]) => `${plat}:${info?.id || ''}${info?.name ? `(${info.name})` : ''}`).join(' ↔ ')
                      : `${lk.a || ''} ↔ ${lk.b || ''}`
                    return <Badge key={lk.id || i} tone="teal">{label}</Badge>
                  })}
                </div>
              )}
            </Card>

            <Card title={`S41 抗洗脑观察账本（${antiBw.length}）`} desc="需满足多次独立经历且跨越足够天数才允许演化核心偏好">
              <ToggleRow
                label="启用抗洗脑人格演变门槛"
                path="learning.anti_brainwash_enabled"
                checked={getSetting('learning.anti_brainwash_enabled', true)}
                dirty={isDirty('learning.anti_brainwash_enabled')}
                onChange={v => setSetting('learning.anti_brainwash_enabled', v)}
              />
              <div className="df-list" style={{ maxHeight: 200, overflowY: 'auto' }}>
                {antiBw.length === 0 ? (
                  <EmptyState title="观察账本暂无待沉淀项" />
                ) : (
                  antiBw.map(item => {
                    const occCount = typeof item.occurrenceCount === 'number'
                      ? item.occurrenceCount
                      : (Array.isArray(item.occurrences) ? item.occurrences.length : (Number(item.count) || 1))
                    return (
                      <div key={item.id} className="df-list-item">
                        <div className="df-row-between">
                          <div style={{ minWidth: 0 }}>
                            <strong style={{ fontSize: 12.5 }}>{item.title || item.id}</strong>
                            {item.proposedPatch && (
                              <div style={{ fontSize: 11.5, color: 'var(--df-text-muted)' }}>{item.proposedPatch}</div>
                            )}
                          </div>
                          <div className="df-row" style={{ gap: 6 }}>
                            <Badge>{occCount} 次{item.spanDays !== undefined ? ` · ${item.spanDays} 天` : ''}</Badge>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={async () => {
                                await runAction('已移除观察记录', () => api.v1Post('/persona/anti-brainwash/delete', { id: item.id }), { refresh: false })
                                setAntiBw(list => list.filter(x => x.id !== item.id))
                              }}
                            >
                              <TrashIcon size={13} />
                            </Button>
                          </div>
                        </div>
                      </div>
                    )
                  })
                )}
              </div>
            </Card>
          </div>
        </div>
      )}

      {/* 5. Multi-Character Cards & Scene Routing */}
      {activeTab === 'cards' && (
        <div className="df-grid-2">
          <Card
            title={`全部角色卡（${profiles.length}）`}
            desc="每张角色卡拥有独立数据库、记忆、学习与人格"
            action={<Button size="sm" variant="primary" onClick={() => setCardModalOpen(true)}><PlusIcon size={14} /> 新建角色卡</Button>}
          >
            <div className="df-list">
              {profiles.map(p => {
                const isAct = p.id === activeProfileId
                const isEd = editCardId === p.id
                return (
                  <div key={p.id} className="df-list-item" style={{ borderColor: isAct ? 'var(--df-primary)' : undefined }}>
                    <div className="df-row-between">
                      <div className="df-row" style={{ gap: 8 }}>
                        <span style={{ fontSize: 20 }}>{p.avatar_emoji || '🐳'}</span>
                        <div>
                          <div className="df-row" style={{ gap: 6 }}>
                            <strong>{p.name}</strong>
                            <span className="df-toggle-path">{p.id}</span>
                            {p.is_default && <Badge tone="teal">默认</Badge>}
                            {isAct && <Badge tone="primary">当前激活</Badge>}
                          </div>
                          {p.tagline && <div style={{ fontSize: 12, color: 'var(--df-text-muted)' }}>{p.tagline}</div>}
                        </div>
                      </div>
                      <div className="df-row" style={{ gap: 6 }}>
                        {!isAct && <Button size="sm" variant="primary" onClick={() => switchProfile(p.id)}>切换</Button>}
                        <Button
                          size="sm"
                          onClick={() => {
                            if (isEd) setEditCardId('')
                            else {
                              setEditCardId(p.id)
                              setEditCardForm({ name: p.name || '', avatar_emoji: p.avatar_emoji || '🐳', tagline: p.tagline || '', sync_role_name: true })
                            }
                          }}
                        >
                          {isEd ? '取消' : '编辑'}
                        </Button>
                        {!p.is_default && (
                          <Button
                            size="sm"
                            variant="danger"
                            onClick={() => {
                              if (!window.confirm(`确定归档删除角色卡「${p.name}」吗？`)) return
                              runAction('已归档删除角色卡', () => api.cardsPost('delete', { id: p.id }))
                            }}
                          >
                            归档
                          </Button>
                        )}
                      </div>
                    </div>
                    {isEd && (
                      <div className="df-grid-3" style={{ marginTop: 8 }}>
                        <TextInput value={editCardForm.name} onChange={v => setEditCardForm(f => ({ ...f, name: v }))} placeholder="名称" />
                        <TextInput value={editCardForm.avatar_emoji} onChange={v => setEditCardForm(f => ({ ...f, avatar_emoji: v }))} placeholder="Emoji" />
                        <TextInput value={editCardForm.tagline} onChange={v => setEditCardForm(f => ({ ...f, tagline: v }))} placeholder="简介" />
                        <Button
                          size="sm"
                          variant="primary"
                          onClick={async () => {
                            await runAction('角色卡资料已更新', () => api.cardsPost('update', { id: p.id, ...editCardForm }))
                            setEditCardId('')
                          }}
                        >
                          保存资料
                        </Button>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </Card>

          <Card
            title="多角色卡按场景分流矩阵"
            desc="开启后可让 QQ 私聊、QQ 群、微信、贴吧、B站由不同角色卡同时值守"
            action={
              <Button
                size="sm"
                variant="primary"
                onClick={() => runAction('场景分流配置已保存', () => api.cardsPost('routing', routing))}
              >
                <SaveIcon size={14} /> 保存分流矩阵
              </Button>
            }
          >
            <ToggleRow
              label="启用按场景独立分流"
              desc="关闭则所有渠道统一由当前激活角色卡处理"
              checked={Boolean(routing.enabled)}
              onChange={v => setRouting(r => ({ ...r, enabled: v }))}
            />
            <div className="df-list" style={{ gap: 10 }}>
              {[
                ['qq_private', 'QQ 私聊'],
                ['qq_group', 'QQ 群聊'],
                ['wechat', '微信虚拟屏'],
                ['tieba', '贴吧渠道'],
                ['bilibili', 'B站渠道'],
              ].map(([key, lbl]) => (
                <Field key={key} label={lbl}>
                  <Select
                    value={routing[key] || 'default'}
                    onChange={v => setRouting(r => ({ ...r, [key]: v }))}
                    options={profiles.map(p => ({ value: p.id, label: `${p.avatar_emoji || '🐳'} ${p.name} (${p.id})` }))}
                  />
                </Field>
              ))}
            </div>
          </Card>
        </div>
      )}
    </div>
  )
}
