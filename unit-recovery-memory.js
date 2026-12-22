'use strict';
// Electron main-process helper, not a tool, permission, model, recorder, or input driver.
// Host contract: only call these methods for safely inspected native ranges, and only
// pass readbacks from the authorized, unchanged control. Numeric consistency is not
// authentication: never ingest chat, renderer IPC, tool arguments, or arbitrary tool output.
const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const path = require('node:path');
const { createHmac, randomBytes, randomUUID } = require('node:crypto');
const { isIP } = require('node:net');

const FILE = 'unit-recovery-memory.v1.json';
const GROUPS = ['coarse', 'fine', 'continuous'];
const TIERS = ['none', 'candidate', 'supported'];
const MAX_BYTES = 512, MAX_RUNS = 8, MAX_TRIALS = 8, MAX_CORRECTIONS = 2;
const neutral = () => ({policy:'neutral', tier:'none', guidance:null});
const empty = () => ({version:1, lessons:{coarse:'none', fine:'none', continuous:'none'}, challenged:{coarse:false, fine:false, continuous:false}});
const finite = Number.isFinite;
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const has = (x, key) => Object.hasOwn(x, key);
const inRange = (x, d) => finite(x) && x >= d.min && x <= d.max;
function domain(d) {
  if (!object(d) || !finite(d.min) || !finite(d.max) || d.max <= d.min || !finite(d.max - d.min) || !inRange(d.before, d)) return null;
  if (d.step === null) return 'continuous';
  if (!finite(d.step) || d.step <= 0) return null;
  const intervals = (d.max - d.min) / d.step;
  return finite(intervals) && intervals >= 1 ? intervals <= 10 ? 'coarse' : 'fine' : null;
}
function same(a, b, d) {
  if (!inRange(a, d) || !inRange(b, d)) return false;
  if (a === b) return true;
  // Roundoff only, never one slider step or a motor/controller's success tolerance.
  const tolerance = Math.min(4 * Number.EPSILON * Math.max(Math.abs(a), Math.abs(b)), (d.max - d.min) * 1e-9, d.step === null ? Infinity : d.step / 8);
  return Math.abs(a - b) <= tolerance;
}
function validGoal(d) {
  if (!domain(d) || !inRange(d.target, d)) return false;
  if (d.step === null) return true;
  // Use the actual initial allowed value as the lattice anchor rather than assuming
  // min was supplied as an HTML attribute. Abstain on unattainable/ambiguous targets.
  const delta = (d.target - d.before) / d.step, steps = Math.round(delta);
  const rounding = Math.min(1e-6, 8 * Number.EPSILON * Math.max(1, Math.abs(delta), Math.abs(d.before / d.step), Math.abs(d.target / d.step)));
  return Number.isSafeInteger(steps) && Math.abs(delta - steps) <= rounding;
}

// Ephemeral review; it may be shown to the user but is NEVER written to this store.
function reviewRange(r) {
  const valid = validGoal(r), sane = x => valid && inRange(x, r);
  const attemptsOK = object(r) && Array.isArray(r.attempts) && r.attempts.length <= MAX_CORRECTIONS && r.attempts.every(x => object(x) && (x.value === null || sane(x.value)));
  const first = sane(r?.first) ? r.first : null, final = sane(r?.final) ? r.final : null;
  const attempts = attemptsOK ? r.attempts : [];
  const out = {kind:'native-range', requested:finite(r?.target) ? r.target : null, before:sane(r?.before) ? r.before : null,
    first, mismatch:first === null ? null : !same(first, r.target, r), corrections:attemptsOK ? attempts.length : null,
    correction:attemptsOK && attempts.length ? 'value-guided pointer adjustment' : null,
    final, verified:false, outcome:'unresolved', evidence:'none', reason:'missing or inconsistent observations'};
  if (!valid || !attemptsOK) return out;
  if (same(r.before, r.target, r)) {
    if (first === null && !attempts.length && final !== null && same(final, r.target, r))
      return {...out, verified:true, outcome:'already-at-target', reason:'goal was already met; no repair demonstrated'};
    return out;
  }
  if (first === null || final === null || attempts.some(x => x.value === null)) return out;
  const end = attempts.length ? attempts.at(-1).value : first;
  if (!same(end, final, r)) return {...out, reason:'last readback and final value disagree'};
  if (!out.mismatch) {
    if (attempts.length) return out; // unnecessary further motion is not evidence for this tactic
    return {...out, verified:true, outcome:'matched-first', evidence:'no-added-benefit', reason:'first point drag reached the goal without correction'};
  }
  if (!attempts.length) return {...out, verified:true, outcome:'not-matched', reason:'point drag missed; no repair was attempted'};
  if (attempts.slice(0, -1).some(x => same(x.value, r.target, r))) return out; // unexplained motion after a target hit
  if (same(final, r.target, r)) return {...out, verified:true, outcome:'repaired', evidence:'benefit', reason:'initial readback missed; a bounded correction reached the goal'};
  return {...out, verified:true, outcome:'not-matched', evidence:'counterexample', reason:'goal still missed after a measured correction'};
}

// Map only the numeric fields of the typed pointer backend receipt. No page/model
// string, end_fraction, coordinate, label, reason or claimed success establishes a hit.
function pointerFacts(raw) {
  if (!object(raw) || raw.action !== 'drag' || !['matched', 'not_matched'].includes(raw.status) ||
      !Array.isArray(raw.attempts) || raw.attempts.length > 1 + MAX_CORRECTIONS ||
      raw.corrections !== Math.max(0, raw.attempts.length - 1)) return null;
  const d = {min:raw.min, max:raw.max, step:raw.step, target:raw.requested, before:raw.before, first:raw.first_after, attempts:[], final:raw.after};
  if (!validGoal(d) || (!raw.attempts.length && d.first !== null)) return null;
  let previous = d.before;
  for (let i = 0; i < raw.attempts.length; i++) {
    const a = raw.attempts[i];
    if (!object(a) || !same(a.before, previous, d) || !inRange(a.after, d) || (i === 0 && !same(a.after, d.first, d))) return null;
    previous = a.after;
    if (i) d.attempts.push({value:a.after});
  }
  return d;
}

function siteGroup(host, salt) {
  // Deliberate undercount for multipart public suffixes (no stale PSL shipped here).
  // Hostnames only, not URLs or page identity. This is diversity of site groups,
  // not proof of independent ownership. No local or IP fixture 'sites' get credit.
  if (typeof host !== 'string' || host.length > 254) return null;
  const name = host.toLowerCase().replace(/\.$/, '');
  if (isIP(name) || name.length > 253) return null;
  const parts = name.split('.');
  if (parts.length < 2 || !/^[a-z][a-z0-9-]*$/.test(parts.at(-1)) || ['local', 'localhost', 'internal', 'arpa', 'invalid'].includes(parts.at(-1)) ||
      parts.some(x => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(x))) return null;
  const digest = value => createHmac('sha256', salt).update(value).digest('hex');
  return {bucket:digest(parts.slice(-2).join('.')), exact:digest(name)};
}
function stateOK(s) {
  const exact = (x, keys) => object(x) && keys.length === Object.keys(x).length && keys.every(k => has(x, k));
  return exact(s, ['version', 'lessons', 'challenged']) && s.version === 1 && exact(s.lessons, GROUPS) && exact(s.challenged, GROUPS) &&
    GROUPS.every(g => TIERS.includes(s.lessons[g]) && typeof s.challenged[g] === 'boolean' && (s.lessons[g] !== 'none' || !s.challenged[g]));
}
async function readState(file) {
  let handle;
  try {
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_BYTES) return null;
    handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0));
    const actual = await handle.stat();
    if (!actual.isFile() || actual.size > MAX_BYTES || actual.dev !== stat.dev || actual.ino !== stat.ino) return null;
    const bytes = Buffer.alloc(MAX_BYTES + 1); let n = 0;
    while (n < bytes.length) {
      const {bytesRead} = await handle.read(bytes, n, bytes.length - n, n); if (!bytesRead) break; n += bytesRead;
    }
    if (n > MAX_BYTES) return null;
    const parsed = JSON.parse(bytes.toString('utf8', 0, n)); return stateOK(parsed) ? parsed : null;
  } catch (error) { if (error.code === 'ENOENT') return empty(); return null; }
  finally { if (handle) await handle.close().catch(() => {}); }
}
async function replaceState(folder, file, state, enabled) {
  const bytes = JSON.stringify(state) + '\n';
  if (!stateOK(state) || Buffer.byteLength(bytes) > MAX_BYTES) throw new Error('Invalid aggregate state.');
  if (!enabled()) return false;
  await fs.mkdir(folder, {recursive:true, mode:0o700});
  // Defend against a destination changed to a special file since load. Never open
  // the destination for writing: rename a fully written same-directory exclusive temp.
  try { const s = await fs.lstat(file); if (!s.isFile() || s.isSymbolicLink() || s.size > MAX_BYTES) throw new Error('Unsafe destination.'); }
  catch (e) { if (e.code !== 'ENOENT') throw e; }
  const tmp = path.join(folder, `.unit-recovery-${randomUUID()}.tmp`); let handle, created = false;
  try {
    handle = await fs.open(tmp, 'wx', 0o600); created = true;
    await handle.writeFile(bytes, 'utf8'); await handle.sync(); await handle.close(); handle = null;
    if (!enabled()) return false;
    await fs.rename(tmp, file); created = false; return true;
  } finally { if (handle) await handle.close().catch(() => {}); if (created) await fs.unlink(tmp).catch(() => {}); }
}
const newWitnesses = () => Object.fromEntries(GROUPS.map(k => [k, {positive:null, negative:null}]));
const independent = (a, b) => a && b && a.run !== b.run && a.site !== b.site;
const noReview = () => reviewRange(null);

class RecoveryMemory {
  constructor(folder, {enabled = () => true} = {}) {
    if (typeof folder !== 'string' || !folder || typeof enabled !== 'function') throw new TypeError('Expected a profile directory and enabled callback.');
    this.folder = folder; this.file = path.join(folder, FILE); this.enabled = enabled;
    this.state = empty(); this.witnesses = newWitnesses(); this.salt = randomBytes(32);
    this.runs = new Map(); this.tickets = new WeakMap(); this.queue = Promise.resolve(); this.loaded = false; this.loading = null;
    this.epoch = 0; this.resetting = null; this.resetFailed = false; this.wasEnabled = null;
  }
  _on() {
    let on = false; try { on = this.enabled() === true; } catch {}
    // If the host observes opt-out, no live token or site witness from before the
    // opt-out may later be redeemed. The saved aggregate itself remains until forget.
    if (!on && this.wasEnabled === true) this._invalidate();
    this.wasEnabled = on; return on;
  }
  async load() {
    if (!this._on() || this.loaded || this.resetting || this.resetFailed) return this;
    const epoch = this.epoch;
    if (!this.loading) this.loading = readState(this.file).then(value => {
      if (value && this.epoch === epoch && this._on()) { this.state = value; this.loaded = true; }
      return this; // Unreadable/unknown version: leave file alone and fail closed.
    }).finally(() => { this.loading = null; });
    return this.loading;
  }
  beginRun() {
    // Exact opaque identity plus an internal CSPRNG id, never accepted from the model.
    const token = Object.freeze({});
    if (this.runs.size >= MAX_RUNS) this.endRun(this.runs.keys().next().value);
    this.runs.set(token, {id:randomUUID(), trials:new Set(), seen:new Map()}); return token;
  }
  endRun(token) {
    const r = this.runs.get(token); if (!r) return false;
    for (const t of r.trials) this.tickets.delete(t); this.runs.delete(token); return true;
  }
  cancelTrial(t) {
    const trial = this.tickets.get(t); if (!trial) return false;
    this.runs.get(trial.run)?.trials.delete(t); this.tickets.delete(t); return true;
  }
  _ready(run) { return this._on() && this.loaded && !this.resetting && !this.resetFailed && this.runs.has(run); }
  _advice(run, host, d, group) {
    if (!group || !this._ready(run) || !siteGroup(host, this.salt) || this.runs.get(run).seen.has(group)) return neutral();
    const tier = this.state.lessons[group]; if (tier === 'none' || this.state.challenged[group]) return neutral();
    const prefix = tier === 'supported' ? 'Independent prior run/site-group readbacks supported' : 'A prior verified repair suggests';
    return {policy:'goal-aware', tier, guidance:`${prefix} using the goal-aware drag for a native range of this resolution. Only if the user requested a specific value here, consider browse visual_pointer drag with target_value; obtain a fresh view, follow existing approvals, and verify the observed final value. This suggestion is not permission or proof of completion.`};
  }
  // A non-acting, fixed vocabulary recommendation before any action. No numerical
  // goal needed, but a real host-observed native numeric range is required by caller.
  adviseRange(run, host, d) {
    if (object(d) && has(d, 'target') && (!validGoal(d) || same(d.before, d.target, d))) return neutral();
    return this._advice(run, host, d, domain(d));
  }
  _issue(run, host, fields, advice) {
    const choice = Object.freeze(advice), r = this.runs.get(run), site = siteGroup(host, this.salt);
    if (!this._ready(run) || !site || !finite(fields.target)) return choice;
    if (r.trials.size >= MAX_TRIALS) this.cancelTrial(r.trials.values().next().value);
    this.tickets.set(choice, {run, site:site.exact, fields}); r.trials.add(choice); return choice;
  }
  choose(run, host, d) {
    if (!validGoal(d)) return Object.freeze(neutral());
    // Private copy of scalar inputs only; changed domains/targets cannot redeem it.
    const fields = {target:d.target, min:d.min, max:d.max, step:d.step, before:d.before};
    return this._issue(run, host, fields, this.adviseRange(run, host, d));
  }
  // Use when the host knows the requested target but won't learn the numeric domain
  // until the pointer tool inspects the native control. No classification or advice yet.
  beginPointer(run, host, requested) { return this._issue(run, host, {target:requested}, neutral()); }
  async observePointer(run, host, raw, ticket) {
    const facts = pointerFacts(raw), result = await this.observe(run, host, facts, ticket);
    if (!facts && object(raw) && raw.action === 'drag') {
      // Preserve the intended goal and real scalar readbacks for an honest unresolved
      // review, but NEVER treat an unsupported or inconsistent chain as a repair.
      const r = reviewRange({min:raw.min, max:raw.max, step:raw.step, before:raw.before, target:raw.requested, first:raw.first_after, final:raw.after});
      result.review = {...r, verified:false, evidence:'none', outcome:'unresolved', reason:'native-range receipt unavailable or inconsistent'};
    }
    return result;
  }
  async observe(run, host, facts, ticket) {
    const review = facts ? reviewRange(facts) : noReview(), trial = this.tickets.get(ticket);
    const base = {review, tier:'none', learned:false, change:'none', counted:false, independent:false, challenged:false};
    if (trial) this.cancelTrial(ticket); // consume synchronously, even on a bad/missing receipt
    const r = this.runs.get(run), g = domain(facts), site = siteGroup(host, this.salt);
    if (!this._ready(run) || !g || !site || !trial || trial.run !== run || trial.site !== site.exact ||
        !Object.entries(trial.fields).every(([k,v]) => facts[k] === v)) return base;
    if (review.evidence === 'none') return {...base, tier:this.state.lessons[g], challenged:this.state.challenged[g]};
    const sign = review.evidence === 'benefit' ? 'positive' : 'negative';
    // Serialize commit/visibility; a write failure cannot leave a new usable lesson in RAM.
    const apply = async () => {
      if (!this._ready(run)) return base;
      const old = this.state.lessons[g], prev = r.seen.get(g), w = {...this.witnesses[g]}, witness = {site:site.bucket, run:r.id};
      const oldChallenge = this.state.challenged[g], result = {...base, tier:old, challenged:oldChallenge};
      if (prev === sign || prev === 'mixed') return result;
      let next = old, challenged = oldChallenge, seen = sign;
      if (prev && prev !== sign) {
        // Conflicting results within one run aren't two independent trials. Invalidate
        // its outstanding witness but don't promote/revoke based on the contradiction.
        if (w.positive?.run === r.id) w.positive = null;
        if (w.negative?.run === r.id) w.negative = null;
        seen = 'mixed';
        if (old !== 'none') challenged = true;
      } else if (sign === 'positive') {
        w.negative = null; challenged = false;
        if (old === 'none') next = 'candidate';
        else if (old === 'candidate' && independent(w.positive, witness)) next = 'supported';
        if (old === 'none' || !w.positive) w.positive = witness;
        if (next === 'supported') w.positive = null;
      } else {
        w.positive = null; challenged = old !== 'none';
        if (old !== 'none' && independent(w.negative, witness)) { next = 'none'; challenged = false; w.negative = null; }
        else if (old !== 'none' && !w.negative) w.negative = witness;
      }
      if (next !== old || challenged !== oldChallenge) {
        const snapshot = {version:1, lessons:{...this.state.lessons, [g]:next}, challenged:{...this.state.challenged, [g]:challenged}};
        try { if (!await replaceState(this.folder, this.file, snapshot, () => this._ready(run))) return base; }
        catch { return {...result, change:'storage-unavailable'}; }
        this.state = snapshot;
      }
      this.witnesses[g] = w; r.seen.set(g, seen);
      const change = next !== old ? (next === 'none' ? 'revoked' : next) : challenged !== oldChallenge ? (challenged ? 'challenged' : 'restored') : 'none';
      return {...result, tier:next, challenged, learned:change !== 'none', change, counted:!prev, independent:change === 'supported' || change === 'revoked'};
    };
    const job = this.queue.then(apply); this.queue = job.catch(() => {}); return job;
  }
  _invalidate() {
    this.epoch++; this.runs.clear(); this.tickets = new WeakMap(); this.witnesses = newWitnesses();
    this.salt.fill(0); this.salt = randomBytes(32);
  }
  // Explicit trusted settings action, not a model tool or automatic behavior. It
  // works with automatic memory off and unlinks ONLY this versioned aggregate. A
  // queued write that already reached the OS must finish before deletion. Stale
  // loads and all pre-forget run/ticket identities are invalid even on failure.
  forget() {
    if (this.resetting) return this.resetting;
    this._invalidate();
    const loading = this.loading;
    const job = this.queue.then(async () => {
      if (loading) await loading.catch(() => {});
      try { await fs.unlink(this.file); }
      catch (e) { if (e.code !== 'ENOENT') {
        this.resetFailed = true;
        throw new Error('Could not forget the local recovery lesson file. It may remain on disk and return after restart. Recovery advice is paused here until clearing succeeds.');
      } }
      this._invalidate(); this.state = empty(); this.loaded = true; this.resetFailed = false;
      return {forgotten:true};
    });
    this.resetting = job.finally(() => { this.resetting = null; });
    this.queue = this.resetting.catch(() => {});
    return this.resetting;
  }
  // Fixed fields only. This summary never exports a witness, URL, run, policy text or sample.
  summary() {
    if (!this._on() || !this.loaded || this.resetting || this.resetFailed) return {...empty().lessons};
    return Object.fromEntries(GROUPS.map(g => [g, this.state.challenged[g] ? 'challenged' : this.state.lessons[g]]));
  }
}
module.exports = {RecoveryMemory, reviewRange};
