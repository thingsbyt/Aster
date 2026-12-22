'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { BrowserProgress, BROWSER_PROGRESS_DOM_SCRIPT } = require('../browser-progress');
const { progressQuestion } = require('../attachment-edit');
const { runUnitAgent } = require('../unit-loop');

const observe = (g, i, url = 'https://example.com/search', state = i % 2 ? 'open' : 'closed') =>
  g.observe({ url, state, name: i % 2 ? 'visual_pointer' : 'view_page' });

test('detects a calendar form cycling despite alternating screenshots and clicks, then stops repeated recovery', () => {
  const g = new BrowserProgress();
  let r;
  for (let i = 0; i < 12; i++) r = observe(g, i);
  assert.equal(r, 'recover');
  for (let i = 0; i < 12; i++) r = observe(g, i);
  assert.equal(r, 'stop');
});

test('does not mistake changing form fields or navigation for a stuck browser', () => {
  const g = new BrowserProgress();
  for (let i = 0; i < 25; i++) assert.equal(observe(g, i, 'https://example.com/search', String(i)), null);
  for (let i = 0; i < 11; i++) assert.equal(observe(g, i, 'https://example.com/other'), null);
});

test('does not stop a long read-only inspection', () => {
  const g = new BrowserProgress();
  for (let i = 0; i < 30; i++) assert.equal(g.observe({ url: 'https://example.com', state: 'same', name: 'read_page' }), null);
});

test('routes specific progress questions to an answer but leaves mixed directions intact', () => {
  for (const q of ['did you look at flights and the concert and stuff?', 'Have you actually found prices?', 'What did you find?']) {
    assert.equal(progressQuestion(q), true, q);
  }
  for (const q of ['did you look at it and go search again?', 'open the form', 'what is happening on reddit?']) {
    assert.equal(progressQuestion(q), false, q);
  }
});

test('Shakedown Fix #15A: BROWSER_PROGRESS_DOM_SCRIPT captures styled hidden radio checked state and ARIA toggles while excluding sensitive inputs', () => {
  function makeEl({ tag = 'input', type = '', name = '', id = '', value = '', checked = false, text = '', visible = true, attrs = {} } = {}) {
    return {
      tagName: tag.toUpperCase(),
      type,
      name,
      id,
      value,
      checked,
      autocomplete: attrs.autocomplete || '',
      innerText: text,
      title: attrs.title || '',
      getBoundingClientRect: () => (visible ? { width: 80, height: 32 } : { width: 0, height: 0 }),
      getAttribute: k => (Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null)
    };
  }

  function evalDom({ radioOnceChecked, radioMonthlyChecked, ariaPressed, includeSensitiveChecked = true }) {
    const monthlyBtn = makeEl({ tag: 'button', text: 'Monthly', attrs: { 'aria-pressed': String(ariaPressed) } });
    const radioOnce = makeEl({ type: 'radio', name: 'frequency', id: 'freq-once', value: 'once', checked: radioOnceChecked, visible: false });
    const radioMonthly = makeEl({ type: 'radio', name: 'frequency', id: 'freq-monthly', value: 'monthly', checked: radioMonthlyChecked, visible: false });
    const secretCb = makeEl({ type: 'checkbox', name: 'save_credit_card', id: 'cc-save', value: 'yes', checked: includeSensitiveChecked, visible: true });
    const allInputs = [radioOnce, radioMonthly, secretCb];

    const ctx = {
      location: { pathname: '/donate' },
      scrollY: 0,
      getComputedStyle: () => ({ display: 'block', visibility: 'visible' }),
      document: {
        title: 'Make your donation now',
        querySelectorAll: selector => {
          if (selector.includes('[role="radio"]')) return [monthlyBtn];
          if (selector === 'input,select,textarea') return allInputs;
          if (selector.includes(':checked')) return allInputs.filter(el => el.checked);
          return [];
        }
      }
    };
    return vm.runInNewContext(BROWSER_PROGRESS_DOM_SCRIPT, ctx);
  }

  const before = evalDom({ radioOnceChecked: true, radioMonthlyChecked: false, ariaPressed: false });
  const afterRadio = evalDom({ radioOnceChecked: false, radioMonthlyChecked: true, ariaPressed: false });
  const afterAria = evalDom({ radioOnceChecked: true, radioMonthlyChecked: false, ariaPressed: true });

  assert.notEqual(before, afterRadio, 'styled hidden radio checked change must alter DOM progress fingerprint');
  assert.notEqual(before, afterAria, 'aria-pressed change must alter DOM progress fingerprint');
  assert.doesNotMatch(before, /save_credit_card|cc-save/i, 'sensitive inputs must remain excluded from progress fingerprint');

  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(mainSrc, /const \{BrowserProgress,BROWSER_PROGRESS_DOM_SCRIPT\}=require\('\.\/browser-progress'\)/);
  assert.match(mainSrc, /wc\.executeJavaScript\(BROWSER_PROGRESS_DOM_SCRIPT\)/);
});

test('Shakedown Fix #15B: clicking a styled radio (Monthly) with changed BrowserProgress hash does not trigger false Page DOM has not changed stall', async () => {
  const url = 'https://donate.wikimedia.org/w/index.php?title=Special:LandingPage';
  const samePageJson = JSON.stringify({
    url,
    title: 'Make your donation now - Wikimedia Foundation',
    text: 'Donation form text unchanged when radio switches.',
    control_scope: { kind: 'page', label: '', total: 16, truncated: false },
    controls: [{ number: 1, text: 'Once' }, { number: 2, text: 'Monthly' }]
  });

  async function runSequence(changeStateOnClick) {
    let domHash = 'hash-once';
    let turn = 0;
    const events = [];
    const script = [
      { content: '', tool_calls: [{ id: 't1', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'open_site', domain: 'donate.wikimedia.org' }) } }] },
      { content: '', tool_calls: [{ id: 't2', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'read_page' }) } }] },
      { content: '', tool_calls: [{ id: 't3', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'click_control', number: 2, expected_label: 'Monthly' }) } }] },
      { content: 'Selected Monthly successfully.' }
    ];

    await runUnitAgent({
      endpoint: 'http://127.0.0.1:8080/v1',
      model: 'test-model',
      control: { hasPending: () => false, takeDirections: () => [], beginRequest: () => new AbortController().signal, endRequest: () => {} },
      activeSignal: new AbortController().signal,
      profileJson: '{}',
      event: (type, value) => events.push({ type, value }),
      getViewUrl: () => url,
      checkBrowserProgress: async () => ({ url, state: domHash }),
      fetchFn: async () => ({ ok: true, status: 200, body: {} }),
      readCompletion: async () => script[Math.min(turn++, script.length - 1)],
      runLegacyTool: async name => {
        if (name === 'click_control' && changeStateOnClick) domHash = 'hash-monthly';
        return samePageJson;
      }
    }, 'Open donate.wikimedia.org and select Monthly.');

    return events.filter(e => e.type === 'activity' && /Page DOM has not changed/i.test(String(e.value || '')));
  }

  const withStateChange = await runSequence(true);
  assert.equal(withStateChange.length, 0, 'changing radio checked-state hash must prevent premature Page DOM has not changed stall');

  const withoutStateChange = await runSequence(false);
  assert.equal(withoutStateChange.length, 1, 'true zero-change loop must still trigger Page DOM has not changed');
});

test('Shakedown Fix #16: finishPartial wrap-up prompt explicitly states harness auto-pause and not a user stop command', async () => {
  const url = 'https://donate.wikimedia.org/w/index.php?title=Special:LandingPage';
  const samePageJson = JSON.stringify({
    url,
    title: 'Make your donation now',
    text: 'Static unchanged content.',
    control_scope: { kind: 'page', label: '', total: 2, truncated: false },
    controls: [{ number: 1, text: 'Monthly' }]
  });
  let turn = 0;
  const capturedBodies = [];
  const script = [
    { content: '', tool_calls: [{ id: 'a1', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'open_site', domain: 'donate.wikimedia.org' }) } }] },
    { content: '', tool_calls: [{ id: 'a2', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'read_page' }) } }] },
    { content: '', tool_calls: [{ id: 'a3', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'click_control', number: 1, expected_label: 'Monthly' }) } }] },
    { content: '', tool_calls: [{ id: 'a4', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'read_page' }) } }] },
    { content: '', tool_calls: [{ id: 'a5', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'read_page' }) } }] },
    { content: '', tool_calls: [{ id: 'a6', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'read_page' }) } }] },
    { content: 'The harness paused automatically after repeated unchanged reads.' }
  ];

  await runUnitAgent({
    endpoint: 'http://127.0.0.1:8080/v1',
    model: 'test-model',
    control: { hasPending: () => false, takeDirections: () => [], beginRequest: () => new AbortController().signal, endRequest: () => {} },
    activeSignal: new AbortController().signal,
    profileJson: '{}',
    getViewUrl: () => url,
    checkBrowserProgress: async () => ({ url, state: 'same-hash' }),
    fetchFn: async (_u, opts) => {
      capturedBodies.push(JSON.parse(opts.body));
      return { ok: true, status: 200, body: {} };
    },
    readCompletion: async () => script[Math.min(turn++, script.length - 1)],
    runLegacyTool: async () => samePageJson
  }, 'Inspect donate.wikimedia.org.');

  const wrapReq = capturedBodies.find(b => b.tool_choice === 'none');
  assert.ok(wrapReq, 'expected finishPartial synthesis request on stall');
  const wrapMsg = String(wrapReq.messages.at(-1)?.content || '');
  assert.match(wrapMsg, /Harness auto-pause/i);
  assert.match(wrapMsg, /user did NOT ask you to stop/i);
  assert.match(wrapMsg, /Do not claim the user asked you to stop/i);
});
