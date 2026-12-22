const APPROVAL_TIMEOUT_OPTIONS = Object.freeze([0, 30, 60, 120]);
const DEFAULT_APPROVAL_TIMEOUT_SEC = 60;

function normalizeApprovalTimeoutSec(value) {
  if (value === undefined || value === null || value === '') return DEFAULT_APPROVAL_TIMEOUT_SEC;
  const n = typeof value === 'number' ? value : Number(value);
  return APPROVAL_TIMEOUT_OPTIONS.includes(n) ? n : DEFAULT_APPROVAL_TIMEOUT_SEC;
}

function isValidApprovalTimeoutSec(value) {
  return typeof value === 'number' && APPROVAL_TIMEOUT_OPTIONS.includes(value);
}

class ApprovalTimer {
  constructor({
    timeoutSec = DEFAULT_APPROVAL_TIMEOUT_SEC,
    tickMs = 250,
    onTick = null,
    onExpire = null,
    now = () => Date.now(),
    setIntervalFn = setInterval,
    clearIntervalFn = clearInterval
  } = {}) {
    this.timeoutSec = normalizeApprovalTimeoutSec(timeoutSec);
    this.enabled = this.timeoutSec > 0;
    this.tickMs = Math.max(20, Number(tickMs) || 250);
    this.onTick = typeof onTick === 'function' ? onTick : null;
    this.onExpire = typeof onExpire === 'function' ? onExpire : null;
    this.now = now;
    this.setIntervalFn = setIntervalFn;
    this.clearIntervalFn = clearIntervalFn;
    this.remainingMs = this.enabled ? this.timeoutSec * 1000 : 0;
    this.deadline = null;
    this.paused = false;
    this.started = false;
    this.stopped = false;
    this.expired = false;
    this.handle = null;
    this.lastPublishedSec = null;
  }

  remainingSec() {
    if (!this.enabled) return null;
    if (this.expired) return 0;
    const ms = this.paused || !this.started || this.deadline === null
      ? this.remainingMs
      : Math.max(0, this.deadline - this.now());
    return Math.ceil(ms / 1000);
  }

  state() {
    return {
      enabled: this.enabled,
      paused: this.paused,
      stopped: this.stopped,
      expired: this.expired,
      timeoutSec: this.timeoutSec,
      remainingSec: this.remainingSec()
    };
  }

  _emit(force = false) {
    if (!this.onTick) return;
    const snap = this.state();
    if (!force && snap.remainingSec === this.lastPublishedSec && !snap.paused && !snap.expired) return;
    this.lastPublishedSec = snap.remainingSec;
    this.onTick(snap);
  }

  _clearTimer() {
    if (this.handle !== null) {
      this.clearIntervalFn(this.handle);
      this.handle = null;
    }
  }

  _schedule() {
    this._clearTimer();
    if (!this.enabled || this.paused || this.stopped || this.expired) return;
    this.handle = this.setIntervalFn(() => this._tick(), this.tickMs);
  }

  _tick() {
    if (!this.enabled || this.paused || this.stopped || this.expired) return;
    const left = Math.max(0, this.deadline - this.now());
    this.remainingMs = left;
    if (left <= 0) {
      this.expired = true;
      this.stopped = true;
      this._clearTimer();
      this._emit(true);
      if (this.onExpire) this.onExpire({ timedOut: true, timeoutSec: this.timeoutSec });
      return;
    }
    this._emit(false);
  }

  start() {
    if (this.stopped || this.expired || this.started) return this.state();
    this.started = true;
    if (!this.enabled) {
      this._emit(true);
      return this.state();
    }
    this.deadline = this.now() + this.remainingMs;
    this._emit(true);
    this._schedule();
    return this.state();
  }

  pause() {
    if (!this.enabled || this.stopped || this.expired || this.paused) return this.state();
    if (this.started && this.deadline !== null) {
      this.remainingMs = Math.max(0, this.deadline - this.now());
    }
    this.paused = true;
    this.deadline = null;
    this._clearTimer();
    this._emit(true);
    return this.state();
  }

  resume() {
    if (!this.enabled || this.stopped || this.expired || !this.paused) return this.state();
    this.paused = false;
    if (this.started) {
      if (this.remainingMs <= 0) {
        this.expired = true;
        this.stopped = true;
        this._emit(true);
        if (this.onExpire) this.onExpire({ timedOut: true, timeoutSec: this.timeoutSec });
        return this.state();
      }
      this.deadline = this.now() + this.remainingMs;
      this._emit(true);
      this._schedule();
    } else {
      this._emit(true);
    }
    return this.state();
  }

  togglePause() {
    return this.paused ? this.resume() : this.pause();
  }

  stop() {
    if (this.stopped) return;
    this.stopped = true;
    this._clearTimer();
  }
}

function formatApprovalSkipMessage({
  kind = 'action',
  target = '',
  timeoutSec = DEFAULT_APPROVAL_TIMEOUT_SEC,
  timedOut = false,
  blockedSession = false
} = {}) {
  const cleanTarget = String(target || '').trim();
  const sec = Number.isFinite(Number(timeoutSec)) && Number(timeoutSec) > 0 ? Math.round(Number(timeoutSec)) : DEFAULT_APPROVAL_TIMEOUT_SEC;

  if (kind === 'site') {
    if (blockedSession) {
      return 'New site requests are blocked for this session. Do not request unlisted sites again; continue the task using already-approved sites and alternative approved sources.';
    }
    if (timedOut) {
      const label = cleanTarget ? `for ${cleanTarget} ` : '';
      return `Approval ${label}timed out after ${sec}s while the user was away (auto-skipped safely; never auto-approved). Do not retry this site; continue the task using already-approved sites and alternative approved sources.`;
    }
    const label = cleanTarget || 'this site';
    return `The user declined ${label} for this session. Do not request it again; continue using already-approved sites and alternative approved sources.`;
  }

  if (kind === 'action') {
    if (timedOut) {
      const label = cleanTarget ? `for ${cleanTarget} ` : '';
      return `Approval ${label}timed out after ${sec}s while the user was away (auto-skipped safely; never auto-approved). Continue using alternative approved sources or read-only steps without repeating this prompt.`;
    }
    return cleanTarget ? `The user did not approve ${cleanTarget}.` : 'The user did not approve this action.';
  }

  if (timedOut) {
    const label = cleanTarget ? `for ${cleanTarget} ` : '';
    return `Approval ${label}timed out after ${sec}s while the user was away (auto-skipped safely; never auto-approved). Continue without applying or running it and note what was skipped.`;
  }
  return cleanTarget ? `The user declined ${cleanTarget}.` : 'The user declined this request.';
}

module.exports = {
  APPROVAL_TIMEOUT_OPTIONS,
  DEFAULT_APPROVAL_TIMEOUT_SEC,
  normalizeApprovalTimeoutSec,
  isValidApprovalTimeoutSec,
  ApprovalTimer,
  formatApprovalSkipMessage
};
