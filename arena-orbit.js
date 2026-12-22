'use strict';
(function(root){
 const TAU=Math.PI*2;
 const colors=['#83e7ff','#bba1ff','#ffbc78','#7eebed','#feb1cf','#a2ffd3'];
 // User selection changes the light. Only observed events and replay steps send pulses.
 function orbit(canvas,buttons){
  const c=canvas.getContext('2d',{alpha:false});
  let on=false,moving=false,current=0,last=0,t=0,id,paths=[],w,h,d,scale,layer,bolts=[];
  let seed=711;
  const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  const stars=Array.from({length:640},()=>[random(),random(),random()**4]);
  function haze(ctx,x,y,r,color,opacity){
   const g=ctx.createRadialGradient(x,y,0,x,y,r);
   g.addColorStop(0,color);g.addColorStop(1,color+'00');
   ctx.globalAlpha=opacity;ctx.fillStyle=g;ctx.fillRect(x-r,y-r,2*r,2*r);ctx.globalAlpha=1;
  }
  function arc(ctx,r,a,b,color,width=1){
   ctx.beginPath();ctx.arc(0,0,r,a,b);ctx.strokeStyle=color;ctx.lineWidth=width;ctx.stroke();
  }
  function resize(){
   if(!on)return;
   const rect=canvas.getBoundingClientRect();w=rect.width;h=rect.height;
   if(!w||!h)return;
   d=Math.min(devicePixelRatio||1,2);scale=Math.min(w*.188,h*.304);
   canvas.width=Math.round(w*d);canvas.height=Math.round(h*d);
   layer=document.createElement('canvas');layer.width=canvas.width;layer.height=canvas.height;
   const b=layer.getContext('2d');b.scale(d,d);b.fillStyle='#050d1c';b.fillRect(0,0,w,h);
   haze(b,w*.47,h*.5,w*.68,'#113a58',.7);haze(b,w*.45,h*.2,w*.47,'#382958',.43);
   b.fillStyle='#93c9ff19';
   for(let x=w/2%24;x<w;x+=24)for(let y=h/2%24;y<h;y+=24)b.fillRect(x,y,1,1);
   for(const [x,y,z] of stars){
    b.fillStyle=z>.9?'#badaffbb':'#accfff55';b.fillRect(x*w,y*h,.4+z,.4+z);
    if(z>.96)haze(b,x*w,y*h,5,'#81c7ff',.24);
   }
   b.translate(w/2,h/2);
   for(let i=1;i<10;i++)arc(b,scale*(1.1+i*.212),0,TAU,'#9adaff10',.65);
   for(let i=0;i<120;i++){
    b.rotate(TAU/120);b.fillStyle=i%5?'#bcecfe50':'#bceeff92';
    b.fillRect(-.35,scale*1.032,.7,i%5?2:5);
   }
   paths=buttons.map((button,i)=>{
    const r=button.getBoundingClientRect(),k=i<3?-1:1;
    const x=(k<0?r.right:r.left)-rect.left-w/2,y=r.top+r.height/2-rect.top-h/2;
    const angle=(i%3-1)*.88,ax=k*scale*.91*Math.cos(angle),ay=scale*.91*Math.sin(angle);
    const xy=u=>{const v=1-u;return [x*v**3+3*(x*.7+ax*.3)*v*v*u+3*(ax*1.35)*u*u*v+ax*u**3,
       y*v**3+3*y*v*v*u+3*ay*1.28*u*u*v+ay*u**3];};
    const path=new Path2D();
    for(let j=0;j<=64;j++)path.lineTo(...xy(j/64));
    b.strokeStyle=colors[i]+'22';b.lineWidth=4;b.stroke(path);
    b.strokeStyle=colors[i]+'aa';b.lineWidth=.85;b.stroke(path);
    for(const [u,v] of [[ax,ay],[x,y]]){
     haze(b,u,v,11,colors[i],.5);b.fillStyle=colors[i];b.beginPath();b.arc(u,v,2.6,0,TAU);b.fill();
    }
    return {xy,path};
   });
   draw();
  }
  function draw(){
   if(!on||!layer||!w||!h)return;
   c.setTransform(1,0,0,1,0,0);c.drawImage(layer,0,0);
   c.setTransform(d,0,0,d,w*d/2,h*d/2);
   c.globalCompositeOperation='lighter';
   const accent=colors[current];
   c.lineWidth=1.65;c.strokeStyle=accent;c.stroke(paths[current].path);
   bolts=bolts.filter(({start,i})=>{
    const u=(t-start)/1.05;if(u>=1)return false;
    for(let j=0;j<14;j++){
     const q=Math.max(0,u-.013*j),[x,y]=paths[i].xy(i<3?q:1-q);
     haze(c,x,y,j?4:10,colors[i],j===0?.72:.3-j/50);
     if(!j){c.fillStyle='#fff';c.fillRect(x-1.4,y-1.4,3,3);}
    }return true;
   });
   c.save();c.scale(scale/135,scale/135);
   haze(c,0,0,162,'#00539a',.45);
   haze(c,0,0,109,accent,.12);
   for(let i=0;i<3;i++){
    const a=t*(i%2?-.12:.085)+i*2.08;
    arc(c,132+i*1.4,a,a+1.31,colors[2*i]+'78',1);
    haze(c,Math.cos(a)*132,Math.sin(a)*132,4,colors[2*i],.8);
   }
   // Sample a moving three-dimensional folded surface in perspective.
   const turn=t*.117-.26,tilt=.41+Math.sin(t*.37)*.19;
   const ct=Math.cos(tilt),st=Math.sin(tilt),ca=Math.cos(turn),sa=Math.sin(turn);
   const lit=bolts.length?1.04:1;
   const breath=lit*(1+Math.sin(t*1.4)*.038);
   for(let k=0;k<50;k++){
    const v=k/50*TAU,cv=Math.cos(v),sv=Math.sin(v);
    c.beginPath();
    for(let j=0;j<=160;j++){
     const u=j/160*TAU,fold=5*u-v*.87+.39*Math.sin(t*.42);
     const r=(68+24*cv+Math.sin(fold)*17)*breath;
     const x=r*Math.cos(u),y=r*Math.sin(u),z=sv*26+Math.cos(fold+v)*27;
     const b=y*ct-z*st,p=385/(385-y*st-z*ct);
     const X=(x*ca-b*sa)*p,Y=(x*sa+b*ca)*p;
     c.lineTo(X,Y);
     if((j+k)%5===0){
      c.fillStyle=k<23?'#81ffed8a':'#c5a2ff9a';c.fillRect(X,Y,p*1.2,p*1.2);
     }
    }
    c.lineWidth=k%5?.65:1.22;
    c.strokeStyle=['#45ddff50','#50f6c952','#8facff52','#c281ff54','#ff98b942'][Math.floor(k/10)];c.stroke();
   }
   for(let i=0;i<150;i++){
    const [x,y,z]=stars[i],a=x*TAU+t*(y+.14)*.26,r=(38+y*84)*breath;
    c.fillStyle=colors[i%6]+'ac';c.fillRect(Math.cos(a)*r,Math.sin(a)*r,1+z,1+z);
   }
   haze(c,0,0,51,accent,.72);haze(c,0,0,23,'#bffff6',.92);
   c.fillStyle='#e8ffff';c.rotate(-t*.12);c.beginPath();
   for(let j=0;j<16;j++){const a=TAU*j/16,r=j%2?4:j%4?14:29;c.lineTo(Math.cos(a)*r,Math.sin(a)*r);}
   c.fill();c.restore();c.globalCompositeOperation='source-over';
  }
  function frame(now){
   if(!on||!moving||document.hidden)return;
   if(now-last>32){t+=Math.min((now-last)/1000,.08);last=now;draw();}
   id=requestAnimationFrame(frame);
  }
  function resume(){cancelAnimationFrame(id);if(on&&moving&&!document.hidden)id=requestAnimationFrame(frame);}
  const observer=new ResizeObserver(resize);
  document.addEventListener('visibilitychange',resume);
  return {
   show(motion){on=true;moving=motion;observer.observe(canvas);resize();resume();},
   hide(){on=false;observer.disconnect();cancelAnimationFrame(id);bolts=[];},
   select(i){current=i;draw();},
   pulse(i){if(on&&moving)bolts=bolts.slice(-7).concat({i,start:t});}
  };
 }
 root.ArenaOrbit={orbit};
})(globalThis);
