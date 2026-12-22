'use strict';
// Replay a synthetic desktop lesson without reading the user profile.
const {check,exampleText}=require('../arena-rehearsal');
const {challenge,improves}=require('../arena-transfer');
const stored=require('../test/arena-job-results.json').native;
async function run(){
 const endpoint='http://127.0.0.1:8081/v1',signal=AbortSignal.timeout(120000);
 const model=(await (await fetch(endpoint+'/models',{signal,redirect:'error'})).json()).data[0].id;
 if(!check(stored)||!stored.kept)throw Error('No verified example');
 const port={route:{model,endpoint,pref:{}},fetch:(url,init)=>fetch(url,{...init,redirect:'error'})};
 const results=await challenge(port,exampleText(stored),signal);
 console.log(JSON.stringify({model,eligible:improves(results),base:results.filter(x=>x.base).length,example:results.filter(x=>x.example).length,results}));
}
run().catch(e=>{console.error(e);process.exitCode=1;});
