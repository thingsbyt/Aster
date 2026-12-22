const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

const {
  Store,
  DEFAULT_WORKING_STYLE,
  normalizeWorkingStyle,
  isDefaultWorkingStyle,
  formatWorkingStyleBlock
} = require('../store');
const {
  DirectorBandit,
  computeUserTempoBias,
  emptyUserTempo
} = require('../unit-director');
const { PipHabitat } = require('../unit-pip-habitat');
const { exportPartridge } = require('../unit-partridge');

const ROOT = path.resolve(__dirname, '..');

test('Working Style defaults omit prompt block and custom settings format concisely without em dashes', () => {
  assert.equal(isDefaultWorkingStyle(DEFAULT_WORKING_STYLE), true);
  assert.equal(formatWorkingStyleBlock(DEFAULT_WORKING_STYLE), '');
  assert.equal(formatWorkingStyleBlock(null), '');

  const custom = normalizeWorkingStyle({
    brevity: 'concise',
    candor: 'candid',
    clarify: 'assume_and_note',
    rigor: 'verify_everything',
    guardrails: { endSummary: true, noEmDashes: true, listCaveats: true }
  });
  assert.equal(isDefaultWorkingStyle(custom), false);

  const block = formatWorkingStyleBlock(custom);
  assert.match(block, /concise replies \(do not skip tool verification or required facts\)/i);
  assert.match(block, /candid strategic advisor/i);
  assert.match(block, /make reasonable assumptions/i);
  assert.match(block, /verify every key number/i);
  assert.match(block, /end with a short summary; avoid em dashes; state caveats explicitly/i);
  assert.equal(block.includes('\u2014'), false, 'Formatted Working Style block must never contain em dashes');
});

test('Store persists workingStyle across reload, rejects invalid payloads, and stays backward-compatible', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lumen-ws-'));
  try {
    // Legacy fieldwork-memory.json without workingStyle field
    await fs.writeFile(
      path.join(dir, 'fieldwork-memory.json'),
      JSON.stringify({ memories: [], domains: [], settings: { preferences: 'Be thorough.' } }),
      'utf8'
    );

    const store = new Store(dir);
    await store.load();
    assert.deepEqual(store.list().settings.workingStyle, DEFAULT_WORKING_STYLE);

    await assert.rejects(() => store.setWorkingStyle('concise'), /must be an object/i);
    await assert.rejects(() => store.setWorkingStyle(['concise']), /must be an object/i);

    const saved = await store.setWorkingStyle({
      brevity: 'concise',
      candor: 'candid',
      clarify: 'invalid_value',
      rigor: 'verify_everything',
      guardrails: { endSummary: true, noEmDashes: true, listCaveats: false }
    });
    assert.equal(saved.brevity, 'concise');
    assert.equal(saved.candor, 'candid');
    assert.equal(saved.clarify, 'only_when_costly');
    assert.equal(saved.rigor, 'verify_everything');
    assert.deepEqual(saved.guardrails, { endSummary: true, noEmDashes: true, listCaveats: false });

    const reloaded = new Store(dir);
    await reloaded.load();
    assert.deepEqual(reloaded.list().settings.workingStyle, saved);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('DirectorBandit userTempo tracks early stops and mid-run steers, stays bounded [-0.12, +0.12], and never bypasses legalMask or completion floor', () => {
  const bandit = new DirectorBandit();
  assert.deepEqual(bandit.userTempo, emptyUserTempo());
  assert.equal(computeUserTempoBias('EMPIRICAL_FIRST', bandit.userTempo), 0);

  // Episode 1: stopped early (reward skipped, but earlyStopRate updates)
  const d1 = bandit.selectPosture({ taskKind: 'coding', slots: 2, estimatedScope: 'multi_phase', hasSandboxWork: true }, { turchinStage: 4, mode: 'protector' });
  const r1 = bandit.recordOutcome(d1, { status: 'stopped', taskKind: 'coding', slots: 2, steps: 6, midRunSteers: 0 });
  assert.equal(r1.skipped, true);
  assert.equal(bandit.userTempo.episodes, 1);
  assert.equal(bandit.userTempo.earlyStopRate, 1);
  assert.equal(bandit.userTempo.lastEpisodeVerifiedClean, false);
  // Still inactive below 3 episodes
  assert.equal(computeUserTempoBias('EMPIRICAL_FIRST', bandit.userTempo), 0);

  // Episode 2: long run with mid-run steer (steps > 10)
  const d2 = bandit.selectPosture({ taskKind: 'coding', slots: 2, estimatedScope: 'multi_phase', hasSandboxWork: true }, { turchinStage: 4, mode: 'protector' });
  bandit.recordOutcome(d2, { status: 'completed', taskKind: 'coding', slots: 2, steps: 14, midRunSteers: 2, elapsedSec: 40 });
  assert.equal(bandit.userTempo.episodes, 2);
  assert.ok(bandit.userTempo.midRunSteerRate > 0);
  assert.equal(bandit.userTempo.lastEpisodeVerifiedClean, true);

  // Episode 3: short run with steer (steps <= 10 does not count as long-run steer)
  const d3 = bandit.selectPosture({ taskKind: 'coding', slots: 2, estimatedScope: 'multi_phase', hasSandboxWork: true }, { turchinStage: 4, mode: 'protector' });
  bandit.recordOutcome(d3, { status: 'completed', taskKind: 'coding', slots: 2, steps: 5, midRunSteers: 1, elapsedSec: 18 });
  assert.equal(bandit.userTempo.episodes, 3);

  // Bias is now active and strictly bounded within [-0.12, +0.12]
  const fastBias = computeUserTempoBias('EMPIRICAL_FIRST', bandit.userTempo);
  const debateBias = computeUserTempoBias('TWO_SLOT_SPECIALIST_DEBATE', bandit.userTempo);
  assert.ok(fastBias > 0 && fastBias <= 0.12, `Expected small positive fastBias, got ${fastBias}`);
  assert.ok(debateBias < 0 && debateBias >= -0.12, `Expected small negative debateBias, got ${debateBias}`);

  // Even extreme tempo values stay strictly clamped to [-0.12, +0.12]
  const extremeTempo = { episodes: 50, earlyStopRate: 1, midRunSteerRate: 1, deepApprovalRate: 0, deepFeedbackCount: 20 };
  for (const id of ['STANDARD_FLOW', 'EMPIRICAL_FIRST', 'PARALLEL_RESEARCH', 'TWO_SLOT_SPECIALIST_DEBATE', 'POLISH_CAP']) {
    const b = computeUserTempoBias(id, extremeTempo);
    assert.ok(b >= -0.12 && b <= 0.12, `Bias out of bounds for ${id}: ${b}`);
  }

  // Never bypasses legalMask (1-slot cannot pick TWO_SLOT_SPECIALIST_DEBATE)
  const oneSlot = bandit.selectPosture({ taskKind: 'coding', slots: 1, estimatedScope: 'multi_phase', hasSandboxWork: true }, { turchinStage: 4, mode: 'protector' });
  assert.equal(oneSlot.legalMask.TWO_SLOT_SPECIALIST_DEBATE, false);
  assert.notEqual(oneSlot.appliedPosture, 'TWO_SLOT_SPECIALIST_DEBATE');
});

test('DirectorBandit recordUserFeedback enforces anti-Goodhart verified-clean gate and excludes userTempo from Partridge exports', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lumen-tempo-'));
  try {
    const habitat = new PipHabitat(dir);
    await habitat.load();

    // Clean verified episode
    const dClean = habitat.selectMissionPosture({ taskKind: 'coding', slots: 1, hasSandboxWork: true });
    await habitat.recordDirectorOutcome({
      status: 'completed',
      taskKind: 'coding',
      slots: 1,
      remainingPlanSteps: 0,
      unsavedRequiredDrafts: 0,
      driftCount: 0,
      antiShortcutCount: 0,
      containmentViolations: 0,
      falsePauses: 0,
      elapsedSec: 20,
      steps: 6,
      midRunSteers: 0
    });

    const bucketKey = dClean.bucketKey;
    const posture = dClean.appliedPosture;
    const beforeCleanEma = habitat.director.buckets[bucketKey].arms[posture].emaReward;

    const fbLike = await habitat.recordUserFeedback({ rating: 'like' });
    assert.equal(fbLike.applied, true);
    assert.equal(fbLike.armAdjusted, true);
    assert.equal(fbLike.delta, 0.15);
    const afterCleanEma = habitat.director.buckets[bucketKey].arms[posture].emaReward;
    assert.equal(Number((afterCleanEma - beforeCleanEma).toFixed(4)), 0.15);

    // Invalid rating ignored
    const fbInvalid = await habitat.recordUserFeedback({ rating: 'love_it' });
    assert.equal(fbInvalid.applied, false);

    // Unverified / drifted episode: thumbs-up MUST NOT inflate emaReward
    habitat.selectMissionPosture({ taskKind: 'coding', slots: 1, hasSandboxWork: true });
    await habitat.recordDirectorOutcome({
      status: 'completed',
      taskKind: 'coding',
      slots: 1,
      remainingPlanSteps: 0,
      unsavedRequiredDrafts: 0,
      driftCount: 2,
      antiShortcutCount: 0,
      containmentViolations: 0,
      falsePauses: 0,
      elapsedSec: 15,
      steps: 4,
      midRunSteers: 0
    });
    const beforeDriftEma = habitat.director.buckets[bucketKey].arms[posture].emaReward;
    const fbBlocked = await habitat.recordUserFeedback({ rating: 'like' });
    assert.equal(fbBlocked.applied, true);
    assert.equal(fbBlocked.verifiedCleanGate, false);
    assert.equal(fbBlocked.armAdjusted, false);
    assert.equal(fbBlocked.delta, 0);
    assert.equal(habitat.director.buckets[bucketKey].arms[posture].emaReward, beforeDriftEma);

    // Local persistence keeps userTempo across reload
    const reloaded = new PipHabitat(dir);
    await reloaded.load();
    assert.equal(reloaded.director.userTempo.episodes, 2);
    assert.equal(reloaded.director.userTempo.deepFeedbackCount, 2);

    // Partridge export strictly omits userTempo (privacy guarantee)
    const sanitizedDirector = reloaded.director.sanitizeForPartridge();
    assert.equal('userTempo' in sanitizedDirector, false);
    const exported = exportPartridge({ habitat: reloaded, name: 'Test' }).bundle;
    assert.equal(JSON.stringify(exported).includes('userTempo'), false);
    assert.equal(JSON.stringify(exported).includes('earlyStopRate'), false);
    assert.equal(JSON.stringify(exported).includes('deepApprovalRate'), false);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Main, preload, unit-loop, renderer, and style.css wire Working Style and userTempo under strict CSP', async () => {
  const [mainSrc, preloadSrc, unitLoopSrc, rendererSrc, cssSrc] = await Promise.all([
    fs.readFile(path.join(ROOT, 'main.js'), 'utf8'),
    fs.readFile(path.join(ROOT, 'preload.js'), 'utf8'),
    fs.readFile(path.join(ROOT, 'unit-loop.js'), 'utf8'),
    fs.readFile(path.join(ROOT, 'renderer.js'), 'utf8'),
    fs.readFile(path.join(ROOT, 'style.css'), 'utf8')
  ]);

  assert.match(mainSrc, /ipcMain\.handle\('set-working-style'/);
  assert.match(mainSrc, /workingStyleText=formatWorkingStyleBlock\(saved\.settings\?\.workingStyle\)/);
  assert.match(mainSrc, /unitPip\.recordUserFeedback\(\{rating,runId:result\.directorRunId\}\)/);
  assert.match(preloadSrc, /setWorkingStyle:\s*value\s*=>\s*ipcRenderer\.invoke\('set-working-style',value\)/);
  assert.match(unitLoopSrc, /runMidRunSteers\s*\+=\s*1/);
  assert.match(unitLoopSrc, /midRunSteers:\s*runMidRunSteers/);

  // Extract buildWorkingStyleCard body and assert zero inline styles or innerHTML
  const wsStart = rendererSrc.indexOf('function buildWorkingStyleCard(');
  assert.ok(wsStart >= 0, 'buildWorkingStyleCard should exist in renderer.js');
  const wsEnd = rendererSrc.indexOf("$('preferences-toggle').onclick", wsStart);
  assert.ok(wsEnd > wsStart, 'Could not bound buildWorkingStyleCard');
  const wsBody = rendererSrc.slice(wsStart, wsEnd);
  assert.equal(wsBody.includes('innerHTML'), false, 'buildWorkingStyleCard must not use innerHTML');
  assert.equal(wsBody.includes('.style.'), false, 'buildWorkingStyleCard must not use inline styles');
  assert.equal(wsBody.includes('\u2014'), false, 'buildWorkingStyleCard must not use em dashes');
  assert.match(rendererSrc, /leftCol\.append\(buildWorkingStyleCard\(data\.settings\?\.workingStyle\)\)/);

  assert.match(cssSrc, /\.ws-card\{/);
  assert.match(cssSrc, /:root\[data-theme="dark"\] \.ws-badge/);
});
