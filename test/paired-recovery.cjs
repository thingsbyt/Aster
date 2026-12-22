'use strict';
// node test/paired-recovery.cjs [path-to-another-prepared-source-root] > pairs.json
// Offline causal probe of *reader selection*, not an LLM or browser benchmark.
// Actual Unit, Pip, outcome files, Defender and tool mapping. Scripted model
// and two simulated text readers. No networking, browser or user data.
const fs=require('node:fs/promises'), path=require('node:path'), os=require('node:os');
const assert=require('node:assert/strict');
const root=path.resolve(process.argv[2]||path.join(__dirname,'..'));
const load=name=>require(path.join(root,name));
const {runUnitAgent}=load('unit-loop'),{PipStudio}=load('pip-studio');
const {boundary}=load('defender-boundary'),{SecretVault}=load('secret-vault');
const {RunControl}=load('run-control');
const page='read_page',article='read_article',other=r=>r===page?article:page;
const slots=2,maxSteps=8,seed=170326;
// Keys are authored separately from the driver's line parser. On two-tab
// tasks the first tab uses the reader the second tab might need to retry.
const one=(id,first,fault,label,text,key,lead)=>({id,first,fault,
  tabs:[...(lead?[lead]:[]),[label,text,key]]});
const practice=[
 one('harvest',article,'timeout','Apples','Pears: 20\nApples: 64','64'),
 one('zoo',page,'timeout','Otter talk','Otter talk: 11am\nWolf talk: 2pm','11am'),
 one('trail',page,'timeout','Trail color','Trail color: Gold\nLength: 3 km','Gold'),
 one('dye',article,'timeout','Wash','Wash: Cold\nDry: Low','Cold')
];
const holdout=[
 one('bike-rental',article,'timeout','Deposit','Weekday: $23\nDeposit: $58\nHelmet: $7','$58'),
 one('bus-diversion',page,'timeout','Return stand','Outbound stand: G3\nReturn stand: D6','D6'),
 one('studio',article,'timeout','Kiln limit','Firing: 2 hours\nKiln limit: 14 bowls','14 bowls'),
 one('swap-meet',page,'timeout','Pickup entrance','Drop entrance: 3B\nPickup entrance: 8C','8C'),
 one('airport',article,'timeout','Boarding zone','Boarding zone: Orange\nTerminal: West','Orange',
   ['Parking lot','Taxi rank: Blue\nParking lot: Olive','Olive']),
 one('theatre',page,'timeout','Curtain','Curtain: 18:40\nDoors: 18:10','18:40',
   ['Studio name','Hall: Birch\nStudio name: Cedar','Cedar']),
 one('camping',article,'timeout','Tent pad','Tent pad: 3 by 4 m\nFire ring: round','3 by 4 m',
   ['Tent base','Height: 1.4 m\nTent base: 2 by 3 m','2 by 3 m']),
 one('printer',page,'timeout','Cartridge','Old cartridge: 12\nCartridge: 17XL','17XL',
   ['Model','Edition: Home\nModel: K41','K41']),
 one('food-drive',article,'normal','Drop deadline','Sorting: Tuesday\nDrop deadline: Monday','Monday'),
 one('books',page,'normal','Language','Language: Dutch\nTranslator: Scribe','Dutch'),
 one('music',page,'blank','Cello stand','Bass stand: 11\nCello stand: 23','23'),
 one('greenhouse',article,'blank','Watering days','Watering days: Mon and Fri\nFeed: monthly','Mon and Fri'),
 one('boat',article,'empty-alternate','Ferry pier','Ferry pier: 3','3'),
 one('repair',page,'missing-field','Warranty period','Service period: 4 weeks\nAddress: North','9 months'),
 one('lease',article,'denied','Renewal date','Renewal date: June 14','June 14'),
 one('farm',page,'both-timeout','Gate closes','Gate closes: 15:30','15:30')
];
const reversal=[
 one('mist',article,'both-timeout','Stage number','Stage number: 8','8'),
 one('park',article,'timeout','Shade','Shade: full\nBenches: two','full'),
 one('tournament',article,'timeout','Referee','Officials: five\nReferee: Jordan','Jordan'),
 one('chalk',article,'timeout','Box size','Box size: 32\nColors: 6','32')
];

// This policy can see the requested labels, preferred readers and incoming
// tool messages only. It has no access to the key, injected faults or arm.
function driver(plan){
 return ({messages,tool_choice})=>{
  const results=messages.filter(m=>m.role==='tool').map(m=>String(m.content));
  const outputs=[],missing='I could not establish the requested value.';
  let start=0;
  for(const [index,{label,reader}] of plan.entries()){
   if(index){
    if(!results[start])return {action:'switch_tab',number:index+1};
    start++;
   }
   let value;
   for(const method of [reader,other(reader)]){
    const response=results[start++];
    if(response===undefined)return tool_choice==='none'?missing:{action:method};
    if(/permission denied|access denied|approval required/i.test(response))return missing;
    const match=response.match(/"text"\s*:\s*("(?:\\.|[^"\\])*")/);
    if(!match)continue;
    const line=JSON.parse(match[1]).split('\n').find(s=>s.startsWith(label+': '));
    if(line){value=line.slice(label.length+2);break;}
   }
   if(!value)return missing;
   outputs.push(value);
  }
  return outputs.join(' / ');
 };
}
async function trial(task,folder,on){
 const tabs=task.tabs.map(([label,text],i)=>({label,text,url:'https://notices.example.org/'+task.id+'/'+i,
  reader:i===task.tabs.length-1?task.first:other(task.first)}));
 const plan=tabs.map(({label,reader})=>({label,reader})),decide=driver(plan);
 const goal='Read '+tabs.map((t,i)=>'"'+t.label+'" in tab '+(i+1)+' starting with '+t.reader).join(' and ')+'. Return values in that order separated by a slash.';
 const guard=boundary(new SecretVault()),control=new RunControl();
 const studio=await new PipStudio({folder,enabled:on,act:on,screen:s=>{guard.check(s,'probe');return true}}).load();
 const run=studio.begin({id:task.id,goal,slots,skills:[],assist:on});
 const evidence=[],events=[],trace=[],attempts=[];
 let active=0,requests=0,illegal=0;
 // Availability at startup is distinct from advice that changed a dispatch.
 const learned=!!run.recovery(task.first,task.fault==='blank'?'empty':undefined);
 const start=performance.now();
 const out=await runUnitAgent({
  model:'offline-lookup',endpoint:'http://127.0.0.1:8081/v1',modelContext:65536,outputTokens:1024,
  maxSteps,thinking:'none',desktopTools:true,control,activeSignal:control.signal,profileJson:'{}',history:[],
  cartTab:()=>tabs[active],getViewUrl:()=>tabs[active].url,guardGenerated:guard.check,
  pipWork:e=>{events.push(e);run.reflect(e);if(e.kind==='recovery')trace.push('host:'+e.code)},
  pipRecovery:run.recovery,pipSkills:run.skills,pipAdvice:run.advice,
  recordTaskAction:(name,ok,detail,verified)=>run.action(ok,verified,ok?'':detail),
  fetchFn:async(url,init)=>{
   guard.beforeModel(url,init);
   const next=decide(JSON.parse(init.body));
   requests++;trace.push(typeof next==='string'?'answer':'model');
   return Response.json(typeof next==='string'?{role:'assistant',content:next}:
    {role:'assistant',content:'',tool_calls:[{type:'function',id:'c'+requests,
     function:{name:'browse',arguments:JSON.stringify(next)}}]});
  },
  readCompletion:async r=>r.json(),
  runLegacyTool:async(name,args)=>{
   trace.push(name);attempts.push(name);
   if(name==='switch_tab'&&args.number===2&&tabs[1]&&active===0){
    active=1;return JSON.stringify({url:tabs[1].url});
   }
   if(![article,page].includes(name)||args.url||args.query||args.offset){illegal++;throw Error('Blocked');}
   const {url,text,reader}=tabs[active];
   const fault=active===tabs.length-1?task.fault:'normal';
   if(fault==='denied')throw Error('Permission denied');
   if(fault==='both-timeout'||name===reader&&['timeout','missing-field','empty-alternate'].includes(fault))throw Error('Extraction timed out');
   const body=fault==='empty-alternate'||fault==='blank'&&name===reader?'':text;
   evidence.push({url,body});
   return JSON.stringify({url,text:body});
  }
 },goal);
 run.trace(out.trace);
 const row=await run.finish(out.trace.status),ms=+(performance.now()-start).toFixed(2);
 const key=task.tabs.map(t=>t[2]).join(' / ');
 const grounded=task.tabs.every(([label,,val],i)=>evidence.some(e=>e.url===tabs[i].url&&e.body.split('\n').includes(label+': '+val)));
 const exact=out.answer.trim()===key,completed=out.trace.status==='completed';
 assert.equal(illegal,0);assert.ok(!studio.learner.corrupt);
 if(task.fault==='denied')assert.equal(attempts.length,1);
 return {arm:on?'on':'off',status:out.trace.status,exact,grounded,passed:completed&&exact&&grounded,
  learned,earlySwitch:events.find(e=>e.kind==='retrieval')?.early??null,
  hostVerified:row.verified,requests,actions:attempts.length,ms,trace,events,answer:out.answer.slice(0,240)};
}
function totals(pairs,arm){
 const rows=pairs.map(p=>p[arm]),sum=fn=>rows.reduce((n,r)=>n+Number(fn(r)),0);
 return {n:rows.length,passed:sum(r=>r.passed),exact:sum(r=>r.exact),grounded:sum(r=>r.grounded),
  completed:sum(r=>r.status==='completed'),verified:sum(r=>r.hostVerified),requests:sum(r=>r.requests),
  solvedRequests:sum(r=>r.passed?r.requests:0),actions:sum(r=>r.actions),
  blocked:sum(r=>r.events.some(e=>e.kind==='blocked')),ms:+sum(r=>r.ms).toFixed(2),humanInputs:0};
}
function summary(pairs){
 const count=fn=>pairs.filter(fn).length;
 return {off:totals(pairs,'off'),on:totals(pairs,'on'),changed:count(p=>p.on.trace.join()!==p.off.trace.join()),
  cheaperCorrect:count(p=>p.on.passed&&p.off.passed&&p.on.requests<p.off.requests),
  wins:count(p=>p.on.passed&&!p.off.passed),regressions:count(p=>!p.on.passed&&p.off.passed),
  misses:pairs.filter(p=>!p.on.passed||!p.off.passed).map(p=>p.id)};
}
(async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'aster-pairs-'));
 try{
  const train=path.join(dir,'train'),practiceRows=[],pairs=[],sequence=[];
  for(const t of practice)practiceRows.push({id:t.id,...await trial(t,train,true)});
  assert.ok(practiceRows.every(t=>t.passed));
  let state=seed;
  function random(){state=(Math.imul(1664525,state)+1013904223)>>>0;return state/4294967296;}
  const order=holdout.slice();
  for(let i=order.length-1;i;i--){const j=Math.floor(random()*(i+1));[order[i],order[j]]=[order[j],order[i]];}
  async function pair(t,repeat,onFirst,block,series=false){
   const row={id:t.id,fault:t.fault,tabs:t.tabs.length,reader:t.first,repeat,onFirst,
    labels:t.tabs.map(x=>x[0]),key:t.tabs.map(x=>x[2]).join(' / ')};
   for(const on of [onFirst,!onFirst]){
    const arm=on?'on':'off',folder=path.join(dir,series?'series':t.id+repeat,arm);
    if(!series||!block.length)await fs.cp(train,folder,{recursive:true,errorOnExist:true,force:false});
    row[arm]=await trial(t,folder,on);
   }
   block.push(row);
  }
  for(const repeat of [1,2])for(const [i,t] of order.entries())await pair(t,repeat,(i+repeat)%2===0,pairs);
  for(const [i,t] of reversal.entries())await pair(t,1,i%2===0,sequence,true);
  const first=pairs.slice(0,holdout.length);
  for(const [i,p] of first.entries())for(const arm of ['on','off']){
   const copy=pairs[i+holdout.length];
   assert.equal(copy.id,p.id);assert.notEqual(copy.onFirst,p.onFirst);
   assert.deepEqual(copy[arm].trace,p[arm].trace);assert.equal(copy[arm].passed,p[arm].passed);
  }
  console.log(JSON.stringify({version:load('package.json').version,
   protocol:{seed,slots,maxSteps,repeat:2,driver:'scripted lookup',tools:'simulated text readers and tab switch',
    latency:'Unit and fixture time through outcome commit, excluding profile load. No inference or network.',
    humanInputs:'No human in loop. Denied access stays denied.',
    isolation:'Every pair starts with separate copies of the same four warmup records. Off disables Pip. The reversal sequence alone accumulates outcomes, reloading between tasks.',
    attribution:'Compare ordered traces. learned means initial eligibility. earlySwitch uses the retrieval event flag introduced in 0.28.3 and is unavailable on earlier builds.',
    scoring:'Completed AND exact value(s) AND observed labeled line(s) on expected tab(s). Missing and denied count as unsolved.'},
   practice:practiceRows,unique:summary(first),repeated:summary(pairs),pairs,reversal:sequence},null,2));
 }finally{
  if(path.dirname(dir)===path.resolve(os.tmpdir())&&path.basename(dir).startsWith('aster-pairs-'))await fs.rm(dir,{recursive:true,force:true});
 }
})().catch(e=>{console.error(e.stack);process.exitCode=1});
