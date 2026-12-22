'use strict';
const {randomUUID}=require('node:crypto');
const {ensure,recommend}=require('./training-plan');
const {local}=require('./defender-school');
const {teach}=require('./arena-mentor');
const pair=(s,id)=>s.lab.snapshot(s.key(),id.split('/')[1]).next;
function checkPair(s,d){
 const p=pair(s,d.id);
 ensure(p&&p.id===d.pair.id&&p.cue===d.pair.cue&&p.n===d.pair.n&&p.topic===d.id.split('/')[1]);
}
function take(c,ticket){
 const d=c.design;
 ensure(d&&typeof ticket==='string'&&ticket===d.ticket);
 c.design=null;
 ensure(c.cfg.modelProposals&&d.until>c.school.clock()&&d.route===c.s.port.route&&d.key===c.s.key()&&
  d.state===c.g.state&&d.epoch===c.epoch&&!c.d.muted.includes(d.id));
 if(d.pair)checkPair(c.s,d);
 return d;
}
async function draft(c,raw){
 const {s,g,school:h}=c,route=s.port.route;
 ensure(typeof raw==='string'&&raw.trim().length>=10&&raw.length<=360&&!/[<>{}\x00-\x1f]|https?:|www\./i.test(raw)&&s.screenAdvice(raw));
 ensure(c.cfg.modelProposals&&local(route)&&g.enabled()&&h.enabled()&&!h.closed&&!h.stopped&&!s.lab.error);
 ensure(!c.live&&!g.current&&!s.current&&!s.busy());
 const choices=c.catalog().filter(x=>!c.d.muted.includes(x.id)&&(x.id.startsWith('mentor/')?g.state&&!g.state.retired:
   x.id.startsWith('pair/')&&pair(s,x.id)?.topic===x.id.split('/')[1]));
 ensure(choices.length);
 c.design=null;
 const key=s.key(),epoch=c.epoch,state=g.state,ab=new AbortController(),signal=ab.signal;
 const job={mode:'center',auto:false,ab,status:{mode:'center',auto:false,done:0,total:1}};
 const verify=()=>ensure(!signal.aborted&&c.job===job&&s.current===job&&s.key()===key&&s.port.route===route&&!s.busy()&&
   g.enabled()&&g.state===state&&c.epoch===epoch&&!h.closed&&!h.stopped&&h.enabled());
 const port={route,fetch:async(url,init)=>{
  verify();const slot=await h.probe(route);verify();ensure(slot?.free);
  return s.port.fetch(url,init);
 }};
 const timeout=setTimeout(()=>ab.abort(),h.deadline);
 c.live={at:h.clock(),title:'Designing your experiment',id:'design',path:[],checks:[],status:'running',by:'You'};
 c.job=s.current=job;c.mark('Choosing');c.send();
 job.done=Promise.resolve().then(async()=>{
  const goal=raw.trim(),proposal=await recommend(port,choices,signal,goal);verify();
  if(!proposal)return {unsupported:true};
  const id=proposal.lesson,title=choices.find(x=>x.id===id).title,ticket=randomUUID();
  const plan={proposal,ticket,id,key,route,epoch,state},review={id,title,ticket};
  if(id.startsWith('mentor/')){
   c.mark('Designing');
   plan.lesson=await teach(g,{port,signal,goal,preview:true,focus:id.split('/')[1],screen:s.screenAdvice,source:'Your choice'});
   review.examples=plan.lesson.train.slice();
  }else{
   plan.pair=pair(s,id);checkPair(s,plan);review.cue=plan.pair.cue;
  }
  verify();c.design={...plan,until:h.clock()+600000};
  return {review};
 }).finally(()=>{
  clearTimeout(timeout);
  if(s.current===job)s.current=null;
  if(c.job===job){c.job=null;c.live=null;}
  h.touch();c.send();s.send('genesis-idle',true);
 });
 return job.done;
}
module.exports={draft,take,checkPair};
