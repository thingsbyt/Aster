'use strict';
const fs=require('node:fs'),path=require('node:path');
const skill=fs.readFileSync(path.join(__dirname,'skill.md'),'utf8');
const sample=JSON.parse(fs.readFileSync(path.join(__dirname,'example.json'),'utf8'));
const kinds='shop tower house kiosk lamp fountain person tree car prop'.split(' ');
const shapes='box bevel sphere cylinder cone torus wedge lathe'.split(' ');
const buildings=['shop','house','tower'];
function check(ok,msg){if(!ok)throw Error(msg);}
function num(x,a,b,name,int=false){
 check(typeof x==='number'&&Number.isFinite(x)&&x>=a&&x<=b&&(!int||Number.isInteger(x)),name+' must be '+a+' to '+b);return x;
}
function word(x,options,label){check(options.includes(x),'Choose '+label+' from '+options.join(', '));return x;}
function clean(s,n){
 check(typeof s==='string','Use text for names.');
 return s.normalize('NFC').replace(/[^\p{L}\p{N} .,'&!+-]/gu,'').replace(/\s+/g,' ').trim().slice(0,n);
}
function fields(obj,list){
 check(obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).every(k=>list.split(' ').includes(k)),'Invalid fields. Allowed '+list);
}
function color(x){check(typeof x==='string'&&/^#?[0-9a-f]{6}$/i.test(x),'Use six digit RGB colors.');return '#'+x.replace('#','').toLowerCase();}
function vector(x,a,b,label){
 check(Array.isArray(x)&&x.length===3,label+' needs three numbers.');
 return x.map(v=>num(v,a,b,label));
}
function validate(raw,mode='auto'){
 fields(raw,'title mode light seed blocks assets');
 const p={title:clean(raw.title||'Untitled',44)||'Untitled',mode:word(mode==='auto'?raw.mode:mode,['asset','city'],'mode'),
   light:word(raw.light??'dusk',['day','dawn','dusk','night'],'light'),blocks:num(raw.blocks??3,1,6,'blocks',true),seed:num(raw.seed??71,1,999999,'seed',true)};
 const ids=new Set();let budget=180;
 check(Array.isArray(raw.assets)&&raw.assets.length>=1&&raw.assets.length<=16,'Include 1 to 16 assets.');
 p.assets=raw.assets.map(a=>{
  fields(a,'id kind color accent label floors parts');
  check(typeof a.id==='string'&&/^[a-z][a-z0-9-]{0,35}$/.test(a.id)&&!/^(con|prn|aux|nul|lpt\d|com\d)$/.test(a.id)&&!ids.has(a.id),'Use a unique short lower-case ID per asset.');
  ids.add(a.id);
  const kind=word(a.kind,kinds,'kind'),base=color(a.color??'#426675');
  const out={id:a.id,kind,color:base,accent:color(a.accent??'#ffce89'),label:clean(a.label??'',22),floors:num(a.floors??(kind==='tower'?8:kind==='house'?2:3),1,16,'floors',true)};
  const parts=a.parts??[];
  check(Array.isArray(parts)&&parts.length<=48&&(budget-=parts.length)>=0,'Exceeded part count.');
  check(kind!=='prop'||parts.length,'Add geometry to each prop.');
  out.parts=parts.map(o=>{
   fields(o,'at size rot color shape profile surface');
   const x={shape:word(o.shape,shapes,'shape'),at:vector(o.at,-60,60,'at'),size:vector(o.size,.01,40,'size'),color:color(o.color??base),rot:vector(o.rot??[0,0,0],-360,360,'rot'),surface:word(o.surface??'matte',['matte','metal','glass','glow'],'surface')};
   if(x.shape==='lathe'){
    check(Array.isArray(o.profile)&&o.profile.length>=2&&o.profile.length<=16,'Lathe needs a profile.');
    x.profile=o.profile.map(v=>{check(Array.isArray(v)&&v.length===2,'Expected radius and height.');return v.map(n=>num(n,0,1,'profile'));});
    check(x.profile.some(([r])=>r>0)&&x.profile.every((v,i)=>!i||v[1]>=x.profile[i-1][1])&&x.profile.at(-1)[1]>x.profile[0][1],'Lathe needs increasing height and a radius.');
   }
   return x;
  });return out;
 });
 if(p.mode==='city')check(p.assets.some(a=>buildings.includes(a.kind)),'A city needs a shop, tower or house.');
 return p;
}
function parse(content,mode){
 check(typeof content==='string'&&content.length<70000,'Missing or oversized scene response.');
 const text=content.replace(/<think>[\s\S]*?<\/think>/gi,'').trim();
 let raw;try{raw=JSON.parse(text.replace(/^\x60{3}(?:json)?\s*/i,'').replace(/\s*\x60{3}$/,''));}catch{throw Error('Return one complete JSON object without notes or fences.');}
 return validate(raw,mode);
}
function request(brief,mode,prior){
 return [{role:'system',content:skill},{role:'user',content:(prior?'Previous specification\n'+JSON.stringify(prior)+'\n':'')+'Mode '+mode+'. Design brief\n'+brief}];
}
function intent(input){
 const s=input.trim();
 if(/^\/blender(?:\s|$)/i.test(s))return s.replace(/^\/blender\s*/i,'')||null;
 if(s.length>3600||/\b(?:do not|don't|without|never|instead|no blender|tutorial|install|explain|debug|how to|how (?:do|can)|compare|why|what is|script|existing|research|gameplay|game|movie|video|animation)\b/i.test(s))return null;
 return /^(?:(?:can|could|would) you\s+|please\s+|i want you to\s+)*(?:make|model|build|design|create|generate|sculpt|render)\b/i.test(s)&&/\bblender\b/i.test(s)?s:null;
}
module.exports={validate,parse,skill,sample,request,intent,buildings};
