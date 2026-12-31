import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { createApiClient } from '../lib/api.js'
import {
  buildSettingsPatch,
  deepClone,
  getByPath,
  mergeServerPreservingDirty,
  setByPathImmutable,
  valuesEqual,
} from '../lib/settings-utils.js'

const AppContext = createContext(null)

export function AppProvider({ children }) {
  const [snapshot, setSnapshot] = useState(null)
  const [serverSettings, setServerSettings] = useState({})
  const [draftSettings, setDraftSettings] = useState({})
  const [dirtyPaths, setDirtyPaths] = useState(() => new Set())
  const [activeProfileId, setActiveProfileId] = useState('')
  const [profileVersion, setProfileVersion] = useState(0)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [toasts, setToasts] = useState([])
  const [nav, setNav] = useState({ domain: 'home', tab: 'overview' })
  const [cmdOpen, setCmdOpen] = useState(false)
  const [cardModalOpen, setCardModalOpen] = useState(false)

  const profileIdRef = useRef('')
  const abortRef = useRef(null)
  const draftRef = useRef(draftSettings)
  const dirtyRef = useRef(dirtyPaths)
  const fetchingRef = useRef(false)
  const cleanupFnsRef = useRef(new Set())

  draftRef.current = draftSettings
  dirtyRef.current = dirtyPaths
  profileIdRef.current = activeProfileId

  const toast = useCallback((message, tone = 'info') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    setToasts(prev => [...prev.slice(-4), { id, message: String(message || ''), tone }])
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id))
    }, tone === 'err' ? 4800 : 2800)
  }, [])

  const dismissToast = useCallback(id => {
    setToasts(prev => prev.filter(t => t.id !== id))
  }, [])

  const ensureAbortController = useCallback(() => {
    if (!abortRef.current || abortRef.current.signal.aborted) {
      abortRef.current = new AbortController()
    }
    return abortRef.current
  }, [])

  const api = useMemo(() => createApiClient({
    getProfileId: () => profileIdRef.current,
    getAbortSignal: () => ensureAbortController().signal,
  }), [ensureAbortController])

  const registerProfileCleanup = useCallback(fn => {
    if (typeof fn !== 'function') return () => {}
    cleanupFnsRef.current.add(fn)
    return () => { cleanupFnsRef.current.delete(fn) }
  }, [])

  const navigate = useCallback((domain, tab) => {
    setNav(prev => ({
      domain: domain || prev.domain,
      tab: tab || (domain && domain !== prev.domain ? '' : prev.tab),
    }))
  }, [])

  const refreshSnapshot = useCallback(async ({ silent = false, resetDirty = false } = {}) => {
    if (fetchingRef.current && !resetDirty) return null
    fetchingRef.current = true
    if (!silent) setRefreshing(true)
    try {
      const data = await api.v1Get('/snapshot', {}, { profileAgnostic: true })
      const prevPid = profileIdRef.current
      const pid = data?.character_cards?.active_profile?.id || data?.character_cards?.active_id || 'default'
      const switchedRemotely = Boolean(prevPid && prevPid !== pid)
      profileIdRef.current = pid
      setActiveProfileId(pid)
      if (switchedRemotely) {
        for (const fn of cleanupFnsRef.current) {
          try { fn() } catch {}
        }
        setProfileVersion(v => v + 1)
      }
      setSnapshot(data)
      const nextServer = deepClone(data?.settings || {})
      setServerSettings(nextServer)
      if (resetDirty || switchedRemotely) {
        setDraftSettings(nextServer)
        setDirtyPaths(new Set())
      } else {
        // Red Line #3: preserve dirty form edits during non-settings refreshes
        setDraftSettings(mergeServerPreservingDirty(nextServer, draftRef.current, dirtyRef.current))
      }
      setError('')
      return data
    } catch (err) {
      if (err?.name === 'AbortError') return null
      const msg = err?.message || '拉取大肥鱼状态快照失败'
      setError(msg)
      if (!silent) toast(msg, 'err')
      return null
    } finally {
      fetchingRef.current = false
      setLoading(false)
      setRefreshing(false)
    }
  }, [api, toast])

  // Initial mount fetch (Red Line #6: useEffect + ref guard, never in render)
  useEffect(() => {
    refreshSnapshot({ silent: true, resetDirty: true })
    return () => {
      try { abortRef.current?.abort() } catch {}
    }
  }, [refreshSnapshot])

  // Global Ctrl/Cmd+K shortcut
  useEffect(() => {
    const onKey = e => {
      if ((e.metaKey || e.ctrlKey) && String(e.key || '').toLowerCase() === 'k') {
        e.preventDefault()
        setCmdOpen(v => !v)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const setSetting = useCallback((path, value) => {
    if (!path || path === 'persona' || path.startsWith('persona.')) return
    setDraftSettings(prev => {
      let next = setByPathImmutable(prev, path, value)
      // Sync laya.enabled <-> onebot.laya_gate_enabled in local draft immediately
      if (path === 'laya.enabled') {
        next = setByPathImmutable(next, 'onebot.laya_gate_enabled', Boolean(value))
      } else if (path === 'onebot.laya_gate_enabled') {
        next = setByPathImmutable(next, 'laya.enabled', Boolean(value))
      }
      return next
    })
    setDirtyPaths(prev => {
      const next = new Set(prev)
      const orig = getByPath(serverSettings, path)
      if (valuesEqual(orig, value)) next.delete(path)
      else next.add(path)

      if (path === 'laya.enabled') {
        const origOb = getByPath(serverSettings, 'onebot.laya_gate_enabled')
        if (valuesEqual(origOb, Boolean(value))) next.delete('onebot.laya_gate_enabled')
        else next.add('onebot.laya_gate_enabled')
      } else if (path === 'onebot.laya_gate_enabled') {
        const origLaya = getByPath(serverSettings, 'laya.enabled')
        if (valuesEqual(origLaya, Boolean(value))) next.delete('laya.enabled')
        else next.add('laya.enabled')
      }
      return next
    })
  }, [serverSettings])

  const getSetting = useCallback((path, fallback = undefined) => {
    return getByPath(draftSettings, path, fallback)
  }, [draftSettings])

  const isDirty = useCallback(path => dirtyPaths.has(path), [dirtyPaths])

  const discardChanges = useCallback(() => {
    setDraftSettings(deepClone(serverSettings))
    setDirtyPaths(new Set())
    toast('已撤销未保存的设置更改', 'info')
  }, [serverSettings, toast])

  const saveAllSettings = useCallback(async () => {
    if (dirtyRef.current.size === 0 || saving) return true
    setSaving(true)
    try {
      const patch = buildSettingsPatch(draftRef.current, dirtyRef.current)
      const res = await api.saveSettings(patch)
      if (res?.settings) {
        const clean = deepClone(res.settings)
        setServerSettings(clean)
        setDraftSettings(clean)
      } else {
        setServerSettings(deepClone(draftRef.current))
      }
      setDirtyPaths(new Set())
      toast('设置已保存生效喵~', 'ok')
      await refreshSnapshot({ silent: true, resetDirty: false })
      return true
    } catch (err) {
      if (err?.name !== 'AbortError') toast(`保存失败：${err.message}`, 'err')
      return false
    } finally {
      setSaving(false)
    }
  }, [api, saving, toast, refreshSnapshot])

  const switchProfile = useCallback(async nextId => {
    if (!nextId || nextId === profileIdRef.current) return
    // Red Line #1: abort in-flight requests + run all QR/cache cleanup callbacks on card switch
    try { abortRef.current?.abort() } catch {}
    abortRef.current = new AbortController()
    for (const fn of cleanupFnsRef.current) {
      try { fn() } catch {}
    }
    setLoading(true)
    try {
      await api.cardsPost('switch', { id: nextId })
      profileIdRef.current = nextId
      setActiveProfileId(nextId)
      setProfileVersion(v => v + 1)
      await refreshSnapshot({ silent: true, resetDirty: true })
      toast('已切换角色卡并刷新工作台', 'ok')
    } catch (err) {
      if (err?.name !== 'AbortError') toast(`切换角色卡失败：${err.message}`, 'err')
      setLoading(false)
    }
  }, [api, refreshSnapshot, toast])

  const runAction = useCallback(async (label, fn, { refresh = true } = {}) => {
    try {
      const res = await fn()
      if (label) toast(label, 'ok')
      if (refresh) await refreshSnapshot({ silent: true, resetDirty: false })
      return res
    } catch (err) {
      if (err?.name !== 'AbortError') toast(err?.message || '操作失败', 'err')
      throw err
    }
  }, [toast, refreshSnapshot])

  const value = useMemo(() => ({
    snapshot,
    serverSettings,
    draftSettings,
    dirtyPaths,
    dirtyCount: dirtyPaths.size,
    activeProfileId,
    activeProfile: snapshot?.character_cards?.active_profile || null,
    sessionPrefix: snapshot?.character_cards?.active_profile?.session_prefix || 'dafeiyu',
    profileVersion,
    loading,
    refreshing,
    saving,
    error,
    toasts,
    nav,
    cmdOpen,
    cardModalOpen,
    setCmdOpen,
    setCardModalOpen,
    navigate,
    api,
    toast,
    dismissToast,
    refreshSnapshot,
    setSetting,
    getSetting,
    isDirty,
    discardChanges,
    saveAllSettings,
    switchProfile,
    registerProfileCleanup,
    runAction,
  }), [
    snapshot, serverSettings, draftSettings, dirtyPaths, activeProfileId, profileVersion,
    loading, refreshing, saving, error, toasts, nav, cmdOpen, cardModalOpen,
    navigate, api, toast, dismissToast, refreshSnapshot, setSetting, getSetting,
    isDirty, discardChanges, saveAllSettings, switchProfile, registerProfileCleanup, runAction,
  ])

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}

export function useApp() {
  const ctx = useContext(AppContext)
  if (!ctx) throw new Error('useApp must be used inside AppProvider')
  return ctx
}
