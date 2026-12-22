'use strict';
// Keep Electron's key store and single-instance lock at their original location.
// Switch only Aster's local records, website partition and workspace on restart.
const fs=require('node:fs'),io=require('node:fs/promises'),path=require('node:path');
const {randomUUID,createHash}=require('node:crypto');
const {isDeepStrictEqual:equal}=require('node:util');
const {atomic}=require('./private-record');
const invalid=()=>new Error('Could not validate the profile. No existing profile was replaced.');
const validId=id=>typeof id==='string'&&(id==='original'||/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id));
function folder(dir){
 const info=fs.lstatSync(dir);
 if(info.isSymbolicLink()||!info.isDirectory())throw invalid();
}
function checkRecord(record){
 if(record?.v!==1||!Array.isArray(record.order)||!record.order.includes('original')||
  record.order.length>1024||new Set(record.order).size!==record.order.length||
  !record.order.every(validId)||!['stable','pending','opening'].includes(record.status))throw invalid();
 if(record.status!=='stable'&&(!validId(record.next)||record.next===record.order[0]||
  record.next!==record.order[1]&&record.order.includes(record.next)))throw invalid();
 return record;
}
function digest(records){
 return createHash('sha256').update(JSON.stringify(records)).digest('hex');
}
function state(home){
 const route=path.join(home,'aster-profiles.json'),pool=path.join(home,'transfers');
 function read(){
  let stat;
  try{stat=fs.lstatSync(route);}catch(e){if(e.code==='ENOENT')return {v:1,status:'stable',order:['original']};throw e;}
  if(!stat.isFile()||stat.isSymbolicLink()||stat.size>65536)throw invalid();
  return checkRecord(JSON.parse(fs.readFileSync(route,'utf8')));
 }
 let record=read(),allocated=null;
 function commit(next){
  if(!equal(record,read()))throw invalid();
  atomic(route,checkRecord(next));
  record=next;
 }
 function resolve(id){
  if(!validId(id))throw invalid();
  if(id==='original')return home;
  const dir=path.join(pool,id);
  folder(pool);folder(dir);
  const flag=path.join(dir,'transfer-ready');
  const st=fs.lstatSync(flag);
  if(!st.isFile()||st.size!==id.length||fs.readFileSync(flag,'utf8')!==id)throw invalid();
  return dir;
 }
 function cancel(){
  if(record.status==='stable')return;
  // If relaunch failed synchronously, discard only our own unopened staging directory.
  const discard=allocated&&record.status==='pending'&&record.next===allocated&&!record.order.includes(allocated);
  commit({v:1,order:record.order,status:'stable'});
  if(discard)try{
   const target=resolve(allocated);
   if(path.dirname(target)===pool&&path.basename(target)===allocated)fs.rmSync(target,{recursive:true,force:true});
  }catch{} // Keep any unexpected data on disk rather than deleting another profile.
  allocated=null;
 }
 function request(id){
  if(record.status!=='stable')throw invalid();
  resolve(id);
  commit({...record,status:'pending',next:id});
 }
 // A crash during the first launch must never keep sending the user to a broken profile.
 let recovered=record.status==='opening';
 if(recovered)cancel();
 if(record.status==='pending'){
  try{resolve(record.next);commit({...record,status:'opening'});}
  catch{cancel();recovered=true;}
 }
 const id=record.status==='opening'?record.next:record.order[0];
 const dir=resolve(id);
 return {
  dir,id,recovered,
  partition:id==='original'?'persist:aster-web':'persist:aster-web-'+id,
  workspace:root=>id==='original'?root:path.join(path.dirname(root),'Imported',id,'Aster Workspace'),
  get canSwitchBack(){return record.order.length>1;},
  get opening(){return record.status==='opening';},
  get switching(){return record.status==='pending';},
  confirm(){
   if(record.status!=='opening')return;
   const order=record.order[1]===id?[...record.order.slice(1),record.order[0]]:[id,...record.order];
   commit({v:1,status:'stable',order});
  },
  cancel,
  back(){if(!record.order[1])throw invalid();request(record.order[1]);},
  async stage(data,storage,check=()=>{}){
   if(record.status!=='stable'||record.order.length>=1024)throw invalid();
   const {writeContent,readContent}=require('./transfer-content');
   const {writeLearning,readLearning}=require('./transfer-learning');
   validate(data);
   const key=randomUUID(),target=path.join(pool,key);
   try{await io.mkdir(pool,{mode:0o700});}catch(e){if(e.code!=='EEXIST')throw e;}
   folder(pool);
   await io.mkdir(target,{mode:0o700});
   try{
    await writeContent(target,storage,data.content);
    await writeLearning(target,data.learning);
    if(!equal(await readContent(target,storage),data.content)||
       !equal(await readLearning(target),data.learning))throw invalid();
    await io.writeFile(path.join(target,'transfer-ready'),key,{mode:0o600,flag:'wx',flush:true});
    await check();
    request(key);
    allocated=key;
   }catch(error){
    // This newly allocated directory cannot be the source or an existing profile.
    folder(pool);
    if(path.dirname(target)===pool&&path.basename(target)===key&&!record.order.includes(key))
     await io.rm(target,{recursive:true,force:true}).catch(()=>{});
    throw error;
   }
  }
 };
}
function validate(data){
 if(!data||data.v!==1||Object.keys(data).sort().join()!=='build,content,created,learning,v'||
  typeof data.build!=='string'||!/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(data.build)||
  !Number.isSafeInteger(data.created)||data.created<1||data.created>8640000000000000)throw invalid();
 require('./transfer-content').validateContent(data.content);
 require('./transfer-learning').validateLearning(data.learning);
 if(!Object.hasOwn(data.learning,'pip-state.json'))throw invalid();
 return data;
}
async function collect(dir,storage,snapshot,options){
 const {readLearning}=require('./transfer-learning');
 const {readContent}=require('./transfer-content');
 // A brand new passport may exist only in memory. Never save into the live profile here.
 const learning=await readLearning(dir);
 if(!Object.hasOwn(learning,'pip-state.json')&&snapshot)learning['pip-state.json']=snapshot;
 const content=await readContent(dir,storage,options);
 return validate({v:1,build:require('./package.json').version,created:Date.now(),content,learning});
}
async function snapshot(dir,storage,habitat,options){
 const seed=habitat?JSON.parse(JSON.stringify(habitat.durableState())):null;
 // A second independent read detects overlapping saves, including background learning.
 for(let attempt=0;attempt<2;attempt++){
  const data=await collect(dir,storage,seed,options);
  const mark=digest([data.content,data.learning]);
  const verify=await collect(dir,storage,seed,options);
  if(mark===digest([verify.content,verify.learning]))return data;
 }
 throw Error('Profile is changing. Wait for learning to finish and try again.');
}
module.exports={state,validate,snapshot};
