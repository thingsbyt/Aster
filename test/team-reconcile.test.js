'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {orchestrate,requested,advisory}=require('../team-orchestrator');
const {assemble}=require('../team-integrate');
const {validate}=require('../team-plan');
const {TeamLearner}=require('../pip-team');
const objective='Build an interactive map of a public garden. Use a team of specialists.';
const p={kind:'html',brief:'One projection with meters as units.',check:'Plot markers stay aligned with paths at both zoom levels.',roles:[
 {id:'grid',role:'Projection',task:'Produce the common transform.',deliverable:'project(point)',check:'Center stays fixed.'},
 {id:'plot',role:'Plot layout',task:'Position markers along the paths.',deliverable:'plot(d)',check:'Keep markers in bounds.',needs:['grid']}]};
const ok={summary:'Observed marks and paths align.',issues:[],accept:true};
const bad={summary:'Wrong frame of reference.',issues:[{id:'lead',fix:'Use the projection on both layers.'}],accept:false};
const shell='<html><body><!--TEAM_PARTS--><script>plot(30)</script></body></html>';
const fixed='<html><body><div>Garden layout</div><script>function project(d){return d/3} function plot(d){return project(d)}plot(30)</script></body></html>';
const image='data:image/jpeg;base64,AAAA';
function harness({last=ok,document=fixed,render=true,pick=2,accept=()=>true}={}){
 const calls=[],events=[],learner=new TeamLearner();
 const script=[p,{},'function project(d){return d/3}','function plot(d){return project(d)}',ok,shell,bad,shell,bad,shell,bad,'Share the projection.',document,last,{pick}];
 const opts={goal:objective,slots:2,vision:true,screen:accept,learner,model:'local',endpoint:'http://localhost:8081/v1',
  fetchFn:async (url,r)=>{
   const i=calls.push(JSON.parse(r.body))-1,v=script[i];
   if(v===undefined)throw Error('Unexpected request');
   return new Response('data: '+JSON.stringify({choices:[{delta:{content:typeof v==='string'?v:JSON.stringify(v)},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');
  },onBoard:v=>events.push(v),verifyHtml:async html=>({ok:render||html!==document,summary:'two frames',images:[image]})};
 return {opts,calls,events,learner,script};
}
test('a repeated visual failure can trigger a coordinated repair and measured completion',async()=>{
 const a=harness(),r=await orchestrate(a.opts);
 assert.equal(r.status,'verified');assert.equal(r.html,fixed);assert.equal(r.stats.checks,4);
 assert.equal(a.calls.length,14);assert.equal(a.learner.summary().verified,1);
 assert.ok(a.events.at(-1).roles.every(r=>r.state==='accepted'));
 assert.ok(a.calls.every(c=>JSON.stringify(c.messages).includes(objective)));
 assert.match(a.calls[12].messages[1].content[0].text,/function project/);
 assert.equal(a.calls[11].messages[1].content[1].image_url.url,image);
});
test('choosing a better rejected option never turns it into a verified success',async()=>{
 for(const pick of [1,2]){
  const a=harness({last:bad,pick}),r=await orchestrate(a.opts);
  assert.equal(r.status,'unverified');assert.equal(r.html===fixed,pick===2);
  assert.equal(a.learner.summary().unverified,1);assert.equal(a.calls.at(-1).messages[1].content.length,3);
 }
});
test('unrenderable, truncated or withheld corrections retain a usable draft without approval',async()=>{
 for(const config of [{document:'<html>partial'},{render:false},{accept:s=>!s.includes('Garden layout')}]){
  const a=harness(config),r=await orchestrate(a.opts);
  assert.equal(r.status,'unverified');assert.match(r.html,/data-owner="plot"/);
  assert.doesNotMatch(JSON.stringify(a.events),/Garden layout/);
  assert.equal(a.learner.summary().verified,0);
 }
});
test('explicit execution intent and inert insertion sites',()=>{
 for(const q of [objective,'Create a prototype. Deploy specialists.','assign parallel agents to review this'])assert.equal(requested(q),true);
 for(const q of ['how do i use specialists?','do not deploy specialists','describe this','> use a team','/team alpha','' ])assert.equal(requested(q),false);
 for(const tag of ['style','textarea','template','noscript','title'])assert.throws(()=>assemble('<html><'+tag+'><!--TEAM_PARTS--></'+tag+'></html>',p,new Map()));
 assert.throws(()=>validate({...p,roles:[{...p.roles[0],id:'Lead'}]}));
});
test('advisory input scoped to one contributor stays separate from other worker prompts',async()=>{
 const a=harness(),assignments=p.roles.map(r=>({role:r.role,task:r.task,success_check:r.check}));
 a.script[0]={...p,kind:'delegate'};a.script[2]='Personal excerpt from the referenced draft.';a.script[3]='A separate layout recommendation.';
 const x=await advisory({...a.opts,assignments,contexts:['for projection only','common task']});
 assert.equal(x.length,2);assert.match(a.calls[2].messages[1].content,/for projection only/);
 assert.doesNotMatch(a.calls[3].messages[1].content,/for projection only|Personal excerpt/);
 assert.equal(a.learner.summary().unverified,1);
});
