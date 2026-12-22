'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { Readable } = require('node:stream');

const { makeInspector, binding } = require('../pointer-inspection');
const { runVisualPointer } = require('../feedback-pointer');
const { UnitControlSession } = require('../unit-control-surface');
const { fixture, base } = require('./unit-control-dom-fixture.cjs');
const { classifyBlockedFrame, classifyVerificationBlock } = require('../unit-trap-radar');
const { SiteGate } = require('../site-gate');
const { runUnitAgent } = require('../unit-loop');
const { readCompletion } = require('../stream');
const { RunControl } = require('../run-control');

test('visual_pointer inspection blocks payment/commit buttons and card inputs', async () => {
  const rect = { left: 10, right: 180, top: 10, bottom: 50, width: 170, height: 40 };
  const style = { writingMode: 'horizontal-tb', direction: 'ltr', transform: 'none', scale: 'none', translate: 'none', rotate: 'none', appearance: 'auto' };
  const mkNode = (tag, attrs = {}, innerText = '') => ({
    tagName: tag.toUpperCase(),
    localName: tag.toLowerCase(),
    attrs: { ...attrs },
    id: attrs.id || '',
    innerText,
    type: attrs.type || '',
    labels: [],
    form: null,
    shadowRoot: null,
    parentElement: null,
    isContentEditable: false,
    getBoundingClientRect: () => ({ ...rect }),
    hasAttribute: k => k in attrs,
    getAttribute: k => attrs[k] ?? null,
    closest(q) { return q === 'form' || q === '[inert]' ? null : this; },
    matches: () => false
  });

  let activeEl = mkNode('button', { id: 'btn-pay' }, 'Credit/Debit Card');
  const ctx = vm.createContext({
    document: { elementFromPoint: () => activeEl, getElementById: () => null },
    location: { origin: 'https://donate.example', href: 'https://donate.example/give' },
    performance: { timeOrigin: 100 },
    window: { visualViewport: { scale: 1, offsetLeft: 0, offsetTop: 0 } },
    getComputedStyle: () => style
  });
  ctx.document.defaultView = { getComputedStyle: () => style };
  const target = {
    executeJavaScriptInIsolatedWorld: async (_id, scripts) => JSON.parse(JSON.stringify(vm.runInContext(scripts[0].code, ctx)))
  };
  const read = makeInspector(target, 500);

  const [cardBtn] = await read([{ x: 40, y: 25 }]);
  assert.equal(cardBtn.blocked, true);

  activeEl = mkNode('button', { id: 'btn-once' }, 'One-time');
  const [onceBtn] = await read([{ x: 40, y: 25 }]);
  assert.equal(onceBtn.blocked, false);
  assert.equal(onceBtn.requiresExplicitApproval, false);

  activeEl = mkNode('input', { type: 'text', name: 'card_number', autocomplete: 'cc-number' }, '');
  const [cardInput] = await read([{ x: 40, y: 25 }]);
  assert.equal(cardInput.blocked, true);

  assert.notEqual(binding({ ...onceBtn, requiresExplicitApproval: false }), binding({ ...onceBtn, requiresExplicitApproval: true }));
});

test('runVisualPointer refuses older payment review markers even with explicit approval on Full Interactive domains', async () => {
  const url = 'https://donate.example/give';
  const bounds = { width: 400, height: 160 };
  const sent = [];
  const reviewCalls = [];
  let reviewAnswer = false;
  const target = Object.assign(new EventEmitter(), {
    getURL: () => url,
    getZoomFactor: () => 1,
    focus() {},
    isDestroyed: () => false,
    sendInputEvent(e) { sent.push(e); }
  });
  const view = { getVisible: () => true, getBounds: () => bounds, webContents: target };
  const snap = { at: Date.now(), view, url, width: bounds.width, height: bounds.height, image: bounds };

  const makeRow = () => ({
    blocked: false,
    requiresExplicitApproval: true,
    label: 'Donate $5',
    tag: 'BUTTON',
    id: 'donate-btn',
    name: '',
    type: 'submit',
    frames: [],
    frameIds: [],
    node: 1,
    control: 1,
    formTarget: url,
    href: null,
    disabled: false,
    shadowHost: false,
    box: [20, 20, 160, 50],
    range: null
  });

  const makeOpts = () => ({
    args: { action: 'click', x: 50, y: 30 },
    snap,
    view,
    isPreview: false,
    siteGate: { allowed: () => true, inScope: () => true, authDenied: () => false },
    getAutoDomains: () => ['donate.example'],
    ownerValid: () => true,
    inspectFactory: () => async pts => pts.map(makeRow),
    capture: async () => {},
    publish: () => {},
    activity: () => {},
    review: async (msg, detail, opts) => { reviewCalls.push({ msg, detail, opts }); return reviewAnswer; },
    consume: () => {}
  });

  reviewAnswer = true;
  for(const action of ['click','hold','move','scroll','drag']){
    const opts=makeOpts();Object.assign(opts.args,{action,delta_y:50,end_x:60,end_y:30});
    await assert.rejects(runVisualPointer(opts),/sensitive/);
  }
  assert.equal(reviewCalls.length,0);
  assert.equal(sent.length,0);
});

test('unit-control-dom safeRect accepts native bound <label> hit on styled radios while still blocking clickjacking overlays', async () => {
  const f = fixture();
  const radio = f.el('input', { type: 'radio', id: 'freq-once', name: 'frequency', value: 'once' });
  const label = f.el('label', { for: 'freq-once' }, 'Once');
  const overlay = f.el('div', { id: 'evil-overlay' }, 'Win a prize');
  f.doc.body.append(radio, label, overlay);

  // Styled radio: visually covered by its own bound <label>
  f.doc.hit = label;
  const stableView = {};
  const session = new UnitControlSession({
    current: () => true,
    location: () => ({ view: stableView, wc: f.wc, url: base, preview: false }),
    destinations: () => {},
    domains: () => ['fixture.example'],
    review: async () => true,
    capture: async () => {},
    activity: () => {}
  });

  await session.read();
  const res = JSON.parse(await session.click({ expected_label: 'Once' }, async () => JSON.stringify({ url: base, title: 'Ok', text: 'Once selected', controls: [] })));
  assert.equal(radio.clicks, 1);
  assert.equal(res.unit_action?.status, 'dispatched');

  // Unrelated occluder covering the radio MUST still fail closed!
  f.doc.hit = overlay;
  await session.read();
  await assert.rejects(
    () => session.click({ expected_label: 'Once' }, async () => '{}'),
    /obscured/i
  );
  assert.equal(radio.clicks, 1);
});

test('classifyBlockedFrame classifies payment vs verification frames and SiteGate.allowPaymentFrame keeps AI locked out', async () => {
  const adyen = classifyBlockedFrame({
    resourceType: 'subFrame',
    url: 'https://checkoutshopper-live.adyen.com/checkoutshopper/securedfields/v1/securedFields.html',
    initiator: 'https://donate.wikimedia.org/w/index.php?title=Special:LandingPage'
  });
  assert.deepEqual(adyen, {
    kind: 'payment',
    provider: 'Adyen',
    domain: 'checkoutshopper-live.adyen.com',
    allowDomain: 'adyen.com',
    pageHost: 'donate.wikimedia.org',
    resourceType: 'subFrame'
  });
  assert.equal(classifyVerificationBlock({
    resourceType: 'subFrame',
    url: 'https://checkoutshopper-live.adyen.com/checkoutshopper/securedfields/v1/securedFields.html'
  }), null);

  for (const [url, expected] of [
    ['https://js.stripe.com/v3/elements-inner-card.html', 'Stripe'],
    ['https://www.paypal.com/smart/buttons?client-id=abc', 'PayPal'],
    ['https://assets.braintreegateway.com/web/3.90/html/hosted-fields-frame.min.html', 'Braintree'],
    ['https://applepay.cdn-apple.com/jsapi/v1/apple-pay-sdk.js', 'Apple Pay'],
    ['https://pay.google.com/gp/p/js/pay.js', 'Google Pay'],
    ['https://web.squarecdn.com/v1/square.js', 'Square'],
    ['https://centinelapi.cardinalcommerce.com/V2/Cruise/StepUp', '3-D Secure']
  ]) {
    const hit = classifyBlockedFrame({ resourceType: url.endsWith('.js') ? 'script' : 'subFrame', url, initiator: 'https://shop.example' });
    assert.equal(hit?.kind, 'payment', url);
    assert.equal(hit?.provider, expected, url);
  }

  const domains = ['donate.wikimedia.org', 'other.example'];
  let prompts = 0;
  const gate = new SiteGate({
    list: () => domains,
    add: async d => domains.push(d),
    ask: async () => { prompts++; return false; }
  });

  // Blocked before human allows payment frame
  assert.equal(await gate.decide({
    resourceType: 'subFrame',
    url: 'https://checkoutshopper-live.adyen.com/securedfields.html',
    initiatorOrigin: 'https://donate.wikimedia.org'
  }), false);

  // Human clicks Allow Adyen frame for donate.wikimedia.org
  gate.allowPaymentFrame('adyen.com', 'donate.wikimedia.org');

  // Allowed ONLY as subFrame on donate.wikimedia.org
  assert.equal(await gate.decide({
    resourceType: 'subFrame',
    url: 'https://checkoutshopper-live.adyen.com/securedfields.html',
    initiatorOrigin: 'https://donate.wikimedia.org'
  }), true);

  // NEVER added to approved Sites (AI tools & visual_pointer stay locked out!)
  assert.equal(gate.allowed('https://checkoutshopper-live.adyen.com/'), false);
  assert.equal(domains.includes('adyen.com'), false);

  // NEVER allowed on an unrelated approved site
  assert.equal(await gate.decide({
    resourceType: 'subFrame',
    url: 'https://checkoutshopper-live.adyen.com/securedfields.html',
    initiatorOrigin: 'https://other.example'
  }), false);

  // NEVER allows mainFrame navigation without explicit site approval
  assert.equal(await gate.decide({
    resourceType: 'mainFrame',
    url: 'https://checkoutshopper-live.adyen.com/'
  }), false);
  assert.equal(prompts, 1);

  gate.clearPaymentFrames();
  assert.equal(await gate.decide({
    resourceType: 'subFrame',
    url: 'https://checkoutshopper-live.adyen.com/securedfields.html',
    initiatorOrigin: 'https://donate.wikimedia.org'
  }), false);
});

test('runUnitAgent records redirected open_site requestedUrl so citing the pre-redirect URL avoids unverifiedLinks false positives', async () => {
  const recorded = [];
  let turn = 0;
  const sse = events => {
    const chunks = events.map(e => `data: ${JSON.stringify(e)}\n\n`);
    chunks.push('data: [DONE]\n\n');
    return new Response(Readable.toWeb(Readable.from(chunks.map(c => Buffer.from(c, 'utf8')))), {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream' }
    });
  };
  const control = new RunControl();
  const result = await runUnitAgent({
    endpoint: 'http://127.0.0.1:8080/v1',
    model: 'test-model',
    modelContext: 32768,
    modelOutputLimit: 2048,
    getSettings: () => ({ thinking: 'low', reasoningBudget: 0, outputTokens: 2048 }),
    control,
    activeSignal: control.signal,
    taskRequest: 'Check donate.wikimedia.org',
    history: [],
    profileJson: '{}',
    readCompletion,
    fetchFn: async () => {
      turn++;
      if (turn === 1) {
        return sse([
          { choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'open_site', domain: 'donate.wikimedia.org' }) } }] }, finish_reason: 'tool_calls' }] },
          { usage: { prompt_tokens: 100, completion_tokens: 20 } }
        ]);
      }
      return sse([
        { choices: [{ delta: { content: 'Wikimedia accepts donations at https://donate.wikimedia.org and shows monthly or one-time options.' }, finish_reason: 'stop' }] },
        { usage: { prompt_tokens: 120, completion_tokens: 30 } }
      ]);
    },
    runLegacyTool: async (name) => {
      assert.equal(name, 'open_site');
      return JSON.stringify({
        url: 'https://donate.wikimedia.org/w/index.php?title=Special:LandingPage&uselang=en',
        requestedUrl: 'https://donate.wikimedia.org/',
        title: 'Make your donation now - Wikimedia Foundation',
        text: 'Make your donation now. Monthly or One-time donation options available.'
      });
    },
    recordSourceArtifact: async item => { recorded.push(item.url); },
    getRecordedSources: async () => recorded,
    event: () => {}
  });

  assert.ok(recorded.includes('https://donate.wikimedia.org/'), 'expected requestedUrl to be recorded');
  assert.ok(recorded.some(u => u.includes('Special:LandingPage')), 'expected final redirected URL to be recorded');
  assert.doesNotMatch(result.answer, /Links not recorded as opened/i);
});

test('main.js, preload.js, index.html, renderer.js, and system-prompt.js wire go_back hydration, payment-frame allow, and Open in browser cleanly', () => {
  const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
  const mainJs = read('main.js');
  const preloadJs = read('preload.js');
  const indexHtml = read('index.html');
  const rendererJs = read('renderer.js');
  const promptJs = read('system-prompt.js');

  assert.match(mainJs, /if\(name==='go_back'\)[\s\S]{0,240}hydrateWebContents/);
  assert.match(mainJs, /ipcMain\.handle\('open-external-url'/);
  assert.match(mainJs, /ipcMain\.handle\('allow-payment-frame'/);
  assert.doesNotMatch(mainJs, /one\.time/);

  assert.match(preloadJs, /openExternalUrl:/);
  assert.match(preloadJs, /allowPaymentFrame:/);

  assert.match(indexHtml, /id="open-external"/);
  assert.match(indexHtml, /id="unit-allow-payment-frame"/);
  assert.match(indexHtml, /id="unit-open-external"/);

  assert.match(rendererJs, /window\.fieldwork\.allowPaymentFrame/);
  assert.match(rendererJs, /window\.fieldwork\.openExternalUrl/);
  assert.match(promptJs, /Never ask the user to paste card numbers/);
});
