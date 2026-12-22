'use strict';
const MAX_DRAGS=3;
const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
function receipt(requested,range=null){
  return {action:'drag',status:'unsupported',requested,before:range?.value??null,first_after:null,after:range?.value??null,min:range?.min??null,max:range?.max??null,step:range?.step??null,corrections:0,attempts:[],reason:'unsupported_control'};
}
// Strict numeric equality except floating-point representation noise. Never silently round
// the user's goal to a different step or declare a close-but-different stop a match.
function same(a,b,step){
  const tolerance=Math.min(8*Number.EPSILON*Math.max(Number.MIN_VALUE,Math.abs(a),Math.abs(b)),step===null?Infinity:step*1e-7);
  return Math.abs(a-b)<=tolerance;
}
function rangeRequestReason(r,goal){
  if(!Number.isFinite(goal))throw new Error('target_value must be a finite number.');
  if(!r)return 'unsupported_control';
  if(goal<r.min||goal>r.max)return 'outside_range';
  if(r.step!==null){const n=(goal-r.base)/r.step;if(!Number.isFinite(n)||!same(goal,r.base+Math.round(n)*r.step,r.step))return 'off_step';}
  return null;
}
function rail(r,bounds,y){
  const lo=Math.max(0,Math.ceil(r.left)),hi=Math.min(bounds.width-1,Math.ceil(r.right)-1);
  if(hi<=lo||!(y>=r.top&&y<r.bottom&&y>=0&&y<bounds.height))return null;
  return {lo,hi,y};
}
// Last stroke only. Every sample is an actual read from the held native control.
// Bracket observed values in the physical rail direction, handling RTL and integer
// pixels without guessing thumb geometry. Disagreement or a plateau ends refinement.
function finalAdjuster({r,requested,path,width,span,direction,history,priorValue}){
  const samples=[],stops=history.map(p=>({x:p.x,v:p.value}));
  function propose(p,v,{movesLeft,stepPx}){
    if(!Number.isFinite(v)||v<r.min||v>r.max)throw new Error('The held slider no longer exposes a valid value.');
    const prev=samples.at(-1);samples.push({x:p.x,v});
    if(same(v,requested,r.step)||!movesLeft||stepPx<=0)return null;
    // No evidence of a live response. Do not chase a stale/release-only value, a
    // reversal, or an unchanged quantized reading with a stream of extra input.
    if(!prev&&same(v,priorValue,r.step))return null;
    if(prev&&(v-prev.v)*(p.x-prev.x)*direction<=0)return null;
    const known=[...stops,...samples];let below=null,above=null;
    for(const a of known){
      if(a.v<requested&&(!below||a.v>below.v||(a.v===below.v&&a.x*direction>below.x*direction)))below=a;
      if(a.v>requested&&(!above||a.v<above.v||(a.v===above.v&&a.x*direction<above.x*direction)))above=a;
    }
    let lo=path.lo,hi=path.hi,x;
    if(below&&above){
      if((above.x-below.x)*direction<=0)return null;
      lo=Math.max(lo,Math.min(below.x,above.x)+1);hi=Math.min(hi,Math.max(below.x,above.x)-1);
      x=below.x+(requested-below.v)/(above.v-below.v)*(above.x-below.x);
    }else x=p.x+direction*(requested-v)/span*width;
    if(direction*Math.sign(requested-v)>0){lo=Math.max(lo,p.x+1);hi=Math.min(hi,p.x+stepPx);}
    else{lo=Math.max(lo,p.x-stepPx);hi=Math.min(hi,p.x-1);}
    if(lo>hi||!Number.isFinite(x))return null;
    x=clamp(Math.round(x),lo,hi);if(known.some(a=>a.x===x))return null;
    return {x,y:p.y};
  }
  return {propose,samples};
}
async function runRangeFeedback({requested,range:r,start,explicitEnd,bounds,drag,observe}){
  const out=receipt(requested,r),invalid=rangeRequestReason(r,requested);
  if(invalid)return {...out,reason:invalid};
  const path=rail(r,bounds,start.y);if(!path)return {...out,reason:'unavailable_geometry'};
  const width=r.right-r.left,span=r.max-r.min,direction=r.rtl?-1:1;
  const nominal=v=>r.left+(r.rtl?(r.max-v)/span:(v-r.min)/span)*width;
  const xFor=x=>clamp(Math.round(x),path.lo,path.hi);
  if(explicitEnd&&(explicitEnd.x<path.lo||explicitEnd.x>path.hi||explicitEnd.y<r.top||explicitEnd.y>=r.bottom))return {...out,reason:'not_on_same_range'};
  if(same(r.value,requested,r.step))return {...out,status:'matched',reason:'already_at_target'};
  let from=start,to=explicitEnd||{x:xFor(nominal(requested)),y:path.y},current=r.value;
  const history=[];
  for(let i=0;i<MAX_DRAGS;i++){
    const before=current,finish=i===MAX_DRAGS-1?finalAdjuster({r,requested,path,width,span,direction,history,priorValue:before}):null;
    await drag(from,to,before,finish?.propose);current=await observe();
    if(!Number.isFinite(current)||current<r.min||current>r.max)throw new Error('The slider no longer exposes a valid value. Do not assume the requested value was reached.');
    const fraction=x=>clamp((x-r.left)/width,0,1),samples=finish?.samples||[];
    const attempt={before,after:current,end_fraction:fraction(samples.at(-1)?.x??to.x)};
    if(samples.length)out.held_samples=samples.map(s=>({value:s.v,end_fraction:fraction(s.x)}));
    out.attempts.push(attempt);
    if(i===0)out.first_after=current;out.after=current;out.corrections=i;
    if(same(current,requested,r.step))return {...out,status:'matched',reason:'observed_target'};
    history.push({x:to.x,value:current});if(i+1===MAX_DRAGS)break;
    // Use the last physical attempt, not the value we hoped to have sent. A second
    // observation gives a local secant slope (when it agrees with the axis direction).
    let slope=direction*width/span;
    if(i>0){const prev=history[i-1],calibrated=(to.x-prev.x)/(current-prev.value);
      if(Number.isFinite(calibrated)&&calibrated*direction>0&&Math.abs(calibrated/slope)<=4)slope=calibrated;
      else if(same(current,prev.value,r.step))return {...out,status:'not_matched',reason:'no_progress'};
    }
    const error=requested-current;let x=xFor(to.x+error*slope);
    if(x===to.x)x=xFor(to.x+direction*Math.sign(error));
    if(history.some(p=>p.x===x))return {...out,status:'not_matched',reason:'pixel_limit'};
    from=to;to={x,y:from.y};
  }
  return {...out,status:'not_matched',reason:'attempt_limit'};
}
module.exports={MAX_DRAGS,receipt,rangeRequestReason,runRangeFeedback};
