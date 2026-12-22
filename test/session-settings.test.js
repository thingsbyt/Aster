'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  DEFAULT_SESSION_SETTINGS,
  ALLOWED_SESSION_KEYS,
  SessionSettings
} = require('../session-settings');

test('SessionSettings starts clean with 0 active overrides and only 5 allowed keys', () => {
  const ss = new SessionSettings();
  assert.deepEqual(ALLOWED_SESSION_KEYS, [
    'sandboxPython',
    'sandboxDraftSave',
    'blockNewSites',
    'readOnlyBrowsing',
    'approvalTimeoutSec'
  ]);
  const snap = ss.snapshot();
  assert.equal(snap.sandboxPython, false);
  assert.equal(snap.sandboxDraftSave, false);
  assert.equal(snap.blockNewSites, false);
  assert.equal(snap.readOnlyBrowsing, false);
  assert.equal(snap.approvalTimeoutSec, null);
  assert.equal(snap.activeCount, 0);
  assert.deepEqual(ss.get(), DEFAULT_SESSION_SETTINGS);
});

test('SessionSettings tracks activeCount, timer overrides, and reset cleanly', () => {
  const ss = new SessionSettings();
  assert.equal(ss.effectiveApprovalTimeout(60), 60);

  let snap = ss.update({ sandboxPython: true, sandboxDraftSave: true, approvalTimeoutSec: 30 });
  assert.equal(snap.activeCount, 3);
  assert.equal(ss.effectiveApprovalTimeout(60), 30);

  snap = ss.update({ approvalTimeoutSec: 0, readOnlyBrowsing: true, blockNewSites: true });
  assert.equal(snap.activeCount, 5);
  assert.equal(ss.effectiveApprovalTimeout(60), 0);

  snap = ss.update({ approvalTimeoutSec: 'default' });
  assert.equal(snap.approvalTimeoutSec, null);
  assert.equal(snap.activeCount, 4);
  assert.equal(ss.effectiveApprovalTimeout(120), 120);

  snap = ss.reset();
  assert.equal(snap.activeCount, 0);
  assert.deepEqual(ss.get(), DEFAULT_SESSION_SETTINGS);
});

test('SessionSettings rejects forbidden high-risk keys and invalid values', () => {
  const ss = new SessionSettings();
  for (const key of ['autoApprovePayments', 'autoApproveSubmits', 'autoApproveHostWrites', 'allowCheckout', 'disableSecurity']) {
    assert.throws(() => ss.update({ [key]: true }), /Unsupported or forbidden session setting/i);
  }
  assert.throws(() => ss.update({ sandboxPython: 'yes' }), /boolean/i);
  assert.throws(() => ss.update({ sandboxDraftSave: 1 }), /boolean/i);
  assert.throws(() => ss.update({ blockNewSites: null }), /boolean/i);
  assert.throws(() => ss.update({ readOnlyBrowsing: 'true' }), /boolean/i);
  assert.throws(() => ss.update({ approvalTimeoutSec: 45 }), /valid session approval timer/i);
  assert.throws(() => ss.update(['bad']), /must be an object/i);
  assert.equal(ss.activeCount(), 0);
});

test('Quick Session Settings UI and IPC wiring preserve session-only safety boundaries', () => {
  const root = path.resolve(__dirname, '..');
  const mainSrc = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
  const preloadSrc = fs.readFileSync(path.join(root, 'preload.js'), 'utf8');
  const htmlSrc = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const rendererSrc = fs.readFileSync(path.join(root, 'renderer.js'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(root, 'style.css'), 'utf8');

  assert.match(mainSrc, /const sessionSettings\s*=\s*new SessionSettings\(\)/);
  assert.match(mainSrc, /function sessionAutoApproveSiteAction\(/);
  assert.match(mainSrc, /if\s*\(sessionSettings\.get\(\)\.readOnlyBrowsing\)\s*return false;/);
  assert.match(mainSrc, /ipcMain\.handle\('get-session-settings'/);
  assert.match(mainSrc, /ipcMain\.handle\('set-session-settings'/);
  assert.match(mainSrc, /ipcMain\.handle\('reset-session-settings'/);
  assert.match(mainSrc, /sessionSettings\.get\(\)\.sandboxDraftSave/);

  assert.match(preloadSrc, /getSessionSettings:\s*\(\)\s*=>\s*ipcRenderer\.invoke\('get-session-settings'\)/);
  assert.match(preloadSrc, /setSessionSettings:\s*patch\s*=>\s*ipcRenderer\.invoke\('set-session-settings',\s*patch\)/);
  assert.match(preloadSrc, /resetSessionSettings:\s*\(\)\s*=>\s*ipcRenderer\.invoke\('reset-session-settings'\)/);

  for (const id of [
    'session-settings-btn',
    'session-settings-popover',
    'ss-sandbox-python',
    'ss-sandbox-draft',
    'ss-block-sites',
    'ss-readonly-web',
    'ss-approval-timeout',
    'ss-active-note',
    'ss-reset-btn'
  ]) {
    assert.ok(htmlSrc.includes(`id="${id}"`), `index.html missing #${id}`);
  }

  assert.match(rendererSrc, /const sessionSettingsUi=\(\(\)=>/);
  assert.match(rendererSrc, /if\(type==='session-settings'\)sessionSettingsUi\.render\(value\)/);
  assert.match(cssSrc, /\.session-settings-popover/);
  assert.match(cssSrc, /:root\[data-theme="dark"\] \.session-settings-popover/);
});
