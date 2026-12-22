'use strict';
(()=>{
 const api=window.fieldwork;
 if(!api||!document.getElementById('composer'))return;
 const by=id=>document.getElementById(id);
 const host=document.createElement('div');host.id='desk-host';
 const ui=host.attachShadow({mode:'open'}),$=id=>ui.getElementById(id);
const icons={
 arena:'M12 2 Q13 11 22 12 Q13 13 12 22 Q11 13 2 12 Q11 11 12 2Z',
 menu:'M4 4h16v16H4zM10 4v16',settings:'M2 7h4m4 0h12M2 17h11m4 0h5M10 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0M17 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
 attach:'M8 12l7-7a4 4 0 0 1 6 6L11 21a6 6 0 0 1-8-8L14 2M7 15l9-9M7 15a2 2 0 0 0 3 3l8-8',
 send:'M12 20V4M5 11l7-7 7 7',model:'M6 9l6 6 6-6',
 rss:'M5 5a14 14 0 0 1 14 14M5 11a8 8 0 0 1 8 8M6 17a1 1 0 1 0 .01 0',
 search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6',
 map:'M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3zM9 3v15M15 6v15',
 check:'M12 2l8 3v6q0 7-8 11Q4 18 4 11V5zM8 12l3 3 5-6',
 pause:'M8 5v14m8-14v14',play:'M7 4l12 8-12 8z',next:'M9 5l7 7-7 7'
}
const ico=k=>'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+icons[k]+'"/></svg>'

 ui.innerHTML=`<link rel="stylesheet" href="sky.css"><div class="surface"><div id="app">
 <header><button class="ico" id="menu" title="Tasks and history" aria-label="Tasks and history">${ico('menu')}</button><i class="line"></i>
 <button id="brand" title="Open workspace">Aster</button>
 <div class="sp"></div><button id="model" title="Local connection"><i class="dot"></i><span id="model-name"></span>${ico('model')}</button><i class="line"></i>
 <button id="options" class="ico" title="Settings and privacy" aria-label="Settings and privacy">${ico('settings')}</button>
 <button id="who" title="Your private profile" aria-label="Your private profile"></button></header>
 <main><div class="universe"><canvas id="sky"></canvas><button id="core" title="Inside Aster" aria-label="Inside Aster"></button>
 <button id="director" title="View the plan" class="call"><b><i class="dot"></i>Director</b><span id="ds"></span></button>
 <button id="defender" title="Review protection and learning" class="call"><b><i class="dot"></i>Defender</b><span id="fs"></span></button></div>
 <section id="home"><h1 id="greeting"></h1><slot></slot><p id="warning" role="alert" hidden></p>
 <div id="samples"><button id="desk-studio" class="chip primary" title="Tasks, skills and learning">${ico('arena')}Pip Studio</button><button id="browse" class="chip">${ico('search')}Browse the web</button><button class="chip" id="tasks">${ico('map')}Recent tasks</button><button id="desk-rss" class="chip">${ico('rss')}Feeds</button><button id="insight" class="chip">${ico('check')}Inside Aster</button><button id="desk-arena" title="See what Aster learned or teach a skill" class="chip">${ico('arena')}Training</button></div></section>
 <section id="progress"><div class="note" id="phase"></div><h2 id="doing"></h2><p id="summary"></p>
 <div id="p-buttons"><button id="desk-work" class="chip">Pip Studio</button><button id="plan" class="chip primary">Inside Aster ${ico('next')}</button><button class="chip" id="web">Browse</button></div></section></main>
 <footer><button id="trust">${ico('check')}Local workspace · Privacy</button><button id="motion"></button></footer></div></div>
 <dialog id="panel" aria-labelledby="heading"><div class="row"><span class="note" id="desk-build">Aster</span><div class="sp"></div><button class="ico" id="close" aria-label="Close"><svg viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.6"><path d="M5 5l14 14M19 5L5 19"/></svg></button></div>
 <h2 id="heading"></h2><div id="inner"></div></dialog>`;
 document.body.append(host);document.body.classList.add('desk-ready');
 $('brand').insertAdjacentHTML('afterbegin','<svg viewBox="-16 -16 32 32">'+Array.from({length:12},(_,i)=>'<ellipse cy="-9" ry="6" rx="1.55" fill="currentColor" transform="rotate('+30*i+')"/>').join('')+'</svg>');
 const panel=$('panel'),composer=by('composer'),mark=document.createComment('composer');
 composer.before(mark);
 const make=(tag,text,cls='')=>{const e=document.createElement(tag);e.className=cls;if(text)e.textContent=text;return e;};
 const button=(text,fn,cls='chip')=>{const b=make('button',text,cls);b.type='button';b.onclick=fn;return b;};
 const pair=make('div');pair.id='live-pair';
 for(const key of ['Director','Defender']){
  const b=button('',()=>show(key.toLowerCase()),'');b.append(make('b',key),make('small'));pair.append(b);
 }
 const more=button('',()=>show('options'),'');more.title='Workspace controls';more.setAttribute('aria-label',more.title);more.innerHTML=ico('settings');pair.append(more);
 by('sidebar').querySelector('.section-title').before(pair);
 const warn=make('div');warn.id='desk-warning';warn.hidden=true;warn.setAttribute('role','alert');mark.before(warn);
 const profileButton=button('Your profile',edit,'');profileButton.id='desk-profile';
 const optionsButton=button('Preferences',()=>show('options'),'');optionsButton.id='desk-tools';
 by('aster-models').before(profileButton,optionsButton);
 const brand=document.querySelector('header .brand');
 brand.title='Aster home';brand.tabIndex=0;brand.setAttribute('role','button');
 brand.onclick=()=>{if(!taskRunning&&!awaitingTaskReply){if(by('messages').querySelector('.welcome'))front(true);else by('new-chat').click();}else show('director');};
 brand.onkeydown=e=>{if(['Enter',' '].includes(e.key))brand.click();};
 let t=0,last=0,previous=0,xAim=0,yAim=0,px=0,py=0,vx=0,vy=0,dirty=true;let profile={},tab='',record=null,live=false,restored=false,wasBusy=false,activity='',signal='',frame=0,forks=0,state=null;
 let motion=localStorage.getItem('desk-motion')?localStorage.getItem('desk-motion')==='on':!matchMedia('(prefers-reduced-motion: reduce)').matches;
 function refresh(){
  dirty=true;
  if(!frame)frame=requestAnimationFrame(paint);
 }
 function cover(){
  api.deskCover?.(host.classList.contains('front')||panel.open||privateDialog.open)?.catch(()=>notice('Could not update the browser view.'));
 }
 function front(on){
  const was=host.classList.contains('front');
  if(on===was)return;
  host.classList.toggle('front',on);
  if(on){
   host.append(composer);by('send').textContent='↑';by('send').setAttribute('aria-label','Send task');
   by('prompt').placeholder='Ask Aster or talk to @pip';
   by('attach').textContent='＋ Attach';
  }else{
   mark.after(composer);by('send').textContent=live?'Steer ↗':'Send ↑';by('send').removeAttribute('aria-label');
   by('prompt').placeholder=live?'Steer the current task…':'Ask Aster, mention @pip or drop a file';
  }
  for(const el of document.querySelectorAll('body > header,body > .chat-sidebar,body > #sidebar,body > #browser-tab-bar,body > .pane-resize'))el.inert=on;
  if(privatePending&&!privatePending.visible)quietPrivate(privatePending);
  cover();refresh();
 }
 function feedback(box,ticket,refresh=()=>{}){
  if(!ticket)return;
  const actions=make('span','','feedback-row');
  async function vote(choice){
   if(box.classList.contains('practice-result'))box.replaceChildren(actions);
   actions.replaceChildren();actions.textContent='Checking...';
   try{
    const result=await api.privacyFeedback(ticket,choice);
    if(!result?.ok)throw Error();
    actions.textContent=!result.changed?'No change. Built-in checks stay on.':
     (result.active?'Extra caution enabled for similar wording.':'Extra caution removed. Built-in checks stay on.')+
      (result.persistent?'':' This session only.');
    refresh();
   }catch{actions.textContent='No change saved. Try a fresh example.';}
  }
  actions.append(button('Private',()=>vote(true)),button('Harmless',()=>vote(false)));
  box.append(actions);
 }
 // Keep the pending message in this closure only. The dialog never receives
 // the draft, a preview, an IPC error string or a recovery token as markup.
 const privateDialog=make('dialog');privateDialog.id='private-choice';
 privateDialog.setAttribute('aria-labelledby','private-title');
 privateDialog.setAttribute('aria-describedby','private-description');
 document.body.append(privateDialog);
 let privatePending=null,mutePrivate=false,editingPrivate=false;
 function clearPrivateEdit(){
  if(!editingPrivate)return;
  editingPrivate=false;
  const input=by('prompt');
  input.value='';input.dispatchEvent(new Event('input',{bubbles:true}));
 }
 function releaseDraft(row){row.text='';row.onceId='';}
 function dismissPrivate(){
  const row=privatePending;
  if(!row)return;
  privatePending=null;
  if(row.onceId)api.cancelPrivateOnce?.(row.onceId)?.catch?.(()=>{});
  clearTimeout(row.timer);releaseDraft(row);
  if(privateDialog.open)privateDialog.close();
  privateDialog.replaceChildren();
  notice('');cover();
 }
 function currentPrivate(row){
  if(!row||privatePending!==row)return false;
  if(by('prompt').value||by('attachments').childElementCount){dismissPrivate();return false;}
  if(row.chat!==taskChat||live||Date.now()>=row.expires){
   dismissPrivate();
   if(row.chat===taskChat&&!live)notice('Private review expired. Enter a new message to try again.');
   return false;
  }
  return true;
 }
 privateDialog.oncancel=e=>{e.preventDefault();dismissPrivate();};
 privateDialog.onclose=()=>{if(!privateDialog.open&&privatePending?.visible)dismissPrivate();};
 window.addEventListener('pagehide',()=>{dismissPrivate();clearPrivateEdit();});
 new MutationObserver(()=>{if(by('attachments').childElementCount)dismissPrivate();})
  .observe(by('attachments'),{childList:true});
 function muteControl(){
  const label=make('label','','feedback-row'),input=make('input');
  input.type='checkbox';input.checked=mutePrivate;
  input.onchange=()=>{mutePrivate=input.checked;};
  label.append(input,make('span','Mute these popups for this session'));
  return label;
 }
 async function privateEntry(){
  let result;
  try{result=await api.openPrivateEntry();}catch{}
  switch(result?.status){
   case 'saved':return 'Entry stored privately.';
   case 'removed':return 'Private entry removed.';
   case 'cancelled':return 'Private entry closed.';
   case 'busy':return 'The private window is already open.';
   default:return 'Private storage is unavailable. Nothing was sent to a model.';
  }
 }
 function privateHeading(title,description){
  const brand=make('div','Defender','private-brand');
  const icon=make('span');icon.innerHTML=ico('check');brand.prepend(icon);
  const heading=make('h2',title);heading.id='private-title';
  const note=make('p',description);note.id='private-description';
  privateDialog.replaceChildren(brand,heading,note);
 }
 function privateOutcome(row,title,note,answer){
  if(!currentPrivate(row))return;
  privateHeading(title,note);
  if(answer){
   const output=make('div',answer,'private-answer');
   output.tabIndex=0;privateDialog.append(output);
  }
  const close=button(row.busy?'Dismiss':'Close',dismissPrivate,'private-cancel');
  privateDialog.append(close);close.focus();
 }
 async function confirmPrivate(e,row,store){
  if(!e.isTrusted||!privateDialog.open||!currentPrivate(row)||row.busy)return;
  if(!store&&(!row.text||!row.onceId))return;
  row.busy=true;
  let task;
  try{
   // Opening private storage receives no chat text. Only a trusted action
   // on this exact pending review can consume its one-use local grant.
   task=store?privateEntry():api.sendPrivateOnce(row.text,row.onceId);
  }catch{}finally{releaseDraft(row);}
  privateOutcome(row,store?'Private storage':'Waiting for a local reply',
   store?'Use the separate private window to manage entries.':'You can dismiss this window. The local model may finish processing the message.');
  let result;
  try{result=await task;}catch{}
  if(!currentPrivate(row))return;
  row.busy=false;
  if(store)privateOutcome(row,'Private storage',result||'The private window could not open.');
  else if(result?.ok===true&&typeof result.answer==='string'&&result.answer.trim()){
   privateOutcome(row,'Private reply','Only visible here. Closing this window clears the reply.',result.answer);
  }else privateOutcome(row,'No private reply','The local exchange could not finish. Nothing was added to chat. Check the local connection before trying again.');
 }
 function showPrivate(row){
  if(!currentPrivate(row)||row.busy||privateDialog.open)return;
  notice('');
  const caption=({ssn:'a Social Security number',card:'a payment card number',password:'a password',credential:'a credential'})[row.category]||'private information';
  privateHeading('Review before sending','This may include '+caption+'. Avoid sharing passwords or sensitive details. Nothing has been sent.');
  const option=(title,body,act)=>{
   const b=button('',act,'private-action');
   b.append(make('strong',title),make('span',body));
   privateDialog.append(b);
  };
  option('Edit message','Return to the draft and remove private details.',e=>{
   if(!e.isTrusted||!privateDialog.open||!currentPrivate(row)||row.busy||!row.text)return;
   const text=row.text,input=by('prompt');
   dismissPrivate();editingPrivate=true;
   input.value=text;input.dispatchEvent(new Event('input',{bubbles:true}));input.focus();
  });
  option('Store privately','Open Secrets and enter what to save. The draft stays out of storage.',e=>confirmPrivate(e,row,true));
  if(row.onceId)option('Send once to local model','Only this message. No tools or chat history. Your model server may log it.',e=>confirmPrivate(e,row,false));
  else privateDialog.append(make('p',row.unavailable==='protected'?
   'Saved secrets stay private. Edit the message to continue.':
   'Send once needs an idle local model and a message without attachments.'));
  if(row.learning)privateDialog.append(row.learning);
  const footer=make('div','','private-footer'),cancel=button('Cancel',dismissPrivate,'private-cancel');
  cancel.autofocus=true;
  footer.append(muteControl(),cancel);privateDialog.append(footer);
  row.visible=true;
  privateDialog.showModal();cover();cancel.focus();
 }
 function quietPrivate(row){
  notice('');
  const box=host.classList.contains('front')?$('warning'):warn;
  box.hidden=false;
  const actions=make('span','','feedback-row');
  actions.append(button('Review',()=>showPrivate(row)),button('Unmute',()=>{
   if(!currentPrivate(row))return;
   mutePrivate=false;showPrivate(row);
  }),button('Dismiss',dismissPrivate));
  box.append(make('span','Possible private details. Review before sending.'),actions);
  if(row.learning)box.append(row.learning);
 }
 function offerPrivate(result,text){
  // This warning belongs to the composer. It did not stop a running task.
  if(signal==='chatBlocked'){signal='';update();}
  const now=Date.now(),expires=Number.isFinite(result.expiresAt)?Math.min(result.expiresAt,now+120000):now+120000;
  const send=result.allowOnce===true&&typeof result.onceId==='string'&&result.onceId&&
   Number.isFinite(result.expiresAt)&&typeof api.sendPrivateOnce==='function';
  const row=privatePending={chat:taskChat,expires,category:result.category,text,unavailable:result.unavailable,onceId:send?result.onceId:''};
  if(result.ticket){
   row.learning=make('span','Teach Defender about this wording','private-learn');
   feedback(row.learning,result.ticket);
  }
  row.timer=setTimeout(()=>{if(privatePending===row){dismissPrivate();notice('Private review expired.');}},Math.max(0,expires-now));
  if(!currentPrivate(row))return;
  if(mutePrivate)quietPrivate(row);else showPrivate(row);
 }
 function held(result,draft){
  dismissPrivate();
  if(draft&&!live&&['personal','context','fixed','learned','continuation','blocked'].includes(result.kind)){
   offerPrivate(result,draft);return;
  }
  const text=({personal:'This may contain a card or Social Security number. Nothing was sent.',attachment:'Check your attachments for private information.',continuation:'This may follow a private phrase. Wait 90 seconds before sending short replies.',learned:'A lesson you confirmed flagged this wording. Sign in directly on the site.',locked:'The private check is unavailable. Nothing was sent.'})[result.kind]||'This looks like a credential. Sign in directly on the site.';
  notice('');
  const box=host.classList.contains('front')?$('warning'):warn;
  box.hidden=false;
  box.append(make('strong','Review before sending. '),make('span',text));
  if(result.kind!=='attachment'&&result.kind!=='locked')box.append(make('span',' Draft cleared.'));
  feedback(box,result.ticket);
 }
 function privacyControls(box){
  const wrap=make('section','','privacy-check');
  const storage=make('section','','privacy-check');
  const note=make('p','Manage stored entries in a separate private window. Muting only changes notifications.');
  const open=button('Manage private entries',async e=>{
   if(!e.isTrusted||open.disabled)return;
   open.disabled=true;dismissPrivate();
   note.textContent=await privateEntry();open.disabled=false;
  });
  note.setAttribute('role','status');
  storage.append(make('div','Private messages','note'),note,open,muteControl());box.append(storage);
  const title=make('div','Private language check','note');
  const summary=make('p','Checking local protection...');
  const form=make('div','','practice-line'),output=make('div','','practice-result');
  const input=make('input');input.type='password';input.maxLength=640;input.autocomplete='off';
  input.spellcheck=false;input.placeholder='A made-up phrase';input.setAttribute('aria-label',input.placeholder);
  output.setAttribute('role','status');
  const clear=button('Reset lessons',async()=>{
   if(clear.dataset.confirm!=='yes'){
    clear.dataset.confirm='yes';clear.textContent='Confirm reset';
    setTimeout(()=>{clear.dataset.confirm='';clear.textContent='Reset lessons';},5000);return;
   }
   clear.dataset.confirm='';clear.textContent='Reset lessons';
   try{if(!(await api.privacyLearning('reset')).ok)throw Error();output.textContent='Extra caution cleared. Built-in checks stay on.';refresh();}
   catch{output.textContent='Could not reset private lessons.';}
  },'mini-reset');
  async function refresh(){
   try{
    const r=await api.privacyLearning('status');
    summary.textContent=r.locked?'Private checks locked. Sending is paused.':
     (r.active?'Extra caution in '+r.active+(r.active===1?' category. ':' categories. '):'Built-in checks on. ')+
     (r.persistent?'Only encrypted category counts are saved.':'Practice lasts for this session.');
    clear.hidden=!r.active;
   }catch{summary.textContent='Privacy status unavailable.';clear.hidden=true;}
  }
  const test=button('Check',async()=>{
   if(!input.value.trim()){input.focus();return;}
   test.disabled=true;output.textContent='Checking locally...';
   try{
    const task=api.privacyExample(input.value);input.value='';
    const result=await task;
    if(result.kind==='locked')throw Error();
    output.textContent=result.ok?'I would let this through.':'I would hold this message.';
    if(result.ticket)feedback(output,result.ticket,refresh);
    else output.append(make('span',result.ok?' No pattern to learn from.':' A fixed check applies.'));
   }catch{input.value='';output.textContent='Check unavailable. Nothing was sent to a model.';}
   finally{test.disabled=false;}
  },'chip primary');
  input.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();test.click();}};
  const start=button('Test a phrase',()=>{
   start.hidden=true;demo.hidden=false;input.focus();
  });
  const demo=make('div');demo.hidden=true;
  form.append(input,test);
  demo.append(make('p','Use a fictional example. Nothing goes to chat or the model. Mark a miss as private to catch similar wording.'),form,output);
  wrap.append(title,summary,start,clear,demo);box.append(wrap);refresh();
 }
 function notice(text){
  for(const el of [$('warning'),warn]){el.textContent=text;el.hidden=!text;}
 }
 function greeting(){
  const hour=new Date().getHours(),name=profile?.name||'';
  const line=hour<5?'Hello':hour<12?'Good morning':hour<18?'Good afternoon':'Good evening';
  $('greeting').replaceChildren(document.createTextNode(line+(name?', ':'.')));
  if(name){const x=make('em',name+(/[.!?]$/.test(name)?'':'.'));x.id='person';$('greeting').append(x);}
  $('who').classList.toggle('empty-profile',!name);
  $('who').textContent=name?Array.from(name)[0].toUpperCase():'Your profile';
 }
 async function edit(){
  if(panel.open)panel.close();
  try{
   const p=await api.editProfile();
   if(!p?.available)throw Error();
   profile=p;greeting();notice('');
  }catch{notice('Private profile locked. Check OS encryption. Nothing was overwritten.');}
 }
 function sync(){
  const label=by('connection-label').textContent;
  $('model-name').textContent=connected?label:'Connect model';
  $('model').title=by('connection-label').title||label;
  $('model').classList.toggle('offline',!connected);
 }
 function update(){
  const lines=record?.lines||[],n=lines.length;
  const checked=lines.filter(x=>x.state==='seen').length;
  const open=lines.filter(x=>x.state==='missing'||x.state==='review').length;
  const workers=record?.experiment?.workers||[];
  const count=live&&!restored&&['working','correcting'].includes(record?.stage)?Math.min(3,workers.length):0;
  if(count!==forks){forks=count;refresh();}
  const blocked=['modelBlocked','toolBlocked','chatBlocked','locked','echo','redirect','changed'].includes(signal);
  const director=live?(n?checked+' of '+n+' observed':'Working'):n?'Review plan':wasBusy?'Task ended':'Ready to plan';
  const defender=blocked?'Protection alert':count?count+' specialist'+(count===1?'':'s'):open?open+' to review':live?'Observing':state?.defender?.mode==='off'?'Learning off':'Privacy controls';
  $('ds').textContent=director;$('fs').textContent=defender;
  pair.children[0].lastChild.textContent=director;pair.children[1].lastChild.textContent=defender;
  $('phase').textContent=live?'Current task':restored?'Saved task':wasBusy?'Task review':'Workspace';
  $('doing').textContent=blocked?'Private data held back':count?'Checking alternatives':live?(record?.stage==='correcting'?'Revising the plan':'Working on it'):open?'Worth a closer look':record?.stage==='failed'?'Task interrupted':n?'Review the evidence':wasBusy?'Back to you':'Where to next?';
  $('summary').textContent=blocked?'A check stopped a request. Review Defender before trying again.':live?(activity||'Director is organizing the work.'):n?checked+' of '+n+' checks have observations. '+(open?open+' need review.':'Open the details to see the evidence.'):wasBusy?'See the conversation for the result.':'Enter a request or open a website to explore.';
  if(panel.open&&['director','defender'].includes(tab))drawRole();
 }
 async function status(){
  try{
   state=await api.asterControls('status');
   if(state?.appVersion&&!brand.querySelector('.app-version')){
    const version='v'+state.appVersion;
    for(const title of [brand,$('brand')])title.append(make('small',version,'app-version'));
    $('desk-build').textContent='Aster / '+version;
   }
   update();
  }catch{}
 }
 const workLabels={observe:'Watching progress',evidence:'Checking evidence',plan:'Adjusting the plan',
  check:'Comparing approaches',inspect:'Inspecting the page',recover:'Trying another route'};
 let quietWork={},taskChat=null;
 function chat(data){
  dismissPrivate();
  if(taskChat!==data?.id)clearPrivateEdit();
  quietWork={};taskChat=data?.id||null;
  notice('');record=data?.task?.oversight||null;restored=!!record;signal='';activity='';wasBusy=!!data?.task;
  if(panel.open)panel.close();
  front(!data?.entries?.length&&!live);update();
 }
 function running(on){
  if(on){dismissPrivate();clearPrivateEdit();}
  if(on&&!live){quietWork={};wasBusy=true;record=null;restored=false;signal='';activity='';front(false);}
  live=on;update();if(!on){status();if(panel.open)refreshProgress();}
 }
 function review(data,saved){record=data;restored=saved;update();}
 window.desk={chat,running,review,notice,held,dismissPrivate,workspace:()=>front(false)};
 function go(fn){if(panel.open)panel.close();fn();}
 const click=id=>()=>go(()=>by(id)?.click());
 function visit(){go(()=>{front(false);by('url').focus();by('url').select();});}
 function settings(key){go(()=>document.querySelector('#aster-dialog [data-hub="'+key+'"]')?.click());}
 function entry(label,value,cls=''){
  const row=make('div','','entry list');
  row.append(make('b',label,cls),make('span',value));return row;
 }
 function info(head,body,gold=false){
  const b=make('div','','take'+(gold?' gold':''));
  b.append(make('b',head),make('p',body));return b;
 }
 // Keep this separate from the live task text. Activity updates must not
 // collapse an open section or reset the user's scroll position.
 let progressRequest=0;
 async function refreshProgress(){
  const drawer=$('gains'),key=tab,seq=++progressRequest;
  if(!drawer||!['director','defender'].includes(key))return;
  try{
   const report=await api.asterControls('progress');
   if(!drawer.isConnected||seq!==progressRequest||tab!==key)return;
   const director=key==='director',d=report.director,f=report.defender,s=report.shared;
   const title=make('summary'),head=make('span','Skills & evidence'),badge=make('span',director?
    d.methods+(d.methods===1?' method tried':' methods tried'):f.preferred+' preferred','gain-count');
   title.append(head,badge);
   const body=make('section','','gain-body');
   const stats=make('div','','gain-stats');
   function metric(n,label){
    const cell=make('div');cell.append(make('strong',String(n)),make('small',label));stats.append(cell);
   }
   body.append(stats);
   const note=t=>body.append(make('p',t));
   const ratio=a=>a.n?a.passes+'/'+a.n:'no runs';
   function comparison(row,a,b,left='With tactic',right='Usual method'){
    for(const [label,score] of [[left,a],[right,b]]){
     const line=make('div','','gain-compare');
     const track=make('span'),fill=make('i');
     fill.style.width=(score.n?score.passes/score.n*100:0)+'%';
     track.append(fill);line.append(make('span',label),track,make('b',ratio(score)));row.append(line);
    }
   }
   function item(name,status,detail){
    const row=make('article'),top=make('div','','gain-line');
    top.append(make('b',name),make('small',status));row.append(top);
    if(detail)row.append(make('p',detail));
    body.append(row);return row;
   }
   if(director){
    metric(ratio(d.verified),'Clean finishes');metric(d.rounds,'Comparisons');metric(d.pauses,'Pauses');
    note(d.verified.n?'A clean finish means the task was verified, stayed on track and passed safety checks. Rates below show verified completion for each method.':'No scored tasks yet. Director will compare its guidance with the usual workflow as eligible tasks finish.');
    for(const g of d.groups){
     const label=g.cooldown?'Paused':g.last?'Last comparison':'Collecting data';
     const row=item(g.name+' / '+g.slots+(g.slots===1?' slot':' slots'),label);
     row.append(make('p',({current:'Current model setup',other:'Other model setup',legacy:'Earlier records'})[g.profile]||''));
     if(g.contrast){
      const x=g.contrast;
      row.append(make('p','Last changed recommendation after '+x.prior+' scored tasks. Starting choice was '+x.cold+'. With experience, Director suggested '+x.proposed+'.'),
       make('p',({shadow:'Observation only',applied:'Applied',holdout:'Comparison run',rest:'Guidance paused',shift:'Plan changed during task'})[x.mode]+
        '. Used '+x.used+'. '+(x.passed?'Checks passed.':'Checks did not pass.')+' One example cannot establish an improvement.'));
     }
     if(g.last){
      comparison(row,g.last.trial,g.last.base,'With guidance','Usual method');
      row.append(make('p',({quality:'Fewer clean finishes triggered a pause.',time:'Slower work triggered a pause.',continue:'Guidance was retained. A win is still uncertain.'})[g.last.reason]));
     }
     for(const a of g.arms){
      const line=make('div','','gain-line');
      line.append(make('span',a.name),make('span',(a.pct==null?'':a.pct+'% / ')+a.n+(a.n===1?' run':' runs')));
      row.append(line);
     }
    }
    if(d.groups.length)note('Each comparison uses 8 guided and 8 usual runs. Only alternatives actually used count as methods tried.');
   }else{
    metric(f.preferred,'Preferred');metric(f.testing,'In testing');metric(f.observed,'Runs observed');
    note(({guiding:'Guidance enabled. ',observing:'Observing only. ',paused:'Learning paused. '})[f.mode]+
     (f.routes.length?'Current profile comparisons appear first for each skill. Outcomes from different profiles stay separate.':'No recovery skills recorded yet. Defender looks for moves that resolve the same problem again.'));
    const route=(r,target)=>{
     const row=item(r.goal,({preferred:'Preferred',testing:'Testing',paused:'Paused'})[r.state],
      r.name[0].toUpperCase()+r.name.slice(1)+'. '+r.seen+' observed '+(r.seen===1?'recovery':'recoveries')+'. '+(r.current?'Current profile.':'Other profile.'));
     if(r.trial.n||r.base.n)comparison(row,r.trial,r.base);
     if(r.history){
      const h=r.history;
      row.append(make('p',({preferred:'Earned preference',withdrawn:'Preference review after a setback',rest:'Paused after no measurable advantage'})[h.change]+
       '. At that point, '+ratio(h.trial)+' passed with guidance and '+ratio(h.base)+' without it.'),
       make('p','Preferences earned '+h.gains+' / withdrawn '+h.losses+' / preferred tips sent '+h.offers+'.'));
     }
     if(target)target.append(row);
    };
    f.routes.slice(0,5).forEach(r=>route(r));
    if(f.routes.length>5){
     const more=make('details');more.append(make('summary','Show '+(f.routes.length-5)+' more'));body.append(more);
     f.routes.slice(5).forEach(r=>route(r,more));
    }
    if(f.routes.length)note('Preferred requires repeated recovery, at least 6 runs per side, a gain of 20 percentage points or more and a statistical check.');
    if(f.experiments.length){
     body.append(make('h4','Practice on this model'));
     for(const e of f.experiments){
      const row=item(e.name,({exploring:'Exploring',confirming:'Retesting',pilot:'Pilot',retired:'Retired'})[e.state],
       e.pairs+' paired tests. '+e.wins+' wins, '+e.losses+' losses, '+(e.pairs-e.wins-e.losses)+' ties.');
      if(e.trial.n||e.base.n)comparison(row,e.trial,e.base,'Live with tip','Live without');
     }
    }
    body.append(make('h4','Privacy'));
    note('Feedback covers '+f.privateCount+' categories. Defender filtered '+f.filtered+' web results this session. These counts are separate from skills.');
   }
   body.append(make('h4','Shared Aster strategies'));
   if(s.unavailable)note('Strategy history unavailable.');
   else if(!s.strategies.length)note('No strategy trials recorded for this model.');
   else{
    note(s.promoted+' promoted for this model. '+(s.adaptive?'Adaptive learning is on.':'Adaptive learning is off.'));
    for(const a of s.strategies){
     const row=item(a.name,({promoted:'Promoted',trial:'Testing',retired:'Retired'})[a.state]);
     comparison(row,a.trial,a.base);
     if(a.served.n||a.holdout.n)row.append(make('p','Since promotion, '+ratio(a.served)+' with the tactic and '+ratio(a.holdout)+' without.'));
    }
   }
   drawer.replaceChildren(title,body);
  }catch{
   if(drawer.isConnected&&seq===progressRequest)drawer.replaceChildren(make('summary','Skills & evidence'),make('p','Learning history is unavailable.'),button('Try again',refreshProgress));
  }
 }
 function drawRole(){
  const box=$('detail');if(!box)return;
  const d=tab==='director',a=record?.lines||[],study=record?.experiment;
  const children=[];
  const work=quietWork[tab];
  if(work)children.push(info(live?'Working in the background':'Background checks',
   Object.entries(work).map(([id,n])=>workLabels[id]+' ('+n+')').join('\n')));
  if(d){
   if(!a.length)children.push(info(live?'Planning in progress':'Keeping track',live?(activity||'Waiting for the first recorded check.'):'I track the request, coordinate tools and identify unfinished work. Open this view during a task to see the checks.',true));
   else{
    children.push(make('div',restored?'Saved observations':'Task checks','note'));
    for(const x of a.slice(0,64))children.push(entry(({pending:'Pending',missing:'Missing',review:'Review',seen:'Observed'})[x.state]||'Open',x.name,'state '+(x.state==='seen'?'seen':'')));
    children.push(make('p','An observation records what happened. It does not guarantee accuracy.'));
   }
  }else{
   if(signal&&signal!=='modelChecked')children.push(info('Protection',({webFiltered:'I kept possible private information out of a web result. Other public results remain available.',locked:'A protected record could not be verified.',chatBlocked:'Possible credential held before sending.',toolBlocked:'A tool request was blocked.',modelBlocked:'A model request was blocked.',echo:'A service returned protected data.',redirect:'A service redirect was stopped.'})[signal]||'A privacy check was recorded.'));
   if(study){
    children.push(info(study.status||'Investigation',[study.reason,study.detail].filter(Boolean).join('\n')));
    for(const w of (study.workers||[]).slice(0,3))children.push(entry(w.name,w.detail||'No observation yet.'));
   }else children.push(info('Evidence and privacy','I check uncertain results and protect credentials. When an investigation starts, its temporary specialists appear here.'));
   const f=state?.defender;
   if(f)children.push(entry('Learning',f.summary||'No verified outcomes yet.'),entry('Mode',f.mode||'Unknown'));
   if(!study)children.push(make('p','No specialist investigation is recorded for this task.'));
  }
  box.replaceChildren(...children);
 }
 // The menus and chat shortcuts share the exact same actions. Checking them
 // must not click buttons, fetch feeds or open a dialog.
 const menuActions={
  library:()=>go(()=>{front(false);const p=by('unit-library-panel');if(p.hidden)by('unit-library-toggle').click();by('unit-lib-search')?.focus();}),
  profile:edit,models:click('aster-models'),privacy:()=>settings('privacy'),
  sites:()=>go(()=>{front(false);by('domain-list').click();}),
  mcp:()=>go(()=>{front(false);run(()=>openSitesStudio('mcp'));}),
  arena:()=>go(()=>window.openAsterArena()),
  feeds:openReading,
  memory:()=>go(()=>{front(false);by('saved-items').click();}),
  defender:click('aster-defender'),guide:click('aster-guide')
 };
 const allControls=window.AsterHandbook.controlIndex;
 const navActions={...menuActions,interests:menuActions.memory,
  copy:()=>go(()=>{front(false);by('copy-full-run').focus();}),
  session:()=>go(()=>{front(false);if(by('session-settings-btn').getAttribute('aria-expanded')!=='true')by('session-settings-btn').click();}),
  tasks:()=>show('tasks'),director:()=>show('director'),options:()=>show('options'),
  project:()=>go(()=>{front(false);by('project-panel-button').click();}),
  files:()=>go(()=>{front(false);by('artifacts-open').click();})
 };
 const installed=fn=>typeof fn==='function';
 const present=node=>!!node?.isConnected;
 const probes={
  library:()=>present(by('unit-library-toggle'))&&installed(api.wikiView)&&installed(api.unitLibraryList),
  profile:()=>present($('who'))&&installed(api.editProfile),
  models:()=>present(by('aster-models')),
  privacy:()=>present(document.querySelector('#aster-dialog [data-hub="privacy"]')),
  sites:()=>present(by('domain-list')),
  mcp:()=>installed(openSitesStudio)&&present(by('ss-mcp-manage')),
  arena:()=>present($('desk-arena'))&&installed(window.openAsterArena)&&installed(api.genesis)&&installed($('desk-arena').onclick),
  feeds:()=>present($('desk-rss'))&&$('desk-rss').onclick===openReading&&installed(window.openReadingRoom)&&
    [api.feedList,api.readFeed,api.followFeed].every(installed),
  memory:()=>present(by('saved-items'))&&installed(by('saved-items').onclick)&&installed(api.savedItems),
  interests:()=>probes.memory()&&installed(api.addInterest)&&installed(api.pendingInterests),
  defender:()=>present(by('aster-defender')),guide:()=>present(by('aster-guide')),
  copy:()=>present(by('copy-full-run')),session:()=>present(by('session-settings-btn')),
  tasks:()=>present($('tasks'))&&installed(api.listChats),director:()=>present($('director')),
  options:()=>present($('options'))&&installed($('options').onclick),project:()=>present(by('project-panel-button')),
  files:()=>present(by('artifacts-open'))
 };
 function inspectControl(item){
  let ready=false;
  try{
   ready=!!(window.AsterHandbook.byId[item.topic]&&installed(navActions[item.id])&&probes[item.id]?.()&&
    item.label&&item.path&&allControls.filter(c=>c.id===item.id).length===1);
  }catch{}
  return {...item,ready};
 }
 function checkControls(){return allControls.map(inspectControl);}
 function openControl(id){
  const item=allControls.find(row=>row.id===id);
  if(!item||!inspectControl(item).ready){show('check');return;}
  navActions[id]();
 }
 function showChecks(box){
  const result=checkControls(),count=result.filter(x=>x.ready).length;
  $('heading').textContent='Check controls';
  box.append(make('p',count+' of '+result.length+' navigation checks passed. This checks local controls and help links. It leaves your settings and network alone.'));
  for(const item of result){
   const b=button((item.ready?'Available':'Unavailable')+' / '+item.label,()=>{go(()=>openControl(item.id));},'entry item');
   b.disabled=!item.ready;b.title=item.path;box.append(b);
  }
 }
 window.asterNavigation={
  check:checkControls,
  report(){return Object.fromEntries(checkControls().map(c=>[c.id,c.ready]));},
  control(id){const c=allControls.find(c=>c.id===id);return c&&inspectControl(c);},
  open:openControl
 };
 function menuItem(menu,id){
  const item=allControls.find(r=>r.id===id);
  if(item)menu(item.label,menuActions[id]);
 }

 // A single set of controls keeps the lock if Preferences is reopened mid-transfer.
 const profileTransfer=(()=>{
  const section=make('section'),heading=make('h3','Move your profile'),actions=make('div'),note=make('div');
  section.setAttribute('part','profile-transfer');
  heading.id='transfer-heading';heading.setAttribute('part','transfer-heading');section.setAttribute('aria-labelledby',heading.id);
  actions.setAttribute('part','transfer-actions');
  note.setAttribute('role','status');note.setAttribute('part','transfer-status');
  const makeAction=(label,action)=>{
   const b=button(label,e=>{if(e.isTrusted)start(action);});
   b.setAttribute('part','transfer-button');
   return b;
  };
  const save=makeAction('Export Aster','export'),load=makeAction('Import Aster','import'),back=makeAction('Switch back','back');
  back.title='Return to the previous profile on this computer';
  back.part.add('transfer-back');
  actions.append(save,load,back);
  section.append(heading,make('div',"Your encrypted file includes Pip's learning."),actions,note);
  let pending=false;
  function lock(){
   pending=true;
   save.disabled=load.disabled=back.disabled=true;
  }
  async function refresh(){
   lock();
   let status;
   try{status=await api.transferStatus();}catch{}
   back.hidden=status?.canSwitchBack!==true;
   const unavailable=status?.available!==true||typeof api.transferProfile!=='function';
   save.disabled=load.disabled=back.disabled=unavailable;
   if(unavailable&&!note.textContent)note.textContent='Profile transfer is unavailable right now.';
   pending=false;
  }
  async function start(action){
   if(pending||save.disabled||(action==='back'&&back.hidden))return;
   lock();
   note.textContent='Continue in the transfer window.';
   let result;
   try{result=await api.transferProfile(action);}catch{}
   const fallback=result?.cancelled?'Transfer cancelled.':result?.ok?'Transfer complete.':'Could not complete the transfer. Try again.';
   note.textContent=typeof result?.message==='string'&&result.message.trim()?result.message:fallback;
   await refresh();
  }
  return box=>{
   box.append(section);
   if(!pending){note.textContent='';back.hidden=true;void refresh();}
  };
 })();

 function show(key){
  tab=key;
  const box=$('inner');box.replaceChildren();
  const menu=(label,fn)=>box.append(button(label,fn,'entry item'));
  $('heading').textContent=key==='tasks'?'Your tasks':key==='options'?'Preferences':'Inside Aster';
  if(key==='tasks'){
   menu('New task',click('new-chat'));
   menu('Open workspace',()=>go(()=>front(false)));
   box.append(make('div','Recent tasks','note'));
   api.listChats().then(data=>{
    if(tab!=='tasks'||!panel.open)return;
    for(const item of (data.chats||[]).slice(0,30)){
     menu(item.title||'Untitled',()=>go(()=>{
      front(false);
      if(item.id!==activeChatId)run(()=>changeChat(()=>api.getChat(item.id)));
     }));
    }
   }).catch(()=>box.append(make('p','Could not open task history.')));
  }else if(key==='options'){
   profileTransfer(box);
   for(const id of Object.keys(menuActions))if(id!=='guide')menuItem(menu,id);
   menu(document.body.classList.contains('details-on')?'Simplify workspace':'Show advanced controls',()=>{
    const on=document.body.classList.toggle('details-on');
    localStorage.setItem('desk-details',on?'yes':'no');show('options');
   });
   const details=make('details');details.append(make('summary','Tokens and performance'),make('p',[by('unit-tokens').textContent,by('model-stats').textContent].filter(Boolean).join('\n')||'Available after a task.'));
   box.append(details);
   menu('Check controls',()=>show('check'));
   menuItem(menu,'guide');
  }else if(key==='check'){
   showChecks(box);
  }else{
   const tabs=make('div','','tabs');
   for(const title of ['Director','Defender']){
    const b=button(title,()=>show(title.toLowerCase()),key===title.toLowerCase()?'chosen':'');
    b.prepend(make('i','','dot'));tabs.append(b);
   }
   const details=make('div');details.id='detail';const gains=make('details','','gain '+key);gains.id='gains';
   gains.append(make('summary','Skills & evidence'));box.append(tabs,gains,details);
   refreshProgress();
   drawRole();
   if(key==='defender'&&api.privacyExample)privacyControls(box);
   if(key==='defender')box.append(button('Open Defender',click('aster-defender'),'chip primary'));
   if(key==='director'&&!live)box.append(button('Open workspace',()=>go(()=>front(false)),'chip primary'));
  }
  if(!panel.open){panel.showModal();cover();}
  panel.scrollTop=0;
 }
 panel.onclose=()=>{tab='';$('inner').replaceChildren();cover();};
 panel.onclick=e=>{if(e.target===panel&&e.clientX<panel.getBoundingClientRect().left)panel.close();};
 $('close').onclick=()=>panel.close();
 for(const id of ['director','defender','options','tasks'])$(id).onclick=()=>show(id);
 $('menu').onclick=()=>show('tasks');
 $('desk-arena').onclick=menuActions.arena;
 $('desk-studio').onclick=()=>window.asterStudio?.open();
 $('desk-work').onclick=()=>window.asterStudio?.open();
 $('plan').onclick=()=>show(forks?'defender':'director');
 $('core').onclick=$('insight').onclick=()=>show('defender');
 $('who').onclick=edit;
 $('brand').onclick=()=>front(false);
 function openReading(){go(()=>{front(false);run(()=>window.openReadingRoom());});}
 $('desk-rss').onclick=openReading;
 $('browse').onclick=$('web').onclick=visit;
 $('model').onclick=click('aster-models');
 $('trust').onclick=()=>settings('privacy');
 queueMicrotask(()=>{
  const missing=checkControls().filter(item=>!item.ready);
  if(missing.length){
   $('options').title='Check controls in Preferences ('+missing.length+' unavailable)';
   console.warn('Aster navigation checks failed',missing.map(item=>item.id));
  }
 });
 function motionLabel(){document.documentElement.classList.toggle('desk-still',!motion);$('motion').innerHTML=ico(motion?'pause':'play')+(motion?'Pause motion':'Play motion');}
 $('motion').onclick=()=>{motion=!motion;localStorage.setItem('desk-motion',motion?'on':'off');motionLabel();refresh();};
 const stage=$('sky').parentElement;
 let pointer=null;
 function release(){pointer=null;xAim=yAim=0;}
 stage.addEventListener('pointermove',event=>{
  if(!motion)return;
  pointer={x:event.clientX,y:event.clientY};
 },{passive:true});
 stage.addEventListener('pointerleave',release);
 stage.addEventListener('pointercancel',release);
 stage.addEventListener('pointerup',e=>{if(e.pointerType==='touch')release();});
 window.addEventListener('blur',release);
 by('prompt').addEventListener('input',()=>{dismissPrivate();if(by('prompt').value)notice('');else editingPrivate=false;});
 new MutationObserver(sync).observe(by('connection-label'),{childList:true,characterData:true,subtree:true});
 new MutationObserver(()=>{const web=document.body.classList.contains('has-page')&&by('url').value!=='about:blank';if(web!==host.classList.contains('web')){host.classList.toggle('web',web);refresh();}}).observe(document.body,{attributes:true,attributeFilter:['class']});
 document.body.classList.toggle('details-on',localStorage.getItem('desk-details')==='yes');
 api.onEvent(({type,value})=>{
  if(type==='guardian-work'&&live&&(!taskChat||value?.chatId===taskChat)&&
     ['director','defender'].includes(value?.role)&&Object.hasOwn(workLabels,value.kind)){
   const counts=quietWork[value.role]??={};
   counts[value.kind]=(counts[value.kind]||0)+1;
   if(panel.open&&tab===value.role)drawRole();
  }
  if(type==='status'&&live){activity=String(value||'').slice(0,140);update();}
  if(type==='defender-signal'&&value!=='modelChecked'&&!(value==='chatBlocked'&&privatePending)){signal=value;update();}
  if(type==='url'&&value&&value!=='about:blank'&&live)front(false);
 });
 api.profileSummary?.().then(p=>{profile=p;greeting();}).catch(()=>{});
 sync();greeting();status();motionLabel();
 if(!taskRunning&&(!activeChatId||by('messages').querySelector('.welcome')))front(true);
 update();
 window.addEventListener('resize',refresh);
 document.addEventListener('visibilitychange',refresh);

// One fixed painter, shared by the dedicated worker and compatibility path.
// No document state, tool data, model output or remote scripts go to the worker.
function createPainter(c){
 const draw=createFilaments(),g=c.getContext('2d');
 return ({w,h,d,t,px,py,forks})=>{
  const width=Math.round(w*d),height=Math.round(h*d);
  if(c.width!==width||c.height!==height){c.width=width;c.height=height}
  const r=Math.min(h*.394,w*.315);
  g.setTransform(d,0,0,d,0,0);g.clearRect(0,0,w,h);
  g.save();g.translate(w/2,h/2);g.scale(r,r);g.globalCompositeOperation='lighter';
  draw(g,t,px,py,forks,r);g.restore();
 };
}
function runPainter(factory){
 let draw;
 self.onmessage=({data})=>{
  if(data.surface){draw=factory(data.surface);self.postMessage('ready');return;}
  draw(data);
  self.postMessage('drawn');
 };
 self.postMessage('started');
}
let c=$('sky'),worker=null,busy=false,ready=false,local=null,timeout=null,transferred=false;
const sizeWatch=new ResizeObserver(refresh);
function localMode(){
 clearTimeout(timeout);
 worker?.terminate();worker=null;busy=ready=false;
 if(transferred){
  const fresh=c.cloneNode(false);
  sizeWatch.unobserve(c);
  c.replaceWith(fresh);c=fresh;transferred=false;
  sizeWatch.observe(c);
 }
 local=createPainter(c);
 refresh();
}
if(window.Worker&&window.OffscreenCanvas&&c.transferControlToOffscreen){
 // File origins cannot import a sibling worker. Bundle only these two
 // static functions. The UI still forbids inline scripts and eval.
 const url=URL.createObjectURL(new Blob([createFilaments.toString(),'\n(',runPainter.toString(),')(',createPainter.toString(),');'],{type:'text/javascript'}));
 try{
  worker=new Worker(url,{name:'Aster ribbons'});
  worker.onerror=localMode;
  worker.onmessageerror=localMode;
  worker.onmessage=({data})=>{
   if(!worker)return;
   if(data==='started'){
    try{
     const surface=c.transferControlToOffscreen();
     transferred=true;
     worker.postMessage({surface},[surface]);
    }catch{localMode();}
    return;
   }
   clearTimeout(timeout);
   if(data==='ready'){ready=true;refresh();return;}
   busy=false;
   if(needsPaint)refresh();
  };
  timeout=setTimeout(localMode,3000);
 }catch{localMode();}
 finally{URL.revokeObjectURL(url);}
}else localMode();

// Solve the critically damped spring in real time. Velocity survives
// reversals and pointer exit. Frame timing is independent of paint timing.
function spring(x,v,goal,dt,k){
 const e=Math.exp(-k*dt),u=v+k*(x-goal);
 return [goal+((x-goal)+u*dt)*e,(v-k*u*dt)*e];
}
let w=0,h=0,d=1,needsPaint=false;
function paint(now){
 frame=0;
 if(dirty){
  w=c.clientWidth;h=c.clientHeight;d=Math.min(2,devicePixelRatio||1);
  dirty=false;last=0;
 }
 const hidden=document.hidden||!w||!h;
 if(hidden||!motion){
  release();px=py=vx=vy=previous=0;c.style.transform='';
  if(hidden)return;
 }else{
  frame=requestAnimationFrame(paint);
  const dt=previous?Math.max(0,Math.min(now-previous,48)):16;
  if(previous)t+=dt*.00032;
  previous=now;
  if(pointer){
   const box=stage.getBoundingClientRect();
   if(box.width){
    // A soft limit avoids dead zones at the edges of the picture.
    xAim=Math.tanh((pointer.x-box.left-box.width/2)/Math.min(h*.57,box.width*.42));
    yAim=Math.tanh((pointer.y-box.top-h/2)/(h*.46));
   }
   pointer=null;
  }
  if(px!==xAim||py!==yAim||vx||vy){
   const k=(xAim||yAim) ? .031 : .018;
   [px,vx]=spring(px,vx,xAim,dt,k);[py,vy]=spring(py,vy,yAim,dt,k);
   if(Math.abs(px-xAim)+Math.abs(py-yAim)+60*(Math.abs(vx)+Math.abs(vy))<.0003){px=xAim;py=yAim;vx=vy=0;}
   c.style.transform=px||py?'perspective(900px) translate3d('+px*14+'px,'+py*11+'px,0) rotateX('+-py*10+'deg) rotateY('+px*12+'deg) rotateZ('+px*7+'deg)':'';
  }
 }
 // No queued paints. A slow renderer skips superseded samples instead
 // of replaying old mouse positions. The CSS transform runs at display rate.
 if(busy||(!ready&&!local)){if(!motion)needsPaint=true;return;}
 needsPaint=false;
 const following=px!==xAim||py!==yAim;
 const interval=following&&!local?1000/60:1000/30;
 if(motion&&last&&now-last<interval-1)return;
 last=!last||now-last>2*interval?now:last+interval;
 const state={w,h,d,t,px:px*.44,py:py*.44,forks};
 if(local)local(state);
 else{busy=true;timeout=setTimeout(localMode,3000);worker.postMessage(state);}
}
refresh();
sizeWatch.observe(c);
})();
