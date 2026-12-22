'use strict';
(function(root){
 const titles={kept:'Kept',held:'Held back',tested:'In trial',stopped:'Stopped',failed:'Unscored',running:'In progress',reverted:'Restored',suggested:'Proposed'};
 const reasons={gap:'Practice a weak spot',transfer:'Try a harder variation',explore:'Explore new skills',repeat:'Retest a skill',recovery:'Learn from a missed step'};
 const phases={Planning:'Choosing a lesson',Choosing:'Asking the local model',Designing:'Writing practice questions',Preparing:'Building examples',Reading:'Comparing readers',Combining:'Combining strategies',Fitting:'Learning from examples',Testing:'Checking unseen cases',Coverage:'Checking other topics',Challenge:'Trying new wording',Transfer:'Testing transfer',Comparing:'Running both methods',Rehearsing:'Making a worked example',Saving:'Recording the decision'};
 const how={handbook:'Handbook search',passages:'Library excerpts',mentor:'Article practice',pair:'Strategy trial',worksheet:'Worksheet'};
 const when=t=>new Date(t).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
 const kind=r=>how[r.id.split('/')[0]];
 const stats=r=>(r?.checks||[]).reduce((a,b)=>({before:a.before+b.before,after:a.after+b.after,total:a.total+b.total}),{before:0,after:0,total:0});
 function mount(host,{api,navigate,add,btn,mode,exit}){
  const shell=add('section',host,'tc');shell.hidden=true;shell.setAttribute('aria-label','Training center');
  const box=(p,c='block')=>add('div',p,'tc-'+c);
  const line=(p,t,c='copy')=>add('p',p,'tc-'+c,t);
  const tag=(p,t,c='tag')=>add('span',p,'tc-'+c,t);
  const button=(p,t,f,c='button')=>btn(p,'tc-'+c,t,f);
  const title=(p,t)=>add('h3',p,'tc-h',t);
  const top=box(shell,'top'),status=box(top,'status'),actions=box(top,'buttons');
  const note=line(shell,'','notice');note.setAttribute('role','status');note.hidden=true;
  const grid=box(shell,'grid'),board=box(grid,'board'),right=box(grid,'right');
  const page=box(right,'switch'),queue=box(right,'queue'),teach=box(right,'teach');
  const focus=add('select',teach,'tc-input');focus.setAttribute('aria-label','Choose a skill to practice');
  const method=line(teach,''),example=add('textarea',teach,'tc-input');
  example.maxLength=180;example.rows=3;example.placeholder='Optional: write your own public example question for this article.';example.setAttribute('aria-label','Public example question');
  const explain=line(teach,'Only the local reader sees your example. Use public wording. The model writes separate test questions.','small');
  const teachActions=box(teach,'buttons');
  const below=box(shell,'below'),log=box(below,'journal'),detail=box(below,'detail');
  let open=false,d,pick=null,tab='next',pending=false,last=0,timer,filter='all',motion=true;
  let guided=false;
  const guide=root.AsterGuidedTraining?.mount(host,{add,btn,call,exit,exportCore:()=>api.companion('pip-export'),details(at){
   filter='all';pick=at;mode(false);detail.scrollIntoView({block:'nearest'});
  }});
  const message=t=>{note.hidden=!t;note.textContent=t;guide?.tell(t);};
  const name=id=>[...d.catalog,...d.next].find(x=>x.id===id)?.title||d.history.find(x=>x.id===id&&x.title)?.title||how[id.split('/')[0]];
  const related=r=>r.title||name(r.id);
  async function refresh(){
   const n=++last;
   try{
    const v=await api.genesis('center-status');
    if(!open||n!==last||!v?.next)return;
    d=v;render();
   }catch{message('Training center unavailable. Check the local startup file.');}
  }
  async function call(cmd,value){
   if(pending&&!['stop','auto','field-cycle','field-designer'].includes(cmd))return;
   const training=['now','teach','suggest','design','experiment','explore','transfer','discovery','field-enable','field-undo'].includes(cmd);
   if(training){pending=true;pick=null;}
   message('');render();
   try{
    const response=await api.genesis('center-'+cmd,value);
    if(cmd==='teach')example.value='';
    if(cmd==='suggest'&&response?.suggestion)tab='next';
    if(training){pick=response?.history?.[0]?.at??null;}
    if(cmd==='stop')message('Stop requested. Your previous verified results stay available.');
    return response;
   }catch{
    message(cmd==='field-designer'?'Could not change model design. Check the learning settings and try again.':
      cmd==='field-cycle'?'Could not change continuous training. Check the learning settings and try again.':cmd==='discovery'||cmd.startsWith('field-')?'Discovery unavailable. Check the learning settings and wait for any running tasks to finish.':
      cmd==='design'?'No plan created. Check the public wording and local model, then try again.':
      cmd==='experiment'?'The plan expired, changed or could not run. Design a fresh test.':
      cmd==='teach'?'No lesson recorded. Check the public wording and local model.':
      'Action unavailable. Check the learning mode, local model and recent lessons.');
   }finally{
    if(training)pending=false;
    await refresh();
   }
  }
  const disable=(b,flag)=>{b.disabled=!!flag;return b;};
  const blocked=()=>!!(d.busy||pending||!d.enabled||d.error);
  function train(p,id,t='Train now',value){
   const model=!['passages','handbook'].includes(id);
   const b=button(p,t,()=>call(value?'teach':'now',value?{id,example:value}:id),'primary');
   disable(b,blocked()||d.muted.includes(id)||model&&!d.model||id.startsWith('mentor/')&&(d.handbook.retired||!d.handbook.trained));
   if(b.disabled)b.title=!d.enabled?'Enable learning in Strategy lab':!d.model&&model?'Connect your local model':d.handbook.retired?'Handbook learning is retired':'Wait for the current activity to finish';
  }
  function bars(p,r){
   const a=stats(r);if(!a.total)return;
   const b=box(p,'bars');
   for(const [key,label] of [['before','Before'],['after','Trial']]){
    const row=box(b,'bar');tag(row,label,'label');
    const meter=add('progress',row,'tc-score');meter.max=a.total;meter.value=a[key];meter.setAttribute('aria-label',label+' correct');
    tag(row,a[key]+' / '+a.total,'value');
   }
  }
  // Every branch is one available lesson or one learned feature. Width reflects
  // its current score. Animation exists only during a real running lease.
  function diagram(p,r){
   const svg=(node,n,attrs,t)=>{
    const a=document.createElementNS('http://www.w3.org/2000/svg',n);
    for(const [k,v] of Object.entries(attrs))a.setAttribute(k,v);
    if(t!=null)a.textContent=t;node.append(a);return a;
   };
   const art=svg(p,'svg',{viewBox:'0 0 460 148',class:'tc-graph',role:'img','aria-label':'Relative signals contributing to the selected lesson or reader'});
   const items=r?.id==='passages'&&r.weights?['Coverage','Rarity','Proximity','Center','Repeats','Prior'].map((name,i)=>({name,value:r.weights[i]})):
    d.next.map(x=>({name:x.title,value:x.score||1}));
   const max=Math.max(.01,...items.map(x=>Math.abs(x.value)));
   if(!items.length){p.removeChild(art);return;}
   for(const [i,x] of items.entries()){
    const y=74+(i-(items.length-1)/2)*Math.min(27,120/(items.length-1||1));
    const strength=Math.abs(x.value)/max;
    const col=x.value<0?'#f1bd80':i%2?'#8fbaff':'#71e4cf';
    const path='M 153 '+y+' C 222 '+y+' 226 74 284 74';
    svg(art,'path',{d:path,'stroke-width':1+strength*4,stroke:col,opacity:.3+.45*strength,fill:'none'});
    if(d.live&&motion)svg(art,'path',{d:path,stroke:col,'stroke-width':2,'stroke-dasharray':'3 44',class:'tc-moving',fill:'none'});
    svg(art,'circle',{cx:153,cy:y,r:2.5+strength*2.4,fill:col});
    svg(art,'text',{x:136,y:y+4,'text-anchor':'end',fill:'#c6d8ed','font-size':12},x.name.length>20?x.name.slice(0,18)+'..':x.name);
   }
   for(let i=0;i<3;i++)svg(art,'ellipse',{cx:310,cy:74,rx:37,ry:15,transform:'rotate('+i*60+' 310 74)',stroke:i===2?'#8cbafa':'#84efd8','stroke-width':1.5,fill:'none'});
   svg(art,'circle',{cx:310,cy:74,r:6,fill:'#a2fdde'});
   svg(art,'path',{d:'M346 74 H432',stroke:'#476b7b','stroke-dasharray':'3 5',fill:'none'});
   const a=stats(r);
   svg(art,'text',{x:404,y:65,fill:'#e3fff5','font-size':17,'text-anchor':'middle'},a.total?a.after+'/'+a.total:d.live?'Live':items.length);
   svg(art,'text',{x:404,y:92,fill:'#a8bfd8','font-size':11,'text-anchor':'middle'},a.total?'correct':d.live?'in practice':'choices');
  }
  function showBoard(){
   board.replaceChildren();
   const r=d.live||d.history.find(x=>x.checks.length),n=d.next[0];
   const live=d.live,t=box(board,'split');
   tag(t,live?'IN PRACTICE':r?'LATEST COMPARISON':'FIRST LESSON','eyebrow');
   const flag=tag(t,live?'Live':r?titles[r.status]:'Planned','pill');flag.dataset.kind=r?.status||'planned';
   add('h2',board,'tc-heading',r?related(r):n?.title||'Ready to learn');
   line(board,live?phases[live.stage]||live.method:r?.note||n?.method||'Choose a lesson to begin.');
   diagram(board,r);
   if(r?.weights||d.next.length)line(board,r?.weights?'Reader weights. Thicker lines have more influence. Amber reduces a score.':'Current practice priorities. Thicker lines show a higher priority.','small');
   if(live){
    const g=box(board,'load'),text=line(g,'','small');text.dataset.progress='true';
    const m=add('progress',g,'tc-score');m.setAttribute('aria-label','Current lesson progress');progress(live);
   }else if(r)bars(board,r);
   const end=box(board,'split');
   const liveUse=d.passage.active?'Excerpt reader active':d.passage.stored?'Excerpt reader in practice':'Original excerpts';
   line(end,liveUse+'  /  '+d.passage.changed+' searches changed this session','small');
   if(live)button(end,'Stop lesson',()=>call('stop'),'warn');
   else if(r)button(end,'See evidence',()=>{filter='all';pick=r.at;journal();detail.scrollIntoView({block:'nearest'});});
   else if(n)train(end,n.id);
  }
  function progress(r){
   const m=board.querySelector('progress'),t=board.querySelector('[data-progress]');
   if(m&&t){
    const label=phases[r.stage]||r.stage;
    const heading=board.querySelector('.ar-tc-copy');
    if(heading)heading.textContent=label;
    t.textContent=label+(r.total?'  '+r.done+' of '+r.total:'');
    if(r.total){m.max=r.total;m.value=Math.min(r.done,r.total);}else m.removeAttribute('value');
   }
  }
  function form(){
   const old=focus.value;
   const items=d.catalog.slice().sort((a,b)=>a.title.localeCompare(b.title));
   if(focus.dataset.ids!==items.map(c=>c.id).join()){
    focus.replaceChildren();focus.dataset.ids=items.map(c=>c.id).join();
    for(const item of items)add('option',focus,'tc-option',kind(item)+' / '+item.title).value=item.id;
    if(items.some(x=>x.id===old))focus.value=old;
    else focus.value=items.find(x=>x.id.startsWith('mentor/'))?.id||items[0]?.id||'';
   }
   const x=items.find(x=>x.id===focus.value);if(!x)return;
   method.textContent=x.method;
   example.hidden=explain.hidden=!x.id.startsWith('mentor/');
   teachActions.replaceChildren();
   if(d.muted.includes(x.id))button(teachActions,'Resume topic',()=>call('resume',x.id));
   else{
    train(teachActions,x.id,'Train now',!example.hidden&&example.value.trim());
    const pin=d.queue.includes(x.id);disable(button(teachActions,pin?'Unpin':'Make next',()=>call(pin?'unpin':'pin',x.id)),d.busy);
   }
  }
  focus.onchange=()=>{example.value='';form();};example.oninput=form;
  function next(){
   page.replaceChildren();queue.replaceChildren();
   for(const [id,label] of [['next','Up next'],['teach','Teach Aster'],['control','Controls']]){
    const b=button(page,label,()=>{tab=id;next();},'tab');b.setAttribute('aria-pressed',String(id===tab));
   }
   queue.hidden=tab==='teach';teach.hidden=tab!=='teach';
   if(tab==='teach'){form();return;}
   if(tab==='control'){
    title(queue,'What can affect my work?');
    line(queue,d.canApply?'Aster can apply lessons that passed their checks.':'Practice only. Use Adaptive in Strategy lab and Protector or Active in Defender. The Study only goal keeps interventions off.');
    line(queue,'Pausing idle study stops new automatic lessons. Learned settings stay saved. Muting removes a suggestion from the queue.','small');
    const limits=box(queue,'split');
    const label=add('label',limits,'tc-copy','Automatic model lessons per day ');
    const max=add('input',label,'tc-input');max.type='number';max.min=1;max.max=2880;max.placeholder='No limit';
    max.value=d.cap??'';max.disabled=d.busy;
    disable(button(limits,'Save limit',()=>{if(max.reportValidity())call('limit',max.value===''?null:max.valueAsNumber);}),d.busy);
    if(d.cap!=null)disable(button(limits,'Remove limit',()=>call('limit',null)),d.busy);
    const buttons=box(queue,'buttons');
    if(d.passage.stored)disable(button(buttons,'Restore original excerpts',()=>call('revert','passages')),d.busy);
    if(d.handbook.trained&&!d.handbook.retired)disable(button(buttons,'Restore original handbook',()=>call('restore-help')),d.busy);
    for(const id of d.muted){const x=box(queue,'split');tag(x,name(id),'small');button(x,'Resume',()=>call('resume',id));}
    line(queue,'Startup file: training-startup.json. The local model can nominate available lessons. It cannot change permissions or score itself.','small');
    button(queue,'View reader connections',()=>navigate(4));return;
   }
   const head=box(queue,'split');tag(head,'ASTER RECOMMENDS','eyebrow');
   if(d.modelProposals)disable(button(head,'Ask local model',()=>call('suggest')),blocked()||!d.model||!d.next.some(x=>!['passages','handbook'].includes(x.id)));
   if(d.suggestion){
    const v=box(queue,'model');tag(v,'MODEL PICK','eyebrow');title(v,name(d.suggestion.lesson));
    line(v,reasons[d.suggestion.reason],'small');
    if(d.next.some(x=>x.id===d.suggestion.lesson))train(v,d.suggestion.lesson,'Train suggestion');
   }
   for(const [i,x] of d.next.entries()){
    const card=add('details',queue,'tc-card');card.open=i===0&&!d.suggestion;
    add('summary',card,'tc-summary',(i+1)+'.  '+x.title);
    line(card,x.detail);line(card,x.method,'small');
    const buttons=box(card,'buttons');
    train(buttons,x.id);
    if(i>0)disable(button(buttons,'Make next',()=>call('pin',x.id)),d.busy);
    disable(button(buttons,'Mute',()=>call('mute',x.id)),d.busy);
   }
   if(!d.next.length)line(queue,'No lessons queued. Choose Teach Aster or resume muted topics in Controls.');
  }
  function journal(){
   log.replaceChildren();detail.replaceChildren();
   const h=box(log,'split');title(h,'Learning history');
   const f=add('select',h,'tc-filter');f.setAttribute('aria-label','Filter history');
   for(const [k,v] of [['all','All results'],['kept','Kept'],['held','Held back'],['model','Model'],['user','Your lessons'],['other','Other']])add('option',f,'tc-option',v).value=k;
   f.value=filter;f.onchange=()=>{filter=f.value;pick=null;journal();};
   const rows=d.history.filter(x=>filter==='all'||x.status===filter||(filter==='model'&&x.by==='Model')||(filter==='user'&&x.by==='You')||(filter==='other'&&!['kept','held'].includes(x.status)));
   const sel=rows.find(x=>x.at===pick)||rows[0];
   const list=box(log,'list');
   for(const r of rows){
    const b=button(list,'',()=>{pick=r.at;journal();},'entry');
    b.setAttribute('aria-pressed',String(r===sel));
    const a=box(b,'stack');tag(a,related(r),'strong');tag(a,when(r.at)+'  /  '+r.by,'small');
    const badge=tag(b,titles[r.status],'pill');badge.dataset.kind=r.status;
   }
   if(!sel){
    line(log,'No results in this view.');
    title(detail,'How a lesson earns its place');
    line(detail,'Aster chooses an opportunity, compares it with the current method and checks new examples. Open a result here to inspect the decision.');return;
   }
   const r=sel,hh=box(detail,'split');tag(hh,kind(r).toUpperCase(),'eyebrow');tag(hh,((r.duration||0)/1000).toFixed(1)+' s','small');
   title(detail,related(r));line(detail,r.trigger||r.method||r.note);
   if(r.proposal)line(detail,'Local model suggestion / '+reasons[r.proposal.reason],'small');
   if(r.rejected)line(detail,'Invalid model suggestion discarded.','small');
   if(r.path.length){
    const steps=box(detail,'path');for(const step of r.path){
     const badge=tag(steps,step.name,'stage');badge.title=(step.ms/1000).toFixed(2)+' seconds from start';
    }
   }
   for(const [i,x] of r.checks.entries()){
    tag(detail,(i?'Transfer check':'Comparison')+(x.netOnly?'':'  /  '+x.gains+' gained, '+x.losses+' lost'),'small');bars(detail,{checks:[x]});
   }
   if(r.note!==r.trigger)line(detail,r.note);
   if(r.audit?.reference){
    const ref=r.audit.reference;
    line(detail,'Wider handbook check - '+ref.before.first+' to '+ref.after.first+' of '+ref.before.total+' correct. '+ref.wins+' gained, '+ref.losses+' lost.'+(ref.lostTop4?' A result fell out of the top four.':''),'small');
   }
   if(r.audit?.coverage){
    const wide=r.audit.coverage;
    line(detail,'All topics - '+wide.before.first+' to '+wide.after.first+' of '+wide.before.total+' correct. '+wide.wins+' gained, '+wide.losses+' lost.'+(wide.lostTop4?' A result fell out of the top four.':''),'small');
   }
   if(r.path.length){
    const path=add('details',detail,'tc-card');add('summary',path,'tc-summary','What happened, step by step');
    for(const x of r.path)line(path,'+'+(x.ms/1000).toFixed(2)+' s   /   '+(phases[x.name]||x.name),'small');
    if(r.training)line(path,'Practice examples used: '+r.training,'small');
   }
   if(r.samples?.length){
    const examples=add('details',detail,'tc-card');add('summary',examples,'tc-summary','See example searches');
    for(const x of r.samples){
     title(examples,(x.gain?'Found':'Lost')+' / '+x.topic);
     line(examples,'Search terms: '+x.query,'small');
     line(examples,'Needed characters '+(x.target-50)+' to '+(x.target+49)+'. Original window '+x.before+' to '+(x.before+519)+'. Trial window '+x.after+' to '+(x.after+519)+'.','small');
    }
   }
   if(r.questions){
    const card=add('details',detail,'tc-card');add('summary',card,'tc-summary','See the model’s six questions');
    for(const [group,questions] of Object.entries(r.questions)){title(card,group==='check'?'Independent check':'Practice');questions.forEach((q,i)=>{
     line(card,q,'small');const pick=group==='check'&&r.audit?.first?.[i];
     if(pick)line(card,'Before - '+pick.before+' / Tested - '+pick.after,'small');
    });}
   }
   const more=add('details',detail,'tc-card');add('summary',more,'tc-summary','Method and JSON record');
   line(more,r.method||'Manual change.');add('pre',more,'tc-json',JSON.stringify(r,null,2));
  }
  function render(){
   if(!open||!d)return;
   if(guided){guide.show(d,pending,motion);return;}
   const p=d.schedule;
   status.replaceChildren();actions.replaceChildren();
   const t=box(status,'split');
   const reason=d.playground?root.PipFieldUI?.blockReason(d):d.error;
   tag(t,reason?'Training paused':d.live?'Training now':d.automatic?'Idle learning on':'Idle learning off','strong');
   tag(t,reason||d.status,'small');
   line(status,d.spent+(d.cap==null?' automatic model lessons in 24h. No daily limit. ':' of '+d.cap+' automatic model lessons used in 24h. ')+(d.canApply?'Active learning':'Practice only')+' / '+p.quietSeconds+'s idle interval.','small');
   if(d.error)message(d.error);
   if(d.playground&&d.discovery?.cycle){
    const f=d.discovery;
    const b=button(actions,f.cycle.enabled?'Pause training':f.enabled?'Train continuously':'Resume and train continuously',()=>call('field-cycle',!f.cycle.enabled),'primary');
    b.disabled=!f.cycle.enabled&&!!(reason||pending);
    b.title=reason||root.PipFieldUI.message(f.cycle,f);
    if(f.designer){
     const note=line(status,'','small'),activity=line(status,'','small');
     note.id='pip-design-advanced';
     root.PipFieldUI.designButton(actions,{button,call},note,activity)(d);
    }
   }
   button(actions,d.stopped?'Resume idle study':d.automatic?'Pause idle study':'Enable idle study',()=>call('auto',d.stopped||!d.automatic));
   button(actions,'Live map',()=>navigate(4));
   if(d.live)button(actions,'Stop',()=>call('stop'),'warn');
   showBoard();next();journal();
  }
  return {
   show(m,simple=guided){motion=m;open=true;guided=!!(simple&&guide);shell.hidden=guided;
    if(guided)guide.show(d,pending,motion);else{guide?.hide(false);if(d)render();}refresh();
   },
   hide(reset=false){open=false;shell.hidden=true;clearTimeout(timer);guide?.hide(reset);if(reset)example.value='';},
   receive({type,value}){
    if(!open)return;
    if(type==='center-progress'&&d?.live?.at===value.at){
     Object.assign(d.live,value);
     if(value.practice&&!d.live.questions){
      d.live.questions={practice:value.practice};
      if(guided)guide.show(d,pending,motion);
     }
     if(guided)guide.progress(value);else progress(value);
     return;
    }
    if(type==='center-changed'){clearTimeout(timer);refresh();return;}
    if(['education','center-progress','task-running','genesis-idle'].includes(type)){
     clearTimeout(timer);timer=setTimeout(refresh,90);
    }
   }
  };
 }
 root.AsterTraining={mount};
})(globalThis);
