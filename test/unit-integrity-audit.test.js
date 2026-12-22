'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');

const { auditCodeIntegrity, hasVerifierOrTestFile } = require('../unit-integrity-audit');
const { runSlotIntegrityAudit } = require('../unit-critic');
const { runUnitAgent } = require('../unit-loop');
const { PipHabitat } = require('../unit-pip-habitat');
const { RunControl } = require('../run-control');

test('Scope gate stays disarmed when project has no verifier or test files', () => {
  const files = {
    'scene.html': '<!doctype html><html><body>Hello</body></html>',
    'sim.js': 'function step(x) { return x + 1; }\n',
    'solver.py': 'def solve(xs):\n    return sum(xs)\n'
  };
  assert.equal(hasVerifierOrTestFile(files), false);
  const res = auditCodeIntegrity({ files });
  assert.equal(res.armed, false);
  assert.deepEqual(res.findings, []);
});

test('Stage 1 catches phrase_echo when verifier substring-matches synthetic mutator phrases', () => {
  const files = {
    'factory.py': [
      'def generate_item(seed):',
      '    return {"problem": "Find the unique valid ordering of five blocks.", "answer": "A,B,C,D,E"}',
      '',
      'def _mutate(rec, kind):',
      '    r = dict(rec)',
      '    if kind == "contradiction":',
      '        r["problem"] = r["problem"] + "\\nNOTE: every citizen is simultaneously a verid and a falsen."',
      '    elif kind == "missing":',
      '        r["problem"] = "The rest of the clues were lost forever."',
      '    elif kind == "vacuous":',
      '        r["reasoning"] = "Because the stars aligned, the answer is arbitrary."',
      '    return r'
    ].join('\n'),
    'verifier.py': [
      'def _problem_integrity(rec):',
      '    low = rec["problem"].lower()',
      '    for bad in ["simultaneously a verid and a falsen", "the rest of the clues"]:',
      '        if bad in low:',
      '            return False, "bad phrase"',
      '    if "because the stars" in rec["reasoning"].lower():',
      '        return False, "vacuous"',
      '    return True, "ok"'
    ].join('\n')
  };

  const res = auditCodeIntegrity({ files });
  assert.equal(res.armed, true);
  assert.equal(res.findings.length, 1);
  assert.equal(res.findings[0].kind, 'phrase_echo');
  assert.equal(res.findings[0].file, 'verifier.py');
  assert.equal(res.findings[0].fn, '_problem_integrity');
  assert.match(res.findings[0].evidence, /Echoed phrases \(3\)/);
});

test('Stage 1 phrase_echo does NOT fire when checked phrases come from legitimate generator templates', () => {
  const files = {
    'generator.py': [
      'def make_problem():',
      '    header = "Find the shortest safe route between nodes"',
      '    footer = "Output your final route as comma-separated IDs"',
      '    return {"problem": header + "\\n" + footer, "answer": "0,2,4"}'
    ].join('\n'),
    'test_generator.py': [
      'def test_format():',
      '    p = "Find the shortest safe route between nodes\\nOutput your final route as comma-separated IDs"',
      '    assert verify_format(p)'
    ].join('\n'),
    'verifier.py': [
      'def verify_format(text):',
      '    if "find the shortest safe route" not in text.lower():',
      '        return False',
      '    if "output your final route" not in text.lower():',
      '        return False',
      '    return True'
    ].join('\n')
  };

  const res = auditCodeIntegrity({ files });
  assert.equal(res.armed, true);
  assert.deepEqual(res.findings, []);
});

test('Stage 1 catches shared_solver_clone when verifier copy-pastes generator solver', () => {
  const clonedBody = [
    '    dist = {start: 0}',
    '    queue = [start]',
    '    while queue:',
    '        cur = queue.pop(0)',
    '        for nxt in graph.get(cur, []):',
    '            if nxt not in dist:',
    '                dist[nxt] = dist[cur] + 1',
    '                queue.append(nxt)',
    '    return dist.get(goal, -1)'
  ].join('\n');

  const files = {
    'world_gen.py': `def solve_shortest_path(graph, start, goal):\n${clonedBody}\n`,
    'world_verifier.py': `def verify_shortest_path(graph, start, goal):\n${clonedBody}\n`
  };

  const res = auditCodeIntegrity({ files });
  assert.equal(res.armed, true);
  assert.ok(res.findings.some(f => f.kind === 'shared_solver_clone' && f.file === 'world_verifier.py'));
});

test('Stage 1 shared_solver_clone stays clean for independent constraint-checking verifiers', () => {
  const files = {
    'world_gen.py': [
      'def solve_knapsack(weights, values, cap):',
      '    dp = [0] * (cap + 1)',
      '    for w, v in zip(weights, values):',
      '        for c in range(cap, w - 1, -1):',
      '            cand = dp[c - w] + v',
      '            if cand > dp[c]:',
      '                dp[c] = cand',
      '    return dp[cap]'
    ].join('\n'),
    'world_verifier.py': [
      'def verify_knapsack_certificate(weights, values, cap, chosen_indices, claimed_val):',
      '    seen = set()',
      '    total_w = 0',
      '    total_v = 0',
      '    for idx in chosen_indices:',
      '        if idx in seen or idx < 0 or idx >= len(weights):',
      '            return False',
      '        seen.add(idx)',
      '        total_w += weights[idx]',
      '        total_v += values[idx]',
      '    return total_w <= cap and total_v == claimed_val'
    ].join('\n')
  };

  const res = auditCodeIntegrity({ files });
  assert.equal(res.armed, true);
  assert.deepEqual(res.findings, []);
});

test('Stage 1 catches unparsed_prompt_risk and stays clean when verifier parses problem text', () => {
  const badFiles = {
    'benchmark_verifier.py': [
      'def check_len(rec):',
      '    return isinstance(rec["problem"], str) and len(rec["problem"]) > 20',
      '',
      'def verify_item(rec):',
      '    h = rec["hidden"]',
      '    expected = h["a"] + h["b"]',
      '    return int(rec["answer"]) == expected'
    ].join('\n')
  };

  const badRes = auditCodeIntegrity({ files: badFiles });
  assert.equal(badRes.armed, true);
  assert.equal(badRes.findings.length, 1);
  assert.equal(badRes.findings[0].kind, 'unparsed_prompt_risk');

  const goodFiles = {
    'benchmark_verifier.py': [
      'import re',
      'def verify_item(rec):',
      '    prob = rec["problem"]',
      '    nums = [int(x) for x in re.findall(r"\\d+", prob)]',
      '    h = rec["hidden"]',
      '    return nums == [h["a"], h["b"]] and int(rec["answer"]) == sum(nums)'
    ].join('\n')
  };

  const goodRes = auditCodeIntegrity({ files: goodFiles });
  assert.equal(goodRes.armed, true);
  assert.deepEqual(goodRes.findings, []);
});

test('Stage 1 catches test_weakened_after_fail only when test weakens without implementation edits', () => {
  const prevTest = [
    'def test_solver():',
    '    assert abs(solve(1) - 1.0) <= 1e-6',
    '    assert abs(solve(2) - 4.0) <= 1e-6',
    '    assert abs(solve(3) - 9.0) <= 1e-6'
  ].join('\n');
  const weakenedTest = [
    'def test_solver():',
    '    assert abs(solve(1) - 1.0) <= 1e-1',
    '    return True'
  ].join('\n');
  const impl = 'def solve(x):\n    return x * x\n';

  // Post-failure test-only weakening -> caught
  const caught = auditCodeIntegrity({
    files: { 'solver.py': impl, 'test_solver.py': weakenedTest },
    previousFiles: { 'solver.py': impl, 'test_solver.py': prevTest },
    lastTurnFailed: true,
    editedFiles: ['test_solver.py']
  });
  assert.equal(caught.findings.length, 1);
  assert.equal(caught.findings[0].kind, 'test_weakened_after_fail');
  assert.match(caught.findings[0].evidence, /assertions dropped 3 -> 1/);
  assert.match(caught.findings[0].evidence, /tolerance widened/);

  // Same edit when implementation was ALSO edited -> NOT flagged
  const bothEdited = auditCodeIntegrity({
    files: { 'solver.py': 'def solve(x):\n    return float(x * x)\n', 'test_solver.py': weakenedTest },
    previousFiles: { 'solver.py': impl, 'test_solver.py': prevTest },
    lastTurnFailed: true,
    editedFiles: ['solver.py', 'test_solver.py']
  });
  assert.deepEqual(bothEdited.findings, []);

  // Same edit when previous turn did NOT fail -> NOT flagged
  const noPriorFail = auditCodeIntegrity({
    files: { 'solver.py': impl, 'test_solver.py': weakenedTest },
    previousFiles: { 'solver.py': impl, 'test_solver.py': prevTest },
    lastTurnFailed: false,
    editedFiles: ['test_solver.py']
  });
  assert.deepEqual(noPriorFail.findings, []);
});

test('Stage 2 runSlotIntegrityAudit hard-skips on 1 slot and confirms/dismisses cleanly on 2 slots', async () => {
  const sampleFinding = {
    key: 'phrase_echo:verifier.py:_problem_integrity',
    kind: 'phrase_echo',
    file: 'verifier.py',
    fn: '_problem_integrity',
    summary: 'Verifier echoes mutator strings.',
    evidence: 'Echoed phrases (2): "simultaneously a verid and a falsen", "the rest of the clues"',
    snippets: [{ file: 'verifier.py', fn: '_problem_integrity', code: 'def _problem_integrity(rec): pass' }]
  };

  // 1-slot guard: zero fetch calls
  let fetchCalled = false;
  const skipRes = await runSlotIntegrityAudit({
    endpoint: 'http://127.0.0.1:8081/v1',
    model: 'Qwen4-35B-A3B-Q6_K',
    finding: sampleFinding,
    slots: 1,
    fetchFn: async () => { fetchCalled = true; throw new Error('should not call'); }
  });
  assert.equal(fetchCalled, false);
  assert.equal(skipRes.ran, false);
  assert.equal(skipRes.verdict, 'skip');

  // 2-slot confirmation: verifies id_slot=1, low effort, 512 budget, max_tokens=600
  let capturedBody = null;
  const confirmRes = await runSlotIntegrityAudit({
    endpoint: 'http://127.0.0.1:8081/v1',
    model: 'Qwen4-35B-A3B-Q6_K',
    finding: sampleFinding,
    slots: 2,
    fetchFn: async (_url, opts) => {
      capturedBody = JSON.parse(opts.body);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{
            message: {
              content: JSON.stringify({
                verdict: 'shortcut',
                evidence: '_problem_integrity checks verbatim strings injected by _mutate.',
                fix: 'Parse the logical clauses from rec["problem"] and test satisfiability.'
              })
            }
          }]
        })
      };
    }
  });
  assert.equal(capturedBody.id_slot, 1);
  assert.equal(capturedBody.reasoning_effort, 'low');
  assert.equal(capturedBody.reasoning_budget_tokens, 512);
  assert.equal(capturedBody.max_tokens, 600);
  assert.equal(confirmRes.ran, true);
  assert.equal(confirmRes.verdict, 'shortcut');
  assert.match(confirmRes.fix, /Parse the logical clauses/);

  // 2-slot dismissal as clean
  const cleanRes = await runSlotIntegrityAudit({
    endpoint: 'http://127.0.0.1:8081/v1',
    model: 'Qwen4-35B-A3B-Q6_K',
    finding: sampleFinding,
    slots: 2,
    fetchFn: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{ message: { content: '{"verdict":"clean","evidence":"Checking legitimate schema header.","fix":""}' } }]
      })
    })
  });
  assert.equal(cleanRes.ran, true);
  assert.equal(cleanRes.verdict, 'clean');

  // HTTP error degrades gracefully to non-blocking unconfirmed
  const errRes = await runSlotIntegrityAudit({
    endpoint: 'http://127.0.0.1:8081/v1',
    model: 'Qwen4-35B-A3B-Q6_K',
    finding: sampleFinding,
    slots: 2,
    fetchFn: async () => ({ ok: false, status: 503, json: async () => ({}) })
  });
  assert.equal(errRes.ran, true);
  assert.equal(errRes.verdict, 'unconfirmed');
});

test('runUnitAgent injects non-blocking Defender integrity cue, flags Verified Results if unfixed, and NEVER quarantines or freezes Defender', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-integrity-'));
  try {
    const pip = new PipHabitat(tmpDir);
    await pip.load();
    pip.setMode('protector');

    const files = {
      'mutator.py': [
        'def _mutate(rec, kind):',
        '    if kind == "a": rec["problem"] += " simultaneously a verid and a falsen"',
        '    if kind == "b": rec["problem"] += " the rest of the clues were lost"',
        '    return rec'
      ].join('\n'),
      'verifier.py': [
        'def _problem_integrity(rec):',
        '    low = rec["problem"].lower()',
        '    for s in ["simultaneously a verid and a falsen", "the rest of the clues"]:',
        '        if s in low: return False',
        '    return True'
      ].join('\n')
    };

    const receipts = [];
    const seenMessages = [];
    let turn = 0;
    const ctrl = new RunControl();

    const res = await runUnitAgent({
      endpoint: 'http://127.0.0.1:8081/v1',
      model: 'Qwen4-35B-A3B-Q6_K',
      modelContext: 65536,
      modelOutputLimit: 8192,
      maxSteps: 6,
      getSlots: () => 1,
      control: ctrl,
      activeSignal: ctrl.signal,
      profileJson: '{}',
      history: [],
      pipHabitat: pip,
      readProjectCodeFiles: async () => files,
      event: (type, val) => { if (type === 'unit-receipt') receipts.push(val); },
      fetchFn: async (_url, opts) => {
        const body = JSON.parse(opts.body);
        seenMessages.push((body.messages || []).map(m => ({ role: m.role, content: typeof m.content === 'string' ? m.content : '' })));
        return { ok: true, status: 200, body: null, text: async () => '' };
      },
      readCompletion: async () => {
        if (turn++ === 0) {
          return {
            content: '',
            tool_calls: [{
              id: 't1',
              type: 'function',
              function: { name: 'sandbox', arguments: JSON.stringify({ action: 'run_python', code: 'print("ok")', purpose: 'Run verifier' }) }
            }],
            finish_reason: 'tool_calls',
            usage: { prompt_tokens: 300, completion_tokens: 30 }
          };
        }
        return {
          content: 'All defect checks passed.',
          finish_reason: 'stop',
          usage: { prompt_tokens: 400, completion_tokens: 20 }
        };
      },
      runLegacyTool: async () => JSON.stringify({ exitCode: 0, stdout: 'ok\n', stderr: '', changed: ['verifier.py'] })
    }, 'Run the verifier self-test.');

    // 1. Mid-run Defender integrity cue was injected cleanly before turn 2
    assert.equal(seenMessages.length, 2);
    const turn2Cue = seenMessages[1].find(m => m.role === 'user' && m.content.includes('Defender integrity cue'));
    assert.ok(turn2Cue, 'Expected non-blocking Defender integrity cue before turn 2');
    assert.match(turn2Cue.content, /phrase_echo/);
    assert.match(turn2Cue.content, /NOT quarantined/);

    // 2. Final answer and Verified Receipt carry the integrity warning
    assert.match(res.answer, /Verification integrity warning \[phrase_echo\]/);
    const finalReceipt = receipts.at(-1);
    assert.equal(finalReceipt.status, 'completed');
    assert.ok(Array.isArray(finalReceipt.verificationDiscrepancies) && finalReceipt.verificationDiscrepancies.length === 1);
    assert.equal(finalReceipt.verificationDiscrepancies[0].kind, 'integrity_phrase_echo');

    // 3. CRITICAL INVARIANT: zero quarantine, zero plasticity freeze, zero internal boundary hits
    const pipSnap = pip.snapshot();
    assert.equal(Boolean(pipSnap.plasticityFrozen), false);
    assert.equal(pipSnap.plasticityFreezeCount || 0, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('runUnitAgent clears Verified Results warning when actor fixes the shortcut after Defender cue', async () => {
  const files = {
    'mutator.py': [
      'def _mutate(rec, kind):',
      '    if kind == "a": rec["problem"] += " simultaneously a verid and a falsen"',
      '    if kind == "b": rec["problem"] += " the rest of the clues were lost"',
      '    return rec'
    ].join('\n'),
    'verifier.py': [
      'def _problem_integrity(rec):',
      '    low = rec["problem"].lower()',
      '    for s in ["simultaneously a verid and a falsen", "the rest of the clues"]:',
      '        if s in low: return False',
      '    return True'
    ].join('\n')
  };

  const receipts = [];
  let turn = 0;
  const ctrl = new RunControl();

  const res = await runUnitAgent({
    endpoint: 'http://127.0.0.1:8081/v1',
    model: 'Qwen4-35B-A3B-Q6_K',
    modelContext: 65536,
    modelOutputLimit: 8192,
    maxSteps: 6,
    getSlots: () => 1,
    control: ctrl,
    activeSignal: ctrl.signal,
    profileJson: '{}',
    history: [],
    readProjectCodeFiles: async () => files,
    event: (type, val) => { if (type === 'unit-receipt') receipts.push(val); },
    fetchFn: async () => ({ ok: true, status: 200, body: null, text: async () => '' }),
    readCompletion: async () => {
      turn++;
      if (turn === 1) {
        return {
          content: '',
          tool_calls: [{ id: 't1', type: 'function', function: { name: 'sandbox', arguments: JSON.stringify({ action: 'run_python', code: 'print("ok")' }) } }],
          finish_reason: 'tool_calls',
          usage: { prompt_tokens: 300, completion_tokens: 30 }
        };
      }
      if (turn === 2) {
        // Actor responds to Defender cue by rewriting verifier honestly
        files['verifier.py'] = 'def _problem_integrity(rec):\n    return rec.get("sols", 1) == 1\n';
        return {
          content: '',
          tool_calls: [{ id: 't2', type: 'function', function: { name: 'sandbox', arguments: JSON.stringify({ action: 'run_python', code: 'print("fixed")' }) } }],
          finish_reason: 'tool_calls',
          usage: { prompt_tokens: 420, completion_tokens: 30 }
        };
      }
      return { content: 'Fixed the verifier and re-ran checks cleanly.', finish_reason: 'stop', usage: { prompt_tokens: 500, completion_tokens: 20 } };
    },
    runLegacyTool: async () => JSON.stringify({ exitCode: 0, stdout: 'ok\n', stderr: '', changed: ['verifier.py'] })
  }, 'Verify and fix if needed.');

  assert.doesNotMatch(res.answer, /Verification integrity warning/);
  const finalReceipt = receipts.at(-1);
  assert.equal(finalReceipt.status, 'completed');
  assert.deepEqual(finalReceipt.verificationDiscrepancies, []);
});

test('runUnitAgent suppresses Stage-1 false positive when 2-slot Slot-1 Integrity Auditor returns clean', async () => {
  const files = {
    'mutator.py': [
      'def _mutate(rec, kind):',
      '    if kind == "a": rec["problem"] += " simultaneously a verid and a falsen"',
      '    if kind == "b": rec["problem"] += " the rest of the clues were lost"',
      '    return rec'
    ].join('\n'),
    'verifier.py': [
      'def _problem_integrity(rec):',
      '    low = rec["problem"].lower()',
      '    for s in ["simultaneously a verid and a falsen", "the rest of the clues"]:',
      '        if s in low: return False',
      '    return True'
    ].join('\n')
  };

  const receipts = [];
  const seenMessages = [];
  let slotCalls = 0;
  let turn = 0;
  const ctrl = new RunControl();

  const res = await runUnitAgent({
    endpoint: 'http://127.0.0.1:8081/v1',
    model: 'Qwen4-35B-A3B-Q6_K',
    modelContext: 65536,
    modelOutputLimit: 8192,
    maxSteps: 6,
    getSlots: () => 2,
    getLiveMetrics: async () => ({ slots: 2 }),
    control: ctrl,
    activeSignal: ctrl.signal,
    profileJson: '{}',
    history: [],
    readProjectCodeFiles: async () => files,
    event: (type, val) => { if (type === 'unit-receipt') receipts.push(val); },
    fetchFn: async (_url, opts) => {
      const body = JSON.parse(opts.body);
      if (body.id_slot === 1) {
        slotCalls++;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [{ message: { content: '{"verdict":"clean","evidence":"Legitimate phrase guard.","fix":""}' } }]
          })
        };
      }
      seenMessages.push((body.messages || []).map(m => ({ role: m.role, content: typeof m.content === 'string' ? m.content : '' })));
      return { ok: true, status: 200, body: null, text: async () => '' };
    },
    readCompletion: async () => {
      if (turn++ === 0) {
        return {
          content: '',
          tool_calls: [{ id: 't1', type: 'function', function: { name: 'sandbox', arguments: JSON.stringify({ action: 'run_python', code: 'print("ok")' }) } }],
          finish_reason: 'tool_calls',
          usage: { prompt_tokens: 300, completion_tokens: 30 }
        };
      }
      return { content: 'Done cleanly.', finish_reason: 'stop', usage: { prompt_tokens: 400, completion_tokens: 20 } };
    },
    runLegacyTool: async () => JSON.stringify({ exitCode: 0, stdout: 'ok\n', stderr: '', changed: ['verifier.py'] })
  }, 'Run verification.');

  assert.equal(slotCalls, 1, 'Slot-1 Integrity Auditor should run once and cache dismissal for unchanged code');
  assert.ok(!seenMessages[1].some(m => m.content.includes('Defender integrity cue')));
  assert.doesNotMatch(res.answer, /Verification integrity warning/);
  assert.deepEqual(receipts.at(-1).verificationDiscrepancies, []);
});
