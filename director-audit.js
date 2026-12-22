'use strict';
// One independent randomized holdout in expectation per four eligible recommendations.
// No model calls, no transcripts. Each window belongs to exactly one Director bucket.
const {randomInt}=require('node:crypto');
const {fisher}=require('./strategy-lab');
function clean(raw){
  const a={rows:[],cooldown:0,rounds:0,pauses:0,verdict:null};
  if(!raw||typeof raw!=='object')return a;
  for(const k of ['cooldown','rounds','pauses'])if(Number.isSafeInteger(raw[k])&&raw[k]>0)a[k]=Math.min(k==='cooldown'?8:1e6,raw[k]);
  const valid=r=>typeof r?.guided==='boolean'&&typeof r.pass==='boolean'&&Number.isFinite(r.seconds)&&r.seconds>=0&&r.seconds<=86400;
  if(Array.isArray(raw.rows))a.rows=raw.rows.filter(valid).slice(-63).map(({guided,pass,seconds})=>({guided,pass,seconds}));
  if(raw.verdict&&['time','quality','continue'].includes(raw.verdict.reason)){
    const {reason,baseWins,guidedWins,baseTime,guidedTime}=raw.verdict;
    if([baseWins,guidedWins,baseTime,guidedTime].every(x=>Number.isFinite(x)&&x>=0)&&baseWins<=8&&guidedWins<=8)
      a.verdict={reason,baseWins,guidedWins,baseTime,guidedTime};
  }
  return a;
}
function assign(a,random=randomInt){
  if(a?.cooldown>0)return 'rest';
  return random(4)===0?'holdout':'guided';
}
function arm(rows){
  const time=rows.map(x=>x.seconds).sort((a,b)=>a-b);
  return {n:rows.length,passes:rows.filter(x=>x.pass).length,median:(time[3]+time[4])/2};
}
function observe(bucket,assignment,reward,seconds){
  if(!['rest','holdout','guided'].includes(assignment)||reward.skipped)return;
  const a=bucket.audit??=clean();
  if(assignment==='rest'){a.cooldown=Math.max(0,a.cooldown-1);return;}
  const pass=Boolean(reward.verifiedCompletion&&reward.zeroDrift&&reward.safetyClean);
  a.rows.push({guided:assignment==='guided',pass,seconds:Math.min(86400,Math.max(0,Number(seconds)||0))});
  if(a.rows.length>63)a.rows.shift();
  const base=a.rows.filter(x=>!x.guided).slice(-8),guided=a.rows.filter(x=>x.guided).slice(-8);
  if(base.length<8||guided.length<8)return;
  const b=arm(base),g=arm(guided);
  const worse=g.passes<b.passes&&fisher(g,b)<=.05;
  const costly=g.passes<=b.passes&&b.median>=5&&g.median>1.5*b.median&&guided.filter(x=>x.seconds>b.median).length>=7;
  const reason=worse?'quality':costly?'time':'continue';
  a.verdict={reason,baseWins:b.passes,guidedWins:g.passes,baseTime:b.median,guidedTime:g.median};
  a.rounds++;a.rows=[];
  if(worse||costly){a.cooldown=8;a.pauses++;}
  return a.verdict;
}
function report(director){
  const groups=Object.entries(director?.buckets||{}).filter(([,v])=>v.audit).map(([key,v])=>{
    const a=v.audit;
    return {family:key.split('::')[0],guided:Math.min(8,a.rows.filter(r=>r.guided).length),
      base:Math.min(8,a.rows.filter(r=>!r.guided).length),cooldown:a.cooldown,rounds:a.rounds,pauses:a.pauses,verdict:a.verdict};
  });
  return {rounds:groups.reduce((s,g)=>s+g.rounds,0),pauses:groups.reduce((s,g)=>s+g.pauses,0),
    groups:groups.sort((x,y)=>y.cooldown-x.cooldown||y.rounds-x.rounds).slice(0,8)};
}
module.exports={assign,clean,observe,report};
