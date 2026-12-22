'use strict';
const {trial,check,units}=require('../arena-rehearsal');
(async()=>{
 const endpoint='http://127.0.0.1:8081/v1',signal=AbortSignal.timeout(120000);
 const model=(await (await fetch(endpoint+'/models',{signal,redirect:'error'})).json()).data[0].id;
 const port={route:{model,endpoint,dialect:'qwen4',pref:{}},fetch:(url,init)=>fetch(url,{...init,redirect:'error'})};
 console.log('Eligible units',units.join(', '));
 const r=await trial({port,signal});
 if(!check(r))throw Error('Failed independent replay');
 console.log(JSON.stringify(r));
})().catch(e=>{console.error(e);process.exitCode=1;});
