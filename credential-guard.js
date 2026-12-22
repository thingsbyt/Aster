'use strict';
const {classify,GROUPS,credentialLabel}=require('./credential-context');
const fs=require('node:fs'),crypto=require('node:crypto');
const {atomic}=require('./private-record');
const {detectsDisclosure,privateField}=require('./personal-disclosure');
const weights=require('./credential-weights.json');
const {FLAGS}=require('./credential-context');
if(weights.length!==FLAGS.length+1||!weights.every(Number.isFinite))throw Error('Unable to load private checks.');
Object.freeze(weights);

// Markdown transport around a complete object or array is presentation.
// Use field boundaries exactly as for bare JSON. Only a lossless parse may
// replace the contextual scan of the original document. Duplicate keys,
// partial records, trailers and other fence languages stay on the raw path.
function fencedRecord(s){
 if(typeof s!=='string'||s.length>512000||!/^\s*```(?:json)?[ \t]*\r?\n/i.test(s))return;
 const body=s.trim().split(/\r?\n/);
 if(body.length<3||body.pop().trim()!=='```')return;
 const raw=body.slice(1).join('\n').trim();
 if(!/^[\[{]/.test(raw))return;
 let value;
 try{value=JSON.parse(raw);}catch{return;}
 const compact=raw.replace(/"(?:[^"\\]|\\.)*"|\s+/g,v=>v[0]==='"'?v:'');
 return {value,lossless:JSON.stringify(value)===compact};
}

// The only state derived from examples is one bounded vote per policy group.
// No payload words, suffixes, hashes, embeddings, addresses, or value lengths.
function createGuard({file,codec,clock=Date.now}={}){
 let votes=GROUPS.map(()=>0),locked=false;
 const tickets=new Map(),pending=new Map();
 try{
  if(file&&fs.existsSync(file)){
   const st=fs.lstatSync(file);
   if(!st.isFile()||st.size>65536||!codec)throw Error();
   const row=codec.decode(fs.readFileSync(file,'utf8'));
   if(!Array.isArray(row)||row.length!==GROUPS.length||!row.every(n=>Number.isInteger(n)&&n>=0&&n<=3))throw Error();
   votes=row;
  }
 }catch{locked=true;}
 function status(){return {active:votes.filter(Boolean).length,locked,persistent:!!(file&&codec)&&!locked};}
 function save(next){
  if(locked)return false;
  if(file){
   try{
    const plain=JSON.stringify(next),wire=codec.encode(plain);
    if(JSON.stringify(codec.decode(wire))!==plain)throw Error();
    atomic(file,JSON.parse(wire));
   }catch{return false;}
  }
  votes=next;return true;
 }
 function clean(cache,max){
  for(const [key,r] of cache)if(r.until<=clock())cache.delete(key);
  while(cache.size>=max)cache.delete(cache.keys().next().value);
 }
 function ticket(group){
  if(locked||!GROUPS.includes(group))return;
  clean(tickets,24);
  const key=crypto.randomBytes(18).toString('hex');
  tickets.set(key,{index:GROUPS.indexOf(group),until:clock()+120000});
  return key;
 }
 function vote(id,choice){
  const t=tickets.get(id);tickets.delete(id);
  if(!t||clock()>=t.until||typeof choice!=='boolean')return {ok:false};
  const next=votes.slice(),i=t.index;
  next[i]=Math.max(0,Math.min(3,next[i]+(choice?1:-1)));
  const changed=next[i]!==votes[i];
  if(changed&&!save(next))return {ok:false};
  return {ok:true,changed,active:!!votes[i],...{persistent:status().persistent}};
 }
 function reset(){
  tickets.clear();
  return {ok:save(GROUPS.map(()=>0)),...status()};
 }
 function inspect(s,chat,arm=false,requireEvidence=false){
  if(locked)throw Error('Privacy settings unavailable.');
  if(typeof s==='string'&&detectsDisclosure(s))return {blocked:true,kind:'personal'};
  const result=classify(s,votes,weights,requireEvidence);
  if(chat){
   const expires=pending.get(chat)?.until||0;
   if(result.pending&&arm){clean(pending,32);pending.set(chat,{until:clock()+90000});}
   if(!result.blocked&&expires>clock()&&s.trim()&&s.length<=256&&s.trim().split(/\s+/u).length<=8){
    return {blocked:true,group:'continuation',kind:'continuation'};
   }
  }
  return result;
 }
 // Decode nested JSON independently to catch escaped text without joining
 // unrelated messages. Explicit field/value pairs are inspected as a unit.
 function checkTree(value){
  const inspectRecord=s=>inspect(s,null,false,true);
  if(locked)throw Error('Privacy settings unavailable.');
  const stack=[[value,0]];let nodes=0,budget=32*1024*1024;
  while(stack.length){
   if(++nodes>250000)throw Error('Privacy check limit.');
   const [val,depth,fenced]=stack.pop();
   if(typeof val==='string'){
    // A tool observation often consists of a JSON document followed by
    // status text. Inspect each part including the trailer. Parsing the JSON
    // separately also exposes escaped characters before classification.
    const split=val.indexOf('\n\n[unit-meter]');
    if(split>0&&/^\s*[\[{]/.test(val)){
     let head;
     try{head=JSON.parse(val.slice(0,split));}catch{}
     if(head&&typeof head==='object'){
      if(depth>8||(budget-=split)<0)throw Error('Privacy check limit.');
      stack.push([head,depth+1],[val.slice(split+2),depth]);
      continue;
     }
    }
    if((budget-=val.length)<0)throw Error('Privacy check limit.');
    const record=fencedRecord(val);
    if(record){
     if(depth>8)throw Error('Nested privacy check limit.');
     stack.push([record.value,depth+1,true]);
     if(record.lossless)continue;
    }
    if(/^\s*[\[{" ]/.test(val)&&val.trim()){
     let decoded;
     try{decoded=JSON.parse(val);}catch{}
     if(decoded!=null){
      if(depth>8)throw Error('Nested privacy check limit.');
      stack.push([decoded,depth+1]);continue;
     }
    }
    // Team briefs, reports and tool replies can contain complete JSON
    // records between prose sections. Classify each field as it would be
    // classified on its own. A measurement and a word in the next field
    // must not become an invented credential. Require a lossless round trip:
    // never discard duplicate keys, text around a record or malformed input.
    // The vault and fixed signatures have already checked the original wire.
    if(depth<8&&val.length<=512000&&/\n[\[{]/.test(val)){
     const records=[],rest=[];
     let start=0;
     for(const hit of val.matchAll(/^[\[{][^\r\n]*[\]}]$/gm)){
      if(records.length>=128)throw Error('Privacy check limit.');
      let record;
      try{record=JSON.parse(hit[0]);}catch{continue}
      if(JSON.stringify(record)!==hit[0])continue;
      rest.push(val.slice(start,hit.index));
      start=hit.index+hit[0].length;
      records.push(record);
     }
     if(records.length){
      const prose=inspectRecord(rest.join('\n')+'\n'+val.slice(start));
      if(prose.blocked)return prose;
      for(const record of records)stack.push([record,depth+1]);
      continue;
     }
    }
    const r=inspectRecord(val);
    if(r.blocked)return r;
   }else if(val&&typeof val==='object'){
    // Adjacent text blocks in one user message form one utterance.
    // Never mix distinct turns or pull image URLs into text.
    if(val.role==='user'&&Array.isArray(val.content)&&val.content.length>1){
     const parts=val.content.filter(p=>(p?.type==='text'||p?.type==='input_text')&&typeof p.text==='string');
     if(parts.length>1){
      const size=parts.reduce((n,p)=>n+p.text.length,0);
      if(size>budget)throw Error('Privacy check limit.');
      stack.push([parts.map(p=>p.text).join(''),depth]);
     }
    }
    for(const [key,v] of Object.entries(val)){
     if(!Array.isArray(val)){
      if(privateField(key,v))return {blocked:true,kind:'personal'};
      if(/^(?:password|pass|pw|pwd|passcode|pin|otp|cvv|auth[-_ ]?token|session[-_ ]?token|(?:api|private)[-_ ]?key|(?:login|verification|security)[-_ ]?code|secret|access[-_ ]?token|client[-_ ]?secret|recovery[-_ ]?phrase)$/i.test(key)&&
        (typeof v==='string'&&v.trim()||typeof v==='number'))return {blocked:true,kind:'context',group:'direct'};
      // Preserve direct label/value relationships from the original fence.
      // A cue can bind its own value, never a sibling field's text.
      if(fenced&&(typeof v==='string'||typeof v==='number')&&credentialLabel(key)){
       const pair=inspect(JSON.stringify({[key]:v}));
       if(pair.blocked)return pair;
      }
      if(/\s/.test(key))stack.push([key,depth]);
     }
     // Keep the original label on a string timestamp. A 13-digit epoch
     // can pass the card checksum by chance after its label is detached.
     const epoch=!Array.isArray(val)&&/^(?:timestamp|epoch)$/i.test(key)&&typeof v==='string'&&/^[12]\d{12}$/.test(v);
     stack.push([epoch?key+'='+v:v,depth,fenced]);
    }
   }
  }
  return {blocked:false};
 }
 return Object.freeze({status,ticket,vote,reset,inspect,checkTree});
}
module.exports={createGuard,fencedRecord};
