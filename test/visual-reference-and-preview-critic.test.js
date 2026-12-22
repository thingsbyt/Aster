'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { ADAPTER_BY_ID } = require('../unit-strategy-adapters');
const { runUnitAgent } = require('../unit-loop');
const { PipHabitat } = require('../unit-pip-habitat');
const { RunControl } = require('../run-control');

const TINY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function makeHarness({ turns, initialUrl = 'about:blank', onLegacyTool }) {
  const control = new RunControl();
  const events = [];
  let turnIndex = 0;
  let criticHttpCalls = 0;
  let liveUrl = initialUrl;
  let pendingImg = null;
  const pip = new PipHabitat(null, { mode: 'protector', seed: 101 });
  pip.body.energy = 0.95;
  pip.body.integrity = 0.95;
  pip.body.clarity = 0.92;

  const deps = {
    endpoint: 'http://fixture.invalid',
    model: 'qwen4-fixture',
    modelContext: 65536,
    modelOutputLimit: 4096,
    control,
    activeSignal: control.signal,
    profileJson: '{}',
    history: [],
    pipHabitat: pip,
    getViewUrl: () => liveUrl,
    getPreviewState: () => ({
      previewOpen: /^fieldwork-preview:/i.test(liveUrl),
      previewRecoverable: false
    }),
    getLiveMetrics: async () => ({ slots: 2, work: { slots_effective: 2 } }),
    viewPageSettleMs: 0,
    takePendingPageImage: () => {
      const img = pendingImg;
      pendingImg = null;
      return img;
    },
    runLegacyTool: async (name, args) => {
      const ctx = {
        setUrl: (u) => { liveUrl = u; },
        getUrl: () => liveUrl,
        setImage: (url) => { pendingImg = { url, data: TINY_PNG }; }
      };
      if (onLegacyTool) {
        const custom = await onLegacyTool(name, args, ctx);
        if (custom !== undefined) return custom;
      }
      return JSON.stringify({ ok: true });
    },
    fetchFn: async (_url, init) => {
      const body = JSON.parse(init.body);
      if (body.id_slot === 1) {
        criticHttpCalls += 1;
        return {
          ok: true,
          json: async () => ({
            choices: [{
              message: {
                content: JSON.stringify({ verdict: 'caution', reason: 'Text critic stub' })
              }
            }]
          })
        };
      }
      return { ok: true };
    },
    readCompletion: async () => {
      return turns[turnIndex++] || { role: 'assistant', content: 'Done.', finish_reason: 'stop' };
    },
    event: (type, value) => events.push({ type, value })
  };

  return { deps, events, pip, getCriticCalls: () => criticHttpCalls };
}

test('Creative Studio strategyBrief guides a Visual Reference-First Wikimedia Commons photo-study pass for realistic real-world builds', () => {
  const creative = ADAPTER_BY_ID.get('creative-build');
  assert.ok(creative, 'creative-build adapter exists');
  assert.match(creative.strategyBrief, /Visual Reference-First/i);
  assert.match(creative.strategyBrief, /site:commons\.wikimedia\.org/i);
  assert.match(creative.strategyBrief, /browse\(action="view_page"\)/i);
  assert.match(creative.strategyBrief, /geometry, proportions, materials, and lighting/i);
  assert.match(creative.strategyBrief, /compact chunks/i);
  assert.match(creative.strategyBrief, /un-overlaid browse\(action="view_page"\)/i);
  assert.doesNotMatch(creative.strategyBrief, /\u2014/, 'no em dashes in updated brief');
});

test('Wikimedia Commons photo-study pass (open_site -> view_page x2 -> draft_search + draft_read) triggers zero stall wakes and zero Slot-1 Critic cautions', async () => {
  const photo1 = 'https://commons.wikimedia.org/wiki/File:Ferris_wheel_night.jpg';
  const photo2 = 'https://commons.wikimedia.org/wiki/File:Carousel_horses_closeup.jpg';
  const turns = [
    {
      role: 'assistant',
      content: null,
      finish_reason: 'tool_calls',
      tool_calls: [{ id: 'p1', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'open_site', url: photo1 }) } }]
    },
    {
      role: 'assistant',
      content: null,
      finish_reason: 'tool_calls',
      tool_calls: [{ id: 'v1', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'view_page' }) } }]
    },
    {
      role: 'assistant',
      content: null,
      finish_reason: 'tool_calls',
      tool_calls: [{ id: 'p2', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'open_site', url: photo2 }) } }]
    },
    {
      role: 'assistant',
      content: null,
      finish_reason: 'tool_calls',
      tool_calls: [{ id: 'v2', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'view_page' }) } }]
    },
    {
      role: 'assistant',
      content: null,
      finish_reason: 'tool_calls',
      tool_calls: [
        { id: 'ds1', type: 'function', function: { name: 'draft', arguments: JSON.stringify({ action: 'search', query: 'buildFerrisWheel' }) } },
        { id: 'dr1', type: 'function', function: { name: 'draft', arguments: JSON.stringify({ action: 'read', offset: 0 }) } }
      ]
    },
    {
      role: 'assistant',
      content: 'Photo study complete and ready to refine the 3D scene.',
      finish_reason: 'stop'
    }
  ];

  const { deps, events, getCriticCalls } = makeHarness({
    turns,
    onLegacyTool: async (name, args, ctx) => {
      if (name === 'open_site') {
        ctx.setUrl(args.url);
        return JSON.stringify({ url: args.url, title: 'Wikimedia Commons Reference Photo', text: 'High-resolution photograph of carnival attraction.' });
      }
      if (name === 'view_page') {
        ctx.setImage(ctx.getUrl());
        return JSON.stringify({ url: ctx.getUrl(), title: 'Wikimedia Commons Reference Photo', width: 1024, height: 768 });
      }
      if (name === 'draft_search') {
        return JSON.stringify({ name: 'carnival.html', version: 1, results: [{ offset: 120, excerpt: 'function buildFerrisWheel()' }] });
      }
      if (name === 'draft_read') {
        return JSON.stringify({ name: 'carnival.html', version: 1, text: 'function buildFerrisWheel() { /* geometry */ }' });
      }
    }
  });

  const res = await runUnitAgent(deps, 'Build a realistic 3D night carnival using real reference photos.');
  assert.match(res.answer, /Photo study complete/i);
  assert.equal(getCriticCalls(), 0, 'clean visual-reference and draft-inspection turns must not summon text-only Slot-1 Critic');
  const stallAwakes = events.filter(e => e.type === 'activity' && /Defender awake \(.*stall.*\)/i.test(String(e.value || '')));
  assert.equal(stallAwakes.length, 0, `expected 0 Defender stall wakes during clean photo study, got: ${JSON.stringify(stallAwakes)}`);
});

test('Multi-angle fieldwork-preview camera checks (including sequential preview_evaluate + view_page and mixed draft_read) never collide on repeatCount or trigger Slot-1 Critic cautions', async () => {
  const previewUrl = 'fieldwork-preview://project/index.html';
  let angle = 0;
  const turns = [
    {
      role: 'assistant',
      content: null,
      finish_reason: 'tool_calls',
      tool_calls: [{ id: 't0', type: 'function', function: { name: 'draft', arguments: JSON.stringify({ action: 'preview' }) } }]
    },
    // Same-turn camera move + screenshot (angle 1)
    {
      role: 'assistant',
      content: null,
      finish_reason: 'tool_calls',
      tool_calls: [
        { id: 'e1', type: 'function', function: { name: 'verify_preview', arguments: JSON.stringify({ action: 'evaluate', expression: 'setCam(0, 6, 40)' }) } },
        { id: 'v1', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'view_page' }) } }
      ]
    },
    // Next-turn camera move + screenshot (angle 2)
    {
      role: 'assistant',
      content: null,
      finish_reason: 'tool_calls',
      tool_calls: [
        { id: 'e2', type: 'function', function: { name: 'verify_preview', arguments: JSON.stringify({ action: 'evaluate', expression: 'setCam(-40, 8, -25)' }) } },
        { id: 'v2', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'view_page' }) } }
      ]
    },
    // Split-turn camera move (angle 3) then standalone view_page
    {
      role: 'assistant',
      content: null,
      finish_reason: 'tool_calls',
      tool_calls: [
        { id: 'e3', type: 'function', function: { name: 'verify_preview', arguments: JSON.stringify({ action: 'evaluate', expression: 'setCam(35, 12, -10)' }) } }
      ]
    },
    {
      role: 'assistant',
      content: null,
      finish_reason: 'tool_calls',
      tool_calls: [
        { id: 'v3', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'view_page' }) } },
        { id: 'r3', type: 'function', function: { name: 'draft', arguments: JSON.stringify({ action: 'read', offset: 0 }) } }
      ]
    },
    {
      role: 'assistant',
      content: 'Verified all three camera angles cleanly.',
      finish_reason: 'stop'
    }
  ];

  const { deps, events, getCriticCalls } = makeHarness({
    turns,
    initialUrl: previewUrl,
    onLegacyTool: async (name, args, ctx) => {
      if (name === 'draft_preview') {
        ctx.setUrl(previewUrl);
        return JSON.stringify({
          name: 'carnival.html',
          version: 1,
          consoleChecked: true,
          consoleErrors: [],
          blockedRequests: [],
          page: { url: previewUrl, title: 'Carnival 3D' }
        });
      }
      if (name === 'preview_evaluate') {
        angle += 1;
        return JSON.stringify({ value: { ok: true, angle, expr: args.expression } });
      }
      if (name === 'view_page') {
        ctx.setImage(previewUrl);
        return JSON.stringify({ url: previewUrl, title: 'Carnival 3D', width: 1024, height: 768 });
      }
      if (name === 'draft_read') {
        return JSON.stringify({ name: 'carnival.html', version: 1, text: '// carnival source' });
      }
    }
  });

  const res = await runUnitAgent(deps, 'Build a 3D carnival and verify multiple camera angles.');
  assert.match(res.answer, /Verified all three camera angles/i);
  assert.equal(getCriticCalls(), 0, 'multi-angle fieldwork-preview camera checks must not summon text-only Slot-1 Critic');
  const stallAwakes = events.filter(e => e.type === 'activity' && /Defender awake \(.*stall.*\)/i.test(String(e.value || '')));
  assert.equal(stallAwakes.length, 0, `expected 0 Defender stall wakes on multi-angle preview inspection, got: ${JSON.stringify(stallAwakes)}`);
});

test('Repeated unchanged view_page calls on the same preview with zero mutations still trigger loop/stall detection', async () => {
  const previewUrl = 'fieldwork-preview://project/index.html';
  const turns = [
    { role: 'assistant', content: null, finish_reason: 'tool_calls', tool_calls: [{ id: 'v1', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'view_page' }) } }] },
    { role: 'assistant', content: null, finish_reason: 'tool_calls', tool_calls: [{ id: 'v2', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'view_page' }) } }] },
    { role: 'assistant', content: null, finish_reason: 'tool_calls', tool_calls: [{ id: 'v3', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'view_page' }) } }] },
    { role: 'assistant', content: null, finish_reason: 'tool_calls', tool_calls: [{ id: 'v4', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'view_page' }) } }] },
    { role: 'assistant', content: null, finish_reason: 'tool_calls', tool_calls: [{ id: 'v5', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'view_page' }) } }] },
    { role: 'assistant', content: 'Finished.', finish_reason: 'stop' }
  ];

  const { deps, events } = makeHarness({
    turns,
    initialUrl: previewUrl,
    onLegacyTool: async (name, _args, ctx) => {
      if (name === 'view_page') {
        ctx.setImage(previewUrl);
        return JSON.stringify({ url: previewUrl, title: 'Carnival 3D', width: 1024, height: 768 });
      }
    }
  });

  const res = await runUnitAgent(deps, 'Inspect the preview.');
  const sawStallOrStop = events.some(e => e.type === 'activity' && /Defender awake \(.*stall.*\)/i.test(String(e.value || '')))
    || /repeated identical actions|stopped/i.test(String(res.answer || ''));
  assert.equal(sawStallOrStop, true, 'repeated unchanged view_page with no mutations must still trigger stall/loop protection');
});
