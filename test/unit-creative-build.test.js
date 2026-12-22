'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { buildUnitSystemPrompt } = require('../system-prompt');
const { KERNEL_TOOLS, mapKernelCall, selectKernelTools } = require('../unit-kernel-tools');
const { runUnitAgent } = require('../unit-loop');
const { responseFor, inlineVendorAssets } = require('../preview');
const { UnitAdapter } = require('../unit-adapter');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

function makeMockModel(scriptedTurns) {
  let idx = 0;
  const seen = [];
  const fetchFn = async (_url, opts) => {
    seen.push(JSON.parse(opts.body));
    return { ok: true, status: 200, body: {} };
  };
  const readCompletion = async () => scriptedTurns[Math.min(idx++, scriptedTurns.length - 1)];
  return { fetchFn, readCompletion, seen };
}

function makeControl() {
  const ac = new AbortController();
  return {
    signal: ac.signal,
    stop: () => ac.abort(),
    beginRequest: () => ac.signal,
    endRequest: () => {},
    hasPending: () => false,
    takeDirections: () => []
  };
}

test('buildUnitSystemPrompt documents Creative & HTML/3D fast path and offline preview CDN rule', () => {
  const prompt = buildUnitSystemPrompt('{}', { level: 'L1-lean', meterHint: true });
  assert.match(prompt, /Creative & HTML\/3D builds:/);
  assert.match(prompt, /draft\(action="start_new"/);
  assert.match(prompt, /draft\(action="preview"\)/);
  assert.match(prompt, /unlocks verify_preview/);
  assert.match(prompt, /fieldwork-preview:\/\/project\/ is strictly offline/i);
  assert.match(prompt, /blocks ALL external CDN/i);
});

test('sandbox(action="write_file") fast-redirects to draft_start_new while keeping 9 kernel tools', () => {
  assert.equal(KERNEL_TOOLS.length, 9);
  const mapped = mapKernelCall('sandbox', {
    action: 'write_file',
    path: 'christmas.html',
    content: '<!doctype html><canvas></canvas>'
  });
  assert.equal(mapped.kind, 'legacy');
  assert.equal(mapped.toolName, 'draft_start_new');
  assert.deepEqual(mapped.toolArgs, {
    name: 'christmas.html',
    content: '<!doctype html><canvas></canvas>'
  });
});

test('unit-loop blocks repeated unchanged sandbox(list) and redirects to draft(start_new)', async () => {
  const legacyCalls = [];
  const { fetchFn, readCompletion, seen } = makeMockModel([
    {
      content: '',
      tool_calls: [{ id: 'c1', type: 'function', function: { name: 'sandbox', arguments: JSON.stringify({ action: 'list' }) } }]
    },
    {
      content: '',
      tool_calls: [{ id: 'c2', type: 'function', function: { name: 'sandbox', arguments: JSON.stringify({ action: 'list' }) } }]
    },
    {
      content: '',
      tool_calls: [{ id: 'c3', type: 'function', function: { name: 'sandbox', arguments: JSON.stringify({ action: 'write_file', path: 'scene.html', content: '<!doctype html><canvas id=c></canvas>' }) } }]
    },
    {
      content: 'Started scene.html as a draft.'
    }
  ]);

  const res = await runUnitAgent({
    input: 'Build a 3D scene',
    endpoint: 'http://127.0.0.1:8080/v1',
    model: 'test-model',
    control: makeControl(),
    activeSignal: new AbortController().signal,
    profileJson: '{}',
    fetchFn,
    readCompletion,
    runLegacyTool: async (name, args) => {
      legacyCalls.push({ name, args });
      if (name === 'sandbox_list') return JSON.stringify({ location: 'Private sandbox', files: [] });
      if (name === 'draft_start_new') return JSON.stringify({ name: args.name, version: 0, resumed: false });
      return '{}';
    }
  });

  // Second sandbox_list was blocked before hitting runLegacyTool
  assert.equal(legacyCalls.filter(c => c.name === 'sandbox_list').length, 1);
  assert.equal(legacyCalls.filter(c => c.name === 'draft_start_new').length, 1);
  // Check the redirect tool message was sent on turn 2
  const turn3Msgs = seen[2].messages;
  assert.ok(turn3Msgs.some(m => m.role === 'tool' && /Do not call sandbox\(action="list"\) again/.test(String(m.content))));
  // Check draftRedirectNote was attached on sandbox(write_file)
  const turn4Msgs = seen[3].messages;
  assert.ok(turn4Msgs.some(m => m.role === 'tool' && /draftRedirectNote/.test(String(m.content))));
  assert.match(res.answer, /scene\.html/);
});

test('unit-loop detects HTML-in-Python SyntaxError and steers to draft(start_new)', async () => {
  const { fetchFn, readCompletion, seen } = makeMockModel([
    {
      content: '',
      tool_calls: [{
        id: 'p1',
        type: 'function',
        function: {
          name: 'sandbox',
          arguments: JSON.stringify({
            action: 'run_python',
            purpose: 'Write HTML file',
            code: "open('village.html','w').write('''<!doctype html><html><script>const x='a'''"
          })
        }
      }]
    },
    { content: 'Switching to draft(start_new) instead of Python.' }
  ]);

  await runUnitAgent({
    input: 'Create an interactive 3D Christmas village',
    endpoint: 'http://127.0.0.1:8080/v1',
    model: 'test-model',
    control: makeControl(),
    activeSignal: new AbortController().signal,
    profileJson: '{}',
    fetchFn,
    readCompletion,
    runLegacyTool: async () => JSON.stringify({
      exitCode: 1,
      stdout: '',
      stderr: 'SyntaxError: unterminated triple-quoted string literal',
      files: [],
      changed: []
    })
  });

  const turn2Msgs = seen[1].messages;
  assert.ok(turn2Msgs.some(m => m.role === 'user' && /Do not use sandbox\(action="run_python"\) to write or quote HTML/i.test(String(m.content))));
});

test('unit-loop flags blocked external CDN requests returned by draft_preview', async () => {
  const { fetchFn, readCompletion, seen } = makeMockModel([
    {
      content: '',
      tool_calls: [{ id: 'd1', type: 'function', function: { name: 'draft', arguments: JSON.stringify({ action: 'preview' }) } }]
    },
    { content: 'Will replace external CDN with inline WebGL.' }
  ]);

  const res = await runUnitAgent({
    input: 'Preview the 3D scene',
    endpoint: 'http://127.0.0.1:8080/v1',
    model: 'test-model',
    control: makeControl(),
    activeSignal: new AbortController().signal,
    profileJson: '{}',
    fetchFn,
    readCompletion,
    runLegacyTool: async () => JSON.stringify({
      version: 0,
      page: { url: 'fieldwork-preview://project/index.html', title: 'Scene', text: '' },
      consoleErrors: [{ type: 'console', level: 'error', message: 'ReferenceError: THREE is not defined' }],
      blockedRequests: [{ type: 'blocked request', url: 'https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js' }],
      notice: 'Blocked 1 external network request(s).'
    })
  });

  const turn2Msgs = seen[1].messages;
  assert.ok(turn2Msgs.some(m => m.role === 'user' && /strictly offline isolated preview.*blocked external network request/i.test(String(m.content))));
  assert.equal(res.trace.toolCalls.failed >= 1, true);
});

test('preview.responseFor serves air-gapped _vendor/three.min.js with strict offline CSP and rejects unknown vendor paths', async () => {
  const snap = { root: null, entry: 'index.html', files: new Map([['index.html', Buffer.from('<!doctype html><script src="/_vendor/three.min.js"></script>')]]), total: 64 };
  const okRes = responseFor(snap, { url: 'fieldwork-preview://project/_vendor/three.min.js', method: 'GET' });
  assert.equal(okRes.status, 200);
  assert.match(okRes.headers.get('content-type') || '', /text\/javascript/i);
  assert.match(okRes.headers.get('content-security-policy') || '', /default-src 'self'/i);
  const body = await okRes.text();
  assert.ok(body.length > 100000, 'bundled three.min.js should be non-empty');
  assert.match(body, /WebGLRenderer/);

  // Reject traversal and unlisted vendor files
  assert.equal(responseFor(snap, { url: 'fieldwork-preview://project/_vendor/other.js', method: 'GET' }).status, 404);
  assert.equal(responseFor(snap, { url: 'fieldwork-preview://project/_vendor/%2e%2e/package.json', method: 'GET' }).status, 404);

  // inlineVendorAssets produces a standalone offline HTML bundle
  const standalone = inlineVendorAssets('<!doctype html><script src="/_vendor/three.min.js"></script><body>ok</body>');
  assert.ok(!standalone.includes('/_vendor/three.min.js'));
  assert.match(standalone, /Bundled offline Three\.js/);
  assert.match(standalone, /WebGLRenderer/);
});

test('Creative Studio keeps verify_preview in initial tool schema for KV cache stability and enforces 2-edit polish cap when error-free', async () => {
  const initialTools = selectKernelTools({ previewOpen: false, previewRecoverable: false, includeVerifyPreview: true });
  assert.ok(initialTools.some(t => t.function.name === 'verify_preview'));

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'unit-creative-cap-'));
  try {
    const adapter = new UnitAdapter(tmpDir);
    await adapter.load();
    await adapter.setEnabled(true);
    await adapter.setStrategyEnabled('creative-build', true);

    const legacyCalls = [];
    let draftVersion = 0;
    const { fetchFn, readCompletion, seen } = makeMockModel([
      // Turn 1: start_new
      { content: '', tool_calls: [{ id: 't1', type: 'function', function: { name: 'draft', arguments: JSON.stringify({ action: 'start_new', name: 'village.html', content: '<!doctype html><script src="/_vendor/three.min.js"></script>' }) } }] },
      // Turn 2: preview (0 errors)
      { content: '', tool_calls: [{ id: 't2', type: 'function', function: { name: 'draft', arguments: JSON.stringify({ action: 'preview' }) } }] },
      // Turn 3: polish edit #1
      { content: '', tool_calls: [{ id: 't3', type: 'function', function: { name: 'draft', arguments: JSON.stringify({ action: 'edit', version: 0, changes: [{ find: 'three.min.js', replace: 'three.min.js' }] }) } }] },
      // Turn 4: polish edit #2
      { content: '', tool_calls: [{ id: 't4', type: 'function', function: { name: 'draft', arguments: JSON.stringify({ action: 'edit', version: 1, changes: [{ find: 'three.min.js', replace: 'three.min.js' }] }) } }] },
      // Turn 5: polish edit #3 (should be softly capped!)
      { content: '', tool_calls: [{ id: 't5', type: 'function', function: { name: 'draft', arguments: JSON.stringify({ action: 'edit', version: 2, changes: [{ find: 'three.min.js', replace: 'three.min.js' }] }) } }] },
      // Turn 6: clean finish
      { content: 'Finished the 3D Christmas village with 0 errors.' }
    ]);

    const res = await runUnitAgent({
      endpoint: 'http://127.0.0.1:8080/v1',
      model: 'caveling-iq3s',
      unitAdapter: adapter,
      control: makeControl(),
      activeSignal: new AbortController().signal,
      profileJson: '{}',
      fetchFn,
      readCompletion,
      runLegacyTool: async (name, args) => {
        legacyCalls.push(name);
        if (name === 'draft_start_new') return JSON.stringify({ name: args.name, version: 0, resumed: false });
        if (name === 'draft_preview') return JSON.stringify({ version: draftVersion, page: { url: 'fieldwork-preview://project/village.html', title: 'Village', text: '' }, consoleErrors: [], blockedRequests: [] });
        if (name === 'draft_edit') { draftVersion++; return JSON.stringify({ name: 'village.html', version: draftVersion, resumed: false }); }
        return '{}';
      }
    }, 'Create an interactive 3D Christmas village with snow');

    // Turn 1 and Turn 3 must have identical tool schema names (no KV-cache schema shift!)
    const turn1ToolNames = (seen[0].tools || []).map(t => t.function.name);
    const turn3ToolNames = (seen[2].tools || []).map(t => t.function.name);
    assert.deepEqual(turn1ToolNames, turn3ToolNames);
    assert.ok(turn1ToolNames.includes('verify_preview'));

    // Only 2 post-preview draft_edit calls executed; 3rd was capped before hitting runLegacyTool
    assert.equal(legacyCalls.filter(n => n === 'draft_edit').length, 2);
    const turn6Msgs = seen[5].messages;
    assert.ok(turn6Msgs.some(m => m.role === 'tool' && /Creative Studio polish cap reached \(2\/2/i.test(String(m.content))));
    assert.match(res.answer, /Finished the 3D Christmas village/);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('Creative Studio finishes cleanly without retrying when user declines sandbox_save_draft', async () => {
  const { continuationReason } = require('../task-harness');
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'unit-creative-decline-'));
  try {
    const adapter = new UnitAdapter(tmpDir);
    await adapter.load();
    await adapter.setEnabled(true);
    await adapter.setStrategyEnabled('creative-build', true);

    const legacyCalls = [];
    const { fetchFn, readCompletion, seen } = makeMockModel([
      { content: '', tool_calls: [{ id: 't1', type: 'function', function: { name: 'draft', arguments: JSON.stringify({ action: 'start_new', name: 'lighthouse.html', content: '<!doctype html><script src="/_vendor/three.min.js"></script>' }) } }] },
      { content: '', tool_calls: [{ id: 't2', type: 'function', function: { name: 'draft', arguments: JSON.stringify({ action: 'preview' }) } }] },
      { content: '', tool_calls: [{ id: 't3', type: 'function', function: { name: 'sandbox', arguments: JSON.stringify({ action: 'save_draft', path: 'lighthouse.html', version: 0 }) } }] },
      // Model tries to save a second time after user declined — must be short-circuited without re-prompting!
      { content: '', tool_calls: [{ id: 't4', type: 'function', function: { name: 'sandbox', arguments: JSON.stringify({ action: 'save_draft', path: 'lighthouse.html', version: 0 }) } }] },
      { content: 'Done — the live 3D lighthouse preview is ready; the sandbox save was declined so it remains open in preview.' }
    ]);

    const res = await runUnitAgent({
      endpoint: 'http://127.0.0.1:8080/v1',
      model: '/home/sample/models/Qwen4-35B-A3B-Q6_K/Qwen4-35B-A3B-Q6_K.gguf',
      unitAdapter: adapter,
      control: makeControl(),
      activeSignal: new AbortController().signal,
      profileJson: '{}',
      readCurrentDraft: async () => ({ name: 'lighthouse.html', version: 0, matchingCopies: [] }),
      fetchFn,
      readCompletion,
      runLegacyTool: async (name, args) => {
        legacyCalls.push(name);
        if (name === 'draft_start_new') return JSON.stringify({ name: args.name, version: 0, resumed: false });
        if (name === 'draft_preview') return JSON.stringify({ version: 0, page: { url: 'fieldwork-preview://project/lighthouse.html', title: 'Lighthouse', text: '' }, consoleErrors: [], blockedRequests: [] });
        if (name === 'sandbox_save_draft') return 'The sandbox file was not saved.';
        return '{}';
      }
    }, 'Create an interactive 3D Cape Hatteras Lighthouse in a single-file HTML draft and preview it live.');

    // Only ONE real sandbox_save_draft review call reached the host; second attempt was blocked cleanly
    assert.equal(legacyCalls.filter(n => n === 'sandbox_save_draft').length, 1);
    const turn4Msgs = seen[3].messages;
    assert.ok(turn4Msgs.some(m => m.role === 'user' && /declined saving the draft to the sandbox/i.test(String(m.content))));
    const turn5Msgs = seen[4].messages;
    assert.ok(turn5Msgs.some(m => m.role === 'tool' && /already declined/i.test(String(m.content))));
    assert.match(res.answer, /file was not saved/i);
    assert.match(res.answer, /live 3D lighthouse preview is ready/i);

    // continuationReason must not nag the model to retry saving once declined
    assert.equal(continuationReason({
      request: 'Build a single-file HTML lighthouse.',
      answer: 'Done — the interactive preview is ready.',
      actions: [{ name: 'draft_start_new', ok: true }, { name: 'sandbox_save_draft', ok: false }],
      attempts: 0,
      finishReason: 'stop'
    }), null);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('Creative Studio documents chunked builds and un-overlaid post-edit visual inspection, and hints on truncated draft JSON', async () => {
  const { ADAPTER_BY_ID } = require('../unit-strategy-adapters');
  const prompt = buildUnitSystemPrompt('{}', { level: 'L1-lean', meterHint: true });
  assert.match(prompt, /compact chunks/i);
  assert.match(prompt, /un-overlaid browse\(action="view_page"\)/i);

  const creativeBrief = ADAPTER_BY_ID.get('creative-build')?.strategyBrief || '';
  assert.match(creativeBrief, /compact chunks/i);
  assert.match(creativeBrief, /un-overlaid browse\(action="view_page"\)/i);

  // Truncated draft(start_new) JSON must return the chunked-build hint
  const { fetchFn, readCompletion, seen } = makeMockModel([
    {
      content: '',
      tool_calls: [{ id: 'bad1', type: 'function', function: { name: 'draft', arguments: '{"action":"start_new","name":"sim.html","content":"<!doctype html><div>truncated' } }]
    },
    {
      content: '',
      tool_calls: [{ id: 'ok1', type: 'function', function: { name: 'draft', arguments: JSON.stringify({ action: 'start_new', name: 'sim.html', content: '<!doctype html><canvas></canvas>' }) } }]
    },
    {
      content: '',
      tool_calls: [{ id: 'p1', type: 'function', function: { name: 'draft', arguments: JSON.stringify({ action: 'preview' }) } }]
    },
    {
      content: '',
      tool_calls: [{ id: 'e1', type: 'function', function: { name: 'draft', arguments: JSON.stringify({ action: 'edit', version: 0, changes: [{ find: '<canvas></canvas>', replace: '<canvas id="c"></canvas>' }] }) } }]
    },
    {
      content: '',
      tool_calls: [{ id: 'p2', type: 'function', function: { name: 'draft', arguments: JSON.stringify({ action: 'preview' }) } }]
    },
    { content: 'Built and previewed cleanly.' }
  ]);

  let version = 0;
  await runUnitAgent({
    endpoint: 'http://127.0.0.1:8080/v1',
    model: 'test-model',
    control: makeControl(),
    activeSignal: new AbortController().signal,
    profileJson: '{}',
    fetchFn,
    readCompletion,
    runLegacyTool: async (name, args) => {
      if (name === 'draft_start_new') { version = 0; return JSON.stringify({ name: args.name, version, resumed: false }); }
      if (name === 'draft_edit') { version = 1; return JSON.stringify({ name: 'sim.html', version, resumed: false }); }
      if (name === 'draft_preview') return JSON.stringify({ version, page: { url: 'fieldwork-preview://project/sim.html', title: 'Sim', text: '' }, consoleErrors: [], blockedRequests: [] });
      return '{}';
    }
  }, 'Build an interactive 3D Magnetosphere simulator in HTML.');

  // Turn 2 received the chunked-build hint after truncated JSON on turn 1
  const turn2Msgs = seen[1].messages;
  assert.ok(turn2Msgs.some(m => m.role === 'tool' && /build in compact chunks/i.test(String(m.content))));

  // Turn 6 received the final un-overlaid view_page reminder after post-preview edit + re-preview
  const turn6Msgs = seen[5].messages;
  assert.ok(turn6Msgs.some(m => m.role === 'user' && /final un-overlaid browse\(action="view_page"\)/i.test(String(m.content))));
});

test('sandbox(action="write_file") on a CSV directs to save_draft instead of HTML preview', async () => {
  const { fetchFn, readCompletion, seen } = makeMockModel([
    {
      content: '',
      tool_calls: [{ id: 'csv1', type: 'function', function: { name: 'sandbox', arguments: JSON.stringify({ action: 'write_file', path: 'laptops.csv', content: 'model,price\nThinkPad,3299\n' }) } }]
    },
    {
      content: 'Drafted laptops.csv and ready to save.'
    }
  ]);

  await runUnitAgent({
    input: 'Export laptops.csv',
    endpoint: 'http://127.0.0.1:8080/v1',
    model: 'test-model',
    control: makeControl(),
    activeSignal: new AbortController().signal,
    profileJson: '{}',
    fetchFn,
    readCompletion,
    runLegacyTool: async (name, args) => {
      if (name === 'draft_start_new') return JSON.stringify({ name: args.name, version: 0, resumed: false });
      return '{}';
    }
  });

  const turn2Msgs = seen[1].messages;
  const toolMsg = turn2Msgs.find(m => m.role === 'tool' && /draftRedirectNote/.test(String(m.content)));
  assert.ok(toolMsg, 'Expected draftRedirectNote on CSV write_file');
  const parsed = JSON.parse(String(toolMsg.content).split('\n')[0]);
  assert.match(parsed.draftRedirectNote, /Non-HTML files cannot be opened in HTML preview/i);
  assert.match(parsed.draftRedirectNote, /sandbox\(action="save_draft"/);
  assert.doesNotMatch(parsed.draftRedirectNote, /draft\(action="preview"\)/);
});
