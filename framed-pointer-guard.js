'use strict';
// Keep Chromium's existing OOPIF hit testing, approval and input path. Borrow ONLY our
// own already-attached debugger for re-inspections; never displace a debugger owner.
const {inspectFramedPoints,dispatchFramedInput}=require('./frame-inspection-cdp');
const {quarantinePointer}=require('./pointer-control');
function inspectorFacade(target,borrowed,ids) {
  const d=target.debugger;let leaf;
  return {debugger:{isAttached:()=>borrowed?false:d.isAttached(),attach:v=>{if(!borrowed)d.attach(v);},detach:()=>{if(!borrowed)d.detach();},async sendCommand(method,params,session){
    const res=await d.sendCommand(method,params,session);
    if(method==='DOM.resolveNode')leaf=params.backendNodeId;
    if(method==='Runtime.callFunctionOn'&&res.result?.value&&!res.result.value.iframe)ids.push(leaf);
    return res;
  }}};
}
async function inspectFrameRoute(target,points,permit,borrowed=false){
  const ids=[];const rows=await inspectFramedPoints(inspectorFacade(target,borrowed,ids),points,permit);
  if(ids.length!==rows.length||!ids.every(Number.isInteger))throw new Error('The embedded hit targets cannot be bound safely.');
  return rows.map((row,i)=>({...row,frameNode:ids[i]}));
}
function framedPath(start,end,duration){
  const n=Math.max(2,Math.min(30,Math.ceil(duration/25)));
  return [start,...Array.from({length:n},(_,i)=>({x:Math.round(start.x+(end.x-start.x)*(i+1)/n),y:Math.round(start.y+(end.y-start.y)*(i+1)/n)}))];
}
async function guardedFramedInput(target,{watch,guardPoint,...opts}){
  const d=target.debugger;let owned=false,down=false,failed=false,cleanup=null,releaseError=null;
  function clean(){
    if(!down)return cleanup;down=false;
    const up=()=>d.sendCommand('Input.dispatchMouseEvent',{type:'mouseReleased',x:-1,y:-1,button:'left',buttons:0,clickCount:1});
    cleanup=(async()=>{try{await up();}catch{try{await up();}catch{quarantinePointer(target);releaseError=new Error('Embedded mouse release delivery failed. Further visual_pointer input on this view is blocked.');}}})();
    return cleanup;
  }
  function cancel(){failed=true;void clean();}
  const adapter={debugger:{isAttached:()=>d.isAttached(),attach:v=>{d.attach(v);owned=true;},detach(){},async sendCommand(method,args,session){
    if(method!=='Input.dispatchMouseEvent')return d.sendCommand(method,args,session);
    const {type,x,y}=args;
    try{
      if(failed||watch.signal.aborted){if(type==='mouseReleased'){await clean();return {};}watch.check();throw new Error('Embedded input was interrupted.');}
      watch.check();await watch.race(guardPoint({x,y},type,down),1800);watch.check();
      if(type==='mousePressed')down=true;
      const r=await d.sendCommand(method,args,session);if(type==='mouseReleased')down=false;return r;
    }catch(err){failed=true;await clean();throw err;}
  }}};
  watch.signal.addEventListener('abort',cancel,{once:true});
  try{await dispatchFramedInput(adapter,{...opts,signal:watch.signal});if(failed)throw new Error('Embedded input was interrupted.');}
  finally{watch.signal.removeEventListener('abort',cancel);await clean();if(owned)try{d.detach();}catch{}if(releaseError)throw releaseError;}
}
module.exports={inspectFrameRoute,framedPath,guardedFramedInput};
