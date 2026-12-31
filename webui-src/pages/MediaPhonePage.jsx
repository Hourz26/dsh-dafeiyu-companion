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
import { PlayIcon, RefreshIcon, ShieldIcon, TrashIcon, UploadIcon } from '../components/Icons.jsx'
import { API_V1 } from '../lib/api.js'

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(new Error('读取图片文件失败'))
    reader.readAsDataURL(file)
  })
}

export function MediaPhonePage() {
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

  const activeTab = nav.tab || 'stickers'

  // --- Stickers / Memes / Forge / GengWiki ---
  const [stickerQ, setStickerQ] = useState('')
  const [stickerSemantic, setStickerSemantic] = useState(false)
  const [stickerPackFilter, setStickerPackFilter] = useState('')
  const [stickerItems, setStickerItems] = useState([])
  const [stickerUploadName, setStickerUploadName] = useState('')
  const [stickerUploadEmotion, setStickerUploadEmotion] = useState('开心')
  const [localImportDir, setLocalImportDir] = useState('')
  const [memes, setMemes] = useState([])
  const [forgeTemplates, setForgeTemplates] = useState([])
  const [forgeForm, setForgeForm] = useState({ template: 'hold_sign', text: '大肥鱼今天也在认真摸鱼', author: '', stamp: '典' })
  const [forgePreviewUrl, setForgePreviewUrl] = useState('')
  const [gengStatus, setGengStatus] = useState(null)

  // --- TTS ---
  const [ttsTestText, setTtsTestText] = useState('主人晚上好呀，大肥鱼现在会用新声音说话啦喵！')
  const [ttsTestInstr, setTtsTestInstr] = useState('')
  const [ttsAudioUrl, setTtsAudioUrl] = useState('')
  const [ttsBusy, setTtsBusy] = useState(false)

  // --- Gallery & Visual Memories ---
  const [mediaLib, setMediaLib] = useState({ items: [], stats: {} })
  const [visualMems, setVisualMems] = useState([])
  const [mediaLabel, setMediaLabel] = useState('')

  // --- Phone & Virtual Display SubAgent ---
  const [phoneProbe, setPhoneProbe] = useState(null)
  const [subGoal, setSubGoal] = useState('')
  const [subApp, setSubApp] = useState('')
  const [subStatus, setSubStatus] = useState(null)
  const [subFrame, setSubFrame] = useState(null)
  const [autoFrame, setAutoFrame] = useState(false)
  const frameTimerRef = useRef(null)

  useEffect(() => {
    const clearFrame = () => {
      if (frameTimerRef.current) { clearInterval(frameTimerRef.current); frameTimerRef.current = null }
      setAutoFrame(false)
    }
    const unreg = registerProfileCleanup(clearFrame)
    return () => { unreg(); clearFrame() }
  }, [registerProfileCleanup])

  useEffect(() => {
    if (!autoFrame || activeTab !== 'phone') {
      if (frameTimerRef.current) { clearInterval(frameTimerRef.current); frameTimerRef.current = null }
      return
    }
    const poll = async () => {
      try {
        const [st, fr] = await Promise.all([
          api.v1Get('/phone/subagent/status').catch(() => null),
          api.v1Get('/phone/subagent/frame').catch(() => null),
        ])
        if (st) setSubStatus(st)
        if (fr?.frame) setSubFrame(fr.frame)
      } catch {}
    }
    poll()
    frameTimerRef.current = setInterval(poll, 2500)
    return () => { if (frameTimerRef.current) { clearInterval(frameTimerRef.current); frameTimerRef.current = null } }
  }, [autoFrame, activeTab, api])

  const loadStickers = async () => {
    try {
      const r = await api.v1Get('/stickers/list', {
        q: stickerQ,
        semantic: stickerSemantic ? '1' : '',
        pack_id: stickerPackFilter,
        page_size: 24,
      })
      setStickerItems(r.items || [])
    } catch {}
  }

  useEffect(() => {
    if (activeTab === 'stickers') {
      loadStickers()
      api.v1Get('/memes/list', { limit: 30 }).then(r => setMemes(r.items || [])).catch(() => {})
      api.v1Get('/memes/forge/templates').then(r => setForgeTemplates(r.templates || [])).catch(() => {})
      api.v1Get('/gengwiki/status').then(r => setGengStatus(r)).catch(() => {})
    } else if (activeTab === 'gallery') {
      api.v1Get('/media-library', { limit: 40 }).then(r => setMediaLib(r)).catch(() => {})
      api.v1Get('/visual-memories').then(r => setVisualMems(r.items || [])).catch(() => {})
    } else if (activeTab === 'phone') {
      api.v1Get('/phone/subagent/status').then(r => setSubStatus(r)).catch(() => {})
      api.v1Get('/phone/subagent/frame').then(r => setSubFrame(r.frame || null)).catch(() => {})
    }
  }, [activeTab, profileVersion, api])

  const packs = Array.isArray(snapshot?.sticker_packs) ? snapshot.sticker_packs : []
  const enabledPacks = Array.isArray(getSetting('stickers.enabled_packs', [])) ? getSetting('stickers.enabled_packs', []) : []
  const togglePack = packId => {
    const next = enabledPacks.includes(packId) ? enabledPacks.filter(x => x !== packId) : [...enabledPacks, packId]
    setSetting('stickers.enabled_packs', next)
  }

  return (
    <div className="df-list" style={{ gap: 16 }}>
      <Tabs
        active={activeTab}
        onChange={t => navigate('media', t)}
        tabs={[
          { id: 'stickers', label: '表情包 · 梗图 · Meme工坊 · 梗Wiki' },
          { id: 'tts', label: '语音合成 TTS' },
          { id: 'gallery', label: '全域图片库 · 视觉记忆 · 感知' },
          { id: 'phone', label: '具身手机操控与 DroidCage' },
        ]}
      />

      {/* 1. Stickers, Memes, Meme Forge & GengWiki */}
      {activeTab === 'stickers' && (
        <div className="df-list" style={{ gap: 14 }}>
          <div className="df-grid-2">
            <Card title="表情包与梗Wiki 开关（7 项）及概率参数">
              <div className="df-toggle-list">
                {[
                  ['stickers.enabled', '表情包总开关', '表情包检索与发送总开关'],
                  ['stickers.allow_in_private', '允许 QQ 私聊发表情', '私聊表情权限'],
                  ['stickers.allow_in_group', '允许 QQ 群聊发表情', '群聊表情权限'],
                  ['stickers.auto_reply_enabled', '概率自动兜底发图', '0-Token 向量概率选图'],
                  ['stickers.embedding_enabled', '表情语义向量检索', '关闭回退词法匹配'],
                  ['gengwiki.enabled', '梗Wiki 总开关', '梗Wiki 热梗库总开关'],
                  ['gengwiki.auto_inject', '聊天自动注入热梗背景', '命中本地梗Wiki 词条时轻量提示含义'],
                ].map(([p, lbl, desc]) => (
                  <ToggleRow key={p} path={p} label={lbl} desc={desc} checked={getSetting(p, true)} dirty={isDirty(p)} onChange={v => setSetting(p, v)} />
                ))}
              </div>
              <div className="df-grid-3">
                <SliderField label="私聊发图概率" value={getSetting('stickers.private_probability', 0.45)} dirty={isDirty('stickers.private_probability')} format={v => `${Math.round(v * 100)}%`} onChange={v => setSetting('stickers.private_probability', v)} />
                <SliderField label="群聊发图概率" value={getSetting('stickers.group_probability', 0.35)} dirty={isDirty('stickers.group_probability')} format={v => `${Math.round(v * 100)}%`} onChange={v => setSetting('stickers.group_probability', v)} />
                <SliderField label="最低语义匹配度" min={0.15} max={0.75} step={0.01} value={getSetting('stickers.min_score', 0.46)} dirty={isDirty('stickers.min_score')} format={v => v.toFixed(2)} onChange={v => setSetting('stickers.min_score', v)} />
              </div>
              <div className="df-grid-2">
                <Field label="连续发图冷却（秒）" dirty={isDirty('stickers.cooldown_seconds')}><NumberInput value={getSetting('stickers.cooldown_seconds', 15)} onChange={v => setSetting('stickers.cooldown_seconds', v)} /></Field>
                <Field label="表情向量模型" dirty={isDirty('stickers.embedding_model')}><TextInput mono value={getSetting('stickers.embedding_model', 'bge-base-zh-v1.5')} onChange={v => setSetting('stickers.embedding_model', v)} /></Field>
                <Field label="表情向量端点" dirty={isDirty('stickers.embedding_api_base')}><TextInput mono value={getSetting('stickers.embedding_api_base', 'http://127.0.0.1:11435/v1')} onChange={v => setSetting('stickers.embedding_api_base', v)} /></Field>
                <Field label="表情向量 Key" dirty={isDirty('stickers.embedding_api_key')}><SecretInput value={getSetting('stickers.embedding_api_key', '')} onChange={v => setSetting('stickers.embedding_api_key', v)} /></Field>
              </div>
              <div className="df-grid-3">
                <Field label="梗Wiki API 地址" dirty={isDirty('gengwiki.api_base')}><TextInput mono value={getSetting('gengwiki.api_base', 'https://api.gengwiki.com')} onChange={v => setSetting('gengwiki.api_base', v)} /></Field>
                <Field label="梗Wiki Key（可选）" dirty={isDirty('gengwiki.api_key')}><SecretInput value={getSetting('gengwiki.api_key', '')} onChange={v => setSetting('gengwiki.api_key', v)} /></Field>
                <Field label="梗Wiki 缓存 TTL(分)" dirty={isDirty('gengwiki.cache_ttl_minutes')}><NumberInput value={getSetting('gengwiki.cache_ttl_minutes', 30)} onChange={v => setSetting('gengwiki.cache_ttl_minutes', v)} /></Field>
              </div>
            </Card>

            <div className="df-list" style={{ gap: 14 }}>
              <Card
                title="Meme 工坊（5 套模板实时造图）"
                action={
                  <Button size="sm" variant="primary" onClick={async () => {
                    try {
                      const r = await api.v1Post('/memes/forge/generate', forgeForm)
                      setForgePreviewUrl(r.data_url || '')
                      toast('抽象梗图已生成！', 'ok')
                    } catch (e) { toast(e.message, 'err') }
                  }}><PlayIcon size={13} /> 生成预览</Button>
                }
              >
                <div className="df-grid-2">
                  <Field label="模板">
                    <Select
                      value={forgeForm.template}
                      onChange={v => setForgeForm(f => ({ ...f, template: v }))}
                      options={(forgeTemplates.length ? forgeTemplates : [{ id: 'hold_sign', name: '举牌' }, { id: 'stamp', name: '盖章' }]).map(t => ({ value: t.id || t.name || t, label: t.label || t.name || t.id || t }))}
                    />
                  </Field>
                  <Field label="印章文字 / 作者">
                    <div className="df-row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                      <TextInput value={forgeForm.stamp} onChange={v => setForgeForm(f => ({ ...f, stamp: v }))} placeholder="典" style={{ width: 68 }} />
                      <TextInput value={forgeForm.author} onChange={v => setForgeForm(f => ({ ...f, author: v }))} placeholder="署名（可选）" />
                    </div>
                  </Field>
                </div>
                <Field label="配文内容">
                  <TextInput value={forgeForm.text} onChange={v => setForgeForm(f => ({ ...f, text: v }))} />
                </Field>
                {forgePreviewUrl && (
                  <img src={forgePreviewUrl} alt="Meme 工坊生成预览" style={{ maxWidth: '100%', maxHeight: 220, objectFit: 'contain', borderRadius: 12, border: '1px solid var(--df-border)' }} />
                )}
              </Card>

              <Card
                title="梗Wiki 状态与分包启停"
                action={<Button size="sm" variant="teal" onClick={() => runAction('梗Wiki 增量刷新完成', async () => {
                  const r = await api.v1Post('/gengwiki/refresh', {})
                  const full = await api.v1Get('/gengwiki/status').catch(() => null)
                  setGengStatus(prev => full || ({ ...(prev || {}), ...r }))
                  return r
                }, { refresh: false })}><RefreshIcon size={13} /> 刷新梗库</Button>}
              >
                <div className="df-row" style={{ gap: 6 }}>
                  <Badge tone="teal">
                    已缓存热梗：{gengStatus?.status ? `${gengStatus.status.memes ?? 0} 梗 / ${gengStatus.status.people ?? 0} 人物` : '—'}
                  </Badge>
                  {(gengStatus?.trending || []).slice(0, 6).map((t, i) => (
                    <Badge key={i}>{t.term || t.title || t}</Badge>
                  ))}
                </div>
                <strong style={{ fontSize: 12.5 }}>分包启用多选（stickers.enabled_packs）</strong>
                <div className="df-row" style={{ gap: 6 }}>
                  {packs.map(pk => {
                    const pid = pk.pack_id || pk.id
                    const on = enabledPacks.includes(pid)
                    return (
                      <Button key={pid} size="sm" variant={on ? 'primary' : 'default'} onClick={() => togglePack(pid)}>
                        {pk.pack_name || pid} ({pk.total ?? pk.count ?? 0})
                      </Button>
                    )
                  })}
                </div>
              </Card>
            </div>
          </div>

          <Card
            title={`表情包图库（总计 ${snapshot?.sticker_total || 0}）`}
            action={
              <div className="df-row" style={{ gap: 6 }}>
                <Button size="sm" onClick={() => runAction('已启动向量重建', () => api.v1Post('/stickers/rebuild-embeddings', {}))}>重建向量</Button>
                <Button size="sm" variant="teal" onClick={() => runAction('已触发批量识图补标', () => api.v1Post('/stickers/batch-annotate', { limit: 12 }))}>批量识图补标</Button>
                <Button size="sm" onClick={() => runAction('已重建抽象梗图向量', () => api.v1Post('/memes/rebuild-vectors', {}))}>重建梗图向量</Button>
              </div>
            }
          >
            <div className="df-row" style={{ gap: 8 }}>
              <TextInput value={stickerQ} onChange={setStickerQ} placeholder="搜索表情包名称、情绪或语义..." style={{ flex: 1 }} />
              <Button size="sm" variant={stickerSemantic ? 'teal' : 'default'} onClick={() => setStickerSemantic(s => !s)}>
                {stickerSemantic ? '语义搜索：开' : '语义搜索：关'}
              </Button>
              <Button size="sm" variant="primary" onClick={loadStickers}>搜索</Button>
              <TextInput value={stickerUploadName} onChange={setStickerUploadName} placeholder="上传名称" style={{ width: 120 }} />
              <TextInput value={stickerUploadEmotion} onChange={setStickerUploadEmotion} placeholder="情绪标签" style={{ width: 96 }} />
              <label className="df-btn df-btn-sm df-btn-teal" style={{ cursor: 'pointer' }}>
                <UploadIcon size={13} /> 上传表情
                <input
                  type="file"
                  accept="image/*"
                  style={{ display: 'none' }}
                  onChange={async e => {
                    const file = e.target.files?.[0]
                    if (!file) return
                    try {
                      const data_url = await fileToDataUrl(file)
                      await runAction('表情包已上传入库', () => api.v1Post('/stickers/upload', { name: stickerUploadName || file.name, emotion: stickerUploadEmotion, data_url }))
                      loadStickers()
                    } catch (err) { toast(err.message, 'err') }
                  }}
                />
              </label>
            </div>
            <div className="df-row" style={{ gap: 6 }}>
              <TextInput mono value={localImportDir} onChange={setLocalImportDir} placeholder="本地表情包目录路径导入（如 /tmp/memes）..." style={{ flex: 1 }} />
              <Button size="sm" onClick={() => runAction('本地目录导入完成', () => api.v1Post('/stickers/import-local', { dir: localImportDir })).then(loadStickers)}>本地导入</Button>
            </div>

            <div className="df-media-grid">
              {stickerItems.map(st => (
                <div key={st.id} className="df-media-tile">
                  <img
                    className="df-media-thumb"
                    src={`${API_V1}/stickers/preview?id=${encodeURIComponent(st.id)}`}
                    alt={st.name || 'sticker'}
                    loading="lazy"
                  />
                  <div style={{ fontSize: 12, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{st.name}</div>
                  <div className="df-row-between">
                    <span style={{ fontSize: 11, color: 'var(--df-text-subtle)' }}>{st.emotion || '通用'}</span>
                    <Button size="sm" variant="ghost" onClick={async () => { await api.v1Post('/stickers/delete', { id: st.id }); loadStickers() }}><TrashIcon size={12} /></Button>
                  </div>
                </div>
              ))}
            </div>

            <div style={{ borderTop: '1px solid var(--df-border)', paddingTop: 10 }}>
              <div className="df-row-between">
                <strong style={{ fontSize: 13 }}>抽象梗图库（{memes.length}）</strong>
                <label className="df-btn df-btn-sm df-btn-primary" style={{ cursor: 'pointer' }}>
                  <UploadIcon size={13} /> 上传梗图
                  <input
                    type="file"
                    accept="image/*"
                    style={{ display: 'none' }}
                    onChange={async e => {
                      const file = e.target.files?.[0]
                      if (!file) return
                      try {
                        const data_url = await fileToDataUrl(file)
                        await runAction('抽象梗图已入库', () => api.v1Post('/memes/upload', { name: file.name, vibe: '抽象', data_url }), { refresh: false })
                        const r = await api.v1Get('/memes/list', { limit: 30 })
                        setMemes(r.items || [])
                      } catch (err) { toast(err.message, 'err') }
                    }}
                  />
                </label>
              </div>
              {memes.length > 0 && (
                <div className="df-media-grid" style={{ marginTop: 8 }}>
                  {memes.slice(0, 12).map(m => (
                    <div key={m.id} className="df-media-tile">
                      <img className="df-media-thumb" src={`${API_V1}/memes/preview?id=${encodeURIComponent(m.id)}`} alt={m.name || 'meme'} loading="lazy" />
                      <div className="df-row-between">
                        <span style={{ fontSize: 11.5 }}>{m.name || m.vibe}</span>
                        <Button size="sm" variant="ghost" onClick={async () => { await api.v1Post('/memes/delete', { id: m.id }); setMemes(cur => cur.filter(x => x.id !== m.id)) }}><TrashIcon size={12} /></Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </Card>
        </div>
      )}

      {/* 2. TTS Voice Synthesis */}
      {activeTab === 'tts' && (
        <div className="df-grid-2">
          <Card
            title="语音合成 TTS 开关（8 项）"
            action={
              <Badge tone={snapshot?.tts_status?.ok ? 'success' : 'warning'}>
                <StatusDot state={snapshot?.tts_status?.ok ? 'ok' : 'warn'} />
                {snapshot?.tts_status?.provider || snapshot?.tts_status?.status || '待检'}
              </Badge>
            }
          >
            <div className="df-toggle-list">
              {[
                ['tts.enabled', '语音合成总开关', '启用/关闭全部语音合成能力'],
                ['tts.breeze_enabled', '优先云端 Breeze TTS', '优先走 Breeze Blue 2.6'],
                ['tts.breeze_auto_instructions', '情绪自动生成语气指令', '0 Token 按三维情绪自动推断 instructions'],
                ['tts.breeze_fallback_local', '云端失败回退本机 TTS', '云端失败/欠费/超时自动回退本机'],
                ['tts.allow_in_private', '允许私聊发语音', '私聊语音权限'],
                ['tts.allow_in_group', '允许群聊发语音', '群聊语音权限'],
                ['tts.auto_voice_enabled', '按概率自动转语音', '模型未调工具时按概率自动转语音'],
                ['tts.also_send_text', '自动转语音同步发文字', '发语音时同时附带原文文字'],
              ].map(([p, lbl, desc]) => (
                <ToggleRow key={p} path={p} label={lbl} desc={desc} checked={getSetting(p, false)} dirty={isDirty(p)} onChange={v => setSetting(p, v)} />
              ))}
            </div>
            <div className="df-grid-2">
              <SliderField label="私聊自动转语音概率" value={getSetting('tts.private_probability', 0.2)} dirty={isDirty('tts.private_probability')} format={v => `${Math.round(v * 100)}%`} onChange={v => setSetting('tts.private_probability', v)} />
              <SliderField label="群聊自动转语音概率" value={getSetting('tts.group_probability', 0.1)} dirty={isDirty('tts.group_probability')} format={v => `${Math.round(v * 100)}%`} onChange={v => setSetting('tts.group_probability', v)} />
            </div>
            <div className="df-grid-2">
              <Field label="单条最大字数 (20..240)" dirty={isDirty('tts.max_chars')}><NumberInput min={20} max={240} value={getSetting('tts.max_chars', 100)} onChange={v => setSetting('tts.max_chars', v)} /></Field>
              <Field label="自动语音冷却（秒）" dirty={isDirty('tts.cooldown_seconds')}><NumberInput min={0} max={600} value={getSetting('tts.cooldown_seconds', 30)} onChange={v => setSetting('tts.cooldown_seconds', v)} /></Field>
            </div>
          </Card>

          <div className="df-list" style={{ gap: 14 }}>
            <Card title="Breeze 2.6 & 本机兜底参数">
              <div className="df-grid-2">
                <Field label="本机离线兜底 TTS 地址" dirty={isDirty('tts.api_base')}><TextInput mono value={getSetting('tts.api_base', 'http://127.0.0.1:9880')} onChange={v => setSetting('tts.api_base', v)} /></Field>
                <Field label="Breeze API 地址" dirty={isDirty('tts.breeze_api_base')}><TextInput mono value={getSetting('tts.breeze_api_base', 'https://api.breeze.blue')} onChange={v => setSetting('tts.breeze_api_base', v)} /></Field>
                <Field label="Breeze 模型 ID" dirty={isDirty('tts.breeze_model_id')}><TextInput mono value={getSetting('tts.breeze_model_id', 'breeze-tts-2.6')} onChange={v => setSetting('tts.breeze_model_id', v)} /></Field>
                <Field label="云端超时 (ms, 5000..60000)" dirty={isDirty('tts.breeze_timeout_ms')}><NumberInput min={5000} max={60000} value={getSetting('tts.breeze_timeout_ms', 20000)} onChange={v => setSetting('tts.breeze_timeout_ms', v)} /></Field>
              </div>
              <Field label="Breeze API Key" dirty={isDirty('tts.breeze_api_key')}><SecretInput value={getSetting('tts.breeze_api_key', '')} onChange={v => setSetting('tts.breeze_api_key', v)} /></Field>
              <Field label="克隆音色 ID（多个用逗号分隔轮换）" dirty={isDirty('tts.breeze_voice_id')}><TextInput mono value={getSetting('tts.breeze_voice_id', '')} onChange={v => setSetting('tts.breeze_voice_id', v)} placeholder="voc_..." /></Field>
              <Field label="基础语气底色指令" dirty={isDirty('tts.breeze_default_instructions')}><TextInput value={getSetting('tts.breeze_default_instructions', '')} onChange={v => setSetting('tts.breeze_default_instructions', v)} placeholder="自然口语少女音，轻快放松" /></Field>
            </Card>

            <Card title="语音合成试听与 QQ 实发测试">
              <Field label="试听台词"><TextArea rows={2} value={ttsTestText} onChange={setTtsTestText} /></Field>
              <Field label="临时语气指令（可选）"><TextInput value={ttsTestInstr} onChange={setTtsTestInstr} placeholder="留空则按三维情绪自动生成" /></Field>
              <div className="df-row" style={{ gap: 8 }}>
                <Button size="sm" variant="primary" disabled={ttsBusy} onClick={async () => {
                  setTtsBusy(true)
                  try {
                    const r = await api.v1Post('/tts/test', { text: ttsTestText, instructions: ttsTestInstr, send_to_qq: false })
                    setTtsAudioUrl(r.audio_data_url || '')
                    toast(`合成成功（${r.provider} · ${r.elapsed_ms}ms）`, 'ok')
                  } catch (e) { toast(e.message, 'err') } finally { setTtsBusy(false) }
                }}><PlayIcon size={13} /> 浏览器试听</Button>
                <Button size="sm" variant="teal" disabled={ttsBusy} onClick={async () => {
                  setTtsBusy(true)
                  try {
                    await api.v1Post('/tts/test', { text: ttsTestText, instructions: ttsTestInstr, send_to_qq: true })
                    toast('语音已直接发送到主人 QQ！', 'ok')
                  } catch (e) { toast(e.message, 'err') } finally { setTtsBusy(false) }
                }}>直发主人 QQ</Button>
              </div>
              {ttsAudioUrl && <audio controls src={ttsAudioUrl} style={{ width: '100%', marginTop: 6 }} />}
            </Card>
          </div>
        </div>
      )}

      {/* 3. Media Library, Visual Memories & External Perception */}
      {activeTab === 'gallery' && (
        <div className="df-grid-2">
          <Card title="外部感知与多模态配置（6 项）">
            <Field label="天气数据源" dirty={isDirty('perception.weather_provider')}>
              <Select value={getSetting('perception.weather_provider', 'openmeteo')} onChange={v => setSetting('perception.weather_provider', v)} options={[{ value: 'openmeteo', label: 'Open-Meteo（免 Key）' }, { value: 'qweather', label: '和风天气 QWeather' }]} />
            </Field>
            <div className="df-toggle-list">
              {[
                ['perception.web_fetch_enabled', '安全读取公开网页', '允许 SSRF 安全校验后的公开网页抓取'],
                ['perception.media_sense_enabled', '入站图片预打标 (MediaSense)', 'S1 纯图/短句配图预打标触发记忆召回'],
                ['perception.gif_storyboard_enabled', 'GIF 4 帧时序拼图', 'P67 多帧动图抽 4 帧拼图送 VLM'],
                ['perception.vision_compress_enabled', '视觉识别压缩副本分离', 'S12 原图留底，压缩副本送 VLM 省 Token'],
                ['perception.office_doc_parse_enabled', 'QQ 办公文档自动解析', 'P69 解析 .pdf/.docx/.xlsx/.pptx'],
              ].map(([p, lbl, desc]) => (
                <ToggleRow key={p} path={p} label={lbl} desc={desc} checked={getSetting(p, true)} dirty={isDirty(p)} onChange={v => setSetting(p, v)} />
              ))}
            </div>
            <div className="df-grid-2">
              <Field label="和风天气自定义域名" dirty={isDirty('perception.qweather_host')}><TextInput mono value={getSetting('perception.qweather_host', '')} onChange={v => setSetting('perception.qweather_host', v)} /></Field>
              <Field label="和风天气 Key" dirty={isDirty('perception.qweather_api_key')}><SecretInput value={getSetting('perception.qweather_api_key', '')} onChange={v => setSetting('perception.qweather_api_key', v)} /></Field>
              <Field label="RSS 资讯源地址" dirty={isDirty('perception.news_rss_url')}><TextInput mono value={getSetting('perception.news_rss_url', 'https://daily.juya.uk/rss.xml')} onChange={v => setSetting('perception.news_rss_url', v)} /></Field>
              <Field label="视觉压缩最大边长 (512..2048)" dirty={isDirty('perception.vision_max_dim')}><NumberInput min={512} max={2048} value={getSetting('perception.vision_max_dim', 1024)} onChange={v => setSetting('perception.vision_max_dim', v)} /></Field>
              <Field label="独立入站识图 VLM 地址（留空复用手机）" dirty={isDirty('perception.vision_api_base')}><TextInput mono value={getSetting('perception.vision_api_base', '')} onChange={v => setSetting('perception.vision_api_base', v)} /></Field>
              <Field label="独立入站识图 VLM 模型" dirty={isDirty('perception.vision_model')}><TextInput mono value={getSetting('perception.vision_model', '')} onChange={v => setSetting('perception.vision_model', v)} /></Field>
            </div>
            <Field label="独立入站识图 VLM Key" dirty={isDirty('perception.vision_api_key')}><SecretInput value={getSetting('perception.vision_api_key', '')} onChange={v => setSetting('perception.vision_api_key', v)} /></Field>
          </Card>

          <Card
            title={`全域图片库（${(mediaLib.items || []).length}）& 视觉记忆（${visualMems.length}）`}
            action={
              <Button size="sm" variant="teal" onClick={() => runAction('已双向同步手机相册', () => api.v1Post('/media-library/sync-phone', { direction: 'both' }), { refresh: false }).then(() => api.v1Get('/media-library', { limit: 40 }).then(setMediaLib))}>
                <RefreshIcon size={13} /> 同步手机相册
              </Button>
            }
          >
            <div className="df-row" style={{ gap: 6 }}>
              <TextInput value={mediaLabel} onChange={setMediaLabel} placeholder="图片标签 / 备注..." style={{ flex: 1 }} />
              <label className="df-btn df-btn-sm df-btn-primary" style={{ cursor: 'pointer' }}>
                <UploadIcon size={13} /> 上传至全域图库
                <input
                  type="file"
                  accept="image/*"
                  style={{ display: 'none' }}
                  onChange={async e => {
                    const file = e.target.files?.[0]
                    if (!file) return
                    const dataUrl = await fileToDataUrl(file)
                    await api.v1Post('/media-library', { image_base64: dataUrl, media_type: file.type, label: mediaLabel || file.name, roles: ['memory'] })
                    toast('已存入全域图片库', 'ok')
                    setMediaLabel('')
                    setMediaLib(await api.v1Get('/media-library', { limit: 40 }))
                  }}
                />
              </label>
            </div>
            <div className="df-list" style={{ maxHeight: 210, overflowY: 'auto' }}>
              {(mediaLib.items || []).length === 0 ? <EmptyState title="全域图片库暂无记录" /> : (mediaLib.items || []).map(it => (
                <div key={it.id} className="df-list-item">
                  <div className="df-row-between">
                    <div>
                      <strong>{it.label || it.id}</strong> <Badge>{it.category || 'general'}</Badge>
                      {it.caption && <div style={{ fontSize: 12, color: 'var(--df-text-muted)' }}>{it.caption}</div>}
                    </div>
                    <Button size="sm" variant="ghost" onClick={async () => {
                      await api.v1Post('/media-library/delete', { id: it.id })
                      setMediaLib(cur => ({ ...cur, items: (cur.items || []).filter(x => x.id !== it.id) }))
                    }}><TrashIcon size={13} /></Button>
                  </div>
                </div>
              ))}
            </div>

            <div style={{ borderTop: '1px solid var(--df-border)', paddingTop: 10 }}>
              <div className="df-row-between" style={{ marginBottom: 6 }}>
                <strong style={{ fontSize: 13 }}>视觉记忆簿（{visualMems.length}）</strong>
                <label className="df-btn df-btn-sm" style={{ cursor: 'pointer' }}>
                  <UploadIcon size={13} /> 添加视觉记忆
                  <input
                    type="file"
                    accept="image/*"
                    style={{ display: 'none' }}
                    onChange={async e => {
                      const file = e.target.files?.[0]
                      if (!file) return
                      const dataUrl = await fileToDataUrl(file)
                      await api.v1Post('/visual-memories', { image_base64: dataUrl, media_type: file.type, label: mediaLabel || file.name })
                      toast('已写入视觉记忆簿', 'ok')
                      const r = await api.v1Get('/visual-memories')
                      setVisualMems(r.items || [])
                    }}
                  />
                </label>
              </div>
              <div className="df-list" style={{ maxHeight: 160, overflowY: 'auto' }}>
                {visualMems.map(vm => (
                  <div key={vm.id} className="df-list-item" style={{ padding: '7px 10px' }}>
                    <div className="df-row-between">
                      <span><strong>{vm.label || vm.id}</strong> {vm.caption ? `· ${vm.caption}` : ''}</span>
                      <Button size="sm" variant="ghost" onClick={async () => {
                        await api.v1Post('/visual-memories/delete', { id: vm.id })
                        setVisualMems(cur => cur.filter(x => x.id !== vm.id))
                      }}><TrashIcon size={12} /></Button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </Card>
        </div>
      )}

      {/* 4. Embodied Phone Control & DroidCage Sandbox */}
      {activeTab === 'phone' && (
        <div className="df-grid-2">
          <Card title="具身手机操控 & DroidCage 安全沙箱（9 项开关）" icon={<ShieldIcon size={16} />}>
            <div className="df-toggle-list">
              {[
                ['phone.enabled', '手机 ADB 操控总开关', '启用/停用本地 ADB 手机能力', false],
                ['phone.action_gate_enabled', '动作反射闸门与结账二次确认', 'F5/P75 反射拦截 + 支付 10 位码二次确认', false],
                ['phone.always_mount', '始终挂载手机工具', '关闭则按关键词动态挂载防人格稀释', false],
                ['phone.allow_sensitive_actions', '允许敏感高危操作（高危）', '放行支付/银行/卸载等高危动作（建议保持关闭）', true],
                ['phone.subagent_enabled', '后台虚拟屏子 Agent', '启用 dafeiyu_phone_task 视觉多步任务', false],
                ['phone.screen_off_mode', '息屏后台运行模式', '保持物理黑屏运行并在结束后恢复休眠', false],
                ['phone.notify_on_complete', '任务完成主动 QQ 汇报', '后台任务结束后通过 QQ 汇报主人', false],
                ['phone.takeover_guard_enabled', 'DroidCage 人工接管守卫', '遇验证码/短信登录/支付密码挂起转人工', false],
                ['phone.pii_redaction_enabled', 'DroidCage UI 文本 PII 脱敏', '送 VLM 前自动打码手机号/身份证/密码框', false],
              ].map(([p, lbl, desc, danger]) => (
                <ToggleRow key={p} path={p} label={lbl} desc={desc} danger={danger} checked={getSetting(p, false)} dirty={isDirty(p)} onChange={v => setSetting(p, v)} />
              ))}
            </div>

            <div className="df-grid-3">
              <Field label="ADB 路径" dirty={isDirty('phone.adb_path')}><TextInput mono value={getSetting('phone.adb_path', 'adb')} onChange={v => setSetting('phone.adb_path', v)} /></Field>
              <Field label="设备序列号" dirty={isDirty('phone.serial')}><TextInput mono value={getSetting('phone.serial', '127.0.0.1:5555')} onChange={v => setSetting('phone.serial', v)} /></Field>
              <Field label="速率上限(/分)" dirty={isDirty('phone.max_actions_per_minute')}><NumberInput value={getSetting('phone.max_actions_per_minute', 20)} onChange={v => setSetting('phone.max_actions_per_minute', v)} /></Field>
              <Field label="虚拟屏宽 / 高" dirty={isDirty('phone.display_width') || isDirty('phone.display_height')}>
                <div className="df-row" style={{ gap: 4, flexWrap: 'nowrap' }}>
                  <NumberInput value={getSetting('phone.display_width', 720)} onChange={v => setSetting('phone.display_width', v)} />
                  <NumberInput value={getSetting('phone.display_height', 1600)} onChange={v => setSetting('phone.display_height', v)} />
                </div>
              </Field>
              <Field label="最大步数 (3..30)" dirty={isDirty('phone.max_steps')}><NumberInput min={3} max={30} value={getSetting('phone.max_steps', 12)} onChange={v => setSetting('phone.max_steps', v)} /></Field>
              <Field label="超时 (30..600s)" dirty={isDirty('phone.task_timeout_sec')}><NumberInput min={30} max={600} value={getSetting('phone.task_timeout_sec', 180)} onChange={v => setSetting('phone.task_timeout_sec', v)} /></Field>
            </div>
            <div className="df-grid-2">
              <Field label="手机视觉 VLM 地址" dirty={isDirty('phone.vision_api_base')}><TextInput mono value={getSetting('phone.vision_api_base', 'http://127.0.0.1:3020/v1')} onChange={v => setSetting('phone.vision_api_base', v)} /></Field>
              <Field label="手机视觉 VLM 模型" dirty={isDirty('phone.vision_model')}><TextInput mono value={getSetting('phone.vision_model', '')} onChange={v => setSetting('phone.vision_model', v)} /></Field>
            </div>
            <Field label="手机视觉 VLM Key" dirty={isDirty('phone.vision_api_key')}><SecretInput value={getSetting('phone.vision_api_key', '')} onChange={v => setSetting('phone.vision_api_key', v)} /></Field>
            <div className="df-grid-2">
              <Field label="常规应用白名单包名" dirty={isDirty('phone.allowed_packages')}><TagListInput value={getSetting('phone.allowed_packages', [])} onChange={v => setSetting('phone.allowed_packages', v)} /></Field>
              <Field label="常规应用黑名单包名" dirty={isDirty('phone.blocked_packages')}><TagListInput value={getSetting('phone.blocked_packages', [])} onChange={v => setSetting('phone.blocked_packages', v)} /></Field>
              <Field label="DroidCage App-Jail 强白名单" dirty={isDirty('phone.app_jail_allowlist')}><TagListInput value={getSetting('phone.app_jail_allowlist', [])} onChange={v => setSetting('phone.app_jail_allowlist', v)} /></Field>
              <Field label="DroidCage App-Jail 强黑名单" dirty={isDirty('phone.app_jail_denylist')}><TagListInput value={getSetting('phone.app_jail_denylist', [])} onChange={v => setSetting('phone.app_jail_denylist', v)} /></Field>
            </div>
          </Card>

          <Card
            title="ADB 探测 & 虚拟屏子 Agent 实时控制台"
            action={
              <div className="df-row" style={{ gap: 6 }}>
                <Button size="sm" onClick={async () => {
                  try { const r = await api.v1Post('/phone/probe', {}); setPhoneProbe(r); toast('ADB 设备探测完成', 'ok') }
                  catch (e) { toast(e.message, 'err') }
                }}>探测设备</Button>
                <Button size="sm" variant={autoFrame ? 'primary' : 'teal'} onClick={() => setAutoFrame(v => !v)}>
                  {autoFrame ? '停止自动刷帧' : '实时预览屏幕'}
                </Button>
              </div>
            }
          >
            <div className="df-row" style={{ gap: 6 }}>
              <TextInput value={subGoal} onChange={setSubGoal} placeholder="下达后台虚拟屏任务目标（如：打开天气看看明天温度）" style={{ flex: 2 }} />
              <TextInput value={subApp} onChange={setSubApp} placeholder="目标 App（可选）" style={{ flex: 1 }} />
              <Button size="sm" variant="primary" onClick={async () => {
                if (!subGoal.trim()) return toast('请输入任务目标', 'err')
                const r = await api.v1Post('/phone/subagent/start', { goal: subGoal.trim(), app: subApp.trim() })
                setSubStatus(r)
                setAutoFrame(true)
                toast('已启动后台虚拟屏子 Agent 任务', 'ok')
              }}>启动任务</Button>
              <Button size="sm" variant="danger" onClick={() => runAction('已请求取消后台手机任务', () => api.v1Post('/phone/subagent/cancel', {}), { refresh: false })}>取消</Button>
            </div>
            <div className="df-row" style={{ gap: 6 }}>
              <span style={{ fontSize: 12, color: 'var(--df-text-subtle)' }}>ADB 快捷动作：</span>
              {[
                ['home', '回到桌面', { action: 'key', key: 'home' }],
                ['back', '返回上一页', { action: 'key', key: 'back' }],
                ['screenshot', '抓取截图', { action: 'observe', screenshot: true }],
              ].map(([id, lbl, payload]) => (
                <Button key={id} size="sm" onClick={() => runAction(`已执行手机动作：${lbl}`, async () => {
                  const res = await api.v1Post('/phone/action', payload)
                  if (res?.screenshot_data_url) {
                    setSubFrame({
                      dataUrl: res.screenshot_data_url,
                      width: res.width || 0,
                      height: res.height || 0,
                      step: 0,
                      elementsCount: res.elements_count || 0,
                    })
                  }
                  return res
                }, { refresh: false })}>{lbl}</Button>
              ))}
            </div>

            {subFrame?.dataUrl ? (
              <div style={{ textAlign: 'center', background: 'var(--df-surface-muted)', padding: 10, borderRadius: 12 }}>
                <img src={subFrame.dataUrl} alt="虚拟屏实时画面" style={{ maxHeight: 380, maxWidth: '100%', borderRadius: 10, border: '1px solid var(--df-border)' }} />
                <div style={{ fontSize: 11.5, color: 'var(--df-text-subtle)', marginTop: 6 }}>
                  {subFrame.width}×{subFrame.height} · 步数 {subFrame.step ?? 0} · UI 元素 {subFrame.elementsCount ?? 0}
                </div>
              </div>
            ) : (
              <EmptyState title="暂无虚拟屏预览帧" desc="点击右上角「实时预览屏幕」或启动子 Agent 任务后显示" />
            )}

            {phoneProbe && <pre className="df-pre" style={{ maxHeight: 140 }}>{JSON.stringify(phoneProbe, null, 2)}</pre>}
            {subStatus && <pre className="df-pre" style={{ maxHeight: 140 }}>{JSON.stringify(subStatus, null, 2)}</pre>}
          </Card>
        </div>
      )}
    </div>
  )
}
