'use strict';
const {DefenderEcology}=require('../defender-ecology');
const {PipHabitat}=require('../unit-pip-habitat');
function experiment(){
 let now=0;
 const frames=[];
 const engine=new DefenderEcology(new PipHabitat(null,{mode:'protector'}),{clock:()=>now,adaptive:()=>true,
  publish:f=>{
    if(['inquiry_test','inquiry_adopt','inquiry_keep','inquiry_withdraw'].includes(f.code)||
      f.code==='inquiry_sample'&&[1,6,18,30,42].includes(f.inquiry.total)||
      f.code==='anticipate'&&f.inquiry.total===25)frames.push(f);
  }});
 for(let n=0;n<48;n++){
   now+=1000;engine.receive('task-running',true);engine.context('synthetic','practice');
   const strong=n%2===0;
   const step=(ok,verified=false)=>engine.receive('habitat-step',{action:'calculate_quantities',ok,verified});
   step(true,strong);step(true);step(n<36?strong:!strong);
   engine.receive('ecology-proof',n%3===0);engine.receive('task-running',false);
 }
 frames.push(engine.history.at(-1));
 return {label:'Adaptation',frames,initial:0,inquiry:true};
}
module.exports={experiment};
if(require.main===module){
 const result=experiment();
 console.log(result.frames.map(f=>f.code+' '+f.inquiry.total).join(', '));
 console.log(result.frames.at(-1).inquiry.history);
}
