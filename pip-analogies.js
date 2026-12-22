(function(){
'use strict';
// A bounded, data-only grammar. x is a new input slot. There are no labels,
// constants, task identifiers, example values or host capabilities in a rule.
const ops='+-*/<>',slots='ABCDEF',limit=32;
const near=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=1e-9*Math.max(1,Math.abs(a),Math.abs(b));
const frequency=n=>Number.isSafeInteger(n)&&n>=0&&n<=1e6;
const validNumber=n=>typeof n==='number'&&Number.isFinite(n)&&Math.abs(n)<=1e12;
const leaves=s=>(s.match(/x/g)||[]).length;
const commutative=op=>'+*<>'.includes(op);
function shape(code){
 if(typeof code!=='string'||!code||code.length>11)return null;
 const stack=[];
 for(const token of code){
  if(token==='x'){stack.push(token);continue;}
  if(!ops.includes(token)||stack.length<2)return null;
  let b=stack.pop(),a=stack.pop();
  if(commutative(token)&&b<a)[a,b]=[b,a];
  stack.push(a+b+token);
 }
 return stack.length===1?stack[0]:null;
}
function empty(){return {version:1,rounds:0,rules:[]};}
function valid(data){
 return data?.version===1&&frequency(data.rounds)&&Object.keys(data).length===3&&Array.isArray(data.rules)&&data.rules.length<=limit&&
  data.rules.every(r=>r&&Object.keys(r).length===4&&typeof r.code==='string'&&r.code.length>=5&&shape(r.code)===r.code&&
   frequency(r.proofs)&&r.proofs>0&&frequency(r.gains)&&frequency(r.losses))&&new Set(data.rules.map(r=>r.code)).size===data.rules.length;
}
function score(r){return Math.log2(1+r.proofs)+2*Math.log2(1+r.gains)-3*r.losses;}
function library(memory){
 if(!valid(memory))throw Error('Invalid Pip rule memory');
 return memory.rules.filter(r=>score(r)>0).slice().sort((a,b)=>score(b)-score(a)||a.code.localeCompare(b.code)).map(r=>r.code);
}
function run(rule,x,display=false){
 const stack=[];let i=0;
 for(const token of rule.code){
  if(token==='x'){
   const col=rule.cols[i++];stack.push(display?slots[col]:x[col]);continue;
  }
  const b=stack.pop(),a=stack.pop();
  if(display){
   stack.push(token==='<'?'min('+a+', '+b+')':token==='>'?'max('+a+', '+b+')':'('+a+' '+token+' '+b+')');
  }else{
   const z=token==='+'?a+b:token==='-'?a-b:token==='*'?a*b:token==='/'?a/b:token==='<'?Math.min(a,b):Math.max(a,b);
   if(!Number.isFinite(z))return NaN;
   stack.push(z);
  }
 }
 return stack[0];
}
function formula(code){return run({code,cols:[0,1,2,3,4,5]},null,true);}
const basic=Array.from(ops,k=>'xx'+k);
// Build strictly by substitution. A recovered expression can become one
// operation in another expression. Rebind its arguments on every new task.
function* forms(n,known){
 const seen=new Set(),front=[];
 function take(raw,parent){
  const code=shape(raw);
  if(!code||leaves(code)>n||seen.has(code))return null;
  seen.add(code);const entry={code,parent};front.push(entry);return entry;
 }
 if(!known.length){yield take('x',null);}
 else for(const k of known){const row=take(k,k);if(row)yield row;}
 if(known.length)for(const op of ops)for(const k of known)for(const base of [k+'x'+op,'x'+k+op]){
  const row=take(base,k);if(row)yield row;
 }
 for(let at=0;at<front.length;at++){
  const {code,parent}=front[at];if(leaves(code)>=n)continue;
  for(let p=0;p<code.length;p++)if(code[p]==='x'){
   for(const sub of basic.concat(known)){
    const row=take(code.slice(0,p)+sub+code.slice(p+1),parent);
    if(row)yield row;
   }
  }
 }
}
// For strictly positive observations, propagate provable monotonicity
// through each expression. Zero means unknown, including any factor or
// denominator whose sign could change. This uses the same evidence in
// the fresh and experienced arms, before assigning the search budget.
function directions(code){
 const stack=[];
 for(const op of code){
  if(op==='x'){stack.push({pos:true,d:[1]});continue;}
  const b=stack.pop(),a=stack.pop();
  const left='*/'.includes(op)&&!b.pos?0:1;
  const right=op==='-'?-1:op==='/'?(a.pos&&b.pos?-1:0):op==='*'&&!a.pos?0:1;
  stack.push({pos:op!=='-'&&a.pos&&b.pos,d:[...a.d.map(x=>x*left),...b.d.map(x=>x*right)]});
 }
 return stack[0].d;
}
function* bindings(code,n,signs){
 const count=leaves(code),less=[],stack=[];
 // Break symmetries in identical subtrees before trying column permutations.
 let i=0;
 for(const op of code){
  if(op==='x'){stack.push({at:i++,s:op});continue;}
  const b=stack.pop(),a=stack.pop();
  if(commutative(op)&&a.s===b.s)less[b.at]=a.at;
  stack.push({at:a.at,s:a.s+b.s+op});
 }
 const cols=[],trend=signs&&directions(code);
 function* fill(mask){
  if(cols.length===count){yield cols.slice();return;}
  for(let j=0;j<n;j++)if(!(mask&(1<<j))&&!(cols[less[cols.length]]>=j)){
   if(trend&&trend[cols.length]&&signs[j]&&trend[cols.length]!==signs[j])continue;
   cols.push(j);yield* fill(mask|(1<<j));cols.pop();
  }
 }
 yield* fill(0);
}
function* pool(n,known,must,signs){
 for(const {code,parent} of forms(n,known)){
  if(leaves(code)<must.length)continue;
  for(const cols of bindings(code,n,signs))if(must.every(i=>cols.includes(i)))yield {code,cols,parent};
 }
}
function checkRows(rows,n){
 return Array.isArray(rows)&&rows.length>=1&&rows.length<=80&&rows.every(row=>Array.isArray(row)&&row.length===n+1&&Array.from(row).every(validNumber));
}
function solve(memory,rows,budget=4000){
 const n=rows?.[0]?.length-1;
 if(!Number.isInteger(n)||n<1||n>6||!checkRows(rows,n)||!Number.isInteger(budget)||budget<1||budget>24000)throw Error('Invalid numeric task');
 const known=library(memory).filter(k=>leaves(k)<=n);
 // If changing one input alone changed the output, an explanation
 // omitting that input is already falsified. Both learners get this evidence.
 const required=new Set(),signs=rows.every(r=>r.slice(0,n).every(x=>x>0))?Array(n).fill(0):null;
 for(let i=0;i<rows.length;i++)for(let j=0;j<i;j++){
  if(near(rows[i][n],rows[j][n]))continue;
  let only=-1;
  for(let k=0;k<n;k++)if(rows[i][k]!==rows[j][k]){
   if(only!==-1){only=-1;break;}
   only=k;
  }
  if(only>=0){
   required.add(only);
   if(signs){
    const s=Math.sign(rows[i][n]-rows[j][n])*Math.sign(rows[i][only]-rows[j][only]);
    signs[only]=signs[only]&&signs[only]!==s?2:s;
   }
  }
 }
 const must=[...required];
 known.sort((a,b)=>Math.abs(leaves(a)-n)-Math.abs(leaves(b)-n));
 const plain=pool(n,[],must,signs),reuse=known.length?pool(n,known,must,signs):null;
 const seen=new Set(),fits=[];let attempts=0,done=false;
 // Never monopolize the search with old beliefs. Count each distinct
 // program once, including any policy that contradicts the observations.
 let fresh=true,prior=!!reuse;
 while(attempts<budget&&(fresh||prior)){
  const carry=prior&&(!fresh||attempts%2===1);
  const step=(carry?reuse:plain).next();
  if(step.done){if(carry)prior=false;else fresh=false;continue;}
  const rule=step.value,id=rule.code+rule.cols.join('');
  if(seen.has(id))continue;
  seen.add(id);attempts++;
  if(rows.every(r=>near(run(rule,r),r[n]))){
   fits.push({...rule,found:attempts});
   if(fits.length>=64){done=true;break;}
  }
 }
 // Shorter explanations take precedence, independent of search order.
 fits.sort((a,b)=>a.code.length-b.code.length||a.found-b.found);
 return {rule:fits[0]||null,fits,attempts,overflow:done};
}
function predict(result,input){
 if(!result.rule||result.overflow)return null;
 const y=run(result.rule,input);
 return validNumber(y)&&result.fits.every(f=>near(y,run(f,input)))?y:null;
}
function verify(result,exam){
 if(!result.rule||!checkRows(exam,exam?.[0]?.length-1))return false;
 return exam.every(r=>near(predict(result,r.slice(0,-1)),r.at(-1)));
}
// Only the trusted host may consolidate a run. A prediction or an LLM
// assertion never counts as a completed test. No fitted rows are stored.
function retain(memory,result,exam,control=null){
 const n=exam?.[0]?.length-1;
 if(!valid(memory)||!Number.isInteger(n)||n<1||n>6||!checkRows(exam,n)||exam.length<4||
    new Set(exam.map(r=>r.slice(0,-1).join(','))).size<4)throw Error('Independent observations required');
 const passed=verify(result,exam),baseline=control&&verify(control,exam);
 const next={...memory,rounds:Math.min(1e6,memory.rounds+1),rules:memory.rules.map(x=>({...x}))};
 const inc=(r,k)=>{if(r)r[k]=Math.min(1e6,r[k]+1);};
 const rule=result.rule,ancestor=next.rules.find(r=>r.code===rule?.parent);
 // An unverified combination cannot invalidate its parts. Penalize a
 // reused standalone rule only on an actual counterexample, never on abstention.
 if(!passed&&ancestor&&rule.code===ancestor.code&&exam.some(r=>!near(run(rule,r),r.at(-1))))inc(ancestor,'losses');
 if(passed&&rule.code.length>=5&&shape(rule.code)===rule.code&&new Set(exam.map(r=>r.at(-1))).size>=2){
  if(control&&!baseline)inc(ancestor,'gains');
  const existing=next.rules.find(r=>r.code===rule.code);
  if(existing)inc(existing,'proofs');
  else next.rules.push({code:rule.code,proofs:1,gains:0,losses:0});
  if(next.rules.length>limit)next.rules.sort((a,b)=>score(b)-score(a)).length=limit;
 }
 if(!valid(next))throw Error('Invalid consolidation');
 return next;
}
function infer(memory,rows,input,budget=4000){
 const n=input?.length;
 if(!Array.isArray(input)||n<1||n>6||!Array.from(input).every(validNumber)||!checkRows(rows,n)||rows.length<6||
    new Set(rows.map(r=>r.slice(0,-1).join(','))).size!==rows.length||rows.some(r=>input.every((x,i)=>near(x,r[i]))))
   throw Error('Use 6 to 80 distinct numeric examples with the result last, and a new row with 1 to 6 inputs.');
 const split=rows.length-Math.max(2,Math.floor(rows.length/4));
 const training=rows.slice(0,split),checks=rows.slice(split);
 // Real queries can spend a second budget for independent fresh search.
 // Freeze both sets before testing. Never use held rows to refit a rule.
 const adaptive=solve(memory,training,budget);
 const separate=library(memory).some(k=>leaves(k)<=n)&&adaptive.attempts===budget;
 const fresh=separate?solve(empty(),training,budget):null;
 const trials=[adaptive,fresh].filter(x=>x?.rule);
 const report={tried:adaptive.attempts+(fresh?.attempts||0),fitRows:split,checks:checks.length};
 if(!trials.length)return {...report,status:'unknown',reason:'No matching rule in the search budget.'};
 const result=trials[0],value=predict(result,input);
 if(value===null||!trials.every(t=>near(predict(t,input),value)))
  return {...report,status:'unknown',reason:'The examples allow conflicting predictions. Add contrasting rows.'};
 const failed=checks.filter(r=>trials.some(t=>!near(predict(t,r.slice(0,-1)),r.at(-1)))).length;
 if(failed)return {...report,status:'unknown',reason:failed+' of '+checks.length+' separate checks failed. The observations do not support a reliable prediction.'};
 return {...report,status:'hypothesis',formula:run(result.rule,null,true),value,reused:!!result.rule.parent,
   source:result===fresh?'fresh fallback':fresh&&!fresh.rule?'memory enabled a match':result.rule.parent?'reused pattern':'fresh search',
   evidence:'All '+rows.length+' observed rows match, including all '+checks.length+' held-out checks. Zero failures.',
   note:'This is a conditional prediction. The checks are complete. Report the assumption and value. Different rules can fit finite data.'};
}
// Plan in a learned transition model. The host supplies an observation
// vector per control and verifies any sequence against the actual simulator.
// Predictions never become observations or execute real operations.
function plan(models,inputs,start,goal,bound=128){
 if(!Array.isArray(models)||models.length>8||!Number.isInteger(bound)||bound<1||bound>1024||
    !validNumber(start)||!validNumber(goal))throw Error('Invalid planning task');
 const queue=[{state:start,trace:[]}],visited=new Set([start]);
 for(const {state,trace} of queue){
  if(near(state,goal))return trace;
  if(trace.length>=24)continue;
  for(const [i,model] of models.entries()){
   if(!model)continue;
   const y=predict(model,inputs(state,i));
   if(y===null||visited.has(y)||queue.length>=bound)continue;
   queue.push({state:y,trace:[...trace,{i,y}]});visited.add(y);
  }
 }
 return null;
}
const api={empty,valid,library,formula,run,solve,predict,verify,retain,infer,near,plan};
if(typeof module!=='undefined'&&module.exports)module.exports=api;else globalThis.PipAnalogies=api;
})();
