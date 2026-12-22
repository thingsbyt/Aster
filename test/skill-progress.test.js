'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {progress}=require('../skill-progress');
const {registerControls}=require('../controls-ipc');
const {DirectorBandit}=require('../unit-director');
const {promoted}=require('../defender-adaptation');
const route={kind:'source',path:['view','page'],seen:3,control:[0,8],trial:[7,1],cool:0};
const fixture=(...rows)=>({ecology:{group:'a',groups:new Map(rows.map((routes,index)=>[index?'b':'a',{routes}]))}});
test('no runs or learned skills are invented on an empty profile',()=>{
 const first=progress({habitat:{director:new DirectorBandit()}});
 assert.equal(first.director.methods,0);
 assert.equal(first.defender.preferred,0);
 assert.equal(first.director.verified.n,0);
 assert.deepEqual(first.shared.strategies,[]);
});
test('a preferred recovery follows the actual promotion rule and is counted once across models',()=>{
 assert.ok(promoted(route));
 const data=fixture([route],[{...route,trial:[5,3]}]);
 const before=progress(data).defender;
 assert.equal(before.preferred,1);
 assert.equal(before.routes[0].profiles,2);
 assert.deepEqual(before.routes[0].trial,{n:8,passes:7});
 assert.equal(before.routes[0].current,true);
 assert.equal(progress(fixture([{...route,cool:3}])).defender.routes[0].state,'paused');
 const half={...route,trial:[4,0],control:[0,4]};
 const partial=progress(fixture([half],[half])).defender;
 assert.equal(partial.testing,1);
 assert.equal(partial.preferred,0);
 assert.equal(partial.routes[0].trial.n,4);
});
test('a Director suggestion is never a tried skill and a pause stays visible',()=>{
 const director={totalScoredEpisodes:21,totalVerifiedZeroDriftEpisodes:17,shadowRecommendations:150,
  buckets:{'coding::1-slot':{arms:{STANDARD_FLOW:{pulls:8,verifiedCompletionRate:.75},
   PARALLEL_RESEARCH:{pulls:0},EMPIRICAL_FIRST:{pulls:8,verifiedCompletionRate:.5}},
   audit:{rounds:1,cooldown:6,pauses:1,verdict:{reason:'quality',guidedWins:0,baseWins:7,guidedTime:4,baseTime:5}}}}};
 const d=progress({habitat:{director}}).director;
 assert.equal(d.methods,1);assert.equal(d.groups[0].arms.length,2);
 assert.equal(d.verified.passes,17);assert.equal(d.rounds,1);assert.equal(d.pauses,1);
 assert.equal(d.groups[0].last.reason,'quality');
 assert.equal(d.groups[0].last.trial.passes,0);
});
test('practice, deployments, retirements, protection counts and model scopes stay independent',()=>{
 const entry={family:'calculation',state:'promoted',fingerprint:'current',alt:{n:8,passes:8},base:{n:8,passes:1},name:'secret-text',cue:'secret-text'};
 const report=progress({privateCount:2,filtered:3,study:{experiments:[{topic:'browser',stage:'pilot',cue:'secret-text',n:12,wins:8,assisted:3,original:1,live:{hint:2,base:0}}]},
   fingerprint:'current',lab:{groups:[entry,{...entry,state:'retired',family:'coding'},{...entry,fingerprint:'other'}]}});
 assert.equal(report.defender.preferred,0);
 assert.equal(report.defender.privateCount,2);assert.equal(report.defender.filtered,3);
 assert.equal(report.defender.experiments[0].trial.passes,2);
 assert.equal(report.shared.promoted,1);assert.equal(report.shared.strategies.length,2);
 assert.doesNotMatch(JSON.stringify(report),/secret-text|fingerprint/);
});
test('unknown data cannot become a label, outcome or route',()=>{
 const report=progress({...fixture([{...route,path:['private']},{...route,kind:'private'}]),study:{experiments:[{topic:'private',stage:'pilot'}]},privateCount:-9,
  habitat:{director:{buckets:{'private::1-slot':{arms:{}}}}}});
 assert.equal(report.defender.privateCount,0);
 assert.equal(report.defender.routes.length,0);
 assert.equal(report.director.groups.length,0);
 assert.equal(report.defender.experiments.length,0);
});
test('progress uses the trusted controls channel and stays on demand',async()=>{
 let handler,reads=0;
 registerControls({trusted:e=>{if(!e.ok)throw Error('denied');},ipcMain:{handle:(name,f)=>{if(name==='aster-controls')handler=f;}},
  progress:()=>{reads++;return progress();}});
 await assert.rejects(handler({},'progress'),/denied/);
 assert.equal(reads,0);assert.ok((await handler({ok:true},'progress')).director);assert.equal(reads,1);
});
