import React, { useState } from 'react'
import { useApp } from '../context/AppContext.jsx'
import { Badge, Button, Field, Modal, Select, TextArea, TextInput, ToggleRow } from './Primitives.jsx'
import { CheckIcon, PlusIcon } from './Icons.jsx'

export function CharacterCardDrawer() {
  const {
    snapshot,
    cardModalOpen,
    setCardModalOpen,
    activeProfileId,
    switchProfile,
    api,
    toast,
    refreshSnapshot,
    navigate,
  } = useApp()

  const cards = snapshot?.character_cards || {}
  const profiles = Array.isArray(cards.profiles) ? cards.profiles : []
  const templates = Array.isArray(cards.templates) ? cards.templates : []

  const [creating, setCreating] = useState(false)
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState({
    name: '',
    avatar_emoji: '🐳',
    tagline: '',
    mode: 'fresh',
    template_id: 'blank',
    inherit_connections: true,
    copy_media_assets: false,
    switch_now: true,
    breeze_voice_id: '',
    breeze_default_instructions: '',
    persona: '',
  })

  const handleCreate = async () => {
    if (!form.name.trim()) return toast('请填写角色卡名称', 'err')
    setBusy(true)
    try {
      await api.cardsPost('create', form)
      toast(`已创建角色卡「${form.name}」`, 'ok')
      setCreating(false)
      setForm(f => ({ ...f, name: '', tagline: '', persona: '' }))
      await refreshSnapshot({ silent: true, resetDirty: true })
    } catch (err) {
      toast(err.message, 'err')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={cardModalOpen}
      onClose={() => { setCreating(false); setCardModalOpen(false) }}
      title={creating ? '新建独立角色卡' : '多角色卡快速切换'}
      large={creating}
      footer={creating ? (
        <>
          <Button onClick={() => setCreating(false)}>返回列表</Button>
          <Button variant="primary" disabled={busy} onClick={handleCreate}>
            {busy ? '创建中...' : '确认创建'}
          </Button>
        </>
      ) : (
        <>
          <Button onClick={() => { setCardModalOpen(false); navigate('persona', 'cards') }}>
            打开角色卡与场景分流管理
          </Button>
          <Button variant="primary" onClick={() => setCreating(true)}>
            <PlusIcon size={15} />
            <span>新建角色卡</span>
          </Button>
        </>
      )}
    >
      {!creating ? (
        <div className="df-list">
          {profiles.length === 0 ? (
            <div style={{ color: 'var(--df-text-muted)', fontSize: 13 }}>当前仅有默认角色卡。</div>
          ) : (
            profiles.map(p => {
              const isActive = p.id === activeProfileId
              return (
                <div
                  key={p.id}
                  className="df-list-item"
                  style={{
                    borderColor: isActive ? 'var(--df-primary)' : undefined,
                    background: isActive ? 'var(--df-primary-soft)' : undefined,
                  }}
                >
                  <div className="df-row-between">
                    <div className="df-row" style={{ gap: 10 }}>
                      <span style={{ fontSize: 22 }}>{p.avatar_emoji || '🐳'}</span>
                      <div>
                        <div className="df-row" style={{ gap: 6 }}>
                          <strong>{p.name}</strong>
                          <span className="df-toggle-path">{p.id}</span>
                          {p.is_default && <Badge tone="teal">默认</Badge>}
                          {isActive && <Badge tone="primary">当前激活</Badge>}
                        </div>
                        {p.tagline && <div style={{ fontSize: 12, color: 'var(--df-text-muted)' }}>{p.tagline}</div>}
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant={isActive ? 'teal' : 'primary'}
                      disabled={isActive}
                      onClick={async () => {
                        setCardModalOpen(false)
                        await switchProfile(p.id)
                      }}
                    >
                      {isActive ? <><CheckIcon size={14} /> 已选中</> : '切换'}
                    </Button>
                  </div>
                </div>
              )
            })
          )}
        </div>
      ) : (
        <div className="df-list" style={{ gap: 12 }}>
          <div className="df-grid-3">
            <Field label="角色名称">
              <TextInput value={form.name} onChange={v => setForm(f => ({ ...f, name: v }))} placeholder="例如：小鲸鱼" />
            </Field>
            <Field label="头像 Emoji">
              <TextInput value={form.avatar_emoji} onChange={v => setForm(f => ({ ...f, avatar_emoji: v }))} placeholder="🐳" />
            </Field>
            <Field label="创建模式">
              <Select
                value={form.mode}
                onChange={v => setForm(f => ({ ...f, mode: v }))}
                options={[
                  { value: 'fresh', label: '全新隔离创建（可选模板）' },
                  { value: 'clone', label: '克隆当前角色设置' },
                ]}
              />
            </Field>
          </div>
          {form.mode === 'fresh' && templates.length > 0 && (
            <Field label="选择角色模板">
              <Select
                value={form.template_id}
                onChange={v => setForm(f => ({ ...f, template_id: v }))}
                options={templates.map(t => ({ value: t.id, label: t.label || `${t.avatar_emoji || ''} ${t.name || t.id}` }))}
              />
            </Field>
          )}
          <Field label="一句话简介">
            <TextInput value={form.tagline} onChange={v => setForm(f => ({ ...f, tagline: v }))} placeholder="温暖、有点小傲娇的陪伴小助手" />
          </Field>
          <div className="df-grid-2">
            <Field label="专属 Breeze 音色 ID（可选）">
              <TextInput value={form.breeze_voice_id} mono onChange={v => setForm(f => ({ ...f, breeze_voice_id: v }))} placeholder="voc_..." />
            </Field>
            <Field label="专属语气底色指令（可选）">
              <TextInput value={form.breeze_default_instructions} onChange={v => setForm(f => ({ ...f, breeze_default_instructions: v }))} placeholder="自然口语少女音，轻快放松" />
            </Field>
          </div>
          <Field label="初始人格提示词（可选）">
            <TextArea rows={3} value={form.persona} onChange={v => setForm(f => ({ ...f, persona: v }))} placeholder="留空将使用默认或模板人格..." />
          </Field>
          <div className="df-toggle-list">
            <ToggleRow
              label="继承当前 QQ / 微信连接参数"
              desc="避免新建角色卡后重新填 OneBot 地址与 Token"
              checked={form.inherit_connections}
              onChange={v => setForm(f => ({ ...f, inherit_connections: v }))}
            />
            <ToggleRow
              label="复制当前表情包与梗图素材"
              desc="为新角色卡拷贝现有媒体库资产"
              checked={form.copy_media_assets}
              onChange={v => setForm(f => ({ ...f, copy_media_assets: v }))}
            />
            <ToggleRow
              label="创建后立即切换激活"
              checked={form.switch_now}
              onChange={v => setForm(f => ({ ...f, switch_now: v }))}
            />
          </div>
        </div>
      )}
    </Modal>
  )
}
