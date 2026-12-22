'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { worksheet, tool: quantityTool } = require('../quantity-worksheet');
const {
  ObservedUrlLedger,
  stripBenignTrackingParamsUrl,
  cleanUrlAliases,
  resolveOpenSiteTarget,
  resolveParallelReadBatch
} = require('../open-site-target');
const { webUrl: publicUrl } = require('../policy');
const { siteDomain } = require('../site-gate');
const { runSlotCritic } = require('../unit-critic');
const { buildSlotCriticObservedEvidence } = require('../unit-loop');

test('Fix 1: quantity-worksheet supports USD/currency, percentage, and count units without breaking physical dimensions', () => {
  const rows = worksheet({
    steps: [
      { name: 'savings', expression: '(5099 USD) - (2000 USD)', unit: 'USD' },
      { name: 'alt_savings', expression: '5099 USD - 2000 USD', unit: 'USD' },
      { name: 'pct_saved', expression: 'savings / (5099 USD)', unit: 'pct' },
      { name: 'pct_symbol', expression: 'savings / (5099 USD)', unit: '%' },
      { name: 'count', expression: '3 items', unit: 'count' },
      { name: 'per_item', expression: '(5099 USD) / count', unit: 'USD / item' },
      { name: 'hourly', expression: '(180 USD) / (3 h)', unit: 'USD / h' }
    ]
  });
  assert.equal(rows[0].value, 3099);
  assert.equal(rows[1].value, 3099);
  assert.ok(Math.abs(rows[2].value - 60.7766228672) < 1e-6);
  assert.ok(Math.abs(rows[3].value - 60.7766228672) < 1e-6);
  assert.equal(rows[4].value, 3);
  assert.ok(Math.abs(rows[5].value - (5099 / 3)) < 1e-6);
  assert.equal(rows[6].value, 60);

  // Currencies remain dimensionally distinct from each other and from SI units.
  assert.throws(() => worksheet({ steps: [{ name: 'bad_fx', expression: '(100 USD) + (100 EUR)', unit: 'USD' }] }), /dimensions/);
  assert.throws(() => worksheet({ steps: [{ name: 'bad_si', expression: '(100 USD) + (10 m)', unit: 'USD' }] }), /dimensions/);

  // Tool schema advertises USD and count/pct cleanly.
  assert.match(quantityTool.function.description, /\bUSD\b/);
  assert.match(quantityTool.function.description, /\bpct\b/);
  assert.match(quantityTool.function.description, /\bcount\b/);
});

test('Fix 2: ObservedUrlLedger normalizes Amazon /ref=... suffixes and canonical ASIN URLs one-way safely', () => {
  const observedRefOnly = 'https://www.amazon.com/CTO-Apple-Mac-Studio-Specifications/dp/B0HGTQHC52/ref=sr_1_1';
  const stripped = stripBenignTrackingParamsUrl(observedRefOnly, publicUrl);
  assert.equal(stripped, 'https://www.amazon.com/CTO-Apple-Mac-Studio-Specifications/dp/B0HGTQHC52');

  const ledger = new ObservedUrlLedger(publicUrl);
  ledger.add(observedRefOnly);

  assert.equal(ledger.has(observedRefOnly), true);
  assert.equal(ledger.has('https://www.amazon.com/CTO-Apple-Mac-Studio-Specifications/dp/B0HGTQHC52'), true);
  assert.equal(ledger.has('https://www.amazon.com/dp/B0HGTQHC52'), true);

  // Also handles Amazon URLs with both /ref=... and search-click query params.
  const observedWithQuery = 'https://www.amazon.com/Apple-Mac-Studio/dp/B0ABCD1234/ref=sr_1_2?crid=123&keywords=mac+studio&qid=999&sr=8-2';
  ledger.add(observedWithQuery);
  assert.equal(ledger.has('https://www.amazon.com/Apple-Mac-Studio/dp/B0ABCD1234'), true);
  assert.equal(ledger.has('https://www.amazon.com/dp/B0ABCD1234'), true);

  // Never authorizes unvisited ASINs or bare homepage root from /ref=nav_logo.
  assert.equal(ledger.has('https://www.amazon.com/dp/B099999999'), false);
  assert.equal(stripBenignTrackingParamsUrl('https://www.amazon.com/ref=nav_logo', publicUrl), '');
  assert.deepEqual(cleanUrlAliases('https://www.amazon.com/ref=nav_logo', publicUrl), []);
  // Does not strip /ref=... on non-Amazon hosts.
  assert.equal(stripBenignTrackingParamsUrl('https://example.com/item/123/ref=sr_1_1', publicUrl), '');

  // End-to-end target resolution succeeds for clean Amazon URL after observing /ref= URL.
  const siteGate = {
    allowed: () => true,
    inScope: () => true,
    authDenied: () => false,
    denied: new Set(),
    blockNewSites: false
  };
  const target = resolveOpenSiteTarget({
    url: 'https://www.amazon.com/dp/B0HGTQHC52',
    siteGate,
    observedUrls: ledger,
    publicUrl,
    siteDomain
  });
  assert.equal(target.mode, 'observed_url');
  assert.equal(target.targetUrl, 'https://www.amazon.com/dp/B0HGTQHC52');

  const batch = resolveParallelReadBatch({
    urls: ['https://www.amazon.com/CTO-Apple-Mac-Studio-Specifications/dp/B0HGTQHC52'],
    lastLinks: [{ href: observedRefOnly }],
    observedUrls: new ObservedUrlLedger(publicUrl),
    siteGate,
    publicUrl,
    siteDomain
  });
  assert.equal(batch.items[0].ok, true);
  assert.equal(batch.targets[0].url, 'https://www.amazon.com/CTO-Apple-Mac-Studio-Specifications/dp/B0HGTQHC52');
});

test('Fix 3: main.js resets draft_preview and openPreview scroll position to top on load', () => {
  const mainSource = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(mainSource, /async function resetPreviewScrollTop\(wc\)/);
  assert.match(mainSource, /history\.scrollRestoration\s*=\s*'manual'/);
  assert.match(mainSource, /window\.scrollTo\(0,\s*0\)/);
  assert.match(mainSource, /loadURL\('fieldwork-preview:\/\/project\/'[\s\S]*?await resetPreviewScrollTop\(previewView\.webContents\)/);
  assert.match(mainSource, /const page=await openPreview\(\);recoverDraftPreview=null;await new Promise\(r=>setTimeout\(r,200\)\);await resetPreviewScrollTop\(previewView\?\.webContents\);/);
});

test('Fix 4: Slot-1 Action Critic receives openedSourcesCount and evidenceCount and respects them in prompt', async () => {
  const visited = new Set([
    'https://www.apple.com/shop/buy-mac/mac-studio',
    'https://www.apple.com/mac-studio/specs',
    'https://www.amazon.com/dp/B0HGTQHC52',
    'https://www.amazon.com/dp/B0ABCD1234',
    'https://www.apple.com/shop/refurbished/mac/mac-studio'
  ]);
  const evidence = buildSlotCriticObservedEvidence({
    url: 'fieldwork-preview://project/index.html',
    lastToolSnippet: 'Draft preview ok',
    visitedUrls: visited,
    verifiedFindings: [{ url: 'https://www.apple.com/shop/buy-mac/mac-studio' }],
    taskStatusEvidence: [
      { url: 'https://www.apple.com/shop/buy-mac/mac-studio', title: 'Buy Mac Studio' },
      { url: 'https://www.amazon.com/dp/B0HGTQHC52', title: 'Amazon Mac Studio' }
    ],
    evidenceRecordedCount: 4
  });
  assert.equal(evidence.openedSourcesCount, 5);
  assert.equal(evidence.evidenceCount, 4);
  assert.equal(evidence.recentOpenedUrls.length, 5);
  assert.equal(evidence.sources.length, 2);

  let capturedBody = null;
  const result = await runSlotCritic({
    endpoint: 'http://127.0.0.1:8081/v1',
    model: 'qwen4',
    goal: 'Compare Mac Studio pricing and build an HTML summary',
    candidateAction: { recentActions: [{ name: 'draft_preview', ok: true }] },
    observedEvidence: evidence,
    slots: 2,
    fetchFn: async (_url, opts) => {
      capturedBody = JSON.parse(opts.body);
      return {
        ok: true,
        json: async () => ({
          choices: [{ message: { content: JSON.stringify({ verdict: 'approve', reason: '5 sources opened and 4 evidence records logged.' }) } }]
        })
      };
    }
  });
  assert.equal(result.verdict, 'approve');
  assert.ok(capturedBody);
  assert.match(capturedBody.messages[0].content, /openedSourcesCount/);
  assert.match(capturedBody.messages[0].content, /evidenceCount/);
  const userPayload = JSON.parse(capturedBody.messages[1].content);
  const parsedEvidence = JSON.parse(userPayload.host_observed_evidence);
  assert.equal(parsedEvidence.openedSourcesCount, 5);
  assert.equal(parsedEvidence.evidenceCount, 4);
});
