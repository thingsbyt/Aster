// Inspect out-of-process frames without weakening Chromium's origin isolation.
async function inspectFramedPoints(target,points,authorize){
 const dbg=target.debugger;if(dbg.isAttached())throw new Error('Embedded frame inspection is unavailable while the browser debugger is in use.');
 dbg.attach('1.3');const sessions=[];
 try{
  await dbg.sendCommand('DOM.enable');
  async function inspect(point){let x=point.x,y=point.y,sessionId,chain=[];
   for(let depth=0;depth<6;depth++){
    const loc=await dbg.sendCommand('DOM.getNodeForLocation',{x:Math.floor(x),y:Math.floor(y)},sessionId);
    const described=await dbg.sendCommand('DOM.describeNode',{backendNodeId:loc.backendNodeId},sessionId);const node=described.node;
    const resolved=await dbg.sendCommand('DOM.resolveNode',{backendNodeId:loc.backendNodeId},sessionId);if(!resolved.object?.objectId)throw new Error('The embedded control could not be inspected.');
    const result=await dbg.sendCommand('Runtime.callFunctionOn',{objectId:resolved.object.objectId,returnByValue:true,functionDeclaration:`function(){const e=this.nodeType===1?this:this.parentElement;if(!e)return {blocked:true};if(e.tagName==='IFRAME'){const r=e.getBoundingClientRect(),s=getComputedStyle(e);return {iframe:true,x:r.left,y:r.top,width:r.width,height:r.height,offsetWidth:e.offsetWidth,offsetHeight:e.offsetHeight,borderX:e.clientLeft,borderY:e.clientTop,transform:s.transform}};const hit=e.closest('input,textarea,select,button,a,label,[role=button],[role=checkbox],[role=radio],[role=option],[role=switch],[contenteditable],form')||e,a=hit.tagName==='LABEL'&&hit.control?hit.control:hit,form=a.form||a.closest('form'),meta=[a.getAttribute('type'),a.getAttribute('name'),a.id,a.getAttribute('autocomplete'),a.getAttribute('aria-label'),a.getAttribute('placeholder'),a.labels?.[0]?.innerText].join(' ');const isValueInput=a.tagName==='TEXTAREA'||a.tagName==='SELECT'||(a.tagName==='INPUT'&&!/^(button|submit|reset|radio|checkbox)$/i.test(a.getAttribute('type')||''))||a.isContentEditable;const sensIn=/password|secret|credit|card|cvv|cvc|cc-|social.?security|\\bssn\\b|one[ -]?time[ -]?(?:code|pass(?:word|code)?|pin|token)|verification[ -]?code|\\botp\\b/i;const sensCtrl=/password|secret|card[ -]?(?:number|num|details|security)|\\bcvv\\b|\\bcvc\\b|\\bcc-|social.?security|\\bssn\\b|one[ -]?time[ -]?(?:code|pass(?:word|code)?|pin|token)|verification[ -]?code|\\botp\\b/i;const risk=(${require('./payment-risk').financialAction.toString()})(a,meta,e);const blocked=!!risk||(isValueInput?(a.getAttribute('type')==='password'||a.getAttribute('type')==='file'||sensIn.test(meta)):sensCtrl.test(meta));const label=(a.innerText||a.getAttribute('aria-label')||a.tagName||'page').trim().slice(0,120);return {blocked,label,formTarget:form?.action||null,tag:a.tagName,id:a.id||'',name:a.getAttribute('name')||''}}`},sessionId);
    if(result.exceptionDetails||!result.result?.value)throw new Error('The embedded control could not be inspected.');const info=result.result.value;
    if(!info.iframe)return {...info,frames:chain};
    if(!node.frameId||info.transform!=='none'||Math.abs(info.width-info.offsetWidth)>1||Math.abs(info.height-info.offsetHeight)>1)throw new Error('The embedded frame is transformed or cannot be mapped safely.');
    const targets=(await dbg.sendCommand('Target.getTargets')).targetInfos||[];const frame=targets.find(t=>t.targetId===node.frameId&&t.type==='iframe'&&t.parentFrameId===loc.frameId);if(!frame||!/^https?:\/\//i.test(frame.url))throw new Error('The embedded frame is not ready to inspect.');
    if(!await authorize(frame.url))throw new Error('The embedded website was not approved or is outside the requested scope.');chain.push({id:frame.targetId,url:frame.url});
    const attached=await dbg.sendCommand('Target.attachToTarget',{targetId:frame.targetId,flatten:true});sessionId=attached.sessionId;sessions.push(sessionId);await dbg.sendCommand('DOM.enable',{},sessionId);x-=info.x+info.borderX;y-=info.y+info.borderY;if(x<0||y<0)throw new Error('The embedded control is outside the visible frame.');
   }
   throw new Error('Too many nested embedded frames.');
  }
  const out=[];for(const p of points)out.push(await inspect(p));return out;
 }finally{for(const id of sessions.reverse())try{await dbg.sendCommand('Target.detachFromTarget',{sessionId:id});}catch{}try{dbg.detach();}catch{}}
}
async function dispatchFramedInput(target,{action,start,end,duration=450,deltaY,signal,valid,frames=[],frameAllowed=()=>true,onMove=()=>{}}){
 const dbg=target.debugger;if(dbg.isAttached())throw new Error('Embedded input is unavailable while the browser debugger is in use.');dbg.attach('1.3');let down=false;
 const send=async(type,p,extra={})=>dbg.sendCommand('Input.dispatchMouseEvent',{type,x:p.x,y:p.y,...extra});const check=async()=>{if(!valid()||signal?.aborted)throw new Error('The task or page changed during the embedded action.');const targets=(await dbg.sendCommand('Target.getTargets')).targetInfos||[];for(const frame of frames)if(!targets.some(t=>t.targetId===frame.id&&t.url===frame.url&&t.type==='iframe')||!frameAllowed(frame.url))throw new Error('The embedded frame or its permission changed during the action.');};
 try{await check();await send('mouseMoved',start);onMove(start);
  if(action==='click'||action==='drag'){await send('mousePressed',start,{button:'left',buttons:1,clickCount:1});down=true;if(action==='drag'){const steps=Math.max(2,Math.min(30,Math.ceil(duration/25)));for(let i=1;i<=steps;i++){await new Promise(r=>setTimeout(r,duration/steps));await check();const p={x:Math.round(start.x+(end.x-start.x)*i/steps),y:Math.round(start.y+(end.y-start.y)*i/steps)};await send('mouseMoved',p,{button:'left',buttons:1});onMove(p);}}const finish=action==='drag'?end:start;await send('mouseReleased',finish,{button:'left',buttons:0,clickCount:1});down=false;onMove(finish);
  }else if(action==='scroll')await send('mouseWheel',start,{deltaX:0,deltaY});
 }finally{if(down)try{await send('mouseReleased',end||start,{button:'left',buttons:0,clickCount:1});}catch{}try{dbg.detach();}catch{}}
}
module.exports={inspectFramedPoints,dispatchFramedInput};
