'use strict';
const crypto=require('node:crypto'),surface=require('./surface.cjs');
const format='original-1',hash=x=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
const fail=s=>{throw Error(s);};
const text=(x,n=300)=>String(x??'').replace(/[\x00-\x1f<>]/g,' ').trim().slice(0,n);
function id(x){return typeof x==='string'&&/^[a-z][a-z0-9_-]{0,23}$/.test(x)&&!/^(?:world|constructor|prototype|nul|con|prn|aux|com\d|lpt\d)$/.test(x)?x:fail('Invalid id. Lowercase ASCII, max 24 characters, no reserved names');}
const num=(x,lo=-256,hi=256)=>Number.isFinite(x)&&x>=lo&&x<=hi?x:fail('Expected number from '+lo+' to '+hi);
const int=(x,lo,hi)=>Number.isInteger(x)?num(x,lo,hi):fail('Whole numbers required');
const list=(x,min,max,label)=>Array.isArray(x)&&x.length>=min&&x.length<=max?x:fail('Expected '+min+'..'+max+' entries for '+label);
const vec=(v,lo,hi)=>list(v,3,3,'vector').map(x=>num(x,lo,hi));
const pick=(x,values)=>values.includes(x)?x:fail('Use one of '+values.join(', '));
const col=x=>typeof x==='string'&&/^#[a-f0-9]{6}$/i.test(x)?x.toLowerCase():fail('Use #RRGGBB');
const cats=['person','animal','vehicle','building','plant','prop','terrain','water','road','boat'];
// Only a translation path consumes speed. A joint can animate in place.
function routeSpeed(value){
 if(typeof value==='string'&&value.length<=36&&/^\s*(?:\d+(?:\.\d+)?|\.\d+)\s*(?:m\/s)?\s*$/i.test(value))
  value=Number(value.replace(/m\/s/i,'').trim());
 return Number.isFinite(value)&&value>=.01&&value<=70?value:null;
}
function speedError(name){
 const e=Error('Invalid route speed for '+id(name)+'. A moving asset needs 0.01 to 70 m/s. A stationary asset needs an empty route.');
 e.code='ASTER_ROUTE_SPEED';e.asset=name;return e;
}
function specification(v){
 if(!v||typeof v!=='object')fail('Missing asset specification');
 const poses=list(v.poses??(v.at?[[...v.at,v.yaw||0,1]]:null),1,160,'poses').map(p=>{
  list(p,3,5,'[x,y,z,yaw,scale]');
  return [...vec(p.slice(0,3),-1200,1200),num(p[3]??0,-360,360),num(p[4]??1,.01,12)];
 });
 const category=pick(v.category,cats);
 const route=list(v.route??[],0,40,'route').map(p=>list(p,2,2,'[x,z]').map(k=>num(k,-1200,1200)));
 if(route.length===1)fail('Motion needs at least two path points');
 if(route.length&&poses.length!==1)fail('One moving instance per asset. Use one pose at its start.');
 if(route.length&&route.some((p,i)=>Math.hypot(p[0]-route[(i+1)%route.length][0],p[1]-route[(i+1)%route.length][1])<.02))fail('Keep consecutive route points distinct. The route closes automatically.');
 if(route.length){poses[0][0]=route[0][0];poses[0][2]=route[0][1];}
 const design=text(v.design,1500);if(!design)fail('Missing specific design instructions for '+v.id);
 const estimate=category==='person'?Number(design.match(/\b(\d\.\d{1,3})\s*m(?:et(?:er|re)s?)?\s+tall\b/i)?.[1]):null;
 const height=v.height==null?(estimate>=.4&&estimate<=3?estimate:null):num(v.height,.01,512);
 const speed=route.length?routeSpeed(v.speed??1.2):0;
 if(speed===null)throw speedError(v.id);
 return {id:id(v.id),category,design,poses,route,height,speed,reuse:v.reuse===true};
}
function manifest(x){
 const assets=list(x.assets,1,64,'asset briefs').map(specification);
 if(x.assets.some(a=>a.kind||a.parts))fail('Design briefs only. Geometry is authored separately.');
 if(new Set(assets.map(a=>a.id)).size!==assets.length)fail('Use unique asset IDs');
 if(assets.reduce((s,a)=>s+a.poses.length,0)>1800)fail('Too many placements for one scene');
 return {title:text(x.title,80)||'Untitled',style:text(x.style,380),time:pick(x.time||'dusk',['dawn','noon','dusk','night']),ground:col(x.ground||'#5b5f61'),assets};
}
function rigOf(raw){
 const ids=new Set();
 return list(raw??[],0,48,'joints').map(j=>{
  const key=id(j?.id),parent=j.parent||'';
  if(ids.has(key)||parent&&!ids.has(parent))fail('Use unique joint IDs, with parents first');
  ids.add(key);
  return {id:key,parent,pivot:vec(j.pivot),axis:pick(j.axis,['x','y','z']),angle:num(j.angle,-360,360),phase:num(j.phase??0,-720,720),period:num(j.period??1,.25,120),spin:j.spin===true};
 });
}
const basic=['orb','box','beam','cone','tube','ring'];
const {radius,extent}=require('./radii.cjs');
function component(p,joints,limit){
 if(!p||typeof p!=='object'||Array.isArray(p))fail('Each part must be an object.');
 const xyz=(v,dimension=false)=>{list(v,3,3,'vector');return v.map((x,i)=>{const half=i===1?256:limit;return dimension?num(x,.0001,half*2):num(x,-half,half);});};
 // Some local models use the beam label for an explicit swept path.
 // Honor validated vertices instead of silently creating a unit box at the origin.
 const type=p.shape==='beam'&&p.points!==undefined?'sweep':p.shape;
 const shape=pick(type,[...basic,'loft','sweep','mesh']);
 if(p.points!==undefined&&shape!=='sweep')fail('Use sweep for path points.');
 const part={shape,at:xyz(p.at??[0,0,0]),size:basic.includes(shape)?xyz(p.size??[1,1,1],true):vec(p.size??[1,1,1],.0001,512),rot:vec(p.rot??[0,0,0],-360,360),color:col(p.color),
  roughness:num(p.roughness??.6,0,1),metalness:num(p.metalness??0,0,1),joint:p.joint||''};
 if(part.joint&&!joints.some(j=>j.id===part.joint))fail('Unknown joint '+text(part.joint,30));
 if(shape==='loft'){
  part.rings=list(p.rings,2,64,'rings').map((r,i,rows)=>{
   list(r,3,5,'ring [y,rx,rz,x,z]');
   return [num(r[0]),radius('loft',rows,i,1,limit),radius('loft',rows,i,2,limit),num(r[3]??0,-limit,limit),num(r[4]??0,-limit,limit)];
  });
 }else if(shape==='sweep')part.points=list(p.points,2,64,'curve points').map((r,i,rows)=>{
  list(r,4,4,'curve [x,y,z,radius]');return [...xyz(r.slice(0,3)),radius('sweep',rows,i,3)];
 });
 else if(shape==='mesh'){
  part.vertices=list(p.vertices,3,1200,'vertices').map(v=>xyz(v));
  part.faces=list(p.faces,1,2400,'triangles').map(t=>list(t,3,3,'triangle').map(v=>int(v,0,part.vertices.length-1)));
 }
 if(shape==='loft'||shape==='sweep')part.sides=int(p.sides??16,5,36);
 return part;
}
function body(x,category){
 if(x.kind&&x.kind!=='custom'||x.kit||x.template)fail('Original geometry required. No kits.');
 const joints=rigOf(x.joints),parts=list(x.parts,1,256,'parts').map((p,i)=>{
  try{return component(p,joints,extent(category));}catch(e){e.part=i+1;e.message='Part '+(i+1)+' / '+e.message;throw e;}
 });
 if(joints.some(j=>!joints.some(k=>k.parent===j.id)&&!parts.some(p=>p.joint===j.id)))fail('Each terminal joint must drive a part');
 let faces=0;
 for(const [i,p] of parts.entries()){
  try{faces+=basic.includes(p.shape)?(p.shape==='orb'?288:128):surface.make(p).f.length/3;}catch(e){e.message='Part '+(i+1)+' / '+e.message;throw e;}
  if(faces>115000)fail('Asset is too dense. Reduce radial segments or split components.');
 }
 return {parts,joints};
}
// Remove paint, joint labels and array order when comparing silhouettes.
function signature(parts){
 const forms=parts.map(({color,metalness,roughness,joint,...form})=>JSON.stringify(form)).sort();
 return hash(forms);
}
function asset(spec,raw,model,prior=null){
 const b=body(raw,spec.category),shapeId=signature(b.parts),digest=hash(b);
 const parent=prior?.passport?.digest||'';
 const meta={id:spec.id,category:spec.category,design:spec.design,poses:spec.poses,route:spec.route,speed:spec.speed,height:spec.height??null};
 const passport={digest,shapeId,model:text(model,100)||'Local model',parent,
  origin:!parent?'authored':parent===digest?'reused':prior.passport.shapeId===shapeId&&hash(prior.joints)===hash(b.joints)?'restyled':'revised'};
 if(passport.origin==='reused')passport.model=prior.passport.model;
 return {...meta,kind:'custom',...b,passport};
}
function validate(plan){
 if(plan?.format!==format)fail('Original scene format required');
 const clean=manifest({...plan,assets:plan.assets.map(({kind,parts,...a})=>a)});
 const seen=new Map();let parts=0,cost=0,bones=0,faces=0;
 const assets=clean.assets.map((spec,i)=>{
  const raw=plan.assets[i],pass=raw.passport;
  if(raw.kind!=='custom'||!pass)fail('Untrusted geometry for '+spec.id);
  const a=asset(spec,raw,pass.model);
  if(a.passport.digest!==pass.digest||a.passport.shapeId!==pass.shapeId)fail('Geometry changed for '+spec.id);
  if(seen.has(pass.shapeId))fail('Duplicate shape '+spec.id+' and '+seen.get(pass.shapeId)+'. Change the silhouette or share placements.');
  seen.set(pass.shapeId,a.id);
  const parent=pass.parent||'';
  if(parent&&!/^[a-f0-9]{64}$/.test(parent))fail('Invalid parent');
  a.passport.parent=parent;a.passport.origin=pick(pass.origin,['authored','revised','restyled','reused']);
  if((pass.origin==='authored')!==!parent||(pass.origin==='reused')!==(parent===pass.digest))fail('Inconsistent lineage');
  parts+=a.parts.length;cost+=a.parts.length*a.poses.length;bones+=a.joints.length*a.poses.length;
  for(const p of a.parts)faces+=basic.includes(p.shape)?(p.shape==='orb'?288:128):surface.make(p).f.length/3;
  if(parts>4096||cost>65000||bones>600||faces>950000||JSON.stringify(a).length>750000)fail('Scene budget exceeded. Reduce complexity or split into districts.');
  return a;
 });
 const out={format,title:clean.title,style:clean.style,time:clean.time,ground:clean.ground,layout:'stage',assets};
 if(JSON.stringify(out).length>4000000)fail('Scene exceeds local export size limit');
 return out;
}
// Bound authored landscape geometry after applying local scale and rotation.
function landscapeBounds(a){
 if(extent(a.category)===256)return;
 const {bounds}=require('./contact.cjs');
 let box;
 for(const p of a.parts){
  const custom=!basic.includes(p.shape);
  const b=bounds(p,custom?{[p.shape]:surface.make(p)}:{});
  if(!box)box=b;else box.union(b);
 }
 const {min,max}=box;
 if(Math.max(Math.abs(min.x),Math.abs(max.x),Math.abs(min.z),Math.abs(max.z))>2400.001)
  fail('Landscape extends beyond 2400 m from its local center. Use metres, omit redundant size multipliers and split large regions.');
 if(a.category==='water'&&Math.max(max.x-min.x,max.z-min.z)>80&&
    !/\b(waterfalls?|falls|cascade|fountain|tsunami|vertical|underwater|cross.section|cutaway)\b/i.test(a.design)&&
    !(a.height>3)&&Math.max(Math.abs(min.y),Math.abs(max.y))>3){
  const e=Error('Wide surface water spans y='+min.y.toFixed(2)+' to '+max.y.toFixed(2)+' m. Y is elevation, X and Z are horizontal. Model only the thin surface near local Y=0. Keep the full shoreline dimensions.');
  e.code='ASTER_WATER_PLANE';throw e;
 }
}
function assemble(raw){
 const plan=validate(raw),surfaces={},places=[],obstacles=[];
 let width=12,depth=12;
 const cover=(x,z,pad=5)=>{width=Math.max(width,2*(Math.abs(x)+pad));depth=Math.max(depth,2*(Math.abs(z)+pad));};
 const assets=plan.assets.map(a=>{
  const parts=a.parts.map(p=>{
   if(basic.includes(p.shape))return p;
   const g=surface.make(p),key='geometry_'+hash(g).slice(0,24);
   surfaces[key]=g;
   const {rings,vertices,faces,points,sides,...base}=p;
   return {...base,shape:key};
  });
  for(const [x,y,z,yaw,scale] of a.poses){
   const pad=Math.max(1,...a.parts.map(p=>Math.max(Math.abs(p.at[0]),Math.abs(p.at[2]))+Math.max(p.size[0],p.size[2])/2))*scale;
   cover(x,z,pad+3);
   places.push({id:a.id,at:[x,y,z],yaw,scale,route:a.route,speed:a.speed});
  }
  for(const [x,z] of a.route)cover(x,z);
  const {poses,design,route,speed,...other}=a;
  const obj={...other,parts,detailCount:0};
  const fit=require('./contact.cjs').fit(obj,surfaces);
  if(extent(a.category)>256){
   const [[x0,,z0],[x1,,z1]]=fit.bounds;
   for(const [x,,z,yaw,scale] of a.poses){
    const theta=yaw*Math.PI/180,cos=Math.abs(Math.cos(theta)),sin=Math.abs(Math.sin(theta));
    const dx=Math.max(Math.abs(x0),Math.abs(x1))*scale,dz=Math.max(Math.abs(z0),Math.abs(z1))*scale;
    width=Math.max(width,2*(Math.abs(x)+cos*dx+sin*dz+3));
    depth=Math.max(depth,2*(Math.abs(z)+sin*dx+cos*dz+3));
   }
  }
  if(a.height){
   const ratio=a.height/(fit.bounds[1][1]-fit.bounds[0][1]);
   if(ratio>=.6&&ratio<=1.65){
    for(const p of places)if(p.id===a.id)p.scale*=ratio;
    fit.scale=ratio;
   }else fit.issues.push(a.id+' / actual height is too far from model design height '+a.height+' m. Check dimensions.');
  }
  return {...obj,fit};
 });
 return {title:plan.title,layout:'stage',format,time:plan.time,ground:plan.ground,assets,places,surfaces,roads:[],width,depth,spawn:[0,Math.max(2,depth*.32)],obstacles};
}
module.exports={format,body,asset,landscapeBounds,manifest,validate,assemble,signature,hash,cats,routeSpeed,speedError};

