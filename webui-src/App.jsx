import React, { useEffect, useState } from 'react'
import { AppProvider, useApp } from './context/AppContext.jsx'
import { ensureStylesInjected } from './styles/theme.css.js'
import { detectHostTheme, getSavedThemeMode, saveThemeMode } from './lib/theme.js'
import {
  BrainIcon,
  ChannelsIcon,
  ChevronDownIcon,
  HomeIcon,
  MediaPhoneIcon,
  MonitorIcon,
  MoonIcon,
  RefreshIcon,
  SaveIcon,
  SearchIcon,
  SparkleIcon,
  SunIcon,
  SystemIcon,
  WhaleIcon,
} from './components/Icons.jsx'
import { Badge, Button, StatusDot, ToastStack } from './components/Primitives.jsx'
import { CommandSearch } from './components/CommandSearch.jsx'
import { CharacterCardDrawer } from './components/CharacterCardDrawer.jsx'
import { HomePage } from './pages/HomePage.jsx'
import { PersonaPage } from './pages/PersonaPage.jsx'
import { MemoryLearningPage } from './pages/MemoryLearningPage.jsx'
import { ChannelsPage } from './pages/ChannelsPage.jsx'
import { MediaPhonePage } from './pages/MediaPhonePage.jsx'
import { SystemAgiPage } from './pages/SystemAgiPage.jsx'

const NAV_ITEMS = [
  { id: 'home', label: '小屋总览', icon: HomeIcon },
  { id: 'persona', label: '人格与灵魂', icon: SparkleIcon },
  { id: 'memory', label: '记忆与自学习', icon: BrainIcon },
  { id: 'channels', label: '社交渠道', icon: ChannelsIcon },
  { id: 'media', label: '媒体与具身', icon: MediaPhoneIcon },
  { id: 'system', label: '系统与 AGI', icon: SystemIcon },
]

function Shell({ embedded = false }) {
  const {
    snapshot,
    activeProfile,
    loading,
    refreshing,
    saving,
    error,
    dirtyCount,
    nav,
    navigate,
    setCmdOpen,
    setCardModalOpen,
    refreshSnapshot,
    saveAllSettings,
    discardChanges,
    api,
    toast,
    toasts,
    dismissToast,
  } = useApp()

  const [themeMode, setThemeMode] = useState(getSavedThemeMode)
  const [hostTheme, setHostTheme] = useState(detectHostTheme)
  const [restartArmed, setRestartArmed] = useState(false)
  const [restarting, setRestarting] = useState(false)

  useEffect(() => {
    ensureStylesInjected()
  }, [])

  // Follow DSH host theme reactively when mode === 'auto'
  useEffect(() => {
    if (typeof document === 'undefined') return
    const sync = () => setHostTheme(detectHostTheme())
    sync()
    const obs = new MutationObserver(sync)
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme', 'data-color-mode', 'style'] })
    if (document.body) {
      obs.observe(document.body, { attributes: true, attributeFilter: ['class', 'data-theme', 'data-color-mode', 'style'] })
    }
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)')
    mq?.addEventListener?.('change', sync)
    return () => {
      obs.disconnect()
      mq?.removeEventListener?.('change', sync)
    }
  }, [])

  const resolvedTheme = themeMode === 'auto' ? hostTheme : themeMode
  const changeThemeMode = m => {
    setThemeMode(m)
    saveThemeMode(m)
  }

  const pendingLearning = Number(snapshot?.learning_v2_stats?.totalPendingReviews || 0)
  const pendingAlign = Number(snapshot?.people_align?.pending?.length || 0)

  const renderDomain = () => {
    if (loading && !snapshot) {
      return (
        <div className="df-card" style={{ padding: 36, textAlign: 'center', color: 'var(--df-text-muted)' }}>
          正在推开大肥鱼小屋的门，加载实时状态中喵...
        </div>
      )
    }
    if (error && !snapshot) {
      return (
        <div className="df-card" style={{ padding: 32, textAlign: 'center', gap: 12 }}>
          <strong style={{ color: 'var(--df-danger)' }}>无法连接到大肥鱼陪伴后端</strong>
          <div style={{ fontSize: 13, color: 'var(--df-text-muted)' }}>{error}</div>
          <div><Button variant="primary" onClick={() => refreshSnapshot({ resetDirty: true })}>重新连接</Button></div>
        </div>
      )
    }
    switch (nav.domain) {
      case 'persona': return <PersonaPage />
      case 'memory': return <MemoryLearningPage />
      case 'channels': return <ChannelsPage />
      case 'media': return <MediaPhonePage />
      case 'system': return <SystemAgiPage />
      case 'home':
      default: return <HomePage />
    }
  }

  return (
    <div className={`df-root ${embedded ? 'df-embedded' : ''}`} data-df-theme={resolvedTheme}>
      <div className="df-shell">
        {/* Left Navigation Sidebar */}
        <aside className="df-sidebar" aria-label="大肥鱼工作域导航">
          <div className="df-brand">
            <div className="df-brand-logo"><WhaleIcon size={20} /></div>
            <div>
              <div className="df-brand-title">大肥鱼小屋</div>
              <div className="df-brand-sub">Companion Studio</div>
            </div>
          </div>

          <nav className="df-nav">
            {NAV_ITEMS.map(item => {
              const Icon = item.icon
              const active = nav.domain === item.id
              const badgeCount = item.id === 'memory' ? pendingLearning : item.id === 'persona' ? pendingAlign : 0
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`df-nav-btn ${active ? 'is-active' : ''}`}
                  onClick={() => navigate(item.id)}
                >
                  <Icon size={17} />
                  <span>{item.label}</span>
                  {badgeCount > 0 && <span className="df-nav-badge">{badgeCount}</span>}
                </button>
              )
            })}
          </nav>

          <div className="df-sidebar-footer">
            <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--df-text-subtle)', paddingLeft: 4 }}>实时连通状态</div>
            <div className="df-conn-pills">
              <div className="df-conn-pill"><StatusDot state={snapshot?.onebot?.connected ? 'ok' : 'warn'} /> QQ</div>
              <div className="df-conn-pill"><StatusDot state={snapshot?.wechat?.running || snapshot?.wechat?.connected ? 'ok' : 'idle'} /> 微信</div>
              <div className="df-conn-pill"><StatusDot state={snapshot?.tieba_status?.logged_in ? 'ok' : 'idle'} /> 贴吧</div>
              <div className="df-conn-pill"><StatusDot state={snapshot?.bilibili_status?.logged_in ? 'ok' : 'idle'} /> B站</div>
            </div>
          </div>
        </aside>

        {/* Main Workspace */}
        <div className="df-main">
          <header className="df-topbar">
            <div className="df-topbar-left">
              <button
                type="button"
                className="df-profile-chip"
                onClick={() => setCardModalOpen(true)}
                title="点击切换或新建角色卡"
              >
                <span className="df-profile-emoji">{activeProfile?.avatar_emoji || '🐳'}</span>
                <span>{activeProfile?.name || snapshot?.settings?.role_name || '大肥鱼'}</span>
                <ChevronDownIcon size={14} style={{ color: 'var(--df-text-subtle)' }} />
              </button>
              {dirtyCount > 0 && (
                <Badge tone="primary">{dirtyCount} 项未保存</Badge>
              )}
            </div>

            <div className="df-topbar-right">
              <button
                type="button"
                className="df-search-trigger"
                onClick={() => setCmdOpen(true)}
              >
                <span className="df-search-trigger-label">
                  <SearchIcon size={14} style={{ flexShrink: 0 }} />
                  <span>搜 134 项功能开关...</span>
                </span>
                <span className="df-kbd">⌘K</span>
              </button>

              <div className="df-theme-seg" role="group" aria-label="明暗主题切换">
                <button type="button" className={themeMode === 'auto' ? 'is-active' : ''} onClick={() => changeThemeMode('auto')} title="跟随 DSH 宿主主题">
                  <MonitorIcon size={13} /> <span>跟随</span>
                </button>
                <button type="button" className={themeMode === 'light' ? 'is-active' : ''} onClick={() => changeThemeMode('light')} title="暖光小屋浅色">
                  <SunIcon size={13} /> <span>暖光</span>
                </button>
                <button type="button" className={themeMode === 'dark' ? 'is-active' : ''} onClick={() => changeThemeMode('dark')} title="暖炉夜灯深色">
                  <MoonIcon size={13} /> <span>暖夜</span>
                </button>
              </div>

              <Button
                size="sm"
                disabled={refreshing}
                onClick={() => refreshSnapshot({ silent: false, resetDirty: false })}
                title="刷新状态（不覆盖未保存的表单修改）"
              >
                <RefreshIcon size={14} />
                <span>{refreshing ? '刷新中' : '刷新'}</span>
              </Button>

              <Button
                size="sm"
                variant={restartArmed ? 'danger' : 'default'}
                disabled={restarting}
                onClick={async () => {
                  if (!restartArmed) {
                    setRestartArmed(true)
                    setTimeout(() => setRestartArmed(false), 5000)
                    return
                  }
                  setRestarting(true)
                  try {
                    const r = await api.v1Post('/system/restart-dsh', { confirm: true }, { profileAgnostic: true })
                    toast(r?.message || 'DSH 正在重启，请稍候', 'ok')
                  } catch {
                    // 服务重启瞬间连接被掐断属预期
                    toast('DSH 正在重启，约 10 秒后自动刷新页面', 'ok')
                  }
                  setTimeout(() => { try { window.location.reload() } catch {} }, 12000)
                }}
                title="重启本机 DSH Web 服务（使新配置与插件代码生效）"
              >
                <span>{restarting ? '重启中…' : restartArmed ? '再点一次确认' : '重启 DSH'}</span>
              </Button>
            </div>
          </header>

          <main className="df-content">
            {renderDomain()}
          </main>
        </div>
      </div>

      {/* Floating Unsaved Changes Bar */}
      {dirtyCount > 0 && (
        <div className="df-dirty-bar" role="region" aria-label="未保存配置更改">
          <span style={{ fontSize: 13, fontWeight: 600 }}>
            有 <strong style={{ color: 'var(--df-primary)' }}>{dirtyCount}</strong> 项主配置修改尚未保存
          </span>
          <div className="df-row" style={{ gap: 8 }}>
            <Button size="sm" onClick={discardChanges} disabled={saving}>撤销更改</Button>
            <Button size="sm" variant="primary" onClick={saveAllSettings} disabled={saving}>
              <SaveIcon size={14} />
              <span>{saving ? '保存中...' : '保存全部更改'}</span>
            </Button>
          </div>
        </div>
      )}

      <CommandSearch />
      <CharacterCardDrawer />
      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  )
}

export function DafeiyuApp({ embedded = false }) {
  return (
    <AppProvider>
      <Shell embedded={embedded} />
    </AppProvider>
  )
}
