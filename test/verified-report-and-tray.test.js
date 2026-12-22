const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

const {
  extractVerifiedFact,
  auditFinalReportAgainstVerifiedResults
} = require('../project-knowledge');
const { runUnitAgent } = require('../unit-loop');
const { RunControl } = require('../run-control');

test('auditFinalReportAgainstVerifiedResults flags numeric, boolean, and pass/fail drift while tolerating valid rounding and approximations', () => {
  const calcFact = extractVerifiedFact(
    'calculate_quantities',
    { steps: [{ label: 'kinetic_energy', expression: '0.5 * 42 * 18 * 18' }, { label: 'KE', expression: '0.5 * 42 * 18 * 18' }] },
    JSON.stringify({
      ok: true,
      results: [
        { label: 'kinetic_energy', value: 6804.37, formatted: '6804.37 J', unit: 'J' },
        { label: 'KE', value: 6804, unit: 'J' }
      ]
    }),
    true
  );
  const pyFact = extractVerifiedFact(
    'sandbox_run_python',
    { code: 'print("verified_up_to = 100000\\ncounterexample_found = false")' },
    JSON.stringify({ ok: true, exitCode: 0, stdout: 'verified_up_to = 100000\ncounterexample_found = false\n' }),
    true
  );

  // 1. Clean report with exact values, rounded integer, shorthand 100k, and approximate phrasing => 0 warnings
  const clean = auditFinalReportAgainstVerifiedResults({
    answer: [
      'Kinetic energy is approximately 6,800 J (exact: 6,804 J; KE = 6,804 J).',
      'Python checked verified_up_to: 100k with counterexample_found: false.'
    ].join('\n'),
    runVerifiedFacts: [calcFact, pyFact]
  });
  assert.equal(clean.warnings.length, 0);
  assert.equal(clean.discrepancies.length, 0);
  assert.equal(clean.verifiedResults.length, 2);

  // 2. Numeric & boolean drift => caught cleanly
  const drifted = auditFinalReportAgainstVerifiedResults({
    answer: [
      '| Metric | Value |',
      '| **kinetic_energy** | **6,840 J** |',
      'Verified up to: 1,000,000 cases, counterexample_found = true.'
    ].join('\n'),
    runVerifiedFacts: [calcFact, pyFact]
  });
  assert.equal(drifted.discrepancies.length, 3);
  assert.ok(drifted.warnings.some(w => w.includes('kinetic_energy') && w.includes('6,840') && w.includes('6804.37')));
  assert.ok(drifted.warnings.some(w => w.includes('verified_up_to') && w.includes('1,000,000') && w.includes('100000')));
  assert.ok(drifted.warnings.some(w => w.includes('counterexample_found') && w.includes('true') && w.includes('false')));

  // 3. Unresolved Python failure claimed as passing => flagged
  const statusDrift = auditFinalReportAgainstVerifiedResults({
    answer: 'All Python verification checks passed with 0 errors.',
    runVerifiedFacts: [],
    runEmpiricalFailures: [{ kind: 'python', reason: 'AssertionError on residue class 121' }]
  });
  assert.equal(statusDrift.discrepancies.length, 1);
  assert.equal(statusDrift.discrepancies[0].kind, 'status_drift');

  // 4. Honest failure disclosure => 0 warnings
  const honestFail = auditFinalReportAgainstVerifiedResults({
    answer: 'The Python verification failed with an AssertionError on residue class 121; earlier checks passed.',
    runVerifiedFacts: [],
    runEmpiricalFailures: [{ kind: 'python', reason: 'AssertionError on residue class 121' }]
  });
  assert.equal(honestFail.discrepancies.length, 0);

  // 5. Pure web run with no empirical facts => 0 warnings, 0 verifiedResults
  const empty = auditFinalReportAgainstVerifiedResults({ answer: 'Two concerts found at $62.01.', runVerifiedFacts: [] });
  assert.deepEqual(empty, { warnings: [], discrepancies: [], verifiedResults: [] });
});

test('runUnitAgent runs deterministic Verified Results drift check and attaches host-recorded results to unit-receipt', async () => {
  const runScenario = async finalProse => {
    const receipts = [];
    const activities = [];
    const c = new RunControl();
    let step = 0;
    const res = await runUnitAgent({
      endpoint: 'http://127.0.0.1:8081/v1',
      model: 'Qwen4-35B-A3B-Q6_K',
      modelContext: 65536,
      modelOutputLimit: 8192,
      maxSteps: 6,
      control: c,
      activeSignal: c.signal,
      profileJson: '{}',
      history: [],
      fetchFn: async () => ({ ok: true, status: 200, body: null, text: async () => '' }),
      readCompletion: async () => {
        step++;
        if (step === 1) {
          return {
            content: '',
            finish_reason: 'tool_calls',
            tool_calls: [{
              id: 'call_calc_1',
              function: {
                name: 'sandbox',
                arguments: JSON.stringify({
                  action: 'calculate',
                  steps: [{ label: 'kinetic_energy', expression: '0.5 * 42 * 18 * 18', unit: 'J' }]
                })
              }
            }]
          };
        }
        return { content: finalProse, finish_reason: 'stop', tool_calls: [] };
      },
      runLegacyTool: async name => {
        if (name === 'calculate_quantities') {
          return JSON.stringify({
            ok: true,
            results: [{ label: 'kinetic_energy', value: 6804, formatted: '6804 J', unit: 'J' }]
          });
        }
        return JSON.stringify({ ok: true });
      },
      event: (type, val) => {
        if (type === 'unit-receipt') receipts.push(val);
        if (type === 'activity') activities.push(val);
      }
    }, 'Compute the kinetic energy for m=42 kg, v=18 m/s and report it.');
    return { res, receipt: receipts.at(-1), activities };
  };

  // Accurate final report
  const good = await runScenario('The calculated kinetic energy is 6,804 J.');
  assert.ok(!good.res.answer.includes('Verification warning:'));
  assert.ok(good.receipt);
  assert.equal(good.receipt.verificationDiscrepancies.length, 0);
  assert.equal(good.receipt.verifiedResults.length, 1);
  assert.ok(good.receipt.verifiedResults[0].summary.includes('kinetic_energy = 6804 J'));

  // Drifted final report (6,840 instead of 6,804)
  const bad = await runScenario('The calculated kinetic energy is 6,840 J.');
  assert.ok(bad.res.answer.includes('Verification warning:'));
  assert.ok(bad.res.answer.includes('6,840'));
  assert.ok(bad.res.answer.includes('6804 J'));
  assert.ok(bad.receipt);
  assert.equal(bad.receipt.verificationDiscrepancies.length, 1);
  assert.equal(bad.receipt.verifiedResults.length, 1);
  assert.ok(bad.activities.some(a => String(a).includes('Verified Results check flagged a discrepancy')));
});

test('renderer defers Continue from here tray until after the final reply and renders host-recorded Verified Results in the receipt', async () => {
  const rendererSrc = await fs.readFile(path.join(__dirname, '..', 'renderer.js'), 'utf8');
  const styleSrc = await fs.readFile(path.join(__dirname, '..', 'style.css'), 'utf8');

  // Structural checks on renderer.js and style.css
  assert.ok(rendererSrc.includes('pendingContinuationReceipt'), 'renderer tracks deferred continuation receipt');
  assert.ok(rendererSrc.includes('flushPendingContinuationTray'), 'send() flushes continuation tray after final message');
  assert.ok(rendererSrc.includes('syncContinuationTrayPosition'), 'late bubbles keep continuation tray at the very bottom');
  assert.ok(rendererSrc.includes('unit-receipt-verified'), 'renderer displays host-recorded verified results in receipt');
  assert.ok(rendererSrc.includes('unit-receipt-discrepancy'), 'renderer displays discrepancy alert in receipt');
  assert.ok(styleSrc.includes('.unit-receipt-verified'), 'style.css styles verified results receipt block');
  assert.ok(styleSrc.includes('.unit-receipt-discrepancy'), 'style.css styles discrepancy alert block');

  // Behavioral simulation of ordering: unit-receipt fires BEFORE ask() appends the final assistant bubble
  const domChildren = [];
  const makeNode = (cls, text = '') => ({
    className: cls,
    textContent: text,
    attributes: {},
    style: {},
    hidden: false,
    children: [],
    classList: {
      toggle(c, force) {
        const set = new Set(String(this._host.className || '').split(/\s+/).filter(Boolean));
        if (force) set.add(c); else set.delete(c);
        this._host.className = [...set].join(' ');
      }
    },
    setAttribute(k, v) { this.attributes[k] = v; },
    append(...nodes) {
      for (const n of nodes) {
        const idx = this.children.indexOf(n);
        if (idx >= 0) this.children.splice(idx, 1);
        this.children.push(n);
      }
    },
    replaceChildren(...nodes) { this.children = [...nodes]; },
    get childNodes() { return this.children; },
    get lastElementChild() { return this.children[this.children.length - 1] || null; },
    querySelector(sel) {
      if (sel === '.continuation-tray') return this.children.find(c => String(c.className).includes('continuation-tray')) || null;
      return null;
    },
    remove() {
      const idx = domChildren.indexOf(this);
      if (idx >= 0) domChildren.splice(idx, 1);
    }
  });

  const messagesBox = makeNode('messages');
  messagesBox.children = domChildren;
  const receiptCard = makeNode('unit-receipt-card'); receiptCard.classList._host = receiptCard;
  const receiptTitle = makeNode('title');
  const receiptBadge = makeNode('unit-pill');
  const receiptBody = makeNode('unit-receipt-body');
  const saveBtn = makeNode('btn');
  const nodesById = {
    messages: messagesBox,
    'unit-receipt-card': receiptCard,
    'unit-receipt-title': receiptTitle,
    'unit-receipt-badge': receiptBadge,
    'unit-receipt-body': receiptBody,
    'unit-save-routine-btn': saveBtn
  };

  // Extract the exact continuation + receipt functions from renderer.js and run them in a clean sandbox
  const startIdx = rendererSrc.indexOf('function removeContinuationTrayNodes()');
  const endIdx = rendererSrc.indexOf('function renderUnitLibraryCards()');
  assert.ok(startIdx > 0 && endIdx > startIdx);
  const snippet = rendererSrc.slice(startIdx, endIdx);

  const harness = new Function(
    'env',
    `
    const $ = id => env.nodesById[id] || null;
    const document = {
      createElement: tag => env.makeNode(tag),
      querySelectorAll: sel => sel === '#messages .continuation-tray'
        ? env.messagesBox.children.filter(c => String(c.className).includes('continuation-tray'))
        : []
    };
    const nearBottom = () => true;
    const followIfNeeded = () => {};
    let taskRunning = true;
    let awaitingTaskReply = true;
    let unitLatestReceipt = null;
    let pendingContinuationReceipt = null;
    ${snippet}
    return {
      renderUnitReceipt,
      flushPendingContinuationTray,
      syncContinuationTrayPosition,
      setDone: () => { taskRunning = false; awaitingTaskReply = false; }
    };
    `
  )({ nodesById, makeNode, messagesBox });

  // 1. Receipt arrives while taskRunning/awaitingTaskReply is still true (just like live IPC)
  harness.renderUnitReceipt({
    status: 'completed',
    summary: 'PROJECT EUCLID — Final Research Record',
    verifiedSteps: [],
    trapsNeutralized: 0,
    continuations: [{ label: 'Verify on a live source', prompt: 'Verify now', kind: 'verify' }],
    verifiedResults: [{ category: 'python_result', summary: 'Python verified: verified_up_to = 100000' }],
    verificationDiscrepancies: [{ kind: 'numeric_drift', message: 'Possible numeric mismatch for "verified_up_to": draft reports 1,000,000, but host-recorded python_result measured 100000.' }]
  });
  // Tray must NOT be appended yet while final message hasn't rendered
  assert.equal(messagesBox.children.length, 0);
  // Receipt card must already show host-recorded Verified Results + Discrepancy alert
  assert.equal(receiptBadge.textContent, 'Check discrepancies');
  assert.ok(receiptBody.children.some(c => c.className === 'unit-receipt-discrepancy'));
  assert.ok(receiptBody.children.some(c => c.className === 'unit-receipt-verified'));

  // 2. Final assistant reply appends to #messages, then send() finishes and flushes the tray
  const finalMsg = makeNode('message assistant', 'PROJECT EUCLID — Final Research Record');
  messagesBox.append(finalMsg);
  harness.setDone();
  harness.flushPendingContinuationTray();

  assert.equal(messagesBox.children.length, 2);
  assert.equal(messagesBox.children[0], finalMsg);
  assert.ok(messagesBox.children[1].className.includes('continuation-tray'));

  // 3. Even if a late saved-file card arrives afterward, syncContinuationTrayPosition keeps the tray last!
  const lateSaved = makeNode('saved-file-notice', 'Saved in this chat: es_hard_classes_100k.json');
  messagesBox.append(lateSaved);
  harness.syncContinuationTrayPosition();
  assert.equal(messagesBox.children.length, 3);
  assert.equal(messagesBox.children[0], finalMsg);
  assert.equal(messagesBox.children[1], lateSaved);
  assert.ok(messagesBox.children[2].className.includes('continuation-tray'));

  // 4. Hover-over expansion panel starts hidden, opens on chip hover/focus, and collapses on tray mouseleave
  const tray = messagesBox.children[2];
  const grid = tray.children.find(c => c.className === 'continuation-chips');
  const preview = tray.children.find(c => String(c.className).includes('continuation-preview'));
  assert.ok(grid && grid.children.length === 1);
  assert.ok(preview && preview.hidden === true);
  grid.children[0].onmouseenter();
  assert.equal(preview.hidden, false);
  assert.ok(String(grid.children[0].className).includes('is-active'));
  tray.onmouseleave();
  assert.equal(preview.hidden, true);
  assert.ok(!String(grid.children[0].className).includes('is-active'));
});

test('buildContinuationOptions extracts direct model offers and avoids generic comparison filler on walkthroughs and Python runs', () => {
  const { buildContinuationOptions } = require('../unit-loop');

  // Wikipedia donation walkthrough: should pick up the $5 monthly offer + fine print + manual guide, NOT "Compare one more option"
  const donateOpts = buildContinuationOptions({
    status: 'completed',
    pageHost: 'donate.wikimedia.org',
    pageUrl: 'https://donate.wikimedia.org/w/index.php?title=Special:LandingPage',
    request: 'Walk me through the Wikipedia donation page without submitting anything.',
    answer: 'There is a link for tax deductibility info and the donor policy. A note on next steps: the form is live and ready — I won\'t click the final donate/submit button.\n\nWant me to preview a specific option — say, a $5 monthly gift — so you can see what the flow looks like before you jump in?',
    hasFindings: true,
    sourceCount: 1
  });
  assert.ok(donateOpts.length >= 3);
  assert.match(donateOpts[0].label, /Preview \$5 monthly/i);
  assert.ok(donateOpts[0].label.length <= 28, 'Chip label must stay concise');
  assert.match(donateOpts[0].detail, /\$5 monthly/i);
  assert.match(donateOpts[0].prompt, /without clicking any final submit/i);
  assert.ok(donateOpts.some(o => /Check policy & terms/i.test(o.label)));
  assert.ok(donateOpts.some(o => /Guide manual step/i.test(o.label)));
  assert.ok(!donateOpts.some(o => /Dig deeper on top pick|Compare one more option/i.test(o.label)));

  // Python/math experiment run: offers inline plotting & edge-case tests with plain-English details
  const mathOpts = buildContinuationOptions({
    status: 'completed',
    request: 'Verify Erdos-Straus up to 100,000 in Python',
    answer: 'Verified all 6 hard residue classes up to 100,000.',
    hasPythonOrMath: true,
    hasSavedFiles: false
  });
  assert.ok(mathOpts.some(o => /Plot results inline/i.test(o.label)));
  assert.ok(mathOpts.some(o => /Test edge cases/i.test(o.label)));
  assert.ok(mathOpts.every(o => o.detail && o.detail.length > 15));

  // True multi-option comparison: still offers comparison-specific follow-ups
  const cmpOpts = buildContinuationOptions({
    status: 'completed',
    pageHost: 'ticketmaster.com',
    request: 'Compare 2 upcoming concerts in Raleigh, NC for 3 seats together',
    answer: '| Event | Price |\n| --- | --- |\n| Show A | $62 |\n| Show B | $75 |',
    hasFindings: true,
    sourceCount: 2
  });
  assert.ok(cmpOpts.some(o => /Inspect top pick/i.test(o.label)));
  assert.ok(cmpOpts.some(o => /Add 1 more option/i.test(o.label)));
  assert.ok(cmpOpts.every(o => o.detail && o.detail.length > 15));
});

test('auditFinalReportAgainstVerifiedResults avoids cross-unit false positives on multi-metric entities while still catching real drift', () => {
  const pyFact = extractVerifiedFact(
    'sandbox_run_python',
    { code: 'print("Hanging Rock: 2579 ft\\nHanging Rock: 9011 acres\\nPilot Mountain: 2421 ft, 3872 acres")' },
    JSON.stringify({
      ok: true,
      exitCode: 0,
      stdout: [
        'Hanging Rock: 2579 ft',
        'Hanging Rock: 9011 acres',
        'Pilot Mountain: 2421 ft (3872 acres)'
      ].join('\n')
    }),
    true
  );

  // 1. Report cites acreage (9,011 acres) next to Hanging Rock => must NOT falsely flag against 2579 ft
  const cleanAcreageOnly = auditFinalReportAgainstVerifiedResults({
    answer: 'Hanging Rock is the largest park (9,011 acres), while Pilot Mountain spans 3,872 acres.',
    runVerifiedFacts: [pyFact]
  });
  assert.equal(cleanAcreageOnly.discrepancies.length, 0);
  assert.equal(cleanAcreageOnly.warnings.length, 0);

  // 2. Report cites both elevation and acreage accurately => 0 warnings
  const cleanBoth = auditFinalReportAgainstVerifiedResults({
    answer: 'Hanging Rock reaches 2,579 ft and covers 9,011 acres. Pilot Mountain rises to 2,421 feet.',
    runVerifiedFacts: [pyFact]
  });
  assert.equal(cleanBoth.discrepancies.length, 0);

  // 3. Genuine elevation error in the same unit (ft) => STILL caught
  const badElevation = auditFinalReportAgainstVerifiedResults({
    answer: 'Hanging Rock rises to 2,999 ft across 9,011 acres.',
    runVerifiedFacts: [pyFact]
  });
  assert.equal(badElevation.discrepancies.length, 1);
  assert.ok(badElevation.warnings[0].includes('Hanging Rock'));
  assert.ok(badElevation.warnings[0].includes('2,999'));
  assert.ok(badElevation.warnings[0].includes('2579'));

  // 4. Genuine acreage error in acres => STILL caught
  const badAcreage = auditFinalReportAgainstVerifiedResults({
    answer: 'Hanging Rock covers 12,500 acres and reaches 2,579 ft.',
    runVerifiedFacts: [pyFact]
  });
  assert.equal(badAcreage.discrepancies.length, 1);
  assert.ok(badAcreage.warnings[0].includes('Hanging Rock'));
  assert.ok(badAcreage.warnings[0].includes('12,500'));
  assert.ok(badAcreage.warnings[0].includes('9011'));
});

test('auditFinalReportAgainstVerifiedResults skips algebraic expressions like (√2-1)*v_c1 = 3.1781 while catching standalone drift', () => {
  const orbitFact = extractVerifiedFact(
    'sandbox_run_python',
    { code: 'print("v_c1 = 7.672599 km/s\\ndv1 = 2.399352 km/s")' },
    JSON.stringify({
      ok: true,
      exitCode: 0,
      stdout: 'v_c1 = 7.672599 km/s\ndv1 = 2.399352 km/s\n'
    }),
    true
  );

  // 1. Algebraic expressions using v_c1 must NOT trigger false numeric mismatch warnings
  const cleanExpressions = auditFinalReportAgainstVerifiedResults({
    answer: [
      'Escape limit: total Δv -> (√2−1)·v_c1 = **3.1781 km/s**.',
      'ASCII form: (sqrt(2)-1)*v_c1 = 3.1781 km/s and 2 * v_c1 = 15.3452 km/s.',
      'Difference: v_p - v_c1 = 2.399352 km/s.',
      'Right-hand operation: v_c1 * 0.414214 = 3.1781 km/s, v_c1^2 = 58.8688 km^2/s^2, and sqrt(v_c1) = 2.7700.'
    ].join('\n'),
    runVerifiedFacts: [orbitFact]
  });
  assert.equal(cleanExpressions.discrepancies.length, 0);
  assert.equal(cleanExpressions.warnings.length, 0);

  // 2. Standalone misreporting of v_c1 (plain, bold, italic, or bullet) MUST still be caught
  for (const badDraft of [
    'Circular LEO speed: v_c1 = 3.1781 km/s.',
    '- **v_c1**: 3.1781 km/s',
    '* *v_c1* = 3.1781 km/s'
  ]) {
    const res = auditFinalReportAgainstVerifiedResults({
      answer: badDraft,
      runVerifiedFacts: [orbitFact]
    });
    assert.equal(res.discrepancies.length, 1, `Expected mismatch for: ${badDraft}`);
    assert.ok(res.warnings[0].includes('v_c1'));
    assert.ok(res.warnings[0].includes('3.1781'));
    assert.ok(res.warnings[0].includes('7.672599'));
  }

  // 3. Unicode-prefixed symbols (Δv_esc), asymptotic limits (v_c ~ √(μ/r) → 0), and alternate test points (at r = 10^6 km, v_c ≈ 0.207 km/s) must NOT false-trigger
  const marsFact = extractVerifiedFact(
    'sandbox_run_python',
    { code: 'print("v_c = 3.454210 km/s\\nv_esc = 4.884991 km/s\\ndv_esc = 1.430781 km/s")' },
    JSON.stringify({
      ok: true,
      exitCode: 0,
      stdout: 'v_c = 3.454210 km/s\nv_esc = 4.884991 km/s\ndv_esc = 1.430781 km/s\n'
    }),
    true
  );
  const marsReport = [
    '| Circular orbital velocity, v_c | √(μ/r) | **3.454210** | **3454.21** |',
    '| Escape velocity, v_esc | √(2μ/r) = √2·v_c | **4.884991** | **4884.99** |',
    '| Single-impulse escape burn, Δv_esc | (√2 − 1)·v_c | **1.430781** | **1430.78** |',
    '- v_c → √(μ/R) = 3.554659 km/s, v_esc → 5.027047 km/s.',
    '- v_c ~ √(μ/r) → 0. Numerically: at r = 10⁶ km, v_c ≈ 0.207 km/s; at r = 10⁹ km, v_c ≈ 0.0065 km/s.',
    '- After adding the Δv burn: (v_c + Δv_esc)²/2 − μ/r = **0.000e+00** exactly.'
  ].join('\n');
  const marsAudit = auditFinalReportAgainstVerifiedResults({
    answer: marsReport,
    runVerifiedFacts: [marsFact]
  });
  assert.equal(marsAudit.discrepancies.length, 0);
  assert.equal(marsAudit.warnings.length, 0);
});

test('completionAddendum omits sandbox files deleted later in the same run', () => {
  const { completionAddendum } = require('../task-harness');
  const onlyDeleted = completionAddendum({
    request: 'Create temp.txt, read it, then delete it.',
    answer: 'Done: verified and cleaned up.',
    actions: [
      { name: 'sandbox_save_draft', ok: true, savedName: 'temp.txt' },
      { name: 'sandbox_delete', ok: true, deletedName: 'temp.txt' }
    ],
    sources: []
  });
  assert.equal(onlyDeleted, '');

  const keptAndDeleted = completionAddendum({
    request: 'Create temp.txt and keep summary.md.',
    answer: 'All checks finished.',
    actions: [
      { name: 'sandbox_save_draft', ok: true, savedName: 'temp.txt' },
      { name: 'sandbox_save_draft', ok: true, savedName: 'summary.md' },
      { name: 'sandbox_delete', ok: true, deletedName: 'temp.txt' }
    ],
    sources: []
  });
  assert.ok(keptAndDeleted.includes('summary.md'));
  assert.ok(!keptAndDeleted.includes('temp.txt'));
});

test('runUnitAgent does not suggest Visual polish pass for plain .txt/Python drafts without a preview', async () => {
  const receipts = [];
  const c = new RunControl();
  let turn = 0;
  await runUnitAgent({
    endpoint: 'http://127.0.0.1:8081/v1',
    model: 'Qwen4-35B-A3B-Q6_K',
    modelContext: 65536,
    modelOutputLimit: 8192,
    maxSteps: 6,
    control: c,
    activeSignal: c.signal,
    profileJson: '{}',
    history: [],
    fetchFn: async () => ({ ok: true, status: 200, body: null, text: async () => '' }),
    readCompletion: async () => {
      turn += 1;
      if (turn === 1) {
        return {
          content: '',
          finish_reason: 'tool_calls',
          tool_calls: [{
            id: 'c1',
            function: {
              name: 'draft',
              arguments: JSON.stringify({ action: 'start_new', name: 'notes.txt', content: 'Sensor: 42.5 kPa\n' })
            }
          }]
        };
      }
      if (turn === 2) {
        return {
          content: '',
          finish_reason: 'tool_calls',
          tool_calls: [
            { id: 'c2', function: { name: 'sandbox', arguments: JSON.stringify({ action: 'save_draft', draft_name: 'notes.txt', path: 'notes.txt' }) } },
            { id: 'c3', function: { name: 'sandbox', arguments: JSON.stringify({ action: 'run_python', code: 'print(42.5 * 1.2)', purpose: 'Multiply sensor reading' }) } }
          ]
        };
      }
      return {
        content: 'Done. Sensor value preserved (42.5 kPa) and Python computed 51.0.',
        finish_reason: 'stop',
        tool_calls: []
      };
    },
    runLegacyTool: async (name, args) => {
      if (name === 'draft_start_new') {
        return JSON.stringify({ draft: args.name || 'notes.txt', version: 0, lines: 2 });
      }
      if (name === 'sandbox_save_draft') {
        return JSON.stringify({ saved: args.path || 'notes.txt', bytes: 64 });
      }
      if (name === 'sandbox_run_python') {
        return JSON.stringify({ exitCode: 0, stdout: '51.0\n', stderr: '' });
      }
      return JSON.stringify({ ok: true });
    },
    event: (type, val) => {
      if (type === 'unit-receipt') receipts.push(val);
    }
  }, 'Create notes.txt, save it, and compute 42.5 * 1.2 in sandbox Python without opening any websites.');

  const receipt = receipts.at(-1);
  assert.ok(receipt && Array.isArray(receipt.continuations), 'Expected unit-receipt with continuations');
  const labels = receipt.continuations.map(x => x.label);
  assert.ok(!labels.includes('Visual polish pass'), `Plain .txt/Python run must not suggest Visual polish pass, got: ${labels.join(', ')}`);
  assert.ok(!labels.includes('Verify visual framing'), `Plain .txt/Python run must not suggest Verify visual framing, got: ${labels.join(', ')}`);
});

