# 大肥鱼陪伴小屋 — Interface Design System

## Mode & Intent
- **Surface Mode**: Operate (high-density personal companion workbench & settings console).
- **Human**: Owner of 大肥鱼 opening DSH Web to monitor live status, inspect layered memories, and tune companion behavior toggles without wading through a flat wall of checkboxes.
- **Feel**: Calm, tactile frosted-glass studio across 4 cohesive worlds (`晨雾` mist / `庭院` garden / `暮色` dusk / `深色` dark). Precision and restraint lead; controls disappear into the task.

## Signature Architecture
- **Information Architecture (9 Focused Modules · 3 Groups, Zero Duplicate Switches, Zero Junk Drawer)**:
  - **陪伴与灵魂**: `小屋总览` (`今日概览` · `作息与成长` · `日记与梦境`) · `人格与关系` (`核心人格` · `人设实验室` · `主人与熟人`) · `记忆与学习` (`长期记忆` · `维护与导入` · `表达学习`) · `主动与调度` (`单轨总控` · `QQ 主动与暖群` · `跨平台巡逛`)
  - **渠道与表达**: `QQ 渠道` (`连接与私聊` · `群聊管理` · `空间与状态` · `语音合成`) · `社区渠道` (`贴吧配置` · `贴吧测试` · `B站配置` · `B站刷站与日报`) · `表情与梗图` (`配图策略` · `表情画廊` · `抽象梗图与梗Wiki` · `上传新图`)
  - **感官与系统**: `感官与手机` (`世界感知与识图` · `手机操控与虚拟屏`) · `系统与运维` (`活动审计` · `Token 与模型路由` · `上下文压缩` · `备份与恢复`)
- **Unified Dirty-State Glass Save Bar (`.df-dirty-bar`)**:
  - Comparing live `form` against server baseline `savedForm` surfaces a sticky bottom frosted-glass pill whenever ≥1 setting is modified (`已修改 X 项配置 · ⌘S 保存 · [放弃] [保存全部设置]`), eliminating redundant per-card save buttons while preserving standalone action CTAs.
- **Progressive Disclosure ("基本 / 高级折叠抽屉")**:
  - Every settings card puts **everyday primary controls** (3–6 switches or core fields) directly visible.
  - Power-user Tier 0–4 engines, guards, and algorithm knobs fold into a native `<details class="df-adv-drawer">` disclosure block showing a live tabular count badge (`已开 X / Y`), collapsed by default so pages stay airy and scannable while 100% of switches remain one click away.
- **No Nested Cards**: Drawers and sub-groups use a single tonal shift (`theme.bg`) + hairline border (`theme.border`) rather than stacking drop-shadowed cards inside cards.

## Tokens & Hierarchy
- **Color Worlds**: Always bind to `theme.*` (`bg`, `panel`, `panelStrong`, `inputBg`, `border`, `borderStrong`, `text`, `sub`, `accent`, `soft`, `ok`, `warn`, `danger`) — never hardcode raw hex values outside `THEMES`.
- **60 / 30 / 10**: Neutral frosted surface dominates; `theme.accent` reserved exclusively for primary actions, active pills, and ON toggle tracks; semantic colors (`ok`, `warn`, `danger`) carry status only.
- **Typography**: Single system sans stack; fixed pixel scale (`11.5px` meta/hint, `12px` field label, `13px` control/body, `14–15px` card heading). Weight (`600` vs `500` vs `400`) + `theme.sub` opacity establish hierarchy. All dynamic counts/metrics use `font-variant-numeric: tabular-nums`.
- **Spacing**: 4px base grid (`6 / 8 / 10 / 12 / 14 / 16 / 20px`); tighter spacing inside toggle groups (`6–8px`), generous breathing room between major cards (`14px`).
- **Controls**:
  - Native `<label class="df-toggle-row">` + `.df-switch` pill (≥40px row height, keyboard focus-visible ring, clear ON/OFF contrast).
  - Native `<details class="df-adv-drawer">` + `<summary>` for collapsible advanced groups (zero custom JS focus traps, full keyboard support).
  - Consistent button affordance: single primary CTA (`保存...`) per card without inconsistent decorative emoji prefixes.
  - Concise human-first labels: describe what the switch does in plain Chinese; omit internal engineering codes (`P49 / S28 / M27`) from primary labels.

## Motion & Micro-Interactions (`emil-design-eng`)
- **Easing Tokens**: `--df-ease-out: cubic-bezier(0.23, 1, 0.32, 1)` for UI feedback/entrances/toggles, `--df-ease-in-out: cubic-bezier(0.77, 0, 0.175, 1)` for on-screen morphs. Never `transition: all` or `ease-in`.
- **Frequency Gate**:
  - High-frequency keyboard shortcut (`⌘K` command search): instant open/close with zero slow scale animations.
  - Pressable controls: `transform: scale(0.97)` on `:active` (160ms `var(--df-ease-out)`), `touch-action: manipulation`.
  - Toggle switches: subtle Apple-style thumb stretch on press (`18px -> 21px`), smooth 180ms slide.
  - Advanced drawers: live `.df-adv-count.is-lit` pill when ≥1 item is active; 160ms subtle fade-in on expand.
  - Toast confirmations: `@starting-style` 200ms short slide-in (`-4px -> 0`) with `role="status"` & `aria-live="polite"`.
- **Hover & Reduced Motion**:
  - All `:hover` lifts/highlights are gated behind `@media (hover: hover) and (pointer: fine)` to prevent sticky touch hover.
  - `@media (prefers-reduced-motion: reduce)` removes transforms and thumb stretch while keeping gentle color/opacity cues.
  - Every interactive element carries an explicit `:focus-visible` ring and icon-only buttons carry `aria-label`.
