const test=require('node:test');const assert=require('node:assert/strict');const {QuestionGate}=require('../user-question');
test('a question waits for an option or a custom answer',async()=>{const g=new QuestionGate(),events=[];const p=g.ask('Which direction?',['A','B'],new AbortController().signal,(type,data)=>events.push({type,data}));assert.equal(events[0].type,'user-question');g.answer(events[0].data.id,'My own answer');assert.deepEqual(await p,{answer:'My own answer'});assert.equal(events[1].data.status,'answered');assert.throws(()=>g.answer(events[0].data.id,'A'),/no longer/);});
test('stopping cancels a pending question',async()=>{const g=new QuestionGate(),c=new AbortController(),events=[];const p=g.ask('Choose',['A'],c.signal,(type,data)=>events.push({type,data}));c.abort();await assert.rejects(p,/stopped/);assert.equal(events[1].data.status,'stopped');assert.equal(g.pending,null);});
test('invalid or duplicate options are rejected',()=>{const g=new QuestionGate();assert.throws(()=>g.ask('Choose',['A','a']),/distinct/);assert.throws(()=>g.ask('Choose',['A'.repeat(181)]),/short options/);});
test('restricted choices require the current id, exact option text and numeric index',async()=>{
 const gate=new QuestionGate(),events=[],options=['Keep open','Switch wallet'];
 assert.throws(()=>gate.choose('Decide',[]),/short options/);
 const result=gate.choose('Decide',options,undefined,(type,data)=>events.push({type,data}));
 const card=events[0].data;
 assert.equal(card.optionsOnly,true);
 options[1]='Another choice';
 card.options[1]='Edited label';
 for(const [text,index] of [
  ['Switch wallet'],['Switch wallet',0],['Switch wallet','1'],['Switch wallet',1.1],
  ['Switch wallet',-1],['Switch wallet',2],['Switch wallet ',1],['switch wallet',1],
  ['Another choice',1],['Edited label',1]
 ])assert.throws(()=>gate.answer(card.id,text,index),/button/);
 assert.throws(()=>gate.answer('other','Switch wallet',1),/no longer/);
 assert.equal(events.length,1);
 gate.answer(card.id,'Switch wallet',1);
 assert.deepEqual(await result,{answer:'Switch wallet'});
 assert.equal(events[1].data.status,'answered');
 assert.throws(()=>gate.answer(card.id,'Switch wallet',1),/no longer/);
});
test('revocation invalidates the old id even when an identical choice is offered again',async()=>{
 const gate=new QuestionGate(),controller=new AbortController(),choices=['Keep open','Switch'];
 const prior=gate.choose('Decide',choices,controller.signal),id=gate.pending.id;
 controller.abort();
 await assert.rejects(prior,/stopped/);
 const next=gate.choose('Decide',choices);
 assert.throws(()=>gate.answer(id,'Switch',1),/no longer/);
 gate.answer(gate.pending.id,'Keep open',0);
 assert.deepEqual(await next,{answer:'Keep open'});
});
