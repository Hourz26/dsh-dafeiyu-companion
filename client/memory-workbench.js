/**
 * 大肥鱼记忆工作台前端模块（极简半透毛玻璃风格，零外部依赖）
 * 挂载方式：mountMemoryWorkbench(containerEl, { apiBase: '/api/memory', personaId: 'default' })
 */

const WORKBENCH_STYLE_ID = 'dfy-memory-workbench-styles';

function injectStyles() {
  if (typeof document === 'undefined' || document.getElementById(WORKBENCH_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = WORKBENCH_STYLE_ID;
  style.textContent = `
    .dfy-mem-root { font-family: system-ui, -apple-system, sans-serif; color: inherit; display: flex; flex-direction: column; gap: 12px; }
    .dfy-mem-glass {
      background: rgba(255, 255, 255, 0.08);
      backdrop-filter: blur(16px);
      -webkit-backdrop-filter: blur(16px);
      border: 1px solid rgba(255, 255, 255, 0.16);
      border-radius: 16px;
      padding: 16px;
    }
    .dfy-mem-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
    .dfy-mem-tabs { display: flex; gap: 6px; flex-wrap: wrap; }
    .dfy-mem-btn {
      background: rgba(255, 255, 255, 0.1);
      border: 1px solid rgba(255, 255, 255, 0.18);
      color: inherit;
      border-radius: 10px;
      padding: 6px 12px;
      font-size: 13px;
      cursor: pointer;
      transition: background 0.15s ease;
    }
    .dfy-mem-btn:hover { background: rgba(255, 255, 255, 0.18); }
    .dfy-mem-btn.active { background: rgba(56, 139, 253, 0.28); border-color: rgba(56, 139, 253, 0.6); }
    .dfy-mem-input, .dfy-mem-select {
      background: rgba(0, 0, 0, 0.18);
      border: 1px solid rgba(255, 255, 255, 0.16);
      color: inherit;
      border-radius: 10px;
      padding: 7px 10px;
      font-size: 13px;
      outline: none;
    }
    .dfy-mem-list { display: flex; flex-direction: column; gap: 8px; max-height: 360px; overflow-y: auto; }
    .dfy-mem-card {
      background: rgba(255, 255, 255, 0.05);
      border: 1px solid rgba(255, 255, 255, 0.12);
      border-radius: 12px;
      padding: 10px 12px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .dfy-mem-meta { font-size: 12px; opacity: 0.72; display: flex; gap: 10px; flex-wrap: wrap; }
    .dfy-mem-canvas { width: 100%; height: 320px; border-radius: 12px; background: rgba(0, 0, 0, 0.16); cursor: grab; display: block; }
  `;
  document.head.appendChild(style);
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function createGraphRenderer(canvas, graphData) {
  const ctx = canvas?.getContext?.('2d');
  if (!ctx) return { setMode() {}, destroy() {} };
  const dpr = window.devicePixelRatio || 1;
  let width = canvas.clientWidth || 560;
  let height = canvas.clientHeight || 320;
  canvas.width = width * dpr;
  canvas.height = height * dpr;
  ctx.scale(dpr, dpr);

  const nodes = (graphData.nodes || []).map((n, idx, arr) => {
    const angle = (idx / Math.max(1, arr.length)) * Math.PI * 2;
    const phi = Math.acos(1 - (2 * (idx + 0.5)) / Math.max(1, arr.length));
    const r = 110;
    return {
      ...n,
      x2d: width / 2 + Math.cos(angle) * Math.min(width, height) * 0.34,
      y2d: height / 2 + Math.sin(angle) * Math.min(width, height) * 0.34,
      x3d: r * Math.sin(phi) * Math.cos(angle),
      y3d: r * Math.cos(phi),
      z3d: r * Math.sin(phi) * Math.sin(angle),
    };
  });

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const edges = graphData.edges || [];
  let mode = '2d';
  let rotY = 0.4;
  let rotX = 0.25;
  let dragging = false;
  let lastX = 0;
  let lastY = 0;

  function project(n) {
    if (mode === '2d') return { x: n.x2d, y: n.y2d, scale: 1 };
    const cosY = Math.cos(rotY);
    const sinY = Math.sin(rotY);
    const cosX = Math.cos(rotX);
    const sinX = Math.sin(rotX);
    const x1 = n.x3d * cosY - n.z3d * sinY;
    const z1 = n.x3d * sinY + n.z3d * cosY;
    const y2 = n.y3d * cosX - z1 * sinX;
    const z2 = n.y3d * sinX + z1 * cosX;
    const fov = 340;
    const scale = fov / (fov + z2 + 160);
    return { x: width / 2 + x1 * scale, y: height / 2 + y2 * scale, scale };
  }

  function draw() {
    ctx.clearRect(0, 0, width, height);
    if (!nodes.length) {
      ctx.fillStyle = 'rgba(200, 210, 225, 0.65)';
      ctx.font = '13px system-ui';
      ctx.textAlign = 'center';
      ctx.fillText('暂无图谱实体，聊几轮并总结后会自动生成', width / 2, height / 2);
      return;
    }

    const projected = new Map();
    for (const n of nodes) projected.set(n.id, project(n));

    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(155, 195, 255, 0.35)';
    for (const e of edges) {
      const a = projected.get(e.source);
      const b = projected.get(e.target);
      if (!a || !b) continue;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();

      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      ctx.fillStyle = 'rgba(200, 215, 235, 0.72)';
      ctx.font = '11px system-ui';
      ctx.textAlign = 'center';
      ctx.fillText(e.relation, mx, my - 3);
    }

    const sorted = [...nodes].sort((a, b) => projected.get(a.id).scale - projected.get(b.id).scale);
    for (const n of sorted) {
      const p = projected.get(n.id);
      const radius = Math.max(5, Math.min(14, (5 + n.weight * 1.4) * p.scale));
      ctx.beginPath();
      ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(92, 168, 255, 0.85)';
      ctx.fill();
      ctx.fillStyle = 'rgba(240, 245, 255, 0.92)';
      ctx.font = `${Math.max(11, Math.round(12 * p.scale))}px system-ui`;
      ctx.textAlign = 'center';
      ctx.fillText(n.name, p.x, p.y - radius - 5);
    }
  }

  const onDown = (e) => {
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
  };
  const onUp = () => {
    dragging = false;
  };
  const onMove = (e) => {
    if (!dragging || mode !== '3d') return;
    rotY += (e.clientX - lastX) * 0.01;
    rotX += (e.clientY - lastY) * 0.01;
    lastX = e.clientX;
    lastY = e.clientY;
    draw();
  };

  canvas.addEventListener('pointerdown', onDown);
  window.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointermove', onMove);

  draw();

  return {
    setMode(nextMode) {
      mode = nextMode === '3d' ? '3d' : '2d';
      draw();
    },
    destroy() {
      canvas.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointermove', onMove);
    },
  };
}

export function mountMemoryWorkbench(container, { apiBase = '/api/memory', personaId = 'default', profileId = '' } = {}) {
  injectStyles();

  const state = {
    expanded: false,
    activeTab: 'items',
    graphMode: '2d',
    health: null,
    config: null,
    items: [],
    keyword: '',
    recallResult: null,
    traces: [],
    grants: [],
    error: '',
  };
  let activeGraphRenderer = null;
  let disposed = false;

  function cleanupGraph() {
    if (activeGraphRenderer) {
      try { activeGraphRenderer.destroy(); } catch {}
      activeGraphRenderer = null;
    }
  }

  async function api(path, options = {}) {
    const baseHeaders = { 'Content-Type': 'application/json' };
    if (profileId) baseHeaders['X-Dafeiyu-Profile'] = profileId;
    const res = await fetch(`${apiBase}${path}`, {
      ...options,
      headers: { ...baseHeaders, ...(options.headers || {}) },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }

  async function runSafe(fn) {
    try {
      state.error = '';
      await fn();
    } catch (err) {
      state.error = String(err?.message || err || '请求失败');
      if (!disposed) await render();
    }
  }

  async function refreshBase() {
    const [health, config] = await Promise.all([api('/health'), api('/config')]);
    state.health = health;
    state.config = config;
  }

  async function refreshTab() {
    if (!state.expanded) return;
    if (state.activeTab === 'items') {
      const q = new URLSearchParams({ personaId, limit: '60' });
      if (state.keyword) q.set('keyword', state.keyword);
      const data = await api(`/items?${q.toString()}`);
      state.items = data.items || [];
    } else if (state.activeTab === 'diagnostics') {
      const [tData, gData] = await Promise.all([api(`/traces?personaId=${encodeURIComponent(personaId)}&limit=20`), api('/grants')]);
      state.traces = tData.traces || [];
      state.grants = gData.grants || [];
    }
  }

  async function render() {
    if (disposed) return;
    cleanupGraph();
    const h = state.health || {};
    const c = state.config || {};

    container.innerHTML = `
      <div class="dfy-mem-root">
        ${state.error ? `<div class="dfy-mem-glass" style="border-color:rgba(255,99,99,0.5);color:#ff9b9b;font-size:12px;">操作失败：${escapeHtml(state.error)}</div>` : ''}
        <div class="dfy-mem-glass">
          <div class="dfy-mem-row">
            <div>
              <strong>长期记忆引擎</strong>
              <div class="dfy-mem-meta">
                <span>核心钉选 ${Number(h.pinnedMemories ?? 0)}</span>
                <span>动态记忆 ${Number(h.activeMemories ?? 0)}</span>
                <span>待总结 ${Number(h.pendingTurns ?? 0)}</span>
                <span>图谱节点 ${Number(h.entityCount ?? 0)}</span>
              </div>
            </div>
            <div class="dfy-mem-row">
              <select class="dfy-mem-select" data-action="scope">
                <option value="session" ${c.scopeMode === 'session' ? 'selected' : ''}>按会话隔离</option>
                <option value="user" ${c.scopeMode === 'user' ? 'selected' : ''}>按用户聚合</option>
                <option value="persona" ${c.scopeMode === 'persona' ? 'selected' : ''}>按人设共享</option>
              </select>
              <select class="dfy-mem-select" data-action="freq">
                <option value="lean" ${c.summaryFrequency === 'lean' ? 'selected' : ''}>精简总结</option>
                <option value="standard" ${c.summaryFrequency === 'standard' ? 'selected' : ''}>标准总结</option>
                <option value="dense" ${c.summaryFrequency === 'dense' ? 'selected' : ''}>密集总结</option>
              </select>
              <button class="dfy-mem-btn" data-action="toggle-workbench">${state.expanded ? '收起工作台' : '展开记忆工作台'}</button>
            </div>
          </div>
        </div>

        ${
          state.expanded
            ? `
          <div class="dfy-mem-glass">
            <div class="dfy-mem-row" style="margin-bottom: 12px;">
              <div class="dfy-mem-tabs">
                <button class="dfy-mem-btn ${state.activeTab === 'items' ? 'active' : ''}" data-tab="items">记忆管理</button>
                <button class="dfy-mem-btn ${state.activeTab === 'recall' ? 'active' : ''}" data-tab="recall">召回测试</button>
                <button class="dfy-mem-btn ${state.activeTab === 'graph' ? 'active' : ''}" data-tab="graph">知识图谱</button>
                <button class="dfy-mem-btn ${state.activeTab === 'diagnostics' ? 'active' : ''}" data-tab="diagnostics">诊断与授权</button>
              </div>
              <div class="dfy-mem-row">
                <button class="dfy-mem-btn" data-action="summarize-now">立即总结</button>
                <button class="dfy-mem-btn" data-action="run-maintenance">执行衰减清理</button>
              </div>
            </div>
            <div data-role="tab-body"></div>
          </div>`
            : ''
        }
      </div>
    `;

    container.querySelector('[data-action="scope"]')?.addEventListener('change', (e) => runSafe(async () => {
      await api('/config', { method: 'PUT', body: JSON.stringify({ scopeMode: e.target.value }) });
      await refreshBase();
      await render();
    }));
    container.querySelector('[data-action="freq"]')?.addEventListener('change', (e) => runSafe(async () => {
      await api('/config', { method: 'PUT', body: JSON.stringify({ summaryFrequency: e.target.value }) });
      await refreshBase();
      await render();
    }));
    container.querySelector('[data-action="toggle-workbench"]')?.addEventListener('click', () => runSafe(async () => {
      state.expanded = !state.expanded;
      await refreshTab();
      await render();
    }));
    container.querySelectorAll('[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => runSafe(async () => {
        state.activeTab = btn.dataset.tab;
        await refreshTab();
        await render();
      }));
    });
    container.querySelector('[data-action="summarize-now"]')?.addEventListener('click', () => runSafe(async () => {
      await api('/summarize', { method: 'POST', body: JSON.stringify({ personaId }) });
      await refreshBase();
      await refreshTab();
      await render();
    }));
    container.querySelector('[data-action="run-maintenance"]')?.addEventListener('click', () => runSafe(async () => {
      await api('/maintenance', { method: 'POST', body: JSON.stringify({}) });
      await refreshBase();
      await refreshTab();
      await render();
    }));

    if (state.expanded) {
      await renderTabBody(container.querySelector('[data-role="tab-body"]'));
    }
  }

  async function renderTabBody(bodyEl) {
    if (!bodyEl || disposed) return;

    if (state.activeTab === 'items') {
      bodyEl.innerHTML = `
        <div class="dfy-mem-row" style="margin-bottom: 10px;">
          <input class="dfy-mem-input" style="flex:1;" data-role="search" placeholder="搜索记忆关键词" value="${escapeHtml(state.keyword)}" />
          <button class="dfy-mem-btn" data-action="search">搜索</button>
        </div>
        <div class="dfy-mem-row" style="margin-bottom: 12px;">
          <input class="dfy-mem-input" style="flex:1;" data-role="new-content" placeholder="新增一条钉选核心记忆或动态记忆" />
          <select class="dfy-mem-select" data-role="new-layer">
            <option value="pinned">钉选核心</option>
            <option value="dynamic">动态记忆</option>
          </select>
          <button class="dfy-mem-btn" data-action="add-item">保存</button>
        </div>
        <div class="dfy-mem-list">
          ${state.items
            .map(
              (m) => `
            <div class="dfy-mem-card">
              <div>${escapeHtml(m.content)}</div>
              <div class="dfy-mem-row">
                <div class="dfy-mem-meta">
                  <span>${m.layer === 'pinned' ? '核心钉选' : escapeHtml(m.memoryType || 'dynamic')}</span>
                  <span>权重 ${escapeHtml(m.strength ?? 0)}</span>
                  <span>命中 ${Number(m.accessCount ?? 0)} 次</span>
                </div>
                <div class="dfy-mem-row">
                  ${
                    m.layer === 'dynamic'
                      ? `<button class="dfy-mem-btn" data-lock="${escapeHtml(m.id)}" data-locked="${m.isLocked ? '1' : '0'}">${m.isLocked ? '取消锁定' : '锁定永不衰减'}</button>`
                      : ''
                  }
                  <button class="dfy-mem-btn" data-del="${escapeHtml(m.id)}">删除</button>
                </div>
              </div>
            </div>`
            )
            .join('') || '<div class="dfy-mem-meta">暂无记忆条目</div>'}
        </div>
      `;

      bodyEl.querySelector('[data-action="search"]')?.addEventListener('click', () => runSafe(async () => {
        state.keyword = bodyEl.querySelector('[data-role="search"]').value.trim();
        await refreshTab();
        await render();
      }));
      bodyEl.querySelector('[data-action="add-item"]')?.addEventListener('click', () => runSafe(async () => {
        const content = bodyEl.querySelector('[data-role="new-content"]').value.trim();
        const layer = bodyEl.querySelector('[data-role="new-layer"]').value;
        if (!content) return;
        await api('/items', {
          method: 'POST',
          body: JSON.stringify({ personaId, sessionId: 'global', layer, content }),
        });
        await refreshBase();
        await refreshTab();
        await render();
      }));
      bodyEl.querySelectorAll('[data-lock]').forEach((btn) => {
        btn.addEventListener('click', () => runSafe(async () => {
          const item = state.items.find((x) => x.id === btn.dataset.lock);
          if (!item) return;
          await api('/items', {
            method: 'POST',
            body: JSON.stringify({ ...item, isLocked: !item.isLocked }),
          });
          await refreshTab();
          await render();
        }));
      });
      bodyEl.querySelectorAll('[data-del]').forEach((btn) => {
        btn.addEventListener('click', () => runSafe(async () => {
          await api(`/items/${encodeURIComponent(btn.dataset.del)}`, { method: 'DELETE' });
          await refreshBase();
          await refreshTab();
          await render();
        }));
      });
      return;
    }

    if (state.activeTab === 'recall') {
      const r = state.recallResult;
      bodyEl.innerHTML = `
        <div class="dfy-mem-row" style="margin-bottom: 12px;">
          <input class="dfy-mem-input" style="flex:1;" data-role="recall-query" placeholder="换种说法测试能否命中，例如：周六几点碰头？" />
          <button class="dfy-mem-btn" data-action="run-recall">测试召回</button>
        </div>
        ${
          r
            ? `<div class="dfy-mem-list">
                <div class="dfy-mem-meta">耗时 ${Number(r.latencyMs ?? 0)}ms · 钉选 ${(r.pinned || []).length} 条 · 动态命中 ${(r.recalled || []).length} 条</div>
                ${(r.recalled || [])
                  .map(
                    (m) => `
                  <div class="dfy-mem-card">
                    <div>${escapeHtml(m.content)}</div>
                    <div class="dfy-mem-meta">
                      <span>总分 ${escapeHtml(m.scores?.final ?? 0)}</span>
                      <span>语义 ${escapeHtml(m.scores?.semantic ?? 0)}</span>
                      <span>权重 ${escapeHtml(m.scores?.strength ?? 0)}</span>
                      <span>图谱加权 ${escapeHtml(m.scores?.graphBoost ?? 0)}</span>
                    </div>
                  </div>`
                  )
                  .join('')}
              </div>`
            : '<div class="dfy-mem-meta">输入测试问句查看语义召回与打分明细</div>'
        }
      `;
      bodyEl.querySelector('[data-action="run-recall"]')?.addEventListener('click', () => runSafe(async () => {
        const query = bodyEl.querySelector('[data-role="recall-query"]').value.trim();
        if (!query) return;
        state.recallResult = await api('/recall-test', {
          method: 'POST',
          body: JSON.stringify({ personaId, query }),
        });
        await render();
      }));
      return;
    }

    if (state.activeTab === 'graph') {
      bodyEl.innerHTML = `
        <div class="dfy-mem-row" style="margin-bottom: 10px;">
          <div class="dfy-mem-meta">拖动 3D 视图可旋转观察人物与事件关系</div>
          <div class="dfy-mem-row">
            <button class="dfy-mem-btn ${state.graphMode === '2d' ? 'active' : ''}" data-gmode="2d">2D 视图</button>
            <button class="dfy-mem-btn ${state.graphMode === '3d' ? 'active' : ''}" data-gmode="3d">3D 视图</button>
          </div>
        </div>
        <canvas class="dfy-mem-canvas" data-role="graph-canvas"></canvas>
      `;
      let graphData = { nodes: [], edges: [] };
      try {
        graphData = await api(`/graph?personaId=${encodeURIComponent(personaId)}`);
      } catch (err) {
        state.error = String(err?.message || err);
        return;
      }
      if (disposed || state.activeTab !== 'graph') return;
      cleanupGraph();
      const canvas = bodyEl.querySelector('[data-role="graph-canvas"]');
      const renderer = createGraphRenderer(canvas, graphData);
      activeGraphRenderer = renderer;
      renderer.setMode(state.graphMode);
      bodyEl.querySelectorAll('[data-gmode]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.graphMode = btn.dataset.gmode;
          renderer.setMode(state.graphMode);
          bodyEl.querySelectorAll('[data-gmode]').forEach((b) => b.classList.toggle('active', b === btn));
        });
      });
      return;
    }

    if (state.activeTab === 'diagnostics') {
      bodyEl.innerHTML = `
        <div class="dfy-mem-row" style="margin-bottom: 10px;">
          <strong>近期召回追踪</strong>
          <button class="dfy-mem-btn" data-action="create-grant">签发外部只读凭证</button>
        </div>
        <div class="dfy-mem-list" style="margin-bottom: 12px;">
          ${state.traces
            .map(
              (t) => `
            <div class="dfy-mem-card">
              <div>${escapeHtml(t.query)}</div>
              <div class="dfy-mem-meta">
                <span>${escapeHtml(t.mode || '')}</span>
                <span>注入 ${(t.injectedIds || []).length} 条</span>
                <span>${t.skippedReason ? `跳过: ${escapeHtml(t.skippedReason)}` : `${Number(t.latencyMs ?? 0)}ms`}</span>
              </div>
            </div>`
            )
            .join('') || '<div class="dfy-mem-meta">暂无召回记录</div>'}
        </div>
        <div class="dfy-mem-meta">已签发只读授权：${state.grants.filter((g) => !g.revoked).length} 个</div>
      `;
      bodyEl.querySelector('[data-action="create-grant"]')?.addEventListener('click', () => runSafe(async () => {
        const res = await api('/grants', {
          method: 'POST',
          body: JSON.stringify({ grantee: 'dsh-plugin', allowedPersonas: [personaId] }),
        });
        window.prompt('请复制只读凭证（仅显示一次）：', res.token);
        await refreshTab();
        await render();
      }));
    }
  }

  runSafe(async () => {
    await refreshBase();
    await render();
  });
  return {
    refresh: () => runSafe(async () => { await refreshBase(); await refreshTab(); await render(); }),
    destroy: () => { disposed = true; cleanupGraph(); container.innerHTML = ''; },
  };
}
