# DaFeiYu Companion (大肥鱼小屋) — Design System Master

> **Source of Truth** for rebuilding `dsh-dafeiyu-companion` WebUI (`client.js`).
> Synthesized from `ui-ux-pro-max` (App Shell + Bento Box Grid + Warm Ink/Amber palette) & `emil-design-eng` motion discipline.

---

## 1. Visual Identity: 「暖调小屋 × Bento 便当格」

- **Product Essence**: A living AI companion control room with personal warmth, calm hierarchy, and zero visual clutter — housing 18 modules, 134 toggles, and rich interactive workbenches cleanly.
- **Dual Theme Support**: Automatically follows the DSH host theme (`light` / `dark`) via MutationObserver + `prefers-color-scheme` + host background luminance detection, with a manual 3-state override (`auto` / `light` / `dark`) persisted in `localStorage`.

### Light Theme — 「暖光小屋 Warm Atelier」
| Role | Value | CSS Variable |
| --- | --- | --- |
| Canvas Background | `#F7F3EC` | `--df-bg` |
| Elevated Surface / Bento Card | `#FFFFFF` | `--df-surface` |
| Subtle Surface / Inset | `#F2ECE2` | `--df-surface-muted` |
| Hover Surface | `#EFE7DA` | `--df-surface-hover` |
| Primary Accent (Warm Terracotta) | `#C25E28` | `--df-primary` |
| Primary Hover | `#A84E1E` | `--df-primary-hover` |
| Primary Soft Tint | `rgba(194, 94, 40, 0.11)` | `--df-primary-soft` |
| On Primary | `#FFFFFF` | `--df-on-primary` |
| Secondary Accent (Whale Ocean Teal) | `#0F766E` | `--df-teal` |
| Secondary Soft Tint | `rgba(15, 118, 110, 0.10)` | `--df-teal-soft` |
| Primary Ink | `#1F1B18` | `--df-text` |
| Secondary Ink | `#5C534A` | `--df-text-muted` |
| Tertiary Ink | `#8A7F74` | `--df-text-subtle` |
| Hairline Border | `#E6DDD0` | `--df-border` |
| Strong Border | `#D5C8B6` | `--df-border-strong` |
| Success | `#15803D` | `--df-success` |
| Warning | `#B45309` | `--df-warning` |
| Danger | `#C81E1E` | `--df-danger` |
| Card Shadow | `0 1px 2px rgba(31,27,24,0.04), 0 6px 18px rgba(31,27,24,0.04)` | `--df-shadow-card` |

### Dark Theme — 「暖炉夜灯 Warm Hearth Night」
| Role | Value | CSS Variable |
| --- | --- | --- |
| Canvas Background | `#171311` | `--df-bg` |
| Elevated Surface / Bento Card | `#211B18` | `--df-surface` |
| Subtle Surface / Inset | `#2B231E` | `--df-surface-muted` |
| Hover Surface | `#352C26` | `--df-surface-hover` |
| Primary Accent (Warm Hearth Amber) | `#E8924F` | `--df-primary` |
| Primary Hover | `#F2A463` | `--df-primary-hover` |
| Primary Soft Tint | `rgba(232, 146, 79, 0.16)` | `--df-primary-soft` |
| On Primary | `#1C120B` | `--df-on-primary` |
| Secondary Accent (Warm Sage Olive) | `#94B882` | `--df-teal` |
| Secondary Soft Tint | `rgba(148, 184, 130, 0.15)` | `--df-teal-soft` |
| Primary Ink | `#F5EDE4` | `--df-text` |
| Secondary Ink | `#C2B3A3` | `--df-text-muted` |
| Tertiary Ink | `#948476` | `--df-text-subtle` |
| Hairline Border | `#362D27` | `--df-border` |
| Strong Border | `#4A3E35` | `--df-border-strong` |
| Success | `#86C77E` | `--df-success` |
| Warning | `#F0B45A` | `--df-warning` |
| Danger | `#E67A6E` | `--df-danger` |
| Card Shadow | `0 1px 2px rgba(0,0,0,0.34), 0 8px 24px rgba(0,0,0,0.26)` | `--df-shadow-card` |

---

## 2. Typography & Spacing

- **UI Font Stack**: `"Inter", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", system-ui, -apple-system, sans-serif`
- **Monospace Stack**: `"JetBrains Mono", "Fira Code", ui-monospace, SFMono-Regular, Menlo, monospace`
- **Scale**: Page Title `20px / 600`, Card Title `14.5px / 600`, Body `13.5px / 400` (`line-height: 1.55`), Meta/Badge `12px / 500`, Tabular numerals (`font-variant-numeric: tabular-nums`) on all KPIs, costs, counts, and timestamps.
- **Radii**: Bento Card `16px`, Sub-panel/Inset `12px`, Input/Button `10px`, Pill/Badge `999px`.
- **Spacing**: Grid gap `14px`, Card padding `16px–20px`, Compact density `7/10`.

---

## 3. Motion & Interaction Rules (`emil-design-eng` + `ui-ux-pro-max`)

- **Curves**:
  - `--df-ease-out: cubic-bezier(0.23, 1, 0.32, 1)`
  - `--df-ease-in-out: cubic-bezier(0.77, 0, 0.175, 1)`
- **Disciplined Motion**:
  - Command Palette (`Ctrl/Cmd + K`): **0ms instant open/close** (high-frequency keyboard shortcut).
  - Button press / Toggle switch / Hover tint: `140–180ms` transitioning only `background-color`, `border-color`, `color`, `transform`, `opacity` — never `transition: all`.
  - Modals / Slide-overs / Dirty-bar / Toast: `220ms` enter (`scale(0.96)` -> `1`), `160ms` exit.
  - `@media (prefers-reduced-motion: reduce)` respected globally.
- **Icons**: Clean inline SVG icons (Lucide-style 1.75px stroke) for all UI navigation and actions; emoji reserved strictly for user-authored character card avatars.
- **Accessibility**: Minimum 4.5:1 text contrast in both themes, visible `:focus-visible` ring, keyboard navigation for tabs & command palette, `rel="noopener noreferrer" target="_blank"` on all external links.

---

## 4. Information Architecture (6 Domains + Global Command Search)

1. **小屋总览 (`home`)** — Bento 便当格首页（作息/情绪/精力/天气/节目单/日记梦境/纪念日/自主探索/书架/成长树/快捷控制）
2. **人格与灵魂 (`persona`)** — 酒馆模块化人格 / 人设实验室 / 灵魂档案与作息画像 / 习惯本与抗洗脑与认人 / 多角色卡与场景分流
3. **记忆与自学习 (`memory`)** — 五阶段记忆库与召回调试 / 2D·3D 知识图谱与认知视界 / 记忆诊所与导入导出与授权 / 自学习 v2 审核中心 / 记忆与学习配置
4. **社交渠道 (`channels`)** — QQ·OneBot·群生态·空间·递话 / 对话体验与无损压缩 DAG / 微信虚拟屏 / 贴吧与 B站自治渠道
5. **媒体与具身 (`media`)** — 表情包·梗图·Meme 工坊·梗Wiki / 语音合成 TTS / 全域图片库·视觉记忆·外部感知 / 具身手机操控与 DroidCage 沙箱
6. **系统与 AGI (`system`)** — 云端 API 配置中心 / AGI 复杂度路由与预算与 Laya 门控 / AGI 运维评测（Dreaming·Slop·5维基准·OTel） / 多协议热备与备份

---

## 5. Engineering Red Lines (Non-Negotiable)

1. **Profile Isolation**: All non-`/character-cards/*` requests include `X-Dafeiyu-Profile: <activeProfileId>`; switching cards aborts all in-flight `AbortController` requests, clears cached sub-engine state, and stops QR login timers.
2. **Never send `persona` in `POST /settings`**: Patch only modified subtrees via deep diff; `persona` stays owned by Tavern & Persona Lab.
3. **Dirty Form Protection**: Refreshing `/snapshot` after non-settings actions preserves all unsaved form edits (`dirtyPaths`).
4. **Secret Masking**: Preserve `'***'` when unchanged; empty string clears.
5. **Learning Config Save**: Strip `summaryProvider` & `embeddingProvider` before `PUT /api/learning/config`.
6. **Safe Rendering**: No fetch inside render, no unescaped `innerHTML`, `encodeURIComponent` on all dynamic URL params, `target="_blank" rel="noopener noreferrer"` on external links.
7. **DSH Host Contract**: Bundle cleanly into single `client.js` using `window.__ModuleLoader__.load({ id: 'dsh-dafeiyu-companion', factory })` and mount all 4 slots (`sidebar.panellist`, `main`, `settings.section`, `plugins.bundle.config`).
