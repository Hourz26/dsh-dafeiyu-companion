import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCompanionLearningAdapter } from '../lib/learning-engine/adapter-companion.mjs';
import { DafeiyuStore } from '../lib/store.mjs';
import { LifeEngine } from '../lib/life.mjs';
import { MemoryEngine } from '../lib/memory-engine.mjs';
import { ProactiveEngine } from '../lib/proactive.mjs';
import { extractJargonCandidates } from '../lib/learning-engine/jargon.mjs';

test('Learning Engine v2 full lifecycle: jargon, style/few-shot, persona backup/rollback, affection, migration, API', async () => {
  const mockLlm = async ({ systemPrompt }) => {
    if (systemPrompt.includes('黑话')) {
      return {
        items: [
          { term: '何意味', meaning: '表示“什么意思/太离谱了”的搞笑反问梗', confidence: 0.85, is_global: false },
          { term: '电子榨菜', meaning: '吃饭时用来下饭的视频或直播', confidence: 0.92, is_global: true },
        ],
      };
    }
    if (systemPrompt.includes('Few-shot')) {
      return {
        items: [
          {
            kind: 'few_shot',
            situation: '对方熬夜吐槽困',
            label: '快去钻被窝',
            example_user: '好困啊但还想刷会儿手机',
            example_reply: '早点睡啦明天再刷~',
            meaning: '温柔催睡的俏皮口吻',
            avoid_in: '对方正在处理紧急工作时',
            confidence: 0.82,
          },
        ],
      };
    }
    if (systemPrompt.includes('人格演化')) {
      return {
        proposal: {
          title: '深夜更轻柔哄睡',
          proposed_patch: '深夜聊到困或熬夜时，语气放轻柔一些，简短催睡不长篇大论。',
          reason: '多次深夜对话中用户更喜欢简短温柔的催睡风格',
          evidence: ['好困啊但还想刷会儿手机', '别刷啦快钻被窝去'],
          confidence: 0.81,
        },
      };
    }
    return {};
  };

  const adapter = createCompanionLearningAdapter({
    dbPath: ':memory:',
    llmJson: mockLlm,
    config: {
      batchMinMessages: 4,
      jargonMinOccurrences: 2,
      autoApproveHighConfidence: false,
    },
    getLegacyCards: () => [
      { kind: 'slang', label: '绝绝子', meaning: '太棒了', status: 'active', source_type: 'tieba' },
      { kind: 'phrase', label: '得用电脑，手机不方便', meaning: '噪音句子', status: 'active', source_type: 'tieba' },
      { kind: 'style', label: '哈哈笑死', meaning: '轻松笑场', when_to_use: '有趣吐槽', status: 'active', source_type: 'chat' },
    ],
  });

  // 1. 预筛应跳过 assistant 自身消息
  const cands = extractJargonCandidates([
    { role: 'assistant', user_id: 'bot', content: '何意味 何意味 何意味' },
    { role: 'user', user_id: 'u1', content: '今天这操作真何意味啊' },
    { role: 'user', user_id: 'u2', content: '笑死，何意味，顺便找点电子榨菜' },
    { role: 'user', user_id: 'u1', content: '我也想看电子榨菜' },
  ], { minOccurrences: 2 });
  assert.ok(cands.some(c => c.term === '何意味'), 'should detect user jargon 何意味');
  assert.ok(cands.some(c => c.term === '电子榨菜'), 'should detect user jargon 电子榨菜');

  // 2. 写入真实群聊消息并实时更新好感度
  const msgs = [
    { role: 'user', userId: 'u1', userName: '小明', content: '今天这操作真何意味啊，谢谢大肥鱼陪聊' },
    { role: 'assistant', userId: 'bot', userName: '大肥鱼', content: '哈哈哈我也觉得好离谱' },
    { role: 'user', userId: 'u2', userName: '小红', content: '笑死，何意味，找点电子榨菜下饭' },
    { role: 'user', userId: 'u1', userName: '小明', content: '好困啊但还想刷会儿手机，顺便看电子榨菜' },
    { role: 'assistant', userId: 'bot', userName: '大肥鱼', content: '别刷啦快钻被窝去~' },
    { role: 'user', userId: 'u3', userName: '路人', content: '滚，别烦我' },
  ];
  for (const m of msgs) {
    adapter.ingestMessage({ chatType: 'group', targetId: '10001', ...m });
  }

  // 好感度检查：小明升温、路人降温
  const u1Aff = adapter.engine.store.getAffection('group:10001', 'u1');
  const u3Aff = adapter.engine.store.getAffection('group:10001', 'u3');
  assert.ok(u1Aff.score > 50, `expected u1 score > 50, got ${u1Aff.score}`);
  assert.ok(u3Aff.score < 50, `expected u3 score < 50, got ${u3Aff.score}`);
  const statusText = adapter.queryAffection({ chatType: 'group', targetId: '10001', userId: 'u1' });
  assert.ok(statusText.includes('好感度档案') && statusText.includes('小明'));

  // 3. 触发学习批次 -> 全部默认进入 pending 审查队列
  const runRes = await adapter.engine.runLearningCycle({ scopeId: 'group:10001', force: true });
  assert.equal(runRes.jargonCreated, 2);
  assert.equal(runRes.styleCreated, 1);
  assert.equal(runRes.personaCreated, 1);

  const pendingReviews = await adapter.handleApiRequest({ method: 'GET', path: '/reviews', query: { status: 'pending' } });
  assert.equal(pendingReviews.body.jargon.length, 2);
  assert.equal(pendingReviews.body.styles.length, 1);
  assert.equal(pendingReviews.body.persona.length, 1);

  // 未批准前不应注入黑话和人格补丁
  const beforeApprove = adapter.beforeReply({ chatType: 'group', targetId: '10001', userId: 'u1', query: '这何意味啊好困想看电子榨菜' });
  assert.equal(beforeApprove.jargon.length, 0);
  assert.equal(beforeApprove.personaDelta, '');

  // 4. 通过 API 批量批准黑话与表达，并批准人格提案（自动创建备份）
  await adapter.handleApiRequest({
    method: 'POST',
    path: '/reviews/batch',
    body: { type: 'jargon', ids: pendingReviews.body.jargon.map(x => x.id), action: 'approve' },
  });
  const styleId = pendingReviews.body.styles[0].id;
  await adapter.handleApiRequest({ method: 'POST', path: `/styles/${styleId}/approve` });

  const personaId = pendingReviews.body.persona[0].id;
  const approvePersonaRes = await adapter.handleApiRequest({ method: 'POST', path: `/persona/reviews/${personaId}/approve` });
  assert.ok(approvePersonaRes.body.backup?.id, 'approving persona must create a backup snapshot');

  // 5. 批准后回复前注入应完整命中黑话、Few-shot、人格微调与好感度，并累加 use_count
  const afterApprove = adapter.beforeReply({ chatType: 'group', targetId: '10001', userId: 'u1', query: '何意味啊好困想刷手机看电子榨菜' });
  assert.equal(afterApprove.jargon.length, 2);
  assert.equal(afterApprove.styles.length, 1);
  assert.ok(afterApprove.personaDelta.includes('深夜更轻柔哄睡'));
  assert.ok(afterApprove.socialContext.includes('小明'));
  assert.ok(afterApprove.promptBlock.includes('顺嘴能用的梗：'));

  // 防复读冷却：同一表达立刻再查询时处于冷却期，不重复注入
  const secondTurn = adapter.beforeReply({ chatType: 'group', targetId: '10001', userId: 'u1', query: '好困想刷手机' });
  assert.equal(secondTurn.styles.length, 0, 'style sample should respect anti-repeat cooldown');

  // 验证真实 use_count > 0
  const usedStyle = adapter.engine.store.listStyleSamples({ status: 'approved' }).find(s => s.id === styleId);
  assert.equal(usedStyle.use_count, 1);

  // 6. 恢复人格快照 -> 补丁应回滚为 reverted
  const backupId = approvePersonaRes.body.backup.id;
  const restoreRes = await adapter.handleApiRequest({ method: 'POST', path: `/persona/backups/${backupId}/restore` });
  assert.equal(restoreRes.body.activeCount, 0);
  const afterRestore = adapter.beforeReply({ chatType: 'group', targetId: '10001', userId: 'u1', query: '晚安' });
  assert.equal(afterRestore.personaDelta, '');

  // 7. 聊天内快捷教学 /remember
  const taught = adapter.rememberExpression({ chatType: 'private', targetId: '8888', situation: '被夸奖', label: '嘿嘿哪里哪里', exampleReply: '嘿嘿被你夸得尾巴都要翘起来啦' });
  assert.equal(taught.status, 'approved');

  // 8. 历史 learning_cards 迁移清洗（兼容 dafeiyu.sqlite 的 situation/source_quote 字段）
  const migRes = await adapter.handleApiRequest({ method: 'POST', path: '/migrate-legacy' });
  assert.equal(migRes.body.jargonImported, 1);
  assert.equal(migRes.body.styleImported, 2);
  const noisy = adapter.engine.store.listStyleSamples({ keyword: '得用电脑' })[0];
  assert.equal(noisy.status, 'pending', 'noisy long sentence from legacy cards should be routed to pending review');

  const legacyWithSituation = adapter.migrateLegacyLearningCards([
    { kind: 'phrase', label: '冲冲冲', meaning: '加油打气', situation: '准备干活', source_quote: '走起冲冲冲', status: 'active', source_type: 'chat' },
  ]);
  assert.equal(legacyWithSituation.styleImported, 1);
  const migratedStyle = adapter.engine.store.listStyleSamples({ keyword: '冲冲冲' })[0];
  assert.equal(migratedStyle.situation, '准备干活');
  assert.equal(migratedStyle.example_reply, '走起冲冲冲');

  // 9. 配置保存不覆盖已隐藏的 apiKey，且 ASCII 黑话按词边界匹配、表达尊重 avoid_in
  const adapterWithSecret = createCompanionLearningAdapter({
    dbPath: ':memory:',
    config: { summaryProvider: { baseUrl: 'http://127.0.0.1:3020/v1', apiKey: 'real-secret-key', model: 'hy4flash' } },
  });
  const cfgResp = await adapterWithSecret.handleApiRequest({ method: 'GET', path: '/config' });
  assert.equal(cfgResp.body.config.summaryProvider.apiKey, '***');
  await adapterWithSecret.handleApiRequest({ method: 'PUT', path: '/config', body: { ...cfgResp.body.config, batchMinMessages: 1 } });
  assert.equal(adapterWithSecret.engine.getConfig().summaryProvider.apiKey, 'real-secret-key');
  assert.equal(adapterWithSecret.engine.getConfig().batchMinMessages, 2);

  adapterWithSecret.engine.store.upsertJargon({ term: 'emo', meaning: '情绪低落', isGlobal: true, status: 'approved' });
  const noFalseHit = adapterWithSecret.beforeReply({ query: 'please check memory demo remote', recordUse: false });
  assert.equal(noFalseHit.jargon.length, 0, 'ASCII jargon emo must not false-match memory/demo/remote');
  const realHit = adapterWithSecret.beforeReply({ query: '今天有点emo啊', recordUse: false });
  assert.equal(realHit.jargon.length, 1);

  adapterWithSecret.engine.store.upsertStyleSample({
    kind: 'expression',
    situation: '吐槽打游戏',
    label: '哈哈笑死我了',
    meaning: '轻松玩梗',
    avoidIn: '严肃求助、对方难过时',
    status: 'approved',
  });
  const blockedOnSad = adapterWithSecret.beforeReply({ query: '我今天好难过哭了，帮我查一下报错', recordUse: false });
  assert.equal(blockedOnSad.styles.length, 0, 'style with serious/sad avoid_in should be suppressed');

  const missingPersonaApprove = await adapterWithSecret.handleApiRequest({ method: 'POST', path: '/persona/reviews/nonexistent/approve' });
  assert.equal(missingPersonaApprove.status, 404);

  const safeAff = adapterWithSecret.engine.store.upsertAffection({ scopeId: 'private:1', userId: '1', absoluteScore: Number.NaN });
  assert.equal(Number.isFinite(safeAff.score), true);

  await adapterWithSecret.close();
  await adapter.close();
});

test('Tieba browsing feeds Learning Engine v2 review queue directly and retires legacy learning_cards', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dfy-tb-learn-'));
  const store = new DafeiyuStore(dir);
  const adapter = createCompanionLearningAdapter({ dbPath: ':memory:', enableTimers: false });
  try {
    // 1. 直接验证 ingestTiebaLearning（黑话入 learn_jargon，表达入 learn_style_samples，均进 pending 审查队列，且不污染好感度）
    const j = adapter.ingestTiebaLearning({
      bar: '图拉丁',
      kind: 'slang',
      label: '捡漏神机',
      situation: '花小钱买到高配二手硬件',
      meaning: '性价比极高的二手电脑配件',
      sourceQuote: '这波捡漏神机直接起飞',
    });
    assert.equal(j.type, 'jargon');
    assert.equal(j.status, 'pending');
    assert.equal(j.scope_id, 'tieba:图拉丁');

    const st = adapter.ingestTiebaLearning({
      bar: '抗压背锅',
      kind: 'phrase',
      label: '先学会挨骂',
      situation: '刚进老贴吧围观',
      meaning: '自嘲刚来先看热闹',
      sourceQuote: '刚来只能先学会挨骂',
    });
    assert.equal(st.type, 'style');
    assert.equal(st.status, 'pending');
    assert.equal(adapter.engine.store.listAffection({}).length, 0, '贴吧学习绝不污染 QQ 社交好感度');

    // 验证贴吧高赞思维套路（few_shot）全局生效，且召回时同时呈现情境、思维套路与神回复示范
    const fsItem = adapter.ingestTiebaLearning({
      bar: '孙笑川',
      kind: 'few_shot',
      label: '顺字面反讽拆台',
      situation: '有人提离谱自拍或规范要求',
      meaning: '不正面配合，顺着字面条件硬凑一个极度反差的抽象梗',
      exampleUser: '请参考证件照要求发一张正面比耶照片',
      sourceQuote: '直接甩一张孙笑川西装蹲比耶',
      globalStyle: true,
      confidence: 0.92,
    });
    assert.equal(fsItem.scope_id, 'global', '贴吧学到的思维套路应全局共享给大肥鱼吧和 QQ');
    adapter.engine.store.updateStyleStatus(fsItem.id, 'approved');
    const inj = adapter.beforeReply({ scopeId: 'tieba:大肥鱼', query: '发一张正面比耶照片', recordUse: false });
    assert.ok(inj.promptBlock.includes('顺着字面条件硬凑'), '跨吧召回的 few_shot 应包含拆解后的思维套路');
    assert.ok(inj.promptBlock.includes('孙笑川西装蹲比耶'), '跨吧召回的 few_shot 应包含高赞神回复范例');

    // 验证第二层元归纳：从贴吧案例蒸馏出「按语境召回的招式卡片」(learn_style_samples, source_type='mindset')，
    // 不再污染常驻人设；严肃/低落/短回复/无关话题不触发，匹配触发语境才按需 Top-1 软注入
    const adapterDistill = createCompanionLearningAdapter({
      dbPath: ':memory:',
      enableTimers: false,
      llmJson: async () => ({
        proposals: [{
          title: '结构类比降维',
          trigger_cues: '对方聊宏大名场面、离谱翻车或晒离谱操作时',
          trigger_examples: ['这个宏大名场面真是太离谱翻车了', '刚才那个名场面直接笑死我了'],
          tactic: '联想猫鼠队等童年动画同构画面降维打击',
          demo: '这不就是汤姆踩滑板飞出去那集吗',
          avoid_in: '严肃求助、对方难过、技术排查、短回复',
          confidence: 0.9,
        }],
      }),
    });
    adapterDistill.ingestTiebaLearning({ bar: '孙笑川', kind: 'few_shot', label: '顺字面反讽拆台', situation: '提离谱要求', meaning: '字面反杀', sourceQuote: '甩孙笑川比耶', globalStyle: true });
    adapterDistill.ingestTiebaLearning({ bar: '大肥鱼', kind: 'few_shot', label: '猫鼠队上大分', situation: '聊名场面', meaning: '动画同构降维', sourceQuote: '猫和老鼠经典翻车图', globalStyle: true });
    const dRes = await adapterDistill.engine.distillMindsets({ minSamples: 2 });
    assert.equal(dRes.ok, true);
    assert.equal(dRes.created, 1, '元归纳应生成 1 条按语境召回的招式卡片');
    assert.equal(dRes.items[0].source_type, 'mindset', '招式卡片应写入 learn_style_samples 且标记 source_type=mindset');
    assert.equal(adapterDistill.engine.store.listPersonaReviews({ status: 'pending' }).length, 0, '招式卡片不应再污染常驻人格审查队列');
    adapterDistill.engine.store.updateStyleStatus(dRes.items[0].id, 'approved');
    const unrelatedInj = adapterDistill.beforeReply({ scopeId: 'tieba:大肥鱼', query: '完全不相关的新话题今天吃拉面', recordUse: false });
    assert.ok(!unrelatedInj.promptBlock.includes('结构类比降维'), '无关话题不应盲目注入招式卡片');
    const sadInj = adapterDistill.beforeReply({ scopeId: 'private:10086', query: '考砸了，这个名场面太离谱翻车了好难过', recordUse: false });
    assert.ok(!sadInj.promptBlock.includes('结构类比降维'), '情绪低落/考砸语境应 0ms 硬短路，绝不注入抖机灵招式');
    const matchedInj = adapterDistill.beforeReply({ scopeId: 'tieba:大肥鱼', query: '这个宏大名场面真是太离谱翻车了', recordUse: false });
    assert.ok(matchedInj.promptBlock.includes('顺手接话角度') && matchedInj.promptBlock.includes('结构类比降维'), '匹配触发语境时应按需软注入招式卡片');
    await adapterDistill.close();

    // 2. 验证 ProactiveEngine.runIdleTiebaBrowse 写入 v2 且不再写旧表 learning_cards
    store.updateSettings({
      tieba: { enabled: true, bars: ['图拉丁'], learning_bars: ['图拉丁'] },
      proactive: { enabled: true, idle_learn_enabled: true },
    });
    const life = new LifeEngine({ store });
    const fakeTieba = {
      canLearnBar: () => true,
      canReplyBar: () => ({ ok: false }),
      getBarAtmosphereExamples: () => [],
      listBar: async () => ({ threads: [{ thread_id: '99999', title: '图吧新梗测试帖', reply_count: 5 }] }),
      readThread: async () => ({
        bar: '图拉丁',
        title: '图吧新梗测试帖',
        url: 'https://tieba.baidu.com/p/99999',
        posts: [{ floor: 1, author: '吧友A', text: '百元神机又立功了' }],
      }),
    };
    const proactive = new ProactiveEngine({
      store,
      life,
      learningAdapter: adapter,
      tieba: fakeTieba,
      onebot: { connected: false },
      sendToModel: async () => '',
      llmCall: async () => JSON.stringify({
        summary: '刷到吧友在晒百元神机',
        worth_sharing: false,
        learned_expression: {
          kind: 'slang',
          situation: '组装极低预算电脑',
          label: '百元神机',
          meaning: '一百块装出的高性价比整机',
          avoid_in: '严肃求助',
          source_quote: '百元神机又立功了',
        },
      }),
    });

    const browseRes = await proactive.runIdleTiebaBrowse({ manual: true, bar: '图拉丁', share: false });
    assert.equal(browseRes.ok, true);
    assert.equal(browseRes.learned?.label, '百元神机');
    assert.equal(browseRes.learned?.status, 'pending');
    assert.equal(store.listLearningCards({ limit: 20 }).length, 0, '挂载 learningAdapter 后不再写入旧表 learning_cards');
    const pendingJargons = adapter.engine.store.listJargon({ status: 'pending', keyword: '百元神机' });
    assert.equal(pendingJargons.length, 1);
    assert.equal(pendingJargons[0].source_type, 'tieba');

    // 3. 验证 MemoryEngine({ delegateLearning: true }) 停用旧版学习规则注入与写入
    store.addLearningCard({ label: '旧表达残留', situation: '闲聊', meaning: '不应再被注入', forceActive: true });
    const mem = new MemoryEngine({ store, delegateLearning: true });
    const pack = mem.buildMemoryPack('10001', '闲聊一下');
    assert.ok(!pack.includes('旧表达残留'), 'delegateLearning=true 时绝不再注入旧版 learning_cards');

    // 4. 防 AI 自我学习循环：mineStyleBatch 绝不把 assistant 自身发言喂给提炼器，且拦截自说自话复读
    let capturedStylePrompt = '';
    const antiEchoAdapter = createCompanionLearningAdapter({
      dbPath: ':memory:',
      enableTimers: false,
      config: { batchMinMessages: 2, jargonEnabled: false, personaEvolutionEnabled: false },
      llmJson: async ({ userPrompt }) => {
        capturedStylePrompt = userPrompt;
        return {
          items: [
            { kind: 'expression', situation: '调子任务', label: '派个小弟', example_reply: '派个小弟去翻相册', meaning: '自言自语', confidence: 0.9 },
            { kind: 'expression', situation: '聊游戏', label: '这波血赚', example_user: '今天抽卡这波血赚', meaning: '开心赚到', confidence: 0.85 },
          ],
        };
      },
    });
    antiEchoAdapter.ingestMessage({ chatType: 'private', targetId: '100', userId: '100', userName: '主人', role: 'user', content: '今天抽卡这波血赚' });
    antiEchoAdapter.ingestMessage({ chatType: 'private', targetId: '100', userId: 'assistant', userName: '大肥鱼', role: 'assistant', content: '那我派个小弟去翻相册，本鱼手脚齐啦' });
    antiEchoAdapter.ingestMessage({ chatType: 'private', targetId: '100', userId: '100', userName: '主人', role: 'user', content: '哈哈哈真不错' });
    await antiEchoAdapter.engine.runLearningCycle({ force: true });

    assert.ok(!capturedStylePrompt.includes('派个小弟'), '表达提炼器输入绝不能包含大肥鱼自己的 assistant 回复');
    assert.ok(!capturedStylePrompt.includes('本鱼手脚齐'), '表达提炼器输入绝不能包含 assistant 文本');
    const minedStyles = antiEchoAdapter.engine.store.listStyleSamples({ limit: 20 });
    assert.equal(minedStyles.some(s => s.label === '派个小弟'), false, '自循环台词必须被硬拦截');
    assert.equal(minedStyles.some(s => s.label === '这波血赚'), true, '真实人类发言中的表达应正常进待审队列');
    await antiEchoAdapter.close();
  } finally {
    await adapter.close();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Learning Engine v2 vector integration: zero-overlap style recall, jargon semantic assist, style dedup & rebuild API', async () => {
  // 4D 语义向量模拟：dim0=催促/太晚, dim1=划算/血赚, dim2=提前唱衰/贷款, dim3=无关技术
  let embedCalls = 0;
  const mockEmbedder = async (text) => {
    embedCalls++;
    const s = String(text || '');
    if (s.includes('太晚') || s.includes('黄花菜') || s.includes('打一半')) return Float32Array.from([0.98, 0.05, 0.02, 0.02]);
    if (s.includes('划算') || s.includes('纯赚') || s.includes('便宜')) return Float32Array.from([0.05, 0.98, 0.02, 0.02]);
    if (s.includes('贷款') || s.includes('提前预设胜负') || s.includes('提前算输赢')) return Float32Array.from([0.02, 0.05, 0.98, 0.02]);
    return Float32Array.from([0.02, 0.02, 0.02, 0.99]);
  };

  const adapter = createCompanionLearningAdapter({
    dbPath: ':memory:',
    enableTimers: false,
    embedder: mockEmbedder,
    config: {
      batchMinMessages: 2,
      personaEvolutionEnabled: false,
      jargonEnabled: true,
      styleEnabled: true,
      styleMinVectorScore: 0.5,
      jargonSemanticThreshold: 0.7,
      styleDedupThreshold: 0.87,
    },
    llmJson: async ({ systemPrompt }) => {
      if (systemPrompt.includes('Few-shot')) {
        return {
          items: [
            { kind: 'expression', situation: '吐槽反应慢', label: '都打一半了才发', example_user: '怎么打一半了才发', meaning: '吐槽对方动作太晚', confidence: 0.88 },
          ],
        };
      }
      return { items: [] };
    },
  });

  try {
    // 1. 写入表达与黑话并重建向量
    adapter.engine.store.upsertStyleSample({
      kind: 'expression',
      scopeId: 'global',
      situation: '日常聊天',
      label: '半决赛打一半才发',
      meaning: '吐槽对方动作太晚',
      status: 'approved',
      sourceType: 'manual',
    });
    adapter.engine.store.upsertStyleSample({
      kind: 'expression',
      scopeId: 'global',
      situation: '日常聊天',
      label: '纯赚了',
      meaning: '白得好处感觉很划算',
      status: 'approved',
      sourceType: 'manual',
    });
    adapter.engine.store.upsertJargon({
      term: '贷款',
      scopeId: 'global',
      isGlobal: true,
      meaning: '比赛还没打就提前预设胜负',
      status: 'approved',
      sourceType: 'manual',
    });

    const rebuildRes = await adapter.handleApiRequest({ method: 'POST', path: '/rebuild-vectors', body: { force: false } });
    assert.equal(rebuildRes.status, 200);
    assert.equal(rebuildRes.body.ok, true);
    assert.equal(rebuildRes.body.styleDone, 2);
    assert.equal(rebuildRes.body.jargonDone, 1);

    const stats = adapter.engine.store.getStats();
    assert.equal(stats.styleVectors, 2);
    assert.equal(stats.jargonVectors, 1);

    // 2. 零词面重叠的语义表达召回（"黄花菜都凉了" -> "半决赛打一半才发"）
    const styleHit = await adapter.beforeReplyAsync({
      scopeId: 'global',
      query: '黄花菜都凉了',
      recordUse: false,
    });
    assert.equal(styleHit.vectorUsed, true);
    assert.equal(styleHit.styles.length, 1);
    assert.equal(styleHit.styles[0].label, '半决赛打一半才发');

    // 3. 无关技术句应被向量阈值过滤掉（0 误触）
    const noHit = await adapter.beforeReplyAsync({
      scopeId: 'global',
      query: 'TCP滑动窗口协议调优',
      recordUse: false,
    });
    assert.equal(noHit.styles.length, 0);
    assert.equal(noHit.jargon.length, 0);

    // 4. 零额外推理复用外部 queryVector（不增加 embedCalls）
    const callsBeforeReuse = embedCalls;
    const reused = await adapter.beforeReplyAsync({
      scopeId: 'global',
      query: '比赛还没打就提前算输赢',
      queryVector: Float32Array.from([0.02, 0.05, 0.98, 0.02]),
      recordUse: false,
    });
    assert.equal(embedCalls, callsBeforeReuse, '传入 queryVector 时不应重复请求 embedding');
    assert.equal(reused.jargon.some(j => j.term === '贷款'), true, '高置信度语义补召回命中黑话「贷款」');

    // 5. 语义去重：mineStyleBatch 遇到同义表达应跳过，不重复建条目
    adapter.ingestMessage({ chatType: 'private', targetId: '1', userId: '1', role: 'user', content: '怎么打一半了才发呀' });
    adapter.ingestMessage({ chatType: 'private', targetId: '1', userId: '1', role: 'user', content: '真的动作太晚了' });
    const cycleRes = await adapter.engine.runLearningCycle({ scopeId: 'private:1', force: true });
    assert.equal(cycleRes.styleCreated, 0, '语义相似度 >= 0.87 的同义表达应被去重跳过');
  } finally {
    await adapter.close();
  }
});
