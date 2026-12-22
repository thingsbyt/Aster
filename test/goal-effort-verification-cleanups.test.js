'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { selectTurnEffort, UnitAdapter } = require('../unit-adapter');
const { ADAPTER_BY_ID } = require('../unit-strategy-adapters');
const { buildUnitSystemPrompt } = require('../system-prompt');
const { runUnitAgent, MAX_CALLS_PER_TURN } = require('../unit-loop');
const { RunControl } = require('../run-control');

function makeMockFetch(capturedBodies = []) {
  return async (_url, opts = {}) => {
    if (opts && opts.body) {
      try {
        capturedBodies.push(JSON.parse(opts.body));
      } catch {}
    }
    return { ok: true, status: 200, body: {} };
  };
}

function makeMockCompletion(turns) {
  let idx = 0;
  return async () => {
    const turn = turns[idx++] || { content: 'Done.' };
    return {
      content: turn.content || '',
      reasoning: turn.reasoning || '',
      tool_calls: turn.tool_calls || [],
      usage: { prompt_tokens: 120, completion_tokens: 40, total_tokens: 160 }
    };
  };
}

test('Cleanup 1: selectTurnEffort raises Qwen 4 auto cap to 3,072 on high-effort prompts while keeping mechanical turns at 512 and manual modes untouched', () => {
  const model = 'Qwen4-35B-A3B-Q6_K';

  const highEffortClear = selectTurnEffort({
    baseThinking: 'auto',
    baseBudget: 0,
    step: 0,
    frictionSignals: {},
    enabled: true,
    model,
    userRequestedHighEffort: true
  });
  assert.equal(highEffortClear.effort, 'low');
  assert.equal(highEffortClear.budget, 3072);
  assert.match(highEffortClear.reason, /3,072/);

  const highEffortMechanical = selectTurnEffort({
    baseThinking: 'auto',
    baseBudget: 0,
    step: 1,
    frictionSignals: { mechanicalTurn: true },
    enabled: true,
    model,
    userRequestedHighEffort: true
  });
  assert.equal(highEffortMechanical.effort, 'low');
  assert.equal(highEffortMechanical.budget, 512, 'Routine mechanical follow-ups must stay capped at 512 even on high-effort prompts');

  const highEffortFriction = selectTurnEffort({
    baseThinking: 'auto',
    baseBudget: 0,
    step: 2,
    frictionSignals: { consecutiveFailures: 2 },
    enabled: true,
    model,
    userRequestedHighEffort: true
  });
  assert.equal(highEffortFriction.effort, 'high');
  assert.equal(highEffortFriction.budget, 3072, 'Friction turns under high-effort prompts should retain the 3,072 cap');

  const standardClear = selectTurnEffort({
    baseThinking: 'auto',
    baseBudget: 0,
    step: 0,
    frictionSignals: {},
    enabled: true,
    model,
    userRequestedHighEffort: false
  });
  assert.equal(standardClear.budget, 1024, 'Standard clear cruise turns remain at 1,024');

  const manualNone = selectTurnEffort({
    baseThinking: 'none',
    baseBudget: 0,
    step: 0,
    frictionSignals: {},
    enabled: true,
    model,
    userRequestedHighEffort: true
  });
  assert.equal(manualNone.effort, 'none');
  assert.equal(manualNone.budget, 0);

  const manualXhigh = selectTurnEffort({
    baseThinking: 'xhigh',
    baseBudget: 8192,
    step: 0,
    frictionSignals: {},
    enabled: true,
    model,
    userRequestedHighEffort: true
  });
  assert.equal(manualXhigh.effort, 'xhigh');
  assert.equal(manualXhigh.budget, 8192, 'Explicit manual xhigh budget must stay untouched');
});

test('Cleanup 1 (integration): runUnitAgent passes userRequestedHighEffort into selectTurnEffort on Qwen 4 auto runs', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-gev-cleanups-'));
  try {
    const adapter = new UnitAdapter(tmpDir);
    await adapter.load();

    const highEffortBodies = [];
    const controlHigh = new RunControl();
    await runUnitAgent({
      endpoint: 'http://127.0.0.1:8081/v1',
      model: 'Qwen4-35B-A3B-Q6_K',
      modelContext: 65536,
      modelOutputLimit: 4096,
      thinking: 'auto',
      reasoningBudget: 0,
      control: controlHigh,
      activeSignal: controlHigh.signal,
      profileJson: '{}',
      history: [],
      unitAdapter: adapter,
      fetchFn: makeMockFetch(highEffortBodies),
      readCompletion: makeMockCompletion([{ content: 'Crafted carefully.' }]),
      getLiveMetrics: async () => ({ slots: 1 }),
      getSlots: () => 1,
      getViewUrl: () => '',
      getObservedUrls: () => new Set(),
      getPreviewState: () => ({ previewOpen: false, previewRecoverable: false }),
      readCurrentDraft: async () => null,
      event: () => {},
      runLegacyTool: async () => '{}'
    }, 'Take your time and spare no effort on this analysis.');

    assert.equal(highEffortBodies.length, 1);
    assert.equal(highEffortBodies[0].reasoning_budget_tokens, 3072);

    const normalBodies = [];
    const controlNormal = new RunControl();
    await runUnitAgent({
      endpoint: 'http://127.0.0.1:8081/v1',
      model: 'Qwen4-35B-A3B-Q6_K',
      modelContext: 65536,
      modelOutputLimit: 4096,
      thinking: 'auto',
      reasoningBudget: 0,
      control: controlNormal,
      activeSignal: controlNormal.signal,
      profileJson: '{}',
      history: [],
      unitAdapter: adapter,
      fetchFn: makeMockFetch(normalBodies),
      readCompletion: makeMockCompletion([{ content: 'Quick answer.' }]),
      getLiveMetrics: async () => ({ slots: 1 }),
      getSlots: () => 1,
      getViewUrl: () => '',
      getObservedUrls: () => new Set(),
      getPreviewState: () => ({ previewOpen: false, previewRecoverable: false }),
      readCurrentDraft: async () => null,
      event: () => {},
      runLegacyTool: async () => '{}'
    }, 'What is 2 + 2?');

    assert.equal(normalBodies.length, 1);
    assert.equal(normalBodies[0].reasoning_budget_tokens, 1024);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Cleanup 2: Creative Studio strategyBrief uses verification-driven refinement instead of hardcoded 2-edit or 150-240 line limits', () => {
  const creative = ADAPTER_BY_ID.get('creative-build');
  assert.ok(creative, 'creative-build adapter must exist');
  assert.doesNotMatch(creative.tagline, /2-edit cap/i);
  assert.doesNotMatch(creative.strategyBrief, /at most 2 post-preview polish edits/i);
  assert.doesNotMatch(creative.strategyBrief, /150-240 lines/i);
  assert.match(creative.strategyBrief, /compact chunks/i);
  assert.match(creative.strategyBrief, /un-overlaid browse\(action="view_page"\)/i);
  assert.match(creative.strategyBrief, /use run_python whenever helpful/i);
  assert.match(creative.strategyBrief, /visual inspection and console checks confirm the build meets the user's goal/i);
});

test('Cleanup 3: buildUnitSystemPrompt encourages run_python for computation/data alongside draft authoring and direct read_sources_together for supplied URLs', () => {
  const prompt = buildUnitSystemPrompt('{}', { level: 'L1-lean', meterHint: true });
  assert.doesNotMatch(prompt, /never use run_python/i);
  assert.match(prompt, /author HTML\/JS\/CSS with draft\(action="start_new"\|"edit"\)/i);
  assert.match(prompt, /use sandbox\(action="run_python"\) for computation or data\/color arrays/i);
  assert.match(prompt, /if the user gave exact URLs, read them directly via browse\(action="read_sources_together", urls=\[\.\.\.\]\) \(skip search_web\)/i);
});

test('Cleanup 4: MAX_CALLS_PER_TURN is 8 and runUnitAgent executes up to 8 tool calls in a single turn while trimming a 9th', async () => {
  assert.equal(MAX_CALLS_PER_TURN, 8);

  const executedLabels = [];
  const calls = Array.from({ length: 9 }, (_, i) => ({
    id: `calc_${i + 1}`,
    type: 'function',
    function: {
      name: 'sandbox',
      arguments: JSON.stringify({
        action: 'calculate',
        steps: [{ label: `p${i + 1}`, expression: `${i + 1} * 10` }]
      })
    }
  }));

  const control = new RunControl();
  const res = await runUnitAgent({
    endpoint: 'http://127.0.0.1:8081/v1',
    model: 'test-model',
    modelContext: 32768,
    modelOutputLimit: 4096,
    thinking: 'auto',
    reasoningBudget: 0,
    control,
    activeSignal: control.signal,
    profileJson: '{}',
    history: [],
    fetchFn: makeMockFetch(),
    readCompletion: makeMockCompletion([
      { content: '', tool_calls: calls },
      { content: 'All 8 calculations completed in one batch.' }
    ]),
    getLiveMetrics: async () => ({ slots: 1 }),
    getSlots: () => 1,
    getViewUrl: () => '',
    getObservedUrls: () => new Set(),
    getPreviewState: () => ({ previewOpen: false, previewRecoverable: false }),
    readCurrentDraft: async () => null,
    event: () => {},
    runLegacyTool: async (name, args) => {
      if (name === 'calculate_quantities') {
        const label = args?.steps?.[0]?.label || '';
        executedLabels.push(label);
        return JSON.stringify({ ok: true, label });
      }
      return '{}';
    }
  }, 'Compute 8 quick products in parallel.');

  assert.equal(executedLabels.length, 8, 'All 8 parallel tool calls should run in a single turn, trimming only the 9th');
  assert.deepEqual(executedLabels, ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8']);
  assert.match(String(typeof res === 'string' ? res : (res?.answer || res?.text || '')), /All 8 calculations completed/);
});
