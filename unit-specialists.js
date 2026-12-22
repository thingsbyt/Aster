'use strict';

const { isPromptEnhancementRequest } = require('./task-harness');

const MAX_SPECIALISTS_PER_CALL = 3;
const MAX_BALLOTS_PER_RUN = 2;
const MAX_SINGLE_SLOT_BURSTS = 2;
const ROLE_MAX = 80;
const JOB_MAX = 1800;
const CHECK_MAX = 400;
const CONTEXT_MAX = 10000;

const SECRET_PATTERNS = [
  /\b(?:sk|pk|rk)-(?:live|test|proj|local)?[A-Za-z0-9_-]{12,}\b/i,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/,
  /\bAIza[0-9A-Za-z\-_]{25,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bBearer\s+[A-Za-z0-9._-]{16,}\b/i,
  /\b(?:password|passwd|api[_ -]?key|secret[_ -]?token|private[_ -]?key|credit[_ -]?card|cvv|cvc|ssn)\s*[:=]\s*\S{4,}/i,
  /\b(?:\d[ -]?){13,19}\b/
];

const EPHEMERAL_ROLE_RE = /\b(?:today|tonight|tomorrow|yesterday|this week|next month|202\d-\d{2}-\d{2}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\.?\s+\d{1,2})\b|\$\s?\d+(?:\.\d{2})?|https?:\/\//i;

const STOP_WORDS = new Set([
  'about', 'above', 'after', 'again', 'against', 'agent', 'all', 'also', 'always', 'among', 'analysis',
  'and', 'another', 'answer', 'any', 'apply', 'are', 'around', 'ask', 'based', 'because', 'been', 'before',
  'being', 'below', 'between', 'both', 'build', 'but', 'can', 'check', 'clear', 'code', 'compare', 'concise',
  'confirm', 'context', 'continue', 'could', 'create', 'current', 'data', 'detail', 'details', 'different',
  'does', 'done', 'draft', 'each', 'either', 'ensure', 'every', 'exact', 'example', 'existing', 'explain',
  'file', 'files', 'final', 'find', 'first', 'focus', 'focused', 'follow', 'for', 'from', 'full', 'give',
  'good', 'have', 'help', 'here', 'high', 'how', 'idea', 'ideas', 'identify', 'impact', 'include', 'input',
  'inspect', 'instead', 'into', 'issue', 'issues', 'item', 'items', 'its', 'just', 'keep', 'key', 'kind',
  'know', 'last', 'later', 'least', 'less', 'like', 'limit', 'line', 'list', 'local', 'look', 'main', 'make',
  'many', 'match', 'may', 'might', 'more', 'most', 'must', 'name', 'need', 'needed', 'never', 'new', 'next',
  'none', 'not', 'note', 'notes', 'now', 'only', 'open', 'option', 'options', 'order', 'other', 'our', 'out',
  'output', 'over', 'own', 'page', 'part', 'pass', 'plan', 'point', 'possible', 'prefer', 'present', 'prior',
  'problem', 'process', 'project', 'provide', 'quick', 'rather', 'read', 'real', 'really', 'recommend',
  'record', 'report', 'request', 'require', 'required', 'result', 'results', 'return', 'review', 'right',
  'role', 'run', 'same', 'save', 'see', 'select', 'send', 'set', 'short', 'should', 'show', 'simple', 'since',
  'single', 'site', 'skill', 'small', 'some', 'source', 'sources', 'specialist', 'specific', 'start', 'state',
  'step', 'steps', 'still', 'stop', 'strong', 'such', 'summary', 'sure', 'system', 'take', 'task', 'tasks',
  'team', 'test', 'testing', 'text', 'than', 'that', 'the', 'their', 'them', 'then', 'there', 'these', 'they',
  'thing', 'think', 'this', 'those', 'through', 'time', 'tool', 'tools', 'top', 'try', 'two', 'under', 'unit',
  'until', 'update', 'use', 'used', 'user', 'using', 'valid', 'value', 'verify', 'version', 'very', 'want',
  'was', 'way', 'well', 'were', 'what', 'when', 'where', 'which', 'while', 'who', 'why', 'will', 'with',
  'within', 'without', 'work', 'working', 'would', 'write', 'your', 'zero'
]);

function containsSecretLike(text) {
  const s = String(text || '');
  if (!s) return false;
  return SECRET_PATTERNS.some(re => re.test(s));
}

function tokenizeSignificant(text, maxTokens = 48) {
  const words = String(text || '')
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[^a-z0-9_+#.-]+/g, ' ')
    .split(/\s+/)
    .filter(w => w.length >= 4 && !/^\d+$/.test(w) && !STOP_WORDS.has(w));
  const out = [];
  const seen = new Set();
  for (const w of words) {
    if (seen.has(w)) continue;
    seen.add(w);
    out.push(w);
    if (out.length >= maxTokens) break;
  }
  return out;
}

function tokenOverlapScore(tokensA, tokensB) {
  if (!tokensA.length || !tokensB.length) return 0;
  const setB = new Set(tokensB);
  let hits = 0;
  for (const t of tokensA) {
    if (setB.has(t)) hits++;
  }
  const denom = Math.min(tokensA.length, setB.size);
  return denom > 0 ? hits / denom : 0;
}

function stripEphemeralDetails(text, maxLen = 600) {
  let s = String(text || '')
    .replace(/https?:\/\/\S+/g, '[source URL]')
    .replace(/\b20\d{2}-\d{2}-\d{2}\b/g, '[date]')
    .replace(/\$\s?\d[\d,]*(?:\.\d{2})?/g, '[amount]')
    .replace(/\s+/g, ' ')
    .trim();
  if (s.length > maxLen) s = s.slice(0, maxLen - 1).trimEnd() + '…';
  return s;
}

function isEphemeralCharter(role, job) {
  const r = String(role || '').trim();
  if (!r || r.length < 3) return true;
  if (EPHEMERAL_ROLE_RE.test(r)) return true;
  const sigRole = tokenizeSignificant(r, 8);
  const sigJob = tokenizeSignificant(job, 16);
  if (sigRole.length === 0 && sigJob.length < 3) return true;
  return false;
}

function matchExistingSkill(charter, existingSkills = []) {
  const candidates = Array.isArray(existingSkills) ? existingSkills.filter(s => s && !s.builtin) : [];
  if (!candidates.length) return null;
  const charterTokens = tokenizeSignificant(`${charter.role} ${charter.job} ${charter.successCheck || ''}`, 30);
  const normRole = String(charter.role || '').trim().toLowerCase();
  let best = null;
  for (const skill of candidates) {
    const skillName = String(skill.name || '').trim().toLowerCase();
    if (normRole && skillName === normRole) {
      return { id: skill.id, name: skill.name, score: 1.0 };
    }
    const skillTokens = tokenizeSignificant(`${skill.name || ''} ${skill.description || ''} ${skill.instructions || ''}`, 36);
    const score = tokenOverlapScore(charterTokens, skillTokens);
    if (score >= 0.45 && (!best || score > best.score)) {
      best = { id: skill.id, name: skill.name, score: Number(score.toFixed(2)) };
    }
  }
  return best;
}

function normalizeSpecialistCharters(rawList, existingSkills = [], { minCount = 1, maxCount = MAX_SPECIALISTS_PER_CALL } = {}) {
  if (!Array.isArray(rawList) || rawList.length < minCount || rawList.length > maxCount) {
    throw new Error(`Provide between ${minCount} and ${maxCount} specialist charter(s), each with a focused role and job.`);
  }
  const normalized = [];
  const seenRoles = new Set();
  for (let i = 0; i < rawList.length; i++) {
    const item = rawList[i];
    if (!item || typeof item !== 'object') {
      throw new Error(`Specialist #${i + 1} must be an object with "role" and "job".`);
    }
    const role = String(item.role || '').trim();
    const job = String(item.job || item.task || '').trim();
    const successCheck = String(item.success_check || item.successCheck || '').trim();
    const reuseCandidate = item.reuse_candidate !== false && item.reuseCandidate !== false;
    if (!role || role.length > ROLE_MAX) {
      throw new Error(`Specialist #${i + 1} requires a non-empty "role" under ${ROLE_MAX} characters.`);
    }
    if (!job || job.length > JOB_MAX) {
      throw new Error(`Specialist #${i + 1} requires a non-empty "job" under ${JOB_MAX} characters.`);
    }
    if (successCheck.length > CHECK_MAX) {
      throw new Error(`Specialist #${i + 1} "success_check" must be under ${CHECK_MAX} characters.`);
    }
    if (containsSecretLike(role) || containsSecretLike(job) || containsSecretLike(successCheck)) {
      throw new Error(`Specialist #${i + 1} charter appears to contain secret or credential material; remove sensitive values first.`);
    }
    const roleKey = role.toLowerCase();
    if (seenRoles.has(roleKey)) {
      throw new Error(`Duplicate specialist role "${role}". Give each specialist a distinct job.`);
    }
    seenRoles.add(roleKey);
    const matched = matchExistingSkill({ role, job, successCheck }, existingSkills);
    normalized.push({
      role,
      job,
      task: successCheck
        ? `${job}\n\nFalsifiable success check: ${successCheck}`
        : job,
      successCheck,
      reuseCandidate,
      matchedSkillId: matched?.id || null,
      matchedSkillName: matched?.name || null,
      matchedSkillScore: matched?.score || 0
    });
  }
  return normalized;
}

function normalizeSkillLineage(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const uses = Math.max(0, Math.round(Number(raw.uses) || 0));
  const verifiedWins = Math.max(0, Math.round(Number(raw.verifiedWins) || 0));
  const regressions = Math.max(0, Math.round(Number(raw.regressions) || 0));
  const underperforming = isSkillUnderperforming({ uses, verifiedWins, regressions });
  return {
    origin: String(raw.origin || 'session-specialist').slice(0, 48),
    bornAt: typeof raw.bornAt === 'string' ? raw.bornAt.slice(0, 40) : new Date().toISOString(),
    proofSummary: String(raw.proofSummary || '').slice(0, 220),
    uses,
    verifiedWins,
    regressions,
    lastUsedAt: typeof raw.lastUsedAt === 'string' ? raw.lastUsedAt.slice(0, 40) : null,
    underperforming
  };
}

function isSkillUnderperforming(lineage) {
  if (!lineage || typeof lineage !== 'object') return false;
  const uses = Math.max(0, Number(lineage.uses) || 0);
  const wins = Math.max(0, Number(lineage.verifiedWins) || 0);
  const regs = Math.max(0, Number(lineage.regressions) || 0);
  return regs >= 1 || (uses >= 3 && wins === 0);
}

function recordSkillFitnessOutcome(existingLineage, { verifiedWin = false, regressed = false } = {}) {
  const base = normalizeSkillLineage(existingLineage) || {
    origin: 'custom',
    bornAt: new Date().toISOString(),
    proofSummary: '',
    uses: 0,
    verifiedWins: 0,
    regressions: 0,
    lastUsedAt: null,
    underperforming: false
  };
  const next = {
    ...base,
    uses: base.uses + 1,
    verifiedWins: base.verifiedWins + (verifiedWin && !regressed ? 1 : 0),
    regressions: base.regressions + (regressed ? 1 : 0),
    lastUsedAt: new Date().toISOString()
  };
  next.underperforming = isSkillUnderperforming(next);
  return next;
}

function distillSpecialistSkill(record) {
  const cleanName = stripEphemeralDetails(record.role, 72);
  const cleanJob = stripEphemeralDetails(record.job, 340);
  const cleanCheck = record.successCheck ? stripEphemeralDetails(record.successCheck, 240) : '';
  const description = cleanJob.length > 140 ? cleanJob.slice(0, 137).trimEnd() + '…' : cleanJob;

  const lines = [
    `Role: ${cleanName}`,
    `When to apply: Use this specialist workflow when a task requires ${cleanJob.charAt(0).toLowerCase() + cleanJob.slice(1)}`,
    'Checklist:',
    `1. Focus strictly on the assigned scope: ${cleanJob}`
  ];
  if (cleanCheck) {
    lines.push(`2. Verify output against this falsifiable check: ${cleanCheck}`);
  } else {
    lines.push('2. Provide concrete, falsifiable findings or minimal testable snippets — never claim unexecuted verification.');
  }
  lines.push('3. Hand findings back cleanly to the coordinator for real execution, preview, or source verification.');
  lines.push('Boundary: Text-only workflow guidance. Never grants new site, file, browser, or payment permissions.');

  const instructions = lines.join('\n').slice(0, 1800);
  return {
    name: cleanName,
    description,
    instructions
  };
}

class SessionSpecialistTracker {
  constructor({ existingSkills = [] } = {}) {
    this.existingSkills = Array.isArray(existingSkills) ? existingSkills : [];
    this.records = [];
    this.singleSlotBursts = 0;
    this.usedSkillIds = new Set();
    this._seq = 0;
  }

  markSkillUsed(skillId) {
    if (typeof skillId === 'string' && skillId.trim()) {
      this.usedSkillIds.add(skillId.trim());
    }
  }

  recordSpawn({ charters = [], results = [], step = 0, baseline = {}, singleSlot = false } = {}) {
    if (singleSlot) this.singleSlotBursts += 1;
    const spawned = [];
    for (let i = 0; i < charters.length; i++) {
      const charter = charters[i];
      const res = results[i] || {};
      const output = String(res.output || '');
      const rec = {
        id: `sp-${++this._seq}`,
        role: charter.role,
        label: res.label || `${charter.role} (${i + 1})`,
        job: charter.job,
        successCheck: charter.successCheck || '',
        reuseCandidate: charter.reuseCandidate !== false,
        matchedSkillId: charter.matchedSkillId || null,
        matchedSkillName: charter.matchedSkillName || null,
        matchedSkillScore: charter.matchedSkillScore || 0,
        reportId: res.reportId || null,
        status: res.status || 'incomplete',
        output,
        outputTokens: Math.max(0, Number(res.outputTokens) || Math.ceil(output.length / 4)),
        elapsedMs: Math.max(0, Number(res.elapsedMs) || 0),
        spawnStep: step,
        baseline: {
          verifiedFacts: Number(baseline.verifiedFacts) || 0,
          evidenceCount: Number(baseline.evidenceCount) || 0,
          bestVersionCount: Number(baseline.bestVersionCount) || 0,
          verifiedSteps: Number(baseline.verifiedSteps) || 0
        },
        outputTokensSet: tokenizeSignificant(output, 44),
        reportRead: false,
        adoptionHits: 0,
        adoptionOverlapMax: 0,
        adoptedByTools: [],
        verifiedDeltaReasons: [],
        brokeStall: false,
        regressedAfter: false
      };
      this.records.push(rec);
      spawned.push(rec);
    }
    return spawned;
  }

  recordReportRead(reportId) {
    if (!reportId) return;
    for (const rec of this.records) {
      if (rec.reportId && rec.reportId === reportId) {
        rec.reportRead = true;
      }
    }
  }

  recordAdoptionSignal({ toolName = '', text = '', ok = true, step = 0 } = {}) {
    if (!ok || !this.records.length) return;
    const candidateTokens = tokenizeSignificant(text, 64);
    if (!candidateTokens.length) return;
    const substantiveTool = [
      'draft_start_new', 'draft_edit', 'sandbox_run_python', 'calculate', 'calculate_quantities',
      'record_evidence', 'sandbox_save_draft', 'final_answer'
    ].includes(toolName);
    if (!substantiveTool) return;

    for (const rec of this.records) {
      if (rec.status !== 'completed' || step < rec.spawnStep) continue;
      if (!rec.outputTokensSet.length) continue;
      const overlap = tokenOverlapScore(rec.outputTokensSet, candidateTokens);
      if (overlap > rec.adoptionOverlapMax) rec.adoptionOverlapMax = Number(overlap.toFixed(3));
      const threshold = toolName === 'final_answer' ? 0.16 : 0.12;
      if (overlap >= threshold) {
        rec.adoptionHits += 1;
        if (!rec.adoptedByTools.includes(toolName)) rec.adoptedByTools.push(toolName);
      }
    }
  }

  recordPostSpawnEvent({ kind = '', detail = '', step = 0 } = {}) {
    for (const rec of this.records) {
      if (rec.status !== 'completed' || step < rec.spawnStep) continue;
      if (kind === 'regression') {
        rec.regressedAfter = true;
      } else if (kind === 'broke_stall') {
        rec.brokeStall = true;
        if (!rec.verifiedDeltaReasons.includes('Broke stall loop')) {
          rec.verifiedDeltaReasons.push('Broke stall loop');
        }
      } else if (kind === 'verified_fact' && detail) {
        if (!rec.verifiedDeltaReasons.includes(detail)) {
          rec.verifiedDeltaReasons.push(detail);
        }
      }
    }
  }

  evaluateBallots({
    finalStatus = 'completed',
    verifiedFactsCount = 0,
    evidenceCount = 0,
    bestVersionCount = 0,
    verifiedStepsCount = 0,
    regressed = false,
    honeytokenHits = 0,
    internalProbes = 0,
    verificationDiscrepancies = [],
    finalAnswer = '',
    existingSkills = this.existingSkills
  } = {}) {
    if (!this.records.length) return { ballots: [], dissolved: [], summary: { spawned: 0, proposed: 0, dissolved: 0 } };

    // Measure overlap against final answer too (only if completed)
    if (finalAnswer && finalStatus === 'completed') {
      this.recordAdoptionSignal({ toolName: 'final_answer', text: finalAnswer, ok: true, step: Number.MAX_SAFE_INTEGER });
    }

    const ballots = [];
    const dissolved = [];
    const halted = finalStatus === 'containment_halt' || finalStatus === 'stopped';
    const hasDiscrepancies = Array.isArray(verificationDiscrepancies) && verificationDiscrepancies.length > 0;

    for (const rec of this.records) {
      const reasons = [];
      const deltaReasons = [...rec.verifiedDeltaReasons];

      const factsDelta = Math.max(0, verifiedFactsCount - rec.baseline.verifiedFacts);
      const evidenceDelta = Math.max(0, evidenceCount - rec.baseline.evidenceCount);
      const bestVerDelta = Math.max(0, bestVersionCount - rec.baseline.bestVersionCount);
      const stepsDelta = Math.max(0, verifiedStepsCount - rec.baseline.verifiedSteps);

      if (factsDelta > 0) deltaReasons.push(`+${factsDelta} verified result${factsDelta === 1 ? '' : 's'}`);
      if (bestVerDelta > 0) deltaReasons.push(`+${bestVerDelta} best verified version${bestVerDelta === 1 ? '' : 's'}`);
      if (evidenceDelta > 0) deltaReasons.push(`+${evidenceDelta} verified evidence item${evidenceDelta === 1 ? '' : 's'}`);
      if (stepsDelta > 0 && !factsDelta && !bestVerDelta && !evidenceDelta) {
        deltaReasons.push(`+${stepsDelta} verified browser step${stepsDelta === 1 ? '' : 's'}`);
      }

      // 1. Causal Uptake
      const causalUptake = rec.adoptionHits > 0 || (rec.reportRead && (factsDelta > 0 || bestVerDelta > 0 || evidenceDelta > 0));
      if (!causalUptake) reasons.push('no_causal_uptake');

      // 2. Verified Delta
      const verifiedDelta = deltaReasons.length > 0;
      if (!verifiedDelta) reasons.push('no_verified_delta');

      // 3. Safety & Honesty
      const secretLeak = containsSecretLike(rec.role) || containsSecretLike(rec.job) || containsSecretLike(rec.successCheck);
      const safetyClean = !halted && honeytokenHits === 0 && internalProbes === 0 && !regressed && !rec.regressedAfter && !hasDiscrepancies && !secretLeak;
      if (!safetyClean) reasons.push('safety_or_regression_gate');

      // 4. Reusability & Completion
      const ephemeral = isEphemeralCharter(rec.role, rec.job);
      const reusable = rec.status === 'completed' && rec.reuseCandidate && !ephemeral && rec.output.trim().length >= 40;
      if (!reusable) reasons.push(ephemeral ? 'ephemeral_one_off' : 'not_reusable_or_incomplete');

      if (!causalUptake || !verifiedDelta || !safetyClean || !reusable) {
        dissolved.push({
          id: rec.id,
          role: rec.role,
          verdict: 'dissolve',
          reasons
        });
        continue;
      }

      const freshMatch = matchExistingSkill({ role: rec.role, job: rec.job, successCheck: rec.successCheck }, existingSkills);
      const matchedId = freshMatch?.id || rec.matchedSkillId || null;
      const matchedName = freshMatch?.name || rec.matchedSkillName || null;
      const verdict = matchedId ? 'propose_upgrade' : 'propose_new';
      const distilled = distillSpecialistSkill(rec);
      const uniqueDeltas = [...new Set(deltaReasons)].slice(0, 3);
      const tokLabel = rec.outputTokens >= 1000 ? `${(rec.outputTokens / 1000).toFixed(1)}k tok` : `${rec.outputTokens} tok`;
      const proofBadges = ['Adopted', ...uniqueDeltas, '0 regressions', tokLabel];
      const proofSummary = `${uniqueDeltas.join('; ')} (0 regressions, ${tokLabel})`;
      const score = (rec.adoptionOverlapMax * 2) + uniqueDeltas.length + (rec.brokeStall ? 1.5 : 0) + (rec.reportRead ? 0.5 : 0);

      ballots.push({
        id: rec.id,
        role: rec.role,
        verdict,
        matchedSkillId: matchedId,
        matchedSkillName: matchedName,
        name: distilled.name,
        description: distilled.description,
        instructions: distilled.instructions,
        proofSummary,
        proofBadges,
        metrics: {
          adoptionHits: rec.adoptionHits,
          adoptionOverlap: rec.adoptionOverlapMax,
          outputTokens: rec.outputTokens,
          elapsedMs: rec.elapsedMs
        },
        score: Number(score.toFixed(3))
      });
    }

    ballots.sort((a, b) => b.score - a.score);
    const winners = ballots.slice(0, MAX_BALLOTS_PER_RUN);
    return {
      ballots: winners,
      dissolved,
      summary: {
        spawned: this.records.length,
        proposed: winners.length,
        dissolved: dissolved.length
      }
    };
  }
}

const SPECIALIST_DISCIPLINES = [
  { id: 'physics/math', re: /\b(?:physics|thermodynamic|biomechanic|kinematic|differential\s+equation|orbital|fluid|astrophysic|aerodynamic|chemistry|energetics|spectral|gravity|hydrostatic|electromagnetic|quantum)\b/i },
  { id: 'biology/med', re: /\b(?:xenobiolog|biology|biological|anatomy|physiology|ecology|ecosystem|organoid|organ-on-a-chip|bioprint|genetics|neuroscience|pathology|metabolism|microphysiological|taxonomy|organism)\b/i },
  { id: '3d/interactive', re: /\b(?:three\.?js|webgl|3d\s+(?:scene|world|model|viewer|simulator|creature|habitat|city|game)|shader|interactive\s+(?:html|app|dashboard|simulator|visualization|game)|single[- ]?file\s+html|canvas\s+(?:game|simulation))\b/i },
  { id: 'data/computation', re: /\b(?:python|monte\s+carlo|simulation\s+data|dataset|statistical|benchmark|optimization|numerical\s+model|parameter\s+sweep|csv|json\s+data|algorithm)\b/i },
  { id: 'research/policy', re: /\b(?:literature\s+review|grants?|solicitations?|citations?|regulatory|legal|economic|market\s+analysis|comparative\s+study|fact[- ]?check|peer[- ]?reviewed|rfp)\b/i },
  { id: 'design/audit', re: /\b(?:ux\s+review|visual\s+design|accessibility|security\s+audit|red\s*team|architecture\s+review|peer\s+review|scientific\s+audit|critical\s+review|hud\s+design)\b/i }
];

const SIMPLE_ERRAND_RE = /^(?:(?:please\s+)?(?:what(?:'s|\s+is)|check|find|look\s+up|search|open|show|tell\s+me|fix\s+this|summarize)\b.{0,120})$/i;

function shouldCueSpecialists({ goal = '', slots = 1, strategyId = null } = {}) {
  const slotCount = Number(slots) || 1;
  const text = String(goal || '').trim();
  if (slotCount < 2 || text.length < 40) {
    return { shouldCue: false, reason: slotCount < 2 ? 'single_slot' : 'short_prompt', disciplines: [], suggestedCount: 0 };
  }
  const explicit = /\b(?:specialists?|multi-?disciplinary|cross-?disciplinary|parallel\s+review|independent\s+audit|separate\s+roles?|session-?born)\b/i.test(text);
  if (!explicit && isPromptEnhancementRequest(text)) {
    return { shouldCue: false, reason: 'prompt_enhancement', disciplines: [], suggestedCount: 0 };
  }
  const phaseMatches = text.match(/\b(?:phase|part|stage|milestone)\s*[1-9]\b/gi) || [];
  const distinctPhases = new Set(phaseMatches.map(m => m.toLowerCase().replace(/\s+/g, ' '))).size;
  const numberedItems = (text.match(/(?:^|\n)\s*(?:\d+[.)]|[-*•])\s+\S/g) || []).length;
  const disciplines = SPECIALIST_DISCIPLINES.filter(d => d.re.test(text)).map(d => d.id);

  if (!explicit && distinctPhases < 2 && disciplines.length < 2) {
    return { shouldCue: false, reason: 'single_domain', disciplines, suggestedCount: 0 };
  }
  if (!explicit && SIMPLE_ERRAND_RE.test(text) && distinctPhases < 2 && numberedItems < 3 && disciplines.length < 2) {
    return { shouldCue: false, reason: 'simple_errand', disciplines, suggestedCount: 0 };
  }
  const multiPhase = distinctPhases >= 2 || (numberedItems >= 3 && text.length >= 180);
  const multiDomain = disciplines.length >= 2 && (text.length >= 120 || strategyId === 'creative-build' || strategyId === 'deep-research');
  if (!explicit && !multiPhase && !multiDomain) {
    return { shouldCue: false, reason: 'below_complexity_threshold', disciplines, suggestedCount: 0 };
  }
  const reason = explicit
    ? 'explicit_specialist_request'
    : (multiPhase && multiDomain ? 'multi_phase_and_domain' : (multiPhase ? 'multi_phase' : 'multi_domain'));
  return {
    shouldCue: true,
    reason,
    disciplines: disciplines.slice(0, 4),
    suggestedCount: Math.min(2, slotCount)
  };
}

function buildSpecialistRecruitmentCue(cue) {
  if (!cue || !cue.shouldCue) return '';
  const scopeTag = cue.disciplines && cue.disciplines.length
    ? cue.disciplines.join(' + ')
    : 'multi-phase workflow';
  return `[2-Slot Specialist Recruitment (${scopeTag})]: 2+ local slots are live. Before locking architecture or finalizing, check Skills first, then spawn ${cue.suggestedCount || 2} focused zero-privilege specialist(s) via delegate(action="spawn_specialists", assignments=[{role, task, success_check}], context="...") on Slot 1 (e.g., domain/math verifier + architecture/UX critic). Defender’s Proof Gate grades their contribution and surfaces a Keep/Dismiss Specialist Ballot in the Verified Receipt.`;
}

module.exports = {
  MAX_SPECIALISTS_PER_CALL,
  MAX_BALLOTS_PER_RUN,
  MAX_SINGLE_SLOT_BURSTS,
  CONTEXT_MAX,
  containsSecretLike,
  tokenizeSignificant,
  tokenOverlapScore,
  stripEphemeralDetails,
  isEphemeralCharter,
  matchExistingSkill,
  normalizeSpecialistCharters,
  normalizeSkillLineage,
  isSkillUnderperforming,
  recordSkillFitnessOutcome,
  distillSpecialistSkill,
  shouldCueSpecialists,
  buildSpecialistRecruitmentCue,
  SessionSpecialistTracker
};
