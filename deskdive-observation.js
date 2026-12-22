'use strict';
// Observation-only JS port of DeskDive 0.3.0 at 4cff13664fd46baa64ab74f3576700c4dee70ab7
// src/desktop/{driver,geometry}.rs. MIT, see LICENSE-DeskDive.txt.
// Aster substitutes one WebContents viewport for the physical desktop.
// No global hooks, input backend, monitor snapshots, server or frame archive.
let sequence=0;
const latest=new WeakMap();
const dimensions=s=>[s?.width,s?.height].every(n=>Number.isSafeInteger(n)&&n>0);
const stale=()=>Error('The view changed during capture. Inspect the current tab again.');
function fit(size,max={width:1280,height:1440}){
 if(!dimensions(size)||!dimensions(max))throw stale();
 const scale=Math.min(1,max.width/size.width,max.height/size.height);
 const axis=n=>Math.max(1,Math.round(n*scale));
 return {width:axis(size.width),height:axis(size.height)};
}
function pointFromImage(x,y,image,view){
 if(!dimensions(image)||!dimensions(view)||!Number.isInteger(x)||!Number.isInteger(y)||
    x<0||y<0||x>=image.width||y>=image.height)throw Error('Coordinates must be inside the latest screenshot.');
 const axis=(v,src,dst)=>Math.round((v/Math.max(1,src-1))*(dst-1));
 return {x:axis(x,image.width,view.width),y:axis(y,image.height,view.height)};
}

// Keep a revision in the isolated page world, never a copy of the document.
// A same-URL reload creates a new world. Nested scrolling also invalidates it.
function viewport(id){
 const key=Symbol.for('aster.observation');
 if(id){
  if(!Object.hasOwn(globalThis,key)){
   const reset=()=>{globalThis[key]=0;};
   for(const name of ['scroll','resize','pagehide'])addEventListener(name,reset,true);
   globalThis[key]=-1;
  }
  globalThis[key]=id;
 }
 return globalThis[key]||0;
}
async function revision(wc,id=0){
 let timer;
 try{return await Promise.race([
  wc.executeJavaScriptInIsolatedWorld(923,[{code:'('+viewport.toString()+')('+id+')'}],false),
  new Promise(resolve=>{timer=setTimeout(()=>resolve(0),1200);})
 ]);}catch{return 0;}finally{clearTimeout(timer);}
}
// A single new compositor frame can recover a missing or blank bitmap.
// Never subscribe to desktop or other tab frames. Always tear down the listener.
async function repaint(wc){
 let active=false,timer;
 try{
  return await new Promise((resolve,reject)=>{
   timer=setTimeout(()=>reject(Error('No fresh frame.')),900);
   wc.beginFrameSubscription(false,resolve);
   active=true;
   wc.invalidate();
  });
 }finally{
  clearTimeout(timer);
  if(active&&!wc.isDestroyed())wc.endFrameSubscription();
 }
}
function blank(image){
 const b=image.resize({width:96,height:72,quality:'good'}).toBitmap({scaleFactor:1});
 try{
  for(let i=4;i<b.length;i+=4)
   if(Math.abs(b[i]-b[0])+Math.abs(b[i+1]-b[1])+Math.abs(b[i+2]-b[2])>8)return false;
  return true;
 }finally{b.fill(0);}
}
async function observe(view,{valid,automatic=false,fromPNG}){
 const wc=view.webContents,frame=wc.mainFrame,url=wc.getURL(),bounds=view.getBounds(),zoom=wc.getZoomFactor();
 const id=++sequence;
 latest.set(wc,id);
 const current=()=>{
  try{
   if(!valid()||wc.isDestroyed()||view.webContents!==wc||wc.mainFrame!==frame||
    latest.get(wc)!==id||wc.getURL()!==url||wc.getZoomFactor()!==zoom)return false;
   const b=view.getBounds();
   return b.width===bounds.width&&b.height===bounds.height;
  }catch{return false;}
 };
 if(!dimensions(bounds)||!current()||automatic&&await revision(wc,id)!==id)throw stale();
 const fresh=async()=>current()&&(!automatic||await revision(wc)===id&&current());
 let image,via;
 for(let attempt=0;attempt<4;attempt++){
  if(!current())throw stale();
  const fallback=automatic&&attempt===1&&typeof wc.beginFrameSubscription==='function';
  let timer;
  try{
   via=fallback?'repaint':'tab';
   image=await Promise.race([fallback?repaint(wc):wc.capturePage(),
    new Promise(resolve=>{timer=setTimeout(()=>resolve(null),2000);})]);
   if(!image){
    if(attempt===0&&automatic&&typeof wc.beginFrameSubscription==='function')continue;
    break;
   }
   if(!image.isEmpty()&&(!automatic||!blank(image)))break;
  }catch{}finally{clearTimeout(timer);}
  image=null;
  if(attempt<3)await new Promise(resolve=>setTimeout(resolve,130));
 }
 if(!image||!await fresh())throw stale();
 const at=Date.now(),size=image.getSize();
 if(Math.abs(size.width-bounds.width)>1||Math.abs(size.height-bounds.height)>1)throw stale();
 const target=fit(size);
 if(target.width!==size.width||target.height!==size.height)image=image.resize({...target,quality:'good'});
 let bytes=image.toPNG({scaleFactor:1});
 // Electron can return the only available representation at native device
 // resolution even when 1x is requested. Normalize before handing out pixels.
 if(bytes.length>=24&&fromPNG){
  const w=bytes.readUInt32BE(16),h=bytes.readUInt32BE(20);
  if(Math.abs(w-target.width)>1||Math.abs(h-target.height)>1){
   const sameScale=image.getScaleFactors?.().some(scale=>scale>0&&
     Math.abs(w-target.width*scale)<=2&&Math.abs(h-target.height*scale)<=2);
   if(!sameScale)throw stale();
   image=fromPNG(bytes).resize({...target,quality:'good'});
   bytes=image.toPNG({scaleFactor:1});
  }
 }
 if(bytes.length>5*1024*1024||bytes.length<24||bytes.readUInt32BE(0)!==0x89504e47)throw Error('Page image unavailable.');
 const actual={width:bytes.readUInt32BE(16),height:bytes.readUInt32BE(20)};
 if(!dimensions(actual)||Math.abs(actual.width-target.width)>1||Math.abs(actual.height-target.height)>1||!current())throw stale();
 const snap={view,url,width:bounds.width,height:bounds.height,image:actual,at,id,current,fresh};
 return {image,bytes,snap,via};
}
module.exports={fit,pointFromImage,observe};
