# `dsh-dafeiyu-companion` WebUI 重构完整技术规格手册

> 本文档面向在独立会话中从零重构 `client.js` WebUI 的设计与开发人员，涵盖：
> 1. DSH 宿主挂载契约与前端安全/并发规则
> 2. 全部可开关项索引（详见同目录 [toggleable-features.md](./toggleable-features.md)）
> 3. 全部**非开关类数值 / 文本 / 列表 / 滑杆 / 密钥参数**
> 4. 全部 **HTTP API 路由全集**（`/api/dafeiyu/v1/*`、`/api/memory/*`、`/api/learning/*`）
> 5. `GET /api/dafeiyu/v1/snapshot` 返回结构与字段名避坑指南

---

## 一、DSH 插件客户端挂载契约（不可破坏）

`package.json` 已声明：
- `"exports": { "./client": "./client.js" }`
- `"dsh.client": { "platform": "web", "inject": ["@deepseek-ai/dsh-client-ui-renderer", "@deepseek-ai/dsh-client-ui-settings-plugins", "@deepseek-ai/dsh-client-locale"] }`

`client.js` 必须采用 DSH 浏览器模块加载器格式（无需构建或经打包输出为单文件）：

```js
window.__ModuleLoader__.load({
  id: 'dsh-dafeiyu-companion',
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });

    const React = require('react');
    const PANEL_ID = 'dafeiyu-companion';

    function apply(ctx) {
      const disposers = [];
      const safe = (label, fn) => {
        try { const off = fn(); if (typeof off === 'function') disposers.push(off); }
        catch (err) { console.error('[dsh-dafeiyu-companion] ' + label + ' failed:', err); }
      };
      // 1. 左侧栏入口图标
      safe('sidebar.panellist', () => ctx.slots.inject('sidebar.panellist', () =>
        ctx.slots.register({ name: 'sidebar.panellist', id: PANEL_ID, order: 3, label: () => '大肥鱼小屋' }, SidebarIcon)));
      // 2. 主全屏页面
      safe('main', () => ctx.slots.inject('main', () =>
        ctx.slots.register({ name: 'main', key: PANEL_ID }, FullPageComponent)));
      // 3. 设置页分节
      safe('settings.section', () => ctx.slots.inject('settings.section', () =>
        ctx.slots.register({ name: 'settings.section', id: PANEL_ID, order: 7, label: () => '大肥鱼陪伴' }, FullPageComponent)));
      // 4. 插件配置页嵌入
      safe('plugins.bundle.config', () => ctx.slots.inject('plugins.bundle.config', () =>
        ctx.slots.register({ name: 'plugins.bundle.config', key: 'dsh-dafeiyu-companion' }, MainPanelComponent)));
      return () => { for (const off of disposers.splice(0).reverse()) { try { off(); } catch {} } };
    }

    exports.name = 'dsh-dafeiyu-companion-client';
    exports.inject = ['slots'];
    exports.apply = apply;
    return module.exports;
  },
});
```

### 前端工程红线（务必遵守）
1. **角色卡隔离头**：所有角色卡作用域下的请求（`/api/dafeiyu/v1/*`、`/api/memory/*`、`/api/learning/*`，除 `/character-cards/*` 外）必须携带 `X-Dafeiyu-Profile: <activeCard.id>`；切换角色卡时需用 `AbortController` 取消在途旧请求，并清空所有角色卡本地缓存与扫码轮询定时器。
2. **禁止在 `POST /settings` 中回传 `persona`**：人格正文由酒馆引擎（`/tavern/save`）与人设实验室（`/persona-lab/apply`）管理，`POST /settings` 仅提交已修改的配置子树（后端深合并）。
3. **非设置操作的刷新不覆盖脏表单**：点击「触发主动联系 / 刷新天气 / 写日记」等按钮后重新拉取 `/snapshot` 时，只更新未被用户修改的表单字段，严禁丢失用户尚未点击保存的修改。
4. **密钥脱敏回传安全**：后端对含 `token|key|secret|cookie|password|private_key` 的字段脱敏为 `'***'`；输入框回传 `'***'` 时后端自动保留原值，留空则会清空。
5. **自学习配置保存剔除 Provider**：`PUT /api/learning/config` 提交前必须剔除 `summaryProvider` 与 `embeddingProvider`，防止将脱敏或旧 provider 写死进 `learning-engine.sqlite`。
6. **禁止在 render 函数体发起请求**：所有数据拉取放进 `useEffect` + Ref 防重入，禁止失败时无限重试循环。
7. **外部链接与转义**：外链统一加 `target="_blank" rel="noopener noreferrer"`，动态 URL 参数（如 `bvid`、`id`）全部 `encodeURIComponent()`；严禁未转义的 `innerHTML`。

---

## 二、可开关功能清单（134 项）

完整 18 个模块开关表见同目录 **[toggleable-features.md](./toggleable-features.md)**。

---

## 三、全量非开关配置参数表（数值 / 文本 / 列表 / 滑杆 / 密钥）

除特别注明外，以下参数均从 `GET /api/dafeiyu/v1/snapshot` 的 `settings` 读取，通过 `POST /api/dafeiyu/v1/settings` 写入。

### 3.1 QQ / OneBot 连接与群聊参数 (`onebot.*`)
| 路径 | 类型 | 默认值 | 说明 / 建议范围 |
| --- | --- | --- | --- |
| `onebot.url` | string | `'ws://127.0.0.1:3001'` | 正向 WS 地址 |
| `onebot.reverse_host` | string | `'127.0.0.1'` | 反向 WS 监听地址 |
| `onebot.reverse_port` | number | `6199` | 反向 WS 监听端口 |
| `onebot.access_token` | secret | `''` | OneBot 鉴权 Token |
| `onebot.owner_qq` | string | `''` | 主人 QQ 号 |
| `onebot.allowed_private_qqs` | `string[]` | `[]` | 额外允许私聊 QQ 号白名单 |
| `onebot.allowed_group_qqs` | `string[]` | `[]` | 允许参与的 QQ 群白名单 |
| `onebot.group_address_names` | `string[]` | `['小鲸鱼','大肥鱼','鲸鱼娘','小鱼']` | 群内点名唤醒昵称列表 |
| `onebot.group_reply_probability` | number | `0.72` | 旁听自然接话采样概率 `0..1` |
| `onebot.group_air_guard_max_turns` | number | `5` | 空气护栏：连续主动接话上限 |
| `onebot.group_engagement_minutes` | number | `12` | 被 @/点名唤醒后的活跃旁听时长（分钟） |
| `onebot.group_mention_debounce_ms` | number | `0` | 点名防抖（ms） |
| `onebot.group_debounce_ms` | number | `0` | 旁听合并防抖（ms） |
| `onebot.group_energy_regen_per_min` | number | `5` | 群聊精力每分钟恢复值 |
| `onebot.group_energy_min_reply` | number | `25` | 自主接话最低精力门槛 |

### 3.2 微信虚拟屏参数 (`wechat.*`)
| 路径 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `wechat.self_name` | string | `''` | 机器人自身微信昵称（过滤回声与识别 @我） |
| `wechat.owner_name` | string | `''` | 主人的微信备注或昵称 |
| `wechat.allowed_private_names` | `string[]` | `[]` | 好友私聊白名单 |
| `wechat.blocked_private_names` | `string[]` | `['微信团队','微信支付',...]` | 好友私聊黑名单 |
| `wechat.allowed_group_names` | `string[]` | `[]` | 微信群白名单 |
| `wechat.blocked_group_names` | `string[]` | `[]` | 微信群黑名单 |
| `wechat.poll_interval_ms` | number | `1000` | 通知栏轮询间隔（ms，≥1000） |
| `wechat.send_idle_release_ms` | number | `25000` | 非常驻模式下发信后虚拟屏保留时长（ms） |
| `wechat.display_width` / `display_height` / `display_density` | number | `720 / 1600 / 280` | 虚拟屏分辨率与 DPI |

### 3.3 对话、分段、压缩与替换规则 (`chat.*`)
| 路径 | 类型 | 默认值 | 说明 / 范围 |
| --- | --- | --- | --- |
| `chat.agent_preset_id` | string | `'chat'` | DSH Agent 模式预设 ID |
| `chat.debounce_min_ms` / `debounce_max_ms` / `debounce_total_cap_ms` | number | `3500 / 5500 / 12000` | 防抖窗口下限/上限/总封顶（ms） |
| `chat.segment_max_parts` | number | `4` | 单轮最多拆分气泡数 `1..8` |
| `chat.segment_min_chars` | number | `5` | 拆分最小字数 |
| `chat.segment_gap_ms` | number | `1000` | 气泡间停顿（ms，`0..10000`） |
| `chat.pre_reply_emoji_id` | number | `212` | QQ 表情回应 ID |
| `chat.poke_back_probability` | number | `0.4` | 被戳后回戳概率 `0..1` |
| `chat.dynamic_context_budget` | number | `800` | 动态上下文注入字数预算 `500..2600` |
| `chat.replacement_rules` | `{find,replace,regex}[]` | `[]` | 出口替词规则（UI 可按每行 `原词=>替词` 编辑） |
| `chat.compaction.thresholdRatio` | number | `0.12` | 自动压缩触发窗口占比 `0.03..0.8`（UI 按百分比 `3..80%` 显示） |
| `chat.compaction.retainTokens` | number | `15000` | 压缩后保留最近原文 tokens `1000..120000` |
| `chat.compaction.maxTokens` | number | `6000` | 交接摘要最大 tokens `500..16384` |

### 3.4 生活作息、灵魂档案与备份 (`life.*`, `soul_profile.*`, `backup.*`)
| 路径 | 类型 | 默认值 | 说明 / 范围 |
| --- | --- | --- | --- |
| `role_name` | string | `'小鲸鱼'` | 角色显示名 |
| `life.city` / `life.location` | string | `'北京'` / `'101010100'` | 所在城市名与和风城市编码 |
| `life.sleep_hour` / `life.wake_hour` | number | `23` / `8` | 睡觉/起床小时 `0..23` |
| `life.nap_start_hour` / `life.nap_end_hour` | number | `13` / `14` | 午休起止小时 `0..23` |
| `life.quiet_start_hour` / `life.quiet_end_hour` | number | `1` / `8` | 免打扰起止小时 `0..23` |
| `life.wakeup_grace_minutes` | number | `30` | 起床缓冲分钟 |
| `life.energy_decay_per_hour` / `energy_recover_sleep_per_hour` | number | `2.5` / `11` | 精力每小时消耗 / 睡眠恢复速率 |
| `soul_profile.curiosity_rate` | slider | `0.45` | 好奇与探索欲 `0..1` |
| `soul_profile.night_owl_level` | slider | `0.35` | 夜猫子系数 `0..1` |
| `soul_profile.poke_back_bias` | slider | `0.45` | 回戳积极度 `0..1` |
| `soul_profile.chattiness` | slider | `0.55` | 群聊活跃度 `0..1` |
| `soul_profile.tease_playfulness` | slider | `0.50` | 群聊玩心/接梗倾向 `0..1` |
| `soul_profile.sticker_affinity` | slider | `0.45` | 表情包亲和度 `0..1` |
| `backup.retention_count` | number | `10` | SQLite 备份最多保留份数 |

### 3.5 主动联系与暖群 (`proactive.*`)
| 路径 | 类型 | 默认值 | 说明 / 范围 |
| --- | --- | --- | --- |
| `proactive.heartbeat_interval_minutes` | number | `45` | 单轨自主唤醒间隔（分钟，`15..360`） |
| `proactive.min_interval_minutes` | number | `90` | 两次主动联系最小间隔（分钟） |
| `proactive.daily_limit` | number | `5` | 每日主动联系上限 |
| `proactive.evening_quota_reserve` | number | `1` | 18:00 前为晚间预留额度 `0..2` |
| `proactive.max_unanswered_private` | number | `2` | 连续未回应几次后暂缓搭话 `1..5` |
| `proactive.followup_window_hours` | number | `48` | 未完话头有效窗口（小时） |
| `proactive.idle_after_minutes` | number | `30` | 安静多久后进入空闲自主活动（分钟） |
| `proactive.idle_tieba_bars` | `string[]` | `['图拉丁','抗压背锅','孙笑川']` | 空闲逛吧列表 |
| `proactive.group_warm_idle_minutes` | number | `120` | 群冷场判定时长（分钟，≥10） |
| `proactive.group_warm_cooldown_minutes` | number | `180` | 同群两次暖群最小冷却（分钟，≥15） |
| `proactive.group_warm_daily_limit` | number | `2` | 单群每日暖群上限 |
| `proactive.group_warm_max_unanswered` | number | `1` | 连续暖群无人接话停发上限 |
| `proactive.group_warm_groups` | `string[]` | `[]` | 限定暖群群号（留空默认全部白名单群） |

### 3.6 表情包、梗Wiki、QQ 空间、TTS (`stickers.*`, `gengwiki.*`, `qq_social.*`, `tts.*`)
| 路径 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `stickers.private_probability` / `group_probability` | slider | `0.45` / `0.35` | 私聊/群聊概率兜底发图 `0..1` |
| `stickers.min_score` | slider | `0.46` | 语义最低匹配度 `0.15..0.75` |
| `stickers.cooldown_seconds` | number | `15` | 连续发图冷却秒数 |
| `stickers.embedding_api_base` / `embedding_model` / `embedding_api_key` | string / secret | `'http://127.0.0.1:11435/v1'` / `'bge-base-zh-v1.5'` | 表情向量端点与模型 |
| `gengwiki.api_base` / `api_key` / `cache_ttl_minutes` | string / secret / number | `'https://api.gengwiki.com'` / `''` / `30` | 梗Wiki 端点、可选 Key 与缓存 TTL |
| `qq_social.qzone_default_right` | enum | `4` | 发说说可见范围：`1`所有人 / `4`好友 / `64`仅自己 |
| `tts.api_base` | string | `'http://127.0.0.1:9880'` | 本机离线兜底 TTS 地址 |
| `tts.breeze_api_base` / `breeze_api_key` / `breeze_model_id` | string / secret | `'https://api.breeze.blue'` / `''` / `'breeze-tts-2.6'` | Breeze TTS 端点、密钥与模型 |
| `tts.breeze_voice_id` / `breeze_voice_pool` | string / array | `''` / `[]` | 克隆音色 ID（支持逗号分隔随机轮换）或加权音色池 |
| `tts.breeze_default_instructions` | string | `''` | 基础语气底色指令 |
| `tts.breeze_timeout_ms` | number | `20000` | 云端单次超时（ms，`5000..60000`） |
| `tts.private_probability` / `group_probability` | number | `0.2` / `0.1` | 自动转语音概率 `0..1` |
| `tts.max_chars` / `cooldown_seconds` | number | `100` / `30` | 单条最大字数 `20..240` / 冷却秒数 |

### 3.7 贴吧与 B站参数 (`tieba.*`, `bilibili.*`)
| 路径 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `tieba.bars` | `string[]` | `['图拉丁','抗压背锅','孙笑川']` | 关注贴吧列表（自动去末尾「吧」字） |
| `tieba.image_reply_probability` | slider | `0.35` | 贴吧回帖兜底配图概率 `0..1` |
| `tieba.limits.hourly_write_limit` / `min_write_interval_seconds` | number | `6` / `120` | 每小时写上限 / 两次写最小间隔（秒） |
| `tieba.browse_interval_minutes` / `interact_interval_minutes` / `proactive_post_interval_hours` | number | `60` / `30` / `12` | 轨道 A 读帖 / 轨道 B 回帖 / 主动发帖冷却 |
| `bilibili.keywords` | `string[]` | `['DeepSeek','AI','整活','猫meme']` | 关键词搜索刷站词表 |
| `bilibili.scroll_interval_minutes` / `max_videos_per_scroll` | number | `90` / `2` | 刷站周期（分钟，≥15）/ 单轮最多视频数 |
| `bilibili.owner_uid` | string | `''` | 主人 B站数字 UID（打通跨平台记忆） |
| `bilibili.dm_allowed_uids` | `string[]` | `[]` | B站私信白名单 UID 列表 |
| `bilibili.limits.write_daily` / `coin_daily` | number | `10` / `2` | 每日评论互动上限 / 每日投币上限 |

### 3.8 外部感知、手机操控、记忆/学习抗洗脑、AGI 路由与云端 API
| 路径 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `perception.qweather_host` / `qweather_api_key` | string / secret | `''` | 和风天气自定义域名与 Key |
| `perception.news_rss_url` | string | `'https://daily.juya.uk/rss.xml'` | RSS 资讯源地址 |
| `perception.vision_max_dim` | number | `1024` | 视觉压缩副本最大边长 `512..2048` |
| `perception.vision_api_base` / `vision_model` / `vision_api_key` | string / secret | `''` | 独立入站识图 VLM 配置（留空复用手机 VLM） |
| `phone.adb_path` / `serial` | string | `'adb'` / `'127.0.0.1:5555'` | ADB 可执行路径与设备序列号 |
| `phone.max_actions_per_minute` | number | `20` | 手机动作速率上限 |
| `phone.allowed_packages` / `blocked_packages` | `string[]` | `[]` | 常规应用包名白/黑名单 |
| `phone.app_jail_allowlist` / `app_jail_denylist` | `string[]` | `[]` | DroidCage 模型外强安全白/黑名单（非空白名单严格精确放行） |
| `phone.display_width` / `display_height` / `max_steps` / `task_timeout_sec` | number | `720 / 1600 / 12 / 180` | 虚拟屏尺寸、最大步数 `3..30`、超时 `30..600s` |
| `phone.vision_api_base` / `vision_model` / `vision_api_key` | string / secret | `'http://127.0.0.1:3020/v1'` / `''` | 手机子 Agent 视觉模型端点 |
| `learning.anti_brainwash_min_occurrences` / `anti_brainwash_min_days` | number | `3` / `30` | 抗洗脑最少独立经历次数 `1..10` / 跨越天数 `1..180` |
| `laya.endpoint` / `laya.timeout_ms` | string / number | `'http://127.0.0.1:11436'` / `1200` | Laya 门控服务地址与超时 `200..5000ms` |
| `brain.daily_budget_cny` | number | `0` | 每日软预算（元，0=不限，达 80% 将 `standard` 降级至 `simple`） |
| `brain.tiers.{simple,standard,complex,multimodal}.{provider,model}` | string | `''` | 4 级语义复杂度分流路由（留空走宿主默认） |
| `cloud_apis.{embedding,tts,vision,summary}.{provider,base_url,api_key,model,voice}` | string / secret | 见上 | 统一云端 API 配置中心（`tts.provider` 支持 `indextts`/`fish_speech`/`cosyvoice3`/`qwen3_tts`/`openai_compat`） |
| `transport.milky_base_url` / `milky_access_token` | string / secret | `''` | Milky 备用传输通道地址与令牌 |

### 3.9 子引擎独有数值参数
- **自学习引擎 (`PUT /api/learning/config`)**：`autoApproveThreshold` (`0.88`, `0.5..1`), `batchMinMessages` (`10`, `2..100`), `jargonMinOccurrences` (`2`, `1..20`), `batchIntervalMinutes` (`20`), `maxInjectedJargon` (`4`), `maxInjectedStyles` (`3`), `maxInjectedPersonaPatches` (`5`)。
- **酒馆人格 (`POST /api/dafeiyu/v1/tavern/save`)**：`tavern.active_preset_id`, `tavern.lorebook_budget` (`600`), 积木 `order`/`title`/`content`/`scenes`/`position`，世界书 `keys[]`/`regex`/`priority`/`content`。

---

## 四、全部 HTTP API 路由全集

### 4.1 主管理网关（前缀 `/api/dafeiyu/v1`）

#### A. 快照、配置与多角色卡
- `GET /snapshot` — 拉取全量面板状态快照
- `POST /settings` — 深度合并保存主设置
- `GET /character-cards` — 列出所有角色卡与模板
- `POST /character-cards/create` — 创建独立角色卡 `{ name, avatar_emoji, tagline, mode, template_id, inherit_connections, copy_media_assets, switch_now, breeze_voice_id, breeze_default_instructions, persona }`
- `POST /character-cards/switch` — 热切换全局角色卡 `{ id }`
- `POST /character-cards/update` — 修改角色卡名称/图标/简介 `{ id, name, avatar_emoji, tagline, sync_role_name }`
- `POST /character-cards/delete` — 安全归档删除非默认角色卡 `{ id }`
- `POST /character-cards/routing` — 更新按场景分流配置 `{ enabled, qq_private, qq_group, wechat, tieba, bilibili }`

#### B. 生活、作息、主动联系与探索
- `POST /life/stage` — 切换生活状态 `{ stage: 'awake'|'napping'|'sleeping' }`
- `POST /schedule/refresh` — 刷新今日节目单
- `POST /weather/refresh` — 立即拉取实况天气
- `POST /dates` — 新增/删除纪念日 `{ title, month, day }` 或 `{ operation: 'delete', id }`
- `POST /diaries` — 手动写日记/梦境 `{ kind: 'diary'|'dream', content }`
- `POST /diaries/auto` — 立即生成今日晚安日记或清晨梦境 `{ kind: 'diary'|'dream' }`
- `POST /proactive/test` — 手动触发一次主动联系
- `POST /proactive/heartbeat` — 立即执行 1 次单轨自主意识唤醒
- `POST /proactive/pause` / `POST /proactive/resume` — 暂停主动联系 `{ hours, reason }` / 恢复
- `GET /exploration/list` · `POST /exploration/add` · `POST /exploration/run` · `POST /exploration/delete` — 自主兴趣探索队列管理
- `GET /bookshelf/list` · `POST /bookshelf/add` · `POST /bookshelf/read` · `POST /bookshelf/delete` — 自主书架 CRUD 与推进阅读

#### C. 人格、人设实验室、主人画像、习惯与跨平台认人
- `GET /tavern/state` · `POST /tavern/save` · `POST /tavern/preview` · `GET /tavern/export-card` · `POST /tavern/import-card` — 酒馆式模块化人格完整链路
- `GET /persona-lab/meta` · `POST /persona-lab/preview` · `POST /persona-lab/chat` · `POST /persona-lab/eval` · `POST /persona-lab/apply` · `POST /persona-lab/restore` — 人设实验室沙盒、A/B 评测、应用与快照回滚
- `POST /profile` — 更新主人关系画像 `{ target_qq, preferred_call, relationship, weight, notes }`
- `POST /core-memory` — 增删核心钉选记忆 `{ label, content }` / `{ operation: 'delete', id }`
- `GET /habits/list` · `POST /habits/upsert` · `POST /habits/delete` — 习惯小本本三元组管理
- `GET /persona/anti-brainwash` · `POST /persona/anti-brainwash/delete` — 抗洗脑观察队列管理
- `POST /people/align/propose` · `POST /people/align/approve` · `POST /people/align/reject` — 跨平台身份对齐审批

#### D. QQ 渠道、递话、语音与微信
- `POST /groups/llm` — 单群静音锁定 `{ group_id, blocked }`
- `POST /groups/warm-test` / `POST /groups/goodnight-test` — 群聊暖群 / 群晚安测试 `{ group_id }`
- `GET /relay/list` · `POST /relay/create` · `POST /relay/cancel` — 跨窗口递话/蹲人任务管理
- `POST /qq/signature` — 立即修改 QQ 个性签名 `{ text }`
- `POST /qq/status` — 切换 QQ 在线状态 `{ mode: 'std'|'diy', status, face_id, wording }`
- `GET /qq/qzone/feeds` · `POST /qq/qzone/post` · `POST /qq/qzone/like` · `POST /qq/qzone/comment` — QQ 空间动态读写赞评
- `GET /qq/custom-faces` · `POST /qq/custom-faces/add` · `POST /qq/custom-faces/sync` — QQ 收藏表情拉取/存入/导入向量库
- `POST /tts/test` — 语音试听与发 QQ 测试 `{ text, instructions, send_to_qq }`
- `GET /wechat/status` · `POST /wechat/poll-now` · `POST /wechat/test-send` · `POST /wechat/test-image` — 微信虚拟屏状态与发信/发图调试
- `GET /transport/status` — OneBot / Milky 多协议热备状态

#### E. 表情包、抽象梗图、梗Wiki、Meme 工坊与全域图片库
- `GET /stickers/list` · `GET /stickers/preview?id=` · `POST /stickers/upload` · `POST /stickers/delete` · `POST /stickers/import-local` · `POST /stickers/rebuild-embeddings` · `POST /stickers/batch-annotate`
- `GET /memes/list` · `GET /memes/preview?id=` · `POST /memes/upload` · `POST /memes/delete` · `POST /memes/rebuild-vectors`
- `GET /memes/forge/templates` · `POST /memes/forge/generate` — Meme 工坊 5 套模板实时造图
- `GET /gengwiki/status` · `POST /gengwiki/refresh` — 梗Wiki 状态与增量刷新
- `GET /media-library` · `POST /media-library` · `POST /media-library/sync-phone` · `POST /media-library/delete` — 全域图片库与手机相册双向同步
- `GET /visual-memories` · `POST /visual-memories` · `POST /visual-memories/delete` — 视觉记忆薄适配接口

#### F. 贴吧与 B站渠道
- `POST /tieba/login/start` · `POST /tieba/login/poll` · `POST /tieba/login/cancel` · `POST /tieba/cookie` · `POST /tieba/verify` · `POST /tieba/sign` · `POST /tieba/inbox` · `POST /tieba/clear-backoff` · `POST /tieba/reply` · `POST /tieba/post` · `POST /idle/tieba` · `POST /idle/tieba-interact`
- `GET /bilibili/status` · `POST /bilibili/login/start` · `POST /bilibili/login/poll` · `POST /bilibili/login/cancel` · `POST /bilibili/cookie` · `POST /bilibili/verify` · `POST /bilibili/logout` · `POST /bilibili/clear-backoff` · `GET /bilibili/digests` · `POST /bilibili/scroll` · `POST /bilibili/inbox` · `POST /bilibili/dm/inbox` · `POST /bilibili/dm/send`

#### G. 手机操控、记忆诊所、上下文压缩、AGI 运维与安全
- `POST /phone/probe` · `POST /phone/action` · `GET /phone/subagent/status` · `POST /phone/subagent/start` · `POST /phone/subagent/cancel` · `GET /phone/subagent/frame`
- `GET /memory/clinic` · `POST /memory/clinic/repair` · `GET /memory/mutations` · `POST /memory/mutations/rollback` · `GET /memory/export-jsonl` · `POST /memory/import-jsonl` · `POST /memory/import-chat` · `POST /memories/sync-v5`
- `POST /security/nonce` · `POST /memories/purge-user` — 一次性 Nonce 两步擦除指定用户全量记忆
- `GET /compaction/status` · `POST /compaction/settings` · `POST /compaction/compact` · `GET /compaction/dag`
- `GET /agi/laya-health` · `POST /agi/dream` · `POST /agi/slop-scan` · `POST /agi/eval-benchmark`
- `POST /backup/create`

### 4.2 五阶段记忆引擎接口（前缀 `/api/memory`）
| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/health` | 健康指标（`pinnedMemories` / `activeMemories` / `pendingTurns` / `entityCount`） |
| `GET` / `PUT` | `/config` | 读写记忆引擎配置 |
| `GET` | `/items` | 分页筛选记忆（支持 `personaId`/`layer`/`status`/`memoryType`/`sourceGroup`/`clarity`/`keyword`/`includeFacets`/`limit`/`offset`） |
| `POST` | `/items` | 新增或更新记忆（含锁定 `isLocked`） |
| `DELETE` | `/items/:id` | 删除记忆（`?soft=1` 软归档） |
| `POST` | `/recall-test` | 语义召回调试与打分明细 `{ personaId, sessionId, query }` |
| `POST` | `/summarize` | 立即触发待总结缓冲提炼 |
| `POST` | `/maintenance` | 执行衰减清理维护 |
| `POST` | `/dream` | 触发三阶段夜间 Dreaming 巩固 |
| `GET` | `/scenes` / `/tom` / `/experiences` | 读取跨天故事场景 / ToM 心智信念 / 避坑经验库 |
| `POST` | `/experiences` | 手动写入一条避坑经验 |
| `GET` | `/graph` | 知识图谱节点与边（供 2D/3D Canvas 渲染） |
| `GET` | `/traces` | 近期召回追踪日志 |
| `GET` / `POST` / `DELETE` | `/grants` / `/grants/:id` | 外部只读凭证签发与吊销 |

### 4.3 自学习引擎 v2 接口（前缀 `/api/learning`）
| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/stats` | 汇总统计 `stats`、脱敏配置 `config` 与最近批次 `recentBatches` |
| `GET` / `PUT` | `/config` | 读写自学习配置（**PUT 时务必剥离 `summaryProvider` 与 `embeddingProvider`**） |
| `GET` | `/reviews?status=pending` | 统一待审队列（`jargon` / `styles` / `persona`） |
| `POST` | `/reviews/batch` | 批量审批 `{ type: 'jargon'|'style'|'persona', ids: [], action: 'approve'|'reject' }` |
| `GET` / `POST` | `/jargon` | 黑话列表查询与新增/编辑 |
| `POST` / `DELETE` | `/jargon/:id/(approve|reject)` / `/jargon/:id` | 黑话单条审批与删除 |
| `GET` / `POST` | `/styles` | 表达/Few-shot 样本查询与新增 |
| `POST` / `DELETE` | `/styles/:id/(approve|reject|penalize)` / `/styles/:id` | 表达样本审批、负反馈降权与删除 |
| `GET` / `POST` | `/persona/reviews` | 人格演化提案列表（含 `backups`）与手动新增 |
| `POST` / `DELETE` | `/persona/reviews/:id/(approve|reject|revert)` / `/:id` | 人格提案审批、拒绝、回滚与删除 |
| `POST` | `/persona/backups/:id/restore` | 恢复指定人格快照备份 |
| `POST` | `/distill-mindsets` | 主动提炼思维模式 |
| `GET` / `POST` | `/affection` | 多用户社交好感度档案查询与手动调整 |
| `POST` | `/run` | 立即触发一轮自学习挖掘 |
| `POST` | `/migrate-legacy` | 迁移旧版学习卡 |
| `POST` | `/preview-injection` | 测试回复前注入效果 `{ query, scopeId, userId }` |
| `POST` | `/rebuild-vectors` | 重建黑话与表达向量 |

---

## 五、`GET /api/dafeiyu/v1/snapshot` 关键字段避坑表

重构新 WebUI 时直接对接以下真实字段名，可避免全部历史前后端错配：

- **待审学习条目总数**：`learning_v2_stats.totalPendingReviews`（不是 `pendingReviews`）
- **QQ 主动消息正文**：`proactive[i].result_text`（不是 `sent_text`）
- **QQ 撤回时间戳**：`recalls[i].recalled_at`（不是 `created_at`）
- **B站已看视频 UP 主**：`bilibili_watched[i].author`（不是 `up_name`）
- **DAG 节点摘要**：`n.summaryL0`（`GET /compaction/dag`）
- **三阶段 Dreaming 返回**：`result.light.clinicRepaired`、`result.rem.scenesCreated`、`result.deep.promotedIds.length`
- **ToM 信念佐证次数**：`tier_telemetry.tom_beliefs[i].evidence.length`
- **避坑经验触发线索**：`tier_telemetry.experiences[i].triggerCue`
- **当前角色卡会话前缀**：`character_cards.active_profile.session_prefix`（拼私聊 sessionId 为 `${prefix}-qq-private-${ownerQq}`，勿硬编码 `dafeiyu`）
- **云端 API 生效态**：`cloud_resolved.{embedding,tts,vision,summary}`（含 `{ mode: 'cloud'|'local', provider, baseUrl, model, voice }`）
- **每日费用估算**：`tier_telemetry.cost_cny.{actualCny, savedByCacheCny, periodLabel}`
