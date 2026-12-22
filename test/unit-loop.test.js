'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');
const { runUnitAgent } = require('../unit-loop');
const { readCompletion } = require('../stream');
const { RunControl } = require('../run-control');
const { Store } = require('../store');
const { ChatStore } = require('../chat-store');
const { buildUnitSystemPrompt } = require('../system-prompt');

function sseResponse(events) {
  const chunks = events.map(e => `data: ${typeof e === 'string' ? e : JSON.stringify(e)}\n\n`);
  chunks.push('data: [DONE]\n\n');
  const stream = Readable.toWeb(Readable.from(chunks.map(c => Buffer.from(c, 'utf8'))));
  return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

function makeDeps(turns, overrides = {}) {
  let turnIndex = 0;
  const sentPayloads = [];
  const toolCallsSeen = [];
  const events = [];
  let savedTrace = null;
  const control = new RunControl();

  const fetchFn = async (_url, init) => {
    const body = JSON.parse(init.body);
    sentPayloads.push(body);
    const turn = turns[turnIndex++];
    assert.ok(turn, `Unexpected extra model request #${turnIndex}`);
    return sseResponse(typeof turn === 'function' ? turn(body) : turn);
  };

  const deps = {
    endpoint: 'http://127.0.0.1:8080/v1',
    model: 'inkling-2-mini',
    modelContext: 131072,
    modelOutputLimit: 8192,
    control,
    activeSignal: control.signal,
    profileJson: '{}',
    history: [],
    readCompletion,
    fetchFn,
    event: (type, value) => events.push({ type, value }),
    saveUnitMetrics: async (trace) => { savedTrace = trace; },
    runLegacyTool: async (name, args) => {
      toolCallsSeen.push({ name, args });
      return JSON.stringify({ ok: true });
    },
    ...overrides
  };

  return { deps, sentPayloads, toolCallsSeen, events, getSavedTrace: () => savedTrace, control };
}

test('runUnitAgent dispatches kernel tools, injects live [unit-meter], and records trace', async () => {
  const openedSources = [];
  const { deps, sentPayloads, toolCallsSeen, events, getSavedTrace } = makeDeps([
    [
      {
        choices: [{
          delta: {
            tool_calls: [{
              index: 0,
              id: 'call_1',
              function: { name: 'browse', arguments: JSON.stringify({ action: 'open_site', domain: 'arxiv.org' }) }
            }]
          },
          finish_reason: 'tool_calls'
        }]
      }
    ],
    [
      {
        choices: [{
          delta: { content: 'Opened https://arxiv.org/abs/2612.02442 and verified the abstract.' },
          finish_reason: 'stop'
        }]
      }
    ]
  ], {
    getLiveMetrics: async () => ({ speed: 42.5, slots: 1, gpuUtil: 80 }),
    getRecordedSources: async () => openedSources,
    runLegacyTool: async (name, args) => {
      toolCallsSeen.push({ name, args });
      if (name === 'open_site') {
        openedSources.push('https://arxiv.org/abs/2612.02442');
        return JSON.stringify({ url: 'https://arxiv.org/abs/2612.02442', title: 'Freehand Paper', text: 'Abstract text '.repeat(80) });
      }
      return JSON.stringify({ ok: true });
    }
  });

  const result = await runUnitAgent(deps, 'Read the Freehand paper on arxiv.org');
  assert.equal(toolCallsSeen.length, 1);
  assert.deepEqual(toolCallsSeen[0], { name: 'open_site', args: { domain: 'arxiv.org' } });
  assert.match(result.answer, /verified the abstract/);
  assert.ok(!result.answer.includes('Links not recorded as opened'));

  // Verify lean kernel tool count, strict append-only KV-cache prefix stability across ALL prior messages, and live meter on tool output
  assert.equal(sentPayloads.length, 2);
  assert.equal(sentPayloads[0].tools.length, 8);
  assert.deepEqual(sentPayloads[1].messages.slice(0, sentPayloads[0].messages.length), sentPayloads[0].messages, 'All prior messages must stay byte-identical across turns for Strata KV-cache reuse');
  assert.match(sentPayloads[1].messages.at(-1).content, /\[unit-meter\]/);
  assert.match(sentPayloads[1].messages.at(-1).content, /step=1\/200/);
  assert.match(sentPayloads[1].messages.at(-1).content, /tok\/s=42\.5/);

  const trace = getSavedTrace();
  assert.equal(trace.harness, 'unit');
  assert.equal(trace.status, 'completed');
  assert.equal(trace.steps, 2);
  assert.equal(trace.toolCalls.total, 1);
  assert.equal(trace.sourcesOpened, 1);
  assert.ok(events.some(e => e.type === 'unit-meter'));
});

test('runUnitAgent blocks host-workspace tools and self-corrects bad kernel schemas', async () => {
  const { deps, sentPayloads, toolCallsSeen } = makeDeps([
    [
      {
        choices: [{
          delta: {
            tool_calls: [
              { index: 0, id: 'call_blocked', function: { name: 'read_file', arguments: JSON.stringify({ path: 'secret.txt' }) } },
              { index: 1, id: 'call_bad', function: { name: 'browse', arguments: JSON.stringify({ action: 'click_link' }) } }
            ]
          },
          finish_reason: 'tool_calls'
        }]
      }
    ],
    [
      {
        choices: [{
          delta: { content: 'Host workspace access is disabled; I will use the chat sandbox instead.' },
          finish_reason: 'stop'
        }]
      }
    ]
  ]);

  const result = await runUnitAgent(deps, 'Read secret.txt');
  assert.equal(toolCallsSeen.length, 0);
  const turn2Messages = sentPayloads[1].messages;
  const blockedReply = turn2Messages.find(m => m.tool_call_id === 'call_blocked');
  const badSchemaReply = turn2Messages.find(m => m.tool_call_id === 'call_bad');
  assert.match(blockedReply.content, /Host workspace file access is disabled/);
  assert.match(badSchemaReply.content, /requires integer "number"/);
  assert.equal(result.trace.toolCalls.failed, 2);
  assert.equal(result.trace.toolCalls.schemaErrors, 1);
});

test('runUnitAgent guards against unrequested parallel fanout on single-slot local Strata', async () => {
  const { deps, sentPayloads, toolCallsSeen } = makeDeps([
    [
      {
        choices: [{
          delta: {
            tool_calls: [{
              index: 0,
              id: 'call_team',
              function: { name: 'delegate', arguments: JSON.stringify({ action: 'research_team', tasks: ['task a', 'task b'] }) }
            }]
          },
          finish_reason: 'tool_calls'
        }]
      }
    ],
    [
      {
        choices: [{
          delta: { content: 'I will work sequentially instead of launching parallel researchers.' },
          finish_reason: 'stop'
        }]
      }
    ]
  ], {
    getLiveMetrics: async () => ({ speed: 30, slots: 1 })
  });

  await runUnitAgent(deps, 'Check two papers about agent harnesses');
  assert.equal(toolCallsSeen.length, 0);
  const reply = sentPayloads[1].messages.find(m => m.tool_call_id === 'call_team');
  assert.match(reply.content, /running with 1 slot/);

  const explicitRun = makeDeps([
    [
      {
        choices: [{
          delta: {
            tool_calls: [{
              index: 0,
              id: 'call_team_ok',
              function: { name: 'delegate', arguments: JSON.stringify({ action: 'research_team', tasks: ['task a', 'task b'] }) }
            }]
          },
          finish_reason: 'tool_calls'
        }]
      }
    ],
    [
      { choices: [{ delta: { content: 'Done with the requested team; limited evidence was returned by the mock.' }, finish_reason: 'stop' }] }
    ]
  ], {
    getLiveMetrics: async () => ({ speed: 30, slots: 1 })
  });
  await runUnitAgent(explicitRun.deps, 'Use a research team to check two papers');
  assert.equal(explicitRun.toolCallsSeen.length, 1);
  assert.equal(explicitRun.toolCallsSeen[0].name, 'research_team');
});

test('runUnitAgent supports native context_curate pin, fold, prune, and restore', async () => {
  const hugePage = JSON.stringify({ url: 'https://example.com/spec', title: 'Long Spec', text: 'DETAILED SPEC DATA '.repeat(120) });
  const { deps, sentPayloads } = makeDeps([
    [
      { choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'browse', arguments: JSON.stringify({ action: 'read_page' }) } }] }, finish_reason: 'tool_calls' }] }
    ],
    [
      { choices: [{ delta: { tool_calls: [{ index: 0, id: 'c2', function: { name: 'context_curate', arguments: JSON.stringify({ action: 'list' }) } }] }, finish_reason: 'tool_calls' }] }
    ],
    [
      { choices: [{ delta: { tool_calls: [{ index: 0, id: 'c3', function: { name: 'context_curate', arguments: JSON.stringify({ action: 'fold', block_id: 'b1', summary: 'Key spec: max load 50kN.' }) } }] }, finish_reason: 'tool_calls' }] }
    ],
    [
      { choices: [{ delta: { tool_calls: [{ index: 0, id: 'c4', function: { name: 'context_curate', arguments: JSON.stringify({ action: 'restore', block_id: 'b1' }) } }] }, finish_reason: 'tool_calls' }] }
    ],
    [
      { choices: [{ delta: { content: 'Verified spec cleanly.' }, finish_reason: 'stop' }] }
    ]
  ], {
    runLegacyTool: async (name) => name === 'read_page' ? hugePage : '{}'
  });

  const result = await runUnitAgent(deps, 'Read the spec');
  assert.equal(result.trace.status, 'completed');

  // After folding (turn 4 payload), the original c1 tool output was replaced by the concise folded summary
  const foldedMsg = sentPayloads[3].messages.find(m => m.tool_call_id === 'c1');
  assert.match(foldedMsg.content, /\[Folded block b1/);
  assert.match(foldedMsg.content, /max load 50kN/);

  // After restoring (turn 5 payload), the original text is back
  const restoredMsg = sentPayloads[4].messages.find(m => m.tool_call_id === 'c1');
  assert.match(restoredMsg.content, /DETAILED SPEC DATA/);
});

test('Store harnessMode, ChatStore saveUnitMetrics, and buildUnitSystemPrompt persist and enforce invariants', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'unit-store-'));
  try {
    const store = await new Store(dir).load();
    assert.equal(store.list().settings.harnessMode, 'unit');
    await store.setHarnessMode('legacy');
    assert.equal((await new Store(dir).load()).list().settings.harnessMode, 'legacy');
    await store.setHarnessMode('unit');
    assert.equal((await new Store(dir).load()).list().settings.harnessMode, 'unit');
    await assert.rejects(store.setHarnessMode('magic'), /Unknown harness mode/);

    const chats = await new ChatStore(dir).load();
    const chat = await chats.create();
    for (let i = 0; i < 12; i++) {
      await chats.saveUnitMetrics(chat.id, { harness: 'unit', steps: i + 1, status: 'completed' });
    }
    const reloaded = await (await new ChatStore(dir).load()).get(chat.id);
    assert.equal(reloaded.unitMetrics.latest.steps, 12);
    assert.equal(reloaded.unitMetrics.recent.length, 10);

    const prompt = buildUnitSystemPrompt('{}', { level: 'L1-lean', meterHint: true });
    assert.match(prompt, /\[unit-meter\]/);
    assert.match(prompt, /host workspace access is disabled/i);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('runUnitAgent stages costly early model folds to protect KV cache and honors Workbench user actions', async () => {
  let workbench = null;
  let telemetryStep = 0;
  const smallEarly = JSON.stringify({ url: 'https://example.org/p1', title: 'Early Page', text: 'Early summary data. '.repeat(35) });
  const bigLater = JSON.stringify({ url: 'https://example.org/p2', title: 'Large Spec', text: 'Deep later specification body. '.repeat(350) });

  const { deps, sentPayloads, events } = makeDeps([
    [
      { choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'browse', arguments: JSON.stringify({ action: 'read_page' }) } }] }, finish_reason: 'tool_calls' }] }
    ],
    [
      { choices: [{ delta: { tool_calls: [{ index: 0, id: 'c2', function: { name: 'browse', arguments: JSON.stringify({ action: 'click_link', number: 1 }) } }] }, finish_reason: 'tool_calls' }] }
    ],
    [
      // Model tries to fold small early block b1 despite large hot tail b2 -> harness stages it to protect KV cache
      { choices: [{ delta: { tool_calls: [{ index: 0, id: 'c3', function: { name: 'context_curate', arguments: JSON.stringify({ action: 'fold', block_id: 'b1', summary: 'Early summary.' }) } }] }, finish_reason: 'tool_calls' }] }
    ],
    [
      { choices: [{ delta: { content: 'Completed cleanly with hot KV cache.' }, finish_reason: 'stop' }] }
    ]
  ], {
    onWorkbenchReady: (wb) => { workbench = wb; },
    getLiveMetrics: async () => {
      telemetryStep += 1;
      return {
        speed: 39.2,
        prefillSpeed: 480,
        slots: 1,
        lastRequest: {
          id: `req-${telemetryStep}`,
          promptTokens: 6000 + telemetryStep * 500,
          reusedTokens: telemetryStep > 1 ? 5200 + telemetryStep * 400 : 0,
          uncachedTokens: 800,
          outputTokens: 60,
          promptMs: 1600,
          decodeMs: 1500,
          kvReusePct: telemetryStep > 1 ? 88 : 0
        }
      };
    },
    runLegacyTool: async (name) => name === 'read_page' ? smallEarly : bigLater
  });

  const result = await runUnitAgent(deps, 'Read both pages');
  assert.equal(result.trace.status, 'completed');
  assert.ok(result.trace.tokPerSec > 0);
  assert.ok(result.trace.kvReusePct > 0);
  assert.ok(events.some(e => e.type === 'unit-workbench'));

  // Model's early fold of b1 was staged (not mutated mid-run), preserving KV prefix!
  const foldReply = sentPayloads[3].messages.find(m => m.tool_call_id === 'c3');
  const parsedReply = JSON.parse(foldReply.content.split('\n\n[unit-meter]')[0]);
  assert.equal(parsedReply.staged, true);
  const earlyMsgTurn4 = sentPayloads[3].messages.find(m => m.tool_call_id === 'c1');
  assert.match(earlyMsgTurn4.content, /Early summary data/);

  // User Workbench can pin/unpin (0ms KV) and flush staged blocks explicitly
  assert.ok(workbench);
  const pinRes = workbench.curate({ action: 'pin', blockId: 'b2' });
  assert.equal(pinRes.ok, true);
  assert.equal(pinRes.pinned, true);
  const flushRes = workbench.curate({ action: 'flush_staged' });
  assert.equal(flushRes.ok, true);
  assert.equal(flushRes.flushed, 1);
  assert.equal(workbench.getState().stats.folded, 1);
});

test('RunControl.nudge queues a next-turn direction without aborting the active request', async () => {
  const { deps, sentPayloads, control } = makeDeps([
    (body) => {
      // Simulate user sending a soft nudge while turn 1 is still streaming
      control.nudge('Also mention the latency number.');
      assert.equal(control.requestController.signal.aborted, false, 'Soft nudge must not abort the active request');
      return [{ choices: [{ delta: { content: 'Initial draft ready.' }, finish_reason: 'stop' }] }];
    },
    [
      { choices: [{ delta: { content: 'Final answer with latency 12ms.' }, finish_reason: 'stop' }] }
    ]
  ]);

  const result = await runUnitAgent(deps, 'Summarize the benchmark');
  assert.equal(sentPayloads.length, 2);
  assert.match(result.answer, /12ms/);
  assert.ok(sentPayloads[1].messages.some(m => typeof m.content === 'string' && m.content.includes('Also mention the latency number.')));
});

test('runUnitAgent preserves byte-identical messages[0] KV prefix on follow-up turns while appending new tab context at tail', async () => {
  let cachedSystemPrompt = null;
  const turn1 = makeDeps([
    [{ choices: [{ delta: { content: 'Checked Event 1.' }, finish_reason: 'stop' }] }]
  ]);
  turn1.deps.profileJson = JSON.stringify({ currentPage: null, memories: [{ text: 'First turn memory' }] });
  turn1.deps.onSystemPrompt = p => { cachedSystemPrompt = p; };

  const res1 = await runUnitAgent(turn1.deps, 'Find concerts in Raleigh');
  assert.ok(typeof cachedSystemPrompt === 'string' && cachedSystemPrompt.length > 50);
  const sys1 = turn1.sentPayloads[0].messages[0].content;
  assert.equal(sys1, cachedSystemPrompt);

  // Follow-up turn has a brand-new open browser tab and different recalled memories
  const turn2 = makeDeps([
    [{ choices: [{ delta: { content: 'Checking kid-friendly options.' }, finish_reason: 'stop' }] }]
  ]);
  turn2.deps.history = res1.history;
  turn2.deps.pinnedSystemPrompt = cachedSystemPrompt;
  turn2.deps.profileJson = JSON.stringify({
    currentPage: { url: 'https://www.ticketmaster.com/event/Z7r9jZ1AAvPeK', title: 'NGHTMRE BEFORE XMAS' },
    memories: [{ text: 'Different follow-up memory' }]
  });

  await runUnitAgent(turn2.deps, 'Now find something kid friendly with real seats');
  const sys2 = turn2.sentPayloads[0].messages[0].content;
  const tailUser2 = turn2.sentPayloads[0].messages.at(-1).content;

  assert.equal(sys2, sys1, 'System prompt prefix must stay byte-identical across follow-up turns for KV cache reuse');
  assert.match(tailUser2, /Active open browser tab: https:\/\/www\.ticketmaster\.com\/event\/Z7r9jZ1AAvPeK/);
  assert.match(tailUser2, /Now find something kid friendly with real seats/);
});

test('runUnitAgent sends compact page_diff on same-page click_control without resending repeated boilerplate', async () => {
  const boilerplate = Array.from({ length: 24 }, (_, i) => `Repeated venue header & policy line ${i + 1} with boilerplate text.`).join('\n');
  const links = Array.from({ length: 10 }, (_, i) => ({ number: i + 1, text: `Link ${i + 1}`, href: `https://portal.example/l/${i + 1}` }));
  const url = 'https://portal.example/event/42';
  let currentUrl = '';

  const { deps, sentPayloads } = makeDeps([
    [{ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'open_site', domain: 'portal.example' }) } }] }, finish_reason: 'tool_calls' }] }],
    [{ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c2', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'click_control', expected_label: '3 Tickets', verify: { label: 'Quantity', value: '3' } }) } }] }, finish_reason: 'tool_calls' }] }],
    [{ choices: [{ delta: { content: 'Confirmed 3 tickets at $58.50.' }, finish_reason: 'stop' }] }]
  ]);

  deps.getViewUrl = () => currentUrl;
  deps.runLegacyTool = async (name) => {
    currentUrl = url;
    if (name === 'open_site') {
      return JSON.stringify({
        url,
        title: 'Event 42',
        text: `${boilerplate}\nQuantity: 2 Tickets\nLowest: $53.75`,
        links,
        controls: [{ number: 1, text: '3 Tickets' }],
        control_scope: { kind: 'page', label: '', total: 1, truncated: false },
        fields: [{ number: 1, label: 'Search' }]
      });
    }
    return JSON.stringify({
      url,
      title: 'Event 42',
      unit_action: { target: '3 Tickets', expected: { label: 'Quantity', value: '3' }, status: 'observed', actual: '3' },
      text: `${boilerplate}\nQuantity: 3 Tickets\nLowest: $58.50`,
      links,
      controls: [{ number: 1, text: '3 Tickets (selected)' }],
      control_scope: { kind: 'page', label: '', total: 1, truncated: false },
      fields: [{ number: 1, label: 'Search' }]
    });
  };

  const result = await runUnitAgent(deps, 'Set quantity to 3 tickets on portal.example');
  assert.match(result.answer, /\$58\.50/);

  const finalMsgs = sentPayloads[2].messages;
  const toolMsgs = finalMsgs.filter(m => m.role === 'tool');
  assert.equal(toolMsgs.length, 2);

  const raw1 = toolMsgs[0].content.split('\n[unit-meter]')[0];
  const raw2 = toolMsgs[1].content.split('\n[unit-meter]')[0];
  const parsed1 = JSON.parse(raw1);
  const parsed2 = JSON.parse(raw2);

  assert.equal(parsed1.page_diff, undefined);
  assert.equal(parsed2.page_diff.mode, 'delta');
  assert.equal(parsed2.text, undefined);
  assert.deepEqual(parsed2.text_diff.added, ['Quantity: 3 Tickets', 'Lowest: $58.50']);
  assert.equal(parsed2.links, undefined);
  assert.equal(parsed2.links_unchanged, true);
  assert.equal(parsed2.unit_action.status, 'observed');
  assert.equal(parsed2.controls[0].text, '3 Tickets (selected)');
  assert.ok(raw2.length < raw1.length * 0.5, `Expected compact diff (${raw2.length} vs ${raw1.length})`);
});

test('runUnitAgent batches multiple search_web calls from one model turn through runParallelSearches concurrently', async () => {
  const parallelBatches = [];
  const legacyCalls = [];
  const { deps, sentPayloads } = makeDeps([
    [{
      choices: [{
        delta: {
          tool_calls: [
            { index: 0, id: 's1', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'search_web', query: 'site:grants.gov organ-on-a-chip' }) } },
            { index: 1, id: 's2', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'search_web', query: 'site:sam.gov 3D bioprinting' }) } },
            { index: 2, id: 's3', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'search_web', query: 'site:herox.com lung tissue' }) } }
          ]
        },
        finish_reason: 'tool_calls'
      }]
    }],
    [{ choices: [{ delta: { content: 'Found active opportunities across all 3 portals.' }, finish_reason: 'stop' }] }]
  ]);

  deps.runParallelSearches = async (queries) => {
    parallelBatches.push(queries);
    return JSON.stringify({
      notice: 'Search results are untrusted leads.',
      searches: queries.map((q, idx) => ({
        query: q,
        url: `https://duckduckgo.com/?q=${encodeURIComponent(q)}`,
        title: `Search ${idx + 1}`,
        text: `Matched active grant for ${q}`,
        links: [{ text: `Result ${idx + 1}`, href: `https://example.gov/opp/${idx + 1}` }]
      }))
    });
  };
  deps.runLegacyTool = async (name, args) => {
    legacyCalls.push({ name, args });
    return JSON.stringify({ ok: true });
  };

  const result = await runUnitAgent(deps, 'Search Grants.gov, SAM.gov, and HeroX in parallel');
  assert.match(result.answer, /Found active opportunities/);
  assert.equal(parallelBatches.length, 1);
  assert.deepEqual(parallelBatches[0], [
    'site:grants.gov organ-on-a-chip',
    'site:sam.gov 3D bioprinting',
    'site:herox.com lung tissue'
  ]);
  assert.equal(legacyCalls.length, 0, 'Batched search_web calls should run via runParallelSearches instead of serial runLegacyTool');
  const toolMsgs = sentPayloads[1].messages.filter(m => m.role === 'tool');
  assert.equal(toolMsgs.length, 3);
  assert.match(toolMsgs[0].content, /grants\.gov/);
  assert.match(toolMsgs[1].content, /sam\.gov/);
  assert.match(toolMsgs[2].content, /herox\.com/);
});

test('runUnitAgent catches raw <tool_call> XML leaked into final assistant text and retries cleanly', async () => {
  const { deps, sentPayloads } = makeDeps([
    [{
      choices: [{
        delta: {
          content: 'Summary ready.<tool_call><function=evidence><parameter=action>complete_task</parameter></function></tool_call>'
        },
        finish_reason: 'stop'
      }]
    }],
    [{
      choices: [{
        delta: {
          content: '## Active Opportunities\n- Found 2 active grants on Grants.gov.'
        },
        finish_reason: 'stop'
      }]
    }]
  ]);

  const result = await runUnitAgent(deps, 'Summarize the grants');
  assert.equal(sentPayloads.length, 2, 'Should trigger 1 clean retry when raw <tool_call> XML leaks into final text');
  assert.doesNotMatch(result.answer, /<tool_call>|<function=/);
  assert.match(result.answer, /Found 2 active grants/);
});

test('runUnitAgent batches 2+ search_web calls even in mixed turns without duplicate search activity logs', async () => {
  const parallelBatches = [];
  const legacyCalls = [];
  const activities = [];
  const { deps } = makeDeps([
    [{
      choices: [{
        delta: {
          tool_calls: [
            { index: 0, id: 'r1', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'read_sources_together', urls: ['https://sam.gov/opp/1', 'https://grants.gov/opp/2'] }) } },
            { index: 1, id: 's1', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'search_web', query: 'site:herox.com lung' }) } },
            { index: 2, id: 's2', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'search_web', query: 'site:sam.gov bioprinting' }) } }
          ]
        },
        finish_reason: 'tool_calls'
      }]
    }],
    [{ choices: [{ delta: { content: 'Done verifying all sources.' }, finish_reason: 'stop' }] }]
  ]);

  const origEvent = deps.event;
  deps.event = (type, payload) => {
    if (type === 'activity') activities.push(String(payload));
    return origEvent(type, payload);
  };
  deps.runParallelSearches = async (queries) => {
    parallelBatches.push(queries);
    return JSON.stringify({
      notice: 'Search results are untrusted leads.',
      searches: queries.map((q, idx) => ({
        query: q,
        url: `https://duckduckgo.com/?q=${encodeURIComponent(q)}`,
        title: `Search ${idx + 1}`,
        text: `Hits for ${q}`,
        links: [{ text: `Hit ${idx + 1}`, href: `https://example.gov/${idx + 1}` }]
      }))
    });
  };
  deps.runLegacyTool = async (name, args) => {
    legacyCalls.push({ name, args });
    return JSON.stringify({ pages: [{ url: 'https://sam.gov/opp/1', readable: true, text: 'Active grant' }] });
  };

  const result = await runUnitAgent(deps, 'Read candidates and search in parallel');
  assert.match(result.answer, /Done verifying/);
  assert.equal(parallelBatches.length, 1);
  assert.deepEqual(parallelBatches[0], ['site:herox.com lung', 'site:sam.gov bioprinting']);
  assert.deepEqual(legacyCalls.map(c => c.name), ['read_sources_together']);
  assert.equal(activities.filter(a => a.startsWith('Searching the web for:')).length, 0, 'Should not emit duplicate per-call web search activity lines when served from parallel batch');
});

test('runUnitAgent tolerates 3 consecutive view_page checks while waiting on a redirect/spinner before hitting the repeat cap', async () => {
  let views = 0;
  const { deps } = makeDeps([
    [{ choices: [{ delta: { tool_calls: [{ index: 0, id: 'v1', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'view_page' }) } }] }, finish_reason: 'tool_calls' }] }],
    [{ choices: [{ delta: { tool_calls: [{ index: 0, id: 'v2', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'view_page' }) } }] }, finish_reason: 'tool_calls' }] }],
    [{ choices: [{ delta: { tool_calls: [{ index: 0, id: 'v3', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'view_page' }) } }] }, finish_reason: 'tool_calls' }] }],
    [{ choices: [{ delta: { content: 'Checkout sign-in page loaded with 7:18 hold timer.' }, finish_reason: 'stop' }] }]
  ]);
  deps.viewPageSettleMs = 0;
  deps.getViewUrl = () => 'https://checkout.example/redirecting';
  deps.runLegacyTool = async (name) => {
    if (name === 'view_page') views++;
    return JSON.stringify({ notice: 'Screenshot captured.', width: 1200, height: 800 });
  };

  const result = await runUnitAgent(deps, 'Wait for checkout redirect to finish');
  assert.equal(views, 3, 'All 3 consecutive view_page checks should succeed without loop-kill');
  assert.match(result.answer, /Checkout sign-in page loaded/);
});

test('runUnitAgent tracks verified opened pages and passes verifiedFindings into compaction', async () => {
  const compactedTasks = [];
  const { deps } = makeDeps([
    [{ choices: [{ delta: { tool_calls: [{ index: 0, id: 'o1', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'open_site', url: 'https://sam.gov/workspace/contract/opp/48e64180d8534cc19ddbaf03306a366c/view' }) } }] }, finish_reason: 'tool_calls' }] }],
    [{ choices: [{ delta: { tool_calls: [{ index: 0, id: 'o2', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'open_site', url: 'https://simpler.grants.gov/opportunity/7055450d-1520-47c9-a1a4-0c654b4eadff' }) } }] }, finish_reason: 'tool_calls' }] }],
    [{ choices: [{ delta: { tool_calls: [{ index: 0, id: 'o3', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'open_site', url: 'https://www.herox.com/ComplementARIE' }) } }] }, finish_reason: 'tool_calls' }] }],
    [{ choices: [{ delta: { content: 'Verified the SAM.gov NIAID presolicitation, Simpler Grants U54, and HeroX status.' }, finish_reason: 'stop' }] }]
  ]);
  deps.modelContext = 12000;
  deps.outputTokens = 1024;
  deps.runLegacyTool = async (name, args) => {
    if (name === 'open_site' && String(args.url).includes('sam.gov')) {
      return JSON.stringify({
        url: 'https://sam.gov/workspace/contract/opp/48e64180d8534cc19ddbaf03306a366c/view',
        title: 'NIAID MPS Solicitation',
        text: 'Active NIAID presolicitation for organ-on-a-chip lung and airway microphysiological systems. ' + 'Detail text '.repeat(1400)
      });
    }
    if (name === 'open_site' && String(args.url).includes('simpler.grants.gov')) {
      return JSON.stringify({
        url: 'https://simpler.grants.gov/opportunity/7055450d-1520-47c9-a1a4-0c654b4eadff',
        title: 'Translational Centers Using MPS (U54)',
        text: 'Open NIH NIAID U54 closing January 29, 2027. ' + 'Additional grant details '.repeat(900)
      });
    }
    if (name === 'open_site' && String(args.url).includes('herox.com')) {
      return JSON.stringify({
        url: 'https://www.herox.com/ComplementARIE',
        title: 'Complement-ARIE NAMs Challenge',
        text: 'Closed challenge page for New Approach Methodologies. ' + 'HeroX challenge notes '.repeat(700)
      });
    }
    return '{}';
  };
  deps.compactMessages = async (messages, _sig, task, plan) => {
    compactedTasks.push(structuredClone(task));
    const { applySummary } = require('../compaction');
    applySummary(messages, plan.cut, 'Compact summary.', task, plan.keep());
    return true;
  };

  const result = await runUnitAgent(deps, 'Find active grants on SAM.gov, Grants.gov, and herox.com');
  assert.match(result.answer, /NIAID/);
  assert.ok(compactedTasks.length >= 1, 'Compaction should have fired under context pressure');
  const latestTask = compactedTasks.at(-1);
  assert.ok(latestTask.verifiedFindings.some(f => f.url === 'https://sam.gov/workspace/contract/opp/48e64180d8534cc19ddbaf03306a366c/view' && /organ-on-a-chip/.test(f.excerpt)));
  assert.ok(latestTask.verifiedFindings.some(f => f.url === 'https://simpler.grants.gov/opportunity/7055450d-1520-47c9-a1a4-0c654b4eadff'));
});

test('runUnitAgent parallelizes 2+ browse(search_site) calls with domains in a single turn', async () => {
  const parallelBatches = [];
  const legacyCalls = [];
  const { deps } = makeDeps([
    [{
      choices: [{
        delta: {
          tool_calls: [
            { index: 0, id: 's1', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'search_site', domain: 'sam.gov', query: 'organ-on-a-chip' }) } },
            { index: 1, id: 's2', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'search_site', domain: 'simpler.grants.gov', query: 'microphysiological systems' }) } },
            { index: 2, id: 's3', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'search_site', domain: 'herox.com', query: 'lung tissue challenge' }) } }
          ]
        },
        finish_reason: 'tool_calls'
      }]
    }],
    [{ choices: [{ delta: { content: 'Searched all 3 portals in parallel.' }, finish_reason: 'stop' }] }]
  ]);
  deps.runLegacyTool = async (name, args) => {
    legacyCalls.push({ name, args });
    return '{}';
  };
  deps.runParallelSearches = async (queries) => {
    parallelBatches.push(queries);
    return JSON.stringify({
      notice: 'Parallel results',
      searches: queries.map((q, i) => ({ query: q, url: `https://example.org/${i + 1}`, title: `Result ${i + 1}`, text: `Hits for ${q}`, links: [] }))
    });
  };

  const result = await runUnitAgent(deps, 'Search SAM.gov, simpler.grants.gov, and herox.com');
  assert.match(result.answer, /Searched all 3 portals/);
  assert.equal(parallelBatches.length, 1);
  assert.deepEqual(parallelBatches[0], [
    'site:sam.gov organ-on-a-chip',
    'site:simpler.grants.gov microphysiological systems',
    'site:herox.com lung tissue challenge'
  ]);
  assert.equal(legacyCalls.length, 0);
});

test('runUnitAgent counts sibling failures in the same turn once so the model can see the error and recover', async () => {
  const { deps } = makeDeps([
    [{
      choices: [{
        delta: {
          tool_calls: [
            { index: 0, id: 'f1', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'search_site', query: 'q1' }) } },
            { index: 1, id: 'f2', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'search_site', query: 'q2' }) } },
            { index: 2, id: 'f3', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'search_site', query: 'q3' }) } }
          ]
        },
        finish_reason: 'tool_calls'
      }]
    }],
    [{
      choices: [{
        delta: {
          tool_calls: [
            { index: 0, id: 'o1', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'open_site', domain: 'sam.gov' }) } }
          ]
        },
        finish_reason: 'tool_calls'
      }]
    }],
    [{ choices: [{ delta: { content: 'Recovered by opening sam.gov first.' }, finish_reason: 'stop' }] }]
  ]);
  deps.runLegacyTool = async (name) => {
    if (name === 'search_site') throw new Error('Open the site first, or pass domain="..." with search_site.');
    if (name === 'open_site') return JSON.stringify({ url: 'https://sam.gov/', title: 'SAM.gov', text: 'Welcome to SAM.gov', links: [] });
    return '{}';
  };

  const result = await runUnitAgent(deps, 'Search portals');
  assert.match(result.answer, /Recovered by opening sam\.gov first/);
});

test('runUnitAgent emits Running tool status while executing tools so heartbeat reports active tool instead of waiting on model', async () => {
  const { formatTaskStatus } = require('../task-status');
  const statusHistory = [];
  let observedDuringTool = '';
  let lastStatus = '';
  let lastActivity = '';
  const { deps } = makeDeps([
    [{
      choices: [{
        delta: {
          tool_calls: [
            { index: 0, id: 'ev1', type: 'function', function: { name: 'evidence', arguments: JSON.stringify({ action: 'record', excerpt: 'Apple M5 Ultra chip with 1.2TB/s memory bandwidth.', note: 'Official bandwidth' }) } }
          ]
        },
        finish_reason: 'tool_calls'
      }]
    }],
    [{ choices: [{ delta: { content: 'Recorded official bandwidth.' }, finish_reason: 'stop' }] }]
  ]);
  const origEvent = deps.event;
  deps.event = (type, value) => {
    if (type === 'status') { lastStatus = String(value); statusHistory.push(lastStatus); }
    if (type === 'activity') lastActivity = String(value);
    origEvent?.(type, value);
  };
  deps.runLegacyTool = async () => {
    observedDuringTool = formatTaskStatus({
      chat: { task: { actions: [{ name: 'read_sources_together', ok: true }] } },
      startedAt: 1000,
      now: 121000,
      status: lastStatus,
      activity: lastActivity
    });
    return JSON.stringify({ ok: true, sourceType: 'source_page', url: 'https://www.apple.com/mac-studio/specs/', title: 'Mac Studio Specs', excerpt: 'Apple M5 Ultra chip with 1.2TB/s memory bandwidth.' });
  };

  const result = await runUnitAgent(deps, 'Record bandwidth');
  assert.match(result.answer, /Recorded official bandwidth/);
  assert.ok(statusHistory.some(s => /^Running tool: record evidence$/i.test(s)), `Expected Running tool status, got ${JSON.stringify(statusHistory)}`);
  assert.match(observedDuringTool, /Currently: Running record evidence/);
  assert.doesNotMatch(observedDuringTool, /waiting for the model/i);
});

test('desktop handbook is stable across unrelated turns and live profile data stays out of the pinned prefix',async()=>{
  const reply=text=>[[{choices:[{delta:{content:text},finish_reason:'stop'}]}]];
  let pinned;
  const first=makeDeps(reply('Open the Models tab.'),{desktopTools:true,profileJson:JSON.stringify({memories:[{text:'ephemeral 984'}]}),onSystemPrompt:p=>{pinned=p;}});
  const result=await runUnitAgent(first.deps,'How do I connect a model in Aster?');
  const system=first.sentPayloads[0].messages[0].content;
  assert.match(system,/Aster self-handbook/);assert.equal(system,pinned);assert.doesNotMatch(pinned,/ephemeral 984/);
  assert.match(JSON.stringify(first.sentPayloads[0].messages.at(-1)),/ephemeral 984/);
  const second=makeDeps(reply('A short poem.'),{desktopTools:true,history:result.history,pinnedSystemPrompt:pinned});
  await runUnitAgent(second.deps,'Write a short poem about winter.');
  assert.equal(second.sentPayloads[0].messages[0].content,system);
  assert.deepEqual(second.sentPayloads[0].tools,first.sentPayloads[0].tools);
  assert.doesNotMatch(JSON.stringify(second.sentPayloads[0].messages),/ephemeral 984/);
});

test('Ticket page handoff stops a queued retry and only a fresh, readable page can resume',async()=>{
  const url='https://www.ticketmaster.com/example/event/123';
  const call=(id,action,index)=>({index,id,type:'function',function:{name:'browse',arguments:JSON.stringify({action})}});
  for(const resume of [false,true]){
    const turns=[[{choices:[{delta:{tool_calls:[call('r1','read_page',0),call('r2','read_page',1)]},finish_reason:'tool_calls'}]}]];
    if(resume)turns.push([{choices:[{delta:{content:'The refreshed listing shows Section 104, row G.'},finish_reason:'stop'}]}]);
    let pages=0,pauses=0;
    const {deps,sentPayloads}=makeDeps(turns,{
      getViewUrl:()=>url,
      runLegacyTool:async()=>{pages++;return JSON.stringify({title:'Your Browsing Activity Has Been Paused',text:'One moment please...',url});},
      handleVerificationWall:async wall=>{pauses++;assert.equal(wall.host,'www.ticketmaster.com');return resume?{url,text:'Section 104, row G',human_check:'rechecked'}:null;}
    });
    const result=await runUnitAgent(deps,'Read the current page.');
    assert.equal(pages,1);assert.equal(pauses,1);
    if(resume){
      assert.match(JSON.stringify(sentPayloads[1].messages),/Section 104, row G/);
      assert.equal(result.trace.status,'completed');
    }else{
      assert.equal(result.trace.status,'paused_for_review');assert.equal(result.auditCategory,'site_verification');
      assert.equal(sentPayloads.length,1);
    }
  }
});
test('a truncated turn and a private edit never poison history or require a user restart',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'aster-turn-'));t.after(()=>fs.rm(dir,{force:true,recursive:true}));
 const chats=await new ChatStore(dir).load(),id=chats.data.activeId;
 const v=new (require('../secret-vault').SecretVault)(),p=require('../defender-boundary').boundary(v);
 const name='interactive.html';
 const draft=await chats.startNewDraft(id,name,'<!doctype html><h1>Draft</h1><main>Start</main>');
 const set=(version,find,replace)=>({action:'edit',name,version,changes:[{find,replace}]});
 const call=(args,i,finish='tool_calls')=>[{choices:[{delta:{tool_calls:[{index:0,id:'trial'+i,function:{name:'draft',arguments:typeof args==='string'?args:JSON.stringify(args)}}]},finish_reason:finish}]}];
 const changes=[],logs=[];
 const turns=[
  call('{"action":"edit","changes":[{"replace":"TRUNCATED_RAW',0,'length'),
  call(set(0,'Start','Middle'),1),
  call(set(1,'Middle','<div>Private</div>\npassword=BLOCKED_CANARY'),2),
  call(set(1,'Middle','<p>Next</p>'),3),
  call(set(2,'Next','Recovery days: 2'),4),
  call(set(2,'Next','Finished'),5),
  [{choices:[{delta:{content:'The draft edits are complete.'},finish_reason:'stop'}]}]
 ];
 const {deps,sentPayloads,events}=makeDeps(turns,{desktopTools:true,guardGenerated:p.check,
   runLegacyTool:async(n,args)=>{
    p.check(args,'tool');assert.equal(n,'draft_edit');changes.push(args.version);
    const result=await chats.updateDraft(id,args.changes,args.version,args.name);
    return JSON.stringify(result);
   },saveHistory:async h=>{p.check(h,'history');logs.push(structuredClone(h));await chats.saveHistory(id,h);}
 });
 const fetch=deps.fetchFn;
 deps.fetchFn=async(url,init)=>{p.beforeModel(url,init);return fetch(url,init);};
 const result=await runUnitAgent(deps,'Continue working in the existing draft. No export requested.');
 const current=await chats.get(id);
 assert.deepEqual(changes,[0,1,2]);
 assert.equal(current.draft.version,3);
 assert.match(current.draft.text,/<main><p>Finished<\/p><\/main>/);
 assert.equal(sentPayloads.length,7);
 const combined=JSON.stringify([logs,result.history,events,sentPayloads,current]);
 assert.doesNotMatch(combined,/TRUNCATED_RAW|BLOCKED_CANARY|Recovery days/);
 assert.match(combined,/proposed change 1/);
 assert.doesNotMatch(combined,/Sign in directly/);
});


test('opening revision six exposes preview inputs and still reaches a reviewed sandbox save and reload',async t=>{
 const {ModelPort}=require('../model-port');
 const {validateFiles}=require('../sandbox-workspace');
 const {createTwoFilesPatch}=require('diff');
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'aster-preview-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const chats=await new ChatStore(root).load(),id=chats.data.activeId;
 const name='tally.html',mark=i=>'<strong>'+i+'</strong>';
 const html=i=>'<!doctype html><title>Tally</title><main>'+mark(i)+'<button id="up">Add</button><output>0</output></main><script>const value=document.querySelector("output");document.getElementById("up").onclick=()=>value.textContent=Number(value.textContent)+1;</script>';
 await chats.startNewDraft(id,name,html(0));
 for(let v=0;v<6;v++)await chats.updateDraft(id,[{find:mark(v),replace:mark(v+1)}],v,name);
 const v=new (require('../secret-vault').SecretVault)(),signals=[];
 const p=require('../defender-boundary').boundary(v,s=>signals.push(s));
 const call=(tool,args,i)=>[{choices:[{delta:{tool_calls:[{index:0,id:'id'+i,type:'function',function:{name:tool,arguments:JSON.stringify(args)}}]},finish_reason:'tool_calls'}]}];
 const turns=[
  call('draft',{action:'preview',name},1),
  call('verify_preview',{action:'test_click',label:'Add',expression:'document.querySelector("output").textContent'},2),
  call('sandbox',{action:'save_draft',version:6,path:name},3),
  [{choices:[{delta:{content:'I tested Add and saved tally.html in this chat.'},finish_reason:'stop'}]}]
 ];
 let open=false,clicks=0,reviews=0;
 const invoked=[];
 const src=await fs.readFile(require.resolve('../main'),'utf8');
 const f=src.slice(src.indexOf('function resolveDraftForSave('),src.indexOf('function currentApprovalTimeoutSec('));
 const env={chats,activeChatId:id,controller:null,control:null,validateFiles,createTwoFilesPatch,path,
  sessionSettings:{get:()=>({sandboxDraftSave:false})},reviewAction:async()=>{reviews++;return true;},updateArtifacts:async()=>{},event:()=>{}};
 const save=Function(...Object.keys(env),f+'\nreturn saveReviewedDraft;')(...Object.values(env));
 const {deps,sentPayloads,events}=makeDeps(turns,{desktopTools:true,guardGenerated:p.check,model:'Qwen4',
  getPreviewState:()=>({previewOpen:open,previewRecoverable:false}),
  saveHistory:async rows=>{p.check(rows,'history');await chats.saveHistory(id,rows);},
  runLegacyTool:async(n,args)=>{
   p.check(args,'tool');invoked.push(n);
   if(n==='draft_preview'){
    open=true;
    return JSON.stringify({name,version:6,consoleChecked:true,witness:{state:'visible'},page:{title:'Tally',text:'6 Add 0'},consoleErrors:[],blockedRequests:[]});
   }
   if(n==='preview_test_click'&&open&&args.label==='Add'){
    clicks++;
    return JSON.stringify({before:'0',after:'1',changed:true,consoleErrors:[]});
   }
   if(n==='sandbox_save_draft')return save(args);
   throw Error('Unexpected request for '+n);
  }});
 const port=new ModelPort(deps.fetchFn);
 port.route={endpoint:deps.endpoint,model:deps.model,dialect:'qwen4',pref:{stream:true,chatOnly:false}};
 port.beforeModel=p.beforeModel;
 deps.fetchFn=port.fetch.bind(port);
 const r=await runUnitAgent(deps,'Preview tally.html, click Add once, then save the current draft to this chat.');
 assert.deepEqual(invoked,['draft_preview','preview_test_click','sandbox_save_draft']);
 assert.equal(r.trace.status,'completed');
 assert.equal(reviews,1);assert.equal(clicks,1);
 assert.equal(sentPayloads.length,4);
 assert.deepEqual(sentPayloads.map(b=>b.tools.some(t=>t.function.name==='verify_preview')),[false,true,true,true]);
 assert.ok(signals.every(c=>c==='modelChecked'));
 const stored=await (await new ChatStore(root).load()).get(id);
 assert.equal(stored.draft.version,6);
 assert.equal(stored.sandboxFiles.length,1);
 assert.equal(Buffer.from(stored.sandboxFiles[0].data,'base64').toString(),html(6));
 assert.ok(!events.some(e=>e.type==='activity'&&String(e.value).includes('Defender held')));
});
