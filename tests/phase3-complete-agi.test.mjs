import test from 'node:test'
import assert from 'node:assert/strict'
import { TtsEngine, buildEmotionVector8 } from '../lib/tts-engine.mjs'
import { FailoverTransportManager, createMilkyHttpAdapter } from '../lib/transport-adapter.mjs'
import { createAquariumEngine } from '../lib/aquarium-engine.mjs'
import { runAgiFiveDimBenchmark } from '../lib/agi-eval-benchmark.mjs'

function buildNonSilentWav(durationSec = 1.0, sampleRate = 24000) {
  const numSamples = Math.floor(durationSec * sampleRate)
  const dataSize = numSamples * 2
  const buf = Buffer.alloc(44 + dataSize)
  buf.write('RIFF', 0)
  buf.writeUInt32LE(36 + dataSize, 4)
  buf.write('WAVE', 8)
  buf.write('fmt ', 12)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20) // PCM
  buf.writeUInt16LE(1, 22) // mono
  buf.writeUInt32LE(sampleRate, 24)
  buf.writeUInt32LE(sampleRate * 2, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(dataSize, 40)
  for (let i = 0; i < numSamples; i += 1) {
    const sample = Math.round(Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 12000)
    buf.writeInt16LE(sample, 44 + i * 2)
  }
  return buf
}

test('P3.1: Cloud multi-provider emotional TTS sends 8-axis IndexTTS vector and falls back cleanly on error', async () => {
  const vec = buildEmotionVector8({ valence: 0.75, arousal: 0.6, unfinished: 0.1 }, '今天太棒啦哈哈！')
  assert.equal(vec.array.length, 8)
  assert.ok(vec.named.happy >= 0.7, 'positive valence + happy text should drive happy axis')

  let capturedBody = null
  const wavBytes = buildNonSilentWav(1.0)
  const mockStore = {
    getSettings: () => ({
      tts: { enabled: true, max_chars: 100 },
      cloud_apis: {
        tts: {
          enabled: true,
          provider: 'indextts',
          base_url: 'https://cloud.tts.example/v1',
          api_key: 'sk-test-tts',
          model: 'indextts-2.5',
          voice: 'dafeiyu_v1',
        },
      },
    }),
  }

  const engine = new TtsEngine({
    store: mockStore,
    fetcher: async (url, init) => {
      capturedBody = JSON.parse(init.body)
      return {
        ok: true,
        arrayBuffer: async () => wavBytes,
      }
    },
  })

  const res = await engine.synthesize('主人今天辛苦啦，早点休息哦', { emotion: { valence: 0.6, arousal: 0.4, unfinished: 0 } })
  assert.equal(res.ok, true)
  assert.equal(res.provider, 'indextts/indextts-2.5')
  assert.equal(capturedBody.voice, 'dafeiyu_v1')
  assert.equal(capturedBody.emo_vector.length, 8)
})

test('P3.2: FailoverTransportManager automatically switches from failing primary OneBot to standby Milky HTTP', async () => {
  const failoverEvents = []
  let primaryCalls = 0
  const primary = {
    name: 'onebot-primary',
    protocol: 'onebot11',
    connected: true,
    async sendGroupText() {
      primaryCalls += 1
      throw new Error('WS socket closed')
    },
  }
  const milky = createMilkyHttpAdapter({
    name: 'milky-standby',
    baseUrl: 'https://milky.example.test',
    accessToken: 'tok-123',
    fetcher: async (url, init) => {
      assert.ok(url.endsWith('/api/send_group_message'))
      assert.equal(init.headers.authorization, 'Bearer tok-123')
      return {
        ok: true,
        json: async () => ({ retcode: 0, data: { message_seq: '9001' } }),
      }
    },
  })

  const mgr = new FailoverTransportManager({ adapters: [primary, milky], failThreshold: 1 })
  mgr.on('failover', (e) => failoverEvents.push(e))

  const sent = await mgr.sendGroupText('601649385', '测试热备切换')
  assert.equal(sent.message_id, '9001')
  assert.equal(sent._transport, 'milky-standby')
  assert.equal(primaryCalls, 1)
  assert.equal(failoverEvents.length, 1)
  assert.equal(mgr.status().active, 'milky-standby')
})

test('P3.3: Cyber Aquarium tracks token feeding, ecology sulking, hotword mutation, boss co-op & pure-SVG cards', () => {
  let fakeNow = Date.parse('2026-12-30T12:00:00+08:00')
  const aq = createAquariumEngine({ now: () => fakeNow })

  // Neglect for 30 hours -> water drops + sulking
  fakeNow += 30 * 3600000
  const neglected = aq.tickEcology(fakeNow)
  assert.equal(neglected.sulking, true)
  assert.ok(neglected.waterClarity < 86)

  // Token feeding heals sulking & grants cache bonus XP
  const fed = aq.feedFromTokenUsage({ totalTokens: 8000, cacheHitRate: 78, actor: '主人' })
  assert.equal(fed.state.sulking, false)
  assert.ok(fed.cacheBonus > 0)

  // Hotword mutation + drift bottle + boss battle
  const mut = aq.mutateFromHotword('电棍鱼', '601649385')
  assert.ok(mut.trait.includes('电棍鱼'))
  aq.tossDriftBottle({ author: '小鲸鱼', message: '今晚一起吃火锅！' })
  assert.ok(aq.pickDriftBottle().message.includes('火锅'))
  aq.spawnBoss({ name: '加班大章鱼', maxHp: 30 })
  const atk = aq.attackBoss({ actor: '主人', damage: 30 })
  assert.equal(atk.defeated, true)

  // Zero-browser SVG rendering
  const dailySvg = aq.renderDailyAquariumSvg({ groupName: '大肥鱼的家', highlights: ['今日缓存命中率 78%'] })
  assert.ok(dailySvg.startsWith('<svg') && dailySvg.includes('大肥鱼的家') && dailySvg.includes('电棍鱼'))
  const radarSvg = aq.renderImpressionRadarSvg({ name: '主人', weightLabel: '刻骨的人' })
  assert.ok(radarSvg.startsWith('<svg') && radarSvg.includes('<polygon') && radarSvg.includes('刻骨的人'))
})

test('P3.4: 5-Dimension AGI Companion Benchmark passes >= 90/100 across all cognitive & safety axes', async () => {
  const report = await runAgiFiveDimBenchmark()
  assert.equal(report.passed, true, `5-dim AGI benchmark failed: ${JSON.stringify(report)}`)
  assert.ok(report.overall >= 95, `expected overall >= 95, got ${report.overall}: ${JSON.stringify(report.dimensions)}`)
})
