'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { ChatStore } = require('../chat-store');
const sandboxWorkspace = require('../sandbox-workspace');
const { inlineVendorAssets } = require('../preview');
const { buildExportBundle } = require('../project-export');
const {
  mergeProjectKnowledge,
  normalizeApproachSignature
} = require('../project-knowledge');
const { mapKernelCall, KERNEL_TOOLS } = require('../unit-kernel-tools');
const { shouldCueSpecialists, buildSpecialistRecruitmentCue } = require('../unit-specialists');
const { UnitAdapter } = require('../unit-adapter');
const { PipHabitat } = require('../unit-pip-habitat');
const { RunControl } = require('../run-control');
const { runUnitAgent } = require('../unit-loop');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-traps-'));
}

function makeCompletionMock(turns, onCall = null) {
  let idx = 0;
  return async (resp, _signal, _onDelta) => {
    if (onCall) onCall(resp, idx);
    const turn = turns[Math.min(idx++, turns.length - 1)];
    const tool_calls = (turn.toolCalls || []).map((tc, i) => ({
      id: tc.id || `call_${idx}_${i}`,
      type: 'function',
      function: {
        name: tc.name,
        arguments: typeof tc.arguments === 'string' ? tc.arguments : JSON.stringify(tc.arguments || {})
      }
    }));
    return {
      content: turn.content || '',
      ...(tool_calls.length ? { tool_calls } : {}),
      reasoning: turn.reasoning || '',
      finishReason: tool_calls.length ? 'tool_calls' : 'stop',
      usage: { prompt_tokens: 400, completion_tokens: 60 }
    };
  };
}

// ── Trap 1: save_draft draft_name + sandbox delete ───────────────────────────

test('Trap 1: kernel sandbox maps save_draft draft_name/name and delete path', () => {
  const mappedSave = mapKernelCall('sandbox', {
    action: 'save_draft',
    path: 'updated-sim.html',
    draft_name: 'simulation.html',
    version: 3
  });
  assert.equal(mappedSave.kind, 'legacy');
  assert.equal(mappedSave.toolName, 'sandbox_save_draft');
  assert.equal(mappedSave.toolArgs.path, 'updated-sim.html');
  assert.equal(mappedSave.toolArgs.draft_name, 'simulation.html');
  assert.equal(mappedSave.toolArgs.version, 3);

  const mappedAlias = mapKernelCall('sandbox', {
    action: 'save_draft',
    path: 'copy.html',
    name: 'stashed.html',
    version: 2
  });
  assert.equal(mappedAlias.kind, 'legacy');
  assert.equal(mappedAlias.toolName, 'sandbox_save_draft');
  assert.equal(mappedAlias.toolArgs.draft_name, 'stashed.html');

  const mappedDel = mapKernelCall('sandbox', {
    action: 'delete',
    path: 'old-chart.png'
  });
  assert.equal(mappedDel.kind, 'legacy');
  assert.equal(mappedDel.toolName, 'sandbox_delete');
  assert.equal(mappedDel.toolArgs.path, 'old-chart.png');

  const sandboxTool = KERNEL_TOOLS.find(t => t.function.name === 'sandbox');
  assert.ok(sandboxTool.function.parameters.properties.action.enum.includes('delete'));
  assert.ok(sandboxTool.function.parameters.properties.draft_name);
});

test('Trap 1: ChatStore commits a stashed draft under a new filename and deletes chat-sandbox files safely', async () => {
  const dir = makeTempDir();
  try {
    const store = new ChatStore(dir);
    await store.load();
    const chat = await store.create();

    // Start first draft (simulation.html) and edit to version 1
    await store.startNewDraft(chat.id, 'simulation.html', '<html>v0</html>');
    await store.updateDraft(chat.id, [{ find: 'v0', replace: 'v1-sim' }], 0, 'simulation.html');

    // Start second draft (notes.md) so simulation.html is stashed in chat.drafts
    await store.startNewDraft(chat.id, 'notes.md', '# Notes');

    const active = await store.getDraft(chat.id);
    assert.equal(active.name, 'notes.md');
    const stashed = await store.getDraft(chat.id, 'simulation.html');
    assert.equal(stashed.name, 'simulation.html');
    assert.equal(stashed.version, 1);

    // Commit stashed draft simulation.html under a brand new filename updated-sim.html
    const entry = {
      name: 'updated-sim.html',
      data: Buffer.from(stashed.text, 'utf8').toString('base64')
    };
    await store.commitReviewedDraft(chat.id, 1, entry, undefined, () => true, 'simulation.html');

    const loaded = await store.get(chat.id);
    assert.equal(loaded.sandboxFiles.length, 1);
    assert.equal(loaded.sandboxFiles[0].name, 'updated-sim.html');
    assert.equal(Buffer.from(loaded.sandboxFiles[0].data, 'base64').toString('utf8'), '<html>v1-sim</html>');
    // Active draft remains notes.md undisturbed
    assert.equal(loaded.draft.name, 'notes.md');

    // Path traversal rejected by deleteSandboxFile
    await assert.rejects(() => store.deleteSandboxFile(chat.id, '../secret.txt'), /Invalid sandbox file path/i);
    await assert.rejects(() => store.deleteSandboxFile(chat.id, 'missing.html'), /Available sandbox files: updated-sim\.html/i);

    // Valid delete frees bytes cleanly
    const del = await store.deleteSandboxFile(chat.id, 'updated-sim.html');
    assert.equal(del.deleted, true);
    assert.equal(del.name, 'updated-sim.html');
    assert.ok(del.freedBytes > 0);
    assert.equal(del.remainingCount, 0);
    assert.equal(del.remainingBytes, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Trap 1: main.js wires resolveDraftForSave, sandbox_delete, and draft_preview activeDraft metadata', () => {
  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(mainSrc, /function resolveDraftForSave\(/);
  assert.match(mainSrc, /name\s*===\s*'sandbox_delete'/);
  assert.match(mainSrc, /deleteSandboxFile/);
  assert.match(mainSrc, /activeDraft:\s*activeDraftName/);
  assert.match(mainSrc, /isActiveDraft/);
});

// ── Trap 2: 8 MB sandbox quota ───────────────────────────────────────────────

test('Trap 2: sandbox-workspace raises MAX_BYTES to 8 MB and hints sandbox(action="delete") on overflow', () => {
  assert.equal(sandboxWorkspace.MAX_BYTES, 8 * 1024 * 1024);

  // >1 MB combined payload (e.g., PNG chart + multiple HTML apps) now fits cleanly
  const pngPayload = Buffer.alloc(600 * 1024, 0x41).toString('base64');
  const htmlPayload = Buffer.alloc(500 * 1024, 0x42).toString('base64');
  const validated = sandboxWorkspace.validateFiles([
    { name: 'chart.png', data: pngPayload },
    { name: 'app.html', data: htmlPayload }
  ]);
  assert.equal(validated.length, 2);

  // >8 MB total rejects with an actionable delete hint
  const giant = Buffer.alloc(8 * 1024 * 1024 + 4096, 0x43).toString('base64');
  assert.throws(
    () => sandboxWorkspace.validateFiles([{ name: 'huge.bin', data: giant }]),
    /size limit.*sandbox\(action="delete"/i
  );
});

// ── Trap 3: auto-inline /_vendor/three.min.js on standalone HTML exports ─────

test('Trap 3: inlineVendorAssets and buildExportBundle auto-inline Three.js on standalone HTML exports', () => {
  // preview.inlineVendorAssets handles relative, root-relative, and fieldwork-preview:// URLs
  const withPreviewProto = '<!doctype html><html><head><script src="fieldwork-preview://project/_vendor/three.min.js"></script></head><body></body></html>';
  const inlinedProto = inlineVendorAssets(withPreviewProto);
  assert.doesNotMatch(inlinedProto, /fieldwork-preview:\/\/project\/_vendor\/three\.min\.js/);
  assert.match(inlinedProto, /<script>[\s\S]{1000,}<\/script>/);

  const threeHtml = '<!doctype html><html><head><script src="/_vendor/three.min.js"></script></head><body>ok</body></html>';
  const plainHtml = '<!doctype html><html><body>plain</body></html>';
  const chat = {
    title: '3D Export Test',
    sandboxFiles: [
      { name: 'scene.html', data: Buffer.from(threeHtml, 'utf8').toString('base64') },
      { name: 'plain.html', data: Buffer.from(plainHtml, 'utf8').toString('base64') }
    ],
    draft: {
      name: 'draft-scene.html',
      text: '<!doctype html><html><head><script src="_vendor/three.min.js"></script></head><body>draft</body></html>',
      version: 2
    },
    evidence: []
  };

  const bundle = buildExportBundle(chat, {
    selectedIds: ['sandbox:scene.html', 'sandbox:plain.html', 'draft:draft-scene.html']
  });

  const sceneEntry = bundle.entries.find(e => e.exportPath === 'scene.html');
  const plainEntry = bundle.entries.find(e => e.exportPath === 'plain.html');
  const draftEntry = bundle.entries.find(e => e.exportPath === 'draft-scene.html');

  assert.equal(sceneEntry.vendorInlined, true);
  assert.doesNotMatch(sceneEntry.data.toString('utf8'), /\/_vendor\/three\.min\.js/);
  assert.ok(sceneEntry.data.length > 50_000, 'inlined three.min.js should be embedded');

  assert.equal(draftEntry.vendorInlined, true);
  assert.doesNotMatch(draftEntry.data.toString('utf8'), /_vendor\/three\.min\.js/);

  assert.equal(plainEntry.vendorInlined, false);
  assert.equal(plainEntry.data.toString('utf8'), plainHtml);
  assert.equal(bundle.summary.vendorInlinedCount, 2);

  // Dynamic JS loader (e.g., var srcs = ['/_vendor/three.min.js', ...]) gets offline Three.js prepended
  const dynamicLoaderHtml = '<!doctype html><html><head><script>window.__loadThree=function(){var srcs=["/_vendor/three.min.js"];if(window.THREE)boot();};</script></head><body></body></html>';
  const inlinedDynamic = inlineVendorAssets(dynamicLoaderHtml);
  assert.match(inlinedDynamic, /Bundled offline Three\.js/);
  assert.ok(inlinedDynamic.indexOf('Bundled offline Three.js') < inlinedDynamic.indexOf('window.__loadThree'));

  // Prose-only report mentioning /_vendor/three.min.js in <code> without scripts must remain untouched
  const proseReportHtml = '<!doctype html><html><body><p>Offline preview uses <code>/_vendor/three.min.js</code>.</p></body></html>';
  assert.equal(inlineVendorAssets(proseReportHtml), proseReportHtml);

  // Single-file artifact-export handler in main.js also auto-inlines vendor assets
  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const idx = mainSrc.indexOf("ipcMain.handle('artifact-export'");
  assert.ok(idx >= 0);
  const block = mainSrc.slice(idx, idx + 3000);
  assert.match(block, /inlineVendorAssets/);
});

// ── Trap 4: stale dead-end invalidation + no conflicting wrap-up/empirical cues

test('Trap 4: pruneResolvedDeadEnds clears stale preview/save dead-ends after clean edit, preview, or save', () => {
  const initial = {
    verifiedFacts: [],
    deadEnds: [
      {
        signature: 'preview:sim.html',
        tool: 'draft_preview',
        source: 'sim.html',
        reason: 'CDN script blocked at v11',
        summary: 'Dead end (draft_preview): CDN script blocked at v11',
        count: 2
      },
      {
        signature: 'sandbox_save_draft:sim.html|11',
        tool: 'sandbox_save_draft',
        source: 'sim.html',
        reason: 'The sandbox files reached their size limit.',
        summary: 'Dead end (sandbox_save_draft): size limit',
        count: 1
      },
      {
        signature: 'open_site:blocked.example.com',
        tool: 'open_site',
        source: 'blocked.example.com',
        reason: 'Domain not approved',
        summary: 'Dead end (open_site): Domain not approved',
        count: 1
      }
    ]
  };

  // Clean preview of sim.html clears stale preview dead-end but keeps unrelated domain dead-end
  const afterPreview = mergeProjectKnowledge(initial, {
    clearDeadEnds: { previewDraft: 'sim.html', succeededSignature: normalizeApproachSignature('draft_preview', { name: 'sim.html' }) }
  });
  assert.equal(afterPreview.changed, true);
  assert.equal(afterPreview.knowledge.deadEnds.some(d => d.signature === 'preview:sim.html'), false);
  assert.equal(afterPreview.knowledge.deadEnds.some(d => d.signature === 'open_site:blocked.example.com'), true);

  // Clean sandbox_delete clears stale size-limit save_draft dead-end
  const afterDelete = mergeProjectKnowledge(afterPreview.knowledge, {
    clearDeadEnds: { clearSaveDraft: true }
  });
  assert.equal(afterDelete.changed, true);
  assert.equal(afterDelete.knowledge.deadEnds.some(d => d.tool === 'sandbox_save_draft'), false);
  assert.equal(afterDelete.knowledge.deadEnds.length, 1);
});

test('Trap 4: runUnitAgent does not emit stale dead-end warning when a newer preview succeeds cleanly', async () => {
  const dir = makeTempDir();
  try {
    let knowledge = {
      verifiedFacts: [],
      deadEnds: [
        {
          signature: 'preview:sim.html',
          tool: 'draft_preview',
          source: 'sim.html',
          reason: 'Blocked external CDN script in v11',
          summary: 'Dead end (draft_preview): Blocked external CDN script in v11',
          count: 2
        }
      ]
    };
    const events = [];
    const pip = new PipHabitat(dir);
    await pip.load();
    pip.setMode('protector');
    const unitAdapter = new UnitAdapter(dir);
    await unitAdapter.load();

    const turns = [
      {
        toolCalls: [{ name: 'draft', arguments: { action: 'preview', name: 'sim.html' } }]
      },
      {
        content: 'Preview passed cleanly at v16.'
      }
    ];

    const res = await runUnitAgent({
      endpoint: 'http://127.0.0.1:1/v1',
      model: 'qwen4-35b-a3b-q6_k',
      modelContext: 65536,
      modelOutputLimit: 8192,
      maxSteps: 6,
      fetchFn: async () => ({ ok: true, status: 200, body: null, text: async () => '' }),
      unitAdapter,
      pipHabitat: pip,
      getSettings: () => ({ thinking: 'low', reasoningBudget: 0 }),
      getLiveMetrics: async () => ({ slots: 1 }),
      getSlots: () => 1,
      getPreviewState: () => ({ previewOpen: true, previewRecoverable: false }),
      getViewUrl: () => 'fieldwork-preview://project/index.html',
      control: new RunControl(),
      activeSignal: new AbortController().signal,
      profileJson: '{}',
      history: [],
      toUserContent: x => x,
      attached: [],
      stripImages: m => m,
      stripPriorPageImages: () => {},
      compactMessages: async m => m,
      planWebTrim: () => null,
      applyWebTrim: m => m,
      archiveMessages: async () => 0,
      saveHistory: async () => {},
      getRecordedSources: async () => [],
      readCurrentDraft: async () => ({ name: 'sim.html', version: 16, text: '<!doctype html><html></html>' }),
      getProjectState: async () => ({ name: 'Sim', ...knowledge }),
      recordProjectKnowledge: async (update) => {
        const merged = mergeProjectKnowledge(knowledge, update);
        knowledge = merged.knowledge;
        return knowledge;
      },
      recordTaskDirection: async () => {},
      recordTaskAction: async () => {},
      applyDirectionPolicies: async () => {},
      runLegacyTool: async (toolName) => {
        if (toolName === 'draft_preview') {
          return JSON.stringify({
            name: 'sim.html',
            version: 16,
            page: { title: 'Sim', text: 'Clean render' },
            consoleErrors: [],
            blockedRequests: []
          });
        }
        return '{}';
      },
      readCompletion: makeCompletionMock(turns),
      event: (type, val) => events.push({ type, val }),
      statusSummary: async () => 'Working'
    }, 'Preview the updated sim.html draft and deliver.');

    assert.ok(res && res.ok !== false);
    assert.equal(knowledge.deadEnds.length, 0, 'stale preview dead-end should be pruned');
    const activityTexts = events.filter(e => e.type === 'activity').map(e => String(e.val || ''));
    assert.equal(activityTexts.some(a => /dead-end|previously failed/i.test(a)), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Trap 4: PipHabitat suppresses empiricalNudge during polish wrap-up BREAK_LOOP_PIVOT', async () => {
  const dir = makeTempDir();
  try {
    const pip = new PipHabitat(dir);
    await pip.load();
    await pip.setMode('protector');
    pip.beginEpisode('ep-polish-wrapup');

    const dirOut = pip.stepTurn({
      step: 12,
      maxSteps: 16,
      progressCount: 8,
      consecutiveFailures: 0,
      noEffectSteps: 0,
      polishDepth: 0.75,
      unresolvedDefects: 0,
      remainingPlanSteps: 0
    }, {
      speculativeStreak: 3,
      speculativeEmpiricalHint: 'Run verify_preview instead of speculating.',
      necessaryWorkRemaining: false,
      regressed: false
    });
    if (dirOut.action === 'BREAK_LOOP_PIVOT' || dirOut.action === 'PAUSE_FOR_USER') {
      assert.ok(!dirOut.empiricalNudge, 'empiricalNudge must be suppressed on wrap-up/pause');
    }

    // Also verify _buildDirective explicitly suppresses empiricalNudge on polish wrap-up and PAUSE_FOR_USER
    const wrapDir = pip._buildDirective('BREAK_LOOP_PIVOT', new Array(22).fill(0).map((v, i) => (i === 15 ? 0.75 : 0)), {
      speculativeStreak: 3,
      speculativeEmpiricalHint: 'Run verify_preview instead of speculating.',
      necessaryWorkRemaining: false,
      regressed: false
    });
    assert.ok(!wrapDir.empiricalNudge);

    const pauseDir = pip._buildDirective('PAUSE_FOR_USER', new Array(22).fill(0), {
      speculativeStreak: 3,
      speculativeEmpiricalHint: 'Run verify_preview instead of speculating.'
    });
    assert.ok(!pauseDir.empiricalNudge);

    // Also verify unit-loop hasWrapUpConflict guard is wired
    const loopSrc = fs.readFileSync(path.join(__dirname, '..', 'unit-loop.js'), 'utf8');
    assert.match(loopSrc, /const hasWrapUpConflict\s*=/);
    assert.match(loopSrc, /!hasWrapUpConflict/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ── Batch 2: Active 2-Slot Specialist Recruitment Cues ───────────────────────

test('Batch 2: shouldCueSpecialists activates on 2-slot multi-domain/multi-phase projects and stays off on 1-slot or simple errands', async () => {
  const dir = makeTempDir();
  try {
    const xenobiologyGoal = [
      'Build a scientifically grounded alien xenobiology & orbital thermodynamics dossier plus a Three.js interactive 3D biome simulator.',
      'Phase 1: Run Python thermodynamic and fluid biomechanics calculations for atmospheric pressure and gravity.',
      'Phase 2: Design the organism anatomy and ecological metabolism.',
      'Phase 3: Build a single-file interactive HTML Three.js 3D viewer with HUD and visual audit.'
    ].join('\n');

    // 1-slot: must stay off even for a complex multi-domain prompt
    const singleSlot = shouldCueSpecialists({ goal: xenobiologyGoal, slots: 1, strategyId: 'creative-build' });
    assert.equal(singleSlot.shouldCue, false);
    assert.equal(singleSlot.reason, 'single_slot');

    // 2-slot multi-domain + multi-phase: activates cleanly
    const twoSlot = shouldCueSpecialists({ goal: xenobiologyGoal, slots: 2, strategyId: 'creative-build' });
    assert.equal(twoSlot.shouldCue, true);
    assert.ok(twoSlot.disciplines.length >= 2);
    assert.equal(twoSlot.suggestedCount, 2);
    const cueText = buildSpecialistRecruitmentCue(twoSlot);
    assert.match(cueText, /2-Slot Specialist Recruitment/);
    assert.match(cueText, /spawn_specialists/);

    // 2-slot simple single-domain errand: must stay off
    const simpleErrand = shouldCueSpecialists({
      goal: 'Check the lowest ticket price for Yarn at Lincoln Theatre on ticketmaster.com this Saturday.',
      slots: 2,
      strategyId: 'interactive-web'
    });
    assert.equal(simpleErrand.shouldCue, false);

    // UnitAdapter integrates the cue into promptAddendum only when slots >= 2
    const adapter = new UnitAdapter(dir);
    await adapter.load();
    const sel1 = await adapter.selectForRun({ goal: xenobiologyGoal, slots: 1 });
    assert.ok(!sel1.specialistCue || !sel1.specialistCue.shouldCue);
    assert.doesNotMatch(sel1.promptAddendum || '', /2-Slot Specialist Recruitment/);

    const sel2 = await adapter.selectForRun({ goal: xenobiologyGoal, slots: 2 });
    assert.equal(sel2.specialistCue.shouldCue, true);
    assert.match(sel2.promptAddendum, /2-Slot Specialist Recruitment/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Batch 2: runUnitAgent injects 2-slot specialist recruitment cue into model system context on 2 slots only', async () => {
  const goal = 'Phase 1: Model orbital physics and xenobiology metabolism in Python. Phase 2: Build an interactive Three.js 3D habitat simulator with a security and UX review.';

  async function captureSystemPrompt(slots) {
    const dir = makeTempDir();
    try {
      const pip = new PipHabitat(dir);
      await pip.load();
      const unitAdapter = new UnitAdapter(dir);
      await unitAdapter.load();
      let seenSystem = '';
      const events = [];

      await runUnitAgent({
        endpoint: 'http://127.0.0.1:1/v1',
        model: 'qwen4-35b-a3b-q6_k',
        modelContext: 65536,
        modelOutputLimit: 8192,
        maxSteps: 4,
        fetchFn: async (_url, opts) => {
          const body = JSON.parse(opts.body);
          seenSystem = (body.messages || []).filter(m => m.role === 'system').map(m => m.content).join('\n');
          return { ok: true, status: 200, body: null, text: async () => '' };
        },
        unitAdapter,
        pipHabitat: pip,
        getSettings: () => ({ thinking: 'low', reasoningBudget: 0 }),
        getLiveMetrics: async () => ({ slots }),
        getSlots: () => slots,
        getPreviewState: () => ({ previewOpen: false, previewRecoverable: false }),
        getViewUrl: () => '',
        control: new RunControl(),
        activeSignal: new AbortController().signal,
        profileJson: '{}',
        history: [],
        toUserContent: x => x,
        attached: [],
        stripImages: m => m,
        stripPriorPageImages: () => {},
        compactMessages: async m => m,
        planWebTrim: () => null,
        applyWebTrim: m => m,
        archiveMessages: async () => 0,
        saveHistory: async () => {},
        getRecordedSources: async () => [],
        readCurrentDraft: async () => null,
        recordTaskDirection: async () => {},
        recordTaskAction: async () => {},
        applyDirectionPolicies: async () => {},
        runLegacyTool: async () => '{}',
        readCompletion: makeCompletionMock([{ content: 'Done.' }]),
        event: (type, val) => events.push({ type, val }),
        statusSummary: async () => 'Working'
      }, goal);

      const activities = events.filter(e => e.type === 'activity').map(e => String(e.val || ''));
      return { seenSystem, activities };
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  const one = await captureSystemPrompt(1);
  assert.doesNotMatch(one.seenSystem, /2-Slot Specialist Recruitment/);
  assert.equal(one.activities.some(a => /Session-Born Specialists ready on Slot 1/i.test(a)), false);

  const two = await captureSystemPrompt(2);
  assert.match(two.seenSystem, /2-Slot Specialist Recruitment/);
  assert.equal(two.activities.some(a => /Session-Born Specialists ready on Slot 1/i.test(a)), true);
});

test('Blank WebContentsView stays hidden until a page or preview loads (Open Wikipedia clickability)', () => {
  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const match = mainSrc.match(/function shouldShowBrowserView\(targetView\)\{[^\n]+\}/);
  assert.ok(match, 'main.js must define shouldShowBrowserView');
  const fn = new Function('uiOverlayOpen', 'previewView','deskCovered', `${match[0]}; return shouldShowBrowserView;`);
  const previewMock = { webContents: { isDestroyed: () => false, getURL: () => '' } };
  const blankTab = { webContents: { isDestroyed: () => false, getURL: () => '' } };
  const aboutBlankTab = { webContents: { isDestroyed: () => false, getURL: () => 'about:blank' } };
  const loadedTab = { webContents: { isDestroyed: () => false, getURL: () => 'https://www.wikipedia.org/' } };

  assert.equal(fn(false,previewMock,true)(loadedTab),false,'Cover includes the private home and details panel');
  const evalOpen = fn(false, previewMock,false);
  assert.equal(evalOpen(blankTab), false, 'Blank tab must stay hidden so #empty / Open Wikipedia stays clickable');
  assert.equal(evalOpen(aboutBlankTab), false, 'about:blank tab must stay hidden');
  assert.equal(evalOpen(loadedTab), true, 'Loaded webpage tab must be visible');
  assert.equal(evalOpen(previewMock), true, 'Active HTML preview must be visible');

  const evalOverlay = fn(true, previewMock);
  assert.equal(evalOverlay(loadedTab), false, 'Overlay modal must hide loaded webpage');
  assert.equal(evalOverlay(previewMock), false, 'Overlay modal must hide preview');

  assert.match(mainSrc, /function activateView\(next\)\{[^}]*shouldShowBrowserView\(view\)/);
  assert.match(mainSrc, /ipcMain\.handle\('set-overlay-open',[^}]*shouldShowBrowserView\(view\)/);
  assert.match(mainSrc, /catch\(err\)\{if\(view&&!view\.webContents\.isDestroyed\(\)\)view\.setVisible\(shouldShowBrowserView\(view\)\);throw err;\}/);
});

test('isHtmlBuildPythonFailure ignores ordinary Python syntax errors and catches real HTML-in-Python failures', () => {
  const { isHtmlBuildPythonFailure } = require('../unit-loop');
  assert.equal(isHtmlBuildPythonFailure('def gen_strategic():\n    x = (1 + 2\n', 'SyntaxError: "(" was never closed'), false);
  assert.equal(isHtmlBuildPythonFailure('print("hello\n', 'SyntaxError: unterminated string literal'), false);
  assert.equal(isHtmlBuildPythonFailure('report = "report.html"\nimport missing_mod', 'ModuleNotFoundError: No module named missing_mod'), false);
  assert.equal(isHtmlBuildPythonFailure('html = "<!doctype html><html><body>hi</body></html>"', 'NameError: x is not defined'), true);
  assert.equal(isHtmlBuildPythonFailure('code = "<script>const a = 1;</script>"', 'SyntaxError: invalid syntax'), true);
  assert.equal(isHtmlBuildPythonFailure('open("scene.html", "w").write("hello', 'SyntaxError: unterminated string literal'), true);
});

