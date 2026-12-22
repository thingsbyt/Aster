'use strict';
// Offline paired evaluation, one Foilwick quarterfinal per seed. Load from the
// current project's embedded sample. Keep game rules, physics, keyboard
// handlers and public observation code. Omit meshes, particles and audio.
// Read private counters only after the game. The coach receives sanitized
// sensor packets exclusively, and can act only through mapped keys.
const path=require('node:path'),vm=require('node:vm'),fs=require('node:fs'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const file=(name,dir=root)=>path.join(dir,name);
const baseline=path.resolve(process.argv[4]||path.join(root,'../Aster_0.27.2'));
const contract=require(file('game-contract'));
globalThis.PipCore=require(file('pip-core'));require(file('pip-play'));require(file('game-sample'));
const fresh=require(file('game-coach')),old=fs.existsSync(file('game-coach.js',baseline))?require(file('game-coach.js',baseline)):null;
const src=globalThis.FoilSample.split('<script>').at(-1).split('</script>')[0];
function range(a,b){
  const i=src.indexOf(a),j=src.indexOf(b,i+1);
  assert(i>=0&&j>i,'Missing sample marker: '+a+' or '+b);
  return src.slice(i,j);
}
function rng(s){return ()=>((s=Math.imul(1664525,s)+1013904223>>>0)/2**32)}
const code=[
  '"use strict";',
  'const {sin,cos,sqrt,abs,min,max,pow,atan2,PI}=Math,clamp=(x,l,h)=>max(l,min(h,x));',
  'const turn=(a,b,w)=>a+atan2(sin(b-a),cos(b-a))*w,dist=(a,b)=>Math.hypot(a,b);',
  'function rand(a=0,b=1){seed=seed*16807%2147483647;return a+(seed/2147483647)*(b-a)}',
  'const keys=new Set();let drag=null,mx=0,mz=0,holding=0,recovering=false,losses=0;',
  'function clearInput(){keys.clear();drag=null;mx=mz=0;holding=0}',
  'const noop=()=>{},save={sound:false},foil={uniforms:{clock:{}}},sky={position:{copy:noop}},camera={};',
  'const tone=noop,burst=noop,chime=noop,audioInit=noop,trimmings=noop,parade=noop,updateCourt=noop,dress=noop,paintStage=noop,shadow=noop,home=noop,exitCup=noop;',
  'const yellow=0,silver=0,orange=0,pink=0,mint=0,cyan=0,white=0,gold=0;',
  'const bio=Array.from({length:8},(_,i)=>[String(i)]),portraits=bio;',
  'const pets=bio.map(()=>({base:{rotation:{set:noop}}})),rivals=pets;',
  'const pool=Array.from({length:30},()=>({g:{visible:false,add:noop},tail:[]})),balls=bio.map(()=>({clone:()=>({removeFromParent:noop,scale:{setScalar:noop}})}));',
  'const impactFX=[],scraps=[],guides=[],aimDots=[],pads=[],sparks=[],bonus={},gameBall={},halo={},outer={},sight={},aura={},prize={},promo={};',
  'const nodes={},$=id=>nodes[id]??={dataset:{},style:{},replaceChildren(){this.children=[]},append(x){this.children.push(x)}};',
  'const document={createElement:()=>({classList:{toggle:noop}})};',
  'window.addEventListener("keyup",e=>{keys.delete(e.key.toLowerCase());holding=0});',
  range('let on=true,mode=', 'const copy=(p,x,z'),
  range('let team=[],bad=[]','function positionTag(')
    .replace('p.status=-1;p.locked=false;p.flung=live;', 'if(ctrl)losses++;p.status=-1;p.locked=false;p.flung=live;'),
  range('function cutFX()', 'function showPick()'),
  range('function press(k)',"window.addEventListener('blur',()=>{if(on)"),
  range('function observeCup()', 'return {get on()'),
  'window.tick=tick;',
  'window.scorecard=()=>({throws:stat.throws,special:stat.special,hits:stat.hits,catches:stat.catches,captainOuts:losses,assists:stat.helpers});',
].join('\n');
assert.ok(code.includes('if(ctrl)losses++'));
const program=new vm.Script(code);
function match(seed,model,store,mode){
 const listeners={};
 const world={Math:Object.assign(Object.create(Math),{random:rng(seed)}),seed,
   addEventListener:(name,fn)=>(listeners[name]??=[]).push(fn)};
 world.window=world;
 program.runInNewContext(world);
 const game=world.PipGame;
 const observe=()=>{
   const o=game.observe();
   const metrics=['health','score','lives','level','team','opponent','points','coins'].map(label=>({label,value:o[label]}));
   return contract.sanitize({...o,type:'pip-v1',version:1,metrics,controls:game.controls});
 };
 const random=rng(seed*43+1);
 const coach=model.create({id:'measure',storage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)},random});
 let down=[];
 function send(wanted){
   const emit=(name,code)=>listeners[name].forEach(fn=>fn({code,key:code==='Space'?' ':code,preventDefault(){this.defaultPrevented=true}}));
   for(const k of down)if(!wanted.includes(k))emit('keyup',k);
   for(const k of wanted)if(!down.includes(k))emit('keydown',k);
   down=wanted;
 }
 assert.equal(observe().phase,'menu');
 send([game.controls.start]);send([]);
 const dt=.017,limit=120000;
 let t=0,out;
 for(;t<=limit;t+=85){
   for(let k=0;k<5;k++)world.tick(dt);
   out=observe();
   if(out.phase==='playing'){
     const d=coach.drive(out,out.controls,t,false);
     assert.ok(!d.stop);
     send(mode==='idle'?[]:d.codes);
   }else if(out.phase==='waiting'){send([])}
   else if(out.phase==='over'){coach.drive(out,out.controls,t,false);break}
   else throw Error('Unexpected game phase '+out.phase);
 }
 assert.equal(out.phase,'over','Unresolved quarterfinal after maximum time');
 assert.ok(['win','loss'].includes(out.outcome));
 return {seed,win:out.outcome==='win',seconds:t/1000,...world.scorecard(),personal:out.metrics.points,score:out.metrics.score};
}
function measure(n=64,practice=24){
 const trials={},summary={},storage=new Map();
 const variants=old?['previous','fresh','practiced']:['fresh','practiced'];
 // Distinct nonconsecutive game seeds for both phases. Never let results
 // from an evaluation round leak into another.
 const next=rng(0xF011),training=Array.from({length:practice},()=>1+Math.floor(next()*2147483646));
 const evalNext=rng(0xD06E),evaluation=Array.from({length:n},()=>1+Math.floor(evalNext()*2147483646));
 assert.equal(new Set([...training,...evaluation]).size,n+practice);
 for(const seed of training)match(seed,fresh,storage,'practice');
 for(const v of variants){
   const results=evaluation.map(seed=>match(seed,v==='previous'?old:fresh,v==='practiced'?new Map(storage):new Map(),v));
   trials[v]=results;
   const total=k=>results.reduce((a,r)=>a+r[k],0);
   summary[v]={games:n,wins:results.filter(r=>r.win).length};
   for(const k of ['throws','special','hits','catches','captainOuts','assists','personal','score','seconds'])summary[v][k]=+(total(k)/n).toFixed(2);
   summary[v].personalPerSecond=+(total('personal')/total('seconds')).toFixed(2);
 }
 const paired={};
 for(const v of variants.filter(k=>k!=='practiced')){
   const d=trials.practiced.map((r,i)=>r.personal-trials[v][i].personal);
   paired[v]={higher:d.filter(x=>x>0).length,lower:d.filter(x=>x<0).length,equal:d.filter(x=>x===0).length};
 }
 return {practice,summary,paired,trials};
}
if(require.main===module){
 const result=measure(Number(process.argv[2])||64,Number(process.argv[3])||24);
 if(process.argv[5])fs.writeFileSync(process.argv[5],JSON.stringify(result,null,2)+'\n');
 console.log(JSON.stringify({...result,trials:undefined},null,2));
}
module.exports={measure,match};
