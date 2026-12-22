// Read instructions and common keyboard idioms as text. Do not load the
// document, run its scripts, or treat an instruction as executable input.
(function(root){
'use strict';
const directions={ArrowLeft:'left',ArrowRight:'right',ArrowUp:'up',ArrowDown:'down'};
const letters={KeyW:'up',KeyA:'left',KeyS:'down',KeyD:'right'};
const numeric={13:'Enter',16:'ShiftLeft',27:'Escape',32:'Space',37:'ArrowLeft',38:'ArrowUp',39:'ArrowRight',40:'ArrowDown'};
const names={space:'Space',spacebar:'Space',enter:'Enter',return:'Enter',esc:'Escape',escape:'Escape',shift:'ShiftLeft',shiftleft:'ShiftLeft',shiftright:'ShiftRight'};
for(const code of Object.keys(directions))names[code.toLowerCase()]=code;
function canonical(s){
  if(s===' ')return 'Space';
  if(/^\d\d$/.test(s))return numeric[s]||(+s>=65&&+s<=90?'Key'+String.fromCharCode(+s):+s>=48&&+s<=57?'Digit'+(+s-48):'');
  if(/^(?:digit)?[0-9]$/i.test(s))return 'Digit'+s.slice(-1);
  if(/^(?:key)?[a-z]$/i.test(s))return 'Key'+s.slice(-1).toUpperCase();
  return Object.hasOwn(names,s.toLowerCase())?names[s.toLowerCase()]:'';
}
function meaning(word){
  if(/^(?:open|toggle|show)(?:pause|menu|options|settings|help|pausemenu)$/i.test(word))return 'pause';
  if(/^(?:toggle|stop)(?:sound|music|audio)$/i.test(word))return 'other';
  const w=word.toLowerCase().replace(/^(jump|fire|shoot|attack|pause|start|throw|move|launch|sprint|drop|flap|hop|kick|dash|boost|roll|mute|restart|reset|save|run|stop|quit|catch|play)s$/,'$1');
  if(['left','right','up','down'].includes(w))return w;
  if(/^(?:start|begin|play|resume|continue|confirm|select)$/.test(w))return 'start';
  if(/^(?:pause|menu|options|settings|help)$/.test(w))return 'pause';
  if(/^(?:restart|retry|replay)$/.test(w))return 'restart';
  if(/^(?:sound|mute|audio|reset|reload|exit|quit|back|save|load|undo|skip|music|stop|debug|fullscreen)$/.test(w))return 'other';
  if(/^(?:action|use|tap|shoot|fire|kick|throw|hit|swing|jump|hop|dash|sprint|boost|turbo|attack|catch|drop|interact|flap|fly|punch|strike|launch|serve|dodge|block|brake|accelerate|rotate|special|bomb|roll|bounce|flip|grab|release|charge|run)$/.test(w))return 'action';
  return '';
}
// Skip non-visible sections without handing arbitrary markup to a browser.
// The bounded front and tail also cover files with a large bundled library.
function parts(value){
  let s=typeof value==='string'?value:'';
  if(s.length>8*1024*1024)s=s.slice(0,4*1024*1024)+'\n'+s.slice(-4*1024*1024);
  if(!/<[a-z][a-z0-9-]{0,24}[\s>]/i.test(s))return /\b(?:onkey(?:down|up)|key(?:down|up|code)|which|addEventListener|const|let|var)\b|\.(?:key|code)\b|\b(?:keys?|keyState|input|held|pressed)\s{0,8}[\[.=(]/i.test(s)?{script:s,text:''}:{text:s,script:''};
  const starts=/<(script|style|title|svg|noscript)\b/ig,ends=/<\/(script|style|title|svg|noscript)\s*>/ig;
  const chunks=[],scripts=[];
  let m,p=0;
  while((m=starts.exec(s))){
    chunks.push(s.slice(p,m.index));
    const tag=m[1].toLowerCase();
    ends.lastIndex=starts.lastIndex;
    let close;
    while((close=ends.exec(s))&&close[1].toLowerCase()!==tag){}
    const stop=close?close.index:s.length;
    if(tag==='script'){
      const begin=s.indexOf('>',starts.lastIndex);
      if(begin!==-1&&begin<stop)scripts.push(s.slice(begin+1,stop));
    }
    p=starts.lastIndex=close?ends.lastIndex:s.length;
  }
  chunks.push(s.slice(p));
  return {script:scripts.join('\n'),text:chunks.join(' ').replace(/<[^<>]{0,1024}>/g,' ')};
}
function detect(source,visibleInstructions=''){
  const result=new Map(),observed=new Map();
  function add(code,role,confidence,evidence){
    if(!code||!role)return;
    // Esc is always the Arcade stop gesture, never a playable action.
    if(code==='Escape')role='pause';
    confidence=Math.round(confidence*1000)/1000;
    const previous=result.get(code);
    // A common title prompt requests the same key that later fires or jumps.
    // Preserve the gameplay role so the title does not mask its only action.
    const shared=code==='Space'&&role==='action'&&previous?.role==='start'&&confidence>=.92;
    if(previous&&previous.confidence>confidence&&!shared)return;
    if(previous&&previous.confidence===confidence){
      if(previous.role==='pause'||previous.role==='other')return;
      if(role==='action'&&code==='Enter'&&previous.role==='start')return;
      if(role==='start'&&code==='Space'&&previous.role==='action')return;
    }
    const label=code.replace(/^(?:Arrow|Digit|Key)/,'').replace(/^ShiftLeft$/,'Shift');
    result.set(code,{code,role,label,evidence,confidence});
  }
  function note(code,numeric=false){
    if(code&&(!observed.has(code)||!numeric))observed.set(code,numeric?'Numeric key handler':'Keyboard handler');
  }
  function instructions(input,visible){
    if(typeof input!=='string'||!input)return;
    let s=input.slice(0,131072).replace(/&(?:nbsp|#160);/ig,' ')
      .replace(/&(?:larr|#8592|#x2190);/ig,'←').replace(/&(?:rarr|#8594|#x2192);/ig,'→')
      .replace(/&(?:uarr|#8593|#x2191);/ig,'↑').replace(/&(?:darr|#8595|#x2193);/ig,'↓')
      .replace(/[←↑→↓]/g,c=>' '+['ArrowLeft','ArrowUp','ArrowRight','ArrowDown']['←↑→↓'.indexOf(c)]+' ')
      .replace(/\[([a-z0-9]{1,12})\]/ig,' $1 ').replace(/\bspace bar\b/ig,'Spacebar')
      .replace(/\barrow-keys\b/ig,'arrow keys').replace(/\barrow[ -](left|right|up|down)\b/ig,'Arrow$1').replace(/\s+/g,' ');
    const why=visible?'Visible controls':'Game instructions',score=visible ? .99 : .92;
    const hasHints=/\b(?:controls|keys|wasd|w a s d|arrows|arrow(?:left|up|right|down))\b/i.test(s);
    const pair=/\b(left|up|down|right)\s{0,3}(?:and|[/&,+-])\s{0,3}(left|up|down|right)\s{0,3}arrows?\b/ig;
    if(/\b(?:arrow keys|cursor keys|arrows)\b/i.test(s.replace(pair,'')))
      for(const [code,d] of Object.entries(directions))add(code,d,score,why);
    s=s.replace(pair,(_,a,b)=>'Arrow'+a+' Arrow'+b).replace(/\b(left|right|up|down) arrow\b/ig,'Arrow$1');
    if(/\b(?:wasd|w[ ,/+|-]{1,4}a[ ,/+|-]{1,4}s[ ,/+|-]{1,4}d)\b/i.test(s))
      for(const [code,d] of Object.entries(letters))add(code,d,score,why);
    if(/\bA(?:\s{0,4}[/,+|]\s{0,4}| )D\b/i.test(s)){add('KeyA','left',score,why);add('KeyD','right',score,why)}
    if(/\bW(?:\s{0,4}[/,+|]\s{0,4}| )S\b/i.test(s)){add('KeyW','up',score,why);add('KeyS','down',score,why)}
    const key=/\b(?:Arrow(?:Left|Right|Up|Down)|Space(?:bar)?|Enter|Esc(?:ape)?|Shift(?:Right|Left)?|Key[a-z]|Digit[0-9]|[a-z0-9])\b/ig;
    for(const m of s.matchAll(key)){
      if(/^keys$/i.test(m[0])&&m[0]!=='KeyS')continue;
      const code=canonical(m[0]),left=s.slice(Math.max(0,m.index-32),m.index),right=s.slice(m.index+m[0].length,m.index+m[0].length+36);
      const after=/^[\s:=(\])\-\u2013\u2014>]{0,7}(?:(?:key|to|for|move|go|turn|steer|the|is|opens?|shows?|toggles?) ){0,3}([a-z]{2,14})\b/i.exec(right);
      const before=/\b([a-z]{2,14})(?: (?:with|using|by pressing|on))?[\s:=(\[\-\u2013\u2014>]{1,7}$/i.exec(left);
      const forward=after&&meaning(after[1]);
      const reverse=before&&!/^(?:use|hit|tap|press)$/i.test(before[1])&&meaning(before[1]);
      // Avoid reading a stray English article as a button.
      const lone=m[0].length===1;
      if(/^\d$/.test(m[0])&&!/\b(?:press|key|tap|hold|with) $/i.test(left)&&!/^ *(?:[:=\-]|to )/.test(right))continue;
      if(lone&&/^a$/i.test(m[0])&&!/\b(?:key|press|tap|hold|using|with) $/i.test(left)&&!/^ *(?:[:=\-]|to |left\b|right\b)/i.test(right)&&!(reverse&&/[:=] *$/.test(left)))continue;
      if(forward||reverse){
        add(code,forward||reverse,score+(forward ? .005 : 0),why);
      }else if(directions[code])add(code,directions[code],score,why);
      else if(/\b(?:press|hold|tap|hit|keys?) $/i.test(left)||/^(?: to | key\b)/i.test(right)||(hasHints&&!lone&&!/^ [a-z]/i.test(right))){
        add(code,code==='Space'?'action':code==='Enter'?'start':code==='Escape'?'pause':'other',score-.09,why);
      }
    }
  }
  const {text,script}=parts(source);
  instructions(visibleInstructions,true);
  instructions(text,false);
  if(script){
    const events=/\b(?:keydown|keyup|keypress|onkeydown|onkeyup|onkeypress|keyCode|which|keys|pressed|held|keyState)\b|\.(?:key|code)\b/i.test(script);
    if(events){
      // Key sets/maps, comparisons (including lowercased event.key), and
      // switch cases. Numeric codes only count in a keyboard context.
      const hooks=/\b(?:keys?|keyState|held|pressed|down|buttons?|input|controls?|keyboard)(?:(?:\s{0,6}\.\s{0,6}(?:has|add|delete|get|includes)\s{0,6}\(|\s{0,6}\[)\s{0,6}(?:['"\x60]([a-z][a-z0-9]{0,11}| |[0-9])['"\x60]|(\d\d)\b)|\.([a-z][a-z0-9]{0,11})\b)/ig;
      const comparisons=/\b(?:key|code|k|kc|keycode|which|button|eventCode|keyName)(?:\.to(?:Lower|Upper)Case\(\))?\s{0,8}[!=]={1,2}\s{0,8}(?:['"\x60]([a-z][a-z0-9]{0,11}| |[0-9])['"\x60]|(\d\d)\b)/ig;
      const reversed=/(?:['"\x60]([a-z][a-z0-9]{0,11}| |[0-9])['"\x60]|\b(\d\d))\s{0,8}[!=]={1,2}\s{0,8}(?:[a-z_$][\w$]{0,24}\.)?(?:key|code|k|kc|keycode|which|button|eventCode|keyName)\b/ig;
      const cases=/\bcase\s{0,8}(?:['"\x60]([a-z][a-z0-9]{0,11}| |[0-9])['"\x60]|(\d\d))\s{0,6}:/ig;
      const special=/['"\x60](Arrow(?:Up|Down|Left|Right)|Space(?:bar)?|Escape|Enter|Key[A-Z]|Digit[0-9]|Shift(?:Right|Left)?)['"\x60]/ig;
      const fromNumbers=/\b(?:keyCode|which)\b/i.test(script);
      for(const m of script.matchAll(hooks))note(canonical(m[1]||m[2]||m[3]),!!m[2]);
      for(const r of [comparisons,reversed,cases])for(const m of script.matchAll(r)){
        if(m[2]&&!fromNumbers)continue;
        const code=canonical(m[1]||m[2]);
        note(code,!!m[2]);
        if(!code)continue;
        const handler=/^[\s){:;]{0,10}(?:return )?(?:player\.)?(?:move)?([a-z]{2,14})\s{0,3}(?:\(|=)/i.exec(script.slice(m.index+m[0].length,m.index+m[0].length+40));
        if(handler)add(code,meaning(handler[1]),.93,'Key handler action');
      }
      for(const m of script.matchAll(special))note(canonical(m[1]));
      const lists=/\[([^\[\]]{1,320})\]\s{0,6}\.(?:includes|indexOf)\(\s{0,6}(?:[a-z_$][\w$]{0,24}\.)?(key|code|k|kc|keycode|which)\b/ig;
      for(const m of script.matchAll(lists)){
        for(const a of m[1].matchAll(/['"\x60]([a-z][a-z0-9]{0,11}|[0-9]| )['"\x60]/ig))note(canonical(a[1]));
        if(/^(?:kc|keycode|which)$/i.test(m[2]))for(const a of m[1].matchAll(/\b\d\d\b/g))note(canonical(a[0]),true);
      }
      if(/['"]wasd['"]\.(?:includes|indexOf)\(/i.test(script))for(const code of Object.keys(letters))note(code);
      if(/\.startsWith\(\s{0,6}['"]arrow['"]\s{0,6}\)/i.test(script))
        for(const code of Object.keys(directions))note(code);
    }
    const bindings=/(?:\b|['"])([a-z0-9]{1,14})['"]?\s{0,5}:\s{0,5}['"]([a-z0-9]{1,14})['"]/ig;
    for(const m of script.matchAll(bindings)){
      const [a,b]=m.slice(1);
      if(canonical(a)&&meaning(b))add(canonical(a),meaning(b),.94,'Key map');
      if(canonical(b)&&meaning(a))add(canonical(b),meaning(a),.94,'Key map');
    }
    const legends=/['"\x60]([^'"\x60\n]{0,60}\b(?:arrows|arrow keys|space(?:bar)?|wasd|press|controls)\b[^'"\x60\n]{0,120})['"\x60]/ig;
    for(const m of script.matchAll(legends))if(m[1].length>6)instructions(m[1],false);
  }
  for(const [code,why] of observed){
    const role=directions[code]||({Space:'action',Escape:'pause',Enter:'start'})[code];
    if(role)add(code,role,.88,why);
    else if(letters[code]&&observed.has(({KeyW:'KeyS',KeyS:'KeyW',KeyA:'KeyD',KeyD:'KeyA'})[code]))add(code,letters[code],.81,why);
  }
  const keys=[...result.values()].sort((a,b)=>b.confidence-a.confidence);
  const movement=keys.filter(k=>Object.values(directions).includes(k.role)).map(k=>k.label);
  const actions=keys.filter(k=>k.role==='action').map(k=>k.label);
  const starts=keys.filter(k=>k.role==='start').map(k=>k.label);
  const summary=[movement.length?'Move with '+movement.join(' / '):'',actions.length?'Action with '+actions.join(' / '):'',starts.length?'Start with '+starts.join(' / '):''].filter(Boolean).join('. ')||'No playable keys recognized.';
  return {keys,summary};
}
const api={detect};
if(typeof module!=='undefined'&&module.exports)module.exports=api;
else root.GameControls=api;
})(globalThis);
