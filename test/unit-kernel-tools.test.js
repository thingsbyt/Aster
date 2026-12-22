'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  KERNEL_TOOLS,
  BLOCKED_HOST_TOOLS,
  HOST_BLOCK_MESSAGE,
  mapKernelCall,
  selectKernelTools,
  schemaStats
} = require('../unit-kernel-tools');

test('KERNEL_TOOLS defines 9 flat schemas with no oneOf/anyOf nesting', () => {
  assert.equal(KERNEL_TOOLS.length, 9);
  const serialized = JSON.stringify(KERNEL_TOOLS);
  assert.ok(!serialized.includes('"oneOf"'));
  assert.ok(!serialized.includes('"anyOf"'));
  for (const tool of KERNEL_TOOLS) {
    assert.equal(tool.type, 'function');
    assert.equal(tool.function.parameters.type, 'object');
    assert.equal(tool.function.parameters.additionalProperties, false);
  }
});

test('KERNEL_TOOLS substantially shrinks prompt schema footprint versus legacy main.js catalog', () => {
  const mainSource = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const start = mainSource.indexOf('const tools = [');
  const sub = mainSource.slice(start, start + 40000);
  const end = sub.indexOf('\n];');
  const legacyBlockLen = sub.slice(0, end + 3).length;
  const kernelLen = JSON.stringify(KERNEL_TOOLS).length;
  assert.ok(kernelLen < legacyBlockLen * 0.55, `Expected kernel schemas (${kernelLen}) to be under 55% of legacy block (${legacyBlockLen})`);

  const fakeLegacy = Array.from({ length: 68 }, (_, i) => ({
    type: 'function',
    function: { name: `legacy_${i}`, description: 'x'.repeat(280), parameters: { type: 'object', properties: { a: { type: 'string' } } } }
  }));
  const stats = schemaStats(fakeLegacy);
  assert.equal(stats.kernelCount, 9);
  assert.equal(stats.legacyCount, 68);
  assert.ok(stats.reductionPct >= 50, `Expected >=50% reduction, got ${stats.reductionPct}%`);
});

test('mapKernelCall maps all 9 kernel primitives cleanly onto existing handlers', () => {
  assert.deepEqual(mapKernelCall('browse', { action: 'search_web', query: 'arxiv freehand' }), {
    kind: 'legacy', toolName: 'search_web', toolArgs: { query: 'arxiv freehand' }, displayActivity: null
  });
  assert.deepEqual(mapKernelCall('browse', { action: 'visual_pointer', pointer_action: 'click', x: 100, y: 200 }), {
    kind: 'legacy', toolName: 'visual_pointer', toolArgs: { action: 'click', x: 100, y: 200 }, displayActivity: null
  });
  assert.deepEqual(mapKernelCall('sandbox', { action: 'run_python', code: 'print(1)', purpose: 'check math' }), {
    kind: 'legacy', toolName: 'sandbox_run_python', toolArgs: { code: 'print(1)', purpose: 'check math' }, displayActivity: null
  });
  assert.deepEqual(mapKernelCall('sandbox', { action: 'run_python', code: 'print(1)', purpose: 'check math', ephemeral: true }), {
    kind: 'legacy', toolName: 'run_python', toolArgs: { code: 'print(1)', purpose: 'check math' }, displayActivity: null
  });
  assert.deepEqual(mapKernelCall('sandbox', { action: 'save_draft', path: 'game.html', version: 2 }), {
    kind: 'legacy', toolName: 'sandbox_save_draft', toolArgs: { path: 'game.html', version: 2 }, displayActivity: null
  });
  assert.deepEqual(mapKernelCall('draft', { action: 'edit', version: 1, changes: [{ find: 'a', replace: 'b' }] }), {
    kind: 'legacy', toolName: 'draft_edit', toolArgs: { version: 1, changes: [{ find: 'a', replace: 'b' }] }, displayActivity: null
  });
  assert.deepEqual(mapKernelCall('verify_preview', { action: 'test_key', key: 'Space', expression: 'player.y' }), {
    kind: 'legacy', toolName: 'preview_test_key', toolArgs: { key: 'Space', expression: 'player.y' }, displayActivity: null
  });
  assert.deepEqual(mapKernelCall('evidence', { action: 'record', excerpt: 'exact quote', note: 'key result', source: 'page' }), {
    kind: 'legacy', toolName: 'record_evidence', toolArgs: { excerpt: 'exact quote', note: 'key result', source: 'page' }, displayActivity: null
  });
  assert.deepEqual(mapKernelCall('context_curate', { action: 'search_archive', query: 'settlement' }), {
    kind: 'legacy', toolName: 'search_archived_history', toolArgs: { query: 'settlement' }, displayActivity: null
  });
  assert.deepEqual(mapKernelCall('context_curate', { action: 'fold', block_id: 'b1', summary: 'Found 3 specs.' }), {
    kind: 'context_curate', action: 'fold', args: { block_id: 'b1', summary: 'Found 3 specs.' }
  });
  assert.deepEqual(mapKernelCall('memory_skill', { action: 'remember', text: 'Prefers concise reports', source_quote: 'keep reports concise' }), {
    kind: 'legacy', toolName: 'remember', toolArgs: { text: 'Prefers concise reports', source_quote: 'keep reports concise' }, displayActivity: null
  });
  assert.deepEqual(mapKernelCall('delegate', { action: 'test_draft', requirements: 'Verify jump physics' }), {
    kind: 'legacy', toolName: 'test_draft_independently', toolArgs: { requirements: 'Verify jump physics' }, displayActivity: null
  });
  assert.deepEqual(mapKernelCall('ask_user', { question: 'Which branch?', options: ['A', 'B'], kind: 'pick_branch' }), {
    kind: 'legacy', toolName: 'ask_user', toolArgs: { question: 'Which branch?', options: ['A', 'B'] }, displayActivity: null
  });
});

test('mapKernelCall hard-blocks every disabled host-workspace tool', () => {
  for (const blocked of BLOCKED_HOST_TOOLS) {
    const res = mapKernelCall(blocked, { path: 'secret.txt' });
    assert.equal(res.kind, 'error');
    assert.equal(res.code, 'blocked_host_tool');
    assert.equal(res.message, HOST_BLOCK_MESSAGE);
  }
});

test('mapKernelCall gives self-correcting hints for legacy names and missing fields', () => {
  const alias = mapKernelCall('search_web', { query: 'hello' });
  assert.equal(alias.kind, 'error');
  assert.equal(alias.code, 'legacy_alias');
  assert.match(alias.message, /browse\(action="search_web"/);

  const badClick = mapKernelCall('browse', { action: 'click_link' });
  assert.equal(badClick.kind, 'error');
  assert.equal(badClick.code, 'invalid_schema');
  assert.match(badClick.message, /requires integer "number"/);

  const badPointer = mapKernelCall('browse', { action: 'visual_pointer', x: 10, y: 20 });
  assert.equal(badPointer.kind, 'error');
  assert.match(badPointer.message, /pointer_action/);
});

test('selectKernelTools omits verify_preview until a preview is open or recoverable', () => {
  const closed = selectKernelTools({ previewOpen: false, previewRecoverable: false });
  assert.ok(!closed.some(t => t.function.name === 'verify_preview'));
  assert.equal(closed.length, 8);

  const open = selectKernelTools({ previewOpen: true, previewRecoverable: false });
  assert.ok(open.some(t => t.function.name === 'verify_preview'));
  assert.equal(open.length, 9);
});

test('mapKernelCall supports multi-tab browse actions, fill_field submit, and up to 4 parallel sources', () => {
  assert.deepEqual(mapKernelCall('browse', { action: 'list_tabs' }), {
    kind: 'legacy', toolName: 'list_tabs', toolArgs: {}, displayActivity: null
  });
  assert.deepEqual(mapKernelCall('browse', { action: 'open_tab', domain: 'grants.gov' }), {
    kind: 'legacy', toolName: 'open_tab', toolArgs: { domain: 'grants.gov' }, displayActivity: null
  });
  assert.deepEqual(mapKernelCall('browse', { action: 'open_tab', url: 'https://www.grants.gov/search-grants' }), {
    kind: 'legacy', toolName: 'open_tab', toolArgs: { url: 'https://www.grants.gov/search-grants' }, displayActivity: null
  });
  assert.deepEqual(mapKernelCall('browse', { action: 'switch_tab', number: 2 }), {
    kind: 'legacy', toolName: 'switch_tab', toolArgs: { number: 2 }, displayActivity: null
  });
  assert.deepEqual(mapKernelCall('browse', { action: 'close_tab', number: 2 }), {
    kind: 'legacy', toolName: 'close_tab', toolArgs: { number: 2 }, displayActivity: null
  });
  assert.deepEqual(mapKernelCall('browse', { action: 'fill_field', number: 1, text: 'organ on a chip', submit: true }), {
    kind: 'legacy', toolName: 'fill_field', toolArgs: { number: 1, text: 'organ on a chip', submit: true }, displayActivity: null
  });
  assert.deepEqual(mapKernelCall('browse', { action: 'read_sources_together', urls: ['sam.gov', 'grants.gov', 'herox.com', 'https://www.grants.gov/search'] }), {
    kind: 'legacy', toolName: 'read_sources_together', toolArgs: { urls: ['sam.gov', 'grants.gov', 'herox.com', 'https://www.grants.gov/search'] }, displayActivity: null
  });
  assert.deepEqual(mapKernelCall('browse', { action: 'read_sources_together', urls: ['https://www.grants.gov/search'] }), {
    kind: 'legacy', toolName: 'read_sources_together', toolArgs: { urls: ['https://www.grants.gov/search'] }, displayActivity: null
  });
  assert.equal(mapKernelCall('browse', { action: 'switch_tab' }).kind, 'error');
  assert.equal(mapKernelCall('browse', { action: 'open_tab' }).kind, 'error');
  assert.equal(mapKernelCall('browse', { action: 'read_sources_together', urls: [] }).kind, 'error');
  assert.equal(mapKernelCall('browse', { action: 'read_sources_together', urls: ['a', 'b', 'c', 'd', 'e'] }).kind, 'error');
});

test('mapKernelCall supports parallel search_web queries and native DOM scroll', () => {
  assert.deepEqual(mapKernelCall('browse', {
    action: 'search_web',
    queries: ['site:grants.gov organ-on-a-chip', 'site:sam.gov bioprinting', 'site:herox.com lung tissue']
  }), {
    kind: 'legacy',
    toolName: 'search_web_parallel',
    toolArgs: { queries: ['site:grants.gov organ-on-a-chip', 'site:sam.gov bioprinting', 'site:herox.com lung tissue'] },
    displayActivity: null
  });
  assert.deepEqual(mapKernelCall('browse', { action: 'search_web', queries: ['only one query'] }), {
    kind: 'legacy',
    toolName: 'search_web',
    toolArgs: { query: 'only one query' },
    displayActivity: null
  });
  assert.equal(mapKernelCall('browse', { action: 'search_web', queries: ['a', 'b', 'c', 'd', 'e'] }).kind, 'error');

  assert.deepEqual(mapKernelCall('browse', { action: 'scroll', direction: 'down', pages: 2 }), {
    kind: 'legacy',
    toolName: 'scroll_page',
    toolArgs: { direction: 'down', pages: 2 },
    displayActivity: null
  });
  assert.deepEqual(mapKernelCall('browse', { action: 'scroll', delta_y: -600 }), {
    kind: 'legacy',
    toolName: 'scroll_page',
    toolArgs: { direction: 'down', delta_y: -600 },
    displayActivity: null
  });
  assert.deepEqual(mapKernelCall('browse', { action: 'search_site', domain: 'sam.gov', query: 'organ-on-a-chip' }), {
    kind: 'legacy',
    toolName: 'search_site',
    toolArgs: { query: 'organ-on-a-chip', domain: 'sam.gov' },
    displayActivity: null
  });
  assert.equal(mapKernelCall('browse', { action: 'search_site', domain: '   ', query: 'organ-on-a-chip' }).kind, 'error');

  assert.deepEqual(mapKernelCall('browse', { action: 'select_option', option: 3 }), {
    kind: 'legacy',
    toolName: 'select_option',
    toolArgs: { option: 3 },
    displayActivity: null
  });
  assert.deepEqual(mapKernelCall('browse', { action: 'select_option', number: 2, option: 1 }), {
    kind: 'legacy',
    toolName: 'select_option',
    toolArgs: { number: 2, option: 1 },
    displayActivity: null
  });
  assert.equal(mapKernelCall('browse', { action: 'select_option', number: 0, option: 1 }).kind, 'error');
  assert.equal(mapKernelCall('browse', { action: 'select_option', number: 1 }).kind, 'error');
});
