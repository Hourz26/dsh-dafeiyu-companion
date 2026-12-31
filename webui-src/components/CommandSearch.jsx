import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useApp } from '../context/AppContext.jsx'
import { DOMAIN_LABELS, FEATURE_INDEX } from '../lib/feature-registry.js'
import { SearchIcon } from './Icons.jsx'
import { Badge } from './Primitives.jsx'

// Command Palette: 0ms instant open/close (high-frequency keyboard shortcut per emil-design-eng)
export function CommandSearch() {
  const { cmdOpen, setCmdOpen, navigate, getSetting, setSetting } = useApp()
  const [query, setQuery] = useState('')
  const [selectedIdx, setSelectedIdx] = useState(0)
  const inputRef = useRef(null)

  useEffect(() => {
    if (cmdOpen) {
      setQuery('')
      setSelectedIdx(0)
      setTimeout(() => inputRef.current?.focus(), 0)
    }
  }, [cmdOpen])

  const results = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return FEATURE_INDEX.slice(0, 28)
    const tokens = q.split(/\s+/).filter(Boolean)
    return FEATURE_INDEX.filter(item => {
      const hay = `${item.label} ${item.desc} ${item.path} ${DOMAIN_LABELS[item.domain] || ''}`.toLowerCase()
      return tokens.every(t => hay.includes(t))
    }).slice(0, 40)
  }, [query])

  useEffect(() => {
    setSelectedIdx(0)
  }, [query])

  if (!cmdOpen) return null

  const activate = item => {
    if (!item) return
    navigate(item.domain, item.tab)
    setCmdOpen(false)
  }

  return (
    <div className="df-overlay" onMouseDown={e => { if (e.target === e.currentTarget) setCmdOpen(false) }}>
      <div className="df-cmd-modal" role="dialog" aria-modal="true" aria-label="全局功能与开关搜索">
        <div className="df-cmd-input-wrap">
          <SearchIcon size={17} style={{ color: 'var(--df-text-subtle)' }} />
          <input
            ref={inputRef}
            type="text"
            className="df-cmd-input"
            value={query}
            placeholder="搜索 134 项功能开关、工作台或 JSON 路径（如：晚安 / 贴吧 / breeze / laya / 手机）..."
            onChange={e => setQuery(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Escape') {
                e.preventDefault()
                setCmdOpen(false)
              } else if (e.key === 'ArrowDown') {
                e.preventDefault()
                setSelectedIdx(i => Math.min(results.length - 1, i + 1))
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                setSelectedIdx(i => Math.max(0, i - 1))
              } else if (e.key === 'Enter' && results[selectedIdx]) {
                e.preventDefault()
                activate(results[selectedIdx])
              }
            }}
          />
          <span className="df-kbd">ESC</span>
        </div>

        <div className="df-cmd-list">
          {results.length === 0 ? (
            <div style={{ padding: '24px 14px', textAlign: 'center', color: 'var(--df-text-muted)' }}>
              没有找到匹配「{query}」的功能，试试搜索：晚安、暖群、洗脑、梦境、图谱、微信、TTS、手机
            </div>
          ) : (
            results.map((item, idx) => {
              const isBool = item.kind === 'settings-bool'
              const checked = isBool ? Boolean(getSetting(item.path, false)) : false
              return (
                <div
                  key={item.path}
                  className={`df-cmd-item ${idx === selectedIdx ? 'is-selected' : ''}`}
                  onMouseEnter={() => setSelectedIdx(idx)}
                  onClick={() => activate(item)}
                >
                  <div style={{ minWidth: 0 }}>
                    <div className="df-row" style={{ gap: 6 }}>
                      <span style={{ fontWeight: 600, fontSize: 13 }}>{item.label}</span>
                      <Badge>{DOMAIN_LABELS[item.domain]}</Badge>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--df-text-muted)', marginTop: 2 }}>
                      {item.desc} <span className="df-toggle-path">· {item.path}</span>
                    </div>
                  </div>
                  {isBool && (
                    <button
                      type="button"
                      role="switch"
                      aria-checked={checked}
                      aria-label={`切换 ${item.label}`}
                      className="df-switch"
                      onClick={e => {
                        e.stopPropagation()
                        setSetting(item.path, !checked)
                      }}
                    >
                      <span className="df-switch-thumb" />
                    </button>
                  )}
                </div>
              )
            })
          )}
        </div>
      </div>
    </div>
  )
}
