# `dsh-dafeiyu-companion` 完整可开关功能表

> 来源：直接提取自 [lib/store.mjs](../lib/store.mjs)、[lib/memory-engine/index.mjs](../lib/memory-engine/index.mjs)、[lib/learning-engine/index.mjs](../lib/learning-engine/index.mjs)、[lib/tavern-persona.mjs](../lib/tavern-persona.mjs)、[lib/profile-manager.mjs](../lib/profile-manager.mjs)、[lib/admin-api.mjs](../lib/admin-api.mjs)。  
> 若需要完整非开关参数、全部 HTTP API 路由与 DSH 挂载规范，请一并查阅同目录的 [webui-rebuild-spec.md](./webui-rebuild-spec.md)。

---

## 0. 新 WebUI 写入规则速览

- **主配置读取**：`GET /api/dafeiyu/v1/snapshot` → `data.settings`
- **主配置写入**：`POST /api/dafeiyu/v1/settings`（深度合并，只传变更子树；**禁止提交 `persona`**，以免覆盖酒馆/人设实验室配置）
- **角色卡隔离头**：所有非跨卡请求均需附带 `X-Dafeiyu-Profile: <active_profile.id>`
- **密钥占位符**：后端对密钥字段返回 `'***'`，原样回传 `'***'` 时后端自动保留原密钥，不会误覆盖
- **子引擎独立配置**：
  - 记忆引擎：`GET /api/memory/config` · `PUT /api/memory/config`
  - 自学习引擎：`GET /api/learning/stats` · `PUT /api/learning/config`（**提交时必须剔除 `summaryProvider` 与 `embeddingProvider`**）
  - 酒馆人格：`GET /api/dafeiyu/v1/tavern/state` · `POST /api/dafeiyu/v1/tavern/save`

---

## 1. 全局总控

| 功能名称 | JSON 路径 | 类型 | 默认值 | 接口 | 说明 |
| --- | --- | --- | --- | --- | --- |
| 插件全局总开关 | `enabled` | boolean | `true` | `POST /api/dafeiyu/v1/settings` | 后端总控开关（旧 UI 未暴露） |

## 2. QQ 渠道与群聊生态（`onebot.*`）

| 功能名称 | JSON 路径 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| QQ 渠道总开关 | `onebot.enabled` | boolean | `false` | 启用/停用 OneBot v11 连接 |
| 连接模式 | `onebot.mode` | enum | `'forward'` | `'forward'`（正向 WS）/ `'reverse'`（反向 WS） |
| QQ 群聊总开关 | `onebot.group_enabled` | boolean | `true` | 是否允许参与白名单群聊 |
| 活跃窗口气氛自判 | `onebot.group_auto_judge_enabled` | boolean | `true` | 被唤醒后自动判断群话题相关性再决定是否接话 |
| 群聊精力值守护 | `onebot.group_energy_enabled` | boolean | `true` | 发言耗精力、随时间恢复，防刷屏（点名/@ 不受限） |
| 群聊零 Token 跟风复读 | `onebot.group_repeat_enabled` | boolean | `true` | P49：跟风复读或俏皮打断 |
| 群聊智能引用 | `onebot.group_smart_quote_enabled` | boolean | `true` | P48：被插楼时自动引用原消息，紧挨着不刷屏引用 |
| 群聊礼让静音 | `onebot.group_courtesy_mute_enabled` | boolean | `true` | P47：被点名闭嘴/别插嘴时礼让静音 8 分钟 |
| 过时回复新鲜度门控 | `onebot.group_freshness_gate_enabled` | boolean | `true` | P45：生成期间刷楼 ≥6 条时放弃过时回复 |
| 玩笑边界记忆 | `onebot.group_joke_boundary_enabled` | boolean | `true` | P51：群成员玩笑敏感度边界记忆（7 天半衰期） |
| 多 Bot 灌水保护 | `onebot.group_fish_guard_enabled` | boolean | `true` | S29：多 Bot 或高频灌水群自动闭嘴保护 |
| 群指令过滤 | `onebot.group_spam_cmd_filter_enabled` | boolean | `true` | S28：过滤群内非主人 `#签到/#抽奖` 等短指令 |
| 跨窗口递话/蹲人 | `onebot.group_relay_enabled` | boolean | `true` | P61：允许跨群/私聊递话并带回执 |
| 单人刷屏轮次闸门 | `onebot.group_turn_guard_enabled` | boolean | `true` | 限制群内单人高频连发触发回复 |
| Laya 群聊快速门控 | `onebot.laya_gate_enabled` | boolean | `false` | 与 `laya.enabled` 联动保存，本地 System-1 4 路仲裁 |

## 3. QQ 社交与空间（`qq_social.*`）

| 功能名称 | JSON 路径 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| 自动同步 QQ 在线状态 | `qq_social.auto_sync_status` | boolean | `true` | 作息/睡眠阶段变化时自动同步 QQ 状态 |
| 自动同步 QQ 个性签名 | `qq_social.auto_sync_signature` | boolean | `false` | 每日结合心情/节气自动更新一次个签 |
| 私聊「正在输入」提示 | `qq_social.typing_indicator_enabled` | boolean | `true` | 私聊生成回复时显示输入态心跳 |
| QQ 空间总开关 | `qq_social.qzone_enabled` | boolean | `true` | 允许读写、点赞、评论 QQ 空间说说 |
| 自动点赞主人说说 | `qq_social.qzone_auto_like_owner` | boolean | `true` | 发现主人新说说自动点赞 |
| 自动评论主人说说 | `qq_social.qzone_auto_comment_owner` | boolean | `false` | 发现主人新说说自动留一句短评 |

## 4. 微信无头虚拟屏渠道（`wechat.*`）

| 功能名称 | JSON 路径 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| 微信渠道总开关 | `wechat.enabled` | boolean | `false` | 手机无头虚拟屏微信通道（与 QQ 并存） |
| 主人微信合并至 QQ 会话 | `wechat.merge_owner_to_qq` | boolean | `true` | 共享上下文与记忆，回信仍原路发回微信 |
| 允许任意好友私聊 | `wechat.allow_all_private` | boolean | `true` | 关闭后仅响应 `allowed_private_names` |
| 启用微信群聊 | `wechat.group_enabled` | boolean | `true` | 是否响应微信群聊消息 |
| 允许任意微信群 | `wechat.allow_all_groups` | boolean | `true` | 关闭后仅响应 `allowed_group_names` |
| 自动读取入站图片/动画表情 | `wechat.read_images` | boolean | `true` | 收到图片通知自动抓图喂给多模态模型 |
| 允许发送表情包与梗图 | `wechat.send_stickers` | boolean | `true` | 通过固定相册流程在微信发图 |
| 虚拟屏 24 小时常驻保活 | `wechat.always_keep_vdisplay` | boolean | `true` | 热态发信约 3~5 秒，遇高优手机任务自动让路 |
| 发完自动退回微信首页 | `wechat.keep_wechat_home` | boolean | `true` | 确保后台系统通知栏持续触发 |

## 5. 对话体验、防稀释与上下文压缩（`chat.*`）

| 功能名称 | JSON 路径 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| 入站消息防抖合并 | `chat.debounce_enabled` | boolean | `true` | 语义防抖，合并用户连发短句 |
| 首字前实时补话打断 | `chat.pre_first_token_steering_enabled` | boolean | `true` | P31：模型出首字前收到补话自动打断重算 |
| 被动对话防复读纠偏 | `chat.passive_cadence_guard_enabled` | boolean | `true` | P38：0ms 节奏反惯性检测 |
| 撤回记忆环 | `chat.recall_vault_enabled` | boolean | `true` | P37：记住近 5 条撤回摘要，仅主人追问时轻声提 |
| 晚安收尾静默 | `chat.goodnight_silence_enabled` | boolean | `true` | 互道晚安后自动收尾不继续打扰 |
| 撤回后静默 | `chat.recall_silence_enabled` | boolean | `true` | 收到撤回事件默认静默不追问 |
| 多气泡分段发送 | `chat.segmentation_enabled` | boolean | `true` | 拆分为多条自然短消息依次发出 |
| 回复前表情回应 | `chat.pre_reply_reaction_enabled` | boolean | `false` | 回复前先给消息贴 QQ 表情 |
| 回复前表情模式 | `chat.pre_reply_reaction_mode` | enum | `'emotional_keep'` | `'emotional_keep'`（按情绪保留）/ `'processing_ack'`（发完撤回） |
| 戳一戳互动 | `chat.poke_enabled` | boolean | `true` | 响应戳一戳并按概率回戳 |
| 纯净陪伴防稀释模式 | `chat.pure_companion_tools` | boolean | `false` | 私聊仅挂轻量记忆/表情/话头工具，最大化人格浓度 |
| 群聊→私聊单向衔接 | `chat.cross_group_to_private` | boolean | `true` | 群公开话题自然衔接私聊（私聊永不反向泄密） |
| 三维连续情绪引擎 | `chat.emotion_engine_enabled` | boolean | `true` | F1：情绪演化、温度尾注与检索微调 |
| 跨平台受控认人 | `chat.people_align_enabled` | boolean | `true` | F2：QQ ↔ 贴吧 / B站 审批绑定熟人 |
| 自动上下文无损压缩 | `chat.compaction.enabled` | boolean | `true` | 超阈值自动压缩旧历史并写入不可变 DAG |

## 6. 生活作息、节律与灵魂档案（`life.*` / `soul_profile.*`）

| 功能名称 | JSON 路径 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| 午休小憩窗口 | `life.nap_enabled` | boolean | `true` | 每日午休时段进入小憩状态 |
| 每日自动生成节目单 | `life.auto_schedule_enabled` | boolean | `true` | 早晨自动规划当日作息与小活动 |
| 自动晚安日记 | `life.auto_diary_enabled` | boolean | `true` | 每日睡前自动写日记 |
| 自动清晨梦境 | `life.auto_dream_enabled` | boolean | `true` | 醒来自动生成梦境随记 |
| 睡眠回复闸门 | `life.sleep_rest_gate_enabled` | boolean | `false` | P3：睡着时非急事延后或带困意轻答，硬危机 100% 穿透 |
| 忙碌回复闸门 | `life.busy_reply_gate_enabled` | boolean | `false` | P5：忙碌时段简短先应一声，硬危机 100% 穿透 |
| 中国法定节假日联动 | `life.cn_holiday_sync_enabled` | boolean | `true` | P6：自动识别节假日与调休工作日 |
| 自主书架与遗忘回忆 | `life.bookshelf_enabled` | boolean | `true` | P11：阅读书架与艾宾浩斯遗忘曲线回忆 |
| 长期成长技能树 | `life.growth_tree_enabled` | boolean | `true` | P10：纯程序统计成长经验，零数值进 Prompt |
| 灵魂程序化行为档案 | `soul_profile.enabled` | boolean | `true` | P40：6 维白盒滑杆调制概率与节律，零数值进 Prompt |

## 7. 自主意识、主动联系与暖群（`proactive.*`）

| 功能名称 | JSON 路径 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| 主动联系总开关 | `proactive.enabled` | boolean | `true` | 所有主动联系与心跳调度总开关 |
| 单轨自主意识唤醒 | `proactive.unified_heartbeat_enabled` | boolean | `true` | 每次心跳仅自主挑选 1 件事做，大幅省 Token |
| 自适应主人作息时机 | `proactive.rhythm_adapt_enabled` | boolean | `true` | 学习主人活跃规律动态调整早安/晚安/搭话时机 |
| 早安问候 | `proactive.morning_greeting_enabled` | boolean | `true` | 贴合起床节奏主动问早 |
| 私聊睡前晚安 | `proactive.goodnight_enabled` | boolean | `true` | 睡前向主人主动道晚安 |
| 白名单群睡前晚安 | `proactive.group_goodnight_enabled` | boolean | `true` | 活跃白名单群睡前自然道晚安 |
| 饭点分享 | `proactive.meal_share_enabled` | boolean | `true` | 饭点主动关心或分享干饭日常 |
| 重要日期/纪念日提醒 | `proactive.anniversary_enabled` | boolean | `true` | 命中纪念日/生日主动提醒 |
| 未完话头跟进 | `proactive.followup_enabled` | boolean | `true` | 48h 内跟进未聊完的承诺或话头 |
| 空闲自主活动总开关 | `proactive.idle_enabled` | boolean | `true` | 长时间安静后触发空闲行为 |
| 空闲主动搭话 | `proactive.idle_chat_enabled` | boolean | `true` | 空闲时主动找主人闲聊 |
| 空闲逛贴吧读帖 | `proactive.idle_tieba_enabled` | boolean | `true` | 空闲自己刷贴吧见闻并去重 |
| 空闲见闻分享给主人 | `proactive.idle_share_to_owner` | boolean | `true` | 刷到有趣内容时分享给主人 |
| 空闲巡逛顺手学习 | `proactive.idle_learn_enabled` | boolean | `true` | 巡逛时自动提炼热梗与表达习惯 |
| 目标驱动后台自主探索 | `proactive.exploration_enabled` | boolean | `true` | P26：按主人兴趣或纪念日后台调研公开资料 |
| 天气剧变/灾害预警关心 | `proactive.weather_shift_alert_enabled` | boolean | `true` | P23：暴雨/台风/降温时主动关心 |
| 目的引擎（6 维驱动） | `proactive.purpose_engine_enabled` | boolean | `true` | F4：驱动演化、冷启动缓冲与同类话题 6h 冷却 |
| 白名单群冷场主动暖群 | `proactive.group_warm_enabled` | boolean | `true` | 群安静超阈值时主动冒泡暖群 |

## 8. 表情包、梗图与梗Wiki（`stickers.*` / `gengwiki.*`）

| 功能名称 | JSON 路径 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| 表情包总开关 | `stickers.enabled` | boolean | `true` | 表情包检索与发送总开关 |
| 允许 QQ 私聊发表情 | `stickers.allow_in_private` | boolean | `true` | 私聊表情权限 |
| 允许 QQ 群聊发表情 | `stickers.allow_in_group` | boolean | `true` | 群聊表情权限 |
| 概率自动兜底发图 | `stickers.auto_reply_enabled` | boolean | `true` | 模型未主动贴图时 0-Token 向量概率选图 |
| 表情语义向量检索 | `stickers.embedding_enabled` | boolean | `true` | 开启混合向量检索，关闭回退词法匹配 |
| 分包启用多选 | `stickers.enabled_packs` | `string[]` | 5 个默认包 | 按 `pack_id` 勾选启用/停用单个表情包 |
| 梗Wiki 总开关 | `gengwiki.enabled` | boolean | `true` | 梗Wiki 热梗库总开关（后端字段） |
| 聊天自动注入热梗背景 | `gengwiki.auto_inject` | boolean | `true` | 命中本地梗Wiki 词条时轻量提示含义与用法 |

## 9. 语音合成 TTS（`tts.*`）

| 功能名称 | JSON 路径 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| 语音合成总开关 | `tts.enabled` | boolean | `true` | 启用/关闭全部语音合成能力 |
| 优先云端 Breeze TTS | `tts.breeze_enabled` | boolean | `false` | 优先走 Breeze Blue 2.6 |
| 情绪自动生成语气指令 | `tts.breeze_auto_instructions` | boolean | `true` | 0 Token 按三维情绪自动推断 `instructions` |
| 云端失败回退本机 TTS | `tts.breeze_fallback_local` | boolean | `true` | 云端失败/欠费/超时自动回退本机服务 |
| 允许私聊发语音 | `tts.allow_in_private` | boolean | `true` | 私聊语音权限 |
| 允许群聊发语音 | `tts.allow_in_group` | boolean | `true` | 群聊语音权限 |
| 按概率自动转语音 | `tts.auto_voice_enabled` | boolean | `false` | 模型未主动调工具时按概率自动转语音 |
| 自动转语音同步发文字 | `tts.also_send_text` | boolean | `false` | 发语音时同时附带原文文字 |

## 10. 贴吧自治渠道（`tieba.*`）

| 功能名称 | JSON 路径 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| 贴吧渠道总开关 | `tieba.enabled` | boolean | `true` | 贴吧巡逛与互动总开关 |
| 允许文字回帖 | `tieba.permissions.reply` | boolean | `false` | 写入权限：在准回白名单吧回帖 |
| 允许带图回帖 | `tieba.permissions.image_reply` | boolean | `true` | 主楼回帖附带表情包或梗图 |
| 允许回复楼中楼 | `tieba.permissions.sub_reply` | boolean | `false` | 写入权限：回复楼中楼 |
| 允许主动发新帖 | `tieba.permissions.post` | boolean | `false` | 写入权限：在准发白名单吧发主题帖 |
| 允许每日签到 | `tieba.permissions.sign` | boolean | `true` | 自动每日贴吧签到 |
| 回复通知收件箱监测 | `tieba.permissions.inbox_monitor` | boolean | `false` | 定时轮询贴吧 @/回复通知 |
| 各吧说话风格学习 | `tieba.permissions.bar_style_learning` | boolean | `true` | 从逛吧内容中学习贴吧表达风格 |
| 分吧权限多选 | `tieba.autonomous_reply_bars` / `proactive_post_bars` / `learning_bars` | `string[]` | `[]` / `[]` / 3 吧 | 逐吧开关「准回 / 准发 / 准学」 |

## 11. B站刷站与互动渠道（`bilibili.*`）

| 功能名称 | JSON 路径 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| B站渠道与刷站总开关 | `bilibili.enabled` | boolean | `false` | B站刷站、收件箱监听与互动写入总开关 |
| 刷站信息流模式 | `bilibili.feed_mode` | enum | `'popular'` | `'popular'` / `'recommend'` / `'ranking'` / `'following'` / `'keyword'` |
| 每日 B站 Markdown 日报 | `bilibili.digest_enabled` | boolean | `true` | 自动生成每日刷站日报文件 |
| 字幕/热评自动学习 | `bilibili.auto_learn` | boolean | `true` | 提炼热梗/思维进入自学习引擎 |
| 私信作用范围 | `bilibili.dm_scope` | enum | `'allowlist'` | `'allowlist'`（仅白名单 UID）/ `'all'`（全部会话） |
| 允许视频下主动发评论 | `bilibili.permissions.comment` | boolean | `false` | 写入权限：主动评论视频 |
| 允许回复评论/@通知 | `bilibili.permissions.reply` | boolean | `false` | 写入权限：自动回复收件箱通知 |
| 允许评论/动态配图 | `bilibili.permissions.image_reply` | boolean | `true` | 附带抽象梗图或表情包 |
| 允许视频点赞 | `bilibili.permissions.like` | boolean | `false` | 写入权限：视频点赞 |
| 允许视频投币 | `bilibili.permissions.coin` | boolean | `false` | 写入权限：受每日上限保护 |
| 允许发布 B站动态 | `bilibili.permissions.dynamic` | boolean | `false` | 写入权限：发布动态 |
| 轮询回复/@通知收件箱 | `bilibili.permissions.inbox_monitor` | boolean | `false` | 定时拉取回复与 @ 通知 |
| 允许发送/回复 B站私信 | `bilibili.permissions.direct_message` | boolean | `false` | 写入权限：发 B站私信 |
| 轮询 B站私信收件箱 | `bilibili.permissions.dm_monitor` | boolean | `false` | 定时拉取 B站私信 |

## 12. 外部感知与多模态（`perception.*`）

| 功能名称 | JSON 路径 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| 天气数据源 | `perception.weather_provider` | enum | `'openmeteo'` | `'openmeteo'` / `'qweather'` |
| 安全读取公开网页 | `perception.web_fetch_enabled` | boolean | `true` | 允许 SSRF 安全校验后的公开网页抓取 |
| 入站图片预打标（MediaSense） | `perception.media_sense_enabled` | boolean | `true` | S1：纯图/短句配图预打标触发记忆与黑话召回 |
| GIF 4 帧时序拼图 | `perception.gif_storyboard_enabled` | boolean | `true` | P67：多帧动图抽 4 帧拼图送 VLM |
| 视觉识别压缩副本分离 | `perception.vision_compress_enabled` | boolean | `true` | S12：原图留底，压缩副本送 VLM 省 Token |
| QQ 办公文档自动解析 | `perception.office_doc_parse_enabled` | boolean | `true` | P69：解析 `.pdf/.docx/.xlsx/.pptx` 正文预览 |

## 13. 具身手机操控与安全沙箱（`phone.*`）

| 功能名称 | JSON 路径 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| 手机 ADB 操控总开关 | `phone.enabled` | boolean | `false` | 启用/停用本地 ADB 手机能力 |
| 动作反射闸门与结账二次确认 | `phone.action_gate_enabled` | boolean | `true` | F5/P75：无 LLM 反射拦截 + 支付 10 位码二次确认 |
| 始终挂载手机工具 | `phone.always_mount` | boolean | `false` | 关闭则按关键词动态挂载防人格稀释 |
| 允许敏感高危操作 | `phone.allow_sensitive_actions` | boolean | `false` | 高危：放行支付/银行/卸载等动作（默认关） |
| 后台虚拟屏子 Agent | `phone.subagent_enabled` | boolean | `true` | 启用 `dafeiyu_phone_task` 视觉多步任务 |
| 息屏后台运行模式 | `phone.screen_off_mode` | boolean | `true` | 保持物理黑屏运行并在结束后恢复休眠 |
| 任务完成主动 QQ 汇报 | `phone.notify_on_complete` | boolean | `true` | 后台任务结束后通过 QQ 汇报主人 |
| DroidCage 人工接管守卫 | `phone.takeover_guard_enabled` | boolean | `true` | 遇验证码/短信登录/支付密码挂起转人工 |
| DroidCage UI 文本 PII 脱敏 | `phone.pii_redaction_enabled` | boolean | `true` | 送 VLM 前自动打码手机号/身份证/银行卡/验证码/密码框 |

## 14. 记忆/自学习桥接与自动备份（`memory.*` / `learning.*` / `backup.*`）

| 功能名称 | JSON 路径 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| 主存储记忆开关 | `memory.enabled` | boolean | `true` | 后端总控字段 |
| 旧库兼容定时总结 | `memory.auto_summary_enabled` | boolean | `true` | 降级兜底与纪念日/旧表达兼容 |
| 近 3 小时即时状态防遗忘 | `memory.recent_fact_guard_enabled` | boolean | `true` | M27：短时近况防失忆锚点 |
| 习惯小本本条件注入 | `memory.habit_notebook_enabled` | boolean | `true` | S42：关系/条件/反例三元组条件命中注入 |
| 记忆总结模型来源 | `memory.summary_source` | enum | `'custom'` | `'custom'`（自定义/云端）/ `'host'`（DSH 宿主模型） |
| 主存储学习开关 | `learning.enabled` | boolean | `true` | 后端总控字段 |
| 自动采纳高置信度表达/黑话 | `learning.auto_adopt_enabled` | boolean | `true` | 关闭后全部进入人工审查队列 |
| 抗洗脑人格演变门槛 | `learning.anti_brainwash_enabled` | boolean | `true` | S41：满足 ≥N 次且 ≥M 天才允许改核心偏好 |
| 自学习总结模型来源 | `learning.summary_source` | enum | `'custom'` | `'custom'`（自定义端点）/ `'host'`（DSH 宿主模型） |
| 每日 SQLite 自动备份 | `backup.auto_enabled` | boolean | `true` | 每日定时 `VACUUM INTO` 一致性备份 |

## 15. AGI 门控、云端 API 与多协议热备（`laya.*` / `cloud_apis.*` / `transport.*`）

| 功能名称 | JSON 路径 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| Laya System-1 门控 | `laya.enabled` | boolean | `false` | 本地 mmBERT INT8 群聊门控（需同步写 `onebot.laya_gate_enabled`） |
| 云端 Embedding API | `cloud_apis.embedding.enabled` | boolean | `false` | 开启走云端向量，关闭/留空回退本机 |
| 云端情感 TTS API | `cloud_apis.tts.enabled` | boolean | `false` | 支持 IndexTTS 2.5 / Fish-Speech S2 / CosyVoice 3 / Qwen3-TTS / OpenAI 兼容 |
| 云端视觉 VLM API | `cloud_apis.vision.enabled` | boolean | `false` | 覆盖入站识图与手机虚拟屏 VLM |
| 云端后台总结 LLM API | `cloud_apis.summary.enabled` | boolean | `false` | 覆盖记忆提炼、夜间 Dreaming 与自学习挖掘 |
| QQ 多协议故障热备转移 | `transport.failover_enabled` | boolean | `false` | OneBot 掉线自动热切至备用通道 |
| Milky HTTP/SSE 备用通道 | `transport.milky_enabled` | boolean | `false` | 启用 Milky 协议适配器 |

## 16. 五阶段长期记忆引擎（`GET/PUT /api/memory/config`）

| 功能名称 | JSON 路径 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| 智能记忆引擎总开关 | `enabled` | boolean | `true` | 长期记忆提炼、向量召回与衰减维护 |
| 记忆隔离作用域 | `scopeMode` | enum | `'session'` | `'session'` / `'user'` / `'persona'` |
| 自动总结频率 | `summaryFrequency` | enum | `'standard'` | `'lean'`(16轮) / `'standard'`(10轮) / `'dense'`(6轮) |
| 16 维稳定人物断言提炼 | `enableAssertions` | boolean | `true` | 防玩笑入档，单值改口保留历史链 |
| 记忆提及反馈闭环 | `enableReactionFeedback` | boolean | `true` | M35：对方否认/尴尬自动降权为不主动提 |
| 知识图谱扩散加权 | `recall.enableGraphBoost` | boolean | `true` | 实体关系一跳与 PPR 扩散联想 |
| 核心记忆 30 分钟前缀冻结 | `recall.enableFrozenCore` | boolean | `true` | 冻结核心段字节稳住 Prompt Cache |
| CSLS 枢纽度去偏 | `recall.enableCsls` | boolean | `true` | 压制泛泛老印象霸榜 |
| Gumbel EVT 统计噪声门控 | `recall.enableEvtGate` | boolean | `true` | 相关性不显著时拒绝硬塞无关旧记忆 |
| 多路 RRF 融合排序 | `recall.enableRrf` | boolean | `true` | 综合语义、滑窗、权重与近期度一致融合 |
| 中文时间意图与阶梯退避 | `recall.enableTimeIntent` | boolean | `true` | 识别「昨晚/上周」精准按时间窗检索 |

## 17. 自学习引擎 v2（`GET /api/learning/stats` · `PUT /api/learning/config`）

| 功能名称 | JSON 路径 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| 自学习引擎总开关 | `enabled` | boolean | `true` | 自学习 v2 挖掘与注入总开关 |
| 黑话挖掘与注入 | `jargonEnabled` | boolean | `true` | 群聊/社区黑话自动发现与释义提示 |
| 表达风格与 Few-shot | `styleEnabled` | boolean | `true` | 学习自然表达样本并检索注入 |
| 人格渐进演化 | `personaEvolutionEnabled` | boolean | `true` | 基于长期互动生成人格微调提案 |
| 多用户社交好感度 | `affectionEnabled` | boolean | `true` | 按用户追踪互动好感度与关系等级 |
| 向量语义检索 | `vectorRecallEnabled` | boolean | `true` | 黑话/表达向量语义召回（后端字段） |
| 高置信度自动批准 | `autoApproveHighConfidence` | boolean | `false` | 达阈值免人工审查直接生效 |

## 18. 酒馆模块化人格 & 运行态瞬时开关

| 功能名称 | 字段 / 载荷 | 类型 | 默认值 | 接口 | 说明 |
| --- | --- | --- | --- | --- | --- |
| 酒馆模块化人格总开关 | `tavern.enabled` | boolean | `true` | `POST /api/dafeiyu/v1/tavern/save` | 关闭回退纯文本兼容模式 |
| 单个提示词积木开关 | `presets[i].blocks[j].enabled` | boolean | `true` | `POST /api/dafeiyu/v1/tavern/save` | 支持 `scenes[]` 分场景勾选与 `position` 切换 |
| 单条世界书启用开关 | `lorebook[k].enabled` | boolean | `true` | `POST /api/dafeiyu/v1/tavern/save` | 启用/停用关键词/正则触发条目 |
| 单条世界书常驻开关 | `lorebook[k].constant` | boolean | `false` | `POST /api/dafeiyu/v1/tavern/save` | 不依赖关键词每轮常驻注入 |
| 多角色卡按场景分流 | `{ enabled, qq_private, qq_group, wechat, tieba, bilibili }` | boolean + map | `false` | `POST /api/dafeiyu/v1/character-cards/routing` | 各渠道独立指派角色卡 |
| 单群 LLM 静音锁定 | `{ group_id, blocked }` | boolean | `false` | `POST /api/dafeiyu/v1/groups/llm` | 单独静音/恢复某个群的回复 |
| 主动联系临时暂停/恢复 | `{ hours, reason }` | action | 运行中 | `POST /api/dafeiyu/v1/proactive/pause` / `/resume` | 一键静音 N 小时或立即恢复 |
| 单条动态记忆永不衰减锁定 | `{ ...item, isLocked }` | boolean | `false` | `POST /api/memory/items` | 防止重要记忆被衰减归档 |
| 手动切换生活状态 | `{ stage }` | enum | `'awake'` | `POST /api/dafeiyu/v1/life/stage` | `'awake'` / `'napping'` / `'sleeping'` |
