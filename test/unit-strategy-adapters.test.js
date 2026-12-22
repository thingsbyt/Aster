'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const {
  STRATEGY_ADAPTERS,
  ADAPTER_BY_ID,
  routeStrategyAdapter,
  resolveStrategyBrief,
  retrieveLibraryForAdapter,
  buildStrategyPromptAddendum
} = require('../unit-strategy-adapters');
const { UnitAdapter } = require('../unit-adapter');
const { UnitLibrary } = require('../unit-library');
const { runSlotPreviewCritic } = require('../unit-critic');
const { runUnitAgent } = require('../unit-loop');

test('routeStrategyAdapter routes creative, interactive-web, and deep-research deterministically and respects toggles', () => {
  const c = routeStrategyAdapter({ goal: 'Build an interactive 3D Christmas village with snowfall in Three.js' });
  assert.equal(c?.id, 'creative-build');

  const w = routeStrategyAdapter({ goal: 'Check 3 seats on the Ticketmaster seat map', url: 'https://www.ticketmaster.com/event/1' });
  assert.equal(w?.id, 'interactive-web');

  const r = routeStrategyAdapter({ goal: 'Summarize this arXiv paper and compare methods', url: 'https://arxiv.org/abs/2612.02442' });
  assert.equal(r?.id, 'deep-research');

  const multiGrant = routeStrategyAdapter({ goal: 'Search SAM.gov, Grants.gov, and herox.com for active grants and innovation challenges in organ-on-a-chip' });
  assert.equal(multiGrant?.id, 'deep-research');
  assert.match(multiGrant.strategyBrief, /search_web.*queries=\[/i);
  assert.match(multiGrant.strategyBrief, /read_sources_together/i);

  const disabledCreative = routeStrategyAdapter({
    goal: 'Build an interactive 3D Christmas village',
    enabledMap: { 'creative-build': false, 'interactive-web': true, 'deep-research': true }
  });
  assert.equal(disabledCreative, null);

  // Pure conversational chat must NOT fire Interactive Web just because a tab is open
  assert.equal(routeStrategyAdapter({ goal: 'tell me how much i should donate', url: 'https://donate.wikimedia.org/' }), null);
  assert.equal(routeStrategyAdapter({ goal: 'dude. so much to read', url: 'https://donate.wikimedia.org/' }), null);
  assert.equal(routeStrategyAdapter({ goal: 'why the heck is it blocked?', url: 'https://donate.wikimedia.org/' }), null);
  // Real browser interaction request on the open tab still activates interactive-web
  assert.equal(routeStrategyAdapter({ goal: 'Click Other on the form and enter 80', url: 'https://donate.wikimedia.org/' })?.id, 'interactive-web');
});

test('UnitAdapter proactively retrieves fresh Library books for the matched Strategy Adapter and persists per-strategy telemetry', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'unit-strat-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  const lib = await new UnitLibrary(dir).load();
  await lib.shelve({
    shelf: 'reference',
    title: 'Offline WebGL Christmas Lighting Notes',
    content: 'Use a warm point light for cottage windows, exponential night fog, and pointer drag orbit camera with zero external scripts.',
    stability: 'stable',
    sourceType: 'user',
    provenance: 'user'
  });
  const staleBook = await lib.shelve({
    shelf: 'lesson',
    title: 'Old Three.js CDN URL',
    content: 'Load three.min.js from cdnjs.',
    stability: 'evolving',
    sourceType: 'user',
    provenance: 'user'
  });
  await lib.flagStale(staleBook.id, 'Blocked in offline preview');

  const adapter = await new UnitAdapter(dir).load();
  const sel = await adapter.selectForRun({
    runId: 'run-1',
    goal: 'Build an interactive 3D Christmas village with warm lighting',
    url: '',
    modelTag: 'caveling-iq3s',
    unitLibrary: lib
  });

  assert.equal(sel.strategy?.id, 'creative-build');
  assert.equal(sel.libraryHits.length, 1);
  assert.match(sel.libraryHits[0].title, /Offline WebGL Christmas Lighting Notes/);
  assert.match(sel.promptAddendum, /Strategy \[Creative Studio\]/);
  assert.match(sel.promptAddendum, /Library Shelf — proactively retrieved/);
  assert.doesNotMatch(sel.promptAddendum, /Old Three\.js CDN URL/);

  await adapter.settleTrial({
    runId: 'run-1',
    modelTag: 'caveling-iq3s',
    receipt: { status: 'completed', steps: 4, blockedPreviewCdn: 0, criticVerdicts: 1 }
  });
  await adapter.setStrategyEnabled('deep-research', false);

  const reloaded = await new UnitAdapter(dir).load();
  const snap = reloaded.snapshot(null, sel.strategy);
  const creative = snap.strategies.find(s => s.id === 'creative-build');
  const research = snap.strategies.find(s => s.id === 'deep-research');
  assert.equal(creative.runs, 1);
  assert.equal(creative.cleanRuns, 1);
  assert.equal(creative.libraryHits, 1);
  assert.equal(creative.criticVerdicts, 1);
  assert.equal(creative.active, true);
  assert.equal(research.enabled, false);
});

test('UnitAdapter proposes offline-preview RSI candidate when creative run hits blockedPreviewCdn', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'unit-strat-cdn-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const adapter = await new UnitAdapter(dir).load();
  const res = await adapter.proposeFromFriction({
    runId: 'run-cdn',
    modelTag: 'caveling-iq3s',
    goal: 'Build a 3D scene',
    receipt: { status: 'completed', steps: 5, blockedPreviewCdn: 1 }
  });
  assert.equal(res.proposed.length, 1);
  assert.match(res.proposed[0].title, /100% offline/i);
});

test('runSlotPreviewCritic respects 1-slot hard guard and routes multimodal QA to id_slot 1 when 2+ slots are available', async () => {
  let called = 0;
  const skipped = await runSlotPreviewCritic({
    endpoint: 'http://127.0.0.1:8080/v1',
    model: 'caveling-iq3s',
    goal: '3D village',
    imageDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    slots: 1,
    fetchFn: async () => { called++; return { ok: true, async json() { return {}; } }; }
  });
  assert.equal(skipped.ran, false);
  assert.equal(called, 0);

  let sentBody = null;
  const polish = await runSlotPreviewCritic({
    endpoint: 'http://127.0.0.1:8080/v1',
    model: 'caveling-iq3s',
    goal: '3D Christmas village with snow',
    imageDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    slots: 2,
    fetchFn: async (_url, opts) => {
      sentBody = JSON.parse(opts.body);
      return {
        ok: true,
        async json() {
          return {
            choices: [{
              message: {
                content: JSON.stringify({
                  verdict: 'polish',
                  reason: 'Cottages are visible, but falling snow particles are very faint.',
                  suggestions: ['Increase snowfall particle size and contrast against the night sky']
                })
              }
            }]
          };
        }
      };
    }
  });
  assert.equal(polish.ran, true);
  assert.equal(sentBody.id_slot, 1);
  assert.equal(polish.verdict, 'polish');
  assert.equal(polish.suggestions.length, 1);
});

test('runUnitAgent activates Creative Studio Strategy Adapter and invokes Slot-1 Visual Preview Critic once per preview version', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'unit-strat-loop-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const lib = await new UnitLibrary(dir).load();
  const adapter = await new UnitAdapter(dir).load();

  let actorTurn = 0;
  let slot1Calls = 0;
  const actorRequests = [];
  let pendingImage = null;

  const actorScript = [
    { content: '', tool_calls: [{ id: 't1', type: 'function', function: { name: 'draft', arguments: JSON.stringify({ action: 'start_new', name: 'village.html', content: '<!doctype html><canvas id=c></canvas>' }) } }] },
    { content: '', tool_calls: [{ id: 't2', type: 'function', function: { name: 'draft', arguments: JSON.stringify({ action: 'preview' }) } }] },
    { content: '', tool_calls: [{ id: 't3', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'view_page' }) } }] },
    { content: 'Built and verified the 3D village preview.' }
  ];

  const fetchFn = async (_url, opts) => {
    const body = JSON.parse(opts.body);
    if (body.id_slot === 1) {
      slot1Calls++;
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            choices: [{
              message: {
                content: JSON.stringify({
                  verdict: 'polish',
                  reason: 'Scene rendered cleanly; add brighter window glow.',
                  suggestions: ['Boost cottage window emissive glow']
                })
              }
            }]
          };
        }
      };
    }
    actorRequests.push(body);
    return { ok: true, status: 200, body: {} };
  };

  const readCompletion = async () => actorScript[Math.min(actorTurn++, actorScript.length - 1)];

  const res = await runUnitAgent({
    endpoint: 'http://127.0.0.1:8080/v1',
    model: 'caveling-iq3s',
    control: { hasPending: () => false, takeDirections: () => [], beginRequest: () => new AbortController().signal, endRequest: () => {} },
    activeSignal: new AbortController().signal,
    profileJson: '{}',
    unitLibrary: lib,
    unitAdapter: adapter,
    getLiveMetrics: async () => ({ slots: 2 }),
    getSlots: () => 2,
    takePendingPageImage: () => { const img = pendingImage; pendingImage = null; return img; },
    fetchFn,
    readCompletion,
    runLegacyTool: async (name, args) => {
      if (name === 'draft_start_new') return JSON.stringify({ name: args.name, version: 0, resumed: false });
      if (name === 'draft_preview') return JSON.stringify({ version: 0, page: { url: 'fieldwork-preview://project/index.html', title: 'Village', text: '' }, consoleErrors: [], blockedRequests: [] });
      if (name === 'view_page') {
        pendingImage = { url: 'fieldwork-preview://project/index.html', data: 'data:image/png;base64,iVBORw0KGgo=' };
        return JSON.stringify({ width: 1280, height: 720 });
      }
      return '{}';
    }
  }, 'Build an interactive 3D Christmas village with glowing cottages');

  assert.equal(slot1Calls, 1);
  assert.ok(actorRequests[0].messages[0].content.includes('Strategy [Creative Studio]'));
  assert.ok(actorRequests[3].messages.some(m => m.role === 'user' && /Slot-1 Visual Preview Critic \(polish\)/.test(String(m.content))));
  assert.match(res.answer, /verified/i);
  const creativeStats = adapter.snapshot().strategies.find(s => s.id === 'creative-build');
  assert.equal(creativeStats.runs, 1);
  assert.equal(creativeStats.criticVerdicts, 1);
});

test('Mixed-task brief gating keeps 3 adapters, gates Three.js/Wikimedia cues to 3D scenes, and briefs research+HTML cleanly', () => {
  assert.equal(STRATEGY_ADAPTERS.length, 3);
  const creative = ADAPTER_BY_ID.get('creative-build');
  const research = ADAPTER_BY_ID.get('deep-research');

  // 1. Actual 3D/scene goal keeps Three.js + Wikimedia Commons Visual Reference-First cues.
  const brief3d = resolveStrategyBrief({
    adapter: creative,
    goal: 'Build a realistic 3D Cape Hatteras Lighthouse in Three.js with ocean waves'
  });
  assert.match(brief3d, /site:commons\.wikimedia\.org/i);
  assert.match(brief3d, /\/_vendor\/three\.min\.js/i);

  // 2. Pure 2D HTML app omits Three.js and Wikimedia Commons noise.
  const brief2d = resolveStrategyBrief({
    adapter: creative,
    goal: 'Build an interactive HTML budget calculator with clean dark mode'
  });
  assert.doesNotMatch(brief2d, /three\.min\.js|wikimedia\.org/i);
  assert.match(brief2d, /draft\(action="preview"\)/i);
  assert.doesNotMatch(brief2d, /\u2014/);

  // 3. Mixed research + HTML buying guide gets compact parallel-search + evidence + draft preview brief without 3D noise.
  const mixedGoal = 'Compare Mac Studio live prices on apple.com and amazon.com and build an interactive HTML buying guide';
  const briefMixed = buildStrategyPromptAddendum({ adapter: creative, goal: mixedGoal });
  assert.match(briefMixed, /Creative Studio \+ Live Research/i);
  assert.match(briefMixed, /search_web/i);
  assert.match(briefMixed, /read_sources_together/i);
  assert.match(briefMixed, /evidence\(action="record"\)/i);
  assert.match(briefMixed, /draft\(action="preview"\)/i);
  assert.doesNotMatch(briefMixed, /three\.min\.js|wikimedia\.org/i);
  assert.doesNotMatch(briefMixed, /\u2014/);

  // 4. Deep-research + HTML report keeps Library & Research and appends concise HTML verification cue.
  const briefResearchHtml = resolveStrategyBrief({
    adapter: research,
    goal: 'Compare open grants on simpler.grants.gov and herox.com and build a clean HTML summary report'
  });
  assert.match(briefResearchHtml, /Strategy \[Library & Research\]/i);
  assert.match(briefResearchHtml, /HTML deliverable:.*draft\(action="preview"\)/i);
  assert.doesNotMatch(briefResearchHtml, /\u2014/);
});

test('runUnitAgent triggers Slot-1 Visual Preview Critic on any HTML draft_preview regardless of active Strategy Adapter (and respects Adapter OFF)', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'unit-mixed-preview-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const lib = await new UnitLibrary(dir).load();
  const adapter = await new UnitAdapter(dir).load();

  async function runScenario(enabled) {
    await adapter.setEnabled(enabled);
    let actorTurn = 0;
    let slot1Calls = 0;
    const actorRequests = [];
    let pendingImage = null;

    const actorScript = [
      { content: '', tool_calls: [{ id: 't1', type: 'function', function: { name: 'draft', arguments: JSON.stringify({ action: 'start_new', name: 'grants-report.html', content: '<!doctype html><h1>Grants Summary</h1>' }) } }] },
      { content: '', tool_calls: [{ id: 't2', type: 'function', function: { name: 'draft', arguments: JSON.stringify({ action: 'preview' }) } }] },
      { content: '', tool_calls: [{ id: 't3', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'view_page' }) } }] },
      { content: 'Finished the grants HTML report.' }
    ];

    const fetchFn = async (_url, opts) => {
      const body = JSON.parse(opts.body);
      if (body.id_slot === 1) {
        slot1Calls++;
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              choices: [{
                message: {
                  content: JSON.stringify({
                    verdict: 'polish',
                    reason: 'Table header overlaps badge on narrow width.',
                    suggestions: ['Add padding above the summary table']
                  })
                }
              }]
            };
          }
        };
      }
      actorRequests.push(body);
      return { ok: true, status: 200, body: {} };
    };

    const readCompletion = async () => actorScript[Math.min(actorTurn++, actorScript.length - 1)];

    await runUnitAgent({
      endpoint: 'http://127.0.0.1:8080/v1',
      model: 'caveling-iq3s',
      control: { hasPending: () => false, takeDirections: () => [], beginRequest: () => new AbortController().signal, endRequest: () => {} },
      activeSignal: new AbortController().signal,
      profileJson: '{}',
      unitLibrary: lib,
      unitAdapter: adapter,
      getLiveMetrics: async () => ({ slots: 2 }),
      getSlots: () => 2,
      takePendingPageImage: () => { const img = pendingImage; pendingImage = null; return img; },
      fetchFn,
      readCompletion,
      runLegacyTool: async (name, args) => {
        if (name === 'draft_start_new') return JSON.stringify({ name: args.name, version: 0, resumed: false });
        if (name === 'draft_preview') return JSON.stringify({ version: 0, page: { url: 'fieldwork-preview://project/index.html', title: 'Grants', text: 'Grants Summary' }, consoleErrors: [], blockedRequests: [] });
        if (name === 'view_page') {
          pendingImage = { url: 'fieldwork-preview://project/index.html', data: 'data:image/png;base64,iVBORw0KGgo=' };
          return JSON.stringify({ width: 1280, height: 720 });
        }
        return '{}';
      }
    }, 'Compare active grants on simpler.grants.gov and herox.com and summarize the verified results in an HTML report');

    return { slot1Calls, actorRequests };
  }

  // Adapter ON with deep-research (previewCritic: false on adapter object) STILL runs Slot-1 Visual Critic on HTML draft_preview.
  const onRun = await runScenario(true);
  assert.equal(onRun.slot1Calls, 1);
  assert.ok(onRun.actorRequests[0].messages[0].content.includes('Strategy [Library & Research]'));
  assert.ok(onRun.actorRequests[0].messages[0].content.includes('HTML deliverable:'));
  assert.ok(onRun.actorRequests[3].messages.some(m => m.role === 'user' && /Slot-1 Visual Preview Critic \(polish\)/.test(String(m.content))));

  // Adapter explicitly turned OFF respects the toggle and skips Slot-1 Visual Critic.
  const offRun = await runScenario(false);
  assert.equal(offRun.slot1Calls, 0);
});
