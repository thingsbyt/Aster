'use strict';
// The rest of Unit speaks Chat Completions. Only this adapter understands
// Ollama message history, tool_name, images and newline-framed JSON.
const {randomUUID}=require('node:crypto');
const {localEndpoint}=require('./policy');
const limit=8*1024*1024;
const localId=id=>typeof id==='string'&&id.trim()&&id.length<=512&&!/[\x00-\x1f\x7f]/.test(id)&&!/(?:-cloud|:cloud)$/i.test(id);
function endpoint(raw){
 const url=new URL(localEndpoint(raw));
 url.pathname=url.pathname.replace(/\/(?:api|v1)\/?$/,'').replace(/\/$/,'')+'/api';
 return url.href;
}
async function json(url,request,opt={}){
 const r=await request(url,{...opt,redirect:'error',signal:AbortSignal.timeout(2700)});
 if(!r.ok)throw Error('Ollama discovery failed. Check the local server port.');
 return r.json();
}
async function catalog(address,request){
 const base=endpoint(address),data=await json(base+'/tags',request);
 const models=[],seen=new Set();
 for(const item of Array.isArray(data?.models)?data.models:[]){
   const id=item?.model||item?.name;
   if(!localId(id)||seen.has(id)||item.remote_host||item.remote_model)continue;
   const revision=String(item.digest||'').replace(/^sha256:/,'');
   seen.add(id);models.push({id,name:id,context:0,output:0,revision:/^[a-f0-9]{64}$/i.test(revision)?revision:''});
   if(models.length===256)break;
 }
 if(!models.length)throw Error('No local models found at the Ollama endpoint.');
 return {endpoint:base,models,dialect:'ollama'};
}
async function inspect(pref,request,discovery){
 const base=endpoint(pref.endpoint);
 if(pref.id&&!localId(pref.id))throw Error('Choose a local Ollama model.');
 const {models}=pref.manual?{models:[{id:pref.id,name:pref.id}]}:discovery||await catalog(base,request);
 const pick=pref.id?models.find(m=>m.id===pref.id):models[0];
 if(!pick)throw Error('Saved model unavailable. Choose another model on this port.');
 const [ps,show]=await Promise.all([
   json(base+'/ps',request).catch(()=>null),
   json(base+'/show',request,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({model:pick.id})}).catch(()=>null)
 ]);
 if(show?.remote_host||show?.remote_model)throw Error('Choose a locally served model.');
 const running=Array.isArray(ps?.models)?ps.models.find(m=>(m.model||m.name)===pick.id):null;
 const reported=Number(running?.context_length);
 const valid=Number.isSafeInteger(reported)&&reported>=1024&&reported<=4194304;
 const context=Math.min(pref.context||Infinity,valid?reported:pref.context||4096);
 const advertised=Array.isArray(show?.capabilities)?['completion','tools','vision','thinking'].filter(s=>show.capabilities.includes(s)):[];
 return {endpoint:base,model:pick.id,displayModel:pick.id,revision:pick.revision||'',models,
   pref:{...pref,endpoint:base,id:pick.id,dialect:'ollama'},dialect:'ollama',provider:'Ollama',manual:pref.manual,
   slots:null,context,outputLimit:context,contextSource:pref.context?'manual ceiling':valid?'reported':'estimated',advertised};
}
function objectArgs(x){
 let obj=x;
 if(typeof x==='string')try{obj=JSON.parse(x);}catch{throw Error('Invalid structured tool arguments.');}
 if(!obj||typeof obj!=='object'||Array.isArray(obj))throw Error('Invalid structured tool arguments.');
 return obj;
}
function encode(input){
 const links=new Map();
 const messages=input.messages.map(m=>{
   const o={role:m.role,content:''};
   if(Array.isArray(m.content)){
     const words=[];
     for(const part of m.content){
       if(part.type==='text')words.push(String(part.text??''));
       else if(part.type==='image_url'){
         const match=/^data:image\/(?:png|jpg|jpeg|webp);base64,([a-zA-Z0-9+/]+=*)$/.exec(part.image_url?.url||'');
         if(!match)throw Error('Native Ollama accepts embedded local images only.');
         (o.images??=[]).push(match[1]);
       }else throw Error('Unsupported content type for this model connection.');
     }
     o.content=words.join('\n');
   }else o.content=String(m.content??'');
   if(m.tool_calls?.length)o.tool_calls=m.tool_calls.map(c=>{
     links.set(c.id,c.function.name);return {function:{name:c.function.name,arguments:objectArgs(c.function.arguments)}};
   });
   if(m.role==='tool'){
     o.tool_name=links.get(m.tool_call_id)||m.name;
     if(!o.tool_name)throw Error('A tool result has lost its original call. Start a fresh chat.');
   }
   return o;
 });
 const body={model:input.model,messages,stream:input.stream===true};
 const opts={};
 if(input.max_tokens>0)opts.num_predict=input.max_tokens;
 for(const k of ['temperature','top_p','stop'])if(input[k]!=null)opts[k]=input[k];
 if(Object.keys(opts).length)body.options=opts;
 if(input.tool_choice!=='none'&&input.tools?.length){
   body.tools=input.tools.filter(t=>t.type==='function'&&(typeof input.tool_choice!=='object'||input.tool_choice?.function?.name===t.function?.name));
   if(!body.tools.length)throw Error('Requested tool is unavailable.');
 }
 return body;
}
function convert(data,state){
 if(data?.error||(!data?.message&&data?.done!==true))throw Error('Ollama returned an invalid chat reply.');
 const m=data.message||{},delta={role:'assistant',content:typeof m.content==='string'?m.content:''};
 if(typeof m.thinking==='string')delta.reasoning_content=m.thinking;
 if(m.tool_calls?.length){
   if(!Array.isArray(m.tool_calls))throw Error('Invalid model tool response.');
   delta.tool_calls=m.tool_calls.map(t=>{
     if(!t?.function?.name||typeof t.function.name!=='string')throw Error('Invalid model tool name.');
     return {id:'call_'+randomUUID(),index:state.calls++,type:'function',
       function:{name:t.function.name,arguments:JSON.stringify(objectArgs(t.function.arguments))}};
   });
 }
 state.done=data.done===true;
 const finish=state.done?(data.done_reason==='length'?'length':state.calls?'tool_calls':'stop'):null;
 const item={choices:[{index:0,delta,finish_reason:finish}]};
 if(state.done&&Number.isSafeInteger(data.eval_count)&&Number.isSafeInteger(data.prompt_eval_count)){
   const a=data.prompt_eval_count,b=data.eval_count;item.usage={prompt_tokens:a,completion_tokens:b,total_tokens:a+b};
 }
 return item;
}
async function normalize(res,stream){
 if(!res.ok)return res;
 const state={done:false,calls:0};
 if(!stream){
   const item=convert(await res.json(),state);
   if(!state.done)throw Error('Incomplete Ollama reply.');
   const choice=item.choices[0];choice.message=choice.delta;delete choice.delta;
   return Response.json(item);
 }
 if(!res.body)throw Error('Empty Ollama stream.');
 const decoder=new TextDecoder(),encoder=new TextEncoder();let buffer='';
 function line(row,controller){
   if(!row.trim())return;
   if(state.done||row.length>limit)throw Error('Invalid Ollama stream framing.');
   let packet;try{packet=JSON.parse(row);}catch{throw Error('Invalid Ollama response data.');}
   const item=convert(packet,state);controller.enqueue(encoder.encode('data: '+JSON.stringify(item)+'\n\n'));
 }
 const body=res.body.pipeThrough(new TransformStream({
   transform(chunk,c){
     buffer+=decoder.decode(chunk,{stream:true});let n;
     while((n=buffer.indexOf('\n'))!==-1){line(buffer.slice(0,n),c);buffer=buffer.slice(n+1);}
     if(buffer.length>limit)throw Error('Ollama response line too large.');
   },
   flush(c){
     line(buffer+decoder.decode(),c);
     if(!state.done)throw Error('Incomplete Ollama stream. No tool call was accepted.');
     c.enqueue(encoder.encode('data: [DONE]\n\n'));
   }
 }));
 return new Response(body,{headers:{'content-type':'text/event-stream'}});
}
module.exports={endpoint,catalog,inspect,encode,normalize};
