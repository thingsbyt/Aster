// Common policy over public sensors. No access to the game's JS heap.
(function(root){
'use strict';
const abs=Math.abs,clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
function motion(a,b){
  if(a?.length!==576||b?.length!==576)return null;
  let n=0,x=0,y=0;
  for(let i=0;i<576;i++)if(abs(a[i]-b[i])>27){
    x+=(i%32+.5)/32;y+=(Math.floor(i/32)+.5)/18;n++;
  }
  return {fraction:n/576,x:n?x/n:.5,y:n?y/n:.5};
}
function grade(before,after){
  if(!before||['over','menu','paused','waiting'].includes(before.phase)||['menu','paused','waiting'].includes(after.phase))return null;
  if(after.phase==='over'&&after.outcome)return {ok:after.outcome==='win',label:after.outcome};
  const m=before.metrics,n=after.metrics;
  // A game with a separate individual counter must not teach a
  // movement or a throw simply because an ally scored.
  const personal=after.standard&&Number.isFinite(n.points)&&Number.isFinite(m.points);
  for(const k of personal?['health','lives','points','coins']:['health','lives','team','opponent','score','points','coins']){
    if(!Number.isFinite(m[k])||!Number.isFinite(n[k])||m[k]===n[k])continue;
    const delta=n[k]-m[k];
    if(!after.standard&&k==='opponent'&&/\b(?:assist|teammate scored|team volley)\b/i.test(after.text))continue;
    // A replacement round or menu may reset all meters at once.
    if((k==='team'||k==='opponent')&&delta>0)continue;
    if(k==='score'&&n[k]===0&&m[k]>1&&after.phase==='over')continue;
    return {ok:k==='opponent'?delta<0:delta>0,label:k+' '+(delta>0?'+':'')+Number(delta.toFixed(2))};
  }
  return null;
}
// Human examples are a separate, bounded policy. A demonstration is not a
// success, and replaying one must never train an unrelated PipPlay trial.
const moves=['left','right','up','down','action'];
const rolesFor=mask=>moves.filter((_,i)=>mask&(1<<i));
const usable=(controls,role)=>controls[role]&&controls[role]!==controls.pause&&controls[role]!=='Escape';
function actionMask(controls,codes){
  if(!Array.isArray(codes))return 0;
  let mask=0;
  for(const [i,role] of moves.entries()){
    const code=controls[role];
    if(usable(controls,role)&&(codes.includes(code)||codes.includes(role)))mask|=1<<i;
  }
  return (mask&3)===3||(mask&12)===12?0:mask;
}
function scene(s){
  if(s.phase!=='playing'&&s.phase!=='unknown')return 0;
  const p=s.player,axis=x=>x<.22?0:x>.78?2:1;
  const direction=x=>x<-.05?0:x>.05?2:1;
  if(p||s.objects.length){
    // Quantize a nearby target and a nearby obstacle independently. Two
    // otherwise similar frames can require opposite moves.
    let goal=0,danger=0,nearGoal=Infinity,nearDanger=Infinity;
    for(const o of s.objects){
      const dx=o.x-(p?.x??.5),dy=o.y-(p?.y??.5),d=dx*dx+dy*dy;
      const kind=['goal','enemy','hazard','ball'].indexOf(o.kind)+1;
      const bucket=1+direction(dx)+3*direction(dy)+9*Number(d<.065)+18*kind;
      if(kind===3||kind===4){
        if(d<nearDanger){danger=bucket;nearDanger=d}
      }else if(d<nearGoal){goal=bucket;nearGoal=d}
    }
    const position=p?1+axis(p.x)+3*axis(p.y):0;
    // Each object has 90 buckets plus absence. Ten position buckets
    // reserve scene IDs 1..82810, disjoint from the 12 canvas bins below.
    const mode=s.reaction===true?2:s.actionReady===false?1:0;
    return mode*100000+1+position+10*(goal+91*danger);
  }
  // Unlabelled canvas: one coarse contrast centroid. Never keep an image.
  if(s.pixels.length===576){
    const mean=s.pixels.reduce((sum,n)=>sum+n,0)/576;
    let x=0,y=0,total=0;
    s.pixels.forEach((v,i)=>{
      const w=Math.max(0,abs(v-mean)-16);
      total+=w;x+=w*(i%32+.5);y+=w*(Math.floor(i/32)+.5);
    });
    if(total>100)return 83000+Math.floor(x/total/8)+4*Math.floor(y/total/6);
  }
  return 0;
}
function examplesFor(id,storage){
  // Per file, keep only recent aggregate rows of integers:
  // scene, action mask, human count, human gains/losses, replay gains/losses.
  const key='pip.demo.1.'+id,limit=128,rows=new Map();
  let examples=0,used=0,persistent=false,last='',action=[],matched=false,before=null;
  let transferred=0,gains=0,losses=0,source='',lastReplay='';
  let pending=null,lastSample=-Infinity,prior=0,since=null,restUntil=0;
  try{
    if(storage===undefined)storage=root.localStorage;
    const raw=storage?.getItem(key);
    const saved=raw&&raw.length<16384?JSON.parse(raw):null;
    if(Array.isArray(saved)&&Number.isSafeInteger(saved[0])&&saved[0]>=0&&saved.length<=limit+1){
      for(const r of saved.slice(1)){
        if(!Array.isArray(r)||r.length!==7||!r.every(n=>Number.isSafeInteger(n)&&n>=0))continue;
        const [state,mask,n,good,bad]=r;
        const base=state%100000;
        if(!base||base>83011||state>282810||!mask||mask>31||(mask&3)===3||(mask&12)===12||
           !n||good+bad>n||r.slice(2).some(v=>v>255))continue;
        rows.set(state*32+mask,r);
      }
      if(rows.size){examples=saved[0];persistent=true}
    }
  }catch{}
  function save(){
    try{
      storage.setItem(key,JSON.stringify([examples,...rows.values()]));persistent=true;
    }catch{persistent=false}
  }
  function report(){
    return {examples,contexts:new Set([...rows.values()].map(r=>r[0])).size,
      used,transferred,gains,losses,source,lastReplay,persistent,action:[...action],last,matched,available:!!before};
  }
  function stop(){
    rejected.clear();before=pending=since=null;lastSample=-Infinity;prior=restUntil=0;
    matched=false;action=[];source='';
  }
  function reset(){
    stop();rows.clear();examples=used=transferred=gains=losses=0;last=lastReplay='';persistent=false;
    try{
      if(storage.removeItem)storage.removeItem(key);
      else storage.setItem(key,'[]');
    }catch{}
  }
  function observe(s,c,now,codes){
    const state=scene(s),mask=actionMask(c,codes);
    const recent=before&&now>before.time&&now-before.time<=600;
    const from=recent?before.state:0;
    const result=from&&mask?grade(before,s):null;
    // Keys describe the interval ending at this fresh reading. Never
    // attribute a change across a pause, missed feed or controller handoff.
    before=state?{state,time:now,phase:s.phase,metrics:{...s.metrics}}:null;
    action=rolesFor(mask);
    const pair=from*32+mask;
    if(from&&mask&&(state||s.phase==='over')&&(pair!==prior||now-lastSample>=220||result)){
      const row=rows.get(pair)||[from,mask,0,0,0,0,0];
      if(row[2]>=255)for(let i=2;i<=4;i++)row[i]>>=1;
      row[2]++;
      if(result){row[result.ok?3:4]++;last=result.label}
      rows.delete(pair);rows.set(pair,row);
      if(rows.size>limit)rows.delete(rows.keys().next().value);
      examples++;lastSample=now;save();
    }
    matched=!!(from&&mask&&pick(from,c)?.mask===mask);
    prior=mask?pair:0;
    return report();
  }
  // Compare relative positions across regions of the playfield. Keep the
  // object kinds, direction of risk, readiness and prompt state distinct.
  // No nearest-neighbour guesses across unrelated canvas or menu frames.
  function similarity(a,b){
    if(a===b)return 1;
    if(Math.floor(a/100000)!==Math.floor(b/100000))return 0;
    a%=100000;b%=100000;
    if(a>=83000||b>=83000)return 0;
    let aa=Math.floor((a-1)/10),bb=Math.floor((b-1)/10);
    if(!aa||!bb)return 0;
    let weight=.85;
    for(let i=0;i<2;i++){
      const x=(aa%91)-1,y=(bb%91)-1;
      aa=Math.floor(aa/91);bb=Math.floor(bb/91);
      if(x===y)continue;
      if(x<0||y<0||Math.floor(x/18)!==Math.floor(y/18)||x%9!==y%9)return 0;
      // Distance matters for threats. For a goal it can differ by one band.
      if(i===1)return 0;
      weight*=.7;
    }
    return weight;
  }
  function pick(state,c){
    if(!state)return null;
    const votes=new Map(),veto=new Set();
    let total=0,local=0;
    for(const r of rows.values()){
      const [at,mask,n,good,bad,passed,failed]=r;
      const similarityWeight=similarity(state,at);
      if(!similarityWeight)continue;
      if(at===state)local+=n;
      if(bad>good||failed>passed){
        if(at===state)veto.add(mask);
        continue;
      }
      if(rolesFor(mask).some(role=>!usable(c,role)))continue;
      const weight=similarityWeight*(at===state?2:1)*Math.min(12,n);
      total+=weight;
      const v=votes.get(mask)||{mask,weight:0,count:0,rows:[],exact:null};
      v.weight+=weight;v.count+=n;v.rows.push(r);
      if(at===state)v.exact=r;
      votes.set(mask,v);
    }
    const best=[...votes.values()].sort((a,b)=>b.weight-a.weight)[0];
    if(!best||veto.has(best.mask)||best.weight<.7*total)return null;
    // A single successful transition can justify trying the move in that
    // exact scene. Sparse evidence from different scenes needs consensus.
    if(best.exact&&(best.exact[2]>=3||best.exact[3]>best.exact[4])&&best.exact[2]>=.7*local)
      return {mask:best.mask,row:best.exact,source:'exact'};
    if(best.count<3||best.rows.length<2||local&&(!best.exact||best.exact[2]<.7*local))return null;
    return {mask:best.mask,row:best.exact,source:'similar'};
  }
  function feedback(result,now){
    const prev=pending;pending=null;matched=false;action=[];
    if(!prev||!result||now<=prev.time||now-prev.time>600)return false;
    lastReplay=result.label;
    if(result.ok)gains++;else losses++;
    const r=prev.row;
    if(!r){
      // Do not penalize a teacher's original, different situation for
      // a bad transfer. Veto this pair for the remainder of the round.
      if(!result.ok){rejected.add(prev.state*32+prev.mask);if(rejected.size>128)rejected.delete(rejected.keys().next().value)}
      return true;
    }
    if(r[5]+r[6]>=255){r[5]>>=1;r[6]>>=1}
    r[result.ok?5:6]++;save();
    return true;
  }
  const rejected=new Set();
  function imitate(s,c,now){
    before=null;
    if(!rows.size||now<restUntil)return null;
    // Periodically return control to exploration even in an unchanging scene.
    if(since!==null&&now-since>=650){restUntil=now+900;since=null;return null}
    const state=scene(s),choice=pick(state,c);
    if(!choice||rejected.has(state*32+choice.mask)){since=null;return null}
    if(since===null)since=now;
    matched=true;used++;action=rolesFor(choice.mask);source=choice.source;
    if(source==='similar')transferred++;
    pending={...choice,state,time:now};
    return action.map(role=>c[role]);
  }
  return {observe,report,stop,reset,feedback,imitate};
}
function create({id,storage,random=Math.random}){
  const brain=root.PipPlay.create({id,storage,random,skills:{
    route:{actions:['pursue','guard'],features:['risk']},
    timing:{actions:['tap','hold'],features:['busy']},
    search:{actions:['sweep','weave'],features:['busy']}
  }});
  const demos=examplesFor(id,storage);
  let last=null,trial=null,start=0,pressAt=-1e5,tries=0,decision='',event='',lastEvent=0,rounds=0,wins=0;
  let prevPhase='',didPlay=false,whole=false,steer=0,switched=0,pressing=false;
  // Aiming and key timing are separate decisions. Track a press through
  // its release and cooldown even when the nearest object changes.
  let motor=null,nextPress=-Infinity,responding=false;
  let cycles=0,scoring=0;
  function clearMotor(){
    if(motor)brain.discard(motor.ticket);
    motor=null;responding=false;nextPress=-Infinity;
  }
  function closeMotor(hit,now,label){
    if(!motor)return;
    const ticket=motor.ticket;
    if(brain.resolve(ticket,hit)){
      cycles++;if(hit)scoring++;
      event=ticket.arm+' / '+label;lastEvent=now;
    }
    motor=null;
  }
  function updateMotor(s,now){
    if(!motor)return false;
    if(s.phase!=='playing'||now<=motor.seen||now-motor.seen>600||now-motor.start>3600){
      clearMotor();return false;
    }
    motor.seen=now;
    // Use the player's own points, never team score, to measure whether
    // a completed action cycle produced a gain. No evidence, no training.
    if(!Number.isFinite(s.metrics.points)||!Number.isFinite(motor.base)){
      clearMotor();return false;
    }
    if(!motor.released)return false;
    if(s.actionReady===false)motor.cooldown=true;
    const gain=s.metrics.points-motor.base;
    if(gain!==0||motor.cooldown&&s.actionReady===true){
      closeMotor(gain>0,now,gain?'points '+(gain>0?'+':'')+gain:'no points this cycle');
      return !!gain;
    }
    if(!motor.cooldown&&now-motor.released>=360)clearMotor();
    return false;
  }
  function pace(s,now,risk){
    if(responding){
      responding=false;nextPress=now+120;
      return false;
    }
    if(s.reaction){
      // A short reaction window supersedes a normal action. Never grade
      // an interrupted attempt as if it ran to completion.
      const release=motor&&!motor.released;
      clearMotor();responding=true;
      return !release;
    }
    if(motor){
      if(motor.released)return false;
      const duration=now-motor.start;
      const full=s.charge===1,short=motor.ticket.arm==='tap';
      if(full||duration>=(short?70:1000)){
        motor.released=now;
        nextPress=now+160;
        return false;
      }
      return true;
    }
    if(!s.actionReady||now<nextPress)return false;
    const ticket=brain.choose('timing',risk?['busy']:[]);
    motor={ticket,start:now,seen:now,base:s.metrics.points,released:0,cooldown:false};
    return true;
  }
  function discard(){if(trial)brain.discard(trial);trial=null}
  function stop(){discard();clearMotor();demos.stop();last=null;pressAt=-1e5;tries=0;prevPhase='';decision='';whole=false;didPlay=false;pressing=false}
  function reset(){stop();brain.reset();demos.reset();rounds=wins=lastEvent=cycles=scoring=0;event=''}
  function observe(s,c,now,codes){
    if(last)stop();
    return demos.observe(s,c,now,codes);
  }
  function drive(s,c,now,repeat){
    const out=[],shift=motion(last?.pixels,s.pixels),changed=s.phase!==prevPhase;
    const result=grade(last,s);
    const timed=s.standard&&typeof s.actionReady==='boolean'&&Number.isFinite(s.metrics.points)&&usable(c,'action');
    if(!timed&&s.phase!=='playing')clearMotor();
    const timedResult=updateMotor(s,now);
    if(demos.feedback(result,now)){event='Example / '+result.label;lastEvent=now}
    if(!timedResult&&trial&&trial.acted&&result&&now-start<=2600){
      brain.resolve(trial,result.ok);event=trial.arm+' / '+result.label;lastEvent=now;trial=null;
    }
    if(changed){
      if(s.phase==='over'&&didPlay&&whole){rounds++;if(s.outcome==='win')wins++}
      if(s.phase==='menu'||s.phase==='over'){didPlay=false;whole=true}
      tries=0;pressAt=-1e5;pressing=false;prevPhase=s.phase;
    }
    last=s;
    function finish(reason,extra={}){
      if(trial&&(trial.skill==='timing'?out.includes(c.action):out.some(Boolean)))trial.acted=true;
      return {codes:[...new Set(out.filter(k=>k&&k!=='Escape'&&k!==c.pause))],reason,shift,event,lastEvent,rounds,wins,
        trial,timing:motor?.ticket||null,cycles,scoring,...extra};
    }
    if(s.phase==='waiting'){
      discard();clearMotor();pressing=false;
      return finish('Waiting for play');
    }
    if(['paused','over','menu'].includes(s.phase)){
      discard();
      if(s.phase==='paused')return finish('Game paused',{stop:true});
      const replay=s.phase==='over',key=replay?(c.restart||c.start||c.action):(c.start||c.action);
      if(replay&&!repeat)return finish('Round finished',{stop:true});
      if(!key||key==='Escape'||key===c.pause)return finish('Start this game manually',{stop:true});
      if(now-pressAt>=1500){
        if(tries>=3)return finish('Waiting for manual start',{stop:true});
        out.push(key);pressAt=now;tries++;
      }
      return finish(replay?'Starting next round':'Starting game');
    }
    if(!didPlay){didPlay=true;pressAt=-1e5;pressing=false}
    // Let a live action finish before swapping policies. Explicit reaction
    // cues and an action's release always take precedence.
    const imitation=(motor||responding||s.reaction)?null:demos.imitate(s,c,now);
    if(imitation){
      discard();pressing=false;pressAt=now;out.push(...imitation);
      return finish(demos.report().source==='similar'?'Adapting your move':'Following your example',{imitation:true});
    }
    const p=s.player,things=s.objects.filter(o=>o.kind!=='unknown');
    const spatial=p&&things.some(o=>o.kind!=='unknown')&&(c.left||c.right||c.up||c.down);
    const risk=p&&things.some(b=>['hazard','ball'].includes(b.kind)&&abs(b.y-p.y)<.45&&abs(b.x-p.x)<.32);
    const skill=spatial?'route':timed?'search':c.action?'timing':'search';
    const signals=skill==='route'?(risk?['risk']:[]):shift?.fraction>.08?['busy']:[];
    if(trial&&(now-start>2400||skill!==trial.skill))discard();
    if(!trial){trial=brain.choose(skill,signals);start=now}
    let dx=0,dy=0;
    if(spatial){
      // Replan between frames. A falling object's expected crossing is more
      // useful to a one-axis player than its present position.
      const horizontal=!c.up&&!c.down,vertical=!c.left&&!c.right;
      const rank=o=>{
        const t=horizontal&&o.vy?(p.y-o.y)/o.vy:vertical&&o.vx?(p.x-o.x)/o.vx:null;
        const d=Math.hypot(o.x-p.x,o.y-p.y);
        return {o,t,d,rank:t===null?d:t<-.08?1e3:t+abs(o.x-p.x)*.2};
      };
      const ordered=things.map(rank).sort((a,b)=>a.rank-b.rank);
      const target=ordered.find(b=>b.rank<1e3&&b.o.kind==='goal')||ordered.find(b=>b.o.kind==='enemy');
      const cautious=trial.arm==='guard';
      let x=target?.o.x??p.x,y=target?.o.y??p.y;
      decision=target?'Tracking '+target.o.kind:'Watching the field';
      if(target&&target.t!==null){
        x+=target.o.vx*clamp(target.t,0,1.8);y+=target.o.vy*clamp(target.t,0,1.8);
      }
      const danger=ordered.find(({o,t,d})=>{
        if(!['hazard','ball'].includes(o.kind))return false;
        if(t===null)return d<(cautious?.24:.16);
        const gap=vertical?abs(o.y+o.vy*t-p.y):abs(o.x+o.vx*t-p.x);
        return t>-.1&&t<(cautious?.57:.34)&&gap<.055+(vertical?p.h+o.h:p.w+o.w)/2;
      });
      if(danger&&(!target||target.rank>danger.rank-.12||cautious)){
        const b=danger.o,escape=(a,v)=>a<.18?1:a>.82?-1:a<v?-1:1;
        x=p.x+escape(p.x,b.x)*.24;y=p.y+escape(p.y,b.y)*.24;decision='Avoiding '+b.kind;
      }
      dx=x-p.x;dy=y-p.y;
    }else{
      // Only coarse motion is visible. Try reversible movement, and credit
      // a tactic only when the scoreboard or an explicit outcome changes.
      const axis=c.left||c.right,span=trial.arm==='weave'?350:700;
      if(now-switched>span||!steer){steer=steer?-steer:random()<.5?-1:1;switched=now}
      if(axis)dx=p&&p.x<.16?1:p&&p.x>.84?-1:steer;
      if(c.up||c.down)dy=p&&p.y<.18?1:p&&p.y>.83?-1:shift?.fraction>.02&&abs(shift.y-.5)>.08?Math.sign(shift.y-.5):steer;
      decision=shift?.fraction>.02?'Testing movement':'Exploring controls';
    }
    const dead=.036;
    if(abs(dx)>dead)out.push(dx<0?c.left:c.right);
    if(abs(dy)>dead)out.push(dy<0?c.up:c.down);
    if(timed){
      const held=pace(s,now,risk);
      if(held)out.push(c.action);
      if(s.reaction)decision='Reacting to a cue';
      else if(motor&&!motor.released)decision=motor.ticket.arm==='tap'?'Quick press':'Charging action';
    }else if(usable(c,'action')&&s.actionReady!==false){
      if(!pressing&&now-pressAt>350){
        pressing=true;pressAt=now;
      }else if(pressing&&(s.charge===1||now-pressAt>=(trial.arm==='hold'?850:75))){
        pressing=false;pressAt=now;
      }
      if(pressing){out.push(c.action);if(!spatial)decision=trial.arm==='hold'?'Holding action':'Tapping action'}
    }
    return finish(decision);
  }
  return {brain,drive,reset,stop,observe,demo:demos.report};
}
const api={create,grade,motion};
if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.GameCoach=api;
})(globalThis);
