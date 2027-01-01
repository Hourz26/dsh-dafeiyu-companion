/**
 * 模型流空闲看门狗：如果上游流在某次 `iterator.next()` 上沉默过久，
 * 不去无限等待，而是给出一个标准的 `finish(error, TIMEOUT)` 分片。
 *
 * 这样 agent loop 会像处理普通适配器错误一样：
 *   1. 把本次半截输出记为 assistant/attempt（不落成 assistant/message）
 *   2. 交给 `agent/request-finish` 瀑布（dsh-llm-retry 默认重试 TIMEOUT）
 * 而不是等到插件整轮回合 120 秒兜底直接 abort。
 */

export const DEFAULT_STREAM_IDLE_TIMEOUT_MS = 30_000
/** 首个分片（TTFT）的等待上限。历史记录里慢首字最长约 29 秒，给足余量。 */
export const DEFAULT_FIRST_CHUNK_TIMEOUT_MS = 60_000
export const MIN_STREAM_IDLE_TIMEOUT_MS = 5_000

/** 读取流中分片空闲超时（环境变量 DSH_DAFEIYU_STREAM_IDLE_TIMEOUT_MS），非法值回落到默认 30 秒。 */
export function resolveStreamIdleTimeoutMs(env = process.env) {
  const raw = Number(env?.DSH_DAFEIYU_STREAM_IDLE_TIMEOUT_MS)
  if (!Number.isFinite(raw) || raw < MIN_STREAM_IDLE_TIMEOUT_MS) return DEFAULT_STREAM_IDLE_TIMEOUT_MS
  return Math.floor(raw)
}

function nextWithIdle(iterator, idleMs) {
  return new Promise((resolve, reject) => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      resolve({ kind: 'idle' })
    }, idleMs)
    timer.unref?.()
    let pending
    try {
      pending = iterator.next()
    } catch (err) {
      clearTimeout(timer)
      reject(err)
      return
    }
    Promise.resolve(pending).then(
      (result) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve({ kind: 'next', result })
      },
      (err) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        reject(err)
      },
    )
  })
}

/**
 * 包裹一个模型分片流。
 *
 * @param {AsyncIterable<any>} source 原始分片流（next() 的返回值）
 * @param {{ idleMs?: number, firstIdleMs?: number, onIdle?: (idleMs: number, phase: 'first' | 'stream') => void }} [options]
 *   idleMs: 拿到首个分片之后，两个分片之间的最长等待；firstIdleMs: 首个分片之前的等待上限。
 * @returns {AsyncGenerator<any>} 未超时则原样产出分片；超时则产出一个 TIMEOUT finish 分片后结束
 */
export async function* guardStreamIdle(source, {
  idleMs = DEFAULT_STREAM_IDLE_TIMEOUT_MS,
  firstIdleMs = Math.max(DEFAULT_FIRST_CHUNK_TIMEOUT_MS, Number.isFinite(Number(idleMs)) ? Number(idleMs) : 0),
  onIdle = null,
} = {}) {
  const iterator = source[Symbol.asyncIterator]()
  const safeIdle = Number.isFinite(Number(idleMs)) && Number(idleMs) > 0 ? Number(idleMs) : DEFAULT_STREAM_IDLE_TIMEOUT_MS
  const safeFirstIdle = Number.isFinite(Number(firstIdleMs)) && Number(firstIdleMs) > 0
    ? Number(firstIdleMs)
    : Math.max(DEFAULT_FIRST_CHUNK_TIMEOUT_MS, safeIdle)
  let seenChunk = false
  let closed = false
  try {
    while (true) {
      const limit = seenChunk ? safeIdle : safeFirstIdle
      const step = await nextWithIdle(iterator, limit)
      if (step.kind === 'idle') {
        closed = true
        const phase = seenChunk ? 'stream' : 'first'
        try {
          onIdle?.(limit, phase)
        } catch {}
        // 不 await：底层 next() 可能仍挂着，return() 会被它挡在后面。
        // turn 结束或适配器自身的 5 分钟看门狗会兜底释放上游连接。
        try {
          void Promise.resolve(iterator.return?.()).catch(() => {})
        } catch {}
        yield {
          type: 'finish',
          reason: {
            kind: 'error',
            failure: {
              message: phase === 'first'
                ? `模型流首字超时（${limit}ms 未收到任何分片）`
                : `模型流空闲超时（${limit}ms 无新分片）`,
              code: 'TIMEOUT',
            },
          },
        }
        return
      }
      if (step.result?.done) {
        closed = true
        return
      }
      seenChunk = true
      yield step.result.value
    }
  } finally {
    if (!closed) {
      // 消费方提前停止（取消 / 中断）时，同样通知源流收尾，不阻塞在 return 上。
      try {
        void Promise.resolve(iterator.return?.()).catch(() => {})
      } catch {}
    }
  }
}
