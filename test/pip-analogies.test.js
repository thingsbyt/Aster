'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),vm=require('node:vm');
const {station}=require('../scripts/measure-center.cjs');
const {study}=require('../scripts/measure-analogies.cjs');
const A=require('../pip-analogies'),P=require('../pip-practice');
const worksheet=[{unit:'1',expression:'53531 * 3 + 12219'}];
const saved=P.distill(P.initial(),worksheet,179);
const observed=[[2,3,6],[4,7,28],[6,5,30],[8,3,24],[1,9,9],[3,5,15]];
const harder=[[3,4,2,2,1],[3,4,5,2,1],[7,4,2,2,1],[3,6,2,2,1],[3,4,2,2,2],[3,4,2,6,1],[7,8,3,11,2],[9,6,8,12,5],[13,6,2,8,4],[8,11,4,12,8]]
 .map(([a,b,c,d,e])=>[a,b,c,d,e,(a*b+c-d)/e]);
const query=[14,9,7,84,2];
const altered=exam=>exam.map(row=>[...row.slice(0,-1),row.at(-1)+37]);
test('checked worksheet creates an anonymous expression without storing user values or literals',()=>{
 assert.equal(saved.worksheets,1);assert.equal(saved.memory.rules.length,1);
 assert.doesNotMatch(JSON.stringify(saved),/53531|12219/);
 assert.deepEqual(Object.keys(saved.memory.rules[0]).sort(),['code','gains','losses','proofs']);
 for(const r of [{unit:'m',expression:'5 * 3 + 2'},{unit:'1',expression:'window(1 * 3 + 2)'},{unit:'1',expression:'1+2'}])assert.equal(P.distill(saved,[r]),saved);
});
test('an observed pattern transfers to a new five-input structure and can decline if contradicted',()=>{
 const frozen=JSON.stringify(saved),memory=JSON.parse(frozen).memory;
 const r=A.infer(memory,harder,query);
 assert.equal(A.infer(A.empty(),harder,query).status,'unknown');
 assert.equal(r.value,24.5);assert.equal(r.reused,true);assert.equal(r.source,'memory enabled a match');
 const changed=structuredClone(harder);changed.at(-1)[5]++;
 assert.equal(A.infer(memory,changed,query).status,'unknown');
 assert.equal(JSON.stringify(saved),frozen);
});
test('uncertainty, duplicate data and unseen singularities do not produce fabricated numbers',()=>{
 assert.equal(A.infer(A.empty(),observed,[9,4]).value,36);
 assert.throws(()=>A.infer(A.empty(),observed,[2,3]));
 assert.throws(()=>A.infer(A.empty(),[...observed,observed[1]],[3,7]));
 assert.throws(()=>A.infer(A.empty(),observed,[NaN,4]));
 const rows=Array.from({length:7},(_,i)=>[i+2,i+2,i+2]);
 assert.equal(A.infer(A.empty(),rows,[4,8]).status,'unknown');
 const div=observed.map(([a,b])=>[a,b,a/b]);
 assert.equal(A.infer(A.empty(),div,[8,0]).status,'unknown');
 assert.throws(()=>A.solve(A.empty(),observed,24001));
});
test('fresh search can recover from interference with no opportunity to refit on the answers',()=>{
 const m=study(P.source);
 const data=P.dataset(['Test','one, two, three, four, five',(a,b,c,d,e)=>(a+b)*(c+d)+e],12986);
 const known=[...data.rows,...data.exam.slice(1)];
 const unique=[...new Map(known.map(r=>[r.slice(0,-1).join(','),r])).values()];
 const inputs=data.exam[0].slice(0,-1);
 const before=JSON.stringify(m);
 const fresh=A.infer(A.empty(),unique,inputs),both=A.infer(m,unique,inputs);
 if(fresh.status==='hypothesis')assert.equal(both.value,fresh.value);
 assert.equal(JSON.stringify(m),before);
 const targets=[(a,b,c,d,e)=>(a+b)*(c+d)+e,(a,b,c,d,e)=>Math.max(a,b)-Math.min(c,d)+e,(a,b,c,d,e)=>(a+b)/(c+d)*e,
  (a,b,c,d,e)=>a/b+c/d+e,(a,b,c,d,e)=>Math.max(a-b,c)+d*e,(a,b,c,d,e)=>Math.min(a*b+c,d)-e];
 let recovered=0;
 for(const f of targets){
  const d=P.dataset(['Anonymous','a, b, c, d, e',f],8234);
  const rows=[...new Map([...d.rows,...d.exam.slice(1)].map(r=>[r.slice(0,-1).join(','),r])).values()];
  const result=A.infer(m,rows,d.exam[0].slice(0,-1));
  if(result.source==='fresh fallback'){assert.ok(A.near(result.value,d.exam[0].at(-1)));recovered++;}
 }
 assert.ok(recovered>0);
});
test('only independent evidence promotes rules, and contradictory reuse can lose support',()=>{
 const d=P.dataset(P.source[2],120),result=A.solve(saved.memory,d.rows);
 assert.ok(A.verify(result,d.exam));assert.equal(result.rule.parent,result.rule.code);
 assert.throws(()=>A.retain(saved.memory,result,Array(6).fill(d.exam[0])));
 const contradicted=A.retain(saved.memory,result,altered(d.exam));
 assert.equal(contradicted.rules[0].losses,1);assert.deepEqual(A.library(contradicted),[]);
 assert.equal(A.library(saved.memory).length,1);
 const trained=A.solve(saved.memory,harder.slice(0,8));
 assert.notEqual(trained.rule.code,trained.rule.parent);assert.ok(trained.rule.parent);
 assert.deepEqual(A.retain(saved.memory,trained,altered(d.exam.map(r=>[...r,2,8]))).rules,saved.memory.rules);
});
test('all input permutations and independent exams work without task names',()=>{
 const mem=study(P.source);
 assert.equal(mem.rules.length,6);
 for(const [i,t] of P.source.entries()){
  const d=P.dataset(['unknown','x, x, x',t[2]],(i+1)*12990);
  const seen=new Set(d.rows.map(r=>r.slice(0,-1).join(',')));
  for(const r of d.exam){const k=r.slice(0,-1).join(',');assert.ok(!seen.has(k));seen.add(k);}
  const r=A.solve(mem,d.rows);assert.ok(A.verify(r,d.exam));
 }
});
test('held-out control effects support verified multi-step planning without the host transition function',()=>{
 const mem=study(P.source);
 let better=0;
 for(let i=0;i<6;i++){
  const r=P.reservoir(mem,656101+i*9091);
  assert.equal(r.invalid,0);
  if(r.trained>r.base)better++;
  if(r.trace){assert.ok(r.trace.steps.length>=2);assert.equal(r.trace.steps.at(-1).y,r.trace.y);}
 }
 assert.ok(better>0);
 assert.equal(A.plan([null],()=>[],0,5),null);
});
test('recorded evidence is bounded, replayable and rejects malformed state',()=>{
 let t=P.initial();
 for(let i=1;i<=26;i++){
  const old=t;t=P.round(t,{seed:i*71567,at:i,automatic:true});
  if(i===1)assert.deepEqual(t,P.round(old,{seed:i*71567,at:i,automatic:true}));
 }
 assert.equal(t.history.length,24);assert.ok(t.memory.rules.length<=32);
 assert.ok(t.history.some(h=>h.mode==='compose'&&h.trained.pass));
 assert.ok(t.history.some(h=>h.outcome==='gain'));
 assert.ok(P.valid(t));const bad=structuredClone(t);
 bad.history[0].columns=null;assert.ok(!P.valid(bad));
 t.memory.rules[0].code='eval()';assert.ok(!P.valid(t));assert.throws(()=>A.library(t.memory));
});
test('normal sandbox dispatch validates rows before the numerical tool',()=>{
 const {mapKernelCall}=require('../unit-kernel-tools');
 const o=mapKernelCall('sandbox',{action:'infer',examples:observed,inputs:[9,4]});
 assert.equal(o.toolName,'sandbox_infer');
 assert.notEqual(mapKernelCall('sandbox',{action:'infer',examples:[[1,'bad']],inputs:[9]}).kind,'legacy');
});
test('memory can travel to a separate JS runtime without Aster or a user profile',async()=>{
 const zip=await require('jszip').loadAsync(await require('../pip-capsule').bundle({},undefined,[],null,saved.memory));
 const ctx=vm.createContext({});
 vm.runInContext(await zip.file('pip-analogies.js').async('string'),ctx);
 const memory=JSON.parse(await zip.file('pip-rules.json').async('string'));
 assert.deepEqual(memory,saved.memory);
 assert.equal(ctx.PipAnalogies.infer(memory,harder,query).value,24.5);
});
test('idle practice, manual trials, pause, reload and reset use the actual training journal',async t=>{
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'aster-analogies-'));
 t.after(()=>fs.rm(folder,{recursive:true,force:true}));
 let time=Date.now();const config={folder,now:()=>time};
 const {s,c}=await station(config);
 await c.worksheet(worksheet);assert.equal(c.d.transfer.worksheets,1);
 assert.equal((await c.command('infer',{examples:harder,inputs:query})).inference.value,24.5);
 await c.command('transfer');assert.equal(c.d.transfer.history.length,1);
 for(const step of [15000,15000,240000]){time+=step;await s.school.tick();}
 assert.ok(c.d.transfer.history.some(h=>h.automatic));
 const {c:second,s:next}=await station(config);
 assert.deepEqual(second.d.transfer,c.d.transfer);
 next.school.stopped=true;
 await assert.rejects(second.command('transfer'));await second.worksheet(worksheet);
 assert.deepEqual(second.d.transfer,c.d.transfer);
 await second.clear();assert.equal((await station(config)).c.d.transfer,undefined);
});
