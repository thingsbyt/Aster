'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { SHELVES, STABILITIES, SOURCE_TYPES, inferSourceType, containsSecret, UnitLibrary, compileRoutineFromSteps, matchRoutine } = require('../unit-library');
const DAY = 86400000;
async function fixture(t) {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'unit-library-test-'));
  t.after(() => fs.rm(folder, { recursive: true, force: true }));
  let clock = Date.parse('2026-01-01T00:00:00.000Z');
  const library = await new UnitLibrary(folder, { now: () => clock }).load();
  return { folder, library, advance: days => { clock += days * DAY; } };
}
const entry = (patch = {}) => ({ shelf: 'reference', title: 'A documented fact', content: 'Two plus two equals four.', stability: 'stable', provenance: 'User supplied arithmetic', ...patch });
function compiled(patch = {}) {
  return compileRoutineFromSteps({ name: 'Set hotel guests', description: 'Choose the hotel guest count', domains: ['hotel.example'], steps: [{ intent: 'Set guests', query: { role: 'button', name: 'Guests', x: 120, y: 30, buttonNumber: 42 }, expectedLabel: '5 guests', verify: { label: 'Guests', value: '5 guests' }, x: 120, y: 30, buttonNumber: 42 }], ...patch });
}

test('exports four shelves, three tiers and six provenance source types', () => {
  assert.deepEqual(SHELVES, ['reference', 'routine', 'lesson', 'context']);
  assert.deepEqual(STABILITIES, ['stable', 'evolving', 'ephemeral']);
  assert.deepEqual(SOURCE_TYPES, ['user', 'wikipedia', 'arxiv', 'web', 'teach', 'verified_run']);
});
test('infers sources using hostname boundaries and HTTP schemes', () => {
  for (const [url, expected] of [['https://en.wikipedia.org/wiki/Pluto', 'wikipedia'], ['https://wikipedia.org', 'wikipedia'], ['https://arxiv.org/abs/1234', 'arxiv'], ['https://export.arxiv.org/a', 'arxiv'], ['https://wikipedia.org.attacker.test', 'web'], ['https://notarxiv.org', 'web'], ['https://example.com', 'web'], ['file:///arxiv.org', 'user'], ['', 'user'], ['user', 'user']]) assert.equal(inferSourceType(url), expected);
});
test('shelves every valid shelf with provenance and timestamp', async t => {
  const { library } = await fixture(t);
  for (const shelf of SHELVES) {
    const saved = await library.shelve(shelf === 'routine' ? compiled() : entry({ shelf }));
    assert.equal(saved.shelf, shelf); assert.equal(saved.freshness, 'fresh');
    assert.equal(saved.verifiedAt, '2026-01-01T00:00:00.000Z');
    assert.ok(saved.provenance);
  }
  assert.deepEqual(library.stats(), { total: 4, byShelf: { reference: 1, routine: 1, lesson: 1, context: 1 }, needsRecheck: 0 });
});
test('stores user, Wikipedia, arXiv, teach and verified_run provenance', async t => {
  const { library } = await fixture(t);
  for (const [provenance, sourceType] of [['User observation', 'user'], ['https://en.wikipedia.org/wiki/Pluto', 'wikipedia'], [{ url: 'https://arxiv.org/abs/2401.12345', note: 'Read methodology' }, 'arxiv']]) {
    const saved = await library.shelve(entry({ provenance }));
    assert.equal(saved.sourceType, sourceType); assert.deepEqual(saved.provenance, provenance);
  }
  assert.equal((await library.shelve(entry({ sourceType: 'teach' }))).sourceType, 'teach');
  assert.equal((await library.shelve(compiled())).sourceType, 'verified_run');
});
test('rejects ephemeral facts with actionable guidance on all shelves', async t => {
  const { library } = await fixture(t);
  for (const shelf of SHELVES) await assert.rejects(library.shelve(entry({ shelf, stability: 'ephemeral' })), /Volatile live facts.*routine or reference source/);
  assert.equal(library.stats().total, 0);
});
test('stable knowledge stays fresh at 365 days unless manually flagged', async t => {
  const { library, advance } = await fixture(t);
  const saved = await library.shelve(entry()); advance(365);
  assert.deepEqual(library.computeFreshness(library.get(saved.id)), { freshness: 'fresh', ageDays: 365, reverifyHint: null });
  assert.equal((await library.flagStale(saved.id, 'Source correction')).freshness, 'needs_recheck');
});
test('evolving reference transitions fresh to aging at 75 percent to stale at deadline', async t => {
  const { library, advance } = await fixture(t);
  const saved = await library.shelve(entry({ stability: 'evolving', staleAfterDays: 10 }));
  advance(7.49); assert.equal(library.get(saved.id).freshness, 'fresh');
  advance(0.01); assert.equal(library.get(saved.id).freshness, 'aging');
  assert.ok(library.get(saved.id).reverifyHint);
  advance(2.5); assert.equal(library.get(saved.id).freshness, 'needs_recheck');
  assert.equal(library.stats().needsRecheck, 1);
});
test('default freshness windows are reference=14 routine=30 lesson=7 context=30', async t => {
  const { library, advance } = await fixture(t);
  const saved = {};
  for (const shelf of SHELVES) saved[shelf] = await library.shelve(shelf === 'routine' ? compiled() : entry({ shelf, stability: 'evolving' }));
  advance(7); assert.equal(library.get(saved.lesson.id).freshness, 'needs_recheck'); assert.equal(library.get(saved.reference.id).freshness, 'fresh');
  advance(7); assert.equal(library.get(saved.reference.id).freshness, 'needs_recheck'); assert.equal(library.get(saved.context.id).freshness, 'fresh');
  advance(16); for (const e of Object.values(saved)) assert.equal(library.get(e.id).freshness, 'needs_recheck');
});
test('flagging and verification reset freshness and safely merge patches', async t => {
  const { library, advance } = await fixture(t);
  const saved = await library.shelve(entry({ stability: 'evolving' })); advance(40);
  const flagged = await library.flagStale(saved.id, 'Pluto classification needs a source check');
  assert.equal(flagged.needsReverify, true); assert.match(flagged.reverifyHint, /Pluto/);
  const verified = await library.markVerified(saved.id, { content: 'Rechecked source content', provenance: { url: 'https://example.org/source' } });
  assert.equal(verified.freshness, 'fresh'); assert.equal(verified.ageDays, 0); assert.equal(verified.needsReverify, undefined); assert.equal(verified.staleReason, undefined);
  assert.equal(verified.content, 'Rechecked source content'); assert.deepEqual(verified.provenance, { url: 'https://example.org/source' });
  assert.equal(await library.flagStale('missing', 'why'), null); assert.equal(await library.markVerified('missing'), null);
});
test('freshness handles invalid dates and future clocks conservatively', async t => {
  const { library } = await fixture(t);
  assert.equal(library.computeFreshness({ shelf: 'reference', stability: 'stable', verifiedAt: 'invalid' }).freshness, 'needs_recheck');
  assert.equal(library.computeFreshness({ shelf: 'reference', stability: 'evolving', verifiedAt: '2027-01-01T00:00:00Z' }).ageDays, 0);
});
test('detects API keys, bearer values, passwords, cards and SSNs without blocking math', () => {
  for (const secret of ['sk-abcdefghijklmnop123456789', 'ghp_abcdefghijklmnopqrstuvwxyz123', 'AKIAABCDEFGHIJKLMNOP', 'Authorization: Bearer abcdefghijklmnop', 'password: hunter2', 'my password is hunter2', 'api_key=abcdefghi', '4111 1111 1111 1111', '4111111111111111', '123-45-6789']) assert.equal(containsSecret(secret), true, secret);
  for (const plain of ['2+2 = 4', 'The password field should be left empty.', 'Read the API key documentation.', 'Paper published in 2024', '12345678-1234-4123-8123-123456789012']) assert.equal(containsSecret(plain), false, plain);
});
test('secrets cannot be saved in any field, past truncation, or verification patch', async t => {
  const { library } = await fixture(t);
  for (const content of ['password=hunter2', 'sk-abcdefghijklmnop123456789', '4111 1111 1111 1111', 'x'.repeat(60001) + ' password=secret']) await assert.rejects(library.shelve(entry({ content })), /Secrets/);
  for (const patch of [{ title: 'password=hunter2' }, { tags: ['password=hunter2'] }, { provenance: { note: 'password=hunter2' } }]) await assert.rejects(library.shelve(entry(patch)), /Secrets/);
  const saved = await library.shelve(entry());
  await assert.rejects(library.markVerified(saved.id, { content: 'password=secret' }), /Secrets/);
  assert.equal(library.get(saved.id).content, entry().content);
});
test('validates shelves, tiers, text, provenance, source types and expiry strictly', async t => {
  const { library } = await fixture(t);
  for (const patch of [{ shelf: 'unknown' }, { stability: 'unknown' }, { title: '   ' }, { content: '' }, { title: 12 }, { provenance: '' }, { provenance: {} }, { sourceType: 'imagined' }, { staleAfterDays: 0 }, { staleAfterDays: '14' }, { tags: 'not an array' }]) await assert.rejects(library.shelve(entry(patch)));
  assert.equal(library.stats().total, 0);
});
test('strips control characters, bounds Unicode safely and returns detached clones', async t => {
  const { library } = await fixture(t);
  const saved = await library.shelve(entry({ title: '\u0000Math\u0007', content: '😀'.repeat(60002), tags: ['math'] }));
  assert.equal(saved.title, 'Math'); assert.equal(Array.from(saved.content).length, 60000);
  saved.tags.push('changed'); assert.deepEqual(library.get(saved.id).tags, ['math']);
  library.list()[0].provenance = 'changed'; assert.equal(library.get(saved.id).provenance, entry().provenance);
});
test('enforces 500 entries, allows replacing an existing ID, and removes safely', async t => {
  const { library } = await fixture(t);
  const first = await library.shelve(entry());
  // Populate valid entries in memory to avoid 500 redundant disk writes.
  const record = library.data.entries[0];
  for (let i = 1; i < 500; i++) library.data.entries.push({ ...structuredClone(record), id: 'entry-' + i });
  await assert.rejects(library.shelve(entry()), /500/);
  await library.shelve(entry({ id: first.id, title: 'Updated' })); assert.equal(library.get(first.id).title, 'Updated');
  assert.equal(await library.remove(first.id), true); assert.equal(await library.remove(first.id), false); assert.equal(library.get(first.id), null);
});
test('list filters shelf, tags, domain, stability and newest verification', async t => {
  const { library, advance } = await fixture(t);
  const older = await library.shelve(entry({ title: 'Space history', tags: ['Pluto'], domains: ['https://en.wikipedia.org/wiki/Pluto'] })); advance(1);
  const newer = await library.shelve(entry({ shelf: 'lesson', title: 'Planet research', stability: 'evolving', domains: ['example.org'] }));
  assert.deepEqual(library.list().map(e => e.id), [newer.id, older.id]);
  assert.equal(library.list({ query: 'pluto', domain: 'en.wikipedia.org', stability: 'stable' })[0].id, older.id);
  assert.equal(library.list({ shelf: 'lesson' }).length, 1); assert.equal(library.list({ domain: 'bad.example' }).length, 0);
});
test('search ranks title/tag matches, returns snippets, totals and recheck notices', async t => {
  const { library, advance } = await fixture(t);
  await library.shelve(entry({ title: 'Other', content: 'Pluto dwarf classification', stability: 'evolving' }));
  const hit = await library.shelve(entry({ title: 'Pluto', tags: ['classification'], content: 'A dated reference', domains: ['space.example'] })); advance(15);
  const found = library.search({ query: 'Pluto classification', limit: 1 });
  assert.equal(found.total, 2); assert.equal(found.results.length, 1); assert.equal(found.results[0].id, hit.id); assert.ok(found.results[0].snippet);
  assert.match(library.search({ query: 'dwarf' }).notice, /re-verification/);
  assert.equal(library.search({ query: 'notfound' }).total, 0);
  assert.equal(library.search({ domain: 'space.example' }).total, 1);
  assert.throws(() => library.search({ limit: -1 }));
});
test('compiler strips volatile button IDs/coordinates and parameterizes count receipts', () => {
  const result = compiled();
  assert.equal(result.shelf, 'routine'); assert.equal(result.stability, 'evolving');
  assert.deepEqual(result.routine.parameters, [{ name: 'count', type: 'number', example: 5 }]);
  assert.equal(result.routine.steps[0].expectedLabelTemplate, '{count} guests');
  assert.equal(result.routine.steps[0].verifyTemplate, 'Guests: {count} guests');
  assert.deepEqual(result.routine.steps[0].query, { role: 'button', name: 'Guests' });
  assert.deepEqual(result.routine.redLines, ['purchase', 'submit', 'download', 'message']);
  assert.doesNotMatch(JSON.stringify(result), /120|42|buttonNumber|"x"|"y"/);
});
test('compiler cleans volatile IDs embedded in strings and preserves exact static labels', () => {
  const result = compiled({ steps: [{ intent: 'Open menu', query: 'button 77 Guests x=150 y=200', expectedLabel: 'Guests' }, { intent: 'Open settings', query: { role: 'button', name: 'Settings', id: 'strw-42' }, expectedLabel: 'Settings' }] });
  assert.equal(result.routine.steps[0].query, 'Guests');
  assert.equal(result.routine.steps[1].expectedLabelTemplate, 'Settings'); assert.deepEqual(result.routine.parameters, []);
  assert.doesNotMatch(JSON.stringify(result), /77|150|200|strw/);
});
test('compiler parameterizes English counts and quoted values', () => {
  const result = compiled({ steps: [{ intent: 'Choose guests', query: 'Guests', expectedLabel: 'five guests' }, { intent: 'Choose destination', query: 'Destination', expectedLabel: 'Destination "Paris"', verify: { label: 'Destination', value: '"Paris"' } }] });
  assert.deepEqual(result.routine.parameters, [{ name: 'count', type: 'number', example: 5 }, { name: 'value', type: 'string', example: 'Paris' }]);
  assert.equal(result.routine.steps[1].expectedLabelTemplate, 'Destination {value}');
});
test('routine shelf validates semantic structure and rejects coordinates and volatile IDs', async t => {
  const { library } = await fixture(t);
  const good = compiled();
  const saved = await library.shelve(good); assert.equal(saved.routine.steps[0].query.name, 'Guests');
  for (const patch of [{ x: 1 }, { y: 2 }, { buttonNumber: 17 }, { query: { x: 1, y: 2 } }, { query: 'button 22' }, { query: 'button number 22' }, { query: 'button[22]' }, { expectedLabelTemplate: 'element #13' }]) {
    const bad = structuredClone(good); Object.assign(bad.routine.steps[0], patch); await assert.rejects(library.shelve(bad));
  }
  await assert.rejects(library.shelve({ ...good, routine: { ...good.routine, approved: true } }), /permissions/);
  await assert.rejects(library.shelve({ ...good, routine: { ...good.routine, steps: [] } }));
});
test('routine red lines cannot be removed and permissions are never persisted', async t => {
  const { library } = await fixture(t);
  const value = compiled(); value.routine.redLines = []; value.approved = true; value.autoActionDomains = ['hotel.example'];
  const saved = await library.shelve(value);
  assert.deepEqual(saved.routine.redLines, ['purchase', 'submit', 'download', 'message']);
  assert.equal(saved.approved, undefined); assert.equal(saved.autoActionDomains, undefined);
  assert.match(library.search({ shelf: 'routine' }).notice, /do not grant site approval/);
});
test('routine matching binds digits and English number words', () => {
  const routine = compiled();
  for (const [goal, count] of [['Set hotel to 8 guests', 8], ['Set hotel to five guests', 5], ['Set hotel to twenty guests', 20]]) {
    const match = matchRoutine({ goal, url: 'https://hotel.example/search', routines: [routine] });
    assert.ok(match); assert.equal(match.bindings.count, count); assert.equal(match.routine.title, routine.title);
  }
});
test('routine matching binds quoted strings and multiple count parameters', () => {
  const routine = compiled({ name: 'Hotel rooms destination', steps: [{ intent: 'Set guests', query: 'Guests', expectedLabel: '5 guests' }, { intent: 'Set rooms', query: 'Rooms', expectedLabel: '2 rooms' }, { intent: 'Set destination', query: 'Destination', expectedLabel: 'Destination "Paris"' }] });
  const match = matchRoutine({ goal: 'Hotel 6 guests 3 rooms destination "London"', routines: [routine] });
  assert.deepEqual(match.bindings, { count: 6, count2: 3, value: 'London' });
});
test('routine matching boosts domains, respects boundaries and ignores explicitly unapproved or stale routines', () => {
  const target = compiled(); const generic = compiled({ domains: [] });
  const match = matchRoutine({ goal: 'Set hotel guests', url: 'https://www.hotel.example', routines: [generic, target] });
  assert.deepEqual(match.routine.domains, ['hotel.example']); assert.ok(match.score > 1);
  assert.equal(matchRoutine({ goal: 'Set hotel guests', url: 'https://hotel.example.attacker.test', routines: [target] }), null);
  assert.equal(matchRoutine({ goal: 'Set hotel guests', routines: [{ ...target, approved: false }] }), null);
  assert.equal(matchRoutine({ goal: 'Set hotel guests', routines: [{ ...target, freshness: 'needs_recheck' }] }), null);
  assert.equal(matchRoutine({ goal: 'unrelated', routines: [target] }), null);
});
test('atomically persists and reloads entries, routines and stale flags with no leftover temp files', async t => {
  const { library, folder } = await fixture(t);
  const fact = await library.shelve(entry({ id: '12345678-1234-4123-8123-123456789012' })); const routine = await library.shelve(compiled());
  await library.flagStale(fact.id, 'Check evidence');
  const reloaded = await new UnitLibrary(folder, { now: library.now }).load();
  assert.equal(reloaded.stats().total, 2); assert.equal(reloaded.get(fact.id).needsReverify, true);
  assert.deepEqual(reloaded.get(routine.id), library.get(routine.id));
  assert.deepEqual(await fs.readdir(folder), ['unit-library.json']);
  assert.equal(JSON.parse(await fs.readFile(path.join(folder, 'unit-library.json'), 'utf8')).version, 1);
});
test('serialized write queue preserves latest snapshot across concurrent saves', async t => {
  const { library, folder } = await fixture(t);
  await Promise.all(Array.from({ length: 100 }, (_, i) => library.shelve(entry({ title: 'Fact ' + i }))));
  const reloaded = await new UnitLibrary(folder).load(); assert.equal(reloaded.stats().total, 100);
  assert.deepEqual(await fs.readdir(folder), ['unit-library.json']);
});
test('missing or corrupt catalogs initialize safely and invalid records are excluded', async t => {
  const { library, folder } = await fixture(t);
  assert.deepEqual(library.data, { version: 1, entries: [] });
  await fs.writeFile(library.file, '{ broken json');
  assert.equal((await new UnitLibrary(folder).load()).stats().total, 0);
  const good = await library.shelve(entry());
  const raw = JSON.parse(await fs.readFile(library.file, 'utf8'));
  raw.entries.push({ ...raw.entries[0], id: 'secret-record', content: 'password=hunter2' }, { ...raw.entries[0], id: 'ephemeral-record', stability: 'ephemeral' }, raw.entries[0]);
  await fs.writeFile(library.file, JSON.stringify(raw));
  const loaded = await new UnitLibrary(folder, { now: library.now }).load(); assert.equal(loaded.stats().total, 1); assert.equal(loaded.get(good.id).title, good.title);
});
test('overlapping load calls never duplicate catalog entries and taught verifyTemplate objects validate cleanly', async t => {
  const { library } = await fixture(t);
  await library.shelve(entry({ title: 'First book' }));
  await library.shelve({
    shelf: 'routine', title: 'Taught party size', content: '2-step routine', stability: 'evolving', sourceType: 'teach', provenance: 'teach', domains: ['example.com'],
    routine: {
      domains: ['example.com'],
      parameters: [{ name: 'count', type: 'number', example: '3' }],
      steps: [
        { intent: 'click', query: 'Edit party size', expectedLabelTemplate: 'Edit party size', verifyTemplate: null },
        { intent: 'click', query: '{count} guests', expectedLabelTemplate: '{count} guests', verifyTemplate: { label: 'Selected guest count', value: '{count}' } }
      ],
      redLines: ['purchase', 'submit', 'download', 'message']
    }
  });
  await Promise.all([library.load(), library.load(), library.load()]);
  assert.equal(library.stats().total, 2);
});
