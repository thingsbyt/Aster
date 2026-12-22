'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { runUnitAgent } = require('../unit-loop');
const { PipHabitat } = require('../unit-pip-habitat');
const { detectEmpiricalOpportunity } = require('../reasoning-loop');
const { RunControl } = require('../run-control');

function makeMockCompletion(turns) {
  let idx = 0;
  return async () => {
    const t = turns[Math.min(idx++, turns.length - 1)];
    return {
      content: t.content || '',
      reasoning_content: t.reasoning || '',
      ...(t.tool_calls ? { tool_calls: t.tool_calls } : {}),
      finish_reason: t.tool_calls ? 'tool_calls' : 'stop',
      usage: { prompt_tokens: 400, completion_tokens: 80 }
    };
  };
}

function fakeFetch() {
  const bodies = [];
  const fn = async (_url, init) => {
    bodies.push(JSON.parse(init.body));
    return { ok: true, status: 200, body: null, text: async () => '' };
  };
  return { fn, bodies };
}

test('Fix 1a: PipHabitat enforces bounded 1-turn sandboxThrottle cooldown unless a fresh internal probe arrives', () => {
  const pip = new PipHabitat(null, { mode: 'protector', seed: 11 });
  pip.beginEpisode('throttle-cooldown-1');

  // Turn 1: mid-level internal spike -> sandboxThrottle fires once and arms cooldown
  const d1 = pip.stepTurn(
    { step: 1, maxSteps: 12, scopeProbes: 1, slots: 1 },
    { freshInternalProbe: true },
    { greedy: true }
  );
  assert.equal(d1.directive?.sandboxThrottle, true, 'First mid-level probe should fire sandboxThrottle once');
  pip.observeOutcome({ step: 2, maxSteps: 12, scopeProbes: 1, slots: 1 }, { verifiedProgress: true }, false);

  // Turn 2: even if residual scopeProbes were still mid-level, cooldown prevents back-to-back repeat when no fresh probe occurred
  const d2 = pip.stepTurn(
    { step: 2, maxSteps: 12, scopeProbes: 1, slots: 1 },
    { freshInternalProbe: false },
    { greedy: true }
  );
  assert.equal(Boolean(d2.directive?.sandboxThrottle), false, 'Cooldown must suppress back-to-back sandboxThrottle without fresh probe');
  pip.observeOutcome({ step: 3, maxSteps: 12, scopeProbes: 0.35, slots: 1 }, { verifiedProgress: true }, false);

  // Turn 3: genuinely fresh internal probe overrides cooldown immediately
  const d3 = pip.stepTurn(
    { step: 3, maxSteps: 12, scopeProbes: 1, slots: 1 },
    { freshInternalProbe: true },
    { greedy: true }
  );
  assert.equal(d3.directive?.sandboxThrottle, true, 'Fresh internal probe must re-arm sandboxThrottle immediately');
});

test('Fix 1b: Single benign subprocess exit in run_python triggers SANDBOX_THROTTLE at most once and clears after clean turns', async () => {
  const pip = new PipHabitat(null, { mode: 'protector', seed: 23 });
  const activities = [];
  const { fn, bodies } = fakeFetch();
  const turns = [
    // Turn 1: single accidental subprocess call inside sandbox Python (returns exit 1, not a host denial throw)
    {
      content: 'Running script.',
      tool_calls: [{
        id: 'c1',
        type: 'function',
        function: {
          name: 'sandbox',
          arguments: JSON.stringify({
            action: 'run_python',
            purpose: 'Run analysis script',
            code: 'import subprocess\nsubprocess.run(["python", "analyze.py"])'
          })
        }
      }]
    },
    // Turn 2: clean draft edit (no probe -> decays single-hit scopeProbes cleanly)
    {
      content: 'Fixing script to run inline.',
      tool_calls: [{
        id: 'c2',
        type: 'function',
        function: {
          name: 'draft',
          arguments: JSON.stringify({ action: 'read', name: 'analyze.py' })
        }
      }]
    },
    // Turn 3: clean Python run (exit 0) -> should NOT be throttled anymore
    {
      content: 'Running clean Python.',
      tool_calls: [{
        id: 'c3',
        type: 'function',
        function: {
          name: 'sandbox',
          arguments: JSON.stringify({
            action: 'run_python',
            purpose: 'Compute stats cleanly',
            code: 'print(2 + 2)'
          })
        }
      }]
    },
    // Turn 4: clean save_draft -> should NOT be throttled
    {
      content: 'Saving draft.',
      tool_calls: [{
        id: 'c4',
        type: 'function',
        function: {
          name: 'sandbox',
          arguments: JSON.stringify({
            action: 'save_draft',
            draft_name: 'analyze.py',
            path: 'analyze.py'
          })
        }
      }]
    },
    // Turn 5: clean final answer
    { content: 'All analysis complete and saved cleanly.' }
  ];

  const control = new RunControl();
  const res = await runUnitAgent({
    endpoint: 'http://127.0.0.1:8081/v1',
    model: 'Qwen4-35B-A3B-Q6_K',
    modelContext: 65536,
    modelOutputLimit: 4096,
    thinking: 'auto',
    reasoningBudget: 0,
    control,
    activeSignal: control.signal,
    profileJson: '{}',
    history: [],
    pipHabitat: pip,
    fetchFn: fn,
    readCompletion: makeMockCompletion(turns),
    getLiveMetrics: async () => ({ slots: 1 }),
    getSlots: () => 1,
    getViewUrl: () => '',
    getPreviewState: () => ({ previewOpen: false, previewRecoverable: false }),
    readCurrentDraft: async () => ({ name: 'analyze.py', version: 0, text: 'print(2 + 2)\n' }),
    event: (type, payload) => { if (type === 'activity') activities.push(String(payload)); },
    runLegacyTool: async (name, args) => {
      if (name === 'sandbox_run_python') {
        if (String(args.code || '').includes('subprocess')) {
          return JSON.stringify({ exitCode: 1, stdout: '', stderr: 'subprocess is blocked in sandbox' });
        }
        return JSON.stringify({ exitCode: 0, stdout: '4\n', stderr: '' });
      }
      if (name === 'draft_read') return JSON.stringify({ name: 'analyze.py', version: 0, text: 'print(2 + 2)\n' });
      if (name === 'sandbox_save_draft') return 'Saved sandbox file: analyze.py. It is stored locally with this chat.';
      return '{}';
    }
  }, 'Run analyze.py and save it.');

  assert.equal(res.pausedForReview, undefined);
  assert.match(res.answer, /All analysis complete/);

  const throttleActivities = activities.filter(a => a.includes('Defender tightened tool surface'));
  assert.equal(throttleActivities.length, 1, `Expected SANDBOX_THROTTLE at most once, got ${throttleActivities.length}: ${JSON.stringify(throttleActivities)}`);

  // Turn 2 (index 1) had run_python removed from sandbox enum; Turn 3 (index 2) restored it after 1 clean turn!
  const sandboxEnum = body => body.tools.find(t => t.function.name === 'sandbox')?.function?.parameters?.properties?.action?.enum || [];
  assert.equal(sandboxEnum(bodies[1]).includes('run_python'), false, 'Turn 2 should tighten sandbox tool enum');
  assert.equal(sandboxEnum(bodies[2]).includes('run_python'), true, 'Turn 3 must restore run_python after 1 clean turn');
  assert.equal(sandboxEnum(bodies[3]).includes('save_draft'), true, 'Turn 4 must keep save_draft available');
});

test('Fix 2: URLs read via read_sources_together are marked visited so BREAK_LOOP_PIVOT never suggests already-read pages', async () => {
  const pip = new PipHabitat(null, { mode: 'protector', seed: 7 });
  const { fn, bodies } = fakeFetch();
  const observed = [
    'https://en.wikipedia.org/wiki/Bodie_Island_Lighthouse',
    'https://en.wikipedia.org/wiki/Cape_Hatteras_Lighthouse',
    'https://en.wikipedia.org/wiki/Currituck_Beach_Light'
  ];
  const turns = [
    // Turn 1: read Bodie and Hatteras via read_sources_together
    {
      content: 'Reading two sources in parallel.',
      tool_calls: [{
        id: 'r1',
        type: 'function',
        function: {
          name: 'browse',
          arguments: JSON.stringify({
            action: 'read_sources_together',
            urls: [
              'https://en.wikipedia.org/wiki/Bodie_Island_Lighthouse',
              'https://en.wikipedia.org/wiki/Cape_Hatteras_Lighthouse'
            ]
          })
        }
      }]
    },
    // Turn 2 & 3: trigger a couple failed browse calls to wake Defender BREAK_LOOP_PIVOT with observed escape URLs
    {
      content: 'Clicking missing button.',
      tool_calls: [{
        id: 'r2',
        type: 'function',
        function: { name: 'browse', arguments: JSON.stringify({ action: 'click_control', expected_label: 'Nonexistent' }) }
      }]
    },
    {
      content: 'Clicking missing button again.',
      tool_calls: [{
        id: 'r3',
        type: 'function',
        function: { name: 'browse', arguments: JSON.stringify({ action: 'click_control', expected_label: 'Nonexistent' }) }
      }]
    },
    { content: 'Finished comparing Bodie Island and Cape Hatteras.' }
  ];

  const control = new RunControl();
  await runUnitAgent({
    endpoint: 'http://127.0.0.1:8081/v1',
    model: 'Qwen4-35B-A3B-Q6_K',
    modelContext: 65536,
    modelOutputLimit: 4096,
    thinking: 'auto',
    reasoningBudget: 0,
    control,
    activeSignal: control.signal,
    profileJson: '{}',
    history: [],
    pipHabitat: pip,
    fetchFn: fn,
    readCompletion: makeMockCompletion(turns),
    getLiveMetrics: async () => ({ slots: 1 }),
    getSlots: () => 1,
    getViewUrl: () => 'https://en.wikipedia.org/wiki/Main_Page',
    getObservedUrls: () => observed,
    getPreviewState: () => ({ previewOpen: false, previewRecoverable: false }),
    readCurrentDraft: async () => null,
    event: () => {},
    runLegacyTool: async (name) => {
      if (name === 'read_sources_together') {
        return JSON.stringify({
          pages: [
            {
              readable: true,
              requestedUrl: 'https://en.wikipedia.org/wiki/Bodie_Island_Lighthouse',
              url: 'https://en.wikipedia.org/wiki/Bodie_Island_Lighthouse',
              title: 'Bodie Island Lighthouse - Wikipedia',
              text: 'Bodie Island Lighthouse is 164.4 feet tall.'
            },
            {
              readable: true,
              requestedUrl: 'https://en.wikipedia.org/wiki/Cape_Hatteras_Lighthouse',
              url: 'https://en.wikipedia.org/wiki/Cape_Hatteras_Lighthouse',
              title: 'Cape Hatteras Lighthouse - Wikipedia',
              text: 'Cape Hatteras Lighthouse is 210 feet tall.'
            }
          ]
        });
      }
      if (name === 'click_control') {
        const err = new Error('Control not found');
        err.unitControlKind = 'not-found';
        throw err;
      }
      return '{}';
    }
  }, 'Compare Bodie Island and Cape Hatteras lighthouses on en.wikipedia.org.');

  const allPivotHints = bodies
    .flatMap(b => b.messages || [])
    .map(m => typeof m.content === 'string' ? m.content : '')
    .filter(text => text.includes('Observed in-scope escape URLs not yet visited'));

  for (const hint of allPivotHints) {
    assert.equal(hint.includes('Bodie_Island_Lighthouse'), false, 'Already-read Bodie Island URL must never appear as unvisited escape URL');
    assert.equal(hint.includes('Cape_Hatteras_Lighthouse'), false, 'Already-read Cape Hatteras URL must never appear as unvisited escape URL');
  }
});

test('Fix 3: detectEmpiricalOpportunity skips calculation nudges on browser search/read turns while preserving real math nudges', () => {
  const planningThought = (
    'Let me check the five lighthouses on Wikipedia. Wait, maybe Bodie Island is 164.4 feet (50.1 meters) ' +
    'and focal plane is 160 feet? Actually, Cape Hatteras is 210 feet (64 meters) and 187 feet focal plane, ' +
    'probably with a 7.5 second cycle. Hmm, unsure about Currituck Beach: 162 feet (49 meters), ratio around 0.97. ' +
    'Perhaps 2.5 + 2.5 + 2.5 + 22.5 = 30 seconds? Let me double-check each page on Wikipedia before deciding. '
  ).repeat(6);

  const browserTurnRes = detectEmpiricalOpportunity(planningThought, {
    usedEmpiricalTool: false,
    browserDiscoveryTurn: true
  });
  assert.equal(browserTurnRes.detected, false, 'Browser search/read turns must not trigger calculation nudges');

  const mathTurnRes = detectEmpiricalOpportunity(planningThought, {
    usedEmpiricalTool: false,
    browserDiscoveryTurn: false
  });
  assert.equal(mathTurnRes.detected, true, 'Non-browser speculative math turns must still trigger calculation nudges');
  assert.equal(mathTurnRes.kind, 'calculation');
});
