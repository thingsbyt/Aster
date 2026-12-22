'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  LOCAL_API_KEY,
  localApiHeaders,
  isQwen4Model,
  formatModelDisplayName,
  normalizeQwen4Effort,
  qwen4ReasoningParameters,
  extractModelContext,
  parseLlamaTimingsSample,
  parseLlamaSlotsMetrics,
  parseLlamaSlotsTelemetry
} = require('../qwen4-api');
const { readCompletion } = require('../stream');
const { RunMeter } = require('../unit-meter');
const { evaluateCriticAvailability } = require('../unit-critic');
const { selectTurnEffort } = require('../unit-adapter');

test('localApiHeaders adds Bearer sk-local without overriding explicit auth', () => {
  assert.deepEqual(localApiHeaders({ 'Content-Type': 'application/json' }), {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${LOCAL_API_KEY}`
  });
  assert.deepEqual(localApiHeaders({ authorization: 'Bearer custom' }), {
    authorization: 'Bearer custom'
  });
});

test('formatModelDisplayName strips Linux GGUF paths cleanly while keeping plain IDs', () => {
  const full = '/home/sample/models/Qwen4-35B-A3B-Q6_K/Qwen4-35B-A3B-Q6_K.gguf';
  assert.equal(isQwen4Model(full), true);
  assert.equal(formatModelDisplayName(full), 'Qwen4-35B-A3B-Q6_K');
  assert.equal(formatModelDisplayName('Caveling-IQ3S'), 'Caveling-IQ3S');
});

test('normalizeQwen4Effort maps rejected Jinja effort names to Qwen 4 valid levels', () => {
  assert.equal(normalizeQwen4Effort('medium'), 'high');
  assert.equal(normalizeQwen4Effort('minimal'), 'low');
  assert.equal(normalizeQwen4Effort('max'), 'xhigh');
  assert.equal(normalizeQwen4Effort('low'), 'low');
  assert.equal(normalizeQwen4Effort('high'), 'high');
  assert.equal(normalizeQwen4Effort('xhigh'), 'xhigh');
  assert.equal(normalizeQwen4Effort('none'), 'none');
  assert.equal(normalizeQwen4Effort('auto'), 'auto');

  const qwen = '/home/sample/models/Qwen4-35B-A3B-Q6_K/Qwen4-35B-A3B-Q6_K.gguf';
  assert.deepEqual(qwen4ReasoningParameters('medium', 8192, { model: qwen }), {
    temperature: 1.0,
    top_p: 0.95,
    top_k: 20,
    min_p: 0.0,
    presence_penalty: 0.0,
    repeat_penalty: 1.0,
    reasoning_effort: 'high',
    reasoning_budget_tokens: 8192
  });
  assert.deepEqual(qwen4ReasoningParameters('none', 8192, { model: qwen }), {
    temperature: 0.7,
    top_p: 0.8,
    top_k: 20,
    min_p: 0.0,
    presence_penalty: 1.5,
    repeat_penalty: 1.0,
    reasoning_effort: 'none'
  });
});

test('extractModelContext prefers per-slot n_ctx when 2 slots split total context', () => {
  const modelMeta = { meta: { n_ctx: 131072 } };
  const twoSlots = [{ id: 0, n_ctx: 65536 }, { id: 1, n_ctx: 65536 }];
  assert.equal(extractModelContext(modelMeta, twoSlots), 65536);
  assert.equal(extractModelContext(modelMeta, null), 131072);
  assert.equal(extractModelContext({ context_length: 32768 }, null), 32768);
});

test('parseLlamaSlotsMetrics and parseLlamaSlotsTelemetry unlock 2-slot Critic and RunMeter telemetry', () => {
  const slots = [
    { id: 0, n_ctx: 65536, is_processing: true, next_token: [{ n_decoded: 120 }] },
    { id: 1, n_ctx: 65536, is_processing: false, next_token: [{ n_decoded: 15 }] }
  ];
  const timings = parseLlamaTimingsSample(
    { cache_n: 800, prompt_n: 200, prompt_ms: 400, prompt_per_second: 500, predicted_n: 120, predicted_ms: 4000, predicted_per_second: 30.2 },
    { prompt_tokens: 1000, completion_tokens: 120 },
    { model: '/home/sample/models/Qwen4-35B-A3B-Q6_K/Qwen4-35B-A3B-Q6_K.gguf', id: 'req-1', slots: 2 }
  );
  assert.equal(timings.speed, 30.2);
  assert.equal(timings.lastRequest.kvReusePct, 80);
  assert.equal(timings.lastRequest.reusedTokens, 800);

  const topMetrics = parseLlamaSlotsMetrics(slots, {
    model: '/home/sample/models/Qwen4-35B-A3B-Q6_K/Qwen4-35B-A3B-Q6_K.gguf',
    sampled: 1000,
    lastTimings: timings
  });
  assert.equal(topMetrics.model, 'Qwen4-35B-A3B-Q6_K');
  assert.equal(topMetrics.slots, 2);
  assert.equal(topMetrics.active, 1);
  assert.equal(topMetrics.counter, 135);
  assert.equal(topMetrics.speed, 30.2);

  const unitTelemetry = parseLlamaSlotsTelemetry(slots, {
    model: '/home/sample/models/Qwen4-35B-A3B-Q6_K/Qwen4-35B-A3B-Q6_K.gguf',
    lastTimings: timings
  });
  const critic = evaluateCriticAvailability(unitTelemetry);
  assert.equal(critic.available, true);
  assert.equal(critic.slots, 2);
  assert.equal(critic.mode, 'slot-1-critic');

  const meter = new RunMeter({ model: 'Qwen4-35B-A3B-Q6_K', modelContext: 65536 });
  meter.updateLiveMetrics(unitTelemetry, { recordRequest: true });
  assert.equal(meter.snapshot().slots, 2);
  assert.equal(meter.snapshot().kvReusePct, 80);
  assert.equal(meter.snapshot().tokPerSec, 30.2);
});

test('readCompletion captures llama.cpp final timings and usage without altering content', async () => {
  const chunks = [
    'data: {"choices":[{"delta":{"reasoning_content":"Plan."}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"Done."},"finish_reason":"stop"}],"usage":{"prompt_tokens":500,"completion_tokens":20},"timings":{"cache_n":400,"prompt_n":100,"predicted_n":20,"predicted_per_second":28.5}}\n\n',
    'data: [DONE]\n\n'
  ];
  const bytes = new TextEncoder().encode(chunks.join(''));
  let i = 0;
  const response = {
    body: new ReadableStream({
      pull(c) {
        if (i >= bytes.length) return c.close();
        c.enqueue(bytes.slice(i, i += 19));
      }
    })
  };
  const msg = await readCompletion(response);
  assert.equal(msg.content, 'Done.');
  assert.equal(msg.reasoning_content, 'Plan.');
  assert.equal(msg.usage.prompt_tokens, 500);
  assert.equal(msg.timings.cache_n, 400);
  assert.equal(msg.timings.predicted_per_second, 28.5);
});

test('selectTurnEffort caps Qwen 4 automatic escalation at high while preserving manual xhigh', () => {
  const qwen = '/home/sample/models/Qwen4-35B-A3B-Q6_K/Qwen4-35B-A3B-Q6_K.gguf';
  const trapEsc = selectTurnEffort({
    baseThinking: 'auto',
    baseBudget: 4096,
    step: 2,
    frictionSignals: { freshTraps: 1 },
    enabled: true,
    model: qwen
  });
  assert.equal(trapEsc.effort, 'high');
  assert.equal(trapEsc.escalated, true);
  assert.match(trapEsc.reason, /high \(Qwen 4 auto-cap\)/);

  const loopEsc = selectTurnEffort({
    baseThinking: 'auto',
    baseBudget: 4096,
    step: 4,
    frictionSignals: { loopWarning: true, consecutiveFailures: 2 },
    enabled: true,
    activeRules: [{ title: 'Hard rule', effortFloor: 'xhigh' }],
    model: qwen
  });
  assert.equal(loopEsc.effort, 'high');
  assert.equal(loopEsc.escalated, true);

  // Explicit manual xhigh must remain xhigh even on Qwen 4
  const manualXhigh = selectTurnEffort({
    baseThinking: 'xhigh',
    baseBudget: 8192,
    step: 0,
    frictionSignals: { freshTraps: 1 },
    enabled: true,
    model: qwen
  });
  assert.equal(manualXhigh.effort, 'xhigh');
  assert.equal(manualXhigh.escalated, false);

  // Non-Qwen models keep full xhigh auto-escalation behavior
  const otherModel = selectTurnEffort({
    baseThinking: 'auto',
    baseBudget: 4096,
    step: 2,
    frictionSignals: { freshTraps: 1 },
    enabled: true,
    model: 'caveling-iq3s'
  });
  assert.equal(otherModel.effort, 'xhigh');
});

test('selectTurnEffort keeps single routine tool error in low effort and applies Qwen 4 auto reasoning budget caps', () => {
  const qwen = 'qwen4-35b-a3b-ud-q4_k_xl';

  // Single routine tool error (consecutiveFailures === 1, no control miss / trap) stays in fast low effort
  const singleErr = selectTurnEffort({
    baseThinking: 'auto',
    baseBudget: 0,
    step: 1,
    frictionSignals: { consecutiveFailures: 1 },
    enabled: true,
    model: qwen
  });
  assert.equal(singleErr.effort, 'low');
  assert.equal(singleErr.escalated, false);
  assert.equal(singleErr.budget, 1024);

  // Repeated failures (>= 2) escalate to high and cap auto reasoning budget at 2,560
  const repeatErr = selectTurnEffort({
    baseThinking: 'auto',
    baseBudget: 0,
    step: 2,
    frictionSignals: { consecutiveFailures: 2 },
    enabled: true,
    model: qwen
  });
  assert.equal(repeatErr.effort, 'high');
  assert.equal(repeatErr.escalated, true);
  assert.equal(repeatErr.budget, 2560);

  // Explicit higher budget in auto mode is still capped cleanly (1024 low / 2560 high), while lower budget is respected
  const highBudgetAutoLow = selectTurnEffort({
    baseThinking: 'auto',
    baseBudget: 8192,
    step: 0,
    frictionSignals: {},
    enabled: true,
    model: qwen
  });
  assert.equal(highBudgetAutoLow.budget, 1024);

  const smallBudgetAutoLow = selectTurnEffort({
    baseThinking: 'auto',
    baseBudget: 512,
    step: 0,
    frictionSignals: {},
    enabled: true,
    model: qwen
  });
  assert.equal(smallBudgetAutoLow.budget, 512);

  // Explicit manual thinking levels keep the user's chosen budget untouched (including uncapped 0 or 8192)
  const manualHighUncapped = selectTurnEffort({
    baseThinking: 'high',
    baseBudget: 0,
    step: 0,
    frictionSignals: {},
    enabled: true,
    model: qwen
  });
  assert.equal(manualHighUncapped.effort, 'high');
  assert.equal(manualHighUncapped.budget, 0);

  const manualXhigh8k = selectTurnEffort({
    baseThinking: 'xhigh',
    baseBudget: 8192,
    step: 0,
    frictionSignals: {},
    enabled: true,
    model: qwen
  });
  assert.equal(manualXhigh8k.effort, 'xhigh');
  assert.equal(manualXhigh8k.budget, 8192);
});
