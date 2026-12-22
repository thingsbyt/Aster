'use strict';
const S=require('../pip-shop');
const counts=[0,0,0],actions=[0,0,0];let improved=0;
for(let i=0;i<100;i++){
 const seed=(Math.imul(i+402831,747796405)+2891336453)>>>0;
 const trial=new S.Study(seed);
 while(!trial.done)trial.step();
 const {scores,steps}=trial.review;
 scores.forEach((n,i)=>counts[i]+=n);
 steps.forEach((n,i)=>actions[i]+=n);
 if(scores[2]>scores[0]&&scores[2]>scores[1])improved++;
}
console.log({trainingRuns:100,examCarts:4800,gradedDecisions:14400,counts,actions,improved});
