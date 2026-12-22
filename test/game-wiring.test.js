'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {read}=require('../game-wiring');
const game={reading:{phase:'playing',player:{x:.5,y:.5},objects:[]},controls:{left:'KeyA',right:'KeyD'}};
test('the Arcade wiring follows manual controls without inventing a tactic or an outcome',()=>{
  const user=read({...game,demonstration:['KeyA']});
  assert.equal(user.skill,'observe');
  assert.deepEqual(user.keys.filter(k=>k.active),[{code:'KeyA',active:true}]);
  assert.deepEqual(user.arms,[{arm:'Your move',active:true}]);
  assert.equal(user.outcome,'');
  assert.equal(read({...game,demonstration:[]}).arms[0].active,false);
  assert.equal(read(game).skill,'idle');
});
test('imitation, launch and ordinary practice remain distinguishable',()=>{
  const playing=decision=>read({...game,playing:true,decision});
  const example=playing({imitation:true,codes:['KeyD']});
  assert.equal(example.skill,'imitate');
  assert.deepEqual(example.arms,[{arm:'Recall',active:true}]);
  assert.equal(example.trial,false);
  assert.equal(playing({codes:['Space']}).arms[0].arm,'Start');
  assert.equal(playing({codes:['KeyD'],trial:{skill:'route',signals:[],arm:'guard'}}).skill,'route');
});
