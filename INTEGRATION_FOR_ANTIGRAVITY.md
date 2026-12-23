# 给 Antigravity 的接入清单（dsh-dafeiyu-companion 记忆引擎全量包）

本压缩包为 **净室重写、零第三方 npm 依赖、Node.js >= 24 (`node:sqlite`)** 的完整 5 阶段实现，直接解压到 `dsh-dafeiyu-companion` 根目录即可。

## 1. 先跑全量自检（验证环境与 5 阶段闭环）

```bash
node tests/memory-engine.full.test.mjs
```

预期输出：`ALL 5 PHASES FULL TEST PASSED!`

## 2. 接入 `dsh-dafeiyu-companion` 只需改 3 处

1. **初始化适配器**（插件启动入口）：
   - 调用 `createCompanionMemoryAdapter({ dbPath, config })`。
   - 首次启动时把大肥鱼现有的旧记忆条目传给 `adapter.migrateLegacyMemories(oldItems, personaId)`，幂等迁移为永不衰减的 `pinned` 核心层。
2. **接入 `lib/chat-pipeline.mjs`**：
   - 发给模型前：`const { promptBlock } = await adapter.beforeReply({ personaId, channel, sessionId, userId, mergedUserText })`，把 `promptBlock` 拼入系统提示词。
   - 串行队列收尾后：`adapter.afterReply({ personaId, channel, sessionId, userId, mergedUserText, assistantReply })`。
3. **挂载面板路由与前端工作台**：
   - 在插件 HTTP 路由分发里把 `/api/memory/*` 交给 `adapter.handleApiRequest({ method, pathname, query, body, headers })`。
   - 在 `client.js` 的「人格与记忆」模块容器里引入 `client/memory-workbench.js`，调用 `mountMemoryWorkbench(el, { apiBase: '/api/memory', personaId })`。

## 3. 模块说明

- `lib/memory-engine/store.mjs`：`node:sqlite` WAL 存储、Float32 向量 BLOB、图谱级联清理。
- `lib/memory-engine/providers.mjs`：OpenAI 兼容的 Embedding（如 `bge-m3`）与总结模型客户端。
- `lib/memory-engine/summarizer.mjs`：异步对话提炼与实体关系三元组抽取。
- `lib/memory-engine/graph.mjs`：实体别名归并与一跳图谱召回扩散。
- `lib/memory-engine/lifecycle.mjs`：按类型半衰期衰减、命中强化与向量去重合并。
- `lib/memory-engine/retriever.mjs`：混合召回（语义 + 权重 + 近期 + 图谱）与 `recall_trace`。
- `lib/memory-engine/index.mjs`：统一门面（含空闲自动总结与定时维护）。
- `lib/memory-engine/adapter-companion.mjs`：大肥鱼唯一粘合层与 `/api/memory/*` 路由。
- `client/memory-workbench.js`：极简半透毛玻璃二级工作台（记忆 CRUD、召回测试、2D/3D Canvas 图谱、诊断与只读授权）。
