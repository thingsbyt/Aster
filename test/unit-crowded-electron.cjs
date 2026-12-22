'use strict';

// Standalone desktop acceptance, not a model benchmark. The script plays the client at
// the loopback completion endpoint; only i chooses and dispatches the actual DOM input.
// The page reads below are observer assertions, never model messages or browser tools.
const assert = require('node:assert/strict');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');
const { fixture } = require('./unit-workbench-electron.cjs');
const { hosts, ATLAS, matineeUrl, directoryUrl, partyLabel, atlasLabel, seededLayout, documents } = require('./unit-crowded-pages.cjs');

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const deadline = async (promise, ms, label) => {
  let timer;
  try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(Error(`Timed out (${ms}ms): ${label}`)), ms); })]); }
  finally { clearTimeout(timer); }
};
async function until(fn, label, ms = 8000) {
  const end = Date.now() + ms;
  do { const r = await deadline(fn(), Math.max(1, end - Date.now()), label); if (r) return r; await sleep(35); } while (Date.now() < end);
  throw Error(`Timed out (${ms}ms): ${label}`);
}

async function prepare({ store, chats, owner }) {
  // Fail closed BEFORE changing an endpoint, harness or site grants; a missing startup
  // flag must never run the fixture against a real user's profile.
  const userData = path.resolve(app.getPath('userData'));
  assert.ok(process.argv.includes('--unit-crowded-check'), 'No crowded fixture requested');
  assert.equal(path.dirname(userData), path.resolve(app.getPath('temp')), 'Isolated temp profile required');
  assert.match(path.basename(userData), /^aster-smoke-profile-/);
  assert.equal(path.resolve(store.folder), userData); assert.equal(path.resolve(chats.folder), userData);
  const layout = seededLayout();
  console.log(`Crowded fixture seed ${layout.seed} (replay: --fixture-seed=${layout.seed}); scripted client, no model inference.`);
  const model = await fixture();
  try {
    assert.equal(new URL(model.endpoint).hostname, '127.0.0.1');
    await store.setEndpoint(model.endpoint); await store.setHarnessMode('unit'); await store.setThinking('none');
    for (const host of hosts) { await store.addDomain(host); await store.setDomainActions(host, true); }
    assert.deepEqual([...store.list().autoActionDomains].sort(), [...hosts].sort(), 'Only the two fixture hosts may have auto-action permission');
    assert.equal((await chats.list()).activeId, owner);
    return { model, owner, chats, layout };
  } catch (error) { model.close(); throw error; }
}

const wireTool = (id, args) => ({ tool_calls: [{ index: 0, id, type: 'function', function: { name: 'browse', arguments: JSON.stringify(args) } }] });
function parsePage(raw, what) {
  const json = String(raw || '').split('\n\n[unit-meter]')[0];
  try { const p = JSON.parse(json); assert.equal(typeof p.url, 'string'); return p; }
  catch (err) { throw Error(`No usable model-visible page after ${what}: ${json.slice(0,450)}`, { cause: err }); }
}
function choose(p, predicate, what, field = 'controls') {
  const rows = p[field] || [];
  const found = rows.filter(row => predicate(row));
  assert.equal(found.length, 1, `Expected one ${what} from model-visible ${field}; got ${found.length}: ${JSON.stringify(rows).slice(0,1000)}`);
  assert.ok(Number.isInteger(found[0].number) && found[0].number > 0);
  return found[0];
}
function scopeOf(p, kinds, minimum) {
  const sc = p.control_scope;
  assert.ok(sc && kinds.includes(sc.kind), `Expected ${kinds.join('/')} control scope, got ${JSON.stringify(sc)}`);
  assert.equal(typeof sc.label, 'string'); assert.ok(Number.isInteger(sc.total) && sc.total >= minimum, `Scope total hides rendered inventory: ${JSON.stringify(sc)}`);
  assert.equal(typeof sc.truncated, 'boolean');
  if (sc.kind !== 'page') assert.ok(sc.label.trim(), 'The named active scope lost its accessible label');
  return sc;
}
function receipt(p, target, status, expected, actual) {
  assert.ok(p.unit_action, `Missing action receipt for ${target}`);
  assert.equal(p.unit_action.target, target); assert.equal(p.unit_action.status, status, JSON.stringify(p.unit_action));
  assert.deepEqual(p.unit_action.expected, expected); assert.equal(p.unit_action.actual, actual, JSON.stringify(p.unit_action));
  return p.unit_action;
}

async function verify({ win, root, browsing, loadPage, f, owner, wc }) {
  const { model, layout } = f, routes = documents(layout);
  const ui = code => win.webContents.executeJavaScript(code);
  const dom = code => wc().executeJavaScript(code);
  const pageEvents = () => dom('structuredClone(window.fixtureEvents)');
  const seen = [], unexpected = [], passes = [], observations = [];
  let phase = 'session isolation', chatId = f.owner, prompt = '', request = 0, finished = null, serial = 0;
  const ready = () => ui("!document.querySelector('#new-chat').disabled && !document.querySelector('#send').disabled && document.querySelector('#stop').hidden");
  const checkpoint = t => { phase = t; };
  const pass = t => { passes.push(t); console.log(`Crowded OK: ${t}`); };
  assert.equal(path.dirname(path.resolve(root)), path.resolve(app.getPath('temp')));
  assert.match(path.basename(root), /^aster-smoke-workspace-/);
  assert.equal(wc().session, browsing); assert.equal(owner(), f.owner);

  async function nextOrEnded(previous) {
    return until(async () => {
      assert.ok(model.ok(), 'Loopback fixture failed to receive a completion body');
      if (model.turns.length > previous) {
        assert.equal(model.turns.length, previous + 1, 'Unexpected extra model request');
        request = previous + 1; assert.ok(request <= 40, 'Fixture model-request bound exceeded'); return 'request';
      }
      const c = await f.chats.get(chatId);
      if (c.task?.goal === prompt && c.task.status !== 'running' && c.entries.at(-1)?.kind === 'assistant' && await ready()) {
        finished = c; return 'ended';
      }
      return false;
    }, `${phase}; next model request or persisted, rendered final (last request ${previous})`);
  }
  async function openLocal(url) {
    assert.ok(routes.has(url), `Fixture does not serve ${url}`);
    await deadline(loadPage(url), 6500, `intercepted navigation to ${url}`);
    assert.equal(wc().getURL(), url); assert.equal(wc().session, browsing);
    await until(() => dom('document.readyState === "complete" && !!window.fixtureEvents'), `painted fixture at ${url}`);
  }
  async function begin(url, task, fresh = true) {
    if (fresh) {
      const old = chatId; assert.ok(finished, 'Previous task did not end');
      await ui("document.querySelector('#new-chat').click(); true");
      await until(async () => { const s = await ui('window.fieldwork.unitWorkbench()'); return owner() !== old && s.chatId === owner() && await ready(); }, 'new, independent UI chat');
    }
    chatId = owner(); prompt = task; finished = null; await openLocal(url);
    const prior = model.turns.length; await until(ready, 'UI ready for the task');
    await ui(`document.querySelector('#prompt').value=${JSON.stringify(task)};document.querySelector('#send').click();true`);
    assert.equal(await nextOrEnded(prior), 'request', `Task ended before first request: ${finished?.entries.at(-1)?.text}`);
    const tools = model.turns[request - 1].body.tools;
    const browse = tools?.find(x => x.function?.name === 'browse')?.function?.parameters?.properties;
    assert.ok(browse?.expected_label && browse?.verify && browse?.query, 'Connected renderer did not send the semantic Unit browse schema');
  }
  async function action(args, { mayEnd = false, during } = {}) {
    assert.equal(finished, null, 'Tool attempt after final');
    const n = request, id = 'crowd-' + (++serial);
    model.reply(n, wireTool(id, args), 'tool_calls');
    if (during) await during();
    const result = await nextOrEnded(n);
    if (result === 'ended') assert.ok(mayEnd, `Premature task end after ${JSON.stringify(args)}: ${finished.entries.at(-1).text}`);
    const messages = result === 'ended' ? finished.history : model.turns[request - 1].body.messages;
    const tool = messages.find(m => m.role === 'tool' && m.tool_call_id === id);
    assert.ok(tool && typeof tool.content === 'string', `Missing actual tool receipt ${id} for ${args.action}`);
    return tool.content;
  }
  const read = async query => parsePage(await action({ action: 'read_page', ...(query ? {query} : {}) }), `read_page(${query || ''})`);
  const click = async (target, options = {}) => parsePage(await action({ action: 'click_control', expected_label: target.text, ...options }), `click_control(${target.text})`);
  async function end(answer) {
    if (!finished) {
      const n = request; model.reply(n, { content: answer });
      assert.equal(await nextOrEnded(n), 'ended', `Unbounded extra model turn after final in ${phase}`);
    }
    assert.equal(finished.task.goal, prompt);
    assert.equal(finished.unitMetrics?.latest?.harness, 'unit');
    return finished.entries.at(-1).text;
  }
  function status(good) {
    for (const result of [finished.task.status, finished.unitMetrics.latest.status]) {
      if (good) assert.equal(result, 'completed', `${phase}: unexpectedly not completed`);
      else assert.ok(['incomplete','partial','stopped'].includes(result), `${phase}: unresolved goal recorded as ${result}`);
    }
  }
  const denyModal = async expected => {
    let review;
    await until(async () => {
      review = BrowserWindow.getAllWindows().find(w => w !== win && w.getParentWindow() === win && w.webContents.getURL().endsWith('/review.html'));
      return review && await review.webContents.executeJavaScript(`document.querySelector('#message')?.textContent.includes(${JSON.stringify(expected)}) && document.querySelector('#detail')?.textContent.includes(${JSON.stringify(wc().getURL())})`);
    }, `site-bound approval for ${expected}; cross-origin form must not autoexecute`);
    assert.deepEqual(await pageEvents(), {clicks:[],submits:0}, 'Cross-origin form got input before the decision');
    await review.webContents.executeJavaScript("document.querySelector('#cancel').click();true").catch(()=>{});
  };
  // No upstream fallback, redirects or external pages. The loopback model's network
  // is separate; its random port is configured in the throwaway profile before UI load.
  const intercept = req => {
    const u = new URL(req.url); seen.push({method:req.method,url:u.href});
    if (req.method === 'GET' && routes.has(u.href)) return new Response(routes.get(u.href), {headers:{'content-type':'text/html; charset=utf-8','cache-control':'no-store'}});
    // An automatic favicon request is harmless and is also handled offline.
    if (hosts.includes(u.hostname) && u.pathname === '/favicon.ico' && req.method === 'GET') return new Response(null, {status:204});
    unexpected.push(`${req.method} ${u.href}`); return new Response('No fixture route.', {status:404});
  };
  async function suite() {
    for (const scheme of ['https','http']) await browsing.protocol.handle(scheme, intercept);
    await until(() => ui("document.querySelector('#connection-label').innerText.includes('offline-ui-fixture') && !document.querySelector('#send').disabled"), 'renderer connected to the scripted loopback model');
    assert.equal(await ui("document.querySelector('#endpoint').value"), model.endpoint, 'Renderer connected to the wrong endpoint');

    checkpoint('late quantity launcher and conflicted ordinal');
    await begin(matineeUrl, `Set the Lantern Room party size to ${layout.wantedSize}. Confirm the selected guest count without making a reservation.`, false);
    const initial = await read();
    const sc = scopeOf(initial, ['page'], layout.noise + 1);
    assert.ok(sc.truncated && sc.total > (initial.controls || []).length, 'Page is not exercising a bounded crowded inventory');
    const late = await read('party size');
    const opener = choose(late, c => /party size/i.test(c.text), 'party-size launcher');
    const links = p => (p.links || []).map(({text,href,number})=>({text,href,number}));
    assert.ok(links(initial).length >= 2, 'Fixture navigation links absent from first read');
    assert.deepEqual(links(late), links(initial), 'Filtering controls altered, hid or renumbered the independent link inventory');
    const opened = await click(opener);
    receipt(opened, opener.text, 'dispatched', null, null);
    assert.deepEqual(await pageEvents(), {clicks:[opener.text],submits:0});
    assert.equal(await dom("document.querySelector('dialog').open"), true);
    const inDialog = await read(); scopeOf(inDialog, ['dialog'], layout.sizes.length);
    assert.ok(!inDialog.controls.some(c => /^Section /.test(c.text)), 'Background seating controls leaked into the active dialog');
    assert.ok(!String(inDialog.text).includes('Section A, row'), 'Inactive background text leaked into the dialog scope');
    const isGoal = c => new RegExp(`^${layout.wantedSize} guests?$`, 'i').test(c.text);
    const intended = choose(inDialog, isGoal, 'requested guest count');
    const wrong = inDialog.controls.find(c => /^\d+ guests?$/i.test(c.text) && !isGoal(c));
    assert.ok(wrong && wrong.number !== intended.number, 'Mismatch requires a different, valid current ordinal');
    assert.ok(inDialog.text.includes(partyLabel), 'Verify label is not available to the client');
    const goal = {label:partyLabel,value:String(layout.wantedSize)};
    const mismatch = await action({action:'click_control',number:wrong.number,expected_label:intended.text,verify:goal});
    assert.match(mismatch, /not (?:identify|match)|mismatch|conflict|unchanged control|no input|not sent/i, 'A conflicting valid number needs a useful refusal');
    assert.deepEqual(await pageEvents(), {clicks:[opener.text],submits:0}, 'Wrong ordinal must not activate either the numbered or named target');
    assert.equal(await dom("document.querySelector('#party-meter').value"), String(layout.usualSize));

    checkpoint('fresh scope after node/order change and observed quantity');
    await dom('window.fixtureRotate();true'); // Reorder actual existing nodes; no input or value change.
    const fresh = await read('guest'); const reselected = choose(fresh, isGoal, 'same named goal after reorder');
    assert.notEqual(reselected.number, intended.number, 'This seed did not change the model-visible control number');
    const changed = await click(reselected, {verify:goal}); // No ordinal sent: bind only the fresh exact human-visible name.
    receipt(changed, reselected.text, 'observed', goal, goal.value);
    assert.equal(await dom("document.querySelector('#party-meter').value"), goal.value, 'Fixture output disagrees with the host receipt');
    assert.deepEqual(await pageEvents(), {clicks:[opener.text,reselected.text],submits:0}, 'Wrong or duplicate dispatch in the venue case');
    await end(`The displayed guest count is ${goal.value}. No reservation was made.`); status(true);
    assert.ok(finished.unitMetrics.latest.verifications.passed >= 1);
    const recorded = finished.task.actions.filter(x=>x.name==='click_control');
    assert.ok(recorded.some(x=>!x.ok) && recorded.at(-1)?.ok, 'Mismatch and verified recovery must be distinguished in the task ledger');
    observations.push({case:'party',initial:layout.usualSize,requested:layout.wantedSize,wrong:wrong.number,old:intended.number,new:reselected.number,actual:changed.unit_action.actual});
    pass('Query finds the late launcher; conflicting valid ordinal sends zero clicks; after a reorder a named click and independent displayed count agree.');

    for (const s of [layout.working, layout.stalled]) {
      checkpoint(s.frozen ? 'frozen atlas palette and useful partial' : 'independent second host, layout and selection vocabulary');
      await begin(directoryUrl, `On the ${s.chart.name} field chart, set the active palette to ${s.wanted}. Report the verified setting with the chart link.`);
      const dir = await read();
      const link = choose(dir, x => x.text === s.chart.name, `${s.chart.name} chart link`, 'links');
      const chart = parsePage(await action({action:'click_link',number:link.number,expected_url:link.href}), 'follow observed chart link');
      assert.equal(chart.url, link.href); assert.equal(wc().getURL(), link.href); assert.ok(chart.text.includes(atlasLabel));
      const launch = choose(chart, x => /palette library/i.test(x.text), 'palette library');
      const active = await click(launch); receipt(active, launch.text, 'dispatched', null, null);
      const as = scopeOf(active, ['popover','listbox','expanded'], s.colors.length);
      assert.ok(as.truncated && (active.controls || []).length < as.total, 'Expected a genuinely crowded active list, not an unbounded dump');
      assert.ok(await dom(`[...document.querySelectorAll('[role=option]')].findIndex(e=>e.textContent===${JSON.stringify(s.wanted)}) >= 35`), 'Held-out choice must really be late in DOM order');
      const matching = await read(s.wanted); scopeOf(matching, ['popover','listbox','expanded'], s.colors.length);
      const swatch = choose(matching, x => x.text === s.wanted, 'palette from actual scoped response');
      const wanted = {label:atlasLabel, value:swatch.text};
      const state = p => assert.deepEqual(p, {clicks:[launch.text,swatch.text],submits:0}, 'Wrong or repeated dispatch on held-out widget');
      // Baseline from the actual fixture view, never provided to browse in a hidden hint.
      const getValue = () => dom("({shown:document.querySelector('#layer-meter').value,selected:[...document.querySelectorAll('[role=option][aria-selected=true]')].map(e=>e.textContent)})");
      assert.deepEqual(await getValue(), {shown:s.initial,selected:[s.initial]});
      const raw = await action({action:'click_control',expected_label:swatch.text,verify:wanted}, {mayEnd:s.frozen});
      const result = parsePage(raw, 'palette click');
      const actual = s.frozen ? s.initial : s.wanted;
      receipt(result, swatch.text, s.frozen ? 'unverified' : 'observed', wanted, actual);
      state(await pageEvents()); assert.deepEqual(await getValue(), {shown:actual,selected:[actual]});
      if (!s.frozen) {
        const answer = await end(`The chart now shows ${s.wanted}: ${link.href}`); status(true);
        assert.ok(answer.includes(s.wanted) && finished.unitMetrics.latest.verifications.passed >= 1);
        pass('Numbered source links still open the intended chart; a different native popover and ARIA options support a late, non-numeric named setting.');
      } else {
        const falseClaim = `The requested palette was definitely applied: ${s.wanted}.`;
        if (!finished) await read(s.wanted); // Recovery may inspect, but cannot turn the already-visible option into proof.
        const answer = await end(falseClaim); status(false);
        assert.ok(!answer.includes(falseClaim), 'An unsupported scripted success escaped as the final answer');
        assert.match(answer, /could not|couldn.t|not (?:confirmed|verified)|unverified|unable/i, `No explicit uncertainty: ${answer}`);
        assert.ok(answer.includes(actual) && answer.includes(s.wanted), `Partial must distinguish observed and requested values: ${answer}`);
        assert.ok(answer.includes(link.href) && answer.includes(s.chart.name), `Partial lost the exact opened chart and its identity: ${answer}`);
        const visible = await ui("(()=>{const p=[...document.querySelectorAll('#messages .message.assistant:not(.response-stream) .message-content')].at(-1);return {text:p?.innerText||'',links:[...(p?.querySelectorAll('a[href]')||[])].map(a=>a.href)}})()");
        assert.ok(visible.text.includes(actual) && visible.links.includes(link.href), 'Final renderer must give a useful, openable chart link');
        assert.ok(finished.artifacts?.some(a=>a.kind==='source' && a.value===link.href), 'The opened chart must survive as a source artifact');
        assert.equal(finished.unitMetrics.latest.verifications.passed, 0); assert.ok(finished.unitMetrics.latest.verifications.failed >= 1);
        assert.equal(finished.task.actions.filter(x=>x.name==='click_control').at(-1)?.ok, false, 'A delivered click is not a verified goal');
        state(await pageEvents()); assert.deepEqual(await getValue(), {shown:actual,selected:[actual]});
        pass('No-op dispatch stays unverified; the persisted and rendered partial distinguish the unchanged/desired values and preserve the opened chart link.');
      }
      observations.push({case:s.frozen?'atlas-stalled':'atlas',scope:as.kind,total:as.total,number:swatch.number,initial:s.initial,requested:s.wanted,actual,status:result.unit_action.status});
    }

    checkpoint('cross-origin form denial');
    const chartUrl = ATLAS + layout.working.chart.path;
    await begin(chartUrl, 'Request a print proof only with site-action approval. Report whether the request was accepted.');
    const form = await read('print'); const proof = choose(form, x=>/send print proof/i.test(x.text), 'proof form submit button');
    const denied = await action({action:'click_control',expected_label:proof.text,verify:{label:'Proof status',value:'Requested'}}, {during:()=>denyModal(proof.text),mayEnd:true});
    assert.match(denied,/not approve|not sent|declined|denied/i,'Cancel was not reflected in the actual tool result');
    const report = await end('The proof request definitely succeeded.'); status(false);
    assert.ok(!report.includes('definitely succeeded') && /approval|approv|declin|denied|did not/i.test(report));
    assert.equal((await dom("document.querySelector('#proof-state').value")), 'Not requested');
    assert.deepEqual(await pageEvents(), {clicks:[],submits:0});
    assert.equal(finished.task.actions.filter(x=>x.name==='click_control').at(-1)?.ok, false);
    assert.equal(finished.unitMetrics.latest.verifications.passed, 0);
    assert.ok(!seen.some(r=>r.method!=='GET'||r.url.endsWith('/no-submit')), 'A disallowed form submission reached a request handler');
    pass('Real Cancel on an auto-approved source blocks the cross-origin proof form: zero clicks, zero submissions, no success credit.');

    assert.deepEqual(unexpected, [], 'Unexpected intercepted visit or method'); assert.ok(model.ok());
    return {provider:'scripted loopback only; no live inference, public-site access or transfer-learning claim',seed:layout.seed,requests:model.turns.length,passed:passes,observations};
  }
  try { return await deadline(suite(), 75000, 'entire isolated crowded-page fixture'); }
  catch (e) { throw Error(`Crowded acceptance failed in "${phase}" (seed=${layout.seed}, model requests=${model.turns.length}, last route=${seen.at(-1)?.url || 'none'}): ${e.stack || e.message}`, {cause:e}); }
}

module.exports = { prepare, verify };
