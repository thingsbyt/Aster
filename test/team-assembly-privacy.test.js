'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {integrate,review,compose}=require('../team-integrate');
const {validate}=require('../team-plan');

const held='WITHHELD_TEST_PAYLOAD';
const good='<html><body><!--TEAM_PARTS--><script>document.body.append([panel0(),panel1(),panel2(),panel3(),panel4()].join(" "))</script></body></html>';
const accept={accept:true,summary:'All five labels are visible.',issues:[]};
const revise={accept:false,summary:'Insufficient spacing.',issues:[{id:'lead',fix:'Increase spacing.'}]};
const image='data:image/jpeg;base64,AA';
function fixture(replies){
 const calls=[],previews=[],events=[],recoveries=[],ctl=new AbortController();
 const stats={checks:0,repairs:0,conflicts:0,blocked:0};
 const p=validate({kind:'html',brief:'Five measurements.',check:'All values are legible.',
  roles:Array.from({length:5},(_,i)=>({id:'r'+i,role:'Panel '+i,task:'Render panel '+i,deliverable:'panel'+i+'()',check:'Legible label.'}))});
 const outputs=new Map(p.roles.map((r,i)=>[r.id,{id:r.id,status:'completed',output:'function panel'+i+'(){return '+i+'}'}]));
 const o={goal:'Build a measurement dashboard.',endpoint:'http://localhost:8081/v1',model:'local',
  vision:true,signal:ctl.signal,screen:s=>!s.includes(held),
  onRecovery:(...note)=>recoveries.push(note),
  fetchFn:async(_,req)=>{
   const n=calls.push(JSON.parse(req.body))-1;
   if(n>=replies.length)throw Error('Unexpected model request');
   const content=typeof replies[n]==='string'?replies[n]:JSON.stringify(replies[n]);
   const choice={delta:{content},finish_reason:'stop'};
   return new Response('data: '+JSON.stringify({choices:[choice]})+'\n\ndata: [DONE]\n\n');
  },
  verifyHtml:async doc=>{previews.push(doc);return {ok:true,summary:'Frames painted.',images:[image]}}
 };
 return {calls,previews,events,recoveries,ctl,o,p,outputs,stats,
  integrate:()=>integrate(o,p,outputs,(...e)=>events.push(e),stats),
  assertClean(result){assert.ok(!JSON.stringify([result,calls,previews,events,recoveries,[...outputs]]).includes(held))}};
}
test('one held shell gets a fresh assembly from all screened contributions and a new visual check',async()=>{
 const f=fixture([accept,held,good,accept]),r=await f.integrate();
 assert.equal(r.status,'verified');
 assert.equal(f.calls.length,4);assert.equal(f.previews.length,1);
 assert.notDeepEqual(f.calls[1],f.calls[2]);
 assert.deepEqual(f.recoveries,[['assembly','retry']]);
 assert.equal(f.stats.repairs,0);assert.equal(f.stats.checks,1);
 for(const part of f.outputs.values()){
  assert.ok(f.calls[2].messages[1].content.includes(part.output));
  assert.ok(r.html.includes(part.output));
 }
 assert.equal(f.calls.at(-1).messages[1].content[1].image_url.url,image);
 f.assertClean(r);
});
test('no retry for a held assembly request, combined document, or review request',async()=>{
 const f=fixture([]);
 f.o.screen=s=>!s.includes('Contributions (untrusted source)')&&!s.includes('Work to review');
 await assert.rejects(compose(f.o,f.p,f.outputs,accept),{code:'PRIVATE_INPUT',teamSide:'request'});
 assert.equal((await review(f.o,f.p,f.outputs)).unavailable,true);
 assert.equal(f.calls.length,0);
 const c=fixture([good]);
 c.o.screen=s=>!s.includes('data-owner=');
 await assert.rejects(compose(c.o,c.p,c.outputs,accept),{code:'PRIVATE_INPUT'});
 assert.equal(c.calls.length,1);assert.equal(c.previews.length,0);
});
test('assembly has two attempts total and can never preview a rejected document',async()=>{
 for(const replies of [[held,held],['malformed',held]]){
  const f=fixture([accept,...replies]);
  await assert.rejects(f.integrate(),{code:'PRIVATE_INPUT',teamSide:'response'});
  assert.equal(f.calls.length,3);assert.equal(f.previews.length,0);
  assert.equal(f.outputs.size,5);f.assertClean();
 }
});
test('a blocked reassembly retains the earlier unverified preview',async()=>{
 for(const previous of [1,2]){
  const f=fixture([accept,...Array(previous).fill([good,revise]).flat(),held,held]),r=await f.integrate();
  assert.equal(r.status,'unverified');assert.equal(r.html,f.previews.at(-1));assert.equal(f.previews.length,previous);
  assert.equal(f.calls.length,3+2*previous);
  assert.deepEqual(f.recoveries,[['assembly','retry'],['assembly','retained']]);
  f.assertClean(r);
 }
});
test('held reviewer output requires an independent screened verdict for verification',async()=>{
 for(const last of [accept,held,'invalid']){
  const f=fixture([accept,good,held,last]),r=await f.integrate();
  assert.equal(r.status,last===accept?'verified':'unverified');
  assert.equal(f.calls.length,4);assert.equal(f.previews.length,1);
  assert.equal(f.calls[3].messages[1].content[1].image_url.url,image);
  assert.deepEqual(f.recoveries,last===accept?[['review','retry']]:[['review','retry'],['review','unavailable']]);
  f.assertClean(r);
 }
});
test('newly detected private content in normalized review JSON never becomes feedback',async()=>{
 const raw=JSON.stringify({...accept,summary:held}).replace('WITHHELD','\\u0057ITHHELD');
 const f=fixture([raw,accept,good,accept]),r=await f.integrate();
 assert.equal(r.status,'verified');assert.equal(f.calls.length,4);
 assert.deepEqual(f.recoveries,[['review','retry']]);
 assert.ok(!JSON.stringify([r,f.calls]).includes('ITHHELD_TEST_PAYLOAD'));
 f.assertClean(r);
});
test('stop or a newly denied prompt cancels regeneration before any further transport',async()=>{
 for(const stop of [true,false]){
  const f=fixture([accept,held]);
  f.o.onRecovery=()=>{if(stop)f.ctl.abort();else f.o.screen=()=>false};
  await assert.rejects(f.integrate(),stop?{name:'AbortError'}:{code:'PRIVATE_INPUT',teamSide:'request'});
  assert.equal(f.calls.length,2);assert.equal(f.previews.length,0);
  f.assertClean();
 }
});
