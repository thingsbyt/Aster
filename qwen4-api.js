'use strict';

const path = require('node:path');
const { reasoningParameters } = require('./reasoning-settings');

const LOCAL_API_KEY = 'sk-local';

function localApiHeaders(extra = {}) {
  const headers = { ...extra };
  const hasAuth = Object.keys(headers).some(k => k.toLowerCase() === 'authorization');
  if (!hasAuth) headers.Authorization = `Bearer ${LOCAL_API_KEY}`;
  return headers;
}

function isQwen4Model(modelId) {
  return /qwen[-_ ]?4/i.test(String(modelId || ''));
}

function formatModelDisplayName(modelId) {
  const raw = String(modelId || '').trim();
  if (!raw) return '';
  const base = raw.includes('/') || raw.includes('\\')
    ? path.posix.basename(raw.replace(/\\/g, '/'))
    : raw;
  return base.replace(/\.gguf$/i, '') || raw;
}

// Qwen 4 Jinja chat template accepts only off / low / high / xhigh (plus llama.cpp's none -> off).
// Explicitly rejects minimal, medium, and max.
function normalizeQwen4Effort(thinking) {
  const level = String(thinking || 'auto').trim().toLowerCase();
  if (level === 'medium') return 'high';
  if (level === 'minimal') return 'low';
  if (level === 'max') return 'xhigh';
  if (['auto', 'none', 'off', 'low', 'high', 'xhigh'].includes(level)) return level;
  return 'auto';
}

const QWEN4_THINKING_SAMPLING = Object.freeze({
  temperature: 1.0,
  top_p: 0.95,
  top_k: 20,
  min_p: 0.0,
  presence_penalty: 0.0,
  repeat_penalty: 1.0
});

const QWEN4_NON_THINKING_SAMPLING = Object.freeze({
  temperature: 0.7,
  top_p: 0.8,
  top_k: 20,
  min_p: 0.0,
  presence_penalty: 1.5,
  repeat_penalty: 1.0
});

function qwen4SamplingParameters(thinking, { model = '' } = {}) {
  if (!isQwen4Model(model)) return {};
  const level = normalizeQwen4Effort(thinking);
  if (level === 'none' || level === 'off') return { ...QWEN4_NON_THINKING_SAMPLING };
  return { ...QWEN4_THINKING_SAMPLING };
}

function qwen4ReasoningParameters(thinking, budget, { model = '', offValue = 'none' } = {}) {
  const qwen = isQwen4Model(model);
  let level = qwen ? normalizeQwen4Effort(thinking) : thinking;
  if (qwen && (level === 'none' || level === 'off')) level = offValue;
  const params = reasoningParameters(level, budget);
  if (qwen) {
    if (level === 'none' || level === 'off') {
      delete params.reasoning_budget_tokens;
    } else if (params.reasoning_budget_tokens === undefined && Number.isFinite(budget) && budget > 0) {
      params.reasoning_budget_tokens = Math.round(budget);
    }
  }
  return qwen ? { ...qwen4SamplingParameters(level, { model }), ...params } : params;
}

function positiveNum(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

function extractModelContext(selected, slots = null) {
  if (Array.isArray(slots) && slots.length) {
    const slotCtx = slots
      .map(s => Number(s?.n_ctx))
      .filter(n => Number.isFinite(n) && n > 0);
    if (slotCtx.length) return Math.min(...slotCtx);
  }
  const reported = Number(
    selected?.context_length ||
    selected?.max_model_len ||
    selected?.limit?.context ||
    selected?.meta?.n_ctx
  );
  return Number.isFinite(reported) && reported > 0 ? reported : 65536;
}

function parseLlamaTimingsSample(timings, usage = null, { model = '', id = null, slots = null } = {}) {
  if (!timings || typeof timings !== 'object') return null;
  const cacheN = positiveNum(timings.cache_n) ?? 0;
  const promptN = positiveNum(timings.prompt_n);
  const promptMs = positiveNum(timings.prompt_ms);
  const predictedN = positiveNum(timings.predicted_n);
  const predictedMs = positiveNum(timings.predicted_ms);
  const speed = positiveNum(timings.predicted_per_second) ??
    (predictedN && predictedMs && predictedMs > 0 ? Math.round((predictedN / (predictedMs / 1000)) * 10) / 10 : null);
  const prefillSpeed = positiveNum(timings.prompt_per_second) ??
    (promptN && promptN >= 64 && promptMs && promptMs > 0 ? Math.round((promptN / (promptMs / 1000)) * 10) / 10 : null);

  const usagePrompt = positiveNum(usage?.prompt_tokens);
  const totalPrompt = usagePrompt ?? (promptN !== null ? promptN + cacheN : null);
  const reusedTokens = totalPrompt !== null ? Math.min(totalPrompt, cacheN) : null;
  const uncachedTokens = totalPrompt !== null && reusedTokens !== null
    ? Math.max(0, totalPrompt - reusedTokens)
    : promptN;
  const kvReusePct = totalPrompt !== null && totalPrompt > 0 && reusedTokens !== null
    ? Math.min(100, Math.round((reusedTokens / totalPrompt) * 100))
    : null;

  const outputTokens = positiveNum(usage?.completion_tokens) ?? predictedN;
  const reqId = typeof id === 'string' && id
    ? id
    : `llama-${Date.now()}-${totalPrompt ?? 0}-${outputTokens ?? 0}`;

  return {
    model: typeof model === 'string' ? model.slice(0, 200) : '',
    speed: speed !== null ? Math.round(speed * 10) / 10 : null,
    prefillSpeed: prefillSpeed !== null ? Math.round(prefillSpeed * 10) / 10 : null,
    slots: positiveNum(slots),
    active: null,
    queued: 0,
    gpuUtil: null,
    gpuUsed: null,
    gpuTotal: null,
    lastRequest: {
      id: reqId,
      promptTokens: totalPrompt,
      reusedTokens,
      uncachedTokens,
      outputTokens,
      promptMs,
      decodeMs: predictedMs,
      kvReusePct,
      finish: null
    }
  };
}

function parseLlamaSlotsMetrics(slots, { model = '', sampled = Date.now() / 1000, lastTimings = null, tokenCounter = null } = {}) {
  if (!Array.isArray(slots) || !slots.length) return null;
  const active = slots.filter(s => s && s.is_processing === true).length;
  let decodedCounter = 0;
  let hasDecoded = false;
  for (const s of slots) {
    const next = Array.isArray(s?.next_token) ? s.next_token[0] : null;
    const dec = positiveNum(next?.n_decoded);
    if (dec !== null) {
      decodedCounter += dec;
      hasDecoded = true;
    }
  }
  const speed = positiveNum(lastTimings?.speed);
  const counter = positiveNum(tokenCounter) ?? (hasDecoded ? decodedCounter : null);
  return {
    model: formatModelDisplayName(model).slice(0, 200),
    speed,
    counter,
    sampled: positiveNum(sampled),
    active,
    slots: slots.length,
    queued: 0,
    gpuUtil: null,
    gpuUsed: null,
    gpuTotal: null
  };
}

function parseLlamaSlotsTelemetry(slots, { model = '', lastTimings = null } = {}) {
  if (!Array.isArray(slots) || !slots.length) return null;
  const active = slots.filter(s => s && s.is_processing === true).length;
  const perSlotContext = extractModelContext(null, slots);
  return {
    model: typeof model === 'string' ? model.slice(0, 200) : '',
    speed: positiveNum(lastTimings?.speed),
    prefillSpeed: positiveNum(lastTimings?.prefillSpeed),
    slots: slots.length,
    active,
    queued: 0,
    gpuUtil: null,
    gpuUsed: null,
    gpuTotal: null,
    perSlotContext,
    lastRequest: lastTimings?.lastRequest || null
  };
}

module.exports = {
  LOCAL_API_KEY,
  QWEN4_THINKING_SAMPLING,
  QWEN4_NON_THINKING_SAMPLING,
  localApiHeaders,
  isQwen4Model,
  formatModelDisplayName,
  normalizeQwen4Effort,
  qwen4SamplingParameters,
  qwen4ReasoningParameters,
  extractModelContext,
  parseLlamaTimingsSample,
  parseLlamaSlotsMetrics,
  parseLlamaSlotsTelemetry
};
