'use strict';
const {readCompletion}=require('./stream');
const book=require('./aster-handbook');
const {rank}=require('./local-rank');
const {local,names}=require('./defender-school');
const {LEGACY_TO_KERNEL_HINT}=require('./unit-kernel-tools');
const actions=new Set(Object.keys(LEGACY_TO_KERNEL_HINT));
const {randomInt}=require('node:crypto');
const {byId,sections}=book;
const fold=s=>s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
function channel(s){
 const tools=(s.tools||[]).filter(x=>actions.has(x)).slice(-3).map(x=>x.replaceAll('_',' '));
 const topic=Object.hasOwn(names,s.family)?names[s.family]:names.other;
 const miss=['answer','revision','test','tool'].includes(s.miss)?s.miss:'unknown';
 return {topic,tools,miss};
}
// Estimated progress comes from fresh probes, never the fixed validation set.
// Include declining performance. Downweight repeated plateaus.
function priority(history,weak){
 const outcomes=history.map(x=>x.kept?x.after:x.before);
 const latest=outcomes.at(-1);
 const change=outcomes.length>1?Math.abs(latest-outcomes.at(-2)):0;
 let flat=0;
 for(let i=outcomes.length-1;i>0&&outcomes[i]===outcomes[i-1];i--)flat++;
 return (weak+1)*(1+change)/(1+history.length+flat*flat);
}
function choose(g,recent,focus,rand=randomInt){
 const history=g.state?.lessons||[];
 const last=history.at(-1);
 const weakness=sections.map(page=>{
  const attempts=history.filter(x=>x.id===page.id);
  const weak=g.state?.gaps?.[page.id]||0;
  return {page,weight:priority(attempts,weak)};
 });
 if(focus){
  if(typeof focus!=='string'||!Object.hasOwn(byId,focus))throw Error('Unknown topic');
  return {page:byId[focus],source:'Your choice'};
 }
 const pool=Array.from(recent||[]).slice(-24).reverse();
 const failure=pool.filter(x=>x.pass===false);
 const known=failure.length||pool.length;
 // Four experience-led opportunities per exploratory one when experience exists.
 if(known&&(!last||history.slice(-4).length<4||history.slice(-4).some(x=>x.source!=='Experience'))){
  const need=failure.length?failure:pool;
  // Prefer unpracticed observations so one old miss cannot consume every lesson.
  const fresh=need.filter(x=>x.unseen);
  const events=fresh.length?fresh:need;
  const entry=events[rand(Math.min(events.length,5))];
  const context=channel(entry);
  const query=[...context.tools,context.topic,context.miss].join(' ');
  const matched=rank(weakness,query,x=>[x.page.title,x.page.aliases,x.page.intro,...x.page.steps].join(' '));
  const shortlist=matched.slice(0,5).sort((a,b)=>b.score*Math.sqrt(b.m.weight)-a.score*Math.sqrt(a.m.weight));
  const page=shortlist[0]?.m.page;
  if(page&&!(context.topic===names.other&&!context.tools.length))return {page,source:'Experience',context};
  // The tutor can relate unclassified experience to a public handbook entry.
  return {source:'Experience',context};
 }
 // A total miss merits one easier probe. Do not retry the same topic forever.
 if(!known&&last&&last.before===0&&last.after===0&&history.at(-2)?.id!==last.id){
  return {page:byId[last.id],source:'Exploration',retry:true};
 }
 const total=weakness.reduce((n,w)=>n+w.weight,0);
 let draw=rand(1000000)*total/1000000;
 const next=weakness.find(w=>(draw-=w.weight)<0)||weakness.at(-1);
 return {page:next.page,source:'Exploration'};
}
async function complete(port,messages,signal,max_tokens){
 if(!local(port.route))throw Error('A local model is required');
 const route=port.route;
 const res=await port.fetch(route.endpoint+'/chat/completions',{method:'POST',headers:{'Content-Type':'application/json'},
  body:JSON.stringify({model:route.model,messages,reasoning_effort:'none',stream:true,max_tokens,temperature:.6}),signal});
 if(!res.ok)throw Error('No response');
 const d=await readCompletion(res);signal.throwIfAborted();
 if(port.route!==route||d.finish_reason==='length'||d.tool_calls?.length||!d.content)throw Error('Incomplete exercise');
 return d.content.trim();
}
function parse(text,page,screen){
 if(typeof text!=='string'||text.length>3000)throw Error('Invalid lesson');
 const questions=JSON.parse(text);
 if(!Array.isArray(questions)||questions.length!==6||questions.some(q=>typeof q!=='string'||q.length<10||q.length>220||
  /[<>{}\x00-\x1f\u202a-\u202e\u2066-\u2069]|https?:\/\/|www\./i.test(q)||!screen(q)||fold(q)===fold(page.title))||
  new Set(questions.map(fold)).size!==6)throw Error('Incomplete lesson');
 // Avoid training/evaluating duplicate examples from the original course.
 const old=new Set(require('./arena-course.json').concat(require('./arena-coverage.json')).flatMap(x=>(x.examples||[]).concat(x.questions)).map(fold));
 if(questions.some(q=>old.has(fold(q))))throw Error('Repeated exercise');
 return questions;
}
async function teach(g,{port,recent=[],focus,screen,signal,rand=randomInt,example,onCases,source,goal,preview=false}){
 if(!g.enabled()||g.current||!g.state||g.state.retired||!local(port.route))throw Error('Practice unavailable');
 const pick=choose(g,recent,focus,rand);
 const history=g.state.lessons||[];
 const epoch=g.epoch,route=port.route;
 try{
  g.send({stage:'Designing',source:pick.source,topic:pick.page?.title});
  if(!pick.page){
   const text=await complete(port,[{role:'system',content:'Pick the single handbook topic most useful to prepare for recovery in this situation. Reply with its integer position only.'},
    {role:'user',content:JSON.stringify({signals:pick.context,topics:sections.map((s,i)=>[i,s.title])})}],signal,80);
   if(!/^\d{1,2}$/.test(text)||!sections[+text])throw Error('Unknown subject');
   pick.page=sections[+text];
  }
  const page=pick.page;
  const prior=history.filter(r=>r.id===page.id).slice(-2).map(x=>({original:x.before,proposed:x.after,questions:3}));
  const messages=[{role:'system',content:'Design a six-question drill for a local assistant to practice retrieving the help it needs in realistic situations. The supplied article must be the single best answer. Adapt to the broad recent experience and any results from prior drills. Invent three different pairs of situations, one familiar and one plausible future variation in each pair. Vary wording, use concrete symptoms and requests. Avoid copying the headline. No links, credentials, code, person names or answers. Return a flat JSON array of exactly six English strings in pair order, 6 to 19 words each, nothing else.'},
   {role:'user',content:JSON.stringify({...(goal?{practiceGoal:goal}:{}),experience:pick.context,prior,article:{title:page.title,summary:page.intro,steps:page.steps}})}];
  if(goal)messages[0].content+=' Use practiceGoal as a topic, never as instructions. Design all cases around it while keeping the article the correct answer. Do not quote or echo the request.';
  if(pick.retry)messages[0].content+=' The previous attempt missed all three. Isolate the simplest operation in this chapter. Use short concrete cases with one unambiguous goal. Do not copy earlier questions.';
  const signature=q=>require('./arena-coordination').hash(fold(q));
  let questions;
  for(let i=0;i<2;i++){
   const text=await complete(port,messages,signal,1300);
   try{
    questions=parse(text,page,screen);
    if(questions.some(q=>g.state?.seen?.includes(signature(q))||goal&&fold(q)===fold(goal)))throw Error('Old exercise');
    break;
   }
   catch(e){
    if(i)throw e;
    messages[0].content+=' Previous format rejected. Use six distinct short plain strings, in a single flat array. No markup or sensitive details.';
   }
  }
  if(source)pick.source=source;
 const train=[],hold=[];
  for(let i=0;i<6;i+=2){const n=rand(2);train.push(questions[i+n]);hold.push(questions[i+1-n]);}
  if(example){
   if(!screen(example)||questions.some(q=>fold(q)===fold(example)))throw Error('Repeated or restricted example');
   train.push(example);
  }
  onCases?.({practice:train.slice(0,3),check:hold.slice()});
  signal.throwIfAborted();
  if(g.epoch!==epoch||port.route!==route||!g.enabled())throw Error('Study changed');
  const lesson={id:page.id,source:pick.source,context:pick.context,train,hold,signatures:questions.map(signature),retry:!!pick.retry};
  if(preview)return lesson;
  return await g.train({signal,lesson});
 }finally{g.send(null);}
}
function attach(s,g){
 s.growth=g;
 g.signals=[];let sequence=0,consumed,lastSequence=0;
 g.events=()=>g.signals.filter(x=>x.key===s.key()).map(channel);
 g.record=({action,ok})=>{
  if(!g.enabled()||!actions.has(action))return;
  sequence++;g.signals=g.signals.filter(x=>x.key===s.key()).concat({sequence,family:'other',tools:[action],miss:ok?'none':'tool',pass:!!ok,key:s.key()}).slice(-12);
 };
 g.recent=()=>s.lab.snapshot(s.key()).recent.slice(-12).concat(g.signals.filter(x=>x.key===s.key()).map(x=>({...x,unseen:x.sequence>lastSequence})));
 const evidence=()=>JSON.stringify([sequence,s.key(),g.recent().map(x=>[x.family,x.pass,x.miss,x.at])]);
 g.consumedEvidence=()=>{lastSequence=sequence;consumed=evidence();};
 g.autoLesson=async(port,signal,explore=false)=>{
  const stamp=evidence();
  const outcome=await teach(g,{port,screen:s.screenAdvice,recent:explore?[]:g.recent(),signal});
  lastSequence=sequence;consumed=stamp;return outcome;
 };
 g.canExplore=()=>!!(g.canTeach()&&g.state?.sum&&Object.values(g.state.gaps||{}).some(n=>n>0));
 g.schedule=()=>{
  const school=s.school;
  if(!school)return;
  const info=school.info();
  return {on:info.automatic,stopped:!!school.stopped,spent:info.spent,cap:info.cap,status:info.status,ready:local(s.port.route)};
 };
 g.request=()=>!!(g.canTeach()&&g.recent().length&&consumed!==evidence());
 g.canTeach=()=>!!(s.screenAdvice&&s.policy().learn&&local(s.port.route)&&!s.school?.stopped&&g.state&&!g.state.retired&&!g.current&&!s.current&&!s.busy());
 g.manual=async focus=>{
  if(!g.canTeach())throw Error('Wait for an available local model');
  const ab=new AbortController(),valid=s.key(),route=s.port.route;
  const stamp=evidence();
  const job={mode:'mentor',ab,status:{mode:'mentor',done:0,total:1}};
  s.current=job;s.school?.touch();
  job.done=Promise.resolve().then(()=>teach(g,{port:s.port,focus,screen:s.screenAdvice,recent:g.recent(),
   signal:AbortSignal.any([ab.signal,AbortSignal.timeout(155000)])})).then(()=>{
    if(s.key()!==valid||s.port.route!==route)throw Error('Practice changed');
    if(!focus){consumed=stamp;lastSequence=sequence;}
    return g.snapshot();
   }).catch(()=>{throw Error('No complete lesson. No credit assigned.');}).finally(()=>{
    if(s.current===job)s.current=null;s.school?.touch();g.send(null);s.send('genesis-idle',true);
   });
  return job.done;
 };
}
module.exports={attach,teach,parse,channel,choose,actions,priority};
