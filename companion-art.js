'use strict';
// A small school of parametric ribbons. Motion and gaze follow actual events.
// The animation freezes outside the visible panel, or with reduced motion.
window.defenderArt=function(canvas){
 const g=canvas.getContext('2d'),motion=matchMedia('(prefers-reduced-motion: reduce)');
 const pi=Math.PI, tau=2*pi;
 let live=false,code='',shown=false,raf=0,started=0,aim=null,x=0,y=0,hue=169;
 const colors={wall:30,stop:35,miss:25,partial:32,failed:24,seats:28,skill:244,aside:251,edit:210,build:205,look:190,verify:194,test:200,practice:263};
 const rnd=i=>Math.abs(Math.sin(i*91.371)*8321)%1;
 function draw(now){
  raf=0;
  if(!shown||document.hidden||!canvas.clientWidth)return;
  const W=canvas.clientWidth,H=canvas.clientHeight,dpr=Math.min(devicePixelRatio||1,2);
  if(canvas.width!==Math.round(W*dpr)||canvas.height!==Math.round(H*dpr)){canvas.width=Math.round(W*dpr);canvas.height=Math.round(H*dpr);}
  const t=motion.matches?1:now*.001,pulse=motion.matches?0:Math.max(0,1-(now-started)/1200);
  const to=colors[code]||165;hue=motion.matches?to:hue+(to-hue)*.075;
  g.setTransform(dpr,0,0,dpr,0,0);g.clearRect(0,0,W,H);
  g.translate(W/2,H*.51);
  const scale=Math.min(W/286,H/212);g.scale(scale,scale);
  const c=(h,a,l=72)=>'hsla('+h+',84%,'+l+'%,'+a+')';
  function dot(x,y,r,color){g.beginPath();g.arc(x,y,r,0,tau);g.fillStyle=color;g.fill();}
  const light=g.createRadialGradient(0,0,0,0,0,118);
  light.addColorStop(0,c(hue,.19));light.addColorStop(1,c(hue,0));dot(0,0,119,light);
  for(let i=0;i<86;i++){
   const a=rnd(i)*tau+t*(live?.08:.022),r=34+rnd(400+i)*121;
   dot(Math.cos(a)*r*1.2,Math.sin(a)*r,.35+rnd(i+9)*.65,c(hue+30,.15+rnd(i+1)*.45));
  }
  for(let ring=0;ring<2;ring++){
   g.strokeStyle=c(hue,.3);g.lineWidth=.65;g.setLineDash(ring?[.8,7]:[14,74]);
   g.beginPath();g.arc(0,0,95+ring*8,t*.08,t*.08+tau);g.stroke();g.setLineDash([]);
  }
  const safety=['wall','stop','partial','failed'].includes(code),speed=live?1.45:.62;
  // Fin cross sections of a closed shell, with a contracting iris.
  for(let j=0;j<38;j++){
   const k=j/37;
   g.beginPath();
   for(let i=0;i<=120;i++){
    const a=i*tau/120,tilt=.19*Math.sin(t*.6)+.7*k;
    const folds=Math.cos(a*5+t*speed+k*3)*(.13+.07*k)+.08*Math.cos(a*3-t*.8);
    const r=(39+k*36+4*Math.sin(t*1.4)+pulse*7)*(1+(safety?.3:1)*folds);
    const u=Math.cos(a+tilt)*r*(1+.16*Math.sin(k*pi)),v=Math.sin(a+tilt)*r*(.91+.08*Math.cos(2*a+t));
    if(i===0)g.moveTo(u,v);else g.lineTo(u,v);
    if(i%10===0&&(j===0||j===37)){g.save();g.fillStyle=c(hue,1);g.fillRect(u-1,v-1,2,2);g.restore();}
   }
   g.lineWidth=j%9===0?1.15:.65;g.strokeStyle=c(hue+65*k,.19+.42*Math.pow(Math.sin(k*5+t),4),60+21*k);g.stroke();
  }
  if(pulse){g.beginPath();g.arc(0,0,40+65*(1-pulse),0,tau);g.strokeStyle=c(hue,pulse*.65);g.lineWidth=1.2;g.stroke();}
  const f=aim||[Math.cos(t*.71)*.52,Math.sin(t*1.13)*.55];
  x+=(f[0]*9-x)*.16;y+=(f[1]*8-y)*.16;
  dot(0,0,28,c(hue,.5));dot(0,0,27,'#07101c');
  for(let i=0;i<42;i++){const a=t*.26+i*tau/42;dot(22*Math.cos(a),22*Math.sin(a),.95,c(hue,.6));}
  const blink=motion.matches?1:1-.9*Math.pow(Math.max(0,Math.cos(.95*t)),190);
  g.translate(x,y);g.scale(1,blink);dot(0,0,13,c(hue,.22));dot(0,0,9.5,c(hue,.95,79));dot(0,0,5,'#092035');dot(3,-3,2.9,'white');
  if(!motion.matches)raf=requestAnimationFrame(draw);
 }
 function schedule(){if(shown&&!raf&&!document.hidden)raf=requestAnimationFrame(draw);}
 new IntersectionObserver(([r])=>{shown=r.isIntersecting;schedule();}).observe(canvas);
 new ResizeObserver(schedule).observe(canvas);
 document.addEventListener('visibilitychange',schedule);
 motion.addEventListener('change',schedule);
 canvas.onpointermove=e=>{const b=canvas.getBoundingClientRect();aim=[(e.clientX-b.left)/b.width*2-1,(e.clientY-b.top)/b.height*2-1];schedule();};
 canvas.onpointerleave=()=>{aim=null;};
 return (next,active)=>{if(next!==code||active!==live){code=next;live=active;started=performance.now();schedule();}};
};
