'use strict';
(()=>{
const el=id=>document.getElementById(id),api=window.fieldwork,dialog=el('aster-dialog');
const node=(tag,text,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n;};
const fmt=x=>Number(x).toLocaleString('en-US');
const pct=v=>v==null?'n/a':Math.round(v*100)+'%';
const seconds=v=>v!=null&&v<1000?v+'ms':v==null?'n/a':(v/1000).toFixed(1)+'s';
const notice=(s='',bad=false)=>{const box=el('hub-notice');box.hidden=!s;box.textContent=s;box.classList.toggle('bad',bad);
  if(bad&&s&&tab){
    const help=node('button',tab==='models'?'Troubleshoot connection':'See guide','guide-error');
    help.type='button';help.onclick=()=>window.dispatchEvent(new Event('aster-help-for-error'));box.append(help);
  }
};
const tidy=e=>String(e?.message||e).replace(/^Error invoking remote method '[^']+': (?:Error: )?/,'');
const handle=fn=>async(...args)=>{try{return await fn(...args);}catch(e){notice(tidy(e),true);}};
let state,scanId=0,benchmarkReport,tab='',wasFocused,busy=false;
const currentProfile=()=>state?.route?.pref;
const portOf=s=>{try{return new URL(s).port||'80';}catch{return s;}};
const stats=(base,items)=>{base.replaceChildren();for(const [k,v] of items){const tile=node('div');tile.append(node('span',k,'caps'),node('strong',v));base.append(tile);}};
const profiles=()=>{
  const box=el('active-profile'),p=state.route;
  box.replaceChildren();
  if(!p)box.append(node('strong','Waiting for a server'),node('p','Enter a port and choose Find models.'));
  else{
    box.append(node('strong',p.displayModel),node('small',p.endpoint),node('p',[p.provider,p.dialect].filter(Boolean).join(' / ')||'Local connection'),
      node('small',p.context?fmt(p.context)+' context ('+(p.contextSource||'estimated')+')':'Context unknown'),node('small',(p.slots?p.slots+' slot'+(p.slots>1?'s':''):'Slots unknown')+' / '+(p.pref.chatOnly?'Chat only':p.checked?.receipt==='verified'?'Tool sample verified':'Tools requested')));
    if(p.manual)box.append(node('small','Manual ID. Validated on first request.'));
  }
  renderChecks(p);
  const list=el('port-history');list.replaceChildren();
  if(!state.profiles.length)list.append(node('p','Connections you use will appear here.'));
  for(const pref of state.profiles){
    const b=node('button',null,'profile-row');b.append(node('strong',pref.id.split(/[/\\]/).at(-1)),node('small',pref.endpoint));
    b.title='Load these settings';b.onclick=()=>{fill(pref);notice('Profile loaded. Connect to switch.');};list.append(b);
  }
};
let checking=false;
function renderChecks(p){
  el('model-check-panel').hidden=!p;
  const output=el('model-check-results');output.replaceChildren();
  if(!p)return;
  const r=p.checked;
  const note=text=>output.append(node('small',text));
  if(p.advertised?.length)note('Server reports '+p.advertised.join(', ')+'.');
  if(!r){note('Up to three text checks and four disposable button images. No history or live tools.');return;}
  const labels={verified:'Verified',replied:'Replied',failed:'Failed',unclear:'Unconfirmed',off:'Disabled',unknown:'Untested',stream:'Streamed',buffered:'Buffered',timeout:'Timed out'};
  for(const [key,text] of [['chat','Exact reply'],['stream','Delivery'],['tools','Tool call'],['receipt','Read result']]){
    const row=node('div'),badge=node('b',labels[r[key]]||'Untested');badge.dataset.result=r[key];row.append(node('span',text),badge);output.append(row);
  }
  if(r.visualCheck){
    const {matched,total,tried}=r.visualCheck;
    const row=node('div'),badge=node('b',matched+' / '+total);
    badge.dataset.result=matched===total?'verified':'unclear';
    row.append(node('span','Button images'),badge);output.append(row);
    if(tried<total)note('Image check interrupted. Check vision support and the local model connection.');
  }
  if(r.protected)note('Defender stopped the text sample before it was sent.');
  else if(r.http)note('The server returned HTTP '+r.http+' for a sample request.');
  else if(r.chat==='failed'||r.chat==='timeout')note('Check the model ID or reconnect with streaming off.');
  else if(!p.pref.chatOnly&&r.receipt!=='verified')note('Tool use is unconfirmed. Try Conversation only or check the model template.');
  else note('Sample only. This does not test a live checkout.');
}
el('model-check').onclick=handle(async()=>{
  if(checking){await api.cancelModelCheck();return;}
  if(busy)return;
  checking=busy=true;el('model-check').textContent='Cancel check';el('port-connect').disabled=true;
  notice('Testing the connected model with synthetic data...');
  try{
    await api.checkModel();await refresh();profiles();notice('Check complete. See Active connection.');
  }finally{
    checking=busy=false;el('model-check').textContent='Check abilities';el('port-connect').disabled=false;
  }
});
function setModels(models,id){
  const select=el('port-model');select.replaceChildren();
  if(!models?.length)select.add(new Option('Discover on connect',''));
  else for(const m of models)select.add(new Option(m.name+(m.context?' / '+fmt(m.context):''),m.id));
  if(id&&models?.some(m=>m.id===id))select.value=id;
}
function manual(){el('port-id').hidden=!el('port-manual').checked;el('port-model').disabled=el('port-manual').checked;}
function fill(p){
  scanId++;el('port-address').value=p?.endpoint||el('endpoint').value||'8081';
  el('port-format').value=p?.dialect||'auto';el('port-context').value=p?.context||'';
  el('port-stream').checked=p?.stream!==false;el('port-manual').checked=!!p?.manual;el('port-chat').checked=!!p?.chatOnly;
  el('port-id').value=p?.id||'';
  const all=state.route?.endpoint===p?.endpoint?state.route?.models:null;
  setModels(all?.some(m=>m.id===p?.id)?all:p?.id?[{id:p.id,name:p.id}]:[],p?.id);
  manual();
}
const scan=handle(async()=>{
  const id=++scanId;
  notice('Checking the model list...');
  let found;
  try{found=await api.discoverModels({endpoint:el('port-address').value,dialect:el('port-format').value});}catch(e){if(id===scanId)throw e;return;}
  if(id!==scanId)return;
  const selected=el('port-model').value;
  if(found.dialect==='ollama'){el('port-format').value='ollama';el('port-address').value=found.endpoint;}
  setModels(found.models,selected);el('port-manual').checked=false;manual();
  notice(found.models.length+' model'+(found.models.length===1?'':'s')+' found on port '+portOf(found.endpoint)+'.');
});
el('port-manual').onchange=manual;
el('port-scan').onclick=scan;
el('port-address').oninput=()=>{scanId++;setModels([]);notice();};
el('port-format').onchange=()=>{
  scanId++;
  const input=el('port-address');
  if(input.value.endsWith('/api')&&['portable','qwen4','passthrough'].includes(el('port-format').value))input.value=input.value.slice(0,-4)+'/v1';
  notice();
};
el('port-address').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();scan();}};
document.querySelectorAll('[data-port]').forEach(b=>b.onclick=()=>{fill({endpoint:b.dataset.port,dialect:b.dataset.port==='11434'?'ollama':'auto'});scan();});
el('port-connect').onclick=handle(async()=>{
  if(busy)return;
  scanId++;
  const manual=el('port-manual').checked;
  const p={endpoint:el('port-address').value.trim(),id:manual?el('port-id').value.trim():el('port-model').value,manual,context:el('port-context').value,
    stream:el('port-stream').checked,dialect:el('port-format').value,chatOnly:el('port-chat').checked};
  busy=true;el('port-connect').disabled=true;notice('Connecting...');
  try{const r=await connectModel(false,p);if(!r)throw Error('Finish the current task before switching.');
    await refresh();fill(r.pref);profiles();notice(r.manual?'Manual profile selected. The first request will verify the ID.':'Connected to '+r.displayModel+'.');
  }finally{busy=false;el('port-connect').disabled=false;}
});
for(const service of ['strata','qwen'])el('stop-'+service).onclick=handle(async()=>{
  if(!await api.stopManaged(service))return;
  clearTimeout(connectionRetry);connected=false;el('dot').classList.remove('connected');
  el('connection-label').textContent='Choose a local model';el('model-stats').textContent='Disconnected';
  await refresh();profiles();notice('Launcher command returned. Aster is disconnected.');
});
let idleRevision=0;
async function idlePreference(change){
  const toggle=el('lab-idle'),detail=el('lab-idle-status'),rev=++idleRevision;
  toggle.disabled=true;
  try{
   const d=change===undefined?await api.genesis('growth-status'):await api.genesis('growth-auto',change);
   if(rev!==idleRevision)return;
   if(typeof d?.schedule?.on!=='boolean')throw Error('Unavailable');
   const plan=d.schedule;
   toggle.checked=plan.on;
   toggle.disabled=!!plan.stopped;
   const detailText=plan.stopped?'Emergency stop is active.':!plan.on?'Off. Saved learning is kept.':
    !d.learning?'On hold. Adaptive learning must be enabled.':(d.phase?.stage||plan.status||'Waiting for idle time')+' / '+plan.spent+(plan.cap==null?' model sessions in 24 hours (no limit)':' of '+plan.cap+' model sessions used in 24 hours');
   detail.textContent=detailText;
  }catch{
    if(rev!==idleRevision)return;
    if(change!==undefined){await idlePreference();notice('Unable to save idle learning. Check the current setting.',true);}
    else detail.textContent='Idle learning is unavailable.';
  }
}
el('lab-idle').onchange=()=>idlePreference(el('lab-idle').checked);
function displayLab(){
  idlePreference();
  const lab=state.lab;
  el('lab-mode').value=lab.mode;
  if(lab.unavailable)notice('Ledger unavailable. Learning is paused and the existing file was preserved.',true);
  const list=el('lab-results'),groups=lab.groups;list.replaceChildren();
  const n=groups.reduce((s,g)=>s+g.base.n+g.alt.n+g.served.n+g.holdout.n,0);
  stats(el('lab-totals'),[['Observed runs',fmt(n)],['Active trials',groups.filter(g=>g.state==='trial').length],['Promoted',groups.filter(g=>g.state==='promoted').length]]);
  if(!groups.length){
    const empty=node('div',null,'trial-empty');
    empty.append(node('h3','Waiting for the first measurable task'),node('p','Use the Unit harness for a calculation, research, code, a web interaction or an interactive build. Ordinary conversation stays out of the results.'));
    const b=node('button','Try a calculation','hub-text');b.onclick=()=>{dialog.close();compose('Calculate the total cost of 7 items at $23 each plus $18 shipping. Verify the result with the worksheet.');};empty.append(b);list.append(empty);
  }
  for(const g of groups){
    const item=node('article',null,'trial-card');
    const top=node('div',null,'hub-inline');top.append(node('h3',g.title+' / '+g.name),node('span',g.state,'lab-status'));item.append(top);
    item.append(node('small',(g.fingerprint===state.fingerprint?'Current model setup':'Other model setup')+' / '+g.fingerprint.slice(0,7)+' / '+g.reason));
    for(const [label,arm] of [['Original',g.base],[g.name,g.alt]]){
      const row=node('div',null,'trial-line'),bar=node('meter');bar.min=0;bar.max=1;bar.value=arm.rate||0;
      row.append(node('span',label),bar,node('strong',arm.n?pct(arm.rate):'--'),node('small',arm.passes+'/'+arm.n));item.append(row);
    }
    item.append(node('p',g.proof));
    const info=node('details',null,'trial-info');
    info.append(node('summary','Evidence and timing'),node('p',g.cue),
      node('p','Original vs alternative / median time '+seconds(g.base.medianMs)+' vs '+seconds(g.alt.medianMs)+' / mean tokens '+(g.base.meanTokens||'n/a')+' vs '+(g.alt.meanTokens||'n/a')),
      node('p','Lift '+(g.lift==null?'n/a':(g.lift*100).toFixed(1)+' points')+' / Fisher tail '+g.p.toFixed(3)+' / served '+g.served.passes+'/'+g.served.n+' / holdout '+g.holdout.passes+'/'+g.holdout.n));
    const trail=node('div',null,'run-trail');
    for(const r of g.recent){
      const dot=node('span',r.arm?'B':'A',r.pass?'passed':'miss');
      dot.title=(r.review?'Final check / ':'')+new Date(r.at).toLocaleString()+' / '+(r.pass?'met checks':'missed checks')+' / '+seconds(r.ms)+' / '+r.tokens+' tokens';
      trail.append(dot);
    }
    info.append(trail);
    const reset=node('button','Reset this group','hub-text');
    reset.onclick=handle(async()=>{if(!reset.dataset.confirm){reset.dataset.confirm='1';reset.textContent='Confirm removal of this group';return;}
      state.lab=await api.labUpdate('reset',g.key);displayLab();home();});
    info.append(reset);item.append(info);list.append(item);
  }
}
el('lab-mode').onchange=handle(async()=>{try{state.lab=await api.labUpdate('mode',el('lab-mode').value);notice('Strategy mode saved.');home();}finally{el('lab-mode').value=state.lab.mode;}});
function copy(obj){return api.copy(JSON.stringify(obj,null,2)).then(()=>notice('Copied to clipboard.'));}
el('lab-copy').onclick=handle(()=>copy(state.lab));
el('bench-copy').onclick=handle(()=>copy(benchmarkReport));
const fields={math:'Math',source:'Source',seats:'Seats'};
let previousTest=null;
el('bench-suite').onchange=()=>{
  const full=el('bench-suite').value==='field';
  for(const item of el('bench-size').options){
    const count=Number(item.value);
    item.textContent=count+' pair'+(count===1?'':'s')+(full?' each':'')+' / '+(full?6:2)*count+' runs';
  }
  if(full)el('bench-size').value='1';
};
function fieldReport(r,out){
  const totals=node('div',null,'hub-stats');
  stats(totals,[['Verified',r.passed+' / '+r.total],['Wall time',seconds(r.totalMs)],['Each task',r.pairs+' pairs']]);
  out.append(totals);
  for(const result of r.results){
    const line=node('div',null,'bench-row');
    line.append(node('strong',fields[result.name]),node('span','Original '+result.original.passes+'/'+r.pairs),
      node('span',result.variant+' '+result.alternative.passes+'/'+r.pairs),
      node('small',seconds(result.original.meanMs)+' / '+seconds(result.alternative.meanMs)));
    out.append(line);
  }
  if(previousTest?.pairs===r.pairs){
    const d=r.passed-previousTest.passed;
    out.append(node('p','Previous run on '+previousTest.model+' verified '+previousTest.passed+' of '+r.total+' in '+seconds(previousTest.totalMs)+'. Change '+(d>0?'+':'')+d+' passes.'));
  }
  previousTest={model:r.model,pairs:r.pairs,passed:r.passed,totalMs:r.totalMs};
  out.append(node('p','Fixed offline cases with both policies. These checks do not establish general accuracy on live websites.','hub-tip'));
}
el('bench-go').onclick=handle(async()=>{
  notice();el('bench-go').disabled=true;el('bench-stop').hidden=false;el('bench-copy').hidden=true;
  const out=el('bench-results');out.replaceChildren();el('bench-progress').textContent='Preparing first pair...';
  try{
    const r=await api.runBenchmark(Number(el('bench-size').value),el('bench-suite').value);benchmarkReport=r;
    el('bench-progress').textContent=r.model+' / seed '+r.seed;
    if(r.suite==='field')fieldReport(r,out);
    else{
    const totals=node('div',null,'hub-stats');
    stats(totals,[['Original',r.baseline.passes+' / '+r.pairs],[r.variant,r.alternative.passes+' / '+r.pairs],['Change',Math.round((r.alternative.passes-r.baseline.passes)/r.pairs*100)+' pts']]);
    out.append(totals);
    }
    for(const r0 of r.rows){
      const row=node('div',null,'bench-row');
      row.append(node('span',(fields[r0.suite]||'Pair')+' '+r0.pair),node('strong',r0.arm==='alternative'?r0.variant||r.variant:'Original'),node('small',seconds(r0.ms)+' / '+(r0.tokens?fmt(r0.tokens)+' tok':'no token data')),node('span',r0.pass?'Passed':r0.reason,r0.pass?'positive':'negative'));out.append(row);
    }
    el('bench-copy').hidden=false;
  }catch(e){el('bench-progress').textContent='';throw e;}
  finally{el('bench-go').disabled=false;el('bench-stop').hidden=true;}
});
el('bench-stop').onclick=handle(()=>api.stopBenchmark());
function home(){
  const route=state.route;
  if(!route){el('home-model').textContent='Connect a model';el('aster-port-label').textContent='';el('home-connection').textContent='Choose your local port';}
  if(route){
    el('home-model').textContent=route.displayModel||route.model||'Local model';
    el('aster-port-label').textContent=portOf(route.endpoint);
    el('home-connection').textContent=(route.pref?.chatOnly?'Chat only':route.provider||'Local API')+' / '+portOf(route.endpoint)+(Number.isFinite(route.context)?' / '+fmt(route.context)+' ctx':'');
  }
  const n=state.lab.groups.reduce((s,g)=>s+g.base.n+g.alt.n+g.served.n+g.holdout.n,0);
  el('aster-score').textContent=n?fmt(n):'';
  el('home-trials').textContent=n?fmt(n)+' measured run'+(n===1?'':'s'):'No trials yet';
  el('home-state').textContent=({adaptive:'Adaptive',freeze:'Frozen',off:'Original only'})[state.lab.mode]+' / '+state.lab.groups.filter(x=>x.state==='promoted').length+' promoted';
}
async function refresh(){state=await api.asterStatus();home();}
const controls=(action='status',param)=>api.asterControls(action,param);
let activeControls;
const checkRow=(box,title,note,name,checked)=>{
  const label=node('label',null,'a-switch'),words=node('span');
  const input=node('input');input.type='checkbox';input.checked=checked;input.id='shield-'+name;
  words.append(node('strong',title),node('small',note));label.append(input,words);box.append(label);
  input.onchange=handle(async()=>{
    input.disabled=true;notice();
    try{const s=await controls('option',{name,value:input.checked});if(tab==='privacy'||tab==='cartridges')paintControls(s);}
    catch(e){input.checked=!input.checked;throw e;}finally{input.disabled=false;}
  });
};
const paintControls=s=>{
  activeControls=s;
  const {privacy:p,defender:d,routing:r}=s;
  if(tab==='privacy'){
    const c=p.count;
    el('shield-state').textContent=(p.tracking?fmt(p.builtIn)+' built-in domains plus path and cosmetic rules':'Tracker blocking off in Sites')+'  /  '+(p.signals?'GPC and DNT on':'Privacy signals off')+'.';
    stats(el('shield-totals'),[['Requests blocked',fmt(c.blocked)],['Cookies filtered',fmt(c.reads+c.writes)],['Links cleaned',fmt(c.links)]]);
    const box=el('shield-switches');box.replaceChildren();
    checkRow(box,'Isolate third-party cookies',fmt(c.reads)+' outgoing headers, '+fmt(c.writes)+' incoming cookies and '+fmt(c.referrers)+' cross-site referrers trimmed.','cookies',p.options.cookies);
    checkRow(box,'Block tracking pixels and beacons',fmt(c.pixels||0)+' likely signals blocked this session, including requests to the current site. Follows tracker blocking and site pauses.','pixels',p.options.pixels!==false);
    checkRow(box,'Reduce device fingerprinting',fmt(c.hints||0)+' detailed device headers removed. Limits CPU, browser and GPU details on new pages. Reload after changes.','devices',p.options.devices!==false);
    checkRow(box,'Clean tracking links','Remove common click IDs and campaign tags on eligible page visits. Uses the tracker setting.','links',p.options.links);
    checkRow(box,'Extended protection',(p.extra?fmt(p.extra)+' domains cached on '+new Date(p.updated).toLocaleDateString()+'. ':'')+'Fetch HaGeZi Light from jsDelivr weekly. No browsing history is sent.','subscribe',p.options.subscribe);
    if(p.options.subscribe){
      const refreshList=node('button',p.busy?'Updating filters...':'Check for updates','hub-text');refreshList.disabled=p.busy;
      refreshList.onclick=handle(async()=>{refreshList.disabled=true;const data=await controls('filters');if(tab==='privacy')paintControls(data);});box.append(refreshList);
    }
    if(p.error)box.append(node('p',p.error,'negative'));
  }
  if(tab==='cartridges'){
    el('card-id').textContent=d.id;el('card-lineage').textContent=d.lineage+' / Generation '+d.generation+' / Stage '+d.stage;
    el('card-badge').textContent=d.quarantined?'Quarantined':d.valid?'Chain intact':'Check chain';
    stats(el('card-stats'),[['Director scored',fmt(d.scored)],['Auto-upgrades',fmt(d.auto||0)],['Portable strategies',fmt(d.portable)]]);
    const box=el('card-mode');box.replaceChildren();
    checkRow(box,'Automatic Protector graduation','Requires adaptive learning, a calibrated Defender, intact chain and verified task. Off and dismissed choices are respected.','graduate',p.options.graduate);
    el('card-health').textContent='Defender / '+d.mode+'  •  '+(d.mode==='observe'?d.summary:d.observed+' observed runs.')+' '+d.suggestions+' strategy suggestions saved.';
    el('card-forget').hidden=!d.suggestions;
    el('card-export').disabled=!d.valid||d.quarantined;
  }
};
el('shield-reload').onclick=handle(async()=>paintControls(await controls()));
el('card-export').onclick=handle(async()=>{
  const saved=await api.unitPipPartridgeExport({coreOnly:true,name:'Aster core'});
  if(!saved.cancelled)notice(saved.ok?'Signed core saved. Key fingerprint '+saved.summary.signer:saved.error,!saved.ok);
});
el('card-forget').onclick=handle(async()=>{paintControls(await controls('clear-hints'));notice('Suggestions cleared. Existing local trials are unchanged.');});
el('card-inspect').onclick=handle(async()=>{
  const box=el('card-preview');box.hidden=true;box.replaceChildren();notice();
  const x=await controls('inspect');if(!x||tab!=='cartridges')return;
  box.hidden=false;box.append(node('strong',x.id+' / '+x.lineage+' / Gen '+x.generation));
  box.append(node('p',x.seal?'Signed by key '+x.seal.signer+'. Verify this fingerprint with the sender.':'Unsigned legacy cartridge. Confirm its origin before importing.'));
  box.append(node('p',x.rules+' candidate rules / '+x.lessons+' lessons / '+x.strategies.length+' portable strategies.'));
  for(const w of x.warnings)box.append(node('p',w,'negative'));
  for(const entry of x.strategies)box.append(node('p',entry.family.replaceAll('_',' ')+' / '+entry.alternative+' vs '+entry.base+' passes in '+entry.n+' trials per arm.'));
  if(x.seal&&x.strategies.length){
    const use=node('button','Try strategies locally','hub-primary');box.append(use);
    box.append(node('p','Use only built-in strategy IDs for new trials. Your Defender and local results stay unchanged.'));
    use.onclick=handle(async()=>{paintControls(await controls('try',{id:x.seal.id}));use.disabled=true;notice('Suggestions saved. Only your local trials can promote a strategy.');});
  }
});

const portraitPanel=window.createDefenderPanel();
let portraitTimer,portraitRequest=0;
el('dv-export').onclick=handle(async()=>{
  const ok=await controls('export-view');
  if(ok)notice('Offline snapshot saved. It includes local performance summaries only.');
});
async function loadPortrait(){
  const n=++portraitRequest;
  const data=await controls('portrait');
  if(n===portraitRequest&&tab==='defender'&&dialog.open)portraitPanel.paint(data);
}

const open=handle(async which=>{
  if(!dialog.open){
    if(!el('sites-modal').hidden||!el('visual-lightbox').hidden)return;
    if(dialog.hasAttribute('data-opening'))return;
    wasFocused=document.activeElement;
    dialog.setAttribute('data-opening','');
    try{
      await api.setOverlayOpen(true);
      dialog.showModal();
    }catch(e){
      api.setOverlayOpen(el('guide-dialog').open||!el('sites-modal').hidden||!el('visual-lightbox').hidden).catch(()=>{});
      throw e;
    }finally{dialog.removeAttribute('data-opening');}
  }
  tab=which;notice();
  el('hub-heading').textContent=({models:'Models',lab:'Strategy lab',bench:'Benchmark',defender:'Defender',privacy:'Privacy',cartridges:'Cartridges'})[which];
  for(const section of ['models','lab','bench','defender','privacy','cartridges'])el('hub-'+section).hidden=section!==which;
  for(const b of dialog.querySelectorAll('[data-hub]'))b.setAttribute('aria-pressed',String(b.dataset.hub===which));
  el('hub-body').scrollTop=0;
  await refresh();
  if(tab!==which)return;
  if(which==='models'){fill(currentProfile()||state.profiles[0]);profiles();el('port-address').focus();el('port-address').select();}
  if(which==='lab')displayLab();
  window.defenderCompanion.open(which);window.genesisView?.open(which);
  if(which==='defender'){
    portraitPanel.reset();
    if(tab===which)await loadPortrait();
  }
  if(['privacy','cartridges'].includes(which)){
    el('card-preview').hidden=true;
    const fresh=await controls();if(tab===which)paintControls(fresh);
  }
});
window.openDefenderStudies=async()=>{await open('defender');window.genesisView?.studies?.();};
for(const name of ['models','lab','bench','defender'])el('aster-'+name).onclick=()=>open(name);
document.querySelectorAll('[data-hub]').forEach(b=>b.onclick=()=>open(b.dataset.hub));
el('hub-close').onclick=()=>dialog.close();
dialog.onclose=()=>{window.defenderCompanion.open(null);window.genesisView?.open(null);api.setOverlayOpen(el('guide-dialog').open||!el('sites-modal').hidden||!el('visual-lightbox').hidden).catch(()=>{});wasFocused?.focus?.();};
dialog.onclick=e=>{if(e.target===dialog){const b=dialog.getBoundingClientRect();if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)dialog.close();}};
el('connection-label').onclick=()=>open('models');
api.onEvent(({type,value})=>{
  if(dialog.open&&tab==='lab'&&!el('lab-idle').disabled&&['education','genesis-idle','task-running'].includes(type))idlePreference();
  if(type==='unit-pip'&&value){
    if(value.mode)el('dv-nav').textContent=value.mode;
    if(dialog.open&&tab==='defender'&&!portraitTimer)portraitTimer=setTimeout(()=>{portraitTimer=null;if(dialog.open&&tab==='defender')loadPortrait().catch(()=>{});},900);
  }
  if(type==='aster-benchmark')el('bench-progress').textContent='Run '+(value.done+1)+' of '+value.total+' / '+(value.arm==='alternative'?'Alternative':'Original');
  if(type==='strategy-result'||type==='task-running'&&!value)refresh().then(()=>{if(dialog.open&&tab==='lab')displayLab();}).catch(()=>{});
});
window.addEventListener('aster-connected',()=>refresh().catch(()=>{}));
window.addEventListener('keydown',e=>{
  if(el('guide-dialog').open||!(e.ctrlKey||e.metaKey)||!e.shiftKey)return;
  const key=e.key.toLowerCase();
  if(key==='m'||key==='l'){e.preventDefault();open(key==='m'?'models':'lab');}
});
function compose(text){const box=el('prompt');box.value=text;box.dispatchEvent(new Event('input'));box.focus();}
function welcome(){
  const w=el('messages').querySelector('.welcome');if(!w||w.dataset.built)return;w.dataset.built=1;
  w.replaceChildren(node('span','NEW CHAT','caps'),node('strong','What should we work on?'),node('p','Start with an idea, a file, or the page beside you.'));
  const cues=[
    ['Research','Compare two sources','Compare these two sources. Read each original, quote the key evidence, and explain where they differ.\\n'],
    ['Build','Create an interactive page','Build a standalone interactive HTML page. Preview it, test the main interaction, and check the console before saving.\\n'],
    ['Analyze','Check a calculation','Calculate the following. Verify the result with the worksheet and show the units.\\n']
  ];
  const choices=node('div',null,'aster-suggestions');
  for(const [label,note,prompt] of cues){
    const b=node('button');b.append(node('b',label),node('span',note),node('i','↗'));b.onclick=()=>compose(prompt.replace(/\\n/g,'\n'));choices.append(b);
  }
  const first=node('button','Quick start and help  ·  F1','welcome-guide');first.type='button';
  const head=node('div',null,'welcome-head');
  head.append(w.firstElementChild,first);w.prepend(head);w.append(choices);
}
new MutationObserver(welcome).observe(el('messages'),{childList:true});welcome();
const navigate=url=>{el('url').value=url;el('urlform').requestSubmit();};
el('home-search').onsubmit=e=>{e.preventDefault();const q=el('home-query').value.trim();if(q)navigate(/^https?:\/\//i.test(q)?q:/^[a-z0-9.-]+\.[a-z]{2,}(?:\/\S*)?$/i.test(q)?'https://'+q:'https://duckduckgo.com/?q='+encodeURIComponent(q));};
document.querySelectorAll('[data-page]').forEach(b=>b.onclick=()=>navigate(b.dataset.page));
// A field of thin elliptical orbits, with the same eightfold rhythm as the app mark.
const ns='http://www.w3.org/2000/svg';
function svg(parent,name,attrs){const s=document.createElementNS(ns,name);for(const [k,v] of Object.entries(attrs))s.setAttribute(k,v);parent.append(s);return s;}
const sky=svg(el('orbit'),'svg',{viewBox:'0 0 520 216',fill:'none'});
for(let i=0;i<72;i++){
  const u=i*Math.PI/36,x=260+103*Math.cos(u),y=108+28*Math.sin(2*u);
  const a=-26+50*Math.cos(u+.9),ry=25+10*Math.sin(u);
  svg(sky,'ellipse',{cx:x,cy:y,rx:79,ry,transform:'rotate('+a+' '+x+' '+y+')',stroke:'hsl('+(161+62*(1+Math.sin(u))/2)+' 66% 68%)','stroke-width':.94,opacity:.64});
}
for(const [x,y,r] of [[63,87,2],[433,156,2.4],[309,17,1.4],[380,49,3],[213,185,2],[109,144,1.2]])svg(sky,'circle',{cx:x,cy:y,r,fill:'currentColor'});
refresh().catch(()=>{});
})();
