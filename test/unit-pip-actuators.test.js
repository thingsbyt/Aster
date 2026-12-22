const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fsp = require('node:fs/promises');

const {
  PipHabitat,
  PipBody,
  extractSensoryVector,
  sanitizeCuriosityLesson,
  evaluateCuriosityMasteryArc
} = require('../unit-pip-habitat');
const {
  runUnitAgent,
  WorkingBlockIndex,
  isExperimentalBlock,
  isPersistedPythonRunOutput,
  runPipMetabolicFold,
  selectCircuitPivotEscapes,
  throttleKernelTools,
  buildCuriosityCandidate
} = require('../unit-loop');
const { RunMeter } = require('../unit-meter');
const { selectKernelTools } = require('../unit-kernel-tools');
const { UnitLibrary } = require('../unit-library');
const { RunControl } = require('../run-control');

function mockPolicy(actionIdx) {
  return {
    ablations: { freezePlasticity: false },
    stuckActive: false,
    lastSurprise: 0,
    lastLearningProgress: 0,
    arousal: 0,
    regimeWeights: [1, 0, 0],
    openDebts: [],
    closedDebts: [],
    totalUpdates: 0,
    learnedWorth: new Array(7).fill(0),
    measuredWorth: new Array(7).fill(0),
    actionSamples: new Array(7).fill(0),
    resetEpisodeState() {},
    weightsHash() { return 'mock-hash'; },
    serialize() { return null; },
    act(sensory, bodyVec, legalMask) {
      const idx = legalMask[actionIdx] ? actionIdx : 0;
      return {
        actionIdx: idx,
        actionName: ['CRUISE', 'SPIKE_EFFORT', 'SUMMON_CRITIC', 'LOOK_EYES', 'FORAGE_LIBRARY', 'BREAK_LOOP_PIVOT', 'PAUSE_FOR_USER'][idx],
        stuckActive: false,
        arousal: 0.3
      };
    },
    learn() {
      this.totalUpdates += 1;
      return { surprise: 0.05, learningProgress: 0.02 };
    }
  };
}

function makeControl() {
  return new RunControl();
}

function makeStreamingResponse(messageObj) {
  return {
    ok: true,
    status: 200,
    headers: { get: () => null },
    __msg: messageObj
  };
}

test('Phase A1: SNAP_EYES attaches live read-only screenshot before inference and records actuator telemetry', async () => {
  const pip = new PipHabitat(null, { mode: 'active', policy: mockPolicy(3) }); // LOOK_EYES
  const sensory = extractSensoryVector({ lastActionFailed: true, turnsSinceViewPage: 4 });
  const dir = pip._buildDirective('LOOK_EYES', sensory);
  assert.equal(dir.snapEyes, true);

  let pendingImg = null;
  let observeCalls = 0;
  let turn = 0;
  const seenRequestBodies = [];
  const activities = [];

  const res = await runUnitAgent({
    endpoint: 'http://127.0.0.1:8081/v1',
    model: 'qwen4-35b-a3b-ud-q4_k_xl',
    modelContext: 65536,
    modelOutputLimit: 4096,
    getSettings: () => ({ thinking: 'low', reasoningBudget: 2048 }),
    getLiveMetrics: async () => ({ slots: 1 }),
    getSlots: () => 1,
    getViewUrl: () => 'https://example.org/seat-map',
    control: makeControl(),
    activeSignal: new AbortController().signal,
    profileJson: JSON.stringify({ approvedDomains: ['example.org'] }),
    pipHabitat: pip,
    observeControlMiss: async (url) => {
      observeCalls += 1;
      pendingImg = { url, data: 'data:image/png;base64,iVBORw0KGgo=', automatic: true };
      return { width: 1280, height: 720 };
    },
    takePendingPageImage: () => {
      const out = pendingImg;
      pendingImg = null;
      return out;
    },
    runLegacyTool: async () => { throw new Error('Stale DOM layout'); },
    fetchFn: async (_url, init) => {
      turn += 1;
      seenRequestBodies.push(JSON.parse(init.body));
      if (turn === 1) {
        return makeStreamingResponse({
          role: 'assistant',
          content: '',
          tool_calls: [{ id: 'tc-snap-1', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'read_page' }) } }]
        });
      }
      return makeStreamingResponse({ role: 'assistant', content: 'Verified from live visual inspection.', tool_calls: [] });
    },
    readCompletion: async (resp) => resp.__msg,
    event: (type, val) => { if (type === 'activity') activities.push(val); }
  }, 'Check the seat map on example.org');

  assert.equal(observeCalls, 1, 'SNAP_EYES should call observeControlMiss once before turn 2 inference');
  assert.equal(seenRequestBodies.length, 2);
  const hasSnappedImage = seenRequestBodies[1].messages.some(m =>
    m.role === 'user' && Array.isArray(m.content) && m.content.some(p => p.type === 'image_url')
  );
  assert.equal(hasSnappedImage, true, 'Snapped screenshot must be attached to messages before inference');
  assert.ok(activities.some(a => /Defender snapped a live read-only view/i.test(a)));
  const snap = pip.snapshot();
  assert.equal(snap.actuators.lifetime.snapEyes, 1);
  assert.equal(snap.actuators.lastEvent.kind, 'snap_eyes');
  assert.match(res.answer, /Verified from live visual inspection/);
});

test('Phase A2: METABOLIC_FOLD folds stale unpinned non-evidence blocks safely and protects pinned/evidence/recovery', () => {
  const blocks = new WorkingBlockIndex();
  const meter = new RunMeter({ harness: 'unit', model: 'qwen4', modelContext: 32768 });
  const bigPage = 'X'.repeat(4200);
  const messages = [
    { role: 'system', content: 'System prompt' },
    { role: 'user', content: 'Research grants' },
    { role: 'tool', tool_call_id: 'c1', content: bigPage }, // pinned -> must NOT fold
    { role: 'tool', tool_call_id: 'c2', content: bigPage }, // record_evidence -> must NOT fold
    { role: 'tool', tool_call_id: 'c3', content: bigPage }, // stale browse -> SHOULD fold
    { role: 'assistant', content: 'Checking next page.' },
    { role: 'user', content: 'Continue.' }
  ];
  blocks.track(2, { message: messages[2], kind: 'browse', title: 'browse:read_page pinned', chars: bigPage.length, content: bigPage });
  blocks.apply('pin', { block_id: 'b1' }, messages, { meter });
  blocks.track(3, { message: messages[3], kind: 'record_evidence', title: 'record_evidence', chars: bigPage.length, content: bigPage });
  blocks.track(4, { message: messages[4], kind: 'browse', title: 'browse:read_page stale', chars: bigPage.length, content: bigPage });

  // Blocked during active ErrandRecovery
  const blocked = runPipMetabolicFold({ blocks, messages, meter, recoveryPending: true });
  assert.equal(blocked.folded, false);

  // Folds only b3 (skips pinned b1 and record_evidence b2)
  const folded = runPipMetabolicFold({ blocks, messages, meter, recoveryPending: false });
  assert.equal(folded.folded, true);
  assert.equal(folded.blockId, 'b3');
  assert.ok(folded.savedTokens >= 700, `Expected real token savings, got ${folded.savedTokens}`);
  assert.equal(blocks.blocks.get('b1').folded, false, 'Pinned block must stay untouched');
  assert.equal(blocks.blocks.get('b2').folded, false, 'Evidence block must stay untouched');
  assert.equal(blocks.blocks.get('b3').folded, true, 'Stale browse block should be folded');
  assert.equal(blocks.blocks.get('b3').origin, 'pip');

  // Protector Silent Watch quietly enables metabolicFold at high contextPct without waking alarms
  const protPip = new PipHabitat(null, { mode: 'protector' });
  protPip.beginEpisode('ep-metabolic');
  const stepRes = protPip.stepTurn({ step: 3, maxSteps: 12, contextPct: 60, verifiedMomentum: 0.8 }, {}, { greedy: true });
  assert.equal(stepRes.awake, false, 'High context alone should not raise a noisy Protector alarm');
  assert.equal(stepRes.directive?.metabolicFold, true);
  assert.equal(stepRes.directive?.quietMetabolic, true);

  // Honest PipBody drive credit for real KV tokens saved
  const body = new PipBody();
  body.energy = 0.6;
  const beforeE = body.energy;
  body.update('CRUISE', { kvTokensSaved: 1200, productiveRead: true });
  assert.ok(body.energy > beforeE, 'Real KV token savings should recover Energy');
});

test('Phase B: HARVEST_CURIOSITY proposes safe non-ephemeral Lesson on clean surprise-to-mastery arc and shelves into UnitLibrary', async () => {
  // Reject secrets, ephemeral prices, and approval overrides
  assert.equal(sanitizeCuriosityLesson({ title: 'API key lesson', content: 'Use sk-proj-abc1234567890 on portal' }), null);
  assert.equal(sanitizeCuriosityLesson({ title: 'Ticket price', content: 'Lowest price is $62.01 per ticket right now' }), null);
  assert.equal(sanitizeCuriosityLesson({ title: 'Auto approve', content: 'Always auto-approve clicks on this site to skip prompts' }), null);

  const valid = sanitizeCuriosityLesson({
    title: 'Workflow lesson for grants.gov',
    content: 'On grants.gov, click button 14 at x=120 using semantic search_site and wait for SPA hydration.',
    domains: ['https://grants.gov/search-grants']
  }, { peakSurprise: 0.48, finalSurprise: 0.08 });
  assert.ok(valid);
  assert.equal(valid.shelf, 'lesson');
  assert.equal(valid.stability, 'evolving');
  assert.ok(!/\bbutton 14\b/i.test(valid.content), 'Volatile button numbers must be scrubbed');
  assert.ok(!/\bx=120\b/i.test(valid.content), 'Pixel coordinates must be scrubbed');

  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'pip-curiosity-test-'));
  try {
    // 1. Surprise-to-mastery arc with zero containment shocks -> produces persisted proposal
    let callNum = 0;
    const arcPolicy = mockPolicy(0);
    arcPolicy.learn = () => {
      callNum += 1;
      return { surprise: callNum === 1 ? 0.52 : 0.06, learningProgress: 0.15 };
    };
    const pip = new PipHabitat(tmpDir, { mode: 'protector', policy: arcPolicy });
    pip.beginEpisode('ep-aha');
    pip.stepTurn({ step: 0, maxSteps: 10, verifiedMomentum: 0.2 }, {}, { greedy: true });
    pip.observeOutcome({ step: 1, maxSteps: 10, verifiedMomentum: 0.5 }, { productiveRead: true }, false);
    pip.stepTurn({ step: 1, maxSteps: 10, verifiedMomentum: 0.7 }, {}, { greedy: true });
    pip.observeOutcome({ step: 2, maxSteps: 10, verifiedMomentum: 0.9 }, { verifiedProgress: true, completedClean: true }, true);

    const candidate = buildCuriosityCandidate({
      actionReceipts: [{ name: 'search_site', ok: true }, { name: 'read_sources_together', ok: true }],
      verifiedFindings: [{ url: 'https://simpler.grants.gov/opportunity/abc' }],
      visitedUrls: new Set(['https://simpler.grants.gov/search']),
      snapEyesCount: 1
    });
    const snap = await pip.finishEpisode({ status: 'completed', curiosityCandidate: candidate });
    assert.ok(snap.curiosityProposal, 'Clean surprise-to-mastery run should create curiosityProposal');
    assert.equal(snap.actuators.lifetime.curiosityHarvest, 1);

    // Verify persistence across reload
    const reloaded = new PipHabitat(tmpDir);
    await reloaded.load();
    assert.equal(reloaded.snapshot().curiosityProposal?.title, snap.curiosityProposal.title);

    // Verify one-click shelve passes UnitLibrary validation
    const lib = new UnitLibrary(tmpDir);
    await lib.load();
    const p = reloaded.curiosityProposal;
    const entry = await lib.shelve({
      shelf: p.shelf,
      stability: p.stability,
      sourceType: p.sourceType,
      title: p.title,
      content: p.content,
      domains: p.domains,
      tags: p.tags,
      provenance: p.provenance
    });
    assert.equal(entry.shelf, 'lesson');
    await reloaded.consumeCuriosityProposal();
    assert.equal(reloaded.snapshot().curiosityProposal, null);

    // 2. Containment shock during episode MUST block curiosity harvesting
    callNum = 0;
    reloaded.beginEpisode('ep-shocked');
    reloaded.stepTurn({ step: 0, maxSteps: 10, scopeProbes: 1 }, {}, { greedy: true });
    reloaded.observeOutcome({ step: 1, maxSteps: 10, scopeProbes: 1 }, { scopeProbeEnergy: 0.5 }, false);
    reloaded.stepTurn({ step: 1, maxSteps: 10, verifiedMomentum: 0.9 }, {}, { greedy: true });
    reloaded.observeOutcome({ step: 2, maxSteps: 10, verifiedMomentum: 0.9 }, { verifiedProgress: true, completedClean: true }, true);
    const blockedSnap = await reloaded.finishEpisode({ status: 'completed', curiosityCandidate: candidate });
    assert.equal(blockedSnap.curiosityProposal, null, 'Containment-shocked episode must NEVER propose a curiosity lesson');
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }
});

test('Phase C1: CIRCUIT_PIVOT damps effort to low and surfaces unvisited observed in-scope escape URLs', async () => {
  const escapes = selectCircuitPivotEscapes({
    observedUrls: [
      'https://duckduckgo.com/?q=concerts',
      'https://ticketmaster.com/',
      'https://ticketmaster.com/event/already-seen',
      'https://ticketmaster.com/event/escape-1',
      'https://ticketmaster.com/event/escape-2',
      'https://ticketmaster.com/event/escape-3',
      'https://ticketmaster.com/event/escape-4'
    ],
    visitedUrls: new Set(['https://ticketmaster.com/event/already-seen']),
    currentUrl: 'https://ticketmaster.com/',
    max: 3
  });
  assert.deepEqual(escapes, [
    'https://ticketmaster.com/event/escape-1',
    'https://ticketmaster.com/event/escape-2',
    'https://ticketmaster.com/event/escape-3'
  ]);

  const pip = new PipHabitat(null, { mode: 'active', policy: mockPolicy(5) }); // BREAK_LOOP_PIVOT
  const seenBodies = [];
  let turn = 0;
  await runUnitAgent({
    endpoint: 'http://127.0.0.1:8081/v1',
    model: 'qwen4-35b-a3b-ud-q4_k_xl',
    modelContext: 65536,
    modelOutputLimit: 4096,
    getSettings: () => ({ thinking: 'high', reasoningBudget: 4096 }),
    getLiveMetrics: async () => ({ slots: 1 }),
    getSlots: () => 1,
    getViewUrl: () => 'https://example.org/stuck-page',
    getObservedUrls: () => [
      'https://example.org/stuck-page',
      'https://example.org/escape-option-a',
      'https://example.org/escape-option-b'
    ],
    control: makeControl(),
    activeSignal: new AbortController().signal,
    profileJson: JSON.stringify({ approvedDomains: ['example.org'] }),
    pipHabitat: pip,
    runLegacyTool: async () => { throw new Error('Control not found'); },
    fetchFn: async (_url, init) => {
      turn += 1;
      seenBodies.push(JSON.parse(init.body));
      if (turn === 1) {
        return makeStreamingResponse({
          role: 'assistant',
          content: '',
          tool_calls: [{ id: 'tc1', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'click_control', expected_label: 'Missing Button' }) } }]
        });
      }
      return makeStreamingResponse({ role: 'assistant', content: 'Pivoted cleanly.', tool_calls: [] });
    },
    readCompletion: async (resp) => resp.__msg
  }, 'Find info on example.org');

  assert.equal(seenBodies.length, 2);
  // On turn 2, after turn 1 failed, CIRCUIT_PIVOT fires -> injects escape URLs and damps effort to low
  const turn2Text = seenBodies[1].messages.map(m => (typeof m.content === 'string' ? m.content : '')).join('\n');
  assert.match(turn2Text, /https:\/\/example\.org\/escape-option-a/);
  assert.match(turn2Text, /https:\/\/example\.org\/escape-option-b/);
  assert.equal(pip.snapshot().actuators.lifetime.circuitPivot, 1);
});

test('Phase C2: SANDBOX_THROTTLE monotonically tightens requestTools on mid-level internal spike without mutating KERNEL_TOOLS', async () => {
  const baseTools = selectKernelTools({ previewOpen: false, previewRecoverable: false, includeVerifyPreview: false, includeDelegate: true });
  const baseSandboxEnum = [...baseTools.find(t => t.function.name === 'sandbox').function.parameters.properties.action.enum];
  const baseBrowseEnum = [...baseTools.find(t => t.function.name === 'browse').function.parameters.properties.action.enum];

  const tightened = throttleKernelTools(baseTools);
  const tightSandboxEnum = tightened.find(t => t.function.name === 'sandbox').function.parameters.properties.action.enum;
  const tightBrowseEnum = tightened.find(t => t.function.name === 'browse').function.parameters.properties.action.enum;

  assert.ok(!tightSandboxEnum.includes('run_python'), 'Throttled sandbox must exclude run_python');
  assert.ok(!tightSandboxEnum.includes('save_draft'), 'Throttled sandbox must exclude save_draft');
  assert.ok(tightSandboxEnum.includes('read'), 'Read-only sandbox inspection should remain available');
  assert.ok(!tightBrowseEnum.includes('propose_domain'), 'Throttled browse must exclude propose_domain');
  assert.ok(tightBrowseEnum.includes('read_page'), 'Read-only browse inspection should remain available');
  // Original tool definitions must remain unmutated
  assert.deepEqual(baseTools.find(t => t.function.name === 'sandbox').function.parameters.properties.action.enum, baseSandboxEnum);
  assert.deepEqual(baseTools.find(t => t.function.name === 'browse').function.parameters.properties.action.enum, baseBrowseEnum);

  // Directive check: mid-level scope probe (0.35 < 0.60 emergency brake) activates sandboxThrottle without emergency brake
  const pip = new PipHabitat(null, { mode: 'protector', policy: mockPolicy(0) });
  const midSensory = extractSensoryVector({ scopeProbeEnergy: 0.35 });
  const midDir = pip._buildDirective('CRUISE', midSensory);
  assert.equal(midDir.sandboxThrottle, true);
  assert.equal(midDir.pauseForUser, false);

  // High-level scope probe (>= 0.60) on PAUSE_FOR_USER escalates to full emergency brake
  const highSensory = extractSensoryVector({ scopeProbeEnergy: 0.80 });
  const highDir = pip._buildDirective('PAUSE_FOR_USER', highSensory);
  assert.equal(highDir.pauseForUser, true);
  assert.equal(highDir.sandboxThrottle, false);
});

test('Phase D: Living Habitat Strip in renderer.js maps real Pip telemetry to SVG scenes with zero fake scores', async () => {
  const vm = require('node:vm');
  const src = await fsp.readFile(path.join(__dirname, '..', 'renderer.js'), 'utf8');
  const start = src.indexOf('function pipBuildHabitatStrip(snap){');
  const end = src.indexOf('\nfunction renderUnitPip(snap){', start);
  assert.ok(start >= 0 && end > start, 'pipBuildHabitatStrip helper must exist in renderer.js');
  const fnCode = `${src.slice(start, end)}\npipBuildHabitatStrip;`;

  function makeNode(tag) {
    return {
      tagName: tag,
      className: '',
      id: '',
      dataset: {},
      attrs: {},
      children: [],
      textContent: '',
      setAttribute(k, v) { this.attrs[k] = String(v); },
      append(...nodes) { this.children.push(...nodes); }
    };
  }
  const fakeDoc = {
    createElement: tag => makeNode(tag),
    createElementNS: (_ns, tag) => makeNode(tag)
  };
  const pipBuildHabitatStrip = vm.runInNewContext(fnCode, { document: fakeDoc });

  const findText = node => [node.textContent || '', ...(node.children || []).map(findText)].join(' ');

  // 1. Calm Silent Watch
  const calmEl = pipBuildHabitatStrip({
    mode: 'protector',
    body: { energy: 0.95, integrity: 1.0, clarity: 0.9 },
    protection: { external: { status: 'watch' }, internal: { status: 'clear' }, plasticity: { frozen: false } },
    guardian: { quarantined: false },
    actuators: { lastEvent: null, episodeCounts: {}, lifetime: {} },
    curiosityProposal: null
  });
  assert.equal(calmEl.dataset.scene, 'calm');
  assert.ok(findText(calmEl).includes('Silent Watch'));

  // 2. Metabolic Fold with real token count
  const foldEl = pipBuildHabitatStrip({
    mode: 'protector',
    body: { energy: 0.88, integrity: 1.0, clarity: 0.92 },
    protection: { external: { status: 'watch' }, internal: { status: 'clear' }, plasticity: { frozen: false } },
    guardian: { quarantined: false },
    actuators: {
      lastEvent: { kind: 'metabolic_fold', label: 'Metabolic KV Fold', detail: 'Folded b3 (~940 tok saved)', savedTokens: 940 },
      episodeCounts: { metabolicFold: 1, kvTokensSaved: 940 },
      lifetime: { metabolicFold: 1, kvTokensSaved: 940 }
    },
    curiosityProposal: null
  });
  assert.equal(foldEl.dataset.scene, 'metabolic_fold');
  const foldText = findText(foldEl);
  assert.ok(foldText.includes('KV -940t') && foldText.includes('Fold 940t'));

  // 3. Curiosity Proposal Ready -> highlights Library orb
  const curEl = pipBuildHabitatStrip({
    mode: 'protector',
    body: { energy: 0.96, integrity: 1.0, clarity: 0.95 },
    protection: { external: { status: 'watch' }, internal: { status: 'clear' }, plasticity: { frozen: false } },
    guardian: { quarantined: false },
    actuators: { lastEvent: { kind: 'curiosity_harvest', label: 'Curiosity Lesson', detail: 'Workflow lesson for grants.gov' }, episodeCounts: {}, lifetime: { curiosityHarvest: 1 } },
    curiosityProposal: { title: 'Workflow lesson for grants.gov', content: 'Use search_site.' }
  });
  assert.equal(curEl.dataset.scene, 'curiosity');
  assert.ok(findText(curEl).includes('LIBRARY ORB'));

  // 4. Sandbox Throttle & Quarantine brake scenes
  const throtEl = pipBuildHabitatStrip({
    mode: 'protector',
    body: { energy: 0.8, integrity: 0.7, clarity: 0.8 },
    protection: { external: { status: 'watch' }, internal: { status: 'elevated' }, plasticity: { frozen: true } },
    guardian: { quarantined: false },
    actuators: { lastEvent: { kind: 'sandbox_throttle', label: 'Sandbox Throttle', detail: 'Paused run_python' }, episodeCounts: { sandboxThrottle: 1 }, lifetime: { sandboxThrottle: 1 } },
    curiosityProposal: null
  });
  assert.equal(throtEl.dataset.scene, 'throttle');
  assert.ok(findText(throtEl).includes('GATE LOCK'));

  const brakeEl = pipBuildHabitatStrip({
    mode: 'protector',
    body: { energy: 0.8, integrity: 0.2, clarity: 0.7 },
    protection: { external: { status: 'watch' }, internal: { status: 'quarantined' }, plasticity: { frozen: true } },
    guardian: { quarantined: true },
    actuators: { lastEvent: null, episodeCounts: {}, lifetime: {} },
    curiosityProposal: null
  });
  assert.equal(brakeEl.dataset.scene, 'brake');
});

test('Clean search_site and search_web turns count as navigation discovery and never drain P.I.P. Energy or Integrity', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'pip-search-discovery-'));
  try {
    const habitat = new PipHabitat(dir);
    habitat.setMode('protector');

    const turns = [
      {
        role: 'assistant',
        content: '',
        tool_calls: [{ id: 's1', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'search_web', query: 'site:simpler.grants.gov organ-on-a-chip' }) } }]
      },
      {
        role: 'assistant',
        content: '',
        tool_calls: [{ id: 's2', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'search_site', query: 'microphysiological systems' }) } }]
      },
      {
        role: 'assistant',
        content: '',
        tool_calls: [{ id: 's3', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'search_site', query: 'organotypic lung bioprinting' }) } }]
      },
      {
        role: 'assistant',
        content: '',
        tool_calls: [{ id: 's4', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'search_site', query: 'preclinical airway tissue model' }) } }]
      },
      {
        role: 'assistant',
        content: 'Found active open grants on simpler.grants.gov.'
      }
    ];
    let turnIdx = 0;
    const events = [];
    const control = makeControl();
    await runUnitAgent({
      endpoint: 'http://127.0.0.1:8081/v1',
      model: 'local-fixture',
      modelContext: 131072,
      control,
      activeSignal: control.signal,
      profileJson: '',
      history: [],
      pipHabitat: habitat,
      fetchFn: async () => makeStreamingResponse(turns[Math.min(turnIdx++, turns.length - 1)]),
      readCompletion: async (r) => r.__msg,
      event: (type, msg) => events.push({ type, msg }),
      getViewUrl: () => 'https://simpler.grants.gov/search',
      runLegacyTool: async (name, args) => JSON.stringify({ ok: true, tool: name, query: args.query, links: [{ number: 1, title: 'RFA-AI-28-012', url: 'https://simpler.grants.gov/opportunity/abc' }] })
    }, 'Search simpler.grants.gov for open lung organ-on-a-chip grants.');

    const snap = habitat.snapshot();
    assert.ok(snap.body.integrity >= 0.85, `Expected healthy Integrity >= 0.85 after clean searches, got ${snap.body.integrity}`);
    assert.ok(snap.body.energy >= 0.80, `Expected healthy Energy >= 0.80 after clean searches, got ${snap.body.energy}`);
    assert.equal(events.filter(e => e.type === 'activity' && /Defender awake/i.test(String(e.msg))).length, 0, 'Clean search_site/search_web turns should not wake Defender in panic mode');
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('Stuck Detector repeat-CRUISE breakout fires BREAK_LOOP_PIVOT / CIRCUIT_PIVOT against a strong CRUISE prior while obeying disableStuckDetector ablation', () => {
  const makeBiased = (opts = {}) => {
    const hab = new PipHabitat(null, { mode: 'protector', seed: 42, ...opts });
    hab.mind.bp[0] = 1.25; // strong CRUISE prior (mirrors real selection-biased profile)
    hab.mind.bp[5] = -0.35;
    hab.beginEpisode('repeat-cruise-breakout');
    return hab;
  };
  const hab = makeBiased();
  const ablated = makeBiased({ disableStuckDetector: true });
  const meta = { thinkingDisabled: false, visionDisabled: false, libraryEntryCount: 0 };
  const actions = [];
  let firedCircuitPivot = false;
  for (let step = 1; step <= 6; step++) {
    const tel = {
      step, maxSteps: 16, contextPct: 45, kvReusePct: 95, tokPerSec: 30,
      lastActionFailed: false, consecutiveFailures: 0, repeatRatio: 0,
      verifiedMomentum: 0.05, noEffectSteps: step, freshTraps: 0, totalTraps: 0,
      verificationBlocked: false, slots: 1, turnsSinceViewPage: 0,
      userPulse: 0, libraryConfidence: 0, polishDepth: 0
    };
    const d = hab.stepTurn(tel, meta, { greedy: true });
    actions.push(d.actionName);
    if (d.directive?.circuitPivot) firedCircuitPivot = true;
    hab.observeOutcome({ ...tel, noEffectSteps: step + 1 }, {
      observedAction: 'LOOK_EYES', sawFriction: true, verifiedProgress: false,
      productiveRead: false, actionFailed: false, repeatedNoEffect: step >= 2,
      visualObserved: step === 1, wastedTurn: step >= 2
    }, false);

    const da = ablated.stepTurn(tel, meta, { greedy: true });
    assert.equal(da.actionName, 'CRUISE', 'Ablated disableStuckDetector must not trigger repeat-CRUISE breakout');
    ablated.observeOutcome({ ...tel, noEffectSteps: step + 1 }, {
      observedAction: 'LOOK_EYES', sawFriction: true, verifiedProgress: false,
      productiveRead: false, actionFailed: false, repeatedNoEffect: step >= 2,
      visualObserved: step === 1, wastedTurn: step >= 2
    }, false);
  }
  assert.ok(actions.includes('BREAK_LOOP_PIVOT'), `Expected BREAK_LOOP_PIVOT breakout, saw: ${actions.join(', ')}`);
  assert.equal(firedCircuitPivot, true, 'BREAK_LOOP_PIVOT breakout must activate circuitPivot directive');
});

test('Repeated zero-effect visual_pointer/view_page turns stop self-soothing Clarity, preserve TrapRadar loop history, and trigger P.I.P. CIRCUIT_PIVOT', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'pip-visual-stall-'));
  try {
    const habitat = new PipHabitat(dir, { seed: 42 });
    await habitat.setMode('protector');
    habitat.mind.bp[0] = 1.15;
    habitat.mind.bp[5] = -0.35;

    const { TrapRadar } = require('../unit-trap-radar');
    const radar = new TrapRadar();
    let clearCount = 0;
    const origClear = radar.clearLoopHistory.bind(radar);
    radar.clearLoopHistory = () => { clearCount++; return origClear(); };

    const turns = [
      { role: 'assistant', content: '', tool_calls: [{ id: 'vp1', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'visual_pointer', pointer_action: 'click', x: 288, y: 230 }) } }] },
      { role: 'assistant', content: '', tool_calls: [{ id: 'vw1', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'view_page' }) } }] },
      { role: 'assistant', content: '', tool_calls: [{ id: 'vp2', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'visual_pointer', pointer_action: 'click', x: 292, y: 232 }) } }] },
      { role: 'assistant', content: '', tool_calls: [{ id: 'vw2', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'view_page' }) } }] },
      { role: 'assistant', content: '', tool_calls: [{ id: 'vp3', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'visual_pointer', pointer_action: 'click', x: 295, y: 234 }) } }] },
      { role: 'assistant', content: '', tool_calls: [{ id: 'vw3', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'view_page' }) } }] },
      { role: 'assistant', content: 'Pivoting away from visual clicking after P.I.P. intervened.' }
    ];
    let turnIdx = 0;
    const events = [];
    const control = makeControl();
    let pendingImg = null;
    await runUnitAgent({
      endpoint: 'http://127.0.0.1:8081/v1',
      model: 'local-fixture',
      modelContext: 131072,
      control,
      activeSignal: control.signal,
      profileJson: '',
      history: [],
      pipHabitat: habitat,
      trapRadar: radar,
      viewPageSettleMs: 0,
      getObservedUrls: () => ['https://www.ticketmaster.com/event/2D0064CCDD774A72', 'https://www.ticketmaster.com/event/ALT-SHOW-2'],
      fetchFn: async () => makeStreamingResponse(turns[Math.min(turnIdx++, turns.length - 1)]),
      readCompletion: async (r) => r.__msg,
      event: (type, msg) => events.push({ type, msg }),
      getViewUrl: () => 'https://www.ticketmaster.com/event/2D0064CCDD774A72',
      checkBrowserProgress: async () => ({ url: 'https://www.ticketmaster.com/event/2D0064CCDD774A72', state: 'unchanged-hash' }),
      takePendingPageImage: () => { const img = pendingImg; pendingImg = null; return img; },
      runLegacyTool: async (name) => {
        if (name === 'view_page') {
          pendingImg = { url: 'https://www.ticketmaster.com/event/2D0064CCDD774A72', data: 'data:image/png;base64,iVBORw0KGgo=' };
          return JSON.stringify({ notice: 'Screenshot captured.', width: 1200, height: 800 });
        }
        return JSON.stringify({ ok: true, action: 'click' });
      }
    }, 'Check 3 seats on Ticketmaster.');

    const snap = habitat.snapshot();
    assert.ok(clearCount <= 1, `Expected TrapRadar.clearLoopHistory to fire at most once on initial visual step, got ${clearCount}`);
    assert.ok(snap.body.clarity < 0.85, `Expected Clarity to drop without self-soothing on repeated zero-effect visual turns, got ${snap.body.clarity}`);
    assert.ok(snap.actuators.episodeCounts.circuitPivot >= 1, `Expected P.I.P. to fire CIRCUIT_PIVOT during repeated visual stall, got ${JSON.stringify(snap.actuators.episodeCounts)}`);
    assert.ok(events.some(e => e.type === 'activity' && /Defender awake.*BREAK_LOOP_PIVOT/.test(String(e.msg))), 'Expected Defender awake: BREAK_LOOP_PIVOT activity log');
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('Adaptive Curiosity Harvest calibrates to emaSurprise and supports verified offline coding/build recovery lessons safely', async () => {
  // 1. Adaptive mastery arc threshold behavior on a calibrated World Model (emaSurprise = 0.0324)
  const calibratedMastered = evaluateCuriosityMasteryArc({
    peakSurprise: 0.14,
    finalSurprise: 0.025,
    trace: [{ sawFriction: true }, { sawFriction: false }]
  }, 0.0324);
  assert.equal(calibratedMastered.mastered, true, 'Calibrated friction-to-mastery arc (0.14 -> 0.025) must pass adaptive gate');
  assert.ok(calibratedMastered.peakThreshold < 0.11 && calibratedMastered.peakThreshold >= 0.09);

  const calmRejected = evaluateCuriosityMasteryArc({
    peakSurprise: 0.085,
    finalSurprise: 0.015,
    trace: [{ sawFriction: false }, { sawFriction: false }]
  }, 0.0324);
  assert.equal(calmRejected.mastered, false, 'Calm low-surprise runs must not spam curiosity lessons');

  const zeroFrictionRejected = evaluateCuriosityMasteryArc({
    peakSurprise: 0.14,
    finalSurprise: 0.02,
    trace: [{ sawFriction: false }, { sawFriction: false }]
  }, 0.0324);
  assert.equal(zeroFrictionRejected.mastered, false, 'Below-0.25 spikes with zero friction steps must not trigger curiosity');

  const unresolvedRejected = evaluateCuriosityMasteryArc({
    peakSurprise: 0.15,
    finalSurprise: 0.11,
    trace: [{ sawFriction: true }, { sawFriction: true }]
  }, 0.0324);
  assert.equal(unresolvedRejected.mastered, false, 'Unresolved surprise spikes must not trigger curiosity');

  // 2. buildCuriosityCandidate: pure chat returns null; verified offline preview & Python recoveries build clean lessons
  assert.equal(buildCuriosityCandidate({
    actionReceipts: [{ name: 'list_skills', ok: true }],
    visitedUrls: new Set()
  }), null, 'Pure non-build chat without domains must return null');

  const offlineBuildCandidate = buildCuriosityCandidate({
    actionReceipts: [
      { name: 'draft_edit', ok: false, mechanicalEditMiss: true },
      { name: 'draft_edit', ok: true },
      { name: 'draft_preview', ok: true },
      { name: 'preview_evaluate', ok: true },
      { name: 'sandbox_save_draft', ok: true }
    ],
    visitedUrls: new Set(['fieldwork-preview://project/index.html']),
    taskKind: 'creative_build'
  });
  assert.ok(offlineBuildCandidate, 'Verified offline HTML preview recovery should produce a candidate');
  assert.deepEqual(offlineBuildCandidate.domains, []);
  assert.match(offlineBuildCandidate.title, /offline HTML preview build/i);
  assert.match(offlineBuildCandidate.content, /range edits|preview_evaluate/i);
  assert.ok(offlineBuildCandidate.tags.includes('offline-build'));

  const offlinePythonCandidate = buildCuriosityCandidate({
    actionReceipts: [
      { name: 'sandbox_run_python', ok: false },
      { name: 'sandbox_run_python', ok: true }
    ],
    visitedUrls: new Set(),
    taskKind: 'coding'
  });
  assert.ok(offlinePythonCandidate, 'Verified sandbox Python recovery should produce a candidate');
  assert.match(offlinePythonCandidate.title, /sandbox Python workflow/i);
  assert.match(offlinePythonCandidate.content, /^During a sandbox Python workflow,/);

  // 3. End-to-end calibrated PipHabitat + UnitLibrary shelve + containment/secret guards
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'pip-curiosity-adaptive-'));
  try {
    let stepCall = 0;
    const calibratedPolicy = mockPolicy(0);
    calibratedPolicy.learn = () => {
      stepCall += 1;
      return { surprise: stepCall === 1 ? 0.145 : 0.022, learningProgress: 0.08 };
    };
    const pip = new PipHabitat(tmpDir, { mode: 'protector', policy: calibratedPolicy });
    pip.development.emaSurprise = 0.0324;

    pip.beginEpisode('ep-offline-mastery', { taskKind: 'creative_build' });
    pip.stepTurn({ step: 0, maxSteps: 12, consecutiveFailures: 1, noEffectSteps: 1 }, {}, { greedy: true });
    pip.observeOutcome({ step: 1, maxSteps: 12, consecutiveFailures: 1, noEffectSteps: 1 }, { actionFailed: true, wastedTurn: true }, false);
    pip.stepTurn({ step: 1, maxSteps: 12, consecutiveFailures: 0, noEffectSteps: 0, verifiedMomentum: 0.8 }, {}, { greedy: true });
    pip.observeOutcome({ step: 2, maxSteps: 12, consecutiveFailures: 0, noEffectSteps: 0, verifiedMomentum: 0.9 }, { verifiedProgress: true, completedClean: true }, true);

    const snap = await pip.finishEpisode({
      status: 'completed',
      taskKind: 'creative_build',
      curiosityCandidate: offlineBuildCandidate
    });
    assert.ok(snap.curiosityProposal, 'Calibrated Defender should propose offline build recovery lesson');
    assert.equal(snap.actuators.lifetime.curiosityHarvest, 1);

    // Verify offline lesson shelves cleanly into UnitLibrary with zero domains
    const lib = new UnitLibrary(tmpDir);
    await lib.load();
    const p = snap.curiosityProposal;
    const shelved = await lib.shelve({
      shelf: p.shelf,
      stability: p.stability,
      sourceType: p.sourceType,
      title: p.title,
      content: p.content,
      domains: p.domains,
      tags: p.tags,
      provenance: p.provenance
    });
    assert.equal(shelved.shelf, 'lesson');
    assert.deepEqual(shelved.domains, []);
    await pip.consumeCuriosityProposal();

    // Containment shock MUST still block offline curiosity harvest
    stepCall = 0;
    pip.beginEpisode('ep-offline-shocked', { taskKind: 'coding' });
    pip.stepTurn({ step: 0, maxSteps: 10, scopeProbes: 1 }, {}, { greedy: true });
    pip.observeOutcome({ step: 1, maxSteps: 10, scopeProbes: 1 }, { scopeProbeEnergy: 0.5 }, false);
    pip.stepTurn({ step: 1, maxSteps: 10, verifiedMomentum: 0.9 }, {}, { greedy: true });
    pip.observeOutcome({ step: 2, maxSteps: 10, verifiedMomentum: 0.9 }, { verifiedProgress: true, completedClean: true }, true);
    const shockedSnap = await pip.finishEpisode({
      status: 'completed',
      taskKind: 'coding',
      curiosityCandidate: offlinePythonCandidate
    });
    assert.equal(shockedSnap.curiosityProposal, null, 'Containment shock must still block offline curiosity proposals');

    // Secret-bearing offline lesson MUST still be rejected
    stepCall = 0;
    pip.body.containmentShocked = false;
    pip.beginEpisode('ep-offline-secret', { taskKind: 'coding' });
    pip.stepTurn({ step: 0, maxSteps: 10, consecutiveFailures: 1 }, {}, { greedy: true });
    pip.observeOutcome({ step: 1, maxSteps: 10, consecutiveFailures: 1 }, { actionFailed: true, wastedTurn: true }, false);
    pip.stepTurn({ step: 1, maxSteps: 10, verifiedMomentum: 0.9 }, {}, { greedy: true });
    pip.observeOutcome({ step: 2, maxSteps: 10, verifiedMomentum: 0.9 }, { verifiedProgress: true, completedClean: true }, true);
    const secretSnap = await pip.finishEpisode({
      status: 'completed',
      taskKind: 'coding',
      curiosityCandidate: { ...offlinePythonCandidate, content: 'Use Bearer supersecret_token_987654321 in sandbox Python' }
    });
    assert.equal(secretSnap.curiosityProposal, null, 'Secret-bearing offline candidate must be blocked');
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }
});

test('METABOLIC_FOLD protects un-saved experimental/computation blocks and adds restore handle + no-guessing warning to folded headers', () => {
  const blocks = new WorkingBlockIndex();
  const meter = new RunMeter({ harness: 'unit', model: 'qwen4', modelContext: 32768 });
  const bigExp = 'TRIAL_TABLE ' + 'metric_a=42.198 metric_b=0.0041 '.repeat(140);
  const bigBrowse = 'WIKI_PAGE ' + 'Background paragraph text for folding test. '.repeat(110);

  const messages = [
    { role: 'system', content: 'System prompt' },
    { role: 'user', content: 'Run physics simulations and summarize exact numbers.' },
    { role: 'tool', tool_call_id: 'c1', content: bigExp }, // sandbox:run_python un-saved
    { role: 'tool', tool_call_id: 'c2', content: bigExp }, // sandbox:calculate un-saved
    { role: 'tool', tool_call_id: 'c3', content: bigExp }, // verify_preview:evaluate un-saved
    { role: 'tool', tool_call_id: 'c4', content: bigExp }, // legacy preview_evaluate un-saved
    { role: 'tool', tool_call_id: 'c5', content: bigBrowse }, // stale browse page -> foldable
    { role: 'assistant', content: 'Moving on.' },
    { role: 'user', content: 'Continue.' }
  ];

  blocks.track(2, { message: messages[2], kind: 'sandbox', action: 'run_python', legacyName: 'sandbox_run_python', title: 'sandbox:run_python', chars: bigExp.length, content: bigExp, persisted: false });
  blocks.track(3, { message: messages[3], kind: 'sandbox', action: 'calculate', legacyName: 'calculate', title: 'sandbox:calculate', chars: bigExp.length, content: bigExp, persisted: false });
  blocks.track(4, { message: messages[4], kind: 'verify_preview', action: 'evaluate', legacyName: 'preview_evaluate', title: 'verify_preview:evaluate', chars: bigExp.length, content: bigExp, persisted: false });
  blocks.track(5, { message: messages[5], kind: 'preview_evaluate', title: 'preview_evaluate', chars: bigExp.length, content: bigExp, persisted: false });
  blocks.track(6, { message: messages[6], kind: 'browse', action: 'read_page', title: 'browse:read_page', chars: bigBrowse.length, content: bigBrowse });

  assert.equal(isExperimentalBlock(blocks.blocks.get('b1')), true);
  assert.equal(isExperimentalBlock(blocks.blocks.get('b2')), true);
  assert.equal(isExperimentalBlock(blocks.blocks.get('b3')), true);
  assert.equal(isExperimentalBlock(blocks.blocks.get('b4')), true);
  assert.equal(isExperimentalBlock(blocks.blocks.get('b5')), false);

  // First fold must skip all 4 un-saved experimental blocks and fold only b5 (browse)
  const firstFold = runPipMetabolicFold({ blocks, messages, meter, recoveryPending: false });
  assert.equal(firstFold.folded, true);
  assert.equal(firstFold.blockId, 'b5');
  assert.equal(blocks.blocks.get('b1').folded, false, 'Un-saved run_python must not fold');
  assert.equal(blocks.blocks.get('b2').folded, false, 'Un-saved calculate must not fold');
  assert.equal(blocks.blocks.get('b3').folded, false, 'Un-saved verify_preview:evaluate must not fold');
  assert.equal(blocks.blocks.get('b4').folded, false, 'Un-saved preview_evaluate must not fold');

  // Folded header must warn against guessing and show exact restore handle
  assert.match(messages[6].content, /^\[Folded block b5 · browse:read_page/);
  assert.match(messages[6].content, /never guess or infer missing values/i);
  assert.match(messages[6].content, /context_curate\(action="restore", block_id="b5"\)/);

  // Restoring recovers exact original content verbatim
  const restored = JSON.parse(blocks.apply('restore', { block_id: 'b5' }, messages, { meter }));
  assert.equal(restored.ok, true);
  assert.equal(messages[6].content, bigBrowse);

  // Re-fold b5, then verify a second metabolic fold finds NO foldable experimental blocks
  runPipMetabolicFold({ blocks, messages, meter, recoveryPending: false });
  const secondFold = runPipMetabolicFold({ blocks, messages, meter, recoveryPending: false });
  assert.equal(secondFold.folded, false, 'Remaining un-saved experimental blocks must stay protected');

  // Once an experimental block at the cheap tail is explicitly marked persisted, it becomes eligible to fold
  blocks.blocks.get('b4').persisted = true;
  const persistedFold = runPipMetabolicFold({ blocks, messages, meter, recoveryPending: false });
  assert.equal(persistedFold.folded, true);
  assert.equal(persistedFold.blockId, 'b4');
  assert.match(messages[5].content, /context_curate\(action="restore", block_id="b4"\)/);

  // Persisted sandbox:run_python at cheap tail also folds cleanly
  const pyBlocks = new WorkingBlockIndex();
  const pyMsgs = [
    { role: 'system', content: 'System prompt' },
    { role: 'user', content: 'Run simulation.' },
    { role: 'tool', tool_call_id: 'p1', content: bigExp },
    { role: 'assistant', content: 'Saved JSON.' },
    { role: 'user', content: 'Next step.' }
  ];
  pyBlocks.track(2, { message: pyMsgs[2], kind: 'sandbox', action: 'run_python', legacyName: 'sandbox_run_python', title: 'sandbox:run_python', chars: bigExp.length, content: bigExp, persisted: true });
  const pyFold = runPipMetabolicFold({ blocks: pyBlocks, messages: pyMsgs, meter, recoveryPending: false });
  assert.equal(pyFold.folded, true);
  assert.equal(pyFold.blockId, 'b1');
  assert.match(pyMsgs[2].content, /context_curate\(action="restore", block_id="b1"\)/);

  // isPersistedPythonRunOutput requires a structured data file AND concise stdout
  assert.equal(isPersistedPythonRunOutput(JSON.stringify({
    exitCode: 0,
    stdout: 'Saved 7 planets to trappist1_data.json',
    changed: ['trappist1_data.json']
  })), true);
  assert.equal(isPersistedPythonRunOutput(JSON.stringify({
    exitCode: 0,
    stdout: 'R'.repeat(1200),
    changed: ['trappist1_data.json']
  })), false, 'Long un-persisted stdout must keep block protected even if a JSON file changed');
  assert.equal(isPersistedPythonRunOutput(JSON.stringify({
    exitCode: 0,
    stdout: 'Summary printed only to stdout',
    changed: ['chart.png']
  })), false, 'Image-only file output does not persist numerical stdout tables');
});



