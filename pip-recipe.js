'use strict';
// A proposal describes a distribution of examples. No supplied code, grades,
// lessons, answers, seeds, file paths, tool calls or privileges are accepted.
const transforms={accumulate:'a',rank:'r',difference:'d',reverse:'v',direction:'g',scale:'m',sort:'s',unique:'u',compact:'j',initials:'h',lengths:'c',shuffle:'n'};
const own=(x,keys)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const n=(v,lo,hi)=>Number.isSafeInteger(v)&&v>=lo&&v<=hi;
const arr=(a,min,max,test)=>Array.isArray(a)&&n(a.length,min,max)&&Object.keys(a).length===a.length&&Array.from(a).every(test);
function valid(r){
 return own(r,['pattern','edits','changes','inverse'])&&arr(r.pattern,6,14,x=>n(x,1,9))&&
  new Set(r.pattern).size>=2&&n(r.edits,1,5)&&typeof r.inverse==='boolean'&&
  arr(r.changes,1,3,x=>typeof x==='string'&&Object.hasOwn(transforms,x))&&
  !r.changes.slice(1).some(x=>['compact','initials','lengths'].includes(x))&&
  new Set(r.changes).size===r.changes.length;
}
function gene(r){return r.changes.map(x=>transforms[x]).join('');}
function code(r){return [gene(r),Number(r.inverse),r.edits,r.pattern.join('')].join('/');}
function question(r){
 return (r.inverse?'Transform alternatives':'Transform the query')+' / '+r.changes.join(' then ')+' / '+r.pattern.join(' ')+' / '+r.edits+' edits';
}
const text=(s,limit)=>typeof s==='string'&&s.trim().length>=3&&s.length<=limit&&!/[<>\x00-\x1f\u202a-\u202e\u2066-\u2069]|:\/\/|www\.|@/i.test(s);
function proposal(p){
 return own(p,['title','reflection','hypothesis','predicted','recipe'])&&valid(p.recipe)&&
  text(p.title,80)&&text(p.reflection,360)&&text(p.hypothesis,360)&&n(p.predicted,0,16);
}
function streams(r,random){
 // Every episode starts with a newly sampled motif and seven independently
 // perturbed alternatives. The correct index is drawn only after generation.
 const words=['compact','initials','lengths'].includes(r.changes[0]);
 const motif=r.pattern.map(v=>1+(v-1+random(3))%9);
 const word=k=>Array.from({length:k+1},()=>97+random(26));
 const base=words?motif.map(word):motif;
 return Array.from({length:7},()=>{
  // The same signal can begin at any phase. Each alternative draws a
  // different phase and local perturbations of the model's motif.
  const phase=random(base.length);
  const values=base.slice(phase).concat(base.slice(0,phase)),ids=values.map((_,i)=>i);
  for(let j=0;j<r.edits;j++){
   const k=ids.splice(random(ids.length),1)[0],v=1+(motif[(k+phase)%motif.length]+random(8))%9;
   values[k]=words?word(v):v;
  }
  return words?values.flatMap((x,i)=>i?[32,...x]:x):values;
 });
}
const system=[
 'Design the next experiment for a local synthetic signal learner. Return a single JSON object only.',
 'Use exactly title (short name under 60 chars), reflection (under 110 characters interpreting a MEASURED previous outcome or saying there is no prior), hypothesis (under 110 characters with a testable explanation), predicted (integer estimate of correct after training on 16 fresh probes), recipe (object).',
 'Recipe fields: pattern (array of 6 to 14 integers in 1..9, with variation, the motif you invent), edits (integer 1..5), changes (array of 1 to 3 distinct operations), inverse (boolean). No other fields.',
 'The simulator jitters your motif, varies its starting phase and edits positions in each of seven rivals. One uniformly chosen rival generates a query. With inverse false your operations transform the query in order. With true, they transform every rival instead. Learner must match the query to the correct rival.',
 'Operations: '+Object.keys(transforms).join(', ')+'. Only the FIRST operation may be compact, initials or lengths, which starts with synthetic words of patterned lengths. Otherwise use numeric signals. Direction keeps signs of changes. Scale changes units and offsets. Shuffle is random.',
 'Prefer operations in leastTried. Do not repeat an ordered operation list in the same direction as any of the three most recent experiments, even with a new motif. After a repeat switch mechanisms. If there is little room for improvement, change which information the observer can see.',
 'Each isolated result is a control where only that one operation was used. Do not credit an isolated success to the full chain. Use measured gains, not raw accuracy, when designing a follow-up.',
 'Start with ONE new operation at a time. Build on a success by changing direction or adding an operation. After a failure simplify. A uniform increase in difficulty is not useful. More edited positions make rivals easier to separate. Near-identical rivals may be ambiguous.',
 'Learner can compose simple sorting, differencing, rank, sign, uniqueness, reversal, word boundary and length operations. It needs a unique match with 15 percent separation. Selection requires at least four improvements, 16/16 held out and zero ordinary losses. Assess the preceding forecast numerically when available. Newest results come first.',
 'Vary the observation mechanism and direction across experiments. Do not just rename or repeat a signature. Review predicted vs measured results, costs and losses. Seek learnable misses. If before is high, increase difficulty. If a change failed, isolate a possible cause. Be concrete. No URLs, code, secrets, markup or tools.'
].join('\n');
module.exports={transforms,valid,proposal,question,code,gene,streams,system,own,n};
