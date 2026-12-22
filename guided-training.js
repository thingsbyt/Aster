'use strict';
(function(root){
 // A smaller view over exactly the same schedule, local lessons and journal.
 const local=id=>id==='passages'||id==='handbook';
 const family=id=>id.split('/')[0];
 const method={
  design:'Your local model is preparing a test for you to review. Nothing has been trained yet.',
  handbook:'Aster tries different ways to find the right help article, then checks them on new questions.',
  passages:'Aster practices finding the part of a document that answers a question. It checks the new method on two sets of articles.',
  mentor:'Pip is learning which help article to open. Your model writes three practice questions and three separate checks.',
  pair:'Aster tries two ways of doing the same task with sample data. It needs repeated wins before it can use a new approach.',
  worksheet:'Aster practices a calculation with different amounts, then checks whether the same method works on harder examples.'
 };
 const stages={Planning:'Getting ready',Choosing:'Choosing a lesson',Designing:'Writing practice questions',Preparing:'Making examples',Reading:'Trying different readers',Combining:'Combining approaches',Fitting:'Learning from examples',Testing:'Checking new examples',Coverage:'Checking other topics',Challenge:'Trying different wording',Transfer:'Trying a harder test',Comparing:'Comparing approaches',Rehearsing:'Practicing',Saving:'Saving the result',Scoring:'Checking the result'};
 const results={held:'Kept the previous method',kept:'Kept after testing',failed:'Could not verify this lesson',stopped:'Lesson stopped',tested:'More practice needed',reverted:'Original method restored',suggested:'Suggested by your local model'};
 function outcome(row){
  const checks=row.checks||[],a=checks.reduce((s,x)=>s+x.before,0),b=checks.reduce((s,x)=>s+x.after,0),n=checks.reduce((s,x)=>s+x.total,0);
  if(!n)return row.note;
  if(n===1)return 'One comparison is part of a longer trial. Open the details for both attempts.';
  return b===a?'Both methods got '+b+' of '+n+' right.':'Aster got '+b+' of '+n+' right, compared with '+a+' before.';
 }
 function mount(parent,{add,btn,call,details,exit,exportCore}){
  const el=add('section',parent,'easy');el.setAttribute('aria-label','Guided training');el.hidden=true;
  const box=(p,c)=>add('div',p,'eg-'+c);
  const text=(p,t,c='copy')=>add('p',p,'eg-'+c,t);
  const title=(p,t)=>add('h2',p,'eg-title',t);
  const button=(p,t,fn,c='button')=>btn(p,'eg-'+c,t,fn);
  const note=box(el,'notice');note.setAttribute('role','status');note.hidden=true;
  const overview=box(el,'overview');overview.hidden=true;
  const contents=box(el,'content');
  let dashboard=null;
  let view='home',d,choice=null,pending=false,open=false,query='',example='',receipt=null,liveLabel,bar,orb,saving=false;
  let discovery=null;
  function tell(t){note.hidden=!t;note.textContent=t||'';}
  function go(next,reset=false){
   if(reset){choice=null;query='';example='';receipt=null;}
   if(next!=='table'){sampleText=prediction='';}if(next!=='transfer')batch=0;
   view=next;tell('');draw();
   const top=parent.closest('dialog');if(top)top.scrollTop=0;
   const h=(overview.hidden?contents:overview).querySelector('h2');if(h){h.tabIndex=-1;h.focus({preventScroll:true});}
  }
  function setup(p,model){
   const target=document.getElementById(model?'aster-models':'aster-lab');
   if(target)button(p,model?'Connect a model':'Open Strategy lab',()=>{exit?.();setTimeout(()=>target.click(),0);},'primary');
  }
  function navigateBack(p,label='Back'){
   button(p,label,()=>go(view==='prepare'?'pick':'home',view!=='prepare'),'back').setAttribute('aria-label',label);
  }
  function bloom(p,active){
   const make=(node,name,props)=>{
    const child=document.createElementNS('http://www.w3.org/2000/svg',name);
    for(const [k,v] of Object.entries(props))child.setAttribute(k,v);
    node.append(child);return child;
   };
   orb=make(p,'svg',{viewBox:'0 0 270 230','aria-hidden':'true',class:'ar-eg-bloom'});
   const g=make(orb,'g',{transform:'translate(135 115)'});
   for(const n of [82,103])make(g,'circle',{r:n,stroke:'#457382','stroke-dasharray':n===103?'2 8':'1 5',fill:'none',opacity:'.6'});
   const ring=make(g,'g',{class:'eg-orbit'});
   for(let i=0;i<12;i++){
    const petal=make(ring,'g',{transform:'rotate('+i*30+')'});
    make(petal,'path',{d:'M 0 8 C -69 -56 0 -89 0 -89 C 0 -89 56 -46 0 8Z',stroke:i%2?'#91bff6':'#68ffe2',fill:i%2?'#4b8dea':'#3dd9be','fill-opacity':.052,'stroke-opacity':.6,'stroke-width':1.15});
    make(petal,'circle',{cy:-89,r:i%3?1.9:3.3,fill:i%2?'#acc6ff':'#90ffdd'});
   }
   make(g,'circle',{r:30,fill:'#112e39',stroke:'#71d6c2','stroke-opacity':.5});
   make(g,'path',{d:'M0 -21 Q3 -3 21 0 Q3 3 0 21 Q-3 3 -21 0 Q-3 -3 0 -21Z',fill:'#b7ffeb'});
   if(active)orb.classList.add('eg-moving');
  }
  function blockedReason(){
   if(d.playground&&root.PipFieldUI?.blockReason)return root.PipFieldUI.blockReason(d);
   return d.error||(d.stopped?'Emergency stop is active.':!d.enabled?'Turn on Adaptive learning in Strategy lab to practice.':'');
  }
  function issue(x){
   const blocked=blockedReason();
   if(blocked)return blocked;
   if(!x)return 'Choose a lesson first.';
   if(d.muted.includes(x.id))return 'This topic is muted. Resume it to practice.';
   if(family(x.id)==='mentor'&&!d.handbook.trained)return 'Start with the help articles. Then you can teach a topic.';
   if(family(x.id)==='mentor'&&d.handbook.retired)return 'Handbook training has been retired. Choose another skill.';
   if(d.busy||pending)return 'Aster is busy. Your current task comes first.';
   if(!local(x.id)&&!d.model)return 'Connect a local model for this lesson.';
   return '';
  }
  const skill=id=>({mentor:'Find a help article',pair:'Compare task strategies',passages:'Find a passage',worksheet:'Check a calculation',handbook:'Rank help articles'})[family(id)]||'Practice';
  function questions(p,r){
   if(!r.questions?.practice?.length)return;
   const items=add('details',p,'eg-drill');
   add('summary',items,'eg-link','See practice and checks');
   text(items,'Practice','cap');
   r.questions.practice.forEach((q,i)=>text(items,(i+1)+'. '+q));
   if(r.training>r.questions.practice.length)text(items,'Your extra example stayed private.','muted');
   const ref=r.audit?.reference;
   text(items,'Separate checks','cap');
   text(items,'Expected article - '+r.title,'muted');
   r.questions.check.forEach((q,i)=>{
    text(items,(i+1)+'. '+q);
    const pick=r.audit?.first?.[i];
    if(pick)text(items,pick.before===pick.after?'Both chose '+pick.before:'Before - '+pick.before+' / Tested - '+pick.after,pick.after===r.title?'win':'muted');
   });
   if(ref)text(items,'Wider handbook check - '+ref.before.first+' to '+ref.after.first+' of '+ref.before.total+' correct. '+ref.wins+' gained, '+ref.losses+' lost.'+(ref.lostTop4?' A result dropped out of the first four.':''),'muted');
   else if(r.checks?.length)text(items,'This earlier lesson saved totals only.','muted');
   const wide=r.audit?.coverage;
   if(wide)text(items,'All topics - '+wide.before.first+' to '+wide.after.first+' of '+wide.before.total+' correct. '+wide.wins+' gained, '+wide.losses+' lost.'+(wide.lostTop4?' A result dropped out of the first four.':''),'muted');
  }
  function showResult(p,r){
   const b=box(p,'result');
   const c=box(b,'summary');
   text(c,skill(r.id)+' / '+(results[r.status]||'Lesson result'),r.status==='kept'?'win':'cap');
   add('h3',c,'eg-name',r.title||d.catalog.find(x=>x.id===r.id)?.title||'Training');
   text(c,outcome(r));
   if(r.audit)text(c,r.note,'muted');
   else if(family(r.id)==='mentor'&&r.checks?.[0]?.before===r.checks?.[0]?.total&&r.checks.length)text(c,'Already correct on every check.','muted');
   if(family(r.id)==='pair'&&r.checks?.length){
    const a=r.checks[0];text(c,'Usual method '+(a.before?'passed':'missed')+' / Alternative '+(a.after?'passed':'missed')+'. '+r.note,'muted');
   }
   questions(c,r);
   if(r.id==='passages'&&r.status==='kept')text(c,d.passage.active?'Aster can use this when searching your Library.':'Saved for practice. It is not changing your searches.','muted');
   button(b,'See details',()=>details(r.at),'link');
  }
  function home(){
   const blocked=blockedReason(),live=d.live,x=d.next[0],enabled=!blocked&&d.automatic,offModel=x&&!local(x.id)&&!d.model;
   const hero=box(contents,dashboard&&!overview.hidden&&!live?'lessons':'hero'),body=box(hero,'body');
   text(body,live?'Lesson in progress / '+skill(live.id):enabled?'Automatic lessons on':'Automatic lessons off','cap');
   if(dashboard&&!overview.hidden&&!live&&!blocked)add('h3',body,'eg-name','Guided lessons');
   else title(body,live?live.title||'Practicing':d.error?'Training is unavailable':blocked?'Learning is paused':d.automatic?'I learn while you\'re away.':'You choose when I practice.');
   if(live){
    text(body,method[family(live.id)]);
    liveLabel=text(body,'','stage');liveLabel.setAttribute('role','status');
    bar=add('progress',body,'eg-bar');bar.setAttribute('aria-label','Current step');progress(live);
    const stop=box(body,'buttons');
    button(stop,'Stop lesson',()=>call('stop'));
   }else{
    text(body,blocked||(d.automatic?'I pick a skill, practice on examples and check whether I got better. You can close this panel and leave Aster running.':'I can still run a lesson with you. Turn on automatic lessons to let me practice when you’re idle.'));
    const buttons=box(body,'buttons');
    if(!d.error){
     if(d.stopped){
      text(buttons,'Resuming clears the emergency stop. Enabled training schedules can run again.','muted');
      button(buttons,'Resume idle study',()=>call('auto',true));
     }else if(blocked)setup(buttons,false);
     else{
      if(d.playground)button(buttons,'Watch Pip',()=>openMaze(false));
     button(buttons,(d.nickname||'Pip')+"'s growth",()=>go('growth'));
      button(buttons,'Teach Aster',()=>go('pick',true),'primary');
      button(buttons,d.automatic?'Pause automatic lessons':'Enable automatic lessons',()=>call('auto',!d.automatic));
     }
    }
   }
   if(!dashboard||overview.hidden||live)bloom(hero,!!live);
   if(live?.questions?.practice?.length){
    const card=box(contents,'score');
    text(card,'Practicing now / '+live.title,'cap');
    live.questions.practice.forEach((q,i)=>text(card,(i+1)+'. '+q));
    text(card,'Three new checks stay hidden until scoring.','muted');
   }
   if(live?.trigger)text(contents,live.trigger,'muted');
   if(!live&&!blocked){
    const row=box(contents,'next'),info=box(row,'summary');
    const waiting=d.status==='Waiting for fresh experience'||d.status==='Daily limit reached';
    text(info,(x?.reason==='pinned'?'Your choice':waiting||!d.automatic?'Suggested lesson':'Up next')+(x?' / '+skill(x.id):''),'cap');
    add('h3',info,'eg-name',x?.title||'Waiting for something to practice');
    const why=x?.reason==='startup'?'This uses the built-in guide. No model needed.':x?.reason==='pinned'?'You picked this lesson.':x?.detail;
    text(info,waiting?d.status+'. You can still start a lesson yourself.':offModel?'Connect your local model to continue.':d.busy?'Your task comes first.':why||'Choose Teach Aster to pick a topic.');
    if(x&&offModel)setup(row,true);
    else if(x)button(row,'Start now',()=>run(x)).disabled=!!issue(x);
    if(!dashboard&&d.playground&&d.discovery&&root.PipFieldUI){
     const card=box(contents,'next'),note=box(card,'summary'),f=d.discovery;
     text(note,'Discovery / '+(f.running?'Practicing':!f.enabled?'Paused':f.round+' rounds'),'cap');
     add('h3',note,'eg-name','How does Pip recognize a match?');
     text(note,f.round?'Compare the current rules with a fresh copy on your own data.':'Try unfamiliar text and signals. See which patterns Pip finds on its own.','muted');
     button(card,'Open discovery',()=>go('discovery'));
    }
    if(d.playground&&d.transfer){
     const card=box(contents,'next'),note=box(card,'summary'),t=d.transfer;
     text(note,'Transfer / '+t.rules.length+' saved patterns','cap');
     add('h3',note,'eg-name','Does past practice help?');
     text(note,t.history.length?brief(t):'Compare Pip with a fresh copy on a different problem.','muted');
     button(card,'Test transfer',()=>go('transfer'));
    }
    if(d.playground){
     const games=box(contents,'next'),note=box(games,'summary'),m=d.maze;
     text(note,'Games / Separate from lessons','cap');
     add('h3',note,'eg-name',m?'Locked door - '+m.cold+' moves, then '+m.warm+' with memory':'Maze, cursor and shop');
     text(note,m?'Same maze, second attempt. Open Watch Pip for a new game.':'Use Watch Pip to see a new game or explore what Pip learned.','muted');
     if(m)button(games,'Replay maze',()=>openMaze(true));
    }
   }
   if(d.history[0]){text(contents,'Last lesson','label');showResult(contents,d.history[0]);}
   const links=box(contents,'footer');
   if(!live&&d.playground&&!blocked)button(links,'Playground',()=>go('world'),'link');
   if(!live&&!blocked&&d.modelProposals)button(links,'Suggest an experiment',()=>go('idea'),'link');
   if(blocked)button(links,(d.nickname||'Pip')+"'s growth",()=>go('growth'),'link');
   button(links,'How it works',()=>go('help'),'link');
   if(d.history.length)button(links,'All lessons',()=>go('history'),'link');
  }
  let sampleText='',prediction='',selected=null,batch=0;
  const brief=t=>t.gains+' helped, '+t.losses+' hurt in '+t.history.length+' simulation tests';
  const verdict={gain:'Memory helped',loss:'Memory got in the way',tie:'Both solved it',miss:'Neither solved it'};
  const fmt=n=>n==null?'No prediction':String(+n.toPrecision(6));
  async function practice(n){
   if(pending||batch)return;
   selected=null;batch=n;
   try{
    while(batch&&open&&view==='transfer'&&!d.live){
     const result=await call('transfer');
     if(!result?.transfer)break;
     d=result;batch=Math.max(0,batch-1);draw();
     if(batch)await new Promise(resolve=>setTimeout(resolve,470));
    }
   }finally{batch=0;if(open&&view==='transfer')draw();}
  }
  function routePanel(row){
   const r=row.route,card=box(contents,'score');
   text(card,'Can Pip use it to plan?','cap');
   add('h3',card,'eg-name',r.trained+' of '+r.total+' reservoir targets reached');
   text(card,'The fresh copy reached '+r.base+'. Both had to learn how two controls change the water level, then combine them.','muted');
   if(!r.trace)return;
   const {x,y,steps}=r.trace;
   const panel=box(card,'tank'),level=box(panel,'level'),goal=box(panel,'goal');
   goal.style.left=(100*y/r.capacity)+'%';
   const label=text(card,'','muted'),buttons=box(card,'buttons');
   let pos=0;
   function render(){
    const action=steps[pos-1],v=action?action.y:x;
    level.style.width=100*v/r.capacity+'%';
    label.textContent=(action?'Step '+pos+' of '+steps.length+' / Control '+(action.i+1):'Starting level')+' / '+v+' units / Target '+y;
   }
   render();
   const replay=button(buttons,'Watch plan',()=>{
    clearInterval(playTimer);pos=0;render();
    playTimer=setInterval(()=>{
     pos++;render();
     if(pos===steps.length){clearInterval(playTimer);playTimer=null;replay.textContent='Watch plan';}
    },540);
    replay.textContent='Restart plan';
   });
   button(buttons,'Step through',()=>{
    clearInterval(playTimer);playTimer=null;replay.textContent='Watch plan';
    pos=(pos+1)%(steps.length+1);render();
   },'link');
  }
  function lessonCard(r){
   const card=box(contents,'score');
   text(card,(r.automatic?'Idle':'Manual')+' / '+new Date(r.at).toLocaleString(),'cap');
   add('h3',card,'eg-name',verdict[r.outcome]+' / '+r.to);
   text(card,'Pip practiced on '+r.from.toLowerCase()+'. Then it tried a different problem with shuffled inputs.','muted');
   const pair=box(card,'twins');
   for(const [name,o] of [['Fresh copy',r.base],['With memory',r.trained]]){
    const tile=box(pair,'twin');tile.dataset.ok=String(o.pass);
    text(tile,name,'muted');add('strong',tile,'eg-name',o.matched+' / '+r.checks);
    text(tile,o.pass?'All checks passed':o.formula?'Held back':'No rule found','muted');
   }
   const rule=r.trained;
   if(rule.formula){
    const label=!rule.pass?'Proposed rule':r.mode==='compose'?'Combined an earlier rule with a new operation':r.mode==='reuse'?'Reused a saved rule':'Found by searching from scratch';
    text(card,label,'label');
    if(rule.inherited&&r.mode==='compose')text(card,'Earlier pattern / '+rule.inherited,'muted');
    add('code',card,'eg-math',rule.formula);
    text(card,r.columns.map((c,i)=>'ABCDEF'[i]+' = '+c).join(' / '),'muted');
   }
   const inspect=add('details',card,'eg-drill');add('summary',inspect,'eg-link','Check the evidence');
   text(inspect,'Both copies saw '+r.examples+' examples, then faced '+r.checks+' hidden checks. Each could test up to '+d.transfer.budget+' formulas. Only a complete pass counts.','muted');
   text(inspect,'First check / '+r.inputs.join(', ')+' / Correct result '+fmt(r.expected),'muted');
   text(inspect,'Fresh copy '+fmt(r.base.value)+' / With memory '+fmt(r.trained.value),'muted');
   text(inspect,'Library size before and after this round / '+r.started+' to '+r.after+'. Earlier patterns may come from other rounds.','muted');
   if(r.route)routePanel(r);
  }
  function transfer(){
   const t=d.transfer;
   navigateBack(contents,'Back to training');
   text(contents,'Local experiments / '+t.rules.length+' saved patterns','cap');
   title(contents,'Does past practice help?');
   text(contents,t.history.length?brief(t)+'. '+t.history.filter(x=>x.outcome==='tie').length+' both solved. '+t.history.filter(x=>x.outcome==='miss').length+' both missed.':'Pip will learn from one task, then compete against a fresh copy on a different task. Both get the same examples and search budget.');
   const controls=box(contents,'buttons');
   if(batch)button(controls,'Stop after this test ('+batch+' left)',()=>{batch=0;draw()});
   else{
    button(controls,'Run a test',()=>practice(1),'primary').disabled=pending||d.busy||!d.enabled||d.stopped;
    button(controls,'Run 8 tests',()=>practice(8)).disabled=pending||d.busy||!d.enabled||d.stopped;
    button(controls,'Try your own data',()=>go('table'),'link');
    if(root.PipNative)button(controls,'Test browser controls',()=>go('controls'),'link');
   }
   if(t.history.length){
    const r=t.history.find(r=>r.seed===selected)||t.history[0];
    const select=add('select',contents,'eg-search');select.setAttribute('aria-label','Transfer history');
    for(const entry of t.history){
     const el=add('option',select,'eg-item',entry.to+' / '+verdict[entry.outcome]+' / '+new Date(entry.at).toLocaleTimeString());
     el.value=entry.seed;el.selected=entry===r;
    }
    select.disabled=!!batch;
    select.onchange=()=>{selected=Number(select.value);draw();};
    lessonCard(r);
   }
   const rules=add('details',contents,'eg-drill');add('summary',rules,'eg-link','Saved patterns ('+t.rules.length+')');
   text(rules,t.worksheets+' checked calculations contributed practice. Only the structure and counters stay in this library. Letters stand for inputs and can switch places.','muted');
   for(const x of t.rules)text(rules,x.formula+' / '+x.proofs+' passed'+(x.active?'':' / resting'),'muted');
   text(contents,'These scores measure simulations. A familiar formula can appear again. Only the most recent 24 tests appear here.','muted');
  }
  function table(){
   button(contents,'Back to tests',()=>go('transfer'),'back').setAttribute('aria-label','Back to tests');
   title(contents,'Try your own numbers');
   text(contents,'Paste at least six different rows. Put the known result last on each line. End with one new row and a question mark in place of the answer.');
   const input=add('textarea',contents,'eg-search');input.setAttribute('aria-label','Numeric examples');
   input.rows=9;input.maxLength=8000;input.placeholder='2, 3, 6\n4, 7, 28\n6, 5, 30\n8, 3, 24\n1, 9, 9\n3, 5, 15\n9, 4, ?';
   input.value=sampleText;input.oninput=()=>{sampleText=input.value;prediction='';answer.textContent='';};
   text(contents,'Up to six inputs. Local only. This test does not save your rows or teach Pip an unverified answer.','muted');
   const controls=box(contents,'buttons'),answer=text(contents,prediction);
   answer.setAttribute('role','status');
   button(controls,'Test the pattern',async()=>{
    const parts=sampleText.trim().split(/\r?\n/).map(line=>line.trim().split(/[,\s]+/));
    const tail=parts.pop();
    if(tail.pop()!=='?'||!tail.length||parts.length<6||parts.length>80||tail.length>6||
      parts.some(line=>line.length!==tail.length+1)||!parts.concat([tail]).flat().every(v=>v&&Number.isFinite(Number(v)))){
     answer.textContent='Check the row lengths. Use numbers separated by commas or spaces and finish with ?';return;
    }
    const old=sampleText;
    const result=(await call('infer',{inputs:tail.map(Number),examples:parts.map(row=>row.map(Number))}))?.inference;
    if(!open||view!=='table'||old!==sampleText||!result)return;
    prediction=result.status==='hypothesis'?'Possible answer '+fmt(result.value)+' using '+result.formula+'. '+result.checks+' separate checks passed. '+(result.source==='fresh fallback'?'Fresh search recovered a result Pip missed.':result.source==='memory enabled a match'?'Only the search with memory found a match.':result.reused?'Pip used a saved pattern.':'Found by fresh search.')+' Verify the interpretation before relying on it.':result.reason;
    draw();
   },'primary').disabled=pending;
  }

  let playTimer;
  async function explore(){
   if(pending||d.busy||!d.enabled)return;
   const v=await call('explore');
   if(open&&v?.world){d=v;go('world');}
  }
  function openMaze(saved){
   const resume=saved?d.maze:null;
   root.PipLab.open({seed:resume?.seed,memory:resume?.memory,initial:resume?.cold,
    onSolve:async seed=>(await call('maze',seed))?.maze?.seed===seed});
  }
  function playground(){
   const w=d.world,name=d.nickname||'Pip';
   navigateBack(contents,'Back to training');
   title(contents,name+"'s playground");
   button(box(contents,'buttons'),'Watch Pip',()=>openMaze(false),'primary');
   text(contents,'A signal needs to reach a destination. Four unfamiliar buttons move it or change its circuit. Can I learn how they work?');
   if(!w){
    button(box(contents,'buttons'),'Explore a world',explore,'primary').disabled=pending||d.busy||!d.enabled;
    return;
   }
   const deck=box(contents,'deck');
   const top=box(deck,'footer');
   text(top,'Recorded simulation / Round '+w.generation+(w.automatic?' / While idle':' / With you'),'cap');
   const status=text(top,'','muted');
   const board=box(deck,'world');
   const colors=['#7ce7ca','#9fc0ff','#f5c289'];
   const states=[...new Set(w.logs.flatMap(rows=>rows.flatMap(r=>[r[0],r[2]])))].sort();
   const coords=Object.fromEntries(states.map((s,i)=>{
    const a=i*2*Math.PI/states.length-Math.PI/2;
    return [s,[108+Math.cos(a)*77,93+Math.sin(a)*77]];
   }));
   const svg=(par,t,attrs)=>{
    const s=document.createElementNS('http://www.w3.org/2000/svg',t);
    for(const [k,v] of Object.entries(attrs))s.setAttribute(k,String(v));par.append(s);return s;
   };
   const tracks=w.logs.map((rows,i)=>{
    const p=box(board,'clone');
    text(p,'Copy '+(i+1),'cap');
    const art=svg(p,'svg',{viewBox:'0 0 216 186',role:'img','aria-label':'Discovered connections for copy '+(i+1)});
    const count=text(p,'','muted'),job=text(p,'','muted');
    return k=>{
     art.replaceChildren();
     const history=rows.slice(0,k),seen=new Set();
     const color=colors[i];
     for(const [from,,to] of history){
      const [x,y]=coords[from],[x2,y2]=coords[to];
      seen.add(from);seen.add(to);
      if(from!==to)svg(art,'path',{d:'M '+x+' '+y+' Q 108 93 '+x2+' '+y2,stroke:color,fill:'none',opacity:.55,'stroke-width':2});
     }
     const current=history.at(-1)?.[2]||rows[0]?.[0];
     for(const [node,[cx,cy]] of Object.entries(coords)){
      if(node===current)svg(art,'circle',{cx,cy,r:12,fill:color,opacity:.28});
      svg(art,'circle',{cx,cy,r:node===current?6:4,fill:seen.has(node)||node===current?color:'#34475c'});
     }
     count.textContent=history.filter(x=>x[3]).length+' discoveries';
     const assigned=rows[k];
     job.textContent=!assigned?'Finished':assigned[4]?'Next '+assigned[4]+' / '+assigned[5].toUpperCase():'Waiting';
    };
   });
   const controls=box(deck,'player'),steps=w.steps||Math.max(...w.moves,1);
   const replay=button(controls,'Replay',()=>{if(playTimer)stop();else start();});
   const scrub=add('input',controls,'eg-slider');scrub.type='range';scrub.min=0;scrub.max=steps;scrub.setAttribute('aria-label','Replay exploration');
   const renderAt=i=>{scrub.value=i;status.textContent='Move '+i+' of '+steps;tracks.forEach(f=>f(i));};
   function stop(){clearInterval(playTimer);playTimer=null;replay.textContent='Replay';}
   function start(){
    stop();if(+scrub.value>=steps)renderAt(0);
    replay.textContent='Pause replay';
    playTimer=setInterval(()=>{
     if(!open||!deck.isConnected||+scrub.value>=steps){stop();return;}
     renderAt(+scrub.value+1);
    },240);
   }
   scrub.oninput=()=>{stop();renderAt(+scrub.value);};
   renderAt(steps);
   text(deck,w.probesMade+' tests / '+w.duplicates+' duplicates / '+w.travel+' moves on known paths','muted');
   const score=box(contents,'score');
   const better=w.united>w.solo?'The team solved more':w.united<w.solo?'One '+name+' solved more':'It was a tie';
   add('h3',score,'eg-name',better);
   text(score,'Routes solved out of '+w.goals+'. Same total move allowance.','muted');
   for(const [label,n] of [['Solo',w.solo],['Team',w.united]]){
    const row=box(score,'compare');
    text(row,label,'muted');const progress=add('progress',row,'eg-bar');progress.max=w.goals;progress.value=n;progress.setAttribute('aria-label',label+' routes solved');
    add('strong',row,'eg-scoreval',String(n));
   }
   text(score,w.combined?'Sharing discoveries made '+w.combined+' of the team’s routes possible.':'The copies could already solve those routes separately.');
   if(w.route?.length){
    const details=add('details',score,'eg-more');add('summary',details,'eg-link','See a route they pieced together');
    for(const t of w.route)text(details,t.s+' to '+t.t+' using '+t.a.toUpperCase()+' / '+(t.owners.length>1?'shared by copies '+t.owners.join(', '):'from copy '+t.owners[0]),'muted');
   }
   text(contents,'When the buttons changed','label');
   text(contents,w.remap.verified?'I figured out the new controls. I went from '+w.remap.before+' to '+w.remap.after+' correct routes out of '+w.remap.goals+' on the separate test.':'I still need more evidence to trust the new controls. I kept my original map.');
   text(contents,w.known+' of '+w.total+' button effects mapped. This exercise only changes the simulated world.','muted');
   button(box(contents,'buttons'),w.complete?'Try a new world':'Explore more',explore,'primary').disabled=pending||d.busy||!d.enabled;
   if(d.worlds?.length>1){
    const list=add('details',contents,'eg-more');add('summary',list,'eg-link','Practice history');
    for(const r of d.worlds)text(list,new Date(r.at).toLocaleString()+' / Round '+r.generation+' / Solo '+r.solo+' / Team '+r.united+' of '+r.goals,'muted');
   }
  }
  function growth(){
   navigateBack(contents,'Back to training');title(contents,(d.nickname||'Pip')+"'s growth");
   const e=d.evolution||{},trials=e.trials||[],wins=d.history.filter(r=>r.status==='kept'),scored=d.history.filter(r=>r.checks?.length);
   const pilots=trials.filter(t=>t.stage==='pilot'),testing=trials.filter(t=>['exploring','confirming'].includes(t.stage));
   const active=[d.handbook.active&&'Help search',d.passage.active&&'Library excerpts',...pilots.filter(t=>d.canApply&&(!t.automatic||d.automatic)).map(t=>d.catalog.find(x=>x.id==='pair/'+t.topic)?.title||t.topic)].filter(Boolean);
   text(contents,'Type @pip in chat to ask about a result or rate a decision.','muted');
   text(contents,active.length?'In use now - '+[...new Set(active)].join(', '):'No learned methods in use right now.','win');
   const grid=box(contents,'growth');
   const practice=box(grid,'score'),real=box(grid,'score');
   function bars(p,rows){
    for(const [label,k,n] of rows){
     const line=box(p,'compare');
     add('span',line,'eg-muted',label);
     const bar=add('progress',line,'eg-bar');bar.max=n||1;bar.value=k;bar.setAttribute('aria-label',label+' '+k+' of '+n);
     add('strong',line,'eg-scoreval',n?k+' / '+n:'No data');
    }
   }
   text(practice,'Practice','cap');
   add('h3',practice,'eg-name',wins.length+' kept in '+scored.length+' scored lessons');
   const r=scored.find(x=>family(x.id)!=='pair');
   if(r){
    const sum=k=>r.checks.reduce((s,x)=>s+x[k],0);
    text(practice,r.title+' - '+(r.status==='kept'?'kept':'previous method retained'));
    bars(practice,[['Before',sum('before'),sum('total')],['Tested',sum('after'),sum('total')]]);
    text(practice,skill(r.id)+' / Latest comparison','muted');
    if(d.handbook.learned)text(practice,d.handbook.learned+' saved help lessons with examples.','muted');
   }else text(practice,'Before and after scores appear after a skill check.');
   text(real,'Real tasks','cap');
   const recent=e.recent||{},earlier=e.earlier||{};
   add('h3',real,'Verified results');
   if(recent.runs){
    bars(real,[['Earlier',earlier.verified,earlier.judged],['Recent',recent.verified,recent.judged]]);
    text(real,'Last '+recent.runs+' tasks vs. the previous '+earlier.runs+'. '+(recent.unknown+earlier.unknown)+' unscored. Different tasks can vary in difficulty.','muted');
   }else text(real,'No tasks recorded for this model yet.');
   const both=trials.filter(t=>t.assisted&&t.original);
   const trial=box(contents,'score');
   text(trial,'Did the change help?','cap');
   if(!both.length)text(trial,'No strategy has results both with and without it on real tasks yet.');
   for(const t of both.slice(-3)){
    add('h3',trial,'eg-name',(d.catalog.find(x=>x.id==='pair/'+t.topic)?.title||t.topic)+' - '+t.stage);
    bars(trial,[['Without',t.baseline,t.original],['With',t.aided,t.assisted]]);
   }
   text(trial,testing.length+' in practice / '+pilots.length+' qualified for live trials / '+trials.filter(t=>t.stage==='retired').length+' retired. Practice gains alone cannot prove a real task improved.','muted');
   if(d.maze){
    const m=d.maze,card=box(contents,'next'),blurb=box(card,'summary');
    text(blurb,'Locked door / '+(m.automatic?'Idle practice':'Played with you'),'cap');
    add('h3',blurb,'eg-name',m.cold+' actions, then '+m.warm+' with memory');
    text(blurb,'Same simulated maze. The last move failed alone and succeeded together.','muted');
    button(card,'Watch learned run',()=>openMaze(true));
    const more=add('details',contents,'eg-more');add('summary',more,'eg-link','Maze history');
    for(const r of d.mazeScores)text(more,new Date(r.at).toLocaleString()+' / '+r.cold+' first / '+(r.warm??'no finish')+' repeated / '+(r.verified?'verified':'held'),'muted');
   }
   if(d.world){
    const card=box(contents,'next'),blurb=box(card,'summary');
    text(blurb,'Playground / Simulation','cap');
    add('h3',blurb,'eg-name',d.world.known+' of '+d.world.total+' effects discovered');
    text(blurb,'Solved '+d.world.before+' routes before practice and '+d.world.united+' after.','muted');
    button(card,'Watch replay',()=>go('world'));
   }
   if(d.brain){
    const x=d.brain;
    const brain=box(contents,'score');brain.classList.add('ar-eg-brain');
    text(brain,'How I am growing','cap');
    const count=x.skills.length;
    add('h3',brain,'eg-name',count?count+' skills with learned strategies':'Collecting evidence for new strategies');
    text(brain,x.observations+' recovery observations / '+x.pending+' in testing / '+x.formed+' formed / '+x.retired+' retired.');
    if(count)text(brain,'Deepest decision tree - '+x.depth+' levels. '+x.skills.map(t=>t.name).join(', ')+'.');
    if(x.channels.length){
     const s=x.channels[0];
     text(brain,'Most curious about '+s.name+'. The last '+s.label+' '+(s.last?'returned input':'returned no input')+'. I expected input '+Math.round(s.expected*100)+'% of the time.');
     text(brain,x.channels.map(t=>t.name+' '+t.ok+' of '+t.n).join(' / ')+'. Counts received inputs only.','muted');
    }
    text(brain,x.coaching.rated+' rated decisions. '+(x.coaching.checking?'Extra public check preferred.':'Usual stopping rules.')+' '+x.coaching.extraChecks+' extra checks requested.','muted');
    const more=add('details',brain,'eg-more');add('summary',more,'eg-link','Take my learning to another app');
    text(more,'Export the portable core, controller history, reader weights, feedback and sense statistics. No chats, recordings, account data or permissions. The other app needs a compatible adapter.','muted');
    button(more,'Export Pip',async()=>{
     try{if(await exportCore())tell('Portable core saved.');}
     catch{tell('Wait for an idle app, then choose a new ZIP filename.');}
    }).disabled=d.busy;
   }
   if(d.history.length){
    text(contents,'Recent changes','label');
    for(const x of d.history.slice(0,5)){
     const line=box(contents,'moment');
     text(line,new Date(x.at).toLocaleDateString(undefined,{month:'short',day:'numeric'}),'muted');
     button(line,x.title||x.id,()=>details(x.at),'link');
     text(line,results[x.status]||x.status,x.status==='kept'?'win':'muted');
    }
    button(box(contents,'footer'),'All lessons',()=>go('history'),'link');
   }
  }
  let goal='',review=null;
  root.addEventListener('pip-idea',e=>{
   if(typeof e.detail!=='string')return;
   goal=e.detail.slice(0,360);view='idea';tell('');draw();
  });
  function idea(){
   navigateBack(contents,'Back to training');title(contents,'What could I do better?');
   if(!d.enabled||!d.modelProposals){text(contents,'Enable learning and local model suggestions first.');return;}
   text(contents,'Describe a skill in your own words. Your local model can design a help search test or compare two ways to solve a sample task. You review it first.');
   if(!d.model){setup(contents,true);return;}
   if(!d.handbook.trained){text(contents,'First, let me learn the help articles.');button(contents,'Start first lesson',()=>run(d.catalog.find(x=>x.id==='handbook')));return;}
   const field=add('textarea',contents,'eg-search');field.rows=3;field.maxLength=360;field.value=goal;
   field.placeholder='For example, learn to find subscription settings even when I call them something different.';
   field.setAttribute('aria-label','Experiment idea');
   text(contents,'Use public details only. No links, names or credentials.','muted');
   const ask=button(box(contents,'buttons'),pending?'Designing...':'Design a test',async()=>{
    const res=await call('design',goal.trim());
    if(!open||view!=='idea')return;
    if(res?.unsupported)tell('I have no reliable test for that yet. Try a skill from Teach Aster.');
    if(res?.review){review=res.review;go('review');}
   },'primary');
   field.oninput=()=>{goal=field.value;ask.disabled=goal.trim().length<10||pending||d.busy;};field.oninput();
  }
  function plan(){
   text(contents,'Proposed experiment','cap');title(contents,review.title);
   text(contents,method[family(review.id)]);
   if(review.examples){
    text(contents,'Practice questions','label');
    review.examples.forEach((q,i)=>text(contents,(i+1)+'. '+q));
    text(contents,'Three questions stay hidden until the test. I keep a change only if it improves the score and passes the other checks.','muted');
   }else{
    text(contents,'Compare the usual method with this approach','label');text(contents,review.cue);
   }
   const buttons=box(contents,'buttons');
   button(buttons,'Run experiment',()=>run(review,'',review.ticket),'primary').disabled=!!issue(review);
   button(buttons,'Change idea',async()=>{await call('discard');review=null;go('idea');});
   button(buttons,'Cancel',async()=>{await call('discard');goal='';review=null;go('home',true);},'link');
  }
  async function run(x,custom='',ticket){
   if(saving||issue(x))return;
   saving=true;const previous=d.history[0]?.at;
   const response=ticket?await call('experiment',ticket):await call(custom?'teach':'now',custom?{id:x.id,example:custom}:x.id);
   saving=false;
   if(!open)return;
   const r=response?.history?.[0]||d.history[0];
   if(r&&r.at!==previous&&r.id===x.id){
    receipt=r;example=goal='';review=null;go('result');
   }else draw();
  }
  function picker(){
   navigateBack(contents,'Back to training');
   text(contents,'Step 1 of 2','cap');title(contents,'What should we practice?');
   text(contents,'Pick a suggestion or find another skill.');
   const input=add('input',contents,'eg-search');input.type='search';input.value=query;input.placeholder='Search for a skill';input.setAttribute('aria-label','Search for a skill');
   const list=box(contents,'topics');
   const more=box(contents,'footer');
   const seen=new Set();
   const all=[...d.next,...d.catalog].filter(x=>!seen.has(x.id)&&seen.add(x.id)&&!d.muted.includes(x.id)&&
     !(family(x.id)==='mentor'&&d.handbook.retired));
   const options=()=>{
    list.replaceChildren();more.replaceChildren();
    const terms=query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const filtered=all.filter(x=>terms.every(t=>(x.title+' '+x.id+' '+(x.keywords||'')).toLowerCase().includes(t)));
    if(!filtered.length)text(list,'No matching skill. Try another word or clear the search.');
    const top=filtered.slice(0,terms.length?filtered.length:3);
    for(const x of top){
     const b=button(list,'',()=>{if(x.id!==choice?.id)example='';choice=x;go('prepare');},'topic');
     const label=box(b,'summary');add('span',label,'eg-name',x.title);
     const hint=local(x.id)?'Works without a model':family(x.id)==='mentor'?'Find the right help article':family(x.id)==='pair'?'Compare two approaches':'Practice with examples';
     text(label,hint,'muted');add('span',b,'eg-arrow','›').setAttribute('aria-hidden','true');
    }
    if(!terms.length&&filtered.length>3){
     const select=add('select',more,'eg-search');select.setAttribute('aria-label','Browse all skills');
     const first=add('option',select,'eg-item','Browse all skills');first.value='';
     for(const x of filtered.slice().sort((a,b)=>a.title.localeCompare(b.title)))add('option',select,'eg-item',x.title).value=x.id;
     select.onchange=()=>{if(select.value){if(select.value!==choice?.id)example='';choice=all.find(x=>x.id===select.value);go('prepare');}};
    }
   };
   input.oninput=()=>{query=input.value;options();};options();
  }
  function prepare(){
   const x=choice;
   navigateBack(contents,'Choose another skill');
   text(contents,'Step 2 of 2','cap');title(contents,x.title);
   text(contents,skill(x.id),'cap');
   text(contents,method[family(x.id)]);
   const custom=family(x.id)==='mentor';
   let input;
   if(custom){
    const label=add('label',contents,'eg-field','Give Aster a practice question (optional)');
    input=add('textarea',label,'eg-search');input.rows=3;input.maxLength=180;input.value=example;
    input.placeholder='Write it the way you would ask Aster.';
    text(contents,'Use public wording only. Your question stays local and is used for practice. Aster checks itself on separate questions.','muted');
   }
   const hint=text(contents,'','help');hint.setAttribute('role','status');
   const buttons=box(contents,'buttons');
   const update=()=>{
    buttons.replaceChildren();
    const problem=issue(x),value=example.trim();
    const invalid=custom&&value&&(value.length<10||/[<>{}\x00-\x1f]|https?:|www\./i.test(value));
    hint.textContent=invalid?'Use 10 to 180 characters of plain text without links.':problem;
    if(!problem)button(buttons,'Start lesson',()=>run(x,custom?value:''),'primary').disabled=!!invalid||saving;
    else if(!d.enabled)setup(buttons,false);
    else if(!d.handbook.trained&&custom){
     const first=d.catalog.find(y=>y.id==='handbook');
     if(first&&!issue(first))button(buttons,'Practice help articles first',()=>run(first),'primary');
     else if(d.muted.includes('handbook'))button(buttons,'Resume help articles',()=>call('resume','handbook'));
    }else if(!d.model&&!local(x.id))setup(buttons,true);
    if(!value&&!d.busy&&d.enabled&&!d.muted.includes(x.id)&&!d.queue.includes(x.id)&&!d.error)
     button(buttons,'Make next',async()=>{const r=await call('pin',x.id);if(r){go('home',true);tell(d.automatic?'Lesson saved. Aster will practice it when ready.':'Lesson saved. Automatic lessons are paused.');}});
    button(buttons,'Cancel',()=>go('home',true),'link');
   };
   if(input)input.oninput=()=>{example=input.value;update();};
   update();
  }
  function help(){
   navigateBack(contents,'Back to training');title(contents,'How learning works');
   for(const [i,label,copy] of [
    [1,'Pick a skill','Aster looks at missed checks and skills it hasn’t tried. Your local model can suggest a lesson. Teach Aster lets you choose instead.'],
    [2,'Practice while idle','Aster uses local examples and stops automatic practice when you start a task. Built-in lessons work offline. For other lessons keep your local model connected.'],
    [3,'Test the change','Aster checks separate examples and records the result. A tie keeps the previous method. You can inspect the tests or restore earlier behavior in Advanced.']
   ]){const box1=box(contents,'how');add('h3',box1,'eg-name',i+'. '+label);text(box1,copy);}
   text(contents,d.canApply?'Your settings allow Aster to use qualifying improvements.':'Practice only. Learned changes won’t affect your tasks with the current settings.','muted');
   button(box(contents,'buttons'),'Got it',()=>go('home',true),'primary');
  }
  function draw(){
   if(!open||!d)return;
   overview.hidden=!((view==='home'||d.live&&view!=='discovery')&&d.discovery&&d.playground&&root.PipFieldUI?.dashboard);
   if(!overview.hidden){
    if(!dashboard)dashboard=root.PipFieldUI.dashboard(overview,{add,box,text,button,call,open(label){go('discovery');discovery?.show(label);}});
    dashboard.update(d,pending);
   }
   if(view==='discovery'&&d.discovery&&d.playground&&root.PipFieldUI){
    if(!discovery){
     clearInterval(playTimer);playTimer=null;bar=liveLabel=orb=null;
     contents.replaceChildren();
     navigateBack(contents,'Back to training');
     discovery=root.PipFieldUI.mount(contents,{add,box,text,title,button,call});
    }
    discovery.update(d,pending);return;
   }
   discovery=null;
   if(view==='controls'&&!d.live&&contents.querySelector('.pn-lab'))return;
   const focused=contents.contains(document.activeElement)?document.activeElement:null;
   const label=focused?.getAttribute('aria-label'),range=focused&&['TEXTAREA','INPUT'].includes(focused.tagName)?[focused.selectionStart,focused.selectionEnd]:null;
   clearInterval(playTimer);playTimer=null;
   contents.replaceChildren();bar=null;liveLabel=null;orb=null;
   if(d.live||view==='home')home();
   else if(view==='transfer'&&d.transfer)transfer();
   else if(view==='table')table();
   else if(view==='controls'&&root.PipNative){
    button(contents,'Back to tests',()=>go('transfer'),'back').setAttribute('aria-label','Back to tests');
    root.PipNative.mount(contents);
   }
   else if(view==='growth')growth();
   else if(view==='world')playground();
   else if(view==='idea')idea();
   else if(view==='review'&&review)plan();
   else if(view==='pick')picker();
   else if(view==='prepare')prepare();
   else if(view==='help')help();
   else if(view==='history'){
    navigateBack(contents,'Back to training');title(contents,'Your lessons');
    for(const r of d.history){const row=box(contents,'past');text(row,new Date(r.at).toLocaleString()+' · '+r.by,'muted');showResult(row,r);}
   }else if(view==='result'){
    title(contents,receipt.status==='stopped'?'Lesson stopped':receipt.status==='failed'?'Lesson incomplete':'Lesson complete');showResult(contents,receipt);
    button(box(contents,'buttons'),'Done',()=>go('home',true),'primary');
   }
   if(focused){
    const next=range?contents.querySelector('textarea,input'):[...contents.querySelectorAll('button,select')].find(x=>x.tagName===focused.tagName&&(label?label===x.getAttribute('aria-label'):x.textContent===focused.textContent));
    if(next){next.focus({preventScroll:true});if(range)next.setSelectionRange(...range);}
   }
  }
  function progress(r){
   if(!bar||!liveLabel)return;
   liveLabel.textContent=(stages[r.stage]||'Practicing')+(r.total?' - '+r.done+' of '+r.total:'')+
     (r.reading?' / '+r.reading.topic+' / '+r.reading.correct+' correct so far':'');
   if(r.total){bar.max=r.total;bar.value=r.done;}else bar.removeAttribute('value');
  }
  return {tell,progress,
   show(data,busy,motion){open=true;el.hidden=false;d=data;pending=busy;el.classList.toggle('eg-still',!motion);if(!d){contents.textContent='Checking your lessons...';return;}draw();},
   hide(reset){batch=0;sampleText=prediction='';clearInterval(playTimer);playTimer=null;el.hidden=true;open=false;if(discovery){discovery=null;contents.replaceChildren();}if(reset){dashboard=null;overview.hidden=true;overview.replaceChildren();goal=example=query='';review=choice=receipt=null;view='home';contents.replaceChildren();tell('');}}
  };
 }
 root.AsterGuidedTraining={mount,outcome};
})(globalThis);
