'use strict';
// Persist only labels from this closed set. Never write the rejected model
// response, references, request or raw error into a diagnostic.
const labels={
 setup:'Build setup',prompt:'Prompt editing',research:'Reference research',layout:'Scene planning',
 speed:'Route speed correction',modeling:'Asset modeling',export:'Blender export',vision:'Visual review'
};
function feedback(mode){
 let stage=mode==='enhance'?'prompt':'setup',exportStarted=false;
 function enter(value){
  if(!Object.hasOwn(labels,value))return;
  stage=value;
  if(value==='export')exportStarted=true;
 }
 function waiting(seconds){
  return labels[stage]+' / waiting for the local model ('+seconds+'s)';
 }
 function failure(error){
  const speed=error?.code==='ASTER_ROUTE_SPEED'&&/^[a-z][a-z0-9_-]{0,23}$/.test(error.asset||'');
  const title=labels[stage]+' failed';
  const lines=[{name:title,state:'missing'}];
  if(error?.code==='ASTER_SCENE_LOSS')lines.push({name:'The proposed layout dropped existing assets, routes or placements. The earlier export is unchanged.',state:'missing'});
  if(error?.code==='ASTER_OUTPUT_LIMIT')lines.push({name:'The local model reached its reply limit',state:'missing'});
  if(error?.code==='ASTER_RADIUS'){
   const f=error.radiusField;
   if(f&&['loft','sweep'].includes(f.shape)&&['X radius','Z radius','radius'].includes(f.name)&&Number.isInteger(f.row)&&Number.isInteger(error.part)&&[256,1200].includes(f.limit)){
    const value=f.description=='non-numeric'||Number.isFinite(Number(f.description))?String(f.description):'invalid';
    const id=/^[a-z][a-z0-9_-]{0,23}$/.test(error.asset||'')?error.asset+' / ':'';
    lines.push({name:id+'part '+error.part+' / '+(f.shape==='loft'?'ring ':'point ')+(f.row+1)+' / '+f.name+' '+value+' outside 0.0001 to '+f.limit+' m or invalid taper',state:'missing'});
   }
  }
  if(error?.code==='ASTER_WATER_PLANE')lines.push({name:'Water surface rises too far above or below its local waterline. Check the Y axis.',state:'missing'});
  if(speed)lines.push({name:'Invalid route speed for '+error.asset+' (expected 0.01 to 70 m/s)',state:'missing'});
  if(mode!=='enhance'&&!exportStarted)lines.push({name:'Blender export did not start',state:'review'});
  const report={kind:mode==='enhance'?'prompt':'scene',stage:'failed',lines};
  return {report,summary:lines.map(l=>l.name).join('. ')+'.',title};
 }
 return {enter,waiting,failure};
}
async function waitForReply(fn,notify,signal){
 if(!notify)return fn();
 const start=Date.now();
 const timer=setInterval(()=>{if(!signal?.aborted)notify(Math.floor((Date.now()-start)/1000));},15000);
 timer.unref?.();
 try{return await fn();}finally{clearInterval(timer);}
}
module.exports={feedback,waitForReply};

