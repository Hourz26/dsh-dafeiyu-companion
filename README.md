# 大肥鱼陪伴 (`dsh-dafeiyu-companion`)

面向 [DeepSeek Harness (DSH)](https://github.com/deepseek-ai) 的独立拟人化陪伴插件，基于 OneBot v11 协议独立接管 QQ 私聊与群聊，内置生活节律、长期记忆、贴吧自主互动、向量表情包、本地离线 TTS 语音与陪伴小屋 Web 管理面板。

## 核心功能

- **QQ 私聊与群聊（OneBot v11）**
  - 私聊防抖合批、智能引文/代码块保护分段（`‹split›` / `<split>` + 1s–4s 对数拟真间隔）、多图视觉输入、撤回沉默、晚安收尾沉默与输入状态提示。
  - 群聊白名单、纯 `@` / 戳一戳唤醒、活跃旁听窗口话题自判、防自言自语空气守卫、冷场主动暖群，以及严格隔离私聊记忆的隐私边界。
  - QQ 社交能力：个性签名、状态同步、空间动态与表情收藏/发送。
- **拟人化生活节律与记忆系统**
  - 精力、心情、作息/午休/睡眠、每日节目单、每日穿搭、晚安日记、晨间梦境、天气感知与 SQLite 自动备份。
  - 分类长期记忆（`fact` / `preference` / `experience` / `milestone` / `tieba`）+ BM25/时间衰减召回 + 核心记忆准入控制 + 表达学习卡片。
  - 独立干净会话摘要压缩（`compaction`），保护人格不被长上下文稀释。
- **贴吧自主互动**
  - Cookie 本机 `0600` 保存、每日一键签到、准学/准回/准发白名单隔离、主楼与楼中楼安全回帖（防幽灵子楼与同帖死循环上限）、主动图文回帖与逛吧记忆归档。
- **向量表情包 & 本地离线 TTS**
  - 支持 OpenAI 兼容 Embeddings（如 `bge-m3`）混合向量检索与 BM25 兜底，模型主动贴图 + 概率兜底贴图统一路线。
  - 对接本地离线 TTS 服务（如 32kHz GPT-SoVITS ONNX），支持 `dafeiyu_voice` 工具主动发语音、概率自动语音（含分段词自动跳过）与「对方正在说话」心跳提示。
- **陪伴小屋 Web 管理面板**
  - 直接集成在 DSH Web 侧栏，支持桌面与移动端响应式布局，覆盖状态总览、人格与聊天、记忆与学习、贴吧活动、表情包库、TTS 语音、群聊管理与数据备份。

## 目录结构

```text
dsh-dafeiyu-companion/
├── index.js                  # 插件入口与服务装配
├── client.js                 # DSH Web 陪伴小屋面板 UI
├── host-peers.mjs            # 宿主 peer 模块解析
├── bundle.patch.yml          # DSH bundle 补丁配置
├── lib/
│   ├── admin-api.mjs         # 陪伴小屋管理 REST API (/api/dafeiyu/v1)
│   ├── chat-pipeline.mjs     # 私聊/群聊收发管线、防抖、分段、自动语音/表情
│   ├── compaction.mjs        # 会话干净摘要压缩引擎
│   ├── compaction-config.mjs # 压缩参数边界校验
│   ├── dsh-bridge.mjs        # DSH 会话/工具/提示词桥接与后台 LLM 调用
│   ├── life.mjs              # 作息、精力、日程、穿搭、日记、梦境、天气
│   ├── memory-engine.mjs     # 长期记忆检索、时间衰减、核心记忆整理
│   ├── onebot.mjs            # OneBot v11 WebSocket 客户端与媒体发送
│   ├── proactive.mjs         # 主动联系、主动暖群、贴吧巡逛/回帖/收件箱
│   ├── sticker-engine.mjs    # 向量 + BM25 混合表情包检索
│   ├── store.mjs             # Node 内置 SQLite 持久化层
│   ├── tieba-reader.mjs      # 百度贴吧读写、签帖、楼中楼与图床上传
│   └── tts-engine.mjs        # 本地离线 TTS 客户端与串行合成队列
└── test/
    └── verify.test.mjs       # 单元与集成测试（node:test）
```

## 环境要求与安装

- **Node.js** `>= 24`（使用内置 `node:sqlite` 与 `node:test`）
- **DSH** `>= 0.1.7-rc.1`
- OneBot v11 网关（如 NapCat / LLOneBot / SnowLuma 等）

将本目录放入 `~/.dsh/plugins/dsh-dafeiyu-companion/` 并安装依赖：

```bash
cd ~/.dsh/plugins/dsh-dafeiyu-companion
npm install
```

重启 DSH 服务后，在 DSH Web 左侧栏进入「大肥鱼陪伴」面板配置 OneBot 地址、Token、主人 QQ 号与人格即可启用。所有运行期数据（SQLite、表情包、备份、密钥）均存储在 `~/.dsh/dafeiyu-companion/`，与插件源码目录分离。

## 运行测试

```bash
npm test
```
