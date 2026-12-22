'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const W = require('./field-worlds.cjs');
const E = require('../scripts/measure-field.cjs');

test('external examiner has reproducible independent menus and a hidden answer', () => {
  for (const name of W.names) {
    const rows = W.make(name,100,12);
    assert.deepEqual(W.make(name,100,12),rows);
    const menus = [...rows,...W.make(name,101,12)].map(row => {
      assert.equal(row.choices.length,7);
      assert.ok(Number.isInteger(row.answer) && row.answer>=0 && row.answer<7);
      assert.deepEqual(Object.keys(row).sort(),['answer','choices','query']);
      const options = row.choices.map(x => JSON.stringify(x));
      assert.equal(new Set(options).size,7);
      return JSON.stringify(options.sort());
    });
    assert.equal(new Set(menus).size,24);
  }
});
test('meter and display observations are generated from the selected option', () => {
  for (const {choices,query,answer} of W.make('Meter totals',9,12)) {
    assert.deepEqual(query.slice(1).map((x,i) => x-query[i]),choices[answer]);
  }
  for (const {choices,query,answer} of W.make('Seven segment display',9,12)) {
    const lengths=choices[answer].map(x => [6,2,5,5,4,5,6,3,7,6][x]);
    lengths.forEach((n,i) => assert.equal(query.slice(i*7,i*7+7).reduce((a,b)=>a+b),n));
  }
});
test('label control preserves observations and label counts, without mutating the test', () => {
  const rows=W.make('Switch bounce',33,24), copy=structuredClone(rows);
  const changed=E.shuffled(rows,55);
  assert.deepEqual(rows,copy);
  assert.notDeepEqual(changed,rows);
  const labels=a=>a.map(x=>x.answer).sort();
  assert.deepEqual(labels(rows),labels(changed));
  assert.deepEqual(changed.map(({query,choices})=>({query,choices})),
                   rows.map(({query,choices})=>({query,choices})));
});
test('examiner counts abstentions as unsolved and reports both directions of transfer', () => {
  const rows=[0,1,2,3,4].map(answer=>({answer}));
  assert.deepEqual(E.compare(rows,[0,1,1,-1,-1],[0,-1,2,3,1]),
    {n:5,base:2,right:3,wrong:1,abstain:1,gains:2,losses:1});
});
