'use strict';
// Model-authored profiles, tubular sweeps and triangle cages. Coordinates use Y up.
const sub=(a,b)=>a.map((x,i)=>x-b[i]);
const cross=([x,y,z],[a,b,c])=>[y*c-z*b,z*a-x*c,x*b-y*a];
function unit(a){
 const n=Math.hypot(...a);
 if(n<1e-7)throw Error('Degenerate curve segment or face');
 return a.map(x=>x/n);
}
function make(p){
 const vertices=[],triangles=[];
 const add=(...v)=>vertices.push(v);
 const triangle=(a,b,c)=>{
  if(!vertices[a]||!vertices[b]||!vertices[c])throw Error('Triangle index out of bounds');
  const ab=sub(vertices[b],vertices[a]),ac=sub(vertices[c],vertices[a]);
  // Measure collinearity independently of the section size.
  if(!(Math.hypot(...cross(ab,ac))>1e-8*Math.hypot(...ab)*Math.hypot(...ac)))throw Error('Degenerate curve segment or face');
  triangles.push(a,b,c);
 };
 if(p.shape==='mesh'){
  vertices.push(...p.vertices);
  for(const f of p.faces)triangle(...f);
 }else{
  const n=p.sides;
  // Keep the normal continuous around bends. Caps have their own centers.
  const profile=p.shape==='loft',rows=profile?p.rings:p.points;
  const starts=[],tips=[];
  let normal;
  for(let k=0;k<rows.length;k++){
   const row=rows[k];
   let center,u,v;
   if(profile){
    const [y,rx,rz,x=0,z=0]=row;
    if(k&&y<=rows[k-1][0])throw Error('Loft rings must rise in Y');
    center=[x,y,z];u=[rx,0,0];v=[0,0,-rz];
   }else{
    center=row.slice(0,3);
    const axis=unit(sub(rows[Math.min(rows.length-1,k+1)].slice(0,3),rows[Math.max(0,k-1)]));
    if(!normal||Math.abs(normal.reduce((s,x,i)=>s+x*axis[i],0))>.999)normal=Math.abs(axis[1])<.96?[0,1,0]:[1,0,0];
    const binormal=unit(cross(axis,normal));normal=unit(cross(binormal,axis));
    u=normal.map(x=>row[3]*x);v=binormal.map(x=>row[3]*x);
   }
   const tip=profile?row[1]===0&&row[2]===0:row[3]===0;
   if(tip&&k!==0&&k!==rows.length-1)throw Error('Only end sections may taper to a point');
   if(tip&&tips[k-1])throw Error('A curve needs at least one nonzero section');
   starts.push(vertices.length);tips.push(tip);
   if(tip)add(...center);
   else for(let j=0;j<n;j++){
    const phase=j*Math.PI*2/n;
    add(...center.map((x,i)=>x+Math.cos(phase)*u[i]+Math.sin(phase)*v[i]));
   }
   if(k)for(let j=0;j<n;j++){
    const prev=starts[k-1],cur=starts[k],next=(j+1)%n;
    if(tips[k-1])triangle(prev,cur+next,cur+j);
    else if(tip)triangle(prev+j,prev+next,cur);
    else {triangle(prev+j,prev+next,cur+next);triangle(prev+j,cur+next,cur+j);}
   }
  }
  for(const k of [0,rows.length-1]){
   if(tips[k])continue;
   const idx=vertices.length,row=rows[k];add(...(profile?[row[3]||0,row[0],row[4]||0]:row.slice(0,3)));
   for(let j=0;j<n;j++){
    const a=starts[k]+j,b=starts[k]+(j+1)%n;
    if(k)triangle(idx,a,b);else triangle(idx,b,a);
   }
  }
 }
 return {v:vertices.flat(),f:triangles,smooth:p.shape!=='mesh'};
}
module.exports={make};

