'use strict';
// Read-only projection. Never send saved examples, page text, identifiers,
// model names, generated suggestions or chat records to the progress drawer.
const recovery=require('./defender-adaptation');
const {trials}=require('./strategy-lab');
const {DIRECTOR_POSTURES,cleanContrast}=require('./unit-director');
const audit=require('./director-audit');
const kinds={web_research:'Research',interactive_web:'Browsing',coding:'Code',creative_build:'Creative work',general:'General'};
const goals={evidence:'Capture evidence',source:'Read a source',preview:'Check the preview',interaction:'Test a control',python:'Run a test',edit:'Revise a draft',file:'Read a file',shape:'Check geometry',layout:'Check layout'};
const topics={math:'Numerical checks',source:'Source checks',seats:'Adjacent options',build:'Deliverable checks',browser:'Page state'};
const count=x=>Number.isSafeInteger(x)&&x>=0?x:0;
const list=x=>Array.isArray(x)?x:[];
const wins=(n,passes)=>({n:count(n),passes:Math.min(count(n),count(passes))});
const arm=a=>wins(a?.n,a?.passes);
const pair=a=>wins(a[0]+a[1],a[0]);
function recoveries(ecology){
 const rows=new Map();
 if(!(ecology?.groups instanceof Map))return [];
 // Rank each route per profile first. Pooling different models here could
 // accidentally promote a route that has never qualified in any one profile.
 for(const [id,group] of ecology.groups){
  for(const r of recovery.hydrate(group?.routes)){
   const key=[r.kind,...r.path].join('.');
   const row={goal:goals[r.kind],name:recovery.routeText(r.path),
    history:r.history?{change:r.history.change,offers:r.history.offers,gains:r.history.gains,losses:r.history.losses,
     trial:pair(r.history.trial),base:pair(r.history.control)}:null,
    state:r.cool?'paused':recovery.promoted(r)?'preferred':'testing',
    seen:r.seen,trial:pair(r.trial),base:pair(r.control),current:id===ecology.group};
   const entries=rows.get(key)||[];
   entries.push(row);rows.set(key,entries);
  }
 }
 const rank={preferred:0,testing:1,paused:2};
 return Array.from(rows.values(),entries=>{
  entries.sort((a,b)=>Number(b.current)-Number(a.current)||rank[a.state]-rank[b.state]||b.seen-a.seen);
  return {...entries[0],profiles:entries.length};
 }).sort((a,b)=>rank[a.state]-rank[b.state]||b.seen-a.seen);
}
function coordination(d,fingerprint){
 const verified=wins(d?.totalScoredEpisodes,d?.totalVerifiedZeroDriftEpisodes);
 const groups=[];
 for(const [key,b] of Object.entries(d?.buckets||{})){
  const match=/^([a-z_]+)::([12])-slot(?:::([a-f0-9]{16}))?$/.exec(key);
  if(!match||!Object.hasOwn(kinds,match[1])||!b)continue;
  const arms=[];
  for(const posture of DIRECTOR_POSTURES){
   const stat=b.arms?.[posture.id],n=count(stat?.pulls);
   if(!n)continue;
   const pct=Number.isFinite(stat.verifiedCompletionRate)?Math.round(Math.max(0,Math.min(1,stat.verifiedCompletionRate))*100):null;
   arms.push({name:posture.label,standard:posture.id==='STANDARD_FLOW',n,pct});
  }
  const a=audit.clean(b.audit),v=a.verdict;
  if(!arms.length&&!a.rounds&&!a.rows.length)continue;
  const c=cleanContrast(b.contrast),label=id=>DIRECTOR_POSTURES.find(x=>x.id===id).label;
  const contrast=c?{cold:label(c.cold),proposed:label(c.proposed),used:label(c.used),prior:c.prior,passed:c.passed,mode:c.mode}:null;
  groups.push({name:kinds[match[1]],contrast,profile:!match[3]?'legacy':match[3]===fingerprint?.slice(0,16)?'current':'other',slots:Number(match[2]),arms,rounds:a.rounds,pauses:a.pauses,
    pending:a.rows.length,cooldown:a.cooldown,
    last:v?{reason:v.reason,trial:wins(8,v.guidedWins),base:wins(8,v.baseWins)}:null});
 }
 groups.sort((a,b)=>Number(b.profile==='current')-Number(a.profile==='current'));
 return {verified,groups,rounds:groups.reduce((n,g)=>n+g.rounds,0),
  pauses:groups.reduce((n,g)=>n+g.pauses,0),
  methods:new Set(groups.flatMap(g=>g.arms.filter(a=>!a.standard).map(a=>a.name))).size};
}
function progress({habitat,ecology,study,policy,lab,fingerprint,privateCount,filtered}={}){
 const routes=recoveries(ecology);
 const experiments=list(study?.experiments).filter(e=>e&&Object.hasOwn(topics,e.topic)&&
  ['exploring','confirming','pilot','retired'].includes(e.stage)).map(e=>({
   name:topics[e.topic],state:e.stage,pairs:count(e.n),wins:count(e.wins),losses:count(e.losses),
   trial:wins(e.assisted,e.live?.hint),base:wins(e.original,e.live?.base)}));
 const strategies=list(lab?.groups).filter(g=>g&&fingerprint&&g.fingerprint===fingerprint&&
  Object.hasOwn(trials,g.family)&&['promoted','trial','retired'].includes(g.state)).map(g=>({
   name:trials[g.family].name+(g.variant===1?' (short)':''),state:g.state,
   trial:arm(g.alt),base:arm(g.base),served:arm(g.served),holdout:arm(g.holdout)}));
 return {director:coordination(habitat?.director,fingerprint),defender:{routes,experiments,
  preferred:routes.filter(r=>r.state==='preferred').length,
  testing:routes.filter(r=>r.state==='testing').length,
  mode:policy?.act?'guiding':policy?.learn?'observing':'paused',
  observed:count(habitat?.development?.observedEpisodes),privateCount:count(privateCount),filtered:count(filtered)},
  shared:{strategies,promoted:strategies.filter(g=>g.state==='promoted').length,
   adaptive:lab?.mode==='adaptive',unavailable:!!lab?.unavailable}};
}
module.exports={progress};
