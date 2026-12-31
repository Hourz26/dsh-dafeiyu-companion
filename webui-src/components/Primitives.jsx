import React, { useState } from 'react'
import { CloseIcon } from './Icons.jsx'

export function Card({ title, desc, icon, action, hero = false, span, className = '', children }) {
  const spanClass = span ? `df-span-${span}` : ''
  return (
    <section className={`df-card ${hero ? 'df-card-hero' : ''} ${spanClass} ${className}`}>
      {(title || action) && (
        <div className="df-card-head">
          <div>
            {title && (
              <h3 className="df-card-title">
                {icon}
                <span>{title}</span>
              </h3>
            )}
            {desc && <p className="df-card-desc">{desc}</p>}
          </div>
          {action && <div className="df-row">{action}</div>}
        </div>
      )}
      {children}
    </section>
  )
}

export function KpiTile({ label, value, sub, badge, accent }) {
  return (
    <div className="df-kpi">
      <div className="df-kpi-label">
        <span>{label}</span>
        {badge}
      </div>
      <div className="df-kpi-value" style={accent ? { color: accent } : undefined}>{value}</div>
      {sub && <div className="df-kpi-sub">{sub}</div>}
    </div>
  )
}

export function Tabs({ tabs, active, onChange }) {
  return (
    <div className="df-tabs" role="tablist">
      {tabs.map(t => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={active === t.id}
          className={`df-tab-btn ${active === t.id ? 'is-active' : ''}`}
          onClick={() => onChange(t.id)}
        >
          {t.icon}
          <span>{t.label}</span>
          {t.badge !== undefined && t.badge !== null && t.badge !== 0 && (
            <span className="df-badge df-badge-primary" style={{ padding: '0 6px', fontSize: 10.5 }}>
              {t.badge}
            </span>
          )}
        </button>
      ))}
    </div>
  )
}

export function Button({ variant = 'default', size = 'md', type = 'button', className = '', children, ...rest }) {
  const vClass = variant === 'primary'
    ? 'df-btn-primary'
    : variant === 'teal'
      ? 'df-btn-teal'
      : variant === 'danger'
        ? 'df-btn-danger'
        : variant === 'ghost'
          ? 'df-btn-ghost'
          : ''
  const sClass = size === 'sm' ? 'df-btn-sm' : ''
  return (
    <button type={type} className={`df-btn ${vClass} ${sClass} ${className}`} {...rest}>
      {children}
    </button>
  )
}

export function Badge({ tone = 'default', children, style }) {
  const cls = tone === 'default' ? 'df-badge' : `df-badge df-badge-${tone}`
  return <span className={cls} style={style}>{children}</span>
}

export function StatusDot({ state = 'idle' }) {
  const cls = state === 'ok' ? 'ok' : state === 'warn' ? 'warn' : state === 'err' ? 'err' : ''
  return <span className={`df-dot ${cls}`} aria-hidden="true" />
}

export function ToggleRow({ label, desc, path, checked, onChange, dirty = false, danger = false, badge }) {
  return (
    <div className={`df-toggle-row ${dirty ? 'is-dirty' : ''} ${danger ? 'is-danger-toggle' : ''}`}>
      <div className="df-toggle-meta">
        <div className="df-toggle-label">
          <span>{label}</span>
          {badge}
          {dirty && <Badge tone="primary">未保存</Badge>}
        </div>
        {desc && <div className="df-toggle-desc">{desc}</div>}
        {path && <div className="df-toggle-path">{path}</div>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={Boolean(checked)}
        aria-label={label}
        className="df-switch"
        onClick={() => onChange(!checked)}
      >
        <span className="df-switch-thumb" />
      </button>
    </div>
  )
}

export function Field({ label, hint, dirty = false, children }) {
  return (
    <label className="df-field">
      <div className="df-field-label">
        <span>{label}</span>
        {dirty && <Badge tone="primary">已修改</Badge>}
      </div>
      {children}
      {hint && <span className="df-field-hint">{hint}</span>}
    </label>
  )
}

export function TextInput({ value, onChange, placeholder, mono = false, ...rest }) {
  return (
    <input
      type="text"
      className={`df-input ${mono ? 'df-mono' : ''}`}
      value={value ?? ''}
      placeholder={placeholder}
      onChange={e => onChange(e.target.value)}
      {...rest}
    />
  )
}

export function SecretInput({ value, onChange, placeholder = '已脱敏为 ***（留空则清空）', ...rest }) {
  const [show, setShow] = useState(false)
  return (
    <div className="df-row" style={{ gap: 6, flexWrap: 'nowrap' }}>
      <input
        type={show ? 'text' : 'password'}
        className="df-input df-mono"
        value={value ?? ''}
        placeholder={placeholder}
        autoComplete="off"
        onChange={e => onChange(e.target.value)}
        {...rest}
      />
      <Button size="sm" onClick={() => setShow(s => !s)}>
        {show ? '隐藏' : '显示'}
      </Button>
    </div>
  )
}

export function NumberInput({ value, onChange, min, max, step = 1, ...rest }) {
  return (
    <input
      type="number"
      className="df-input df-mono"
      value={value ?? ''}
      min={min}
      max={max}
      step={step}
      onChange={e => {
        const raw = e.target.value
        if (raw === '') return onChange(0)
        const n = Number(raw)
        if (Number.isFinite(n)) onChange(n)
      }}
      {...rest}
    />
  )
}

export function Select({ value, onChange, options = [], ...rest }) {
  return (
    <select
      className="df-select"
      value={value ?? ''}
      onChange={e => onChange(e.target.value)}
      {...rest}
    >
      {options.map(opt => {
        const val = typeof opt === 'object' ? opt.value : opt
        const lbl = typeof opt === 'object' ? opt.label : opt
        return <option key={String(val)} value={val}>{lbl}</option>
      })}
    </select>
  )
}

export function TextArea({ value, onChange, placeholder, rows = 4, mono = false, ...rest }) {
  return (
    <textarea
      className={`df-textarea ${mono ? 'df-mono' : ''}`}
      rows={rows}
      value={value ?? ''}
      placeholder={placeholder}
      onChange={e => onChange(e.target.value)}
      {...rest}
    />
  )
}

export function SliderField({ label, hint, value, min = 0, max = 1, step = 0.01, format, dirty = false, onChange }) {
  const num = Number(value ?? min)
  const display = typeof format === 'function' ? format(num) : String(num)
  return (
    <div className="df-field">
      <div className="df-field-label">
        <span>{label}</span>
        <div className="df-row" style={{ gap: 6 }}>
          {dirty && <Badge tone="primary">已修改</Badge>}
          <span className="df-slider-val">{display}</span>
        </div>
      </div>
      <div className="df-slider-wrap">
        <input
          type="range"
          className="df-slider"
          min={min}
          max={max}
          step={step}
          value={Number.isFinite(num) ? num : min}
          onChange={e => onChange(Number(e.target.value))}
        />
      </div>
      {hint && <span className="df-field-hint">{hint}</span>}
    </div>
  )
}

export function TagListInput({ value = [], onChange, placeholder = '输入后按回车添加' }) {
  const [draft, setDraft] = useState('')
  const list = Array.isArray(value) ? value : []

  const commit = raw => {
    const pieces = String(raw || '').split(/[,，\n]/).map(s => s.trim()).filter(Boolean)
    if (!pieces.length) return
    const next = [...list]
    for (const p of pieces) {
      if (!next.includes(p)) next.push(p)
    }
    onChange(next)
    setDraft('')
  }

  return (
    <div className="df-tags-box">
      {list.map(item => (
        <span key={item} className="df-tag-chip">
          <span>{item}</span>
          <button
            type="button"
            aria-label={`移除 ${item}`}
            onClick={() => onChange(list.filter(x => x !== item))}
          >
            ×
          </button>
        </span>
      ))}
      <input
        type="text"
        className="df-tag-input"
        value={draft}
        placeholder={list.length ? '继续添加...' : placeholder}
        onChange={e => setDraft(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter' || e.key === ',') {
            e.preventDefault()
            commit(draft)
          } else if (e.key === 'Backspace' && !draft && list.length) {
            onChange(list.slice(0, -1))
          }
        }}
        onBlur={() => { if (draft.trim()) commit(draft) }}
      />
    </div>
  )
}

export function Modal({ open, onClose, title, large = false, children, footer }) {
  if (!open) return null
  return (
    <div className="df-overlay" onMouseDown={e => { if (e.target === e.currentTarget) onClose?.() }}>
      <div className={`df-modal ${large ? 'df-modal-lg' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="df-row-between">
          <h3 className="df-card-title" style={{ fontSize: 16 }}>{title}</h3>
          <Button variant="ghost" size="sm" onClick={onClose} aria-label="关闭弹窗">
            <CloseIcon size={16} />
          </Button>
        </div>
        {children}
        {footer && <div className="df-row" style={{ justifyContent: 'flex-end', marginTop: 4 }}>{footer}</div>}
      </div>
    </div>
  )
}

export function EmptyState({ title, desc, action }) {
  return (
    <div style={{ textAlign: 'center', padding: '26px 14px', color: 'var(--df-text-muted)' }}>
      <div style={{ fontWeight: 600, fontSize: 13.5, color: 'var(--df-text)' }}>{title}</div>
      {desc && <div style={{ fontSize: 12.5, marginTop: 4 }}>{desc}</div>}
      {action && <div style={{ marginTop: 12 }}>{action}</div>}
    </div>
  )
}

export function ToastStack({ toasts, onDismiss }) {
  if (!toasts.length) return null
  return (
    <div className="df-toast-stack" role="status" aria-live="polite">
      {toasts.map(t => (
        <div key={t.id} className={`df-toast ${t.tone || 'info'}`}>
          <span style={{ flex: 1 }}>{t.message}</span>
          <button
            type="button"
            onClick={() => onDismiss(t.id)}
            style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--df-text-subtle)', padding: 2 }}
            aria-label="关闭提示"
          >
            ×
          </button>
        </div>
      ))}
    </div>
  )
}
