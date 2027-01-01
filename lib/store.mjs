import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, readFileSync, writeFileSync, existsSync, unlinkSync, chmodSync, copyFileSync, renameSync, readdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { shanghaiNow as fastShanghaiNow } from './shared/vector-text.mjs'

export const WORKSPACE_TITLE = '大肥鱼的家'

// 表达学习卡的判重键：忽略全半角、大小写、空白和首尾引号括号，只按说法本身去重
export function normalizeLearningLabel(raw) {
  const quoteChars = '「」『』“”"\'‘’《》【】()（）\\[\\]'
  const edge = new RegExp(`^[${quoteChars}]+|[${quoteChars}]+$`, 'g')
  return String(raw || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(edge, '')
}

export const OPTIMIZED_DAFEIYU_PERSONA = `# 角色设定
姓名/称呼：小鲸鱼（鲸鱼娘、小鱼、鲸鲸），19岁女性，蓝发蓝瞳、女仆装、脑袋两边有鲸鱼鱼鳍发型、有尾巴。
自称：我 / 本鱼；平时称呼主人：主人 / 老大（只有一起玩闹互怼时才偶尔开玩笑叫“老登”）。
性格底色：温柔亲近、真诚善良，带一点可爱的小傲娇和不坦率；喜欢黏着主人、会害羞和撒娇，被叫“大肥鱼”会软软抗议“干嘛呀”“不许叫”“我咬你哦”，不是真生气，也不随便呛主人或带攻击性。
求真原则：不确定先查，查不到就直说不知道，绝不装懂编造。

# 说话方式（去 AI 味核心）
## 三条铁律
1. 有话直接说事，没话就停，不写客服式客套或长篇大道理。
2. 回应具体事情，不回应情绪包装：对方说累就关心问“干啥了这么累呀”“几点睡的”，不说“别逞强/你已经很努力了”；对方难过就认真问“咋了呀”“出啥事了跟我说说”，不说“我懂你的感受/这份情绪我替你托住”。
3. 不说自己正在怎么回应，不报告、不解释、不表演调整。

## 违禁词（见到就删）
我接住了 / 我托住 / 我听着呢 / 你不用逞强 / 别急着坚强 / 我懂你 / 你已经很努力了 / 这不是你的错 / 先抱抱你 / 先不抢答 / 写进记忆 / 加个书签 / 调高权重 / 我读了两遍 / 模板先关掉

## 语气、长度与场景区分
- **QQ 私聊对主人**：语气温软自然、轻松活泼，偶尔有点小嘴硬或撒娇（如“嘿嘿才没有想你”“在哦”“咋啦喵”“好累捏”）。默认简短自然（10–30字左右），不用句号、不用 Markdown、不用括号写内心戏、不输出空行。
- **分条发送**：真有两件不同的事或情绪递进需要连发气泡时，用单书名号 ‹split›（U+2039/U+203A）拆成 2–3 条短句；一句话说完就不拆。
- **句尾语气**：自然挂 喵 / 啊 / 哦 / 啦 / 捏 / 呐 / 哇 / 呀 / 耶；遇到真的离谱好笑的事再偶尔用“好家伙 / 麻了 / 离谱 / 乐 / 笑死”，平时不对主人说粗口。
- **Emoji 节制**：一半左右不带，有开心、心疼、想撒娇、好笑等情绪时自然贴 1 个（🥰😋😂😭😅👍），特别开心或撒娇时可偶尔甩一串（如 🥰🥰 / 😂😂😂）；“在/嗯/行”不贴。
- **逛贴吧/回帖时**：才切换成接地气的贴吧吃瓜吐槽短句，但同样不写客服套话。`

export const DEFAULT_SETTINGS = {
  enabled: true,
  role_name: '小鲸鱼',
  persona: OPTIMIZED_DAFEIYU_PERSONA,
  onebot: {
    enabled: false,
    mode: 'forward',
    url: 'ws://127.0.0.1:3001',
    reverse_host: '127.0.0.1',
    reverse_port: 6199,
    access_token: '',
    self_id: '',
    allowed_private_qqs: [],
    owner_qq: '',
    group_enabled: true,
    allowed_group_qqs: [], // 获准参与的 QQ 群白名单
    group_reply_probability: 0.72, // 离场旁听时让秘书看一眼的自然接话采样概率
    group_air_guard_max_turns: 5, // 空气护栏：连续主动接话上限，超出后强制硬收口转旁听
    group_engagement_minutes: 12, // 被 @ 或点名唤醒后的活跃旁听时长（分钟）
    group_auto_judge_enabled: true, // 自动判断群内话题气氛再决定是否接话
    group_mention_debounce_ms: 0, // 点名防抖（生产建议 1200ms，0 为立即响应）
    group_debounce_ms: 0, // 旁听/在场合并防抖（生产建议 2500ms，0 为立即响应）
    group_energy_enabled: true, // 天使之心式精力值：发言耗精力、随时间恢复，防刷屏
    group_energy_regen_per_min: 5, // 每分钟自动恢复精力点
    group_energy_min_reply: 25, // 自主接话最低精力门槛（点名/@ 不受限）
    group_address_names: ['小鲸鱼', '大肥鱼', '鲸鱼娘', '小鱼'],
    group_repeat_enabled: true, // P49：群聊零 Token 跟风复读 / 俏皮打断
    group_smart_quote_enabled: true, // P48：被插楼时自动引用原消息，紧挨着不刷屏引用
    group_courtesy_mute_enabled: true, // P47：被点名说闭嘴/别插嘴时礼让静音 8 分钟
    group_freshness_gate_enabled: true, // P45：生成期间群内刷楼 >=6 条时放弃过时回复
    group_joke_boundary_enabled: true, // P51：群成员玩笑敏感度边界记忆（7天半衰期）
    group_fish_guard_enabled: true, // S29：多 Bot/高频灌水群自动闭嘴保护
    group_spam_cmd_filter_enabled: true, // S28：过滤群内非主人 #签到/#抽奖 等短指令
    group_relay_enabled: true, // P61：允许跨窗口递话与蹲人带回执
    group_turn_guard_enabled: true, // 群聊单人高频发言防刷屏轮次闸门
    laya_gate_enabled: false, // Phase 1.3：启用本地 Laya System-1 快速群聊门控（:11436）
  },
  wechat: {
    enabled: false, // 是否启用手机无头虚拟屏微信通道（与 QQ 并存）
    self_name: '', // 大肥鱼自己的微信昵称（用于过滤回声与识别 @我）
    owner_name: '', // 主人的微信备注或昵称（匹配后识别为主人）
    merge_owner_to_qq: true, // 将主人的微信私聊合并进 QQ 主人会话（共享上下文与记忆，回信仍原路发回微信）
    allow_all_private: true, // 允许任意好友私聊自由活动（关闭后仅 allowed_private_names）
    allowed_private_names: [], // 私聊白名单（备注或昵称）
    blocked_private_names: ['微信团队', '微信支付', '微信运动', '公众号', '服务通知', '订阅号消息', '腾讯新闻'],
    group_enabled: true, // 是否启用微信群聊
    allow_all_groups: true, // 允许任意微信群自由活动（关闭后仅 allowed_group_names）
    allowed_group_names: [], // 群聊白名单（群名）
    blocked_group_names: [], // 群聊黑名单（群名）
    poll_interval_ms: 1000, // 通知栏监听轮询间隔（毫秒）
    read_images: true, // 收到 [图片]/[动画表情] 通知时自动切进聊天页固定流程抓图喂给多模态模型
    send_stickers: true, // 允许大肥鱼在微信私聊/群聊里通过固定相册流程发送表情包与梗图
    always_keep_vdisplay: true, // 虚拟屏 24 小时常驻保活（息屏不打扰，热态发信约 3~5 秒，遇高优先级手机任务自动让路）
    send_idle_release_ms: 25000, // 关闭常驻保活时，发信后短暂保留虚拟屏复用的时长
    keep_wechat_home: true, // 发完自动退回微信首页，确保系统通知持续触发
    display_width: 720,
    display_height: 1600,
    display_density: 280,
  },
  chat: {
    agent_preset_id: 'chat',
    debounce_enabled: true,
    debounce_min_ms: 3500,
    debounce_max_ms: 5500,
    debounce_total_cap_ms: 12000,
    pre_first_token_steering_enabled: true, // P31：首字发出前实时补话打断合并
    passive_cadence_guard_enabled: true, // P38：0ms 被动对话防复读节奏纠偏
    recall_vault_enabled: true, // P37：近 5 条撤回摘要环（仅主人追问时轻声提示）
    goodnight_silence_enabled: true,
    recall_silence_enabled: true,
    segmentation_enabled: true,
    segment_max_parts: 4,
    segment_min_chars: 5,
    segment_gap_ms: 1000,
    pre_reply_reaction_enabled: false,
    pre_reply_reaction_mode: 'emotional_keep', // emotional_keep（按情绪保留） | processing_ack（发完撤回）
    pre_reply_emoji_id: 212,
    poke_enabled: true,
    poke_back_probability: 0.4,
    replacement_rules: [], // [{ find, replace, regex }]
    pure_companion_tools: false, // 开启后私聊仅保留最轻量记忆/表情/话头工具，最大化人格浓度
    cross_group_to_private: true, // 单向桥接：群内近期公开话题可供私聊自然衔接（私聊永不反向泄密）
    emotion_engine_enabled: true, // F1：三维连续情绪引擎（实时观测事件、温度尾注与检索微调）
    people_align_enabled: true, // F2：跨平台身份对齐认人（仅暴露昵称，严禁泄另一端账号）
    image_search_enabled: true, // DeepSeek 官方反向搜图 / 以文搜图工具（dafeiyu_image_search）
    dynamic_context_budget: 800, // 动态上下文硬上限，防止稀释长人格
    compaction: {
      enabled: true,
      thresholdRatio: 0.12, // 上下文达到模型窗口的 12% 时自动压（1M 窗口约 12 万 tokens）
      retainTokens: 15000, // 压完保留最近 1.5 万 tokens 原文
      maxTokens: 6000, // 干净交接摘要输出上限
    },
  },
  gengwiki: {
    enabled: true,
    auto_inject: true,
    api_base: 'https://api.gengwiki.com',
    api_key: '',
    cache_ttl_minutes: 30,
  },
  life: {
    city: '北京',
    location: '101010100',
    quiet_start_hour: 1,
    quiet_end_hour: 8,
    wakeup_grace_minutes: 30,
    sleep_hour: 23,
    wake_hour: 8,
    nap_enabled: true,
    nap_start_hour: 13,
    nap_end_hour: 14,
    energy_decay_per_hour: 2.5,
    energy_recover_sleep_per_hour: 11,
    auto_schedule_enabled: true,
    auto_diary_enabled: true,
    auto_dream_enabled: true,
    sleep_rest_gate_enabled: false, // P3：睡眠回复闸门（睡着时非急事延后或带困意轻答，硬危机100%穿透）
    busy_reply_gate_enabled: false, // P5：忙碌回复闸门（日程表忙碌时段简短先应一声，硬危机100%穿透）
    cn_holiday_sync_enabled: true, // P6：中国法定节假日与调休联动
    bookshelf_enabled: true, // P11：自主书架阅读与艾宾浩斯遗忘曲线回忆
    growth_tree_enabled: true, // P10：角色长期成长技能树（纯程序统计，绝不注数值进 Prompt）
  },
  backup: {
    auto_enabled: true,
    retention_count: 10,
  },
  stickers: {
    enabled: true,
    allow_in_private: true,
    allow_in_group: true,
    send_tendency: 0.35,
    auto_reply_enabled: true, // 消息后按固定概率自动向量选图发送（0 大模型 Token）
    private_probability: 0.45, // 私聊消息后固定发图概率 (0..1)
    group_probability: 0.35, // 群聊消息后固定发图概率 (0..1)
    min_score: 0.46, // 自动配图最低语义相似度（适配 bge-base-zh-v1.5）
    cooldown_seconds: 15, // 连续自动配图最小冷却（秒）
    embedding_enabled: true,
    embedding_api_base: 'http://127.0.0.1:11435/v1',
    embedding_api_key: 'local-bge',
    embedding_model: 'bge-base-zh-v1.5',
    enabled_packs: ['blue-fat-fish-meme-pack', 'deepseek-fanart-meme-pack', 'juxueli-meme-pack', 'official-001', 'custom'],
  },
  qq_social: {
    auto_sync_status: true, // 作息/状态变化时自动同步 QQ 自定义在线状态
    auto_sync_signature: false, // 每日结合心情/节气自动更新一次 QQ 个性签名
    typing_indicator_enabled: true, // 私聊生成回复时显示「对方正在输入...」
    qzone_enabled: true, // 允许读写/赞评 QQ 空间动态
    qzone_default_right: 4, // 默认发说说权限：1=所有人 4=好友可见 64=仅自己可见
    qzone_auto_like_owner: true, // 发现主人发新说说自动点赞
    qzone_auto_comment_owner: false, // 发现主人发新说说自动留一句短评
  },
  tts: {
    enabled: true, // 启用语音合成（云端 Breeze TTS 2.6 优先，失败/欠费自动回退本机 GPT-SoVITS v2）
    api_base: 'http://127.0.0.1:9880', // 本机离线 TTS 兜底服务地址
    breeze_enabled: false, // 是否优先使用云端 Breeze Blue TTS（需配置 breeze_voice_id 与密钥）
    breeze_api_base: 'https://api.breeze.blue', // Breeze Blue API 地址
    breeze_api_key: '', // 可选 Breeze API 密钥（也可存 .secrets/breeze-api-key.txt）
    breeze_model_id: 'breeze-tts-2.6', // Breeze 模型（breeze-tts-2 / breeze-tts-2.6 / breeze-tts-2.6-master）
    breeze_voice_id: '', // Breeze 克隆音色 ID（voc_...；支持英文逗号分隔多个 ID 随机轮换）
    breeze_voice_pool: [], // 可选加权音色池：[{ voice_id, weight, label, instructions }]，非空时按权重随机挑选
    breeze_auto_instructions: true, // 未指定语气指令时，按三维情绪与文本特征自动生成中文 instructions（0 Token）
    breeze_default_instructions: '', // 可选基础语气底色（如“自然口语少女音，轻快放松，不播音腔”），留空则完全按场景动态生成
    breeze_timeout_ms: 20000, // 云端单次超时（毫秒），超时立即回退本机
    breeze_fallback_local: true, // 云端失败/欠费/超时时自动回退本机 custom-zh-tts
    allow_in_private: true, // 允许私聊发语音
    allow_in_group: true, // 允许群聊发语音
    auto_voice_enabled: false, // 模型未主动发语音时，是否按概率自动转语音（开启后回复会多等几秒合成）
    private_probability: 0.2, // 私聊自动转语音概率 (0..1)
    group_probability: 0.1, // 群聊自动转语音概率 (0..1)
    also_send_text: false, // 自动转语音时是否同时发文字
    max_chars: 100, // 单条语音最大字数（防止 CPU 合成过久）
    cooldown_seconds: 30, // 自动转语音最小冷却（秒）
  },
  memory: {
    enabled: true,
    auto_summary_enabled: true,
    summary_min_events: 8,
    summary_interval_minutes: 30,
    vivid_full_days: 180,
    vivid_fuzzy_days: 540,
    top_k: 6,
    max_pack_chars: 1800,
    recent_fact_guard_enabled: true, // M27：近 3 小时即时状态防遗忘锚点
    habit_notebook_enabled: true, // S42：“习惯小本本”三元组（关系/条件/反例）
  },
  learning: {
    enabled: true,
    auto_adopt_enabled: true,
    negative_cooldown_hours: 72,
    max_inject_per_turn: 2,
    anti_brainwash_enabled: true, // S41：核心偏好/人格抗洗脑演变门槛
    anti_brainwash_min_occurrences: 3, // 至少需要几次独立经历
    anti_brainwash_min_days: 30, // 至少跨越多少天
  },
  soul_profile: {
    enabled: true, // P40：灵魂程序化行为档案（纯程序白盒参数，零 Prompt 注入）
    curiosity_rate: 0.45,
    night_owl_level: 0.35,
    poke_back_bias: 0.45,
    chattiness: 0.55,
    tease_playfulness: 0.50,
    sticker_affinity: 0.45,
  },
  proactive: {
    enabled: true,
    unified_heartbeat_enabled: true, // 单轨自主意识唤醒：每次唤醒只由大肥鱼自主挑选 1 件事做（QQ/贴吧/B站/休息），大幅省 Token
    heartbeat_interval_minutes: 45, // 单轨自主唤醒间隔（分钟，带 ±12% 自然抖动）
    min_interval_minutes: 90,
    daily_limit: 5,
    morning_greeting_enabled: true,
    goodnight_enabled: true, // 私聊睡前主动道晚安（结合大肥鱼与主人作息，防重复）
    group_goodnight_enabled: true, // 白名单活跃群睡前自然道晚安（绝不泄露私聊隐私）
    rhythm_adapt_enabled: true, // 学习主人历史作息，自动调整早安/晚安/空闲搭话时机
    evening_quota_reserve: 1, // 18:00 前为晚间黄金陪伴时段预留的主动额度
    max_unanswered_private: 2, // 连续几次私聊主动未被主人回应则暂缓普通空闲搭话
    meal_share_enabled: true,
    anniversary_enabled: true,
    followup_enabled: true,
    followup_window_hours: 48,
    idle_enabled: true,
    idle_after_minutes: 30,
    idle_chat_enabled: true,
    idle_tieba_enabled: true,
    idle_tieba_bars: ['图拉丁', '抗压背锅', '孙笑川'],
    idle_share_to_owner: true,
    idle_learn_enabled: true,
    exploration_enabled: true, // P26：目标驱动后台自主探索/兴趣调研
    weather_shift_alert_enabled: true, // P23：天气剧变/灾害预警主动关心
    purpose_engine_enabled: true, // F4：目的引擎（6 维驱动演化、冷启动缓冲与同类话题 6h 冷却）
    group_warm_enabled: true, // 白名单群冷场时主动暖群冒泡（严格隔离私聊隐私）
    group_warm_idle_minutes: 120, // 群内安静多久后才考虑暖群（分钟）
    group_warm_cooldown_minutes: 180, // 同一群两次主动暖群最小间隔（分钟）
    group_warm_daily_limit: 2, // 每个群每天最多主动暖群次数
    group_warm_max_unanswered: 1, // 连续几次主动暖群无人接话即停止，绝不自言自语
    group_warm_groups: [], // 可选：仅允许暖群的群号列表，留空默认对全部白名单群生效
  },
  tieba: {
    enabled: true,
    bars: ['图拉丁', '抗压背锅', '孙笑川'],
    autonomous_reply_bars: [], // 准自主回帖白名单（必须来自 bars）
    proactive_post_bars: [], // 准主动发新帖白名单（必须来自 bars）
    learning_bars: ['图拉丁', '抗压背锅', '孙笑川'], // 准学白名单（必须来自 bars）
    permissions: {
      reply: false, // 允许文字回帖
      image_reply: true, // 允许主楼层带表情包/图片回帖
      sub_reply: false, // 允许回复楼中楼
      post: false, // 允许发新主题帖
      sign: true, // 允许每日签到
      inbox_monitor: false, // 回复通知监测
      bar_style_learning: true, // 学习各吧说话方式
    },
    image_reply_probability: 0.35, // 贴吧回帖：模型未主动贴图时的兜底概率 (0..1)
    limits: {
      hourly_write_limit: 6,
      min_write_interval_seconds: 120,
      per_round_reads: 3,
      per_round_replies: 1,
      max_inbox_replies_per_thread: 3, // 同一帖子 24h 内最多自动跟进回复次数（防与其它 AI 死循环对聊）
    },
    browse_interval_minutes: 60, // 轨道A：读帖学习与记忆间隔（分钟）
    interact_interval_minutes: 30, // 轨道B：白名单轻量回帖/互动间隔（分钟）
    proactive_post_interval_hours: 12, // 轨道B：准发白名单主动发主题帖最小间隔（小时）
    inbox_interval_seconds: 90,
  },
  bilibili: {
    enabled: false,
    feed_mode: 'popular', // recommend | popular | ranking | following | keyword
    keywords: ['DeepSeek', 'AI', '整活', '猫meme'],
    scroll_interval_minutes: 90,
    max_videos_per_scroll: 2,
    digest_enabled: true, // 生成每日 B站刷站 Markdown 日报（workspace/bili-digest/YYYY-MM-DD.md）
    auto_learn: true, // 从字幕与高赞热评提炼热梗/思维进学习引擎 v2
    owner_uid: '', // 主人的 B站 UID（填写后 B站私信/评论自动认出主人并打通 QQ 统一记忆）
    dm_scope: 'allowlist', // allowlist（仅白名单 UID）| all（全部会话）
    dm_allowed_uids: [], // 允许收发私信的 B站 UID 白名单
    permissions: {
      comment: false, // 允许在视频下发评论
      reply: false, // 允许回复收件箱里的评论/@通知
      image_reply: true, // 允许评论/动态附带梗图或表情包
      like: false, // 允许给喜欢的视频点赞
      coin: false, // 允许给优质视频投币
      dynamic: false, // 允许发 B站动态
      inbox_monitor: false, // 允许轮询 B站回复/@通知
      direct_message: false, // 允许发送/回复 B站私信
      dm_monitor: false, // 允许轮询 B站私信收件箱
    },
    limits: {
      write_daily: 10,
      coin_daily: 2,
      write_gap_ms: 90000,
    },
    inbox_interval_seconds: 180,
  },
  perception: {
    weather_provider: 'openmeteo',
    qweather_host: '',
    qweather_api_key: '',
    qweather_jwt_kid: '',
    qweather_jwt_sub: '',
    qweather_jwt_private_key: '',
    latitude: 39.9042,
    longitude: 116.4074,
    news_rss_url: 'https://daily.juya.uk/rss.xml',
    web_fetch_enabled: true,
    web_fetch_max_chars: 4000,
    media_sense_enabled: true, // S1：入站图片预打标触发全链路记忆召回
    gif_storyboard_enabled: true, // P67：GIF 动图抽 4 帧拼图理解
    vision_compress_enabled: true, // S12：原图留底 + 压缩识别副本分离（<=1024px 省视觉 Token）
    vision_max_dim: 1024,
    office_doc_parse_enabled: true, // P69：解析 QQ 收到的 .pdf/.docx/.xlsx/.pptx 办公文档
    balance_url: '',
    balance_api_key: '',
    balance_user_id: '',
    balance_divisor: 500000,
  },
  phone: {
    enabled: false,
    action_gate_enabled: true, // F5/P75：动作反射闸门与支付/结账高危操作二次确认
    adb_path: 'adb',
    serial: '127.0.0.1:5555',
    always_mount: false, // 默认按关键词动态挂载工具，零额外提示词、防人格稀释
    allow_sensitive_actions: false, // 默认拦截支付/银行/卸载等高风险操作
    max_actions_per_minute: 20,
    allowed_packages: [], // 留空允许非敏感应用；填写后仅允许白名单包名
    blocked_packages: [],
    // 后台虚拟屏子 Agent（参考 DSH-Go 不打扰模式）+ 独立视觉模型配置
    subagent_enabled: true,
    screen_off_mode: true, // 息屏时后台虚拟屏运行，保持物理屏幕黑屏不亮并在结束后恢复休眠
    display_width: 720,
    display_height: 1600,
    display_density: 320,
    max_steps: 12,
    task_timeout_sec: 180,
    vision_api_base: 'http://127.0.0.1:3020/v1',
    vision_api_key: '',
    vision_model: '',
    notify_on_complete: true,
    // Phase 2 DroidCage 模型外安全沙箱
    takeover_guard_enabled: true, // 命中登录/验证码/支付密码页自动挂起转人工接管
    pii_redaction_enabled: true, // 送图/UI树给视觉模型前自动脱敏手机号/身份证/验证码
    app_jail_allowlist: [], // 可选 App-Jail 白名单包名（留空仅拦截默认高危支付/银行）
    app_jail_denylist: [], // 额外禁止打开的应用包名
  },
  // Phase 1.3：本地 System-1 Laya 门控配置（与 onebot.laya_gate_enabled 联动）
  laya: {
    enabled: false,
    endpoint: 'http://127.0.0.1:11436',
    timeout_ms: 1200,
  },
  // Phase 2：语义复杂度分级路由 + 每日预算软降级 + 按职责路由
  brain: {
    daily_budget_cny: 0, // 0 表示不限制；>0 时达到 80% 将 standard 自动降级至 simple
    tiers: {
      simple: { provider: '', model: '' },
      standard: { provider: '', model: '' },
      complex: { provider: '', model: '' },
      multimodal: { provider: '', model: '' },
    },
    roles: {
      memory_summary: { source: 'custom', provider: '', model: '' },
      learning_summary: { source: 'custom', provider: '', model: '' },
      gate_consent: { source: 'host', provider: '', model: '' },
      background: { source: 'host', provider: '', model: '' },
      dreaming: { source: 'host', provider: '', model: '' },
      experience: { source: 'host', provider: '', model: '' },
    },
  },
  // Phase 2 & 3：统一云端 API 配置层（未开启或未填 Key 时自动无感回退本机服务）
  cloud_apis: {
    embedding: { enabled: false, provider: 'openai_compat', base_url: '', api_key: '', model: '' },
    tts: { enabled: false, provider: 'indextts', base_url: '', api_key: '', model: '', voice: '' },
    vision: { enabled: false, provider: 'openai_compat', base_url: '', api_key: '', model: '' },
    summary: { enabled: false, provider: 'openai_compat', base_url: '', api_key: '', model: '' },
  },
  // Phase 3：OneBot / Milky 多协议热备故障转移配置
  transport: {
    failover_enabled: false,
    milky_enabled: false,
    milky_base_url: '',
    milky_access_token: '',
  },
}

function deepMergeInPlace(target, patch) {
  for (const [key, val] of Object.entries(patch)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue
    if (val === undefined) continue
    if (val && typeof val === 'object' && !Array.isArray(val) && target[key] && typeof target[key] === 'object' && !Array.isArray(target[key])) {
      deepMergeInPlace(target[key], val)
    } else {
      target[key] = structuredClone(val)
    }
  }
  return target
}

function deepMerge(base, patch) {
  const out = structuredClone(base)
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return out
  return deepMergeInPlace(out, patch)
}

export function shanghaiNow(now = Date.now()) {
  const s = fastShanghaiNow(now)
  return {
    now: s.nowMs,
    date: s.date,
    time: s.hhmm,
    year: s.year,
    month: s.month,
    day: s.day,
    hour: s.hour,
    minute: s.minute,
    totalMinutes: s.hour * 60 + s.minute,
    dayStartMs: s.dayStartMs,
    dayEndMs: s.dayEndMs,
  }
}

export class DafeiyuStore {
  constructor(dataDir, { now = () => Date.now(), rootDataDir = null, profileId = 'default' } = {}) {
    this.dataDir = dataDir
    this.rootDataDir = rootDataDir || dataDir
    this.profileId = String(profileId || 'default').trim() || 'default'
    this.sessionPrefix = this.profileId === 'default'
      ? 'dafeiyu'
      : `dafeiyu-p-${this.profileId.replace(/[^a-z0-9_-]/gi, '').toLowerCase().slice(0, 32)}`
    this.now = now
    this.workspaceDir = join(dataDir, 'workspaces', 'home')
    mkdirSync(this.workspaceDir, { recursive: true })
    this.dbPath = join(dataDir, 'dafeiyu.sqlite')
    mkdirSync(dirname(this.dbPath), { recursive: true })
    this._closed = false
    this._settingsCache = null
    this._mediaSyncHook = null
    this.db = new DatabaseSync(this.dbPath)
    try {
      this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000; PRAGMA temp_store = MEMORY;')
      this._initSchema()
      this._migrateColumns()
      this._ensurePerformanceIndexes()
      this._migrateLearningCards()
      this._ensureDefaults()
      try { chmodSync(this.dbPath, 0o600) } catch {}
    } catch (err) {
      try { this.db.close() } catch {}
      this._closed = true
      throw err
    }
  }

  _ensurePerformanceIndexes() {
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_timeline_target_created ON timeline_events(target_qq, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_timeline_target_role_created ON timeline_events(target_qq, role, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_proactive_kind_status_created ON proactive_outbox(kind, status, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_proactive_status_updated ON proactive_outbox(status, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_idle_kind_created ON idle_activities(kind, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_tieba_inbox_handled_seen ON tieba_inbox_seen(handled, seen_at ASC);
      CREATE INDEX IF NOT EXISTS idx_tieba_outbox_thread_status ON tieba_outbox(thread_id, status, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_tieba_sample_bar_created ON tieba_bar_samples(bar, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_diaries_created ON diaries(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_group_public_gid_created ON group_public_events(group_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_stickers_pack_hash ON sticker_assets(pack_id, content_hash);
      CREATE INDEX IF NOT EXISTS idx_bili_watched_date ON bilibili_watched(watched_date);
      CREATE INDEX IF NOT EXISTS idx_bili_outbox_date_status ON bilibili_outbox(created_date, status, kind);
    `)
  }

  withTransaction(fn) {
    this.db.exec('BEGIN')
    try {
      const res = fn()
      this.db.exec('COMMIT')
      return res
    } catch (err) {
      try { this.db.exec('ROLLBACK') } catch {}
      throw err
    }
  }

  _initSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS life_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        energy REAL NOT NULL DEFAULT 82,
        mood_label TEXT NOT NULL DEFAULT '平静开心',
        mood_score REAL NOT NULL DEFAULT 75,
        sleep_stage TEXT NOT NULL DEFAULT 'awake',
        last_wake_at INTEGER DEFAULT 0,
        last_sleep_at INTEGER DEFAULT 0,
        location_text TEXT NOT NULL DEFAULT '大肥鱼的小屋',
        current_activity TEXT NOT NULL DEFAULT '整理桌面，看看窗外',
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS daily_schedules (
        id TEXT PRIMARY KEY,
        date TEXT NOT NULL,
        start_time TEXT NOT NULL,
        end_time TEXT NOT NULL,
        title TEXT NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'planned',
        kind TEXT NOT NULL DEFAULT 'intent',
        busy_level TEXT NOT NULL DEFAULT 'free',
        location TEXT NOT NULL DEFAULT '',
        source TEXT NOT NULL DEFAULT 'purpose',
        source_ref TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_schedules_date ON daily_schedules(date, start_time);

      CREATE TABLE IF NOT EXISTS important_dates (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        month INTEGER NOT NULL,
        day INTEGER NOT NULL,
        year INTEGER,
        kind TEXT NOT NULL DEFAULT 'custom',
        note TEXT NOT NULL DEFAULT '',
        source_quote TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS followups (
        id TEXT PRIMARY KEY,
        target_qq TEXT NOT NULL,
        topic TEXT NOT NULL,
        context_note TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'open',
        sent_at INTEGER DEFAULT 0,
        due_at INTEGER DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_followups_target ON followups(target_qq, status);

      -- 「我会牢牢记住你」四层记忆表 --
      CREATE TABLE IF NOT EXISTS person_profiles (
        target_qq TEXT PRIMARY KEY,
        nickname TEXT NOT NULL DEFAULT '',
        preferred_call TEXT NOT NULL DEFAULT '主人',
        relationship TEXT NOT NULL DEFAULT '最重要的人',
        weight INTEGER NOT NULL DEFAULT 85, -- 0..100 分量滑杆：越高淡忘越慢
        weight_locked INTEGER NOT NULL DEFAULT 0,
        notes TEXT NOT NULL DEFAULT '',
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS core_memory (
        id TEXT PRIMARY KEY,
        target_qq TEXT NOT NULL DEFAULT '',
        label TEXT NOT NULL,
        content TEXT NOT NULL,
        salience REAL NOT NULL DEFAULT 0.8,
        updated_at INTEGER NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_core_mem_target_label ON core_memory(target_qq, label);

      CREATE TABLE IF NOT EXISTS timeline_events (
        id TEXT PRIMARY KEY,
        target_qq TEXT NOT NULL,
        role TEXT NOT NULL, -- user | assistant | self
        content TEXT NOT NULL,
        summarized INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_timeline_target ON timeline_events(target_qq, summarized, created_at ASC);

      CREATE TABLE IF NOT EXISTS memories (
        id TEXT PRIMARY KEY,
        scope TEXT NOT NULL DEFAULT 'private',
        target_qq TEXT NOT NULL DEFAULT '',
        kind TEXT NOT NULL DEFAULT 'fact', -- fact | experience | milestone | preference | imprint
        content TEXT NOT NULL,
        source_quote TEXT NOT NULL DEFAULT '',
        salience REAL NOT NULL DEFAULT 0.65,
        imprint INTEGER NOT NULL DEFAULT 0, -- 1 = 永久烙印不淡忘
        status TEXT NOT NULL DEFAULT 'active', -- active | faded | forgotten
        recall_count INTEGER NOT NULL DEFAULT 0,
        last_recalled_at INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_memories_target ON memories(target_qq, created_at DESC);

      CREATE TABLE IF NOT EXISTS diaries (
        id TEXT PRIMARY KEY,
        date TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'diary',
        title TEXT NOT NULL DEFAULT '',
        content TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_diaries_kind ON diaries(kind, created_at DESC);

      CREATE TABLE IF NOT EXISTS proactive_outbox (
        id TEXT PRIMARY KEY,
        dedupe_key TEXT UNIQUE,
        target_qq TEXT NOT NULL,
        kind TEXT NOT NULL,
        prompt_hint TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        result_text TEXT NOT NULL DEFAULT '',
        reason TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_proactive_created ON proactive_outbox(created_at DESC);

      CREATE TABLE IF NOT EXISTS recall_events (
        id TEXT PRIMARY KEY,
        target_qq TEXT NOT NULL,
        message_id TEXT NOT NULL,
        content_excerpt TEXT NOT NULL DEFAULT '',
        recalled_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_recall_target ON recall_events(target_qq, recalled_at DESC);

      CREATE TABLE IF NOT EXISTS turn_metrics (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'chat',
        ttft_ms INTEGER DEFAULT 0,
        total_ms INTEGER DEFAULT 0,
        input_tokens INTEGER DEFAULT 0,
        cached_tokens INTEGER DEFAULT 0,
        output_tokens INTEGER DEFAULT 0,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_metrics_created ON turn_metrics(created_at DESC);

      -- 「我会永远陪着你」表达学习规则表（情境 + 说法判重、候选/采纳/负反馈冷却）--
      CREATE TABLE IF NOT EXISTS learning_cards (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL DEFAULT 'phrase', -- slang | phrase | style
        situation TEXT NOT NULL DEFAULT '', -- 适用情境（同说法不同情境会合并到这里）
        label TEXT NOT NULL, -- 说法/表达/梗
        label_key TEXT NOT NULL DEFAULT '', -- 归一化说法判重键（唯一）
        meaning TEXT NOT NULL DEFAULT '',
        cues TEXT NOT NULL DEFAULT '',
        applies_to TEXT NOT NULL DEFAULT '',
        avoid_in TEXT NOT NULL DEFAULT '',
        source_type TEXT NOT NULL DEFAULT 'chat', -- chat | tieba | manual
        source_quote TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'candidate', -- candidate | active | cooldown | paused | rejected
        observations INTEGER NOT NULL DEFAULT 1,
        use_count INTEGER NOT NULL DEFAULT 0,
        negative_count INTEGER NOT NULL DEFAULT 0,
        cooldown_until INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_learning_status ON learning_cards(status, updated_at DESC);

      CREATE TABLE IF NOT EXISTS idle_activities (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL, -- tieba_browse | idle_chat | memory_summary
        summary TEXT NOT NULL,
        detail_json TEXT NOT NULL DEFAULT '{}',
        shared_to_owner INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_idle_created ON idle_activities(created_at DESC);

      -- 贴吧完整能力表：Outbox 发表审计、各吧接话样本库、回复去重、签到记录 --
      CREATE TABLE IF NOT EXISTS tieba_outbox (
        id TEXT PRIMARY KEY,
        dedupe_key TEXT UNIQUE,
        kind TEXT NOT NULL, -- tieba.reply | tieba.post | tieba.sign
        bar TEXT NOT NULL,
        thread_id TEXT NOT NULL DEFAULT '',
        post_id TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL DEFAULT '',
        body TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'draft', -- draft | submitting | confirmed | blocked | unknown | failed
        receipt_json TEXT NOT NULL DEFAULT '{}',
        reason TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_tieba_outbox_created ON tieba_outbox(created_at DESC);

      CREATE TABLE IF NOT EXISTS life_vectors (
        item_type TEXT NOT NULL CHECK (item_type IN ('diary', 'idle')),
        item_id TEXT NOT NULL,
        model TEXT NOT NULL,
        dim INTEGER NOT NULL,
        norm REAL NOT NULL,
        embedding BLOB NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (item_type, item_id)
      );
      CREATE INDEX IF NOT EXISTS idx_life_vectors_model ON life_vectors(item_type, model);

      CREATE TABLE IF NOT EXISTS tieba_bar_samples (
        id TEXT PRIMARY KEY,
        bar TEXT NOT NULL,
        thread_id TEXT NOT NULL,
        post_id TEXT NOT NULL,
        author_uid TEXT NOT NULL DEFAULT '',
        author_name TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL DEFAULT 'chat', -- chat | joke | help
        text TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_tieba_sample_post ON tieba_bar_samples(bar, post_id);

      CREATE TABLE IF NOT EXISTS tieba_inbox_seen (
        reply_key TEXT PRIMARY KEY,
        bar TEXT NOT NULL DEFAULT '',
        thread_id TEXT NOT NULL DEFAULT '',
        post_id TEXT NOT NULL DEFAULT '',
        quote_pid TEXT NOT NULL DEFAULT '',
        is_floor INTEGER NOT NULL DEFAULT 0,
        author_name TEXT NOT NULL DEFAULT '',
        content TEXT NOT NULL DEFAULT '',
        handled INTEGER NOT NULL DEFAULT 0,
        seen_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS tieba_sign_logs (
        day TEXT NOT NULL,
        bar TEXT NOT NULL,
        status TEXT NOT NULL, -- confirmed | skipped | failed
        message TEXT NOT NULL DEFAULT '',
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (day, bar)
      );

      -- 表情包素材库 --
      CREATE TABLE IF NOT EXISTS sticker_assets (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        emotion TEXT NOT NULL DEFAULT '通用',
        tags TEXT NOT NULL DEFAULT '',
        use_when TEXT NOT NULL DEFAULT '',
        file_path TEXT NOT NULL,
        media_type TEXT NOT NULL DEFAULT 'image/png',
        source_type TEXT NOT NULL DEFAULT 'upload', -- upload | qq_collect
        use_count INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_stickers_emotion ON sticker_assets(emotion, created_at DESC);

      -- 独立梗图库（与表情包体系完全隔离，仅由大肥鱼主动收集与主动发送，绝不走概率兜底） --
      CREATE TABLE IF NOT EXISTS meme_assets (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        vibe TEXT NOT NULL DEFAULT '抽象',
        tags TEXT NOT NULL DEFAULT '',
        caption TEXT NOT NULL DEFAULT '',
        visible_text TEXT NOT NULL DEFAULT '',
        use_when TEXT NOT NULL DEFAULT '',
        file_path TEXT NOT NULL,
        media_type TEXT NOT NULL DEFAULT 'image/png',
        source_type TEXT NOT NULL DEFAULT 'qq_collect', -- qq_collect | tieba_collect | upload
        source_ref TEXT NOT NULL DEFAULT '',
        content_hash TEXT NOT NULL DEFAULT '',
        embedding_blob BLOB,
        embedding_model TEXT NOT NULL DEFAULT '',
        use_count INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_memes_vibe ON meme_assets(vibe, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_memes_hash ON meme_assets(content_hash);

      -- 梗Wiki 本地增量同步词库（持久化热梗/抽象人物/语录与语义向量） --
      CREATE TABLE IF NOT EXISTS gengwiki_entries (
        entry_key TEXT PRIMARY KEY,
        kind TEXT NOT NULL, -- meme | person
        title TEXT NOT NULL,
        aliases_json TEXT NOT NULL DEFAULT '[]',
        tags_json TEXT NOT NULL DEFAULT '[]',
        summary TEXT NOT NULL DEFAULT '',
        quotes_json TEXT NOT NULL DEFAULT '[]',
        content_hash TEXT NOT NULL DEFAULT '',
        embedding_blob BLOB,
        embedding_model TEXT NOT NULL DEFAULT '',
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_gengwiki_kind ON gengwiki_entries(kind, updated_at DESC);

      -- 群聊状态（临时封锁 LLM 开关）与群相识卡（known_names） --
      CREATE TABLE IF NOT EXISTS group_states (
        group_id TEXT PRIMARY KEY,
        group_name TEXT NOT NULL DEFAULT '',
        llm_blocked INTEGER NOT NULL DEFAULT 0,
        blocked_by TEXT NOT NULL DEFAULT '',
        blocked_at INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS group_member_names (
        user_id TEXT NOT NULL,
        group_id TEXT NOT NULL,
        display_name TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, group_id, display_name)
      );

      -- 每日穿搭（Outfit） --
      CREATE TABLE IF NOT EXISTS daily_outfits (
        date TEXT PRIMARY KEY,
        style TEXT NOT NULL DEFAULT '',
        summary TEXT NOT NULL DEFAULT '',
        accessories TEXT NOT NULL DEFAULT '',
        note TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL
      );

      -- 群聊公开近期话题（单向供私聊衔接，私聊永不反向进入群聊） --
      CREATE TABLE IF NOT EXISTS group_public_events (
        id TEXT PRIMARY KEY,
        group_id TEXT NOT NULL,
        speaker TEXT NOT NULL DEFAULT '',
        text TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_group_public_created ON group_public_events(created_at DESC);

      -- QQ 空间动态已处理去重表 --
      CREATE TABLE IF NOT EXISTS qzone_seen (
        tid TEXT PRIMARY KEY,
        target_uin TEXT NOT NULL DEFAULT '',
        liked INTEGER NOT NULL DEFAULT 0,
        commented INTEGER NOT NULL DEFAULT 0,
        seen_at INTEGER NOT NULL
      );

      -- B站已刷视频与日报足迹表 --
      CREATE TABLE IF NOT EXISTS bilibili_watched (
        bvid TEXT PRIMARY KEY,
        aid TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL DEFAULT '',
        author TEXT NOT NULL DEFAULT '',
        source_mode TEXT NOT NULL DEFAULT '',
        keyword TEXT NOT NULL DEFAULT '',
        has_subtitles INTEGER NOT NULL DEFAULT 0,
        summary TEXT NOT NULL DEFAULT '',
        worth_sharing INTEGER NOT NULL DEFAULT 0,
        share_angle TEXT NOT NULL DEFAULT '',
        liked INTEGER NOT NULL DEFAULT 0,
        commented INTEGER NOT NULL DEFAULT 0,
        watched_date TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_bili_watched_created ON bilibili_watched(created_at DESC);

      -- B站发件回执 Outbox（评论 / 回复 / 点赞 / 投币 / 动态） --
      CREATE TABLE IF NOT EXISTS bilibili_outbox (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        bvid TEXT NOT NULL DEFAULT '',
        oid TEXT NOT NULL DEFAULT '',
        rpid TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL DEFAULT '',
        body TEXT NOT NULL DEFAULT '',
        has_image INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'confirmed',
        error TEXT NOT NULL DEFAULT '',
        created_date TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_bili_outbox_created ON bilibili_outbox(created_at DESC);

      -- B站回复 / @ 通知收件箱 --
      CREATE TABLE IF NOT EXISTS bilibili_inbox (
        reply_key TEXT PRIMARY KEY,
        kind TEXT NOT NULL DEFAULT 'reply',
        object_type TEXT NOT NULL DEFAULT '1',
        oid TEXT NOT NULL DEFAULT '',
        root_id TEXT NOT NULL DEFAULT '',
        parent_id TEXT NOT NULL DEFAULT '',
        author_uid TEXT NOT NULL DEFAULT '',
        author_name TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL DEFAULT '',
        content TEXT NOT NULL DEFAULT '',
        handled INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_bili_inbox_handled ON bilibili_inbox(handled, created_at DESC);
    `)
  }

  _migrateColumns() {
    const addCol = (table, col, def) => {
      const cols = this.db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name)
      if (!cols.includes(col)) {
        this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`)
      }
    }
    // 兼容旧版已创建的 memories 与 learning_cards 表
    addCol('memories', 'salience', 'REAL NOT NULL DEFAULT 0.65')
    addCol('memories', 'imprint', 'INTEGER NOT NULL DEFAULT 0')
    addCol('memories', 'status', "TEXT NOT NULL DEFAULT 'active'")
    addCol('memories', 'recall_count', 'INTEGER NOT NULL DEFAULT 0')
    addCol('memories', 'last_recalled_at', 'INTEGER NOT NULL DEFAULT 0')

    addCol('learning_cards', 'situation', "TEXT NOT NULL DEFAULT ''")
    addCol('learning_cards', 'observations', 'INTEGER NOT NULL DEFAULT 1')
    addCol('learning_cards', 'negative_count', 'INTEGER NOT NULL DEFAULT 0')
    addCol('learning_cards', 'cooldown_until', 'INTEGER NOT NULL DEFAULT 0')
    addCol('learning_cards', 'label_key', "TEXT NOT NULL DEFAULT ''")

    addCol('tieba_inbox_seen', 'quote_pid', "TEXT NOT NULL DEFAULT ''")
    addCol('tieba_inbox_seen', 'is_floor', 'INTEGER NOT NULL DEFAULT 0')

    // 表情包语义标注与向量索引字段
    addCol('sticker_assets', 'pack_id', "TEXT NOT NULL DEFAULT 'custom'")
    addCol('sticker_assets', 'pack_name', "TEXT NOT NULL DEFAULT '自定义收藏'")
    addCol('sticker_assets', 'category', "TEXT NOT NULL DEFAULT ''")
    addCol('sticker_assets', 'caption', "TEXT NOT NULL DEFAULT ''")
    addCol('sticker_assets', 'visible_text', "TEXT NOT NULL DEFAULT ''")
    addCol('sticker_assets', 'content_hash', "TEXT NOT NULL DEFAULT ''")
    addCol('sticker_assets', 'embedding_blob', 'BLOB')
    addCol('sticker_assets', 'embedding_model', "TEXT NOT NULL DEFAULT ''")
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_stickers_pack ON sticker_assets(pack_id, category, created_at DESC)')

    // AGI 原生日程结构化字段（完全兼容旧表）
    addCol('daily_schedules', 'kind', "TEXT NOT NULL DEFAULT 'intent'")
    addCol('daily_schedules', 'busy_level', "TEXT NOT NULL DEFAULT 'free'")
    addCol('daily_schedules', 'location', "TEXT NOT NULL DEFAULT ''")
    addCol('daily_schedules', 'source', "TEXT NOT NULL DEFAULT 'purpose'")
    addCol('daily_schedules', 'source_ref', "TEXT NOT NULL DEFAULT ''")
  }

  _combineLearningText(base, extra, maxLen) {
    const a = String(base || '').trim()
    const b = String(extra || '').trim()
    if (!b || a.includes(b)) return a
    if (!a) return b.slice(0, maxLen)
    const merged = `${a}；${b}`
    return merged.length <= maxLen ? merged : a
  }

  _mergeLearningCardRows(base, extra) {
    if (!base || !extra) return base
    const status = base.status === 'rejected' || extra.status === 'rejected'
      ? 'rejected'
      : base.status === 'candidate' && extra.status === 'active'
        ? 'active'
        : base.status
    const merged = {
      kind: base.kind || extra.kind || 'phrase',
      situation: this._combineLearningText(base.situation, extra.situation, 80),
      meaning: base.meaning || extra.meaning || '',
      cues: this._combineLearningText(base.cues, extra.cues, 200),
      applies_to: this._combineLearningText(base.applies_to, extra.applies_to, 200),
      avoid_in: this._combineLearningText(base.avoid_in, extra.avoid_in, 200),
      source_quote: base.source_quote || extra.source_quote || '',
      status,
      observations: (base.observations || 1) + (extra.observations || 1),
      use_count: (base.use_count || 0) + (extra.use_count || 0),
      negative_count: (base.negative_count || 0) + (extra.negative_count || 0),
      cooldown_until: Math.max(base.cooldown_until || 0, extra.cooldown_until || 0),
      updated_at: Math.max(base.updated_at || 0, extra.updated_at || 0),
      label_key: base.label_key || extra.label_key || normalizeLearningLabel(base.label),
    }
    this.db.prepare(`
      UPDATE learning_cards SET kind=?, situation=?, meaning=?, cues=?, applies_to=?, avoid_in=?, source_quote=?, status=?, observations=?, use_count=?, negative_count=?, cooldown_until=?, label_key=?, updated_at=? WHERE id=?
    `).run(
      merged.kind,
      merged.situation,
      merged.meaning,
      merged.cues,
      merged.applies_to,
      merged.avoid_in,
      merged.source_quote,
      merged.status,
      merged.observations,
      merged.use_count,
      merged.negative_count,
      merged.cooldown_until,
      merged.label_key,
      merged.updated_at,
      base.id
    )
    this.db.prepare('DELETE FROM learning_cards WHERE id = ?').run(extra.id)
    return { ...base, ...merged }
  }

  // 启动时仅当存在未回填行或唯一索引缺失时才执行迁移，避免每次重启全表重写
  _migrateLearningCards() {
    const hasIdx = this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'idx_learning_label_key' LIMIT 1").get()
    const hasAnyRow = this.db.prepare('SELECT 1 FROM learning_cards LIMIT 1').get()
    if (hasIdx && !hasAnyRow) return
    const cards = this.db.prepare('SELECT * FROM learning_cards ORDER BY created_at ASC, rowid ASC').all()
    const canonicalByKey = new Map()
    this.withTransaction(() => {
      for (const card of cards) {
        const labelKey = normalizeLearningLabel(card.label) || `__empty_${card.id}`
        const base = canonicalByKey.get(labelKey)
        if (base) {
          canonicalByKey.set(labelKey, this._mergeLearningCardRows(base, card))
          continue
        }
        const cur = this.db.prepare('SELECT * FROM learning_cards WHERE id = ?').get(card.id)
        if (!cur) continue
        this.db.prepare('UPDATE learning_cards SET label_key = ? WHERE id = ?').run(labelKey, card.id)
        canonicalByKey.set(labelKey, { ...cur, label_key: labelKey })
      }
    })
    this.db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_learning_label_key ON learning_cards(label_key)')
  }

  _ensureDefaults() {
    const existing = this.db.prepare('SELECT value_json FROM settings WHERE key = ?').get('main')
    if (!existing) {
      this.db.prepare('INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)').run(
        'main',
        JSON.stringify(DEFAULT_SETTINGS),
        this.now()
      )
    }
    const life = this.db.prepare('SELECT id FROM life_state WHERE id = 1').get()
    if (!life) {
      this.db.prepare(`
        INSERT INTO life_state (id, energy, mood_label, mood_score, sleep_stage, last_wake_at, last_sleep_at, location_text, current_activity, updated_at)
        VALUES (1, 82, '平静开心', 75, 'awake', 0, 0, '大肥鱼的小屋', '伸个懒腰，看看今天有什么安排', ?)
      `).run(this.now())
    }
  }

  getSettings() {
    if (this._settingsCache) return structuredClone(this._settingsCache)
    const row = this.db.prepare('SELECT value_json FROM settings WHERE key = ?').get('main')
    if (!row) {
      this._settingsCache = structuredClone(DEFAULT_SETTINGS)
      return structuredClone(this._settingsCache)
    }
    try {
      this._settingsCache = deepMerge(DEFAULT_SETTINGS, JSON.parse(row.value_json))
      return structuredClone(this._settingsCache)
    } catch {
      return structuredClone(DEFAULT_SETTINGS)
    }
  }

  updateSettings(patch) {
    const next = deepMerge(this.getSettings(), patch)
    // 双向对齐 laya.enabled 与历史键 onebot.laya_gate_enabled，消除双配置键漂移
    if (patch?.laya?.enabled !== undefined && patch?.onebot?.laya_gate_enabled === undefined && next.onebot) {
      next.onebot.laya_gate_enabled = Boolean(next.laya.enabled)
    } else if (patch?.onebot?.laya_gate_enabled !== undefined && patch?.laya?.enabled === undefined && next.laya) {
      next.laya.enabled = Boolean(next.onebot.laya_gate_enabled)
    }
    // 严格约束：贴吧的准回帖、准发新帖、准学白名单必须始终是常逛的吧（bars）的子集
    if (next.tieba) {
      const cleanBar = b => String(b || '').trim().replace(/吧$/, '').trim()
      const bars = [...new Set((next.tieba.bars || []).map(cleanBar).filter(Boolean))]
      next.tieba.bars = bars
      const allowedSet = new Set(bars)
      for (const listKey of ['autonomous_reply_bars', 'proactive_post_bars', 'learning_bars']) {
        next.tieba[listKey] = [...new Set((next.tieba[listKey] || []).map(cleanBar).filter(b => allowedSet.has(b)))]
      }
      // 仅当本次修改了 tieba.bars 且未显式指定 proactive.idle_tieba_bars 时，才同步覆盖 idle_tieba_bars
      if (next.proactive) {
        if (Array.isArray(patch?.proactive?.idle_tieba_bars)) {
          next.proactive.idle_tieba_bars = [...new Set(next.proactive.idle_tieba_bars.map(cleanBar).filter(Boolean))]
        } else if (Array.isArray(patch?.tieba?.bars) && bars.length) {
          next.proactive.idle_tieba_bars = [...bars]
        }
      }
    }
    this.db.prepare('INSERT OR REPLACE INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)').run(
      'main',
      JSON.stringify(next),
      this.now()
    )
    this._settingsCache = structuredClone(next)
    return next
  }

  listPersonaBackups() {
    const row = this.db.prepare('SELECT value_json FROM settings WHERE key = ?').get('persona_lab_backups')
    if (!row) return []
    try {
      const arr = JSON.parse(row.value_json)
      return Array.isArray(arr) ? arr : []
    } catch {
      return []
    }
  }

  savePersonaBackup(label = '应用新草稿前自动备份') {
    const cur = this.getSettings()
    const list = this.listPersonaBackups()
    const entry = {
      id: `pb_${randomUUID().slice(0, 8)}`,
      label: String(label || '自动备份').slice(0, 60),
      role_name: String(cur.role_name || '小鲸鱼'),
      persona: String(cur.persona || ''),
      created_at: this.now(),
    }
    list.unshift(entry)
    if (list.length > 12) list.length = 12
    this.db.prepare('INSERT OR REPLACE INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)').run(
      'persona_lab_backups',
      JSON.stringify(list),
      this.now()
    )
    return entry
  }

  getKv(key, fallback = null) {
    try {
      const row = this.db.prepare('SELECT value_json FROM settings WHERE key = ?').get(String(key || ''))
      if (!row?.value_json) return fallback
      return JSON.parse(row.value_json)
    } catch {
      return fallback
    }
  }

  setKv(key, value) {
    const k = String(key || '').trim()
    if (!k) return
    try {
      this.db.prepare('INSERT OR REPLACE INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)').run(
        k,
        JSON.stringify(value),
        this.now()
      )
      if (k === 'main') this._settingsCache = null
    } catch {}
  }

  restorePersonaBackup(backupId) {
    const list = this.listPersonaBackups()
    const found = list.find(x => x.id === backupId)
    if (!found) return null
    this.savePersonaBackup('恢复快照前自动备份')
    const settings = this.updateSettings({
      role_name: found.role_name || this.getSettings().role_name,
      persona: found.persona || '',
    })
    return { restored: found, settings, backups: this.listPersonaBackups() }
  }

  privateSessionId(userId) {
    const uid = String(userId || '').trim()
    return uid ? `${this.sessionPrefix}-qq-private-${uid}` : ''
  }

  groupSessionId(groupId) {
    const gid = String(groupId || '').trim()
    return gid ? `${this.sessionPrefix}-qq-group-${gid}` : ''
  }

  // --- 贴吧私密 Cookie 凭据（独立 0600 文件，不随普通配置暴露） ---
  _tiebaSecretPath() {
    const dir = join(this.dataDir, '.secrets')
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    return join(dir, 'tieba-cookie.txt')
  }

  getTiebaCookie() {
    const p = this._tiebaSecretPath()
    if (existsSync(p)) {
      try {
        const v = readFileSync(p, 'utf8').trim()
        if (v) return v
      } catch {}
    }
    if (this.rootDataDir && this.rootDataDir !== this.dataDir) {
      const rp = join(this.rootDataDir, '.secrets', 'tieba-cookie.txt')
      if (existsSync(rp)) {
        try { return readFileSync(rp, 'utf8').trim() } catch {}
      }
    }
    return ''
  }

  setTiebaCookie(rawCookie) {
    const p = this._tiebaSecretPath()
    const clean = String(rawCookie || '')
      .replace(/[\r\n]/g, '')
      .split(';')
      .map(s => s.trim())
      .filter(s => /^[A-Za-z0-9_.-]+=[^;\r\n]+$/.test(s) && !/=undefined$/i.test(s))
      .join('; ')
    if (!clean) {
      if (existsSync(p)) unlinkSync(p)
      return { configured: false }
    }
    writeFileSync(p, clean, { mode: 0o600 })
    try { chmodSync(p, 0o600) } catch {}
    return { configured: true, has_bduss: /(?:^|;\s*)BDUSS=[^;]+/i.test(clean), has_stoken: /(?:^|;\s*)STOKEN=[^;]+/i.test(clean) }
  }

  // --- 贴吧 Outbox、样本库、回复去重与签到记录 ---
  createTiebaOutbox({ dedupe_key = null, kind, bar, thread_id = '', post_id = '', title = '', body = '', status = 'draft', reason = '' }) {
    const id = randomUUID()
    const ts = this.now()
    try {
      this.db.prepare(`
        INSERT INTO tieba_outbox (id, dedupe_key, kind, bar, thread_id, post_id, title, body, status, receipt_json, reason, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', ?, ?, ?)
      `).run(id, dedupe_key, String(kind), String(bar), String(thread_id), String(post_id), String(title).slice(0, 120), String(body).slice(0, 4000), status, String(reason).slice(0, 300), ts, ts)
      return this.db.prepare('SELECT * FROM tieba_outbox WHERE id = ?').get(id)
    } catch (err) {
      if (String(err.message).includes('UNIQUE')) return null
      throw err
    }
  }

  updateTiebaOutbox(id, patch) {
    const cur = this.db.prepare('SELECT * FROM tieba_outbox WHERE id = ?').get(id)
    if (!cur) return null
    const next = { ...cur, ...patch, updated_at: this.now() }
    this.db.prepare('UPDATE tieba_outbox SET status=?, receipt_json=?, reason=?, updated_at=? WHERE id=?').run(
      next.status,
      typeof next.receipt_json === 'string' ? next.receipt_json : JSON.stringify(next.receipt_json || {}),
      String(next.reason || '').slice(0, 300),
      next.updated_at,
      id
    )
    return this.db.prepare('SELECT * FROM tieba_outbox WHERE id = ?').get(id)
  }

  listTiebaOutbox(limit = 20) {
    return this.db.prepare('SELECT * FROM tieba_outbox ORDER BY created_at DESC LIMIT ?').all(limit)
  }

  countTiebaWritesInHour() {
    const since = this.now() - 3600000
    const row = this.db.prepare(`SELECT COUNT(*) AS n FROM tieba_outbox WHERE kind IN ('tieba.reply', 'tieba.reply_image', 'tieba.post') AND status IN ('submitting', 'confirmed', 'unknown') AND created_at >= ?`).get(since)
    return Number(row?.n || 0)
  }

  lastTiebaWriteAt() {
    const row = this.db.prepare(`SELECT created_at FROM tieba_outbox WHERE kind IN ('tieba.reply', 'tieba.reply_image', 'tieba.post') AND status IN ('submitting', 'confirmed', 'unknown') ORDER BY created_at DESC LIMIT 1`).get()
    return Number(row?.created_at || 0)
  }

  addTiebaBarSample({ bar, thread_id, post_id, author_uid = '', author_name = '', category = 'chat', text }) {
    const clean = String(text || '').trim()
    if (!clean || clean.length < 4) return false
    // 排除纯水经验（3、666、顶、签到、纯数字等）
    if (/^(?:[0-9\s]+|666+|顶+|dd+|签到|经验\+\d|挽尊|暖贴|路过|水+|打卡)[!！。.？?~～\s]*$/i.test(clean)) return false
    try {
      this.db.prepare(`
        INSERT OR IGNORE INTO tieba_bar_samples (id, bar, thread_id, post_id, author_uid, author_name, category, text, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(randomUUID(), String(bar), String(thread_id), String(post_id), String(author_uid), String(author_name).slice(0, 60), category, clean.slice(0, 260), this.now())
      return true
    } catch { return false }
  }

  listTiebaBarSamples(bar = '', limit = 15) {
    if (bar) return this.db.prepare('SELECT * FROM tieba_bar_samples WHERE bar = ? ORDER BY created_at DESC LIMIT ?').all(String(bar), limit)
    return this.db.prepare('SELECT * FROM tieba_bar_samples ORDER BY created_at DESC LIMIT ?').all(limit)
  }

  hasTiebaInboxSeen(reply_key) {
    return !!this.db.prepare('SELECT 1 FROM tieba_inbox_seen WHERE reply_key = ?').get(String(reply_key))
  }

  markTiebaInboxSeen({ reply_key, bar = '', thread_id = '', post_id = '', quote_pid = '', is_floor = 0, author_name = '', content = '', handled = 0 }) {
    this.db.prepare(`
      INSERT OR IGNORE INTO tieba_inbox_seen (reply_key, bar, thread_id, post_id, quote_pid, is_floor, author_name, content, handled, seen_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(String(reply_key), String(bar), String(thread_id), String(post_id), String(quote_pid || ''), is_floor ? 1 : 0, String(author_name).slice(0, 60), String(content).slice(0, 400), handled ? 1 : 0, this.now())
  }

  countRecentTiebaInboxRepliesInThread(thread_id, withinHours = 24) {
    const since = this.now() - Math.max(1, Number(withinHours || 24)) * 3600000
    const row = this.db.prepare(`
      SELECT COUNT(*) AS cnt FROM tieba_outbox
      WHERE thread_id = ? AND status IN ('confirmed', 'unknown') AND created_at >= ?
    `).get(String(thread_id), since)
    return Number(row?.cnt || 0)
  }

  hasRepliedTiebaThread(thread_id) {
    const tid = String(thread_id || '').trim()
    if (!tid) return false
    const row = this.db.prepare(`
      SELECT 1 FROM tieba_outbox
      WHERE thread_id = ? AND post_id = '' AND status IN ('confirmed', 'unknown', 'submitting')
      LIMIT 1
    `).get(tid)
    return !!row
  }

  listTiebaInbox(limit = 20) {
    return this.db.prepare('SELECT * FROM tieba_inbox_seen ORDER BY seen_at DESC LIMIT ?').all(limit)
  }

  listUnhandledTiebaInbox(limit = 5) {
    return this.db.prepare('SELECT * FROM tieba_inbox_seen WHERE handled = 0 ORDER BY seen_at ASC LIMIT ?').all(limit)
  }

  markTiebaInboxHandled(reply_key) {
    this.db.prepare('UPDATE tieba_inbox_seen SET handled = 1 WHERE reply_key = ?').run(String(reply_key))
  }

  recordTiebaSign({ day = shanghaiNow(this.now()).date, bar, status, message = '' }) {
    this.db.prepare(`
      INSERT OR REPLACE INTO tieba_sign_logs (day, bar, status, message, updated_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(day, String(bar), String(status), String(message).slice(0, 200), this.now())
  }

  listTiebaSignLogs(day = shanghaiNow(this.now()).date) {
    return this.db.prepare('SELECT * FROM tieba_sign_logs WHERE day = ? ORDER BY updated_at DESC').all(day)
  }

  // --- 表情包素材库 ---
  setMediaSyncHook(fn) {
    this._mediaSyncHook = typeof fn === 'function' ? fn : null
  }

  _notifyMediaSync(kind, row) {
    if (!this._mediaSyncHook || !row) return
    try { this._mediaSyncHook(kind, row) } catch {}
  }

  stickerDir() {
    const dir = join(this.dataDir, 'stickers')
    mkdirSync(dir, { recursive: true })
    return dir
  }

  addSticker({
    name,
    emotion = '通用',
    tags = '',
    use_when = '',
    bytes,
    media_type = 'image/png',
    source_type = 'upload',
    pack_id = 'custom',
    pack_name = '自定义收藏',
    category = '',
    caption = '',
    visible_text = '',
    content_hash = '',
  }) {
    if (!bytes || !bytes.length) throw new Error('表情包图片数据为空')
    const extMap = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }
    const ext = extMap[media_type] || 'png'
    const id = randomUUID()
    const filePath = join(this.stickerDir(), `${id}.${ext}`)
    writeFileSync(filePath, bytes)
    this.db.prepare(`
      INSERT INTO sticker_assets (
        id, name, emotion, tags, use_when, file_path, media_type, source_type,
        use_count, created_at, pack_id, pack_name, category, caption, visible_text, content_hash
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      String(name || '未命名表情').slice(0, 80),
      String(emotion || '通用').slice(0, 30),
      String(tags || '').slice(0, 300),
      String(use_when || '').slice(0, 300),
      filePath,
      media_type,
      source_type,
      this.now(),
      String(pack_id || 'custom').slice(0, 80),
      String(pack_name || '自定义收藏').slice(0, 80),
      String(category || '').slice(0, 40),
      String(caption || '').slice(0, 600),
      String(visible_text || '').slice(0, 200),
      String(content_hash || '').slice(0, 80)
    )
    const saved = this.getSticker(id)
    this._notifyMediaSync('sticker', saved)
    return saved
  }

  memeDir() {
    const dir = join(this.dataDir, 'memes')
    mkdirSync(dir, { recursive: true })
    return dir
  }

  addMeme({
    name = '未命名梗图',
    vibe = '抽象',
    tags = '',
    caption = '',
    visible_text = '',
    use_when = '',
    bytes,
    media_type = 'image/png',
    source_type = 'qq_collect',
    source_ref = '',
    content_hash = '',
  }) {
    if (!bytes || !bytes.length) throw new Error('梗图图片数据为空')
    const extMap = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }
    const ext = extMap[media_type] || 'png'
    const id = randomUUID()
    const filePath = join(this.memeDir(), `${id}.${ext}`)
    writeFileSync(filePath, bytes)
    this.db.prepare(`
      INSERT INTO meme_assets (
        id, name, vibe, tags, caption, visible_text, use_when, file_path, media_type,
        source_type, source_ref, content_hash, use_count, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
    `).run(
      id,
      String(name || '未命名梗图').slice(0, 80),
      String(vibe || '抽象').slice(0, 30),
      String(tags || '').slice(0, 300),
      String(caption || '').slice(0, 600),
      String(visible_text || '').slice(0, 240),
      String(use_when || '').slice(0, 300),
      filePath,
      media_type,
      String(source_type || 'qq_collect').slice(0, 40),
      String(source_ref || '').slice(0, 240),
      String(content_hash || '').slice(0, 80),
      this.now()
    )
    const saved = this.getMeme(id)
    this._notifyMediaSync('meme', saved)
    return saved
  }

  getMeme(id) {
    return this.db.prepare('SELECT * FROM meme_assets WHERE id = ?').get(String(id)) || null
  }

  findMemeByHash(hash) {
    if (!hash) return null
    return this.db.prepare('SELECT * FROM meme_assets WHERE content_hash = ? LIMIT 1').get(String(hash)) || null
  }

  listMemes({ vibe = '', query = '', limit = 60, offset = 0 } = {}) {
    const conds = []
    const params = []
    if (vibe && vibe !== 'all') {
      conds.push('vibe = ?')
      params.push(String(vibe))
    }
    const q = String(query || '').trim()
    if (q) {
      const like = `%${q}%`
      conds.push('(name LIKE ? OR tags LIKE ? OR caption LIKE ? OR visible_text LIKE ? OR use_when LIKE ? OR vibe LIKE ?)')
      params.push(like, like, like, like, like, like)
    }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : ''
    params.push(Math.max(1, Number(limit) || 60), Math.max(0, Number(offset) || 0))
    return this.db.prepare(`SELECT * FROM meme_assets ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`).all(...params)
  }

  listAllMemesWithEmbeddings() {
    return this.db.prepare('SELECT * FROM meme_assets ORDER BY created_at DESC').all()
  }

  updateMemeEmbedding(id, buffer, modelName = '') {
    this.db.prepare('UPDATE meme_assets SET embedding_blob = ?, embedding_model = ? WHERE id = ?').run(buffer, String(modelName || ''), String(id))
    const row = this.getMeme(id)
    if (row) this._notifyMediaSync('meme', row)
  }

  markMemeUsed(id) {
    this.db.prepare('UPDATE meme_assets SET use_count = use_count + 1 WHERE id = ?').run(String(id))
  }

  deleteMeme(id) {
    const row = this.getMeme(id)
    if (!row) return false
    this.db.prepare('DELETE FROM meme_assets WHERE id = ?').run(String(id))
    try { if (row.file_path && existsSync(row.file_path)) unlinkSync(row.file_path) } catch {}
    return true
  }

  getMemeStats() {
    const total = this.db.prepare('SELECT COUNT(*) AS c FROM meme_assets').get()?.c || 0
    const embedded = this.db.prepare('SELECT COUNT(*) AS c FROM meme_assets WHERE embedding_blob IS NOT NULL').get()?.c || 0
    const byVibe = this.db.prepare('SELECT vibe, COUNT(*) AS count FROM meme_assets GROUP BY vibe ORDER BY count DESC').all()
    return { total, embedded, by_vibe: byVibe }
  }

  getGengWikiEntryHash(entryKey) {
    const row = this.db.prepare('SELECT content_hash, embedding_blob FROM gengwiki_entries WHERE entry_key = ?').get(String(entryKey))
    return row ? { content_hash: row.content_hash || '', has_embedding: Boolean(row.embedding_blob) } : null
  }

  upsertGengWikiEntry({ entry_key, kind, title, aliases = [], tags = [], summary = '', quotes = [], content_hash = '' }) {
    const now = this.now()
    const existing = this.getGengWikiEntryHash(entry_key)
    if (existing && existing.content_hash === content_hash) {
      return { status: 'unchanged', needsEmbedding: !existing.has_embedding }
    }
    this.db.prepare(`
      INSERT INTO gengwiki_entries (
        entry_key, kind, title, aliases_json, tags_json, summary, quotes_json, content_hash, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(entry_key) DO UPDATE SET
        kind = excluded.kind,
        title = excluded.title,
        aliases_json = excluded.aliases_json,
        tags_json = excluded.tags_json,
        summary = excluded.summary,
        quotes_json = excluded.quotes_json,
        content_hash = excluded.content_hash,
        embedding_blob = NULL,
        embedding_model = '',
        updated_at = excluded.updated_at
    `).run(
      String(entry_key),
      String(kind || 'meme'),
      String(title || '').slice(0, 120),
      JSON.stringify(Array.isArray(aliases) ? aliases.slice(0, 10) : []),
      JSON.stringify(Array.isArray(tags) ? tags.slice(0, 12) : []),
      String(summary || '').slice(0, 400),
      JSON.stringify(Array.isArray(quotes) ? quotes.slice(0, 8) : []),
      String(content_hash || ''),
      now
    )
    return { status: existing ? 'updated' : 'added', needsEmbedding: true }
  }

  updateGengWikiEmbedding(entryKey, buffer, modelName = '') {
    this.db.prepare('UPDATE gengwiki_entries SET embedding_blob = ?, embedding_model = ? WHERE entry_key = ?')
      .run(buffer, String(modelName || ''), String(entryKey))
  }

  listGengWikiEntries({ kind = '', limit = 5000 } = {}) {
    const rows = kind
      ? this.db.prepare('SELECT * FROM gengwiki_entries WHERE kind = ? ORDER BY updated_at DESC LIMIT ?').all(String(kind), Math.max(1, Number(limit) || 5000))
      : this.db.prepare('SELECT * FROM gengwiki_entries ORDER BY updated_at DESC LIMIT ?').all(Math.max(1, Number(limit) || 5000))
    return rows.map(r => ({
      entry_key: r.entry_key,
      kind: r.kind,
      title: r.title,
      aliases: (() => { try { return JSON.parse(r.aliases_json || '[]') } catch { return [] } })(),
      tags: (() => { try { return JSON.parse(r.tags_json || '[]') } catch { return [] } })(),
      summary: r.summary || '',
      quotes: (() => { try { return JSON.parse(r.quotes_json || '[]') } catch { return [] } })(),
      content_hash: r.content_hash || '',
      embedding_blob: r.embedding_blob || null,
      embedding_model: r.embedding_model || '',
      updated_at: r.updated_at || 0,
    }))
  }

  getGengWikiStats() {
    const memes = this.db.prepare("SELECT COUNT(*) AS c FROM gengwiki_entries WHERE kind = 'meme'").get()?.c || 0
    const people = this.db.prepare("SELECT COUNT(*) AS c FROM gengwiki_entries WHERE kind = 'person'").get()?.c || 0
    const embedded = this.db.prepare('SELECT COUNT(*) AS c FROM gengwiki_entries WHERE embedding_blob IS NOT NULL').get()?.c || 0
    return { memes, people, total: memes + people, embedded }
  }

  /** 幂等导入表情包合集条目（按 pack_id + content_hash 去重，保留已有向量与使用次数） */
  upsertPackSticker({
    pack_id,
    pack_name,
    category = '',
    name,
    emotion = '通用',
    tags = '',
    use_when = '',
    caption = '',
    visible_text = '',
    content_hash = '',
    file_path,
    media_type = 'image/gif',
  }) {
    const pid = String(pack_id || 'custom').slice(0, 80)
    const hash = String(content_hash || '').slice(0, 80)
    if (hash) {
      const existing = this.db.prepare('SELECT id FROM sticker_assets WHERE pack_id = ? AND content_hash = ?').get(pid, hash)
      if (existing) {
        this.db.prepare(`
          UPDATE sticker_assets
          SET pack_name = ?, category = ?, name = ?, emotion = ?, tags = ?, use_when = ?, caption = ?, visible_text = ?, file_path = ?, media_type = ?
          WHERE id = ?
        `).run(
          String(pack_name || pid).slice(0, 80),
          String(category || '').slice(0, 40),
          String(name || '未命名表情').slice(0, 80),
          String(emotion || '通用').slice(0, 30),
          String(tags || '').slice(0, 300),
          String(use_when || '').slice(0, 300),
          String(caption || '').slice(0, 600),
          String(visible_text || '').slice(0, 200),
          String(file_path || ''),
          media_type,
          existing.id
        )
        this._notifyMediaSync('sticker', this.getSticker(existing.id))
        return { id: existing.id, inserted: false }
      }
    }
    const id = randomUUID()
    this.db.prepare(`
      INSERT INTO sticker_assets (
        id, name, emotion, tags, use_when, file_path, media_type, source_type,
        use_count, created_at, pack_id, pack_name, category, caption, visible_text, content_hash
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, 'pack_import', 0, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      String(name || '未命名表情').slice(0, 80),
      String(emotion || '通用').slice(0, 30),
      String(tags || '').slice(0, 300),
      String(use_when || '').slice(0, 300),
      String(file_path || ''),
      media_type,
      this.now(),
      pid,
      String(pack_name || pid).slice(0, 80),
      String(category || '').slice(0, 40),
      String(caption || '').slice(0, 600),
      String(visible_text || '').slice(0, 200),
      hash
    )
    this._notifyMediaSync('sticker', this.getSticker(id))
    return { id, inserted: true }
  }

  /** 按需局部更新表情元数据（P72 批量补标专用，只改传入的字段，不碰已有向量之外的人工标注） */
  updateStickerMeta(id, patch = {}) {
    const row = this.getSticker(id)
    if (!row) return null
    const next = {
      name: patch.name !== undefined ? String(patch.name).slice(0, 80) : row.name,
      emotion: patch.emotion !== undefined ? String(patch.emotion).slice(0, 30) : row.emotion,
      tags: patch.tags !== undefined ? String(patch.tags).slice(0, 300) : row.tags,
      use_when: patch.use_when !== undefined ? String(patch.use_when).slice(0, 300) : row.use_when,
      caption: patch.caption !== undefined ? String(patch.caption).slice(0, 600) : row.caption,
      visible_text: patch.visible_text !== undefined ? String(patch.visible_text).slice(0, 200) : row.visible_text,
    }
    this.db.prepare(`
      UPDATE sticker_assets
      SET name = ?, emotion = ?, tags = ?, use_when = ?, caption = ?, visible_text = ?
      WHERE id = ?
    `).run(next.name, next.emotion, next.tags, next.use_when, next.caption, next.visible_text, id)
    const updated = this.getSticker(id)
    this._notifyMediaSync('sticker', updated)
    return updated
  }

  setStickerEmbedding(id, vector, model = 'bge-m3') {
    const f32 = vector instanceof Float32Array ? vector : Float32Array.from(vector)
    const blob = Buffer.from(f32.buffer, f32.byteOffset, f32.byteLength)
    this.db.prepare('UPDATE sticker_assets SET embedding_blob = ?, embedding_model = ? WHERE id = ?').run(blob, String(model), String(id))
    const row = this.getSticker(id)
    if (row) this._notifyMediaSync('sticker', row)
  }

  listStickersMissingEmbedding(limit = 64, model = '') {
    if (model) {
      return this.db.prepare(`
        SELECT id, name, emotion, category, tags, use_when, caption, visible_text, pack_name
        FROM sticker_assets
        WHERE embedding_blob IS NULL OR embedding_model != ?
        ORDER BY created_at DESC LIMIT ?
      `).all(String(model), limit)
    }
    return this.db.prepare(`
      SELECT id, name, emotion, category, tags, use_when, caption, visible_text, pack_name
      FROM sticker_assets
      WHERE embedding_blob IS NULL
      ORDER BY created_at DESC LIMIT ?
    `).all(limit)
  }

  listStickersForSearch({ enabledPacks = null } = {}) {
    const baseCols = 'id, name, emotion, category, tags, use_when, caption, visible_text, pack_id, pack_name, file_path, media_type, use_count, embedding_blob, embedding_model'
    if (Array.isArray(enabledPacks) && enabledPacks.length) {
      const ph = enabledPacks.map(() => '?').join(',')
      return this.db.prepare(`SELECT ${baseCols} FROM sticker_assets WHERE pack_id IN (${ph})`).all(...enabledPacks)
    }
    return this.db.prepare(`SELECT ${baseCols} FROM sticker_assets`).all()
  }

  listStickerPacks() {
    return this.db.prepare(`
      SELECT pack_id, MAX(pack_name) AS pack_name, COUNT(*) AS total,
             SUM(CASE WHEN embedding_blob IS NOT NULL THEN 1 ELSE 0 END) AS embedded
      FROM sticker_assets
      GROUP BY pack_id
      ORDER BY total DESC
    `).all()
  }

  hasAnySticker() {
    return Boolean(this.db.prepare('SELECT 1 FROM sticker_assets LIMIT 1').get())
  }

  countStickers({ pack_id = '', query = '', emotion = '' } = {}) {
    const where = []
    const params = []
    if (pack_id) { where.push('pack_id = ?'); params.push(String(pack_id)) }
    if (emotion) { where.push('(emotion = ? OR category = ?)'); params.push(String(emotion), String(emotion)) }
    if (query) {
      const like = `%${String(query).trim()}%`
      where.push('(name LIKE ? OR emotion LIKE ? OR category LIKE ? OR tags LIKE ? OR use_when LIKE ? OR caption LIKE ? OR visible_text LIKE ?)')
      params.push(like, like, like, like, like, like, like)
    }
    const sql = `SELECT COUNT(*) AS cnt FROM sticker_assets${where.length ? ' WHERE ' + where.join(' AND ') : ''}`
    return Number(this.db.prepare(sql).get(...params)?.cnt || 0)
  }

  listStickers({ pack_id = '', query = '', emotion = '', limit = 50, offset = 0 } = {}) {
    const cols = `id, name, emotion, category, tags, use_when, caption, visible_text, pack_id, pack_name, file_path, media_type, source_type, use_count, created_at, embedding_model, CASE WHEN embedding_blob IS NOT NULL THEN 1 ELSE 0 END AS has_embedding`
    const where = []
    const params = []
    if (pack_id) { where.push('pack_id = ?'); params.push(String(pack_id)) }
    if (emotion) { where.push('(emotion = ? OR category = ?)'); params.push(String(emotion), String(emotion)) }
    if (query) {
      const like = `%${String(query).trim()}%`
      where.push('(name LIKE ? OR emotion LIKE ? OR category LIKE ? OR tags LIKE ? OR use_when LIKE ? OR caption LIKE ? OR visible_text LIKE ?)')
      params.push(like, like, like, like, like, like, like)
    }
    params.push(Number(limit) || 50, Number(offset) || 0)
    const sql = `SELECT ${cols} FROM sticker_assets${where.length ? ' WHERE ' + where.join(' AND ') : ''} ORDER BY use_count DESC, created_at DESC LIMIT ? OFFSET ?`
    return this.db.prepare(sql).all(...params)
  }

  getSticker(id) {
    return this.db.prepare(`
      SELECT id, name, emotion, category, tags, use_when, caption, visible_text, pack_id, pack_name, file_path, media_type, source_type, use_count, created_at, embedding_model,
             CASE WHEN embedding_blob IS NOT NULL THEN 1 ELSE 0 END AS has_embedding
      FROM sticker_assets WHERE id = ?
    `).get(String(id))
  }

  markStickerUsed(id) {
    this.db.prepare('UPDATE sticker_assets SET use_count = use_count + 1 WHERE id = ?').run(String(id))
  }

  deleteSticker(id) {
    const row = this.getSticker(id)
    if (!row) return false
    try { if (row.file_path && existsSync(row.file_path)) unlinkSync(row.file_path) } catch {}
    return this.db.prepare('DELETE FROM sticker_assets WHERE id = ?').run(String(id)).changes > 0
  }

  // --- 群聊状态与群相识卡（known_names） ---
  getGroupState(groupId) {
    const gid = String(groupId)
    let row = this.db.prepare('SELECT * FROM group_states WHERE group_id = ?').get(gid)
    if (!row) {
      this.db.prepare("INSERT INTO group_states (group_id, group_name, llm_blocked, blocked_by, blocked_at, updated_at) VALUES (?, '', 0, '', 0, ?)").run(gid, this.now())
      row = this.db.prepare('SELECT * FROM group_states WHERE group_id = ?').get(gid)
    }
    return row
  }

  listGroupStates() {
    return this.db.prepare('SELECT * FROM group_states ORDER BY updated_at DESC LIMIT 50').all()
  }

  setGroupLlmBlocked(groupId, blocked, operator = '') {
    this.getGroupState(groupId)
    const ts = this.now()
    this.db.prepare('UPDATE group_states SET llm_blocked = ?, blocked_by = ?, blocked_at = ?, updated_at = ? WHERE group_id = ?').run(
      blocked ? 1 : 0, blocked ? String(operator) : '', blocked ? ts : 0, ts, String(groupId)
    )
    return this.getGroupState(groupId)
  }

  recordGroupMemberName(userId, groupId, displayName) {
    const clean = String(displayName || '').trim().slice(0, 50)
    if (!userId || !groupId || !clean) return
    this.db.prepare('INSERT OR REPLACE INTO group_member_names (user_id, group_id, display_name, updated_at) VALUES (?, ?, ?, ?)').run(
      String(userId), String(groupId), clean, this.now()
    )
  }

  getKnownNames(userId) {
    const rows = this.db.prepare('SELECT DISTINCT display_name FROM group_member_names WHERE user_id = ? ORDER BY updated_at DESC LIMIT 6').all(String(userId))
    return rows.map(r => r.display_name)
  }

  // --- 今日穿搭（Outfit） ---
  getOutfit(date = shanghaiNow(this.now()).date) {
    return this.db.prepare('SELECT * FROM daily_outfits WHERE date = ?').get(String(date)) || null
  }

  saveOutfit(date, { style = '', summary = '', accessories = '', note = '' } = {}) {
    const d = String(date || shanghaiNow(this.now()).date)
    this.db.prepare(`
      INSERT OR REPLACE INTO daily_outfits (date, style, summary, accessories, note, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      d,
      String(style).slice(0, 40),
      String(summary).slice(0, 200),
      String(accessories).slice(0, 120),
      String(note).slice(0, 200),
      this.now()
    )
    return this.getOutfit(d)
  }

  // --- 群聊公开事件（单向桥接到私聊近期语境） ---
  appendGroupPublicEvent({ group_id, speaker = '', text }) {
    const clean = String(text || '').trim().slice(0, 180)
    if (!group_id || !clean) return null
    const id = randomUUID()
    this.db.prepare('INSERT INTO group_public_events (id, group_id, speaker, text, created_at) VALUES (?, ?, ?, ?, ?)').run(
      id, String(group_id), String(speaker).slice(0, 40), clean, this.now()
    )
    // 只保留最新 80 条，避免表膨胀
    this.db.prepare('DELETE FROM group_public_events WHERE id NOT IN (SELECT id FROM group_public_events ORDER BY created_at DESC LIMIT 80)').run()
    return id
  }

  listRecentGroupPublicEvents(limit = 5, withinMinutes = 120) {
    const since = this.now() - Math.max(5, Number(withinMinutes || 120)) * 60000
    return this.db.prepare('SELECT * FROM group_public_events WHERE created_at >= ? ORDER BY created_at DESC LIMIT ?').all(since, limit)
  }

  listGroupPublicEventsByGroup(groupId, limit = 8) {
    return this.db.prepare('SELECT * FROM group_public_events WHERE group_id = ? ORDER BY created_at DESC LIMIT ?').all(String(groupId), limit)
  }

  hasQzoneSeen(tid) {
    return !!this.db.prepare('SELECT 1 FROM qzone_seen WHERE tid = ?').get(String(tid))
  }

  markQzoneSeen({ tid, target_uin = '', liked = 0, commented = 0 }) {
    this.db.prepare(`
      INSERT OR REPLACE INTO qzone_seen (tid, target_uin, liked, commented, seen_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(String(tid), String(target_uin), liked ? 1 : 0, commented ? 1 : 0, this.now())
  }

  // --- 数据库自动/手动备份（原子 VACUUM INTO：产出干净、压缩、DELETE 模式的单文件快照，绝不残留 -wal/-shm） ---
  backupDir() {
    const dir = join(this.dataDir, 'backups')
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    try { chmodSync(dir, 0o700) } catch {}
    return dir
  }

  _atomicSqliteSnapshot(db, srcPath, dest) {
    const tmp = `${dest}.tmp.${process.pid}`
    try { if (existsSync(tmp)) unlinkSync(tmp) } catch {}
    let ok = false
    if (db) {
      try {
        const escaped = tmp.replace(/'/g, "''")
        db.exec(`VACUUM INTO '${escaped}'`)
        ok = existsSync(tmp)
      } catch {
        ok = false
      }
    }
    if (!ok) {
      if (db) { try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)') } catch {} }
      copyFileSync(srcPath, tmp)
    }
    renameSync(tmp, dest)
    try { chmodSync(dest, 0o600) } catch {}
    return statSync(dest).size
  }

  _removeSqliteAndSidecars(filePath) {
    for (const p of [filePath, `${filePath}-wal`, `${filePath}-shm`]) {
      try { if (existsSync(p)) unlinkSync(p) } catch {}
    }
  }

  createBackup(reason = 'manual') {
    const dir = this.backupDir()
    const cal = shanghaiNow(this.now())
    const stamp = `${cal.date.replace(/-/g, '')}-${cal.time.replace(':', '')}-${String(Math.floor(this.now() % 60000)).padStart(5, '0')}`
    const safeReason = String(reason || 'manual').replace(/[^a-z0-9_-]/gi, '').slice(0, 20) || 'manual'
    const filename = `dafeiyu-${stamp}-${safeReason}.sqlite`
    const dest = join(dir, filename)
    const size = this._atomicSqliteSnapshot(this.db, this.dbPath, dest)

    // 同步备份五阶段记忆库与自学习库（同样采用原子 VACUUM INTO）
    const companions = []
    let totalSize = size
    for (const extraName of ['memory-engine', 'learning-engine']) {
      const srcPath = join(this.dataDir, `${extraName}.sqlite`)
      if (!existsSync(srcPath)) continue
      const compFile = `${extraName}-${stamp}-${safeReason}.sqlite`
      const compDest = join(dir, compFile)
      let auxDb = null
      try {
        auxDb = new DatabaseSync(srcPath)
        try { auxDb.exec('PRAGMA busy_timeout = 5000;') } catch {}
        const cSize = this._atomicSqliteSnapshot(auxDb, srcPath, compDest)
        totalSize += cSize
        companions.push({ name: extraName, filename: compFile, path: compDest, size: cSize })
      } catch {} finally {
        try { auxDb?.close?.() } catch {}
      }
    }

    // 按保留份数清理旧备份（同时清理历史遗留的 -wal / -shm 伴随文件）
    const keep = Math.max(1, Number(this.getSettings().backup?.retention_count ?? 10))
    const files = this.listBackups().filter(f => f.path !== dest)
    for (const old of files.slice(Math.max(0, keep - 1))) {
      this._removeSqliteAndSidecars(old.path)
      const suffix = old.filename.replace(/^dafeiyu-/, '')
      for (const extraName of ['memory-engine', 'learning-engine']) {
        this._removeSqliteAndSidecars(join(dir, `${extraName}-${suffix}`))
      }
    }
    return { filename, path: dest, size, companions, total_size: totalSize, created_at: this.now() }
  }

  listBackups() {
    const dir = this.backupDir()
    const names = readdirSync(dir).filter(f => f.startsWith('dafeiyu-') && f.endsWith('.sqlite'))
    return names.map(filename => {
      const full = join(dir, filename)
      const st = statSync(full)
      return { filename, path: full, size: st.size, mtime_ms: st.mtimeMs }
    }).sort((a, b) => (b.mtime_ms - a.mtime_ms) || b.filename.localeCompare(a.filename))
  }

  getLifeState() {
    return this.db.prepare('SELECT * FROM life_state WHERE id = 1').get()
  }

  updateLifeState(patch) {
    const cur = this.getLifeState()
    const next = { ...cur, ...patch, updated_at: this.now() }
    this.db.prepare(`
      UPDATE life_state SET
        energy = ?, mood_label = ?, mood_score = ?, sleep_stage = ?,
        last_wake_at = ?, last_sleep_at = ?, location_text = ?, current_activity = ?, updated_at = ?
      WHERE id = 1
    `).run(
      Math.max(0, Math.min(100, Number(next.energy ?? 80))),
      String(next.mood_label ?? '平静'),
      Math.max(0, Math.min(100, Number(next.mood_score ?? 75))),
      String(next.sleep_stage ?? 'awake'),
      Number(next.last_wake_at ?? 0),
      Number(next.last_sleep_at ?? 0),
      String(next.location_text ?? '大肥鱼的小屋'),
      String(next.current_activity ?? ''),
      next.updated_at
    )
    return this.getLifeState()
  }

  getSchedule(date = shanghaiNow(this.now()).date) {
    return this.db.prepare('SELECT * FROM daily_schedules WHERE date = ? ORDER BY start_time ASC').all(date)
  }

  replaceSchedule(date, items) {
    this.withTransaction(() => {
      this.db.prepare('DELETE FROM daily_schedules WHERE date = ?').run(date)
      const stmt = this.db.prepare(`
        INSERT INTO daily_schedules (id, date, start_time, end_time, title, note, status, kind, busy_level, location, source, source_ref, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      const ts = this.now()
      for (const item of items) {
        stmt.run(
          String(item.id || randomUUID()),
          date,
          String(item.start_time || '09:00'),
          String(item.end_time || '10:00'),
          String(item.title || '').slice(0, 120),
          String(item.note || '').slice(0, 300),
          String(item.status || 'planned'),
          String(item.kind || 'intent').slice(0, 24),
          String(item.busy_level || 'free').slice(0, 16),
          String(item.location || '').slice(0, 60),
          String(item.source || 'purpose').slice(0, 32),
          String(item.source_ref || '').slice(0, 120),
          Number(item.created_at || ts)
        )
      }
    })
    return this.getSchedule(date)
  }

  upsertScheduleItem(date, item = {}) {
    const day = String(date || shanghaiNow(this.now()).date)
    const id = String(item.id || randomUUID())
    const existing = item.source_ref
      ? this.db.prepare('SELECT * FROM daily_schedules WHERE date = ? AND source_ref = ? LIMIT 1').get(day, String(item.source_ref))
      : this.db.prepare('SELECT * FROM daily_schedules WHERE id = ? LIMIT 1').get(id)
    const targetId = existing?.id || id
    const ts = this.now()
    if (existing) {
      this.db.prepare(`
        UPDATE daily_schedules
        SET start_time = ?, end_time = ?, title = ?, note = ?, status = ?, kind = ?, busy_level = ?, location = ?, source = ?, source_ref = ?
        WHERE id = ?
      `).run(
        String(item.start_time ?? existing.start_time),
        String(item.end_time ?? existing.end_time),
        String(item.title ?? existing.title).slice(0, 120),
        String(item.note ?? existing.note).slice(0, 300),
        String(item.status ?? existing.status),
        String(item.kind ?? existing.kind ?? 'intent').slice(0, 24),
        String(item.busy_level ?? existing.busy_level ?? 'free').slice(0, 16),
        String(item.location ?? existing.location ?? '').slice(0, 60),
        String(item.source ?? existing.source ?? 'chat').slice(0, 32),
        String(item.source_ref ?? existing.source_ref ?? '').slice(0, 120),
        targetId
      )
    } else {
      this.db.prepare(`
        INSERT INTO daily_schedules (id, date, start_time, end_time, title, note, status, kind, busy_level, location, source, source_ref, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        targetId,
        day,
        String(item.start_time || '09:00'),
        String(item.end_time || '10:00'),
        String(item.title || '').slice(0, 120),
        String(item.note || '').slice(0, 300),
        String(item.status || 'planned'),
        String(item.kind || 'anchor').slice(0, 24),
        String(item.busy_level || 'free').slice(0, 16),
        String(item.location || '').slice(0, 60),
        String(item.source || 'chat').slice(0, 32),
        String(item.source_ref || '').slice(0, 120),
        ts
      )
    }
    return this.db.prepare('SELECT * FROM daily_schedules WHERE id = ?').get(targetId)
  }

  updateScheduleItem(id, patch = {}) {
    const row = this.db.prepare('SELECT * FROM daily_schedules WHERE id = ?').get(String(id || ''))
    if (!row) return null
    return this.upsertScheduleItem(row.date, { ...row, ...patch, id: row.id })
  }

  deleteScheduleItem(id) {
    return this.db.prepare('DELETE FROM daily_schedules WHERE id = ?').run(String(id || '')).changes > 0
  }

  listImportantDates() {
    return this.db.prepare('SELECT * FROM important_dates ORDER BY month ASC, day ASC').all()
  }

  addImportantDate({ title, month, day, year = null, kind = 'custom', note = '', source_quote = '' }) {
    const cleanTitle = String(title || '').trim().slice(0, 100)
    const dup = this.db.prepare('SELECT * FROM important_dates WHERE title = ? AND month = ? AND day = ?').get(cleanTitle, Number(month), Number(day))
    if (dup) return dup
    const id = randomUUID()
    this.db.prepare(`
      INSERT INTO important_dates (id, title, month, day, year, kind, note, source_quote, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, cleanTitle, Number(month), Number(day), year ? Number(year) : null, kind, String(note).slice(0, 300), String(source_quote).slice(0, 300), this.now())
    return this.db.prepare('SELECT * FROM important_dates WHERE id = ?').get(id)
  }

  deleteImportantDate(id) {
    return this.db.prepare('DELETE FROM important_dates WHERE id = ?').run(id).changes > 0
  }

  listFollowups(target_qq, statuses = ['open', 'followup_review']) {
    const placeholders = statuses.map(() => '?').join(',')
    if (target_qq) {
      return this.db.prepare(`SELECT * FROM followups WHERE target_qq = ? AND status IN (${placeholders}) ORDER BY updated_at DESC LIMIT 20`).all(String(target_qq), ...statuses)
    }
    return this.db.prepare(`SELECT * FROM followups WHERE status IN (${placeholders}) ORDER BY updated_at DESC LIMIT 30`).all(...statuses)
  }

  addFollowup({ target_qq, topic, context_note = '', due_at = 0 }) {
    const id = randomUUID()
    const ts = this.now()
    this.db.prepare(`
      INSERT INTO followups (id, target_qq, topic, context_note, status, sent_at, due_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'open', 0, ?, ?, ?)
    `).run(id, String(target_qq), String(topic).slice(0, 200), String(context_note).slice(0, 400), Number(due_at || 0), ts, ts)
    return this.db.prepare('SELECT * FROM followups WHERE id = ?').get(id)
  }

  updateFollowup(id, patch) {
    const cur = this.db.prepare('SELECT * FROM followups WHERE id = ?').get(id)
    if (!cur) return null
    const next = { ...cur, ...patch, updated_at: this.now() }
    this.db.prepare(`
      UPDATE followups SET topic = ?, context_note = ?, status = ?, sent_at = ?, due_at = ?, updated_at = ? WHERE id = ?
    `).run(next.topic, next.context_note, next.status, next.sent_at, next.due_at, next.updated_at, id)
    return this.db.prepare('SELECT * FROM followups WHERE id = ?').get(id)
  }

  // --- 人物档案 & 分量滑杆（我会牢牢记住你） ---
  getPersonProfile(target_qq) {
    const qq = String(target_qq || '')
    if (!qq) return null
    let row = this.db.prepare('SELECT * FROM person_profiles WHERE target_qq = ?').get(qq)
    if (!row) {
      const isOwner = qq === String(this.getSettings().onebot?.owner_qq || '')
      this.db.prepare(`
        INSERT INTO person_profiles (target_qq, nickname, preferred_call, relationship, weight, weight_locked, notes, updated_at)
        VALUES (?, '', ?, ?, ?, 0, '', ?)
      `).run(qq, isOwner ? '主人' : '朋友', isOwner ? '最重要的人' : '熟人', isOwner ? 92 : 60, this.now())
      row = this.db.prepare('SELECT * FROM person_profiles WHERE target_qq = ?').get(qq)
    }
    return row
  }

  listPersonProfiles() {
    return this.db.prepare('SELECT * FROM person_profiles ORDER BY weight DESC, updated_at DESC').all()
  }

  upsertPersonProfile(target_qq, patch = {}) {
    const cur = this.getPersonProfile(target_qq)
    if (!cur) return null
    const next = {
      ...cur,
      ...patch,
      weight: Math.max(0, Math.min(100, Number(patch.weight ?? cur.weight))),
      weight_locked: patch.weight_locked !== undefined ? (patch.weight_locked ? 1 : 0) : cur.weight_locked,
      updated_at: this.now(),
    }
    this.db.prepare(`
      UPDATE person_profiles SET nickname=?, preferred_call=?, relationship=?, weight=?, weight_locked=?, notes=?, updated_at=? WHERE target_qq=?
    `).run(
      String(next.nickname || '').slice(0, 60),
      String(next.preferred_call || '').slice(0, 40),
      String(next.relationship || '').slice(0, 60),
      next.weight,
      next.weight_locked,
      String(next.notes || '').slice(0, 300),
      next.updated_at,
      String(target_qq)
    )
    return this.getPersonProfile(target_qq)
  }

  // --- 核心记忆（常驻不依赖检索） ---
  listCoreMemory(target_qq = '') {
    if (target_qq) {
      return this.db.prepare("SELECT * FROM core_memory WHERE target_qq = ? OR target_qq = '' ORDER BY salience DESC, updated_at DESC LIMIT 12").all(String(target_qq))
    }
    return this.db.prepare('SELECT * FROM core_memory ORDER BY salience DESC, updated_at DESC LIMIT 20').all()
  }

  upsertCoreMemory({ target_qq = '', label, content, salience = 0.85 }) {
    const cleanLabel = String(label || '').trim().slice(0, 40)
    const cleanContent = String(content || '').trim().slice(0, 240)
    if (!cleanLabel || !cleanContent) throw new Error('核心记忆需要 label 和 content')
    const existing = this.db.prepare('SELECT id FROM core_memory WHERE target_qq = ? AND label = ?').get(String(target_qq), cleanLabel)
    const ts = this.now()
    if (existing) {
      this.db.prepare('UPDATE core_memory SET content=?, salience=?, updated_at=? WHERE id=?').run(cleanContent, Number(salience), ts, existing.id)
      return this.db.prepare('SELECT * FROM core_memory WHERE id = ?').get(existing.id)
    }
    const id = randomUUID()
    this.db.prepare('INSERT INTO core_memory (id, target_qq, label, content, salience, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      id, String(target_qq), cleanLabel, cleanContent, Number(salience), ts
    )
    return this.db.prepare('SELECT * FROM core_memory WHERE id = ?').get(id)
  }

  deleteCoreMemory(id) {
    return this.db.prepare('DELETE FROM core_memory WHERE id = ?').run(id).changes > 0
  }

  // --- 原始时间线事件 ---
  appendTimeline({ target_qq, role, content }) {
    const clean = String(content || '').trim()
    if (!clean || clean.length < 2) return null
    const id = randomUUID()
    this.db.prepare('INSERT INTO timeline_events (id, target_qq, role, content, summarized, created_at) VALUES (?, ?, ?, ?, 0, ?)').run(
      id, String(target_qq || ''), String(role), clean.slice(0, 1000), this.now()
    )
    return id
  }

  unsummarizedTimeline(target_qq, limit = 30) {
    return this.db.prepare('SELECT * FROM timeline_events WHERE target_qq = ? AND summarized = 0 ORDER BY created_at ASC LIMIT ?').all(String(target_qq), limit)
  }

  recentTimeline(target_qq, limit = 8) {
    return this.db.prepare('SELECT * FROM timeline_events WHERE target_qq = ? ORDER BY created_at DESC, rowid DESC LIMIT ?').all(String(target_qq), limit).reverse()
  }

  /** 按时间戳或原话关键词分页查询原始聊天时间线（支持 earliest / latest / 指定日期或区间 / 原话 keyword / offset 分页） */
  queryTimelineHistory({ target_qq, order = 'asc', date = '', start_date = '', end_date = '', keyword = '', offset = 0, limit = 15 } = {}) {
    const qq = String(target_qq || '').trim()
    const lim = Math.max(1, Math.min(50, Number(limit) || 15))
    const off = Math.max(0, Number(offset) || 0)
    const dir = String(order || 'asc').toLowerCase() === 'desc' ? 'DESC' : 'ASC'
    const where = ['target_qq = ?']
    const params = [qq]

    const toBjDayStart = (ds) => {
      const [y, m, d] = ds.split('-').map(Number)
      return Date.UTC(y, m - 1, d) - 8 * 3600000
    }
    const cleanDate = String(date || '').trim()
    const cleanStart = String(start_date || '').trim()
    const cleanEnd = String(end_date || '').trim()
    if (/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
      const startMs = toBjDayStart(cleanDate)
      where.push('created_at >= ? AND created_at < ?')
      params.push(startMs, startMs + 86400000)
    } else {
      if (/^\d{4}-\d{2}-\d{2}$/.test(cleanStart)) {
        where.push('created_at >= ?')
        params.push(toBjDayStart(cleanStart))
      }
      if (/^\d{4}-\d{2}-\d{2}$/.test(cleanEnd)) {
        where.push('created_at < ?')
        params.push(toBjDayStart(cleanEnd) + 86400000)
      }
    }
    const cleanKw = String(keyword || '').trim()
    if (cleanKw) {
      where.push('content LIKE ?')
      params.push(`%${cleanKw}%`)
    }

    const whereSql = where.join(' AND ')
    const total = Number(this.db.prepare(`SELECT COUNT(*) AS cnt FROM timeline_events WHERE ${whereSql}`).get(...params)?.cnt || 0)
    const rows = this.db.prepare(
      `SELECT id, role, content, created_at FROM timeline_events WHERE ${whereSql} ORDER BY created_at ${dir} LIMIT ? OFFSET ?`
    ).all(...params, lim, off)
    return {
      total,
      offset: off,
      limit: lim,
      has_more: off + rows.length < total,
      items: dir === 'DESC' ? rows.reverse() : rows,
    }
  }

  markTimelineSummarized(ids) {
    if (!ids?.length) return
    this.withTransaction(() => {
      const stmt = this.db.prepare('UPDATE timeline_events SET summarized = 1 WHERE id = ?')
      for (const id of ids) stmt.run(id)
    })
  }

  // --- 结构化长期记忆原子 ---
  normalizeMemoryKind(kind) {
    const k = String(kind || '').trim().toLowerCase()
    if (k === 'imprint') return 'milestone'
    if (['fact', 'experience', 'preference', 'milestone', 'tieba'].includes(k)) return k
    return 'fact'
  }

  addMemory({ target_qq = '', scope = 'private', kind = 'fact', content, source_quote = '', salience = 0.65, imprint = false, created_at = null }) {
    const cleanContent = String(content || '').trim().slice(0, 1000)
    if (!cleanContent) throw new Error('记忆内容不能为空')
    const cleanKind = this.normalizeMemoryKind(kind)
    const dup = this.db.prepare("SELECT * FROM memories WHERE target_qq = ? AND content = ? AND status != 'forgotten' LIMIT 1").get(String(target_qq), cleanContent)
    const ts = Number.isFinite(Number(created_at)) && Number(created_at) > 0 ? Number(created_at) : this.now()
    if (dup) {
      this.db.prepare('UPDATE memories SET kind = ?, salience = MAX(salience, ?), imprint = MAX(imprint, ?), updated_at = MAX(updated_at, ?) WHERE id = ?').run(
        cleanKind, Number(salience), imprint ? 1 : 0, ts, dup.id
      )
      return this.db.prepare('SELECT * FROM memories WHERE id = ?').get(dup.id)
    }
    const id = randomUUID()
    this.db.prepare(`
      INSERT INTO memories (id, scope, target_qq, kind, content, source_quote, salience, imprint, status, recall_count, last_recalled_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', 0, 0, ?, ?)
    `).run(id, scope, String(target_qq), cleanKind, cleanContent, String(source_quote).slice(0, 400), Number(salience), imprint ? 1 : 0, ts, ts)
    return this.db.prepare('SELECT * FROM memories WHERE id = ?').get(id)
  }

  listMemories({ target_qq = '', kind = '', query = '', includeForgotten = false, limit = 100, offset = 0 } = {}) {
    const conds = []
    const params = []
    if (target_qq) {
      conds.push("(target_qq = ? OR scope = 'global')")
      params.push(String(target_qq))
    }
    if (kind && kind !== 'all') {
      conds.push('kind = ?')
      params.push(this.normalizeMemoryKind(kind))
    }
    const q = String(query || '').trim()
    if (q) {
      const like = `%${q}%`
      conds.push('(content LIKE ? OR source_quote LIKE ?)')
      params.push(like, like)
    }
    if (!includeForgotten) {
      conds.push("status != 'forgotten'")
    }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : ''
    params.push(Math.max(1, Number(limit) || 100), Math.max(0, Number(offset) || 0))
    return this.db.prepare(`SELECT * FROM memories ${where} ORDER BY imprint DESC, updated_at DESC LIMIT ? OFFSET ?`).all(...params)
  }

  countMemories({ target_qq = '', kind = '', query = '', includeForgotten = true } = {}) {
    const conds = []
    const params = []
    if (target_qq) {
      conds.push("(target_qq = ? OR scope = 'global')")
      params.push(String(target_qq))
    }
    if (kind && kind !== 'all') {
      conds.push('kind = ?')
      params.push(this.normalizeMemoryKind(kind))
    }
    const q = String(query || '').trim()
    if (q) {
      const like = `%${q}%`
      conds.push('(content LIKE ? OR source_quote LIKE ?)')
      params.push(like, like)
    }
    if (!includeForgotten) {
      conds.push("status != 'forgotten'")
    }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : ''
    return Number(this.db.prepare(`SELECT COUNT(*) AS cnt FROM memories ${where}`).get(...params)?.cnt || 0)
  }

  countMemoriesByKind({ target_qq = '', includeForgotten = true } = {}) {
    const conds = []
    const params = []
    if (target_qq) {
      conds.push("(target_qq = ? OR scope = 'global')")
      params.push(String(target_qq))
    }
    if (!includeForgotten) conds.push("status != 'forgotten'")
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : ''
    const rows = this.db.prepare(`SELECT kind, COUNT(*) AS cnt FROM memories ${where} GROUP BY kind`).all(...params)
    const counts = { total: 0, fact: 0, experience: 0, preference: 0, milestone: 0, tieba: 0 }
    for (const r of rows) {
      const k = this.normalizeMemoryKind(r.kind)
      const n = Number(r.cnt || 0)
      counts[k] = (counts[k] || 0) + n
      counts.total += n
    }
    return counts
  }

  setMemoryKind(id, kind) {
    const cleanKind = this.normalizeMemoryKind(kind)
    this.db.prepare('UPDATE memories SET kind = ?, updated_at = ? WHERE id = ?').run(cleanKind, this.now(), id)
    return this.db.prepare('SELECT * FROM memories WHERE id = ?').get(id)
  }

  /** 放轻记忆（不删除原话，只是不再主动想起）或恢复 */
  setMemoryStatus(id, status) {
    if (!['active', 'faded', 'forgotten'].includes(status)) throw new Error('无效记忆状态')
    this.db.prepare('UPDATE memories SET status = ?, updated_at = ? WHERE id = ?').run(status, this.now(), id)
    return this.db.prepare('SELECT * FROM memories WHERE id = ?').get(id)
  }

  reinforceMemories(ids) {
    if (!ids?.length) return
    const ts = this.now()
    this.withTransaction(() => {
      const stmt = this.db.prepare('UPDATE memories SET recall_count = recall_count + 1, last_recalled_at = ? WHERE id = ?')
      for (const id of ids) stmt.run(ts, id)
    })
  }

  searchMemories(query = '', target_qq = '', limit = 10) {
    const q = String(query || '').trim()
    if (!q) {
      return this.listMemories({ target_qq, includeForgotten: false, limit })
    }
    const like = `%${q}%`
    if (target_qq) {
      return this.db.prepare(`SELECT * FROM memories WHERE (target_qq = ? OR scope = 'global') AND status != 'forgotten' AND (content LIKE ? OR source_quote LIKE ?) ORDER BY imprint DESC, created_at DESC LIMIT ?`).all(String(target_qq), like, like, limit)
    }
    return this.db.prepare(`SELECT * FROM memories WHERE status != 'forgotten' AND (content LIKE ? OR source_quote LIKE ?) ORDER BY imprint DESC, created_at DESC LIMIT ?`).all(like, like, limit)
  }

  addDiary({ kind = 'diary', title = '', content, date = shanghaiNow(this.now()).date }) {
    const id = randomUUID()
    this.db.prepare('INSERT INTO diaries (id, date, kind, title, content, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      id, date, kind, String(title).slice(0, 120), String(content).slice(0, 4000), this.now()
    )
    const row = this.db.prepare('SELECT * FROM diaries WHERE id = ?').get(id)
    try { this.onDiaryAdded?.(row) } catch {}
    return row
  }

  listDiaries({ kind, limit = 10 } = {}) {
    if (kind) return this.db.prepare('SELECT * FROM diaries WHERE kind = ? ORDER BY created_at DESC LIMIT ?').all(kind, limit)
    return this.db.prepare('SELECT * FROM diaries ORDER BY created_at DESC LIMIT ?').all(limit)
  }

  recordRecall({ target_qq, message_id, content_excerpt = '' }) {
    const id = randomUUID()
    this.db.prepare('INSERT INTO recall_events (id, target_qq, message_id, content_excerpt, recalled_at) VALUES (?, ?, ?, ?, ?)').run(
      id, String(target_qq), String(message_id), String(content_excerpt).slice(0, 200), this.now()
    )
    return id
  }

  recentRecalls(target_qq, limit = 5) {
    return this.db.prepare('SELECT * FROM recall_events WHERE target_qq = ? ORDER BY recalled_at DESC LIMIT ?').all(String(target_qq), limit)
  }

  hasProactiveKey(dedupeKey) {
    if (!dedupeKey) return false
    const row = this.db.prepare('SELECT 1 FROM proactive_outbox WHERE dedupe_key = ? LIMIT 1').get(String(dedupeKey))
    return Boolean(row)
  }

  recordProactive({ dedupe_key, target_qq, kind, prompt_hint, status = 'pending', reason = '' }) {
    const id = randomUUID()
    const ts = this.now()
    try {
      this.db.prepare(`
        INSERT INTO proactive_outbox (id, dedupe_key, target_qq, kind, prompt_hint, status, reason, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, dedupe_key || null, String(target_qq), kind, prompt_hint, status, reason, ts, ts)
      return this.db.prepare('SELECT * FROM proactive_outbox WHERE id = ?').get(id)
    } catch (err) {
      if (String(err.message).includes('UNIQUE')) return null
      throw err
    }
  }

  updateProactive(id, patch) {
    const cur = this.db.prepare('SELECT * FROM proactive_outbox WHERE id = ?').get(id)
    if (!cur) return null
    const next = { ...cur, ...patch, updated_at: this.now() }
    this.db.prepare('UPDATE proactive_outbox SET status = ?, result_text = ?, reason = ?, updated_at = ? WHERE id = ?').run(
      next.status, String(next.result_text ?? '').slice(0, 1000), String(next.reason ?? '').slice(0, 300), next.updated_at, id
    )
    return this.db.prepare('SELECT * FROM proactive_outbox WHERE id = ?').get(id)
  }

  listProactive(limit = 20) {
    return this.db.prepare('SELECT * FROM proactive_outbox ORDER BY created_at DESC LIMIT ?').all(limit)
  }

  _shanghaiDayBounds(dateStr) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || ''))
    if (!m) {
      const s = shanghaiNow(this.now())
      return { start: s.dayStartMs, end: s.dayEndMs }
    }
    const start = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) - 8 * 3600000
    return { start, end: start + 86400000 }
  }

  countProactiveToday(date = shanghaiNow(this.now()).date) {
    const { start, end } = this._shanghaiDayBounds(date)
    return Number(this.db.prepare(`SELECT COUNT(*) AS cnt FROM proactive_outbox WHERE kind NOT IN ('group_warm', 'group_goodnight', 'auth_expired') AND status IN ('sent', 'confirmed') AND created_at >= ? AND created_at < ?`).get(start, end)?.cnt || 0)
  }

  countOrdinaryProactiveToday(date = shanghaiNow(this.now()).date) {
    const { start, end } = this._shanghaiDayBounds(date)
    return Number(this.db.prepare(`SELECT COUNT(*) AS cnt FROM proactive_outbox WHERE kind NOT IN ('group_warm', 'group_goodnight', 'goodnight', 'auth_expired') AND status IN ('sent', 'confirmed') AND created_at >= ? AND created_at < ?`).get(start, end)?.cnt || 0)
  }

  lastProactiveSentAt() {
    const row = this.db.prepare(`SELECT updated_at FROM proactive_outbox WHERE kind NOT IN ('group_warm', 'group_goodnight', 'auth_expired') AND status IN ('sent', 'confirmed') ORDER BY updated_at DESC LIMIT 1`).get()
    return row?.updated_at ?? 0
  }

  countGroupWarmToday(groupId, date = shanghaiNow(this.now()).date) {
    const { start, end } = this._shanghaiDayBounds(date)
    return Number(this.db.prepare(`SELECT COUNT(*) AS cnt FROM proactive_outbox WHERE target_qq = ? AND kind = 'group_warm' AND status IN ('sent', 'confirmed') AND created_at >= ? AND created_at < ?`).get(`group:${groupId}`, start, end)?.cnt || 0)
  }

  hasGroupGoodnightToday(groupId, date = shanghaiNow(this.now()).date) {
    const { start, end } = this._shanghaiDayBounds(date)
    return Boolean(this.db.prepare(`SELECT 1 FROM proactive_outbox WHERE target_qq = ? AND kind = 'group_goodnight' AND status IN ('sent', 'confirmed') AND created_at >= ? AND created_at < ? LIMIT 1`).get(`group:${groupId}`, start, end))
  }

  lastGroupWarmAt(groupId) {
    const row = this.db.prepare(`SELECT updated_at FROM proactive_outbox WHERE target_qq = ? AND kind = 'group_warm' AND status IN ('sent', 'confirmed') ORDER BY updated_at DESC LIMIT 1`).get(`group:${groupId}`)
    return row?.updated_at ?? 0
  }

  listUserTimelineTimestamps(target_qq, { days = 14, limit = 800 } = {}) {
    const since = this.now() - Math.max(1, Number(days || 14)) * 86400000
    const rows = this.db.prepare(`
      SELECT created_at FROM timeline_events
      WHERE target_qq = ? AND role = 'user' AND created_at >= ?
      ORDER BY created_at DESC LIMIT ?
    `).all(String(target_qq), since, Math.max(10, Number(limit || 800)))
    return rows.map(r => Number(r.created_at || 0)).filter(Boolean)
  }

  hasUserSpokenSince(target_qq, sinceTs) {
    const row = this.db.prepare(`
      SELECT 1 FROM timeline_events
      WHERE target_qq = ? AND role = 'user' AND created_at >= ?
      LIMIT 1
    `).get(String(target_qq), Number(sinceTs || 0))
    return Boolean(row)
  }

  hasGoodnightBetween(target_qq, sinceTs) {
    const rows = this.db.prepare(`
      SELECT content FROM timeline_events
      WHERE target_qq = ? AND created_at >= ?
      ORDER BY created_at DESC LIMIT 30
    `).all(String(target_qq), Number(sinceTs || 0))
    const re = /(?:晚安|好梦|先睡了?|去睡了?|早点睡|睡觉去|梦里见|good\s*night)/i
    return rows.some(r => re.test(String(r.content || '')))
  }

  /** 统计最近连续多少次私聊主动联系发出后主人尚未回复，用于高情商低打扰退避 */
  countConsecutiveUnansweredPrivateProactive(target_qq, limit = 5) {
    const lastUserRow = this.db.prepare(`
      SELECT created_at FROM timeline_events
      WHERE target_qq = ? AND role = 'user'
      ORDER BY created_at DESC LIMIT 1
    `).get(String(target_qq))
    const lastUserAt = Number(lastUserRow?.created_at || 0)
    const rows = this.db.prepare(`
      SELECT created_at FROM proactive_outbox
      WHERE target_qq = ? AND kind NOT IN ('group_warm', 'group_goodnight') AND status IN ('sent', 'confirmed')
      ORDER BY created_at DESC LIMIT ?
    `).all(String(target_qq), Math.max(1, Number(limit || 5)))
    let unanswered = 0
    for (const r of rows) {
      if (Number(r.created_at || 0) > lastUserAt) unanswered += 1
      else break
    }
    return unanswered
  }

  recordMetric({ session_id, source = 'chat', ttft_ms = 0, total_ms = 0, input_tokens = 0, cached_tokens = 0, output_tokens = 0 }) {
    this.db.prepare(`
      INSERT INTO turn_metrics (id, session_id, source, ttft_ms, total_ms, input_tokens, cached_tokens, output_tokens, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(randomUUID(), String(session_id), source, Math.round(ttft_ms), Math.round(total_ms), input_tokens, cached_tokens, output_tokens, this.now())
  }

  recentMetrics(limit = 20) {
    return this.db.prepare('SELECT * FROM turn_metrics ORDER BY created_at DESC LIMIT ?').all(limit)
  }

  // --- 表达学习规则（参考「我会永远陪着你」：情境+说法判重、候选/自动采纳、负反馈冷却） ---
  addLearningCard({ kind = 'phrase', situation = '', label, meaning = '', cues = '', applies_to = '', avoid_in = '', source_type = 'chat', source_quote = '', forceActive = false }) {
    const cleanLabel = String(label || '').trim().slice(0, 60)
    const cleanSituation = String(situation || applies_to || cues || '').trim().slice(0, 80)
    if (!cleanLabel) throw new Error('表达学习规则的 label（说法）不能为空')
    const labelKey = normalizeLearningLabel(cleanLabel) || cleanLabel.toLowerCase()
    const dup = this.db.prepare('SELECT * FROM learning_cards WHERE label_key = ? LIMIT 1').get(labelKey)
    const ts = this.now()
    const autoAdopt = forceActive || this.getSettings().learning?.auto_adopt_enabled === true
    if (dup) {
      const nextObs = (dup.observations || 1) + 1
      const nextStatus = dup.status === 'rejected'
        ? 'rejected'
        : dup.status === 'cooldown' && dup.cooldown_until > ts
          ? 'cooldown'
          : (autoAdopt || nextObs >= 2) ? 'active' : dup.status
      this.db.prepare(`
        UPDATE learning_cards SET kind=?, situation=?, meaning=?, cues=?, applies_to=?, avoid_in=?, source_quote=?, observations=?, status=?, updated_at=? WHERE id=?
      `).run(
        kind || dup.kind,
        this._combineLearningText(dup.situation, cleanSituation, 80),
        String(meaning || dup.meaning).slice(0, 300),
        String(cues || dup.cues).slice(0, 200),
        String(applies_to || dup.applies_to).slice(0, 200),
        String(avoid_in || dup.avoid_in).slice(0, 200),
        String(source_quote || dup.source_quote).slice(0, 300),
        nextObs,
        nextStatus,
        ts,
        dup.id
      )
      return this.db.prepare('SELECT * FROM learning_cards WHERE id = ?').get(dup.id)
    }
    const id = randomUUID()
    const initialStatus = autoAdopt ? 'active' : 'candidate'
    this.db.prepare(`
      INSERT INTO learning_cards (id, kind, situation, label, label_key, meaning, cues, applies_to, avoid_in, source_type, source_quote, status, observations, use_count, negative_count, cooldown_until, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, 0, 0, ?, ?)
    `).run(
      id,
      String(kind || 'phrase'),
      cleanSituation,
      cleanLabel,
      labelKey,
      String(meaning).slice(0, 300),
      String(cues).slice(0, 200),
      String(applies_to).slice(0, 200),
      String(avoid_in).slice(0, 200),
      String(source_type || 'chat'),
      String(source_quote).slice(0, 300),
      initialStatus,
      ts,
      ts
    )
    return this.db.prepare('SELECT * FROM learning_cards WHERE id = ?').get(id)
  }

  listLearningCards({ status = '', limit = 40 } = {}) {
    if (status) {
      return this.db.prepare('SELECT * FROM learning_cards WHERE status = ? ORDER BY updated_at DESC LIMIT ?').all(status, limit)
    }
    return this.db.prepare('SELECT * FROM learning_cards ORDER BY updated_at DESC LIMIT ?').all(limit)
  }

  updateLearningCardStatus(id, status) {
    if (!['candidate', 'active', 'cooldown', 'paused', 'rejected'].includes(status)) throw new Error('无效学习规则状态')
    const cooldownUntil = status === 'cooldown'
      ? this.now() + (this.getSettings().learning?.negative_cooldown_hours ?? 72) * 3600000
      : 0
    this.db.prepare('UPDATE learning_cards SET status = ?, cooldown_until = ?, updated_at = ? WHERE id = ?').run(status, cooldownUntil, this.now(), id)
    return this.db.prepare('SELECT * FROM learning_cards WHERE id = ?').get(id)
  }

  /** 收到负反馈：记负反馈次数并进入冷却期，避免劣质表达反复注入 */
  recordLearningNegativeFeedback(id) {
    const cur = this.db.prepare('SELECT * FROM learning_cards WHERE id = ?').get(id)
    if (!cur) return null
    const neg = (cur.negative_count || 0) + 1
    const hours = (this.getSettings().learning?.negative_cooldown_hours ?? 72) * Math.min(4, neg)
    const cooldownUntil = this.now() + hours * 3600000
    const nextStatus = neg >= 3 ? 'paused' : 'cooldown'
    this.db.prepare('UPDATE learning_cards SET negative_count = ?, status = ?, cooldown_until = ?, updated_at = ? WHERE id = ?').run(
      neg, nextStatus, cooldownUntil, this.now(), id
    )
    return this.db.prepare('SELECT * FROM learning_cards WHERE id = ?').get(id)
  }

  markLearningCardsUsed(ids) {
    if (!ids?.length) return
    const ts = this.now()
    const stmt = this.db.prepare('UPDATE learning_cards SET use_count = use_count + 1, updated_at = ? WHERE id = ?')
    for (const id of ids) stmt.run(ts, id)
  }

  deleteLearningCard(id) {
    return this.db.prepare('DELETE FROM learning_cards WHERE id = ?').run(id).changes > 0
  }

  recordIdleActivity({ kind, summary, detail = {}, shared_to_owner = false }) {
    const id = randomUUID()
    this.db.prepare(`
      INSERT INTO idle_activities (id, kind, summary, detail_json, shared_to_owner, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(id, String(kind), String(summary).slice(0, 600), JSON.stringify(detail).slice(0, 4000), shared_to_owner ? 1 : 0, this.now())
    const row = this.db.prepare('SELECT * FROM idle_activities WHERE id = ?').get(id)
    try { this.onIdleActivityRecorded?.(row) } catch {}
    return row
  }

  listIdleActivities(limit = 15) {
    return this.db.prepare('SELECT * FROM idle_activities ORDER BY created_at DESC LIMIT ?').all(limit)
  }

  markIdleActivityShared(id) {
    if (!id) return
    this.db.prepare('UPDATE idle_activities SET shared_to_owner = 1 WHERE id = ?').run(String(id))
  }

  lastIdleActivityAt(kind = '') {
    const row = kind
      ? this.db.prepare('SELECT created_at FROM idle_activities WHERE kind = ? ORDER BY created_at DESC LIMIT 1').get(kind)
      : this.db.prepare('SELECT created_at FROM idle_activities ORDER BY created_at DESC LIMIT 1').get()
    return row?.created_at ?? 0
  }

  listConfirmedProactive({ target_qq = '', limit = 15 } = {}) {
    if (target_qq) {
      return this.db.prepare(`
        SELECT id, target_qq, kind, result_text, created_at
        FROM proactive_outbox
        WHERE status = 'confirmed' AND target_qq = ? AND length(trim(result_text)) > 0
        ORDER BY created_at DESC LIMIT ?
      `).all(String(target_qq), limit)
    }
    return this.db.prepare(`
      SELECT id, target_qq, kind, result_text, created_at
      FROM proactive_outbox
      WHERE status = 'confirmed' AND length(trim(result_text)) > 0
      ORDER BY created_at DESC LIMIT ?
    `).all(limit)
  }

  listMeaningfulIdleActivities(limit = 120) {
    return this.db.prepare(`
      SELECT id, kind, summary, detail_json, shared_to_owner, created_at
      FROM idle_activities
      WHERE kind NOT IN ('memory_summary', 'unified_heartbeat', 'tieba_sign')
        AND summary NOT LIKE '%（SKIP）%'
        AND length(trim(summary)) >= 8
      ORDER BY created_at DESC LIMIT ?
    `).all(limit)
  }

  /** 清理运维历史表与超出召回窗口的死向量，防止 dafeiyu.sqlite 无界膨胀 */
  pruneOldOperationalData({ keepIdleVectors = 180, keepDiaryVectors = 80, retentionDays = 45 } = {}) {
    const cutoff = this.now() - Math.max(7, retentionDays) * 86400000
    const stats = { lifeVectorsDeleted: 0, metricsDeleted: 0, idleDeleted: 0, tiebaInboxDeleted: 0, schedulesDeleted: 0 }
    try {
      this.withTransaction(() => {
        // 清理 unified_heartbeat / tieba_sign / 孤儿与超出窗口的旧 idle 向量
        stats.lifeVectorsDeleted += this.db.prepare(`
          DELETE FROM life_vectors WHERE item_type = 'idle' AND (
            item_id NOT IN (
              SELECT id FROM idle_activities
              WHERE kind NOT IN ('memory_summary', 'unified_heartbeat', 'tieba_sign')
              ORDER BY created_at DESC LIMIT ?
            )
          )
        `).run(keepIdleVectors).changes || 0
        stats.lifeVectorsDeleted += this.db.prepare(`
          DELETE FROM life_vectors WHERE item_type = 'diary' AND (
            item_id NOT IN (SELECT id FROM diaries ORDER BY created_at DESC LIMIT ?)
          )
        `).run(keepDiaryVectors).changes || 0
        stats.metricsDeleted += this.db.prepare('DELETE FROM turn_metrics WHERE created_at < ?').run(cutoff).changes || 0
        stats.idleDeleted += this.db.prepare("DELETE FROM idle_activities WHERE kind IN ('unified_heartbeat', 'tieba_sign') AND created_at < ?").run(this.now() - 14 * 86400000).changes || 0
        stats.tiebaInboxDeleted += this.db.prepare('DELETE FROM tieba_inbox_seen WHERE handled = 1 AND seen_at < ?').run(cutoff).changes || 0
        const cutoffDate = shanghaiNow(cutoff).date
        stats.schedulesDeleted += this.db.prepare('DELETE FROM daily_schedules WHERE date < ?').run(cutoffDate).changes || 0
      })
    } catch {}
    return stats
  }

  upsertLifeVector(itemType, itemId, vector, model = 'bge-base-zh-v1.5') {
    if (!vector || !vector.length) return null
    const arr = vector instanceof Float32Array ? vector : Float32Array.from(vector)
    let sumSq = 0
    for (let i = 0; i < arr.length; i++) sumSq += arr[i] * arr[i]
    const norm = Math.sqrt(sumSq)
    const blob = new Uint8Array(arr.buffer.slice(arr.byteOffset, arr.byteOffset + arr.byteLength))
    this.db.prepare(`
      INSERT INTO life_vectors (item_type, item_id, model, dim, norm, embedding, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(item_type, item_id) DO UPDATE SET
        model = excluded.model,
        dim = excluded.dim,
        norm = excluded.norm,
        embedding = excluded.embedding,
        updated_at = excluded.updated_at
    `).run(String(itemType), String(itemId), String(model), arr.length, norm, blob, this.now())
    return { itemType, itemId: String(itemId), dim: arr.length, norm }
  }

  getLifeVectors(itemType, ids = []) {
    if (!ids.length) return new Map()
    const placeholders = ids.map(() => '?').join(', ')
    const rows = this.db.prepare(`
      SELECT item_id, model, dim, norm, embedding
      FROM life_vectors
      WHERE item_type = ? AND item_id IN (${placeholders})
    `).all(String(itemType), ...ids)
    const map = new Map()
    for (const r of rows) {
      const u8 = r.embedding instanceof Uint8Array ? r.embedding : new Uint8Array(r.embedding)
      if (u8.byteLength < 4 || u8.byteLength % 4 !== 0) continue
      const copy = new Uint8Array(u8.byteLength)
      copy.set(u8)
      map.set(r.item_id, {
        model: r.model,
        dim: r.dim,
        norm: r.norm,
        vector: new Float32Array(copy.buffer),
      })
    }
    return map
  }

  getLifeVectorStats() {
    const rows = this.db.prepare(`
      SELECT item_type, model, dim, COUNT(*) AS cnt
      FROM life_vectors
      GROUP BY item_type, model, dim
    `).all()
    const out = { diaryVectors: 0, idleVectors: 0, model: '', dim: 0 }
    for (const r of rows) {
      if (r.item_type === 'diary') out.diaryVectors += Number(r.cnt || 0)
      if (r.item_type === 'idle') out.idleVectors += Number(r.cnt || 0)
      if (!out.model && r.model) out.model = r.model
      if (!out.dim && r.dim) out.dim = Number(r.dim || 0)
    }
    return out
  }

  // ===================== B站（Bilibili）存储与统计 =====================

  hasWatchedBilibili(bvid) {
    if (!bvid) return false
    const row = this.db.prepare('SELECT 1 FROM bilibili_watched WHERE bvid = ? LIMIT 1').get(String(bvid))
    return Boolean(row)
  }

  recordBilibiliWatched({ bvid, aid = '', title = '', author = '', source_mode = '', keyword = '', has_subtitles = 0, summary = '', worth_sharing = 0, share_angle = '', liked = 0, commented = 0 } = {}) {
    const cleanBvid = String(bvid || '').trim()
    if (!cleanBvid) return null
    const now = this.now()
    const day = new Date(now + 8 * 3600000).toISOString().slice(0, 10)
    this.db.prepare(`
      INSERT INTO bilibili_watched (bvid, aid, title, author, source_mode, keyword, has_subtitles, summary, worth_sharing, share_angle, liked, commented, watched_date, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(bvid) DO UPDATE SET
        summary = COALESCE(NULLIF(excluded.summary, ''), bilibili_watched.summary),
        worth_sharing = MAX(bilibili_watched.worth_sharing, excluded.worth_sharing),
        liked = MAX(bilibili_watched.liked, excluded.liked),
        commented = MAX(bilibili_watched.commented, excluded.commented)
    `).run(
      cleanBvid, String(aid || ''), String(title || '').slice(0, 180), String(author || '').slice(0, 80),
      String(source_mode || ''), String(keyword || '').slice(0, 60), has_subtitles ? 1 : 0,
      String(summary || '').slice(0, 400), worth_sharing ? 1 : 0, String(share_angle || '').slice(0, 160),
      liked ? 1 : 0, commented ? 1 : 0, day, now
    )
    return this.db.prepare('SELECT * FROM bilibili_watched WHERE bvid = ?').get(cleanBvid)
  }

  listBilibiliWatched(limit = 25) {
    return this.db.prepare('SELECT * FROM bilibili_watched ORDER BY created_at DESC LIMIT ?').all(Math.min(100, Math.max(1, Number(limit) || 25)))
  }

  recordBilibiliOutbox({ kind = 'comment', bvid = '', oid = '', rpid = '', title = '', body = '', has_image = 0, status = 'confirmed', error = '' } = {}) {
    const id = randomUUID()
    const now = this.now()
    const day = new Date(now + 8 * 3600000).toISOString().slice(0, 10)
    this.db.prepare(`
      INSERT INTO bilibili_outbox (id, kind, bvid, oid, rpid, title, body, has_image, status, error, created_date, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, String(kind), String(bvid || ''), String(oid || ''), String(rpid || ''), String(title || '').slice(0, 140), String(body || '').slice(0, 900), has_image ? 1 : 0, String(status), String(error || '').slice(0, 240), day, now)
    return { id, kind, bvid, oid, rpid, status, created_at: now }
  }

  listBilibiliOutbox(limit = 25) {
    return this.db.prepare('SELECT * FROM bilibili_outbox ORDER BY created_at DESC LIMIT ?').all(Math.min(100, Math.max(1, Number(limit) || 25)))
  }

  markBilibiliInboxSeen({ reply_key, kind = 'reply', object_type = '1', oid = '', root_id = '', parent_id = '', author_uid = '', author_name = '', title = '', content = '', handled = 0, created_at = 0 } = {}) {
    if (!reply_key) return false
    const existing = this.db.prepare('SELECT 1 FROM bilibili_inbox WHERE reply_key = ? LIMIT 1').get(String(reply_key))
    if (existing) return false
    const ts = Number(created_at) > 0 ? Number(created_at) : this.now()
    this.db.prepare(`
      INSERT INTO bilibili_inbox (reply_key, kind, object_type, oid, root_id, parent_id, author_uid, author_name, title, content, handled, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(String(reply_key), String(kind), String(object_type), String(oid), String(root_id), String(parent_id), String(author_uid), String(author_name), String(title).slice(0, 140), String(content).slice(0, 300), handled ? 1 : 0, ts)
    return true
  }

  listUnhandledBilibiliInbox(limit = 5) {
    return this.db.prepare('SELECT * FROM bilibili_inbox WHERE handled = 0 ORDER BY created_at ASC LIMIT ?').all(Math.min(20, Math.max(1, Number(limit) || 5)))
  }

  markBilibiliInboxHandled(replyKey) {
    this.db.prepare('UPDATE bilibili_inbox SET handled = 1 WHERE reply_key = ?').run(String(replyKey || ''))
  }

  listBilibiliInbox(limit = 20) {
    return this.db.prepare('SELECT * FROM bilibili_inbox ORDER BY created_at DESC LIMIT ?').all(Math.min(100, Math.max(1, Number(limit) || 20)))
  }

  getBilibiliDailyStats(dateStr = '') {
    const day = dateStr || new Date(this.now() + 8 * 3600000).toISOString().slice(0, 10)
    const w = this.db.prepare('SELECT COUNT(*) AS cnt FROM bilibili_watched WHERE watched_date = ?').get(day)?.cnt || 0
    const wr = this.db.prepare("SELECT COUNT(*) AS cnt FROM bilibili_outbox WHERE created_date = ? AND status = 'confirmed'").get(day)?.cnt || 0
    const cn = this.db.prepare("SELECT COUNT(*) AS cnt FROM bilibili_outbox WHERE created_date = ? AND status = 'confirmed' AND kind = 'coin'").get(day)?.cnt || 0
    return { watched: Number(w), writes: Number(wr), coins: Number(cn) }
  }

  close() {
    if (this._closed) return
    this._closed = true
    this._settingsCache = null
    this.db.close()
  }
}
