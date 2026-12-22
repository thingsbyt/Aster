'use strict';
// One local, ephemeral image per control. The reader sees neither the
// requested brand nor any surrounding checkout, URL or prior conversation.
const {createHash}=require('node:crypto');

// Serialized into the same isolated world that owns the target lease.
function interior(node,control,diagnostic){
 const reject=code=>{if(diagnostic)diagnostic.reason=code;return null;};
 const r=node.getBoundingClientRect();
 if(r.width<56||r.height<20||r.width<1.9*r.height||r.width>1024||r.height>180)return reject('size');
 if(visualViewport?.scale!==1)return reject('zoom');
 const unsafe='textarea,select,[contenteditable],iframe,object,embed,video,canvas,foreignObject,[role="textbox"],[role="dialog"]';
 if(node.matches(unsafe+',input')||node.closest('[contenteditable]'))return reject('editable');
 const left=Math.ceil(Math.max(0,r.left)+3),right=Math.floor(Math.min(innerWidth,r.right)-3);
 const y=Math.ceil(Math.max(0,r.top)+3),bottom=Math.floor(Math.min(innerHeight,r.bottom)-3);
 if(right-left<.72*r.width||bottom-y<.65*r.height)return reject('clipped');
 const intersects=b=>b.width>0&&b.height>0&&b.left<right&&b.right>left&&b.top<bottom&&b.bottom>y;
 // Exclude even partially overlapped fields and foreign surfaces. A
 // choice's visually hidden radio can only sit outside the sampled area.
 const roots=new Set([document]);
 for(let root=node.getRootNode();root?.host;root=root.host.getRootNode())roots.add(root);
 if(node.shadowRoot)roots.add(node.shadowRoot);
 for(const root of roots){
  const blocked=root.querySelectorAll(unsafe.replace(',[role="dialog"]','')+',input');
  if(blocked.length>256)return reject('complex');
  for(const other of blocked){
   if(other===control&&other.type==='radio'&&getComputedStyle(other).opacity==='0')continue;
   if(!intersects(other.getBoundingClientRect()))continue;
   // A hidden replaced element has no visible content. An opacity or
   // pointer-events rule alone is never enough to disregard a field.
   if(other.matches('input,iframe,video,canvas')&&getComputedStyle(other).visibility==='hidden')continue;
   return reject(other.matches('iframe,object,embed')?'frame':'field');
  }
 }
 const hidden=new Set();
 for(const el of [node,...node.querySelectorAll('*'),...(node.shadowRoot?.querySelectorAll('*')||[])]){
  if(el.localName==='style')continue;
  if(el!==node&&(el.shadowRoot||el.matches(unsafe)||el.matches('input')&&el!==control))return reject('nested');
  // Only skip metadata in subtrees absent from layout. aria-hidden can
  // describe fully painted artwork. Never use it as a visibility signal.
  if(el!==node&&(hidden.has(el.parentElement)||getComputedStyle(el).display==='none')){
   hidden.add(el);continue;
  }
  const text=[el.getAttribute('aria-label'),el.getAttribute('alt'),el.getAttribute('title'),
   ...Array.from(el.childNodes,c=>c.nodeType===3?c.data.trim().replace(/\s+/g,' '):'')].join(' ');
  if(/[\p{N}@:$]|(?:\bqr\b|barcode|sign in|passcode|password|account|verification)/iu.test(text)||text.length>140)return reject('private');
  if(el.matches('img,svg,image')&&/\b(?:qr|barcode|scan|profile|avatar)\b/i.test(el.getAttribute('src')||''))return reject('private');
 }
 // Hit testing across the full strip includes open shadow roots and all
 // host boundaries, even when a component's inner button owns the hit.
 function belongs(u,v){
  for(let n=node;n;){
   const root=n.getRootNode(),hit=root.elementFromPoint(u,v);
   if(!hit||!n.contains(hit))return false;
   n=root.host;
  }
  return true;
 }
 // A rounded button need not own the corners of its bounding box.
 // Trim only outer columns. Never search around a central obstruction,
 // or work around an intersecting field or foreign frame.
 const column=u=>{
  for(let j=0;j<=4;j++)if(!belongs(u,y+.5+(bottom-y-1)*j/4))return false;
  return true;
 };
 const margin=Math.floor(Math.min((right-left)*.12,r.height/2));
 let x=left,end=right;
 while(x<=left+margin&&!column(x+.5))x++;
 while(end>=right-margin&&!column(end-.5))end--;
 if(x>left+margin||end<right-margin||end-x<.7*r.width||end-x<40)return reject('edge');
 for(let i=1;i<12;i++)if(!column(x+.5+(end-x-1)*i/12))return reject('covered');
 return [x,y,end,bottom];
}

async function shot(wc,rect,current,encode){
 if(!current()||!Array.isArray(rect)||rect.length!==4||
    !rect.every(n=>Number.isInteger(n)&&n>=0&&n<=32768))return null;
 const zoom=wc.getZoomFactor();
 if(!(zoom>0&&zoom<=5))return null;
 const [x,y,x1,y1]=rect.map((n,i)=>i<2?Math.ceil(n*zoom):Math.floor(n*zoom));
 const width=x1-x,height=y1-y;
 if(width<28||height<10||width>2048||height>512)return null;
 let timer,bytes;
 try{
  const image=await Promise.race([wc.capturePage({x,y,width,height}),
    new Promise(resolve=>{timer=setTimeout(()=>resolve(null),2000);})]);
  if(!current()||wc.getZoomFactor()!==zoom||!image||image.isEmpty())return null;
  const size=image.getSize();
  if(Math.abs(size.width-width)>1||Math.abs(size.height-height)>1)return null;
  bytes=image.toBitmap({scaleFactor:1});
  if(!bytes?.length||bytes.length>16*1024*1024)return null;
  let edges=0;
  for(let i=4;i<bytes.length;i+=4){
   if(Math.abs(bytes[i]-bytes[i-4])+Math.abs(bytes[i+1]-bytes[i-3])+Math.abs(bytes[i+2]-bytes[i-2])>96)edges++;
  }
  if(edges<12)return null;
  const hash=createHash('sha256').update(bytes).digest('hex');
  // Give small lettering more pixels for inference without widening the
  // capture. Compare the original, unscaled pixels on every recheck.
  const crop=encode&&size.height<=64&&size.width<=1024&&typeof image.resize==='function'?
   image.resize({width:2*size.width,height:2*size.height,quality:'best'}):image;
  return {hash,zoom,png:encode?crop.toPNG({scaleFactor:1}):null};
 }finally{clearTimeout(timer);bytes?.fill(0);}
}
async function observe({wc,rect,current,verify,read,activity}){
 let frame,requested=false;
 try{
  if(!current()||!await verify())return {name:'stale'};
  frame=await shot(wc,rect,current,true);
  if(!frame?.png?.length)return {name:'capture'};
  if(!current()||!await verify())return {name:'stale'};
  const unchanged=async()=>{
   if(!current()||!await verify())return false;
   const next=await shot(wc,rect,current,false);
   return current()&&next?.hash===frame.hash&&next.zoom===frame.zoom&&await verify()&&current();
  };
  activity?.('Asking the local vision model to identify the visible button. Only its interior is included.');
  requested=true;
  const name=await read(frame.png,current);
  if(!await unchanged())return {name:'stale'};
  return {name,unchanged};
 }catch{return {name:requested?'unavailable':'capture'};}
 finally{frame?.png?.fill(0);if(frame)frame.png=null;}
}
module.exports={interior,observe};
