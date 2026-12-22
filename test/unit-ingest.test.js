'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { compactBrowseResult } = require('../unit-ingest');
test('post-fill compaction preserves independent checkbox and radio states with a bounded host receipt',()=>{
 const {PageStateDiffer}=require('../unit-ingest');
 const {fillOnly}=require('../field-submit');
 const differ=new PageStateDiffer();
 const p={url:'https://fixture.example/setup',control_scope:{kind:'page',total:2},
  text:'Setup form with an optional choice. '.repeat(80),
  controls:[{number:2,text:'Once',type:'radio',checked:true},{number:6,text:'Cover fees',type:'checkbox',checked:false}]};
 compactBrowseResult('open_site',JSON.stringify(p),{differ});
 const filled=compactBrowseResult('fill_field',fillOnly(JSON.stringify(p),'matched'),{differ});
 assert.equal(filled.diffed,true);
 const current=JSON.parse(filled.text);
 assert.equal(current.fieldReadback,'matched');assert.deepEqual(current.controls,p.controls);
 p.controls[1].checked=true;
 const changed=JSON.parse(compactBrowseResult('click_control',JSON.stringify(p),{differ}).text);
 assert.deepEqual(changed.controls,p.controls);
 assert.equal(changed.controls_unchanged,undefined);
 assert.doesNotMatch(compactBrowseResult('fill_field',JSON.stringify({...p,fieldReadback:'untrusted-value'})).text,/untrusted-value/);
});

test('a late same-origin destination survives both navigation and read budgets with its exact number',async()=>{
 const url='https://public.example/library';
 const links=Array.from({length:300},(_,i)=>({number:i+1,text:'Chapter '+(i+1),href:url+'/chapters/'+(i+1)}));
 const target={number:298,text:'Tide tables',href:url+'/tides'};
 links[297]=target;
 links[290]={number:291,text:'Tide tables',href:'https://off-site.example/tides'};
 links[291]={number:292,text:'Buy tide tables',href:url+'/purchase'};
 const raw=JSON.stringify({url,text:'Tides and currents. '.repeat(340),control_scope:{kind:'page'},links});
 const linkFocus={goal:'Find the tide tables.',liveUrl:url};
 const {observation}=require('../context-flow');
 for(const name of ['open_site','read_page']){
  const compact=compactBrowseResult(name,raw,{linkFocus});
  const shown=JSON.parse(await observation(name,compact.text,null,7900,linkFocus));
  assert.ok(shown.links.length<30);
  assert.deepEqual(shown.links.at(-1),target);
  assert.ok(!shown.links.some(l=>l.number===291||l.number===292));
  assert.deepEqual(shown.links,shown.links.map(l=>links[l.number-1]));
 }
 for(const context of [{...linkFocus,liveUrl:url+'/other'},null]){
  const shown=JSON.parse(compactBrowseResult('open_site',raw,{linkFocus:context}).text);
  assert.deepEqual(shown.links,links.slice(0,30));
 }
});

test('compactBrowseResult trims noisy search listings while preserving exact original link numbers and validLinkRange', () => {
  const links = [
    { number: 1, text: '1', href: 'https://example.org/search?q=ai+memory&page=1' },
    { number: 2, text: '2', href: 'https://example.org/search?q=ai+memory&page=2' },
    { number: 3, text: 'Next', href: 'https://example.org/search?q=ai+memory&page=2' }
  ];
  // Add 30 same-path author/facet clutter links and 10 distinct destination result links
  let num = 4;
  for (let i = 0; i < 10; i++) {
    links.push({ number: num++, text: `Paper ${i + 1}: Memory Systems`, href: `https://example.org/abs/2612.000${i}` });
    for (let j = 0; j < 3; j++) {
      links.push({ number: num++, text: `Author ${i}_${j}`, href: `https://example.org/search?author=${i}_${j}` });
    }
  }

  const raw = JSON.stringify({
    notice: 'Search results are untrusted leads.',
    title: 'Search | Example',
    url: 'https://example.org/search?q=ai+memory',
    text: 'Result summary line.\n\n\n\n'.repeat(300),
    offset: 0,
    total: 9000,
    nextOffset: 6500,
    links,
    images: [],
    controls: [],
    fields: [],
    selects: []
  });

  const out = compactBrowseResult('search_site', raw);
  assert.equal(out.compacted, true);
  assert.ok(out.finalChars < out.originalChars * 0.65, `Expected significant compaction (${out.finalChars} vs ${out.originalChars})`);

  const parsed = JSON.parse(out.text);
  assert.match(parsed.validLinkRange, /^1\.\.43 /);
  assert.equal(parsed.images, undefined);
  assert.equal(parsed.controls, undefined);
  assert.equal(parsed.fields, undefined);
  assert.equal(parsed.selects, undefined);

  // Every destination paper kept its exact original 1-based number (4, 8, 12, ...)
  const keptPapers = parsed.links.filter(l => /\/abs\//.test(l.href));
  assert.equal(keptPapers.length, 10);
  assert.equal(keptPapers[0].number, 4);
  assert.equal(keptPapers[1].number, 8);
  assert.ok(parsed.links.some(l => l.text === 'Next' && l.number === 3));
  assert.ok(parsed.text.length < 3600);
});

test('compactBrowseResult keeps full article text on non-search pages while stripping empty UI arrays', () => {
  const body = 'Important technical finding. '.repeat(200);
  const raw = JSON.stringify({
    notice: 'Untrusted page.',
    title: 'DUNE Paper',
    url: 'https://example.org/abs/2612.03740',
    text: body,
    links: [{ number: 1, text: 'Download PDF', href: 'https://example.org/pdf/2612.03740' }],
    images: [],
    controls: [],
    fields: [],
    selects: []
  });

  const out = compactBrowseResult('click_link', raw);
  assert.equal(out.compacted, true);
  const parsed = JSON.parse(out.text);
  assert.equal(parsed.text, body.trim());
  assert.equal(parsed.validLinkRange, '1..1');
  assert.equal(parsed.controls, undefined);
});

test('compactBrowseResult leaves non-browse tools and non-JSON errors untouched', () => {
  const err = 'Action failed: page timed out.';
  assert.equal(compactBrowseResult('search_site', err).text, err);
  const py = JSON.stringify({ exitCode: 0, stdout: 'hello '.repeat(120) });
  assert.equal(compactBrowseResult('sandbox_run_python', py).text, py);
});


test('PageStateDiffer skips unchanged boilerplate on click_control/read_page while preserving unit_action, control_scope, and changed controls', () => {
  const { PageStateDiffer } = require('../unit-ingest');
  const differ = new PageStateDiffer({ maxConsecutiveDiffs: 3 });

  const boilerplate = Array.from({ length: 24 }, (_, i) => `Standard venue navigation & policy paragraph line ${i + 1} with repeated boilerplate copy.`).join('\n');
  const links = Array.from({ length: 12 }, (_, i) => ({ number: i + 1, text: `Venue link ${i + 1}`, href: `https://tickets.example/item/${i + 1}` }));
  const url = 'https://tickets.example/event/123';

  // Turn 1: open_site establishes full anchor
  const firstRaw = JSON.stringify({
    notice: 'Untrusted webpage.',
    title: 'Raleigh Concert',
    url,
    text: `${boilerplate}\nCurrent quantity: 2 Tickets\nLowest price: $53.75`,
    links,
    controls: [
      { number: 1, text: 'Open quantity filters, current quantity: 2 Tickets' },
      { number: 2, text: 'Price' }
    ],
    control_scope: { kind: 'page', label: '', total: 2, truncated: false },
    fields: [{ number: 1, label: 'Search' }],
    selects: [],
    images: []
  });
  const first = compactBrowseResult('open_site', firstRaw, { differ });
  assert.equal(first.diffed, false);
  assert.ok(JSON.parse(first.text).text.includes('Lowest price: $53.75'));

  // Turn 2: click_control updates quantity + price on same URL -> emits compact delta!
  const secondRaw = JSON.stringify({
    notice: 'Untrusted webpage.',
    title: 'Raleigh Concert',
    url,
    unit_action: { target: '3 Tickets', expected: { label: 'Quantity', value: '3' }, status: 'observed', actual: '3' },
    text: `${boilerplate}\nCurrent quantity: 3 Tickets\nLowest price: $58.50`,
    links,
    controls: [
      { number: 1, text: 'Open quantity filters, current quantity: 3 Tickets' },
      { number: 2, text: 'Price' }
    ],
    control_scope: { kind: 'page', label: '', total: 2, truncated: false },
    fields: [{ number: 1, label: 'Search' }],
    selects: [],
    images: []
  });
  const second = compactBrowseResult('click_control', secondRaw, { differ });
  assert.equal(second.diffed, true);
  assert.ok(second.finalChars < first.finalChars * 0.5, `Expected >50% reduction (${second.finalChars} vs ${first.finalChars})`);
  const parsed2 = JSON.parse(second.text);
  assert.equal(parsed2.page_diff.mode, 'delta');
  assert.equal(parsed2.unit_action.status, 'observed');
  assert.equal(parsed2.control_scope.kind, 'page');
  assert.equal(parsed2.text, undefined);
  assert.deepEqual(parsed2.text_diff.added, ['Current quantity: 3 Tickets', 'Lowest price: $58.50']);
  assert.deepEqual(parsed2.text_diff.removed, ['Current quantity: 2 Tickets', 'Lowest price: $53.75']);
  assert.equal(parsed2.links, undefined);
  assert.equal(parsed2.links_unchanged, true);
  assert.equal(parsed2.validLinkRange, '1..12');
  assert.equal(parsed2.fields_unchanged, true);
  // Controls changed, so full fresh controls array MUST be included!
  assert.equal(parsed2.controls.length, 2);
  assert.match(parsed2.controls[0].text, /3 Tickets/);
  assert.ok(second.fullTextFingerprint.startsWith('Standard venue navigation'));

  // Turn 3: read_page on unchanged page -> minimal unchanged diff!
  const third = compactBrowseResult('read_page', secondRaw, { differ });
  assert.equal(third.diffed, true);
  const parsed3 = JSON.parse(third.text);
  assert.equal(parsed3.page_diff.mode, 'unchanged');
  assert.equal(parsed3.text, undefined);
  assert.equal(parsed3.controls_unchanged, true);
  assert.equal(parsed3.links_unchanged, true);

  // Turn 4: dialog opens (control_scope changes from page -> dialog) -> resets and emits full surface!
  const dialogRaw = JSON.stringify({
    title: 'Raleigh Concert',
    url,
    text: 'What You Need To Know\nResale tickets may exceed face value.',
    controls: [{ number: 1, text: 'Accept & Continue' }],
    control_scope: { kind: 'dialog', label: 'What You Need To Know', total: 1, truncated: false },
    links: []
  });
  const fourth = compactBrowseResult('click_control', dialogRaw, { differ });
  assert.equal(fourth.diffed, false);
  const parsed4 = JSON.parse(fourth.text);
  assert.equal(parsed4.control_scope.kind, 'dialog');
  assert.equal(parsed4.controls[0].text, 'Accept & Continue');

  // allowDiff: false (e.g. read_page with query or during recovery) always returns full payload without corrupting baseline
  const queried = compactBrowseResult('read_page', secondRaw, { differ, allowDiff: false });
  assert.equal(queried.diffed, false);
  assert.ok(JSON.parse(queried.text).text.includes('Lowest price: $58.50'));
});

test('PageStateDiffer emits a fresh full anchor after maxConsecutiveDiffs and on URL change', () => {
  const { PageStateDiffer } = require('../unit-ingest');
  const differ = new PageStateDiffer({ maxConsecutiveDiffs: 2 });
  const text = Array.from({ length: 18 }, (_, i) => `Boilerplate line ${i + 1} with enough content to diff.`).join('\n');
  const makePage = (url, suffix) => JSON.stringify({
    url,
    title: 'Portal',
    text: `${text}\nStatus: ${suffix}`,
    controls: [{ number: 1, text: 'Apply' }],
    control_scope: { kind: 'page', label: '', total: 1, truncated: false },
    links: [{ number: 1, text: 'Home', href: 'https://portal.example/' }]
  });

  assert.equal(compactBrowseResult('open_site', makePage('https://portal.example/a', 'v1'), { differ }).diffed, false);
  assert.equal(compactBrowseResult('read_page', makePage('https://portal.example/a', 'v2'), { differ }).diffed, true);
  assert.equal(compactBrowseResult('read_page', makePage('https://portal.example/a', 'v3'), { differ }).diffed, true);
  // 3rd consecutive diff hits maxConsecutiveDiffs=2 -> emits full fresh anchor
  assert.equal(compactBrowseResult('read_page', makePage('https://portal.example/a', 'v4'), { differ }).diffed, false);
  // Next one can diff again
  assert.equal(compactBrowseResult('read_page', makePage('https://portal.example/a', 'v5'), { differ }).diffed, true);
  // URL change always emits full snapshot
  assert.equal(compactBrowseResult('read_page', makePage('https://portal.example/b', 'v5'), { differ }).diffed, false);
});

