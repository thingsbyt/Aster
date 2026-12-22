'use strict';
// One immutable selection per Unit task. Never set a server-wide scale.
const path=require('node:path');
const fs=require('node:fs/promises');
const {AsyncLocalStorage}=require('node:async_hooks');
const {createHash}=require('node:crypto');
const {localApiHeaders}=require('../qwen4-api');
const {atomic}=require('../aster-shield');
const scope=new AsyncLocalStorage();
const hash=s=>createHash('sha256').update(s).digest('hex');
const key=r=>hash(JSON.stringify([r.endpoint,r.model]));
const SKILLS=['language','decision','code','research','creative','always'];
const PINNED=[
  {skill:'language',name:'qwen4-35b-a3b-multilingual-fix.gguf',scale:1},
  {skill:'decision',name:'Elia-Qwen4-35B-A3B-Decision-LoRA-f16.gguf',scale:0.6}
];
function skillOf(input){
  const t=String(input||'');
  if(/\b(?:translate|translation|multilingual|türkçe|çevir|turkce|cevir)\b|(?:in|into|reply in|write in)\s+(?:turkish|spanish|portuguese|italian|french|german|korean|japanese|arabic|chinese|russian|dutch)\b/i.test(t))return 'language';
  if(/\b(?:decide|which (?:one|would|should)|recommend|choose between|pick one|trade-?offs?)\b/i.test(t))return 'decision';
  if(/\b(?:html|webgl|animation|three\.js|game|canvas|poster|visualize)\b/i.test(t))return 'creative';
  if(/\b(?:code|debug|python|javascript|typescript|pytest|refactor|algorithm)\b/i.test(t))return 'code';
  if(/\b(?:research|look up|compare|find sources|search|verify|article|paper|browse)\b/i.test(t))return 'research';
  return 'base';
}
function normalize(rows){
  if(!Array.isArray(rows)||!rows.length||rows.length>128)throw Error('No loaded LoRA slots were reported. Use a server with GET /lora-adapters.');
  const seen=new Set();
  return rows.map(row=>{
    if(!Number.isSafeInteger(row?.id)||row.id<0||seen.has(row.id)||!Number.isFinite(row.scale)||
      typeof row.path!=='string'||!row.path||row.path.length>4096||/[\x00-\x1f]/.test(row.path))throw Error('Unrecognized LoRA catalog.');
    seen.add(row.id);
    const name=path.win32.basename(row.path);
    if(!name||name.length>240)throw Error('Invalid adapter name.');
    return {id:row.id,name,uid:hash(row.path),scale:row.scale};
  });
}
async function catalog(route,request=fetch){
  if(!route)throw Error('Connect a local model first.');
  const origin=new URL(route.endpoint).origin;
  let response;
  try{response=await request(origin+'/lora-adapters',{method:'GET',headers:localApiHeaders(),redirect:'error',signal:AbortSignal.timeout(3500)});}
  catch{throw Error('The selected server did not respond to adapter discovery.');}
  if(!response.ok)throw Error('This server does not expose a LoRA catalog (HTTP '+response.status+').');
  if(Number(response.headers.get('content-length'))>262144)throw Error('Oversized LoRA catalog.');
  let bytes=0;const chunks=[];
  for await(const buf of response.body){bytes+=buf.length;if(bytes>262144)throw Error('Oversized LoRA catalog.');chunks.push(buf);}
  let data;
  try{data=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw Error('Expected a llama.cpp adapter catalog.');}
  return normalize(data);
}
function preset(rows){
  return PINNED.flatMap(p=>{const item=rows.find(r=>r.name.toLowerCase()===p.name.toLowerCase());return item?[{skill:p.skill,uid:item.uid,scale:p.scale}]:[];});
}
function validate(config){
  if(!Array.isArray(config)||config.length>SKILLS.length)throw Error('Invalid skill map.');
  const seen=new Set();
  return config.map(({skill,uid,scale})=>{
    if(!SKILLS.includes(skill)||seen.has(skill)||!/^[a-f0-9]{64}$/.test(uid)||typeof uid!=='string'||
      !Number.isFinite(scale)||scale<=0||scale>2)throw Error('Use a unique skill and a scale above 0 and up to 2.');
    seen.add(skill);return {skill,uid,scale};
  });
}
function match(rows,binding){
  const hits=rows.filter(row=>row.uid===binding.uid);
  if(hits.length!==1)throw Error('Adapter changed or missing. Rescan or turn off skill routing.');
  return hits[0];
}
class AdapterRack{
  constructor(request=fetch){this.request=request;this.maps=Object.create(null);this.saving=false;}
  async load(folder){
    this.file=path.join(folder,'adapter-routes.json');
    try{
      const obj=JSON.parse(await fs.readFile(this.file,'utf8'));
      for(const [k,v] of Object.entries(obj))if(/^[a-f0-9]{64}$/.test(k))this.maps[k]=validate(v);
    }catch(e){if(e.code!=='ENOENT')this.warning='Could not read some saved skill routes.';}
    return this;
  }
  get(route){return route?structuredClone(this.maps[key(route)]||[]):[];}
  async scan(route){const rows=await catalog(route,this.request);return {key:key(route),rows,preset:preset(rows),map:this.get(route)};}
  async save(route,profile,bindings){
    if(!route||profile!==key(route))throw Error('Connection changed. Scan this model again.');
    if(this.saving)throw Error('Already updating skill routes.');
    this.saving=true;
    try{
      const map=validate(bindings);
      if(map.length){
        const rows=await catalog(route,this.request);
        // A server that ignores request extensions must default to the base model.
        neutral(rows);
        for(const b of map)match(rows,b);
      }
      const next={...this.maps,[key(route)]:map};
      if(this.file)await atomic(this.file,JSON.stringify(next));
      this.maps=next;return this.get(route);
    }finally{this.saving=false;}
  }
  pick(route,input){
    const map=this.get(route);
    if(!map.length)return null;
    const skill=skillOf(input),binding=map.find(x=>x.skill===skill)||map.find(x=>x.skill==='always');
    return Object.freeze({profile:key(route),skill:binding?.skill||'base',uid:binding?.uid||'',scale:binding?.scale||0});
  }
  run(choice,fn){return scope.run(choice,fn);}
  status(route){return {key:route?key(route):null,map:this.get(route),warning:this.warning};}
}
function neutral(rows){
  if(rows.some(r=>r.scale!==0))throw Error('Server defaults are active. Start a separate llama.cpp server with --lora-init-without-apply for isolated tasks.');
}
async function decorate(body,route,request,choice=scope.getStore()){
  if(!choice)return body;
  if(key(route)!==choice.profile)throw Error('Model changed during this task.');
  const rows=await catalog(route,request);neutral(rows);
  const selected=choice.uid?match(rows,choice):null;
  body.lora=rows.map(r=>({id:r.id,scale:r===selected?choice.scale:0}));
  return body;
}
const rack=new AdapterRack();
module.exports={AdapterRack,rack,skillOf,normalize,catalog,preset,decorate,validate,SKILLS,PINNED};
