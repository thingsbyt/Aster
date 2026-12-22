// Pip Arcade, public game interface v1. Only small, typed readings cross into the host.
(function(root){
'use strict';
const roles=['up','down','left','right','action','start','restart','pause'];
const known=/^(Arrow(Up|Down|Left|Right)|Space|Enter|Escape|Key[A-Z]|Digit[0-9]|ShiftLeft|ShiftRight)$/;
function keys(input){
  const out={};
  for(const role of roles)if(typeof input?.[role]==='string'&&known.test(input[role]))out[role]=input[role];
  return out;
}
function sanitize(data){
  if(!data||!['pip-v1','pip-sense'].includes(data.type))return null;
  const standard=data.type==='pip-v1',controls=keys(data.controls);
  if(standard&&(!Object.keys(controls).length||data.version!==1))return null;
  const list=(a,n)=>Array.isArray(a)?a.slice(0,n):[];
  const num=(v,f=0,l=0,h=1)=>Number.isFinite(v)?Math.max(l,Math.min(h,v)):f;
  function box(o){
    if(!Number.isFinite(o?.x)||!Number.isFinite(o?.y))return null;
    return {x:num(o.x),y:num(o.y),w:num(o.w,.05),h:num(o.h,.05),
      vx:num(o.vx,0,-10,10),vy:num(o.vy,0,-10,10),
      kind:['goal','hazard','enemy','ball'].includes(o.kind)?o.kind:'unknown'};
  }
  const metrics={};
  for(const r of list(data.metrics,20)){
    if(['score','health','lives','coins','level','team','opponent','points'].includes(r?.label)&&Number.isFinite(r.value))metrics[r.label]=num(r.value,0,-1e9,1e9);
  }
  const pixels=list(data.pixels,576);
  return {standard,controls,phase:['menu','playing','paused','waiting','over'].includes(data.phase)?data.phase:'unknown',
    ...(standard&&typeof data.actionReady==='boolean'?{actionReady:data.actionReady}:{}),
    ...(standard&&typeof data.reaction==='boolean'?{reaction:data.reaction}:{}),
    ...(standard&&Number.isFinite(data.charge)?{charge:num(data.charge)}:{}),
    outcome:['win','loss'].includes(data.outcome)?data.outcome:null,metrics,
    text:typeof data.text==='string'?data.text.slice(0,1500):'',player:box(data.player),
    objects:list(data.objects,80).map(box).filter(Boolean),
    pixels:pixels.length===576?pixels.map(p=>num(p,0,0,255)):[]};
}
// Serialized and executed only inside the game's asynchronous, isolated frame.
function install(){
  const send=()=>{
    try{
      const game=window.PipGame;if(!game)return;
      if(game.version!==1||typeof game.observe!=='function')throw Error('contract');
      const state=game.observe();
      if(!state||!Array.isArray(state.objects)||!game.controls)throw Error('observation');
      const metrics=[];
      for(const label of ['health','score','lives','level','team','opponent','points','coins'])if(Number.isFinite(state[label]))metrics.push({label,value:state[label]});
      parent.postMessage({type:'pip-v1',version:1,controls:game.controls,phase:state.phase,outcome:state.outcome,
        actionReady:typeof state.actionReady==='boolean'?state.actionReady:undefined,
        reaction:typeof state.reaction==='boolean'?state.reaction:undefined,
        charge:Number.isFinite(state.charge)?state.charge:undefined,
        player:state.player,objects:state.objects.slice(0,80),metrics},'*');
    }catch{parent.postMessage({type:'pip-invalid'},'*')}
  };
  window.addEventListener('load',send);
  setInterval(send,85);
}
const api={keys,sanitize,install,roles};
if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.GameContract=api;
})(globalThis);
