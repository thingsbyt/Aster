'use strict';
// Main process only. No page events/text or model-authored explanations are training labels.
function findNativeRanges(){const result=[];for(const e of document.querySelectorAll('input[type=range]')){if(result.length>=6)break;const s=getComputedStyle(e),r=e.getBoundingClientRect();if(e.disabled||e.readOnly||r.width<20||r.height<=0||r.width<=r.height||r.left<0||r.top<0||r.right>innerWidth||r.bottom>innerHeight||s.display==='none'||s.visibility!=='visible'||s.pointerEvents==='none'||/vertical/.test(s.writingMode))continue;const mid=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);if(mid!==e)continue;const num=(a,d)=>e.hasAttribute(a)&&e.getAttribute(a)!==''?Number(e.getAttribute(a)):d;const min=num('min',0),max=num('max',100),step=e.step==='any'?null:num('step',1);if(Number.isFinite(min)&&Number.isFinite(max)&&Number.isFinite(e.valueAsNumber)&&(step===null||Number.isFinite(step)))result.push({min,max,step,before:e.valueAsNumber});}return result;}
async function nativeRangeDomains(contents){try{const r=await contents.executeJavaScriptInIsolatedWorld(923,[{code:`(${findNativeRanges.toString()})()`}]);return Array.isArray(r)?r.slice(0,6):[];}catch{return [];}}
function resultObject(s){try{const v=JSON.parse(s);return v&&typeof v==='object'&&!Array.isArray(v)?v:null;}catch{return null;}}
function bindRecovery({memory,run,current,location,findRanges,invoke,notify=()=>{}}){
 return async(name,args)=>{
  const page=location();const host=page?.host;let ticket=null;const learned=()=>!!host&&current(page);
  if(name==='visual_pointer'&&args?.action==='drag'&&Number.isFinite(args.target_value)&&learned())ticket=memory.beginPointer(run,host,args.target_value);
  let receipt;try{receipt=await invoke(name,args);}catch(e){if(ticket)memory.cancelTrial(ticket);throw e;}
  if(!learned()){if(ticket)memory.cancelTrial(ticket);return receipt;}
  if(ticket){const backend=resultObject(receipt);if(!backend||backend.action!=='drag'||!['matched','not_matched'].includes(backend.status)){memory.cancelTrial(ticket);return receipt;}
   const result=await memory.observePointer(run,host,backend,ticket);if(!current(page))return receipt;
   const review=result.review;const reached=review.verified&&['matched-first','already-at-target','repaired'].includes(review.outcome);
   const text=review.outcome==='repaired'?`The first drag reached ${review.first}, not ${review.requested}. After ${review.corrections} correction(s), the same control read ${review.final}.`:reached?`The control read ${review.final}, matching the requested value.`:review.outcome==='not-matched'&&review.final!==null?`The control read ${review.final}, not the requested ${review.requested}; the goal was not met.`:'No consistent final readback established the requested value. Do not report the goal as achieved.';
   notify('activity','Self-check: '+text);if(result.learned)notify('activity',result.change==='revoked'?'Withdrew a local recovery lesson after counterevidence.':result.tier==='challenged'?'Suspended a recovery suggestion: recent readbacks did not support it.':`Local recovery lesson: ${result.tier}. This changes advice, not permissions.`);
   return JSON.stringify({...backend,ok:reached,unit_review:{outcome:review.outcome,goalMet:reached,detail:text,lesson:result.tier}});
  }
  // A miss alone is not evidence for learning. Only trained, allowlisted guidance can
  // reach a later run, only AFTER a relevant native control is observed on its page.
  if((name==='read_page'||name==='view_page')&&Object.values(memory.summary()).some(t=>t!=='none')){
    const ob=resultObject(receipt);if(ob){const ranges=await findRanges(page);if(current(page))for(const facts of ranges){const advice=memory.adviseRange(run,host,facts);if(advice.guidance){notify('activity','A local recovery lesson applies to this range. The next action still needs the usual permission.');return JSON.stringify({...ob,unit_guidance:advice.guidance});}}}
  }
  return receipt;
 };
}
module.exports={bindRecovery,nativeRangeDomains};
