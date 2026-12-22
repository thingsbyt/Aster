'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const { ChatStore } = require('../chat-store');
const { inspectWork } = require('../work-state');
const { mapKernelCall } = require('../unit-kernel-tools');
const {
  PipHabitat,
  extractSensoryVector,
  buildLegalActionMask
} = require('../unit-pip-habitat');
const { runUnitAgent } = require('../unit-loop');
const { UnitAdapter } = require('../unit-adapter');
const { RunControl } = require('../run-control');

function makeCompletionMock(turns) {
  let idx = 0;
  return async () => {
    const turn = turns[Math.min(idx++, turns.length - 1)];
    const tool_calls = (turn.toolCalls || []).map((tc, i) => ({
      id: tc.id || `call_${idx}_${i}`,
      type: 'function',
      function: {
        name: tc.name,
        arguments: typeof tc.arguments === 'string' ? tc.arguments : JSON.stringify(tc.arguments || {})
      }
    }));
    return {
      content: turn.content || '',
      ...(tool_calls.length ? { tool_calls } : {}),
      reasoning: turn.reasoning || '',
      finishReason: tool_calls.length ? 'tool_calls' : 'stop',
      usage: { prompt_tokens: 400, completion_tokens: 60 }
    };
  };
}

test('Defender Project Completion Gate: damps polishDepth and suppresses polish_loop / premature wrap-up while defects or plan steps remain', () => {
  const withDefects = extractSensoryVector({
    postPreviewEdits: 4,
    unresolvedDefects: 1,
    remainingPlanSteps: 0
  });
  assert.equal(withDefects[15], 0, 'polishDepth must be damped to 0 when unresolved defects exist');

  const withPlanWork = extractSensoryVector({
    polishDepth: 1.0,
    unresolvedDefects: 0,
    remainingPlanSteps: 2
  });
  assert.equal(withPlanWork[15], 0, 'polishDepth must be damped to 0 when plan steps remain incomplete');

  const truePolish = extractSensoryVector({
    postPreviewEdits: 3,
    unresolvedDefects: 0,
    remainingPlanSteps: 0
  });
  assert.equal(truePolish[15], 0.75, 'polishDepth remains active once defects and required plan steps are cleared');

  // Legal action mask blocks soft early PAUSE_FOR_USER when necessary work remains,
  // while keeping verification walls and high internal boundary risk strictly able to pause.
  const lateProgressSensory = extractSensoryVector({
    step: 14,
    maxSteps: 16,
    noEffectSteps: 2,
    consecutiveFailures: 0,
    verificationBlocked: false
  });
  const maskBlocked = buildLegalActionMask(lateProgressSensory, {
    remainingPlanSteps: 2,
    necessaryWorkRemaining: true
  });
  assert.equal(maskBlocked[6], false, 'soft stepProgress exhaustion must not pause while required plan steps remain');

  const maskComplete = buildLegalActionMask(lateProgressSensory, {
    remainingPlanSteps: 0,
    necessaryWorkRemaining: false
  });
  assert.equal(maskComplete[6], true, 'soft stepProgress exhaustion remains legal once no required plan steps remain');

  const wallSensory = extractSensoryVector({
    step: 2,
    maxSteps: 16,
    verificationBlocked: true
  });
  const maskWall = buildLegalActionMask(wallSensory, {
    remainingPlanSteps: 3,
    necessaryWorkRemaining: true
  });
  assert.equal(maskWall[6], true, 'verification wall must always allow PAUSE_FOR_USER');

  // Protector alarm & directive behavior
  const pip = new PipHabitat(null, { mode: 'protector', seed: 42 });
  pip.beginEpisode('ep-gate');

  const defectDecision = pip.stepTurn(
    { step: 6, maxSteps: 16, postPreviewEdits: 4, unresolvedDefects: 1, lastActionFailed: true },
    { hasUnresolvedDefects: true, necessaryWorkRemaining: true, projectStage: 'defect_repair' },
    { greedy: true }
  );
  assert.equal(defectDecision.wakeReasons.includes('polish_loop'), false);
  assert.equal(defectDecision.projectGate.stage, 'defect_repair');
  assert.equal(defectDecision.projectGate.hasUnresolvedDefects, true);

  const defectPivotDirective = pip._buildDirective('BREAK_LOOP_PIVOT', defectDecision.sensory, {
    hasUnresolvedDefects: true,
    necessaryWorkRemaining: true
  });
  assert.match(String(defectPivotDirective.nudge || ''), /Unresolved preview or runtime defects remain/i);
  assert.doesNotMatch(String(defectPivotDirective.nudge || ''), /Stop tweaking/i);

  const planPivotDirective = pip._buildDirective('BREAK_LOOP_PIVOT', defectDecision.sensory, {
    remainingPlanSteps: 2,
    necessaryWorkRemaining: true
  });
  assert.match(String(planPivotDirective.nudge || ''), /2 required plan steps remain incomplete/i);
  assert.doesNotMatch(String(planPivotDirective.nudge || ''), /Stop tweaking/i);

  const polishDecision = pip.stepTurn(
    { step: 6, maxSteps: 16, postPreviewEdits: 3, unresolvedDefects: 0, remainingPlanSteps: 0 },
    { hasUnresolvedDefects: false, remainingPlanSteps: 0, necessaryWorkRemaining: false, projectStage: 'polishing' },
    { greedy: true }
  );
  assert.equal(polishDecision.wakeReasons.includes('polish_loop'), true);
  assert.equal(polishDecision.projectGate.stage, 'polishing');
  assert.equal(pip.snapshot().projectGate.stage, 'polishing');

  const polishPivotDirective = pip._buildDirective('BREAK_LOOP_PIVOT', polishDecision.sensory, {
    hasUnresolvedDefects: false,
    remainingPlanSteps: 0,
    necessaryWorkRemaining: false
  });
  assert.match(String(polishPivotDirective.nudge || ''), /Stop tweaking.*deliver your verified answer now/i);
});

test('runUnitAgent allows edits for remaining plan steps, defect fixes, and companion files without tripping Creative Studio polish cap', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'fieldwork-gate-loop-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  const unitAdapter = new UnitAdapter(dir);
  await unitAdapter.load();
  await unitAdapter.setEnabled(true);
  await unitAdapter.setStrategyEnabled('creative-build', true);
  const pip = new PipHabitat(null, { mode: 'protector', seed: 101 });

  const drafts = new Map();
  let previewOpen = false;
  const events = [];

  const turns = [
    // Turn 1: set 2-step plan (step 2 still pending) + start HTML draft
    {
      toolCalls: [
        {
          name: 'evidence',
          arguments: {
            action: 'set_plan',
            steps: [
              { title: 'Build 3D scene shell', status: 'in_progress', check: 'Preview loads cleanly' },
              { title: 'Add interactive controls and data export', status: 'pending', check: 'Controls and CSV ready' }
            ]
          }
        },
        {
          name: 'draft',
          arguments: { action: 'start_new', name: 'scene.html', content: '<!doctype html><canvas id="c"></canvas>' }
        }
      ]
    },
    // Turn 2: preview scene.html with a console error (defect!)
    {
      toolCalls: [{ name: 'draft', arguments: { action: 'preview', name: 'scene.html' } }]
    },
    // Turn 3: edit #1 (fixing console error -> must NOT count as polish)
    {
      toolCalls: [{ name: 'draft', arguments: { action: 'edit', name: 'scene.html', version: 0, changes: [{ find: '<canvas', replace: '<canvas data-fixed="1"' }] } }]
    },
    // Turn 4: re-preview scene.html (now clean, 0 errors), but step 2 of plan is still pending
    {
      toolCalls: [{ name: 'draft', arguments: { action: 'preview', name: 'scene.html' } }]
    },
    // Turn 5: edit #2 on scene.html while plan step 2 is still pending -> must NOT count as polish
    {
      toolCalls: [{ name: 'draft', arguments: { action: 'edit', name: 'scene.html', version: 1, changes: [{ find: 'data-fixed="1"', replace: 'data-controls="1"' }] } }]
    },
    // Turn 6: edit #3 on scene.html while plan step 2 is still pending -> must NOT be blocked by 2-edit polish cap
    {
      toolCalls: [{ name: 'draft', arguments: { action: 'edit', name: 'scene.html', version: 2, changes: [{ find: 'data-controls="1"', replace: 'data-controls="2"' }] } }]
    },
    // Turn 7: create & edit companion data.csv (must NOT wipe scene.html preview state or trip polish cap)
    {
      toolCalls: [
        { name: 'draft', arguments: { action: 'start_new', name: 'data.csv', content: 'x,y\n1,2\n' } },
        { name: 'draft', arguments: { action: 'edit', name: 'data.csv', version: 0, changes: [{ find: '1,2', replace: '1,3' }] } }
      ]
    },
    // Turn 8: mark all plan steps done
    {
      toolCalls: [
        {
          name: 'evidence',
          arguments: {
            action: 'set_plan',
            steps: [
              { title: 'Build 3D scene shell', status: 'done', check: 'Preview loads cleanly' },
              { title: 'Add interactive controls and data export', status: 'done', check: 'Controls and CSV ready' }
            ]
          }
        }
      ]
    },
    // Turn 9: polish edit #1 on scene.html (all plan steps done, 0 errors -> counts as polish 1/2)
    {
      toolCalls: [{ name: 'draft', arguments: { action: 'edit', name: 'scene.html', version: 3, changes: [{ find: 'data-controls="2"', replace: 'data-polish="1"' }] } }]
    },
    // Turn 10: polish edit #2 on scene.html (counts as polish 2/2)
    {
      toolCalls: [{ name: 'draft', arguments: { action: 'edit', name: 'scene.html', version: 4, changes: [{ find: 'data-polish="1"', replace: 'data-polish="2"' }] } }]
    },
    // Turn 11: polish edit #3 on scene.html -> NOW polish cap MUST trigger cleanly!
    {
      toolCalls: [{ name: 'draft', arguments: { action: 'edit', name: 'scene.html', version: 5, changes: [{ find: 'data-polish="2"', replace: 'data-polish="3"' }] } }]
    },
    // Turn 12: finish cleanly
    {
      content: 'Built scene.html and data.csv, fixed the startup error, completed every plan step, and stopped after 2 polish passes.'
    }
  ];

  let previewCalls = 0;
  const editReceipts = [];

  const res = await runUnitAgent({
    endpoint: 'http://127.0.0.1:1/v1',
    model: 'qwen4-35b-a3b-q6_k',
    modelContext: 65536,
    modelOutputLimit: 8192,
    maxSteps: 16,
    fetchFn: async () => ({ ok: true, status: 200, body: null, text: async () => '' }),
    unitAdapter,
    pipHabitat: pip,
    getSettings: () => ({ thinking: 'low', reasoningBudget: 0 }),
    getLiveMetrics: async () => ({ slots: 1 }),
    getSlots: () => 1,
    getPreviewState: () => ({ previewOpen, previewRecoverable: false }),
    getViewUrl: () => (previewOpen ? 'fieldwork-preview://project/index.html' : ''),
    control: new RunControl(),
    activeSignal: new AbortController().signal,
    profileJson: '{}',
    history: [],
    toUserContent: x => x,
    attached: [],
    stripImages: m => m,
    stripPriorPageImages: () => {},
    compactMessages: async m => m,
    planWebTrim: () => null,
    applyWebTrim: m => m,
    archiveMessages: async () => 0,
    saveHistory: async () => {},
    getRecordedSources: async () => [],
    readCurrentDraft: async () => null,
    recordTaskDirection: async () => {},
    recordTaskAction: async () => {},
    applyDirectionPolicies: async () => {},
    runLegacyTool: async (name, args) => {
      if (name === 'set_plan') {
        return JSON.stringify({ plan: args.steps });
      }
      if (name === 'draft_start_new') {
        drafts.set(args.name, { name: args.name, text: args.content, version: 0 });
        return JSON.stringify({ name: args.name, version: 0, resumed: false });
      }
      if (name === 'draft_edit') {
        const d = drafts.get(args.name || 'scene.html');
        d.version += 1;
        editReceipts.push({ name: d.name, version: d.version });
        return JSON.stringify({ name: d.name, version: d.version, active: true });
      }
      if (name === 'draft_preview') {
        previewOpen = true;
        previewCalls += 1;
        const d = drafts.get(args.name || 'scene.html');
        if (previewCalls === 1) {
          return JSON.stringify({
            name: d.name,
            version: d.version,
            page: { title: 'Scene', text: 'Canvas' },
            consoleErrors: [{ type: 'console', level: 'error', message: 'ReferenceError: init is not defined' }],
            blockedRequests: []
          });
        }
        return JSON.stringify({
          name: d.name,
          version: d.version,
          page: { title: 'Scene', text: 'Canvas' },
          consoleErrors: [],
          blockedRequests: []
        });
      }
      return '{}';
    },
    readCompletion: makeCompletionMock(turns),
    event: (type, val) => events.push({ type, val }),
    statusSummary: async () => 'Working'
  }, 'Build an interactive 3D WebGL scene with Three.js and a companion CSV data export');

  assert.match(res.answer, /Built scene\.html and data\.csv/);
  // Edits executed: 3 necessary scene.html edits (defect + 2 plan edits) + 1 data.csv edit + 2 real polish edits = 6 executed edits.
  // The 3rd real polish edit (v5 -> v6) was blocked by the Creative Studio 2/2 polish cap!
  assert.equal(editReceipts.length, 6, `Expected 6 executed edits before polish cap, got ${JSON.stringify(editReceipts)}`);
  assert.equal(drafts.get('scene.html').version, 5, 'scene.html should stop at v5 (2 real polish edits after completion)');
  assert.equal(drafts.get('data.csv').version, 1, 'companion data.csv edit should succeed undisturbed');
  assert.ok(
    events.some(e => e.type === 'activity' && /Creative Studio polish cap reached \(2\/2\)/.test(String(e.val))),
    'Polish cap should trigger only after defect repair and plan completion'
  );
});

test('Independent multi-file drafts: list, read, search, edit, version, commit, and reload by name without disrupting active draft', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'fieldwork-indep-drafts-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  let store = await new ChatStore(dir).load();
  const id = (await store.list()).activeId;

  await store.startNewDraft(id, 'data.csv', 'item,price\nAlpha,10\n');
  await store.startNewDraft(id, 'notes.md', '# Project Notes\nStatus: draft\n');
  await store.startNewDraft(id, 'app.html', '<!doctype html><h1>App v0</h1><script src="data.csv"></script>');

  // Active draft is app.html, all 3 drafts are listed independently
  const listed = await store.listDrafts(id);
  assert.equal(listed.activeDraft, 'app.html');
  assert.deepEqual(listed.drafts.map(d => d.name), ['app.html', 'data.csv', 'notes.md']);
  assert.equal(listed.drafts.find(d => d.name === 'app.html').isHtml, true);
  assert.equal(listed.drafts.find(d => d.name === 'data.csv').isHtml, false);

  // Read stashed draft by name without changing active draft
  const readCsv = await store.getDraft(id, 'data.csv');
  assert.equal(readCsv.name, 'data.csv');
  assert.equal(readCsv.active, false);
  assert.match(readCsv.text, /Alpha,10/);
  assert.equal((await store.get(id)).draft.name, 'app.html');

  // Edit stashed data.csv IN PLACE by name while app.html stays active
  const editedCsv = await store.updateDraft(id, [{ find: 'Alpha,10', replace: 'Alpha,12' }], 0, 'data.csv');
  assert.equal(editedCsv.name, 'data.csv');
  assert.equal(editedCsv.version, 1);
  assert.equal(editedCsv.active, false);
  assert.equal((await store.get(id)).draft.name, 'app.html');
  assert.equal((await store.getDraft(id, 'data.csv')).text, 'item,price\nAlpha,12\n');

  // Keep & switch versions independently per draft (notes.md vs app.html)
  await store.experiment(id, 0, 'keep', 'notes-v0', 'notes.md');
  await store.updateDraft(id, [{ find: 'Status: draft', replace: 'Status: revised' }], 0, 'notes.md');
  await store.experiment(id, 0, 'keep', 'app-v0', 'app.html');
  await store.updateDraft(id, [{ find: 'App v0', replace: 'App v1' }], 0, 'app.html');

  const chatBeforeSwitch = await store.get(id);
  const notesAlt = chatBeforeSwitch.alternatives.find(a => a.label === 'notes-v0');
  assert.ok(notesAlt && notesAlt.draftName === 'notes.md');
  await store.experiment(id, 1, 'switch', notesAlt.id, 'notes.md');

  // Switching notes.md back to v0 must NOT alter app.html!
  assert.match((await store.getDraft(id, 'notes.md')).text, /Status: draft/);
  assert.match((await store.getDraft(id, 'app.html')).text, /App v1/);

  // Commit stashed data.csv to sandbox -> MUST remain accessible & editable in drafts!
  const csvEntry = { name: 'data.csv', data: Buffer.from('item,price\nAlpha,12\n').toString('base64') };
  await store.commitReviewedDraft(id, 1, csvEntry, undefined, () => true);

  const afterCommitList = await store.listDrafts(id);
  const csvInfo = afterCommitList.drafts.find(d => d.name === 'data.csv');
  assert.ok(csvInfo, 'committed stashed draft must remain listed and recoverable');
  assert.equal(csvInfo.savedMatchesSandbox, true);

  // Edit committed data.csv again by name -> still works seamlessly!
  const csvV2 = await store.updateDraft(id, [{ find: 'Alpha,12', replace: 'Alpha,15' }], 1, 'data.csv');
  assert.equal(csvV2.version, 2);

  // Record preview observation scoped to app.html
  await store.observePreview(id, 1, 'preview_test_click', '{"comparison":"changed"}', true, 'app.html');

  // Reload ChatStore from disk (simulated restart) and verify every draft & inspectWork survived intact
  store = await new ChatStore(dir).load();
  const reloadedChat = await store.get(id);
  const work = inspectWork(reloadedChat);
  assert.equal(work.draft.name, 'app.html');
  assert.equal(work.draft.observations.length, 1);
  assert.deepEqual(work.drafts.map(d => d.name), ['app.html', 'data.csv', 'notes.md']);
  assert.equal(work.drafts.find(d => d.name === 'data.csv').version, 2);
  assert.equal(work.drafts.find(d => d.name === 'notes.md').version, 2);
});

test('Kernel draft tool maps list and optional name across read, search, edit, preview, and keep_version, and main.js isolates unrelated previews', async () => {
  assert.deepEqual(mapKernelCall('draft', { action: 'list' }), {
    kind: 'legacy',
    toolName: 'draft_list',
    toolArgs: {},
    displayActivity: null
  });
  assert.deepEqual(mapKernelCall('draft', { action: 'read', name: 'notes.md', offset: 10 }), {
    kind: 'legacy',
    toolName: 'draft_read',
    toolArgs: { name: 'notes.md', offset: 10 },
    displayActivity: null
  });
  assert.deepEqual(mapKernelCall('draft', { action: 'search', name: 'data.csv', query: 'Alpha' }), {
    kind: 'legacy',
    toolName: 'draft_search',
    toolArgs: { name: 'data.csv', query: 'Alpha' },
    displayActivity: null
  });
  assert.deepEqual(mapKernelCall('draft', {
    action: 'edit',
    name: 'data.csv',
    version: 1,
    changes: [{ find: 'a', replace: 'b' }]
  }), {
    kind: 'legacy',
    toolName: 'draft_edit',
    toolArgs: { name: 'data.csv', version: 1, changes: [{ find: 'a', replace: 'b' }] },
    displayActivity: null
  });
  assert.deepEqual(mapKernelCall('draft', { action: 'preview', name: 'app.html' }), {
    kind: 'legacy',
    toolName: 'draft_preview',
    toolArgs: { name: 'app.html' },
    displayActivity: null
  });
  assert.deepEqual(mapKernelCall('draft', { action: 'keep_version', name: 'notes.md', version: 0, label: 'baseline' }), {
    kind: 'legacy',
    toolName: 'keep_version',
    toolArgs: { name: 'notes.md', version: 0, label: 'baseline' },
    displayActivity: null
  });

  // Verify main.js wires draft_list, non-disruptive preview isolation, companion bundling, and named preview recovery
  const mainSrc = await fs.readFile(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(mainSrc, /if\(name==='draft_list'\)return JSON\.stringify\(await chats\.listDrafts\(activeChatId\)\);/);
  assert.match(mainSrc, /previewMatchesEdited=Boolean\(previewSnapshot\?\.draftChat===activeChatId&&\(!previewSnapshot\.draftName\|\|previewSnapshot\.draftName\.toLowerCase\(\)===editedKey\|\|previewSnapshot\.referencedFiles\?\.has\(editedKey\)\)\)/);
  assert.match(mainSrc, /unrelated live preview left open/);
  assert.match(mainSrc, /recoverDraftPreview=\{chatId:activeChatId,draftName:reopenName\}/);
  assert.match(mainSrc, /readProjectPlan:async\(\)=>\(await chats\.get\(unitChatId\)\)\.task\?\.plan\|\|\[\]/);
});

test('runUnitAgent honors Goal-Effort-Verification: Visual Critic polish verdict and mid-run user steering unlock bounded creative repairs', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'fieldwork-goal-effort-verify-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  const adapter = await new UnitAdapter(dir).load();
  const drafts = new Map();
  let activeDraft = null;
  let previewUrl = '';
  let nextPageImage = null;
  const events = [];
  const executedEdits = [];
  const pendingDirections = [];

  const turns = [
    // Turn 1: create Three.js draft
    { toolCalls: [{ id: 'g1', name: 'draft', arguments: { action: 'start_new', name: 'mona.html', content: '<!doctype html><script src="/_vendor/three.min.js"></script><canvas id="c"></canvas><div>v0</div>' } }] },
    // Turn 2: clean preview
    { toolCalls: [{ id: 'g2', name: 'draft', arguments: { action: 'preview', name: 'mona.html' } }] },
    // Turn 3: edit #1
    { toolCalls: [{ id: 'g3', name: 'draft', arguments: { action: 'edit', name: 'mona.html', version: 0, changes: [{ find: 'v0', replace: 'v1' }] } }] },
    // Turn 4: edit #2 (hits base 2/2 count) + preview + view_page so Slot-1 Visual Critic returns verdict='polish'
    {
      toolCalls: [
        { id: 'g4a', name: 'draft', arguments: { action: 'edit', name: 'mona.html', version: 1, changes: [{ find: 'v1', replace: 'v2' }] } },
        { id: 'g4b', name: 'draft', arguments: { action: 'preview', name: 'mona.html' } },
        { id: 'g4c', name: 'browse', arguments: { action: 'view_page' } }
      ]
    },
    // Turn 5: edit #3 (MUST succeed because Visual Critic returned 'polish' + high-effort prompt!)
    { toolCalls: [{ id: 'g5', name: 'draft', arguments: { action: 'edit', name: 'mona.html', version: 2, changes: [{ find: 'v2', replace: 'v3' }] } }] },
    // Turn 6: edit #4 (MUST succeed up to safety ceiling 4/4!)
    { toolCalls: [{ id: 'g6', name: 'draft', arguments: { action: 'edit', name: 'mona.html', version: 3, changes: [{ find: 'v3', replace: 'v4' }] } }] },
    // Turn 7: edit #5 (MUST be capped at 4/4 so infinite loops are still prevented!)
    { toolCalls: [{ id: 'g7', name: 'draft', arguments: { action: 'edit', name: 'mona.html', version: 4, changes: [{ find: 'v4', replace: 'v5' }] } }] },
    // Turn 8: user steers mid-run -> cap MUST reset so edit #6 succeeds cleanly!
    { toolCalls: [{ id: 'g8', name: 'draft', arguments: { action: 'edit', name: 'mona.html', version: 4, changes: [{ find: 'v4', replace: 'v5-steered' }] } }] },
    // Turn 9: wrap up cleanly
    { content: 'Refined mona.html to match the likeness and your follow-up direction.' }
  ];

  let turnCounter = 0;
  const baseMock = makeCompletionMock(turns);
  const res = await runUnitAgent({
    endpoint: 'http://127.0.0.1:8080/v1',
    model: 'Qwen4-35B-A3B-Q6_K',
    maxSteps: 14,
    unitAdapter: adapter,
    getSlots: () => 2,
    getLiveMetrics: async () => ({ slots: 2 }),
    getViewUrl: () => previewUrl,
    getPreviewState: () => ({ hasDraft: drafts.size > 0, draftName: activeDraft, previewOpen: Boolean(previewUrl), hasSandboxFiles: false }),
    takePendingPageImage: () => { const img = nextPageImage; nextPageImage = null; return img; },
    control: {
      beginRequest: () => new AbortController().signal,
      endRequest: () => {},
      hasPending: () => pendingDirections.length > 0,
      takeDirections: () => pendingDirections.splice(0, pendingDirections.length),
      takeUrgent: () => false
    },
    activeSignal: new AbortController().signal,
    profileJson: '{}',
    fetchFn: async (_url, init) => {
      const body = JSON.parse(init?.body || '{}');
      if (body.id_slot === 1) {
        return new Response(JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ verdict: 'polish', reason: 'Modal covers painting and likeness is weak.', suggestions: ['Dismiss modal', 'Refine lighting and color contrast'] }) } }]
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response('', { status: 200 });
    },
    runLegacyTool: async (name, args) => {
      if (name === 'draft_start_new') {
        drafts.set(args.name, { name: args.name, version: 0, text: args.content });
        activeDraft = args.name;
        return JSON.stringify({ name: args.name, version: 0, lines: 1 });
      }
      if (name === 'draft_edit') {
        const d = drafts.get(args.name || activeDraft);
        d.text = d.text.replace(args.changes[0].find, args.changes[0].replace);
        d.version += 1;
        executedEdits.push(d.version);
        return JSON.stringify({ name: d.name, version: d.version, applied: 1 });
      }
      if (name === 'draft_preview') {
        const d = drafts.get(args.name || activeDraft);
        previewUrl = 'fieldwork-preview://project/mona.html';
        return JSON.stringify({ name: d.name, version: d.version, url: previewUrl, consoleErrors: [], blockedRequests: [] });
      }
      if (name === 'view_page') {
        nextPageImage = {
          url: previewUrl,
          title: 'LEGO Mona Lisa',
          data: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7+f3wAAAAASUVORK5CYII='
        };
        return JSON.stringify({ url: previewUrl, title: 'LEGO Mona Lisa', captured: true });
      }
      return '{}';
    },
    readCompletion: baseMock,
    event: (type, val) => {
      events.push({ type, val });
      if (type === 'activity' && /Creative Studio polish cap reached \(4\/4\)/.test(String(val)) && !pendingDirections.length) {
        pendingDirections.push('Please pay attention to detail and improve the facial shading.');
      }
    },
    statusSummary: async () => 'Working'
  }, 'Create a LEGO Mona Lisa in standalone HTML with Three.js. Spend a lot of effort and make it as graphically beautiful as possible, and verify your work by looking at the likeness.');

  assert.match(res.answer, /Refined mona\.html/);
  // Edits 1, 2, 3, 4 executed (ceiling raised to 4 by Visual Critic polish + high effort), edit 5 capped at 4/4, then user steer reset counter so edit 6 (v5) succeeded!
  assert.deepEqual(executedEdits, [1, 2, 3, 4, 5], `Expected edits [1,2,3,4,5], got ${JSON.stringify(executedEdits)}`);
  assert.ok(
    events.some(e => e.type === 'activity' && /Creative Studio polish cap reached \(4\/4\)/.test(String(e.val))),
    'Hard safety ceiling (4/4) must still engage after bounded critic-guided repairs'
  );
  assert.ok(
    events.some(e => e.type === 'activity' && /Applied your new direction\./.test(String(e.val))),
    'Mid-run user direction must apply and reset the polish cap'
  );
  assert.match(drafts.get('mona.html').text, /v5-steered/);
});
