'use strict';
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),{randomUUID}=require('node:crypto');
const {assemble}=require('./kit.cjs'),{validate}=require('./plans.cjs'),{html}=require('./world.cjs');
const read=p=>fs.readFileSync(p,'utf8'),json=p=>JSON.parse(read(p));
function blender(){
 const files=[process.env.ASTER_BLENDER,'/Applications/Blender.app/Contents/MacOS/Blender','/usr/bin/blender','/usr/local/bin/blender'];
 for(const base of [process.env.ProgramFiles,process.env.LOCALAPPDATA&&path.join(process.env.LOCALAPPDATA,'Programs')].filter(Boolean)){
  const f=path.join(base,'Blender Foundation');
  if(fs.existsSync(f))files.push(...fs.readdirSync(f).filter(n=>/^Blender \d+\.\d+/i.test(n)).sort((a,b)=>b.localeCompare(a,'en',{numeric:true})).map(n=>path.join(f,n,'blender.exe')));
 }
 return files.find(p=>p&&path.isAbsolute(p)&&/[/\\]blender(\.exe)?$/i.test(p)&&fs.existsSync(p)&&fs.statSync(p).isFile());
}
function verifyGLB(p,joints=[]){
 const b=fs.readFileSync(p);
 if(b.length<28||b.toString('ascii',0,4)!=='glTF'||b.readUInt32LE(4)!==2||b.readUInt32LE(8)!==b.length||b.toString('ascii',16,20)!=='JSON')throw Error('Bad GLB header');
 const doc=JSON.parse(b.toString('utf8',20,20+b.readUInt32LE(12)));
 if(!doc.meshes?.length||!doc.nodes?.length||[...(doc.buffers||[]),...(doc.images||[])].some(o=>o.uri))throw Error('Incomplete GLB');
 if(joints.length){
  const bones=new Set(doc.skins?.flatMap(s=>s.joints.map(n=>doc.nodes[n]?.name)));
  if(joints.some(j=>!bones.has(j.id))||!doc.animations?.some(a=>a.channels?.length))throw Error('Export is missing skeleton or animation');
 }
}
function validateGeometry(g,world){
 for(const shape of new Set(['beam',...world.assets.flatMap(a=>a.parts.map(p=>p.shape))])){
  const {v,f}=g[shape]||{};
  if(!Array.isArray(v)||!v.length||v.length%3||!v.every(Number.isFinite)||!Array.isArray(f)||!f.length||f.length%3||!f.every(k=>Number.isInteger(k)&&k>=0&&k<v.length/3))throw Error('Invalid mesh '+shape);
 }
}
async function buildFiles(root,plan,signal,log){
 const bin=blender();if(!bin)throw Error('Blender not found. Set ASTER_BLENDER to the absolute path of blender.exe before starting.');
 const original=plan.format==='original-1';
 const world=original?require('./originals.cjs').assemble(plan):assemble(validate(plan));
 const lib=path.join(__dirname,'..','..','vendor','three.min.js');
 const three=read(lib);if(!three.includes('InstancedMesh'))throw Error('Missing compatible offline Three.js');
 fs.mkdirSync(root);
 const save=(n,x)=>fs.writeFileSync(path.join(root,n),JSON.stringify(x,null,2),{flag:'wx'});
 save('plan.json',plan);save('layout.json',world);
 await new Promise((resolve,reject)=>{
  const child=cp.execFile(bin,['--background','--factory-startup','--disable-autoexec','--python-exit-code','13','--python',path.join(__dirname,'forge.py').replace(/([\\/])app\.asar([\\/])/,'$1app.asar.unpacked$2'),'--',root],{cwd:root,timeout:300000,windowsHide:true,maxBuffer:20*1024*1024,signal},(err,out,stderr)=>{
   try{
    fs.writeFileSync(path.join(root,'blender.log'),out+'\n'+stderr);
    if(err||!out.includes('ASTER_OK'))reject(Error('Blender stopped before export. See blender.log in this attempt.'));
    else resolve();
   }catch(e){reject(e);}
  });
  child.stdout?.on('data',buf=>{for(const m of buf.toString().matchAll(/ASTER_ASSET ([a-z0-9_-]+)/g))log('Blender',m[1]+' exported');});
 });
 signal.throwIfAborted();
 const geo=json(path.join(root,'geometry.json')),checks=json(path.join(root,'checks.json'));
 validateGeometry(geo,world);
 if(checks.length!==world.assets.length)throw Error('Incomplete geometry report');
 for(const [i,a] of world.assets.entries()){
  const c=checks[i];
  if(c.id!==a.id||!(c.triangles>0)||c.parts!==a.parts.length||c.metersXYZ.length!==3||!c.metersXYZ.every(n=>Number.isFinite(n)&&n>0)||!Number.isFinite(c.bottom))throw Error('Invalid asset report');
  verifyGLB(path.join(root,a.id+'.glb'),a.joints);
 }
 for(const id of ['world',...checks.map(c=>c.id)])if(fs.statSync(path.join(root,id+'.blend')).size<100)throw Error('Incomplete Blender file');
 if(original){
  delete world.surfaces;
  const passports=plan.assets.map((a,i)=>({id:a.id,category:a.category,...a.passport,parts:a.parts.length,triangles:checks[i].triangles,
   alignments:world.assets[i].fit.moves.length,layoutScale:world.assets[i].fit.scale||1,
   joints:a.joints.length,instances:a.poses.length,waypoints:a.route.length,
   glb:require('node:crypto').createHash('sha256').update(fs.readFileSync(path.join(root,a.id+'.glb'))).digest('hex')}));
  save('passports.json',passports);
  world.passports=passports;
  for(const [i,a] of world.assets.entries()){
   if(a.fit.moves.length)log('Defender',a.id+' / '+a.fit.moves.length+' contact adjustments recorded in layout.json');
   checks[i].contactIssues=a.fit.issues;
   checks[i].adjustments=a.fit.moves.length;
   delete a.fit;
  }
  for(const p of world.places){
   const i=plan.assets.findIndex(a=>a.id===p.id);
   const [w,h,d]=checks[i].metersXYZ;
   world.width=Math.max(world.width,Math.abs(p.at[0])*2+(w+d)*p.scale+3);
   world.depth=Math.max(world.depth,Math.abs(p.at[2])*2+(w+d)*p.scale+3);
   if(plan.assets[i].category==='building'){
    const u=Math.abs(Math.cos(p.yaw*Math.PI/180)),v=Math.abs(Math.sin(p.yaw*Math.PI/180));
    world.obstacles.push([p.at[0],p.at[2],(w*u+d*v)*p.scale/2,(d*u+w*v)*p.scale/2]);
   }
  }
 }
 const page=html(world,geo,three);
 if(Buffer.byteLength(page)>16*1024*1024)throw Error('The scene exceeds 16 MiB. Split into smaller scenes.');
 fs.writeFileSync(path.join(root,'index.html'),page,{flag:'wx'});
 return {folder:root,checks,count:world.places.length};
}
function createHost(documents,signal,log,ready){
 const {BrowserWindow}=require('electron');
 const parent=path.join(documents,'Aster Studio',new Date().toISOString().slice(0,10)+'-'+randomUUID().slice(0,12));
 let view,folder;
 const closeView=()=>{if(view&&!view.isDestroyed())view.destroy();view=null;};
 signal.addEventListener('abort',closeView,{once:true});
 const timed=(promise,ms)=>{let timer;return Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Preview timeout')),ms);})]).finally(()=>clearTimeout(timer));};
 async function build(plan,pass){
  fs.mkdirSync(parent,{recursive:true});folder=path.join(parent,'v'+pass);
  const data=await buildFiles(folder,plan,signal,log);
  ready(folder,plan,pass);
  closeView();
  const v=view=new BrowserWindow({width:720,height:600,useContentSize:true,show:false,webPreferences:{sandbox:true,nodeIntegration:false,contextIsolation:true,backgroundThrottling:false,partition:'aster-review-'+randomUUID()}});
  v.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  v.webContents.on('will-navigate',e=>e.preventDefault());
  const session=v.webContents.session;
  session.setPermissionRequestHandler((a,b,cb)=>cb(false));
  session.webRequest.onBeforeRequest((d,cb)=>cb({cancel:!d.url.startsWith('file:')&&!d.url.startsWith('data:')}));
  try{await timed(v.loadFile(path.join(folder,'index.html'),{query:{inspect:'1'}}),20000);}
  catch(e){closeView();log('Vision','Preview could not load. Preserving files.');}
  return data;
 }
 async function frame(i,angle,id,n){
  signal.throwIfAborted();
  if(!view||view.isDestroyed())return null;
  const phase=n===5 ? .24 : n===6 ? .74 : 0;
  const result=await timed(view.webContents.executeJavaScript('window.plate('+Number(i)+','+Number(angle)+','+(n===4)+','+phase+')'),7000);
  if(!result?.image?.startsWith('data:image/jpeg;base64,')||result.contrast<36)return null;
  fs.writeFileSync(path.join(folder,id+'-view-'+n+'.jpg'),Buffer.from(result.image.split(',')[1],'base64'));
  return result;
 }
 function record(report){fs.writeFileSync(path.join(folder,'review.json'),JSON.stringify(report,null,2));}
 function checkpoint(item,pass){
  signal.throwIfAborted();
  const dir=path.join(parent,'designs-'+pass);
  fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(path.join(dir,item.id+'.json'),JSON.stringify(item,null,2),{flag:'wx'});
 }
 return {build,frame,record,closeView,checkpoint,parent};
}
module.exports={blender,verifyGLB,validateGeometry,buildFiles,createHost};

