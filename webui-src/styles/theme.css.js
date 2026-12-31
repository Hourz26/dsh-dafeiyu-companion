// Scoped CSS stylesheet injected once into document.head under id="dafeiyu-webui-v2-styles".
// Implements "暖调小屋 × Bento 便当格" with Warm Atelier (light) & Deep Ocean Lantern (dark).

export const STYLESHEET_ID = 'dafeiyu-webui-v2-styles'

export const CSS_TEXT = `
.df-root {
  --df-bg: #F7F3EC;
  --df-bg-accent: radial-gradient(900px 420px at 8% -10%, rgba(194, 94, 40, 0.08), transparent 60%), radial-gradient(700px 380px at 95% 0%, rgba(15, 118, 110, 0.07), transparent 55%);
  --df-surface: #FFFFFF;
  --df-surface-elevated: #FFFDF9;
  --df-surface-muted: #F2ECE2;
  --df-surface-hover: #ECE4D6;
  --df-primary: #C25E28;
  --df-primary-hover: #A84E1E;
  --df-primary-soft: rgba(194, 94, 40, 0.11);
  --df-on-primary: #FFFFFF;
  --df-teal: #0F766E;
  --df-teal-soft: rgba(15, 118, 110, 0.11);
  --df-text: #1F1B18;
  --df-text-muted: #5C534A;
  --df-text-subtle: #8A7F74;
  --df-border: #E6DDD0;
  --df-border-strong: #D4C7B4;
  --df-success: #15803D;
  --df-success-soft: rgba(21, 128, 61, 0.11);
  --df-warning: #B45309;
  --df-warning-soft: rgba(180, 83, 9, 0.12);
  --df-danger: #C81E1E;
  --df-danger-soft: rgba(200, 30, 30, 0.11);
  --df-shadow-card: 0 1px 2px rgba(31, 27, 24, 0.04), 0 6px 18px rgba(31, 27, 24, 0.04);
  --df-shadow-float: 0 12px 32px rgba(31, 27, 24, 0.14), 0 2px 6px rgba(31, 27, 24, 0.06);
  --df-ring: 0 0 0 3px rgba(194, 94, 40, 0.22);
  --df-ease-out: cubic-bezier(0.23, 1, 0.32, 1);
  --df-ease-in-out: cubic-bezier(0.77, 0, 0.175, 1);
  --df-radius-card: 16px;
  --df-radius-md: 12px;
  --df-radius-sm: 9px;
  --df-font-sans: "Inter", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", system-ui, -apple-system, sans-serif;
  --df-font-mono: "JetBrains Mono", "Fira Code", ui-monospace, SFMono-Regular, Menlo, monospace;

  color: var(--df-text);
  background: var(--df-bg);
  background-image: var(--df-bg-accent);
  font-family: var(--df-font-sans);
  font-size: 13.5px;
  line-height: 1.55;
  box-sizing: border-box;
  width: 100%;
  height: 100%;
  min-height: 0;
  flex: 1 1 auto;
  overflow-y: auto;
  overflow-x: hidden;
  -webkit-overflow-scrolling: touch;
  overscroll-behavior-y: contain;
  position: relative;
  -webkit-font-smoothing: antialiased;
}

.df-root:not(.df-embedded) {
  max-height: 100dvh;
}

.df-root[data-df-theme="dark"] {
  --df-bg: #171311;
  --df-bg-accent: radial-gradient(900px 440px at 8% -10%, rgba(232, 146, 79, 0.11), transparent 60%), radial-gradient(720px 400px at 95% 0%, rgba(196, 108, 66, 0.08), transparent 55%);
  --df-surface: #211B18;
  --df-surface-elevated: #28211D;
  --df-surface-muted: #2B231E;
  --df-surface-hover: #352C26;
  --df-primary: #E8924F;
  --df-primary-hover: #F2A463;
  --df-primary-soft: rgba(232, 146, 79, 0.16);
  --df-on-primary: #1C120B;
  --df-teal: #94B882;
  --df-teal-soft: rgba(148, 184, 130, 0.15);
  --df-text: #F5EDE4;
  --df-text-muted: #C2B3A3;
  --df-text-subtle: #948476;
  --df-border: #362D27;
  --df-border-strong: #4A3E35;
  --df-success: #86C77E;
  --df-success-soft: rgba(134, 199, 126, 0.15);
  --df-warning: #F0B45A;
  --df-warning-soft: rgba(240, 180, 90, 0.16);
  --df-danger: #E67A6E;
  --df-danger-soft: rgba(230, 122, 110, 0.16);
  --df-shadow-card: 0 1px 2px rgba(0, 0, 0, 0.34), 0 8px 24px rgba(0, 0, 0, 0.26);
  --df-shadow-float: 0 16px 40px rgba(0, 0, 0, 0.52), 0 2px 8px rgba(0, 0, 0, 0.32);
  --df-ring: 0 0 0 3px rgba(232, 146, 79, 0.30);
}

.df-root *, .df-root *::before, .df-root *::after {
  box-sizing: border-box;
}

.df-root button, .df-root input, .df-root select, .df-root textarea {
  font-family: inherit;
  color: inherit;
}

.df-root :focus-visible {
  outline: none;
  box-shadow: var(--df-ring);
}

/* App Shell */
.df-shell {
  display: grid;
  grid-template-columns: 224px minmax(0, 1fr);
  min-height: 100%;
}
.df-root.df-embedded {
  height: auto;
  overflow-y: visible;
}
.df-root.df-embedded .df-shell {
  min-height: 680px;
  border: 1px solid var(--df-border);
  border-radius: var(--df-radius-card);
  overflow: visible;
}

/* Sidebar */
.df-sidebar {
  background: var(--df-surface);
  border-right: 1px solid var(--df-border);
  padding: 16px 12px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  position: sticky;
  top: 0;
  align-self: start;
  height: 100dvh;
  max-height: 100%;
  overflow-y: auto;
}
.df-root.df-embedded .df-sidebar {
  height: auto;
  max-height: none;
}

.df-brand {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 4px 8px 8px;
}
.df-brand-logo {
  width: 34px;
  height: 34px;
  border-radius: 11px;
  background: var(--df-primary-soft);
  color: var(--df-primary);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  border: 1px solid var(--df-border);
}
.df-brand-title {
  font-weight: 700;
  font-size: 14.5px;
  letter-spacing: -0.01em;
  line-height: 1.2;
}
.df-brand-sub {
  font-size: 11.5px;
  color: var(--df-text-subtle);
}

.df-nav {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.df-nav-btn {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  border: 1px solid transparent;
  background: transparent;
  color: var(--df-text-muted);
  padding: 9px 11px;
  border-radius: 11px;
  font-size: 13.5px;
  font-weight: 500;
  cursor: pointer;
  text-align: left;
  transition: background-color 150ms var(--df-ease-out), color 150ms var(--df-ease-out), border-color 150ms var(--df-ease-out);
}
.df-nav-btn:hover {
  background: var(--df-surface-muted);
  color: var(--df-text);
}
.df-nav-btn.is-active {
  background: var(--df-primary-soft);
  color: var(--df-primary);
  border-color: rgba(194, 94, 40, 0.22);
  font-weight: 600;
}
.df-root[data-df-theme="dark"] .df-nav-btn.is-active {
  border-color: rgba(232, 146, 79, 0.32);
}
.df-nav-badge {
  margin-left: auto;
  font-size: 11px;
  font-weight: 600;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--df-primary);
  color: var(--df-on-primary);
  font-variant-numeric: tabular-nums;
}

.df-sidebar-footer {
  margin-top: auto;
  padding-top: 12px;
  border-top: 1px solid var(--df-border);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.df-conn-pills {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 6px;
}
.df-conn-pill {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  color: var(--df-text-muted);
  background: var(--df-surface-muted);
  padding: 5px 8px;
  border-radius: 8px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* Main workspace */
.df-main {
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.df-topbar {
  position: sticky;
  top: 0;
  z-index: 20;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 22px;
  background: color-mix(in srgb, var(--df-bg) 88%, transparent);
  backdrop-filter: blur(10px);
  border-bottom: 1px solid var(--df-border);
  flex-wrap: wrap;
}

.df-topbar-left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.df-topbar-right {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.df-profile-chip {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 6px 12px;
  border-radius: 999px;
  border: 1px solid var(--df-border-strong);
  background: var(--df-surface);
  cursor: pointer;
  font-size: 13px;
  font-weight: 600;
  transition: border-color 150ms var(--df-ease-out), background-color 150ms var(--df-ease-out);
}
.df-profile-chip:hover {
  border-color: var(--df-primary);
  background: var(--df-surface-elevated);
}
.df-profile-emoji {
  font-size: 15px;
  line-height: 1;
}

.df-search-trigger {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 6px 12px;
  border-radius: 10px;
  border: 1px solid var(--df-border);
  background: var(--df-surface);
  color: var(--df-text-muted);
  font-size: 12.5px;
  cursor: pointer;
  min-width: 210px;
  white-space: nowrap;
  flex-shrink: 0;
  justify-content: space-between;
  transition: border-color 150ms var(--df-ease-out), color 150ms var(--df-ease-out);
}
.df-search-trigger-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
}
.df-search-trigger:hover {
  border-color: var(--df-border-strong);
  color: var(--df-text);
}
.df-kbd {
  font-family: var(--df-font-mono);
  font-size: 11px;
  padding: 1px 5px;
  border-radius: 5px;
  background: var(--df-surface-muted);
  border: 1px solid var(--df-border);
  color: var(--df-text-subtle);
}

.df-theme-seg {
  display: inline-flex;
  padding: 3px;
  border-radius: 10px;
  background: var(--df-surface-muted);
  border: 1px solid var(--df-border);
  gap: 2px;
}
.df-theme-seg button {
  border: none;
  background: transparent;
  color: var(--df-text-muted);
  padding: 4px 8px;
  border-radius: 7px;
  font-size: 12px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
  flex-shrink: 0;
  transition: background-color 140ms var(--df-ease-out), color 140ms var(--df-ease-out);
}
.df-theme-seg button.is-active {
  background: var(--df-surface);
  color: var(--df-text);
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
}

.df-content {
  padding: 20px 22px 92px;
  max-width: 1320px;
  width: 100%;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

/* Bento Grids */
.df-bento-12 {
  display: grid;
  grid-template-columns: repeat(12, minmax(0, 1fr));
  gap: 14px;
}
.df-span-12 { grid-column: span 12; }
.df-span-8 { grid-column: span 8; }
.df-span-7 { grid-column: span 7; }
.df-span-6 { grid-column: span 6; }
.df-span-5 { grid-column: span 5; }
.df-span-4 { grid-column: span 4; }
.df-span-3 { grid-column: span 3; }

.df-grid-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
.df-grid-3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; }
.df-grid-4 { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }

/* Cards */
.df-card {
  background: var(--df-surface);
  border: 1px solid var(--df-border);
  border-radius: var(--df-radius-card);
  padding: 16px 18px;
  box-shadow: var(--df-shadow-card);
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}
.df-card-hero {
  background: linear-gradient(135deg, var(--df-surface) 0%, var(--df-surface-elevated) 55%, var(--df-primary-soft) 160%);
}
.df-card-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.df-card-title {
  font-size: 14.5px;
  font-weight: 650;
  letter-spacing: -0.01em;
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
}
.df-card-desc {
  font-size: 12.5px;
  color: var(--df-text-muted);
  margin: 2px 0 0;
}

/* Sub-tabs */
.df-tabs {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px;
  background: var(--df-surface-muted);
  border: 1px solid var(--df-border);
  border-radius: 12px;
  overflow-x: auto;
  -webkit-overflow-scrolling: touch;
  touch-action: pan-x pan-y;
  flex-wrap: nowrap;
}
.df-tab-btn {
  border: none;
  background: transparent;
  color: var(--df-text-muted);
  padding: 7px 14px;
  border-radius: 9px;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  transition: background-color 150ms var(--df-ease-out), color 150ms var(--df-ease-out);
}
.df-tab-btn:hover { color: var(--df-text); }
.df-tab-btn.is-active {
  background: var(--df-surface);
  color: var(--df-primary);
  font-weight: 600;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
}

/* KPI Tile */
.df-kpi {
  background: var(--df-surface);
  border: 1px solid var(--df-border);
  border-radius: 14px;
  padding: 13px 15px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  box-shadow: var(--df-shadow-card);
}
.df-kpi-label {
  font-size: 12px;
  color: var(--df-text-muted);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.df-kpi-value {
  font-size: 20px;
  font-weight: 700;
  letter-spacing: -0.02em;
  font-variant-numeric: tabular-nums;
}
.df-kpi-sub {
  font-size: 11.5px;
  color: var(--df-text-subtle);
}

/* Controls */
.df-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 7px 13px;
  border-radius: var(--df-radius-sm);
  border: 1px solid var(--df-border-strong);
  background: var(--df-surface);
  color: var(--df-text);
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 140ms var(--df-ease-out), border-color 140ms var(--df-ease-out), transform 120ms var(--df-ease-out), opacity 140ms var(--df-ease-out);
}
.df-btn:hover:not(:disabled) {
  background: var(--df-surface-hover);
  border-color: var(--df-border-strong);
}
.df-btn:active:not(:disabled) { transform: scale(0.98); }
.df-btn:disabled { opacity: 0.52; cursor: not-allowed; }
.df-btn-sm { padding: 5px 10px; font-size: 12px; border-radius: 8px; }
.df-btn-primary {
  background: var(--df-primary);
  border-color: var(--df-primary);
  color: var(--df-on-primary);
  font-weight: 600;
}
.df-btn-primary:hover:not(:disabled) {
  background: var(--df-primary-hover);
  border-color: var(--df-primary-hover);
}
.df-btn-teal {
  background: var(--df-teal-soft);
  border-color: transparent;
  color: var(--df-teal);
  font-weight: 600;
}
.df-btn-teal:hover:not(:disabled) { background: color-mix(in srgb, var(--df-teal) 18%, transparent); }
.df-btn-danger {
  background: var(--df-danger-soft);
  border-color: transparent;
  color: var(--df-danger);
  font-weight: 600;
}
.df-btn-danger:hover:not(:disabled) { background: color-mix(in srgb, var(--df-danger) 20%, transparent); }
.df-btn-ghost {
  background: transparent;
  border-color: transparent;
  color: var(--df-text-muted);
}
.df-btn-ghost:hover:not(:disabled) {
  background: var(--df-surface-muted);
  color: var(--df-text);
}

/* Badges & Dots */
.df-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11.5px;
  font-weight: 600;
  padding: 2px 9px;
  border-radius: 999px;
  background: var(--df-surface-muted);
  color: var(--df-text-muted);
  white-space: nowrap;
}
.df-badge-primary { background: var(--df-primary-soft); color: var(--df-primary); }
.df-badge-teal { background: var(--df-teal-soft); color: var(--df-teal); }
.df-badge-success { background: var(--df-success-soft); color: var(--df-success); }
.df-badge-warning { background: var(--df-warning-soft); color: var(--df-warning); }
.df-badge-danger { background: var(--df-danger-soft); color: var(--df-danger); }

.df-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--df-text-subtle);
  flex-shrink: 0;
}
.df-dot.ok { background: var(--df-success); box-shadow: 0 0 0 3px var(--df-success-soft); }
.df-dot.warn { background: var(--df-warning); }
.df-dot.err { background: var(--df-danger); }

/* Toggle Switch Row */
.df-toggle-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.df-toggle-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 9px 12px;
  border-radius: 11px;
  background: var(--df-surface-muted);
  border: 1px solid transparent;
  transition: border-color 140ms var(--df-ease-out), background-color 140ms var(--df-ease-out);
}
.df-toggle-row:hover {
  border-color: var(--df-border-strong);
}
.df-toggle-row.is-dirty {
  border-color: var(--df-primary);
  background: color-mix(in srgb, var(--df-primary-soft) 55%, var(--df-surface-muted));
}
.df-toggle-row.is-danger-toggle {
  border-color: color-mix(in srgb, var(--df-danger) 35%, transparent);
}
.df-toggle-meta { min-width: 0; }
.df-toggle-label {
  font-size: 13px;
  font-weight: 600;
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.df-toggle-desc {
  font-size: 12px;
  color: var(--df-text-muted);
  margin-top: 1px;
}
.df-toggle-path {
  font-family: var(--df-font-mono);
  font-size: 10.5px;
  color: var(--df-text-subtle);
}

.df-switch {
  position: relative;
  width: 40px;
  height: 22px;
  border-radius: 999px;
  border: none;
  background: var(--df-border-strong);
  cursor: pointer;
  flex-shrink: 0;
  padding: 0;
  transition: background-color 160ms var(--df-ease-out);
}
.df-switch[aria-checked="true"] {
  background: var(--df-primary);
}
.df-switch-thumb {
  position: absolute;
  top: 3px;
  left: 3px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: #FFFFFF;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.25);
  transition: transform 160ms var(--df-ease-out);
}
.df-switch[aria-checked="true"] .df-switch-thumb {
  transform: translateX(18px);
}

/* Form Fields */
.df-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
}
.df-field-label {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--df-text);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.df-field-hint {
  font-size: 11.5px;
  color: var(--df-text-subtle);
}
.df-input, .df-select, .df-textarea {
  width: 100%;
  padding: 8px 11px;
  border-radius: var(--df-radius-sm);
  border: 1px solid var(--df-border-strong);
  background: var(--df-surface);
  color: var(--df-text);
  font-size: 13px;
  transition: border-color 140ms var(--df-ease-out), box-shadow 140ms var(--df-ease-out);
}
.df-input:focus, .df-select:focus, .df-textarea:focus {
  border-color: var(--df-primary);
  box-shadow: var(--df-ring);
  outline: none;
}
.df-textarea {
  min-height: 86px;
  resize: vertical;
  line-height: 1.5;
}
.df-mono { font-family: var(--df-font-mono); font-size: 12.5px; }

.df-slider-wrap {
  display: flex;
  align-items: center;
  gap: 10px;
}
.df-slider {
  flex: 1;
  accent-color: var(--df-primary);
  cursor: pointer;
}
.df-slider-val {
  font-family: var(--df-font-mono);
  font-size: 12px;
  font-weight: 600;
  min-width: 44px;
  text-align: right;
  color: var(--df-primary);
  font-variant-numeric: tabular-nums;
}

/* Tag List Input */
.df-tags-box {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 7px;
  border-radius: var(--df-radius-sm);
  border: 1px solid var(--df-border-strong);
  background: var(--df-surface);
  align-items: center;
}
.df-tag-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px;
  border-radius: 7px;
  background: var(--df-surface-muted);
  border: 1px solid var(--df-border);
  font-size: 12px;
}
.df-tag-chip button {
  border: none;
  background: transparent;
  color: var(--df-text-subtle);
  cursor: pointer;
  padding: 0 2px;
  line-height: 1;
  font-size: 14px;
}
.df-tag-chip button:hover { color: var(--df-danger); }
.df-tag-input {
  border: none;
  background: transparent;
  outline: none;
  flex: 1;
  min-width: 110px;
  font-size: 12.5px;
  padding: 2px 4px;
}

/* Lists & Tables */
.df-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.df-list-item {
  padding: 10px 12px;
  border-radius: 11px;
  background: var(--df-surface-muted);
  border: 1px solid var(--df-border);
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.df-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.df-row-between {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.df-table-wrap {
  width: 100%;
  overflow-x: auto;
  border: 1px solid var(--df-border);
  border-radius: 12px;
}
.df-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12.5px;
}
.df-table th, .df-table td {
  text-align: left;
  padding: 9px 12px;
  border-bottom: 1px solid var(--df-border);
  vertical-align: top;
}
.df-table th {
  background: var(--df-surface-muted);
  color: var(--df-text-muted);
  font-weight: 600;
  white-space: nowrap;
}
.df-table tr:last-child td { border-bottom: none; }

/* Progress Bar */
.df-bar {
  width: 100%;
  height: 7px;
  border-radius: 999px;
  background: var(--df-surface-muted);
  overflow: hidden;
}
.df-bar-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--df-primary);
  transition: width 260ms var(--df-ease-out);
}
.df-bar-fill.teal { background: var(--df-teal); }

/* Floating Sticky Unsaved Changes Bar */
.df-dirty-bar {
  position: fixed;
  bottom: 18px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 60;
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 10px 16px;
  border-radius: 14px;
  background: var(--df-surface);
  border: 1.5px solid var(--df-primary);
  box-shadow: var(--df-shadow-float);
  max-width: calc(100vw - 32px);
}

/* Modal & Command Search */
.df-overlay {
  position: fixed;
  inset: 0;
  z-index: 80;
  background: rgba(10, 14, 24, 0.56);
  backdrop-filter: blur(4px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
}
.df-modal {
  width: 100%;
  max-width: 680px;
  max-height: 86vh;
  overflow-y: auto;
  background: var(--df-surface);
  border: 1px solid var(--df-border-strong);
  border-radius: 18px;
  padding: 20px;
  box-shadow: var(--df-shadow-float);
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.df-modal-lg { max-width: 900px; }

.df-cmd-modal {
  width: 100%;
  max-width: 640px;
  max-height: 76vh;
  background: var(--df-surface);
  border: 1px solid var(--df-border-strong);
  border-radius: 16px;
  box-shadow: var(--df-shadow-float);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.df-cmd-input-wrap {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--df-border);
}
.df-cmd-input {
  border: none;
  background: transparent;
  outline: none;
  flex: 1;
  font-size: 14.5px;
}
.df-cmd-list {
  overflow-y: auto;
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.df-cmd-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 9px 12px;
  border-radius: 10px;
  cursor: pointer;
  border: 1px solid transparent;
}
.df-cmd-item:hover, .df-cmd-item.is-selected {
  background: var(--df-surface-muted);
  border-color: var(--df-border);
}

/* Toast Stack */
.df-toast-stack {
  position: fixed;
  top: 16px;
  right: 18px;
  z-index: 95;
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-width: 360px;
  pointer-events: none;
}
.df-toast {
  pointer-events: auto;
  padding: 10px 14px;
  border-radius: 12px;
  background: var(--df-surface);
  border: 1px solid var(--df-border-strong);
  box-shadow: var(--df-shadow-float);
  font-size: 13px;
  display: flex;
  align-items: center;
  gap: 8px;
}
.df-toast.ok { border-left: 4px solid var(--df-success); }
.df-toast.err { border-left: 4px solid var(--df-danger); }
.df-toast.info { border-left: 4px solid var(--df-primary); }

/* Media Grid */
.df-media-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(128px, 1fr));
  gap: 10px;
}
.df-media-tile {
  background: var(--df-surface-muted);
  border: 1px solid var(--df-border);
  border-radius: 12px;
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.df-media-thumb {
  width: 100%;
  aspect-ratio: 1;
  object-fit: contain;
  border-radius: 8px;
  background: var(--df-surface);
}

/* Code / Prompt Preview */
.df-pre {
  margin: 0;
  padding: 12px;
  border-radius: 11px;
  background: var(--df-surface-muted);
  border: 1px solid var(--df-border);
  font-family: var(--df-font-mono);
  font-size: 12px;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 360px;
  overflow-y: auto;
}

/* Responsive */
@media (max-width: 1024px) {
  .df-shell {
    display: flex;
    flex-direction: column;
    min-height: auto;
  }
  .df-sidebar {
    position: static;
    height: auto;
    max-height: none;
    overflow: visible;
    border-right: none;
    border-bottom: 1px solid var(--df-border);
    padding: 10px 14px;
    gap: 8px;
  }
  .df-brand {
    padding: 0 2px;
  }
  .df-nav {
    flex-direction: row;
    overflow-x: auto;
    -webkit-overflow-scrolling: touch;
    touch-action: pan-x pan-y;
    padding-bottom: 2px;
  }
  .df-nav-btn { width: auto; white-space: nowrap; flex-shrink: 0; }
  .df-sidebar-footer { display: none; }
  .df-topbar { position: static; }
  .df-span-8, .df-span-7, .df-span-6, .df-span-5, .df-span-4, .df-span-3 { grid-column: span 12; }
  .df-grid-3, .df-grid-4 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}

@media (max-width: 640px) {
  .df-content { padding: 14px 12px 104px; }
  .df-topbar { padding: 10px 12px; gap: 8px; }
  .df-topbar-right { width: 100%; justify-content: space-between; }
  .df-grid-2, .df-grid-3, .df-grid-4 { grid-template-columns: 1fr; }
  .df-search-trigger {
    flex: 1 0 100%;
    width: 100%;
    min-width: 100%;
    order: 2;
    padding: 8px 12px;
  }
  .df-search-trigger .df-kbd { display: none; }
  .df-dirty-bar { flex-wrap: wrap; justify-content: center; bottom: 12px; padding: 10px 12px; gap: 8px; }
}

@media (prefers-reduced-motion: reduce) {
  .df-root *, .df-root *::before, .df-root *::after {
    transition-duration: 0.01ms !important;
    animation-duration: 0.01ms !important;
  }
}
`

export function ensureStylesInjected() {
  if (typeof document === 'undefined') return
  let el = document.getElementById(STYLESHEET_ID)
  if (!el) {
    el = document.createElement('style')
    el.id = STYLESHEET_ID
    document.head.appendChild(el)
  }
  if (el.textContent !== CSS_TEXT) {
    el.textContent = CSS_TEXT
  }
}
