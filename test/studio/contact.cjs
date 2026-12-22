'use strict';
// Rigid assembly only. Never invent or rescale an authored part. Work on the
// compiled layout so plan.json remains the model's unaligned geometry.
const T=require('../../vendor/three.min.js'),rad=Math.PI/180;
function bounds(p,surfaces){
 const surface=surfaces[p.shape];
 const b=new T.Box3();
 if(surface){
  for(let i=0;i<surface.v.length;i+=3)b.expandByPoint(new T.Vector3().fromArray(surface.v,i));
 }else{
  b.setFromCenterAndSize(new T.Vector3(),new T.Vector3(1,1,1));
 }
 const m=new T.Object3D();
 m.position.fromArray(p.at);m.rotation.set(...p.rot.map(x=>x*rad),'XYZ');m.scale.fromArray(p.size);m.updateMatrix();
 return b.applyMatrix4(m.matrix);
}
function gap(a,b){
 return ['x','y','z'].map(k=>a.min[k]>b.max[k]?a.min[k]-b.max[k]:a.max[k]<b.min[k]?a.max[k]-b.min[k]:0);
}
function fit(a,surfaces){
 const boxes=a.parts.map(p=>bounds(p,surfaces)),frame=new T.Box3();
 boxes.forEach(b=>frame.union(b));
 const height=frame.max.y-frame.min.y;
 const moves=[],issues=[];
 const all=a.parts.map((_,i)=>i);
 const actors=['person','animal'].includes(a.category);
 function shift(indices,delta,reason,rig=[]){
  const d=new T.Vector3(...delta);
  for(const i of indices){
   a.parts[i].at=a.parts[i].at.map((n,k)=>n+delta[k]);
   boxes[i].translate(d);
  }
  for(const j of rig)j.pivot=j.pivot.map((n,k)=>n+delta[k]);
  moves.push({indices,delta,reason,joints:rig.map(j=>j.id)});
 }
 const size=i=>boxes[i].getSize(new T.Vector3()).length();
 // Connect independent pieces on each rigid bone, preserving the artist's
 // local offsets for already touching clusters. No name-based anatomy.
 function join(indices){
  if(indices.length<2)return;
  const connected=[],pool=new Set(indices);
  const collect=start=>{
   const group=[start];pool.delete(start);
   for(let k=0;k<group.length;k++)for(const i of pool){
    if(Math.hypot(...gap(boxes[group[k]],boxes[i]))<1e-6){group.push(i);pool.delete(i);}
   }
   connected.push(group);
  };
  while(pool.size)collect(pool.values().next().value);
  const weight=g=>g.reduce((s,i)=>s+size(i)**2,0);
  connected.sort((a,b)=>weight(b)-weight(a));
  const core=connected.shift();
  while(connected.length){
   let shortest=Infinity,target,move;
   for(const candidate of connected)for(const i of core)for(const k of candidate){
    const delta=gap(boxes[i],boxes[k]),length=Math.hypot(...delta);
    if(length<shortest){
     shortest=length;target=candidate;
     const overlap=Math.min(height*.003,Math.min(size(i),size(k))*.075);
     move=delta.map(x=>x?x+Math.sign(x)*overlap:0);
    }
   }
   if(shortest>Math.min(.38,.19*height)){
    issues.push(a.id+' / disconnected group at part '+(target[0]+1)+', gap '+shortest.toFixed(3)+' m exceeds alignment allowance');break;
   }
   if(shortest>1e-6)shift(target,move,'component contact');
   core.push(...target);connected.splice(connected.indexOf(target),1);
  }
 }
 if(actors&&height>.01){
  const fixed=all.filter(i=>!a.parts[i].joint);
  join(fixed);
  for(const bone of a.joints){
   const group=all.filter(i=>a.parts[i].joint===bone.id);
   join(group);
   const anchors=bone.parent?all.filter(i=>a.parts[i].joint===bone.parent):fixed;
   if(!anchors.length||!group.length)continue;
   let best=Infinity,delta;
   for(const i of anchors)for(const k of group){
    const d=gap(boxes[i],boxes[k]),len=Math.hypot(...d);
    if(len<best){best=len;delta=d;}
   }
   if(best>height*.07)issues.push(a.id+' / '+bone.id+' has no physical contact with its parent at rest, gap '+best.toFixed(3)+' m.');
   else if(best>.00001&&!a.joints.some(j=>j.parent===bone.id)){
    shift(group,delta.map(x=>x+Math.sign(x)*height*.003),'joint contact',[bone]);
   }
  }
  const bottom=Math.min(...boxes.map(b=>b.min.y));
  if(Math.abs(bottom)>.001&&Math.abs(bottom)<height*.25)shift(all,[0,-bottom,0],'ground contact',a.joints);
 }
 // Flag separated rigid components without translating the model's geometry.
 if(['boat','vehicle'].includes(a.category)&&boxes.length>1){
  const reached=new Set([0]);
  for(const i of reached)for(let j=0;j<boxes.length;j++){
   if(!reached.has(j)&&Math.hypot(...gap(boxes[i],boxes[j]))<=.005)reached.add(j);
  }
  // Check the lower supporting footprint on long boats. Do not
  // stretch the mesh or declare the heuristic a measured physical failure.
  if(a.category==='boat'&&height>0){
   const low=new T.Box3(),axis=frame.max.z-frame.min.z>frame.max.x-frame.min.x?'z':'x';
   const span=b=>b.max[axis]-b.min[axis];
   for(const b of boxes)if(b.min.y<=frame.min.y+height*.18)low.union(b);
   if(!low.isEmpty()&&span(low)<span(frame)*.55)issues.push(a.id+' / Check hull support. Base spans '+span(low).toFixed(2)+' m along '+axis+' for an overall span of '+span(frame).toFixed(2)+' m. Verify loft radii and contact with the deck.');
  }
  const detached=all.filter(i=>!reached.has(i)&&!a.parts[i].joint);
  if(detached.length)issues.push(a.id+' / possible disconnected parts '+detached.slice(0,8).map(i=>i+1).join(', ')+'. Inspect contacts against the first component.');
 }
 const result=new T.Box3();boxes.forEach(b=>result.union(b));
 return {moves,issues,bounds:[result.min.toArray(),result.max.toArray()]};
}
module.exports={fit,bounds};

