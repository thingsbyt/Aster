'use strict';
// Train on public numerical observations. The standalone build has no desktop
// authority. Its evolving policy, schedule and checkpoint are local to this page.
(function(root){
 function course(deck,store,publish,engine=root.ArenaEvolution){
  const E=engine,train=deck.train,blind=deck.check.map((x,i)=>({...x,batch:Math.floor(i%4/2)}));
  const key='aster-course-'+deck.id;
  let disk=!!store,at=0,phase='Reading',turn=0,paused=false,view,iterator,proposal,history=[],generation=0;
  let archive=[];
  let order=train.map((_,i)=>i),testing=0,genome=E.single[0],last,report,restored=false,problem=false;
  let timer,visible=false;
  const random=n=>Math.floor(Math.random()*n);
  for(let i=order.length-1;i>0;i--){const j=random(i+1);[order[i],order[j]]=[order[j],order[i]];}
  const batch=24;
  function save(){
   if(!disk)return;
   try{store.setItem(key,JSON.stringify({order,at,turn,phase,genome,paused,history,archive}));}
   catch{disk=false;}
  }
  function load(){
   if(!disk)return;
   let v;
   try{v=JSON.parse(store.getItem(key)??'null');}catch{disk=false;return;}
   const count=v?.at;
   if(!v||!Array.isArray(v.order)||v.order.length!==train.length||new Set(v.order).size!==train.length||
      v.order.some(i=>!Number.isInteger(i)||!train[i])||!Number.isInteger(count)||count<0||count>train.length||
      !E.valid(v.genome)||!Number.isInteger(v.turn)||v.turn<0||v.turn>Math.ceil(train.length/batch)||
      !Array.isArray(v.history)||v.history.length>12||!v.history.every(r=>Number.isSafeInteger(r.first)&&r.first>=0&&r.first<=r.total&&Number.isSafeInteger(r.total)&&r.total<=count))return;
   order=v.order;at=count;paused=v.paused===true;restored=at>0;turn=v.turn;
   if(Array.isArray(v.archive)&&v.archive.length<=5&&v.archive.every(r=>E.valid(r?.program)))archive=v.archive;
   history=v.history.map(({first,total})=>({first,total}));genome=v.genome;
   // Incomplete rounds rebuild from the last completed checkpoint. Scores and
   // adoption are always recomputed from the deck, never read as authority.
   if(at===train.length&&turn===Math.ceil(train.length/batch)){
    proposal=E.evolve(practiced(),undefined,archive);
    if(v.phase==='Done')finish();else phase='Testing';
   }
  }
  function practiced(){return order.slice(0,at).map(i=>train[i]);}
  function finish(){
   const {program,...result}=E.decide(proposal,blind);
   report=result;genome=result.accepted?program:E.single[0];
   last={program:proposal.tree,tree:result.tree.first,fixed:result.fixed.first,prior:result.original.first,
    first:result.chosen.first,train:at,adopted:result.accepted};
   phase='Done';testing=blind.length;
  }
  function frame(){
   const checking=phase==='Testing'||phase==='Done',items=checking?blind.slice(0,testing):practiced();
   const query=items.at(-1),p=phase==='Testing'?proposal.tree:genome;
   const sample=items.length?E.stats(p,items).first:0;
   const phaseData={stage:phase,done:items.length,total:checking?blind.length:train.length,
    program:p,first:sample,generation,tried:view?.tried,type:view?.type,
    scores:E.single.map(a=>E.stats(a,items).first),query:query?.query,topic:deck.topics[query?.truth]};
   const state={offline:true,disk,restored,learning:true,active:false,round:turn,policy:genome,history,
    archive:proposal&&phase==='Done'?proposal.archive:archive,phase:phase==='Done'?null:phaseData,result:report,last,read:at,problem,
    schedule:{on:!paused,status:phase==='Done'?'Local course complete':'Local practice'}};
   publish(state);return state;
  }
  // Allocate new examples to questions on which the current readers disagree
  // most. No expected answer, test question or topic ID enters this choice.
  function prioritize(){
   function uncertainty(i){
    const x=train[i],votes=new Map();
    for(const a of E.single){
     const first=E.apply(a,{...x,base:{results:x.ids}}).results[0];
     votes.set(first,(votes.get(first)||0)+1);
    }
    const guess=E.apply(genome,{...x,base:{results:x.ids}}).results[0];
    return 1-(votes.get(guess)||0)/E.single.length;
   }
   const pool=order.slice(at).map(i=>({i,u:uncertainty(i)})).sort((a,b)=>b.u-a.u);
   order=order.slice(0,at).concat(pool.map(x=>x.i));
  }
  function step(){
   if(paused||phase==='Done')return frame();
   if(phase==='Reading'){
    at=Math.min(at+8,train.length,(turn+1)*batch);
    if(at>=Math.min(train.length,(turn+1)*batch)){iterator=E.search(practiced(),archive);phase='Combining';generation=0;}
   }else if(phase==='Combining'){
    const row=iterator.next();
    if(!row.done){view=row.value;genome=view.program;generation++;}
    else{
     proposal=row.value;iterator=null;view=null;turn++;
     history.push({first:E.stats(proposal.tree,practiced()).first,total:at});
     if(at<train.length){archive=proposal.archive;prioritize();phase='Reading';}
     else{phase='Testing';testing=0;}
    }
   }else if(phase==='Testing'){
    if(testing===blind.length)finish();
    else testing=Math.min(testing+6,blind.length);
   }
   save();return frame();
  }
  function schedule(){
   clearTimeout(timer);
   if(visible&&!paused&&phase!=='Done')timer=setTimeout(()=>{
    try{step();schedule();}catch{problem=true;paused=true;frame();}
   },phase==='Reading'?640:phase==='Combining'?730:840);
  }
  load();
  return {step,frame,show(){visible=true;frame();schedule();},hide(){visible=false;clearTimeout(timer);},
   toggle(){paused=!paused;save();frame();schedule();}};
 }
 if(typeof module==='object'&&module.exports)module.exports={course};else root.ArenaCourse={course};
})(globalThis);
