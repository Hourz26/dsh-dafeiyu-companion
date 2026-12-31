// Complete searchable index of all 134 toggles (18 modules) + workbenches
// Powers instant Ctrl/Cmd+K global search & direct toggle/navigation.

export const FEATURE_INDEX = [
  // 1. 全局总控 & 活动记录
  { path: 'enabled', label: '插件全局总开关', desc: '后端总控开关', domain: 'home', tab: 'overview', kind: 'settings-bool' },
  { path: 'idle_activities', label: '大肥鱼活动记录与收发件箱', desc: '单轨唤醒、贴吧巡逛/回帖/签到、B站刷站/私信、对话耗时指标', domain: 'home', tab: 'activity', kind: 'nav' },

  // 2. QQ 渠道与群聊生态 (onebot.*)
  { path: 'onebot.enabled', label: 'QQ 渠道总开关', desc: '启用/停用 OneBot v11 连接', domain: 'channels', tab: 'qq', kind: 'settings-bool' },
  { path: 'onebot.mode', label: 'QQ 连接模式', desc: '正向 WS / 反向 WS', domain: 'channels', tab: 'qq', kind: 'nav' },
  { path: 'onebot.group_enabled', label: 'QQ 群聊总开关', desc: '允许参与白名单群聊', domain: 'channels', tab: 'qq', kind: 'settings-bool' },
  { path: 'onebot.group_auto_judge_enabled', label: '活跃窗口气氛自判', desc: '自动判断群话题相关性再接话', domain: 'channels', tab: 'qq', kind: 'settings-bool' },
  { path: 'onebot.group_energy_enabled', label: '群聊精力值守护', desc: '发言耗精力、随时间恢复防刷屏', domain: 'channels', tab: 'qq', kind: 'settings-bool' },
  { path: 'onebot.group_repeat_enabled', label: '群聊零 Token 跟风复读', desc: 'P49 跟风复读或俏皮打断', domain: 'channels', tab: 'qq', kind: 'settings-bool' },
  { path: 'onebot.group_smart_quote_enabled', label: '群聊智能引用', desc: 'P48 被插楼时自动引用原消息', domain: 'channels', tab: 'qq', kind: 'settings-bool' },
  { path: 'onebot.group_courtesy_mute_enabled', label: '群聊礼让静音', desc: 'P47 被点名闭嘴时礼让静音 8 分钟', domain: 'channels', tab: 'qq', kind: 'settings-bool' },
  { path: 'onebot.group_freshness_gate_enabled', label: '过时回复新鲜度门控', desc: 'P45 刷楼 >=6 条放弃过时回复', domain: 'channels', tab: 'qq', kind: 'settings-bool' },
  { path: 'onebot.group_joke_boundary_enabled', label: '玩笑边界记忆', desc: 'P51 群成员玩笑敏感度记忆', domain: 'channels', tab: 'qq', kind: 'settings-bool' },
  { path: 'onebot.group_fish_guard_enabled', label: '多 Bot 灌水保护', desc: 'S29 多 Bot 或高频灌水自动闭嘴', domain: 'channels', tab: 'qq', kind: 'settings-bool' },
  { path: 'onebot.group_spam_cmd_filter_enabled', label: '群指令过滤', desc: 'S28 过滤非主人 #签到/#抽奖 等短指令', domain: 'channels', tab: 'qq', kind: 'settings-bool' },
  { path: 'onebot.group_relay_enabled', label: '跨窗口递话/蹲人', desc: 'P61 跨群/私聊递话并带回执', domain: 'channels', tab: 'qq', kind: 'settings-bool' },
  { path: 'onebot.group_turn_guard_enabled', label: '单人刷屏轮次闸门', desc: '限制群内单人高频连发触发回复', domain: 'channels', tab: 'qq', kind: 'settings-bool' },
  { path: 'onebot.laya_gate_enabled', label: 'Laya 群聊快速门控', desc: '本地 System-1 4 路仲裁（联动 laya.enabled）', domain: 'system', tab: 'agi', kind: 'settings-bool' },

  // 3. QQ 社交与空间 (qq_social.*)
  { path: 'qq_social.auto_sync_status', label: '自动同步 QQ 在线状态', desc: '作息阶段变化自动同步 QQ 状态', domain: 'channels', tab: 'qq', kind: 'settings-bool' },
  { path: 'qq_social.auto_sync_signature', label: '自动同步 QQ 个性签名', desc: '每日结合心情/节气更新个签', domain: 'channels', tab: 'qq', kind: 'settings-bool' },
  { path: 'qq_social.typing_indicator_enabled', label: '私聊「正在输入」提示', desc: '私聊生成回复时显示输入态心跳', domain: 'channels', tab: 'qq', kind: 'settings-bool' },
  { path: 'qq_social.qzone_enabled', label: 'QQ 空间总开关', desc: '允许读写、点赞、评论 QQ 空间说说', domain: 'channels', tab: 'qq', kind: 'settings-bool' },
  { path: 'qq_social.qzone_auto_like_owner', label: '自动点赞主人说说', desc: '发现主人新说说自动点赞', domain: 'channels', tab: 'qq', kind: 'settings-bool' },
  { path: 'qq_social.qzone_auto_comment_owner', label: '自动评论主人说说', desc: '发现主人新说说自动留短评', domain: 'channels', tab: 'qq', kind: 'settings-bool' },

  // 4. 微信无头虚拟屏 (wechat.*)
  { path: 'wechat.enabled', label: '微信渠道总开关', desc: '手机无头虚拟屏微信通道', domain: 'channels', tab: 'wechat', kind: 'settings-bool' },
  { path: 'wechat.merge_owner_to_qq', label: '主人微信合并至 QQ 会话', desc: '共享上下文与记忆，回信原路发回', domain: 'channels', tab: 'wechat', kind: 'settings-bool' },
  { path: 'wechat.allow_all_private', label: '微信允许任意好友私聊', desc: '关闭后仅响应好友白名单', domain: 'channels', tab: 'wechat', kind: 'settings-bool' },
  { path: 'wechat.group_enabled', label: '启用微信群聊', desc: '是否响应微信群聊消息', domain: 'channels', tab: 'wechat', kind: 'settings-bool' },
  { path: 'wechat.allow_all_groups', label: '微信允许任意微信群', desc: '关闭后仅响应微信群白名单', domain: 'channels', tab: 'wechat', kind: 'settings-bool' },
  { path: 'wechat.read_images', label: '微信自动读取入站图片', desc: '自动抓图喂给多模态模型', domain: 'channels', tab: 'wechat', kind: 'settings-bool' },
  { path: 'wechat.send_stickers', label: '微信允许发送表情包与梗图', desc: '通过固定相册流程发图', domain: 'channels', tab: 'wechat', kind: 'settings-bool' },
  { path: 'wechat.always_keep_vdisplay', label: '微信虚拟屏 24h 常驻保活', desc: '热态发信 3~5 秒，遇高优任务让路', domain: 'channels', tab: 'wechat', kind: 'settings-bool' },
  { path: 'wechat.keep_wechat_home', label: '微信发完自动退回首页', desc: '确保后台系统通知栏持续触发', domain: 'channels', tab: 'wechat', kind: 'settings-bool' },

  // 5. 对话体验与上下文压缩 (chat.*)
  { path: 'chat.debounce_enabled', label: '入站消息防抖合并', desc: '语义防抖，合并用户连发短句', domain: 'channels', tab: 'chat', kind: 'settings-bool' },
  { path: 'chat.pre_first_token_steering_enabled', label: '首字前实时补话打断', desc: 'P31 首字前收到补话打断重算', domain: 'channels', tab: 'chat', kind: 'settings-bool' },
  { path: 'chat.passive_cadence_guard_enabled', label: '被动对话防复读纠偏', desc: 'P38 0ms 节奏反惯性检测', domain: 'channels', tab: 'chat', kind: 'settings-bool' },
  { path: 'chat.recall_vault_enabled', label: '撤回记忆环', desc: 'P37 记住近 5 条撤回摘要', domain: 'channels', tab: 'chat', kind: 'settings-bool' },
  { path: 'chat.goodnight_silence_enabled', label: '晚安收尾静默', desc: '互道晚安后自动收尾不打扰', domain: 'channels', tab: 'chat', kind: 'settings-bool' },
  { path: 'chat.recall_silence_enabled', label: '撤回后静默', desc: '收到撤回默认静默不追问', domain: 'channels', tab: 'chat', kind: 'settings-bool' },
  { path: 'chat.segmentation_enabled', label: '多气泡分段发送', desc: '拆分为多条自然短消息依次发出', domain: 'channels', tab: 'chat', kind: 'settings-bool' },
  { path: 'chat.pre_reply_reaction_enabled', label: '回复前表情回应', desc: '回复前先给消息贴 QQ 表情', domain: 'channels', tab: 'chat', kind: 'settings-bool' },
  { path: 'chat.poke_enabled', label: '戳一戳互动', desc: '响应戳一戳并按概率回戳', domain: 'channels', tab: 'chat', kind: 'settings-bool' },
  { path: 'chat.pure_companion_tools', label: '纯净陪伴防稀释模式', desc: '私聊仅挂轻量工具，最大化人格浓度', domain: 'channels', tab: 'chat', kind: 'settings-bool' },
  { path: 'chat.cross_group_to_private', label: '群聊→私聊单向衔接', desc: '群公开话题自然衔接私聊', domain: 'channels', tab: 'chat', kind: 'settings-bool' },
  { path: 'chat.emotion_engine_enabled', label: '三维连续情绪引擎', desc: 'F1 情绪演化、温度尾注与检索微调', domain: 'channels', tab: 'chat', kind: 'settings-bool' },
  { path: 'chat.people_align_enabled', label: '跨平台受控认人', desc: 'F2 QQ ↔ 贴吧/B站审批绑定熟人', domain: 'persona', tab: 'habits', kind: 'settings-bool' },
  { path: 'chat.compaction.enabled', label: '自动上下文无损压缩', desc: '超阈值自动压缩旧历史写入不可变 DAG', domain: 'channels', tab: 'chat', kind: 'settings-bool' },

  // 6. 生活作息与灵魂档案 (life.* / soul_profile.*)
  { path: 'life.nap_enabled', label: '午休小憩窗口', desc: '每日午休时段进入小憩状态', domain: 'persona', tab: 'soul', kind: 'settings-bool' },
  { path: 'life.auto_schedule_enabled', label: '每日自动生成节目单', desc: '早晨自动规划当日作息与小活动', domain: 'persona', tab: 'soul', kind: 'settings-bool' },
  { path: 'life.auto_diary_enabled', label: '自动晚安日记', desc: '每日睡前自动写日记', domain: 'persona', tab: 'soul', kind: 'settings-bool' },
  { path: 'life.auto_dream_enabled', label: '自动清晨梦境', desc: '醒来自动生成梦境随记', domain: 'persona', tab: 'soul', kind: 'settings-bool' },
  { path: 'life.sleep_rest_gate_enabled', label: '睡眠回复闸门', desc: 'P3 睡着时非急事延后或带困意轻答', domain: 'persona', tab: 'soul', kind: 'settings-bool' },
  { path: 'life.busy_reply_gate_enabled', label: '忙碌回复闸门', desc: 'P5 忙碌时段简短先应一声', domain: 'persona', tab: 'soul', kind: 'settings-bool' },
  { path: 'life.cn_holiday_sync_enabled', label: '中国法定节假日联动', desc: 'P6 自动识别节假日与调休', domain: 'persona', tab: 'soul', kind: 'settings-bool' },
  { path: 'life.bookshelf_enabled', label: '自主书架与遗忘回忆', desc: 'P11 阅读书架与艾宾浩斯遗忘曲线', domain: 'persona', tab: 'soul', kind: 'settings-bool' },
  { path: 'life.growth_tree_enabled', label: '长期成长技能树', desc: 'P10 纯程序统计成长经验', domain: 'persona', tab: 'soul', kind: 'settings-bool' },
  { path: 'soul_profile.enabled', label: '灵魂程序化行为档案', desc: 'P40 6 维白盒滑杆调制概率与节律', domain: 'persona', tab: 'soul', kind: 'settings-bool' },

  // 7. 自主意识、主动联系与暖群 (proactive.*)
  { path: 'proactive.enabled', label: '主动联系总开关', desc: '所有主动联系与心跳调度总开关', domain: 'home', tab: 'proactive', kind: 'settings-bool' },
  { path: 'proactive.unified_heartbeat_enabled', label: '单轨自主意识唤醒', desc: '每次心跳自主挑选 1 件事做，大幅省 Token', domain: 'home', tab: 'proactive', kind: 'settings-bool' },
  { path: 'proactive.rhythm_adapt_enabled', label: '自适应主人作息时机', desc: '学习主人活跃规律动态调整问候时机', domain: 'home', tab: 'proactive', kind: 'settings-bool' },
  { path: 'proactive.morning_greeting_enabled', label: '早安问候', desc: '贴合起床节奏主动问早', domain: 'home', tab: 'proactive', kind: 'settings-bool' },
  { path: 'proactive.goodnight_enabled', label: '私聊睡前晚安', desc: '睡前向主人主动道晚安', domain: 'home', tab: 'proactive', kind: 'settings-bool' },
  { path: 'proactive.group_goodnight_enabled', label: '白名单群睡前晚安', desc: '活跃白名单群睡前自然道晚安', domain: 'home', tab: 'proactive', kind: 'settings-bool' },
  { path: 'proactive.meal_share_enabled', label: '饭点分享', desc: '饭点主动关心或分享干饭日常', domain: 'home', tab: 'proactive', kind: 'settings-bool' },
  { path: 'proactive.anniversary_enabled', label: '重要日期/纪念日提醒', desc: '命中纪念日/生日主动提醒', domain: 'home', tab: 'proactive', kind: 'settings-bool' },
  { path: 'proactive.followup_enabled', label: '未完话头跟进', desc: '48h 内跟进未聊完的承诺或话头', domain: 'home', tab: 'proactive', kind: 'settings-bool' },
  { path: 'proactive.idle_enabled', label: '空闲自主活动总开关', desc: '长时间安静后触发空闲行为', domain: 'home', tab: 'proactive', kind: 'settings-bool' },
  { path: 'proactive.idle_chat_enabled', label: '空闲主动搭话', desc: '空闲时主动找主人闲聊', domain: 'home', tab: 'proactive', kind: 'settings-bool' },
  { path: 'proactive.idle_tieba_enabled', label: '空闲逛贴吧读帖', desc: '空闲自己刷贴吧见闻并去重', domain: 'home', tab: 'proactive', kind: 'settings-bool' },
  { path: 'proactive.idle_share_to_owner', label: '空闲见闻分享给主人', desc: '刷到有趣内容时分享给主人', domain: 'home', tab: 'proactive', kind: 'settings-bool' },
  { path: 'proactive.idle_learn_enabled', label: '空闲巡逛顺手学习', desc: '巡逛时自动提炼热梗与表达习惯', domain: 'home', tab: 'proactive', kind: 'settings-bool' },
  { path: 'proactive.exploration_enabled', label: '目标驱动后台自主探索', desc: 'P26 按主人兴趣或纪念日调研公开资料', domain: 'home', tab: 'proactive', kind: 'settings-bool' },
  { path: 'proactive.weather_shift_alert_enabled', label: '天气剧变/灾害预警关心', desc: 'P23 暴雨/台风/降温主动关心', domain: 'home', tab: 'proactive', kind: 'settings-bool' },
  { path: 'proactive.purpose_engine_enabled', label: '目的引擎（6 维驱动）', desc: 'F4 驱动演化、冷启动缓冲与 6h 冷却', domain: 'home', tab: 'proactive', kind: 'settings-bool' },
  { path: 'proactive.group_warm_enabled', label: '白名单群冷场主动暖群', desc: '群安静超阈值时主动冒泡暖群', domain: 'home', tab: 'proactive', kind: 'settings-bool' },

  // 8. 表情包、梗图与梗Wiki
  { path: 'stickers.enabled', label: '表情包总开关', desc: '表情包检索与发送总开关', domain: 'media', tab: 'stickers', kind: 'settings-bool' },
  { path: 'stickers.allow_in_private', label: '允许 QQ 私聊发表情', desc: '私聊表情权限', domain: 'media', tab: 'stickers', kind: 'settings-bool' },
  { path: 'stickers.allow_in_group', label: '允许 QQ 群聊发表情', desc: '群聊表情权限', domain: 'media', tab: 'stickers', kind: 'settings-bool' },
  { path: 'stickers.auto_reply_enabled', label: '概率自动兜底发图', desc: '0-Token 向量概率选图', domain: 'media', tab: 'stickers', kind: 'settings-bool' },
  { path: 'stickers.embedding_enabled', label: '表情语义向量检索', desc: '开启混合向量检索，关闭回退词法', domain: 'media', tab: 'stickers', kind: 'settings-bool' },
  { path: 'gengwiki.enabled', label: '梗Wiki 总开关', desc: '梗Wiki 热梗库总开关', domain: 'media', tab: 'stickers', kind: 'settings-bool' },
  { path: 'gengwiki.auto_inject', label: '聊天自动注入热梗背景', desc: '命中梗Wiki 词条轻量提示含义', domain: 'media', tab: 'stickers', kind: 'settings-bool' },

  // 9. 语音合成 TTS
  { path: 'tts.enabled', label: '语音合成总开关', desc: '启用/关闭全部语音合成能力', domain: 'media', tab: 'tts', kind: 'settings-bool' },
  { path: 'tts.breeze_enabled', label: '优先云端 Breeze TTS', desc: '优先走 Breeze Blue 2.6', domain: 'media', tab: 'tts', kind: 'settings-bool' },
  { path: 'tts.breeze_auto_instructions', label: '情绪自动生成语气指令', desc: '0 Token 按三维情绪推断 instructions', domain: 'media', tab: 'tts', kind: 'settings-bool' },
  { path: 'tts.breeze_fallback_local', label: '云端失败回退本机 TTS', desc: '欠费/超时自动回退本机服务', domain: 'media', tab: 'tts', kind: 'settings-bool' },
  { path: 'tts.allow_in_private', label: '允许私聊发语音', desc: '私聊语音权限', domain: 'media', tab: 'tts', kind: 'settings-bool' },
  { path: 'tts.allow_in_group', label: '允许群聊发语音', desc: '群聊语音权限', domain: 'media', tab: 'tts', kind: 'settings-bool' },
  { path: 'tts.auto_voice_enabled', label: '按概率自动转语音', desc: '模型未调工具时按概率自动转语音', domain: 'media', tab: 'tts', kind: 'settings-bool' },
  { path: 'tts.also_send_text', label: '自动转语音同步发文字', desc: '发语音时附带原文文字', domain: 'media', tab: 'tts', kind: 'settings-bool' },

  // 10. 贴吧自治渠道
  { path: 'tieba.enabled', label: '贴吧渠道总开关', desc: '贴吧巡逛与互动总开关', domain: 'channels', tab: 'community', kind: 'settings-bool' },
  { path: 'tieba.permissions.reply', label: '贴吧允许文字回帖', desc: '在准回白名单吧回帖', domain: 'channels', tab: 'community', kind: 'settings-bool' },
  { path: 'tieba.permissions.image_reply', label: '贴吧允许带图回帖', desc: '主楼回帖附带表情包或梗图', domain: 'channels', tab: 'community', kind: 'settings-bool' },
  { path: 'tieba.permissions.sub_reply', label: '贴吧允许回复楼中楼', desc: '回复楼中楼权限', domain: 'channels', tab: 'community', kind: 'settings-bool' },
  { path: 'tieba.permissions.post', label: '贴吧允许主动发新帖', desc: '在准发白名单吧发主题帖', domain: 'channels', tab: 'community', kind: 'settings-bool' },
  { path: 'tieba.permissions.sign', label: '贴吧允许每日签到', desc: '自动每日贴吧签到', domain: 'channels', tab: 'community', kind: 'settings-bool' },
  { path: 'tieba.permissions.inbox_monitor', label: '贴吧回复通知监测', desc: '定时轮询贴吧 @/回复通知', domain: 'channels', tab: 'community', kind: 'settings-bool' },
  { path: 'tieba.permissions.bar_style_learning', label: '贴吧各吧风格学习', desc: '从逛吧内容学习表达风格', domain: 'channels', tab: 'community', kind: 'settings-bool' },

  // 11. B站刷站与互动
  { path: 'bilibili.enabled', label: 'B站渠道与刷站总开关', desc: 'B站刷站、收件箱与互动总开关', domain: 'channels', tab: 'community', kind: 'settings-bool' },
  { path: 'bilibili.digest_enabled', label: '每日 B站 Markdown 日报', desc: '自动生成每日刷站日报文件', domain: 'channels', tab: 'community', kind: 'settings-bool' },
  { path: 'bilibili.auto_learn', label: 'B站字幕/热评自动学习', desc: '提炼热梗/思维进自学习引擎', domain: 'channels', tab: 'community', kind: 'settings-bool' },
  { path: 'bilibili.permissions.comment', label: 'B站允许主动发评论', desc: '视频下主动评论', domain: 'channels', tab: 'community', kind: 'settings-bool' },
  { path: 'bilibili.permissions.reply', label: 'B站允许回复评论/@通知', desc: '自动回复收件箱通知', domain: 'channels', tab: 'community', kind: 'settings-bool' },
  { path: 'bilibili.permissions.image_reply', label: 'B站允许评论/动态配图', desc: '附带抽象梗图或表情包', domain: 'channels', tab: 'community', kind: 'settings-bool' },
  { path: 'bilibili.permissions.like', label: 'B站允许视频点赞', desc: '视频点赞权限', domain: 'channels', tab: 'community', kind: 'settings-bool' },
  { path: 'bilibili.permissions.coin', label: 'B站允许视频投币', desc: '受每日投币上限保护', domain: 'channels', tab: 'community', kind: 'settings-bool' },
  { path: 'bilibili.permissions.dynamic', label: 'B站允许发布动态', desc: '发布 B站动态', domain: 'channels', tab: 'community', kind: 'settings-bool' },
  { path: 'bilibili.permissions.inbox_monitor', label: 'B站轮询回复/@通知', desc: '定时拉取回复与 @ 通知', domain: 'channels', tab: 'community', kind: 'settings-bool' },
  { path: 'bilibili.permissions.direct_message', label: 'B站允许发送/回复私信', desc: '发 B站私信权限', domain: 'channels', tab: 'community', kind: 'settings-bool' },
  { path: 'bilibili.permissions.dm_monitor', label: 'B站轮询私信收件箱', desc: '定时拉取 B站私信', domain: 'channels', tab: 'community', kind: 'settings-bool' },

  // 12. 外部感知与多模态
  { path: 'perception.web_fetch_enabled', label: '安全读取公开网页', desc: 'SSRF 校验后的公开网页抓取', domain: 'media', tab: 'gallery', kind: 'settings-bool' },
  { path: 'perception.media_sense_enabled', label: '入站图片预打标（MediaSense）', desc: 'S1 纯图/短句配图预打标召回', domain: 'media', tab: 'gallery', kind: 'settings-bool' },
  { path: 'perception.gif_storyboard_enabled', label: 'GIF 4 帧时序拼图', desc: 'P67 多帧动图抽 4 帧送 VLM', domain: 'media', tab: 'gallery', kind: 'settings-bool' },
  { path: 'perception.vision_compress_enabled', label: '视觉识别压缩副本分离', desc: 'S12 原图留底，压缩副本送 VLM', domain: 'media', tab: 'gallery', kind: 'settings-bool' },
  { path: 'perception.office_doc_parse_enabled', label: 'QQ 办公文档自动解析', desc: 'P69 解析 pdf/docx/xlsx/pptx', domain: 'media', tab: 'gallery', kind: 'settings-bool' },

  // 13. 具身手机操控与安全沙箱
  { path: 'phone.enabled', label: '手机 ADB 操控总开关', desc: '启用/停用本地 ADB 手机能力', domain: 'media', tab: 'phone', kind: 'settings-bool' },
  { path: 'phone.action_gate_enabled', label: '动作反射闸门与结账二次确认', desc: 'F5/P75 反射拦截 + 支付 10 位码确认', domain: 'media', tab: 'phone', kind: 'settings-bool' },
  { path: 'phone.always_mount', label: '始终挂载手机工具', desc: '关闭则按关键词动态挂载防稀释', domain: 'media', tab: 'phone', kind: 'settings-bool' },
  { path: 'phone.allow_sensitive_actions', label: '允许敏感高危手机操作', desc: '高危：放行支付/银行/卸载（默认关）', domain: 'media', tab: 'phone', kind: 'settings-bool' },
  { path: 'phone.subagent_enabled', label: '后台虚拟屏子 Agent', desc: '启用 dafeiyu_phone_task 视觉多步任务', domain: 'media', tab: 'phone', kind: 'settings-bool' },
  { path: 'phone.screen_off_mode', label: '息屏后台运行模式', desc: '保持物理黑屏运行并恢复休眠', domain: 'media', tab: 'phone', kind: 'settings-bool' },
  { path: 'phone.notify_on_complete', label: '手机任务完成主动 QQ 汇报', desc: '后台任务结束后汇报主人', domain: 'media', tab: 'phone', kind: 'settings-bool' },
  { path: 'phone.takeover_guard_enabled', label: 'DroidCage 人工接管守卫', desc: '遇验证码/支付密码挂起转人工', domain: 'media', tab: 'phone', kind: 'settings-bool' },
  { path: 'phone.pii_redaction_enabled', label: 'DroidCage UI 文本 PII 脱敏', desc: '送 VLM 前自动打码隐私字段', domain: 'media', tab: 'phone', kind: 'settings-bool' },

  // 14. 记忆/自学习桥接与自动备份
  { path: 'memory.enabled', label: '主存储记忆开关', desc: '后端总控字段', domain: 'memory', tab: 'config', kind: 'settings-bool' },
  { path: 'memory.auto_summary_enabled', label: '旧库兼容定时总结', desc: '降级兜底与纪念日/旧表达兼容', domain: 'memory', tab: 'config', kind: 'settings-bool' },
  { path: 'memory.recent_fact_guard_enabled', label: '近 3 小时即时状态防遗忘', desc: 'M27 短时近况防失忆锚点', domain: 'memory', tab: 'config', kind: 'settings-bool' },
  { path: 'memory.habit_notebook_enabled', label: '习惯小本本条件注入', desc: 'S42 三元组条件命中注入', domain: 'memory', tab: 'config', kind: 'settings-bool' },
  { path: 'learning.enabled', label: '主存储学习开关', desc: '后端总控字段', domain: 'memory', tab: 'config', kind: 'settings-bool' },
  { path: 'learning.auto_adopt_enabled', label: '自动采纳高置信度表达/黑话', desc: '关闭后全部进入人工审查队列', domain: 'memory', tab: 'config', kind: 'settings-bool' },
  { path: 'learning.anti_brainwash_enabled', label: '抗洗脑人格演变门槛', desc: 'S41 满足 >=N 次且 >=M 天才改核心偏好', domain: 'memory', tab: 'config', kind: 'settings-bool' },
  { path: 'backup.auto_enabled', label: '每日 SQLite 自动备份', desc: '每日定时 VACUUM INTO 一致性备份', domain: 'system', tab: 'backup', kind: 'settings-bool' },

  // 15. AGI 门控、云端 API 与多协议热备
  { path: 'laya.enabled', label: 'Laya System-1 门控', desc: '本地 mmBERT INT8 群聊门控', domain: 'system', tab: 'agi', kind: 'settings-bool' },
  { path: 'cloud_apis.embedding.enabled', label: '云端 Embedding API', desc: '开启走云端向量，关闭回退本机', domain: 'system', tab: 'cloud', kind: 'settings-bool' },
  { path: 'cloud_apis.tts.enabled', label: '云端情感 TTS API', desc: 'IndexTTS/Fish-Speech/CosyVoice3/Qwen3', domain: 'system', tab: 'cloud', kind: 'settings-bool' },
  { path: 'cloud_apis.vision.enabled', label: '云端视觉 VLM API', desc: '覆盖入站识图与手机虚拟屏 VLM', domain: 'system', tab: 'cloud', kind: 'settings-bool' },
  { path: 'cloud_apis.summary.enabled', label: '云端后台总结 LLM API', desc: '覆盖记忆提炼、Dreaming 与自学习', domain: 'system', tab: 'cloud', kind: 'settings-bool' },
  { path: 'transport.failover_enabled', label: 'QQ 多协议故障热备转移', desc: 'OneBot 掉线自动热切备用通道', domain: 'system', tab: 'backup', kind: 'settings-bool' },
  { path: 'transport.milky_enabled', label: 'Milky HTTP/SSE 备用通道', desc: '启用 Milky 协议适配器', domain: 'system', tab: 'backup', kind: 'settings-bool' },

  // 16-18. 子引擎与核心工作台快捷入口
  { path: 'tavern.enabled', label: '酒馆模块化人格工作台', desc: '积木排序、世界书、实时预览、ST V2 角色卡', domain: 'persona', tab: 'tavern', kind: 'nav' },
  { path: 'persona-lab', label: '人设实验室（Prompt透视 / 沙盒 / A/B评测）', desc: '无污染试聊与一键快照回滚', domain: 'persona', tab: 'lab', kind: 'nav' },
  { path: 'character-cards', label: '多角色卡与按场景分流矩阵', desc: '创建/切换/归档角色卡，QQ/微信/贴吧/B站独立指派', domain: 'persona', tab: 'cards', kind: 'nav' },
  { path: 'memory.engine', label: '五阶段长期记忆库 & 语义召回调试', desc: 'Pinned/Dynamic CRUD、锁定、总结、衰减与 Dreaming', domain: 'memory', tab: 'items', kind: 'nav' },
  { path: 'memory.graph', label: '2D/3D 知识图谱 & 认知视界（场景/ToM/避坑经验）', desc: '实体关系 Canvas 图谱与心智信念', domain: 'memory', tab: 'graph', kind: 'nav' },
  { path: 'memory.clinic', label: '记忆健康诊所 / 30天时光机 / 导入导出 / Nonce擦除 / 外部授权', desc: '体检修复、变更回滚与隐私擦除', domain: 'memory', tab: 'clinic', kind: 'nav' },
  { path: 'learning.reviews', label: '自学习引擎 v2 审核中心 & 好感度', desc: '待审队列批量审、黑话词典、表达Few-shot、人格演化', domain: 'memory', tab: 'learning', kind: 'nav' },
  { path: 'memory.config', label: '五阶段记忆 & 自学习 v2 子引擎参数开关', desc: 'CSLS/EVT/RRF/冻结前缀/时间意图/黑话/风格/好感度开关', domain: 'memory', tab: 'config', kind: 'nav' },
  { path: 'memes.forge', label: 'Meme 工坊 & 抽象梗图 & 梗Wiki', desc: '5 套模板实时造图与向量梗图库', domain: 'media', tab: 'stickers', kind: 'nav' },
  { path: 'compaction.dag', label: '上下文无损压缩 & 不可变 DAG 检索', desc: '会话压缩状态、一键压缩与 summaryL0 搜索', domain: 'channels', tab: 'chat', kind: 'nav' },
  { path: 'agi.ops', label: 'AGI 运维评测（三阶段 Dreaming / Slop 体检 / 5维基准 / OTel）', desc: '深度巩固、去 AI 味扫描与认知基准评测', domain: 'system', tab: 'ops', kind: 'nav' },
]

export const DOMAIN_LABELS = {
  home: '小屋总览',
  persona: '人格与灵魂',
  memory: '记忆与自学习',
  channels: '社交渠道',
  media: '媒体与具身',
  system: '系统与 AGI',
}
