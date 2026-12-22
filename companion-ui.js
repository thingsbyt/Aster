'use strict';
window.defenderCompanion=(()=>{
 const $=id=>document.getElementById('cp-'+id),api=window.fieldwork;
 const el=(tag,v)=>{const e=document.createElement(tag);e.textContent=v;return e;};
 let rehearsing=false;
 let data,question='now',working=false,active='',serial=0,inspections=0,confirmTimer,talking=false,chat=[],generation=0;
 const animate=window.defenderArt($('art'));
 const messages={
  start:['Started','I am watching for the first concrete step.'],
  skill:['Skill loaded','A skill was loaded. Ask which one in chat without interrupting the work.'],
  read:['Read','I saw a source or workspace read. A successful read alone cannot establish the answer.'],
  act:['Action','The last tool returned. I am waiting for evidence of the result.'],
  look:['Looked','The current view was captured. A screenshot alone cannot prove that the controls work.'],
  pass:['Checked','A tool result passed a check. I still need the final outcome.'],
  edit:['Built','A draft changed. Earlier tests may be out of date.'],
  test:['Tested','The preview tools ran. I am watching for errors and interaction results.'],
  miss:['Missed','An action failed. I will keep that distinct from a verified result.'],
  aside:['Answered','That was a side question. I kept the original assignment open.'],
  wall:['Human check','A verification barrier interrupted the work. Allowing a frame and passing the check are separate steps.'],
  partial:['Incomplete','An objective is still open. I did not count this as a verified finish.'],
  seats:['Seat evidence','The show may exist, but I cannot confirm a matching group and price.'],
  build:['Build next','I caught an early ending before a working build. I asked for a concrete first draft.'],
  verify:['Test next','The build still needs evidence. I requested a check of the latest revision.'],
  resume:['Continue','The model stopped to ask about work already requested. I kept that goal open.'],
  done:['Verified','The recorded checks passed. That covers observable behavior, not artistic quality.'],
  unknown:['Unscored','There was no clean verdict to learn from. I left this out of the comparison.'],
  failed:['Check missed','An independent check did not pass. This is a candidate for another experiment.'],
  stop:['Held','Work stopped or needed approval. I left that decision with you.'],
  idle:['Ready','I will show what I observe here. Ask which skill is active while Aster works.'],
  practice:['Practicing','I am testing two approaches on the same fictional problem. Your real work is untouched.']
 };
 const tests={seats:['Will filtering first find better seats?','Check adjacency and fees against a fictional venue.'],source:['Will an early citation prevent a stale answer?','Tell the current record from an archived one.'],math:['Does checking units first help?','Compare a calculation against an independent worksheet.']};
 const labels={seats:'Seats',source:'Sources',math:'Math',build:'Start building',verify:'Verify the revision',resume:'Resume the goal'};
 const tag=code=>messages[code]?.[0]||'';
 const say=(s)=>{$('reply').hidden=!s;$('reply').textContent=s;};
 function narrative(x,code){
  const b=x.counts,q=x.question;
  if(x.error)return 'I could not save or load my journal. Treat these observations as temporary.';
  if(rehearsing)return 'I am checking whether this model can continue a small build after a side question. The draft stays in memory.';
  if(question==='why')return (x.focus!=='auto'?'You chose this focus. ':q.weak?'A recent gap made this worth revisiting. ':'I prioritize untested questions and recent misses. ')+
    (q.n?'On this topic the original passed '+q.base+' of '+q.n+' and the hint passed '+q.hint+' of '+q.n+'.':'I have no practice results for this topic yet.');
  if(question==='learn'){
   const pref=x.studies.find(v=>v.lean!==null);
   return pref?'For “'+labels[pref.phase]+'” I now favor the '+(pref.lean?'evidence first':'direct')+' reminder. I still test the other one.':
     b.rescues?'I caught '+b.rescues+' early endings. '+b.recovered+' later passed independent checks. I need stronger evidence to favor a reminder.':
     b.runs?'I have '+b.verified+' checked finishes across '+b.runs+' runs. There is no evidence yet to change the recovery strategy.':'I have no verified recovery trials here yet. I will compare only work that has a clear outcome.';
  }
  if(code==='partial'&&x.path.includes('seats'))return messages.seats[1];
  if(code==='done'&&x.path.some(c=>['build','verify','resume'].includes(c)))return 'I caught an early ending. The run continued and passed the recorded checks.';
  return messages[code]?.[1]||messages.idle[1];
 }
 function row(text){$('history').append(el('p',text));}
 function paint(x){
  if(!x?.counts)return;
  data=x;
  const b=x.counts,q=x.question,code=working?'practice':x.path.at(-1)||'idle';
  $('label').textContent=x.name;
  $('label').parentElement.dataset.cpState=code;
  if(active!=='defender')return;
  $('name').textContent=x.name;
  $('caption').textContent=(x.mode||'observe').toUpperCase()+'  /  '+(x.learning?'LEARNING':'JOURNAL PAUSED');
  $('state').textContent=(x.live||working?'LIVE  /  ':x.path.length?'LAST  /  ':'')+tag(code);
  animate(code,x.live||working);
  $('line').textContent=narrative(x,code);
  $('topic').textContent=tests[q.topic][0];
  $('explain').textContent=tests[q.topic][1]+' '+(!x.learning?'Resume Adaptive learning to log a pair.':!x.connected?'Connect a model with tool support.':'Two runs on your local model.');
  $('try').hidden=working;$('stop').hidden=!working;
  $('try').disabled=!x.connected||x.busy||!x.learning||working||talking;
  $('lesson').disabled=!x.connected||x.busy||working||talking;
  const chatReady=x.canTalk??x.connected;
  $('send').disabled=!chatReady||x.busy&&!talking||working;
  $('question').disabled=!chatReady||x.busy||working||talking;
  $('question').placeholder=!chatReady?'Connect a local model to ask a question':x.busy&&!talking?'Ask after the current task, or use the questions above':'Ask about a decision or suggest an experiment';
  $('path').replaceChildren();
  if(!x.path.length)$('path').append(el('span','No observations yet for this model.'));
  for(const c of x.path.slice(-6)){const e=el('span',tag(c));e.title=messages[c]?.[1];$('path').append(e);}
  if(!$('tune').open){$('nick').value=x.name;$('focus').value=x.focus;}
  $('history').replaceChildren();
  row(b.runs+' runs / '+b.verified+' verified / '+b.incomplete+' incomplete / '+b.unknown+' unscored / '+b.stops+' held');
  row(b.questions+' side questions / '+b.wall+' human checks / '+b.recovered+' verified after intervention');
  for(const j of x.journal)row(j.path.map(tag).join('  >  '));
  row('Recovery reminders / direct vs evidence first');
  for(const study of x.studies)row(labels[study.phase]+'    '+study.scores.map(s=>s.wins+'/'+s.n).join('  vs  ')+(study.lean===null?'  ·  observing':'  ·  favor '+(study.lean?'evidence':'direct')));
  row('Practice / original vs hint, separate from real work');
  for(const result of x.practice)row(labels[result.topic]+'    '+result.base+'/'+result.n+'  vs  '+result.hint+'/'+result.n);
 }
 async function refresh(){
  const seq=++serial;
  try{const x=await api.companion();if(seq===serial)paint(x);}catch(e){if(active==='defender')say(e.message);}
 }
 $('questions').onclick=e=>{
  if(!e.target.dataset.question||!data)return;
  question=e.target.dataset.question;
  for(const b of $('questions').children)b.setAttribute('aria-pressed',String(b===e.target));paint(data);
 };
 $('form').onsubmit=async e=>{e.preventDefault();try{
   const x=await api.companion('set',{name:$('nick').value.trim(),focus:$('focus').value});
   $('tune').open=false;paint(x);say(x.error?'Could not save this setting.':'Name and practice focus saved on this computer.');
 }catch(e){say(e.message);}};
 $('clear').onclick=async()=>{
  if(!confirmTimer){
   $('clear').textContent='Confirm clearing all model journals';
   confirmTimer=setTimeout(resetClear,4500);return;
  }
  resetClear();try{
    const state=await api.companion('forget');paint(state);
    generation++;chat=[];$('exchange').replaceChildren();$('question').value='';
    say(state.error?'The journal could not be cleared on disk.':'Journals cleared. Your preferences remain.');
   }catch(e){say(e.message);}
 };
 function resetClear(){clearTimeout(confirmTimer);confirmTimer=0;$('clear').textContent='Clear journal';}
 $('chat').onsubmit=async e=>{
   e.preventDefault();const prompt=$('question').value.trim();
   if(!prompt||talking||working||data?.busy)return;
   const session=generation;
   talking=true;$('question').disabled=true;$('send').hidden=true;
   $('chat-stop').hidden=false;$('try').disabled=true;
   const line=el('p','Checking my journal with the local model...');
   $('exchange').append(el('p',prompt),line);
   while($('exchange').children.length>6)$('exchange').firstChild.remove();$('question').value='';
   try{
     const answer=await api.companion('discuss',[...chat.slice(-4),prompt]);
     if(session!==generation)return;
     chat=[...chat.slice(-4),prompt,answer];line.textContent=answer;
     while($('exchange').children.length>6)$('exchange').firstChild.remove();
   }catch(e){if(session===generation)line.textContent='No reply. '+e.message;}
   finally{
     talking=false;$('send').hidden=false;$('chat-stop').hidden=true;await refresh();
     if(session===generation){$('exchange').scrollTop=$('exchange').scrollHeight;$('question').focus();}
   }
 };
 $('chat-stop').onclick=()=>api.stopBenchmark().catch(e=>say(e.message));
 $('lesson').onclick=async()=>{
   if(!data||working||$('lesson').disabled)return;
   rehearsing=working=true;say('Starting the interruption test.');paint(data);
   try{
    const r=await api.companion('rehearse');
    const result=r.passed?'Passed. The model wrote the requested button after the answer.':
       r.timeout?'Reached the two-minute limit.':r.blocked?'An out-of-scope or invalid action was rejected.':
       !r.loaded?'The model did not load the practice skill.':!r.answered?'The skill question was not answered.':'No matching button came after the answer.';
    say(result+' '+r.attempts+' requests / '+r.interventions+' recovery reminders / '+(r.ms/1000).toFixed(1)+'s. No HTML ran or was saved.');
   }catch(e){say('No test result. '+e.message);}
   finally{rehearsing=working=false;await refresh();}
 };
 $('try').onclick=async()=>{
   if(!data||working||$('try').disabled)return;
   working=true;say('Starting the comparison.');paint(data);
   try{
    const r=await api.companion('practice');
    say(labels[r.topic]+' / Original '+(r.base?'passed':'missed')+' · Hint '+(r.hint?'passed':'missed')+' · '+(r.ms/1000).toFixed(1)+'s · Seed '+r.seed+'. '+(r.base===r.hint?'No difference in this pair.':'One pair is too early to choose a winner.'));
   }catch(e){say('Practice was not scored. '+e.message);}
   finally{working=false;await refresh();}
 };
 $('stop').onclick=()=>api.stopBenchmark().catch(e=>say(e.message));
 $('inspect').onclick=async()=>{
  const id=++inspections,box=$('site-info');box.textContent='Checking current tab...';
  try{
    const d=await api.inspectSite();if(id!==inspections||active!=='privacy')return;
    box.replaceChildren(el('h4',d.host+' / '+d.count+' matching cookies'));
    if(d.hints)box.append(el('p',d.hints+' detailed device headers removed on this host this session.'));
    if(d.payments?.length){
     const detail=el('details','');
     detail.append(el('summary','Payment troubleshooting / '+d.payments.map(x=>x.provider).join(', ')));
     for(const x of d.payments)detail.append(el('p',x.provider+' / Requests blocked '+x.blocked+' / Cookie headers filtered '+x.cookies+' on this host this session.'));
     detail.append(el('p','These counts cannot prove why checkout failed. A frame exception leaves cookie isolation on. If the panel stays blank, visit the merchant in a supported browser. Confirm the merchant and amount yourself.'));
     box.append(detail);
    }
    const table=el('div','');
    for(const item of d.cookies)table.append(el('p',item.name+'  ·  '+item.domain+'  ·  '+item.lifetime+(item.secure?'  ·  Secure':'')+(item.httpOnly?'  ·  HttpOnly':'')));
    const details=el('details','');details.append(el('summary','Cookie metadata (up to 120 names)'),table);box.append(details);
    box.append(el('h4','Blocked requests and filtered headers this session'));
    for(const item of d.rows)box.append(el('p',item.dest+' · '+item.reason+' · '+item.count+' blocked'));
    for(const item of d.filtered)box.append(el('p',item.dest+' · '+item.reads+' outgoing headers and '+item.writes+' incoming cookies filtered'));
    if(!d.rows.length&&!d.filtered.length&&!d.hints)box.append(el('p','No filtered traffic recorded for this host in the session log.'));
    box.append(el('p','Third-party cookie isolation is '+(d.isolate?'on.':'off.')+' A filtered request cannot establish why a site paused the session.'));
  }catch(e){if(id===inspections)box.textContent=e.message;}
 };
 api.onEvent(({type,value})=>{
  if(type==='companion'){serial++;paint(value);}
  if(type==='companion-rehearsal'&&rehearsing){
    const text={start:'Requesting a small build',skill:'Skill loaded',aside:'Skill question answered',build:'Early ending caught',edit:'Button received'};
    if(text[value]){animate(value,true);say(text[value]+'.');$('state').textContent='TEST / '+tag(value);}
  }
  if(type==='companion-progress')say('Practice '+(value.done+1)+' of '+value.total+' / '+(value.arm==='baseline'?'Original approach':'With a hint'));
  if(type==='task-running'&&!value)setTimeout(refresh,100);
 });
 refresh();
 return {open(which){active=which;resetClear();if(which!=='defender'){
   generation++;chat=[];$('exchange').replaceChildren();$('question').value='';
   if(talking)api.stopBenchmark().catch(()=>{});
  }inspections++;$('site-info').replaceChildren();if(which==='defender')refresh();}};
})();
