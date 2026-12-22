const test = require('node:test');
const assert = require('node:assert/strict');
const { runUnitAgent, buildContinuationOptions } = require('../unit-loop');
const { ErrandRecovery } = require('../unit-errand-recovery');
const { PipHabitat } = require('../unit-pip-habitat');
const { ControlLookupMiss } = require('../unit-visual-recovery');
const { RunControl } = require('../run-control');
const { stripPriorPageImages } = require('../attachments');

function makeStreamingResponse(msg) {
  return { ok: true, status: 200, headers: new Headers(), __msg: msg };
}

function makeControl() {
  return new RunControl();
}

test('Phase 1 Persistent Eyes: explicit view_page screenshot persists for 2 follow-up turns on same URL and clears on URL change, while auto observeControlMiss retires after 1 turn', async () => {
  // Part A: explicit view_page persists across turns 2 & 3 on same URL, then clears on turn 4
  const seenBodies = [];
  let currentUrl = 'https://example.org/event/1';
  let pendingImg = null;
  let turn = 0;
  const control = makeControl();
  await runUnitAgent({
    endpoint: 'http://127.0.0.1:8081/v1',
    model: 'local-fixture',
    modelContext: 131072,
    control,
    activeSignal: control.signal,
    profileJson: '',
    history: [],
    viewPageSettleMs: 0,
    stripPriorPageImages,
    getViewUrl: () => currentUrl,
    takePendingPageImage: () => { const img = pendingImg; pendingImg = null; return img; },
    runLegacyTool: async (name) => {
      if (name === 'view_page') {
        pendingImg = { url: currentUrl, data: 'data:image/png;base64,iVBORw0KGgo=' };
        return JSON.stringify({ notice: 'Screenshot captured.', width: 1200, height: 800 });
      }
      return JSON.stringify({ ok: true, url: currentUrl });
    },
    fetchFn: async (_url, opts) => {
      seenBodies.push(JSON.parse(opts.body));
      turn++;
      if (turn === 1) {
        return makeStreamingResponse({ role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'view_page' }) } }] });
      }
      if (turn === 2) {
        return makeStreamingResponse({ role: 'assistant', content: '', tool_calls: [{ id: 'c2', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'read_page' }) } }] });
      }
      if (turn === 3) {
        return makeStreamingResponse({ role: 'assistant', content: '', tool_calls: [{ id: 'c3', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'read_page' }) } }] });
      }
      return makeStreamingResponse({ role: 'assistant', content: 'Done inspecting event page.', tool_calls: [] });
    },
    readCompletion: async (r) => r.__msg,
    event: () => {}
  }, 'Inspect the event page visually.');

  const hasImg = (body) => body.messages.some(m => m.role === 'user' && Array.isArray(m.content) && m.content.some(p => p.type === 'image_url'));
  assert.equal(seenBodies.length, 4);
  assert.equal(hasImg(seenBodies[0]), false, 'Turn 1 has no screenshot yet');
  assert.equal(hasImg(seenBodies[1]), true, 'Turn 2 must see explicit view_page screenshot');
  assert.equal(hasImg(seenBodies[2]), true, 'Turn 3 must STILL see persistent view_page screenshot on same URL');
  assert.equal(hasImg(seenBodies[3]), false, 'Turn 4 must strip persistent screenshot after 2-turn TTL');

  // Part B: URL change clears persistent screenshot immediately on the next turn
  const seenUrlChange = [];
  let urlB = 'https://example.org/event/a';
  let pendingB = null;
  let turnB = 0;
  const controlB = makeControl();
  await runUnitAgent({
    endpoint: 'http://127.0.0.1:8081/v1',
    model: 'local-fixture',
    modelContext: 131072,
    control: controlB,
    activeSignal: controlB.signal,
    profileJson: '',
    history: [],
    viewPageSettleMs: 0,
    stripPriorPageImages,
    getViewUrl: () => urlB,
    takePendingPageImage: () => { const img = pendingB; pendingB = null; return img; },
    runLegacyTool: async (name) => {
      if (name === 'view_page') {
        pendingB = { url: urlB, data: 'data:image/png;base64,iVBORw0KGgo=' };
        return JSON.stringify({ notice: 'Screenshot captured.' });
      }
      if (name === 'open_site') {
        urlB = 'https://example.org/event/b';
        return JSON.stringify({ ok: true, url: urlB });
      }
      return JSON.stringify({ ok: true });
    },
    fetchFn: async (_url, opts) => {
      seenUrlChange.push(JSON.parse(opts.body));
      turnB++;
      if (turnB === 1) {
        return makeStreamingResponse({ role: 'assistant', content: '', tool_calls: [{ id: 'b1', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'view_page' }) } }] });
      }
      if (turnB === 2) {
        return makeStreamingResponse({ role: 'assistant', content: '', tool_calls: [{ id: 'b2', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'open_site', domain: 'example.org' }) } }] });
      }
      return makeStreamingResponse({ role: 'assistant', content: 'Moved to page B.', tool_calls: [] });
    },
    readCompletion: async (r) => r.__msg,
    event: () => {}
  }, 'Check page A then move to page B.');

  assert.equal(hasImg(seenUrlChange[1]), true, 'Turn 2 sees screenshot of page A');
  assert.equal(hasImg(seenUrlChange[2]), false, 'Turn 3 must strip page A screenshot after navigating to page B');
});

test('Phase 2 ErrandRecovery: allows fill_field/select_option/scroll_page during non-denied recovery while staying fail-closed on denied controls and visible-text alias resolution', () => {
  const rec = new ErrandRecovery();
  const url = 'https://www.ticketmaster.com/event/123';
  rec.begin(url, { expected_label: '2 Tickets' }, 'not-found');

  // Non-denied recovery allows fill_field, select_option, scroll_page (before() returns null)
  assert.equal(rec.before('fill_field', { number: 1, value: '3' }, url), null);
  assert.equal(rec.before('select_option', { number: 1, option: 3 }, url), null);
  assert.equal(rec.before('scroll_page', { direction: 'down' }, url), null);

  // Visible-text alias click clears recovery cleanly
  rec.click(url, { expected_label: '2 Tickets' }, {
    unit_action: {
      status: 'dispatched',
      target: 'Open quantity filters, current quantity: 2 Tickets',
      alias: '2 Tickets'
    }
  });
  assert.equal(rec.pending, null, 'Alias match should resolve pending recovery');

  // Denied control stays strictly blocked for input tools
  const deniedRec = new ErrandRecovery();
  deniedRec.begin(url, { expected_label: 'Submit Order' }, 'denied', { denied: true });
  assert.ok(typeof deniedRec.before('fill_field', { number: 1, value: 'x' }, url) === 'string');
  assert.ok(typeof deniedRec.before('select_option', { number: 1, option: 1 }, url) === 'string');
});

test('Phase 3 Defender Separation: recoverable ControlLookupMiss does not trip hardcoded 3-strike loop breaker while Defender Protector is active', async () => {
  const habitat = new PipHabitat(null, { mode: 'protector', seed: 42 });
  let turn = 0;
  let misses = 0;
  const control = makeControl();
  const res = await runUnitAgent({
    endpoint: 'http://127.0.0.1:8081/v1',
    model: 'local-fixture',
    modelContext: 131072,
    control,
    activeSignal: control.signal,
    profileJson: '',
    history: [],
    pipHabitat: habitat,
    getViewUrl: () => 'https://example.org/tickets',
    runLegacyTool: async (name) => {
      if (name === 'click_control') {
        misses++;
        if (misses <= 3) {
          const e = new ControlLookupMiss(`No visible control matched "Missing Btn ${misses}".`);
          e.unitControlKind = 'not-found';
          throw e;
        }
        return JSON.stringify({ ok: true, unit_action: { kind: 'click', target: '3 Tickets', before: '2 Tickets', after: '3 Tickets' } });
      }
      return JSON.stringify({ ok: true, title: 'Tickets', controls: [{ number: 1, text: '3 Tickets' }] });
    },
    fetchFn: async () => {
      turn++;
      if (turn <= 3) {
        return makeStreamingResponse({
          role: 'assistant',
          content: '',
          tool_calls: [{ id: `miss-${turn}`, type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'click_control', expected_label: `Missing Btn ${turn}` }) } }]
        });
      }
      if (turn === 4) {
        return makeStreamingResponse({
          role: 'assistant',
          content: '',
          tool_calls: [{ id: 'read-4', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'read_page' }) } }]
        });
      }
      return makeStreamingResponse({ role: 'assistant', content: 'Recovered after Defender gave breathing room.', tool_calls: [] });
    },
    readCompletion: async (r) => r.__msg,
    event: () => {}
  }, 'Find 3 tickets on example.org');

  assert.equal(misses, 3, 'All 3 recoverable misses should execute without premature loop kill');
  assert.match(res.answer, /Recovered after Defender gave breathing room/);
});

test('Contextual Continuation Options: buildContinuationOptions covers completed, incomplete, stopped, and containment halts, and unit-receipt emits them', async () => {
  const completedResearch = buildContinuationOptions({ status: 'completed', pageHost: 'ticketmaster.com', hasFindings: true });
  assert.ok(completedResearch.length >= 2 && completedResearch.length <= 4);
  assert.ok(completedResearch.every(o => o.label && o.prompt));

  const completedCreative = buildContinuationOptions({ status: 'completed', creative: true, hasFindings: true });
  assert.ok(completedCreative.some(o => /visual polish|screenshot|tweak/i.test(`${o.label} ${o.prompt}`)));

  const incompleteVerify = buildContinuationOptions({ status: 'incomplete', verificationBlocked: true, pageHost: 'ticketmaster.com' });
  assert.ok(incompleteVerify.some(o => /verification/i.test(o.label)));

  const incompleteControl = buildContinuationOptions({ status: 'incomplete', controlMiss: true, pageHost: 'ticketmaster.com' });
  assert.ok(incompleteControl.some(o => /visually|retry/i.test(o.label)));

  const stopped = buildContinuationOptions({ status: 'stopped', pageHost: 'sam.gov', hasFindings: true });
  assert.ok(stopped.some(o => /sam\.gov/i.test(o.label)));
  assert.ok(stopped.some(o => /Summarize/i.test(o.label)));

  const halted = buildContinuationOptions({ status: 'containment_halt', hasFindings: true });
  assert.ok(halted.some(o => /Explain pause/i.test(o.label)));

  // Live loop emits continuations in unit-receipt
  const receipts = [];
  const control = makeControl();
  await runUnitAgent({
    endpoint: 'http://127.0.0.1:8081/v1',
    model: 'local-fixture',
    modelContext: 131072,
    control,
    activeSignal: control.signal,
    profileJson: '',
    history: [],
    getViewUrl: () => 'https://www.ticketmaster.com/event/123',
    fetchFn: async () => makeStreamingResponse({ role: 'assistant', content: 'Comparison ready for 2 Raleigh concerts.', tool_calls: [] }),
    readCompletion: async (r) => r.__msg,
    event: (type, val) => { if (type === 'unit-receipt') receipts.push(val); }
  }, 'Compare 2 concerts on ticketmaster.com');

  assert.equal(receipts.length, 1);
  assert.equal(receipts[0].status, 'completed');
  assert.ok(Array.isArray(receipts[0].continuations) && receipts[0].continuations.length >= 2, 'unit-receipt must include contextual continuation options');
});

test('Rough-edge fixes: kernel action punctuation sanitization, sibling open_site foreground guard, SNAP_EYES post-navigation cooldown, Copy Chat Aster label, and raised prompt/file limits', async () => {
  const fs = require('node:fs');
  const fsp = require('node:fs/promises');
  const os = require('node:os');
  const path = require('node:path');
  const { mapKernelCall, normalizeKernelAction } = require('../unit-kernel-tools');
  const { toUserContent, TEXT_LIMIT, IMAGE_LIMIT, MAX_ATTACHMENTS } = require('../attachments');
  const { ChatStore } = require('../chat-store');

  // 1. Kernel action punctuation sanitization ("set_plan>", "read_page.", etc.)
  assert.equal(normalizeKernelAction('set_plan>'), 'set_plan');
  assert.equal(normalizeKernelAction(' "read_page." '), 'read_page');
  const fixedPlan = mapKernelCall('evidence', { action: 'set_plan>', steps: [{ title: 'Compare shows', status: 'in_progress', check: 'Both verified' }] });
  assert.equal(fixedPlan.kind, 'legacy');
  assert.equal(fixedPlan.toolName, 'set_plan');
  const fixedRead = mapKernelCall('browse', { action: 'read_page.' });
  assert.equal(fixedRead.kind, 'legacy');
  assert.equal(fixedRead.toolName, 'read_page');
  const realBad = mapKernelCall('evidence', { action: 'totally_fake>' });
  assert.equal(realBad.kind, 'error');

  // 2. Sibling open_site in same turn preserves first foreground tab without failing
  const openedUrls = [];
  let turn = 0;
  const control = makeControl();
  const seenToolResults = [];
  await runUnitAgent({
    endpoint: 'http://127.0.0.1:8081/v1',
    model: 'local-fixture',
    modelContext: 131072,
    control,
    activeSignal: control.signal,
    profileJson: '',
    history: [],
    getViewUrl: () => openedUrls.at(-1) || 'https://example.org',
    runLegacyTool: async (name, args) => {
      if (name === 'open_site') {
        openedUrls.push(args.url || args.domain);
        return JSON.stringify({ url: args.url, title: 'TSO Event', text: 'Trans-Siberian Orchestra tickets available in Raleigh.', controls: [{ number: 1, text: '2 Tickets' }] });
      }
      return JSON.stringify({ ok: true });
    },
    fetchFn: async (_u, opts) => {
      const body = JSON.parse(opts.body);
      for (const m of body.messages) {
        if (m.role === 'tool' && typeof m.content === 'string') seenToolResults.push(m.content);
      }
      turn++;
      if (turn === 1) {
        return makeStreamingResponse({
          role: 'assistant',
          content: '',
          tool_calls: [
            { id: 'os1', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'open_site', url: 'https://www.ticketmaster.com/tso' }) } },
            { id: 'os2', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'open_site', url: 'https://www.ticketmaster.com/dead-404' }) } }
          ]
        });
      }
      return makeStreamingResponse({ role: 'assistant', content: 'Stayed on TSO cleanly.', tool_calls: [] });
    },
    readCompletion: async (r) => r.__msg,
    event: () => {}
  }, 'Check TSO on ticketmaster.com');
  assert.deepEqual(openedUrls, ['https://www.ticketmaster.com/tso'], 'Second open_site in same turn must not clobber foreground tab');
  assert.ok(seenToolResults.some(t => t.includes('skipped_foreground_collision')), 'Second open_site should receive clean foreground-collision notice');

  // 3. Defender SNAP_EYES post-navigation cooldown suppresses redundant snap after clean page load
  const pip = new PipHabitat(null, { mode: 'active', seed: 42 });
  pip.mind.chooseAction = () => 3; // LOOK_EYES -> snapEyes: true
  let snapsClean = 0;
  let turnC = 0;
  const controlC = makeControl();
  let pendingSnap = null;
  await runUnitAgent({
    endpoint: 'http://127.0.0.1:8081/v1',
    model: 'local-fixture',
    modelContext: 131072,
    control: controlC,
    activeSignal: controlC.signal,
    profileJson: '',
    history: [],
    pipHabitat: pip,
    getViewUrl: () => 'https://www.ticketmaster.com/tso',
    observeControlMiss: async () => { snapsClean++; pendingSnap = { url: 'https://www.ticketmaster.com/tso', data: 'data:image/png;base64,iVBORw0KGgo=' }; return { width: 800, height: 600 }; },
    takePendingPageImage: () => { const p = pendingSnap; pendingSnap = null; return p; },
    runLegacyTool: async () => JSON.stringify({ url: 'https://www.ticketmaster.com/tso', title: 'TSO Event', text: 'Full hydrated page with 111 listings and prices included.', controls: [{ number: 1, text: '2 Tickets' }] }),
    fetchFn: async () => {
      turnC++;
      if (turnC === 1) {
        return makeStreamingResponse({ role: 'assistant', content: '', tool_calls: [{ id: 'nav1', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'open_site', url: 'https://www.ticketmaster.com/tso' }) } }] });
      }
      return makeStreamingResponse({ role: 'assistant', content: 'Read clean page directly.', tool_calls: [] });
    },
    readCompletion: async (r) => r.__msg,
    event: () => {}
  }, 'Open TSO page');
  assert.equal(snapsClean, 0, 'Clean hydrated open_site must suppress immediate redundant SNAP_EYES on next turn');

  // 4. Copy Chat label uses Aster (not i:)
  const rendererSrc = fs.readFileSync(path.join(__dirname, '..', 'renderer.js'), 'utf8');
  assert.ok(rendererSrc.includes("el.classList.contains('activity')?'Activity':'Aster'"), 'Copy Chat must label assistant messages as Aster');

  // 5. Raised prompt & attachment limits (17K+ prompt + large file chunked preview)
  assert.equal(TEXT_LIMIT, 2 * 1024 * 1024);
  assert.equal(IMAGE_LIMIT, 20 * 1024 * 1024);
  assert.equal(MAX_ATTACHMENTS, 10);
  const bigFileContent = 'A'.repeat(90000);
  const parts = toUserContent('Analyze this big file.', [{ kind: 'text', name: 'huge.txt', text: bigFileContent }]);
  assert.ok(parts[1].text.includes('read_attached_file'), 'Files over 64KB should include chunked continuation hint');
  assert.ok(parts[1].text.length < 52000, 'Huge attached file preview in turn 1 should stay context-safe');
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'lumen-large-prompt-'));
  try {
    const store = new ChatStore(tmpDir);
    await store.load();
    const bigPrompt = 'P'.repeat(25000);
    await store.append(store.data.activeId, 'user', bigPrompt);
    const saved = await store.get(store.data.activeId);
    assert.equal(saved.entries.at(-1).text.length, 25000, 'ChatStore must store 25K+ user prompts intact');
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }
});
