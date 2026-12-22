'use strict';

const { conversationSize } = require('./compaction');
const { unitContextBudget } = require('./unit-context-budget');

const CHARS_PER_TOKEN = 4;
const MAX_STEP_HISTORY = 200;
const DEFAULT_PREFILL_TOK_S = 450;

function estimateTokens(chars) {
  const n = Number(chars) || 0;
  return n > 0 ? Math.ceil(n / CHARS_PER_TOKEN) : 0;
}

function formatCompactCount(n) {
  const value = Math.max(0, Math.round(Number(n) || 0));
  if (value >= 1000000) return `${(value / 1000000).toFixed(1)}M`;
  if (value >= 1000) return `${(value / 1000).toFixed(1)}k`;
  return String(value);
}

function emptyTokenUsage() {
  return { prompt: 0, completion: 0, total: 0, cached: 0, uncachedPrompt: 0, requests: 0 };
}

function normalizeTokenUsage(raw) {
  const src = (raw && typeof raw === 'object') ? raw : {};
  const prompt = Math.max(0, Math.round(Number(src.prompt) || 0));
  const completion = Math.max(0, Math.round(Number(src.completion) || 0));
  const cached = Math.min(prompt, Math.max(0, Math.round(Number(src.cached) || 0)));
  const uncachedPrompt = Math.max(0, prompt - cached);
  const requests = Math.max(0, Math.round(Number(src.requests) || 0));
  return {
    prompt,
    completion,
    total: prompt + completion,
    cached,
    uncachedPrompt,
    requests
  };
}

function addTokenUsage(base, delta) {
  const a = normalizeTokenUsage(base);
  const b = normalizeTokenUsage(delta);
  const prompt = a.prompt + b.prompt;
  const completion = a.completion + b.completion;
  const cached = Math.min(prompt, a.cached + b.cached);
  return {
    prompt,
    completion,
    total: prompt + completion,
    cached,
    uncachedPrompt: Math.max(0, prompt - cached),
    requests: a.requests + b.requests
  };
}

function formatElapsed(ms) {
  const secs = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return `${mins}m${String(rem).padStart(2, '0')}s`;
}

function positiveNum(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

// Parse full Strata /v1/telemetry snapshot without altering legacy model-metrics.js shape.
function parseStrataTelemetry(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return null;
  const gpu = Array.isArray(snapshot.devices) ? snapshot.devices[0] : null;
  const recent = Array.isArray(snapshot.recent) && snapshot.recent.length ? snapshot.recent[0] : null;

  const liveAnswerSpeed = positiveNum(snapshot.rates?.answer_tok_s);
  const livePrefillSpeed = positiveNum(snapshot.rates?.prefill_tok_s);

  let lastRequest = null;
  let derivedDecodeSpeed = null;
  let derivedPrefillSpeed = null;

  if (recent && typeof recent === 'object' && typeof recent.id === 'string' && recent.id) {
    const promptTokens = positiveNum(recent.prompt_tokens);
    const reusedTokens = positiveNum(recent.reused);
    const outputTokens = positiveNum(recent.output_tokens);
    const promptMs = positiveNum(recent.prompt_ms);
    const decodeMs = positiveNum(recent.decode_ms);
    const uncachedTokens = promptTokens !== null && reusedTokens !== null
      ? Math.max(0, promptTokens - reusedTokens)
      : null;
    const kvReusePct = promptTokens !== null && promptTokens > 0 && reusedTokens !== null
      ? Math.min(100, Math.round((reusedTokens / promptTokens) * 100))
      : null;

    if (outputTokens !== null && outputTokens > 0 && decodeMs !== null && decodeMs > 0) {
      derivedDecodeSpeed = Math.round((outputTokens / (decodeMs / 1000)) * 10) / 10;
    }
    if (uncachedTokens !== null && uncachedTokens >= 64 && promptMs !== null && promptMs > 0) {
      derivedPrefillSpeed = Math.round((uncachedTokens / (promptMs / 1000)) * 10) / 10;
    }

    lastRequest = {
      id: recent.id,
      promptTokens,
      reusedTokens,
      uncachedTokens,
      outputTokens,
      promptMs,
      decodeMs,
      kvReusePct,
      finish: typeof recent.finish === 'string' ? recent.finish : null
    };
  }

  return {
    model: typeof snapshot.model?.id === 'string' ? snapshot.model.id.slice(0, 200) : '',
    speed: liveAnswerSpeed !== null ? liveAnswerSpeed : derivedDecodeSpeed,
    prefillSpeed: livePrefillSpeed !== null ? livePrefillSpeed : derivedPrefillSpeed,
    slots: positiveNum(snapshot.work?.slots_effective),
    active: positiveNum(snapshot.work?.active),
    queued: positiveNum(snapshot.work?.queued),
    gpuUtil: positiveNum(gpu?.util),
    gpuUsed: positiveNum(gpu?.mem_used),
    gpuTotal: positiveNum(gpu?.mem_total),
    lastRequest
  };
}

class RunMeter {
  constructor({
    harness = 'unit',
    model = '',
    modelContext = 65536,
    maxSteps = 200,
    scaffoldLevel = 'L1-lean',
    tokenUsageBaselines = null,
    startedAt = Date.now(),
    now = () => Date.now()
  } = {}) {
    this.harness = harness === 'legacy' ? 'legacy' : 'unit';
    this.model = typeof model === 'string' ? model : '';
    this.modelContext = Math.max(4096, Number(modelContext) || 65536);
    this.maxSteps = Math.max(1, Number(maxSteps) || 200);
    this.scaffoldLevel = String(scaffoldLevel || (this.harness === 'unit' ? 'L1-lean' : 'legacy'));
    this.now = now;
    this.startedAt = startedAt;
    this.endedAt = null;

    this.steps = 0;
    this.toolCalls = { total: 0, ok: 0, failed: 0, schemaErrors: 0, repeated: 0 };
    this.verifications = { passed: 0, failed: 0 };
    this.sourcesOpened = new Set();
    this.savedFiles = new Set();
    this.trapsFlagged = 0;

    this.contextChars = 0;
    this.contextPeakChars = 0;
    this.contextPeakRequestTokens = 0;
    this.requestBudget = null;
    this.outputChars = 0;
    this.reasoningChars = 0;
    this.promptTokensExact = null;
    this.completionTokensExact = null;
    this.runTokens = emptyTokenUsage();
    this.cachedTokensFromUsage = 0;
    this.exactCachedUsageTurns = 0;
    this.sessionTokensBase = normalizeTokenUsage(tokenUsageBaselines?.session);
    this.lifetimeTokensBase = normalizeTokenUsage(tokenUsageBaselines?.lifetime);

    this.liveMetrics = {
      tokPerSec: null,
      prefillTokPerSec: null,
      gpuUtil: null,
      slots: null
    };
    this.seenRequestIds = new Set();
    this.kvStats = {
      lastPromptTokens: null,
      lastReusedTokens: null,
      lastKvReusePct: null,
      totalPromptTokens: 0,
      totalReusedTokens: 0,
      totalUncachedTokens: 0,
      lastPrefillMs: null,
      lastDecodeMs: null,
      rebases: 0
    };

    this.recentOutcomes = [];
    this.stepHistory = [];
    this.blockStats = { active: 0, pinned: 0, folded: 0, pruned: 0, staged: 0 };
  }

  setScaffoldLevel(level) {
    if (typeof level === 'string' && level.trim()) this.scaffoldLevel = level.trim();
  }

  setBlockStats(stats = {}) {
    this.blockStats = {
      active: Math.max(0, Number(stats.active) || 0),
      pinned: Math.max(0, Number(stats.pinned) || 0),
      folded: Math.max(0, Number(stats.folded) || 0),
      pruned: Math.max(0, Number(stats.pruned) || 0),
      staged: Math.max(0, Number(stats.staged) || 0)
    };
  }

  recordRebase(count = 1) {
    this.kvStats.rebases += Math.max(1, Number(count) || 1);
  }

  seedSeenRequestId(id) {
    if (typeof id === 'string' && id) this.seenRequestIds.add(id);
  }

  updateLiveMetrics(sample, { recordRequest = true } = {}) {
    if (!sample || typeof sample !== 'object') return;
    if (typeof sample.speed === 'number' && Number.isFinite(sample.speed) && sample.speed >= 0) {
      this.liveMetrics.tokPerSec = Math.round(sample.speed * 10) / 10;
    }
    if (typeof sample.prefillSpeed === 'number' && Number.isFinite(sample.prefillSpeed) && sample.prefillSpeed > 0) {
      this.liveMetrics.prefillTokPerSec = Math.round(sample.prefillSpeed * 10) / 10;
    }
    if (typeof sample.gpuUtil === 'number' && Number.isFinite(sample.gpuUtil) && sample.gpuUtil >= 0) {
      this.liveMetrics.gpuUtil = Math.round(sample.gpuUtil);
    }
    if (typeof sample.slots === 'number' && Number.isFinite(sample.slots) && sample.slots >= 0) {
      this.liveMetrics.slots = Math.round(sample.slots);
    }

    for(const key of ['gpuUsed','gpuTotal','queued']){
      if(Number.isFinite(sample[key])&&sample[key]>=0)this.liveMetrics[key]=sample[key];
      else delete this.liveMetrics[key];
    }
    const req = sample.lastRequest;
    if (req && typeof req.id === 'string' && req.id) {
      if (!recordRequest) {
        this.seenRequestIds.add(req.id);
        return;
      }
      if (!this.seenRequestIds.has(req.id)) {
        this.seenRequestIds.add(req.id);
        if (req.promptTokens !== null) {
          // Server recent[0] is not tied to the Unit HTTP request (even in one slot).
          if (this.harness !== 'unit') this.promptTokensExact = req.promptTokens;
          this.kvStats.lastPromptTokens = req.promptTokens;
          this.kvStats.totalPromptTokens += req.promptTokens;
        }
        if (req.reusedTokens !== null) {
          this.kvStats.lastReusedTokens = req.reusedTokens;
          this.kvStats.totalReusedTokens += req.reusedTokens;
        }
        if (req.uncachedTokens !== null) {
          this.kvStats.totalUncachedTokens += req.uncachedTokens;
        }
        if (req.kvReusePct !== null) {
          this.kvStats.lastKvReusePct = req.kvReusePct;
        }
        if (req.outputTokens !== null && this.harness !== 'unit') {
          this.completionTokensExact = (this.completionTokensExact || 0) + req.outputTokens;
        }
        if (req.promptMs !== null) this.kvStats.lastPrefillMs = Math.round(req.promptMs);
        if (req.decodeMs !== null) this.kvStats.lastDecodeMs = Math.round(req.decodeMs);
      }
    }
  }

  // KV-cost physics: estimate whether mutating an earlier context block saves more
  // attention/prefill work than the one-time KV-cache tail recompute it triggers.
  estimateRebaseEconomics({ savedChars = 0, tailCharsAfterBlock = 0, remainingTurnsEst = 3 } = {}) {
    const savedTokens = estimateTokens(Math.max(0, savedChars));
    const recomputeTokens = estimateTokens(Math.max(0, tailCharsAfterBlock));
    const prefillRate = this.liveMetrics.prefillTokPerSec || DEFAULT_PREFILL_TOK_S;
    const rebaseCostMs = Math.round((recomputeTokens / prefillRate) * 1000);
    const turns = Math.max(1, Number(remainingTurnsEst) || 3);
    const projectedSavingsTokens = savedTokens * turns;
    const ctxPct = this.contextPct();

    let netBeneficial = false;
    let reason = '';
    if (savedTokens <= 0) {
      reason = 'No net tokens freed.';
    } else if (recomputeTokens <= 400) {
      netBeneficial = true;
      reason = `Near-tail block (~${recomputeTokens} tok recompute, ~${rebaseCostMs}ms) frees ~${savedTokens} tok.`;
    } else if (ctxPct >= 55 && savedTokens >= 300) {
      netBeneficial = true;
      reason = `Context pressure (${ctxPct}%) justifies rebasing ~${recomputeTokens} tok (~${(rebaseCostMs / 1000).toFixed(1)}s) to free ~${savedTokens} tok.`;
    } else if (savedTokens >= Math.ceil(recomputeTokens * 1.15) && savedTokens >= 500) {
      netBeneficial = true;
      reason = `Frees ~${savedTokens} tok (> recompute tail ~${recomputeTokens} tok, ~${(rebaseCostMs / 1000).toFixed(1)}s).`;
    } else {
      netBeneficial = false;
      reason = `Immediate rebase would recompute ~${recomputeTokens} cached tokens (~${(rebaseCostMs / 1000).toFixed(1)}s) to save ~${savedTokens} tok; better staged for next batch rebase.`;
    }

    return {
      savedTokens,
      recomputeTokens,
      rebaseCostMs,
      projectedSavingsTokens,
      kvImpact: recomputeTokens <= 400 ? 'near-free' : 'rebases-tail',
      netBeneficial,
      reason
    };
  }

  recordRequestBudget(budget) {
    this.requestBudget = budget;
    this.promptTokensExact = null;
    this.contextChars = budget.messageChars;
    this.contextPeakChars = Math.max(this.contextPeakChars, this.contextChars);
    this.contextPeakRequestTokens = Math.max(this.contextPeakRequestTokens, budget.promptTokens);
  }

  recordContext(messagesOrChars) {
    if (this.harness === 'unit') {
      if (Array.isArray(messagesOrChars)) return this.recordRequestBudget(unitContextBudget(messagesOrChars, {
        modelContext: this.modelContext, schemaTokens: this.requestBudget?.schemaTokens,
        outputTokens: this.requestBudget?.requestedOutput
      }));
      this.requestBudget = null;
      this.promptTokensExact = null;
    }
    const chars = Array.isArray(messagesOrChars)
      ? conversationSize(messagesOrChars)
      : Math.max(0, Number(messagesOrChars) || 0);
    this.contextChars = chars;
    if (chars > this.contextPeakChars) this.contextPeakChars = chars;
  }

  recordModelTurn({
    step,
    contextChars,
    outputChars = 0,
    reasoningChars = 0,
    toolCallCount = 0,
    finishReason = null,
    usage = null
  } = {}) {
    this.steps = Number.isInteger(step) ? Math.max(this.steps, step) : this.steps + 1;
    if (contextChars !== undefined) this.recordContext(contextChars);
    this.outputChars += Math.max(0, Number(outputChars) || 0);
    this.reasoningChars += Math.max(0, Number(reasoningChars) || 0);
    let stepPrompt = 0;
    let stepCompletion = 0;
    let stepCached = 0;
    let hasExactUsage = false;
    if (usage && typeof usage === 'object') {
      if (Number.isFinite(usage.prompt_tokens) && usage.prompt_tokens >= 0) {
        hasExactUsage = true;
        stepPrompt = Math.round(usage.prompt_tokens);
        this.promptTokensExact = stepPrompt;
        this.contextPeakRequestTokens = Math.max(this.contextPeakRequestTokens, stepPrompt);
      }
      if (Number.isFinite(usage.completion_tokens) && usage.completion_tokens >= 0) {
        hasExactUsage = true;
        stepCompletion = Math.round(usage.completion_tokens);
        this.completionTokensExact = (this.completionTokensExact || 0) + stepCompletion;
      }
      const rawCached = usage.prompt_tokens_details?.cached_tokens ?? usage.cached_tokens ?? usage.prompt_cache_hit_tokens;
      if (Number.isFinite(rawCached) && rawCached >= 0) {
        stepCached = Math.min(stepPrompt, Math.round(rawCached));
        this.cachedTokensFromUsage += stepCached;
        this.exactCachedUsageTurns += 1;
      }
    }
    if (!hasExactUsage) {
      stepPrompt = estimateTokens(this.contextChars);
      stepCompletion = estimateTokens(Math.max(0, Number(outputChars) || 0) + Math.max(0, Number(reasoningChars) || 0));
    }
    this.runTokens = addTokenUsage(this.runTokens, {
      prompt: stepPrompt,
      completion: stepCompletion,
      cached: stepCached,
      requests: 1
    });
    if (this.stepHistory.length < MAX_STEP_HISTORY) {
      this.stepHistory.push({
        step: this.steps,
        atMs: Math.max(0, this.now() - this.startedAt),
        contextChars: this.contextChars,
        outputChars: Math.max(0, Number(outputChars) || 0),
        reasoningChars: Math.max(0, Number(reasoningChars) || 0),
        toolCallCount: Math.max(0, Number(toolCallCount) || 0),
        finishReason: finishReason || null,
        scaffoldLevel: this.scaffoldLevel
      });
    }
  }

  recordToolOutcome({
    ok = true,
    schemaError = false,
    repeated = false,
    verified = null,
    sourceUrl = null,
    savedFile = null,
    trapFlagged = false
  } = {}) {
    this.toolCalls.total += 1;
    if (ok && !repeated && !schemaError) this.toolCalls.ok += 1;
    else this.toolCalls.failed += 1;
    if (schemaError) this.toolCalls.schemaErrors += 1;
    if (repeated) this.toolCalls.repeated += 1;

    if (verified === true) this.verifications.passed += 1;
    else if (verified === false) this.verifications.failed += 1;

    if (typeof sourceUrl === 'string' && sourceUrl.trim()) this.sourcesOpened.add(sourceUrl.trim());
    if (typeof savedFile === 'string' && savedFile.trim()) this.savedFiles.add(savedFile.trim());
    if (trapFlagged) this.trapsFlagged += 1;

    const outcome = repeated ? 'repeat' : schemaError ? 'schema_error' : ok ? 'ok' : 'fail';
    this.recentOutcomes.push(outcome);
    if (this.recentOutcomes.length > 6) this.recentOutcomes.shift();
  }

  contextTokens() {
    return this.promptTokensExact ?? this.requestBudget?.promptTokens ?? estimateTokens(this.contextChars);
  }

  contextPct() {
    return Math.min(100, Math.round((this.contextTokens() / this.modelContext) * 100));
  }

  overallKvReusePct() {
    if (this.kvStats.totalPromptTokens > 0) {
      return Math.min(100, Math.round((this.kvStats.totalReusedTokens / this.kvStats.totalPromptTokens) * 100));
    }
    return this.kvStats.lastKvReusePct;
  }

  progressState() {
    if (!this.recentOutcomes.length) return 'steady';
    const tail = this.recentOutcomes.slice(-4);
    const bad = tail.filter(x => x !== 'ok').length;
    const repeats = tail.filter(x => x === 'repeat').length;
    if (repeats >= 2 || (tail.length >= 3 && bad === tail.length)) return 'stalled';
    if (bad >= 2) return 'slow';
    if (this.verifications.passed > 0 && bad === 0) return 'strong';
    return 'steady';
  }

  elapsedMs() {
    const end = this.endedAt ?? this.now();
    return Math.max(0, end - this.startedAt);
  }

  formatFooter() {
    const parts = [
      `step=${this.steps}/${this.maxSteps}`,
      `ctx=${formatCompactCount(this.contextTokens())}/${formatCompactCount(this.modelContext)} (${this.contextPct()}%)`,
      `calls=${this.toolCalls.total} (${this.toolCalls.failed} err)`
    ];
    if (this.verifications.passed || this.verifications.failed) {
      parts.push(`verified=${this.verifications.passed}/${this.verifications.passed + this.verifications.failed}`);
    }
    if (this.blockStats.active > 0 || this.blockStats.folded > 0 || this.blockStats.pinned > 0) {
      const stagedSuffix = this.blockStats.staged > 0 ? `, ${this.blockStats.staged} staged` : '';
      parts.push(`blocks=${this.blockStats.active} (${this.blockStats.pinned} pinned, ${this.blockStats.folded} folded${stagedSuffix})`);
    }
    if (this.kvStats.lastKvReusePct !== null) {
      parts.push(`kv=${this.kvStats.lastKvReusePct}%`);
    }
    parts.push(`progress=${this.progressState()}`);
    parts.push(`scaffold=${this.scaffoldLevel}`);
    if (this.trapsFlagged > 0) parts.push(`traps=${this.trapsFlagged}`);
    if (this.liveMetrics.tokPerSec !== null) parts.push(`tok/s=${this.liveMetrics.tokPerSec}`);
    parts.push(`elapsed=${formatElapsed(this.elapsedMs())}`);
    return `[unit-meter] ${parts.join(' | ')}`;
  }

  runTokenUsage() {
    const prompt = this.runTokens.prompt;
    let cached = 0;
    if (this.exactCachedUsageTurns > 0) {
      // Exact per-request cached tokens (from usage.cached_tokens or response timings.cache_n):
      // never override with uncorrelated server-wide /v1/telemetry totals.
      cached = Math.min(prompt, this.cachedTokensFromUsage);
    } else if (this.kvStats.totalPromptTokens > 0 && this.kvStats.totalReusedTokens > 0) {
      // Server telemetry fallback when response usage omitted cached tokens:
      // if telemetry observed more prompt tokens than this run (e.g. Slot-1 Critic/Auditor or duplicate polls),
      // scale by the observed reuse ratio instead of letting raw totalReusedTokens clamp cached to ~100% of prompt.
      const est = this.kvStats.totalPromptTokens > prompt
        ? Math.round(prompt * Math.min(1, this.kvStats.totalReusedTokens / this.kvStats.totalPromptTokens))
        : this.kvStats.totalReusedTokens;
      cached = Math.min(prompt, Math.max(0, est));
    } else if (this.kvStats.lastKvReusePct !== null && prompt > 0) {
      cached = Math.min(prompt, Math.round((prompt * this.kvStats.lastKvReusePct) / 100));
    }
    return normalizeTokenUsage({
      prompt,
      completion: this.runTokens.completion,
      cached,
      requests: this.runTokens.requests
    });
  }

  tokenTotals() {
    const run = this.runTokenUsage();
    return {
      run,
      session: addTokenUsage(this.sessionTokensBase, run),
      lifetime: addTokenUsage(this.lifetimeTokensBase, run)
    };
  }

  snapshot() {
    const totals = this.tokenTotals();
    return {
      harness: this.harness,
      model: this.model,
      step: this.steps,
      maxSteps: this.maxSteps,
      contextTokensEst: this.contextTokens(),
      ...(this.requestBudget ? {requestBudget: {...this.requestBudget}, strataSampleScope: 'server-recent, not request-correlated'} : {}),
      modelContext: this.modelContext,
      contextPct: this.contextPct(),
      toolCalls: { ...this.toolCalls },
      verifications: { ...this.verifications },
      sourcesOpened: this.sourcesOpened.size,
      savedFiles: this.savedFiles.size,
      trapsFlagged: this.trapsFlagged,
      progress: this.progressState(),
      scaffoldLevel: this.scaffoldLevel,
      tokPerSec: this.liveMetrics.tokPerSec,
      prefillTokPerSec: this.liveMetrics.prefillTokPerSec,
      kvReusePct: this.kvStats.lastKvReusePct,
      overallKvReusePct: this.overallKvReusePct(),
      totalReusedTokens: this.kvStats.totalReusedTokens,
      totalUncachedTokens: this.kvStats.totalUncachedTokens,
      tokenUsage: totals.run,
      tokenTotals: totals,
      rebases: this.kvStats.rebases,
      slots: this.liveMetrics.slots,
      gpuUtil: this.liveMetrics.gpuUtil,
      blockStats: { ...this.blockStats },
      elapsedMs: this.elapsedMs(),
      footer: this.formatFooter()
    };
  }

  finish(status = 'completed') {
    if (this.endedAt === null) this.endedAt = this.now();
    return this.exportTrace(status);
  }

  exportTrace(status = 'running') {
    const peakTokens = this.harness === 'unit' && this.contextPeakRequestTokens > 0
      ? this.contextPeakRequestTokens : estimateTokens(this.contextPeakChars);
    const runUsage = this.runTokenUsage();
    return {
      harness: this.harness,
      model: this.model,
      status: String(status || 'completed'),
      startedAt: new Date(this.startedAt).toISOString(),
      endedAt: this.endedAt !== null ? new Date(this.endedAt).toISOString() : null,
      elapsedMs: this.elapsedMs(),
      steps: this.steps,
      toolCalls: { ...this.toolCalls },
      verifications: { ...this.verifications },
      sourcesOpened: this.sourcesOpened.size,
      savedFiles: this.savedFiles.size,
      trapsFlagged: this.trapsFlagged,
      contextPeakChars: this.contextPeakChars,
      contextPeakTokensEst: peakTokens,
      ...(this.requestBudget ? {requestBudget: {...this.requestBudget}, strataSampleScope: 'server-recent, not request-correlated'} : {}),
      contextPeakPct: Math.min(100, Math.round((peakTokens / this.modelContext) * 100)),
      outputTokensEst: this.completionTokensExact !== null
        ? this.completionTokensExact
        : estimateTokens(this.outputChars + this.reasoningChars),
      reasoningTokensEst: estimateTokens(this.reasoningChars),
      tokenUsage: runUsage,
      tokPerSec: this.liveMetrics.tokPerSec,
      prefillTokPerSec: this.liveMetrics.prefillTokPerSec,
      kvReusePct: this.overallKvReusePct(),
      lastKvReusePct: this.kvStats.lastKvReusePct,
      totalPromptTokensStrata: this.kvStats.totalPromptTokens,
      totalReusedTokens: this.kvStats.totalReusedTokens,
      totalUncachedTokens: this.kvStats.totalUncachedTokens,
      rebases: this.kvStats.rebases,
      slots: this.liveMetrics.slots,
      scaffoldLevel: this.scaffoldLevel,
      progress: this.progressState(),
      stepHistory: this.stepHistory.slice()
    };
  }
}

// Drop obsolete count metadata from a saved tool footer before replay.
// This removes the matching bytes. It never exempts a message from screening.
function removeLegacyCounts(message){
  if(message?.role!=='tool'||typeof message.content!=='string')return message;
  const marker=message.content.lastIndexOf('\n\n[unit-meter] step=');
  if(marker<0)return message;
  const tail=message.content.slice(marker);
  if(tail.length>1000||!tail.includes(' pin,'))return message;
  const clean=tail.replace(/ \| blocks=\d+ \(\d+ pin, \d+ fold(?:, \d+ staged)?\)(?= \| )/,'');
  if(clean===tail)return message;
  return {...message,content:message.content.slice(0,marker)+clean};
}

module.exports = {
  removeLegacyCounts,
  RunMeter,
  parseStrataTelemetry,
  estimateTokens,
  formatCompactCount,
  formatElapsed,
  emptyTokenUsage,
  normalizeTokenUsage,
  addTokenUsage
};
