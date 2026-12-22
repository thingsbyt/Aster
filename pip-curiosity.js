'use strict';

// Inspired by Oudeyer, Kaplan & Hafner (2007), doi:10.1109/TEVC.2006.890271.
// Every lesson evaluates both programs on the SAME fresh items in all
// families. We can use these paired changes instead of subtracting the
// scores of two different quizzes. No answers, names, seeds or new exam
// results are inputs to the decision. All cutoffs are curriculum policy.
const windowSize=4;
function supported(wins,losses,n){
 // Shrink small or contradictory movements towards zero. Wilson lower
 // endpoint for the winning side of the discordant pairs, converted back
 // to net gain per tested item. Cases share rules, so use this as a noise
 // penalty, not a statistical significance claim.
 const k=wins+losses;
 if(wins<=losses||!n)return 0;
 const p=wins/k,z=1.96;
 const lower=(p+z*z/(2*k)-z*Math.sqrt((p*(1-p)+z*z/(4*k))/k))/(1+z*z/k);
 return Math.max(0,2*lower-1)*k/n;
}
function check(x){
 const usable=x&&['n','before','after','gains','losses'].every(k=>Number.isSafeInteger(x[k])&&x[k]>=0&&x[k]<=400);
 return usable&&x.n>0&&x.before<=x.n&&x.after<=x.n&&x.losses<=x.before&&x.gains<=x.n-x.before&&
  x.after-x.before===x.gains-x.losses;
}
function describe(history,families){
 if(!Array.isArray(history)||!Array.isArray(families)||!families.length)throw Error('Missing discovery history or labels');
 const past=history.slice(0,32);
 const horizon=Math.min(32,families.length*2);
 const scores=families.map((name,i)=>{
  const seen=past.findIndex(r=>r?.kind===i);
  const age=seen<0?past.length:seen;
  const practices=past.filter(r=>r?.kind===i).length;
  const audits=past.slice(0,windowSize).map(r=>r?.results?.[i]).filter(check);
  let tests=0,right=0,won=0,lost=0;
  for(const a of audits){
   tests+=a.n;right+=a.after;won+=a.gains;lost+=a.losses;
  }
  const accuracy=tests?right/tests:null;
  const progress=tests?(won-lost)/tests:null;
  // A correction may already have solved the task. Older mistakes earn
  // progress credit above, but must not keep a solved family at the top.
  let currentTests=0,currentRight=0;
  for(const a of audits){
   currentTests+=a.n;currentRight+=a.after;
   if(a.gains||a.losses)break;
  }
  const room=currentTests?1-currentRight/currentTests:1;
  // Geometric mean of remaining errors and supported gains over the
  // recent rounds. Solved, flat and oscillating tasks create no momentum.
  const momentum=(a,b)=>Math.sqrt(room*Math.min(1,audits.length*supported(a,b,tests)));
  const opportunity=audits.length>=2?momentum(won,lost):null;
  const repair=audits.length>=2?momentum(lost,won):0;
  // Difficult, untested lessons deserve a probe. Repeated attempts alone
  // lower that bonus. Regression can attract review but never earns
  // positive curiosity. A separate oldest-first review prevents starvation.
  const exploration=room/(1+practices);
  const evidence=Math.max(opportunity||0,repair);
  const overdue=age>=horizon-1;
  const repeat=seen===0?0.5:1;
  const priority=overdue?1:Math.min(.999, evidence+(1-evidence)*exploration*repeat);
  return {sense:{name,accuracy,progress,priority,tests,practices},age,opportunity,repair,overdue,exploration};
 });
 let next=0;
 for(let i=1;i<scores.length;i++){
  const a=scores[i],b=scores[next];
  if(a.sense.priority>b.sense.priority||a.sense.priority===b.sense.priority&&a.age>b.age)next=i;
 }
 const chosen=scores[next],{name,tests,practices}=chosen.sense;
 const known=scores.map(x=>x.opportunity).filter(v=>v!==null);
 const reason=!tests?'Start with '+name+' to establish a baseline.':
  chosen.overdue?'Recheck '+name+' after '+chosen.age+' rounds without focused practice.':
  chosen.repair>chosen.exploration?'Revisit '+name+' after losing previously correct answers.':
  chosen.opportunity>chosen.exploration?'Keep practicing '+name+' while accuracy is improving and mistakes remain.':
  !chosen.exploration?'Check whether '+name+' still holds on fresh examples.':
  !practices?'Try '+name+' on its own. Recent checks left room to improve.':
  'Probe remaining mistakes in '+name+' after '+practices+' recent focused '+(practices===1?'round.':'rounds.');
 // A conservative alternative leaves exploration to the established
 // selector. It only intervenes when directional change is stronger
 // than the exploration bonus of the proposed lesson.
 const intervene=!chosen.overdue&&Math.max(chosen.opportunity||0,chosen.repair)>chosen.exploration;
 return {next,reason,intervene,curiosity:known.length?Math.max(...known):null,senses:scores.map(x=>x.sense)};
}
function choose(history,families,draw){
 // Reserve exactly the draws used by the old selector. This preserves
 // paired random streams for training, validation and fresh assessments.
 if(draw)for(let i=0;i<families.length;i++)draw(50);
 return describe(history,families).next;
}
module.exports={choose,describe};
