'use strict';

// The host supplies one screened, immutable answer record. Never render the
// transcript, a tool result, arbitrary HTML or a URL fetched for the export.
const fs=require('node:fs/promises');
const path=require('node:path');
const {randomUUID,createHash}=require('node:crypto');
const {restricted}=require('./private-surface');
const {assertPublic}=require('./web-boundary');
const {currentPaymentContext}=require('./payment-handoff');
const {sanitizeEvidenceUrl,MAX_EXCERPT_CHARS}=require('./evidence-log');
const {containsSecret}=require('./unit-library');
const escape=s=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const stamp=raw=>{
 const n=typeof raw==='string'?Date.parse(raw):NaN;
 return Number.isFinite(n)?new Date(n).toISOString().slice(0,16).replace('T',' ')+' UTC':'';
};
function address(raw){
 if(typeof raw!=='string'||raw.length>2048||!/^https?:\/\//i.test(raw)||restricted(raw))return '';
 try{
  assertPublic(raw);
  const u=new URL(sanitizeEvidenceUrl(raw));
  if(u.port||restricted(u.href)||restricted(u.origin+decodeURIComponent(u.pathname))||currentPaymentContext(u.href))return '';
  u.hash='';
  for(const key of [...u.searchParams.keys()]){
   if(/(?:token|passw|session|credential|auth|access.?key|api.?key|signature|secret|^utm_|^fbclid$|^gclid$)/i.test(key))u.searchParams.delete(key);
  }
  return containsSecret(u.href)?'':u.href;
 }catch{return '';}
}
function raster(data){
 if(typeof data!=='string'||data.length>2*1024*1024||!/^data:image\/(?:jpeg|png);base64,[A-Za-z0-9+/]+=*$/.test(data))return false;
 const raw=data.slice(data.indexOf(',')+1);
 if(raw.length%4||raw.endsWith('==='))return false;
 const b=Buffer.from(raw,'base64');
 return data.startsWith('data:image/png;')?
  b.length>32&&b.readBigUInt64BE()===0x89504e470d0a1a0an&&b.toString('ascii',12,16)==='IHDR'&&b.toString('ascii',b.length-8,b.length-4)==='IEND':
  b.length>8&&b.readUInt16BE(0)===0xffd8&&b.readUInt16BE(b.length-2)===0xffd9;
}
function clean(s){
 return typeof s==='string'?s.replace(/[\u0000\u202a-\u202e\u2066-\u2069]/g,'').replace(/https?:\/\/[^\s<>"']+/gi,url=>{
  const target=url.replace(/[)\],.;]+$/,'');
  return (address(target)||'[private link omitted]')+url.slice(target.length);
 }):'';
}
function label(s,max){
 const value=clean(s).trim().slice(0,max);
 return containsSecret(value)?'':escape(value);
}
// Only exact URL matches navigate to a corresponding saved source. Numerals
// in a model's prose are never mapped to capture order by position.
function formatAnswer(text,byURL,byRef){
 const missing=new Set();
 const inline=line=>escape(line).replace(/\*\*([^*\n]{1,240})\*\*/g,'<strong>$1</strong>')
  .replace(/\[([^[\]\n]{1,200})\]\((https?:\/\/[^)\s]+)\)|\[(EV-\d{1,12})\](?!\()/gi,(all,title,url,ref)=>{
   const source=ref?byRef.get(ref.toUpperCase()):byURL.get(url);
   if(ref&&!source)missing.add(all);
   return source?'<a href="#s'+source+'">'+(ref?all:title)+'</a>':all;
  });
 let code=false,list=false,out='';
 for(const line of text.replace(/\r\n?/g,'\n').split('\n')){
  const bullet=!code&&/^\s*[-*+]\s+/.exec(line);
  if(list&&!bullet){out+='</ul>';list=false;}
  if(/^\s*\x60{3}/.test(line)){out+=code?'</code></pre>':'<pre><code>';code=!code;continue;}
  if(code){out+=escape(line)+'\n';continue;}
  if(!line.trim())continue;
  const heading=/^#{1,6}\s+/.exec(line);
  if(bullet){
   if(!list)out+='<ul>';
   list=true;out+='<li>'+inline(line.slice(bullet[0].length))+'</li>';
  }else if(heading)out+='<h3>'+inline(line.slice(heading[0].length))+'</h3>';
  else out+='<p>'+inline(line)+'</p>';
 }
 const warning=missing.size?'<small>No unique session match for '+[...missing].slice(0,10).join(', ')+
  (missing.size>10?' and '+(missing.size-10)+' more':'')+'.</small>':'';
 return out+(code?'</code></pre>':list?'</ul>':'')+warning;
}
const style=String.raw`
*{box-sizing:border-box}html{background:#f5f4ef;color:#182d31;font:16px/1.58 "Segoe UI",Arial,sans-serif}
body{margin:auto;max-width:970px;padding:36px 6% 55px;overflow-wrap:anywhere}
a{color:#086759;text-underline-offset:.19em}a:hover,a:focus{color:#78421a}
a:focus-visible{outline:2px solid currentColor;outline-offset:4px}
header,nav,footer,figcaption{display:flex;align-items:baseline;justify-content:space-between;gap:8px 18px;flex-wrap:wrap}
header{border-bottom:2px solid #153f3c;padding-bottom:13px}header b{font-size:21px;letter-spacing:-.6px}
header b:before{content:"";display:inline-block;height:12px;width:12px;border:3px solid #198777;border-radius:50%;margin-right:10px}
small,footer,header time{font-size:13px;color:#536868}h1,h2{font:normal 46px/1.12 Georgia,serif;letter-spacing:-.035em;margin:30px 0 15px}
h2{font-size:33px}h3{font-size:19px;line-height:1.4;margin:18px 0 5px}
nav{justify-content:start;font-size:14px;margin:0 0 30px}section{border-top:1px solid #b9c9c6;margin-top:36px}
article{max-width:75ch}p,ul,pre{margin:8px 0}li{padding-left:3px}code{font-size:14px}pre{white-space:pre-wrap;overflow-wrap:anywhere;border-left:3px solid #85b4a9;background:#e9efeb;padding:12px 18px}
ol{padding:0;margin:0;list-style:none}ol li{display:grid;grid-template-columns:32px minmax(0,1fr);gap:12px;border-top:1px solid #d6dfda;padding:18px 0}
.index{white-space:nowrap;font-size:13px;font-weight:650;color:#136454;letter-spacing:.05em}
li:target,figure:target,p:target{outline:2px solid #198777;outline-offset:6px}li,figure,p[id]{scroll-margin-top:20px}
ol a{font-weight:600}ol small{display:block;line-height:1.45;margin:4px 0}ol p{margin:5px 0;font-size:15px;white-space:pre-wrap}
figure{margin:24px 0 32px}figcaption{margin:0 0 9px}figcaption b{font-size:16px;flex:1 1 260px}figcaption a{font-size:14px}
img{display:block;width:100%;height:auto;border:1px solid #b9c9c6}footer{border-top:1px solid #b9c9c6;margin-top:32px;padding-top:15px}
@media(max-width:520px){body{padding:20px 18px}h1{font-size:35px}h2{font-size:29px}ol li{grid-template-columns:32px minmax(0,1fr);gap:6px}figcaption b{flex-basis:180px}}
@media print{@page{margin:16mm}html{background:white;color:#172627;font-size:11pt}body{max-width:none;padding:0}header{padding-bottom:8px}nav,footer a,figcaption a,ol a.jump{display:none}
h1,h2,h3,figcaption,section>p{break-after:avoid}h1{font-size:28pt}h2{font-size:21pt}figure,ol li{break-inside:avoid}li:target,figure:target{outline:0}
img{max-height:180mm;object-fit:contain}small,header time,footer{font-size:9pt}article{max-width:100%}p{orphans:3;widows:3}}
`;
const digest=createHash('sha256').update(style).digest('base64');

function renderEvidenceReport(record){
 if(typeof record?.answer!=='string'||record.answer.length>300000||!record.answer.trim())throw Error('The answer is unavailable.');
 const answer=clean(record.answer);
 if(containsSecret(answer))throw Error('Private content cannot be exported.');
 const sources=[],byURL=new Map(),byRef=new Map(),images=[];
 for(const entry of (record.sources||[]).slice(0,32)){
  const url=address(entry?.url);
  if(!url)continue;
  const id=sources.length+1;
  const extras=Array.isArray(entry.additionalExcerpts)?entry.additionalExcerpts.slice(0,32):[];
  const passages=[entry,...extras].map((clip,i)=>{
   const ref=typeof clip?.ref==='string'&&/^EV-\d{1,12}$/.test(clip.ref)?clip.ref:'';
   const target=extras.length?id+'-'+(i+1):id,excerpt=label(clip?.excerpt,MAX_EXCERPT_CHARS);
   const withheld=!excerpt&&(i>0||!!clip?.excerpt);
   if(ref)byRef.set(ref,byRef.has(ref)||withheld?null:target);
   if(!excerpt&&(!ref||i))return '';
   return '<p'+(extras.length?' id="s'+target+'"':'')+'>'+(ref?'<span class="index">['+ref+']</span> ':'')+excerpt+'</p>';
  }).join('');
  const source={url,passages,search:entry.kind==='search_results',title:label(entry.title,300)||escape(new URL(url).hostname),id,figures:[]};
  sources.push(source);
  if(!byURL.has(escape(url)))byURL.set(escape(url),id);
 }
 let budget=8*1024*1024;
 for(const item of (record.images||[]).slice(0,8)){
  const url=address(item?.url);
  if(!url||!raster(item.data)||item.data.length>budget)continue;
  budget-=item.data.length;
  const source=byURL.get(escape(url)),id=images.length+1;
  if(source)sources[source-1].figures.push(id);
  images.push({id,source,url,data:item.data,kind:item.kind==='crop'?'Image detail':'Screenshot',title:label(item.title,300)||escape(new URL(url).hostname),time:stamp(item.capturedAt)});
 }
 if(!images.length&&!sources.length)throw Error('No eligible sources or screenshots remain.');
 const links=(n,name,target)=>n?'<a href="#'+target+'">'+n+' '+name+(n===1?'':'s')+'</a>':'';
 const external=(url,title)=>'<a href="'+escape(url)+'" target="_blank" rel="noopener noreferrer">'+title+'</a>';
 const rows=sources.map(s=>'<li id="s'+s.id+'"><span class="index">S'+String(s.id).padStart(2,'0')+'</span><div>'+
  external(s.url,s.title)+'<small>'+(s.search?'Search results / ':'')+escape(s.url)+'</small>'+s.passages+
  s.figures.map(id=>'<a class="jump" href="#f'+id+'">'+images[id-1].kind+' '+id+'</a>').join(' ')+'</div></li>');
 const figures=images.map(i=>'<figure id="f'+i.id+'"><figcaption><b>'+i.kind+' '+i.id+' / '+i.title+'</b>'+
  (i.time?'<small>'+i.time+'</small>':'')+(i.source?'<a href="#s'+i.source+'">Source S'+String(i.source).padStart(2,'0')+'</a>':external(i.url,'Open source'))+
  '</figcaption><img alt="'+i.kind+' from '+i.title+'" src="'+i.data+'"><small>'+escape(i.url)+'</small></figure>');
 return '<!doctype html><html lang="en"><head><meta charset="utf-8">'+
  '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'sha256-'+digest+'\'; base-uri \'none\'; form-action \'none\'">'+
  '<meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width,initial-scale=1">'+
  '<title>Research report | Aster</title><style>'+style+'</style></head><body id="top"><header><b>Aster</b><time>'+stamp(record.createdAt)+'</time></header>'+
  '<main><h1>Research report</h1><nav aria-label="Report sections">'+links(rows.length,'source','sources')+links(figures.length,'image','screens')+'</nav>'+
  '<article aria-label="Aster answer">'+formatAnswer(answer,byURL,byRef)+'</article>'+
  (rows.length?'<section id="sources"><h2>Session sources</h2><p>Pages appear in capture order. Follow each citation to check whether the passage supports the claim.</p><ol>'+rows.join('')+'</ol></section>':'')+
  (figures.length?'<section id="screens"><h2>Session images</h2>'+figures.join('')+'</section>':'')+
  '</main><footer><span>Aster / Saved research</span><a href="#top">Back to top</a></footer></body></html>';
}

async function saveEvidenceReport(record,{dialog,parent,valid}){
 const current=()=>typeof valid==='function'&&!!valid();
 if(!current())throw Error('This answer is no longer active.');
 const html=renderEvidenceReport(record);
 const name='Aster-report-'+new Date().toISOString().slice(0,10)+'.html';
 let temp;
 try{
  const pick=await dialog.showSaveDialog(parent,{title:'Save research report',defaultPath:name,
   filters:[{name:'Offline HTML report',extensions:['html']}],properties:['showOverwriteConfirmation']});
  if(pick.canceled||!pick.filePath)return {ok:false,canceled:true};
  if(!current()||!path.isAbsolute(pick.filePath)||!/[.]html$/i.test(pick.filePath))throw Error();
  const staging=path.join(path.dirname(pick.filePath),'.aster-'+randomUUID()+'.tmp');
  const file=await fs.open(staging,'wx',0o600);
  temp=staging;
  try{await file.writeFile(html,'utf8');}finally{await file.close();}
  if(!current())throw Error();
  await fs.rename(temp,pick.filePath);
  temp=null;
  return {ok:true};
 }catch{throw Error('Unable to save this report. Keep this answer open and choose an HTML file.');}
 finally{if(temp)await fs.unlink(temp).catch(()=>{});}
}
module.exports={renderEvidenceReport,saveEvidenceReport};
