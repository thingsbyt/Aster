'use strict';
function design(a){
 const out=[],c=a.color,d=a.accent,ink='#222535',steel='#586074',cream='#e4d6b4',amber='#ffcb76',glass='#305068',gold='#ba894b',rubber='#181b25';
 const part=(shape,x,y,z,w,h,l,color,rot=[0,0,0],joint='')=>out.push({shape,at:[x,y,z],size:[w,h,l],color,rot,joint});
 const box=(...args)=>part('box',...args),orb=(...args)=>part('orb',...args),tube=(...args)=>part('tube',...args);
 if(a.kind==='tower'&&a.profile==='round'){
  const ht=3*a.floors;
  tube(0,ht/2,0,5.94,ht,5.94,c);
  for(let j=0;j<a.floors;j++){
   const y=j*3;tube(0,y+.13,0,6.03,.25,6.03,d);
   for(let k=0;k<12;k++){
    const u=k*Math.PI/6,x=2.97*Math.sin(u),z=2.97*Math.cos(u);
    box(x,y+1.43,z,.64,1.32,.09,j===a.floors-1&&k%3===0?amber:glass,[0,k*30,0]);
    orb(x,y+2.08,z,.64,.66,.64,glass);
    if(j===a.floors-1)tube(x*1.18,y+.55,z*1.18,.09,1.1,.09,ink);
   }
  }
  tube(0,ht-3,0,7.24,.3,7.24,cream);for(let k=0;k<12;k++){const u=(k+.5)*Math.PI/6;box(3.39*Math.sin(u),ht-1.9,3.39*Math.cos(u),1.86,.09,.1,ink,[0,(k+.5)*30,0]);}
  tube(0,ht-.02,0,6.68,.28,6.68,steel);
  part('cone',0,ht+2.51,0,6.64,5,6.64,a.roofColor||steel);
  tube(0,ht+5.25,0,.1,.65,.1,gold);orb(0,ht+5.58,0,.24,.24,.24,gold);
 }else if(['house','tower','workshop'].includes(a.kind)){
  const n=a.floors,ht=3*n,works=a.kind==='workshop',tall=a.kind==='tower';
  box(0,ht/2,0,7.4,ht,6.2,c);
  box(0,.2,0,7.62,.4,6.36,steel);
  for(let j=0;j<n;j++){
   const y=j*3;
   box(0,y+2.89,0,7.62,.18,6.45,tall?ink:cream);
   for(const side of [-1,1]){
    box(3.51*side,y+1.5,3.13,.28,2.8,.23,tall?steel:c);
    for(let k=-1;k<=1;k++)box(side*3.71,y+1.6,k*1.83,.05,1.58,1.31,((j+k)%3)?glass:'#eab369');
   }
   for(let i=-1;i<=1;i++){
    const x=i*2.18,door=j===0&&i===0,w=works?1.98:1.52;
    box(x,y+(door?1.18:1.57),3.13,w+.18,door?2.36:1.97,.12,ink);
    box(x,y+(door?1.16:1.57),3.21,w,door?2.22:1.78,.065,door?glass:(j*3+i+n)%4===0?amber:glass);
    box(x,y+1.58,3.26,.075,1.79,.08,tall?steel:ink);
    box(x,y+1.94,3.26,w,.075,.08,ink);
    if(door)box(x+.29,1.16,3.31,.06,.43,.06,gold);
    else box(x,y+.58,3.25,w+.32,.14,.38,cream);
   }
  }
  if(a.profile==='arched'){
   for(const sign of [-1,1])box(sign*1.2,.8,3.42,.18,1.6,.36,cream);
   for(let i=0;i<=16;i++){const t=i*Math.PI/16;box(1.2*Math.cos(t),1.6+1.2*Math.sin(t),3.42,.2,.26,.36,cream,[0,0,i*180/16]);}
  }else for(let i=-4;i<=4;i++)box(i*.74,2.54,3.57,.75,.16,1.2,i%2?d:works?ink:cream,[13,0,0]);
  box(0,ht+.12,0,7.82,.26,6.52,ink);box(0,ht+.31,0,7.5,.15,6.28,a.roofColor||cream);
  box(-1.67,ht+.84,-1,2.1,1,1.82,steel);
  for(let i=0;i<4;i++)box(-1.67,ht+.55+i*.16,-.07,1.87,.07,.07,ink);
  if(works){for(const x of [1.4,2.35]){tube(x,ht+2.05,-1,.65,3.6,.65,c);tube(x,ht+3.82,-1,.78,.22,.78,cream);}}
  if(!tall&&!works){box(0,.07,3.51,2.15,.14,.78,steel);box(0,.17,3.32,1.93,.08,.59,d);}
  if(works){for(const sign of [-1,1])box(0,ht+.66,sign*1.62,7.68,.13,3.33,a.roofColor||steel,[sign*9,0,0]);}
  if(tall&&!a.parts.length){tube(1.6,ht+1.1,-1,1.55,1.85,1.55,d);part('cone',1.6,ht+2.27,-1,1.76,.57,1.76,ink);}
 }
 if(a.kind==='lamp'){
  tube(0,.18,0,.5,.36,.5,ink);tube(0,2,0,.128,3.96,.128,c);
  for(const y of [.4,.58,3.72,3.91])tube(0,y,0,.245,.09,.245,gold);
  box(0,3.99,.42,.17,.15,1.03,c);tube(0,3.86,.84,.58,.16,.58,ink);orb(0,3.71,.84,.39,.31,.39,amber);
  part('cone',0,4.24,0,.26,.43,.26,gold);
 }
 if(a.kind==='tree'){
  tube(0,1.08,0,.32,2.16,.32,'#684332');
  if(a.profile==='columnar'){
   orb(0,3.07,0,1.32,4.56,1.32,c);
   for(let j=0;j<8;j++){const t=j*Math.PI/4;orb(.285*Math.sin(t),2.94,.285*Math.cos(t),.8,3.97,.8,j%4?c:d);}
  }else{
  for(const s of [-1,1])tube(s*.36,1.89,0,.2,1.39,.2,'#765039',[0,0,-s*34]);
  for(let j=0;j<7;j++){const u=j*2.4;orb(.77*Math.cos(u),2.7+j*.22,.77*Math.sin(u),1.95,2,1.8,j%3?c:'#537557');}
  orb(0,4.26,0,1.65,1.81,1.74,c);
  }
 }
 if(a.kind==='car'){
  box(0,.61,0,1.86,.56,4.1,c);box(0,1.025,-.2,1.56,.53,2.14,glass);box(0,1.328,-.2,1.63,.14,2.24,c);
  for(const s of [-1,1]){
   box(0,.47,s*2.06,1.92,.155,.14,steel);
   for(const k of [-1,1]){
    tube(.91*s,.335,k*1.29,.67,.27,.67,rubber,[0,0,90]);tube(1.055*s,.335,k*1.29,.39,.04,.39,cream,[0,0,90]);
    box(.685*s,.695,k*2.06,.38,.2,.08,k>0?amber:'#b72c2d');
   }
   for(const z of [-1.22,-.12,.82])box(s*.8,1.06,z,.055,.51,.082,c);
   box(s*.948,.78,.04,.035,.053,3.84,cream);box(.96*s,1.03,.72,.26,.13,.2,c);
  }
  box(0,.682,2.061,.8,.245,.067,ink);
  for(let k=-3;k<=3;k++)box(k*.1,.68,2.111,.025,.22,.04,cream);
 }
 if(a.kind==='roll'){
  part('ring',0,.065,0,.113,.125,.113,c);
  box(.051,.06,.04,.008,.111,.086,c,[0,10,0]);
  for(let i=0;i<5;i++)box(.064,.012+i*.025,.074,.008,.009,.008,cream);
 }
 if(a.kind==='crate'){
  box(0,.52,0,1,.98,.83,c);
  for(let j=0;j<5;j++)for(const s of [-1,1])box(0,.112+j*.195,s*.43,1.02,.17,.052,c);
  for(const s of [-1,1]){box(.38*s,.52,0,.1,1.04,.98,d);box(0,.52,s*.478,1.21,.091,.061,d,[0,0,46]);}
 }
 if(a.kind==='person'){
  const skin='#bf8061',hair='#302733',suit=c;
  orb(0,1.06,0,.53,.69,.37,suit);tube(0,1.425,0,.148,.22,.14,skin);
  orb(0,1.634,.024,.388,.429,.344,skin);orb(0,1.783,-.002,.402,.201,.36,hair);
  orb(0,1.531,.056,.328,.234,.298,skin);orb(0,1.599,.198,.089,.11,.085,skin);
  orb(0,1.502,.205,.11,.025,.018,'#7a392d');
  box(0,1.24,.171,.117,.28,.03,cream);
  box(0,1.214,.196,.047,.272,.027,d,[0,0,-5]);
  for(let j=0;j<3;j++)orb(.01,1.06-j*.082,.183,.028,.029,.025,gold);
  for(const s of [-1,1]){
   const arm=s<0?'aL':'aR',leg=s<0?'lL':'lR';
   orb(s*.19,1.59,0,.072,.121,.075,skin);orb(s*.085,1.65,.18,.065,.038,.028,cream);
   orb(s*.081,1.65,.195,.028,.033,.017,ink);orb(s*.086,1.696,.176,.112,.025,.026,hair,[0,0,s*13]);
   orb(s*.051,1.539,.205,.123,.042,.036,hair,[0,0,-s*13]);
   orb(s*.157,1.7,.059,.082,.18,.174,hair);
   box(.097*s,1.275,.172,.082,.26,.045,suit,[0,0,-s*28]);
   orb(s*.273,1.136,0,.176,.432,.195,suit,[0,0,s*7],arm);
   tube(.303*s,.887,.021,.143,.288,.149,suit,[-12,0,0],arm);
   tube(.306*s,.776,.047,.147,.048,.15,cream,[-12,0,0],arm);
   orb(.306*s,.691,.067,.134,.159,.133,skin,[0,0,0],arm);
   orb(.256*s,.701,.113,.071,.091,.064,skin,[0,0,0],arm);
   tube(.116*s,.469,0,.197,.739,.197,ink,[0,0,0],leg);
   orb(.116*s,.087,.048,.205,.174,.328,hair,[0,0,0],leg);box(.116*s,.034,.047,.2,.065,.31,rubber,[0,0,0],leg);
  }
 }
 // Support a detached centered roof sign without altering the model's requested location.
 if(a.kind==='car'&&a.parts.length===1){
  const p=a.parts[0],[x,y,z]=p.at,[w,h,l]=p.size,gap=y-h/2-1.398;
  if(p.shape==='box'&&p.rot.every(v=>v===0)&&Math.abs(x)+w/2<.81&&Math.abs(z+.2)+l/2<1.11&&gap>.004&&gap<.45)
   box(x,1.398+gap/2,z,w*.73,gap+.012,l*.74,steel);
 }
 for(const p of a.parts)out.push({...p,joint:''});
 if(!out.length)throw Error('Empty asset');
 return {...a,parts:out,detailCount:a.parts.length};
}
function assemble(plan){
 const assets=plan.assets.map(design), places=[],roads=[],obstacles=[];
 const group=k=>assets.filter(a=>k.split(' ').includes(a.kind));
 const place=(a,x,z,yaw=0,scale=1,y=0)=>{places.push({id:a.id,at:[x,y,z],yaw,scale});};
 const buildings=assets.filter(a=>a.role==='building'||['house','tower','workshop'].includes(a.kind));
 const footprint=a=>{let w=0,h=0;for(const part of a.parts){const [x,,z]=part.at,[a,b,c]=part.size,rot=part.rot.some(Boolean);const r=Math.hypot(a,b,c)/2;w=Math.max(w,Math.abs(x)+(rot?r:a/2));h=Math.max(h,Math.abs(z)+(rot?r:c/2));}return [w,h];};
 const fit=a=>{if(a.kind!=='custom')return 1;const [w,h]=footprint(a);return Math.min(1,3.86/w,3.72/h);};
 const city=['street','city'].includes(plan.layout);
 let width=30,depth=30,spawn=[0,11];
 if(city){
  const landmarks=buildings.filter(b=>b.landmark),repeat=buildings.filter(b=>!b.landmark);
  const rows=plan.layout==='city'?plan.blocks:1,cols=plan.blocks;
  width=cols*30+12;depth=rows*30+18;
  for(let i=0;i<cols;i++)roads.push([(i-(cols-1)/2)*30-15,0,7,depth]);
  roads.push([cols*15,0,7,depth]);
  for(let j=0;j<rows;j++){
   const z=(j-(rows-1)/2)*30;
   roads.push([0,z+15,width,7]);
   for(let i=0;i<cols;i++){
    const x=(i-(cols-1)/2)*30;
    for(const s of [-1,1])for(let k=-1;k<=1;k++){
     const b=landmarks.shift()||repeat[Math.abs(13*i+7*j+k+4+(s===1?0:3))%repeat.length];
     if(!b)continue;
     place(b,x+k*7.82,z+6.75*s,s===1?0:180,fit(b));
    }
    for(const [kind,dx,dz,yaw] of [['lamp',10,11,0],['tree',-9,11,0],['car',-5,12.48,90],['person',5,10.89,0]]){
     const pool=group(kind);if(pool.length)place(pool[(i+j)%pool.length],x+dx,z+dz,yaw);
    }
   }
  }
  spawn=[0,rows*15+3.2];
  const singles=assets.filter(a=>!places.some(p=>p.id===a.id));
  singles.forEach((a,i)=>place(a,(i-(singles.length-1)/2)*4,rows*15+6.5));
 }else if(plan.layout==='stage'){
  for(const p of plan.placements)places.push(p);width=depth=Math.max(36,...places.map(p=>Math.max(Math.abs(p.at[0]),Math.abs(p.at[2]))*2+30));spawn=[0,depth/2-4];
 }else{
  let edge=0;
  for(const a of assets){const r=Math.max(...a.parts.map(p=>Math.hypot(p.at[0],p.at[2])+Math.max(p.size[0],p.size[2])*.61));edge+=r;place(a,edge,0);edge+=r+1;}
  places.forEach(p=>p.at[0]-=(edge-1)/2);width=depth=Math.max(15,edge+8);spawn=[0,depth*.35];
 }
 // Use the same oriented footprint on both sides of the browser export.
 for(const p of places){
  const a=assets.find(a=>a.id===p.id);const theta=p.yaw*Math.PI/180;
  const size=a.role==='building'?footprint(a):{house:[3.8,3.26],tower:[3.8,3.26],workshop:[3.8,3.26],car:[1.08,2.15],lamp:[.24,.24],tree:[.24,.24]}[a.kind];
  if(size){const [w,h]=size.map(x=>x*p.scale),u=Math.abs(Math.cos(theta)),v=Math.abs(Math.sin(theta));obstacles.push([p.at[0],p.at[2],u*w+v*h,v*w+u*h]);}
 }
 if(places.length>340||assets.reduce((s,a)=>s+a.parts.length,0)>3200)throw Error('Scene exceeds the local build budget');
 return {title:plan.title,layout:plan.layout,time:plan.time,assets,places,roads,width,depth,spawn,obstacles};
}
module.exports={design,assemble};

