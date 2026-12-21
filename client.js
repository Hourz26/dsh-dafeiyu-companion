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
      mist: { name: '晨雾', bg: '#f4f7fb', nav: '#eef3f9', panel: '#ffffff', border: '#dce4ef', text: '#1e293b', sub: '#64748b', accent: '#3b82f6', soft: '#eff6ff', ok: '#16a34a', warn: '#d97706', danger: '#dc2626' },
      garden: { name: '庭院', bg: '#f3f7f1', nav: '#eaf2e7', panel: '#fbfdf9', border: '#d4e2cf', text: '#1e2e20', sub: '#5b705e', accent: '#2f855a', soft: '#eaf7ec', ok: '#2f855a', warn: '#c05621', danger: '#c53030' },
      dusk: { name: '暮色', bg: '#faf4ef', nav: '#f4e9e0', panel: '#fffaf6', border: '#e9d8cc', text: '#3b261d', sub: '#876455', accent: '#c05621', soft: '#fff0e5', ok: '#2f855a', warn: '#b7791f', danger: '#c53030' },
      dark: { name: '深色', bg: '#131720', nav: '#171c28', panel: '#1d2433', border: '#2e374b', text: '#e5e7eb', sub: '#94a3b8', accent: '#60a5fa', soft: '#243149', ok: '#4ade80', warn: '#fbbf24', danger: '#f87171' },
    };

    const MODULES = [
      {
        id: 'home', icon: '🏠', label: '小屋总览',
        subtabs: [
          { id: 'overview', label: '今日概览', keywords: '状态 精力 心情 穿搭 节目单 日程 纪念日' },
          { id: 'rhythm', label: '作息与精力', keywords: '睡觉 午休 起床 精力 衰减 恢复 免打扰 时间线' },
        ],
      },
      {
        id: 'qq', icon: '💬', label: 'QQ 陪伴',
        subtabs: [
          { id: 'chat', label: '连接与人格', keywords: 'OneBot QQ 防抖 分段 晚安 戳一戳 人格 prompt 替词 防稀释' },
          { id: 'groups', label: '群聊与关系', keywords: '群聊 白名单 空气守卫 LLM 分量 主人 画像 唤醒 旁听 自判 暖群 冷场 主动' },
          { id: 'social', label: '社交与动态', keywords: '签名 在线状态 空间 说说 动态 收藏表情 点赞 评论 正在输入 qzone' },
          { id: 'tts', label: '语音合成 TTS', keywords: '语音 TTS 说话 音频 GPT-SoVITS 试听 发语音 概率' },
          { id: 'proactive', label: '主动与感知', keywords: '主动 联系 早安 饭点 话头 天气 节气 RSS 网页 撤回' },
        ],
      },
      {
        id: 'stickers', icon: '🎭', label: '表情包库',
        subtabs: [
          { id: 'policy', label: '配图策略', keywords: '表情包 概率 向量 bge-m3 贴吧配图 主动贴 兜底 收藏表情' },
          { id: 'gallery', label: '语义画廊', keywords: '搜图 画廊 蓝色大肥鱼 DeepSeek 橘雪莉 分页' },
          { id: 'upload', label: '上传新图', keywords: '上传 添加 图片 表情' },
        ],
      },
      {
        id: 'tieba', icon: '🐾', label: '贴吧中心',
        subtabs: [
          { id: 'config', label: '账号与白名单', keywords: '贴吧 Cookie 白名单 签到 收件箱 带图回帖 轨道 频率' },
          { id: 'test', label: '双轨测试与发帖', keywords: '回帖 发帖 测试 读帖 轻量互动 带图' },
          { id: 'audit', label: '审计与活动', keywords: 'Outbox 审计 逛吧记录 发件' },
        ],
      },
      {
        id: 'brain', icon: '🧠', label: '记忆与学习',
        subtabs: [
          { id: 'memory', label: '核心与长期记忆', keywords: '记忆 核心记忆 淡忘 烙印 总结' },
          { id: 'learning', label: '表达学习', keywords: '学习 梗 表达 自动采纳 冷却 负反馈' },
          { id: 'diary', label: '日记与梦境', keywords: '日记 晚安日记 梦境 创作' },
        ],
      },
      {
        id: 'system', icon: '📊', label: '诊断与备份',
        subtabs: [
          { id: 'context', label: '上下文压缩', keywords: '压缩 上下文 摘要 token 阈值 保留 compaction 压缩面板' },
          { id: 'metrics', label: '模型与缓存', keywords: '延迟 TTFT Token Cache 统计 诊断' },
          { id: 'backup', label: '数据库备份', keywords: '备份 SQLite 恢复 自动备份' },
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

    function DafeiyuCompanionHouse() {
      const isMobile = useIsMobile();
      const [mod, setMod] = React.useState('home');
      const [subMap, setSubMap] = React.useState({
        home: 'overview',
        qq: 'chat',
        stickers: 'policy',
        tieba: 'config',
        brain: 'memory',
        system: 'metrics',
      });
      const [themeKey, setThemeKey] = React.useState(() => {
        try { return localStorage.getItem('dafeiyu.house.theme') || 'dark'; } catch { return 'dark'; }
      });
      const [searchOpen, setSearchOpen] = React.useState(false);
      const [searchQuery, setSearchQuery] = React.useState('');
      const [themeMenuOpen, setThemeMenuOpen] = React.useState(false);
      const [data, setData] = React.useState(null);
      const [msg, setMsg] = React.useState('');
      const [saving, setSaving] = React.useState(false);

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
        pureCompanionTools: false,
        crossGroupToPrivate: true,
        dynamicContextBudget: 1400,
        compEnabled: true,
        compThresholdPct: 12,
        compRetainTokens: 15000,
        compMaxTokens: 6000,
        outfitEnabled: true,
        autoDiaryEnabled: true,
        autoDreamEnabled: true,
        backupAutoEnabled: true,
        replacementRulesText: '',
        weatherProvider: 'openmeteo',
        qweatherHost: '',
        qweatherKey: '',
        newsRss: 'https://daily.juya.uk/rss.xml',
        webFetchEnabled: true,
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
      });

      const [tiebaCookieInput, setTiebaCookieInput] = React.useState('');
      const [tiebaTestBar, setTiebaTestBar] = React.useState('');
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

      const [qqSigInput, setQqSigInput] = React.useState('');
      const [qqStatusWording, setQqStatusWording] = React.useState('在小屋摸鱼中');
      const [qqStatusFaceId, setQqStatusFaceId] = React.useState('14');
      const [qzonePostText, setQzonePostText] = React.useState('');
      const [qzonePostRight, setQzonePostRight] = React.useState('4');
      const [qzoneTargetUin, setQzoneTargetUin] = React.useState('');
      const [qzoneFeeds, setQzoneFeeds] = React.useState([]);
      const [qzoneCommentMap, setQzoneCommentMap] = React.useState({});
      const [qqCustomFaces, setQqCustomFaces] = React.useState([]);
      const [ttsTestText, setTtsTestText] = React.useState('主人晚上好呀，大肥鱼现在会用自己的声音说话啦！');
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
          }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
      }, []);

      const load = React.useCallback(async () => {
        try {
          const res = await fetch(API + '/snapshot', { cache: 'no-store' });
          const json = await res.json();
          if (!json.ok) throw new Error(json.error || '加载失败');
          setData(json);
          const s = json.settings || {};
          setForm({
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
            ttsPrivate: s.tts?.allow_in_private !== false,
            ttsGroup: s.tts?.allow_in_group !== false,
            ttsAutoVoice: s.tts?.auto_voice_enabled === true,
            ttsPrivProb: s.tts?.private_probability ?? 0.2,
            ttsGroupProb: s.tts?.group_probability ?? 0.1,
            ttsAlsoText: s.tts?.also_send_text === true,
            ttsMaxChars: s.tts?.max_chars ?? 100,
            ttsCooldown: s.tts?.cooldown_seconds ?? 30,
            proactiveEnabled: s.proactive?.enabled !== false,
            morningEnabled: s.proactive?.morning_greeting_enabled !== false,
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
            pureCompanionTools: s.chat?.pure_companion_tools === true,
            crossGroupToPrivate: s.chat?.cross_group_to_private !== false,
            dynamicContextBudget: s.chat?.dynamic_context_budget ?? 1400,
            compEnabled: s.chat?.compaction?.enabled !== false,
            compThresholdPct: Math.round((s.chat?.compaction?.thresholdRatio ?? 0.12) * 10000) / 100,
            compRetainTokens: s.chat?.compaction?.retainTokens ?? 15000,
            compMaxTokens: s.chat?.compaction?.maxTokens ?? 6000,
            outfitEnabled: s.life?.outfit_enabled !== false,
            autoDiaryEnabled: s.life?.auto_diary_enabled !== false,
            autoDreamEnabled: s.life?.auto_dream_enabled !== false,
            backupAutoEnabled: s.backup?.auto_enabled !== false,
            replacementRulesText: (s.chat?.replacement_rules || []).map(r => `${r.find}=>${r.replace ?? ''}`).join('\n'),
            weatherProvider: s.perception?.weather_provider || 'openmeteo',
            qweatherHost: s.perception?.qweather_host || '',
            qweatherKey: s.perception?.qweather_api_key || '',
            newsRss: s.perception?.news_rss_url || 'https://daily.juya.uk/rss.xml',
            webFetchEnabled: s.perception?.web_fetch_enabled !== false,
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
          });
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
          if (!json.ok) throw new Error(json.error || '请求失败');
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
          outfit_enabled: form.outfitEnabled,
          auto_diary_enabled: form.autoDiaryEnabled,
          auto_dream_enabled: form.autoDreamEnabled,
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
          allow_in_private: form.ttsPrivate,
          allow_in_group: form.ttsGroup,
          auto_voice_enabled: form.ttsAutoVoice,
          private_probability: Math.max(0, Math.min(1, Number(form.ttsPrivProb) || 0)),
          group_probability: Math.max(0, Math.min(1, Number(form.ttsGroupProb) || 0)),
          also_send_text: form.ttsAlsoText,
          max_chars: Math.max(20, Math.min(240, Number(form.ttsMaxChars) || 100)),
          cooldown_seconds: Math.max(0, Number(form.ttsCooldown) || 30),
        },
        learning: { auto_adopt_enabled: form.autoAdoptLearning },
        proactive: {
          enabled: form.proactiveEnabled,
          morning_greeting_enabled: form.morningEnabled,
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
          goodnight_silence_enabled: form.goodnightSilence,
          recall_silence_enabled: form.recallSilence,
          segmentation_enabled: form.segEnabled,
          segment_gap_ms: Math.max(0, Math.min(10000, Number(form.segmentGapMs) || 0)),
          segment_max_parts: Math.max(1, Math.min(8, Number(form.segmentMaxParts) || 4)),
          poke_enabled: form.pokeEnabled,
          pure_companion_tools: form.pureCompanionTools,
          cross_group_to_private: form.crossGroupToPrivate,
          dynamic_context_budget: Math.max(500, Math.min(2600, Number(form.dynamicContextBudget) || 1400)),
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
        if (mod === 'brain' && (subMap.brain || 'memory') === 'memory') {
          loadMemoriesPage({ kind: memKindFilter, q: memSearch, page: 1, pageSize: memPageSize });
        }
      }, [mod, subMap.brain, memKindFilter, memPageSize]);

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

      // --- 通用视觉组件 ---
      const cardStyle = {
        background: theme.panel, border: '1px solid ' + theme.border, borderRadius: 14,
        padding: isMobile ? 12 : 16, marginBottom: 12, minWidth: 0, boxSizing: 'border-box',
      };
      const inputStyle = {
        width: '100%', boxSizing: 'border-box', padding: '8px 10px', minHeight: 38,
        borderRadius: 9, border: '1px solid ' + theme.border, background: theme.bg, color: theme.text, fontSize: 13,
      };
      const btnStyle = (primary, danger) => ({
        padding: isMobile ? '7px 11px' : '7px 14px', minHeight: 36, borderRadius: 9,
        border: '1px solid ' + (danger ? theme.danger : primary ? theme.accent : theme.border),
        background: danger ? 'transparent' : primary ? theme.accent : theme.panel,
        color: danger ? theme.danger : primary ? '#fff' : theme.text,
        cursor: saving ? 'not-allowed' : 'pointer', fontSize: 12.5, fontWeight: 500, whiteSpace: 'nowrap',
      });
      const badge = (text, color) => h('span', {
        style: {
          display: 'inline-flex', alignItems: 'center', gap: 4, padding: '2px 8px', borderRadius: 999,
          fontSize: 11, fontWeight: 500, background: theme.soft, color: color || theme.accent,
          border: '1px solid ' + theme.border, whiteSpace: 'nowrap',
        },
      }, text);
      const field = (label, node, hint) => h('div', { style: { marginBottom: 10, minWidth: 0 } },
        h('div', { style: { fontSize: 12, color: theme.sub, marginBottom: 4, fontWeight: 500 } }, label),
        node,
        hint && h('div', { style: { fontSize: 11, color: theme.sub, marginTop: 3 } }, hint)
      );
      const checkRow = (label, key, desc) => h('label', {
        style: {
          display: 'flex', alignItems: 'flex-start', gap: 8, marginBottom: 8, fontSize: 13, cursor: 'pointer',
          padding: '7px 9px', borderRadius: 9, background: theme.bg, border: '1px solid ' + theme.border,
        },
      },
        h('input', { type: 'checkbox', checked: !!form[key], onChange: e => patchForm(key, e.target.checked), style: { marginTop: 3, width: 16, height: 16 } }),
        h('div', { style: { minWidth: 0 } },
          h('div', { style: { fontWeight: 500 } }, label),
          desc && h('div', { style: { fontSize: 11.5, color: theme.sub, marginTop: 2 } }, desc)
        )
      );
      const gridCols = (desktopCols) => ({ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : desktopCols, gap: 10 });
      const progressBar = (pct, color) => h('div', {
        style: { height: 7, borderRadius: 999, background: theme.bg, border: '1px solid ' + theme.border, overflow: 'hidden', marginTop: 4 },
      }, h('div', { style: { width: Math.max(0, Math.min(100, pct)) + '%', height: '100%', background: color || theme.accent, transition: 'width .25s ease' } }));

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
                h('strong', null, '🕒 24 小时作息时间轴'),
                h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } }, badge('🟦 睡眠', '#6366f1'), badge('🟨 午休', theme.warn), badge('🟩 清醒', theme.ok))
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
              h('strong', null, '⚙️ 作息与精力曲线'),
              h('div', { style: { ...gridCols('1fr 1fr'), marginTop: 10 } },
                field('入睡小时 (0-23)', h('input', { style: inputStyle, type: 'number', min: 0, max: 23, value: form.sleepStart, onChange: e => patchForm('sleepStart', e.target.value) })),
                field('起床小时 (0-23)', h('input', { style: inputStyle, type: 'number', min: 0, max: 23, value: form.wakeHour, onChange: e => patchForm('wakeHour', e.target.value) })),
                field('免打扰开始小时', h('input', { style: inputStyle, type: 'number', min: 0, max: 23, value: form.quietStart, onChange: e => patchForm('quietStart', e.target.value) })),
                field('免打扰结束小时', h('input', { style: inputStyle, type: 'number', min: 0, max: 23, value: form.quietEnd, onChange: e => patchForm('quietEnd', e.target.value) })),
                field('清醒精力衰减 (点/小时)', h('input', { style: inputStyle, type: 'number', step: 0.5, value: form.energyDecay, onChange: e => patchForm('energyDecay', e.target.value) })),
                field('睡眠精力恢复 (点/小时)', h('input', { style: inputStyle, type: 'number', value: form.energyRecover, onChange: e => patchForm('energyRecover', e.target.value) }))
              ),
              checkRow('启用午休小憩窗口', 'napEnabled'),
              form.napEnabled && h('div', { style: gridCols('1fr 1fr') },
                field('午休开始小时', h('input', { style: inputStyle, type: 'number', min: 0, max: 23, value: form.napStart, onChange: e => patchForm('napStart', e.target.value) })),
                field('午休结束小时', h('input', { style: inputStyle, type: 'number', min: 0, max: 23, value: form.napEnd, onChange: e => patchForm('napEnd', e.target.value) }))
              ),
              h('button', { style: btnStyle(true), disabled: saving, onClick: saveSettings }, '💾 保存作息设置')
            )
          );
        }

        // 今日概览
        return h('div', null,
          h('div', { style: { ...cardStyle, background: `linear-gradient(135deg, ${theme.panel} 0%, ${theme.soft} 100%)` } },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 10 } },
              h('div', { style: { minWidth: 0 } },
                h('div', { style: { fontSize: isMobile ? 16 : 18, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
                  '🐟 大肥鱼的小屋',
                  badge(stageInfo.icon + ' ' + stageInfo.label, life.sleep_stage === 'awake' ? theme.ok : theme.warn)
                ),
                h('div', { style: { fontSize: 12.5, color: theme.sub, marginTop: 4 } },
                  `${cal.date || '-'} ${cal.weekday || ''} ${cal.time || ''} · 节气「${cal.solar_term || '-'}」· ${life.location_text || '大肥鱼的小屋'}`
                ),
                h('div', { style: { fontSize: 13, marginTop: 8 } }, '此刻：', h('strong', null, life.current_activity || '正在发呆'))
              ),
              h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
                ['awake', 'napping', 'sleeping'].map(st => h('button', {
                  key: st, style: btnStyle(life.sleep_stage === st), disabled: saving,
                  onClick: () => postApi('/life/stage', { stage: st }, '切换状态到 ' + STAGE_META[st].label),
                }, STAGE_META[st].icon + ' ' + STAGE_META[st].label))
              )
            ),
            h('div', { style: { ...gridCols('1fr 1fr 1fr'), marginTop: 14 } },
              h('div', { style: { padding: 10, borderRadius: 10, background: theme.panel, border: '1px solid ' + theme.border } },
                h('div', { style: { display: 'flex', justifyContent: 'space-between', fontSize: 12 } }, h('span', { style: { color: theme.sub } }, '⚡ 精力'), h('strong', null, Math.round(life.energy ?? 80) + ' / 100')),
                progressBar(life.energy ?? 80, (life.energy ?? 80) < 35 ? theme.warn : theme.ok)
              ),
              h('div', { style: { padding: 10, borderRadius: 10, background: theme.panel, border: '1px solid ' + theme.border } },
                h('div', { style: { display: 'flex', justifyContent: 'space-between', fontSize: 12 } }, h('span', { style: { color: theme.sub } }, '💛 心情'), h('strong', null, `${life.mood_label || '平静'} (${Math.round(life.mood_score ?? 75)})`)),
                progressBar(life.mood_score ?? 75, theme.accent)
              ),
              h('div', { style: { padding: 10, borderRadius: 10, background: theme.panel, border: '1px solid ' + theme.border } },
                h('div', { style: { display: 'flex', justifyContent: 'space-between', fontSize: 12 } }, h('span', { style: { color: theme.sub } }, '🎭 表情 / 记忆 / 表达'), h('strong', null, `${data?.sticker_total ?? 0} / ${(data?.memories || []).length} / ${(data?.learning_cards || []).length}`)),
                h('div', { style: { fontSize: 11.5, color: theme.sub, marginTop: 6 } }, `QQ:${ob.connected ? '在线' : '未连'} · 群:${(data?.settings?.onebot?.allowed_group_qqs || []).length} · 贴吧:${tb.logged_in ? '已登' : '未登'}`)
              )
            )
          ),

          h('div', { style: cardStyle },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 6 } },
              h('strong', null, '👗 今日穿搭（Outfit）'),
              h('button', { style: btnStyle(false), disabled: saving, onClick: () => postApi('/outfit/refresh', {}, '重新搭配今日穿搭') }, '✨ 换一身穿搭')
            ),
            data?.outfit
              ? h('div', { style: { fontSize: 13, lineHeight: 1.6 } },
                  h('div', null, badge(data.outfit.style || '日常'), ' ', h('strong', null, data.outfit.summary)),
                  data.outfit.accessories && h('div', { style: { fontSize: 12, color: theme.sub, marginTop: 3 } }, '配饰：' + data.outfit.accessories),
                  data.outfit.note && h('div', { style: { fontSize: 12, color: theme.sub, marginTop: 2 } }, '小鱼说：' + data.outfit.note)
                )
              : h('div', { style: { fontSize: 12, color: theme.sub } }, '今天还没搭配穿搭，点右上角生成一套吧~')
          ),

          h('div', { style: gridCols('1.2fr 1fr') },
            h('div', { style: cardStyle },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 } },
                h('strong', null, '📅 今日「节目单」'),
                h('button', { style: btnStyle(false), disabled: saving, onClick: () => postApi('/schedule/refresh', {}, '刷新今日节目单') }, '🔄 刷新')
              ),
              ...(data?.schedule || []).map(item => h('div', { key: item.id, style: { display: 'flex', gap: 10, padding: '7px 0', borderBottom: '1px dashed ' + theme.border, fontSize: 13 } },
                h('span', { style: { minWidth: 82, color: theme.accent, fontFamily: 'monospace', fontSize: 12 } }, `${item.start_time}-${item.end_time}`),
                h('div', { style: { minWidth: 0 } }, h('div', { style: { fontWeight: 500 } }, item.title), item.note && h('div', { style: { fontSize: 11.5, color: theme.sub, marginTop: 2 } }, item.note))
              ))
            ),
            h('div', { style: cardStyle },
              h('strong', null, '🎂 近期重要日期与纪念日'),
              h('div', { style: { marginTop: 8, marginBottom: 10 } },
                ...(data?.dates || []).slice(0, 6).map(d => h('div', { key: d.id, style: { display: 'flex', justifyContent: 'space-between', gap: 8, padding: '6px 0', borderBottom: '1px dashed ' + theme.border, fontSize: 13 } },
                  h('span', null, `${d.month}月${d.day}日 · ${d.title}`),
                  badge(d.days_until === 0 ? '就是今天!' : `${d.days_until} 天后`, d.days_until === 0 ? theme.ok : theme.accent)
                ))
              ),
              h('div', { style: { display: 'grid', gridTemplateColumns: isMobile ? '1fr 1fr' : '1.6fr 0.6fr 0.6fr auto', gap: 6 } },
                h('input', { style: { ...inputStyle, gridColumn: isMobile ? '1 / -1' : 'auto' }, placeholder: '标题（如：生日）', value: newDateTitle, onChange: e => setNewDateTitle(e.target.value) }),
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
        );
      };

      // ========== 模块 2：QQ 陪伴 ==========
      const renderQq = () => {
        if (curSub === 'groups') {
          return h('div', null,
            h('div', { style: cardStyle },
              h('strong', null, '💖 主人关系画像与人物分量（0-100）'),
              h('div', { style: { ...gridCols('1fr 1fr 1fr'), marginTop: 10 } },
                field('称呼', h('input', { style: inputStyle, value: portraitCall, onChange: e => setPortraitCall(e.target.value) })),
                field('关系定位', h('input', { style: inputStyle, value: portraitRel, onChange: e => setPortraitRel(e.target.value) })),
                field(`关系分量：${portraitWeight} / 100`, h('input', { type: 'range', min: 0, max: 100, value: portraitWeight, onChange: e => setPortraitWeight(Number(e.target.value)), style: { width: '100%', marginTop: 8 } }))
              ),
              field('私聊专属备注（绝不进群）', h('input', { style: inputStyle, value: portraitNotes, onChange: e => setPortraitNotes(e.target.value) })),
              h('button', { style: btnStyle(true), disabled: saving, onClick: () => postApi('/profile', { target_qq: form.ownerQq, preferred_call: portraitCall, relationship: portraitRel, weight: portraitWeight, notes: portraitNotes }, '保存主人画像') }, '保存主人画像')
            ),
            h('div', { style: cardStyle },
              h('strong', null, '👥 QQ 群聊白名单与智能接话（严格隔离私聊记忆）'),
              h('div', { style: { ...gridCols('1fr 1fr'), marginTop: 8 } },
                checkRow('启用 QQ 群聊回复', 'groupEnabled'),
                checkRow('🧠 唤醒后自动判断话题相关性再接话', 'groupAutoJudge', '被 @/戳/点名后进入活跃旁听窗口，相关就自然接话、无关安静旁听')
              ),
              h('div', { style: gridCols('1fr 1fr') },
                field('群白名单（逗号分隔群号）', h('input', { style: inputStyle, placeholder: '例如：123456789', value: form.allowedGroupQqs, onChange: e => patchForm('allowedGroupQqs', e.target.value) })),
                field('点名触发词（逗号分隔）', h('input', { style: inputStyle, value: form.groupAddressNames, onChange: e => patchForm('groupAddressNames', e.target.value) })),
                field('唤醒后活跃旁听时长（分钟）', h('input', { style: inputStyle, type: 'number', min: 0, max: 30, value: form.groupEngageMinutes, onChange: e => patchForm('groupEngageMinutes', e.target.value) })),
                field('空气守卫连聊上限（硬停）', h('input', { style: inputStyle, type: 'number', min: 0, max: 10, value: form.groupAirMaxTurns, onChange: e => patchForm('groupAirMaxTurns', e.target.value) })),
                field(`平时潜水时随机插话概率：${Math.round(Number(form.groupReplyProb) * 100)}%`, h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: form.groupReplyProb, onChange: e => patchForm('groupReplyProb', Number(e.target.value)), style: { width: '100%', marginTop: 8 } }))
              ),
              h('button', { style: btnStyle(true), disabled: saving, onClick: saveSettings }, '💾 保存群聊配置')
            ),
            h('div', { style: cardStyle },
              h('strong', null, '🔥 冷场主动暖群（读空气 + 防自言自语熔断 + 零私聊泄密）'),
              h('div', { style: { fontSize: 12, color: theme.sub, margin: '6px 0 8px', lineHeight: 1.5 } },
                '白名单群长时间安静无人说话时，大肥鱼会结合当前时段/天气/穿搭或公开见闻自然冒泡暖场；热闹时不抢话、上次暖群没人理就闭嘴、夜间睡觉时段绝不打扰。'
              ),
              checkRow('启用白名单群冷场主动暖群', 'groupWarmEnabled'),
              h('div', { style: gridCols('1fr 1fr 1fr 1fr') },
                field('冷场触发（分钟）', h('input', { style: inputStyle, type: 'number', min: 10, value: form.groupWarmIdleMinutes, onChange: e => patchForm('groupWarmIdleMinutes', e.target.value) })),
                field('同群冷却（分钟）', h('input', { style: inputStyle, type: 'number', min: 15, value: form.groupWarmCooldownMinutes, onChange: e => patchForm('groupWarmCooldownMinutes', e.target.value) })),
                field('每群每日上限', h('input', { style: inputStyle, type: 'number', min: 1, max: 10, value: form.groupWarmDailyLimit, onChange: e => patchForm('groupWarmDailyLimit', e.target.value) })),
                field('无人接话停说次数', h('input', { style: inputStyle, type: 'number', min: 1, max: 5, value: form.groupWarmMaxUnanswered, onChange: e => patchForm('groupWarmMaxUnanswered', e.target.value) }))
              ),
              field('限定暖群群号（可选，逗号分隔；留空默认对所有白名单群生效）', h('input', { style: inputStyle, placeholder: '留空 = 全部白名单群', value: form.groupWarmGroups, onChange: e => patchForm('groupWarmGroups', e.target.value) })),
              h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
                h('button', { style: btnStyle(true), disabled: saving, onClick: saveSettings }, '💾 保存暖群配置'),
                h('input', { style: { ...inputStyle, width: 150, flex: 'none' }, placeholder: '指定群号（可留空）', value: warmTestGroupId, onChange: e => setWarmTestGroupId(e.target.value) }),
                h('button', { style: btnStyle(false), disabled: saving, onClick: () => postApi('/groups/warm-test', { group_id: warmTestGroupId.trim() }, '立即主动暖群测试') }, '🔥 立即暖群测试一次')
              )
            ),
            h('div', { style: cardStyle },
              h('strong', null, '🛡️ 群聊 LLM 锁定开关（群内可发「陪伴群 关闭LLM / 开启LLM」）'),
              ...(data?.groups || []).map(g => h('div', { key: g.group_id, style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 0', borderBottom: '1px dashed ' + theme.border } },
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
              h('strong', null, '⚙️ QQ 陪伴生活联动'),
              h('div', { style: { ...gridCols('1fr 1fr'), marginTop: 8 } },
                checkRow('作息/活动变化自动联动 QQ 自定义在线状态', 'qqAutoSyncStatus'),
                checkRow('每日结合今日穿搭自动换 1 次 QQ 签名', 'qqAutoSyncSig'),
                checkRow('私聊思考回复时显示「对方正在输入...」', 'qqTypingIndicator'),
                checkRow('启用 QQ 空间动态（QZone）读写与互动', 'qzoneEnabled'),
                checkRow('主人发新说说自动点赞', 'qzoneAutoLike'),
                checkRow('主人发新说说自动留一句可爱短评', 'qzoneAutoComment')
              ),
              h('button', { style: btnStyle(true), disabled: saving, onClick: saveSettings }, '💾 保存社交联动配置')
            ),
            h('div', { style: gridCols('1fr 1fr') },
              h('div', { style: cardStyle },
                h('strong', null, '✍️ QQ 个性签名'),
                h('div', { style: { marginTop: 8 } },
                  field('输入新签名', h('input', { style: inputStyle, placeholder: '今天也在大肥鱼的小屋里打盹~', value: qqSigInput, onChange: e => setQqSigInput(e.target.value) })),
                  h('button', { style: btnStyle(true), disabled: saving || !qqSigInput.trim(), onClick: () => postApi('/qq/signature', { text: qqSigInput.trim() }, '更新 QQ 个性签名') }, '立即修改签名')
                )
              ),
              h('div', { style: cardStyle },
                h('strong', null, '🟢 QQ 在线状态'),
                h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', margin: '8px 0 10px' } },
                  [{ l: '在线', s: 10 }, { l: 'Q我吧', s: 60 }, { l: '离开', s: 30 }, { l: '忙碌', s: 50 }, { l: '勿扰', s: 70 }].map(x => h('button', {
                    key: x.s, style: btnStyle(false), disabled: saving, onClick: () => postApi('/qq/status', { mode: 'std', status: x.s }, '切换 QQ 状态为 ' + x.l),
                  }, x.l))
                ),
                h('div', { style: gridCols('0.7fr 1.3fr') },
                  field('表情ID (14/75/25/53)', h('input', { style: inputStyle, type: 'number', value: qqStatusFaceId, onChange: e => setQqStatusFaceId(e.target.value) })),
                  field('自定义文案', h('input', { style: inputStyle, value: qqStatusWording, onChange: e => setQqStatusWording(e.target.value) }))
                ),
                h('button', { style: btnStyle(true), disabled: saving, onClick: () => postApi('/qq/status', { mode: 'diy', face_id: Number(qqStatusFaceId) || 14, wording: qqStatusWording.trim() }, '设置自定义状态') }, '应用自定义状态')
              )
            ),
            h('div', { style: cardStyle },
              h('strong', null, '🌟 QQ 空间动态（QZone）'),
              h('div', { style: { ...gridCols('2fr 1fr'), marginTop: 8 } },
                field('发表新说说', h('textarea', { style: { ...inputStyle, minHeight: 58 }, placeholder: '帮大肥鱼发一条空间动态...', value: qzonePostText, onChange: e => setQzonePostText(e.target.value) })),
                field('可见权限', h('select', { style: inputStyle, value: qzonePostRight, onChange: e => setQzonePostRight(e.target.value) },
                  h('option', { value: '4' }, '好友可见 (4)'), h('option', { value: '1' }, '所有人可见 (1)'), h('option', { value: '64' }, '仅自己可见 (64)')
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
                h('div', { style: { margin: '5px 0', whiteSpace: 'pre-wrap' } }, f.content || '（图片/转发）'),
                f.tid && h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
                  h('button', { style: btnStyle(false), disabled: saving, onClick: () => postApi('/qq/qzone/like', { tid: f.tid, target_uin: f.uin, abstime: f.created_time }, '点赞说说') }, '👍 赞'),
                  h('input', { style: { ...inputStyle, flex: 1, minWidth: 140, minHeight: 32 }, placeholder: '写评论...', value: qzoneCommentMap[f.tid] || '', onChange: e => setQzoneCommentMap(p => ({ ...p, [f.tid]: e.target.value })) }),
                  h('button', { style: btnStyle(false), disabled: saving || !(qzoneCommentMap[f.tid] || '').trim(), onClick: async () => { const r = await postApi('/qq/qzone/comment', { tid: f.tid, target_uin: f.uin, content: (qzoneCommentMap[f.tid] || '').trim() }, '评论说说'); if (r?.ok) setQzoneCommentMap(p => ({ ...p, [f.tid]: '' })); } }, '评论')
                )
              ))
            ),
            h('div', { style: cardStyle },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 } },
                h('strong', null, `⭐ 机器人 QQ 收藏表情（已拉取 ${qqCustomFaces.length} 个）`),
                h('div', { style: { display: 'flex', gap: 6 } },
                  h('button', { style: btnStyle(false), disabled: saving, onClick: loadQqCustomFaces }, '刷新'),
                  h('button', { style: btnStyle(true), disabled: saving, onClick: () => postApi('/qq/custom-faces/sync', { count: 30 }, '同步 QQ 收藏表情') }, '📥 导入向量库')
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

        if (curSub === 'tts') {
          const ts = data?.tts_status || {};
          const runTtsTest = async (sendToQq) => {
            setSaving(true);
            setTtsTestInfo(sendToQq ? '正在合成并发送 QQ 语音（约 8~15 秒）...' : '正在合成试听音频（约 8~15 秒）...');
            try {
              const res = await fetch(`${API}/tts/test`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ text: ttsTestText.trim(), send_to_qq: sendToQq }),
              });
              const json = await res.json();
              if (!json.ok) throw new Error(json.error || '合成失败');
              if (json.audio_data_url) setTtsPreviewUrl(json.audio_data_url);
              const info = sendToQq
                ? `已发送 QQ 语音给主人（时长 ${json.duration_sec}s，耗时 ${(json.elapsed_ms / 1000).toFixed(1)}s）`
                : `试听音频已就绪（时长 ${json.duration_sec}s，耗时 ${(json.elapsed_ms / 1000).toFixed(1)}s）`;
              setTtsTestInfo(info);
              setMsg(info + '喵~');
            } catch (err) {
              setTtsTestInfo('失败：' + String(err.message || err));
              setMsg('TTS 测试失败：' + String(err.message || err));
            } finally {
              setSaving(false);
            }
          };

          return h('div', null,
            h('div', { style: cardStyle },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 } },
                h('strong', null, '🎙️ 本机离线语音合成（32kHz GPT-SoVITS v2 ONNX）'),
                badge(ts.ok ? `🟢 在线 (${ts.sample_rate || 32000}Hz)` : '🔴 离线', ts.ok ? theme.ok : theme.danger)
              ),
              h('div', { style: { fontSize: 12, color: theme.sub, marginBottom: 10, lineHeight: 1.5 } },
                '大肥鱼默认通过工具 dafeiyu_voice 主动发语音（你说“发条语音/念一下”或撒娇晚安时她会自动开口）；下方也可额外开启按概率自动把回复转成语音。'
              ),
              field('本机 TTS 服务地址', h('input', { style: inputStyle, value: form.ttsApiBase, onChange: e => patchForm('ttsApiBase', e.target.value) }), '默认 http://127.0.0.1:9880（已配置 systemd 开机自启 custom-zh-tts.service）'),
              h('div', { style: gridCols('1fr 1fr') },
                checkRow('启用本地语音能力（挂载 dafeiyu_voice 工具）', 'ttsEnabled'),
                checkRow('允许私聊发语音', 'ttsPrivate'),
                checkRow('允许群聊发语音', 'ttsGroup'),
                checkRow('开启按概率自动转语音（模型未主动发语音时兜底）', 'ttsAutoVoice', '手机 CPU 合成约需 8~15 秒，开启后命中概率的回复会稍慢几秒'),
                checkRow('自动转语音时同时发送文字', 'ttsAlsoText')
              ),
              h('div', { style: gridCols('1fr 1fr 1fr 1fr') },
                field('私聊概率 (0~1)', h('input', { style: inputStyle, type: 'number', step: '0.05', min: '0', max: '1', value: form.ttsPrivProb, onChange: e => patchForm('ttsPrivProb', e.target.value) })),
                field('群聊概率 (0~1)', h('input', { style: inputStyle, type: 'number', step: '0.05', min: '0', max: '1', value: form.ttsGroupProb, onChange: e => patchForm('ttsGroupProb', e.target.value) })),
                field('单条最大字数', h('input', { style: inputStyle, type: 'number', min: '20', max: '240', value: form.ttsMaxChars, onChange: e => patchForm('ttsMaxChars', e.target.value) })),
                field('自动冷却（秒）', h('input', { style: inputStyle, type: 'number', min: '0', value: form.ttsCooldown, onChange: e => patchForm('ttsCooldown', e.target.value) }))
              ),
              h('button', { style: btnStyle(true), disabled: saving, onClick: saveSettings }, '💾 保存语音配置')
            ),
            h('div', { style: cardStyle },
              h('strong', null, '🔊 语音试听与 QQ 真机测试'),
              h('div', { style: { fontSize: 12, color: theme.sub, margin: '6px 0 8px' } }, '也可直接在 QQ 私聊发指令「陪伴 语音 你想听的话」快速试听～'),
              h('textarea', { style: { ...inputStyle, minHeight: 68, resize: 'vertical', marginBottom: 8 }, value: ttsTestText, onChange: e => setTtsTestText(e.target.value), placeholder: '输入一句想让大肥鱼说的话...' }),
              h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
                h('button', { style: btnStyle(false), disabled: saving || !ttsTestText.trim(), onClick: () => runTtsTest(false) }, '🔊 网页直接试听'),
                h('button', { style: btnStyle(true), disabled: saving || !ttsTestText.trim(), onClick: () => runTtsTest(true) }, '📱 发测试语音到主人 QQ')
              ),
              ttsTestInfo && h('div', { style: { fontSize: 12, color: theme.sub, marginTop: 8 } }, ttsTestInfo),
              ttsPreviewUrl && h('audio', { controls: true, autoPlay: true, src: ttsPreviewUrl, style: { width: '100%', marginTop: 10 } })
            )
          );
        }

        if (curSub === 'proactive') {
          return h('div', null,
            h('div', { style: cardStyle },
              h('strong', null, '💌 主动联系策略'),
              h('div', { style: { ...gridCols('1fr 1fr'), marginTop: 8 } },
                checkRow('启用主动联系引擎', 'proactiveEnabled'),
                checkRow('早安问候', 'morningEnabled'),
                checkRow('饭点分享', 'mealEnabled'),
                checkRow('重要日期与纪念日提醒', 'annivEnabled'),
                checkRow('未完话头跟进', 'followupEnabled'),
                checkRow('空闲主动搭话', 'idleChatEnabled'),
                checkRow('空闲自己逛贴吧学习', 'idleTiebaEnabled'),
                checkRow('逛到好玩的分享给主人', 'idleShareToOwner')
              ),
              h('div', { style: gridCols('1fr 1fr 1fr') },
                field('每日主动上限', h('input', { style: inputStyle, type: 'number', value: form.dailyLimit, onChange: e => patchForm('dailyLimit', e.target.value) })),
                field('最小间隔（分钟）', h('input', { style: inputStyle, type: 'number', value: form.minInterval, onChange: e => patchForm('minInterval', e.target.value) })),
                field('空闲判定（分钟）', h('input', { style: inputStyle, type: 'number', value: form.idleAfterMinutes, onChange: e => patchForm('idleAfterMinutes', e.target.value) }))
              ),
              h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
                h('button', { style: btnStyle(true), disabled: saving, onClick: saveSettings }, '💾 保存主动配置'),
                h('button', { style: btnStyle(false), disabled: saving, onClick: () => postApi('/proactive/test', {}, '立即评估主动联系') }, '⚡ 立即评估一次')
              )
            ),
            h('div', { style: cardStyle },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 } },
                h('strong', null, '🌤️ 天气、RSS 与网页感知'),
                h('button', { style: btnStyle(false), disabled: saving, onClick: () => postApi('/weather/refresh', {}, '刷新天气') }, '刷新天气')
              ),
              h('div', { style: { fontSize: 12.5, marginBottom: 10, color: theme.sub } },
                data?.weather ? `实况 ${data.weather.city}：${data.weather.text} ${data.weather.temp_c}°C（${data.weather.source}）` : '尚未拉取实况天气'
              ),
              h('div', { style: gridCols('1fr 1fr') },
                field('所在城市', h('input', { style: inputStyle, value: form.city, onChange: e => patchForm('city', e.target.value) })),
                field('天气源', h('select', { style: inputStyle, value: form.weatherProvider, onChange: e => patchForm('weatherProvider', e.target.value) },
                  h('option', { value: 'openmeteo' }, 'Open-Meteo（免 Key）'), h('option', { value: 'qweather' }, '和风天气 QWeather')
                )),
                field('RSS 地址', h('input', { style: inputStyle, value: form.newsRss, onChange: e => patchForm('newsRss', e.target.value) })),
                checkRow('允许安全读取公开网页（防 SSRF）', 'webFetchEnabled')
              ),
              h('button', { style: btnStyle(true), disabled: saving, onClick: saveSettings }, '💾 保存感知设置')
            ),
            h('div', { style: cardStyle },
              h('strong', null, '🕵️ 最近撤回与主动消息记录'),
              ...(data?.recalls || []).map(r => h('div', { key: r.id, style: { padding: '5px 0', borderBottom: '1px dashed ' + theme.border, fontSize: 12 } }, badge('撤回'), ' ', r.content_excerpt || '（非文本）')),
              ...(data?.proactive || []).slice(0, 6).map(p => h('div', { key: p.id, style: { padding: '5px 0', borderBottom: '1px dashed ' + theme.border, fontSize: 12 } }, badge(p.kind), ' ', badge(p.status), ' ', (p.sent_text || p.reason || '').slice(0, 100)))
            )
          );
        }

        // 默认 sub = chat：连接与人格
        return h('div', null,
          h('div', { style: cardStyle },
            h('strong', null, '🔌 OneBot v11 连接配置'),
            checkRow('启用 QQ 独立接管（OneBot v11）', 'obEnabled'),
            h('div', { style: gridCols('1fr 1fr') },
              field('连接模式', h('select', { style: inputStyle, value: form.obMode, onChange: e => patchForm('obMode', e.target.value) },
                h('option', { value: 'forward' }, '正向 WebSocket'), h('option', { value: 'reverse' }, '反向 WebSocket')
              )),
              form.obMode === 'forward'
                ? field('OneBot WS 地址', h('input', { style: inputStyle, value: form.obUrl, onChange: e => patchForm('obUrl', e.target.value) }))
                : field('反向端口', h('input', { style: inputStyle, value: form.obPort, onChange: e => patchForm('obPort', e.target.value) })),
              field('Access Token', h('input', { style: inputStyle, type: 'password', value: form.obToken, onChange: e => patchForm('obToken', e.target.value) })),
              field('主人 QQ 号', h('input', { style: inputStyle, value: form.ownerQq, onChange: e => patchForm('ownerQq', e.target.value) })),
              field('其他私聊白名单 QQ', h('input', { style: inputStyle, value: form.allowedQqs, onChange: e => patchForm('allowedQqs', e.target.value) })),
              field('聊天 Agent 模式预设', h('input', { style: inputStyle, value: form.agentPresetId, onChange: e => patchForm('agentPresetId', e.target.value) }))
            )
          ),
          h('div', { style: cardStyle },
            h('strong', null, '💬 聊天节奏与人格防稀释'),
            h('div', { style: { ...gridCols('1fr 1fr'), marginTop: 8 } },
              checkRow('连发消息防抖合并 (1.5s-4s)', 'debounceEnabled'),
              checkRow('智能分段发送（保护引号与代码块）', 'segEnabled'),
              checkRow('晚安收尾沉默', 'goodnightSilence'),
              checkRow('撤回立即沉默拦截', 'recallSilence'),
              checkRow('戳一戳走正常叫名字路线 + 回戳', 'pokeEnabled'),
              checkRow('🛡️ 纯净陪伴防稀释模式（仅留 3 个极轻工具）', 'pureCompanionTools'),
              checkRow('群聊公开话题单向衔接私聊', 'crossGroupToPrivate'),
              checkRow('启用每日穿搭 / 自动晚安日记 / 清晨梦境', 'outfitEnabled')
            ),
            h('div', { style: { ...gridCols('1fr 1fr'), marginTop: 8 } },
              field('分段对数间隔下限 (ms，自动映射 1x~4x)', h('input', { style: inputStyle, type: 'number', min: 0, max: 5000, step: 100, value: form.segmentGapMs, onChange: e => patchForm('segmentGapMs', e.target.value) }), '默认 1000ms → 1s~4s 对数曲线'),
              field('单次最多拆几条气泡', h('input', { style: inputStyle, type: 'number', min: 1, max: 8, value: form.segmentMaxParts, onChange: e => patchForm('segmentMaxParts', e.target.value) })),
              field('动态上下文上限（字数）', h('input', { style: inputStyle, type: 'number', min: 500, max: 2600, value: form.dynamicContextBudget, onChange: e => patchForm('dynamicContextBudget', e.target.value) })),
              field('出口替词规则（每行 原词=>替词）', h('textarea', { style: { ...inputStyle, minHeight: 50 }, value: form.replacementRulesText, onChange: e => patchForm('replacementRulesText', e.target.value) }))
            )
          ),
          h('div', { style: cardStyle },
            h('strong', null, `🎭 核心人格设定（当前 ${(form.persona || '').length} 字 · Prompt Cache 保护）`),
            h('textarea', { style: { ...inputStyle, minHeight: isMobile ? 200 : 260, lineHeight: 1.55, marginTop: 8, fontFamily: 'inherit' }, value: form.persona, onChange: e => patchForm('persona', e.target.value) }),
            h('div', { style: { marginTop: 10 } }, h('button', { style: btnStyle(true), disabled: saving, onClick: saveSettings }, '💾 保存 QQ 与人格配置'))
          )
        );
      };

      // ========== 模块 3：表情包库 ==========
      const renderStickers = () => {
        const packs = data?.sticker_packs || [];
        const totalAll = data?.sticker_total ?? (data?.stickers || []).length;
        const embeddedAll = packs.reduce((sum, p) => sum + Number(p.embedded || 0), 0);
        const embedPct = totalAll > 0 ? Math.round((embeddedAll / totalAll) * 100) : 0;

        if (curSub === 'upload') {
          return h('div', { style: cardStyle },
            h('strong', null, '⬆️ 手动上传新表情包（自动打 bge-m3 向量）'),
            h('div', { style: { ...gridCols('1fr 1fr'), marginTop: 10 } },
              field('选择图片 (PNG/JPG/GIF/WEBP, <=5MB)', h('input', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp', onChange: onPickStickerFile, style: inputStyle })),
              field('表情名称', h('input', { style: inputStyle, placeholder: '摸摸头 / 震惊鱼', value: stickerName, onChange: e => setStickerName(e.target.value) })),
              field('情绪分类', h('select', { style: inputStyle, value: stickerEmotion, onChange: e => setStickerEmotion(e.target.value) },
                ['开心', '傲娇', '委屈', '无语', '贴贴', '晚安', '震惊', '吃瓜', '吐槽', '通用'].map(em => h('option', { key: em, value: em }, em))
              )),
              field('标签（空格分隔）', h('input', { style: inputStyle, placeholder: '撒娇 贴贴 猫猫', value: stickerTags, onChange: e => setStickerTags(e.target.value) }))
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
          return h('div', { style: cardStyle },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 10 } },
              h('strong', null, `🖼️ 表情画廊（${displayTotal} 张${stickerGallery.mode === 'hybrid_vector' ? ' · 🧠 向量排序' : ''}）`),
              h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', width: isMobile ? '100%' : 'auto' } },
                h('select', {
                  style: { ...inputStyle, width: isMobile ? '100%' : 170 }, value: stickerPackFilter,
                  onChange: e => { setStickerPackFilter(e.target.value); loadStickerGallery({ packId: e.target.value, q: stickerFilter, page: 1 }); },
                }, h('option', { value: '' }, `全部包 (${totalAll})`), packs.map(p => h('option', { key: p.pack_id, value: p.pack_id }, `${p.pack_name} (${p.total})`))),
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
                  h('button', { style: { ...btnStyle(false), flex: 1, padding: '3px 6px', minHeight: 26, fontSize: 11 }, disabled: saving, onClick: () => postApi('/qq/custom-faces/add', { sticker_id: st.id }, '收藏到 QQ') }, '⭐ 存QQ'),
                  h('button', { style: { ...btnStyle(false, true), padding: '3px 8px', minHeight: 26, fontSize: 11 }, disabled: saving, onClick: async () => { await postApi('/stickers/delete', { id: st.id }, '删除 ' + st.name); if (stickerGallery.items !== null) loadStickerGallery({ page: curPage }); } }, '删')
                )
              ))
            ),
            stickerGallery.mode === 'browse' && totalPages > 1 && h('div', { style: { display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 10, marginTop: 12 } },
              h('button', { style: btnStyle(false), disabled: curPage <= 1 || stickerGallery.loading, onClick: () => loadStickerGallery({ page: curPage - 1 }) }, '上一页'),
              h('span', { style: { fontSize: 12, color: theme.sub } }, `第 ${curPage} / ${totalPages} 页`),
              h('button', { style: btnStyle(false), disabled: curPage >= totalPages || stickerGallery.loading, onClick: () => loadStickerGallery({ page: curPage + 1 }) }, '下一页')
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
              h('strong', null, `🎯 全渠道贴图策略：模型主动贴 → 未贴按概率兜底（共 ${totalAll} 张）`),
              badge(`bge-m3 向量 ${embeddedAll}/${totalAll} (${embedPct}%)`, embedPct >= 95 ? theme.ok : theme.warn)
            ),
            progressBar(embedPct, embedPct >= 95 ? theme.ok : theme.accent),
            h('div', { style: { fontSize: 12, color: theme.sub, margin: '8px 0 10px' } },
              'QQ 私聊、QQ 群聊、贴吧回帖统一走双层路线：先允许模型自己挑表情贴；若本轮模型没贴，则按下方设定概率用 bge-m3 向量自动兜底挑最贴切的图发出（0 额外大模型 Token）。'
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
              checkRow('启用 bge-m3 向量语义检索 (wb-proxy)', 'stickerEmbeddingEnabled')
            ),
            h('div', { style: gridCols('1fr 1fr 1fr') },
              field(`QQ 私聊兜底发图概率：${Math.round(Number(form.stickerPrivProb) * 100)}%`, h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: form.stickerPrivProb, onChange: e => patchForm('stickerPrivProb', Number(e.target.value)), style: { width: '100%', marginTop: 6 } })),
              field(`QQ 群聊兜底发图概率：${Math.round(Number(form.stickerGroupProb) * 100)}%`, h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: form.stickerGroupProb, onChange: e => patchForm('stickerGroupProb', Number(e.target.value)), style: { width: '100%', marginTop: 6 } })),
              field(`贴吧回帖兜底配图概率：${Math.round(Number(form.tiebaImageProb) * 100)}%`, h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: form.tiebaImageProb, onChange: e => patchForm('tiebaImageProb', Number(e.target.value)), style: { width: '100%', marginTop: 6 } }))
            ),
            h('div', { style: gridCols('1fr 1fr 1fr') },
              field(`语义最低匹配度：${Math.round(Number(form.stickerMinScore) * 100)}%`, h('input', { type: 'range', min: 0.15, max: 0.75, step: 0.02, value: form.stickerMinScore, onChange: e => patchForm('stickerMinScore', Number(e.target.value)), style: { width: '100%', marginTop: 6 } })),
              field('QQ 连发冷却（秒）', h('input', { style: inputStyle, type: 'number', min: 0, max: 300, value: form.stickerCooldown, onChange: e => patchForm('stickerCooldown', e.target.value) })),
              field('向量接口地址', h('input', { style: inputStyle, value: form.stickerEmbeddingBase, onChange: e => patchForm('stickerEmbeddingBase', e.target.value) }))
            ),
            h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
              h('button', { style: btnStyle(true), disabled: saving, onClick: saveSettings }, '💾 保存全部贴图策略'),
              h('button', { style: btnStyle(false), disabled: saving, onClick: () => postApi('/stickers/rebuild-embeddings', {}, '补全缺失 bge-m3 向量') }, '⚡ 补全向量'),
              h('button', { style: btnStyle(false), disabled: saving, onClick: () => postApi('/qq/custom-faces/sync', { count: 30 }, '同步 QQ 收藏表情') }, '📥 同步 QQ 收藏')
            )
          )
        );
      };

      // ========== 模块 4：贴吧中心 ==========
      const renderTieba = () => {
        if (curSub === 'test') {
          return h('div', null,
            h('div', { style: cardStyle },
              h('strong', null, '🧪 双轨手动触发测试（严格遵循白名单 · 支持带表情包回帖）'),
              h('div', { style: { ...gridCols('1fr auto auto auto'), marginTop: 10, alignItems: 'end' } },
                field('指定贴吧（留空自动从白名单挑）', h('input', { style: inputStyle, placeholder: '如：大肥鱼', value: tiebaTestBar, onChange: e => setTiebaTestBar(e.target.value) })),
                h('button', { style: { ...btnStyle(false), marginBottom: 10 }, disabled: saving, onClick: async () => { const r = await postApi('/idle/tieba-interact', { bar: tiebaTestBar.trim(), mode: 'dry', action: 'reply' }, '轨道B 轻量回帖预览'); if (r?.result) setTiebaLastResult(JSON.stringify(r.result, null, 2)); } }, '💬 轻量回帖预览 (dry)'),
                h('button', { style: { ...btnStyle(true), marginBottom: 10 }, disabled: saving, onClick: async () => { const r = await postApi('/idle/tieba-interact', { bar: tiebaTestBar.trim(), mode: 'go', action: 'reply' }, '轨道B 真实回帖'); if (r?.result) setTiebaLastResult(JSON.stringify(r.result, null, 2)); } }, '🚀 轻量真实回帖 (go)'),
                h('button', { style: { ...btnStyle(false), marginBottom: 10 }, disabled: saving, onClick: async () => { const r = await postApi('/idle/tieba', { bar: tiebaTestBar.trim(), share: false }, '轨道A 读帖学习'); if (r?.result) setTiebaLastResult(JSON.stringify(r.result, null, 2)); } }, '📖 读帖学习一轮')
              )
            ),
            h('div', { style: cardStyle },
              h('strong', null, '🎯 定向发帖 / 带图回帖调试'),
              h('div', { style: { ...gridCols('1fr 1fr 1fr'), marginTop: 8 } },
                field('操作', h('select', { style: inputStyle, value: directKind, onChange: e => setDirectKind(e.target.value) }, h('option', { value: 'reply' }, '回帖'), h('option', { value: 'post' }, '发新主题'))),
                field('模式', h('select', { style: inputStyle, value: directMode, onChange: e => setDirectMode(e.target.value) }, h('option', { value: 'dry' }, '预览 (dry)'), h('option', { value: 'go' }, '真实发出 (go)'))),
                field('目标贴吧名', h('input', { style: inputStyle, value: directBar, onChange: e => setDirectBar(e.target.value) }))
              ),
              directKind === 'reply'
                ? h('div', { style: gridCols('1fr 1fr') },
                    field('目标帖子 ID', h('input', { style: inputStyle, placeholder: '数字 tid', value: directTid, onChange: e => setDirectTid(e.target.value) })),
                    field('附带表情包语义词（可选）', h('input', { style: inputStyle, placeholder: '如：吃瓜 / 害羞 / 摸鱼（留空纯文字）', value: directStickerQ, onChange: e => setDirectStickerQ(e.target.value) }))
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

        if (curSub === 'audit') {
          const tiebaLinkOf = (row) => {
            let d = {}, r = {};
            try { if (row.detail_json) d = JSON.parse(row.detail_json); } catch {}
            try { if (row.receipt_json) r = JSON.parse(row.receipt_json); } catch {}
            const tid = String(row.thread_id || d.thread_id || r.thread_id || d.receipt?.thread_id || '').trim();
            const pid = String(row.post_id || d.post_id || r.post_id || d.receipt?.post_id || '').trim();
            const bar = String(row.bar || d.bar || '').trim();
            if (/^\d+$/.test(tid)) {
              const href = /^\d+$/.test(pid) ? `https://tieba.baidu.com/p/${tid}?pid=${pid}#${pid}` : `https://tieba.baidu.com/p/${tid}`;
              return { href, label: /^\d+$/.test(pid) ? '🔗 直达楼层' : '🔗 直达帖子' };
            }
            if (bar) {
              return { href: `https://tieba.baidu.com/f?kw=${encodeURIComponent(bar)}`, label: `🔗 去${bar}吧` };
            }
            return null;
          };
          const linkEl = (link) => link && h('a', {
            href: link.href, target: '_blank', rel: 'noopener noreferrer',
            style: { display: 'inline-flex', alignItems: 'center', padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 500, color: theme.accent, background: theme.soft, border: '1px solid ' + theme.border, textDecoration: 'none', whiteSpace: 'nowrap' },
          }, link.label);

          return h('div', null,
            h('div', { style: cardStyle },
              h('strong', null, '📮 贴吧 Outbox 发件审计'),
              ...(data?.tieba_outbox || []).slice(0, 15).map(o => {
                const link = tiebaLinkOf(o);
                return h('div', { key: o.id, style: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 6, padding: '8px 0', borderBottom: '1px dashed ' + theme.border, fontSize: 12 } },
                  h('div', { style: { flex: 1, minWidth: 180, lineHeight: 1.5 } },
                    badge(o.kind || o.action || 'reply'), ' ',
                    badge(o.status, o.status === 'confirmed' ? theme.ok : theme.warn), ' ',
                    h('span', { style: { color: theme.sub, fontSize: 11 } }, fmtTime(o.created_at)), ' ',
                    `${o.bar}吧 · ${(o.body || o.title || '').slice(0, 100)}`
                  ),
                  linkEl(link)
                );
              }),
              !(data?.tieba_outbox || []).length && h('div', { style: { fontSize: 12, color: theme.sub, marginTop: 6 } }, '暂无发件记录。')
            ),
            h('div', { style: cardStyle },
              h('strong', null, '🐾 最近贴吧活动与互动记录'),
              ...(data?.idle_activities || []).slice(0, 15).map(a => {
                const link = tiebaLinkOf(a);
                return h('div', { key: a.id, style: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 6, padding: '8px 0', borderBottom: '1px dashed ' + theme.border, fontSize: 12 } },
                  h('div', { style: { flex: 1, minWidth: 180, lineHeight: 1.5 } },
                    badge(a.kind || 'idle'), ' ',
                    h('span', { style: { color: theme.sub, fontSize: 11 } }, fmtTime(a.created_at)), ' ',
                    a.summary
                  ),
                  linkEl(link)
                );
              }),
              !(data?.idle_activities || []).length && h('div', { style: { fontSize: 12, color: theme.sub, marginTop: 6 } }, '暂无贴吧活动记录。')
            )
          );
        }

        // 默认 sub = config：账号与白名单
        const allBars = parseTiebaList();
        return h('div', null,
          h('div', { style: cardStyle },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 } },
              h('strong', null, '🐾 贴吧账号与 Cookie 核验'),
              badge(tb.logged_in ? `已登录：${tb.user_name || tb.name || tb.uid}` : (tb.configured ? '已存 Cookie' : '未配置'), tb.logged_in ? theme.ok : theme.warn)
            ),
            field('粘贴完整浏览器 Cookie（0600 本机加密保存，不回显）', h('textarea', { style: { ...inputStyle, minHeight: 58, fontFamily: 'monospace', fontSize: 11.5 }, placeholder: 'BDUSS=...; STOKEN=...', value: tiebaCookieInput, onChange: e => setTiebaCookieInput(e.target.value) })),
            h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
              h('button', { style: btnStyle(true), disabled: saving || !tiebaCookieInput.trim(), onClick: async () => { const r = await postApi('/tieba/cookie', { cookie: tiebaCookieInput.trim() }, '保存并核验 Cookie'); if (r?.ok) setTiebaCookieInput(''); } }, '保存并核验'),
              h('button', { style: btnStyle(false), disabled: saving, onClick: () => postApi('/tieba/verify', {}, '复核登录态') }, '重新核验'),
              h('button', { style: btnStyle(false), disabled: saving, onClick: () => postApi('/tieba/sign', {}, '今日签到') }, '一键签到'),
              h('button', { style: btnStyle(false), disabled: saving, onClick: () => postApi('/tieba/inbox', {}, '检查收件箱') }, '检查收件箱'),
              tb.backoff_until > Date.now() && h('button', { style: btnStyle(false, true), disabled: saving, onClick: () => postApi('/tieba/clear-backoff', {}, '清除风控冷却') }, '清除冷却')
            )
          ),
          h('div', { style: cardStyle },
            h('strong', null, '🛡️ 白名单矩阵与双轨节奏（零绕过）'),
            field('常逛贴吧清单（逗号分隔，不用写“吧”字）', h('input', { style: inputStyle, value: form.tiebaBars, onChange: e => patchForm('tiebaBars', e.target.value) })),
            h('div', { style: { overflowX: 'auto', marginBottom: 10 } },
              h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: 12.5 } },
                h('thead', null, h('tr', { style: { borderBottom: '1px solid ' + theme.border, color: theme.sub } },
                  h('th', { style: { textAlign: 'left', padding: '6px 4px' } }, '贴吧名'),
                  h('th', { style: { padding: '6px 4px' } }, '准回帖'),
                  h('th', { style: { padding: '6px 4px' } }, '准发主题'),
                  h('th', { style: { padding: '6px 4px' } }, '准学吧风')
                )),
                h('tbody', null, allBars.map(bar => h('tr', { key: bar, style: { borderBottom: '1px dashed ' + theme.border } },
                  h('td', { style: { padding: '7px 4px', fontWeight: 500 } }, bar + '吧'),
                  h('td', { style: { textAlign: 'center' } }, h('input', { type: 'checkbox', checked: form.tiebaReplyBars.includes(bar), onChange: () => toggleBarIn('tiebaReplyBars', bar) })),
                  h('td', { style: { textAlign: 'center' } }, h('input', { type: 'checkbox', checked: form.tiebaPostBars.includes(bar), onChange: () => toggleBarIn('tiebaPostBars', bar) })),
                  h('td', { style: { textAlign: 'center' } }, h('input', { type: 'checkbox', checked: form.tiebaLearnBars.includes(bar), onChange: () => toggleBarIn('tiebaLearnBars', bar) }))
                )))
              )
            ),
            h('div', { style: gridCols('1fr 1fr') },
              checkRow('启用贴吧总开关', 'tiebaEnabled'),
              checkRow('允许文字回帖（限准回白名单）', 'tiebaPermReply'),
              checkRow('🖼️ 允许主楼层带表情包/图片回帖', 'tiebaPermImageReply'),
              checkRow('允许楼中楼回复', 'tiebaPermSubReply'),
              checkRow('允许发新主题帖（限准发白名单）', 'tiebaPermPost'),
              checkRow('允许每日签到', 'tiebaPermSign'),
              checkRow('允许收件箱自动接茬回复', 'tiebaPermInbox'),
              checkRow('允许采集吧氛围样本', 'tiebaPermLearn')
            ),
            h('div', { style: gridCols('1fr 1fr 1fr') },
              field('轨道A · 读帖学习间隔（分）', h('input', { style: inputStyle, type: 'number', min: 10, max: 240, value: form.tiebaBrowseInterval, onChange: e => patchForm('tiebaBrowseInterval', e.target.value) })),
              field('轨道B · 白名单互动间隔（分）', h('input', { style: inputStyle, type: 'number', min: 5, max: 240, value: form.tiebaInteractInterval, onChange: e => patchForm('tiebaInteractInterval', e.target.value) })),
              field(`回帖兜底配图概率：${Math.round(Number(form.tiebaImageProb) * 100)}%`, h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: form.tiebaImageProb, onChange: e => patchForm('tiebaImageProb', Number(e.target.value)), style: { width: '100%', marginTop: 8 } })),
              field('主动发帖冷却（小时）', h('input', { style: inputStyle, type: 'number', min: 2, max: 72, value: form.tiebaPostCooldownHours, onChange: e => patchForm('tiebaPostCooldownHours', e.target.value) })),
              field('每小时写上限', h('input', { style: inputStyle, type: 'number', value: form.tiebaHourlyLimit, onChange: e => patchForm('tiebaHourlyLimit', e.target.value) })),
              field('写入最小冷却（秒）', h('input', { style: inputStyle, type: 'number', value: form.tiebaMinInterval, onChange: e => patchForm('tiebaMinInterval', e.target.value) }))
            ),
            h('button', { style: btnStyle(true), disabled: saving, onClick: saveSettings }, '💾 保存贴吧配置')
          )
        );
      };

      // ========== 模块 5：记忆与学习 ==========
      const renderBrain = () => {
        if (curSub === 'learning') {
          return h('div', null,
            h('div', { style: cardStyle },
              h('strong', null, '🎓 表达学习策略与教学'),
              checkRow('自动采纳高质量新表达（否则进待审池）', 'autoAdoptLearning'),
              h('div', { style: { ...gridCols('1fr 1fr'), marginTop: 8 } },
                field('适用情境', h('input', { style: inputStyle, placeholder: '吐槽太离谱了', value: newLearnSit, onChange: e => setNewLearnSit(e.target.value) })),
                field('说法 / 梗', h('input', { style: inputStyle, placeholder: '何意味', value: newLearnLabel, onChange: e => setNewLearnLabel(e.target.value) })),
                field('含义说明', h('input', { style: inputStyle, value: newLearnMeaning, onChange: e => setNewLearnMeaning(e.target.value) })),
                field('避用情境', h('input', { style: inputStyle, value: newLearnAvoid, onChange: e => setNewLearnAvoid(e.target.value) }))
              ),
              h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
                h('button', { style: btnStyle(true), disabled: saving || !newLearnLabel.trim(), onClick: async () => { await postApi('/learning', { situation: newLearnSit.trim(), label: newLearnLabel.trim(), meaning: newLearnMeaning.trim(), avoid_in: newLearnAvoid.trim() }, '教一条新表达'); setNewLearnSit(''); setNewLearnLabel(''); setNewLearnMeaning(''); } }, '加入表达库'),
                h('button', { style: btnStyle(false), disabled: saving, onClick: saveSettings }, '💾 保存学习策略')
              )
            ),
            h('div', { style: cardStyle },
              h('strong', null, `📚 表达规则列表（${(data?.learning_cards || []).length} 条）`),
              ...(data?.learning_cards || []).map(c => h('div', { key: c.id, style: { padding: '8px 0', borderBottom: '1px dashed ' + theme.border, fontSize: 12.5 } },
                h('div', { style: { display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6, alignItems: 'center' } },
                  h('div', null, badge(c.status, c.status === 'active' ? theme.ok : theme.warn), ' ', h('strong', null, `「${c.label}」`), c.situation && h('span', { style: { color: theme.sub } }, ` · ${c.situation}`)),
                  h('div', { style: { display: 'flex', gap: 6 } },
                    c.status !== 'active' && h('button', { style: btnStyle(false), disabled: saving, onClick: () => postApi('/learning', { operation: 'status', id: c.id, status: 'active' }, '采纳') }, '采纳'),
                    h('button', { style: btnStyle(false), disabled: saving, onClick: () => postApi('/learning', { operation: 'negative', id: c.id }, '冷却') }, '冷却'),
                    h('button', { style: btnStyle(false, true), disabled: saving, onClick: () => postApi('/learning', { operation: 'delete', id: c.id }, '删除') }, '删')
                  )
                ),
                c.meaning && h('div', { style: { color: theme.sub, fontSize: 12, marginTop: 3 } }, c.meaning)
              ))
            )
          );
        }

        if (curSub === 'diary') {
          return h('div', { style: cardStyle },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 } },
              h('strong', null, '📖 日记与清晨梦境（每天 1 篇正式晚安日记）'),
              h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
                h('button', { style: btnStyle(false), disabled: saving, onClick: () => postApi('/diaries/auto', { kind: 'diary' }, '生成今日晚安日记') }, '🌙 写今日日记'),
                h('button', { style: btnStyle(false), disabled: saving, onClick: () => postApi('/diaries/auto', { kind: 'dream' }, '生成清晨梦境') }, '☁️ 记清晨梦境')
              )
            ),
            h('div', { style: { ...gridCols('120px 1fr auto'), marginTop: 10, marginBottom: 10 } },
              h('select', { style: inputStyle, value: newDiaryKind, onChange: e => setNewDiaryKind(e.target.value) }, h('option', { value: 'diary' }, '日记'), h('option', { value: 'dream' }, '梦境'), h('option', { value: 'creation' }, '创作')),
              h('input', { style: inputStyle, placeholder: '手动记录一段日记或梦境...', value: newDiaryText, onChange: e => setNewDiaryText(e.target.value) }),
              h('button', { style: btnStyle(true), disabled: saving || !newDiaryText.trim(), onClick: async () => { await postApi('/diaries', { kind: newDiaryKind, content: newDiaryText.trim() }, '写入日记'); setNewDiaryText(''); } }, '写入')
            ),
            ...(data?.diaries || []).map(d => h('div', { key: d.id, style: { padding: '8px 0', borderBottom: '1px dashed ' + theme.border, fontSize: 12.5, lineHeight: 1.55 } },
              badge(d.kind), ' ', h('span', { style: { color: theme.sub, fontSize: 11.5 } }, d.date), d.title ? ` · ${d.title}` : '',
              h('div', { style: { marginTop: 4 } }, d.content)
            ))
          );
        }

        // 默认 sub = memory
        const memKinds = [
          { key: 'all', label: '全部', color: theme.accent },
          { key: 'tieba', label: '🐾 贴吧见闻与回帖', color: theme.accent2 },
          { key: 'fact', label: '💡 事实', color: theme.accent },
          { key: 'experience', label: '🌿 经历', color: theme.ok },
          { key: 'preference', label: '💗 偏好与约定', color: theme.warn },
          { key: 'milestone', label: '🏆 里程碑', color: theme.warn },
        ];
        const kindMetaMap = Object.fromEntries(memKinds.map(k => [k.key, k]));
        const fallbackAllMems = data?.memories || [];
        const memCounts = memPageState.counts || data?.memory_counts || {
          total: fallbackAllMems.length,
          tieba: fallbackAllMems.filter(m => m.kind === 'tieba').length,
          fact: fallbackAllMems.filter(m => !m.kind || m.kind === 'fact').length,
          experience: fallbackAllMems.filter(m => m.kind === 'experience').length,
          preference: fallbackAllMems.filter(m => m.kind === 'preference').length,
          milestone: fallbackAllMems.filter(m => m.kind === 'milestone').length,
        };
        const usingServerPage = Array.isArray(memPageState.items);
        const fallbackFiltered = memKindFilter === 'all' ? fallbackAllMems : fallbackAllMems.filter(m => (m.kind || 'fact') === memKindFilter);
        const visibleMems = usingServerPage ? memPageState.items : fallbackFiltered.slice(0, memPageSize);
        const curMemPage = usingServerPage ? memPageState.page : 1;
        const totalMemCount = usingServerPage ? memPageState.total : fallbackFiltered.length;
        const totalMemPages = usingServerPage ? Math.max(1, memPageState.totalPages) : Math.max(1, Math.ceil(fallbackFiltered.length / memPageSize));
        const tiebaMemLink = (src) => {
          const s = String(src || '');
          const tidM = /tid:(\d+)/.exec(s);
          if (!tidM) return '';
          const pidM = /pid:(\d+)/.exec(s);
          return pidM ? `https://tieba.baidu.com/p/${tidM[1]}?pid=${pidM[1]}#${pidM[1]}` : `https://tieba.baidu.com/p/${tidM[1]}`;
        };

        return h('div', null,
          h('div', { style: cardStyle },
            h('strong', null, '💎 常驻核心记忆（永不淡忘 · 仅私聊生效 · 仅存主人稳定核心事实与长期底线）'),
            ...(data?.core_memory || []).map(c => h('div', { key: c.id, style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: '7px 0', borderBottom: '1px dashed ' + theme.border, fontSize: 13 } },
              h('div', { style: { minWidth: 0 } }, h('strong', null, c.label + '：'), c.content),
              h('button', { style: btnStyle(false, true), disabled: saving, onClick: () => postApi('/core-memory', { operation: 'delete', id: c.id }, '删除核心记忆') }, '删')
            )),
            !(data?.core_memory || []).length && h('div', { style: { fontSize: 12, color: theme.sub, padding: '8px 0' } }, '暂无常驻核心记忆（可手动添加主人的重要称呼、偏好、忌口或长期底线）'),
            h('div', { style: { ...gridCols('1fr 2fr auto'), marginTop: 10 } },
              h('input', { style: inputStyle, placeholder: '标签（如 称呼 / 忌口 / 底线）', value: newCoreLabel, onChange: e => setNewCoreLabel(e.target.value) }),
              h('input', { style: inputStyle, placeholder: '核心记忆内容', value: newCoreContent, onChange: e => setNewCoreContent(e.target.value) }),
              h('button', { style: btnStyle(true), disabled: saving || !newCoreLabel.trim() || !newCoreContent.trim(), onClick: async () => { await postApi('/core-memory', { label: newCoreLabel.trim(), content: newCoreContent.trim() }, '添加核心记忆'); setNewCoreLabel(''); setNewCoreContent(''); } }, '保存')
            )
          ),
          h('div', { style: cardStyle },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 } },
              h('strong', null, '🧠 长期记忆库（按类别归档 · BM25 + 人物权重衰减）'),
              h('button', { style: btnStyle(false), disabled: saving, onClick: async () => { await postApi('/memories/consolidate', {}, '手动执行记忆总结'); loadMemoriesPage({ page: 1 }); } }, '✨ 立即总结最近对话')
            ),
            h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 } },
              ...memKinds.map(k => {
                const cnt = k.key === 'all' ? (memCounts.total ?? fallbackAllMems.length) : (memCounts[k.key] ?? 0);
                const active = memKindFilter === k.key;
                return h('button', {
                  key: k.key,
                  onClick: () => setMemKindFilter(k.key),
                  style: {
                    padding: '4px 10px',
                    borderRadius: 999,
                    border: '1px solid ' + (active ? k.color : theme.border),
                    background: active ? k.color : 'transparent',
                    color: active ? '#fff' : theme.text,
                    fontSize: 12,
                    fontWeight: active ? 700 : 500,
                    cursor: 'pointer',
                  }
                }, `${k.label} (${cnt})`);
              })
            ),
            h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 } },
              h('input', {
                style: { ...inputStyle, flex: 1, minWidth: 160 },
                placeholder: '🔍 搜索记忆关键词（回车搜索）...',
                value: memSearch,
                onChange: e => setMemSearch(e.target.value),
                onKeyDown: e => { if (e.key === 'Enter') loadMemoriesPage({ q: memSearch, page: 1 }); },
              }),
              h('button', { style: btnStyle(false), disabled: memPageState.loading, onClick: () => loadMemoriesPage({ q: memSearch, page: 1 }) }, '搜索'),
              memSearch && h('button', { style: btnStyle(false), disabled: memPageState.loading, onClick: () => { setMemSearch(''); loadMemoriesPage({ q: '', page: 1 }); } }, '清空'),
              h('select', { style: { ...inputStyle, width: 105, flex: 'none' }, value: String(memPageSize), onChange: e => setMemPageSize(Number(e.target.value) || 12) },
                h('option', { value: '12' }, '12 条/页'),
                h('option', { value: '20' }, '20 条/页'),
                h('option', { value: '50' }, '50 条/页')
              )
            ),
            h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10, paddingTop: 8, borderTop: '1px dashed ' + theme.border } },
              h('select', { style: { ...inputStyle, width: 125, flex: 'none' }, value: newMemKind, onChange: e => setNewMemKind(e.target.value) },
                h('option', { value: 'fact' }, '💡 事实'),
                h('option', { value: 'experience' }, '🌿 经历'),
                h('option', { value: 'preference' }, '💗 偏好'),
                h('option', { value: 'milestone' }, '🏆 里程碑'),
                h('option', { value: 'tieba' }, '🐾 贴吧')
              ),
              h('input', { style: { ...inputStyle, flex: 1, minWidth: 160 }, placeholder: '手动记一条重要事实/经历/贴吧记忆...', value: newMemText, onChange: e => setNewMemText(e.target.value) }),
              h('label', { style: { fontSize: 12, display: 'flex', alignItems: 'center', gap: 4 } }, h('input', { type: 'checkbox', checked: newMemImprint, onChange: e => setNewMemImprint(e.target.checked) }), '★ 烙印'),
              h('button', { style: btnStyle(true), disabled: saving || !newMemText.trim(), onClick: async () => { await postApi('/memories', { content: newMemText.trim(), kind: newMemKind, imprint: newMemImprint }, '新增记忆'); setNewMemText(''); setNewMemImprint(false); loadMemoriesPage({ page: 1 }); } }, '记住')
            ),
            memPageState.loading && h('div', { style: { fontSize: 12, color: theme.sub, padding: '6px 0' } }, '正在翻页加载记忆...'),
            ...visibleMems.map(m => {
              const km = kindMetaMap[m.kind || 'fact'] || kindMetaMap.fact;
              const href = m.kind === 'tieba' ? tiebaMemLink(m.source_quote) : '';
              return h('div', { key: m.id, style: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8, padding: '8px 0', borderBottom: '1px dashed ' + theme.border, fontSize: 12.5, opacity: m.status === 'forgotten' ? 0.55 : 1 } },
                h('div', { style: { minWidth: 0, flex: 1, lineHeight: 1.5 } },
                  m.imprint ? '★ ' : '',
                  badge(km.label, km.color), ' ',
                  m.status === 'forgotten' && badge('已淡忘', theme.sub), ' ',
                  h('span', null, m.content),
                  href && h('a', { href, target: '_blank', rel: 'noreferrer', style: { marginLeft: 8, color: theme.accent2, textDecoration: 'none', fontWeight: 600, fontSize: 12, whiteSpace: 'nowrap' } }, /pid:\d+/.test(String(m.source_quote || '')) ? '🔗 直达楼层 ↗' : '🔗 看原帖 ↗'),
                  m.created_at && h('span', { style: { marginLeft: 8, color: theme.sub, fontSize: 11 } }, fmtTime(m.created_at))
                ),
                h('button', { style: { ...btnStyle(false), flexShrink: 0 }, disabled: saving, onClick: async () => { await postApi('/memories/status', { id: m.id, status: m.status === 'forgotten' ? 'active' : 'forgotten' }, m.status === 'forgotten' ? '找回记忆' : '放轻记忆'); loadMemoriesPage({ page: curMemPage }); } }, m.status === 'forgotten' ? '找回' : '放轻')
              );
            }),
            !visibleMems.length && !memPageState.loading && h('div', { style: { fontSize: 12, color: theme.sub, padding: '10px 0' } }, '这个分类/条件下暂时还没有记忆哦～'),
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginTop: 12, paddingTop: 10, borderTop: '1px solid ' + theme.border } },
              h('span', { style: { fontSize: 12, color: theme.sub } }, `第 ${curMemPage} / ${totalMemPages} 页 · 共 ${totalMemCount} 条`),
              h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
                h('button', { style: btnStyle(false), disabled: memPageState.loading || curMemPage <= 1, onClick: () => loadMemoriesPage({ page: 1 }) }, '首页'),
                h('button', { style: btnStyle(false), disabled: memPageState.loading || curMemPage <= 1, onClick: () => loadMemoriesPage({ page: curMemPage - 1 }) }, '上一页'),
                h('button', { style: btnStyle(false), disabled: memPageState.loading || curMemPage >= totalMemPages, onClick: () => loadMemoriesPage({ page: curMemPage + 1 }) }, '下一页'),
                h('button', { style: btnStyle(false), disabled: memPageState.loading || curMemPage >= totalMemPages, onClick: () => loadMemoriesPage({ page: totalMemPages }) }, '末页')
              )
            )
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
              h('strong', null, '🧹 上下文压缩（干净摘要）'),
              badge(comp.engine === 'dafeiyu-clean-summary' ? '大肥鱼独立摘要器' : '未连接', theme.accent)
            ),
            h('div', { style: { fontSize: 12, color: theme.sub, lineHeight: 1.65, marginBottom: 10 } },
              '大肥鱼会话用独立的后台摘要器压缩旧历史：不带小鲸鱼人格、不复述旧工具、只输出客观交接摘要；其它 chat 会话仍走 DSH 原生压缩。自动压缩在每条消息发出前检查。'
            ),
            checkRow('启用自动上下文压缩', 'compEnabled', '超过触发阈值时，下一条消息前先压一次旧历史，再正常回复'),
            h('div', { style: gridCols('1fr 1fr 1fr') },
              field('触发阈值（%）', h('input', {
                style: inputStyle, type: 'number', min: 3, max: 80, step: 1,
                value: form.compThresholdPct,
                onChange: e => patchForm('compThresholdPct', e.target.value),
              }), '模型窗口百分比，1M 窗口下 12% ≈ 12 万 tokens'),
              field('保留最近（tokens）', h('input', {
                style: inputStyle, type: 'number', min: 1000, max: 120000, step: 1000,
                value: form.compRetainTokens,
                onChange: e => patchForm('compRetainTokens', e.target.value),
              }), '压完保留最近这么多上下文原文'),
              field('摘要上限（tokens）', h('input', {
                style: inputStyle, type: 'number', min: 500, max: 16384, step: 500,
                value: form.compMaxTokens,
                onChange: e => patchForm('compMaxTokens', e.target.value),
              }), '交接摘要最多输出多少 tokens')
            ),
            h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 4 } },
              h('button', { style: btnStyle(true), disabled: saving, onClick: saveCompaction }, '💾 保存压缩设置'),
              h('span', { style: { fontSize: 11.5, color: theme.sub } },
                `当前：${form.compEnabled ? '自动开' : '自动关'} · 阈值 ${Math.round((Number(form.compThresholdPct) || 12) * 100) / 100}% · 保留 ${fmt(form.compRetainTokens)} · 摘要 ≤ ${fmt(form.compMaxTokens)}`
              )
            )
          ),
          h('div', { style: { marginTop: 12 } },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 4 } },
              h('strong', null, '📉 存活会话的上下文状态'),
              h('button', { style: btnStyle(false), disabled: saving, onClick: () => load() }, '↻ 刷新')
            ),
            !sessions.length && h('div', { style: { ...cardStyle, fontSize: 12.5, color: theme.sub } },
              '暂时没有存活的大肥鱼会话。先在 QQ 发一条消息把它唤醒，再回来查看和手动压缩。'
            ),
            sessions.map(s => {
              const themeColor = s.tokens >= s.threshold_tokens ? theme.danger : (s.percent >= (s.threshold_percent || 12) * 0.75 ? theme.warn : theme.ok);
              return h('div', { key: s.session_id, style: { ...cardStyle, marginBottom: 10 } },
                h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 } },
                  h('strong', null, `${s.kind === 'group' ? '👥 群聊' : '💬 私聊'} · ${s.session_id}`),
                  h('button', { style: btnStyle(true), disabled: saving, onClick: () => postApi('/compaction/compact', { session_id: s.session_id }, '立即压缩上下文') }, '⚡ 立即压缩')
                ),
                h('div', { style: { display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 12.5, marginBottom: 6 } },
                  h('span', null, `当前 ${fmt(s.tokens)} tokens`),
                  h('span', { style: { color: theme.sub } }, `阈值 ${fmt(s.threshold_tokens)}（${s.threshold_percent}%）`),
                  h('span', { style: { color: theme.sub } }, `窗口 ${fmt(s.context_window)}（${s.percent}%）`),
                  h('span', { style: { color: theme.sub } }, `已压缩 ${s.compactions || 0} 次`),
                  s.last_at ? h('span', { style: { color: theme.sub } }, `上次 ${new Date(s.last_at).toLocaleString('zh-CN')}`) : null
                ),
                progressBar(Math.min(100, s.percent), themeColor),
                s.last_error ? h('div', { style: { marginTop: 6, fontSize: 12, color: theme.danger } }, `上次压缩报错：${s.last_error}`) : null,
                s.last_summary ? h('div', {
                  style: { marginTop: 8, padding: '8px 10px', borderRadius: 8, background: theme.bg, border: '1px solid ' + theme.border, fontSize: 12, color: theme.sub, whiteSpace: 'pre-wrap', lineHeight: 1.55, maxHeight: 130, overflowY: 'auto' },
                }, `上次摘要：${s.last_summary}`) : null,
                h('div', { style: { marginTop: 6, fontSize: 11.5, color: theme.sub } },
                  '“立即压缩”会压到底（尽量省上下文，只保留最后一条 + 摘要）；日常让它按阈值自动压即可，自动压缩会保留上面设置的最近 tokens。'
                )
              );
            })
          )
        );
      };

      const renderSystem = () => {
        if (curSub === 'context') return renderCompactionPanel();
        if (curSub === 'backup') {
          return h('div', { style: cardStyle },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 } },
              h('strong', null, '💾 SQLite 数据库自动与手动备份'),
              h('button', { style: btnStyle(true), disabled: saving, onClick: () => postApi('/backup/create', {}, '创建数据库备份') }, '立即备份')
            ),
            checkRow('启用每日自动备份（自动保留最近 10 份）', 'backupAutoEnabled'),
            h('div', { style: { marginBottom: 10 } }, h('button', { style: btnStyle(false), disabled: saving, onClick: saveSettings }, '💾 保存备份开关')),
            ...(data?.backups || []).map(b => h('div', { key: b.filename, style: { display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px dashed ' + theme.border, fontSize: 12 } },
              h('span', { style: { fontFamily: 'monospace' } }, b.filename),
              h('span', { style: { color: theme.sub } }, Math.max(1, Math.round(b.size / 1024)) + ' KB')
            ))
          );
        }
        return h('div', { style: cardStyle },
          h('strong', null, '📊 最近模型回合诊断（TTFT / 总耗时 / Prompt Cache 命中率）'),
          h('div', { style: { overflowX: 'auto', marginTop: 10 } },
            h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: 12 } },
              h('thead', null, h('tr', { style: { borderBottom: '1px solid ' + theme.border, color: theme.sub, textAlign: 'left' } },
                h('th', { style: { padding: '6px 4px' } }, '会话'), h('th', { style: { padding: '6px 4px' } }, 'TTFT'), h('th', { style: { padding: '6px 4px' } }, '总耗时'), h('th', { style: { padding: '6px 4px' } }, '输入/输出'), h('th', { style: { padding: '6px 4px' } }, 'Cache')
              )),
              h('tbody', null, ...(data?.metrics || []).map(m => {
                const pct = m.input_tokens > 0 ? Math.round((m.cached_tokens / m.input_tokens) * 100) : 0;
                return h('tr', { key: m.id, style: { borderBottom: '1px dashed ' + theme.border } },
                  h('td', { style: { padding: '6px 4px', fontFamily: 'monospace' } }, (m.session_id || '').replace('dafeiyu-', '')),
                  h('td', { style: { padding: '6px 4px' } }, m.ttft_ms + 'ms'),
                  h('td', { style: { padding: '6px 4px' } }, m.total_ms + 'ms'),
                  h('td', { style: { padding: '6px 4px' } }, `${m.input_tokens}/${m.output_tokens}`),
                  h('td', { style: { padding: '6px 4px', color: pct >= 50 ? theme.ok : theme.sub } }, pct + '%')
                );
              }))
            )
          )
        );
      };

      const renderBody = () => {
        if (mod === 'home') return renderHome();
        if (mod === 'qq') return renderQq();
        if (mod === 'stickers') return renderStickers();
        if (mod === 'tieba') return renderTieba();
        if (mod === 'brain') return renderBrain();
        return renderSystem();
      };

      const curModule = MODULES.find(m => m.id === mod) || MODULES[0];
      const filteredSearch = SEARCH_ENTRIES.filter(it => {
        const q = searchQuery.trim().toLowerCase();
        return !q || it.keywords.toLowerCase().includes(q);
      });

      return h('div', {
        style: {
          background: theme.bg, color: theme.text, borderRadius: isMobile ? 0 : 16,
          border: isMobile ? 'none' : '1px solid ' + theme.border, overflow: 'hidden',
          minHeight: isMobile ? '100%' : 640, display: 'flex', flexDirection: 'column', boxSizing: 'border-box', width: '100%',
        },
      },
        // 顶部状态栏
        h('div', {
          style: {
            display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8,
            padding: isMobile ? '10px 12px' : '12px 18px', background: theme.panel, borderBottom: '1px solid ' + theme.border,
          },
        },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
            h('strong', { style: { fontSize: isMobile ? 15 : 16 } }, '🐟 大肥鱼的陪伴小屋'),
            badge(`${stageInfo.icon} ${stageInfo.label}`, life.sleep_stage === 'awake' ? theme.ok : theme.warn),
            badge(ob.connected ? 'QQ在线' : 'QQ未连', ob.connected ? theme.ok : theme.sub),
            !isMobile && badge(tb.logged_in ? `贴吧:${tb.name || '已登'}` : '贴吧未登', tb.logged_in ? theme.ok : theme.sub)
          ),
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 6 } },
            h('button', { style: { ...btnStyle(false), padding: '5px 10px', minHeight: 32, fontSize: 12 }, onClick: () => { setSearchOpen(true); setSearchQuery(''); } }, isMobile ? '🔍' : '🔍 直达 (Ctrl+K)'),
            h('button', { style: { ...btnStyle(false), padding: '5px 10px', minHeight: 32, fontSize: 12 }, disabled: saving, onClick: load }, '↻'),
            isMobile
              ? h('button', { style: { ...btnStyle(false), padding: '5px 9px', minHeight: 32, fontSize: 12 }, onClick: () => setThemeMenuOpen(v => !v) }, '🎨')
              : h('div', { style: { display: 'flex', gap: 4 } },
                  Object.keys(THEMES).map(k => h('button', {
                    key: k, onClick: () => setTheme(k),
                    style: { padding: '4px 8px', borderRadius: 999, fontSize: 11, cursor: 'pointer', border: '1px solid ' + (themeKey === k ? theme.accent : theme.border), background: themeKey === k ? theme.soft : 'transparent', color: themeKey === k ? theme.accent : theme.sub },
                  }, THEMES[k].name))
                )
          )
        ),

        isMobile && themeMenuOpen && h('div', { style: { display: 'flex', gap: 6, padding: '8px 12px', background: theme.nav, borderBottom: '1px solid ' + theme.border, alignItems: 'center' } },
          h('span', { style: { fontSize: 12, color: theme.sub } }, '主题：'),
          Object.keys(THEMES).map(k => h('button', {
            key: k, onClick: () => { setTheme(k); setThemeMenuOpen(false); },
            style: { padding: '4px 10px', borderRadius: 999, fontSize: 11.5, cursor: 'pointer', border: '1px solid ' + (themeKey === k ? theme.accent : theme.border), background: themeKey === k ? theme.accent : theme.panel, color: themeKey === k ? '#fff' : theme.text },
          }, THEMES[k].name))
        ),

        // 移动端：只有 6 枚主模块，清爽不拥挤
        isMobile && h('div', {
          style: { display: 'flex', gap: 6, overflowX: 'auto', padding: '8px 10px', background: theme.nav, borderBottom: '1px solid ' + theme.border, WebkitOverflowScrolling: 'touch' },
        },
          MODULES.map(m => h('button', {
            key: m.id, onClick: () => setMod(m.id),
            style: {
              padding: '6px 12px', borderRadius: 999, fontSize: 12.5, fontWeight: mod === m.id ? 600 : 400, whiteSpace: 'nowrap', flexShrink: 0, cursor: 'pointer',
              border: '1px solid ' + (mod === m.id ? theme.accent : theme.border), background: mod === m.id ? theme.accent : theme.panel, color: mod === m.id ? '#fff' : theme.text,
            },
          }, `${m.icon} ${m.label}`))
        ),

        msg && h('div', {
          style: { padding: '7px 14px', fontSize: 12.5, background: theme.soft, color: theme.text, borderBottom: '1px solid ' + theme.border, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
        }, h('span', null, msg), h('button', { onClick: () => setMsg(''), style: { background: 'transparent', border: 'none', color: theme.sub, cursor: 'pointer' } }, '✕')),

        // 主体：桌面端 6 大模块精简左侧栏 + 右侧带子标签工作区；手机端单栏
        h('div', { style: { display: 'flex', flex: 1, minHeight: 0, width: '100%' } },
          !isMobile && h('aside', {
            style: { width: 185, flexShrink: 0, background: theme.nav, borderRight: '1px solid ' + theme.border, padding: '14px 10px', boxSizing: 'border-box' },
          },
            MODULES.map(m => {
              const active = mod === m.id;
              return h('button', {
                key: m.id, onClick: () => setMod(m.id),
                style: {
                  width: '100%', textAlign: 'left', display: 'flex', alignItems: 'center', gap: 9,
                  padding: '10px 12px', marginBottom: 6, borderRadius: 11, cursor: 'pointer',
                  fontSize: 13.5, fontWeight: active ? 600 : 500,
                  border: '1px solid ' + (active ? theme.accent : 'transparent'),
                  background: active ? theme.soft : 'transparent',
                  color: active ? theme.accent : theme.text,
                },
              }, h('span', { style: { fontSize: 15 } }, m.icon), h('span', null, m.label));
            })
          ),

          h('main', { style: { flex: 1, minWidth: 0, padding: isMobile ? '10px 10px 28px' : '14px 20px 32px', overflowY: 'auto', boxSizing: 'border-box' } },
            // 页内子标签栏（精致胶囊，清晰分层）
            curModule.subtabs.length > 1 && h('div', {
              style: { display: 'flex', gap: 6, flexWrap: isMobile ? 'nowrap' : 'wrap', overflowX: 'auto', marginBottom: 12, paddingBottom: 4, borderBottom: '1px solid ' + theme.border, WebkitOverflowScrolling: 'touch' },
            },
              curModule.subtabs.map(st => {
                const active = curSub === st.id;
                return h('button', {
                  key: st.id, onClick: () => setCurSub(st.id),
                  style: {
                    padding: '6px 13px', borderRadius: 9, fontSize: 12.5, fontWeight: active ? 600 : 400, whiteSpace: 'nowrap', flexShrink: 0, cursor: 'pointer',
                    border: '1px solid ' + (active ? theme.accent : 'transparent'),
                    background: active ? theme.soft : 'transparent',
                    color: active ? theme.accent : theme.sub,
                  },
                }, st.label);
              })
            ),
            renderBody()
          )
        ),

        // Ctrl+K 全局直达（自动切主模块 + 对应子标签）
        searchOpen && h('div', {
          onClick: () => setSearchOpen(false),
          style: { position: 'fixed', inset: 0, zIndex: 9999, background: 'rgba(0,0,0,0.45)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: isMobile ? '40px 12px' : '80px 20px', boxSizing: 'border-box' },
        },
          h('div', {
            onClick: e => e.stopPropagation(),
            style: { width: '100%', maxWidth: 460, background: theme.panel, border: '1px solid ' + theme.border, borderRadius: 14, padding: 14, boxShadow: '0 20px 50px rgba(0,0,0,0.35)' },
          },
            h('input', { autoFocus: true, style: { ...inputStyle, marginBottom: 10 }, placeholder: '搜索直达功能（如：贴吧带图、签名、群聊、午休、备份）...', value: searchQuery, onChange: e => setSearchQuery(e.target.value) }),
            h('div', { style: { maxHeight: 320, overflowY: 'auto' } },
              filteredSearch.map(item => h('button', {
                key: item.modId + ':' + item.subId, onClick: () => jumpTo(item.modId, item.subId),
                style: { width: '100%', textAlign: 'left', display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '9px 10px', marginBottom: 4, borderRadius: 8, cursor: 'pointer', border: '1px solid ' + theme.border, background: theme.bg, color: theme.text, fontSize: 13 },
              },
                h('span', null, `${item.icon} ${item.modLabel} · ${item.label}`),
                h('span', { style: { fontSize: 11, color: theme.sub } }, '前往 →')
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
