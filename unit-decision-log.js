'use strict';

const MAX_LOG_ENTRIES = 200;
const VALID_OUTCOMES = new Set(['allowed', 'blocked', 'paused', 'warning']);

const REDACT_SECRET_RE = /(?:sk-[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,}|xox[baprs]-[A-Za-z0-9-]{12,}|Bearer\s+[A-Za-z0-9._~+/-]{12,}|-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----)/gi;

function redactDecisionText(value, maxLen = 220) {
  const clean = String(value == null ? '' : value)
    .replace(REDACT_SECRET_RE, '[redacted]')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean;
}

function csvSafeCell(value) {
  let str = String(value == null ? '' : value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

class DecisionLog {
  constructor(options = {}) {
    this.maxEntries = Number.isInteger(options.maxEntries) && options.maxEntries > 0
      ? options.maxEntries
      : MAX_LOG_ENTRIES;
    this.entries = [];
    this._seq = 0;
  }

  record(input = {}) {
    const rawOutcome = String(input.outcome || 'allowed').toLowerCase();
    const outcome = VALID_OUTCOMES.has(rawOutcome) ? rawOutcome : 'allowed';
    const entry = {
      id: `dec-${++this._seq}`,
      timestamp: typeof input.timestamp === 'string' && input.timestamp ? input.timestamp : new Date().toISOString(),
      outcome,
      gate: redactDecisionText(input.gate || 'Harness', 60),
      tool: redactDecisionText(input.tool || '', 60),
      target: redactDecisionText(input.target || '', 120),
      reason: redactDecisionText(input.reason || '', 240),
      step: Number.isFinite(Number(input.step)) ? Number(input.step) : null
    };
    this.entries.push(entry);
    while (this.entries.length > this.maxEntries) {
      this.entries.shift();
    }
    return entry;
  }

  counts() {
    const c = { total: this.entries.length, allowed: 0, blocked: 0, paused: 0, warning: 0 };
    for (const e of this.entries) {
      if (Object.prototype.hasOwnProperty.call(c, e.outcome)) c[e.outcome]++;
    }
    return c;
  }

  list(options = {}) {
    const outcome = typeof options.outcome === 'string' ? options.outcome.toLowerCase() : 'all';
    const search = typeof options.search === 'string' ? options.search.trim().toLowerCase() : '';
    const limit = Number.isInteger(options.limit) && options.limit > 0 ? options.limit : this.maxEntries;
    const matched = [];
    for (let i = this.entries.length - 1; i >= 0; i--) {
      const e = this.entries[i];
      if (outcome && outcome !== 'all' && e.outcome !== outcome) continue;
      if (search) {
        const hay = `${e.gate} ${e.tool} ${e.target} ${e.reason} ${e.outcome}`.toLowerCase();
        if (!hay.includes(search)) continue;
      }
      matched.push(e);
      if (matched.length >= limit) break;
    }
    return matched;
  }

  snapshot(options = {}) {
    return {
      counts: this.counts(),
      entries: this.list(options)
    };
  }

  clear() {
    const cleared = this.entries.length;
    this.entries = [];
    return cleared;
  }

  toCsv(options = {}) {
    const rows = this.list(options);
    const header = ['timestamp', 'outcome', 'gate', 'tool', 'target', 'reason', 'step'];
    const lines = [header.join(',')];
    for (const r of rows) {
      lines.push([
        csvSafeCell(r.timestamp),
        csvSafeCell(r.outcome),
        csvSafeCell(r.gate),
        csvSafeCell(r.tool),
        csvSafeCell(r.target),
        csvSafeCell(r.reason),
        csvSafeCell(r.step == null ? '' : r.step)
      ].join(','));
    }
    return lines.join('\r\n') + '\r\n';
  }
}

module.exports = {
  DecisionLog,
  MAX_LOG_ENTRIES,
  redactDecisionText,
  csvSafeCell
};
