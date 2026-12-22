'use strict';
// The valley is painted once. Only motion and the selected observation are redrawn.
(function(root){
const W=800,H=520,tau=Math.PI*2,palette=['#77f3d5','#ffc586','#c6a4ff','#95caff'];
function line(c,d,col,w=1){c.strokeStyle=col;c.lineWidth=w;c.stroke(new Path2D(d));}
function fill(c,d,col){c.fillStyle=col;c.fill(new Path2D(d));}
function bead(c,x,y,r,col,ry=r){c.fillStyle=col;c.beginPath();c.ellipse(x,y,r,ry,0,0,tau);c.fill();}
function gradient(c,y,h,...cols){
 const g=c.createLinearGradient(0,y,0,h);
 cols.forEach((v,i)=>g.addColorStop(i/(cols.length-1),v));return g;
}
function haze(c,x,y,r,col){
 const g=c.createRadialGradient(x,y,0,x,y,r);g.addColorStop(0,col);g.addColorStop(1,col.slice(0,7)+'00');
 c.fillStyle=g;c.fillRect(x-r,y-r,2*r,2*r);
}
function star(c,x,y,r,col){
 c.save();c.translate(x,y);c.scale(r*.72,r);
 fill(c,'M0 -1 Q.1 -.08 1 0 Q.1 .08 0 1 Q-.1 .08 -1 0 Q-.1 -.08 0 -1',col);c.restore();
}
function landscape(){
 let seed=31209;
 const r=()=>((seed=Math.imul(48271,seed)>>>0)/4294967296);
 const bg=document.createElement('canvas');bg.width=W*2;bg.height=H*2;
 const c=bg.getContext('2d');c.scale(2,2);
 c.fillStyle=gradient(c,0,375,'#08122b','#203261','#735887','#f1a489');
 c.fillRect(0,0,W,H);
 haze(c,288,211,238,'#499ed055');haze(c,487,321,177,'#ffc6977a');
 for(let i=0;i<400;i++){
  const x=r()*W,y=r()*280;bead(c,x,y,r()*.85+.15,'#ebfeff99');
  if(i%20===0)star(c,x,y,r()*4+2,'#f2ffff');
 }
 // Crescent and faint orbital lines
 haze(c,411,94,92,'#f9dfad3b');
 fill(c,'M423 70 A27 27 0 1 0 438 105 A26 26 0 0 1 423 70','#fff3cd');
 for(const rad of [47,56,129]){c.beginPath();c.arc(410,94,rad,0,tau);c.strokeStyle='#fcdcc32b';c.lineWidth=.8;c.stroke();}
 star(c,435,80,5,'#fff9dd');star(c,452,115,3,'#ffc996');
 for(let i=0;i<50;i++){
  const x=r()*840-20,y=170+r()*145;
  bead(c,x,y,r()*98+9,'#ffc6ae12',r()*3);
 }
 function pine(x,y,h,col){
  c.save();c.translate(x,y);c.scale(h*.01,h*.01);
  fill(c,'M-2 0L0 -100L2 0Z',col);
  for(let i=0;i<7;i++){const w=5+i*2.9,j=-99+i*11;
   fill(c,'M0 '+j+' Q'+w*.4+' '+(j+14)+' '+w+' '+(j+24)+' L0 '+(j+19)+' L-'+w+' '+(j+24)+' Q-'+w*.4+' '+(j+14)+' 0 '+j,col);}
  c.restore();
 }
 ['#595686','#424673','#263862','#122945'].forEach((col,i)=>{
  const pts=[];
  let noise=0;
  for(let x=-4;x<=W+8;x+=4){
   if(x%52===0)noise=r()*42;
   const y=260+i*34+Math.cos(x*.015+1.2*i)*17-Math.abs(x-451)*.18+Math.sin(x*.038+i)*14+noise*.52+r()*6;
   pts.push([x,y]);if(i>1)pine(x,y+6,r()*(i===3?54:21)+7,col);
  }
  fill(c,'M-4 425 L'+pts.map(p=>p.join(' ')).join(' L')+' V430 H-4Z',col);
 });
 c.fillStyle=gradient(c,362,H,'#586085','#285273','#0a223e','#061728');c.fillRect(0,362,W,H-362);
 for(let i=0;i<780;i++){
  const x=r()*W,y=362+r()*138;
  bead(c,x,y,r()*19,Math.abs(x-460)<45+(y-362)*.76?'#ffcfaa50':'#9bb9e52b',r()*.9);
 }
 for(const side of [0,1]){
  c.save();if(side){c.translate(W,9);c.scale(-1,1);}
  fill(c,'M0 312 Q58 355 144 363T258 390 Q111 392 0 402Z','#0c2038');
  for(let i=0;i<32;i++){const x=r()*188;pine(x,350+x*.21,10+r()*(177-x*.82),'#0c2038');}
  pine(9,360,273,'#091931');pine(42,368,182,'#091931');
  fill(c,'M0 395 Q91 424 139 442T339 494 L448 522 H0Z','#071725');
  for(let i=0;i<48;i++){
   const x=r()*290,y=407+.31*x,h=11+r()*68;
   c.save();c.translate(x,y);c.rotate(r()-.4);
   line(c,'M0 0 Q-8 -19 0 -'+h,'#288284',1.2);
   for(let k=0;k<5;k++)for(const j of [-1,1]){
    c.save();c.translate(-3,-h*k/5);c.rotate(j*.88);bead(c,0,-9,3,k%2?'#105459':'#0b3c49',11-k);c.restore();
   }
   if(i%3===0){
    const col=i%2?'#82ffda':'#ffc79e';haze(c,0,-h,17,col+'66');bead(c,0,-h,2.5,col,4);
   }c.restore();
  }
  c.restore();
 }
 c.fillStyle=gradient(c,421,H,'#07142300','#071423');c.fillRect(0,421,W,99);
 return bg;
}
function creature(c,x,y,t,dy,scale){
 c.save();c.translate(x,y);c.scale(scale,scale);c.rotate(dy*.0009+.04*Math.sin(t*2));
 haze(c,0,0,136,'#41f4d973');
 // Ribbon tails and translucent wings are articulated separately.
 for(let i=-1;i<2;i++){
  const end=14+i*27+Math.sin(t*2.1+i)*11;
  line(c,'M-15 5 C-79 48 -83 '+(end-17)+' -130 '+end,'#93e8fa7e',2.3);
  star(c,-130,end,4,'#dffffa');
 }
 for(const j of [-1,1]){
  c.save();c.translate(j*20,-5);c.scale(j,1);
  c.rotate(.13*Math.sin(4*t)+.05);
  const wing='M0 12 Q8 -61 70 -67 Q55 -56 59 -32 Q59 5 0 12';
  fill(c,wing,gradient(c,-68,13,'#f8ffde','#83e8e3','#5392dd'));
  line(c,wing,'#c3fff4',1.6);line(c,'M5 10 Q43 -24 65 -59 M3 8 Q45 -8 57 -34','#f0ffffbb',1.4);
  bead(c,45,-32,5,'#4e9bb8');star(c,45,-32,7,'#e8fff4');
  c.rotate(.2-.12*Math.sin(4*t));fill(c,'M-3 2 Q17 -6 51 17 Q41 46 2 29Z',gradient(c,0,44,'#6de2d4','#4c72c2'));
  line(c,'M6 12 Q29 23 48 19','#d0faff',1.3);
  c.restore();
 }
 for(const j of [-1,1]){
  const u=j*26+Math.sin(t*3)*3;
  line(c,'M'+j*9+' -21 Q'+j*13+' -48 '+u+' -53','#c6ffec',2.5);
  haze(c,u,-53,14,'#fff7a980');bead(c,u,-53,3,'#fff2ad');
 }
 bead(c,0,12,26,'#7be0d0',31);bead(c,0,5,35,gradient(c,-33,39,'#f4fff3','#aefff0','#47c1bd'),34);
 bead(c,5,4,29,'#102944',23);bead(c,5,7,27,'#0c1c34',20);
 const blink=Math.cos(t*1.6)>.992?1.2:8;
 for(const j of [-1,1]){
  bead(c,7+j*12,3,4.6,'#93fff1',blink);
  if(blink>2)bead(c,8+j*12,0,2.3,'#fff');
  bead(c,6+j*18,13,4,'#ffaaa3',1.8);
 }
 line(c,'M2 13 Q6 17 11 13','#a8ffe6',1.8);
 star(c,2,-25,7,'#fff4af');c.restore();
}
function scene(canvas,choose){
 let ctx,bg,raf=0,last=0,shown=false,move=true,mode='teach',selected=-1,hover=-1,spots=[],x=250,y=254,keys=[];
 function layout(){
  spots=!keys.length?[]:keys.length===4?[[500,143],[665,213],[490,319],[656,390]]:[[590,157],[590,351]];
 }
 function draw(ms){
  const t=move?ms/1000:1;
  if(!ctx){canvas.width=1600;canvas.height=1040;ctx=canvas.getContext('2d',{alpha:false});ctx.scale(2,2);bg=landscape();}
  const c=ctx;c.drawImage(bg,0,0,W,H);
  const p=spots[selected],tx=p?p[0]-95:250,ty=p?p[1]:254;
  const k=move?1-Math.exp(-Math.min(90,ms-last)/112):1;last=ms;
  x+=(tx-x)*k;y+=(ty-y)*k;
  for(let i=0;i<32;i++){
   const u=(i*217.15)%752+22,v=(i*81.31)%280+135;
   bead(c,u+13*Math.sin(t*.5+i),v+8*Math.sin(t*.92+i),1.4+.6*Math.sin(t*2+i),'#dafff0bd');
  }
  spots.forEach(([a,b],i)=>{
   const hit=selected===i||hover===i,col=palette[i],d='M250 254 C370 254 '+(a-170)+' '+b+' '+a+' '+b;
   line(c,d,col+(hit?'97':'4d'),hit?3:1.8);
   c.setLineDash([2,12]);c.lineDashOffset=-t*17;line(c,d,col,3);c.setLineDash([]);
   haze(c,a,b,hit?96:62,col+(hit?'ab':'5a'));
   bead(c,a,b+28,42,'#0a1f31',9);bead(c,a,b+26,39,col,6);bead(c,a,b+25,34,'#0c353b',4);
   c.save();c.translate(a,b+(hit?2:4)*Math.sin(2*t+i));
   bead(c,0,-6,25,'#10253c');bead(c,0,-6,23,col);bead(c,0,-6,20,hit?'#214465':'#10253c');
   c.fillStyle=col;c.textAlign='center';c.font='bold 21px Segoe UI, sans-serif';c.fillText(keys[i][0],0,1);
   c.font='600 17px Segoe UI, sans-serif';
   const w=c.measureText(keys[i][1]).width/2+13;
   c.fillStyle='#09192aee';c.beginPath();c.roundRect(-w,37,w*2,29,12);c.fill();c.fillStyle=col;c.fillText(keys[i][1],0,57);
   c.restore();
  });
  creature(c,x,y+Math.sin(2.4*t)*5,t,ty-y,p ? .66 : 1.14);
 }
 function tick(now){
  raf=0;if(!shown||document.hidden)return;
  if(now-last>=32)draw(now);
  if(move)raf=requestAnimationFrame(tick);
 }
 function paint(){if(!shown)return;cancelAnimationFrame(raf);draw(performance.now());if(move)raf=requestAnimationFrame(tick);}
 function point(e){
  const r=canvas.getBoundingClientRect(),a=(e.clientX-r.left)*W/r.width,b=(e.clientY-r.top)*H/r.height;
  return spots.findIndex(([x,y])=>Math.abs(x-a)<81&&b>y-43&&b<y+72);
 }
 canvas.onpointermove=e=>{const i=point(e);if(i!==hover){hover=i;canvas.classList.toggle('ar-hot',i>=0&&mode==='teach');if(!move)paint();}};
 canvas.onpointerleave=()=>{hover=-1;if(!move)paint();};
 canvas.onclick=e=>{const i=point(e);if(mode==='teach'&&i>=0)choose(i);};
 document.addEventListener('visibilitychange',paint);
 return {
  set(m,n,i=-1){mode=m;keys=n;selected=i;layout();paint();},
  show(motion){move=motion;shown=true;paint();},
  hide(){shown=false;cancelAnimationFrame(raf);}
 };
}
root.ArenaArt={scene};
})(globalThis);
