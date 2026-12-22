'use strict';
(()=>{
 const launcher=document.getElementById('pip-studio-open');
 if(!launcher)return;
 const node=(tag,cls='',text='')=>{
  const n=document.createElement(tag);n.className=cls;n.textContent=text;return n;
 };
 const dialog=node('dialog');dialog.id='pip-studio';dialog.setAttribute('aria-labelledby','ps-heading');
 // Static layout only. Every task, tool, decision and skill is written as text.
 dialog.innerHTML='<header><h1 id="ps-heading">Pip Studio</h1><nav aria-label="Studio views">'+
 '<button data-view="work">Work</button><button data-view="learn">Learning</button><button data-view="tools">Tools</button></nav>'+
 '<span id="ps-connection"></span><button id="ps-close" aria-label="Close Pip Studio">Close</button></header>'+
 '<div id="ps-alert" role="alert" hidden></div><div id="ps-scroll">'+
 '<section id="ps-work"><div id="ps-create"><div class="ps-intro"><div class="ps-label" id="ps-context">CURRENT CHAT</div>'+
 '<h2>What should Aster finish?</h2><div id="ps-constellation" aria-hidden="true"></div></div>'+
 '<div id="ps-box"><textarea id="ps-prompt" rows="2" maxlength="50000" aria-label="Task for Aster" placeholder="Describe the result you want and how to check it."></textarea>'+
 '<div class="ps-row"><button id="ps-pin" aria-expanded="false" aria-controls="ps-picker">Choose skills</button><span id="ps-hint"></span>'+
 '<button id="ps-go" class="ps-primary" disabled>Start task</button></div></div><div id="ps-picker" hidden></div></div>'+
 '<div id="ps-board"><div id="ps-rail"><div class="ps-row"><h3>Tasks</h3><button id="ps-filter" aria-pressed="false">Unfinished</button></div>'+
 '<div id="ps-items"></div></div><section id="ps-detail" aria-label="Task detail"></section></div></section>'+
 '<section id="ps-learn" hidden></section><section id="ps-tools" hidden></section></div>';
 document.body.append(dialog);
 const $=id=>dialog.querySelector('#ps-'+id),host=()=>window.asterWorkHost;
 let value=null,view='work',active=null,onlyOpen=false,busy=false,timer,update,epoch=0,previous='',owner=null;
 const drafts=new Map(),pins=new Set();
 function notify(s=''){$('alert').hidden=!s;$('alert').textContent=s}
 const btn=(label,fn,cls='')=>{
  const b=node('button',cls,label);b.type='button';b.onclick=fn;return b;
 };
 const tools=[
  ['team','Team','Give specialists different assignments in the same run.'],
  ['skills','Saved skills','Review the instructions Aster can draw on.'],
  ['artifacts','Files & drafts','Inspect what the active chat has produced.'],
  ['training','Training','Study, practice and inspect lessons.'],
  ['habitat','Habitat','Explore Pip and adjust her activity.'],
  ['arcade','Arcade','Test decisions inside playable environments.'],
  ['models','Models','Connect a local model and check capacity.'],
  ['guide','Guide','Find controls and offline instructions.'],
  ['chat','Chat','Return to the conversation and its full log.']
 ];
 function close(){
  clearInterval(timer);clearTimeout(update);epoch++;
  if(dialog.open)dialog.close();host()?.panel(false);
 }
 async function leave(fn){
  if(busy)return;
  busy=true;close();
  try{await fn()}
  catch(err){
   await open();
   notify(err?.message||'Check the active task and try again.');
  }finally{busy=false}
 }
 const tool=(id,label,cls)=>btn(label,()=>leave(()=>host().open(id)),cls);
 function toolsView(){
  const cards=node('div','ps-grid');
  for(const [id,title,info] of tools){
   const card=tool(id,'','ps-card');card.dataset.tool=id;
   card.append(node('strong','',title),node('span','',info));cards.append(card);
  }
  $('tools').replaceChildren(node('div','ps-label','WORKSPACE'),node('h2','','Tools for this chat'),cards);
 }
 function show(page){
  view=page;
  for(const b of dialog.querySelectorAll('button[data-view]')){
   $(b.dataset.view).hidden=b.dataset.view!==page;b.setAttribute('aria-pressed',b.dataset.view===page);
  }
  $('scroll').scrollTop=0;
 }
 for(const b of dialog.querySelectorAll('button[data-view]'))b.onclick=()=>show(b.dataset.view);
 // One spoke per available workflow, brighter when selected. The three rings
 // show the fraction of recorded runs finished, checked and recovered.
 function constellation(m){
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 230 130');
  function add(tag,attrs){
   const el=document.createElementNS(svg.namespaceURI,tag);
   for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v);
   svg.append(el);
  }
  const skills=value.skills.slice(0,64);
  const n=skills.length;
  for(let i=0;i<n;i++){
   const angle=2*Math.PI*i/n-1.1,cos=Math.cos(angle),sin=Math.sin(angle),r=68+(i%4)*7;
   const x=122+r*cos,y=67+r*sin,selected=pins.has(skills[i].id);
   const color=selected?'#ffd695':'#65d8bf';
   add('path',{d:'M122 67Q'+(122+cos*46-sin*42)+' '+(67+sin*46+cos*42)+' '+x+' '+y,fill:'none',stroke:color,opacity:selected?1:0.27});
   add('circle',{cx:x,cy:y,r:selected?4:1.8,fill:color});
  }
  for(const [i,v] of [m.completed,m.verified,m.recovered].entries()){
   const opt={cx:122,cy:67,r:32+10*i,fill:'none',stroke:'#274143','stroke-width':1.3,pathLength:100};
   add('circle',opt);
   const fraction=m.runs?100*v/m.runs:0;
   if(fraction)add('circle',{...opt,stroke:['#5db9b1','#aaf1d8','#eec080'][i],'stroke-width':2.2,'stroke-dasharray':fraction+' 100',transform:'rotate(-90 122 67)'});
  }
  add('circle',{cx:122,cy:67,r:5,fill:'#aff7e1'});
  $('constellation').replaceChildren(svg);
 }
 function setOwner(id){
  if(owner===id)return;
  if(owner)drafts.set(owner,[$('prompt').value,[...pins]]);
  owner=id;const [text,ids]=drafts.get(id)||['',[]];
  $('prompt').value=text;pins.clear();ids.forEach(x=>pins.add(x));
  $('picker').hidden=true;$('pin').setAttribute('aria-expanded','false');
 }
 function composer(){
  if(!value)return;
  const s=host().state(),m=value.learning,ready=s.connected&&!s.busy&&!value.running&&!s.draft.trim()&&!s.attached&&s.chatId===value.chatId;
  $('context').textContent='CURRENT CHAT  /  '+(s.connected?(value.slots?value.slots+' MODEL SLOT'+(value.slots===1?'':'S'):'SLOTS UNKNOWN'):'OFFLINE');
  $('connection').textContent=s.connected?'Local model':'Disconnected';
  $('connection').className=s.connected?'ps-mint':'ps-gold';
  $('pin').textContent=pins.size?'Skills ('+pins.size+'/3)':'Choose skills';
  $('pin').disabled=!value.toolMode;
  $('go').disabled=s.connected&&(!ready||!$('prompt').value.trim()||!value.toolMode&&!!pins.size);
  $('go').textContent=!s.connected?'Connect model':s.running||value.running?'In progress':'Start task';
  $('hint').textContent=s.busy||value.running?'Follow the active task below.':s.attached||s.draft.trim()?'Finish the draft in chat first.':
    !value.toolMode?'Skill routing needs Unit tools.':pins.size?'Pinned to this request':m.active?'Auto-match is on':'Select skills manually';
 }
 function picker(){
  const wrap=$('picker');wrap.replaceChildren();
  const bar=node('div','ps-row');bar.append(node('span','','Choose up to three for this task.'),tool('skills','Manage skills'));wrap.append(bar);
  if(!value.skills.length)wrap.append(node('p','','No approved skills available.'));
  for(const skill of value.skills){
   const b=btn(skill.name,()=>{
    if(pins.has(skill.id))pins.delete(skill.id);else if(pins.size<3)pins.add(skill.id);
    picker();composer();constellation(value.learning);
    [...wrap.querySelectorAll('.ps-skill')].find(e=>e.dataset.key===skill.id)?.focus({preventScroll:true});
   },'ps-skill');
   b.dataset.key=skill.id;b.title=skill.description||skill.name;b.setAttribute('aria-pressed',pins.has(skill.id));
   b.disabled=pins.size>=3&&!pins.has(skill.id);wrap.append(b);
  }
 }
 const statuses={running:'In progress',completed:'Answered',incomplete:'Incomplete',stopped:'Stopped',interrupted:'Interrupted',failed:'Failed'};
 const reasonText={
  manual:'A person needs to complete a check.',payment:'A payment step needs your review.',approval:'Waiting for approval.',permission:'A required permission was unavailable.',
  cancelled:'An action was cancelled.',privacy:'A privacy check stopped the action.',blocked:'A required step was blocked.',
  error:'A tool or request failed. Inspect the last action in chat.',timeout:'A request timed out.',limit:'The run reached its limit.',
  missing:'A required result is missing.',stalled:'Further attempts stopped making progress.',unverified:'The requested result has not been confirmed.',
  unavailable:'A required resource was unavailable.',stopped:'Work stopped before completion.'
 };
 const receiptNotes={delivery:'The latest required revision still needs a confirmed save.',plan:'The plan has unfinished steps.',planning:'Repeated planning made no progress.',output:'The response reached its output limit.',budget:'The task reached its step limit.',loop:'The same action kept failing.',empty:'The model returned no usable answer.',preview:'The latest preview has unresolved errors.',page_read:'Trying a second reader on the same tab.',draft_read:'Checking the current draft directly.',preview_check:'Inspecting the active preview.',visual:'Checking the visible page.'};
 const outcome=t=>t.verified?'Verified':statuses[t.status]||'Check chat';
 const tone=t=>t.verified||t.status==='running'?'ps-mint':t.status==='completed'?'':'ps-gold';
 function metrics(rows){
  const list=node('div','ps-metrics');
  for(const [amount,label] of rows){
   const box=node('div');box.append(node('b','',String(amount??0)),node('small','',label));list.append(box);
  }
  return list;
 }
 function tasks(){
  const all=value.tasks,list=all.filter(t=>!onlyOpen||t.status!=='completed');
  $('filter').textContent='Unfinished ('+all.filter(t=>t.status!=='completed').length+')';
  $('filter').setAttribute('aria-pressed',onlyOpen);
  const selected=list.find(t=>t.id===active)||list.find(t=>t.id===value.chatId)||list[0];
  active=selected?.id||null;
  const rail=$('items'),detail=$('detail'),top=rail.scrollTop;
  rail.replaceChildren();detail.replaceChildren();
  if(!selected){
   rail.append(node('p','',onlyOpen?'No unfinished tasks.':'Your latest task in each chat will appear here.'));
   detail.append(node('div','ps-label','WORKSPACE'),node('h3','',onlyOpen?'Nothing waiting for review':'Get started'),
    node('p','','Give Aster a task above, or split a larger job between specialists.'),
    tool('team','Open Team'),tool('skills','Browse skills'));return;
  }
  for(const t of list){
   const b=btn('',()=>{active=t.id;tasks()},'ps-task');
   b.setAttribute('aria-pressed',t.id===active);b.dataset.task=t.id;
   b.append(node('strong','',t.title),node('small',tone(t),outcome(t)+(t.id===value.chatId?'  /  Current chat':'')));
   rail.append(b);
  }
  rail.scrollTop=top;
  const t=selected,row=node('div','ps-row');
  row.append(node('div','ps-label '+tone(t),outcome(t).toUpperCase()),node('small','',t.updated?new Date(t.updated).toLocaleString([], {dateStyle:'medium',timeStyle:'short'}):''));
  detail.append(row,node('h3','ps-goal',t.goal),
   metrics([[t.actions,'Actions'],[t.passed+'/'+t.checks,'Checks passed'],[t.errors,'Errors'],[t.recoveries,'Retries']]));
  let note=t.status==='interrupted'?'Aster lost the active run. Check the last saved state.':
   t.status==='running'?t.recoveries?'Pip tried an alternate check.':'Work is underway.':
   t.verified?'Aster recorded a successful check. Review the result in chat.':
   t.status==='completed'?'Answer returned without an independent completion check.':reasonText[t.reason]||'No completion receipt. Check the last message in this chat.';
  if(t.status==='running'&&t.recoveries&&receiptNotes[t.code])note=receiptNotes[t.code];
  if(t.status==='incomplete'&&['missing','stalled','limit','unverified'].includes(t.reason)&&['delivery','plan','planning','output','budget','loop','empty','preview'].includes(t.code))note=receiptNotes[t.code];
  if(t.advised)note+=' Pip supplied advice from similar runs.';
  if(t.skills)note+=' '+t.skills+' skill'+(t.skills===1?'':'s')+' supplied.';
  if(t.reviews)note+=' '+t.reviews+' completion review'+(t.reviews===1?'':'s')+'.';
  detail.append(node('p','ps-note',note));
  for(const step of t.plan){
   const item=node('div','ps-step');item.append(node('small',step.status==='done'?'ps-mint':'ps-gold',step.status.replaceAll('_',' ')),node('strong','',step.title),node('span','',step.check));detail.append(item);
  }
  if(t.recent.length){
   const stream=node('div','ps-stream');
   for(const a of t.recent){const chip=node('span',a.ok?'':'ps-gold',(a.ok?'':'Failed - ')+a.name.replaceAll('_',' '));stream.append(chip)}
   detail.append(stream);
  }
  const rec=[t.draft,t.files?t.files+' files':'',t.sources?t.sources+' sources':''].filter(Boolean);
  if(rec.length)detail.append(node('p','', 'In this chat  /  '+rec.join('  /  ')));
  const actions=node('div','ps-actions');
  const navigate=btn('Open chat',()=>leave(()=>host().select(t.id)));
  navigate.disabled=value.running&&t.id!==value.chatId;
  actions.append(navigate);
  if(t.id===value.chatId&&(t.draft||t.files))actions.append(tool('artifacts','View files'));
  if(!['running','completed'].includes(t.status)&&(t.build||t.canQuote)){
   const resume=btn('Review & resume',()=>leave(()=>host().resume(t.id)),'ps-primary');resume.disabled=value.running;actions.append(resume);
  }
  detail.append(actions);
 }
 function learning(){
  const area=$('learn'),m=value.learning,team=value.team;
  area.replaceChildren(node('div','ps-label',m.active?'ADAPTIVE':m.enabled?'OBSERVE ONLY':'LEARNING OFF'),
   node('h2','','What has Pip learned?'),
   metrics([[m.runs,'Recorded runs'],[m.verified,'Verified'],[m.recovered,'Verified after retry'],[m.errors,'Tool errors']]));
  if(m.degraded||m.corrupt||m.persistent===false)area.append(node('p','ps-gold','Learning storage needs attention. New results may only last this session.'));
  area.append(node('p','ps-note',!m.enabled?'Outcome recording is off. Check Adaptive mode in Strategy lab and Pip settings in Habitat.':
   !m.active?'Pip is recording outcomes. Automatic advice is off.':m.advice||'No repeated issue in the latest group of comparable runs.'));
  const grid=node('div','ps-columns');
  for(const [title,data] of [['By task',m.byFamily],['By model slots',m.bySlots],['By recovery method',m.byStrategy]]){
   const box=node('section');box.append(node('h3','',title),node('small','','Verified / recorded'));
   for(const [key,n] of Object.entries(data||{})){
    const bar=node('div','ps-row');bar.append(node('span','',key==='0'?'Unknown':key),node('b','',n.verified+' / '+n.runs));
    const meter=node('progress');meter.max=n.runs||1;meter.value=n.verified;meter.setAttribute('aria-label',title+' '+key);box.append(bar,meter);
   }
   if(!Object.keys(data||{}).length)box.append(node('p','','No observations yet.'));
   grid.append(box);
  }
  area.append(grid);
  if(team?.runs)area.append(node('p','','Team history  /  '+team.verified+' of '+team.runs+' verified, '+team.repairs+' repairs. Team runs may also appear above.'));
  const decisions=value.decisions||host().state().decisions;
  if(decisions.length){
   area.append(node('h3','','Recent decisions in this chat'));
   for(const d of decisions)area.append(node('p','',d.label+'  /  '+d.end));
  }
  area.append(node('p','','Up to '+(m.window||384)+' eligible runs, stored locally as categories and counts. A successful check does not certify every requirement. These totals cannot establish that Pip caused an improvement.'),
   tool('lab','Strategy lab'),tool('habitat','Habitat'),tool('training','Training'),tool('skills','Saved skills'));
 }
 async function refresh(){
  if(!dialog.open)return;
  const iteration=++epoch;
  try{
   const result=await window.fieldwork.pipStudio();
   if(!dialog.open||iteration!==epoch)return;
   if(!result?.learning||!result.tasks)throw Error();
   value=result;setOwner(value.chatId);
   const key=JSON.stringify([result,host().state().decisions]);
   if(previous!==key){
    previous=key;
    for(const id of pins)if(!value.skills.some(s=>s.id===id))pins.delete(id);
    tasks();learning();picker();constellation(value.learning);
   }
   composer();
  }catch{
   if(dialog.open&&iteration===epoch){$('go').disabled=true;notify('Could not read local task state. Close Studio and try again.')}
  }
 }
 function sync(){if(dialog.open){clearTimeout(update);update=setTimeout(refresh,130)}}
 async function open(){
  if(dialog.open)return;
  notify();previous='';onlyOpen=false;active=null;
  show('work');dialog.showModal();host().panel(true);
  await refresh();if(dialog.open){timer=setInterval(()=>{if(value?.running||host().state().busy)refresh()},1800)}
 }
 $('filter').onclick=()=>{onlyOpen=!onlyOpen;tasks()};
 $('pin').onclick=()=>{$('picker').hidden=!$('picker').hidden;$('pin').setAttribute('aria-expanded',!$('picker').hidden)};
 $('prompt').oninput=composer;
 $('prompt').onkeydown=e=>{if((e.ctrlKey||e.metaKey)&&e.key==='Enter'){e.preventDefault();$('go').click()}};
 $('go').onclick=()=>{
  if(!host().state().connected)return leave(()=>host().open('models'));
  if(owner!==host().state().chatId){notify('The active chat changed. Check the task before sending.');refresh();return}
  const text=$('prompt').value.trim(),ids=[...pins];
  leave(async()=>{await host().submit(text,ids);$('prompt').value='';pins.clear();drafts.delete(owner)});
 };
 $('close').onclick=close;
 dialog.addEventListener('cancel',e=>{e.preventDefault();close()});
 dialog.addEventListener('keydown',e=>{if(e.key!=='Escape')e.stopPropagation()});
 launcher.onclick=open;
 toolsView();
 window.asterStudio={open,sync,close:()=>{if(dialog.open)close()}};
})();
