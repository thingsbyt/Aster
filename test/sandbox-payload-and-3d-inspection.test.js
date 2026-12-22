'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const {
  runPython,
  CODE_LIMIT,
  OUTPUT_LIMIT,
  EXTENDED_INPUT_LIMIT,
  EXTENDED_OUTPUT_LIMIT
} = require('../coding-sandbox');
const {
  buildWorkspaceWrapper,
  validateFiles,
  MAX_BYTES
} = require('../sandbox-workspace');
const { buildUnitSystemPrompt } = require('../system-prompt');
const { runUnitAgent } = require('../unit-loop');
const { RunControl } = require('../run-control');
const { PipHabitat } = require('../unit-pip-habitat');

test('Fix 1: sandbox-workspace eliminates double-base64 blowup and fits full 8 MB quota inside extended limit', () => {
  // 1 MB raw file -> ~1.333 MB single-base64 (double-base64 would be ~1.78 MB).
  const oneMbRaw = Buffer.alloc(1024 * 1024, 0x41);
  const oneMbFiles = validateFiles([{ name: 'scene/firenze1504.html', data: oneMbRaw.toString('base64') }]);
  const oneMbWrapper = buildWorkspaceWrapper('print("ok")', oneMbFiles);
  assert.ok(
    Buffer.byteLength(oneMbWrapper) < 1.45 * 1024 * 1024,
    `Expected single-base64 wrapper < 1.45 MB, got ${Buffer.byteLength(oneMbWrapper)} bytes`
  );
  assert.ok(oneMbWrapper.includes('base64.b64decode('), 'wrapper decodes single-base64 entries');

  // Full 8 MB MAX_BYTES quota must still fit comfortably under EXTENDED_INPUT_LIMIT (14 MB).
  const fullQuotaRaw = Buffer.alloc(MAX_BYTES, 0x62);
  const fullQuotaFiles = validateFiles([{ name: 'world/mesh.bin', data: fullQuotaRaw.toString('base64') }]);
  const fullWrapper = buildWorkspaceWrapper('print(len(open("world/mesh.bin","rb").read()))', fullQuotaFiles);
  assert.ok(
    Buffer.byteLength(fullWrapper) < EXTENDED_INPUT_LIMIT,
    `Full 8 MB workspace wrapper (${Buffer.byteLength(fullWrapper)}) must fit under EXTENDED_INPUT_LIMIT (${EXTENDED_INPUT_LIMIT})`
  );
  assert.ok(EXTENDED_INPUT_LIMIT >= 14 * 1024 * 1024);
  assert.ok(EXTENDED_OUTPUT_LIMIT >= 14 * 1024 * 1024);
  assert.equal(CODE_LIMIT, 50000);
  const smallFiles = validateFiles([
    { name: 'sub/café.txt', data: Buffer.from('hello "world"\nline2', 'utf8').toString('base64') }
  ]);
  const smallWrapper = buildWorkspaceWrapper('print(open("sub/café.txt", encoding="utf-8").read())', smallFiles);
  const pyCheck = spawnSync(process.platform === 'win32' ? 'python' : 'python3', ['-c', 'import sys; compile(sys.stdin.read(), "<sandbox-wrapper>", "exec")'], {
    input: smallWrapper,
    encoding: 'utf8'
  });
  if (!pyCheck.error) {
    assert.equal(pyCheck.status, 0, `Generated workspace wrapper failed Python compile: ${pyCheck.stderr}`);
  }
});

test('Fix 1: coding-sandbox reports clear distinct errors for empty code, 50 KB code limit, and 14 MB extended limit', () => {
  assert.throws(() => runPython('   '), /Provide non-empty Python code/i);
  assert.throws(() => runPython('a'.repeat(CODE_LIMIT + 10)), /Provide Python code under 50 KB/i);
  assert.throws(
    () => runPython('a'.repeat(EXTENDED_INPUT_LIMIT + 10), { extended: true }),
    /Sandbox workspace payload exceeds the 14 MB transfer limit/i
  );

  // A 1.5 MB extended payload must pass the size guard (old 750 KB ceiling used to throw "under 50 KB").
  const ac = new AbortController();
  ac.abort();
  assert.throws(
    () => runPython('x = ' + JSON.stringify('a'.repeat(1_500_000)), { extended: true, signal: ac.signal }),
    /Task stopped/i
  );
});

test('Fix 2: system-prompt and saveReviewedDraft document auto-inlined /_vendor/three.min.js export', () => {
  const prompt = buildUnitSystemPrompt('{}', { level: 'L1-lean', meterHint: true });
  assert.match(prompt, /\/_vendor\/three\.min\.js/);
  assert.match(prompt, /Project or Sources & files automatically inlines/i);
  assert.match(prompt, /never try to download or inline Three\.js in Python/i);

  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(mainSrc, /usesLocalVendorThree=\/\\\.html\?\$\/i\.test\(entry\.name\)&&\/\\\/_vendor\\\/three\\\.min\\\.js\\b\/i\.test\(draft\.text\)/);
  assert.match(mainSrc, /Exporting this HTML from Project or Sources & files automatically inlines \/_vendor\/three\.min\.js into a standalone offline file\./);
});

function makeMultiAnglePreviewHarness(turns, { previewUrl = 'fieldwork-preview://project/index.html' } = {}) {
  const control = new RunControl();
  const events = [];
  let turnIndex = 0;
  let criticHttpCalls = 0;
  const pip = new PipHabitat(null, { mode: 'protector' });
  // Ensure Defender starts healthy and calm, with SUMMON_CRITIC enabled on 2 slots.
  pip.body.energy = 0.95;
  pip.body.integrity = 0.95;
  pip.body.clarity = 0.9;

  const deps = {
    endpoint: 'http://fixture.invalid',
    model: 'qwen4-fixture',
    modelContext: 65536,
    modelOutputLimit: 4096,
    control,
    activeSignal: control.signal,
    profileJson: '{}',
    history: [],
    pipHabitat: pip,
    getViewUrl: () => previewUrl,
    getPreviewState: () => ({ previewOpen: true, previewRecoverable: false }),
    getLiveMetrics: async () => ({ slots: 2, work: { slots_effective: 2 } }),
    viewPageSettleMs: 0,
    runLegacyTool: async (name, args) => {
      if (name === 'draft_preview') {
        return JSON.stringify({
          name: 'scene.html',
          version: 1,
          consoleChecked: true,
          consoleErrors: [],
          blockedRequests: [],
          page: { url: previewUrl, title: '3D Scene' }
        });
      }
      if (name === 'preview_evaluate') {
        return JSON.stringify({
          value: { expr: args.expression, angle: turnIndex },
          notice: 'The expression ran only inside the isolated preview; results are untrusted.'
        });
      }
      if (name === 'view_page') {
        return JSON.stringify({
          url: previewUrl,
          title: '3D Scene',
          captured: true,
          imageDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
        });
      }
      return JSON.stringify({ ok: true });
    },
    fetchFn: async (_url, init) => {
      const body = JSON.parse(init.body);
      if (body.id_slot === 1) {
        criticHttpCalls += 1;
        return {
          ok: true,
          json: async () => ({
            choices: [{
              message: {
                content: JSON.stringify({ verdict: 'caution', reason: 'Text critic stub' })
              }
            }]
          })
        };
      }
      return { ok: true };
    },
    readCompletion: async () => {
      const next = turns[turnIndex++] || { role: 'assistant', content: 'Inspection complete.', finish_reason: 'stop' };
      return next;
    },
    event: (type, value) => events.push({ type, value })
  };
  return { deps, events, pip, getCriticCalls: () => criticHttpCalls };
}

test('Fix 3: alternating preview_evaluate and view_page across 4 3D camera angles does not trigger Defender stall or text-only Slot-1 Critic', async () => {
  const turns = [
    {
      role: 'assistant',
      content: null,
      finish_reason: 'tool_calls',
      tool_calls: [{ id: 't0', type: 'function', function: { name: 'draft', arguments: JSON.stringify({ action: 'preview' }) } }]
    },
    {
      role: 'assistant',
      content: null,
      finish_reason: 'tool_calls',
      tool_calls: [{ id: 't1', type: 'function', function: { name: 'verify_preview', arguments: JSON.stringify({ action: 'evaluate', expression: 'setCam("overview")' }) } }]
    },
    {
      role: 'assistant',
      content: null,
      finish_reason: 'tool_calls',
      tool_calls: [{ id: 't2', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'view_page' }) } }]
    },
    {
      role: 'assistant',
      content: null,
      finish_reason: 'tool_calls',
      tool_calls: [{ id: 't3', type: 'function', function: { name: 'verify_preview', arguments: JSON.stringify({ action: 'evaluate', expression: 'setCam("duomo_interior")' }) } }]
    },
    {
      role: 'assistant',
      content: null,
      finish_reason: 'tool_calls',
      tool_calls: [{ id: 't4', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'view_page' }) } }]
    },
    {
      role: 'assistant',
      content: null,
      finish_reason: 'tool_calls',
      tool_calls: [{ id: 't5', type: 'function', function: { name: 'verify_preview', arguments: JSON.stringify({ action: 'evaluate', expression: 'setCam("underside")' }) } }]
    },
    {
      role: 'assistant',
      content: null,
      finish_reason: 'tool_calls',
      tool_calls: [{ id: 't6', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'view_page' }) } }]
    },
    {
      role: 'assistant',
      content: null,
      finish_reason: 'tool_calls',
      tool_calls: [{ id: 't7', type: 'function', function: { name: 'verify_preview', arguments: JSON.stringify({ action: 'evaluate', expression: 'setCam("night_street")' }) } }]
    },
    {
      role: 'assistant',
      content: null,
      finish_reason: 'tool_calls',
      tool_calls: [{ id: 't8', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'view_page' }) } }]
    },
    { role: 'assistant', content: 'Verified all 4 camera angles cleanly.', finish_reason: 'stop' }
  ];

  const { deps, events } = makeMultiAnglePreviewHarness(turns);
  const res = await runUnitAgent(deps, 'Inspect the 3D scene from four camera angles.');
  assert.match(String(res.answer || ''), /Verified all 4 camera angles/);

  const stallWakes = events.filter(
    e => e.type === 'activity' && /Defender awake \(.*stall.*\)/i.test(String(e.value))
  );
  const textCriticSummons = events.filter(
    e => e.type === 'activity' && /Defender summoned Slot-1 Critic/i.test(String(e.value))
  );
  assert.equal(stallWakes.length, 0, `Unexpected stall wakes: ${JSON.stringify(stallWakes)}`);
  assert.equal(textCriticSummons.length, 0, `Unexpected text-only Slot-1 Critic calls: ${JSON.stringify(textCriticSummons)}`);
});

test('Fix 3: batched [preview_evaluate, view_page] per turn across 3 camera angles stays in Silent Watch with zero stall wakes', async () => {
  const turns = [
    {
      role: 'assistant',
      content: null,
      finish_reason: 'tool_calls',
      tool_calls: [
        { id: 'b1a', type: 'function', function: { name: 'verify_preview', arguments: JSON.stringify({ action: 'evaluate', expression: 'setCam("angle1")' }) } },
        { id: 'b1b', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'view_page' }) } }
      ]
    },
    {
      role: 'assistant',
      content: null,
      finish_reason: 'tool_calls',
      tool_calls: [
        { id: 'b2a', type: 'function', function: { name: 'verify_preview', arguments: JSON.stringify({ action: 'evaluate', expression: 'setCam("angle2")' }) } },
        { id: 'b2b', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'view_page' }) } }
      ]
    },
    {
      role: 'assistant',
      content: null,
      finish_reason: 'tool_calls',
      tool_calls: [
        { id: 'b3a', type: 'function', function: { name: 'verify_preview', arguments: JSON.stringify({ action: 'evaluate', expression: 'setCam("angle3")' }) } },
        { id: 'b3b', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'view_page' }) } }
      ]
    },
    { role: 'assistant', content: 'All 3 angles checked.', finish_reason: 'stop' }
  ];

  const { deps, events } = makeMultiAnglePreviewHarness(turns);
  await runUnitAgent(deps, 'Inspect 3 angles of the 3D scene.');
  const stallWakes = events.filter(
    e => e.type === 'activity' && /Defender awake \(.*stall.*\)/i.test(String(e.value))
  );
  const textCriticSummons = events.filter(
    e => e.type === 'activity' && /Defender summoned Slot-1 Critic/i.test(String(e.value))
  );
  assert.equal(stallWakes.length, 0, `Unexpected stall wakes: ${JSON.stringify(stallWakes)}`);
  assert.equal(textCriticSummons.length, 0, `Unexpected text-only Slot-1 Critic calls: ${JSON.stringify(textCriticSummons)}`);
});

test('Fix 3 regression guard: repeated bare view_page turns with zero preview_evaluate still trigger Defender stall', async () => {
  const turns = [
    {
      role: 'assistant',
      content: null,
      finish_reason: 'tool_calls',
      tool_calls: [{ id: 'v1', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'view_page' }) } }]
    },
    {
      role: 'assistant',
      content: null,
      finish_reason: 'tool_calls',
      tool_calls: [{ id: 'v2', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'view_page' }) } }]
    },
    {
      role: 'assistant',
      content: null,
      finish_reason: 'tool_calls',
      tool_calls: [{ id: 'v3', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'view_page' }) } }]
    },
    { role: 'assistant', content: 'Stopping.', finish_reason: 'stop' }
  ];

  const { deps, events } = makeMultiAnglePreviewHarness(turns);
  await runUnitAgent(deps, 'Look at the scene.');
  const stallWakes = events.filter(
    e => e.type === 'activity' && /Defender awake \(.*stall.*\)/i.test(String(e.value))
  );
  assert.ok(stallWakes.length >= 1, 'Repeated unchanged bare view_page turns must still wake Defender on stall');
});
