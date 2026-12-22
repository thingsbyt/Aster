'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const {
  VersionHistoryTracker,
  MAX_VERIFIED_VERSIONS_PER_DRAFT
} = require('../version-history');
const { ChatStore } = require('../chat-store');
const { inspectWork } = require('../work-state');
const { mapKernelCall } = require('../unit-kernel-tools');
const { PipHabitat } = require('../unit-pip-habitat');
const { runUnitAgent } = require('../unit-loop');
const { RunControl } = require('../run-control');

test('VersionHistoryTracker distinguishes bestVerifiedVersion from latestWorkingVersion, detects regressions, and never evicts best/latest working', () => {
  const tracker = new VersionHistoryTracker();

  // v0: clean startup + clean console audit + 2 passing real input checks -> high-scoring best verified version
  tracker.record({
    draftName: 'city.html',
    version: 0,
    text: '<!doctype html><script>/* v0 solid */</script>',
    action: 'draft_preview',
    rawResult: JSON.stringify({ name: 'city.html', version: 0, consoleErrors: [], blockedRequests: [] })
  });
  tracker.record({
    draftName: 'city.html',
    version: 0,
    text: '<!doctype html><script>/* v0 solid */</script>',
    action: 'preview_errors',
    rawResult: JSON.stringify([])
  });
  tracker.record({
    draftName: 'city.html',
    version: 0,
    text: '<!doctype html><script>/* v0 solid */</script>',
    action: 'preview_test_key',
    rawResult: JSON.stringify({ comparison: 'changed', before: 0, after: 10 }),
    meta: { key: 'Right', expression: 'car.x' }
  });
  tracker.record({
    draftName: 'city.html',
    version: 0,
    text: '<!doctype html><script>/* v0 solid */</script>',
    action: 'preview_test_click',
    rawResult: JSON.stringify({ comparison: 'changed', before: 'walk', after: 'drive' }),
    meta: { label: 'Drive', expression: 'mode' }
  });

  // v1: newer clean startup only (working, but not as thoroughly verified as v0)
  tracker.record({
    draftName: 'city.html',
    version: 1,
    text: '<!doctype html><script>/* v1 working newer */</script>',
    action: 'draft_preview',
    rawResult: JSON.stringify({ name: 'city.html', version: 1, consoleErrors: [], blockedRequests: [] })
  });

  const mid = tracker.summarize('city.html', 1);
  assert.equal(mid.bestVerifiedVersion.version, 0, 'v0 must remain bestVerifiedVersion');
  assert.equal(mid.latestWorkingVersion.version, 1, 'v1 must be latestWorkingVersion');
  assert.equal(mid.latestWorkingMatchesBest, false, 'latest working and best verified must be explicitly distinguished');
  assert.ok(mid.bestVerifiedVersion.score > mid.latestWorkingVersion.score);

  // v2: regression (console error + previously passing Right key check now unchanged)
  tracker.record({
    draftName: 'city.html',
    version: 2,
    text: '<!doctype html><script>/* v2 broken */</script>',
    action: 'draft_preview',
    rawResult: JSON.stringify({
      name: 'city.html',
      version: 2,
      consoleErrors: [{ type: 'console', level: 'error', message: 'ReferenceError: car is not defined' }],
      blockedRequests: []
    })
  });
  tracker.record({
    draftName: 'city.html',
    version: 2,
    text: '<!doctype html><script>/* v2 broken */</script>',
    action: 'preview_test_key',
    rawResult: JSON.stringify({ comparison: 'unchanged', before: 0, after: 0 }),
    meta: { key: 'Right', expression: 'car.x' }
  });

  const reg = tracker.summarize('city.html', 2);
  assert.equal(reg.regression.regressed, true);
  assert.equal(reg.regression.bestVersion, 0);
  assert.equal(reg.regression.newConsoleErrors, 1);
  assert.equal(reg.regression.lostChecks.length, 1);
  assert.equal(reg.bestVerifiedVersion.version, 0, 'best verified v0 preserved despite broken v2');
  assert.equal(reg.latestWorkingVersion.version, 1, 'latest working v1 preserved despite broken v2');
  assert.equal(reg.measurableProgress.trend, 'regressed');

  // Record 15 more broken experimental versions to trigger capacity bounding:
  // v0 (bestVerified) and v1 (latestWorking) must NEVER be evicted.
  for (let v = 3; v < 3 + MAX_VERIFIED_VERSIONS_PER_DRAFT + 3; v++) {
    tracker.record({
      draftName: 'city.html',
      version: v,
      text: `<!doctype html><script>/* v${v} */</script>`,
      action: 'draft_preview',
      rawResult: JSON.stringify({
        name: 'city.html',
        version: v,
        consoleErrors: [{ type: 'console', level: 'error', message: 'Boom' }],
        blockedRequests: []
      })
    });
  }
  const bounded = tracker.summarize('city.html');
  assert.equal(bounded.count, MAX_VERIFIED_VERSIONS_PER_DRAFT);
  assert.equal(bounded.bestVerifiedVersion.version, 0, 'bestVerifiedVersion must survive capacity trimming');
  assert.equal(bounded.latestWorkingVersion.version, 1, 'latestWorkingVersion must survive capacity trimming');
});

test('ChatStore persists verified versions across restart, restores best/latest_working immediately without code rewrite, and kernel draft maps new actions', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lumen-ver-store-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  const store = await new ChatStore(dir).load();
  const chat = await store.create();
  const v0Code = '<!doctype html><title>App v0</title><script>window.x=10;</script>';
  const v1Code = '<!doctype html><title>App v1</title><script>window.x=20;</script>';
  const v2Broken = '<!doctype html><title>App v2</title><script>broken();</script>';

  await store.startNewDraft(chat.id, 'app.html', v0Code);
  await store.recordVerifiedVersion(chat.id, {
    draftName: 'app.html',
    version: 0,
    action: 'draft_preview',
    result: JSON.stringify({ name: 'app.html', version: 0, consoleErrors: [], blockedRequests: [] })
  });
  await store.observePreview(
    chat.id,
    0,
    'preview_test_key',
    JSON.stringify({ comparison: 'changed', before: 10, after: 15 }),
    true,
    'app.html',
    { key: 'Right', expression: 'window.x' }
  );

  // Edit to v1 (clean startup, no interaction check -> latestWorking)
  await store.updateDraft(chat.id, [{ find: v0Code, replace: v1Code }], 0, 'app.html');
  await store.recordVerifiedVersion(chat.id, {
    draftName: 'app.html',
    version: 1,
    action: 'draft_preview',
    result: JSON.stringify({ name: 'app.html', version: 1, consoleErrors: [], blockedRequests: [] })
  });

  // Edit to v2 (broken startup -> regression)
  await store.updateDraft(chat.id, [{ find: v1Code, replace: v2Broken }], 1, 'app.html');
  const afterBreak = await store.recordVerifiedVersion(chat.id, {
    draftName: 'app.html',
    version: 2,
    action: 'draft_preview',
    result: JSON.stringify({
      name: 'app.html',
      version: 2,
      consoleErrors: [{ type: 'console', level: 'error', message: 'SyntaxError' }],
      blockedRequests: []
    })
  });
  assert.equal(afterBreak.regression.regressed, true);
  assert.equal(afterBreak.bestVerifiedVersion.version, 0);
  assert.equal(afterBreak.latestWorkingVersion.version, 1);

  // Reload from disk to prove durability across restart
  const reloaded = await new ChatStore(dir).load();
  const work = inspectWork(await reloaded.get(chat.id));
  assert.ok(work.versionHistory);
  assert.equal(work.versionHistory.bestVerifiedVersion.version, 0);
  assert.equal(work.versionHistory.latestWorkingVersion.version, 1);
  assert.equal(work.versionHistory.latestWorkingMatchesBest, false);
  assert.equal(work.versionHistory.regression.regressed, true);

  // Instant restore to best verified (v0) without reconstructing code -> becomes v3
  const restoredBest = await reloaded.restoreVerifiedVersion(chat.id, { name: 'app.html', target: 'best' });
  assert.equal(restoredBest.restored, true);
  assert.equal(restoredBest.version, 3);
  assert.equal(restoredBest.restoredFromVersion, 0);
  assert.equal(restoredBest.restoredRole, 'best_verified');
  const draftAfterBest = await reloaded.getDraft(chat.id, 'app.html');
  assert.equal(draftAfterBest.text, v0Code);
  assert.equal(draftAfterBest.version, 3);

  // Instant restore to explicit v1 (latest working before restore)
  const restoredV1 = await reloaded.restoreVerifiedVersion(chat.id, { name: 'app.html', version: 1 });
  assert.equal(restoredV1.restored, true);
  assert.equal(restoredV1.version, 4);
  assert.equal(restoredV1.restoredFromVersion, 1);
  assert.equal((await reloaded.getDraft(chat.id, 'app.html')).text, v1Code);

  // Kernel tool schema mapping & validation
  const histCall = mapKernelCall('draft', { action: 'version_history', name: 'app.html' });
  assert.equal(histCall.kind, 'legacy');
  assert.equal(histCall.toolName, 'draft_version_history');

  const restoreCall = mapKernelCall('draft', { action: 'restore_version', target: 'best', name: 'app.html' });
  assert.equal(restoreCall.kind, 'legacy');
  assert.equal(restoreCall.toolName, 'draft_restore_version');
  assert.equal(restoreCall.toolArgs.target, 'best');

  const badRestore = mapKernelCall('draft', { action: 'restore_version', target: 'random' });
  assert.equal(badRestore.kind, 'error');
});

test('Defender uses measurable progress, outstanding requirements, and regression results to decide continue vs change_direction/restore_best vs stop', () => {
  const pip = new PipHabitat(null, { mode: 'protector', seed: 77 });
  pip.beginEpisode('ep-reg-decisions');

  // 1. Regression with preserved best verified version -> Protector wakes with 'regression', recommends 'restore_best'
  const regDecision = pip.stepTurn(
    { step: 4, maxSteps: 16, postPreviewEdits: 3, unresolvedDefects: 1, regressed: true },
    {
      regressed: true,
      regressionReason: 'v2 regressed vs best verified v0 (score 5 vs 70: +1 console error)',
      bestVersion: 0,
      bestScore: 70,
      currentScore: 5,
      latestWorkingVersion: 1,
      bestVersionAvailable: true,
      hasUnresolvedDefects: true
    },
    { greedy: true }
  );
  assert.equal(regDecision.awake, true);
  assert.ok(regDecision.wakeReasons.includes('regression'));
  assert.equal(regDecision.projectGate.stage, 'regression_recovery');
  assert.equal(regDecision.projectGate.recommendation, 'restore_best');
  assert.ok(regDecision.directive);
  assert.equal(regDecision.directive.recommendRestoreBest, true);
  assert.match(String(regDecision.directive.nudge || ''), /restore_version.*target="best"/);
  assert.doesNotMatch(String(regDecision.directive.nudge || ''), /Stop tweaking/i);

  // 2. Positive measurable progress -> damps polishDepth to 0, stays calm ('continue'), never tells model to stop
  const progDecision = pip.stepTurn(
    { step: 6, maxSteps: 16, postPreviewEdits: 3, unresolvedDefects: 0, remainingPlanSteps: 0, measurableProgress: true, regressed: false },
    {
      regressed: false,
      measurableProgress: true,
      progressTrend: 'improving',
      hasUnresolvedDefects: false,
      remainingPlanSteps: 0
    },
    { greedy: true }
  );
  assert.equal(progDecision.wakeReasons.includes('polish_loop'), false);
  assert.equal(progDecision.projectGate.recommendation, 'continue');

  // 3. No defects, no regression, no remaining requirements, no further measurable progress, high polish -> 'stop'
  const stopDecision = pip.stepTurn(
    { step: 8, maxSteps: 16, postPreviewEdits: 4, unresolvedDefects: 0, remainingPlanSteps: 0, measurableProgress: false, regressed: false },
    {
      regressed: false,
      measurableProgress: false,
      progressTrend: 'flat',
      hasUnresolvedDefects: false,
      remainingPlanSteps: 0,
      necessaryWorkRemaining: false
    },
    { greedy: true }
  );
  assert.equal(stopDecision.wakeReasons.includes('polish_loop'), true);
  assert.equal(stopDecision.projectGate.recommendation, 'stop');
});

test('runUnitAgent + Defender detects regression after a bad edit and steers model to instant restore_version without rewriting code', async () => {
  const pip = new PipHabitat(null, { mode: 'protector', seed: 12 });
  const seenRequests = [];
  const activities = [];
  let callNum = 0;

  const v0 = '<!doctype html><script>window.score=1;</script>';
  const v1Bad = '<!doctype html><script>window.score=BAD(;</script>';
  let currentDraft = { name: 'game.html', version: 0, text: v0 };

  const turns = [
    // Turn 1: create & preview v0 cleanly + pass real key check
    {
      toolCalls: [
        { name: 'draft', arguments: { action: 'start_new', name: 'game.html', content: v0 } },
        { name: 'draft', arguments: { action: 'preview', name: 'game.html' } },
        { name: 'verify_preview', arguments: { action: 'errors' } },
        { name: 'verify_preview', arguments: { action: 'test_key', key: 'Right', expression: 'window.score' } }
      ]
    },
    // Turn 2: edit to v1 and preview -> introduces 2 console errors (regression vs v0!)
    {
      toolCalls: [
        { name: 'draft', arguments: { action: 'edit', name: 'game.html', version: 0, changes: [{ find: '1', replace: 'BAD(' }] } },
        { name: 'draft', arguments: { action: 'preview', name: 'game.html' } }
      ]
    },
    // Turn 3: Defender wakes with rollback cue -> model restores best verified v0 immediately as v2
    {
      toolCalls: [
        { name: 'draft', arguments: { action: 'restore_version', target: 'best', name: 'game.html' } }
      ]
    },
    // Turn 4: finish cleanly
    {
      content: 'Restored verified v0 into v2 after v1 introduced console errors.'
    }
  ];

  const control = new RunControl();
  const res = await runUnitAgent({
    endpoint: 'http://127.0.0.1:8081/v1',
    model: 'Qwen4-35B-A3B-Q6_K',
    modelContext: 65536,
    modelOutputLimit: 8192,
    maxSteps: 8,
    control,
    activeSignal: control.signal,
    profileJson: '{}',
    history: [],
    pipHabitat: pip,
    getSettings: () => ({ thinking: 'low', reasoningBudget: 0 }),
    getLiveMetrics: async () => ({ slots: 1 }),
    getSlots: () => 1,
    getPreviewState: () => ({ previewOpen: true, previewRecoverable: false }),
    fetchFn: async (_url, opts) => {
      seenRequests.push(JSON.parse(opts.body));
      return { ok: true, status: 200, body: null, text: async () => '' };
    },
    readCompletion: async () => {
      const t = turns[Math.min(callNum++, turns.length - 1)];
      const tool_calls = (t.toolCalls || []).map((tc, i) => ({
        id: `call_${callNum}_${i}`,
        type: 'function',
        function: { name: tc.name, arguments: JSON.stringify(tc.arguments) }
      }));
      return {
        content: t.content || '',
        ...(tool_calls.length ? { tool_calls } : {}),
        reasoning_content: '',
        finish_reason: tool_calls.length ? 'tool_calls' : 'stop',
        usage: { prompt_tokens: 400, completion_tokens: 50 }
      };
    },
    event: (type, val) => { if (type === 'activity') activities.push(String(val)); },
    runLegacyTool: async (name) => {
      if (name === 'draft_start_new') {
        currentDraft = { name: 'game.html', version: 0, text: v0 };
        return JSON.stringify({ name: 'game.html', version: 0, resumed: false });
      }
      if (name === 'draft_edit') {
        currentDraft = { name: 'game.html', version: 1, text: v1Bad };
        return JSON.stringify({ name: 'game.html', version: 1, active: true });
      }
      if (name === 'draft_preview') {
        if (currentDraft.version === 0) {
          return JSON.stringify({ name: 'game.html', version: 0, consoleErrors: [], blockedRequests: [], page: { text: 'OK' } });
        }
        return JSON.stringify({
          name: 'game.html',
          version: 1,
          consoleErrors: [
            { type: 'console', level: 'error', message: 'SyntaxError: unexpected token' },
            { type: 'console', level: 'error', message: 'Render crashed' }
          ],
          blockedRequests: [],
          page: { text: '' }
        });
      }
      if (name === 'preview_errors') return JSON.stringify([]);
      if (name === 'preview_test_key') return JSON.stringify({ comparison: 'changed', before: 1, after: 2 });
      if (name === 'draft_restore_version') {
        currentDraft = { name: 'game.html', version: 2, text: v0 };
        return JSON.stringify({ restored: true, name: 'game.html', version: 2, restoredFromVersion: 0, restoredRole: 'best_verified', score: 70 });
      }
      return JSON.stringify({ ok: true });
    }
  }, 'Build and verify game.html.');

  assert.equal(callNum, 4);
  assert.ok(res.answer.includes('Restored verified v0'));
  assert.equal(currentDraft.text, v0, 'restored draft must equal exact preserved v0 code');

  // Turn 3 prompt must include Defender's regression + instant restore cue
  const turn3Msgs = seenRequests[2].messages.map(m => typeof m.content === 'string' ? m.content : '').join('\n');
  assert.ok(turn3Msgs.includes('Regression detected'), 'Defender should flag regression on Turn 3');
  assert.ok(turn3Msgs.includes('restore_version'), 'Defender should recommend instant restore_version');
  assert.ok(activities.some(a => a.includes('Regression detected')));

  // After restoring v0 as v2, Defender's project gate must no longer be in regression_recovery
  assert.equal(pip.snapshot().projectGate.regressed, false);
});

test('Clean 0-error newer versions with fewer tests or negative/no-op key probes never trigger false regression', () => {
  const tracker = new VersionHistoryTracker();

  // v7: clean startup + clean console audit + 2 passing interaction tests (high score)
  tracker.record({
    draftName: 'c64-summer-games',
    version: 7,
    text: '<!doctype html><script>/* v7 */</script>',
    action: 'draft_preview',
    rawResult: JSON.stringify({ name: 'c64-summer-games', version: 7, consoleErrors: [], blockedRequests: [] })
  });
  tracker.record({
    draftName: 'c64-summer-games',
    version: 7,
    action: 'preview_errors',
    rawResult: JSON.stringify([])
  });
  tracker.record({
    draftName: 'c64-summer-games',
    version: 7,
    action: 'preview_test_key',
    rawResult: JSON.stringify({ comparison: 'changed', before: 'title', after: 'select' }),
    meta: { key: 'Space', expression: 'window.__GAME.state' }
  });
  tracker.record({
    draftName: 'c64-summer-games',
    version: 7,
    action: 'preview_test_key',
    rawResult: JSON.stringify({ comparison: 'changed', before: 0, after: 1 }),
    meta: { key: 'ArrowDown', expression: 'window.__GAME.sel' }
  });

  // v8: clean 0-error edit + negative forbidden-key test ('w' -> unchanged) + single Space check
  tracker.record({
    draftName: 'c64-summer-games',
    version: 8,
    text: '<!doctype html><script>/* v8 + sel getter */</script>',
    action: 'draft_preview',
    rawResult: JSON.stringify({ name: 'c64-summer-games', version: 8, consoleErrors: [], blockedRequests: [] })
  });
  tracker.record({
    draftName: 'c64-summer-games',
    version: 8,
    action: 'preview_test_key',
    rawResult: JSON.stringify({ comparison: 'unchanged', before: 'title', after: 'title' }),
    meta: { key: 'w', expression: 'window.__GAME.state' }
  });
  tracker.record({
    draftName: 'c64-summer-games',
    version: 8,
    action: 'preview_test_key',
    rawResult: JSON.stringify({ comparison: 'changed', before: 'title', after: 'select' }),
    meta: { key: 'Space', expression: 'window.__GAME.state' }
  });

  const v8Summary = tracker.summarize('c64-summer-games', 8);
  assert.equal(v8Summary.regression.regressed, false, '0-error v8 with forbidden-key unchanged test must NOT trigger false regression');
  assert.notEqual(v8Summary.measurableProgress.trend, 'regressed');

  // If v8 DOES break a previously passing check (Space on title now unchanged), it MUST still flag a real regression
  tracker.record({
    draftName: 'c64-summer-games',
    version: 8,
    action: 'preview_test_key',
    rawResult: JSON.stringify({ comparison: 'unchanged', before: 'title', after: 'title' }),
    meta: { key: 'Space', expression: 'window.__GAME.state' }
  });
  const v8BrokenCheck = tracker.summarize('c64-summer-games', 8);
  assert.equal(v8BrokenCheck.regression.regressed, true, 'losing a previously passing Space check must still flag real regression');
  assert.equal(v8BrokenCheck.regression.lostChecks.length, 1);
});

test('runUnitAgent deduplicates Defender regression wakes during active debugging and clears stale regression after draft_edit fixes the bug', async () => {
  const pip = new PipHabitat(null, { mode: 'protector', seed: 19 });
  const activities = [];
  let callNum = 0;

  const v0 = '<!doctype html><script>window.state="title";</script>';
  const v1Crash = '<!doctype html><script>window.state="title"; /* bug */</script>';
  const v2Fixed = '<!doctype html><script>window.state="title"; /* fixed */</script>';
  let currentDraft = { name: 'game.html', version: 0, text: v0 };

  const turns = [
    // Turn 1: clean v0 + Space check passes
    {
      toolCalls: [
        { name: 'draft', arguments: { action: 'start_new', name: 'game.html', content: v0 } },
        { name: 'draft', arguments: { action: 'preview', name: 'game.html' } },
        { name: 'verify_preview', arguments: { action: 'test_key', key: 'Space', expression: 'window.state' } }
      ]
    },
    // Turn 2: edit to v1 and hit a real console error -> triggers regression once
    {
      toolCalls: [
        { name: 'draft', arguments: { action: 'edit', name: 'game.html', version: 0, changes: [{ find: 'title";', replace: 'title"; /* bug */' }] } },
        { name: 'draft', arguments: { action: 'preview', name: 'game.html' } }
      ]
    },
    // Turn 3: Defender wakes ONCE on v1 regression; model inspects draft (read)
    {
      toolCalls: [
        { name: 'draft', arguments: { action: 'read', name: 'game.html' } }
      ]
    },
    // Turn 4: Defender stays quiet while model searches and fixes bug in v2
    {
      toolCalls: [
        { name: 'draft', arguments: { action: 'search', name: 'game.html', query: 'bug' } },
        { name: 'draft', arguments: { action: 'edit', name: 'game.html', version: 1, changes: [{ find: '/* bug */', replace: '/* fixed */' }] } }
      ]
    },
    // Turn 5: Stale v1 regression is cleared by v2 edit; preview v2 cleanly (0 errors) and test forbidden key 'w'
    {
      toolCalls: [
        { name: 'draft', arguments: { action: 'preview', name: 'game.html' } },
        { name: 'verify_preview', arguments: { action: 'test_key', key: 'w', expression: 'window.state' } }
      ]
    },
    // Turn 6: Finish cleanly with zero false regression alarms on v2
    {
      content: 'Fixed the v1 crash in v2 and verified 0 errors with forbidden key w ignored.'
    }
  ];

  const control = new RunControl();
  const res = await runUnitAgent({
    endpoint: 'http://127.0.0.1:8081/v1',
    model: 'Qwen4-35B-A3B-Q6_K',
    modelContext: 65536,
    modelOutputLimit: 8192,
    maxSteps: 12,
    control,
    activeSignal: control.signal,
    profileJson: '{}',
    history: [],
    pipHabitat: pip,
    getSettings: () => ({ thinking: 'low', reasoningBudget: 0 }),
    getLiveMetrics: async () => ({ slots: 1 }),
    getSlots: () => 1,
    getPreviewState: () => ({ previewOpen: true, previewRecoverable: false }),
    fetchFn: async () => ({ ok: true, status: 200, body: null, text: async () => '' }),
    readCompletion: async () => {
      const t = turns[Math.min(callNum++, turns.length - 1)];
      const tool_calls = (t.toolCalls || []).map((tc, i) => ({
        id: `call_${callNum}_${i}`,
        type: 'function',
        function: { name: tc.name, arguments: JSON.stringify(tc.arguments) }
      }));
      return {
        content: t.content || '',
        ...(tool_calls.length ? { tool_calls } : {}),
        reasoning_content: '',
        finish_reason: tool_calls.length ? 'tool_calls' : 'stop',
        usage: { prompt_tokens: 400, completion_tokens: 50 }
      };
    },
    event: (type, val) => { if (type === 'activity') activities.push(String(val)); },
    runLegacyTool: async (name, args) => {
      if (name === 'draft_start_new') {
        currentDraft = { name: 'game.html', version: 0, text: v0 };
        return JSON.stringify({ name: 'game.html', version: 0, resumed: false });
      }
      if (name === 'draft_edit') {
        const nextV = currentDraft.version + 1;
        currentDraft = { name: 'game.html', version: nextV, text: nextV === 1 ? v1Crash : v2Fixed };
        return JSON.stringify({ name: 'game.html', version: nextV, active: true });
      }
      if (name === 'draft_read') return JSON.stringify({ name: 'game.html', version: currentDraft.version, text: currentDraft.text });
      if (name === 'draft_search') return JSON.stringify({ name: 'game.html', version: currentDraft.version, matches: [{ line: 1, text: '/* bug */' }] });
      if (name === 'draft_preview') {
        if (currentDraft.version === 1) {
          return JSON.stringify({
            name: 'game.html',
            version: 1,
            consoleErrors: [{ type: 'console', level: 'error', message: 'TypeError: toFixed of undefined' }],
            blockedRequests: [],
            page: { text: '' }
          });
        }
        return JSON.stringify({ name: 'game.html', version: currentDraft.version, consoleErrors: [], blockedRequests: [], page: { text: 'OK' } });
      }
      if (name === 'preview_test_key') {
        if (args.key === 'Space') return JSON.stringify({ comparison: 'changed', before: 'title', after: 'select' });
        return JSON.stringify({ comparison: 'unchanged', before: 'title', after: 'title' });
      }
      return JSON.stringify({ ok: true });
    }
  }, 'Build and verify game.html.');

  assert.equal(callNum, 6);
  assert.ok(res.answer.includes('Fixed the v1 crash in v2'));
  const regressionWakes = activities.filter(a => /Defender awake \(.*regression/i.test(a));
  assert.equal(regressionWakes.length, 1, `Defender should wake ONCE for the real v1 regression, not spam every debugging turn (got ${regressionWakes.length}: ${regressionWakes.join(' | ')})`);
  assert.equal(pip.snapshot().projectGate.regressed, false, 'clean 0-error v2 must not be flagged as regressed');
});
