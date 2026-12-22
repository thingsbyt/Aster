'use strict';

// Read-only receipt. Never decode a code or export its pixels to tools, a
// model, history or logs. A visible pattern says nothing about payment terms.
const {scanOrigin,scanPopup}=require('./wallet-popup');

// Only geometry and a scan hint or an in-frame match leave the provider.
// A child identifies its browser-owned WindowProxy index so the parent can
// independently check the visible box without trusting merchant src or alt.
async function graphic(classify){
 if(document.visibilityState!=='visible'||visualViewport.scale!==1)return null;
 let index=-1;
 if(parent!==window){
  for(let j=0;j<Math.min(128,parent.length);j++)if(parent.frames[j]===window){index=j;break;}
  if(index<0&&(parent!==top||parent.length>128))return null;
 }
 const hint=[...document.querySelectorAll('h1,h2,h3,[role=heading]')].slice(0,8)
  .map(n=>n.textContent.slice(0,160)).join(' ');
 let found=null,target;
 for(const e of [...document.querySelectorAll('img,svg,canvas,[role=img]')].slice(0,128)){
  if(e.matches('[role=img]')&&e.querySelector('img,canvas,svg')||
     e.closest('button,a,form,[contenteditable],[role=button],[hidden],[aria-hidden=true]')||
     e.matches('img')&&(!e.complete||!e.naturalWidth))continue;
  const {left:x,top:y,width:w,height:h}=e.getBoundingClientRect();
  if(w<88||w>768||Math.abs(w-h)>w*.1||x<0||y<0||x+w>innerWidth||y+h>innerHeight)continue;
  const label=hint+' '+['aria-label','title','alt'].map(k=>(e.getAttribute(k)||'').slice(0,120)).join(' ');
  if(/\b(?:log ?in|sign ?in|install|download|expired|pair|recover|link account|enroll)\b/i.test(label))continue;
  if(!e.checkVisibility({opacityProperty:true,visibilityProperty:true}))continue;
  if(![.02,.5,.98].every(i=>[.02,.5,.98].every(j=>e.contains(document.elementFromPoint(x+w*i,y+h*j)))))continue;
  if(found)return null;
  found=[index,x,y,w,h,Number(/\b(?:qr|scan|camera)\b/i.test(label))];
  target=e;
 }
 if(!found||index>=0||parent===window)return found;
 // Chromium omits frames in shadow trees from parent.frames. Avoid
 // guessing the host by src, order or size. Require compositor visibility
 // in the committed provider frame and return just a local pattern match.
 if(!target.matches('canvas,img'))return null;
 const visible=await new Promise(resolve=>{
  const done=ok=>{observer.disconnect();clearTimeout(timer);resolve(ok);};
  const observer=new IntersectionObserver(([entry])=>{
   done(entry.isVisible===true&&entry.intersectionRatio===1);
  },{trackVisibility:true,delay:100,threshold:1});
  const timer=setTimeout(()=>done(false),450);
  observer.observe(target);
 });
 if(!visible||!target.isConnected||document.visibilityState!=='visible')return null;
 const canvas=new OffscreenCanvas(192,192),ctx=canvas.getContext('2d');
 try{
  ctx.fillStyle='white';ctx.fillRect(0,0,192,192);
  ctx.drawImage(target,0,0,192,192);
  return classify(ctx.getImageData(0,0,192,192).data,192,found[5])||null;
 }catch{return null;}
 finally{canvas.width=0;}
}

// Check the actual frame, not just a similarly named sibling. Clip, scale,
// an obscured centre or an ambiguous mapping invalidates the observation.
function outer(i,x,y,w,h){
 if(document.visibilityState!=='visible'||visualViewport.scale!==1)return null;
 const e=[...document.querySelectorAll('iframe')].find(e=>e.contentWindow===frames[i]);
 if(!e||!e.checkVisibility({opacityProperty:true,visibilityProperty:true}))return null;
 const r=e.getBoundingClientRect();
 if(Math.abs(r.width-e.offsetWidth)>1||Math.abs(r.height-e.offsetHeight)>1||
    x+w>e.clientWidth||y+h>e.clientHeight)return null;
 x+=r.left+e.clientLeft;y+=r.top+e.clientTop;
 if(x<0||y<0||x+w>innerWidth||y+h>innerHeight)return null;
 return [.02,.5,.98].every(a=>[.02,.5,.98].every(b=>document.elementFromPoint(x+w*a,y+h*b)===e))?[x,y]:null;
}

// Finder squares and density only. Sample no payload bits as data. Some
// phone scan surfaces use circular segmented rings instead of a QR matrix.
function pattern(image,hint){
 if(image.isEmpty())return false;
 const thumb=image.resize({width:192,height:192,quality:'good'});
 const scales=thumb.getScaleFactors?.()||[1];
 const scale=scales.includes(1)?1:scales[0],side=Math.round(192*scale);
 if(!(scale>=.5&&scale<=5))return false;
 return classify(thumb.toBitmap({scaleFactor:scale}),side,hint);
}
function classify(bytes,side,hint){
 try{
  if(bytes.length!==side*side*4)return false;
  const shade=(x,y)=>{
   const i=(Math.floor(y*side/192)*side+Math.floor(x*side/192))*4;
   return (bytes[i]+2*bytes[i+1]+bytes[i+2])/4;
  };
  let lo=255,hi=0;
  for(let y=0;y<192;y+=2)for(let x=0;x<192;x+=2){
   const v=shade(x,y);lo=Math.min(lo,v);hi=Math.max(hi,v);
  }
  if(hi-lo<80)return false;
  const ink=(x,y)=>shade(x,y)<(lo+hi)/2;
  let l=192,t=192,r=0,b=0,total=0;
  for(let y=0;y<192;y++)for(let x=0;x<192;x++)if(ink(x,y)){
   l=Math.min(l,x);t=Math.min(t,y);r=Math.max(r,x);b=Math.max(b,y);total++;
  }
  const w=r-l+1,h=b-t+1;
  if(w<90||Math.abs(w-h)>12||total<w*h*.15||total>w*h*.7)return false;
  for(let n=21;n<=Math.min(w,h);n+=4){
   let corners=0;
   for(const dx of [0,n-7])for(const dy of [0,n-7]){
    let errors=0;
    for(let x=0;x<7&&errors<=4;x++)for(let y=0;y<7;y++){
     const ring=Math.max(Math.abs(x-3),Math.abs(y-3))!==2;
     if(ink(l+w*(dx+x+.5)/n,t+h*(dy+y+.5)/n)!==ring)errors++;
    }
    if(errors<=4)corners++;
   }
   if(corners>=3)return true;
  }
  if(!hint)return false;
  let bands=0;
  for(let k=5;k<10;k++){
   let flips=0,last;
   for(let j=0;j<256;j++){
    const a=j*Math.PI/128,v=ink(l+w*(.5+k*.05*Math.cos(a)),t+h*(.5+k*.05*Math.sin(a)));
    if(j&&v!==last)flips++;
    last=v;
   }
   if(flips>=22)bands++;
  }
  return bands>=3&&[.09,.91].every(x=>[.09,.91].every(y=>!ink(l+x*w,t+y*h)));
 }finally{bytes.fill(0);}
}

async function probe(wc,provider,current){
 let page,timer,changed=false;
 const invalidate=()=>{changed=true;};
 try{
  if(!current()||wc.isDestroyed())return false;
  const popup=scanPopup(wc,provider);
  page=popup||wc;
  const top=page.mainFrame;
  const allowed=f=>{
   if(f.detached||!scanOrigin(f.origin,provider))return false;
   const url=URL.parse(f.url);
   return url?.protocol==='https:'&&!url.username&&!url.password&&url.origin===f.origin;
  };
  // A button and a scan dialog can be separate frames of the same wallet.
  const select=()=>[top,...(top.frames||[]).slice(0,128)].filter(allowed);
  const frames=select();
  if(!frames.length||frames.length>8)return false;
  const origins=frames.map(f=>f.origin),zoom=page.getZoomFactor();
  if(!(zoom>0&&zoom<=5))return false;
  const sameFrames=()=>{
   const now=select();
   return now.length===frames.length&&now.every((f,i)=>f===frames[i]&&f.origin===origins[i]);
  };
  const valid=()=>!changed&&current()&&!wc.isDestroyed()&&scanPopup(wc,provider)===popup&&
   !page.isDestroyed()&&!page.isLoadingMainFrame()&&page.mainFrame===top&&page.getZoomFactor()===zoom&&
   page.getURL()===top.url&&sameFrames();
  const isolated=code=>page.executeJavaScriptInIsolatedWorld(1081,[{code}],false);
  const box=async frame=>{
   if(!valid())return null;
   const code='('+graphic.toString()+')('+(top===frame?'':classify.toString())+')';
   const v=await (top===frame?isolated(code):frame.executeJavaScript(code,false));
   if(v===true&&frame!==top&&valid())return {inline:true};
   if(!valid()||!Array.isArray(v)||v.length!==6||!v.every(Number.isFinite))return null;
   const [i,x,y,w,h,hint]=v;
   if(!Number.isInteger(i)||i>=128||i< -1||(i===-1)!==(top===frame)||x<0||y<0||
      w<88||w>768||Math.abs(w-h)>w*.1)return null;
   const point=i===-1?[x,y]:await isolated('('+outer.toString()+')('+[i,x,y,w,h].join(',')+')');
   if(!point||!valid())return null;
   return {x:Math.ceil(point[0]*zoom),y:Math.ceil(point[1]*zoom),width:Math.floor(w*zoom)-1,
    height:Math.floor(h*zoom)-1,hint:hint===1};
  };
  page.on('did-start-navigation',invalidate);
  const inspect=async()=>{
   const boxes=await Promise.all(frames.map(box));
   if(boxes.filter(Boolean).length!==1||!valid())return false;
   const before=boxes.find(Boolean);
   if(!before.inline){
    const {hint,...clip}=before;
    const image=await page.capturePage(clip);
    const size=image.getSize?.();
    if(size&&(Math.abs(size.width-clip.width)>1||Math.abs(size.height-clip.height)>1))return false;
    if(!valid()||!pattern(image,hint))return false;
   }
   const after=await Promise.all(frames.map(box));
   return valid()&&JSON.stringify(boxes)===JSON.stringify(after);
  };
  return await Promise.race([inspect(),new Promise(resolve=>{timer=setTimeout(()=>resolve(false),1400);})]);
 }catch{return false;}
 finally{changed=true;clearTimeout(timer);page?.removeListener?.('did-start-navigation',invalidate);}
}
module.exports={probe};
