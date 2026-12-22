'use strict';
// Restore the *actual source span* only when the complete requested passage
// matches one place after removing inline citation markers and folding space.
function mapped(s){
 let text='',gap=false;
 const index=[];
 for(let i=0;i<s.length;i++){
  if(s[i]==='['){
   const m=/^\[\d{1,4}\]/.exec(s.slice(i,i+6));
   if(m){i+=m[0].length-1;continue;}
  }
  if(/\s/.test(s[i])){gap=true;continue;}
  if(gap&&text){index.push(i-1);text+=' ';}
  gap=false;index.push(i);text+=s[i];
 }
 return {text,index};
}
function exactUrl(a,b){
 try{
  const x=new URL(a),y=new URL(b);
  if(!/^https?:$/.test(x.protocol)||x.username||x.password||y.username||y.password)return false;
  x.hash='';y.hash='';
  return x.href===y.href;
 }catch{return false;}
}
function recover(pages,spec,url){
 const input=String(spec.excerpt||'').trim();
 if(!input||input.length<24||input.length>1500||/\[\d+\]/.test(input)||!url)return null;
 const needle=mapped(input).text;
 if(needle.length<24||!/\p{L}{4}/u.test(needle))return null;
 let found=null;
 const seen=new Set();
 for(const p of pages){
  if(!p||!exactUrl(p.url,url)||typeof p.text!=='string'||seen.has(p.text))continue;
  seen.add(p.text);
  const {text,index}=mapped(p.text.slice(0,160000)),at=text.indexOf(needle);
  if(at<0)continue;
  if(found||text.indexOf(needle,at+1)>=0)return null;
  const start=index[at],end=index[at+needle.length-1]+1;
  const excerpt=p.text.slice(start,end);
 if(excerpt.length>1500||!/\[\d{1,4}\]/.test(excerpt)||/\d\[\d{1,4}\]\d/.test(excerpt)||mapped(excerpt).text!==needle)return null;
  found={page:p,match:{excerpt,offset:start,mode:'source-span',sourceField:'body'}};
 }
 return found;
}
function guidance(attempt){
 return attempt<=1?'The quote was not saved. Re-read a short passage on the intended source and use its exact URL with a short contiguous contains anchor. Never guess or splice a quote.':
 'Change approach. Stop repeating this clip. Reopen the intended observed source and record a fresh exact span while it is visible. Otherwise omit the unverified claim and continue remaining permitted work.';
}
module.exports={recover,exactUrl,guidance};

