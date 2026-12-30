/**
 * 大肥鱼陪伴 · 「大肥鱼的陪伴小屋」DSH 响应式工作台（6 大主模块 + 页内子标签）
 * 桌面端：左侧 6 大模块精简导航 + 页内胶囊子标签 + 顶部状态栏 + 4 套柔和主题 + Ctrl/⌘+K 直达搜索
 * 移动端（< 820px）：紧凑状态栏 + 6 枚主模块胶囊 + 页内子标签 + 单列自适应卡片
 */
window.__ModuleLoader__.load({
  id: 'dsh-dafeiyu-companion',
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });

    const React = require('react');
    const h = React.createElement;
    const API = '/api/dafeiyu/v1';

    const THEMES = {
      mist: {
        name: '晨雾', isDark: false,
        bg: 'rgba(241, 246, 253, 0.50)',
        mesh: 'radial-gradient(100% 80% at 6% 0%, rgba(186, 220, 255, 0.62) 0%, transparent 50%), radial-gradient(85% 75% at 94% 8%, rgba(224, 231, 255, 0.68) 0%, transparent 50%), radial-gradient(80% 70% at 50% 100%, rgba(224, 242, 254, 0.55) 0%, transparent 55%), linear-gradient(180deg, #f4f7fc 0%, #eaeff8 100%)',
        nav: 'rgba(248, 250, 254, 0.56)',
        panel: 'rgba(255, 255, 255, 0.66)',
        panelStrong: 'rgba(255, 255, 255, 0.84)',
        inputBg: 'rgba(255, 255, 255, 0.62)',
        border: 'rgba(15, 23, 42, 0.09)',
        borderStrong: 'rgba(15, 23, 42, 0.15)',
        highlight: 'rgba(255, 255, 255, 0.90)',
        text: '#0f172a', sub: '#64748b',
        accent: '#2563eb', soft: 'rgba(37, 99, 235, 0.09)', ring: 'rgba(37, 99, 235, 0.20)',
        ok: '#15803d', warn: '#b45309', danger: '#dc2626',
        shadow: '0 12px 36px rgba(15, 23, 42, 0.07), 0 1px 2px rgba(15, 23, 42, 0.04)',
        cardShadow: '0 4px 20px rgba(15, 23, 42, 0.035), inset 0 1px 0 rgba(255, 255, 255, 0.90)',
      },
      garden: {
        name: '庭院', isDark: false,
        bg: 'rgba(239, 246, 238, 0.50)',
        mesh: 'radial-gradient(100% 80% at 8% 0%, rgba(187, 247, 208, 0.48) 0%, transparent 50%), radial-gradient(85% 75% at 92% 8%, rgba(220, 252, 231, 0.62) 0%, transparent 50%), radial-gradient(80% 70% at 50% 100%, rgba(236, 253, 245, 0.52) 0%, transparent 55%), linear-gradient(180deg, #f3f8f2 0%, #e8f1e6 100%)',
        nav: 'rgba(245, 250, 244, 0.58)',
        panel: 'rgba(253, 255, 252, 0.68)',
        panelStrong: 'rgba(253, 255, 252, 0.86)',
        inputBg: 'rgba(255, 255, 255, 0.64)',
        border: 'rgba(20, 48, 28, 0.09)',
        borderStrong: 'rgba(20, 48, 28, 0.16)',
        highlight: 'rgba(255, 255, 255, 0.90)',
        text: '#132617', sub: '#566c5b',
        accent: '#15803d', soft: 'rgba(21, 128, 61, 0.09)', ring: 'rgba(21, 128, 61, 0.20)',
        ok: '#15803d', warn: '#b45309', danger: '#dc2626',
        shadow: '0 12px 36px rgba(20, 38, 24, 0.07), 0 1px 2px rgba(20, 38, 24, 0.04)',
        cardShadow: '0 4px 20px rgba(20, 38, 24, 0.035), inset 0 1px 0 rgba(255, 255, 255, 0.90)',
      },
      dusk: {
        name: '暮色', isDark: false,
        bg: 'rgba(250, 242, 235, 0.50)',
        mesh: 'radial-gradient(100% 80% at 8% 0%, rgba(254, 215, 170, 0.50) 0%, transparent 50%), radial-gradient(85% 75% at 92% 8%, rgba(254, 226, 226, 0.48) 0%, transparent 50%), radial-gradient(80% 70% at 50% 100%, rgba(255, 237, 213, 0.55) 0%, transparent 55%), linear-gradient(180deg, #fbf5f0 0%, #f4e8de 100%)',
        nav: 'rgba(252, 246, 241, 0.58)',
        panel: 'rgba(255, 252, 249, 0.68)',
        panelStrong: 'rgba(255, 252, 249, 0.86)',
        inputBg: 'rgba(255, 255, 255, 0.66)',
        border: 'rgba(67, 36, 22, 0.09)',
        borderStrong: 'rgba(67, 36, 22, 0.16)',
        highlight: 'rgba(255, 255, 255, 0.90)',
        text: '#2d1c15', sub: '#7f5f50',
        accent: '#c2410c', soft: 'rgba(194, 65, 12, 0.09)', ring: 'rgba(194, 65, 12, 0.20)',
        ok: '#15803d', warn: '#b45309', danger: '#dc2626',
        shadow: '0 12px 36px rgba(45, 28, 21, 0.07), 0 1px 2px rgba(45, 28, 21, 0.04)',
        cardShadow: '0 4px 20px rgba(45, 28, 21, 0.035), inset 0 1px 0 rgba(255, 255, 255, 0.90)',
      },
      dark: {
        name: '深色', isDark: true,
        bg: 'rgba(15, 20, 31, 0.52)',
        mesh: 'radial-gradient(95% 75% at 8% 0%, rgba(56, 189, 248, 0.16) 0%, transparent 52%), radial-gradient(85% 75% at 92% 8%, rgba(99, 102, 241, 0.18) 0%, transparent 52%), radial-gradient(80% 70% at 50% 100%, rgba(30, 58, 138, 0.20) 0%, transparent 58%), linear-gradient(180deg, #0b101b 0%, #111827 100%)',
        nav: 'rgba(17, 23, 36, 0.56)',
        panel: 'rgba(26, 35, 52, 0.56)',
        panelStrong: 'rgba(30, 41, 60, 0.78)',
        inputBg: 'rgba(13, 18, 30, 0.52)',
        border: 'rgba(255, 255, 255, 0.09)',
        borderStrong: 'rgba(255, 255, 255, 0.16)',
        highlight: 'rgba(255, 255, 255, 0.07)',
        text: '#f1f5f9', sub: '#94a3b8',
        accent: '#60a5fa', soft: 'rgba(96, 165, 250, 0.14)', ring: 'rgba(96, 165, 250, 0.28)',
        ok: '#4ade80', warn: '#fbbf24', danger: '#f87171',
        shadow: '0 16px 48px rgba(0, 0, 0, 0.45), 0 1px 2px rgba(0, 0, 0, 0.30)',
        cardShadow: '0 6px 24px rgba(0, 0, 0, 0.22), inset 0 1px 0 rgba(255, 255, 255, 0.08)',
      },
    };

    // 极简统一线性 SVG 图标（替代杂乱 Emoji，遵循 ui-ux-pro-max / frontend-design 视觉克制规范）
    const NAV_ICON_PATHS = {
      home: ['M3 10.5L12 3l9 7.5', 'M5.5 9.5V20a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1V9.5'],
      qq: ['M21 11.5a8.5 8.5 0 0 1-8.5 8.5c-1.5 0-2.9-.38-4.13-1.06L3 20.5l1.56-5.37A8.5 8.5 0 1 1 21 11.5z'],
      stickers: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M9 10h.01', 'M15 10h.01', 'M9.2 14.8c.75 1 1.72 1.5 2.8 1.5s2.05-.5 2.8-1.5'],
      tieba: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M16.24 7.76l-2.12 6.36-6.36 2.12 2.12-6.36 6.36-2.12z'],
      bilibili: ['M4 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7z', 'M9 3l2 2', 'M15 3l-2 2', 'M9 11v2', 'M15 11v2'],
      brain: ['M9.5 4.5a3.5 3.5 0 0 0-3.5 3.5c0 .7.2 1.35.55 1.9A3.5 3.5 0 0 0 6 16.5 3.5 3.5 0 0 0 9.5 20h1V4.5h-1z', 'M14.5 4.5a3.5 3.5 0 0 1 3.5 3.5c0 .7-.2 1.35-.55 1.9a3.5 3.5 0 0 1 .55 6.6A3.5 3.5 0 0 1 14.5 20h-1V4.5h1z'],
      persona: ['M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'M5 20a7 7 0 0 1 14 0'],
      memory: ['M4 7c0-1.66 3.58-3 8-3s8 1.34 8 3-3.58 3-8 3-8-1.34-8-3z', 'M4 12c0 1.66 3.58 3 8 3s8-1.34 8-3', 'M4 7v10c0 1.66 3.58 3 8 3s8-1.34 8-3V7'],
      community: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M3.6 9h16.8', 'M3.6 15h16.8', 'M12 3a13.5 13.5 0 0 1 0 18', 'M12 3a13.5 13.5 0 0 0 0 18'],
      devices: ['M7 3h10a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z', 'M11 17h2'],
      proactive: ['M13 2L4 14h7l-1 8 9-12h-7l1-8z'],
      system: ['M3 12h4l2.5-6 5 12 2.5-6H21'],
      search: ['M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z', 'M21 21l-4.35-4.35'],
      refresh: ['M21 12a9 9 0 1 1-2.64-6.36', 'M21 3v6h-6'],
      palette: ['M12 3a9 9 0 1 0 0 18h1.2a2.3 2.3 0 0 0 1.63-3.93 2.3 2.3 0 0 1 1.63-3.92H18a3 3 0 0 0 3-3A7.15 7.15 0 0 0 12 3z'],
    };

    const uiIcon = (key, size = 15) => h('svg', {
      width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
      stroke: 'currentColor', strokeWidth: 1.75, strokeLinecap: 'round', strokeLinejoin: 'round',
      style: { flexShrink: 0, display: 'inline-block', verticalAlign: 'middle' },
      'aria-hidden': 'true',
    }, ...(NAV_ICON_PATHS[key] || NAV_ICON_PATHS.home).map((d, i) => h('path', { key: i, d })));

    const GLASS_CSS = `
      .df-house {
        --df-ease-out: cubic-bezier(0.23, 1, 0.32, 1);
        --df-ease-in-out: cubic-bezier(0.77, 0, 0.175, 1);
        font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Noto Sans CJK SC", "Microsoft YaHei", sans-serif;
        -webkit-font-smoothing: antialiased;
        -moz-osx-font-smoothing: grayscale;
        color: var(--df-text);
        background: var(--df-mesh);
        position: relative;
        line-height: 1.5;
        scrollbar-width: thin;
        scrollbar-color: var(--df-border-strong) transparent;
      }
      .df-house * { box-sizing: border-box; }
      .df-house ::selection { background: var(--df-soft); color: var(--df-text); }
      .df-house strong { font-weight: 600; letter-spacing: -0.012em; text-wrap: balance; }
      .df-house table { font-variant-numeric: tabular-nums; }
      .df-house ::-webkit-scrollbar { width: 6px; height: 6px; }
      .df-house ::-webkit-scrollbar-track { background: transparent; }
      .df-house ::-webkit-scrollbar-thumb { background: var(--df-border-strong); border-radius: 999px; }
      .df-house ::-webkit-scrollbar-thumb:hover { background: var(--df-sub); }

      .df-topbar {
        background: var(--df-panel-strong);
        backdrop-filter: blur(24px) saturate(180%);
        -webkit-backdrop-filter: blur(24px) saturate(180%);
        border-bottom: 1px solid var(--df-border);
        box-shadow: inset 0 -1px 0 var(--df-highlight);
        position: sticky;
        top: 0;
        z-index: 20;
      }
      .df-sidebar {
        background: var(--df-nav);
        backdrop-filter: blur(22px) saturate(165%);
        -webkit-backdrop-filter: blur(22px) saturate(165%);
        border-right: 1px solid var(--df-border);
        scrollbar-width: thin;
        scrollbar-color: var(--df-border-strong) transparent;
      }
      .df-nav-btn {
        width: 100%;
        text-align: left;
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 9px 12px;
        margin-bottom: 3px;
        border-radius: 10px;
        cursor: pointer;
        font-size: 13px;
        font-weight: 500;
        border: 1px solid transparent;
        background: transparent;
        color: var(--df-sub);
        touch-action: manipulation;
        transition: background .16s ease, border-color .16s ease, color .16s ease, box-shadow .16s ease, transform .16s var(--df-ease-out);
      }
      .df-nav-btn.is-active {
        background: var(--df-panel-strong);
        border-color: var(--df-border);
        color: var(--df-text);
        font-weight: 600;
        box-shadow: 0 2px 10px rgba(0, 0, 0, 0.045), inset 0 1px 0 var(--df-highlight);
      }
      .df-nav-btn.is-active svg { color: var(--df-accent); }
      .df-nav-group-label {
        font-size: 10.5px;
        font-weight: 600;
        color: var(--df-sub);
        padding: 12px 10px 6px;
        letter-spacing: 0.08em;
        text-transform: uppercase;
        opacity: 0.82;
      }
      .df-nav-group-label:first-child { padding-top: 2px; }
      .df-nav-badge {
        margin-left: auto;
        font-size: 10.5px;
        font-weight: 600;
        padding: 1px 7px;
        border-radius: 999px;
        background: var(--df-soft);
        color: var(--df-accent);
        font-variant-numeric: tabular-nums;
      }
      .df-companion-card {
        padding: 12px;
        border-radius: 14px;
        background: var(--df-panel-strong);
        border: 1px solid var(--df-border);
        box-shadow: 0 2px 10px rgba(0, 0, 0, 0.04), inset 0 1px 0 var(--df-highlight);
        margin-bottom: 14px;
      }
      .df-page-header {
        display: flex;
        justify-content: space-between;
        align-items: flex-end;
        flex-wrap: wrap;
        gap: 10px;
        margin-bottom: 14px;
        padding-bottom: 12px;
        border-bottom: 1px solid var(--df-border);
      }
      .df-stat-strip {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(128px, 1fr));
        border: 1px solid var(--df-border);
        border-radius: 14px;
        background: var(--df-panel-strong);
        box-shadow: 0 2px 10px rgba(0, 0, 0, 0.035), inset 0 1px 0 var(--df-highlight);
        overflow: hidden;
        margin-bottom: 14px;
      }
      .df-stat-cell {
        padding: 12px 14px;
        border-right: 1px solid var(--df-border);
        font-variant-numeric: tabular-nums;
      }
      .df-stat-cell:last-child { border-right: none; }
      .df-axis-bar {
        height: 5px;
        border-radius: 999px;
        background: var(--df-border);
        overflow: hidden;
        margin-top: 6px;
      }
      .df-quick-dock {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 8px;
        padding: 10px 14px;
        border-radius: 14px;
        background: var(--df-panel-strong);
        border: 1px solid var(--df-border);
        box-shadow: inset 0 1px 0 var(--df-highlight);
        margin-bottom: 14px;
      }
      .df-module-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
        gap: 10px;
        margin-bottom: 14px;
      }
      .df-module-tile {
        text-align: left;
        padding: 12px 14px;
        border-radius: 14px;
        background: var(--df-panel-strong);
        border: 1px solid var(--df-border);
        box-shadow: inset 0 1px 0 var(--df-highlight);
        cursor: pointer;
        color: var(--df-text);
        touch-action: manipulation;
        transition: border-color .16s ease, transform .18s var(--df-ease-out), box-shadow .18s var(--df-ease-out);
      }
      .df-clinic-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
        gap: 10px;
        margin-top: 10px;
      }
      .df-clinic-item {
        padding: 11px 13px;
        border-radius: 12px;
        background: var(--df-panel-strong);
        border: 1px solid var(--df-border);
        box-shadow: inset 0 1px 0 var(--df-highlight);
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        transition: border-color .16s ease;
      }
      .df-clinic-item.is-warn { border-color: rgba(217, 119, 6, 0.45); }
      .df-clinic-item.is-error { border-color: rgba(220, 38, 38, 0.5); }
      .df-status-dot {
        width: 8px;
        height: 8px;
        border-radius: 999px;
        display: inline-block;
        flex-shrink: 0;
      }
      .df-banner-ok {
        padding: 12px 14px;
        border-radius: 12px;
        background: linear-gradient(135deg, rgba(16, 185, 129, 0.10), rgba(16, 185, 129, 0.03));
        border: 1px solid rgba(16, 185, 129, 0.28);
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        flex-wrap: wrap;
      }
      .df-banner-warn {
        padding: 12px 14px;
        border-radius: 12px;
        background: linear-gradient(135deg, rgba(245, 158, 11, 0.12), rgba(245, 158, 11, 0.03));
        border: 1px solid rgba(245, 158, 11, 0.35);
      }
      .df-assert-wall {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        margin-top: 10px;
      }
      .df-assert-chip {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 5px 10px;
        border-radius: 999px;
        font-size: 12px;
        background: var(--df-panel-strong);
        border: 1px solid var(--df-border);
      }
      .df-timeline {
        position: relative;
        padding-left: 18px;
        margin-top: 8px;
      }
      .df-timeline::before {
        content: "";
        position: absolute;
        left: 5px;
        top: 6px;
        bottom: 6px;
        width: 1.5px;
        background: var(--df-border);
      }
      .df-timeline-item {
        position: relative;
        padding: 8px 0 10px;
        border-bottom: 1px solid var(--df-border);
        font-size: 12.5px;
        line-height: 1.5;
      }
      .df-timeline-item:last-child { border-bottom: none; }
      .df-timeline-dot {
        position: absolute;
        left: -17px;
        top: 13px;
        width: 9px;
        height: 9px;
        border-radius: 999px;
        border: 2px solid var(--df-panel-strong);
      }
      .df-pager {
        display: flex;
        justify-content: space-between;
        align-items: center;
        flex-wrap: wrap;
        gap: 8px;
        margin-top: 12px;
        padding-top: 10px;
        border-top: 1px solid var(--df-border);
        font-size: 12px;
        color: var(--df-sub);
        font-variant-numeric: tabular-nums;
      }

      .df-subtab-bar {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        padding: 4px;
        border-radius: 12px;
        background: var(--df-nav);
        border: 1px solid var(--df-border);
        backdrop-filter: blur(18px) saturate(160%);
        -webkit-backdrop-filter: blur(18px) saturate(160%);
        box-shadow: inset 0 1px 0 var(--df-highlight);
        margin-bottom: 16px;
        max-width: 100%;
        overflow-x: auto;
        -webkit-overflow-scrolling: touch;
      }
      .df-subtab {
        padding: 6px 14px;
        border-radius: 8px;
        font-size: 12.5px;
        font-weight: 500;
        white-space: nowrap;
        flex-shrink: 0;
        cursor: pointer;
        border: 1px solid transparent;
        background: transparent;
        color: var(--df-sub);
        touch-action: manipulation;
        transition: background .16s ease, color .16s ease, border-color .16s ease, box-shadow .16s ease, transform .16s var(--df-ease-out);
      }
      .df-subtab.is-active {
        background: var(--df-panel-strong);
        color: var(--df-text);
        font-weight: 600;
        border-color: var(--df-border);
        box-shadow: 0 2px 8px rgba(0, 0, 0, 0.05), inset 0 1px 0 var(--df-highlight);
      }
      .df-house input:not([type="checkbox"]):not([type="radio"]):not([type="range"]),
      .df-house textarea,
      .df-house select {
        transition: border-color .16s ease, box-shadow .16s ease, background .16s ease;
        outline: none;
        backdrop-filter: blur(10px);
        -webkit-backdrop-filter: blur(10px);
      }
      .df-house input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):focus,
      .df-house textarea:focus,
      .df-house select:focus {
        border-color: var(--df-accent) !important;
        box-shadow: 0 0 0 3px var(--df-ring);
        background: var(--df-panel-strong) !important;
      }
      .df-house input[type="range"] {
        accent-color: var(--df-accent);
        cursor: pointer;
      }
      .df-house button {
        touch-action: manipulation;
        transition: transform .16s var(--df-ease-out), opacity .16s ease, background .16s ease, border-color .16s ease, color .16s ease, box-shadow .16s ease;
      }
      .df-house button:active:not(:disabled) { transform: scale(0.97); }
      .df-house button:disabled { opacity: 0.48; cursor: not-allowed; }
      .df-house button:focus-visible,
      .df-nav-btn:focus-visible,
      .df-subtab:focus-visible,
      .df-theme-btn:focus-visible,
      .df-module-tile:focus-visible,
      .df-search-item:focus-visible {
        outline: 2px solid var(--df-accent);
        outline-offset: 2px;
      }

      .df-toggle-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 14px;
        margin-bottom: 8px;
        min-height: 44px;
        font-size: 13px;
        cursor: pointer;
        padding: 10px 14px;
        border-radius: 12px;
        background: var(--df-input-bg);
        border: 1px solid var(--df-border);
        backdrop-filter: blur(12px);
        -webkit-backdrop-filter: blur(12px);
        touch-action: manipulation;
        transition: background .16s ease, border-color .16s ease, box-shadow .16s ease;
      }
      .df-toggle-row:focus-within {
        border-color: var(--df-accent);
        box-shadow: 0 0 0 2px var(--df-ring);
      }
      .df-switch {
        position: relative;
        width: 38px;
        height: 22px;
        border-radius: 999px;
        flex-shrink: 0;
        background: var(--df-border-strong);
        transition: background .18s var(--df-ease-out);
        box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.14);
      }
      .df-switch.is-on { background: var(--df-accent); }
      .df-switch-thumb {
        position: absolute;
        top: 2px;
        left: 2px;
        width: 18px;
        height: 18px;
        border-radius: 999px;
        background: #ffffff;
        box-shadow: 0 1px 4px rgba(0, 0, 0, 0.22), 0 0 0 0.5px rgba(0, 0, 0, 0.04);
        transition: transform .18s var(--df-ease-out), width .14s var(--df-ease-out);
      }
      .df-switch.is-on .df-switch-thumb { transform: translateX(16px); }
      .df-toggle-row:active .df-switch-thumb { width: 21px; }
      .df-toggle-row:active .df-switch.is-on .df-switch-thumb { transform: translateX(13px); }

      @keyframes df-fade-in {
        from { opacity: 0; transform: translateY(-2px); }
        to { opacity: 1; transform: translateY(0); }
      }
      .df-adv-drawer {
        margin-top: 12px;
        border-radius: 12px;
        background: var(--df-bg);
        border: 1px solid var(--df-border);
        overflow: hidden;
        transition: border-color .18s ease, box-shadow .18s ease;
      }
      .df-adv-drawer[open] {
        border-color: var(--df-border-strong);
        box-shadow: inset 0 1px 0 var(--df-highlight);
      }
      .df-adv-summary {
        list-style: none;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 11px 14px;
        cursor: pointer;
        user-select: none;
        font-size: 12.5px;
        font-weight: 600;
        color: var(--df-text);
        touch-action: manipulation;
        transition: background .15s ease;
      }
      .df-adv-summary::-webkit-details-marker { display: none; }
      .df-adv-summary:focus-visible { outline: 2px solid var(--df-accent); outline-offset: -2px; }
      .df-adv-meta {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        font-size: 11.5px;
        font-weight: 500;
        color: var(--df-sub);
        font-variant-numeric: tabular-nums;
        flex-shrink: 0;
      }
      .df-adv-count {
        padding: 2px 8px;
        border-radius: 999px;
        background: var(--df-panel-strong);
        border: 1px solid var(--df-border);
        color: var(--df-sub);
        font-size: 11px;
        font-weight: 500;
      }
      .df-adv-count.is-lit {
        background: var(--df-soft);
        border-color: transparent;
        color: var(--df-accent);
        font-weight: 600;
      }
      .df-adv-chevron {
        display: inline-block;
        font-size: 11px;
        opacity: 0.72;
        transition: transform .18s var(--df-ease-out);
      }
      .df-adv-drawer[open] .df-adv-chevron { transform: rotate(90deg); }
      .df-adv-body {
        padding: 10px 14px 12px;
        border-top: 1px solid var(--df-border);
        animation: df-fade-in 160ms var(--df-ease-out);
      }

      .df-theme-seg {
        display: inline-flex;
        align-items: center;
        gap: 2px;
        padding: 3px;
        border-radius: 999px;
        background: var(--df-bg);
        border: 1px solid var(--df-border);
      }
      .df-theme-btn {
        padding: 4px 10px;
        border-radius: 999px;
        font-size: 11.5px;
        font-weight: 500;
        cursor: pointer;
        border: none;
        background: transparent;
        color: var(--df-sub);
        touch-action: manipulation;
        transition: background .16s ease, color .16s ease, box-shadow .16s ease, transform .16s var(--df-ease-out);
      }
      .df-theme-btn.is-active {
        background: var(--df-panel-strong);
        color: var(--df-text);
        font-weight: 600;
        box-shadow: 0 1px 4px rgba(0, 0, 0, 0.08), inset 0 1px 0 var(--df-highlight);
      }
      .df-toast {
        padding: 9px 18px;
        font-size: 12.5px;
        background: var(--df-panel-strong);
        backdrop-filter: blur(18px) saturate(170%);
        -webkit-backdrop-filter: blur(18px) saturate(170%);
        color: var(--df-text);
        border-bottom: 1px solid var(--df-border);
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 10px;
        opacity: 1;
        transform: translateY(0);
        transition: opacity 200ms ease, transform 200ms var(--df-ease-out);
      }
      @starting-style {
        .df-toast {
          opacity: 0;
          transform: translateY(-4px);
        }
      }
      .df-modal-backdrop {
        position: fixed;
        inset: 0;
        z-index: 9999;
        background: rgba(10, 15, 28, 0.36);
        backdrop-filter: blur(12px);
        -webkit-backdrop-filter: blur(12px);
        display: flex;
        align-items: flex-start;
        justify-content: center;
      }
      .df-modal-panel {
        width: 100%;
        max-width: 480px;
        background: var(--df-panel-strong);
        backdrop-filter: blur(28px) saturate(190%);
        -webkit-backdrop-filter: blur(28px) saturate(190%);
        border: 1px solid var(--df-border);
        border-radius: 18px;
        padding: 16px;
        box-shadow: 0 24px 64px rgba(0, 0, 0, 0.28), inset 0 1px 0 var(--df-highlight);
      }
      .df-search-item {
        width: 100%;
        text-align: left;
        display: flex;
        justify-content: space-between;
        align-items: center;
        padding: 10px 12px;
        margin-bottom: 4px;
        border-radius: 10px;
        cursor: pointer;
        border: 1px solid transparent;
        background: var(--df-input-bg);
        color: var(--df-text);
        font-size: 13px;
        touch-action: manipulation;
        transition: background .14s ease, border-color .14s ease, color .14s ease, transform .14s var(--df-ease-out);
      }
      .df-metric-tile {
        padding: 12px 14px;
        border-radius: 12px;
        background: var(--df-input-bg);
        border: 1px solid var(--df-border);
        box-shadow: inset 0 1px 0 var(--df-highlight);
        backdrop-filter: blur(12px);
        -webkit-backdrop-filter: blur(12px);
        font-variant-numeric: tabular-nums;
      }
      .df-dirty-wrap {
        position: sticky;
        bottom: 14px;
        z-index: 30;
        display: flex;
        justify-content: center;
        pointer-events: none;
        padding: 0 12px;
        margin-top: 10px;
      }
      .df-dirty-bar {
        pointer-events: auto;
        display: inline-flex;
        align-items: center;
        gap: 12px;
        flex-wrap: wrap;
        padding: 9px 14px 9px 16px;
        border-radius: 999px;
        background: var(--df-panel-strong);
        backdrop-filter: blur(26px) saturate(190%);
        -webkit-backdrop-filter: blur(26px) saturate(190%);
        border: 1px solid var(--df-border-strong);
        box-shadow: 0 14px 36px rgba(0, 0, 0, 0.22), 0 0 0 1px var(--df-ring), inset 0 1px 0 var(--df-highlight);
        font-size: 12.5px;
        font-variant-numeric: tabular-nums;
        opacity: 1;
        transform: translateY(0);
        transition: opacity 200ms var(--df-ease-out), transform 220ms var(--df-ease-out);
      }
      @starting-style {
        .df-dirty-bar {
          opacity: 0;
          transform: translateY(10px);
        }
      }
      .df-dirty-dot {
        width: 7px;
        height: 7px;
        border-radius: 999px;
        background: var(--df-accent);
        box-shadow: 0 0 8px var(--df-accent);
        flex-shrink: 0;
      }

      .df-card-wrap {
        position: relative;
        display: inline-flex;
        align-items: center;
      }
      .df-card-trigger {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        padding: 5px 11px 5px 8px;
        min-height: 34px;
        border-radius: 12px;
        border: 1px solid var(--df-border);
        background: var(--df-input-bg);
        color: var(--df-text);
        cursor: pointer;
        font-size: 14px;
        font-weight: 600;
        letter-spacing: -0.015em;
        touch-action: manipulation;
        box-shadow: inset 0 1px 0 var(--df-highlight);
        transition: background .16s ease, border-color .16s ease, box-shadow .16s ease, transform .16s var(--df-ease-out);
      }
      .df-card-trigger[aria-expanded="true"] {
        border-color: var(--df-accent);
        box-shadow: 0 0 0 2px var(--df-ring), inset 0 1px 0 var(--df-highlight);
      }
      .df-card-avatar {
        width: 22px;
        height: 22px;
        border-radius: 7px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-size: 13.5px;
        line-height: 1;
        background: var(--df-soft);
        flex-shrink: 0;
      }
      .df-card-count {
        font-size: 10.5px;
        font-weight: 600;
        padding: 1px 6px;
        border-radius: 999px;
        background: var(--df-soft);
        color: var(--df-accent);
        font-variant-numeric: tabular-nums;
      }
      .df-card-chevron {
        font-size: 10px;
        color: var(--df-sub);
        margin-left: 1px;
        transition: transform .18s var(--df-ease-out);
      }
      .df-card-trigger[aria-expanded="true"] .df-card-chevron {
        transform: rotate(180deg);
      }
      .df-card-popover {
        position: absolute;
        top: calc(100% + 8px);
        left: 0;
        width: 368px;
        max-width: calc(100vw - 24px);
        z-index: 80;
        background: var(--df-panel-strong);
        backdrop-filter: blur(28px) saturate(190%);
        -webkit-backdrop-filter: blur(28px) saturate(190%);
        border: 1px solid var(--df-border-strong);
        border-radius: 16px;
        padding: 10px;
        box-shadow: 0 20px 54px rgba(0, 0, 0, 0.26), inset 0 1px 0 var(--df-highlight);
        transform-origin: top left;
        opacity: 1;
        transform: translateY(0) scale(1);
        transition: opacity 180ms var(--df-ease-out), transform 180ms var(--df-ease-out);
      }
      @starting-style {
        .df-card-popover {
          opacity: 0;
          transform: translateY(-4px) scale(0.98);
        }
      }
      .df-card-item {
        display: flex;
        align-items: flex-start;
        gap: 10px;
        padding: 9px 10px;
        border-radius: 12px;
        border: 1px solid transparent;
        background: transparent;
        transition: background .14s ease, border-color .14s ease;
        margin-bottom: 4px;
      }
      .df-card-item.is-active {
        background: var(--df-soft);
        border-color: var(--df-border-strong);
      }
      .df-card-item-main {
        flex: 1;
        min-width: 0;
        text-align: left;
        border: none;
        background: transparent;
        padding: 0;
        cursor: pointer;
        color: var(--df-text);
        display: flex;
        align-items: flex-start;
        gap: 10px;
      }
      .df-card-item-avatar {
        width: 34px;
        height: 34px;
        border-radius: 10px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-size: 17px;
        background: var(--df-input-bg);
        border: 1px solid var(--df-border);
        flex-shrink: 0;
      }
      .df-card-item.is-active .df-card-item-avatar {
        background: var(--df-panel-strong);
        border-color: var(--df-accent);
      }
      .df-card-mini-btn {
        border: 1px solid var(--df-border);
        background: var(--df-panel-strong);
        color: var(--df-sub);
        border-radius: 8px;
        padding: 3px 7px;
        font-size: 11px;
        cursor: pointer;
        touch-action: manipulation;
        transition: background .14s ease, color .14s ease, border-color .14s ease, transform .14s var(--df-ease-out);
      }

      @media (hover: hover) and (pointer: fine) {
        .df-card-trigger:hover {
          border-color: var(--df-border-strong);
          background: var(--df-panel);
        }
        .df-card-item:hover:not(.is-active) {
          background: var(--df-input-bg);
          border-color: var(--df-border);
        }
        .df-card-mini-btn:hover {
          color: var(--df-text);
          border-color: var(--df-border-strong);
        }
        .df-card-mini-btn.is-danger:hover {
          color: var(--df-danger);
          border-color: var(--df-danger);
        }
        .df-nav-btn:hover {
          background: var(--df-panel);
          color: var(--df-text);
        }
        .df-module-tile:hover {
          border-color: var(--df-accent);
          transform: translateY(-1.5px);
          box-shadow: 0 6px 18px rgba(0, 0, 0, 0.07), inset 0 1px 0 var(--df-highlight);
        }
        .df-subtab:hover:not(.is-active) {
          color: var(--df-text);
          background: var(--df-soft);
        }
        .df-theme-btn:hover:not(.is-active) {
          color: var(--df-text);
        }
        .df-house button:hover:not(:disabled) {
          border-color: var(--df-border-strong);
        }
        .df-toggle-row:hover {
          background: var(--df-panel-strong);
          border-color: var(--df-border-strong);
        }
        .df-adv-summary:hover {
          background: var(--df-soft);
        }
        .df-search-item:hover {
          background: var(--df-soft);
          border-color: var(--df-border);
          color: var(--df-accent);
        }
        .df-house tbody tr:hover {
          background: var(--df-soft);
        }
      }

      @media (prefers-reduced-motion: reduce) {
        .df-house button:active:not(:disabled),
        .df-module-tile:hover {
          transform: none !important;
        }
        .df-toggle-row:active .df-switch-thumb {
          width: 18px !important;
        }
        .df-toggle-row:active .df-switch.is-on .df-switch-thumb {
          transform: translateX(16px) !important;
        }
        .df-switch-thumb,
        .df-adv-chevron,
        .df-card-chevron,
        .df-card-popover,
        .df-toast,
        .df-dirty-bar {
          transition: opacity .15s ease, background .15s ease !important;
        }
        .df-adv-body {
          animation: none !important;
        }
      }
    `;

    const MODULE_GROUPS = [
      { id: 'companion', label: '陪伴与灵魂' },
      { id: 'channels', label: '渠道与表达' },
      { id: 'governance', label: '感官与系统' },
    ];

    const MODULES = [
      {
        id: 'home', group: 'companion', icon: 'home', label: '小屋总览', desc: '实时生活态、三维情绪、作息成长与日记梦境',
        subtabs: [
          { id: 'overview', label: '今日概览', keywords: '状态 精力 心情 情绪 节目单 日程 纪念日 时间轴' },
          { id: 'rhythm', label: '作息与成长', keywords: '睡觉 午休 起床 精力 衰减 恢复 免打扰 时间线 节假日 成长树 书架' },
          { id: 'diary', label: '日记与梦境', keywords: '日记 晚安日记 梦境 创作' },
        ],
      },
      {
        id: 'persona', group: 'companion', icon: 'persona', label: '人格与关系', desc: '模块化人设、人设实验室、主人画像与跨平台熟人',
        subtabs: [
          { id: 'core', label: '核心人格', keywords: '人格 prompt 提示词 替词 防稀释 动态上下文 Agent 预设 灵魂 行为档案' },
          { id: 'lab', label: '人设实验室', keywords: '实验室 沙盒 调试 预览 A/B 对比 评测 AI味 优化 提示词 slop 鱼八股 5维 AGI 回归' },
          { id: 'owner', label: '主人与熟人', keywords: '主人 画像 称呼 关系 分量 备注 习惯小本本 断言 跨平台 认人 绑定 审批' },
        ],
      },
      {
        id: 'memory', group: 'companion', icon: 'memory', label: '记忆与学习', desc: '五阶段长期记忆、健康诊所时光机与表达自学习',
        subtabs: [
          { id: 'items', label: '长期记忆', keywords: '记忆 核心记忆 淡忘 烙印 总结 检索 召回 图谱 五阶段' },
          { id: 'maintenance', label: '维护与导入', keywords: '诊所 自愈 时光机 回滚 聊天导入 JSONL 导出 擦除 Nonce 高危 Dreaming 做梦 ToM 信念 经验库' },
          { id: 'learning', label: '表达学习', keywords: '学习 梗 表达 黑话 自动采纳 抗洗脑 冷却 审查' },
        ],
      },
      {
        id: 'proactive', group: 'companion', icon: 'proactive', label: '主动与调度', desc: '单轨心跳总控、QQ 主动暖群与跨平台自主巡逛',
        subtabs: [
          { id: 'heartbeat', label: '单轨总控', keywords: '单轨 自主唤醒 心跳 省token 主动 总控 作息画像 目的引擎 决策' },
          { id: 'qq', label: 'QQ 主动与暖群', keywords: 'QQ 主动 早安 晚安 饭点 纪念日 话头 空闲搭话 暖群 冷场' },
          { id: 'community', label: '跨平台巡逛', keywords: '贴吧 签到 巡逛 读帖 B站 biliscroll 刷站 关键词 日报 字幕 限额' },
        ],
      },
      {
        id: 'qq', group: 'channels', icon: 'qq', label: 'QQ 与微信', desc: 'OneBot QQ、手机虚拟屏微信（双通道并存）、群聊与语音',
        subtabs: [
          { id: 'chat', label: '连接与私聊', keywords: 'OneBot QQ 防抖 分段 晚安 戳一戳 撤回 情绪 首字前 衔接 Milky 热备 容灾 协议' },
          { id: 'wechat', label: '微信渠道', keywords: '微信 WeChat 虚拟屏 ADB 私聊 群聊 通知 自由活动' },
          { id: 'groups', label: '群聊管理', keywords: '群聊 白名单 贴表情 空气守卫 LLM 唤醒 旁听 递话 体力槽 轮次守卫' },
          { id: 'social', label: '空间与状态', keywords: '签名 在线状态 空间 说说 动态 点赞 评论 正在输入' },
          { id: 'tts', label: '语音合成', keywords: '语音 TTS 说话 音频 GPT-SoVITS 试听 发语音 概率' },
        ],
      },
      {
        id: 'community', group: 'channels', icon: 'community', label: '社区渠道', desc: '贴吧账号风控白名单与 B站扫码登录刷站互动',
        subtabs: [
          { id: 'tieba_config', label: '贴吧配置', keywords: '贴吧 Cookie 白名单 签到 收件箱 带图回帖 权限' },
          { id: 'tieba_test', label: '贴吧测试', keywords: '贴吧 回帖 发帖 测试 读帖 轻量互动 带图' },
          { id: 'bili_config', label: 'B站配置', keywords: 'B站 bilibili 扫码 二维码 Cookie 权限 评论 点赞 投币 动态 私信' },
          { id: 'bili_scroll', label: 'B站刷站与日报', keywords: 'B站 biliscroll 字幕 日报 测试 评论 足迹 Outbox 收件箱' },
        ],
      },
      {
        id: 'stickers', group: 'channels', icon: 'stickers', label: '表情与梗图', desc: '语义向量表情库、抽象梗图与梗Wiki 工坊',
        subtabs: [
          { id: 'policy', label: '配图策略', keywords: '表情包 概率 向量 bge-m3 贴吧配图 主动贴 兜底' },
          { id: 'gallery', label: '表情画廊', keywords: '搜图 画廊 收藏表情 同步 分页' },
          { id: 'memes', label: '抽象梗图与梗Wiki', keywords: '梗图 梗Wiki 抽象 阴阳怪气 反转 上传 向量 主动发送' },
          { id: 'upload', label: '上传新图', keywords: '上传 添加 图片 表情' },
        ],
      },
      {
        id: 'devices', group: 'governance', icon: 'devices', label: '感官与手机', desc: '天气资讯、多模态 VLM 识图、ADB 手机操控与闸门审计',
        subtabs: [
          { id: 'perception', label: '世界感知与识图', keywords: '天气 节气 RSS 网页 感知 城市 多模态 识图 GIF 办公文档 探索' },
          { id: 'phone', label: '手机操控与虚拟屏', keywords: '手机 ADB 操控 截屏 亮屏 自动化 虚拟屏 子Agent 闸门 审计 DroidSpace' },
        ],
      },
      {
        id: 'system', group: 'governance', icon: 'system', label: '系统与运维', desc: '活动审计、Token 账本与模型路由、上下文压缩与备份',
        subtabs: [
          { id: 'audit', label: '活动审计', keywords: '审计 活动 Outbox 撤回 主动消息 QQ 贴吧 逛吧记录 发件' },
          { id: 'metrics', label: 'Token 与模型路由', keywords: '延迟 TTFT Token Cache KV 漂移 统计 诊断 宿主模型 路由 账本 云端 API TTS Embedding Vision Summary 复杂度 预算 Laya OTel 瀑布流' },
          { id: 'context', label: '上下文压缩', keywords: '压缩 上下文 摘要 token 阈值 保留 compaction LCM DAG 归档 无损' },
          { id: 'backup', label: '备份与恢复', keywords: '备份 SQLite 恢复 自动备份' },
        ],
      },
    ];

    const SEARCH_ENTRIES = MODULES.flatMap(m =>
      m.subtabs.map(st => ({
        modId: m.id,
        subId: st.id,
        icon: m.icon,
        modLabel: m.label,
        label: st.label,
        keywords: `${m.label} ${st.label} ${st.keywords}`,
      }))
    );

    const STAGE_META = {
      awake: { label: '清醒中', icon: '☀️', desc: '精神在线，随时可以聊' },
      napping: { label: '午休中', icon: '🛋️', desc: '正在小憩回血，发消息会柔声醒来' },
      sleeping: { label: '睡觉中', icon: '🌙', desc: '已经入睡，发消息会带着困意醒来' },
    };

    function useIsMobile() {
      const [isMobile, setIsMobile] = React.useState(() => (typeof window !== 'undefined' ? window.innerWidth < 820 : false));
      React.useEffect(() => {
        const onResize = () => setIsMobile(window.innerWidth < 820);
        window.addEventListener('resize', onResize);
        return () => window.removeEventListener('resize', onResize);
      }, []);
      return isMobile;
    }

    const V5_TYPE_META = {
      all: { label: '全部', color: '#2563eb' },
      preference: { label: '💗 偏好', color: '#d97706' },
      plan: { label: '📅 计划', color: '#0284c7' },
      fact: { label: '💡 事实', color: '#2563eb' },
      episode: { label: '🌿 经历', color: '#15803d' },
      meme: { label: '🎭 梗/称呼', color: '#9333ea' },
      profile: { label: '👤 画像', color: '#0f766e' },
      core_rule: { label: '📌 规则', color: '#dc2626' },
    };

    function LearningWorkbenchPanel(props) {
      const { theme, isMobile, cardStyle, inputStyle, btnStyle, badge, gridCols, setMsg, fmtTime } = props;

      const [tab, setTab] = React.useState('reviews'); // reviews | jargon | styles | persona | affection | settings
      const [busy, setBusy] = React.useState(false);
      const [errBanner, setErrBanner] = React.useState('');

      const [stats, setStats] = React.useState(null);
      const [cfg, setCfg] = React.useState(null);
      const [batches, setBatches] = React.useState([]);

      const [reviews, setReviews] = React.useState({ jargon: [], styles: [], persona: [] });
      const [jargons, setJargons] = React.useState([]);
      const [jargonFilter, setJargonFilter] = React.useState('');
      const [jargonKeyword, setJargonKeyword] = React.useState('');
      const [jargonPage, setJargonPage] = React.useState(1);
      const [newTerm, setNewTerm] = React.useState('');
      const [newTermMeaning, setNewTermMeaning] = React.useState('');
      const [newTermGlobal, setNewTermGlobal] = React.useState(true);

      const [stylesList, setStylesList] = React.useState([]);
      const [styleFilter, setStyleFilter] = React.useState('');
      const [styleKeyword, setStyleKeyword] = React.useState('');
      const [stylePage, setStylePage] = React.useState(1);
      const [newStyleKind, setNewStyleKind] = React.useState('expression');
      const [newStyleSit, setNewStyleSit] = React.useState('');
      const [newStyleLabel, setNewStyleLabel] = React.useState('');
      const [newStyleReply, setNewStyleReply] = React.useState('');
      const [newStyleMeaning, setNewStyleMeaning] = React.useState('');
      const [newStyleAvoid, setNewStyleAvoid] = React.useState('严肃求助、对方难过时');

      const [personaItems, setPersonaItems] = React.useState([]);
      const [personaBackups, setPersonaBackups] = React.useState([]);
      const [newPersonaTitle, setNewPersonaTitle] = React.useState('');
      const [newPersonaPatch, setNewPersonaPatch] = React.useState('');

      const [affections, setAffections] = React.useState([]);
      const [editAffId, setEditAffId] = React.useState(null);
      const [editAffScore, setEditAffScore] = React.useState('50');
      const [editAffMood, setEditAffMood] = React.useState('平和');
      const [editAffImp, setEditAffImp] = React.useState('');

      const [previewQuery, setPreviewQuery] = React.useState('');
      const [previewScope, setPreviewScope] = React.useState('global');
      const [previewUser, setPreviewUser] = React.useState('');
      const [previewOut, setPreviewOut] = React.useState(null);

      const learnReq = React.useCallback(async (path, opts = {}) => {
        const res = await fetch('/api/learning' + path, {
          cache: 'no-store',
          headers: { 'content-type': 'application/json', ...(opts.headers || {}) },
          ...opts,
        });
        const text = await res.text();
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch { json = null; }
        if (!res.ok) throw new Error((json && json.error) || `HTTP ${res.status}`);
        return json;
      }, []);

      const refreshAll = React.useCallback(async () => {
        try {
          setErrBanner('');
          const [stData, revData, jData, sData, pData, aData] = await Promise.all([
            learnReq('/stats'),
            learnReq('/reviews?status=pending'),
            learnReq('/jargon?limit=120' + (jargonFilter ? '&status=' + encodeURIComponent(jargonFilter) : '') + (jargonKeyword.trim() ? '&keyword=' + encodeURIComponent(jargonKeyword.trim()) : '')),
            learnReq('/styles?limit=120' + (styleFilter ? '&status=' + encodeURIComponent(styleFilter) : '') + (styleKeyword.trim() ? '&keyword=' + encodeURIComponent(styleKeyword.trim()) : '')),
            learnReq('/persona/reviews'),
            learnReq('/affection?limit=80'),
          ]);
          setStats(stData?.stats || null);
          setCfg(stData?.config || null);
          setBatches(Array.isArray(stData?.recentBatches) ? stData.recentBatches : []);
          setReviews({
            jargon: Array.isArray(revData?.jargon) ? revData.jargon : [],
            styles: Array.isArray(revData?.styles) ? revData.styles : [],
            persona: Array.isArray(revData?.persona) ? revData.persona : [],
          });
          setJargons(Array.isArray(jData?.items) ? jData.items : []);
          setStylesList(Array.isArray(sData?.items) ? sData.items : []);
          setPersonaItems(Array.isArray(pData?.items) ? pData.items : []);
          setPersonaBackups(Array.isArray(pData?.backups) ? pData.backups : []);
          setAffections(Array.isArray(aData?.items) ? aData.items : []);
        } catch (err) {
          setErrBanner('自学习引擎接口暂未就绪：' + String(err?.message || err));
        }
      }, [learnReq, jargonFilter, jargonKeyword, styleFilter, styleKeyword]);

      React.useEffect(() => {
        const timer = setTimeout(() => { refreshAll(); }, (jargonKeyword || styleKeyword) ? 220 : 0);
        return () => clearTimeout(timer);
      }, [refreshAll, jargonKeyword, styleKeyword]);

      const runAction = async (fn, okText) => {
        setBusy(true);
        try {
          await fn();
          if (okText) setMsg?.(okText);
          await refreshAll();
        } catch (err) {
          setErrBanner(String(err?.message || err));
        } finally {
          setBusy(false);
        }
      };

      const pillBtn = (active) => ({
        padding: '6px 12px',
        borderRadius: 999,
        border: '1px solid ' + (active ? theme.accent : theme.border),
        background: active ? theme.accent : theme.panelStrong,
        color: active ? '#fff' : theme.text,
        cursor: 'pointer',
        fontSize: 12.5,
        fontWeight: active ? 600 : 500,
      });

      const statBox = (label, value, color) => h('div', {
        style: {
          padding: '10px 12px',
          borderRadius: 12,
          background: theme.bg,
          border: '1px solid ' + theme.border,
          minWidth: 0,
        },
      },
        h('div', { style: { fontSize: 11.5, color: theme.sub } }, label),
        h('div', { style: { fontSize: 19, fontWeight: 700, color: color || theme.text, marginTop: 2 } }, value ?? 0)
      );

      const statusBadge = (st) => {
        const map = {
          approved: { label: '已批准', color: theme.ok },
          pending: { label: '待审查', color: theme.warn },
          rejected: { label: '已拒绝', color: theme.danger || '#d9534f' },
          reverted: { label: '已回滚', color: theme.sub },
        };
        const m = map[st] || { label: st, color: theme.sub };
        return badge(m.label, m.color);
      };

      const pendingTotal = stats?.totalPendingReviews || (reviews.jargon.length + reviews.styles.length + reviews.persona.length);

      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 12 } },
        errBanner && h('div', {
          style: {
            padding: '10px 14px',
            borderRadius: 12,
            border: '1px solid ' + (theme.danger || '#e5534b'),
            background: theme.panelStrong,
            color: theme.danger || '#e5534b',
            fontSize: 12.5,
          },
        }, errBanner),

        // 顶部概览与快捷操作
        h('div', { style: cardStyle },
          h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 } },
            h('div', null,
              h('strong', { style: { fontSize: 15 } }, '大肥鱼自学习工作台'),
              h('div', { style: { fontSize: 12, color: theme.sub, marginTop: 2 } },
                '黑话挖掘 · 表达与 Few-shot · 人格渐进演化（自动备份回滚） · 多用户社交好感度'
              )
            ),
            h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
              h('button', {
                style: btnStyle(true),
                disabled: busy,
                onClick: () => runAction(() => learnReq('/run', { method: 'POST', body: JSON.stringify({ force: true }) }), '已完成一轮自学习挖掘'),
              }, busy ? '执行中...' : '立即学习一轮'),
              h('button', {
                style: btnStyle(false),
                disabled: busy,
                onClick: () => runAction(async () => {
                  const r = await learnReq('/distill-mindsets', { method: 'POST', body: JSON.stringify({ minSamples: 2 }) });
                  setMsg?.(r.ok ? `已从 ${r.sampleCount || 0} 条案例提炼 ${r.created || 0} 条常驻思维心法（进入待审查队列）` : `暂未提炼：${r.reason || '样本不足'}`);
                }),
              }, '🧠 提炼思维心法'),
              h('button', {
                style: btnStyle(false),
                disabled: busy,
                onClick: () => runAction(async () => {
                  const r = await learnReq('/migrate-legacy', { method: 'POST', body: '{}' });
                  setMsg?.(`已迁移旧规则：黑话 ${r.jargonImported || 0} 条、表达 ${r.styleImported || 0} 条`);
                }),
              }, '迁移旧学习卡'),
              h('button', { style: btnStyle(false), disabled: busy, onClick: refreshAll }, '刷新')
            )
          ),
          h('div', { style: { ...gridCols(isMobile ? '1fr 1fr' : 'repeat(5, 1fr)'), gap: 8, marginTop: 12 } },
            statBox('待审查队列', pendingTotal, pendingTotal > 0 ? theme.warn : theme.ok),
            statBox('黑话词典 (已批准)', stats?.jargonApproved, theme.accent),
            statBox('表达 / Few-shot', stats?.styleApproved, theme.ok),
            statBox('人格微调补丁', stats?.personaApproved, theme.text),
            statBox('好感度档案', stats?.affectionUsers, theme.accent)
          ),
          h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 12 } },
            h('button', { style: pillBtn(tab === 'reviews'), onClick: () => setTab('reviews') }, `审查队列${pendingTotal ? ` (${pendingTotal})` : ''}`),
            h('button', { style: pillBtn(tab === 'jargon'), onClick: () => setTab('jargon') }, '黑话词典'),
            h('button', { style: pillBtn(tab === 'styles'), onClick: () => setTab('styles') }, '表达与 Few-shot'),
            h('button', { style: pillBtn(tab === 'persona'), onClick: () => setTab('persona') }, '人格演化'),
            h('button', { style: pillBtn(tab === 'affection'), onClick: () => setTab('affection') }, '社交好感度'),
            h('button', { style: pillBtn(tab === 'settings'), onClick: () => setTab('settings') }, '设置与日志')
          )
        ),

        // 1. 统一审查队列
        tab === 'reviews' && h('div', { style: { display: 'flex', flexDirection: 'column', gap: 12 } },
          pendingTotal === 0 && h('div', { style: { ...cardStyle, textAlign: 'center', color: theme.sub, padding: '24px 14px' } },
            '当前没有待审查项，所有黑话、表达与人格微调都已处理完毕。'
          ),

          reviews.jargon.length > 0 && h('div', { style: cardStyle },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 } },
              h('strong', null, `待审查黑话 (${reviews.jargon.length})`),
              h('button', {
                style: btnStyle(true),
                disabled: busy,
                onClick: () => runAction(() => learnReq('/reviews/batch', { method: 'POST', body: JSON.stringify({ type: 'jargon', ids: reviews.jargon.map(x => x.id), action: 'approve' }) }), '已全部批准待审黑话'),
              }, '全部批准')
            ),
            ...reviews.jargon.map(item => h('div', { key: item.id, style: { padding: '8px 0', borderBottom: '1px solid ' + theme.border, fontSize: 12.5 } },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
                h('div', null, h('strong', null, `「${item.term}」`), ' ', badge(`置信 ${Math.round((item.confidence || 0) * 100)}%`), ' ', h('span', { style: { color: theme.sub, fontSize: 11.5 } }, `出现 ${item.occurrences} 次 · ${item.scope_id}`)),
                h('div', { style: { display: 'flex', gap: 6 } },
                  h('button', { style: btnStyle(true), disabled: busy, onClick: () => runAction(() => learnReq(`/jargon/${encodeURIComponent(item.id)}/approve`, { method: 'POST' }), `已批准黑话「${item.term}」`) }, '批准'),
                  h('button', { style: btnStyle(false, true), disabled: busy, onClick: () => runAction(() => learnReq(`/jargon/${encodeURIComponent(item.id)}/reject`, { method: 'POST' }), `已拒绝黑话「${item.term}」`) }, '拒绝')
                )
              ),
              h('div', { style: { marginTop: 4 } }, item.meaning || '暂无释义'),
              item.context_sample && h('div', { style: { color: theme.sub, fontSize: 11.5, marginTop: 2 } }, `语境：${item.context_sample}`)
            ))
          ),

          reviews.styles.length > 0 && h('div', { style: cardStyle },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 } },
              h('strong', null, `待审查表达 / Few-shot (${reviews.styles.length})`),
              h('button', {
                style: btnStyle(true),
                disabled: busy,
                onClick: () => runAction(() => learnReq('/reviews/batch', { method: 'POST', body: JSON.stringify({ type: 'style', ids: reviews.styles.map(x => x.id), action: 'approve' }) }), '已全部批准待审表达'),
              }, '全部批准')
            ),
            ...reviews.styles.map(item => h('div', { key: item.id, style: { padding: '8px 0', borderBottom: '1px solid ' + theme.border, fontSize: 12.5 } },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
                h('div', null, badge(item.kind), ' ', h('strong', null, `「${item.label}」`), item.situation && h('span', { style: { color: theme.sub } }, ` · ${item.situation}`)),
                h('div', { style: { display: 'flex', gap: 6 } },
                  h('button', { style: btnStyle(true), disabled: busy, onClick: () => runAction(() => learnReq(`/styles/${encodeURIComponent(item.id)}/approve`, { method: 'POST' }), `已批准表达「${item.label}」`) }, '批准'),
                  h('button', { style: btnStyle(false, true), disabled: busy, onClick: () => runAction(() => learnReq(`/styles/${encodeURIComponent(item.id)}/reject`, { method: 'POST' }), `已拒绝表达「${item.label}」`) }, '拒绝')
                )
              ),
              item.example_reply && h('div', { style: { marginTop: 4 } }, `示范：${item.example_reply}`),
              item.meaning && h('div', { style: { color: theme.sub, fontSize: 11.5, marginTop: 2 } }, item.meaning)
            ))
          ),

          reviews.persona.length > 0 && h('div', { style: cardStyle },
            h('strong', null, `待审查人格演化提案 (${reviews.persona.length})`),
            ...reviews.persona.map(item => h('div', { key: item.id, style: { padding: '10px 0', borderBottom: '1px solid ' + theme.border, fontSize: 12.5 } },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
                h('div', null, h('strong', null, item.title), ' ', badge(`置信 ${Math.round((item.confidence || 0) * 100)}%`)),
                h('div', { style: { display: 'flex', gap: 6 } },
                  h('button', { style: btnStyle(true), disabled: busy, onClick: () => runAction(() => learnReq(`/persona/reviews/${encodeURIComponent(item.id)}/approve`, { method: 'POST' }), `已自动备份并批准人格补丁「${item.title}」`) }, '备份并批准'),
                  h('button', { style: btnStyle(false, true), disabled: busy, onClick: () => runAction(() => learnReq(`/persona/reviews/${encodeURIComponent(item.id)}/reject`, { method: 'POST' }), `已拒绝提案「${item.title}」`) }, '拒绝')
                )
              ),
              h('div', { style: { marginTop: 4 } }, item.proposed_patch),
              item.reason && h('div', { style: { color: theme.sub, fontSize: 11.5, marginTop: 2 } }, `理由：${item.reason}`)
            ))
          )
        ),

        // 2. 黑话词典
        tab === 'jargon' && h('div', { style: { display: 'flex', flexDirection: 'column', gap: 12 } },
          h('div', { style: cardStyle },
            h('strong', null, '新增黑话 / 群梗词条'),
            h('div', { style: { ...gridCols(isMobile ? '1fr' : '160px 1fr auto auto'), gap: 8, marginTop: 8, alignItems: 'center' } },
              h('input', { style: inputStyle, placeholder: '黑话词条（如 yyds）', value: newTerm, onChange: e => setNewTerm(e.target.value) }),
              h('input', { style: inputStyle, placeholder: '通俗解释与使用语境', value: newTermMeaning, onChange: e => setNewTermMeaning(e.target.value) }),
              h('label', { style: { fontSize: 12, display: 'flex', alignItems: 'center', gap: 4 } },
                h('input', { type: 'checkbox', checked: newTermGlobal, onChange: e => setNewTermGlobal(e.target.checked) }), '全局生效'
              ),
              h('button', {
                style: btnStyle(true),
                disabled: busy || !newTerm.trim(),
                onClick: () => runAction(async () => {
                  await learnReq('/jargon', { method: 'POST', body: JSON.stringify({ term: newTerm.trim(), meaning: newTermMeaning.trim(), isGlobal: newTermGlobal, status: 'approved' }) });
                  setNewTerm(''); setNewTermMeaning('');
                }, '已添加黑话词条'),
              }, '添加')
            )
          ),
          h('div', { style: cardStyle },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 8 } },
              h('strong', null, `黑话词典 · ${jargons.length} 条`),
              h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
                h('select', { style: { ...inputStyle, width: 110 }, value: jargonFilter, onChange: e => { setJargonFilter(e.target.value); setJargonPage(1); } },
                  h('option', { value: '' }, '全部状态'),
                  h('option', { value: 'approved' }, '已批准'),
                  h('option', { value: 'pending' }, '待审查'),
                  h('option', { value: 'rejected' }, '已拒绝')
                ),
                h('input', { style: { ...inputStyle, width: 160 }, placeholder: '搜索词条或解释...', value: jargonKeyword, onChange: e => { setJargonKeyword(e.target.value); setJargonPage(1); } })
              )
            ),
            ...(() => {
              const pageSize = 12;
              const totalPages = Math.max(1, Math.ceil(jargons.length / pageSize));
              const safePage = Math.min(jargonPage, totalPages);
              const slice = jargons.slice((safePage - 1) * pageSize, safePage * pageSize);
              return [
                ...slice.map(item => h('div', { key: item.id, style: { padding: '8px 0', borderBottom: '1px solid ' + theme.border, fontSize: 12.5 } },
                  h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
                    h('div', null, statusBadge(item.status), ' ', h('strong', null, `「${item.term}」`), ' ', h('span', { style: { color: theme.sub, fontSize: 11.5 } }, `命中 ${item.use_count || 0} 次 · 出现 ${item.occurrences || 1} 次 · ${item.is_global ? '全局' : item.scope_id}`)),
                    h('div', { style: { display: 'flex', gap: 6 } },
                      item.status !== 'approved' && h('button', { style: btnStyle(false), disabled: busy, onClick: () => runAction(() => learnReq(`/jargon/${encodeURIComponent(item.id)}/approve`, { method: 'POST' }), '已批准') }, '批准'),
                      item.status !== 'rejected' && h('button', { style: btnStyle(false), disabled: busy, onClick: () => runAction(() => learnReq(`/jargon/${encodeURIComponent(item.id)}/reject`, { method: 'POST' }), '已禁用') }, '禁用'),
                      h('button', { style: btnStyle(false, true), disabled: busy, onClick: () => runAction(() => learnReq(`/jargon/${encodeURIComponent(item.id)}`, { method: 'DELETE' }), '已删除') }, '删')
                    )
                  ),
                  h('div', { style: { color: theme.sub, fontSize: 12, marginTop: 3 } }, item.meaning || '暂无解释')
                )),
                jargons.length > pageSize && h('div', { key: 'jargon-pager', className: 'df-pager' },
                  h('span', null, `第 ${safePage} / ${totalPages} 页 · 共 ${jargons.length} 条`),
                  h('div', { style: { display: 'flex', gap: 6 } },
                    h('button', { style: btnStyle(false), disabled: safePage <= 1, onClick: () => setJargonPage(1) }, '首页'),
                    h('button', { style: btnStyle(false), disabled: safePage <= 1, onClick: () => setJargonPage(safePage - 1) }, '上一页'),
                    h('button', { style: btnStyle(false), disabled: safePage >= totalPages, onClick: () => setJargonPage(safePage + 1) }, '下一页'),
                    h('button', { style: btnStyle(false), disabled: safePage >= totalPages, onClick: () => setJargonPage(totalPages) }, '末页')
                  )
                ),
              ];
            })()
          )
        ),

        // 3. 表达与 Few-shot
        tab === 'styles' && h('div', { style: { display: 'flex', flexDirection: 'column', gap: 12 } },
          h('div', { style: cardStyle },
            h('strong', null, '手动教学表达 / Few-shot（聊天内也可发：/remember 语境 => 表达）'),
            h('div', { style: { ...gridCols(isMobile ? '1fr' : '130px 1fr 1fr'), gap: 8, marginTop: 8 } },
              h('select', { style: inputStyle, value: newStyleKind, onChange: e => setNewStyleKind(e.target.value) },
                h('option', { value: 'expression' }, '常用表达'),
                h('option', { value: 'few_shot' }, 'Few-shot 示范'),
                h('option', { value: 'style' }, '语气风格')
              ),
              h('input', { style: inputStyle, placeholder: '适用情境（如：吐槽太离谱）', value: newStyleSit, onChange: e => setNewStyleSit(e.target.value) }),
              h('input', { style: inputStyle, placeholder: '说法 / 标题（如：何意味）', value: newStyleLabel, onChange: e => setNewStyleLabel(e.target.value) })
            ),
            h('div', { style: { ...gridCols(isMobile ? '1fr' : '1fr 1fr 1fr'), gap: 8, marginTop: 8 } },
              h('input', { style: inputStyle, placeholder: '自然示范回复（可选）', value: newStyleReply, onChange: e => setNewStyleReply(e.target.value) }),
              h('input', { style: inputStyle, placeholder: '含义或语气说明', value: newStyleMeaning, onChange: e => setNewStyleMeaning(e.target.value) }),
              h('input', { style: inputStyle, placeholder: '避用情境', value: newStyleAvoid, onChange: e => setNewStyleAvoid(e.target.value) })
            ),
            h('div', { style: { marginTop: 8 } },
              h('button', {
                style: btnStyle(true),
                disabled: busy || !newStyleLabel.trim(),
                onClick: () => runAction(async () => {
                  await learnReq('/styles', {
                    method: 'POST',
                    body: JSON.stringify({
                      kind: newStyleKind,
                      situation: newStyleSit.trim(),
                      label: newStyleLabel.trim(),
                      exampleReply: newStyleReply.trim(),
                      meaning: newStyleMeaning.trim(),
                      avoidIn: newStyleAvoid.trim(),
                      status: 'approved',
                    }),
                  });
                  setNewStyleSit(''); setNewStyleLabel(''); setNewStyleReply(''); setNewStyleMeaning('');
                }, '已写入表达库'),
              }, '加入表达库')
            )
          ),
          h('div', { style: cardStyle },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 8 } },
              h('strong', null, `表达与 Few-shot 样本 · ${stylesList.length} 条`),
              h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
                h('select', { style: { ...inputStyle, width: 110 }, value: styleFilter, onChange: e => { setStyleFilter(e.target.value); setStylePage(1); } },
                  h('option', { value: '' }, '全部状态'),
                  h('option', { value: 'approved' }, '已批准'),
                  h('option', { value: 'pending' }, '待审查'),
                  h('option', { value: 'rejected' }, '已拒绝')
                ),
                h('input', { style: { ...inputStyle, width: 160 }, placeholder: '搜索表达或情境...', value: styleKeyword, onChange: e => { setStyleKeyword(e.target.value); setStylePage(1); } })
              )
            ),
            ...(() => {
              const pageSize = 12;
              const totalPages = Math.max(1, Math.ceil(stylesList.length / pageSize));
              const safePage = Math.min(stylePage, totalPages);
              const slice = stylesList.slice((safePage - 1) * pageSize, safePage * pageSize);
              return [
                ...slice.map(item => h('div', { key: item.id, style: { padding: '8px 0', borderBottom: '1px solid ' + theme.border, fontSize: 12.5 } },
                  h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
                    h('div', null, statusBadge(item.status), ' ', badge(item.kind), ' ', h('strong', null, `「${item.label}」`), item.situation && h('span', { style: { color: theme.sub } }, ` · ${item.situation}`), ' ', h('span', { style: { color: theme.sub, fontSize: 11.5 } }, `使用 ${item.use_count || 0} 次`)),
                    h('div', { style: { display: 'flex', gap: 6 } },
                      item.status !== 'approved' && h('button', { style: btnStyle(false), disabled: busy, onClick: () => runAction(() => learnReq(`/styles/${encodeURIComponent(item.id)}/approve`, { method: 'POST' }), '已批准') }, '批准'),
                      h('button', { style: btnStyle(false), disabled: busy, onClick: () => runAction(() => learnReq(`/styles/${encodeURIComponent(item.id)}/penalize`, { method: 'POST' }), '已冷却 24 小时') }, '冷却'),
                      h('button', { style: btnStyle(false, true), disabled: busy, onClick: () => runAction(() => learnReq(`/styles/${encodeURIComponent(item.id)}`, { method: 'DELETE' }), '已删除') }, '删')
                    )
                  ),
                  item.example_reply && h('div', { style: { marginTop: 3 } }, `示范：${item.example_reply}`),
                  item.meaning && h('div', { style: { color: theme.sub, fontSize: 12, marginTop: 2 } }, item.meaning)
                )),
                stylesList.length > pageSize && h('div', { key: 'style-pager', className: 'df-pager' },
                  h('span', null, `第 ${safePage} / ${totalPages} 页 · 共 ${stylesList.length} 条`),
                  h('div', { style: { display: 'flex', gap: 6 } },
                    h('button', { style: btnStyle(false), disabled: safePage <= 1, onClick: () => setStylePage(1) }, '首页'),
                    h('button', { style: btnStyle(false), disabled: safePage <= 1, onClick: () => setStylePage(safePage - 1) }, '上一页'),
                    h('button', { style: btnStyle(false), disabled: safePage >= totalPages, onClick: () => setStylePage(safePage + 1) }, '下一页'),
                    h('button', { style: btnStyle(false), disabled: safePage >= totalPages, onClick: () => setStylePage(totalPages) }, '末页')
                  )
                ),
              ];
            })()
          )
        ),

        // 4. 人格演化与备份回滚
        tab === 'persona' && h('div', { style: { display: 'flex', flexDirection: 'column', gap: 12 } },
          h('div', { style: cardStyle },
            h('strong', null, '新增增量风格微调提案（不会覆盖核心人设）'),
            h('div', { style: { ...gridCols(isMobile ? '1fr' : '180px 1fr auto'), gap: 8, marginTop: 8 } },
              h('input', { style: inputStyle, placeholder: '补丁标题（如：深夜更温柔）', value: newPersonaTitle, onChange: e => setNewPersonaTitle(e.target.value) }),
              h('input', { style: inputStyle, placeholder: '具体风格补丁内容...', value: newPersonaPatch, onChange: e => setNewPersonaPatch(e.target.value) }),
              h('button', {
                style: btnStyle(true),
                disabled: busy || !newPersonaPatch.trim(),
                onClick: () => runAction(async () => {
                  await learnReq('/persona/reviews', { method: 'POST', body: JSON.stringify({ title: newPersonaTitle.trim() || '手动风格微调', proposedPatch: newPersonaPatch.trim() }) });
                  setNewPersonaTitle(''); setNewPersonaPatch('');
                }, '已提交人格微调提案（待审查批准）'),
              }, '提交提案')
            )
          ),
          h('div', { style: cardStyle },
            h('strong', null, `人格演化记录 · ${personaItems.length} 条`),
            personaItems.length === 0 && h('div', { style: { color: theme.sub, fontSize: 12.5, marginTop: 8 } }, '暂无人格演化记录。'),
            ...personaItems.map(item => h('div', { key: item.id, style: { padding: '8px 0', borderBottom: '1px solid ' + theme.border, fontSize: 12.5 } },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
                h('div', null, statusBadge(item.status), ' ', h('strong', null, item.title)),
                h('div', { style: { display: 'flex', gap: 6 } },
                  item.status === 'pending' && h('button', { style: btnStyle(true), disabled: busy, onClick: () => runAction(() => learnReq(`/persona/reviews/${encodeURIComponent(item.id)}/approve`, { method: 'POST' }), '已备份并批准生效') }, '备份并批准'),
                  item.status === 'approved' && h('button', { style: btnStyle(false), disabled: busy, onClick: () => runAction(() => learnReq(`/persona/reviews/${encodeURIComponent(item.id)}/revert`, { method: 'POST' }), '已回滚停用') }, '停用回滚'),
                  h('button', { style: btnStyle(false, true), disabled: busy, onClick: () => runAction(() => learnReq(`/persona/reviews/${encodeURIComponent(item.id)}`, { method: 'DELETE' }), '已删除') }, '删')
                )
              ),
              h('div', { style: { marginTop: 4 } }, item.proposed_patch),
              item.reason && h('div', { style: { color: theme.sub, fontSize: 11.5, marginTop: 2 } }, `理由：${item.reason}`)
            ))
          ),
          h('div', { style: cardStyle },
            h('strong', null, `自动备份快照 · ${personaBackups.length} 份`),
            personaBackups.length === 0 && h('div', { style: { color: theme.sub, fontSize: 12.5, marginTop: 8 } }, '批准人格演化补丁时会自动创建快照，支持一键回滚。'),
            ...personaBackups.map(b => h('div', { key: b.id, style: { padding: '8px 0', borderBottom: '1px solid ' + theme.border, fontSize: 12.5, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
              h('div', null, h('strong', null, b.reason || '自动备份'), ' ', h('span', { style: { color: theme.sub, fontSize: 11.5 } }, `${fmtTime ? fmtTime(b.created_at) : new Date(b.created_at).toLocaleString()} · 含 ${(b.active_patches || []).length} 条生效补丁`)),
              h('button', { style: btnStyle(false), disabled: busy, onClick: () => runAction(() => learnReq(`/persona/backups/${encodeURIComponent(b.id)}/restore`, { method: 'POST' }), '已恢复到该快照状态') }, '恢复此快照')
            ))
          )
        ),

        // 5. 社交好感度
        tab === 'affection' && h('div', { style: cardStyle },
          h('strong', null, `多用户社交好感度档案 · ${affections.length} 人`),
          h('div', { style: { fontSize: 12, color: theme.sub, marginTop: 2, marginBottom: 10 } }, '聊天内发送「陪伴 好感度」或「陪伴群 好感度」可随时查询；关系等级：戒备 / 初识 / 熟人 / 好友 / 挚友 / 挚爱'),
          affections.length === 0 && h('div', { style: { color: theme.sub, fontSize: 12.5, padding: '12px 0' } }, '还没有互动好感度记录，收到消息后会自动累计。'),
          ...affections.map(a => {
            const pct = Math.max(0, Math.min(100, Number(a.score || 0)));
            const isEditing = editAffId === a.id;
            return h('div', { key: a.id, style: { padding: '10px 0', borderBottom: '1px solid ' + theme.border, fontSize: 12.5 } },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
                h('div', null,
                  badge(a.level || '初识', pct >= 78 ? theme.ok : pct >= 52 ? theme.accent : theme.warn), ' ',
                  h('strong', null, a.user_name || a.user_id), ' ',
                  h('span', { style: { color: theme.sub, fontSize: 11.5 } }, `${a.scope_id} · 互动 ${a.interaction_count} 次（暖心 ${a.positive_count} / 别扭 ${a.negative_count}） · 氛围：${a.mood_tag || '平和'}`)
                ),
                h('div', { style: { display: 'flex', gap: 6, alignItems: 'center' } },
                  h('strong', { style: { color: theme.accent } }, `${pct.toFixed(1)} / 100`),
                  h('button', {
                    style: btnStyle(false),
                    onClick: () => {
                      if (isEditing) { setEditAffId(null); return; }
                      setEditAffId(a.id);
                      setEditAffScore(String(pct));
                      setEditAffMood(a.mood_tag || '平和');
                      setEditAffImp(a.impression || '');
                    },
                  }, isEditing ? '取消' : '调整')
                )
              ),
              h('div', { style: { height: 6, borderRadius: 999, background: theme.bg, overflow: 'hidden', marginTop: 6 } },
                h('div', { style: { width: `${pct}%`, height: '100%', background: theme.accent, borderRadius: 999 } })
              ),
              a.impression && !isEditing && h('div', { style: { color: theme.sub, fontSize: 12, marginTop: 4 } }, `印象：${a.impression}`),
              isEditing && h('div', { style: { ...gridCols(isMobile ? '1fr' : '110px 140px 1fr auto'), gap: 8, marginTop: 8 } },
                h('input', { style: inputStyle, type: 'number', min: 0, max: 100, value: editAffScore, onChange: e => setEditAffScore(e.target.value), placeholder: '分数' }),
                h('input', { style: inputStyle, value: editAffMood, onChange: e => setEditAffMood(e.target.value), placeholder: '氛围标签' }),
                h('input', { style: inputStyle, value: editAffImp, onChange: e => setEditAffImp(e.target.value), placeholder: '印象备注' }),
                h('button', {
                  style: btnStyle(true),
                  disabled: busy,
                  onClick: () => runAction(async () => {
                    const parsedScore = Number(editAffScore);
                    if (!Number.isFinite(parsedScore)) throw new Error('请输入有效的好感度分数 (0~100)');
                    await learnReq('/affection', {
                      method: 'POST',
                      body: JSON.stringify({ scopeId: a.scope_id, userId: a.user_id, userName: a.user_name, score: Math.max(0, Math.min(100, parsedScore)), moodTag: editAffMood, impression: editAffImp }),
                    });
                    setEditAffId(null);
                  }, '已更新好感度档案'),
                }, '保存')
              )
            );
          })
        ),

        // 6. 设置、注入预览与批次日志
        tab === 'settings' && h('div', { style: { display: 'flex', flexDirection: 'column', gap: 12 } },
          cfg && h('div', { style: cardStyle },
            h('strong', null, '自学习引擎开关与参数'),
            h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 14, marginTop: 10, fontSize: 12.5 } },
              ...[
                ['enabled', '总开关'],
                ['jargonEnabled', '黑话挖掘与注入'],
                ['styleEnabled', '表达与 Few-shot'],
                ['personaEvolutionEnabled', '人格渐进演化'],
                ['affectionEnabled', '多用户社交好感度'],
                ['autoApproveHighConfidence', '高置信度自动批准'],
              ].map(([k, label]) => h('label', { key: k, style: { display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer' } },
                h('input', { type: 'checkbox', checked: Boolean(cfg[k]), onChange: e => setCfg({ ...cfg, [k]: e.target.checked }) }),
                label
              ))
            ),
            h('div', { style: { ...gridCols(isMobile ? '1fr' : '1fr 1fr 1fr'), gap: 8, marginTop: 10 } },
              h('div', null, h('div', { style: { fontSize: 11.5, color: theme.sub, marginBottom: 4 } }, '自动批准置信阈值 (0~1)'), h('input', { style: inputStyle, type: 'number', step: '0.02', min: 0.5, max: 1, value: cfg.autoApproveThreshold ?? 0.88, onChange: e => setCfg({ ...cfg, autoApproveThreshold: Number(e.target.value) }) })),
              h('div', null, h('div', { style: { fontSize: 11.5, color: theme.sub, marginBottom: 4 } }, '触发挖掘最小消息数'), h('input', { style: inputStyle, type: 'number', min: 2, max: 100, value: cfg.batchMinMessages ?? 10, onChange: e => setCfg({ ...cfg, batchMinMessages: Number(e.target.value) }) })),
              h('div', null, h('div', { style: { fontSize: 11.5, color: theme.sub, marginBottom: 4 } }, '黑话预筛最少出现次数'), h('input', { style: inputStyle, type: 'number', min: 1, max: 20, value: cfg.jargonMinOccurrences ?? 2, onChange: e => setCfg({ ...cfg, jargonMinOccurrences: Number(e.target.value) }) }))
            ),
            h('div', { style: { marginTop: 10, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
              h('button', {
                style: btnStyle(true),
                disabled: busy,
                onClick: () => runAction(() => {
                  const { summaryProvider: _omitSp, ...safeCfg } = cfg || {};
                  return learnReq('/config', { method: 'PUT', body: JSON.stringify(safeCfg) });
                }, '已保存自学习引擎配置'),
              }, '保存配置'),
              h('span', { style: { fontSize: 12, color: theme.sub } }, `当前提炼模型：${cfg.summaryProvider?.model || 'hy4flash'}`)
            )
          ),
          h('div', { style: cardStyle },
            h('strong', null, '回复前注入预览测试'),
            h('div', { style: { ...gridCols(isMobile ? '1fr' : '1fr 150px 150px auto'), gap: 8, marginTop: 8 } },
              h('input', { style: inputStyle, placeholder: '输入一条模拟用户消息测试命中效果...', value: previewQuery, onChange: e => setPreviewQuery(e.target.value) }),
              h('input', { style: inputStyle, placeholder: 'scopeId (如 global)', value: previewScope, onChange: e => setPreviewScope(e.target.value) }),
              h('input', { style: inputStyle, placeholder: 'userId (可选)', value: previewUser, onChange: e => setPreviewUser(e.target.value) }),
              h('button', {
                style: btnStyle(true),
                disabled: busy,
                onClick: async () => {
                  try {
                    const r = await learnReq('/preview-injection', { method: 'POST', body: JSON.stringify({ query: previewQuery, scopeId: previewScope || 'global', userId: previewUser }) });
                    setPreviewOut(r);
                  } catch (err) { setErrBanner(String(err?.message || err)); }
                },
              }, '测试命中')
            ),
            previewOut && h('pre', { style: { marginTop: 10, padding: 10, borderRadius: 10, background: theme.bg, border: '1px solid ' + theme.border, fontSize: 12, whiteSpace: 'pre-wrap', overflowX: 'auto' } },
              previewOut.promptBlock || '（本轮未命中任何黑话、表达、人格微调或好感度记录）'
            )
          ),
          h('div', { style: cardStyle },
            h('strong', null, `最近学习批次日志 · ${batches.length} 条`),
            batches.length === 0 && h('div', { style: { color: theme.sub, fontSize: 12.5, marginTop: 6 } }, '暂无学习批次日志。'),
            ...batches.map(b => h('div', { key: b.id, style: { padding: '6px 0', borderBottom: '1px solid ' + theme.border, fontSize: 12, display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' } },
              h('div', null, badge(b.batch_type, b.status === 'ok' ? theme.ok : theme.warn), ' ', h('span', null, b.detail || b.status)),
              h('span', { style: { color: theme.sub } }, `${b.scope_id} · ${b.latency_ms}ms · ${fmtTime ? fmtTime(b.created_at) : new Date(b.created_at).toLocaleTimeString()}`)
            ))
          )
        )
      );
    }

    function TavernPersonaPanel(props) {
      const { theme, isMobile, cardStyle, inputStyle, btnStyle, badge, gridCols, setMsg, onSaved } = props;
      const [subTab, setSubTab] = React.useState('blocks'); // blocks | lorebook | preview | card
      const [tavern, setTavern] = React.useState(null);
      const [summaries, setSummaries] = React.useState({});
      const [loading, setLoading] = React.useState(false);
      const [saving, setSaving] = React.useState(false);
      const [expandedIds, setExpandedIds] = React.useState({});
      const [previewScene, setPreviewScene] = React.useState('private');
      const [previewQuery, setPreviewQuery] = React.useState('大肥鱼，今天吃啥呀');
      const [previewRes, setPreviewRes] = React.useState(null);
      const [importText, setImportText] = React.useState('');
      const [exportText, setExportText] = React.useState('');

      const SCENE_META = [
        { id: 'all', label: '全渠道' },
        { id: 'private', label: 'QQ私聊' },
        { id: 'group', label: 'QQ群聊' },
        { id: 'tieba', label: '贴吧' },
        { id: 'bilibili', label: 'B站' },
      ];

      const loadState = async () => {
        setLoading(true);
        try {
          const r = await fetch(`${API}/tavern/state`);
          const j = await r.json();
          if (j.ok && j.tavern) {
            setTavern(j.tavern);
            setSummaries(j.summaries || {});
          }
        } catch (err) {
          setMsg?.(`加载酒馆人格失败：${err.message || err}`);
        } finally {
          setLoading(false);
        }
      };

      React.useEffect(() => { loadState(); }, []);

      const activePreset = tavern
        ? (tavern.presets.find(p => p.id === tavern.active_preset_id) || tavern.presets[0])
        : null;

      const updatePreset = (updater) => {
        setTavern(prev => {
          if (!prev) return prev;
          const nextPresets = prev.presets.map(p => (p.id === prev.active_preset_id ? updater(p) : p));
          return { ...prev, presets: nextPresets };
        });
      };

      const toggleSceneIn = (scenes, sid) => {
        const cur = Array.isArray(scenes) ? scenes : ['all'];
        if (sid === 'all') return ['all'];
        const withoutAll = cur.filter(x => x !== 'all');
        const next = withoutAll.includes(sid) ? withoutAll.filter(x => x !== sid) : [...withoutAll, sid];
        return next.length ? next : ['all'];
      };

      const saveTavern = async () => {
        if (!tavern) return;
        setSaving(true);
        try {
          const r = await fetch(`${API}/tavern/save`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ tavern, save_backup: true }),
          });
          const j = await r.json();
          if (!j.ok) throw new Error(j.error || '保存失败');
          setTavern(j.tavern);
          setMsg?.('已保存酒馆模块化人格预设（已自动备份快照）');
          await loadState();
          onSaved?.();
        } catch (err) {
          setMsg?.(`保存失败：${err.message || err}`);
        } finally {
          setSaving(false);
        }
      };

      const runPreview = async (sc = previewScene, q = previewQuery) => {
        if (!tavern) return;
        setSaving(true);
        try {
          const r = await fetch(`${API}/tavern/preview`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ scene: sc, query: q, tavern }),
          });
          const j = await r.json();
          if (j.ok) setPreviewRes(j.compiled);
        } catch (err) {
          setMsg?.(`预览失败：${err.message || err}`);
        } finally {
          setSaving(false);
        }
      };

      const handleExportCard = async () => {
        try {
          const r = await fetch(`${API}/tavern/export-card`);
          const j = await r.json();
          if (j.ok && j.card) {
            const txt = JSON.stringify(j.card, null, 2);
            setExportText(txt);
            if (navigator.clipboard?.writeText) {
              navigator.clipboard.writeText(txt).catch(() => {});
              setMsg?.('已生成 SillyTavern V2 角色卡 JSON 并复制到剪贴板');
            }
          }
        } catch (err) {
          setMsg?.(`导出失败：${err.message || err}`);
        }
      };

      const handleImportCard = async () => {
        if (!importText.trim()) return;
        setSaving(true);
        try {
          const parsed = JSON.parse(importText);
          const r = await fetch(`${API}/tavern/import-card`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ card: parsed, activate: true }),
          });
          const j = await r.json();
          if (!j.ok) throw new Error(j.error || '导入失败');
          setTavern(j.tavern);
          setImportText('');
          setSubTab('blocks');
          setMsg?.(`导入成功：预设「${j.imported_preset?.name || ''}」+ ${j.imported_lore_count || 0} 条世界书`);
          onSaved?.();
        } catch (err) {
          setMsg?.(`导入失败：${err.message || err}`);
        } finally {
          setSaving(false);
        }
      };

      const moveBlock = (idx, delta) => {
        updatePreset(p => {
          const arr = [...(p.blocks || [])];
          const to = idx + delta;
          if (to < 0 || to >= arr.length) return p;
          const [item] = arr.splice(idx, 1);
          arr.splice(to, 0, item);
          return { ...p, blocks: arr };
        });
      };

      const addBlock = () => {
        const nid = `blk_${Math.random().toString(36).slice(2, 10)}`;
        updatePreset(p => ({
          ...p,
          blocks: [...(p.blocks || []), {
            id: nid,
            title: '新提示词积木',
            enabled: true,
            position: 'system',
            scenes: ['all'],
            content: '',
          }],
        }));
        setExpandedIds(prev => ({ ...prev, [nid]: true }));
      };

      const addLore = () => {
        const nid = `lore_${Math.random().toString(36).slice(2, 10)}`;
        setTavern(prev => ({
          ...prev,
          lorebook: [{
            id: nid,
            title: '新世界书条目',
            enabled: true,
            constant: false,
            keys: ['关键词1', '关键词2'],
            scenes: ['all'],
            priority: 60,
            position: 'post_history',
            content: '',
          }, ...(prev.lorebook || [])],
        }));
      };

      const clonePreset = () => {
        if (!activePreset) return;
        const nid = `preset_${Math.random().toString(36).slice(2, 10)}`;
        const copy = JSON.parse(JSON.stringify(activePreset));
        copy.id = nid;
        copy.name = `${activePreset.name} (副本)`;
        setTavern(prev => ({ ...prev, active_preset_id: nid, presets: [...prev.presets, copy] }));
      };

      const deletePreset = () => {
        if (!tavern || tavern.presets.length <= 1) return;
        const nextList = tavern.presets.filter(p => p.id !== tavern.active_preset_id);
        setTavern(prev => ({ ...prev, active_preset_id: nextList[0].id, presets: nextList }));
      };

      if (loading || !tavern || !activePreset) {
        return h('div', { style: cardStyle }, '正在加载酒馆式人格工作台...');
      }

      const sceneChips = (scenes, onToggle) => h('div', { style: { display: 'flex', gap: 4, flexWrap: 'wrap' } },
        SCENE_META.map(sc => {
          const active = (scenes || ['all']).includes(sc.id);
          return h('button', {
            key: sc.id,
            type: 'button',
            onClick: () => onToggle(sc.id),
            style: {
              padding: '2px 8px', borderRadius: 999, fontSize: 11, cursor: 'pointer',
              border: '1px solid ' + (active ? theme.accent : theme.border),
              background: active ? theme.soft : 'transparent',
              color: active ? theme.accent : theme.sub,
              fontWeight: active ? 600 : 400,
            },
          }, sc.label);
        })
      );

      return h('div', null,
        // 顶部酒馆预设总控卡
        h('div', { style: cardStyle },
          h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 } },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
              h('strong', null, '🍺 酒馆式模块化人格工作台'),
              badge(tavern.enabled ? '酒馆引擎已启用' : '纯文本兼容模式', tavern.enabled ? theme.ok : theme.warn),
              summaries.private && badge(`私聊 ${summaries.private.chars}字`, theme.accent),
              summaries.tieba && badge(`贴吧 ${summaries.tieba.chars}字`, theme.sub)
            ),
            h('label', { style: { display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, cursor: 'pointer' } },
              h('input', {
                type: 'checkbox',
                checked: tavern.enabled !== false,
                onChange: e => setTavern(prev => ({ ...prev, enabled: e.target.checked })),
              }),
              '启用模块化积木 + 世界书'
            )
          ),
          h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 10 } },
            h('select', {
              style: { ...inputStyle, maxWidth: 260 },
              value: tavern.active_preset_id,
              onChange: e => setTavern(prev => ({ ...prev, active_preset_id: e.target.value })),
            }, tavern.presets.map(p => h('option', { key: p.id, value: p.id }, p.name))),
            h('input', {
              style: { ...inputStyle, maxWidth: 220 },
              value: activePreset.name,
              placeholder: '预设名称',
              onChange: e => updatePreset(p => ({ ...p, name: e.target.value })),
            }),
            h('button', { style: btnStyle(false), onClick: clonePreset }, '复制预设'),
            tavern.presets.length > 1 && h('button', { style: btnStyle(false, true), onClick: deletePreset }, '删除预设'),
            h('button', { style: btnStyle(true), disabled: saving, onClick: saveTavern }, '保存酒馆预设')
          ),
          h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 10 } },
            [
              { id: 'blocks', label: `🧱 提示词积木 (${(activePreset.blocks || []).length})` },
              { id: 'lorebook', label: `📖 世界书 (${(tavern.lorebook || []).length})` },
              { id: 'preview', label: '🔍 实时编译预览' },
              { id: 'card', label: '🃏 角色卡导入导出' },
            ].map(t => h('button', {
              key: t.id,
              onClick: () => { setSubTab(t.id); if (t.id === 'preview') runPreview(); },
              style: btnStyle(subTab === t.id),
            }, t.label))
          )
        ),

        // 1. 提示词积木 + 底部贴脸 Author's Note
        subTab === 'blocks' && h('div', null,
          h('div', { style: cardStyle },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, flexWrap: 'wrap', gap: 8 } },
              h('div', null,
                h('strong', null, '提示词积木（按顺序拼接，支持独立开关与分渠道生效）'),
                h('div', { style: { fontSize: 11.5, color: theme.sub, marginTop: 2 } }, '支持宏变量：{{char}} {{user}} {{scene}} {{time}} {{date}} {{mood}} {{activity}}')
              ),
              h('button', { style: btnStyle(false), onClick: addBlock }, '➕ 添加积木')
            ),
            ...(activePreset.blocks || []).map((b, idx) => {
              const isOpen = Boolean(expandedIds[b.id]);
              return h('div', {
                key: b.id,
                style: {
                  border: '1px solid ' + (b.enabled ? theme.borderStrong : theme.border),
                  borderRadius: 12, padding: 10, marginBottom: 8,
                  opacity: b.enabled ? 1 : 0.6,
                  background: theme.inputBg,
                },
              },
                h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
                  h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', flex: 1, minWidth: 180 } },
                    h('input', {
                      type: 'checkbox',
                      checked: b.enabled !== false,
                      onChange: e => updatePreset(p => ({ ...p, blocks: p.blocks.map(x => x.id === b.id ? { ...x, enabled: e.target.checked } : x) })),
                    }),
                    h('strong', { style: { fontSize: 13, cursor: 'pointer' }, onClick: () => setExpandedIds(prev => ({ ...prev, [b.id]: !prev[b.id] })) }, `${idx + 1}. ${b.title}`),
                    badge(b.position === 'post_history' ? '底部贴脸' : '顶部 System', b.position === 'post_history' ? theme.warn : theme.accent),
                    h('span', { style: { fontSize: 11.5, color: theme.sub } }, `${(b.content || '').length}字 · ${(b.scenes || ['all']).join('/')}`)
                  ),
                  h('div', { style: { display: 'flex', gap: 4 } },
                    h('button', { style: { ...btnStyle(false), padding: '3px 8px', fontSize: 11.5 }, disabled: idx === 0, onClick: () => moveBlock(idx, -1) }, '↑'),
                    h('button', { style: { ...btnStyle(false), padding: '3px 8px', fontSize: 11.5 }, disabled: idx === activePreset.blocks.length - 1, onClick: () => moveBlock(idx, 1) }, '↓'),
                    h('button', { style: { ...btnStyle(false), padding: '3px 9px', fontSize: 11.5 }, onClick: () => setExpandedIds(prev => ({ ...prev, [b.id]: !prev[b.id] })) }, isOpen ? '收起' : '编辑'),
                    h('button', { style: { ...btnStyle(false, true), padding: '3px 8px', fontSize: 11.5 }, onClick: () => updatePreset(p => ({ ...p, blocks: p.blocks.filter(x => x.id !== b.id) })) }, '删')
                  )
                ),
                isOpen && h('div', { style: { marginTop: 10, paddingTop: 10, borderTop: '1px solid ' + theme.border } },
                  h('div', { style: gridCols('1fr 160px') },
                    h('input', {
                      style: inputStyle, value: b.title, placeholder: '积木标题',
                      onChange: e => updatePreset(p => ({ ...p, blocks: p.blocks.map(x => x.id === b.id ? { ...x, title: e.target.value } : x) })),
                    }),
                    h('select', {
                      style: inputStyle, value: b.position || 'system',
                      onChange: e => updatePreset(p => ({ ...p, blocks: p.blocks.map(x => x.id === b.id ? { ...x, position: e.target.value } : x) })),
                    },
                      h('option', { value: 'system' }, '位置：顶部 System'),
                      h('option', { value: 'post_history' }, '位置：底部贴脸')
                    )
                  ),
                  h('div', { style: { margin: '8px 0' } },
                    sceneChips(b.scenes, sid => updatePreset(p => ({
                      ...p,
                      blocks: p.blocks.map(x => x.id === b.id ? { ...x, scenes: toggleSceneIn(x.scenes, sid) } : x),
                    })))
                  ),
                  h('textarea', {
                    style: { ...inputStyle, minHeight: 110, lineHeight: 1.55, fontFamily: 'inherit' },
                    value: b.content,
                    onChange: e => updatePreset(p => ({ ...p, blocks: p.blocks.map(x => x.id === b.id ? { ...x, content: e.target.value } : x) })),
                  })
                )
              );
            })
          ),
          // 底部贴脸提醒 Author's Note
          h('div', { style: cardStyle },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 } },
              h('strong', null, "📌 底部贴脸提醒（Author's Note · 离输出最近，防飘防八股最强）"),
              h('label', { style: { display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, cursor: 'pointer' } },
                h('input', {
                  type: 'checkbox',
                  checked: activePreset.author_note?.enabled !== false,
                  onChange: e => updatePreset(p => ({ ...p, author_note: { ...(p.author_note || {}), enabled: e.target.checked } })),
                }),
                '启用底部贴脸注入'
              )
            ),
            h('div', { style: { margin: '8px 0' } },
              sceneChips(activePreset.author_note?.scenes, sid => updatePreset(p => ({
                ...p,
                author_note: { ...(p.author_note || {}), scenes: toggleSceneIn(p.author_note?.scenes, sid) },
              })))
            ),
            h('textarea', {
              style: { ...inputStyle, minHeight: 74, lineHeight: 1.55, fontFamily: 'inherit' },
              value: activePreset.author_note?.content || '',
              placeholder: '写 1~2 句最核心的语气/风格提醒，会在每轮上下文末尾贴脸注入...',
              onChange: e => updatePreset(p => ({ ...p, author_note: { ...(p.author_note || {}), content: e.target.value } })),
            })
          )
        ),

        // 2. 世界书 Lorebook
        subTab === 'lorebook' && h('div', { style: cardStyle },
          h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 10 } },
            h('div', null,
              h('strong', null, '📖 世界书 / 触发式设定集（World Info）'),
              h('div', { style: { fontSize: 11.5, color: theme.sub, marginTop: 2 } }, '聊天触发关键词（支持 /正则/i）时按优先级自动注入，平时 0 Token 消耗')
            ),
            h('div', { style: { display: 'flex', gap: 8, alignItems: 'center' } },
              h('span', { style: { fontSize: 12, color: theme.sub } }, '单轮预算(字)'),
              h('input', {
                style: { ...inputStyle, width: 78 }, type: 'number', min: 150, max: 2000,
                value: tavern.lorebook_budget ?? 600,
                onChange: e => setTavern(prev => ({ ...prev, lorebook_budget: Number(e.target.value) || 600 })),
              }),
              h('button', { style: btnStyle(false), onClick: addLore }, '➕ 添加条目')
            )
          ),
          ...(tavern.lorebook || []).map(entry => h('div', {
            key: entry.id,
            style: { border: '1px solid ' + theme.border, borderRadius: 12, padding: 10, marginBottom: 8, background: theme.inputBg },
          },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
              h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', flex: 1 } },
                h('input', {
                  type: 'checkbox', checked: entry.enabled !== false,
                  onChange: e => setTavern(prev => ({ ...prev, lorebook: prev.lorebook.map(x => x.id === entry.id ? { ...x, enabled: e.target.checked } : x) })),
                }),
                h('input', {
                  style: { ...inputStyle, maxWidth: 200 }, value: entry.title, placeholder: '条目标题',
                  onChange: e => setTavern(prev => ({ ...prev, lorebook: prev.lorebook.map(x => x.id === entry.id ? { ...x, title: e.target.value } : x) })),
                }),
                h('label', { style: { fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 4 } },
                  h('input', {
                    type: 'checkbox', checked: entry.constant === true,
                    onChange: e => setTavern(prev => ({ ...prev, lorebook: prev.lorebook.map(x => x.id === entry.id ? { ...x, constant: e.target.checked } : x) })),
                  }),
                  '常驻'
                ),
                h('span', { style: { fontSize: 11.5, color: theme.sub } }, '优先级'),
                h('input', {
                  style: { ...inputStyle, width: 58 }, type: 'number', min: 0, max: 100, value: entry.priority ?? 50,
                  onChange: e => setTavern(prev => ({ ...prev, lorebook: prev.lorebook.map(x => x.id === entry.id ? { ...x, priority: Number(e.target.value) || 50 } : x) })),
                })
              ),
              h('button', {
                style: { ...btnStyle(false, true), padding: '3px 8px', fontSize: 11.5 },
                onClick: () => setTavern(prev => ({ ...prev, lorebook: prev.lorebook.filter(x => x.id !== entry.id) })),
              }, '删除')
            ),
            h('div', { style: { ...gridCols('1fr 150px'), marginTop: 8 } },
              h('input', {
                style: inputStyle,
                value: (entry.keys || []).join(', '),
                placeholder: '触发关键词（逗号分隔，支持 /正则/i）',
                onChange: e => setTavern(prev => ({
                  ...prev,
                  lorebook: prev.lorebook.map(x => x.id === entry.id ? { ...x, keys: e.target.value.split(/[,，]+/).map(s => s.trim()).filter(Boolean) } : x),
                })),
              }),
              h('select', {
                style: inputStyle, value: entry.position || 'post_history',
                onChange: e => setTavern(prev => ({ ...prev, lorebook: prev.lorebook.map(x => x.id === entry.id ? { ...x, position: e.target.value } : x) })),
              },
                h('option', { value: 'post_history' }, '注入：底部贴脸'),
                h('option', { value: 'system' }, '注入：顶部 System')
              )
            ),
            h('div', { style: { margin: '6px 0' } },
              sceneChips(entry.scenes, sid => setTavern(prev => ({
                ...prev,
                lorebook: prev.lorebook.map(x => x.id === entry.id ? { ...x, scenes: toggleSceneIn(x.scenes, sid) } : x),
              })))
            ),
            h('textarea', {
              style: { ...inputStyle, minHeight: 64, lineHeight: 1.5, fontFamily: 'inherit' },
              value: entry.content,
              placeholder: '触发后注入的设定内容（支持 {{char}} / {{user}} 等宏变量）',
              onChange: e => setTavern(prev => ({ ...prev, lorebook: prev.lorebook.map(x => x.id === entry.id ? { ...x, content: e.target.value } : x) })),
            })
          ))
        ),

        // 3. 实时编译预览
        subTab === 'preview' && h('div', { style: cardStyle },
          h('strong', null, '🔍 实时分场景编译预览（看看模型实际收到的最终提示词）'),
          h('div', { style: { ...gridCols('150px 1fr auto'), marginTop: 10, marginBottom: 10 } },
            h('select', { style: inputStyle, value: previewScene, onChange: e => setPreviewScene(e.target.value) },
              h('option', { value: 'private' }, 'QQ 私聊'),
              h('option', { value: 'group' }, 'QQ 群聊'),
              h('option', { value: 'tieba' }, '百度贴吧'),
              h('option', { value: 'bilibili' }, 'B站')
            ),
            h('input', { style: inputStyle, value: previewQuery, onChange: e => setPreviewQuery(e.target.value), placeholder: '输入模拟消息以测试世界书关键词触发...' }),
            h('button', { style: btnStyle(true), disabled: saving, onClick: () => runPreview(previewScene, previewQuery) }, '编译预览')
          ),
          previewRes && h('div', null,
            h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 } },
              badge(`预设：${previewRes.presetName}`, theme.accent),
              badge(`生效积木：${previewRes.activeBlockCount} 块`, theme.ok),
              badge(`总字数：${previewRes.totalChars}`, theme.sub),
              badge(`命中世界书：${(previewRes.matchedLore || []).length} 条`, (previewRes.matchedLore || []).length ? theme.warn : theme.sub)
            ),
            (previewRes.matchedLore || []).length > 0 && h('div', { style: { fontSize: 12, color: theme.sub, marginBottom: 8 } },
              '命中条目：' + previewRes.matchedLore.map(m => `${m.title}[${m.hit_key}]`).join(' · ')
            ),
            h('div', { style: { fontSize: 12, fontWeight: 600, marginBottom: 4 } }, '顶部 System Prompt：'),
            h('pre', { style: { whiteSpace: 'pre-wrap', fontSize: 12, lineHeight: 1.55, padding: 10, borderRadius: 10, background: theme.inputBg, border: '1px solid ' + theme.border, maxHeight: 280, overflowY: 'auto' } }, previewRes.systemPrompt || '(空)'),
            h('div', { style: { fontSize: 12, fontWeight: 600, margin: '8px 0 4px' } }, "底部贴脸注入（Author's Note + 世界书）："),
            h('pre', { style: { whiteSpace: 'pre-wrap', fontSize: 12, lineHeight: 1.55, padding: 10, borderRadius: 10, background: theme.inputBg, border: '1px solid ' + theme.border, maxHeight: 180, overflowY: 'auto' } }, previewRes.postHistoryPrompt || '(无)')
          )
        ),

        // 4. 角色卡导入导出
        subTab === 'card' && h('div', { style: cardStyle },
          h('strong', null, '🃏 SillyTavern V2 角色卡 JSON 导入 / 导出'),
          h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', margin: '10px 0' } },
            h('button', { style: btnStyle(true), onClick: handleExportCard }, '📤 导出当前角色卡 JSON'),
            h('button', { style: btnStyle(false), disabled: saving || !importText.trim(), onClick: handleImportCard }, '📥 导入下方 JSON 为新预设')
          ),
          exportText && h('textarea', {
            style: { ...inputStyle, minHeight: 140, fontFamily: 'monospace', fontSize: 11.5, marginBottom: 10 },
            readOnly: true,
            value: exportText,
          }),
          h('textarea', {
            style: { ...inputStyle, minHeight: 140, fontFamily: 'monospace', fontSize: 11.5 },
            placeholder: '粘贴 SillyTavern V2 角色卡 JSON（支持 description / personality / mes_example / post_history_instructions / character_book 世界书）...',
            value: importText,
            onChange: e => setImportText(e.target.value),
          })
        )
      );
    }

    function PersonaLabPanel(props) {
      const { theme, isMobile, cardStyle, inputStyle, btnStyle, badge, gridCols, setMsg, fmtTime, onApplied } = props;
      const [mode, setMode] = React.useState('chat'); // chat | ab | prompt | backups
      const [scene, setScene] = React.useState('private');
      const [busy, setBusy] = React.useState(false);
      const [errText, setErrText] = React.useState('');

      const [livePersona, setLivePersona] = React.useState('');
      const [draftPersona, setDraftPersona] = React.useState('');
      const [roleName, setRoleName] = React.useState('小鲸鱼');
      const [candidateTpl, setCandidateTpl] = React.useState('');
      const [scenarios, setScenarios] = React.useState([]);
      const [selectedIds, setSelectedIds] = React.useState([]);
      const [customCase, setCustomCase] = React.useState('');
      const [backups, setBackups] = React.useState([]);

      // Sandbox chat state
      const [chatHistory, setChatHistory] = React.useState([]); // [{ role, text, segments?, metrics?, elapsed_ms? }]
      const [chatInput, setChatInput] = React.useState('');
      const [chatTarget, setChatTarget] = React.useState('draft'); // draft | live

      // A/B eval result
      const [abResult, setAbResult] = React.useState(null);
      const [useJudge, setUseJudge] = React.useState(true);

      // Full prompt preview
      const [previewQuery, setPreviewQuery] = React.useState('今天好累啊，干了一天活腰都要断了');
      const [previewData, setPreviewData] = React.useState(null);

      const labReq = React.useCallback(async (path, opts = {}) => {
        const res = await fetch('/api/dafeiyu/v1/persona-lab' + path, {
          cache: 'no-store',
          headers: { 'content-type': 'application/json', ...(opts.headers || {}) },
          ...opts,
        });
        const text = await res.text();
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch { json = null; }
        if (!res.ok) throw new Error((json && json.error) || `HTTP ${res.status}`);
        return json;
      }, []);

      const loadMeta = React.useCallback(async (resetDraft = false) => {
        try {
          setErrText('');
          const m = await labReq('/meta');
          setLivePersona(m.current_persona || '');
          setRoleName(m.current_role_name || '小鲸鱼');
          setCandidateTpl(m.candidate_template || '');
          setBackups(Array.isArray(m.backups) ? m.backups : []);
          const list = Array.isArray(m.scenarios) ? m.scenarios : [];
          setScenarios(list);
          setSelectedIds(prev => (prev.length ? prev : list.slice(0, 5).map(x => x.id)));
          setDraftPersona(prev => (resetDraft || !prev ? (m.current_persona || '') : prev));
        } catch (err) {
          setErrText(String(err?.message || err));
        }
      }, [labReq]);

      React.useEffect(() => { loadMeta(true); }, [loadMeta]);

      const pillBtn = (active) => ({
        padding: '6px 12px',
        borderRadius: 999,
        border: '1px solid ' + (active ? theme.accent : theme.border),
        background: active ? theme.accent : theme.panelStrong,
        color: active ? '#fff' : theme.text,
        cursor: 'pointer',
        fontSize: 12.5,
        fontWeight: active ? 600 : 500,
      });

      const scoreColor = (sc) => sc >= 88 ? theme.ok : sc >= 72 ? theme.warn : theme.danger;
      const tagColor = (t) => {
        const s = String(t || '');
        if (/鱼八股|套话|动作|Markdown|造作|劝诫|总结|复述|禁标点/.test(s)) return theme.danger;
        if (/句号|偏长|句尾喵|emoji/.test(s)) return theme.warn;
        return theme.sub;
      };

      const sendSandbox = async (presetText = null) => {
        const content = String(presetText !== null ? presetText : chatInput).trim();
        if (!content || busy) return;
        const nextMsgs = [...chatHistory, { role: 'user', text: content }];
        setChatHistory(nextMsgs);
        if (presetText === null) setChatInput('');
        setBusy(true);
        setErrText('');
        try {
          const res = await labReq('/chat', {
            method: 'POST',
            body: JSON.stringify({
              persona: chatTarget === 'live' ? livePersona : draftPersona,
              role_name: roleName,
              scene,
              messages: nextMsgs.map(m => ({ role: m.role, text: m.text })),
            }),
          });
          setChatHistory(prev => [...prev, {
            role: 'assistant',
            text: res.reply,
            segments: res.segments || [res.reply],
            metrics: res.metrics,
            elapsed_ms: res.elapsed_ms,
            model: res.model,
            target: chatTarget,
          }]);
        } catch (err) {
          setErrText(String(err?.message || err));
        } finally {
          setBusy(false);
        }
      };

      const runAB = async () => {
        const picked = scenarios.filter(s => selectedIds.includes(s.id));
        if (customCase.trim()) {
          picked.push({ id: 'custom_1', tag: '自定义题', scene, text: customCase.trim() });
        }
        if (!picked.length) { setErrText('请至少勾选 1 条评测用例'); return; }
        setBusy(true);
        setErrText('');
        try {
          const res = await labReq('/eval', {
            method: 'POST',
            body: JSON.stringify({
              persona_a: livePersona,
              persona_b: draftPersona,
              role_name: roleName,
              scenarios: picked,
              use_judge: useJudge,
            }),
          });
          setAbResult(res);
          const judgeHint = res.judge_used ? ` · 盲评 A ${res.summary_a?.avg_judge_score} vs B ${res.summary_b?.avg_judge_score}` : '';
          setMsg?.(`A/B 评测完成（共 ${res.count} 题）：规则 A ${res.summary_a?.avg_score} vs B ${res.summary_b?.avg_score}${judgeHint}`);
        } catch (err) {
          setErrText(String(err?.message || err));
        } finally {
          setBusy(false);
        }
      };

      const loadPromptPreview = async () => {
        setBusy(true);
        setErrText('');
        try {
          const res = await labReq('/preview', {
            method: 'POST',
            body: JSON.stringify({
              persona: draftPersona,
              role_name: roleName,
              scene,
              query: previewQuery,
            }),
          });
          setPreviewData(res);
        } catch (err) {
          setErrText(String(err?.message || err));
        } finally {
          setBusy(false);
        }
      };

      const applyDraft = async () => {
        if (!draftPersona.trim()) { setErrText('草稿人设不能为空'); return; }
        setBusy(true);
        setErrText('');
        try {
          const res = await labReq('/apply', {
            method: 'POST',
            body: JSON.stringify({ persona: draftPersona, role_name: roleName }),
          });
          setLivePersona(draftPersona);
          setBackups(Array.isArray(res.backups) ? res.backups : []);
          setMsg?.('已自动备份旧人设并应用新草稿到线上！');
          await onApplied?.();
        } catch (err) {
          setErrText(String(err?.message || err));
        } finally {
          setBusy(false);
        }
      };

      const restoreBackup = async (id) => {
        setBusy(true);
        setErrText('');
        try {
          const res = await labReq('/restore', { method: 'POST', body: JSON.stringify({ id }) });
          setLivePersona(res.settings?.persona || '');
          setDraftPersona(res.settings?.persona || '');
          setBackups(Array.isArray(res.backups) ? res.backups : []);
          setMsg?.('已恢复到所选人设快照！');
          await onApplied?.();
        } catch (err) {
          setErrText(String(err?.message || err));
        } finally {
          setBusy(false);
        }
      };

      const copyABReport = async () => {
        if (!abResult) return;
        const lines = [
          `# 人设实验室 A/B 评测报告（共 ${abResult.count} 题）`,
          `- A(线上): 规则均分 ${abResult.summary_a?.avg_score} | 平均 ${abResult.summary_a?.avg_chars} 字 | 鱼八股 ${abResult.summary_a?.banned_total} | 亚鱼八股 ${abResult.summary_a?.subtle_total ?? 0} | 句尾喵 ${abResult.summary_a?.trailing_miao_rate ?? 0}%${abResult.summary_a?.avg_judge_score != null ? ` | 盲评 ${abResult.summary_a.avg_judge_score} (胜${abResult.summary_a.judge_wins})` : ''}`,
          `- B(草稿): 规则均分 ${abResult.summary_b?.avg_score} | 平均 ${abResult.summary_b?.avg_chars} 字 | 鱼八股 ${abResult.summary_b?.banned_total} | 亚鱼八股 ${abResult.summary_b?.subtle_total ?? 0} | 句尾喵 ${abResult.summary_b?.trailing_miao_rate ?? 0}%${abResult.summary_b?.avg_judge_score != null ? ` | 盲评 ${abResult.summary_b.avg_judge_score} (胜${abResult.summary_b.judge_wins})` : ''}`,
          '',
        ];
        for (const r of (abResult.rows || [])) {
          lines.push(`## [${r.scene}] ${r.tag}：${r.text}`);
          lines.push(`- A(${r.a?.metrics?.score}分/${r.a?.metrics?.chars}字${r.judge ? `/盲评${r.judge.score_a}` : ''}): ${r.a?.reply}`);
          lines.push(`- B(${r.b?.metrics?.score}分/${r.b?.metrics?.chars}字${r.judge ? `/盲评${r.judge.score_b}` : ''}): ${r.b?.reply}`);
          if (r.judge) lines.push(`- 盲评(${r.judge.winner}): ${r.judge.critique}`);
          lines.push('');
        }
        try {
          await navigator.clipboard.writeText(lines.join('\n'));
          setMsg?.('已复制完整 A/B 评测报告到剪贴板！');
        } catch {
          setErrText('剪贴板写入失败，请手动复制页面内容');
        }
      };

      const toggleScenario = (id) => {
        setSelectedIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
      };

      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 12 } },
        errText && h('div', { style: { ...cardStyle, borderColor: theme.danger, color: theme.danger, padding: '10px 14px', fontSize: 12.5 } }, errText),

        // 顶部草稿编辑器
        h('div', { style: cardStyle },
          h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 } },
            h('div', null,
              h('strong', null, '人设实验室（本地完整 Prompt 沙盒 & A/B 评测）'),
              h('div', { style: { fontSize: 12, color: theme.sub, marginTop: 2 } }, '100% 还原线上静态人设 + 动态生活/记忆/学习注入，使用大肥鱼当前模型试聊，绝不污染 QQ 会话与记忆库')
            ),
            badge(`草稿 ${(draftPersona || '').length} 字 / 线上 ${(livePersona || '').length} 字`, theme.accent)
          ),
          h('textarea', {
            style: { ...inputStyle, minHeight: isMobile ? 160 : 190, lineHeight: 1.55, marginTop: 10, fontFamily: 'inherit' },
            value: draftPersona,
            onChange: e => setDraftPersona(e.target.value),
            placeholder: '在这里编辑候选人设草稿进行沙盒试聊或 A/B 对照...',
          }),
          h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10, alignItems: 'center' } },
            h('button', { style: btnStyle(false), disabled: busy, onClick: () => { setDraftPersona(livePersona); setMsg?.('已重置为当前线上人设'); } }, '载入当前线上人设'),
            h('button', { style: btnStyle(false), disabled: busy || !candidateTpl, onClick: () => { setDraftPersona(candidateTpl); setMsg?.('已载入去 AI 味候选模板，可先跑 A/B 对比'); } }, '载入去AI味候选模板'),
            h('button', { style: btnStyle(true), disabled: busy || draftPersona.trim() === livePersona.trim(), onClick: applyDraft }, '应用草稿到线上（自动备份）'),
            h('select', { style: { ...inputStyle, width: 145, marginLeft: 'auto' }, value: scene, onChange: e => setScene(e.target.value) },
              h('option', { value: 'private' }, '场景：QQ 私聊'),
              h('option', { value: 'group' }, '场景：QQ 群聊'),
              h('option', { value: 'tieba' }, '场景：贴吧回帖')
            )
          ),
          h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 12 } },
            h('button', { style: pillBtn(mode === 'chat'), onClick: () => setMode('chat') }, '实时沙盒试聊'),
            h('button', { style: pillBtn(mode === 'ab'), onClick: () => setMode('ab') }, 'A/B 同题对照'),
            h('button', { style: pillBtn(mode === 'prompt'), onClick: () => { setMode('prompt'); if (!previewData) loadPromptPreview(); } }, '完整 Prompt 透视'),
            h('button', { style: pillBtn(mode === 'backups'), onClick: () => setMode('backups') }, `快照与回滚 (${backups.length})`)
          )
        ),

        // 模式 1：实时沙盒试聊
        mode === 'chat' && h('div', { style: cardStyle },
          h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 10 } },
            h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
              h('strong', null, '免污染多轮试聊'),
              h('select', { style: { ...inputStyle, width: 150 }, value: chatTarget, onChange: e => setChatTarget(e.target.value) },
                h('option', { value: 'draft' }, '测试对象：草稿候选'),
                h('option', { value: 'live' }, '测试对象：当前线上')
              )
            ),
            h('button', { style: btnStyle(false), disabled: busy || !chatHistory.length, onClick: () => setChatHistory([]) }, '清空对话')
          ),
          h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 } },
            ...scenarios.slice(0, 6).map(sc => h('button', {
              key: sc.id,
              style: { ...btnStyle(false), padding: '4px 9px', fontSize: 11.5 },
              disabled: busy,
              onClick: () => sendSandbox(sc.text),
            }, `${sc.tag}：${sc.text.slice(0, 12)}${sc.text.length > 12 ? '…' : ''}`))
          ),
          h('div', { style: { minHeight: 160, maxHeight: 380, overflowY: 'auto', padding: 10, borderRadius: 12, background: theme.bg, border: '1px solid ' + theme.border, display: 'flex', flexDirection: 'column', gap: 10 } },
            chatHistory.length === 0 && h('div', { style: { color: theme.sub, fontSize: 12.5, textAlign: 'center', padding: '42px 12px' } }, '点上面的快捷测试句，或者在下方输入一句话，看看大肥鱼的真实说话感觉吧～'),
            ...chatHistory.map((m, idx) => h('div', { key: idx, style: { alignSelf: m.role === 'user' ? 'flex-end' : 'flex-start', maxWidth: '86%' } },
              h('div', { style: { fontSize: 11, color: theme.sub, marginBottom: 3, textAlign: m.role === 'user' ? 'right' : 'left' } },
                m.role === 'user' ? (scene === 'group' ? '模拟群友' : '主人') : `${roleName} (${m.target === 'live' ? '线上' : '草稿'}${m.elapsed_ms ? ` · ${(m.elapsed_ms / 1000).toFixed(1)}s` : ''})`
              ),
              m.role === 'user'
                ? h('div', { style: { padding: '8px 12px', borderRadius: 12, background: theme.accent, color: '#fff', fontSize: 13, lineHeight: 1.5, whiteSpace: 'pre-wrap' } }, m.text)
                : h('div', { style: { display: 'flex', flexDirection: 'column', gap: 5 } },
                    ...(m.segments || [m.text]).map((seg, si) => h('div', { key: si, style: { padding: '8px 12px', borderRadius: 12, background: theme.panelStrong, border: '1px solid ' + theme.border, fontSize: 13, lineHeight: 1.55, whiteSpace: 'pre-wrap' } }, seg)),
                    m.metrics && h('div', { style: { display: 'flex', gap: 5, flexWrap: 'wrap', marginTop: 2 } },
                      badge(`自然度 ${m.metrics.score}`, scoreColor(m.metrics.score)),
                      badge(`${m.metrics.chars}字`),
                      ...(m.metrics.tags || []).map((t, ti) => badge(t, tagColor(t)))
                    )
                  )
            ))
          ),
          h('div', { style: { display: 'flex', gap: 8, marginTop: 10 } },
            h('input', {
              style: { ...inputStyle, flex: 1 },
              placeholder: '输入测试消息，回车发送...',
              value: chatInput,
              onChange: e => setChatInput(e.target.value),
              onKeyDown: e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendSandbox(); } },
            }),
            h('button', { style: btnStyle(true), disabled: busy || !chatInput.trim(), onClick: () => sendSandbox() }, busy ? '思考中...' : '发送')
          )
        ),

        // 模式 2：A/B 同题对照评测
        mode === 'ab' && h('div', { style: { display: 'flex', flexDirection: 'column', gap: 12 } },
          h('div', { style: cardStyle },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 } },
              h('strong', null, `选择评测用例（已选 ${selectedIds.length} 条，建议 4~6 条速度快）`),
              h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
                h('label', { style: { display: 'flex', gap: 5, alignItems: 'center', fontSize: 12.5, cursor: 'pointer', color: theme.text } },
                  h('input', { type: 'checkbox', checked: useJudge, onChange: e => setUseJudge(e.target.checked) }),
                  'AI 盲评挑刺'
                ),
                h('button', { style: btnStyle(false), disabled: busy, onClick: () => setSelectedIds(scenarios.map(x => x.id)) }, '全选'),
                h('button', { style: btnStyle(false), disabled: busy, onClick: () => setSelectedIds(scenarios.slice(0, 5).map(x => x.id)) }, '默认 5 题'),
                abResult && h('button', { style: btnStyle(false), disabled: busy, onClick: copyABReport }, '复制 A/B 报告'),
                h('button', { style: btnStyle(true), disabled: busy, onClick: runAB }, busy ? 'A/B 评测运行中...' : '开始 A/B 对比评测')
              )
            ),
            h('div', { style: { ...gridCols(isMobile ? '1fr' : '1fr 1fr'), gap: 6, marginTop: 10 } },
              ...scenarios.map(sc => h('label', { key: sc.id, style: { display: 'flex', gap: 6, alignItems: 'flex-start', fontSize: 12.5, padding: '6px 8px', borderRadius: 8, border: '1px solid ' + theme.border, background: selectedIds.includes(sc.id) ? theme.soft : 'transparent', cursor: 'pointer' } },
                h('input', { type: 'checkbox', checked: selectedIds.includes(sc.id), onChange: () => toggleScenario(sc.id), style: { marginTop: 3 } }),
                h('span', null, badge(sc.tag), ' ', sc.text)
              ))
            ),
            h('div', { style: { marginTop: 8 } },
              h('input', { style: inputStyle, placeholder: '可选：额外追加 1 条你自己的测试句...', value: customCase, onChange: e => setCustomCase(e.target.value) })
            )
          ),

          abResult && h('div', { style: cardStyle },
            h('div', { style: { ...gridCols(isMobile ? '1fr' : '1fr 1fr'), gap: 10, marginBottom: 12 } },
              h('div', { style: { padding: 12, borderRadius: 10, border: '1px solid ' + theme.border, background: theme.bg } },
                h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
                  h('strong', null, 'A · 当前线上人设'),
                  h('div', { style: { display: 'flex', gap: 5 } },
                    badge(`规则 ${abResult.summary_a?.avg_score}`, scoreColor(abResult.summary_a?.avg_score || 0)),
                    abResult.summary_a?.avg_judge_score != null && badge(`盲评 ${abResult.summary_a.avg_judge_score} · 胜${abResult.summary_a.judge_wins}`, scoreColor(abResult.summary_a.avg_judge_score))
                  )
                ),
                h('div', { style: { fontSize: 12, color: theme.sub, marginTop: 6 } },
                  `平均 ${abResult.summary_a?.avg_chars} 字 · 鱼八股 ${abResult.summary_a?.banned_total} · 亚鱼八股 ${abResult.summary_a?.subtle_total ?? 0} · 句号 ${abResult.summary_a?.period_total} · 句尾喵 ${abResult.summary_a?.trailing_miao_rate ?? 0}%`
                )
              ),
              h('div', { style: { padding: 12, borderRadius: 10, border: '1px solid ' + theme.accent, background: theme.soft } },
                h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
                  h('strong', null, 'B · 草稿候选人设'),
                  h('div', { style: { display: 'flex', gap: 5 } },
                    badge(`规则 ${abResult.summary_b?.avg_score}`, scoreColor(abResult.summary_b?.avg_score || 0)),
                    abResult.summary_b?.avg_judge_score != null && badge(`盲评 ${abResult.summary_b.avg_judge_score} · 胜${abResult.summary_b.judge_wins}`, scoreColor(abResult.summary_b.avg_judge_score))
                  )
                ),
                h('div', { style: { fontSize: 12, color: theme.sub, marginTop: 6 } },
                  `平均 ${abResult.summary_b?.avg_chars} 字 · 鱼八股 ${abResult.summary_b?.banned_total} · 亚鱼八股 ${abResult.summary_b?.subtle_total ?? 0} · 句号 ${abResult.summary_b?.period_total} · 句尾喵 ${abResult.summary_b?.trailing_miao_rate ?? 0}%`
                )
              )
            ),
            ...(abResult.rows || []).map(row => h('div', { key: row.id, style: { padding: '10px 0', borderTop: '1px solid ' + theme.border } },
              h('div', { style: { fontSize: 12.5, marginBottom: 8 } }, badge(row.tag), ' ', badge(row.scene === 'tieba' ? '贴吧' : (row.scene === 'group' ? '群聊' : '私聊')), ' ', h('strong', null, row.text)),
              h('div', { style: { ...gridCols(isMobile ? '1fr' : '1fr 1fr'), gap: 10 } },
                h('div', { style: { padding: 10, borderRadius: 10, background: theme.bg, border: '1px solid ' + (row.judge?.winner === 'A' ? theme.ok : theme.border) } },
                  h('div', { style: { fontSize: 11.5, color: theme.sub, marginBottom: 4, display: 'flex', justifyContent: 'space-between', gap: 4 } },
                    h('span', null, 'A · 线上'),
                    h('span', { style: { display: 'flex', gap: 4 } },
                      badge(`规则 ${row.a?.metrics?.score ?? 0}`, scoreColor(row.a?.metrics?.score ?? 0)),
                      row.judge && badge(`盲评 ${row.judge.score_a}`, scoreColor(row.judge.score_a))
                    )
                  ),
                  h('div', { style: { fontSize: 13, lineHeight: 1.55, whiteSpace: 'pre-wrap' } }, (row.a?.segments || [row.a?.reply]).join('\n—\n')),
                  h('div', { style: { display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 6 } },
                    ...(row.a?.metrics?.tags || []).map((t, i) => badge(t, tagColor(t)))
                  )
                ),
                h('div', { style: { padding: 10, borderRadius: 10, background: theme.soft, border: '1px solid ' + (row.judge?.winner === 'B' ? theme.ok : theme.border) } },
                  h('div', { style: { fontSize: 11.5, color: theme.sub, marginBottom: 4, display: 'flex', justifyContent: 'space-between', gap: 4 } },
                    h('span', null, 'B · 草稿'),
                    h('span', { style: { display: 'flex', gap: 4 } },
                      badge(`规则 ${row.b?.metrics?.score ?? 0}`, scoreColor(row.b?.metrics?.score ?? 0)),
                      row.judge && badge(`盲评 ${row.judge.score_b}`, scoreColor(row.judge.score_b))
                    )
                  ),
                  h('div', { style: { fontSize: 13, lineHeight: 1.55, whiteSpace: 'pre-wrap' } }, (row.b?.segments || [row.b?.reply]).join('\n—\n')),
                  h('div', { style: { display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 6 } },
                    ...(row.b?.metrics?.tags || []).map((t, i) => badge(t, tagColor(t)))
                  )
                )
              ),
              row.judge && h('div', { style: { marginTop: 6, padding: '6px 10px', borderRadius: 8, background: theme.bg, border: '1px dashed ' + theme.border, fontSize: 12, color: theme.sub, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
                badge(row.judge.winner === 'B' ? '盲评胜：B 草稿' : (row.judge.winner === 'A' ? '盲评胜：A 线上' : '盲评：平局'), row.judge.winner === 'tie' ? theme.sub : theme.ok),
                h('span', null, row.judge.critique || '无额外挑刺')
              )
            ))
          )
        ),

        // 模式 3：完整 System Prompt 透视
        mode === 'prompt' && h('div', { style: cardStyle },
          h('strong', null, '完整 System Prompt 透视（只读检查每轮真正喂给模型的内容）'),
          h('div', { style: { display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' } },
            h('input', { style: { ...inputStyle, flex: 1, minWidth: 200 }, value: previewQuery, onChange: e => setPreviewQuery(e.target.value), placeholder: '输入模拟用户消息，测试动态记忆/学习召回块...' }),
            h('button', { style: btnStyle(true), disabled: busy, onClick: loadPromptPreview }, busy ? '拼装中...' : '刷新完整 Prompt')
          ),
          previewData && h('div', { style: { marginTop: 10 } },
            h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 } },
              badge(`静态人设 ${previewData.static_chars} 字`, theme.accent),
              badge(`动态上下文 ${previewData.dynamic_chars} 字`, theme.ok),
              badge(`总计 ${previewData.total_chars} 字`),
              previewData.model_info?.model && badge(`模型 ${previewData.model_info.provider}/${previewData.model_info.model}`)
            ),
            h('div', { style: { fontSize: 12, color: theme.sub, marginBottom: 4 } }, '一、静态人设段（Prompt Cache 保护区）'),
            h('pre', { style: { padding: 10, borderRadius: 10, background: theme.bg, border: '1px solid ' + theme.border, fontSize: 12, whiteSpace: 'pre-wrap', maxHeight: 240, overflowY: 'auto' } }, previewData.static_prompt),
            h('div', { style: { fontSize: 12, color: theme.sub, margin: '8px 0 4px' } }, '二、动态生活 / 记忆 / 学习注入段'),
            h('pre', { style: { padding: 10, borderRadius: 10, background: theme.bg, border: '1px solid ' + theme.border, fontSize: 12, whiteSpace: 'pre-wrap', maxHeight: 240, overflowY: 'auto' } }, previewData.dynamic_context)
          )
        ),

        // 模式 4：快照与回滚
        mode === 'backups' && h('div', { style: cardStyle },
          h('strong', null, `人设自动快照备份 · ${backups.length} 份`),
          h('div', { style: { fontSize: 12, color: theme.sub, marginTop: 2, marginBottom: 8 } }, '每次点击「应用草稿到线上」都会自动留档旧人设，随时可一键回滚'),
          backups.length === 0 && h('div', { style: { fontSize: 12.5, color: theme.sub, padding: '12px 0' } }, '暂无人设快照备份。'),
          ...backups.map(b => h('div', { key: b.id, style: { padding: '8px 0', borderBottom: '1px solid ' + theme.border, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
            h('div', { style: { fontSize: 12.5 } },
              h('strong', null, b.label || '人设快照'), ' ',
              h('span', { style: { color: theme.sub, fontSize: 11.5 } }, `${b.role_name} · ${(b.persona || '').length} 字 · ${fmtTime ? fmtTime(b.created_at) : new Date(b.created_at).toLocaleString()}`)
            ),
            h('div', { style: { display: 'flex', gap: 6 } },
              h('button', { style: btnStyle(false), disabled: busy, onClick: () => { setDraftPersona(b.persona || ''); setMode('chat'); setMsg?.('已载入该快照到草稿区'); } }, '载入草稿'),
              h('button', { style: btnStyle(true), disabled: busy, onClick: () => restoreBackup(b.id) }, '恢复到线上')
            )
          ))
        )
      );
    }

    function MemoryWorkbenchPanel(props) {
      const {
        theme, isMobile, cardStyle, inputStyle, btnStyle, badge, gridCols,
        saving, setMsg, fmtTime, data, postApi,
        memPageState, loadMemoriesPage,
        memKindFilter, setMemKindFilter, memSearch, setMemSearch, memPageSize, setMemPageSize,
        newCoreLabel, setNewCoreLabel, newCoreContent, setNewCoreContent,
        newMemKind, setNewMemKind, newMemText, setNewMemText, newMemImprint, setNewMemImprint,
      } = props;

      const ownerQq = data?.settings?.onebot?.owner_qq || '';
      const defaultSessionId = ownerQq ? `dafeiyu-qq-private-${ownerQq}` : 'global';

      const [view, setView] = React.useState('vault');        // vault | recall | graph | settings
      const [busy, setBusy] = React.useState(false);
      const [errBanner, setErrBanner] = React.useState('');

      const [health, setHealth] = React.useState(null);
      const [cfg, setCfg] = React.useState(null);
      const [v5Items, setV5Items] = React.useState([]);
      const [v5Total, setV5Total] = React.useState(0);
      const [v5Facets, setV5Facets] = React.useState(null);
      const [v5Type, setV5Type] = React.useState('all');
      const [v5Source, setV5Source] = React.useState('all');
      const [v5Clarity, setV5Clarity] = React.useState('all');
      const [v5Keyword, setV5Keyword] = React.useState('');
      const [v5Page, setV5Page] = React.useState(1);
      const [v5PageSize, setV5PageSize] = React.useState(12);
      const [v5Loading, setV5Loading] = React.useState(false);
      const [showAddV5, setShowAddV5] = React.useState(false);
      const [addV5Type, setAddV5Type] = React.useState('preference');
      const [addV5Text, setAddV5Text] = React.useState('');
      const [addV5Locked, setAddV5Locked] = React.useState(false);

      const [recallQuery, setRecallQuery] = React.useState('');
      const [recallSession, setRecallSession] = React.useState(defaultSessionId);
      const [recallRes, setRecallRes] = React.useState(null);

      const [graphData, setGraphData] = React.useState({ nodes: [], edges: [] });
      const [graphMode, setGraphMode] = React.useState('2d');
      const graphCanvasRef = React.useRef(null);

      const [traces, setTraces] = React.useState([]);

      React.useEffect(() => {
        if (defaultSessionId && !recallSession) setRecallSession(defaultSessionId);
      }, [defaultSessionId]);

      const memReq = React.useCallback(async (path, opts = {}) => {
        const res = await fetch('/api/memory' + path, {
          cache: 'no-store',
          headers: { 'content-type': 'application/json', ...(opts.headers || {}) },
          ...opts,
        });
        const text = await res.text();
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch { json = null; }
        if (!res.ok) throw new Error((json && json.error) || `HTTP ${res.status}`);
        return json;
      }, []);

      const refreshOverview = React.useCallback(async () => {
        setV5Loading(true);
        try {
          setErrBanner('');
          const qs = new URLSearchParams({
            personaId: 'default',
            layer: 'dynamic',
            status: v5Clarity === 'archived' ? 'archived' : 'active',
            includeFacets: '1',
            limit: String(v5PageSize),
            offset: String(Math.max(0, (v5Page - 1) * v5PageSize)),
          });
          if (v5Type !== 'all') qs.set('memoryType', v5Type);
          if (v5Source !== 'all') qs.set('sourceGroup', v5Source);
          if (v5Clarity !== 'all') qs.set('clarity', v5Clarity);
          if (v5Keyword.trim()) qs.set('keyword', v5Keyword.trim());
          const [hData, cData, itemData] = await Promise.all([
            memReq('/health'),
            memReq('/config'),
            memReq('/items?' + qs.toString()),
          ]);
          setHealth(hData || null);
          setCfg(cData || null);
          const nextItems = Array.isArray(itemData?.items) ? itemData.items : [];
          const nextTotal = Number(itemData?.total ?? nextItems.length);
          setV5Items(nextItems);
          setV5Total(nextTotal);
          setV5Facets(itemData?.facets || null);
          const maxPage = Math.max(1, Math.ceil(nextTotal / v5PageSize));
          if (v5Page > maxPage) setV5Page(maxPage);
        } catch (err) {
          setErrBanner('记忆引擎接口暂未就绪：' + String(err?.message || err));
        } finally {
          setV5Loading(false);
        }
      }, [memReq, v5Keyword, v5Type, v5Source, v5Clarity, v5Page, v5PageSize]);

      React.useEffect(() => {
        const timer = setTimeout(() => { refreshOverview(); }, v5Keyword ? 200 : 0);
        return () => clearTimeout(timer);
      }, [refreshOverview, v5Keyword]);

      React.useEffect(() => {
        if (view === 'graph') {
          memReq('/graph?personaId=default&maxNodes=60')
            .then(g => setGraphData({ nodes: g?.nodes || [], edges: g?.edges || [] }))
            .catch(err => setErrBanner('图谱加载失败：' + String(err?.message || err)));
        } else if (view === 'settings') {
          memReq('/traces?personaId=default&limit=15')
            .then(t => setTraces(Array.isArray(t?.traces) ? t.traces : []))
            .catch(() => {});
        }
      }, [view, memReq]);

      // 2D/3D 知识图谱纯 Canvas 渲染（自适应当前明暗主题）
      React.useEffect(() => {
        if (view !== 'graph') return;
        const canvas = graphCanvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
        const width = canvas.clientWidth || 560;
        const height = canvas.clientHeight || 340;
        canvas.width = width * dpr;
        canvas.height = height * dpr;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        const nodes = (graphData.nodes || []).map((n, idx, arr) => {
          const angle = (idx / Math.max(1, arr.length)) * Math.PI * 2;
          const phi = Math.acos(1 - (2 * (idx + 0.5)) / Math.max(1, arr.length));
          const r = Math.min(width, height) * 0.34;
          return {
            ...n,
            x2d: width / 2 + Math.cos(angle) * r,
            y2d: height / 2 + Math.sin(angle) * r,
            x3d: r * Math.sin(phi) * Math.cos(angle),
            y3d: r * Math.cos(phi),
            z3d: r * Math.sin(phi) * Math.sin(angle),
          };
        });
        const edges = graphData.edges || [];
        let rotY = 0.45;
        let rotX = 0.25;
        let dragging = false;
        let lastX = 0;
        let lastY = 0;

        const edgeColor = theme.isDark ? 'rgba(148, 197, 255, 0.32)' : 'rgba(37, 99, 235, 0.28)';
        const relColor = theme.isDark ? 'rgba(203, 213, 225, 0.78)' : 'rgba(51, 65, 85, 0.78)';
        const labelColor = theme.text;
        const nodeFill = theme.accent;

        const project = (n) => {
          if (graphMode === '2d') return { x: n.x2d, y: n.y2d, scale: 1 };
          const cosY = Math.cos(rotY), sinY = Math.sin(rotY);
          const cosX = Math.cos(rotX), sinX = Math.sin(rotX);
          const x1 = n.x3d * cosY - n.z3d * sinY;
          const z1 = n.x3d * sinY + n.z3d * cosY;
          const y2 = n.y3d * cosX - z1 * sinX;
          const z2 = n.y3d * sinX + z1 * cosX;
          const fov = 340;
          const scale = fov / (fov + z2 + 160);
          return { x: width / 2 + x1 * scale, y: height / 2 + y2 * scale, scale };
        };

        const draw = () => {
          ctx.clearRect(0, 0, width, height);
          if (!nodes.length) {
            ctx.fillStyle = theme.sub;
            ctx.font = '13px system-ui, -apple-system, sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText('暂无图谱实体，聊几轮并执行总结后会自动生成', width / 2, height / 2);
            return;
          }
          const proj = new Map();
          for (const n of nodes) proj.set(n.id, project(n));

          ctx.lineWidth = 1.1;
          ctx.strokeStyle = edgeColor;
          for (const e of edges) {
            const a = proj.get(e.source);
            const b = proj.get(e.target);
            if (!a || !b) continue;
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.stroke();
            ctx.fillStyle = relColor;
            ctx.font = '11px system-ui, -apple-system, sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText(String(e.relation || ''), (a.x + b.x) / 2, (a.y + b.y) / 2 - 4);
          }

          const sorted = [...nodes].sort((a, b) => proj.get(a.id).scale - proj.get(b.id).scale);
          for (const n of sorted) {
            const p = proj.get(n.id);
            const radius = Math.max(5, Math.min(13, (5.5 + (n.weight || 1) * 1.2) * p.scale));
            ctx.beginPath();
            ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
            ctx.fillStyle = nodeFill;
            ctx.fill();
            ctx.fillStyle = labelColor;
            ctx.font = `${Math.max(11, Math.round(12 * p.scale))}px system-ui, -apple-system, sans-serif`;
            ctx.textAlign = 'center';
            ctx.fillText(String(n.name || ''), p.x, p.y - radius - 6);
          }
        };

        const onDown = (e) => { dragging = true; lastX = e.clientX; lastY = e.clientY; };
        const onUp = () => { dragging = false; };
        const onMove = (e) => {
          if (!dragging || graphMode !== '3d') return;
          rotY += (e.clientX - lastX) * 0.01;
          rotX += (e.clientY - lastY) * 0.01;
          lastX = e.clientX;
          lastY = e.clientY;
          draw();
        };
        canvas.addEventListener('pointerdown', onDown);
        window.addEventListener('pointerup', onUp);
        canvas.addEventListener('pointermove', onMove);
        draw();
        return () => {
          canvas.removeEventListener('pointerdown', onDown);
          window.removeEventListener('pointerup', onUp);
          canvas.removeEventListener('pointermove', onMove);
        };
      }, [view, graphData, graphMode, theme]);

      const pillBtn = (active, color) => ({
        padding: '5px 12px',
        borderRadius: 999,
        border: '1px solid ' + (active ? (color || theme.accent) : theme.border),
        background: active ? (color || theme.accent) : theme.panelStrong,
        color: active ? '#fff' : theme.text,
        fontSize: 12,
        fontWeight: active ? 600 : 500,
        cursor: 'pointer',
        whiteSpace: 'nowrap',
      });

      const runSummarize = async () => {
        setBusy(true);
        try {
          const r = await memReq('/summarize', { method: 'POST', body: JSON.stringify({ personaId: 'default' }) });
          setMsg(`智能总结完成：处理 ${r?.processedTurns || 0} 轮，新增记忆 ${r?.createdMemories || 0} 条，图谱边 +${r?.extractedEdges || 0}`);
          await refreshOverview();
        } catch (err) {
          setMsg('智能总结失败：' + String(err?.message || err));
        } finally { setBusy(false); }
      };

      const runMaintenance = async () => {
        setBusy(true);
        try {
          const r = await memReq('/maintenance', { method: 'POST', body: JSON.stringify({}) });
          setMsg(`维护完成：衰减 ${r?.decayed || 0}、归档 ${r?.archived || 0}、合并 ${r?.merged || 0}、清理孤立实体 ${r?.prunedEntities || 0}`);
          await refreshOverview();
        } catch (err) {
          setMsg('维护失败：' + String(err?.message || err));
        } finally { setBusy(false); }
      };

      const runSyncLegacy = async () => {
        setBusy(true);
        try {
          await postApi('/memories/sync-v5', {}, '同步全部历史与贴吧记忆至智能引擎');
          await refreshOverview();
        } finally { setBusy(false); }
      };

      const V5_SOURCE_META = [
        { key: 'all', label: '全部来源' },
        { key: 'qq_private', label: '💬 QQ私聊' },
        { key: 'qq_group', label: '👥 群聊' },
        { key: 'tieba', label: '🐾 贴吧' },
        { key: 'bilibili', label: '📺 B站' },
        { key: 'self', label: '🪞 自我' },
        { key: 'other', label: '其他' },
      ];
      const V5_CLARITY_META = [
        { key: 'all', label: '活跃全部', color: theme.accent },
        { key: 'locked', label: '🔒 锁定', color: theme.accent },
        { key: 'vivid', label: '✨ 鲜活', color: theme.ok },
        { key: 'clear', label: '💧 清晰', color: theme.ok },
        { key: 'fuzzy', label: '🌫️ 模糊', color: theme.warn },
        { key: 'trace', label: '🫧 微痕', color: theme.warn },
        { key: 'archived', label: '📦 已归档', color: theme.sub },
      ];
      const itemSourceTag = (it) => {
        const ch = String(it.channel || '');
        const sid = String(it.sessionId || '');
        if (ch === 'private' || (ch === 'qq' && sid.includes('private'))) return '💬 私聊';
        if (ch === 'qq' && sid.includes('group')) return '👥 群聊';
        if (ch === 'tieba') return '🐾 贴吧';
        if (ch === 'bilibili') return '📺 B站';
        if (ch === 'self') return '🪞 自我';
        return ch || '其他';
      };
      const itemClarityTag = (it) => {
        if (it.status === 'archived') return { label: '📦 已归档', color: theme.sub };
        if (it.isLocked) return { label: '🔒 已锁定', color: theme.accent };
        const s = Number(it.strength ?? 1);
        if (s >= 0.72) return { label: '✨ 鲜活', color: theme.ok };
        if (s >= 0.45) return { label: '💧 清晰', color: theme.ok };
        if (s >= 0.26) return { label: '🌫️ 模糊', color: theme.warn };
        return { label: '🫧 微痕', color: theme.warn };
      };
      const v5Counts = v5Facets?.typeCounts || v5Items.reduce((acc, it) => {
        acc[it.memoryType] = (acc[it.memoryType] || 0) + 1;
        return acc;
      }, {});
      const v5TypeAllCount = v5Facets?.typeTotal ?? v5Total;
      const v5TotalActive = v5Facets?.totalActive ?? health?.activeMemories ?? v5Total;
      const v5SourceCounts = v5Facets?.sourceCounts || {};
      const v5ClarityCounts = v5Facets?.clarityCounts || {};

      return h('div', null,
        // 顶部统一概览与视图切换栏
        h('div', { style: cardStyle },
          h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 } },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
              h('span', { style: { width: 8, height: 8, borderRadius: 999, background: cfg?.enabled !== false ? theme.ok : theme.sub, display: 'inline-block' } }),
              h('strong', { style: { fontSize: 15 } }, '智能记忆引擎'),
              health && badge(`核心 ${health.pinnedMemories ?? 0}`, theme.accent),
              health && badge(`动态 ${health.activeMemories ?? 0}`, theme.ok),
              health && badge(`图谱 ${health.entityCount ?? 0} 节点`, theme.sub),
              health?.embeddingModel && badge(`${health.embeddingModel}${health.embeddingDim ? ' · ' + health.embeddingDim + 'd' : ''}`, theme.sub),
              health && (health.pendingTurns > 0) && badge(`待总结 ${health.pendingTurns} 轮`, theme.warn)
            ),
            h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
              h('button', { style: btnStyle(false), disabled: busy || saving, onClick: runSummarize }, '✨ 立即总结'),
              h('button', { style: btnStyle(false), disabled: busy || saving, onClick: runMaintenance }, '🧹 维护'),
              h('button', { style: btnStyle(false), disabled: busy, onClick: refreshOverview }, '🔄')
            )
          ),
          errBanner && h('div', { style: { marginTop: 10, padding: '8px 10px', borderRadius: 10, background: theme.soft, color: theme.warn, fontSize: 12 } }, errBanner),
          h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 12, paddingTop: 10, borderTop: '1px solid ' + theme.border } },
            ...[
              { id: 'vault', label: '📌 记忆库' },
              { id: 'recall', label: '🔍 召回测试' },
              { id: 'graph', label: '🕸️ 知识图谱' },
              { id: 'settings', label: '⚙️ 引擎与诊断' },
            ].map(t => h('button', {
              key: t.id,
              style: pillBtn(view === t.id),
              onClick: () => setView(t.id),
            }, t.label))
          )
        ),

        // 视图 1：统一记忆库（核心记忆 + 智能/旧库单轨切换）
        view === 'vault' && h('div', null,
          h('div', { style: cardStyle },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 } },
              h('strong', null, '常驻核心记忆'),
              h('span', { style: { fontSize: 11.5, color: theme.sub } }, '永不衰减 · 自动双向同步至智能引擎')
            ),
            ...(data?.core_memory || []).map(c => h('div', {
              key: c.id,
              style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, padding: '8px 0', borderBottom: '1px solid ' + theme.border, fontSize: 13 },
            },
              h('div', { style: { minWidth: 0, lineHeight: 1.5 } }, h('strong', null, c.label + '：'), c.content),
              h('button', {
                style: { ...btnStyle(false, true), minHeight: 30, padding: '4px 10px', flexShrink: 0 },
                disabled: saving,
                onClick: async () => { await postApi('/core-memory', { operation: 'delete', id: c.id }, '删除核心记忆'); refreshOverview(); },
              }, '删')
            )),
            !(data?.core_memory || []).length && h('div', { style: { fontSize: 12, color: theme.sub, padding: '6px 0' } }, '暂无常驻核心记忆'),
            h('div', { style: { ...gridCols('1fr 2fr auto'), marginTop: 10 } },
              h('input', { style: inputStyle, placeholder: '标签（如：少用emoji）', value: newCoreLabel, onChange: e => setNewCoreLabel(e.target.value) }),
              h('input', { style: inputStyle, placeholder: '常驻核心记忆内容...', value: newCoreContent, onChange: e => setNewCoreContent(e.target.value) }),
              h('button', {
                style: btnStyle(true),
                disabled: saving || !newCoreLabel.trim() || !newCoreContent.trim(),
                onClick: async () => {
                  await postApi('/core-memory', { label: newCoreLabel.trim(), content: newCoreContent.trim() }, '添加核心记忆');
                  setNewCoreLabel('');
                  setNewCoreContent('');
                  refreshOverview();
                },
              }, '保存')
            )
          ),

          h('div', { style: cardStyle },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 12 } },
              h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
                h('strong', null, '长期动态记忆'),
                badge(`共 ${v5TotalActive} 条`, theme.accent)
              ),
              h('button', { style: btnStyle(false), onClick: () => setShowAddV5(v => !v) }, showAddV5 ? '收起表单' : '＋ 手动记录')
            ),

            // 统一动态记忆列表（涵盖 QQ 私聊/群聊、贴吧、B站与自我沉淀）
            h('div', null,
              showAddV5 && h('div', { style: { padding: 12, borderRadius: 12, background: theme.soft, border: '1px solid ' + theme.border, marginBottom: 12 } },
                h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
                  h('select', { style: { ...inputStyle, width: 125, flex: 'none' }, value: addV5Type, onChange: e => setAddV5Type(e.target.value) },
                    h('option', { value: 'preference' }, '💗 偏好'),
                    h('option', { value: 'plan' }, '📅 计划'),
                    h('option', { value: 'fact' }, '💡 事实'),
                    h('option', { value: 'episode' }, '🌿 经历'),
                    h('option', { value: 'meme' }, '🎭 梗/称呼'),
                    h('option', { value: 'profile' }, '👤 画像')
                  ),
                  h('input', {
                    style: { ...inputStyle, flex: 1, minWidth: 180 },
                    placeholder: '写入一条新的智能记忆（自动向量化）...',
                    value: addV5Text,
                    onChange: e => setAddV5Text(e.target.value),
                  }),
                  h('label', { style: { fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 4, whiteSpace: 'nowrap' } },
                    h('input', { type: 'checkbox', checked: addV5Locked, onChange: e => setAddV5Locked(e.target.checked) }),
                    '🔒 永不衰减'
                  ),
                  h('button', {
                    style: btnStyle(true),
                    disabled: busy || !addV5Text.trim(),
                    onClick: async () => {
                      setBusy(true);
                      try {
                        await memReq('/items', {
                          method: 'POST',
                          body: JSON.stringify({
                            layer: 'dynamic',
                            memoryType: addV5Type,
                            personaId: 'default',
                            channel: 'qq',
                            sessionId: defaultSessionId,
                            userId: ownerQq ? `qq:${ownerQq}` : null,
                            content: addV5Text.trim(),
                            isLocked: addV5Locked,
                          }),
                        });
                        setAddV5Text('');
                        setAddV5Locked(false);
                        setShowAddV5(false);
                        setMsg('已写入智能记忆并生成向量');
                        await refreshOverview();
                      } catch (err) {
                        setMsg('写入失败：' + String(err?.message || err));
                      } finally { setBusy(false); }
                    },
                  }, '保存')
                )
              ),

              h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 } },
                ...Object.entries(V5_TYPE_META).map(([k, meta]) => {
                  const cnt = k === 'all' ? v5TypeAllCount : (v5Counts[k] || 0);
                  if (k !== 'all' && cnt === 0 && v5Type !== k) return null;
                  return h('button', { key: k, style: pillBtn(v5Type === k, meta.color), onClick: () => { setV5Type(k); setV5Page(1); } }, `${meta.label} (${cnt})`);
                })
              ),

              h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 } },
                ...V5_SOURCE_META.map(s => {
                  const cnt = s.key === 'all' ? (v5Facets?.sourceTotal ?? v5TotalActive) : (v5SourceCounts[s.key] || 0);
                  if (s.key !== 'all' && cnt === 0 && v5Source !== s.key) return null;
                  return h('button', { key: s.key, style: pillBtn(v5Source === s.key, theme.accent2 || theme.accent), onClick: () => { setV5Source(s.key); setV5Page(1); } }, `${s.label} (${cnt})`);
                })
              ),

              h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 } },
                ...V5_CLARITY_META.map(c => {
                  const cnt = c.key === 'all' ? (v5Facets?.clarityActiveTotal ?? v5TotalActive) : (v5ClarityCounts[c.key] || 0);
                  if (c.key !== 'all' && cnt === 0 && v5Clarity !== c.key) return null;
                  return h('button', { key: c.key, style: pillBtn(v5Clarity === c.key, c.color), onClick: () => { setV5Clarity(c.key); setV5Page(1); } }, `${c.label} (${cnt})`);
                })
              ),

              h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 } },
                h('input', {
                  style: { ...inputStyle, flex: 1, minWidth: 160 },
                  placeholder: '按关键词检索全部智能记忆...',
                  value: v5Keyword,
                  onChange: e => { setV5Keyword(e.target.value); setV5Page(1); },
                  onKeyDown: e => { if (e.key === 'Enter') refreshOverview(); },
                }),
                h('button', { style: btnStyle(false), disabled: v5Loading, onClick: refreshOverview }, '搜索'),
                v5Keyword && h('button', { style: btnStyle(false), onClick: () => { setV5Keyword(''); setV5Page(1); } }, '清空'),
                h('select', { style: { ...inputStyle, width: 102, flex: 'none' }, value: String(v5PageSize), onChange: e => { setV5PageSize(Number(e.target.value) || 12); setV5Page(1); } },
                  h('option', { value: '12' }, '12 条/页'),
                  h('option', { value: '20' }, '20 条/页'),
                  h('option', { value: '50' }, '50 条/页')
                )
              ),

              v5Loading && h('div', { style: { fontSize: 12, color: theme.sub, padding: '4px 0 8px' } }, '正在加载...'),

              !v5Items.length && !v5Loading
                ? h('div', { style: { fontSize: 12.5, color: theme.sub, padding: '16px 4px', textAlign: 'center' } },
                    (v5Keyword || v5Type !== 'all' || v5Source !== 'all' || v5Clarity !== 'all')
                      ? '当前筛选条件下暂无匹配的智能记忆。'
                      : '当前还没有智能动态记忆。聊几轮后会自动总结，也可以去「⚙️ 引擎与诊断」一键同步旧库个人记忆。'
                  )
                : (() => {
                    const v5TotalPages = Math.max(1, Math.ceil(v5Total / v5PageSize));
                    const safeV5Page = Math.min(v5Page, v5TotalPages);
                    return h('div', null,
                      h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8 } },
                        ...v5Items.map(it => {
                      const meta = V5_TYPE_META[it.memoryType] || V5_TYPE_META.fact;
                      const clarity = itemClarityTag(it);
                      const pct = Math.round(Math.max(0, Math.min(1, Number(it.strength ?? 1))) * 100);
                      return h('div', {
                        key: it.id,
                        style: {
                          padding: '10px 12px',
                          borderRadius: 12,
                          background: theme.panelStrong,
                          border: '1px solid ' + theme.border,
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'flex-start',
                          gap: 10,
                          opacity: it.status === 'archived' ? 0.7 : 1,
                        },
                      },
                        h('div', { style: { minWidth: 0, flex: 1 } },
                          h('div', { style: { fontSize: 13, lineHeight: 1.55, wordBreak: 'break-word' } }, it.content),
                          h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginTop: 6, fontSize: 11.5, color: theme.sub } },
                            badge(meta.label, meta.color),
                            badge(itemSourceTag(it), theme.sub),
                            badge(`${clarity.label} ${pct}%`, clarity.color),
                            it.accessCount > 0 && h('span', null, `命中 ${it.accessCount} 次`),
                            it.createdAt && h('span', null, fmtTime(it.createdAt))
                          )
                        ),
                        h('div', { style: { display: 'flex', gap: 6, flexShrink: 0 } },
                          h('button', {
                            style: { ...btnStyle(false), minHeight: 30, padding: '4px 9px', fontSize: 11.5 },
                            disabled: busy,
                            title: it.isLocked ? '取消锁定' : '锁定永不衰减',
                            onClick: async () => {
                              setBusy(true);
                              try {
                                await memReq('/items', {
                                  method: 'POST',
                                  body: JSON.stringify({
                                    id: it.id,
                                    layer: it.layer,
                                    memoryType: it.memoryType,
                                    personaId: it.personaId,
                                    channel: it.channel,
                                    sessionId: it.sessionId,
                                    userId: it.userId,
                                    content: it.content,
                                    importance: it.importance,
                                    strength: it.strength,
                                    halfLifeDays: it.halfLifeDays,
                                    sourceTurnIds: it.sourceTurnIds,
                                    isLocked: !it.isLocked,
                                  }),
                                });
                                await refreshOverview();
                              } finally { setBusy(false); }
                            },
                          }, it.isLocked ? '🔓' : '🔒'),
                          h('button', {
                            style: { ...btnStyle(false, true), minHeight: 30, padding: '4px 9px', fontSize: 11.5 },
                            disabled: busy,
                            onClick: async () => {
                              setBusy(true);
                              try {
                                await memReq('/items/' + encodeURIComponent(it.id), { method: 'DELETE' });
                                await refreshOverview();
                              } finally { setBusy(false); }
                            },
                          }, '删')
                        )
                      );
                    })
                      ),
                      h('div', { className: 'df-pager' },
                        h('span', null, `第 ${safeV5Page} / ${v5TotalPages} 页 · 共 ${v5Total} 条智能记忆`),
                        h('div', { style: { display: 'flex', gap: 6 } },
                          h('button', { style: btnStyle(false), disabled: v5Loading || safeV5Page <= 1, onClick: () => setV5Page(1) }, '首页'),
                          h('button', { style: btnStyle(false), disabled: v5Loading || safeV5Page <= 1, onClick: () => setV5Page(safeV5Page - 1) }, '上一页'),
                          h('button', { style: btnStyle(false), disabled: v5Loading || safeV5Page >= v5TotalPages, onClick: () => setV5Page(safeV5Page + 1) }, '下一页'),
                          h('button', { style: btnStyle(false), disabled: v5Loading || safeV5Page >= v5TotalPages, onClick: () => setV5Page(v5TotalPages) }, '末页')
                        )
                      )
                    );
                  })()
            )
          )
        ),

        // 视图 2：召回测试
        view === 'recall' && h('div', { style: cardStyle },
          h('strong', null, '语义 + 混合召回测试'),
          h('div', { style: { fontSize: 12, color: theme.sub, marginTop: 4, marginBottom: 12 } }, '输入换种说法的问题，实时检验 bge-m3 语义相似度、近期滑窗与图谱加权命中效果（不计入真实访问次数）。'),
          h('div', { style: { ...gridCols('2fr 1fr auto'), marginBottom: 12 } },
            h('input', {
              style: inputStyle,
              placeholder: '输入测试问句，例如：吃火锅有什么忌口？',
              value: recallQuery,
              onChange: e => setRecallQuery(e.target.value),
              onKeyDown: e => { if (e.key === 'Enter' && recallQuery.trim()) document.getElementById('dfy-recall-run')?.click(); },
            }),
            h('input', {
              style: inputStyle,
              placeholder: '会话 ID（默认主人私聊）',
              value: recallSession,
              onChange: e => setRecallSession(e.target.value),
            }),
            h('button', {
              id: 'dfy-recall-run',
              style: btnStyle(true),
              disabled: busy || !recallQuery.trim(),
              onClick: async () => {
                setBusy(true);
                try {
                  const res = await memReq('/recall-test', {
                    method: 'POST',
                    body: JSON.stringify({
                      personaId: 'default',
                      channel: 'qq',
                      sessionId: recallSession.trim() || defaultSessionId,
                      userId: ownerQq ? `qq:${ownerQq}` : null,
                      query: recallQuery.trim(),
                    }),
                  });
                  setRecallRes(res);
                } catch (err) {
                  setMsg('召回测试失败：' + String(err?.message || err));
                } finally { setBusy(false); }
              },
            }, '测试召回')
          ),
          recallRes && h('div', null,
            h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 } },
              badge(`耗时 ${recallRes.latencyMs ?? 0} ms`, theme.accent),
              badge(`核心 ${recallRes.pinned?.length || 0} 条`, theme.sub),
              badge(`动态命中 ${recallRes.recalled?.length || 0} 条`, theme.ok),
              recallRes.skippedReason && badge(`跳过原因: ${recallRes.skippedReason}`, theme.warn)
            ),
            !(recallRes.recalled || []).length
              ? h('div', { style: { fontSize: 12.5, color: theme.sub, padding: '12px 0' } }, '未命中动态记忆（可尝试降低阈值或先同步旧库记忆）。')
              : h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8 } },
                  ...(recallRes.recalled || []).map((r, idx) => {
                    const s = r.scores || {};
                    const pct = Math.round(Math.max(0, Math.min(1, Number(s.final ?? 0))) * 100);
                    return h('div', {
                      key: r.id || idx,
                      style: { padding: '10px 12px', borderRadius: 12, background: theme.panelStrong, border: '1px solid ' + theme.border },
                    },
                      h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 13, lineHeight: 1.5 } },
                        h('span', null, `#${idx + 1} `, r.content),
                        badge(`综合 ${Number(s.final ?? 0).toFixed(3)}`, theme.accent)
                      ),
                      h('div', { style: { height: 5, borderRadius: 999, background: theme.soft, marginTop: 8, overflow: 'hidden' } },
                        h('div', { style: { width: pct + '%', height: '100%', background: theme.accent, borderRadius: 999 } })
                      ),
                      h('div', { style: { display: 'flex', gap: 12, flexWrap: 'wrap', marginTop: 6, fontSize: 11.5, color: theme.sub } },
                        h('span', null, `语义 ${Number(s.semantic ?? 0).toFixed(3)}`),
                        h('span', null, `近期 ${Number(s.recency ?? 0).toFixed(2)}`),
                        h('span', null, `生命 ${Number(s.strength ?? 1).toFixed(2)}`),
                        h('span', null, `图谱 +${Number(s.graphBoost ?? 0).toFixed(2)}`)
                      )
                    );
                  })
                )
          )
        ),

        // 视图 3：知识图谱
        view === 'graph' && h('div', { style: cardStyle },
          h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 10 } },
            h('div', null,
              h('strong', null, '实体关系图谱'),
              h('span', { style: { fontSize: 12, color: theme.sub, marginLeft: 8 } }, `${graphData.nodes.length} 节点 · ${graphData.edges.length} 条关系（3D 模式支持拖拽旋转）`)
            ),
            h('div', { style: { display: 'flex', gap: 6 } },
              h('button', { style: pillBtn(graphMode === '2d'), onClick: () => setGraphMode('2d') }, '2D 平面'),
              h('button', { style: pillBtn(graphMode === '3d'), onClick: () => setGraphMode('3d') }, '3D 球面')
            )
          ),
          h('canvas', {
            ref: graphCanvasRef,
            style: {
              width: '100%',
              height: isMobile ? 280 : 350,
              display: 'block',
              borderRadius: 12,
              background: theme.isDark ? 'rgba(0,0,0,0.22)' : 'rgba(15,23,42,0.04)',
              border: '1px solid ' + theme.border,
              cursor: graphMode === '3d' ? 'grab' : 'default',
            },
          })
        ),

        // 视图 4：引擎设置与诊断追踪
        view === 'settings' && h('div', null,
          h('div', { style: cardStyle },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 12 } },
              h('strong', null, '五阶段引擎运行配置'),
              h('button', { style: btnStyle(false), disabled: busy || saving, onClick: runSyncLegacy }, '同步历史与贴吧旧记忆并向量化')
            ),
            cfg && (() => {
              const r = cfg.recall || {};
              const memSwitch = (label, desc, checked, onToggle) => h('label', { className: 'df-toggle-row', style: { marginBottom: 0 } },
                h('input', {
                  type: 'checkbox',
                  checked: !!checked,
                  onChange: e => onToggle(e.target.checked),
                  style: { position: 'absolute', opacity: 0, width: 1, height: 1, pointerEvents: 'none' },
                }),
                h('div', { style: { minWidth: 0, flex: 1 } },
                  h('div', { style: { fontWeight: 500, lineHeight: 1.35 } }, label),
                  desc && h('div', { style: { fontSize: 11.5, color: theme.sub, marginTop: 2, lineHeight: 1.4 } }, desc)
                ),
                h('span', { className: 'df-switch' + (checked ? ' is-on' : ''), 'aria-hidden': 'true' },
                  h('span', { className: 'df-switch-thumb' })
                )
              );
              const advBools = [
                r.enableFrozenCore !== false,
                cfg.enableAssertions !== false,
                cfg.enableReactionFeedback !== false,
                r.enableCsls !== false,
                r.enableEvtGate !== false,
                r.enableRrf !== false,
                r.enableTimeIntent !== false,
              ];
              const advOn = advBools.filter(Boolean).length;
              return h('div', null,
                h('div', { style: gridCols('1fr 1fr') },
                  h('div', null,
                    h('div', { style: { fontSize: 12, color: theme.sub, marginBottom: 5, fontWeight: 500 } }, '隔离策略'),
                    h('select', {
                      style: inputStyle,
                      value: cfg.scopeMode || 'session',
                      onChange: e => setCfg(prev => ({ ...prev, scopeMode: e.target.value })),
                    },
                      h('option', { value: 'session' }, '按会话隔离（群/私聊不串味）'),
                      h('option', { value: 'user' }, '按用户共享'),
                      h('option', { value: 'persona' }, '按人设全局共享')
                    )
                  ),
                  h('div', null,
                    h('div', { style: { fontSize: 12, color: theme.sub, marginBottom: 5, fontWeight: 500 } }, '自动总结频率'),
                    h('select', {
                      style: inputStyle,
                      value: cfg.summaryFrequency || 'standard',
                      onChange: e => setCfg(prev => ({ ...prev, summaryFrequency: e.target.value })),
                    },
                      h('option', { value: 'lean' }, '精简（省 Token）'),
                      h('option', { value: 'standard' }, '标准（推荐）'),
                      h('option', { value: 'dense' }, '密集（高频记录）')
                    )
                  )
                ),
                h('div', { style: { ...gridCols('1fr 1fr'), marginTop: 10 } },
                  memSwitch('启用智能记忆引擎', '跨会话长期记忆提炼、向量检索与衰减维护', cfg.enabled !== false, v => setCfg(prev => ({ ...prev, enabled: v }))),
                  memSwitch('一跳知识图谱扩散', '通过实体关系边联想关联记忆', r.enableGraphBoost !== false, v => setCfg(prev => ({ ...prev, recall: { ...(prev.recall || {}), enableGraphBoost: v } })))
                ),
                h('details', { className: 'df-adv-drawer' },
                  h('summary', { className: 'df-adv-summary' },
                    h('span', null, '高级记忆算法与认知门控'),
                    h('span', { className: 'df-adv-meta' },
                      h('span', null, `已开 ${advOn} / ${advBools.length}`),
                      h('span', { className: 'df-adv-chevron' }, '▸')
                    )
                  ),
                  h('div', { className: 'df-adv-body' },
                    h('div', { style: gridCols('1fr 1fr') },
                      memSwitch('核心记忆 30 分钟前缀冻结', '活跃会话内冻结核心段字节，稳住 Prompt Cache 命中率', r.enableFrozenCore !== false, v => setCfg(prev => ({ ...prev, recall: { ...(prev.recall || {}), enableFrozenCore: v } }))),
                      memSwitch('16 维稳定人物断言提炼', '仅收录明确事实并防玩笑入档，单值改口保留历史链', cfg.enableAssertions !== false, v => setCfg(prev => ({ ...prev, enableAssertions: v }))),
                      memSwitch('记忆提及反馈闭环', '提旧事若对方尴尬或否认自动降权为不主动提', cfg.enableReactionFeedback !== false, v => setCfg(prev => ({ ...prev, enableReactionFeedback: v }))),
                      memSwitch('CSLS 枢纽度去偏', '压制“聊什么都沾边”的泛泛老印象霸榜', r.enableCsls !== false, v => setCfg(prev => ({ ...prev, recall: { ...(prev.recall || {}), enableCsls: v } }))),
                      memSwitch('Gumbel EVT 统计噪声门控', '闲聊相关性不显著时拒绝硬塞无关旧记忆', r.enableEvtGate !== false, v => setCfg(prev => ({ ...prev, recall: { ...(prev.recall || {}), enableEvtGate: v } }))),
                      memSwitch('多路 RRF 融合排序', '综合语义、多轮滑窗、权重与近期度一致加权', r.enableRrf !== false, v => setCfg(prev => ({ ...prev, recall: { ...(prev.recall || {}), enableRrf: v } }))),
                      memSwitch('中文时间意图解析与阶梯退避', '问“昨晚/上周”精准按时间窗口检索并平滑退避', r.enableTimeIntent !== false, v => setCfg(prev => ({ ...prev, recall: { ...(prev.recall || {}), enableTimeIntent: v } })))
                    )
                  )
                )
              );
            })(),
            cfg && h('div', { style: { marginTop: 12, display: 'flex', justifyContent: 'flex-end' } },
              h('button', {
                style: btnStyle(true),
                disabled: busy,
                onClick: async () => {
                  setBusy(true);
                  try {
                    await memReq('/config', {
                      method: 'PUT',
                      body: JSON.stringify({
                        enabled: cfg.enabled !== false,
                        scopeMode: cfg.scopeMode,
                        summaryFrequency: cfg.summaryFrequency,
                        enableAssertions: cfg.enableAssertions !== false,
                        enableReactionFeedback: cfg.enableReactionFeedback !== false,
                        recall: {
                          enableGraphBoost: cfg.recall?.enableGraphBoost !== false,
                          enableFrozenCore: cfg.recall?.enableFrozenCore !== false,
                          enableCsls: cfg.recall?.enableCsls !== false,
                          enableEvtGate: cfg.recall?.enableEvtGate !== false,
                          enableRrf: cfg.recall?.enableRrf !== false,
                          enableTimeIntent: cfg.recall?.enableTimeIntent !== false,
                        },
                      }),
                    });
                    setMsg('记忆引擎配置已热更新生效');
                    await refreshOverview();
                  } catch (err) {
                    setMsg('保存配置失败：' + String(err?.message || err));
                  } finally { setBusy(false); }
                },
              }, '保存引擎配置')
            )
          ),

          h('div', { style: cardStyle },
            h('strong', null, '最近召回追踪日志'),
            !traces.length
              ? h('div', { style: { fontSize: 12, color: theme.sub, padding: '10px 0' } }, '暂无召回追踪记录（发起对话或召回测试后会实时记录）。')
              : h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6, marginTop: 10 } },
                  ...traces.map(tr => h('div', {
                    key: tr.id,
                    style: { padding: '8px 10px', borderRadius: 10, background: theme.panelStrong, border: '1px solid ' + theme.border, fontSize: 12 },
                  },
                    h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' } },
                      h('span', { style: { fontWeight: 500 } }, tr.query || '（空查询）'),
                      h('span', { style: { color: theme.sub } }, `${tr.mode} · ${tr.latencyMs ?? 0}ms · ${fmtTime(tr.createdAt)}`)
                    ),
                    h('div', { style: { color: theme.sub, marginTop: 4 } },
                      tr.skippedReason
                        ? `跳过：${tr.skippedReason}`
                        : `注入 ${(tr.injectedIds || []).length} 条 · 候选 ${(tr.candidates || []).length} 条`
                    )
                  ))
                )
          )
        )
      );
    }

    function DafeiyuCompanionHouse() {
      const isMobile = useIsMobile();
      const [mod, setMod] = React.useState('home');
      const [subMap, setSubMap] = React.useState({
        home: 'overview',
        persona: 'core',
        memory: 'items',
        proactive: 'heartbeat',
        qq: 'chat',
        community: 'tieba_config',
        stickers: 'policy',
        devices: 'perception',
        system: 'audit',
      });
      const [savedForm, setSavedForm] = React.useState(null);
      const [auditChannel, setAuditChannel] = React.useState('all');
      const [themeKey, setThemeKey] = React.useState(() => {
        try { return localStorage.getItem('dafeiyu.house.theme') || 'dark'; } catch { return 'dark'; }
      });
      const [searchOpen, setSearchOpen] = React.useState(false);
      const [searchQuery, setSearchQuery] = React.useState('');
      const [themeMenuOpen, setThemeMenuOpen] = React.useState(false);
      const [cardMenuOpen, setCardMenuOpen] = React.useState(false);
      const [cardModalMode, setCardModalMode] = React.useState(''); // '' | 'create' | 'edit'
      const [cardSwitching, setCardSwitching] = React.useState(false);
      const [cardRevision, setCardRevision] = React.useState(0);
      const [cardEditId, setCardEditId] = React.useState('');
      const [cardDraft, setCardDraft] = React.useState({
        name: '',
        avatar_emoji: '⚡',
        tagline: '',
        mode: 'fresh',
        template_id: 'evil_otto',
        inherit_connections: true,
        copy_media_assets: true,
        switch_now: true,
        breeze_voice_id: '',
        breeze_default_instructions: '',
        persona: '',
      });
      const cardWrapRef = React.useRef(null);
      const [data, setData] = React.useState(null);
      const [msg, setMsg] = React.useState('');
      const [saving, setSaving] = React.useState(false);
      const [purgeTargetQq, setPurgeTargetQq] = React.useState('');
      const [purgeNonce, setPurgeNonce] = React.useState('');
      const [alignQqId, setAlignQqId] = React.useState('');
      const [alignQqName, setAlignQqName] = React.useState('');
      const [alignTbId, setAlignTbId] = React.useState('');
      const [alignTbName, setAlignTbName] = React.useState('');
      const [importChatDraft, setImportChatDraft] = React.useState('');
      const [clinicLive, setClinicLive] = React.useState(null);
      const [relayGroup, setRelayGroup] = React.useState('');
      const [relayTarget, setRelayTarget] = React.useState('');
      const [relayMsg, setRelayMsg] = React.useState('');
      const [exploreInput, setExploreInput] = React.useState('');
      const [bookTitle, setBookTitle] = React.useState('');
      const [bookAuthor, setBookAuthor] = React.useState('');
      const [bookCat, setBookCat] = React.useState('随笔');
      const [bookChapters, setBookChapters] = React.useState(10);
      const [habitRel, setHabitRel] = React.useState('');
      const [habitCond, setHabitCond] = React.useState('');
      const [habitAnti, setHabitAnti] = React.useState('');
      const [timelineFilter, setTimelineFilter] = React.useState('all');
      const [timelinePage, setTimelinePage] = React.useState(1);

      const curSub = subMap[mod] || MODULES.find(m => m.id === mod)?.subtabs[0]?.id || '';
      const setCurSub = (sid) => setSubMap(prev => ({ ...prev, [mod]: sid }));
      const jumpTo = (modId, subId) => {
        setMod(modId);
        if (subId) setSubMap(prev => ({ ...prev, [modId]: subId }));
        setSearchOpen(false);
        setThemeMenuOpen(false);
      };

      const [form, setForm] = React.useState({
        persona: '',
        obEnabled: false,
        obMode: 'forward',
        obUrl: 'ws://127.0.0.1:3001',
        obPort: '6199',
        obToken: '',
        ownerQq: '',
        allowedQqs: '',
        groupEnabled: true,
        allowedGroupQqs: '',
        groupAddressNames: '大肥鱼, 小鲸鱼, 肥鱼',
        groupReplyProb: 0.15,
        groupAirMaxTurns: 3,
        groupEngageMinutes: 5,
        groupAutoJudge: true,
        groupRepeatEnabled: true,
        groupSmartQuoteEnabled: true,
        groupCourtesyMuteEnabled: true,
        groupFreshnessGateEnabled: true,
        groupJokeBoundaryEnabled: true,
        groupFishGuardEnabled: true,
        groupSpamCmdFilterEnabled: true,
        groupRelayEnabled: true,
        groupEnergyEnabled: true,
        groupTurnGuardEnabled: true,
        agentPresetId: 'chat',
        city: '北京',
        sleepStart: 23,
        wakeHour: 8,
        napEnabled: true,
        napStart: 13,
        napEnd: 14,
        quietStart: 1,
        quietEnd: 8,
        energyDecay: 2.5,
        energyRecover: 11,
        stickerEnabled: true,
        stickerPrivate: true,
        stickerGroup: true,
        stickerAutoReply: true,
        stickerPrivProb: 0.45,
        stickerGroupProb: 0.35,
        stickerMinScore: 0.34,
        stickerCooldown: 15,
        stickerEmbeddingEnabled: true,
        stickerEmbeddingBase: 'http://127.0.0.1:3020/v1',
        stickerEmbeddingModel: 'bge-m3',
        stickerEnabledPacks: ['blue-fat-fish-meme-pack', 'deepseek-fanart-meme-pack', 'juxueli-meme-pack', 'official-001', 'custom'],
        qqAutoSyncStatus: true,
        qqAutoSyncSig: false,
        qqTypingIndicator: true,
        qzoneEnabled: true,
        qzoneDefaultRight: 4,
        qzoneAutoLike: true,
        qzoneAutoComment: false,
        ttsEnabled: true,
        ttsApiBase: 'http://127.0.0.1:9880',
        ttsBreezeEnabled: false,
        ttsBreezeApiBase: 'https://api.breeze.blue',
        ttsBreezeModelId: 'breeze-tts-2.6',
        ttsBreezeVoiceId: '',
        ttsBreezeAutoInstructions: true,
        ttsBreezeDefaultInstructions: '',
        ttsBreezeTimeoutMs: 20000,
        ttsBreezeFallbackLocal: true,
        ttsPrivate: true,
        ttsGroup: true,
        ttsAutoVoice: false,
        ttsPrivProb: 0.2,
        ttsGroupProb: 0.1,
        ttsAlsoText: false,
        ttsMaxChars: 100,
        ttsCooldown: 30,
        proactiveEnabled: true,
        morningEnabled: true,
        goodnightEnabled: true,
        groupGoodnightEnabled: true,
        rhythmAdaptEnabled: true,
        eveningQuotaReserve: 1,
        maxUnansweredPrivate: 2,
        mealEnabled: true,
        annivEnabled: true,
        followupEnabled: true,
        dailyLimit: 5,
        minInterval: 90,
        idleEnabled: true,
        idleAfterMinutes: 30,
        idleChatEnabled: true,
        idleTiebaEnabled: true,
        idleTiebaBars: '图拉丁, 抗压背锅, 孙笑川',
        idleShareToOwner: true,
        idleLearnEnabled: true,
        groupWarmEnabled: true,
        groupWarmIdleMinutes: 120,
        groupWarmCooldownMinutes: 180,
        groupWarmDailyLimit: 2,
        groupWarmMaxUnanswered: 1,
        groupWarmGroups: '',
        autoAdoptLearning: true,
        debounceEnabled: true,
        goodnightSilence: true,
        recallSilence: true,
        segEnabled: true,
        segmentGapMs: 1000,
        segmentMaxParts: 4,
        pokeEnabled: true,
        preReplyReactionEnabled: false,
        preReplyReactionMode: 'emotional_keep',
        emotionEngineEnabled: true,
        peopleAlignEnabled: true,
        pureCompanionTools: false,
        crossGroupToPrivate: true,
        dynamicContextBudget: 1400,
        compEnabled: true,
        compThresholdPct: 12,
        compRetainTokens: 15000,
        compMaxTokens: 6000,
        autoScheduleEnabled: true,
        autoDiaryEnabled: true,
        autoDreamEnabled: true,
        sleepRestGate: false,
        busyReplyGate: false,
        cnHolidaySync: true,
        bookshelfEnabled: true,
        growthTreeEnabled: true,
        preFirstTokenSteering: true,
        passiveCadenceGuard: true,
        recallVaultEnabled: true,
        memoryAutoSummaryEnabled: true,
        recentFactGuardEnabled: true,
        habitNotebookEnabled: true,
        gengwikiAutoInject: true,
        purposeEngineEnabled: true,
        antiBrainwashEnabled: true,
        antiBrainwashMinOcc: 3,
        antiBrainwashMinDays: 30,
        soulEnabled: true,
        soulCuriosity: 0.45,
        soulNightOwl: 0.35,
        soulPokeBias: 0.45,
        soulChattiness: 0.55,
        soulTease: 0.50,
        soulSticker: 0.45,
        explorationEnabled: true,
        weatherShiftAlert: true,
        backupAutoEnabled: true,
        replacementRulesText: '',
        weatherProvider: 'openmeteo',
        qweatherHost: '',
        qweatherKey: '',
        newsRss: 'https://daily.juya.uk/rss.xml',
        webFetchEnabled: true,
        mediaSenseEnabled: true,
        gifStoryboardEnabled: true,
        visionCompressEnabled: true,
        visionMaxDim: 1024,
        officeDocParseEnabled: true,
        visionApiBase: '',
        visionApiKey: '',
        visionModel: '',
        phoneEnabled: false,
        phoneActionGateEnabled: true,
        phoneAdbPath: 'adb',
        phoneSerial: '127.0.0.1:5555',
        phoneAlwaysMount: false,
        phoneAllowSensitive: false,
        phoneMaxActionsPerMin: 20,
        phoneAllowedPkgs: '',
        phoneBlockedPkgs: '',
        phoneSubagentEnabled: true,
        phoneScreenOffMode: true,
        phoneDisplayWidth: 720,
        phoneDisplayHeight: 1600,
        phoneMaxSteps: 12,
        phoneTaskTimeoutSec: 180,
        phoneVisionBase: 'http://127.0.0.1:3020/v1',
        phoneVisionKey: '',
        phoneVisionModel: '',
        phoneNotifyComplete: true,
        tiebaEnabled: true,
        tiebaBars: '图拉丁, 抗压背锅, 孙笑川',
        tiebaReplyBars: [],
        tiebaPostBars: [],
        tiebaLearnBars: ['图拉丁', '抗压背锅', '孙笑川'],
        tiebaPermReply: false,
        tiebaPermImageReply: true,
        tiebaImageProb: 0.35,
        tiebaPermSubReply: false,
        tiebaPermPost: false,
        tiebaPermSign: true,
        tiebaPermInbox: false,
        tiebaPermLearn: true,
        tiebaHourlyLimit: 6,
        tiebaMinInterval: 120,
        tiebaBrowseInterval: 60,
        tiebaInteractInterval: 30,
        tiebaPostCooldownHours: 12,
        biliEnabled: false,
        biliFeedMode: 'popular',
        biliKeywords: 'DeepSeek, AI, 整活, 猫meme',
        biliScrollInterval: 90,
        biliDigestEnabled: true,
        biliAutoLearn: true,
        biliPermComment: false,
        biliPermReply: false,
        biliPermImageReply: true,
        biliPermLike: false,
        biliPermCoin: false,
        biliPermDynamic: false,
        biliPermInbox: false,
        biliPermDm: false,
        biliPermDmMonitor: false,
        biliDmScope: 'allowlist',
        biliDmAllowedUids: '',
        biliWriteDaily: 10,
        biliCoinDaily: 2,
        // Phase 1~3 新增配置：Laya / 云端 API / 复杂度路由 / 手机安全沙箱 / 多协议热备
        layaEnabled: false,
        layaEndpoint: 'http://127.0.0.1:11436',
        layaTimeoutMs: 1200,
        brainDailyBudgetCny: 0,
        tierSimpleProvider: '',
        tierSimpleModel: '',
        tierStandardProvider: '',
        tierStandardModel: '',
        tierComplexProvider: '',
        tierComplexModel: '',
        tierMultimodalProvider: '',
        tierMultimodalModel: '',
        cloudEmbEnabled: false,
        cloudEmbProvider: 'openai_compat',
        cloudEmbBaseUrl: '',
        cloudEmbApiKey: '',
        cloudEmbModel: '',
        cloudTtsEnabled: false,
        cloudTtsProvider: 'indextts',
        cloudTtsBaseUrl: '',
        cloudTtsApiKey: '',
        cloudTtsModel: '',
        cloudTtsVoice: '',
        cloudVisEnabled: false,
        cloudVisProvider: 'openai_compat',
        cloudVisBaseUrl: '',
        cloudVisApiKey: '',
        cloudVisModel: '',
        cloudSumEnabled: false,
        cloudSumProvider: 'openai_compat',
        cloudSumBaseUrl: '',
        cloudSumApiKey: '',
        cloudSumModel: '',
        phoneTakeoverGuard: true,
        phonePiiRedaction: true,
        phoneAppJailAllow: '',
        phoneAppJailDeny: '',
        transportFailoverEnabled: false,
        transportMilkyEnabled: false,
        transportMilkyUrl: '',
        transportMilkyToken: '',
      });

      const [layaHealth, setLayaHealth] = React.useState(null);
      const [dagNodes, setDagNodes] = React.useState([]);
      const [dagQuery, setDagQuery] = React.useState('');
      const [agiEval, setAgiEval] = React.useState(null);
      const [slopReport, setSlopReport] = React.useState(null);
      const [dreamRes, setDreamRes] = React.useState(null);

      const loadLayaHealth = React.useCallback(async () => {
        try {
          const r = await fetch(API + '/agi/laya-health', { cache: 'no-store' });
          const j = await r.json();
          if (j.ok) setLayaHealth(j);
        } catch (err) {
          setLayaHealth({ ok: true, online: false, error: String(err?.message || err) });
        }
      }, []);

      const loadDagNodes = React.useCallback(async (q = '') => {
        try {
          const r = await fetch(`${API}/compaction/dag?limit=15&q=${encodeURIComponent(q || '')}`, { cache: 'no-store' });
          const j = await r.json();
          if (j.ok) setDagNodes(j.items || []);
        } catch {}
      }, []);

      React.useEffect(() => {
        if (mod === 'system' && curSub === 'metrics') loadLayaHealth();
        if (mod === 'system' && curSub === 'context') loadDagNodes(dagQuery);
      }, [mod, curSub, loadLayaHealth, loadDagNodes]);

      const [biliQr, setBiliQr] = React.useState(null);
      const [biliCookieInput, setBiliCookieInput] = React.useState('');
      const [biliTestKw, setBiliTestKw] = React.useState('');
      const [biliLastResult, setBiliLastResult] = React.useState('');
      const [biliDmUid, setBiliDmUid] = React.useState('');
      const [biliDmBody, setBiliDmBody] = React.useState('');
      const [biliDigest, setBiliDigest] = React.useState({ dates: [], active_date: '', dir: '', entries: [], content: '', loading: false });

      const loadBiliDigest = React.useCallback(async (date = '') => {
        setBiliDigest(prev => ({ ...prev, loading: true }));
        try {
          const qs = date ? `?date=${encodeURIComponent(date)}` : '';
          const res = await fetch(`${API}/bilibili/digests${qs}`, { cache: 'no-store' });
          const json = await res.json();
          if (json.ok) {
            setBiliDigest({
              dates: json.dates || [],
              active_date: json.active_date || '',
              dir: json.dir || '',
              entries: json.entries || [],
              content: json.content || '',
              loading: false,
            });
          } else {
            setBiliDigest(prev => ({ ...prev, loading: false }));
          }
        } catch {
          setBiliDigest(prev => ({ ...prev, loading: false }));
        }
      }, []);

      React.useEffect(() => {
        if (mod === 'community' && (subMap.community || '') === 'bili_scroll') {
          loadBiliDigest(biliDigest.active_date || '');
        }
      }, [mod, subMap.community]);

      React.useEffect(() => {
        if (!biliQr || !biliQr.login_id || !['waiting', 'scanned'].includes(biliQr.status)) return;
        const timer = setInterval(async () => {
          try {
            const res = await fetch(API + '/bilibili/login/poll', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ login_id: biliQr.login_id }),
            });
            const data = await res.json();
            setBiliQr(prev => prev ? { ...prev, status: data.status || prev.status, message: data.message || '', account: data.account || prev.account } : null);
            if (data.status === 'confirmed') {
              setMsg('B站扫码登录成功：' + (data.account?.name || ''));
              load();
            }
          } catch {}
        }, 2500);
        return () => clearInterval(timer);
      }, [biliQr?.login_id, biliQr?.status]);

      const [tiebaQr, setTiebaQr] = React.useState(null);
      const [tiebaCookieInput, setTiebaCookieInput] = React.useState('');
      const [tiebaTestBar, setTiebaTestBar] = React.useState('');

      React.useEffect(() => {
        if (!tiebaQr || !tiebaQr.login_id || !['waiting', 'scanned'].includes(tiebaQr.status)) return;
        const timer = setInterval(async () => {
          try {
            const res = await fetch(API + '/tieba/login/poll', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ login_id: tiebaQr.login_id }),
            });
            const data = await res.json();
            setTiebaQr(prev => prev ? { ...prev, status: data.status || prev.status, message: data.message || '', auth: data.auth || prev.auth } : null);
            if (data.status === 'confirmed') {
              setMsg(data.message || '贴吧扫码登录成功喵~');
              load();
            }
          } catch {}
        }, 2000);
        return () => clearInterval(timer);
      }, [tiebaQr?.login_id, tiebaQr?.status]);
      const [directKind, setDirectKind] = React.useState('reply');
      const [directMode, setDirectMode] = React.useState('dry');
      const [directBar, setDirectBar] = React.useState('大肥鱼');
      const [directTid, setDirectTid] = React.useState('');
      const [directTitle, setDirectTitle] = React.useState('');
      const [directBody, setDirectBody] = React.useState('');
      const [directStickerQ, setDirectStickerQ] = React.useState('');
      const [tiebaLastResult, setTiebaLastResult] = React.useState('');

      const [newDateTitle, setNewDateTitle] = React.useState('');
      const [newDateMonth, setNewDateMonth] = React.useState('12');
      const [newDateDay, setNewDateDay] = React.useState('18');
      const [newDiaryKind, setNewDiaryKind] = React.useState('diary');
      const [newDiaryText, setNewDiaryText] = React.useState('');
      const [newMemText, setNewMemText] = React.useState('');
      const [newMemKind, setNewMemKind] = React.useState('fact');
      const [newMemImprint, setNewMemImprint] = React.useState(false);
      const [memKindFilter, setMemKindFilter] = React.useState('all');
      const [memSearch, setMemSearch] = React.useState('');
      const [memPageSize, setMemPageSize] = React.useState(12);
      const [memPageState, setMemPageState] = React.useState({ items: null, total: 0, page: 1, totalPages: 1, counts: null, loading: false });
      const [newCoreLabel, setNewCoreLabel] = React.useState('');
      const [newCoreContent, setNewCoreContent] = React.useState('');
      const [newLearnSit, setNewLearnSit] = React.useState('');
      const [newLearnLabel, setNewLearnLabel] = React.useState('');
      const [newLearnMeaning, setNewLearnMeaning] = React.useState('');
      const [newLearnAvoid, setNewLearnAvoid] = React.useState('严肃求助、对方难受');
      const [portraitCall, setPortraitCall] = React.useState('主人');
      const [portraitRel, setPortraitRel] = React.useState('最重要的人');
      const [portraitWeight, setPortraitWeight] = React.useState(92);
      const [portraitNotes, setPortraitNotes] = React.useState('');

      const [stickerName, setStickerName] = React.useState('');
      const [stickerEmotion, setStickerEmotion] = React.useState('开心');
      const [stickerTags, setStickerTags] = React.useState('');
      const [stickerUseWhen, setStickerUseWhen] = React.useState('');
      const [stickerDataUrl, setStickerDataUrl] = React.useState('');
      const [stickerFilter, setStickerFilter] = React.useState('');
      const [stickerPackFilter, setStickerPackFilter] = React.useState('');
      const [stickerSemanticMode, setStickerSemanticMode] = React.useState(true);
      const [stickerGallery, setStickerGallery] = React.useState({ items: null, total: 0, page: 1, mode: 'browse', loading: false });
      const [memeGallery, setMemeGallery] = React.useState({ items: null, stats: null, loading: false });
      const [memeFilter, setMemeFilter] = React.useState('');
      const [memeVibeFilter, setMemeVibeFilter] = React.useState('all');
      const [memeName, setMemeName] = React.useState('');
      const [memeVibe, setMemeVibe] = React.useState('抽象');
      const [memeHint, setMemeHint] = React.useState('');
      const [memeDataUrl, setMemeDataUrl] = React.useState('');
      const [gwState, setGwState] = React.useState({ status: null, trending: [], loading: false });
      const [gwApiKey, setGwApiKey] = React.useState('');
      const [forgeTpl, setForgeTpl] = React.useState('luxun');
      const [forgeText, setForgeText] = React.useState('');
      const [forgeAuthor, setForgeAuthor] = React.useState('鲁迅');
      const [forgeStamp, setForgeStamp] = React.useState('典');
      const [forgePreview, setForgePreview] = React.useState('');

      const [qqSigInput, setQqSigInput] = React.useState('');
      const [qqStatusWording, setQqStatusWording] = React.useState('在小屋摸鱼中');
      const [qqStatusFaceId, setQqStatusFaceId] = React.useState('14');
      const [qzonePostText, setQzonePostText] = React.useState('');
      const [qzonePostRight, setQzonePostRight] = React.useState('4');
      const [qzoneTargetUin, setQzoneTargetUin] = React.useState('');
      const [qzoneFeeds, setQzoneFeeds] = React.useState([]);
      const [qzoneCommentMap, setQzoneCommentMap] = React.useState({});
      const [qqCustomFaces, setQqCustomFaces] = React.useState([]);
      const [phoneProbe, setPhoneProbe] = React.useState(null);
      const [phoneSnap, setPhoneSnap] = React.useState(null);
      const [phoneTaskGoal, setPhoneTaskGoal] = React.useState('');
      const [phoneTaskApp, setPhoneTaskApp] = React.useState('');
      const [phoneSubStatus, setPhoneSubStatus] = React.useState(null);
      const [phoneSubFrame, setPhoneSubFrame] = React.useState(null);
      const [ttsTestText, setTtsTestText] = React.useState('[笑]主人晚上好呀，大肥鱼现在会用新声音说话啦！');
      const [wxTestChat, setWxTestChat] = React.useState('文件传输助手');
      const [wxTestText, setWxTestText] = React.useState('喵~这是大肥鱼通过无头虚拟屏发来的测试文字！');
      const [ttsTestInstructions, setTtsTestInstructions] = React.useState('');
      const [ttsPreviewUrl, setTtsPreviewUrl] = React.useState('');
      const [ttsTestInfo, setTtsTestInfo] = React.useState('');
      const [warmTestGroupId, setWarmTestGroupId] = React.useState('');

      const theme = THEMES[themeKey] || THEMES.dark;
      const setTheme = (k) => {
        setThemeKey(k);
        try { localStorage.setItem('dafeiyu.house.theme', k); } catch {}
      };

      React.useEffect(() => {
        const onKey = (e) => {
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
            e.preventDefault();
            setSearchOpen(v => !v);
            setSearchQuery('');
          } else if (e.key === 'Escape') {
            setSearchOpen(false);
            setThemeMenuOpen(false);
            setCardMenuOpen(false);
            setCardModalMode('');
          }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
      }, []);

      React.useEffect(() => {
        if (!cardMenuOpen) return;
        const onDown = (e) => {
          if (cardWrapRef.current && !cardWrapRef.current.contains(e.target)) {
            setCardMenuOpen(false);
          }
        };
        document.addEventListener('mousedown', onDown);
        return () => document.removeEventListener('mousedown', onDown);
      }, [cardMenuOpen]);

      const load = React.useCallback(async () => {
        try {
          const res = await fetch(API + '/snapshot', { cache: 'no-store' });
          const json = await res.json();
          if (!json.ok) throw new Error(json.error || '加载失败');
          setData(json);
          const s = json.settings || {};
          const nextForm = {
            persona: s.persona || '',
            obEnabled: !!s.onebot?.enabled,
            obMode: s.onebot?.mode || 'forward',
            obUrl: s.onebot?.url || 'ws://127.0.0.1:3001',
            obPort: String(s.onebot?.reverse_port || 6199),
            obToken: s.onebot?.access_token || '',
            ownerQq: s.onebot?.owner_qq || '',
            allowedQqs: (s.onebot?.allowed_private_qqs || []).join(', '),
            groupEnabled: s.onebot?.group_enabled !== false,
            allowedGroupQqs: (s.onebot?.allowed_group_qqs || []).join(', '),
            groupAddressNames: (s.onebot?.group_address_names || ['大肥鱼', '小鲸鱼', '肥鱼']).join(', '),
            groupReplyProb: s.onebot?.group_reply_probability ?? 0.15,
            groupAirMaxTurns: s.onebot?.group_air_guard_max_turns ?? 3,
            groupEngageMinutes: s.onebot?.group_engagement_minutes ?? 5,
            groupAutoJudge: s.onebot?.group_auto_judge_enabled !== false,
            groupRepeatEnabled: s.onebot?.group_repeat_enabled !== false,
            groupSmartQuoteEnabled: s.onebot?.group_smart_quote_enabled !== false,
            groupCourtesyMuteEnabled: s.onebot?.group_courtesy_mute_enabled !== false,
            groupFreshnessGateEnabled: s.onebot?.group_freshness_gate_enabled !== false,
            groupJokeBoundaryEnabled: s.onebot?.group_joke_boundary_enabled !== false,
            groupFishGuardEnabled: s.onebot?.group_fish_guard_enabled !== false,
            groupSpamCmdFilterEnabled: s.onebot?.group_spam_cmd_filter_enabled !== false,
            groupRelayEnabled: s.onebot?.group_relay_enabled !== false,
            groupEnergyEnabled: s.onebot?.group_energy_enabled !== false,
            groupTurnGuardEnabled: s.onebot?.group_turn_guard_enabled !== false,
            wxEnabled: s.wechat?.enabled === true,
            wxSelfName: s.wechat?.self_name || '',
            wxOwnerName: s.wechat?.owner_name || '',
            wxMergeOwnerToQq: s.wechat?.merge_owner_to_qq !== false,
            wxAllowAllPrivate: s.wechat?.allow_all_private !== false,
            wxAllowedPrivateNames: (s.wechat?.allowed_private_names || []).join(', '),
            wxBlockedPrivateNames: (s.wechat?.blocked_private_names || []).join(', '),
            wxGroupEnabled: s.wechat?.group_enabled !== false,
            wxAllowAllGroups: s.wechat?.allow_all_groups !== false,
            wxAllowedGroupNames: (s.wechat?.allowed_group_names || []).join(', '),
            wxBlockedGroupNames: (s.wechat?.blocked_group_names || []).join(', '),
            wxPollIntervalMs: s.wechat?.poll_interval_ms ?? 1000,
            wxReadImages: s.wechat?.read_images !== false,
            wxSendStickers: s.wechat?.send_stickers !== false,
            wxAlwaysKeepVdisplay: s.wechat?.always_keep_vdisplay !== false,
            wxKeepHome: s.wechat?.keep_wechat_home !== false,
            agentPresetId: s.chat?.agent_preset_id || 'chat',
            city: s.life?.city || '北京',
            sleepStart: s.life?.sleep_hour ?? s.life?.sleep_start_hour ?? 23,
            wakeHour: s.life?.wake_hour ?? 8,
            napEnabled: s.life?.nap_enabled !== false,
            napStart: s.life?.nap_start_hour ?? 13,
            napEnd: s.life?.nap_end_hour ?? 14,
            quietStart: s.life?.quiet_start_hour ?? 1,
            quietEnd: s.life?.quiet_end_hour ?? 8,
            energyDecay: s.life?.energy_decay_per_hour ?? 2.5,
            energyRecover: s.life?.energy_recover_sleep_per_hour ?? 11,
            stickerEnabled: s.stickers?.enabled !== false,
            stickerPrivate: s.stickers?.allow_in_private !== false,
            stickerGroup: s.stickers?.allow_in_group !== false,
            stickerAutoReply: s.stickers?.auto_reply_enabled !== false,
            stickerPrivProb: s.stickers?.private_probability ?? 0.45,
            stickerGroupProb: s.stickers?.group_probability ?? 0.35,
            stickerMinScore: s.stickers?.min_score ?? 0.34,
            stickerCooldown: s.stickers?.cooldown_seconds ?? 15,
            stickerEmbeddingEnabled: s.stickers?.embedding_enabled !== false,
            stickerEmbeddingBase: s.stickers?.embedding_api_base || 'http://127.0.0.1:3020/v1',
            stickerEmbeddingModel: s.stickers?.embedding_model || 'bge-m3',
            stickerEnabledPacks: s.stickers?.enabled_packs || ['blue-fat-fish-meme-pack', 'deepseek-fanart-meme-pack', 'juxueli-meme-pack', 'official-001', 'custom'],
            qqAutoSyncStatus: s.qq_social?.auto_sync_status !== false,
            qqAutoSyncSig: s.qq_social?.auto_sync_signature === true,
            qqTypingIndicator: s.qq_social?.typing_indicator_enabled !== false,
            qzoneEnabled: s.qq_social?.qzone_enabled !== false,
            qzoneDefaultRight: s.qq_social?.qzone_default_right ?? 4,
            qzoneAutoLike: s.qq_social?.qzone_auto_like_owner !== false,
            qzoneAutoComment: s.qq_social?.qzone_auto_comment_owner === true,
            ttsEnabled: s.tts?.enabled !== false,
            ttsApiBase: s.tts?.api_base || 'http://127.0.0.1:9880',
            ttsBreezeEnabled: s.tts?.breeze_enabled === true,
            ttsBreezeApiBase: s.tts?.breeze_api_base || 'https://api.breeze.blue',
            ttsBreezeModelId: s.tts?.breeze_model_id || 'breeze-tts-2.6',
            ttsBreezeVoiceId: s.tts?.breeze_voice_id || '',
            ttsBreezeAutoInstructions: s.tts?.breeze_auto_instructions !== false,
            ttsBreezeDefaultInstructions: s.tts?.breeze_default_instructions || '',
            ttsBreezeTimeoutMs: s.tts?.breeze_timeout_ms ?? 20000,
            ttsBreezeFallbackLocal: s.tts?.breeze_fallback_local !== false,
            ttsPrivate: s.tts?.allow_in_private !== false,
            ttsGroup: s.tts?.allow_in_group !== false,
            ttsAutoVoice: s.tts?.auto_voice_enabled === true,
            ttsPrivProb: s.tts?.private_probability ?? 0.2,
            ttsGroupProb: s.tts?.group_probability ?? 0.1,
            ttsAlsoText: s.tts?.also_send_text === true,
            ttsMaxChars: s.tts?.max_chars ?? 100,
            ttsCooldown: s.tts?.cooldown_seconds ?? 30,
            proactiveEnabled: s.proactive?.enabled !== false,
            unifiedHeartbeatEnabled: s.proactive?.unified_heartbeat_enabled !== false,
            heartbeatIntervalMinutes: s.proactive?.heartbeat_interval_minutes ?? 45,
            morningEnabled: s.proactive?.morning_greeting_enabled !== false,
            goodnightEnabled: s.proactive?.goodnight_enabled !== false,
            groupGoodnightEnabled: s.proactive?.group_goodnight_enabled !== false,
            rhythmAdaptEnabled: s.proactive?.rhythm_adapt_enabled !== false,
            eveningQuotaReserve: s.proactive?.evening_quota_reserve ?? 1,
            maxUnansweredPrivate: s.proactive?.max_unanswered_private ?? 2,
            mealEnabled: s.proactive?.meal_share_enabled !== false,
            annivEnabled: s.proactive?.anniversary_enabled !== false,
            followupEnabled: s.proactive?.followup_enabled !== false,
            dailyLimit: s.proactive?.daily_limit ?? 5,
            minInterval: s.proactive?.min_interval_minutes ?? 90,
            idleEnabled: s.proactive?.idle_enabled !== false,
            idleAfterMinutes: s.proactive?.idle_after_minutes ?? 30,
            idleChatEnabled: s.proactive?.idle_chat_enabled !== false,
            idleTiebaEnabled: s.proactive?.idle_tieba_enabled !== false,
            idleTiebaBars: (s.proactive?.idle_tieba_bars || ['图拉丁', '抗压背锅', '孙笑川']).join(', '),
            idleShareToOwner: s.proactive?.idle_share_to_owner !== false,
            idleLearnEnabled: s.proactive?.idle_learn_enabled !== false,
            groupWarmEnabled: s.proactive?.group_warm_enabled !== false,
            groupWarmIdleMinutes: s.proactive?.group_warm_idle_minutes ?? 120,
            groupWarmCooldownMinutes: s.proactive?.group_warm_cooldown_minutes ?? 180,
            groupWarmDailyLimit: s.proactive?.group_warm_daily_limit ?? 2,
            groupWarmMaxUnanswered: s.proactive?.group_warm_max_unanswered ?? 1,
            groupWarmGroups: (s.proactive?.group_warm_groups || []).join(', '),
            autoAdoptLearning: s.learning?.auto_adopt_enabled !== false,
            debounceEnabled: s.chat?.debounce_enabled !== false,
            goodnightSilence: s.chat?.goodnight_silence_enabled !== false,
            recallSilence: s.chat?.recall_silence_enabled !== false,
            segEnabled: s.chat?.segmentation_enabled !== false,
            segmentGapMs: s.chat?.segment_gap_ms ?? 1000,
            segmentMaxParts: s.chat?.segment_max_parts ?? 4,
            pokeEnabled: s.chat?.poke_enabled !== false,
            preReplyReactionEnabled: s.chat?.pre_reply_reaction_enabled === true,
            preReplyReactionMode: s.chat?.pre_reply_reaction_mode || 'emotional_keep',
            emotionEngineEnabled: s.chat?.emotion_engine_enabled !== false,
            peopleAlignEnabled: s.chat?.people_align_enabled !== false,
            pureCompanionTools: s.chat?.pure_companion_tools === true,
            crossGroupToPrivate: s.chat?.cross_group_to_private !== false,
            dynamicContextBudget: s.chat?.dynamic_context_budget ?? 1400,
            compEnabled: s.chat?.compaction?.enabled !== false,
            compThresholdPct: Math.round((s.chat?.compaction?.thresholdRatio ?? 0.12) * 10000) / 100,
            compRetainTokens: s.chat?.compaction?.retainTokens ?? 15000,
            compMaxTokens: s.chat?.compaction?.maxTokens ?? 6000,
            autoScheduleEnabled: s.life?.auto_schedule_enabled !== false,
            autoDiaryEnabled: s.life?.auto_diary_enabled !== false,
            autoDreamEnabled: s.life?.auto_dream_enabled !== false,
            sleepRestGate: s.life?.sleep_rest_gate_enabled === true,
            busyReplyGate: s.life?.busy_reply_gate_enabled === true,
            cnHolidaySync: s.life?.cn_holiday_sync_enabled !== false,
            bookshelfEnabled: s.life?.bookshelf_enabled !== false,
            growthTreeEnabled: s.life?.growth_tree_enabled !== false,
            preFirstTokenSteering: s.chat?.pre_first_token_steering_enabled !== false,
            passiveCadenceGuard: s.chat?.passive_cadence_guard_enabled !== false,
            recallVaultEnabled: s.chat?.recall_vault_enabled !== false,
            memoryAutoSummaryEnabled: s.memory?.auto_summary_enabled !== false,
            recentFactGuardEnabled: s.memory?.recent_fact_guard_enabled !== false,
            habitNotebookEnabled: s.memory?.habit_notebook_enabled !== false,
            gengwikiAutoInject: s.gengwiki?.auto_inject !== false,
            purposeEngineEnabled: s.proactive?.purpose_engine_enabled !== false,
            antiBrainwashEnabled: s.learning?.anti_brainwash_enabled !== false,
            antiBrainwashMinOcc: s.learning?.anti_brainwash_min_occurrences ?? 3,
            antiBrainwashMinDays: s.learning?.anti_brainwash_min_days ?? 30,
            soulEnabled: s.soul_profile?.enabled !== false,
            soulCuriosity: s.soul_profile?.curiosity_rate ?? 0.45,
            soulNightOwl: s.soul_profile?.night_owl_level ?? 0.35,
            soulPokeBias: s.soul_profile?.poke_back_bias ?? 0.45,
            soulChattiness: s.soul_profile?.chattiness ?? 0.55,
            soulTease: s.soul_profile?.tease_playfulness ?? 0.50,
            soulSticker: s.soul_profile?.sticker_affinity ?? 0.45,
            explorationEnabled: s.proactive?.exploration_enabled !== false,
            weatherShiftAlert: s.proactive?.weather_shift_alert_enabled !== false,
            backupAutoEnabled: s.backup?.auto_enabled !== false,
            replacementRulesText: (s.chat?.replacement_rules || []).map(r => `${r.find}=>${r.replace ?? ''}`).join('\n'),
            weatherProvider: s.perception?.weather_provider || 'openmeteo',
            qweatherHost: s.perception?.qweather_host || '',
            qweatherKey: s.perception?.qweather_api_key || '',
            newsRss: s.perception?.news_rss_url || 'https://daily.juya.uk/rss.xml',
            webFetchEnabled: s.perception?.web_fetch_enabled !== false,
            mediaSenseEnabled: s.perception?.media_sense_enabled !== false,
            gifStoryboardEnabled: s.perception?.gif_storyboard_enabled !== false,
            visionCompressEnabled: s.perception?.vision_compress_enabled !== false,
            visionMaxDim: s.perception?.vision_max_dim ?? 1024,
            officeDocParseEnabled: s.perception?.office_doc_parse_enabled !== false,
            visionApiBase: s.perception?.vision_api_base || '',
            visionApiKey: s.perception?.vision_api_key || '',
            visionModel: s.perception?.vision_model || '',
            phoneEnabled: s.phone?.enabled === true,
            phoneActionGateEnabled: s.phone?.action_gate_enabled !== false,
            phoneAdbPath: s.phone?.adb_path || 'adb',
            phoneSerial: s.phone?.serial || '127.0.0.1:5555',
            phoneAlwaysMount: s.phone?.always_mount === true,
            phoneAllowSensitive: s.phone?.allow_sensitive_actions === true,
            phoneMaxActionsPerMin: s.phone?.max_actions_per_minute ?? 20,
            phoneAllowedPkgs: (s.phone?.allowed_packages || []).join(', '),
            phoneBlockedPkgs: (s.phone?.blocked_packages || []).join(', '),
            phoneSubagentEnabled: s.phone?.subagent_enabled !== false,
            phoneScreenOffMode: s.phone?.screen_off_mode !== false,
            phoneDisplayWidth: s.phone?.display_width ?? 720,
            phoneDisplayHeight: s.phone?.display_height ?? 1600,
            phoneMaxSteps: s.phone?.max_steps ?? 12,
            phoneTaskTimeoutSec: s.phone?.task_timeout_sec ?? 180,
            phoneVisionBase: s.phone?.vision_api_base || 'http://127.0.0.1:3020/v1',
            phoneVisionKey: s.phone?.vision_api_key || '',
            phoneVisionModel: s.phone?.vision_model || '',
            phoneNotifyComplete: s.phone?.notify_on_complete !== false,
            tiebaEnabled: s.tieba?.enabled !== false,
            tiebaBars: (s.tieba?.bars || ['图拉丁', '抗压背锅', '孙笑川']).join(', '),
            tiebaReplyBars: s.tieba?.autonomous_reply_bars || [],
            tiebaPostBars: s.tieba?.proactive_post_bars || [],
            tiebaLearnBars: s.tieba?.learning_bars || [],
            tiebaPermReply: s.tieba?.permissions?.reply === true,
            tiebaPermImageReply: s.tieba?.permissions?.image_reply !== false,
            tiebaImageProb: s.tieba?.image_reply_probability ?? 0.35,
            tiebaPermSubReply: s.tieba?.permissions?.sub_reply === true,
            tiebaPermPost: s.tieba?.permissions?.post === true,
            tiebaPermSign: s.tieba?.permissions?.sign !== false,
            tiebaPermInbox: s.tieba?.permissions?.inbox_monitor === true,
            tiebaPermLearn: s.tieba?.permissions?.bar_style_learning !== false,
            tiebaHourlyLimit: s.tieba?.limits?.hourly_write_limit ?? 6,
            tiebaMinInterval: s.tieba?.limits?.min_write_interval_seconds ?? 120,
            tiebaBrowseInterval: s.tieba?.browse_interval_minutes ?? 60,
            tiebaInteractInterval: s.tieba?.interact_interval_minutes ?? 30,
            tiebaPostCooldownHours: s.tieba?.proactive_post_interval_hours ?? 12,
            biliEnabled: s.bilibili?.enabled === true,
            biliFeedMode: s.bilibili?.feed_mode || 'popular',
            biliKeywords: (s.bilibili?.keywords || ['DeepSeek', 'AI', '整活', '猫meme']).join(', '),
            biliScrollInterval: s.bilibili?.scroll_interval_minutes ?? 90,
            biliDigestEnabled: s.bilibili?.digest_enabled !== false,
            biliAutoLearn: s.bilibili?.auto_learn !== false,
            biliPermComment: s.bilibili?.permissions?.comment === true,
            biliPermReply: s.bilibili?.permissions?.reply === true,
            biliPermImageReply: s.bilibili?.permissions?.image_reply !== false,
            biliPermLike: s.bilibili?.permissions?.like === true,
            biliPermCoin: s.bilibili?.permissions?.coin === true,
            biliPermDynamic: s.bilibili?.permissions?.dynamic === true,
            biliPermInbox: s.bilibili?.permissions?.inbox_monitor === true,
            biliPermDm: s.bilibili?.permissions?.direct_message === true,
            biliPermDmMonitor: s.bilibili?.permissions?.dm_monitor === true,
            biliOwnerUid: String(s.bilibili?.owner_uid || ''),
            biliDmScope: s.bilibili?.dm_scope || 'allowlist',
            biliDmAllowedUids: (s.bilibili?.dm_allowed_uids || []).join(', '),
            biliWriteDaily: s.bilibili?.limits?.write_daily ?? 10,
            biliCoinDaily: s.bilibili?.limits?.coin_daily ?? 2,
            // Phase 1~3
            layaEnabled: s.laya?.enabled === true || s.onebot?.laya_gate_enabled === true,
            layaEndpoint: s.laya?.endpoint || 'http://127.0.0.1:11436',
            layaTimeoutMs: s.laya?.timeout_ms ?? 1200,
            brainDailyBudgetCny: s.brain?.daily_budget_cny ?? 0,
            tierSimpleProvider: s.brain?.tiers?.simple?.provider || '',
            tierSimpleModel: s.brain?.tiers?.simple?.model || '',
            tierStandardProvider: s.brain?.tiers?.standard?.provider || '',
            tierStandardModel: s.brain?.tiers?.standard?.model || '',
            tierComplexProvider: s.brain?.tiers?.complex?.provider || '',
            tierComplexModel: s.brain?.tiers?.complex?.model || '',
            tierMultimodalProvider: s.brain?.tiers?.multimodal?.provider || '',
            tierMultimodalModel: s.brain?.tiers?.multimodal?.model || '',
            cloudEmbEnabled: s.cloud_apis?.embedding?.enabled === true,
            cloudEmbProvider: s.cloud_apis?.embedding?.provider || 'openai_compat',
            cloudEmbBaseUrl: s.cloud_apis?.embedding?.base_url || '',
            cloudEmbApiKey: s.cloud_apis?.embedding?.api_key || '',
            cloudEmbModel: s.cloud_apis?.embedding?.model || '',
            cloudTtsEnabled: s.cloud_apis?.tts?.enabled === true,
            cloudTtsProvider: s.cloud_apis?.tts?.provider || 'indextts',
            cloudTtsBaseUrl: s.cloud_apis?.tts?.base_url || '',
            cloudTtsApiKey: s.cloud_apis?.tts?.api_key || '',
            cloudTtsModel: s.cloud_apis?.tts?.model || '',
            cloudTtsVoice: s.cloud_apis?.tts?.voice || '',
            cloudVisEnabled: s.cloud_apis?.vision?.enabled === true,
            cloudVisProvider: s.cloud_apis?.vision?.provider || 'openai_compat',
            cloudVisBaseUrl: s.cloud_apis?.vision?.base_url || '',
            cloudVisApiKey: s.cloud_apis?.vision?.api_key || '',
            cloudVisModel: s.cloud_apis?.vision?.model || '',
            cloudSumEnabled: s.cloud_apis?.summary?.enabled === true,
            cloudSumProvider: s.cloud_apis?.summary?.provider || 'openai_compat',
            cloudSumBaseUrl: s.cloud_apis?.summary?.base_url || '',
            cloudSumApiKey: s.cloud_apis?.summary?.api_key || '',
            cloudSumModel: s.cloud_apis?.summary?.model || '',
            phoneTakeoverGuard: s.phone?.takeover_guard_enabled !== false,
            phonePiiRedaction: s.phone?.pii_redaction_enabled !== false,
            phoneAppJailAllow: (s.phone?.app_jail_allowlist || []).join(', '),
            phoneAppJailDeny: (s.phone?.app_jail_denylist || []).join(', '),
            transportFailoverEnabled: s.transport?.failover_enabled === true,
            transportMilkyEnabled: s.transport?.milky_enabled === true,
            transportMilkyUrl: s.transport?.milky_base_url || '',
            transportMilkyToken: s.transport?.milky_access_token || '',
          };
          setForm(nextForm);
          setSavedForm(nextForm);
          if (json?.tier_telemetry?.slop_forensics) setSlopReport(json.tier_telemetry.slop_forensics);
          const ownerProf = (json.profiles || []).find(p => p.target_qq === s.onebot?.owner_qq) || (json.profiles || [])[0];
          if (ownerProf) {
            setPortraitCall(ownerProf.preferred_call || '主人');
            setPortraitRel(ownerProf.relationship || '最重要的人');
            setPortraitWeight(ownerProf.weight ?? 92);
            setPortraitNotes(ownerProf.notes || '');
          }
          if ((s.tieba?.autonomous_reply_bars || []).length) {
            setDirectBar(prev => prev || s.tieba.autonomous_reply_bars[0]);
          }
        } catch (err) {
          setMsg('加载陪伴小屋状态失败：' + String(err.message || err));
        }
      }, []);

      React.useEffect(() => { load(); }, [load]);

      const patchForm = (key, val) => setForm(prev => ({ ...prev, [key]: val }));

      const postApi = async (path, body, label) => {
        setSaving(true);
        setMsg('正在执行 ' + label + '...');
        try {
          const res = await fetch(API + path, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body || {}),
          });
          const json = await res.json();
          if (!json.ok) throw new Error(json.error || json.reason || '请求失败');
          const compactExtra = json.result?.before_tokens !== undefined ? `上下文 ${json.result.before_tokens} → ${json.result.after_tokens} tokens` : '';
          const rawSummary = typeof json.result?.summary === 'string' ? json.result.summary.slice(0, 120) : '';
          const extra = compactExtra || rawSummary || json.result?.reason || (json.result?.sent ? '已发送' : '');
          setMsg(label + '完成喵~' + (extra ? '：' + extra : ''));
          await load();
          return json;
        } catch (err) {
          setMsg(label + '失败：' + String(err.message || err));
          return null;
        } finally {
          setSaving(false);
        }
      };

      const numOr = (val, fb) => {
        if (val === '' || val === null || val === undefined) return fb;
        const n = Number(val);
        return Number.isFinite(n) ? n : fb;
      };

      const saveSettings = () => postApi('/settings', {
        persona: form.persona,
        onebot: {
          enabled: form.obEnabled,
          mode: form.obMode,
          url: form.obUrl.trim(),
          reverse_port: Number(form.obPort) || 6199,
          access_token: form.obToken,
          owner_qq: form.ownerQq.trim(),
          allowed_private_qqs: form.allowedQqs.split(/[,，\s]+/).map(x => x.trim()).filter(Boolean),
          group_enabled: form.groupEnabled,
          allowed_group_qqs: form.allowedGroupQqs.split(/[,，\s]+/).map(x => x.trim()).filter(Boolean),
          group_address_names: form.groupAddressNames.split(/[,，\s]+/).map(x => x.trim()).filter(Boolean),
          group_reply_probability: Math.max(0, Math.min(1, Number(form.groupReplyProb) || 0)),
          group_air_guard_max_turns: Math.max(0, Number(form.groupAirMaxTurns) || 0),
          group_engagement_minutes: Math.max(0, Number(form.groupEngageMinutes) || 0),
          group_auto_judge_enabled: form.groupAutoJudge,
          group_repeat_enabled: form.groupRepeatEnabled,
          group_smart_quote_enabled: form.groupSmartQuoteEnabled,
          group_courtesy_mute_enabled: form.groupCourtesyMuteEnabled,
          group_freshness_gate_enabled: form.groupFreshnessGateEnabled,
          group_joke_boundary_enabled: form.groupJokeBoundaryEnabled,
          group_fish_guard_enabled: form.groupFishGuardEnabled,
          group_spam_cmd_filter_enabled: form.groupSpamCmdFilterEnabled,
          group_relay_enabled: form.groupRelayEnabled,
          group_energy_enabled: form.groupEnergyEnabled,
          group_turn_guard_enabled: form.groupTurnGuardEnabled,
          laya_gate_enabled: form.layaEnabled === true,
        },
        wechat: {
          enabled: form.wxEnabled,
          self_name: String(form.wxSelfName || '').trim(),
          owner_name: String(form.wxOwnerName || '').trim(),
          merge_owner_to_qq: form.wxMergeOwnerToQq,
          allow_all_private: form.wxAllowAllPrivate,
          allowed_private_names: String(form.wxAllowedPrivateNames || '').split(/[,，\n]+/).map(x => x.trim()).filter(Boolean),
          blocked_private_names: String(form.wxBlockedPrivateNames || '').split(/[,，\n]+/).map(x => x.trim()).filter(Boolean),
          group_enabled: form.wxGroupEnabled,
          allow_all_groups: form.wxAllowAllGroups,
          allowed_group_names: String(form.wxAllowedGroupNames || '').split(/[,，\n]+/).map(x => x.trim()).filter(Boolean),
          blocked_group_names: String(form.wxBlockedGroupNames || '').split(/[,，\n]+/).map(x => x.trim()).filter(Boolean),
          poll_interval_ms: Math.max(1000, Number(form.wxPollIntervalMs) || 1000),
          read_images: form.wxReadImages,
          send_stickers: form.wxSendStickers,
          always_keep_vdisplay: form.wxAlwaysKeepVdisplay,
          keep_wechat_home: form.wxKeepHome,
        },
        life: {
          city: form.city.trim() || '北京',
          sleep_hour: Number(form.sleepStart),
          wake_hour: Number(form.wakeHour),
          nap_enabled: form.napEnabled,
          nap_start_hour: Number(form.napStart),
          nap_end_hour: Number(form.napEnd),
          quiet_start_hour: Number(form.quietStart),
          quiet_end_hour: Number(form.quietEnd),
          energy_decay_per_hour: Number(form.energyDecay) || 2.5,
          energy_recover_sleep_per_hour: Number(form.energyRecover) || 11,
          auto_schedule_enabled: form.autoScheduleEnabled,
          auto_diary_enabled: form.autoDiaryEnabled,
          auto_dream_enabled: form.autoDreamEnabled,
          sleep_rest_gate_enabled: form.sleepRestGate,
          busy_reply_gate_enabled: form.busyReplyGate,
          cn_holiday_sync_enabled: form.cnHolidaySync,
          bookshelf_enabled: form.bookshelfEnabled,
          growth_tree_enabled: form.growthTreeEnabled,
        },
        backup: { auto_enabled: form.backupAutoEnabled },
        stickers: {
          enabled: form.stickerEnabled,
          allow_in_private: form.stickerPrivate,
          allow_in_group: form.stickerGroup,
          auto_reply_enabled: form.stickerAutoReply,
          private_probability: Math.max(0, Math.min(1, Number(form.stickerPrivProb) || 0)),
          group_probability: Math.max(0, Math.min(1, Number(form.stickerGroupProb) || 0)),
          min_score: Math.max(0.1, Math.min(0.9, Number(form.stickerMinScore) || 0.34)),
          cooldown_seconds: Math.max(0, Number(form.stickerCooldown) || 0),
          embedding_enabled: form.stickerEmbeddingEnabled,
          embedding_api_base: form.stickerEmbeddingBase.trim() || 'http://127.0.0.1:3020/v1',
          embedding_model: form.stickerEmbeddingModel.trim() || 'bge-m3',
          enabled_packs: form.stickerEnabledPacks,
        },
        qq_social: {
          auto_sync_status: form.qqAutoSyncStatus,
          auto_sync_signature: form.qqAutoSyncSig,
          typing_indicator_enabled: form.qqTypingIndicator,
          qzone_enabled: form.qzoneEnabled,
          qzone_default_right: Number(form.qzoneDefaultRight) || 4,
          qzone_auto_like_owner: form.qzoneAutoLike,
          qzone_auto_comment_owner: form.qzoneAutoComment,
        },
        tts: {
          enabled: form.ttsEnabled,
          api_base: form.ttsApiBase.trim() || 'http://127.0.0.1:9880',
          breeze_enabled: form.ttsBreezeEnabled,
          breeze_api_base: String(form.ttsBreezeApiBase || 'https://api.breeze.blue').trim() || 'https://api.breeze.blue',
          breeze_model_id: String(form.ttsBreezeModelId || 'breeze-tts-2.6').trim() || 'breeze-tts-2.6',
          breeze_voice_id: String(form.ttsBreezeVoiceId || '').trim(),
          breeze_auto_instructions: form.ttsBreezeAutoInstructions,
          breeze_default_instructions: String(form.ttsBreezeDefaultInstructions || '').trim(),
          breeze_timeout_ms: Math.max(5000, Math.min(60000, numOr(form.ttsBreezeTimeoutMs, 20000))),
          breeze_fallback_local: form.ttsBreezeFallbackLocal,
          allow_in_private: form.ttsPrivate,
          allow_in_group: form.ttsGroup,
          auto_voice_enabled: form.ttsAutoVoice,
          private_probability: Math.max(0, Math.min(1, Number(form.ttsPrivProb) || 0)),
          group_probability: Math.max(0, Math.min(1, Number(form.ttsGroupProb) || 0)),
          also_send_text: form.ttsAlsoText,
          max_chars: Math.max(20, Math.min(240, numOr(form.ttsMaxChars, 100))),
          cooldown_seconds: Math.max(0, numOr(form.ttsCooldown, 30)),
        },
        memory: {
          auto_summary_enabled: form.memoryAutoSummaryEnabled,
          recent_fact_guard_enabled: form.recentFactGuardEnabled,
          habit_notebook_enabled: form.habitNotebookEnabled,
        },
        gengwiki: {
          auto_inject: form.gengwikiAutoInject,
        },
        learning: {
          auto_adopt_enabled: form.autoAdoptLearning,
          anti_brainwash_enabled: form.antiBrainwashEnabled,
          anti_brainwash_min_occurrences: Math.max(1, Math.min(10, Number(form.antiBrainwashMinOcc) || 3)),
          anti_brainwash_min_days: Math.max(1, Math.min(180, Number(form.antiBrainwashMinDays) || 30)),
        },
        soul_profile: {
          enabled: form.soulEnabled,
          curiosity_rate: Math.max(0, Math.min(1, Number(form.soulCuriosity))),
          night_owl_level: Math.max(0, Math.min(1, Number(form.soulNightOwl))),
          poke_back_bias: Math.max(0, Math.min(1, Number(form.soulPokeBias))),
          chattiness: Math.max(0, Math.min(1, Number(form.soulChattiness))),
          tease_playfulness: Math.max(0, Math.min(1, Number(form.soulTease))),
          sticker_affinity: Math.max(0, Math.min(1, Number(form.soulSticker))),
        },
        proactive: {
          enabled: form.proactiveEnabled,
          unified_heartbeat_enabled: form.unifiedHeartbeatEnabled,
          heartbeat_interval_minutes: Math.max(15, Math.min(360, Number(form.heartbeatIntervalMinutes) || 45)),
          morning_greeting_enabled: form.morningEnabled,
          goodnight_enabled: form.goodnightEnabled,
          group_goodnight_enabled: form.groupGoodnightEnabled,
          rhythm_adapt_enabled: form.rhythmAdaptEnabled,
          evening_quota_reserve: Math.max(0, Math.min(2, Number(form.eveningQuotaReserve ?? 1))),
          max_unanswered_private: Math.max(1, Math.min(5, Number(form.maxUnansweredPrivate) || 2)),
          meal_share_enabled: form.mealEnabled,
          anniversary_enabled: form.annivEnabled,
          followup_enabled: form.followupEnabled,
          daily_limit: Number(form.dailyLimit) || 5,
          min_interval_minutes: Number(form.minInterval) || 90,
          idle_enabled: form.idleEnabled,
          idle_after_minutes: Number(form.idleAfterMinutes) || 30,
          idle_chat_enabled: form.idleChatEnabled,
          idle_tieba_enabled: form.idleTiebaEnabled,
          idle_tieba_bars: form.idleTiebaBars.split(/[,，\s]+/).map(x => x.trim()).filter(Boolean),
          idle_share_to_owner: form.idleShareToOwner,
          idle_learn_enabled: form.idleLearnEnabled,
          exploration_enabled: form.explorationEnabled,
          weather_shift_alert_enabled: form.weatherShiftAlert,
          purpose_engine_enabled: form.purposeEngineEnabled,
          group_warm_enabled: form.groupWarmEnabled,
          group_warm_idle_minutes: Math.max(10, Number(form.groupWarmIdleMinutes) || 120),
          group_warm_cooldown_minutes: Math.max(15, Number(form.groupWarmCooldownMinutes) || 180),
          group_warm_daily_limit: Math.max(1, Number(form.groupWarmDailyLimit) || 2),
          group_warm_max_unanswered: Math.max(1, Number(form.groupWarmMaxUnanswered) || 1),
          group_warm_groups: String(form.groupWarmGroups || '').split(/[,，\s]+/).map(x => x.trim()).filter(Boolean),
        },
        chat: {
          agent_preset_id: form.agentPresetId.trim() || 'chat',
          debounce_enabled: form.debounceEnabled,
          pre_first_token_steering_enabled: form.preFirstTokenSteering,
          passive_cadence_guard_enabled: form.passiveCadenceGuard,
          recall_vault_enabled: form.recallVaultEnabled,
          goodnight_silence_enabled: form.goodnightSilence,
          recall_silence_enabled: form.recallSilence,
          segmentation_enabled: form.segEnabled,
          segment_gap_ms: Math.max(0, Math.min(10000, Number(form.segmentGapMs) || 0)),
          segment_max_parts: Math.max(1, Math.min(8, Number(form.segmentMaxParts) || 4)),
          poke_enabled: form.pokeEnabled,
          pre_reply_reaction_enabled: form.preReplyReactionEnabled,
          pre_reply_reaction_mode: form.preReplyReactionMode || 'emotional_keep',
          emotion_engine_enabled: form.emotionEngineEnabled,
          people_align_enabled: form.peopleAlignEnabled,
          pure_companion_tools: form.pureCompanionTools,
          cross_group_to_private: form.crossGroupToPrivate,
          dynamic_context_budget: Math.max(500, Math.min(2600, numOr(form.dynamicContextBudget, 1400))),
          compaction: {
            enabled: !!form.compEnabled,
            thresholdRatio: Math.max(0.03, Math.min(0.8, numOr(form.compThresholdPct, 12) / 100)),
            retainTokens: Math.max(1000, Math.min(120000, numOr(form.compRetainTokens, 15000))),
            maxTokens: Math.max(500, Math.min(16384, numOr(form.compMaxTokens, 6000))),
          },
          replacement_rules: String(form.replacementRulesText || '').split('\n').map(line => line.trim()).filter(Boolean).map(line => {
            const idx = line.indexOf('=>');
            if (idx < 0) return { find: line, replace: '', regex: false };
            return { find: line.slice(0, idx), replace: line.slice(idx + 2), regex: false };
          }).filter(r => r.find),
        },
        perception: {
          weather_provider: form.weatherProvider,
          qweather_host: form.qweatherHost.trim(),
          qweather_api_key: form.qweatherKey.trim(),
          news_rss_url: form.newsRss.trim(),
          web_fetch_enabled: form.webFetchEnabled,
          media_sense_enabled: form.mediaSenseEnabled,
          gif_storyboard_enabled: form.gifStoryboardEnabled,
          vision_compress_enabled: form.visionCompressEnabled,
          vision_max_dim: Math.max(512, Math.min(2048, Number(form.visionMaxDim) || 1024)),
          office_doc_parse_enabled: form.officeDocParseEnabled,
          vision_api_base: String(form.visionApiBase || '').trim(),
          vision_api_key: String(form.visionApiKey || '').trim(),
          vision_model: String(form.visionModel || '').trim(),
        },
        phone: {
          enabled: form.phoneEnabled,
          action_gate_enabled: form.phoneActionGateEnabled,
          adb_path: String(form.phoneAdbPath || 'adb').trim() || 'adb',
          serial: String(form.phoneSerial || '127.0.0.1:5555').trim(),
          always_mount: form.phoneAlwaysMount,
          allow_sensitive_actions: form.phoneAllowSensitive,
          max_actions_per_minute: Math.max(1, Number(form.phoneMaxActionsPerMin || 20)),
          allowed_packages: String(form.phoneAllowedPkgs || '').split(/[,，\n\s]+/).map(s => s.trim()).filter(Boolean),
          blocked_packages: String(form.phoneBlockedPkgs || '').split(/[,，\n\s]+/).map(s => s.trim()).filter(Boolean),
          subagent_enabled: form.phoneSubagentEnabled,
          screen_off_mode: form.phoneScreenOffMode,
          display_width: Math.max(360, Math.min(1440, Number(form.phoneDisplayWidth || 720))),
          display_height: Math.max(640, Math.min(3200, Number(form.phoneDisplayHeight || 1600))),
          max_steps: Math.max(3, Math.min(30, Number(form.phoneMaxSteps || 12))),
          task_timeout_sec: Math.max(30, Math.min(600, Number(form.phoneTaskTimeoutSec || 180))),
          vision_api_base: String(form.phoneVisionBase || '').trim(),
          vision_api_key: String(form.phoneVisionKey || '').trim(),
          vision_model: String(form.phoneVisionModel || '').trim(),
          notify_on_complete: form.phoneNotifyComplete,
          takeover_guard_enabled: form.phoneTakeoverGuard,
          pii_redaction_enabled: form.phonePiiRedaction,
          app_jail_allowlist: String(form.phoneAppJailAllow || '').split(/[,，\n\s]+/).map(s => s.trim()).filter(Boolean),
          app_jail_denylist: String(form.phoneAppJailDeny || '').split(/[,，\n\s]+/).map(s => s.trim()).filter(Boolean),
        },
        tieba: {
          enabled: form.tiebaEnabled,
          bars: form.tiebaBars.split(/[,，\s]+/).map(x => x.trim().replace(/吧$/, '')).filter(Boolean),
          autonomous_reply_bars: form.tiebaReplyBars,
          proactive_post_bars: form.tiebaPostBars,
          learning_bars: form.tiebaLearnBars,
          image_reply_probability: Math.max(0, Math.min(1, Number(form.tiebaImageProb) || 0)),
          permissions: {
            reply: form.tiebaPermReply,
            image_reply: form.tiebaPermImageReply,
            sub_reply: form.tiebaPermSubReply,
            post: form.tiebaPermPost,
            sign: form.tiebaPermSign,
            inbox_monitor: form.tiebaPermInbox,
            bar_style_learning: form.tiebaPermLearn,
          },
          limits: {
            hourly_write_limit: Number(form.tiebaHourlyLimit) || 6,
            min_write_interval_seconds: Number(form.tiebaMinInterval) || 120,
          },
          browse_interval_minutes: Math.max(10, Number(form.tiebaBrowseInterval) || 60),
          interact_interval_minutes: Math.max(5, Number(form.tiebaInteractInterval) || 30),
          proactive_post_interval_hours: Math.max(2, Number(form.tiebaPostCooldownHours) || 12),
        },
        bilibili: {
          enabled: form.biliEnabled,
          feed_mode: form.biliFeedMode || 'popular',
          keywords: String(form.biliKeywords || '').split(/[,，\n]+/).map(x => x.trim()).filter(Boolean),
          scroll_interval_minutes: Math.max(15, Number(form.biliScrollInterval) || 90),
          digest_enabled: form.biliDigestEnabled,
          auto_learn: form.biliAutoLearn,
          owner_uid: String(form.biliOwnerUid || '').trim().replace(/\D+/g, ''),
          dm_scope: form.biliDmScope || 'allowlist',
          dm_allowed_uids: String(form.biliDmAllowedUids || '').split(/[,，\s]+/).map(x => x.trim()).filter(x => /^\d+$/.test(x)),
          permissions: {
            comment: form.biliPermComment,
            reply: form.biliPermReply,
            image_reply: form.biliPermImageReply,
            like: form.biliPermLike,
            coin: form.biliPermCoin,
            dynamic: form.biliPermDynamic,
            inbox_monitor: form.biliPermInbox,
            direct_message: form.biliPermDm,
            dm_monitor: form.biliPermDmMonitor,
          },
          limits: {
            write_daily: Math.max(1, numOr(form.biliWriteDaily, 10)),
            coin_daily: Math.max(0, numOr(form.biliCoinDaily, 2)),
          },
        },
        laya: {
          enabled: form.layaEnabled === true,
          endpoint: String(form.layaEndpoint || 'http://127.0.0.1:11436').trim(),
          timeout_ms: Math.max(200, Math.min(5000, Number(form.layaTimeoutMs || 1200))),
        },
        brain: {
          daily_budget_cny: Math.max(0, Number(form.brainDailyBudgetCny || 0)),
          tiers: {
            simple: { provider: String(form.tierSimpleProvider || '').trim(), model: String(form.tierSimpleModel || '').trim() },
            standard: { provider: String(form.tierStandardProvider || '').trim(), model: String(form.tierStandardModel || '').trim() },
            complex: { provider: String(form.tierComplexProvider || '').trim(), model: String(form.tierComplexModel || '').trim() },
            multimodal: { provider: String(form.tierMultimodalProvider || '').trim(), model: String(form.tierMultimodalModel || '').trim() },
          },
        },
        cloud_apis: {
          embedding: {
            enabled: form.cloudEmbEnabled === true,
            provider: form.cloudEmbProvider || 'openai_compat',
            base_url: String(form.cloudEmbBaseUrl || '').trim(),
            api_key: String(form.cloudEmbApiKey || '').trim(),
            model: String(form.cloudEmbModel || '').trim(),
          },
          tts: {
            enabled: form.cloudTtsEnabled === true,
            provider: form.cloudTtsProvider || 'indextts',
            base_url: String(form.cloudTtsBaseUrl || '').trim(),
            api_key: String(form.cloudTtsApiKey || '').trim(),
            model: String(form.cloudTtsModel || '').trim(),
            voice: String(form.cloudTtsVoice || '').trim(),
          },
          vision: {
            enabled: form.cloudVisEnabled === true,
            provider: form.cloudVisProvider || 'openai_compat',
            base_url: String(form.cloudVisBaseUrl || '').trim(),
            api_key: String(form.cloudVisApiKey || '').trim(),
            model: String(form.cloudVisModel || '').trim(),
          },
          summary: {
            enabled: form.cloudSumEnabled === true,
            provider: form.cloudSumProvider || 'openai_compat',
            base_url: String(form.cloudSumBaseUrl || '').trim(),
            api_key: String(form.cloudSumApiKey || '').trim(),
            model: String(form.cloudSumModel || '').trim(),
          },
        },
        transport: {
          failover_enabled: form.transportFailoverEnabled === true,
          milky_enabled: form.transportMilkyEnabled === true,
          milky_base_url: String(form.transportMilkyUrl || '').trim(),
          milky_access_token: String(form.transportMilkyToken || '').trim(),
        },
      }, '保存配置');

      const parseTiebaList = () => form.tiebaBars.split(/[,，\s]+/).map(x => x.trim().replace(/吧$/, '')).filter(Boolean);
      const toggleBarIn = (key, bar) => setForm(prev => {
        const list = Array.isArray(prev[key]) ? prev[key] : [];
        return { ...prev, [key]: list.includes(bar) ? list.filter(x => x !== bar) : [...list, bar] };
      });

      const onPickStickerFile = (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        if (file.size > 5 * 1024 * 1024) { setMsg('图片超过 5MB 上限啦喵~'); return; }
        if (!stickerName) setStickerName(file.name.replace(/\.[^.]+$/, '').slice(0, 30));
        const reader = new FileReader();
        reader.onload = () => setStickerDataUrl(String(reader.result || ''));
        reader.readAsDataURL(file);
      };

      const loadStickerGallery = async ({ packId = stickerPackFilter, q = stickerFilter, page = 1, semantic = stickerSemanticMode } = {}) => {
        setStickerGallery(prev => ({ ...prev, loading: true }));
        try {
          const qs = new URLSearchParams({
            pack_id: packId || '', q: q || '', page: String(page), page_size: '24',
            semantic: semantic && q.trim() ? '1' : '0',
          });
          const res = await fetch(`${API}/stickers/list?${qs.toString()}`, { cache: 'no-store' });
          const json = await res.json();
          if (json.ok) setStickerGallery({ items: json.items || [], total: json.total || 0, page: json.page || 1, mode: json.mode || 'browse', loading: false });
          else setStickerGallery(prev => ({ ...prev, loading: false }));
        } catch { setStickerGallery(prev => ({ ...prev, loading: false })); }
      };

      const loadMemeGallery = async ({ vibe = memeVibeFilter, q = memeFilter } = {}) => {
        setMemeGallery(prev => ({ ...prev, loading: true }));
        try {
          const qs = new URLSearchParams({ vibe: vibe || 'all', query: q || '', limit: '80' });
          const res = await fetch(`${API}/memes/list?${qs.toString()}`, { cache: 'no-store' });
          const json = await res.json();
          if (json.ok) setMemeGallery({ items: json.items || [], stats: json.stats || null, loading: false });
          else setMemeGallery(prev => ({ ...prev, loading: false }));
        } catch { setMemeGallery(prev => ({ ...prev, loading: false })); }
      };

      const onPickMemeFile = (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => setMemeDataUrl(String(reader.result || ''));
        reader.readAsDataURL(file);
      };

      const loadGengWikiStatus = async () => {
        setGwState(prev => ({ ...prev, loading: true }));
        try {
          const res = await fetch(`${API}/gengwiki/status`, { cache: 'no-store' });
          const json = await res.json();
          if (json.ok) setGwState({ status: json.status || null, trending: json.trending || [], loading: false });
          else setGwState(prev => ({ ...prev, loading: false }));
        } catch { setGwState(prev => ({ ...prev, loading: false })); }
      };

      const loadQzoneFeeds = async (uin = qzoneTargetUin) => {
        setSaving(true);
        try {
          const qs = new URLSearchParams({ target_uin: String(uin || '').trim(), count: '8' });
          const res = await fetch(`${API}/qq/qzone/feeds?${qs.toString()}`, { cache: 'no-store' });
          const json = await res.json();
          if (!json.ok) throw new Error(json.error || '拉取失败');
          setQzoneFeeds(json.feeds || []);
          setMsg(`已加载 ${(json.feeds || []).length} 条 QQ 空间动态喵~`);
        } catch (err) { setMsg('加载空间动态失败：' + String(err.message || err)); }
        finally { setSaving(false); }
      };

      const fmtTime = (ts) => {
        if (!ts) return '';
        try { return new Date(ts).toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }); } catch { return ''; }
      };

      const loadMemoriesPage = React.useCallback(async ({ kind = memKindFilter, q = memSearch, page = 1, pageSize = memPageSize } = {}) => {
        setMemPageState(prev => ({ ...prev, loading: true }));
        try {
          const qs = new URLSearchParams({
            kind: kind || 'all',
            q: String(q || '').trim(),
            page: String(page || 1),
            page_size: String(pageSize || 12),
          });
          const res = await fetch(`${API}/memories/list?${qs.toString()}`, { cache: 'no-store' });
          const json = await res.json();
          if (json.ok) {
            setMemPageState({
              items: json.items || [],
              total: Number(json.total || 0),
              page: Number(json.page || 1),
              totalPages: Number(json.total_pages || 1),
              counts: json.counts || null,
              loading: false,
            });
          } else {
            setMemPageState(prev => ({ ...prev, loading: false }));
          }
        } catch {
          setMemPageState(prev => ({ ...prev, loading: false }));
        }
      }, [memKindFilter, memSearch, memPageSize]);

      React.useEffect(() => {
        if (mod === 'memory' && (subMap.memory || 'items') === 'items') {
          loadMemoriesPage({ kind: memKindFilter, q: memSearch, page: 1, pageSize: memPageSize });
        }
      }, [mod, subMap.memory, memKindFilter, memPageSize]);

      const loadQqCustomFaces = async () => {
        setSaving(true);
        try {
          const res = await fetch(`${API}/qq/custom-faces?count=36`, { cache: 'no-store' });
          const json = await res.json();
          if (!json.ok) throw new Error(json.error || '拉取失败');
          setQqCustomFaces(json.items || []);
          setMsg(`已拉取 ${(json.items || []).length} 个 QQ 收藏表情喵~`);
        } catch (err) { setMsg('拉取 QQ 收藏表情失败：' + String(err.message || err)); }
        finally { setSaving(false); }
      };

      // --- 通用极简半透视觉组件（遵循 frontend-design / ui-ux-pro-max 规范）---
      const cardStyle = {
        background: theme.panel,
        backdropFilter: 'blur(20px) saturate(165%)',
        WebkitBackdropFilter: 'blur(20px) saturate(165%)',
        border: '1px solid ' + theme.border,
        boxShadow: theme.cardShadow,
        borderRadius: 16,
        padding: isMobile ? 14 : 20,
        marginBottom: 14,
        minWidth: 0,
        boxSizing: 'border-box',
      };
      const inputStyle = {
        width: '100%', boxSizing: 'border-box', padding: '8px 12px', minHeight: 38,
        borderRadius: 10, border: '1px solid ' + theme.border,
        background: theme.inputBg, color: theme.text, fontSize: 13,
      };
      const btnStyle = (primary, danger) => ({
        padding: isMobile ? '7px 12px' : '7px 15px', minHeight: 36, borderRadius: 10,
        border: '1px solid ' + (danger ? theme.danger : primary ? 'transparent' : theme.border),
        background: danger ? 'transparent' : primary ? theme.accent : theme.panelStrong,
        color: danger ? theme.danger : primary ? '#fff' : theme.text,
        boxShadow: primary && !danger ? '0 3px 12px ' + theme.ring : 'inset 0 1px 0 ' + theme.highlight,
        backdropFilter: primary ? 'none' : 'blur(12px)',
        WebkitBackdropFilter: primary ? 'none' : 'blur(12px)',
        cursor: saving ? 'not-allowed' : 'pointer', fontSize: 12.5, fontWeight: 500, whiteSpace: 'nowrap',
      });
      const badge = (text, color) => h('span', {
        style: {
          display: 'inline-flex', alignItems: 'center', gap: 5, padding: '3px 9px', borderRadius: 999,
          fontSize: 11.5, fontWeight: 500, background: theme.soft, color: color || theme.accent,
          border: '1px solid ' + theme.border, backdropFilter: 'blur(10px)', WebkitBackdropFilter: 'blur(10px)',
          whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums',
        },
      }, text);
      const field = (label, node, hint) => h('div', { style: { marginBottom: 12, minWidth: 0 } },
        h('div', { style: { fontSize: 12, color: theme.sub, marginBottom: 5, fontWeight: 500 } }, label),
        node,
        hint && h('div', { style: { fontSize: 11.5, color: theme.sub, marginTop: 4, lineHeight: 1.45 } }, hint)
      );
      const checkRow = (label, key, desc) => {
        const checked = !!form[key];
        return h('label', { className: 'df-toggle-row' },
          h('input', {
            type: 'checkbox', checked,
            onChange: e => patchForm(key, e.target.checked),
            style: { position: 'absolute', opacity: 0, width: 1, height: 1, pointerEvents: 'none' },
          }),
          h('div', { style: { minWidth: 0, flex: 1 } },
            h('div', { style: { fontWeight: 500, lineHeight: 1.35 } }, label),
            desc && h('div', { style: { fontSize: 11.5, color: theme.sub, marginTop: 3, lineHeight: 1.45 } }, desc)
          ),
          h('span', { className: 'df-switch' + (checked ? ' is-on' : ''), 'aria-hidden': 'true' },
            h('span', { className: 'df-switch-thumb' })
          )
        );
      };
      const advancedDrawer = (title, keysOrBools, children, { subtitle = '', defaultOpen = false } = {}) => {
        const list = Array.isArray(keysOrBools) ? keysOrBools : [];
        const onCount = list.reduce((sum, item) => sum + ((typeof item === 'string' ? !!form[item] : !!item) ? 1 : 0), 0);
        return h('details', { className: 'df-adv-drawer', open: defaultOpen ? true : undefined },
          h('summary', { className: 'df-adv-summary' },
            h('div', { style: { minWidth: 0 } },
              h('span', null, title),
              subtitle && h('span', { style: { marginLeft: 8, fontSize: 11.5, fontWeight: 400, color: theme.sub } }, subtitle)
            ),
            h('span', { className: 'df-adv-meta' },
              list.length > 0 && h('span', { className: 'df-adv-count' + (onCount > 0 ? ' is-lit' : '') }, `已开 ${onCount} / ${list.length}`),
              h('span', { className: 'df-adv-chevron', 'aria-hidden': 'true' }, '▸')
            )
          ),
          h('div', { className: 'df-adv-body' }, children)
        );
      };
      const gridCols = (desktopCols) => ({ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : desktopCols, gap: 12 });
      const progressBar = (pct, color) => h('div', {
        style: { height: 6, borderRadius: 999, background: theme.bg, border: '1px solid ' + theme.border, overflow: 'hidden', marginTop: 8 },
      }, h('div', {
        style: {
          width: Math.max(0, Math.min(100, pct)) + '%', height: '100%', borderRadius: 999,
          background: color || theme.accent, transition: 'width .28s var(--df-ease-out)',
        },
      }));

      const life = data?.life || {};
      const cal = data?.calendar || {};
      const ob = data?.onebot || {};
      const tb = data?.tieba_status || {};
      const stageInfo = STAGE_META[life.sleep_stage] || STAGE_META.awake;

      // ========== 模块 1：小屋总览 ==========
      const renderHome = () => {
        if (curSub === 'rhythm') {
          const curHour = Number((cal.time || '12:00').split(':')[0]) || 0;
          const isSleepH = (hr) => { const s = Number(form.sleepStart), w = Number(form.wakeHour); return s > w ? (hr >= s || hr < w) : (hr >= s && hr < w); };
          const isNapH = (hr) => form.napEnabled && hr >= Number(form.napStart) && hr < Number(form.napEnd);
          return h('div', null,
            h('div', { style: cardStyle },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 10 } },
                h('strong', null, '24 小时作息时间轴'),
                h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
                  badge(h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 5 } }, h('span', { style: { width: 6, height: 6, borderRadius: 999, background: '#6366f1' } }), '睡眠'), '#6366f1'),
                  badge(h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 5 } }, h('span', { style: { width: 6, height: 6, borderRadius: 999, background: theme.warn } }), '午休'), theme.warn),
                  badge(h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 5 } }, h('span', { style: { width: 6, height: 6, borderRadius: 999, background: theme.ok } }), '清醒'), theme.ok)
                )
              ),
              h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(24, minmax(0, 1fr))', gap: 2, marginBottom: 8 } },
                Array.from({ length: 24 }, (_, hr) => {
                  const bg = isSleepH(hr) ? '#6366f1' : isNapH(hr) ? '#f59e0b' : '#22c55e';
                  const isNow = hr === curHour;
                  return h('div', {
                    key: hr,
                    style: {
                      height: 26, borderRadius: 4, background: bg, opacity: isNow ? 1 : 0.72,
                      border: isNow ? '2px solid #fff' : 'none', boxSizing: 'border-box',
                      display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 9, color: '#fff', fontWeight: isNow ? 700 : 400,
                    },
                  }, hr % 3 === 0 || isNow ? String(hr) : '');
                })
              ),
              h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
                ['awake', 'napping', 'sleeping'].map(st => h('button', {
                  key: st, style: btnStyle(life.sleep_stage === st), disabled: saving,
                  onClick: () => postApi('/life/stage', { stage: st }, '切换状态到 ' + STAGE_META[st].label),
                }, `${STAGE_META[st].icon} ${STAGE_META[st].label}`))
              )
            ),
            h('div', { style: cardStyle },
              h('strong', null, '作息与精力曲线'),
              h('div', { style: { ...gridCols('1fr 1fr'), marginTop: 10 } },
                field('入睡小时', h('input', { style: inputStyle, type: 'number', min: 0, max: 23, value: form.sleepStart, onChange: e => patchForm('sleepStart', e.target.value) })),
                field('起床小时', h('input', { style: inputStyle, type: 'number', min: 0, max: 23, value: form.wakeHour, onChange: e => patchForm('wakeHour', e.target.value) })),
                field('免打扰开始小时', h('input', { style: inputStyle, type: 'number', min: 0, max: 23, value: form.quietStart, onChange: e => patchForm('quietStart', e.target.value) })),
                field('免打扰结束小时', h('input', { style: inputStyle, type: 'number', min: 0, max: 23, value: form.quietEnd, onChange: e => patchForm('quietEnd', e.target.value) })),
                field('清醒精力衰减 · 点/小时', h('input', { style: inputStyle, type: 'number', step: 0.5, value: form.energyDecay, onChange: e => patchForm('energyDecay', e.target.value) })),
                field('睡眠精力恢复 · 点/小时', h('input', { style: inputStyle, type: 'number', value: form.energyRecover, onChange: e => patchForm('energyRecover', e.target.value) }))
              ),
              h('div', { style: { ...gridCols('1fr 1fr'), marginTop: 4 } },
                checkRow('启用午休小憩窗口', 'napEnabled'),
                checkRow('每日自动生成节目单', 'autoScheduleEnabled', '早晨自动规划今日作息与小活动'),
                checkRow('自动晚安日记', 'autoDiaryEnabled'),
                checkRow('自动清晨梦境', 'autoDreamEnabled', '醒来时生成一段带回味感的小梦境')
              ),
              form.napEnabled && h('div', { style: gridCols('1fr 1fr') },
                field('午休开始小时', h('input', { style: inputStyle, type: 'number', min: 0, max: 23, value: form.napStart, onChange: e => patchForm('napStart', e.target.value) })),
                field('午休结束小时', h('input', { style: inputStyle, type: 'number', min: 0, max: 23, value: form.napEnd, onChange: e => patchForm('napEnd', e.target.value) }))
              ),
              advancedDrawer('高级生活与节律开关', ['sleepRestGate', 'busyReplyGate', 'cnHolidaySync', 'growthTreeEnabled', 'bookshelfEnabled'],
                h('div', { style: gridCols('1fr 1fr') },
                  checkRow('睡眠回复闸门', 'sleepRestGate', '睡着时非急事延后或带困意轻答，急事 100% 穿透'),
                  checkRow('忙碌回复闸门', 'busyReplyGate', '日程忙碌时段简短先应一声，急事 100% 穿透'),
                  checkRow('中国法定节假日与调休联动', 'cnHolidaySync', '自动识别周末、节假日与调休工作日'),
                  checkRow('成长技能树统计', 'growthTreeEnabled', '纯程序记录成长经验，绝不往 Prompt 塞数值'),
                  checkRow('自主书架与遗忘回忆', 'bookshelfEnabled', '按艾宾浩斯遗忘曲线自然回味书本与梦境')
                )
              )
            ),
            (() => {
              const g = data?.tier_telemetry?.growth || { totalXp: 0, branches: [], recent: [] };
              const shelf = data?.tier_telemetry?.bookshelf || { books: [] };
              return h('div', { style: gridCols(isMobile ? '1fr' : '1fr 1fr') },
                h('div', { style: cardStyle },
                  h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 } },
                    h('strong', null, '角色成长技能树'),
                    badge(`总经验 ${g.totalXp || 0}`, theme.accent)
                  ),
                  ...(g.branches || []).map(b => h('div', { key: b.id, style: { marginBottom: 8 } },
                    h('div', { style: { display: 'flex', justifyContent: 'space-between', fontSize: 12 } },
                      h('span', null, h('strong', null, b.label), ' ', h('span', { style: { color: theme.sub, fontSize: 11 } }, b.desc)),
                      badge(`Lv.${b.level} · ${b.xp}/${b.nextXp}`, theme.ok)
                    ),
                    progressBar(Math.round((b.progress || 0) * 100), theme.accent)
                  )),
                  (g.recent || []).length > 0 && h('div', { style: { fontSize: 11.5, color: theme.sub, marginTop: 6 } },
                    '最近成长：' + g.recent.slice(0, 3).map(r => `+${r.delta} ${r.reason}`).join(' · ')
                  )
                ),
                h('div', { style: cardStyle },
                  h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, marginBottom: 8 } },
                    h('strong', null, '自主书架与遗忘回忆'),
                    h('button', { style: btnStyle(false), disabled: saving, onClick: () => postApi('/bookshelf/read', {}, '翻读下一节') }, '翻读下一节')
                  ),
                  h('div', { style: { ...gridCols('1.2fr 0.9fr 0.6fr auto'), gap: 6, marginBottom: 10 } },
                    h('input', { style: inputStyle, placeholder: '书名', value: bookTitle, onChange: e => setBookTitle(e.target.value) }),
                    h('input', { style: inputStyle, placeholder: '作者（可选）', value: bookAuthor, onChange: e => setBookAuthor(e.target.value) }),
                    h('input', { style: inputStyle, type: 'number', min: 1, max: 200, value: bookChapters, onChange: e => setBookChapters(e.target.value) }),
                    h('button', { style: btnStyle(true), disabled: saving || !bookTitle.trim(), onClick: async () => { const r = await postApi('/bookshelf/add', { title: bookTitle.trim(), author: bookAuthor.trim(), category: bookCat, total_chapters: Number(bookChapters) || 10 }, '上架新书'); if (r?.ok) { setBookTitle(''); setBookAuthor(''); } } }, '上架')
                  ),
                  ...(shelf.books || []).map(bk => h('div', { key: bk.id, style: { padding: '7px 9px', marginBottom: 6, borderRadius: 9, background: theme.bg, border: '1px solid ' + theme.border, fontSize: 12 } },
                    h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
                      h('span', null, h('strong', null, `《${bk.title}》`), bk.author ? ` · ${bk.author}` : '', ' ', badge(`${bk.currentChapter}/${bk.totalChapters}节`, bk.status === 'finished' ? theme.ok : theme.accent)),
                      h('div', { style: { display: 'flex', gap: 5, alignItems: 'center' } },
                        bk.retention > 0 && badge(`记忆留存 ${Math.round(bk.retention * 100)}%`, bk.retention >= 0.45 ? theme.ok : theme.warn),
                        h('button', { style: btnStyle(false), disabled: saving, onClick: () => postApi('/bookshelf/read', { book_id: bk.id }, `读《${bk.title}》`) }, '读一节'),
                        h('button', { style: btnStyle(false, true), disabled: saving, onClick: () => postApi('/bookshelf/delete', { id: bk.id }, '移除书籍') }, '删')
                      )
                    ),
                    bk.notes?.[0]?.summary && h('div', { style: { color: theme.sub, marginTop: 4, fontSize: 11.5 } }, bk.notes[0].summary)
                  ))
                )
              );
            })()
          );
        }

        if (curSub === 'diary') {
          return h('div', { style: cardStyle },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 } },
              h('strong', null, '日记与清晨梦境'),
              h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
                h('button', { style: btnStyle(false), disabled: saving, onClick: () => postApi('/diaries/auto', { kind: 'diary' }, '生成今日晚安日记') }, '写今日日记'),
                h('button', { style: btnStyle(false), disabled: saving, onClick: () => postApi('/diaries/auto', { kind: 'dream' }, '生成清晨梦境') }, '记清晨梦境')
              )
            ),
            h('div', { style: { ...gridCols('120px 1fr auto'), marginTop: 10, marginBottom: 10 } },
              h('select', { style: inputStyle, value: newDiaryKind, onChange: e => setNewDiaryKind(e.target.value) }, h('option', { value: 'diary' }, '日记'), h('option', { value: 'dream' }, '梦境'), h('option', { value: 'creation' }, '创作')),
              h('input', { style: inputStyle, placeholder: '手动记录一段日记或梦境...', value: newDiaryText, onChange: e => setNewDiaryText(e.target.value) }),
              h('button', { style: btnStyle(true), disabled: saving || !newDiaryText.trim(), onClick: async () => { await postApi('/diaries', { kind: newDiaryKind, content: newDiaryText.trim() }, '写入日记'); setNewDiaryText(''); } }, '写入')
            ),
            ...(data?.diaries || []).map(d => h('div', { key: d.id, style: { padding: '8px 0', borderBottom: '1px solid ' + theme.border, fontSize: 12.5, lineHeight: 1.55 } },
              badge(d.kind), ' ', h('span', { style: { color: theme.sub, fontSize: 11.5 } }, d.date), d.title ? ` · ${d.title}` : '',
              h('div', { style: { marginTop: 4 } }, d.content)
            ))
          );
        }

        // 今日概览
        return h('div', null,
          h('div', { style: { ...cardStyle, background: `linear-gradient(135deg, ${theme.panelStrong} 0%, ${theme.panel} 65%, ${theme.soft} 100%)`, padding: isMobile ? 16 : 22 } },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12 } },
              h('div', { style: { minWidth: 0 } },
                h('div', { style: { fontSize: isMobile ? 17 : 19, fontWeight: 600, letterSpacing: '-0.02em', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' } },
                  '大肥鱼的小屋',
                  badge(stageInfo.label, life.sleep_stage === 'awake' ? theme.ok : theme.warn)
                ),
                h('div', { style: { fontSize: 12.5, color: theme.sub, marginTop: 5 } },
                  `${cal.date || '-'} ${cal.weekday || ''} ${cal.time || ''} · 节气「${cal.solar_term || '-'}」· ${life.location_text || '大肥鱼的小屋'}`
                ),
                h('div', { style: { fontSize: 13.5, marginTop: 10, color: theme.text } }, h('span', { style: { color: theme.sub } }, '此刻状态：'), h('strong', null, life.current_activity || '正在发呆'))
              ),
              h('div', { className: 'df-theme-seg', style: { padding: 4 } },
                ['awake', 'napping', 'sleeping'].map(st => h('button', {
                  key: st,
                  className: 'df-theme-btn' + (life.sleep_stage === st ? ' is-active' : ''),
                  style: { padding: '5px 12px', fontSize: 12 },
                  disabled: saving,
                  onClick: () => postApi('/life/stage', { stage: st }, '切换状态到 ' + STAGE_META[st].label),
                }, STAGE_META[st].label))
              )
            ),
            h('div', { style: { ...gridCols('1fr 1fr 1fr'), marginTop: 18 } },
              h('div', { className: 'df-metric-tile' },
                h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', fontSize: 12 } }, h('span', { style: { color: theme.sub } }, '精力值'), h('strong', { style: { fontSize: 15 } }, Math.round(life.energy ?? 80) + ' / 100')),
                progressBar(life.energy ?? 80, (life.energy ?? 80) < 35 ? theme.warn : theme.ok)
              ),
              h('div', { className: 'df-metric-tile' },
                h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', fontSize: 12 } }, h('span', { style: { color: theme.sub } }, '当前心情'), h('strong', { style: { fontSize: 15 } }, `${data?.emotion_state?.moodLabel || life.mood_label || '平静'} · ${Math.round(life.mood_score ?? 75)}`)),
                progressBar(life.mood_score ?? 75, theme.accent)
              ),
              h('div', { className: 'df-metric-tile' },
                h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', fontSize: 12 } }, h('span', { style: { color: theme.sub } }, '表情 / 记忆 / 学习'), h('strong', { style: { fontSize: 15 } }, `${data?.sticker_total ?? 0} / ${data?.tier_telemetry?.clinic?.totalActiveMemories ?? data?.memory_counts?.total ?? (data?.memories || []).length} / ${data?.learning_v2_stats ? ((data.learning_v2_stats.jargonApproved || 0) + (data.learning_v2_stats.styleApproved || 0)) : (data?.learning_cards || []).length}`)),
                h('div', { style: { fontSize: 11.5, color: theme.sub, marginTop: 7 } }, `QQ ${ob.connected ? '在线' : '未连'} · 群 ${(data?.settings?.onebot?.allowed_group_qqs || []).length} · 贴吧 ${tb.logged_in ? '已登' : '未登'}`)
              )
            ),
            data?.emotion_state && h('div', { style: { marginTop: 14, paddingTop: 14, borderTop: '1px solid ' + theme.border } },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, flexWrap: 'wrap', gap: 8 } },
                h('span', { style: { fontSize: 12, fontWeight: 600, color: theme.sub } }, '三维连续情绪与作息体感（自动半衰期 · 平稳时 0 字注入）'),
                h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' } },
                  data?.calendar?.workday_label && badge(data.calendar.workday_label, data.calendar.is_holiday ? theme.ok : (data.calendar.is_makeup_workday ? theme.warn : theme.sub)),
                  data?.tier_telemetry?.sleep_debt?.feeling && badge(data.tier_telemetry.sleep_debt.feeling, theme.accent),
                  data?.tier_telemetry?.media_sense?.cached > 0 && badge(`识图去重缓存 ${data.tier_telemetry.media_sense.cached}`, theme.sub),
                  data.emotion_state.unfinishedTopic && badge('心头挂念：' + data.emotion_state.unfinishedTopic.slice(0, 18), theme.warn)
                )
              ),
              h('div', { className: 'df-stat-strip', style: { marginBottom: 0 } },
                h('div', { className: 'df-stat-cell' },
                  h('div', { style: { fontSize: 11, color: theme.sub } }, '愉悦度 Valence (3h)'),
                  h('div', { style: { fontSize: 15, fontWeight: 600, marginTop: 2 } }, (data.emotion_state.valence >= 0 ? '+' : '') + Number(data.emotion_state.valence || 0).toFixed(2)),
                  h('div', { className: 'df-axis-bar' }, h('div', { style: { width: Math.round(((Number(data.emotion_state.valence || 0) + 1) / 2) * 100) + '%', height: '100%', background: data.emotion_state.valence < -0.2 ? theme.warn : theme.ok } }))
                ),
                h('div', { className: 'df-stat-cell' },
                  h('div', { style: { fontSize: 11, color: theme.sub } }, '唤醒度 Arousal (2h)'),
                  h('div', { style: { fontSize: 15, fontWeight: 600, marginTop: 2 } }, Math.round(Number(data.emotion_state.arousal || 0) * 100) + '%'),
                  h('div', { className: 'df-axis-bar' }, h('div', { style: { width: Math.round(Number(data.emotion_state.arousal || 0) * 100) + '%', height: '100%', background: theme.accent } }))
                ),
                h('div', { className: 'df-stat-cell' },
                  h('div', { style: { fontSize: 11, color: theme.sub } }, '未结心事 Unfinished (12h)'),
                  h('div', { style: { fontSize: 15, fontWeight: 600, marginTop: 2 } }, Math.round(Number(data.emotion_state.unfinished || 0) * 100) + '%'),
                  h('div', { className: 'df-axis-bar' }, h('div', { style: { width: Math.round(Number(data.emotion_state.unfinished || 0) * 100) + '%', height: '100%', background: theme.warn } }))
                )
              )
            )
          ),

          // 快捷操作聚合坞（高频按钮统一收纳，避免散落）
          h('div', { className: 'df-quick-dock' },
            h('span', { style: { fontSize: 11.5, fontWeight: 600, color: theme.sub, marginRight: 4 } }, '快捷操作'),
            h('button', { style: btnStyle(true), disabled: saving, onClick: () => postApi('/proactive/test', {}, '触发一次主动联系') }, '触发主动联系'),
            data?.tier_telemetry?.contact_pause?.blocked
              ? h('button', { style: btnStyle(false, true), disabled: saving, onClick: () => postApi('/proactive/resume', {}, '恢复主动联系') }, '恢复主动联系（暂停中）')
              : h('button', { style: btnStyle(false), disabled: saving, onClick: () => postApi('/proactive/pause', { hours: 24, reason: '面板快捷静音24h' }, '暂停主动联系 24 小时') }, '暂停主动 24h'),
            h('button', { style: btnStyle(false), disabled: saving, onClick: () => postApi('/schedule/refresh', {}, '刷新今日节目单') }, '刷新节目单'),
            h('button', { style: btnStyle(false), disabled: saving, onClick: () => postApi('/backup/create', {}, '立即备份数据库') }, '立即备份'),
            h('span', { style: { width: 1, height: 18, background: theme.border, margin: '0 2px' } }),
            h('button', { style: btnStyle(false), onClick: () => jumpTo('persona', 'lab') }, '人设实验室'),
            h('button', { style: btnStyle(false), onClick: () => jumpTo('memory', 'learning') }, `学习审查${data?.learning_v2_stats?.pendingReviews ? ` (${data.learning_v2_stats.pendingReviews})` : ''}`),
            h('button', { style: btnStyle(false), onClick: () => jumpTo('memory', 'maintenance') }, `记忆诊所${(data?.tier_telemetry?.clinic?.totalIssues || 0) > 0 ? ` (${data.tier_telemetry.clinic.totalIssues})` : ''}`),
            (data?.people_align?.pending?.length > 0) && h('button', { style: btnStyle(false), onClick: () => jumpTo('persona', 'owner') }, `认人待审 (${data.people_align.pending.length})`)
          ),

          // 多活动模块矩阵（一眼查看 6 大模块实时状态，点击直达对应工作台）
          h('div', { className: 'df-module-grid' },
            h('button', { className: 'df-module-tile', onClick: () => jumpTo('qq', 'chat') },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } },
                h('span', { style: { fontSize: 11.5, color: theme.sub } }, 'QQ 渠道'),
                badge(ob.connected ? '在线' : '未连', ob.connected ? theme.ok : theme.sub)
              ),
              h('div', { style: { fontSize: 16, fontWeight: 700, marginTop: 6 } }, `${(data?.settings?.onebot?.allowed_group_qqs || []).length} 个群`),
              h('div', { style: { fontSize: 11.5, color: theme.sub, marginTop: 2 } }, `主动记录 ${(data?.proactive || []).length} 条`)
            ),
            h('button', { className: 'df-module-tile', onClick: () => jumpTo('community', 'tieba_config') },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } },
                h('span', { style: { fontSize: 11.5, color: theme.sub } }, '贴吧自治'),
                badge(tb.logged_in ? '已登' : '未登', tb.logged_in ? theme.ok : theme.sub)
              ),
              h('div', { style: { fontSize: 16, fontWeight: 700, marginTop: 6 } }, `${(data?.tieba_outbox || []).length} 发件`),
              h('div', { style: { fontSize: 11.5, color: theme.sub, marginTop: 2 } }, `今日签到 ${(data?.tieba_signs || []).length} 吧`)
            ),
            h('button', { className: 'df-module-tile', onClick: () => jumpTo('community', 'bili_scroll') },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } },
                h('span', { style: { fontSize: 11.5, color: theme.sub } }, 'B站刷站'),
                badge(data?.bilibili_status?.logged_in ? '已登' : '未登', data?.bilibili_status?.logged_in ? theme.ok : theme.sub)
              ),
              h('div', { style: { fontSize: 16, fontWeight: 700, marginTop: 6 } }, `${(data?.bilibili_watched || []).length} 视频`),
              h('div', { style: { fontSize: 11.5, color: theme.sub, marginTop: 2 } }, `互动 ${(data?.bilibili_outbox || []).length} 条`)
            ),
            h('button', { className: 'df-module-tile', onClick: () => jumpTo('devices', 'phone') },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } },
                h('span', { style: { fontSize: 11.5, color: theme.sub } }, '手机操控'),
                badge(data?.phone_status?.enabled ? '已开' : '关闭', data?.phone_status?.enabled ? theme.ok : theme.sub)
              ),
              h('div', { style: { fontSize: 16, fontWeight: 700, marginTop: 6 } }, `${(data?.phone_status?.recent_actions || []).length} 动作`),
              h('div', { style: { fontSize: 11.5, color: theme.sub, marginTop: 2 } }, data?.phone_subagent?.active_task ? '后台任务运行中' : '条件反射已守护')
            ),
            h('button', { className: 'df-module-tile', onClick: () => jumpTo('memory', 'items') },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } },
                h('span', { style: { fontSize: 11.5, color: theme.sub } }, '记忆与表情'),
                badge('五阶段', theme.accent)
              ),
              h('div', { style: { fontSize: 16, fontWeight: 700, marginTop: 6 } }, `${data?.tier_telemetry?.clinic?.totalActiveMemories ?? data?.memory_counts?.total ?? (data?.memories || []).length} 记忆`),
              h('div', { style: { fontSize: 11.5, color: theme.sub, marginTop: 2 } }, `表情库 ${data?.sticker_total ?? 0} 张`)
            ),
            h('button', { className: 'df-module-tile', onClick: () => jumpTo('system', 'metrics') },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } },
                h('span', { style: { fontSize: 11.5, color: theme.sub } }, 'Token 与哨兵'),
                badge(`${data?.token_ledger?.cacheHitRate ?? 0}%`, (data?.token_ledger?.cacheHitRate ?? 0) >= 50 ? theme.ok : theme.accent)
              ),
              h('div', { style: { fontSize: 16, fontWeight: 700, marginTop: 6 } }, `¥${Number(data?.tier_telemetry?.cost_cny?.actualCny || 0).toFixed(3)}`),
              h('div', { style: { fontSize: 11.5, color: theme.sub, marginTop: 2 } }, `缓存省 ¥${Number(data?.tier_telemetry?.cost_cny?.savedByCacheCny || 0).toFixed(3)} · ${(data?.tier_telemetry?.kv_drift?.healthy !== false) ? '前缀稳定' : '有漂移'}`)
            )
          ),

          // 双栏主体：左侧统一自主活动时间轴 + 右侧生活日程/未完话头/纪念日
          h('div', { style: gridCols('1.35fr 1fr') },
            (() => {
              const events = [
                ...(data?.proactive || []).map(p => ({
                  id: 'pro-' + p.id, channel: 'qq', color: theme.accent, tag: 'QQ主动',
                  status: p.status, at: p.created_at || p.updated_at || 0,
                  title: p.kind || '主动联系',
                  detail: p.result_text || p.prompt_hint || p.reason || '',
                })),
                ...(data?.idle_activities || []).filter(a => {
                  const k = String(a.kind || '');
                  // 避免与 tieba_outbox / bilibili_watched 重复展示同一事件
                  return k !== 'tieba_inbox_reply' && k !== 'tieba_reply' && k !== 'bilibili_scroll';
                }).map(a => {
                  const k = String(a.kind || '');
                  let det = {};
                  try { if (a.detail_json) det = JSON.parse(a.detail_json); } catch {}
                  const barName = a.bar || det.bar || '';
                  if (k.startsWith('bilibili_')) {
                    return {
                      id: 'idle-' + a.id, channel: 'bilibili', color: '#ec4899', tag: 'B站动态',
                      status: k, at: a.created_at || 0,
                      title: 'B站见闻',
                      detail: a.summary || '',
                    };
                  }
                  if (k === 'unified_heartbeat') {
                    return {
                      id: 'idle-' + a.id, channel: 'system', color: theme.accent, tag: '单轨决策',
                      status: k, at: a.created_at || 0,
                      title: '自主唤醒',
                      detail: a.summary || '',
                    };
                  }
                  if (k === 'tieba_sign') {
                    return {
                      id: 'idle-' + a.id, channel: 'tieba', color: theme.ok, tag: '贴吧签到',
                      status: k, at: a.created_at || 0,
                      title: '每日签到',
                      detail: a.summary || '',
                    };
                  }
                  return {
                    id: 'idle-' + a.id, channel: 'tieba', color: theme.ok, tag: '逛吧见闻',
                    status: k || 'browse', at: a.created_at || 0,
                    title: barName ? `${barName}吧` : '贴吧见闻',
                    detail: a.summary || '',
                  };
                }),
                ...(data?.tieba_outbox || []).map(o => ({
                  id: 'tb-' + o.id, channel: 'tieba', color: theme.ok, tag: '贴吧互动',
                  status: o.status, at: o.created_at || 0,
                  title: `${o.bar || ''}吧 · ${o.kind || o.action || 'reply'}`,
                  detail: (o.body || o.title || '').slice(0, 120),
                })),
                ...(data?.bilibili_watched || []).map(w => ({
                  id: 'bw-' + (w.bvid || w.id), channel: 'bilibili', color: '#ec4899', tag: 'B站刷站',
                  status: 'watched', at: w.watched_at || w.created_at || 0,
                  title: w.title || w.bvid || 'B站视频',
                  detail: w.summary || w.up_name || '',
                })),
                ...(data?.bilibili_outbox || []).map(bo => ({
                  id: 'bo-' + bo.id, channel: 'bilibili', color: '#ec4899', tag: 'B站互动',
                  status: bo.status, at: bo.created_at || 0,
                  title: bo.kind || '评论/互动',
                  detail: (bo.body || bo.title || '').slice(0, 120),
                })),
                ...(data?.phone_status?.recent_actions || []).map((pa, idx) => ({
                  id: 'ph-' + idx + '-' + (pa.at || 0), channel: 'phone', color: theme.warn, tag: '手机操控',
                  status: pa.ok ? 'ok' : 'blocked', at: pa.at || 0,
                  title: pa.action || 'adb',
                  detail: pa.detail || '',
                })),
              ].sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0));

              const filtered = timelineFilter === 'all' ? events : events.filter(e => e.channel === timelineFilter);
              const tPageSize = 8;
              const tTotalPages = Math.max(1, Math.ceil(filtered.length / tPageSize));
              const safeTPage = Math.min(timelinePage, tTotalPages);
              const paged = filtered.slice((safeTPage - 1) * tPageSize, safeTPage * tPageSize);

              return h('div', { style: cardStyle },
                h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 } },
                  h('strong', null, `自主活动时间轴 (${filtered.length})`),
                  h('div', { className: 'df-subtab-bar', style: { marginBottom: 0 } },
                    [
                      ['all', '全部'],
                      ['qq', 'QQ'],
                      ['tieba', '贴吧'],
                      ['bilibili', 'B站'],
                      ['phone', '手机'],
                    ].map(([k, lbl]) => h('button', {
                      key: k,
                      className: 'df-subtab' + (timelineFilter === k ? ' is-active' : ''),
                      style: { padding: '4px 10px', fontSize: 11.5 },
                      onClick: () => { setTimelineFilter(k); setTimelinePage(1); },
                    }, lbl))
                  )
                ),
                paged.length
                  ? h('div', { className: 'df-timeline' },
                      ...paged.map(ev => h('div', { key: ev.id, className: 'df-timeline-item' },
                        h('span', { className: 'df-timeline-dot', style: { background: ev.color } }),
                        h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
                          h('div', null, badge(ev.tag, ev.color), ' ', h('strong', null, ev.title)),
                          h('span', { style: { fontSize: 11, color: theme.sub, fontVariantNumeric: 'tabular-nums' } }, fmtTime(ev.at))
                        ),
                        ev.detail && h('div', { style: { color: theme.sub, fontSize: 12, marginTop: 3, wordBreak: 'break-word' } }, ev.detail)
                      ))
                    )
                  : h('div', { style: { fontSize: 12.5, color: theme.sub, padding: '20px 0', textAlign: 'center' } }, '该分类下暂无自主活动记录。'),
                filtered.length > tPageSize && h('div', { className: 'df-pager' },
                  h('span', null, `第 ${safeTPage} / ${tTotalPages} 页`),
                  h('div', { style: { display: 'flex', gap: 6 } },
                    h('button', { style: btnStyle(false), disabled: safeTPage <= 1, onClick: () => setTimelinePage(safeTPage - 1) }, '上一页'),
                    h('button', { style: btnStyle(false), disabled: safeTPage >= tTotalPages, onClick: () => setTimelinePage(safeTPage + 1) }, '下一页')
                  )
                )
              );
            })(),

            h('div', { style: { display: 'flex', flexDirection: 'column', gap: 14 } },
              h('div', { style: cardStyle },
                h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 } },
                  h('strong', null, '今日节目单'),
                  h('button', { style: btnStyle(false), disabled: saving, onClick: () => postApi('/schedule/refresh', {}, '刷新今日节目单') }, '刷新')
                ),
                ...(data?.schedule || []).map(item => h('div', { key: item.id, style: { display: 'flex', gap: 10, padding: '7px 0', borderBottom: '1px solid ' + theme.border, fontSize: 13 } },
                  h('span', { style: { minWidth: 82, color: theme.accent, fontFamily: 'monospace', fontSize: 12 } }, `${item.start_time}-${item.end_time}`),
                  h('div', { style: { minWidth: 0 } }, h('div', { style: { fontWeight: 500 } }, item.title), item.note && h('div', { style: { fontSize: 11.5, color: theme.sub, marginTop: 2 } }, item.note))
                ))
              ),
              (data?.followups || []).length > 0 && h('div', { style: cardStyle },
                h('strong', null, `未完话头 (${(data?.followups || []).length})`),
                ...(data?.followups || []).slice(0, 4).map(f => h('div', { key: f.id, style: { padding: '6px 0', borderBottom: '1px solid ' + theme.border, fontSize: 12.5 } },
                  h('div', { style: { fontWeight: 500 } }, f.topic),
                  f.context_note && h('div', { style: { fontSize: 11.5, color: theme.sub, marginTop: 2 } }, f.context_note)
                ))
              ),
              h('div', { style: cardStyle },
                h('strong', null, '近期重要日期与纪念日'),
                h('div', { style: { marginTop: 8, marginBottom: 10 } },
                  ...(data?.dates || []).slice(0, 6).map(d => h('div', { key: d.id, style: { display: 'flex', justifyContent: 'space-between', gap: 8, padding: '6px 0', borderBottom: '1px solid ' + theme.border, fontSize: 13 } },
                    h('span', null, `${d.month}月${d.day}日 · ${d.title}`),
                    badge(d.days_until === 0 ? '就是今天!' : `${d.days_until} 天后`, d.days_until === 0 ? theme.ok : theme.accent)
                  ))
                ),
                h('div', { style: { display: 'grid', gridTemplateColumns: isMobile ? '1fr 1fr' : '1.6fr 0.6fr 0.6fr auto', gap: 6 } },
                  h('input', { style: { ...inputStyle, gridColumn: isMobile ? '1 / -1' : 'auto' }, placeholder: '纪念日标题', value: newDateTitle, onChange: e => setNewDateTitle(e.target.value) }),
                  h('input', { style: inputStyle, type: 'number', min: 1, max: 12, placeholder: '月', value: newDateMonth, onChange: e => setNewDateMonth(e.target.value) }),
                  h('input', { style: inputStyle, type: 'number', min: 1, max: 31, placeholder: '日', value: newDateDay, onChange: e => setNewDateDay(e.target.value) }),
                  h('button', {
                    style: { ...btnStyle(true), gridColumn: isMobile ? '1 / -1' : 'auto' },
                    disabled: saving || !newDateTitle.trim(),
                    onClick: async () => { await postApi('/dates', { title: newDateTitle.trim(), month: Number(newDateMonth), day: Number(newDateDay) }, '新增纪念日'); setNewDateTitle(''); },
                  }, '添加')
                )
              )
            )
          )
        );
      };

      // ========== 模块 2：QQ 陪伴 ==========
      const renderQq = () => {
        if (curSub === 'groups') {
          return h('div', null,
            h('div', { style: cardStyle },
              h('strong', null, 'QQ 群聊白名单与智能接话'),
              h('div', { style: { ...gridCols('1fr 1fr'), marginTop: 8 } },
                checkRow('启用 QQ 群聊回复', 'groupEnabled'),
                checkRow('唤醒后自动判断话题相关性再接话', 'groupAutoJudge', '被 @/戳/点名后进入活跃旁听窗口，相关就自然接话、无关安静旁听')
              ),
              h('div', { style: gridCols('1fr 1fr') },
                field('群白名单', h('input', { style: inputStyle, placeholder: '例如：123456789', value: form.allowedGroupQqs, onChange: e => patchForm('allowedGroupQqs', e.target.value) })),
                field('点名触发词', h('input', { style: inputStyle, value: form.groupAddressNames, onChange: e => patchForm('groupAddressNames', e.target.value) })),
                field('唤醒后活跃旁听 · 分钟', h('input', { style: inputStyle, type: 'number', min: 0, max: 30, value: form.groupEngageMinutes, onChange: e => patchForm('groupEngageMinutes', e.target.value) })),
                field('空气守卫连聊上限', h('input', { style: inputStyle, type: 'number', min: 0, max: 10, value: form.groupAirMaxTurns, onChange: e => patchForm('groupAirMaxTurns', e.target.value) })),
                field(`平时潜水时随机插话概率：${Math.round(Number(form.groupReplyProb) * 100)}%`, h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: form.groupReplyProb, onChange: e => patchForm('groupReplyProb', Number(e.target.value)), style: { width: '100%', marginTop: 8 } }))
              ),
              advancedDrawer('高级群聊生态与防护', [
                'groupRepeatEnabled', 'groupSmartQuoteEnabled', 'groupCourtesyMuteEnabled',
                'groupFreshnessGateEnabled', 'groupJokeBoundaryEnabled', 'groupFishGuardEnabled',
                'groupSpamCmdFilterEnabled', 'groupRelayEnabled', 'groupEnergyEnabled', 'groupTurnGuardEnabled', 'layaEnabled',
              ],
                h('div', { style: gridCols('1fr 1fr') },
                  checkRow('Laya System-1 极速群聊门控 (:11436)', 'layaEnabled', '本地 mmBERT 毫秒级 4 路仲裁（reply/react_emoji/wait/silent），拿不准自动升 System-2'),
                  checkRow('群聊零 Token 复读机与打断', 'groupRepeatEnabled', '连续刷屏同句时零开销跟风复读或俏皮打断'),
                  checkRow('智能自动引用回复', 'groupSmartQuoteEnabled', '被别人插楼时自动引用原消息，紧挨着不刷屏引用'),
                  checkRow('群聊礼让静音', 'groupCourtesyMuteEnabled', '被群友点名说闭嘴或嫌吵时识趣安静 8 分钟'),
                  checkRow('发前刷楼时效复检', 'groupFreshnessGateEnabled', '生成期间群内刷楼 ≥6 条已翻篇时放弃过时回复'),
                  checkRow('群成员玩笑敏感度边界', 'groupJokeBoundaryEnabled', '记住开不起玩笑的群友避免踩雷，7 天自然淡化'),
                  checkRow('鱼群保护 · 防多 Bot 灌水', 'groupFishGuardEnabled', '检测到多 Bot 或高频灌水群自动闭嘴省费'),
                  checkRow('过滤非主人短指令', 'groupSpamCmdFilterEnabled', '自动跳过群内非主人 #签到/#抽奖 等指令'),
                  checkRow('跨窗口递话与蹲人带回执', 'groupRelayEnabled', '允许按主人交代在群里顺口带话并私聊回报'),
                  checkRow('群聊发言体力槽', 'groupEnergyEnabled', '发言消耗体力并随时间恢复，防止抢话刷屏'),
                  checkRow('单人高频发言轮次闸门', 'groupTurnGuardEnabled', '防止单一群友短时间内刷屏反复唤醒模型')
                )
              )
            ),
            h('div', { style: cardStyle },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 6 } },
                h('strong', null, '回复前自动贴 QQ 表情（双轨制）'),
                badge(form.preReplyReactionEnabled ? (form.preReplyReactionMode === 'processing_ack' ? '思考灯' : '情感保留') : '已关闭', form.preReplyReactionEnabled ? theme.ok : theme.sub)
              ),
              h('div', { style: { fontSize: 12, color: theme.sub, marginBottom: 10, lineHeight: 1.5 } },
                '回复前自动在原消息贴 QQ 表情：情感保留按语境贴笑哭/爱心/赞并保留；思考灯在发完回复后自动撤回。'
              ),
              h('div', { className: 'df-theme-seg', style: { padding: 4 } },
                h('button', {
                  className: 'df-theme-btn' + (!form.preReplyReactionEnabled ? ' is-active' : ''),
                  style: { padding: '5px 12px', fontSize: 12 },
                  onClick: () => patchForm('preReplyReactionEnabled', false),
                }, '关闭'),
                h('button', {
                  className: 'df-theme-btn' + (form.preReplyReactionEnabled && form.preReplyReactionMode !== 'processing_ack' ? ' is-active' : ''),
                  style: { padding: '5px 12px', fontSize: 12 },
                  onClick: () => setForm(prev => ({ ...prev, preReplyReactionEnabled: true, preReplyReactionMode: 'emotional_keep' })),
                }, '情感保留'),
                h('button', {
                  className: 'df-theme-btn' + (form.preReplyReactionEnabled && form.preReplyReactionMode === 'processing_ack' ? ' is-active' : ''),
                  style: { padding: '5px 12px', fontSize: 12 },
                  onClick: () => setForm(prev => ({ ...prev, preReplyReactionEnabled: true, preReplyReactionMode: 'processing_ack' })),
                }, '思考灯')
              )
            ),
            h('div', { style: cardStyle },
              h('strong', null, '跨窗口递话与蹲人带回执'),
              h('div', { style: { fontSize: 12, color: theme.sub, margin: '4px 0 10px' } },
                '指定目标群和人，等对方在群里冒泡时大肥鱼自动顺口带话，对方 30 分钟内回复后自动私聊回报主人；也可直接私聊让大肥鱼建任务。'
              ),
              h('div', { style: { ...gridCols('1fr 1fr 1.6fr auto'), gap: 6, marginBottom: 10 } },
                h('input', { style: inputStyle, placeholder: '目标群号', value: relayGroup, onChange: e => setRelayGroup(e.target.value) }),
                h('input', { style: inputStyle, placeholder: '目标人 QQ 或昵称', value: relayTarget, onChange: e => setRelayTarget(e.target.value) }),
                h('input', { style: inputStyle, placeholder: '要顺口带的话（如：问他今晚吃不吃夜宵）', value: relayMsg, onChange: e => setRelayMsg(e.target.value) }),
                h('button', {
                  style: btnStyle(true), disabled: saving || !relayGroup.trim() || !relayTarget.trim() || !relayMsg.trim(),
                  onClick: async () => {
                    const isNum = /^\d{5,13}$/.test(relayTarget.trim());
                    const r = await postApi('/relay/create', {
                      target_group_id: relayGroup.trim(),
                      target_user_id: isNum ? relayTarget.trim() : '',
                      target_name: relayTarget.trim(),
                      message: relayMsg.trim(),
                    }, '创建跨窗口递话任务');
                    if (r?.ok) { setRelayTarget(''); setRelayMsg(''); }
                  },
                }, '蹲人递话')
              ),
              ...(data?.tier_telemetry?.relay_tasks || []).map(rt => h('div', { key: rt.id, style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: '7px 10px', marginBottom: 6, borderRadius: 9, background: theme.bg, border: '1px solid ' + theme.border, fontSize: 12 } },
                h('div', null,
                  badge(rt.status === 'watching' ? '蹲守中' : rt.status === 'delivered' ? '已递话待回执' : rt.status === 'reported' ? '已回报' : rt.status, rt.status === 'watching' ? theme.accent : rt.status === 'reported' ? theme.ok : theme.sub),
                  ' ', h('strong', null, `群 ${rt.targetGroupId} → ${rt.targetName}`), `：${rt.message}`,
                  rt.replyPreview && h('div', { style: { color: theme.sub, fontSize: 11.5, marginTop: 3 } }, `回执：${rt.replyPreview}`)
                ),
                rt.status === 'watching' && h('button', { style: btnStyle(false, true), disabled: saving, onClick: () => postApi('/relay/cancel', { id: rt.id }, '取消递话任务') }, '取消')
              )),
              !(data?.tier_telemetry?.relay_tasks || []).length && h('div', { style: { fontSize: 12, color: theme.sub } }, '当前没有进行中的递话任务。')
            ),
            h('div', { style: { ...cardStyle, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' } },
              h('div', { style: { fontSize: 12.5, color: theme.sub } }, '💡 白名单群「冷场主动暖群」与「睡前群晚安」已归类至「主动与调度 → QQ 主动与暖群」。'),
              h('button', { style: btnStyle(false), onClick: () => jumpTo('proactive', 'qq') }, '前往配置 →')
            ),
            h('div', { style: cardStyle },
              h('strong', null, '群聊 LLM 锁定开关'),
              ...(data?.groups || []).map(g => h('div', { key: g.group_id, style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 0', borderBottom: '1px solid ' + theme.border } },
                h('div', null, h('strong', { style: { fontSize: 13 } }, `群 ${g.group_id}`), ' ', badge(g.llm_blocked ? '已静默' : '允许对话', g.llm_blocked ? theme.danger : theme.ok)),
                h('button', { style: btnStyle(false, !g.llm_blocked), disabled: saving, onClick: () => postApi('/groups/llm', { group_id: g.group_id, blocked: !g.llm_blocked }, (g.llm_blocked ? '解锁' : '静默') + '群 ' + g.group_id) }, g.llm_blocked ? '恢复 LLM' : '锁定静默')
              )),
              !(data?.groups || []).length && h('div', { style: { fontSize: 12, color: theme.sub, marginTop: 6 } }, '尚无活跃群记录。')
            )
          );
        }

        if (curSub === 'social') {
          return h('div', null,
            h('div', { style: cardStyle },
              h('strong', null, 'QQ 陪伴生活联动'),
              h('div', { style: { ...gridCols('1fr 1fr'), marginTop: 8 } },
                checkRow('作息/活动变化自动联动 QQ 自定义在线状态', 'qqAutoSyncStatus'),
                checkRow('每日结合今日心情/节气自动换 1 次 QQ 签名', 'qqAutoSyncSig'),
                checkRow('私聊思考回复时显示「对方正在输入...」', 'qqTypingIndicator'),
                checkRow('启用 QQ 空间动态读写与互动', 'qzoneEnabled'),
                checkRow('主人发新说说自动点赞', 'qzoneAutoLike'),
                checkRow('主人发新说说自动留一句可爱短评', 'qzoneAutoComment')
              )
            ),
            h('div', { style: gridCols('1fr 1fr') },
              h('div', { style: cardStyle },
                h('strong', null, 'QQ 个性签名'),
                h('div', { style: { marginTop: 8 } },
                  field('输入新签名', h('input', { style: inputStyle, placeholder: '今天也在大肥鱼的小屋里打盹~', value: qqSigInput, onChange: e => setQqSigInput(e.target.value) })),
                  h('button', { style: btnStyle(true), disabled: saving || !qqSigInput.trim(), onClick: () => postApi('/qq/signature', { text: qqSigInput.trim() }, '更新 QQ 个性签名') }, '立即修改签名')
                )
              ),
              h('div', { style: cardStyle },
                h('strong', null, 'QQ 在线状态'),
                h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', margin: '8px 0 10px' } },
                  [{ l: '在线', s: 10 }, { l: 'Q我吧', s: 60 }, { l: '离开', s: 30 }, { l: '忙碌', s: 50 }, { l: '勿扰', s: 70 }].map(x => h('button', {
                    key: x.s, style: btnStyle(false), disabled: saving, onClick: () => postApi('/qq/status', { mode: 'std', status: x.s }, '切换 QQ 状态为 ' + x.l),
                  }, x.l))
                ),
                h('div', { style: gridCols('0.7fr 1.3fr') },
                  field('表情 ID', h('input', { style: inputStyle, type: 'number', value: qqStatusFaceId, onChange: e => setQqStatusFaceId(e.target.value) })),
                  field('自定义文案', h('input', { style: inputStyle, value: qqStatusWording, onChange: e => setQqStatusWording(e.target.value) }))
                ),
                h('button', { style: btnStyle(true), disabled: saving, onClick: () => postApi('/qq/status', { mode: 'diy', face_id: Number(qqStatusFaceId) || 14, wording: qqStatusWording.trim() }, '设置自定义状态') }, '应用自定义状态')
              )
            ),
            h('div', { style: cardStyle },
              h('strong', null, 'QQ 空间动态'),
              h('div', { style: { ...gridCols('2fr 1fr'), marginTop: 8 } },
                field('发表新说说', h('textarea', { style: { ...inputStyle, minHeight: 58 }, placeholder: '帮大肥鱼发一条空间动态...', value: qzonePostText, onChange: e => setQzonePostText(e.target.value) })),
                field('可见权限', h('select', { style: inputStyle, value: qzonePostRight, onChange: e => setQzonePostRight(e.target.value) },
                  h('option', { value: '4' }, '好友可见'), h('option', { value: '1' }, '所有人可见'), h('option', { value: '64' }, '仅自己可见')
                ))
              ),
              h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 } },
                h('button', { style: btnStyle(true), disabled: saving || !qzonePostText.trim(), onClick: async () => { const r = await postApi('/qq/qzone/post', { content: qzonePostText.trim(), ugc_right: Number(qzonePostRight) }, '发表空间说说'); if (r?.ok) setQzonePostText(''); } }, '发布说说'),
                h('button', { style: btnStyle(false), disabled: saving, onClick: () => loadQzoneFeeds('') }, '大肥鱼空间'),
                h('button', { style: btnStyle(false), disabled: saving, onClick: () => loadQzoneFeeds(form.ownerQq) }, '主人空间'),
                h('input', { style: { ...inputStyle, width: isMobile ? '100%' : 150 }, placeholder: '好友 QQ 号', value: qzoneTargetUin, onChange: e => setQzoneTargetUin(e.target.value) }),
                qzoneTargetUin.trim() && h('button', { style: btnStyle(false), disabled: saving, onClick: () => loadQzoneFeeds(qzoneTargetUin.trim()) }, '查询')
              ),
              ...(qzoneFeeds || []).map(f => h('div', { key: f.tid || Math.random(), style: { padding: '8px 10px', marginBottom: 8, borderRadius: 10, background: theme.bg, border: '1px solid ' + theme.border, fontSize: 12.5 } },
                h('div', { style: { display: 'flex', justifyContent: 'space-between' } }, h('strong', null, f.nickname || f.uin || '动态'), h('span', { style: { fontSize: 11, color: theme.sub } }, `👍${f.like_count} 💬${f.comment_count}`)),
                h('div', { style: { margin: '5px 0', whiteSpace: 'pre-wrap' } }, f.content || '图片/转发'),
                f.tid && h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
                  h('button', { style: btnStyle(false), disabled: saving, onClick: () => postApi('/qq/qzone/like', { tid: f.tid, target_uin: f.uin, abstime: f.created_time }, '点赞说说') }, '👍 赞'),
                  h('input', { style: { ...inputStyle, flex: 1, minWidth: 140, minHeight: 32 }, placeholder: '写评论...', value: qzoneCommentMap[f.tid] || '', onChange: e => setQzoneCommentMap(p => ({ ...p, [f.tid]: e.target.value })) }),
                  h('button', { style: btnStyle(false), disabled: saving || !(qzoneCommentMap[f.tid] || '').trim(), onClick: async () => { const r = await postApi('/qq/qzone/comment', { tid: f.tid, target_uin: f.uin, content: (qzoneCommentMap[f.tid] || '').trim() }, '评论说说'); if (r?.ok) setQzoneCommentMap(p => ({ ...p, [f.tid]: '' })); } }, '评论')
                )
              ))
            )
          );
        }

        if (curSub === 'wechat') {
          const wx = data?.wechat || {};
          return h('div', null,
            h('div', { style: cardStyle },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 } },
                h('strong', null, '微信渠道（手机无头虚拟屏 · 与 QQ 双通道并存）'),
                h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
                  badge(wx.running ? (wx.last_error ? '🟡 运行异常' : '🟢 监听中') : '⚪ 未启动', wx.running ? (wx.last_error ? theme.warn : theme.ok) : theme.sub),
                  wx.always_keep_vdisplay && badge(wx.vdisplay_open ? '🖥️ 虚拟屏常驻中' : '🖥️ 虚拟屏待预热', wx.vdisplay_open ? theme.ok : theme.sub),
                  badge(`收 ${wx.received_count || 0} / 发 ${wx.sent_count || 0}`, theme.sub),
                  badge(`已登记会话 ${wx.known_chats_count || 0}`, theme.sub)
                )
              ),
              h('div', { style: { fontSize: 12, color: theme.sub, marginBottom: 10, lineHeight: 1.55 } },
                '复用本机 ADB 通知流监听（零视觉 Token）与 DafeiyuVDisplay 息屏虚拟屏发信，直接接入大肥鱼群聊/私聊完整管线（记忆、自学习、好感度、防抖分段与旁听节律共享）。请确保手机微信开启「新消息通知」和「通知显示消息详情」。'
              ),
              wx.last_error && h('div', { style: { padding: '8px 10px', borderRadius: 8, background: 'rgba(239,68,68,0.1)', color: theme.danger, fontSize: 12, marginBottom: 10 } }, `最近异常：${wx.last_error}`),
              h('div', { style: gridCols('1fr 1fr') },
                checkRow('启用微信虚拟屏通道', 'wxEnabled', '与 OneBot QQ 同时在线运行'),
                checkRow('主人微信私聊合并进 QQ 主人会话', 'wxMergeOwnerToQq', '共享上下文与核心记忆，微信发来仍原路回微信（其他好友与群聊各自独立）'),
                checkRow('允许任意微信好友私聊', 'wxAllowAllPrivate', '关闭后仅回复下方私聊白名单'),
                checkRow('启用微信群聊自由活动', 'wxGroupEnabled', '复用 QQ 群聊旁听/精力/空气守卫策略'),
                checkRow('允许任意微信群自由参与', 'wxAllowAllGroups', '关闭后仅参与下方群聊白名单')
              ),
              h('div', { style: { ...gridCols('1fr 1fr 1fr'), marginTop: 8 } },
                field('大肥鱼自己的微信昵称', h('input', { style: inputStyle, value: form.wxSelfName, onChange: e => patchForm('wxSelfName', e.target.value), placeholder: '用于过滤回声与识别 @我' })),
                field('主人的微信备注/昵称', h('input', { style: inputStyle, value: form.wxOwnerName, onChange: e => patchForm('wxOwnerName', e.target.value), placeholder: '匹配后识别为主人身份' })),
                field('通知轮询间隔 · ms', h('input', { style: inputStyle, type: 'number', min: '1000', step: '500', value: form.wxPollIntervalMs, onChange: e => patchForm('wxPollIntervalMs', e.target.value) }))
              ),
              h('div', { style: { ...gridCols('1fr 1fr'), marginTop: 6 } },
                field('私聊白名单（逗号分隔，仅关闭“任意私聊”时生效）', h('input', { style: inputStyle, value: form.wxAllowedPrivateNames, onChange: e => patchForm('wxAllowedPrivateNames', e.target.value), placeholder: '例如：张三, 李四' })),
                field('私聊黑名单 / 忽略系统号（逗号分隔）', h('input', { style: inputStyle, value: form.wxBlockedPrivateNames, onChange: e => patchForm('wxBlockedPrivateNames', e.target.value), placeholder: '微信团队, 公众号, 服务通知' })),
                field('群聊白名单（逗号分隔，仅关闭“任意群聊”时生效）', h('input', { style: inputStyle, value: form.wxAllowedGroupNames, onChange: e => patchForm('wxAllowedGroupNames', e.target.value), placeholder: '例如：快乐吃瓜群' })),
                field('群聊黑名单（逗号分隔）', h('input', { style: inputStyle, value: form.wxBlockedGroupNames, onChange: e => patchForm('wxBlockedGroupNames', e.target.value), placeholder: '不想让大肥鱼插话的群名' }))
              ),
              h('div', { style: gridCols('1fr 1fr') },
                checkRow('微信自动读图与读动画表情', 'wxReadImages', '仅收到 [图片]/[动画表情] 通知时触发固定流程进聊天页抓图喂进多模态管线'),
                checkRow('允许在微信发送表情包与梗图', 'wxSendStickers', '推送相册并按固定流程自动勾选发送，复用表情包/梗图库与自动概率配图'),
                checkRow('虚拟屏 24 小时常驻保活', 'wxAlwaysKeepVdisplay', '息屏保持微信后台热态，发信免冷启（约 3~5 秒），遇 B站/贴吧子 Agent 自动让路并事后自恢复'),
                checkRow('发信完成后自动退回微信首页', 'wxKeepHome', '保持系统通知栏持续弹出新消息，避免停在单群聊天页吞掉通知')
              )
            ),
            h('div', { style: cardStyle },
              h('strong', null, '微信实机测试发送（后台息屏虚拟屏）'),
              h('div', { style: { fontSize: 12, color: theme.sub, margin: '6px 0 8px' } }, '可先发给「文件传输助手」验证息屏搜索进群、UTF-8 中文输入与发送按钮识别是否顺畅～'),
              h('div', { style: gridCols('1fr 2fr') },
                field('目标好友/群名称', h('input', { style: inputStyle, value: wxTestChat, onChange: e => setWxTestChat(e.target.value), placeholder: '文件传输助手' })),
                field('测试消息内容', h('input', { style: inputStyle, value: wxTestText, onChange: e => setWxTestText(e.target.value), placeholder: '输入要发送的测试文字...' }))
              ),
              h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 } },
                h('button', { style: btnStyle(true), disabled: saving || !wxTestChat.trim() || !wxTestText.trim(), onClick: () => postApi('/wechat/test-send', { chat_name: wxTestChat.trim(), text: wxTestText.trim() }, '发送微信测试消息') }, '💬 后台虚拟屏发测试文字'),
                h('button', { style: btnStyle(false), disabled: saving || !wxTestChat.trim(), onClick: () => postApi('/wechat/test-image', { chat_name: wxTestChat.trim() }, '发送微信测试表情包') }, '🖼️ 发一张随机表情包'),
                h('button', { style: btnStyle(false), disabled: saving, onClick: () => postApi('/wechat/poll-now', {}, '立即拉取微信通知') }, '🔄 立即扫一次通知栏')
              ),
              Array.isArray(wx.recent_events) && wx.recent_events.length > 0 && h('div', { style: { marginTop: 10, fontSize: 12 } },
                h('div', { style: { color: theme.sub, marginBottom: 4 } }, '最近微信收发流水：'),
                ...wx.recent_events.slice(0, 8).map((ev, idx) => h('div', { key: idx, style: { padding: '4px 8px', marginBottom: 4, borderRadius: 6, background: theme.bg, border: '1px solid ' + theme.border } },
                  `${ev.dir === 'out' ? '📤 发出' : '📥 收到'} [${ev.chatName}${ev.sender && ev.sender !== ev.chatName ? ' · ' + ev.sender : ''}] ${ev.text || ''}`
                ))
              )
            )
          );
        }

        if (curSub === 'tts') {
          const ts = data?.tts_status || {};
          const runTtsTest = async (sendToQq) => {
            setSaving(true);
            setTtsTestInfo(sendToQq ? '正在合成并发送 QQ 语音...' : '正在合成试听音频...');
            try {
              const res = await fetch(`${API}/tts/test`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  text: ttsTestText.trim(),
                  instructions: ttsTestInstructions.trim() || undefined,
                  send_to_qq: sendToQq,
                }),
              });
              const json = await res.json();
              if (!json.ok) throw new Error(json.error || '合成失败');
              if (json.audio_data_url) setTtsPreviewUrl(json.audio_data_url);
              const engineTag = json.provider ? ` · ${json.provider}` : '';
              const instTag = json.instructions ? ` · 语气「${json.instructions}」` : '';
              const info = sendToQq
                ? `已发送 QQ 语音给主人（时长 ${json.duration_sec}s，耗时 ${(json.elapsed_ms / 1000).toFixed(1)}s${engineTag}${instTag}）`
                : `试听音频已就绪（时长 ${json.duration_sec}s，耗时 ${(json.elapsed_ms / 1000).toFixed(1)}s${engineTag}${instTag}）`;
              setTtsTestInfo(info);
              setMsg(info + '喵~');
            } catch (err) {
              setTtsTestInfo('失败：' + String(err.message || err));
              setMsg('TTS 测试失败：' + String(err.message || err));
            } finally {
              setSaving(false);
            }
          };

          const breezePresets = [
            { label: '傲娇关切', val: '语气傲娇嘴硬、微微带点嗔怪，但底色藏着关心' },
            { label: '撒娇软萌', val: '语气软萌撒娇、尾音微微拉长上扬，亲昵黏人' },
            { label: '开心俏皮', val: '语气开心得意、俏皮有活力，带着明显笑意，语速轻快' },
            { label: '慵懒困倦', val: '语气困倦慵懒、轻声慢语、尾音绵软放松' },
            { label: '委屈巴巴', val: '语气委屈巴巴带点撒娇抱怨，语速稍慢' },
          ];
          const vocalTags = ['[笑]', '[叹气]', '[清嗓子]', '[咳嗽]', '[低语]'];

          return h('div', null,
            h('div', { style: cardStyle },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 } },
                h('strong', null, '语音合成引擎（Breeze 云端 + 本机兜底）'),
                h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
                  ts.breeze_enabled
                    ? badge(`🟢 云端 ${ts.breeze_model_id || 'breeze-tts-2.6'} (${ts.sample_rate || 24000}Hz)`, theme.ok)
                    : badge(ts.ok ? `🟢 本机在线 (${ts.sample_rate || 32000}Hz)` : '🔴 离线', ts.ok ? theme.ok : theme.danger),
                  ts.breeze_enabled && badge(ts.local_status === 'ok' ? '本机兜底就绪' : '本机兜底离线', ts.local_status === 'ok' ? theme.sub : theme.warn)
                )
              ),
              h('div', { style: { fontSize: 12, color: theme.sub, marginBottom: 10, lineHeight: 1.55 } },
                'Breeze TTS 2.6 支持自然中文语气指令（instructions）以及内联声学事件 [笑]、[叹气]、[清嗓子]、[咳嗽]、[低语]（英文用 (laugh)/(sigh)）；回退本机离线模型时会自动剥离标签。'
              ),
              h('div', { style: gridCols('1fr 1fr') },
                checkRow('启用语音合成能力', 'ttsEnabled'),
                checkRow('优先使用云端 Breeze TTS', 'ttsBreezeEnabled', '启用后大肥鱼可直接用语气指令和 [笑]/[叹气] 声学事件表演'),
                checkRow('自动按情绪生成语气指令', 'ttsBreezeAutoInstructions', '自动转语音或模型未显式指定语气时，0 Token 按三维情绪自动匹配指令'),
                checkRow('云端异常自动回退本机离线 TTS', 'ttsBreezeFallbackLocal', '遇余额不足/超时/限流时无缝切回本机 GPT-SoVITS')
              ),
              h('div', { style: { ...gridCols('1fr 1fr'), marginTop: 8 } },
                field('Breeze 模型 ID', h('input', { style: inputStyle, value: form.ttsBreezeModelId, onChange: e => patchForm('ttsBreezeModelId', e.target.value), placeholder: 'breeze-tts-2.6' })),
                field('Breeze 音色 ID (voice_id)', h('input', { style: inputStyle, value: form.ttsBreezeVoiceId, onChange: e => patchForm('ttsBreezeVoiceId', e.target.value), placeholder: 'voc_...' }))
              ),
              field('默认基础语气底色（可选，全局叠加）', h('input', { style: inputStyle, value: form.ttsBreezeDefaultInstructions, onChange: e => patchForm('ttsBreezeDefaultInstructions', e.target.value), placeholder: '留空则完全按场景动态生成；例如：少女音色、自然日常口语、不播音腔' })),
              h('div', { style: { ...gridCols('1fr 1fr'), marginTop: 6 } },
                checkRow('允许私聊发语音', 'ttsPrivate'),
                checkRow('允许群聊发语音', 'ttsGroup'),
                checkRow('开启按概率自动转语音', 'ttsAutoVoice', '模型未主动调 dafeiyu_voice 时，按概率自动将文字回复转为语音'),
                checkRow('自动转语音时同时发送文字', 'ttsAlsoText')
              ),
              h('div', { style: gridCols('1fr 1fr 1fr 1fr') },
                field('私聊概率', h('input', { style: inputStyle, type: 'number', step: '0.05', min: '0', max: '1', value: form.ttsPrivProb, onChange: e => patchForm('ttsPrivProb', e.target.value) })),
                field('群聊概率', h('input', { style: inputStyle, type: 'number', step: '0.05', min: '0', max: '1', value: form.ttsGroupProb, onChange: e => patchForm('ttsGroupProb', e.target.value) })),
                field('单条最大字数', h('input', { style: inputStyle, type: 'number', min: '20', max: '240', value: form.ttsMaxChars, onChange: e => patchForm('ttsMaxChars', e.target.value) })),
                field('自动冷却 · 秒', h('input', { style: inputStyle, type: 'number', min: '0', value: form.ttsCooldown, onChange: e => patchForm('ttsCooldown', e.target.value) }))
              ),
              advancedDrawer('高级连接与本机兜底地址', ['ttsBreezeApiBase', 'ttsBreezeTimeoutMs', 'ttsApiBase'],
                h('div', { style: gridCols('1fr 1fr') },
                  field('Breeze API 地址', h('input', { style: inputStyle, value: form.ttsBreezeApiBase, onChange: e => patchForm('ttsBreezeApiBase', e.target.value) })),
                  field('云端超时 · ms', h('input', { style: inputStyle, type: 'number', min: '5000', max: '60000', step: '1000', value: form.ttsBreezeTimeoutMs, onChange: e => patchForm('ttsBreezeTimeoutMs', e.target.value) }))
                ),
                field('本机离线兜底 TTS 地址', h('input', { style: inputStyle, value: form.ttsApiBase, onChange: e => patchForm('ttsApiBase', e.target.value) }), '默认 http://127.0.0.1:9880（custom-zh-tts.service）')
              )
            ),
            h('div', { style: cardStyle },
              h('strong', null, '语音试听与语气指令测试'),
              h('div', { style: { fontSize: 12, color: theme.sub, margin: '6px 0 8px' } }, '支持在 QQ 私聊发「陪伴 语音 语气指令 | 你想听的话」直接测试；下方留空语气指令则按情绪自动推断～'),
              field('语气指令 instructions（可选）', h('input', { style: inputStyle, value: ttsTestInstructions, onChange: e => setTtsTestInstructions(e.target.value), placeholder: '留空自动推断；例：语气俏皮撒娇带笑意，语速轻快' })),
              h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 } },
                ...breezePresets.map(p => h('button', {
                  key: p.label,
                  style: { ...btnStyle(false), padding: '3px 9px', fontSize: 11.5 },
                  onClick: () => setTtsTestInstructions(p.val),
                }, p.label)),
                ttsTestInstructions && h('button', {
                  style: { ...btnStyle(false), padding: '3px 9px', fontSize: 11.5 },
                  onClick: () => setTtsTestInstructions(''),
                }, '清空（自动）')
              ),
              h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 6 } },
                h('span', { style: { fontSize: 11.5, color: theme.sub } }, '插入声学事件：'),
                ...vocalTags.map(tag => h('button', {
                  key: tag,
                  style: { ...btnStyle(false), padding: '2px 8px', fontSize: 11.5 },
                  onClick: () => setTtsTestText(prev => `${prev}${tag}`),
                }, tag))
              ),
              h('textarea', { style: { ...inputStyle, minHeight: 68, resize: 'vertical', marginBottom: 8 }, value: ttsTestText, onChange: e => setTtsTestText(e.target.value), placeholder: '输入一句想让大肥鱼说的话（可带 [笑]/[叹气] 等）...' }),
              h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
                h('button', { style: btnStyle(false), disabled: saving || !ttsTestText.trim(), onClick: () => runTtsTest(false) }, '🔊 网页直接试听'),
                h('button', { style: btnStyle(true), disabled: saving || !ttsTestText.trim(), onClick: () => runTtsTest(true) }, '📱 发测试语音到主人 QQ')
              ),
              ttsTestInfo && h('div', { style: { fontSize: 12, color: theme.sub, marginTop: 8 } }, ttsTestInfo),
              ttsPreviewUrl && h('audio', { controls: true, autoPlay: true, src: ttsPreviewUrl, style: { width: '100%', marginTop: 10 } })
            )
          );
        }

        // 默认 sub = chat：QQ 连接与对话节奏
        return h('div', null,
          h('div', { style: cardStyle },
            h('strong', null, 'OneBot v11 连接配置'),
            checkRow('启用 QQ 独立接管', 'obEnabled'),
            h('div', { style: gridCols('1fr 1fr') },
              field('连接模式', h('select', { style: inputStyle, value: form.obMode, onChange: e => patchForm('obMode', e.target.value) },
                h('option', { value: 'forward' }, '正向 WebSocket'), h('option', { value: 'reverse' }, '反向 WebSocket')
              )),
              form.obMode === 'forward'
                ? field('OneBot WS 地址', h('input', { style: inputStyle, value: form.obUrl, onChange: e => patchForm('obUrl', e.target.value) }))
                : field('反向端口', h('input', { style: inputStyle, value: form.obPort, onChange: e => patchForm('obPort', e.target.value) })),
              field('Access Token', h('input', { style: inputStyle, type: 'password', value: form.obToken, onChange: e => patchForm('obToken', e.target.value) })),
              field('主人 QQ 号', h('input', { style: inputStyle, value: form.ownerQq, onChange: e => patchForm('ownerQq', e.target.value) })),
              field('其他私聊白名单 QQ', h('input', { style: inputStyle, value: form.allowedQqs, onChange: e => patchForm('allowedQqs', e.target.value) }))
            )
          ),
          h('div', { style: cardStyle },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 } },
              h('strong', null, '🔄 多协议热备故障转移（OneBot 11 + Milky HTTP）'),
              badge(
                data?.transport_status?.connected ? `活跃通道：${data.transport_status.active || 'onebot-primary'}` : '主备未连接',
                data?.transport_status?.connected ? theme.ok : theme.warn
              )
            ),
            h('div', { style: gridCols('1fr 1fr') },
              checkRow('启用主备自动故障转移', 'transportFailoverEnabled', '主 OneBot 断连或连续失败时无缝切至备用协议，恢复后平滑回切'),
              checkRow('启用 Milky HTTP 备用通道', 'transportMilkyEnabled', '兼容 LuckyLilliaBot / Lagrange.Milky 的 REST 热备出口'),
              field('Milky HTTP 服务地址', h('input', { style: inputStyle, value: form.transportMilkyUrl, onChange: e => patchForm('transportMilkyUrl', e.target.value), placeholder: 'http://127.0.0.1:3010' })),
              field('Milky Access Token', h('input', { style: inputStyle, type: 'password', value: form.transportMilkyToken, onChange: e => patchForm('transportMilkyToken', e.target.value), placeholder: '已加密留空不覆盖' }))
            )
          ),
          h('div', { style: cardStyle },
            h('strong', null, 'QQ 对话节奏与互动'),
            h('div', { style: { ...gridCols('1fr 1fr'), marginTop: 8 } },
              checkRow('连发消息防抖合并', 'debounceEnabled'),
              checkRow('智能分段发送（自动去气泡尾逗号）', 'segEnabled'),
              checkRow('晚安收尾沉默', 'goodnightSilence'),
              checkRow('撤回立即沉默拦截', 'recallSilence'),
              checkRow('戳一戳互动并回戳', 'pokeEnabled')
            ),
            h('div', { style: { ...gridCols('1fr 1fr'), marginTop: 6 } },
              field('分段间隔下限 · ms', h('input', { style: inputStyle, type: 'number', min: 0, max: 5000, step: 100, value: form.segmentGapMs, onChange: e => patchForm('segmentGapMs', e.target.value) }), '默认 1000ms，按对数曲线映射'),
              field('单次最多拆几条气泡', h('input', { style: inputStyle, type: 'number', min: 1, max: 8, value: form.segmentMaxParts, onChange: e => patchForm('segmentMaxParts', e.target.value) }))
            ),
            advancedDrawer('高级对话与情绪引擎', [
              'emotionEngineEnabled', 'preFirstTokenSteering', 'passiveCadenceGuard',
              'recallVaultEnabled', 'crossGroupToPrivate',
            ],
              h('div', { style: gridCols('1fr 1fr') },
                checkRow('三维连续情绪引擎', 'emotionEngineEnabled', '实时追踪愉悦度、唤醒度与挂念话题，并微调记忆检索权重'),
                checkRow('首字前实时补话打断合并', 'preFirstTokenSteering', '思考中未发气泡前补话，自动合并原地重跑'),
                checkRow('0ms 被动防复读节奏纠偏', 'passiveCadenceGuard', '避免连续反问、连用“刚才”或同句式开头'),
                checkRow('撤回摘要环（主人追问才轻提）', 'recallVaultEnabled', '仅保留近 5 条撤回摘要，非追问绝不主动提'),
                checkRow('群聊公开话题单向衔接私聊', 'crossGroupToPrivate', '群里刚聊完转私聊自然接上，私聊绝不反向泄密')
              )
            )
          )
        );
      };

      // ========== 模块 3：表情包库 ==========
      const renderStickers = () => {
        const packs = data?.sticker_packs || [];
        const totalAll = data?.sticker_total ?? (data?.stickers || []).length;
        const embeddedAll = packs.reduce((sum, p) => sum + Number(p.embedded || 0), 0);
        const embedPct = totalAll > 0 ? Math.round((embeddedAll / totalAll) * 100) : 0;

        if (curSub === 'memes') {
          if (memeGallery.items === null && !memeGallery.loading) {
            setTimeout(() => { loadMemeGallery({}); loadGengWikiStatus(); }, 0);
          }
          const list = memeGallery.items || [];
          const stats = memeGallery.stats || { total: list.length, embedded: 0 };
          return h('div', null,
            h('div', { style: cardStyle },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 } },
                h('strong', null, `独立抽象梗图库 · ${stats.total || 0} 张（已向量化 ${stats.embedded || 0} 张）`),
                h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
                  h('button', { style: btnStyle(false), disabled: memeGallery.loading, onClick: () => loadMemeGallery({}) }, '刷新'),
                  h('button', { style: btnStyle(false), disabled: saving, onClick: async () => { await postApi('/memes/rebuild-vectors', { force: false }, '补全梗图向量'); loadMemeGallery({}); } }, '⚡ 补全向量')
                )
              ),
              h('div', { style: { fontSize: 12, color: theme.sub, marginBottom: 10 } },
                '与大肥鱼二次元表情包完全独立，系统绝不概率兜底乱发；仅由大肥鱼主动收集（QQ/贴吧）与主动整活发送。上传时名称/线索可留空，会自动用 hy4flash 看图提炼梗点并建向量。'
              ),
              // 梗Wiki 热梗接入状态 + 可选 API Key
              h('div', { style: { padding: 10, borderRadius: 10, background: theme.bg, border: '1px solid ' + theme.border, marginBottom: 12 } },
                h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 } },
                  h('strong', { style: { fontSize: 12.5 } }, `🌐 梗Wiki 本地热梗库 · ${gwState.status ? `${gwState.status.guest ? '游客模式' : 'Key模式'} · 热梗 ${gwState.status.memes} / 人物 ${gwState.status.people}（已向量 ${gwState.status.vectors || 0}）` : '加载中...'}`),
                  h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
                    h('input', { style: { ...inputStyle, width: 200 }, type: 'password', placeholder: '可选：填入 gengwiki.com API Key', value: gwApiKey, onChange: e => setGwApiKey(e.target.value) }),
                    h('button', {
                      style: btnStyle(false), disabled: saving || !gwApiKey.trim(),
                      onClick: async () => { await postApi('/settings', { gengwiki: { api_key: gwApiKey.trim() } }, '保存梗Wiki Key'); setGwApiKey(''); await postApi('/gengwiki/refresh', {}, '刷新梗Wiki'); loadGengWikiStatus(); },
                    }, '存 Key'),
                    h('button', { style: btnStyle(false), disabled: gwState.loading || saving, onClick: async () => { await postApi('/gengwiki/refresh', {}, '刷新梗Wiki热梗'); loadGengWikiStatus(); } }, '刷新热梗')
                  )
                ),
                h('div', { style: { marginTop: 8 } },
                  checkRow('聊天时自动检索并注入相关热梗背景', 'gengwikiAutoInject', '开启后命中本地梗Wiki 词条时轻量提示含义与用法；关闭则仅手动查词')
                ),
                gwState.trending.length > 0 && h('div', { style: { fontSize: 11.5, color: theme.sub, marginTop: 6 } },
                  '当前热梗：' + gwState.trending.slice(0, 8).map(t => t.title).join(' / ')
                )
              ),
              // Meme 工坊现场试造
              h('div', { style: { padding: 10, borderRadius: 10, background: theme.bg, border: '1px solid ' + theme.border, marginBottom: 12 } },
                h('strong', { style: { fontSize: 12.5 } }, '🛠️ Meme 工坊（现场造梗图预览）'),
                h('div', { style: { ...gridCols('1fr 1fr 1fr'), gap: 8, marginTop: 8 } },
                  field('模板', h('select', { style: inputStyle, value: forgeTpl, onChange: e => setForgeTpl(e.target.value) },
                    [['luxun', '鲁迅说名言'], ['hold_sign', '举牌大字报'], ['quote_card', '暴论语录卡'], ['stamp', '红章盖戳'], ['blackboard', '黑底爆裂金句']].map(([k, l]) => h('option', { key: k, value: k }, l))
                  )),
                  field('文案', h('input', { style: inputStyle, placeholder: '如：我就说这波必翻车吧', value: forgeText, onChange: e => setForgeText(e.target.value) })),
                  forgeTpl === 'stamp'
                    ? field('红章字', h('input', { style: inputStyle, placeholder: '典 / 急了 / 已老实', value: forgeStamp, onChange: e => setForgeStamp(e.target.value) }))
                    : field('署名/补刀（可选）', h('input', { style: inputStyle, placeholder: '鲁迅 / 某群友', value: forgeAuthor, onChange: e => setForgeAuthor(e.target.value) }))
                ),
                h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
                  h('button', {
                    style: btnStyle(true), disabled: saving || !forgeText.trim(),
                    onClick: async () => {
                      const r = await postApi('/memes/forge/generate', { template: forgeTpl, text: forgeText.trim(), author: forgeAuthor.trim(), stamp: forgeStamp.trim(), highlight: forgeAuthor.trim() }, '生成梗图预览');
                      if (r?.data_url) setForgePreview(r.data_url);
                    },
                  }, '生成预览'),
                  forgePreview && h('button', {
                    style: btnStyle(false), disabled: saving,
                    onClick: async () => {
                      const r = await postApi('/memes/upload', { name: forgeText.trim().slice(0, 14), vibe: '抽象', data_url: forgePreview }, '收入独立梗图库');
                      if (r?.ok) loadMemeGallery({});
                    },
                  }, '收入独立梗图库')
                ),
                forgePreview && h('div', { style: { marginTop: 8 } }, h('img', { src: forgePreview, alt: '造图预览', style: { maxWidth: 260, maxHeight: 180, borderRadius: 10, border: '1px solid ' + theme.border } }))
              ),
              h('div', { style: { ...gridCols('1fr 1fr 1fr'), gap: 8 } },
                field('上传抽象梗图', h('input', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp', onChange: onPickMemeFile, style: inputStyle })),
                field('主风格', h('select', { style: inputStyle, value: memeVibe, onChange: e => setMemeVibe(e.target.value) },
                  ['抽象', '阴阳怪气', '嘲讽', '反转', '同构类比', '无语', '攻击', '乐子'].map(v => h('option', { key: v, value: v }, v))
                )),
                field('梗图名（可选，留空自动识别）', h('input', { style: inputStyle, placeholder: '如：孙笑川西装蹲比耶', value: memeName, onChange: e => setMemeName(e.target.value) }))
              ),
              field('梗点线索（可选，帮视觉模型更准识别人物/梗）', h('input', { style: inputStyle, placeholder: '如：孙笑川比耶，用来反讽证件照/自拍要求', value: memeHint, onChange: e => setMemeHint(e.target.value) })),
              memeDataUrl && h('div', { style: { marginBottom: 8 } }, h('img', { src: memeDataUrl, alt: '预览', style: { maxWidth: 120, maxHeight: 120, borderRadius: 10, border: '1px solid ' + theme.border } })),
              h('button', {
                style: btnStyle(true), disabled: saving || !memeDataUrl,
                onClick: async () => {
                  const res = await postApi('/memes/upload', { name: memeName.trim(), vibe: memeVibe, hint: memeHint.trim(), data_url: memeDataUrl }, '上传抽象梗图');
                  if (res?.ok) { setMemeName(''); setMemeHint(''); setMemeDataUrl(''); loadMemeGallery({}); }
                },
              }, '上传并自动看图建向量')
            ),
            h('div', { style: cardStyle },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 10 } },
                h('strong', null, `梗图画廊 · ${list.length} 张`),
                h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', width: isMobile ? '100%' : 'auto' } },
                  h('select', {
                    style: { ...inputStyle, width: isMobile ? '100%' : 130 }, value: memeVibeFilter,
                    onChange: e => { setMemeVibeFilter(e.target.value); loadMemeGallery({ vibe: e.target.value, q: memeFilter }); },
                  }, h('option', { value: 'all' }, '全部风格'), ['抽象', '阴阳怪气', '嘲讽', '反转', '无语', '攻击', '乐子'].map(v => h('option', { key: v, value: v }, v))),
                  h('input', {
                    style: { ...inputStyle, width: isMobile ? '100%' : 200 }, placeholder: '搜索梗名/图上字/场景...',
                    value: memeFilter, onChange: e => setMemeFilter(e.target.value),
                    onKeyDown: e => { if (e.key === 'Enter') loadMemeGallery({ vibe: memeVibeFilter, q: e.target.value }); },
                  }),
                  h('button', { style: btnStyle(true), disabled: memeGallery.loading, onClick: () => loadMemeGallery({ vibe: memeVibeFilter, q: memeFilter }) }, '🔍 搜索')
                )
              ),
              !list.length && h('div', { style: { fontSize: 12.5, color: theme.sub, padding: '14px 0' } }, '独立梗图库还是空的～可以在上方上传几张神图，或在 QQ/贴吧让大肥鱼自己慢慢收进来。'),
              h('div', { style: { display: 'grid', gridTemplateColumns: isMobile ? 'repeat(2, minmax(0, 1fr))' : 'repeat(auto-fill, minmax(168px, 1fr))', gap: 10 } },
                ...list.map(m => h('div', { key: m.id, style: { background: theme.bg, border: '1px solid ' + theme.border, borderRadius: 12, padding: 8, display: 'flex', flexDirection: 'column', gap: 5 } },
                  h('div', { style: { height: 112, display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', borderRadius: 8, background: theme.panel } },
                    h('img', { src: `${API}/memes/preview?id=${encodeURIComponent(m.id)}`, alt: m.name, loading: 'lazy', style: { maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' } })
                  ),
                  h('div', { style: { fontSize: 12, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, title: m.caption || m.name }, m.name),
                  (m.caption || m.use_when) && h('div', { style: { fontSize: 11, color: theme.sub, lineHeight: 1.35, maxHeight: 44, overflow: 'hidden' }, title: `${m.caption || ''}\n用法：${m.use_when || ''}` }, m.use_when || m.caption),
                  h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 10.5, color: theme.sub } },
                    badge(m.vibe || '抽象'),
                    h('span', null, `${m.has_embedding ? '✓向量' : '未向量'} · 用${m.use_count || 0}次`)
                  ),
                  h('button', {
                    style: { ...btnStyle(false, true), padding: '3px 8px', minHeight: 26, fontSize: 11 }, disabled: saving,
                    onClick: async () => { await postApi('/memes/delete', { id: m.id }, '删除梗图 ' + m.name); loadMemeGallery({}); },
                  }, '删除')
                ))
              )
            )
          );
        }

        if (curSub === 'upload') {
          return h('div', { style: cardStyle },
            h('strong', null, '手动上传新表情包'),
            h('div', { style: { ...gridCols('1fr 1fr'), marginTop: 10 } },
              field('选择图片', h('input', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp', onChange: onPickStickerFile, style: inputStyle })),
              field('表情名称', h('input', { style: inputStyle, placeholder: '摸摸头 / 震惊鱼', value: stickerName, onChange: e => setStickerName(e.target.value) })),
              field('情绪分类', h('select', { style: inputStyle, value: stickerEmotion, onChange: e => setStickerEmotion(e.target.value) },
                ['开心', '傲娇', '委屈', '无语', '贴贴', '晚安', '震惊', '吃瓜', '吐槽', '通用'].map(em => h('option', { key: em, value: em }, em))
              )),
              field('标签', h('input', { style: inputStyle, placeholder: '撒娇 贴贴 猫猫', value: stickerTags, onChange: e => setStickerTags(e.target.value) }))
            ),
            field('适用时机说明', h('input', { style: inputStyle, value: stickerUseWhen, onChange: e => setStickerUseWhen(e.target.value) })),
            stickerDataUrl && h('div', { style: { marginBottom: 10 } }, h('img', { src: stickerDataUrl, alt: '预览', style: { maxWidth: 120, maxHeight: 120, borderRadius: 10, border: '1px solid ' + theme.border } })),
            h('button', {
              style: btnStyle(true), disabled: saving || !stickerDataUrl,
              onClick: async () => {
                const res = await postApi('/stickers/upload', { name: stickerName.trim() || '未命名表情', emotion: stickerEmotion, tags: stickerTags.trim(), use_when: stickerUseWhen.trim(), data_url: stickerDataUrl }, '上传表情包');
                if (res?.ok) { setStickerName(''); setStickerTags(''); setStickerUseWhen(''); setStickerDataUrl(''); }
              },
            }, '上传到素材库')
          );
        }

        if (curSub === 'gallery') {
          const list = stickerGallery.items !== null ? stickerGallery.items : (data?.stickers || []);
          const displayTotal = stickerGallery.items !== null ? stickerGallery.total : totalAll;
          const curPage = stickerGallery.page || 1;
          const totalPages = Math.max(1, Math.ceil(displayTotal / 24));
          return h('div', null,
            h('div', { style: cardStyle },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 10 } },
              h('strong', null, `表情画廊 · ${displayTotal} 张${stickerGallery.mode === 'hybrid_vector' ? ' · 向量排序' : ''}`),
              h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', width: isMobile ? '100%' : 'auto' } },
                h('select', {
                  style: { ...inputStyle, width: isMobile ? '100%' : 170 }, value: stickerPackFilter,
                  onChange: e => { setStickerPackFilter(e.target.value); loadStickerGallery({ packId: e.target.value, q: stickerFilter, page: 1 }); },
                }, h('option', { value: '' }, `全部包 · ${totalAll}`), packs.map(p => h('option', { key: p.pack_id, value: p.pack_id }, `${p.pack_name} (${p.total})`))),
                h('input', {
                  style: { ...inputStyle, width: isMobile ? '100%' : 200 }, placeholder: '语义搜图，如：害羞心动 / 摸鱼...',
                  value: stickerFilter, onChange: e => setStickerFilter(e.target.value),
                  onKeyDown: e => { if (e.key === 'Enter') loadStickerGallery({ packId: stickerPackFilter, q: e.target.value, page: 1 }); },
                }),
                h('label', { style: { fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 4 } },
                  h('input', { type: 'checkbox', checked: stickerSemanticMode, onChange: e => setStickerSemanticMode(e.target.checked) }), '向量搜'
                ),
                h('button', { style: btnStyle(true), disabled: stickerGallery.loading, onClick: () => loadStickerGallery({ packId: stickerPackFilter, q: stickerFilter, page: 1 }) }, '🔍 搜索')
              )
            ),
            h('div', { style: { display: 'grid', gridTemplateColumns: isMobile ? 'repeat(2, minmax(0, 1fr))' : 'repeat(auto-fill, minmax(148px, 1fr))', gap: 10 } },
              ...list.map(st => h('div', { key: st.id, style: { background: theme.bg, border: '1px solid ' + theme.border, borderRadius: 12, padding: 8, display: 'flex', flexDirection: 'column', gap: 5 } },
                h('div', { style: { height: 104, display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', borderRadius: 8, background: theme.panel } },
                  h('img', { src: `${API}/stickers/preview?id=${encodeURIComponent(st.id)}`, alt: st.name, loading: 'lazy', style: { maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' } })
                ),
                h('div', { style: { fontSize: 12, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, title: st.caption || st.name }, st.name),
                h('div', { style: { display: 'flex', justifyContent: 'space-between', fontSize: 10.5, color: theme.sub } },
                  badge(st.emotion || '通用'), st.score > 0 ? badge(`${Math.round(st.score * 100)}%`, theme.ok) : h('span', null, `用${st.use_count || 0}次`)
                ),
                h('div', { style: { display: 'flex', gap: 4 } },
                  h('button', { style: { ...btnStyle(false), flex: 1, padding: '3px 6px', minHeight: 26, fontSize: 11 }, disabled: saving, onClick: () => postApi('/qq/custom-faces/add', { sticker_id: st.id }, '收藏到 QQ') }, '存 QQ'),
                  h('button', { style: { ...btnStyle(false, true), padding: '3px 8px', minHeight: 26, fontSize: 11 }, disabled: saving, onClick: async () => { await postApi('/stickers/delete', { id: st.id }, '删除 ' + st.name); if (stickerGallery.items !== null) loadStickerGallery({ page: curPage }); } }, '删')
                )
              ))
            ),
            stickerGallery.mode === 'browse' && totalPages > 1 && h('div', { style: { display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 10, marginTop: 12 } },
              h('button', { style: btnStyle(false), disabled: curPage <= 1 || stickerGallery.loading, onClick: () => loadStickerGallery({ page: curPage - 1 }) }, '上一页'),
              h('span', { style: { fontSize: 12, color: theme.sub } }, `第 ${curPage} / ${totalPages} 页`),
              h('button', { style: btnStyle(false), disabled: curPage >= totalPages || stickerGallery.loading, onClick: () => loadStickerGallery({ page: curPage + 1 }) }, '下一页')
            )
            ),
            h('div', { style: cardStyle },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 } },
                h('strong', null, `QQ 收藏表情同步 · 已拉取 ${qqCustomFaces.length} 个`),
                h('div', { style: { display: 'flex', gap: 6 } },
                  h('button', { style: btnStyle(false), disabled: saving, onClick: loadQqCustomFaces }, '刷新'),
                  h('button', { style: btnStyle(true), disabled: saving, onClick: () => postApi('/qq/custom-faces/sync', { count: 30 }, '同步 QQ 收藏表情') }, '导入向量库')
                )
              ),
              qqCustomFaces.length > 0 && h('div', { style: { display: 'grid', gridTemplateColumns: isMobile ? 'repeat(3, minmax(0, 1fr))' : 'repeat(auto-fill, minmax(96px, 1fr))', gap: 8 } },
                qqCustomFaces.map((cf, idx) => h('div', { key: cf.emoji_id || idx, style: { padding: 6, borderRadius: 8, background: theme.bg, border: '1px solid ' + theme.border, textAlign: 'center' } },
                  cf.url && h('img', { src: cf.url, alt: cf.desc || 'QQ表情', loading: 'lazy', style: { maxWidth: '100%', maxHeight: 68, objectFit: 'contain' } })
                ))
              )
            )
          );
        }

        // 默认 sub = policy：全渠道「模型主动贴 → 概率兜底贴」总控
        const togglePackEnabled = (pid) => setForm(prev => {
          const cur = Array.isArray(prev.stickerEnabledPacks) ? prev.stickerEnabledPacks : [];
          return { ...prev, stickerEnabledPacks: cur.includes(pid) ? cur.filter(x => x !== pid) : [...cur, pid] };
        });
        return h('div', null,
          h('div', { style: cardStyle },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 } },
              h('strong', null, `全渠道贴图策略 · 共 ${totalAll} 张`),
              badge(`语义向量 ${embeddedAll}/${totalAll} · ${embedPct}%`, embedPct >= 95 ? theme.ok : theme.warn)
            ),
            progressBar(embedPct, embedPct >= 95 ? theme.ok : theme.accent),
            h('div', { style: { fontSize: 12, color: theme.sub, margin: '8px 0 10px' } },
              '私聊、群聊与贴吧回帖优先由模型主动挑图；未挑图时按下方概率自动语义兜底匹配。'
            ),
            packs.length > 0 && h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 } },
              packs.map(p => {
                const enabled = (form.stickerEnabledPacks || []).includes(p.pack_id);
                return h('label', { key: p.pack_id, style: { display: 'inline-flex', alignItems: 'center', gap: 6, padding: '5px 10px', borderRadius: 999, background: enabled ? theme.soft : theme.bg, border: '1px solid ' + (enabled ? theme.accent : theme.border), fontSize: 12, cursor: 'pointer' } },
                  h('input', { type: 'checkbox', checked: enabled, onChange: () => togglePackEnabled(p.pack_id) }),
                  h('span', null, `${p.pack_name} (${p.total})`)
                );
              })
            ),
            h('div', { style: gridCols('1fr 1fr') },
              checkRow('启用表情包总开关', 'stickerEnabled'),
              checkRow('启用模型未贴时的概率自动兜底', 'stickerAutoReply'),
              checkRow('允许 QQ 私聊发表情', 'stickerPrivate'),
              checkRow('允许 QQ 群聊发表情', 'stickerGroup'),
              checkRow('允许贴吧主楼回帖带表情包/图片', 'tiebaPermImageReply'),
              checkRow('启用语义向量检索', 'stickerEmbeddingEnabled')
            ),
            h('div', { style: gridCols('1fr 1fr 1fr') },
              field(`QQ 私聊兜底发图概率：${Math.round(Number(form.stickerPrivProb) * 100)}%`, h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: form.stickerPrivProb, onChange: e => patchForm('stickerPrivProb', Number(e.target.value)), style: { width: '100%', marginTop: 6 } })),
              field(`QQ 群聊兜底发图概率：${Math.round(Number(form.stickerGroupProb) * 100)}%`, h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: form.stickerGroupProb, onChange: e => patchForm('stickerGroupProb', Number(e.target.value)), style: { width: '100%', marginTop: 6 } })),
              field(`贴吧回帖兜底配图概率：${Math.round(Number(form.tiebaImageProb) * 100)}%`, h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: form.tiebaImageProb, onChange: e => patchForm('tiebaImageProb', Number(e.target.value)), style: { width: '100%', marginTop: 6 } }))
            ),
            h('div', { style: gridCols('1fr 1fr 1fr') },
              field(`语义最低匹配度：${Math.round(Number(form.stickerMinScore) * 100)}%`, h('input', { type: 'range', min: 0.15, max: 0.75, step: 0.02, value: form.stickerMinScore, onChange: e => patchForm('stickerMinScore', Number(e.target.value)), style: { width: '100%', marginTop: 6 } })),
              field('QQ 连发冷却 · 秒', h('input', { style: inputStyle, type: 'number', min: 0, max: 300, value: form.stickerCooldown, onChange: e => patchForm('stickerCooldown', e.target.value) })),
              field('向量接口地址', h('input', { style: inputStyle, value: form.stickerEmbeddingBase, onChange: e => patchForm('stickerEmbeddingBase', e.target.value) }))
            ),
            h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
              h('button', { style: btnStyle(false), disabled: saving, onClick: () => postApi('/stickers/rebuild-embeddings', {}, '补全缺失 bge-m3 向量') }, '补全向量'),
              h('button', { style: btnStyle(false), disabled: saving, onClick: () => postApi('/stickers/batch-annotate', { limit: 12 }, '批量识图补全空白标签') }, '一键识图补全空白标签 (12张)'),
              h('button', { style: btnStyle(false), disabled: saving, onClick: () => postApi('/qq/custom-faces/sync', { count: 30 }, '同步 QQ 收藏表情') }, '同步 QQ 收藏'),
              data?.tier_telemetry?.sticker_annotate?.total > 0 && badge(
                `补标进度 ${data.tier_telemetry.sticker_annotate.done}/${data.tier_telemetry.sticker_annotate.total}${data.tier_telemetry.sticker_annotate.failed ? ` (失败${data.tier_telemetry.sticker_annotate.failed})` : ''}`,
                theme.accent
              )
            )
          )
        );
      };

      // ========== 贴吧子视图（隶属社区渠道） ==========
      const renderTieba = (sub = curSub) => {
        if (sub === 'test' || sub === 'tieba_test') {
          return h('div', null,
            h('div', { style: cardStyle },
              h('strong', null, '双轨手动触发测试'),
              h('div', { style: { ...gridCols('1fr auto auto auto'), marginTop: 10, alignItems: 'end' } },
                field('指定贴吧', h('input', { style: inputStyle, placeholder: '如：大肥鱼', value: tiebaTestBar, onChange: e => setTiebaTestBar(e.target.value) })),
                h('button', { style: { ...btnStyle(false), marginBottom: 10 }, disabled: saving, onClick: async () => { const r = await postApi('/idle/tieba-interact', { bar: tiebaTestBar.trim(), mode: 'dry', action: 'reply' }, '轨道B 轻量回帖预览'); if (r?.result) setTiebaLastResult(JSON.stringify(r.result, null, 2)); } }, '💬 轻量回帖预览模式'),
                h('button', { style: { ...btnStyle(true), marginBottom: 10 }, disabled: saving, onClick: async () => { const r = await postApi('/idle/tieba-interact', { bar: tiebaTestBar.trim(), mode: 'go', action: 'reply' }, '轨道B 真实回帖'); if (r?.result) setTiebaLastResult(JSON.stringify(r.result, null, 2)); } }, '🚀 轻量真实回帖 (go)'),
                h('button', { style: { ...btnStyle(false), marginBottom: 10 }, disabled: saving, onClick: async () => { const r = await postApi('/idle/tieba', { bar: tiebaTestBar.trim(), share: false }, '轨道A 读帖学习'); if (r?.result) setTiebaLastResult(JSON.stringify(r.result, null, 2)); } }, '📖 读帖学习一轮')
              )
            ),
            h('div', { style: cardStyle },
              h('strong', null, '定向发帖与带图回帖调试'),
              h('div', { style: { ...gridCols('1fr 1fr 1fr'), marginTop: 8 } },
                field('操作', h('select', { style: inputStyle, value: directKind, onChange: e => setDirectKind(e.target.value) }, h('option', { value: 'reply' }, '回帖'), h('option', { value: 'post' }, '发新主题'))),
                field('模式', h('select', { style: inputStyle, value: directMode, onChange: e => setDirectMode(e.target.value) }, h('option', { value: 'dry' }, '预览模式'), h('option', { value: 'go' }, '真实发出'))),
                field('目标贴吧名', h('input', { style: inputStyle, value: directBar, onChange: e => setDirectBar(e.target.value) }))
              ),
              directKind === 'reply'
                ? h('div', { style: gridCols('1fr 1fr') },
                    field('目标帖子 ID', h('input', { style: inputStyle, placeholder: '数字 tid', value: directTid, onChange: e => setDirectTid(e.target.value) })),
                    field('附带表情包语义词', h('input', { style: inputStyle, placeholder: '如：吃瓜 / 害羞 / 摸鱼', value: directStickerQ, onChange: e => setDirectStickerQ(e.target.value) }))
                  )
                : field('主题标题', h('input', { style: inputStyle, value: directTitle, onChange: e => setDirectTitle(e.target.value) })),
              field('正文内容', h('textarea', { style: { ...inputStyle, minHeight: 60 }, value: directBody, onChange: e => setDirectBody(e.target.value) })),
              h('button', {
                style: btnStyle(directMode === 'go'), disabled: saving || !directBar.trim() || !directBody.trim(),
                onClick: async () => {
                  const path = directKind === 'reply' ? '/tieba/reply' : '/tieba/post';
                  const payload = directKind === 'reply'
                    ? { bar: directBar.trim(), thread_id: directTid.trim(), body: directBody.trim(), sticker_query: directStickerQ.trim(), mode: directMode }
                    : { bar: directBar.trim(), title: directTitle.trim(), body: directBody.trim(), mode: directMode };
                  const r = await postApi(path, payload, '贴吧' + (directKind === 'reply' ? '回帖' : '发帖'));
                  if (r?.result) setTiebaLastResult(JSON.stringify(r.result, null, 2));
                },
              }, directMode === 'go' ? '立即真实发送' : '先试运行检查'),
              tiebaLastResult && h('pre', { style: { marginTop: 10, padding: 10, borderRadius: 8, background: theme.bg, border: '1px solid ' + theme.border, fontSize: 11.5, overflowX: 'auto', whiteSpace: 'pre-wrap' } }, tiebaLastResult)
            )
          );
        }

        // 默认 sub = config：账号与白名单
        const allBars = parseTiebaList();
        const startTiebaQr = async () => {
          setSaving(true);
          try {
            const res = await fetch(API + '/tieba/login/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
            const json = await res.json();
            if (!res.ok || json.error) throw new Error(json.error || `HTTP ${res.status}`);
            setTiebaQr(json);
            setMsg('已生成贴吧登录二维码，请用手机贴吧或百度 App 扫码确认~');
          } catch (err) {
            setMsg('生成贴吧二维码失败：' + String(err.message || err));
          } finally { setSaving(false); }
        };
        return h('div', null,
          h('div', { style: cardStyle },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 10 } },
              h('strong', null, '贴吧账号登录（支持扫码自动登录）'),
              badge(tb.logged_in ? `已登录：${tb.user_name || tb.name || tb.uid}` : (tb.configured ? 'Cookie 已失效/未核验' : '未配置'), tb.logged_in ? theme.ok : theme.warn)
            ),
            h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 } },
              h('button', { style: btnStyle(true), disabled: saving, onClick: startTiebaQr }, '手机贴吧 / 百度扫码登录'),
              h('button', { style: btnStyle(false), disabled: saving, onClick: () => postApi('/tieba/verify', {}, '复核登录态') }, '重新核验'),
              h('button', { style: btnStyle(false), disabled: saving, onClick: () => postApi('/tieba/sign', {}, '今日签到') }, '一键签到'),
              h('button', { style: btnStyle(false), disabled: saving, onClick: () => postApi('/tieba/inbox', {}, '检查收件箱') }, '检查收件箱'),
              tb.backoff_until > Date.now() && h('button', { style: btnStyle(false, true), disabled: saving, onClick: () => postApi('/tieba/clear-backoff', {}, '清除风控冷却') }, '清除冷却')
            ),
            tiebaQr && tiebaQr.status !== 'confirmed' && h('div', { style: { padding: 12, borderRadius: 12, background: theme.bg, border: '1px solid ' + theme.border, marginBottom: 12, display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' } },
              tiebaQr.qr_data_url && h('img', { src: tiebaQr.qr_data_url, alt: '贴吧扫码登录二维码', style: { width: 164, height: 164, borderRadius: 10, background: '#fff', padding: 6, flexShrink: 0 } }),
              h('div', { style: { fontSize: 12.5, lineHeight: 1.7, minWidth: 180, flex: 1 } },
                h('div', { style: { fontWeight: 600 } }, tiebaQr.status === 'scanned' ? '已扫码，请在手机上点击确认' : (tiebaQr.status === 'expired' ? '二维码已过期' : '请打开手机贴吧 App 或百度 App 扫一扫')),
                h('div', { style: { color: theme.sub } }, tiebaQr.message || '扫码确认后将自动提取 BDUSS 与 STOKEN 并完成登录核验…'),
                h('div', { style: { display: 'flex', gap: 8, marginTop: 8 } },
                  tiebaQr.status === 'expired' && h('button', { style: btnStyle(true), disabled: saving, onClick: startTiebaQr }, '重新生成'),
                  h('button', { style: btnStyle(false), onClick: () => { setTiebaQr(null); fetch(API + '/tieba/login/cancel', { method: 'POST' }).catch(() => {}); } }, '取消扫码')
                )
              )
            ),
            advancedDrawer('备用：手动粘贴浏览器 Cookie', [],
              h('div', null,
                field('粘贴完整浏览器 Cookie（含 BDUSS 与 STOKEN）', h('textarea', { style: { ...inputStyle, minHeight: 58, fontFamily: 'monospace', fontSize: 11.5 }, placeholder: 'BDUSS=...; STOKEN=...', value: tiebaCookieInput, onChange: e => setTiebaCookieInput(e.target.value) })),
                h('button', { style: btnStyle(false), disabled: saving || !tiebaCookieInput.trim(), onClick: async () => { const r = await postApi('/tieba/cookie', { cookie: tiebaCookieInput.trim() }, '保存并核验 Cookie'); if (r?.ok) setTiebaCookieInput(''); } }, '保存并核验 Cookie')
              )
            )
          ),
          h('div', { style: cardStyle },
            h('strong', null, '白名单矩阵与双轨节奏'),
            field('常逛贴吧清单', h('input', { style: inputStyle, value: form.tiebaBars, onChange: e => patchForm('tiebaBars', e.target.value) })),
            h('div', { style: { overflowX: 'auto', marginBottom: 10 } },
              h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: 12.5 } },
                h('thead', null, h('tr', { style: { borderBottom: '1px solid ' + theme.border, color: theme.sub } },
                  h('th', { style: { textAlign: 'left', padding: '6px 4px' } }, '贴吧名'),
                  h('th', { style: { padding: '6px 4px' } }, '准回帖'),
                  h('th', { style: { padding: '6px 4px' } }, '准发主题'),
                  h('th', { style: { padding: '6px 4px' } }, '准学吧风')
                )),
                h('tbody', null, allBars.map(bar => h('tr', { key: bar, style: { borderBottom: '1px solid ' + theme.border } },
                  h('td', { style: { padding: '7px 4px', fontWeight: 500 } }, bar + '吧'),
                  h('td', { style: { textAlign: 'center' } }, h('input', { type: 'checkbox', checked: form.tiebaReplyBars.includes(bar), onChange: () => toggleBarIn('tiebaReplyBars', bar) })),
                  h('td', { style: { textAlign: 'center' } }, h('input', { type: 'checkbox', checked: form.tiebaPostBars.includes(bar), onChange: () => toggleBarIn('tiebaPostBars', bar) })),
                  h('td', { style: { textAlign: 'center' } }, h('input', { type: 'checkbox', checked: form.tiebaLearnBars.includes(bar), onChange: () => toggleBarIn('tiebaLearnBars', bar) }))
                )))
              )
            ),
            h('div', { style: gridCols('1fr 1fr') },
              checkRow('启用贴吧总开关', 'tiebaEnabled'),
              checkRow('允许文字回帖', 'tiebaPermReply'),
              checkRow('允许楼中楼回复', 'tiebaPermSubReply'),
              checkRow('允许发新主题帖', 'tiebaPermPost'),
              checkRow('允许每日签到', 'tiebaPermSign'),
              checkRow('允许收件箱自动接茬回复', 'tiebaPermInbox'),
              checkRow('允许采集吧氛围样本', 'tiebaPermLearn')
            ),
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', padding: '8px 10px', borderRadius: 10, background: theme.soft, marginTop: 8 } },
              h('span', { style: { fontSize: 12, color: theme.sub } }, '贴吧自主巡逛间隔归类在「主动与调度 → 跨平台巡逛」，回帖配图开关与概率在「表情与梗图 → 配图策略」。'),
              h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
                h('button', { style: btnStyle(false), onClick: () => jumpTo('proactive', 'community') }, '跨平台巡逛 →'),
                h('button', { style: btnStyle(false), onClick: () => jumpTo('stickers', 'policy') }, '配图策略 →')
              )
            )
          )
        );
      };

      // ========== 模块 2：人格与关系（核心人格 / 人设实验室 / 主人与熟人） ==========
      const renderPersona = () => {
        if (curSub === 'core') {
          return h('div', null,
            h(TavernPersonaPanel, {
              theme,
              isMobile,
              cardStyle,
              inputStyle,
              btnStyle,
              badge,
              gridCols,
              setMsg,
              onSaved: load,
            }),
            h('div', { style: cardStyle },
              h('strong', null, '人格防稀释与全局表达规则'),
              h('div', { style: { ...gridCols('1fr 1fr'), marginTop: 10 } },
                checkRow('纯净陪伴防稀释模式', 'pureCompanionTools', '私聊仅挂载轻量记忆、表情与话头工具，最大化人格浓度'),
                field('聊天 Agent 模式预设', h('input', { style: inputStyle, value: form.agentPresetId, onChange: e => patchForm('agentPresetId', e.target.value) })),
                field('动态上下文上限 · 字数', h('input', { style: inputStyle, type: 'number', min: 500, max: 2600, value: form.dynamicContextBudget, onChange: e => patchForm('dynamicContextBudget', e.target.value) })),
                field('出口替词规则 · 每行 原词=>替词', h('textarea', { style: { ...inputStyle, minHeight: 54 }, value: form.replacementRulesText, onChange: e => patchForm('replacementRulesText', e.target.value) }))
              )
            ),
            h('div', { style: cardStyle },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 6 } },
                h('strong', null, '灵魂行为档案'),
                badge('纯程序白盒调节 · 零数值进 Prompt', theme.ok)
              ),
              checkRow('启用灵魂行为档案调制', 'soulEnabled', '所有滑杆只作用于程序概率与节律，绝不向系统提示词注入任何数字'),
              h('div', { style: { ...gridCols('1fr 1fr 1fr'), marginTop: 6 } },
                field(`好奇与探索欲：${Math.round(Number(form.soulCuriosity) * 100)}%`, h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: form.soulCuriosity, onChange: e => patchForm('soulCuriosity', Number(e.target.value)), style: { width: '100%' } })),
                field(`夜猫子系数：${Math.round(Number(form.soulNightOwl) * 100)}%`, h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: form.soulNightOwl, onChange: e => patchForm('soulNightOwl', Number(e.target.value)), style: { width: '100%' } })),
                field(`回戳积极度：${Math.round(Number(form.soulPokeBias) * 100)}%`, h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: form.soulPokeBias, onChange: e => patchForm('soulPokeBias', Number(e.target.value)), style: { width: '100%' } })),
                field(`群聊活跃度：${Math.round(Number(form.soulChattiness) * 100)}%`, h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: form.soulChattiness, onChange: e => patchForm('soulChattiness', Number(e.target.value)), style: { width: '100%' } })),
                field(`群聊玩心/接梗：${Math.round(Number(form.soulTease) * 100)}%`, h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: form.soulTease, onChange: e => patchForm('soulTease', Number(e.target.value)), style: { width: '100%' } })),
                field(`表情包亲和度：${Math.round(Number(form.soulSticker) * 100)}%`, h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: form.soulSticker, onChange: e => patchForm('soulSticker', Number(e.target.value)), style: { width: '100%' } }))
              )
            )
          );
        }

        if (curSub === 'lab') {
          return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 14 } },
            h(PersonaLabPanel, {
              theme,
              isMobile,
              cardStyle,
              inputStyle,
              btnStyle,
              badge,
              gridCols,
              setMsg,
              fmtTime,
              onApplied: load,
            }),
            h('div', { style: gridCols(isMobile ? '1fr' : '1fr 1fr') },
              h('div', { style: cardStyle },
                h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 } },
                  h('strong', null, '🔬 Slop-Forensics 鱼八股自动挖掘'),
                  h('button', {
                    style: btnStyle(true),
                    disabled: saving,
                    onClick: async () => {
                      const r = await postApi('/agi/slop-scan', {}, '扫描近期鱼八股指纹');
                      if (r?.report) setSlopReport(r.report);
                    },
                  }, '立即扫描近期回复')
                ),
                h('div', { style: { fontSize: 12, color: theme.sub, marginBottom: 8 } }, '零 LLM 统计近 80 条历史回复中的高频复读短语与固定起手式，自动生成纠偏提示。'),
                slopReport
                  ? h('div', { style: { fontSize: 12, lineHeight: 1.6 } },
                      h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 6 } },
                        badge(`样本 ${slopReport.sampleCount || 0} 条`, theme.sub),
                        badge(`八股指数 ${slopReport.slopScore || 0}/100`, (slopReport.slopScore || 0) >= 35 ? theme.warn : theme.ok)
                      ),
                      slopReport.antiSlopHint
                        ? h('div', { style: { padding: '8px 10px', borderRadius: 8, background: theme.bg, border: '1px solid ' + theme.border } }, slopReport.antiSlopHint)
                        : h('div', { style: { color: theme.ok } }, '近期说话自然度良好，未检出明显复读八股~')
                    )
                  : h('div', { style: { fontSize: 12, color: theme.sub } }, '点击右上角按钮扫描历史对话指纹。')
              ),
              h('div', { style: cardStyle },
                h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 } },
                  h('strong', null, '🏆 5 维 AGI 量化离线回归门禁'),
                  h('button', {
                    style: btnStyle(true),
                    disabled: saving,
                    onClick: async () => {
                      const r = await postApi('/agi/eval-benchmark', {}, '运行 5 维 AGI 基准评测');
                      if (r?.result) setAgiEval(r.result);
                    },
                  }, '一键跑分')
                ),
                h('div', { style: { fontSize: 12, color: theme.sub, marginBottom: 8 } }, '零费用离线检测：双时态/FTS5/PPR 记忆忠实度、隐私反洗脑隔离、否定情绪校准、去八股自然度、具身安全退避。'),
                agiEval
                  ? h('div', null,
                      h('div', { style: { display: 'flex', gap: 6, alignItems: 'center', marginBottom: 8 } },
                        badge(`综合得分 ${agiEval.overall}/100`, agiEval.passed ? theme.ok : theme.warn),
                        badge(agiEval.passed ? '通过门禁 (≥90)' : '未达标', agiEval.passed ? theme.ok : theme.danger)
                      ),
                      ...Object.entries(agiEval.dimensions || {}).map(([dk, dv]) => h('div', { key: dk, style: { marginBottom: 6 } },
                        h('div', { style: { display: 'flex', justifyContent: 'space-between', fontSize: 11.5 } },
                          h('span', null, dk),
                          h('strong', null, `${dv}/100`)
                        ),
                        progressBar(dv, dv >= 90 ? theme.ok : theme.warn)
                      ))
                    )
                  : h('div', { style: { fontSize: 12, color: theme.sub } }, '改人设或换模型前可随时点击「一键跑分」防退化。')
              )
            )
          );
        }

        // owner：主人画像 + 习惯小本本 + 稳定人物断言 + 跨平台受控认人
        const pa = data?.people_align || { stats: { links: 0, candidates: 0 }, pending: [], links: [] };
        const assertions = data?.tier_telemetry?.assertions || [];
        return h('div', null,
          h('div', { style: cardStyle },
            h('strong', null, '主人关系画像与人物分量'),
            h('div', { style: { ...gridCols('1fr 1fr 1fr'), marginTop: 10 } },
              field('称呼', h('input', { style: inputStyle, value: portraitCall, onChange: e => setPortraitCall(e.target.value) })),
              field('关系定位', h('input', { style: inputStyle, value: portraitRel, onChange: e => setPortraitRel(e.target.value) })),
              field(`关系分量：${portraitWeight} / 100`, h('input', { type: 'range', min: 0, max: 100, value: portraitWeight, onChange: e => setPortraitWeight(Number(e.target.value)), style: { width: '100%', marginTop: 8 } }))
            ),
            field('私聊专属备注', h('input', { style: inputStyle, value: portraitNotes, onChange: e => setPortraitNotes(e.target.value) })),
            h('div', { style: { marginTop: 10 } },
              h('button', { style: btnStyle(true), disabled: saving, onClick: () => postApi('/profile', { target_qq: form.ownerQq, preferred_call: portraitCall, relationship: portraitRel, weight: portraitWeight, notes: portraitNotes }, '保存主人画像') }, '保存主人画像')
            )
          ),
          h('div', { style: cardStyle },
            h('strong', null, '习惯小本本与即时记忆守护'),
            h('div', { style: { ...gridCols('1fr 1fr'), marginTop: 8 } },
              checkRow('习惯小本本条件命中注入', 'habitNotebookEnabled', '仅当前聊天命中关键词时才极轻注入，平时 0 字符'),
              checkRow('近 3 小时即时状态防遗忘锚点', 'recentFactGuardEnabled', '刚说完去洗澡/吃饭，短时间内绝不会失忆乱问')
            ),
            advancedDrawer('旧库兼容开关', ['memoryAutoSummaryEnabled'],
              checkRow('旧库自动定时总结（仅降级兜底）', 'memoryAutoSummaryEnabled', '五阶段引擎已接管时仅用于旧库纪念日与表达反思兼容')
            ),
            h('div', { style: { ...gridCols('1.2fr 1fr 1fr auto'), gap: 6, marginTop: 12, marginBottom: 10 } },
              h('input', { style: inputStyle, placeholder: '习惯/关系（如：加班爱吃夜宵）', value: habitRel, onChange: e => setHabitRel(e.target.value) }),
              h('input', { style: inputStyle, placeholder: '适用条件（如：晚上10点后）', value: habitCond, onChange: e => setHabitCond(e.target.value) }),
              h('input', { style: inputStyle, placeholder: '已知反例（如：减肥期除外）', value: habitAnti, onChange: e => setHabitAnti(e.target.value) }),
              h('button', {
                style: btnStyle(true), disabled: saving || !habitRel.trim(),
                onClick: async () => {
                  const r = await postApi('/habits/upsert', { subject: '主人', relation: habitRel.trim(), condition: habitCond.trim(), counterexample: habitAnti.trim() }, '写入习惯小本本');
                  if (r?.ok) { setHabitRel(''); setHabitCond(''); setHabitAnti(''); }
                },
              }, '记一笔')
            ),
            ...(data?.tier_telemetry?.habits || []).map(hb => h('div', { key: hb.id, style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: '7px 10px', marginBottom: 6, borderRadius: 9, background: theme.bg, border: '1px solid ' + theme.border, fontSize: 12 } },
              h('div', null,
                h('strong', null, `${hb.subject} · ${hb.relation}`), ' ',
                hb.condition && badge(`条件: ${hb.condition}`, theme.accent), ' ',
                hb.counterexample && badge(`反例: ${hb.counterexample}`, theme.warn)
              ),
              h('button', { style: btnStyle(false, true), disabled: saving, onClick: () => postApi('/habits/delete', { id: hb.id }, '删除习惯记录') }, '删')
            )),
            !(data?.tier_telemetry?.habits || []).length && h('div', { style: { fontSize: 12, color: theme.sub } }, '小本本还是空的，可以手动记几条或聊天中让大肥鱼自动记录。')
          ),
          h('div', { style: cardStyle },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } },
              h('strong', null, '稳定人物断言档案（16 维防玩笑门控）'),
              badge(`${assertions.length} 条`, theme.accent)
            ),
            h('div', { style: { fontSize: 12, color: theme.sub, marginTop: 3 } }, '仅收录 direct_fact 事实；单值维度改口自动保留历史修订链，多值维度永不覆盖。'),
            assertions.length > 0
              ? h('div', { className: 'df-assert-wall' },
                  ...assertions.map(a => h('span', { key: a.id, className: 'df-assert-chip' },
                    h('strong', { style: { color: theme.accent, fontSize: 11 } }, a.dimension),
                    h('span', null, a.value)
                  ))
                )
              : h('div', { style: { fontSize: 12, color: theme.sub, marginTop: 10 } }, '聊天提炼出稳定的喜好/习惯/居住地/底线后将自动展示在这里。')
          ),
          h('div', { style: cardStyle },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 } },
              h('div', null,
                h('strong', null, '跨平台受控认人（QQ ↔ 贴吧 / B站）'),
                h('div', { style: { fontSize: 12, color: theme.sub, marginTop: 2 } }, '只存账号映射与公开昵称，绝不泄露聊天内容；候选须主人审批后才生效。')
              ),
              badge(`已绑定 ${pa.links?.length || 0} · 待审 ${pa.pending?.length || 0}`, theme.accent)
            ),
            checkRow('启用跨平台身份对齐认人', 'peopleAlignEnabled', '跨 QQ / 贴吧 / B站按审批绑定认出熟人，绝不泄露另一端账号'),
            h('div', { style: { display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr 1fr 1fr auto', gap: 8, marginTop: 10, marginBottom: 12 } },
              h('input', { style: inputStyle, placeholder: 'QQ 号', value: alignQqId, onChange: e => setAlignQqId(e.target.value) }),
              h('input', { style: inputStyle, placeholder: 'QQ 昵称', value: alignQqName, onChange: e => setAlignQqName(e.target.value) }),
              h('input', { style: inputStyle, placeholder: '贴吧 ID/用户名', value: alignTbId, onChange: e => setAlignTbId(e.target.value) }),
              h('input', { style: inputStyle, placeholder: '贴吧昵称', value: alignTbName, onChange: e => setAlignTbName(e.target.value) }),
              h('button', {
                style: btnStyle(true),
                disabled: saving || !alignQqId.trim() || !alignTbId.trim(),
                onClick: async () => {
                  await postApi('/people/align/propose', {
                    a: { platform: 'qq', id: alignQqId.trim(), name: alignQqName.trim() || alignQqId.trim() },
                    b: { platform: 'tieba', id: alignTbId.trim(), name: alignTbName.trim() || alignTbId.trim() },
                  }, '提交跨平台认人候选');
                  setAlignQqId(''); setAlignQqName(''); setAlignTbId(''); setAlignTbName('');
                },
              }, '提交候选')
            ),
            (pa.pending || []).length > 0 && h('div', { style: { marginBottom: 12 } },
              h('div', { style: { fontSize: 12, fontWeight: 600, color: theme.warn, marginBottom: 6 } }, '待审批候选'),
              ...(pa.pending || []).map(c => h('div', { key: c.id, style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: '8px 0', borderBottom: '1px solid ' + theme.border, fontSize: 12.5 } },
                h('span', null, `${c.a.platform}:${c.a.name} (${c.a.id})  ↔  ${c.b.platform}:${c.b.name} (${c.b.id})`),
                h('div', { style: { display: 'flex', gap: 6 } },
                  h('button', { style: btnStyle(true), disabled: saving, onClick: () => postApi('/people/align/approve', { id: c.id }, '批准跨平台绑定') }, '批准'),
                  h('button', { style: btnStyle(false, true), disabled: saving, onClick: () => postApi('/people/align/reject', { id: c.id }, '拒绝候选') }, '拒绝')
                )
              ))
            ),
            h('div', { style: { fontSize: 12, fontWeight: 600, color: theme.sub, marginBottom: 4 } }, '已生效绑定'),
            ...(pa.links || []).map(l => h('div', { key: l.id, style: { padding: '6px 0', borderBottom: '1px solid ' + theme.border, fontSize: 12.5 } },
              badge(l.id, theme.ok), ' ',
              Object.entries(l.identities || {}).map(([p, v]) => `${p}:${v.name}`).join('  ↔  ')
            )),
            !(pa.links || []).length && h('div', { style: { fontSize: 12, color: theme.sub } }, '暂无已生效的跨平台绑定。')
          )
        );
      };

      // ========== 模块 3：记忆与学习（长期记忆 / 维护与导入 / 表达学习） ==========
      const renderMemory = () => {
        if (curSub === 'maintenance') {
          const tele = data?.tier_telemetry || {};
          const clinic = clinicLive || tele.clinic || { healthy: true, totalIssues: 0, checks: [] };
          const mutations = tele.mutations || [];
          return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 14 } },
            h('div', { style: cardStyle },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 } },
                h('div', null,
                  h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
                    h('strong', null, '记忆健康诊所'),
                    badge(clinic.healthy ? '全部健康' : `发现 ${clinic.totalIssues} 项异常`, clinic.healthy ? theme.ok : theme.warn)
                  ),
                  h('div', { style: { fontSize: 12, color: theme.sub, marginTop: 3 } }, `活跃记忆 ${clinic.totalActiveMemories ?? 0} 条 · 向量 ${clinic.totalVectors ?? 0} 条；修复前自动写入 30 天时光机快照，随时可一键撤销。`)
                ),
                h('div', { style: { display: 'flex', gap: 8 } },
                  h('button', {
                    style: btnStyle(false),
                    disabled: saving,
                    onClick: async () => {
                      setSaving(true);
                      try {
                        const r = await fetch(API + '/memory/clinic');
                        const j = await r.json();
                        if (j.ok) { setClinicLive(j); setMsg(j.healthy ? '诊所体检完成：记忆库非常健康！' : `发现 ${j.totalIssues} 项可自动修复异常`); }
                      } catch (e) { setMsg('体检失败: ' + e.message); }
                      finally { setSaving(false); }
                    },
                  }, '重新体检'),
                  h('button', {
                    style: btnStyle(true),
                    disabled: saving || clinic.healthy,
                    onClick: async () => {
                      setSaving(true);
                      try {
                        const r = await fetch(API + '/memory/clinic/repair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
                        const j = await r.json();
                        if (j.ok) {
                          setClinicLive(null);
                          setMsg(`自愈完成：归档 ${j.repaired?.archivedMemories || 0} 条异常记忆、清理 ${j.repaired?.deletedVectors || 0} 坏向量与 ${j.repaired?.prunedEntities || 0} 孤立实体`);
                          await load();
                        }
                      } catch (e) { setMsg('自愈异常: ' + e.message); }
                      finally { setSaving(false); }
                    },
                  }, '一键自愈')
                )
              ),
              h('div', { className: 'df-clinic-grid' },
                ...(clinic.checks || []).map(c => h('div', {
                  key: c.id,
                  className: 'df-clinic-item' + (c.severity === 'error' ? ' is-error' : c.severity === 'warn' ? ' is-warn' : ''),
                },
                  h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 } },
                    h('span', { className: 'df-status-dot', style: { background: c.severity === 'error' ? theme.danger : c.severity === 'warn' ? theme.warn : theme.ok } }),
                    h('span', { style: { fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, c.label)
                  ),
                  badge(c.count === 0 ? '正常' : `${c.count} 项`, c.count === 0 ? theme.ok : (c.severity === 'error' ? theme.danger : theme.warn))
                ))
              )
            ),
            h('div', { style: cardStyle },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 } },
                h('div', null,
                  h('strong', null, '30 天记忆时光机（单步原子回滚）'),
                  h('div', { style: { fontSize: 12, color: theme.sub, marginTop: 2 } }, '记录两步纠错、诊所自愈等批量记忆变更快照，支持带冲突保护的无损撤销。')
                ),
                badge(`${mutations.length} 条快照`, theme.accent)
              ),
              ...mutations.map(m => h('div', {
                key: m.id,
                style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, padding: '8px 0', borderBottom: '1px solid ' + theme.border, fontSize: 12.5, opacity: m.rolledBack ? 0.55 : 1 },
              },
                h('div', { style: { minWidth: 0 } },
                  badge(m.kind, m.rolledBack ? theme.sub : theme.accent), ' ',
                  h('span', { style: { fontWeight: 500 } }, m.summary || m.id), ' ',
                  h('span', { style: { fontSize: 11, color: theme.sub } }, fmtTime(m.createdAt))
                ),
                m.rolledBack
                  ? badge('已回滚', theme.sub)
                  : h('button', {
                      style: btnStyle(false),
                      disabled: saving,
                      onClick: () => postApi('/memory/mutations/rollback', { id: m.id }, `回滚记忆快照 ${m.id}`),
                    }, '撤销回滚')
              )),
              !mutations.length && h('div', { style: { fontSize: 12, color: theme.sub, marginTop: 6 } }, '暂无批量变更快照（执行诊所修复或两步纠错后将自动记录）。')
            ),
            h('div', { style: cardStyle },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 } },
                h('div', null,
                  h('strong', null, '历史聊天分段导入 & JSONL 全量导出'),
                  h('div', { style: { fontSize: 12, color: theme.sub, marginTop: 2 } }, '粘贴「昵称: 内容」或带时间戳聊天记录，按 120s 合并 / 30m 软分自动送入记忆沉淀；也可一键导出脱敏 JSONL 备份。')
                ),
                h('button', {
                  style: btnStyle(false),
                  disabled: saving,
                  onClick: async () => {
                    setSaving(true);
                    try {
                      const r = await fetch(API + '/memory/export-jsonl');
                      const j = await r.json();
                      if (j.ok) {
                        const blob = new Blob([j.jsonl || ''], { type: 'application/x-ndjson;charset=utf-8' });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        a.href = url;
                        a.download = `dafeiyu-memories-${new Date().toISOString().slice(0, 10)}.jsonl`;
                        a.click();
                        URL.revokeObjectURL(url);
                        setMsg(`已导出 ${j.count} 条记忆与 ${j.assertionCount || 0} 条断言为 JSONL`);
                      }
                    } catch (e) { setMsg('导出失败: ' + e.message); }
                    finally { setSaving(false); }
                  },
                }, '导出全量 JSONL')
              ),
              h('textarea', {
                style: { ...inputStyle, minHeight: 74, resize: 'vertical', fontFamily: 'monospace', fontSize: 12 },
                placeholder: '示例：\n[2026-12-20 21:10] 主人: 今天去吃了巷口那家拉面超香\n[2026-12-20 21:11] 大肥鱼: 记下了，下次我也馋一口',
                value: importChatDraft,
                onChange: e => setImportChatDraft(e.target.value),
              }),
              h('div', { style: { display: 'flex', justifyContent: 'flex-end', marginTop: 8 } },
                h('button', {
                  style: btnStyle(true),
                  disabled: saving || !importChatDraft.trim(),
                  onClick: async () => {
                    await postApi('/memory/import-chat', { text: importChatDraft }, '分段导入历史聊天记录');
                    setImportChatDraft('');
                  },
                }, '分段导入至记忆缓冲')
              )
            ),
            h('div', { style: cardStyle },
              h('strong', null, '高危操作：一次性 Nonce 彻底擦除某用户记忆'),
              h('div', { style: { fontSize: 12, color: theme.sub, marginTop: 4, marginBottom: 10 } }, '两步确认（2 分钟有效、绑定具体用户 ID、用后即废），级联清空记忆条目、向量、图谱关系与待总结缓冲。'),
              h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
                h('input', { style: { ...inputStyle, maxWidth: 220 }, placeholder: '输入目标 QQ / userId', value: purgeTargetQq, onChange: e => { setPurgeTargetQq(e.target.value); setPurgeNonce(''); } }),
                h('button', {
                  style: btnStyle(false),
                  disabled: saving || !purgeTargetQq.trim(),
                  onClick: async () => {
                    try {
                      setSaving(true);
                      const r = await fetch(API + '/security/nonce', {
                        method: 'POST', headers: { 'content-type': 'application/json' },
                        body: JSON.stringify({ action: 'purge_user_memories', target: purgeTargetQq.trim() }),
                      });
                      const j = await r.json();
                      if (j.ok && j.nonce) { setPurgeNonce(j.nonce); setMsg('已签发 2 分钟一次性确认凭证，请点击右侧按钮执行擦除'); }
                      else setMsg(j.error || '签发失败');
                    } catch (e) { setMsg('签发异常: ' + e.message); }
                    finally { setSaving(false); }
                  },
                }, '① 获取一次性 Nonce'),
                h('button', {
                  style: btnStyle(false, true),
                  disabled: saving || !purgeTargetQq.trim() || !purgeNonce,
                  onClick: async () => {
                    await postApi('/memories/purge-user', { user_id: purgeTargetQq.trim(), nonce: purgeNonce }, '彻底擦除用户记忆');
                    setPurgeNonce('');
                  },
                }, '② 确认彻底擦除')
              ),
              purgeNonce && h('div', { style: { fontSize: 11.5, color: theme.warn, marginTop: 8, fontFamily: 'monospace' } }, `已签发一次性 Nonce：${purgeNonce.slice(0, 12)}…（仅限 ${purgeTargetQq.trim()}）`)
            ),
            (() => {
              const tele = data?.tier_telemetry || {};
              const toms = tele.tom_beliefs || [];
              const scenes = tele.mem_scenes || [];
              const exps = tele.experiences || [];
              return h('div', { style: cardStyle },
                h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 10 } },
                  h('div', null,
                    h('strong', null, '🌙 三阶段夜间 Dreaming · ToM 心智信念 · 避坑经验库'),
                    h('div', { style: { fontSize: 12, color: theme.sub, marginTop: 2 } }, `ToM 信念 ${toms.length} 条 · 跨天故事场景 ${scenes.length} 个 · 避坑经验 ${exps.length} 条`)
                  ),
                  h('button', {
                    style: btnStyle(true),
                    disabled: saving,
                    onClick: async () => {
                      const r = await postApi('/agi/dream', {}, '运行三阶段夜间 Dreaming 巩固');
                      if (r?.result) setDreamRes(r.result);
                    },
                  }, '🌙 立即运行三阶段 Dreaming')
                ),
                dreamRes && h('div', { style: { marginBottom: 10, padding: '8px 10px', borderRadius: 8, background: theme.bg, border: '1px solid ' + theme.border, fontSize: 12 } },
                  `刚完成巩固：Light 校验 ${dreamRes.light?.checked || 0} 条 · REM 聚簇场景 ${dreamRes.rem?.scenesCreated || 0} 个 · Deep 晋升 ${dreamRes.deep?.promoted || 0} 条`
                ),
                h('div', { style: gridCols(isMobile ? '1fr' : '1fr 1fr') },
                  h('div', { style: { padding: 10, borderRadius: 10, background: theme.bg, border: '1px solid ' + theme.border } },
                    h('strong', { style: { fontSize: 12.5 } }, `Honcho ToM 心智信念 (${toms.length})`),
                    !toms.length && h('div', { style: { fontSize: 11.5, color: theme.sub, marginTop: 6 } }, '暂无激活的心智信念（需跨 ≥2 个独立时段佐证才会激活）。'),
                    ...toms.slice(0, 6).map((b, i) => h('div', { key: b.id || i, style: { fontSize: 11.5, marginTop: 6, paddingTop: 6, borderTop: '1px solid ' + theme.border } },
                      h('div', null, b.hypothesis || b.content),
                      h('div', { style: { color: theme.sub, fontSize: 11 } }, `佐证 ${b.evidence_count || b.evidenceCount || 1} 次 · 置信 ${Math.round((b.confidence || 0.5) * 100)}%`)
                    ))
                  ),
                  h('div', { style: { padding: 10, borderRadius: 10, background: theme.bg, border: '1px solid ' + theme.border } },
                    h('strong', { style: { fontSize: 12.5 } }, `避坑经验库与相处法则 (${exps.length})`),
                    !exps.length && h('div', { style: { fontSize: 11.5, color: theme.sub, marginTop: 6 } }, '暂无沉淀的避坑经验（遇记忆尴尬/否认反馈或任务失败时自动沉淀）。'),
                    ...exps.slice(0, 6).map((ex, i) => h('div', { key: ex.id || i, style: { fontSize: 11.5, marginTop: 6, paddingTop: 6, borderTop: '1px solid ' + theme.border } },
                      h('div', null, badge(ex.domain || 'chat', theme.accent), ' ', ex.lesson || ex.rule || ex.summary),
                      ex.trigger_pattern && h('div', { style: { color: theme.sub, fontSize: 11 } }, `触发场景：${ex.trigger_pattern}`)
                    ))
                  )
                )
              );
            })()
          );
        }

        if (curSub === 'learning') {
          const abwList = data?.tier_telemetry?.anti_brainwash || [];
          return h('div', null,
            h('div', { style: cardStyle },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 } },
                h('strong', null, '自学习采纳与抗洗脑门槛'),
                badge(form.antiBrainwashEnabled ? `门槛：≥${form.antiBrainwashMinOcc}次 且 ≥${form.antiBrainwashMinDays}天` : '抗洗脑已关闭', form.antiBrainwashEnabled ? theme.ok : theme.sub)
              ),
              h('div', { style: gridCols('1fr 1fr') },
                checkRow('自动采纳高置信度表达与黑话', 'autoAdoptLearning', '关闭后所有新学词条先进入人工审查队列'),
                checkRow('核心人格/偏好抗洗脑演变门槛', 'antiBrainwashEnabled', '防止单次玩笑或偶发吐槽带偏核心人设')
              ),
              advancedDrawer('高级门槛参数', [],
                h('div', { style: { ...gridCols('1fr 1fr'), gap: 10 } },
                  field('最少独立经历（次）', h('input', { style: inputStyle, type: 'number', min: 1, max: 10, value: form.antiBrainwashMinOcc, onChange: e => patchForm('antiBrainwashMinOcc', e.target.value) })),
                  field('最少跨越天数', h('input', { style: inputStyle, type: 'number', min: 1, max: 180, value: form.antiBrainwashMinDays, onChange: e => patchForm('antiBrainwashMinDays', e.target.value) }))
                )
              ),
              abwList.length > 0 && h('div', { style: { marginTop: 10 } },
                abwList.slice(0, 6).map(it => h('div', { key: it.id, style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: '6px 9px', marginBottom: 5, borderRadius: 8, background: theme.bg, border: '1px solid ' + theme.border, fontSize: 12 } },
                  h('span', null, h('strong', null, it.title), ' ', badge(`${it.occurrenceCount}/${form.antiBrainwashMinOcc}次 · ${it.spanDays}/${form.antiBrainwashMinDays}天`, theme.accent), ' ', h('span', { style: { color: theme.sub } }, it.proposedPatch?.slice(0, 48))),
                  h('button', { style: btnStyle(false, true), disabled: saving, onClick: () => postApi('/persona/anti-brainwash/delete', { id: it.id }, '移除观察项') }, '清')
                ))
              )
            ),
            h(LearningWorkbenchPanel, {
              theme,
              isMobile,
              cardStyle,
              inputStyle,
              btnStyle,
              badge,
              gridCols,
              setMsg,
              fmtTime,
            })
          );
        }

        // 默认 sub = items：统一纯 React 记忆工作台面板
        return h(MemoryWorkbenchPanel, {
          theme, isMobile, cardStyle, inputStyle, btnStyle, badge, gridCols,
          saving, setMsg, fmtTime, data, postApi,
          memPageState, loadMemoriesPage,
          memKindFilter, setMemKindFilter, memSearch, setMemSearch, memPageSize, setMemPageSize,
          newCoreLabel, setNewCoreLabel, newCoreContent, setNewCoreContent,
          newMemKind, setNewMemKind, newMemText, setNewMemText, newMemImprint, setNewMemImprint,
        });
      };

      // ========== 模块 8：感官与手机（世界感知与识图 / 手机操控与虚拟屏） ==========
      const renderDevices = () => {
        if (curSub === 'phone') {
          const runPhoneProbe = async () => {
            setSaving(true);
            try {
              const res = await fetch(`${API}/phone/probe`, { method: 'POST' });
              const json = await res.json();
              setPhoneProbe(json);
              setMsg(json.ok ? `本地 ADB 已连接：${json.serial}` : `探测失败：${json.error || '未连接'}`);
            } catch (err) {
              setPhoneProbe({ ok: false, error: String(err?.message || err) });
            } finally { setSaving(false); }
          };
          const runPhoneObserve = async () => {
            setSaving(true);
            try {
              const res = await fetch(`${API}/phone/action`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'observe', screenshot: true }),
              });
              const json = await res.json();
              setPhoneSnap(json);
              setMsg(json.ok ? `已抓取屏幕 · ${json.elements_count || 0} 个界面元素` : `抓取失败：${json.reason || json.error || '未知错误'}`);
              load();
            } catch (err) {
              setMsg('抓取屏幕失败：' + String(err?.message || err));
            } finally { setSaving(false); }
          };
          const refreshPhoneSubagent = async () => {
            try {
              const [stRes, frRes] = await Promise.all([
                fetch(`${API}/phone/subagent/status`, { cache: 'no-store' }),
                fetch(`${API}/phone/subagent/frame`, { cache: 'no-store' }),
              ]);
              const stJson = await stRes.json();
              const frJson = await frRes.json();
              if (stJson?.ok) setPhoneSubStatus(stJson);
              if (frJson?.ok) setPhoneSubFrame(frJson.frame || null);
            } catch (err) {
              setMsg('读取子 Agent 状态失败：' + String(err?.message || err));
            }
          };
          const startPhoneSubTask = async () => {
            if (!phoneTaskGoal.trim()) return;
            setSaving(true);
            try {
              const res = await fetch(`${API}/phone/subagent/start`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ goal: phoneTaskGoal.trim(), app: phoneTaskApp.trim() }),
              });
              const json = await res.json();
              setMsg(json.ok ? `已派发后台虚拟屏任务：${json.task_id}` : `派发失败：${json.reason || json.error || '未知错误'}`);
              if (json.ok) setPhoneTaskGoal('');
              await refreshPhoneSubagent();
            } catch (err) {
              setMsg('派发失败：' + String(err?.message || err));
            } finally { setSaving(false); }
          };
          const cancelPhoneSubTask = async () => {
            setSaving(true);
            try {
              const res = await fetch(`${API}/phone/subagent/cancel`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
              const json = await res.json();
              setMsg(json.ok ? '已取消后台手机任务' : `取消失败：${json.reason || json.error}`);
              await refreshPhoneSubagent();
            } finally { setSaving(false); }
          };
          const subSummary = phoneSubStatus || data?.phone_subagent || {};
          const activeSubTask = subSummary.active_task || null;
          const recentSubTasks = subSummary.recent_tasks || [];
          const recentPhone = data?.phone_status?.recent_actions || [];
          const gateAudit = data?.phone_status?.action_gate_audit || [];
          return h('div', null,
            h('div', { style: cardStyle },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 } },
                h('strong', null, '本地 ADB 手机操控'),
                badge(form.phoneEnabled ? '已启用 · 仅主人私聊' : '未启用', form.phoneEnabled ? theme.ok : theme.sub)
              ),
              h('div', { style: { ...gridCols('1fr 1fr'), marginTop: 10 } },
                checkRow('启用本地 ADB 手机操控', 'phoneEnabled'),
                checkRow('动作反射闸门与高危二次确认', 'phoneActionGateEnabled', '拦截支付、转账、卸载等高危点击，要求主人 10 位口令确认'),
                checkRow('常驻挂载工具 · 关闭则按关键词触发防稀释', 'phoneAlwaysMount'),
                checkRow('允许敏感应用与高风险操作', 'phoneAllowSensitive', '⚠️ 高危：建议关闭！关闭后硬性拦截支付宝/微信支付/银行/卸载'),
                checkRow('DroidCage · 验证码/支付页自动挂起人工接管', 'phoneTakeoverGuard', '命中滑块验证/短信码/支付密码框时立即挂起并通知主人接管'),
                checkRow('DroidCage · 送图/UI树前自动 PII 脱敏', 'phonePiiRedaction', '发给外部视觉模型前自动打码手机号、身份证、银行卡与验证码'),
                field('每分钟最大操作次数', h('input', { style: inputStyle, type: 'number', min: 1, max: 120, value: form.phoneMaxActionsPerMin, onChange: e => patchForm('phoneMaxActionsPerMin', e.target.value) })),
                field('ADB 可执行文件路径', h('input', { style: inputStyle, value: form.phoneAdbPath, onChange: e => patchForm('phoneAdbPath', e.target.value), placeholder: 'adb' })),
                field('本地设备地址 · 留空自动选择唯一在线设备', h('input', { style: inputStyle, value: form.phoneSerial, onChange: e => patchForm('phoneSerial', e.target.value), placeholder: '172.28.0.1:5555' })),
                field('允许操控的应用包名白名单 · 留空不限', h('input', { style: inputStyle, value: form.phoneAllowedPkgs, onChange: e => patchForm('phoneAllowedPkgs', e.target.value), placeholder: '如 com.tencent.mobileqq, tv.danmaku.bili, com.baidu.tieba' })),
                field('额外禁止操控的应用包名', h('input', { style: inputStyle, value: form.phoneBlockedPkgs, onChange: e => patchForm('phoneBlockedPkgs', e.target.value) })),
                field('DroidCage App-Jail 仅放行白名单包名（可选）', h('input', { style: inputStyle, value: form.phoneAppJailAllow, onChange: e => patchForm('phoneAppJailAllow', e.target.value), placeholder: '留空仅拦截默认高危支付/银行 App' })),
                field('DroidCage App-Jail 额外禁入黑名单包名', h('input', { style: inputStyle, value: form.phoneAppJailDeny, onChange: e => patchForm('phoneAppJailDeny', e.target.value), placeholder: '如 com.eg.android.AlipayGphone' }))
              ),
              h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 } },
                h('button', { style: btnStyle(false), disabled: saving, onClick: runPhoneProbe }, '探测本地 ADB 连接'),
                h('button', { style: btnStyle(false), disabled: saving, onClick: () => postApi('/phone/action', { action: 'wake' }, '唤醒屏幕') }, '亮屏唤醒'),
                h('button', { style: btnStyle(false), disabled: saving, onClick: runPhoneObserve }, '抓取主屏预览')
              ),
              phoneProbe && h('div', { style: { marginTop: 12, padding: '10px 12px', borderRadius: 10, background: theme.bg, border: '1px solid ' + theme.border, fontSize: 12, lineHeight: 1.6 } },
                phoneProbe.ok
                  ? `已连接 ${phoneProbe.serial} · 分辨率 ${phoneProbe.screen?.width}×${phoneProbe.screen?.height} · 电源 ${phoneProbe.wakefulness} · 前台 ${phoneProbe.foreground}`
                  : `未连接：${phoneProbe.error || '请确认本地 ADB 服务已开启'}`
              )
            ),
            h('div', { style: cardStyle },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 } },
                h('strong', null, '后台虚拟屏子 Agent · 独立视觉模型'),
                h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
                  badge(form.phoneScreenOffMode ? '息屏无打扰模式' : '普通虚拟屏', theme.accent),
                  badge(form.phoneVisionModel ? `视觉模型：${form.phoneVisionModel}` : '未填视觉模型', form.phoneVisionModel ? theme.ok : theme.warn)
                )
              ),
              h('div', { style: { fontSize: 12, color: theme.sub, marginTop: 4, lineHeight: 1.6 } },
                '参考 DSH-Go 不打扰模式：通过 app_process64 创建独立无头虚拟屏，息屏时保持物理 OLED 黑屏运行、任务完成后自动恢复休眠；由独立视觉模型多步自主执行，不阻塞或污染大肥鱼主聊天。'
              ),
              h('div', { style: { ...gridCols('1fr 1fr'), marginTop: 10 } },
                checkRow('启用后台虚拟屏子 Agent (dafeiyu_phone_task)', 'phoneSubagentEnabled'),
                checkRow('息屏后台运行 · 保持物理屏黑屏并在结束后恢复休眠', 'phoneScreenOffMode'),
                checkRow('任务完成后主动通过 QQ 汇报结果', 'phoneNotifyComplete'),
                field('视觉模型名称 (Model ID)', h('input', { style: inputStyle, value: form.phoneVisionModel, onChange: e => patchForm('phoneVisionModel', e.target.value), placeholder: '如 qwen2.5-vl-72b / gpt-4o / gemini-2.5-flash' })),
                field('视觉模型 API Base URL (OpenAI 兼容)', h('input', { style: inputStyle, value: form.phoneVisionBase, onChange: e => patchForm('phoneVisionBase', e.target.value), placeholder: 'http://127.0.0.1:3020/v1 或外部 VLM 地址' })),
                field('视觉模型 API Key', h('input', { style: inputStyle, type: 'password', value: form.phoneVisionKey, onChange: e => patchForm('phoneVisionKey', e.target.value), placeholder: '填写对应接口 Key' })),
                field('单任务最大步数 (3~30)', h('input', { style: inputStyle, type: 'number', min: 3, max: 30, value: form.phoneMaxSteps, onChange: e => patchForm('phoneMaxSteps', e.target.value) })),
                field('任务超时时间 · 秒 (30~600)', h('input', { style: inputStyle, type: 'number', min: 30, max: 600, value: form.phoneTaskTimeoutSec, onChange: e => patchForm('phoneTaskTimeoutSec', e.target.value) })),
                field('虚拟屏宽 × 高 (推荐 720 × 1600)', h('div', { style: { display: 'flex', gap: 6 } },
                  h('input', { style: inputStyle, type: 'number', min: 360, max: 1440, value: form.phoneDisplayWidth, onChange: e => patchForm('phoneDisplayWidth', e.target.value) }),
                  h('input', { style: inputStyle, type: 'number', min: 640, max: 3200, value: form.phoneDisplayHeight, onChange: e => patchForm('phoneDisplayHeight', e.target.value) })
                ))
              ),
              h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 } },
                h('button', { style: btnStyle(false), disabled: saving, onClick: refreshPhoneSubagent }, '刷新子 Agent 状态与画面'),
                activeSubTask && h('button', { style: btnStyle(false, true), disabled: saving, onClick: cancelPhoneSubTask }, '急停当前后台任务')
              ),
              h('div', { style: { ...gridCols('2fr 1fr auto'), marginTop: 12, paddingTop: 12, borderTop: '1px dashed ' + theme.border } },
                h('input', { style: inputStyle, placeholder: '测试派发后台任务，如：打开B站看看首页前三条视频标题', value: phoneTaskGoal, onChange: e => setPhoneTaskGoal(e.target.value) }),
                h('input', { style: inputStyle, placeholder: '初始应用（可选：B站/贴吧/QQ/设置）', value: phoneTaskApp, onChange: e => setPhoneTaskApp(e.target.value) }),
                h('button', { style: btnStyle(true), disabled: saving || !phoneTaskGoal.trim(), onClick: startPhoneSubTask }, '后台派单')
              ),
              activeSubTask && h('div', { style: { marginTop: 12, padding: '10px 12px', borderRadius: 10, background: theme.soft, border: '1px solid ' + theme.border, fontSize: 12, lineHeight: 1.6 } },
                h('strong', null, `正在运行：${activeSubTask.goal}`), ' ',
                badge(`第 ${activeSubTask.step}/${activeSubTask.max_steps} 步`, theme.accent), ' ',
                activeSubTask.physical_screen_off && badge('物理屏保持黑屏', theme.ok),
                ...(activeSubTask.steps || []).slice(-5).map((st, idx) => h('div', { key: idx, style: { color: theme.sub, marginTop: 3 } },
                  `#${st.step} [${st.action}] ${st.detail}`
                ))
              ),
              phoneSubFrame?.dataUrl && h('div', { style: { marginTop: 12, ...gridCols('220px 1fr'), alignItems: 'start' } },
                h('img', { src: phoneSubFrame.dataUrl, alt: '后台虚拟屏最新画面', style: { width: '100%', borderRadius: 12, border: '1px solid ' + theme.border } }),
                h('div', { style: { fontSize: 12, color: theme.sub, lineHeight: 1.7 } },
                  h('div', null, h('strong', { style: { color: theme.text } }, '后台虚拟屏最新截帧')),
                  h('div', null, `任务：${phoneSubFrame.taskId} · 第 ${phoneSubFrame.step} 步`),
                  h('div', null, `分辨率：${phoneSubFrame.width}×${phoneSubFrame.height} · 识别到 ${phoneSubFrame.elementsCount || 0} 个无障碍控件`),
                  h('div', null, `抓取时间：${fmtTime(phoneSubFrame.at)}`)
                )
              ),
              recentSubTasks.length > 0 && h('div', { style: { marginTop: 12, paddingTop: 10, borderTop: '1px solid ' + theme.border } },
                h('strong', { style: { fontSize: 12.5 } }, `最近后台任务记录 (${recentSubTasks.length})`),
                ...recentSubTasks.slice(0, 5).map(t => h('div', { key: t.id, style: { padding: '6px 0', borderBottom: '1px solid ' + theme.border, fontSize: 12 } },
                  badge(t.status, t.status === 'completed' ? theme.ok : t.status === 'failed' ? theme.danger : theme.warn), ' ',
                  h('strong', null, t.goal), ' ',
                  h('span', { style: { color: theme.sub, fontSize: 11 } }, `(${t.step} 步 · ${fmtTime(t.started_at)})`),
                  t.summary && h('div', { style: { color: theme.sub, marginTop: 2 } }, t.summary)
                ))
              )
            ),
            phoneSnap && phoneSnap.ok && h('div', { style: cardStyle },
              h('strong', null, `屏幕实况 · ${phoneSnap.foreground || '当前界面'}`),
              h('div', { style: { ...gridCols('240px 1fr'), marginTop: 10, alignItems: 'start' } },
                phoneSnap.screenshot_data_url
                  ? h('img', { src: phoneSnap.screenshot_data_url, alt: '手机截屏', style: { width: '100%', borderRadius: 12, border: '1px solid ' + theme.border } })
                  : h('div', { style: { fontSize: 12, color: theme.sub } }, '未获取到截屏图像'),
                h('div', { style: { maxHeight: 360, overflowY: 'auto', fontSize: 12, lineHeight: 1.7, color: theme.text } },
                  (phoneSnap.elements || []).length
                    ? phoneSnap.elements.map((el, i) => h('div', { key: i, style: { padding: '2px 0', borderBottom: '1px solid ' + theme.border } }, el))
                    : h('div', { style: { color: theme.sub } }, phoneSnap.ui_error || '未解析到可交互元素')
                )
              )
            ),
            h('div', { style: gridCols('1fr 1fr') },
              h('div', { style: cardStyle },
                h('strong', null, '最近手机操控记录'),
                ...recentPhone.map((a, idx) => h('div', { key: idx, style: { padding: '6px 0', borderBottom: '1px solid ' + theme.border, fontSize: 12 } },
                  badge(a.action, a.ok ? theme.ok : theme.warn), ' ',
                  h('span', { style: { color: theme.sub, fontSize: 11 } }, fmtTime(a.at)), ' ',
                  a.detail || ''
                )),
                !recentPhone.length && h('div', { style: { fontSize: 12, color: theme.sub, marginTop: 8 } }, '暂无手机操控记录。')
              ),
              h('div', { style: cardStyle },
                h('strong', null, 'ADB 条件反射闸门审计'),
                ...(gateAudit || []).map((a, idx) => h('div', { key: idx, style: { padding: '6px 0', borderBottom: '1px solid ' + theme.border, fontSize: 12 } },
                  badge(a.allow ? '放行' : '拦截', a.allow ? theme.ok : theme.danger), ' ',
                  badge(a.stage || 'gate'), ' ',
                  h('span', { style: { color: theme.sub, fontSize: 11 } }, fmtTime(a.at)), ' ',
                  `${a.action || ''} · ${a.reason || ''}`
                )),
                !gateAudit.length && h('div', { style: { fontSize: 12, color: theme.sub, marginTop: 8 } }, '暂无条件反射闸门审计记录。')
              )
            )
          );
        }

        // 默认 sub = perception：世界感知、多模态识图与后台探索
        const exp = data?.tier_telemetry?.exploration || { queued: 0, done: 0, shared: 0, items: [] };
        return h('div', null,
          h('div', { style: cardStyle },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 } },
              h('strong', null, '天气、RSS 与多模态感官总控'),
              h('button', { style: btnStyle(false), disabled: saving, onClick: () => postApi('/weather/refresh', {}, '刷新天气') }, '刷新天气')
            ),
            h('div', { style: { fontSize: 12.5, marginBottom: 10, color: theme.sub } },
              data?.weather ? `实况 ${data.weather.city}：${data.weather.text} ${data.weather.temp_c}°C · ${data.weather.source}` : '尚未拉取实况天气'
            ),
            h('div', { style: gridCols('1fr 1fr') },
              field('所在城市', h('input', { style: inputStyle, value: form.city, onChange: e => patchForm('city', e.target.value) })),
              field('天气源', h('select', { style: inputStyle, value: form.weatherProvider, onChange: e => patchForm('weatherProvider', e.target.value) },
                h('option', { value: 'openmeteo' }, 'Open-Meteo'), h('option', { value: 'qweather' }, '和风天气 QWeather')
              )),
              field('RSS 资讯源地址', h('input', { style: inputStyle, value: form.newsRss, onChange: e => patchForm('newsRss', e.target.value) })),
              field('识别副本最大边长 · px', h('input', { style: inputStyle, type: 'number', min: 512, max: 2048, step: 128, value: form.visionMaxDim, onChange: e => patchForm('visionMaxDim', e.target.value) }))
            ),
            h('div', { style: { ...gridCols('1fr 1fr'), marginTop: 4 } },
              checkRow('允许安全读取公开网页', 'webFetchEnabled'),
              checkRow('入站图片预打标触发记忆召回', 'mediaSenseEnabled', '纯图或短句配图也能触发记忆、黑话与梗Wiki 召回')
            ),
            advancedDrawer('高级多模态与感知开关', [
              'gifStoryboardEnabled', 'visionCompressEnabled', 'officeDocParseEnabled',
              'weatherShiftAlert', 'explorationEnabled',
            ],
              h('div', null,
                h('div', { style: gridCols('1fr 1fr') },
                  checkRow('GIF 动图 4 帧时序拼图理解', 'gifStoryboardEnabled', '不再只看静止第 1 帧'),
                  checkRow('原图留底与压缩识别副本分离', 'visionCompressEnabled', '大图自动压缩再送 VLM，显著节省视觉 Token'),
                  checkRow('QQ 办公文档自动解析', 'officeDocParseEnabled', '支持 .pdf / .docx / .xlsx / .pptx 正文预览'),
                  checkRow('天气剧变与灾害预警主动关心', 'weatherShiftAlert', '暴雨、台风或气温骤降时主动提醒主人'),
                  checkRow('目标驱动后台自主探索', 'explorationEnabled', '按主人兴趣或纪念日在后台调研公开资料')
                ),
                h('div', { style: { ...gridCols('1fr 1fr 1fr'), marginTop: 10 } },
                  field('独立识图 API Base', h('input', { style: inputStyle, placeholder: '留空自动复用手机视觉配置', value: form.visionApiBase, onChange: e => patchForm('visionApiBase', e.target.value) })),
                  field('独立识图模型名', h('input', { style: inputStyle, placeholder: '如 hy4flash / qwen-vl', value: form.visionModel, onChange: e => patchForm('visionModel', e.target.value) })),
                  field('独立识图 API Key', h('input', { style: inputStyle, type: 'password', value: form.visionApiKey, onChange: e => patchForm('visionApiKey', e.target.value) }))
                )
              )
            )
          ),
          h('div', { style: cardStyle },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 } },
              h('strong', null, `目标驱动后台自主探索 · 待查 ${exp.queued || 0} / 待聊 ${exp.done || 0}`),
              h('button', { style: btnStyle(false), disabled: saving || !(exp.queued > 0), onClick: () => postApi('/exploration/run', {}, '执行 1 次后台兴趣探索') }, '立即探索 1 个主题')
            ),
            h('div', { style: { ...gridCols('1fr auto'), gap: 8, marginBottom: 10 } },
              h('input', { style: inputStyle, placeholder: '添加想让大肥鱼偷偷查资料的兴趣主题（如：京都赏樱、某部新番）...', value: exploreInput, onChange: e => setExploreInput(e.target.value) }),
              h('button', { style: btnStyle(true), disabled: saving || !exploreInput.trim(), onClick: async () => { const r = await postApi('/exploration/add', { topic: exploreInput.trim() }, '添加探索主题'); if (r?.ok) setExploreInput(''); } }, '加入探索队列')
            ),
            ...(exp.items || []).map(it => h('div', { key: it.id, style: { padding: '7px 10px', marginBottom: 6, borderRadius: 9, background: theme.bg, border: '1px solid ' + theme.border, fontSize: 12 } },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 } },
                h('span', null, h('strong', null, it.topic), ' ', badge(it.status === 'queued' ? '待调研' : it.status === 'done' ? '已查好待聊' : '已分享', it.status === 'done' ? theme.ok : theme.sub)),
                h('button', { style: btnStyle(false, true), disabled: saving, onClick: () => postApi('/exploration/delete', { id: it.id }, '删除探索主题') }, '删')
              ),
              it.findings && h('div', { style: { color: theme.sub, marginTop: 4 } }, it.findings)
            )),
            !(exp.items || []).length && h('div', { style: { fontSize: 12, color: theme.sub } }, '暂无探索主题，可在上方手动添加或由记忆/纪念日自动种草。')
          )
        );
      };

      // ========== 模块 6：诊断与备份 ==========
      const renderCompactionPanel = () => {
        const comp = data?.compaction || {};
        const sessions = Array.isArray(comp.sessions) ? comp.sessions : [];
        const fmt = n => Number(n || 0).toLocaleString('zh-CN');
        const saveCompaction = () => postApi('/compaction/settings', {
          enabled: !!form.compEnabled,
          thresholdRatio: Math.max(0.03, Math.min(0.8, (Number(form.compThresholdPct) || 12) / 100)),
          retainTokens: Math.max(1000, Math.min(120000, Number(form.compRetainTokens) || 15000)),
          maxTokens: Math.max(500, Math.min(16384, Number(form.compMaxTokens) || 6000)),
        }, '保存压缩设置');
        return h('div', null,
          h('div', { style: cardStyle },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 } },
              h('strong', null, '上下文压缩'),
              badge(comp.engine === 'dafeiyu-clean-summary' ? '大肥鱼独立摘要器' : '未连接', theme.accent)
            ),
            h('div', { style: { fontSize: 12, color: theme.sub, lineHeight: 1.65, marginBottom: 10 } },
              '大肥鱼会话用独立的后台摘要器压缩旧历史：不带小鲸鱼人格、不复述旧工具、只输出客观交接摘要；其它 chat 会话仍走 DSH 原生压缩。自动压缩在每条消息发出前检查。'
            ),
            checkRow('启用自动上下文压缩', 'compEnabled', '超过触发阈值时，下一条消息前先压一次旧历史，再正常回复'),
            h('div', { style: gridCols('1fr 1fr 1fr') },
              field('触发阈值 · %', h('input', {
                style: inputStyle, type: 'number', min: 3, max: 80, step: 1,
                value: form.compThresholdPct,
                onChange: e => patchForm('compThresholdPct', e.target.value),
              }), '模型窗口百分比，1M 窗口下 12% ≈ 12 万 tokens'),
              field('保留最近 · tokens', h('input', {
                style: inputStyle, type: 'number', min: 1000, max: 120000, step: 1000,
                value: form.compRetainTokens,
                onChange: e => patchForm('compRetainTokens', e.target.value),
              }), '压完保留最近这么多上下文原文'),
              field('摘要上限 · tokens', h('input', {
                style: inputStyle, type: 'number', min: 500, max: 16384, step: 500,
                value: form.compMaxTokens,
                onChange: e => patchForm('compMaxTokens', e.target.value),
              }), '交接摘要最多输出多少 tokens')
            ),
            h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 4 } },
              h('button', { style: btnStyle(true), disabled: saving, onClick: saveCompaction }, '保存压缩设置'),
              h('span', { style: { fontSize: 11.5, color: theme.sub } },
                `当前：${form.compEnabled ? '自动开' : '自动关'} · 阈值 ${Math.round((Number(form.compThresholdPct) || 12) * 100) / 100}% · 保留 ${fmt(form.compRetainTokens)} · 摘要 ≤ ${fmt(form.compMaxTokens)}`
              )
            )
          ),
          h('div', { style: { marginTop: 12 } },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 4 } },
              h('strong', null, `已有大肥鱼会话的上下文状态 (${sessions.length})`),
              h('button', { style: btnStyle(false), disabled: saving, onClick: () => load() }, '刷新')
            ),
            !sessions.length && h('div', { style: { ...cardStyle, fontSize: 12.5, color: theme.sub } },
              '暂时没有大肥鱼会话记录。先在 QQ 发一条消息把它唤醒，再回来查看和手动压缩。'
            ),
            sessions.map(s => {
              const themeColor = s.tokens >= s.threshold_tokens ? theme.danger : (s.percent >= (s.threshold_percent || 12) * 0.75 ? theme.warn : theme.ok);
              const sizeMb = s.size_bytes > 0 ? (s.size_bytes >= 1048576 ? `${(s.size_bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(s.size_bytes / 1024))} KB`) : '';
              return h('div', { key: s.session_id, style: { ...cardStyle, marginBottom: 10 } },
                h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 } },
                  h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
                    h('strong', null, `${s.kind === 'group' ? '群聊' : '私聊'} · ${s.session_id}`),
                    badge(s.live !== false ? '运行中' : '休眠中 · 压缩时自动唤醒', s.live !== false ? theme.ok : theme.sub),
                    sizeMb && badge(`历史 ${sizeMb}`, theme.sub)
                  ),
                  h('button', { style: btnStyle(true), disabled: saving, onClick: () => postApi('/compaction/compact', { session_id: s.session_id }, '立即压缩上下文') }, '立即压缩')
                ),
                h('div', { style: { display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 12.5, marginBottom: 6, fontVariantNumeric: 'tabular-nums' } },
                  h('span', null, s.live !== false ? `当前 ${fmt(s.tokens)} tokens` : (s.tokens > 0 ? `最近记录约 ${fmt(s.tokens)} tokens` : '休眠待测算')),
                  h('span', { style: { color: theme.sub } }, `阈值 ${fmt(s.threshold_tokens)}（${s.threshold_percent}%）`),
                  h('span', { style: { color: theme.sub } }, `窗口 ${fmt(s.context_window)}（${s.percent}%）`),
                  s.live !== false && h('span', { style: { color: theme.sub } }, `已压缩 ${s.compactions || 0} 次`),
                  s.last_at ? h('span', { style: { color: theme.sub } }, `${s.live !== false ? '上次压缩' : '最近活跃'} ${new Date(s.last_at).toLocaleString('zh-CN')}`) : null
                ),
                progressBar(Math.min(100, s.percent), themeColor),
                s.last_error ? h('div', { style: { marginTop: 6, fontSize: 12, color: theme.danger } }, `上次压缩报错：${s.last_error}`) : null,
                s.last_summary ? h('div', {
                  style: { marginTop: 8, padding: '8px 10px', borderRadius: 8, background: theme.bg, border: '1px solid ' + theme.border, fontSize: 12, color: theme.sub, whiteSpace: 'pre-wrap', lineHeight: 1.55, maxHeight: 130, overflowY: 'auto' },
                }, `上次摘要：${s.last_summary}`) : null,
                h('div', { style: { marginTop: 6, fontSize: 11.5, color: theme.sub } },
                  '立即压缩会尽量精简上下文，仅保留最后一条与摘要；日常按阈值自动压缩即可。'
                )
              );
            }),
            h('div', { style: cardStyle },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 } },
                h('strong', null, `🌳 Lossless-Claw 无损 DAG 归档节点 (${dagNodes.length})`),
                h('div', { style: { display: 'flex', gap: 6, alignItems: 'center' } },
                  h('input', { style: { ...inputStyle, width: 160 }, placeholder: '按关键词反查原话...', value: dagQuery, onChange: e => setDagQuery(e.target.value) }),
                  h('button', { style: btnStyle(false), disabled: saving, onClick: () => loadDagNodes(dagQuery) }, '检索归档')
                )
              ),
              !dagNodes.length
                ? h('div', { style: { fontSize: 12, color: theme.sub } }, '暂无命中归档节点（触发上下文压缩后，旧对话会无损写入不可变 DAG，模型可随时用 memory_grep / memory_expand 钻取原文）。')
                : dagNodes.map(n => h('div', { key: n.nodeId || n.id, style: { padding: '8px 10px', marginBottom: 6, borderRadius: 9, background: theme.bg, border: '1px solid ' + theme.border, fontSize: 12 } },
                    h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 4 } },
                      badge(n.nodeId || n.id, theme.accent),
                      badge(`L${n.level ?? 0}`, theme.sub),
                      n.sessionId && h('span', { style: { fontFamily: 'monospace', fontSize: 11, color: theme.sub } }, n.sessionId)
                    ),
                    h('div', { style: { color: theme.text, lineHeight: 1.5 } }, n.summary || n.l0Summary || n.snippet || '')
                  ))
            )
          )
        );
      };

      const renderSystem = () => {
        if (curSub === 'audit') {
          const tiebaLinkOf = (row) => {
            let d = {}, r = {};
            try { if (row.detail_json) d = JSON.parse(row.detail_json); } catch {}
            try { if (row.receipt_json) r = JSON.parse(row.receipt_json); } catch {}
            const tid = String(row.thread_id || d.thread_id || r.thread_id || d.receipt?.thread_id || '').trim();
            const pid = String(row.post_id || d.post_id || r.post_id || d.receipt?.post_id || '').trim();
            const bar = String(row.bar || d.bar || '').trim();
            if (/^\d+$/.test(tid)) {
              const threadHref = `https://tieba.baidu.com/p/${tid}`;
              const hasPid = /^\d+$/.test(pid);
              const href = hasPid ? `${threadHref}?pid=${pid}&cid=0#${pid}` : threadHref;
              return { href, label: hasPid ? '直达楼层' : '直达帖子', threadHref: hasPid ? threadHref : '' };
            }
            if (bar) {
              return { href: `https://tieba.baidu.com/f?kw=${encodeURIComponent(bar)}`, label: `去${bar}吧`, threadHref: '' };
            }
            return null;
          };
          const linkEl = (link) => link && h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 5 } },
            h('a', {
              href: link.href, target: '_blank', rel: 'noopener noreferrer',
              style: { display: 'inline-flex', alignItems: 'center', padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 500, color: theme.accent, background: theme.soft, border: '1px solid ' + theme.border, textDecoration: 'none', whiteSpace: 'nowrap' },
            }, link.label),
            link.threadHref && h('a', {
              href: link.threadHref, target: '_blank', rel: 'noopener noreferrer',
              style: { display: 'inline-flex', alignItems: 'center', padding: '2px 7px', borderRadius: 999, fontSize: 11, color: theme.sub, background: theme.bg, border: '1px solid ' + theme.border, textDecoration: 'none', whiteSpace: 'nowrap' },
            }, '原帖')
          );

          const showQq = auditChannel === 'all' || auditChannel === 'qq';
          const showTieba = auditChannel === 'all' || auditChannel === 'tieba';
          const showBili = auditChannel === 'all' || auditChannel === 'bilibili';
          const qqProactive = (data?.proactive || []).slice(0, 15);
          const qqRecalls = (data?.recalls || []).slice(0, 15);
          const tbOutbox = (data?.tieba_outbox || []).slice(0, 25);
          const tbIdle = (data?.idle_activities || [])
            .filter(a => {
              const k = String(a.kind || '');
              return k === 'tieba_browse' || k === 'tieba_sign' || (k.startsWith('tieba_') && k !== 'tieba_inbox_reply' && k !== 'tieba_reply');
            })
            .slice(0, 25);
          const tbUnified = [
            ...tbOutbox.map(o => ({
              key: 'ob-' + o.id,
              at: Number(o.created_at) || 0,
              tag: o.kind === 'tieba.post' ? '发新帖' : '回帖发件',
              status: o.status,
              statusOk: o.status === 'confirmed',
              text: `${o.bar}吧 · ${(o.body || o.title || '').slice(0, 120)}`,
              link: tiebaLinkOf(o),
            })),
            ...tbIdle.map(a => ({
              key: 'id-' + a.id,
              at: Number(a.created_at) || 0,
              tag: a.kind === 'tieba_sign' ? '每日签到' : '逛吧读帖',
              status: '',
              statusOk: true,
              text: a.summary || '',
              link: tiebaLinkOf(a),
            })),
          ].sort((a, b) => b.at - a.at).slice(0, 30);

          const biliUnified = [
            ...(data?.bilibili_watched || []).map(w => ({
              key: 'bw-' + (w.bvid || w.id),
              at: Number(w.created_at || w.watched_at || 0),
              tag: w.source_mode ? `刷站 · ${w.source_mode}` : 'B站刷站',
              status: w.has_subtitles ? '已读字幕' : '',
              statusOk: true,
              text: `《${w.title || w.bvid}》${w.author ? ` · UP: ${w.author}` : ''}${w.summary ? ` — ${w.summary.slice(0, 110)}` : ''}`,
              href: w.bvid ? `https://www.bilibili.com/video/${w.bvid}` : '',
            })),
            ...(data?.bilibili_outbox || []).map(o => ({
              key: 'bo-' + o.id,
              at: Number(o.created_at || 0),
              tag: o.kind || 'B站互动',
              status: o.status || '',
              statusOk: o.status === 'confirmed',
              text: `${o.bvid ? `${o.bvid} · ` : ''}${(o.body || o.title || '').slice(0, 120)}${o.error ? `（失败：${o.error}）` : ''}`,
              href: o.bvid ? `https://www.bilibili.com/video/${o.bvid}` : '',
            })),
          ].sort((a, b) => b.at - a.at).slice(0, 30);

          return h('div', null,
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 14 } },
              h('div', { className: 'df-subtab-bar', style: { marginBottom: 0 } },
                [['all', '全渠道'], ['qq', 'QQ 活动'], ['tieba', '贴吧活动'], ['bilibili', 'B站活动']].map(([k, lbl]) =>
                  h('button', {
                    key: k,
                    className: 'df-subtab' + (auditChannel === k ? ' is-active' : ''),
                    onClick: () => setAuditChannel(k),
                  }, lbl)
                )
              ),
              h('div', { style: { fontSize: 12, color: theme.sub, fontVariantNumeric: 'tabular-nums' } },
                `QQ ${qqProactive.length + qqRecalls.length} · 贴吧 ${tbUnified.length} · B站 ${biliUnified.length}`
              )
            ),
            showQq && h('div', { style: cardStyle },
              h('strong', null, 'QQ 主动消息与撤回审计'),
              ...qqProactive.map(p => h('div', { key: 'p-' + p.id, style: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 6, padding: '8px 0', borderBottom: '1px solid ' + theme.border, fontSize: 12 } },
                h('div', { style: { flex: 1, minWidth: 180, lineHeight: 1.5 } },
                  badge('QQ 主动', theme.accent), ' ',
                  badge(p.kind || 'proactive'), ' ',
                  badge(p.status || 'sent', p.status === 'sent' ? theme.ok : theme.warn), ' ',
                  p.created_at && h('span', { style: { color: theme.sub, fontSize: 11 } }, fmtTime(p.created_at) + ' '),
                  (p.sent_text || p.reason || '').slice(0, 120)
                )
              )),
              ...qqRecalls.map(r => h('div', { key: 'r-' + r.id, style: { padding: '8px 0', borderBottom: '1px solid ' + theme.border, fontSize: 12, lineHeight: 1.5 } },
                badge('QQ 撤回', theme.warn), ' ',
                r.created_at && h('span', { style: { color: theme.sub, fontSize: 11 } }, fmtTime(r.created_at) + ' '),
                r.content_excerpt || '非文本'
              )),
              !(qqProactive.length + qqRecalls.length) && h('div', { style: { fontSize: 12, color: theme.sub, marginTop: 8 } }, '暂无 QQ 主动或撤回记录。')
            ),
            showTieba && h('div', { style: cardStyle },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 6 } },
                h('strong', null, `贴吧统一活动审计（发件 + 逛吧 + 签到 · ${tbUnified.length} 条）`),
                !tb.logged_in && badge('贴吧 Cookie 未通过核验 · 仅逛吧可读', theme.warn)
              ),
              ...tbUnified.map(item => h('div', { key: item.key, style: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 6, padding: '8px 0', borderBottom: '1px solid ' + theme.border, fontSize: 12 } },
                h('div', { style: { flex: 1, minWidth: 180, lineHeight: 1.5 } },
                  badge(item.tag, item.tag === '逛吧读帖' ? theme.accent : theme.ok), ' ',
                  item.status && badge(item.status, item.statusOk ? theme.ok : theme.warn), ' ',
                  h('span', { style: { color: theme.sub, fontSize: 11, fontVariantNumeric: 'tabular-nums' } }, fmtTime(item.at)), ' ',
                  item.text
                ),
                linkEl(item.link)
              )),
              !tbUnified.length && h('div', { style: { fontSize: 12, color: theme.sub, marginTop: 8 } }, '暂无贴吧活动记录。')
            ),
            showBili && h('div', { style: cardStyle },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 6 } },
                h('strong', null, `B站统一活动审计（刷站 + 互动发件 · ${biliUnified.length} 条）`),
                h('button', { style: btnStyle(false), onClick: () => jumpTo('community', 'bili_scroll') }, '查看每日日报 →')
              ),
              ...biliUnified.map(item => h('div', { key: item.key, style: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 6, padding: '8px 0', borderBottom: '1px solid ' + theme.border, fontSize: 12 } },
                h('div', { style: { flex: 1, minWidth: 180, lineHeight: 1.5 } },
                  badge(item.tag, '#ec4899'), ' ',
                  item.status && badge(item.status, item.statusOk ? theme.ok : theme.warn), ' ',
                  h('span', { style: { color: theme.sub, fontSize: 11, fontVariantNumeric: 'tabular-nums' } }, fmtTime(item.at)), ' ',
                  item.text
                ),
                item.href && h('a', {
                  href: item.href, target: '_blank', rel: 'noopener noreferrer',
                  style: { display: 'inline-flex', alignItems: 'center', padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 500, color: theme.accent, background: theme.soft, border: '1px solid ' + theme.border, textDecoration: 'none', whiteSpace: 'nowrap' },
                }, '看视频')
              )),
              !biliUnified.length && h('div', { style: { fontSize: 12, color: theme.sub, marginTop: 8 } }, '暂无 B站刷站或互动记录。')
            )
          );
        }
        if (curSub === 'context') return renderCompactionPanel();
        if (curSub === 'backup') {
          return h('div', { style: cardStyle },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 } },
              h('strong', null, 'SQLite 数据库自动与手动备份'),
              h('button', { style: btnStyle(true), disabled: saving, onClick: () => postApi('/backup/create', {}, '创建数据库备份') }, '立即备份')
            ),
            checkRow('启用每日自动备份', 'backupAutoEnabled'),
            ...(data?.backups || []).map(b => h('div', { key: b.filename, style: { display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px solid ' + theme.border, fontSize: 12 } },
              h('span', { style: { fontFamily: 'monospace' } }, b.filename),
              h('span', { style: { color: theme.sub } }, Math.max(1, Math.round(b.size / 1024)) + ' KB')
            ))
          );
        }
        const ledger = data?.token_ledger || { calls: 0, totalTokens: 0, cacheHitRate: 0, avgTtftMs: 0, buckets: {}, byModel: {} };
        const sumSource = data?.settings?.memory?.summary_source || 'custom';
        const learnSource = data?.settings?.learning?.summary_source || 'custom';
        const tele = data?.tier_telemetry || {};
        const cost = tele.cost_cny || { actualCny: 0, savedByCacheCny: 0, periodLabel: '平段' };
        const kvDrift = tele.kv_drift || { trackedSessions: 0, driftCount: 0, healthy: true, recentDrifts: [] };
        const circuit = tele.proactive_circuit || { open: false, remainingMs: 0, recentFailures: 0 };
        const sleepDebt = tele.sleep_debt || { debtHours: 0, napMinutesToday: 0, feeling: '' };
        return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 14 } },
          h('div', { className: 'df-stat-strip' },
            h('div', { className: 'df-stat-cell' }, h('div', { style: { fontSize: 11, color: theme.sub } }, '累计 Token（5桶去重）'), h('div', { style: { fontSize: 18, fontWeight: 700, marginTop: 2 } }, (ledger.totalTokens || 0).toLocaleString())),
            h('div', { className: 'df-stat-cell' }, h('div', { style: { fontSize: 11, color: theme.sub } }, 'Prompt Cache 命中率'), h('div', { style: { fontSize: 18, fontWeight: 700, marginTop: 2, color: (ledger.cacheHitRate || 0) >= 50 ? theme.ok : theme.text } }, (ledger.cacheHitRate || 0) + '%')),
            h('div', { className: 'df-stat-cell' },
              h('div', { style: { fontSize: 11, color: theme.sub } }, `估算费用 · ${cost.periodLabel || '平段'}`),
              h('div', { style: { fontSize: 18, fontWeight: 700, marginTop: 2 } }, `¥${Number(cost.actualCny || 0).toFixed(4)}`),
              h('div', { style: { fontSize: 11, color: theme.ok, marginTop: 1 } }, `缓存已省 ¥${Number(cost.savedByCacheCny || 0).toFixed(4)}`)
            ),
            h('div', { className: 'df-stat-cell' }, h('div', { style: { fontSize: 11, color: theme.sub } }, '平均 TTFT / 命中·输出·推理'), h('div', { style: { fontSize: 16, fontWeight: 700, marginTop: 2 } }, `${ledger.avgTtftMs || 0} ms`), h('div', { style: { fontSize: 11, color: theme.sub, marginTop: 1 } }, `${ledger.buckets?.cacheHit || 0} / ${ledger.buckets?.output || 0} / ${ledger.buckets?.reasoning || 0}`))
          ),
          // KV-Cache 前缀漂移哨兵 + 运行守卫态势
          h('div', { style: cardStyle },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, flexWrap: 'wrap', gap: 8 } },
              h('strong', null, 'KV-Cache 静态前缀漂移哨兵 & 运行守卫'),
              h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
                badge(`监测会话 ${kvDrift.trackedSessions || 0}`, theme.sub),
                badge(`识图去重缓存 ${tele.media_sense?.cached || 0}`, theme.accent),
                badge(circuit.open ? `QQ风控熔断(${Math.ceil((circuit.remainingMs || 0) / 60000)}m)` : 'QQ发信正常', circuit.open ? theme.danger : theme.ok),
                sleepDebt.feeling && badge(sleepDebt.feeling, theme.sub)
              )
            ),
            kvDrift.healthy
              ? h('div', { className: 'df-banner-ok' },
                  h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5 } },
                    h('span', { className: 'df-status-dot', style: { background: theme.ok } }),
                    h('span', null, '今日静态人格前缀 100% 字节恒定，未发生意外 KV-Cache 漂移。')
                  ),
                  badge('Healthy', theme.ok)
                )
              : h('div', { className: 'df-banner-warn' },
                  h('div', { style: { fontSize: 12.5, fontWeight: 600, marginBottom: 6 } }, `今日检测到 ${kvDrift.driftCount} 次静态前缀变化（通常由编辑人设或跨场景切换引起）：`),
                  ...(kvDrift.recentDrifts || []).slice(0, 5).map((d, idx) => h('div', { key: idx, style: { fontSize: 11.5, color: theme.sub, padding: '3px 0', fontFamily: 'monospace' } },
                    `${fmtTime(d.at)} · ${(d.sessionId || '').replace('dafeiyu-', '')} · L${d.diffLine} ${d.prevHash}→${d.nextHash} 「${d.diffPreview}」`
                  ))
                )
          ),
          h('div', { style: cardStyle },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, paddingBottom: 12, borderBottom: '1px solid ' + theme.border } },
              h('div', null,
                h('strong', null, '记忆总结模型来源（DSH 宿主路由）'),
                h('div', { style: { fontSize: 12, color: theme.sub, marginTop: 2 } }, '开启「DSH 宿主模型」可直接复用宿主模型做后台记忆提炼，免去重复填 API Key。')
              ),
              h('div', { className: 'df-theme-seg' },
                h('button', {
                  className: 'df-theme-btn' + (sumSource === 'host' ? ' is-active' : ''),
                  disabled: saving,
                  onClick: () => postApi('/settings', { memory: { ...(data?.settings?.memory || {}), summary_source: 'host' } }, '切换记忆总结为 DSH 宿主模型'),
                }, 'DSH 宿主模型'),
                h('button', {
                  className: 'df-theme-btn' + (sumSource !== 'host' ? ' is-active' : ''),
                  disabled: saving,
                  onClick: () => postApi('/settings', { memory: { ...(data?.settings?.memory || {}), summary_source: 'custom' } }, '切换记忆总结为自定义端点'),
                }, '自定义端点')
              )
            ),
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, paddingTop: 12 } },
              h('div', null,
                h('strong', null, '自学习引擎 v2 模型来源（DSH 宿主路由）'),
                h('div', { style: { fontSize: 12, color: theme.sub, marginTop: 2 } }, '让黑话挖掘与表达样本提炼同样复用 DSH 宿主模型。')
              ),
              h('div', { className: 'df-theme-seg' },
                h('button', {
                  className: 'df-theme-btn' + (learnSource === 'host' ? ' is-active' : ''),
                  disabled: saving,
                  onClick: () => postApi('/settings', { learning: { ...(data?.settings?.learning || {}), summary_source: 'host' } }, '切换自学习引擎为 DSH 宿主模型'),
                }, 'DSH 宿主模型'),
                h('button', {
                  className: 'df-theme-btn' + (learnSource !== 'host' ? ' is-active' : ''),
                  disabled: saving,
                  onClick: () => postApi('/settings', { learning: { ...(data?.settings?.learning || {}), summary_source: 'custom' } }, '切换自学习引擎为自定义端点'),
                }, '自定义端点')
              )
            ),
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, paddingTop: 12, marginTop: 12, borderTop: '1px solid ' + theme.border } },
              h('div', null,
                h('strong', null, '多模态视觉模型路由（识图 / 手机虚拟屏）'),
                h('div', { style: { fontSize: 12, color: theme.sub, marginTop: 2 } },
                  `入站识图：${form.visionModel || '复用手机视觉模型'} · 手机虚拟屏：${form.phoneVisionModel || '未配置'}`
                )
              ),
              h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
                h('button', { style: btnStyle(false), onClick: () => jumpTo('devices', 'perception') }, '识图配置 →'),
                h('button', { style: btnStyle(false), onClick: () => jumpTo('devices', 'phone') }, '手机 VLM →')
              )
            )
          ),
          // ☁️ Phase 2 & 3：统一云端 API 配置中心（Embedding / 情感 TTS / 视觉 VLM / 后台总结）
          (() => {
            const resolved = data?.cloud_resolved || {};
            const svcCard = (title, desc, resolvedInfo, enabledKey, providerKey, providerOpts, urlKey, keyKey, modelKey, voiceKey = null, placeholders = {}) => {
              const isCloud = resolvedInfo?.mode === 'cloud';
              return h('div', { style: { padding: 12, borderRadius: 12, background: theme.bg, border: '1px solid ' + theme.border } },
                h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginBottom: 6 } },
                  h('strong', { style: { fontSize: 13 } }, title),
                  badge(isCloud ? `☁️ 云端生效 (${resolvedInfo.provider || resolvedInfo.model})` : `🖥️ 本机兜底 (${resolvedInfo?.model || 'local'})`, isCloud ? theme.ok : theme.sub)
                ),
                h('div', { style: { fontSize: 11.5, color: theme.sub, marginBottom: 8 } }, desc),
                checkRow('启用云端 API（关闭或留空自动回退本机）', enabledKey),
                h('div', { style: gridCols(isMobile ? '1fr' : '1fr 1fr') },
                  field('Provider 类型', h('select', { style: inputStyle, value: form[providerKey], onChange: e => patchForm(providerKey, e.target.value) },
                    ...providerOpts.map(([v, l]) => h('option', { key: v, value: v }, l))
                  )),
                  field('Model 模型名', h('input', { style: inputStyle, value: form[modelKey], onChange: e => patchForm(modelKey, e.target.value), placeholder: placeholders.model || '例如 text-embedding-3-small' })),
                  field('API Base URL', h('input', { style: inputStyle, value: form[urlKey], onChange: e => patchForm(urlKey, e.target.value), placeholder: placeholders.url || 'https://api.example.com/v1' })),
                  field('API Key（*** 表示已加密留存）', h('input', { style: inputStyle, type: 'password', value: form[keyKey], onChange: e => patchForm(keyKey, e.target.value), placeholder: 'sk-...' })),
                  voiceKey && field('音色 Voice / Reference ID', h('input', { style: inputStyle, value: form[voiceKey], onChange: e => patchForm(voiceKey, e.target.value), placeholder: placeholders.voice || '音色 ID 或 reference_id' }))
                )
              );
            };
            return h('div', { style: cardStyle },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 } },
                h('div', null,
                  h('strong', null, '☁️ 统一云端 API 配置中心（Embedding / 情感 TTS / 视觉 VLM / 总结）'),
                  h('div', { style: { fontSize: 12, color: theme.sub, marginTop: 2 } }, '填好并开启后立即优先生效；关闭或未填 Key 自动无缝回退本机服务。修改后点击底部「保存设置」即热生效！')
                ),
                h('button', { style: btnStyle(true), disabled: saving, onClick: saveSettings }, '💾 保存全部 API 配置')
              ),
              h('div', { style: { ...gridCols(isMobile ? '1fr' : '1fr 1fr'), gap: 12 } },
                svcCard(
                  '🎙️ 云端多 Provider 情感 TTS',
                  '支持 IndexTTS 2.5（8维解耦情感）、Fish-Speech S2、CosyVoice 3、Qwen3-TTS；失败自动回退 Breeze / 本机 GPT-SoVITS',
                  resolved.tts, 'cloudTtsEnabled', 'cloudTtsProvider',
                  [
                    ['indextts', 'IndexTTS 2.5（8 维情感向量）'],
                    ['fish_speech', 'Fish-Speech S2（行内副语言）'],
                    ['cosyvoice3', 'CosyVoice 3（方言/指令）'],
                    ['qwen3_tts', 'Qwen3-TTS（极速流式）'],
                    ['openai_compat', 'OpenAI 兼容 /audio/speech'],
                  ],
                  'cloudTtsBaseUrl', 'cloudTtsApiKey', 'cloudTtsModel', 'cloudTtsVoice',
                  { url: 'https://api.fish.audio/v1 或自建地址', model: 'indextts-2.5 / speech-2 / cosyvoice-v3', voice: 'voice_id / reference_id' }
                ),
                svcCard(
                  '👁️ 云端视觉 VLM（识图 + 手机虚拟屏）',
                  '同时覆盖入站图片预打标（MediaSense）与手机虚拟屏子 Agent；回退本机 wb-proxy :3020',
                  resolved.vision, 'cloudVisEnabled', 'cloudVisProvider',
                  [['openai_compat', 'OpenAI 兼容 Vision']],
                  'cloudVisBaseUrl', 'cloudVisApiKey', 'cloudVisModel', null,
                  { url: 'https://api.openai.com/v1', model: 'qwen-vl-max / gemini-2.5-flash / gpt-4o-mini' }
                ),
                svcCard(
                  '🧲 云端向量 Embedding',
                  '用于五阶段记忆库、自学习引擎与语义检索；回退本机 bge-embed :11435',
                  resolved.embedding, 'cloudEmbEnabled', 'cloudEmbProvider',
                  [['openai_compat', 'OpenAI 兼容 Embeddings']],
                  'cloudEmbBaseUrl', 'cloudEmbApiKey', 'cloudEmbModel', null,
                  { url: 'https://api.siliconflow.cn/v1', model: 'BAAI/bge-m3' }
                ),
                svcCard(
                  '📝 云端后台总结 LLM',
                  '用于记忆提炼、夜间 Dreaming 与自学习挖掘；回退本机 summary_api 或宿主模型',
                  resolved.summary, 'cloudSumEnabled', 'cloudSumProvider',
                  [['openai_compat', 'OpenAI 兼容 Chat']],
                  'cloudSumBaseUrl', 'cloudSumApiKey', 'cloudSumModel', null,
                  { url: 'https://api.deepseek.com/v1', model: 'deepseek-chat' }
                )
              )
            );
          })(),
          // 🧠 Phase 2：语义复杂度分级路由 & 预算降级 + ⚡ Laya System-1 门控
          h('div', { style: gridCols(isMobile ? '1fr' : '1.4fr 1fr') },
            h('div', { style: cardStyle },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginBottom: 6 } },
                h('strong', null, '🧠 语义复杂度分级路由 & 每日软预算'),
                badge(Number(form.brainDailyBudgetCny || 0) > 0 ? `软预算 ¥${form.brainDailyBudgetCny}/日` : '不限预算', Number(form.brainDailyBudgetCny || 0) > 0 ? theme.accent : theme.sub)
              ),
              h('div', { style: { fontSize: 12, color: theme.sub, marginBottom: 10 } }, '0ms 按消息复杂度自动分流模型（留空则沿用宿主默认模型）；达到日预算 80% 时自动将 standard 降级至 simple。'),
              field('每日费用软预算（元，0 表示不限）', h('input', { style: { ...inputStyle, maxWidth: 200 }, type: 'number', min: 0, step: 0.5, value: form.brainDailyBudgetCny, onChange: e => patchForm('brainDailyBudgetCny', e.target.value) })),
              h('div', { style: gridCols('1fr 1fr') },
                field('Simple 轻闲聊 · Provider', h('input', { style: inputStyle, value: form.tierSimpleProvider, onChange: e => patchForm('tierSimpleProvider', e.target.value), placeholder: '如 deepseek / openai（留空默认）' })),
                field('Simple 轻闲聊 · Model', h('input', { style: inputStyle, value: form.tierSimpleModel, onChange: e => patchForm('tierSimpleModel', e.target.value), placeholder: '如 deepseek-chat / flash' })),
                field('Standard 标准 · Provider', h('input', { style: inputStyle, value: form.tierStandardProvider, onChange: e => patchForm('tierStandardProvider', e.target.value), placeholder: '留空默认' })),
                field('Standard 标准 · Model', h('input', { style: inputStyle, value: form.tierStandardModel, onChange: e => patchForm('tierStandardModel', e.target.value), placeholder: '留空默认' })),
                field('Complex 复杂推理 · Provider', h('input', { style: inputStyle, value: form.tierComplexProvider, onChange: e => patchForm('tierComplexProvider', e.target.value), placeholder: '留空默认' })),
                field('Complex 复杂推理 · Model', h('input', { style: inputStyle, value: form.tierComplexModel, onChange: e => patchForm('tierComplexModel', e.target.value), placeholder: '如 deepseek-reasoner / pro' })),
                field('Multimodal 多模态 · Provider', h('input', { style: inputStyle, value: form.tierMultimodalProvider, onChange: e => patchForm('tierMultimodalProvider', e.target.value), placeholder: '留空默认' })),
                field('Multimodal 多模态 · Model', h('input', { style: inputStyle, value: form.tierMultimodalModel, onChange: e => patchForm('tierMultimodalModel', e.target.value), placeholder: '留空默认' }))
              )
            ),
            h('div', { style: cardStyle },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginBottom: 8 } },
                h('strong', null, '⚡ Laya System-1 本地极速门控'),
                h('button', { style: btnStyle(false), disabled: saving, onClick: loadLayaHealth }, '🔍 探测 :11436')
              ),
              checkRow('启用 Laya System-1 门控', 'layaEnabled', '由本地 mmBERT INT8 ONNX 做低延迟群聊 4 路仲裁，服务离线自动 60s 熔断降级'),
              field('Laya 服务地址', h('input', { style: inputStyle, value: form.layaEndpoint, onChange: e => patchForm('layaEndpoint', e.target.value), placeholder: 'http://127.0.0.1:11436' })),
              field('CPU 推理超时（ms）', h('input', { style: inputStyle, type: 'number', min: 200, max: 5000, value: form.layaTimeoutMs, onChange: e => patchForm('layaTimeoutMs', e.target.value) })),
              layaHealth && h('div', { style: { marginTop: 8, padding: '8px 10px', borderRadius: 8, background: theme.bg, border: '1px solid ' + theme.border, fontSize: 12 } },
                layaHealth.online
                  ? h('span', { style: { color: theme.ok } }, `🟢 在线 (${layaHealth.latency_ms}ms) · 模型 ${layaHealth.detail?.model || 'laya-multilingual-int8'}`)
                  : h('span', { style: { color: theme.danger } }, `🔴 离线：${layaHealth.error || '不可达'}`)
              )
            )
          ),
          // 📊 Phase 2：OTel Span 全链路耗时瀑布流
          h('div', { style: cardStyle },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 } },
              h('strong', null, `📊 OTel Span 全链路耗时瀑布流 (最近 ${(tele.otel_traces || []).length} 轮)`),
              h('button', { style: btnStyle(false), disabled: saving, onClick: load }, '刷新链路')
            ),
            !(tele.otel_traces || []).length
              ? h('div', { style: { fontSize: 12, color: theme.sub } }, '暂无 OTel Trace 记录（下一次对话回合结束后将自动落库并展示各阶段毫秒级耗时）。')
              : (tele.otel_traces || []).slice(0, 8).map(tr => h('div', { key: tr.traceId, style: { padding: '8px 10px', marginBottom: 8, borderRadius: 9, background: theme.bg, border: '1px solid ' + theme.border, fontSize: 12 } },
                  h('div', { style: { display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6, marginBottom: 4 } },
                    h('span', null, h('strong', null, tr.rootName || 'turn'), ' ', h('span', { style: { fontFamily: 'monospace', fontSize: 11, color: theme.sub } }, tr.traceId)),
                    h('div', { style: { display: 'flex', gap: 6 } },
                      badge(`${tr.totalDurationMs || 0} ms`, theme.accent),
                      badge(tr.status === 'error' ? 'ERROR' : 'OK', tr.status === 'error' ? theme.danger : theme.ok)
                    )
                  ),
                  ...(tr.spans || []).map(sp => h('div', { key: sp.spanId, style: { display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: theme.sub, padding: '2px 0 2px 10px', borderLeft: '2px solid ' + theme.border } },
                    h('span', null, `${sp.name}${sp.attrs?.model ? ` (${sp.attrs.model})` : ''}${sp.attrs?.ttftMs ? ` · TTFT ${sp.attrs.ttftMs}ms` : ''}`),
                    h('span', { style: { fontFamily: 'monospace' } }, `${sp.durationMs || 0}ms`)
                  ))
                ))
          ),
          h('div', { style: cardStyle },
            h('strong', null, '最近模型回合诊断'),
            h('div', { style: { overflowX: 'auto', marginTop: 10 } },
              h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: 12 } },
                h('thead', null, h('tr', { style: { borderBottom: '1px solid ' + theme.border, color: theme.sub, textAlign: 'left' } },
                  h('th', { style: { padding: '6px 4px' } }, '会话'), h('th', { style: { padding: '6px 4px' } }, 'TTFT'), h('th', { style: { padding: '6px 4px' } }, '总耗时'), h('th', { style: { padding: '6px 4px' } }, '输入/输出'), h('th', { style: { padding: '6px 4px' } }, 'Cache')
                )),
                h('tbody', null, ...(data?.metrics || []).map(m => {
                  const pct = m.input_tokens > 0 ? Math.round((m.cached_tokens / m.input_tokens) * 100) : 0;
                  return h('tr', { key: m.id, style: { borderBottom: '1px solid ' + theme.border } },
                    h('td', { style: { padding: '6px 4px', fontFamily: 'monospace' } }, (m.session_id || '').replace('dafeiyu-', '')),
                    h('td', { style: { padding: '6px 4px' } }, m.ttft_ms + 'ms'),
                    h('td', { style: { padding: '6px 4px' } }, m.total_ms + 'ms'),
                    h('td', { style: { padding: '6px 4px' } }, `${m.input_tokens}/${m.output_tokens}`),
                    h('td', { style: { padding: '6px 4px', color: pct >= 50 ? theme.ok : theme.sub } }, pct + '%')
                  );
                }))
              )
            )
          )
        );
      };

      const renderBilibili = (sub = curSub) => {
        const bs = data?.bilibili_status || {};
        const watched = data?.bilibili_watched || [];
        const outbox = data?.bilibili_outbox || [];
        const startQr = async () => {
          setSaving(true);
          try {
            const res = await fetch(API + '/bilibili/login/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
            const json = await res.json();
            if (!res.ok || json.error) throw new Error(json.error || `HTTP ${res.status}`);
            setBiliQr(json);
            setMsg('已生成 B站二维码，请打开手机 B站 App 扫码确认~');
          } catch (err) {
            setMsg('生成 B站二维码失败：' + String(err.message || err));
          } finally { setSaving(false); }
        };
        const runBiliScroll = async (testComment) => {
          setSaving(true);
          try {
            const res = await fetch(API + '/bilibili/scroll', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                mode: biliTestKw.trim() ? 'keyword' : '',
                keyword: biliTestKw.trim(),
                test_comment: testComment,
                comment_mode: 'dry',
              }),
            });
            const json = await res.json();
            if (!res.ok || json.error) throw new Error(json.error || `HTTP ${res.status}`);
            setBiliLastResult(JSON.stringify(json.result || json, null, 2));
            setMsg(testComment ? 'B站刷站+评论 Dry-Run 完成！' : 'B站刷站预览完成！');
            await load();
            loadBiliDigest('');
          } catch (err) {
            setMsg('B站刷站测试失败：' + String(err.message || err));
          } finally { setSaving(false); }
        };

        if (sub === 'scroll' || sub === 'bili_scroll') {
          return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 14 } },
            h('div', { style: cardStyle },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 } },
                h('div', null,
                  h('strong', null, `每日 B站刷站日报${biliDigest.active_date ? ` · ${biliDigest.active_date}` : ''}`),
                  biliDigest.dir && h('div', { style: { fontSize: 11.5, color: theme.sub, marginTop: 2, fontFamily: 'monospace' } }, biliDigest.dir)
                ),
                h('button', { style: btnStyle(false), disabled: biliDigest.loading, onClick: () => loadBiliDigest(biliDigest.active_date || '') }, biliDigest.loading ? '加载中...' : '刷新日报')
              ),
              biliDigest.dates.length > 0 && h('div', { className: 'df-subtab-bar', style: { marginBottom: 10 } },
                biliDigest.dates.slice(0, 14).map(d => h('button', {
                  key: d,
                  className: 'df-subtab' + (biliDigest.active_date === d ? ' is-active' : ''),
                  style: { padding: '4px 10px', fontSize: 11.5, fontVariantNumeric: 'tabular-nums' },
                  onClick: () => loadBiliDigest(d),
                }, d))
              ),
              biliDigest.entries.length > 0
                ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } },
                    biliDigest.entries.map((en, idx) => h('div', {
                      key: idx,
                      style: { padding: '10px 12px', borderRadius: 10, background: theme.bg, border: '1px solid ' + theme.border, fontSize: 12.5, lineHeight: 1.6 },
                    },
                      h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' } },
                        h('a', { href: en.url, target: '_blank', rel: 'noreferrer', style: { fontWeight: 600, color: theme.accent, textDecoration: 'none' } }, `《${en.title}》`),
                        en.meta && h('span', { style: { fontSize: 11.5, color: theme.sub } }, en.meta)
                      ),
                      en.review && h('div', { style: { marginTop: 5, color: theme.text } }, h('strong', { style: { color: theme.sub, fontSize: 11.5 } }, '大肥鱼锐评：'), en.review),
                      en.why_watch && h('div', { style: { marginTop: 3, color: theme.sub, fontSize: 12 } }, h('strong', { style: { fontSize: 11.5 } }, '值不值得看：'), en.why_watch),
                      en.comment && h('div', { style: { marginTop: 3, color: theme.sub, fontSize: 12 } }, h('strong', { style: { fontSize: 11.5 } }, '拟发/已发评论：'), en.comment)
                    ))
                  )
                : h('div', { style: { fontSize: 12.5, color: theme.sub } },
                    biliDigest.loading ? '正在读取每日 B站日报...' : '还没有生成每日 B站日报，开启「生成每日 B站刷站 Markdown 日报」并刷一轮视频即可自动生成。'
                  )
            ),
            h('div', { style: cardStyle },
              h('div', { style: { fontWeight: 600, marginBottom: 8 } }, 'BiliScroll 刷站与评论测试（Dry-Run 预览，不真实发评）'),
              h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 } },
                h('input', {
                  style: { ...inputStyle, maxWidth: 260 },
                  placeholder: '可选：指定搜索关键词（留空按默认模式）',
                  value: biliTestKw,
                  onChange: e => setBiliTestKw(e.target.value),
                }),
                h('button', { style: btnStyle(true), disabled: saving, onClick: () => runBiliScroll(false) }, '📺 立即刷一轮B站'),
                h('button', { style: btnStyle(false), disabled: saving, onClick: () => runBiliScroll(true) }, '💬 刷站+评论预览(Dry-Run)'),
                h('button', { style: btnStyle(false), disabled: saving, onClick: () => postApi('/bilibili/inbox', {}, '拉取B站回复通知') }, '📬 检查回复/@通知'),
                h('button', { style: btnStyle(false), disabled: saving, onClick: () => postApi('/bilibili/dm/inbox', {}, '拉取B站私信') }, '💌 检查B站私信'),
                bs.backoff_active && h('button', { style: btnStyle(false), disabled: saving, onClick: () => postApi('/bilibili/clear-backoff', {}, '清除B站风控退避') }, '🧹 清除风控退避')
              ),
              h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10, paddingTop: 8, borderTop: '1px solid ' + theme.border } },
                h('input', { style: { ...inputStyle, width: 150 }, placeholder: '对方 B站 UID', value: biliDmUid, onChange: e => setBiliDmUid(e.target.value) }),
                h('input', { style: { ...inputStyle, flex: 1, minWidth: 180 }, placeholder: '测试发一条 B站私信内容…', value: biliDmBody, onChange: e => setBiliDmBody(e.target.value) }),
                h('button', { style: btnStyle(false), disabled: saving || !biliDmUid.trim() || !biliDmBody.trim(), onClick: () => postApi('/bilibili/dm/send', { recipient_uid: biliDmUid.trim(), body: biliDmBody.trim(), mode: 'dry' }, '私信 Dry-Run 预览') }, '🧪 私信预览'),
                h('button', { style: btnStyle(true), disabled: saving || !biliDmUid.trim() || !biliDmBody.trim(), onClick: () => postApi('/bilibili/dm/send', { recipient_uid: biliDmUid.trim(), body: biliDmBody.trim(), mode: 'go' }, '发送 B站私信') }, '💌 发送私信')
              ),
              biliLastResult && h('pre', {
                style: { margin: 0, padding: 10, borderRadius: 8, background: theme.bg, border: '1px solid ' + theme.border, fontSize: 12, maxHeight: 260, overflowY: 'auto', whiteSpace: 'pre-wrap' },
              }, biliLastResult)
            ),
            h('div', { style: cardStyle },
              h('div', { style: { fontWeight: 600, marginBottom: 8 } }, `🗂️ 最近看过的视频与日报足迹 (${watched.length})`),
              !watched.length
                ? h('div', { style: { fontSize: 12.5, color: theme.sub } }, '还没有 B站刷站记录，点上方按钮试刷一轮吧~')
                : watched.map(w => h('div', { key: w.bvid, style: { padding: '8px 0', borderBottom: '1px solid ' + theme.border, fontSize: 12.5 } },
                    h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
                      h('a', { href: `https://www.bilibili.com/video/${w.bvid}`, target: '_blank', rel: 'noreferrer', style: { fontWeight: 600, color: theme.accent } }, `《${w.title || w.bvid}》`),
                      h('span', { style: { color: theme.sub, fontSize: 11.5 } }, `UP: ${w.author || '-'} · ${w.source_mode || ''} · ${w.has_subtitles ? '已读字幕' : '无字幕'}`),
                      w.worth_sharing ? badge('值得分享') : null
                    ),
                    w.summary ? h('div', { style: { marginTop: 4, color: theme.text } }, w.summary) : null
                  ))
            ),
            h('div', { style: cardStyle },
              h('div', { style: { fontWeight: 600, marginBottom: 8 } }, `📤 B站发件回执 Outbox (${outbox.length})`),
              !outbox.length
                ? h('div', { style: { fontSize: 12.5, color: theme.sub } }, '暂无评论/点赞/投币/动态记录')
                : outbox.map(o => h('div', { key: o.id, style: { padding: '6px 0', borderBottom: '1px solid ' + theme.border, fontSize: 12 } },
                    badge(o.kind), ' ', badge(o.status), ' ',
                    o.bvid ? h('a', { href: `https://www.bilibili.com/video/${o.bvid}`, target: '_blank', rel: 'noreferrer', style: { color: theme.accent } }, o.bvid) : null,
                    ' ', h('span', null, o.body || o.title),
                    o.error ? h('div', { style: { color: theme.danger, fontSize: 11.5 } }, o.error) : null
                  ))
            )
          );
        }

        return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 14 } },
          h('div', { style: cardStyle },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 } },
              h('div', { style: { fontWeight: 600 } }, '🔐 B站账号登录（推荐手机 App 扫码）'),
              h('div', { style: { fontSize: 12, color: bs.logged_in ? theme.ok : theme.sub } },
                bs.logged_in
                  ? `已登录：${bs.account?.name || ''} (UID ${bs.account?.mid || ''} · Lv.${bs.account?.level || 0} · 硬币 ${bs.account?.coins ?? '-'})`
                  : '未登录（访客模式也可刷热门/排行榜/搜索，登录可刷个人推荐/AI字幕/评论互动）'
              )
            ),
            h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 } },
              h('button', { style: btnStyle(true), disabled: saving, onClick: startQr }, '📱 手机 B站扫码登录'),
              h('button', { style: btnStyle(false), disabled: saving, onClick: () => postApi('/bilibili/verify', {}, '校验B站登录态') }, '✅ 核验登录'),
              bs.configured && h('button', { style: btnStyle(false), disabled: saving, onClick: () => postApi('/bilibili/logout', {}, '退出B站登录') }, '🚪 退出登录')
            ),
            biliQr && biliQr.status !== 'confirmed' && h('div', { style: { padding: 12, borderRadius: 10, background: theme.bg, border: '1px solid ' + theme.border, marginBottom: 10, display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' } },
              biliQr.qr_data_url
                ? h('img', { src: biliQr.qr_data_url, alt: 'Bilibili QR', style: { width: 164, height: 164, borderRadius: 8, background: '#fff', padding: 4 } })
                : h('div', { style: { fontSize: 12, wordBreak: 'break-all' } }, biliQr.qr_url),
              h('div', { style: { fontSize: 12.5, lineHeight: 1.7 } },
                h('div', { style: { fontWeight: 600 } }, biliQr.status === 'scanned' ? '✅ 已扫码，请在手机上点确认' : (biliQr.status === 'expired' ? '⏰ 二维码已过期' : '📷 请打开手机 B站 App 扫一扫')),
                h('div', { style: { color: theme.sub } }, biliQr.message || '每 2.5 秒自动检测扫码状态…'),
                h('button', { style: { ...btnStyle(false), marginTop: 6 }, onClick: () => { setBiliQr(null); fetch(API + '/bilibili/login/cancel', { method: 'POST' }).catch(() => {}); } }, '取消扫码')
              )
            ),
            h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
              h('input', {
                style: { ...inputStyle, flex: 1, minWidth: 220 },
                type: 'password',
                placeholder: '备用：手动粘贴 Cookie（需含 SESSDATA=...; bili_jct=...）',
                value: biliCookieInput,
                onChange: e => setBiliCookieInput(e.target.value),
              }),
              h('button', {
                style: btnStyle(false),
                disabled: saving || !biliCookieInput.trim(),
                onClick: async () => {
                  await postApi('/bilibili/cookie', { cookie: biliCookieInput.trim() }, '保存B站Cookie');
                  setBiliCookieInput('');
                },
              }, '保存 Cookie')
            )
          ),
          h('div', { style: cardStyle },
            h('div', { style: { fontWeight: 600, marginBottom: 8 } }, 'B站渠道总开关与互动权限'),
            checkRow('启用 B站渠道与自动刷站总开关', 'biliEnabled', '关闭后停止 B站主动刷站、收件箱监听与互动写入'),
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', padding: '8px 10px', borderRadius: 10, background: theme.soft, marginBottom: 10 } },
              h('span', { style: { fontSize: 12, color: theme.sub } }, 'B站刷站来源、兴趣关键词、每日日报与写入限额已归类至「主动与调度 → 跨平台巡逛」。'),
              h('button', { style: btnStyle(false), onClick: () => jumpTo('proactive', 'community') }, '前往配置 →')
            ),
            h('div', { style: { fontWeight: 600, margin: '6px 0 6px', fontSize: 13 } }, '互动权限开关（默认全部关闭，按需开启）'),
            h('div', { style: gridCols('1fr 1fr') },
              checkRow('允许在视频下主动发评论', 'biliPermComment'),
              checkRow('允许评论/动态附带抽象梗图或大肥鱼表情包', 'biliPermImageReply'),
              checkRow('允许轮询 B站回复 / @ 通知收件箱', 'biliPermInbox'),
              checkRow('允许自动回复收件箱里的评论 / @ 通知', 'biliPermReply'),
              checkRow('允许给喜欢的视频点赞', 'biliPermLike'),
              checkRow('允许给优质视频投币（受每日上限保护）', 'biliPermCoin'),
              checkRow('允许发布 B站动态', 'biliPermDynamic'),
              checkRow('允许发送 / 回复 B站私信（DM）', 'biliPermDm'),
              checkRow('允许轮询 B站私信收件箱', 'biliPermDmMonitor')
            ),
            field('主人 B站 UID（认出主人并打通 QQ 统一记忆，自动放行私信）', h('input', {
              style: inputStyle, value: form.biliOwnerUid,
              onChange: e => patchForm('biliOwnerUid', e.target.value),
              placeholder: '填写主人的 B站数字 UID，例如：1140052510',
            })),
            h('div', { style: { display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: 10, marginTop: 6 } },
              field('私信收发范围', h('select', {
                style: inputStyle, value: form.biliDmScope, onChange: e => patchForm('biliDmScope', e.target.value),
              },
                h('option', { value: 'allowlist' }, '仅允许白名单 UID（推荐安全）'),
                h('option', { value: 'all' }, '全部私信会话')
              )),
              field('允许私信的 B站 UID 白名单（逗号分隔）', h('input', {
                style: inputStyle, value: form.biliDmAllowedUids,
                onChange: e => patchForm('biliDmAllowedUids', e.target.value),
                placeholder: '例如：12345678, 87654321',
              }))
            ),
            h('div', { style: { marginTop: 8, fontSize: 12, color: theme.sub, fontVariantNumeric: 'tabular-nums' } },
              `今日已刷 ${bs.daily_stats?.watched || 0} 条 · 已写入 ${bs.daily_stats?.writes || 0}/${bs.daily_limits?.write_daily || 10}`
            )
          )
        );
      };

      const renderCommunity = () => {
        if (curSub === 'tieba_test') return renderTieba('tieba_test');
        if (curSub === 'bili_config') return renderBilibili('bili_config');
        if (curSub === 'bili_scroll') return renderBilibili('bili_scroll');
        return renderTieba('tieba_config');
      };

      // ========== 独立模块：主动与调度（按平台归类整齐） ==========
      const renderProactive = () => {
        const rh = data?.owner_rhythm || null;
        const bs = data?.bilibili_status || {};
        const hbLogs = (data?.idle_activities || []).filter(a => a.kind === 'unified_heartbeat').slice(0, 8);

        if (curSub === 'qq') {
          return h('div', null,
            h('div', { style: cardStyle },
              h('strong', null, 'QQ 私聊主动关怀'),
              h('div', { style: { ...gridCols('1fr 1fr'), marginTop: 8 } },
                checkRow('自适应主人作息时机', 'rhythmAdaptEnabled'),
                checkRow('早安问候（贴合起床节奏）', 'morningEnabled'),
                checkRow('私聊睡前主动道晚安', 'goodnightEnabled'),
                checkRow('饭点分享', 'mealEnabled'),
                checkRow('重要日期与纪念日提醒', 'annivEnabled'),
                checkRow('未完话头跟进', 'followupEnabled'),
                checkRow('空闲主动搭话', 'idleChatEnabled')
              ),
              h('div', { style: { ...gridCols('1fr 1fr 1fr'), marginTop: 6 } },
                field('每日主动上限', h('input', { style: inputStyle, type: 'number', value: form.dailyLimit, onChange: e => patchForm('dailyLimit', e.target.value) })),
                field('最小间隔 · 分钟', h('input', { style: inputStyle, type: 'number', value: form.minInterval, onChange: e => patchForm('minInterval', e.target.value) })),
                field('空闲判定 · 分钟', h('input', { style: inputStyle, type: 'number', value: form.idleAfterMinutes, onChange: e => patchForm('idleAfterMinutes', e.target.value) })),
                field('晚间预留额度（18点前保护）', h('input', { style: inputStyle, type: 'number', min: 0, max: 2, value: form.eveningQuotaReserve, onChange: e => patchForm('eveningQuotaReserve', e.target.value) })),
                field('连续未回暂停空闲搭话', h('input', { style: inputStyle, type: 'number', min: 1, max: 5, value: form.maxUnansweredPrivate, onChange: e => patchForm('maxUnansweredPrivate', e.target.value) }))
              ),
              h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 } },
                h('button', { style: btnStyle(false), disabled: saving, onClick: () => postApi('/proactive/test', {}, '立即评估主动联系') }, '立即评估私聊主动')
              )
            ),
            h('div', { style: cardStyle },
              h('strong', null, 'QQ 群聊主动暖群与睡前晚安'),
              h('div', { style: { fontSize: 12, color: theme.sub, margin: '6px 0 8px', lineHeight: 1.5 } },
                '白名单群长时间安静无人说话时自然冒泡暖场；热闹时不抢话、上次暖群没人理就闭嘴、严格隔离私聊隐私。'
              ),
              h('div', { style: gridCols('1fr 1fr') },
                checkRow('启用白名单群冷场主动暖群', 'groupWarmEnabled'),
                checkRow('白名单活跃群睡前道晚安', 'groupGoodnightEnabled')
              ),
              h('div', { style: gridCols('1fr 1fr 1fr 1fr') },
                field('冷场触发 · 分钟', h('input', { style: inputStyle, type: 'number', min: 10, value: form.groupWarmIdleMinutes, onChange: e => patchForm('groupWarmIdleMinutes', e.target.value) })),
                field('同群冷却 · 分钟', h('input', { style: inputStyle, type: 'number', min: 15, value: form.groupWarmCooldownMinutes, onChange: e => patchForm('groupWarmCooldownMinutes', e.target.value) })),
                field('每群每日上限', h('input', { style: inputStyle, type: 'number', min: 1, max: 10, value: form.groupWarmDailyLimit, onChange: e => patchForm('groupWarmDailyLimit', e.target.value) })),
                field('无人接话停说次数', h('input', { style: inputStyle, type: 'number', min: 1, max: 5, value: form.groupWarmMaxUnanswered, onChange: e => patchForm('groupWarmMaxUnanswered', e.target.value) }))
              ),
              field('限定暖群群号', h('input', { style: inputStyle, placeholder: '留空 = 全部白名单群', value: form.groupWarmGroups, onChange: e => patchForm('groupWarmGroups', e.target.value) })),
              h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
                h('input', { style: { ...inputStyle, width: 150, flex: 'none' }, placeholder: '指定群号', value: warmTestGroupId, onChange: e => setWarmTestGroupId(e.target.value) }),
                h('button', { style: btnStyle(false), disabled: saving, onClick: () => postApi('/groups/warm-test', { group_id: warmTestGroupId.trim() }, '立即主动暖群测试') }, '立即暖群测试'),
                h('button', { style: btnStyle(false), disabled: saving, onClick: () => postApi('/groups/goodnight-test', {}, '测试白名单群睡前晚安') }, '测试群晚安')
              )
            )
          );
        }

        if (curSub === 'community') {
          return h('div', null,
            h('div', { style: cardStyle },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 } },
                h('strong', null, '贴吧自主巡逛与学习节奏'),
                h('div', { style: { display: 'flex', gap: 6, alignItems: 'center' } },
                  badge(form.tiebaEnabled ? '贴吧渠道已开' : '贴吧渠道已关', form.tiebaEnabled ? theme.ok : theme.sub),
                  h('button', { style: btnStyle(false), onClick: () => jumpTo('community', 'tieba_config') }, '账号与白名单 →')
                )
              ),
              h('div', { style: gridCols('1fr 1fr') },
                checkRow('空闲自己逛贴吧读帖学习（已读帖自动去重）', 'idleTiebaEnabled'),
                checkRow('逛吧见闻并入 QQ 空闲搭话备选话题', 'idleShareToOwner')
              ),
              h('div', { style: { ...gridCols('1fr 1fr 1fr'), marginTop: 8 } },
                field('主动发帖冷却 · 小时', h('input', { style: inputStyle, type: 'number', min: 2, max: 72, value: form.tiebaPostCooldownHours, onChange: e => patchForm('tiebaPostCooldownHours', e.target.value) })),
                field('每小时写上限', h('input', { style: inputStyle, type: 'number', value: form.tiebaHourlyLimit, onChange: e => patchForm('tiebaHourlyLimit', e.target.value) })),
                field('写入最小冷却 · 秒', h('input', { style: inputStyle, type: 'number', value: form.tiebaMinInterval, onChange: e => patchForm('tiebaMinInterval', e.target.value) }))
              ),
              advancedDrawer('多轨兼容间隔（仅关闭单轨时生效）', [],
                h('div', { style: gridCols('1fr 1fr') },
                  field('轨道 A · 读帖间隔 · 分钟', h('input', { style: inputStyle, type: 'number', min: 10, max: 240, value: form.tiebaBrowseInterval, onChange: e => patchForm('tiebaBrowseInterval', e.target.value) })),
                  field('轨道 B · 互动间隔 · 分钟', h('input', { style: inputStyle, type: 'number', min: 5, max: 240, value: form.tiebaInteractInterval, onChange: e => patchForm('tiebaInteractInterval', e.target.value) }))
                )
              )
            ),
            h('div', { style: cardStyle },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 } },
                h('strong', null, 'B站自主刷站、日报与写入限额'),
                h('div', { style: { display: 'flex', gap: 6, alignItems: 'center' } },
                  badge(form.biliEnabled ? 'B站渠道已开' : 'B站渠道已关', form.biliEnabled ? theme.ok : theme.sub),
                  h('button', { style: btnStyle(false), onClick: () => jumpTo('community', 'bili_config') }, '登录与互动权限 →')
                )
              ),
              h('div', { style: { ...gridCols('1fr 1fr'), marginTop: 4 } },
                field('默认刷站来源', h('select', {
                  style: inputStyle, value: form.biliFeedMode, onChange: e => patchForm('biliFeedMode', e.target.value),
                },
                  h('option', { value: 'popular' }, '综合热门（免登录可用）'),
                  h('option', { value: 'ranking' }, '全站排行榜（免登录可用）'),
                  h('option', { value: 'recommend' }, '首页个性化推荐（需登录）'),
                  h('option', { value: 'following' }, '关注 UP 主动态（需登录）'),
                  h('option', { value: 'keyword' }, '按兴趣关键词搜索（BiliScroll 模式）')
                )),
                field('刷站间隔 · 分钟（多轨兼容）', h('input', {
                  style: inputStyle, type: 'number', min: 15, max: 720, value: form.biliScrollInterval,
                  onChange: e => patchForm('biliScrollInterval', e.target.value),
                }))
              ),
              field('兴趣关键词（逗号分隔，用于关键词模式刷站）', h('input', {
                style: inputStyle, value: form.biliKeywords, onChange: e => patchForm('biliKeywords', e.target.value),
                placeholder: 'DeepSeek, AI, 整活, 猫meme',
              })),
              h('div', { style: gridCols('1fr 1fr') },
                checkRow('生成每日 B站刷站 Markdown 日报 (workspace/bili-digest/)', 'biliDigestEnabled'),
                checkRow('从视频字幕与高赞热评提炼新梗/思维进学习引擎 v2', 'biliAutoLearn')
              ),
              h('div', { style: gridCols('1fr 1fr') },
                field('每日最多写入次数（评论/赞/动态）', h('input', {
                  style: inputStyle, type: 'number', min: 1, max: 50, value: form.biliWriteDaily,
                  onChange: e => patchForm('biliWriteDaily', e.target.value),
                })),
                field('每日最多投币数', h('input', {
                  style: inputStyle, type: 'number', min: 0, max: 5, value: form.biliCoinDaily,
                  onChange: e => patchForm('biliCoinDaily', e.target.value),
                }))
              ),
              h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 8 } },
                h('button', { style: btnStyle(false), disabled: saving, onClick: () => postApi('/bilibili/scroll', { test_comment: true, comment_mode: 'dry' }, 'B站自主刷站预览') }, '立即刷 1 个视频（预览）'),
                h('span', { style: { fontSize: 12, color: theme.sub, fontVariantNumeric: 'tabular-nums' } }, `今日已刷 ${bs.daily_stats?.watched || 0} 条 · 写入 ${bs.daily_stats?.writes || 0}/${bs.daily_limits?.write_daily || 10}`)
              )
            )
          );
        }

        // 默认 sub = heartbeat：总控与单轨自主意识唤醒
        return h('div', null,
          rh && h('div', { style: cardStyle },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
              h('strong', null, '主人作息画像（近 14 天自动学习）'),
              badge(rh.has_enough_data ? `已采样 ${rh.sample_days} 天 · ${rh.sample_messages} 条` : `样本积累中 (${rh.sample_days} 天)`, rh.has_enough_data ? theme.ok : theme.warn)
            ),
            h('div', { style: { ...gridCols('repeat(auto-fit, minmax(150px, 1fr))'), marginTop: 10 } },
              h('div', { style: { fontSize: 12.5 } }, h('div', { style: { color: theme.sub, fontSize: 11.5 } }, '习惯上线 / 早安窗口'), h('strong', null, rh.typical_wake_text || '-'), h('div', { style: { color: theme.sub, fontSize: 11.5 } }, rh.morning_window ? `${rh.morning_window.start_text} ~ ${rh.morning_window.end_text}` : '')),
              h('div', { style: { fontSize: 12.5 } }, h('div', { style: { color: theme.sub, fontSize: 11.5 } }, '习惯睡前 / 晚安窗口'), h('strong', null, rh.typical_sleep_text || '-'), h('div', { style: { color: theme.sub, fontSize: 11.5 } }, rh.goodnight_window ? `${rh.goodnight_window.start_text} ~ ${rh.goodnight_window.end_text}` : '')),
              h('div', { style: { fontSize: 12.5 } }, h('div', { style: { color: theme.sub, fontSize: 11.5 } }, '活跃高峰小时'), h('strong', null, (rh.peak_hours || []).length ? rh.peak_hours.map(hr => `${String(hr).padStart(2, '0')}点`).join(' · ') : '暂无'))
            )
          ),
          h('div', { style: cardStyle },
            h('strong', null, '单轨自主意识总控（极省 Token）'),
            h('div', { style: { fontSize: 12, color: theme.sub, margin: '6px 0 10px', lineHeight: 1.6 } },
              '开启单轨后，QQ 主动/暖群、贴吧巡逛、B站刷站合并为唯一心跳：每隔设定时间唤醒一次，由大肥鱼结合精力、时间与近期动态自由决定做 1 件还是多件事（全干或摸鱼休息都由她定）。若贴吧/B站登录过期碰壁会自动转 QQ 私聊提醒主人扫码。'
            ),
            h('div', { style: gridCols('1fr 1fr') },
              checkRow('启用主动引擎总开关', 'proactiveEnabled'),
              checkRow('启用单轨自主意识唤醒（推荐省 Token）', 'unifiedHeartbeatEnabled')
            ),
            h('div', { style: { ...gridCols('1fr 1fr'), marginTop: 6 } },
              field('单轨自主唤醒间隔 · 分钟（自动附带 ±12% 抖动）', h('input', {
                style: inputStyle, type: 'number', min: 15, max: 360,
                value: form.heartbeatIntervalMinutes,
                onChange: e => patchForm('heartbeatIntervalMinutes', e.target.value),
              }))
            ),
            advancedDrawer('高级自主意识与空闲引擎', [
              'purposeEngineEnabled', 'idleEnabled', 'idleLearnEnabled',
            ],
              h('div', { style: gridCols('1fr 1fr') },
                checkRow('目的引擎（6 维驱动与话题冷却）', 'purposeEngineEnabled', '管理冷启动缓冲、同类话题 6 小时冷却与未回换题驱动'),
                checkRow('空闲自主活动总开关', 'idleEnabled', '允许长时间安静后自主找话题、逛贴吧或整理见闻'),
                checkRow('空闲自动学习提炼', 'idleLearnEnabled', '空闲巡逛贴吧或动态时顺手提炼热梗与表达习惯')
              )
            ),
            h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 } },
              h('button', { style: btnStyle(true), disabled: saving, onClick: () => postApi('/proactive/heartbeat', {}, '立即自主唤醒一次') }, '立即自主唤醒一次'),
              h('button', { style: btnStyle(false), onClick: () => setCurSub('qq') }, 'QQ 主动 →'),
              h('button', { style: btnStyle(false), onClick: () => setCurSub('community') }, '跨平台巡逛 →'),
              h('button', { style: btnStyle(false), onClick: () => jumpTo('devices', 'perception') }, '天气预警与探索 →')
            )
          ),
          h('div', { style: cardStyle },
            h('strong', null, '最近单轨自主决策记录'),
            hbLogs.length
              ? hbLogs.map((a, idx) => h('div', {
                  key: a.id || idx,
                  style: { padding: '8px 0', borderBottom: '1px solid ' + theme.border, fontSize: 12.5, display: 'flex', justifyContent: 'space-between', gap: 8 },
                },
                  h('span', null, a.summary || '-'),
                  h('span', { style: { color: theme.sub, fontSize: 11.5, whiteSpace: 'nowrap' } }, fmtTime(a.created_at))
                ))
              : h('div', { style: { fontSize: 12, color: theme.sub, marginTop: 6 } }, '暂无单轨唤醒决策记录，点上方「立即自主唤醒一次」或等待下次心跳即可看到。')
          )
        );
      };

      const renderBody = () => {
        if (mod === 'home') return renderHome();
        if (mod === 'persona') return renderPersona();
        if (mod === 'memory') return renderMemory();
        if (mod === 'proactive') return renderProactive();
        if (mod === 'qq') return renderQq();
        if (mod === 'community') return renderCommunity();
        if (mod === 'stickers') return renderStickers();
        if (mod === 'devices') return renderDevices();
        return renderSystem();
      };

      const dirtyCount = React.useMemo(() => {
        if (!savedForm) return 0;
        let diff = 0;
        for (const k of Object.keys(savedForm)) {
          const a = form[k];
          const b = savedForm[k];
          if (Array.isArray(a) || Array.isArray(b)) {
            if (JSON.stringify(a || []) !== JSON.stringify(b || [])) diff++;
          } else if (typeof b === 'boolean') {
            if (Boolean(a) !== b) diff++;
          } else if (String(a ?? '') !== String(b ?? '')) {
            diff++;
          }
        }
        return diff;
      }, [form, savedForm]);

      const saveSettingsRef = React.useRef(saveSettings);
      saveSettingsRef.current = saveSettings;
      React.useEffect(() => {
        const onSaveKey = (e) => {
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
            if (dirtyCount > 0 && !saving) {
              e.preventDefault();
              saveSettingsRef.current();
            }
          }
        };
        window.addEventListener('keydown', onSaveKey);
        return () => window.removeEventListener('keydown', onSaveKey);
      }, [dirtyCount, saving]);

      const curModule = MODULES.find(m => m.id === mod) || MODULES[0];
      const cardInfo = data?.character_cards || null;
      const cardList = Array.isArray(cardInfo?.profiles) ? cardInfo.profiles : [];
      const cardTemplates = Array.isArray(cardInfo?.templates) ? cardInfo.templates : [];
      const sceneRouting = cardInfo?.scene_routing || {
        enabled: false,
        qq_private: 'default',
        qq_group: 'default',
        wechat: 'default',
        tieba: 'default',
        bilibili: 'default',
      };
      const SCENE_LABELS = {
        qq_private: 'QQ 私聊',
        qq_group: 'QQ 群聊',
        wechat: '微信',
        tieba: '贴吧',
        bilibili: 'B站',
      };
      const activeCard = cardInfo?.active_profile || cardList.find(c => c.active) || {
        id: 'default',
        name: data?.settings?.role_name || '大肥鱼',
        avatar_emoji: '🐳',
        tagline: '原版陪伴角色卡',
        is_default: true,
      };

      const updateSceneRouting = async (patch) => {
        if (cardSwitching) return;
        setCardSwitching(true);
        try {
          const res = await fetch(API + '/character-cards/routing', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(patch),
          });
          const json = await res.json();
          if (!json.ok) throw new Error(json.error || '更新场景分流失败');
          await load();
          setMsg(json.scene_routing?.enabled ? '已启用场景分流：各渠道将由指定角色卡独立处理' : '已关闭场景分流：全部渠道统一使用当前激活角色卡');
        } catch (err) {
          setMsg('更新场景分流失败：' + String(err?.message || err));
        } finally {
          setCardSwitching(false);
        }
      };

      const resetCardLocalCaches = () => {
        setMemPageState({ items: null, total: 0, page: 1, totalPages: 1, counts: null, loading: false });
        setStickerGallery({ items: null, total: 0, page: 1, mode: 'browse', loading: false });
        setMemeGallery({ items: null, stats: null, loading: false });
        setBiliDigest({ dates: [], active_date: '', dir: '', entries: [], content: '', loading: false });
        setTtsPreviewUrl('');
        setTtsTestInfo('');
        setCardRevision(v => v + 1);
      };

      const switchCharacterCard = async (targetId) => {
        if (!targetId || targetId === activeCard.id || cardSwitching) {
          setCardMenuOpen(false);
          return;
        }
        if (dirtyCount > 0 && !window.confirm(`当前角色卡有 ${dirtyCount} 项未保存修改，切换角色卡将放弃这些修改，确定切换吗？`)) {
          return;
        }
        setCardSwitching(true);
        setCardMenuOpen(false);
        setMsg('正在切换角色卡与独立记忆库...');
        try {
          const res = await fetch(API + '/character-cards/switch', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: targetId }),
          });
          const json = await res.json();
          if (!json.ok) throw new Error(json.error || '切换失败');
          resetCardLocalCaches();
          await load();
          setMsg(`已全局切换至角色卡「${json.active_profile?.name || targetId}」（设置、记忆、会话已隔离加载）`);
        } catch (err) {
          setMsg('切换角色卡失败：' + String(err?.message || err));
        } finally {
          setCardSwitching(false);
        }
      };

      const openCreateCardModal = (tplId = 'evil_otto') => {
        const tpl = cardTemplates.find(t => t.id === tplId) || cardTemplates[0] || {};
        setCardEditId('');
        setCardDraft({
          name: tplId === 'evil_otto' ? '邪恶电棍鱼' : tplId === 'evil_sun' ? '邪恶嘴硬鱼' : '',
          avatar_emoji: tpl.avatar_emoji || '🎭',
          tagline: tpl.tagline || '',
          mode: 'fresh',
          template_id: tplId,
          inherit_connections: true,
          copy_media_assets: true,
          switch_now: true,
          breeze_voice_id: '',
          breeze_default_instructions: tpl.breeze_default_instructions || '',
          persona: '',
        });
        setCardMenuOpen(false);
        setCardModalMode('create');
      };

      const openEditCardModal = (card) => {
        setCardEditId(card.id);
        setCardDraft(prev => ({
          ...prev,
          name: card.name || '',
          avatar_emoji: card.avatar_emoji || '🎭',
          tagline: card.tagline || '',
        }));
        setCardMenuOpen(false);
        setCardModalMode('edit');
      };

      const submitCardModal = async () => {
        const nm = String(cardDraft.name || '').trim();
        if (!nm) { setMsg('请先填写角色卡名称'); return; }
        setCardSwitching(true);
        try {
          if (cardModalMode === 'create') {
            const res = await fetch(API + '/character-cards/create', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(cardDraft),
            });
            const json = await res.json();
            if (!json.ok) throw new Error(json.error || '创建失败');
            setCardModalMode('');
            if (json.switched) resetCardLocalCaches();
            await load();
            setMsg(`角色卡「${json.created?.name || nm}」已创建${json.switched ? '并全局切换生效' : ''}`);
          } else if (cardModalMode === 'edit' && cardEditId) {
            const res = await fetch(API + '/character-cards/update', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                id: cardEditId,
                name: nm,
                avatar_emoji: cardDraft.avatar_emoji,
                tagline: cardDraft.tagline,
                sync_role_name: true,
              }),
            });
            const json = await res.json();
            if (!json.ok) throw new Error(json.error || '更新失败');
            setCardModalMode('');
            await load();
            setMsg(`角色卡「${nm}」信息已更新`);
          }
        } catch (err) {
          setMsg('角色卡操作失败：' + String(err?.message || err));
        } finally {
          setCardSwitching(false);
        }
      };

      const deleteCharacterCard = async (card) => {
        if (!card || card.is_default || cardSwitching) return;
        if (!window.confirm(`确定删除角色卡「${card.name}」吗？\n它的独立数据目录会安全归档到 profiles/.trash，不会影响默认大肥鱼角色卡。`)) {
          return;
        }
        setCardSwitching(true);
        setCardMenuOpen(false);
        try {
          const res = await fetch(API + '/character-cards/delete', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: card.id }),
          });
          const json = await res.json();
          if (!json.ok) throw new Error(json.error || '删除失败');
          if (json.switched_to_default) resetCardLocalCaches();
          await load();
          setMsg(`已删除角色卡「${card.name}」${json.switched_to_default ? '，并自动切回默认角色卡' : ''}`);
        } catch (err) {
          setMsg('删除角色卡失败：' + String(err?.message || err));
        } finally {
          setCardSwitching(false);
        }
      };
      const filteredSearch = SEARCH_ENTRIES.filter(it => {
        const q = searchQuery.trim().toLowerCase();
        return !q || it.keywords.toLowerCase().includes(q);
      });

      const cssVars = {
        '--df-bg': theme.bg,
        '--df-mesh': theme.mesh,
        '--df-nav': theme.nav,
        '--df-panel': theme.panel,
        '--df-panel-strong': theme.panelStrong,
        '--df-input-bg': theme.inputBg,
        '--df-border': theme.border,
        '--df-border-strong': theme.borderStrong,
        '--df-highlight': theme.highlight,
        '--df-text': theme.text,
        '--df-sub': theme.sub,
        '--df-accent': theme.accent,
        '--df-soft': theme.soft,
        '--df-ring': theme.ring,
        '--df-ok': theme.ok,
        '--df-warn': theme.warn,
        '--df-danger': theme.danger,
      };

      const statusDot = (ok) => h('span', {
        style: {
          display: 'inline-block', width: 6, height: 6, borderRadius: 999,
          background: ok ? theme.ok : theme.sub,
          boxShadow: ok ? '0 0 8px ' + theme.ok : 'none',
        },
      });

      return h('div', {
        className: 'df-house',
        style: {
          ...cssVars,
          borderRadius: isMobile ? 0 : 20,
          border: isMobile ? 'none' : '1px solid ' + theme.border,
          boxShadow: isMobile ? 'none' : theme.shadow,
          overflow: 'hidden',
          minHeight: isMobile ? '100%' : 680,
          display: 'flex',
          flexDirection: 'column',
          boxSizing: 'border-box',
          width: '100%',
        },
      },
        h('style', null, GLASS_CSS),

        // 顶部极简毛玻璃状态栏
        h('div', {
          className: 'df-topbar',
          style: {
            display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10,
            padding: isMobile ? '10px 14px' : '12px 20px',
          },
        },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' } },
            // 界面最顶层：全局角色卡切换器（绑定全部设置、音色、记忆与会话）
            h('div', { className: 'df-card-wrap', ref: cardWrapRef },
              h('button', {
                type: 'button',
                className: 'df-card-trigger',
                disabled: cardSwitching,
                'aria-haspopup': 'menu',
                'aria-expanded': cardMenuOpen,
                title: '全局切换或新建角色卡（所有设置与记忆均按角色卡独立隔离）',
                onClick: () => setCardMenuOpen(v => !v),
              },
                h('span', { className: 'df-card-avatar', 'aria-hidden': 'true' }, activeCard.avatar_emoji || '🐳'),
                h('span', { style: { maxWidth: isMobile ? 120 : 180, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
                  cardSwitching ? '切换中...' : (activeCard.name || data?.settings?.role_name || '大肥鱼')
                ),
                sceneRouting.enabled
                  ? h('span', { className: 'df-card-count', title: '已开启场景分流（各渠道按指定角色卡并行运行）' }, '分流')
                  : (cardList.length > 1 && h('span', { className: 'df-card-count' }, `${cardList.length}卡`)),
                h('span', { className: 'df-card-chevron', 'aria-hidden': 'true' }, '▾')
              ),
              cardMenuOpen && h('div', { className: 'df-card-popover', role: 'menu', 'aria-label': '全局角色卡列表' },
                h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '2px 4px 8px', borderBottom: '1px solid ' + theme.border, marginBottom: 8 } },
                  h('div', null,
                    h('div', { style: { fontSize: 12.5, fontWeight: 600, color: theme.text } }, '全局角色卡'),
                    h('div', { style: { fontSize: 11, color: theme.sub, marginTop: 1 } },
                      sceneRouting.enabled ? '点击角色卡切换面板查看与编辑（各渠道按下方分流运行）' : '设置 · 音色 · 记忆 · 会话全部按卡隔离'
                    )
                  ),
                  h('button', {
                    type: 'button',
                    style: { ...btnStyle(true), minHeight: 28, padding: '4px 10px', fontSize: 11.5, borderRadius: 9 },
                    onClick: () => openCreateCardModal('evil_otto'),
                  }, '+ 新建角色卡')
                ),
                h('div', { style: { maxHeight: 240, overflowY: 'auto' } },
                  (cardList.length ? cardList : [activeCard]).map(card => {
                    const isCur = card.id === activeCard.id;
                    const st = card.stats || {};
                    const metaParts = [];
                    if (typeof st.memory_count === 'number') metaParts.push(`记忆 ${st.memory_count}`);
                    if (typeof st.diary_count === 'number') metaParts.push(`日记 ${st.diary_count}`);
                    metaParts.push(st.voice_id ? '🎙️ 专属音色' : (card.is_default ? '🎙️ 默认声线' : '🎙️ 未填音色'));
                    const ownedNames = Array.isArray(card.owned_scenes) && card.owned_scenes.length
                      ? card.owned_scenes.map(s => SCENE_LABELS[s] || s).join(' · ')
                      : '';
                    return h('div', { key: card.id, className: 'df-card-item' + (isCur ? ' is-active' : ''), role: 'menuitem' },
                      h('button', {
                        type: 'button',
                        className: 'df-card-item-main',
                        disabled: cardSwitching,
                        onClick: () => switchCharacterCard(card.id),
                      },
                        h('span', { className: 'df-card-item-avatar', 'aria-hidden': 'true' }, card.avatar_emoji || '🎭'),
                        h('span', { style: { flex: 1, minWidth: 0 } },
                          h('span', { style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
                            h('strong', { style: { fontSize: 13, color: theme.text } }, card.name),
                            isCur && h('span', { style: { fontSize: 10, fontWeight: 600, padding: '1px 6px', borderRadius: 999, background: theme.accent, color: '#fff' } }, sceneRouting.enabled ? '查看中' : '当前')
                          ),
                          card.tagline && h('div', { style: { fontSize: 11.5, color: theme.sub, marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, card.tagline),
                          h('div', { style: { fontSize: 10.5, color: theme.sub, marginTop: 4, fontVariantNumeric: 'tabular-nums', opacity: 0.9 } }, metaParts.join(' · ')),
                          sceneRouting.enabled && h('div', { style: { fontSize: 10.5, color: ownedNames ? theme.accent : theme.sub, marginTop: 3, fontWeight: ownedNames ? 600 : 400 } },
                            ownedNames ? `负责：${ownedNames}` : '当前未分配渠道'
                          )
                        )
                      ),
                      h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4, flexShrink: 0 } },
                        h('button', {
                          type: 'button',
                          className: 'df-card-mini-btn',
                          title: '编辑角色卡名称与简介',
                          onClick: (e) => { e.stopPropagation(); openEditCardModal(card); },
                        }, '编辑'),
                        !card.is_default && h('button', {
                          type: 'button',
                          className: 'df-card-mini-btn is-danger',
                          title: '删除该角色卡',
                          onClick: (e) => { e.stopPropagation(); deleteCharacterCard(card); },
                        }, '删除')
                      )
                    );
                  })
                ),
                cardList.length >= 2 && h('div', {
                  style: {
                    marginTop: 8, paddingTop: 10, borderTop: '1px solid ' + theme.border,
                  },
                },
                  h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: sceneRouting.enabled ? 8 : 0 } },
                    h('label', { style: { display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 12, fontWeight: 600, color: theme.text, cursor: 'pointer' } },
                      h('input', {
                        type: 'checkbox',
                        checked: !!sceneRouting.enabled,
                        disabled: cardSwitching,
                        onChange: e => updateSceneRouting({ enabled: e.target.checked }),
                      }),
                      '按场景分流（多卡并行）'
                    ),
                    (() => {
                      const altCard = cardList.find(c => !c.is_default);
                      if (!altCard) return null;
                      return h('button', {
                        type: 'button',
                        className: 'df-card-mini-btn',
                        disabled: cardSwitching,
                        title: `QQ私聊用原版，其余渠道全部用「${altCard.name}」`,
                        onClick: () => updateSceneRouting({
                          enabled: true,
                          qq_private: 'default',
                          qq_group: altCard.id,
                          wechat: altCard.id,
                          tieba: altCard.id,
                          bilibili: altCard.id,
                        }),
                      }, '私聊原版 · 其余邪恶');
                    })()
                  ),
                  sceneRouting.enabled && h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6, padding: '8px 9px', borderRadius: 11, background: theme.bg, border: '1px solid ' + theme.border } },
                    Object.entries(SCENE_LABELS).map(([sceneKey, sceneLabel]) => h('div', {
                      key: sceneKey,
                      style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
                    },
                      h('span', { style: { fontSize: 11.5, color: theme.sub, fontWeight: 500 } }, sceneLabel),
                      h('select', {
                        disabled: cardSwitching,
                        value: sceneRouting[sceneKey] || 'default',
                        onChange: e => updateSceneRouting({ [sceneKey]: e.target.value }),
                        style: {
                          ...inputStyle,
                          width: 170,
                          minHeight: 28,
                          padding: '3px 8px',
                          fontSize: 12,
                          borderRadius: 8,
                        },
                      },
                        cardList.map(c => h('option', { key: c.id, value: c.id }, `${c.avatar_emoji || '🎭'} ${c.name}`))
                      )
                    ))
                  )
                )
              )
            ),
            h('span', { style: { width: 1, height: 14, background: theme.border } }),
            badge(stageInfo.label, life.sleep_stage === 'awake' ? theme.ok : theme.warn),
            badge(h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 5 } }, statusDot(ob.connected), ob.connected ? 'QQ 在线' : 'QQ 未连'), ob.connected ? theme.text : theme.sub),
            !isMobile && badge(h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 5 } }, statusDot(tb.logged_in), tb.logged_in ? `贴吧 · ${tb.name || '已登'}` : '贴吧未登'), tb.logged_in ? theme.text : theme.sub)
          ),
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
            h('button', {
              style: { ...btnStyle(false), padding: '5px 11px', minHeight: 32, fontSize: 12, color: theme.sub, display: 'inline-flex', alignItems: 'center', gap: 6 },
              onClick: () => { setSearchOpen(true); setSearchQuery(''); },
              'aria-label': '直达功能搜索 (⌘K)',
              title: '直达功能搜索 (⌘K)',
            }, uiIcon('search', 13), !isMobile && h('span', null, '直达 ⌘K')),
            h('button', {
              style: { ...btnStyle(false), padding: '5px 9px', minHeight: 32, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' },
              disabled: saving, onClick: load, title: '刷新数据', 'aria-label': '刷新数据',
            }, uiIcon('refresh', 14)),
            isMobile
              ? h('button', {
                  style: { ...btnStyle(false), padding: '5px 9px', minHeight: 32, display: 'inline-flex', alignItems: 'center' },
                  onClick: () => setThemeMenuOpen(v => !v),
                  title: '切换主题', 'aria-label': '切换主题', 'aria-expanded': themeMenuOpen,
                }, uiIcon('palette', 14))
              : h('div', { className: 'df-theme-seg', role: 'group', 'aria-label': '界面主题' },
                  Object.keys(THEMES).map(k => h('button', {
                    key: k, onClick: () => setTheme(k),
                    className: 'df-theme-btn' + (themeKey === k ? ' is-active' : ''),
                    'aria-pressed': themeKey === k,
                  }, THEMES[k].name))
                )
          )
        ),

        isMobile && themeMenuOpen && h('div', {
          style: {
            display: 'flex', gap: 6, padding: '8px 14px', background: theme.nav,
            backdropFilter: 'blur(16px)', WebkitBackdropFilter: 'blur(16px)',
            borderBottom: '1px solid ' + theme.border, alignItems: 'center',
          },
        },
          h('span', { style: { fontSize: 12, color: theme.sub } }, '主题：'),
          Object.keys(THEMES).map(k => h('button', {
            key: k, onClick: () => { setTheme(k); setThemeMenuOpen(false); },
            className: 'df-theme-btn' + (themeKey === k ? ' is-active' : ''),
            style: { border: '1px solid ' + theme.border },
          }, THEMES[k].name))
        ),

        // 移动端：6 枚主模块毛玻璃胶囊
        isMobile && h('div', {
          style: {
            display: 'flex', gap: 6, overflowX: 'auto', padding: '8px 12px',
            background: theme.nav, backdropFilter: 'blur(16px)', WebkitBackdropFilter: 'blur(16px)',
            borderBottom: '1px solid ' + theme.border, WebkitOverflowScrolling: 'touch',
          },
        },
          MODULES.map(m => h('button', {
            key: m.id, onClick: () => setMod(m.id),
            style: {
              padding: '6px 13px', borderRadius: 999, fontSize: 12.5, display: 'inline-flex', alignItems: 'center', gap: 6,
              fontWeight: mod === m.id ? 600 : 500, whiteSpace: 'nowrap', flexShrink: 0, cursor: 'pointer',
              border: '1px solid ' + (mod === m.id ? 'transparent' : theme.border),
              background: mod === m.id ? theme.accent : theme.panelStrong,
              color: mod === m.id ? '#fff' : theme.text,
              boxShadow: mod === m.id ? '0 3px 10px ' + theme.ring : 'none',
            },
          }, uiIcon(m.id, 13), h('span', null, m.label)))
        ),

        msg && h('div', { className: 'df-toast', role: 'status', 'aria-live': 'polite' },
          h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 8 } },
            h('span', { style: { width: 6, height: 6, borderRadius: 999, background: theme.accent, flexShrink: 0 } }),
            msg
          ),
          h('button', {
            onClick: () => setMsg(''),
            'aria-label': '关闭提示',
            style: { background: 'transparent', border: 'none', color: theme.sub, cursor: 'pointer', fontSize: 14, padding: '2px 6px' },
          }, '×')
        ),

        // 主体：陪伴小屋风格分组侧栏（带实时角色卡）+ Impeccable 宽敞工作区；手机端单栏
        h('div', { style: { display: 'flex', flex: 1, minHeight: 0, width: '100%' } },
          !isMobile && h('aside', {
            className: 'df-sidebar',
            style: { width: 228, flexShrink: 0, padding: '16px 12px', boxSizing: 'border-box', overflowY: 'auto' },
          },
            h('div', { className: 'df-companion-card' },
              h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 } },
                h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 } },
                  h('span', { style: { fontSize: 15, lineHeight: 1 }, 'aria-hidden': 'true' }, activeCard.avatar_emoji || '🐳'),
                  h('strong', { style: { fontSize: 13.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, data?.settings?.role_name || activeCard.name || '大肥鱼')
                ),
                badge(stageInfo.label, life.sleep_stage === 'awake' ? theme.ok : theme.warn)
              ),
              h('div', { style: { fontSize: 11.5, color: theme.sub, marginTop: 6, lineHeight: 1.45 } },
                `情绪：${data?.emotion_state?.moodLabel || life.mood_label || '平和'}`
              ),
              h('div', { style: { display: 'flex', justifyContent: 'space-between', fontSize: 11, color: theme.sub, marginTop: 6, paddingTop: 6, borderTop: '1px solid ' + theme.border, fontVariantNumeric: 'tabular-nums' } },
                h('span', null, `精力 ${Math.round(life.energy ?? 80)}`),
                h('span', null, `Cache ${data?.token_ledger?.cacheHitRate ?? 0}%`)
              )
            ),
            MODULE_GROUPS.map(g => h('div', { key: g.id },
              h('div', { className: 'df-nav-group-label' }, g.label),
              MODULES.filter(m => m.group === g.id).map(m => {
                const active = mod === m.id;
                const badgeCount = m.id === 'persona'
                  ? (data?.people_align?.pending?.length || 0)
                  : m.id === 'memory'
                    ? ((data?.learning_v2_stats?.pendingReviews || 0) + (data?.tier_telemetry?.clinic?.totalIssues || 0))
                    : 0;
                return h('button', {
                  key: m.id, onClick: () => setMod(m.id),
                  className: 'df-nav-btn' + (active ? ' is-active' : ''),
                }, uiIcon(m.id, 15), h('span', null, m.label), badgeCount > 0 && h('span', { className: 'df-nav-badge' }, badgeCount));
              })
            ))
          ),

          h('main', { style: { flex: 1, minWidth: 0, padding: isMobile ? (dirtyCount > 0 ? '12px 12px 84px' : '12px 12px 32px') : (dirtyCount > 0 ? '20px 28px 88px' : '20px 28px 40px'), overflowY: 'auto', boxSizing: 'border-box', position: 'relative' } },
            !isMobile && h('div', { className: 'df-page-header' },
              h('div', null,
                h('div', { style: { fontSize: 11, fontWeight: 600, color: theme.sub, letterSpacing: '0.06em', textTransform: 'uppercase' } },
                  `${(MODULE_GROUPS.find(g => g.id === curModule.group)?.label || '工作台')}  /  ${curModule.label}`
                ),
                h('div', { style: { fontSize: 18, fontWeight: 700, letterSpacing: '-0.02em', marginTop: 2 } },
                  (curModule.subtabs.find(st => st.id === curSub)?.label || curModule.label)
                ),
                curModule.desc && h('div', { style: { fontSize: 12, color: theme.sub, marginTop: 2 } }, curModule.desc)
              )
            ),
            // 页内子标签栏（Apple 分段磨砂胶囊）
            curModule.subtabs.length > 1 && h('div', { style: { marginBottom: 4 } },
              h('div', { className: 'df-subtab-bar' },
                curModule.subtabs.map(st => {
                  const active = curSub === st.id;
                  return h('button', {
                    key: st.id, onClick: () => setCurSub(st.id),
                    className: 'df-subtab' + (active ? ' is-active' : ''),
                  }, st.label);
                })
              )
            ),
            h('div', { key: `${activeCard.id}:${cardRevision}` }, renderBody()),
            dirtyCount > 0 && h('div', { className: 'df-dirty-wrap' },
              h('div', { className: 'df-dirty-bar', role: 'region', 'aria-label': '未保存的配置更改' },
                h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 500 } },
                  h('span', { className: 'df-dirty-dot', 'aria-hidden': 'true' }),
                  `已修改 ${dirtyCount} 项配置`,
                  !isMobile && h('span', { style: { fontSize: 11.5, color: theme.sub, fontWeight: 400 } }, '⌘S 保存')
                ),
                h('div', { style: { display: 'flex', alignItems: 'center', gap: 6 } },
                  h('button', {
                    style: { ...btnStyle(false), minHeight: 30, padding: '4px 12px', borderRadius: 999, fontSize: 12 },
                    disabled: saving,
                    onClick: () => { if (savedForm) setForm(savedForm); setMsg('已放弃未保存的修改'); },
                  }, '放弃'),
                  h('button', {
                    style: { ...btnStyle(true), minHeight: 30, padding: '4px 14px', borderRadius: 999, fontSize: 12 },
                    disabled: saving,
                    onClick: saveSettings,
                  }, saving ? '保存中...' : '保存全部设置')
                )
              )
            )
          )
        ),

        // 新建 / 编辑全局角色卡弹窗
        cardModalMode && h('div', {
          className: 'df-modal-backdrop',
          onClick: () => { if (!cardSwitching) setCardModalMode(''); },
          style: { padding: isMobile ? '24px 12px' : '56px 20px', overflowY: 'auto' },
        },
          h('div', {
            className: 'df-modal-panel',
            style: { maxWidth: 540 },
            onClick: e => e.stopPropagation(),
          },
            h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 } },
              h('div', null,
                h('strong', { style: { fontSize: 15, color: theme.text } }, cardModalMode === 'create' ? '新建独立角色卡' : '编辑角色卡'),
                h('div', { style: { fontSize: 11.5, color: theme.sub, marginTop: 2 } },
                  cardModalMode === 'create'
                    ? '独立 SQLite 设置、独立五阶段记忆库、独立聊天会话，零污染原版大肥鱼'
                    : '修改角色卡显示名称、图标与简介（会同步更新当前卡片的角色名）'
                )
              ),
              h('button', {
                type: 'button',
                style: { background: 'transparent', border: 'none', color: theme.sub, cursor: 'pointer', fontSize: 18, padding: '2px 8px' },
                'aria-label': '关闭弹窗',
                onClick: () => { if (!cardSwitching) setCardModalMode(''); },
              }, '×')
            ),
            h('div', { style: { display: 'grid', gridTemplateColumns: '76px 1fr', gap: 10, marginBottom: 10 } },
              h('div', null,
                h('div', { style: { fontSize: 11.5, color: theme.sub, marginBottom: 4 } }, '头像图标'),
                h('input', {
                  style: { ...inputStyle, textAlign: 'center', fontSize: 18, padding: '6px' },
                  value: cardDraft.avatar_emoji,
                  maxLength: 6,
                  onChange: e => setCardDraft(prev => ({ ...prev, avatar_emoji: e.target.value })),
                })
              ),
              h('div', null,
                h('div', { style: { fontSize: 11.5, color: theme.sub, marginBottom: 4 } }, '角色卡名称'),
                h('input', {
                  autoFocus: true,
                  style: inputStyle,
                  placeholder: '例如：邪恶电棍鱼 / 孙笑川鱼',
                  value: cardDraft.name,
                  onChange: e => setCardDraft(prev => ({ ...prev, name: e.target.value })),
                })
              )
            ),
            h('div', { style: { marginBottom: 12 } },
              h('div', { style: { fontSize: 11.5, color: theme.sub, marginBottom: 4 } }, '一句话简介（选填）'),
              h('input', {
                style: inputStyle,
                placeholder: '例如：嘴硬反问、阴阳怪气的混沌乐子鱼',
                value: cardDraft.tagline,
                onChange: e => setCardDraft(prev => ({ ...prev, tagline: e.target.value })),
              })
            ),
            cardModalMode === 'create' && h('div', null,
              h('div', { style: { marginBottom: 12 } },
                h('div', { style: { fontSize: 11.5, color: theme.sub, marginBottom: 6 } }, '创建方式'),
                h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 } },
                  [
                    { id: 'fresh', title: '空白独立角色（推荐）', desc: '清空记忆与人设，仅继承基础通道连接' },
                    { id: 'clone', title: '完整克隆当前卡', desc: '复制当前角色全部设置与人设作为起点' },
                  ].map(opt => h('button', {
                    key: opt.id,
                    type: 'button',
                    onClick: () => setCardDraft(prev => ({ ...prev, mode: opt.id })),
                    style: {
                      textAlign: 'left', padding: '9px 11px', borderRadius: 11, cursor: 'pointer',
                      border: '1px solid ' + (cardDraft.mode === opt.id ? theme.accent : theme.border),
                      background: cardDraft.mode === opt.id ? theme.soft : theme.inputBg,
                      color: theme.text,
                    },
                  },
                    h('div', { style: { fontSize: 12.5, fontWeight: 600 } }, opt.title),
                    h('div', { style: { fontSize: 11, color: theme.sub, marginTop: 2 } }, opt.desc)
                  ))
                )
              ),
              cardDraft.mode === 'fresh' && cardTemplates.length > 0 && h('div', { style: { marginBottom: 12 } },
                h('div', { style: { fontSize: 11.5, color: theme.sub, marginBottom: 6 } }, '快捷人设模板'),
                h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 6 } },
                  cardTemplates.map(tpl => h('button', {
                    key: tpl.id,
                    type: 'button',
                    onClick: () => setCardDraft(prev => ({
                      ...prev,
                      template_id: tpl.id,
                      avatar_emoji: tpl.avatar_emoji || prev.avatar_emoji,
                      tagline: tpl.tagline || prev.tagline,
                      breeze_default_instructions: tpl.breeze_default_instructions || '',
                      name: !prev.name || prev.name === '邪恶电棍鱼' || prev.name === '邪恶嘴硬鱼'
                        ? (tpl.id === 'evil_otto' ? '邪恶电棍鱼' : tpl.id === 'evil_sun' ? '邪恶嘴硬鱼' : prev.name)
                        : prev.name,
                    })),
                    style: {
                      padding: '5px 10px', borderRadius: 999, fontSize: 12, cursor: 'pointer',
                      border: '1px solid ' + (cardDraft.template_id === tpl.id ? theme.accent : theme.border),
                      background: cardDraft.template_id === tpl.id ? theme.soft : theme.inputBg,
                      color: cardDraft.template_id === tpl.id ? theme.accent : theme.text,
                      fontWeight: cardDraft.template_id === tpl.id ? 600 : 500,
                    },
                  }, tpl.label))
                )
              ),
              h('div', { style: { display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: 10, marginBottom: 10 } },
                h('div', null,
                  h('div', { style: { fontSize: 11.5, color: theme.sub, marginBottom: 4 } }, '专属 Breeze Voice ID（选填，后续也可改）'),
                  h('input', {
                    style: inputStyle,
                    placeholder: '克隆音色后粘贴 voc_xxx',
                    value: cardDraft.breeze_voice_id,
                    onChange: e => setCardDraft(prev => ({ ...prev, breeze_voice_id: e.target.value })),
                  })
                ),
                h('div', null,
                  h('div', { style: { fontSize: 11.5, color: theme.sub, marginBottom: 4 } }, '默认语音风格指令（选填）'),
                  h('input', {
                    style: inputStyle,
                    placeholder: '如：急促讽刺男声、阴阳怪气嘴硬',
                    value: cardDraft.breeze_default_instructions,
                    onChange: e => setCardDraft(prev => ({ ...prev, breeze_default_instructions: e.target.value })),
                  })
                )
              ),
              h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 14, padding: '8px 10px', borderRadius: 11, background: theme.bg, border: '1px solid ' + theme.border } },
                h('label', { style: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, cursor: 'pointer' } },
                  h('input', { type: 'checkbox', checked: !!cardDraft.inherit_connections, onChange: e => setCardDraft(prev => ({ ...prev, inherit_connections: e.target.checked })) }),
                  '继承 QQ / 贴吧 / B站 / Breeze API 连接配置与凭据'
                ),
                h('label', { style: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, cursor: 'pointer' } },
                  h('input', { type: 'checkbox', checked: !!cardDraft.copy_media_assets, onChange: e => setCardDraft(prev => ({ ...prev, copy_media_assets: e.target.checked })) }),
                  '共享初始化表情包、梗图库与梗 Wiki 词典（独立副本，删除互不影响）'
                ),
                h('label', { style: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, cursor: 'pointer' } },
                  h('input', { type: 'checkbox', checked: !!cardDraft.switch_now, onChange: e => setCardDraft(prev => ({ ...prev, switch_now: e.target.checked })) }),
                  '创建后立即全局切换至这张新角色卡'
                )
              )
            ),
            h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 8 } },
              h('button', {
                type: 'button',
                style: btnStyle(false),
                disabled: cardSwitching,
                onClick: () => setCardModalMode(''),
              }, '取消'),
              h('button', {
                type: 'button',
                style: btnStyle(true),
                disabled: cardSwitching,
                onClick: submitCardModal,
              }, cardSwitching ? '处理中...' : (cardModalMode === 'create' ? '创建角色卡' : '保存修改'))
            )
          )
        ),

        // Ctrl+K Spotlight 风格全局直达弹窗
        searchOpen && h('div', {
          className: 'df-modal-backdrop',
          onClick: () => setSearchOpen(false),
          style: { padding: isMobile ? '40px 12px' : '84px 20px' },
        },
          h('div', {
            className: 'df-modal-panel',
            onClick: e => e.stopPropagation(),
          },
            h('input', {
              autoFocus: true,
              style: { ...inputStyle, marginBottom: 10, minHeight: 42, fontSize: 13.5 },
              placeholder: '搜索直达功能...',
              value: searchQuery,
              onChange: e => setSearchQuery(e.target.value),
            }),
            h('div', { style: { maxHeight: 320, overflowY: 'auto' } },
              filteredSearch.map(item => h('button', {
                key: item.modId + ':' + item.subId,
                onClick: () => jumpTo(item.modId, item.subId),
                className: 'df-search-item',
              },
                h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 500 } }, uiIcon(item.modId, 14), `${item.modLabel} · ${item.label}`),
                h('span', { style: { fontSize: 11.5, color: theme.sub } }, '前往 →')
              ))
            )
          )
        )
      );
    }

    function DafeiyuSidebarIcon(props) {
      const size = props?.size || 16;
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true' },
        h('path', { d: 'M3 10.5L12 3l9 7.5' }),
        h('path', { d: 'M5 9.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5' }),
        h('path', { d: 'M9 15c1.2-1.5 4.8-1.5 6 0-1.2 1.5-4.8 1.5-6 0z' }),
        h('path', { d: 'M15 15l2-1.5v3L15 15z' })
      );
    }

    function DafeiyuFullPage() {
      const isMobile = useIsMobile();
      return h('div', { style: { height: '100%', overflowY: 'auto', padding: isMobile ? '0' : '14px 18px', boxSizing: 'border-box', maxWidth: 1220, margin: '0 auto', width: '100%' } }, h(DafeiyuCompanionHouse, null));
    }

    const name = 'dsh-dafeiyu-companion-client';
    const inject = ['slots'];
    const PANEL_ID = 'dafeiyu-companion';

    function apply(ctx) {
      const disposers = [];
      const safe = (label, fn) => {
        try { const off = fn(); if (typeof off === 'function') disposers.push(off); }
        catch (err) { console.error('[dsh-dafeiyu-companion] ' + label + ' failed:', err); }
      };
      safe('main', () => ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL_ID }, DafeiyuFullPage)));
      safe('sidebar.panellist', () => ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: PANEL_ID, order: 3, label: () => '大肥鱼小屋' }, DafeiyuSidebarIcon)));
      safe('settings.section', () => ctx.slots.inject('settings.section', () => ctx.slots.register({ name: 'settings.section', id: PANEL_ID, order: 7, label: () => '大肥鱼陪伴' }, DafeiyuFullPage)));
      safe('plugins.bundle.config', () => ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({ name: 'plugins.bundle.config', key: 'dsh-dafeiyu-companion' }, DafeiyuCompanionHouse)));
      return () => { for (const off of disposers.splice(0).reverse()) { try { off(); } catch {} } };
    }

    exports.apply = apply;
    exports.inject = inject;
    exports.name = name;
    return module.exports;
  },
});
