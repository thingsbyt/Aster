'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {Companion,compare,restore}=require('../defender-companion');
const {discuss}=require('../defender-dialogue');
const {ModelPort}=require('../model-port');
const {inspect}=require('../site-inspector');
const policy=()=>({learn:true,act:true,mode:'protector'});
const sample=(c,pass=true,key='sample')=>{
 c.start(key);c.signal('aside');c.rescue('build');c.action('draft_start_new',true,false,true);
 c.settle(pass?'completed':'incomplete',pass);
};
const pair={rows:[{pair:1,steps:1,pass:false,arm:'baseline'},{pair:1,steps:2,pass:true,arm:'alternative'}]};
async function dir(t){
 const d=await fs.mkdtemp(path.join(os.tmpdir(),'aster-guard-'));
 t.after(()=>fs.rm(d,{force:true,recursive:true}));return d;
}
test('closed labels, bounded per-model notebook, validated preferences and deliberate erasure',async t=>{
 const directory=await dir(t),c=new Companion({directory,policy});
 c.set({name:'Luna',focus:'source'});
 assert.throws(()=>c.set({name:'<script>',focus:'auto'}));
 for(let i=0;i<18;i++)sample(c,true,'private/test/'+i);
 for(let i=0;i<10;i++)sample(c,true,'private/test/17');
 c.start('private/test/17');c.signal('https://private.test/secret');
 for(let i=0;i<18;i++)c.action('open_site',true);
 c.settle('completed',true,{prompt:'DO_NOT_STORE',url:'private.test'});
 await c.pending;
 const raw=await fs.readFile(c.file,'utf8');assert.doesNotMatch(raw,/private|DO_NOT_STORE|secret/);
 const loaded=await new Companion({directory,policy}).load();
 loaded.select('private/test/17');assert.equal(Object.keys(loaded.groups).length,16);
 assert.equal(loaded.snapshot().counts.runs,12);assert.equal(loaded.snapshot().journal.length,8);
 assert.equal(loaded.snapshot().journal[0].path.length,12);
 loaded.select('private/test/17|other-adapter');assert.equal(loaded.snapshot().counts.runs,0);
 loaded.forget();await loaded.pending;
 const fresh=await new Companion({directory,policy}).load();
 assert.equal(fresh.name,'Luna');assert.equal(fresh.focus,'source');assert.deepEqual(fresh.groups,{});
});
test('malformed journal remains untouched until explicit clear, unknown events are filtered',async t=>{
 const directory=await dir(t),c=new Companion({directory,policy});
 await fs.writeFile(c.file,'broken');await c.load();assert.equal(c.snapshot().error,true);
 sample(c);await c.pending;assert.equal(await fs.readFile(c.file,'utf8'),'broken');
 c.forget();await c.pending;assert.equal(c.snapshot().error,false);
 const b=restore({runs:-1,journal:[{end:'done',path:['read','private']}],trials:{build:[-1,9,3]}});
 assert.equal(b.runs,0);assert.deepEqual(b.journal[0].path,['read']);assert.deepEqual(b.trials.build,[3]);
});
test('requires five observations per arm and a gap, revises its preference when outcomes reverse',()=>{
 assert.equal(compare([0,0,0,0,3,3,3,3,3,3]).lean,null);
 assert.equal(compare([1,0,0,0,0,2,2,2,2,2]).lean,null);
 let n=0;
 const c=new Companion({policy,rand:max=>max===2?n++%2:1});
 for(let i=0;i<10;i++)sample(c,!!(i%2));
 assert.equal(c.snapshot().studies[0].lean,1);
 c.start('sample');assert.equal(c.rescue('build'),1);c.settle('completed',true);
 c.rand=()=>0;c.start('sample');assert.equal(c.rescue('build'),0);c.settle('completed',true);
 for(let i=0;i<48;i++){
  c.start('sample');const prev=c.snapshot().studies[0].lean;
  c.rand=m=>m===2?i%2:Number(prev===i%2);
  const arm=c.rescue('build');c.settle(arm?'incomplete':'completed',!arm);
 }
 assert.equal(c.book.trials.build.length,48);assert.equal(c.snapshot().studies[0].lean,0);
});
test('held, ambiguous, redirected, unscored and multi-cue outcomes do not steer recovery',()=>{
 const c=new Companion({policy});
 for(const data of [{steers:1},{declined:true},{integrity:true},{unscored:true},{drift:true},{flagged:true}]){
  c.start('a');c.rescue('build');c.settle('completed',true,data);
 }
 c.start('a');c.rescue('build');c.signal('wall');c.settle('completed',true);
 c.start('a');c.rescue('build');c.settle('stopped',false);
 c.start('a');c.rescue('build');c.settle('completed',null);
 c.start('a');c.rescue('build');c.rescue('verify');c.settle('completed',true);
 assert.deepEqual(c.book.trials.build,[]);assert.deepEqual(c.book.trials.verify,[]);
 assert.equal(c.book.verified,1);assert.equal(c.book.wall,1);
});
test('pause excludes in-flight work even on resume and UI failure is harmless',()=>{
 let p=policy();const c=new Companion({policy:()=>p,publish(){throw Error('window closed');}});
 c.start('a');c.pause();c.rescue('build');c.settle('completed',true);assert.equal(c.book.runs,0);
 p.learn=false;sample(c);assert.equal(c.book.runs,0);assert.equal(c.recordPractice('math',pair),false);
 p.learn=true;p.act=false;sample(c);assert.deepEqual(c.book.trials.build,[]);assert.equal(c.book.runs,1);
});
test('curiosity uses missed work and respects chosen focus. Invalid trials never earn evidence',()=>{
 const c=new Companion({policy});
 c.start('a');c.action('calculate_quantities',false);c.settle('incomplete',false);
 assert.equal(c.snapshot().question.topic,'math');
 assert.equal(c.recordPractice('math',{rows:[pair.rows[1]]}),false);
 assert.equal(c.recordPractice('math',{...pair,suite:'seats'}),false);
 assert.equal(c.recordPractice('math',{rows:[pair.rows[0],{...pair.rows[1],reason:'timeout'}]}),false);
 assert.equal(c.recordPractice('math',pair),true);
 assert.equal(c.snapshot().counts.verified,0);assert.equal(c.book.practice.math.length,1);
 c.set({name:'D',focus:'seats'});assert.equal(c.snapshot().question.topic,'seats');
 for(let i=0;i<25;i++)c.recordPractice('seats',pair);
 assert.equal(c.snapshot().question.hint,24);assert.equal(c.snapshot().question.base,0);
});
function fakeSite(){
 const site={url:'https://site.example/tickets?session=private',current:()=>true,
  session:{cookies:{get:async({url})=>{
   assert.equal(url,'https://site.example/tickets');
   return [{name:'theme',value:'DO_NOT_SEND',secure:true,httpOnly:true},{name:'A'.repeat(36),value:'private'}];
  }}},ledger:{snapshot:()=>({rows:[{page:'other.example',reason:'private'},{page:'site.example',destination:'ad.example',count:1,reason:'blocked'}]})},
  shield:{options:{cookies:true},filtered:new Map([['1',{page:'site.example',dest:'widget.example',reads:2,writes:1}]])}};
 site.tab={isDestroyed:()=>false,session:site.session,getURL:()=>site.url};return site;
}
test('current site inspection excludes values, tokens, queries and unrelated tabs',async()=>{
 const data=await inspect(fakeSite());assert.equal(data.cookies[0].name,'theme');assert.equal(data.count,2);
 assert.equal(data.cookies[1].name,'[private name]');assert.equal(data.rows.length,1);assert.equal(data.filtered[0].reads,2);
 assert.doesNotMatch(JSON.stringify(data),/private\.test|DO_NOT_SEND|value|other\.example|session=|A{22}/);
});
test('cookie inspection rejects session mismatch, stale chats and pages that change mid-read',async()=>{
 const s=fakeSite();await assert.rejects(inspect({...s,session:{}}));
 await assert.rejects(inspect({...s,current:()=>false}));
 s.session.cookies.get=async()=>{s.url='https://other.example';return [];};
 await assert.rejects(inspect(s),/changed/);s.url='file:///path';await assert.rejects(inspect(s));
});
const stream=(delta,finish_reason='stop')=>new Response('data: '+JSON.stringify({choices:[{delta,finish_reason}]})+'\n\ndata: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}});
async function dialog(){
 const c=new Companion({policy});c.set({name:'PrivateName',focus:'seats'});sample(c,true,'private.session');
 let sent;const port=new ModelPort(async (u,i)=>{
  if(u.endsWith('/models'))return Response.json({data:[{id:'local-example',context_length:8192}]});
  if(!u.endsWith('/chat/completions'))return new Response('',{status:404});
  assert.equal(i.redirect,'error');sent=JSON.parse(i.body);return stream({content:'<think>discard</think>One success. MASK'});
 });
 await port.connect('8081');
 return {port,snapshot:c.snapshot(),input:['How did it go?'],guard:()=>false,sanitize:s=>s.replace('MASK','removed'),sent:()=>sent};
}
test('real model transport receives only the short question and bounded evidence with no tools',async()=>{
 const o=await dialog();let checked=false;o.port.beforeModel=()=>{checked=true;};
 const a=await discuss(o);assert.equal(a,'One success. removed');assert.ok(checked);
 const b=o.sent();assert.equal(b.tools,undefined);assert.equal(b.messages.length,2);
 assert.doesNotMatch(JSON.stringify(b),/private\.session|PrivateName|DO_NOT_STORE/);assert.match(b.messages[0].content,/"verified":1/);
});
test('guard rejects private inputs, foreign endpoints, excessive memory, tool calls and unfinished responses',async()=>{
 const o=await dialog();
 await assert.rejects(discuss({...o,guard:()=>true}),/private credentials/);
 await assert.rejects(discuss({...o,input:Array(7).fill('x')}));
 await assert.rejects(discuss({...o,port:{route:{endpoint:'https://example.org/v1'}}}));assert.equal(o.sent(),undefined);
 for(const [delta,end] of [[{content:'https://example.com'},'stop'],[{content:'test'},'length'],[{content:'ok',tool_calls:[{index:0,id:'x',function:{name:'open',arguments:'{}'}}]},'tool_calls']]){
  o.port.request=async()=>stream(delta,end);await assert.rejects(discuss(o));
 }
});
