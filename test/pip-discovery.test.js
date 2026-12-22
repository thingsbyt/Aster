'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const D=require('../pip-discovery');

// A perfect raw overlap can contradict a translation's perfect local changes.
// There is no category tag, control flow or correct index in the input stream.
function mixed(start,n=12){
 return Array.from({length:n},(_,i)=>{
  const x=start+i*40,q=[x,x+1,x+4,x+2];
  const copy=q.map(t=>t+9000);
  return i%2?{query:q,choices:[copy,[x,x+1,x+10,x+12]],answer:0}:
   {query:q,choices:[copy,q.slice().reverse()],answer:1};
 });
}
function third(start,n=12){
 return Array.from({length:n},(_,i)=>{
  const x=start+i*12,q=[x,x+2,x+5,x-3,x+7],t=q.map(a=>a*a);
  return {query:q,choices:[t.slice().sort((a,b)=>a-b),t,t.slice().reverse()],answer:1};
 });
}
function rankShift(start){
 return Array.from({length:16},(_,i)=>{
  const signal=[3,0,5,1,4,2],x=start+i;
  const record=a=>a.map(t=>(t+x)**2);
  const truth=record(signal.slice(2).concat(signal.slice(0,2)));
  const choices=[record(i%2?[3,0,4,0,4,1]:[5,1,3,2,4,0]),truth,
   record(i%2?[4,1,3,0,4,2]:[4,1,5,0,3,2])];
  for(let j=0;j<i%3;j++)choices.push(choices.shift());
  return {query:signal.map(t=>t+x),choices,answer:choices.indexOf(truth)};
 });
}
function first(){
 const m=D.empty(),p=D.propose(m,mixed(101,24));
 return D.check(m,p,mixed(5001,24));
}
const member=program=>({...D.empty(),program});

test('a specialist wins precisely when incumbent confidence falls, after swapping the branch order',()=>{
 const {retained,compared,children,next,nullTail}=first();
 assert.ok(retained);
 assert.deepEqual(compared,{n:24,before:12,after:24,gains:12,losses:0});
 assert.equal(nullTail,2**-12);
 assert.deepEqual(next.program,[1,.75,['d','d',0],['','',0]]);
 assert.ok(children.length===2&&children.every(x=>x.after>x.before));
 const probe=mixed(7001);
 assert.equal(D.evaluate(D.empty(),next,probe).after,probe.length);
 for(const {query,choices,answer} of probe){
  const [decision,...votes]=D.matchAll(next,query,choices);
  assert.deepEqual(decision,D.match(next,query,choices));
  assert.equal(decision.index,answer);
  assert.equal(votes.filter(v=>v.index===answer).length,1);
 }
});
test('a later unfamiliar nonlinear signal can induce a controller over an earlier controller',()=>{
 const m=first().next, frozen=JSON.stringify(m);
 const proposal=D.propose(m,mixed(1250).concat(third(700)));
 const out=D.check(m,proposal,mixed(2500).concat(third(2500)));
 assert.ok(out.retained);
 assert.equal(D.depth(out.next.program),2);
 assert.equal(D.nodes(out.next.program),3);
 assert.ok(out.children.every(x=>x.after>x.before));
 const testRows=mixed(8501).concat(third(8501));
 assert.equal(D.evaluate(m,out.next,testRows).after,24);
 assert.equal(JSON.stringify(m),frozen);
 const complete=D.propose(out.next,testRows);
 assert.equal(complete.tries,0);
 assert.equal(complete.missed,0);
});
test('a checked edit transfers from raw changes to changes of ranks at equal candidate budget',()=>{
 const m=first().next, rows=rankShift(701);
 assert.ok(m.edits.length>0);
 const full=D.propose(m,rows),partial=D.propose(m,rows,{fragmentsOnly:true});
 const off=D.propose(m,rows,{adaptive:false});
 assert.equal(full.tries,165);
 assert.equal(full.tries,partial.tries);assert.equal(full.tries,off.tries);
 assert.ok(full.editTries>0);assert.equal(partial.editTries,0);assert.equal(off.editTries,0);
 assert.ok(m.edits.some(e=>JSON.stringify(e.slice(0,5))===JSON.stringify(full.origins[0][1])));
 assert.deepEqual(full.origins[0][0],['r','r',0]);
 assert.deepEqual(full.program,['rd','rd',0]);
 assert.ok(!m.moves.some(x=>x[0]==='rd'&&x[1]==='rd'));
 const result=D.check(m,full,rankShift(2501));
 assert.ok(result.retained);assert.equal(D.evaluate(m,result.next,rankShift(4101)).after,16);
 assert.deepEqual(full,D.propose(JSON.parse(JSON.stringify(m)),rows));
});
test('uniform random labels do not earn evidence just by replacing abstentions with guesses',()=>{
 const rows=Array.from({length:12},(_,i)=>({
  query:[i,i+1],choices:[[i,i+1],[i+1,i]],answer:i%2
 }));
 const p=['','',2],result=D.check(D.empty(),{program:p,proposals:[p],origins:[[['','',0],['','','','',2]]]},rows);
 assert.equal(result.compared.gains,6);assert.equal(result.compared.losses,0);
 assert.equal(result.nullTail,2510/4096);
 assert.equal(result.retained,false);
 assert.deepEqual(result.next.moves,[]);assert.deepEqual(result.next.edits,[]);
});
test('the random-label test matches exhaustive enumeration with abstentions and different option counts',()=>{
 const exam=mixed(800,6).concat(third(440,3),[
  {query:[100,130],choices:[[100,130],[130,100]],answer:0},
  {query:[70,99],choices:[[70,99],[110,139]],answer:1},
  {query:[78,21],choices:[[78,21],[21,78]],answer:1}
 ]);
 const a=D.empty(),b=member(['d','d',0]),validation=D.check(a,{program:b.program,proposals:[]},exam);
 let values=[0];
 for(const {query,choices} of exam){
  const left=D.match(a,query,choices).index,right=D.match(b,query,choices).index;
  values=values.flatMap(v=>choices.map((_,k)=>v+(k===right)-(k===left)));
 }
 const tail=values.filter(v=>v>=validation.compared.after-validation.compared.before).length/values.length;
 assert.ok(Math.abs(tail-validation.nullTail)<1e-12);
});
test('a strong aggregate gain cannot erase the earlier answers included in validation',()=>{
 const exam=mixed(8100,40).filter((_,i)=>i%2||i<8);
 const check=D.check(D.empty(),{program:['d','d',0],proposals:[]},exam);
 assert.equal(check.compared.gains,20);assert.equal(check.compared.losses,4);
 assert.ok(check.nullTail<.005);assert.equal(check.retained,false);
 assert.deepEqual(check.next.program,D.empty().program);
});
test('duplicate trials including option permutations, forged origins and excessive input are rejected',()=>{
 const m=D.empty(),fit=mixed(100,24),exam=mixed(1500),proposal=D.propose(m,fit);
 const permuted={...fit[0],choices:fit[0].choices.slice().reverse(),answer:1-fit[0].answer};
 assert.throws(()=>D.propose(m,[...fit,permuted]));
 assert.throws(()=>D.check(m,proposal,[...exam,permuted]));
 assert.throws(()=>D.check(m,proposal,[...exam,exam[2]]));
 const altered=structuredClone(proposal);altered.origins[0][1][1]='p';
 assert.throws(()=>D.check(m,altered,exam));
 const long={query:[1],choices:Array(512).fill(Array(512).fill(1)),answer:0};
 assert.throws(()=>D.propose(m,[long,...fit]));
 assert.throws(()=>D.check(m,proposal,[long,...exam]));
 assert.throws(()=>D.propose(m,fit,{seed:0}));
});
test('fractional observations retain distinctions, ties abstain and malformed streams fail closed',()=>{
 const m=member(['p','p',0]),q=[.1,.4,.2];
 assert.equal(D.match(m,q,[[.1,.2,.4],q]).index,1);
 assert.equal(D.match(m,q,[q,q]).index,-1);
 for(const malformed of [[],[NaN],[Infinity],new Array(2),[1e10],['1'],{},'...','x'.repeat(513)]){
  assert.throws(()=>D.match(m,malformed,[q,q]));
 }
 assert.throws(()=>D.match(m,q,[q]));assert.throws(()=>D.match(m,q,Array(513).fill(q)));
});
test('validated memory is bounded data and replays without a host in a separate runtime',()=>{
 const saved=first().next,raw=JSON.stringify(saved);
 assert.deepEqual(Object.keys(saved).sort(),['edits','moves','program','round','v']);
 assert.doesNotMatch(raw,/query|choices|answer|origins|seen|5001|9000/);
 const ctx=vm.createContext({});
 vm.runInContext(fs.readFileSync(require.resolve('../pip-discovery'),'utf8'),ctx);
 const other=ctx.PipDiscovery;
 const prior={v:1,round:0,program:['','',0],moves:[]};
 assert.ok(other.validMemory(prior));
 const local=JSON.parse(raw);
 assert.ok(other.validMemory(local));
 for(const row of mixed(10971))assert.equal(other.match(local,row.query,row.choices).index,row.answer);
 let giant=saved.program;
 for(let i=0;i<8;i++)giant=[0,.3,['','',0],giant];
 const cycle=[2,.5,['','',0],null];cycle[3]=cycle;
 for(const patch of [{v:3},{extra:1},{round:-1},{program:['x','',0]},{program:giant},{program:cycle},
  {program:[0,Infinity,['','',0],['g','g',0]]},{moves:new Array(1)},{edits:null},{edits:Array(25).fill(saved.edits[0])},
  {edits:[['ggggg','g','','',1,4]]},{edits:[['','','','',0,NaN]]},{edits:[['console.log','','','',1,4]]}]){
  assert.equal(D.validMemory({...saved,...patch}),false);
 }
});
