'use strict';
(function(root){
const TAU=Math.PI*2;
const colors=['#9bf9de','#76cfff','#ff947d','#f4c86d','#c7a1ff'];
const names=['Defender','Browser','Credential','Process','Learning'];
const positions=[[.5,.465],[.198,.244],[.802,.244],[.198,.68],[.802,.68]];
function spot(g,x,y,r,c,alpha=1){
 g.globalAlpha=alpha;g.fillStyle=c;g.beginPath();g.arc(x,y,r,0,TAU);g.fill();
}
function halo(g,x,y,r,c,a){
 const glow=g.createRadialGradient(x,y,0,x,y,r);
 glow.addColorStop(0,c);glow.addColorStop(1,c+'00');
 g.globalAlpha=a;g.fillStyle=glow;g.fillRect(x-r,y-r,2*r,2*r);
}
// Precompute a distinct layered radial structure for each cell. Only composite
// the layers and the event particles on each animation frame.
function tissue(index,inner){
 const tile=document.createElement('canvas');tile.width=tile.height=500;
 const g=tile.getContext('2d'),color=colors[index],n=[9,5,6,8,4][index];
 g.translate(250,250);g.globalCompositeOperation='lighter';
 const xy=(t,k)=>{
   const flute=Math.sin(n*t+k*2.2);
   const r=inner?24+66*k+12*Math.sin(n*t-k*3)+7*Math.cos(2*n*t+k):
    101+51*k+(13+12*Math.sin(k*Math.PI))*flute+12*Math.sin(t*3-k*4)+5*Math.sin(t*n*3+k*6);
   return [r*Math.cos(t+.38*k),r*Math.sin(t+.38*k)];
 };
 for(let j=0;j<=48;j++){
   const v=j/48;g.beginPath();
   for(let i=0;i<=360;i++){const p=xy(i*TAU/360,v);g.lineTo(...p);}
   g.closePath();g.strokeStyle=j%8===0?'#dbffff':color;g.lineWidth=j%6===0?1.7:1;
   g.globalAlpha=j%8===0?.28:.115;g.stroke();
 }
 for(let j=0;j<270;j++){
   const t=j/270*TAU;
   const p=xy(t,0),q=xy(t,1),u=xy(t,.5);
   g.beginPath();g.moveTo(...p);g.quadraticCurveTo(...u,...q);
   g.lineWidth=1;g.globalAlpha=.22;g.strokeStyle=color;g.stroke();
   spot(g,...q,j%9?1.3:3,color,.84);
   if(!inner&&j%3===0){
    const a=t+.38,r=176+32*(.5+.5*Math.sin(j*16.11));
    spot(g,r*Math.cos(a),r*Math.sin(a),j%12?1.4:2.6,color,.54);
   }
 }
 return tile;
}
function mount(canvas){
 const g=canvas.getContext('2d');let layers=null;
 let raf=0,last=-200,visible=false,frame,selected,move=true;
 function draw(ts){
   if(!visible)return;
   const w=canvas.clientWidth,h=canvas.clientHeight;
   if(!w||!h)return;
   if(!layers)layers=names.map((_,i)=>[tissue(i,false),tissue(i,true)]);
   const ratio=Math.min(2,devicePixelRatio||1);
   if(canvas.width!==Math.round(w*ratio)||canvas.height!==Math.round(h*ratio)){
    canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio);
   }
   g.setTransform(ratio,0,0,ratio,0,0);g.clearRect(0,0,w,h);
   const t=move?ts*.001:0,unit=Math.min(w/760,h/460),cx=w*.5,cy=h*.465;
   const points=positions.map(([x,y])=>[w*x,h*y]);
   const lit=i=>!i||frame?.children.some(c=>c.role===names[i]);
   const focus=i=>frame?.who.includes(names[i]);
   g.save();g.translate(cx,cy);
   for(let j=0;j<19;j++){
    g.globalAlpha=.105;g.lineWidth=.7;g.strokeStyle='#6daca8';g.beginPath();
    for(let k=0;k<=200;k++){
     const a=TAU*k/200,r=unit*(172+j*21+20*Math.sin(4*a+.26*j+t*.07)+23*Math.cos(3*a-.1*j));
     g.lineTo(r*1.41*Math.cos(a),r*Math.sin(a));
    }
    g.closePath();g.stroke();
   }
   g.restore();
   for(let k=1;k<=125;k++){
    spot(g,w*((k*.61803399)%1)+4*Math.sin(.3*t+k),h*((k*.7548777)%1)+4*Math.cos(.24*t+k),k%7?.75:1.25,'#b7ebe4',.24+.14*Math.cos(k+t));
   }
   for(let i=1;i<5;i++){
    const [x,y]=points[i],on=lit(i),c=colors[i],fall=frame?.retired?.role===names[i];
    const ax=x-cx,ay=y-cy;
    for(let j=-2;j<=2;j++){
      const bend=(.085+j*.021)*Math.sign(ax*ay),mx=cx+ax*.53-ay*bend,my=cy+ay*.53+ax*bend;
      g.beginPath();g.moveTo(cx,cy);g.quadraticCurveTo(mx,my,x,y);g.strokeStyle=c;
      g.lineWidth=j===0?1.4:.7;g.globalAlpha=on?(j===0?.61:.24):.075;g.stroke();
      if((on||fall)&&j===0)for(let k=0;k<3;k++){
       let p=(t*(focus(i)?.28:.14)+k/3+.15*i)%1;
       if(fall||['hint','isolated','passed','failed','progress','proposal','recovered'].includes(frame.code))p=1-p;
       const q=1-p,px=cx*q*q+2*p*q*mx+p*p*x,py=cy*q*q+2*p*q*my+p*p*y;
       halo(g,px,py,9,c,.55);spot(g,px,py,1.85,'#eefffb',.94);
      }
    }
   }
   for(let i=0;i<5;i++){
    const [x,y]=points[i],on=lit(i),c=colors[i],picked=selected===names[i],r=(i?50:99)*unit;
    g.save();g.translate(x,y);
    halo(g,0,0,r*1.72,c,on?.23:.04);
    spot(g,0,0,r*.69,'#061922',.95);
    const scale=1+.023*Math.sin(t*1.3+i);
    g.scale(scale,scale);
    for(let j=0;j<2;j++){
     g.save();g.rotate(t*(i%2?1:-1)*(j?.115:-.067)+i);
     const size=r*1.21;g.globalAlpha=on?.98:.19;g.drawImage(layers[i][j],-size,-size,size*2,size*2);
     g.restore();
    }
    g.save();g.rotate(t*.14*(i%2?1:-1));g.strokeStyle=c;g.lineWidth=picked?1.8:.8;
    g.globalAlpha=picked?.83:on?.35:.14;
    for(let n=0;n<4;n++){
      g.beginPath();g.arc(0,0,r*1.075,n*Math.PI/2,n*Math.PI/2+(picked?.91:.33));g.stroke();
    }
    g.restore();
    if(on){
      halo(g,0,0,r*.34,c,.74);spot(g,0,0,r*.105,c,.88);spot(g,0,0,r*.064,'#f1fffe');
      if(focus(i)){const k=(t*.46)%1;g.globalAlpha=(1-k)*.43;g.strokeStyle=c;g.lineWidth=1;
        g.beginPath();g.arc(0,0,r*(1+k*.5),0,TAU);g.stroke();}
    }
    g.restore();
   }
   g.globalAlpha=1;
 }
 const loop=ts=>{if(!visible||!move)return;if(ts-last>42){last=ts;draw(ts);}raf=requestAnimationFrame(loop);};
 const refresh=()=>{cancelAnimationFrame(raf);if(visible){draw(performance.now());if(move)raf=requestAnimationFrame(loop);}};
 new ResizeObserver(refresh).observe(canvas);
 return {update(f,s,m){frame=f;selected=s;move=m;visible=true;refresh();},hide(){visible=false;cancelAnimationFrame(raf);}};
}
root.EcologyArt={mount,colors,names,positions};
})(globalThis);
