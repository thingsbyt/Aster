'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const M=require('../arena-model'),P=require('../arena-partner');
const {Station}=require('../genesis-control');
function setup(){
 const s=new Station({lab:{clear(){}},policy:()=>({learn:true}),port:{route:{endpoint:'http://127.0.0.1:8081/v1',pref:{}}},key:()=>'a',busy:()=>false,event(){}});
 s.screenAdvice=t=>!t.includes('withheld');
 return s;
}
const ask=async()=> 'Use the original source and verify the wording.';
const run=async({suite,seed,onProgress})=>{
 const rows=['baseline','alternative'].map((arm,i)=>{
  onProgress({arm,done:i});
  return {arm,pair:1,steps:2,ms:3800,tokens:200,pass:!!i,reason:i?undefined:'source proof'};
 });
 return {suite,seed,rows};
};
const trial=(s,extra={})=>P.experiment(s,'source',{run,ask,rand:()=>9,...extra});
test('rankings start even and opposite teaching changes the real highlight order',()=>{
 const m=M.fit([]);assert.equal(m.count,720);assert.equal(m.vote([1,3]).pick,null);
 const trace=[{tag:'Returned'},{tag:'Verified'},{tag:'Returned'}];
 assert.deepEqual(M.highlights(trace,[[1,2]]),[1,2]);
 assert.deepEqual(M.highlights(trace,[[2,1]]),[2,1]);
 assert.equal(trace.length,3);
 assert.equal(M.kind({alert:true,tag:'Verified'}),0);
 assert.equal(M.kind({tag:'Receipt'}),-1);
});
test('active queries and blind trials stay disjoint. Contradictions and ties remain visible',()=>{
 const v=[],t=[],keys=new Set();
 for(let i=0;i<M.TRAIN+M.TEST;i++){
  const p=M.next(v,t,[1,3],()=>.24),key=p.slice().sort().join();
  assert.ok(!keys.has(key));keys.add(key);
  if(i===0)assert.equal(key,'1,3');
  if(i<M.TRAIN)v.push(p);else t.push(p);
 }
 assert.equal(M.next(v,t),null);assert.equal(M.report(v,t).rows.length,5);
 assert.equal(M.fit([[0,1],[1,2],[2,0]]).errors,1);
 assert.equal(M.report([],[[0,3]]).ties,1);assert.equal(M.report([],[[0,3]]).hits,0);
});
test('memory is opt-in category IDs only and handles missing or corrupt stores',()=>{
 let raw='';const db={setItem:(k,x)=>raw=x,getItem:()=>raw,removeItem:()=>raw=''};
 assert.ok(M.remember(db,[[2,3]]));assert.equal(raw,'[[2,3]]');assert.deepEqual(M.restore(db),[[2,3]]);
 for(const p of [[[1,2],[2,1]],[[0,6]],[[0,0]],[[2,'page']],[[{},3]],'unsafe'])assert.deepEqual(M.clean(p),[]);
 assert.ok(M.remember(db,[]));assert.equal(raw,'');assert.deepEqual(M.restore(db),[]);
 assert.equal(M.remember(null,[[1,3]]),false);
});
test('partner reuses only scored feedback on the same subject, capped at three, distinct cases and no journal edits',async()=>{
 const s=setup();
 for(let i=0;i<5;i++)await trial(s);
 assert.equal(P.snapshot(s).at(-1).previous,3);
 assert.equal(new Set(s.partner.rows.map(x=>x.seed)).size,5);
 const history=s.partner.rows;
 let sent;
 s.port.route.model='test';s.port.fetch=async(url,o)=>{
  sent=JSON.parse(o.body);
  return new Response('data: '+JSON.stringify({choices:[{delta:{content:'Verify evidence independently.'},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}});
 };
 await P.propose(s.port,'source',history,s.screenAdvice,new AbortController().signal);
 const data=JSON.parse(sent.messages[1].content);
 assert.equal(data.previous.length,3);assert.equal(data.previous[0].original.pass,false);
 assert.equal(data.previous[0].assisted.pass,true);assert.equal(data.previous[0].seed,undefined);
 assert.deepEqual(Object.keys(data.previous[0]),['advice','original','assisted']);
 await P.experiment(s,'math',{ask,run});
 assert.equal(s.partner.rows.at(-1).previous,0);
 s.key=()=>'b';assert.deepEqual(P.snapshot(s),[]);s.reset();assert.deepEqual(P.snapshot(s),[]);
});
test('practice requires local route, enabled learning, available station, known subject and screened advice',async()=>{
 for(const patch of [s=>s.port.route.endpoint='https://example.org',s=>s.port.route.pref.chatOnly=true,
 s=>s.policy=()=>({learn:false}),s=>s.busy=()=>true,s=>s.screenAdvice=null]){
  const s=setup();patch(s);await assert.rejects(trial(s));assert.deepEqual(P.snapshot(s),[]);
 }
 const s=setup();await assert.rejects(P.experiment(s,'constructor',{ask,run}));
 for(const text of ['<script>','withheld','https://example.org','x'.repeat(201)]){
  let used=false;
  await assert.rejects(trial(s,{ask:async()=>text,run:()=>{used=true;}}));
  assert.equal(used,false);assert.equal(s.current,null);
 }
});
test('incomplete, timed out and switched-profile pairs earn no credit',async()=>{
 for(const change of [(s,d)=>d.rows.pop(),(s,d)=>d.rows[0].reason='timeout',(s,d)=>d.suite='math',
  (s,d)=>d.seed++,(s,d)=>d.rows[0].pass='yes',(s,d)=>d.rows[0].reason='out of scope',
  s=>s.port.route={...s.port.route},s=>s.key=()=>'changed',s=>s.policy=()=>({learn:false})]){
  const s=setup();
  await assert.rejects(trial(s,{run:async o=>{const d=await run(o);change(s,d);return d;}}));
  assert.equal(s.current,null);assert.equal(s.partner,undefined);
 }
});
test('a foreground task can preempt a trial, including a late response',async()=>{
 const s=setup();let release;
 const gate=new Promise(r=>release=r);
 const t=trial(s,{ask:async()=>{await gate;return ask();}});
 await Promise.resolve();await assert.rejects(trial(s));
 const end=s.yieldToTask();release();await end;await assert.rejects(t);assert.equal(s.current,null);assert.deepEqual(P.snapshot(s),[]);
});
test('offline fixture contains actual arm order, public results and no chat or model payload fields',()=>{
 const {frames,runs,partners}=require('./arena-recording.json');
 assert.equal(new Set(frames.map(f=>f.seq)).size,frames.length);
 assert.equal(runs.length,partners.length*3);
 partners.forEach((p,i)=>{
  const [first,a,b]=runs.slice(i*3,i*3+3);
  assert.equal(first.phase,'propose');assert.notEqual(a.arm,b.arm);
  assert.equal(a.advice,p.advice);assert.equal(b.advice,p.advice);
 });
 assert.ok(frames.every(f=>Object.keys(f).every(k=>['seq','ms','who','title','tag','why','alert'].includes(k))));
});

test('partner replay uses the actual attempt order and exposes a comparison without an invented timestamp',()=>{
 const data=require('./arena-recording.json');
 const frames=M.trials(data.partners);
 assert.equal(frames.length,8);
 assert.equal(frames[0].why,data.runs[1].advice);
 assert.equal(frames[1].title,data.runs[1].arm==='baseline'?'Original passed':'Coached passed');
 assert.equal(frames[3].title,'Tie on accuracy');
 assert.equal(frames[3].ms,null);
 assert.equal(M.highlights(frames,[]).length,3);
});
