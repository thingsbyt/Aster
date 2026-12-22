'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs/promises');
const os=require('node:os');
const http=require('node:http');
const {generateKeyPairSync}=require('node:crypto');
const {Shield,cleanLink,thirdParty,parseList,LIST}=require('../aster-shield');
const {AdapterRack,skillOf,normalize,validate,PINNED}=require('./adapter-rack');
const {ModelPort}=require('../model-port');
const {verification,graduate}=require('../outcome-policy');
const {StrategyLab}=require('../strategy-lab');
const {PipHabitat}=require('../unit-pip-habitat');
const {computeAntiGoodhartEpisodeReward:reward}=require('../unit-director');
const {exportPartridge,verifyPartridge,computeIntegritySha256}=require('../unit-partridge');
const {seal,signingKey}=require('../cartridge-seal');

async function scratch(t){
  const folder=await fs.mkdtemp(path.join(os.tmpdir(),'aster-eval-'));
  t.after(()=>fs.rm(folder,{recursive:true,force:true}));return folder;
}
const top='https://www.shop.test';
const request=(url,overrides={})=>({id:5,url,resourceType:'script',method:'GET',initiatorOrigin:top,webContents:{getURL:()=>top},...overrides});
test('clean click IDs without changing query bytes, signed URLs, POST or consent flows',()=>{
  const nav=(q,method='GET')=>cleanLink(request(top+q,{method,resourceType:'mainFrame'}));
  assert.equal(nav('/?a=%2F+b&utm_medium=test&fbclid=ABC&x=1&x=2#p'),top+'/?a=%2F+b&x=1&x=2#p');
  assert.equal(nav('/?gclid=x#f'),top+'/#f');
  for(const q of ['/?signature=s&gclid=1','/?X-Amz-Signature=a&fbclid=1','/oauth?utm_id=1','/?state=k&fbclid=4','/a#x?gclid=2','/?channel=2'])assert.equal(nav(q),null);
  assert.equal(nav('/?fbclid=1','POST'),null);
  assert.equal(cleanLink(request(top+'/?gclid=x')),null);
});
test('cookie boundary treats nested cross-site frames and missing context conservatively',()=>{
  assert.equal(thirdParty(request(top+'/script')),false);
  assert.equal(thirdParty(request('https://cdn.shop.test',{requestHeaders:{'Sec-Fetch-Site':'same-site'}})),false);
  assert.equal(thirdParty(request('https://u.github.io',{initiatorOrigin:'https://u.github.io',requestHeaders:{'Sec-Fetch-Site':'same-origin'}})),true);
  assert.equal(thirdParty(request('https://account.test',{webContents:null})),true);
  assert.equal(thirdParty(request('https://account.test',{resourceType:'mainFrame'})),false);
  assert.equal(thirdParty(request('wss://stream.other.test')),true);
});
test('one Electron header pipeline blocks cookie reads and writes with mixed casing, retains GPC and first-party auth',()=>{
  const shield=new Shield(),hooks={};
  const webRequest=new Proxy({},{get:(_,k)=>fn=>{assert.equal(hooks[k],undefined);hooks[k]=fn;}});
  shield.install({webRequest},()=>true);
  function apply(name,d){let result;hooks[name](d,r=>result=r);return result;}
  const h={Cookie:'id=private',cOOkIe2:'a=b',Referer:top+'/p?user=secret',Accept:'*/*'};
  const d=request('https://tracking.test/p',{requestHeaders:h,responseHeaders:{'sEt-CoOkie':['a=b','c=d'],'Content-Type':['ok']}});
  const out=apply('onBeforeSendHeaders',d).requestHeaders;
  assert.deepEqual(out,{Referer:top+'/',Accept:'*/*',DNT:'1','Sec-GPC':'1'});
  assert.equal(h.Cookie,'id=private');
  assert.deepEqual(apply('onHeadersReceived',d).responseHeaders,{'Content-Type':['ok']});
  const first={...d,url:top+'/session'};
  assert.equal(apply('onBeforeSendHeaders',first).requestHeaders.Cookie,'id=private');
  assert.deepEqual(apply('onHeadersReceived',first),{});
  assert.deepEqual(shield.count,{pixels:0,hints:0,blocked:0,reads:2,writes:2,links:0,referrers:1});
  assert.ok(!JSON.stringify(shield.snapshot()).includes('private'));
  shield.options.cookies=false;assert.equal(apply('onBeforeSendHeaders',d).requestHeaders.Cookie,'id=private');
});
test('network blocking and site pause stay separate from the cookie boundary',()=>{
  const shield=new Shield(),d=request('https://another.test/cookie-sync?id=1');
  assert.equal(shield.before(d,{enabled:true}).cancel,true);
  assert.equal(shield.before(request('https://another.test/x',{resourceType:'ping'}),{enabled:true}).cancel,true);
  assert.equal(shield.before(request(top+'/cookie-sync'),{enabled:true}),null);
  assert.equal(shield.before(d,{enabled:false}),null);
  assert.equal(shield.before(request('https://doubleclick.net/abc'),{enabled:true}).cancel,true);
  assert.equal(shield.before(request('https://doubleclick.net/',{resourceType:'mainFrame'}),{enabled:true}),null);
});
test('extended list is opt-in, cached, checked, bounded and resilient to malformed updates',async t=>{
  const dir=await scratch(t);
  let hits=0,bad=false;
  const body=['# hosts','doubleclick.net',...Array.from({length:10000},(_,i)=>'ad'+i+'.example.net')].join('\n');
  const s=await new Shield(async(url,opt)=>{
    assert.equal(url,LIST);assert.equal(opt.redirect,'error');assert.equal(opt.credentials,'omit');hits++;
    return new Response(bad?'<html>not rules</html>':body);
  }).load(dir);
  await s.refresh();assert.equal(hits,0);
  await s.configure('subscribe',true);assert.equal(hits,1);
  await s.refresh();assert.equal(hits,1);
  const d=request('https://sub.ad123.example.net/path');
  assert.equal(s.before(d,{enabled:true}).cancel,true);
  assert.equal(s.before(request('https://notad123.example.net/path'),{enabled:true}),null);
  bad=true;await s.refresh(true);assert.ok(s.error);assert.equal(s.list.size,10001);
  const restored=await new Shield().load(dir);assert.equal(restored.list.size,10001);
  await restored.configure('subscribe',false);assert.equal(restored.list.size,0);
  assert.throws(()=>parseList(body+'\n||arbitrary.com^$script'));assert.throws(()=>parseList('doubleclick.net'));
});
test('Director requires actual evidence, ignores inconclusive chat and scores measured failures',()=>{
  const data={status:'completed',facts:[],actions:[]};
  assert.equal(verification('hello','general',data),null);
  assert.ok(reward({hostProof:null}).skipped);
  assert.equal(verification('run Python','coding',data),false);
  assert.equal(reward({hostProof:false}).verifiedCompletion,0);
  const result={...data,facts:[{category:'python_result'}],actions:[{ok:true,name:'sandbox_run_python'}]};
  assert.equal(verification('run Python','coding',result),true);
  assert.equal(reward({hostProof:true}).verifiedCompletion,1);
  assert.equal(verification('run Python','coding',{...result,executionFailed:true}),false);
  assert.equal(verification('run Python','coding',{...result,steers:1}),null);
});
test('graduation is one-way, needs a clean task and honors opt-outs, dismissal, quarantine and rollback',async()=>{
  const habitat={mode:'observe',development:{},guardian:{},evaluateGraduation:()=>({recommendProtector:true}),async setMode(mode){this.mode=mode;}};
  for(const changed of [{mode:'off'},{guardian:{quarantined:true}},{development:{graduatedAt:1}},{development:{recommendationDismissedAt:1}},{evaluateGraduation:()=>({recommendProtector:false})}])
    assert.equal(await graduate({...habitat,...changed},true,true),false);
  assert.equal(await graduate(habitat,false,true),false);assert.equal(await graduate(habitat,true,null),false);
  assert.equal(await graduate(habitat,true,true),true);assert.equal(habitat.mode,'protector');
  assert.equal(await graduate(habitat,true,true),false);
});
test('signed Partridge keeps a persistent signer, rejects forged payloads even with a fresh checksum',async t=>{
  const folder=await scratch(t);
  const key=await signingKey(folder),exp=exportPartridge({habitat:new PipHabitat(null)});
  const one=seal(exp,[],key),two=seal(exp,[],await signingKey(folder));
  assert.equal(one.summary.signer,two.summary.signer);assert.equal(one.summary.id,two.summary.id);
  assert.ok(!one.json.includes('PRIVATE KEY'));
  assert.ok(verifyPartridge(exp.json).ok);assert.ok(verifyPartridge(one.json).ok);
  for(const corrupt of [b=>b.passport.generation++,b=>b.relay.strategies.push({family:'malicious'}),b=>delete b.seal,b=>b.seal.signature='0'.repeat(128)]){
    const b=JSON.parse(one.json);corrupt(b);delete b.integrity;
    b.integrity={algorithm:'sha256',sha256:computeIntegritySha256(b)};
    assert.equal(verifyPartridge(b).ok,false);
  }
});
test('a signed suggestion can select a built-in challenger but cannot import wins or change an existing cohort',async()=>{
  const {privateKey}=generateKeyPairSync('ed25519');
  const group={family:'coding',base:{n:8,passes:0},alt:{n:8,passes:8},variant:1,state:'promoted',ready:true,endpoint:'never-export'};
  const signed=seal(exportPartridge({habitat:new PipHabitat(null)}),[group],privateKey);
  assert.ok(!signed.json.includes('never-export'));
  const lab=new StrategyLab(null,()=>1),spec={text:'run Python',kind:'coding',signature:'A'};
  const trial=lab.start(spec);
  await lab.finish(trial,{status:'completed',actions:[]});
  assert.equal(await lab.suggest(signed.bundle),1);
  assert.equal(lab.start(spec).variant,0);
  const newer=lab.start({...spec,signature:'B'});assert.equal(newer.variant,1);assert.equal(newer.phase,'trial');
  assert.equal(lab.snapshot().groups.length,1);
  await lab.clearSuggestions();assert.equal(lab.start({...spec,signature:'C'}).variant,0);
});
test('a futile trial earns one fresh challenger and then stops without recycling old observations',async()=>{
  const lab=new StrategyLab(null,()=>1),spec={text:'run Python',kind:'coding',signature:'A'};
  for(let i=0;i<96;i++){
    const t=lab.start(spec);
    assert.equal(t.variant,i<48?0:1);
    await lab.finish(t,{status:'completed',actions:[]});
  }
  assert.equal(lab.start(spec),null);assert.equal(lab.snapshot().groups.length,2);
});
test('adapter validation rejects missing IDs, duplicate slots, invalid scales and stale routes',async()=>{
  assert.equal(skillOf('translate this into Turkish'),'language');assert.equal(skillOf('choose between A and B'),'decision');
  assert.throws(()=>normalize([{id:0,path:'x',scale:0},{id:0,path:'y',scale:0}]));
  assert.throws(()=>validate([{uid:'0'.repeat(64),skill:'creative',scale:Infinity}]));
  const rack=new AdapterRack(async()=>new Response('[]'));
  await assert.rejects(rack.scan({endpoint:'http://127.0.0.1:8081/v1',model:'a'}),/loaded/);
  await assert.rejects(rack.save({endpoint:'http://127.0.0.1:8081/v1',model:'a'},'stale',[]),/changed/);
});
test('Desktop model dispatch uses the selected base model without adapter discovery or routing',async()=>{
 const calls=[];
 const port=new ModelPort(async(url,init)=>{
   calls.push({url,body:JSON.parse(init.body)});
   return new Response('{"choices":[{"message":{"content":"ok"}}]}',{headers:{'content-type':'application/json'}});
 });
 const route=port.route={model:'q',endpoint:'http://127.0.0.1:8081/v1',dialect:'portable',pref:{stream:false}};
 await Promise.all(['translate into Turkish','decide','hello'].map(content=>port.fetch(route.endpoint+'/chat/completions',{method:'POST',body:JSON.stringify({model:'q',messages:[{role:'user',content}]})})));
 assert.equal(calls.length,3);
 for(const c of calls){assert.equal(c.url,route.endpoint+'/chat/completions');assert.equal(c.body.model,'q');assert.equal(c.body.lora,undefined);}
});
test('Director keeps per-profile history, anonymizes portable priors and rejects duplicate or stale signals',()=>{
  const {DirectorBandit}=require('../unit-director');
  const d=new DirectorBandit();
  const profileKey='acbd1234acbd1234';
  const a=d.selectPosture({taskKind:'coding',slots:1,profileKey});
  d.recordOutcome(a,{runId:'A',hostProof:true,status:'completed'});
  const b=d.selectPosture({taskKind:'coding',slots:1,profileKey:'bcde1234bcde1234'});
  assert.notEqual(a.bucketKey,b.bucketKey);
  assert.equal(d.buckets[b.bucketKey].pulls,0);
  d.recordOutcome(b,{runId:'B',hostProof:true,status:'completed'});
  assert.equal(d.recordUserFeedback({runId:'A',rating:'like'}).applied,false);
  assert.equal(d.recordUserFeedback({runId:'B',rating:'like'}).armAdjusted,true);
  const saved=DirectorBandit.deserialize(d.serialize());
  assert.equal(saved.recordUserFeedback({runId:'B',rating:'like'}).applied,false);
  assert.equal(saved.buckets[a.bucketKey].pulls,1);
  assert.equal(JSON.stringify(saved.sanitizeForPartridge()).includes(profileKey),false);
});

test('meta-control needs eight outcomes on each side and retains uncertainty, review and safety',()=>{
  const {assign,observe}=require('../director-audit');
  const success=reward({hostProof:true}),fail=reward({hostProof:false});
  const bucket={};
  assert.equal(assign(null,()=>0),'holdout');assert.equal(assign(null,()=>2),'guided');
  for(let i=0;i<8;i++)observe(bucket,'holdout',success,12);
  for(let i=0;i<7;i++)observe(bucket,'guided',fail,12);
  observe(bucket,'guided',reward({hostProof:null}),60);
  assert.equal(bucket.audit.cooldown,0);
  assert.equal(observe(bucket,'guided',fail,12).reason,'quality');
  assert.equal(assign(bucket.audit),'rest');
  observe(bucket,'rest',reward({status:'cancelled'}),0);
  assert.equal(bucket.audit.cooldown,8);
  for(let i=0;i<8;i++)observe(bucket,'rest',success,12);
  assert.equal(assign(bucket.audit,()=>2),'guided');
  for(const delay of [11,22]){
    for(let i=0;i<8;i++){observe(bucket,'guided',success,delay);observe(bucket,'holdout',success,10);}
    assert.equal(bucket.audit.verdict.reason,delay===11?'continue':'time');
  }
});
test('audit recovers after restart, stays local and cannot override a human choice',()=>{
  const {DirectorBandit}=require('../unit-director');
  const {clean}=require('../director-audit');
  const d=new DirectorBandit(),ctx={taskKind:'coding',slots:1,hasSandboxWork:true,supervise:true};
  const config={mode:'protector',turchinStage:4};
  const first=d.selectPosture(ctx,config);
  assert.notEqual(first.recommendedPosture,'STANDARD_FLOW');
  d.buckets[first.bucketKey].audit=clean({cooldown:8});
  const restored=DirectorBandit.deserialize(d.serialize());
  const paused=restored.selectPosture(ctx,config);
  assert.equal(paused.appliedPosture,'STANDARD_FLOW');
  assert.equal(paused.assignment,'rest');
  assert.equal(restored.considerMidMissionShift(paused,{phase:'draft_started',hasDraftsNow:true}).shifted,false);
  const manual=restored.selectPosture(ctx,{...config,manualOverride:'EMPIRICAL_FIRST'});
  assert.equal(manual.assignment,null);
  assert.ok(!JSON.stringify(restored.sanitizeForPartridge()).includes('cooldown'));
});
test('portrait exposes measured input norms, current stage and bounded outcomes without exporting the policy matrix',()=>{
  const {portrait}=require('../defender-view');
  const h=new PipHabitat(null);h.partridge.turchinStage=4;
  const p=portrait(h);
  assert.equal(p.stage,0);assert.equal(p.peak,4);
  assert.equal(p.sensors.length,20);
  assert.equal(p.sensors[0].weight,Number(Math.hypot(...h.mind.W1.map(r=>r[0])).toFixed(6)));
  assert.equal(p.recent.length,0);assert.equal(p.supervision.groups.length,0);
  assert.ok(!JSON.stringify(p).includes('W1'));
});

test('edit recovery offers an exact excerpt from the unchanged version and refuses ambiguous anchors',()=>{
  const {applyChanges,anchoredExcerpt}=require('../attachment-edit');
  const old='function getCounterValue(){ return 12; } // report current value';
  const guessed=old.replace('12','25');
  assert.ok(anchoredExcerpt(old,guessed).includes(JSON.stringify({find:old})));
  assert.equal(anchoredExcerpt(old+old,guessed),'');
  assert.throws(()=>applyChanges(old,[{find:'12',replace:'999'},{find:guessed,replace:'x'}]),err=>
    err.message.includes('return 12')&&!err.message.includes('return 999'));
});

test('offline report drops identifiers, hashes embedded code and escapes hostile labels',async()=>{
  const {reportHtml}=require('../defender-report'),{portrait}=require('../defender-view');
  const snapshot=portrait(new PipHabitat(null));
  snapshot.recent=[{id:'private-id',kind:'</script><img src=x>',steps:1,status:'completed'}];
  const html=await reportHtml(snapshot);
  assert.ok(!html.includes('private-id')&&!html.includes(snapshot.id)&&!html.includes(snapshot.lineage));
  assert.equal((html.match(/<\/script>/g)||[]).length,1);
  assert.doesNotMatch(html,/unsafe-inline|<img|<script src|window\.fieldwork/);
  for(const el of ['style','script']){
    const body=html.split('<'+el+'>')[1].split('</'+el+'>')[0];
    assert.ok(html.includes('sha256-'+require('node:crypto').createHash('sha256').update(body).digest('base64')));
  }
});
