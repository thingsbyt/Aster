'use strict';
// Seeded input-only replay. Keep the actual sample's physics, game rules,
// key handlers, public observations and coach. Skip the graphics pass.
const vm=require('node:vm'),assert=require('node:assert/strict');
require('../game-sample');globalThis.PipCore=require('../pip-core');require('../pip-play');
const GameCoach=require('../game-coach'),Contract=require('../game-contract');
const src=globalThis.PipSample.match(/<script>([\s\S]*?)<\/script>/)[1]
 .replace('c.textBaseline=\'middle\';backdrop()', "c.textBaseline='middle'")
 .replace("space();if(phase==='playing')run();else menu();",'')
 .replace('sparks(dt);requestAnimationFrame(frame);','requestAnimationFrame(frame);');
function rng(s){return ()=>((s=Math.imul(1664525,s)+1013904223>>>0)/2**32)}
function play(seed,brain,variant){
 const el={setAttribute(){},addEventListener(){},getContext:()=>({setTransform(){}})};
 const handlers={};let next;
 const win={document:{querySelector:()=>el},devicePixelRatio:1,innerWidth:880,innerHeight:580,
  requestAnimationFrame:fn=>{next=fn},addEventListener:(k,f)=>handlers[k]=f,Math:Object.assign(Object.create(Math),{random:rng(seed)})};
 win.window=win;
 vm.runInNewContext(src,win);
 let down=[],o,choices=0;
 const game=win.PipGame,read=()=>{const o=game.observe();return Contract.sanitize({...o,type:'pip-v1',version:1,controls:game.controls,
   metrics:['health','score'].map(label=>({label,value:o[label]}))})};
 brain.stop();
 for(let i=0;i<2900;i++){
   const now=1+i*1000/60;next(now);
   if(i%5!==0)continue;
   o=read();
   const d=brain.drive(o,o.controls,now,false);
   const codes=variant==='idle'&&o.phase==='playing'?[]:d.codes;
   for(const k of down)if(!codes.includes(k))handlers.keyup({code:k});
   for(const k of codes)if(!down.includes(k)){handlers.keydown({code:k,preventDefault(){}});choices++}
   down=codes;
   if(o.phase==='over')break;
 }
 assert.equal(o.phase,'over');
 return {score:o.metrics.score,win:o.outcome==='win',choices};
}
function measure(n=24){
 const out={};
 for(const variant of ['idle','fresh','practice']){
   const make=i=>GameCoach.create({id:'measure',storage:null,random:rng(i*135+1)});
   let brain=make(0),wins=0,total=0,choices=0;
   for(let i=0;i<n;i++){
     if(variant!=='practice')brain=make(i);
     const result=play(4849+i,brain,variant);total+=result.score;wins+=Number(result.win);choices+=result.choices;
   }
   out[variant]={games:n,wins,averageStars:+(total/n).toFixed(2),keyDowns:choices};
   if(variant==='practice')out[variant].progress=brain.brain.report().progress;
 }
 return out;
}
if(require.main===module)console.log(JSON.stringify(measure(Number(process.argv[2])||24),null,2));
module.exports={play,measure};
