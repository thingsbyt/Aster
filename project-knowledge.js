const { containsSecret } = require('./unit-library');

const MAX_VERIFIED_FACTS = 16;
const MAX_DEAD_ENDS = 16;
const MAX_FACT_METRICS = 6;

const GENERIC_METRIC_LABELS = new Set([
  'a', 'b', 'c', 'd', 'e', 'f', 'i', 'j', 'k', 'm', 'n', 'p', 'q', 'r', 's', 't', 'u', 'v', 'w', 'x', 'y', 'z',
  'in', 'on', 'of', 'to', 'at', 'by', 'is', 'no', 'ok', 'or', 'as', 'it', 'id', 'up', 'if', 'so', 'an', 'be', 'do',
  'v1', 'v2', 'v3', 'step', 'line', 'date', 'year', 'time', 'port', 'code', 'item', 'note', 'file', 'test', 'run',
  'name', 'text', 'type', 'mode', 'part', 'page', 'row', 'col', 'sec', 'min', 'max', 'num', 'val', 'result',
  'value', 'answer', 'status', 'version', 'true', 'false', 'none', 'null', 'nan', 'inf', 'error', 'errors', 'count', 'total'
]);

const SKIP_DEAD_END_TOOLS = new Set([
  'read_project', 'update_project', 'set_plan',
  'list_evidence', 'search_evidence', 'list_sources',
  'sandbox_list', 'draft_list', 'list_tabs', 'library_search',
  'read_page', 'view_page', 'scroll_page'
]);

const INTERACTIVE_CONTROL_TOOLS = new Set(['click_control', 'fill_field', 'type_field', 'select_option']);

const ENV_LIMIT_RE = /blocked by sites policy|recaptcha|verification wall|blocked external network|not permitted|outside task scope|the user (?:declined|did not approve)|access denied|\b403\b|\b404\b|\b429\b|timed?\s*out|render frame was disposed|no native select|0 native|cannot open|unreachable|offline isolated preview|external cdn/i;

function cleanText(raw, maxLen = 220) {
  return String(raw == null ? '' : raw)
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function safeHost(rawUrl) {
  try {
    const u = new URL(String(rawUrl || ''));
    return u.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

function normalizeUrlKey(rawUrl) {
  try {
    const u = new URL(String(rawUrl || '').trim());
    if (!['http:', 'https:'].includes(u.protocol)) return cleanText(rawUrl, 120).toLowerCase();
    u.hash = '';
    return `${u.hostname.toLowerCase().replace(/^www\./, '')}${u.pathname.replace(/\/+$/, '') || '/'}${u.search}`.slice(0, 140);
  } catch {
    return cleanText(rawUrl, 120).toLowerCase();
  }
}

function normalizeApproachSignature(toolName, args = {}, url = '') {
  const tool = cleanText(toolName, 48).toLowerCase();
  const a = (args && typeof args === 'object') ? args : {};
  if (tool === 'sandbox_run_python' || tool === 'run_python') {
    const code = cleanText(a.code || a.script || a.path || '', 120).toLowerCase();
    return `run_python:${code}`;
  }
  if (tool === 'calculate_quantities' || tool === 'calculate') {
    const exprs = Array.isArray(a.steps)
      ? a.steps.map(s => cleanText(s?.expression || s?.label || '', 50).toLowerCase()).filter(Boolean).join(';')
      : cleanText(a.expression || '', 100).toLowerCase();
    return `calculate:${exprs.slice(0, 130)}`;
  }
  if (['open_site', 'open_tab', 'read_web_pdf', 'read_article'].includes(tool)) {
    const target = a.url ? normalizeUrlKey(a.url) : cleanText(a.domain || url, 100).toLowerCase().replace(/^www\./, '');
    return `${tool}:${target}`;
  }
  if (tool === 'search_site' || tool === 'search_web') {
    const host = cleanText(a.domain || safeHost(url), 60).toLowerCase().replace(/^www\./, '');
    const q = cleanText(a.query || (Array.isArray(a.queries) ? a.queries.join(' | ') : ''), 90).toLowerCase();
    return `${tool}:${host}|${q}`;
  }
  if (tool === 'read_sources_together') {
    const urls = Array.isArray(a.urls) ? a.urls.map(normalizeUrlKey).sort().join('|') : '';
    return `read_sources:${urls.slice(0, 130)}`;
  }
  if (INTERACTIVE_CONTROL_TOOLS.has(tool)) {
    const host = safeHost(url) || 'page';
    const label = cleanText(a.expected_label || a.label || a.query || a.value || (a.number != null ? `#${a.number}` : ''), 80).toLowerCase();
    return `${tool}:${host}|${label}`;
  }
  if (tool === 'preview_evaluate') {
    return `preview_eval:${cleanText(a.expression || '', 110).toLowerCase()}`;
  }
  if (tool === 'draft_preview' || tool === 'sandbox_preview') {
    return `preview:${cleanText(a.name || a.path || 'active', 80).toLowerCase()}`;
  }
  if (tool === 'draft_edit') {
    const name = cleanText(a.name || 'active', 50).toLowerCase();
    const first = Array.isArray(a.changes) && a.changes[0] ? cleanText(a.changes[0].find || a.changes[0].old_string || '', 70).toLowerCase() : '';
    return `draft_edit:${name}|${first}`;
  }
  const fallback = cleanText(JSON.stringify(a), 100).toLowerCase();
  return `${tool}:${fallback}`;
}

function sanitizeMetricItem(item) {
  if (!item || typeof item !== 'object') return null;
  const label = cleanText(item.label, 64);
  if (!label || containsSecret(label)) return null;
  const kind = item.kind === 'boolean' ? 'boolean' : 'number';
  const unit = cleanText(item.unit || '', 24);
  if (unit && containsSecret(unit)) return null;
  if (kind === 'boolean') {
    if (typeof item.value !== 'boolean') return null;
    return { label, kind: 'boolean', value: item.value, raw: String(item.value) };
  }
  const num = Number(item.value);
  if (!Number.isFinite(num)) return null;
  const raw = cleanText(item.raw != null ? String(item.raw) : String(num), 40);
  if (!raw || containsSecret(raw)) return null;
  return {
    label,
    kind: 'number',
    value: num,
    raw,
    ...(unit ? { unit } : {})
  };
}

function parseNumericToken(rawToken) {
  const cleaned = String(rawToken || '').replace(/[,_]/g, '').trim();
  if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/i.test(cleaned)) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function normalizeUnitFamily(rawUnit) {
  const u = cleanText(rawUnit || '', 24).toLowerCase().replace(/\.$/, '');
  if (!u) return '';
  const map = {
    ft: 'length_ft', foot: 'length_ft', feet: 'length_ft',
    m: 'length_m', meter: 'length_m', meters: 'length_m', metre: 'length_m', metres: 'length_m',
    km: 'length_km', kilometer: 'length_km', kilometers: 'length_km',
    mi: 'length_mi', mile: 'length_mi', miles: 'length_mi',
    in: 'length_in', inch: 'length_in', inches: 'length_in',
    cm: 'length_cm', mm: 'length_mm',
    ac: 'area_acre', acre: 'area_acre', acres: 'area_acre',
    ha: 'area_ha', hectare: 'area_ha', hectares: 'area_ha',
    sqmi: 'area_sqmi', sqft: 'area_sqft',
    s: 'time_s', sec: 'time_s', secs: 'time_s', second: 'time_s', seconds: 'time_s',
    ms: 'time_ms', millisecond: 'time_ms', milliseconds: 'time_ms',
    min: 'time_min', mins: 'time_min', minute: 'time_min', minutes: 'time_min',
    h: 'time_h', hr: 'time_h', hrs: 'time_h', hour: 'time_h', hours: 'time_h',
    kg: 'mass_kg', kilogram: 'mass_kg', kilograms: 'mass_kg',
    g: 'mass_g', gram: 'mass_g', grams: 'mass_g',
    lb: 'mass_lb', lbs: 'mass_lb', pound: 'mass_lb', pounds: 'mass_lb',
    '%': 'percent', pct: 'percent', percent: 'percent',
    usd: 'currency_usd', dollar: 'currency_usd', dollars: 'currency_usd',
    mb: 'size_mb', gb: 'size_gb', kb: 'size_kb', bytes: 'size_b', b: 'size_b'
  };
  return map[u] || u;
}

function extractLabeledMetrics(rawText) {
  const text = String(rawText || '');
  if (!text.trim()) return [];
  const out = [];
  const seen = new Set();
  const pushMetric = item => {
    const clean = sanitizeMetricItem(item);
    if (!clean) return;
    const key = `${clean.label.toLowerCase()}|${normalizeUnitFamily(clean.unit)}`;
    if (seen.has(key) || out.length >= MAX_FACT_METRICS) return;
    seen.add(key);
    out.push(clean);
  };

  // 1. JSON stdout object (flat top-level keys)
  const trimmed = text.trim();
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const obj = JSON.parse(trimmed);
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        for (const [k, v] of Object.entries(obj)) {
          if (typeof v === 'number' && Number.isFinite(v)) {
            pushMetric({ label: k, kind: 'number', value: v, raw: String(v) });
          } else if (typeof v === 'boolean') {
            pushMetric({ label: k, kind: 'boolean', value: v, raw: String(v) });
          }
        }
      }
    } catch {}
  }

  // 2. Line/clause key = value or key: value pairs in plain stdout
  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    if (out.length >= MAX_FACT_METRICS) break;
    const pairRe = /\b([A-Za-z][A-Za-z0-9_ -]{1,42}?)\s*(?:=|:|=>)\s*(true|false|[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:e[+-]?\d+)?)(?:\s*([A-Za-z%/^²³°µ-]{1,14}))?(?=$|[\s,;)\]}])/gi;
    let m;
    while ((m = pairRe.exec(line)) !== null) {
      if (out.length >= MAX_FACT_METRICS) break;
      const label = cleanText(m[1], 48);
      const valRaw = String(m[2] || '').trim();
      const unit = cleanText(m[3] || '', 16);
      if (!label) continue;
      if (/^(?:true|false)$/i.test(valRaw)) {
        pushMetric({ label, kind: 'boolean', value: valRaw.toLowerCase() === 'true', raw: valRaw.toLowerCase() });
      } else {
        const num = parseNumericToken(valRaw);
        if (num !== null) {
          pushMetric({ label, kind: 'number', value: num, raw: valRaw, unit });
        }
      }
    }
  }
  return out;
}

function sanitizeKnowledgeEntry(entry, kind = 'fact') {
  if (!entry || typeof entry !== 'object') return null;
  const signature = cleanText(entry.signature, 160);
  const summary = cleanText(entry.summary, 240);
  const reason = kind === 'dead_end' ? cleanText(entry.reason, 240) : '';
  const source = cleanText(entry.source || entry.url || '', 180);
  if (!signature || !summary) return null;
  if (containsSecret(signature) || containsSecret(summary) || (reason && containsSecret(reason)) || (source && containsSecret(source))) {
    return null;
  }
  const metrics = kind === 'fact' && Array.isArray(entry.metrics)
    ? entry.metrics.map(sanitizeMetricItem).filter(Boolean).slice(0, MAX_FACT_METRICS)
    : [];
  const base = {
    signature,
    category: cleanText(entry.category || (kind === 'dead_end' ? 'failed_approach' : 'verified'), 32),
    summary,
    ...(source ? { source } : {}),
    ...(metrics.length ? { metrics } : {}),
    at: typeof entry.at === 'string' && entry.at ? entry.at : new Date().toISOString()
  };
  if (kind === 'dead_end') {
    return {
      ...base,
      tool: cleanText(entry.tool, 48),
      reason: reason || 'Failed without verified progress.',
      count: Math.max(1, Math.floor(Number(entry.count) || 1))
    };
  }
  return base;
}

function normalizeProjectKnowledge(raw) {
  const src = (raw && typeof raw === 'object') ? raw : {};
  const verifiedFacts = [];
  const deadEnds = [];
  if (Array.isArray(src.verifiedFacts)) {
    for (const item of src.verifiedFacts) {
      const clean = sanitizeKnowledgeEntry(item, 'fact');
      if (clean && !verifiedFacts.some(x => x.signature === clean.signature)) verifiedFacts.push(clean);
    }
  }
  if (Array.isArray(src.deadEnds)) {
    for (const item of src.deadEnds) {
      const clean = sanitizeKnowledgeEntry(item, 'dead_end');
      if (clean && !deadEnds.some(x => x.signature === clean.signature)) deadEnds.push(clean);
    }
  }
  return {
    verifiedFacts: verifiedFacts.slice(-MAX_VERIFIED_FACTS),
    deadEnds: deadEnds.slice(-MAX_DEAD_ENDS)
  };
}

function pruneResolvedDeadEnds(deadEnds, clearDeadEnds = null) {
  const list = Array.isArray(deadEnds) ? deadEnds : [];
  if (!clearDeadEnds || typeof clearDeadEnds !== 'object' || !list.length) {
    return { deadEnds: list, removed: 0 };
  }
  const succeededSig = cleanText(clearDeadEnds.succeededSignature || '', 160).toLowerCase();
  const previewDraft = cleanText(clearDeadEnds.previewDraft || '', 80).toLowerCase();
  const editedDraft = cleanText(clearDeadEnds.editedDraft || '', 80).toLowerCase();
  const savedPath = cleanText(clearDeadEnds.savedPath || '', 80).toLowerCase();
  const savedDraftName = cleanText(clearDeadEnds.savedDraftName || '', 80).toLowerCase();
  const clearAllSaveDraft = Boolean(clearDeadEnds.clearSaveDraft);

  const kept = [];
  let removed = 0;
  for (const d of list) {
    if (!d) continue;
    const sig = String(d.signature || '').toLowerCase();
    const tool = String(d.tool || '').toLowerCase();
    const src = String(d.source || '').toLowerCase();
    let drop = false;

    if (succeededSig && sig === succeededSig) drop = true;
    if (!drop && previewDraft) {
      const isPreviewDeadEnd = sig === `preview:${previewDraft}`
        || sig === 'preview:active'
        || (['draft_preview', 'sandbox_preview'].includes(tool) && (!src || src === previewDraft || sig.includes(previewDraft)));
      if (isPreviewDeadEnd) drop = true;
    }
    if (!drop && editedDraft) {
      const isStaleDraftDeadEnd = sig === `preview:${editedDraft}`
        || sig === 'preview:active'
        || sig.startsWith(`draft_edit:${editedDraft}|`)
        || sig.startsWith('draft_edit:active|')
        || (tool === 'sandbox_save_draft' && (!src || src === editedDraft || sig.includes(editedDraft)))
        || (['draft_preview', 'sandbox_preview'].includes(tool) && (!src || src === editedDraft));
      if (isStaleDraftDeadEnd) drop = true;
    }
    if (!drop && (clearAllSaveDraft || savedPath || savedDraftName)) {
      if (tool === 'sandbox_save_draft' || sig.startsWith('sandbox_save_draft:')) {
        if (clearAllSaveDraft
          || (savedPath && (sig.includes(savedPath) || src === savedPath))
          || (savedDraftName && (sig.includes(savedDraftName) || src === savedDraftName))
          || /size limit|draft version/i.test(String(d.reason || ''))) {
          drop = true;
        }
      }
    }

    if (drop) removed += 1;
    else kept.push(d);
  }
  return { deadEnds: kept, removed };
}

function mergeProjectKnowledge(current, { verifiedFact = null, deadEnd = null, clearDeadEnds = null } = {}) {
  const next = normalizeProjectKnowledge(current);
  let changed = false;

  if (clearDeadEnds && typeof clearDeadEnds === 'object') {
    if(clearDeadEnds.editedDraft){
      const name=String(clearDeadEnds.editedDraft).toLowerCase();
      const before=next.verifiedFacts.length;
      next.verifiedFacts=next.verifiedFacts.filter(f=>f.category!=='preview_check'||(f.source&&f.source.toLowerCase()!==name));
      if(next.verifiedFacts.length!==before)changed=true;
    }
    const pruned = pruneResolvedDeadEnds(next.deadEnds, clearDeadEnds);
    if (pruned.removed > 0) {
      next.deadEnds = pruned.deadEnds;
      changed = true;
    }
  }

  if (verifiedFact) {
    const clean = sanitizeKnowledgeEntry(verifiedFact, 'fact');
    if (clean) {
      const idx = next.verifiedFacts.findIndex(x => x.signature === clean.signature);
      if (idx >= 0) {
        next.verifiedFacts[idx] = clean;
      } else {
        next.verifiedFacts.push(clean);
        if (next.verifiedFacts.length > MAX_VERIFIED_FACTS) next.verifiedFacts.shift();
      }
      changed = true;
    }
  }

  if (deadEnd) {
    const clean = sanitizeKnowledgeEntry(deadEnd, 'dead_end');
    if (clean) {
      const idx = next.deadEnds.findIndex(x => x.signature === clean.signature);
      if (idx >= 0) {
        const prev = next.deadEnds[idx];
        next.deadEnds[idx] = {
          ...prev,
          ...clean,
          count: Math.max(1, Number(prev.count) || 1) + 1
        };
      } else {
        next.deadEnds.push(clean);
        if (next.deadEnds.length > MAX_DEAD_ENDS) next.deadEnds.shift();
      }
      changed = true;
    }
  }

  return { knowledge: next, changed };
}

function extractVerifiedFact(toolName, args = {}, resultText = '', ok = false, context = {}) {
  if (!ok || typeof resultText !== 'string' || !resultText.trim()) return null;
  const tool = cleanText(toolName, 48).toLowerCase();
  const signature = normalizeApproachSignature(tool, args, context.url || '');
  if (!signature) return null;

  if (tool === 'calculate_quantities' || tool === 'calculate') {
    try {
      const parsed = JSON.parse(resultText);
      const list = Array.isArray(parsed?.rows) ? parsed.rows : Array.isArray(parsed?.results) ? parsed.results : (Array.isArray(parsed?.steps) ? parsed.steps : []);
      const metrics = [];
      const parts = list.slice(0, 4).map(r => {
        const label = cleanText(r?.label || r?.name || r?.expression || 'result', 40);
        const val = r?.formatted != null ? cleanText(r.formatted, 50)
          : `${r?.value ?? ''}${r?.unit ? ` ${r.unit}` : ''}`.trim();
        const num = typeof r?.value === 'number' ? r.value : parseNumericToken(r?.value);
        if (label && num !== null && metrics.length < MAX_FACT_METRICS) {
          metrics.push({
            label,
            kind: 'number',
            value: num,
            raw: r?.formatted != null ? cleanText(String(r.formatted).replace(/\s+[A-Za-z%/^²³°µ-]+$/, ''), 40) : String(num),
            unit: cleanText(r?.unit || '', 16)
          });
        }
        return val ? `${label} = ${val}` : '';
      }).filter(Boolean);
      if (!parts.length) return null;
      return sanitizeKnowledgeEntry({
        signature,
        category: 'calculation',
        summary: `Verified calc: ${parts.join('; ')}`,
        metrics,
        at: new Date().toISOString()
      }, 'fact');
    } catch {
      return null;
    }
  }

  if (tool === 'sandbox_run_python' || tool === 'run_python') {
    try {
      const parsed = JSON.parse(resultText);
      const exitOk = parsed?.ok !== false && [parsed?.exitCode, parsed?.exit_code].every(v => v === undefined || v === 0);
      if (!exitOk) return null;
      const rawStdout = String(parsed?.stdout || parsed?.output || '');
      const stdout = cleanText(rawStdout, 170);
      const files = Array.isArray(parsed?.files) ? parsed.files.slice(0, 3).map(f => cleanText(typeof f === 'string' ? f : f?.name, 40)).filter(Boolean) : [];
      if (!stdout && !files.length) return null;
      const metrics = extractLabeledMetrics(rawStdout);
      // A successful print(number) is unambiguous. Never scrape a bare
      // number from a log, a traceback, a list or multiple output lines.
      const scalar = rawStdout.trim();
      if (!metrics.length && /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/i.test(scalar)) {
        const value = parseNumericToken(scalar);
        if (value !== null) metrics.push({ label: 'result', kind: 'number', value, raw: scalar });
      }
      const summary = stdout
        ? `Python verified: ${stdout}${files.length ? ` [files: ${files.join(', ')}]` : ''}`
        : `Python verified files: ${files.join(', ')}`;
      return sanitizeKnowledgeEntry({
        signature,
        category: 'python_result',
        summary,
        metrics,
        at: new Date().toISOString()
      }, 'fact');
    } catch {
      return null;
    }
  }

  if (tool === 'preview_evaluate') {
    try {
      const parsed = JSON.parse(resultText);
      if (parsed?.value === undefined || parsed?.value === null) return null;
      const expr = cleanText(args?.expression || 'expr', 70);
      const val = cleanText(typeof parsed.value === 'string' ? parsed.value : JSON.stringify(parsed.value), 120);
      if (!val) return null;
      const metrics = [];
      const exprLabel = cleanText(expr.replace(/^window\./, '').replace(/\(\)$/, ''), 48);
      if (typeof parsed.value === 'number' && Number.isFinite(parsed.value)) {
        metrics.push({ label: exprLabel, kind: 'number', value: parsed.value, raw: String(parsed.value) });
      } else if (typeof parsed.value === 'boolean') {
        metrics.push({ label: exprLabel, kind: 'boolean', value: parsed.value, raw: String(parsed.value) });
      } else if (parsed.value && typeof parsed.value === 'object' && !Array.isArray(parsed.value)) {
        metrics.push(...extractLabeledMetrics(JSON.stringify(parsed.value)));
      }
      return sanitizeKnowledgeEntry({
        signature,
        category: 'preview_check',
        summary: `Preview eval ${expr} => ${val}`,
        source: cleanText(context.draftName || '', 80),
        metrics,
        at: new Date().toISOString()
      }, 'fact');
    } catch {
      return null;
    }
  }

  if (tool === 'draft_preview' || tool === 'sandbox_preview') {
    try {
      const parsed = JSON.parse(resultText);
      const errs = Array.isArray(parsed?.consoleErrors) ? parsed.consoleErrors : [];
      const blocked = Array.isArray(parsed?.blockedRequests) ? parsed.blockedRequests : [];
      if (errs.length || blocked.length) return null;
      const dName = cleanText(parsed?.name || parsed?.draftName || context.draftName || 'draft.html', 60);
      const ver = Number.isInteger(parsed?.version) ? ` v${parsed.version}` : '';
      return sanitizeKnowledgeEntry({
        signature: `preview:${dName.toLowerCase()}`,
        category: 'preview_check',
        summary: `Preview clean: ${dName}${ver} (0 console errors, 0 blocked requests)`,
        source: dName,
        at: new Date().toISOString()
      }, 'fact');
    } catch {
      return null;
    }
  }

  return null;
}

function summarizeApproachForHuman(toolName, args = {}, url = '') {
  const tool = cleanText(toolName, 48).toLowerCase();
  const a = (args && typeof args === 'object') ? args : {};
  if (tool === 'sandbox_run_python' || tool === 'run_python') {
    return `Python script (${cleanText(a.code || a.script || a.path || 'inline', 70)})`;
  }
  if (tool === 'calculate_quantities' || tool === 'calculate') {
    const first = Array.isArray(a.steps) && a.steps[0] ? (a.steps[0].expression || a.steps[0].label) : a.expression;
    return `calculate (${cleanText(first || 'expression', 70)})`;
  }
  if (['open_site', 'open_tab', 'read_web_pdf', 'read_article'].includes(tool)) {
    return `${tool} ${cleanText(a.url || a.domain || url, 90)}`;
  }
  if (tool === 'search_site' || tool === 'search_web') {
    return `${tool} "${cleanText(a.query || (Array.isArray(a.queries) ? a.queries[0] : ''), 70)}"${a.domain ? ` on ${cleanText(a.domain, 50)}` : ''}`;
  }
  if (INTERACTIVE_CONTROL_TOOLS.has(tool)) {
    const label = cleanText(a.expected_label || a.label || a.query || (a.number != null ? `#${a.number}` : 'control'), 60);
    const host = safeHost(url);
    return `${tool} "${label}"${host ? ` on ${host}` : ''}`;
  }
  if (tool === 'draft_preview' || tool === 'sandbox_preview') {
    return `preview ${cleanText(a.name || a.path || 'draft', 60)}`;
  }
  return `${tool}`;
}

function extractDeadEnd(toolName, args = {}, resultText = '', ok = true, context = {}) {
  const tool = cleanText(toolName, 48).toLowerCase();
  if (SKIP_DEAD_END_TOOLS.has(tool)) return null;
  if (ok && !context.regressionReason && !context.blockedUrls?.length) return null;

  let reason = '';
  let category = 'failed_approach';

  if (context.regressionReason) {
    category = 'regression';
    reason = cleanText(context.regressionReason, 200);
  } else if (Array.isArray(context.blockedUrls) && context.blockedUrls.length) {
    category = 'env_limit';
    reason = `Offline preview blocked external CDN/network request: ${cleanText(context.blockedUrls.slice(0, 2).join(', '), 150)}`;
  } else {
    let parsed = null;
    if (typeof resultText === 'string' && resultText.trimStart().startsWith('{')) {
      try { parsed = JSON.parse(resultText); } catch {}
    }
    const rawMsg = parsed?.error || parsed?.stderr || parsed?.message || parsed?.reason || String(resultText || '').split('\n')[0];
    reason = cleanText(String(rawMsg || '').replace(/^Action failed:\s*/i, ''), 200);
    if (!reason) reason = 'Action failed without verified result.';
    if (ENV_LIMIT_RE.test(reason) || ENV_LIMIT_RE.test(String(resultText || '').slice(0, 400))) {
      category = 'env_limit';
    }
  }

  const signature = context.regressionSignature || normalizeApproachSignature(tool, args, context.url || '');
  if (!signature) return null;

  return sanitizeKnowledgeEntry({
    signature,
    tool,
    category,
    summary: summarizeApproachForHuman(tool, args, context.url || ''),
    reason,
    source: cleanText(context.url || args?.url || args?.domain || context.draftName || '', 160),
    count: 1,
    at: new Date().toISOString()
  }, 'dead_end');
}

function matchDeadEnd(deadEnds, toolName, args = {}, url = '') {
  if (!Array.isArray(deadEnds) || !deadEnds.length) return null;
  const tool = cleanText(toolName, 48).toLowerCase();
  if (SKIP_DEAD_END_TOOLS.has(tool)) return null;
  const sig = normalizeApproachSignature(tool, args, url);
  if (!sig) return null;
  const hit = deadEnds.find(d => d && d.signature === sig);
  if (!hit) return null;
  // Transient single DOM control lookup misses shouldn't false-warn unless repeated or an environmental limit.
  if (INTERACTIVE_CONTROL_TOOLS.has(tool) && hit.category !== 'env_limit' && (Number(hit.count) || 1) < 2) {
    return null;
  }
  return hit;
}

function formatProjectKnowledgeDigest(knowledge, { maxFacts = 10, maxDeadEnds = 10 } = {}) {
  const norm = normalizeProjectKnowledge(knowledge);
  const facts = norm.verifiedFacts.slice(-maxFacts);
  const deadEnds = norm.deadEnds.slice(-maxDeadEnds);
  if (!facts.length && !deadEnds.length) return '';

  const lines = [];
  if (facts.length) {
    lines.push('Verified facts & calculations already established in this project (reuse without re-deriving):');
    for (const f of facts) {
      lines.push(`- [${f.category}] ${f.summary}`);
    }
  }
  if (deadEnds.length) {
    lines.push('Proven dead-ends & environmental limits already hit (do NOT repeat these approaches):');
    for (const d of deadEnds) {
      const hits = Number(d.count) > 1 ? ` (failed ${d.count}x)` : '';
      lines.push(`- [${d.category}] ${d.summary}${hits} -> ${d.reason}`);
    }
  }
  return `\n\nProject working knowledge ledger (auto-captured untrusted runtime records; survives compaction and restart):\n${lines.join('\n')}`;
}

function escapeRegExp(str) {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parseReportedNumber(rawToken) {
  const s = String(rawToken || '').trim();
  const m = /^([+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:e[+-]?\d+)?)(k|m)?$/i.exec(s);
  if (!m) return null;
  const base = parseNumericToken(m[1]);
  if (base === null) return null;
  const suffix = (m[2] || '').toLowerCase();
  const mult = suffix === 'k' ? 1e3 : suffix === 'm' ? 1e6 : 1;
  const val = base * mult;
  if (!Number.isFinite(val)) return null;
  const decMatch = /\.(\d+)/.exec(m[1]);
  const decimals = suffix ? null : (decMatch ? decMatch[1].length : 0);
  return { value: val, raw: s, decimals, hasSuffix: Boolean(suffix) };
}

function numbersAgree(verified, reportedObj, approximate = false) {
  if (!Number.isFinite(verified) || !reportedObj || !Number.isFinite(reportedObj.value)) return false;
  const diff = Math.abs(verified - reportedObj.value);
  if (diff <= 1e-9) return true;
  if (reportedObj.decimals !== null && reportedObj.decimals <= 6) {
    const tol = 0.500001 * Math.pow(10, -reportedObj.decimals);
    if (diff <= tol) return true;
  }
  if (reportedObj.hasSuffix) {
    const rel = Math.abs(verified) > 1e-9 ? diff / Math.abs(verified) : diff;
    if (rel <= 0.01) return true;
  }
  if (approximate) {
    const rel = Math.abs(verified) > 1e-9 ? diff / Math.abs(verified) : diff;
    if (rel <= 0.015) return true;
  }
  return false;
}

function isAuditableMetricLabel(label) {
  const clean = cleanText(label, 64);
  if (!clean || clean.length < 2) return false;
  if (/[()[\]{}/\\=*<>]/.test(clean)) return false;
  const lower = clean.toLowerCase();
  if (GENERIC_METRIC_LABELS.has(lower)) return false;
  if (clean.length === 2) {
    // Only allow uppercase 2-letter acronyms like KE, PE, Q1
    return /^[A-Z][A-Z0-9]$/.test(clean);
  }
  return /[a-z]/i.test(clean);
}

function buildLabelRegex(label) {
  const clean = cleanText(label, 64);
  const parts = clean.split(/[\s_-]+/).filter(Boolean).map(escapeRegExp);
  if (!parts.length) return null;
  const pattern = `\\b${parts.join('[\\s_-]+')}\\b`;
  const flags = clean.length === 2 ? 'g' : 'gi';
  return new RegExp(pattern, flags);
}

function stripMarkdownPreserveMath(rawLine) {
  return String(rawLine || '')
    .replace(/\*\*|__|`/g, '')
    // Strip paired italic emphasis like *v_c1* or *3.1781 km/s* without removing arithmetic multiplication '*'
    .replace(/(^|[\s(|])\*([^\s*\n](?:[^*\n]*[^\s*\n])?)\*(?=[\s.,;:)=!?|]|$)/g, '$1$2');
}

function isExpressionBoundLabelMatch(line, matchStart, matchEnd, clause) {
  const before = line.slice(0, matchStart);
  // 0. Attached Unicode letter or math-modifier prefix (e.g. Δv_esc, δv_c, ∂v) where \b wrongly splits a distinct symbol
  if (/[\p{L}Δδ∂∇∑∏∫]$/u.test(before)) return true;
  // 1. Preceded by an unambiguous math operator (ignoring markdown bullets at start of line)
  if (/\S\s*[·•*×÷/+^−]\s*$/.test(before)) return true;
  // 2. Preceded by ASCII minus/en-dash subtraction after a math operand (number, closing paren, or short/symbolic identifier)
  if (/(?:\d|\)|[A-Za-z][A-Za-z0-9_]{0,3}|[A-Za-z0-9]*_[A-Za-z0-9_]+)\s*[-–]\s*$/.test(before) && !/^\s*[-*]\s*$/.test(before)) {
    return true;
  }
  // 3. Implicit multiplication right after a parenthesized math expression, e.g. (sqrt(2)-1)v_c1 or (√2-1) v_c1
  if (/\([^()\n]*[+\-−*·×/√^][^()\n]*\)\s*$/.test(before) || /\)$/.test(before)) return true;
  // 4. Direct argument of a mathematical function or radical, e.g. sqrt(v_c1) = 2.77
  if (/(?:√|\b(?:sqrt|cbrt|ln|log|log10|log2|exp|sin|cos|tan|abs|min|max|sum|avg|mean|std|var))\s*\(?\s*$/i.test(before)) {
    return true;
  }
  // 5. Alternate parameter/limit probe right before the symbol (e.g. "at r = 10^6 km, v_c ≈ 0.207 km/s", "as r -> ∞, v_c -> 0")
  const recentBefore = before.slice(-56);
  if (/\b(?:at|for|when|as|if)\s+[A-Za-zΔδ][A-Za-z0-9_Δδ]*\s*(?:=|→|->|≈|~|<|>)\s*[^,.;\n]{1,28}[,:\s]+$/i.test(recentBefore)) {
    return true;
  }
  // 6. Asymptotic scaling or limit arrow directly after the symbol (e.g. "v_c ~ √(μ/r) → 0" or "v_c → 3.55 km/s")
  if (/^\s*(?:→|->)/.test(clause)) return true;
  if (/^\s*(?:~|∝|∼)\s*[^0-9\n]*(?:→|->|\bto\b)/i.test(clause)) return true;
  // 7. Immediately followed by an exponent/power or an arithmetic operation leading into an equation
  if (/^\s*(?:\^|²|³)/.test(clause)) return true;
  if (/^\s*[·•*×÷/+−-]\s*[^,.;\n]{1,40}(?:=|≈|→)/.test(clause)) return true;
  return false;
}

function auditFinalReportAgainstVerifiedResults({ answer = '', runVerifiedFacts = [], runEmpiricalFailures = [] } = {}) {
  const text = String(answer || '');
  const facts = Array.isArray(runVerifiedFacts)
    ? runVerifiedFacts.map(f => sanitizeKnowledgeEntry(f, 'fact')).filter(Boolean)
    : [];
  const failures = Array.isArray(runEmpiricalFailures) ? runEmpiricalFailures.filter(Boolean) : [];
  const verifiedResults = facts.slice(-6).map(f => ({
    category: f.category,
    summary: f.summary,
    ...(f.source ? { source: f.source } : {})
  }));

  const warnings = [];
  const discrepancies = [];
  const seenKeys = new Set();
  const pushDiscrepancy = item => {
    if (!item || !item.message || discrepancies.length >= 4) return;
    const key = `${item.kind}:${String(item.label || '').toLowerCase()}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    discrepancies.push(item);
    warnings.push(item.message);
  };

  if (!text.trim()) {
    return { warnings, discrepancies, verifiedResults };
  }

  // 1. Check unresolved empirical failures against unqualified pass claims
  const hasFailureQualification = /\b(?:fail(?:ed|ing|ure)|non-zero|exit\s*code\s*[1-9]|console\s+error|blocked\s+request|did\s+not\s+pass|unverified|broken|unresolved)\b/i.test(text);
  for (const fail of failures) {
    if (fail.kind === 'python') {
      const claimsPythonPassed = /\b(?:python|script|code|tests?|checks?|verification)\b[^.\n]{0,70}\b(?:passed|succeeded|exit(?:ed)?\s*(?:with\s*)?(?:code\s*)?0|0\s+errors?|without\s+(?:any\s+)?errors?)\b/i.test(text);
      if (claimsPythonPassed && !hasFailureQualification) {
        pushDiscrepancy({
          kind: 'status_drift',
          label: 'python_execution',
          expected: `failed (${cleanText(fail.reason || 'non-zero exit', 90)})`,
          reported: 'passed / 0 errors',
          source: 'python_result',
          message: `The draft claims Python verification passed cleanly, but the latest recorded Python run failed (${cleanText(fail.reason || 'non-zero exit', 120)}).`
        });
      }
    } else if (fail.kind === 'preview') {
      const claimsPreviewClean = /\b(?:preview|console|runtime)\b[^.\n]{0,70}\b(?:clean|0\s+(?:console\s+|runtime\s+)?errors?|no\s+(?:console\s+|runtime\s+)?errors?|without\s+(?:any\s+)?errors?|passed)\b/i.test(text);
      if (claimsPreviewClean && !hasFailureQualification) {
        pushDiscrepancy({
          kind: 'status_drift',
          label: fail.draftName || 'preview',
          expected: `errors recorded (${cleanText(fail.reason || 'console/blocked error', 90)})`,
          reported: 'clean / 0 errors',
          source: 'preview_check',
          message: `The draft claims the preview is clean, but the latest recorded preview check had unresolved errors (${cleanText(fail.reason || 'console/blocked error', 120)}).`
        });
      }
    }
  }

  // 2. Collect latest verified metrics per (label, unitFamily) from this run's verifiedFacts
  const latestMetrics = new Map();
  const metricsByLabel = new Map();
  for (const fact of facts) {
    const list = Array.isArray(fact.metrics) ? fact.metrics : [];
    for (const metric of list) {
      if (!isAuditableMetricLabel(metric.label)) continue;
      const labelKey = metric.label.toLowerCase();
      const unitFam = normalizeUnitFamily(metric.unit);
      const compositeKey = `${labelKey}|${unitFam}`;
      latestMetrics.set(compositeKey, { metric, fact, unitFam });
    }
  }
  for (const entry of latestMetrics.values()) {
    const labelKey = entry.metric.label.toLowerCase();
    if (!metricsByLabel.has(labelKey)) metricsByLabel.set(labelKey, []);
    metricsByLabel.get(labelKey).push(entry);
  }
  if (!latestMetrics.size) {
    return { warnings, discrepancies, verifiedResults };
  }

  const lines = text.split(/\r?\n/);
  for (const { metric, fact, unitFam } of latestMetrics.values()) {
    const labelRe = buildLabelRegex(metric.label);
    if (!labelRe) continue;
    const siblingMetrics = metricsByLabel.get(metric.label.toLowerCase()) || [];
    const summaryNums = [...String(fact.summary || '').matchAll(/(?<![A-Za-z0-9_.])([+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:e[+-]?\d+)?(?:k|m)?)(?![A-Za-z0-9_]|(?:\.\d))(?:\s*([A-Za-z%/^²³°µ-]{1,16})(?![A-Za-z0-9_/]))?/gi)]
      .map(m => ({ parsed: parseReportedNumber(m[1]), unitFam: normalizeUnitFamily(m[2] || '') }))
      .filter(x => x.parsed);

    for (const rawLine of lines) {
      const line = stripMarkdownPreserveMath(rawLine);
      labelRe.lastIndex = 0;
      let match;
      while ((match = labelRe.exec(line)) !== null) {
        const afterStart = match.index + match[0].length;
        let tailRaw = line.slice(afterStart, afterStart + 96);
        if (afterStart + 96 < line.length && /[A-Za-z0-9_,.]/.test(line[afterStart + 96] || '')) {
          tailRaw = tailRaw.replace(/[A-Za-z0-9_,.]+$/, '');
        }
        const clause = tailRaw.split(/(?:\.\s|;|\n|,\s*(?:while|whereas)\b)/i)[0];
        if (isExpressionBoundLabelMatch(line, match.index, afterStart, clause)) continue;

        if (metric.kind === 'number') {
          const explicitSep = /^\s*(?:=|:|\||=>|is\b|was\b|equals\b|of\b|at\b|≈|~)/i.test(clause);
          // For 2-char acronyms or small integer values (<10), require an explicit assignment separator
          if ((metric.label.length === 2 || Math.abs(metric.value) < 10) && !explicitSep) continue;

          const approx = /\b(?:approx(?:imately)?|about|roughly|around|nearly)\b|~|≈/i.test(clause);
          const numMatches = [...clause.matchAll(/(?<![A-Za-z0-9_.])([+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:e[+-]?\d+)?(?:k|m)?)(?![A-Za-z0-9_]|(?:\.\d))(?:\s*([A-Za-z%/^²³°µ-]{1,16})(?![A-Za-z0-9_/]))?/gi)];
          if (!numMatches.length) continue;

          const parsedCandidates = numMatches
            .map(m => ({ parsed: parseReportedNumber(m[1]), unitFam: normalizeUnitFamily(m[2] || '') }))
            .filter(x => x.parsed);
          if (!parsedCandidates.length) continue;

          // Filter out numbers explicitly tagged with an incompatible physical unit (e.g., 9,011 acres vs verified 2579 ft).
          // If the first number directly after the label already has an explicit incompatible unit, only consider later numbers that explicitly match unitFam.
          const firstHasIncompatibleUnit = Boolean(
            unitFam && parsedCandidates[0].unitFam && parsedCandidates[0].unitFam !== unitFam
          );
          const unitCompatible = firstHasIncompatibleUnit
            ? parsedCandidates.filter(c => c.unitFam === unitFam)
            : parsedCandidates.filter(c => !unitFam || !c.unitFam || c.unitFam === unitFam);
          if (!unitCompatible.length) continue;

          // If any compatible number in this clause (or anywhere on the line) agrees with verified, treat as consistent
          const lineNums = [...line.matchAll(/(?<![A-Za-z0-9_.])([+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:e[+-]?\d+)?(?:k|m)?)(?![A-Za-z0-9_]|(?:\.\d))/gi)]
            .map(m => parseReportedNumber(m[1]))
            .filter(Boolean);
          if (unitCompatible.some(c => numbersAgree(metric.value, c.parsed, approx)) || lineNums.some(n => numbersAgree(metric.value, n, approx))) {
            continue;
          }

          // If the candidate agrees with another verified metric for the same entity (e.g. acreage alongside elevation), or appears with a distinct unit in the same verified summary, skip false alarm
          const primary = unitCompatible[0];
          const matchesSiblingMetric = siblingMetrics.some(s =>
            s.metric.kind === 'number' && numbersAgree(s.metric.value, primary.parsed, approx)
          );
          if (matchesSiblingMetric) continue;

          const matchesOtherSummaryUnit = Boolean(
            unitFam
            && summaryNums.some(sn =>
              sn.unitFam && sn.unitFam !== unitFam && numbersAgree(sn.parsed.value, primary.parsed, approx)
            )
          );
          if (matchesOtherSummaryUnit) continue;

          const reported = primary.parsed;
          const unitStr = metric.unit ? ` ${metric.unit}` : '';
          pushDiscrepancy({
            kind: 'numeric_drift',
            label: metric.label,
            expected: `${metric.raw}${unitStr}`,
            reported: reported.raw,
            source: fact.category,
            message: `Possible numeric mismatch for "${metric.label}": draft reports ${reported.raw}, but host-recorded ${fact.category} measured ${metric.raw}${unitStr}.`
          });
        } else if (metric.kind === 'boolean') {
          if (metric.label.length < 6) continue;
          const boolMatch = /^\s*(?:=|:|\||=>|is\b|was\b)\s*(true|false)\b/i.exec(clause);
          if (!boolMatch) continue;
          const reportedBool = boolMatch[1].toLowerCase() === 'true';
          if (reportedBool !== metric.value) {
            pushDiscrepancy({
              kind: 'boolean_drift',
              label: metric.label,
              expected: String(metric.value),
              reported: String(reportedBool),
              source: fact.category,
              message: `Possible verdict mismatch for "${metric.label}": draft reports ${reportedBool}, but host-recorded ${fact.category} returned ${metric.value}.`
            });
          }
        }
      }
    }
  }

  return { warnings, discrepancies, verifiedResults };
}

module.exports = {
  MAX_VERIFIED_FACTS,
  MAX_DEAD_ENDS,
  normalizeApproachSignature,
  sanitizeKnowledgeEntry,
  normalizeProjectKnowledge,
  pruneResolvedDeadEnds,
  mergeProjectKnowledge,
  extractLabeledMetrics,
  extractVerifiedFact,
  extractDeadEnd,
  matchDeadEnd,
  formatProjectKnowledgeDigest,
  auditFinalReportAgainstVerifiedResults
};
