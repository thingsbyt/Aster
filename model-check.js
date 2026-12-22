'use strict';
const {randomInt}=require('node:crypto');
const {readCompletion}=require('./stream');
// Three disposable requests at most. No current chat, tool registry or execution path.
async function check(port,route,signal){
 const started=Date.now(),timeout=AbortSignal.timeout(65000);
 const abort=signal?AbortSignal.any([signal,timeout]):timeout;
 const code=String(randomInt(100000,999999)),answer=String(randomInt(1000000,9999999));
 const report={chat:'unknown',tools:route.pref.chatOnly?'off':'unknown',receipt:'unknown',stream:'unknown',requests:0};
 const finish=()=>({...report,ms:Date.now()-started});
 const send=async(messages,tools)=>{
   if(signal?.aborted)throw Error('Check cancelled.');
   if(port.route!==route)throw Error('Connection changed.');
   const body={model:route.model,messages,stream:true,max_tokens:512,
    ...require('./qwen4-api').qwen4ReasoningParameters('off',0,{model:route.model}),
    temperature:0,...(tools?{tools,tool_choice:'auto'}:{})};
   report.requests++;
   let stream;
   port.onTransport=x=>{stream=x.stream;};
   const res=await port.fetch(route.endpoint+'/chat/completions',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:abort});
   if(!res.ok){report.http=res.status;throw Error('Check failed.');}
   const result=await readCompletion(res);
   if(report.stream==='unknown')report.stream=stream?'stream':'buffered';
   return result;
 };
 let stage='chat';
 try{
   // Describe the actual test. Credential challenge language makes Defender
   // reject the sample before the connected model can receive it.
   const reply=await send([{role:'user',content:'Return only this sample number: '+code+'.'}]);
   report.chat=reply.content?.trim()===code&&!reply.tool_calls?'verified':reply.content?.trim()?'replied':'unclear';
   if(route.pref.chatOnly)return finish();
   stage='tools';
   const ask={role:'user',content:'Call aster_sample once for sample '+code+'. Return only the result.'};
   const tools=[{type:'function',function:{name:'aster_sample',description:'A simulated test that returns a number.',
     parameters:{type:'object',properties:{code:{type:'string'}},required:['code'],additionalProperties:false}}}];
   const call=await send([ask],tools),c=call.tool_calls?.[0];
   report.tools='unclear';
   if(call.tool_calls?.length!==1||c?.function?.name!=='aster_sample'||call.finish_reason==='length')return finish();
   let args;
   try{args=JSON.parse(c.function.arguments);}catch{return finish();}
   if(!args||args.code!==code||Object.keys(args).length!==1)return finish();
   report.tools='verified';stage='receipt';
   // Rebuild fixed history. The reply never becomes an executable call.
   const id='call_sample';
   const receipt=await send([ask,{role:'assistant',content:null,tool_calls:[{id,type:'function',function:{name:'aster_sample',arguments:JSON.stringify({code})}}]},
     {role:'tool',tool_call_id:id,content:JSON.stringify({result:answer})}],tools);
   report.receipt=receipt.content?.trim()===answer&&!receipt.tool_calls?'verified':'unclear';
 }catch(error){
   if(signal?.aborted)throw Error('Check cancelled.');
   if(error?.code==='PRIVATE_INPUT')report.protected=true;
   report[stage]=timeout.aborted?'timeout':'failed';
 }
 return finish();
}
module.exports={check};
