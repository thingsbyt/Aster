'use strict';
(function(root){
const M=root.ArenaModel;
const names={math:'Worksheet',source:'Source evidence',seats:'Seat comparison',build:'Interrupted build',browser:'Page state'};
function mount(el,{api,exit,close,recording,deck}={}){
 el.className='ar';
 const add=(type,parent,cls,text)=>{
  const e=document.createElement(type);e.className='ar-'+cls;
  if(text!=null)e.textContent=text;parent.append(e);return e;
 };
 function btn(parent,cls,label,fn){
  const b=add('button',parent,cls,label);b.type='button';b.onclick=fn;return b;
 }
 const head=add('div',el,'head'),brand=add('div',head,'brand');
 add('span',brand,'mark','✧');add('strong',brand,'title','Aster Arena');
 const tabs=add('div',head,'tabs');tabs.setAttribute('role','group');tabs.setAttribute('aria-label','Arena views');
 const controls=add('div',head,'controls');
 let motion=!matchMedia('(prefers-reduced-motion: reduce)').matches;
 const motionBtn=btn(controls,'tool','',()=>{motion=!motion;refreshMotion();});
 function refreshMotion(){
  motionBtn.textContent=motion?'Motion on':'Motion off';
  motionBtn.setAttribute('aria-pressed',String(motion));if(tab===5)center.show(motion);else if(tab===4)autonomy.show(motion);else if(tab===3)lab.show(motion);else art.show(motion);
 }
 if(exit)btn(controls,'tool','Habitat',exit);
 const switchView=api&&root.AsterGuidedTraining?btn(controls,'tool ar-mode','Advanced',()=>mode(!simple)):null;
 if(close)btn(controls,'tool ar-end','Close',close);
 const main=add('div',el,'main'),left=add('div',main,'left'),field=add('div',left,'land');
 const canvas=add('canvas',field,'sky');canvas.setAttribute('aria-hidden','true');
 const badge=add('span',field,'badge'),readout=add('div',left,'caption');
 const box=add('div',main,'box'),footer=add('div',el,'foot');
 let storage;try{storage=window.localStorage;}catch{}
 let votes=M.restore(storage),kept=votes.length>0,tests=[],pair=null,examples=[],last='',notice='',tab=4,shown=false;
 let simple=true;
 function mode(v,renderNow=true){
  simple=!!(switchView&&v);
  const guided=tab===5&&simple;
  if(switchView){switchView.hidden=tab!==5;switchView.textContent=guided?'Advanced':'Simple view';}
  el.classList.toggle('ar-simple',guided);
  brand.querySelector('strong').textContent=guided?'Training center':'Aster Arena';
  if(renderNow&&tab===5){center.show(motion,simple);const dialog=el.closest('dialog');if(dialog)dialog.scrollTop=0;}
 }
 const center=api&&root.AsterTraining?.mount(el,{api,add,btn,navigate,mode,exit:close});
 if(center)tab=5;
 let frames=recording?.frames||[],live=false,pos=0,follow=true,timer,highlight=-1;
 let trialView=false;
 function timeline(){return trialView?M.trials(study?.partners||[]):frames;}
 let study=recording?.study||null,version=0,topic='source',warn='',pending=false,locked=false,delay;
 let film=-1,filmTimer;
 const art=root.ArenaArt.scene(canvas,i=>{if(tab===0)select(i);});
 const lab=root.ArenaLab.mount(el,{api,recording,add,btn,navigate});
 const autonomy=root.ArenaLive.mount(el,{api,deck,storage,add,btn,navigate});
 const tabsUI=(center?['Preferences','Replay','Trials','Growth','Live','Training center']:['Teach','Replay','Training','Growth','Live']).map((s,i)=>btn(tabs,'tab',s,()=>navigate(i)));
 const emit=(parent,title,info)=>{
  add('strong',parent,'lead',title);if(info)add('div',parent,'hint',info);
 };
 const note=t=>add('div',box,'hint',t);
 function group(){return add('div',box,'row');}
 function header(label,title){add('div',box,'eyebrow',label);add('h2',box,'h',title);}
 function stop(){
  clearInterval(timer);timer=null;clearInterval(filmTimer);filmTimer=null;film=-1;
 }
 function navigate(to){
  if(locked)return;stop();if(to===5&&tab!==5)simple=true;tab=to;if(to<3)art.show(motion);render();
  if(to===2)refresh();
 }
 function render(){
  if(!shown)return;
  tabsUI.forEach((b,i)=>b.setAttribute('aria-pressed',String(tab===i)));
  el.classList.toggle('ar-laboratory',tab>=3);
  mode(simple,false);if(tab===5){art.hide();lab.hide();autonomy.hide();center.show(motion,simple);return;}
  center?.hide();
  if(tab===4){art.hide();lab.hide();autonomy.show(motion);return;}
  autonomy.hide();
  if(tab===3){art.hide();lab.show(motion);return;}
  lab.hide();readout.replaceChildren();box.replaceChildren();footer.replaceChildren();
  [teach,replay,training][tab]();
 }
 function caption(a,b){
  readout.setAttribute('aria-live','polite');emit(readout,a,b);
 }
 function promptPair(){
  if(pair||tests.length===M.TEST)return;
  const sample=frames.concat(M.trials(study?.partners||[]));
  pair=M.next(votes,tests,sample.map(M.kind));
  examples=pair.map(k=>sample.findLast(f=>M.kind(f)===k));
 }
 function save(){
  notice='';
  if(kept&&!M.remember(storage,votes))notice='Could not update local storage.';
  if(!votes.length)kept=false;
 }
 function select(i){
  if(locked||!shown||tab!==0||!pair||i<0||i>1)return;
  const [a,b]=[pair[i],pair[1-i]],test=votes.length===M.TRAIN;
  const m=M.fit(votes),pred=m.vote(pair).pick;
  if(test){
   tests.push([a,b]);
   last='You chose '+M.labels[a]+'. '+(pred==null?'Aster tied.':'Aster picked '+M.labels[pred]+'.');
  }else{
   votes.push([a,b]);highlight=-1;save();
   last=M.labels[a]+' over '+M.labels[b]+'. '+m.count+' rankings narrowed to '+M.fit(votes).count+'.';
   if(M.fit(votes).count>=m.count)last=M.labels[a]+' over '+M.labels[b]+'. Comparing the new evidence.';
  }
  locked=true;
  const old=pair;
  art.set('teach',old.map((k,j)=>['AB'[j],M.labels[k]]),i);
  readout.replaceChildren();caption(last,test?'Held out of training.':'Your pick changes the order of replay highlights.');
  box.querySelectorAll('button').forEach(b=>b.disabled=true);
  delay=setTimeout(()=>{
   locked=false;pair=null;render();
   if(shown&&tab===0)box.querySelector('button')?.focus({preventScroll:true});
  },motion?690:60);
 }
 function reset(){
  if(locked)return;
  if(kept&&!M.remember(storage,[])){notice='Could not erase saved choices.';render();return;}
  votes=[];tests=[];pair=null;last='';notice='';kept=false;highlight=-1;render();
 }
 function teach(){
  const m=M.fit(votes),test=votes.length===M.TRAIN,result=M.report(votes,tests),done=tests.length===M.TEST;
  badge.textContent=done?'RESULTS':test?'BLIND TEST':'FLIGHT SCHOOL';
  const steps=add('div',box,'steps');
  for(let i=0;i<M.TRAIN+M.TEST;i++){
   const s=add('i',steps,'dash');
   if(i>=M.TRAIN)s.classList.add('ar-test');
   if(i<votes.length+tests.length)s.classList.add('ar-done');
  }
  if(done){
   header('Five unseen comparisons',result.hits+' of '+M.TEST+' matched');
   note('A tie counts as an abstention. This tests your preferences within six types of event.');
   for(const r of result.rows){
    const row=group();
    add('span',row,'hint','You picked '+M.labels[r.choice]);
    add('strong',row,'verdict',r.prediction===null?'Tie':r.choice===r.prediction?'Match':'Picked '+M.labels[r.prediction]);
   }
   btn(box,'primary','See my highlights',()=>{navigate(1);jump();});
   art.set('report',[], -1);
   caption('Your replay order',ranking(m));
  }else{
   promptPair();
   const d=m.vote(pair);
   header(test?'Test '+(tests.length+1)+' of '+M.TEST:'Lesson '+(votes.length+1)+' of '+M.TRAIN,'What should I show first?');
   note(test?'Aster has made a prediction. Pick your preference to reveal it. These votes stay out of training.':'Pick a beacon or a card. Teach Aster which moment matters more when you look back at a task.');
   pair.forEach((k,i)=>{
    const frame=examples[i];
    const b=btn(box,'choice','',()=>select(i));
    add('span',b,'letter','AB'[i]);
    const copy=add('span',b,'copy');
    add('strong',copy,'lead',M.labels[k]);
    add('span',copy,'hint',frame?(frame.ms==null?'Trial':'Task')+' #'+frame.seq+' / '+frame.title:M.descriptions[k]);
    b.disabled=locked;
   });
   art.set('teach',pair.map((k,i)=>['AB'[i],M.labels[k]]));
   if(test)caption(last||'Ranking frozen','Five new pairings. No answers are fed back into the ranking.');
   else caption(last||'Aster is waiting for your signal.',d.yes+' possible rankings favor A. '+(d.total-d.yes)+' favor B. Aster asks where the rankings disagree most.');
   if(test)note(result.hits+' matches in '+tests.length+' tests. '+result.ties+' ties.');
   else if(votes.length)note('Current order / '+ranking(m));
  }
  if(m.errors)note('These choices conflict with every single order. Best fit misses '+m.errors+'.');
  const actions=group();
  const undo=btn(actions,'tool','Undo',()=>{
   if(locked)return;
   if(tests.length){pair=tests.pop();examples=[];if(Math.random()<.5)pair.reverse();}
   else{votes.pop();pair=null;save();}
   last='';render();
  });
  undo.disabled=locked||!votes.length||tests.length>0;
  if(tests.length)undo.title='Test answers are final once Aster reveals its prediction.';
  btn(actions,'tool',kept?'Erase & reset':'Start over',reset).disabled=locked||!votes.length;
  if(!kept&&votes.length)btn(actions,'tool','Remember',()=>{kept=true;save();if(notice)kept=false;render();}).disabled=locked;
  footer.textContent=notice||(kept?'Preference pairs saved on this device. Erase & reset removes them.':'Session only. Remember saves category pairs locally.')+' Only replay order changes. Safety alerts and task decisions stay intact.';
 }
 function ranking(m){
  const rank=[...new Set(m.ranks)].sort((a,b)=>a-b);
  return rank.map(v=>M.labels.filter((_,k)=>m.ranks[k]===v).join(' / ')).join('  >  ');
 }
 function jump(){
  const h=M.highlights(timeline(),votes);
  if(!h.length)return;
  stop();highlight=(highlight+1)%h.length;pos=h[highlight];follow=false;render();
 }
 function replay(){
  const frames=timeline(),running=!trialView&&live;
  if(study?.partners?.length){
   const g=group();
   btn(g,'tool',trialView?'View last task':'View partner trials',()=>{
    stop();trialView=!trialView;pos=0;follow=false;highlight=-1;render();
   });
  }
  const f=frames[pos];
  badge.textContent=trialView?'PARTNER REPLAY':recording?'RECORDED RUN':!f?'STANDBY':running&&follow?'LIVE TASK':'TASK REPLAY';
  art.set('replay',M.actors.map((name,i)=>[['D','P','C','T'][i],name]),f?.who??-1);
  if(!f){
   header('Waiting for activity','No task in this window');
   note('Run a task in Aster, then return here to follow the latest 240 observations. A new task replaces this timeline.');
   caption('A quiet habitat','The four beacons light up when their controller or tool reports an event.');
   btn(box,'primary','Watch training',()=>navigate(2));
  }else{
   header((running&&follow?'Live':'Event')+' '+(pos+1)+' of '+frames.length+(f.ms==null?'':'  /  '+(f.ms/1000).toFixed(1)+'s'),f.title);
   note(f.why);caption(M.actors[f.who]+' / '+f.tag,trialView?'Trial summaries map proposals, scored attempts and comparisons to the four roles. No live policy was updated.':recording?'Local Qwen test on a fictional counter. A separate browser check reopened the saved file and confirmed the button worked.':'Events follow the last task in this window. The flight shows the reporting role.');
   const slider=add('input',box,'slider');slider.type='range';slider.min=0;slider.max=frames.length-1;slider.value=pos;
   slider.setAttribute('aria-label','Recorded event');
   slider.oninput=()=>{stop();follow=false;pos=Number(slider.value);};
   slider.onchange=()=>{render();box.querySelector('.ar-slider').focus({preventScroll:true});};
   const actions=group();
   btn(actions,'primary',timer?'Pause':'Play',()=>{
    if(timer)stop();
    else{
     follow=false;if(pos===frames.length-1)pos=0;
     timer=setInterval(()=>{pos++;if(pos>=frames.length-1){pos=frames.length-1;stop();}render();},1600);
    }render();
   }).disabled=frames.length<2;
   btn(actions,'tool','Latest',()=>{stop();follow=true;pos=frames.length-1;render();});
   const h=M.highlights(frames,votes);
   btn(actions,'tool',highlight<0?'Top moment':'Next type',jump).disabled=!h.length;
   add('div',box,'eyebrow',votes.length?'Your highlights':'Recent highlights');
   if(!h.length)note('Waiting for a classifiable event.');
   for(const i of h){
    const row=btn(box,'link','#'+frames[i].seq+'   '+M.labels[M.kind(frames[i])]+'  /  '+frames[i].title,()=>{stop();pos=i;follow=false;highlight=h.indexOf(i);render();});
    row.setAttribute('aria-pressed',String(i===pos));
   }
   if(recording&&!trialView)note('Revision 6 / simulated approval. The model chose its own tool calls.');
  }
  footer.textContent='One recent event per type is highlighted. The slider includes all recorded events. Playback uses even intervals.';
 }

 let resultIndex=-1;
 const summary=t=>t.pass?'Passed':'Missed '+(t.miss||'check');
 const scoreText=t=>summary(t)+' / '+t.steps+' steps / '+(t.ms/1000).toFixed(1)+'s / '+(t.tokens?t.tokens.toLocaleString()+' tokens':'tokens unknown');
 async function refresh(){
  if(!api||!shown||tab!==2)return;
  const id=++version;
  try{
   const v=await api.genesis('arena');
   if(id!==version||tab!==2||!shown)return;
   if(!v||!Array.isArray(v.partners))throw Error();
   study=v;if(trialView){trialView=false;pos=0;highlight=-1;}render();
  }catch{if(id===version){warn='Training unavailable. Reopen the arena to try again.';study=null;render();}}
 }
 async function command(action){
  if(action==='partner'){if(pending)return;pending=true;}
  warn='';resultIndex=-1;render();
  try{
   await api.genesis(action,action==='partner'?topic:undefined);
   if(action==='clear-partner'){
    study={...study,partners:[]};pair=null;examples=[];trialView=false;pos=0;highlight=-1;render();
   }
  }
  catch{warn=action==='partner'?'Stopped or inconclusive. No score added.':'Could not change this trial.';}
  finally{if(action==='partner')pending=false;await refresh();}
 }
 function playFilm(){
  if(film>=0){stop();render();return;}
  film=0;render();
  filmTimer=setInterval(()=>{
   film++;if(film>=recording.steps.length)stop();
   render();
  },2350);
 }
 function training(){
  const step=film>=0?recording.steps[film]:null;
  const active=step?step.run:study?.run;
  const results=study?.partners||[],mine=results.filter(x=>x.topic===topic);
  const n=resultIndex<0?mine.length-1:resultIndex;
  const result=step?step.result:mine[n];
  const id=active?.arm==='baseline'?0:active?.arm==='alternative'?1:-1;
  const partner=active?.mode==='partner';
  const next=study?.education?.next;
  badge.textContent=recording?'RECORDED TRIALS':active?'TRAINING LIVE':'LOCAL PRACTICE';
  art.set('training',[['A','Original'],['B',partner||!active?'Coached':'Alternative']],id);
  if(warn)note(warn);
  if(active?.mode==='mentor'){
   header('Local model','Designing a lesson');btn(box,'primary','Watch in Growth',()=>navigate(3));
   caption('Self-study','The model is preparing a handbook drill.');
  }else if(active){
   const title=partner&&active.phase==='propose'?'Asking for a strategy':id<0?'Preparing a comparison':id?'Trying the alternative':'Trying the original';
   header((active.auto?'Self-study':partner?'Model partner':'Genesis')+' / '+(names[active.topic]||'Practice'),title);
    note(active.done+' of '+active.total+' runs finished.'+(partner?' The coach received '+active.previous+' earlier comparison'+(active.previous===1?'':'s')+'.':''));
   caption(title,active.advice||active.cue||'A score appears only after the comparison is complete.');
   if(!recording&&partner)btn(box,'primary','Stop trial',()=>command('stop-partner'));
  }else{
   header(recording?'Local Qwen / recorded':'Aster + local model','Training partners');
   if(!recording){
    const picker=add('select',box,'select');
    picker.setAttribute('aria-label','Practice subject');
    for(const k of ['source','browser','math','seats']){
     const o=add('option',picker,'option',names[k]);o.value=k;
    }
    picker.value=topic;picker.onchange=()=>{topic=picker.value;resultIndex=-1;warn='';render();};
    picker.disabled=pending;
    const run=btn(box,'primary',pending?'Starting...':mine.length?'Refine & test again':'Run one comparison',()=>command('partner'));
    run.disabled=pending||!study?.canTrain||study.busy;
    if(!study?.canTrain)note(study?'Connect a local tool model and enable Adaptive learning for trials.':'Checking practice status...');
    else if(study.busy)note('Your task goes first.');
   }
   if(result){
    const count=step?step.round:n+1;
    const verdict=result.base.pass===result.alt.pass?'Tie on accuracy':result.alt.pass?'Coached won this case':'Original won this case';
    emit(box,verdict,'Trial '+count+' / '+result.previous+' prior result'+(result.previous===1?'':'s')+' sent to the model');
    for(const [s,t] of [['A  Original',result.base],['B  Coached',result.alt]]){
     const item=add('div',box,'score');emit(item,s,scoreText(t));
    }
    caption('Coach proposal / '+names[result.topic],result.advice);
    if(!step&&mine.length>1){
     const g=group();
     btn(g,'tool','Previous',()=>{resultIndex=n-1;render();}).disabled=n===0;
     btn(g,'tool','Next',()=>{resultIndex=n+1;render();}).disabled=n===mine.length-1;
    }
   }else{
    note('The model suggests a method. Aster compares two attempts at the same fictional task, then sends the scores back for the next round.');
    caption('Watch the two attempts','A is the original approach. B receives one model suggestion. Aster scores each against the same hidden answer.');
   }
  }
  if(recording)btn(box,'primary',film>=0?'End replay':'Watch both trials',playFilm);
  if(!recording&&!active&&results.length)btn(box,'link','Clear all partner trials',()=>command('clear-partner')).disabled=pending;
  if(!active&&!step&&study){
   const details=add('details',box,'details');
   add('summary',details,'summary','Genesis / '+(study.education?.status||'Practice journal'));
   if(next)add('p',details,'hint','Next up / '+next.name);
   for(const x of (study.experiments||[]).slice(0,4)){
    emit(details,(names[x.topic]||'Practice')+' / '+x.stage,'Original '+x.base+'/'+x.n+' vs alternative '+x.hint+'/'+x.n+'. '+x.why);
   }
   for(const item of study.education?.items||[])add('p',details,'hint',item.name+' / '+item.status+' / '+item.miss+' misses');
   if(!study.experiments?.length&&!study.education?.items?.length)add('p',details,'hint','No observations recorded yet.');
  }
  footer.textContent=recording?'Two source checks recorded with Qwen on fictional tasks. Playback is compressed. Scores exclude the proposal call.':'Partner trials use fictional data. Up to 12 stay in memory. The next proposal gets up to 3 earlier results on that subject. No live policy change.';
 }
 return {
  show(){if(center){tab=5;simple=true;}shown=true;motionBtn.textContent=motion?'Motion on':'Motion off';motionBtn.setAttribute('aria-pressed',String(motion));if(tab<3)art.show(motion);render();refresh();},
  hide(){center?.hide(true);autonomy.hide();lab.hide();shown=false;version++;stop();art.hide();if(locked){clearTimeout(delay);locked=false;pair=null;}},
  observe(timeline,running){
   const fresh=frames[0]!==timeline[0]&&timeline[0]?.seq===1;
   const pinned=frames[pos];
   frames=timeline.slice(-240);live=running;lab.observe(frames,running);autonomy.observe(frames,running);
   if(fresh){if(tab===1)stop();follow=true;highlight=-1;if(!locked){pair=null;examples=[];}}
   if(!trialView)pos=follow?Math.max(0,frames.length-1):Math.max(0,frames.indexOf(pinned));
   if(shown&&(tab===1||(tab===0&&fresh&&!locked)))render();
  },
  receive({type,value}){
   center?.receive({type,value});lab.receive({type,value});autonomy.receive({type,value});
   if(!shown||tab!==2)return;
   if(type==='genesis-progress'){
    version++;study={...study,run:value};render();
   }else if(['genesis-idle','education','task-running'].includes(type))refresh();
  }
 };
}
root.AsterArena={mount};
})(globalThis);
