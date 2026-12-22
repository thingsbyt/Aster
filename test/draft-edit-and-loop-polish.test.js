'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  runUnitAgent,
  buildLoopStoppedMessage,
  shouldLogDefenderWake,
  isMechanicalEditMiss,
  buildSlotCriticObservedEvidence
} = require('../unit-loop');
const { applyChanges, validateDraftSyntax, statusQuestion, progressQuestion } = require('../attachment-edit');
const { formatPreviewEvaluateResult } = require('../task-status');
const { runSlotCritic } = require('../unit-critic');
const { mapKernelCall, KERNEL_TOOLS } = require('../unit-kernel-tools');
const { ChatStore } = require('../chat-store');
const { PipHabitat } = require('../unit-pip-habitat');
const { RunControl } = require('../run-control');

test('buildLoopStoppedMessage reports active draft status and last error concisely without em dashes', () => {
  const msg = buildLoopStoppedMessage({
    browserStalled: false,
    activeDraft: { name: 'summer_games', version: 37, saved: false },
    savedCount: 0,
    lastFailureTool: 'draft_edit',
    lastFailureError: 'Change 1 was not found in the current text. No changes were applied.\nClosest lines...'
  });

  assert.match(msg, /I stopped after repeated identical actions or failures/);
  assert.match(msg, /Active draft: summer_games \(v37\) \(unsaved working draft\)/);
  assert.match(msg, /Project or Sources & files/);
  assert.match(msg, /Last error \(draft_edit\): Change 1 was not found in the current text\. No changes were applied\./);
  assert.equal(msg.includes('—'), false, 'stop message should not contain em dashes');
});

test('buildLoopStoppedMessage falls back to Draft line from statusSummary when draft predates current run', () => {
  const msg = buildLoopStoppedMessage({
    browserStalled: false,
    statusText: 'Draft: summer_games.html (version 30). No save of the current draft has been recorded in this run.',
    activeDraft: null,
    savedCount: 1,
    lastFailureTool: 'draft_edit',
    lastFailureError: 'Change 1 matches more than once.'
  });

  assert.match(msg, /Active draft: summer_games\.html \(version 30\)/);
  assert.match(msg, /1 file already saved in this chat's sandbox\./);
  assert.match(msg, /Last error \(draft_edit\): Change 1 matches more than once\./);
});

test('shouldLogDefenderWake suppresses polish_loop CRUISE spam during active preview debugging only', () => {
  assert.equal(
    shouldLogDefenderWake({
      stepDecision: { actionName: 'CRUISE', wakeReasons: ['polish_loop'] },
      activePreviewDebug: true
    }),
    false
  );

  // Non-CRUISE intervention must still log during preview debugging.
  assert.equal(
    shouldLogDefenderWake({
      stepDecision: { actionName: 'STOP_POLISH', wakeReasons: ['polish_loop'] },
      activePreviewDebug: true
    }),
    true
  );

  // Mixed wake reasons (e.g. failure or internal_boundary alongside polish_loop) must still log.
  assert.equal(
    shouldLogDefenderWake({
      stepDecision: { actionName: 'CRUISE', wakeReasons: ['failure', 'polish_loop'] },
      activePreviewDebug: true
    }),
    true
  );

  // Outside active preview debugging, polish_loop CRUISE still logs normally.
  assert.equal(
    shouldLogDefenderWake({
      stepDecision: { actionName: 'CRUISE', wakeReasons: ['polish_loop'] },
      activePreviewDebug: false
    }),
    true
  );
});

test('runUnitAgent includes active draft status and last error when 3 draft_edit misses trigger loopDetected', async () => {
  let step = 0;
  const activities = [];
  const fetchFn = async () => ({ ok: true, status: 200, json: async () => ({}) });
  const readCompletion = async () => {
    step += 1;
    if (step === 1) {
      return {
        role: 'assistant',
        content: '',
        tool_calls: [{
          id: 'c1',
          type: 'function',
          function: {
            name: 'draft',
            arguments: JSON.stringify({ action: 'start_new', name: 'arena.html', content: '<!doctype html><html><body>hi</body></html>' })
          }
        }]
      };
    }
    return {
      role: 'assistant',
      content: '',
      tool_calls: [{
        id: `c${step}`,
        type: 'function',
        function: {
          name: 'draft',
          arguments: JSON.stringify({
            action: 'edit',
            version: 1,
            changes: [{ find: `missing_${step}`, replace: 'ok' }]
          })
        }
      }]
    };
  };

  const control = new RunControl();
  const res = await runUnitAgent({
    endpoint: 'http://127.0.0.1:8081/v1/chat/completions',
    model: 'qwen4-35b-a3b',
    control,
    activeSignal: control.signal,
    input: 'Build arena.html',
    history: [],
    systemPrompt: 'Test system prompt',
    runLegacyTool: async (name) => {
      if (name === 'draft_start_new') {
        return JSON.stringify({ name: 'arena.html', version: 1, length: 44 });
      }
      if (name === 'draft_edit') {
        throw new Error('Change 1 was not found in the current text. No changes were applied.');
      }
      return 'ok';
    },
    fetchFn,
    readCompletion,
    event: (type, value) => { if (type === 'activity') activities.push(String(value)); },
    statusSummary: async () => 'Draft: arena.html (version 1).',
    getViewUrl: () => 'about:blank'
  });

  assert.match(res.answer, /Active draft: arena\.html \(v1\) \(unsaved working draft\)/);
  assert.match(res.answer, /Last error \(draft_edit\): Change 1 was not found in the current text\. No changes were applied\./);
  assert.equal(activities.some(a => a.includes('Paused repeated failures')), true);
});

test('validateDraftSyntax checks JS, JSON, and HTML inline scripts accurately and skips shaders/ESM false positives', () => {
  const validHtml = [
    '<!doctype html>',
    '<html>',
    '<head><script type="x-shader/x-vertex">void main() { gl_Position = vec4(0.0); }</script></head>',
    '<body>',
    '<script>',
    'const speed = 10;',
    'function run(dt) { return speed * dt; }',
    '</script>',
    '</body>',
    '</html>'
  ].join('\n');
  assert.equal(validateDraftSyntax('game.html', validHtml).ok, true);

  const brokenHtml = validHtml.replace('return speed * dt;', 'return speed * * dt;');
  const htmlRes = validateDraftSyntax('game.html', brokenHtml);
  assert.equal(htmlRes.ok, false);
  assert.equal(htmlRes.kind, 'js');
  assert.equal(htmlRes.line, 7);
  assert.match(htmlRes.detail, /L7\|/);

  const brokenJson = '{\n  "ok": true,\n  "bad": [1, 2,]\n}';
  const jsonRes = validateDraftSyntax('report.json', brokenJson);
  assert.equal(jsonRes.ok, false);
  assert.equal(jsonRes.kind, 'json');

  assert.equal(validateDraftSyntax('mod.mjs', 'export const answer = 42;\n').ok, true);
  assert.equal(validateDraftSyntax('notes.md', 'function broken( { not code').ok, true);
});

test('ChatStore.updateDraft rolls back edits that introduce syntax errors and allows repairing already-broken drafts', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lumen-syntax-gate-'));
  try {
    const store = new ChatStore(dir);
    await store.load();
    const chat = await store.create();
    const validHtml = '<!doctype html>\n<html><body><script>\nconst x = 1;\nconst y = x + 2;\n</script></body></html>';
    await store.startNewDraft(chat.id, 'sim.html', validHtml);

    await assert.rejects(
      () => store.updateDraft(chat.id, [{ find: 'const y = x + 2;', replace: 'const y = x + * 2;' }], 0),
      /Syntax check failed after edit \(rolled back; version remains 0\)/
    );

    const unchanged = await store.getDraft(chat.id);
    assert.equal(unchanged.version, 0);
    assert.equal(unchanged.text, validHtml);

    // Valid edit succeeds normally
    const okRes = await store.updateDraft(chat.id, [{ find: 'const y = x + 2;', replace: 'const y = x + 3;' }], 0);
    assert.equal(okRes.version, 1);

    // Already-broken initial draft can still be edited incrementally toward valid syntax
    const brokenChat = await store.create();
    await store.startNewDraft(brokenChat.id, 'repair.js', 'function a() {\n  const x = ;\n  const y = ;\n}');
    const step1 = await store.updateDraft(brokenChat.id, [{ find: 'const x = ;', replace: 'const x = 1;' }], 0);
    assert.equal(step1.version, 1);
    const step2 = await store.updateDraft(brokenChat.id, [{ find: 'const y = ;', replace: 'const y = 2;' }], 1);
    assert.equal(step2.version, 2);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('applyChanges supports start_line/end_line range edits, multi-range batches, deletion, and strict bounds/overlap checks', () => {
  const src = ['line1', 'line2', 'line3', 'line4', 'line5', 'line6'].join('\n');

  // Single-line replacement (end_line defaults to start_line)
  assert.equal(
    applyChanges(src, [{ start_line: 2, replace: 'LINE_TWO' }]),
    ['line1', 'LINE_TWO', 'line3', 'line4', 'line5', 'line6'].join('\n')
  );

  // Multi-range batch applied without earlier line count changes shifting later ranges
  assert.equal(
    applyChanges(src, [
      { start_line: 2, end_line: 2, replace: 'a\nb\nc' },
      { start_line: 5, end_line: 6, replace: 'END' }
    ]),
    ['line1', 'a', 'b', 'c', 'line3', 'line4', 'END'].join('\n')
  );

  // Line deletion with empty replace
  assert.equal(
    applyChanges(src, [{ start_line: 2, end_line: 4, replace: '' }]),
    ['line1', 'line5', 'line6'].join('\n')
  );

  // Overlapping ranges fail closed
  assert.throws(
    () => applyChanges(src, [
      { start_line: 2, end_line: 4, replace: 'x' },
      { start_line: 4, end_line: 5, replace: 'y' }
    ]),
    /overlaps/
  );

  // Out-of-bounds range fails closed
  assert.throws(
    () => applyChanges(src, [{ start_line: 5, end_line: 9, replace: 'x' }]),
    /line range L5-L9 is out of bounds/
  );

  // Mixed find + start_line in same change fails closed
  assert.throws(
    () => applyChanges(src, [{ find: 'line2', start_line: 2, replace: 'x' }]),
    /cannot specify both/
  );
});

test('mapKernelCall accepts start_line/end_line edits and keeps KERNEL_TOOLS flat without oneOf/anyOf', () => {
  const draftTool = KERNEL_TOOLS.find(t => t.function?.name === 'draft');
  const schemaStr = JSON.stringify(draftTool);
  assert.equal(/\b(?:oneOf|anyOf)\b/.test(schemaStr), false);
  assert.ok(draftTool.function.parameters.properties.changes.items.properties.start_line);
  assert.ok(draftTool.function.parameters.properties.changes.items.properties.end_line);

  const mapped = mapKernelCall('draft', {
    action: 'edit',
    version: 3,
    changes: [{ start_line: 10, end_line: 12, replace: 'const ok = true;' }]
  });
  assert.equal(mapped.kind, 'legacy');
  assert.equal(mapped.toolName, 'draft_edit');
  assert.deepEqual(mapped.toolArgs.changes, [{ start_line: 10, end_line: 12, replace: 'const ok = true;' }]);

  const bad = mapKernelCall('draft', {
    action: 'edit',
    changes: [{ start_line: 5, end_line: 3, replace: 'bad' }]
  });
  assert.equal(bad.kind, 'error');
  assert.equal(bad.code, 'invalid_schema');
});

test('isMechanicalEditMiss classifies draft_edit misses cleanly and prevents Cognitive Adapter / Defender effort escalation', async () => {
  assert.equal(isMechanicalEditMiss('draft_edit', new Error('Change 1 was not found in the current text.')), true);
  assert.equal(isMechanicalEditMiss('draft_edit', new Error('Change 2 matches more than once. No changes were applied.')), true);
  assert.equal(isMechanicalEditMiss('draft_edit', new Error('Change 1 line range L5-L9 is out of bounds (current draft has 4 lines).')), true);
  assert.equal(isMechanicalEditMiss('draft_edit', new Error('Syntax check failed after edit (rolled back; version remains 1): JS syntax error')), false);
  assert.equal(isMechanicalEditMiss('run_python', new Error('Change 1 was not found in the current text.')), false);

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lumen-mech-edit-'));
  try {
    const habitat = new PipHabitat(dir);
    await habitat.load();
    await habitat.setMode('protector');

    let step = 0;
    const activities = [];
    const requestedBudgets = [];
    const fetchFn = async (_url, init) => {
      try {
        const body = JSON.parse(init?.body || '{}');
        requestedBudgets.push({ step: step + 1, budget: body.reasoning_budget ?? body.thinking_budget ?? null });
      } catch {}
      return { ok: true, status: 200, json: async () => ({}) };
    };
    const readCompletion = async () => {
      step += 1;
      if (step === 1) {
        return {
          role: 'assistant',
          content: '',
          tool_calls: [{
            id: 'c1',
            type: 'function',
            function: { name: 'draft', arguments: JSON.stringify({ action: 'edit', version: 1, changes: [{ find: 'missing_a', replace: 'x' }] }) }
          }]
        };
      }
      if (step === 2) {
        return {
          role: 'assistant',
          content: '',
          tool_calls: [{
            id: 'c2',
            type: 'function',
            function: { name: 'draft', arguments: JSON.stringify({ action: 'edit', version: 1, changes: [{ find: 'missing_b', replace: 'y' }] }) }
          }]
        };
      }
      return { role: 'assistant', content: 'Recovered cleanly with line-range edit.' };
    };

    const control = new RunControl();
    const res = await runUnitAgent({
      endpoint: 'http://127.0.0.1:8081/v1',
      model: 'qwen4-35b-a3b-ud-q4_k_xl',
      modelContext: 65536,
      modelOutputLimit: 4096,
      profileJson: '{}',
      thinking: 'auto',
      reasoningBudget: 0,
      control,
      activeSignal: control.signal,
      pipHabitat: habitat,
      input: 'Update arena.html',
      history: [],
      systemPrompt: 'Test system prompt',
      runLegacyTool: async (name) => {
        if (name === 'draft_edit') {
          throw new Error('Change 1 was not found in the current text. No changes were applied.');
        }
        return 'ok';
      },
      fetchFn,
      readCompletion,
      event: (type, value) => { if (type === 'activity') activities.push(String(value)); },
      getViewUrl: () => 'about:blank'
    });

    assert.match(res.answer, /Recovered cleanly/);
    assert.equal(activities.some(a => /escalated to high/i.test(a)), false, 'mechanical draft_edit misses must not escalate Cognitive Adapter to high');
    assert.equal(activities.some(a => /SPIKE_EFFORT|SUMMON_CRITIC/.test(a)), false, 'mechanical draft_edit misses must not trigger Defender SPIKE_EFFORT or SUMMON_CRITIC');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('formatPreviewEvaluateResult truncates oversized preview payloads with size and largestKeys instead of throwing', () => {
  const small = JSON.parse(formatPreviewEvaluateResult(JSON.stringify({ ok: true, value: { score: 98.4, shots: 10 }, undefined: false })));
  assert.deepEqual(small.value, { score: 98.4, shots: 10 });
  assert.equal(small.truncated, undefined);

  assert.throws(
    () => formatPreviewEvaluateResult(JSON.stringify({ ok: false, error: 'ReferenceError: x is not defined' })),
    /Preview expression failed: ReferenceError/
  );

  const hugeObj = {
    event: 'airgun',
    score: 101.4,
    replayFrames: Array.from({ length: 400 }, (_, i) => ({ t: i, x: i * 0.1, y: i * 0.2, blob: 'abcdefghij'.repeat(3) }))
  };
  const rawHuge = JSON.stringify({ ok: true, value: hugeObj, undefined: false });
  assert.ok(rawHuge.length > 10000);
  const bounded = JSON.parse(formatPreviewEvaluateResult(rawHuge));
  assert.equal(bounded.truncated, true);
  assert.equal(bounded.totalChars, rawHuge.length);
  assert.equal(bounded.limit, 10000);
  assert.equal(bounded.valueType, 'object');
  assert.deepEqual(bounded.topLevelKeys, ['event', 'score', 'replayFrames']);
  assert.equal(bounded.largestKeys[0].key, 'replayFrames');
  assert.ok(bounded.preview.length <= 3000);
  assert.match(bounded.notice, /10000-character limit/);

  const hugeArr = JSON.stringify({ ok: true, value: Array.from({ length: 1200 }, (_, i) => `item_${i}_padding`), undefined: false });
  const boundedArr = JSON.parse(formatPreviewEvaluateResult(hugeArr));
  assert.equal(boundedArr.truncated, true);
  assert.equal(boundedArr.valueType, 'array');
  assert.equal(boundedArr.arrayLength, 1200);
});

test('buildSlotCriticObservedEvidence and runSlotCritic recognize offline fieldwork-preview builds without demanding web sources', async () => {
  const localEv = buildSlotCriticObservedEvidence({
    url: 'fieldwork-preview://project/index.html',
    lastToolSnippet: 'preview_evaluate ok',
    visitedUrls: new Set(),
    verifiedFindings: [],
    taskStatusEvidence: [],
    evidenceRecordedCount: 0,
    hasDraft: true,
    activeDraftName: 'summer_games.html'
  });
  assert.equal(localEv.taskMode, 'local_offline_build');
  assert.equal(localEv.activeDraft, 'summer_games.html');
  assert.equal(localEv.openedSourcesCount, undefined);
  assert.equal(localEv.evidenceCount, undefined);
  assert.match(localEv.localBuildNote, /Offline local HTML\/code build/);

  // Regular web tasks preserve openedSourcesCount and evidenceCount unchanged.
  const webEv = buildSlotCriticObservedEvidence({
    url: 'https://www.apple.com/mac-studio/',
    visitedUrls: new Set(['https://www.apple.com/mac-studio/']),
    evidenceRecordedCount: 2
  });
  assert.equal(webEv.taskMode, undefined);
  assert.equal(webEv.openedSourcesCount, 1);
  assert.equal(webEv.evidenceCount, 2);

  let capturedSystem = '';
  const verdict = await runSlotCritic({
    endpoint: 'http://127.0.0.1:8081/v1',
    model: 'qwen4-35b-a3b',
    goal: 'Finish summer_games.html',
    candidateAction: { recentActions: [{ name: 'preview_evaluate', ok: true }] },
    observedEvidence: localEv,
    slots: 2,
    fetchFn: async (_url, init) => {
      const body = JSON.parse(init.body);
      capturedSystem = body.messages[0].content;
      return {
        ok: true,
        status: 200,
        json: async () => ({ choices: [{ message: { content: JSON.stringify({ verdict: 'approve', reason: 'Local preview check is on track.' }) } }] })
      };
    }
  });
  assert.equal(verdict.verdict, 'approve');
  assert.match(capturedSystem, /local_offline_build/);
  assert.match(capturedSystem, /fieldwork-preview:\/\//);
});

test('statusQuestion and progressQuestion recognize "are you almost done?" check-ins without catching steering commands', () => {
  for (const q of [
    'are you almost done?',
    'Are you done yet?',
    'almost done?',
    'almost there?',
    'how much longer?',
    'how close are you?',
    'how far along are you?',
    'still working?'
  ]) {
    assert.equal(statusQuestion(q), true, `expected statusQuestion("${q}") to be true`);
  }

  for (const dir of [
    'are you almost done? stop and save it',
    'almost done, now add fencing',
    'save the file when done'
  ]) {
    assert.equal(statusQuestion(dir), false, `expected statusQuestion("${dir}") to be false`);
    assert.equal(progressQuestion(dir), false, `expected progressQuestion("${dir}") to be false`);
  }

  assert.equal(progressQuestion('are you almost done with archery?'), true);
  assert.equal(progressQuestion('how far along are you on the 8 events?'), true);
});

test('shouldLogDefenderWake suppresses (stall, polish_loop) CRUISE during active preview/draft debugging while preserving real alarms', () => {
  assert.equal(
    shouldLogDefenderWake({
      stepDecision: { actionName: 'CRUISE', wakeReasons: ['stall', 'polish_loop'] },
      activePreviewDebug: true
    }),
    false
  );
  assert.equal(
    shouldLogDefenderWake({
      stepDecision: { actionName: 'CRUISE', wakeReasons: ['stall', 'polish_loop'] },
      activePreviewDebug: false
    }),
    true
  );
  assert.equal(
    shouldLogDefenderWake({
      stepDecision: { actionName: 'SPIKE_EFFORT', wakeReasons: ['stall', 'polish_loop'] },
      activePreviewDebug: true
    }),
    true
  );
});
