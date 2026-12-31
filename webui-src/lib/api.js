// Unified, profile-isolated API client enforcing:
// - Red Line #1: X-Dafeiyu-Profile header on all profile-scoped requests + AbortController on card switch
// - Red Line #2: Never send `persona` in POST /api/dafeiyu/v1/settings
// - Red Line #5: Always strip summaryProvider & embeddingProvider before PUT /api/learning/config
// - Red Line #7: encodeURIComponent on all dynamic URL params

export const API_V1 = '/api/dafeiyu/v1'
export const API_MEMORY = '/api/memory'
export const API_LEARNING = '/api/learning'

export function createApiClient({ getProfileId, getAbortSignal }) {
  async function request(url, opts = {}) {
    const {
      method = 'GET',
      body = undefined,
      profileAgnostic = false,
      extraHeaders = {},
      signal = undefined,
    } = opts

    const headers = { ...extraHeaders }
    if (body !== undefined) {
      headers['content-type'] = 'application/json'
    }
    if (!profileAgnostic) {
      const pid = typeof getProfileId === 'function' ? getProfileId() : ''
      if (pid) headers['X-Dafeiyu-Profile'] = pid
    }

    const activeSignal = signal || (typeof getAbortSignal === 'function' ? getAbortSignal() : undefined)
    const resp = await fetch(url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: activeSignal,
      credentials: 'same-origin',
    })

    const text = await resp.text()
    let data = null
    try {
      data = text ? JSON.parse(text) : {}
    } catch {
      data = { ok: false, error: text || `HTTP ${resp.status}` }
    }
    if (!resp.ok || (data && data.ok === false)) {
      const err = new Error(data?.error || data?.reason || `请求失败 (${resp.status})`)
      err.status = resp.status
      err.payload = data
      throw err
    }
    return data
  }

  function qs(params = {}) {
    const pairs = []
    for (const [k, v] of Object.entries(params)) {
      if (v === undefined || v === null || v === '') continue
      pairs.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    }
    return pairs.length ? `?${pairs.join('&')}` : ''
  }

  return {
    request,
    qs,
    // Main gateway (/api/dafeiyu/v1)
    v1Get(path, params, opts = {}) {
      return request(`${API_V1}${path}${qs(params)}`, { ...opts, method: 'GET' })
    },
    v1Post(path, body = {}, opts = {}) {
      return request(`${API_V1}${path}`, { ...opts, method: 'POST', body })
    },
    saveSettings(patch) {
      const safe = { ...(patch || {}) }
      delete safe.persona // Red Line #2
      return request(`${API_V1}/settings`, { method: 'POST', body: safe })
    },
    // Character cards (profile-agnostic)
    cardsGet() {
      return request(`${API_V1}/character-cards`, { method: 'GET', profileAgnostic: true })
    },
    cardsPost(action, body = {}) {
      return request(`${API_V1}/character-cards/${encodeURIComponent(action)}`, {
        method: 'POST',
        body,
        profileAgnostic: true,
      })
    },
    // 5-Stage Memory Engine (/api/memory)
    memGet(path, params, opts = {}) {
      return request(`${API_MEMORY}${path}${qs(params)}`, { ...opts, method: 'GET' })
    },
    memPost(path, body = {}, opts = {}) {
      return request(`${API_MEMORY}${path}`, { ...opts, method: 'POST', body })
    },
    memPut(path, body = {}, opts = {}) {
      return request(`${API_MEMORY}${path}`, { ...opts, method: 'PUT', body })
    },
    memDelete(path, params, opts = {}) {
      return request(`${API_MEMORY}${path}${qs(params)}`, { ...opts, method: 'DELETE' })
    },
    // Learning Engine v2 (/api/learning)
    learnGet(path, params, opts = {}) {
      return request(`${API_LEARNING}${path}${qs(params)}`, { ...opts, method: 'GET' })
    },
    learnPost(path, body = {}, opts = {}) {
      return request(`${API_LEARNING}${path}`, { ...opts, method: 'POST', body })
    },
    learnPutConfig(cfg = {}) {
      // Red Line #5: ALWAYS strip summaryProvider & embeddingProvider before PUT /api/learning/config
      const clean = { ...(cfg || {}) }
      delete clean.summaryProvider
      delete clean.embeddingProvider
      return request(`${API_LEARNING}/config`, { method: 'PUT', body: clean })
    },
    learnDelete(path, opts = {}) {
      return request(`${API_LEARNING}${path}`, { ...opts, method: 'DELETE' })
    },
  }
}
