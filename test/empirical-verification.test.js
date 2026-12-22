const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const { reasoningLoop, measureReasoningInfoGain, detectEmpiricalOpportunity, EMPIRICAL_TOOLS } = require('../reasoning-loop');
const { PipHabitat } = require('../unit-pip-habitat');
const { buildUnitSystemPrompt } = require('../system-prompt');
const { runUnitAgent } = require('../unit-loop');
const { RunControl } = require('../run-control');

test('detectEmpiricalOpportunity distinguishes calculation, preview_test, and code_experiment while ignoring short or empirical turns', () => {
  const calcSpeculation = (
    'Wait, maybe the compound interest formula gives 42.5 * 1.07 = 45.475, or actually perhaps we need to recalculate the ratio and total margin in percent. ' +
    'Hmm, not sure if the velocity equation in meters per second matches 9.81 * 4.2 = 41.202, let me double-check the units and average energy in joules. '
  ).repeat(12);

  const calc = detectEmpiricalOpportunity(calcSpeculation, { usedEmpiricalTool: false });
  assert.equal(calc.detected, true);
  assert.equal(calc.kind, 'calculation');
  assert.ok(calc.recommendation.includes('sandbox(action="calculate"'));
  assert.ok(calc.severity > 0.2);

  // Never flags when the model already invoked an empirical tool
  const alreadyEmpirical = detectEmpiricalOpportunity(calcSpeculation, { usedEmpiricalTool: true });
  assert.equal(alreadyEmpirical.detected, false);

  // Preview speculation when preview is open recommends verify_preview
  const previewSpeculation = (
    'Wait, maybe the canvas collision hitbox is slightly off in the WebGL preview render loop, or perhaps the key press handler is causing a console error or layout overflow. ' +
    'Actually, hmm, not sure whether the shader and animation frame rate update the HUD button state properly when clicked. '
  ).repeat(12);
  const prev = detectEmpiricalOpportunity(previewSpeculation, { previewOpen: true, usedEmpiricalTool: false });
  assert.equal(prev.detected, true);
  assert.equal(prev.kind, 'preview_test');
  assert.ok(prev.recommendation.includes('verify_preview'));

  // Code/data speculation recommends small isolated Python experiment
  const codeSpeculation = (
    'Wait, maybe this regex pattern fails on an edge case while parsing the CSV dataset into JSON, or actually perhaps the sorting algorithm has an off-by-one bug in the filter loop. ' +
    'Hmm, not sure if the transform function handles empty schema fields cleanly; let me think through another test case. '
  ).repeat(12);
  const code = detectEmpiricalOpportunity(codeSpeculation, { usedEmpiricalTool: false });
  assert.equal(code.detected, true);
  assert.equal(code.kind, 'code_experiment');
  assert.ok(code.recommendation.includes('sandbox(action="run_python"'));

  // Short reasoning is never flagged
  assert.equal(detectEmpiricalOpportunity('Maybe 2 + 2 = 4? Let me check.', {}).detected, false);
  assert.equal(EMPIRICAL_TOOLS.has('calculate_quantities'), true);
  assert.equal(EMPIRICAL_TOOLS.has('sandbox_run_python'), true);
  assert.equal(EMPIRICAL_TOOLS.has('preview_evaluate'), true);
});

test('Defender recommends empirical verification quietly in Protector mode without waking alarms, interrupting productive work, or nagging', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lumen-empirical-pip-'));
  try {
    const pip = new PipHabitat(dir, { mode: 'protector' });
    pip.beginEpisode('emp-ep-1');

    const calmTelemetry = {
      step: 1, maxSteps: 12, contextPct: 12, kvReusePct: 90, tokPerSec: 35,
      lastActionFailed: false, consecutiveFailures: 0, repeatRatio: 0,
      verifiedMomentum: 0.5, noEffectSteps: 0, freshTraps: 0, totalTraps: 0,
      verificationBlocked: false, slots: 1, turnsSinceViewPage: 0, userPulse: 0,
      libraryConfidence: 0.5, polishDepth: 0
    };

    const lowSevOpp = {
      detected: true,
      kind: 'calculation',
      severity: 0.30,
      fromReasoningLoop: false,
      recommendation: 'Use sandbox(action="calculate") to verify numbers.'
    };

    // Productive turn + low severity must NOT be interrupted
    const prodStep = pip.stepTurn(calmTelemetry, {
      empiricalOpportunity: lowSevOpp,
      productiveTurn: true
    });
    assert.equal(prodStep.awake, false);
    assert.equal(prodStep.directive, null);

    // Non-productive speculative turn -> quiet non-interruptive empirical advisory (still Silent Watch, no pause/effort spike)
    const specStep = pip.stepTurn({ ...calmTelemetry, step: 2 }, {
      empiricalOpportunity: lowSevOpp,
      productiveTurn: false
    });
    assert.equal(specStep.awake, false, 'should not wake emergency Protector alarms');
    assert.ok(specStep.directive, 'should emit quiet empirical directive');
    assert.equal(specStep.directive.quietEmpirical, true);
    assert.equal(specStep.directive.pauseForUser, false);
    assert.equal(specStep.directive.effort, null);
    assert.ok(specStep.directive.empiricalNudge.includes('sandbox(action="calculate")'));

    // Cooldown prevents nagging on immediate next step
    const cooldownStep = pip.stepTurn({ ...calmTelemetry, step: 3 }, {
      empiricalOpportunity: { ...lowSevOpp, severity: 0.65 },
      productiveTurn: false
    });
    assert.equal(cooldownStep.directive, null, 'cooldown should prevent back-to-back empirical nudges');

    pip.recordActuatorEvent({ kind: 'empirical_nudge', label: 'Empirical Check', detail: 'Recommended calculation' });
    const snap = pip.snapshot();
    assert.equal(snap.actuators.episodeCounts.empiricalNudge, 1);
    assert.equal(snap.empiricalCue.kind, 'calculation');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('runUnitAgent + Defender steers speculative calculation toward sandbox(action="calculate") without aborting or pausing, and prompt encourages experiments', async () => {
  const prompt = buildUnitSystemPrompt('{}', { level: 'L1-lean', meterHint: true });
  assert.ok(prompt.includes('Experiments over speculation'));
  assert.ok(prompt.includes('sandbox(action="calculate")'));
  assert.ok(prompt.includes('verify_preview'));

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lumen-empirical-loop-'));
  try {
    const pip = new PipHabitat(dir, { mode: 'protector' });
    const seenRequests = [];
    const activities = [];
    let callNum = 0;

    const longCalcThought = (
      'Wait, maybe the total compound energy in joules is 1500 * 1.12 = 1680, or actually perhaps we should recalculate the ratio and percent margin. ' +
      'Hmm, not sure if the velocity formula 0.5 * 42 * 18 * 18 = 6804 matches the average units in meters; let me double-check the equation again. '
    ).repeat(14);

    const turns = [
      {
        reasoning: longCalcThought,
        tool_calls: [{
          id: 'call_1',
          type: 'function',
          function: { name: 'sandbox', arguments: JSON.stringify({ action: 'list' }) }
        }],
        finishReason: 'tool_calls'
      },
      {
        reasoning: 'Using sandbox calculate now to verify.',
        tool_calls: [{
          id: 'call_2',
          type: 'function',
          function: {
            name: 'sandbox',
            arguments: JSON.stringify({ action: 'calculate', steps: [{ label: 'KE', expression: '0.5 * 42 * 18 * 18' }] })
          }
        }],
        finishReason: 'tool_calls'
      },
      {
        content: 'Verified kinetic energy is 6,804 J.',
        reasoning: 'Done.',
        finishReason: 'stop'
      }
    ];

    const control = new RunControl();
    const fetchFn = async (_url, opts) => {
      const body = JSON.parse(opts.body);
      seenRequests.push(body);
      return { ok: true, status: 200, body: null, text: async () => '' };
    };
    const readCompletion = async () => {
      const t = turns[Math.min(callNum++, turns.length - 1)];
      return {
        content: t.content || '',
        ...(t.tool_calls ? { tool_calls: t.tool_calls } : {}),
        reasoning_content: t.reasoning || '',
        finish_reason: t.finishReason || 'stop',
        usage: { prompt_tokens: 400, completion_tokens: 60 }
      };
    };

    const result = await runUnitAgent({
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
      fetchFn,
      readCompletion,
      event: (type, val) => { if (type === 'activity') activities.push(String(val)); },
      runLegacyTool: async (name) => {
        if (name === 'sandbox_list') return JSON.stringify({ files: [] });
        if (name === 'calculate_quantities') return JSON.stringify({ ok: true, results: [{ label: 'KE', value: 6804 }] });
        return JSON.stringify({ ok: true });
      }
    }, 'Calculate the exact kinetic energy and verify the units.');

    assert.equal(callNum, 3);
    assert.ok(result.answer.includes('6,804'));
    // Turn 2 request must contain Defender's non-interruptive empirical verification recommendation
    const turn2Msgs = seenRequests[1].messages.map(m => typeof m.content === 'string' ? m.content : '').join('\n');
    assert.ok(turn2Msgs.includes('Defender empirical cue (calculation)'), 'Defender should inject empirical calculation recommendation');
    assert.ok(turn2Msgs.includes('sandbox(action="calculate"'));
    assert.ok(activities.some(a => a.includes('Defender recommended an empirical check (calculation)')));
    // Turn 3 must NOT add a second nudge since Turn 2 ran an empirical tool
    const cueCount = seenRequests[2].messages.filter(m => String(m.content || '').includes('Defender empirical cue')).length;
    assert.equal(cueCount, 1, 'Defender must not re-nudge once an empirical check ran');
    const empActivities = activities.filter(a => a.includes('Defender recommended an empirical check'));
    assert.equal(empActivities.length, 1);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Defender 3-rung empirical compliance loop escalates Rung 1 -> Rung 2 clamp -> Rung 3 BREAK_LOOP_PIVOT and resets instantly on empirical tool or verified progress', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lumen-empirical-compliance-'));
  try {
    const pip = new PipHabitat(dir, { mode: 'protector' });
    pip.beginEpisode('emp-comp-1');

    const calmTelemetry = {
      step: 1, maxSteps: 12, contextPct: 14, kvReusePct: 88, tokPerSec: 34,
      lastActionFailed: false, consecutiveFailures: 0, repeatRatio: 0,
      verifiedMomentum: 0.4, noEffectSteps: 0, freshTraps: 0, totalTraps: 0,
      verificationBlocked: false, slots: 1, turnsSinceViewPage: 0, userPulse: 0,
      libraryConfidence: 0.5, polishDepth: 0
    };
    const opp = {
      detected: true,
      kind: 'calculation',
      severity: 0.52,
      fromReasoningLoop: false,
      recommendation: 'Use sandbox(action="calculate") to verify numbers.'
    };

    // Rung 1: quiet cue + arms watch
    const r1 = pip.stepTurn({ ...calmTelemetry, step: 1 }, {
      empiricalOpportunity: opp,
      productiveTurn: false
    });
    assert.equal(r1.directive.empiricalEscalationLevel, 1);
    assert.equal(r1.directive.quietEmpirical, true);
    assert.equal(r1.directive.reasoningBudgetCap, null);
    assert.equal(r1.directive.effort, null);
    assert.equal(pip.snapshot().empiricalCompliance.watchActive, true);

    // Rung 2: model verbally acknowledged but ran no empirical tool / verified progress and kept speculating
    const r2 = pip.stepTurn({ ...calmTelemetry, step: 2 }, {
      empiricalOpportunity: opp,
      productiveTurn: false,
      empiricalComplianceChecked: true,
      usedEmpiricalTool: false,
      verifiedProgress: false
    });
    assert.equal(r2.directive.empiricalEscalationLevel, 2);
    assert.equal(r2.directive.quietEmpirical, false);
    assert.equal(r2.directive.reasoningBudgetCap, 640);
    assert.equal(r2.directive.effort, 'low');
    assert.equal(r2.directive.circuitPivot, false);
    assert.ok(r2.directive.empiricalNudge.includes('rung 2'));

    // Rung 3: ignored a second time -> hands off cleanly to existing BREAK_LOOP_PIVOT
    const r3 = pip.stepTurn({ ...calmTelemetry, step: 3 }, {
      empiricalOpportunity: opp,
      productiveTurn: false,
      empiricalComplianceChecked: true,
      usedEmpiricalTool: false,
      verifiedProgress: false
    });
    assert.equal(r3.actionName, 'BREAK_LOOP_PIVOT');
    assert.equal(r3.directive.empiricalEscalationLevel, 3);
    assert.equal(r3.directive.circuitPivot, true);
    assert.equal(r3.directive.reasoningBudgetCap, 512);
    assert.equal(r3.directive.effort, 'low');
    assert.ok(r3.directive.empiricalNudge.includes('BREAK_LOOP_PIVOT'));

    // Instant reset test: Rung 1 -> Rung 2 -> empirical tool restores normal operation immediately
    pip.beginEpisode('emp-comp-2');
    pip.stepTurn({ ...calmTelemetry, step: 1 }, { empiricalOpportunity: opp, productiveTurn: false });
    const clamped = pip.stepTurn({ ...calmTelemetry, step: 2 }, {
      empiricalOpportunity: opp,
      productiveTurn: false,
      empiricalComplianceChecked: true,
      usedEmpiricalTool: false,
      verifiedProgress: false
    });
    assert.equal(clamped.directive.reasoningBudgetCap, 640);
    const obs = pip.observeOutcome({ ...calmTelemetry, step: 3 }, {
      usedEmpiricalTool: true,
      verifiedProgress: true,
      actionFailed: false
    });
    assert.equal(obs.empiricalRestored, true);
    const snap = pip.snapshot();
    assert.equal(snap.empiricalCompliance.watchActive, false);
    assert.equal(snap.empiricalCompliance.ignoreStreak, 0);
    assert.equal(snap.empiricalCompliance.escalationLevel, 0);
    assert.equal(snap.empiricalCompliance.restored, true);

    // Next normal turn has zero clamp
    const restoredStep = pip.stepTurn({ ...calmTelemetry, step: 3 }, {
      empiricalOpportunity: null,
      productiveTurn: true,
      usedEmpiricalTool: true,
      verifiedProgress: true
    });
    assert.equal(restoredStep.directive, null);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('runUnitAgent escalates verbal-only empirical compliance to temporary reasoning clamp and BREAK_LOOP_PIVOT, then restores normal reasoning after calculate', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lumen-empirical-e2e-'));
  try {
    const pip = new PipHabitat(dir, { mode: 'protector' });
    const seenRequests = [];
    const activities = [];
    let callNum = 0;

    const longCalcThought = (
      'Wait, maybe the total compound energy in joules is 1500 * 1.12 = 1680, or actually perhaps we should recalculate the ratio and percent margin. ' +
      'Hmm, not sure if the velocity formula 0.5 * 42 * 18 * 18 = 6804 matches the average units in meters; let me double-check the equation again. '
    ).repeat(14);

    const turns = [
      // Turn 1: initial prolonged speculation + non-empirical sandbox_list -> triggers Rung 1 on Turn 2
      {
        reasoning: longCalcThought,
        tool_calls: [{
          id: 'call_1',
          type: 'function',
          function: { name: 'sandbox', arguments: JSON.stringify({ action: 'list' }) }
        }],
        finishReason: 'tool_calls'
      },
      // Turn 2: verbal-only agreement ("Good point, I will calculate") but continues speculating + non-empirical sandbox_list -> triggers Rung 2 clamp on Turn 3
      {
        content: 'Good point, I will run the calculation right after checking files.',
        reasoning: 'Yes, I should use calculate. ' + longCalcThought,
        tool_calls: [{
          id: 'call_2',
          type: 'function',
          function: { name: 'sandbox', arguments: JSON.stringify({ action: 'list' }) }
        }],
        finishReason: 'tool_calls'
      },
      // Turn 3: still verbal-only + speculating -> triggers Rung 3 BREAK_LOOP_PIVOT on Turn 4
      {
        content: 'Sure, calculating next.',
        reasoning: 'Right, I will calculate next. ' + longCalcThought,
        tool_calls: [{
          id: 'call_3',
          type: 'function',
          function: { name: 'sandbox', arguments: JSON.stringify({ action: 'list' }) }
        }],
        finishReason: 'tool_calls'
      },
      // Turn 4: obeys with actual empirical tool sandbox(action="calculate") -> instant restore on Turn 5
      {
        reasoning: 'Running sandbox calculate now.',
        tool_calls: [{
          id: 'call_4',
          type: 'function',
          function: {
            name: 'sandbox',
            arguments: JSON.stringify({ action: 'calculate', steps: [{ label: 'KE', expression: '0.5 * 42 * 18 * 18' }] })
          }
        }],
        finishReason: 'tool_calls'
      },
      // Turn 5: clean final answer with restored normal reasoning budget
      {
        content: 'Verified kinetic energy is 6,804 J.',
        reasoning: 'Done.',
        finishReason: 'stop'
      }
    ];

    const control = new RunControl();
    const fetchFn = async (_url, opts) => {
      seenRequests.push(JSON.parse(opts.body));
      return { ok: true, status: 200, body: null, text: async () => '' };
    };
    const readCompletion = async () => {
      const t = turns[Math.min(callNum++, turns.length - 1)];
      return {
        content: t.content || '',
        ...(t.tool_calls ? { tool_calls: t.tool_calls } : {}),
        reasoning_content: t.reasoning || '',
        finish_reason: t.finishReason || 'stop',
        usage: { prompt_tokens: 450, completion_tokens: 60 }
      };
    };

    const result = await runUnitAgent({
      endpoint: 'http://127.0.0.1:8081/v1',
      model: 'Qwen4-35B-A3B-Q6_K',
      modelContext: 65536,
      modelOutputLimit: 8192,
      maxSteps: 10,
      control,
      activeSignal: control.signal,
      profileJson: '{}',
      history: [],
      pipHabitat: pip,
      getSettings: () => ({ thinking: 'medium', reasoningBudget: 0 }),
      getLiveMetrics: async () => ({ slots: 1 }),
      getSlots: () => 1,
      fetchFn,
      readCompletion,
      event: (type, val) => { if (type === 'activity') activities.push(String(val)); },
      runLegacyTool: async (name) => {
        if (name === 'sandbox_list') return JSON.stringify({ files: [] });
        if (name === 'calculate_quantities') return JSON.stringify({ ok: true, results: [{ label: 'KE', value: 6804 }] });
        return JSON.stringify({ ok: true });
      }
    }, 'Verify the exact kinetic energy and units.');

    assert.equal(callNum, 5);
    assert.ok(result.answer.includes('6,804'));

    // Turn 2: Rung 1 quiet cue, NO reasoning_budget_tokens clamp
    const t2Text = seenRequests[1].messages.map(m => typeof m.content === 'string' ? m.content : '').join('\n');
    assert.ok(t2Text.includes('Defender empirical cue (calculation)'));
    assert.equal(seenRequests[1].reasoning_budget_tokens, undefined, 'Rung 1 must stay quiet without clamping reasoning');

    // Turn 3: Rung 2 temporary reasoning-budget clamp after verbal-only compliance
    const t3Text = seenRequests[2].messages.map(m => typeof m.content === 'string' ? m.content : '').join('\n');
    assert.ok(t3Text.includes('Defender empirical compliance (rung 2'));
    assert.equal(seenRequests[2].reasoning_budget_tokens, 640, 'Rung 2 must temporarily clamp reasoning_budget_tokens to 640');

    // Turn 4: Rung 3 BREAK_LOOP_PIVOT handoff
    const t4Text = seenRequests[3].messages.map(m => typeof m.content === 'string' ? m.content : '').join('\n');
    assert.ok(t4Text.includes('Defender empirical compliance (rung 3 — BREAK_LOOP_PIVOT)'));
    assert.equal(seenRequests[3].reasoning_budget_tokens, 512, 'Rung 3 must clamp reasoning_budget_tokens to 512');

    // Turn 5: instant restoration after empirical calculate ran on Turn 4
    assert.equal(seenRequests[4].reasoning_budget_tokens, undefined, 'Normal unconstrained reasoning must restore immediately after calculate');
    assert.ok(activities.some(a => a.includes('temporarily capped reasoning')));
    assert.ok(activities.some(a => a.includes('escalated repeated ignored empirical checks')));
    assert.ok(activities.some(a => a.includes('restored normal reasoning')));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Information Gain Monitor catches circular option indecisiveness without false-triggering on long high-novelty engineering builds or calm edit plans', () => {
  // 1. Circular aesthetic indecisiveness (C64 1982 brown palette churning)
  const paletteChurn = (
    'Let me verify the classic C64 VIC-II color palette for brown and light red. ' +
    'Wait, is brown #574200 or #675200? Hmm, Pepto lists #574200, or maybe Colodore uses #675200? ' +
    'Actually, what about #6F4F25? Wait no, #6F4F25 is orange, or maybe brown is #433900? ' +
    'Hmm, on second thought, VICE uses #574200 or #675200? And light red is #9F4E44 or #A05744? ' +
    'Wait, actually let me recheck whether color 9 is #574200 or #675200 or #433900? '
  ).repeat(16);

  const igCircular = measureReasoningInfoGain(paletteChurn);
  assert.equal(igCircular.circular, true, 'should detect circular option churn');
  assert.equal(igCircular.abortWorthy, true, 'should be abort-worthy mid-stream');
  assert.ok(igCircular.tailNovelty < 0.27);
  assert.ok(igCircular.optionChurn >= 4);
  assert.equal(reasoningLoop(paletteChurn), true);

  const deadlock = detectEmpiricalOpportunity(paletteChurn, { usedEmpiricalTool: false, allowWeb: true });
  assert.equal(deadlock.detected, true);
  assert.equal(deadlock.kind, 'decision_deadlock');
  assert.ok(deadlock.recommendation.includes('documented default'));

  // 2. Productive high-novelty complex build with 30+ casual hesitation words must NOT abort
  const subsystems = [
    'gravity', 'aerodynamics', 'buoyancy', 'collisions', 'spatialHash', 'quadtree', 'particles', 'emitters',
    'synthesizer', 'oscillator', 'envelopes', 'reverb', 'sequencer', 'spritesheet', 'keyframes', 'tweening',
    'cameraRig', 'projection', 'frustum', 'lighting', 'shadowMap', 'bloomPass', 'scoreboard', 'leaderboard',
    'checkpoint', 'replayBuffer', 'inputQueue', 'gamepad', 'touchPad', 'localization', 'telemetry', 'profiler'
  ];
  const productiveBuild = Array.from({ length: 42 }, (_, i) => {
    const sub = subsystems[i % subsystems.length];
    return `Module_${i} designs ${sub}_${i * 13} using buffer_${i * 7} and vector_${i * 19} with threshold_${100 + i * 37}. ` +
      `Actually, wait, we can also wire channel_${i * 11} into pipeline_${i * 23} and shader_${i * 29} cleanly. ` +
      `Maybe register handler_${i * 31} for telemetry_${i * 41} and persist snapshot_${i * 43} into slot_${i * 47}.`;
  }).join('\n');

  assert.ok(productiveBuild.length > 9500);
  const igBuild = measureReasoningInfoGain(productiveBuild, { highEffort: true });
  assert.ok(igBuild.tailNovelty >= 0.30, `expected high novelty on productive build, got ${igBuild.tailNovelty}`);
  assert.equal(igBuild.circular, false);
  assert.equal(igBuild.abortWorthy, false);
  assert.equal(reasoningLoop(productiveBuild, { highEffort: true }), false, 'high-novelty complex build must never be falsely aborted');

  // 3. Calm structured edit plan with low tail novelty but near-zero reversals must NOT abort
  const calmPlan = (
    'Architecture overview: initialize canvas renderer, audio synthesizer, physics integrator, sprite atlas, and input state machine cleanly. '
  ) + Array.from({ length: 30 }, (_, i) => (
    `Edit ${i + 1}: update renderer canvas state machine and physics integrator step with clean guard check.`
  )).join('\n');
  const igCalm = measureReasoningInfoGain(calmPlan);
  assert.equal(igCalm.abortWorthy, false, 'calm non-oscillating edit plan must never abort');
});

test('runUnitAgent + Defender routes circular decision_deadlock through Rung 1 -> Rung 2 clamp and restores immediately on concrete state gain', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lumen-infogain-e2e-'));
  try {
    const pip = new PipHabitat(dir, { mode: 'protector' });
    const seenRequests = [];
    const activities = [];
    let callNum = 0;

    const brownCrisis = (
      'Wait, what exact shade of brown did the 1982 Commodore 64 VIC-II palette use? ' +
      'Maybe #574200, or actually #675200? Hmm, Pepto says #574200? Or #433900? ' +
      'Actually, on second thought, Colodore uses #675200 or #574200? And light red #9F4E44 or #A05744? ' +
      'Hmm, not sure whether #574200 or #675200 looks more authentic on a CRT monitor. '
    ).repeat(15);

    const turns = [
      // Turn 1: circular palette crisis + non-state-changing sandbox_list -> triggers Rung 1 quiet info-gain cue on Turn 2
      {
        reasoning: brownCrisis,
        tool_calls: [{
          id: 'call_1',
          type: 'function',
          function: { name: 'sandbox', arguments: JSON.stringify({ action: 'list' }) }
        }],
        finishReason: 'tool_calls'
      },
      // Turn 2: keeps circling with identical sandbox_list (zero state gain) -> triggers Rung 2 640-token clamp on Turn 3
      {
        content: 'Good point, still weighing the palette.',
        reasoning: brownCrisis,
        tool_calls: [{
          id: 'call_2',
          type: 'function',
          function: { name: 'sandbox', arguments: JSON.stringify({ action: 'list' }) }
        }],
        finishReason: 'tool_calls'
      },
      // Turn 3: commits to a documented default and writes the file (concrete state gain) -> restores normal reasoning on Turn 4
      {
        reasoning: 'Committing to Colodore brown #574200 and writing the palette config now.',
        tool_calls: [{
          id: 'call_3',
          type: 'function',
          function: { name: 'sandbox', arguments: JSON.stringify({ action: 'write', path: 'palette.json', content: '{"brown":"#574200"}' }) }
        }],
        finishReason: 'tool_calls'
      },
      // Turn 4: clean final response with unconstrained reasoning restored
      {
        content: 'Committed to documented Colodore brown #574200 and saved palette.json.',
        reasoning: 'Done.',
        finishReason: 'stop'
      }
    ];

    const control = new RunControl();
    const fetchFn = async (_url, opts) => {
      seenRequests.push(JSON.parse(opts.body));
      return { ok: true, status: 200, body: null, text: async () => '' };
    };
    const readCompletion = async () => {
      const t = turns[Math.min(callNum++, turns.length - 1)];
      return {
        content: t.content || '',
        ...(t.tool_calls ? { tool_calls: t.tool_calls } : {}),
        reasoning_content: t.reasoning || '',
        finish_reason: t.finishReason || 'stop',
        usage: { prompt_tokens: 420, completion_tokens: 55 }
      };
    };

    const result = await runUnitAgent({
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
      getSettings: () => ({ thinking: 'medium', reasoningBudget: 0 }),
      getLiveMetrics: async () => ({ slots: 1 }),
      getSlots: () => 1,
      fetchFn,
      readCompletion,
      event: (type, val) => { if (type === 'activity') activities.push(String(val)); },
      runLegacyTool: async (name) => {
        if (name === 'sandbox_list') return JSON.stringify({ files: [] });
        if (name === 'sandbox_write') return JSON.stringify({ ok: true, path: 'palette.json' });
        return JSON.stringify({ ok: true });
      }
    }, 'Without opening any websites, pick a C64 palette and save palette.json.');

    assert.equal(callNum, 4);
    assert.ok(result.answer.includes('#574200'));

    // Turn 2: Rung 1 quiet information-gain cue, NO reasoning budget clamp
    const t2Text = seenRequests[1].messages.map(m => typeof m.content === 'string' ? m.content : '').join('\n');
    assert.ok(t2Text.includes('Defender information-gain cue (decision deadlock)'));
    assert.equal(seenRequests[1].reasoning_budget_tokens, undefined);

    // Turn 3: Rung 2 temporary 640-token clamp after zero state gain
    const t3Text = seenRequests[2].messages.map(m => typeof m.content === 'string' ? m.content : '').join('\n');
    assert.ok(t3Text.includes('Defender information-gain compliance (rung 2, decision deadlock)'));
    assert.equal(seenRequests[2].reasoning_budget_tokens, 640);

    // Turn 4: concrete sandbox_write state gain restores normal reasoning immediately
    assert.equal(seenRequests[3].reasoning_budget_tokens, undefined);
    assert.ok(activities.some(a => a.includes('circular reasoning with low information gain')));
    assert.ok(activities.some(a => a.includes('temporarily capped reasoning (640 tokens) after continued circular reasoning')));
    assert.ok(pip.snapshot().infoGain !== null);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
