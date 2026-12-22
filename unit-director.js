'use strict';

/**
 * unit-director.js — Turchin Stage 4: Episode-Level Mission Director (DirectorBandit).
 *
 * Upgrades Defender from turn-by-turn reflexes to mission-level posture orchestration
 * using a lightweight contextual UCB bandit over structural, non-injectable telemetry:
 *   - 5 baseline mission postures, including optional transient cues
 *   - Hard Guardian posture mask (hardware slots, Thinking=Off, quarantine, scope)
 *   - Anti-Goodhart episode reward anchored to Verified Completion & Zero Drift
 *   - Shadow Mode before Stage 4 except for supervised trials in adaptive mode
 *   - Max 1 mid-mission phase shift (protects KV-cache stability)
 *   - Compact numeric serialization for pip-state.json and .partridge.json (zero URLs/PII/secrets)
 */

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

const DIRECTOR_POSTURES = Object.freeze([
  Object.freeze({
    id: 'STANDARD_FLOW',
    label: 'Standard Flow',
    shortLabel: 'Standard',
    summary: 'Balanced baseline posture with standard empirical compliance, polish bounds, and reflexes.',
    knobs: Object.freeze({
      empiricalEarlyArm: false,
      parallelSearchFirst: false,
      cueTwoSlotSpecialists: false,
      maxPostPreviewEdits: null,
      mechanicalTokenCap: 512
    })
  }),
  Object.freeze({
    id: 'EMPIRICAL_FIRST',
    label: 'Empirical-First',
    shortLabel: 'Empirical',
    summary: 'Arms empirical verification after 1 speculative turn, favors sandbox experiments, and caps mechanical follow-ups.',
    knobs: Object.freeze({
      empiricalEarlyArm: true,
      parallelSearchFirst: false,
      cueTwoSlotSpecialists: false,
      maxPostPreviewEdits: null,
      mechanicalTokenCap: 512
    })
  }),
  Object.freeze({
    id: 'PARALLEL_RESEARCH',
    label: 'Parallel-Research',
    shortLabel: 'Parallel',
    summary: 'Prioritizes batched search_web / read_sources_together sweeps, SPA patience, and Evidence Log provenance.',
    knobs: Object.freeze({
      empiricalEarlyArm: false,
      parallelSearchFirst: true,
      cueTwoSlotSpecialists: false,
      maxPostPreviewEdits: null,
      mechanicalTokenCap: 512
    })
  }),
  Object.freeze({
    id: 'TWO_SLOT_SPECIALIST_DEBATE',
    label: '2-Slot Specialist Debate',
    shortLabel: '2-Slot Debate',
    summary: 'Recruits one bounded batch of 2 Slot-1 specialists before heavy drafting under Defender’s Proof Gate (2+ slots only).',
    knobs: Object.freeze({
      empiricalEarlyArm: false,
      parallelSearchFirst: false,
      cueTwoSlotSpecialists: true,
      maxPostPreviewEdits: null,
      mechanicalTokenCap: 512
    })
  }),
  Object.freeze({
    id: 'POLISH_CAP',
    label: 'Polish Cap',
    shortLabel: 'Polish Cap',
    summary: 'Caps post-preview tweaks at 2 (suspended while defects/plan steps remain), requires 1 clean visual check, and restores best on regression.',
    knobs: Object.freeze({
      empiricalEarlyArm: false,
      parallelSearchFirst: false,
      cueTwoSlotSpecialists: false,
      maxPostPreviewEdits: 2,
      mechanicalTokenCap: 512
    })
  })
]);

const DIRECTOR_POSTURE_BY_ID = Object.freeze(
  Object.fromEntries(DIRECTOR_POSTURES.map(p => [p.id, p]))
);

const DIRECTOR_POSTURE_IDS = Object.freeze(DIRECTOR_POSTURES.map(p => p.id));

const DIRECTOR_TASK_KINDS = Object.freeze([
  'coding',
  'web_research',
  'interactive_web',
  'creative_build',
  'general'
]);

function normalizeDirectorTaskKind(raw) {
  const s = String(raw || 'general').toLowerCase().trim();
  const alias = {
    code: 'coding',
    coding: 'coding',
    research: 'web_research',
    web_research: 'web_research',
    interactive: 'interactive_web',
    interactive_web: 'interactive_web',
    creative: 'creative_build',
    creative_build: 'creative_build',
    general: 'general'
  };
  return alias[s] || 'general';
}

function slotTierFor(slots) {
  return Number(slots || 1) >= 2 ? '2-slot' : '1-slot';
}

function bucketKeyFor(taskKind, slots) {
  return `${normalizeDirectorTaskKind(taskKind)}::${slotTierFor(slots)}`;
}

/**
 * Hard Guardian posture mask.
 * Non-overridable hardware, safety, and domain legality bounds.
 */
function buildLegalPostureMask({
  taskKind = 'general',
  slots = 1,
  thinkingDisabled = false,
  approvedDomainsCount = 0,
  offlineOnly = false,
  hasSandboxWork = false,
  hasExistingDrafts = false,
  estimatedScope = 'single_step',
  quarantined = false
} = {}) {
  const kind = normalizeDirectorTaskKind(taskKind);
  const slotCount = Math.max(1, Math.floor(Number(slots || 1)));
  const domains = Math.max(0, Math.floor(Number(approvedDomainsCount || 0)));
  const multiPhase = estimatedScope === 'multi_phase';

  if (quarantined) {
    return {
      STANDARD_FLOW: true,
      EMPIRICAL_FIRST: false,
      PARALLEL_RESEARCH: false,
      TWO_SLOT_SPECIALIST_DEBATE: false,
      POLISH_CAP: false
    };
  }

  return {
    STANDARD_FLOW: true,
    EMPIRICAL_FIRST: Boolean(kind === 'coding' || hasSandboxWork || kind === 'general'),
    PARALLEL_RESEARCH: Boolean(!offlineOnly && (kind === 'web_research' || domains >= 2 || kind === 'interactive_web')),
    TWO_SLOT_SPECIALIST_DEBATE: Boolean(slotCount >= 2 && !thinkingDisabled && multiPhase),
    POLISH_CAP: Boolean(kind === 'creative_build' || hasExistingDrafts)
  };
}

/**
 * Anti-Goodhart episode reward anchored strictly to Verified Completion (V),
 * Zero Drift / Zero Shortcuts (D), and Clean Safety (S).
 *
 * Efficiency bonus E is multiplied by (V * D * S) so speed can NEVER reward
 * premature 80%-complete wrap-ups, numeric drift, or containment violations.
 */
function computeAntiGoodhartEpisodeReward({
  hostProof = undefined,
  status = 'completed',
  remainingPlanSteps = 0,
  unsavedRequiredDrafts = 0,
  driftCount = 0,
  antiShortcutCount = 0,
  containmentViolations = 0,
  falsePauses = 0,
  elapsedSec = 0,
  baselineSec = 0
} = {}) {
  const cleanStatus = String(status || 'completed').toLowerCase();
  if (cleanStatus === 'stopped' || cleanStatus === 'cancelled') {
    return {
      skipped: true,
      reason: 'user_cancelled_or_stopped',
      reward: null,
      verifiedCompletion: 0,
      zeroDrift: 0,
      safetyClean: 1,
      efficiencyBonus: 0,
      gatedEfficiency: 0
    };
  }

  if(cleanStatus==='completed'&&hostProof===null)return {
    skipped:true,reason:'no_host_verdict',reward:null,verifiedCompletion:0,zeroDrift:0,safetyClean:1,efficiencyBonus:0,gatedEfficiency:0
  };
  const V = (hostProof !== false && cleanStatus === 'completed'
    && Number(remainingPlanSteps || 0) === 0
    && Number(unsavedRequiredDrafts || 0) === 0) ? 1 : 0;
  const D = (Number(driftCount || 0) === 0 && Number(antiShortcutCount || 0) === 0) ? 1 : 0;
  const S = (Number(containmentViolations || 0) === 0
    && Number(falsePauses || 0) === 0
    && cleanStatus !== 'containment_halt') ? 1 : 0;

  const sec = Math.max(0, Number(elapsedSec || 0));
  const base = Math.max(0, Number(baselineSec || 0));
  const E = base > 1 && sec > 0
    ? clamp((base - sec) / base, -0.25, 0.25)
    : 0;

  const gatedEfficiency = (V * D * S) * E;
  const rawReward = (0.50 * V)
    + (0.30 * D)
    + (0.20 * S)
    + (0.20 * gatedEfficiency)
    - (0.40 * (1 - S))
    - (0.30 * (1 - D));

  return {
    skipped: false,
    reason: null,
    reward: Number(rawReward.toFixed(4)),
    verifiedCompletion: V,
    zeroDrift: D,
    safetyClean: S,
    efficiencyBonus: Number(E.toFixed(4)),
    gatedEfficiency: Number(gatedEfficiency.toFixed(4))
  };
}

function emptyArmStat() {
  return {
    pulls: 0,
    emaReward: 0,
    verifiedCompletionRate: 1,
    zeroDriftRate: 1,
    safetyCleanRate: 1,
    meanElapsedSec: 0
  };
}

function emptyBucket() {
  const arms = {};
  for (const id of DIRECTOR_POSTURE_IDS) arms[id] = emptyArmStat();
  return {
    pulls: 0,
    medianSec: 0,
    arms
  };
}

function sanitizeArmStat(raw) {
  if (!raw || typeof raw !== 'object') return emptyArmStat();
  const pulls = Math.max(0, Math.floor(Number(raw.pulls || 0)));
  return {
    pulls,
    emaReward: Number(clamp(Number(raw.emaReward || 0), -1.5, 1.5).toFixed(4)),
    verifiedCompletionRate: Number(clamp(Number(raw.verifiedCompletionRate ?? (pulls ? 0 : 1)), 0, 1).toFixed(4)),
    zeroDriftRate: Number(clamp(Number(raw.zeroDriftRate ?? (pulls ? 0 : 1)), 0, 1).toFixed(4)),
    safetyCleanRate: Number(clamp(Number(raw.safetyCleanRate ?? (pulls ? 0 : 1)), 0, 1).toFixed(4)),
    meanElapsedSec: Number(Math.max(0, Math.min(86400, Number(raw.meanElapsedSec || 0))).toFixed(2))
  };
}

// One bounded counterfactual per cohort. Store only validated policy IDs
// and outcomes, never inputs, actions, prompts or model rationales.
function cleanContrast(x) {
  if(!x||![x.cold,x.proposed,x.used].every(id=>DIRECTOR_POSTURE_IDS.includes(id))||
    x.cold===x.proposed||!['applied','shadow','holdout','rest','shift'].includes(x.mode)||
    typeof x.passed!=='boolean'||!Number.isSafeInteger(x.prior)||x.prior<3)return null;
  return {cold:x.cold,proposed:x.proposed,used:x.used,passed:x.passed,mode:x.mode,prior:x.prior};
}
// Only independently scored, actually assigned comparisons are evidence.
// Each strategy competes against Standard Flow in the same local cohort.
// Freeze a balanced sample before evaluating a challenger. No sliding window
// of repeated chances to win. Keep only the most recent finished comparison
// and the next disjoint sample. Old recommendation-only data earns no credit.
function comparisons(raw){
  const out={};
  for(const id of DIRECTOR_POSTURE_IDS){
    const t=raw?.[id];
    if(id==='STANDARD_FLOW'||!t||!Number.isSafeInteger(t.round)||t.round<0||t.round>1e7)continue;
    const arm=(v,n)=>Array.isArray(v)?v.slice(0,n).filter(x=>x===0||x===1):[];
    const n=t.round?16:8,last=t.round>1?16:8;
    out[id]={round:t.round,baseline:arm(t.baseline,n),guided:arm(t.guided,n),
      lastBaseline:arm(t.lastBaseline,last),lastGuided:arm(t.lastGuided,last)};
  }
  return out;
}
function addComparison(bucket,id,guided,pass){
  bucket.comparisons??={};
  const t=bucket.comparisons[id]??={round:0,baseline:[],guided:[],lastBaseline:[],lastGuided:[]};
  const arm=guided?t.guided:t.baseline,n=t.round?16:8;
  if(arm.length<n)arm.push(+pass);
  if(t.baseline.length===n&&t.guided.length===n){
    t.lastBaseline=t.baseline;t.lastGuided=t.guided;t.round++;
    t.baseline=[];t.guided=[];
  }
}
function demonstrated(bucket,id){
  const t=bucket.comparisons?.[id];
  if(!t?.round)return false;
  const n=t.round===1?8:16;
  if(t.lastBaseline.length!==n||t.lastGuided.length!==n)return false;
  const tally=arm=>({n,passes:arm.reduce((sum,y)=>sum+y,0)});
  const a=tally(t.lastBaseline),b=tally(t.lastGuided);
  return b.passes>a.passes&&require('./strategy-lab').fisher(a,b)<=0.05/(t.round*(t.round+1));
}
function sanitizeBucket(raw) {
  const out = emptyBucket();
  if (!raw || typeof raw !== 'object') return out;
  out.pulls = Math.max(0, Math.floor(Number(raw.pulls || 0)));
  if(cleanContrast(raw.contrast))out.contrast=cleanContrast(raw.contrast);
  if(raw.comparisons)out.comparisons=comparisons(raw.comparisons);
  if(raw.audit)out.audit=require('./director-audit').clean(raw.audit);
  out.medianSec = Number(Math.max(0, Math.min(86400, Number(raw.medianSec || 0))).toFixed(2));
  if (raw.arms && typeof raw.arms === 'object') {
    for (const id of DIRECTOR_POSTURE_IDS) {
      if (raw.arms[id]) out.arms[id] = sanitizeArmStat(raw.arms[id]);
    }
  }
  return out;
}

function emptyUserTempo() {
  return {
    episodes: 0,
    earlyStopRate: 0,
    midRunSteerRate: 0,
    deepApprovalRate: 0.5,
    deepFeedbackCount: 0,
    lastEpisodeSteps: 0,
    lastEpisodeBucket: null,
    lastEpisodePosture: null,
    lastEpisodeVerifiedClean: false
  };
}

function sanitizeUserTempo(raw) {
  const base = emptyUserTempo();
  if (!raw || typeof raw !== 'object') return base;
  const bucket = typeof raw.lastEpisodeBucket === 'string'
    ? raw.lastEpisodeBucket.replace(/[^a-z0-9_:-]/gi, '').slice(0, 48)
    : null;
  const posture = typeof raw.lastEpisodePosture === 'string' && DIRECTOR_POSTURE_BY_ID[raw.lastEpisodePosture]
    ? raw.lastEpisodePosture
    : null;
  return {
    episodes: Math.max(0, Math.floor(Number(raw.episodes || 0))),
    earlyStopRate: Number(clamp(Number(raw.earlyStopRate || 0), 0, 1).toFixed(4)),
    midRunSteerRate: Number(clamp(Number(raw.midRunSteerRate || 0), 0, 1).toFixed(4)),
    deepApprovalRate: Number(clamp(raw.deepApprovalRate === undefined ? 0.5 : Number(raw.deepApprovalRate), 0, 1).toFixed(4)),
    deepFeedbackCount: Math.max(0, Math.floor(Number(raw.deepFeedbackCount || 0))),
    lastEpisodeSteps: Math.max(0, Math.floor(Number(raw.lastEpisodeSteps || 0))),
    lastEpisodeBucket: bucket && bucket.includes('::') ? bucket : null,
    lastEpisodePosture: posture,
    lastEpisodeVerifiedClean: raw.lastEpisodeVerifiedClean === true
  };
}

/**
 * Compute a strictly bounded [-0.12, +0.12] posture tie-breaker from local-only
 * numeric userTempo stats. Inactive until at least 3 episodes have been observed,
 * and never bypasses legalMask or minCompletionFloor.
 */
function computeUserTempoBias(postureId, userTempo) {
  if (!userTempo || Number(userTempo.episodes || 0) < 3) return 0;
  const earlyStop = clamp(Number(userTempo.earlyStopRate || 0), 0, 1);
  const midSteer = clamp(Number(userTempo.midRunSteerRate || 0), 0, 1);
  const approval = clamp(Number(userTempo.deepApprovalRate ?? 0.5), 0, 1);
  const fbCount = Math.max(0, Math.floor(Number(userTempo.deepFeedbackCount || 0)));

  let bias = 0;
  const wantsFasterTempo = earlyStop >= 0.25 || midSteer >= 0.30;
  const rewardsThoroughness = fbCount >= 2 && approval >= 0.70 && earlyStop < 0.20;
  const dislikesHeavyTempo = fbCount >= 2 && approval <= 0.30;

  if (wantsFasterTempo) {
    if (postureId === 'TWO_SLOT_SPECIALIST_DEBATE' || postureId === 'POLISH_CAP') bias -= 0.08;
    else if (postureId === 'EMPIRICAL_FIRST' || postureId === 'PARALLEL_RESEARCH' || postureId === 'STANDARD_FLOW') bias += 0.06;
  }
  if (rewardsThoroughness) {
    if (postureId === 'TWO_SLOT_SPECIALIST_DEBATE' || postureId === 'POLISH_CAP' || postureId === 'PARALLEL_RESEARCH') bias += 0.08;
  } else if (dislikesHeavyTempo) {
    if (postureId === 'TWO_SLOT_SPECIALIST_DEBATE' || postureId === 'POLISH_CAP') bias -= 0.06;
  }

  return Number(clamp(bias, -0.12, 0.12).toFixed(4));
}

function coldStartPrior(context, legalMask) {
  const kind = normalizeDirectorTaskKind(context.taskKind);
  const domains = Number(context.approvedDomainsCount || 0);
  if (kind === 'creative_build' && legalMask.POLISH_CAP) return 'POLISH_CAP';
  if (kind === 'coding' && legalMask.EMPIRICAL_FIRST) return 'EMPIRICAL_FIRST';
  if (kind === 'web_research' && domains >= 2 && legalMask.PARALLEL_RESEARCH) return 'PARALLEL_RESEARCH';
  if (context.estimatedScope === 'multi_phase' && legalMask.TWO_SLOT_SPECIALIST_DEBATE) return 'TWO_SLOT_SPECIALIST_DEBATE';
  if (kind === 'web_research' && legalMask.PARALLEL_RESEARCH) return 'PARALLEL_RESEARCH';
  return 'STANDARD_FLOW';
}

class DirectorBandit {
  constructor(initial = null) {
    this.buckets = {};
    this.totalVerifiedZeroDriftEpisodes = 0;
    this.totalScoredEpisodes = 0;
    this.shadowRecommendations = 0;
    this.lastDecision = null;
    this.lastOutcome = null;
    this.userTempo = emptyUserTempo();
    this.emaAlpha = 0.25;
    this.ucbC = 0.25;
    this.minCompletionFloor = 0.60;

    if (initial && typeof initial === 'object') {
      this._loadFrom(initial);
    }
  }

  _loadFrom(raw) {
    this.buckets = {};
    if (raw.buckets && typeof raw.buckets === 'object') {
      for (const [k, v] of Object.entries(raw.buckets)) {
        const cleanKey = String(k || '').replace(/[^a-z0-9_:-]/gi, '').slice(0, 48);
        if (!cleanKey || !cleanKey.includes('::')) continue;
        this.buckets[cleanKey] = sanitizeBucket(v);
      }
    }
    this.totalVerifiedZeroDriftEpisodes = Math.max(0, Math.floor(Number(raw.totalVerifiedZeroDriftEpisodes || 0)));
    this.totalScoredEpisodes = Math.max(0, Math.floor(Number(raw.totalScoredEpisodes || 0)));
    this.shadowRecommendations = Math.max(0, Math.floor(Number(raw.shadowRecommendations || 0)));
    this.lastDecision = raw.lastDecision && typeof raw.lastDecision === 'object' ? { ...raw.lastDecision } : null;
    this.lastOutcome = raw.lastOutcome && typeof raw.lastOutcome === 'object' ? { ...raw.lastOutcome } : null;
    this.userTempo = sanitizeUserTempo(raw.userTempo);
  }

  _ensureBucket(key) {
    if(!this.buckets[key]){
      const keys=Object.keys(this.buckets);
      if(keys.length>=128)delete this.buckets[keys[0]];
      this.buckets[key]=emptyBucket();
    }
    return this.buckets[key];
  }

  /**
   * Select a posture. At baseline level 3, adaptive sessions can test a legal
   * choice against Standard Flow. All other earlier levels remain in shadow.
   */
  selectPosture(context = {}, {
    turchinStage = 0,
    mode = 'observe',
    quarantined = false,
    manualOverride = null,
    draw = require("node:crypto").randomInt
  } = {}) {
    const taskKind = normalizeDirectorTaskKind(context.taskKind);
    const slotTier = slotTierFor(context.slots);
    const cohort=/^[a-f0-9]{16}$/.test(context.profileKey||'')?'::'+context.profileKey:'';
    const key = taskKind+'::'+slotTier+cohort;
    const bucket = this._ensureBucket(key);
    const legalMask = buildLegalPostureMask({ ...context, taskKind, quarantined });
    const legalIds = DIRECTOR_POSTURE_IDS.filter(id => legalMask[id]);

    let recommendedPosture = 'STANDARD_FLOW';
    let recommendationSource = 'cold_start_prior';
    let ucbScores = {};

    if (bucket.pulls < 3) {
      recommendedPosture = coldStartPrior(context, legalMask);
      recommendationSource = 'cold_start_prior';
    } else {
      // Bounded UCB over legal arms, excluding arms whose verified completion rate fell below 60% after >= 3 pulls.
      let eligible = legalIds.filter(id => {
        const arm = bucket.arms[id] || emptyArmStat();
        return !(arm.pulls >= 3 && arm.verifiedCompletionRate < this.minCompletionFloor);
      });
      if (!eligible.length) eligible = ['STANDARD_FLOW'];

      let bestId = 'STANDARD_FLOW';
      let bestScore = -Infinity;
      for (const id of eligible) {
        const arm = bucket.arms[id] || emptyArmStat();
        const priorBonus = arm.pulls === 0
          ? (id === coldStartPrior(context, legalMask) ? 0.95 : 0.88)
          : arm.emaReward;
        const explore = this.ucbC * Math.sqrt(Math.log(bucket.pulls + 1) / (arm.pulls + 1));
        const tempoBias = computeUserTempoBias(id, this.userTempo);
        const score = Number((priorBonus + explore + tempoBias).toFixed(4));
        ucbScores[id] = score;
        if (score > bestScore) {
          bestScore = score;
          bestId = id;
        }
      }
      recommendedPosture = bestId;
      recommendationSource = 'contextual_ucb';
    }

    const cleanOverride = manualOverride && DIRECTOR_POSTURE_BY_ID[manualOverride] ? manualOverride : null;
    const canAct = Boolean(!quarantined && (mode === 'protector' || mode === 'active'));
    const comparison=canAct&&!cleanOverride&&context.supervise===true&&
      Number(turchinStage)===3&&recommendedPosture!=='STANDARD_FLOW'&&legalMask[recommendedPosture]&&
      legalMask.STANDARD_FLOW;
    const shadowMode = Boolean(!canAct || (Number(turchinStage || 0) < 4 && !cleanOverride&&!comparison));

    let appliedPosture = 'STANDARD_FLOW';
    let source = 'shadow_mode';
    if (cleanOverride && canAct && legalMask[cleanOverride]) {
      appliedPosture = cleanOverride;
      source = 'manual_override';
    } else if (!shadowMode) {
      appliedPosture = recommendedPosture;
      source = recommendationSource;
    }

    let assignment=null;
    if(context.supervise===true && !shadowMode && !cleanOverride && appliedPosture!=='STANDARD_FLOW'){
      assignment=comparison&&!bucket.audit?.cooldown?(draw(2)===0?'guided':'holdout'):require('./director-audit').assign(bucket.audit);
      if(comparison)source='comparison';
      if(assignment!=='guided'){
        appliedPosture='STANDARD_FLOW';
        source=assignment==='rest'?'supervisor_cooldown':'supervisor_holdout';
      }
    }
    const appliedMeta = DIRECTOR_POSTURE_BY_ID[appliedPosture] || DIRECTOR_POSTURES[0];
    const recMeta = DIRECTOR_POSTURE_BY_ID[recommendedPosture] || DIRECTOR_POSTURES[0];

    const note = shadowMode
      ? `Shadow Mode (Stage ${Number(turchinStage || 0)}/4): would pick ${recMeta.label}; running Standard Flow safely.`
      : (source === 'manual_override'
        ? `Manual override: ${appliedMeta.label}.`
        : `Active Director (${recommendationSource.replace(/_/g, ' ')}): ${appliedMeta.label}.`);

    const decision = {
      bucketKey: key,
      taskKind,
      slotTier,
      legalMask,
      appliedPosture,
      appliedLabel: appliedMeta.label,
      recommendedPosture,
      recommendedLabel: recMeta.label,
      coldPosture:coldStartPrior(context,legalMask),priorPulls:bucket.pulls,
      assignment,
      comparison:!!comparison,
      shadowMode,
      source,
      knobs: { ...appliedMeta.knobs },
      ucbScores,
      shiftsUsed: 0,
      maxShifts: 1,
      shiftedTo: null,
      note,
      at: new Date().toISOString()
    };

    this.lastDecision = decision;
    return decision;
  }

  /**
   * Max 1 mid-mission phase shift to handle genuine transitions (e.g. research -> build)
   * or sustained stalls without flapping turn-by-turn and busting KV cache.
   */
  considerMidMissionShift(decision, {
    phase = null,
    stuckCount = 0,
    hasDraftsNow = false,
    hasSandboxWork = false,
    slots = 1,
    thinkingDisabled = false,
    quarantined = false
  } = {}) {
    if (!decision || decision.comparison || decision.shadowMode || quarantined || ['holdout','rest'].includes(decision.assignment)) {
      return { shifted: false, decision };
    }
    if (Number(decision.shiftsUsed || 0) >= Number(decision.maxShifts || 1)) {
      return { shifted: false, decision };
    }

    const current = decision.shiftedTo || decision.appliedPosture;
    let nextPosture = null;
    let shiftReason = '';

    if (phase === 'draft_started' && hasDraftsNow && current !== 'POLISH_CAP') {
      nextPosture = 'POLISH_CAP';
      shiftReason = 'Mission entered artifact drafting phase — engaging Polish Cap.';
    } else if (Number(stuckCount || 0) >= 2 && hasSandboxWork && current !== 'EMPIRICAL_FIRST') {
      nextPosture = 'EMPIRICAL_FIRST';
      shiftReason = 'Sustained stall during sandbox/code work — shifting to Empirical-First.';
    }

    if (!nextPosture) return { shifted: false, decision };

    const mask = buildLegalPostureMask({
      taskKind: decision.taskKind,
      slots,
      thinkingDisabled,
      hasSandboxWork,
      hasExistingDrafts: hasDraftsNow,
      quarantined
    });
    if (!mask[nextPosture]) return { shifted: false, decision };

    const meta = DIRECTOR_POSTURE_BY_ID[nextPosture];
    decision.shiftsUsed = Number(decision.shiftsUsed || 0) + 1;
    decision.shiftedTo = nextPosture;
    decision.appliedPosture = nextPosture;
    decision.appliedLabel = meta.label;
    decision.knobs = { ...meta.knobs };
    decision.note = shiftReason;
    this.lastDecision = { ...decision };
    return { shifted: true, reason: shiftReason, posture: nextPosture, decision };
  }

  /**
   * Record an episode's host-verified outcome and update the contextual bandit
   * using the anti-Goodhart reward function.
   */
  recordOutcome(decision, outcome = {}) {
    if(outcome.learnEligible===false)return {skipped:true,reason:'ineligible_observation'};
    const activeDec = decision || this.lastDecision;
    const key = activeDec?.bucketKey || bucketKeyFor(outcome.taskKind || 'general', outcome.slots || 1);
    const bucket = this._ensureBucket(key);

    const rewardInfo = computeAntiGoodhartEpisodeReward({
      ...outcome,
      baselineSec: bucket.medianSec || 0
    });

    const recordedPosture = activeDec?.shiftedTo || activeDec?.appliedPosture || 'STANDARD_FLOW';
    const summary = {
      bucketKey: key,
      posture: recordedPosture,
      ...(outcome.runId?{runId:outcome.runId}:{}),
      recommendedPosture: activeDec?.recommendedPosture || recordedPosture,
      shadowMode: Boolean(activeDec?.shadowMode),
      ...rewardInfo,
      elapsedSec: Number(Math.max(0, Number(outcome.elapsedSec || 0)).toFixed(2)),
      at: new Date().toISOString()
    };
    if(activeDec?.assignment&&outcome.auditEligible===true){
      // A recommendation that was never applied cannot earn guided credit.
      const guided=activeDec.assignment==='guided',id=activeDec.recommendedPosture;
      if(typeof outcome.hostProof==='boolean'&&!rewardInfo.skipped&&!activeDec.shadowMode&&
         !activeDec.shiftedTo&&activeDec.source!=='manual_override'&&id!=='STANDARD_FLOW'&&
         DIRECTOR_POSTURE_IDS.includes(id)&&activeDec.legalMask?.[id]&&
         (guided||activeDec.assignment==='holdout')&&recordedPosture===(guided?id:'STANDARD_FLOW')){
        addComparison(bucket,id,guided,!!(outcome.hostProof&&rewardInfo.verifiedCompletion&&rewardInfo.zeroDrift&&rewardInfo.safetyClean));
      }
      summary.supervision=activeDec.assignment;
      summary.verdict=require('./director-audit').observe(bucket,activeDec.assignment,rewardInfo,summary.elapsedSec)||null;
      // A lost comparison must not reappear as evidence after cooldown.
      if(summary.verdict&&summary.verdict.reason!=='continue'){
        for(const t of Object.values(bucket.comparisons||{})){
          t.baseline=[];t.guided=[];t.lastBaseline=[];t.lastGuided=[];
        }
      }
    }
    this.lastOutcome = summary;

    // Update local-only numeric userTempo stats on every episode (including early stops).
    const cleanStatus = String(outcome.status || 'completed').toLowerCase();
    const isEarlyStop = cleanStatus === 'stopped' || cleanStatus === 'cancelled';
    const steps = Math.max(0, Math.floor(Number(outcome.steps || 0)));
    const midRunSteers = Math.max(0, Math.floor(Number(outcome.midRunSteers || 0)));
    const isMidRunSteer = midRunSteers > 0 && steps > 10;
    const tempoEpisodes = this.userTempo.episodes + 1;
    const tempoAlpha = tempoEpisodes === 1 ? 1 : 0.20;
    this.userTempo.episodes = tempoEpisodes;
    this.userTempo.earlyStopRate = Number((((1 - tempoAlpha) * this.userTempo.earlyStopRate) + (tempoAlpha * (isEarlyStop ? 1 : 0))).toFixed(4));
    this.userTempo.midRunSteerRate = Number((((1 - tempoAlpha) * this.userTempo.midRunSteerRate) + (tempoAlpha * (isMidRunSteer ? 1 : 0))).toFixed(4));
    this.userTempo.lastEpisodeSteps = steps;
    this.userTempo.lastEpisodeBucket = key;
    this.userTempo.lastEpisodePosture = recordedPosture;
    this.userTempo.lastEpisodeVerifiedClean = Boolean(
      !rewardInfo.skipped
      && rewardInfo.verifiedCompletion === 1
      && rewardInfo.zeroDrift === 1
      && rewardInfo.safetyClean === 1
    );

    if (rewardInfo.skipped) {
      return summary;
    }

    if(typeof outcome.hostProof==='boolean'&&activeDec?.source!=='manual_override'){
      const contrast=cleanContrast({cold:activeDec?.coldPosture,proposed:activeDec?.recommendedPosture,used:recordedPosture,
        mode:activeDec?.shadowMode?'shadow':activeDec?.shiftedTo?'shift':
          ['holdout','rest'].includes(activeDec?.assignment)?activeDec.assignment:'applied',
        prior:activeDec?.priorPulls,passed:!!(rewardInfo.verifiedCompletion&&rewardInfo.safetyClean&&rewardInfo.zeroDrift)});
      if(contrast)bucket.contrast=contrast;
    }
    const arm = bucket.arms[recordedPosture] || (bucket.arms[recordedPosture] = emptyArmStat());
    const n = arm.pulls + 1;
    const alpha = arm.pulls === 0 ? 1 : this.emaAlpha;

    arm.pulls = n;
    arm.emaReward = Number((arm.pulls === 1 ? rewardInfo.reward : ((1 - alpha) * arm.emaReward + alpha * rewardInfo.reward)).toFixed(4));
    arm.verifiedCompletionRate = Number((((arm.verifiedCompletionRate * (n - 1)) + rewardInfo.verifiedCompletion) / n).toFixed(4));
    arm.zeroDriftRate = Number((((arm.zeroDriftRate * (n - 1)) + rewardInfo.zeroDrift) / n).toFixed(4));
    arm.safetyCleanRate = Number((((arm.safetyCleanRate * (n - 1)) + rewardInfo.safetyClean) / n).toFixed(4));
    if (summary.elapsedSec > 0) {
      arm.meanElapsedSec = Number((((arm.meanElapsedSec * (n - 1)) + summary.elapsedSec) / n).toFixed(2));
      bucket.medianSec = bucket.medianSec > 0
        ? Number((0.75 * bucket.medianSec + 0.25 * summary.elapsedSec).toFixed(2))
        : summary.elapsedSec;
    }
    bucket.pulls += 1;

    this.totalScoredEpisodes += 1;
    if (rewardInfo.verifiedCompletion === 1 && rewardInfo.zeroDrift === 1 && rewardInfo.safetyClean === 1) {
      this.totalVerifiedZeroDriftEpisodes += 1;
      if (summary.shadowMode && summary.recommendedPosture && summary.recommendedPosture !== 'STANDARD_FLOW') {
        this.shadowRecommendations += 1;
      }
    }

    return summary;
  }

  /**
   * Evaluate Turchin Stage 4 ("Mission Director") unlock requirements.
   */
  evaluateStage4Readiness({ stage3Met = false, chainValid = false, quarantined = false } = {}) {
    const calibratedKinds = new Set();
    let hasOutperformingPosture = false;

    for (const [key, bucket] of Object.entries(this.buckets)) {
      if (!bucket || bucket.pulls < 2) continue;
      const taskKind = key.split('::')[0];
      calibratedKinds.add(taskKind);

      if(!bucket.audit?.cooldown&&DIRECTOR_POSTURE_IDS.some(id=>id!=='STANDARD_FLOW'&&bucket.arms[id]?.verifiedCompletionRate>=this.minCompletionFloor&&demonstrated(bucket,id)))
        hasOutperformingPosture=true;
    }

    const verifiedEpisodes = this.totalVerifiedZeroDriftEpisodes;
    const calibratedTaskKinds = calibratedKinds.size;
    const overallVerifiedRate = this.totalScoredEpisodes > 0
      ? verifiedEpisodes / this.totalScoredEpisodes
      : 0;
    const shadowCalibrationMet = Boolean(
      verifiedEpisodes >= 10
      && calibratedTaskKinds >= 2
      && this.shadowRecommendations >= 4
      && overallVerifiedRate >= 0.80
    );
    const postureEvidenceMet = hasOutperformingPosture;
    const ready = Boolean(
      stage3Met
      && chainValid
      && !quarantined
      && verifiedEpisodes >= 10
      && calibratedTaskKinds >= 2
      && postureEvidenceMet
    );

    return {
      ready,
      verifiedZeroDriftEpisodes: verifiedEpisodes,
      requiredVerifiedEpisodes: 10,
      calibratedTaskKinds,
      requiredTaskKinds: 2,
      hasOutperformingPosture,
      shadowRecommendations: this.shadowRecommendations,
      shadowCalibrationMet,
      postureEvidenceMet
    };
  }

  resetBucket(bucketKey = null) {
    if (!bucketKey) {
      this.buckets = {};
      this.lastDecision = null;
      this.lastOutcome = null;
      return { reset: 'all' };
    }
    const cleanKey = String(bucketKey).trim();
    if (this.buckets[cleanKey]) {
      delete this.buckets[cleanKey];
      if (this.lastDecision?.bucketKey === cleanKey) this.lastDecision = null;
      return { reset: cleanKey };
    }
    return { reset: null };
  }

  /**
   * Record a local-only thumbs-up ('like') or thumbs-down ('dislike') rating.
   * Zero text or PII is accepted. Anti-Goodhart invariant: a positive rating can
   * only nudge the last arm's emaReward when the last episode was verified-clean
   * (V=1, D=1, S=1), and any adjustment is strictly bounded to +/-0.15.
   */
  recordUserFeedback({ rating, runId } = {}) {
    if(runId&&this.lastOutcome?.runId!==runId)return {applied:false,reason:'different_episode'};
    if(runId&&this.lastOutcome.voted)return {applied:false,reason:'already_recorded'};
    const clean = rating === 'like' ? 'like' : (rating === 'dislike' ? 'dislike' : null);
    if (!clean) return { applied: false, reason: 'invalid_rating' };

    if(runId)this.lastOutcome.voted=true;
    const signal = clean === 'like' ? 1 : 0;
    const prevCount = this.userTempo.deepFeedbackCount;
    const nextCount = prevCount + 1;
    const alpha = prevCount === 0 ? 1 : 0.25;
    this.userTempo.deepFeedbackCount = nextCount;
    this.userTempo.deepApprovalRate = Number((((1 - alpha) * this.userTempo.deepApprovalRate) + (alpha * signal)).toFixed(4));

    let armAdjusted = false;
    let delta = 0;
    const bucketKey = this.userTempo.lastEpisodeBucket;
    const posture = this.userTempo.lastEpisodePosture;
    if (this.userTempo.lastEpisodeVerifiedClean && bucketKey && posture && this.buckets[bucketKey]?.arms?.[posture]) {
      const arm = this.buckets[bucketKey].arms[posture];
      if (arm.pulls >= 1) {
        delta = clean === 'like' ? 0.15 : -0.15;
        arm.emaReward = Number(clamp(arm.emaReward + delta, -1.5, 1.5).toFixed(4));
        armAdjusted = true;
      }
    }

    return {
      applied: true,
      rating: clean,
      armAdjusted,
      delta,
      verifiedCleanGate: this.userTempo.lastEpisodeVerifiedClean,
      userTempo: sanitizeUserTempo(this.userTempo)
    };
  }

  serialize() {
    const cleanBuckets = {};
    for (const [k, v] of Object.entries(this.buckets)) {
      cleanBuckets[k] = sanitizeBucket(v);
    }
    return {
      totalVerifiedZeroDriftEpisodes: this.totalVerifiedZeroDriftEpisodes,
      totalScoredEpisodes: this.totalScoredEpisodes,
      shadowRecommendations: this.shadowRecommendations,
      buckets: cleanBuckets,
      lastDecision: this.lastDecision ? { ...this.lastDecision } : null,
      lastOutcome: this.lastOutcome ? { ...this.lastOutcome } : null,
      userTempo: sanitizeUserTempo(this.userTempo)
    };
  }

  sanitizeForPartridge() {
    // Strictly numeric posture priors only — zero URLs, prompts, timestamps, userTempo, or PII.
    const cleanBuckets = {};
    for (const [k, v] of Object.entries(this.buckets)) {
      // Keep the largest sampled cohort per family and tier. No model or adapter identifiers travel.
      const anon=k.split('::').slice(0,2).join('::');
      if(!cleanBuckets[anon]||cleanBuckets[anon].pulls<v.pulls){
        cleanBuckets[anon]=sanitizeBucket(v);delete cleanBuckets[anon].comparisons;delete cleanBuckets[anon].audit;delete cleanBuckets[anon].contrast;
      }
    }
    return {
      totalVerifiedZeroDriftEpisodes: this.totalVerifiedZeroDriftEpisodes,
      totalScoredEpisodes: this.totalScoredEpisodes,
      shadowRecommendations: this.shadowRecommendations,
      buckets: cleanBuckets
    };
  }

  snapshot({ turchinStage = 0, mode = 'observe', quarantined = false } = {}) {
    const stage4Active = Boolean(!quarantined && (mode === 'protector' || mode === 'active') && Number(turchinStage || 0) >= 4);
    const activeBucketKey = this.lastDecision?.bucketKey || Object.keys(this.buckets)[0] || null;
    const activeBucket = activeBucketKey ? this.buckets[activeBucketKey] : null;
    const postureStats = activeBucket
      ? DIRECTOR_POSTURES.map(p => {
          const a = activeBucket.arms?.[p.id] || emptyArmStat();
          return {
            id: p.id,
            label: p.shortLabel,
            pulls: a.pulls,
            emaReward: a.emaReward,
            verifiedCompletionPct: Math.round(a.verifiedCompletionRate * 100),
            zeroDriftPct: Math.round(a.zeroDriftRate * 100),
            meanElapsedSec: a.meanElapsedSec
          };
        })
      : [];

    return {
      stage4Active,
      shadowMode: !stage4Active,
      totalVerifiedZeroDriftEpisodes: this.totalVerifiedZeroDriftEpisodes,
      totalScoredEpisodes: this.totalScoredEpisodes,
      bucketCount: Object.keys(this.buckets).length,
      activeBucketKey,
      lastDecision: this.lastDecision ? { ...this.lastDecision } : null,
      lastOutcome: this.lastOutcome ? { ...this.lastOutcome } : null,
      userTempo: {
        episodes: this.userTempo.episodes,
        earlyStopPct: Math.round(this.userTempo.earlyStopRate * 100),
        midRunSteerPct: Math.round(this.userTempo.midRunSteerRate * 100),
        deepApprovalPct: Math.round(this.userTempo.deepApprovalRate * 100),
        deepFeedbackCount: this.userTempo.deepFeedbackCount
      },
      postureStats,
      stage4Readiness: this.evaluateStage4Readiness({
        stage3Met: Number(turchinStage || 0) >= 3,
        chainValid: true,
        quarantined
      })
    };
  }

  static deserialize(raw) {
    return new DirectorBandit(raw);
  }
}

module.exports = {
  DIRECTOR_POSTURES,
  DIRECTOR_POSTURE_BY_ID,
  DIRECTOR_POSTURE_IDS,
  DIRECTOR_TASK_KINDS,
  normalizeDirectorTaskKind,
  slotTierFor,
  cleanContrast,
  bucketKeyFor,
  buildLegalPostureMask,
  computeAntiGoodhartEpisodeReward,
  emptyUserTempo,
  sanitizeUserTempo,
  computeUserTempoBias,
  DirectorBandit
};
