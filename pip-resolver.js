'use strict';
// Only suggest a title from the supplied alternatives after ordinary search
// returns nothing. Keep no text. A suggestion never grants permissions.
const D=require('./pip-discovery');
const count=n=>Number.isInteger(n)&&n>=0&&n<=500;
const threshold=t=>t&&Number.isFinite(t.score)&&t.score>=.45&&t.score<=1&&
 Number.isFinite(t.lead)&&t.lead>.03&&t.lead<=1;
const exact=(obj,keys)=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&
 Object.keys(obj).length===keys.length&&keys.every(key=>Object.hasOwn(obj,key));
function valid(g){
 if(g===null)return true;
 if(!exact(g,['score','lead','selectors','memory','accepted','audited','tried','negative'])||
    !D.validMemory(g.memory)||!threshold(g)||
    ![g.accepted,g.audited,g.tried,g.negative].every(count)||g.accepted<8||
    g.audited<5||!g.negative||g.negative+g.audited>g.tried)return false;
 const s=g.selectors;
 return Array.isArray(s)&&s.length>0&&s.length<=9&&Object.keys(s).length===s.length&&
  Array.from(s).every(t=>exact(t,['node','score','lead'])&&threshold(t)&&count(t.node)&&t.node<=D.nodes(g.memory.program))&&
  new Set(s.map(t=>t.node)).size===s.length&&s[0].score===g.score&&s[0].lead===g.lead;
}
const words=s=>s.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu)||[];
const initials=w=>w.map(s=>String.fromCodePoint(s.codePointAt(0))).join('');
// Even a unique abbreviation can be a coincidental match for a missing
// document. Estimate accidental matches by independently shuffling the
// initials at each position among the other eligible titles. The result
// measures crowding, not the probability a particular answer is correct.
function crowded(words,bank,index){
 const rivals=bank.filter((v,k)=>k!==index&&v.length===words.length);
 if(!rivals.length)return false;
 let expected=rivals.length;
 for(let k=0;k<words.length;k++){
  const letter=words[k].codePointAt(0);
  expected*=rivals.filter(v=>v[k].codePointAt(0)===letter).length/rivals.length;
 }
 return expected>=.05;
}
// A learned sense can be confident even about an unrelated anagram, changed
// revision number or a short prefix. These are vetoes on a proposed match.
// They never search for or select a replacement.
function close(a,b,cap=10){
 if(a===b)return true;
 const n=Math.max(a.length,b.length),limit=Math.min(cap,Math.floor((n+1)/5));
 if(!limit||Math.abs(a.length-b.length)>limit)return false;
 let prev=Array.from({length:b.length+1},(_,i)=>i),prior;
 for(let i=1;i<=a.length;i++){
  const row=[i];
  for(let j=1;j<=b.length;j++){
   row[j]=Math.min(prev[j]+1,row[j-1]+1,prev[j-1]+Number(a[i-1]!==b[j-1]));
   if(i>1&&j>1&&a[i-2]===b[j-1]&&a[i-1]===b[j-2])row[j]=Math.min(row[j],prior[j-2]+1);
  }
  prior=prev;prev=row;
 }
 return prev[b.length]<=limit;
}
function evidence(query,bank){
 const q=words(query),text=q.join(''),cache=new Map();
 const abbreviation=/^\p{Lu}{3,12}$/u.test(query.trim());
 return i=>{
  if(i<0)return false;
  if(cache.has(i))return cache.get(i);
  const w=bank[i],title=w.join('');
  let ok=false;
  if(abbreviation&&text===initials(w)&&!/\p{N}/u.test(title)){
   ok=!bank.some((v,k)=>k!==i&&(initials(v)===text||v.join('')===text))&&!crowded(w,bank,i);
  }else if(text.length>=7&&title.length>=7&&
    JSON.stringify(q.join(' ').match(/\p{N}+/gu))===JSON.stringify(w.join(' ').match(/\p{N}+/gu))){
   if(text===title)ok=true;
   else if(q.length===w.length&&Math.abs(text.length-title.length)<=10)
    ok=q.every((word,k)=>close(word,w[k]))&&close(text,title);
   // A trained rule can still recognize a mistyped filename or title when
   // the spaces went missing. Veto candidates with altered endpoints, any
   // numeric identifier, a second edit, or another plausible interpretation.
   // This guard never chooses a title or relaxes a learned score threshold.
   else if(q.length!==w.length&&Math.min(text.length,title.length)>=12&&
     !/\p{N}/u.test(text)&&text[0]===title[0]&&text.at(-1)===title.at(-1)&&
     close(text,title,1))
    ok=!bank.some((v,k)=>k!==i&&close(text,v.join(''),1));
   // Reject duplicate titles even if punctuation differs.
   if(ok)ok=!bank.some((v,k)=>k!==i&&v.join('')===title);
  }
  cache.set(i,ok);return ok;
 };
}
function probes(bank,seed){
 const random=D.random(seed),out=[];
 for(const [i,w] of bank.entries()){
  if(w.length<2)continue;
  const damaged=w.map(s=>{const k=random(s.length);return s.length<4?s:s.slice(0,k)+s.slice(k+1);}).join(' ');
  for(const q of [w.join(''),damaged,initials(w).toUpperCase()])out.push({q,i});
  const alien=Array.from({length:4+random(13)},()=>String.fromCharCode(97+random(26))).join('');
  const prefix=w.slice(0,-1).join('');
  const unrelated=[alien,w.at(-1)+' '+alien,prefix+alien,w.join('')+'73',w.join('').split('').reverse().join('')];
  if(!bank.some(v=>v.join('')===prefix))unrelated.push(prefix);
  for(const q of unrelated)out.push({q,i:-1});
 }
 return out;
}
function collect(memory,names,seed){
 const bank=names.map(words);
 return probes(bank,seed).map(({q,i})=>{
  const plausible=evidence(q,bank);
  const votes=D.matchAll(memory,q,names).map(v=>plausible(v.index)?v:null);
  return {i,votes};
 });
}
const allowed=(v,t)=>v&&v.index>=0&&v.score>=t.score&&v.lead>=t.lead;
function fitThreshold(data,node){
 const pos=[],neg=[];
 for(const {i,votes} of data){
  const v=votes[node];
  if(v)(v.index===i?pos:neg).push(v);
 }
 let best;
 // Seek the most coverage with no false acceptances, keeping a margin
 // against the runner-up. Every candidate must face an independent audit.
 for(const score of new Set(pos.map(v=>v.score))){
  if(score<.45)continue;
  const floor=Math.max(.03,...neg.filter(v=>v.score>=score).map(v=>v.lead));
  const eligible=pos.filter(v=>v.score>=score&&v.lead>floor);
  if(eligible.length<8)continue;
  const lead=Math.min(...eligible.map(v=>v.lead)),n=eligible.length;
  if(!best||n>best.n||n===best.n&&lead+score>best.score+best.lead)best={node,score,lead,n};
 }
 return best;
}
function choose(votes,selectors){
 let found=-1;
 for(const t of selectors){
  const v=votes[t.node];
  if(!allowed(v,t))continue;
  if(found>=0&&v.index!==found)return -1;
  found=v.index;
 }
 return found;
}
function certify(memory){
 if(!D.validMemory(memory))return null;
 const names=require('./aster-handbook').sections.map(x=>x.title);
 const training=names.filter((_,i)=>i%2===0);
 const fit=[71917,91854].flatMap(seed=>collect(memory,training,seed));
 const options=fit[0].votes.map((_,i)=>fitThreshold(fit,i)).filter(Boolean).sort((a,b)=>b.n-a.n);
 // Admit a specialist alongside the tree only if it covers additional
 // cases. A confident disagreement in use results in no suggestion.
 const selectors=[],covered=new Set();
 for(const {node,score,lead} of options){
  const t={node,score,lead};
  const add=fit.filter(row=>!covered.has(row)&&allowed(row.votes[node],t));
  if(!add.length)continue;
  selectors.push(t);for(const row of add)covered.add(row);
 }
 if(!selectors.length)return null;
 const audit=collect(memory,names.filter((_,i)=>i%2===1),28441);
 let audited=0;
 for(const {i,votes} of audit){
  const pick=choose(votes,selectors);
  if(pick<0)continue;
  if(pick!==i)return null;
  audited++;
 }
 const {score,lead}=selectors[0];
 const g={score,lead,selectors,memory,accepted:covered.size,audited,tried:audit.length,negative:audit.filter(x=>x.i<0).length};
 return valid(g)?g:null;
}
function resolve(gate,rows,query){
 if(!gate||!valid(gate)||typeof query!=='string'||query.length>240||!query.trim()||
    !Array.isArray(rows)||rows.length<2||rows.length>512)return;
 if(Array.from(rows).some(r=>typeof r?.title!=='string'||!r.title.trim()||r.title.length>512))return;
 const names=rows.map(r=>r.title);
 const cue=words(query);
 if(names.reduce((s,t)=>s+t.length,0)>32768||!cue.length||cue.join(' ').length>512)return;
 const bank=names.map(words);
 if(bank.some(w=>!w.length||w.join(' ').length>512))return;
 const plausible=evidence(query,bank);
 const votes=D.matchAll(gate.memory,query,names).map(v=>plausible(v.index)?v:null);
 const id=choose(votes,gate.selectors);
 if(id>=0)return rows[id];
}
module.exports={valid,certify,resolve};
