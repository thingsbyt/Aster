'use strict';
// Only these data files travel. Never enumerate a profile or execute an imported
// capsule. The caller owns encryption, a quiescent source, and the final swap.
const fs = require('node:fs/promises');
const {constants} = require('node:fs');
const path = require('node:path');
const {isDeepStrictEqual: equal} = require('node:util');
const {hash} = require('./arena-coordination');
const {PIP_MODES, PipMind, pipContainsSecret} = require('./unit-pip-habitat');
const obj = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const uint = (n,max=Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(n) && n>=0 && n<=max;
const bool = x => typeof x === 'boolean';
const hex = (s,n=64) => typeof s === 'string' && s.length===n && /^[a-f0-9]+$/.test(s);
const list = (a,n,check) => Array.isArray(a) && a.length<=n && (!check || a.every(check));
const entries = (o,n,check) => obj(o) && Object.keys(o).length<=n && Object.entries(o).every(([k,v])=>check(k,v));
const only = (o,keys) => obj(o) && Object.keys(o).every(k=>keys.includes(k));
const fields = (o,names,check) => obj(o) && names.every(k=>check(o[k]));
const timestamp = x => typeof x==='string' && Number.isFinite(Date.parse(x));

// Reject lossy serialization, prototype keys, accessor properties, cycles and
// permission data before calling any learner validator or JSON.stringify.
const forbidden = /^(?:__proto__|constructor|prototype|toJSON|api[_-]?key|password|privateKey|secrets|cookies|accessToken|refreshToken|sitePermissions|autoActionDomains|paymentSession|walletAccess|permissions|grants)$/i;
function plain(x,depth=0) {
 if(depth>80)return false;
 if(x===null||bool(x)||typeof x==='string')return true;
 if(typeof x==='number')return Number.isFinite(x)&&!Object.is(x,-0);
 if(typeof x!=='object')return false;
 const array=Array.isArray(x);
 if(Object.getPrototypeOf(x)!==(array?Array.prototype:Object.prototype))return false;
 const keys=Reflect.ownKeys(x);
 if(array&&keys.length!==x.length+1)return false;
 for(const k of keys){
  if(array&&k==='length')continue;
  if(typeof k!=='string'||forbidden.test(k)||array&&(!uint(+k,x.length-1)||String(+k)!==k))return false;
  const d=Object.getOwnPropertyDescriptor(x,k);
  if(!d.enumerable||!Object.hasOwn(d,'value')||!plain(d.value,depth+1))return false;
 }
 return true;
}

function passport(p){
 if(!obj(p)||!/^pip-[a-f0-9]{8}-[a-f0-9]{3}$/.test(p.thing_id)||!p.lineage_id||
    typeof p.lineage_id!=='string'||!timestamp(p.birth_ts)||!uint(p.generation)||
    !obj(p.genome)||!hex(p.genome_hash,16)||!list(p.provenance,120)||!p.provenance.length)return false;
 // The running journal retains a suffix. Its first predecessor may already
 // have expired, but every retained event and the current head must agree.
 let previous=p.provenance[0].prevHash;
 for(const {hash:digest,...entry} of p.provenance){
  if(!hex(previous)||entry.prevHash!==previous||entry.thing_id!==p.thing_id||
     !timestamp(entry.ts)||typeof entry.kind!=='string'||hash(entry)!==digest)return false;
  previous=digest;
 }
 return previous===p.chain_head;
}
function mind(m){
 const channels=m?.sensoryChannelNames;
 if(!list(channels,128,x=>typeof x==='string'&&x.length>0)||!channels.length||
    new Set(channels).size!==channels.length||!obj(m.genome)||!obj(m.ablations)||
    !uint(m.totalUpdates)||!list(m.openDebts,25,obj)||!list(m.closedDebts,50,obj))return false;
 // Compare the saved matrices against the runtime architecture with the
 // original sensory vocabulary, before its loader extends older inputs.
 const spec=new PipMind({sensoryChannels:channels}).serialize();
 const fits=(x,shape)=>Array.isArray(shape)?
  Array.isArray(x)&&x.length===shape.length&&x.every((v,i)=>fits(v,shape[i])):Number.isFinite(x);
 return only(m,Object.keys(spec))&&Object.keys(spec).every(k=>{
  if(['sensoryChannelNames','openDebts','closedDebts'].includes(k))return true;
  if(k==='ablations')return entries(m[k],16,(key,v)=>Object.hasOwn(spec[k],key)&&bool(v));
  if(k==='genome')return fields(m.genome,Object.keys(spec.genome),Number.isFinite);
  return fits(m[k],spec[k]);
 });
}
function habitat(d){
 const p=d.partridge,g=d.guardian;
 return only(d,['version','mode','lastEpisodeWakes','plasticityFreezeCount','lifetimeActuators',
   'curiosityProposal','development','partridge','director','immune','savedAt','passport','mind','guardian'])&&
  d.version===1&&PIP_MODES.includes(d.mode)&&timestamp(d.savedAt)&&passport(d.passport)&&mind(d.mind)&&
  obj(d.development)&&obj(g)&&bool(g.quarantined)&&list(g.incidents,200,obj)&&
  obj(p)&&list(p.generationSnapshots,8,x=>obj(x)&&mind(x.mind))&&list(p.experimentLedger,25,obj)&&
  (d.director===null||obj(d.director?.buckets)&&uint(d.director.totalScoredEpisodes))&&
  obj(d.immune)&&(!d.immune.pendingDojoProposal?.mind||mind(d.immune.pendingDojoProposal.mind));
}
function journal(d){
 const {restore,topics}=require('./defender-companion');
 return only(d,['v','name','named','focus','groups'])&&d.v===1&&typeof d.name==='string'&&
  /^[\p{L}][\p{L}\p{M} '0-9-]{0,21}$/u.test(d.name)&&['auto',...topics].includes(d.focus)&&
  entries(d.groups,16,(key,x)=>{
   if(!hex(key,24)||!uint(x?.runs)||!Array.isArray(x.journal)||!obj(x.trials))return false;
   const clean=restore(x);
   // A persisted in-flight decision becomes "unknown" the next time Aster opens.
   const normalized=x.decisions?.map(r=>r.end==='pending'?{...r,end:'unknown'}:r);
   return Object.keys(x).every(k=>equal(k==='decisions'?normalized:x[k],clean[k]));
  });
}
function ecology(d){
 const adaptation=require('./defender-adaptation'), inquiry=require('./guided-inquiry');
 return only(d,['v','goal','paused','last','groups'])&&d.v===1&&bool(d.paused)&&hex(d.last,20)&&
  inquiry.goals.includes(d.goal)&&Object.hasOwn(d.groups,d.last)&&entries(d.groups,12,(key,x)=>{
   if(!hex(key,20)||!obj(x))return false;
   const counts=[...require('./defender-ecology').roles,'hint','control','inspect','alternate'];
   if(!only(x,[...counts,'population','study','routes','misses'])||
      !fields(x,counts,r=>uint(r?.pass)&&uint(r.fail)))return false;
   const populations=require('./pip-core').load(x.population,adaptation.available);
   return (!x.population||equal(populations,x.population))&&
    (!x.study||equal(inquiry.hydrate(x.study),x.study))&&
    (!x.routes||equal(adaptation.hydrate(x.routes),x.routes))&&
    (!x.misses||equal(adaptation.curiosity(x.misses),x.misses));
  });
}
function genesis(d){
 const school=require('./defender-school'), valid=n=>uint(n,99999999);
 const row=r=>['math','source','seats','build','code','browser','other'].includes(r.family)&&
  ['tool','answer','test','revision','none'].includes(r.miss)&&[true,false,null].includes(r.pass)&&
  ['normal','queue','context','vram'].includes(r.load)&&fields(r,['ms','tokens','calls','hits'],valid);
 const pair=p=>uint(p.result,3)&&fields(p,['seed','baseMs','altMs','baseTokens','altTokens'],valid);
 const experiment=e=>school.skills.includes(e.topic)&&valid(e.id)&&uint(e.a,3)&&uint(e.b,3)&&e.a!==e.b&&
  list(e.live,20,v=>uint(v,3))&&list(e.pairs,12,pair)&&new Set(e.pairs.map(p=>p.seed)).size===e.pairs.length;
 return only(d,['v','groups','self'])&&d.v===1&&(!d.self||equal(school.settings(d.self),d.self))&&
  entries(d.groups,16,(key,g)=>hex(key,24)&&only(g,['rows','seq','experiments','notes'])&&valid(g.seq)&&
   list(g.rows,120,row)&&list(g.experiments,60,experiment)&&(!g.notes||equal(school.clean(g.notes),g.notes)));
}
function training(d){
 if(!require('./training-center').validState(d))return false;
 const {World}=require('./pip-world');
 const world=w=>World.load(w.memory)&&(!w.alternate||World.load(w.alternate));
 if(d.world&&!world(d.world)||d.archive&&!list(d.archive,8,world)||d.worlds&&!list(d.worlds,40,obj))return false;
 if(d.maze&&(!d.maze.verified||!uint(d.maze.seed)||
  !fields(d.maze.memory,['facts','direct','triggers','growth','traces','mismatch'],Array.isArray)))return false;
 return only(d,['v','history','queue','muted','weights','started','pending','limit','discovery','transfer',
   'designer','cycle','world','archive','worlds','maze','mazeScores']);
}
function strategies(d){
 const {trials}=require('./strategy-lab');
 return only(d,['protocol','mode','buckets','suggestions'])&&d.protocol===1&&['adaptive','freeze','off'].includes(d.mode)&&
  (!d.suggestions||entries(d.suggestions,Object.keys(trials).length,(key,s)=>Object.hasOwn(trials,key)&&uint(s.variant,1)&&typeof s.source==='string'))&&
  entries(d.buckets,128,(key,b)=>hex(key,20)&&Object.hasOwn(trials,b.family)&&typeof b.reason==='string'&&
   ['trial','promoted','retired'].includes(b.state)&&[undefined,0,1].includes(b.variant)&&
   list(b.rows,168,r=>bool(r.pass)&&uint(r.ms)&&uint(r.tokens)&&bool(r.arm)&&['serve','trial'].includes(r.phase)));
}
function adapter(d){
 const {validateRule,RULE_STATES}=require('./unit-adapter'),ids=new Set();
 return only(d,['schemaVersion','name','enabled','activeModel','strategies','rules','ledger'])&&
  d.schemaVersion===1&&bool(d.enabled)&&typeof d.name==='string'&&typeof d.activeModel==='string'&&
  entries(d.strategies,64,(_,s)=>bool(s.enabled)&&uint(s.runs))&&
  list(d.rules,120,r=>{
   const {fingerprint}=validateRule(r);
   if(typeof r.id!=='string'||!r.id||ids.has(r.id)||ids.has(fingerprint)||!RULE_STATES.includes(r.status))return false;
   ids.add(r.id);ids.add(fingerprint);return true;
  })&&list(d.ledger,160,r=>only(r,['at','action','ruleId','title','detail'])&&timestamp(r.at)&&
   fields(r,['action','ruleId','title','detail'],v=>typeof v==='string'&&!pipContainsSecret(v)));
}
function outcomes(d){
 const columns={reads:3,emptyReads:2,skills:2**48-1};
 const valid=r=>Array.isArray(r)&&r.length===12&&
  [5,65535,1,3,1,1e6,1e6,1e6,1e6,604800000,16,15].every((n,i)=>uint(r[i],n))&&
  (!r[4]||!r[3]&&!r[10]&&r[7]>0);
 return only(d,['version','digest','rows',...Object.keys(columns).flatMap(k=>[k,k+'Digest'])])&&
  d.version===1&&list(d.rows,384,valid)&&hash(d.rows)===d.digest&&entries(columns,3,(k,max)=>{
   const values=d[k],digest=d[k+'Digest'];
   return values===undefined?digest===undefined:
    list(values,d.rows.length,v=>uint(Math.abs(v),max)&&typeof v==='number')&&
     values.length===d.rows.length&&hash([d.digest,values])===digest;
  });
}
function team(d){
 return only(d,['version','rows'])&&d.version===1&&list(d.rows,192,r=>Array.isArray(r)&&r.length===10&&
  [7,2,2,4096,4096,4096,4096,4096,4096,604800].every((n,i)=>uint(r[i],n))&&r[4]>0&&r[3]<=r[4]&&
  (r[2]!==1||r[8]>0&&r[3]===r[4]&&!r[6])&&(!r[1]||r[2]!==0&&r[4]>1&&r[8]>0));
}
function recovery(d){
 const groups=['coarse','fine','continuous'];
 return only(d,['version','lessons','challenged'])&&d.version===1&&only(d.lessons,groups)&&only(d.challenged,groups)&&
  groups.every(k=>['none','candidate','supported'].includes(d.lessons[k])&&bool(d.challenged[k])&&
   (d.lessons[k]!=='none'||!d.challenged[k]));
}
function workflows(rows){
 const tools=require('./unit-kernel-tools').LEGACY_TO_KERNEL_HINT;
 return list(rows,80,x=>only(x,['key','trial','pass','shown','steps'])&&hex(x.key)&&
  (x.trial==null||hex(x.trial))&&bool(x.pass)&&bool(x.shown)&&
  list(x.steps,40,s=>s===null||typeof s==='string'&&Object.hasOwn(tools,s)));
}
const sealed=check=>d=>only(d,['data','digest'])&&obj(d.data)&&hash(d.data)===d.digest&&check(d.data,d.digest);
const schemas={
 'pip-state.json':habitat,
 'pip-outcomes-v1.json':outcomes,
 'pip-team-v1.json':team,
 'defender-journal.json':journal,
 'defender-ecology.json':ecology,
 'genesis-v1.json':genesis,
 'arena-growth-v1.json':sealed((data,digest)=>require('./arena-study').readSnapshot(data,digest)),
 'arena-paths-v1.json':workflows,
 'arena-rehearsal-v1.json':sealed(data=>require('./arena-rehearsal').check(data)),
 'training-center-v1.json':sealed(training),
 'strategy-trials.json':strategies,
 'unit-adapter.json':adapter,
 'unit-recovery-memory.v1.json':recovery
};
const byteLimits={'unit-recovery-memory.v1.json':512,'pip-team-v1.json':65536,'pip-outcomes-v1.json':65536};
const charLimits={'arena-growth-v1.json':280000,'arena-paths-v1.json':200000,
 'arena-rehearsal-v1.json':12000,'training-center-v1.json':1499999};
const maxBytes=name=>byteLimits[name]||16*1024*1024;
const invalid=name=>Error('Invalid learning record in '+name+'. The original profile is unchanged.');
function validateLearning(records){
 if(!obj(records)||!plain(records))throw Error('Expected plain JSON learning records.');
 for(const [name,data] of Object.entries(records)){
  if(!Object.hasOwn(schemas,name))throw Error('Unexpected learning filename.');
  try{
   const json=JSON.stringify(data);
   if(Buffer.byteLength(json)>maxBytes(name)||json.length>charLimits[name]||!schemas[name](data))throw invalid(name);
  }catch{throw invalid(name);}
 }
}

async function directory(dir){
 const root=path.resolve(dir);
 for(let p=root;;p=path.dirname(p)){
  const stat=await fs.lstat(p);
  if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('Unsafe learning directory.');
  if(p===path.dirname(p))break;
 }
 return root;
}
async function statIfPresent(file){
 try{return await fs.lstat(file);}
 catch(e){if(e.code==='ENOENT')return null;throw e;}
}
async function readLearning(dir){
 const root=await directory(dir),records={};
 for(const name of Object.keys(schemas)){
  const file=path.join(root,name),stat=await statIfPresent(file);
  if(!stat)continue;
  if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||stat.size>maxBytes(name))throw invalid(name);
  const handle=await fs.open(file,constants.O_RDONLY|(constants.O_NOFOLLOW||0)|(constants.O_NONBLOCK||0));
  try{
   const current=await handle.stat();
   if(!current.isFile()||current.nlink!==1||current.ino!==stat.ino||current.dev!==stat.dev||current.size!==stat.size)throw invalid(name);
   const bytes=Buffer.alloc(stat.size+1);
   let n=0;
   while(n<bytes.length){
    const {bytesRead}=await handle.read(bytes,n,bytes.length-n,n);
    if(!bytesRead)break;
    n+=bytesRead;
   }
   if(n!==stat.size)throw invalid(name);
   records[name]=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,n)));
  }catch{throw invalid(name);}
  finally{await handle.close();}
 }
 validateLearning(records);
 return records;
}
async function writeLearning(dir,records){
 validateLearning(records);
 // Serialize before yielding. Preserve key order, which is significant to
 // existing provenance chains and numeric learner digests.
 const payload=Object.entries(records).map(([name,d])=>[name,JSON.stringify(d)]);
 const root=await directory(dir);
 for(const name of Object.keys(schemas)){
  if(await statIfPresent(path.join(root,name)))throw Error('The staging profile already contains learning records.');
 }
 for(const [name,json] of payload){
  await fs.writeFile(path.join(root,name),json,{encoding:'utf8',flag:'wx',mode:0o600});
 }
 const saved=await readLearning(root);
 if(!equal(saved,records)||payload.some(([name,json])=>JSON.stringify(saved[name])!==json))
  throw Error('Staged learning records did not round-trip.');
}
module.exports={readLearning,validateLearning,writeLearning};
