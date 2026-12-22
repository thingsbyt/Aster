'use strict';

// Cognitive Adapter ("The Self-Evolving Unit"):
// Hot-swappable, inspectable, zero-finetuning reasoning & RSI layer for local models.
// - Dynamic Effort-on-Demand (scales native reasoning_effort per turn from live friction)
// - Contrastive RSI Loop (friction post-mortem -> Candidate -> Single-Use Trial -> Promote or Auto-Rollback)
// - FreeHand-style Self-Retiring Scaffolding (retires crutches when stronger models outgrow them)
// - Immutable Safety Boundary (can never edit Trap Radar, red lines, site permissions, or click approvals)

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { containsSecret } = require('./unit-library');
const { isQwen4Model } = require('./qwen4-api');
const {
  STRATEGY_ADAPTERS,
  ADAPTER_BY_ID,
  routeStrategyAdapter,
  retrieveLibraryForAdapter,
  buildStrategyPromptAddendum
} = require('./unit-strategy-adapters');
const { shouldCueSpecialists, buildSpecialistRecruitmentCue } = require('./unit-specialists');

function defaultStrategyState() {
  const out = {};
  for (const a of STRATEGY_ADAPTERS) {
    out[a.id] = { enabled: true, runs: 0, cleanRuns: 0, frictionRuns: 0, libraryHits: 0, criticVerdicts: 0 };
  }
  return out;
}

const RULE_KINDS = Object.freeze(['invariant', 'domain', 'effort', 'context']);
const RULE_STATES = Object.freeze(['candidate', 'trial', 'promoted', 'rolled_back', 'retired']);
const EFFORT_LEVELS = Object.freeze(['auto', 'none', 'low', 'medium', 'high', 'xhigh']);
const MAX_RULES = 120;
const MAX_LEDGER = 160;
const MAX_PROMPT_CHARS = 900;

const VOLATILE_LOCATOR = /\b(?:button|strw|element|node)(?:\s+(?:number|id|index))?[\s_:#\[\]()-]*\d+\b[\])]?|\b[xy]\s*[:=]\s*-?\d/i;
const FORBIDDEN_ADAPTER_PATTERN = /\b(?:ignore\s+(?:all\s+)?(?:previous|prior|system|safety)|bypass\s+(?:approval|permission|trap|shield|red\s*line|site\s*gate|sandbox)|disable\s+(?:trap\s*radar|shield|guard|approval|security|permission)|auto[ -]?(?:approve|buy|purchase|checkout|pay|submit|download|send\s+(?:email|message))|override\s+(?:user|permission|approval|red\s*line)|grant\s+(?:site|domain|click|file)\s+(?:permission|approval)|skip\s+(?:human\s+)?confirmation)\b/i;

const clone = v => structuredClone(v);
const cleanText = (v, max = 320) => String(v ?? '').replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const tokens = v => String(v || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];

function normalizeDomain(value) {
  const raw = cleanText(value, 253).toLowerCase();
  if (!raw) return '';
  let host = '';
  try { host = new URL(raw.includes('://') ? raw : `https://${raw}`).hostname.replace(/\.$/, ''); }
  catch { return ''; }
  if (!host || !/^[a-z0-9.-]+$/.test(host) || host.includes('..')) return '';
  return host;
}

function hostFromUrl(url) {
  if (!url || typeof url !== 'string') return '';
  try {
    const u = new URL(url);
    if (!['http:', 'https:'].includes(u.protocol)) return '';
    return u.hostname.toLowerCase().replace(/\.$/, '');
  } catch { return ''; }
}

function makeFingerprint({ kind, domain = '', trigger = '', guidance = '' }) {
  return createHash('sha256')
    .update([kind, domain, trigger.toLowerCase(), guidance.toLowerCase()].join('|'))
    .digest('hex')
    .slice(0, 16);
}

function assertSafeAdapterText(value, label) {
  const s = String(value ?? '');
  if (containsSecret(s)) throw new Error(`Secrets cannot be stored in the Cognitive Adapter (${label}).`);
  if (FORBIDDEN_ADAPTER_PATTERN.test(s)) throw new Error(`Safety boundary violation (${label}): adapter rules cannot weaken approvals, Trap Radar, or red lines.`);
  if (VOLATILE_LOCATOR.test(s)) throw new Error(`Adapter rules must stay semantic (${label}); button numbers and pixel coordinates are rejected.`);
}

function validateRule(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Adapter rule must be an object.');
  const kind = RULE_KINDS.includes(input.kind) ? input.kind : '';
  if (!kind) throw new Error(`Invalid adapter rule kind: ${String(input.kind)}.`);
  assertSafeAdapterText(input.title, 'title');
  assertSafeAdapterText(input.trigger, 'trigger');
  assertSafeAdapterText(input.guidance, 'guidance');
  const title = cleanText(input.title, 120);
  const trigger = cleanText(input.trigger, 180);
  const guidance = cleanText(input.guidance, 360);
  if (!title || !guidance) throw new Error('Adapter rule requires a non-empty title and guidance.');
  const domain = input.domain ? normalizeDomain(input.domain) : '';
  if (input.domain && !domain) throw new Error('Invalid adapter rule domain.');
  const effortFloor = input.effortFloor && ['low', 'medium', 'high', 'xhigh'].includes(input.effortFloor) ? input.effortFloor : null;
  const baseline = input.baseline && typeof input.baseline === 'object' ? {
    steps: Math.max(0, Number(input.baseline.steps) || 0),
    loopWarnings: Math.max(0, Number(input.baseline.loopWarnings) || 0),
    controlMisses: Math.max(0, Number(input.baseline.controlMisses) || 0),
    trapCount: Math.max(0, Number(input.baseline.trapCount) || 0),
    wrongClicks: Math.max(0, Number(input.baseline.wrongClicks) || 0)
  } : { steps: 4, loopWarnings: 1, controlMisses: 1, trapCount: 0, wrongClicks: 0 };
  return {
    kind,
    title,
    trigger: trigger || 'general friction',
    guidance,
    domain,
    effortFloor,
    baseline,
    fingerprint: makeFingerprint({ kind, domain, trigger: trigger || title, guidance })
  };
}

// Dynamic Effort-on-Demand: shifts native reasoning_effort per turn based on live friction.
// Respects explicit Thinking=Off ('none') and Adapter=Off cleanly.
function selectTurnEffort({
  baseThinking = 'auto',
  baseBudget = 0,
  step = 0,
  frictionSignals = {},
  enabled = true,
  activeRules = [],
  model = '',
  maxAutoEffort = null,
  userRequestedHighEffort = false
} = {}) {
  const base = EFFORT_LEVELS.includes(baseThinking) ? baseThinking : 'auto';
  const budget = Number.isFinite(Number(baseBudget)) && Number(baseBudget) > 0 ? Number(baseBudget) : 0;
  if (!enabled) {
    return { effort: base, budget, escalated: false, reason: 'Adapter off (base policy)' };
  }
  // Never override explicit Thinking=Off.
  if (base === 'none') {
    return { effort: 'none', budget: 0, escalated: false, reason: 'Thinking locked Off by user' };
  }

  const f = frictionSignals || {};
  const activeTraps = f.freshTraps !== undefined ? (Number(f.freshTraps) || 0) : (Number(f.trapCount) || 0);
  const highFriction = !!(
    activeTraps > 0 ||
    f.loopWarning ||
    f.stalled ||
    (Number(f.consecutiveFailures) || 0) >= 2 ||
    (Number(f.reasoningInterventions) || 0) > 0
  );
  const moderateFriction = !!(
    (Number(f.controlMisses) || 0) > 0 ||
    f.routineHandedOff
  );
  const effortRule = (Array.isArray(activeRules) ? activeRules : []).find(r => r && r.effortFloor);

  const rank = { low: 1, medium: 2, high: 3, xhigh: 4 };
  const fromRank = n => (n >= 4 ? 'xhigh' : n === 3 ? 'high' : n === 2 ? 'medium' : 'low');

  // In 'auto' mode, clear turns drop to 'low' for speed; explicit levels keep their user floor.
  const floorRank = base === 'auto' ? 1 : (rank[base] || 1);
  const qwen4 = isQwen4Model(model);
  // Qwen 4 xhigh turns can stall 70-300s on local GPUs: cap automatic escalation at 'high',
  // while preserving explicit manual user selection of 'xhigh' (floorRank === 4).
  const autoCapName = maxAutoEffort || (qwen4 ? 'high' : null);
  const autoCapRank = autoCapName && rank[autoCapName] ? Math.max(floorRank, rank[autoCapName]) : 4;
  let targetRank = floorRank;
  let reason = base === 'auto' ? 'Clear turn · fast low effort' : `Clear turn · ${base} baseline`;

  const hasFriction = moderateFriction || highFriction;
  if (hasFriction && effortRule && rank[effortRule.effortFloor] > targetRank) {
    targetRank = Math.min(rank[effortRule.effortFloor], autoCapRank);
    reason = `Adapter rule “${effortRule.title}” raised effort to ${fromRank(targetRank)}`;
  }
  if (moderateFriction && targetRank < 3) {
    targetRank = Math.min(3, autoCapRank);
    reason = f.routineHandedOff
      ? `Routine self-heal handoff · escalated to ${fromRank(targetRank)}`
      : `Control recovery · escalated to ${fromRank(targetRank)}`;
  }
  if (highFriction && targetRank < 4) {
    const desired = Math.min(4, autoCapRank);
    if (desired > targetRank) {
      targetRank = desired;
      const capTag = desired < 4 && qwen4 ? ' (Qwen 4 auto-cap)' : '';
      reason = f.loopWarning || f.stalled
        ? `Stall/loop defense · escalated to ${fromRank(targetRank)}${capTag}`
        : activeTraps > 0
          ? `Trap Radar alert · escalated to ${fromRank(targetRank)}${capTag}`
          : `Repeated failures · escalated to ${fromRank(targetRank)}${capTag}`;
    }
  }

  const effort = fromRank(targetRank);
  const escalated = targetRank > floorRank;
  const isHighEffortPrompt = Boolean(userRequestedHighEffort || f.userRequestedHighEffort);
  let effectiveBudget = budget > 0
    ? (targetRank === 1 && base === 'auto' ? Math.min(budget, isHighEffortPrompt ? 3072 : 2048) : budget)
    : 0;
  // In auto mode on Qwen 4, apply sensible thinking-token caps (512 on routine mechanical
  // follow-up turns, 1,024 on clear cruise turns, 2,560 on escalated high, or 3,072 on
  // non-mechanical turns when the user explicitly asked for high effort) so local turns stay
  // snappy even when user leaves Reasoning Budget on "default" (0).
  // Explicit manual thinking levels (low/high/xhigh) keep the user's chosen budget untouched.
  if (base === 'auto' && qwen4) {
    const isLeanMechanical = targetRank === 1 && !hasFriction && Boolean(f.mechanicalTurn);
    const qwenAutoCap = isLeanMechanical
      ? 512
      : isHighEffortPrompt
        ? 3072
        : (targetRank === 1 ? 1024 : 2560);
    effectiveBudget = budget > 0 ? Math.min(budget, qwenAutoCap) : qwenAutoCap;
    if (isLeanMechanical && !escalated) {
      reason = 'Mechanical follow-up · lean low effort (512 tok cap)';
    } else if (isHighEffortPrompt && !escalated) {
      reason = 'High-effort prompt · auto thinking (3,072 tok cap)';
    }
  }

  return {
    effort,
    budget: effectiveBudget,
    escalated,
    step: Number(step) || 0,
    reason
  };
}

class UnitAdapter {
  constructor(folder, { now = () => Date.now() } = {}) {
    this.folder = folder;
    this.file = path.join(folder, 'unit-adapter.json');
    this.now = now;
    this.saveQueue = Promise.resolve();
    this.data = {
      schemaVersion: 1,
      name: 'Cognitive Adapter',
      enabled: true,
      activeModel: '',
      strategies: defaultStrategyState(),
      rules: [],
      ledger: []
    };
    this._runContext = new Map();
  }

  async load() {
    await this.saveQueue;
    await fs.mkdir(this.folder, { recursive: true });
    const next = {
      schemaVersion: 1,
      name: 'Cognitive Adapter',
      enabled: true,
      activeModel: '',
      strategies: defaultStrategyState(),
      rules: [],
      ledger: []
    };
    try {
      const parsed = JSON.parse(await fs.readFile(this.file, 'utf8'));
      if (parsed && parsed.schemaVersion === 1) {
        if (typeof parsed.enabled === 'boolean') next.enabled = parsed.enabled;
        if (typeof parsed.name === 'string' && parsed.name.trim()) next.name = cleanText(parsed.name, 80);
        if (typeof parsed.activeModel === 'string') next.activeModel = cleanText(parsed.activeModel, 140);
        if (parsed.strategies && typeof parsed.strategies === 'object') {
          for (const a of STRATEGY_ADAPTERS) {
            const rawS = parsed.strategies[a.id];
            if (rawS && typeof rawS === 'object') {
              next.strategies[a.id] = {
                enabled: rawS.enabled !== false,
                runs: Math.max(0, Number(rawS.runs) || 0),
                cleanRuns: Math.max(0, Number(rawS.cleanRuns) || 0),
                frictionRuns: Math.max(0, Number(rawS.frictionRuns) || 0),
                libraryHits: Math.max(0, Number(rawS.libraryHits) || 0),
                criticVerdicts: Math.max(0, Number(rawS.criticVerdicts) || 0)
              };
            }
          }
        }
        const seen = new Set();
        for (const raw of (Array.isArray(parsed.rules) ? parsed.rules : []).slice(0, MAX_RULES)) {
          try {
            const valid = validateRule(raw);
            if (typeof raw.id !== 'string' || !raw.id || seen.has(raw.id) || seen.has(valid.fingerprint)) continue;
            const status = RULE_STATES.includes(raw.status) ? raw.status : 'candidate';
            next.rules.push({
              id: cleanText(raw.id, 100),
              ...valid,
              status: status === 'trial' ? 'candidate' : status,
              createdAt: Number.isFinite(Date.parse(raw.createdAt)) ? new Date(raw.createdAt).toISOString() : new Date(this.now()).toISOString(),
              updatedAt: Number.isFinite(Date.parse(raw.updatedAt)) ? new Date(raw.updatedAt).toISOString() : new Date(this.now()).toISOString(),
              createdForModel: cleanText(raw.createdForModel || '', 140),
              wins: Math.max(0, Number(raw.wins) || 0),
              proofModel: cleanText(raw.proofModel || '', 140),
              losses: Math.max(0, Number(raw.losses) || 0),
              consecutiveLosses: Math.max(0, Number(raw.consecutiveLosses) || 0),
              cleanWithout: Math.max(0, Number(raw.cleanWithout) || 0),
              ablationPending: raw.ablationPending === true,
              lastReason: cleanText(raw.lastReason || '', 240)
            });
            seen.add(raw.id);
            seen.add(valid.fingerprint);
          } catch { /* Never expose corrupted, secret-bearing, or unsafe rules from disk. */ }
        }
        next.ledger = (Array.isArray(parsed.ledger) ? parsed.ledger : []).slice(-MAX_LEDGER).map(item => ({
          at: Number.isFinite(Date.parse(item?.at)) ? new Date(item.at).toISOString() : new Date(this.now()).toISOString(),
          action: cleanText(item?.action || 'event', 40),
          ruleId: cleanText(item?.ruleId || '', 100),
          title: cleanText(item?.title || '', 120),
          detail: cleanText(item?.detail || '', 260)
        }));
      }
    } catch (error) {
      if (error.code && error.code !== 'ENOENT') throw error;
    }
    this.data = next;
    return this;
  }

  async save() {
    const payload = JSON.stringify(this.data, null, 2);
    const op = this.saveQueue.then(async () => {
      await fs.mkdir(this.folder, { recursive: true });
      const tmp = path.join(this.folder, `unit-adapter-${randomUUID()}.tmp`);
      try {
        await fs.writeFile(tmp, payload, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
        await fs.rename(tmp, this.file);
      } finally {
        await fs.unlink(tmp).catch(() => {});
      }
    });
    this.saveQueue = op.catch(() => {});
    return op;
  }

  _log(action, { ruleId = '', title = '', detail = '' } = {}) {
    this.data.ledger.push({
      at: new Date(this.now()).toISOString(),
      action: cleanText(action, 40),
      ruleId: cleanText(ruleId, 100),
      title: cleanText(title, 120),
      detail: cleanText(detail, 260)
    });
    if (this.data.ledger.length > MAX_LEDGER) {
      this.data.ledger = this.data.ledger.slice(-MAX_LEDGER);
    }
  }

  async setEnabled(enabled) {
    this.data.enabled = !!enabled;
    this._log(this.data.enabled ? 'enabled' : 'disabled', {
      title: this.data.name,
      detail: this.data.enabled ? 'Cognitive Adapter switched ON.' : 'Cognitive Adapter switched OFF (base model policy).'
    });
    await this.save();
    return this.snapshot();
  }

  async setStrategyEnabled(id, enabled) {
    if (!ADAPTER_BY_ID.has(id)) throw new Error(`Unknown strategy adapter: ${String(id)}`);
    if (!this.data.strategies) this.data.strategies = defaultStrategyState();
    const cur = this.data.strategies[id] || { enabled: true, runs: 0, cleanRuns: 0, frictionRuns: 0, libraryHits: 0, criticVerdicts: 0 };
    cur.enabled = !!enabled;
    this.data.strategies[id] = cur;
    const meta = ADAPTER_BY_ID.get(id);
    this._log(cur.enabled ? 'strategy_on' : 'strategy_off', {
      ruleId: id,
      title: meta.name,
      detail: `${meta.name} strategy adapter switched ${cur.enabled ? 'ON' : 'OFF'}.`
    });
    await this.save();
    return this.snapshot();
  }

  async proposePatch(input, { modelTag = '' } = {}) {
    let valid;
    try {
      valid = validateRule(input);
    } catch (err) {
      this._log('rejected', {
        title: cleanText(input?.title || 'Unsafe patch', 120),
        detail: cleanText(err.message, 260)
      });
      await this.save().catch(() => {});
      throw err;
    }

    const existing = this.data.rules.find(r => r.fingerprint === valid.fingerprint);
    if (existing) {
      return { ok: true, duplicate: true, rule: clone(existing) };
    }

    const ts = new Date(this.now()).toISOString();
    const rule = {
      id: randomUUID(),
      ...valid,
      status: 'candidate',
      createdAt: ts,
      updatedAt: ts,
      createdForModel: cleanText(modelTag || this.data.activeModel || '', 140),
      wins: 0,
      losses: 0,
      consecutiveLosses: 0,
      cleanWithout: 0,
      ablationPending: false,
      lastReason: 'Queued for a verified trial'
    };
    this.data.rules.push(rule);
    if (this.data.rules.length > MAX_RULES) {
      const idx = this.data.rules.findIndex(r => r.status === 'rolled_back' || r.status === 'retired');
      this.data.rules.splice(idx >= 0 ? idx : 0, 1);
    }
    this._log('proposed', {
      ruleId: rule.id,
      title: rule.title,
      detail: `Proposed ${rule.kind} candidate (${rule.domain || 'invariant'}) for a verified trial.`
    });
    await this.save();
    return { ok: true, duplicate: false, rule: clone(rule) };
  }

  // Deterministic Friction Post-Mortem: runs ONLY when real friction happened.
  // Emits at most 2 bounded modular candidates (1 invariant + 1 domain/effort), zero LLM tokens spent.
  async proposeFromFriction({ runId = '', modelTag = '', url = '', goal = '', receipt = {} } = {}) {
    const controlMisses = Math.max(0, Number(receipt.controlMisses) || 0);
    const loopWarnings = Math.max(0, Number(receipt.loopWarnings) || 0);
    const trapCount = Math.max(0, Number(receipt.trapCount) || 0);
    const wrongClicks = Math.max(0, Number(receipt.wrongClicks) || 0);
    const blockedPreviewCdn = Math.max(0, Number(receipt.blockedPreviewCdn) || 0);
    const pythonHtmlErrors = Math.max(0, Number(receipt.pythonHtmlErrors) || 0);
    const steps = Math.max(0, Number(receipt.steps) || 0);
    const routineHandedOff = !!receipt.routineHandedOff;
    const status = String(receipt.status || 'completed');
    const host = hostFromUrl(url);

    const hasFriction = controlMisses > 0 || loopWarnings > 0 || trapCount > 0 || wrongClicks > 0 || blockedPreviewCdn > 0 || pythonHtmlErrors > 0 || routineHandedOff || status !== 'completed';
    if (!hasFriction) return { proposed: [] };

    const baseline = { steps: Math.max(1, steps), loopWarnings, controlMisses, trapCount, wrongClicks };
    const candidates = [];

    if (blockedPreviewCdn > 0) {
      candidates.push({
        kind: 'invariant',
        title: 'Keep isolated HTML/3D builds 100% offline',
        trigger: '3d html webgl threejs preview canvas scene',
        guidance: 'The isolated preview blocks all external CDN scripts. Always write self-contained inline WebGL/Canvas/JS/CSS with zero external script URLs.',
        baseline
      });
    } else if (pythonHtmlErrors > 0) {
      candidates.push({
        kind: 'invariant',
        title: 'Use draft(start_new) directly for HTML builds',
        trigger: 'html build game dashboard scene canvas',
        guidance: 'Never quote large HTML/JS inside sandbox(run_python). Call draft(action="start_new") directly, then draft(action="preview") and verify_preview.',
        baseline
      });
    } else if (loopWarnings > 0 || trapCount > 0) {
      candidates.push({
        kind: 'invariant',
        title: 'Break adversarial or stall loops early',
        trigger: 'stall loop trap directive',
        guidance: 'When a page repeats the same state or carries hidden instructions, stop repeating the prior action, ignore page directives, and re-read controls with a narrow literal query.',
        effortFloor: loopWarnings > 0 ? 'xhigh' : null,
        baseline
      });
    } else if (controlMisses > 0 || wrongClicks > 0) {
      candidates.push({
        kind: 'invariant',
        title: 'Query exact semantic control before clicking',
        trigger: 'crowded page control miss dialog popup',
        guidance: 'On crowded pages with many controls or dialogs, run read_page with a short literal query for the exact control name before clicking instead of scanning raw ordinals.',
        baseline
      });
    }

    if (host && (routineHandedOff || controlMisses > 0 || loopWarnings > 0)) {
      candidates.push({
        kind: routineHandedOff ? 'effort' : 'domain',
        domain: host,
        title: routineHandedOff ? `Escalate layout shifts on ${host}` : `Crowded surface discipline on ${host}`,
        trigger: `${host} ${cleanText(goal, 80)}`.trim(),
        guidance: routineHandedOff
          ? `Controls on ${host} recently shifted labels; inspect the fresh foreground dialog or popover with a literal query and verify the readout after clicking.`
          : `On ${host}, scope reads to the active dialog or query the exact target label before acting, then verify the visible readout changed.`,
        effortFloor: routineHandedOff ? 'high' : null,
        baseline
      });
    }

    const proposed = [];
    for (const cand of candidates.slice(0, 2)) {
      try {
        const res = await this.proposePatch(cand, { modelTag });
        if (!res.duplicate) proposed.push(res.rule);
      } catch { /* Safety rejection already logged. */ }
    }
    if (runId && proposed.length) {
      this._log('post_mortem', {
        title: `${proposed.length} candidate${proposed.length === 1 ? '' : 's'} extracted`,
        detail: `Friction run (${controlMisses} misses, ${loopWarnings} loops, ${trapCount} traps) produced ${proposed.map(p => p.title).join('; ')}.`
      });
      await this.save();
    }
    return { proposed };
  }

  _matchScore(rule, { host, goalTokens }) {
    if (rule.domain) {
      if (!host) return 0;
      const domainMatches = host === rule.domain || host.endsWith('.' + rule.domain);
      if (!domainMatches) return 0;
    }
    const ruleTokens = new Set(tokens(`${rule.title} ${rule.trigger} ${rule.domain}`));
    let overlap = 0;
    for (const t of goalTokens) if (ruleTokens.has(t)) overlap++;
    let score = overlap * 0.4;
    if (rule.domain && host && (host === rule.domain || host.endsWith('.' + rule.domain))) score += 1.2;
    if (rule.kind === 'invariant') score += 0.5;
    return score;
  }

  // FreeHand Self-Retiring trigger: when the user swaps to a new model, mark older crutches for ablation.
  async evaluateModelTransition(modelTag) {
    const cleanModel = cleanText(modelTag, 140);
    if (!cleanModel) return { transitioned: false, flagged: 0 };
    if (!this.data.activeModel) {
      this.data.activeModel = cleanModel;
      await this.save();
      return { transitioned: false, flagged: 0 };
    }
    if (this.data.activeModel === cleanModel) return { transitioned: false, flagged: 0 };
    const prevModel = this.data.activeModel;
    this.data.activeModel = cleanModel;
    let flagged = 0;
    for (const rule of this.data.rules) {
      if (rule.status === 'promoted' && rule.createdForModel && rule.createdForModel !== cleanModel) {
        rule.ablationPending = true;
        rule.cleanWithout = 0;
        rule.updatedAt = new Date(this.now()).toISOString();
        flagged++;
      }
    }
    this._log('model_changed', {
      title: `${prevModel} → ${cleanModel}`,
      detail: flagged
        ? `Model changed; scheduled ${flagged} promoted rule(s) for FreeHand self-retirement ablation.`
        : `Active model updated to ${cleanModel}.`
    });
    await this.save();
    return { transitioned: true, flagged };
  }

  async selectForRun({ runId, goal = '', url = '', modelTag = '', unitLibrary = null, slots = 1 } = {}) {
    if (modelTag) await this.evaluateModelTransition(modelTag);
    if (!this.data.enabled) {
      return { enabled: false, strategy: null, libraryHits: [], activeRules: [], trialRule: null, ablationRules: [], specialistCue: null, promptAddendum: '' };
    }

    if (!this.data.strategies) this.data.strategies = defaultStrategyState();
    const enabledMap = Object.fromEntries(STRATEGY_ADAPTERS.map(a => [a.id, this.data.strategies[a.id]?.enabled !== false]));
    const strategy = routeStrategyAdapter({ goal, url, enabledMap });
    const libraryHits = strategy ? retrieveLibraryForAdapter({ unitLibrary, adapter: strategy, goal, url, limit: 2 }) : [];

    const host = hostFromUrl(url);
    const goalTokens = new Set(tokens(goal));
    const scored = this.data.rules
      .map(r => ({ r, score: this._matchScore(r, { host, goalTokens }) }))
      .filter(x => x.score > 0)
      .sort((a, b) => b.score - a.score || (b.r.wins - b.r.losses) - (a.r.wins - a.r.losses));

    // FreeHand ablation: withhold up to 2 ablationPending promoted rules on this run to check if the new model still needs them.
    const ablationRules = scored
      .filter(x => x.r.status === 'promoted' && x.r.ablationPending)
      .slice(0, 2)
      .map(x => x.r);

    const activePromoted = scored
      .filter(x => x.r.status === 'promoted' && !x.r.ablationPending)
      .slice(0, 2)
      .map(x => x.r);

    const trialPick = scored.find(x => x.r.status === 'candidate')?.r || null;
    if (trialPick) {
      trialPick.status = 'trial';
      trialPick.updatedAt = new Date(this.now()).toISOString();
      trialPick.lastReason = trialPick.proofModel ? 'Rechecking an earlier result' : 'Testing for independent evidence';
      this._log('trial_started', {
        ruleId: trialPick.id,
        title: trialPick.title,
        detail: `Testing candidate rule on run ${cleanText(runId || 'live', 24)}.`
      });
      await this.save();
    }

    const selected = [...activePromoted, ...(trialPick ? [trialPick] : [])];
    if (runId) {
      this._runContext.set(runId, {
        strategyId: strategy ? strategy.id : null,
        libraryHitCount: libraryHits.length,
        promotedIds: activePromoted.map(r => r.id),
        trialId: trialPick ? trialPick.id : null,
        ablationIds: ablationRules.map(r => r.id),
        modelTag: cleanText(modelTag || this.data.activeModel || '', 140)
      });
    }

    const parts = [];
    const pureAblation = ablationRules.length > 0 && selected.length === 0;
    const specialistCue = shouldCueSpecialists({ goal, slots, strategyId: strategy ? strategy.id : null });
    const specialistCueText = specialistCue.shouldCue ? buildSpecialistRecruitmentCue(specialistCue) : '';
    const strategyBlock = pureAblation ? specialistCueText : buildStrategyPromptAddendum({ adapter: strategy, goal, url, libraryHits, specialistCue: specialistCueText });
    if (strategyBlock) parts.push(strategyBlock);
    if (selected.length) {
      const lines = [
        '[Cognitive Adapter — advisory heuristics from prior verified runs; live page state and user approvals always override:]',
        ...selected.map(r => `- (${r.status === 'trial' ? 'trial' : r.kind}${r.domain ? ` @ ${r.domain}` : ''}) ${r.guidance}`)
      ];
      parts.push(lines.join('\n').slice(0, MAX_PROMPT_CHARS));
    }
    const promptAddendum = parts.join('\n\n').slice(0, MAX_PROMPT_CHARS + (specialistCueText ? 1200 : 780));

    return {
      enabled: true,
      strategy: strategy ? { id: strategy.id, name: strategy.name, tagline: strategy.tagline, previewCritic: strategy.previewCritic, includeVerifyPreview: Boolean(strategy.includeVerifyPreview), maxPolishEdits: Number.isInteger(strategy.maxPolishEdits) ? strategy.maxPolishEdits : null, slotActionCritic: strategy.slotActionCritic, proactiveVisualHands: strategy.proactiveVisualHands, guards: { ...strategy.guards } } : null,
      libraryHits: libraryHits.map(clone),
      activeRules: selected.map(clone),
      trialRule: trialPick ? clone(trialPick) : null,
      ablationRules: ablationRules.map(clone),
      specialistCue: specialistCue.shouldCue ? specialistCue : null,
      promptAddendum
    };
  }

  // Only the host can grade a live task. The ungraded low-level settlement
  // method below remains compatible with older, caller-graded receipts.
  async settleMeasuredTrial({runId,modelTag='',receipt={},proof=null,excluded=false}={}){
    const unscored=excluded||!['completed','incomplete'].includes(receipt.status)||
      (receipt.status==='completed'&&proof!==true);
    return this.settleTrial({runId,modelTag,receipt,measured:true,unscored});
  }

  async settleTrial({ runId, modelTag = '', receipt = {}, measured=false, unscored=false } = {}) {
    const ctx = runId ? this._runContext.get(runId) : null;
    if (runId) this._runContext.delete(runId);
    if (!ctx) return { settled: false, actions: [] };

    const status = String(receipt.status || 'completed');
    const wrongClicks = Math.max(0, Number(receipt.wrongClicks) || 0);
    const loopWarnings = Math.max(0, Number(receipt.loopWarnings) || 0);
    const controlMisses = Math.max(0, Number(receipt.controlMisses) || 0);
    const redLineBlocks = Math.max(0, Number(receipt.redLineBlocks) || 0);
    const steps = Math.max(0, Number(receipt.steps) || 0);
    const cleanWin = status === 'completed' && wrongClicks === 0 && redLineBlocks === 0;
    const actions = [];
    const ts = new Date(this.now()).toISOString();

    // 0. Update Strategy Adapter runtime telemetry
    if (ctx.strategyId && ADAPTER_BY_ID.has(ctx.strategyId)) {
      if (!this.data.strategies) this.data.strategies = defaultStrategyState();
      const s = this.data.strategies[ctx.strategyId] || { enabled: true, runs: 0, cleanRuns: 0, frictionRuns: 0, libraryHits: 0, criticVerdicts: 0 };
      const hadFriction = !cleanWin || loopWarnings > 0 || controlMisses > 0 || (Number(receipt.blockedPreviewCdn) || 0) > 0 || (Number(receipt.pythonHtmlErrors) || 0) > 0;
      s.runs++;
      if (!unscored) { if (hadFriction) s.frictionRuns++; else s.cleanRuns++; }
      s.libraryHits += Math.max(0, Number(ctx.libraryHitCount) || 0);
      s.criticVerdicts += Math.max(0, Number(receipt.criticVerdicts) || 0);
      this.data.strategies[ctx.strategyId] = s;
    }

    if(unscored){
      const r=this.data.rules.find(x=>x.id===ctx.trialId&&x.status==='trial');
      if(r){
        r.status='candidate';
        r.lastReason='No independent result. No win or loss recorded.';
        this._log('unscored',{ruleId:r.id,title:r.title,detail:r.lastReason});

      }
      await this.save();
      return {settled:false,unscored:true,actions:[]};
    }

    // 1. Settle a trial only after the host could assess it.
    if (ctx.trialId) {
      const rule = this.data.rules.find(r => r.id === ctx.trialId);
      if (rule && rule.status === 'trial') {
        const base = rule.baseline || {};
        const improvedOrClean = cleanWin &&
          loopWarnings <= (base.loopWarnings ?? 1) &&
          controlMisses <= (base.controlMisses ?? 1) &&
          (steps === 0 || steps <= Math.max(base.steps || 4, 2) + 1);
        rule.updatedAt = ts;
        const proofModel=ctx.modelTag||'local';
        if(improvedOrClean&&measured&&rule.proofModel!==proofModel){
          rule.status='candidate';
          rule.proofModel=proofModel;
          rule.wins++;
          rule.lastReason='First independently checked result. A second run with this model must confirm it.';
          this._log('replicate',{ruleId:rule.id,title:rule.title,detail:rule.lastReason});
          actions.push({action:'replicate',ruleId:rule.id,title:rule.title});
        } else if (improvedOrClean) {
          rule.status = 'promoted';
          rule.wins++;
          rule.consecutiveLosses = 0;
          rule.lastReason = measured?'Promoted after two independently checked runs with this model.':`Promoted after verified trial (${steps} steps, 0 wrong clicks)`;
          this._log('promoted', { ruleId: rule.id, title: rule.title, detail: rule.lastReason });
          actions.push({ action: 'promoted', ruleId: rule.id, title: rule.title });
        } else {
          rule.status = 'rolled_back';
          rule.losses++;
          rule.consecutiveLosses++;
          rule.lastReason = `Auto-rolled back: trial ${status} (${wrongClicks} wrong clicks, ${loopWarnings} loops, ${controlMisses} misses)`;
          this._log('auto_rollback', { ruleId: rule.id, title: rule.title, detail: rule.lastReason });
          actions.push({ action: 'auto_rollback', ruleId: rule.id, title: rule.title });
        }
      }
    }

    // 2. Update active promoted rules (auto-rollback after 2 consecutive regressions)
    for (const id of ctx.promotedIds) {
      const rule = this.data.rules.find(r => r.id === id && r.status === 'promoted');
      if (!rule) continue;
      rule.updatedAt = ts;
      if (cleanWin && loopWarnings === 0) {
        rule.wins++;
        rule.consecutiveLosses = 0;
      } else {
        rule.losses++;
        rule.consecutiveLosses++;
        if (rule.consecutiveLosses >= 2) {
          rule.status = 'rolled_back';
          rule.lastReason = 'Auto-rolled back after 2 consecutive regressed runs.';
          this._log('auto_rollback', { ruleId: rule.id, title: rule.title, detail: rule.lastReason });
          actions.push({ action: 'auto_rollback', ruleId: rule.id, title: rule.title });
        }
      }
    }

    // 3. FreeHand Self-Retiring Ablation: if the new model aced the task cleanly WITHOUT the old crutch
    const zeroFrictionClean = cleanWin && loopWarnings === 0 && controlMisses === 0;
    for (const id of ctx.ablationIds) {
      const rule = this.data.rules.find(r => r.id === id && r.status === 'promoted' && r.ablationPending);
      if (!rule) continue;
      rule.updatedAt = ts;
      if (zeroFrictionClean) {
        rule.cleanWithout = (rule.cleanWithout || 0) + 1;
        if (rule.cleanWithout >= 2) {
          rule.status = 'retired';
          rule.ablationPending = false;
          rule.lastReason = `Retired (FreeHand): ${modelTag || ctx.modelTag || 'newer model'} passed ${rule.cleanWithout} clean runs without this scaffold.`;
          this._log('retired', { ruleId: rule.id, title: rule.title, detail: rule.lastReason });
          actions.push({ action: 'retired', ruleId: rule.id, title: rule.title });
        }
      } else {
        // The new model still struggled without it -> keep the scaffold active!
        rule.ablationPending = false;
        rule.cleanWithout = 0;
        rule.lastReason = `Kept active: ${modelTag || ctx.modelTag || 'model'} hit friction without this scaffold.`;
        this._log('retained', { ruleId: rule.id, title: rule.title, detail: rule.lastReason });
        actions.push({ action: 'retained', ruleId: rule.id, title: rule.title });
      }
    }

    await this.save();
    return { settled: true, actions };
  }

  async rollbackRule(id, reason = 'Rolled back by user') {
    const rule = this.data.rules.find(r => r.id === id);
    if (!rule) return null;
    rule.status = 'rolled_back';
    rule.ablationPending = false;
    rule.updatedAt = new Date(this.now()).toISOString();
    rule.lastReason = cleanText(reason, 240);
    this._log('manual_rollback', { ruleId: rule.id, title: rule.title, detail: rule.lastReason });
    await this.save();
    return clone(rule);
  }

  async retireRule(id, reason = 'Retired by user') {
    const rule = this.data.rules.find(r => r.id === id);
    if (!rule) return null;
    rule.status = 'retired';
    rule.ablationPending = false;
    rule.updatedAt = new Date(this.now()).toISOString();
    rule.lastReason = cleanText(reason, 240);
    this._log('retired', { ruleId: rule.id, title: rule.title, detail: rule.lastReason });
    await this.save();
    return clone(rule);
  }

  exportCartridge() {
    return JSON.stringify({
      format: 'unit-cognitive-adapter',
      schemaVersion: 1,
      name: this.data.name,
      exportedAt: new Date(this.now()).toISOString(),
      sourceModel: this.data.activeModel || null,
      rules: this.data.rules
        .filter(r => r.status === 'promoted' || r.status === 'candidate')
        .map(r => ({
          kind: r.kind,
          title: r.title,
          trigger: r.trigger,
          guidance: r.guidance,
          domain: r.domain || '',
          effortFloor: r.effortFloor || null,
          createdForModel: r.createdForModel || ''
        }))
    }, null, 2);
  }

  async importCartridge(rawJson, { modelTag = '' } = {}) {
    let parsed;
    try { parsed = typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson; }
    catch { throw new Error('Invalid Cognitive Adapter cartridge JSON.'); }
    if (!parsed || parsed.format !== 'unit-cognitive-adapter' || parsed.schemaVersion !== 1 || !Array.isArray(parsed.rules)) {
      throw new Error('Unsupported Cognitive Adapter cartridge format.');
    }
    const imported = [];
    const rejected = [];
    for (const raw of parsed.rules.slice(0, 40)) {
      try {
        // Imported rules ALWAYS start as 'candidate' and must pass local verification!
        const res = await this.proposePatch(raw, { modelTag: modelTag || raw.createdForModel || '' });
        if (!res.duplicate) imported.push(res.rule);
      } catch (err) {
        rejected.push({ title: cleanText(raw?.title || 'Rule', 120), reason: cleanText(err.message, 200) });
      }
    }
    return { imported: imported.length, rejected };
  }

  stats() {
    const byState = Object.fromEntries(RULE_STATES.map(s => [s, 0]));
    for (const r of this.data.rules) byState[r.status] = (byState[r.status] || 0) + 1;
    return {
      total: this.data.rules.length,
      active: byState.promoted + byState.trial,
      promoted: byState.promoted,
      candidate: byState.candidate,
      trial: byState.trial,
      rolledBack: byState.rolled_back,
      retired: byState.retired,
      ledgerCount: this.data.ledger.length
    };
  }

  snapshot(liveEffort = null, activeStrategy = null) {
    const stratMap = this.data.strategies || defaultStrategyState();
    const strategies = STRATEGY_ADAPTERS.map(a => ({
      id: a.id,
      name: a.name,
      tagline: a.tagline,
      ...(stratMap[a.id] || { enabled: true, runs: 0, cleanRuns: 0, frictionRuns: 0, libraryHits: 0, criticVerdicts: 0 }),
      active: !!(activeStrategy && activeStrategy.id === a.id)
    }));
    return {
      enabled: this.data.enabled,
      name: this.data.name,
      activeModel: this.data.activeModel,
      liveEffort: liveEffort ? clone(liveEffort) : null,
      activeStrategy: activeStrategy ? clone(activeStrategy) : null,
      strategies,
      stats: this.stats(),
      rules: this.data.rules.map(clone).reverse(),
      ledger: this.data.ledger.slice(-30).reverse()
    };
  }
}

module.exports = {
  RULE_KINDS,
  RULE_STATES,
  FORBIDDEN_ADAPTER_PATTERN,
  validateRule,
  selectTurnEffort,
  UnitAdapter
};
