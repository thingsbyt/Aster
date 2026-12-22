(function(){
'use strict';
const $=id=>document.getElementById(id);
const set=(id,txt)=>{if($(id).textContent!==txt)$(id).textContent=txt};
let frame,source='',filename='',serial=0,coach,reading,controls={},keys=[],lastCodes=[],lastSeen=0,paintTime=0;
let suspended=false,active=false,auto=false,scan='',lastMap='',lastDecision=null,firstReading=false,started=0;
// Consent is local to this Arcade window. The parent only tracks the
// controls it already sends to the game. Direct play uses the frame port.
let watch=false,observer=null,watchReady=false,demoCodes=[];
let pilot=null,pilotReady=false;
const manual=new Set(),taps=new Set();
const wiring=globalThis.GameWiring?.mount($('wires'));
const names={ArrowLeft:'←',ArrowRight:'→',ArrowUp:'↑',ArrowDown:'↓'};
const label=k=>names[k]||k.replace(/^Key|^Digit/,'');
const hint=txt=>set('hint',txt);
function send(codes){
  const changed=codes.join(' ')!==lastCodes.join(' ');
  if(frame&&(changed||!codes.length&&lastCodes.length))frame.contentWindow?.postMessage({type:'pip-keys',codes},'*');
  lastCodes=codes;
  if(changed)highlight(codes);
}
function highlight(codes){
  for(const el of $('keys').children)el.classList.toggle('down',codes.includes(el.dataset.code));
}
function watchDisplay(){
  const btn=$('watch');
  btn.disabled=!watch&&!keys.length;
  btn.setAttribute('aria-pressed',String(watch));
  btn.classList.toggle('live',watchReady);
  btn.title=watch?'Turn off learning from your play in this window':$('watchInfo').textContent;
  $('lamp').classList.toggle('learning',watchReady);
}
function endWatch(){
  observer?.stop();observer=null;watchReady=false;
  taps.clear();demoCodes=[];highlight(lastCodes);
  watchDisplay();
}
function beginWatch(focusGame=false){
  if(!watch||active||observer||!frame||!keys.length||!reading||document.hidden)return;
  const initialFocus=document.activeElement;
  const pending=observer=GameSenses.watch(frame,controls,reason=>{
    if(reason==='escape'){toggleWatch(false);return}
    taps.clear();demoCodes=[];highlight(lastCodes);coach.stop();
  });
  watchDisplay();
  hint('Connecting to game controls. Esc cancels.');
  pending.ready.then(ready=>{
    if(observer!==pending)return;
    if(!ready){
      watch=false;stop('Watch me unavailable');
      hint('The game did not connect. Watch me is off. You can still play.');return;
    }
    watchReady=true;watchDisplay();
    // Retain the sensor timestamp so stale scenes cannot get credit.
    coach.observe(reading,controls,lastSeen,[]);
    if(focusGame&&!manual.size&&!document.hidden&&!$('sheet').open&&document.activeElement===initialFocus)frame.focus();
    hint('Watching mapped game controls in this window, including the next game. Esc turns it off.');
    draw(reading,null,performance.now(),true);
  });
}
function toggleWatch(on){
  watch=on;
  if(!active||on){
    stop('Your turn',true);
  }else {watchDisplay();send([]);connectPilot()}
  if(!on)hint(active?'Watch me off. Pip has the controls.':'Watch me off. Play freely or let Pip play.');
}
// Clicking a shell control must not blur a focused game. Many games
// legitimately open pause menus on blur. Keep actual window blur intact.
for(const el of [$('pilot'),$('handoff'),$('watch'),$('circuit'),$('loop').parentElement]){
  el.addEventListener('mousedown',e=>{
    if(e.button===0&&frame&&document.activeElement===frame)e.preventDefault();
  });
}
function detachPilot(){
  pilot?.stop();pilot=null;pilotReady=false;
}
function connectPilot(){
  detachPilot();
  if(!active||!frame||!keys.length)return;
  const pending=pilot=GameSenses.pilot(frame,controls,reason=>{
    if(pilot!==pending||!active)return;
    if(reason==='escape')watch=false;
    stop('Your turn');
    if(!observer)hint(reason==='escape'?'Pip stopped. Watch me is off.':'Your turn. Select Let Pip play to hand it back.');
  },watch);
  pending.ready.then(connected=>{
    if(pilot!==pending||!active)return;
    if(!connected){
      stop('Controls unavailable');hint('Could not connect to the keyboard controls. Reload the game or play manually.');return;
    }
    pilotReady=true;
  });
}
function mode(on){
  detachPilot();
  endWatch();manual.clear();send([]);coach?.stop();lastDecision=null;
  active=on;auto=false;suspended=false;
  $('slot').classList.toggle('watching',active);
  $('pilot').blur();
  $('lamp').classList.toggle('lit',active);
  set('pilot',on?'Stop Pip':'Let Pip play');
}
function start(){
  if(!coach||!reading||!keys.length)return;
  mode(true);connectPilot();
  hint(watch?'Pip is playing. Take over to teach her again. Esc stops both.':'Pip has the controls. Press Esc to stop or use a movement key to take over.');
}
function stop(reason,focusGame=false){
  mode(false);set('intent',reason||'Your turn');set('explain','Select Watch me to teach Pip your moves.');
  beginWatch(focusGame);
  if(focusGame&&!observer)frame?.focus();
  if(reading&&coach)draw(reading,null,performance.now(),true);
}
function resetReadout(){
  for(const id of ['metrics','rounds','mapping','persistence','explain'])set(id,'');
  $('keys').replaceChildren();set('source','Scanning');set('phase','Loading');set('intent','Reading controls');set('watchState','');
  $('demonstrations').hidden=true;watchDisplay();
  for(const id of ['examples','contexts','imitations'])set(id,'0');
  set('lessons','0');set('positive','0');set('curiosity','-');set('last','Waiting for a score or health change.');
  $('vision').getContext('2d').clearRect(0,0,288,162);
}
function htmlFor(game){
  // The guest never gains the shell's origin or access to Electron.
  const nonce='cGlwQXJjYWRlVjE=';
  const hook='<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'nonce-'+nonce+'\'; style-src \'nonce-'+nonce+'\'; img-src data: blob:; media-src data: blob:; font-src data:; base-uri \'none\'; form-action \'none\'; frame-src \'none\'">'+
    '<script nonce="'+nonce+'">('+GameSenses.install.toString()+')();('+GameContract.install.toString()+')();<\/script>';
  let html=game.replace(/<(script|style)(?=[\s>])/gi,(_,tag)=>'<'+tag+' nonce="'+nonce+'"');
  const head=html.match(/<head(?:\s[^>]*)?>/i)||html.match(/<!doctype[^>]*>/i);
  const at=head?head.index+head[0].length:0;
  return html.slice(0,at)+hook+html.slice(at);
}
function mapping(s){
  if(s.standard)return s.controls;
  if(!scan){
    scan=GameControls.detect(source,s.text);
    const roles={};
    for(const k of scan.keys)if(!roles[k.role]&&k.confidence>=.5)roles[k.role]=k.code;
    controls=GameContract.keys(roles);
  }
  return controls;
}
function showMap(map){
  const tag=JSON.stringify(map);if(tag===lastMap)return;
  if(lastMap){detachPilot();endWatch();release();coach.stop()}
  controls=map;lastMap=tag;keys=[...new Set(Object.entries(map).filter(([r])=>r!=='pause').map(([,v])=>v))];
  $('keys').replaceChildren();
  for(const code of keys){
    const el=document.createElement('kbd');el.textContent=label(code);el.dataset.code=code;
    el.title=Object.keys(controls).filter(r=>controls[r]===code).join(' / ');el.setAttribute('aria-label',el.title+' '+code);
    $('keys').append(el);
  }
  if(!keys.length)set('keys','No keyboard controls detected.');
  set('mapping',reading.standard?'Declared':'Inferred');
  $('pilot').disabled=!keys.length;
  watchDisplay();
  if(firstReading){if(active)connectPilot();else beginWatch()}
}
async function load(game,name,play){
  const seq=++serial;
  mode(false);frame?.remove();frame=coach=reading=null;scan=lastMap='';controls={};keys=[];firstReading=false;
  source=game;filename=name;auto=play&&!watch;resetReadout();
  $('pilot').disabled=true;set('title',name.replace(/\.html?$/i,''));hint('Looking for a game interface or keyboard instructions...');
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(game));
  if(seq!==serial)return;
  const id='g'+Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
  coach=GameCoach.create({id});
  frame=document.createElement('iframe');
  frame.setAttribute('sandbox','allow-scripts');frame.setAttribute('referrerpolicy','no-referrer');
  frame.title='Game - '+name;frame.srcdoc=htmlFor(game);
  started=lastSeen=performance.now();$('slot').replaceChildren(frame);
}
async function open(file){
  if(!file)return;
  if(!/\.html?$/i.test(file.name)||file.size>32*1024*1024){hint('Choose one self-contained HTML file up to 32 MB.');return}
  try{await load(await file.text(),file.name,true)}catch{hint('Could not open that game. Try an offline HTML file.')}
}
function mini(s){
  const ctx=$('vision').getContext('2d');
  ctx.fillStyle='#090f1a';ctx.fillRect(0,0,288,162);
  if(s.pixels.length){
    for(let i=0;i<576;i++){
      const v=s.pixels[i];ctx.fillStyle='rgb('+Math.floor(v*.5)+','+v+','+Math.floor(v*.87)+')';
      ctx.fillRect(i%32*9,Math.floor(i/32)*9,8,8);
    }
  }else{
    ctx.fillStyle='#43526c';
    for(let i=12;i<288;i+=24)for(let j=10;j<162;j+=24)ctx.fillRect(i,j,2,2);
  }
  for(const b of [...s.objects,s.player]){
    if(!b)continue;
    ctx.fillStyle=b===s.player?'#7affcb':b.kind==='goal'?'#ffd268':'#ff786f';
    const size=b===s.player?17:11;
    ctx.fillRect(b.x*288-size/2,b.y*162-size/2,size,size);
  }
}
function draw(s,d,now,force=false){
  if(!force&&now-paintTime<68)return;
  paintTime=now;
  const report=coach.brain.report(),{rows,progress}=report;
  const demo=coach.demo();
  wiring?.update({reading:s,controls,playing:active,decision:d,report,demonstration:watchReady?demoCodes:null});
  mini(s);
  set('phase',(active?'Pip / ':watchReady?'Watch / ':'')+s.phase);
  $('demonstrations').hidden=!watch&&!demo.examples;
  set('examples',String(demo.examples));set('contexts',String(demo.contexts));set('imitations',String(demo.used));
  set('watchState',watchReady?'Watching':observer?'Connecting':watch?(active?'On takeover':'Waiting'):'Off');
  set('demoLast',active&&demo.used?demo.transferred+' adapted / '+demo.gains+' gains / '+demo.losses+' setbacks':demo.last?'Last change during your play / '+demo.last:demo.examples?'Repeat moves in similar situations to teach Pip.':'Use a movement or action key while playing.');
  set('source',s.standard?'PipGame v1':s.pixels.length?'Screen + HUD':'Page sensors');
  const metrics=Object.entries(s.metrics).filter(([k])=>k!=='level'||!('points' in s.metrics)).map(([k,v])=>k+' '+v).slice(0,4);
  if(typeof s.actionReady==='boolean')metrics.push(s.reaction?'React now':s.charge>0?'Charge '+Math.round(s.charge*100)+'%':s.actionReady?'Ready':'Reloading');
  set('metrics',(s.player?'Player located':s.pixels.length?'Coarse motion':'Text only')+'  /  '+(s.objects.length?s.objects.length+' objects':s.pixels.length?'32 x 18':'no objects')+'\n'+(metrics.join('   ')||'No score signal'));
  if(observer&&!watchReady){
    set('intent','Connecting controls');set('explain','Waiting for the game.');
  }else if(watchReady){
    const inRound=['playing','unknown'].includes(s.phase);
    const mapped=['left','right','up','down','action'].some(k=>controls[k]&&controls[k]!==controls.pause);
    set('intent',demo.available&&mapped?'Watching your moves':'Watching controls');
    set('explain',!inRound?'Start or resume a round to teach Pip.':!mapped?'No movement or action control found.':
      !demo.available?'No readable playfield yet. Pip needs a player, objects or canvas contrast.':
      demo.examples+' examples / '+(demo.action.length?demo.action.join(' + '):'Waiting for a move'));
    highlight(demoCodes);
  }else if(d){
    set('intent',d.reason);
    const t=d.timing||d.trial;
    set('explain',d.imitation?(demo.source==='similar'?'Similar state':'Same state')+' / '+demo.used+' frames reused':d.timing?d.timing.arm+' / '+d.scoring+' of '+d.cycles+' cycles scored':t?t.arm+'  /  '+t.reason+'  /  '+Math.round(100*t.estimate)+'% expected':'Checking the game state');
    if(d.event)set('last','Last outcome  /  '+d.event);
    if(d.rounds)set('rounds',d.wins+' wins / '+d.rounds+' rounds');
  }
  set('persistence',report.persistent?'Local memory':'This session');
  set('lessons',String(progress.observations));set('positive',String(rows.reduce((n,r)=>n+r.ok,0)));
  const known=rows.filter(r=>r.n);
  const interest=d?.trial?known.find(r=>r.arm===d.trial.arm&&r.signals.join()===d.trial.signals.join()):null;
  const novelty=interest||known.sort((a,b)=>b.priority-a.priority)[0];
  set('curiosity',novelty?Math.round(100*novelty.priority/2)+'%':'-');
  $('curiosity').title=novelty?novelty.arm+' / prediction error + uncertainty, divided by two':'Waiting for an outcome';
}
window.addEventListener('message',e=>{
  if(!frame||e.source!==frame.contentWindow||!coach||!e.data)return;
  if(e.data.type==='pip-invalid'){
    watch=false;
    stop('Interface needs repair');hint('The game supplied an invalid PipGame interface. Use Make a game to check the format.');return;
  }
  const now=performance.now();
  if(firstReading&&now-lastSeen<38)return;
  const s=GameContract.sanitize(e.data);if(!s)return;
  lastSeen=now;reading=s;showMap(mapping(s));
  if(suspended&&active){suspended=false;hint('Game readings resumed. Press Esc to stop Pip.')}
  if(suspended&&!active){suspended=false;beginWatch()}
  if(!firstReading){
    firstReading=true;paintTime=-Infinity;
    set('intent',keys.length?'Ready to play':'Manual play only');
    set('explain',s.standard?'The game shares its playfield.':'Reading key labels and visible changes.');
    if(!keys.length)hint('No supported keys found. Play manually or add the PipGame interface.');
    else if(auto)start();
    else if(watch)beginWatch(true);
    else hint('Drop a single HTML game here, or let Pip play StarSkiff. Esc stops her.');
  }
  if(active&&!keys.length)stop('Controls unavailable');
  if(active&&!pilotReady)return;
  if(active){
    lastDecision=coach.drive(s,controls,now,$('loop').checked);
    if(lastDecision.stop){
      const reason=lastDecision.reason;
      draw(s,lastDecision,now,true);stop(reason);hint(reason==='Round finished'?'Round complete. Turn on Repeat rounds to keep practicing.':'Resume in the game, then select Let Pip play.');return;
    }
    send(lastDecision.codes);
  }else if(watchReady&&!$('sheet').open&&!document.hidden&&document.hasFocus()){
    demoCodes=[...new Set([...manual,...taps,...observer.read()])];
    taps.clear();
    coach.observe(s,controls,now,demoCodes);
  }
  draw(s,lastDecision,now);
});
setInterval(()=>{
  const now=performance.now();
  if(active&&!suspended&&now-lastSeen>1600){suspended=true;send([]);coach.stop();lastDecision=null;draw(reading,null,now,true);set('intent','Waiting for readings');hint('Keys released. Pip resumes when the game responds.')}
  if(observer&&now-lastSeen>1600){suspended=true;endWatch();release();coach.stop();draw(reading,null,now,true);set('intent','Waiting for readings');hint('Watching paused until the game responds.')}
  if(frame&&!firstReading&&now-started>6500){set('intent','No game data');hint('This file may need external assets or a different game interface.')}
},600);
$('open').onclick=()=>$('file').click();
$('file').onchange=e=>{open(e.target.files[0]);e.target.value=''};
$('pilot').onclick=()=>{if(active){stop('Pip stopped');if(!observer)hint('The game keeps running. Select Take over to play.')}else start()};
$('handoff').onclick=()=>{stop('Your turn',true);if(!observer)hint('Control the game with its keys. Select Watch me to teach Pip.')};
$('watch').onclick=()=>toggleWatch(!watch);
$('sample').onchange=()=>{
  const play=$('sample').value;$('sample').value='';
  if(play==='stars')load(PipSample,'StarSkiff.html',false);
  if(play==='foil')load(FoilSample,'Foilwick.html',true);
};
$('refresh').onclick=()=>load(source,filename,active);
$('circuit').onclick=()=>{
  const zoom=document.querySelector('main').classList.toggle('zoom');
  $('circuit').setAttribute('aria-label',(zoom?'Shrink':'Expand')+" Pip's live wiring");
  set('enlarge',zoom?'↙':'⤢');
};
function drag(active){$('drop').hidden=!active;document.body.classList.toggle('drag',active)}
window.addEventListener('dragover',e=>{e.preventDefault();drag(true)});
window.addEventListener('dragleave',e=>{if(!e.relatedTarget)drag(false)});
window.addEventListener('drop',e=>{e.preventDefault();drag(false);open(e.dataTransfer.files[0])});
window.addEventListener('keydown',e=>{
  if(!e.isTrusted||e.altKey||e.ctrlKey||e.metaKey||e.isComposing||$('sheet').open||e.repeat)return;
  if(e.key==='Escape'&&(active||watch)){watch=false;stop('Your turn');hint('Pip stopped. Watch me is off.');return}
  if(e.target.isContentEditable||e.target.closest?.('input,textarea,select,[contenteditable]'))return;
  if(!keys.includes(e.code))return;
  if(e.target.tagName==='BUTTON'&&['Space','Enter'].includes(e.code)&&e.target.matches(':focus-visible')&&!active)return;
  e.preventDefault();if(active){stop('Your turn');if(!observer)hint('Manual controls active. Select Let Pip play to hand it back.')}
  if(observer)taps.add(e.code);
  manual.add(e.code);send([...manual]);
});
window.addEventListener('keyup',e=>{if(manual.delete(e.code)&&!active)send([...manual])});
function release(){manual.clear();taps.clear();send([])}
window.addEventListener('blur',()=>{if(!active){release();if(observer&&!document.hasFocus())coach.stop()}});
document.addEventListener('visibilitychange',()=>{if(document.hidden){release();if(active||watch){watch=false;stop('Tab hidden');hint('Welcome back. Select Watch me or Let Pip play to resume.')}}});
$('memory').onclick=()=>{
  if(!coach)return;
  $('instructions').hidden=true;$('details').hidden=false;set('forget','Clear this game’s lessons');
  const {rows,progress}=coach.brain.report();
  const demo=coach.demo();
  set('demoSummary',demo.examples+' examples across '+demo.contexts+' states. Pip used them for '+demo.used+' frames this session, including '+demo.transferred+' from similar positions. '+demo.gains+' gains and '+demo.losses+' setbacks observed immediately after reuse. '+(demo.examples?(demo.persistent?'Examples saved on this device. ':'Examples last for this session. '):'')+'Clearing lessons removes both examples and practice outcomes.');
  set('how','PipCore keeps separate data for the exact HTML file. '+progress.formed+' learned controllers formed, '+progress.population+' active. '+(reading?.standard?'The game supplies the outcomes.':'Outcomes here are inferred from the visible scoreboard.'));
  $('skills').replaceChildren();
  for(const r of rows.filter(r=>r.n)){
    const el=document.createElement('div'),title=document.createElement('span'),bar=document.createElement('progress'),stat=document.createElement('span');
    title.textContent=r.arm+' / '+(r.signals.join()||'clear');
    bar.max=r.n;bar.value=r.ok;stat.textContent=r.ok+' / '+r.n;
    el.append(title,bar,stat);$('skills').append(el);
  }
  if(!$('skills').children.length)set('skills','No outcomes recorded yet.');
  $('sheet').showModal();
};
$('forget').onclick=()=>{
  if($('forget').textContent!=='Confirm reset'){set('forget','Confirm reset');return}
  watch=false;coach.reset();stop('Lessons cleared');set('last','Waiting for a new score or health change.');set('rounds','');$('sheet').close();hint('Lessons cleared for this game. Watch me is off.');
};
$('guide').onclick=()=>{$('instructions').hidden=false;$('details').hidden=true;$('prompt').value=PipGamePrompt.prompt;set('copy','Copy instructions');$('sheet').showModal()};
$('copy').onclick=async()=>{
  const field=$('prompt');field.focus();field.select();
  let ok=false;try{ok=document.execCommand('copy')}catch{}
  if(!ok)try{await navigator.clipboard.writeText(field.value);ok=true}catch{}
  set('copy',ok?'Copied':'Selected - press Ctrl+C');
};
load(PipSample,'StarSkiff.html',false);
})();
