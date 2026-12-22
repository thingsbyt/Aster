'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { QuestionGate } = require('../user-question');
const { Store } = require('../store');
const {
  isPromptEnhancementRequest,
  continuationReason,
  finalVerificationWarnings
} = require('../task-harness');
const { routeStrategyAdapter } = require('../unit-strategy-adapters');
const { shouldCueSpecialists } = require('../unit-specialists');
const { runUnitAgent } = require('../unit-loop');
const { RunControl } = require('../run-control');
const { PipHabitat } = require('../unit-pip-habitat');

function makeLoopFixture(turns, legacyHandler) {
  const control = new RunControl();
  const events = [];
  let turnIndex = 0;
  let criticHttpCalls = 0;

  const pip = new PipHabitat(null, { mode: 'protector' });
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
    getViewUrl: () => '',
    getPreviewState: () => ({ previewOpen: false, previewRecoverable: false }),
    getLiveMetrics: async () => ({ slots: 2, work: { slots_effective: 2 } }),
    viewPageSettleMs: 0,
    runLegacyTool: legacyHandler,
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
      return turns[turnIndex++] || { role: 'assistant', content: 'Done.', finish_reason: 'stop' };
    },
    event: (type, value) => events.push({ type, value })
  };
  return { deps, events, pip, getCriticCalls: () => criticHttpCalls };
}

test('Fix 1: clean skill workflow (list_skills -> use_skill -> test_skill -> propose_skill) never triggers Defender stall or Slot-1 Critic', async () => {
  const turns = [
    {
      role: 'assistant',
      content: null,
      finish_reason: 'tool_calls',
      tool_calls: [{ id: 's1', type: 'function', function: { name: 'memory_skill', arguments: JSON.stringify({ action: 'list_skills' }) } }]
    },
    {
      role: 'assistant',
      content: null,
      finish_reason: 'tool_calls',
      tool_calls: [{ id: 's2', type: 'function', function: { name: 'memory_skill', arguments: JSON.stringify({ action: 'use_skill', id: 'prompt-enhancer' }) } }]
    },
    {
      role: 'assistant',
      content: null,
      finish_reason: 'tool_calls',
      tool_calls: [{ id: 's3', type: 'function', function: { name: 'memory_skill', arguments: JSON.stringify({ action: 'test_skill', instructions: 'Rewrite rough prompts cleanly.', example: 'make a game' }) } }]
    },
    {
      role: 'assistant',
      content: null,
      finish_reason: 'tool_calls',
      tool_calls: [{ id: 's4', type: 'function', function: { name: 'memory_skill', arguments: JSON.stringify({ action: 'propose_skill', name: 'prompt-enhancer', description: 'Enhances prompts', instructions: 'Rewrite rough prompts cleanly.' }) } }]
    },
    {
      role: 'assistant',
      content: 'Updated the prompt-enhancer skill with your approval.',
      finish_reason: 'stop'
    }
  ];

  const { deps, events, getCriticCalls } = makeLoopFixture(turns, async (name) => {
    if (name === 'list_skills') return JSON.stringify([{ id: 'prompt-enhancer', name: 'prompt-enhancer' }]);
    if (name === 'use_skill') return JSON.stringify({ id: 'prompt-enhancer', instructions: 'Rewrite rough prompts.' });
    if (name === 'test_skill') return JSON.stringify({ simulation: true, output: 'Enhanced prompt preview.' });
    if (name === 'propose_skill') return 'Updated existing skill with the user’s approval.';
    return JSON.stringify({ ok: true });
  });

  const res = await runUnitAgent(deps, 'Audit and update my prompt-enhancer skill.');
  assert.match(String(res.answer || ''), /Updated the prompt-enhancer skill/);
  assert.equal(getCriticCalls(), 0, 'Slot-1 Action Critic should not run on clean skill turns');

  const activities = events.filter(e => e.type === 'activity').map(e => String(e.value));
  assert.ok(!activities.some(a => /Defender awake \(.*stall/i.test(a)), `unexpected stall wake: ${activities.join(' | ')}`);
  assert.ok(!activities.some(a => /BREAK_LOOP_PIVOT/i.test(a)), `unexpected BREAK_LOOP_PIVOT: ${activities.join(' | ')}`);
  assert.ok(!activities.some(a => /Defender summoned Slot-1 Critic/i.test(a)), `unexpected Slot-1 Critic summon: ${activities.join(' | ')}`);
});

test('Fix 2: task-harness continuationReason and finalVerificationWarnings do not swallow enhanced prompt text', () => {
  const request = 'Use prompt-enhancer on this rough prompt: make a funny 3D Three.js movie about a robot in Walmart with realistic physics, dont call a pile of shapes a movie';
  const enhancedPrompt = [
    '## 1. WHAT I WANT YOU TO DO',
    'Build a single standalone HTML file in Three.js with realistic physics.',
    '## 3. HOW I WANT YOU TO VERIFY YOUR WORK',
    'Confirm there are no console errors. Save the final HTML file and verify it offline.',
    '- Have I verified every claim I am making with actual observed output?',
    'Want a second shakedown run on a different prompt, or should I start building this one?'
  ].join('\n');

  assert.equal(isPromptEnhancementRequest(request), true);
  assert.equal(continuationReason({ request, answer: enhancedPrompt, actions: [], attempts: 0, finishReason: 'stop' }), null);
  assert.deepEqual(finalVerificationWarnings({ request, answer: enhancedPrompt, actions: [] }), []);

  // Real build requests must still be checked normally.
  const buildReq = 'Build a funny 3D Three.js movie about a robot in Walmart with realistic physics';
  assert.equal(isPromptEnhancementRequest(buildReq), false);
  const buildReason = continuationReason({
    request: buildReq,
    answer: 'I have tested the movie and there are no console errors.',
    actions: [],
    attempts: 0,
    finishReason: 'stop'
  });
  assert.ok(buildReason && /console|test/i.test(buildReason), 'real build requests should still be audited');

  // Skill management requests should not be misclassified as prompt-enhancement turns.
  assert.equal(isPromptEnhancementRequest('Create a reusable skill called prompt-enhancer'), false);
});

test('Fix 3a: Store.upsertSkill updates existing custom skills by name in place without duplicating or touching builtins', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-upsert-skill-'));
  try {
    const store = new Store(dir);
    await store.load();
    const initialCount = store.list().skills.length;

    const first = await store.upsertSkill({
      name: 'prompt-enhancer',
      description: 'v1 description',
      instructions: 'v1 instructions'
    });
    assert.equal(first.updated, false);
    assert.equal(store.list().skills.length, initialCount + 1);

    const second = await store.upsertSkill({
      name: 'Prompt-Enhancer',
      description: 'v2 description',
      instructions: 'v2 instructions'
    });
    assert.equal(second.updated, true);
    assert.equal(second.skill.id, first.skill.id, 'should preserve original skill ID');
    assert.equal(store.list().skills.length, initialCount + 1, 'should not create a duplicate skill');
    assert.equal(second.skill.instructions, 'v2 instructions');
    assert.ok(second.skill.updated, 'should record updated timestamp');

    // Never overwrite a builtin skill even if a custom skill uses the same name.
    const builtin = store.list().skills.find(s => s.builtin);
    assert.ok(builtin, 'expected at least one builtin skill');
    const customSameName = await store.upsertSkill({
      name: builtin.name,
      description: 'custom override',
      instructions: 'custom instructions'
    });
    assert.equal(customSameName.updated, false);
    assert.notEqual(customSameName.skill.id, builtin.id);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Fix 3b: main.js propose_skill enforces 12,000-char limit with clear error and uses upsertSkill', () => {
  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(mainSrc, /const maxLen=f==='instructions'\?12000:1000;/);
  assert.match(mainSrc, /Skill \$\{f\} must be \$\{maxLen\.toLocaleString\('en-US'\)\} characters or fewer/);
  assert.match(mainSrc, /store\.upsertSkill\(/);
  assert.match(mainSrc, /Updated existing skill with the user’s approval\./);
});

test('Fix 3c: unit-loop blocks duplicate same-turn propose_skill resubmit after approval timeout', async () => {
  let proposeCalls = 0;
  const turns = [
    {
      role: 'assistant',
      content: null,
      finish_reason: 'tool_calls',
      tool_calls: [{ id: 'p1', type: 'function', function: { name: 'memory_skill', arguments: JSON.stringify({ action: 'propose_skill', name: 'prompt-enhancer', description: 'v2', instructions: 'v2 instructions' }) } }]
    },
    {
      role: 'assistant',
      content: null,
      finish_reason: 'tool_calls',
      tool_calls: [{ id: 'p2', type: 'function', function: { name: 'memory_skill', arguments: JSON.stringify({ action: 'propose_skill', name: 'prompt-enhancer', description: 'v2', instructions: 'v2 instructions' }) } }]
    },
    {
      role: 'assistant',
      content: 'The approval timed out; v2 was not saved.',
      finish_reason: 'stop'
    }
  ];

  const { deps, events } = makeLoopFixture(turns, async (name) => {
    if (name === 'propose_skill') {
      proposeCalls += 1;
      return 'Approval for updating this skill timed out after 60s while the user was away (auto-skipped safely; never auto-approved). Continue without applying or running it and note what was skipped.';
    }
    return JSON.stringify({ ok: true });
  });

  const res = await runUnitAgent(deps, 'Submit v2 of my prompt-enhancer skill.');
  assert.equal(proposeCalls, 1, 'second propose_skill in same turn should be blocked without reopening modal');
  assert.match(String(res.answer || ''), /timed out/);
  const activities = events.filter(e => e.type === 'activity').map(e => String(e.value));
  assert.ok(activities.some(a => /skipping duplicate resubmit/i.test(a)));
});

test('Fix 3d: QuestionGate allows pasted examples up to 100,000 chars and rejects above 100,000', async () => {
  const g = new QuestionGate();
  const events = [];
  const longExample = 'A'.repeat(25000);
  const p = g.ask('Paste your gold-standard example prompt:', [], new AbortController().signal, (type, data) => events.push({ type, data }));
  g.answer(events[0].data.id, longExample);
  const res = await p;
  assert.equal(res.answer.length, 25000);

  const events2 = [];
  const p2 = g.ask('Too long test:', [], new AbortController().signal, (type, data) => events2.push({ type, data }));
  assert.throws(() => g.answer(events2[0].data.id, 'B'.repeat(100001)), /100,000 characters/);
  g.answer(events2[0].data.id, 'short');
  await p2;
});

test('Fix 4: prompt-enhancement turns skip Creative Studio Strategy Adapter and 2-slot multi-domain build cues', () => {
  const enhanceGoal = 'Enhance this prompt: make a funny 3D Three.js movie about a robot in Walmart with realistic physics, spatial audio, and interactive explore mode';
  assert.equal(routeStrategyAdapter({ goal: enhanceGoal }), null, 'Creative Studio should not activate on prompt enhancement');

  const cue = shouldCueSpecialists({ goal: enhanceGoal, slots: 2, strategyId: null });
  assert.equal(cue.shouldCue, false);
  assert.equal(cue.reason, 'prompt_enhancement');

  // Genuine build request still activates Creative Studio and 2-slot specialists.
  const realBuildGoal = 'Build a funny 3D Three.js interactive movie about a robot in Walmart with realistic physics simulation, spatial audio, and interactive explore mode';
  const adapter = routeStrategyAdapter({ goal: realBuildGoal });
  assert.equal(adapter?.id, 'creative-build');
  const buildCue = shouldCueSpecialists({ goal: realBuildGoal, slots: 2, strategyId: adapter.id });
  assert.equal(buildCue.shouldCue, true);
});
