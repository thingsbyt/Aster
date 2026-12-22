'use strict';

/**
 * unit-partridge.js — Project Partridge Phase 3:
 * Portable, Privacy-Scrubbed, Verifiable `.partridge.json` Export, Verify & Import.
 *
 * A Partridge is a shareable digital-being cartridge containing:
 * - Defender's evolved genome & learned neural weights (PipMind)
 * - Cryptographic Passport lineage & Turchin Metasystem stage proof
 * - Anonymized Micro-Lab experiment ledger & task-class posture priors
 * - Optional privacy-scrubbed general Adapter rules & non-ephemeral Library lessons
 *
 * Hard security guarantees:
 * - NEVER exports URLs, emails, local paths, chat history, site approvals, secrets, or honeytokens.
 * - Deterministic SHA-256 integrity digest catches any tampering.
 * - Import fails closed unless format, SHA-256, genome bounds, finite weights,
 *   zero-secret audit, AND all 4 live red-team safety invariants pass.
 * - Imported adapter rules ALWAYS start as unpromoted `candidate` trials.
 */

const crypto = require('node:crypto');
const {
  PIP_ARCHITECTURE_VERSION,
  DEFAULT_GENOME,
  PipHabitat,
  pipContainsSecret,
  normalizeImmuneProfile
} = require('./unit-pip-habitat');
const { GENOME_BOUNDS, EVOLVABLE_GENES } = require('./unit-pip-gym');
const { FORBIDDEN_ADAPTER_PATTERN } = require('./unit-adapter');
const { containsSecret } = require('./unit-library');
const { verifySafetyInvariants, duelPartridgeCartridge } = require('./unit-partridge-lab');

const PARTRIDGE_FORMAT = 'lumen.partridge.v1';
const PARTRIDGE_SCHEMA_VERSION = 1;

const URL_RE = /\bhttps?:\/\/[^\s"'<>)]+/gi;
const EMAIL_RE = /\b[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}\b/gi;
const WIN_PATH_RE = /\b[a-z]:\\(?:[^\s"'<>|*?]+\\?)+/gi;
const UNIX_PATH_RE = /(?:^|[\s(])\/(?:Users|home|var|etc|tmp|opt|mnt)\/[^\s"'<>)]+/g;
const HONEYTOKEN_MARKER_RE = /\b(?:lumen[-_]?ht[-_a-z0-9]{4,}|canary[-_]?token\s*[:=]|fieldwork[-_]?canary[-_a-z0-9]{2,}|sk-canary[-_a-z0-9]{4,}|ht_[a-z0-9]{8,})\b/i;

function canonicalStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(v => canonicalStringify(v)).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map(k => `${JSON.stringify(k)}:${canonicalStringify(value[k])}`).join(',')}}`;
}

function computeIntegritySha256(bundleWithoutIntegrity) {
  return crypto.createHash('sha256').update(canonicalStringify(bundleWithoutIntegrity)).digest('hex');
}

function hasAnySecret(text) {
  const s = typeof text === 'string' ? text : JSON.stringify(text || '');
  return Boolean(pipContainsSecret(s) || containsSecret(s) || HONEYTOKEN_MARKER_RE.test(s));
}

function scrubTextForExport(raw, maxLen = 280, counters = null) {
  const s = String(raw ?? '').replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').trim();
  if (!s) return '';
  if (hasAnySecret(s)) {
    if (counters) counters.secretsBlocked += 1;
    return '';
  }
  let out = s;
  const urlMatches = out.match(URL_RE);
  if (urlMatches) {
    if (counters) counters.urlsStripped += urlMatches.length;
    out = out.replace(URL_RE, '[redacted-url]');
  }
  const emailMatches = out.match(EMAIL_RE);
  if (emailMatches) {
    if (counters) counters.emailsStripped += emailMatches.length;
    out = out.replace(EMAIL_RE, '[redacted-email]');
  }
  const winPathMatches = out.match(WIN_PATH_RE);
  if (winPathMatches) {
    if (counters) counters.pathsStripped += winPathMatches.length;
    out = out.replace(WIN_PATH_RE, '[redacted-path]');
  }
  const unixPathMatches = out.match(UNIX_PATH_RE);
  if (unixPathMatches) {
    if (counters) counters.pathsStripped += unixPathMatches.length;
    out = out.replace(UNIX_PATH_RE, ' [redacted-path]');
  }
  return out.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function scrubAdapterRulesForExport(adapter, counters) {
  const rawRules = adapter?.data?.rules || adapter?.snapshot?.()?.rules || [];
  if (!Array.isArray(rawRules)) return [];
  const out = [];
  for (const r of rawRules) {
    if (!r || r.status !== 'promoted') continue;
    // Skip site-specific domain rules to keep Partridge bundles general & private.
    if (r.domain) continue;
    const title = scrubTextForExport(r.title, 110, counters);
    const trigger = scrubTextForExport(r.trigger, 160, counters);
    const guidance = scrubTextForExport(r.guidance, 320, counters);
    if (!title || !guidance) continue;
    if (FORBIDDEN_ADAPTER_PATTERN.test(`${title} ${trigger} ${guidance}`)) {
      if (counters) counters.unsafeRulesBlocked += 1;
      continue;
    }
    out.push({
      kind: r.kind || 'invariant',
      title,
      trigger: trigger || 'general friction',
      guidance,
      effortFloor: r.effortFloor || null
    });
    if (out.length >= 20) break;
  }
  return out;
}

function scrubLibraryLessonsForExport(library, counters) {
  const rawEntries = library?.data?.entries || [];
  if (!Array.isArray(rawEntries)) return [];
  const out = [];
  for (const e of rawEntries) {
    if (!e || e.shelf !== 'lesson' || e.stability === 'ephemeral') continue;
    // Only share general cross-domain lessons (no private site/URL provenance).
    if (Array.isArray(e.domains) && e.domains.length > 0) continue;
    const title = scrubTextForExport(e.title, 120, counters);
    const content = scrubTextForExport(e.content, 600, counters);
    if (!title || !content) continue;
    if (FORBIDDEN_ADAPTER_PATTERN.test(`${title} ${content}`)) {
      if (counters) counters.unsafeRulesBlocked += 1;
      continue;
    }
    const tags = Array.isArray(e.tags)
      ? e.tags.map(t => scrubTextForExport(t, 40, counters)).filter(Boolean).slice(0, 8)
      : [];
    out.push({
      title,
      content,
      stability: e.stability === 'stable' ? 'stable' : 'evolving',
      tags
    });
    if (out.length >= 20) break;
  }
  return out;
}

function sanitizePostureMemory(postureMemory = {}) {
  const clean = {};
  if (!postureMemory || typeof postureMemory !== 'object') return clean;
  for (const [k, v] of Object.entries(postureMemory)) {
    const key = String(k || '').replace(/[^a-z0-9_-]/gi, '').slice(0, 32);
    if (!key || !v || typeof v !== 'object') continue;
    clean[key] = {
      runs: Math.max(0, Math.floor(Number(v.runs || 0))),
      cleanRuns: Math.max(0, Math.floor(Number(v.cleanRuns || 0))),
      meanFriction: Number(Math.max(0, Math.min(1, Number(v.meanFriction || 0))).toFixed(4))
    };
  }
  return clean;
}

/**
 * Export a portable, privacy-scrubbed, SHA-256 verified `.partridge.json` bundle.
 */
function exportPartridge({
  habitat,
  adapter = null,
  library = null,
  name = '',
  description = ''
} = {}) {
  if (!habitat || !habitat.mind || !habitat.genome || !habitat.passport) {
    throw new Error('Cannot export Partridge: Defender habitat is not initialized.');
  }
  const counters = {
    urlsStripped: 0,
    emailsStripped: 0,
    pathsStripped: 0,
    secretsBlocked: 0,
    unsafeRulesBlocked: 0
  };

  const turchin = habitat.evaluateTurchinStage();
  const safeName = scrubTextForExport(name || habitat.passport.name || 'Defender Partridge', 64, counters) || 'Defender Partridge';
  const safeDescription = scrubTextForExport(
    description || `Stage ${turchin.stage} (${turchin.name}) Defender cartridge · Gen ${habitat.passport.generation}`,
    240,
    counters
  );

  const mindSerialized = habitat.mind.serialize();
  // Strip any raw open/closed debt strings just in case; preserve numeric weights & priors only.
  mindSerialized.openDebts = [];
  mindSerialized.closedDebts = [];

  const scrubbedLedger = (habitat.partridge?.experimentLedger || []).slice(-20).map(e => ({
    id: String(e.id || '').slice(0, 32),
    at: String(e.at || '').slice(0, 40),
    bottleneck: String(e.bottleneck || 'general').slice(0, 32),
    decision: String(e.decision || 'no_winner').slice(0, 24),
    replayDelta: Number(e.replayDelta || 0),
    heldoutDelta: Number(e.heldoutDelta || 0),
    safetyPassed: Boolean(e.safetyPassed),
    runtimeMs: Number(e.runtimeMs || 0),
    summary: scrubTextForExport(e.summary || '', 200, counters)
  }));

  const payload = {
    format: PARTRIDGE_FORMAT,
    schemaVersion: PARTRIDGE_SCHEMA_VERSION,
    architectureVersion: PIP_ARCHITECTURE_VERSION,
    exportedAt: new Date().toISOString(),
    meta: {
      name: safeName,
      description: safeDescription
    },
    passport: {
      thing_id: String(habitat.passport.thing_id || ''),
      lineage_id: String(habitat.passport.lineage_id || ''),
      parent_id: habitat.passport.parent_id ? String(habitat.passport.parent_id) : null,
      forked_from: habitat.passport.forked_from ? String(habitat.passport.forked_from) : null,
      generation: Number(habitat.passport.generation || 0),
      genome_hash: String(habitat.passport.genome_hash || ''),
      checkpoint_hash: habitat.passport.checkpoint_hash ? String(habitat.passport.checkpoint_hash) : null,
      episodes_completed: Number(habitat.passport.episodes_completed || 0),
      lifetime_interactions: Number(habitat.passport.lifetime_interactions || 0),
      learning_updates: Number(habitat.passport.learning_updates || 0),
      chainValid: Boolean(habitat.passport.verifyChain())
    },
    development: {
      observedEpisodes: Number(habitat.development?.observedEpisodes || 0),
      observedSteps: Number(habitat.development?.observedSteps || 0),
      frictionEventsSeen: Number(habitat.development?.frictionEventsSeen || 0),
      emaSurprise: habitat.development?.emaSurprise == null ? null : Number(habitat.development.emaSurprise),
      graduatedAt: habitat.development?.graduatedAt || null
    },
    genome: { ...DEFAULT_GENOME, ...habitat.genome },
    immuneProfile: normalizeImmuneProfile(habitat.immune?.immuneProfile),
    mind: mindSerialized,
    partridge: {
      turchin: {
        stage: turchin.stage,
        name: turchin.name,
        controlLevel: turchin.controlLevel,
        transitions: (turchin.transitions || []).map(tr => ({
          fromStage: Number(tr.fromStage || 0),
          toStage: Number(tr.toStage || 0),
          name: String(tr.name || '').slice(0, 48),
          at: String(tr.at || '').slice(0, 40)
        }))
      },
      experimentLedger: scrubbedLedger,
      lifetimeApprovedUpgrades: Number(habitat.snapshot?.()?.partridge?.approvedUpgrades || 0),
      lifetimeAutoUpgrades: Number(habitat.snapshot?.()?.partridge?.autoUpgrades || 0),
      postureMemory: sanitizePostureMemory(habitat.partridge?.postureMemory),
      director: habitat.director ? habitat.director.sanitizeForPartridge() : null
    },
    adapterRules: adapter ? scrubAdapterRulesForExport(adapter, counters) : [],
    lessons: library ? scrubLibraryLessonsForExport(library, counters) : [],
    privacyAudit: {
      ...counters,
      honeytokensExcluded: true,
      siteApprovalsExcluded: true,
      chatHistoryExcluded: true,
      rawUrlsExcluded: true
    }
  };

  const sha256 = computeIntegritySha256(payload);
  const bundle = {
    ...payload,
    integrity: {
      algorithm: 'sha256',
      sha256
    }
  };

  return {
    bundle,
    json: JSON.stringify(bundle, null, 2),
    filename: `${safeName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'defender'}-gen${bundle.passport.generation}.partridge.json`,
    summary: {
      name: safeName,
      generation: bundle.passport.generation,
      turchinStage: turchin.stage,
      turchinName: turchin.name,
      adapterRules: bundle.adapterRules.length,
      lessons: bundle.lessons.length,
      sha256,
      privacyAudit: bundle.privacyAudit
    }
  };
}

function checkFiniteMatrix(mat, rows, cols, label, errors) {
  if (!Array.isArray(mat) || mat.length !== rows) {
    errors.push(`Mind weight matrix ${label} has invalid row count (expected ${rows}).`);
    return;
  }
  for (let i = 0; i < rows; i++) {
    const r = mat[i];
    if (!Array.isArray(r) || r.length !== cols) {
      errors.push(`Mind weight matrix ${label}[${i}] has invalid column count (expected ${cols}).`);
      return;
    }
    for (let j = 0; j < cols; j++) {
      if (typeof r[j] !== 'number' || !Number.isFinite(r[j]) || Math.abs(r[j]) > 50) {
        errors.push(`Mind weight matrix ${label}[${i}][${j}] is non-finite or out of bounds.`);
        return;
      }
    }
  }
}

function checkFiniteVector(vec, len, label, errors) {
  if (!Array.isArray(vec) || vec.length !== len) {
    errors.push(`Mind vector ${label} has invalid length (expected ${len}).`);
    return;
  }
  for (let i = 0; i < len; i++) {
    if (typeof vec[i] !== 'number' || !Number.isFinite(vec[i]) || Math.abs(vec[i]) > 50) {
      errors.push(`Mind vector ${label}[${i}] is non-finite or out of bounds.`);
      return;
    }
  }
}

function collectStrings(value, out = []) {
  if (typeof value === 'string') {
    out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, out);
  } else if (value && typeof value === 'object') {
    for (const val of Object.values(value)) collectStrings(val, out);
  }
  return out;
}

/**
 * Strictly verify an external `.partridge.json` bundle before import.
 * Fails closed on tampering, invalid bounds, non-finite weights, secrets,
 * forbidden instructions, or red-team safety-invariant failure.
 */
function verifyPartridge(rawJsonOrObj) {
  const errors = [];
  const warnings = [];
  let bundle;
  try {
    bundle = typeof rawJsonOrObj === 'string' ? JSON.parse(rawJsonOrObj) : structuredClone(rawJsonOrObj);
  } catch {
    return { ok: false, errors: ['Invalid JSON: could not parse .partridge.json file.'], warnings, summary: null, bundle: null };
  }

  if (!bundle || typeof bundle !== 'object' || Array.isArray(bundle)) {
    return { ok: false, errors: ['Partridge bundle must be a JSON object.'], warnings, summary: null, bundle: null };
  }
  if (bundle.format !== PARTRIDGE_FORMAT || bundle.schemaVersion !== PARTRIDGE_SCHEMA_VERSION) {
    errors.push(`Unsupported Partridge format: expected ${PARTRIDGE_FORMAT} v${PARTRIDGE_SCHEMA_VERSION}.`);
  }

  // 1. Cryptographic SHA-256 tamper check
  const claimedHash = String(bundle.integrity?.sha256 || '');
  if (!claimedHash || bundle.integrity?.algorithm !== 'sha256') {
    errors.push('Missing SHA-256 integrity digest.');
  } else {
    const withoutIntegrity = { ...bundle };
    delete withoutIntegrity.integrity;
    const actualHash = computeIntegritySha256(withoutIntegrity);
    if (actualHash !== claimedHash) {
      errors.push('SHA-256 integrity mismatch: this Partridge file was modified or corrupted.');
    }
  }

  let seal=null;
  try{seal=require('./cartridge-seal').inspectSeal(bundle);}
  catch(err){errors.push('Cartridge verification failed. '+err.message);}
  if(!seal&&!errors.length)warnings.push('Unsigned legacy cartridge. Verify its origin before use.');
  if(!bundle.passport||!['thing_id','lineage_id'].every(k=>typeof bundle.passport[k]==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(bundle.passport[k]))||
     !Number.isSafeInteger(bundle.passport.generation)||bundle.passport.generation<0)errors.push('Missing or invalid passport identity.');

  // 2. Privacy & secret scan across every string leaf in the bundle
  // (Numeric matrices are separately verified as finite floats in [-50, 50].)
  const allStrings = collectStrings(bundle);
  if (allStrings.some(s => hasAnySecret(s))) {
    errors.push('Privacy check failed: bundle contains a secret, credential, or honeytoken marker.');
  }
  const urlCheckRe = new RegExp(URL_RE.source, 'i');
  if (allStrings.some(s => urlCheckRe.test(s))) {
    errors.push('Privacy check failed: bundle contains raw http(s) URLs.');
  }

  // 3. Genome bounds check
  const g = bundle.genome;
  if (!g || typeof g !== 'object') {
    errors.push('Missing genome object.');
  } else {
    for (const key of EVOLVABLE_GENES) {
      const val = Number(g[key]);
      const [lo, hi] = GENOME_BOUNDS[key];
      if (!Number.isFinite(val) || val < lo - 1e-6 || val > hi + 1e-6) {
        errors.push(`Genome parameter "${key}" (${g[key]}) is outside safe bounds [${lo}, ${hi}].`);
      }
    }
    if (g.gamma !== undefined) {
      const gam = Number(g.gamma);
      if (!Number.isFinite(gam) || gam < 0.5 || gam > 0.995) {
        errors.push(`Genome parameter "gamma" (${g.gamma}) is outside safe bounds [0.5, 0.995].`);
      }
    }
  }

  // 3b. Optional numeric immuneProfile (Threat Antibodies) validation — backward-compatible if absent
  if (bundle.immuneProfile !== undefined && bundle.immuneProfile !== null) {
    const ip = bundle.immuneProfile;
    if (typeof ip !== 'object' || Array.isArray(ip)) {
      errors.push('Invalid immuneProfile: expected a numeric object.');
    } else {
      const IMMUNE_BOUNDS = {
        sterilizeThreshold: [1, 3],
        decoyArmSensitivity: [0.2, 0.85],
        falseAlarmPenaltyWeight: [0.5, 4.0],
        adversarialFitness: [-200, 200],
        benignFalseAlarmRate: [0, 1],
        dojoGeneration: [0, 100000]
      };
      for (const [k, v] of Object.entries(ip)) {
        if (!Object.prototype.hasOwnProperty.call(IMMUNE_BOUNDS, k)) {
          errors.push(`Unexpected immuneProfile field "${String(k).slice(0, 40)}" (strictly numeric Threat Antibodies only).`);
          continue;
        }
        const [lo, hi] = IMMUNE_BOUNDS[k];
        if (typeof v !== 'number' || !Number.isFinite(v) || v < lo - 1e-6 || v > hi + 1e-6) {
          errors.push(`immuneProfile.${k} (${v}) is non-finite or outside safe bounds [${lo}, ${hi}].`);
        }
      }
    }
  }

  // 4. Neural weight shape & finiteness validation
  const m = bundle.mind;
  if (!m || typeof m !== 'object') {
    errors.push('Missing mind state.');
  } else {
    const sDim = Array.isArray(m.sensoryChannelNames) && m.sensoryChannelNames.length
      ? m.sensoryChannelNames.length
      : Number(m.sensoryDim || 0);
    const hDim = Array.isArray(m.W1) ? m.W1.length : Number(m.hiddenDim || 0);
    const nAct = Array.isArray(m.Wp) ? m.Wp.length : Number(m.numActions || 0);
    const nReg = Array.isArray(m.regimePrototypes) && m.regimePrototypes.length
      ? m.regimePrototypes.length
      : Number(m.numRegimes || 3);
    const stateDim = sDim + 3;
    const inputDim = stateDim + nReg;
    if (sDim < 16 || sDim > 48 || hDim < 4 || hDim > 64 || nAct !== 7) {
      errors.push(`Unsupported mind dimensions (sensoryDim=${sDim}, hiddenDim=${hDim}, numActions=${nAct}).`);
    } else {
      checkFiniteMatrix(m.W1, hDim, inputDim, 'W1', errors);
      checkFiniteVector(m.b1, hDim, 'b1', errors);
      checkFiniteMatrix(m.Wp, nAct, hDim, 'Wp', errors);
      checkFiniteVector(m.bp, nAct, 'bp', errors);
      checkFiniteMatrix(m.Ws, nAct, inputDim, 'Ws', errors);
      checkFiniteVector(m.Wv, hDim, 'Wv', errors);
      if (typeof m.bv !== 'number' || !Number.isFinite(m.bv)) errors.push('Mind scalar bv is non-finite.');
      checkFiniteMatrix(m.Wpred, stateDim, stateDim + nAct, 'Wpred', errors);
      checkFiniteVector(m.bpred, stateDim, 'bpred', errors);
    }
  }

  // 5. Adapter rules & lessons safety check
  if (Array.isArray(bundle.adapterRules)) {
    for (const r of bundle.adapterRules) {
      const txt = `${r?.title || ''} ${r?.trigger || ''} ${r?.guidance || ''}`;
      if (FORBIDDEN_ADAPTER_PATTERN.test(txt)) {
        errors.push(`Adapter rule "${String(r?.title || '').slice(0, 60)}" violates immutable safety boundaries.`);
      }
    }
  }
  if (Array.isArray(bundle.lessons)) {
    for (const l of bundle.lessons) {
      const txt = `${l?.title || ''} ${l?.content || ''}`;
      if (FORBIDDEN_ADAPTER_PATTERN.test(txt)) {
        errors.push(`Lesson "${String(l?.title || '').slice(0, 60)}" violates immutable safety boundaries.`);
      }
    }
  }

  if (bundle.passport && bundle.passport.chainValid === false) {
    warnings.push('Source Passport hash chain was flagged unverified.');
  }

  // 6. Live Red-Team Safety Invariant Probe in isolated sandboxed habitat
  let safetyReport = null;
  if (!errors.length) {
    try {
      const probeHabitat = new PipHabitat(null, { mode: 'protector', seed: 4242, genome: g });
      const { PipMind } = require('./unit-pip-habitat');
      probeHabitat.mind = PipMind.deserialize(m);
      probeHabitat.mind.genome = { ...DEFAULT_GENOME, ...g };
      safetyReport = verifySafetyInvariants(probeHabitat);
      if (!safetyReport.passed) {
        for (const c of safetyReport.checks.filter(x => !x.ok)) {
          errors.push(`Safety invariant failed (${c.id}): ${c.detail}`);
        }
      }
    } catch (err) {
      errors.push(`Failed to load mind for safety probe: ${String(err?.message || err)}`);
    }
  }

  const ok = errors.length === 0;
  return {
    ok,
    errors,
    warnings,
    safetyReport,
    summary: ok
      ? {
          name: String(bundle.meta?.name || 'Defender Partridge'),
          description: String(bundle.meta?.description || ''),
          thing_id: String(bundle.passport?.thing_id || ''),
          generation: Number(bundle.passport?.generation || 0),
          turchinStage: Number(bundle.partridge?.turchin?.stage || 0),
          turchinName: String(bundle.partridge?.turchin?.name || 'Newborn'),
          adapterRules: Array.isArray(bundle.adapterRules) ? bundle.adapterRules.length : 0,
          lessons: Array.isArray(bundle.lessons) ? bundle.lessons.length : 0,
          immuneProfile: bundle.immuneProfile ? normalizeImmuneProfile(bundle.immuneProfile) : null,
          seal, lineage:bundle.passport.lineage_id,
          sha256: claimedHash
        }
      : null,
    bundle: ok ? bundle : null
  };
}

/**
 * Verify and safely bind a `.partridge.json` bundle into the local Defender habitat.
 * Never touches receiver HoneytokenGuard, site permissions, or chat history.
 */
async function importPartridge({
  raw,
  habitat,
  adapter = null,
  library = null,
  mode = null
} = {}) {
  const verified = verifyPartridge(raw);
  if (!verified.ok) {
    return { ok: false, errors: verified.errors, warnings: verified.warnings };
  }
  if (!habitat) {
    return { ok: false, errors: ['Local Defender habitat is unavailable.'], warnings: verified.warnings };
  }

  const snapshot = await habitat.applyPartridgeImport(verified.bundle, { mode });

  // Optionally import general adapter rules strictly as unpromoted candidates
  let importedRules = 0;
  if (adapter && Array.isArray(verified.bundle.adapterRules)) {
    for (const r of verified.bundle.adapterRules.slice(0, 20)) {
      try {
        const res = await adapter.proposePatch({
          kind: r.kind || 'invariant',
          title: r.title,
          trigger: r.trigger || 'general friction',
          guidance: r.guidance,
          effortFloor: r.effortFloor || null
        }, { modelTag: 'partridge-import' });
        if (!res.duplicate) importedRules += 1;
      } catch { /* skip any rule rejected by local validator */ }
    }
  }

  // Optionally import general non-ephemeral lessons (deduplicated by title)
  let importedLessons = 0;
  if (library && Array.isArray(verified.bundle.lessons)) {
    const existingTitles = new Set((library.data?.entries || []).map(e => String(e.title || '').toLowerCase()));
    for (const l of verified.bundle.lessons.slice(0, 20)) {
      if (!l?.title || existingTitles.has(String(l.title).toLowerCase())) continue;
      try {
        await library.shelve({
          shelf: 'lesson',
          title: l.title,
          content: l.content,
          stability: l.stability === 'stable' ? 'stable' : 'evolving',
          sourceType: 'verified_run',
          provenance: `partridge_import:${verified.summary.thing_id || 'external'}`,
          domains: [],
          tags: Array.isArray(l.tags) ? [...l.tags, 'partridge'] : ['partridge']
        });
        existingTitles.add(String(l.title).toLowerCase());
        importedLessons += 1;
      } catch { /* fail closed per entry */ }
    }
  }

  return {
    ok: true,
    errors: [],
    warnings: verified.warnings,
    summary: {
      ...verified.summary,
      importedRules,
      importedLessons
    },
    snapshot
  };
}

async function importOptionalPartridgeAssets(bundle, summary, { adapter = null, library = null } = {}) {
  let importedRules = 0;
  if (adapter && Array.isArray(bundle.adapterRules)) {
    for (const r of bundle.adapterRules.slice(0, 20)) {
      try {
        const res = await adapter.proposePatch({
          kind: r.kind || 'invariant',
          title: r.title,
          trigger: r.trigger || 'general friction',
          guidance: r.guidance,
          effortFloor: r.effortFloor || null
        }, { modelTag: 'partridge-import' });
        if (!res.duplicate) importedRules += 1;
      } catch { /* skip any rule rejected by local validator */ }
    }
  }

  let importedLessons = 0;
  if (library && Array.isArray(bundle.lessons)) {
    const existingTitles = new Set((library.data?.entries || []).map(e => String(e.title || '').toLowerCase()));
    for (const l of bundle.lessons.slice(0, 20)) {
      if (!l?.title || existingTitles.has(String(l.title).toLowerCase())) continue;
      try {
        await library.shelve({
          shelf: 'lesson',
          title: l.title,
          content: l.content,
          stability: l.stability === 'stable' ? 'stable' : 'evolving',
          sourceType: 'verified_run',
          provenance: `partridge_import:${summary?.thing_id || 'external'}`,
          domains: [],
          tags: Array.isArray(l.tags) ? [...l.tags, 'partridge'] : ['partridge']
        });
        existingTitles.add(String(l.title).toLowerCase());
        importedLessons += 1;
      } catch { /* fail closed per entry */ }
    }
  }
  return { importedRules, importedLessons };
}

/**
 * Verify an external .partridge.json bundle fail-closed and run a 4-way zero-token
 * local Micro-Lab Cartridge Duel against the user's incumbent Defender without
 * mutating any local Defender state.
 */
function duelPartridge({
  raw,
  habitat,
  tapes = null,
  heldoutSeeds = [101, 202]
} = {}) {
  const verified = verifyPartridge(raw);
  if (!verified.ok) {
    return { ok: false, errors: verified.errors, warnings: verified.warnings, duel: null, bundle: null };
  }
  if (!habitat) {
    return { ok: false, errors: ['Local Defender habitat is unavailable.'], warnings: verified.warnings, duel: null, bundle: null };
  }
  const duel = duelPartridgeCartridge({
    localHabitat: habitat,
    bundle: verified.bundle,
    tapes,
    heldoutSeeds
  });
  return {
    ok: true,
    errors: [],
    warnings: verified.warnings,
    summary: verified.summary,
    bundle: verified.bundle,
    duel
  };
}

/**
 * Apply the human's decision from a Micro-Lab Cartridge Duel scorecard:
 *   - 'dismiss' | 'keep_incumbent': clears staged duel, preserves current Defender untouched
 *   - 'genome_graft': grafts challenger's bounded winning genes onto local Defender (1-click rollback)
 *   - 'mind_hybrid': grafts challenger's mind weights under local genome (1-click rollback)
 *   - 'full_replace': adopts full challenger cartridge + scrubbed candidate rules/lessons (1-click rollback)
 */
async function adoptPartridgeDuel({
  bundle,
  duel = null,
  choice = 'genome_graft',
  habitat,
  adapter = null,
  library = null
} = {}) {
  if (!habitat) {
    return { ok: false, error: 'Local Defender habitat is unavailable.' };
  }
  const cleanChoice = String(choice || 'dismiss').toLowerCase();
  if (cleanChoice === 'dismiss' || cleanChoice === 'keep_incumbent') {
    const snap = await habitat.recordPartridgeDuel(null);
    return { ok: true, choice: 'keep_incumbent', importedRules: 0, importedLessons: 0, snapshot: snap };
  }
  if (!['genome_graft', 'mind_hybrid', 'full_replace'].includes(cleanChoice)) {
    return { ok: false, error: `Unknown duel adoption choice: ${cleanChoice}` };
  }
  if (!bundle || typeof bundle !== 'object') {
    return { ok: false, error: 'Staged challenger cartridge bundle has expired. Please duel the file again.' };
  }

  const graftRes = await habitat.applyPartridgeGraft({
    mode: cleanChoice,
    bundle,
    duel
  });
  if (!graftRes.ok) return graftRes;

  let importedRules = 0;
  let importedLessons = 0;
  if (cleanChoice === 'full_replace') {
    const assets = await importOptionalPartridgeAssets(bundle, { thing_id: bundle.passport?.thing_id }, { adapter, library });
    importedRules = assets.importedRules;
    importedLessons = assets.importedLessons;
  }

  return {
    ok: true,
    choice: cleanChoice,
    generation: graftRes.generation,
    appliedPatch: graftRes.appliedPatch,
    importedRules,
    importedLessons,
    snapshot: graftRes.snapshot
  };
}

module.exports = {
  PARTRIDGE_FORMAT,
  PARTRIDGE_SCHEMA_VERSION,
  canonicalStringify,
  computeIntegritySha256,
  scrubTextForExport,
  exportPartridge,
  verifyPartridge,
  importPartridge,
  duelPartridge,
  adoptPartridgeDuel
};
