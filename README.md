# 大肥鱼陪伴 (`dsh-dafeiyu-companion`)

面向 **DeepSeek Harness (DSH)** 的独立虚拟陪伴插件，接入 OneBot v11（QQ 私聊 / 群聊）、百度贴吧、本地向量表情包、本地离线 TTS 语音、本地 ADB 手机操控、独立五阶段记忆引擎与自学习引擎 v2，提供专属 Web 管理面板「大肥鱼陪伴小屋」。

## 核心特性

- **QQ 私聊与群聊接管（OneBot v11）**
  - 自动拉起并绑定专属工作区会话，支持精简聊天工具白名单、防抖合并、拟真对数分段延迟（`‹split›` / `<split>`）、撤回沉默与晚安收尾沉默。
  - 群聊支持白名单、纯 `@` / 戳一戳唤醒、活跃旁听窗口话题自判、空气守卫防刷屏、严格私聊隐私隔离与冷场主动暖群。
  - 支持多模态识图、合并转发解析、QQ 表情收藏、个性签名、自定义在线状态同步与空间说说。
- **独立拟真生活与主动联系**
  - 完整作息节律（清醒 / 午休 / 睡眠 / 起床宽限）、每日日程、每日穿搭、晚安日记、晨间梦境、天气感知与纪念日提醒。
  - 支持私聊主动找人、跟进回访与空闲逛贴吧分享，带静默时段、冷却与每日配额控制。
- **五阶段长期记忆引擎（`lib/memory-engine/`）**
  - 独立 SQLite (`node:sqlite`) 向量与知识图谱存储（Float32 BLOB + 1-hop 实体关系扩散 + 类型半衰期衰减 + 召回追踪 + 只读授权凭证）。
  - 核心记忆双库双向同步（永不衰减 `pinned` 层），内置原生 React「记忆工作台」（记忆库、召回测试、2D/3D Canvas 知识图谱、诊断配置）。
  - 独立的干净上下文压缩引擎（`lib/compaction.mjs`），保护人设与动态上下文不被稀释。
- **自学习引擎 v2（`lib/learning-engine/`）**
  - 零成本预筛 + 后台轻量模型提炼，涵盖黑话/群梗词典、表达与 Few-shot 示范（含避用情境与防复读冷却）、人格渐进演化补丁（自动备份快照与一键回滚）以及多用户社交好感度档案。
  - 支持审查队列人工把关、`/remember 语境 => 表达` 快捷教学、`陪伴 好感度` / `陪伴群 好感度` 查询，以及原生 React「自学习工作台」。
- **本地表情包与离线语音（TTS）**
  - 支持表情包向量检索（OpenAI 兼容 Embedding API + BM25 兜底），统一采用「模型主动调用 → 概率兜底」双层策略。
  - 对接本地离线 32kHz TTS 服务，支持 `dafeiyu_voice` 主动发语音、按概率自动转语音（含分段词自动跳过）以及 QQ「对方正在说话」状态心跳。
- **百度贴吧自治互动 & 本地 ADB 手机操控**
  - 支持浏览器 Cookie 0600 本地加密存储、准逛/准学/准回/准发四重白名单与频率限制；读帖学习与轻量回帖/发帖双轨解耦，支持带图回帖与收件箱楼中楼追踪。
  - 支持主人私聊按需调用本地 ADB 操控安卓设备（`lib/phone-controller.mjs`），默认关闭并内置安全拦截与限流。

## 目录结构

```text
.
├── index.js                 # 插件入口与服务编排
├── client.js                # DSH Web 管理面板（大肥鱼陪伴小屋，含原生 React 记忆/自学习工作台）
├── host-peers.mjs           # 前端宿主依赖桥接
├── bundle.patch.yml         # DSH 插件打包配置
├── package.json
├── lib/
│   ├── admin-api.mjs        # 本地管理 REST API（/api/dafeiyu/v1, /api/memory, /api/learning）
│   ├── chat-pipeline.mjs    # 私聊/群聊消息管线、防抖、分段、自动表情/语音
│   ├── compaction.mjs       # 陪伴会话专用上下文摘要压缩
│   ├── compaction-config.mjs
│   ├── dsh-bridge.mjs       # DSH 会话桥接、系统提示词与专属工具注册
│   ├── life.mjs             # 作息、日程、穿搭、天气、日记与梦境引擎
│   ├── memory-engine.mjs    # 核心记忆准入、阶段反思与贴吧/旧记忆桥接
│   ├── memory-engine/       # 独立五阶段记忆引擎（向量、图谱、衰减、混合召回、适配器）
│   ├── learning-engine/     # 独立自学习引擎 v2（黑话、Few-shot、人格演化备份、好感度）
│   ├── onebot.mjs           # OneBot v11 WebSocket 客户端
│   ├── phone-controller.mjs # 本地 ADB 手机操控（默认关闭，含安全护栏）
│   ├── proactive.mjs        # 主动联系、主动暖群与贴吧自治引擎
│   ├── sticker-engine.mjs   # 表情包混合向量检索与管理
│   ├── store.mjs            # SQLite 持久化层与本地备份轮转
│   ├── tieba-reader.mjs     # 贴吧协议读写、上传图床与安全风控
│   └── tts-engine.mjs       # 本地离线 TTS 串行客户端
├── test/
│   └── verify.test.mjs      # 主插件单元测试套件
└── tests/
    ├── memory-engine.full.test.mjs   # 五阶段记忆引擎全量自检
    └── learning-engine.full.test.mjs # 自学习引擎 v2 全生命周期测试
```

## 安装与测试

1. 将本仓库放入 DSH 插件目录（如 `~/.dsh/plugins/dsh-dafeiyu-companion`）。
2. 运行全量测试（需 Node.js >= 24，使用内置 `node:sqlite` 与 `node:test`）：

```bash
npm test
```

3. 启动或重启 DSH 服务后，在 Web 界面左侧进入「大肥鱼陪伴小屋」配置 OneBot、角色人格、记忆/自学习、贴吧与语音参数（运行期数据默认存放在 `~/.dsh/dafeiyu-companion/`，与插件代码隔离）。
