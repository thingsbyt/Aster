// PipPlay 1 - local, finite actions, explicit outcomes. Requires Aster's pip-core.js.
(function(root){
'use strict';
function create({id,skills,random=Math.random,storage}){
  if(!/^[a-z][a-z0-9_.-]{0,69}$/.test(id))throw Error('Choose a stable game id');
  const gameKey='pip.play.1.'+id,Core=root.PipCore;
  const names=Object.keys(skills),features=[...new Set(names.flatMap(k=>skills[k].features))];
  const capabilities=Object.fromEntries(names.map(k=>[k,[...skills[k].actions]]));
  const manifest={features,capabilities},blank=Core.create(manifest);
  const rows=[];
  for(const [i,k] of names.entries()){
    const {actions,features:f}=skills[k];
    if(f.length>3||new Set(f).size!==f.length)throw Error('Use 0 to 3 distinct features per skill');
    for(let m=0;m<2**f.length;m++)actions.forEach((arm,a)=>{
      rows.push({name:'game_'+i+'_'+m+'_'+a,skill:k,signals:f.filter((s,j)=>m&(1<<j)),arm});
    });
  }
  if(!rows.length||rows.length>24||new Set(rows.map(r=>r.arm)).size!==Object.values(capabilities).flat().length)throw Error('Use 1-24 channels and distinct action names');
  const schema=JSON.stringify(rows),fresh=()=>Core.bind(blank,manifest);
  let core=fresh(),persistent=false,open=new WeakSet();
  try{
    if(storage===undefined)storage=root.localStorage;
    const saved=JSON.parse(storage.getItem(gameKey)||'null');
    if(saved&&saved.schema===schema&&JSON.stringify(saved.state.capabilities)===JSON.stringify(capabilities)){
      core=Core.bind(saved.state,manifest);
    }
  }catch{}
  function save(){
    try{storage.setItem(gameKey,JSON.stringify({schema,state:core.snapshot()}));persistent=true}
    catch{persistent=false}
  }
  save();
  function readings(){
    const channels=new Map(core.curiosity().map(r=>[r.name,r]));
    return rows.map(r=>({...r,signals:[...r.signals],n:0,ok:0,p:.5,priority:1,...channels.get(r.name)}));
  }
  function matches(skill,signals){
    if(!names.includes(skill)||!Array.isArray(signals)||signals.some(s=>!skills[skill].features.includes(s)))throw Error('Unknown observation');
    return readings().filter(r=>r.skill===skill&&r.signals.length===new Set(signals).size&&r.signals.every(s=>signals.includes(s)));
  }
  function choose(skill,signals=[]){
    const options=matches(skill,signals),total=options.reduce((a,r)=>a+r.n,0);
    const [recommended]=core.recommend(skill,signals);
    const unseen=options.filter(r=>!r.n);
    let reason,chosen;
    if(unseen.length){
      reason='testing';chosen=unseen[Math.floor(random()*unseen.length)];
    }else if(recommended&&random()>.08){
      reason='controller';chosen=options.find(r=>r.arm===recommended);
    }else{
      // Uncertainty bonus fades with experience. Surprise from Pip's last
      // prediction keeps a small incentive to revisit changing conditions.
      const score=r=>r.p+.45*Math.sqrt(Math.log(1+total)/(1+r.n))+.055*r.priority;
      const best=options.reduce((a,b)=>a.p>=b.p?a:b);
      chosen=options.reduce((a,b)=>score(a)>score(b)?a:b);
      if(random()<.045)chosen=options[Math.floor(random()*options.length)];
      reason=chosen===best?'preferred':'exploring';
    }
    const ticket={skill,signals:[...chosen.signals],arm:chosen.arm,reason,estimate:chosen.p};
    open.add(ticket);return ticket;
  }
  function resolve(ticket,success){
    if(!open.has(ticket)||typeof success!=='boolean')return false;
    const {skill,signals,arm}=ticket,channel=matches(skill,signals).find(r=>r.arm===arm);
    if(!channel)throw Error('Unknown action');
    open.delete(ticket);
    core.learn(skill,signals,[arm],success);
    core.sense(channel.name,success);
    save();return true;
  }
  function report(){
    const rows=readings(),stats={};
    for(const {arm,n,ok} of rows){
      const r=stats[arm]??={n:0,ok:0};r.n+=n;r.ok+=ok;
    }
    return {rows,stats,progress:core.progress(),persistent};
  }
  function reset(){open=new WeakSet();core=fresh();save()}
  return {choose,resolve,discard:ticket=>open.delete(ticket),report,reset};
}
root.PipPlay={create};
})(globalThis);
