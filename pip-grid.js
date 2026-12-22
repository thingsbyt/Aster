(function(root){
'use strict';
// One program must account for every demonstration. No filenames, target
// cells from the exam, application vocabulary, nor task IDs enter this module.
const ops=typeof module!=='undefined'&&module.exports?require('./pip-grid-ops'):root.PipGridOps;
const list=(x,n)=>Array.isArray(x)&&x.length>0&&x.length<=n&&Object.keys(x).length===x.length;
const grid=g=>list(g,30)&&g.every(r=>list(r,30)&&r.length===g[0].length&&r.every(x=>Number.isInteger(x)&&x>=0&&x<10));
const check=ok=>{if(!ok)throw Error('Invalid visual examples or memory');};
const shape=(a,b)=>a.length===b.length&&a[0].length===b[0].length;
const same=(a,b)=>shape(a,b)&&a.every((row,y)=>row.every((v,x)=>v===b[y][x]));
const ints=(n,a,b)=>Number.isInteger(n)&&n>=a&&n<=b;
const empty=()=>({v:1,lessons:[]});
const local=['neighbors','sides','diagonal','horizontal','vertical','column','row','edges','cross','corners','frame','rays','counts','surround','localMask'];
const names=ops.names.concat(local.map(x=>'cell:'+x));
const valid=m=>m&&m.v===1&&Object.keys(m).length===2&&Array.isArray(m.lessons)&&m.lessons.length<=64&&
 m.lessons.every(x=>list(x,3)&&x.length>=2&&ints(x[0],0,65535)&&x.slice(1).every(p=>names.includes(p)));
function signature(train){
 const all=f=>train.every(({input:a,output:b})=>f(a,b));
 const palette=g=>[...new Set(g.flat())].sort().join('');
 const n=g=>g.flat().filter(Boolean).length;
 const h=g=>g.length,w=g=>g[0].length;
 const tests=[shape,(a,b)=>h(a)===w(b)&&w(a)===h(b),
 (a,b)=>h(a)===h(b),(a,b)=>w(a)===w(b),(a,b)=>h(b)>h(a),(a,b)=>w(b)>w(a),
 (a,b)=>h(b)%h(a)===0&&w(b)%w(a)===0,(a,b)=>w(b)===h(b),(a,b)=>w(a)===h(a),
 (a,b)=>palette(a)===palette(b),(a,b)=>palette(a).length>palette(b).length,
 (a,b)=>n(a)===n(b),(a,b)=>n(a)<n(b),(a,b)=>palette(b).length===1,
 (a,b)=>palette(a).length===2,(a,b)=>b.flat().includes(0)];
 return tests.reduce((mask,f,i)=>mask+(all(f)?1<<i:0),0);
}
// Fit a lookup on a *projection* of each pixel's surroundings. If two
// locations with the same projection disagree, this representation fails.
function localMap(g,kind,visit){
 const height=g.length,width=g[0].length;
 const count=a=>a.reduce((s,c)=>s+(c>0),0);
 const key=(c,i,j)=>{
  const read=(y,x)=>g[y]?.[x]??-1;
  const sides=[read(i-1,j),read(i,j-1),read(i+1,j),read(i,j+1)];
  const diag=[read(i-1,j-1),read(i-1,j+1),read(i+1,j-1),read(i+1,j+1)];
  const row=g[i],col=g.map(r=>r[j]);
  switch(kind){
   case 'neighbors':return [count(sides)+count(diag)];
   case 'sides':return [count(sides)];
   case 'diagonal':return [count(diag)];
   case 'horizontal':return [sides[1],sides[3]];
   case 'vertical':return [sides[0],sides[2]];
   case 'column':return [count(col)];
   case 'row':return [count(row)];
   case 'edges':return [Math.min(i,height-1-i),Math.min(j,width-1-j)];
   case 'cross':return sides;
   case 'corners':return diag;
   case 'frame':return [+(i===0||i===height-1),+(j===0||j===width-1)];
   case 'rays':return [col.slice(0,i),row.slice(0,j),col.slice(i+1),row.slice(j+1)].map(a=>+a.some(Boolean));
   case 'counts':return [count(sides),count(diag)];
   case 'surround':return sides.concat(diag).sort((a,b)=>a-b);
   case 'localMask':return sides.concat(diag).map(x=>+(x>0));
  }
 };
 const result=[];
 for(let i=0;i<height;i++){
  const row=[];
  for(let j=0;j<width;j++){
   const c=g[i][j],v=visit(c+'|'+key(c,i,j).join(','),i,j);
   if(v===undefined)return null;
   row.push(v);
  }
  result.push(row);
 }
 return result;
}
function fit(train,program){
 const lut=new Map();
 const kind=program[0].startsWith('cell:')?program[0].slice(5):'';
 const apply=g=>{
  for(const name of program){g=ops.apply(name,g);if(!g)return null;}
  return g;
 };
 const put=(key,v)=>{
  if(lut.has(key)&&lut.get(key)!==v)return undefined;
  lut.set(key,v);return v;
 };
 let exact=true;
 for(const {input,output} of train){
  if(kind){
   if(!shape(input,output)||!localMap(input,kind,(k,y,x)=>put(k,output[y][x])))return;
   continue;
  }
  const z=apply(input);
  if(!z||!shape(z,output))return;
  for(let y=0;y<z.length;y++)for(let x=0;x<z[y].length;x++){
   const c=z[y][x],v=output[y][x];
   if(put(c,v)===undefined)return;
   if(v!==c)exact=false;
  }
 }
 return {recolor:!exact,predict(g){
  if(kind)return localMap(g,kind,k=>lut.get(k));
  const v=apply(g);if(!v||exact)return v;
  if(v.some(r=>r.some(c=>!lut.has(c))))return null;
  return v.map(r=>r.map(c=>lut.get(c)));
 }};
}
const id=p=>p.join('/');
function distance(a,b){
 let n=0;for(let v=a^b;v;v&=v-1)n++;return n;
}
function order(sig,memory){
 // Strength by proximity of the transformation signature. Repeated evidence
 // helps but an exact context match gets priority over loose analogies.
 const ranks=new Map();
 for(const [old,...p] of memory?.lessons||[]){
  const d=distance(sig,old);
  if(d>5)continue;
  const k=id(p),e=ranks.get(k)||{p,weight:0};
  e.weight+=Math.pow(.4,d);
  ranks.set(k,e);
 }
 return [...ranks.values()].sort((a,b)=>b.weight-a.weight).map(x=>x.p);
}
function *candidates(train,sig,memory,budget){
 const seen=new Set();
 const learned=order(sig,memory);
 // Limit history's share. The remaining options still explore the grammar.
 for(const p of learned.slice(0,Math.floor(budget/2))){seen.add(id(p));yield p;}
 for(const name of names){
  if(seen.has(name)||name.startsWith('cell:')&&!(sig&1))continue;
  yield [name];
 }
 // A fair interleave across first operators avoids exhausting the budget
 // on every continuation of the same operation.
 const opts=ops.names.filter(n=>n!=='id');
 const a=train[0].input;
 const starts=opts.filter(n=>{const z=ops.apply(n,a);return z&&!same(a,z);});
 for(let hop=1;hop<=opts.length;hop++)for(const n of starts){
  const p=[n,opts[(opts.indexOf(n)+hop)%opts.length]];
  if(!seen.has(id(p)))yield p;
 }
}
function solve(train,inputs,memory=null,budget=32){
 check(list(train,12)&&train.every(r=>grid(r?.input)&&grid(r?.output))&&list(inputs,4)&&inputs.every(grid));
 check((memory===null||valid(memory))&&ints(budget,1,1024));
 const sig=signature(train);
 let cost=0;
 for(const p of candidates(train,sig,memory,budget)){
  if(cost>=budget)break;
  cost++;
  const fitted=fit(train,p);
  if(!fitted)continue;
  const outputs=inputs.map(fitted.predict);
  if(outputs.every(grid))return {program:p.concat(fitted.recolor?['recolor']:[]),cost,outputs};
 }
 return {program:null,cost,outputs:null};
}
function study(memory,train,budget=180){
 check((memory===null||valid(memory))&&ints(budget,1,1024));
 check(list(train,12)&&train.every(r=>grid(r?.input)&&grid(r?.output)));
 const sig=signature(train),m=memory||empty();
 let cost=0;
 if(train.length<2)return {memory:m,cost};
 for(const p of candidates(train,sig,null,budget)){
  if(cost>=budget)break;
  cost++;
  if(!fit(train,p))continue;
  // No transfer credit from a memorized colour mapping. Refit with each
  // example excluded and predict every omitted example exactly.
  if(!train.every(({input,output},i)=>{
   const model=fit(train.filter((_,j)=>i!==j),p);
   const result=model?.predict(input);
   return !!result&&same(output,result);
  }))continue;
  return {memory:{v:1,lessons:[[sig,...p],...m.lessons].slice(0,64)},cost};
 }
 return {memory:m,cost};
}
const api={solve,study,empty,valid};
if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.PipGrid=api;
})(globalThis);
