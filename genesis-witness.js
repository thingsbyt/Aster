'use strict';
// Read-only, fixed probe. No source, screenshots or DOM text leave this boundary.
function probe(){
 const visible=el=>{
  const rect=el.getBoundingClientRect(),style=getComputedStyle(el);
  return rect.width>=2&&rect.height>=2&&rect.right>0&&rect.bottom>0&&rect.left<innerWidth&&rect.top<innerHeight&&
    style.visibility!=='hidden'&&style.display!=='none'&&Number(style.opacity)>0;
 };
 const count=s=>Array.from(document.querySelectorAll(s)).slice(0,256).filter(visible).length;
 const surfaces=count('canvas,svg,video,img,iframe,object');
 const controls=count('button,input,select,textarea,a[href],[role="button"]');
 return {surfaces,controls,ready:document.readyState==='complete',text:!!document.body?.innerText?.trim(),
    overflow:document.documentElement.scrollWidth>innerWidth+4};
}
function pixels(bitmap){
 if(!Buffer.isBuffer(bitmap)||bitmap.length<64||bitmap.length%4)return null;
 let low=255,high=0;
 const bins=new Set();
 for(let i=0;i<bitmap.length;i+=4){
  const b=bitmap[i],g=bitmap[i+1],r=bitmap[i+2];
  const y=(r*3+g*6+b)/10;low=Math.min(low,y);high=Math.max(high,y);
  bins.add((r>>4)*256+(g>>4)*16+(b>>4));
 }
 return {bins:bins.size,range:Math.round(high-low)};
}
function verdict(dom,img){
 if(!dom?.ready||!img)return {state:'unknown'};
 const flat=img.bins===1&&img.range<=1;
 return {state:flat?'flat':'painted',bins:img.bins,range:img.range,surfaces:dom.surfaces,controls:dom.controls,overflow:dom.overflow};
}
async function witness(wc,current,delay=240){
 if(!wc||!current())return {state:'unknown'};
 const same=()=>current()&&!wc.isDestroyed()&&wc.getURL().startsWith('fieldwork-preview://');
 const once=async()=>{
  if(!same())return {state:'unknown'};
  const [dom,image]=await Promise.all([wc.executeJavaScriptInIsolatedWorld(996,[{code:'('+probe.toString()+')()'}]),wc.capturePage()]);
  if(!same()||image.isEmpty())return {state:'unknown'};
  return verdict(dom,pixels(image.resize({width:96,height:60,quality:'good'}).toBitmap()));
 };
 let timer;
 try{
  return await Promise.race([(async()=>{
   const first=await once();if(first.state!=='flat')return first;
   await new Promise(r=>setTimeout(r,delay));
   return once();
  })(),new Promise(r=>{timer=setTimeout(()=>r({state:'unknown'}),1150);})]);
 }catch{return {state:'unknown'};}finally{clearTimeout(timer);}
}
module.exports={probe,pixels,verdict,witness};
