'use strict';
(function(root){
 const E=root.ArenaEvolution,shape=root.ArenaCanopy;
 function mount(el,{api,deck,add,btn,storage,navigate}){
  const shell=add('section',el,'biosphere'),left=add('div',shell,'growthstage');
  shell.hidden=true; shell.setAttribute('aria-label','Automatic learning');
  const crown=add('div',left,'crown'),badge=add('span',crown,'badge-live'),epoch=add('span',crown,'epoch');
  const map=add('div',left,'livingmap'),canvas=add('canvas',map,'canopy');
  canvas.setAttribute('aria-label','Connections in the current strategy. Choose a reader below to inspect its links.');
  const band=add('div',left,'mapkey');
  const connected=add('span',band,'hotkey'),depth=add('span',band,'coolkey');
  const inspect=add('select',band,'choosebio');
  inspect.setAttribute('aria-label','Inspect a reader');
  for(const [i,name] of ['All readers',...E.labels].entries())add('option',inspect,'opt',i?i+'  '+name:name).value=i-1;
  const detail=add('div',left,'readerdetail');
  const lanes=add('div',left,'biolanes');lanes.hidden=true;
  const side=add('div',shell,'biopanel'),body=add('div',side,'biobody');
  const label=add('div',body,'tiny'),title=add('h2',body,'biotitle'),why=add('p',body,'biowhy');
  const rail=add('div',body,'biorow'),caption=add('span',rail,'biocap'),number=add('strong',rail,'bionum');
  const meter=add('progress',body,'biometer');meter.setAttribute('aria-label','Current round');
  const lesson=add('div',body,'biocard'),pre=add('div',lesson,'biokicker'),sample=add('div',lesson,'biosample');
  const footer=add('div',body,'bioreport'),info=add('div',body,'bionote');
  const controls=add('div',side,'biocontrols'),pause=btn(controls,'tool','Pause',toggle);
  if(!deck)pause.title='Learn and grow during idle time';
  const compare=btn(controls,'tool','See trial',()=>{trial=!trial;render();});
  const extra=btn(controls,'tool',deck?'Recorded trials':'More detail',()=>navigate(3));
  const graph=shape.scene(canvas,pick);
  let open=false,idx=-1,data=null,trial=false,pending=false,seq=0,timer,refreshTimer,signalKey='',fault='',recent;
  const local=deck?root.ArenaCourse.course(deck,storage,accept):null;
  let animated=true,reviewVisible=()=>false;
  if(deck?.recordedJobs){
   const receipt=deck.recordedJobs;
   const report=add('section',left,'jobreport');
   report.hidden=true;
   const link=btn(crown,'tool','Job tests',()=>setReview(report.hidden));
   function setReview(show){
    report.hidden=!show;
    for(const el of [map,band,detail])el.hidden=show;
    link.textContent=show?'Live map':'Job tests';
    link.setAttribute('aria-expanded',String(show));
    if(show)graph.hide();else if(open)graph.show(animated);
   }
   const options=add('div',report,'joboptions');
   const tabs=['Same starting point','Whole job','Workers','Lessons','Worksheet'];
   const buttons=tabs.map((label,i)=>btn(options,'tool',label,()=>display(i)));
   const pane=add('div',report,'jobpane');
   function display(i){
    buttons.forEach((button,k)=>button.setAttribute('aria-pressed',String(k===i)));
    pane.replaceChildren();add('div',pane,'tiny','Recorded locally  /  '+receipt.version+'  /  '+receipt.model);
    const headline=add('h2',pane,'biotitle'),explain=add('p',pane,'biowhy');
    const grid=add('div',pane,'jobgrid');
    function row(...fields){
     for(const text of fields)add('span',grid,'jobcell',String(text));
    }
    if(i<2){
     const items=i?receipt.runs:receipt.forks;
     const arm=items.filter(x=>x.mode===(i?'hint':'treated')),base=items.filter(x=>!arm.includes(x));
     const total=a=>a.reduce((s,r)=>s+r.steps.length,0),hits=a=>a.filter(x=>x.correct).length;
     const show=x=>(x.steps.map(k=>k.replace('sandbox_','')).join(' > ')||'No tool')+(x.correct?'':' (miss)');
     headline.textContent=i?'Full jobs from scratch':total(base)+' actions to '+total(arm)+' actions';
     explain.textContent='Without a hint, '+hits(base)+' of '+base.length+' correct. With hints available, '+hits(arm)+' of '+arm.length+' correct. '+
       (i?'Qwen started each synthetic file lookup independently. A miss before a hint still counts.':'Each pair started with identical observations. '+receipt.missed.length+' task never reached an eligible step. The counts include the common steps.');
     row('Task','Unassisted','Hint available');
     for(const r of base)row(String(r.i+1).padStart(2,'0'),show(r),show(arm.find(x=>x.i===r.i)));
     add('p',pane,'bionote','Qwen practiced on '+receipt.train.length+' other tasks. The checker required the correct value and a matching file result. This measures one kind of lookup.');
    }else if(i===2){
     const b=receipt.benchmark;
     headline.textContent=b.solo+' ms to '+b.team+' ms';
     explain.textContent='Median local search time on '+b.rows.toLocaleString()+' generated documents. Aster ran one query and gave '+b.clones+' others to temporary workers. Results matched in all '+b.matched+' trials.';
     row('Run','Single process','With workers');
     receipt.timings.forEach((x,i)=>row(i+1,x.solo+' ms',x.team+' ms'));
     add('p',pane,'bionote','Measures text search and merging only. Small jobs stay on the original process.');
    }else if(i===4){
     const r=receipt.native||receipt.rehearsal;
     headline.textContent=r.before+' to '+r.after+' valid worksheets out of '+r.pairs.length;
     explain.textContent='Qwen created a three-step example in '+r.sample.unit+'. Aster compared it with no example on the same five new exercises in random order. All three rows had to execute and match separate arithmetic checks.';
     row('Unit','No example','Example');
     for(const x of r.pairs)row(x.unit,x.base?'Pass':'Miss',x.candidate?'Pass':'Miss');
     add('p',pane,'bionote','Learned example from the isolated desktop trial. '+r.demo.map(x=>x.name+' = '+x.expression).join('  /  '));
     const t=receipt.transfer;
     if(t)add('p',pane,'bionote','After restart, on four-step tasks with the tool instructions, the original scored '+t.base+'/'+t.results.length+' and the example scored '+t.example+'/'+t.results.length+'. The example stays in practice.');
    }else{
     const x=receipt.lookup;
     headline.textContent=x.base.first+' to '+x.live.first+' first choices';
     explain.textContent='On 172 separate handbook questions, the initial study improved retrieval. The five additional Qwen lessons below produced no further gain. Three new checks per lesson.';
     row('Kept','Subject','Prior / trial');
     for(const t of receipt.topics)row(t.kept?'Yes':'No',t.title,t.before+' / '+t.after);
     add('p',pane,'bionote','Synthetic event stream, accelerated clock. Separate from the live practice running in this page.');
    }
   }
   display(0);
   reviewVisible=()=>!report.hidden;
  }
  function pick(i){idx=idx===i?-1:i;inspect.value=String(idx);render();}
  inspect.onchange=()=>{idx=+inspect.value;render();};
  function accept(v){
   if(!v||typeof v.learning!=='boolean')return;
   if(data?.round!==v.round||v.phase)trial=false;
   data=v;fault='';
   if(open)render();
  }
  async function refresh(){
   if(!open||local)return;
   const id=++seq;
   try{
    const value=await api.genesis('growth-status');
    if(id===seq&&open)accept(value);
   }catch{if(open&&seq===id){fault='Waiting for the desktop connection.';render();}}
  }
  async function toggle(){
   if(pending||!data)return;
   if(local){local.toggle();return;}
   pending=true;pause.disabled=true;
   try{accept(await api.genesis('growth-auto',!data.schedule?.on));}
   catch{fault='Study preference could not be saved.';}
   finally{pending=false;render();}
  }
  function render(){
   if(!open)return;
   const d=data||{},p=d.phase||{},r=d.result,last=d.last,l=d.lessons?.at(-1),plan=d.schedule||{};
   const halted=plan.on===false||d.learning===false;
   const focus=trial&&last?.program?last.program:p.program||d.policy||E.single[0];
   const model=shape.topology(focus),scores=p.scores||r?.methods?.map(m=>m.first)||[];
   const size=p.scores?p.done:r?.original.total||0;
   const key=JSON.stringify([p.stage,p.generation,p.done,d.round,d.used,d.active]);
   graph.set({graph:model,scores,total:size,running:!!p.stage&&!halted},idx,!!p.stage&&!halted&&signalKey!==key);
   signalKey=key;
   shell.classList.toggle('ar-live-ready',!!data);
   shell.dataset.readers=model.sources.size;shell.dataset.depth=model.depth;
   shell.dataset.phase=p.stage||(last?'Done':'Idle');
   inspect.value=String(idx);
   const n=model.sources.size;
   connected.textContent=n+' connected';
   depth.textContent=model.depth?model.depth+' selector level'+(model.depth>1?'s':''):'Single blend';
   detail.textContent=idx<0?
    'Lines show the current mix. Thicker lines carry more weight. Outer rings show each reader’s first-place accuracy.':
    E.labels[idx]+'  /  '+(size?scores[idx]+' of '+size+' correct. ':'')+
    (model.weights[idx]?'Weight '+model.weights[idx].map(w=>+(w*100).toFixed(2)+'%').join(' / '):'Outside this strategy.');
   const live=!halted&&p.stage;
   badge.textContent=(deck?'On this device':'Desktop')+'  /  '+(halted?'Paused':live?'Learning':trial?'Last trial':deck&&r?'Complete':d.active?'In use':'Watching');
   badge.classList.toggle('ar-running',!!live);
   epoch.textContent='Round '+String((d.round||0)+(p.stage&&!(deck&&p.stage==='Testing')?1:0)).padStart(2,'0')+'   /   '+E.labels.length+' readers';
   const completed=!!r&&!p.stage;
   const needed=d.offline&&p.stage==='Reading'&&d.round;
   let lead='Local handbook',head='Preparing practice',desc='Aster starts with its current handbook search. It can compare other ways to find the right article without a chat model.';
   let hint=deck?'Practice uses public examples already measured on this device.':'Waiting for a quiet moment.';
   let a=p.topic,b=p.query,tag='Cases read',value=p.done||0,total=p.total||0;
   if(p.stage==='Rehearsing'||p.stage==='Comparing'||p.stage==='Transfer'){ 
    lead='Local worksheet';head=p.stage==='Rehearsing'?'Writing a worked example':'Trying it on new problems';
    desc='Qwen proposes the steps. Aster executes them locally and checks the result against an independent calculation.';
    tag=p.stage==='Rehearsing'?'Attempts':'Paired checks';
    a='Method';b=p.arm==='Original'?'Without the example':p.arm==='Example'?'With the example':'Inventing practice data';
    hint='A new example needs two extra wins and no lost cases in each round.';
    if(p.stage==='Transfer')head='Testing longer tasks with the tool instructions';
   }else if(p.stage==='Designing'){
    lead=p.source||'Local teacher';head='Writing a lesson';
    desc='The local model is designing six new questions. Aster will set three aside before practice.';
    a='Topic';b=p.topic||'Choosing a topic from recent activity';
   }else if(p.stage==='Reading'){
    lead=needed?'Curiosity':'Practice';
    head=needed?'Where do readers disagree?':'Reading the handbook';
    desc=needed?'Aster moved questions with less agreement to the front of its practice queue.':'Each reader ranks the same articles. Aster measures how often each one puts the intended article first.';
    hint=deck?'The page computes the rankings locally from saved measurements.':'Public handbook practice is running locally.';
   }else if(p.stage==='Combining'){
    lead=p.type==='selector'?'Coordination':'Experiment';
    head=p.type==='selector'?'Growing a selector':'Combining readers';
    desc=p.type==='selector'?'A new branch chooses between strategies that win on different cases. It still has to beat simpler alternatives.':'Aster tests combinations and keeps strong candidates. A line appears only when a reader has weight in the current candidate.';
    tag='Practice score';value=p.first||0;total=p.done||0;
    a=p.generation?'Candidate '+p.generation:'First comparison';
    b=p.tried?p.tried.toLocaleString()+(p.type==='selector'?' branch choices tested in this search.':' distinct strategies evaluated so far.'):'Comparing readers on the examples collected so far.';
    hint='The practice score helps select a candidate. Validation decides whether to keep it.';
   }else if(p.stage==='Testing'||p.stage==='Challenge'){
    lead='Independent check';head=p.stage==='Testing'?'Testing the new branches':'Checking the lesson';
    desc='The candidate is frozen. Aster checks first choices and top-four recall against questions withheld from fitting.';
    tag='Questions checked';hint='The previous ranking stays in place until a candidate passes.';
   }else if(completed){
    const proposed=r.chosen,original=r.original;
    lead=trial?'Proposed hierarchy':deck?'Course complete':r.retired?'Withdrawn':d.active?'Handbook ranking':'Study only';
    head=trial?'What the branches tried':r.retired?'Original restored':last?.adopted?'A new mix passed':last?'Previous mix kept':'Study saved';
    desc=trial?'This is the hierarchy evaluated in the last experiment. It may differ from the retained strategy.':
      r.retired?'Aster has stopped applying the learned change.':
      last?.adopted?'Aster retained the stronger ranking after comparing it with the original and simpler alternatives.':
      last?'The challenger did not earn a change. Aster retained its prior ranking.':'Aster recovered its previous study from local storage.';
    tag=trial?'Hierarchy on validation':'Retained on validation';value=trial?last.tree:!r.retired&&r.accepted?proposed.first:original.first;total=original.total;
    a=l?l.source+' / '+l.title:'Original versus retained';
    b=l?('Previous '+l.before+' of 3  /  proposed '+l.after+' of 3. '+(l.kept?'Change kept.':'No change.')):original.first+' to '+value+' correct first choices out of '+total+'.';
    if(trial){a='Blend versus hierarchy';b=last.fixed+' versus '+last.tree+' correct first choices out of '+total+'.';}
    hint=deck?'All public examples are covered. The page is resting. The desktop app continues from new work.':plan.status;
   }
   if(!deck&&!halted&&!live&&recent?.running){
    lead='Foreground work';head='Following your task';desc='Practice yields while Aster works. The task map shows the reported actions.';
    a=recent.tag;b=recent.title;hint='Automatic practice can resume after quiet time.';
   }
   if(halted){lead='Paused';head=plan.stopped?'Emergency stop':'Practice paused';desc=d.learning===false?'Aster respects your existing learning settings.':'Automatic practice is paused. Saved results remain available.';}
   label.textContent=lead;title.textContent=head;why.textContent=desc;
   rail.hidden=meter.hidden=!total;caption.textContent=tag;number.textContent=value+' / '+total;meter.max=total||1;meter.value=value;
   lesson.hidden=!b;pre.textContent=a||'Practice';sample.textContent=b||'';
   footer.replaceChildren();
   function stat(k,v){const line=add('div',footer,'biorow');add('span',line,'biocap',k);add('strong',line,'bionum',v);}
   if(completed&&last){stat('Blend / hierarchy',last.fixed+' / '+last.tree);if(!deck)stat('Learned lookups',d.used||0);}
   else if(size&&p.stage!=='Combining'&&Number.isInteger(p.first))stat('Correct first choices',p.first+' / '+size);
   if(d.rehearsal){
    const r=d.rehearsal,t=r.transfer;
    stat('Worksheet '+(r.eligible?'qualified':r.kept?'practice only':'rejected'),r.before+' / 5 to '+r.after+' / 5');
    if(t)stat('Longer tasks',t.before+' / '+t.total+' to '+t.after+' / '+t.total);
   }
   if(d.archive?.length)stat('Specialists in reserve',d.archive.length);
   lanes.replaceChildren();lanes.hidden=true;
   if(!deck&&d.skills?.runs){
    stat('Learned links / tasks',d.skills.count+' / '+d.skills.runs);
    if(d.skills.rest)stat('Hints retired after trials',d.skills.rest);
    if(d.skills.pairs)stat('Hint comparisons',d.skills.pairs);
    if(d.skills.path?.length){
     lanes.hidden=false;
     add('span',lanes,'lanehead','Learned sequence');
     for(const tool of d.skills.path)add('span',lanes,'lanechip',tool.replaceAll('_',' '));
     add('span',lanes,'lanehead',d.skills.checks+' later matches');
    }
   }
   if(!deck&&d.team){
    const t=d.team;
    stat(t.running?'Local search workers':'Last parallel search',t.failed?'Stopped':t.running?String(t.count):t.count+' workers / '+t.ms+' ms');
    if(t.running||!d.skills?.path?.length){
     lanes.hidden=false;lanes.replaceChildren();
     add('span',lanes,'lanehead',t.running?'Searching':'Last search');
     for(let i=0;i<t.count+1;i++)add('span',lanes,'lanechip',i?'Worker '+i:'Aster');
     add('span',lanes,'lanehead',t.failed?'Interrupted':t.running?'In parallel':'Joined');
    }
   }
   if(!deck&&plan.spent!=null)stat('Model practice in 24h',plan.spent+(plan.cap==null?' (no limit)':' / '+plan.cap));
   if(deck&&d.history?.length&&!completed)stat('Completed rounds',d.history.length);
   const notice=deck?(d.disk?(d.restored?'Restored locally. ':''):'Session only. '):'';
   info.textContent=fault||(d.problem?'Practice stopped after an error.':notice+(halted?'':deck?hint:plan.status||hint));
   pause.hidden=!!(deck&&completed||plan.stopped||!deck&&d.learning===false);
   pause.disabled=pending||!data;pause.textContent=halted?'Resume':'Pause';
   compare.hidden=!completed||!last||!last.program?.left;compare.textContent=trial?'See retained':'See trial';
   extra.textContent=deck?'Recorded trials':'More detail';
  }
  function updateVisibility(){
   if(open&&!document.hidden)local?.show();else local?.hide();
  }
  document.addEventListener('visibilitychange',updateVisibility);
  return {
   show(motion){
    const start=!open;open=true;shell.hidden=false;
    if(start){updateVisibility();if(!local){refresh();timer=setInterval(refresh,5000);}}
    animated=motion;render();if(!reviewVisible())graph.show(motion);
   },
   hide(){if(!open)return;open=false;shell.hidden=true;seq++;local?.hide();graph.hide();clearInterval(timer);clearTimeout(refreshTimer);},
   observe(frames,running){recent={...frames.at(-1),running};if(open&&!local)render();},
   receive({type,value}){
    if(local)return;
    if(type==='arena-growth'){seq++;accept(value);}
    if(open&&['education','genesis-idle','task-running'].includes(type)){
     clearTimeout(refreshTimer);refreshTimer=setTimeout(refresh,240);
    }
   }
  };
 }
 root.ArenaLive={mount};
})(globalThis);
