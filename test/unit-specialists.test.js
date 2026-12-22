'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const fss = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');

const {
  normalizeSpecialistCharters,
  isEphemeralCharter,
  SessionSpecialistTracker,
  normalizeSkillLineage,
  recordSkillFitnessOutcome,
  isSkillUnderperforming
} = require('../unit-specialists');
const { runCollaborators } = require('../collaboration-team');
const { mapKernelCall, KERNEL_TOOLS } = require('../unit-kernel-tools');
const { runUnitAgent } = require('../unit-loop');
const { readCompletion } = require('../stream');
const { RunControl } = require('../run-control');
const { Store } = require('../store');

function sse(events) {
  const chunks = events.map(e => `data: ${JSON.stringify(e)}\n\n`);
  chunks.push('data: [DONE]\n\n');
  return new Response(Readable.toWeb(Readable.from(chunks.map(c => Buffer.from(c, 'utf8')))), {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' }
  });
}

test('normalizeSpecialistCharters validates charters, blocks secrets/duplicates, and matches existing custom Skills', () => {
  const existingSkills = [
    { id: 'builtin-1', name: 'Built-in helper', description: 'Built-in', instructions: 'x', builtin: true },
    { id: 'sk-num', name: 'Numerical Falsifier', description: 'Check modular arithmetic edge cases', instructions: 'Test counterexamples and residue boundaries.', builtin: false }
  ];

  const [matched] = normalizeSpecialistCharters([{
    role: 'Numerical Falsifier',
    job: 'Find counterexamples in modular residue formulas and boundary cases.',
    success_check: 'Produce a failing counterexample or verify boundary coverage.'
  }], existingSkills);

  assert.equal(matched.matchedSkillId, 'sk-num');
  assert.equal(matched.matchedSkillName, 'Numerical Falsifier');
  assert.match(matched.task, /Falsifiable success check:/);

  assert.throws(
    () => normalizeSpecialistCharters([{ role: 'LeakBot', job: 'Use api_key=sk-live1234567890abcdef to authenticate' }]),
    /secret or credential/i
  );

  assert.throws(
    () => normalizeSpecialistCharters([
      { role: 'Verifier', job: 'Check one thing' },
      { role: 'verifier', job: 'Check another thing' }
    ]),
    /Duplicate specialist role/i
  );

  assert.equal(isEphemeralCharter('Dec 19 Ticketmaster $62.01 Helper', 'Check one show tonight'), true);
  assert.equal(isEphemeralCharter('Numerical Falsifier', 'Stress-test algebraic conjectures with exact arithmetic'), false);
});

test('Defender 4-signal Proof Gate dissolves unproven/ephemeral/regressed specialists and distills verified winners', () => {
  const existingSkills = [
    { id: 'sk-css', name: 'Layout Auditor', description: 'Audit responsive flex and grid overflow defects', instructions: 'Inspect viewport clipping and overlap.', builtin: false }
  ];
  const tracker = new SessionSpecialistTracker({ existingSkills });

  tracker.recordSpawn({
    charters: [
      {
        role: 'Boundary Falsifier',
        job: 'Identify modular congruence edge cases where divisor identities fail.',
        successCheck: 'Pinpoint an exact residue class and verify via arithmetic.',
        reuseCandidate: true,
        matchedSkillId: null,
        matchedSkillName: null
      },
      {
        role: 'Layout Auditor',
        job: 'Audit responsive flex and grid overflow defects in interactive panes.',
        successCheck: 'Locate clipped containers without regressions.',
        reuseCandidate: true,
        matchedSkillId: 'sk-css',
        matchedSkillName: 'Layout Auditor'
      },
      {
        role: 'Ignored Philosopher',
        job: 'Reflect broadly on aesthetic elegance and poetic framing.',
        successCheck: '',
        reuseCandidate: true,
        matchedSkillId: null,
        matchedSkillName: null
      },
      {
        role: 'Dec 19 $62.01 Event Helper',
        job: 'Check https://example.com/dec19 tonight',
        successCheck: '',
        reuseCandidate: true,
        matchedSkillId: null,
        matchedSkillName: null
      }
    ],
    results: [
      { label: 'Boundary Falsifier (1)', status: 'completed', output: 'Check residue classes mod 840: test prime modulus 1009 and divisor decomposition for numerator 4/n.', outputTokens: 320, elapsedMs: 1400, reportId: 'rep-1' },
      { label: 'Layout Auditor (2)', status: 'completed', output: 'Flex container overflow clips the sticky footer toolbar when max-height collapses below 240px.', outputTokens: 280, elapsedMs: 1100, reportId: 'rep-2' },
      { label: 'Ignored Philosopher (3)', status: 'completed', output: 'Consider contemplating symmetry, harmony, and metaphysical resonance across millennia.', outputTokens: 500, elapsedMs: 1800, reportId: 'rep-3' },
      { label: 'Dec 19 $62.01 Event Helper (4)', status: 'completed', output: 'Check residue classes mod 840 and sticky footer toolbar for tonight.', outputTokens: 150, elapsedMs: 700, reportId: 'rep-4' }
    ],
    step: 2,
    baseline: { verifiedFacts: 0, evidenceCount: 0, bestVersionCount: 0, verifiedSteps: 0 }
  });

  tracker.recordReportRead('rep-1');
  tracker.recordAdoptionSignal({
    toolName: 'sandbox_run_python',
    text: 'Tested residue classes mod 840 and prime modulus 1009 divisor decomposition successfully.',
    ok: true,
    step: 3
  });
  tracker.recordAdoptionSignal({
    toolName: 'draft_edit',
    text: 'Fixed flex container overflow and sticky footer toolbar max-height clipping.',
    ok: true,
    step: 4
  });

  const clean = tracker.evaluateBallots({
    finalStatus: 'completed',
    verifiedFactsCount: 2,
    evidenceCount: 0,
    bestVersionCount: 1,
    verifiedStepsCount: 0,
    regressed: false,
    honeytokenHits: 0,
    internalProbes: 0,
    verificationDiscrepancies: [],
    finalAnswer: 'Verified residue classes mod 840 and fixed the sticky footer overflow.'
  });

  assert.equal(clean.summary.spawned, 4);
  assert.equal(clean.summary.proposed, 2);
  assert.equal(clean.summary.dissolved, 2);
  const byRole = Object.fromEntries(clean.ballots.map(b => [b.role, b]));
  assert.equal(byRole['Boundary Falsifier'].verdict, 'propose_new');
  assert.equal(byRole['Layout Auditor'].verdict, 'propose_upgrade');
  assert.equal(byRole['Layout Auditor'].matchedSkillId, 'sk-css');
  assert.match(byRole['Boundary Falsifier'].instructions, /Text-only workflow guidance/);
  assert.ok(byRole['Boundary Falsifier'].proofBadges.includes('Adopted'));

  // Regression MUST dissolve all ballots fail-closed
  const regressedEval = tracker.evaluateBallots({
    finalStatus: 'completed',
    verifiedFactsCount: 2,
    regressed: true
  });
  assert.equal(regressedEval.ballots.length, 0);
  assert.equal(regressedEval.dissolved.length, 4);
});

test('delegate kernel tool stays at 9 flat tools, maps spawn_specialists, and runCollaborators supports 1-slot + slotId telemetry', async () => {
  assert.equal(KERNEL_TOOLS.length, 9);
  const mapped = mapKernelCall('delegate', {
    action: 'spawn_specialists',
    specialists: [{ role: 'Edge Tester', job: 'List 3 boundary inputs', success_check: 'At least 1 fails naive code' }],
    context: 'Testing parser function'
  });
  assert.equal(mapped.kind, 'legacy');
  assert.equal(mapped.toolName, 'spawn_specialists');
  assert.equal(mapped.toolArgs.specialists.length, 1);

  const seenBodies = [];
  const results = await runCollaborators({
    assignments: [{ role: 'Edge Tester', task: 'List 3 boundary inputs' }],
    context: 'Testing parser function',
    endpoint: 'http://127.0.0.1:8080/v1',
    model: 'test-model',
    signal: new AbortController().signal,
    thinking: 'none',
    minAssignments: 1,
    slotId: 1,
    fetchFn: async (_url, init) => {
      seenBodies.push(JSON.parse(init.body));
      return sse([
        { choices: [{ delta: { content: 'Boundary 1: empty string; Boundary 2: negative zero; Boundary 3: MAX_SAFE_INTEGER.' }, finish_reason: 'stop' }] },
        { usage: { prompt_tokens: 80, completion_tokens: 24 } }
      ]);
    }
  });
  assert.equal(results.length, 1);
  assert.equal(results[0].status, 'completed');
  assert.equal(results[0].outputTokens, 24);
  assert.equal(seenBodies[0].id_slot, 1);
});

test('runUnitAgent enforces 1-slot specialist cap, emits Defender Proof Gate ballot on verified adoption, and records Skill fitness', async () => {
  let turn = 0;
  const events = [];
  const skillOutcomes = [];
  const control = new RunControl();

  const res = await runUnitAgent({
    endpoint: 'http://127.0.0.1:8080/v1',
    model: 'test-model',
    modelContext: 65536,
    modelOutputLimit: 4096,
    getSlots: () => 1,
    getSkills: () => [{ id: 'sk-existing', name: 'Equation Verifier', description: 'Check equations', instructions: 'Verify algebra.', builtin: false }],
    recordSkillOutcome: async (id, outcome) => { skillOutcomes.push({ id, ...outcome }); },
    control,
    activeSignal: control.signal,
    profileJson: '{}',
    history: [],
    readCompletion,
    event: (type, value) => events.push({ type, value }),
    fetchFn: async () => {
      turn++;
      if (turn === 1) {
        // First try 2 specialists on 1 slot (should be blocked), plus use_skill on an existing skill
        return sse([
          {
            choices: [{
              delta: {
                tool_calls: [
                  { index: 0, id: 'c0', type: 'function', function: { name: 'memory_skill', arguments: JSON.stringify({ action: 'use_skill', id: 'sk-existing' }) } },
                  { index: 1, id: 'c1', type: 'function', function: { name: 'delegate', arguments: JSON.stringify({ action: 'spawn_specialists', specialists: [{ role: 'A', job: 'Task A' }, { role: 'B', job: 'Task B' }], context: 'ctx' }) } }
                ]
              },
              finish_reason: 'tool_calls'
            }]
          },
          { usage: { prompt_tokens: 100, completion_tokens: 40 } }
        ]);
      }
      if (turn === 2) {
        // Spawn 1 focused specialist on 1 slot (allowed)
        return sse([
          {
            choices: [{
              delta: {
                tool_calls: [{
                  index: 0, id: 'c2', type: 'function', function: {
                    name: 'delegate',
                    arguments: JSON.stringify({
                      action: 'spawn_specialists',
                      specialists: [{
                        role: 'Modular Falsifier',
                        job: 'Identify critical harmonic threshold parameters for resonant damping calculations.',
                        success_check: 'Provide exact damping ratio formula verified via calculation.'
                      }],
                      context: 'Evaluating critical harmonic damping ratio for oscillator parameters.'
                    })
                  }
                }]
              },
              finish_reason: 'tool_calls'
            }]
          },
          { usage: { prompt_tokens: 120, completion_tokens: 45 } }
        ]);
      }
      if (turn === 3) {
        // Adopt the specialist's terms in an empirical calculation
        return sse([
          {
            choices: [{
              delta: {
                tool_calls: [{
                  index: 0, id: 'c3', type: 'function', function: {
                    name: 'sandbox',
                    arguments: JSON.stringify({
                      action: 'calculate',
                      steps: [{
                        label: 'Critical harmonic damping threshold ratio',
                        expression: '2 * sqrt(16 * 4)'
                      }]
                    })
                  }
                }]
              },
              finish_reason: 'tool_calls'
            }]
          },
          { usage: { prompt_tokens: 150, completion_tokens: 30 } }
        ]);
      }
      return sse([
        { choices: [{ delta: { content: 'Verified the critical harmonic damping threshold ratio equals 16 using exact calculation.' }, finish_reason: 'stop' }] },
        { usage: { prompt_tokens: 170, completion_tokens: 30 } }
      ]);
    },
    runLegacyTool: async (name) => {
      if (name === 'use_skill') return JSON.stringify({ name: 'Equation Verifier', instructions: 'Verify algebra.' });
      if (name === 'spawn_specialists') {
        return JSON.stringify({
          agents: [{
            label: 'Modular Falsifier (1)',
            status: 'completed',
            reportId: 'rep-harmonic',
            outputTokens: 190,
            elapsedMs: 900,
            output: 'Compute the critical harmonic damping threshold ratio via 2 * sqrt(k * m) to confirm exact resonance stability.'
          }]
        });
      }
      if (name === 'calculate_quantities' || name === 'calculate') {
        return JSON.stringify({
          results: [{ label: 'Critical harmonic damping threshold ratio', expression: '2 * sqrt(16 * 4)', value: 16, formatted: '16' }]
        });
      }
      return JSON.stringify({ ok: true });
    }
  }, 'Check critical harmonic damping ratio');

  assert.match(res.answer, /16/);
  const receipt = events.filter(e => e.type === 'unit-receipt').at(-1)?.value;
  assert.ok(receipt, 'expected unit-receipt event');
  assert.equal(receipt.specialistBallots.length, 1);
  assert.equal(receipt.specialistBallots[0].role, 'Modular Falsifier');
  assert.equal(receipt.specialistBallots[0].verdict, 'propose_new');
  assert.ok(events.some(e => e.type === 'activity' && /running with 1 slot/i.test(String(e.value))));
  assert.equal(skillOutcomes.length, 1);
  assert.equal(skillOutcomes[0].id, 'sk-existing');
  assert.equal(skillOutcomes[0].verifiedWin, true);
  assert.equal(skillOutcomes[0].regressed, false);
});

test('Store persists Skill lineage, updates custom Skills, flags underperforming Skills, and app wiring is intact', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lumen-specialists-'));
  try {
    const s1 = new Store(dir);
    await s1.load();
    const added = await s1.add('skills', {
      name: 'Edge Case Falsifier',
      description: 'Find failing edge cases',
      instructions: 'Test boundary inputs carefully.',
      builtin: false,
      lineage: normalizeSkillLineage({ origin: 'session-specialist', proofSummary: '+1 verified result', uses: 1, verifiedWins: 1, regressions: 0 })
    });
    assert.equal(added.lineage.underperforming, false);

    // Regression immediately flags underperforming
    const afterReg = await s1.recordSkillOutcome(added.id, { verifiedWin: false, regressed: true });
    assert.equal(afterReg.lineage.uses, 2);
    assert.equal(afterReg.lineage.regressions, 1);
    assert.equal(afterReg.lineage.underperforming, true);

    // Reload from disk preserves lineage
    const s2 = new Store(dir);
    await s2.load();
    const reloaded = s2.list().skills.find(x => x.id === added.id);
    assert.equal(reloaded.lineage.origin, 'session-specialist');
    assert.equal(reloaded.lineage.regressions, 1);
    assert.equal(reloaded.lineage.underperforming, true);

    // 0-for-3 without regression also flags underperforming
    let lin = null;
    lin = recordSkillFitnessOutcome(lin, { verifiedWin: false });
    lin = recordSkillFitnessOutcome(lin, { verifiedWin: false });
    assert.equal(isSkillUnderperforming(lin), false);
    lin = recordSkillFitnessOutcome(lin, { verifiedWin: false });
    assert.equal(isSkillUnderperforming(lin), true);

    // updateSkill works and rejects secrets
    await s2.updateSkill(added.id, { name: 'Edge Case Falsifier v2', description: 'Updated', instructions: 'Check bounds.' });
    assert.equal(s2.list().skills.find(x => x.id === added.id).name, 'Edge Case Falsifier v2');
    await assert.rejects(
      () => s2.updateSkill(added.id, { name: 'Bad', description: 'Bad', instructions: 'Use api_key=sk-live1234567890abcdef' }),
      /secret or credential/i
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }

  const read = f => fss.readFileSync(path.join(__dirname, '..', f), 'utf8');
  assert.match(read('main.js'), /ipcMain\.handle\('vote-specialist'/);
  assert.match(read('main.js'), /ipcMain\.handle\('update-skill'/);
  assert.match(read('preload.js'), /voteSpecialist:/);
  assert.match(read('preload.js'), /updateSkill:/);
  assert.match(read('renderer.js'), /Save a skill from this task/);
  assert.match(read('renderer.js'), /window\.fieldwork\.voteSpecialist/);
  assert.match(read('style.css'), /\.unit-specialist-ballot/);
});
