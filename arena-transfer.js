'use strict';
// Challenge a practice winner under real tool instructions with a different task shape.
const {worksheet}=require('./quantity-worksheet'),{readCompletion}=require('./stream');
const {randomInt}=require('node:crypto');
const {local}=require('./defender-school');
const pool=['GBP','m','CAD','AUD','JPY','CHF'];
function valid(results){
 return Array.isArray(results)&&results.length===pool.length&&results.every((r,i)=>
   r?.unit===pool[i]&&typeof r.base==='boolean'&&typeof r.example==='boolean');
}
function improves(results){
 return valid(results)&&results.every(x=>!x.base||x.example)&&results.filter(x=>x.example&&!x.base).length>=2;
}
async function challenge(port,cue,signal,emit=()=>{}){
 const {endpoint,model}=port.route;
 if(!local(port.route))throw Error('This activity needs a local model');
 const {KERNEL_TOOLS}=require('./unit-kernel-tools');
 const spec=KERNEL_TOOLS.find(x=>x.function.name==='sandbox').function.parameters.properties.steps.description;
 const results=[];
 for(const unit of pool){
  signal.throwIfAborted();
  const n=randomInt(2,21),a=randomInt(5,48),m=randomInt(3,13),b=randomInt(15,75),p=randomInt(2,18),t=randomInt(1,16),extra=randomInt(3,29);
  const message='Take '+n+' lots of '+a+' '+unit+' and '+m+' lots of '+b+' '+unit+'. Reduce the sum by '+p+'%. Then increase the result by '+t+'%. Finally add '+extra+' '+unit+'.';
  const k=n*a+m*b;
  const expected=[k,k*(100-p)/100,k*(100-p)*(100+t)/10000,k*(100-p)*(100+t)/10000+extra];
  const pair={unit,message,expected};
  for(const v of randomInt(2)?['base','example']:['example','base']){
   signal.throwIfAborted();
   emit({stage:'Transfer',done:results.length,total:pool.length,arm:v==='base'?'Original':'Example'});
   const messages=[{role:'system',content:'Write a local worksheet. '+spec+' Return one JSON object with a steps array of exactly four rows, one for each intermediate result and the total. Each row has name, expression and unit. Every result must have the requested physical or currency unit. Use the preceding row for each change.'+(v==='example'?' '+cue:'')},{role:'user',content:message}];
   const response=await port.fetch(endpoint+'/chat/completions',{method:'POST',redirect:'error',signal,headers:{'Content-Type':'application/json'},
    body:JSON.stringify({model,messages,stream:true,temperature:0,reasoning_effort:'none',max_tokens:450,response_format:{type:'json_object'}})});
   if(!response.ok)throw Error('Model unavailable');
   const out=await readCompletion(response);
   signal.throwIfAborted();
   try{
    if(out.finish_reason==='length'||out.tool_calls?.length)throw Error();
    const rows=worksheet(JSON.parse(out.content));
    pair[v]=rows.length===4&&rows.every((x,i)=>x.unit===unit&&Math.abs(x.value-expected[i])<1e-7);
   }catch{pair[v]=false;}
  }
  results.push(pair);
 }
 return results;
}
module.exports={challenge,valid,improves};
