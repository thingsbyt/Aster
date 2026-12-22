'use strict';

const uncertain = new WeakSet();
const busy = new WeakSet();
const neutral = Object.freeze({ x: -1, y: -1 }); // relative to the original webContents, never the OS
const noop = () => {};
const END_ADJUST_LIMITS=Object.freeze({moves:4,stepPx:12,totalPx:24,ms:300});
const stopped = () => new Error('Action stopped or page changed. Take a fresh view_page screenshot.');
const asError = e => e instanceof Error ? e : new Error(String(e || 'Action stopped.'));

const {pointFromImage}=require('./deskdive-observation');
function durationFor(action,duration) {
  if(!Number.isInteger(duration)||duration<100||duration>3000) throw new Error((action==='hold'?'Hold':'Drag')+' duration must be between 100 and 3000 ms.');
  return duration;
}
function dragPath(start,end,duration) {
  const steps=Math.min(30,Math.max(5,Math.ceil(durationFor('drag',duration)/35)));
  return [start,...Array.from({length:steps},(_,i)=>({x:Math.round(start.x+(end.x-start.x)*(i+1)/steps),y:Math.round(start.y+(end.y-start.y)*(i+1)/steps)}))];
}
function requireUsablePointer(target) {
  if(!target || target.isDestroyed()) throw stopped();
  if(uncertain.has(target)) throw new Error('Pointer release could not be confirmed on this view. Close it and open a new view before sending more pointer input.');
}
// Fail closed on same-URL reloads, subframe navigations, a dead renderer or revoked live authority.
// A read that stalls is abortable; no asynchronous page operation may send input on our behalf.
function watchPointer({target,signal,stillValid=()=>true}) {
  const ac=new AbortController(), listeners=[];
  function abort(reason) { if(!ac.signal.aborted) ac.abort(asError(reason)); }
  const fromTask=()=>abort(stopped());
  function check() {
    if(!ac.signal.aborted) try { if(signal?.aborted||target.isDestroyed()||!stillValid()) abort(stopped()); } catch(e){abort(e);}
    if(ac.signal.aborted) throw ac.signal.reason;
  }
  for(const ev of ['did-start-navigation','did-navigate-in-page','render-process-gone','destroyed']) {
    const fn=()=>abort(new Error('The page or frame changed during the pointer action. Take a fresh view_page screenshot.'));
    target.on?.(ev,fn);listeners.push([ev,fn]);
  }
  signal?.addEventListener('abort',fromTask,{once:true});
  if(signal?.aborted)fromTask();
  const poll=setInterval(()=>{try{check();}catch{}},40);
  function race(value,timeout=0) {
    // The operation may synchronously revoke the lease before returning its promise.
    // Observe its eventual rejection even when the cancellation wins immediately.
    const job=Promise.resolve(value);try{check();}catch(e){job.catch(noop);throw e;}
    return new Promise((resolve,reject)=>{
      let timer;
      const done=()=>{clearTimeout(timer);ac.signal.removeEventListener('abort',cancel);};
      const cancel=()=>{done();reject(ac.signal.reason);};
      ac.signal.addEventListener('abort',cancel,{once:true});
      if(timeout)timer=setTimeout(()=>abort(new Error('Pointer inspection timed out; the input was interrupted.')),timeout);
      job.then(v=>{done();try{check();resolve(v);}catch(e){reject(e);}},e=>{done();reject(e);});
      if(ac.signal.aborted)cancel();
    });
  }
  function wait(ms) {
    check();return new Promise((resolve,reject)=>{
      const finish=()=>{ac.signal.removeEventListener('abort',cancel);try{check();resolve();}catch(e){reject(e);}};
      const timer=setTimeout(finish,ms),cancel=()=>{clearTimeout(timer);ac.signal.removeEventListener('abort',cancel);reject(ac.signal.reason);};
      ac.signal.addEventListener('abort',cancel,{once:true});if(ac.signal.aborted)cancel();
    });
  }
  return {signal:ac.signal,check,wait,race,abort,dispose(){clearInterval(poll);signal?.removeEventListener('abort',fromTask);for(const [ev,fn] of listeners)target.removeListener?.(ev,fn);}};
}

async function heldGesture({action,target,start,end=start,duration,signal,stillValid=()=>true,onMove=noop,guardPoint=noop,watch,refineEnd,guardSegment}) {
  if(action!=='click')durationFor(action,duration);
  if(refineEnd&&(action!=='drag'||typeof refineEnd!=='function'||typeof guardSegment!=='function'))throw new Error('A held adjustment requires a guarded drag.');
  requireUsablePointer(target);if(busy.has(target))throw new Error('Another pointer gesture is in progress on this view.');
  const path=action==='drag'?dragPath(start,end,duration):[start];
  const owned=!watch;watch ||= watchPointer({target,signal,stillValid});
  let down=false,last=start,deadline,fineTimer,releaseError=null;
  function release(point) {
    if(!down)return;
    down=false; // synchronous, idempotent, including navigation triggered by a release
    if(target.isDestroyed()){releaseError=new Error('The original view closed before a mouse release could be delivered.');return;}
    const up=p=>target.sendInputEvent({type:'mouseUp',...p,button:'left',clickCount:1});
    try{up(point);}catch{
      try{up(neutral);releaseError=new Error('The intended mouse release failed; a cleanup release was sent off-content on the original view.');}
      catch{uncertain.add(target);releaseError=new Error('Mouse release delivery failed twice on the original view; its button state is unknown. Further visual_pointer input on this view is blocked.');}
    }
  }
  const interrupted=()=>release(neutral);
  const checkPoint=async(p,phase,index)=>{watch.check();const observation=await watch.race(guardPoint(p,phase,index),1200);watch.check();return observation;};
  busy.add(target);watch.signal.addEventListener('abort',interrupted,{once:true});
  try{
    watch.check();target.focus();await checkPoint(start,'move',0);target.sendInputEvent({type:'mouseMove',...start});onMove(start);
    await checkPoint(start,'press',0);down=true; // even a send that throws may have enqueued the press
    target.sendInputEvent({type:'mouseDown',...start,button:'left',clickCount:1});
    const began=performance.now();deadline=setTimeout(()=>watch.abort(new Error('The bounded pointer gesture timed out.')), (duration||0)+(action==='hold'?125:1500));
    if(action==='drag') {
      for(let i=1;i<path.length;i++){
        await watch.wait(Math.max(0,began+duration*i/(path.length-1)-performance.now()));
        const p=path[i];await checkPoint(p,'drag',i);target.sendInputEvent({type:'mouseMove',...p,modifiers:['leftButtonDown']});last=p;onMove(p);
      }
      if(refineEnd){
        // Optional trusted native-slider finish ONLY: no new press. The driver, not
        // the planner, owns masking, release, time, horizontal travel and count limits.
        const limits=END_ADJUST_LIMITS,expires=performance.now()+limits.ms;
        const overdue=()=>watch.abort(new Error('The final held adjustment timed out; the input was interrupted.'));
        const checkTime=()=>{if(performance.now()>=expires)overdue();watch.check();};
        fineTimer=setTimeout(overdue,limits.ms);let travel=0;
        for(let moves=0;moves<=limits.moves;moves++){
          await watch.wait(18);checkTime();
          const value=await checkPoint(last,'sample',moves);checkTime();
          const next=refineEnd({...last},value,{movesLeft:limits.moves-moves,stepPx:Math.min(limits.stepPx,limits.totalPx-travel)});
          if(!next||moves===limits.moves||travel===limits.totalPx)break;
          const dx=next.x-last.x,dist=Math.abs(dx);
          if(!Number.isSafeInteger(next.x)||next.y!==last.y||!dist||dist>limits.stepPx||dist+travel>limits.totalPx)throw new Error('Held adjustment exceeds its bounded horizontal path.');
          // Inspect each integer pixel on the small segment including the origin;
          // a one-pixel occluder must not be crossed under pointer capture.
          const segment=Array.from({length:dist+1},(_,i)=>({x:last.x+i*Math.sign(dx),y:last.y}));
          await watch.race(guardSegment(segment,value),limits.ms);checkTime();
          const p=segment.at(-1);target.sendInputEvent({type:'mouseMove',...p,modifiers:['leftButtonDown']});last=p;travel+=dist;onMove(p);
        }
      }
    }else if(action==='hold'){
      while(performance.now()-began<duration){await watch.wait(Math.min(40,Math.max(0,duration-(performance.now()-began))));await checkPoint(start,'hold',0);}
    }
    await checkPoint(last,'release',path.length-1);release(last);if(releaseError)throw releaseError;
    return {held_ms:Math.round(performance.now()-began)};
  }finally{
    clearTimeout(deadline);clearTimeout(fineTimer);release(neutral);watch.signal.removeEventListener('abort',interrupted);if(owned)watch.dispose();busy.delete(target);
    if(releaseError)throw releaseError;
  }
}
const dragPointer=opts=>heldGesture({...opts,action:'drag',duration:opts.duration??500});
const holdPointer=opts=>heldGesture({...opts,action:'hold',duration:opts.duration??500});
const clickPointer=opts=>heldGesture({...opts,action:'click'});
module.exports={END_ADJUST_LIMITS,quarantinePointer:target=>uncertain.add(target),pointFromImage,dragPath,durationFor,watchPointer,requireUsablePointer,dragPointer,holdPointer,clickPointer};
