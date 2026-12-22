'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {replay}=require('../scripts/habitat-demo.cjs');
const {observer}=globalThis.AsterHabitat;
test('the Habitat demo drives a real Unit episode and distinguishes a candidate from a proposal',async()=>{
 const frames=await replay();
 assert.ok(frames.some(f=>f.who===1));
 assert.ok(frames.some(f=>f.tag==='Observed'));
 assert.ok(frames.some(f=>f.who===3&&f.title==='Click control'));
 assert.ok(frames.some(f=>f.who===2&&f.tag==='Reviewed'));
 assert.equal(frames.at(-1).status,'completed');
 assert.doesNotMatch(JSON.stringify(frames),/seats\.test|Seat[s]? 9|Section 104/i);
});
test('a blocked page produces a verification handoff and no successful click',async()=>{
 const frames=await replay([{url:'https://seats.test/event',title:'Your Browsing Activity Has Been Paused',text:'One moment please...'}],true);
 assert.equal(frames.at(-1).status,'paused_for_review');
 assert.ok(frames.some(f=>f.title==='Verification detected'));
 assert.ok(!frames.some(f=>f.title==='Click control'));
});
test('controller snapshots are deduplicated, observed, applied and executed events stay distinct',()=>{
 let frames;
 const feed=observer((_,items)=>{frames=items;});
 const fire=(type,value)=>feed({type,value});
 fire('task-running',true);
 const snap={lastDecision:{step:1,action:'LOOK_EYES',applied:false},body:{energy:.77},mind:{surprise:.2},curiosityProposal:{content:'secret lesson'}};
 fire('unit-pip',snap);fire('unit-pip',snap);
 assert.equal(frames.length,2);assert.equal(frames.at(-1).tag,'Observed');
 fire('unit-pip',{...snap,lastDecision:{...snap.lastDecision,step:2,applied:true}});
 assert.equal(frames.at(-1).tag,'Applied');
 fire('habitat-action',{kind:'snap_eyes',detail:'secret text'});assert.equal(frames.at(-1).tag,'Executed');
 fire('habitat-director',{assignment:'holdout',appliedLabel:'Standard Flow',taskKind:'general'});assert.equal(frames.at(-1).tag,'Holdout');
 fire('habitat-curiosity',{candidate:true,proposed:true});assert.equal(frames.at(-1).tag,'Proposed');
 fire('human-check',{host:'private.site',id:'credential'});
 assert.doesNotMatch(JSON.stringify(frames),/private.site|credential|secret/);
 for(let i=0;i<300;i++)fire('habitat-step',{action:'read_page',ok:true});
 assert.equal(frames.length,240);
 fire('task-running',false);fire('task-running',true);assert.equal(frames.length,1);assert.equal(frames[0].energy,undefined);
});
