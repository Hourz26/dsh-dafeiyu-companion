# 大肥鱼陪伴 (`dsh-dafeiyu-companion`) v1.0.0

面向 **DeepSeek Harness (DSH)** 的全栈拟人化 AI 陪伴插件。它围绕「有生命感、长期记忆、可控安全、极低 AI 味」构建了一套完整的跨渠道陪伴系统，并在 **v1.0.0** 带来了从零重构的模块化暖调 Bento WebUI「**大肥鱼小屋**」。

> 零运行时重依赖（仅依赖 `ws` 与 Node.js >= 24 内置 `node:sqlite`），全部个人数据、记忆与凭据均严格隔离保存在本地 `~/.dsh/dafeiyu-companion/`。

---

## v1.0.0 核心亮点

### 1. 全新「大肥鱼小屋」WebUI（暖调小屋 × Bento 便当格）
- **双暖调主题 + 自动跟随宿主**：提供「暖光小屋」浅色与「暖炉夜灯」深色，自动感知 DSH 宿主明暗状态，并支持顶栏一键切换（跟随 / 暖光 / 暖夜），横屏桌面与竖屏移动端均丝滑自适应滚动。
- **6 大工作域收纳 18 个模块 / 134 项可开关功能**：
  1. **小屋总览**：Bento 状态卡片（清醒/午休/睡眠一键切换、三维情绪、精力与睡眠债、实况天气、主动联系暂停/单轨唤醒）、今日节目单与纪念日、晚安日记/清晨梦境、自主探索与书架、成长技能树、**单次活动自动归并时间线**（每条贴吧/B站记录均带一键直达原帖/原楼/视频按钮）。
  2. **人格与灵魂**：酒馆模块化人格与世界书编辑器（含 ST V2 角色卡导入导出）、人设实验室（完整 Prompt 透视 / 免污染沙盒试聊 / A·B 对照评测 / 快照回滚）、P40 灵魂 6 维白盒滑杆、生活作息、习惯小本本、抗洗脑观察账本、跨平台认人审批，以及多角色卡与按场景分流矩阵。
  3. **记忆与自学习**：原生统一风格的五阶段记忆库 CRUD 与语义召回调试、**交互式 2D/3D Canvas 知识图谱**、跨天故事场景（MemScenes）/ ToM 心智信念 / 避坑经验库、记忆健康诊所与 30 天时光机回滚、JSONL/聊天记录导入导出、Nonce 两步隐私擦除、外部只读授权凭证、自学习 v2 批量审核中心与多用户好感度档案。
  4. **社交渠道**：QQ / OneBot v11 连接与 14 项群聊生态护栏、单群静音/暖群/晚安测试、跨窗口递话、QQ 空间读写赞评与收藏表情同步、对话体验与不可变压缩 DAG 检索、微信无头虚拟屏控制台、贴吧与 B站自治渠道（含扫码登录、分吧三权矩阵、每日刷站日报查看器）。
  5. **媒体与具身**：表情包与抽象梗图向量库（批量识图补标）、Meme 工坊 5 套模板实时造图、梗Wiki、TTS 语音合成（Breeze 2.6 + 本机兜底 + 在线试听与直发 QQ）、全域图片库与手机相册双向同步、外部感知与多模态配置、具身手机 ADB 操控与后台虚拟屏实时预览帧 + DroidCage 安全沙箱。
  6. **系统与 AGI**：统一云端 API 配置中心（Embedding / 情感 TTS / Vision / Summary，无感回退本机）、4 级语义复杂度路由与每日软预算、Laya System-1 群聊门控健康探测、三阶段 Dreaming / Slop-Forensics 去 AI 味体检 / 5 维 AGI 基准评测 / KV 漂移与 OTel 追踪、OneBot·Milky 多协议热备与 SQLite 一致性备份。
- **`Ctrl/Cmd + K` 0ms 瞬开全局命令搜索**：覆盖全部 134 项开关与子工作台，支持中文关键词与 JSON 路径检索、原地切换开关或一键跳转。
- **模块化工程管线**：源码按领域拆分为 `webui-src/`，经 `scripts/build-webui.mjs`（esbuild）~100ms 编译打包为严格符合 DSH `window.__ModuleLoader__.load` 契约的单文件 `client.js`。

### 2. 多角色卡热切换与按场景并行分流
- 每张角色卡拥有完全独立的 SQLite 数据库、五阶段记忆、自学习词典、酒馆人格与媒体库（支持空白/模板/克隆创建与安全归档删除）。
- 支持开启**按场景分流矩阵**，让 QQ 私聊、QQ 群聊、微信、贴吧、B站同时由不同角色卡值守（例如私聊温柔陪伴、群聊/微信整活吐槽），不停服热切换。

### 3. 五渠道生态与拟真生命节律
- **QQ（OneBot v11 + Milky 热备）**：语义防抖、首字前实时补话打断、多气泡对数停顿分段、撤回记忆环、群聊精力值/空气守卫/新鲜度门控/礼让静音/玩笑边界/多 Bot 防灌水、跨窗口递话、QQ 空间动态与收藏表情同步。
- **微信无头虚拟屏**：Android 无头虚拟屏保活监听与发信/发图，支持主人微信与 QQ 私聊上下文合并，遇高优手机任务自动让路。
- **贴吧 & B站自治渠道**：二维码/Cookie 登录、分吧「准回 / 准发 / 准学」三权白名单、带图回帖、收件箱回复追踪、B站多模式刷站 + 每日 Markdown 锐评日报 + 字幕/热评自动提炼学习。
- **自主意识与生活节律**：单轨自主意识唤醒（每次唤醒自主决策 1 件事，大幅省 Token）、三维连续情绪引擎、自适应主人作息、中国法定节假日联动、睡眠/忙碌回复闸门（危机 100% 穿透）、目标驱动后台探索、自主书架（艾宾浩斯遗忘曲线回忆）与长期成长技能树。

### 4. 五阶段长期记忆 × 自学习 v2 × AGI 认知内核
- **五阶段长期记忆引擎（`lib/memory-engine/`）**：`node:sqlite` WAL + Float32 向量 + 实体知识图谱（1-hop & PPR 扩散）+ CSLS 去偏 / Gumbel EVT 噪声门控 / 多路 RRF 融合 / 中文时间意图 / 核心记忆 30 分钟前缀冻结稳住 Prompt Cache；支持 Light-REM-Deep 三阶段夜间 Dreaming、16 维稳定人物断言、ToM 心智信念、避坑经验库、健康诊所修复与 30 天变更时光机回滚。
- **自学习引擎 v2（`lib/learning-engine/`）**：黑话词典、表达与 Few-shot 样本（带负反馈降权与思维提炼）、抗洗脑人格演变门槛（S41）、人格演化提案自动快照备份与回滚、多用户社交好感度。
- **具身手机操控 & DroidCage 模型外沙箱**：后台息屏虚拟屏视觉子 Agent、无 LLM 动作反射闸门与支付二次确认、人工接管守卫、UI 文本 PII 自动脱敏及 App-Jail 强白/黑名单。
- **AGI 路由与可观测性**：Laya System-1 快速群聊门控、4 级语义复杂度分流与每日软预算降级、不可变上下文无损压缩 DAG、Slop-Forensics 去 AI 味体检、5 维 AGI 评测基准、Token 费用与缓存账本、OTel 追踪。

---

## 目录结构

```text
.
├── index.js                         # 插件总入口与多角色卡运行时编排
├── client.js                        # 构建产物：DSH 浏览器单文件 WebUI 模块
├── host-peers.mjs                   # 宿主依赖桥接
├── bundle.patch.yml                 # DSH 插件打包清单
├── package.json
├── webui-src/                       # v1.0 模块化 React WebUI 源码
│   ├── entry.jsx                    # DSH 4 槽位挂载入口
│   ├── App.jsx                      # 暖调 Bento App Shell、双主题自适应与脏表单条
│   ├── context/AppContext.jsx       # 角色卡隔离、AbortController 切卡清理与脏表单保护
│   ├── styles/theme.css.js          # 暖光小屋 / 暖炉夜灯双主题与响应式样式
│   ├── lib/                         # API 客户端、设置 diff、134 项功能索引、活动归并引擎
│   ├── components/                  # 基础控件、SVG 图标、⌘K 命令搜索、角色卡抽屉、2D/3D 图谱
│   └── pages/                       # 6 大工作域页面（总览/人格/记忆学习/渠道/媒体手机/系统AGI）
├── scripts/
│   ├── build-webui.mjs              # esbuild 单文件 WebUI 打包脚本
│   └── meme_forge.py                # Meme 工坊造图脚本
├── lib/
│   ├── admin-api.mjs                # 多角色卡动态管理网关（/api/dafeiyu/v1, /api/memory, /api/learning）
│   ├── profile-manager.mjs          # 多角色卡隔离存储与按场景分流管理
│   ├── memory-engine/               # 五阶段长期记忆引擎与 Dreaming/ToM/诊所
│   ├── learning-engine/             # 自学习引擎 v2（黑话、表达、人格演化、好感度）
│   ├── tavern-persona.mjs           # 酒馆模块化人格与 SillyTavern V2 角色卡引擎
│   ├── persona-lab.mjs              # 人设实验室沙盒与 A/B 评测
│   ├── chat-pipeline.mjs            # 全渠道对话管线、防抖分段与防稀释护栏
│   ├── proactive.mjs                # 单轨自主唤醒、主动联系、暖群与巡逛调度
│   ├── onebot.mjs / wechat-channel.mjs / tieba-reader.mjs / bilibili-engine.mjs
│   ├── phone-controller.mjs / phone-subagent.mjs / phone-vdisplay.mjs / phone-safety.mjs
│   └── ...                          # 表情包/梗图/梗Wiki/TTS/压缩DAG/AGI路由与可观测性
├── design-system/dafeiyu-companion/ # ui-ux-pro-max 持久化设计系统（MASTER.md & tokens）
├── docs/
│   ├── toggleable-features.md       # 18 个模块 134 项可开关功能全表
│   └── webui-rebuild-spec.md        # WebUI 技术规格、HTTP API 全集与前端工程红线
├── test/ & tests/                   # 后端全量测试 + WebUI 契约与红线自动化测试
└── android/vdisplay/                # Android 无头虚拟屏组件源码
```

---

## 快速开始与开发

### 环境要求
- **Node.js >= 24**（使用内置 `node:sqlite` 与 `node:test`）
- **DeepSeek Harness (DSH) >= 0.1.7-rc.1**

### 安装与启动
1. 将仓库放入 DSH 插件目录（如 `~/.dsh/plugins/dsh-dafeiyu-companion`）并安装依赖：
   ```bash
   npm install
   ```
2. 重启 DSH 后，在左侧导航栏打开 **「大肥鱼小屋」** 即可配置各渠道、角色卡、记忆、语音与 AGI 参数。
3. 所有运行期数据默认存放在 `~/.dsh/dafeiyu-companion/`，与插件源码完全隔离。

### WebUI 二次开发与打包
修改 `webui-src/` 下任意源码后，执行以下命令即可在 ~100ms 内重新生成 `client.js`：

```bash
npm run build:webui
```

### 运行全量测试
```bash
npm test
```
涵盖后端 133+ 项单元测试、五阶段记忆全流程测试以及 WebUI 挂载契约 / 工程红线 / 活动归并测试。

---

## 参考文档

- [完整可开关功能表（18 模块 · 134 项）](./docs/toggleable-features.md)
- [WebUI 技术规格与全部 HTTP API 手册](./docs/webui-rebuild-spec.md)
- [大肥鱼小屋设计系统 Master 文档](./design-system/dafeiyu-companion/MASTER.md)
