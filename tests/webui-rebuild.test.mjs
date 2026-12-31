import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

import { buildSettingsPatch, mergeServerPreservingDirty } from '../webui-src/lib/settings-utils.js'
import { createApiClient } from '../webui-src/lib/api.js'
import { FEATURE_INDEX } from '../webui-src/lib/feature-registry.js'
import { extractActivityLinks, groupActivityEpisodes } from '../webui-src/lib/activity-grouping.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const rootDir = join(__dirname, '..')
const clientJsPath = join(rootDir, 'client.js')

test('DSH ModuleLoader contract & 4 required slots mount cleanly', () => {
  const code = readFileSync(clientJsPath, 'utf8')
  let loadedSpec = null
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(spec) {
          loadedSpec = spec
        },
      },
    },
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
  }
  vm.runInNewContext(code, sandbox, { filename: 'client.js' })
  assert.ok(loadedSpec, 'client.js must call window.__ModuleLoader__.load')
  assert.equal(loadedSpec.id, 'dsh-dafeiyu-companion')
  assert.equal(typeof loadedSpec.factory, 'function')

  const requiredModules = []
  const mockReact = {
    createElement: () => null,
    createContext: () => ({ Provider: () => null }),
    Fragment: Symbol('Fragment'),
    useState: v => [typeof v === 'function' ? v() : v, () => {}],
    useEffect: () => {},
    useMemo: fn => fn(),
    useCallback: fn => fn,
    useRef: v => ({ current: v }),
    useContext: () => ({}),
  }

  const modExports = loadedSpec.factory(modName => {
    requiredModules.push(modName)
    if (modName === 'react') return mockReact
    throw new Error(`Unexpected runtime require: ${modName}`)
  })

  assert.deepEqual([...new Set(requiredModules)], ['react'])
  assert.equal(modExports[Symbol.toStringTag], 'Module')
  assert.equal(modExports.name, 'dsh-dafeiyu-companion-client')
  assert.deepEqual(Array.from(modExports.inject), ['slots'])
  assert.equal(typeof modExports.apply, 'function')

  const registered = []
  let disposed = 0
  const mockCtx = {
    slots: {
      inject(slotName, fn) {
        const off = fn()
        return () => {
          disposed++
          if (typeof off === 'function') off()
        }
      },
      register(meta, Comp) {
        registered.push({ meta, hasComp: typeof Comp === 'function' })
        return () => {}
      },
    },
  }

  const dispose = modExports.apply(mockCtx)
  assert.equal(typeof dispose, 'function')
  assert.equal(registered.length, 4)
  assert.deepEqual(
    registered.map(r => r.meta.name),
    ['sidebar.panellist', 'main', 'settings.section', 'plugins.bundle.config'],
  )
  assert.ok(registered.every(r => r.hasComp))

  dispose()
  assert.equal(disposed, 4)
})

test('Red lines: persona stripped, laya synced, dirty form preserved, learning providers stripped', async () => {
  // Red Line #2: persona never sent; laya <-> onebot.laya_gate_enabled synced
  const draft = {
    persona: 'SHOULD_NOT_SEND',
    role_name: '新小鲸鱼',
    laya: { enabled: true },
    onebot: { laya_gate_enabled: false },
  }
  const patch = buildSettingsPatch(draft, new Set(['persona', 'role_name', 'laya.enabled']))
  assert.equal('persona' in patch, false)
  assert.equal(patch.role_name, '新小鲸鱼')
  assert.equal(patch.laya.enabled, true)
  assert.equal(patch.onebot.laya_gate_enabled, true)

  // Red Line #3: dirty fields preserved across snapshot refresh
  const server = { role_name: '旧名', proactive: { daily_limit: 5, enabled: true } }
  const local = { role_name: '未保存的新名', proactive: { daily_limit: 5, enabled: false } }
  const merged = mergeServerPreservingDirty(server, local, new Set(['role_name']))
  assert.equal(merged.role_name, '未保存的新名')
  assert.equal(merged.proactive.enabled, true)

  // Red Line #1 & #5: X-Dafeiyu-Profile header & strip summaryProvider/embeddingProvider
  const calls = []
  const origFetch = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init })
    return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) }
  }
  try {
    const ac = new AbortController()
    const api = createApiClient({ getProfileId: () => 'card_42', getAbortSignal: () => ac.signal })
    await api.learnPutConfig({
      enabled: true,
      summaryProvider: { apiKey: '***' },
      embeddingProvider: { apiKey: '***' },
      maxInjectedJargon: 6,
    })
    await api.cardsGet()

    assert.equal(calls[0].init.headers['X-Dafeiyu-Profile'], 'card_42')
    const sentLearnBody = JSON.parse(calls[0].init.body)
    assert.equal('summaryProvider' in sentLearnBody, false)
    assert.equal('embeddingProvider' in sentLearnBody, false)
    assert.equal(sentLearnBody.maxInjectedJargon, 6)

    assert.equal('X-Dafeiyu-Profile' in calls[1].init.headers, false)
  } finally {
    globalThis.fetch = origFetch
  }
})

test('Red Line #7 & Feature registry completeness', () => {
  const code = readFileSync(clientJsPath, 'utf8')
  assert.equal(/\binnerHTML\b/.test(code), false, 'must not use innerHTML')
  assert.ok(FEATURE_INDEX.length >= 130, `expected >= 130 indexed features, got ${FEATURE_INDEX.length}`)
})

test('Activity grouping folds single heartbeat actions into one episode with jump links', () => {
  const baseTs = 1798715623108
  const episodes = groupActivityEpisodes([
    {
      id: 'hb1',
      kind: 'unified_heartbeat',
      summary: '单轨唤醒决定：贴吧潜水学梗 + 去 B站刷视频',
      detail_json: JSON.stringify({ actions: ['tieba_browse', 'bilibili_scroll'], reason: '晚上闲着先刷B站再去贴吧' }),
      created_at: baseTs,
    },
    {
      id: 'bili1',
      kind: 'bilibili_scroll',
      summary: '刷 B站看了名梗合集',
      detail_json: JSON.stringify({ bvid: 'BV1AVCczvEwz', title: '名梗合集' }),
      created_at: baseTs - 17,
    },
    {
      id: 'tb1',
      kind: 'tieba_browse',
      summary: '逛图拉丁吧装机贴',
      detail_json: JSON.stringify({ bar: '图拉丁', thread_id: '11357533690', title: '装机求助' }),
      created_at: baseTs - 11181,
    },
  ])
  assert.equal(episodes.length, 1)
  assert.equal(episodes[0].steps.length, 2)
  assert.equal(episodes[0].steps[0].links[0].href, 'https://tieba.baidu.com/p/11357533690')
  assert.equal(episodes[0].steps[1].links[0].href, 'https://www.bilibili.com/video/BV1AVCczvEwz')

  const dmLinks = extractActivityLinks({ kind: 'dm', oid: '1140052510', body: '看看 https://www.bilibili.com/video/BV1AVCczvEwz' })
  assert.equal(dmLinks[0].href, 'https://www.bilibili.com/video/BV1AVCczvEwz')
})
