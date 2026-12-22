'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {spawn}=require('node:child_process');
const {encoderPython,nativeFile}=require('./desktop-platform');
const width=384;
function installation(){
 const base=path.join(os.homedir(),'.cache','huggingface','hub','models--sentence-transformers--all-MiniLM-L6-v2','snapshots');
 try{
  const candidates=fs.readdirSync(base).filter(id=>/^[0-9a-f]{40}$/.test(id)).sort();
  const dir=candidates.map(id=>path.join(base,id)).find(p=>['config.json','tokenizer.json','model.safetensors'].every(n=>fs.statSync(path.join(p,n),{throwIfNoEntry:false})?.isFile()));
  const python=dir&&encoderPython(os.homedir());
  return python&&dir?{python,dir}:null;
 }catch{return null;}
}
class LocalEncoder{
 constructor(info=installation()){this.info=info;this.cache=new Map();this.tail=Promise.resolve();this.generation=0;}
 status(){return !this.info?'No local encoder':this.retry>Date.now()?'Encoder unavailable':this.ready?'MiniLM ready':'MiniLM installed';}
 reset(){this.generation++;this.cache.clear();this.stop();}
 stop(){clearTimeout(this.idle);this.ready=false;const c=this.child;this.child=null;if(c){this.pending?.(Error('Encoder closed'));c.kill();}}
 open(){
  if(this.child)return this.child;
  const {python,dir}=this.info;
  const script=nativeFile(__dirname,'scripts','local-encoder.py');
  const c=this.child=spawn(python,['-I','-B',script,dir],{
   cwd:path.dirname(script),windowsHide:true,stdio:['pipe','pipe','ignore'],
   env:{...Object.fromEntries(['SystemRoot','WINDIR','PATH','TEMP','TMP','HOME','USERPROFILE','LOCALAPPDATA'].filter(k=>process.env[k]).map(k=>[k,process.env[k]])),CUDA_VISIBLE_DEVICES:'',TOKENIZERS_PARALLELISM:'false',HF_HUB_OFFLINE:'1',HF_HUB_DISABLE_TELEMETRY:'1'}
  });
  let input='';
  const fail=()=>{if(c===this.child)this.stop();};
  c.on('error',fail);c.on('exit',fail);c.stdin.on('error',fail);
  c.stdout.on('data',buf=>{
   if(c!==this.child)return;
   input+=buf.toString('ascii');
   if(input.length>150000)return fail();
   if(input.includes('\n')){const data=Buffer.from(input.trim(),'base64');input='';this.pending?.(null,data);}
  });
  return c;
 }
 batch(rows,signal){
  return new Promise((resolve,reject)=>{
   if(signal?.aborted)return reject(Error('Stopped.'));
   const c=this.open();clearTimeout(this.idle);
   const abort=()=>this.stop(),timer=setTimeout(abort,18000);
   signal?.addEventListener('abort',abort,{once:true});
   this.pending=(err,data)=>{
    this.pending=null;clearTimeout(timer);signal?.removeEventListener('abort',abort);
    if(err||data.length!==rows.length*width*4)return reject(err||Error('Invalid vector size.'));
    const out=new Float32Array(data.buffer.slice(data.byteOffset,data.byteOffset+data.length));
    if(!out.every(Number.isFinite))return reject(Error('Invalid vector.'));
    this.ready=true;this.idle=setTimeout(()=>this.stop(),120000);this.idle.unref?.();
    resolve(rows.map((_,i)=>out.slice(i*width,(i+1)*width)));
   };
   c.stdin.write(JSON.stringify(rows)+'\n');
  });
 }
 encode(strings,signal){
  const generation=this.generation;
  const job=this.tail.then(async()=>{
   if(!this.info||this.retry>Date.now()||generation!==this.generation||signal?.aborted)return null;
   const keys=strings.map(s=>crypto.createHash('sha256').update(s).digest('hex'));
   const out=keys.map(k=>this.cache.get(k)),missing=keys.map((_,i)=>i).filter(i=>!out[i]);
   try{
    for(let n=0;n<missing.length;n+=48){
     if(generation!==this.generation||signal?.aborted)return null;
     const ids=missing.slice(n,n+48),vecs=await this.batch(ids.map(i=>strings[i].slice(0,1900)),signal);
     if(generation!==this.generation)return null;
     ids.forEach((i,j)=>{out[i]=vecs[j];this.cache.set(keys[i],vecs[j]);});
     while(this.cache.size>5000)this.cache.delete(this.cache.keys().next().value);
    }
    return out;
   }catch{this.stop();if(!signal?.aborted&&generation===this.generation)this.retry=Date.now()+60000;return null;}
  });
  this.tail=job.catch(()=>{});return job;
 }
}
module.exports={LocalEncoder,installation};
