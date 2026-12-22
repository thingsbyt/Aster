'use strict';
const {END_ADJUST_LIMITS,pointFromImage,dragPath,durationFor,watchPointer,requireUsablePointer,dragPointer,holdPointer,clickPointer}=require('./pointer-control');
const {makeInspector,binding}=require('./pointer-inspection');
const {inspectFrameRoute,framedPath,guardedFramedInput}=require('./framed-pointer-guard');
const {receipt,rangeRequestReason,runRangeFeedback}=require('./range-feedback');
const {autoApproveSiteAction}=require('./site-actions');
const {SnapshotRequired}=require('./unit-visual-recovery');
const claimed=new WeakSet();
const stale=()=>new Error('The target, page or site permission changed. Take a fresh view_page screenshot.');
const pkey=p=>p.x+','+p.y;
const unique=ps=>[...new Map(ps.map(p=>[pkey(p),p])).values()];
const frameUrl=f=>typeof f==='string'?f:f.url;
function safe(row){if(!row||row.blocked||row.requiresExplicitApproval||row.disabled||row.shadowHost||['FRAME','OBJECT','EMBED','WEBVIEW'].includes(row.tag))throw new Error('This target is sensitive, disabled or cannot be inspected safely.');}
function signature(row,options){return JSON.stringify([binding(row,options),row.frameNode||null]);}
function validateRequest(args,snap,view){
  const {action}=args;if(!['move','click','hold','drag','scroll'].includes(action))throw new Error('Choose move, click, hold, drag or scroll.');
  if(!snap||!view||snap.view!==view||view.webContents.isDestroyed()||view.webContents.getURL()!==snap.url||Date.now()-snap.at>120000)throw new SnapshotRequired('Take a fresh view_page screenshot before using visual controls.');
  const bounds=view.getBounds();if(bounds.width!==snap.width||bounds.height!==snap.height)throw new SnapshotRequired('The viewport changed; take a new screenshot.');
  const point=(x,y)=>pointFromImage(x,y,snap.image,bounds),start=point(args.x,args.y);
  const feedback=args.target_value!==undefined;if(feedback&&(action!=='drag'||!Number.isFinite(args.target_value)))throw new Error('Only a drag accepts a finite numeric target_value.');
  const end=action==='drag'&&(!feedback||args.end_x!==undefined||args.end_y!==undefined)?point(args.end_x,args.end_y):null;
  if(action==='scroll'&&(!Number.isInteger(args.delta_y)||!args.delta_y||Math.abs(args.delta_y)>1200))throw new Error('Scroll distance must be a nonzero integer within 1200 pixels.');
  const duration=['drag','hold'].includes(action)?durationFor(action,args.duration_ms??(action==='hold'?500:450)):undefined;
  return {start,end,action,bounds,feedback,duration};
}
async function readHoverCue(target, point, fallbackRow) {
  const base = {
    label: String(fallbackRow?.label || '').slice(0, 140),
    tag: String(fallbackRow?.tag || ''),
    tooltip: ''
  };
  if (!target || target.isDestroyed?.() || typeof target.executeJavaScriptInIsolatedWorld !== 'function') return base;
  try {
    const code = `((pt)=>{
      const clean=s=>String(s||'').replace(/\\s+/g,' ').trim().slice(0,180);
      const vis=e=>{if(!e||!e.isConnected)return false;const r=e.getBoundingClientRect(),s=getComputedStyle(e);return r.width>0&&r.height>0&&s.display!=='none'&&s.visibility!=='hidden'&&s.opacity!=='0';};
      let el=document.elementFromPoint(pt.x,pt.y);
      while(el&&el.shadowRoot){const inner=el.shadowRoot.elementFromPoint?.(pt.x,pt.y);if(!inner||inner===el)break;el=inner;}
      if(!el)return null;
      const tips=[];
      const title=clean(el.getAttribute?.('title')||el.closest?.('[title]')?.getAttribute?.('title'));
      if(title)tips.push(title);
      const descIds=String(el.getAttribute?.('aria-describedby')||'').trim().split(/\\s+/).filter(Boolean).slice(0,4);
      for(const id of descIds){const n=document.getElementById(id);if(n&&vis(n)){const t=clean(n.innerText||n.textContent);if(t)tips.push(t);}}
      for(const tip of document.querySelectorAll('[role="tooltip" i]')){if(vis(tip)){const t=clean(tip.innerText||tip.textContent);if(t&&!tips.includes(t))tips.push(t);if(tips.length>=3)break;}}
      const label=clean(el.getAttribute?.('aria-label')||el.innerText||el.textContent);
      return {label,tag:String(el.tagName||''),tooltip:tips.join(' | ').slice(0,220)};
    })(${JSON.stringify({ x: point.x, y: point.y })})`;
    const live = await target.executeJavaScriptInIsolatedWorld(1042, [{ code }], false);
    if (live && typeof live === 'object') {
      return {
        label: live.label || base.label,
        tag: live.tag || base.tag,
        tooltip: live.tooltip || ''
      };
    }
  } catch {}
  return base;
}

async function runVisualPointer({args,snap,view,isPreview,siteGate,getAutoDomains,ownerValid,signal,review,capture,publish,activity,consume,overlay=null,inspectFactory=makeInspector}){
  const {start,end,action,bounds,feedback,duration}=validateRequest(args,snap,view);
  const target=view.webContents,page=snap.url;
  requireUsablePointer(target);if(claimed.has(target))throw new Error('A pointer action on this view is already in progress.');
  let used=false,authorizedRows=[],autoAuthorized=false;
  const allowedUrl=url=>isPreview?url.startsWith('fieldwork-preview://project/'):siteGate.allowed(url)&&siteGate.inScope(url)&&!siteGate.authDenied(url);
  const automatic=(r,domains)=>{const fs=r.frames||[];return autoApproveSiteAction(page,domains,fs.length?null:r.formTarget)&&fs.every((f,i)=>autoApproveSiteAction(frameUrl(f),domains,i===fs.length-1?r.formTarget:null));};
  const routePermitted=rows=>rows.every(r=>(r.frames||[]).every(f=>allowedUrl(frameUrl(f))));
  const valid=()=>{if(!ownerValid()||target.isDestroyed()||!view.getVisible()||target.getURL()!==page||!allowedUrl(page)||Date.now()-snap.at>120000||Math.abs(target.getZoomFactor()-1)>1e-6)return false;
    const b=view.getBounds();if(b.width!==bounds.width||b.height!==bounds.height||!routePermitted(authorizedRows))return false;
    if(!autoAuthorized||isPreview)return true;const domains=getAutoDomains();return authorizedRows.every(r=>automatic(r,domains));};
  const watch=watchPointer({target,signal,stillValid:valid}),inspect=inspectFactory(target,snap.at);
  const read=async points=>{watch.check();return watch.race(inspect(points),1200);};
  const pos=p=>({x:p.x/bounds.width,y:p.y/bounds.height});let overlayLabel='';const onMove=p=>{publish(pos(p));overlay?.({px:p.x,py:p.y,action,label:overlayLabel});};
  const unsup=(reason,r=null)=>({...receipt(args.target_value,r),reason});
  claimed.add(target);
  try{
    watch.check();let route=unique(action==='drag'&&!feedback?dragPath(start,end,duration):[start,...(end?[end]:[])]);
    let rows=await read(route);const framed=rows.some(r=>r.frameIds?.length||r.frames?.length||r.reason==='Embedded frame cannot be inspected safely');
    if((feedback||action==='hold')&&framed){if(rows.some(r=>r.blocked&&!r.reason))throw new Error('This target is sensitive.');if(feedback)return unsup('frame_unsupported');throw new Error('Timed holds inside embedded frames are not supported; no input was sent.');}
    const cdp=rows.some(r=>r.reason==='Embedded frame cannot be inspected safely');
    let frameRead;
    if(cdp){
      // Membership and approval of EVERY traversed frame are still required. No prompts in a live gesture.
      if(action==='drag')route=unique(framedPath(start,end,duration));
      const top=await read(route);
      frameRead=async(points,allowPrompt=false,borrow=false)=>{
        watch.check();const out=await inspectFrameRoute(target,points,async url=>allowedUrl(url)||!!(allowPrompt&&!isPreview&&await siteGate.authorize(url,signal)),borrow);watch.check();return out;
      };
      rows=await frameRead(route,true);
      if(top.some((r,i)=>r.frameIds?.length&&!rows[i].frames?.length))throw new Error('The embedded frame route cannot be identified safely.');
    }
    if(feedback&&rows.some(row=>!row.blocked&&(row.shadowHost||row.disabled))){if(rows.some(row=>row.blocked))throw new Error('This target is sensitive.');return unsup('unsupported_control');}
    rows.forEach(safe);if(!routePermitted(rows))throw new Error('The embedded website was not approved or is outside the requested scope.');
    if(action==='drag'&&rows.some(r=>JSON.stringify(r.frames)!==JSON.stringify(rows[0].frames)))throw new Error('Dragging across embedded frame boundaries is not supported.');
    const r0=rows[0],r=r0.range,geometry=feedback||action==='hold',guardSig=(row,live)=>signature(row,{geometry,live});
    overlayLabel=r0.label||'';
    const firstRows=new Map(route.map((p,i)=>[pkey(p),rows[i]]));
    if(feedback){if(!r)return unsup('unsupported_control');if(rows.some(row=>guardSig(row,false)!==guardSig(r0,false)))return unsup('not_on_same_range',r);
      const reason=rangeRequestReason(r,args.target_value);if(reason)return unsup(reason,r);}
    // Capture requirements for BOTH the initial gesture and each bounded correction in a single transparent consent.
    authorizedRows=[...new Map(rows.map(row=>[JSON.stringify([row.frames,row.formTarget]),row])).values()];
    const domains=isPreview?[]:getAutoDomains();autoAuthorized=!isPreview&&rows.every(row=>automatic(row,domains));
    if(!isPreview&&!autoAuthorized){
      const labels=[...new Set(rows.map(x=>x.label))].join(' → ');
      const desc=action==='hold'?'Hold for '+duration+' ms':feedback?'Drag slider toward '+args.target_value:action==='move'?'Move pointer':action[0].toUpperCase()+action.slice(1);
      const frameSites=[...new Set(rows.flatMap(x=>(x.frames||[]).map(f=>new URL(frameUrl(f)).hostname)))];
      const detail=['Page target(s): '+labels,frameSites.length?'Embedded sites: '+frameSites.join(', '):'',
        'Screenshot coordinates: ('+args.x+', '+args.y+')'+(end?' to ('+args.end_x+', '+args.end_y+')':''),
        feedback?'Requested value: '+args.target_value+'. Up to 3 real drags on this same slider only (min '+r.min+', max '+r.max+'). On the last drag only: up to '+END_ADJUST_LIMITS.moves+' checked moves before release, at most '+END_ADJUST_LIMITS.totalPx+' pixels of additional travel within '+END_ADJUST_LIMITS.ms+' ms.':'','Website: '+page].filter(Boolean).join('\n');
      if(!await review(desc+' on '+new URL(page).hostname+'?',detail))return 'The user did not approve this visual action.';
    }else if(!isPreview)activity('Automatically approved on-site visual '+action+'.');
    watch.check();await watch.race(capture(pos(start)),2200);watch.check();
    const recheck=async(points,live=false,borrow=false,onlyRange=false)=>{
      const current=cdp?await frameRead(points,false,borrow):await read(points);
      for(let i=0;i<points.length;i++){
        const row=current[i],orig=onlyRange?r0:firstRows.get(pkey(points[i]));safe(row);
        const activeDraggedNode=!feedback&&action==='drag'&&live&&guardSig(row,true)===guardSig(r0,true);
        if(!orig||(!activeDraggedNode&&guardSig(row,live)!==guardSig(orig,live)))throw stale();
      }
      watch.check();return current;
    };
    const startAgain=await recheck(route);if(feedback&&startAgain[0].range?.value!==r.value)throw stale();
    if(feedback){
      // A correction cannot use an unchecked endpoint, cross an occluder, choose another
      // control, or continue if the original DOM node, bounds, range metadata or approval changes.
      const result=await runRangeFeedback({requested:args.target_value,range:r,start,explicitEnd:end,bounds,
        drag:async(from,to,expectedBefore,refineEnd)=>{
          await recheck(unique(dragPath(from,to,duration)),true,false,true);watch.check();used=true;
          await dragPointer({target,start:from,end:to,duration,watch,onMove,guardPoint:async(p,phase)=>{
            const [row]=await recheck([p],true,false,true);
            if(phase==='press'&&row.range.value!==expectedBefore)throw stale();
            return row.range.value;
          },refineEnd,guardSegment:async(points,expectedValue)=>{
            const rows=await recheck(points,true,false,true);if(rows.some(row=>row.range.value!==expectedValue))throw stale();
          }});
        },observe:async()=>{
          await watch.wait(35);const [row]=await recheck([start],true,false,true);return row.range.value;
        }});
      return result;
    }
    used=true;const guardPoint=(p,phase)=>recheck([p],action!=='hold'&&phase!=='move'&&phase!=='press');
    let held,hovered=null;
    if(cdp){target.focus();await guardedFramedInput(target,{action,start,end:end||start,duration,deltaY:args.delta_y,watch,valid,frames:r0.frames,frameAllowed:allowedUrl,onMove,guardPoint:(p,type,down)=>recheck([p],down||type==='mouseReleased',true)});}
    else if(action==='hold')held=await holdPointer({target,start,duration,watch,onMove,guardPoint});
    else if(action==='drag')await dragPointer({target,start,end,duration,watch,onMove,guardPoint});
    else if(action==='click')await clickPointer({target,start,watch,onMove,guardPoint});
    else {target.focus();await guardPoint(start,'move');target.sendInputEvent({type:'mouseMove',...start});onMove(start);
      if(action==='scroll'){await guardPoint(start,'press');target.sendInputEvent({type:'mouseWheel',...start,deltaY:args.delta_y,deltaX:0,canScroll:true});}
      else {try{await watch.wait(75);}catch{}hovered=await readHoverCue(target,start,r0);}}
    return {action,...(held?{duration_ms:duration,held_ms:held.held_ms}:{}),...(hovered?{hovered}:{}),notice:'Input was sent to the visible page. Observe the result; this does not prove the intended action succeeded.'};
  }finally{watch.dispose();claimed.delete(target);if(used&&action!=='move')consume();}
}
module.exports={runVisualPointer,validateRequest};
