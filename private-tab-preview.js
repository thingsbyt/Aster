'use strict';

// This is an IPC response to a human gesture in the trusted sidebar.
// Never use the chat, visual tool, journal or screenshot caches here.
const busy=new WeakSet();
const unavailable='Snapshot unavailable. Keep the same merchant tab open and try again.';
async function capturePrivatePreview({wc,valid}){
 const watched=['did-start-navigation','did-navigate','did-navigate-in-page','render-process-gone','destroyed'];
 let changed=false,timer,reserved=false;
 function invalidate(){changed=true}
 function navigation(_event,details,_same,main){
  if((details?.isMainFrame??_event?.isMainFrame??main)!==false)invalidate();
 }
 const listener=k=>k==='did-start-navigation'||k==='did-navigate-in-page'?navigation:invalidate;
 try{
  if(!wc||busy.has(wc)||valid()!==true||wc.isDestroyed()||wc.isLoadingMainFrame())throw Error();
  const url=wc.getURL(),u=new URL(url),frame=wc.mainFrame;
  if(u.protocol!=='https:'||u.port||u.username||u.password||!frame||frame.url!==url)throw Error();
  busy.add(wc);reserved=true;
  for(const name of watched)wc.on(name,listener(name));
  const current=()=>!changed&&valid()===true&&!wc.isDestroyed()&&!wc.isLoadingMainFrame()&&
   wc.mainFrame===frame&&wc.getURL()===url&&frame.url===url;
  if(!current())throw Error();
  const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error()),5000)});
  let pic=await Promise.race([wc.capturePage(),timeout]);
  if(!current()||!pic||pic.isEmpty())throw Error();
  const {width,height}=pic.getSize();
  if(![width,height].every(n=>Number.isInteger(n)&&n>0))throw Error();
  const ratio=Math.min(1,1600/width,1200/height);
  if(ratio<1)pic=pic.resize({width:Math.max(1,Math.floor(width*ratio)),height:Math.max(1,Math.floor(height*ratio)),quality:'good'});
  const jpeg=pic.toJPEG(84);
  if(!Buffer.isBuffer(jpeg)||!jpeg.length||jpeg.length>1500000||!current())throw Error();
  return 'data:image/jpeg;base64,'+jpeg.toString('base64');
 }catch{throw Error(unavailable)}
 finally{
  clearTimeout(timer);
  if(reserved){
   busy.delete(wc);
   for(const name of watched)wc.removeListener(name,listener(name));
  }
 }
}
module.exports={capturePrivatePreview};
