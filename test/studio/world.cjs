'use strict';
function play(data){
 'use strict';
 const t=THREE,W=data.world,meshes=data.geometry;
 const $=id=>document.getElementById(id);
 const ren=new t.WebGLRenderer({antialias:true,powerPreference:'low-power',preserveDrawingBuffer:true});
 if(t.ColorManagement)t.ColorManagement.legacyMode=false;
 ren.outputEncoding=t.sRGBEncoding;ren.toneMapping=t.ACESFilmicToneMapping;ren.toneMappingExposure=.99;
 ren.shadowMap.enabled=true;ren.shadowMap.type=t.PCFSoftShadowMap;ren.shadowMap.autoUpdate=false;
 ren.setPixelRatio(Math.min(1.6,devicePixelRatio||1));ren.setSize(innerWidth,innerHeight);document.body.prepend(ren.domElement);
 const cam=new t.PerspectiveCamera(46,innerWidth/innerHeight,.009,16000), scene=new t.Scene(),world=new t.Group(),stage=new t.Group(),character=new t.Group();
 scene.add(world,stage,character);
 const tones={dawn:[0xffd6b2,0xffdcba,1.7],noon:[0xbadcf1,0xfff1db,1.94],dusk:[0xd89e85,0xffbe8f,1.72],night:[0x273856,0xb8ccff,.82]};
 const [sky,sun,intensity]=tones[W.time];
 const fill=new t.HemisphereLight(0xd7e9ff,0x988999,.68),key=new t.DirectionalLight(sun,intensity),rim=new t.DirectionalLight(0x98dfff,.3);
 const extent=Math.max(W.width,W.depth);
 key.position.set(extent*.55,extent*.77,extent*.34);key.castShadow=true;
 const shadow=key.shadow.camera,half=extent*.76;Object.assign(shadow,{left:-half,right:half,top:half,bottom:-half,near:.1,far:extent*3});shadow.updateProjectionMatrix();
 key.shadow.normalBias=.028;key.shadow.bias=-.00015;key.shadow.mapSize.set(2048,2048);
 rim.position.set(-11,7,-6);scene.add(fill,key,rim);
 const mats=new Map(),geo={};const vec=(x,y,z)=>new t.Vector3(x,y,z);
 function material(c,p){
  const k=[c,p?.roughness,p?.metalness].join('/');
  if(!mats.has(k))mats.set(k,new t.MeshStandardMaterial({color:c,roughness:p?.roughness??.68,metalness:p?.metalness??.07,emissive:!W.format&&['#ffcb76','#eab369','#ffaa44'].includes(c)?0xdb6522:0}));
  return mats.get(k);
 }
 for(const [kind,s] of Object.entries(meshes)){
  let g=new t.BufferGeometry();g.setAttribute('position',new t.Float32BufferAttribute(s.v,3));g.setIndex(s.f);
  if(kind!=='orb'&&!s.smooth)g=g.toNonIndexed();g.computeVertexNormals();geo[kind]=g;
 }
 const rad=Math.PI/180,batches=new Map(),matrix=new t.Matrix4(),temp=new t.Object3D();
 function set(o,p){
  o.position.fromArray(p.at);o.scale.fromArray(p.size);o.rotation.set(...p.rot.map(x=>x*rad),'XYZ');o.updateMatrix();
 }
 function add(shape,col,m,p,casts=true){
  const name=[shape,col,p?.roughness,p?.metalness,casts].join('/');if(!batches.has(name))batches.set(name,{casts,g:geo[shape],m:material(col,p),list:[]});
  batches.get(name).list.push(m.clone());
 }
 function paving(x,y,z,w,h,d,color){
  temp.rotation.set(0,0,0);temp.position.set(x,y,z);temp.scale.set(w,h,d);temp.updateMatrix();add('beam',color,temp.matrix,null,false);
 }
 const index=new Map(W.assets.map(a=>[a.id,a]));
 const players=[],figures=[],motion={elapsed:0,paused:false};
 function articulate(asset,parent,pose){
  const groups=new Map();
  for(const bone of asset.joints){
   const joint=new t.Group(),base=groups.get(bone.parent);
   const pivot=vec(...bone.pivot);
   joint.position.copy(pivot);if(base)joint.position.sub(base.pivot);
   (base?.joint||parent).add(joint);groups.set(bone.id,{joint,pivot,bone});
  }
  for(const p of asset.parts){
   const node=new t.Mesh(geo[p.shape],material(p.color,p));set(node,p);node.castShadow=node.receiveShadow=true;
   const base=groups.get(p.joint);
   if(base)node.position.sub(base.pivot);
   (base?.joint||parent).add(node);
  }
  const path=pose?.route||[];
  let length=0;
  const segments=path.map(([x,z],i)=>{
   const [a,b]=path[(i+1)%path.length],dx=a-x,dz=b-z,start=length;
   length+=Math.hypot(dx,dz);return {x,z,dx,dz,start,end:length};
  });
  return elapsed=>{
   for(const {bone:b,joint} of groups.values()){
    const phase=elapsed*Math.PI*2/b.period+b.phase*rad;
    joint.rotation[b.axis]=b.spin?phase:Math.sin(phase)*b.angle*rad;
   }
   if(length){
    const d=elapsed*pose.speed%length,s=segments.find(a=>a.end>d)||segments[0];
    const f=(d-s.start)/(s.end-s.start);
    parent.position.x=s.x+f*s.dx;parent.position.z=s.z+f*s.dz;
    parent.rotation.y=Math.atan2(s.dx,s.dz)+pose.yaw*rad;
   }
  };
 }
 for(const p of W.places){
  const local=new t.Object3D();local.position.fromArray(p.at);local.rotation.y=p.yaw*rad;local.scale.setScalar(p.scale);local.updateMatrix();
  const a=index.get(p.id);
  if(a.joints?.length||p.route?.length){world.add(local);players.push(articulate(a,local,p));figures.push(local);continue;}
  for(const item of a.parts){set(temp,item);add(item.shape,item.color,matrix.multiplyMatrices(local.matrix,temp.matrix),item,a.category!=='water');}
 }
 paving(0,W.format?-.095:-.13,0,W.width,.17,W.depth,W.ground||'#807578');
 for(const [x,z,w,d] of W.roads){
  paving(x,w>d?-.052:-.04,z,w,.08,d,'#343544');
  for(let i=-Math.max(w,d)/2+1;i<Math.max(w,d)/2;i+=3.6){
    if(W.roads.some(([cx,cz,rw,rd])=>(rw>rd)!==(w>d)&&Math.abs(x+(w>d?i:0)-cx)<rw/2+.8&&Math.abs(z+(w>d?0:i)-cz)<rd/2+.8))continue;
    paving(x+(w>d?i:0),.004,z+(w>d?0:i),w>d?1.7:.09,.008,w>d?.09:1.7,'#e2bc7a');}
 }
 for(const {g,m,list,casts} of batches.values()){
  const batch=new t.InstancedMesh(g,m,list.length);list.forEach((mat,i)=>batch.setMatrixAt(i,mat));batch.instanceMatrix.needsUpdate=true;batch.frustumCulled=false;batch.castShadow=casts;batch.receiveShadow=true;world.add(batch);
 }
 const cast=new t.MeshBasicMaterial({color:0x211c2b,transparent:true,opacity:.23,depthWrite:false});
 const disc=new t.CircleGeometry(1,30);
 function contact(group,x,z,w,h){
  const o=new t.Mesh(disc,cast);o.rotation.x=-Math.PI/2;o.scale.set(w,h,1);o.position.set(x,.014,z);group.add(o);
 }
 for(const o of W.obstacles)contact(world,o[0],o[1],o[2]*1.18,o[3]*1.17);
 const joints={};
 function single(asset,target,rig=false){
  for(const p of asset.parts){
   const o=new t.Mesh(geo[p.shape],material(p.color,p));set(o,p);
   if(rig&&p.joint){
    if(!joints[p.joint]){const j=joints[p.joint]=new t.Group();j.position.y=p.joint[0]==='a'?1.28:.82;target.add(j);}
    o.position.y-=joints[p.joint].position.y;joints[p.joint].add(o);
   }else target.add(o);
  }
 }
 const hero=W.assets.find(a=>a.kind==='person');
 if(hero){single(hero,character,true);contact(character,0,0,.41,.28);}
 let yaw=.52,pitch=.41,range=10,focus=vec(0,0,0),i=0,walk=false,phase=0,time=0;
 const start=W.spawn,held=new Set(),cursor={active:false},aim=new t.Vector3();
 function free(x,z){return Math.abs(x)<W.width/2-.4&&Math.abs(z)<W.depth/2-.4&&!W.obstacles.some(o=>Math.abs(x-o[0])<o[2]+.34&&Math.abs(z-o[1])<o[3]+.34);}
 function spawn(){
  for(let r=0;r<Math.max(W.width,W.depth);r+=.5)for(let n=0;n<36;n++){
   const x=start[0]+Math.cos(n*.175)*r,z=start[1]+Math.sin(n*.175)*r;
   if(free(x,z)){character.position.set(x,0,z);return;}
  }
 }
 spawn();
 let posing=null,inspectingFrame=false;
 const travels=!!W.places.some(p=>p.route?.length>1);
 function inspect(n,angle,detail=false){
  walk=false;held.clear();i=n;world.visible=n===-1;stage.visible=n!==-1;character.visible=false;
  while(stage.children.length)stage.remove(stage.children[0]);const a=W.assets[n];
  scene.background=new t.Color(a?0xd2d6da:sky);
  scene.fog=a?null:new t.Fog(sky,Math.max(24,extent*1.15),Math.max(120,extent*3.3));
  key.color.set(a?0xfff5e8:sun);key.intensity=a?1.8:intensity;
  key.castShadow=!a;ren.shadowMap.needsUpdate=true;
  posing=null;
  if(a?.joints?.length)posing=articulate(a,stage);
  else if(a)single(a,stage);
  const bounds=new t.Box3();
  const castView=!a&&W.format&&figures.length===W.places.length&&figures.length<=6;
  if(a)bounds.setFromObject(stage);
  else if(castView){
   players.forEach(apply=>apply(inspectingFrame&&travels?0:motion.elapsed));
   for(const f of figures)bounds.expandByObject(f);
  }else bounds.setFromCenterAndSize(vec(0,2,0),vec(W.width,12,W.depth));
  const close=detail&&a?.detailCount>0;
  if(close){bounds.makeEmpty();for(const mesh of stage.children.slice(-a.detailCount))bounds.expandByObject(mesh);}
  $('detail').hidden=!a?.detailCount;
  if(players.length)$('motion').hidden=!!a&&!a.joints?.length;
  const size=bounds.getSize(new t.Vector3());bounds.getCenter(focus);
  range=(a?size.length()*.59:castView?Math.max(size.y*.71,size.x*.64/cam.aspect,size.z*.6):Math.max(W.width,W.depth)*.522)/Math.sin(23*rad)/((castView&&!a)?1:Math.min(1,cam.aspect));
  yaw=angle??(castView ? .18 : .57);pitch=close ? .34 : a ? .12 : castView ? .14 : .63;
  $('label').textContent=a?a.id.replace(/_/g,' '):W.title;
  $('status').textContent=a?(n+1)+' / '+W.assets.length+'     '+a.parts.length+' components':W.places.length+' placements';
  if(close){$('status').textContent='Detail / '+a.detailCount+' custom parts';range*=1.17;}
  if($('identity'))$('identity').value=String(n);
  if($('passport')){
   const r=W.passports?.[n];$('passport').hidden=!r;
   if(r)$('passport').textContent=r.origin+' / '+r.model+'\n'+r.joints+' bones / '+r.instances+' placed / '+r.triangles.toLocaleString()+' triangles\nShape '+r.shapeId.slice(0,12)+' / Asset '+r.digest.slice(0,12)+(r.parent?'\nPrevious '+r.parent.slice(0,12):'')+(r.alignments?'\n'+r.alignments+' contact adjustments':'');
  }
  $('walk').textContent='Explore';render(0);
 }
 function explore(){
  if(walk){inspect(-1);return;}
  inspect(-1);walk=true;scene.fog=new t.Fog(sky,16,Math.max(70,extent));character.visible=!!hero;yaw=0;pitch=.18;range=5.4;
  $('label').textContent=W.title;$('walk').textContent='Overview';$('status').textContent='Arrows or WASD to move   /   Shift to run';
 }
 function render(dt){
  if(!motion.paused)motion.elapsed+=dt;
  if(stage.visible)posing?.(motion.elapsed);
  else if(players.length){
   for(const apply of players)apply(motion.elapsed);
   if(!walk&&!inspectingFrame&&figures.length===W.places.length&&figures.length<=6){
    const cx=figures.reduce((s,f)=>s+f.position.x,0)/figures.length;
    const cz=figures.reduce((s,f)=>s+f.position.z,0)/figures.length;
    // Allow movement inside the frame. Follow smoothly outside its center.
    const distance=Math.hypot(cx-focus.x,cz-focus.z);
    const follow=travels?Math.max(0,1-range*.065/Math.max(.001,distance)):1;
    focus.x+=(cx-focus.x)*follow;focus.z+=(cz-focus.z)*follow;
   }
   if(!motion.paused)ren.shadowMap.needsUpdate=true;
  }
  if(walk){
   let f=Number(held.has('ArrowUp')||held.has('KeyW'))-Number(held.has('ArrowDown')||held.has('KeyS')),
       s=Number(held.has('ArrowRight')||held.has('KeyD'))-Number(held.has('ArrowLeft')||held.has('KeyA'));
   const amount=Math.hypot(f,s),speed=(held.has('ShiftLeft')?6:2.8)*dt/Math.max(1,amount),p=character.position;
   const dx=(s*Math.cos(yaw)-f*Math.sin(yaw))*speed,dz=(-s*Math.sin(yaw)-f*Math.cos(yaw))*speed;
   if(free(p.x+dx,p.z))p.x+=dx;if(free(p.x,p.z+dz))p.z+=dz;
   if(amount){phase+=speed*3.2;character.rotation.y=Math.atan2(dx,dz);}
   for(const [k,j] of Object.entries(joints))j.rotation.x=amount?Math.sin(phase)*.54*((k==='aR'||k==='lL')?1:-1):0;
   focus.copy(p);focus.y=1.34;
  }
  let r=range;
  if(walk&&hero)for(let v=.4;v<range;v+=.22)if(!free(focus.x+v*Math.sin(yaw),focus.z+v*Math.cos(yaw))){r=Math.max(.38,v-.26);break;}
  if(walk&&!hero)r=.02;
  aim.set(Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),Math.cos(yaw)*Math.cos(pitch));
  const near=walk ? .065 :Math.max(.001,r*(r>180 ? .14 : .025));if(near!==cam.near){cam.near=near;cam.far=Math.max(420,extent*4,r*4);cam.updateProjectionMatrix();}
  cam.position.copy(focus).addScaledVector(aim,r);cam.lookAt(focus);ren.render(scene,cam);
 }
 function advance(k){inspect((i+k+W.assets.length)%W.assets.length);}
 $('detail').onclick=()=>inspect(i,.45,true);$('world').onclick=()=>inspect(-1);$('walk').onclick=explore;$('prev').onclick=()=>advance(-1);$('next').onclick=()=>advance(1);
 onkeydown=e=>{if(e.code==='Space'&&!e.repeat){e.preventDefault();explore();return;}if(!walk&&['ArrowLeft','ArrowRight'].includes(e.code))advance(e.code==='ArrowLeft'?-1:1);held.add(e.code);};
 onkeyup=e=>held.delete(e.code);onblur=()=>held.clear();
 ren.domElement.onpointerdown=e=>{cursor.active=true;cursor.x=e.clientX;cursor.y=e.clientY;ren.domElement.setPointerCapture(e.pointerId);};
 ren.domElement.onpointermove=e=>{if(cursor.active){yaw-=(e.clientX-cursor.x)*.008;pitch=Math.max(-.29,Math.min(1.46,pitch+(e.clientY-cursor.y)*.007));cursor.x=e.clientX;cursor.y=e.clientY;}};
 ren.domElement.onlostpointercapture=ren.domElement.onpointerup=()=>cursor.active=false;
 ren.domElement.onwheel=e=>{range=Math.min(8500,Math.max(.035,range*Math.exp(e.deltaY*.001)));};
 onresize=()=>{cam.aspect=innerWidth/innerHeight;cam.updateProjectionMatrix();ren.setSize(innerWidth,innerHeight);};
 window.plate=(n,angle,detail=false,phase=0)=>{
  const period=W.assets[n]?.joints?.find(b=>b.angle||b.spin)?.period||1;
  motion.elapsed=Number.isFinite(phase)?phase*period:0;
  inspectingFrame=true;try{inspect(n,angle,detail);}finally{inspectingFrame=false;}const canvas=document.createElement('canvas');canvas.width=360;canvas.height=300;
  const g=canvas.getContext('2d');g.drawImage(ren.domElement,0,0,360,300);
  const px=g.getImageData(0,0,360,300).data;let change=0;
  for(let j=0;j<px.length;j+=16)if(Math.abs(px[j]-px[0])+Math.abs(px[j+1]-px[1])+Math.abs(px[j+2]-px[2])>22)change++;
  return {image:canvas.toDataURL('image/jpeg',.85),contrast:change};
 };
 if(W.passports){
  const select=$('identity');
  select.hidden=false;select.add(new Option('Entire scene','-1'));
  W.assets.forEach((a,n)=>select.add(new Option(a.id.replace(/_/g,' '),String(n))));
  select.onchange=()=>{inspect(+select.value);select.blur();};
  if(players.length){
   const button=$('motion');button.hidden=false;button.onclick=()=>{
    motion.paused=!motion.paused;button.textContent=motion.paused?'Play':'Pause';button.blur();
   };
  }
 }
 inspect(W.layout==='exhibit'||W.format&&W.assets.length===1&&!travels?0:-1);
 function frame(tick){if(!document.hidden&&(walk||cursor.active||tick-time>=(players.length&&!motion.paused?28:65))){render(Math.min(.12,(tick-time)/1000));time=tick;}requestAnimationFrame(frame);}
 if(!location.search.includes('inspect'))requestAnimationFrame(frame);
}
function html(world,geometry,three){
 const src=JSON.stringify({world,geometry}).replace(/</g,'\\u003c');
 return '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src '+ "'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'none'"+'"><title>Aster | '+world.title.replace(/[&<>]/g,' ')+'</title>'+
 '<style>*{box-sizing:border-box}body{margin:0;overflow:hidden;background:#161923;color:white;font:14px system-ui}canvas{display:block;touch-action:none;cursor:grab}aside,nav{position:fixed;z-index:1;background:#121724ed;padding:12px;border:1px solid #ffffff32;border-radius:14px}aside{top:14px;left:14px;max-width:87%;pointer-events:none}small{color:#a1edda}strong{display:block;font:600 21px Georgia,serif;margin:4px 0}nav{bottom:15px;left:50%;transform:translateX(-50%);white-space:nowrap;padding:6px}button{padding:10px;color:#eee;border:0;background:none;cursor:pointer}button:hover,#walk{color:#102421;background:#99ebd6;border-radius:9px}</style>'+
 '<style>#passport{white-space:pre-line;font:12px/1.55 system-ui;color:#b6e4db;margin-top:6px}#identity{background:#202939;color:#d5fff5;border:0;border-radius:6px;padding:7px;max-width:180px}nav{max-width:93vw;overflow:auto}button:focus-visible,select:focus-visible{outline:2px solid #a1edda}</style>'+
 '<body><aside><small>ASTER / '+(world.format?'ORIGINALS ONLY':'BUILT-IN KIT')+'</small><strong id="label"></strong><span id="status"></span><div hidden id="passport"></div></aside><nav><select aria-label="Asset passports" id="identity" hidden></select><button id="prev">Prev</button><button id="next">Next asset</button><button id="detail" hidden>Detail</button><button id="world">World</button><button id="motion" hidden>Pause</button><button id="walk">Explore</button></nav><script>'+
 three.replace(/<\\?\/script/gi,'<\\/script')+'\n<\/script><script>('+play.toString()+')('+src+');<\/script></body></html>';
}
module.exports={html};

