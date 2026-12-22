'use strict';
// Independent, synthetic tasks for the examiner. This file imports no Aster
// code. Each task is a different way of observing an underlying event. Every
// option is sampled first, then a uniformly chosen one produces the query.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
function seed(...keys) {
  return createHash('sha256').update(JSON.stringify(keys)).digest().readUInt32LE() || 1;
}
function random(initial) {
  let state = initial;
  return n => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor(n * (state / 4294967296));
  };
}
const series = (n, fn) => Array.from({length:n}, (_,i) => fn(i));
function walk(start, increments) {
  return [start, ...increments.map(x => start += x)];
}
const words = ('baker ozone pocket south freight lights plaza trail quick copper sensor library harbor ' +
  'budget willow depth school interim station hotel window concert atlas culture loading season ' +
  'peak parcel tower lift march guild winter weather island cloud cedar dairy square valley ' +
  'bank tide rainfall local under solar lake pump metro central earth hotel ridge train river').split(' ');
const title = r => series(5, () => words[r(words.length)]).join(' ');
const digits = ['012345','12','01346','01236','1256','02356','023456','012','0123456','012356'];
const turns = [[1,0],[0,1],[-1,0],[0,-1]];
// Distinct candidate objects must also have distinct canonical answers.
// Stochastic corruptions may still discard useful information.
const worlds = {
  'Meter totals': {
    option:r => series(14, () => 1 + r(12)),
    observe:(x,r) => walk(1000 + r(6000), x)
  },
  'Switch bounce': {
    option:r => series(9, () => r(6)).map((x,i) => 10 + 6*(i%2) + x),
    observe:(x,r) => x.flatMap(v => Array(1+r(5)).fill(v))
  },
  'Race placements': {
    option:r => series(10, i => 70000 + 100*r(100) + i),
    observe:x => x.map(t => 1 + x.filter(v => v<t).length)
  },
  'Striped tape': {
    option:r => series(10, () => 1+r(6)),
    observe:x => x.flatMap((w,i) => Array(w).fill(i%2))
  },
  'Plotter trace': {
    option:r => series(12, () => r(4)),
    observe:(x,r) => {
      let a=30+r(100), b=30+r(100);
      return [a,b,...x.flatMap(k => [a += turns[k][0], b += turns[k][1]])];
    }
  },
  'Seven segment display': {
    option:r => series(8, () => r(10)),
    observe:x => x.flatMap(v => series(7, i => +digits[v].includes(String(i))))
  },
  'Clock rollover': {
    option:r => series(14, () => 1+r(8)),
    observe:(x,r) => walk(r(24), x).map(t => t%24)
  },
  'Melody fragment': {
    option:r => walk(60, series(18, () => r(11)-5)),
    observe:(x,r) => {
      const offset=r(7), transpose=r(17)-8;
      return x.slice(offset,offset+12).map(v => v+transpose);
    }
  },
  'Vowel omission': {
    option:title,
    observe:x => x.replace(/[aeiou]/g,'')
  },
  'Key displacement': {
    option:title,
    observe:x => {
      const keyboard = 'qwertyuiopasdfghjklzxcvbnm';
      return x.replace(/[a-z]/g, c => keyboard[(keyboard.indexOf(c)+1)%keyboard.length]);
    }
  },
  'Rolling captions': {
    option:title,
    observe:x => {
      const w=x.split(' ');
      return [0,1,2,3].map(i => w.slice(i,i+2).join(' ')).join(' ');
    }
  },
  'Word endings': {
    option:title,
    observe:x => x.split(' ').map(w => w.at(-1)).join('')
  }
};
function make(name, key, count) {
  const world=worlds[name], r=random(seed(name,key));
  return series(count, () => {
    for (let i=0;i<100;++i) {
      const choices=series(7, () => world.option(r));
      // Resolve ambiguity without checking a learner's predictions.
      const possible=choices.map(x => world.observe(x,r));
      if ([choices, possible].some(a => new Set(a.map(x => JSON.stringify(x))).size !== a.length)) continue;
      const answer=r(choices.length);
      return {query:possible[answer], choices, answer};
    }
    assert.fail('Could not produce distinct observations for '+name);
  });
}
module.exports={make, names:Object.keys(worlds), seed, random};
