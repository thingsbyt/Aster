'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const SHELVES = Object.freeze(['reference', 'routine', 'lesson', 'context']);
const STABILITIES = Object.freeze(['stable', 'evolving', 'ephemeral']);
const SOURCE_TYPES = Object.freeze(['user', 'wikipedia', 'arxiv', 'web', 'teach', 'verified_run']);
const DEFAULT_DAYS = { reference: 14, routine: 30, lesson: 7, context: 30 };
const RED_LINES = ['purchase', 'submit', 'download', 'message'];
const DAY = 86400000;
const WORD_NUMBERS = 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'.split(' ');
const NUMBER_PATTERN = '\\b(?:\\d+(?:\\.\\d+)?|' + WORD_NUMBERS.join('|') + ')\\b';
const clone = value => structuredClone(value);
const tokens = value => String(value || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];

function inferSourceType(url) {
  try {
    const u = new URL(url);
    if (!['http:', 'https:'].includes(u.protocol)) return 'user';
    const h = u.hostname.toLowerCase().replace(/\.$/, '');
    if (h === 'wikipedia.org' || h.endsWith('.wikipedia.org')) return 'wikipedia';
    if (h === 'arxiv.org' || h.endsWith('.arxiv.org')) return 'arxiv';
    return 'web';
  } catch { return 'user'; }
}

function containsSecret(text) {
  const s = typeof text === 'string' ? text : JSON.stringify(text) || '';
  if (/\b(?:password|passwd|pwd|api[ _-]?key|access[ _-]?token|client[ _-]?secret)\b["']?\s*(?:[:=]|is\b)\s*["']?\S+/i.test(s) ||
      /\bbearer\s+[a-z0-9._~+\/-]{8,}/i.test(s) ||
      /\b(?:sk-(?:proj-)?[a-z0-9_-]{8,}|gh[pousr]_[a-z0-9]{12,}|github_pat_[a-z0-9_]{12,}|(?:AKIA|ASIA)[A-Z0-9]{16}|xox[baprs]-[a-z0-9-]{10,}|AIza[a-z0-9_-]{20,})\b/i.test(s) ||
      /\b\d{3}-\d{2}-\d{4}\b/.test(s)) return true;
  // UUIDs are catalog identifiers, not payment-card numbers. Numeric UUID
  // segments can otherwise accidentally satisfy Luhn on a random run.
  const cardText = s.replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<uuid>');
  const candidates = cardText.match(/(?<![a-z0-9])(?:\d[ -]?){12,18}\d(?![a-z0-9])/gi) || [];
  return candidates.some(candidate => {
    const digits = candidate.replace(/\D/g, '');
    if (digits.length < 13 || digits.length > 19) return false;
    let sum = 0;
    let double = false;
    for (let i = digits.length - 1; i >= 0; i--) {
      let n = Number(digits[i]);
      if (double) { n *= 2; if (n > 9) n -= 9; }
      sum += n; double = !double;
    }
    // Grouped card-shaped values are blocked even if mistyped (invalid checksum).
    return sum % 10 === 0 || /^\d{4}(?:[ -]\d{4}){2}[ -]\d{1,7}$/.test(candidate);
  });
}

function text(value, label, max, required = false) {
  if (value === undefined && !required) return '';
  if (typeof value !== 'string') throw new Error(`${label} must be text.`);
  // Check before truncation or stripping, so secrets cannot hide beyond a limit.
  if (containsSecret(value)) throw new Error(`Secrets cannot be shelved (${label}).`);
  const cleaned = Array.from(value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, '')).slice(0, max).join('').trim();
  if (required && !cleaned) throw new Error(`${label} cannot be empty.`);
  return cleaned;
}
function strings(value, label, max = 40) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > max) throw new Error(`${label} must be an array of at most ${max} strings.`);
  return [...new Set(value.map(x => text(x, label, 200, true)))];
}
function domain(value) {
  const raw = text(value, 'domain', 253, true).toLowerCase();
  let host;
  try { host = new URL(raw.includes('://') ? raw : `https://${raw}`).hostname.replace(/\.$/, ''); }
  catch { throw new Error('Invalid domain.'); }
  if (!host || !/^[a-z0-9.-]+$/.test(host) || host.includes('..')) throw new Error('Invalid domain.');
  return host;
}
function domains(value) { return [...new Set(strings(value, 'domains').map(domain))]; }
function provenanceValue(value) {
  if (typeof value === 'string') return text(value, 'provenance', 4000, true);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Every entry requires provenance (text or a source object).');
  const result = {};
  for (const [key, val] of Object.entries(value)) {
    if (!['url', 'title', 'source', 'note', 'author', 'retrievedAt', 'type'].includes(key)) throw new Error(`Unsupported provenance field: ${key}`);
    result[key] = text(val, `provenance.${key}`, 4000, true);
  }
  if (!Object.keys(result).length) throw new Error('Every entry requires provenance.');
  return result;
}
function sourceUrl(provenance) { return typeof provenance === 'string' ? provenance : provenance?.url || ''; }
const VOLATILE_BUTTON = /\b(?:button|strw|element|node)(?:\s+(?:number|id|index))?[\s_:#\[\]()-]*\d+\b[\])]?/i;
function cleanQuery(value) {
  if (typeof value === 'string') {
    const s = text(value, 'step query', 2000, true);
    if (VOLATILE_BUTTON.test(s) || /\b[xy]\s*[:=]\s*-?\d/i.test(s)) throw new Error('Routines must use semantic labels, not volatile button numbers or pixel coordinates.');
    return s;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Step query must be semantic text or a semantic query object.');
  const result = {};
  for (const [k, v] of Object.entries(value)) {
    if (!['role', 'name', 'text', 'label', 'placeholder', 'title', 'exact'].includes(k)) throw new Error(`Non-semantic query field: ${k}; pixel coordinates and element IDs cannot be saved.`);
    if (k === 'exact') { if (typeof v !== 'boolean') throw new Error('query.exact must be boolean.'); result[k] = v; }
    else result[k] = cleanQuery(v);
  }
  if (!Object.keys(result).some(k => k !== 'exact')) throw new Error('Step query needs a semantic label.');
  return result;
}
function cleanVerifyTemplate(value) {
  if (typeof value === 'string') return cleanQuery(value);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('verifyTemplate must be semantic text or a { label, value } object.');
  const result = {};
  for (const [k, v] of Object.entries(value)) {
    if (!['label', 'value'].includes(k)) throw new Error(`Non-semantic verifyTemplate field: ${k}; pixel coordinates and element IDs cannot be saved.`);
    result[k] = cleanQuery(String(v ?? ''));
  }
  if (!result.label && !result.value) throw new Error('verifyTemplate needs a semantic label or value.');
  return result;
}
function validateRoutine(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('A routine object is required.');
  const allowed = ['domains', 'parameters', 'steps', 'redLines'];
  if (Object.keys(value).some(k => !allowed.includes(k))) throw new Error('Unsupported routine field; routines never grant approvals or permissions.');
  if (!Array.isArray(value.domains) || !Array.isArray(value.parameters) || !Array.isArray(value.redLines)) throw new Error('Routine domains, parameters and redLines must be arrays.');
  if (!Array.isArray(value.steps) || !value.steps.length || value.steps.length > 100) throw new Error('Routine requires 1–100 semantic steps.');
  if (value.parameters.length > 30) throw new Error('Too many routine parameters.');
  const names = new Set();
  const parameters = value.parameters.map(p => {
    if (!p || typeof p !== 'object' || Object.keys(p).some(k => !['name', 'type', 'example'].includes(k))) throw new Error('Invalid routine parameter.');
    const name = text(p.name, 'parameter name', 80, true);
    if (!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(name) || names.has(name)) throw new Error('Parameter names must be unique identifiers.');
    names.add(name);
    const result = { name };
    if (p.type !== undefined) {
      if (!['string', 'number', 'integer', 'boolean'].includes(p.type)) throw new Error('Invalid parameter type.');
      result.type = p.type;
    }
    if (p.example !== undefined) {
      if (!['string', 'number', 'boolean'].includes(typeof p.example) || (typeof p.example === 'number' && !Number.isFinite(p.example))) throw new Error('Invalid parameter example.');
      result.example = typeof p.example === 'string' ? text(p.example, 'parameter example', 500) : p.example;
    }
    return result;
  });
  const steps = value.steps.map(s => {
    if (!s || typeof s !== 'object' || Object.keys(s).some(k => !['intent', 'query', 'expectedLabelTemplate', 'verifyTemplate'].includes(k))) throw new Error('Steps cannot contain pixel coordinates, volatile button numbers, IDs or approval overrides.');
    const step = { intent: cleanQuery(text(s.intent, 'step intent', 1000, true)), query: cleanQuery(s.query), expectedLabelTemplate: cleanQuery(text(s.expectedLabelTemplate, 'expected label', 1000, true)) };
    if (s.verifyTemplate !== undefined && s.verifyTemplate !== null) step.verifyTemplate = cleanVerifyTemplate(s.verifyTemplate);
    return step;
  });
  return { domains: domains(value.domains), parameters, steps, redLines: [...new Set([...RED_LINES, ...strings(value.redLines, 'redLines')])] };
}

class UnitLibrary {
  constructor(folder, { now = () => Date.now() } = {}) {
    this.folder = folder; this.file = path.join(folder, 'unit-library.json'); this.now = now;
    this.data = { version: 1, entries: [] }; this.saveQueue = Promise.resolve();
  }
  async load() {
    await this.saveQueue;
    await fs.mkdir(this.folder, { recursive: true });
    const entries = [];
    try {
      const parsed = JSON.parse(await fs.readFile(this.file, 'utf8'));
      if (parsed.version !== 1 || !Array.isArray(parsed.entries)) {
        this.data = { version: 1, entries: [] };
        return this;
      }
      const seen = new Set();
      for (const raw of parsed.entries.slice(0, 500)) {
        try {
          const entry = this._validate(raw);
          if (typeof raw.id !== 'string' || !raw.id || seen.has(raw.id) || !Number.isFinite(Date.parse(raw.verifiedAt))) continue;
          entry.id = raw.id; entry.verifiedAt = new Date(raw.verifiedAt).toISOString();
          if (raw.needsReverify === true) { entry.needsReverify = true; entry.staleReason = text(raw.staleReason || 'Manually flagged.', 'stale reason', 1000); }
          entries.push(entry); seen.add(entry.id);
        } catch { /* Invalid or secret-bearing records are never exposed from disk. */ }
      }
    } catch (error) {
      if (error.code && error.code !== 'ENOENT') throw error;
      // Malformed JSON is treated as an empty catalog, not executed or trusted.
    }
    this.data = { version: 1, entries };
    return this;
  }
  async save() {
    const snapshot = JSON.stringify(this.data, null, 2);
    const operation = this.saveQueue.then(async () => {
      await fs.mkdir(this.folder, { recursive: true });
      const temp = path.join(this.folder, `unit-library-${randomUUID()}.tmp`);
      try { await fs.writeFile(temp, snapshot, { encoding: 'utf8', flag: 'wx', mode: 0o600 }); await fs.rename(temp, this.file); }
      finally { await fs.unlink(temp).catch(() => {}); }
    });
    this.saveQueue = operation.catch(() => {});
    return operation;
  }
  _validate(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Entry must be an object.');
    if (!SHELVES.includes(input.shelf)) throw new Error('Unknown Library shelf.');
    if (!STABILITIES.includes(input.stability)) throw new Error('A valid stability tier is required.');
    if (input.stability === 'ephemeral') throw new Error('Volatile live facts cannot be shelved as truth. Shelve a routine or reference source instead.');
    if (containsSecret(input)) throw new Error('Secrets cannot be shelved in the Library.');
    const provenance = provenanceValue(input.provenance);
    const sourceType = input.sourceType === undefined ? inferSourceType(sourceUrl(provenance)) : input.sourceType;
    if (!SOURCE_TYPES.includes(sourceType)) throw new Error('Invalid sourceType.');
    const entry = { id: input.id === undefined ? randomUUID() : text(input.id, 'id', 100, true), shelf: input.shelf, title: text(input.title, 'title', 300, true), content: text(input.content, 'content', 60000, input.shelf !== 'routine'), stability: input.stability, sourceType, provenance, tags: strings(input.tags, 'tags'), domains: domains(input.domains), verifiedAt: new Date(this.now()).toISOString() };
    if (input.staleAfterDays !== undefined) {
      if (typeof input.staleAfterDays !== 'number' || !Number.isFinite(input.staleAfterDays) || input.staleAfterDays <= 0 || input.staleAfterDays > 36500) throw new Error('staleAfterDays must be a positive number no greater than 36500.');
      entry.staleAfterDays = input.staleAfterDays;
    }
    if (input.shelf === 'routine') { entry.routine = validateRoutine(input.routine); entry.domains = [...new Set([...entry.domains, ...entry.routine.domains])]; }
    else if (input.routine !== undefined) throw new Error('Only the routine shelf can hold a routine.');
    return entry;
  }
  computeFreshness(entry) {
    const timestamp = Date.parse(entry.verifiedAt);
    const ageDays = Number.isFinite(timestamp) ? Math.max(0, (Number(this.now()) - timestamp) / DAY) : 0;
    let freshness = 'fresh';
    const days = entry.staleAfterDays || DEFAULT_DAYS[entry.shelf] || 14;
    if (entry.needsReverify || !Number.isFinite(timestamp)) freshness = 'needs_recheck';
    else if (entry.stability !== 'stable') freshness = ageDays >= days ? 'needs_recheck' : ageDays >= days * 0.75 ? 'aging' : 'fresh';
    const reverifyHint = freshness === 'fresh' ? null : (entry.staleReason || (freshness === 'aging' ? 'Approaching the freshness window; verify the source before relying on changing facts.' : 'Recheck the original source before relying on this entry.'));
    return { freshness, ageDays, reverifyHint };
  }
  _decorate(entry) { return { ...clone(entry), ...this.computeFreshness(entry) }; }
  list({ shelf, query, domain: filterDomain, stability } = {}) {
    const q = tokens(query); const d = filterDomain ? domain(filterDomain) : null;
    return this.data.entries.filter(e => (!shelf || e.shelf === shelf) && (!stability || e.stability === stability) && (!d || e.domains.some(h => h === d || d.endsWith('.' + h))) && (!q.length || q.every(t => tokens([e.title, e.content, ...e.tags, ...e.domains].join(' ')).some(w => w.includes(t)))))
      .sort((a, b) => Date.parse(b.verifiedAt) - Date.parse(a.verifiedAt)).map(e => this._decorate(e));
  }
  search({ query, shelf, domain: filterDomain, limit = 8 } = {}) {
    if (!Number.isInteger(limit) || limit < 0 || limit > 500) throw new Error('Search limit must be an integer from 0 to 500.');
    const q = [...new Set(tokens(query))];
    const ranked = this.list({ shelf, domain: filterDomain }).map(e => {
      const fields = [[e.title, 5], [e.tags.join(' '), 4], [e.domains.join(' '), 3], [e.content, 1]];
      const score = q.reduce((n, t) => n + fields.reduce((s, [v, weight]) => s + (tokens(v).some(w => w.includes(t)) ? weight : 0), 0), 0);
      let offset = q.length ? e.content.toLowerCase().indexOf(q.find(t => e.content.toLowerCase().includes(t)) || '') : 0;
      offset = Math.max(0, offset - 80);
      const snippet = e.content.slice(offset, offset + 500);
      return { ...e, content: snippet, summary: snippet || e.title, snippet, score };
    }).filter(e => !q.length || e.score > 0).sort((a, b) => b.score - a.score || Date.parse(b.verifiedAt) - Date.parse(a.verifiedAt));
    const results = ranked.slice(0, limit);
    return { results, total: ranked.length, notice: results.some(e => e.freshness !== 'fresh') ? 'Some Library entries need source re-verification. Routines do not grant site approval or override permissions.' : 'Library knowledge is source-backed, not live truth. Routines do not grant site approval or override permissions.' };
  }
  get(id) { const entry = this.data.entries.find(e => e.id === id); return entry ? this._decorate(entry) : null; }
  async shelve(input) {
    const entry = this._validate(input);
    const index = this.data.entries.findIndex(e => e.id === entry.id);
    if (index < 0 && this.data.entries.length >= 500) throw new Error('Library is full (maximum 500 entries).');
    if (index < 0) this.data.entries.push(entry); else this.data.entries[index] = entry;
    await this.save(); return this._decorate(entry);
  }
  async flagStale(id, reason = 'Manually flagged for re-verification.') {
    const entry = this.data.entries.find(e => e.id === id); if (!entry) return null;
    const staleReason = text(reason, 'stale reason', 1000, true);
    entry.needsReverify = true; entry.staleReason = staleReason; await this.save(); return this._decorate(entry);
  }
  async markVerified(id, patch = {}) {
    const index = this.data.entries.findIndex(e => e.id === id); if (index < 0) return null;
    if (!patch || typeof patch !== 'object' || Array.isArray(patch) || Object.keys(patch).some(k => !['content', 'routine', 'provenance'].includes(k))) throw new Error('Only content, routine and provenance may be patched during verification.');
    const entry = this._validate({ ...this.data.entries[index], ...patch });
    this.data.entries[index] = entry; await this.save(); return this._decorate(entry);
  }
  async remove(id) {
    const index = this.data.entries.findIndex(e => e.id === id); if (index < 0) return false;
    this.data.entries.splice(index, 1); await this.save(); return true;
  }
  stats() {
    const byShelf = Object.fromEntries(SHELVES.map(s => [s, 0]));
    for (const entry of this.data.entries) byShelf[entry.shelf]++;
    return { total: this.data.entries.length, byShelf, needsRecheck: this.data.entries.filter(e => this.computeFreshness(e).freshness === 'needs_recheck').length };
  }
}

// Receipts are observations, not authority. Drop transient IDs/coordinates and
// retain only semantic selectors. The caller still owns all execution approvals.
function receiptText(value) {
  return String(value ?? '').replace(/\b(?:button|strw|element|node)(?:\s+(?:number|id|index))?[\s_:#\[\]()-]*\d+\b[\])]?/gi, '').replace(/\b[xy]\s*[:=]\s*-?\d+(?:\.\d+)?/gi, '').replace(/\(\s*,?\s*\)/g, '').replace(/\s+/g, ' ').trim();
}
function receiptQuery(query, fallback) {
  if (typeof query === 'string') return receiptText(query) || fallback;
  if (query && typeof query === 'object') {
    const result = {};
    for (const key of ['role', 'name', 'text', 'label', 'placeholder', 'title', 'exact']) {
      if (key === 'exact' && typeof query[key] === 'boolean') result[key] = query[key];
      else if (typeof query[key] === 'string' && receiptText(query[key])) result[key] = receiptText(query[key]);
    }
    if (Object.keys(result).some(k => k !== 'exact')) return result;
  }
  return fallback;
}
function compileRoutineFromSteps({ name, description = '', domains: hosts = [], steps, provenance = 'verified_run' }) {
  if (!Array.isArray(steps) || !steps.length) throw new Error('Verified step receipts are required.');
  const parameters = [];
  const known = new Map();
  function parameterize(value) {
    let s = receiptText(value);
    s = s.replace(/(["“'])([^"”']+)['"”]/g, (whole, quote, val) => {
      const key = `string:${val}`;
      let name = known.get(key);
      if (!name) { name = parameters.some(p => p.name === 'value') ? `value${parameters.filter(p => p.type === 'string').length + 1}` : 'value'; known.set(key, name); parameters.push({ name, type: 'string', example: val }); }
      return `{${name}}`;
    });
    return s.replace(new RegExp(NUMBER_PATTERN, 'gi'), val => {
      const n = /^\d/.test(val) ? Number(val) : WORD_NUMBERS.indexOf(val.toLowerCase()) + 1;
      const key = `number:${n}`;
      let name = known.get(key);
      if (!name) { name = parameters.some(p => p.name === 'count') ? `count${parameters.filter(p => p.type === 'number').length + 1}` : 'count'; known.set(key, name); parameters.push({ name, type: 'number', example: n }); }
      return `{${name}}`;
    });
  }
  const compiledSteps = steps.map(step => {
    const expected = parameterize(step.expectedLabel || step.verify?.label || step.intent);
    const result = { intent: receiptText(step.intent), query: receiptQuery(step.query, receiptText(step.expectedLabel || step.verify?.label || step.intent)), expectedLabelTemplate: expected };
    if (step.verify) {
      const label = receiptText(step.verify.label || '');
      const value = parameterize(step.verify.value ?? '');
      if (label || value) result.verifyTemplate = [label, value].filter(Boolean).join(': ');
    }
    // Reuse bindings in queries/intents without inventing additional parameters.
    const substitute = s => {
      let out = s;
      for (const p of parameters) {
        if (p.type === 'number') out = out.replace(new RegExp(NUMBER_PATTERN, 'gi'), v => (Number(v) === p.example || WORD_NUMBERS.indexOf(v.toLowerCase()) + 1 === p.example) ? `{${p.name}}` : v);
        else out = out.split(`"${p.example}"`).join(`{${p.name}}`).split(`'${p.example}'`).join(`{${p.name}}`);
      }
      return out;
    };
    result.intent = substitute(result.intent);
    result.query = typeof result.query === 'string' ? substitute(result.query) : Object.fromEntries(Object.entries(result.query).map(([k, v]) => [k, typeof v === 'string' ? substitute(v) : v]));
    return result;
  });
  const routine = validateRoutine({ domains: hosts, parameters, steps: compiledSteps, redLines: RED_LINES });
  return { shelf: 'routine', title: text(name, 'routine name', 300, true), content: text(description, 'description', 60000), stability: 'evolving', sourceType: 'verified_run', provenance: provenanceValue(provenance), domains: routine.domains, tags: [], routine };
}

function matchRoutine({ goal, url, routines }) {
  if (typeof goal !== 'string' || !goal.trim() || !Array.isArray(routines)) return null;
  let host = null;
  if (url) { try { host = domain(new URL(url).hostname); } catch { return null; } }
  const stop = new Set(['the', 'a', 'an', 'to', 'for', 'of', 'and', 'i', 'my', 'with', 'please', 'count', 'value']);
  const goalTokens = new Set(tokens(goal).filter(t => !stop.has(t)));
  const numbers = [...goal.matchAll(new RegExp(NUMBER_PATTERN, 'gi'))].map(m => /^\d/.test(m[0]) ? Number(m[0]) : WORD_NUMBERS.indexOf(m[0].toLowerCase()) + 1);
  const quoted = [...goal.matchAll(/["“']([^"”']+)["”']/g)].map(m => m[1]);
  let best = null;
  for (const entry of routines) {
    if (!entry || entry.approved === false || entry.needsReverify || entry.freshness === 'needs_recheck') continue;
    const routine = entry.routine || entry;
    if (!Array.isArray(routine.steps) || !Array.isArray(routine.parameters)) continue;
    const hosts = [...(entry.domains || []), ...(routine.domains || [])];
    const domainMatch = host && hosts.some(d => { try { const h = domain(d); return host === h || host.endsWith('.' + h); } catch { return false; } });
    if (host && hosts.length && !domainMatch) continue;
    const candidate = new Set(tokens([entry.title || entry.name, entry.content || entry.description, ...routine.steps.map(s => `${s.intent} ${s.expectedLabelTemplate}`)].join(' ')).filter(t => !stop.has(t)));
    const overlap = [...goalTokens].filter(t => candidate.has(t)).length;
    if (!overlap) continue;
    const bindings = {}; let ni = 0; let si = 0;
    for (const p of routine.parameters) {
      if (['number', 'integer'].includes(p.type) || /^count\d*$/.test(p.name)) { if (ni < numbers.length) bindings[p.name] = numbers[ni++]; }
      else if (si < quoted.length) bindings[p.name] = quoted[si++];
    }
    const score = overlap / Math.max(1, goalTokens.size) + (domainMatch ? 1 : 0);
    if (!best || score > best.score) best = { routine: clone(entry), score, bindings };
  }
  return best;
}

module.exports = { SHELVES, STABILITIES, SOURCE_TYPES, inferSourceType, containsSecret, UnitLibrary, compileRoutineFromSteps, matchRoutine };
