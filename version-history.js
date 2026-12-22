'use strict';

const { randomUUID } = require('node:crypto');

const MAX_VERIFIED_VERSIONS_PER_DRAFT = 12;
const MAX_CHECKS_PER_VERSION = 32;

function normDraftKey(name) {
  return String(name || '').trim().toLowerCase();
}

function safeJsonParse(raw) {
  if (raw && typeof raw === 'object') return raw;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}

/**
 * Normalize a real preview/test tool result into a structured check receipt.
 * Never fabricates pass/fail outcomes — derives strictly from recorded tool output.
 */
function extractCheckOutcome(action, rawResult, meta = {}) {
  const act = String(action || '').trim();
  const at = typeof meta.at === 'string' ? meta.at : new Date().toISOString();
  const parsed = safeJsonParse(rawResult);
  const rawStr = typeof rawResult === 'string' ? rawResult : JSON.stringify(rawResult ?? '');
  const snippet = rawStr.slice(0, 280);

  if (act === 'draft_preview' || act === 'sandbox_preview') {
    const consoleErrors = Array.isArray(parsed?.consoleErrors) ? parsed.consoleErrors.length : 0;
    const blockedRequests = Array.isArray(parsed?.blockedRequests) ? parsed.blockedRequests.length : 0;
    const flat = parsed?.witness?.state === 'flat';
    const ok = !flat && consoleErrors === 0 && blockedRequests === 0;
    return {
      action: act,
      kind: 'preview_startup',
      target: String(meta.target || parsed?.name || ''),
      ok,
      consoleErrors,
      blockedRequests,
      comparison: null,
      anomaly: false,
      detail: ok
        ? 'Startup preview clean (0 console errors, 0 blocked requests)'
        : flat ? 'Two uniform frames. Inspect for a blank render.' : `Startup preview issues (${consoleErrors} console error(s), ${blockedRequests} blocked request(s))`,
      at
    };
  }

  if (act === 'preview_errors') {
    const entries = Array.isArray(parsed) ? parsed : [];
    const consoleErrors = entries.filter(e => e && e.type === 'console' && String(e.level || '').toLowerCase() === 'error').length;
    const blockedRequests = entries.filter(e => e && e.type === 'blocked request').length;
    const ok = consoleErrors === 0 && blockedRequests === 0;
    return {
      action: act,
      kind: 'console_audit',
      target: 'console',
      ok,
      consoleErrors,
      blockedRequests,
      comparison: null,
      anomaly: false,
      detail: ok
        ? 'Console audit clean (0 errors, 0 blocked requests)'
        : `Console audit found ${consoleErrors} error(s) and ${blockedRequests} blocked request(s)`,
      at
    };
  }

  if (act === 'preview_test_key' || act === 'preview_test_click') {
    const comparison = parsed?.comparison === 'changed' ? 'changed' : 'unchanged';
    const target = act === 'preview_test_key'
      ? `key:${String(meta.key || parsed?.key || parsed?.action || '').slice(0, 40)}|${String(meta.expression || parsed?.expression || '').slice(0, 80)}`
      : `click:${String(meta.label || parsed?.label || '').slice(0, 60)}|${String(meta.expression || '').slice(0, 80)}`;
    const anomaly = Boolean(meta.anomaly);
    const ok = comparison === 'changed' && !anomaly;
    return {
      action: act,
      kind: 'interaction_test',
      target,
      ok,
      consoleErrors: 0,
      blockedRequests: 0,
      comparison,
      anomaly,
      detail: `${act} (${target}): ${comparison}${anomaly ? ' [anomaly]' : ''}`,
      at
    };
  }

  if (act === 'preview_evaluate') {
    const anomaly = Boolean(meta.anomaly);
    const failed = /^Action failed:|Preview expression failed:|timed out/i.test(rawStr);
    const ok = !failed && !anomaly;
    return {
      action: act,
      kind: 'evaluation',
      target: String(meta.expression || '').slice(0, 100),
      ok,
      consoleErrors: 0,
      blockedRequests: 0,
      comparison: null,
      anomaly,
      detail: snippet,
      at
    };
  }

  if (act === 'preview_scenario') {
    const failed = /^Action failed:|Preview scenario failed:|timed out/i.test(rawStr) || parsed?.ok === false;
    const anomaly = Boolean(meta.anomaly);
    const ok = !failed && !anomaly;
    return {
      action: act,
      kind: 'scenario',
      target: String(meta.observe || '').slice(0, 100),
      ok,
      consoleErrors: 0,
      blockedRequests: 0,
      comparison: null,
      anomaly,
      detail: snippet,
      at
    };
  }

  if (act === 'preview_audio') {
    const ok = !/^Action failed:/i.test(rawStr);
    return {
      action: act,
      kind: 'audio_check',
      target: 'audio',
      ok,
      consoleErrors: 0,
      blockedRequests: 0,
      comparison: null,
      anomaly: false,
      detail: snippet,
      at
    };
  }

  if (act === 'test_draft_independently') {
    const ok = parsed?.status === 'completed';
    return {
      action: act,
      kind: 'independent_test',
      target: 'independent',
      ok,
      consoleErrors: 0,
      blockedRequests: 0,
      comparison: null,
      anomaly: false,
      detail: `Independent tester: ${parsed?.status || 'unknown'}`,
      at
    };
  }

  return {
    action: act || 'check',
    kind: 'other',
    target: String(meta.target || '').slice(0, 80),
    ok: !/^Action failed:/i.test(rawStr),
    consoleErrors: 0,
    blockedRequests: 0,
    comparison: null,
    anomaly: Boolean(meta.anomaly),
    detail: snippet,
    at
  };
}

/**
 * Compute deterministic metrics, classification, and 0..100 verification score
 * strictly from recorded check receipts for one application version.
 */
function evaluateVersionRecord(entry) {
  const checks = Array.isArray(entry?.checks) ? entry.checks : [];
  let startupChecked = false;
  let startupErrors = 0;
  let startupBlocked = 0;
  let consoleAudited = false;
  let latestConsoleErrors = null;
  let latestBlockedRequests = null;
  let anomalies = 0;
  let evaluatedChecks = 0;
  let independentPassed = false;

  // Track latest outcome per distinct interaction target so re-testing the same button/key reflects its latest status
  const interactionOutcomes = new Map();

  for (const c of checks) {
    if (!c || typeof c !== 'object') continue;
    if (c.kind === 'preview_startup') {
      startupChecked = true;
      startupErrors = Math.max(0, Number(c.consoleErrors || 0));
      startupBlocked = Math.max(0, Number(c.blockedRequests || 0));
    } else if (c.kind === 'console_audit') {
      consoleAudited = true;
      latestConsoleErrors = Math.max(0, Number(c.consoleErrors || 0));
      latestBlockedRequests = Math.max(0, Number(c.blockedRequests || 0));
    } else if (c.kind === 'interaction_test') {
      const key = `${c.action}:${c.target || ''}`;
      interactionOutcomes.set(key, {
        key,
        action: c.action,
        target: c.target || '',
        passed: c.comparison === 'changed' && !c.anomaly
      });
      if (c.anomaly) anomalies += 1;
    } else if (c.kind === 'evaluation' || c.kind === 'scenario' || c.kind === 'audio_check') {
      if (c.ok) evaluatedChecks += 1;
      if (c.anomaly) anomalies += 1;
    } else if (c.kind === 'independent_test') {
      if (c.ok) independentPassed = true;
    }
  }

  const consoleErrors = latestConsoleErrors !== null ? latestConsoleErrors : startupErrors;
  const blockedRequests = latestBlockedRequests !== null ? latestBlockedRequests : startupBlocked;

  const passedInteractionKeys = [];
  const failedInteractionKeys = [];
  for (const item of interactionOutcomes.values()) {
    if (item.passed) passedInteractionKeys.push(item.key);
    else failedInteractionKeys.push(item.key);
  }

  const passedInteractions = passedInteractionKeys.length;
  const failedInteractions = failedInteractionKeys.length;
  const cleanStartup = startupChecked && startupErrors === 0 && startupBlocked === 0;
  const cleanConsoleAudit = consoleAudited && latestConsoleErrors === 0 && latestBlockedRequests === 0;
  const cleanConsoleVerified = (cleanStartup || cleanConsoleAudit) && consoleErrors === 0 && blockedRequests === 0;

  let status = 'untested';
  if (consoleErrors > 0 || blockedRequests > 0 || anomalies > 0) {
    status = 'broken';
  } else if (cleanConsoleVerified && (passedInteractions > 0 || cleanConsoleAudit || independentPassed)) {
    status = 'verified';
  } else if (cleanConsoleVerified) {
    status = 'working';
  } else if (passedInteractions > 0 && failedInteractions === 0) {
    status = 'working';
  } else if (failedInteractions > 0) {
    status = 'broken';
  }

  let score = 0;
  if (cleanConsoleVerified) score += 40;
  if (cleanConsoleAudit) score += 15;
  score += Math.min(3, passedInteractions) * 15;
  if (evaluatedChecks > 0) score += 5;
  if (independentPassed) score += 10;
  score -= consoleErrors * 35;
  score -= blockedRequests * 25;
  score -= failedInteractions * 12;
  score -= anomalies * 15;
  score = Math.max(0, Math.min(100, Math.round(score)));

  return {
    status,
    score,
    metrics: {
      consoleErrors,
      blockedRequests,
      passedInteractions,
      failedInteractions,
      evaluatedChecks,
      anomalies,
      cleanConsoleVerified,
      cleanConsoleAudit,
      independentPassed,
      totalChecks: checks.length,
      passedInteractionKeys,
      failedInteractionKeys
    }
  };
}

function compareBestVerified(a, b) {
  // Higher score wins, then more passed interactions, then clean console audit, then fewer failures, then newer version
  if (b.score !== a.score) return b.score - a.score;
  if ((b.metrics?.passedInteractions || 0) !== (a.metrics?.passedInteractions || 0)) {
    return (b.metrics?.passedInteractions || 0) - (a.metrics?.passedInteractions || 0);
  }
  if (Boolean(b.metrics?.cleanConsoleAudit) !== Boolean(a.metrics?.cleanConsoleAudit)) {
    return b.metrics?.cleanConsoleAudit ? 1 : -1;
  }
  if ((a.metrics?.failedInteractions || 0) !== (b.metrics?.failedInteractions || 0)) {
    return (a.metrics?.failedInteractions || 0) - (b.metrics?.failedInteractions || 0);
  }
  return (b.version || 0) - (a.version || 0);
}

function isWorkingVersion(v) {
  if (!v || !v.metrics) return false;
  return v.status !== 'broken'
    && v.metrics.consoleErrors === 0
    && v.metrics.blockedRequests === 0
    && v.metrics.anomalies === 0
    && (v.metrics.cleanConsoleVerified || v.metrics.passedInteractions > 0);
}

function compactVersionSummary(entry, flags = {}) {
  if (!entry) return null;
  return {
    id: entry.id,
    draftName: entry.draftName,
    version: entry.version,
    label: entry.label || null,
    bytes: entry.bytes,
    status: entry.status,
    score: entry.score,
    restoredFromVersion: Number.isInteger(entry.restoredFromVersion) ? entry.restoredFromVersion : null,
    capturedAt: entry.capturedAt,
    updatedAt: entry.updatedAt,
    metrics: {
      consoleErrors: entry.metrics?.consoleErrors || 0,
      blockedRequests: entry.metrics?.blockedRequests || 0,
      passedInteractions: entry.metrics?.passedInteractions || 0,
      failedInteractions: entry.metrics?.failedInteractions || 0,
      evaluatedChecks: entry.metrics?.evaluatedChecks || 0,
      anomalies: entry.metrics?.anomalies || 0,
      cleanConsoleVerified: Boolean(entry.metrics?.cleanConsoleVerified),
      cleanConsoleAudit: Boolean(entry.metrics?.cleanConsoleAudit),
      totalChecks: entry.metrics?.totalChecks || 0
    },
    recentChecks: (entry.checks || []).slice(-6).map(c => ({
      action: c.action,
      ok: Boolean(c.ok),
      detail: String(c.detail || '').slice(0, 140),
      at: c.at
    })),
    ...flags
  };
}

/**
 * Upsert a verified version snapshot + test receipt into a draft's history array.
 * Preserves full source code (`text`) so any verified or best version can be
 * restored immediately without reconstructing code.
 * Never evicts the best verified version or latest working version when bounding capacity.
 */
function recordVersionCheck(existingEntries, {
  draftName,
  version,
  text,
  check,
  label = null,
  restoredFromVersion = null
}) {
  const entries = Array.isArray(existingEntries) ? existingEntries.slice() : [];
  const cleanName = String(draftName || '').trim();
  const key = normDraftKey(cleanName);
  if (!key || !Number.isInteger(version) || version < 0) {
    return { entries, entry: null };
  }

  const now = new Date().toISOString();
  let idx = entries.findIndex(x => normDraftKey(x.draftName) === key && x.version === version);
  let target;

  if (idx >= 0) {
    target = { ...entries[idx], checks: Array.isArray(entries[idx].checks) ? entries[idx].checks.slice() : [] };
    if (typeof text === 'string' && text.length > 0) {
      target.text = text;
      target.bytes = Buffer.byteLength(text, 'utf8');
    }
    if (typeof label === 'string' && label.trim()) target.label = label.trim().slice(0, 80);
    if (Number.isInteger(restoredFromVersion)) target.restoredFromVersion = restoredFromVersion;
    target.updatedAt = now;
  } else {
    const safeText = typeof text === 'string' ? text : '';
    target = {
      id: `ver-${randomUUID().slice(0, 8)}`,
      draftName: cleanName,
      version,
      label: typeof label === 'string' && label.trim() ? label.trim().slice(0, 80) : null,
      text: safeText,
      bytes: Buffer.byteLength(safeText, 'utf8'),
      restoredFromVersion: Number.isInteger(restoredFromVersion) ? restoredFromVersion : null,
      capturedAt: now,
      updatedAt: now,
      checks: [],
      status: 'untested',
      score: 0,
      metrics: {}
    };
  }

  if (check && typeof check === 'object') {
    const last = target.checks[target.checks.length - 1];
    const isExactDup = last
      && last.action === check.action
      && last.target === check.target
      && last.ok === check.ok
      && last.consoleErrors === check.consoleErrors
      && last.blockedRequests === check.blockedRequests
      && last.comparison === check.comparison;
    if (isExactDup) {
      target.checks[target.checks.length - 1] = { ...check };
    } else {
      target.checks.push({ ...check });
      if (target.checks.length > MAX_CHECKS_PER_VERSION) {
        target.checks = target.checks.slice(-MAX_CHECKS_PER_VERSION);
      }
    }
  }

  const evaluated = evaluateVersionRecord(target);
  target.status = evaluated.status;
  target.score = evaluated.score;
  target.metrics = evaluated.metrics;

  if (idx >= 0) entries[idx] = target;
  else entries.push(target);

  // Enforce bounded capacity per draft while ALWAYS preserving bestVerified, latestWorking, and the just-recorded version.
  const sameDraft = entries.filter(x => normDraftKey(x.draftName) === key);
  if (sameDraft.length > MAX_VERIFIED_VERSIONS_PER_DRAFT) {
    const working = sameDraft.filter(isWorkingVersion);
    const best = working.slice().sort(compareBestVerified)[0] || null;
    const latestWorking = working.slice().sort((a, b) => (b.version || 0) - (a.version || 0))[0] || null;
    const protectedIds = new Set([target.id, best?.id, latestWorking?.id].filter(Boolean));
    const evictable = sameDraft
      .filter(x => !protectedIds.has(x.id))
      .sort((a, b) => (a.version || 0) - (b.version || 0));
    const toDrop = new Set(evictable.slice(0, sameDraft.length - MAX_VERIFIED_VERSIONS_PER_DRAFT).map(x => x.id));
    if (toDrop.size > 0) {
      return {
        entries: entries.filter(x => !toDrop.has(x.id)),
        entry: target
      };
    }
  }

  return { entries, entry: target };
}

/**
 * Summarize a draft's verified version history:
 * - Clearly distinguishes `bestVerifiedVersion` from `latestWorkingVersion`
 * - Computes exact regression results comparing current/latest tested version vs bestVerifiedVersion
 * - Computes measurable progress trend across recent tested versions
 */
function summarizeVersionHistory(entries, draftName = null, currentDraftVersion = null) {
  const all = Array.isArray(entries) ? entries : [];
  let key = normDraftKey(draftName);
  if (!key && all.length > 0) {
    const newest = all.slice().sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))[0];
    key = normDraftKey(newest?.draftName);
  }
  const scoped = key
    ? all.filter(x => normDraftKey(x.draftName) === key)
    : all.slice();

  const sortedByVersion = scoped.slice().sort((a, b) => (b.version || 0) - (a.version || 0));
  const resolvedName = sortedByVersion[0]?.draftName || (typeof draftName === 'string' ? draftName.trim() : null) || null;

  const workingCandidates = sortedByVersion.filter(isWorkingVersion);
  const bestVerifiedEntry = workingCandidates.slice().sort(compareBestVerified)[0] || null;
  const latestWorkingEntry = workingCandidates[0] || null;

  const currentEntry = Number.isInteger(currentDraftVersion)
    ? (sortedByVersion.find(x => x.version === currentDraftVersion) || sortedByVersion[0] || null)
    : (sortedByVersion[0] || null);

  const previousTestedEntry = currentEntry
    ? (sortedByVersion.find(x => x.version < currentEntry.version && (x.metrics?.totalChecks || 0) > 0) || null)
    : null;

  // Regression detection: compare current tested version against bestVerifiedEntry
  let regression = {
    regressed: false,
    severity: 'none',
    scoreDelta: 0,
    newConsoleErrors: 0,
    newBlockedRequests: 0,
    lostChecks: [],
    bestVersion: bestVerifiedEntry ? bestVerifiedEntry.version : null,
    bestScore: bestVerifiedEntry ? bestVerifiedEntry.score : null,
    currentVersion: currentEntry ? currentEntry.version : null,
    currentScore: currentEntry ? currentEntry.score : null,
    latestWorkingVersion: latestWorkingEntry ? latestWorkingEntry.version : null,
    reason: null
  };

  if (bestVerifiedEntry && currentEntry && currentEntry.version > bestVerifiedEntry.version) {
    const scoreDelta = currentEntry.score - bestVerifiedEntry.score;
    const newConsoleErrors = Math.max(0, (currentEntry.metrics?.consoleErrors || 0) - (bestVerifiedEntry.metrics?.consoleErrors || 0));
    const newBlockedRequests = Math.max(0, (currentEntry.metrics?.blockedRequests || 0) - (bestVerifiedEntry.metrics?.blockedRequests || 0));
    const newAnomalies = Math.max(0, (currentEntry.metrics?.anomalies || 0) - (bestVerifiedEntry.metrics?.anomalies || 0));
    const bestPassed = new Set(bestVerifiedEntry.metrics?.passedInteractionKeys || []);
    const currFailed = currentEntry.metrics?.failedInteractionKeys || [];
    const lostChecks = currFailed.filter(k => bestPassed.has(k));

    // Only flag a real regression when actual verification degraded: broken status,
    // new console errors, new blocked requests, new anomalies, or losing a previously passing check.
    // A clean 0-error newer version with fewer cumulative tests run so far (or an unchanged
    // negative/forbidden-key probe that never passed on best) is NOT a regression.
    const currentBroken = currentEntry.status === 'broken';
    const regressed = currentBroken
      || newConsoleErrors > 0
      || newBlockedRequests > 0
      || newAnomalies > 0
      || lostChecks.length > 0;

    if (regressed) {
      const reasons = [];
      if (newConsoleErrors > 0) reasons.push(`+${newConsoleErrors} console error${newConsoleErrors === 1 ? '' : 's'}`);
      if (newBlockedRequests > 0) reasons.push(`+${newBlockedRequests} blocked request${newBlockedRequests === 1 ? '' : 's'}`);
      if (newAnomalies > 0) reasons.push(`+${newAnomalies} preview anomal${newAnomalies === 1 ? 'y' : 'ies'}`);
      if (lostChecks.length > 0) reasons.push(`lost ${lostChecks.length} previously passing check${lostChecks.length === 1 ? '' : 's'} (${lostChecks.slice(0, 2).join(', ')})`);
      if (reasons.length === 0 && currentBroken) reasons.push('preview build is broken');
      const severity = (currentBroken || newConsoleErrors > 0 || newBlockedRequests > 0 || newAnomalies > 0 || lostChecks.length > 0) ? 'high' : 'moderate';
      regression = {
        regressed: true,
        severity,
        scoreDelta,
        newConsoleErrors,
        newBlockedRequests,
        lostChecks,
        bestVersion: bestVerifiedEntry.version,
        bestScore: bestVerifiedEntry.score,
        currentVersion: currentEntry.version,
        currentScore: currentEntry.score,
        latestWorkingVersion: latestWorkingEntry ? latestWorkingEntry.version : null,
        reason: `v${currentEntry.version} regressed vs best verified v${bestVerifiedEntry.version} (score ${currentEntry.score} vs ${bestVerifiedEntry.score}: ${reasons.join('; ')})`
      };
    }
  }

  // Measurable progress across the latest two tested versions
  let measurableProgress = {
    improved: false,
    scoreDelta: 0,
    previousVersion: previousTestedEntry ? previousTestedEntry.version : null,
    previousScore: previousTestedEntry ? previousTestedEntry.score : null,
    currentVersion: currentEntry ? currentEntry.version : null,
    currentScore: currentEntry ? currentEntry.score : null,
    trend: 'initial'
  };

  if (currentEntry && previousTestedEntry) {
    const delta = currentEntry.score - previousTestedEntry.score;
    measurableProgress = {
      improved: delta > 0 && !regression.regressed,
      scoreDelta: delta,
      previousVersion: previousTestedEntry.version,
      previousScore: previousTestedEntry.score,
      currentVersion: currentEntry.version,
      currentScore: currentEntry.score,
      trend: regression.regressed ? 'regressed' : (delta > 0 ? 'improving' : 'flat')
    };
  } else if (currentEntry && currentEntry.score > 0) {
    measurableProgress = {
      improved: false,
      scoreDelta: currentEntry.score,
      previousVersion: null,
      previousScore: null,
      currentVersion: currentEntry.version,
      currentScore: currentEntry.score,
      trend: 'initial'
    };
  }

  const bestId = bestVerifiedEntry?.id || null;
  const latestWorkingId = latestWorkingEntry?.id || null;
  const currId = currentEntry?.id || null;

  return {
    draftName: resolvedName,
    count: sortedByVersion.length,
    bestVerifiedVersion: compactVersionSummary(bestVerifiedEntry, { isBestVerified: true, isLatestWorking: bestId !== null && bestId === latestWorkingId }),
    latestWorkingVersion: compactVersionSummary(latestWorkingEntry, { isLatestWorking: true, isBestVerified: latestWorkingId !== null && latestWorkingId === bestId }),
    currentVersion: compactVersionSummary(currentEntry, { isCurrent: true, isBestVerified: currId !== null && currId === bestId, isLatestWorking: currId !== null && currId === latestWorkingId }),
    latestWorkingMatchesBest: Boolean(bestId && latestWorkingId && bestId === latestWorkingId),
    regression,
    measurableProgress,
    versions: sortedByVersion.map(v => compactVersionSummary(v, {
      isBestVerified: v.id === bestId,
      isLatestWorking: v.id === latestWorkingId,
      isCurrent: v.id === currId
    }))
  };
}

/**
 * Resolve which preserved verified version snapshot to restore immediately.
 */
function resolveRestoreTarget(entries, { draftName = null, target = 'best', version = null, versionId = null } = {}) {
  const all = Array.isArray(entries) ? entries : [];
  const key = normDraftKey(draftName);
  const scoped = key ? all.filter(x => normDraftKey(x.draftName) === key) : all.slice();
  if (!scoped.length) {
    return { ok: false, error: 'No verified version history is recorded for this draft yet.' };
  }

  if (typeof versionId === 'string' && versionId.trim()) {
    const hit = scoped.find(x => x.id === versionId.trim());
    if (!hit) return { ok: false, error: `Verified version "${versionId.trim()}" was not found.` };
    return { ok: true, entry: hit, role: 'explicit_id' };
  }

  if (Number.isInteger(version) && version >= 0) {
    const hit = scoped.find(x => x.version === version);
    if (!hit) return { ok: false, error: `Verified version v${version} was not found in history.` };
    return { ok: true, entry: hit, role: 'explicit_version' };
  }

  const working = scoped.filter(isWorkingVersion);
  const cleanTarget = String(target || 'best').trim().toLowerCase();

  if (cleanTarget === 'latest_working' || cleanTarget === 'latest') {
    const latestWorking = working.slice().sort((a, b) => (b.version || 0) - (a.version || 0))[0] || null;
    if (!latestWorking) return { ok: false, error: 'No clean working version is recorded yet.' };
    return { ok: true, entry: latestWorking, role: 'latest_working' };
  }

  if (cleanTarget === 'best' || cleanTarget === 'best_verified') {
    const best = working.slice().sort(compareBestVerified)[0] || null;
    if (!best) return { ok: false, error: 'No verified working version is recorded yet.' };
    return { ok: true, entry: best, role: 'best_verified' };
  }

  return { ok: false, error: `Unknown restore target "${target}". Use "best", "latest_working", or a specific version number.` };
}

/**
 * Lightweight in-loop tracker used by unit-loop.js so Defender always has
 * exact version scores, measurable progress, and regression detection even
 * when running standalone without an external ChatStore.
 */
class VersionHistoryTracker {
  constructor(initialEntries = []) {
    this.entries = Array.isArray(initialEntries) ? initialEntries.map(x => structuredClone(x)) : [];
  }

  record({ draftName, version, text = '', action, rawResult, meta = {}, label = null, restoredFromVersion = null }) {
    const check = extractCheckOutcome(action, rawResult, meta);
    const updated = recordVersionCheck(this.entries, {
      draftName,
      version,
      text,
      check,
      label,
      restoredFromVersion
    });
    this.entries = updated.entries;
    return { entry: updated.entry, check, summary: this.summarize(draftName, version) };
  }

  summarize(draftName = null, currentDraftVersion = null) {
    return summarizeVersionHistory(this.entries, draftName, currentDraftVersion);
  }

  resolveRestore(opts = {}) {
    return resolveRestoreTarget(this.entries, opts);
  }
}

module.exports = {
  MAX_VERIFIED_VERSIONS_PER_DRAFT,
  MAX_CHECKS_PER_VERSION,
  extractCheckOutcome,
  evaluateVersionRecord,
  recordVersionCheck,
  summarizeVersionHistory,
  resolveRestoreTarget,
  VersionHistoryTracker
};
