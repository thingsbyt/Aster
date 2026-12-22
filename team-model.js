'use strict';
const {modelJson}=require('./model-json');
const {readCompletionWithStatus}=require('./stream');
const {qwen4ReasoningParameters,localApiHeaders}=require('./qwen4-api');
function stopped(){return Object.assign(new Error('Team cancelled or superseded.'),{name:'AbortError'})}
function current(o){
 if(o.signal?.aborted||o.isCurrent?.()===false)throw stopped();
}
// Only a held generated response can be regenerated. A rejected request
// never reaches transport and must not be retried as a response.
function protect(o,text,teamSide='request'){
 current(o);
 let yes=false;
 try{yes=typeof text==='string'&&o.screen?.(text)===true}catch{}
 current(o);
 if(!yes)throw Object.assign(new Error('Defender held a private team exchange.'),{code:'PRIVATE_INPUT',teamSide});
 return text;
}
function decode(text){
 const plain=text.trim().replace(/^```(?:json|html|javascript|js)?\s*/i,'').replace(/\s*```$/,'');
 return plain.trim();
}
function json(text){
 const v=decode(text),a=v.indexOf('{'),b=v.lastIndexOf('}');
 if(a<0||b<a)throw Error('Return a valid JSON object.');
 return JSON.parse(v.slice(a,b+1));
}
async function complete(o,{phase,system,prompt,max=1800,images=[],advisory=false}){
 current(o);
 protect(o,prompt);
 const messages=[{role:'system',content:system},{role:'user',content:images.length?
  [{type:'text',text:prompt},...images.map(url=>({type:'image_url',image_url:{url}}))]:prompt}];
 const body={model:o.model,messages,stream:true,max_tokens:max,...qwen4ReasoningParameters('none',0,{model:o.model}),
   temperature:.26,top_p:.9,presence_penalty:0,repeat_penalty:1.01};
 const transport=o.fetchFn||require('./model-port').modelFetch;
 const signal=o.signal?AbortSignal.any([o.signal,AbortSignal.timeout(o.timeoutMs||240000)]):AbortSignal.timeout(o.timeoutMs||240000);
 const res=await transport(o.endpoint.replace(/\/$/,'')+'/chat/completions',{method:'POST',headers:localApiHeaders({'Content-Type':'application/json'}),body:modelJson(body),signal});
 if(!res.ok)throw Error('Local model request failed ('+res.status+').');
 const {message:reply,completeText}=await readCompletionWithStatus(res);
 current(o);
 o.onUsage?.({phase,prompt_tokens:Number(reply.usage?.prompt_tokens)||0,completion_tokens:Number(reply.usage?.completion_tokens)||0});
 try{
  const clean=completeText&&reply.content?.trim()?decode(protect(o,reply.content,'response')):'';
  if(!clean)throw Error('Missing or incomplete contribution. Make the next reply smaller and complete.');
  return protect(o,clean,'response');
 }catch(e){
  if(advisory&&e.code==='PRIVATE_INPUT'&&e.teamSide==='response'&&completeText&&!reply.tool_calls?.length){
   let note;
   try{note=o.publicNote?.(reply.content);}catch{}
   current(o);
   if(note)try{return protect(o,note,'response');}catch{current(o);}
  }
  if(e.code==='PRIVATE_INPUT')try{o.onHeld?.('team',reply.content)}catch{}
  throw e;
 }
}
module.exports={complete,protect,current,decode,json,stopped};
