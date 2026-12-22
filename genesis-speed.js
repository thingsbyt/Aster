'use strict';
// Samples are delivered once. Old request IDs must not become new cache hits.
function sampler(fetchSample,{clock=Date.now,wait=65,interval=350,negative=8000}={}){
 let pending=null,after=-Infinity,ready=null,age=0;
 return async function(){
  if(ready){const v=ready;ready=null;if(clock()-age<1500)return v;}
  if(pending)return null;
  if(!pending&&clock()<after)return null;
  if(!pending)pending=Promise.resolve().then(fetchSample).catch(()=>null).then(x=>{
    ready=x;age=clock();after=age+(x?interval:negative);pending=null;
  });
  let timer;
  try{await Promise.race([pending,new Promise(r=>{timer=setTimeout(r,wait);})]);}
  finally{clearTimeout(timer);}
  const v=ready;ready=null;return v;
 };
}
// Keep model output unchanged. Coalesce adjacent chunks only, flush at every
// event boundary, and never delay the first token of a new stream.
function streamEvents(send,{delay=33,limit=512}={}){
 let name='',buffer='',timer=null;
 function flush(){clearTimeout(timer);timer=null;if(buffer){const text=buffer;buffer='';send(name,text);}}
 function dispatch(key,value){
   if(!['response-stream','thinking'].includes(key)||typeof value!=='string'){
     flush();name='';send(key,value);return;
   }
   if(key!==name){flush();name=key;send(key,value);return;}
   buffer+=value;
   if(buffer.length>=limit)flush();
   else if(!timer)timer=setTimeout(flush,delay);
 }
 dispatch.flush=flush;return dispatch;
}
function arithmetic(s){
 // Only an entire self-contained scalar expression with a clear operator.
 const m=/^(?:calculate|compute|what is|what's)\s+([\d+\-*/(). \t]+?)[?!.]*$/i.exec(String(s||'').trim());
 return !!m&&m[1].length<=180&&/\d\s*\)?\s*[+*/-]\s*\(?\s*\d/.test(m[1])&&!/\*\*|\/\//.test(m[1]);
}
function lean(tools){
 const calc=tools.find(t=>t.function.name==='sandbox');
 if(!calc?.function.parameters?.properties?.steps)return tools;
 return [{type:'function',function:{name:'sandbox',description:'Calculate arithmetic with the local worksheet. Name the result total and use unit "1".',
  parameters:{type:'object',properties:{action:{type:'string',enum:['calculate']},steps:calc.function.parameters.properties.steps},
  required:['action','steps'],additionalProperties:false}}},...tools.filter(t=>t.function.name==='ask_user')];
}
function pressure({window,promptTokens},metrics){
 const ctx=promptTokens/Math.max(1,window);
 const queued=Number(metrics?.queued??metrics?.work?.queued??0);
 const ratio=Number(metrics?.gpuUsed)/Number(metrics?.gpuTotal);
 return queued>0?'queue':ctx>=.72?'context':Number.isFinite(ratio)&&ratio>.96?'vram':'normal';
}
function schedule({load,mechanical,explicit,blocked,budget,effort}){
 // Keep high effort available for planning, code and retries. Never raise a cap.
 if(explicit||blocked||!mechanical||load==='normal'||!['medium','high','xhigh'].includes(effort))return null;
 return Math.min(budget>0?budget:2048,load==='queue'?1024:2048);
}
function stopwatch(clock=()=>performance.now()){
 const started=clock();let first=null;
 return {
  chunk(value){if(first===null&&value)first=Math.max(0,Math.round(clock()-started));},
  finish(usage){
   const elapsed=Math.max(0,Math.round(clock()-started));
   const output=usage?.completion_tokens;
   return {first,elapsed,output:Number.isInteger(output)&&output>0?output:null};
  }
 };
}
module.exports={stopwatch,sampler,streamEvents,arithmetic,lean,pressure,schedule};

// Separate exact integer evaluator for one unambiguous scalar result. Any
// unsupported notation, rounding or disagreement takes the full review path.
function exactInteger(input,rows,answer){
 if(!arithmetic(input)||!Array.isArray(rows)||rows.length!==1)return false;
 const source=input.trim().replace(/^(?:calculate|compute|what is|what's)\s+/i,'').replace(/[?]$/,'').trim();
 if(!/^[\d +\t*()/\-]+$/.test(source)||/\d\s+\d/.test(source))return false;
 const compact=source.replace(/\s/g,''),row=rows[0];
 if(!Number.isSafeInteger(row?.value)||row.unit!=='1'||String(row.expression).replace(/\s/g,'')!==compact)return false;
 const response=/^(?:result\s*:?\s*)?(-?(?:0|[1-9]\d*))\.?$/i.exec(String(answer).trim());
 if(!response||response[1]!==String(row.value))return false;
 const tokens=compact.match(/\d+|./g);let i=0;
 function term(){
   const x=tokens[i++];
   if(x==='('){const y=sum();if(tokens[i++]!==')')throw Error();return y;}
   if(!/^(0|[1-9]\d*)$/.test(x))throw Error();
   return BigInt(x);
 }
 function product(){
   let v=term();
   while(tokens[i]==='*'||tokens[i]==='/'){
     const op=tokens[i++],w=term();
     if(op==='/'&&(!w||v%w!==0n))throw Error();
     v=op==='*'?v*w:v/w;
   }
   return v;
 }
 function sum(){
   let v=product();
   while(tokens[i]==='+'||tokens[i]==='-'){
     const op=tokens[i++],w=product();v=op==='+'?v+w:v-w;
   }
   return v;
 }
 try{return sum()===BigInt(row.value)&&i===tokens.length;}catch{return false;}
}
module.exports.exactInteger=exactInteger;
