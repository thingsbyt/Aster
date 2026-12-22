'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { PipHabitat, buildLegalActionMask, PIP_ACTIONS } = require('../unit-pip-habitat');
const { ErrandRecovery } = require('../unit-errand-recovery');
const {
  isPureProseWritingRequest,
  continuationReason,
  finalVerificationWarnings
} = require('../task-harness');
const { runUnitAgent, buildContinuationOptions } = require('../unit-loop');
const { RunControl } = require('../run-control');

function makeFixture(turns, legacyHandler, overrides = {}) {
  const control = new RunControl();
  const events = [];
  const sentMessages = [];
  let turnIndex = 0;

  const pip = overrides.pipHabitat || new PipHabitat(null, { mode: 'protector' });
  pip.body.energy = 0.95;
  pip.body.integrity = 0.95;
  pip.body.clarity = 0.9;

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
    getViewUrl: () => '',
    getPreviewState: () => ({ previewOpen: false, previewRecoverable: false }),
    getLiveMetrics: async () => ({ slots: 2, work: { slots_effective: 2 } }),
    viewPageSettleMs: 0,
    runLegacyTool: legacyHandler,
    fetchFn: async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: '{}' } }] }) }),
    readCompletion: async (payload) => {
      if (payload?.messages) sentMessages.push(payload.messages.map(m => ({ role: m.role, content: m.content })));
      return turns[turnIndex++] || { role: 'assistant', content: 'Done.', finish_reason: 'stop' };
    },
    event: (type, value) => events.push({ type, value }),
    ...overrides
  };

  return { deps, events, sentMessages, pip };
}

test('Fix 1: LOOK_EYES is hard-masked when hasOpenPage=false and never fires DOM cues on non-browser skill failures', async () => {
  // High friction + visual staleness sensory vector
  const sensory = new Array(20).fill(0);
  sensory[3] = 0.5;   // failure rate
  sensory[5] = 0.7;   // stall / friction
  sensory[12] = 0.9;  // visual staleness
  sensory[14] = 0.4;  // step progress

  const maskNoPage = buildLegalActionMask(sensory, { hasOpenPage: false, lastToolCategory: 'general' });
  const lookIdx = PIP_ACTIONS.indexOf('LOOK_EYES');
  assert.equal(maskNoPage[lookIdx], false, 'LOOK_EYES must be masked when hasOpenPage is false');

  const maskWithPage = buildLegalActionMask(sensory, { hasOpenPage: true, lastToolCategory: 'browser' });
  assert.equal(maskWithPage[lookIdx], true, 'LOOK_EYES should remain legal when a page is open and friction exists');

  // Verify directive builder also suppresses snapEyes/nudge if LOOK_EYES is forced when hasOpenPage=false
  const pip = new PipHabitat(null, { mode: 'protector' });
  const noPageIntervention = pip._buildDirective(
    'LOOK_EYES',
    sensory,
    { hasOpenPage: false, lastToolCategory: 'general' }
  );
  assert.equal(noPageIntervention.snapEyes, false);
  assert.equal(noPageIntervention.nudge, null);

  // End-to-end loop: repeated skill tool failures with no open page must never inject DOM/view_page cues
  const turns = [
    {
      role: 'assistant',
      content: null,
      finish_reason: 'tool_calls',
      tool_calls: [{ id: 's1', type: 'function', function: { name: 'memory_skill', arguments: JSON.stringify({ action: 'test_skill', instructions: 'x', example: 'y' }) } }]
    },
    {
      role: 'assistant',
      content: null,
      finish_reason: 'tool_calls',
      tool_calls: [{ id: 's2', type: 'function', function: { name: 'memory_skill', arguments: JSON.stringify({ action: 'propose_skill', name: 'bad', description: 'd', instructions: 'i' }) } }]
    },
    {
      role: 'assistant',
      content: 'Skill validation failed because instructions were too short.',
      finish_reason: 'stop'
    }
  ];

  const { deps, sentMessages } = makeFixture(turns, async () => {
    throw new Error('Validation failed');
  });

  const res = await runUnitAgent(deps, 'Update my custom writing skill.');
  assert.match(String(res.answer || ''), /Skill validation failed/);
  const allUserPromptText = sentMessages.flat().map(m => String(m.content || '')).join('\n');
  assert.doesNotMatch(allUserPromptText, /DOM reads are stale/i);
  assert.doesNotMatch(allUserPromptText, /browse\(action="view_page"\)/i);
});

test('Fix 2: BREAK_LOOP_PIVOT uses non-browser wording for general tools and preserves code/browser wording', () => {
  const pip = new PipHabitat(null, { mode: 'protector' });
  const frictionSensory = new Array(20).fill(0);
  frictionSensory[3] = 0.6;
  frictionSensory[5] = 0.8;

  const generalPivot = pip._buildDirective(
    'BREAK_LOOP_PIVOT',
    frictionSensory,
    { hasOpenPage: false, lastToolCategory: 'general', remainingPlanSteps: 0 }
  );
  assert.ok(generalPivot.nudge, 'general pivot should provide a clear cue');
  assert.match(generalPivot.nudge, /previous tool call failed/i);
  assert.doesNotMatch(generalPivot.nudge, /read_page|control|view_page/i);

  const generalPlanPivot = pip._buildDirective(
    'BREAK_LOOP_PIVOT',
    frictionSensory,
    { hasOpenPage: false, lastToolCategory: 'general', remainingPlanSteps: 2 }
  );
  assert.match(generalPlanPivot.nudge, /2 required plan steps remain incomplete/i);
  assert.doesNotMatch(generalPlanPivot.nudge, /failed control/i);

  const browserPivot = pip._buildDirective(
    'BREAK_LOOP_PIVOT',
    frictionSensory,
    { hasOpenPage: true, lastToolCategory: 'browser', remainingPlanSteps: 0 }
  );
  assert.match(browserPivot.nudge, /read_page/i);

  const codePivot = pip._buildDirective(
    'BREAK_LOOP_PIVOT',
    frictionSensory,
    { hasOpenPage: false, lastToolCategory: 'code', remainingPlanSteps: 0 }
  );
  assert.match(codePivot.nudge, /code, draft, or preview step/i);
});

test('Fix 3a: pure prose/checklist/no-file writing turns are not swallowed by task-harness build checks', () => {
  const checklistReq = 'Write a QA checklist for testing our HTML canvas app, no files needed.';
  const checklistAnswer = [
    '## QA Checklist',
    '1. Open the app and confirm there are no console errors.',
    '2. Run the unit tests and verify everything passes.',
    '3. Save the final artifact and check offline export.'
  ].join('\n');

  assert.equal(isPureProseWritingRequest(checklistReq, []), true);
  assert.equal(continuationReason({ request: checklistReq, answer: checklistAnswer, actions: [], attempts: 0, finishReason: 'stop' }), null);
  assert.deepEqual(finalVerificationWarnings({ request: checklistReq, answer: checklistAnswer, actions: [] }), []);

  // Even without "no files needed", a rubric/guide/README writing request is pure prose unless build tools ran.
  const guideReq = 'Draft a short deployment rubric and troubleshooting guide for Three.js games.';
  assert.equal(isPureProseWritingRequest(guideReq, []), true);
  assert.equal(continuationReason({ request: guideReq, answer: checklistAnswer, actions: [], attempts: 0, finishReason: 'stop' }), null);

  // If the user asked to save a file or build an app, it is NOT a pure prose turn.
  const saveReq = 'Write a QA checklist and save it as checklist.md';
  assert.equal(isPureProseWritingRequest(saveReq, []), false);

  const buildReq = 'Build an interactive HTML canvas solar system app.';
  assert.equal(isPureProseWritingRequest(buildReq, []), false);
  const buildReason = continuationReason({
    request: buildReq,
    answer: 'I tested the app and confirmed there are no console errors.',
    actions: [],
    attempts: 0,
    finishReason: 'stop'
  });
  assert.ok(buildReason, 'real build requests claiming zero console errors without testing must still be checked');

  // If a build tool actually ran, pure prose exemption is disabled.
  assert.equal(isPureProseWritingRequest(guideReq, [{ name: 'draft_start', ok: true }]), false);
});

test('Fix 3b: unit-loop preserves the model answer text when deliverFile fails or is declined', async () => {
  const turns = [
    {
      role: 'assistant',
      content: 'Here is the complete comparison summary of all five lighthouses with verified tower heights.',
      finish_reason: 'stop'
    }
  ];

  const { deps } = makeFixture(
    turns,
    async (name) => {
      if (name === 'sandbox_save_draft') return 'User declined saving the file.';
      return JSON.stringify({ ok: true });
    },
    {
      readCurrentDraft: async () => ({ name: 'report.html', version: 2, content: '<html><body>Report</body></html>' })
    }
  );

  const res = await runUnitAgent(deps, 'Save report.html to the sandbox with the comparison summary.');
  const text = String(res.answer || '');
  assert.match(text, /Here is the complete comparison summary/, 'must preserve model answer text when save is declined');
  assert.match(text, /not saved|declined|verified/i, 'must still include the delivery status note');
});

test('Fix 4: ErrandRecovery clears stale non-denied pending state when pivoting to a verified alternate source', () => {
  const rec = new ErrandRecovery();
  rec.pending = {
    action: 'click_control',
    target: 'Load more',
    url: 'https://example.com/slow-page',
    denied: false,
    sent: false,
    reason: 'Control not found'
  };

  // Same URL must NOT clear pending recovery
  assert.equal(rec.clearIfPivotedToSource('https://example.com/slow-page'), false);
  assert.ok(rec.pending);

  // Different URL clears non-denied, non-sent pending recovery
  assert.equal(rec.clearIfPivotedToSource('https://other-source.org/verified-article'), true);
  assert.equal(rec.pending, null);

  // Denied recovery MUST NOT be cleared by pivoting
  rec.pending = {
    action: 'click_control',
    target: 'Submit Order',
    url: 'https://shop.example.com/checkout',
    denied: true,
    sent: false,
    reason: 'User declined'
  };
  assert.equal(rec.clearIfPivotedToSource('https://other-source.org/page'), false);
  assert.ok(rec.pending);

  // Sent recovery MUST NOT be cleared by pivoting
  rec.pending = {
    action: 'click_control',
    target: 'Apply Filter',
    url: 'https://shop.example.com/search',
    denied: false,
    sent: true,
    reason: 'Unverified after click'
  };
  assert.equal(rec.clearIfPivotedToSource('https://other-source.org/page'), false);
  assert.ok(rec.pending);

  // open_collected_source is allowed as a pivot navigation action while recovery is pending
  rec.reset();
  rec.begin('https://example.com/a', { expected_label: 'Filter' }, 'ambiguous');
  assert.equal(rec.before('open_collected_source', {}, 'https://example.com/a'), null);
  assert.equal(rec.pending, null, 'open_collected_source should clear non-denied pending recovery');
});

test('Fix 5: shoppingUnverifiedLinks is skipped on non-browser conceptual replies and active after web browsing', async () => {
  // Non-browser conceptual shopping prompt (even with budget/price words and example URL): should return on turn 1 without retry
  const conceptualTurns = [
    {
      role: 'assistant',
      content: 'When comparing cordless leaf blowers under $150 to buy, check CFM and battery voltage. Example template link: https://www.homedepot.com/p/example-blower/123456',
      finish_reason: 'stop'
    }
  ];
  const { deps: noBrowseDeps, events: noBrowseEvents } = makeFixture(conceptualTurns, async () => JSON.stringify({ ok: true }));
  const noBrowseRes = await runUnitAgent(noBrowseDeps, 'Write a buying guide comparing cordless leaf blowers under $150 to buy.');
  assert.match(String(noBrowseRes.answer || ''), /CFM and battery voltage/);
  const noBrowseActs = noBrowseEvents.filter(e => e.type === 'activity').map(e => String(e.value));
  assert.ok(!noBrowseActs.some(a => /Checking recommendations against the pages actually opened/i.test(a)), 'should not run shopping link audit when no web browsing happened');

  // Web-browsing shopping run citing an unopened URL: shopping audit MUST still fire
  const browseTurns = [
    {
      role: 'assistant',
      content: null,
      finish_reason: 'tool_calls',
      tool_calls: [{ id: 'b1', type: 'function', function: { name: 'browse', arguments: JSON.stringify({ action: 'open_site', domain: 'homedepot.com' }) } }]
    },
    {
      role: 'assistant',
      content: 'Buy this blower under $150: https://www.homedepot.com/p/unopened-blower/999999',
      finish_reason: 'stop'
    },
    {
      role: 'assistant',
      content: 'I only opened the Home Depot homepage; product pricing is unverified.',
      finish_reason: 'stop'
    }
  ];
  const { deps: browseDeps, events: browseEvents } = makeFixture(
    browseTurns,
    async (name) => {
      if (name === 'open_site') return JSON.stringify({ url: 'https://www.homedepot.com/', title: 'Home Depot' });
      return JSON.stringify({ ok: true });
    },
    {
      getViewUrl: () => 'https://www.homedepot.com/',
      getRecordedSources: async () => [{ url: 'https://www.homedepot.com/', title: 'Home Depot' }]
    }
  );
  const browseRes = await runUnitAgent(browseDeps, 'Find the best cordless leaf blower under $150 to buy on homedepot.com.');
  assert.match(String(browseRes.answer || ''), /unverified/i);
  const browseActs = browseEvents.filter(e => e.type === 'activity').map(e => String(e.value));
  assert.ok(browseActs.some(a => /Checking recommendations against the pages actually opened/i.test(a)), 'shopping link audit must still run when web browsing occurred');
});

test('Fix 6: buildContinuationOptions strips internal fieldwork-preview host ("project"), routes creative/skill/prose intelligently, and gates comparison chips to real web runs', () => {
  // 1. Carnival game build with fieldwork-preview://project URL, Markdown table, "options", and explicit offer
  const gameOpts = buildContinuationOptions({
    status: 'completed',
    creative: false,
    pageHost: 'project',
    pageUrl: 'fieldwork-preview://project/carnival.html',
    request: 'Build a 3D carnival game with ring toss, balloon gallery, and difficulty options.',
    answer: [
      '| Booth | Payout |',
      '| --- | --- |',
      '| Ring Toss | 5 tickets |',
      'Honest caveats:',
      '1. Ring toss difficulty may be too easy.',
      '2. Balloon gallery framing improved, but I haven\'t re-screenshotted it post-fix.',
      '3. Performance: 313 animators + 73 crowds; not measured at 60fps.',
      'Want me to tune ring-toss difficulty so misses feel fair?'
    ].join('\n'),
    hasSavedFiles: true
  });
  assert.ok(gameOpts.length >= 3 && gameOpts.length <= 4);
  assert.match(gameOpts[0].label, /Tune ring-toss difficulty/i, 'Aster offer must appear first even on creative builds');
  assert.ok(gameOpts.some(o => /Verify visual framing/i.test(o.label)), 'should notice un-screenshotted post-fix caveat');
  assert.ok(gameOpts.some(o => /Profile & optimize FPS/i.test(o.label)), 'should notice 60fps caveat');
  const gameJoined = gameOpts.map(o => `${o.label} ${o.detail} ${o.prompt}`).join('\n');
  assert.doesNotMatch(gameJoined, /\bon project\b/i, 'must never leak internal fieldwork-preview hostname "project"');
  assert.doesNotMatch(gameJoined, /Inspect top pick|Add 1 more option|Save comparison|Verify on live web/i);

  // 2. Prompt-enhancement turn
  const promptOpts = buildContinuationOptions({
    status: 'completed',
    request: 'Use prompt-enhancer on this rough prompt: build a funny 3D robot game with realistic physics',
    answer: '## 1. WHAT I WANT YOU TO DO\nBuild a standalone 3D HTML game.\n| Pillar | Target |\n| --- | --- |\n| Physics | Rigid body |'
  });
  assert.ok(promptOpts.some(o => /Run this prompt now/i.test(o.label)));
  assert.ok(promptOpts.some(o => /Tighten & shorten/i.test(o.label)));
  assert.ok(!promptOpts.some(o => /Inspect top pick|Save comparison|Verify on live web/i.test(o.label)));

  // 3. Skill management turn
  const skillOpts = buildContinuationOptions({
    status: 'completed',
    hasSkillWork: true,
    request: 'Audit and update my prompt-enhancer skill.',
    answer: 'Updated prompt-enhancer v2 with your approval.'
  });
  assert.ok(skillOpts.some(o => /Test skill on example/i.test(o.label)));
  assert.ok(skillOpts.some(o => /Refine skill rules/i.test(o.label)));
  assert.ok(!skillOpts.some(o => /Inspect top pick|Verify on live web/i.test(o.label)));

  // 4. Pure prose/checklist with Markdown table and zero web browsing
  const proseOpts = buildContinuationOptions({
    status: 'completed',
    request: 'Write a QA checklist for testing our app, no files needed.',
    answer: '| Step | Check |\n| --- | --- |\n| 1 | Verify zero console errors |'
  });
  assert.ok(proseOpts.some(o => /Tighten & shorten/i.test(o.label)));
  assert.ok(proseOpts.some(o => /Stress-test gaps/i.test(o.label)));
  assert.ok(!proseOpts.some(o => /Inspect top pick|Save comparison/i.test(o.label)));

  // 5. Stopped creative build must offer Resume build, not "Resume project" or "parallel web search"
  const stoppedGameOpts = buildContinuationOptions({
    status: 'stopped',
    pageHost: 'project',
    pageUrl: 'fieldwork-preview://project/carnival.html',
    request: 'Build a 3D carnival game'
  });
  assert.ok(stoppedGameOpts.some(o => /Resume build/i.test(o.label)));
  const stoppedJoined = stoppedGameOpts.map(o => `${o.label} ${o.prompt}`).join('\n');
  assert.doesNotMatch(stoppedJoined, /Resume project|parallel web search/i);

  // 6. Genuine commercial web comparison still offers comparison chips with the real domain
  const webCompareOpts = buildContinuationOptions({
    status: 'completed',
    pageHost: 'ticketmaster.com',
    pageUrl: 'https://www.ticketmaster.com/discover/concerts',
    didWebBrowse: true,
    hasFindings: true,
    sourceCount: 2,
    request: 'Compare 2 upcoming concerts in Raleigh, NC for 3 seats together',
    answer: '| Event | Price |\n| --- | --- |\n| Yarn | $62 |\n| NGHTMRE | $62 |'
  });
  assert.ok(webCompareOpts.some(o => /Inspect top pick/i.test(o.label)));
  assert.match(webCompareOpts.find(o => /Inspect top pick/i.test(o.label)).prompt, /on ticketmaster\.com/);

  // 7. Factual web research comparison (Wikipedia + NPS + PNG chart + caveats) must NOT get shopping copy
  const researchCompareOpts = buildContinuationOptions({
    status: 'completed',
    pageHost: 'en.wikipedia.org',
    pageUrl: 'https://en.wikipedia.org/wiki/List_of_national_parks_of_the_United_States',
    didWebBrowse: true,
    hasFindings: true,
    hasPythonOrMath: true,
    hasSavedFiles: true,
    sourceCount: 4,
    request: 'Use en.wikipedia.org and nps.gov to compare Great Smoky Mountains, Zion, and Acadia National Parks by year established, area, and annual recreation visits, and generate a PNG bar chart.',
    answer: [
      '| Park | Established | Annual visits |',
      '| --- | --- | --- |',
      '| Great Smoky Mountains | 1934 | 11,527,939 |',
      '| Zion | 1919 | 4,984,525 |',
      '| Acadia | 1919 | 4,079,318 |',
      '![Bar chart](sandbox:nps_visitors_2025.png)',
      'Caveats: Great Smoky Mountains 2025 figure could not verify on NPS directly and relies on Wikipedia secondary reporting.'
    ].join('\n')
  });
  const researchJoined = researchCompareOpts.map(o => `${o.label} ${o.detail} ${o.prompt}`).join('\n');
  assert.ok(researchCompareOpts.some(o => /Refine chart layout/i.test(o.label)));
  assert.ok(researchCompareOpts.some(o => /Verify remaining gaps/i.test(o.label)));
  assert.ok(researchCompareOpts.some(o => /Add 1 more subject/i.test(o.label)));
  assert.ok(researchCompareOpts.some(o => /Export table & sources/i.test(o.label)));
  assert.doesNotMatch(researchJoined, /Inspect top pick|pricing, restrictions, or fine print|exact terms, availability, fees/i);

  // 8. Grants/challenges web comparison gets grant-appropriate chips, never shopping copy
  const grantsCompareOpts = buildContinuationOptions({
    status: 'completed',
    pageHost: 'simpler.grants.gov',
    pageUrl: 'https://simpler.grants.gov/search',
    didWebBrowse: true,
    hasFindings: true,
    sourceCount: 3,
    request: 'Search simpler.grants.gov and herox.com for active coastal resilience grants and innovation challenges and compare them.',
    answer: '| Opportunity | Agency | Closing Date |\n| --- | --- | --- |\n| Coastal Resilience Grant | NOAA | 2027-02-15 |'
  });
  const grantsJoined = grantsCompareOpts.map(o => `${o.label} ${o.detail} ${o.prompt}`).join('\n');
  assert.ok(grantsCompareOpts.some(o => /Check eligibility & deadlines/i.test(o.label)));
  assert.ok(grantsCompareOpts.some(o => /Search 1 more topic/i.test(o.label)));
  assert.ok(grantsCompareOpts.some(o => /Save opportunity brief/i.test(o.label)));
  assert.doesNotMatch(grantsJoined, /Inspect top pick|pricing, restrictions, or fine print/i);
});

test('Shakedown Fix #4: negated login/buy/checkout guard clauses do not hijack comparison chips to Guide manual step, while real donation/form walkthroughs still route to payment chips', () => {
  // Task 2: "(do not log in)" on grants portals must stay on grants chips
  const grantsNoLogin = buildContinuationOptions({
    status: 'completed',
    pageHost: 'simpler.grants.gov',
    pageUrl: 'https://simpler.grants.gov/opportunity/123',
    didWebBrowse: true,
    hasFindings: true,
    sourceCount: 5,
    request: 'Search simpler.grants.gov and herox.com only (do not log in) for currently open grants or innovation challenges related to coastal resilience.',
    answer: 'Verified 5 open grants (no login used).\n| Title | Sponsor | Status |\n| --- | --- | --- |\n| Coastal Resilience | NOAA | Open |'
  });
  assert.ok(grantsNoLogin.some(o => /Check eligibility & deadlines/i.test(o.label)));
  assert.ok(!grantsNoLogin.some(o => /Guide manual step/i.test(o.label)));

  // Task 3: "(do not log in, buy, or enter checkout)" on Ticketmaster must stay on commercial comparison chips
  const ticketmasterNoCheckout = buildContinuationOptions({
    status: 'completed',
    pageHost: 'www.ticketmaster.com',
    pageUrl: 'https://www.ticketmaster.com/event/Z7r9jZ1AAvvJb',
    didWebBrowse: true,
    hasFindings: true,
    sourceCount: 2,
    request: 'Use ticketmaster.com only (do not log in, buy, or enter checkout). Search for upcoming concerts in Raleigh, NC and compare the lowest available ticket prices for 3 seats together.',
    answer: 'Checked both events with quantity set to 3 tickets (no login or checkout used).\n| Event | Venue | Price |\n| --- | --- | --- |\n| Yarn | Lincoln Theatre | $62.01 |'
  });
  assert.ok(ticketmasterNoCheckout.some(o => /Inspect top pick/i.test(o.label)));
  assert.ok(!ticketmasterNoCheckout.some(o => /Guide manual step/i.test(o.label)));

  // Task 3 without parentheses ("Do not log in, buy, or enter checkout.") must also stay on commercial comparison chips
  const ticketmasterInlineGuard = buildContinuationOptions({
    status: 'completed',
    pageHost: 'www.ticketmaster.com',
    pageUrl: 'https://www.ticketmaster.com/event/Z7r9jZ1AAvvJb',
    didWebBrowse: true,
    hasFindings: true,
    sourceCount: 2,
    request: 'Use ticketmaster.com only. Do not log in, buy, or enter checkout. Compare lowest ticket prices for 2 concerts in Raleigh.',
    answer: 'No login or checkout was required. Lowest tickets are $62.01 each.'
  });
  assert.ok(ticketmasterInlineGuard.some(o => /Inspect top pick/i.test(o.label)));
  assert.ok(!ticketmasterInlineGuard.some(o => /Guide manual step/i.test(o.label)));

  // Task 4: real donation walkthrough on donate.wikimedia.org must STILL route to payment/form chips
  const donateWalkthrough = buildContinuationOptions({
    status: 'completed',
    pageHost: 'donate.wikimedia.org',
    pageUrl: 'https://donate.wikimedia.org/wiki/Ways_to_Give',
    didWebBrowse: true,
    hasFindings: true,
    sourceCount: 1,
    request: 'Open donate.wikimedia.org only (do not submit, log in, or enter any real payment info). Inspect the available donation frequency and amount options, check tax deductibility and donor policy, and preview selecting a $5 monthly option without clicking any donate or payment button.',
    answer: 'The donation form is live with monthly and one-time options, plus tax deductibility and donor policy links.'
  });
  assert.ok(donateWalkthrough.some(o => /Guide manual step/i.test(o.label)));
  assert.ok(donateWalkthrough.some(o => /Check policy & terms/i.test(o.label)));
});

test('Shakedown Fix #8: boilerplate at-checkout tax footnotes in comparison answers do not hijack chips to Guide manual step', () => {
  // Exact Task 3 live Ticketmaster scenario: answer quotes "Applicable taxes may be added to your order at checkout."
  const tmComparison = buildContinuationOptions({
    status: 'completed',
    pageHost: 'www.ticketmaster.com',
    pageUrl: 'https://www.ticketmaster.com/trans-siberian-orchestra-the-ghosts-of-raleigh-north-carolina-12-10-2026/event/2D0064FF8623951B',
    didWebBrowse: true,
    hasFindings: true,
    sourceCount: 4,
    request: 'Use ticketmaster.com only (do not log in, buy, or enter checkout). Search for upcoming concerts in Raleigh, NC this month or next month, pick 2 different events from the results, set the ticket quantity to 3 seats together on each event page, and compare the lowest verified per-ticket and 3-ticket prices (noting date, venue, section/row if shown, and whether fees are included).',
    answer: 'All verified. Exploration only on ticketmaster.com, no login, no purchase.\n| Event | Lowest per-ticket | 3-ticket total |\n| --- | --- | --- |\n| TSO | $59.10 | $177.30 |\n| Underoath | $140.79 | $422.37 |\nBoth display "We\'re All In: Prices include fees (before taxes)"; page adds "Applicable taxes may be added to your order at checkout."'
  });
  assert.ok(tmComparison.some(o => /Inspect top pick/i.test(o.label)), 'must emit commercial comparison Inspect top pick chip');
  assert.ok(tmComparison.some(o => /Add 1 more option/i.test(o.label)), 'must emit Add 1 more option chip');
  assert.ok(tmComparison.some(o => /Save comparison/i.test(o.label)), 'must emit Save comparison chip');
  assert.ok(!tmComparison.some(o => /Guide manual step/i.test(o.label)), 'must NOT hijack comparison to Guide manual step');

  // E-commerce comparison mentioning "shipping calculated at checkout" also stays on comparison chips
  const retailComparison = buildContinuationOptions({
    status: 'completed',
    pageHost: 'www.bestbuy.com',
    pageUrl: 'https://www.bestbuy.com/site/compare',
    didWebBrowse: true,
    hasFindings: true,
    sourceCount: 3,
    request: 'Compare the lowest verified prices for 2 USB-C docks on bestbuy.com.',
    answer: 'Dock A is $79 and Dock B is $99. Shipping and taxes calculated at checkout.'
  });
  assert.ok(retailComparison.some(o => /Inspect top pick/i.test(o.label)));
  assert.ok(!retailComparison.some(o => /Guide manual step/i.test(o.label)));

  // Real form/checkout walkthrough without comparison still routes to Guide manual step
  const formWalkthrough = buildContinuationOptions({
    status: 'completed',
    pageHost: 'example.com',
    pageUrl: 'https://example.com/register',
    didWebBrowse: true,
    hasFindings: true,
    sourceCount: 1,
    request: 'Open example.com/register and inspect the application form before I take over.',
    answer: 'The application form is live with name, email, and submit button.'
  });
  assert.ok(formWalkthrough.some(o => /Guide manual step/i.test(o.label)));
});

