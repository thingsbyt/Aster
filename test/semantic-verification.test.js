const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

const { buildUnitSystemPrompt } = require('../system-prompt');
const { isQuantitativeSemanticTask, runSlotSemanticSkeptic } = require('../unit-critic');
const { runUnitAgent } = require('../unit-loop');
const { RunControl } = require('../run-control');

test('system-prompt.js includes concise quantitative/scientific sanity-check guidance without em dashes', () => {
  const prompt = buildUnitSystemPrompt('{}');
  assert.match(prompt, /Quantitative & scientific sanity checks:/);
  assert.match(prompt, /units and order of magnitude/i);
  assert.match(prompt, /2 limiting cases or conservation invariants/i);
  assert.match(prompt, /one independent method/i);
  const line = prompt.split(/\r?\n/).find(l => l.includes('Quantitative & scientific sanity checks:')) || '';
  assert.equal(line.includes('\u2014'), false, 'New prompt guidance should not contain em dashes');
});

test('isQuantitativeSemanticTask fires for computed Python/calculation runs and skips non-quantitative runs', () => {
  assert.equal(
    isQuantitativeSemanticTask({
      goal: 'Compute the kinetic energy of a 4 kg object moving at 10 m/s',
      verifiedResults: [{ category: 'python_result', summary: 'KE = 200 J' }],
      codeSnippets: [{ file: 'run_python', code: 'm = 4; v = 10; print(0.5 * m * v**2)' }]
    }),
    true
  );
  assert.equal(
    isQuantitativeSemanticTask({
      goal: 'Draft a short thank-you note to my neighbor',
      verifiedResults: [],
      codeSnippets: []
    }),
    false
  );
  assert.equal(
    isQuantitativeSemanticTask({
      goal: 'Check the preview layout of the card',
      verifiedResults: [{ category: 'preview_check', summary: '0 console errors' }],
      codeSnippets: []
    }),
    false
  );
});

test('runSlotSemanticSkeptic enforces 1-slot zero-fetch hard guard and runs stripped-context check on 2+ slots', async () => {
  let fetches = 0;
  const mockFetch = async () => {
    fetches++;
    throw new Error('Should never fetch on 1 slot');
  };

  // 1-slot hard guard: zero fetches
  const single = await runSlotSemanticSkeptic({
    endpoint: 'http://127.0.0.1:8081/v1',
    model: 'qwen4',
    goal: 'Compute orbital velocity at 400 km altitude',
    codeSnippets: [{ file: 'orbit.py', code: 'v = (GM / r) ** 0.5' }],
    verifiedResults: [{ category: 'python_result', summary: 'v = 7668.6 m/s' }],
    finalAnswer: 'Orbital velocity is 7,668.6 m/s.',
    slots: 1,
    fetchFn: mockFetch
  });
  assert.equal(fetches, 0);
  assert.equal(single.ran, false);
  assert.equal(single.checkedConcept, false);
  assert.equal(single.status, 'unverified_single_slot');

  // 2-slot stripped-context flag check
  let capturedBody = null;
  const flagFetch = async (_url, opts) => {
    capturedBody = JSON.parse(opts.body);
    return {
      ok: true,
      async json() {
        return {
          choices: [{
            message: {
              content: JSON.stringify({
                status: 'flag',
                summary: 'Code computes m*v^2 without the 1/2 factor for kinetic energy.',
                issues: [{
                  kind: 'formula_bug',
                  claim: 'ke = m * v**2',
                  concern: 'Missing factor of 0.5 in classical kinetic energy (1/2 m v^2).',
                  check: 'Verify against 0.5 * 4 * 10^2 = 200 J.'
                }]
              })
            }
          }]
        };
      }
    };
  };
  const flagged = await runSlotSemanticSkeptic({
    endpoint: 'http://127.0.0.1:8081/v1',
    model: 'Qwen4-35B-A3B',
    goal: 'Compute the kinetic energy of a 4 kg object at 10 m/s',
    codeSnippets: [{ file: 'run_python', code: 'm = 4\nv = 10\nke = m * v**2\nprint(f"KE = {ke} J")' }],
    verifiedResults: [{ category: 'python_result', summary: 'KE = 400 J' }],
    finalAnswer: 'The kinetic energy is 400 J.',
    slots: 2,
    fetchFn: flagFetch
  });
  assert.equal(capturedBody.id_slot, 1);
  assert.equal(capturedBody.messages.length, 2);
  const payload = JSON.parse(capturedBody.messages[1].content);
  assert.deepEqual(Object.keys(payload).sort(), ['code_definitions', 'final_report_excerpt', 'user_goal', 'verified_tool_outputs']);
  assert.equal(flagged.ran, true);
  assert.equal(flagged.checkedConcept, true);
  assert.equal(flagged.status, 'flag');
  assert.equal(flagged.issues.length, 1);
  assert.equal(flagged.issues[0].kind, 'formula_bug');

  // Fault isolation on network failure: advisory unavailable, never throws
  const failed = await runSlotSemanticSkeptic({
    endpoint: 'http://127.0.0.1:8081/v1',
    model: 'qwen4',
    goal: 'Compute kinetic energy',
    codeSnippets: [{ file: 'run_python', code: 'print(200)' }],
    verifiedResults: [{ category: 'python_result', summary: '200' }],
    finalAnswer: '200 J',
    slots: 2,
    fetchFn: async () => { throw new Error('ECONNREFUSED'); }
  });
  assert.equal(failed.ran, true);
  assert.equal(failed.checkedConcept, false);
  assert.equal(failed.status, 'unavailable');
});

test('runUnitAgent runs Slot-1 Semantic Skeptic on 2-slot quantitative runs, skips on 1-slot, and emits receipt tiers', async () => {
  async function runScenario({ slots, quantitative, skepticVerdict = 'flag' }) {
    const receipts = [];
    const c = new RunControl();
    let step = 0;
    let skepticCalls = 0;
    let skepticPayload = null;
    const fetchFn = async (_url, opts) => {
      const body = opts?.body ? JSON.parse(opts.body) : {};
      if (body.id_slot === 1) {
        skepticCalls++;
        skepticPayload = JSON.parse(body.messages[1].content);
        const reply = skepticVerdict === 'flag'
          ? {
            status: 'flag',
            summary: 'Missing 0.5 factor in kinetic energy formula.',
            issues: [{
              kind: 'formula_bug',
              claim: 'ke = m * v**2',
              concern: 'Kinetic energy is 0.5 * m * v^2, not m * v^2.',
              check: 'Compare 0.5 * 4 * 100 = 200 J against 400 J.'
            }]
          }
          : {
            status: 'clean',
            summary: 'Formula, units, and output are conceptually consistent.',
            issues: []
          };
        return {
          ok: true,
          status: 200,
          async json() {
            return { choices: [{ message: { content: JSON.stringify(reply) } }] };
          }
        };
      }
      return { ok: true, status: 200, body: null, text: async () => '' };
    };

    const res = await runUnitAgent({
      endpoint: 'http://127.0.0.1:8081/v1',
      model: 'qwen4',
      contextLimit: 32768,
      modelOutputLimit: 8192,
      maxSteps: 6,
      control: c,
      activeSignal: c.signal,
      profileJson: '{}',
      history: [],
      getSlots: () => slots,
      fetchFn,
      readCompletion: async () => {
        step++;
        if (quantitative && step === 1) {
          return {
            content: '',
            finish_reason: 'tool_calls',
            tool_calls: [{
              id: 'call_py_1',
              function: {
                name: 'sandbox',
                arguments: JSON.stringify({
                  action: 'run_python',
                  purpose: 'Compute kinetic energy',
                  code: skepticVerdict === 'flag'
                    ? 'm = 4\nv = 10\nke = m * v**2\nprint(f"KE = {ke} J")'
                    : 'm = 4\nv = 10\nke = 0.5 * m * v**2\nprint(f"KE = {ke} J")'
                })
              }
            }]
          };
        }
        return {
          content: quantitative
            ? (skepticVerdict === 'flag' ? 'Computed kinetic energy: 400 J.' : 'Computed kinetic energy: 200 J.')
            : 'Here is a short thank-you note: Thanks so much for helping with the garden!',
          finish_reason: 'stop',
          tool_calls: []
        };
      },
      runLegacyTool: async (name) => {
        if (name === 'sandbox_run_python') {
          return JSON.stringify({
            ok: true,
            exitCode: 0,
            stdout: skepticVerdict === 'flag' ? 'KE = 400 J\n' : 'KE = 200 J\n',
            stderr: ''
          });
        }
        return JSON.stringify({ ok: true });
      },
      saveHistory: async () => {},
      saveUnitMetrics: async () => {},
      event: (type, value) => {
        if (type === 'unit-receipt') receipts.push(value);
      }
    }, quantitative ? 'Compute the kinetic energy of a 4 kg object moving at 10 m/s using Python.' : 'Write a short thank-you note to my neighbor.');
    return { res, receipts, skepticCalls, skepticPayload };
  }

  // 1) 2-slot quantitative run with formula bug -> flagged advisory, never stalls
  const flagged = await runScenario({ slots: 2, quantitative: true, skepticVerdict: 'flag' });
  assert.equal(flagged.skepticCalls, 1);
  assert.ok(flagged.skepticPayload.code_definitions.some(s => s.code.includes('ke = m * v**2')));
  assert.match(flagged.res.answer, /Concept-check advisory \(Slot-1 Semantic Skeptic\)/);
  assert.equal(flagged.receipts.length, 1);
  assert.equal(flagged.receipts[0].semanticVerification.executionVerified, true);
  assert.equal(flagged.receipts[0].semanticVerification.conceptChecked, true);
  assert.equal(flagged.receipts[0].semanticVerification.conceptStatus, 'flag');
  assert.equal(flagged.receipts[0].semanticVerification.issues.length, 1);

  // 2) 2-slot quantitative run with clean formula -> conceptStatus clean, no advisory appended
  const clean = await runScenario({ slots: 2, quantitative: true, skepticVerdict: 'clean' });
  assert.equal(clean.skepticCalls, 1);
  assert.doesNotMatch(clean.res.answer, /Concept-check advisory/);
  assert.equal(clean.receipts[0].semanticVerification.executionVerified, true);
  assert.equal(clean.receipts[0].semanticVerification.conceptChecked, true);
  assert.equal(clean.receipts[0].semanticVerification.conceptStatus, 'clean');

  // 3) 1-slot quantitative run -> zero Slot-1 calls, honest unverified_single_slot receipt
  const single = await runScenario({ slots: 1, quantitative: true, skepticVerdict: 'flag' });
  assert.equal(single.skepticCalls, 0);
  assert.equal(single.receipts[0].semanticVerification.executionVerified, true);
  assert.equal(single.receipts[0].semanticVerification.conceptChecked, false);
  assert.equal(single.receipts[0].semanticVerification.conceptStatus, 'unverified_single_slot');

  // 4) 2-slot non-quantitative chat -> zero Slot-1 Semantic Skeptic calls
  const nonQuant = await runScenario({ slots: 2, quantitative: false });
  assert.equal(nonQuant.skepticCalls, 0);
  assert.equal(nonQuant.receipts[0].semanticVerification, null);
});

test('renderer.js and style.css distinguish Execution-verified vs Concept-checked in Verified Results receipt', async () => {
  const renderer = await fs.readFile(path.join(__dirname, '..', 'renderer.js'), 'utf8');
  const css = await fs.readFile(path.join(__dirname, '..', 'style.css'), 'utf8');
  assert.match(renderer, /Execution-verified/);
  assert.match(renderer, /Concept-checked \(Slot-1\)/);
  assert.match(renderer, /Concept advisory \(Slot-1\)/);
  assert.match(renderer, /Concept not checked \(1-slot\)/);
  assert.match(renderer, /unit-receipt-tiers/);
  assert.match(renderer, /unit-receipt-concept-advisory/);
  assert.match(css, /\.unit-receipt-tiers/);
  assert.match(css, /\.unit-receipt-tier\.is-ok/);
  assert.match(css, /\.unit-receipt-concept-advisory/);
});
