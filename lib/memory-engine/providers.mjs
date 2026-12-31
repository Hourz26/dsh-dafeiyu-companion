import { assertSafeProviderUrl, readResponseTextLimited } from '../shared/net-safe.mjs';

function trimSlash(url) {
  return String(url || '').replace(/\/+$/, '');
}

async function fetchJsonWithTimeout(url, options, timeoutMs = 15000, maxBytes = 2 * 1024 * 1024) {
  assertSafeProviderUrl(url, { allowLocalhost: true, allowPrivateLan: true });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref?.();
  try {
    const res = await fetch(url, { ...options, redirect: 'error', signal: controller.signal });
    const text = await readResponseTextLimited(res, maxBytes);
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: ${text.slice(0, 240)}`);
    }
    return JSON.parse(text);
  } finally {
    clearTimeout(timer);
  }
}

export function extractJsonObject(rawText) {
  const text = String(rawText ?? '').trim();
  if (!text) return null;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : text;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return null;
  }
}

export function createOpenAIProviders({ embeddingConfig, summaryConfig, hostChatJson = null } = {}) {
  let embCfg = embeddingConfig || null;
  let sumCfg = summaryConfig || null;

  return {
    update({ embeddingConfig: nextEmb, summaryConfig: nextSum } = {}) {
      if (nextEmb !== undefined) embCfg = nextEmb;
      if (nextSum !== undefined) sumCfg = nextSum;
    },

    async embed(text, overrideCfg = null) {
      const cfg = overrideCfg || embCfg;
      if (!cfg?.baseUrl || !cfg?.model) {
        return null;
      }
      const headers = { 'Content-Type': 'application/json' };
      if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;
      const endpoint = `${trimSlash(cfg.baseUrl)}/embeddings`;
      const data = await fetchJsonWithTimeout(
        endpoint,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model: cfg.model,
            input: String(text ?? '').slice(0, 4000),
          }),
        },
        cfg.timeoutMs ?? 12000
      );
      const vec = data?.data?.[0]?.embedding;
      if (!Array.isArray(vec) || !vec.length) {
        throw new Error('Embedding response missing vector array');
      }
      const arr = new Float32Array(vec.length);
      for (let i = 0; i < vec.length; i++) {
        const v = Number(vec[i]);
        arr[i] = Number.isFinite(v) ? v : 0;
      }
      return arr;
    },

    async chatJson({ systemPrompt, userPrompt }, overrideCfg = null) {
      const cfg = overrideCfg || sumCfg;
      if (typeof hostChatJson === 'function') {
        const hostRes = await hostChatJson({ systemPrompt, userPrompt });
        if (hostRes) return hostRes;
      }
      if (!cfg?.baseUrl || !cfg?.model) {
        return null;
      }
      const headers = { 'Content-Type': 'application/json' };
      if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;
      const endpoint = `${trimSlash(cfg.baseUrl)}/chat/completions`;
      const body = {
        model: cfg.model,
        temperature: 0.2,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      };
      if (cfg.useJsonMode !== false) {
        body.response_format = { type: 'json_object' };
      }

      const data = await fetchJsonWithTimeout(
        endpoint,
        {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
        },
        cfg.timeoutMs ?? 25000
      );
      const content = data?.choices?.[0]?.message?.content ?? '';
      return extractJsonObject(content);
    },
  };
}
