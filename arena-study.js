'use strict';
const fs=require('node:fs/promises'),path=require('node:path');
const {atomic}=require('./aster-shield');
const {LocalEncoder}=require('./local-encoder');
const book=require('./aster-handbook'),C=require('./arena-coordination');
const {setImmediate:yieldTurn}=require('node:timers/promises');
const course=require('./arena-course.json');
// The setup article includes the installed shortcut version. Keep its
// fingerprint stable across patch releases with identical course material.
// Any substantive edit still changes the hash, as does the full question set.
const deckRelease=book.version.replace(/\.\d+$/,'.0');
const deckRows=JSON.parse(JSON.stringify(C.records(book)).replaceAll(book.version,deckRelease));
const fingerprint=C.hash([3,deckRows,course]);
// Only reviewed decks with identical topic identities and positions can share numeric
// learning. Compare the complete source AND destination fingerprints. Never rewrite a
// save just for opening it. Keep old help text and device controls out of the runtime.
const compatibleTarget='83ccafe89d0b3520c0976e4ec89a659da9fab26a7d2cf17d671bbde89f10fd9d';
const sharedFormat='d86c61d4a6dc5830701960c5ab54034eb8c9e3ed5bcb9e0088ccab74ce068e3a'; // 0.30.0 and 0.30.1
const priorDecks=new Map([
 ['b64283569316b993002f3ee51b7c061f9d7ebe632fe277f6120afb9de7c5254a','0.18.0'],
 ['3e5aeb3b7d5f08875c2769b2889703369516d6f18a3643250c6a0c2179e7d73d','0.19.0'],
 ['704e88036a3c042842fd8f1048e7f64e65896ad99936cf45fea90afa6519c799','0.19.1'],
 ['9606019efbbb5b9ef4b1af690b9f8c62614763ad4875532fbf3bc288c5002d00','0.19.2'],
 ['9eb42f41ccc4bca5820f93ff8393a8c9cc1d1ce1dfb7d65565d7a492cfb956d8','0.20.0'],
 ['a43873c038730a6d1468ce2da139cc5e755459d2e756dbf2a39a4b27a942b8c6','0.20.1'],
 ['1907f96d468d93675ea896956feb57b92196944ac2e0c78d558343e7e5e317bb','0.20.2'],
 ['10cefbb1ce4a10a5799611c31bc65842aea42bb65df93254b5e10b80a903fa58','0.21.0'],
 ['1c754a7ddee315526ebde4605b4d6b8030472db6391ae333e425c22bec5863da','0.22.0'],
 ['834aea9bab1c151dde4f5643ee38c3cc8ea50aff997f46ab3b40157b235f080b','0.23.0'],
 ['b2caa8f63781810b601c700ca8194bed15cd5264e45c6aced2378cc989915fc3','0.24.0'],
 ['038476822c619a7c6a144b50f6df6a692e423befc948ee0054b9d9038ed1e8b5','0.24.1'],
 ['82560b5ac8d308907373bb179148b8584c5dc24fe4f68627611810124831cd81','0.25.0'],
 ['bf7200d978a93988bde56ee68138d342ca5075b7cca88c341932a3f5515433f6','0.26.0'],
 ['e5906e6176a5965a1a7761f3ac45c5f2a26ac72e4ca4ce11a7867c5bb7491682','0.26.1'],
 ['1bc60afea980a37524be7cebb07396f7b9345f9a17e56f0278f0c9096614c214','0.27.0'],
 ['17006ffd7686b473ce49d609d247c78a59307b21262e71e5a1a393c8fc2ca186','0.27.1'],
 ['b86d5e3b8755b60b43e2eb1be68cabd72563f42d70cabadbdea64ae018fd8429','0.27.2'],
 ['322f04356d602be0c98189330f90c6a8c96967e941b221fd296d90ee5a951335','0.28.0'],
 ['79f30eea313b4216fd5c204509b74f6a5a38873d3e59ed50631051fe2e649249','0.29.0'],
 ['26049aa35da64cfb05faacaaed06d90c3282eebe8b13116447c0ab5a5863327d','0.30.2'], // 0.30.2 and 0.30.3
 ['a38158b4346b938823a8c024e27e5d08573f900dade4826244fd8429d4234a81','0.31.0'],
 [sharedFormat,'0.30.0']
]);
function sections(data=course){
 const list=data.slice().sort((a,b)=>C.hash(a.id).localeCompare(C.hash(b.id)));
 const build=list.filter((_,i)=>i%4!==0),blind=list.filter((_,i)=>i%4===0);
 return {build,blind};
}
function validate(data){
 const topics=new Set(book.sections.map(s=>s.id)),unique=new Set();
 if(data.length!==topics.size)throw Error('Incomplete practice deck');
 for(const r of data){
  if(!topics.delete(r.id)||!Array.isArray(r.questions)||r.questions.length!==4)throw Error('Invalid practice deck');
  if(!Array.isArray(r.examples)||r.examples.length!==3)throw Error('Invalid example count');
  for(const q of r.questions.concat(r.examples)){
   if(typeof q!=='string'||q.length<4||q.length>240||unique.has(q)||/[<>\x00-\x1f]/.test(q))throw Error('Invalid practice question');
   unique.add(q);
  }
 }
}
async function examples(ctx,deck,encoder,signal,progress=()=>{}){
 const all=deck.flatMap(d=>d.questions.map(query=>({query,truth:ctx.rows.findIndex(t=>t.id===d.id)})));
 const items=[];
 for(let i=0;i<all.length;i+=12){
  signal?.throwIfAborted();
  const batch=all.slice(i,i+12);
  if(encoder)await encoder.encode(batch.map(x=>x.query),signal);
  for(const {query,truth} of batch){
   signal?.throwIfAborted();
   const x=await C.measure(ctx,query,encoder,signal);
   if(truth<0||encoder&&!x.dense)throw Error('Incomplete readings');
   items.push({truth,ids:x.ids,masks:x.masks,features:x.features,key:x.key,order:x.order,competition:x.competition});
  }
  progress(items.length,all.length,items,batch.at(-1));
  await yieldTurn();
 }
 return items;
}
const {decide}=C;
const A=require('./arena-association');
const first=(p,x)=>x.ids.length?x.ids[C.order(p,x)[0]]:null;
function compareCases(a,b,left,right){
 const before=C.stats(a,left),after=C.stats(b,right);
 const wins=[],losses=[];
 let lostTop4=false;
 for(let i=0;i<left.length;i++){
  const l=C.grade(a,left[i]),r=C.grade(b,right[i]);
  if(l!==1&&r===1)wins.push(i);
  if(l===1&&r!==1)losses.push(i);
  if(l>0&&l<=4&&(!r||r>4))lostTop4=true;
 }
 return {before,after,wins:wins.length,losses:losses.length,lostTop4};
}
function improves(sum,bench,before,after){
 return sum.accepted&&sum.chosen.first>=bench.first&&sum.chosen.top4>=bench.top4&&
  after.first>before.first&&after.top4>=before.top4;
}
function validSnapshot(d){
 if(d?.associations!==undefined&&!A.valid(d.associations,book.sections.length))return false;
 if(d?.seen!=null&&(!Array.isArray(d.seen)||d.seen.length>72||d.seen.some(s=>typeof s!=='string'||!/^[a-f0-9]{64}$/.test(s))))return false;
 if(d?.archive!=null&&(!Array.isArray(d.archive)||d.archive.length>5||d.archive.some(x=>!x||!C.valid(x.program)||!Number.isInteger(x.unique)||x.unique<1||x.unique>150)))return false;
 if(d?.round!=null&&(!Number.isSafeInteger(d.round)||d.round<1))return false;
 if(d?.last&&(!C.valid(d.last.program)||!Number.isInteger(d.last.first)||d.last.first<0||d.last.first>44||typeof d.last.adopted!=='boolean'))return false;
 if(d?.version!==fingerprint||!C.valid(d.program)||!C.valid(d.fixedProgram)||!C.valid(d.treeProgram))return false;
 const {sum}=d;
 const total=sections().blind.length*4;
 if(!sum||!Array.isArray(sum.methods)||sum.methods.length!==C.labels.length||typeof d.dense!=='boolean')return false;
 if(![sum.original,sum.chosen,sum.prior,sum.fixed,sum.tree,...sum.methods].every(s=>s&&s.total===total&&Number.isInteger(s.first)&&Number.isInteger(s.top4)&&s.first>=0&&s.first<=s.top4&&s.top4<=total))return false;
 if(sum.accepted!==true&&sum.accepted!==false||!Number.isInteger(sum.diff?.wins)||!Number.isInteger(sum.diff.losses))return false;
 if(sum.accepted&&(!sum.stable||sum.chosen.first<sum.original.first+2||sum.chosen.top4<sum.original.top4||sum.diff.wins<=sum.diff.losses))return false;
 if(!Array.isArray(d.lessons)||d.lessons.length>12||d.lessons.some(r=>!Object.hasOwn(book.byId,r.id)||!['Experience','Exploration','Your choice'].includes(r.source)||
   ![r.before,r.after].every(n=>Number.isInteger(n)&&n>=0&&n<=3)))return false;
 if(!Array.isArray(d.extra)||d.extra.length>18||d.extra.some(x=>!Number.isInteger(x.truth)||!book.sections[x.truth]||
  !Array.isArray(x.ids)||x.ids.length>12||x.ids.some(k=>!Number.isInteger(k)||!book.sections[k])||
  !Array.isArray(x.masks)||x.masks.length!==C.labels.length*2-1||!x.masks.every(Number.isFinite)||
  !Array.isArray(x.features)||x.features.length!==x.ids.length||x.features.some(r=>!Array.isArray(r)||r.length!==C.labels.length||!r.every(Number.isFinite))))return false;
 return Array.isArray(d.steps)&&d.steps.length<=15&&typeof d.retired==='boolean'&&Number.isInteger(d.misses)&&d.misses>=0&&d.misses<=2;
}
// Validation for disk startup and profile transfers must agree. Keep the original
// wire record intact, even if the in-memory deck needs a compatible upgrade.
function readSnapshot(data,digest){
 if(!data||C.hash(data)!==digest)return null;
 if(data.version!==fingerprint){
  const release=priorDecks.get(data.version);
  if(!release||fingerprint!==compatibleTarget)return null;
  data={...data,version:fingerprint};
  if(release==='0.18.0'){
   data.gaps={};
   for(const row of data.lessons||[])data.gaps[row.id]=3-(row.kept?row.after:row.before);
  }
 }
 return validSnapshot(data)?data:null;
}
class Growth{
 constructor({folder,enabled=()=>true,act=()=>true,notify=()=>{},encoderFactory=()=>new LocalEncoder()}){
  this.file=folder&&path.join(folder,'arena-growth-v1.json');this.enabled=enabled;this.act=act;this.notify=notify;
  this.encoderFactory=encoderFactory;this.ctx=C.prepare(book,course);this.state=null;this.current=null;this.io=Promise.resolve();this.epoch=0;this.used=0;
 }
 async load(){
  if(this.file)try{
   const raw=await fs.readFile(this.file,'utf8');if(raw.length>280000)throw Error();
   const {data,digest}=JSON.parse(raw);
   const snapshot=readSnapshot(data,digest);
   if(snapshot)this.state=snapshot;
  }catch{}
  return this;
 }
 save(d,epoch){
  const task=this.io.catch(()=>{}).then(async()=>{
   if(this.epoch!==epoch)return;
   if(this.file){
    if(!d)await fs.rm(this.file,{force:true});
    else{
     // Existing readers use the handbook hash as their file format identifier.
     // Keep the compatible on-disk ID for rollback. Only this reviewed deck
     // has the same topic order, question split, dimensions and scoring rules.
     const data=d.version===compatibleTarget&&fingerprint===compatibleTarget?{...d,version:sharedFormat}:d;
     await atomic(this.file,JSON.stringify({data,digest:C.hash(data)}));
    }
   }
   if(this.epoch===epoch)this.state=d;
  });
  this.io=task;return task;
 }
 active(){return !!(this.enabled()&&this.act()&&this.state?.sum.accepted&&!this.state.retired);}
 snapshot(){
  const d=this.state;
  return {phase:this.phase||null,learning:!!this.enabled(),active:this.active(),used:this.used,
   archive:(d?.archive||[]).map(x=>({unique:x.unique})),team:this.team,skills:this.skills?.(),rehearsal:this.rehearsal?.(),schedule:this.schedule?.(),round:d?(d.round||1):0,
   policy:d&&!d.retired&&d.sum.accepted?d.program:C.single[0],last:d?.last,
   native:this.native,signals:this.events?.()||[],cause:this.cause,canTeach:!!this.canTeach?.(),topics:book.sections.map(({id,title})=>({id,title})),
   lessons:(d?.lessons||[]).map(r=>({...r,title:book.byId[r.id].title})),sample:this.sample,
   result:d?{...d.sum,steps:d.steps,train:d.train,dense:d.dense,retired:d.retired,misses:d.misses,treeDepth:C.depth(d.treeProgram)}:null};
 }
 send(phase){this.phase=phase;try{this.notify(this.snapshot());}catch{}}
 stop(){this.current?.abort();}
 async clear(){
  this.stop();this.epoch++;this.audit=null;this.team=null;this.state=null;this.sample=null;this.cause=null;this.feedback=false;this.signals=[];this.used=0;await Promise.all([this.save(null,this.epoch),this.forgetExtras?.()]);this.send(null);
 }
 async retire(){
  const d=this.state;if(!d)return;
  this.stop();this.epoch++;this.state={...d,retired:true};await this.save(this.state,this.epoch);this.send(null);
 }
 async review(better){
  if(!this.feedback||!this.active()||this.current||this.phase||typeof better!=='boolean')throw Error('No comparison awaiting review');
  const state=this.state;
  this.feedback=false;
  const misses=better?0:state.misses+1;
  this.state={...state,misses,retired:misses>=2};
  await this.save(this.state,this.epoch);this.send(null);
 }
 async tryQuery(query,encoder){
  this.feedback=false;
  if(!this.state||typeof query!=='string'||!query.trim()||query.length>240)throw Error('Enter a short handbook question');
  const x=await C.measure(this.ctx,query,encoder);
  if(!this.state||x.dense!==this.state.dense||x.ids.length<2)throw Error('Comparison unavailable');
  const original=x.base.results[0].title,learned=C.apply(this.state.program,A.reader(this.state.associations).adapt(x)).results[0].title;
  this.feedback=this.active()&&original!==learned;
  return {original,learned,canReview:this.feedback};
 }
 async train({auto=false,signal:outer,lesson}={}){
  if(this.current||!this.enabled()||this.state&&!lesson)throw Error('Practice unavailable');
  validate(course);this.feedback=false;this.audit=null;
  const ab=new AbortController(),epoch=this.epoch;
  const signal=AbortSignal.any([ab.signal,AbortSignal.timeout(120000),...(outer?[outer]:[])]);
  const encoder=this.encoderFactory();
  this.current=ab;
  const check=()=>{signal.throwIfAborted();if(epoch!==this.epoch||!this.enabled())throw Error('Learning paused');};
  const progress=stage=>(done,total,items,q)=>{
   check();
   const current=this.state?.sum.accepted?this.state.program:C.single[0];
   const head=stage==='Reading'?current:preview;
   this.send({stage,done,total,topic:book.sections[q.truth].title,
    query:stage==='Challenge'?undefined:q.query,program:head,first:C.stats(head,items).first,
    scores:C.single.map(a=>C.stats(a,items).first)});
  };
  let preview;
  try{
   const {build,blind}=sections();
   this.send({stage:'Reading',done:0,total:build.length*4});
   const active=encoder?.info?encoder:null;
   if(active)await active.encode(this.ctx.vectors,signal);
   const practice=await examples(this.ctx,build,active,signal,progress('Reading'));
   const old=this.state;
   if(lesson&&(!old||old.dense!==!!active||old.retired))throw Error('Changed environment');
   const fresh=lesson?await examples(this.ctx,[{id:lesson.id,questions:lesson.train}],active,signal):[];
   const fit=A.fit(fresh,practice);
   const inherited=old?.associations||[];
   const extra=(old?.dense===!!active?old.extra:[]).concat(fresh.map(({key,order,competition,...row})=>row)).slice(-18);
   practice.push(...extra);
   check();
   const search=C.search(practice,old?.archive||[]),scores=C.single.map(p=>C.stats(p,practice).first);
   let result=search.next(),generation=0;
   while(!result.done){
    check();
    const step=result.value;
    this.send({stage:'Combining',...step,generation:++generation,total:practice.length,done:practice.length,scores});
    await yieldTurn();check();
    result=search.next();
   }
   const proposal=result.value;
   preview=proposal.tree;
   check();
   const validation=await examples(this.ctx,blind,active,signal,progress('Testing'));
   validation.forEach((x,i)=>x.batch=Math.floor(i%4/2));
   const {program,...sum}=decide(proposal,validation);
   preview=program;
   const gaps={};
   let d={version:fingerprint,program,fixedProgram:proposal.fixed,treeProgram:proposal.tree,steps:proposal.steps,
    train:practice.length,dense:!!active,sum,retired:false,misses:old?.misses||0,gaps,extra,lessons:old?.lessons||[]};
   if(lesson){
    // Pick ONE challenger before opening the three fresh checks. An unsuccessful
    // whole-book refit must not wipe out the incumbent or veto a local improvement.
    const prior=old.sum.accepted?old.program:C.single[0];
    const baseline=A.reader(inherited),left=validation.map(baseline.adapt);
    const bench=C.stats(prior,left);
    const refit=compareCases(prior,program,left,left);
    const canSwitch=!inherited.length||inherited.every(b=>b.guards.every(g=>g.rank===0));
    if(old.sum.accepted&&(!sum.accepted||!canSwitch||refit.losses||refit.lostTop4||refit.after.first<=bench.first))
     d={...old,extra,gaps};
    const bank=fit?[...inherited,fit].slice(-A.capacity):inherited;
    const trial=A.reader(bank);
    let reference=compareCases(prior,d.program,left,validation.map(trial.adapt));
    const safe=trial.protects(inherited)&&!reference.losses&&!reference.lostTop4;
    if(!safe&&d.program!==old.program&&old.sum.accepted){
     d={...old,extra,gaps};
     reference=compareCases(prior,d.program,left,validation.map(trial.adapt));
    }
    preview=d.program;
    const unseen=await examples(this.ctx,[{id:lesson.id,questions:lesson.hold}],active,signal,progress('Challenge'));
    const current=unseen.map(baseline.adapt),candidate=unseen.map(trial.adapt);
    const {before,after,wins,losses,lostTop4}=compareCases(prior,d.program,current,candidate);
    const protectedPast=trial.protects(inherited);
    let kept=protectedPast&&!reference.losses&&!reference.lostTop4&&!losses&&!lostTop4&&
      improves({...d.sum,chosen:reference.after},bench,before,after);
    // Run the wider all-topic regression suite as a final veto. Scores here
    // are never used to fit, choose or retry a candidate.
    let coverage;
    if(kept){
     const deck=require('./arena-coverage.json');
     if(deck.length!==book.sections.length||new Set(deck.map(d=>d.id)).size!==book.sections.length||
      deck.some(d=>!Object.hasOwn(book.byId,d.id)||d.questions?.length!==4))throw Error('Incomplete coverage');
     const wide=await examples(this.ctx,deck,active,signal,(done,total)=>this.send({stage:'Coverage',done,total}));
     coverage=compareCases(prior,d.program,wide.map(baseline.adapt),wide.map(trial.adapt));
     kept=!coverage.losses&&!coverage.lostTop4;
    }
    const reason=coverage&&!kept?'coverage':before.first===before.total?'ceiling':losses||lostTop4?'loss':
      after.first<=before.first?'flat':!protectedPast?'prior':reference.losses||reference.lostTop4||!d.sum.accepted?'reference':'gain';
    const result={id:lesson.id,source:lesson.source,before:before.first,after:after.first,kept};
    this.audit={reason,wins,losses,reference,...(coverage?{coverage}:{}),first:unseen.map((x,i)=>({
     before:this.ctx.rows[first(prior,current[i])]?.title||'No match',
     after:this.ctx.rows[first(d.program,candidate[i])]?.title||'No match'
    }))};
    if(!kept)d={...old,extra,gaps};
    else if(fit){
     fit.guards=unseen.flatMap((x,i)=>{
      const goal=C.grade(d.program,candidate[i]),rank=C.grade(d.program,x);
      return !x.key||!goal||goal>4?[]:[{key:x.key,competition:x.competition,goal:goal===1?1:4,rank:rank<=4?rank:0}];
     });
     d={...d,associations:bank,reference:reference.after};
    }
    d.lessons=old.lessons.concat(result).slice(-12);

   }
   d.archive=proposal.archive;
   d.seen=(old?.seen||[]).concat(lesson?.signatures||[]).slice(-72);
   d.gaps={};
   const deployed=d.sum.accepted?d.program:C.single[0];
   const actual=A.reader(d.associations);
   for(const x of practice)if(C.grade(deployed,actual.adapt(x))!==1){
    const id=this.ctx.rows[x.truth].id;d.gaps[id]=(d.gaps[id]||0)+1;
   }
   d.round=(old?.round||(old?1:0))+1;
   d.last={adopted:lesson?d.lessons.at(-1).kept:sum.accepted,program:proposal.tree,
    first:sum.chosen.first,tree:sum.tree.first,fixed:sum.fixed.first,
    prior:old?.sum.accepted?old.sum.chosen.first:sum.original.first,train:practice.length};
   if(!validSnapshot(d))throw Error('Invalid controller');
   check();await this.save(d,epoch);
   if(lesson&&this.state===d){this.sample=lesson.hold[0];this.cause=lesson.context;}
   return d.sum;
  }finally{encoder?.stop();this.current=null;this.send(null);}
 }
 async rerank(query,base,encoder,signal){
  const d=this.state;
  if(!this.active()||!!base.vectorCount!==d.dense||base.results.length<2||!query?.trim())return base;
  let x;
  try{x=await C.measure(this.ctx,query,encoder,signal,base);}catch{signal?.throwIfAborted();return base;}
  if(!this.active()||this.state!==d||x.dense!==d.dense)return base;
  this.used++;
  this.send(this.phase);
  return C.apply(d.program,A.reader(d.associations).adapt(x));
 }
}
module.exports={Growth,improves,sections,examples,decide,validate,validSnapshot,readSnapshot};
