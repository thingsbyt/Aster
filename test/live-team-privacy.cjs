'use strict';
// Optional local-only smoke test. Runs with no user profile, desktop, browser or tools.
// To exercise recovery, add a synthetic test value ONLY to the first model audit
// after generation. The request and every subsequent outbound payload are checked.
const assert=require('node:assert/strict');
const {orchestrate}=require('../team-orchestrator');
const {boundary}=require('../defender-boundary');
const {SecretVault}=require('../secret-vault');
const endpoint='http://127.0.0.1:8081/v1';
const inject=!process.argv.includes('--plain');
(async()=>{
 const models=await (await fetch(endpoint+'/models')).json();
 const slots=await (await fetch('http://127.0.0.1:8081/slots')).json();
 assert.ok(slots.every(s=>!s.is_processing),'Local model already busy');
 const model=models.data[0].id;
 const vault=new SecretVault(),signals=[],g=boundary(vault,x=>signals.push(x));
 const bad='SYNTHETIC_PRIVATE_TOKEN_CANARY';
 const screen=s=>{g.check(s,'probe');return vault.scrubText(s)===s;};
 const calls=[],usage=[],events=[],reports=[],recoveries=[],holds=[];
 const opts={goal:'Use six specialists to propose a tiny gallery exhibit about a bronze figure. Plan the layout, pose, material, lights, interaction and accessibility. Key light intensity: 1.2. Produce six very short design proposals only, each under 30 words. No code, browsing or files.',
  endpoint,model,slots:Math.min(slots.length,3),screen,timeoutMs:160000,
  onHeld:(kind,content)=>holds.push({kind,synthetic:content.includes(bad)}),
  onBoard:v=>events.push(v),onReport:(...r)=>reports.push(r),
  onUsage:u=>{usage.push(u);console.log(u.phase,u.completion_tokens)},
  onRecovery:(...e)=>recoveries.push(e),
  async fetchFn(url,opts){
   assert.equal(url,endpoint+'/chat/completions');
   g.beforeModel(url,opts);
   assert.equal(opts.body.includes(bad),false);
   calls.push(opts.body);
   const audit=JSON.parse(opts.body).messages[0].content.includes('Audit the plan');
   const result=await fetch(url,{...opts,redirect:'error'});
   if(!inject||!audit||holds.length||!result.ok)return result;
   const {message,completeText}=await require('../stream').readCompletionWithStatus(result);
   assert.ok(completeText&&message.content.trim());
   assert.ok(screen(message.content));
   const content=message.content+'\npassword='+bad;
   return new Response('data: '+JSON.stringify({choices:[{delta:{content},finish_reason:'stop'}],usage:message.usage})+'\n\ndata: [DONE]\n');
  }};
 // The controlled variant pins only the requested division of work. This
 // exercises recovery even on models that route a free-form prompt to chat.
 if(process.argv.includes('--assigned')){
  opts.assignments=['layout','pose','material','lighting','interaction','accessibility'].map(role=>({
   role,task:'Give one short '+role+' recommendation for this exhibit. Respect the shared brief and word limit.'
  }));
 }
 const r=await orchestrate(opts);
 console.log(JSON.stringify({model,status:r.status,stats:r.stats,reports:reports.length,holds,recoveries,calls:calls.length,signals:signals.filter(s=>s!=='modelChecked')}));
 assert.equal(JSON.stringify([events,calls,recoveries,reports,r]).includes(bad),false);
 assert.deepEqual(holds,inject?[{kind:'team',synthetic:true}]:[]);
 assert.deepEqual(recoveries,inject?[['alignment','retry']]:[]);
 assert.equal(r.status,'unverified'); // advisory work is not executable evidence
 assert.equal(r.stats.blocked,0);
 assert.equal(r.reports.length,6);
 assert.equal(new Set(reports.map(([name])=>name)).size,6);
 assert.ok(r.reports.every(x=>x.status==='completed'));
})().catch(e=>{console.error('Smoke test failed',e.name,e.code||'',e.message.slice(0,150));process.exitCode=1});
