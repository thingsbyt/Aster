'use strict';
// The caller supplies a compiled-in source and a narrow redirect policy.
// No renderer URL, browser cookies, referer, application secrets or model data.
const https=require('node:https'),dns=require('node:dns');
const {assertPublic}=require('./web-boundary');
function lookup(name,options,cb){
 dns.lookup(name,{all:true},(err,rows)=>{
  if(err)return cb(err);
  const ok=rows.filter(({address,family})=>{
   try{assertPublic('https://'+(family===6?'['+address+']':address));return true;}catch{return false;}
  });
  if(!ok.length)return cb(Error('Public address required.'));
  if(options.all)return cb(null,ok);
  const first=ok.find(r=>r.family===4)||ok[0];
  cb(null,first.address,first.family);
 });
}
async function download(source,{limit,ms,allow,accept='application/octet-stream',signal}){
 const timeout=AbortSignal.timeout(ms);
 const stop=signal?AbortSignal.any([timeout,signal]):timeout;
 let url=new URL(source);
 for(let i=0;i<=5;i++){
  assertPublic(url);
  if(url.protocol!=='https:'||url.port||!allow(url))throw Error('Unexpected source.');
  const res=await new Promise((resolve,reject)=>{
   https.get(url,{lookup,agent:false,signal:stop,headers:{Accept:accept,'Accept-Encoding':'identity','User-Agent':'Aster/0.16 (desktop reader)'}},resolve).on('error',reject);
  });
  if([301,302,303,307,308].includes(res.statusCode)&&res.headers.location){
   res.destroy();url=new URL(res.headers.location,url);continue;
  }
  if(res.statusCode!==200||Number(res.headers['content-length'])>limit){
   res.destroy();throw Error('Source unavailable or too large.');
  }
  const chunks=[];let n=0;
  for await(const chunk of res){
   n+=chunk.length;if(n>limit)throw Error('Size limit exceeded.');
   chunks.push(chunk);
  }
  if(!res.complete)throw Error('Incomplete download.');
  return Buffer.concat(chunks,n);
 }
 throw Error('Too many redirects.');
}
module.exports={download};
