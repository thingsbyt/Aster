'use strict';
// The shell injects only this function's source into a sandboxed game frame.
// No imports, closures over the host, filesystem access, or trusted results.
(function(root){
// Open a separate input channel only for the current game and control map.
// The game's ordinary observation messages cannot supply demonstrations.
const sessions=new WeakMap();
function channel(frame,controls,onRelease,piloting,teach){
  const roles=['left','right','up','down','action','start','restart'];
  const allowed=/^(Arrow(Up|Down|Left|Right)|Space|Enter|Key[A-Z]|Digit[0-9]|ShiftLeft|ShiftRight)$/;
  const codes=[...new Set(roles.map(r=>controls?.[r]).filter(c=>typeof c==='string'&&c!==controls?.pause&&allowed.test(c)))];
  const old=sessions.get(frame);
  // Reuse the private channel for an opted-in human takeover. Retaining
  // this port avoids losing a quick tap while the shell changes mode.
  if(!piloting&&old?.transfer&&old.codes.join()===codes.join())return old.adopt(onRelease);
  old?.close();
  const guest=frame.contentWindow,{port1,port2}=new MessageChannel();
  let held=0,taps=0,closed=false;
  // Wait for the child before moving keyboard focus. Otherwise a fast
  // Escape or initial move can fall between focus and port delivery.
  let settle;
  const ready=new Promise(resolve=>{settle=resolve});
  const timeout=setTimeout(close,2000);
  const entry={codes,close,transfer:false,adopt(handler){
    entry.transfer=false;piloting=false;onRelease=handler;
    guest.postMessage({type:'pip-transfer'},'*');
    return handle();
  }};
  sessions.set(frame,entry);
  function close(){
    if(closed)return;
    sessions.delete(frame);
    clearTimeout(timeout);settle(false);
    closed=true;held=taps=0;
    port1.close();
    guest?.postMessage({type:'pip-watch',codes:[]},'*');
  }
  function handle(){
    const initialPilot=piloting;
    function stop(){if(piloting===initialPilot&&!entry.transfer)close()}
    if(initialPilot)return {stop,ready};
    return {stop,ready,read(){
      const mask=held|taps;taps=0;
      return codes.filter((_,i)=>mask&(1<<i));
    }};
  }
  port1.onmessage=({data})=>{
    if(closed)return;
    if(data==='ready'){clearTimeout(timeout);settle(true);return}
    if(piloting&&data==='takeover'){
      entry.transfer=teach;
      try{onRelease?.('takeover')}finally{if(piloting)close()}
      return;
    }
    if(data==='blur'||data==='escape'){
      held=taps=0;
      if(data==='escape')close();
      if(!piloting||data==='escape')onRelease?.(data);
    }else if(!piloting&&Number.isInteger(data)&&data>=0&&data<(1<<codes.length)){
      held=data;taps|=held;
    }
  };
  guest.postMessage({type:'pip-watch',codes,piloting,teach},'*',[port2]);
  return handle();
}
function watch(frame,controls,onRelease){return channel(frame,controls,onRelease,false,true)}
function pilot(frame,controls,onStop,teach=false){return channel(frame,controls,onStop,true,teach===true)}
function install(){
  'use strict';
  if(window===window.parent)return;
  const host=window.parent,down=new Map();
  const keys=new Map(Object.entries({
    ArrowLeft:['ArrowLeft',37],ArrowUp:['ArrowUp',38],ArrowRight:['ArrowRight',39],ArrowDown:['ArrowDown',40],
    Enter:['Enter',13],Escape:['Escape',27],Space:[' ',32],ShiftLeft:['Shift',16],ShiftRight:['Shift',16]
  }));
  for(let i=0;i<26;i++)keys.set('Key'+String.fromCharCode(65+i),[String.fromCharCode(97+i),65+i]);
  for(let i=0;i<10;i++)keys.set('Digit'+i,[String(i),48+i]);
  let canvas=null;
  function send(code,pressed,prior){
    const [key,n]=keys.get(code);
    // One bubbling event, not a duplicate on every possible listener.
    const focus=document.activeElement;
    let target=pressed?(focus&&focus!==document.body?focus:canvas||document.querySelector('canvas')||document.body):prior||down.get(code);
    if(!target||target.isConnected===false)target=document;
    if(pressed)down.set(code,target);else down.delete(code);
    const event=new KeyboardEvent(pressed?'keydown':'keyup',{
      code,key,keyCode:n,which:n,bubbles:true,cancelable:true,composed:true,view:window,
      shiftKey:down.has('ShiftLeft')||down.has('ShiftRight')
    });
    if(event.keyCode!==n||event.which!==n)Object.defineProperties(event,{keyCode:{value:n},which:{value:n}});
    target.dispatchEvent(event);
  }
  function update(codes){
    const wanted=new Set(codes.slice(0,8).filter(k=>keys.has(k)));
    for(const code of [...down.keys()])if(!wanted.has(code))send(code,false);
    for(const code of wanted)if(!down.has(code))send(code,true);
  }
  // Installed before the guest's scripts. Only trusted, focused, mapped
  // gameplay changes cross the port as a bit mask. Never send typed text.
  let port=null,watchKeys=[],held=0,piloting=false,teach=false,switching=false,escapeDown=false;
  const post=typeof MessagePort==='function'&&Function.call.bind(MessagePort.prototype.postMessage);
  const released=new Set();
  function lift(){
    // A held control can outlive the handoff when the frame keeps focus.
    // Release it before the next controller starts, then retire its repeat
    // and matching physical up so it cannot cancel a new synthetic hold.
    const mask=held;held=0;
    for(let i=0;i<watchKeys.length;i++)if(mask&(1<<i)){
      const code=watchKeys[i];
      released.add(code);
      send(code,false,canvas||document.querySelector('canvas')||document.body);
    }
  }
  function closeWatch(){
    lift();
    port?.close();port=null;held=0;watchKeys=[];piloting=teach=switching=false;
  }
  function release(){
    lift();released.clear();
    if(port)post(port,'blur');
    update([]);
  }
  function editing(target){
    return document.designMode==='on'||target?.isContentEditable||
      target?.closest?.('input,textarea,select,[contenteditable],[role="textbox"],[role="searchbox"],[role="combobox"]');
  }
  function human(e){
    if(e.isTrusted&&released.size&&released.has(e.code)){
      if(!e.repeat)released.delete(e.code);
      if(e.repeat||e.type==='keyup'){
        if(!editing(document.activeElement)&&!e.composedPath().some(editing))e.stopImmediatePropagation?.();
        return;
      }
    }
    if(escapeDown&&e.isTrusted&&e.code==='Escape'){
      if(e.type==='keyup')escapeDown=false;
      e.preventDefault?.();e.stopImmediatePropagation?.();return;
    }
    if(!port||!e.isTrusted||document.hidden||!document.hasFocus())return;
    if(e.type==='keydown'&&e.code==='Escape'&&!e.isComposing){
      escapeDown=true;e.preventDefault?.();e.stopImmediatePropagation?.();
      switching=true;update([]);post(port,'escape');return;
    }
    if(e.isComposing||editing(document.activeElement)||e.composedPath().some(editing)){
      if(held)release();
      return;
    }
    const pressed=e.type==='keydown';
    if(pressed&&(e.repeat||e.altKey||e.metaKey||e.ctrlKey))return;
    const i=watchKeys.indexOf(e.code);
    if(i<0)return;
    if(piloting){
      if(!pressed||switching)return;
      // Release Pip's synthetic controls *before* the game handles the
      // real press. Ignore in-flight synthetic input until the host acks.
      switching=true;update([]);post(port,'takeover');
      if(!teach)return;
      piloting=false;
    }
    const mask=pressed?held|(1<<i):held&~(1<<i);
    if(mask!==held){held=mask;post(port,held)}
  }
  window.addEventListener('keydown',human,true);
  window.addEventListener('keyup',human,true);
  window.addEventListener('focusin',e=>{if(port&&e.composedPath().some(editing))release()},true);
  window.addEventListener('message',e=>{
    if(e.source===host&&e.isTrusted&&e.data?.type==='pip-watch'){
      e.stopImmediatePropagation();
      closeWatch();
      if(!post||!e.ports[0]||!Array.isArray(e.data.codes))return;
      port=e.ports[0];
      piloting=e.data.piloting===true;teach=e.data.teach===true;
      watchKeys=e.data.codes.slice(0,7).filter(code=>keys.has(code)&&code!=='Escape');
      post(port,'ready');
      return;
    }
    if(e.source===host&&e.isTrusted&&e.data?.type==='pip-transfer'){
      e.stopImmediatePropagation();switching=false;return;
    }
    if(e.source===host&&e.data?.type==='pip-keys'&&Array.isArray(e.data.codes)&&!switching)update(e.data.codes);
  },true);
  window.addEventListener('blur',()=>{escapeDown=false;release()});
  window.addEventListener('pagehide',()=>{release();closeWatch()});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)release()});

  function box(el){
    const r=el.getBoundingClientRect();
    if(!r.width||!r.height||r.right<=0||r.left>=innerWidth||r.bottom<=0||r.top>=innerHeight)return null;
    if(el.checkVisibility&&!el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}))return null;
    const x=Math.max(0,r.left)/innerWidth,y=Math.max(0,r.top)/innerHeight;
    const w=Math.min(1,r.right/innerWidth)-x,h=Math.min(1,r.bottom/innerHeight)-y;
    return {x:x+w/2,y:y+h/2,w,h};
  }
  const meterName=/\b(high score|best score|score|points?|pts|lives|life|hp|health|energy|coins?|gold|stars?|level|stage|wave|distance|kills?|hits?|combo|ammo|progress|opponent|enemy|team)\b/i;
  const aliases={point:'score',points:'score',pts:'score',life:'lives',hp:'health',coin:'coins',star:'stars',hit:'hits',kill:'kills',enemy:'opponent','high score':'best','best score':'best'};
  const positions=new WeakMap(),markers=new WeakSet();
  function readings(text,now){
    const values=new Map();
    function put(label,raw){
      const name=label.toLowerCase(),key=Object.hasOwn(aliases,name)?aliases[name]:name;
      const value=Number(String(raw).replace(/,/g,''));
      if(!values.has(key)&&Number.isFinite(value)&&Math.abs(value)<=1e9)values.set(key,value);
    }
    const num='([+-]?\\d[\\d,]*(?:\\.\\d+)?)';
    const pattern=new RegExp(meterName.source+'\\s*[:=x×|·-]?\\s*'+num,'gi');
    for(const m of text.matchAll(pattern))put(m[1],m[2]);
    const objects=[],teams=[];
    let player=null,playerRank=0,area=0;
    canvas=null;
    const candidates=document.body.querySelectorAll('canvas,span,[id],[class],[aria-label],[data-role],[data-kind],[data-type],[data-entity],[data-player],[data-score],output');
    for(let i=0;i<Math.min(800,candidates.length);i++){
      const el=candidates[i];
      if(el.tagName==='CANVAS'){
        const r=box(el);
        if(r&&r.w*r.h>area){area=r.w*r.h;canvas=el}
        continue;
      }
      const attr=k=>(el.getAttribute(k)||'').slice(0,80);
      const desc=[el.id,attr('class'),attr('data-role'),attr('data-kind'),attr('data-type'),attr('data-entity'),
        attr('aria-label'),el.hasAttribute('data-player')?'player':'',el.hasAttribute('data-score')?'score':'']
        .join(' ').replace(/([a-z])([A-Z])/g,'$1 $2').replace(/[_-]/g,' ').toLowerCase();
      const isMeter=desc.match(meterName);
      let kind=/\b(enemy|rival|opponent|foe|monster|alien|invader)s?\d*\b/.test(desc)?'enemy':
        /\b(hazard|bullet|projectile|obstacle|spike|bomb|danger|trap|missile|asteroid)s?\d*\b/.test(desc)?'hazard':
        /\b(goal|target|coin|star|gem|food|pickup|collectible|reward|powerup|exit)s?\d*\b/.test(desc)?'goal':
        /\b(ball|puck|orb)s?\d*\b/.test(desc)?'ball':
        /\b(player|hero|avatar|ship|paddle|protagonist|runner|character|bird|snake head|p1|you)\d*\b/.test(desc)?'player':null;
      const marker=markers.has(el)||(!el.children.length&&/^(you|p1)$/i.test((el.textContent||'').trim()));
      if(!kind&&!isMeter&&!marker)continue;
      const pos=box(el);if(!pos)continue;
      if(isMeter){
        const t=(el.innerText||'').slice(0,180).trim();
        const m=t.match(/^[+-]?\d[\d,]*(?:\.\d+)?(?:\s*\/\s*\d+|%)?$/);
        if(m)put(isMeter[1],parseFloat(t.replace(/,/g,'')));
        if(/\bteam\b/.test(desc)){
          const count=t.match(/(?:^|\s)(\d{1,5})$/);
          if(count)teams.push({x:pos.x,value:count[1]});
        }
        if(m||/\b(hud|counter|label|score|health|lives|hp|points|display|meter|bar|stats|team)\b/.test(desc))continue;
      }
      if(!kind&&!marker||pos.w*pos.h>.25||/\b(button|list|container|label|counter|controls|panel|stats|hud)\b/.test(desc))continue;
      const prev=positions.get(el);
      if(prev&&now>prev.t&&now-prev.t<500){
        pos.vx=(pos.x-prev.x)*1000/(now-prev.t);
        pos.vy=(pos.y-prev.y)*1000/(now-prev.t);
      }
      positions.set(el,{t:now,x:pos.x,y:pos.y});
      if(kind==='player'||marker){
        if(marker)markers.add(el);
        const rank=kind==='player'?2:1;
        if(rank>playerRank){player=pos;playerRank=rank}
      }else if(objects.length<40&&!['BUTTON','INPUT','A'].includes(el.tagName)){
        objects.push({kind,...pos});
      }
    }
    // Paired team panels are an ordered scoreboard, not two player sprites.
    if(teams.length===2&&teams[0].x!==teams[1].x){
      teams.sort((a,b)=>a.x-b.x);
      put('team',teams[0].value);put('opponent',teams[1].value);
    }
    return {metrics:[...values].slice(0,20).map(([label,value])=>({label,value})),objects,player};
  }
  let sample;
  function image(){
    if(!canvas||!canvas.width||!canvas.height)return [];
    try{
      if(!sample){
        const c=document.createElement('canvas');c.width=32;c.height=18;
        sample=c.getContext('2d',{willReadFrequently:true});
      }
      sample.clearRect(0,0,32,18);sample.drawImage(canvas,0,0,32,18);
      const data=sample.getImageData(0,0,32,18).data,pixels=[];
      for(let j=0;j<data.length;j+=4)pixels.push((54*data[j]+183*data[j+1]+19*data[j+2])>>8);
      return pixels;
    }catch{sample=null;return []}
  }
  function state(text,r){
    // Rules, team names and HUD help can mention "defeat", "champion"
    // or "retry" during a live round. Look for prompts or result labels
    // before switching phases and driving a menu with a gameplay key.
    const victory=/^(?:you (?:win|won)|level (?:cleared|complete)|round won)\b|^(?:victory|champions?|winners?)(?=$|[!.:])|^(?:[\w-]+ ){1,3}(?:champions?|winners?)!+$/im.test(text);
    const defeat=/^(?:you (?:lose|lost)|game over|try again|out of lives)\b|^defeat(?=$|[!.:])/im.test(text);
    const end=victory||defeat||/^(?:play again|retry|rematch|new best|final score|next (?:round|match|level))\b|^(?:press|tap|click)\b[^\n]{0,35}\b(?:retry|play again|rematch)\b/im.test(text);
    const paused=/^(?:(?:game |match )?paused|time out|continue playing)\b|^resume(?: game| play)?[!.: ]*$/im.test(text);
    const menu=/^(?:start game|play now|(?:press|tap|click)\b(?![^\n]{0,35}\bhow to\b)[^\n]{0,35}\b(?:start|begin|play)|select character|choose (?:your )?(?:player|character))\b|^(play|start)(?: [\w-]{1,22}){0,3}$/im.test(text);
    const phase=paused?'paused':end?'over':menu?'menu':r.player||r.metrics.length||r.objects.length?'playing':'unknown';
    return {phase,outcome:phase==='over'?(victory?'win':defeat?'loss':null):null};
  }
  let next=0;
  function tick(t){
    requestAnimationFrame(tick);
    if(t<next||document.hidden||!document.body||window.PipGame)return;
    next=t+120;
    // Reading a WebGL canvas before presentation keeps preserveDrawingBuffer=false usable.
    const text=(document.body.innerText||'').slice(0,5000).replace(/[^\S\n]+/g,' ').trim().slice(0,1500);
    const r=readings(text,t);
    host.postMessage({type:'pip-sense',text,...r,...state(text,r),pixels:image()},'*');
  }
  function start(){requestAnimationFrame(tick)}
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});
  else start();
}
if(typeof module!=='undefined'&&module.exports)module.exports={install,watch,pilot};
else root.GameSenses={install,watch,pilot};
})(globalThis);
