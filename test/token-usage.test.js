const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const { RunMeter, emptyTokenUsage, normalizeTokenUsage, addTokenUsage } = require('../unit-meter');
const { ChatStore } = require('../chat-store');
const { Store } = require('../store');
const { runUnitAgent } = require('../unit-loop');
const { RunControl } = require('../run-control');

test('RunMeter accumulates exact run, session, and lifetime token totals with KV-cached estimates', () => {
  const meter = new RunMeter({
    harness: 'unit',
    model: 'Qwen4-35B-A3B-Q6_K',
    tokenUsageBaselines: {
      session: { prompt: 10000, completion: 1200, cached: 8000, requests: 4 },
      lifetime: { prompt: 100000, completion: 15000, cached: 82000, requests: 40 }
    }
  });

  meter.recordModelTurn({
    step: 1,
    contextChars: 4000,
    outputChars: 200,
    usage: { prompt_tokens: 1200, completion_tokens: 180, prompt_tokens_details: { cached_tokens: 900 } }
  });
  meter.recordModelTurn({
    step: 2,
    contextChars: 5200,
    outputChars: 300,
    usage: { prompt_tokens: 1500, completion_tokens: 220, cached_tokens: 1300 }
  });

  const snap = meter.snapshot();
  assert.equal(snap.tokenUsage.prompt, 2700);
  assert.equal(snap.tokenUsage.completion, 400);
  assert.equal(snap.tokenUsage.total, 3100);
  assert.equal(snap.tokenUsage.cached, 2200);
  assert.equal(snap.tokenUsage.uncachedPrompt, 500);
  assert.equal(snap.tokenUsage.requests, 2);

  assert.equal(snap.tokenTotals.session.total, 11200 + 3100);
  assert.equal(snap.tokenTotals.session.cached, 8000 + 2200);
  assert.equal(snap.tokenTotals.lifetime.total, 115000 + 3100);
  assert.equal(snap.tokenTotals.lifetime.cached, 82000 + 2200);

  // Also works when KV reuse comes from llama.cpp/Strata telemetry instead of usage.cached_tokens
  const kvMeter = new RunMeter({ harness: 'unit', model: 'Qwen4-35B-A3B-Q6_K' });
  kvMeter.updateLiveMetrics({
    speed: 75,
    lastRequest: { id: 'req-1', promptTokens: 2000, reusedTokens: 1700, uncachedTokens: 300, outputTokens: 150, kvReusePct: 85, promptMs: 20, decodeMs: 2000 }
  });
  kvMeter.recordModelTurn({ step: 1, usage: { prompt_tokens: 2000, completion_tokens: 150 } });
  const kvTrace = kvMeter.finish('completed');
  assert.equal(kvTrace.tokenUsage.cached, 1700);
  assert.equal(kvTrace.tokenUsage.uncachedPrompt, 300);
  assert.equal(kvTrace.tokenUsage.total, 2150);
});

test('ChatStore and Store persist session and lifetime token totals across restarts without double-counting', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lumen-tokens-store-'));
  try {
    const chats = await new ChatStore(dir).load();
    const store = await new Store(dir).load();
    const chatId = chats.data.activeId;

    const trace1 = {
      harness: 'unit',
      status: 'completed',
      startedAt: '2026-12-08T16:00:00.000Z',
      endedAt: '2026-12-08T16:00:10.000Z',
      tokenUsage: { prompt: 3000, completion: 450, cached: 2400, requests: 3 }
    };
    await chats.saveUnitMetrics(chatId, trace1);
    // Saving the exact same run trace twice must NOT double-count session tokens
    await chats.saveUnitMetrics(chatId, trace1);
    await store.addTokenUsage(trace1.tokenUsage);

    const trace2 = {
      harness: 'unit',
      status: 'completed',
      startedAt: '2026-12-08T16:02:00.000Z',
      endedAt: '2026-12-08T16:02:15.000Z',
      tokenUsage: { prompt: 4000, completion: 550, cached: 3500, requests: 4 }
    };
    await chats.saveUnitMetrics(chatId, trace2);
    await store.addTokenUsage(trace2.tokenUsage);

    // Reload both stores from disk
    const chats2 = await new ChatStore(dir).load();
    const store2 = await new Store(dir).load();
    const sess = await chats2.getTokenUsage(chatId);
    const life = store2.getTokenUsage();

    assert.equal(sess.prompt, 7000);
    assert.equal(sess.completion, 1000);
    assert.equal(sess.total, 8000);
    assert.equal(sess.cached, 5900);
    assert.equal(sess.uncachedPrompt, 1100);
    assert.equal(sess.runs, 2);

    assert.equal(life.prompt, 7000);
    assert.equal(life.completion, 1000);
    assert.equal(life.total, 8000);
    assert.equal(life.cached, 5900);
    assert.equal(life.runs, 2);

    // Helper math sanity
    assert.deepEqual(normalizeTokenUsage(emptyTokenUsage()), { prompt: 0, completion: 0, total: 0, cached: 0, uncachedPrompt: 0, requests: 0 });
    assert.equal(addTokenUsage(sess, { prompt: 100, completion: 50 }).total, 8150);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('runUnitAgent emits live tokenTotals in unit-meter events and HUD/HTML wiring exists', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lumen-tokens-e2e-'));
  try {
    const meterEvents = [];
    const c = new RunControl();
    const res = await runUnitAgent({
      endpoint: 'http://127.0.0.1:8081/v1',
      model: 'Qwen4-35B-A3B-Q6_K',
      modelContext: 65536,
      modelOutputLimit: 8192,
      maxSteps: 4,
      control: c,
      activeSignal: c.signal,
      profileJson: '{}',
      history: [],
      tokenUsageBaselines: {
        session: { prompt: 500, completion: 100, cached: 300, requests: 1 },
        lifetime: { prompt: 5000, completion: 1000, cached: 3500, requests: 10 }
      },
      fetchFn: async () => ({ ok: true, status: 200, body: null, text: async () => '' }),
      readCompletion: async () => ({
        content: 'Done.',
        finish_reason: 'stop',
        usage: { prompt_tokens: 800, completion_tokens: 120, cached_tokens: 600 }
      }),
      event: (type, val) => { if (type === 'unit-meter') meterEvents.push(val); },
      runLegacyTool: async () => '{}'
    }, 'Quick check.');

    assert.equal(res.trace.tokenUsage.total, 920);
    assert.equal(res.trace.tokenUsage.cached, 600);
    const lastMeter = meterEvents.at(-1);
    assert.ok(lastMeter && lastMeter.tokenTotals);
    assert.equal(lastMeter.tokenTotals.run.total, 920);
    assert.equal(lastMeter.tokenTotals.session.total, 600 + 920);
    assert.equal(lastMeter.tokenTotals.lifetime.total, 6000 + 920);

    const html = await fs.readFile(path.join(__dirname, '..', 'index.html'), 'utf8');
    const renderer = await fs.readFile(path.join(__dirname, '..', 'renderer.js'), 'utf8');
    assert.ok(html.includes('id="unit-tokens"'));
    assert.ok(renderer.includes('renderUnitTokenPill'));
    assert.ok(renderer.includes('KV-cached'));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Shakedown Fix #7: cached prompt tokens prefer exact per-request counts, scale fallback proportionally, and never double-count timings + telemetry', async () => {
  // 1. Exact per-request cached_tokens (including cold-cache 0) is never overridden by inflated server-wide kvStats
  const exactMeter = new RunMeter({ harness: 'unit', model: 'Qwen4-35B-A3B-Q6_K' });
  exactMeter.updateLiveMetrics({
    speed: 80,
    lastRequest: { id: 'slot1-critic', promptTokens: 20000, reusedTokens: 19500, uncachedTokens: 500, outputTokens: 80, kvReusePct: 98 }
  });
  exactMeter.recordModelTurn({
    step: 1,
    usage: { prompt_tokens: 10000, completion_tokens: 400, cached_tokens: 0 }
  });
  exactMeter.recordModelTurn({
    step: 2,
    usage: { prompt_tokens: 12000, completion_tokens: 300, cached_tokens: 8500 }
  });
  const exactSnap = exactMeter.runTokenUsage();
  assert.equal(exactSnap.prompt, 22000);
  assert.equal(exactSnap.cached, 8500);
  assert.equal(exactSnap.uncachedPrompt, 13500);

  // 2. Fallback without per-request cached_tokens scales proportionally when telemetry saw extra server requests
  const fallbackMeter = new RunMeter({ harness: 'unit', model: 'Qwen4-35B-A3B-Q6_K' });
  fallbackMeter.updateLiveMetrics({
    speed: 80,
    lastRequest: { id: 'main-1', promptTokens: 10000, reusedTokens: 7000, uncachedTokens: 3000, outputTokens: 200, kvReusePct: 70 }
  });
  fallbackMeter.updateLiveMetrics({
    speed: 80,
    lastRequest: { id: 'slot1-critic-1', promptTokens: 10000, reusedTokens: 7000, uncachedTokens: 3000, outputTokens: 100, kvReusePct: 70 }
  });
  fallbackMeter.recordModelTurn({
    step: 1,
    usage: { prompt_tokens: 10000, completion_tokens: 200 }
  });
  const fallbackSnap = fallbackMeter.runTokenUsage();
  assert.equal(fallbackSnap.prompt, 10000);
  assert.equal(fallbackSnap.cached, 7000);
  assert.equal(fallbackSnap.uncachedPrompt, 3000);

  // 3. End-to-end runUnitAgent: msg.timings.cache_n + separate Strata recent[0].id must NOT double-count cached tokens
  const c = new RunControl();
  let telemetryPoll = 0;
  const res = await runUnitAgent({
    endpoint: 'http://127.0.0.1:8081/v1',
    model: 'Qwen4-35B-A3B-Q6_K',
    modelContext: 65536,
    modelOutputLimit: 8192,
    maxSteps: 4,
    control: c,
    activeSignal: c.signal,
    profileJson: '{}',
    history: [],
    getLiveMetrics: async () => {
      telemetryPoll++;
      return {
        speed: 78,
        slots: 2,
        lastRequest: {
          id: `strata-internal-${telemetryPoll}`,
          promptTokens: 10000,
          reusedTokens: 7500,
          uncachedTokens: 2500,
          outputTokens: 150,
          kvReusePct: 75
        }
      };
    },
    fetchFn: async () => ({ ok: true, status: 200, body: null, text: async () => '' }),
    readCompletion: async () => ({
      content: 'All done.',
      finish_reason: 'stop',
      usage: { prompt_tokens: 10000, completion_tokens: 150 },
      timings: { cache_n: 7500, prompt_n: 2500, prompt_ms: 400, predicted_n: 150, predicted_ms: 2000, predicted_per_second: 75 }
    }),
    event: () => {},
    runLegacyTool: async () => '{}'
  }, 'Quick check.');

  assert.equal(res.trace.tokenUsage.prompt, 10000);
  assert.equal(res.trace.tokenUsage.cached, 7500);
  assert.equal(res.trace.tokenUsage.uncachedPrompt, 2500);
  // Server-wide diagnostic telemetry (preSample + timingSample) must not inflate run tokenUsage.cached,
  // and postSample must not triple-count after timingSample already recorded the turn.
  assert.equal(res.trace.totalReusedTokens, 15000);
});
