import React from 'react'
import { DafeiyuApp } from './App.jsx'
import { WhaleIcon } from './components/Icons.jsx'

const PANEL_ID = 'dafeiyu-companion'

function SidebarIcon() {
  return <WhaleIcon size={19} />
}

function FullPageComponent() {
  return <DafeiyuApp embedded={false} />
}

function MainPanelComponent() {
  return <DafeiyuApp embedded={true} />
}

export const name = 'dsh-dafeiyu-companion-client'
export const inject = ['slots']

export function apply(ctx) {
  const disposers = []
  const safe = (label, fn) => {
    try {
      const off = fn()
      if (typeof off === 'function') disposers.push(off)
    } catch (err) {
      console.error('[dsh-dafeiyu-companion] ' + label + ' failed:', err)
    }
  }

  // 1. 左侧栏入口图标
  safe('sidebar.panellist', () =>
    ctx.slots.inject('sidebar.panellist', () =>
      ctx.slots.register(
        { name: 'sidebar.panellist', id: PANEL_ID, order: 3, label: () => '大肥鱼小屋' },
        SidebarIcon,
      )))

  // 2. 主全屏页面
  safe('main', () =>
    ctx.slots.inject('main', () =>
      ctx.slots.register({ name: 'main', key: PANEL_ID }, FullPageComponent)))

  // 3. 设置页分节
  safe('settings.section', () =>
    ctx.slots.inject('settings.section', () =>
      ctx.slots.register(
        { name: 'settings.section', id: PANEL_ID, order: 7, label: () => '大肥鱼陪伴' },
        MainPanelComponent,
      )))

  // 4. 插件配置页嵌入
  safe('plugins.bundle.config', () =>
    ctx.slots.inject('plugins.bundle.config', () =>
      ctx.slots.register({ name: 'plugins.bundle.config', key: 'dsh-dafeiyu-companion' }, MainPanelComponent)))

  return () => {
    for (const off of disposers.splice(0).reverse()) {
      try { off() } catch {}
    }
  }
}
