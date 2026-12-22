'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {createHash}=require('node:crypto');
const {OutcomeLearner}=require('../pip-outcomes');
const context={family:'build',slots:3,hasDraft:true};
const miss={status:'incomplete',verified:false,checks:1,recoveries:2,actions:6,errors:1,elapsedMs:4500,reason:'stalled',strategies:['change']};
const success={status:'completed',verified:true,checks:2,recoveries:1,actions:4,errors:0,elapsedMs:2400,strategies:['inspect']};
const record=(l,result,ctx=context)=>l.finish(l.begin(ctx).ticket,result);
async function folderFor(t){
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'aster-outcomes-'));
 t.after(()=>fs.rm(folder,{recursive:true,force:true}));
 return folder;
}
test('comparable retries change subsequent advice and two checked outcomes retire it',async t=>{
 const folder=await folderFor(t);
 let l=await new OutcomeLearner({folder}).load();
 assert.equal(l.begin(context).advice,'');
 await record(l,miss);
 assert.equal(l.begin(context).advice,'');
 await record(l,miss);
 const advice=l.begin(context).advice;
 assert.match(advice,/2 of 2.+different permitted/);
 for(const ctx of [{slots:2},{slots:4},{hasDraft:false},{family:'team'}]){
  assert.equal(l.begin({...context,...ctx}).advice,'');
 }
 await record(l,success,{...context,slots:2});
 l=await new OutcomeLearner({folder}).load();
 assert.equal(l.begin(context).advice,advice);
 const s=l.summary();
 assert.equal(s.byFamily.build.runs,3);
 assert.equal(s.bySlots[3].verified,0);assert.equal(s.bySlots[2].verified,1);
 assert.equal(s.byStrategy.inspect.runs,1);assert.equal(s.byStrategy.change.runs,2);
 assert.equal(s.checks,4);assert.equal(s.actions,16);assert.equal(s.errors,2);
 assert.equal(s.elapsedMs,11400);assert.equal(s.recoveries,5);assert.equal(s.recovered,1);
 await record(l,success);await record(l,success);
 assert.equal(l.begin(context).advice,'');
});
test('only measured single-strategy recoveries inform tactical guidance',async()=>{
 const l=new OutcomeLearner();
 await record(l,{...success,recoveries:0});await record(l,{...success,recoveries:0});
 for(let i=0;i<3;i++)await record(l,{...success,strategies:['inspect','resume']});
 await record(l,miss);await record(l,miss);
 assert.doesNotMatch(l.begin(context).advice,/using inspect/);
 for(let i=0;i<2;i++)await record(l,success);
 await record(l,miss);await record(l,miss);
 assert.match(l.begin(context).advice,/2 of 2 comparable recoveries using inspect ended verified/);
 assert.equal(l.summary().recovered,5);
});
test('no grade for self-report, blocked permission, cancellation or incomplete verification',async()=>{
 const l=new OutcomeLearner();
 for(const status of ['failed','incomplete','stopped'])await record(l,{...success,status,reason:'manual'});
 for(const reason of ['approval','permission','privacy','payment','manual','blocked','cancelled','unavailable','unknown','not an enum']){
  await record(l,{...success,reason,status:'completed'});
 }
 await record(l,{...success,checks:0});
 await record(l,{...success,verified:'yes'});
 await record(l,{...success,verified:false});
 assert.equal(l.summary().verified,0);assert.equal(l.summary().recovered,0);
 assert.equal(l.summary().stopped,1);assert.equal(l.summary().advice,'');
 await record(l,{...success,recoveries:0});
 assert.equal(l.summary().verified,1);assert.equal(l.summary().recovered,0);
});
test('observe-only retains measurements but never influences a prompt, and policies fail closed',async()=>{
 let enabled=true,act=false;
 const policy=v=>{if(v===null)throw Error();return v};
 const l=new OutcomeLearner({enabled:()=>policy(enabled),act:()=>policy(act)});
 await record(l,miss);await record(l,miss);
 assert.equal(l.summary().runs,2);assert.equal(l.summary().active,false);
 assert.equal(l.summary().advice,'');assert.equal(l.begin(context).advice,'');
 act=null;assert.equal(l.begin(context).advice,'');
 act=true;assert.match(l.begin(context).advice,/2 of 2/);
 const t=l.begin(context).ticket;
 enabled=false;await l.finish(t,success);
 assert.equal(l.begin(context).ticket,null);assert.equal(l.summary().advice,'');
 enabled=null;assert.equal(l.begin(context).ticket,null);
 enabled=true;await l.finish(t,success);assert.equal(l.summary().runs,2);
});
test('opaque one-time tickets, checked metrics, and no user strings in the journal or advice',async t=>{
 const folder=await folderFor(t),l=await new OutcomeLearner({folder}).load();
 const marker='UNTRUSTED_SENTINEL_MARKER';
 const {ticket}=l.begin({...context,prompt:marker});
 assert.ok(Object.isFrozen(ticket));assert.equal(l.begin({...context,family:marker}).ticket,null);
 for(const bad of [{...ticket},Object.create(ticket),null,'fake'])await l.finish(bad,success);
 for(const invalid of [{errors:NaN},{checks:-1},{actions:marker},{status:marker},{elapsedMs:Infinity},{eligible:false}]){
  await record(l,{...success,...invalid});
 }
 assert.equal(l.begin({...context,eligible:false}).ticket,null);
 assert.equal(l.summary().runs,0);
 await l.finish(ticket,{...miss,reason:marker,text:marker,strategies:[marker]});
 await l.finish(ticket,success);
 assert.equal(l.summary().runs,1);
 const disk=await fs.readFile(l.file,'utf8');
 assert.doesNotMatch(disk,new RegExp(marker));assert.doesNotMatch(JSON.stringify(l.summary()),new RegExp(marker));
 assert.ok(JSON.parse(disk).rows.flat().every(Number.isSafeInteger));
});
test('corrupt records never become advice, reset erases stale work and enables new recording',async t=>{
 const folder=await folderFor(t);
 const l=await new OutcomeLearner({folder}).load();
 await record(l,miss);await record(l,miss);
 const raw=JSON.parse(await fs.readFile(l.file,'utf8'));
 raw.rows[0][1]=17;
 await fs.writeFile(l.file,JSON.stringify(raw));
 const changed=await new OutcomeLearner({folder}).load();
 assert.equal(changed.summary().corrupt,true);assert.equal(changed.summary().runs,0);
 raw.rows[0][1]='SENTINEL';
 raw.digest=createHash('sha256').update(JSON.stringify(raw.rows)).digest('hex');
 await fs.writeFile(l.file,JSON.stringify(raw));
 const broken=await new OutcomeLearner({folder}).load();
 assert.equal(broken.summary().persistent,false);assert.equal(broken.summary().runs,0);
 await record(broken,miss);
 assert.equal(await fs.readFile(l.file,'utf8'),JSON.stringify(raw));
 const t1=broken.begin(context).ticket;
 await broken.forget();await broken.finish(t1,success);
 assert.equal(broken.summary().runs,0);await assert.rejects(fs.stat(l.file),{code:'ENOENT'});
 const writes=Array.from({length:5},()=>record(broken,success));
 await Promise.all([...writes,broken.forget()]);assert.equal(broken.summary().runs,0);
 await assert.rejects(fs.stat(l.file),{code:'ENOENT'});
 await record(broken,success);
 assert.equal((await new OutcomeLearner({folder}).load()).summary().verified,1);
});
test('bounded history stops including old results and advice',async()=>{
 const l=new OutcomeLearner();
 await record(l,miss);await record(l,miss);
 const n=l.summary().window;
 for(let i=0;i<n;i++)await record(l,success,{...context,family:'analysis'});
 assert.equal(l.summary().runs,n);assert.equal(l.summary().verified,n);
 assert.equal(l.begin(context).advice,'');
});

test('a reader lesson crosses topics only, survives restart and is withdrawn after a failed read',async t=>{
 const folder=await folderFor(t);
 let enabled=true,act=true;
 const options={folder,enabled:()=>enabled,act:()=>act};
 let l=await new OutcomeLearner(options).load();
 const next=(reader='read_article',group={})=>l.recovery(l.begin({...context,family:'browse',...group}).ticket,reader);
 const read={from:'read_article',ok:true,body:'DO_NOT_STORE_TEXT',url:'https://example.com/some-article'};
 const sample={...success,verified:false,reason:'unverified',read};
 await record(l,sample);
 assert.equal(next(),false);
 await record(l,sample);
 assert.equal(next(),true);
 assert.equal(l.summary().verified,0);
 assert.equal(next('read_page'),false);
 assert.equal(next('read_article',{slots:4}),false);
 assert.equal(next('click_control'),false);
 l=await new OutcomeLearner(options).load();
 assert.equal(next(),true);
 assert.doesNotMatch(await fs.readFile(l.file,'utf8'),/read_article|DO_NOT_STORE_TEXT|example.com/);
 const live=l.begin(context).ticket;
 act=false;assert.equal(l.recovery(live,'read_article'),false);
 act=true;enabled=false;assert.equal(l.recovery(live,'read_article'),false);
 enabled=true;assert.equal(l.recovery(live,'read_article'),true);
 await record(l,{...miss,read:{...read,ok:false}});
 assert.equal(next(),false);
 await record(l,sample);assert.equal(next(),false);
 await record(l,sample);assert.equal(next(),true);
 const raw=JSON.parse(await fs.readFile(l.file,'utf8'));
 raw.reads[0]=2;
 await fs.writeFile(l.file,JSON.stringify(raw));
 l=await new OutcomeLearner(options).load();
 assert.equal(next(),false);assert.equal(l.summary().runs,5);
 await l.forget();assert.equal(l.recovery(live,'read_article'),false);
});

test('a cancelled, withheld or stale reading cannot teach a new automatic recovery',async()=>{
 const l=new OutcomeLearner(),read={from:'draft_search',ok:true};
 const next=()=>l.recovery(l.begin(context).ticket,read.from);
 for(const override of [{reason:'permission'},{reason:'payment'},{reason:'privacy'},{eligible:false},
     {status:'stopped'},{status:'failed'},{status:'incomplete'},{read:{from:'draft_search',ok:'yes'}}]){
  await record(l,{...success,read,...override});
 }
 assert.equal(next(),false);
 for(let i=0;i<2;i++)await record(l,{...success,read});
 assert.equal(next(),true);
 for(let i=0;i<64;i++)await record(l,success);
 assert.equal(next(),false);
});

test('a previously productive tactic loses its recommendation on the first observed reversal',async()=>{
 const l=new OutcomeLearner();
 for(let i=0;i<5;i++)await record(l,success);
 await record(l,miss);await record(l,miss);
 assert.match(l.begin(context).advice,/recoveries using inspect/);
 await record(l,{...miss,strategies:['inspect']});
 assert.doesNotMatch(l.begin(context).advice,/recoveries using inspect/);
});

test('a blank extraction needs separate evidence and can reverse without losing earlier reader history',async t=>{
 const folder=await folderFor(t);
 let l=await new OutcomeLearner({folder}).load();
 const add=(mode,ok=true)=>record(l,{...(ok?success:miss),read:{from:'read_article',ok,mode}});
 const next=mode=>l.recovery(l.begin(context).ticket,'read_article',mode);
 await add();await add();
 // Older ledgers have no emptyReads column.
 assert.ok(!Object.hasOwn(JSON.parse(await fs.readFile(l.file,'utf8')),'emptyReads'));
 l=await new OutcomeLearner({folder}).load();
 assert.ok(next());assert.ok(!next('empty'));
 await add('empty');assert.ok(!next('empty'));
 await add('empty');assert.ok(next('empty'));
 l=await new OutcomeLearner({folder}).load();
 assert.ok(next('empty'));assert.ok(!next('untrusted'));
 await add('empty',false);
 assert.ok(next());assert.ok(!next('empty'));
 await add('empty');assert.ok(!next('empty'));
 await add('empty');assert.ok(next('empty'));
 const data=JSON.parse(await fs.readFile(l.file,'utf8'));
 data.emptyReads[2]=-1;
 await fs.writeFile(l.file,JSON.stringify(data));
 l=await new OutcomeLearner({folder}).load();
 assert.ok(next());assert.ok(!next('empty'));assert.equal(l.summary().runs,7);
 await l.forget();assert.ok(!next());assert.ok(!next('empty'));
});
