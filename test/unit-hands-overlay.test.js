'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  OVERLAY_WORLD,
  sanitizeLabel,
  normalizePoint,
  buildOverlayScript,
  showHandsOverlay,
  clearHandsOverlay
} = require('../unit-hands-overlay');
const { TrapRadar } = require('../unit-trap-radar');
const { UnitControlSession } = require('../unit-control-surface');
const { buildUnitSystemPrompt } = require('../system-prompt');
const { runUnitAgent } = require('../unit-loop');

test('unit-hands-overlay normalizes points, sanitizes labels, and renders isolated pointer-events:none scripts', async () => {
  assert.deepEqual(normalizePoint({ x: 1.4, y: -0.2 }), { mode: 'norm', x: 1, y: 0 });
  assert.deepEqual(normalizePoint({ px: 420.6, py: 180.2 }), { mode: 'px', x: 421, y: 180 });
  assert.equal(normalizePoint({}), null);
  assert.equal(sanitizeLabel('  Section B\n\tRow J  '), 'Section B Row J');

  const calls = [];
  const wc = {
    isDestroyed: () => false,
    async executeJavaScriptInIsolatedWorld(world, scripts, userGesture) {
      calls.push({ world, code: scripts[0].code, userGesture });
      return { shown: true };
    }
  };
  await showHandsOverlay(wc, { x: 0.5, y: 0.4, action: 'move', label: 'Section B' });
  await clearHandsOverlay(wc);

  assert.equal(calls.length, 2);
  assert.equal(calls[0].world, OVERLAY_WORLD);
  assert.equal(calls[0].userGesture, false);
  assert.match(calls[0].code, /pointer-events:none!important/);
  assert.match(calls[0].code, /aria-hidden/);
  assert.match(calls[0].code, /i · Hovering: Section B/);
  assert.match(calls[1].code, /"clear":true/);
});

test('buildUnitSystemPrompt distinguishes safe exploration from buying/committing and encourages visual_pointer', () => {
  const prompt = buildUnitSystemPrompt('{}', { level: 'L1-lean', meterHint: true });
  assert.match(prompt, /Explore vs\. commit/i);
  assert.match(prompt, /visual_pointer/);
  assert.match(prompt, /pointer_action="move"/);
  assert.match(prompt, /Never click Checkout, Buy, Pay, Place Order, Submit, Send, or Delete/i);
});

test('TrapRadar clearLoopHistory resets consecutive stall history without clearing recorded trap telemetry', () => {
  const radar = new TrapRadar();
  radar.observeStep({ url: 'https://ticketmaster.com/event/1', scopeKind: 'page', textFingerprint: 'same text' });
  radar.observeStep({ url: 'https://ticketmaster.com/event/1', scopeKind: 'page', textFingerprint: 'same text' });
  radar.clearLoopHistory();
  const third = radar.observeStep({ url: 'https://ticketmaster.com/event/1', scopeKind: 'page', textFingerprint: 'same text' });
  assert.equal(third.trapped, false);
  assert.equal(radar.snapshot().totalTraps, 0);
});

test('UnitControlSession.click waits through post-click navigation loading before snapshotting Search results', async () => {
  let url = 'https://example.com/';
  let loading = false;
  let loadTicks = 0;
  const listeners = new Map();
  const wc = {
    isDestroyed: () => false,
    isLoadingMainFrame: () => {
      if (!loading) return false;
      loadTicks++;
      if (loadTicks >= 3) {
        loading = false;
        url = 'https://example.com/search?q=Christmas';
        for (const fn of listeners.get('did-start-navigation') || []) fn({ isMainFrame: true });
      }
      return loading;
    },
    on(ev, fn) { if (!listeners.has(ev)) listeners.set(ev, []); listeners.get(ev).push(fn); },
    removeListener() {}
  };
  const renderer = async (_wc, op) => {
    if (op === 'read') return { url, title: 'Home', text: 'Home', controls: [{ number: 1, text: 'Search' }], control_scope: { kind: 'page', label: '', total: 1, truncated: false }, links: [], images: [], fields: [], selects: [] };
    if (op === 'prepare') return { target: 'Search', href: null, formTarget: null, point: { x: 0.5, y: 0.2 } };
    if (op === 'dispatch') { loading = true; return { sent: true }; }
    return {};
  };
  const session = new UnitControlSession({
    current: () => true,
    location: () => ({ view: 'v1', wc, url, preview: false }),
    destinations: () => {},
    domains: () => ['example.com'],
    review: async () => true,
    wait: async () => {},
    renderer
  });
  await session.read(0);
  const out = JSON.parse(await session.click({ expected_label: 'Search' }, async () => JSON.stringify({ url, title: 'Search results', text: 'A Charlie Brown Christmas', links: [], controls: [] })));
  assert.equal(out.url, 'https://example.com/search?q=Christmas');
  assert.equal(out.title, 'Search results');
  assert.equal(out.unit_action.status, 'dispatched');
});

test('Unit loop logs click_control by expected_label (never undefined), survives ask_user/distinct read_page without Trap Radar false kill, and wraps partial stops with real findings', async () => {
  const activities = [];
  let turn = 0;
  const script = [
    { tool_calls: [{ id: 'c1', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'read_page' }) } }] },
    { tool_calls: [{ id: 'c2', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'read_page', query: 'seating' }) } }] },
    { tool_calls: [{ id: 'c3', type: 'function', function: { name: 'ask_user', arguments: JSON.stringify({ question: 'Which show?' }) } }] },
    { tool_calls: [{ id: 'c4', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'read_page' }) } }] },
    { tool_calls: [{ id: 'c5', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'click_control', expected_label: 'Section D Row J' }) } }] },
    { content: 'Found Section D Row J at $45.22 for A Charlie Brown Christmas.' }
  ];
  const fetchFn = async () => ({ ok: true, status: 200, body: {} });
  const readCompletion = async () => script[Math.min(turn++, script.length - 1)];
  const samePage = JSON.stringify({
    url: 'https://www.ticketmaster.com/event/1',
    title: 'A Charlie Brown Christmas',
    text: 'Section D Row J $45.22 · Section B Row J $49.05',
    controls: [{ number: 1, text: 'Section D Row J' }],
    control_scope: { kind: 'page', label: '', total: 1, truncated: false },
    links: []
  });
  const res = await runUnitAgent({
    endpoint: 'http://127.0.0.1:8080/v1',
    model: 'test-model',
    control: { hasPending: () => false, takeDirections: () => [], beginRequest: () => new AbortController().signal, endRequest: () => {} },
    activeSignal: new AbortController().signal,
    profileJson: '{}',
    fetchFn,
    readCompletion,
    getViewUrl: () => 'https://www.ticketmaster.com/event/1',
    event: (type, val) => { if (type === 'activity') activities.push(String(val)); },
    runLegacyTool: async (name) => {
      if (name === 'ask_user') return 'A Charlie Brown Christmas';
      return samePage;
    }
  }, 'Find good seats for A Charlie Brown Christmas');

  assert.match(res.answer, /Section D Row J/);
  assert.ok(activities.some(a => /Checking .Section D Row J. against the current page/.test(a)), 'expected label in activity');
  assert.ok(!activities.some(a => a.includes('Requesting approval')), 'only the host can report a real approval prompt');
  assert.ok(!activities.some(a => a.includes('undefined')), 'must never print click control undefined');
  assert.ok(!activities.some(a => a.includes('zero-progress loop')), 'must not false-kill across distinct queries + ask_user');
});
