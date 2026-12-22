'use strict';

const { normalizeApprovalTimeoutSec, isValidApprovalTimeoutSec } = require('./approval-timer');

const DEFAULT_SESSION_SETTINGS = Object.freeze({
  sandboxPython: false,
  sandboxDraftSave: false,
  blockNewSites: false,
  readOnlyBrowsing: false,
  approvalTimeoutSec: null
});

const ALLOWED_SESSION_KEYS = Object.freeze(Object.keys(DEFAULT_SESSION_SETTINGS));

class SessionSettings {
  constructor() {
    this.state = { ...DEFAULT_SESSION_SETTINGS };
  }

  get() {
    return { ...this.state };
  }

  activeCount() {
    let n = 0;
    if (this.state.sandboxPython) n++;
    if (this.state.sandboxDraftSave) n++;
    if (this.state.blockNewSites) n++;
    if (this.state.readOnlyBrowsing) n++;
    if (this.state.approvalTimeoutSec !== null) n++;
    return n;
  }

  snapshot() {
    return {
      ...this.state,
      activeCount: this.activeCount()
    };
  }

  effectiveApprovalTimeout(savedDefaultSec) {
    if (this.state.approvalTimeoutSec !== null) {
      return normalizeApprovalTimeoutSec(this.state.approvalTimeoutSec);
    }
    return normalizeApprovalTimeoutSec(savedDefaultSec);
  }

  update(patch = {}) {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      throw new Error('Session settings update must be an object.');
    }
    for (const key of Object.keys(patch)) {
      if (!ALLOWED_SESSION_KEYS.includes(key)) {
      throw new Error(`Unsupported or forbidden session setting: "${key}". Use the wallet checkbox in Session for payment access.`);
      }
    }
    if (patch.sandboxPython !== undefined) {
      if (typeof patch.sandboxPython !== 'boolean') throw new Error('sandboxPython must be boolean.');
      this.state.sandboxPython = patch.sandboxPython;
    }
    if (patch.sandboxDraftSave !== undefined) {
      if (typeof patch.sandboxDraftSave !== 'boolean') throw new Error('sandboxDraftSave must be boolean.');
      this.state.sandboxDraftSave = patch.sandboxDraftSave;
    }
    if (patch.blockNewSites !== undefined) {
      if (typeof patch.blockNewSites !== 'boolean') throw new Error('blockNewSites must be boolean.');
      this.state.blockNewSites = patch.blockNewSites;
    }
    if (patch.readOnlyBrowsing !== undefined) {
      if (typeof patch.readOnlyBrowsing !== 'boolean') throw new Error('readOnlyBrowsing must be boolean.');
      this.state.readOnlyBrowsing = patch.readOnlyBrowsing;
    }
    if (patch.approvalTimeoutSec !== undefined) {
      if (patch.approvalTimeoutSec === null || patch.approvalTimeoutSec === '' || patch.approvalTimeoutSec === 'default') {
        this.state.approvalTimeoutSec = null;
      } else {
        const num = Number(patch.approvalTimeoutSec);
        if (!isValidApprovalTimeoutSec(num)) {
          throw new Error('Choose a valid session approval timer (default, 0, 30, 60, or 120 seconds).');
        }
        this.state.approvalTimeoutSec = num;
      }
    }
    return this.snapshot();
  }

  reset() {
    this.state = { ...DEFAULT_SESSION_SETTINGS };
    return this.snapshot();
  }
}

module.exports = {
  DEFAULT_SESSION_SETTINGS,
  ALLOWED_SESSION_KEYS,
  SessionSettings
};
