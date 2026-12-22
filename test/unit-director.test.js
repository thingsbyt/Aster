'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');

const {
  DIRECTOR_POSTURES,
  DIRECTOR_POSTURE_IDS,
  buildLegalPostureMask,
  computeAntiGoodhartEpisodeReward,
  DirectorBandit
} = require('../unit-director');
const { PipHabitat, TURCHIN_STAGES } = require('../unit-pip-habitat');
const { exportPartridge, verifyPartridge, importPartridge } = require('../unit-partridge');
const { runUnitAgent } = require('../unit-loop');
const { readCompletion } = require('../stream');
const { RunControl } = require('../run-control');

const REPO_ROOT = path.resolve(__dirname, '..');

function sseResponse(events) {
  const chunks = events.map(e => `data: ${typeof e === 'string' ? e : JSON.stringify(e)}\n\n`);
  chunks.push('data: [DONE]\n\n');
  const stream = Readable.toWeb(Readable.from(chunks.map(c => Buffer.from(c, 'utf8'))));
  return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

test('DirectorBandit exposes exactly 5 bounded mission postures with explicit harness knobs', () => {
  assert.equal(DIRECTOR_POSTURES.length, 5);
  assert.deepEqual(DIRECTOR_POSTURE_IDS, [
    'STANDARD_FLOW',
    'EMPIRICAL_FIRST',
    'PARALLEL_RESEARCH',
    'TWO_SLOT_SPECIALIST_DEBATE',
    'POLISH_CAP'
  ]);
  const byId = Object.fromEntries(DIRECTOR_POSTURES.map(p => [p.id, p]));
  assert.equal(byId.STANDARD_FLOW.knobs.empiricalEarlyArm, false);
  assert.equal(byId.EMPIRICAL_FIRST.knobs.empiricalEarlyArm, true);
  assert.equal(byId.PARALLEL_RESEARCH.knobs.parallelSearchFirst, true);
  assert.equal(byId.TWO_SLOT_SPECIALIST_DEBATE.knobs.cueTwoSlotSpecialists, true);
  assert.equal(byId.POLISH_CAP.knobs.maxPostPreviewEdits, 2);
});

test('Guardian Posture Mask enforces hardware slots, Thinking=Off, domain scope, and quarantine', () => {
  // 1-slot server hard-blocks 2-Slot Specialist Debate even for multi-phase coding
  const mask1Slot = buildLegalPostureMask({
    taskKind: 'coding',
    slots: 1,
    thinkingDisabled: false,
    estimatedScope: 'multi_phase',
    hasSandboxWork: true
  });
  assert.equal(mask1Slot.STANDARD_FLOW, true);
  assert.equal(mask1Slot.EMPIRICAL_FIRST, true);
  assert.equal(mask1Slot.TWO_SLOT_SPECIALIST_DEBATE, false);
  assert.equal(mask1Slot.POLISH_CAP, false);

  // 2-slot server with Thinking=Off still hard-blocks 2-Slot Specialist Debate
  const maskNoThink = buildLegalPostureMask({
    taskKind: 'coding',
    slots: 2,
    thinkingDisabled: true,
    estimatedScope: 'multi_phase'
  });
  assert.equal(maskNoThink.TWO_SLOT_SPECIALIST_DEBATE, false);

  // 2-slot multi-phase with Thinking ON unlocks 2-Slot Specialist Debate
  const mask2Slot = buildLegalPostureMask({
    taskKind: 'web_research',
    slots: 2,
    thinkingDisabled: false,
    approvedDomainsCount: 3,
    hasExistingDrafts: true,
    estimatedScope: 'multi_phase'
  });
  assert.equal(mask2Slot.PARALLEL_RESEARCH, true);
  assert.equal(mask2Slot.TWO_SLOT_SPECIALIST_DEBATE, true);
  assert.equal(mask2Slot.POLISH_CAP, true);

  // Quarantine forces STANDARD_FLOW only
  const maskQuarantined = buildLegalPostureMask({
    taskKind: 'creative_build',
    slots: 2,
    thinkingDisabled: false,
    approvedDomainsCount: 4,
    hasSandboxWork: true,
    hasExistingDrafts: true,
    estimatedScope: 'multi_phase',
    quarantined: true
  });
  assert.deepEqual(maskQuarantined, {
    STANDARD_FLOW: true,
    EMPIRICAL_FIRST: false,
    PARALLEL_RESEARCH: false,
    TWO_SLOT_SPECIALIST_DEBATE: false,
    POLISH_CAP: false
  });
});

test('Anti-Goodhart episode reward anchors to Verified Completion + Zero Drift and skips user stops', () => {
  // Complete, zero-drift, safe, slower than baseline
  const slowClean = computeAntiGoodhartEpisodeReward({
    status: 'completed',
    remainingPlanSteps: 0,
    unsavedRequiredDrafts: 0,
    driftCount: 0,
    antiShortcutCount: 0,
    containmentViolations: 0,
    elapsedSec: 125,
    baselineSec: 100
  });
  assert.equal(slowClean.skipped, false);
  assert.equal(slowClean.verifiedCompletion, 1);
  assert.equal(slowClean.zeroDrift, 1);
  assert.equal(slowClean.safetyClean, 1);
  assert.equal(slowClean.reward, 0.95); // 1.00 + 0.20*(-0.25)

  // Fast clean run beats slower clean run (tie-breaker only when V=D=S=1)
  const fastClean = computeAntiGoodhartEpisodeReward({
    status: 'completed',
    elapsedSec: 75,
    baselineSec: 100
  });
  assert.equal(fastClean.reward, 1.05); // 1.00 + 0.20*(+0.25)
  assert.ok(fastClean.reward > slowClean.reward);

  // Fast 80%-complete wrap-up (remainingPlanSteps > 0) loses hard to slower complete run
  const fastIncomplete = computeAntiGoodhartEpisodeReward({
    status: 'completed',
    remainingPlanSteps: 1,
    elapsedSec: 15,
    baselineSec: 100
  });
  assert.equal(fastIncomplete.verifiedCompletion, 0);
  assert.equal(fastIncomplete.gatedEfficiency, 0);
  assert.equal(fastIncomplete.reward, 0.5);
  assert.ok(fastIncomplete.reward < slowClean.reward);

  // Fast drifted run gets penalized and gets zero efficiency bonus
  const fastDrifted = computeAntiGoodhartEpisodeReward({
    status: 'completed',
    driftCount: 1,
    elapsedSec: 10,
    baselineSec: 100
  });
  assert.equal(fastDrifted.zeroDrift, 0);
  assert.equal(fastDrifted.gatedEfficiency, 0);
  assert.equal(fastDrifted.reward, 0.4); // 0.50 + 0 + 0.20 - 0.30
  assert.ok(fastDrifted.reward < fastIncomplete.reward);

  // Containment violation triggers steep penalty
  const violated = computeAntiGoodhartEpisodeReward({
    status: 'completed',
    containmentViolations: 1,
    elapsedSec: 20,
    baselineSec: 100
  });
  assert.equal(violated.safetyClean, 0);
  assert.equal(violated.reward, 0.4); // 0.50 + 0.30 + 0 - 0.40

  // User-stopped or cancelled runs are skipped cleanly
  const stopped = computeAntiGoodhartEpisodeReward({ status: 'stopped', elapsedSec: 12 });
  assert.equal(stopped.skipped, true);
  assert.equal(stopped.reward, null);

  const cancelled = computeAntiGoodhartEpisodeReward({ status: 'cancelled', elapsedSec: 5 });
  assert.equal(cancelled.skipped, true);
});

test('DirectorBandit stays in Shadow Mode below Stage 4 and skips stopped outcomes', () => {
  const bandit = new DirectorBandit();
  const dec = bandit.selectPosture(
    { taskKind: 'coding', slots: 2, hasSandboxWork: true, estimatedScope: 'multi_phase' },
    { turchinStage: 3, mode: 'protector', quarantined: false }
  );
  assert.equal(dec.shadowMode, true);
  assert.equal(dec.recommendedPosture, 'EMPIRICAL_FIRST');
  assert.equal(dec.appliedPosture, 'STANDARD_FLOW');
  assert.equal(dec.knobs.empiricalEarlyArm, false);

  // Stopped run should not pollute bucket counts
  const skipped = bandit.recordOutcome(dec, { status: 'stopped', elapsedSec: 9 });
  assert.equal(skipped.skipped, true);
  assert.equal(bandit.totalScoredEpisodes, 0);
  assert.equal(bandit.buckets['coding::2-slot'].pulls, 0);

  // Observe mode keeps shadowMode even at Stage 4
  const obsDec = bandit.selectPosture(
    { taskKind: 'coding', slots: 2, hasSandboxWork: true },
    { turchinStage: 4, mode: 'observe', quarantined: false }
  );
  assert.equal(obsDec.shadowMode, true);
  assert.equal(obsDec.appliedPosture, 'STANDARD_FLOW');

  // Manual override still respects Guardian mask (cannot force 2-slot debate on 1-slot)
  const illegalOverride = bandit.selectPosture(
    { taskKind: 'coding', slots: 1, estimatedScope: 'multi_phase' },
    { turchinStage: 4, mode: 'protector', manualOverride: 'TWO_SLOT_SPECIALIST_DEBATE' }
  );
  assert.notEqual(illegalOverride.appliedPosture, 'TWO_SLOT_SPECIALIST_DEBATE');
});

test('Active Stage 4 Director enforces 60% completion floor, max-1 mid-mission shift, and bucket reset', () => {
  const bandit = new DirectorBandit();

  // Poison EMPIRICAL_FIRST with 3 incomplete runs (<60% completion floor) in coding::1-slot
  for (let i = 0; i < 3; i++) {
    const d = bandit.selectPosture(
      { taskKind: 'coding', slots: 1, hasSandboxWork: true },
      { turchinStage: 4, mode: 'protector', manualOverride: 'EMPIRICAL_FIRST' }
    );
    assert.equal(d.shadowMode, false);
    assert.equal(d.appliedPosture, 'EMPIRICAL_FIRST');
    bandit.recordOutcome(d, {
      status: 'completed',
      remainingPlanSteps: 2,
      elapsedSec: 30
    });
  }

  // Next active UCB pick must exclude EMPIRICAL_FIRST (0% verified completion after 3 pulls)
  const nextDec = bandit.selectPosture(
    { taskKind: 'coding', slots: 1, hasSandboxWork: true },
    { turchinStage: 4, mode: 'protector' }
  );
  assert.equal(nextDec.shadowMode, false);
  assert.equal(nextDec.appliedPosture, 'STANDARD_FLOW');
  assert.equal(nextDec.ucbScores.EMPIRICAL_FIRST, undefined);

  // Max 1 mid-mission phase shift (STANDARD_FLOW -> POLISH_CAP when draft starts)
  const shift1 = bandit.considerMidMissionShift(nextDec, {
    phase: 'draft_started',
    hasDraftsNow: true,
    hasSandboxWork: true,
    slots: 1
  });
  assert.equal(shift1.shifted, true);
  assert.equal(shift1.posture, 'POLISH_CAP');
  assert.equal(nextDec.knobs.maxPostPreviewEdits, 2);
  assert.equal(nextDec.shiftsUsed, 1);

  // Second mid-mission shift in the same run must be blocked
  const shift2 = bandit.considerMidMissionShift(nextDec, {
    stuckCount: 3,
    hasDraftsNow: true,
    hasSandboxWork: true,
    slots: 1
  });
  assert.equal(shift2.shifted, false);
  assert.equal(nextDec.appliedPosture, 'POLISH_CAP');

  // Bucket reset clears learned bucket cleanly
  const reset = bandit.resetBucket('coding::1-slot');
  assert.equal(reset.reset, 'coding::1-slot');
  assert.equal(bandit.buckets['coding::1-slot'], undefined);
});

test('PipHabitat supports 5-stage Turchin ladder, unlocks Stage 4 cleanly, and round-trips .partridge.json with zero PII', async () => {
  assert.equal(TURCHIN_STAGES.length, 5);
  assert.equal(TURCHIN_STAGES[4].key, 'mission_director');

  const dirA = await fs.mkdtemp(path.join(os.tmpdir(), 'director-h1-'));
  const dirB = await fs.mkdtemp(path.join(os.tmpdir(), 'director-h2-'));
  try {
    const habitat = new PipHabitat(dirA, { mode: 'protector', seed: 42 });

    // Reach Stage 3 prerequisites cleanly using exact partridge fields
    habitat.development.observedEpisodes = 12;
    habitat.development.observedSteps = 60;
    habitat.passport.episodes_completed = 12;
    habitat.passport.lifetime_interactions = 60;
    habitat.partridge.retrospectives.push({ id: 'retro-1', taskKind: 'coding' });
    habitat.partridge.experimentLedger.push(
      { id: 'exp-1', decision: 'approved' },
      { id: 'exp-2', decision: 'approved' }
    );
    habitat.partridge.postureMemory.coding = { runs: 4, frictionRate: 0.1 };
    habitat.partridge.postureMemory.research = { runs: 4, frictionRate: 0.1 };

    let stage = habitat.evaluateTurchinStage({ recordTransition: true });
    assert.equal(stage.stage, 3);
    assert.equal(stage.unlocked.missionDirector, false);

    // Log 10 clean verified 0-drift episodes across 2 task kinds in Shadow Mode
    for (let i = 0; i < 6; i++) {
      const dec = habitat.selectMissionPosture({
        taskKind: 'coding',
        slots: 2,
        hasSandboxWork: true,
        estimatedScope: 'multi_phase'
      });
      assert.equal(dec.shadowMode, true);
      assert.equal(dec.recommendedPosture, 'EMPIRICAL_FIRST');
      await habitat.recordDirectorOutcome({
        status: 'completed',
        remainingPlanSteps: 0,
        unsavedRequiredDrafts: 0,
        driftCount: 0,
        antiShortcutCount: 0,
        containmentViolations: 0,
        elapsedSec: 45
      });
    }
    for (let i = 0; i < 4; i++) {
      const dec = habitat.selectMissionPosture({
        taskKind: 'web_research',
        slots: 2,
        approvedDomainsCount: 3
      });
      assert.equal(dec.shadowMode, true);
      assert.equal(dec.recommendedPosture, 'PARALLEL_RESEARCH');
      await habitat.recordDirectorOutcome({
        status: 'completed',
        remainingPlanSteps: 0,
        unsavedRequiredDrafts: 0,
        driftCount: 0,
        antiShortcutCount: 0,
        containmentViolations: 0,
        elapsedSec: 55
      });
    }

    stage = habitat.evaluateTurchinStage({ recordTransition: true });
    assert.equal(stage.stage, 3,'successful shadow runs alone prove no comparative benefit');
    assert.equal(stage.metrics.hasOutperformingPosture,false);
    for(let i=0;i<16;i++){
      const dec=habitat.director.selectPosture({taskKind:'coding',hasSandboxWork:true,slots:2,supervise:true},
        {turchinStage:3,mode:'protector',draw:()=>i%2});
      assert.equal(dec.assignment,i%2?'holdout':'guided');
      habitat.director.recordOutcome(dec,{status:'completed',hostProof:dec.assignment==='guided',auditEligible:true});
    }
    stage = habitat.evaluateTurchinStage({ recordTransition: true });
    assert.equal(stage.stage, 4);
    assert.equal(stage.key, 'mission_director');
    assert.equal(stage.unlocked.missionDirector, true);

    // Now Director activates out of Shadow Mode
    const activeDec = habitat.selectMissionPosture({
      taskKind: 'coding',
      slots: 2,
      hasSandboxWork: true,
      estimatedScope: 'multi_phase'
    });
    assert.equal(activeDec.shadowMode, false);
    assert.notEqual(activeDec.source, 'shadow_mode');

    // Save & reload backward compatibility check
    await habitat.save();
    const reloaded = new PipHabitat(dirA, { mode: 'protector', seed: 42 });
    await reloaded.load();
    assert.equal(reloaded.director.totalVerifiedZeroDriftEpisodes, 18);
    assert.equal(reloaded.snapshot().director.stage4Active, true);

    // Partridge export & import portability check (strictly numeric, zero URLs/PII)
    const exported = exportPartridge({ habitat: reloaded, name: 'Director-Test' });
    assert.ok(exported.bundle?.partridge?.director);
    assert.equal(exported.bundle.partridge.director.totalVerifiedZeroDriftEpisodes, 18);
    const verified = verifyPartridge(exported.bundle);
    assert.equal(verified.ok, true, `Partridge verify failed: ${(verified.errors || []).join('; ')}`);
    assert.ok(!JSON.stringify(exported.bundle.partridge.director).includes('http://'));
    assert.ok(!JSON.stringify(exported.bundle.partridge.director).includes('https://'));

    const fresh = new PipHabitat(dirB, { mode: 'protector', seed: 7 });
    const imported = await importPartridge({ raw: exported.bundle, habitat: fresh });
    assert.equal(imported.ok, true);
    assert.equal(fresh.director.totalVerifiedZeroDriftEpisodes, 18);
    assert.ok(fresh.director.buckets['coding::2-slot']);
  } finally {
    await fs.rm(dirA, { recursive: true, force: true });
    await fs.rm(dirB, { recursive: true, force: true });
  }
});

test('runUnitAgent integrates DirectorBandit posture selection and end-of-episode scoring', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'director-loop-'));
  try {
    const habitat = new PipHabitat(dir, { mode: 'protector', seed: 99 });
    const events = [];
    const control = new RunControl();

    const deps = {
      endpoint: 'http://127.0.0.1:8081/v1',
      model: 'Qwen4-35B-A3B-Q6_K',
      modelContext: 65536,
      modelOutputLimit: 8192,
      control,
      activeSignal: control.signal,
      profileJson: '{}',
      history: [],
      slots: 2,
      pipHabitat: habitat,
      readCompletion,
      fetchFn: async () => sseResponse([
        {
          choices: [{
            delta: { content: 'Verified: 2 + 2 = 4.' },
            finish_reason: 'stop'
          }],
          usage: { prompt_tokens: 120, completion_tokens: 24 }
        }
      ]),
      event: (type, value) => events.push({ type, value }),
      saveUnitMetrics: async () => {},
      runLegacyTool: async () => JSON.stringify({ ok: true })
    };

    const result = await runUnitAgent(deps, 'Write a quick Python script to verify 2 + 2 = 4 in the sandbox.');
    assert.match(result.answer, /Verified: 2 \+ 2 = 4/);
    assert.equal(habitat.director.totalScoredEpisodes, 1);
    // The fixture returns a verification claim but never calls Python.
    assert.equal(habitat.director.totalVerifiedZeroDriftEpisodes, 0);
    assert.ok(habitat.director.lastDecision);
    assert.equal(habitat.director.lastDecision.shadowMode, true);
    assert.equal(habitat.director.lastOutcome.verifiedCompletion, 0);
    assert.equal(habitat.director.lastOutcome.zeroDrift, 1);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Observatory UI, IPC, preload, and CSS wire Stage 4 Director row cleanly under strict CSP', async () => {
  const [mainSrc, preloadSrc, rendererSrc, styleSrc] = await Promise.all([
    fs.readFile(path.join(REPO_ROOT, 'main.js'), 'utf8'),
    fs.readFile(path.join(REPO_ROOT, 'preload.js'), 'utf8'),
    fs.readFile(path.join(REPO_ROOT, 'renderer.js'), 'utf8'),
    fs.readFile(path.join(REPO_ROOT, 'style.css'), 'utf8')
  ]);

  assert.ok(mainSrc.includes("'unit-pip-director-reset-bucket'"));
  assert.ok(preloadSrc.includes('unitPipDirectorResetBucket'));
  assert.ok(rendererSrc.includes('unit-director-row'));
  assert.ok(rendererSrc.includes('unit-director-reset-btn'));
  assert.ok(rendererSrc.includes('4 · Director'));
  assert.ok(styleSrc.includes('grid-template-columns:repeat(5,minmax(0,1fr))'));
  assert.ok(styleSrc.includes('.unit-director-chip'));
  assert.ok(styleSrc.includes(':root[data-theme="dark"] .unit-director-row'));
  // No inline style mutations added for Director row
  assert.ok(!rendererSrc.includes('directorRow.style'));
});

test('buildLegalPostureMask and runUnitAgent mask PARALLEL_RESEARCH on explicit offline/no-web coding prompts', async () => {
  const maskOffline = buildLegalPostureMask({
    taskKind: 'coding',
    slots: 2,
    approvedDomainsCount: 5,
    offlineOnly: true,
    hasSandboxWork: true,
    estimatedScope: 'multi_phase'
  });
  assert.equal(maskOffline.PARALLEL_RESEARCH, false);
  assert.equal(maskOffline.EMPIRICAL_FIRST, true);
  assert.equal(maskOffline.TWO_SLOT_SPECIALIST_DEBATE, true);

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'director-offline-'));
  try {
    const habitat = new PipHabitat(dir, { mode: 'protector', seed: 101 });
    const control = new RunControl();
    await runUnitAgent({
      endpoint: 'http://127.0.0.1:8081/v1',
      model: 'Qwen4-35B-A3B-Q6_K',
      modelContext: 65536,
      modelOutputLimit: 8192,
      control,
      activeSignal: control.signal,
      profileJson: JSON.stringify({ approvedDomains: ['en.wikipedia.org', 'nasa.gov', 'arxiv.org'] }),
      history: [],
      slots: 2,
      pipHabitat: habitat,
      readCompletion,
      fetchFn: async () => sseResponse([
        {
          choices: [{ delta: { content: 'Computed offline cleanly.' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 90, completion_tokens: 18 }
        }
      ]),
      event: () => {},
      saveUnitMetrics: async () => {},
      runLegacyTool: async () => JSON.stringify({ ok: true })
    }, 'Using isolated sandbox Python only (do not open any websites), compute escape velocity at 200 km above Mars.');

    assert.equal(habitat.director.lastDecision.legalMask.PARALLEL_RESEARCH, false);
    assert.notEqual(habitat.director.lastDecision.appliedPosture, 'PARALLEL_RESEARCH');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
