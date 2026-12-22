'use strict';
const {randomUUID}=require('node:crypto');
const {design}=require('./team-plan');
const {align,dispatch}=require('./team-workers');
const {integrate}=require('./team-integrate');
const {current,protect}=require('./team-model');
// This routes an explicitly requested workflow. Roles, conventions, work
// products, reviewer criteria and dependencies come from the local model.
function requested(input){
 if(typeof input!=='string'||input.length>12000||/^\s*\/team\b/i.test(input))return false;
 const s=input.replace(/```[\s\S]*?```/g,' ').replace(/^>.*$/gm,' ').replace(/\s+/g,' ').trim();
 if(/\b(?:do not|don't|never|no|without|avoid|stop|instead of)\b.{0,65}\b(?:specialists?|team|workers?|agents?)\b/i.test(s))return false;
 if(/^(?:why|how (?:can|do|should|would)|explain|what (?:are|is))\b/i.test(s))return false;
 return /\b(?:deploy|use|recruit|create|hire|spawn|delegate to|assign|assemble|coordinate|organize|launch|involve|split|form|bring in|have|ask|work with|give)\b[^.!?\n]{0,85}\b(?:specialists?|team(?:s)? of (?:specialists|agents)|(?:a |the )?team|sub[ -]?agents?|parallel agents?|multiple agents?)\b/i.test(s);
}
function summarize(p,outputs,res){
 const compact=p.roles.map(r=>({id:r.id,role:r.role,check:r.check,status:outputs.get(r.id)?.status||'missing',
   proposal:(outputs.get(r.id)?.output||'').slice(0,Math.floor(6700/p.roles.length))}));
 return JSON.stringify({review:res.evaluation||null,render:res.render,shared:p.brief.slice(0,2200),contributions:compact});
}
async function orchestrate(opts){
 const o={...opts},id=randomUUID(),started=Date.now(),outputs=new Map();
 const stats={blocked:0,privacyRetries:0,originalPlan:false,applied:false,conflicts:0,repairs:0,checks:0};
 let p,ticket,settled=false;
 function notify(phase,message){
  const value={id,phase,brief:p?.brief||'',check:p?.check||'',roles:(p?.roles||[]).map(r=>({...r})),message,advice:o.advice||'',pip:o.learner?.summary()};
  try{
   if(o.isCurrent?.()===false||o.screen(JSON.stringify(value))!==true)return;
   o.onBoard?.(value);o.onActivity?.('Team / '+phase+' / '+message.slice(0,320));
  }catch{}
 }
 // Recovery events carry state only. Never send a held response, exception
 // or a copy of the rejected request to the board or to Pip.
 o.onRecovery=(step,action)=>{
  current(o);
  const phase=({plan:'planning',alignment:'planning',worker:'dispatch',assembly:'assembly',review:'review'})[step];
  const subject=({plan:'plan',alignment:'coordination note',worker:'contribution',assembly:'assembly',review:'review'})[step];
  const message=({
   retry:'Checking a fresh '+subject+'. The previous output was discarded.',
   original:'The optional coordination note was discarded. Continuing with the checked assignments.',
   retained:'Keeping the last usable draft. Verification is incomplete.',
   unavailable:'Independent review unavailable. Verification is incomplete.'
  })[action];
  if(!phase||!message)return;
  if(action==='retry')stats.privacyRetries++;
  if(action==='original')stats.originalPlan=true;
  try{opts.onRecovery?.(step,action)}catch{}
  current(o);
  notify(phase,message);
 };
 async function settle(status){
  if(settled)return;
  settled=true;
  const completed=[...outputs.values()].filter(r=>r.status==='completed').length;
  const outcome={...stats,completed,total:p?.roles.length||0,status,elapsedMs:Date.now()-started};
  if(ticket)await o.learner.finish(ticket,outcome);
  if(p&&status!=='cancelled'){
   const recovery=stats.originalPlan?' Used the checked assignments without the optional note.':
    stats.privacyRetries?' '+stats.privacyRetries+' fresh generation attempt'+(stats.privacyRetries===1?'':'s')+'.':'';
   const start=outputs.size===0&&p.roles.every(r=>r.state==='waiting')?'No specialist started. ':
    completed+' of '+outcome.total+' contributions received. ';
   notify(status,start+stats.repairs+' revisions. '+stats.checks+' preview checks.'+recovery);
  }
 }
 try{
  protect(o,o.goal);
  if(o.assignments?.length)protect(o,JSON.stringify(o.assignments));
  notify('planning','Designing the shared brief and individual assignments.');
  p=await design(o);
  if(p.kind==='skip')return {kind:'skip'};
  const selected=o.learner?.begin({count:p.roles.length,edges:p.roles.reduce((n,r)=>n+r.needs.length,0),slots:o.slots,hasDraft:!!o.hasDraft});
  ticket=selected?.ticket;o.order=selected?.order||'risk';o.advice=selected?.advice||'';
  notify('planning','Checking responsibilities and shared constraints.');
  const original=p.brief;
  await align(o,p);
  if(original!==p.brief)stats.conflicts++;
  protect(o,JSON.stringify(p));
  o.dispute=(r,other,skill)=>{stats.conflicts++;notify('review',r.role+' requested clarification from '+(other?.role||'the coordinator')+(skill?' with expertise in '+skill:'')+'.')};
  await dispatch(o,p,outputs,notify,stats);
  current(o);
  const all=p.roles.every(r=>outputs.get(r.id)?.status==='completed');
  const res=all?await integrate(o,p,outputs,notify,stats):{status:'unverified',evaluation:{summary:'Incomplete or withheld assignments. Do not claim successful integration.'}};
  current(o);
  if(res.status==='verified')for(const r of p.roles)r.state='accepted';
  const handoff=summarize(p,outputs,res);
  const approved=(()=>{try{return protect(o,handoff)}catch{return ''}})();
  const result={...res,kind:p.kind,name:p.name,plan:p,stats,settle,
   reports:p.roles.map(r=>outputs.get(r.id)),handoff:approved,
   message:[...outputs.values()].filter(r=>r.status==='completed').length+' specialists contributed. '+stats.checks+' isolated previews and '+stats.repairs+' revisions. '+(res.evaluation?.summary||'')};
  if(!o.deferLearning)await settle(result.status);
  else notify('review','Handing the results to the project coordinator.');
  return result;
 }catch(e){
  let status='failed';
  try{current(o)}catch{status='cancelled'}
  if(e.code==='PRIVATE_INPUT')stats.blocked++;
  await settle(status);
  if(!p)notify(status,status==='cancelled'?'Team stopped.':'Could not validate a complete plan. Returning to the main task.');
  if(status==='cancelled')return {kind:'skip',status};
  // No rejected material or exceptions enter the user or future requests.
  const records=p?.roles?.map(r=>outputs.get(r.id)).filter(Boolean)||[];
  return {kind:'delegate',status,reports:records,stats,plan:p,handoff:records.some(r=>r.status==='completed')?
   'Verification did not finish. Check submitted work and complete the missing assignments.':
   'No usable reports were submitted. Continue from the original request.',settle};
 }
}
// Existing specialist delegations are advisory. Only the outer host can
// authorize tool calls. Keep the original assignment order and report labels.
async function advisory(opts){
 const labels=opts.assignments.map((a,i)=>a.role.trim()+' ('+(i+1)+')');
 const usage=new Map(),t=await orchestrate({...opts,onReport:undefined,onUsage:u=>{
  opts.onUsage?.(u);
  const m=/^(?:worker|revision):(.+)$/.exec(u.phase);
  if(m)usage.set(m[1],(usage.get(m[1])||0)+u.completion_tokens);
 }});
 if(t.status==='cancelled')throw Object.assign(Error('Stopped.'),{name:'AbortError'});
 const partial=t.reports?.length!==labels.length;
 if(partial&&!t.stats?.blocked&&!t.reports?.some(r=>r?.status==='completed'))return null;
 // Failed runs can return sparse submissions. Keep the original ownership
 // and recheck each survivor independently before any callback or handoff.
 const submissions=new Map((t.reports||[]).filter(Boolean).map(r=>[r.id,r]));
 return labels.map((label,i)=>{
  const role=t.plan?.roles?.[i],out=role&&submissions.get(role.id);
  const missing=blocked=>({label,status:blocked?'blocked':'failed',output:'',
   notice:blocked?'Withheld by Defender.':'No usable proposal.',outputTokens:0,elapsedMs:0});
  if(!out)return missing(!!t.stats?.blocked&&!submissions.size);
  const output=out.status==='completed'?out.output||'':'';
  if(partial&&output){
   current(opts);
   try{protect(opts,role.task);protect(opts,output);}catch{current(opts);return missing(true);}
  }
  opts.onAssignment?.(label,t.plan?.roles[i]?.task||opts.assignments[i].task);
  opts.onUpdate?.(label,{report:output,thinking:''});
  return {label,status:out?.status||'failed',output,notice:out?.status==='completed'?'Unverified proposal. '+(t.evaluation?.summary||'Check the result independently.'):'No usable proposal.',outputTokens:usage.get(out?.id)||Math.ceil(output.length/4),elapsedMs:out?.elapsedMs||0};
 });
}
module.exports={requested,orchestrate,advisory};
