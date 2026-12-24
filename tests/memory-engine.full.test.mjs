import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createCompanionMemoryAdapter } from '../lib/memory-engine/adapter-companion.mjs';

function startMockOpenAIServer() {
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const body = raw ? JSON.parse(raw) : {};
      res.setHeader('Content-Type', 'application/json');

      if (req.url === '/v1/embeddings') {
        const text = String(body.input || '');
        const vec = [
          text.includes('书店') || text.includes('碰头') || text.includes('星野') ? 0.98 : 0.05,
          text.includes('火锅') || text.includes('辣') ? 0.98 : 0.05,
          text.includes('猫') ? 0.95 : 0.05,
          0.1,
        ];
        res.end(JSON.stringify({ data: [{ embedding: vec }] }));
        return;
      }

      if (req.url === '/v1/chat/completions') {
        const payload = {
          memories: [
            {
              content: '老哥和朋友约定周六上午十点在星野书店碰头',
              memoryType: 'plan',
              importance: 0.85,
            },
            {
              content: '老哥喜欢吃微辣火锅，不吃香菜',
              memoryType: 'preference',
              importance: 0.9,
            },
          ],
          relations: [
            {
              memoryIndex: 0,
              source: '老哥',
              sourceType: 'person',
              relation: '约定见面于',
              target: '星野书店',
              targetType: 'place',
            },
            {
              memoryIndex: 1,
              source: '老哥',
              sourceType: 'person',
              relation: '喜欢吃',
              target: '微辣火锅',
              targetType: 'item',
            },
          ],
        };
        res.end(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify(payload) } }],
          })
        );
        return;
      }

      res.statusCode = 404;
      res.end(JSON.stringify({ error: 'not found' }));
    });

    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}/v1`,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

async function main() {
  const mock = await startMockOpenAIServer();

  const adapter = createCompanionMemoryAdapter({
    dbPath: ':memory:',
    enableTimers: false,
    config: {
      scopeMode: 'session',
      summaryFrequency: 'dense',
      embeddingProvider: { baseUrl: mock.baseUrl, apiKey: 'test', model: 'mock-bge-4d' },
      summaryProvider: { baseUrl: mock.baseUrl, apiKey: 'test', model: 'mock-summarizer' },
    },
  });

  try {
    // 1. 幂等迁移原有记忆为钉选核心层
    const mig = adapter.migrateLegacyMemories(['叫用户“老哥”，说话自然'], 'dafeiyu');
    assert.equal(mig.imported, 1);
    const migDup = adapter.migrateLegacyMemories(['叫用户“老哥”，说话自然'], 'dafeiyu');
    assert.equal(migDup.skippedDuplicates, 1);

    // 2. 写入对话轮次并手动触发真实 HTTP 总结 + Embedding + 图谱抽取
    adapter.afterReply({
      personaId: 'dafeiyu',
      channel: 'qq',
      sessionId: 'qq:private:42',
      userId: '42',
      mergedUserText: '周六上午十点我们在星野书店见，晚上去吃微辣火锅，别放香菜',
      assistantReply: '记下了老哥，星野书店见，火锅微辣去香菜！',
    });

    const sumRes = await adapter.engine.summarizeNow({
      personaId: 'dafeiyu',
      sessionId: 'qq:private:42',
    });
    assert.equal(sumRes.createdMemories, 2);
    assert.equal(sumRes.extractedEdges, 2);

    // 3. 换种说法做语义 + 一跳图谱扩散召回
    const recallRes = await adapter.beforeReply({
      personaId: 'dafeiyu',
      channel: 'qq',
      sessionId: 'qq:private:42',
      userId: '42',
      mergedUserText: '周六几点碰头？',
    });
    assert.equal(recallRes.pinned.length, 1);
    assert.ok(recallRes.recalled.length >= 1);
    assert.ok(recallRes.promptBlock.includes('星野书店'));
    assert.ok(recallRes.promptBlock.includes('叫用户“老哥”'));

    // 4. 水词跳过测试（仍保留核心钉选记忆）
    const trivial = await adapter.beforeReply({
      personaId: 'dafeiyu',
      channel: 'qq',
      sessionId: 'qq:private:42',
      mergedUserText: '好的',
    });
    assert.equal(trivial.skippedReason, 'trivial_input');
    assert.equal(trivial.pinned.length, 1);
    assert.equal(trivial.recalled.length, 0);

    // 5. 模拟 120 天后衰减维护：plan（半衰期 21 天）被归档，pinned 永不衰减
    const future = Date.now() + 120 * 86400 * 1000;
    const maint = await adapter.engine.runMaintenance({ now: future });
    assert.ok(maint.decayed >= 1);
    assert.ok(maint.archived >= 1);

    // 6. 面板 REST API + 外部只读凭证权限测试
    const healthResp = await adapter.handleApiRequest({ method: 'GET', pathname: '/api/memory/health' });
    assert.equal(healthResp.status, 200);
    assert.equal(healthResp.body.pinnedMemories, 1);

    const grantResp = await adapter.handleApiRequest({
      method: 'POST',
      pathname: '/api/memory/grants',
      body: { grantee: 'ext-agent', allowedPersonas: ['dafeiyu'] },
    });
    assert.equal(grantResp.status, 200);
    const token = grantResp.body.token;

    const readOk = await adapter.handleApiRequest({
      method: 'GET',
      pathname: '/api/memory/items',
      query: { personaId: 'dafeiyu' },
      headers: { 'x-memory-grant-token': token },
    });
    assert.equal(readOk.status, 200);

    const writeDenied = await adapter.handleApiRequest({
      method: 'POST',
      pathname: '/api/memory/items',
      body: { personaId: 'dafeiyu', content: 'hack' },
      headers: { 'x-memory-grant-token': token },
    });
    assert.equal(writeDenied.status, 403);

    // 7. 删除记忆级联清理图谱，不留孤儿节点
    const all = adapter.engine.listMemories({ personaId: 'dafeiyu', layer: 'dynamic' });
    for (const item of all.items) {
      adapter.engine.deleteMemory(item.id);
    }
    const graphAfter = adapter.engine.getGraph({ personaId: 'dafeiyu' });
    assert.equal(graphAfter.nodes.length, 0);
    assert.equal(graphAfter.edges.length, 0);

    // 8. 回归测试：核心记忆同标签更新不留过期副本、锁定时保留原元数据、并发总结互斥、配置持久化
    await adapter.syncCoreMemory({ label: '称呼', content: '叫我主人', personaId: 'dafeiyu', userId: '42' });
    await adapter.syncCoreMemory({ label: '称呼', content: '叫我老哥', personaId: 'dafeiyu', userId: '42' });
    const pinnedAfterSync = adapter.engine.listMemories({ personaId: 'dafeiyu', layer: 'pinned' }).items.filter(x => x.content.startsWith('称呼：'));
    assert.equal(pinnedAfterSync.length, 1);
    assert.equal(pinnedAfterSync[0].content, '称呼：叫我老哥');

    const createdDyn = await adapter.engine.upsertMemory({
      layer: 'dynamic',
      memoryType: 'preference',
      personaId: 'dafeiyu',
      channel: 'qq',
      sessionId: 'qq:private:42',
      userId: 'qq:42',
      content: '喜欢喝冰美式',
      importance: 0.88,
      strength: 0.72,
      sourceTurnIds: [101, 102],
      isLocked: false,
    });
    const toggledLock = await adapter.engine.upsertMemory({
      id: createdDyn.id,
      content: createdDyn.content,
      isLocked: true,
    });
    assert.equal(toggledLock.isLocked, true);
    assert.equal(toggledLock.channel, 'qq');
    assert.equal(toggledLock.importance, 0.88);
    assert.equal(toggledLock.strength, 0.72);
    assert.deepEqual(toggledLock.sourceTurnIds, [101, 102]);

    // 并发总结互斥
    adapter.afterReply({
      personaId: 'dafeiyu',
      channel: 'qq',
      sessionId: 'qq:private:race',
      userId: '42',
      mergedUserText: '测试并发总结互斥',
      assistantReply: '好的测试一下',
    });
    const [r1, r2] = await Promise.all([
      adapter.engine.summarizeNow({ personaId: 'dafeiyu', sessionId: 'qq:private:race' }),
      adapter.engine.summarizeNow({ personaId: 'dafeiyu', sessionId: 'qq:private:race' }),
    ]);
    assert.ok(r1.skippedReason === 'busy' || r2.skippedReason === 'busy', 'concurrent summarizeNow must deduplicate');

    // 配置持久化（重启后保留 scopeMode 与 summaryFrequency）
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dfy-mem-cfg-'));
    const tmpDb = path.join(tmpDir, 'mem.sqlite');
    try {
      const a1 = createCompanionMemoryAdapter({
        dbPath: tmpDb,
        enableTimers: false,
        config: {
          scopeMode: 'session',
          summaryFrequency: 'standard',
          embeddingProvider: { baseUrl: mock.baseUrl, apiKey: 'keep-me', model: 'mock-bge-4d' },
        },
      });
      a1.engine.updateConfig({ scopeMode: 'user', summaryFrequency: 'dense' });
      await a1.close();

      const a2 = createCompanionMemoryAdapter({
        dbPath: tmpDb,
        enableTimers: false,
        config: {
          scopeMode: 'session',
          summaryFrequency: 'standard',
          embeddingProvider: { baseUrl: mock.baseUrl, apiKey: 'keep-me', model: 'mock-bge-4d' },
        },
      });
      assert.equal(a2.engine.getConfig().scopeMode, 'user');
      assert.equal(a2.engine.getConfig().summaryFrequency, 'dense');
      await a2.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    // 9. 语义门限过滤（无关句不误召回）+ 语义去重（同义复述不重复建条目）
    const semAdapter = createCompanionMemoryAdapter({
      dbPath: ':memory:',
      enableTimers: false,
      config: {
        scopeMode: 'session',
        semanticDedupThreshold: 0.90,
        recall: { topK: 5, recentCount: 0, minScore: 0.54, minSemantic: 0.38 },
        embeddingProvider: { baseUrl: mock.baseUrl, apiKey: 'test', model: 'mock-bge-4d' },
        summaryProvider: { baseUrl: mock.baseUrl, apiKey: 'test', model: 'mock-summarizer' },
      },
    });
    try {
      await semAdapter.engine.upsertMemory({
        layer: 'dynamic',
        memoryType: 'preference',
        personaId: 'dafeiyu',
        channel: 'qq',
        sessionId: 'qq:private:99',
        userId: 'qq:99',
        content: '老哥特别喜欢吃重庆麻辣火锅',
        importance: 0.9,
      });
      // 无关查询（猫 vs 火锅在 mock 空间几乎正交，sim ~ 0.11 < 0.38）必须被过滤
      const unrelated = await semAdapter.beforeReply({
        personaId: 'dafeiyu',
        channel: 'qq',
        sessionId: 'qq:private:99',
        userId: '99',
        mergedUserText: '猫猫今天怎么样',
      });
      assert.equal(unrelated.recalled.length, 0, 'minSemantic 应过滤掉无关记忆');
      assert.ok(unrelated.queryVector && unrelated.queryVector.length === 4, 'beforeReply 应透出 queryVector 供学习引擎复用');

      // 同义总结（"老哥喜欢吃微辣火锅，不吃香菜" 与已有火锅记忆在 mock 空间高度重合 >= 0.90）应触发语义去重
      semAdapter.afterReply({
        personaId: 'dafeiyu',
        channel: 'qq',
        sessionId: 'qq:private:99',
        userId: '99',
        mergedUserText: '晚上去吃火锅',
        assistantReply: '好呀走起',
      });
      const dupSum = await semAdapter.engine.summarizeNow({ personaId: 'dafeiyu', sessionId: 'qq:private:99' });
      assert.equal(dupSum.createdMemories, 1, '火锅同义记忆应被语义去重，仅新增星野书店一条');
      assert.equal(dupSum.skippedDuplicates, 1, '应记录 1 条语义去重');
    } finally {
      await semAdapter.close();
    }

    console.log('ALL 5 PHASES FULL TEST PASSED!');
  } finally {
    await adapter.close();
    await mock.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
