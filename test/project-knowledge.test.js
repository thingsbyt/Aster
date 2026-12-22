const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const {
  extractVerifiedFact,
  extractDeadEnd,
  matchDeadEnd,
  mergeProjectKnowledge,
  formatProjectKnowledgeDigest
} = require('../project-knowledge');
const { ChatStore } = require('../chat-store');
const { applySummary } = require('../compaction');
const { runUnitAgent } = require('../unit-loop');
const { RunControl } = require('../run-control');
const { PipHabitat } = require('../unit-pip-habitat');

test('project-knowledge extracts verifiedFacts and deadEnds, filters secrets, and matches repeated approaches cleanly', () => {
  const calcFact = extractVerifiedFact(
    'calculate_quantities',
    { steps: [{ label: 'KE', expression: '0.5 * 42 * 18 * 18' }] },
    JSON.stringify({ ok: true, results: [{ label: 'KE', value: 6804, unit: 'J' }] }),
    true
  );
  assert.ok(calcFact);
  assert.equal(calcFact.category, 'calculation');
  assert.ok(calcFact.summary.includes('KE = 6804 J'));

  const pyFact = extractVerifiedFact(
    'sandbox_run_python',
    { code: 'print(6804)' },
    JSON.stringify({ ok: true, exitCode: 0, stdout: '6 residue classes verified to 100k', files: ['es_hard_classes.json'] }),
    true
  );
  assert.ok(pyFact);
  assert.equal(pyFact.category, 'python_result');
  assert.ok(pyFact.summary.includes('6 residue classes verified'));

  // Secrets must never be recorded
  const secretFact = extractVerifiedFact(
    'sandbox_run_python',
    { code: 'print(token)' },
    JSON.stringify({ ok: true, exitCode: 0, stdout: 'api_key=sk-1234567890abcdef1234567890abcdef' }),
    true
  );
  assert.equal(secretFact, null);

  // Environmental limit dead-end matches immediately on count >= 1
  const blockedEnd = extractDeadEnd(
    'open_site',
    { url: 'https://blocked.example.com/api' },
    'Action failed: This URL was blocked by Sites policy.',
    false,
    { url: 'https://blocked.example.com/api' }
  );
  assert.ok(blockedEnd);
  assert.equal(blockedEnd.category, 'env_limit');
  const hitBlocked = matchDeadEnd([blockedEnd], 'open_site', { url: 'https://blocked.example.com/api#frag' });
  assert.ok(hitBlocked);

  // Interactive control failure requires count >= 2 unless env_limit (avoids false alarm on transient DOM miss)
  const ctrlMiss = extractDeadEnd(
    'click_control',
    { expected_label: 'Search' },
    'Action failed: Control temporarily detached.',
    false,
    { url: 'https://example.com/' }
  );
  assert.equal(ctrlMiss.category, 'failed_approach');
  assert.equal(matchDeadEnd([ctrlMiss], 'click_control', { expected_label: 'Search' }, 'https://example.com/'), null);
  assert.ok(matchDeadEnd([{ ...ctrlMiss, count: 2 }], 'click_control', { expected_label: 'Search' }, 'https://example.com/'));

  // Empty ledger adds zero text
  assert.equal(formatProjectKnowledgeDigest({ verifiedFacts: [], deadEnds: [] }), '');
  const digest = formatProjectKnowledgeDigest({ verifiedFacts: [calcFact], deadEnds: [blockedEnd] });
  assert.ok(digest.includes('KE = 6804 J'));
  assert.ok(digest.includes('blocked.example.com/api'));
});

test('ChatStore persists verifiedFacts and deadEnds inside Project Checkpoint across restarts and manual updates', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lumen-proj-know-'));
  try {
    const store = await new ChatStore(dir).load();
    const chatId = store.data.activeId;

    await store.updateProject(chatId, { name: 'Project Euclid', goal: 'Check hard residue classes' });
    const fact = extractVerifiedFact(
      'calculate_quantities',
      { steps: [{ label: 'Bound', expression: '840 * 120' }] },
      JSON.stringify({ ok: true, results: [{ label: 'Bound', value: 100800 }] }),
      true
    );
    const dead = extractDeadEnd(
      'sandbox_run_python',
      { code: 'import nonexistent_pkg' },
      JSON.stringify({ ok: false, exitCode: 1, stderr: 'ModuleNotFoundError: No module named nonexistent_pkg' }),
      false
    );
    await store.recordProjectKnowledge(chatId, { verifiedFact: fact });
    await store.recordProjectKnowledge(chatId, { deadEnd: dead });
    await store.recordProjectKnowledge(chatId, { deadEnd: dead });

    // Manual updateProject must preserve verifiedFacts and deadEnds
    await store.updateProject(chatId, { progress: 'Verified 100k bound' });

    // Reload from disk to verify persistence across restart
    const reloaded = await new ChatStore(dir).load();
    const saved = await reloaded.get(chatId);
    assert.equal(saved.project.name, 'Project Euclid');
    assert.equal(saved.project.progress, 'Verified 100k bound');
    assert.equal(saved.project.verifiedFacts.length, 1);
    assert.ok(saved.project.verifiedFacts[0].summary.includes('Bound = 100800'));
    assert.equal(saved.project.deadEnds.length, 1);
    assert.equal(saved.project.deadEnds[0].count, 2);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('applySummary preserves verifiedFacts and deadEnds across context compaction', () => {
  const messages = [
    { role: 'system', content: 'sys' },
    { role: 'user', content: 'old 1' },
    { role: 'assistant', content: 'old 2' },
    { role: 'user', content: 'old 3' },
    { role: 'assistant', content: 'old 4' },
    { role: 'user', content: 'latest' }
  ];
  const { knowledge } = mergeProjectKnowledge({}, {
    verifiedFact: extractVerifiedFact(
      'calculate_quantities',
      { steps: [{ label: 'Area', expression: '12 * 15' }] },
      JSON.stringify({ ok: true, results: [{ label: 'Area', value: 180, unit: 'm^2' }] }),
      true
    ),
    deadEnd: extractDeadEnd(
      'open_site',
      { url: 'https://api.example.com/slow' },
      'Action failed: Request timed out after 15s.',
      false
    )
  });

  applySummary(messages, 4, 'Earlier work covered initial setup.', {
    goal: 'Finish analysis',
    directions: [],
    verifiedFindings: [],
    projectKnowledge: knowledge
  });
  const summaryText = String(messages[1].content);
  assert.ok(summaryText.includes('Area = 180 m^2'));
  assert.ok(summaryText.includes('api.example.com/slow'));
  assert.ok(summaryText.includes('do NOT repeat these approaches'));
});

test('runUnitAgent auto-captures verifiedFacts/deadEnds, preserves them on resumed turns without changing messages[0], and emits Defender dead-end warning on repeat', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lumen-know-e2e-'));
  try {
    const store = await new ChatStore(dir).load();
    const chatId = store.data.activeId;
    const pip = new PipHabitat(dir, { mode: 'protector' });

    // Run 1: calculates a verified number and hits a failing Python approach
    let pinnedSys = null;
    const run1Turns = [
      {
        tool_calls: [
          {
            id: 'c1',
            type: 'function',
            function: { name: 'sandbox', arguments: JSON.stringify({ action: 'calculate', steps: [{ label: 'Mod', expression: '840 * 10' }] }) }
          },
          {
            id: 'c2',
            type: 'function',
            function: { name: 'sandbox', arguments: JSON.stringify({ action: 'run_python', code: 'import bad_lib', purpose: 'Test residue script' }) }
          }
        ],
        finishReason: 'tool_calls'
      },
      { content: 'Run 1 done: Mod=8400, bad_lib failed.', finishReason: 'stop' }
    ];
    let n1 = 0;
    const c1 = new RunControl();
    const res1 = await runUnitAgent({
      endpoint: 'http://127.0.0.1:8081/v1',
      model: 'Qwen4-35B-A3B-Q6_K',
      modelContext: 65536,
      modelOutputLimit: 8192,
      maxSteps: 6,
      control: c1,
      activeSignal: c1.signal,
      profileJson: '{}',
      history: [],
      pipHabitat: pip,
      onSystemPrompt: p => { pinnedSys = p; },
      readProjectKnowledge: async () => { const p = (await store.get(chatId)).project || {}; return { verifiedFacts: p.verifiedFacts || [], deadEnds: p.deadEnds || [] }; },
      recordProjectKnowledge: entry => store.recordProjectKnowledge(chatId, entry),
      fetchFn: async () => ({ ok: true, status: 200, body: null, text: async () => '' }),
      readCompletion: async () => {
        const t = run1Turns[Math.min(n1++, run1Turns.length - 1)];
        return { content: t.content || '', ...(t.tool_calls ? { tool_calls: t.tool_calls } : {}), finish_reason: t.finishReason, usage: { prompt_tokens: 300, completion_tokens: 40 } };
      },
      runLegacyTool: async (name) => {
        if (name === 'calculate_quantities') return JSON.stringify({ ok: true, results: [{ label: 'Mod', value: 8400 }] });
        if (name === 'sandbox_run_python') throw new Error('ModuleNotFoundError: No module named bad_lib');
        return JSON.stringify({ ok: true });
      }
    }, 'Start checking residue classes.');

    assert.ok(res1.answer.includes('8400'));
    const afterRun1 = await store.get(chatId);
    assert.equal(afterRun1.project.verifiedFacts.length, 1);
    assert.equal(afterRun1.project.deadEnds.length, 1);

    // Run 2 (resumption with pinnedSystemPrompt): injects ledger into follow-up user delta without changing messages[0],
    // and warns when model repeats the already-failed Python import
    const seenRun2 = [];
    const run2Activities = [];
    const run2Turns = [
      {
        tool_calls: [{
          id: 'c3',
          type: 'function',
          function: { name: 'sandbox', arguments: JSON.stringify({ action: 'run_python', code: 'import bad_lib', purpose: 'Test residue script' }) }
        }],
        finishReason: 'tool_calls'
      },
      { content: 'Pivoted away from bad_lib after Defender warning.', finishReason: 'stop' }
    ];
    let n2 = 0;
    const c2 = new RunControl();
    const res2 = await runUnitAgent({
      endpoint: 'http://127.0.0.1:8081/v1',
      model: 'Qwen4-35B-A3B-Q6_K',
      modelContext: 65536,
      modelOutputLimit: 8192,
      maxSteps: 6,
      control: c2,
      activeSignal: c2.signal,
      profileJson: JSON.stringify({ project: afterRun1.project }),
      history: res1.history,
      pinnedSystemPrompt: pinnedSys,
      pipHabitat: pip,
      readProjectKnowledge: async () => { const p = (await store.get(chatId)).project || {}; return { verifiedFacts: p.verifiedFacts || [], deadEnds: p.deadEnds || [] }; },
      recordProjectKnowledge: entry => store.recordProjectKnowledge(chatId, entry),
      fetchFn: async (_u, opts) => {
        seenRun2.push(JSON.parse(opts.body));
        return { ok: true, status: 200, body: null, text: async () => '' };
      },
      readCompletion: async () => {
        const t = run2Turns[Math.min(n2++, run2Turns.length - 1)];
        return { content: t.content || '', ...(t.tool_calls ? { tool_calls: t.tool_calls } : {}), finish_reason: t.finishReason, usage: { prompt_tokens: 400, completion_tokens: 40 } };
      },
      event: (type, val) => { if (type === 'activity') run2Activities.push(String(val)); },
      runLegacyTool: async (name) => {
        if (name === 'sandbox_run_python') throw new Error('ModuleNotFoundError: No module named bad_lib');
        return JSON.stringify({ ok: true });
      }
    }, 'Continue the project after restart.');

    assert.ok(res2.answer.includes('Pivoted'));
    // System prefix stayed byte-identical for KV cache reuse
    assert.equal(seenRun2[0].messages[0].content, pinnedSys);
    // Resumed user message carries verifiedFacts and deadEnds
    const resumedUser = String(seenRun2[0].messages.at(-1).content);
    assert.ok(resumedUser.includes('Mod = 8400'), 'Resumed turn must carry verifiedFacts');
    assert.ok(resumedUser.includes('bad_lib'), 'Resumed turn must carry deadEnds');
    // Repeating bad_lib triggers Defender dead-end warning in activity AND tool output
    assert.ok(run2Activities.some(a => a.includes('Defender dead-end warning')));
    const turn2ToolMsg = seenRun2[1].messages.find(m => m.role === 'tool' && m.tool_call_id === 'c3');
    assert.ok(turn2ToolMsg && String(turn2ToolMsg.content).includes('Defender dead-end warning'));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
