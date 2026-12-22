const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const {
  APPROVAL_TIMEOUT_OPTIONS,
  DEFAULT_APPROVAL_TIMEOUT_SEC,
  normalizeApprovalTimeoutSec,
  isValidApprovalTimeoutSec,
  ApprovalTimer,
  formatApprovalSkipMessage
} = require('../approval-timer');
const { SiteGate } = require('../site-gate');
const { Store } = require('../store');

function createFakeClock(startMs = 1_000_000) {
  let nowMs = startMs;
  let nextId = 1;
  const intervals = new Map();
  return {
    now: () => nowMs,
    setIntervalFn: (fn, ms) => {
      const id = nextId++;
      intervals.set(id, { fn, ms, nextAt: nowMs + ms });
      return id;
    },
    clearIntervalFn: id => {
      intervals.delete(id);
    },
    activeCount: () => intervals.size,
    advance(ms) {
      const target = nowMs + ms;
      while (true) {
        let soonest = null;
        for (const [id, entry] of intervals.entries()) {
          if (entry.nextAt <= target && (!soonest || entry.nextAt < soonest.entry.nextAt)) {
            soonest = { id, entry };
          }
        }
        if (!soonest) break;
        nowMs = soonest.entry.nextAt;
        soonest.entry.nextAt = nowMs + soonest.entry.ms;
        soonest.entry.fn();
      }
      nowMs = target;
    }
  };
}

test('normalizeApprovalTimeoutSec validates allowed options and defaults to 60s', () => {
  assert.deepEqual([...APPROVAL_TIMEOUT_OPTIONS], [0, 30, 60, 120]);
  assert.equal(DEFAULT_APPROVAL_TIMEOUT_SEC, 60);
  assert.equal(normalizeApprovalTimeoutSec(undefined), 60);
  assert.equal(normalizeApprovalTimeoutSec(null), 60);
  assert.equal(normalizeApprovalTimeoutSec('30'), 30);
  assert.equal(normalizeApprovalTimeoutSec(0), 0);
  assert.equal(normalizeApprovalTimeoutSec(120), 120);
  assert.equal(normalizeApprovalTimeoutSec(45), 60);
  assert.equal(normalizeApprovalTimeoutSec(-5), 60);
  assert.equal(isValidApprovalTimeoutSec(60), true);
  assert.equal(isValidApprovalTimeoutSec(0), true);
  assert.equal(isValidApprovalTimeoutSec(45), false);
  assert.equal(isValidApprovalTimeoutSec('60'), false);
});

test('ApprovalTimer counts down and expires fail-closed once', () => {
  const clock = createFakeClock();
  const ticks = [];
  const expires = [];
  const timer = new ApprovalTimer({
    timeoutSec: 30,
    tickMs: 250,
    now: clock.now,
    setIntervalFn: clock.setIntervalFn,
    clearIntervalFn: clock.clearIntervalFn,
    onTick: s => ticks.push(s),
    onExpire: e => expires.push(e)
  });

  const initial = timer.start();
  assert.equal(initial.enabled, true);
  assert.equal(initial.paused, false);
  assert.equal(initial.remainingSec, 30);
  assert.equal(clock.activeCount(), 1);

  clock.advance(10_000);
  assert.equal(timer.remainingSec(), 20);
  assert.equal(expires.length, 0);

  clock.advance(20_000);
  assert.equal(expires.length, 1);
  assert.deepEqual(expires[0], { timedOut: true, timeoutSec: 30 });
  assert.equal(timer.state().expired, true);
  assert.equal(timer.state().remainingSec, 0);
  assert.equal(clock.activeCount(), 0);

  // Advancing further never fires a second expire
  clock.advance(60_000);
  assert.equal(expires.length, 1);
  assert.ok(ticks.some(t => t.remainingSec === 20));
  assert.equal(ticks.at(-1).remainingSec, 0);
});

test('ApprovalTimer pause freezes countdown indefinitely and resume finishes remaining time', () => {
  const clock = createFakeClock();
  const expires = [];
  const timer = new ApprovalTimer({
    timeoutSec: 60,
    tickMs: 250,
    now: clock.now,
    setIntervalFn: clock.setIntervalFn,
    clearIntervalFn: clock.clearIntervalFn,
    onExpire: e => expires.push(e)
  });

  timer.start();
  clock.advance(15_000);
  assert.equal(timer.remainingSec(), 45);

  const paused = timer.pause();
  assert.equal(paused.paused, true);
  assert.equal(paused.remainingSec, 45);
  assert.equal(clock.activeCount(), 0);

  // Even after 10 minutes paused, it must never expire
  clock.advance(600_000);
  assert.equal(expires.length, 0);
  assert.equal(timer.remainingSec(), 45);

  const resumed = timer.togglePause();
  assert.equal(resumed.paused, false);
  assert.equal(resumed.remainingSec, 45);
  assert.equal(clock.activeCount(), 1);

  clock.advance(44_000);
  assert.equal(expires.length, 0);
  assert.equal(timer.remainingSec(), 1);

  clock.advance(1_000);
  assert.equal(expires.length, 1);
  assert.deepEqual(expires[0], { timedOut: true, timeoutSec: 60 });
});

test('ApprovalTimer stop prevents expiry and timeoutSec=0 disables timer', () => {
  const clock = createFakeClock();
  const expires = [];
  const active = new ApprovalTimer({
    timeoutSec: 30,
    tickMs: 250,
    now: clock.now,
    setIntervalFn: clock.setIntervalFn,
    clearIntervalFn: clock.clearIntervalFn,
    onExpire: e => expires.push(e)
  });
  active.start();
  clock.advance(10_000);
  active.stop();
  clock.advance(120_000);
  assert.equal(expires.length, 0);
  assert.equal(clock.activeCount(), 0);

  const disabled = new ApprovalTimer({
    timeoutSec: 0,
    now: clock.now,
    setIntervalFn: clock.setIntervalFn,
    clearIntervalFn: clock.clearIntervalFn,
    onExpire: e => expires.push(e)
  });
  const state = disabled.start();
  assert.equal(state.enabled, false);
  assert.equal(state.remainingSec, null);
  clock.advance(600_000);
  assert.equal(expires.length, 0);
  assert.equal(clock.activeCount(), 0);
});

test('formatApprovalSkipMessage instructs agent to continue with alternative approved sources', () => {
  const siteTimeout = formatApprovalSkipMessage({ kind: 'site', target: 'llmcheck.net', timedOut: true, timeoutSec: 60 });
  assert.match(siteTimeout, /llmcheck\.net/);
  assert.match(siteTimeout, /60s/);
  assert.match(siteTimeout, /auto-skipped/i);
  assert.match(siteTimeout, /already-approved sites/i);

  const siteBlocked = formatApprovalSkipMessage({ kind: 'site', target: 'llmcheck.net', blockedSession: true });
  assert.match(siteBlocked, /blocked for this session/i);
  assert.match(siteBlocked, /already-approved sites/i);

  const actionTimeout = formatApprovalSkipMessage({ kind: 'action', target: 'clicking “Search”', timedOut: true, timeoutSec: 30 });
  assert.match(actionTimeout, /30s/);
  assert.match(actionTimeout, /alternative approved/i);
});

test('SiteGate tracks fail-closed timeout and block-new-sites outcomes cleanly', async () => {
  const domains = ['apple.com'];
  let prompts = 0;
  let nextReply = { approved: false, timedOut: true, timeoutSec: 60 };
  const gate = new SiteGate({
    list: () => domains,
    add: async d => domains.push(d),
    ask: async () => { prompts++; return nextReply; }
  });

  // 1. Timeout fails closed, never adds domain, records timeout reason, prevents immediate re-prompt
  assert.equal(await gate.authorize('https://llmcheck.net/bench'), false);
  assert.equal(domains.includes('llmcheck.net'), false);
  assert.equal(prompts, 1);
  const whyTimeout = gate.reasonFor('https://llmcheck.net/bench');
  assert.equal(whyTimeout.timedOut, true);
  assert.equal(whyTimeout.timeoutSec, 60);
  assert.equal(await gate.authorize('https://llmcheck.net/other'), false);
  assert.equal(prompts, 1);

  // Clear denial resets outcome
  gate.clearDenial('llmcheck.net');
  assert.equal(gate.reasonFor('https://llmcheck.net/'), null);

  // 2. Block new sites for this session silences future unlisted prompts while preserving approved sites
  nextReply = { approved: false, blockedSession: true, timedOut: false, timeoutSec: 60 };
  assert.equal(await gate.authorize('https://unlisted.example/a'), false);
  assert.equal(gate.blockNewSites, true);
  assert.equal(prompts, 2);
  assert.equal(gate.reasonFor('https://unlisted.example/a').blockedSession, true);

  assert.equal(await gate.authorize('https://another.example/b'), false);
  assert.equal(prompts, 2);
  assert.equal(await gate.authorize('https://apple.com/mac-studio/'), true);
});

test('Store persists approvalTimeoutSec and rejects invalid timeout values', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'fieldwork-approval-timer-'));
  try {
    let s = await new Store(dir).load();
    assert.equal(s.list().settings.approvalTimeoutSec, 60);

    for (const sec of [30, 120, 0, 60]) {
      await s.setApprovalTimeoutSec(sec);
      s = await new Store(dir).load();
      assert.equal(s.list().settings.approvalTimeoutSec, sec);
    }

    await assert.rejects(s.setApprovalTimeoutSec(15), /valid approval timeout/i);
    await assert.rejects(s.setApprovalTimeoutSec(-10), /valid approval timeout/i);
    await assert.rejects(s.setApprovalTimeoutSec('never'), /valid approval timeout/i);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Review modal, settings UI, and main IPC channels are wired consistently', async () => {
  const root = path.resolve(__dirname, '..');
  const [reviewHtml, reviewJs, reviewPreload, indexHtml, preloadJs, rendererJs, mainJs] = await Promise.all([
    fs.readFile(path.join(root, 'review.html'), 'utf8'),
    fs.readFile(path.join(root, 'review.js'), 'utf8'),
    fs.readFile(path.join(root, 'review-preload.js'), 'utf8'),
    fs.readFile(path.join(root, 'index.html'), 'utf8'),
    fs.readFile(path.join(root, 'preload.js'), 'utf8'),
    fs.readFile(path.join(root, 'renderer.js'), 'utf8'),
    fs.readFile(path.join(root, 'main.js'), 'utf8')
  ]);

  assert.match(reviewHtml, /id="timer-bar"/);
  assert.match(reviewHtml, /id="timer-pause"/);
  assert.match(reviewHtml, /id="block-new-sites"/);
  assert.match(reviewPreload, /review-timer-state/);
  assert.match(reviewPreload, /review-timer/);
  assert.match(reviewJs, /block-new-sites/);
  assert.match(reviewJs, /timerAction/);

  assert.match(indexHtml, /id="approval-timeout"/);
  assert.match(preloadJs, /setApprovalTimeout/);
  assert.match(rendererJs, /approval-timeout/);
  assert.match(mainJs, /set-approval-timeout/);
  assert.match(mainJs, /review-timer/);
  assert.match(mainJs, /allowBlockNewSites:true/);
});
