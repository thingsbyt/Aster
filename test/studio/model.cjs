'use strict';
module.exports=function createAsk(A,taskSignal,log,image){
  async function wire(system,input,images,max_tokens,signal){
   signal.throwIfAborted();const port=A.port(),route=port?.route;
   if(!route?.endpoint||!route?.model||typeof port.fetch!=='function')throw Error('Connect a local chat model in Aster Models.');
   const base=new URL(route.endpoint);
   if(!['http:','https:'].includes(base.protocol)||!['localhost','127.0.0.1','[::1]'].includes(base.hostname)||base.username||base.password||base.search||base.hash)throw Error('Blender requires a loopback model.');
   if(A.busy())throw Error('Aster is handling another task.');
   const url=base.href.replace(/\/+$/,'').replace(/\/chat\/completions$/,'')+'/chat/completions';
   const content=images.length?[{type:'text',text:input},...images.map(url=>({type:'image_url',image_url:{url}}))]:input;
   const body={model:route.model,messages:[{role:'system',content:system},{role:'user',content}],max_tokens,temperature:.35,stream:false};
   if(route.dialect==='qwen4'||/qwen[-_ ]?4/i.test(route.model)){
    body.reasoning_effort='none';
    body.chat_template_kwargs={enable_thinking:false};
   }
   const response=await port.fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(360000)]),headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
   if(!response.ok)throw Error('Model HTTP '+response.status+(images.length?' on a vision request. Check vision on the server.':''));
   const data=await response.json(),choice=data.choices?.[0],reply=choice?.message?.content;
   if(data.usage)log('Model',String(route.model)+' / '+data.usage.completion_tokens+' tokens / '+choice?.finish_reason);
  if(choice?.finish_reason==='length'){
   const error=Error('The model reached its output limit before finishing the reply.');
   error.code='ASTER_OUTPUT_LIMIT';throw error;
  }
   if(typeof reply!=='string')throw Error('Expected a chat completion.');
   return A.scrub(reply);
  }
  let calibrated=false;
  async function ask(system,input,images,max_tokens,signal=taskSignal){
   if(images.length&&!calibrated){
    log('Vision','Checking whether the model can see image input');
    const {randomInt}=require('node:crypto');
    const palette={red:[25,24,238],green:[20,190,14],blue:[246,59,19],yellow:[5,237,249]};
    for(let attempt=0;attempt<2;attempt++){
     const names=Object.keys(palette);
     for(let i=3;i>0;i--){const j=randomInt(i+1);[names[i],names[j]]=[names[j],names[i]];}
     const buf=Buffer.alloc(400*180*4);
     for(let k=0;k<400*180;k++){const c=palette[names[Math.floor(k%400/100)]];buf[4*k]=c[0];buf[4*k+1]=c[1];buf[4*k+2]=c[2];buf[4*k+3]=255;}
     const pic=await image(buf);
     const out=await wire('Read the four vertical color stripes from left to right. Output ONLY the four English color names separated by spaces. Palette: blue red green yellow.','What is the order?',[pic],480,signal);
     const reply=out.replace(/<think>[\s\S]*?<\/think>/gi,'').toLowerCase().match(/\b(red|green|blue|yellow)\b/g);
     if(reply?.join(' ')===names.join(' ')){calibrated=true;break;}
    }
    if(!calibrated)throw Error('Vision calibration failed twice. Check the active model and vision projector. No visual pass awarded.');
    log('Vision','Color order check passed');
   }
   return wire(system,input,images,max_tokens,signal);
  }
  return ask;
};
