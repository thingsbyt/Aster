'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { RunMeter, parseStrataTelemetry, estimateTokens, formatCompactCount, formatElapsed } = require('../unit-meter');

test('RunMeter tracks steps, context usage, live Strata telemetry, and formats Freehand-style footer', () => {
  let clock = 1000;
  const meter = new RunMeter({
    harness: 'unit',
    model: 'inkling-2-mini',
    modelContext: 131072,
    maxSteps: 200,
    scaffoldLevel: 'L1-lean',
    startedAt: clock,
    now: () => clock
  });

  meter.updateLiveMetrics({ speed: 47.64, gpuUtil: 88, slots: 1 });
  meter.setBlockStats({ active: 4, pinned: 1, folded: 2, pruned: 0 });
  clock += 12000;
  meter.recordModelTurn({ step: 3, contextChars: 32000, outputChars: 800, reasoningChars: 1200, toolCallCount: 2, finishReason: 'tool_calls' });
  meter.recordToolOutcome({ ok: true, verified: true, sourceUrl: 'https://arxiv.org/abs/2612.02442' });
  meter.recordToolOutcome({ ok: true, savedFile: 'demo.html' });

  const footer = meter.formatFooter();
  assert.match(footer, /^\[unit-meter\]/);
  assert.match(footer, /step=3\/200/);
  assert.match(footer, /ctx=8\.0k\/131\.1k \(6%\)/);
  assert.match(footer, /calls=2 \(0 err\)/);
  assert.match(footer, /verified=1\/1/);
  assert.match(footer, /blocks=4 \(1 pinned, 2 folded\)/);
  assert.match(footer, /progress=strong/);
  assert.match(footer, /scaffold=L1-lean/);
  assert.match(footer, /tok\/s=47\.6/);
  assert.match(footer, /elapsed=12s/);

  const trace = meter.finish('completed');
  assert.equal(trace.harness, 'unit');
  assert.equal(trace.model, 'inkling-2-mini');
  assert.equal(trace.status, 'completed');
  assert.equal(trace.elapsedMs, 12000);
  assert.equal(trace.sourcesOpened, 1);
  assert.equal(trace.savedFiles, 1);
  assert.equal(trace.slots, 1);
  assert.equal(trace.verifications.passed, 1);
  assert.equal(trace.stepHistory.length, 1);
});

test('RunMeter progressState degrades cleanly on repeated failures and stalls', () => {
  const meter = new RunMeter({ harness: 'unit', modelContext: 65536 });
  assert.equal(meter.progressState(), 'steady');

  meter.recordToolOutcome({ ok: false, schemaError: true });
  meter.recordToolOutcome({ ok: false });
  assert.equal(meter.progressState(), 'slow');

  meter.recordToolOutcome({ ok: false, repeated: true });
  meter.recordToolOutcome({ ok: false, repeated: true });
  assert.equal(meter.progressState(), 'stalled');
  assert.equal(meter.toolCalls.schemaErrors, 1);
  assert.equal(meter.toolCalls.repeated, 2);
});

test('RunMeter formatting helpers stay deterministic across ranges', () => {
  assert.equal(estimateTokens(400), 100);
  assert.equal(formatCompactCount(950), '950');
  assert.equal(formatCompactCount(14200), '14.2k');
  assert.equal(formatCompactCount(1500000), '1.5M');
  assert.equal(formatElapsed(5000), '5s');
  assert.equal(formatElapsed(125000), '2m05s');
});

test('parseStrataTelemetry extracts decode speed, prefill speed, and KV reuse % and RunMeter deduplicates requests', () => {
  const sample = parseStrataTelemetry({
    model: { id: 'inkling-2-mini' },
    work: { slots_effective: 1, active: 0, queued: 0 },
    rates: { answer_tok_s: null, prefill_tok_s: null },
    devices: [{ util: 72, mem_used: 1000, mem_total: 2000 }],
    recent: [{
      id: 'req-abc',
      prompt_tokens: 10000,
      reused: 8500,
      output_tokens: 120,
      prompt_ms: 3000,
      decode_ms: 3000,
      finish: 'stop'
    }]
  });

  assert.equal(sample.speed, 40);
  assert.equal(sample.prefillSpeed, 500);
  assert.equal(sample.lastRequest.kvReusePct, 85);

  const meter = new RunMeter({ harness: 'unit', modelContext: 131072 });
  meter.updateLiveMetrics(sample, { recordRequest: true });
  // Polling the same request ID twice must not double-count tokens
  meter.updateLiveMetrics(sample, { recordRequest: true });
  assert.equal(meter.kvStats.totalPromptTokens, 10000);
  assert.equal(meter.kvStats.totalReusedTokens, 8500);
  assert.equal(meter.kvStats.totalUncachedTokens, 1500);
  assert.equal(meter.snapshot().kvReusePct, 85);
  assert.match(meter.formatFooter(), /kv=85%/);
  assert.match(meter.formatFooter(), /tok\/s=40/);
});

test('RunMeter estimateRebaseEconomics distinguishes near-free tail folds from costly early KV rebases', () => {
  const meter = new RunMeter({ harness: 'unit', modelContext: 131072 });
  meter.updateLiveMetrics({ speed: 38, prefillSpeed: 500, slots: 1 });

  const nearTail = meter.estimateRebaseEconomics({ savedChars: 2400, tailCharsAfterBlock: 400 });
  assert.equal(nearTail.netBeneficial, true);
  assert.equal(nearTail.kvImpact, 'near-free');

  const earlyTiny = meter.estimateRebaseEconomics({ savedChars: 800, tailCharsAfterBlock: 20000 });
  assert.equal(earlyTiny.netBeneficial, false);
  assert.equal(earlyTiny.kvImpact, 'rebases-tail');
  assert.ok(earlyTiny.rebaseCostMs >= 9000);

  const earlyHuge = meter.estimateRebaseEconomics({ savedChars: 28000, tailCharsAfterBlock: 16000 });
  assert.equal(earlyHuge.netBeneficial, true);
});
