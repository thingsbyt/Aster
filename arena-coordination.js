'use strict';
// Programs are convex mixtures of existing readers, or binary selectors over
// other programs. No topic identity, user text or requested action is a feature.
const {rank,words}=require('./local-rank');
const {retrieve}=require('./knowledge-search');
const {createHash}=require('node:crypto');
const engine=require('./arena-evolution');
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
function records(book){
 return book.sections.map(s=>({id:s.id,title:s.title,tags:[s.path,s.aliases,...book.controlIndex.filter(c=>c.topic===s.id).map(c=>c.label)],content:[s.intro,...s.steps,s.recovery].join(' ')}));
}
function cosine(a,b){let v=0;for(let i=0;i<a.length;i++)v+=a[i]*b[i];return Math.max(0,v);}
const grams=s=>new Set(words(s).flatMap(w=>Array.from(' '+w).map((_,i)=>(' '+w+' ').slice(i,i+3))));
function prepare(book,examples=[]){
 const rows=records(book),heads=rows.map(r=>[r.title,...r.tags].join(' '));
 const bank=new Map(examples.map(r=>[r.id,r.examples])),cases=rows.map(r=>bank.get(r.id)||[]);
 const vectors=book.sections.flatMap(s=>[s.title+' '+s.intro,...s.steps.map(t=>s.title+' '+t)]).concat(heads,cases.flat());
 return {rows,heads,cases,vectors,chars:heads.map(grams),terms:rows.map((r,i)=>new Set(words(heads[i]+' '+r.content)))};
}
function normalized(a){
 const max=Math.max(0,...a);
 return max?a.map(x=>x/max):a;
}
function gap(a){
 let x=0,y=0;
 for(const v of a)if(v>x){y=x;x=v;}else if(v>y)y=v;
 return x-y;
}
async function measure(ctx,query,encoder,signal,baseline){
 const {rows,heads,vectors,chars,terms}=ctx;
 const base=baseline||await retrieve(rows,{query,encoder,signal,limit:rows.length});
 signal?.throwIfAborted();
 const raw=base.results.map(r=>r.id),order=raw.map(k=>rows.findIndex(r=>r.id===k));
 const tokens=[...new Set(words(query))],g=grams(query);
 const lex=field=>{
  const out=rows.map(()=>0);
  for(const {index,score} of rank(rows,query,field))out[index]=score;
  return normalized(out);
 };
 const vs=base.vectorCount&&encoder?await encoder.encode([query,...vectors],signal):null;
 signal?.throwIfAborted();
 const support=ctx.cases.map((a,i)=>a.map((_,j)=>vs?cosine(vs[0],vs[5*rows.length+3*i+j+1]):0));
 const readers=[
  rows.map((_,i)=>order.includes(i)?1/(1+order.indexOf(i)):0),
  lex(r=>r.title),lex(r=>heads[rows.indexOf(r)]),lex(r=>r.content),
  rows.map((_,i)=>vs?cosine(vs[0],vs[4*i+1]):0),
  rows.map((_,i)=>vs?Math.max(...[2,3,4].map(k=>cosine(vs[0],vs[4*i+k]))):0),
  chars.map(s=>2*[...g].filter(k=>s.has(k)).length/(s.size+g.size||1)),
  terms.map(s=>tokens.filter(k=>s.has(k)).length/(tokens.length||1)),
  rows.map((_,i)=>vs?cosine(vs[0],vs[4*rows.length+i+1]):0),
  rows.map((_,i)=>vs?[1,2,3,4].reduce((v,j)=>v+cosine(vs[0],vs[4*i+j]),0)/4:0),
  support.map(a=>Math.max(0,...a)),support.map(a=>a.reduce((u,v)=>u+v,0)/3),
  lex(r=>ctx.cases[rows.indexOf(r)].join(' '))
 ];
 const masks=[tokens.length,...readers.slice(1).map(gap),...readers.slice(1).map(a=>Math.max(...a))];
 const ids=order.slice(0,12);
 return {dense:!!vs,base,ids,masks,order,competition:Math.max(...readers[10],...readers[5],...readers[4]),key:require('./arena-association').signature(query,vs?.[0]),features:ids.map(i=>readers.map(a=>a[i]))};
}
function order(program,x){
 const tagged={...x,base:{results:x.ids.map((_,i)=>i)}};
 return engine.apply(program,tagged).results;
}
module.exports={records,prepare,measure,order,hash,...engine};
