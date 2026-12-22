'use strict';
const R=require('../pip-relations'),M=require('../pip-maze'),P=require('../pip-motor'),{World}=require('../pip-world');
const assert=require('node:assert/strict');
let n=+(process.argv[2]||30),start=+(process.argv[3]||90001);
const stats={n,start,pressure:{won:0,solo:0,second:0,firstMoves:0,warmMoves:0,faster:0,verified:0},team:{success:0,rounds:0,actions:0,retry:0,duplicates:0,solo:0},transfer:{routes:0,cold:0,trained:0,extra:0,losses:0,withdrawn:0,applied:0,offTask:0},pointer:{fresh:0,swap:0,detected:0,errors:0}};
let prior=[];
for(let i=start;i<start+n;i++){
 const seed=(Math.imul(i,747796405)+2891336453)>>>0,h=R.environment(seed),trial=seed^0xf45a;
 const x=R.finish(new R.Session(h,trial)),solo=R.finish(new R.Session(R.environment(seed,false),trial)),b=R.finish(new R.Session(h,trial,JSON.parse(JSON.stringify(x.brain.snapshot()))));
 const p=stats.pressure;
 p.won+=+x.done;p.solo+=+solo.done;p.second+=+b.done;p.firstMoves+=x.moves;p.warmMoves+=b.moves;p.faster+=+(b.done&&b.moves<x.moves);p.verified+=+(x.evidence?.required||false);
 if(!b.done||!x.done)console.log('check',seed,x.done,b.done,b.moves);
 const host=M.build(seed),t=M.solve(new M.Team(host,trial)),s=M.solve(new M.Team(host,trial,1)),u=M.solve(new M.Team(host,trial,1,t.brain));
 const z=stats.team;z.success+=+(t.done&&s.done&&u.done);z.rounds+=t.rounds;z.actions+=t.moves;z.duplicates+=t.duplicates;z.retry+=u.moves;z.solo+=s.moves;
 const tr=stats.transfer,result=M.challenge(seed,t.brain,prior),v=result.report,wrong=M.challenge(seed,t.brain,prior,true).report;
 tr.routes+=v.total;tr.cold+=v.base;tr.trained+=v.withMap;tr.extra+=v.extra;tr.losses+=v.lost;
 tr.withdrawn+=+(v.status==='withdrawn');tr.applied+=+(v.status==='active');tr.offTask+=+(wrong.status==='active');
 prior=[World.load(result.memory),...prior].slice(0,2);
 for(const change of [false,true]){
  const d=P.desk(seed),task=new P.Task(d);
  for(let k=0;k<130&&!d.done&&!task.failed;k++){if(k===12&&change)d.swap();task.step()}
  stats.pointer[change?'swap':'fresh']+=+d.done;stats.pointer.detected+=+(change&&task.motor.withdrawals>0);stats.pointer.errors+=d.errors;
 }
}
console.log(JSON.stringify(stats,null,2));
assert.equal(stats.pressure.solo,0);assert.equal(stats.team.duplicates,0);
