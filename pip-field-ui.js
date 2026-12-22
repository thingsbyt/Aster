'use strict';
(function(root){
 // A local probe is a comparison only. The panel never sends grades or programs.
 function parse(query,options){
  const choices=options.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
  if(choices.length<2||choices.length>32)throw Error('Enter 2 to 32 choices, one per line.');
  function read(v,label){
   v=v.trim();
   if(v.startsWith('[')){
    let a;try{a=JSON.parse(v);}catch{}
    if(!Array.isArray(a)||a.length<1||a.length>512||!a.every(n=>Number.isFinite(n)&&Math.abs(n)<=1e9))
     throw Error(label+' needs 1 to 512 numbers between -1 billion and 1 billion, like [3, 1, 4].');
    return a;
   }
   if(!/[\p{L}\p{N}]/u.test(v)||v.length>512)throw Error(label+' needs some text, up to 512 characters.');
   return v;
  }
  return {query:read(query,'The query'),choices:choices.map((s,i)=>read(s,'Choice '+(i+1)))};
 }
 function tally(rows){
  const sum={n:0,before:0,after:0,gains:0,losses:0};
  for(const row of rows)for(const k of Object.keys(sum))sum[k]+=row[k];
  return sum;
 }
 const plural=(v,n)=>v+' '+n+(v===1?'':'s');

 // All color, length and activity cues come from completed audits or a
 // currently active worker. Never synthesize a score on an empty profile.
 const percent=v=>Number.isFinite(v)?Math.round(v*100)+'%':'No data';
 const delta=v=>Number.isFinite(v)?(v>0?'+':'')+(Math.round(v*1000)/10)+' pts':'No change data';
 const units=v=>v===0?'0':Number.isFinite(v)?String(+v.toPrecision(3)):'Unknown';
 function gainLabel(m){
  if(!Number.isFinite(m?.curiosity))return 'Two practice rounds establish the first reading.';
  if(m.curiosity>0)return 'Recent gains on skills that still have room to improve.';
  return m.senses?.length&&m.senses.every(s=>s.accuracy===1)?
    'All recent checks passed. No measured room for improvement.':
    'No clear recent gain on unfinished skills. Exploration can still continue.';
 }
 function inputReadings(rows){
  // Keep device availability separate from scores on generated examples.
  // Only host-provided counts are displayed. No labels from source content.
  return [['vision','Visual check']].map(([key,title])=>{
   const x=Array.isArray(rows)&&rows.find(r=>r?.name===key);
   const ok=x&&Number.isSafeInteger(x.n)&&x.n>0&&Number.isSafeInteger(x.ok)&&x.ok>=0&&x.ok<=x.n;
   return {title,value:ok?x.ok+' of '+x.n+' received ('+percent(x.ok/x.n)+')':'No attempts recorded'};
  });
 }
 function proposal(r){
  if(!r)return 'Awaiting a completed experiment';
  if(r.rule===''&&r.tests)return 'No qualifying rule / '+r.before+' correct out of '+r.tests+' with existing rules';
  const verdict=r.kept?'Specialist kept':'Candidate rejected';
  if(!r.tests)return verdict+' / No checks recorded';
  const gain=r.after-r.before;
  return verdict+' / '+r.before+' to '+r.after+' correct out of '+r.tests+' ('+(gain>0?'+':'')+gain+')';
 }
 function exploration(parent,{box,add,text,button,open}){
  const detail=!open;
  const wrap=box(parent,'experiment');
  const head=box(wrap,'experimentTop');
  const cap=text(head,'New challenges','cap');
  if(open)button(head,'See experiments',()=>open('Exploration'),'link');
  const main=box(wrap,'experimentMain'),intro=box(main,'experimentText');
  const question=add('h3',intro,'eg-name'),outcome=text(intro,'','verdict');
  const room=box(main,'room');
  const reading=add('strong',room,'eg-interest');
  text(room,'Potential before trial','muted');
  const bar=add('progress',room,'eg-bar');bar.max=1;
  bar.setAttribute('aria-label','Estimated room to improve before this experiment');
  const body=detail?box(wrap,'experimentBody'):null;
  const history=detail?box(parent,'experimentLog'):null;
  let prev='';
  function compare(parent,last){
   const pair=box(parent,'compareRules');
   for(const [label,n] of [['Previous',last.before],['Proposed',last.after]]){
    const row=box(pair,'ruleRow');
    add('span',row,'eg-ruleLabel',label);
    const track=add('progress',row,'eg-bar');
    track.setAttribute('aria-label',label+' correct matches');
    track.max=last.tests;track.value=n;
    add('strong',row,'eg-ruleCount',n+' / '+last.tests);
   }
  }
  function evidence(parent,r){
   if(r.reason)text(parent,r.reason,'copy');
   if(r.rule)text(parent,(r.kept?'Kept rule':'Candidate rule')+' / '+r.rule,'ruleName');
   text(parent,plural(r.probes,'sample')+' surveyed / '+plural(r.tried,'candidate rule')+' considered','muted');
   if(r.rule)text(parent,'Previously correct answers lost / '+r.losses+' on this challenge'+(Number.isSafeInteger(r.cost)?' / '+r.cost+' on familiar skills':''),'muted');
   else text(parent,'No candidate passed practice. Pip kept using the existing rules.','muted');
  }
  return {update(e){
   const stamp=JSON.stringify(e||null);
   if(stamp===prev)return;
   prev=stamp;
   const r=e?.last;
   cap.textContent=r?'Exploration  /  '+plural(e.skills,'active specialist'):'New challenges';
   question.textContent=r?.question||'What else can Pip learn?';
   outcome.textContent=r?proposal(r):'Each round also tests a new problem, even when familiar skills stop improving.';
   outcome.dataset.kept=String(!!r?.kept);
   room.hidden=!r||!Number.isFinite(e.interest);
   if(!room.hidden){
    reading.textContent=Math.round(100*e.interest)+'/100';
    bar.value=e.interest;
   }
   if(!detail)return;
   const helpOpen=!!body.querySelector('details[open]');
   const stored=new Set([...history.querySelectorAll('details[open]')].map(d=>d.dataset.round));
   body.replaceChildren();history.replaceChildren();
   if(!r){
    text(body,'Start a practice round to see the challenge, the reason for choosing it and whether a new rule passed its checks.','muted');
    return;
   }
   if(r.rule&&r.tests)compare(body,r);
   evidence(body,r);
   text(body,'Pip has accepted '+plural(e.kept,'rule')+' after considering '+plural(e.tried,'candidate')+' across '+plural(e.round,'round')+'.','muted');
   const explain=add('details',body,'eg-key');
   explain.open=helpOpen;
   add('summary',explain,'eg-link','How do these checks work?');
   text(explain,'Potential estimates room to improve before a trial. Pip favors simulated challenges where a new rule could fix mistakes. Repeating a challenge lowers its priority. Curiosity on Senses tracks progress on the eight familiar skills separately.','muted');
   text(explain,'Pip compares the proposed rule with its existing rules on fresh examples. A new specialist needs 16 of 16 correct, at least four more than before, and no losses on familiar skills. Pip can reuse up to 16 active rules in later experiments.','muted');
   const old=(e.recent||[]).slice(1);
   if(old.length){
    text(history,'Earlier experiments','label');
    old.forEach((r,i)=>{
     const fold=add('details',history,'eg-pastTest'),summary=add('summary',fold,'eg-testToggle');
     fold.dataset.round=String(e.round-i-1);fold.open=stored.has(fold.dataset.round);
     add('span',summary,'eg-caseName','Round '+(e.round-i-1)+' / '+r.question);
     const verdict=add('span',summary,'eg-verdict',proposal(r));verdict.dataset.kept=String(r.kept);
     evidence(fold,r);
    });
   }
  }};
 }
 const ns='http://www.w3.org/2000/svg';
 function shape(parent,tag,attrs,label){
  const el=document.createElementNS(ns,tag);
  for(const [key,value] of Object.entries(attrs))el.setAttribute(key,value);
  if(label!=null)el.textContent=label;
  parent.append(el);return el;
 }
 function message(c,discovery){
  if(!c)return '';
  if(!discovery.enabled)return 'Resuming discovery can also restore eligible title suggestions.';
  if(c.reason)return c.reason;
  if(!c.enabled)return 'Pip practices locally while Aster is open and yields to your tasks.';
  return 'Pip is scheduled to practice locally while Aster is open.';
 }
 const stateLabel={off:'Ready',queued:'Queued',training:'Training',cooling:'Resting',waiting:'Waiting',paused:'Paused',retry:'Retry scheduled',error:'Check settings'};
 const designStates={off:'Off',waiting:'Waiting',designing:'Designing',testing:'Testing',cooling:'Resting',retry:'Retry scheduled',paused:'Paused',ready:'Ready'};
 function blockReason(d){
  if(d.error)return d.error;
  if(d.stopped)return 'Emergency stop is active. Resume learning before starting training.';
  return d.trainingBlock||(!d.enabled?'Turn on Adaptive learning in Strategy lab to start.':'');
 }
 function designAction(d){
  const design=d.discovery?.designer;
  if(!design)return null;
  const enabled=!!design.enabled;
  const label=enabled?'Pause model design':'Train with local model';
  const blocked=blockReason(d),unavailable=d.modelProposals===false;
  const note=enabled?'Pausing design leaves continuous training and idle study unchanged.':
    unavailable?'Local model suggestions are disabled.':
    'Model design also starts continuous training and idle study.'+(!blocked&&!d.model?' Connect a local model for design to run.':'');
  const reason=!blocked&&enabled?design.reason||'':'';
  const retry=enabled&&['retry','cooling'].includes(design.state)&&design.nextAt>Date.now()?
    ' Earliest next attempt at '+new Date(design.nextAt).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit',second:'2-digit'})+'.':'';
  return {enabled,label,note,reason:reason&&!blocked?reason+retry:'',disabled:!enabled&&!!(blocked||unavailable)};
 }
 function designButton(parent,{button,call},note,status){
  let action,changing=false;
  const toggle=button(parent,'Train with local model',async()=>{
   if(!action||changing||toggle.disabled)return;
   changing=true;toggle.disabled=true;
   try{await call('field-designer',!action.enabled);}
   finally{changing=false;toggle.disabled=!!action?.disabled;}
  });
  toggle.classList.add('ar-designSwitch');
  toggle.setAttribute('aria-describedby',note.id);
  return d=>{
   action=designAction(d);
   toggle.hidden=note.hidden=!action;
   status.hidden=!action?.reason;
   if(!action)return;
   toggle.textContent=action.label;toggle.disabled=changing||action.disabled;
   toggle.dataset.active=String(action.enabled);
   note.textContent=action.note;
   if(status.textContent!==action.reason)status.textContent=action.reason;
  };
 }
 function designJournal(parent,{add,box,text}){
  const journal=add('details',parent,'eg-designJournal'),top=add('summary',journal,'eg-designSummary');
  add('strong',top,'eg-designTitle','Idle lesson design');
  const state=add('span',top,'eg-designState'),counts=add('span',top,'eg-designCounts');
  const intro=box(journal,'designGuide');
  text(intro,'While Aster is idle, your local model can reflect on recent results and propose a new experiment. Pip checks the proposal on fresh examples. Pausing continuous training or idle study puts design on hold.','muted');
  const variety=text(intro,'','muted'),list=add('ol',journal,'eg-designTimeline');
  list.setAttribute('aria-label','Recent model lessons, newest first');
  let stamp;
  function lesson(r){
   const item=add('li',list,'eg-designItem');
   item.dataset.kept=String(r.kept);
   const fold=add('details',item,'eg-designEntry'),head=add('summary',fold,'eg-designHead');
   add('strong',head,'eg-designName',r.title);
   const isolated=r.controls?.some(control=>control.kept);
   const badge=add('span',head,'eg-designVerdict',isolated?'Isolated rule kept':r.kept?'Kept':'Rejected');
   const delta=r.after-r.before;
   badge.textContent+=' / '+(r.controls?.length?'Proposal ':'')+r.before+' to '+r.after+' of '+r.tests+' ('+(delta>0?'+':'')+delta+')';
   const body=box(fold,'designBody'),ideas=box(body,'designIdeas');
   for(const [label,value] of [['Model reflection',r.reflection],['Model hypothesis',r.hypothesis],['Experiment',r.question]]){
    if(!value)continue;
    const row=box(ideas,'designIdea');add('strong',row,'eg-designLabel',label);text(row,value,'designCopy');
   }
   const scores=box(body,'designScores');
   add('strong',scores,'eg-designLabel','Original proposal');
   for(const [label,n] of [['Previous',r.before],['Predicted',r.predicted],['Actual',r.after]]){
    const row=box(scores,'ruleRow');
    add('span',row,'eg-ruleLabel',label);
    const bar=add('progress',row,'eg-bar');
    bar.setAttribute('aria-label',label+' correct matches');bar.max=r.tests;bar.value=n;
    add('strong',row,'eg-ruleCount',n+' / '+r.tests);
   }
   text(scores,'Previously correct answers lost / '+r.losses+' on this challenge / '+r.cost+' on familiar skills','muted');
   if(r.controls?.length){
    const controls=box(scores,'isolated');
    add('strong',controls,'eg-designLabel','Isolated tests');
    for(const test of r.controls){
     const row=box(controls,'isolatedRow');
     add('span',row,'eg-designCopy',test.question);
     const outcome=add('span',row,'eg-isolatedResult',(test.kept?'Kept':'Rejected')+' / '+test.before+' to '+test.after+' of '+test.tests);
     outcome.dataset.kept=String(test.kept);
    }
   }
   if(r.reason)text(scores,r.reason,'designCopy');
   if(r.at>0){
    const date=new Date(r.at);
    const time=add('time',scores,'eg-designTime',date.toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}));
    time.dateTime=date.toISOString();
   }
   return fold;
  }
  return {update(design){
   journal.hidden=!design;
   if(!design)return;
   state.textContent=designStates[design.state]||'Waiting';state.dataset.state=design.state;
   counts.textContent=design.total?design.kept+' of '+plural(design.total,'lesson')+' yielded a specialist':'No lessons tested yet';
   const recent=design.recent||[];
   const next=JSON.stringify(recent);
   variety.hidden=!design.total;
   variety.textContent=plural(design.variety,'distinct setup')+' in the last '+plural(Math.min(24,design.total),'lesson')+'.';
   if(next===stamp)return;
   stamp=next;
   const existing=new Map([...list.querySelectorAll('details')].map(fold=>[fold.dataset.at,fold.open]));
   list.replaceChildren();
   recent.forEach((row,i)=>{
    const fold=lesson(row);
    fold.dataset.at=String(row.at);fold.open=existing.get(fold.dataset.at)??(i===0);
   });
  }};
 }
 function cycleControls(parent,{box,text,button,call,open}){
  const line=box(parent,'cycleActions');
  let cycle,field,pending=false,disabled=false;
  const toggle=button(line,'Train continuously',async()=>{
   if(pending)return;
   pending=true;toggle.disabled=true;
   try{await call('field-cycle',!cycle.enabled);}finally{pending=false;toggle.disabled=disabled;}
  },'primary');
  const status=text(parent,'','cycleReason');status.setAttribute('role','status');
  const note=text(parent,'','designNote'),activity=text(parent,'','designStatus');
  note.id=open?'pip-design-training':'pip-design-discovery';
  activity.setAttribute('role','status');
  const designer=designButton(line,{button,call},note,activity);
  if(open)button(line,'Open discovery',()=>open('Rounds'));
  function update(d,busy){
   field=d.discovery;cycle=field.cycle||{};
   designer(d);
   const blocked=blockReason(d),canStart=!!(!blocked&&field.cycle);
   disabled=!cycle.enabled&&(!canStart||busy);
   toggle.disabled=pending||disabled;
   toggle.dataset.active=String(!!cycle.enabled);
   toggle.textContent=cycle.enabled?'Pause training':!field.enabled?'Resume and train continuously':'Train continuously';
   const note=canStart?message(cycle,field):blocked||'Training unavailable.';
   if(status.textContent!==note)status.textContent=note;
  }
  return {update,toggle};
 }
 function iris(node,field,selected){
  const m=field.motivation,senses=m?.senses||[];
  const score=m?.curiosity,shown=Number.isFinite(score)?score>0&&score<.005?'<1':String(Math.round(100*score)):'Pending';
  const base='Curiosity '+(Number.isFinite(score)?shown+' out of 100':'awaiting two rounds');
  const svg=shape(node,'svg',{viewBox:'0 0 280 256',class:'ar-eg-iris',role:'img','aria-label':base+'. Petal length shows recent accuracy. Select a signal for its evidence.'});
  const g=shape(svg,'g',{transform:'translate(140 128)'});
  for(const radius of [72,91,111,121])shape(g,'circle',{r:radius,fill:'none',stroke:radius===121?'#568088':'#497380','stroke-opacity':radius===121?.55:.32,'stroke-dasharray':radius===121?'1 5':'3 4'});
  const n=senses.length;
  senses.forEach((s,i)=>{
   const turn=360*i/n,choice=i===selected,next=i===m.next;
   const known=Number.isFinite(s.accuracy),length=known?60+44*s.accuracy:60;
   const color=next?'#ffca81':choice?'#c6ffed':i%2?'#91b9ff':'#57f0d1';
   const item=shape(g,'g',{transform:'rotate('+turn+')'});
   const sector=(r)=>'M -13 -43 Q -37 -'+(r*.88)+' 0 -'+r+' Q 37 -'+(r*.88)+' 13 -43 Z';
   shape(item,'path',{d:sector(104),fill:'#193d52',stroke:'#5d8594','stroke-opacity':.38});
   if(known){
    shape(item,'path',{d:sector(length),fill:color,'fill-opacity':choice?.55:.26,stroke:color,'stroke-width':choice?2:1.15});
    for(const x of [-1,1])shape(item,'path',{d:'M '+(x*5)+' -45 Q '+(x*22)+' -'+(length*.85)+' 0 -'+length,fill:'none',stroke:color,'stroke-opacity':.7,'stroke-width':.85});
    shape(item,'circle',{cy:-length,r:choice?3.7:2.4,fill:color});
   }
   shape(item,'text',{y:-112,transform:'rotate('+(-turn)+' 0 -116)','text-anchor':'middle','font-size':11,'font-weight':choice?800:500,fill:known||next?color:'#a3c2d3'},String(i+1).padStart(2,'0'));
  });
  if(field.running){
   const orbit=shape(g,'g',{class:'ar-eg-tracking'});
   shape(orbit,'path',{d:'M-56 -110 A124 124 0 0 1 0 -124',fill:'none',stroke:'#98ffe7','stroke-width':1.6});
   shape(orbit,'circle',{cy:-124,r:3.2,fill:'#caffec'});
  }
  shape(g,'circle',{r:49,fill:'#0b202f',stroke:'#345869','stroke-width':2.5});
  if(Number.isFinite(score))shape(g,'circle',{r:49,transform:'rotate(-90)',fill:'none',stroke:'#a2fadf','stroke-width':3.4,'stroke-dasharray':score*307.877+' 308'});
  shape(g,'text',{y:-12,'text-anchor':'middle','font-size':11.5,'font-weight':600,fill:'#b8dade'},'Curiosity');
  shape(g,'text',{y:13,'text-anchor':'middle','font-size':Number.isFinite(score)?26:15,'font-weight':650,fill:'#f2fffc'},shown);
  shape(g,'text',{y:30,'text-anchor':'middle','font-size':10,fill:'#b6cad9'},Number.isFinite(score)?'out of 100':'Needs 2 rounds');
  const note=document.createElement('p');
  note.className='ar-eg-gainLabel';note.textContent=gainLabel(m);node.append(note);
  return svg;
 }
 function instruments(parent,{add,box,text,button,home=false,open}){
  const area=box(parent,'signals');
  const header=box(area,'signalHead');
  add('h3',header,'eg-name','Senses');
  text(header,'Simulated matching accuracy','muted');
  const list=box(area,'signalGrid'),info=box(area,'signalEvidence');
  list.setAttribute('role','group');list.setAttribute('aria-label','Sense accuracy and practice history');
  const detail=text(info,'','signalInfo'),follow=button(info,'Follow suggestion',()=>{chosen=null;paint();},'link');
  detail.setAttribute('role','status');
  const key=add('details',area,'eg-key');
  add('summary',key,'eg-link','What do the readings mean?');
  text(key,'Curiosity shows the strongest recent learning opportunity in these eight skills. It rises when Pip makes repeatable gains and mistakes remain. Zero can mean mastery or a plateau. It never switches training off.','muted');
  text(key,'Each petal and bar shows accuracy on simulated signals over up to four recent rounds. Gold suggests a skill to review. The training schedule may pick a different skill.','muted');
  text(key,'Change is the difference in percentage points on the same checks before and after each update. Focus counts cover the last 32 rounds at most. Priority also accounts for exploration.','muted');
  if(!home)text(key,'These are practice measurements. The planning test, puzzle scores and regular assistant tasks are separate.','muted');
  const inputs=box(area,'inputRates');
  add('strong',inputs,'eg-inputHeading','Inputs received');
  const channels=inputReadings().map(x=>{
   const cell=box(inputs,'inputCell');
   add('span',cell,'eg-inputName',x.title);
   return add('span',cell,'eg-arrivals',x.value);
  });
  text(inputs,'These counts show whether data arrived. They do not measure image or speech recognition accuracy.','muted');
  const buttons=[];
  let field,chosen=null,graphic,stamp='';
  function paint(){
   inputReadings(field.inputs).forEach(({value},i)=>channels[i].textContent=value);
   const m=field.motivation;
   if(!m)return;
   const selected=chosen??m.next,reading=m.senses[selected];
   if(graphic){graphic.replaceChildren();iris(graphic,field,selected);}
   follow.hidden=chosen===null;
   m.senses.forEach((s,i)=>{
    if(!buttons[i]){
     const b=button(list,'',()=>{chosen=i;paint();},'sense');
     const id=add('span',b,'eg-signalId',String(i+1).padStart(2,'0'));
     const name=add('span',b,'eg-signalName',s.name),value=add('b',b,'eg-signalValue');
     const track=add('span',b,'eg-signalTrack'),bar=add('span',track,'eg-signalFill');
     buttons[i]={b,id,name,value,bar};
    }
    const {b,value,bar}=buttons[i];
    b.dataset.next=String(i===m.next);
    b.setAttribute('aria-pressed',String(i===selected));
    b.setAttribute('aria-label',s.name+', '+percent(s.accuracy)+(i===m.next?', suggested review':''));
    value.textContent=Number.isFinite(s.accuracy)?percent(s.accuracy):'--';
    bar.style.width=percent(s.accuracy||0);
   });
   if(!reading)return;
   const note=reading.name+'  /  '+(reading.tests?plural(reading.tests,'check')+'  /  '+delta(reading.progress)+'  /  '+plural(reading.practices,'focused round')+'  /  Priority '+Math.round(100*reading.priority)+'/100':'Waiting for the first checks.');
   if(detail.textContent!==note)detail.textContent=note;
  }
  return {update(f,holder){
   field=f;graphic=holder;
   const state=JSON.stringify([f.round,f.running,f.motivation,f.inputs]);
   if(stamp!==state){stamp=state;paint();}
  }};
 }
 function dashboard(parent,api){
  const {add,box,text,button,open}=api;
  const panel=box(parent,'dashboard');
  const hero=box(panel,'cockpit'),left=box(hero,'intro'),graphic=box(hero,'dial');
  const top=box(left,'trainingState'),dot=add('span',top,'eg-activity'),flag=add('span',top,'eg-current');
  const heading=add('h2',left,'eg-title','Train Pip');
  text(left,'Continuous training runs locally without a model. You can also let your local model design lessons while Aster is idle.','copy');
  const actions=cycleControls(left,api);
  const next=box(left,'nextSignal'),topic=add('strong',next,'eg-topicName'),reason=text(next,'','muted');
  const designs=designJournal(panel,api),experiment=exploration(panel,api);
  const signals=instruments(panel,{...api,home:true});
  const foot=box(panel,'planStrip'),note=box(foot,'planNote'),name=add('strong',note,'eg-planName'),results=text(note,'','muted');
  button(foot,'See plan',()=>open('Planning'),'link');
  return {update(d,pending){
    const f=d.discovery,c=f.cycle||{},m=f.motivation,y=f.forecast;
    panel.dataset.active=String(!!f.running);
    const state=blockReason(d)||!f.enabled?'Paused':f.running?'Training':c.configured&&!c.enabled?'Paused':stateLabel[c.state]||'Ready';
    flag.textContent=state+'  /  '+plural(f.round,'round')+(c.total?'  /  '+c.total+' in continuous mode':'');
    heading.textContent=(d.nickname||'Pip')+"'s training";
    actions.update(d,pending);
    designs.update(f.designer);
    topic.textContent='Review suggestion   /   '+(m?.senses[m.next]?.name||'Choosing a signal');
    reason.textContent=m?.reason||'Each round checks all signals.';
    experiment.update(f.exploration);
    signals.update(f,graphic);
    name.textContent=y?'Planning  /  '+y.solved+' of '+y.episodes+' targets reached':'Prediction and planning';
    results.textContent=y?'Looking one move ahead reached '+y.baseline+' targets. Pip planned '+plural(y.horizon,'move')+' ahead.':'After practice, compare predicted moves with what happened.';
  }};
 }

 function planner(parent,{add,box,text,button}){
  let last,selected=0;
  function draw(y){
   if(!y?.trace?.length)return;
   const {trace}=y;
   const max=Math.max(.0001,...trace.flatMap(t=>[t.distance,t.prediction]));
   const graph=box(parent,'planGraph');
   const legend=box(graph,'legend');
   text(legend,'Observed','observed');text(legend,'Predicted','predicted');
   const v=shape(graph,'svg',{viewBox:'0 0 460 144',role:'img','aria-label':'Distance remaining after each move. Lower is closer to the goal. Use the controls for exact values.'});
   const x=i=>trace.length===1?236:25+i*414/(trace.length-1),h=a=>118-Math.max(0,a)/max*102;
   for(const y of [16,50,84,118])shape(v,'path',{d:'M 12 '+y+' H451',stroke:'#2c4b61','stroke-dasharray':y===118?'none':'3 4'});
   const cursor=shape(v,'line',{y1:8,y2:118,stroke:'#ccf9f5','stroke-width':1.1,opacity:.6});
   const dots=[];
   for(const [key,col] of [['distance','#7eeacd'],['prediction','#fac484']]){
    shape(v,'polyline',{points:trace.map((a,i)=>x(i)+','+h(a[key])).join(' '),fill:'none',stroke:col,'stroke-width':2,'stroke-linejoin':'round','stroke-dasharray':key==='distance'?'none':'5 5'});
    dots.push(trace.map((a,i)=>shape(v,'circle',{cx:x(i),cy:h(a[key]),r:3.2,fill:key==='distance'?col:'#0a1929',stroke:col,'stroke-width':1.5})));
   }
   trace.forEach((a,i)=>{
    if(i%Math.ceil(trace.length/13)===0)shape(v,'text',{x:x(i),y:135,'text-anchor':'middle','font-size':11,fill:'#acc3d4'},a.step);
   });
   const scrub=box(graph,'scrub');
   const previous=button(scrub,'Previous',()=>jump(selected-1));
   const slider=add('input',scrub,'eg-stepper');slider.type='range';slider.min='0';slider.max=String(trace.length-1);slider.step='1';slider.setAttribute('aria-label','Move in plan');
   const next=button(scrub,'Next',()=>jump(selected+1));
   slider.oninput=()=>jump(Number(slider.value));
   const readout=text(graph,'','stepValue');readout.setAttribute('role','status');
   function jump(index){
    selected=Math.max(0,Math.min(index,trace.length-1));slider.value=String(selected);
    cursor.setAttribute('x1',x(selected));cursor.setAttribute('x2',x(selected));
    for(const set of dots)set.forEach((circle,i)=>circle.setAttribute('r',i===selected?5:2.7));
    const s=trace[selected];
    const line='Move '+s.step+' of '+trace.length+'   /   Action '+s.action+'   /   Predicted '+units(s.prediction)+'   /   Observed '+units(s.distance);
    slider.setAttribute('aria-valuetext',line);readout.textContent=line;
    previous.disabled=selected===0;next.disabled=selected===trace.length-1;
   }
   jump(0);
   text(parent,'The lines show distance to the target after each action in one simulated run. Lower is closer. Pip infers what each numbered action does by trying it.','muted');
  }
  return {update(y){
   const stamp=JSON.stringify(y);
   if(stamp===last)return;
   last=stamp;parent.replaceChildren();
   if(!y){
    add('h3',parent,'eg-name','Waiting for a planning test');
    text(parent,'Start a round to see how well Pip can predict the effects of its actions and plan several moves ahead.','muted');return;
   }
   const intro=box(parent,'score');
   text(intro,'Planning test / Round '+y.round,'cap');
   add('h3',intro,'eg-name',y.solved+' of '+y.episodes+' targets reached');
   text(intro,'A one-step strategy reached '+y.baseline+' of the same targets. Pip chose to look '+plural(y.horizon,'move')+' ahead after testing several options.','muted');
   draw(y);
   const extra=add('details',parent,'eg-key');
   add('summary',extra,'eg-link','How did Pip predict each move?');
   text(extra,'In this simulation Pip turned '+plural(y.sensors,'sensor stream')+' into '+plural(y.active,'learned dimension')+'. It predicted what would change after each action and compared the result with its next observation.');
   text(extra,'Prediction error was '+units(y.error)+' with the action and '+units(y.blindError)+' when the action was hidden. Both figures use root mean square error in the same learned units. Lower is better.','muted');
   text(extra,'A new simulated environment is used each round. Distances from different environments cannot be compared directly.','muted');
  }};
 }

 function mount(parent,{add,box,text,title,button,call}){
  let field,locked,stamp;
  const area=box(parent,'fieldlab'),caption=text(area,'','cap');
  title(area,'Discovery');
  text(area,'Pip looks for ways to match text and signals. A separate experiment tests whether previous puzzles help it solve new ones.');
  const api={add,box,text,button,call};
  const cycle=cycleControls(area,api);
  const tools=box(area,'buttons');
  const run=button(tools,'Practice once',()=>call('discovery'));
  const stop=button(tools,'Stop round',()=>call('stop'));
  const toggle=button(tools,'',()=>call('field-enable',!field.enabled));
  const undo=button(tools,'Undo last change',()=>{confirm.hidden=false;yes.focus();},'link');
  const confirm=box(area,'undo');
  text(confirm,'Undo the latest round and pause discovery? This restores matching rules, puzzle results and the previous planning test. Other lessons stay in place.');
  const actions=box(confirm,'buttons');
  const yes=button(actions,'Restore and pause',()=>{confirm.hidden=true;call('field-undo');});
  button(actions,'Cancel',()=>{confirm.hidden=true;undo.focus();},'link');
  confirm.hidden=true;
  const status=text(area,'','muted');status.setAttribute('role','status');
  const issue=text(area,'','help');issue.setAttribute('role','alert');
  const nav=box(area,'fieldtabs'),pages=[];
  nav.setAttribute('role','group');nav.setAttribute('aria-label','Discovery views');
  function page(name,cls='eg-fieldpage'){
   const open=button(nav,name,()=>select(body));
   const body=add('section',area,cls);body.setAttribute('aria-label',name);
   pages.push({open,body});return body;
  }
  function select(which){
   for(const {open,body} of pages){
    open.setAttribute('aria-pressed',String(body===which));body.hidden=body!==which;
   }
  }
  const audit=page('Rounds'),rules=page('Current rules'),probe=page('Try your own'),spatial=page('Visual puzzles');
  const senses=page('Senses'),plan=page('Planning','eg-forecastPage'),research=page('Exploration');
  const designs=designJournal(research,api),experiment=exploration(research,api);
  const dial=box(senses,'dial'),signals=instruments(senses,api),planning=planner(plan,api);
  select(audit);
  function readings(parent,values){
   const metrics=box(parent,'readings');
   for(const [label,value] of values){
    const cell=box(metrics,'metric');
    text(cell,label,'muted');add('strong',cell,'eg-reading',value);
   }
  }
  function grid(parent,label,data){
   const col=box(parent,'puzzle');
   text(col,label,'muted');
   if(!data){text(col,'No prediction','muted');return;}
   const palette=['#06101d','#257be7','#f64a4a','#30cb7a','#ffdf36','#9fa9b2','#f22aa6','#ff8e16','#44d8fb','#a22e4f'];
   const canvas=add('canvas',col,'eg-grid');
   const w=data[0].length,h=data.length;
   canvas.setAttribute('role','img');
   canvas.setAttribute('aria-label',label+', '+h+' rows by '+w+' columns. Open the grid values below for the numbers.');
   canvas.width=w*24;canvas.height=h*24;
   const pen=canvas.getContext('2d');
   for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    pen.fillStyle=palette[data[y][x]];
    pen.fillRect(x*24+1,y*24+1,22,22);
   }
  }
  function renderPuzzles(s){
   spatial.replaceChildren();
   const panel=box(spatial,'score');
   text(panel,'ARC-AGI-1 / Training set','cap');
   if(!s){
    add('h3',panel,'eg-name','No puzzle results yet');
    text(panel,'Practice a round to check for puzzle results.','muted');return;
   }
   add('h3',panel,'eg-name',s.seen+' of '+s.total+' distinct puzzles tried');
   const progress=add('progress',panel,'eg-bar');progress.max=s.total;progress.value=s.seen;
   progress.setAttribute('aria-label','Distinct puzzles tried');
   readings(panel,[['Fresh copy',s.fresh],['With memory',s.warm],['Gained',s.gains],['Lost',s.losses]]);
   text(panel,'A puzzle counts only if every test grid matches exactly. Both copies try the same puzzles. Gains and losses show where memory changed the outcome.','muted');
   if(s.budget){
    const details=add('details',panel,'eg-drill');
    add('summary',details,'eg-link','What can each copy see?');
    text(details,'Both copies see the demonstrations and test inputs. Each can try up to '+s.budget+' candidate rules per puzzle. Only the second copy carries lessons from earlier puzzles.','muted');
    text(details,'After scoring, Pip studies the demonstrations again with a separate budget. It has kept '+plural(s.lessons,'puzzle lesson')+'.','muted');
   }
   const x=s.example;
   if(!x)return;
   text(spatial,'Puzzle '+x.id+' / First test grid','label');
   const grids=box(spatial,'puzzles');
   const pairs=[['Input',x.input],['Fresh copy',x.fresh],['With memory',x.prediction],['Expected',x.output]];
   for(const [label,data] of pairs)grid(grids,label,data);
   text(spatial,'Some puzzles require more than one grid. A correct first grid alone may earn no credit.','muted');
   const values=add('details',spatial,'eg-drill');
   add('summary',values,'eg-link','Show grid values');
   for(const [label,data] of pairs)if(data){
    text(values,label,'cap');
    add('pre',values,'eg-values',data.map(row=>row.join(' ')).join('\n'));
   }
  }
  const stage=box(audit,'selector');
  const picker=add('select',stage,'eg-search');
  picker.setAttribute('aria-label','Review a discovery round');
  picker.onchange=renderAudit;
  const report=box(audit,'report');
  function renderAudit(){
   report.replaceChildren();
   const r=field.history[picker.selectedIndex];
   stage.hidden=!r;
   if(!r){
    const empty=box(report,'score');
    add('h3',empty,'eg-name','No rounds yet');
    text(empty,'Choose Practice once to start a local test. Pip picks the problem, builds candidate rules and checks them on new examples. No model needed.','muted');
    return;
   }
   const a=tally(r.results),v=r.test;
   const summary=box(report,'score');
   text(summary,(r.auto?'Automatic':'Manual')+' / '+field.families[r.kind]+(r.observed?' / Local title patterns used':''),'cap');
   add('h3',summary,'eg-name',r.retained?'New rule accepted':'Previous rule kept');
   readings(summary,[['Before',a.before+' / '+a.n],['After',a.after+' / '+a.n],['Gained',a.gains],['Lost',a.losses]]);
   text(summary,'Both versions faced the same fresh checks after the decision. A gain fixes a miss. A loss breaks a previously correct match.','muted');
   const table=add('table',report,'eg-audit');
   add('caption',table,'eg-label','Correct matches by signal');
   const header=add('tr',add('thead',table,'eg-cols'),'eg-headers');
   for(const name of ['Signal','Before','After','Gained','Lost'])add('th',header,'eg-col',name).scope='col';
   const items=add('tbody',table,'eg-scores');
   r.results.forEach((s,i)=>{
    const row=add('tr',items,'eg-case');
    add('th',row,'eg-kind',field.families[i]).scope='row';
    for(const k of ['before','after','gains','losses']){
     const cell=add('td',row,'eg-rate',k==='after'||k==='before'?s[k]+'/'+s.n:s[k]);
     if(s[k])cell.dataset.metric=k;
    }
   });
   const checks=add('details',report,'eg-drill');
   add('summary',checks,'eg-link','Why this decision?');
   text(checks,r.tries?plural(r.tries,'candidate')+' tested during practice. On separate validation checks, the previous rule scored '+v.before+'/'+v.n+' and the proposal scored '+v.after+'/'+v.n+'. '+v.gains+' gained, '+v.losses+' lost.':'The existing rule solved the practice examples. No candidate search was needed.');
   for(const [i,c] of r.children.entries())
    text(checks,'Branch '+(i+1)+' alone got '+c.before+'/'+c.n+' right. The combination got '+c.after+'/'+c.n+'.','muted');
   if(r.tries){
    if(r.editTries)text(checks,'Pip used edits learned in earlier rounds to build '+r.editTries+' of those candidates.','muted');
    if(!r.retained){
     const why=v.gains<2?'Too few new matches.':v.gains<=2*v.losses||v.losses*10>v.before?'Too many earlier matches were lost.':
      r.nullTail>.005?'The improvement was too likely to happen by chance.':
      r.children.some(c=>c.before>=c.after)?'A single branch did as well or better.':'The proposed change fell short.';
     text(checks,why);
    }
    text(checks,'Pip checks that gains outweigh losses and are unlikely to be due to chance. Combined rules must beat each branch alone.','muted');
   }
   if(r.promoted)text(checks,'This round also qualified for local title suggestions.','win');
   text(checks,'The fresh checks in the table use simulated signals. They measure the saved rule, including when a proposal was rejected.','muted');
   text(checks,'Recorded '+new Date(r.at).toLocaleString()+' / Seed '+r.seed,'muted');
  }
  function renderRules(){
   rules.replaceChildren();
   const counts=box(rules,'score');
   text(counts,plural(field.experts,'matching rule')+' / '+plural(field.depth,'decision level'),'cap');
   add('h3',counts,'eg-name',field.depth?'How Pip chooses a rule':field.round?'A single rule':'Starting rule');
   text(counts,'Each rule transforms the query and each choice, then compares them. A decision compares two branches and chooses which answer to use.','muted');
   function tree(p,node,prefix=''){
    const b=box(p,'branch');
    if(prefix)add('span',b,'eg-side',prefix);
    add('span',b,node.children.length?'eg-condition':'eg-method',node.label);
    node.children.forEach((child,i)=>tree(b,child,i?'Otherwise':'If true'));
   }
   tree(counts,field.tree);
   text(rules,'Future searches','label');
   text(rules,plural(field.mutations,'saved pattern')+' and '+plural(field.edits||0,'learned edit')+' can guide which rule Pip tries next.');
   text(rules,'A pattern is a whole rule. An edit changes a rule, such as reversing a signal before comparing it.','muted');
   if(field.history.length)text(rules,(field.observed||0)+' of '+plural(field.history.length,'recent round')+' used anonymous patterns from local titles.','muted');
  }
  // Inputs survive background status events. Leaving the view drops this panel.
  const sample=box(probe,'examples');
  text(sample,'Examples','muted');
  for(const [name,q,choices] of [
   ['Initials','CNS',['City North Station','Cedar Ferry Terminal','City National Airport']],
   ['Drift','[112, 119, 113, 116, 107, 110]',['[7, 10, 12, 13, 16, 19]','[12, 19, 13, 16, 7, 10]','[10, 16, 7, 12, 19, 13]']],
   ['Word lengths','[4, 3, 6]',['Green bay bridge','West sea road','East bay bridge']]
  ])button(sample,name,()=>{query.value=q;choicesBox.value=choices.join('\n');clear();},'link');
  const query=add('input',add('label',probe,'eg-field','Query'),'eg-search');
  query.placeholder='CNS or [9, 2, 5]';query.spellcheck=false;query.autocomplete='off';
  const choicesBox=add('textarea',add('label',probe,'eg-field','Choices, one per line'),'eg-search');
  choicesBox.rows=3;choicesBox.placeholder='City North Station\nCedar Ferry Terminal\nCity National Airport';
  choicesBox.spellcheck=false;choicesBox.autocomplete='off';
  text(probe,'Use plain text or numbers in brackets. Enter 2 to 32 choices. This local comparison does not save your input or teach Pip.','muted');
  const buttons=box(probe,'buttons');
  const compare=button(buttons,'Compare matches',test,'primary');
  button(buttons,'Clear',()=>{query.value=choicesBox.value='';clear();query.focus();},'link');
  const alert=text(probe,'','help');alert.setAttribute('role','alert');
  const answers=box(probe,'answers');answers.setAttribute('role','status');
  let revision=0;
  function clear(){revision++;answers.replaceChildren();alert.textContent='';}
  query.oninput=choicesBox.oninput=clear;
  async function test(){
   clear();
   const rev=revision;
   let data;
   try{data=parse(query.value,choicesBox.value);}catch(e){alert.textContent=e.message;return;}
   compare.disabled=true;
   const number=field.round;
   try{
    const result=await call('field-probe',data);
    if(rev!==revision||!result||number!==field.round)return;
    const columns=box(answers,'twins');
    for(const [label,v] of [['Fresh copy',result.fresh],['Round '+number,result.trained]]){
     const col=box(columns,'match');
     text(col,label,'cap');
     add('h3',col,'eg-name',v.index<0?'No unique match':'Choice '+(v.index+1));
     if(v.index>=0){
      const item=data.choices[v.index];
      text(col,Array.isArray(item)?JSON.stringify(item):item);
     }
     text(col,'Similarity '+v.score.toFixed(3)+' / Lead '+v.lead.toFixed(3),'muted');
    }
    text(answers,'The lead is the gap between the top two similarity scores. A strong match can still be wrong. Search uses extra checks.','muted');
   }finally{compare.disabled=false;}
  }
  const live=box(area,'fieldlive');
  function update(d,pending){
   field=d.discovery;
   const f=field;
   const blocked=blockReason(d),enabled=!blocked;
   locked=!!(pending||f.running||d.live||d.busy||d.error);
   cycle.update(d,pending);
   designs.update(f.designer);
   const looping=!!f.cycle?.enabled;
   run.hidden=!f.enabled||f.running||looping;run.disabled=locked||!enabled;
   stop.hidden=!f.running||looping;
   toggle.hidden=looping;
   toggle.textContent=f.enabled?'Pause discovery':'Resume discovery';
   toggle.disabled=locked;
   undo.hidden=!f.canUndo||looping;undo.disabled=locked;
   const idle=!!(d.automatic&&!f.cycle?.configured);
   caption.textContent=(!enabled||!f.enabled?'Paused':f.running?'Practicing':looping?'Continuous training on':idle?'Idle practice on':'Manual practice')+' / '+plural(f.round,'round');
   status.textContent=blocked?'':looping?'Pause training to choose individual rounds or undo a change.':f.running?'Checking a local round. Stopping discards this attempt.':!f.enabled?'Practice and title suggestions are paused. You can still compare matches.':locked?'Waiting for the current activity.':idle?'Pip can practice while Aster is idle. Pausing here only affects discovery.':'Practice once or train continuously. Guided lessons have their own schedule.';
   issue.textContent=f.issue?'The last attempt could not be verified. Try another round.':'';
   const next=JSON.stringify([f.round,f.history[0]?.seed,f.history[0]?.at,f.enabled,f.canUndo,f.spatial?.seen,f.spatial?.example?.id]);
   signals.update(f,dial);planning.update(f.forecast);experiment.update(f.exploration);
   if(next!==stamp||locked)confirm.hidden=true;
   if(next!==stamp){
    stamp=next;
    const old=picker.selectedIndex>0?picker.value:null;
    const opened=!!report.querySelector('details[open]');
    picker.replaceChildren();
    f.history.forEach((r,i)=>{
     const label='Round '+(f.round-i)+' / '+f.families[r.kind];
     add('option',picker,'eg-item',label).value=String(r.seed)+'/'+r.at;
    });
    if(old&&[...picker.options].some(x=>x.value===old))picker.value=old;
    renderAudit();renderRules();renderPuzzles(f.spatial);
    if(opened&&report.querySelector('details'))report.querySelector('details').open=true;
   }
   const g=f.resolver;
   live.replaceChildren();
   text(live,f.active?'Title suggestions active':'Practice only','cap');
   text(live,(g?'Round '+g.round+' passed the title checks. ':'Title suggestions need separate checks. ')+(f.active?'Pip can suggest a local title when ordinary search finds nothing. '+plural(f.uses,'suggestion')+' this session.':'Discovery is not affecting searches.'),'muted');
  }
  return {update,show(label){
   const page=pages.find(x=>x.open.textContent===label);
   if(page){select(page.body);page.open.focus({preventScroll:true});}
  }};
 }
 root.PipFieldUI={mount,parse,tally,dashboard,percent,delta,units,message,inputReadings,gainLabel,proposal,designAction,designButton,blockReason};
})(globalThis);
