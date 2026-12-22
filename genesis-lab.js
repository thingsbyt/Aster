'use strict';
const fs=require('node:fs/promises'),path=require('node:path');
const {randomInt,createHash}=require('node:crypto');
const {atomic}=require('./aster-shield');
const {classify}=require('./strategy-lab');
const {benchmark,caseId}=require('./agent-benchmark');
const topics=['math','source','seats'];
const school=require('./defender-school');
const subjects=school.skills;
const prompts={
 build:['Keep the requested deliverable active through status questions.','If a skill is required, load it before drafting the artifact.','Check the exact control label and requested file name before writing.','After a side question, return to the unfinished build without asking to proceed.'],
 browser:['Read the current selection before relying on a label.','Distinguish selected controls from merely available ones.','Use the most recent visible state as evidence.','Quote the active setting exactly and exclude the previous one.'],
 math:['Write down the required unit before calculating.','Keep intermediate values unrounded.','Compare the final number to the worksheet row and the requested unit.','Estimate the expected magnitude before checking the exact result.'],
 source:['Start from the current record and ignore superseded entries.','Capture the decisive sentence before drafting.','Check that each reference supports the exact claim next to it.','Check for competing dates before choosing which passage to cite.'],
 seats:['Remove unavailable and nonconsecutive groups before comparing prices.','Check every seat is in the same row and belongs to one available listing.','Compare the group totals including per-seat charges.','Validate the selected group size and charges against its quoted listing.']
};
const hash=s=>createHash('sha256').update(String(s)).digest('hex').slice(0,24);
const families=['math','source','seats','build','code','browser','other'];
const motifs=['tool','answer','test','revision','none'];
const loads=['normal','queue','context','vram'];
const valid=n=>Number.isInteger(n)&&n>=0&&n<1e8;
function blank(){return {rows:[],experiments:[],seq:0,notes:[]};}
function family(text,kind,ticket){
 if(ticket)return 'seats';
 return ({calculation:'math',web_research:'source',interactive_web:'browser',coding:'code',creative_build:'build'})[classify(text,kind)]||'other';
}
function cleanGroup(g){
 const x=blank();
 if(!g||!Array.isArray(g.rows)||!Array.isArray(g.experiments)||!valid(g.seq))throw Error('Bad study');
 x.seq=g.seq;x.notes=school.clean(g.notes);
 for(const r of g.rows.slice(-120)){
  if(!r||!families.includes(r.family)||!motifs.includes(r.miss)||![true,false,null].includes(r.pass)||!valid(r.ms)||!valid(r.tokens)||!valid(r.calls)||!loads.includes(r.load)||!valid(r.hits))continue;
  x.rows.push({family:r.family,miss:r.miss,pass:r.pass,ms:r.ms,tokens:r.tokens,calls:r.calls,load:r.load,hits:r.hits});
 }
 for(const e of g.experiments.slice(-60)){
  if(!subjects.includes(e?.topic)||!valid(e.id)||!valid(e.a)||e.a>3||!valid(e.b)||e.b>3||e.a===e.b||!Array.isArray(e.pairs)||!Array.isArray(e.live))continue;
  const pairs=e.pairs.slice(0,12).filter(p=>p&&valid(p.seed)&&[0,1,2,3].includes(p.result)&&valid(p.baseMs)&&valid(p.altMs)&&valid(p.baseTokens)&&valid(p.altTokens));
  for(let j=0;j<pairs.length;j++){
     const {seed,result,baseMs,altMs,baseTokens,altTokens}=pairs[j];
     pairs[j]={seed,result,baseMs,altMs,baseTokens,altTokens};
   }
   const live=e.live.filter(v=>[0,1,2,3].includes(v)).slice(-20);
  const copy={topic:e.topic,id:e.id,a:e.a,b:e.b,pairs,live,retired:!!e.retired,auto:e.auto===true,at:Number.isSafeInteger(e.at)&&e.at>0?e.at:0,expired:e.expired===true};
  if(pairs.length!==e.pairs.length||new Set(pairs.map(p=>p.seed)).size!==pairs.length)copy.retired=true;
  x.experiments.push(copy);
 }
 return x;
}
function summarize(pairs){
 let base=0,hint=0,wins=0,losses=0,ms=0,ams=0,tokens=0,at=0;
 for(const p of pairs){
   if(p.result&1)base++;if(p.result&2)hint++;
   if(p.result===2)wins++;if(p.result===1)losses++;
   ms+=p.baseMs;ams+=p.altMs;tokens+=p.baseTokens;at+=p.altTokens;
 }
 return {n:pairs.length,base,hint,wins,losses,ms,ams,tokens,at};
}
function state(e){
 const d=summarize(e.pairs.slice(0,6)),v=summarize(e.pairs.slice(6));
 if(e.retired)return 'retired';
 if(d.n<6)return 'exploring';
 if(d.wins<2||d.losses||!d.ms||!d.ams||d.ams>1.35*d.ms||d.tokens&&d.at>1.35*d.tokens)return 'retired';
 if(v.n<6)return 'confirming';
 if(v.wins<3||v.losses||!v.ms||!v.ams||v.ams>1.35*v.ms||v.tokens&&v.at>1.35*v.tokens)return 'retired';
 const used=e.live.filter(n=>n>=2).slice(-5);
 if(used.length>=2&&used.filter(n=>n===2).length>=2)return 'retired';
 return 'pilot';
}
function rationale(e){
 const stage=state(e);
 if(e.expired)return 'This evidence is more than two weeks old. The tactic is no longer in use.';
 if(stage==='pilot')return 'Both rounds cleared the cost and accuracy limits. During interventions, one in four eligible tasks is assigned to the original strategy on average.';
 if(stage==='exploring')return 'Gathering the first six comparisons. No change to live tasks.';
 if(stage==='confirming')return 'Discovery passed. Testing on six new examples before using this idea.';
 if(e.live.filter(n=>n>=2).slice(-5).filter(n=>n===2).length>=2)return 'Two recent assisted tasks missed verification. The original strategy is back in use.';
 for(const [label,s,need] of [['Discovery',summarize(e.pairs.slice(0,6)),2],['Confirmation',summarize(e.pairs.slice(6)),3]]){
   if(s.losses)return label+' lost a case that the original solved.';
   if(s.wins<need)return label+' required '+need+' wins. The idea earned '+s.wins+'.';
   if(!s.ms||!s.ams||s.ams>1.35*s.ms)return label+' missed the time limit.';
   if(s.tokens&&s.at>1.35*s.tokens)return label+' missed the token limit.';
 }
 return 'Retired because the comparison record could not be validated.';
}
function describe(e){
 return {...summarize(e.pairs),why:rationale(e),id:e.id,topic:e.topic,stage:state(e),cue:prompts[e.topic][e.a]+' '+prompts[e.topic][e.b],
  held:summarize(e.pairs.slice(6)),live:summarize(e.live.map(v=>({result:v===3?2:v===1?1:0,baseMs:0,altMs:0,baseTokens:0,altTokens:0}))),
  assisted:e.live.filter(x=>x>=2).length,original:e.live.filter(x=>x<2).length,last:e.pairs.at(-1)?.result};
}
function propose(g,focus='auto'){
 const selected=subjects.includes(focus)?[focus]:[...new Set([...topics,...g.notes.filter(x=>x.queued&&subjects.includes(x.topic)).map(x=>x.topic)])];
 const list=[];
 for(const topic of selected){
  const all=g.experiments.filter(e=>e.topic===topic);
  const e=all.at(-1);
  if(e&&state(e)==='pilot')continue;
  const rows=g.rows.filter(r=>r.family===topic&&r.pass!==null).slice(-16);
  const missed=rows.filter(r=>!r.pass);
  const rank=(1+missed.length)/(2+rows.length)+1/(1+all.length)+(e&&['exploring','confirming'].includes(state(e))?3:0);
  if(e&&state(e)!=='retired'){list.push({rank,e});continue;}
  const why=g.notes.find(n=>n.topic===topic&&n.queued)?.why;
   const first=why==='interruption'?3:why==='revision'?2:why==='evidence'?1:missed.at(-1)?.miss==='answer'?2:0;
  const options=[];
  for(let a=0;a<4;a++)for(let b=0;b<4;b++)if(a!==b&&!all.some(t=>t.a===a&&t.b===b)){
   // Favor components that helped other pairs, penalize unhelpful combinations.
   const transfer=all.filter(t=>t.a===a||t.b===b).reduce((z,t)=>{const r=summarize(t.pairs);return z+(r.wins-r.losses)/(r.n+2);},0);
   options.push({a,b,value:transfer+(a===first ? .4 : 0)+(b===(first+2)%4 ? .2 : 0)});
  }
  const pick=options.sort((a,b)=>b.value-a.value)[0];
  if(pick)list.push({rank,e:{topic,id:g.seq+1,a:pick.a,b:pick.b,pairs:[],live:[],retired:false}});
 }
 return list.sort((a,b)=>b.rank-a.rank)[0]?.e||null;
}
function stats(rows){
 const known=rows.filter(x=>x.pass!==null);
 const median=a=>a.length?a.sort((a,b)=>a-b)[Math.floor(a.length/2)]:null;
 return {runs:rows.length,verified:known.filter(x=>x.pass).length,judged:known.length,unknown:rows.length-known.length,
   ms:median(known.map(x=>x.ms)),tokens:median(known.map(x=>x.tokens).filter(Boolean)),calls:known.reduce((n,r)=>n+r.calls,0),savedSchema:known.reduce((n,r)=>n+r.hits,0)};
}
class Genesis{
 constructor({folder,policy=()=>({}),rand=n=>randomInt(n),notify=()=>{},clock=Date.now}={}){
  this.clock=clock;this.self=school.settings();
  this.file=folder&&path.join(folder,'genesis-v1.json');this.rand=rand;this.policy=policy;this.notify=notify;
  this.groups={};this.pending=Promise.resolve();this.epoch=0;this.error=false;this.busy=false;
 }
 async load(){
  if(this.file)try{
   const d=JSON.parse(await fs.readFile(this.file,'utf8'));if(d.v!==1||!d.groups||Array.isArray(d.groups))throw Error();
   this.self=school.settings(d.self);
   for(const [k,g] of Object.entries(d.groups).slice(-16))if(/^[0-9a-f]{24}$/.test(k))this.groups[k]=cleanGroup(g);
  }catch(e){if(e.code!=='ENOENT'){this.error=true;this.groups={};}}
  return this;
 }
 save(k,g){
  if(this.error)return;
  if(k){delete this.groups[k];this.groups[k]=g;}
  if(Object.keys(this.groups).length>16)delete this.groups[Object.keys(this.groups)[0]];
  if(this.file){
   const wire=JSON.stringify({v:1,groups:this.groups,self:this.self});
   this.pending=this.pending.then(()=>atomic(this.file,wire)).catch(()=>{this.error=true;});
  }
  try{this.notify();}catch{}
 }
 pause(){this.epoch++;}
 clear(){this.pause();this.groups={};this.error=false;this.self=school.settings({automatic:this.self.automatic,attempts:this.self.attempts});this.save();}
 education(key,now=this.clock()){
  const g=this.groups[hash(key)]||blank();
  const queue=school.pending(g,now,state).filter(n=>propose(g,n.topic)).map(n=>({topic:n.topic,name:school.names[n.topic]}));
  const items=g.notes.map(n=>{
   const e=g.experiments.findLast(x=>x.topic===n.topic),detail=e?describe(e):null;
   const pending=queue.some(x=>x.topic===n.topic);
   const status=n.topic==='other'?'Recorded only':n.tries>=3?'Waiting for new evidence':
    now-n.at>=school.AGE?'Archived':detail?.stage==='pilot'?'Pilot':pending?'Queued':detail?.stage==='retired'?'Retired':'Recorded';
   return {name:school.names[n.topic],topic:n.topic,why:school.reasons[n.why],count:n.count,miss:n.miss,status,detail};
  });
  return {items,queue};
 }
 async notice(t,n,legacy=null){
  if(!this.self.automatic||!this.policy().learn||this.error||!t||t.epoch!==this.epoch||!n)return false;
  if(legacy&&this.self.imported===hash(legacy))return true;
  const g=this.groups[t.k]||blank();
  if(!school.record(g,n,this.clock()))return false;
  if(legacy)this.self.imported=hash(legacy);
  this.save(t.k,g);await this.pending;
  return !this.error&&t.epoch===this.epoch&&this.policy().learn&&this.self.automatic;
 }
 failedPractice(key,topic){
  const k=hash(key),g=this.groups[k],n=g?.notes.find(x=>x.topic===topic);
  if(n){n.tries=Math.min(3,n.tries+1);n.last=this.clock();this.save(k,g);}
 }
 expire(g){
  let changed=false;
  for(const e of g.experiments){
   if(!e.retired&&e.auto&&(!e.at||this.clock()-e.at>=school.AGE||e.at>this.clock())){
    e.retired=true;e.expired=true;changed=true;
   }
  }
  return changed;
 }
 growth(key){
  const g=this.groups[hash(key)]||blank();
  const tested=g.experiments.map(e=>({...describe(e),automatic:e.auto===true}));
  return {earlier:stats(g.rows.slice(-20,-10)),recent:stats(g.rows.slice(-10)),total:stats(g.rows),
   trials:tested.map(({id,topic,stage,assisted,original,live,automatic})=>({id,topic,stage,assisted,original,automatic,
    aided:live.hint,baseline:live.base}))};
 }
 snapshot(key,focus='auto'){
  const g=this.groups[hash(key)]||blank(),e=propose(g,focus);
  return {error:this.error,running:this.busy,stats:stats(g.rows),recent:g.rows.slice(-24),next:e?describe(e):null,
    experiments:g.experiments.filter((e,i,a)=>i>=a.length-8||state(e)==='pilot').reverse().map(describe),byFamily:families.map(f=>({family:f,...stats(g.rows.filter(r=>r.family===f))})).filter(r=>r.runs)};
 }
 start(key,topic){
  const p=this.policy();if(!p.learn||this.error)return null;
  const k=hash(key),g=this.groups[k]||blank();
  if(this.expire(g))this.save(k,g);
  const e=g.experiments.findLast(x=>x.topic===topic&&state(x)==='pilot'&&(!x.auto||this.self.automatic));
  const pilot=p.act&&e?e:null,arm=!!pilot&&this.rand(4)!==0;
  return {k,epoch:this.epoch,topic,arm,id:pilot?.id,cue:arm?describe(pilot).cue:''};
 }
 finish(t,r){
  if(!t||!families.includes(t.topic)||t.epoch!==this.epoch||!this.policy().learn||this.error)return;
  const g=this.groups[t.k]||blank();
  const pass=!t.omitted&&typeof r.pass==='boolean'?r.pass:null;
  const num=n=>valid(n)?n:0;
  const miss=pass===false&&motifs.includes(r.miss)?r.miss:'none';
  g.rows.push({family:t.topic,pass,miss,ms:num(r.ms),tokens:num(r.tokens),calls:num(r.calls),hits:num(r.hits),load:loads.includes(r.load)?r.load:'normal'});
  g.rows=g.rows.slice(-120);
  const e=g.experiments.find(x=>x.id===t.id);
  if(e&&state(e)==='pilot'&&pass!==null&&this.policy().act){
   e.live=[...e.live,Number(t.arm)*2+Number(pass)].slice(-20);
   if(state(e)==='retired')e.retired=true;
  }
  this.save(t.k,g);
 }
 async pair({key,port,focus,signal,run=benchmark,onProgress,validRoute=()=>true,automatic=false}){
  if(this.busy||this.error||!this.policy().learn)throw Error('Practice unavailable. Check Adaptive mode and the journal.');
  const k=hash(key),g=this.groups[k]||blank();
  if(this.expire(g))this.save(k,g);
  const e=propose(g,focus),route=port.route,epoch=this.epoch;
  if(!e)throw Error('No new comparison is available for this focus.');
  this.busy=true;
  try{
   signal?.throwIfAborted();
   const taken=new Set(g.experiments.filter(item=>item.topic===e.topic).flatMap(item=>item.pairs.map(p=>caseId(e.topic,p.seed))));
   for(let i=0;i<16;i++)taken.add(caseId(e.topic,5100000+100*i+topics.indexOf(e.topic)));
   let seed=100000*e.pairs.length+this.rand(99999)+1;
   for(let offset=0;taken.has(caseId(e.topic,seed));offset++){
     if(offset>128)throw Error('No fresh fixture available. Pair discarded.');
     seed++;
   }
   const report=await run({port,pairs:1,suite:e.topic,signal,seed,variantCue:describe(e).cue,onProgress});
   signal?.throwIfAborted();
   if(epoch!==this.epoch||!this.policy().learn||this.error||automatic&&!this.self.automatic||port.route!==route||!validRoute())throw Error('Learning or model changed. Pair discarded.');
   const rows=report?.rows||[],a=rows.find(x=>x.arm==='baseline'),b=rows.find(x=>x.arm==='alternative');
   if(report.seed!==seed||report.suite!==e.topic||rows.length!==2||!a||!b||rows.some(x=>x.pair!==1||typeof x.pass!=='boolean'||!valid(x.steps)||!x.steps||!valid(x.ms)||!valid(x.tokens)||/timeout|protocol|out of scope/.test(x.reason)))throw Error('Incomplete pair. No credit assigned.');
   if(e.id>g.seq){g.seq=e.id;g.experiments=[...g.experiments,e].slice(-60);}
   if(automatic)e.auto=true;
   e.at=this.clock();
   e.pairs.push({seed,result:Number(a.pass)+2*Number(b.pass),baseMs:a.ms,altMs:b.ms,baseTokens:a.tokens,altTokens:b.tokens});
   if(state(e)==='retired')e.retired=true;
   const note=g.notes.find(x=>x.topic===e.topic);
   if(note){
     note.last=this.clock();note.tries=0;
     if(e.retired||state(e)==='pilot')note.queued=false;
   }
   this.save(k,g);await this.pending;
   return {...describe(e),seed};
  }finally{this.busy=false;}
 }
}
module.exports={Genesis,propose,state,describe,stats,family,topics};
