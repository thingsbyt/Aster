'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const O=require('./studio/originals.cjs'),C=require('./studio/composer.cjs'),E=require('./studio/engine.cjs');
const spec=O.manifest({assets:[{id:'fan',category:'prop',design:'A spinning metal fan',poses:[[0,0,0]]}]}).assets[0];
const body={parts:[{shape:'beam',at:[0,.5,0],size:[.1,1,.1],color:'#aabbcc',joint:'blade'}],joints:[{id:'blade',pivot:[0,.5,0],axis:'z',angle:60}]};
const a=O.asset(spec,body,'model'),old=O.validate({format:O.format,assets:[a]});
test('A frozen same-angle motion pair beats a favorable critic review',async()=>{
 for(const freeze of [true,false]){
  const req=[];
  const r=await E.run({mode:'recheck',brief:'Inspect the fan',old,refs:[]},{
   signal:new AbortController().signal,log(){},closeView(){},preview(){},record(){},
   build:async()=>({checks:[{id:a.id,bottom:0}],count:1}),
   frame:async(i,angle,id,slot)=>({contrast:70,image:String(angle)+' '+(freeze?'':slot)}),
   ask:async(sys,msg)=>{const c=JSON.parse(msg).checks[0];req.push(c);return JSON.stringify({reviews:[{id:c.id,observed:'The metal surface is visible.',defect:'',another:false}]});}
  });
  assert.equal(req[0].motionSamples,freeze?'identical':'different frames from one angle');
  assert.equal(r.passes[0].status,freeze?'Needs revision':'Model review complete');
 }
});
test('patches preserve the rest of the object and retain distinct movement lineage',()=>{
 const b=C.patch(a,{edits:[{index:0,set:{metalness:.7}}]});
 assert.equal(a.parts[0].metalness,0);
 assert.equal(O.asset(spec,b,'model',a).passport.origin,'restyled');
 const change=O.asset(spec,{...body,joints:[{...body.joints[0],angle:90}]},'model',a);
 assert.equal(change.passport.origin,'revised');
 assert.throws(()=>C.patch(a,{edits:[{index:0,remove:true},{index:0,set:{}}]}));
 assert.throws(()=>C.patch(a,{edits:[{index:33,remove:true}]}));
});
test('a failed shape correction cannot earn credit for a repaint',async()=>{
 await assert.rejects(C.compose({brief:'fix fan',model:'test',previous:old,issues:['fan / detached blade'],stop(){},log(){},
 json:async(sys,msg,pictures,validate)=>validate({edits:[{index:0,set:{color:'#551100'}}]})}),/color-only/);
});
