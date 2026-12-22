'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const { applyChanges, findClosestSnippet } = require('../attachment-edit');
const { ChatStore } = require('../chat-store');
const { formatSandboxFailure } = require('../sandbox-workspace');
const { mapKernelCall } = require('../unit-kernel-tools');
const { continuationReason, finalVerificationWarnings } = require('../task-harness');
const { selectTurnEffort, UnitAdapter } = require('../unit-adapter');
const { PipHabitat } = require('../unit-pip-habitat');
const { runUnitAgent } = require('../unit-loop');
const { readCompletion } = require('../stream');
const { RunControl } = require('../run-control');

function sseResponse(payload) {
  const chunks = [];
  if (payload.content) {
    chunks.push(`data: ${JSON.stringify({ choices: [{ delta: { content: payload.content }, finish_reason: null }] })}\n\n`);
  }
  if (payload.tool_calls) {
    chunks.push(`data: ${JSON.stringify({
      choices: [{
        delta: {
          tool_calls: payload.tool_calls.map((tc, i) => ({
            index: i,
            id: tc.id || `call_${i + 1}`,
            type: 'function',
            function: { name: tc.name, arguments: JSON.stringify(tc.args || {}) }
          }))
        },
        finish_reason: null
      }]
    })}\n\n`);
  }
  chunks.push(`data: ${JSON.stringify({
    choices: [{ delta: {}, finish_reason: payload.tool_calls ? 'tool_calls' : 'stop' }],
    usage: { prompt_tokens: 400, completion_tokens: 60 }
  })}\n\n`);
  chunks.push('data: [DONE]\n\n');
  const bodyText = chunks.join('');
  return new Response(bodyText, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

test('Fix 2: kernel maps draft:edit and sandbox:save_draft with omitted version, while rejecting invalid version', () => {
  const editNoVer = mapKernelCall('draft', { action: 'edit', changes: [{ find: 'a', replace: 'b' }] });
  assert.equal(editNoVer.kind, 'legacy');
  assert.equal(editNoVer.toolName, 'draft_edit');
  assert.equal(editNoVer.toolArgs.version, undefined);

  const saveNoVer = mapKernelCall('sandbox', { action: 'save_draft', path: 'out.html', draft_name: 'sim.html' });
  assert.equal(saveNoVer.kind, 'legacy');
  assert.equal(saveNoVer.toolName, 'sandbox_save_draft');
  assert.equal(saveNoVer.toolArgs.version, undefined);
  assert.equal(saveNoVer.toolArgs.draft_name, 'sim.html');

  const badVerEdit = mapKernelCall('draft', { action: 'edit', version: 'v1', changes: [{ find: 'a', replace: 'b' }] });
  assert.equal(badVerEdit.kind, 'error');
  assert.match(badVerEdit.message, /requires integer "version"/);

  const badVerSave = mapKernelCall('sandbox', { action: 'save_draft', path: 'out.html', version: 1.5 });
  assert.equal(badVerSave.kind, 'error');
  assert.match(badVerSave.message, /requires integer "version"/);
});

test('Fix 2: ChatStore.updateDraft auto-defaults omitted version but rejects explicit stale version', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lumen-auto-ver-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const store = await new ChatStore(dir).load();
  const id = (await store.list()).activeId;
  await store.startNewDraft(id, 'app.js', 'const speed = 1;\nconst color = "blue";\n');

  const ed1 = await store.updateDraft(id, [{ find: 'speed = 1', replace: 'speed = 2' }], undefined);
  assert.equal(ed1.version, 1);

  await assert.rejects(
    store.updateDraft(id, [{ find: 'color = "blue"', replace: 'color = "red"' }], 0),
    /Draft version changed; current version is 1/
  );

  const ed2 = await store.updateDraft(id, [{ find: 'color = "blue"', replace: 'color = "red"' }], null);
  assert.equal(ed2.version, 2);
  assert.match((await store.get(id)).draft.text, /speed = 2[\s\S]*color = "red"/);
});

test('Fix 2: applyChanges returns inline closest-lines snippet on miss while keeping standard prefix', () => {
  const src = [
    'function initScene() {',
    '  const cameraFov = 55;',
    '  const cameraNear = 0.1;',
    '  const cameraFar = 2000;',
    '  const renderer = new THREE.WebGLRenderer({ antialias: true });',
    '  return renderer;',
    '}'
  ].join('\n');

  const snippet = findClosestSnippet(src, '  const cameraFov = 60;\n  const cameraNear = 0.5;');
  assert.match(snippet, /L2\|  const cameraFov = 55;/);

  assert.throws(
    () => applyChanges(src, [{ find: '  const cameraFov = 60;', replace: '  const cameraFov = 70;' }]),
    err => {
      assert.match(err.message, /^Change 1 was not found in the current text\. No changes were applied\./);
      assert.match(err.message, /Closest lines in current draft:/);
      assert.match(err.message, /L2\|  const cameraFov = 55;/);
      return true;
    }
  );
});

test('Fix 2: formatSandboxFailure gives clear exit-137 OOM and exit-124 timeout hints', () => {
  const oom = formatSandboxFailure(137, '');
  assert.match(oom, /137/);
  assert.match(oom, /SIGKILL|Out of Memory/i);
  assert.match(oom, /memory|chunk|stream|batch/i);

  const timeout = formatSandboxFailure(124, '');
  assert.match(timeout, /124/);
  assert.match(timeout, /timed out|terminated/i);
});

test('Fix 3: clean draft_preview (consoleChecked: true) satisfies startup console check without redundant preview_errors', () => {
  const cleanPreviewActions = [
    { name: 'draft_start_new', ok: true, draftChanged: true },
    { name: 'draft_preview', ok: true, consoleChecked: true },
    { name: 'sandbox_save_draft', ok: true, savedName: 'scene.html' }
  ];
  assert.equal(
    continuationReason({
      request: 'Build and save scene.html',
      answer: 'I saved scene.html and confirmed zero console errors.',
      actions: cleanPreviewActions,
      attempts: 0
    }),
    null
  );
  assert.deepEqual(
    finalVerificationWarnings({
      request: 'Build and save scene.html',
      answer: 'I saved scene.html with no console errors.',
      actions: cleanPreviewActions
    }),
    []
  );

  // If an interaction occurs AFTER draft_preview, preview_errors is still required for post-interaction console claims
  const afterInteraction = [
    ...cleanPreviewActions,
    { name: 'preview_test_key', ok: true }
  ];
  const warnings = finalVerificationWarnings({
    request: 'Build and test scene.html',
    answer: 'I tested movement with no console errors.',
    actions: afterInteraction
  });
  assert.ok(warnings.some(w => /console was not checked after the latest test or edit/i.test(w)));

  // Unchecked/dirty draft_preview (consoleChecked not true) still requires preview_errors
  const dirtyPreview = [
    { name: 'draft_start_new', ok: true, draftChanged: true },
    { name: 'draft_preview', ok: true },
    { name: 'sandbox_save_draft', ok: true, savedName: 'scene.html' }
  ];
  assert.match(
    continuationReason({
      request: 'Build and save scene.html',
      answer: 'Saved with no console errors.',
      actions: dirtyPreview,
      attempts: 0
    }) || '',
    /console was not checked/
  );
});

test('Fix 3: selectTurnEffort applies lean 512-tok cap on Qwen 4 auto mechanical follow-ups without touching manual modes', () => {
  const mech = selectTurnEffort({
    baseThinking: 'auto',
    baseBudget: 0,
    step: 3,
    frictionSignals: { mechanicalTurn: true },
    enabled: true,
    model: 'Qwen4-35B-A3B-Q6_K'
  });
  assert.equal(mech.effort, 'low');
  assert.equal(mech.budget, 512);
  assert.equal(mech.escalated, false);

  const regularClear = selectTurnEffort({
    baseThinking: 'auto',
    baseBudget: 0,
    step: 3,
    frictionSignals: { mechanicalTurn: false },
    enabled: true,
    model: 'Qwen4-35B-A3B-Q6_K'
  });
  assert.equal(regularClear.effort, 'low');
  assert.equal(regularClear.budget, 1024);

  // Explicit manual thinking stays untouched even on mechanicalTurn
  const manualHigh = selectTurnEffort({
    baseThinking: 'high',
    baseBudget: 4096,
    step: 3,
    frictionSignals: { mechanicalTurn: true },
    enabled: true,
    model: 'Qwen4-35B-A3B-Q6_K'
  });
  assert.equal(manualHigh.effort, 'high');
  assert.equal(manualHigh.budget, 4096);
});

test('Fix 1: Defender BREAK_LOOP_PIVOT uses code/preview wording (not browser control wording) on code turns', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lumen-code-cue-'));
  const pip = new PipHabitat(dir);
  t.after(async () => {
    await pip.saveQueue?.catch(() => {});
    await fs.rm(dir, { recursive: true, force: true });
  });
  await pip.load();
  await pip.setMode('protector');

  const dirCode = pip._buildDirective(
    'BREAK_LOOP_PIVOT',
    new Float32Array(20).fill(0).map((v, i) => (i === 5 || i === 8 ? 0.8 : 0)),
    { lastToolCategory: 'code', remainingPlanSteps: 0 }
  );
  assert.match(dirCode.nudge || '', /code, draft, or preview step/i);
  assert.doesNotMatch(dirCode.nudge || '', /browse\(action="read_page"\)/i);

  const dirPlanCode = pip._buildDirective(
    'BREAK_LOOP_PIVOT',
    new Float32Array(20).fill(0).map((v, i) => (i === 5 || i === 8 ? 0.8 : 0)),
    { lastToolCategory: 'code', remainingPlanSteps: 2 }
  );
  assert.match(dirPlanCode.nudge || '', /2 required plan steps remain incomplete/i);
  assert.match(dirPlanCode.nudge || '', /failing command/i);
});

test('Fix 1: Defender deduplicates repeated remainingPlanSteps cues when plan has not changed', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lumen-plan-dedup-'));
  const pip = new PipHabitat(dir);
  t.after(async () => {
    await pip.saveQueue?.catch(() => {});
    await fs.rm(dir, { recursive: true, force: true });
  });
  await pip.load();
  await pip.setMode('protector');
  // Force Defender to emit the remainingPlanSteps BREAK_LOOP_PIVOT cue on every friction turn
  pip.stepTurn = (_tel, meta) => ({
    awake: true,
    wakeReasons: ['failure'],
    actionName: 'BREAK_LOOP_PIVOT',
    directive: pip._buildDirective(
      'BREAK_LOOP_PIVOT',
      new Float32Array(20).fill(0).map((v, i) => (i === 5 || i === 8 ? 0.8 : 0)),
      meta
    )
  });
  pip.observeOutcome = () => ({});

  const seenRequests = [];
  let turn = 0;
  const responses = [
    {
      tool_calls: [{
        id: 'p1',
        name: 'evidence',
        args: {
          action: 'set_plan',
          steps: [{ title: 'Build solver', status: 'in_progress', check: 'Passes tests' }]
        }
      }]
    },
    { tool_calls: [{ id: 'p2', name: 'sandbox', args: { action: 'run_python', code: '1/0', purpose: 'test 1' } }] },
    { tool_calls: [{ id: 'p3', name: 'sandbox', args: { action: 'run_python', code: '1/0', purpose: 'test 2' } }] },
    {
      tool_calls: [{
        id: 'p4',
        name: 'evidence',
        args: {
          action: 'set_plan',
          steps: [{ title: 'Build solver', status: 'done', check: 'Passes tests' }]
        }
      }]
    },
    { content: 'All done.' }
  ];

  const control = new RunControl();
  await runUnitAgent({
    input: 'Build solver.',
    history: [],
    profileJson: '{}',
    endpoint: 'http://127.0.0.1:8081/v1',
    model: 'Qwen4-35B-A3B-Q6_K',
    modelContext: 65536,
    modelOutputLimit: 4096,
    thinking: 'auto',
    reasoningBudget: 0,
    control,
    activeSignal: control.signal,
    readCompletion,
    pipHabitat: pip,
    fetchFn: async (_url, init) => {
      const body = JSON.parse(init.body);
      seenRequests.push(body);
      return sseResponse(responses[turn++] || { content: 'Done.' });
    },
    runLegacyTool: async (name, args) => {
      if (name === 'set_plan') return JSON.stringify({ plan: args.steps });
      if (name === 'sandbox_run_python') return JSON.stringify({ exitCode: 1, stderr: 'ZeroDivisionError', stdout: '' });
      return '{}';
    }
  });

  // Across turns 1, 2, 3 while the 1-step plan stayed unchanged, the identical plan cue must appear at most ONCE
  const finalMessages = seenRequests.at(-1)?.messages || [];
  const planCueCount = finalMessages.filter(
    m => m.role === 'user' && typeof m.content === 'string' && /required plan step/i.test(m.content)
  ).length;
  assert.equal(planCueCount, 1);
});

test('Fix 1 & 3 end-to-end: stop-time Completion Gate fires once on unfinished plan/unsaved multi-drafts, and schema/version errors do not escalate effort', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lumen-e2e-gate-'));
  const adapter = new UnitAdapter(dir);
  t.after(async () => {
    await adapter.saveQueue?.catch(() => {});
    await fs.rm(dir, { recursive: true, force: true });
  });
  await adapter.load();
  const seenRequests = [];
  let turn = 0;
  const responses = [
    // Turn 0: set plan with 2 steps + create 2 drafts
    {
      tool_calls: [
        {
          id: 'c1',
          name: 'evidence',
          args: {
            action: 'set_plan',
            steps: [
              { title: 'Create dataset and report', status: 'in_progress', check: 'Both files saved' },
              { title: 'Verify outputs', status: 'pending', check: 'Outputs checked' }
            ]
          }
        },
        { id: 'c2', name: 'draft', args: { action: 'start_new', name: 'data.csv', content: 'a,b\n1,2\n' } },
        { id: 'c3', name: 'draft', args: { action: 'start_new', name: 'report.html', content: '<!doctype html><h1>Report</h1>' } }
      ]
    },
    // Turn 1: two intentional version mismatch errors in a row — must NOT escalate Qwen 4 effort to high
    {
      tool_calls: [
        { id: 'c4', name: 'draft', args: { action: 'edit', name: 'report.html', version: 99, changes: [{ find: 'Report', replace: 'V2' }] } }
      ]
    },
    {
      tool_calls: [
        { id: 'c5', name: 'draft', args: { action: 'edit', name: 'report.html', version: 98, changes: [{ find: 'Report', replace: 'V2' }] } }
      ]
    },
    // Turn 3: premature stop with unfinished plan & 2 unsaved drafts -> Completion Gate must catch ONCE
    { content: 'Everything is ready and finished!' },
    // Turn 4: after Completion Gate nudge, save both drafts & mark plan done
    {
      tool_calls: [
        { id: 'c6', name: 'sandbox', args: { action: 'save_draft', path: 'data.csv', draft_name: 'data.csv' } },
        { id: 'c7', name: 'sandbox', args: { action: 'save_draft', path: 'report.html', draft_name: 'report.html' } },
        {
          id: 'c8',
          name: 'evidence',
          args: {
            action: 'set_plan',
            steps: [
              { title: 'Create dataset and report', status: 'done', check: 'Both files saved' },
              { title: 'Verify outputs', status: 'done', check: 'Outputs checked' }
            ]
          }
        }
      ]
    },
    // Turn 5: clean final stop (should also see mechanical 512-token cap on this follow-up turn!)
    { content: 'Saved both data.csv and report.html and completed all plan steps.' }
  ];

  const fetchFn = async (_url, init) => {
    const body = JSON.parse(init.body);
    seenRequests.push(body);
    const next = responses[turn++] || { content: 'Done.' };
    return sseResponse(next);
  };

  const activities = [];
  const savedFiles = [];
  const control = new RunControl();
  const result = await runUnitAgent({
    input: 'Create data.csv and report.html and save both files.',
    history: [],
    profileJson: '{}',
    endpoint: 'http://127.0.0.1:8081/v1',
    model: 'Qwen4-35B-A3B-Q6_K',
    modelContext: 65536,
    modelOutputLimit: 4096,
    thinking: 'auto',
    reasoningBudget: 0,
    control,
    activeSignal: control.signal,
    readCompletion,
    fetchFn,
    unitAdapter: adapter,
    event: (type, payload) => { if (type === 'activity') activities.push(String(payload)); },
    runLegacyTool: async (name, args) => {
      if (name === 'set_plan') return JSON.stringify({ plan: args.steps });
      if (name === 'draft_start_new') return JSON.stringify({ name: args.name, version: 0, resumed: false });
      if (name === 'draft_edit') throw new Error('Draft version changed; current version is 0. No changes were applied.');
      if (name === 'sandbox_save_draft') {
        savedFiles.push(args.path);
        return `Saved sandbox file: ${args.path}. It is stored locally with this chat.`;
      }
      return '{}';
    },
    getViewUrl: () => '',
    getPreviewState: () => ({ previewOpen: false, previewRecoverable: false }),
    readCurrentDraft: async () => null
  });

  // 1. Completion Gate caught the premature stop once and prompted saving both files + finishing plan
  assert.equal(activities.filter(a => a.includes('Defender Completion Gate')).length, 1);
  assert.deepEqual(savedFiles.sort(), ['data.csv', 'report.html']);
  assert.match(result.answer, /Saved both data\.csv and report\.html/);

  // 2. Two consecutive Draft version mismatch errors (turns 1 & 2) did NOT escalate turn 3 to high (2560 tok)
  assert.equal(seenRequests[3].reasoning_budget_tokens, 1024);

  // 3. After clean mechanical turn 4 (save_draft + set_plan), turn 5 got the lean 512-tok mechanical cap!
  assert.equal(seenRequests[5].reasoning_budget_tokens, 512);
});
