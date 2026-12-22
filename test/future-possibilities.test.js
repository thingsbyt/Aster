const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { FUTURE_POSSIBILITIES, getFuturePossibility } = require('../future-possibilities');

test('FUTURE_POSSIBILITIES exports a declarative frozen registry containing Burst Teaching & Modular Adapters', () => {
  assert.ok(Array.isArray(FUTURE_POSSIBILITIES));
  assert.ok(Object.isFrozen(FUTURE_POSSIBILITIES));
  assert.ok(FUTURE_POSSIBILITIES.length >= 1);

  const entry = getFuturePossibility('burst-teaching-modular-adapters');
  assert.ok(entry, 'Burst Teaching & Modular Adapters entry should exist');
  assert.equal(getFuturePossibility('nonexistent-id'), null);
  assert.equal(entry.menuLabel, 'Burst Teaching & Modular Adapters');
  assert.match(entry.coreConcept, /frozen base GGUF/i);

  // Verify all 3 cartridges with honest specs and caveats
  assert.equal(entry.cartridges.length, 3);
  const [facts, skills, loops] = entry.cartridges;

  assert.match(facts.title, /Burst Fact Memory/i);
  assert.match(facts.summary, /--ple/);
  assert.match(facts.summary, /20\.5B/);
  assert.match(facts.summary, /40\.96 GB BF16/);
  assert.match(facts.summary, /21\.76 GB Q8_0/);
  assert.match(facts.summary, /16 row lookups/i);
  assert.match(facts.summary, /ENGRAFT/);
  assert.ok(facts.caveats.some(c => /lexical|language rigidity/i.test(c)));
  assert.ok(facts.caveats.some(c => /contention/i.test(c)));

  assert.match(skills.title, /Burst Skills & Modes/i);
  assert.match(skills.readiness, /upstream llama-server/i);
  assert.match(skills.summary, /aLoRA/);
  assert.match(skills.summary, /KV cache/i);
  assert.match(skills.summary, /control vectors/i);

  assert.match(loops.title, /Burst Latent Reasoning/i);
  assert.match(loops.summary, /Looped-Qwen4-35B-A3B v2\.2/);
  assert.match(loops.summary, /94 MB F32 GGUF/);
  assert.match(loops.summary, /24 MB MLX/);
  assert.match(loops.summary, /--shard/);
  assert.match(loops.summary, /12.?27/);
  assert.ok(loops.caveats.some(c => /1\.8×|1\.8x/i.test(c) && /math/i.test(c)));

  // Watchlist / Not Ready Yet
  assert.ok(entry.watchlist);
  assert.ok(entry.watchlist.items.some(i => /Doc-to-LoRA/i.test(i.name) && /SHINE/i.test(i.name)));
  assert.ok(entry.watchlist.items.some(i => /distractor interference/i.test(i.reason) && /strong-prior override/i.test(i.reason)));

  // Planned Aster Integration Path (3 roadmap steps, read-only)
  assert.ok(entry.roadmap);
  assert.equal(entry.roadmap.steps.length, 3);
  assert.deepEqual(entry.roadmap.steps.map(s => s.key), ['a', 'b', 'c']);
  assert.match(entry.roadmap.steps[0].title, /aLoRA|control-vector/i);
  assert.match(entry.roadmap.steps[1].title, /loop-pass/i);
  assert.match(entry.roadmap.steps[2].title, /--ple/);

  // Verify second studio entry: From Defender to Director & Partridge Ecosystem
  assert.ok(FUTURE_POSSIBILITIES.length >= 2);
  const director = getFuturePossibility('defender-to-director-partridge-ecosystem');
  assert.ok(director, 'From Defender to Director & Partridge Ecosystem entry should exist');
  assert.equal(director.menuLabel, 'From Defender to Director & Partridge Ecosystem');
  assert.equal(director.countLabel, 'pillars');
  assert.equal(director.cartridges.length, 3);
  assert.match(director.cartridges[0].title, /Defender to Mission Director/i);
  assert.match(director.cartridges[1].title, /Micro-Lab Duels/i);
  assert.match(director.cartridges[2].title, /Swappable Base-Model Sidecars/i);
  assert.ok(director.watchlist.items.some(i => /Goodhart/i.test(i.name)));
  assert.ok(director.watchlist.items.some(i => /overfitting|blind cartridge/i.test(i.name)));
  assert.equal(director.roadmap.steps.length, 3);
  assert.deepEqual(director.roadmap.steps.map(s => s.key), ['a', 'b', 'c']);

  // Verify third studio entry: VRAM Baton & One-Model-at-a-Time Orchestration
  assert.ok(FUTURE_POSSIBILITIES.length >= 3);
  const baton = getFuturePossibility('vram-baton-model-orchestration');
  assert.ok(baton, 'VRAM Baton & One-Model-at-a-Time Orchestration entry should exist');
  assert.equal(baton.menuLabel, 'VRAM Baton & One-Model-at-a-Time Orchestration');
  assert.equal(baton.countLabel, 'layers');
  assert.equal(baton.cartridges.length, 3);
  assert.match(baton.coreConcept, /one heavy model loaded in VRAM at a time/i);
  assert.match(baton.cartridges[0].title, /Single-Lock Local Baton Manager/i);
  assert.match(baton.cartridges[1].title, /Batched Handoffs & KV-Cache Preservation/i);
  assert.match(baton.cartridges[2].title, /GPU Baton for Heavy Models/i);
  assert.ok(baton.watchlist.items.some(i => /thrashing/i.test(i.name)));
  assert.ok(baton.watchlist.items.some(i => /Orphaned GPU|OOM/i.test(i.name)));
  assert.equal(baton.roadmap.steps.length, 3);
  assert.deepEqual(baton.roadmap.steps.map(s => s.key), ['a', 'b', 'c']);
});

test('Roadmap stays in developer documentation, never loaded into the running UI',()=>{
 const fs=require('node:fs'),path=require('node:path');
 for(const f of ['index.html','renderer.js','lumen-brand.js']){
  const text=fs.readFileSync(path.join(__dirname,'..',f),'utf8');
  assert.doesNotMatch(text,/future-possibilities|FUTURE_POSSIBILITIES|here-menu-button|open-future:/);
 }
});
