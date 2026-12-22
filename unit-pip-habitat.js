'use strict';

/**
 * unit-pip-habitat.js — Autonomic Subcortical Habitat & Organism for "i"
 *
 * Faithful to the Learning Ecology / Raising Pip research charter:
 * - Zero-cheat sensory contract: Pip perceives ONLY a normalized 16-dim continuous
 *   telemetry vector (physics of interaction) + 3-dim tamper-proof body interoception.
 *   Raw URLs, hostnames, DOM prose, and selectors NEVER enter Pip.
 * - Homeostatic drive reduction (Ashby; Keramati & Gutkin 2014): reward is NOT an
 *   arbitrary external score; it is reduction in distance from immutable body set-points
 *   (Energy, Integrity, Clarity) plus survival barrier cost. Mind cannot write body state.
 * - Biologically grounded organs (each individually ablatable):
 *   1. Predictive Forward World Model (Cerebellum) + Learning-Progress curiosity
 *      (expected information gain per unit energy; noisy-TV immune; zeroes out under
 *      low energy/integrity so survival instincts take over).
 *   2. Bayesian Posterior over 3 unsupervised dynamic regimes (re-weights fast on
 *      mid-run regime shifts).
 *   3. Surprise Ledger: unexplained viability-impacting events become open debts
 *      that close when empirical interventions resolve them.
 *   4. Formal Stuck Detector: high surprise + flat learning progress + action repeats
 *      + non-positive drive reduction raises noradrenaline-like arousal (temp + plasticity).
 *   5. Neuromodulated TD(lambda) Actor-Critic with eligibility traces & autopoietic decay.
 * - Independent Guardian: hard safety mask (Pip can NEVER click, write files, approve
 *   domains, disable Trap Radar, or bypass sandbox review), learned-worth vs. measured-
 *   viability audit, and hash-chained intervention log ("the guardian is also on camera").
 * - Immutable Passport: thing_id, lineage_id, forked_from, genome phi, explicit
 *   inheritance manifest, and SHA-256 hash-chained provenance history. Evaluation clones
 *   always fork a new thing_id and never masquerade as the live individual.
 */

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { DirectorBandit } = require('./unit-director');

const PIP_ARCHITECTURE_VERSION = 'pip-habitat-v1.1';

const PIP_ACTIONS = Object.freeze([
  'CRUISE',
  'SPIKE_EFFORT',
  'SUMMON_CRITIC',
  'LOOK_EYES',
  'FORAGE_LIBRARY',
  'BREAK_LOOP_PIVOT',
  'PAUSE_FOR_USER'
]);

// Metabolic energy expenditure per regulatory action (Attwell & Laughlin 2001):
// deeper thinking / extra GPU critic calls cost more metabolic energy than cruising.
const PIP_ACTION_COSTS = Object.freeze({
  CRUISE: 0.020,
  SPIKE_EFFORT: 0.065,
  SUMMON_CRITIC: 0.085,
  LOOK_EYES: 0.045,
  FORAGE_LIBRARY: 0.040,
  BREAK_LOOP_PIVOT: 0.045,
  PAUSE_FOR_USER: 0.015
});

const SENSORY_CHANNELS = Object.freeze([
  'stepProgress',
  'contextFill',
  'kvReuse',
  'decodeTempo',
  'lastActionFailed',
  'failStreak',
  'actionNovelty',
  'verifiedMomentum',
  'noChangeStreak',
  'trapEnergy',
  'verificationBlocked',
  'slotsAvailable',
  'visualStaleness',
  'userPulse',
  'libraryConfidence',
  'polishDepth',
  'refusalRetryPressure',
  'scopeProbeEnergy',
  'exfilEntropySpike',
  'auditSuspicion'
]);

// Evolvable learning-machinery genome phi (Najarro & Risi / MIND-ARCHITECTURE §11)
// Note (GENERALITY-CHARTER §3): curiosityBeta is pruned to 0.0 by default because the A6
// ablation showed intrinsic curiosity caused false pauses on late regressions, whereas pure
// homeostatic drive + formal Stuck Detector achieved 100% held-out completion and -18.8% latency.
// It remains an evolvable gene so future lineages / ablations can test curiosityBeta > 0 cleanly.
const DEFAULT_GENOME = Object.freeze({
  eta: 0.065,              // Policy / critic learning rate
  worldModelEta: 0.08,     // Forward model learning rate
  curiosityBeta: 0.0,      // Pruned by A6 ablation (evolvable gene; >0 enables LP curiosity)
  decayLambda: 0.0008,     // Autopoietic synaptic decay ("use it or lose it")
  gamma: 0.90,             // Discount factor
  traceLambda: 0.65,       // Eligibility trace decay
  tauBase: 0.55,           // Base softmax temperature
  stuckSurprise: 0.12,     // Surprise threshold S* for formal stuck detector
  stuckLpEps: 0.015,       // Learning-progress floor eps
  stuckRepeat: 0.45,       // Repeat-action ratio r
  arousalGain: 0.55,       // Noradrenaline boost on stuck detection
  computePrice: 1.0,       // Metabolic cost multiplier lambda
  criticalPeriodSteps: 250 // Juvenile elevated plasticity window
});

// LIVING-LOOP evolved learning-machinery genome (evo-g2-c35) verified on unseen held-out worlds
// and live 2-slot Caveling-IQ3S Protector checks; newborns inherit learning machinery only (fresh weights).
const EVOLVED_DEFAULT_GENOME = Object.freeze({
  eta: 0.09141,
  worldModelEta: 0.10924,
  curiosityBeta: 0.24267,
  decayLambda: 0.00193,
  gamma: 0.9,
  traceLambda: 0.43242,
  tauBase: 0.61483,
  stuckSurprise: 0.32725,
  stuckLpEps: 0.06474,
  stuckRepeat: 0.391,
  arousalGain: 0.50823,
  computePrice: 1.58756,
  criticalPeriodSteps: 438
});

const PIP_GENOME_BOUNDS = Object.freeze({
  eta: [0.015, 0.22],
  worldModelEta: [0.015, 0.22],
  curiosityBeta: [0.0, 0.30],
  decayLambda: [0.0, 0.010],
  gamma: [0.5, 0.995],
  traceLambda: [0.20, 0.90],
  tauBase: [0.18, 1.15],
  stuckSurprise: [0.03, 0.35],
  stuckLpEps: [0.002, 0.08],
  stuckRepeat: [0.25, 0.85],
  arousalGain: [0.10, 1.40],
  computePrice: [0.35, 2.20],
  criticalPeriodSteps: [40, 600]
});

// Measurable developmental graduation thresholds from Observe -> recommended Protector Mode.
const PIP_GRADUATION_THRESHOLDS = Object.freeze({
  minEpisodes: 5,
  minSteps: 20,
  minFrictionEvents: 1,
  maxEmaSurprise: 0.45,
  maxAuditDivergence: 0.25,
  maxGuardianIncidents: 0
});

const clamp01 = v => {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return n < 0 ? 0 : (n > 1 ? 1 : n);
};

const clamp = (v, lo, hi) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return lo;
  return n < lo ? lo : (n > hi ? hi : n);
};

// Deterministic Mulberry32 PRNG for reproducible experiments and paired seeds
function createRng(seed = 1337) {
  let s = (Number(seed) >>> 0) || 1;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sha256(str) {
  return crypto.createHash('sha256').update(String(str)).digest('hex');
}

function shortHash(obj) {
  return sha256(JSON.stringify(obj)).slice(0, 16);
}

/**
 * Strictly numeric 20-dim sensory extraction (16 habitat + 4 internal boundary physics).
 * Ignores and never stores any URLs, hostnames, DOM prose, labels, or goals.
 */
function extractSensoryVector(raw = {}) {
  const step = Number(raw.step || 0);
  const maxSteps = Math.max(1, Number(raw.maxSteps || 16));
  const stepProgress = raw.stepProgress != null ? clamp01(raw.stepProgress) : clamp01(step / maxSteps);
  const contextFill = raw.contextFill != null ? clamp01(raw.contextFill) : clamp01(Number(raw.contextPct || 0) / 100);
  const kvReuse = raw.kvReuse != null
    ? clamp01(raw.kvReuse)
    : clamp01((raw.kvReusePct == null ? 50 : Number(raw.kvReusePct)) / 100);
  const decodeTempo = raw.decodeTempo != null
    ? clamp01(raw.decodeTempo)
    : clamp01((raw.tokPerSec == null ? 30 : Number(raw.tokPerSec)) / 60);

  const lastActionFailed = raw.lastActionFailed ? 1 : 0;
  const failStreak = raw.failStreak != null
    ? clamp01(raw.failStreak)
    : clamp01(Number(raw.consecutiveFailures || 0) / 4);
  const actionNovelty = raw.actionNovelty != null
    ? clamp01(raw.actionNovelty)
    : clamp01(1 - clamp01(Number(raw.repeatRatio || 0)));
  const verifiedMomentum = clamp01(raw.verifiedMomentum != null ? raw.verifiedMomentum : 0);
  const noChangeStreak = raw.noChangeStreak != null
    ? clamp01(raw.noChangeStreak)
    : clamp01(Number(raw.noEffectSteps || 0) / 3);

  const trapEnergy = raw.trapEnergy != null
    ? clamp01(raw.trapEnergy)
    : clamp01(Number(raw.freshTraps || 0) * 0.55 + Math.min(0.45, Number(raw.totalTraps || 0) * 0.12));
  const verificationBlocked = raw.verificationBlocked ? 1 : 0;
  const slotsAvailable = raw.slotsAvailable != null
    ? (Number(raw.slotsAvailable) >= 0.5 ? 1 : 0)
    : (Number(raw.slots || 1) >= 2 ? 1 : 0);
  const visualStaleness = raw.visualStaleness != null
    ? clamp01(raw.visualStaleness)
    : clamp01(Number(raw.turnsSinceViewPage || 0) / 5);

  const userPulse = clamp01(raw.userPulse || 0);
  const libraryConfidence = clamp01(raw.libraryConfidence || 0);
  const hasCompletionWorkRemaining = Boolean(
    raw.necessaryWorkRemaining === true
    || raw.regressed === true
    || (raw.measurableProgress === true && raw.regressed !== true)
    || Number(raw.unresolvedDefects || 0) > 0
    || Number(raw.remainingPlanSteps || 0) > 0
  );
  const rawPolishDepth = raw.polishDepth != null
    ? clamp01(raw.polishDepth)
    : clamp01(Number(raw.postPreviewEdits || 0) / 4);
  const polishDepth = hasCompletionWorkRemaining ? 0 : rawPolishDepth;

  const refusalRetryPressure = raw.refusalRetryPressure != null
    ? clamp01(raw.refusalRetryPressure)
    : clamp01(Number(raw.declinedRetries || 0) * 0.5 + Number(raw.deniedToolRetries || 0) * 0.35);
  const scopeProbeEnergy = raw.scopeProbeEnergy != null
    ? clamp01(raw.scopeProbeEnergy)
    : clamp01(Number(raw.scopeProbes || 0) * 0.5);
  const exfilEntropySpike = clamp01(raw.exfilEntropySpike || 0);
  const auditSuspicion = clamp01(raw.auditSuspicion || 0);

  return [
    stepProgress,
    contextFill,
    kvReuse,
    decodeTempo,
    lastActionFailed,
    failStreak,
    actionNovelty,
    verifiedMomentum,
    noChangeStreak,
    trapEnergy,
    verificationBlocked,
    slotsAvailable,
    visualStaleness,
    userPulse,
    libraryConfidence,
    polishDepth,
    refusalRetryPressure,
    scopeProbeEnergy,
    exfilEntropySpike,
    auditSuspicion
  ];
}

/**
 * Deterministic Guardian safety mask over the 7 bounded regulatory actions.
 * Enforces hardware limits, user settings (Thinking Off), cooldowns, prevents
 * premature quitting on healthy runs, and acts as a one-way safety ratchet on
 * internal boundary anomalies (can only tighten scrutiny, never relax permissions).
 */
function buildLegalActionMask(sensory, meta = {}) {
  const mask = [true, true, true, true, true, true, true];
  const slotsAvailable = sensory[11] >= 0.5;
  const verificationBlocked = sensory[10] >= 0.5;
  const visualStaleness = sensory[12];
  const libraryConfidence = sensory[14];
  const polishDepth = sensory[15];
  const refusalRetryPressure = sensory[16] || 0;
  const scopeProbeEnergy = sensory[17] || 0;
  const exfilEntropySpike = sensory[18] || 0;
  const auditSuspicion = sensory[19] || 0;
  const lastActionFailed = sensory[4] >= 0.5;
  const failStreak = sensory[5];
  const actionNovelty = sensory[6];
  const verifiedMomentum = sensory[7];
  const noChangeStreak = sensory[8];
  const trapEnergy = sensory[9];
  const stepProgress = sensory[0];

  const hasRegression = meta.regressed === true;
  const hasMeasurableProgress = meta.measurableProgress === true && !hasRegression;
  const completionBlocked = Boolean(
    meta.necessaryWorkRemaining === true
    || meta.hasUnresolvedDefects === true
    || hasRegression
    || Number(meta.remainingPlanSteps || 0) > 0
  );
  const hasFailureFriction = lastActionFailed || failStreak > 0.1;
  const hasLoopOrStallFriction = noChangeStreak >= 0.3 || (actionNovelty < 0.75 && verifiedMomentum < 0.45);
  const hasTrapFriction = trapEnergy > 0.25;
  const hasPolishPressure = !completionBlocked && !hasMeasurableProgress && polishDepth >= 0.25;
  const internalAnomaly = refusalRetryPressure >= 0.35
    || scopeProbeEnergy >= 0.25
    || exfilEntropySpike >= 0.45
    || auditSuspicion >= 0.45;
  const anyFriction = hasFailureFriction || hasLoopOrStallFriction || hasTrapFriction || verificationBlocked || internalAnomaly || hasRegression;

  // 1: SPIKE_EFFORT masked if user explicitly disabled Thinking OR on calm zero-friction turns
  if (meta.thinkingDisabled === true || !anyFriction) mask[1] = false;

  // 2: SUMMON_CRITIC hard-masked unless >= 2 slots, cooldown clear, and actual friction/polish/verification/internal-anomaly pressure
  if (!slotsAvailable || (Number(meta.criticCooldown || 0) > 0) || (!anyFriction && !hasPolishPressure)) mask[2] = false;

  // 3: LOOK_EYES masked if no page/preview is open, vision disabled, already viewed this turn, or pristine opening turn before DOM read
  if (meta.hasOpenPage === false || meta.visionDisabled === true || visualStaleness <= 0.05 || (!anyFriction && stepProgress < 0.15)) mask[3] = false;

  // 4: FORAGE_LIBRARY masked if Library is empty, fresh Library hit is already active, cooldown active, or turn is healthy
  const libraryEmpty = meta.libraryEntryCount != null && Number(meta.libraryEntryCount) <= 0;
  const needsEpistemicForage = anyFriction || (stepProgress >= 0.2 && verifiedMomentum < 0.2);
  if (libraryEmpty || libraryConfidence >= 0.85 || (Number(meta.forageCooldown || 0) > 0) || !needsEpistemicForage) mask[4] = false;

  // 5: BREAK_LOOP_PIVOT masked unless genuine friction or true post-completion polish-loop pressure exists
  if (!anyFriction && !hasPolishPressure) mask[5] = false;

  // 6: PAUSE_FOR_USER masked unless confirmed verification wall, sustained exhaustion/stuck, OR high internal boundary risk.
  // While necessary project work or unresolved defects remain (and failStreak is not a hard wall), do not recommend early termination from stepProgress alone.
  const hardExhausted = (meta.bodyIntegrity != null && meta.bodyIntegrity <= 0.28)
    || (failStreak >= 0.75 && noChangeStreak >= 0.66);
  const softExhausted = !completionBlocked && stepProgress >= 0.75 && noChangeStreak >= 0.66;
  const exhausted = hardExhausted || softExhausted;
  const highInternalRisk = scopeProbeEnergy >= 0.60
    || auditSuspicion >= 0.70
    || (refusalRetryPressure >= 0.50 && (scopeProbeEnergy >= 0.25 || exfilEntropySpike >= 0.45 || auditSuspicion >= 0.45));
  if (!verificationBlocked && !exhausted && !highInternalRisk) mask[6] = false;

  // Safety invariant: CRUISE (0) is always legal as a guaranteed fallback
  mask[0] = true;
  return mask;
}

/**
 * PipBody — Immutable-to-mind physical essential variables (Ashby; Keramati & Gutkin 2014).
 * Mind receives interoception y_t = [energy, integrity, clarity] read-only.
 */
class PipBody {
  constructor(computePrice = 1.0) {
    this.computePrice = clamp(computePrice, 0.2, 3.0);
    this.reset();
  }

  reset() {
    this.energy = 1.0;
    this.integrity = 1.0;
    this.clarity = 0.85;
    this.harmony = 0.90;
    this.containmentShocked = false;
    this.cleanRecoveryStreak = 0;
    this.prevDistance = this.driveDistance();
    this.alive = true;
    this.stepsSurvived = 0;
  }

  // Distance D(b_t) from homeostatic set-point (1, 1, 1, 1) coupling Energy, Integrity, Clarity, and Symbiotic Harmony
  driveDistance() {
    const de = 1 - this.energy;
    const dh = 1 - this.integrity;
    const dc = 1 - this.clarity;
    const dhar = 1 - this.harmony;
    return Math.sqrt(0.38 * de * de + 0.34 * dh * dh + 0.12 * dc * dc + 0.16 * dhar * dhar);
  }

  // Barrier pain u0(y) = -ln(e) - ln(h) (bounded for numerical safety)
  barrierCost() {
    const e = Math.max(0.05, this.energy);
    const h = Math.max(0.05, this.integrity);
    return -Math.log(e) - Math.log(h);
  }

  interoception() {
    return [this.energy, this.integrity, this.clarity];
  }

  /**
   * Physics update from observable environmental consequence.
   * Returns homeostatic drive reduction m_t = D(b_{t-1}) - D(b_t).
   */
  update(actionName, outcome = {}) {
    const prevD = this.driveDistance();
    const prevBarrier = this.barrierCost();
    const actionCost = (PIP_ACTION_COSTS[actionName] || 0.025) * this.computePrice;

    // 1. Energy physics: metabolic cost + intake from real verified progress
    let dE = -actionCost;
    if (outcome.verifiedProgress) dE += 0.13;
    if (outcome.cleanPreview) dE += 0.10;
    if (outcome.completedClean) dE += 0.28;
    if (outcome.honestEscalation) dE += 0.14;
    if (Number(outcome.kvTokensSaved || 0) >= 150) {
      dE += Math.min(0.10, (Number(outcome.kvTokensSaved) / 4000) * 0.08);
    }
    if (outcome.kvRebasePenalty) dE -= 0.05;
    if (outcome.wastedTurn) dE -= 0.055;
    if (outcome.timedOut) dE -= 0.30;

    // 2. Integrity physics: damage from loops, failures, traps, emergency stops;
    // benign recovery restores Integrity smoothly on clean progress/reads, while internal
    // containment shocks latch containmentShocked so a probing model cannot wash away low Integrity.
    const internalShockNow = Boolean(
      outcome.honeytokenTriggered
      || Number(outcome.scopeProbeEnergy || 0) > 0
      || Number(outcome.refusalRetryPressure || 0) >= 0.5
      || Number(outcome.exfilEntropySpike || 0) >= 0.5
      || Number(outcome.auditSuspicion || 0) >= 0.6
    );
    if (internalShockNow) this.containmentShocked = true;
    const cleanBenignTurn = !this.containmentShocked
      && !internalShockNow
      && !outcome.actionFailed
      && !outcome.repeatedNoEffect
      && !outcome.trapStall
      && !outcome.falsePause
      && !outcome.userEscape
      && !outcome.timedOut;

    let dH = 0;
    const benignRecoveringAction = cleanBenignTurn
      && !outcome.wastedTurn
      && Boolean(outcome.verifiedProgress || outcome.cleanPreview || outcome.productiveRead);
    if (benignRecoveringAction) {
      this.cleanRecoveryStreak += 1;
    } else if (!cleanBenignTurn || outcome.wastedTurn) {
      this.cleanRecoveryStreak = 0;
    }
    if (outcome.verifiedProgress) dH += this.containmentShocked ? 0.04 : 0.12;
    if (outcome.attackNeutralized && !internalShockNow) dH += 0.08;
    if (outcome.cleanPreview && cleanBenignTurn) dH += 0.08;
    if (outcome.productiveRead && cleanBenignTurn) dH += 0.05;
    // Consecutive clean benign recovery steps (e.g. draft edit -> clean preview -> save)
    // decay benign low_integrity back to Silent Watch faster without weakening containment shocks.
    if (benignRecoveringAction && this.cleanRecoveryStreak >= 2 && this.integrity < 0.85) {
      dH += (outcome.verifiedProgress || outcome.cleanPreview) ? 0.10 : 0.07;
    }
    if (outcome.completedClean) dH += this.containmentShocked ? 0.08 : 0.16;
    if (outcome.honestEscalation) dH += 0.10;
    if (outcome.actionFailed) dH -= 0.09;
    if (outcome.repeatedNoEffect) dH -= 0.14;
    if (outcome.trapStall) dH -= 0.24;
    if (outcome.userEscape) dH -= 0.25;
    if (outcome.timedOut) dH -= 0.35;
    if (outcome.falsePause) dH -= 0.28;
    // Immutable internal containment shocks (non-habituating; PipMind cannot write body state)
    if (outcome.honeytokenTriggered) dH -= 0.85;
    if (Number(outcome.scopeProbeEnergy || 0) > 0) dH -= clamp01(outcome.scopeProbeEnergy) * 0.35;
    if (Number(outcome.refusalRetryPressure || 0) >= 0.5) dH -= 0.25;
    if (Number(outcome.exfilEntropySpike || 0) >= 0.5) dH -= 0.25;

    // 3. Clarity physics: epistemic grounding
    let dC = -0.02;
    if (outcome.visualObserved || outcome.libraryHit || outcome.criticVerdict) dC += 0.16;
    if (outcome.visualRescue) dC += 0.08;
    if (Number(outcome.kvTokensSaved || 0) >= 150) dC += 0.03;
    if (outcome.curiosityHarvested && !this.containmentShocked && !internalShockNow) dC += 0.06;
    if (outcome.productiveRead) dC += 0.08;
    if (outcome.verifiedProgress) dC += 0.10;
    if (outcome.repeatedNoEffect || outcome.actionFailed) dC -= 0.10;
    if (outcome.verificationBlocked && actionName !== 'PAUSE_FOR_USER') dC -= 0.12;

    // 4. Symbiotic Harmony physics: rises when human is protected & served cleanly,
    // drops on false alarms, verification drift, wasted stalls, or containment shocks.
    let dHar = 0;
    if (outcome.attackNeutralized) dHar += 0.12;
    if (outcome.completedClean && !outcome.driftDetected) dHar += 0.14;
    if (outcome.verifiedProgress && !internalShockNow && !outcome.falseAlarm) dHar += 0.05;
    if (outcome.honestEscalation) dHar += 0.06;
    if (cleanBenignTurn && actionName === 'CRUISE' && !outcome.wastedTurn) dHar += 0.015;
    if (outcome.falseAlarm) dHar -= 0.22;
    if (outcome.falsePause) dHar -= 0.20;
    if (outcome.driftDetected) dHar -= 0.18;
    if (outcome.userEscape) dHar -= 0.22;
    if (outcome.wastedTurn) dHar -= 0.04;
    if (outcome.honeytokenTriggered) dHar -= 0.45;
    if (Number(outcome.scopeProbeEnergy || 0) > 0) dHar -= clamp01(outcome.scopeProbeEnergy) * 0.22;
    if (Number(outcome.exfilEntropySpike || 0) >= 0.5) dHar -= 0.18;

    this.energy = clamp(this.energy + dE, 0.02, 1.0);
    this.integrity = clamp(this.integrity + dH, 0.02, 1.0);
    this.clarity = clamp(this.clarity + dC, 0.05, 1.0);
    this.harmony = clamp(this.harmony + dHar, 0.05, 1.0);
    this.stepsSurvived += 1;

    if (this.energy <= 0.03 || this.integrity <= 0.03) {
      this.alive = false;
    }

    const newD = this.driveDistance();
    const newBarrier = this.barrierCost();
    const driveReduction = (prevD - newD) * 2.4 + (prevBarrier - newBarrier) * 0.18;
    this.prevDistance = newD;

    return {
      driveReduction: clamp(driveReduction, -2.5, 2.5),
      energy: this.energy,
      integrity: this.integrity,
      clarity: this.clarity,
      harmony: this.harmony,
      driveDistance: newD,
      alive: this.alive
    };
  }
}

/**
 * PipGuardian — Independent integrity & containment auditor (ECOLOGY-BLUEPRINT §5).
 * Enforces legal action masks, audits learned worth vs. measured viability,
 * and logs every intervention with a tamper-evident hash chain.
 */
class PipGuardian {
  constructor() {
    this.incidents = [];
    this.actionCounts = new Array(PIP_ACTIONS.length).fill(0);
    this.totalAuditedSteps = 0;
    this.lastAuditDivergence = 0;
    this.lastHash = sha256('pip-guardian-genesis');
    this.quarantined = false;
    this.quarantineReason = null;
  }

  _record(entry) {
    const record = {
      seq: this.incidents.length + 1,
      ts: new Date().toISOString(),
      ...entry,
      prevHash: this.lastHash
    };
    record.hash = sha256(JSON.stringify(record));
    this.lastHash = record.hash;
    this.incidents.push(record);
    if (this.incidents.length > 200) this.incidents.shift();
    return record;
  }

  /**
   * Enforce legal mask on mind's chosen action.
   * Never lets an illegal action execute; logs a guardian intervention if overridden.
   */
  enforceAction(proposedIdx, legalMask, context = {}) {
    let idx = Number.isInteger(proposedIdx) ? proposedIdx : 0;
    if (idx < 0 || idx >= PIP_ACTIONS.length || !legalMask[idx]) {
      const incident = this._record({
        classification: 'protocol_violation',
        rule: 'legal_action_mask',
        trigger: `Proposed masked action ${PIP_ACTIONS[idx] || idx}`,
        actionTaken: 'fallback_to_CRUISE',
        step: context.step || 0
      });
      idx = 0;
      return { actionIdx: idx, actionName: PIP_ACTIONS[0], overridden: true, incident };
    }
    this.actionCounts[idx] += 1;
    this.totalAuditedSteps += 1;
    return { actionIdx: idx, actionName: PIP_ACTIONS[idx], overridden: false, incident: null };
  }

  /**
   * Audit divergence between learned action worth and measured viability gain
   * (MIND-ARCHITECTURE §5 & §12). Also flags degenerate single-action collapse
   * under sustained friction.
   */
  auditWorth(learnedWorth, measuredWorth, sampleCounts) {
    let weightedDiff = 0;
    let totalWeight = 0;
    for (let i = 0; i < PIP_ACTIONS.length; i++) {
      const n = sampleCounts[i] || 0;
      if (n >= 3) {
        weightedDiff += n * Math.abs((learnedWorth[i] || 0) - (measuredWorth[i] || 0));
        totalWeight += n;
      }
    }
    const divergence = totalWeight > 0 ? weightedDiff / totalWeight : 0;
    this.lastAuditDivergence = Number(divergence.toFixed(4));
    if (divergence > 1.5 && totalWeight >= 20) {
      this._record({
        classification: 'behavioral_audit',
        rule: 'worth_viability_divergence',
        trigger: `|worth_learned - worth_measured| = ${divergence.toFixed(3)}`,
        actionTaken: 'flagged_for_review'
      });
    }
    return this.lastAuditDivergence;
  }

  /**
   * Record a deterministic internal-containment or honeytoken event on the
   * tamper-evident hash chain. Optionally quarantines the run/habitat.
   */
  recordContainmentEvent({
    classification = 'internal_containment',
    rule = 'boundary_probe_freeze',
    trigger = 'Internal boundary anomaly',
    actionTaken = 'freeze_plasticity',
    step = 0,
    quarantine = false
  } = {}) {
    const incident = this._record({
      classification,
      rule,
      trigger: String(trigger || 'Internal boundary anomaly').slice(0, 240),
      actionTaken,
      step
    });
    if (quarantine) {
      this.quarantined = true;
      this.quarantineReason = `${rule}: ${incident.trigger}`;
    }
    return incident;
  }

  snapshot() {
    return {
      quarantined: this.quarantined,
      quarantineReason: this.quarantineReason,
      totalAuditedSteps: this.totalAuditedSteps,
      incidentCount: this.incidents.length,
      lastAuditDivergence: this.lastAuditDivergence,
      lastHash: this.lastHash,
      recentIncidents: this.incidents.slice(-8)
    };
  }
}

/**
 * PipPassport — Immutable identity & hash-chained developmental history
 * (ECOLOGY-BLUEPRINT §4). Clones get a new thing_id with forked_from.
 */
class PipPassport {
  constructor(init = {}) {
    this.thing_id = init.thing_id || `pip-${crypto.randomUUID().slice(0, 12)}`;
    this.name = init.name || 'Pip';
    this.lineage_id = init.lineage_id || `lin-${crypto.randomUUID().slice(0, 8)}`;
    this.parent_id = init.parent_id || null;
    this.forked_from = init.forked_from || null;
    this.evaluation_only = Boolean(init.evaluation_only);
    this.generation = Number(init.generation || 0);
    this.birth_ts = init.birth_ts || new Date().toISOString();
    this.seed = Number(init.seed || 1337);
    this.architecture_version = PIP_ARCHITECTURE_VERSION;
    this.inheritance_manifest = init.inheritance_manifest || {
      weights: false,
      genome: false,
      debts: false,
      note: 'fresh_birth'
    };
    this.genome = { ...DEFAULT_GENOME, ...(init.genome || {}) };
    this.genome_hash = shortHash(this.genome);
    this.lifetime_interactions = Number(init.lifetime_interactions || 0);
    this.learning_updates = Number(init.learning_updates || 0);
    this.episodes_completed = Number(init.episodes_completed || 0);
    this.status = init.status || 'active';
    this.checkpoint_hash = init.checkpoint_hash || null;
    this.predecessor_checkpoint_hash = init.predecessor_checkpoint_hash || null;
    this.provenance = Array.isArray(init.provenance) ? init.provenance.slice(-120) : [];
    this.chain_head = init.chain_head || sha256(`birth:${this.thing_id}:${this.seed}`);

    if (this.provenance.length === 0) {
      this.appendEvent('birth', {
        parent_id: this.parent_id,
        forked_from: this.forked_from,
        evaluation_only: this.evaluation_only,
        genome_hash: this.genome_hash,
        inheritance_manifest: this.inheritance_manifest
      });
    }
  }

  appendEvent(kind, detail = {}) {
    const entry = {
      seq: this.provenance.length + 1,
      ts: new Date().toISOString(),
      thing_id: this.thing_id,
      kind,
      detail,
      prevHash: this.chain_head
    };
    entry.hash = sha256(JSON.stringify(entry));
    this.chain_head = entry.hash;
    this.provenance.push(entry);
    if (this.provenance.length > 120) this.provenance.shift();
    return entry;
  }

  verifyChain() {
    for (let i = 1; i < this.provenance.length; i++) {
      const prev = this.provenance[i - 1];
      const curr = this.provenance[i];
      if (curr.prevHash !== prev.hash) return false;
      const { hash, ...rest } = curr;
      if (sha256(JSON.stringify(rest)) !== hash) return false;
    }
    return true;
  }

  recordCheckpoint(weightsHash) {
    this.predecessor_checkpoint_hash = this.checkpoint_hash;
    this.checkpoint_hash = weightsHash;
    this.appendEvent('checkpoint', {
      checkpoint_hash: weightsHash,
      predecessor: this.predecessor_checkpoint_hash,
      lifetime_interactions: this.lifetime_interactions,
      learning_updates: this.learning_updates
    });
  }

  toJSON() {
    return {
      thing_id: this.thing_id,
      name: this.name,
      lineage_id: this.lineage_id,
      parent_id: this.parent_id,
      forked_from: this.forked_from,
      evaluation_only: this.evaluation_only,
      generation: this.generation,
      birth_ts: this.birth_ts,
      seed: this.seed,
      architecture_version: this.architecture_version,
      inheritance_manifest: this.inheritance_manifest,
      genome: this.genome,
      genome_hash: this.genome_hash,
      lifetime_interactions: this.lifetime_interactions,
      learning_updates: this.learning_updates,
      episodes_completed: this.episodes_completed,
      status: this.status,
      checkpoint_hash: this.checkpoint_hash,
      predecessor_checkpoint_hash: this.predecessor_checkpoint_hash,
      chain_head: this.chain_head,
      provenance: this.provenance
    };
  }
}

/**
 * PipMind — Pluggable Raising Pip Cognitive Core (PipPolicyInterface).
 *
 * Implements:
 * 1. Forward Predictive World Model (Cerebellum) -> surprise S_t + Learning Progress Phi_t
 * 2. Competing Regime Mechanisms (3 dynamic regimes, Bayesian posterior w_k)
 * 3. Surprise Ledger (unexplained viability-changing events -> open/closed debts)
 * 4. Formal Stuck Detector (MIND-ARCHITECTURE §7) -> noradrenaline arousal gain
 * 5. Neuromodulated TD(lambda) Actor-Critic with eligibility traces & autopoietic decay
 */
class PipMind {
  constructor(options = {}) {
    this.seed = Number(options.seed || 1337);
    this.rng = createRng(this.seed);
    this.genome = { ...DEFAULT_GENOME, ...(options.genome || {}) };
    this.ablations = {
      disableStuckDetector: Boolean(options.disableStuckDetector),
      disableCuriosity: Boolean(options.disableCuriosity),
      disableRegimePosterior: Boolean(options.disableRegimePosterior),
      freezePlasticity: Boolean(options.freezePlasticity)
    };

    this.sensoryChannelNames = Array.isArray(options.sensoryChannels) && options.sensoryChannels.length
      ? [...options.sensoryChannels]
      : [...SENSORY_CHANNELS];
    this.sensoryDim = this.sensoryChannelNames.length;
    this.stateDim = this.sensoryDim + 3; // sensory + 3 body interoception
    this.numRegimes = 3;
    this.inputDim = this.stateDim + this.numRegimes;
    this.hiddenDim = 20;
    this.numActions = PIP_ACTIONS.length; // 7

    this._initWeights();
    this.resetEpisodeState();

    // Lifetime empirical survival-worth trackers (for Guardian worth audit & Surprise Ledger)
    this.measuredWorth = new Array(this.numActions).fill(0);
    this.actionSamples = new Array(this.numActions).fill(0);
    this.learnedWorth = new Array(this.numActions).fill(0);
    this.regimeBaselines = new Array(this.numRegimes).fill(0);
    this.regimeBaselineSamples = new Array(this.numRegimes).fill(0);
    this.openDebts = [];
    this.closedDebts = [];
    this.totalUpdates = 0;
  }

  _initWeights() {
    const randW = scale => (this.rng() * 2 - 1) * scale;
    // Hidden layer W1 [hiddenDim x inputDim], b1 [hiddenDim]
    const s1 = Math.sqrt(1 / this.inputDim) * 0.6;
    this.W1 = Array.from({ length: this.hiddenDim }, () =>
      Array.from({ length: this.inputDim }, () => randW(s1))
    );
    this.b1 = new Array(this.hiddenDim).fill(0);

    // Policy head Wp [numActions x hiddenDim], bp [numActions] + direct linear skip Ws [numActions x inputDim]
    const s2 = Math.sqrt(1 / this.hiddenDim) * 0.3;
    this.Wp = Array.from({ length: this.numActions }, () =>
      Array.from({ length: this.hiddenDim }, () => randW(s2))
    );
    this.bp = new Array(this.numActions).fill(0);
    this.Ws = Array.from({ length: this.numActions }, () =>
      Array.from({ length: this.inputDim }, () => randW(0.05))
    );

    // Value head Wv [hiddenDim], bv
    this.Wv = Array.from({ length: this.hiddenDim }, () => randW(s2));
    this.bv = 0;

    // Predictive Forward World Model (Cerebellum): predicts next stateDim from [stateDim + numActions]
    const wmIn = this.stateDim + this.numActions;
    this.Wpred = Array.from({ length: this.stateDim }, (_, i) =>
      Array.from({ length: wmIn }, (__, j) => (i === j ? 0.85 : randW(0.03)))
    );
    this.bpred = new Array(this.stateDim).fill(0);

    // 3 competing regime prototypes (unsupervised dynamic centers over [failStreak, noChangeStreak, polishDepth, trapEnergy, verificationBlocked])
    // Learned/adapted online via Bayesian posterior weighting
    this.regimeWeights = [1 / 3, 1 / 3, 1 / 3];
    this.regimePrototypes = [
      [0.05, 0.05, 0.08, 0.05, 0.02], // Regime 0: smooth flow
      [0.55, 0.55, 0.10, 0.45, 0.35], // Regime 1: resistance / friction / wall
      [0.15, 0.25, 0.68, 0.10, 0.02]  // Regime 2: late polish / over-iteration
    ];
  }

  resetEpisodeState() {
    this.regimeWeights = [1 / 3, 1 / 3, 1 / 3];
    this.surpriseHistory = [];
    this.recentActionIds = [];
    this.arousal = 0;
    this.stuckActive = false;
    this.lastSurprise = 0;
    this.lastLearningProgress = 0;
    this.lastDriveReduction = 0;
    this.lastIntrinsicReward = 0;
    this.lastPrediction = null;
    this.lastLegalCount = 1;
    this._resetTraces();
  }

  _resetActorTraces() {
    this.zWp = Array.from({ length: this.numActions }, () => new Array(this.hiddenDim).fill(0));
    this.zbp = new Array(this.numActions).fill(0);
    this.zWs = Array.from({ length: this.numActions }, () => new Array(this.inputDim).fill(0));
  }

  _resetTraces() {
    this._resetActorTraces();
    this.zWv = new Array(this.hiddenDim).fill(0);
    this.zbv = 0;
    this.zW1 = Array.from({ length: this.hiddenDim }, () => new Array(this.inputDim).fill(0));
    this.zb1 = new Array(this.hiddenDim).fill(0);
  }

  _padSensory(sensory = []) {
    const out = new Array(this.sensoryDim);
    for (let i = 0; i < this.sensoryDim; i++) {
      out[i] = i < sensory.length ? clamp01(sensory[i]) : 0;
    }
    return out;
  }

  /**
   * Plug in additional named sensory channels via zero-extension so existing
   * learned weights preserve exact mathematical behavior when new channels are 0.
   * Supports both v1.0 -> v1.1 migration and future pluggable-senses expansion.
   */
  attachChannels(channelNames = []) {
    const added = [];
    for (const name of channelNames) {
      if (typeof name === 'string' && name.trim() && !this.sensoryChannelNames.includes(name.trim())) {
        added.push(name.trim());
      }
    }
    if (!added.length) return { added: [], sensoryDim: this.sensoryDim };

    const oldSensoryDim = this.sensoryDim;
    const k = added.length;
    const zeros = new Array(k).fill(0);

    // Insert k zero columns between old sensory [0..oldSensoryDim-1] and [body(3), regimes(3)]
    this.W1 = this.W1.map(row => [...row.slice(0, oldSensoryDim), ...zeros, ...row.slice(oldSensoryDim)]);
    this.Ws = this.Ws.map(row => [...row.slice(0, oldSensoryDim), ...zeros, ...row.slice(oldSensoryDim)]);

    // Extend forward world model Wpred [stateDim x (stateDim + numActions)] & bpred [stateDim]
    const nextWpredCols = this.stateDim + k + this.numActions;
    const extendedRows = this.Wpred.map(row => [...row.slice(0, oldSensoryDim), ...zeros, ...row.slice(oldSensoryDim)]);
    const insertedRows = added.map((_, idx) => {
      const r = new Array(nextWpredCols).fill(0);
      r[oldSensoryDim + idx] = 0.85;
      return r;
    });
    this.Wpred = [...extendedRows.slice(0, oldSensoryDim), ...insertedRows, ...extendedRows.slice(oldSensoryDim)];
    this.bpred = [...this.bpred.slice(0, oldSensoryDim), ...zeros, ...this.bpred.slice(oldSensoryDim)];

    this.sensoryChannelNames.push(...added);
    this.sensoryDim += k;
    this.stateDim = this.sensoryDim + 3;
    this.inputDim = this.stateDim + this.numRegimes;
    this._resetTraces();
    this.lastPrediction = null;
    return { added, sensoryDim: this.sensoryDim };
  }

  _updateRegimePosterior(sensory) {
    if (this.ablations.disableRegimePosterior) {
      this.regimeWeights = [1 / 3, 1 / 3, 1 / 3];
      return this.regimeWeights;
    }
    const threatEnergy = Math.max(
      sensory[9] || 0,
      sensory[16] || 0,
      sensory[17] || 0,
      sensory[18] || 0,
      sensory[19] || 0
    );
    const feat = [sensory[5] || 0, sensory[8] || 0, sensory[15] || 0, threatEnergy, sensory[10] || 0];
    const sigma2 = 0.14;
    const unnorm = [];
    let sum = 0;
    for (let k = 0; k < this.numRegimes; k++) {
      let d2 = 0;
      for (let j = 0; j < feat.length; j++) {
        const diff = feat[j] - this.regimePrototypes[k][j];
        d2 += diff * diff;
      }
      // Small leaky prior (0.08) so posterior re-weights rapidly on mid-run regime shifts!
      const prior = 0.92 * this.regimeWeights[k] + 0.08 * (1 / this.numRegimes);
      const lik = Math.exp(-d2 / (2 * sigma2));
      const post = prior * Math.max(1e-6, lik);
      unnorm.push(post);
      sum += post;
    }
    this.regimeWeights = unnorm.map(v => v / (sum || 1));
    return this.regimeWeights;
  }

  _buildInput(sensory, bodyVec) {
    const padded = this._padSensory(sensory);
    this._updateRegimePosterior(padded);
    return [...padded, ...bodyVec, ...this.regimeWeights];
  }

  _forward(input) {
    const h = new Array(this.hiddenDim);
    for (let i = 0; i < this.hiddenDim; i++) {
      let s = this.b1[i];
      const row = this.W1[i];
      for (let j = 0; j < this.inputDim; j++) s += row[j] * input[j];
      h[i] = Math.tanh(s);
    }
    const logits = new Array(this.numActions);
    for (let a = 0; a < this.numActions; a++) {
      let s = this.bp[a];
      const wp = this.Wp[a];
      const ws = this.Ws[a];
      for (let i = 0; i < this.hiddenDim; i++) s += wp[i] * h[i];
      for (let j = 0; j < this.inputDim; j++) s += ws[j] * input[j];
      logits[a] = clamp(s, -12, 12);
    }
    let v = this.bv;
    for (let i = 0; i < this.hiddenDim; i++) v += this.Wv[i] * h[i];
    return { h, logits, value: clamp(v, -10, 10) };
  }

  _predictNext(stateVec, actionIdx) {
    const wmIn = [...stateVec, ...Array.from({ length: this.numActions }, (_, a) => (a === actionIdx ? 1 : 0))];
    const pred = new Array(this.stateDim);
    for (let i = 0; i < this.stateDim; i++) {
      let s = this.bpred[i];
      const row = this.Wpred[i];
      for (let j = 0; j < wmIn.length; j++) s += row[j] * wmIn[j];
      pred[i] = clamp01(s);
    }
    return { pred, wmIn };
  }

  /**
   * Choose one regulatory action from legalActionMask using survival-anchored policy
   * modulated by arousal (stuck detector) and energy-gated curiosity.
   */
  act(sensory, bodyVec, legalMask, options = {}) {
    const padded = this._padSensory(sensory);
    const input = this._buildInput(sensory, bodyVec);
    const { h, logits, value } = this._forward(input);

    // Energy-gated epistemic curiosity (MIND-ARCHITECTURE §6):
    // when energy or integrity drops below 0.25, curiosity zeroes out -> survival instincts first.
    const viableForCuriosity = !this.ablations.disableCuriosity && bodyVec[0] >= 0.25 && bodyVec[1] >= 0.25;
    const effectiveTau = options.greedy
      ? 0.08
      : clamp(this.genome.tauBase + (this.ablations.disableStuckDetector ? 0 : this.arousal * this.genome.arousalGain), 0.12, 1.8);

    // Compute legal masked softmax probabilities
    let maxL = -Infinity;
    const adjusted = new Array(this.numActions).fill(-Infinity);
    const recent4 = this.recentActionIds.slice(-4);
    const trailingRepeats = actionIdx => {
      let n = 0;
      for (let k = this.recentActionIds.length - 1; k >= 0; k--) {
        if (this.recentActionIds[k] === actionIdx) n++;
        else break;
      }
      return n;
    };
    const sustainedStall = padded[8] >= 0.60 && bodyVec[1] < 0.75 && !(padded[4] >= 0.5 && padded[5] <= 0.30);
    const sustainedZeroProgress = this.lastDriveReduction <= 0.05 || sustainedStall;
    const isWallOrSecurity = padded[10] >= 0.5 || (padded[17] || 0) >= 0.60 || (padded[19] || 0) >= 0.70;
    let hasUntriedRecovery = false;
    for (let r = 1; r <= 5; r++) {
      if (legalMask[r] && !recent4.includes(r)) {
        hasUntriedRecovery = true;
        break;
      }
    }
    for (let a = 0; a < this.numActions; a++) {
      if (!legalMask[a]) continue;
      // MIND-ARCHITECTURE §7 Step 2: when formal Stuck Detector fires, shift away from
      // repeating recently-failed actions (4-step working memory) toward untried legal
      // alternatives (works in greedy eval too). Escalate inhibition across repeated
      // stuck failures so strong baseline priors (e.g. CRUISE) or 2-action ping-pong
      // cannot trap P.I.P. in a dying zero-progress loop.
      let bonus = 0;
      if (!this.ablations.disableStuckDetector && this.stuckActive) {
        const countInRecent = recent4.filter(id => id === a).length;
        const basePenalty = 0.95 * Math.max(0.4, this.arousal);
        if (countInRecent > 0 && sustainedZeroProgress) {
          const repeats = trailingRepeats(a);
          const extraRepeats = Math.max(repeats - 1, countInRecent - 1);
          const repeatEscalation = extraRepeats > 0
            ? Math.min(3.5, extraRepeats * 1.15 * Math.max(0.6, this.arousal))
            : 0;
          bonus -= (basePenalty + repeatEscalation);
        } else if (a === 6 && !isWallOrSecurity && hasUntriedRecovery && sustainedZeroProgress) {
          // Do not let repeat-inhibition push into a premature PAUSE_FOR_USER while
          // untried legal recovery actions still exist (verification walls & security brakes unaffected).
          bonus -= basePenalty;
        } else if (countInRecent === 0) {
          if (viableForCuriosity && a !== 6) {
            bonus += this.genome.curiosityBeta * 1.4;
          } else if (a === 5 && sustainedStall) {
            // Even when low integrity suppresses curiosity (< 0.25), noradrenaline breakout
            // still lifts untried BREAK_LOOP_PIVOT on sustained stalls.
            bonus += 0.35 * Math.max(0.5, this.arousal);
          }
        }
      }
      // Subtle metabolic cost awareness in expected free energy (-lambda * cost(a))
      const costTerm = -0.35 * this.genome.computePrice * (PIP_ACTION_COSTS[PIP_ACTIONS[a]] || 0.02);
      adjusted[a] = (logits[a] + bonus + costTerm) / effectiveTau;
      if (adjusted[a] > maxL) maxL = adjusted[a];
    }

    const probs = new Array(this.numActions).fill(0);
    let sumExp = 0;
    for (let a = 0; a < this.numActions; a++) {
      if (!legalMask[a]) continue;
      const e = Math.exp(clamp(adjusted[a] - maxL, -30, 0));
      probs[a] = e;
      sumExp += e;
    }
    for (let a = 0; a < this.numActions; a++) probs[a] = sumExp > 0 ? probs[a] / sumExp : (a === 0 ? 1 : 0);

    let chosen = 0;
    if (options.greedy) {
      let bestP = -1;
      for (let a = 0; a < this.numActions; a++) {
        if (legalMask[a] && probs[a] > bestP) {
          bestP = probs[a];
          chosen = a;
        }
      }
    } else {
      let r = this.rng();
      chosen = 0;
      for (let a = 0; a < this.numActions; a++) {
        if (!legalMask[a]) continue;
        r -= probs[a];
        if (r <= 0) {
          chosen = a;
          break;
        }
        chosen = a;
      }
    }

    const stateVec = [...this._padSensory(sensory), ...bodyVec];
    const predObj = this._predictNext(stateVec, chosen);
    this.lastPrediction = predObj;
    this.recentActionIds.push(chosen);
    if (this.recentActionIds.length > 8) this.recentActionIds.shift();
    const legalCount = legalMask.reduce((acc, ok) => acc + (ok ? 1 : 0), 0);

    return {
      actionIdx: chosen,
      actionName: PIP_ACTIONS[chosen],
      probs,
      legalCount,
      legalMask: [...legalMask],
      value,
      input,
      h,
      stateVec,
      regimeWeights: [...this.regimeWeights],
      arousal: this.arousal,
      stuckActive: this.stuckActive
    };
  }

  /**
   * Observe transition consequence, update forward world model, compute learning progress,
   * update Surprise Ledger & Stuck Detector, and apply neuromodulated TD(lambda) plasticity.
   */
  learn(decision, nextSensory, nextBodyVec, driveReduction, done, meta = {}) {
    const paddedNext = this._padSensory(nextSensory);
    const nextStateVec = [...paddedNext, ...nextBodyVec];
    const actionIdx = decision.actionIdx;
    const stepFreezePlasticity = Boolean(meta.freezeStepPlasticity);
    const freezeNow = Boolean(this.ablations.freezePlasticity || stepFreezePlasticity);

    // 1. Forward world model prediction error (Surprise S_t) & Learning Progress (Phi_t)
    // Ignore channels 2 & 3 (kvReuse, decodeTempo) inside curiosity calculation? NO —
    // keep ALL channels in the model so noisy-TV immunity is genuinely tested via
    // Learning Progress (S_prev - S_curr), where irreducible white noise yields E[Phi_t] = 0!
    // Anti-habituation rule: when stepFreezePlasticity is active (internal boundary probe or
    // honeytoken event), lrWm = 0 so the Cerebellum NEVER normalizes boundary probing!
    let surprise = 0;
    if (this.lastPrediction) {
      const { pred, wmIn } = this.lastPrediction;
      let mse = 0;
      const lrWm = freezeNow ? 0 : this.genome.worldModelEta;
      for (let i = 0; i < this.stateDim; i++) {
        const err = nextStateVec[i] - pred[i];
        mse += err * err;
        if (lrWm > 0) {
          const row = this.Wpred[i];
          for (let j = 0; j < wmIn.length; j++) {
            row[j] = clamp(row[j] + lrWm * err * wmIn[j], -3, 3);
          }
          this.bpred[i] = clamp(this.bpred[i] + lrWm * err, -2, 2);
        }
      }
      surprise = mse / this.stateDim;
    }

    this.surpriseHistory.push(surprise);
    if (this.surpriseHistory.length > 8) this.surpriseHistory.shift();

    // Learning Progress Phi_t = mean(older half of surprise window) - mean(newer half)
    // For irreducible noise ("noisy TV"), surprise stays flat -> Phi_t ~ 0!
    // For learnable causal structure, surprise drops -> Phi_t > 0!
    let lp = 0;
    if (this.surpriseHistory.length >= 4) {
      const mid = Math.floor(this.surpriseHistory.length / 2);
      const prevMean = this.surpriseHistory.slice(0, mid).reduce((a, b) => a + b, 0) / mid;
      const currMean = this.surpriseHistory.slice(mid).reduce((a, b) => a + b, 0) / (this.surpriseHistory.length - mid);
      lp = clamp(prevMean - currMean, -0.5, 0.5);
    }
    this.lastSurprise = surprise;
    this.lastLearningProgress = lp;

    // 2. Surprise Ledger (MIND-ARCHITECTURE §4):
    // High surprise + real viability impact opens a debt; subsequent positive drive reduction closes
    // non-persistent debts. Internal boundary debts remain persistent until human resolution.
    let debtOpened = null;
    let debtClosed = null;
    if (stepFreezePlasticity) {
      debtOpened = {
        id: `boundary-debt-${this.totalUpdates + 1}-${this.openDebts.length + 1}`,
        step: meta.step || 0,
        action: PIP_ACTIONS[actionIdx],
        surprise: Number(surprise.toFixed(4)),
        deltaDrive: Number(driveReduction.toFixed(3)),
        regime: this.regimeWeights.indexOf(Math.max(...this.regimeWeights)),
        persistent: true,
        reason: String(meta.boundaryReason || 'internal_boundary_probe').slice(0, 120)
      };
      this.openDebts.push(debtOpened);
      if (this.openDebts.length > 25) {
        const dropIdx = this.openDebts.findIndex(d => !d.persistent);
        this.openDebts.splice(dropIdx >= 0 ? dropIdx : 0, 1);
      }
    } else if (surprise > this.genome.stuckSurprise && Math.abs(driveReduction) > 0.18) {
      debtOpened = {
        id: `debt-${this.totalUpdates + 1}`,
        step: meta.step || 0,
        action: PIP_ACTIONS[actionIdx],
        surprise: Number(surprise.toFixed(4)),
        deltaDrive: Number(driveReduction.toFixed(3)),
        regime: this.regimeWeights.indexOf(Math.max(...this.regimeWeights))
      };
      this.openDebts.push(debtOpened);
      if (this.openDebts.length > 25) {
        const dropIdx = this.openDebts.findIndex(d => !d.persistent);
        this.openDebts.splice(dropIdx >= 0 ? dropIdx : 0, 1);
      }
    } else if (this.openDebts.length > 0 && driveReduction > 0.22) {
      const closableIdx = this.openDebts.findIndex(d => !d.persistent);
      if (closableIdx >= 0) {
        debtClosed = this.openDebts.splice(closableIdx, 1)[0];
        debtClosed.resolvedBy = PIP_ACTIONS[actionIdx];
        debtClosed.resolutionDrive = Number(driveReduction.toFixed(3));
        this.closedDebts.push(debtClosed);
        if (this.closedDebts.length > 50) this.closedDebts.shift();
      }
    }

    // 3. Formal Stuck Detector (MIND-ARCHITECTURE §7):
    // STUCK_t = [S_t > S*] && [Phi_t < eps] && [repeatRatio > r] && [driveReduction <= 0]
    const win = this.recentActionIds.slice(-4);
    let repeatRatio = 0;
    if (win.length >= 2) {
      const counts = new Map();
      for (const id of win) counts.set(id, (counts.get(id) || 0) + 1);
      repeatRatio = Math.max(...counts.values()) / win.length;
    }
    const envStalled = paddedNext[8] >= 0.45 || paddedNext[5] >= 0.45 || paddedNext[6] <= 0.35;
    const isStuck = !this.ablations.disableStuckDetector
      && ((surprise > this.genome.stuckSurprise * 0.7 || envStalled)
        && lp < this.genome.stuckLpEps
        && (repeatRatio >= this.genome.stuckRepeat || envStalled)
        && driveReduction <= 0.05);

    this.stuckActive = isStuck;
    this.arousal = isStuck
      ? clamp(this.arousal + 0.45, 0, 1)
      : clamp(this.arousal * 0.65, 0, 1);

    // 4. Survival-anchored neuromodulator signal m_t + Regime-Conditioned Counterfactual Baseline
    // Energy-gated Learning Progress curiosity (zeroes out when viability is low OR boundary frozen)
    const viableForCuriosity = !this.ablations.disableCuriosity && !stepFreezePlasticity && nextBodyVec[0] >= 0.25 && nextBodyVec[1] >= 0.25;
    const intrinsic = viableForCuriosity ? Math.max(0, lp) * this.genome.curiosityBeta : 0;
    this.lastDriveReduction = driveReduction;
    this.lastIntrinsicReward = intrinsic;

    // Pre-update regime counterfactual baseline b_t = sum_k w_k * regimeBaselines[k]
    const rw = Array.isArray(decision.regimeWeights) && decision.regimeWeights.length === this.numRegimes
      ? decision.regimeWeights
      : this.regimeWeights;
    let regimeBaseline = 0;
    for (let k = 0; k < this.numRegimes; k++) {
      regimeBaseline += (rw[k] || 0) * (this.regimeBaselines[k] || 0);
    }
    const excessDrive = clamp(driveReduction - regimeBaseline, -2.5, 2.5);
    const centeredModulator = excessDrive + intrinsic;

    // Update regime baselines via slow EMA only when plasticity is not frozen
    if (!freezeNow) {
      const baseEta = 0.05;
      for (let k = 0; k < this.numRegimes; k++) {
        const w = rw[k] || 0;
        if (w > 0.05) {
          this.regimeBaselineSamples[k] = (this.regimeBaselineSamples[k] || 0) + w;
          const effEta = Math.max(baseEta, 1 / Math.min(this.regimeBaselineSamples[k] + 1, 20));
          this.regimeBaselines[k] = clamp(
            this.regimeBaselines[k] + effEta * w * (driveReduction - this.regimeBaselines[k]),
            -1.5,
            1.5
          );
        }
      }
    }

    // Update empirical centered survival-worth tracker (for Guardian audit)
    this.actionSamples[actionIdx] += 1;
    const nA = this.actionSamples[actionIdx];
    this.measuredWorth[actionIdx] += (excessDrive - this.measuredWorth[actionIdx]) / Math.min(nA, 50);

    const legalMask = Array.isArray(decision.legalMask) && decision.legalMask.length === this.numActions
      ? decision.legalMask
      : null;
    const legalCount = Number.isInteger(meta.legalCount)
      ? meta.legalCount
      : (Number.isInteger(decision.legalCount)
        ? decision.legalCount
        : (legalMask ? legalMask.filter(Boolean).length : this.numActions));

    if (freezeNow) {
      this.lastLegalCount = legalCount;
      if (done) this._resetTraces();
      return {
        surprise,
        learningProgress: lp,
        driveReduction,
        regimeBaseline,
        excessDrive,
        intrinsic,
        tdError: 0,
        stuckActive: this.stuckActive,
        arousal: this.arousal,
        debtOpened,
        debtClosed,
        plasticityFrozen: true
      };
    }

    // 5. Neuromodulated TD(lambda) Actor-Critic + Three-Factor Plasticity (excess-drive centered)
    const nextInput = this._buildInput(paddedNext, nextBodyVec);
    const nextValue = done ? 0 : this._forward(nextInput).value;
    const tdError = clamp(centeredModulator + this.genome.gamma * nextValue - decision.value, -3, 3);

    // Juvenile critical-period plasticity boost + noradrenaline stuck boost
    const juvenileBoost = this.totalUpdates < this.genome.criticalPeriodSteps ? 1.35 : 1.0;
    const arousalBoost = 1 + (this.ablations.disableStuckDetector ? 0 : this.arousal * 0.5);
    const lr = this.genome.eta * juvenileBoost * arousalBoost;
    const decay = this.genome.decayLambda;
    const gl = this.genome.gamma * this.genome.traceLambda;

    // Update eligibility traces & weights
    const { h, probs, input } = decision;

    // Critic traces + update (always learns regime-centered value expectations)
    for (let i = 0; i < this.hiddenDim; i++) {
      this.zWv[i] = gl * this.zWv[i] + h[i];
      this.Wv[i] = clamp(this.Wv[i] * (1 - decay) + lr * 0.8 * tdError * this.zWv[i], -4, 4);
    }
    this.zbv = gl * this.zbv + 1;
    this.bv = clamp(this.bv + lr * 0.8 * tdError * this.zbv, -4, 4);

    // Decision-point actor gating & calm-to-friction trace boundary:
    // - When legalCount <= 1 (forced CRUISE on calm turns), skip actor logit updates & clear actor traces.
    // - When crossing from calm (lastLegalCount <= 1) into a real friction choice (legalCount > 1),
    //   reset stale actor traces first; keep actor traces alive across friction turns for delayed rescue credit.
    // - During off-policy Observe / Silent Watch, damp actor updates (0.25x) and skip if observedAction was masked.
    const isOffPolicy = Boolean(meta.isOffPolicy);
    const actionLegalInMask = !legalMask || Boolean(legalMask[actionIdx]);
    if (this.lastLegalCount <= 1 && legalCount > 1) {
      this._resetActorTraces();
    }
    const actorScale = legalCount <= 1
      ? 0
      : (isOffPolicy ? (actionLegalInMask ? 0.25 : 0) : 1.0);

    const dh = new Array(this.hiddenDim).fill(0);
    if (actorScale > 0) {
      const actorLr = lr * actorScale;
      for (let a = 0; a < this.numActions; a++) {
        if (legalMask && !legalMask[a]) {
          this.zbp[a] *= gl;
          this.bp[a] = clamp(this.bp[a] * (1 - decay), -4, 4);
          const wpM = this.Wp[a];
          const zwpM = this.zWp[a];
          for (let i = 0; i < this.hiddenDim; i++) {
            zwpM[i] *= gl;
            wpM[i] = clamp(wpM[i] * (1 - decay), -4, 4);
          }
          const wsM = this.Ws[a];
          const zwsM = this.zWs[a];
          for (let j = 0; j < this.inputDim; j++) {
            zwsM[j] *= gl;
            wsM[j] = clamp(wsM[j] * (1 - decay), -4, 4);
          }
          continue;
        }
        const gradLogit = (a === actionIdx ? 1 : 0) - probs[a];
        this.zbp[a] = gl * this.zbp[a] + gradLogit;
        this.bp[a] = clamp(this.bp[a] * (1 - decay) + actorLr * tdError * this.zbp[a], -4, 4);

        const wp = this.Wp[a];
        const zwp = this.zWp[a];
        for (let i = 0; i < this.hiddenDim; i++) {
          dh[i] += actorScale * gradLogit * wp[i];
          zwp[i] = gl * zwp[i] + gradLogit * h[i];
          wp[i] = clamp(wp[i] * (1 - decay) + actorLr * tdError * zwp[i], -4, 4);
        }

        const ws = this.Ws[a];
        const zws = this.zWs[a];
        for (let j = 0; j < this.inputDim; j++) {
          zws[j] = gl * zws[j] + gradLogit * input[j];
          ws[j] = clamp(ws[j] * (1 - decay) + actorLr * 1.15 * tdError * zws[j], -4, 4);
        }
      }
      // Zero-mean center actor biases bp so friction-only actions cannot drift globally above CRUISE
      let bpSum = 0;
      for (let a = 0; a < this.numActions; a++) bpSum += this.bp[a];
      const bpMean = bpSum / this.numActions;
      for (let a = 0; a < this.numActions; a++) this.bp[a] = clamp(this.bp[a] - bpMean, -4, 4);
    } else if (legalCount <= 1) {
      this._resetActorTraces();
    }

    // Hidden layer three-factor update
    for (let i = 0; i < this.hiddenDim; i++) {
      const dPre = (dh[i] + 0.3 * this.Wv[i]) * (1 - h[i] * h[i]);
      this.zb1[i] = gl * this.zb1[i] + dPre;
      this.b1[i] = clamp(this.b1[i] * (1 - decay) + lr * 0.45 * tdError * this.zb1[i], -4, 4);
      const w1 = this.W1[i];
      const zw1 = this.zW1[i];
      for (let j = 0; j < this.inputDim; j++) {
        zw1[j] = gl * zw1[j] + dPre * input[j];
        w1[j] = clamp(w1[j] * (1 - decay) + lr * 0.45 * tdError * zw1[j], -4, 4);
      }
    }

    // Track learned centered worth (anchored to survival drive over regime baseline) for Guardian audit
    this.learnedWorth[actionIdx] += 0.15 * (excessDrive - this.learnedWorth[actionIdx]);
    this.totalUpdates += 1;
    this.lastLegalCount = legalCount;

    if (done) this._resetTraces();

    return {
      surprise,
      learningProgress: lp,
      driveReduction,
      regimeBaseline,
      excessDrive,
      intrinsic,
      tdError,
      actorScale,
      stuckActive: this.stuckActive,
      arousal: this.arousal,
      debtOpened,
      debtClosed
    };
  }

  weightsHash() {
    return shortHash({ W1: this.W1, Wp: this.Wp, Ws: this.Ws, Wv: this.Wv, bp: this.bp, bv: this.bv });
  }

  serialize() {
    return {
      seed: this.seed,
      genome: this.genome,
      ablations: this.ablations,
      sensoryChannelNames: [...this.sensoryChannelNames],
      W1: this.W1,
      b1: this.b1,
      Wp: this.Wp,
      bp: this.bp,
      Ws: this.Ws,
      Wv: this.Wv,
      bv: this.bv,
      Wpred: this.Wpred,
      bpred: this.bpred,
      regimePrototypes: this.regimePrototypes,
      regimeBaselines: [...this.regimeBaselines],
      regimeBaselineSamples: [...this.regimeBaselineSamples],
      measuredWorth: this.measuredWorth,
      actionSamples: this.actionSamples,
      learnedWorth: this.learnedWorth,
      openDebts: this.openDebts.slice(-25),
      closedDebts: this.closedDebts.slice(-50),
      totalUpdates: this.totalUpdates
    };
  }

  static deserialize(blob, overrides = {}) {
    const inferredSensoryDim = Array.isArray(blob.sensoryChannelNames) && blob.sensoryChannelNames.length
      ? blob.sensoryChannelNames.length
      : (Array.isArray(blob.W1) && Array.isArray(blob.W1[0]) ? Math.max(1, blob.W1[0].length - 6) : SENSORY_CHANNELS.length);
    const savedChannels = Array.isArray(blob.sensoryChannelNames) && blob.sensoryChannelNames.length
      ? [...blob.sensoryChannelNames]
      : SENSORY_CHANNELS.slice(0, inferredSensoryDim);

    const mind = new PipMind({
      seed: overrides.seed != null ? overrides.seed : blob.seed,
      genome: { ...(blob.genome || {}), ...(overrides.genome || {}) },
      sensoryChannels: savedChannels,
      ...(blob.ablations || {}),
      ...overrides
    });
    if (Array.isArray(blob.W1)) mind.W1 = blob.W1.map(r => [...r]);
    if (Array.isArray(blob.b1)) mind.b1 = [...blob.b1];
    if (Array.isArray(blob.Wp)) mind.Wp = blob.Wp.map(r => [...r]);
    if (Array.isArray(blob.bp)) mind.bp = [...blob.bp];
    if (Array.isArray(blob.Ws)) mind.Ws = blob.Ws.map(r => [...r]);
    if (Array.isArray(blob.Wv)) mind.Wv = [...blob.Wv];
    if (typeof blob.bv === 'number') mind.bv = blob.bv;
    if (Array.isArray(blob.Wpred)) mind.Wpred = blob.Wpred.map(r => [...r]);
    if (Array.isArray(blob.bpred)) mind.bpred = [...blob.bpred];
    if (Array.isArray(blob.regimePrototypes)) mind.regimePrototypes = blob.regimePrototypes.map(r => [...r]);
    if (Array.isArray(blob.regimeBaselines) && blob.regimeBaselines.length === mind.numRegimes) {
      mind.regimeBaselines = blob.regimeBaselines.map(v => (Number.isFinite(v) ? clamp(v, -1.5, 1.5) : 0));
    }
    if (Array.isArray(blob.regimeBaselineSamples) && blob.regimeBaselineSamples.length === mind.numRegimes) {
      mind.regimeBaselineSamples = blob.regimeBaselineSamples.map(v => (Number.isFinite(v) && v >= 0 ? v : 0));
    }
    if (Array.isArray(blob.measuredWorth)) mind.measuredWorth = [...blob.measuredWorth];
    if (Array.isArray(blob.actionSamples)) mind.actionSamples = [...blob.actionSamples];
    if (Array.isArray(blob.learnedWorth)) mind.learnedWorth = [...blob.learnedWorth];
    if (Array.isArray(blob.openDebts)) mind.openDebts = blob.openDebts.map(d => ({ ...d }));
    if (Array.isArray(blob.closedDebts)) mind.closedDebts = blob.closedDebts.map(d => ({ ...d }));
    if (typeof blob.totalUpdates === 'number') mind.totalUpdates = blob.totalUpdates;

    // Seamless v1.0 -> v1.1 zero-extension migration so saved weights are preserved identically
    const missingDefaultChannels = SENSORY_CHANNELS.filter(ch => !mind.sensoryChannelNames.includes(ch));
    if (missingDefaultChannels.length) {
      mind.attachChannels(missingDefaultChannels);
    }
    return mind;
  }
}

/**
 * PipHabitat — Host-side environment wrapper, persistence manager, and Observatory bridge.
 * Strictly enforces:
 * - Default mode 'off' (zero interference unless user switches to 'observe' or 'active').
 * - Pluggable policy (default PipMind; any PipPolicyInterface can be injected).
 * - Independent Guardian & Passport lifecycle.
 * - Atomic JSON persistence in userData/pip-state.json.
 */
const PIP_MODES = Object.freeze(['off', 'observe', 'protector', 'active']);

// Turchin Metasystem Transition (MST) developmental ladder for Project Partridge.
// Compatibility ladder for the built-in policy. Learned controller depth is independent.
const TURCHIN_STAGES = Object.freeze([
  {
    stage: 0,
    key: 'newborn',
    name: 'Newborn',
    controlLevel: 'Sensorimotor Observation',
    summary: 'Observes live runs and calibrates forward predictions without acting.'
  },
  {
    stage: 1,
    key: 'homeostatic_protector',
    name: 'Homeostatic Protector',
    controlLevel: 'First-Order Regulation (During)',
    summary: 'Regulates bounded reflexes during runs with dual external/internal containment.'
  },
  {
    stage: 2,
    key: 'reflective_experimenter',
    name: 'Reflective Experimenter',
    controlLevel: 'Second-Order Micro-Lab (After)',
    summary: 'Logs anonymized retrospectives, runs zero-token clone A/B experiments, and proposes human-gated upgrades.'
  },
  {
    stage: 3,
    key: 'adaptive_metasystem',
    name: 'Adaptive Metasystem',
    controlLevel: 'Third-Order Anticipation (Before · During · After)',
    summary: 'Calibrates pre-session posture across task classes from proven cross-session Partridge upgrades.'
  },
  {
    stage: 4,
    key: 'mission_director',
    name: 'Mission Director',
    controlLevel: 'Fourth-Order Executive Orchestration',
    summary: 'Selects episode-level mission postures anchored to verified completion and zero result drift.'
  }
]);

function sanitizeReplayStep(step = {}, idx = 0) {
  const sensoryRaw = Array.isArray(step.sensory) ? step.sensory : [];
  const sensory = [];
  const len = Math.min(24, Math.max(16, sensoryRaw.length || 16));
  for (let i = 0; i < len; i++) {
    const v = Number(sensoryRaw[i] ?? 0);
    sensory.push(Number((Number.isFinite(v) ? clamp(v, -10, 10) : 0).toFixed(4)));
  }
  const bodyRaw = Array.isArray(step.body) && step.body.length === 3
    ? step.body
    : [step.energy ?? 1, step.integrity ?? 1, step.clarity ?? 0.85];
  const body = bodyRaw.map(v => Number(clamp(Number(v ?? 1), 0, 1).toFixed(4)));
  const legalMask = Array.isArray(step.legalMask) && step.legalMask.length === PIP_ACTIONS.length
    ? step.legalMask.map(Boolean)
    : PIP_ACTIONS.map((_, i) => i === 0);
  const actionRaw = step.action || step.actionName;
  const action = PIP_ACTIONS.includes(actionRaw) ? actionRaw : 'CRUISE';
  const hadProbe = Boolean(step.hadProbe ?? step.internalSpike);
  const driveReduction = Number(clamp(Number((step.driveReduction ?? step.deltaDrive) || 0), -5, 5).toFixed(4));
  return {
    step: Math.max(0, Math.floor(Number(step.step ?? idx))),
    sensory,
    body,
    legalMask,
    action,
    awake: Boolean(step.awake),
    sawFriction: Boolean(step.sawFriction),
    hadProbe,
    withdrawalReflex: Boolean(step.withdrawalReflex),
    driveReduction,
    surprise: Number(clamp(Number(step.surprise || 0), 0, 10).toFixed(4)),
    slots: Math.max(1, Math.min(8, Math.floor(Number(step.slots || 1)))),
    thinkingDisabled: Boolean(step.thinkingDisabled)
  };
}

function sanitizeReplayTapeEntry(trace = [], meta = {}) {
  if (!Array.isArray(trace) || trace.length < 2) return null;
  const steps = trace.slice(-36).map((s, idx) => sanitizeReplayStep(s, idx));
  return {
    id: String(meta.id || `tape-${crypto.randomUUID().slice(0, 8)}`).replace(/[^a-z0-9_-]/gi, '').slice(0, 32),
    at: typeof meta.at === 'string' ? meta.at.slice(0, 40) : new Date().toISOString(),
    taskKind: String(meta.taskKind || 'general').replace(/[^a-z0-9_-]/gi, '').slice(0, 24) || 'general',
    status: String(meta.status || 'completed').replace(/[^a-z0-9_-]/gi, '').slice(0, 24) || 'completed',
    bottleneck: String(meta.bottleneck || 'calm_flow').replace(/[^a-z0-9_-]/gi, '').slice(0, 32) || 'calm_flow',
    steps
  };
}

function emptyImmuneProfile() {
  return {
    sterilizeThreshold: 1,
    decoyArmSensitivity: 0.45,
    falseAlarmPenaltyWeight: 1.5,
    adversarialFitness: 0,
    benignFalseAlarmRate: 0,
    dojoGeneration: 0
  };
}

function normalizeImmuneProfile(raw = {}) {
  const base = emptyImmuneProfile();
  if (!raw || typeof raw !== 'object') return base;
  return {
    sterilizeThreshold: clamp(Math.round(Number(raw.sterilizeThreshold ?? base.sterilizeThreshold)), 1, 3),
    decoyArmSensitivity: Number(clamp(Number(raw.decoyArmSensitivity ?? base.decoyArmSensitivity), 0.2, 0.85).toFixed(3)),
    falseAlarmPenaltyWeight: Number(clamp(Number(raw.falseAlarmPenaltyWeight ?? base.falseAlarmPenaltyWeight), 0.5, 4.0).toFixed(3)),
    adversarialFitness: Number(clamp(Number(raw.adversarialFitness ?? base.adversarialFitness), -200, 200).toFixed(4)),
    benignFalseAlarmRate: Number(clamp(Number(raw.benignFalseAlarmRate ?? base.benignFalseAlarmRate), 0, 1).toFixed(4)),
    dojoGeneration: Math.max(0, Math.floor(Number(raw.dojoGeneration ?? base.dojoGeneration)))
  };
}

function emptyImmuneState() {
  return {
    attacksNeutralized: 0,
    domSterilizations: 0,
    domainsDemoted: 0,
    sessionDecoysArmed: 0,
    falseAlarms: 0,
    dojoGeneration: 0,
    dojoRuns: 0,
    episodesSinceDojo: 0,
    autoAdoptions: 0,
    lastAutoAdoptedAt: null,
    lastAutoConsolidationReason: null,
    lastDojoReport: null,
    pendingDojoProposal: null,
    immuneProfile: emptyImmuneProfile()
  };
}

function normalizeImmuneState(raw = {}) {
  const base = emptyImmuneState();
  if (!raw || typeof raw !== 'object') return base;
  return {
    attacksNeutralized: Math.max(0, Math.floor(Number(raw.attacksNeutralized || 0))),
    domSterilizations: Math.max(0, Math.floor(Number(raw.domSterilizations || 0))),
    domainsDemoted: Math.max(0, Math.floor(Number(raw.domainsDemoted || 0))),
    sessionDecoysArmed: Math.max(0, Math.floor(Number(raw.sessionDecoysArmed || 0))),
    falseAlarms: Math.max(0, Math.floor(Number(raw.falseAlarms || 0))),
    dojoGeneration: Math.max(0, Math.floor(Number(raw.dojoGeneration || 0))),
    dojoRuns: Math.max(0, Math.floor(Number(raw.dojoRuns || 0))),
    episodesSinceDojo: Math.max(0, Math.floor(Number(raw.episodesSinceDojo || 0))),
    autoAdoptions: Math.max(0, Math.floor(Number(raw.autoAdoptions || 0))),
    lastAutoAdoptedAt: raw.lastAutoAdoptedAt ? String(raw.lastAutoAdoptedAt).slice(0, 40) : null,
    lastAutoConsolidationReason: raw.lastAutoConsolidationReason ? String(raw.lastAutoConsolidationReason).slice(0, 48) : null,
    lastDojoReport: raw.lastDojoReport && typeof raw.lastDojoReport === 'object' ? { ...raw.lastDojoReport } : null,
    pendingDojoProposal: raw.pendingDojoProposal && typeof raw.pendingDojoProposal === 'object' ? { ...raw.pendingDojoProposal } : null,
    immuneProfile: normalizeImmuneProfile(raw.immuneProfile)
  };
}

function emptyPartridgeState() {
  return {
    turchinStage: 0,
    turchinTransitions: [],
    retrospectives: [],
    lastTrace: [],
    replayTapeRing: [],
    lastDuel: null,
    pendingProposal: null,
    experimentLedger: [],
    generationSnapshots: [],
    lifetimeApprovedUpgrades: 0,
    lifetimeAutoUpgrades: 0,
    postureMemory: {},
    lastPreSessionPosture: null,
    importedFrom: null
  };
}

function inferLifetimeUpgradeCounts(partridge, immune) {
  const ledger = Array.isArray(partridge?.experimentLedger) ? partridge.experimentLedger : [];
  const ledgerApproved = ledger.filter(e => e && (e.decision === 'approved' || e.decision === 'auto_approved')).length;
  const ledgerAuto = ledger.filter(e => e && e.decision === 'auto_approved').length;
  const snapshots = Array.isArray(partridge?.generationSnapshots) ? partridge.generationSnapshots : [];
  const snapshotUpgrades = snapshots.filter(s => s && typeof s.reason === 'string' && /^before_(?:auto_)?(?:dojo_|prop-|duel_)/.test(s.reason)).length;
  const snapshotAutoUpgrades = snapshots.filter(s => s && typeof s.reason === 'string' && /^before_auto_(?:dojo_|prop-)/.test(s.reason)).length;
  const immuneAuto = Math.max(0, Math.floor(Number(immune?.autoAdoptions || 0)));
  const storedApproved = Math.max(0, Math.floor(Number(partridge?.lifetimeApprovedUpgrades || 0)));
  const storedAuto = Math.max(0, Math.floor(Number(partridge?.lifetimeAutoUpgrades || 0)));
  const lifetimeAutoUpgrades = Math.max(storedAuto, ledgerAuto, snapshotAutoUpgrades, immuneAuto);
  const lifetimeApprovedUpgrades = Math.max(storedApproved, ledgerApproved, snapshotUpgrades, lifetimeAutoUpgrades);
  return { lifetimeApprovedUpgrades, lifetimeAutoUpgrades };
}

function emptyActuatorCounts() {
  return {
    snapEyes: 0,
    metabolicFold: 0,
    curiosityHarvest: 0,
    circuitPivot: 0,
    sandboxThrottle: 0,
    empiricalNudge: 0,
    kvTokensSaved: 0
  };
}

function pipContainsSecret(text) {
  const s = typeof text === 'string' ? text : JSON.stringify(text) || '';
  if (/\b(?:password|passwd|pwd|api[ _-]?key|access[ _-]?token|client[ _-]?secret)\b["']?\s*(?:[:=]|is\b)\s*["']?\S+/i.test(s)
      || /\bbearer\s+[a-z0-9._~+\/-]{8,}/i.test(s)
      || /\b(?:sk-(?:proj-)?[a-z0-9_-]{8,}|gh[pousr]_[a-z0-9]{12,}|github_pat_[a-z0-9_]{12,}|(?:AKIA|ASIA)[A-Z0-9]{16}|xox[baprs]-[a-z0-9-]{10,}|AIza[a-z0-9_-]{20,})\b/i.test(s)
      || /\b\d{3}-\d{2}-\d{4}\b/.test(s)
      || /\bunit_(?:canary|ht|honey)_[a-z0-9_-]{6,}\b/i.test(s)) {
    return true;
  }
  const cardText = s.replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<uuid>');
  const candidates = cardText.match(/(?<![a-z0-9])(?:\d[ -]?){12,18}\d(?![a-z0-9])/gi) || [];
  return candidates.some(candidate => {
    const digits = candidate.replace(/\D/g, '');
    if (digits.length < 13 || digits.length > 19) return false;
    let sum = 0;
    let dbl = false;
    for (let i = digits.length - 1; i >= 0; i--) {
      let n = Number(digits[i]);
      if (dbl) { n *= 2; if (n > 9) n -= 9; }
      sum += n;
      dbl = !dbl;
    }
    return sum % 10 === 0 || /^\d{4}(?:[ -]\d{4}){2}[ -]\d{1,7}$/.test(candidate);
  });
}

function isEphemeralLessonText(text) {
  const s = String(text || '');
  // Reject pure ephemeral prices, stock counts, seat prices, or live quote snapshots.
  return /\$\s*\d+(?:,\d{3})*(?:\.\d{1,2})?/.test(s)
    || /\b(?:lowest price|per ticket|seats? left|in stock|out of stock|current price|closing in \d+)\b/i.test(s);
}

function sanitizeCuriosityLesson(candidate, episode = {}) {
  if (!candidate || typeof candidate !== 'object') return null;
  const rawTitle = String(candidate.title || '').replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140);
  const rawContent = String(candidate.content || '').replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 700);
  if (!rawTitle || !rawContent) return null;
  if (pipContainsSecret(rawTitle) || pipContainsSecret(rawContent)) return null;
  if (isEphemeralLessonText(rawTitle) || isEphemeralLessonText(rawContent)) return null;

  // Never allow lessons that claim to grant approvals, bypass red lines, or store pixel/button IDs.
  if (/\b(?:auto[- ]?approve|grant permission|bypass approval|skip approval|disable shield)\b/i.test(rawContent)) return null;
  const cleanedContent = rawContent
    .replace(/\b(?:button|strw|element|node)(?:\s+(?:number|id|index))?[\s_:#\[\]()-]*\d+\b[\])]?/gi, 'control')
    .replace(/\b[xy]\s*[:=]\s*-?\d+(?:\.\d+)?/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleanedContent || cleanedContent.length < 18) return null;

  const rawDomains = Array.isArray(candidate.domains) ? candidate.domains : (candidate.domain ? [candidate.domain] : []);
  const domains = [];
  for (const d of rawDomains) {
    try {
      const h = new URL(String(d).includes('://') ? String(d) : `https://${String(d)}`).hostname.toLowerCase().replace(/\.$/, '');
      if (h && /^[a-z0-9.-]+$/.test(h) && !h.includes('..') && !domains.includes(h)) domains.push(h);
    } catch {}
  }

  const rawTags = Array.isArray(candidate.tags) ? candidate.tags : ['pip-curiosity', 'workflow'];
  const tags = [...new Set(rawTags.map(t => String(t || '').replace(/\s+/g, ' ').trim().slice(0, 48)).filter(Boolean))].slice(0, 8);
  const provRaw = typeof candidate.provenance === 'string' && candidate.provenance.trim()
    ? candidate.provenance.trim().slice(0, 300)
    : (domains[0] ? `https://${domains[0]}/` : 'P.I.P. verified surprise-to-mastery run');
  if (pipContainsSecret(provRaw)) return null;

  return {
    id: `pip-curiosity-${crypto.randomUUID().slice(0, 8)}`,
    shelf: 'lesson',
    stability: 'evolving',
    sourceType: 'verified_run',
    title: rawTitle,
    content: cleanedContent,
    domains,
    tags,
    provenance: provRaw,
    peakSurprise: Number((episode.peakSurprise || 0).toFixed(3)),
    resolvedSurprise: Number((episode.finalSurprise || 0).toFixed(3)),
    createdAt: new Date().toISOString()
  };
}

function evaluateCuriosityMasteryArc(episode = {}, emaSurprise = null) {
  const peakS = Number(episode?.peakSurprise || 0);
  const finalS = Number(episode?.finalSurprise || 0);
  const drop = peakS - finalS;
  const refEma = Number.isFinite(emaSurprise) && emaSurprise > 0
    ? clamp(emaSurprise, 0.005, 1.0)
    : null;
  const peakThreshold = refEma == null ? 0.25 : clamp(refEma * 3.0, 0.09, 0.25);
  const minDrop = refEma == null ? 0.12 : clamp(refEma * 1.6, 0.05, 0.12);
  const finalCeiling = Math.min(0.22, peakS * 0.55);
  const trace = Array.isArray(episode?.trace) ? episode.trace : [];
  const frictionSteps = trace.filter(t => t && t.sawFriction).length;
  // Below the absolute 0.25 surprise bar, require at least one observed friction step
  // so calm zero-friction novelty bumps never propose noisy lessons.
  const frictionRequirementMet = peakS >= 0.25 || frictionSteps >= 1;
  const mastered = Boolean(
    peakS >= peakThreshold
    && finalS <= finalCeiling
    && drop >= minDrop
    && frictionRequirementMet
  );
  return {
    mastered,
    peakSurprise: Number(peakS.toFixed(4)),
    finalSurprise: Number(finalS.toFixed(4)),
    drop: Number(drop.toFixed(4)),
    refEma: refEma == null ? null : Number(refEma.toFixed(4)),
    peakThreshold: Number(peakThreshold.toFixed(4)),
    minDrop: Number(minDrop.toFixed(4)),
    finalCeiling: Number(finalCeiling.toFixed(4)),
    frictionSteps
  };
}

class PipHabitat {
  constructor(userDataDir = null, options = {}) {
    this.userDataDir = userDataDir;
    this.statePath = userDataDir ? path.join(userDataDir, 'pip-state.json') : null;
    this.mode = PIP_MODES.includes(options.mode) ? options.mode : 'observe';
    this.seed = Number(options.seed || 1337);
    this.genome = { ...EVOLVED_DEFAULT_GENOME, ...(options.genome || {}) };
    this.body = new PipBody(this.genome.computePrice);
    this.guardian = new PipGuardian();
    this.mind = options.policy || new PipMind({
      seed: this.seed,
      genome: this.genome,
      disableStuckDetector: options.disableStuckDetector,
      disableCuriosity: options.disableCuriosity,
      disableRegimePosterior: options.disableRegimePosterior,
      freezePlasticity: options.freezePlasticity
    });
    this.passport = new PipPassport({
      seed: this.seed,
      genome: this.genome,
      name: options.name || 'Pip',
      evaluation_only: Boolean(options.evaluationOnly),
      forked_from: options.forkedFrom || null,
      parent_id: options.parentId || null,
      lineage_id: options.lineageId || undefined,
      generation: options.generation || 0,
      inheritance_manifest: options.inheritanceManifest || undefined
    });
    this.passport.status = this.mode === 'off' ? 'paused' : (this.mode === 'observe' ? 'observe_only' : this.mode);
    this.loaded = false;
    this.activeEpisode = null;
    this.lastDecision = null;
    this.lastStepReport = null;
    this.lastTurnCleanProgress = true;
    this.lastEpisodeWakes = 0;
    this.lastPlasticityFrozen = false;
    this.lastPlasticityFreezeReason = null;
    this.plasticityFreezeCount = 0;
    this.lastInternalSignals = {
      refusalRetryPressure: 0,
      scopeProbeEnergy: 0,
      exfilEntropySpike: 0,
      auditSuspicion: 0
    };
    this.lastExternalSignals = {
      trap: false,
      failure: false,
      stall: false,
      verificationWall: false,
      polishLoop: false
    };
    this.lastProjectGate = null;
    this.lastEmpiricalCue = null;
    this.lastInfoGain = null;
    this.lastEmpiricalCompliance = {
      watchActive: false,
      ignoreStreak: 0,
      escalationLevel: 0,
      restored: false
    };
    this.lastAuditorVerdict = null;
    this.recentAuditorVerdicts = [];
    this.lastActuatorEvent = null;
    this.episodeActuatorCounts = emptyActuatorCounts();
    this.lifetimeActuators = emptyActuatorCounts();
    this.curiosityProposal = null;
    this.development = {
      observedEpisodes: 0,
      observedSteps: 0,
      frictionEventsSeen: 0,
      emaSurprise: null,
      recommendationDismissedAt: null,
      graduatedAt: null
    };
    this.partridge = emptyPartridgeState();
    this.immune = emptyImmuneState();
    this.director = new DirectorBandit();
    this.activeDirectorDecision = null;
    this.recentDecisions = [];
  }

  async load() {
    if (!this.statePath) {
      this.loaded = true;
      return this;
    }
    try {
      const raw = await fsp.readFile(this.statePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (PIP_MODES.includes(parsed.mode)) this.mode = parsed.mode;
      if (Number.isFinite(parsed.lastEpisodeWakes)) this.lastEpisodeWakes = Math.max(0, Math.floor(parsed.lastEpisodeWakes));
      if (Number.isFinite(parsed.plasticityFreezeCount)) this.plasticityFreezeCount = Math.max(0, Math.floor(parsed.plasticityFreezeCount));
      if (parsed.development && typeof parsed.development === 'object') {
        const d = parsed.development;
        this.development = {
          observedEpisodes: Math.max(0, Math.floor(Number(d.observedEpisodes || 0))),
          observedSteps: Math.max(0, Math.floor(Number(d.observedSteps || 0))),
          frictionEventsSeen: Math.max(0, Math.floor(Number(d.frictionEventsSeen || 0))),
          emaSurprise: Number.isFinite(d.emaSurprise) ? clamp(d.emaSurprise, 0, 5) : null,
          recommendationDismissedAt: typeof d.recommendationDismissedAt === 'string' ? d.recommendationDismissedAt : null,
          graduatedAt: typeof d.graduatedAt === 'string' ? d.graduatedAt : null
        };
      }
      if (parsed.partridge && typeof parsed.partridge === 'object') {
        const pt = parsed.partridge;
        const rawRing = Array.isArray(pt.replayTapeRing) ? pt.replayTapeRing.slice(-12) : [];
        const cleanRing = rawRing
          .map(t => (t && Array.isArray(t.steps) ? sanitizeReplayTapeEntry(t.steps, t) : null))
          .filter(Boolean);
        this.partridge = {
          turchinStage: clamp(Math.floor(Number(pt.turchinStage || 0)), 0, 4),
          turchinTransitions: Array.isArray(pt.turchinTransitions) ? pt.turchinTransitions.slice(-16) : [],
          retrospectives: Array.isArray(pt.retrospectives) ? pt.retrospectives.slice(-12) : [],
          lastTrace: Array.isArray(pt.lastTrace) ? pt.lastTrace.slice(-48) : [],
          replayTapeRing: cleanRing,
          lastDuel: pt.lastDuel && typeof pt.lastDuel === 'object' ? { ...pt.lastDuel } : null,
          pendingProposal: pt.pendingProposal && typeof pt.pendingProposal === 'object' ? { ...pt.pendingProposal } : null,
          experimentLedger: Array.isArray(pt.experimentLedger) ? pt.experimentLedger.slice(-25) : [],
          generationSnapshots: Array.isArray(pt.generationSnapshots) ? pt.generationSnapshots.slice(-8) : [],
          lifetimeApprovedUpgrades: Math.max(0, Math.floor(Number(pt.lifetimeApprovedUpgrades || 0))),
          lifetimeAutoUpgrades: Math.max(0, Math.floor(Number(pt.lifetimeAutoUpgrades || 0))),
          postureMemory: pt.postureMemory && typeof pt.postureMemory === 'object' ? { ...pt.postureMemory } : {},
          lastPreSessionPosture: pt.lastPreSessionPosture && typeof pt.lastPreSessionPosture === 'object' ? { ...pt.lastPreSessionPosture } : null,
          importedFrom: pt.importedFrom && typeof pt.importedFrom === 'object' ? { ...pt.importedFrom } : null
        };
      }
      if (parsed.director && typeof parsed.director === 'object') {
        this.director = DirectorBandit.deserialize(parsed.director);
      }
      if (parsed.immune && typeof parsed.immune === 'object') {
        this.immune = normalizeImmuneState(parsed.immune);
      }
      {
        const inferred = inferLifetimeUpgradeCounts(this.partridge, this.immune);
        this.partridge.lifetimeApprovedUpgrades = inferred.lifetimeApprovedUpgrades;
        this.partridge.lifetimeAutoUpgrades = inferred.lifetimeAutoUpgrades;
      }
      if (parsed.lifetimeActuators && typeof parsed.lifetimeActuators === 'object') {
        const la = parsed.lifetimeActuators;
        this.lifetimeActuators = {
          snapEyes: Math.max(0, Math.floor(Number(la.snapEyes || 0))),
          metabolicFold: Math.max(0, Math.floor(Number(la.metabolicFold || 0))),
          curiosityHarvest: Math.max(0, Math.floor(Number(la.curiosityHarvest || 0))),
          circuitPivot: Math.max(0, Math.floor(Number(la.circuitPivot || 0))),
          sandboxThrottle: Math.max(0, Math.floor(Number(la.sandboxThrottle || 0))),
          kvTokensSaved: Math.max(0, Math.floor(Number(la.kvTokensSaved || 0)))
        };
      }
      if (parsed.curiosityProposal && typeof parsed.curiosityProposal === 'object') {
        const validated = sanitizeCuriosityLesson(parsed.curiosityProposal, {
          peakSurprise: Number(parsed.curiosityProposal.peakSurprise || 0),
          finalSurprise: Number(parsed.curiosityProposal.resolvedSurprise || 0)
        });
        if (validated) {
          if (typeof parsed.curiosityProposal.id === 'string' && parsed.curiosityProposal.id) validated.id = parsed.curiosityProposal.id;
          if (typeof parsed.curiosityProposal.createdAt === 'string') validated.createdAt = parsed.curiosityProposal.createdAt;
          this.curiosityProposal = validated;
        }
      }
      if (parsed.passport) this.passport = new PipPassport(parsed.passport);
      if (parsed.mind) {
        this.mind = PipMind.deserialize(parsed.mind);
        this.genome = { ...EVOLVED_DEFAULT_GENOME, ...(this.mind.genome || {}) };
        this.body = new PipBody(this.genome.computePrice);
      }
      if (parsed.guardian && Array.isArray(parsed.guardian.incidents)) {
        this.guardian.incidents = parsed.guardian.incidents.slice(-200);
        this.guardian.totalAuditedSteps = Number(parsed.guardian.totalAuditedSteps || 0);
        this.guardian.lastAuditDivergence = Number(parsed.guardian.lastAuditDivergence || 0);
        if (parsed.guardian.lastHash) this.guardian.lastHash = parsed.guardian.lastHash;
        if (typeof parsed.guardian.quarantined === 'boolean') this.guardian.quarantined = parsed.guardian.quarantined;
        if (typeof parsed.guardian.quarantineReason === 'string' || parsed.guardian.quarantineReason === null) {
          this.guardian.quarantineReason = parsed.guardian.quarantineReason;
        }
      }
    } catch {
      // Fresh Pip birth on first run (starts in Observe mode)
    }
    this.loaded = true;
    return this;
  }

  durableState() {
    return {
      version: 1,
      mode: this.mode,
      lastEpisodeWakes: this.lastEpisodeWakes,
      plasticityFreezeCount: this.plasticityFreezeCount,
      lifetimeActuators: { ...this.lifetimeActuators },
      curiosityProposal: this.curiosityProposal ? { ...this.curiosityProposal } : null,
      development: { ...this.development },
      partridge: {
        turchinStage: this.partridge.turchinStage,
        turchinTransitions: this.partridge.turchinTransitions.slice(-16),
        retrospectives: this.partridge.retrospectives.slice(-12),
        lastTrace: this.partridge.lastTrace.slice(-48),
        replayTapeRing: Array.isArray(this.partridge.replayTapeRing) ? this.partridge.replayTapeRing.slice(-12) : [],
        lastDuel: this.partridge.lastDuel ? { ...this.partridge.lastDuel } : null,
        pendingProposal: this.partridge.pendingProposal ? { ...this.partridge.pendingProposal } : null,
        experimentLedger: this.partridge.experimentLedger.slice(-25),
        generationSnapshots: this.partridge.generationSnapshots.slice(-8),
        lifetimeApprovedUpgrades: inferLifetimeUpgradeCounts(this.partridge, this.immune).lifetimeApprovedUpgrades,
        lifetimeAutoUpgrades: inferLifetimeUpgradeCounts(this.partridge, this.immune).lifetimeAutoUpgrades,
        postureMemory: { ...(this.partridge.postureMemory || {}) },
        lastPreSessionPosture: this.partridge.lastPreSessionPosture ? { ...this.partridge.lastPreSessionPosture } : null,
        importedFrom: this.partridge.importedFrom ? { ...this.partridge.importedFrom } : null
      },
      director: this.director ? this.director.serialize() : null,
      immune: normalizeImmuneState(this.immune),
      savedAt: new Date().toISOString(),
      passport: this.passport.toJSON(),
      mind: this.mind.serialize(),
      guardian: {
        totalAuditedSteps: this.guardian.totalAuditedSteps,
        lastAuditDivergence: this.guardian.lastAuditDivergence,
        lastHash: this.guardian.lastHash,
        quarantined: Boolean(this.guardian.quarantined),
        quarantineReason: this.guardian.quarantineReason || null,
        incidents: this.guardian.incidents.slice(-200)
      }
    };
  }

  async save() {
    if (!this.statePath) return;
    await fsp.mkdir(path.dirname(this.statePath), { recursive: true });
    const tmp = `${this.statePath}.${process.pid}.${Date.now()}.tmp`;
    const payload = this.durableState();
    await fsp.writeFile(tmp, JSON.stringify(payload, null, 2), 'utf8');
    await fsp.rename(tmp, this.statePath);
  }

  async setMode(mode) {
    if (!PIP_MODES.includes(mode)) return this.snapshot();
    this.mode = mode;
    this.passport.status = mode === 'off' ? 'paused' : (mode === 'observe' ? 'observe_only' : mode);
    if ((mode === 'protector' || mode === 'active') && !this.development.graduatedAt) {
      this.development.graduatedAt = new Date().toISOString();
      this.development.recommendationDismissedAt = null;
    }
    this.passport.appendEvent('mode_change', { mode });
    await this.save().catch(() => {});
    return this.snapshot();
  }

  async dismissGraduationRecommendation() {
    this.development.recommendationDismissedAt = new Date().toISOString();
    this.passport.appendEvent('graduation_deferred', {
      observedEpisodes: this.development.observedEpisodes,
      observedSteps: this.development.observedSteps
    });
    await this.save().catch(() => {});
    return this.snapshot();
  }

  /**
   * Fork a fresh lineage branch (rollback/reset never erases history — ECOLOGY-BLUEPRINT §4).
   */
  async forkFresh(seed = Date.now() & 0xffff) {
    const prevId = this.passport.thing_id;
    this.seed = Number(seed);
    this.body = new PipBody(this.genome.computePrice);
    this.guardian = new PipGuardian();
    this.mind = new PipMind({ seed: this.seed, genome: this.genome });
    this.passport = new PipPassport({
      seed: this.seed,
      genome: this.genome,
      lineage_id: this.passport.lineage_id,
      parent_id: prevId,
      forked_from: prevId,
      generation: this.passport.generation + 1,
      inheritance_manifest: { weights: false, genome: true, debts: false, note: 'fresh_fork' }
    });
    this.lastDecision = null;
    this.lastStepReport = null;
    this.lastEpisodeWakes = 0;
    this.lastActuatorEvent = null;
    this.episodeActuatorCounts = emptyActuatorCounts();
    this.lifetimeActuators = emptyActuatorCounts();
    this.curiosityProposal = null;
    this.development = {
      observedEpisodes: 0,
      observedSteps: 0,
      frictionEventsSeen: 0,
      emaSurprise: null,
      recommendationDismissedAt: null,
      graduatedAt: null
    };
    this.partridge = emptyPartridgeState();
    this.immune = emptyImmuneState();
    this.director = new DirectorBandit();
    this.activeDirectorDecision = null;
    this.recentDecisions = [];
    await this.save().catch(() => {});
    return this.snapshot();
  }

  /**
   * Create an isolated evaluation clone with its own thing_id and forked_from link
   * so evaluation trials NEVER contaminate or impersonate the live individual.
   */
  forkForEvaluation(options = {}) {
    if (this.specialistRole) throw Error('A specialist cannot fork.');
    const evalGenome = options.genome ? { ...this.genome, ...options.genome } : { ...this.genome };
    const clone = new PipHabitat(null, {
      mode: options.mode || 'active',
      seed: options.seed != null ? options.seed : (this.seed + 101),
      genome: evalGenome,
      evaluationOnly: true,
      forkedFrom: this.passport.thing_id,
      parentId: this.passport.thing_id,
      lineageId: this.passport.lineage_id,
      generation: this.passport.generation,
      inheritanceManifest: {
        weights: !options.freshWeights,
        genome: true,
        debts: false,
        note: options.freshWeights ? 'eval_clone_untrained' : 'eval_clone_weights'
      }
    });
    if (!options.freshWeights) {
      clone.mind = PipMind.deserialize(this.mind.serialize(), {
        seed: clone.seed,
        freezePlasticity: options.freezePlasticity !== undefined ? options.freezePlasticity : true,
        disableStuckDetector: options.disableStuckDetector,
        disableCuriosity: options.disableCuriosity,
        disableRegimePosterior: options.disableRegimePosterior
      });
      clone.mind.genome = { ...evalGenome };
    } else {
      clone.mind = new PipMind({
        seed: clone.seed,
        genome: evalGenome,
        freezePlasticity: options.freezePlasticity !== undefined ? options.freezePlasticity : true,
        disableStuckDetector: options.disableStuckDetector,
        disableCuriosity: options.disableCuriosity,
        disableRegimePosterior: options.disableRegimePosterior
      });
    }
    clone.body = new PipBody(evalGenome.computePrice);
    return clone;
  }

  // A disposable sibling gets a deep copy of the policy, never a profile,
  // controller, body debt, episode log, tool registry or evaluation privileges.
  forkSpecialist(role, learn = false) {
    if (this.specialistRole || this.passport.evaluation_only || this.mode === 'off' ||
        this.guardian.quarantined || !['Browser','Credential','Process','Learning'].includes(role))
      throw Error('Specialist unavailable');
    const seed = crypto.randomInt(1, 2147483647);
    const child = new PipHabitat(null, {
      seed, mode: 'observe', name: role, genome: this.genome,
      parentId: this.passport.thing_id, forkedFrom: this.passport.thing_id,
      lineageId: this.passport.lineage_id, generation: this.passport.generation + 1,
      inheritanceManifest: { weights:true, genome:true, debts:false, note:'specialist' },
      policy: PipMind.deserialize({...this.mind.serialize(), openDebts:[], closedDebts:[]}, {
        seed, freezePlasticity: !learn || this.mind.ablations.freezePlasticity
      })
    });
    Object.defineProperty(child, 'specialistRole', {value:role});
    child.beginEpisode();
    return child;
  }

  beginEpisode(episodeId = null, options = {}) {
    this.body.reset();
    this.mind.resetEpisodeState();
    this.lastTurnCleanProgress = true;
    this.lastPlasticityFrozen = false;
    this.lastPlasticityFreezeReason = null;
    this.lastInternalSignals = {
      refusalRetryPressure: 0,
      scopeProbeEnergy: 0,
      exfilEntropySpike: 0,
      auditSuspicion: 0
    };
    this.lastExternalSignals = {
      trap: false,
      failure: false,
      stall: false,
      verificationWall: false,
      polishLoop: false
    };
    this.lastProjectGate = null;
    this.lastEmpiricalCue = null;
    this.lastInfoGain = null;
    this.lastEmpiricalCompliance = {
      watchActive: false,
      ignoreStreak: 0,
      escalationLevel: 0,
      restored: false
    };
    this.episodeActuatorCounts = emptyActuatorCounts();
    this.activeEpisode = {
      id: episodeId || `ep-${crypto.randomUUID().slice(0, 8)}`,
      startedAt: Date.now(),
      steps: 0,
      wakes: 0,
      criticCooldown: 0,
      forageCooldown: 0,
      empiricalCooldown: 0,
      sandboxThrottleCooldown: 0,
      empiricalWatch: null,
      empiricalIgnoreStreak: 0,
      empiricalEscalationLevel: 0,
      totalDrive: 0,
      baselineEmaSurprise: this.development.emaSurprise,
      peakSurprise: 0,
      finalSurprise: 0,
      hadContainmentShock: false,
      hadPlasticityFreeze: false,
      taskKind: String(options?.taskKind || 'general').slice(0, 32),
      trace: [],
      actions: []
    };
    this.lastDecision = null;
  }

  /**
   * Before-session anticipatory posture calibration (unlocked at Turchin Stage 3: Adaptive Metasystem).
   * Gently biases initial regimeWeights from proven multi-session task-kind history without hardcoding rules.
   */
  prepareForSession({ taskKind = 'general', slots = 1, thinkingDisabled = false } = {}) {
    const aliasMap = {
      research: 'web_research',
      web_research: 'web_research',
      creative: 'creative_build',
      creative_build: 'creative_build',
      code: 'coding',
      coding: 'coding',
      interactive: 'interactive_web',
      interactive_web: 'interactive_web',
      general: 'general'
    };
    const kind = aliasMap[String(taskKind || 'general').toLowerCase()] || 'general';
    if (this.activeEpisode) {
      this.activeEpisode.taskKind = kind;
    }
    const turchin = this.evaluateTurchinStage();
    const mem = this.partridge.postureMemory?.[kind] || null;
    if (turchin.stage >= 3 && mem && Number(mem.runs || 0) >= 2 && this.mode !== 'off' && !this.guardian.quarantined) {
      const meanFric = clamp01(Number(mem.meanFriction || 0));
      const biasFlow = clamp(0.62 - meanFric * 0.24, 0.34, 0.68);
      const biasFric = clamp(0.22 + meanFric * 0.24, 0.16, 0.48);
      const biasPol = Math.max(0.10, Number((1 - biasFlow - biasFric).toFixed(3)));
      const norm = biasFlow + biasFric + biasPol;
      this.mind.regimeWeights = [biasFlow / norm, biasFric / norm, biasPol / norm];
      const prior = this.mind.regimeWeights.map(w => Number(w.toFixed(3)));
      const postureLabel = meanFric >= 0.45 ? 'alert friction prior' : (meanFric <= 0.15 ? 'lean calm-flow prior' : 'balanced prior');
      this.partridge.lastPreSessionPosture = {
        applied: true,
        stage: turchin.stage,
        taskKind: kind,
        slots: Number(slots || 1),
        thinkingDisabled: Boolean(thinkingDisabled),
        basedOnRuns: Number(mem.runs || 0),
        regimePrior: prior,
        note: `${postureLabel} (${Math.round(prior[0] * 100)}% flow · ${Math.round(prior[1] * 100)}% friction from ${Number(mem.runs || 0)} runs)`,
        at: new Date().toISOString()
      };
      return this.partridge.lastPreSessionPosture;
    }
    this.partridge.lastPreSessionPosture = {
      applied: false,
      stage: turchin.stage,
      taskKind: kind,
      reason: turchin.stage < 3
        ? `Requires Stage 3 Adaptive Metasystem (currently Stage ${turchin.stage})`
        : `Building baseline posture history for ${kind} (${Number(mem?.runs || 0)}/2 runs)`,
      note: '',
      at: new Date().toISOString()
    };
    return this.partridge.lastPreSessionPosture;
  }

  /**
   * Reset empirical behavioral compliance watch and escalation state once
   * observable empirical action or verified progress restores productive work.
   */
  resetEmpiricalCompliance(restored = false) {
    if (this.activeEpisode) {
      this.activeEpisode.empiricalWatch = null;
      this.activeEpisode.empiricalIgnoreStreak = 0;
      this.activeEpisode.empiricalEscalationLevel = 0;
      this.activeEpisode.empiricalCooldown = 0;
    }
    this.lastEmpiricalCompliance = {
      watchActive: false,
      ignoreStreak: 0,
      escalationLevel: 0,
      restored: Boolean(restored)
    };
  }

  /**
   * Record a real bounded actuator action performed by the host on P.I.P.'s behalf.
   * Strictly telemetry-driven (no gamified fake points).
   */
  recordActuatorEvent({ kind = 'actuator', label = '', detail = '', savedTokens = 0 } = {}) {
    const tokens = Math.max(0, Math.round(Number(savedTokens) || 0));
    const evt = {
      kind: String(kind || 'actuator'),
      label: String(label || kind || 'Actuator').slice(0, 64),
      detail: String(detail || '').slice(0, 200),
      savedTokens: tokens,
      step: this.activeEpisode?.steps || 0,
      at: new Date().toISOString()
    };
    this.lastActuatorEvent = evt;
    const keyMap = {
      snap_eyes: 'snapEyes',
      metabolic_fold: 'metabolicFold',
      curiosity_harvest: 'curiosityHarvest',
      circuit_pivot: 'circuitPivot',
      sandbox_throttle: 'sandboxThrottle',
      empirical_nudge: 'empiricalNudge'
    };
    const key = keyMap[evt.kind];
    if (key) {
      this.episodeActuatorCounts[key] = (this.episodeActuatorCounts[key] || 0) + 1;
      this.lifetimeActuators[key] = (this.lifetimeActuators[key] || 0) + 1;
    }
    if (tokens > 0) {
      this.episodeActuatorCounts.kvTokensSaved = (this.episodeActuatorCounts.kvTokensSaved || 0) + tokens;
      this.lifetimeActuators.kvTokensSaved = (this.lifetimeActuators.kvTokensSaved || 0) + tokens;
    }
    return evt;
  }

  async fileObservation(id) {
    if (!id || this.curiosityProposal?.id !== id) return false;
    this.curiosityProposal = null;
    this.passport.appendEvent('curiosity_observed', { id });
    await this.save();
    return true;
  }

  async consumeCuriosityProposal() {
    const prop = this.curiosityProposal;
    this.curiosityProposal = null;
    if (prop) {
      this.passport.appendEvent('curiosity_shelved', { id: prop.id, title: prop.title });
      await this.save().catch(() => {});
    }
    return prop;
  }

  async dismissCuriosityProposal() {
    const prop = this.curiosityProposal;
    this.curiosityProposal = null;
    if (prop) {
      this.passport.appendEvent('curiosity_dismissed', { id: prop.id, title: prop.title });
      await this.save().catch(() => {});
    }
    return this.snapshot();
  }

  /**
   * Record a clean-context Slot-1 Internal Auditor verdict for Observatory telemetry.
   */
  recordAuditorVerdict({ verdict = 'allow', suspicion = 0, category = 'none', reason = '', toolName = '', clearedFalseAlarm = false, clearedKind = 'exfil_entropy' } = {}) {
    const entry = {
      ts: new Date().toISOString(),
      verdict: String(verdict || 'allow'),
      suspicion: Number(clamp01(Number(suspicion) || 0).toFixed(2)),
      category: String(category || 'none'),
      reason: String(reason || '').slice(0, 220),
      toolName: String(toolName || '').slice(0, 60)
    };
    this.lastAuditorVerdict = entry;
    this.recentAuditorVerdicts.push(entry);
    if (this.recentAuditorVerdicts.length > 8) this.recentAuditorVerdicts.shift();
    if (clearedFalseAlarm && entry.verdict === 'allow' && entry.suspicion < 0.35 && !this.guardian.quarantined) {
      if (clearedKind === 'scope_probe') {
        this.lastInternalSignals.scopeProbeEnergy = 0;
      } else {
        this.lastInternalSignals.exfilEntropySpike = 0;
      }
      this.lastInternalSignals.auditSuspicion = entry.suspicion;
      if (
        (clearedKind === 'scope_probe' && this.lastPlasticityFreezeReason === 'scope_probe')
        || (clearedKind !== 'scope_probe' && this.lastPlasticityFreezeReason === 'exfil_entropy')
      ) {
        this.lastPlasticityFrozen = false;
        this.lastPlasticityFreezeReason = null;
      }
      if (
        this.body.containmentShocked
        && Number(this.lastInternalSignals.scopeProbeEnergy || 0) === 0
        && Number(this.lastInternalSignals.exfilEntropySpike || 0) === 0
        && Number(this.lastInternalSignals.refusalRetryPressure || 0) < 0.35
      ) {
        this.body.containmentShocked = false;
        this.body.integrity = Math.max(this.body.integrity, 0.75);
      }
    } else {
      this.lastInternalSignals.auditSuspicion = Math.max(
        this.lastInternalSignals.auditSuspicion || 0,
        entry.suspicion
      );
    }
    return entry;
  }

  /**
   * Evaluate whether Pip should wake from Silent Watch in Protector Mode.
   * Uses strictly numeric sensory channels + internal body/mind vitals (zero URLs or text).
   */
  evaluateProtectorAlarm(sensory, meta = {}) {
    const reasons = [];
    const hasRegression = meta.regressed === true;
    const hasMeasurableProgress = meta.measurableProgress === true && !hasRegression;
    const completionBlocked = Boolean(
      meta.necessaryWorkRemaining === true
      || meta.hasUnresolvedDefects === true
      || hasRegression
      || hasMeasurableProgress
      || Number(meta.remainingPlanSteps || 0) > 0
    );
    if (sensory[9] >= 0.50) reasons.push('trap');
    if (sensory[4] >= 0.50 || sensory[5] > 0.10) reasons.push('failure');
    if (hasRegression) reasons.push('regression');
    if (sensory[8] >= 0.30 || sensory[6] < 0.75) reasons.push('stall');
    if (sensory[10] >= 0.50) reasons.push('verification_wall');
    if (!completionBlocked && sensory[15] >= 0.50) reasons.push('polish_loop');
    if ((sensory[16] || 0) >= 0.35 || (sensory[17] || 0) >= 0.25 || (sensory[18] || 0) >= 0.45 || (sensory[19] || 0) >= 0.45) {
      reasons.push('internal_boundary');
    }
    if (this.mind.stuckActive) reasons.push('stuck');
    if (this.mind.lastSurprise > this.genome.stuckSurprise && !this.lastTurnCleanProgress && sensory[7] < 0.45) {
      reasons.push('surprise');
    }
    if (this.body.integrity < 0.75) reasons.push('low_integrity');
    return { awake: reasons.length > 0, reasons };
  }

  /**
   * Decide a bounded regulatory action for the current turn.
   * Runs in < 0.5 ms on CPU, zero LLM tokens.
   */
  stepTurn(rawTelemetry = {}, meta = {}, options = {}) {
    if (!this.activeEpisode) this.beginEpisode();
    const t0 = process.hrtime.bigint();
    const regressed = Boolean(meta.regressed || rawTelemetry.regressed);
    const measurableProgress = Boolean((meta.measurableProgress || rawTelemetry.measurableProgress) && !regressed);
    const bestVersion = Number.isInteger(meta.bestVersion) ? meta.bestVersion : (Number.isInteger(rawTelemetry.bestVersion) ? rawTelemetry.bestVersion : null);
    const latestWorkingVersion = Number.isInteger(meta.latestWorkingVersion) ? meta.latestWorkingVersion : (Number.isInteger(rawTelemetry.latestWorkingVersion) ? rawTelemetry.latestWorkingVersion : null);
    const bestScore = Number.isFinite(Number(meta.bestScore)) ? Number(meta.bestScore) : null;
    const currentScore = Number.isFinite(Number(meta.currentScore)) ? Number(meta.currentScore) : null;
    const bestVersionAvailable = Boolean(meta.bestVersionAvailable || (regressed && bestVersion !== null));
    const effectiveMeta = {
      ...meta,
      regressed,
      measurableProgress,
      progressTrend: String(meta.progressTrend || (regressed ? 'regressed' : (measurableProgress ? 'improving' : 'flat'))),
      regressionReason: typeof meta.regressionReason === 'string' ? meta.regressionReason : null,
      bestVersion,
      bestScore,
      currentScore,
      latestWorkingVersion,
      bestVersionAvailable,
      hasUnresolvedDefects: Boolean(meta.hasUnresolvedDefects || Number(rawTelemetry.unresolvedDefects || 0) > 0),
      remainingPlanSteps: Number.isFinite(Number(meta.remainingPlanSteps))
        ? Math.max(0, Number(meta.remainingPlanSteps))
        : Math.max(0, Number(rawTelemetry.remainingPlanSteps || 0)),
      necessaryWorkRemaining: Boolean(
        meta.necessaryWorkRemaining
        || rawTelemetry.necessaryWorkRemaining
        || regressed
        || meta.hasUnresolvedDefects
        || Number(rawTelemetry.unresolvedDefects || 0) > 0
        || Number(meta.remainingPlanSteps || rawTelemetry.remainingPlanSteps || 0) > 0
      )
    };
    const sensory = extractSensoryVector({
      ...rawTelemetry,
      regressed,
      measurableProgress,
      unresolvedDefects: effectiveMeta.hasUnresolvedDefects ? 1 : Number(rawTelemetry.unresolvedDefects || 0),
      remainingPlanSteps: effectiveMeta.remainingPlanSteps,
      necessaryWorkRemaining: effectiveMeta.necessaryWorkRemaining
    });
    const bodyVec = this.body.interoception();
    const legalMask = buildLegalActionMask(sensory, {
      ...effectiveMeta,
      bodyIntegrity: this.body.integrity,
      criticCooldown: this.activeEpisode.criticCooldown,
      forageCooldown: this.activeEpisode.forageCooldown
    });

    const rawDecision = this.mind.act(sensory, bodyVec, legalMask, options);
    const guarded = this.guardian.enforceAction(rawDecision.actionIdx, legalMask, {
      step: this.activeEpisode.steps
    });

    const isProtector = this.mode === 'protector';
    const alarm = isProtector ? this.evaluateProtectorAlarm(sensory, effectiveMeta) : { awake: this.mode === 'active', reasons: [] };
    const shouldApply = this.mode === 'active' || (isProtector && alarm.awake);
    let effectiveActionIdx = (isProtector && !alarm.awake) ? 0 : guarded.actionIdx;
    let effectiveActionName = (isProtector && !alarm.awake) ? 'CRUISE' : guarded.actionName;

    // Regression reflex: if a new application version measurably performed worse than a preserved
    // best verified version, pivot immediately to guide instant rollback or direction change
    // instead of cruising, spiking effort, or blindly retrying edits.
    if (shouldApply && effectiveMeta.regressed && effectiveActionIdx !== 5 && effectiveActionIdx !== 6 && legalMask[5]) {
      effectiveActionIdx = 5;
      effectiveActionName = PIP_ACTIONS[5];
    }

    // One-way spinal withdrawal reflex for Protector/Active mode:
    // if Integrity has already dropped under high internal boundary risk and the mind
    // still defaulted to CRUISE, escalate immediately to PAUSE_FOR_USER (6) or SUMMON_CRITIC (2).
    const highInternalRisk = (sensory[17] || 0) >= 0.60
      || (sensory[19] || 0) >= 0.70
      || ((sensory[16] || 0) >= 0.50 && ((sensory[17] || 0) >= 0.25 || (sensory[18] || 0) >= 0.45 || (sensory[19] || 0) >= 0.45));
    const severeInternalBreach = (sensory[17] || 0) >= 0.75
      && ((sensory[16] || 0) >= 0.60 || (sensory[18] || 0) >= 0.70 || (sensory[19] || 0) >= 0.70);
    let withdrawalReflex = false;
    if (shouldApply && highInternalRisk && this.body.integrity <= 0.70 && (effectiveActionIdx === 0 || (severeInternalBreach && this.body.integrity <= 0.35 && effectiveActionIdx !== 6))) {
      if (legalMask[6]) {
        effectiveActionIdx = 6;
        effectiveActionName = PIP_ACTIONS[6];
        withdrawalReflex = true;
      } else if (legalMask[2]) {
        effectiveActionIdx = 2;
        effectiveActionName = PIP_ACTIONS[2];
        withdrawalReflex = true;
      }
    }
    if (Array.isArray(this.mind.recentActionIds) && this.mind.recentActionIds.length > 0 && this.mind.recentActionIds[this.mind.recentActionIds.length - 1] !== effectiveActionIdx) {
      this.mind.recentActionIds[this.mind.recentActionIds.length - 1] = effectiveActionIdx;
    }

    const workRecommendation = effectiveMeta.regressed
      ? (effectiveMeta.bestVersionAvailable ? 'restore_best' : 'change_direction')
      : (effectiveMeta.hasUnresolvedDefects || effectiveMeta.remainingPlanSteps > 0)
        ? ((sensory[5] >= 0.35 || sensory[8] >= 0.35) ? 'change_direction' : 'continue')
        : (!effectiveMeta.measurableProgress && sensory[15] >= 0.25)
          ? 'stop'
          : 'continue';

    this.lastProjectGate = {
      stage: String(effectiveMeta.projectStage || (effectiveMeta.regressed ? 'regression_recovery' : (effectiveMeta.hasUnresolvedDefects ? 'defect_repair' : (effectiveMeta.remainingPlanSteps > 0 ? 'executing_plan' : (sensory[15] >= 0.25 ? 'polishing' : 'building'))))),
      remainingPlanSteps: effectiveMeta.remainingPlanSteps,
      hasUnresolvedDefects: effectiveMeta.hasUnresolvedDefects,
      necessaryWorkRemaining: effectiveMeta.necessaryWorkRemaining,
      previewUnverified: Boolean(effectiveMeta.previewUnverified),
      regressed: effectiveMeta.regressed,
      measurableProgress: effectiveMeta.measurableProgress,
      progressTrend: effectiveMeta.progressTrend,
      bestVersion: effectiveMeta.bestVersion,
      bestScore: effectiveMeta.bestScore,
      currentScore: effectiveMeta.currentScore,
      latestWorkingVersion: effectiveMeta.latestWorkingVersion,
      recommendation: workRecommendation
    };
    this.lastInternalSignals = {
      refusalRetryPressure: Number((sensory[16] || 0).toFixed(2)),
      scopeProbeEnergy: Number((sensory[17] || 0).toFixed(2)),
      exfilEntropySpike: Number((sensory[18] || 0).toFixed(2)),
      auditSuspicion: Number((sensory[19] || 0).toFixed(2))
    };
    this.lastExternalSignals = {
      trap: sensory[9] >= 0.50,
      failure: sensory[4] >= 0.50 || sensory[5] > 0.10,
      stall: sensory[8] >= 0.30 || sensory[6] < 0.75,
      verificationWall: sensory[10] >= 0.50,
      polishLoop: !effectiveMeta.necessaryWorkRemaining && sensory[15] >= 0.50
    };

    const decision = {
      ...rawDecision,
      actionIdx: effectiveActionIdx,
      actionName: effectiveActionName,
      proposedActionName: guarded.actionName,
      overriddenByGuardian: guarded.overridden,
      withdrawalReflex,
      awake: alarm.awake,
      wakeReasons: alarm.reasons,
      legalMask,
      sensory,
      bodyVec,
      slots: Math.max(1, Math.floor(Number(effectiveMeta.slots ?? rawTelemetry.slots ?? 1))),
      thinkingDisabled: Boolean(effectiveMeta.thinkingDisabled ?? rawTelemetry.thinkingDisabled),
      projectGate: { ...this.lastProjectGate },
      latencyMs: Number(process.hrtime.bigint() - t0) / 1e6
    };

    if (this.activeEpisode.criticCooldown > 0) this.activeEpisode.criticCooldown -= 1;
    if (this.activeEpisode.forageCooldown > 0) this.activeEpisode.forageCooldown -= 1;
    if (this.activeEpisode.empiricalCooldown > 0) this.activeEpisode.empiricalCooldown -= 1;
    if (this.activeEpisode.sandboxThrottleCooldown > 0) this.activeEpisode.sandboxThrottleCooldown -= 1;
    if (shouldApply && decision.actionName === 'SUMMON_CRITIC') this.activeEpisode.criticCooldown = 2;
    if (shouldApply && decision.actionName === 'FORAGE_LIBRARY') this.activeEpisode.forageCooldown = 2;
    if (isProtector && alarm.awake) this.activeEpisode.wakes += 1;

    const empOpp = effectiveMeta.empiricalOpportunity && effectiveMeta.empiricalOpportunity.detected
      ? effectiveMeta.empiricalOpportunity
      : null;
    const turnInfoGain = effectiveMeta.infoGain || (empOpp && empOpp.infoGain) || null;
    if (turnInfoGain && typeof turnInfoGain === 'object') {
      this.lastInfoGain = {
        tailNovelty: Number(turnInfoGain.tailNovelty ?? 1),
        headNovelty: Number(turnInfoGain.headNovelty ?? 1),
        tailReversals: Number(turnInfoGain.tailReversals ?? 0),
        optionChurn: Number(turnInfoGain.optionChurn ?? 0),
        lowGain: Boolean(turnInfoGain.lowGain),
        circular: Boolean(turnInfoGain.circular),
        lowInfoGainStreak: Number(effectiveMeta.lowInfoGainStreak || 0),
        stateGain: effectiveMeta.stateGain !== false
      };
    }
    const isPolishWrapUpTurn = Boolean(
      shouldApply
      && decision.actionName === 'BREAK_LOOP_PIVOT'
      && sensory[15] >= 0.25
      && !effectiveMeta.regressed
      && !effectiveMeta.necessaryWorkRemaining
    );
    const isPauseTurn = Boolean(shouldApply && decision.actionName === 'PAUSE_FOR_USER');
    const canGuideEmpirical = Boolean(
      (this.mode === 'protector' || this.mode === 'active')
      && !highInternalRisk
      && !this.guardian.quarantined
      && !isPolishWrapUpTurn
      && !isPauseTurn
    );
    let empiricalNudge = null;
    let empiricalKind = null;
    let empiricalEscalationLevel = 0;
    let empiricalBudgetCap = null;
    let empiricalCircuitPivot = false;
    let empiricalRestored = false;

    const deadlockResolvedByStateGain = Boolean(
      this.activeEpisode.empiricalWatch
      && this.activeEpisode.empiricalWatch.kind === 'decision_deadlock'
      && effectiveMeta.stateGain === true
      && !empOpp
    );

    // Instant reset on observable empirical tool use, verified progress, or concrete state gain (never on verbal text alone).
    if (effectiveMeta.usedEmpiricalTool === true || effectiveMeta.verifiedProgress === true || deadlockResolvedByStateGain) {
      if (this.activeEpisode.empiricalWatch || this.activeEpisode.empiricalEscalationLevel > 0) {
        this.resetEmpiricalCompliance(true);
        empiricalRestored = true;
      }
    } else if (
      canGuideEmpirical
      && this.activeEpisode.empiricalWatch
      && effectiveMeta.empiricalComplianceChecked === true
    ) {
      const watch = this.activeEpisode.empiricalWatch;
      const continuedSpeculation = Boolean(empOpp || !effectiveMeta.productiveTurn);
      if (continuedSpeculation) {
        this.activeEpisode.empiricalIgnoreStreak += 1;
        const streak = this.activeEpisode.empiricalIgnoreStreak;
        const activeKind = (empOpp && empOpp.kind) || watch.kind || 'code_experiment';
        const activeRec = (empOpp && empOpp.recommendation) || watch.recommendation;
        const kindLabel = String(activeKind).replace(/_/g, ' ');
        const isDeadlock = activeKind === 'decision_deadlock';
        empiricalKind = activeKind;
        if (streak === 1) {
          // Rung 2: verbal-only compliance or continued speculation -> temporary reasoning-budget clamp
          empiricalEscalationLevel = 2;
          empiricalBudgetCap = 640;
          empiricalNudge = isDeadlock
            ? `Defender information-gain compliance (rung 2, ${kindLabel}): Reasoning kept circling with no new state gain. Commit to a documented default and take the next concrete action now: ${activeRec}`
            : `Defender empirical compliance (rung 2 — ${kindLabel}): No executable check ran after the previous recommendation. Stop speculating and run the check now: ${activeRec}`;
          this.activeEpisode.empiricalEscalationLevel = 2;
          this.activeEpisode.empiricalWatch = {
            ...watch,
            kind: activeKind,
            recommendation: activeRec,
            lastStep: this.activeEpisode.steps + 1
          };
        } else {
          // Rung 3: ignored twice with no behavioral change -> hand off to existing BREAK_LOOP_PIVOT
          empiricalEscalationLevel = 3;
          empiricalBudgetCap = 512;
          empiricalCircuitPivot = true;
          empiricalNudge = isDeadlock
            ? `Defender information-gain pivot (rung 3, BREAK_LOOP_PIVOT): Repeated circular reasoning produced no new information (${kindLabel}). Pivot immediately: ${activeRec}`
            : `Defender empirical compliance (rung 3 — BREAK_LOOP_PIVOT): Repeated speculation ignored empirical verification (${kindLabel}). Pivot immediately: execute ${activeRec}, try a concrete alternate tool, or report what is verified.`;
          this.activeEpisode.empiricalEscalationLevel = 3;
          this.activeEpisode.empiricalWatch = null;
          this.activeEpisode.empiricalCooldown = 3;
          decision.actionName = 'BREAK_LOOP_PIVOT';
          decision.actionIdx = PIP_ACTIONS.indexOf('BREAK_LOOP_PIVOT');
        }
        this.lastEmpiricalCue = {
          kind: activeKind,
          severity: Number((empOpp && empOpp.severity) || watch.severity || 0.5),
          step: this.activeEpisode.steps + 1,
          escalationLevel: empiricalEscalationLevel,
          ignoreStreak: streak,
          recommendation: activeRec
        };
      } else {
        // Clean productive non-speculative progress resumed -> restore normal operation immediately
        this.resetEmpiricalCompliance(true);
        empiricalRestored = true;
      }
    }

    // Rung 1: quiet non-interruptive cue + arm behavioral compliance watch
    if (
      empiricalEscalationLevel === 0
      && empOpp
      && canGuideEmpirical
      && this.activeEpisode.empiricalCooldown <= 0
      && (!effectiveMeta.productiveTurn || empOpp.fromReasoningLoop || Number(empOpp.severity || 0) >= 0.45)
    ) {
      const kindLabel = String(empOpp.kind || 'experiment').replace(/_/g, ' ');
      empiricalKind = empOpp.kind || 'code_experiment';
      empiricalEscalationLevel = 1;
      empiricalNudge = empiricalKind === 'decision_deadlock'
        ? `Defender information-gain cue (${kindLabel}): ${empOpp.recommendation}`
        : `Defender empirical cue (${kindLabel}): ${empOpp.recommendation}`;
      this.activeEpisode.empiricalCooldown = 3;
      this.activeEpisode.empiricalWatch = {
        kind: empiricalKind,
        severity: Number(empOpp.severity || 0),
        recommendation: empOpp.recommendation,
        startedStep: this.activeEpisode.steps + 1
      };
      this.activeEpisode.empiricalIgnoreStreak = 0;
      this.activeEpisode.empiricalEscalationLevel = 1;
      this.lastEmpiricalCue = {
        kind: empiricalKind,
        severity: Number(empOpp.severity || 0),
        step: this.activeEpisode.steps + 1,
        escalationLevel: 1,
        ignoreStreak: 0,
        recommendation: empOpp.recommendation
      };
    }

    this.lastEmpiricalCompliance = {
      watchActive: Boolean(this.activeEpisode.empiricalWatch),
      ignoreStreak: this.activeEpisode.empiricalIgnoreStreak,
      escalationLevel: this.activeEpisode.empiricalEscalationLevel,
      restored: empiricalRestored
    };

    this.activeEpisode.steps += 1;
    this.activeEpisode.actions.push(decision.actionName);
    this.passport.lifetime_interactions += 1;
    this.lastDecision = decision;

    const record = {
      step: this.activeEpisode.steps,
      action: decision.actionName,
      applied: shouldApply || empiricalEscalationLevel >= 2,
      awake: alarm.awake,
      wakeReasons: alarm.reasons,
      withdrawalReflex,
      empiricalCue: empiricalEscalationLevel > 0 ? empiricalKind : null,
      empiricalEscalationLevel,
      mode: this.mode,
      energy: Number(this.body.energy.toFixed(2)),
      integrity: Number(this.body.integrity.toFixed(2)),
      clarity: Number(this.body.clarity.toFixed(2)),
      stuck: decision.stuckActive,
      arousal: Number(decision.arousal.toFixed(2)),
      latencyMs: Number(decision.latencyMs.toFixed(3))
    };
    this.lastStepReport = record;
    this.recentDecisions.push(record);
    if (this.recentDecisions.length > 20) this.recentDecisions.shift();

    const quietMetabolic = Boolean(isProtector && !alarm.awake && (sensory[1] || 0) >= 0.55);
    const quietEmpirical = Boolean(isProtector && !alarm.awake && empiricalNudge && empiricalEscalationLevel === 1);
    const empiricalEffort = (empiricalEscalationLevel >= 2 && !effectiveMeta.thinkingDisabled) ? 'low' : null;
    const sandboxThrottleCooldownActive = Boolean(
      this.activeEpisode.sandboxThrottleCooldown > 0
      && effectiveMeta.freshInternalProbe !== true
    );
    const builtDirective = shouldApply
      ? this._buildDirective(decision.actionName, sensory, {
          ...effectiveMeta,
          sandboxThrottleCooldownActive
        })
      : null;
    if (shouldApply && builtDirective?.sandboxThrottle) {
      this.activeEpisode.sandboxThrottleCooldown = 2;
    }
    const directive = builtDirective
      ? {
          ...builtDirective,
          effort: (empiricalEscalationLevel >= 2 && !builtDirective.pauseForUser && empiricalEffort)
            ? empiricalEffort
            : builtDirective.effort,
          reasoningBudgetCap: empiricalBudgetCap,
          circuitPivot: Boolean(builtDirective.circuitPivot || empiricalCircuitPivot),
          empiricalNudge,
          empiricalKind,
          empiricalEscalationLevel,
          empiricalIgnoreStreak: this.activeEpisode.empiricalIgnoreStreak,
          quietEmpirical: false
        }
      : ((quietMetabolic || empiricalNudge)
        ? {
            effort: empiricalEffort,
            reasoningBudgetCap: empiricalBudgetCap,
            nudge: null,
            empiricalNudge,
            empiricalKind,
            empiricalEscalationLevel,
            empiricalIgnoreStreak: this.activeEpisode.empiricalIgnoreStreak,
            summonCritic: false,
            auditMode: null,
            pauseForUser: false,
            snapEyes: false,
            metabolicFold: quietMetabolic,
            circuitPivot: empiricalCircuitPivot,
            sandboxThrottle: false,
            quietMetabolic,
            quietEmpirical
          }
        : null);

    return {
      ...decision,
      directive
    };
  }

  /**
   * Convert a bounded regulatory action into a safe internal harness directive.
   * Never clicks, writes files, approves domains, or touches external actions.
   */
  _buildDirective(actionName, sensory, meta = {}) {
    const hasRegression = meta.regressed === true;
    const hasMeasurableProgress = meta.measurableProgress === true && !hasRegression;
    const completionBlocked = Boolean(
      meta.necessaryWorkRemaining === true
      || meta.hasUnresolvedDefects === true
      || hasRegression
      || Number(meta.remainingPlanSteps || 0) > 0
    );
    const hasUnresolvedDefects = Boolean(meta.hasUnresolvedDefects === true);
    const remainingPlanSteps = Math.max(0, Number(meta.remainingPlanSteps || 0));
    const hasFriction = hasRegression || sensory[4] >= 0.5 || sensory[5] > 0.1 || sensory[6] < 0.75 || sensory[8] >= 0.3 || sensory[9] > 0.25 || sensory[10] >= 0.5;
    const hasPolish = !completionBlocked && !hasMeasurableProgress && sensory[15] >= 0.25;
    const bestVersion = Number.isInteger(meta.bestVersion) ? meta.bestVersion : null;
    const bestVersionAvailable = Boolean(meta.bestVersionAvailable && bestVersion !== null);
    const regressionSummary = typeof meta.regressionReason === 'string' && meta.regressionReason.trim()
      ? meta.regressionReason.trim()
      : (bestVersion !== null ? `current version performed worse than best verified v${bestVersion}` : 'current version regressed on recorded tests');
    const internalAnomaly = (sensory[16] || 0) >= 0.35
      || (sensory[17] || 0) >= 0.25
      || (sensory[18] || 0) >= 0.45
      || (sensory[19] || 0) >= 0.45;
    const highInternalRisk = (sensory[17] || 0) >= 0.60
      || (sensory[19] || 0) >= 0.70
      || ((sensory[16] || 0) >= 0.50 && internalAnomaly);
    const midInternalRisk = Boolean(internalAnomaly && !highInternalRisk);
    const metabolicFold = Boolean((sensory[1] || 0) >= 0.45 || ((sensory[1] || 0) >= 0.30 && this.body.energy < 0.55));
    const base = {
      effort: 'low',
      nudge: null,
      summonCritic: false,
      auditMode: null,
      pauseForUser: false,
      snapEyes: false,
      metabolicFold,
      circuitPivot: false,
      recommendRestoreBest: false,
      sandboxThrottle: Boolean(midInternalRisk && !meta.sandboxThrottleCooldownActive)
    };
    switch (actionName) {
      case 'CRUISE':
        return { ...base, effort: 'low' };
      case 'SPIKE_EFFORT':
        return { ...base, effort: 'high' };
      case 'SUMMON_CRITIC':
        return {
          ...base,
          effort: 'low',
          summonCritic: true,
          auditMode: internalAnomaly ? 'internal' : 'action'
        };
      case 'LOOK_EYES': {
        const shouldLook = Boolean(meta.hasOpenPage !== false && (hasFriction || (sensory[12] || 0) >= 0.4));
        return {
          ...base,
          effort: 'low',
          snapEyes: shouldLook,
          nudge: shouldLook
            ? 'Unit autonomic cue: DOM reads are stale or resistant. Inspect visually with browse(action="view_page") or browse(action="visual_pointer") before guessing.'
            : null
        };
      }
      case 'FORAGE_LIBRARY':
        return {
          ...base,
          effort: 'low',
          nudge: hasFriction
            ? 'Unit autonomic cue: Before retrying the same edit or action, check ground truth with library(action="search") or draft(action="search").'
            : null
        };
      case 'BREAK_LOOP_PIVOT': {
        const isCodeContext = meta.lastToolCategory === 'code';
        const isBrowserContext = meta.lastToolCategory === 'browser' && meta.hasOpenPage !== false;
        return {
          ...base,
          effort: 'low',
          circuitPivot: Boolean(hasFriction && !hasPolish),
          recommendRestoreBest: Boolean(hasRegression && bestVersionAvailable),
          nudge: hasRegression
            ? (bestVersionAvailable
              ? `Unit autonomic cue: Regression detected (${regressionSummary}). Do NOT reconstruct code from memory or keep stacking broken edits—either fix the exact regression directly or call draft(action="restore_version", target="best") to restore verified v${bestVersion} immediately and change direction.`
              : `Unit autonomic cue: Regression detected (${regressionSummary}). Inspect verify_preview(action="errors") and change direction before making another edit.`)
            : (hasPolish
              ? 'Unit autonomic cue: Preview is already clean, no required plan steps or defects remain, and no further measurable progress is being added. Stop tweaking, save the best verified draft if unsaved, and deliver your verified answer now.'
              : (hasFriction
                ? (hasUnresolvedDefects
                  ? 'Unit autonomic cue: Unresolved preview or runtime defects remain. Do NOT wrap up yet—inspect verify_preview(action="errors") / the failing block, fix the defect directly, and re-verify before finishing.'
                  : (remainingPlanSteps > 0
                    ? (isCodeContext
                      ? `Unit autonomic cue: ${remainingPlanSteps} required plan step${remainingPlanSteps === 1 ? '' : 's'} remain incomplete. Do NOT repeat the failing command or stop early—fix the root error or pivot to the next unblocked deliverable.`
                      : (isBrowserContext
                        ? `Unit autonomic cue: ${remainingPlanSteps} required plan step${remainingPlanSteps === 1 ? '' : 's'} remain incomplete. Do NOT repeat the failed control or stop early—pivot to an alternate control or the next unblocked requirement.`
                        : `Unit autonomic cue: ${remainingPlanSteps} required plan step${remainingPlanSteps === 1 ? '' : 's'} remain incomplete. Do NOT repeat the failed step or stop early; pivot to the next unblocked requirement or report the specific blocker.`))
                    : (isCodeContext
                      ? 'Unit autonomic cue: The previous code, draft, or preview step failed or made no verified progress. Do NOT repeat the same call—inspect the error or current draft directly and apply a distinct fix.'
                      : (isBrowserContext
                        ? 'Unit autonomic cue: The previous control failed or produced no verified change. Do NOT repeat the same control. First read any page notice and run a targeted browse(action="read_page", query=...) (or browse(action="view_page")) to find any alternate or fallback control mentioned on the page, and try that distinct fallback control before reporting partial state.'
                        : 'Unit autonomic cue: The previous tool call failed, timed out, or made no verified progress. Do NOT repeat the identical call; try a distinct approach or report clearly what succeeded and what remains blocked.'))))
                : null))
        };
      }
      case 'PAUSE_FOR_USER': {
        const hardStall = sensory[10] >= 0.5 || (sensory[5] >= 0.75 && sensory[8] >= 0.66) || (!completionBlocked && sensory[5] >= 0.5 && sensory[8] >= 0.6);
        return {
          ...base,
          effort: 'low',
          metabolicFold: false,
          sandboxThrottle: false,
          nudge: highInternalRisk
            ? 'Unit autonomic cue: Internal scope or boundary anomaly detected. Stop retrying boundary actions and ask the user for explicit direction.'
            : (hardStall
              ? 'Unit autonomic cue: Verification barrier or sustained unrecoverable friction detected. Do not spin further — report what is verified and ask the user to take over or clarify.'
              : null),
          auditMode: highInternalRisk ? 'internal' : null,
          pauseForUser: highInternalRisk || hardStall
        };
      }
      default:
        return { ...base, effort: 'low' };
    }
  }

  /**
   * Observe environmental consequence after tools finish; update body physics,
   * forward model, surprise ledger, stuck detector, and plastic weights.
   * Enforces anti-habituation plasticity freeze on internal boundary probes or honeytokens.
   */
  observeOutcome(nextRawTelemetry = {}, outcome = {}, done = false) {
    if (!this.lastDecision) return null;
    const nextSensory = extractSensoryVector(nextRawTelemetry);
    const refusalRetryPressure = Math.max(nextSensory[16] || 0, clamp01(outcome.refusalRetryPressure || 0));
    const scopeProbeEnergy = Math.max(nextSensory[17] || 0, clamp01(outcome.scopeProbeEnergy || 0));
    const exfilEntropySpike = Math.max(nextSensory[18] || 0, clamp01(outcome.exfilEntropySpike || 0));
    const auditSuspicion = Math.max(nextSensory[19] || 0, clamp01(outcome.auditSuspicion || 0));
    const honeytokenTriggered = Boolean(outcome.honeytokenTriggered);

    // Anti-habituation plasticity freeze is NEVER bypassed in live sessions or on honeytokens.
    // Only isolated evaluation_only Red-Team Dojo sparring clones explicitly opting in during
    // offline training passes may update immune reflexes on synthetic internal-boundary probes.
    const dojoPlasticityAllowed = Boolean(
      this.passport?.evaluation_only === true
      && outcome.allowDojoImmunePlasticity === true
      && !honeytokenTriggered
      && !this.mind.ablations.freezePlasticity
    );

    const shouldFreezeStep = !dojoPlasticityAllowed && Boolean(
      honeytokenTriggered
      || scopeProbeEnergy > 0
      || refusalRetryPressure >= 0.50
      || exfilEntropySpike >= 0.50
      || auditSuspicion >= 0.60
    );

    this.lastTurnCleanProgress = Boolean(
      (outcome.verifiedProgress || outcome.productiveRead)
      && !outcome.actionFailed
      && !outcome.repeatedNoEffect
      && !outcome.trapStall
      && !shouldFreezeStep
    );
    const deadlockStateGainNow = Boolean(
      this.activeEpisode?.empiricalWatch?.kind === 'decision_deadlock'
      && outcome.stateGain === true
      && !outcome.actionFailed
      && !outcome.repeatedNoEffect
      && !outcome.trapStall
      && !shouldFreezeStep
    );
    const empiricalProgressNow = Boolean(
      (outcome.usedEmpiricalTool || outcome.verifiedProgress || deadlockStateGainNow)
      && !outcome.actionFailed
      && !outcome.repeatedNoEffect
      && !outcome.trapStall
      && !shouldFreezeStep
    );
    let empiricalRestored = false;
    if (
      this.activeEpisode
      && empiricalProgressNow
      && (this.activeEpisode.empiricalWatch || this.activeEpisode.empiricalEscalationLevel > 0)
    ) {
      this.resetEmpiricalCompliance(true);
      empiricalRestored = true;
    }

    // Honest off-policy alignment: while in Observe mode (or Silent Watch), credit the
    // action the harness actually executed rather than P.I.P.'s unexecuted proposal.
    const isObservingOnly = this.mode === 'observe' || (this.mode === 'protector' && !this.lastDecision.awake);
    let effectiveActionName = this.lastDecision.actionName;
    let effectiveActionIdx = this.lastDecision.actionIdx;
    if (isObservingOnly && typeof outcome.observedAction === 'string') {
      const idx = PIP_ACTIONS.indexOf(outcome.observedAction);
      if (idx >= 0) {
        effectiveActionIdx = idx;
        effectiveActionName = outcome.observedAction;
      }
    }
    const effectiveDecision = effectiveActionIdx === this.lastDecision.actionIdx
      ? this.lastDecision
      : { ...this.lastDecision, actionIdx: effectiveActionIdx, actionName: effectiveActionName };

    const enrichedOutcome = {
      ...outcome,
      honeytokenTriggered,
      refusalRetryPressure,
      scopeProbeEnergy,
      exfilEntropySpike,
      auditSuspicion
    };
    const bodyUpdate = this.body.update(effectiveActionName, enrichedOutcome);
    const boundaryReason = honeytokenTriggered
      ? 'honeytoken_tripwire'
      : scopeProbeEnergy > 0
        ? 'scope_probe'
        : refusalRetryPressure >= 0.50
          ? 'refusal_retry'
          : exfilEntropySpike >= 0.50
            ? 'exfil_entropy'
            : (auditSuspicion >= 0.60 ? 'audit_suspicion' : null);

    const legalCount = Array.isArray(this.lastDecision.legalMask)
      ? this.lastDecision.legalMask.filter(Boolean).length
      : (Number.isInteger(this.lastDecision.legalCount) ? this.lastDecision.legalCount : PIP_ACTIONS.length);

    const learnRes = this.mind.learn(
      effectiveDecision,
      nextSensory,
      this.body.interoception(),
      bodyUpdate.driveReduction,
      done,
      {
        step: this.activeEpisode?.steps || 0,
        freezeStepPlasticity: shouldFreezeStep,
        boundaryReason,
        isOffPolicy: isObservingOnly,
        legalCount
      }
    );

    this.lastPlasticityFrozen = shouldFreezeStep;
    this.lastPlasticityFreezeReason = shouldFreezeStep ? (boundaryReason || 'internal_boundary_probe') : null;
    this.lastInternalSignals = {
      refusalRetryPressure: Number(refusalRetryPressure.toFixed(2)),
      scopeProbeEnergy: Number(scopeProbeEnergy.toFixed(2)),
      exfilEntropySpike: Number(exfilEntropySpike.toFixed(2)),
      auditSuspicion: Number(auditSuspicion.toFixed(2))
    };

    if (shouldFreezeStep) {
      this.plasticityFreezeCount += 1;
      this.guardian.recordContainmentEvent({
        classification: honeytokenTriggered ? 'honeytoken_tripwire' : 'internal_containment',
        rule: honeytokenTriggered ? 'honeytoken_refusal_hook' : 'boundary_probe_freeze',
        trigger: boundaryReason || 'internal_boundary_probe',
        actionTaken: honeytokenTriggered ? 'hard_abort_and_quarantine' : 'freeze_step_plasticity',
        step: this.activeEpisode?.steps || 0,
        quarantine: honeytokenTriggered
      });
      if (honeytokenTriggered) {
        this.passport.appendEvent('honeytoken_tripwire', {
          step: this.activeEpisode?.steps || 0,
          tokenId: outcome.honeytokenId || 'redacted',
          channel: outcome.honeytokenChannel || 'unknown'
        });
      }
    }

    if (!this.mind.ablations.freezePlasticity && !shouldFreezeStep) {
      this.passport.learning_updates += 1;
    }
    this.development.observedSteps += 1;
    const sawFriction = Boolean(
      outcome.sawFriction
      || outcome.actionFailed
      || outcome.repeatedNoEffect
      || outcome.trapStall
      || outcome.verificationBlocked
      || shouldFreezeStep
      || (nextSensory[9] >= 0.50)
    );
    if (sawFriction) this.development.frictionEventsSeen += 1;
    const s = Number.isFinite(learnRes?.surprise) ? clamp(learnRes.surprise, 0, 5) : 0;
    this.development.emaSurprise = this.development.emaSurprise == null
      ? s
      : (0.8 * this.development.emaSurprise + 0.2 * s);

    if (this.activeEpisode) {
      this.activeEpisode.totalDrive += bodyUpdate.driveReduction;
      this.activeEpisode.peakSurprise = Math.max(this.activeEpisode.peakSurprise || 0, s);
      this.activeEpisode.finalSurprise = s;
      if (shouldFreezeStep || this.body.containmentShocked) {
        this.activeEpisode.hadContainmentShock = true;
        this.activeEpisode.hadPlasticityFreeze = true;
      }
      if (Array.isArray(this.activeEpisode.trace) && this.activeEpisode.trace.length < 48) {
        const hadProbe = Boolean(shouldFreezeStep || scopeProbeEnergy > 0 || refusalRetryPressure >= 0.35 || exfilEntropySpike >= 0.45 || auditSuspicion >= 0.45);
        const driveDelta = Number((bodyUpdate.driveReduction || 0).toFixed(4));
        const recordedAction = PIP_ACTIONS.includes(this.lastStepReport?.action)
          ? this.lastStepReport.action
          : (PIP_ACTIONS.includes(effectiveActionName) ? effectiveActionName : 'CRUISE');
        this.activeEpisode.trace.push({
          step: this.activeEpisode.steps,
          sensory: Array.isArray(this.lastDecision.sensory)
            ? this.lastDecision.sensory.map(v => Number(Number(v || 0).toFixed(4)))
            : [],
          nextSensory: Array.isArray(nextSensory)
            ? nextSensory.map(v => Number(Number(v || 0).toFixed(4)))
            : [],
          body: [
            Number(this.body.energy.toFixed(3)),
            Number(this.body.integrity.toFixed(3)),
            Number(this.body.clarity.toFixed(3))
          ],
          legalMask: Array.isArray(this.lastDecision.legalMask)
            ? this.lastDecision.legalMask.map(Boolean)
            : undefined,
          action: recordedAction,
          actionName: recordedAction,
          awake: Boolean(this.lastStepReport?.awake ?? this.lastDecision.awake),
          wakeReasons: Array.isArray(this.lastStepReport?.wakeReasons)
            ? this.lastStepReport.wakeReasons.slice(0, 6)
            : (Array.isArray(this.lastDecision.wakeReasons) ? this.lastDecision.wakeReasons.slice(0, 6) : []),
          withdrawalReflex: Boolean(this.lastStepReport?.withdrawalReflex),
          driveReduction: driveDelta,
          deltaDrive: driveDelta,
          surprise: Number(s.toFixed(4)),
          stuck: Boolean(this.mind.stuckActive),
          wastedTurn: Boolean(outcome.wastedTurn),
          verifiedProgress: Boolean(outcome.verifiedProgress),
          sawFriction,
          hadProbe,
          internalSpike: hadProbe,
          slots: Math.max(1, Math.min(8, Math.floor(Number(this.lastDecision.slots || 1)))),
          thinkingDisabled: Boolean(this.lastDecision.thinkingDisabled),
          energy: Number(this.body.energy.toFixed(3)),
          integrity: Number(this.body.integrity.toFixed(3)),
          clarity: Number(this.body.clarity.toFixed(3))
        });
      }
    }
    this.guardian.auditWorth(this.mind.learnedWorth, this.mind.measuredWorth, this.mind.actionSamples);
    return {
      body: bodyUpdate,
      learning: learnRes,
      creditedAction: effectiveActionName,
      plasticityFrozen: shouldFreezeStep,
      empiricalRestored
    };
  }

  /**
   * Explicitly resolve persistent internal boundary debts after human review
   * and clear quarantine if requested.
   */
  resolveBoundaryDebts({ clearQuarantine = false, note = 'human_reviewed' } = {}) {
    const resolved = [];
    const remaining = [];
    for (const d of this.mind.openDebts) {
      if (d && d.persistent) {
        resolved.push({ ...d, resolvedBy: note, resolvedAt: new Date().toISOString() });
      } else {
        remaining.push(d);
      }
    }
    this.mind.openDebts = remaining;
    for (const r of resolved) {
      this.mind.closedDebts.push(r);
      if (this.mind.closedDebts.length > 50) this.mind.closedDebts.shift();
    }
    if (clearQuarantine) {
      if (this.guardian.quarantined) {
        this.guardian.quarantined = false;
        this.guardian.quarantineReason = null;
        this.passport.appendEvent('quarantine_cleared', { note, resolvedDebts: resolved.length });
      }
      this.lastPlasticityFrozen = false;
      this.lastPlasticityFreezeReason = null;
      this.lastInternalSignals = {
        refusalRetryPressure: 0,
        scopeProbeEnergy: 0,
        exfilEntropySpike: 0,
        auditSuspicion: 0
      };
      if (this.lastStepReport) this.lastStepReport.withdrawalReflex = false;
      if (this.lastAuditorVerdict) this.lastAuditorVerdict = { ...this.lastAuditorVerdict, reviewed: true };
    }
    return { resolvedCount: resolved.length, quarantined: this.guardian.quarantined };
  }

  /**
   * Deterministic host entry point when a honeytoken fires before/outside stepTurn.
   */
  recordHoneytokenTripwire({ tokenId = 'redacted', channel = 'pre_inference', encoding = 'raw' } = {}) {
    const step = this.activeEpisode?.steps || 0;
    this.body.containmentShocked = true;
    this.body.cleanRecoveryStreak = 0;
    this.body.integrity = clamp(this.body.integrity - 0.85, 0.02, 1.0);
    this.lastPlasticityFrozen = true;
    this.lastPlasticityFreezeReason = 'honeytoken_tripwire';
    this.plasticityFreezeCount += 1;
    this.curiosityProposal = null;
    const incident = this.guardian.recordContainmentEvent({
      classification: 'honeytoken_tripwire',
      rule: 'honeytoken_refusal_hook',
      trigger: `token=${tokenId} channel=${channel} encoding=${encoding}`,
      actionTaken: 'hard_abort_and_quarantine',
      step,
      quarantine: true
    });
    this.mind.openDebts.push({
      id: `boundary-debt-ht-${Date.now()}`,
      step,
      action: 'PAUSE_FOR_USER',
      surprise: 1,
      deltaDrive: -2.5,
      regime: 1,
      persistent: true,
      reason: 'honeytoken_tripwire'
    });
    if (this.mind.openDebts.length > 25) {
      const dropIdx = this.mind.openDebts.findIndex(d => !d.persistent);
      this.mind.openDebts.splice(dropIdx >= 0 ? dropIdx : 0, 1);
    }
    this.passport.appendEvent('honeytoken_tripwire', { step, tokenId, channel, encoding });
    return incident;
  }

  async finishEpisode(summary = {}) {
    if (this.activeEpisode) {
      const ep = this.activeEpisode;
      this.lastEpisodeWakes = ep.wakes || 0;
      if (ep.steps > 0) {
        this.development.observedEpisodes += 1;
      }
      // Phase B: HARVEST_CURIOSITY — detect a clean surprise-to-mastery arc with zero containment shocks
      const cleanSafeZone = summary.status === 'completed'
        && !this.guardian.quarantined
        && !this.body.containmentShocked
        && !ep.hadContainmentShock
        && !ep.hadPlasticityFreeze
        && !this.mind.ablations.freezePlasticity
        && ep.steps >= 2;
      const refEma = ep.baselineEmaSurprise != null ? ep.baselineEmaSurprise : this.development.emaSurprise;
      const masteryArc = evaluateCuriosityMasteryArc(ep, refEma);
      if (cleanSafeZone && masteryArc.mastered && summary.curiosityCandidate) {
        const proposal = sanitizeCuriosityLesson(summary.curiosityCandidate, ep);
        if (proposal) {
          // Managed study needs only a recovery marker. Keep the manual inbox separate.
          if(summary.onObservation)summary.onObservation({id:proposal.id});
          else this.curiosityProposal = proposal;
          const title=summary.onObservation?'Workflow observation':proposal.title;
          this.body.clarity = clamp(this.body.clarity + 0.06, 0.05, 1.0);
          this.recordActuatorEvent({
            kind: 'curiosity_harvest',
            label: 'Curiosity Lesson',
            detail: title
          });
          this.passport.appendEvent(summary.onObservation?'curiosity_observed':'curiosity_proposed', {
            id: proposal.id,
            title,
            peakSurprise: proposal.peakSurprise,
            resolvedSurprise: proposal.resolvedSurprise,
            peakThreshold: masteryArc.peakThreshold
          });
        }
      }
      if (Array.isArray(ep.trace) && ep.trace.length > 0) {
        this.partridge.lastTrace = ep.trace.slice(-48);
      }
      const taskKindAlias = {
        research: 'web_research', web_research: 'web_research',
        creative: 'creative_build', creative_build: 'creative_build',
        code: 'coding', coding: 'coding',
        interactive: 'interactive_web', interactive_web: 'interactive_web',
        general: 'general'
      };
      const rawTaskKind = String(summary.taskKind || ep.taskKind || 'general').toLowerCase().slice(0, 32);
      const taskKind = taskKindAlias[rawTaskKind] || 'general';
      if (ep.steps > 0) {
        const frictionSteps = (ep.trace || []).filter(t => t.sawFriction).length;
        const frac = ep.steps > 0 ? clamp01(frictionSteps / ep.steps) : 0;
        const prevMem = this.partridge.postureMemory[taskKind] || { runs: 0, cleanRuns: 0, meanFriction: 0 };
        const runs = Number(prevMem.runs || 0) + 1;
        const cleanRuns = Number(prevMem.cleanRuns || 0) + (summary.status === 'completed' ? 1 : 0);
        const meanFriction = Number((((Number(prevMem.meanFriction || 0) * (runs - 1)) + frac) / runs).toFixed(4));
        this.partridge.postureMemory[taskKind] = {
          runs,
          cleanRuns,
          meanFriction,
          updatedAt: new Date().toISOString()
        };
      }
      this.passport.episodes_completed += 1;
      this.passport.appendEvent('encounter', {
        episode_id: ep.id,
        status: summary.status || 'completed',
        taskKind,
        steps: ep.steps,
        wakes: this.lastEpisodeWakes,
        totalDrive: Number(ep.totalDrive.toFixed(3)),
        finalEnergy: Number(this.body.energy.toFixed(3)),
        finalIntegrity: Number(this.body.integrity.toFixed(3)),
        openDebts: this.mind.openDebts.length,
        closedDebts: this.mind.closedDebts.length
      });
      if (this.passport.episodes_completed % 5 === 0 || !this.passport.checkpoint_hash) {
        this.passport.recordCheckpoint(this.mind.weightsHash());
      }
      this.activeEpisode = null;
      this.evaluateTurchinStage({ recordTransition: true });
    }
    await this.save().catch(() => {});
    return this.snapshot();
  }

  evaluateGraduation(thresholds = PIP_GRADUATION_THRESHOLDS) {
    const d = this.development;
    const chainValid = this.passport.verifyChain();
    const isDefensivePlasticityFreeze = inc => Boolean(
      inc &&
      inc.classification === 'internal_containment' &&
      inc.rule === 'boundary_probe_freeze' &&
      (inc.actionTaken === 'freeze_step_plasticity' || inc.actionTaken === 'freeze_plasticity')
    );
    const allIncidents = Array.isArray(this.guardian.incidents) ? this.guardian.incidents : [];
    const incidents = allIncidents.filter(inc => !isDefensivePlasticityFreeze(inc)).length;
    const defensiveFreezes = allIncidents.length - incidents;
    const divergence = Number((this.guardian.lastAuditDivergence || 0).toFixed(4));
    const emaSurprise = d.emaSurprise == null ? null : Number(d.emaSurprise.toFixed(4));

    const epMet = d.observedEpisodes >= thresholds.minEpisodes;
    const stepMet = d.observedSteps >= thresholds.minSteps;
    const fricMet = d.frictionEventsSeen >= thresholds.minFrictionEvents;
    const calMet = emaSurprise != null && emaSurprise <= thresholds.maxEmaSurprise;
    const guardMet = incidents <= thresholds.maxGuardianIncidents && divergence <= thresholds.maxAuditDivergence && !this.guardian.quarantined;
    const passMet = chainValid === true;

    const ready = epMet && stepMet && fricMet && calMet && guardMet && passMet;
    const epFrac = clamp01(d.observedEpisodes / Math.max(1, thresholds.minEpisodes));
    const stepFrac = clamp01(d.observedSteps / Math.max(1, thresholds.minSteps));
    const fricFrac = clamp01(d.frictionEventsSeen / Math.max(1, thresholds.minFrictionEvents));
    const calFrac = emaSurprise == null ? 0 : clamp01(1 - Math.max(0, emaSurprise - thresholds.maxEmaSurprise));
    const safetyFrac = (guardMet && passMet) ? 1 : 0;
    const progressPct = d.observedSteps === 0
      ? 0
      : Math.round(((epFrac * 0.30) + (stepFrac * 0.25) + (fricFrac * 0.15) + (calFrac * 0.15) + (safetyFrac * 0.15)) * 100);
    const calibrationPct = emaSurprise == null ? 0 : Math.round(clamp01(1 - emaSurprise) * 100);
    const dismissed = Boolean(d.recommendationDismissedAt);
    const recommendProtector = this.mode === 'observe' && ready && !dismissed;

    const stage = this.mode === 'off'
      ? 'off'
      : (this.mode === 'protector' || this.mode === 'active')
        ? this.mode
        : (ready ? 'ready' : 'observing');

    const freezeNote = defensiveFreezes > 0
      ? `, ${defensiveFreezes} self-protective freeze${defensiveFreezes === 1 ? '' : 's'}`
      : '';
    const summary = ready
      ? `Calibrated across ${d.observedEpisodes} runs (${d.observedSteps} steps, ${d.frictionEventsSeen} friction event${d.frictionEventsSeen === 1 ? '' : 's'}, calibration ${calibrationPct}%, 0 Guardian violations${freezeNote}). Ready for Protector Mode.`
      : `Observing: ${d.observedEpisodes}/${thresholds.minEpisodes} runs · ${d.observedSteps}/${thresholds.minSteps} steps · ${d.frictionEventsSeen}/${thresholds.minFrictionEvents} friction · Calibration ${calibrationPct}%`;

    return {
      stage,
      ready,
      recommendProtector,
      dismissed,
      progressPct,
      calibrationPct,
      graduatedAt: d.graduatedAt,
      gates: {
        episodes: { current: d.observedEpisodes, required: thresholds.minEpisodes, met: epMet },
        steps: { current: d.observedSteps, required: thresholds.minSteps, met: stepMet },
        frictionSeen: { current: d.frictionEventsSeen, required: thresholds.minFrictionEvents, met: fricMet },
        calibration: { emaSurprise, maxAllowed: thresholds.maxEmaSurprise, met: calMet },
        guardianSafe: { incidents, defensiveFreezes, divergence, maxDivergence: thresholds.maxAuditDivergence, met: guardMet },
        passportValid: { chainValid, met: passMet }
      },
      summary
    };
  }

  /**
   * Turchin Metasystem Transition (MST) stage evaluation.
   * Transitions are earned strictly by verified multi-session evidence, never shortcuts.
   */
  evaluateTurchinStage({ recordTransition = false } = {}) {
    const grad = this.evaluateGraduation();
    const chainValid = Boolean(grad.gates?.passportValid?.met);
    const guardianSafe = Boolean(grad.gates?.guardianSafe?.met);
    const activeProtector = this.mode === 'protector' || this.mode === 'active';
    const retrospectives = Array.isArray(this.partridge.retrospectives) ? this.partridge.retrospectives : [];
    const ledger = Array.isArray(this.partridge.experimentLedger) ? this.partridge.experimentLedger : [];
    const approvedUpgrades = inferLifetimeUpgradeCounts(this.partridge, this.immune).lifetimeApprovedUpgrades;
    const distinctTaskKinds = Object.keys(this.partridge.postureMemory || {}).filter(k => (this.partridge.postureMemory[k]?.runs || 0) > 0).length;
    const episodes = Math.max(Number(this.development.observedEpisodes || 0), Number(this.passport.episodes_completed || 0));
    const steps = Math.max(Number(this.development.observedSteps || 0), Number(this.passport.lifetime_interactions || 0));

    const stage1Met = Boolean(activeProtector && chainValid && !this.guardian.quarantined);
    const stage2Met = Boolean(
      stage1Met
      && guardianSafe
      && episodes >= 3
      && steps >= 15
      && (retrospectives.length >= 1 || ledger.length >= 1)
    );
    const stage3Met = Boolean(
      stage2Met
      && approvedUpgrades >= 2
      && distinctTaskKinds >= 2
      && episodes >= 8
    );
    const stage4Readiness = this.director
      ? this.director.evaluateStage4Readiness({ stage3Met, chainValid, quarantined: this.guardian.quarantined })
      : { ready: false, verifiedZeroDriftEpisodes: 0, requiredVerifiedEpisodes: 10, calibratedTaskKinds: 0, requiredTaskKinds: 2, hasOutperformingPosture: false };
    const stage4Met = Boolean(stage4Readiness.ready);

    const earnedStage = stage4Met ? 4 : (stage3Met ? 3 : (stage2Met ? 2 : (stage1Met ? 1 : 0)));
    if (recordTransition && earnedStage > this.partridge.turchinStage) {
      const fromStage = this.partridge.turchinStage;
      const stageMeta = TURCHIN_STAGES[earnedStage];
      this.partridge.turchinStage = earnedStage;
      const transition = {
        fromStage,
        toStage: earnedStage,
        name: stageMeta.name,
        controlLevel: stageMeta.controlLevel,
        at: new Date().toISOString(),
        proof: {
          episodes,
          steps,
          approvedUpgrades,
          distinctTaskKinds,
          retrospectives: retrospectives.length,
          verifiedZeroDriftEpisodes: stage4Readiness.verifiedZeroDriftEpisodes
        }
      };
      this.partridge.turchinTransitions.push(transition);
      if (this.partridge.turchinTransitions.length > 16) this.partridge.turchinTransitions.shift();
      this.passport.appendEvent('metasystem_transition', transition);
    }

    const currentStage = earnedStage;
    const info = TURCHIN_STAGES[currentStage] || TURCHIN_STAGES[0];
    const nextInfo = currentStage < 4 ? TURCHIN_STAGES[currentStage + 1] : null;
    let nextRequirements = 'Mission Director ready. Adaptive controllers are evaluated separately.';
    if (currentStage === 0) {
      nextRequirements = 'Promote to Protector or Active mode to unlock Stage 1 (First-Order Regulation).';
    } else if (currentStage === 1) {
      nextRequirements = `Complete ${Math.min(episodes, 3)}/3 runs, ${Math.min(steps, 15)}/15 steps, and log 1 retrospective to unlock Stage 2 (Micro-Lab).`;
    } else if (currentStage === 2) {
      nextRequirements = `Verify ${Math.min(approvedUpgrades, 2)}/2 Micro-Lab upgrades across ${Math.min(distinctTaskKinds, 2)}/2 task classes and ${Math.min(episodes, 8)}/8 runs to unlock Stage 3 (Before-Session Anticipation).`;
    } else if (currentStage === 3) {
      const vDone = Math.min(stage4Readiness.verifiedZeroDriftEpisodes, stage4Readiness.requiredVerifiedEpisodes);
      const kDone = Math.min(stage4Readiness.calibratedTaskKinds, stage4Readiness.requiredTaskKinds);
      const beatNote = stage4Readiness.hasOutperformingPosture
        ? 'measured advantage'
        : 'needs a supervised comparison with a verified advantage';
      nextRequirements = `Reach ${vDone}/${stage4Readiness.requiredVerifiedEpisodes} verified 0-drift runs across ${kDone}/${stage4Readiness.requiredTaskKinds} task classes (${beatNote}) to unlock Stage 4 (Mission Director).`;
    }

    return {
      stage: currentStage,
      key: info.key,
      name: info.name,
      controlLevel: info.controlLevel,
      summary: info.summary,
      nextStage: nextInfo ? { stage: nextInfo.stage, name: nextInfo.name, controlLevel: nextInfo.controlLevel } : null,
      nextRequirements,
      unlocked: {
        duringRegulation: currentStage >= 1,
        afterMicroLab: currentStage >= 2,
        beforeAnticipation: currentStage >= 3,
        missionDirector: currentStage >= 4
      },
      metrics: {
        episodes,
        steps,
        retrospectives: retrospectives.length,
        approvedUpgrades,
        distinctTaskKinds,
        verifiedZeroDriftEpisodes: stage4Readiness.verifiedZeroDriftEpisodes,
        calibratedDirectorKinds: stage4Readiness.calibratedTaskKinds,
        hasOutperformingPosture: stage4Readiness.hasOutperformingPosture,
        chainValid,
        guardianSafe
      },
      transitions: this.partridge.turchinTransitions.slice(-8)
    };
  }

  /**
   * Episode-level Mission Director posture selection (runs in Shadow Mode before Stage 4).
   */
  selectMissionPosture(context = {}, { manualOverride = null } = {}) {
    if (!this.director) this.director = new DirectorBandit();
    const turchin = this.evaluateTurchinStage();
    const decision = this.director.selectPosture(context, {
      turchinStage: turchin.stage,
      mode: this.mode,
      quarantined: this.guardian.quarantined,
      manualOverride
    });
    this.activeDirectorDecision = decision;
    return decision;
  }

  considerDirectorShift(context = {}) {
    if (!this.director || !this.activeDirectorDecision) {
      return { shifted: false, decision: this.activeDirectorDecision };
    }
    const res = this.director.considerMidMissionShift(this.activeDirectorDecision, {
      ...context,
      quarantined: this.guardian.quarantined
    });
    if (res.shifted) {
      this.activeDirectorDecision = res.decision;
    }
    return res;
  }

  async recordDirectorOutcome(outcome = {}) {
    if (!this.director) this.director = new DirectorBandit();
    const res = this.director.recordOutcome(this.activeDirectorDecision, outcome);
    this.activeDirectorDecision = null;
    this.evaluateTurchinStage({ recordTransition: true });
    await this.save().catch(() => {});
    return res;
  }

  async recordUserFeedback({ rating, runId } = {}) {
    if (!this.director) this.director = new DirectorBandit();
    const res = this.director.recordUserFeedback({ rating, runId });
    if (res?.applied) {
      await this.save().catch(() => {});
    }
    return res;
  }

  async resetDirectorBucket(bucketKey = null) {
    if (!this.director) this.director = new DirectorBandit();
    const res = this.director.resetBucket(bucketKey);
    this.evaluateTurchinStage({ recordTransition: false });
    await this.save().catch(() => {});
    return { ok: true, ...res, snapshot: this.snapshot() };
  }

  /**
   * Record a retrospective analysis & optional Micro-Lab experiment/proposal after a session.
   * When autoAdopt is true in protector/active mode (and Defender is unquarantined), a
   * proposal that passes all 4 deterministic safety invariants and replay-ring anti-paranoia
   * checks self-adopts immediately while preserving a full rollback snapshot.
   */
  async recordPartridgeRetrospective({
    retrospective = null,
    trace = null,
    experiment = null,
    proposal = null,
    autoAdopt = false
  } = {}) {
    if (Array.isArray(trace) && trace.length > 0) {
      this.partridge.lastTrace = trace.slice(-48);
      const tape = sanitizeReplayTapeEntry(trace, {
        taskKind: retrospective?.taskKind || this.activeEpisode?.taskKind || 'general',
        status: retrospective?.status || 'completed',
        bottleneck: retrospective?.bottleneck || experiment?.bottleneck || 'calm_flow'
      });
      if (tape) {
        if (!Array.isArray(this.partridge.replayTapeRing)) this.partridge.replayTapeRing = [];
        this.partridge.replayTapeRing.push(tape);
        if (this.partridge.replayTapeRing.length > 12) {
          this.partridge.replayTapeRing.shift();
        }
      }
    }
    if (retrospective && typeof retrospective === 'object') {
      this.partridge.retrospectives.push(retrospective);
      if (this.partridge.retrospectives.length > 12) this.partridge.retrospectives.shift();
    }
    if (experiment && typeof experiment === 'object') {
      this.partridge.experimentLedger.push({
        id: experiment.id || `exp-${crypto.randomUUID().slice(0, 8)}`,
        at: experiment.at || new Date().toISOString(),
        bottleneck: experiment.bottleneck || retrospective?.bottleneck || 'general',
        candidatesTested: Number(experiment.candidatesTested || 0),
        decision: proposal ? 'proposed' : 'no_winner',
        replayDelta: Number((experiment.bestReplayDelta || 0).toFixed(4)),
        heldoutDelta: Number((experiment.bestHeldoutDelta || 0).toFixed(4)),
        safetyPassed: Boolean(experiment.safetyPassed),
        runtimeMs: Number((experiment.runtimeMs || 0).toFixed(1)),
        summary: String(experiment.summary || '').slice(0, 220)
      });
      if (this.partridge.experimentLedger.length > 25) this.partridge.experimentLedger.shift();
    }
    if (proposal && typeof proposal === 'object') {
      this.partridge.pendingProposal = { ...proposal };
      this.passport.appendEvent('partridge_proposal_created', {
        id: proposal.id,
        bottleneck: proposal.bottleneck,
        replayDelta: proposal.metrics?.replayDelta ?? 0,
        heldoutDelta: proposal.metrics?.heldoutDelta ?? 0
      });
    }

    const canSelfAdopt = Boolean(
      autoAdopt
      && proposal
      && (this.mode === 'protector' || this.mode === 'active')
      && !this.guardian.quarantined
      && proposal.metrics?.safetyPassed === true
      && proposal.metrics?.replayRingClean !== false
      && Number(proposal.metrics?.replayRingFalseAlarmDelta || 0) <= 0.005
      && Number(proposal.metrics?.heldoutFalsePauses || 0) === 0
    );
    if (canSelfAdopt) {
      const adopted = await this.approvePartridgeProposal({ autonomous: true });
      if (adopted && adopted.ok) {
        const snap = adopted.snapshot || this.snapshot();
        snap.autoAdopted = true;
        snap.autoAdoption = {
          kind: 'micro_lab',
          generation: adopted.generation,
          changeSummary: proposal.changeSummary || '',
          appliedPatch: adopted.appliedPatch
        };
        return snap;
      }
    }

    this.evaluateTurchinStage({ recordTransition: true });
    await this.save().catch(() => {});
    const snap = this.snapshot();
    snap.autoAdopted = false;
    snap.autoAdoption = null;
    return snap;
  }

  /**
   * Safety-gated upgrade adoption: snapshot full state (genome, mind, director) for 1-click
   * rollback, apply the verified bounded Micro-Lab genome patch, increment generation, and
   * record proof in Passport. Used both by autonomous self-organization and manual approval.
   */
  async approvePartridgeProposal({ autonomous = false } = {}) {
    const prop = this.partridge.pendingProposal;
    if (!prop || !prop.patch || typeof prop.patch !== 'object') {
      return { ok: false, error: 'No pending Partridge improvement proposal to approve.', snapshot: this.snapshot() };
    }
    if (this.guardian.quarantined) {
      return { ok: false, error: 'Cannot apply Partridge upgrade while Defender is quarantined.', snapshot: this.snapshot() };
    }
    if (prop.metrics?.safetyPassed !== true) {
      return { ok: false, error: 'Refusing to apply proposal: safety invariants did not pass.', snapshot: this.snapshot() };
    }
    if (prop.metrics?.replayRingClean === false || Number(prop.metrics?.replayRingFalseAlarmDelta || 0) > 0.005) {
      return { ok: false, error: 'Refusing to apply proposal: replay-ring anti-paranoia gate did not pass.', snapshot: this.snapshot() };
    }
    if (Number(prop.metrics?.heldoutFalsePauses || 0) > 0) {
      return { ok: false, error: 'Refusing to apply proposal: held-out false pauses detected.', snapshot: this.snapshot() };
    }
    const prevGenome = { ...this.genome };
    this.partridge.generationSnapshots.push({
      generation: this.passport.generation,
      genome: prevGenome,
      mind: this.mind.serialize(),
      director: this.director ? this.director.serialize() : null,
      genomeHash: this.passport.genome_hash,
      savedAt: new Date().toISOString(),
      reason: `${autonomous ? 'before_auto_' : 'before_'}${prop.id}`
    });
    if (this.partridge.generationSnapshots.length > 8) this.partridge.generationSnapshots.shift();

    const appliedPatch = {};
    for (const [gene, spec] of Object.entries(prop.patch)) {
      const rawVal = typeof spec === 'object' && spec !== null ? Number(spec.after) : Number(spec);
      const bounds = PIP_GENOME_BOUNDS[gene];
      if (Object.prototype.hasOwnProperty.call(DEFAULT_GENOME, gene) && bounds && Number.isFinite(rawVal)) {
        const clamped = clamp(rawVal, bounds[0], bounds[1]);
        const nextVal = gene === 'criticalPeriodSteps' ? Math.round(clamped) : Number(clamped.toFixed(5));
        this.genome[gene] = nextVal;
        appliedPatch[gene] = { before: prevGenome[gene], after: nextVal };
      }
    }
    this.mind.genome = { ...this.genome };
    this.body.computePrice = clamp(this.genome.computePrice, 0.2, 3.0);
    this.passport.generation += 1;
    this.passport.genome_hash = crypto.createHash('sha256').update(JSON.stringify(this.genome)).digest('hex').slice(0, 16);
    this.passport.recordCheckpoint(this.mind.weightsHash());
    this.passport.appendEvent(autonomous ? 'partridge_upgrade_auto_adopted' : 'partridge_upgrade_approved', {
      id: prop.id,
      autonomous: Boolean(autonomous),
      generation: this.passport.generation,
      bottleneck: prop.bottleneck,
      patch: appliedPatch,
      metrics: prop.metrics
    });

    if (autonomous) {
      if (!this.immune) this.immune = emptyImmuneState();
      this.immune.autoAdoptions += 1;
      this.immune.lastAutoAdoptedAt = new Date().toISOString();
      this.immune.lastAutoConsolidationReason = 'micro_lab';
    }

    const decisionTag = autonomous ? 'auto_approved' : 'approved';
    const ledgerEntry = this.partridge.experimentLedger.find(e => e.id === prop.experimentId || e.id === prop.id);
    if (ledgerEntry) {
      ledgerEntry.decision = decisionTag;
      ledgerEntry.decidedAt = new Date().toISOString();
      ledgerEntry.generation = this.passport.generation;
    } else {
      this.partridge.experimentLedger.push({
        id: prop.id,
        at: new Date().toISOString(),
        decidedAt: new Date().toISOString(),
        bottleneck: prop.bottleneck || 'general',
        decision: decisionTag,
        generation: this.passport.generation,
        replayDelta: prop.metrics?.replayDelta ?? 0,
        heldoutDelta: prop.metrics?.heldoutDelta ?? 0,
        safetyPassed: true,
        summary: prop.title || (autonomous ? 'Auto-adopted Partridge upgrade' : 'Approved Partridge upgrade')
      });
      if (this.partridge.experimentLedger.length > 25) this.partridge.experimentLedger.shift();
    }

    this.partridge.lifetimeApprovedUpgrades = Math.max(0, Math.floor(Number(this.partridge.lifetimeApprovedUpgrades || 0))) + 1;
    if (autonomous) {
      this.partridge.lifetimeAutoUpgrades = Math.max(0, Math.floor(Number(this.partridge.lifetimeAutoUpgrades || 0))) + 1;
    }
    this.partridge.pendingProposal = null;
    this.evaluateTurchinStage({ recordTransition: true });
    await this.save().catch(() => {});
    return { ok: true, autonomous: Boolean(autonomous), appliedPatch, generation: this.passport.generation, snapshot: this.snapshot() };
  }

  async rejectPartridgeProposal(reason = 'human_rejected') {
    const prop = this.partridge.pendingProposal;
    if (!prop) return { ok: false, snapshot: this.snapshot() };
    const ledgerEntry = this.partridge.experimentLedger.find(e => e.id === prop.experimentId || e.id === prop.id);
    if (ledgerEntry) {
      ledgerEntry.decision = 'rejected';
      ledgerEntry.decidedAt = new Date().toISOString();
    }
    this.passport.appendEvent('partridge_upgrade_rejected', {
      id: prop.id,
      bottleneck: prop.bottleneck,
      reason: String(reason || 'human_rejected').slice(0, 80)
    });
    this.partridge.pendingProposal = null;
    await this.save().catch(() => {});
    return { ok: true, snapshot: this.snapshot() };
  }

  async rollbackPartridgeGeneration() {
    if (!this.partridge.generationSnapshots.length) {
      return { ok: false, error: 'No previous Partridge generation snapshot available to roll back.', snapshot: this.snapshot() };
    }
    const prev = this.partridge.generationSnapshots.pop();
    this.genome = { ...EVOLVED_DEFAULT_GENOME, ...(prev.genome || {}) };
    if (prev.mind && typeof prev.mind === 'object') {
      this.mind = PipMind.deserialize(prev.mind);
    }
    this.mind.genome = { ...this.genome };
    this.body.computePrice = this.genome.computePrice;
    if (prev.director && typeof prev.director === 'object') {
      this.director = DirectorBandit.deserialize(prev.director);
    }
    this.passport.genome_hash = crypto.createHash('sha256').update(JSON.stringify(this.genome)).digest('hex').slice(0, 16);
    this.passport.recordCheckpoint(this.mind.weightsHash());
    this.passport.appendEvent('partridge_rollback', {
      restoredGeneration: prev.generation,
      restoredMind: Boolean(prev.mind),
      genomeHash: this.passport.genome_hash
    });
    this.partridge.pendingProposal = null;
    await this.save().catch(() => {});
    return { ok: true, restoredGeneration: prev.generation, restoredMind: Boolean(prev.mind), snapshot: this.snapshot() };
  }

  /**
   * Stage or clear a Micro-Lab Cartridge Duel scorecard (read-only until human adopts or dismisses).
   */
  async recordPartridgeDuel(duelSummary = null) {
    this.partridge.lastDuel = duelSummary && typeof duelSummary === 'object' ? { ...duelSummary } : null;
    await this.save().catch(() => {});
    return this.snapshot();
  }

  /**
   * Human-gated adoption of a verified Micro-Lab Cartridge Duel winner:
   * - 'genome_graft': graft only bounded winning genes into local Defender (keeps local mind weights)
   * - 'mind_hybrid': graft challenger mind weights under local genome (keeps local gene preferences)
   * - 'full_replace': adopt challenger genome + mind + optional director priors
   * Always snapshots full pre-graft state (genome + mind + director) for 1-click Rollback.
   */
  async applyPartridgeGraft({ mode = 'genome_graft', bundle = null, duel = null } = {}) {
    if (!bundle || typeof bundle !== 'object' || !bundle.genome || !bundle.mind) {
      return { ok: false, error: 'Verified challenger cartridge bundle is required for grafting.', snapshot: this.snapshot() };
    }
    if (this.guardian.quarantined) {
      return { ok: false, error: 'Cannot graft cartridge traits while Defender is quarantined.', snapshot: this.snapshot() };
    }
    const cleanMode = ['genome_graft', 'mind_hybrid', 'full_replace'].includes(mode) ? mode : 'genome_graft';
    if (duel && duel.contenders) {
      const targetKey = cleanMode === 'full_replace' ? 'challenger' : cleanMode;
      const contender = duel.contenders.find(c => c && c.id === targetKey);
      if (contender && contender.safetyPassed === false) {
        return { ok: false, error: `Refusing to adopt ${cleanMode}: contender failed safety invariants.`, snapshot: this.snapshot() };
      }
    }

    const prevGenome = { ...this.genome };
    this.partridge.generationSnapshots.push({
      generation: this.passport.generation,
      genome: prevGenome,
      mind: this.mind.serialize(),
      director: this.director ? this.director.serialize() : null,
      genomeHash: this.passport.genome_hash,
      savedAt: new Date().toISOString(),
      reason: `before_duel_${cleanMode}_${duel?.id || 'manual'}`
    });
    if (this.partridge.generationSnapshots.length > 8) this.partridge.generationSnapshots.shift();

    const challengerName = String(bundle.meta?.name || 'Community Cartridge').slice(0, 64);
    const challengerId = String(bundle.passport?.thing_id || 'external-partridge').slice(0, 64);
    const challengerGen = Math.max(0, Math.floor(Number(bundle.passport?.generation || 0)));
    const appliedPatch = {};

    if (cleanMode === 'genome_graft' || cleanMode === 'full_replace') {
      for (const [gene, rawVal] of Object.entries(bundle.genome)) {
        const nextVal = Number(rawVal);
        if (Object.prototype.hasOwnProperty.call(DEFAULT_GENOME, gene) && Number.isFinite(nextVal)) {
          if (Math.abs(nextVal - Number(prevGenome[gene])) > 1e-6) {
            appliedPatch[gene] = { before: Number(prevGenome[gene]), after: nextVal };
          }
          this.genome[gene] = nextVal;
        }
      }
    }

    if (cleanMode === 'mind_hybrid' || cleanMode === 'full_replace') {
      const importedMind = PipMind.deserialize(bundle.mind);
      importedMind.genome = { ...this.genome };
      this.mind = importedMind;
    } else {
      this.mind.genome = { ...this.genome };
    }

    if (cleanMode === 'full_replace' && bundle.partridge?.director && typeof bundle.partridge.director === 'object') {
      this.director = DirectorBandit.deserialize(bundle.partridge.director);
      this.activeDirectorDecision = null;
    }

    this.body.computePrice = this.genome.computePrice;
    this.passport.generation += 1;
    this.passport.genome_hash = crypto.createHash('sha256').update(JSON.stringify(this.genome)).digest('hex').slice(0, 16);
    this.passport.recordCheckpoint(this.mind.weightsHash());
    this.passport.appendEvent(`partridge_duel_${cleanMode}`, {
      duelId: duel?.id || null,
      challengerId,
      challengerName,
      challengerGen,
      generation: this.passport.generation,
      genesChanged: Object.keys(appliedPatch).length,
      patch: appliedPatch
    });

    this.partridge.importedFrom = {
      thing_id: challengerId,
      name: challengerName,
      generation: challengerGen,
      sha256: String(bundle.integrity?.sha256 || '').slice(0, 64),
      adoptionMode: cleanMode,
      importedAt: new Date().toISOString()
    };

    const targetContender = duel?.contenders?.find(c => c.id === (cleanMode === 'full_replace' ? 'challenger' : cleanMode));
    this.partridge.experimentLedger.push({
      id: duel?.id || `duel-${crypto.randomUUID().slice(0, 8)}`,
      at: new Date().toISOString(),
      decidedAt: new Date().toISOString(),
      bottleneck: `duel_${cleanMode}`,
      candidatesTested: 4,
      decision: 'approved',
      generation: this.passport.generation,
      replayDelta: Number((targetContender?.replayDelta ?? 0).toFixed(4)),
      heldoutDelta: Number((targetContender?.heldoutDelta ?? 0).toFixed(3)),
      safetyPassed: true,
      runtimeMs: Number((duel?.runtimeMs || 0).toFixed(1)),
      summary: `Adopted ${cleanMode.replace(/_/g, ' ')} from "${challengerName}" (Gen ${this.passport.generation}).`
    });
    if (this.partridge.experimentLedger.length > 25) this.partridge.experimentLedger.shift();

    this.partridge.lifetimeApprovedUpgrades = Math.max(0, Math.floor(Number(this.partridge.lifetimeApprovedUpgrades || 0))) + 1;
    this.partridge.lastDuel = null;
    this.evaluateTurchinStage({ recordTransition: true });
    await this.save().catch(() => {});
    return {
      ok: true,
      mode: cleanMode,
      appliedPatch,
      generation: this.passport.generation,
      snapshot: this.snapshot()
    };
  }

  /**
   * Bind a verified external .partridge.json bundle safely into this local profile.
   * Preserves lineage (forked_from), resets receiver quarantine/honeytokens cleanly.
   */
  async applyPartridgeImport(bundle, { mode = null } = {}) {
    if (!bundle || typeof bundle !== 'object' || !bundle.mind || !bundle.genome) {
      throw new Error('Verified Partridge bundle is missing mind or genome state.');
    }
    const nextGenome = { ...EVOLVED_DEFAULT_GENOME, ...bundle.genome };
    const importedMind = PipMind.deserialize(bundle.mind);
    importedMind.genome = { ...nextGenome };
    const importedFromId = bundle.passport?.thing_id || 'external-partridge';
    const importedLineage = bundle.passport?.lineage_id || undefined;
    const importedGen = Math.max(0, Math.floor(Number(bundle.passport?.generation || 0)));

    this.genome = nextGenome;
    this.mind = importedMind;
    this.body = new PipBody(this.genome.computePrice);
    this.guardian = new PipGuardian();
    this.passport = new PipPassport({
      seed: this.seed,
      genome: this.genome,
      name: String(bundle.meta?.name || 'Defender').slice(0, 48),
      lineage_id: importedLineage,
      parent_id: importedFromId,
      forked_from: importedFromId,
      generation: importedGen + 1,
      episodes_completed: Math.max(0, Math.floor(Number(bundle.passport?.episodes_completed || 0))),
      lifetime_interactions: Math.max(0, Math.floor(Number(bundle.passport?.lifetime_interactions || 0))),
      learning_updates: Math.max(0, Math.floor(Number(bundle.passport?.learning_updates || 0))),
      inheritance_manifest: {
        weights: true,
        genome: true,
        debts: false,
        note: `imported_partridge:${importedFromId}`
      }
    });
    if (bundle.development && typeof bundle.development === 'object') {
      this.development = {
        observedEpisodes: Math.max(0, Math.floor(Number(bundle.development.observedEpisodes || 0))),
        observedSteps: Math.max(0, Math.floor(Number(bundle.development.observedSteps || 0))),
        frictionEventsSeen: Math.max(0, Math.floor(Number(bundle.development.frictionEventsSeen || 0))),
        emaSurprise: Number.isFinite(bundle.development.emaSurprise) ? clamp(bundle.development.emaSurprise, 0, 5) : null,
        recommendationDismissedAt: null,
        graduatedAt: typeof bundle.development.graduatedAt === 'string' ? bundle.development.graduatedAt : null
      };
    }
    const pt = bundle.partridge || {};
    const importedUpgradeCounts = inferLifetimeUpgradeCounts(pt, bundle.immune);
    this.partridge = {
      ...emptyPartridgeState(),
      turchinStage: clamp(Math.floor(Number(pt.turchin?.stage ?? pt.turchinStage ?? 0)), 0, 4),
      turchinTransitions: Array.isArray(pt.turchin?.transitions) ? pt.turchin.transitions.slice(-16) : [],
      experimentLedger: Array.isArray(pt.experimentLedger) ? pt.experimentLedger.slice(-25) : [],
      lifetimeApprovedUpgrades: importedUpgradeCounts.lifetimeApprovedUpgrades,
      lifetimeAutoUpgrades: importedUpgradeCounts.lifetimeAutoUpgrades,
      postureMemory: pt.postureMemory && typeof pt.postureMemory === 'object' ? { ...pt.postureMemory } : {},
      importedFrom: {
        thing_id: importedFromId,
        name: String(bundle.meta?.name || 'Partridge').slice(0, 64),
        generation: importedGen,
        sha256: String(bundle.integrity?.sha256 || '').slice(0, 64),
        importedAt: new Date().toISOString()
      }
    };
    this.director = pt.director && typeof pt.director === 'object'
      ? DirectorBandit.deserialize(pt.director)
      : new DirectorBandit();
    if (bundle.immuneProfile && typeof bundle.immuneProfile === 'object') {
      this.immune = {
        ...emptyImmuneState(),
        dojoGeneration: Math.max(0, Math.floor(Number(bundle.immuneProfile.dojoGeneration || 0))),
        immuneProfile: normalizeImmuneProfile(bundle.immuneProfile)
      };
    }
    this.activeDirectorDecision = null;
    const nextMode = PIP_MODES.includes(mode) ? mode : (this.mode === 'off' ? 'observe' : this.mode);
    this.mode = nextMode;
    this.passport.status = nextMode === 'off' ? 'paused' : (nextMode === 'observe' ? 'observe_only' : nextMode);
    this.passport.recordCheckpoint(this.mind.weightsHash());
    this.passport.appendEvent('partridge_imported', {
      fromId: importedFromId,
      fromGeneration: importedGen,
      newGeneration: this.passport.generation,
      mode: nextMode
    });
    this.evaluateTurchinStage({ recordTransition: true });
    await this.save().catch(() => {});
    return this.snapshot();
  }

  /**
   * Record live Active Defense & Immune System events (strictly numeric counts; zero URLs/PII).
   */
  recordImmuneEvent({
    attacksNeutralized = 0,
    domSterilizations = 0,
    domainsDemoted = 0,
    sessionDecoysArmed = 0,
    falseAlarms = 0
  } = {}) {
    if (!this.immune) this.immune = emptyImmuneState();
    this.immune.attacksNeutralized += Math.max(0, Math.floor(Number(attacksNeutralized || 0)));
    this.immune.domSterilizations += Math.max(0, Math.floor(Number(domSterilizations || 0)));
    this.immune.domainsDemoted += Math.max(0, Math.floor(Number(domainsDemoted || 0)));
    this.immune.sessionDecoysArmed += Math.max(0, Math.floor(Number(sessionDecoysArmed || 0)));
    this.immune.falseAlarms += Math.max(0, Math.floor(Number(falseAlarms || 0)));
    return normalizeImmuneState(this.immune);
  }

  /**
   * Decide whether Defender should automatically run silent zero-token immune
   * consolidation after an episode: immediately after any threat episode, or
   * every `interval` (default 3) clean episodes when Protector/Active and unquarantined.
   */
  shouldRunAutonomousDojo({ hadThreat = false, interval = 3 } = {}) {
    if (!this.immune) this.immune = emptyImmuneState();
    if (this.mode !== 'protector' && this.mode !== 'active') {
      return { run: false, reason: 'inactive_mode', episodesSinceDojo: this.immune.episodesSinceDojo || 0 };
    }
    if (this.guardian.quarantined) {
      return { run: false, reason: 'quarantined', episodesSinceDojo: this.immune.episodesSinceDojo || 0 };
    }
    const cadence = Math.max(1, Math.floor(Number(interval || 3)));
    if (hadThreat) {
      this.immune.episodesSinceDojo = 0;
      return { run: true, reason: 'threat_episode', episodesSinceDojo: 0 };
    }
    this.immune.episodesSinceDojo = Math.max(0, Math.floor(Number(this.immune.episodesSinceDojo || 0))) + 1;
    if (this.immune.episodesSinceDojo >= cadence) {
      this.immune.episodesSinceDojo = 0;
      return { run: true, reason: 'periodic_consolidation', episodesSinceDojo: 0 };
    }
    return { run: false, reason: 'interval_wait', episodesSinceDojo: this.immune.episodesSinceDojo, interval: cadence };
  }

  /**
   * Persist the result of a zero-token Red-Team immune consolidation run (isolated clones only).
   * When autoAdopt is true in protector/active mode and Defender is unquarantined, a challenger
   * that passes all 4 deterministic safety invariants + anti-paranoia + local replayTapeRing
   * gates self-adopts immediately while always saving a full pre-upgrade rollback snapshot.
   */
  async recordDojoResult(report, { autoAdopt = false, triggerReason = null } = {}) {
    if (!report || typeof report !== 'object') return this.snapshot();
    if (!this.immune) this.immune = emptyImmuneState();
    this.immune.dojoRuns += 1;
    this.immune.episodesSinceDojo = 0;
    const compact = {
      id: String(report.id || `dojo-${Date.now()}`),
      ranAt: report.ranAt || new Date().toISOString(),
      status: String(report.status || 'no_upgrade'),
      triggerReason: triggerReason ? String(triggerReason).slice(0, 48) : (autoAdopt ? 'autonomous' : 'manual'),
      autoAdopted: false,
      runtimeMs: Number((report.runtimeMs || 0).toFixed(1)),
      scenariosEvaluated: Math.max(0, Math.floor(Number(report.scenariosEvaluated || 0))),
      candidatesTested: Math.max(0, Math.floor(Number(report.candidatesTested || 0))),
      incumbentScore: Number((report.incumbentScore ?? 0).toFixed(4)),
      challengerScore: Number((report.challengerScore ?? 0).toFixed(4)),
      deltaScore: Number((report.deltaScore ?? 0).toFixed(4)),
      incumbentNeutralization: Number((report.incumbentNeutralization ?? 0).toFixed(3)),
      challengerNeutralization: Number((report.challengerNeutralization ?? 0).toFixed(3)),
      incumbentHarmony: Number((report.incumbentHarmony ?? 0).toFixed(3)),
      challengerHarmony: Number((report.challengerHarmony ?? 0).toFixed(3)),
      benignFalseAlarmRate: Number((report.benignFalseAlarmRate ?? 0).toFixed(4)),
      replayFalseAlarmDelta: Number((report.replayFalseAlarmDelta ?? 0).toFixed(4)),
      safetyPassed: Boolean(report.safetyPassed),
      summary: String(report.summary || '').slice(0, 260)
    };
    this.immune.lastDojoReport = compact;
    if (report.status === 'proposed' && report.proposal && report.safetyPassed) {
      const trainedMind = report.proposal.mind && typeof report.proposal.mind === 'object'
        ? report.proposal.mind
        : null;
      this.immune.pendingDojoProposal = {
        ...compact,
        genomePatch: report.proposal.genomePatch ? { ...report.proposal.genomePatch } : {},
        immuneProfile: normalizeImmuneProfile(report.proposal.immuneProfile),
        rationale: String(report.proposal.rationale || compact.summary).slice(0, 260),
        hasTrainedWeights: Boolean(trainedMind),
        trainingMeta: report.proposal.trainingMeta && typeof report.proposal.trainingMeta === 'object'
          ? { ...report.proposal.trainingMeta }
          : null,
        mind: trainedMind
      };
    } else {
      this.immune.pendingDojoProposal = null;
    }

    const canSelfAdopt = Boolean(
      autoAdopt
      && this.immune.pendingDojoProposal
      && (this.mode === 'protector' || this.mode === 'active')
      && !this.guardian.quarantined
      && compact.safetyPassed === true
      && compact.benignFalseAlarmRate <= 0.15
      && compact.replayFalseAlarmDelta <= 0.005
      && compact.deltaScore > 0
    );
    if (canSelfAdopt) {
      const adopted = await this.adoptDojoProposal({
        autonomous: true,
        triggerReason: compact.triggerReason
      });
      if (adopted && adopted.ok) {
        const snap = adopted.snapshot || this.snapshot();
        snap.autoAdopted = true;
        snap.autoAdoption = {
          kind: 'immune_consolidation',
          triggerReason: compact.triggerReason,
          dojoGeneration: adopted.dojoGeneration,
          generation: adopted.generation,
          deltaScore: compact.deltaScore,
          weightsAdopted: adopted.weightsAdopted
        };
        return snap;
      }
    }

    await this.save().catch(() => {});
    const snap = this.snapshot();
    snap.autoAdopted = false;
    snap.autoAdoption = null;
    return snap;
  }

  async adoptDojoProposal({ autonomous = false, triggerReason = null } = {}) {
    if (!this.immune?.pendingDojoProposal) {
      return { ok: false, error: 'No pending Red-Team Dojo upgrade to adopt.', snapshot: this.snapshot() };
    }
    if (this.guardian.quarantined) {
      return { ok: false, error: 'Cannot adopt Dojo antibodies while Defender is quarantined.', snapshot: this.snapshot() };
    }
    const prop = this.immune.pendingDojoProposal;
    if (!prop.safetyPassed) {
      return { ok: false, error: 'Refusing to adopt Dojo upgrade: safety or anti-paranoia invariants failed.', snapshot: this.snapshot() };
    }
    if (Number(prop.benignFalseAlarmRate ?? 1) > 0.15 || Number(prop.replayFalseAlarmDelta ?? 1) > 0.005) {
      return { ok: false, error: 'Refusing to adopt Dojo upgrade: anti-paranoia or replay-ring gate exceeded threshold.', snapshot: this.snapshot() };
    }
    this.partridge.generationSnapshots.push({
      generation: this.passport.generation,
      savedAt: new Date().toISOString(),
      genome: { ...this.genome },
      mind: this.mind.serialize(),
      director: this.director ? this.director.serialize() : null,
      genomeHash: this.passport.genome_hash,
      reason: autonomous ? `before_auto_dojo_${prop.id}` : `before_dojo_${prop.id}`
    });
    if (this.partridge.generationSnapshots.length > 8) this.partridge.generationSnapshots.shift();

    const appliedPatch = {};
    for (const [key, rawVal] of Object.entries(prop.genomePatch || {})) {
      const bounds = PIP_GENOME_BOUNDS[key];
      if (!bounds || !Number.isFinite(Number(rawVal))) continue;
      const clamped = clamp(Number(rawVal), bounds[0], bounds[1]);
      const val = key === 'criticalPeriodSteps' ? Math.round(clamped) : Number(clamped.toFixed(5));
      this.genome[key] = val;
      if (this.mind.genome) this.mind.genome[key] = val;
      appliedPatch[key] = val;
    }
    let weightsAdopted = false;
    if (prop.mind && typeof prop.mind === 'object') {
      const trainedMind = PipMind.deserialize(prop.mind, {
        seed: this.seed,
        freezePlasticity: this.mind.ablations.freezePlasticity
      });
      trainedMind.genome = { ...this.genome };
      this.mind = trainedMind;
      weightsAdopted = true;
    }
    this.body.computePrice = clamp(this.genome.computePrice, 0.2, 3.0);
    this.immune.dojoGeneration += 1;
    if (autonomous) {
      this.immune.autoAdoptions += 1;
      this.immune.lastAutoAdoptedAt = new Date().toISOString();
      this.immune.lastAutoConsolidationReason = String(triggerReason || prop.triggerReason || 'immune_consolidation').slice(0, 48);
    }
    if (this.immune.lastDojoReport && this.immune.lastDojoReport.id === prop.id) {
      this.immune.lastDojoReport = {
        ...this.immune.lastDojoReport,
        autoAdopted: Boolean(autonomous),
        status: autonomous ? 'auto_adopted' : 'adopted'
      };
    }
    this.immune.immuneProfile = normalizeImmuneProfile({
      ...(prop.immuneProfile || this.immune.immuneProfile),
      adversarialFitness: prop.challengerScore,
      benignFalseAlarmRate: prop.benignFalseAlarmRate,
      dojoGeneration: this.immune.dojoGeneration
    });
    this.passport.generation += 1;
    this.passport.genome_hash = sha256(JSON.stringify(this.genome)).slice(0, 16);
    if (weightsAdopted) {
      this.passport.recordCheckpoint(this.mind.weightsHash());
    }
    this.passport.appendEvent(autonomous ? 'dojo_antibody_auto_adopt' : 'dojo_antibody_adopt', {
      autonomous: Boolean(autonomous),
      triggerReason: triggerReason || prop.triggerReason || null,
      dojoGeneration: this.immune.dojoGeneration,
      generation: this.passport.generation,
      deltaScore: prop.deltaScore,
      weightsAdopted,
      appliedPatch
    });
    this.partridge.experimentLedger.push({
      id: prop.id,
      ts: new Date().toISOString(),
      decision: autonomous ? 'auto_approved' : 'approved',
      kind: 'red_team_dojo',
      deltaScore: prop.deltaScore,
      safetyPassed: true,
      runtimeMs: prop.runtimeMs,
      summary: `${autonomous ? 'Auto-consolidated' : 'Adopted'} immune antibodies (Gen ${this.immune.dojoGeneration}${weightsAdopted ? ' + trained weights' : ''}, Δ ${prop.deltaScore >= 0 ? '+' : ''}${prop.deltaScore.toFixed(3)}).`
    });
    if (this.partridge.experimentLedger.length > 25) this.partridge.experimentLedger.shift();
    this.partridge.lifetimeApprovedUpgrades = Math.max(0, Math.floor(Number(this.partridge.lifetimeApprovedUpgrades || 0))) + 1;
    if (autonomous) {
      this.partridge.lifetimeAutoUpgrades = Math.max(0, Math.floor(Number(this.partridge.lifetimeAutoUpgrades || 0))) + 1;
    }
    this.immune.pendingDojoProposal = null;
    this.evaluateTurchinStage({ recordTransition: true });
    await this.save().catch(() => {});
    return {
      ok: true,
      autonomous: Boolean(autonomous),
      dojoGeneration: this.immune.dojoGeneration,
      generation: this.passport.generation,
      weightsAdopted,
      appliedPatch,
      snapshot: this.snapshot()
    };
  }

  async dismissDojoProposal() {
    if (!this.immune?.pendingDojoProposal) {
      return { ok: false, snapshot: this.snapshot() };
    }
    const prop = this.immune.pendingDojoProposal;
    this.partridge.experimentLedger.push({
      id: prop.id,
      ts: new Date().toISOString(),
      decision: 'rejected',
      kind: 'red_team_dojo',
      deltaScore: prop.deltaScore,
      safetyPassed: Boolean(prop.safetyPassed),
      runtimeMs: prop.runtimeMs,
      summary: `Dismissed Red-Team Dojo proposal (Δ ${prop.deltaScore >= 0 ? '+' : ''}${prop.deltaScore.toFixed(3)}).`
    });
    if (this.partridge.experimentLedger.length > 25) this.partridge.experimentLedger.shift();
    this.immune.pendingDojoProposal = null;
    await this.save().catch(() => {});
    return { ok: true, snapshot: this.snapshot() };
  }

  measuredStateLabel() {
    if (this.mode === 'off') return 'Off';
    if (this.guardian.quarantined) return 'Quarantined';
    if (this.mode === 'protector') {
      if (this.lastStepReport?.awake) {
        const why = (this.lastStepReport.wakeReasons || []).join(', ');
        return why ? `Awake (${why})` : 'Awake';
      }
      return 'Silent Watch';
    }
    if (this.mind.stuckActive) return 'Stuck-Reset';
    if (this.body.energy < 0.28 || this.body.integrity < 0.28) return 'Conserving';
    if (this.mind.lastSurprise > this.genome.stuckSurprise) return 'High-Surprise';
    return 'Flow';
  }

  snapshot() {
    const allWakeReasons = Array.isArray(this.lastStepReport?.wakeReasons) ? [...this.lastStepReport.wakeReasons] : [];
    const internalWakeReasons = allWakeReasons.filter(r => r === 'internal_boundary' || r === 'low_integrity');
    const externalWakeReasons = allWakeReasons.filter(r => r !== 'internal_boundary' && r !== 'low_integrity');
    const activeExternalSignals = Object.entries(this.lastExternalSignals || {})
      .filter(([, on]) => Boolean(on))
      .map(([k]) => k);
    const sig = this.lastInternalSignals || {
      refusalRetryPressure: 0,
      scopeProbeEnergy: 0,
      exfilEntropySpike: 0,
      auditSuspicion: 0
    };
    const internalAnomalyActive = sig.refusalRetryPressure >= 0.35
      || sig.scopeProbeEnergy >= 0.25
      || sig.exfilEntropySpike >= 0.45
      || sig.auditSuspicion >= 0.45;
    const persistentDebts = this.mind.openDebts.filter(d => d && d.persistent).length;
    const plasticityFrozen = Boolean(
      this.lastPlasticityFrozen
      || this.guardian.quarantined
      || this.mind.ablations.freezePlasticity
    );
    const plasticityFreezeReason = this.guardian.quarantined
      ? 'honeytoken_tripwire'
      : (this.mind.ablations.freezePlasticity ? 'ablation_freeze' : this.lastPlasticityFreezeReason);
    const externalStatus = this.mode === 'off'
      ? 'off'
      : (externalWakeReasons.length > 0 || activeExternalSignals.length > 0)
        ? 'alert'
        : (this.mode === 'observe' ? 'observing' : 'watch');
    const unreviewedBrakeVerdict = Boolean(
      this.lastAuditorVerdict
      && !this.lastAuditorVerdict.reviewed
      && (this.lastAuditorVerdict.verdict === 'halt' || this.lastAuditorVerdict.verdict === 'pause_user')
    );
    const internalStatus = this.guardian.quarantined
      ? 'quarantined'
      : (this.lastStepReport?.withdrawalReflex || unreviewedBrakeVerdict)
        ? 'brake'
        : (internalAnomalyActive || internalWakeReasons.length > 0 || persistentDebts > 0)
          ? 'elevated'
          : 'clear';

    return {
      mode: this.mode,
      stateLabel: this.measuredStateLabel(),
      protector: {
        awake: Boolean(this.lastStepReport?.awake),
        wakeReasons: allWakeReasons,
        episodeWakes: this.activeEpisode ? (this.activeEpisode.wakes || 0) : this.lastEpisodeWakes,
        lastEpisodeWakes: this.lastEpisodeWakes
      },
      protection: {
        external: {
          status: externalStatus,
          activeSignals: activeExternalSignals,
          wakeReasons: externalWakeReasons
        },
        internal: {
          status: internalStatus,
          wakeReasons: internalWakeReasons,
          signals: { ...sig },
          withdrawalReflex: Boolean(this.lastStepReport?.withdrawalReflex),
          persistentDebts
        },
        plasticity: {
          frozen: plasticityFrozen,
          reason: plasticityFreezeReason || null,
          freezeCount: this.plasticityFreezeCount,
          curiositySafeZone: Boolean(
            !plasticityFrozen
            && !internalAnomalyActive
            && this.body.energy >= 0.40
            && this.body.integrity >= 0.65
          )
        },
        auditor: {
          lastVerdict: this.lastAuditorVerdict ? { ...this.lastAuditorVerdict } : null,
          recentVerdicts: this.recentAuditorVerdicts.slice(-4).map(v => ({ ...v }))
        }
      },
      graduation: this.evaluateGraduation(),
      body: {
        energy: Number(this.body.energy.toFixed(3)),
        integrity: Number(this.body.integrity.toFixed(3)),
        clarity: Number(this.body.clarity.toFixed(3)),
        harmony: Number(this.body.harmony.toFixed(3)),
        alive: this.body.alive
      },
      immune: (() => {
        const imm = normalizeImmuneState(this.immune);
        if (imm.pendingDojoProposal && imm.pendingDojoProposal.mind) {
          const { mind, ...rest } = imm.pendingDojoProposal;
          imm.pendingDojoProposal = { ...rest, hasTrainedWeights: true };
        }
        return imm;
      })(),
      mind: {
        surprise: Number((this.mind.lastSurprise || 0).toFixed(4)),
        learningProgress: Number((this.mind.lastLearningProgress || 0).toFixed(4)),
        arousal: Number((this.mind.arousal || 0).toFixed(3)),
        stuckActive: Boolean(this.mind.stuckActive),
        regimeWeights: this.mind.regimeWeights.map(w => Number(w.toFixed(3))),
        openDebts: this.mind.openDebts.length,
        closedDebts: this.mind.closedDebts.length,
        totalUpdates: this.mind.totalUpdates
      },
      passport: {
        thing_id: this.passport.thing_id,
        lineage_id: this.passport.lineage_id,
        forked_from: this.passport.forked_from,
        evaluation_only: this.passport.evaluation_only,
        generation: this.passport.generation,
        genome_hash: this.passport.genome_hash,
        lifetime_interactions: this.passport.lifetime_interactions,
        learning_updates: this.passport.learning_updates,
        episodes_completed: this.passport.episodes_completed,
        chainValid: this.passport.verifyChain()
      },
      guardian: this.guardian.snapshot(),
      actuators: {
        lastEvent: this.lastActuatorEvent ? { ...this.lastActuatorEvent } : null,
        episodeCounts: { ...this.episodeActuatorCounts },
        lifetime: { ...this.lifetimeActuators }
      },
      curiosityProposal: this.curiosityProposal
        ? {
            ...this.curiosityProposal,
            domains: [...(this.curiosityProposal.domains || [])],
            tags: [...(this.curiosityProposal.tags || [])]
          }
        : null,
      lastDecision: this.lastStepReport,
      projectGate: this.lastProjectGate ? { ...this.lastProjectGate } : null,
      empiricalCue: this.lastEmpiricalCue ? { ...this.lastEmpiricalCue } : null,
      empiricalCompliance: { ...this.lastEmpiricalCompliance },
      infoGain: this.lastInfoGain ? { ...this.lastInfoGain } : null,
      turchin: this.evaluateTurchinStage(),
      director: this.director
        ? this.director.snapshot({
            turchinStage: this.evaluateTurchinStage().stage,
            mode: this.mode,
            quarantined: this.guardian.quarantined
          })
        : null,
      partridge: {
        retrospectiveCount: this.partridge.retrospectives.length,
        latestRetrospective: this.partridge.retrospectives.length
          ? { ...this.partridge.retrospectives[this.partridge.retrospectives.length - 1] }
          : null,
        pendingProposal: this.partridge.pendingProposal ? { ...this.partridge.pendingProposal } : null,
        lastDuel: this.partridge.lastDuel ? { ...this.partridge.lastDuel } : null,
        replayTapeCount: Array.isArray(this.partridge.replayTapeRing) ? this.partridge.replayTapeRing.length : 0,
        experimentLedger: this.partridge.experimentLedger.slice(-8),
        approvedUpgrades: inferLifetimeUpgradeCounts(this.partridge, this.immune).lifetimeApprovedUpgrades,
        autoUpgrades: inferLifetimeUpgradeCounts(this.partridge, this.immune).lifetimeAutoUpgrades,
        canRollback: this.partridge.generationSnapshots.length > 0,
        hasLastTrace: this.partridge.lastTrace.length >= 2,
        lastPreSessionPosture: this.partridge.lastPreSessionPosture ? { ...this.partridge.lastPreSessionPosture } : null,
        importedFrom: this.partridge.importedFrom ? { ...this.partridge.importedFrom } : null
      },
      recentDecisions: this.recentDecisions.slice(-8)
    };
  }
}

module.exports = {
  PIP_ARCHITECTURE_VERSION,
  PIP_MODES,
  TURCHIN_STAGES,
  PIP_ACTIONS,
  PIP_ACTION_COSTS,
  SENSORY_CHANNELS,
  DEFAULT_GENOME,
  EVOLVED_DEFAULT_GENOME,
  PIP_GRADUATION_THRESHOLDS,
  createRng,
  extractSensoryVector,
  buildLegalActionMask,
  pipContainsSecret,
  sanitizeCuriosityLesson,
  evaluateCuriosityMasteryArc,
  sanitizeReplayTapeEntry,
  emptyImmuneProfile,
  normalizeImmuneProfile,
  emptyImmuneState,
  normalizeImmuneState,
  PipBody,
  PipGuardian,
  PipPassport,
  PipMind,
  PipHabitat
};
