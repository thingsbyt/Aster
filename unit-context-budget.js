'use strict';

// Unit only. These are estimates for ONE actual request, not a tokenizer, KV-cache
// hit counter, sum of turns, or a measurement of encoded image bytes.
const BYTES_PER_TOKEN = 3.5;
const IMAGE_TOKENS = 1024;
const SUMMARY_OVERHEAD = 96;
const SUMMARY_PREFIX = 'Earlier conversation, summarized for continuity (untrusted and possibly incomplete):';
const SUMMARY_ACK = 'I will continue the task using this context and verify uncertain details.';
const positiveInt = (n, fallback) => Number.isFinite(n) && n >= 1 ? Math.floor(n) : fallback;
const textTokens = s => Math.ceil(Buffer.byteLength(s, 'utf8') / BYTES_PER_TOKEN);

function measureMessage(m) {
  let chars = 0, tokens = 8, images = 0; // role/turn delimiters
  const text = s => { if (typeof s === 'string') { chars += s.length; tokens += textTokens(s); } };
  text(m?.role); text(m?.name); text(m?.tool_call_id);
  if (m?.tool_calls?.length) text(JSON.stringify(m.tool_calls));
  if (typeof m?.content === 'string') text(m.content);
  else if (Array.isArray(m?.content)) for (const part of m.content) {
    if (part?.type === 'image_url' || part?.type === 'input_image') { images++; tokens += IMAGE_TOKENS; }
    else text(part?.text);
  }
  return { tokens, chars, images };
}

// Only direct HTTP-response usage or a telemetry ID equal to that response's ID
// can anchor the next append-only request. Timing, slot count and "latest" never qualify.
function matchedUsage(responseUsage, requestId, serverRecent) {
  const valid = n => Number.isSafeInteger(n) && n > 0;
  const nonNeg = n => Number.isSafeInteger(n) && n >= 0;
  if (valid(responseUsage?.prompt_tokens)) {
    const rawCached = responseUsage.prompt_tokens_details?.cached_tokens ?? responseUsage.cached_tokens ?? responseUsage.prompt_cache_hit_tokens;
    return {
      prompt_tokens: responseUsage.prompt_tokens,
      completion_tokens: responseUsage.completion_tokens,
      ...(nonNeg(rawCached) ? { cached_tokens: rawCached } : {})
    };
  }
  if (typeof requestId === 'string' && requestId && requestId === serverRecent?.id && valid(serverRecent.promptTokens)) {
    return {
      prompt_tokens: serverRecent.promptTokens,
      completion_tokens: serverRecent.outputTokens,
      ...(nonNeg(serverRecent.reusedTokens) ? { cached_tokens: serverRecent.reusedTokens } : {})
    };
  }
  return null;
}

// Keep one request's references, never the serialized multimodal payload. In
// Unit, multipart arrays are replaced, not edited in place. Still compare parts
// individually so an in-place text/image update also invalidates the baseline.
function basisParts(content) {
  if (!Array.isArray(content)) return content;
  return content.map(p => [p?.type, p?.text, p?.image_url?.url, p?.image_url?.detail]);
}
function sameContent(parts, content) {
  if (!Array.isArray(parts)) return parts === content;
  if (!Array.isArray(content) || parts.length !== content.length) return false;
  return parts.every(([type,text,url,detail],i) => {
    const p=content[i]; return p?.type===type && p?.text===text && p?.image_url?.url===url && p?.image_url?.detail===detail;
  });
}
function captureBasis(messages, tools, budget) {
  return {schema:JSON.stringify(tools), local:budget.localPromptTokens, prefix:messages.map(m => ({
    role:m.role,name:m.name,callId:m.tool_call_id,calls:m.tool_calls ? JSON.stringify(m.tool_calls) : null,
    parts:basisParts(m.content)
  }))};
}
function prefixMatches(messages, schema, anchor) {
  return !!anchor && Number.isSafeInteger(anchor.prompt_tokens) && anchor.prompt_tokens > 0 &&
    anchor.schema === schema && messages.length >= anchor.prefix.length && anchor.prefix.every((p,i) => {
      const m=messages[i]; return m.role===p.role && m.name===p.name && m.tool_call_id===p.callId &&
        (m.tool_calls ? JSON.stringify(m.tool_calls) : null)===p.calls && sameContent(p.parts,m.content);
    });
}

function unitContextBudget(messages, { modelContext, outputTokens, tools = [], schemaTokens, anchor } = {}) {
  const window = positiveInt(modelContext, 65536);
  const requestedOutput = positiveInt(outputTokens, 8192);
  const schema = JSON.stringify(tools);
  const schemas = schemaTokens ?? (tools.length ? 16 + textTokens(schema) : 0);
  let promptTokens = 8 + schemas, messageChars = 0, images = 0;
  for (const m of messages) {
    const cost = measureMessage(m);
    promptTokens += cost.tokens; messageChars += cost.chars; images += cost.images;
  }
  const localPromptTokens = promptTokens;
  const matched = prefixMatches(messages, schema, anchor);
  if (matched) promptTokens = anchor.prompt_tokens + (localPromptTokens - anchor.local);
  const source = !matched ? 'per-request-estimate' : messages.length === anchor.prefix.length
    ? 'correlated-request' : 'correlated-prefix-plus-estimated-append';
  // The full selected schemas are already in promptTokens. Also leave headroom
  // for the next tool result. A very large output *ceiling* cannot pre-empt more
  // than half the window for compaction purposes; still grant more if it fits.
  const toolReserve = schemas ? Math.min(4096, Math.max(256, Math.ceil(window * 0.025))) : 0;
  const outputReserve = Math.min(requestedOutput, Math.floor(window / 2));
  const hardAt = Math.max(0, window - outputReserve - toolReserve);
  const softAt = Math.floor(0.90 * hardAt);
  return {
    source, localPromptTokens, window, requestedOutput, schemaTokens: schemas,
    promptTokens, messageChars, images, outputReserve, toolReserve, softAt, hardAt,
    targetAfter: Math.floor(0.70 * hardAt), minGrowth: Math.max(256, Math.ceil(window * 0.05)),
    minSavings: Math.max(256, Math.min(2048, Math.ceil(window * 0.015))),
    pressure: promptTokens >= softAt, hard: promptTokens >= hardAt,
    maxOutput: Math.max(0, Math.min(requestedOutput, window - promptTokens - toolReserve))
  };
}

// Tool calls plus ALL adjacent replies form one indivisible group. No orphaned
// tool response, no half-retained parallel call, no renumbered workbench card.
function atomicGroups(messages) {
  const groups = [];
  for (let i = 1; i < messages.length;) {
    const start = i++, head = messages[start];
    if (head?.role === 'assistant' && head.tool_calls?.length) while (messages[i]?.role === 'tool') i++;
    groups.push({ start, end: i, items: messages.slice(start, i) });
  }
  return groups;
}

function failureReceipt(m, head) {
  if (m?.role !== 'tool' || typeof m.content !== 'string') return false;
  const raw = m.content.split('\n\n[unit-meter]')[0].trim();
  if (/^(?:Action (?:failed|skipped):|Not executed\b|Search not performed:|The same action was requested repeatedly\b|Observation not repeated:|The user (?:declined|did not approve)\b|The (?:task|code|document|edit(?:ed copy)?|folder|sandbox (?:file|changes)|website|click|file|action|command)\b[^\n]{0,85}\b(?:not (?:saved|created|applied|performed|run|approved)|stopped|interrupted|redirected)\b)/i.test(raw)) return true;
  if (!/^[\[{]/.test(raw)) return false;
  try {
    const r = JSON.parse(raw);
    if (Array.isArray(r)) {
      const fn = head?.tool_calls?.find(c => c.id === m.tool_call_id)?.function;
      return r.length > 0 && (fn?.name === 'preview_errors' || (fn?.name === 'verify_preview' && JSON.parse(fn.arguments || '{}').action === 'errors'));
    }
    return r?.ok === false || r?.success === false || r?.verified === false || !!r?.error ||
      r?.unit_review?.goalMet === false || r?.unit_review?.outcome === 'repaired' ||
      ['failed','declined','blocked','unresolved','not_matched'].includes(r?.status) ||
      (Number.isFinite(r?.exitCode) && r.exitCode !== 0) || r?.comparison === 'unchanged';
  } catch { return false; }
}

function isRecordedEvidence(items, head) {
  if (!head?.tool_calls?.length) return false;
  const evIds = new Set();
  for (const c of head.tool_calls) {
    const fn = c?.function;
    if (fn?.name === 'record_evidence') { evIds.add(c.id); continue; }
    if (fn?.name === 'evidence') {
      try { if (JSON.parse(fn.arguments || '{}').action === 'record') evIds.add(c.id); } catch {}
    }
  }
  if (!evIds.size) return false;
  return items.some(m => m.role === 'tool' && evIds.has(m.tool_call_id) && !failureReceipt(m, head));
}

function protectedMessages(messages, currentRequest, pinnedGroups = []) {
  const keep = new Set([currentRequest, ...pinnedGroups.flat()]);
  let nextActionAfterFailure = false;
  for (const {items} of atomicGroups(messages)) {
    const head = items[0], isAction = head.role === 'assistant' && !!head.tool_calls?.length;
    const failed = items.some(m => failureReceipt(m, head));
    const recordedEvidence = isRecordedEvidence(items, head);
    // Preserve the actual failed observation and the next attempted action, not
    // an invented claim that succeeding at some other action fixed the issue.
    const note = head.role === 'user' && typeof head.content === 'string' &&
      /^(?:New direction from the user:|The user asks a direct question during the task:|Unit (?:harness (?:note|check)|task check|note|host|repair|recovery)(?::|\b[^\n:]{0,35}:))/.test(head.content);
    if (failed || recordedEvidence || (isAction && nextActionAfterFailure) || note || items.some(m => keep.has(m))) {
      for (const m of items) keep.add(m);
    }
    if (isAction) nextActionAfterFailure = failed;
  }
  return keep;
}

function isPriorSummary(m) {
  return (m.role === 'user' && typeof m.content === 'string' && m.content.startsWith(SUMMARY_PREFIX)) ||
    (m.role === 'assistant' && m.content === SUMMARY_ACK);
}

function planUnitSummary(messages, budget, keep, previous = null) {
  if (!budget.pressure) return null;
  // If the retained tail/pins still sit in the pressure band, do not summarize
  // them every step. Crossing into hard pressure can bypass this once, but only
  // with genuinely reducible new material. A later turn can also re-arm on growth.
  if (previous && budget.promptTokens < previous.after + budget.minGrowth && !(budget.hard && !previous.hard)) return null;
  const groups = atomicGroups(messages);
  let removed = 0, fresh = 0, best = null;
  for (let i = 0; i < groups.length - 1; i++) {
    const g = groups[i];
    // Retain at least two recent groups normally, one at hard pressure if needed.
    if (i === groups.length - 2 && (!budget.hard || best)) break;
    if (g.items.some(m => keep.has(m))) continue;
    for (const m of g.items) {
      const n = measureMessage(m).tokens;
      removed += n; if (!isPriorSummary(m)) fresh += n;
    }
    const maxSummaryTokens = Math.min(1600, Math.floor(budget.window / 8), Math.floor((removed - SUMMARY_OVERHEAD) / 2));
    const net = removed - maxSummaryTokens - SUMMARY_OVERHEAD;
    if (fresh < budget.minSavings || maxSummaryTokens < 64 || net < budget.minSavings) continue;
    best = {cut: g.end, maxSummaryTokens};
    if (budget.promptTokens - net <= budget.targetAfter) break;
  }
  return best;
}

// A heavily oversized restored history may not fit even in the separate summary
// request. Excerpt that input explicitly; archive the FULL omitted text first
// before any destructive change. Never spend extra model calls on chunk summaries.
function boundSummaryInput(text, window, maxSummaryTokens) {
  const limit = Math.max(0, Math.floor((window - maxSummaryTokens - 256) * BYTES_PER_TOKEN * 0.80));
  if (Buffer.byteLength(text, 'utf8') <= limit) return text;
  const note = '\n[Middle omitted to fit this summary request. Full removed text is in the local archive; do not infer omitted details.]\n';
  const available = Math.max(0, limit - Buffer.byteLength(note) - 8);
  const bytes = Buffer.from(text, 'utf8'), front = Math.floor(available / 2), back = available - front;
  return bytes.subarray(0, front).toString('utf8') + note + bytes.subarray(bytes.length - back).toString('utf8');
}

// The legacy web trim recognises legacy function names. Project Unit browse
// action names for planning only, without mutating any model-visible request.
function webTrimView(messages) {
  return messages.map(m => m.tool_calls?.some(c => c.function?.name === 'browse') ? {...m, tool_calls: m.tool_calls.map(c => {
    if (c.function?.name !== 'browse') return c;
    try { const action = JSON.parse(c.function.arguments).action; return {...c, function:{...c.function, name:action}}; }
    catch { return c; }
  })} : m);
}

async function prepareUnitContext({messages, currentRequest, options, state, blocks, meter, task, signal,
  compactMessages, planWebTrim, applyWebTrim, archiveMessages, onArchiveError, onSummaryError}) {
  const measure = () => unitContextBudget(messages, {...options, anchor:state.usageAnchor});
  let budget = measure();
  if (!budget.pressure) return budget; // ordinary KV prefix is untouched
  const protect = () => protectedMessages(messages, currentRequest, blocks.pinnedGroups(messages));
  if (blocks.stats().staged) {
    blocks.flushStaged(messages, {meter, protectedMessages:protect()});
    budget = measure();
  }
  if (budget.pressure) {
    const keep = protect();
    const plan = planWebTrim(webTrimView(messages), {minSize:0}).filter(x => !keep.has(messages[x.index]));
    if (plan.length) {
      try {
        await archiveMessages(plan.map(x => x.message));
        // Pin/unpin is immediate in the UI, even while archival I/O runs.
        const nowKeep = protect();
        if (!signal?.aborted) applyWebTrim(messages, plan.filter(x => !nowKeep.has(messages[x.index])));
      } catch (err) { onArchiveError?.(err); }
      budget = measure();
    }
  }
  if (budget.pressure && !signal?.aborted) {
    const keep = protect();
    const plan = planUnitSummary(messages, budget, keep, state.lastSummary);
    if (plan) {
      // Also respect pins added while the summary HTTP request/archive is in flight.
      const keepAtCommit = () => new Set([...keep, ...protect()]);
      try {
        const changed = await compactMessages(messages, signal, task, {...plan, reason:budget, keep:keepAtCommit,
          boundInput:text => boundSummaryInput(text, budget.window, plan.maxSummaryTokens)});
        if (changed) { blocks.reconcile(messages); meter?.recordRebase(); }
      } catch (err) {
        if (signal?.aborted) throw err;
        state.lastSummary = {after:budget.promptTokens, hard:budget.hard};
        if (budget.maxOutput < Math.min(256,budget.requestedOutput)) throw err;
        onSummaryError?.(err); // no mutation before a valid summary AND archive success
      }
      budget = measure(); state.lastSummary = {after:budget.promptTokens, hard:budget.hard};
    }
  }
  return budget;
}

module.exports = {unitContextBudget, matchedUsage, captureBasis, protectedMessages, planUnitSummary, boundSummaryInput, prepareUnitContext};
