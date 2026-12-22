'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const {
  sanitizeEvidenceUrl,
  canonicalizeEvidenceUrl,
  isSensitiveEvidenceUrl,
  computeEvidenceFingerprint,
  buildEvidenceRecord,
  clipFromSourceText,
  clipFromPage,
  searchEvidenceRecords,
  exportEvidence,
  MAX_EXCERPT_CHARS
} = require('../evidence-log');
const { ChatStore } = require('../chat-store');
const { RecentParallelSources } = require('../source-excerpt');
const { mapKernelCall, KERNEL_TOOLS } = require('../unit-kernel-tools');

test('host-assisted clipper supports excerpt, start_text+end_text span, and contains phrase without rewriting', () => {
  const sourceText = [
    'Grant Opportunity Announcement: Microphysiological Lung Models',
    'Sponsor: National Center for Advancing Translational Sciences (NCATS)',
    'Award Ceiling: $750,000 per year for up to 3 years. Closing Date: February 14, 2027.',
    'Eligible applicants include accredited universities and non-profit research institutes.'
  ].join('\n');

  const exact = clipFromSourceText(sourceText, {
    excerpt: 'Award Ceiling: $750,000 per year for up to 3 years.'
  });
  assert.ok(exact);
  assert.equal(exact.mode, 'excerpt');
  assert.equal(exact.excerpt, 'Award Ceiling: $750,000 per year for up to 3 years.');

  const span = clipFromSourceText(sourceText, {
    startText: 'Award Ceiling:',
    endText: 'February 14, 2027.'
  });
  assert.ok(span);
  assert.equal(span.mode, 'span');
  assert.equal(span.excerpt, 'Award Ceiling: $750,000 per year for up to 3 years. Closing Date: February 14, 2027.');

  const around = clipFromSourceText(sourceText, {
    contains: 'accredited universities'
  });
  assert.ok(around);
  assert.equal(around.mode, 'contains');
  assert.equal(around.excerpt, 'Eligible applicants include accredited universities and non-profit research institutes.');
});

test('clipFromPage can clip from control labels and rejects oversized spans cleanly', () => {
  const page = {
    url: 'https://example.org/listing',
    title: 'Sample Listing',
    text: 'Header\n' + 'word '.repeat(500) + 'Tail',
    controlLabels: ['Quantity: 3 Tickets · $62.01 each (fees included)']
  };
  const labelHit = clipFromPage(page, { contains: '3 Tickets' });
  assert.ok(labelHit);
  assert.equal(labelHit.sourceField, 'control_label');
  assert.match(labelHit.excerpt, /3 Tickets/);

  const tooLong = clipFromPage(page, { startText: 'Header', endText: 'Tail', maxChars: MAX_EXCERPT_CHARS });
  assert.ok(tooLong && tooLong.error);
  assert.match(tooLong.error, /limit/i);
});

test('privacy and security safeguards scrub sensitive URL params, block auth/checkout pages, and block secrets', () => {
  const cleaned = sanitizeEvidenceUrl('https://grants.gov/search-results?oppId=12345&access_token=SECRET999&api_key=abc&utm_source=email');
  assert.equal(cleaned, 'https://grants.gov/search-results?oppId=12345&utm_source=email');
  assert.equal(
    canonicalizeEvidenceUrl('https://www.grants.gov/search-results/?utm_source=email&oppId=12345#details'),
    'https://grants.gov/search-results?oppId=12345'
  );

  assert.equal(isSensitiveEvidenceUrl('https://example.com/login'), true);
  assert.equal(isSensitiveEvidenceUrl('https://shop.example.com/checkout/payment'), true);
  assert.equal(isSensitiveEvidenceUrl('https://grants.gov/search-results-detail/355001'), false);

  assert.throws(() => buildEvidenceRecord({
    url: 'https://example.com/account/login',
    excerpt: 'Sign in to continue',
    note: 'Login page'
  }), /sensitive authentication/i);

  assert.throws(() => buildEvidenceRecord({
    url: 'https://example.com/docs',
    excerpt: 'Use key sk-1234567890abcdefghijklmnop123456 to authenticate.',
    note: 'Leaked key'
  }), /secret or credential/i);
});

test('ChatStore persists, deduplicates, separates originalEvidence from editable whyCollected, and searches across projects after restart', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lumen-ev-test-'));
  try {
    const store1 = await new ChatStore(dir).load();
    const chatA = await store1.create();
    await store1.updateProject(chatA.id, { name: 'Lung MPS Grants', goal: 'Find active NIH/NCATS grants' });

    const first = await store1.addEvidence(chatA.id, {
      url: 'https://www.grants.gov/opportunity/355001?utm_source=newsletter',
      title: 'NCATS Tissue Chips RFA',
      excerpt: 'Award ceiling is $750,000 direct costs per year.',
      note: 'Confirms annual direct-cost cap.',
      capturedBy: 'agent'
    });
    assert.equal(first.ref, 'EV-01');
    assert.equal(first.duplicate, false);
    assert.equal(first.projectName, 'Lung MPS Grants');
    assert.equal(first.originalEvidence, 'Award ceiling is $750,000 direct costs per year.');
    assert.equal(first.whyCollected, 'Confirms annual direct-cost cap.');

    // Duplicate on canonical URL (www + trailing slash + utm removed) + same text -> deduplicated, new note merged
    const dup = await store1.addEvidence(chatA.id, {
      url: 'https://grants.gov/opportunity/355001/',
      title: 'NCATS Tissue Chips RFA',
      excerpt: 'Award ceiling is $750,000   direct costs per year.',
      note: 'Also relevant for Year 2 budget.'
    });
    assert.equal(dup.duplicate, true);
    assert.equal(dup.noteUpdated, true);
    assert.equal(dup.ref, 'EV-01');
    assert.equal(dup.id, first.id);
    assert.match(dup.whyCollected, /Confirms annual direct-cost cap\./);
    assert.match(dup.whyCollected, /Also relevant for Year 2 budget\./);
    assert.equal(dup.originalEvidence, 'Award ceiling is $750,000 direct costs per year.');

    // Updating interpretation note leaves originalEvidence strictly immutable
    const updated = await store1.updateEvidenceNote(chatA.id, 'EV-01', 'Primary budget anchor for proposal.');
    assert.equal(updated.whyCollected, 'Primary budget anchor for proposal.');
    assert.equal(updated.originalEvidence, 'Award ceiling is $750,000 direct costs per year.');

    // Second project with user-clipped evidence
    const chatB = await store1.create();
    await store1.updateProject(chatB.id, { name: 'Cape Hatteras History' });
    const userClip = await store1.addEvidence(chatB.id, {
      url: 'https://www.nps.gov/caha/planyourvisit/chls.htm',
      title: 'Cape Hatteras Light Station',
      excerpt: 'At 198.49 feet from the bottom of the foundation to the top of the pinnacle, it is the tallest brick lighthouse in the United States.',
      note: 'Height verification for 3D scale',
      capturedBy: 'user'
    });
    assert.equal(userClip.ref, 'EV-01');
    assert.equal(userClip.capturedBy, 'user');

    // Simulate full application restart (new ChatStore instance reading from disk)
    const store2 = await new ChatStore(dir).load();
    const chatAEvidence = await store2.listEvidence({ chatId: chatA.id, scope: 'chat' });
    assert.equal(chatAEvidence.length, 1);
    assert.equal(chatAEvidence[0].ref, 'EV-01');
    assert.equal(chatAEvidence[0].projectName, 'Lung MPS Grants');

    const crossSearch = await store2.searchEvidence({ chatId: chatB.id, scope: 'all', query: '750,000 direct costs' });
    assert.equal(crossSearch.total, 1);
    assert.equal(crossSearch.records[0].projectName, 'Lung MPS Grants');

    const domainSearch = await store2.searchEvidence({ chatId: chatA.id, scope: 'all', domain: 'nps.gov' });
    assert.equal(domainSearch.total, 1);
    assert.equal(domainSearch.records[0].projectName, 'Cape Hatteras History');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('exportEvidence produces valid Markdown, RFC-escaped CSV, and structured JSON', () => {
  const sample = [
    {
      id: 'id-1',
      ref: 'EV-01',
      projectName: 'Lung MPS Grants',
      originalEvidence: 'Line 1, with "quotes"\nLine 2',
      whyCollected: 'Shows direct-cost cap',
      url: 'https://grants.gov/opportunity/355001',
      pageTitle: 'NCATS RFA',
      section: 'Award Information',
      collectedAt: '2026-12-08T12:00:00.000Z',
      sourceType: 'source_page',
      capturedBy: 'user'
    }
  ];

  const md = exportEvidence(sample, 'markdown', { title: 'Test Export' });
  assert.equal(md.ext, 'md');
  assert.match(md.content, /## \[EV-01\] NCATS RFA/);
  assert.match(md.content, /\*\*Project:\*\* Lung MPS Grants/);
  assert.match(md.content, /> Line 1, with "quotes"/);
  assert.match(md.content, /\*\*Why Collected \/ Interpretation:\*\* Shows direct-cost cap/);

  const csv = exportEvidence(sample, 'csv');
  assert.equal(csv.ext, 'csv');
  assert.match(csv.content, /^Ref,Project,Original Evidence,Why Collected,Source URL,Page Title,Section,Collected At,Source Type,Captured By\r\n/);
  assert.match(csv.content, /"Line 1, with ""quotes""\nLine 2"/);

  const json = exportEvidence(sample, 'json');
  assert.equal(json.ext, 'json');
  const parsed = JSON.parse(json.content);
  assert.equal(parsed.count, 1);
  assert.equal(parsed.evidence[0].ref, 'EV-01');
  assert.equal(parsed.evidence[0].originalEvidence, 'Line 1, with "quotes"\nLine 2');
  assert.equal(parsed.evidence[0].whyCollected, 'Shows direct-cost cap');
});

test('RecentParallelSources.listForChat prioritizes matching URLs and supports host clipping after navigation', () => {
  const cache = new RecentParallelSources();
  cache.record({ chatId: 'c1', url: 'https://sam.gov/opp/aaa', title: 'SAM Opp A', text: 'Solicitation W81XWH-26-R-0001 closes Jan 30, 2027.' });
  cache.record({ chatId: 'c1', url: 'https://herox.com/LungChip', title: 'HeroX Lung Chip', text: 'Total prize purse: $500,000 USD for airway tissue models.' });
  cache.record({ chatId: 'c2', url: 'https://other.org/page', title: 'Other Chat', text: 'Should not leak across chats.' });

  const prioritized = cache.listForChat({ chatId: 'c1', url: 'sam.gov/opp/aaa' });
  assert.equal(prioritized.length, 2);
  assert.equal(prioritized[0].url, 'https://sam.gov/opp/aaa');
  const clipped = clipFromPage(prioritized[0], { startText: 'Solicitation', endText: '2027.' });
  assert.equal(clipped.excerpt, 'Solicitation W81XWH-26-R-0001 closes Jan 30, 2027.');
});

test('evidence kernel tool maps host-assisted record, search, list, and update_note cleanly', () => {
  const schema = KERNEL_TOOLS.find(t => t.function.name === 'evidence');
  assert.ok(schema);
  assert.ok(schema.function.parameters.properties.action.enum.includes('search'));
  assert.ok(schema.function.parameters.properties.action.enum.includes('update_note'));

  const recSpan = mapKernelCall('evidence', {
    action: 'record',
    start_text: 'Award Ceiling:',
    end_text: '3 years.',
    note: 'Funding cap',
    url: 'grants.gov/opp/1',
    project_name: 'Lung Grants'
  });
  assert.equal(recSpan.toolName, 'record_evidence');
  assert.equal(recSpan.toolArgs.start_text, 'Award Ceiling:');
  assert.equal(recSpan.toolArgs.end_text, '3 years.');
  assert.equal(recSpan.toolArgs.project_name, 'Lung Grants');

  const search = mapKernelCall('evidence', {
    action: 'search',
    query: 'airway lung',
    scope: 'all',
    domain: 'grants.gov',
    limit: 10
  });
  assert.equal(search.toolName, 'search_evidence');
  assert.equal(search.toolArgs.scope, 'all');
  assert.equal(search.toolArgs.domain, 'grants.gov');

  const upd = mapKernelCall('evidence', {
    action: 'update_note',
    ref: 'EV-02',
    note: 'Updated relevance note'
  });
  assert.equal(upd.toolName, 'update_evidence_note');
  assert.equal(upd.toolArgs.ref, 'EV-02');
  assert.equal(upd.toolArgs.note, 'Updated relevance note');
});

test('computeEvidenceFingerprint normalizes punctuation, whitespace, and URL tracking params consistently', () => {
  const a = computeEvidenceFingerprint(
    'https://www.Example.com/paper/?utm_medium=social&id=42#sec2',
    '“Airway–lung”   organotypic\nmodels'
  );
  const b = computeEvidenceFingerprint(
    'https://example.com/paper?id=42',
    '"airway-lung" organotypic models'
  );
  assert.equal(a, b);
});
