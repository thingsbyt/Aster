'use strict';
// Compare the same seeded journal edits on two builds. No user files or inference.
const path=require('node:path'),os=require('node:os'),fs=require('node:fs/promises');
const {performance}=require('node:perf_hooks'),assert=require('node:assert/strict');
async function measure(root,rounds=10){
 const {ChatStore}=require(path.resolve(root,'chat-store'));
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'aster-speed-'));
 try{
 const data={activeId:'current',chats:Array.from({length:20},(_,i)=>({id:i?'archived'+i:'current',entries:[],history:Array.from({length:i?32:4},(_,j)=>({role:j%2?'assistant':'user',content:'a'.repeat(7800)})),title:'test',updated:new Date(0).toISOString()}))};
 const file=path.join(folder,'fieldwork-chats.json');
 await fs.writeFile(file,JSON.stringify(data));
 const c=await new ChatStore(folder).load();await c.startTask('current','Measure isolated writes');
 const times=[];
 for(let i=0;i<rounds+2;i++){
   const start=performance.now();
   await c.taskAction('current','read_page',true,'Test '+i);
   await c.saveHistory('current',data.chats[0].history);
   if(i>1)times.push(performance.now()-start);
 }
 const loaded=await new ChatStore(folder).load();
 assert.deepEqual((await loaded.get('current')).history,data.chats[0].history);
 assert.equal((await loaded.get('current')).task.actions.length,rounds+2);
 assert.deepEqual(loaded.data.chats.slice(1),data.chats.slice(1));
 return {version:require(path.resolve(root,'package.json')).version,times:times.map(t=>+t.toFixed(2)),bytes:(await fs.stat(file)).size};
 }finally{await fs.rm(folder,{recursive:true,force:true});}
}
(async()=>{
 const roots=process.argv.slice(2);if(!roots.length)roots.push(path.join(__dirname,'..'));
 const runs=new Map();
 for(const root of [...roots,...roots.slice().reverse()]){
  const r=await measure(root);const s=runs.get(root)||{...r,times:[]};s.times.push(...r.times);runs.set(root,s);
 }
 for(const r of runs.values()){
 const t=r.times.slice().sort((a,b)=>a-b);console.log(JSON.stringify({...r,median:(t[9]+t[10])/2,p95:t[18]}));}
})().catch(e=>{console.error(e);process.exitCode=1});
