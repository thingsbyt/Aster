'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const { ChatStore } = require('../chat-store');
const { Store } = require('../store');
const { KERNEL_TOOLS, mapKernelCall } = require('../unit-kernel-tools');
const { buildScenario, compilePreviewCode } = require('../preview-scenario');
const { worksheet } = require('../quantity-worksheet');
const { routeStrategyAdapter, resolveStrategyBrief, matchRelevantSkill } = require('../unit-strategy-adapters');
const { buildUnitSystemPrompt } = require('../system-prompt');
const MessageContent = require('../message-content');
const { runUnitAgent } = require('../unit-loop');
const { RunControl } = require('../run-control');
const { PipHabitat } = require('../unit-pip-habitat');

test('P0: draft delete discards abandoned drafts cleanly and keeps Completion Gate from forcing broken drafts to disk', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lumen-p0-delete-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  const store = await new ChatStore(dir).load();
  const chatId = (await store.list()).activeId;

  await store.startNewDraft(chatId, 'coastal-city.html', '<html>broken v0</html>');
  await store.startNewDraft(chatId, 'mini-coastal-city.html', '<html>good v0</html>');

  // Calling startNewDraft on existing name without overwrite fails loudly instead of silently dropping content
  await assert.rejects(
    store.startNewDraft(chatId, 'coastal-city.html', '<html>rebuilt</html>'),
    /already exists.*overwrite: true/
  );

  // Explicit delete removes abandoned stashed draft while keeping the active draft intact
  const del = await store.deleteDraft(chatId, 'coastal-city.html');
  assert.equal(del.deleted, true);
  assert.equal(del.name, 'coastal-city.html');
  assert.equal(del.activeDraft, 'mini-coastal-city.html');
  assert.deepEqual(del.remainingDrafts, ['mini-coastal-city.html']);

  // Deleting active draft leaves chat.draft null when no drafts remain
  const del2 = await store.deleteDraft(chatId);
  assert.equal(del2.deleted, true);
  assert.equal(del2.name, 'mini-coastal-city.html');
  assert.equal(del2.activeDraft, null);
  assert.deepEqual(del2.remainingDrafts, []);
});

test('P0: Completion Gate accepts draft(action="delete") so abandoned drafts are not forced to disk', async () => {
  const drafts = new Map();
  let turn = 0;
  let completionGatePrompt = '';
  const fetchFn = async (_url, opts) => {
    const body = JSON.parse(opts.body);
    turn++;
    if (turn === 3) {
      completionGatePrompt = String(body.messages.at(-1)?.content || '');
    }
    return { ok: true, turn };
  };
  const readCompletion = async (res) => {
    if (res.turn === 1) {
      return {
        role: 'assistant',
        content: null,
        finish_reason: 'tool_calls',
        tool_calls: [
          { id: 'c1', type: 'function', function: { name: 'draft', arguments: JSON.stringify({ action: 'start_new', name: 'old-broken.html', content: '<!doctype html><p>old</p>' }) } },
          { id: 'c2', type: 'function', function: { name: 'draft', arguments: JSON.stringify({ action: 'start_new', name: 'good.html', content: '<!doctype html><p>good</p>' }) } },
          { id: 'c2b', type: 'function', function: { name: 'sandbox', arguments: JSON.stringify({ action: 'save_draft', draft_name: 'good.html' }) } }
        ]
      };
    }
    if (res.turn === 2) {
      return { role: 'assistant', content: 'Finished building good.html.', finish_reason: 'stop' };
    }
    if (res.turn === 3) {
      return {
        role: 'assistant',
        content: null,
        finish_reason: 'tool_calls',
        tool_calls: [
          { id: 'c3', type: 'function', function: { name: 'draft', arguments: JSON.stringify({ action: 'delete', name: 'old-broken.html' }) } }
        ]
      };
    }
    return { role: 'assistant', content: 'Saved good.html and discarded old-broken.html.', finish_reason: 'stop' };
  };

  const savedPaths = [];
  const control = new RunControl();
  const res = await runUnitAgent({
    endpoint: 'http://127.0.0.1:8081/v1',
    model: 'test-model',
    modelContext: 131072,
    modelOutputLimit: 32768,
    profileJson: '{}',
    history: [],
    maxSteps: 8,
    getLiveMetrics: async () => ({ slots: 1 }),
    control,
    activeSignal: control.signal,
    event: () => {},
    fetchFn,
    readCompletion,
    runLegacyTool: async (name, args) => {
      if (name === 'draft_start_new') {
        const entry = { name: args.name, version: 0, text: args.content };
        drafts.set(args.name, entry);
        return JSON.stringify({ name: args.name, version: 0, resumed: false, overwritten: false });
      }
      if (name === 'draft_delete') {
        drafts.delete(args.name);
        return JSON.stringify({ deleted: true, name: args.name, version: 0, activeDraft: 'good.html', remainingDrafts: ['good.html'] });
      }
      if (name === 'sandbox_save_draft') {
        const target = args.path || args.draft_name || 'good.html';
        savedPaths.push(target);
        return `Saved sandbox file: ${target}. It is stored locally with this chat.`;
      }
      return '{}';
    }
  }, 'Build good.html and save it.');

  assert.match(completionGatePrompt, /draft\(action="delete"/, 'Completion Gate must mention draft(action="delete")');
  assert.deepEqual(savedPaths, ['good.html'], 'Only good.html should be saved; abandoned draft was deleted');
  assert.match(res.text || res.answer || '', /discarded old-broken\.html/i);
});

test('P1: unit-kernel-tools batches missing fields, keeps test_click label required, supports wait_ms and optional save_draft path', () => {
  // Batched missing fields on scenario
  const scenErr = mapKernelCall('verify_preview', { action: 'scenario' });
  assert.equal(scenErr.kind, 'error');
  assert.match(scenErr.message, /"setup"/);
  assert.match(scenErr.message, /"step"/);
  assert.match(scenErr.message, /"observe"/);
  assert.match(scenErr.message, /"iterations"/);

  // test_click requires label, allows optional expression, accepts wait_ms and waitMs
  const clickMissing = mapKernelCall('verify_preview', { action: 'test_click', wait_ms: 9999 });
  assert.equal(clickMissing.kind, 'error');
  assert.match(clickMissing.message, /"label"/);
  assert.match(clickMissing.message, /"wait_ms"/);

  const clickOk = mapKernelCall('verify_preview', { action: 'test_click', label: 'Waterfront', waitMs: 900 });
  assert.equal(clickOk.kind, 'legacy');
  assert.equal(clickOk.toolName, 'preview_test_click');
  assert.deepEqual(clickOk.toolArgs, { label: 'Waterfront', wait_ms: 900 });

  // save_draft allows omitted path
  const saveOk = mapKernelCall('sandbox', { action: 'save_draft', draft_name: 'city.html' });
  assert.equal(saveOk.kind, 'legacy');
  assert.equal(saveOk.toolName, 'sandbox_save_draft');
  assert.deepEqual(saveOk.toolArgs, { draft_name: 'city.html' });

  // draft start_new supports overwrite and batches missing name + content
  const startMissing = mapKernelCall('draft', { action: 'start_new' });
  assert.equal(startMissing.kind, 'error');
  assert.match(startMissing.message, /"name"/);
  assert.match(startMissing.message, /"content"/);

  const startOverwrite = mapKernelCall('draft', { action: 'start_new', name: 'a.html', content: '<p>new</p>', overwrite: true });
  assert.equal(startOverwrite.kind, 'legacy');
  assert.equal(startOverwrite.toolArgs.overwrite, true);

  // draft delete maps cleanly
  const del = mapKernelCall('draft', { action: 'delete', name: 'old.html' });
  assert.equal(del.kind, 'legacy');
  assert.equal(del.toolName, 'draft_delete');
  assert.deepEqual(del.toolArgs, { name: 'old.html' });
});

test('P1: compilePreviewCode and buildScenario accept multi-statement JS blocks cleanly', () => {
  const expr = compilePreviewCode('1 + 2', { allowStatements: true, requireReturn: true });
  assert.equal(expr.kind, 'expression');

  const blockWithReturn = compilePreviewCode('const a = 3; const b = 4; return a + b;', { allowStatements: true, requireReturn: true });
  assert.equal(blockWithReturn.kind, 'statements');
  assert.equal(eval(blockWithReturn.wrapped), 7);

  assert.throws(
    () => compilePreviewCode('const a = 3; a + 1;', { allowStatements: true, requireReturn: true }),
    /without a return value/
  );

  // Multi-statement setup & step in buildScenario
  const script = buildScenario({
    setup: 'let x = 1; globalThis.__s = x + 2;',
    step: 'const dx = 2; globalThis.__s += dx;',
    observe: 'const v = globalThis.__s; return v;',
    iterations: 3
  });
  const out = JSON.parse(eval(script));
  delete globalThis.__s;
  assert.equal(out.ok, true);
  assert.equal(out.before, 3);
  assert.equal(out.after, 9);
  assert.equal(out.steps, 3);
});

test('P1: quantity-worksheet supports unary minus and unary plus cleanly', () => {
  const rows = worksheet({
    steps: [
      { name: 'plinth_x_min', expression: '-20 - 140/2', unit: '1' },
      { name: 'neg_group', expression: '-(10 + 5)', unit: '1' },
      { name: 'mul_neg', expression: '10 * -2', unit: '1' },
      { name: 'unary_plus', expression: '+5 - 2', unit: '1' },
      { name: 'neg_speed', expression: '(-20 m) / (4 s)', unit: 'm / s' }
    ]
  });
  assert.equal(rows[0].value, -90);
  assert.equal(rows[1].value, -15);
  assert.equal(rows[2].value, -20);
  assert.equal(rows[3].value, 3);
  assert.equal(rows[4].value, -5);
});

test('P1: calculate_quantities syntax error is NOT punished as verbal-only empirical non-compliance', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lumen-emp-syntax-'));
  const pip = await new PipHabitat(dir).load();
  t.after(async () => {
    if (pip._saveChain) await pip._saveChain.catch(() => {});
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });
  await pip.setMode('protector');

  // Directly verify PipHabitat compliance: when empiricalComplianceChecked=true and usedEmpiricalTool=true (attempted),
  // verbalOnlyStreak stays 0 and reasoningBudgetCap is NOT clamped to 640.
  pip.beginEpisode({ taskKind: 'coding', hasDrafts: true });
  const dec = pip.stepTurn(
    { step: 2, maxSteps: 20, lastActionFailed: true, consecutiveFailures: 1, contextPct: 10 },
    {
      empiricalComplianceChecked: true,
      usedEmpiricalTool: true,
      verifiedProgress: false,
      productiveTurn: false,
      lastToolCategory: 'code'
    }
  );
  assert.notEqual(dec?.directive?.reasoningBudgetCap, 640, 'Attempted empirical tool must not trigger Rung-2 640-token verbal-only clamp');
});

test('P2: 3D Creative Studio brief includes Y-elevation and named camera preset QA cue without bloating 2D brief', () => {
  const goal3d = 'Build a realistic 3D coastal city in Three.js with Overview and Waterfront camera presets';
  const threeD = routeStrategyAdapter({ goal: goal3d });
  assert.equal(threeD.id, 'creative-build');
  const brief3d = resolveStrategyBrief({ adapter: threeD, goal: goal3d });
  assert.match(brief3d, /Y-elevations and surface clearances/i);
  assert.match(brief3d, /each named camera preset/i);

  const goal2d = 'Build a clean 2D interactive HTML calculator app';
  const twoD = routeStrategyAdapter({ goal: goal2d });
  assert.equal(twoD.id, 'creative-build');
  const brief2d = resolveStrategyBrief({ adapter: twoD, goal: goal2d });
  assert.doesNotMatch(brief2d, /Y-elevations/i);
});

test('UX: message-content parses inline Open in browser links for both https URLs and safe sandbox files', () => {
  const tokens = MessageContent.tokenizeInline(
    'You can [Open in browser ↗](https://donate.wikimedia.org/wiki/Ways_to_Give), read [Docs](https://example.com), or [Open in browser ↗](sandbox:coastal-city.html).'
  );
  const extWeb = tokens.find(t => t.type === 'link' && t.url.includes('donate.wikimedia.org'));
  assert.ok(extWeb, 'Expected https Open in browser link');
  assert.equal(extWeb.openExternal, true);

  const normalWeb = tokens.find(t => t.type === 'link' && t.url.includes('example.com'));
  assert.ok(normalWeb, 'Expected normal https link');
  assert.equal(normalWeb.openExternal, false);

  const sandboxHtml = tokens.find(t => t.type === 'sandbox-link' && t.name === 'coastal-city.html');
  assert.ok(sandboxHtml, 'Expected sandbox HTML link');
  assert.equal(sandboxHtml.openExternal, true);

  // Traversal and unsafe executable extensions are rejected
  assert.equal(MessageContent.safeSandboxLink('sandbox:../secret.html'), null);
  assert.equal(MessageContent.safeSandboxLink('sandbox:run.bat'), null);
  assert.equal(MessageContent.safeSandboxLink('sandbox:script.exe'), null);
  assert.equal(MessageContent.safeSandboxLink('sandbox:city.html'), 'city.html');
});

test('Audit Fix 1: delegate unifies collaboration_team into spawn_specialists and aligns assignments schema', () => {
  const delTool = KERNEL_TOOLS.find(t => t.function.name === 'delegate');
  assert.ok(delTool);
  const actions = delTool.function.parameters.properties.action.enum;
  assert.deepEqual(actions, ['review_draft', 'test_draft', 'read_report', 'research_team', 'spawn_specialists']);
  assert.ok(!actions.includes('collaboration_team'), 'collaboration_team should not clutter advertised delegate enum');

  // Primary assignments syntax works cleanly
  const primary = mapKernelCall('delegate', {
    action: 'spawn_specialists',
    assignments: [{ role: 'Physics Critic', task: 'Verify RK4 energy drift', success_check: 'Drift < 1e-4' }],
    context: 'Double pendulum simulation'
  });
  assert.equal(primary.kind, 'legacy');
  assert.equal(primary.toolName, 'spawn_specialists');
  assert.equal(primary.toolArgs.specialists.length, 1);

  // Legacy specialists alias still accepted
  const alias = mapKernelCall('delegate', {
    action: 'spawn_specialists',
    specialists: [{ role: 'Critic', job: 'Audit bounds' }],
    context: 'Shared context'
  });
  assert.equal(alias.kind, 'legacy');
  assert.equal(alias.toolName, 'spawn_specialists');

  // Hidden backward-compatible collaboration_team alias routes into spawn_specialists
  const collab = mapKernelCall('delegate', {
    action: 'collaboration_team',
    assignments: [
      { role: 'Architect', task: 'Plan modules' },
      { role: 'Tester', task: 'Design edge tests' }
    ],
    context: 'Multi-module build'
  });
  assert.equal(collab.kind, 'legacy');
  assert.equal(collab.toolName, 'spawn_specialists');
  assert.equal(collab.toolArgs.specialists.length, 2);

  // Error message matches KERNEL_TOOLS ("assignments", not "specialists") and batches missing fields
  const bad = mapKernelCall('delegate', { action: 'spawn_specialists' });
  assert.equal(bad.kind, 'error');
  assert.match(bad.message, /"assignments"/);
  assert.match(bad.message, /"context"/);
});

test('Audit Fix 2: Store ships 7 high-impact Unit-kernel built-in skills and system prompt + router activate them', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lumen-skills-audit-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const store = await new Store(dir).load();
  const builtins = store.list().skills.filter(s => s.builtin);

  assert.equal(builtins.length, 7);
  const ids = builtins.map(s => s.id);
  for (const keep of ['builtin-research', 'builtin-paper-reading', 'builtin-trip-planning', 'builtin-learning', 'builtin-clear-writing', 'builtin-ui', 'builtin-skill']) {
    assert.ok(ids.includes(keep), `Missing expected built-in skill: ${keep}`);
  }
  for (const sk of builtins) {
    assert.ok(!sk.instructions.includes('—'), `Built-in skill ${sk.id} should not contain em dashes`);
    assert.ok(!/\b(?:sandbox_list|sandbox_read|sandbox_run_python|record_evidence|comic_panel_split)\b/.test(sk.instructions), `Built-in skill ${sk.id} must use Unit kernel syntax`);
  }

  // System prompt explicitly teaches memory_skill(action="use_skill", id="...")
  const prompt = buildUnitSystemPrompt('{}');
  assert.match(prompt, /memory_skill\(action="use_skill", id="\.\.\."\)/);
  assert.match(prompt, /delegate\(action="spawn_specialists", assignments=/);

  // Router matches custom skills first, then high-precision built-ins, and stays silent on casual chat
  const skillsWithCustom = [
    ...builtins,
    { id: 'custom-pe', name: 'prompt-enhancer', description: 'Enhance user prompts cleanly', builtin: false }
  ];
  assert.equal(matchRelevantSkill({ goal: 'Please enhance this prompt for a 3D build', skills: skillsWithCustom })?.id, 'custom-pe');
  assert.equal(matchRelevantSkill({ goal: 'Read this scientific paper PDF on arXiv and evaluate methods', skills: skillsWithCustom })?.id, 'builtin-paper-reading');
  assert.equal(matchRelevantSkill({ goal: 'Find flights from Raleigh and concert tickets for next month', skills: skillsWithCustom })?.id, 'builtin-trip-planning');
  assert.equal(matchRelevantSkill({ goal: 'Design a reinforcement learning experiment comparing untrained vs trained on held-out seeds', skills: skillsWithCustom })?.id, 'builtin-learning');
  assert.equal(matchRelevantSkill({ goal: 'Run an accessibility audit and UI review on this page', skills: skillsWithCustom })?.id, 'builtin-ui');
  assert.equal(matchRelevantSkill({ goal: 'What is 17 * 23?', skills: skillsWithCustom }), null);
});
