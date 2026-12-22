'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {next,summary}=require('../team-board');
const event={id:'1',chatId:'owner',phase:'dispatch',brief:'Make a proposal',check:'No missing prices',
 roles:[{id:'budget',role:'Forecast',task:'Estimate spending',state:'working'},
   {id:'audit',role:'Independent estimate',needs:['budget'],state:'waiting'}]};
test('partial updates retain the assigned work, dependencies and individual revisions',()=>{
 const plan=next(null,event,'owner');
 const revise=next(plan,{id:event.id,chatId:event.chatId,phase:'revision',
   roles:[{id:'budget',state:'revising',revision:1}]},'owner');
 assert.equal(plan.roles.get('budget').state,'working');
 assert.equal(revise.brief,event.brief);assert.equal(revise.check,event.check);
 assert.deepEqual(revise.roles.get('audit').needs,['budget']);
 assert.equal(revise.roles.get('budget').task,'Estimate spending');
 assert.equal(next(revise,event,'owner').roles.get('budget').revision,1);
});
test('events are chat scoped, a different run cannot inherit old details',()=>{
 const plan=next(null,event,'owner');
 assert.equal(next(null,event,'reader'),null);
 assert.equal(next(plan,{...event,chatId:'reader'},'owner'),plan);
 assert.equal(next(plan,{...event,chatId:undefined},'owner'),plan);
 assert.equal(next(plan,event,'reader'),null);
 const fresh=next(plan,{id:'2',chatId:'owner',phase:'planning'},'owner');
 assert.equal(fresh.brief,'');assert.equal(fresh.roles.size,0);
});
test('only declared status and measured Pip counters enter the panel',()=>{
 const p=next(null,{...event,phase:'__proto__',roles:[{id:'n',state:'constructor'}]},'owner');
 assert.equal(p.phase,'planning');assert.equal(p.roles.get('n').state,'waiting');
 assert.equal(summary({enabled:false,runs:18}),'Learning is off.');
 assert.match(summary({runs:1,verified:1,orderTrials:1,repairs:1}),/^1 of 1 run verified .*1 measured scheduling trial .*1 repair$/);
 assert.match(summary({runs:7,verified:2,orderTrials:3,repairs:8,persistent:false}),/2 of 7 runs verified .*3 measured scheduling trials .*8 repairs .*Session only/);
 assert.equal(summary({runs:0}),'No completed team runs yet.');
});
