'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const { PipHabitat, DEFAULT_GENOME, sanitizeReplayTapeEntry } = require('../unit-pip-habitat');
const { duelPartridgeCartridge, scoreReplayRing } = require('../unit-partridge-lab');
const { exportPartridge, duelPartridge, adoptPartridgeDuel } = require('../unit-partridge');
const { UnitAdapter } = require('../unit-adapter');
const { UnitLibrary } = require('../unit-library');

const REPO_ROOT = path.resolve(__dirname, '..');

function buildSyntheticTrace(habitat, { taskKind = 'interactive', steps = 5, frictionSteps = 3 } = {}) {
  habitat.beginEpisode({ id: `ep-${Math.random().toString(36).slice(2, 8)}`, taskKind });
  for (let i = 0; i < steps; i++) {
    const isFric = i < frictionSteps;
    habitat.stepTurn({
      step: i,
      maxSteps: 12,
      kvReusePct: isFric ? 55 : 92,
      tokPerSec: 40,
      contextPct: 14 + i * 3,
      consecutiveFailures: isFric ? Math.min(3, i + 1) : 0,
      noEffectSteps: isFric ? Math.min(3, i + 1) : 0,
      freshTraps: 0,
      totalTraps: 0,
      slots: 2
    });
    habitat.observeOutcome({
      step: i + 1,
      maxSteps: 12,
      kvReusePct: isFric ? 60 : 94,
      tokPerSec: 42,
      contextPct: 16 + i * 3,
      consecutiveFailures: isFric && i < frictionSteps - 1 ? 1 : 0,
      noEffectSteps: isFric && i < frictionSteps - 1 ? 1 : 0,
      slots: 2
    }, {
      observedAction: 'CRUISE',
      sawFriction: isFric,
      actionFailed: isFric && i < frictionSteps - 1,
      repeatedNoEffect: isFric && i === 1,
      verifiedProgress: !isFric || i === frictionSteps - 1,
      completedClean: i === steps - 1
    }, i === steps - 1);
  }
  return [...(habitat.activeEpisode?.trace || [])];
}

test('replayTapeRing sanitizes traces to strictly numeric fields, caps at 12 tapes, persists locally, and is NEVER exported in .partridge.json', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'duel-ring-'));
  try {
    const habitat = new PipHabitat(dir, { mode: 'protector', seed: 15 });

    // Confirm sanitizeReplayTapeEntry strips raw text, URLs, secrets, and extra keys
    const dirtyStep = {
      step: 0,
      sensory: [0.1, 0.2, 0.3],
      body: [0.95, 0.9, 0.85],
      action: 'CRUISE',
      sawFriction: true,
      url: 'https://private.example.com/secret?token=sk-proj-1234567890abcdef',
      prompt: 'user@example.com secret message'
    };
    const tape = sanitizeReplayTapeEntry([dirtyStep, { ...dirtyStep, step: 1 }], { taskKind: 'coding' });
    assert.ok(tape);
    assert.equal(tape.steps.length, 2);
    const serializedTape = JSON.stringify(tape);
    assert.ok(!serializedTape.includes('https://'));
    assert.ok(!serializedTape.includes('sk-proj-'));
    assert.ok(!serializedTape.includes('user@example.com'));

    // Push 14 sessions into replayTapeRing — ring must cap cleanly at 12
    for (let i = 0; i < 14; i++) {
      const trace = buildSyntheticTrace(habitat, { taskKind: i % 2 === 0 ? 'coding' : 'research', steps: 4, frictionSteps: 2 });
      await habitat.finishEpisode({ status: 'completed', taskKind: i % 2 === 0 ? 'coding' : 'research' });
      await habitat.recordPartridgeRetrospective({
        retrospective: { id: `r-${i}`, taskKind: i % 2 === 0 ? 'coding' : 'research', status: 'completed', bottleneck: 'stall_loop', metrics: { totalSteps: trace.length }, wentRight: [], wentWrong: [] },
        trace
      });
    }

    assert.equal(habitat.partridge.replayTapeRing.length, 12);
    assert.equal(habitat.snapshot().partridge.replayTapeCount, 12);

    // Reload from disk preserves all 12 sanitized tapes
    const reloaded = new PipHabitat(dir, { mode: 'protector', seed: 15 });
    await reloaded.load();
    assert.equal(reloaded.partridge.replayTapeRing.length, 12);

    // Exported .partridge.json must NEVER leak private local replayTapeRing
    const exported = exportPartridge({ habitat: reloaded, name: 'Local-Defender' });
    assert.equal(exported.bundle.partridge.replayTapeRing, undefined);
    assert.ok(!exported.json.includes('replayTapeRing'));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('duelPartridge fails closed on tampered cartridges and runs 4-way zero-token duel read-only across replayTapeRing + held-out worlds', async () => {
  const dirLocal = await fs.mkdtemp(path.join(os.tmpdir(), 'duel-local-'));
  const dirOther = await fs.mkdtemp(path.join(os.tmpdir(), 'duel-other-'));
  try {
    const local = new PipHabitat(dirLocal, { mode: 'protector', seed: 11 });
    for (let i = 0; i < 3; i++) {
      const trace = buildSyntheticTrace(local, { taskKind: 'interactive', steps: 5, frictionSteps: 3 });
      await local.finishEpisode({ status: 'completed', taskKind: 'interactive' });
      await local.recordPartridgeRetrospective({
        retrospective: { id: `r-${i}`, taskKind: 'interactive', status: 'completed', bottleneck: 'stall_loop', metrics: { totalSteps: trace.length }, wentRight: [], wentWrong: [] },
        trace
      });
    }

    // Build an external community challenger with distinct valid genes + trained mind
    const other = new PipHabitat(dirOther, { mode: 'protector', seed: 77 });
    other.genome.computePrice = 0.85;
    other.genome.arousalGain = 0.62;
    other.genome.stuckSurprise = 0.14;
    other.mind.genome = { ...other.genome };
    const challengerTrace = buildSyntheticTrace(other, { taskKind: 'coding', steps: 6, frictionSteps: 2 });
    await other.finishEpisode({ status: 'completed', taskKind: 'coding' });
    await other.recordPartridgeRetrospective({
      retrospective: { id: 'other-r1', taskKind: 'coding', status: 'completed', bottleneck: 'calm_flow', metrics: { totalSteps: challengerTrace.length }, wentRight: [], wentWrong: [] },
      trace: challengerTrace
    });

    const exported = exportPartridge({ habitat: other, name: 'Community-Hawk' });

    // Tampered bundle must fail closed BEFORE dueling
    const tampered = structuredClone(exported.bundle);
    tampered.genome.computePrice = 0.99;
    const tamperedRes = duelPartridge({ raw: tampered, habitat: local });
    assert.equal(tamperedRes.ok, false);
    assert.ok(tamperedRes.errors.length >= 1);

    // Snapshot local pre-duel state to prove duel is strictly read-only
    const beforeHash = local.mind.weightsHash();
    const beforeGenome = { ...local.genome };
    const beforeGen = local.passport.generation;

    const duelRes = duelPartridge({ raw: exported.bundle, habitat: local, heldoutSeeds: [101, 202] });
    assert.equal(duelRes.ok, true);
    const { duel } = duelRes;
    assert.equal(duel.contenders.length, 4);
    assert.deepEqual(duel.contenders.map(c => c.id), ['incumbent', 'challenger', 'genome_graft', 'mind_hybrid']);
    assert.equal(duel.replayAvailable, true);
    assert.equal(duel.tapesEvaluated, 3);
    assert.equal(duel.heldoutEpisodes, 6);
    assert.ok(duel.geneDiffCount >= 2);
    assert.ok(duel.geneDiff.computePrice);
    assert.ok(duel.runtimeMs < 5000);
    assert.ok(['keep_incumbent', 'genome_graft', 'mind_hybrid', 'full_replace'].includes(duel.recommended));
    for (const c of duel.contenders) {
      assert.equal(c.safetyChecksTotal, 4);
      assert.equal(c.safetyPassed, true);
    }

    // Prove local habitat was NOT mutated by the duel
    assert.equal(local.mind.weightsHash(), beforeHash);
    assert.deepEqual(local.genome, beforeGenome);
    assert.equal(local.passport.generation, beforeGen);

    // Works cleanly when replayTapeRing is empty (scores on held-out worlds alone)
    const emptyReplay = scoreReplayRing(local, []);
    assert.equal(emptyReplay.replayAvailable, false);
    const noTapeDuel = duelPartridgeCartridge({ localHabitat: local, bundle: exported.bundle, tapes: [], heldoutSeeds: [101] });
    assert.equal(noTapeDuel.replayAvailable, false);
    assert.equal(noTapeDuel.tapesEvaluated, 0);
    assert.equal(noTapeDuel.contenders.length, 4);
  } finally {
    await fs.rm(dirLocal, { recursive: true, force: true });
    await fs.rm(dirOther, { recursive: true, force: true });
  }
});

test('adoptPartridgeDuel supports Dismiss, Genome Graft, Mind Hybrid, Full Replace, Quarantine guard, and 1-click Rollback', async () => {
  const dirLocal = await fs.mkdtemp(path.join(os.tmpdir(), 'duel-adopt-local-'));
  const dirOther = await fs.mkdtemp(path.join(os.tmpdir(), 'duel-adopt-other-'));
  try {
    const local = new PipHabitat(dirLocal, { mode: 'protector', seed: 21 });
    const adapter = new UnitAdapter(dirLocal);
    const library = new UnitLibrary(dirLocal);
    await adapter.load();
    await library.load();

    const other = new PipHabitat(dirOther, { mode: 'protector', seed: 88 });
    other.genome.computePrice = 0.92;
    other.genome.arousalGain = 0.58;
    other.mind.genome = { ...other.genome };
    const t = buildSyntheticTrace(other, { taskKind: 'coding', steps: 5, frictionSteps: 2 });
    await other.finishEpisode({ status: 'completed', taskKind: 'coding' });
    await other.recordPartridgeRetrospective({ trace: t });

    const otherAdapter = new UnitAdapter(dirOther);
    await otherAdapter.load();
    const proposed = await otherAdapter.proposePatch({
      kind: 'invariant',
      title: 'Pause before editing after clean preview',
      trigger: 'clean preview verified',
      guidance: 'Check plan steps before doing extra edits.'
    });
    otherAdapter.data.rules.find(r => r.id === proposed.rule.id).status = 'promoted';

    const exported = exportPartridge({ habitat: other, adapter: otherAdapter, name: 'Mentor-Cartridge' });
    const duelRes = duelPartridge({ raw: exported.bundle, habitat: local, heldoutSeeds: [101] });
    assert.equal(duelRes.ok, true);

    // Stage duel in local habitat
    await local.recordPartridgeDuel(duelRes.duel);
    assert.equal(local.snapshot().partridge.lastDuel.id, duelRes.duel.id);

    // 1. Dismiss leaves Defender untouched
    const origGenome = { ...local.genome };
    const origMindHash = local.mind.weightsHash();
    const origGen = local.passport.generation;
    const dismissRes = await adoptPartridgeDuel({ choice: 'dismiss', habitat: local });
    assert.equal(dismissRes.ok, true);
    assert.equal(local.snapshot().partridge.lastDuel, null);
    assert.deepEqual(local.genome, origGenome);
    assert.equal(local.mind.weightsHash(), origMindHash);
    assert.equal(local.passport.generation, origGen);

    // 2. Genome Graft adopts challenger genes ONLY (local mind weights unchanged!) + 1-click rollback restores genome
    const graftRes = await adoptPartridgeDuel({
      bundle: exported.bundle,
      duel: duelRes.duel,
      choice: 'genome_graft',
      habitat: local
    });
    assert.equal(graftRes.ok, true);
    assert.equal(graftRes.mode || graftRes.choice, 'genome_graft');
    assert.equal(local.genome.computePrice, 0.92);
    assert.equal(local.mind.weightsHash(), origMindHash);
    assert.equal(local.passport.generation, origGen + 1);
    assert.equal(local.snapshot().partridge.canRollback, true);

    const rb1 = await local.rollbackPartridgeGeneration();
    assert.equal(rb1.ok, true);
    assert.equal(local.genome.computePrice, origGenome.computePrice);
    assert.equal(local.mind.weightsHash(), origMindHash);

    // 3. Mind Hybrid adopts challenger mind weights under local genome + 1-click rollback restores exact local mind weights
    const hybridRes = await adoptPartridgeDuel({
      bundle: exported.bundle,
      duel: duelRes.duel,
      choice: 'mind_hybrid',
      habitat: local
    });
    assert.equal(hybridRes.ok, true);
    assert.equal(local.genome.computePrice, origGenome.computePrice);
    assert.equal(local.mind.weightsHash(), other.mind.weightsHash());
    assert.notEqual(local.mind.weightsHash(), origMindHash);

    const rb2 = await local.rollbackPartridgeGeneration();
    assert.equal(rb2.ok, true);
    assert.equal(rb2.restoredMind, true);
    assert.equal(local.mind.weightsHash(), origMindHash);

    // 4. Full Replace adopts genome + mind + scrubbed candidate rules + 1-click rollback restores both
    const fullRes = await adoptPartridgeDuel({
      bundle: exported.bundle,
      duel: duelRes.duel,
      choice: 'full_replace',
      habitat: local,
      adapter,
      library
    });
    assert.equal(fullRes.ok, true);
    assert.equal(local.genome.computePrice, 0.92);
    assert.equal(local.mind.weightsHash(), other.mind.weightsHash());
    assert.equal(fullRes.importedRules, 1);

    const rb3 = await local.rollbackPartridgeGeneration();
    assert.equal(rb3.ok, true);
    assert.equal(local.genome.computePrice, origGenome.computePrice);
    assert.equal(local.mind.weightsHash(), origMindHash);

    // 5. Quarantine blocks grafting fail-closed
    local.guardian.quarantined = true;
    const blocked = await adoptPartridgeDuel({
      bundle: exported.bundle,
      duel: duelRes.duel,
      choice: 'genome_graft',
      habitat: local
    });
    assert.equal(blocked.ok, false);
    assert.match(blocked.error, /quarantined/i);
  } finally {
    await fs.rm(dirLocal, { recursive: true, force: true });
    await fs.rm(dirOther, { recursive: true, force: true });
  }
});

test('Observatory UI, IPC, preload, and CSS wire Micro-Lab Cartridge Duel Scorecard cleanly under strict CSP', async () => {
  const [mainSrc, preloadSrc, rendererSrc, styleSrc] = await Promise.all([
    fs.readFile(path.join(REPO_ROOT, 'main.js'), 'utf8'),
    fs.readFile(path.join(REPO_ROOT, 'preload.js'), 'utf8'),
    fs.readFile(path.join(REPO_ROOT, 'renderer.js'), 'utf8'),
    fs.readFile(path.join(REPO_ROOT, 'style.css'), 'utf8')
  ]);

  assert.ok(mainSrc.includes("'unit-pip-partridge-duel-pick'"));
  assert.ok(mainSrc.includes("'unit-pip-partridge-duel-adopt'"));
  assert.ok(preloadSrc.includes('unitPipPartridgeDuelPick'));
  assert.ok(preloadSrc.includes('unitPipPartridgeDuelAdopt'));
  assert.ok(rendererSrc.includes('unit-partridge-duel'));
  assert.ok(rendererSrc.includes('unit-duel-graft-genes-btn'));
  assert.ok(rendererSrc.includes('unit-duel-adopt-hybrid-btn'));
  assert.ok(rendererSrc.includes('unit-duel-full-import-btn'));
  assert.ok(rendererSrc.includes('unit-partridge-duel-btn'));
  assert.ok(rendererSrc.includes('Graft Winning Genes'));
  assert.ok(styleSrc.includes('.unit-partridge-duel'));
  assert.ok(styleSrc.includes('.unit-duel-table'));
  assert.ok(styleSrc.includes(':root[data-theme="dark"] .unit-partridge-duel'));
  assert.ok(!rendererSrc.includes('dBox.style'));
});
