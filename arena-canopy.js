'use strict';
(function(root){
 const tau=Math.PI*2;
 const palette=['#87dfff','#a7bcff','#adb2ff','#ae9cff','#ca98ff','#e78dc9','#ffa59e','#ffc591','#ffe1aa','#abfcd8','#7cebdc','#65dcf6','#93d4ff'];
 function topology(p){
  const nodes=[],edges=[],weights={},sources=new Set();
  // Each address is an actual decision in the program. The same reader can
  // participate in multiple leaves with a different coefficient in each.
  function walk(node,key,low,high,level){
   const a=(low+high)/2;
   nodes.push({key,level,a,split:node.split,cut:node.cut});
   if(node.w){
    node.w.forEach((w,i)=>{
     if(w<=0)return;
     sources.add(i);(weights[i]??=[]).push(w);
     edges.push({from:'r'+i,to:key,w,color:palette[i],reader:i});
    });
   }else{
    [node.left,node.right].forEach((next,j)=>{
     const child=key+j;
     edges.push({from:child,to:key,w:1,color:j?'#f7ba88':'#aaadff'});
     walk(next,child,j?a:low,j?high:a,level+1);
    });
   }
  }
  walk(p,'s',-Math.PI*.53,Math.PI*1.47,0);
  return {nodes,edges,sources,weights,depth:Math.max(...nodes.map(n=>n.level))};
 }
 function scene(canvas,select){
  const c=canvas.getContext('2d',{alpha:false}),E=root.ArenaEvolution;
  let on=false,moving=true,width,height,ratio,radius,bg,raf=0,clock=0,prev=0,frame=null,markers=[],picked=-1,fly=-20;
  const pos=(r,a)=>({x:r*Math.cos(a),y:r*Math.sin(a)});
  const ring=(x,y,r,color,line=1,a=0,b=tau)=>{
   c.strokeStyle=color;c.lineWidth=line;c.beginPath();c.arc(x,y,r,a,b);c.stroke();
  };
  function dot(x,y,r,color){
   c.fillStyle=color;c.beginPath();c.arc(x,y,r,0,tau);c.fill();
  }
  function glow(ctx,x,y,r,hue,k){
   const g=ctx.createRadialGradient(x,y,0,x,y,r);g.addColorStop(0,hue);g.addColorStop(1,hue+'00');
   ctx.globalAlpha=k;ctx.fillStyle=g;ctx.fillRect(x-r,y-r,r*2,r*2);ctx.globalAlpha=1;
  }
  function size(){
   if(!on)return;
   const box=canvas.getBoundingClientRect();width=box.width;height=box.height;if(!width||!height)return;
   ratio=Math.min(devicePixelRatio||1,2);radius=Math.min(height*.383,width*(width<620?.40:.297));
   bg=document.createElement('canvas');bg.width=canvas.width=Math.round(width*ratio);bg.height=canvas.height=Math.round(height*ratio);
   const b=bg.getContext('2d');b.scale(ratio,ratio);b.fillStyle='#050e1c';b.fillRect(0,0,width,height);
   b.translate(width/2,height/2);
   glow(b,-radius*.73,-30,radius*1.86,'#294673',.57);
   glow(b,radius*.55,-10,radius*1.83,'#382054',.48);
   glow(b,0,0,radius,'#145572',.43);
   let seed=1397;
   const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
   for(let i=0;i<1550;i++){
    const x=width*(random()-.5),y=height*(random()-.5),v=random()**8;
    b.fillStyle=v>.8?'#c2defccc':'#bdceff42';b.fillRect(x,y,.54+v,.54+v);
    if(v>.94)glow(b,x,y,5,'#94ddff',.31);
   }
   for(let i=1;i<=9;i++){
    b.strokeStyle=i===5?'#accfff48':'#9dbdde16';b.lineWidth=.8;
    b.beginPath();b.arc(0,0,radius*i*.2,0,tau);b.stroke();
   }
   for(let i=0;i<180;i++){
    b.rotate(tau/180);b.fillStyle=i%5?'#a3d1ff33':'#b7eaf881';
    b.fillRect(-.46,.885*radius,1,i%5?3:6);
   }
   draw();
  }
  function core(r,depth,n){
   c.save();c.globalCompositeOperation='lighter';
   const angle=clock*.11;
   const petals=3+Math.min(7,n),s=Math.sin(clock*.86)*.045+1;
   glow(c,0,0,r*1.55,'#2fc7e8',.29);
   for(let k=0;k<28;k++){
    c.beginPath();
    const v=k/28*tau,tilt=.43+.16*Math.sin(clock*.22);
    for(let j=0;j<=104;j++){
     const u=j/104*tau,f=u*petals+v+Math.sin(clock*.5)*.45;
     const rr=r*(.67+.21*Math.cos(v)+.16*Math.sin(f))*s;
     const x=rr*Math.cos(u),y=rr*Math.sin(u),z=r*(.2*Math.sin(v)+.22*Math.cos(f-v));
     const b=y*Math.cos(tilt)-z*Math.sin(tilt),p=4*r/(4*r-y*Math.sin(tilt)-z*Math.cos(tilt));
     c.lineTo((x*Math.cos(angle)-b*Math.sin(angle))*p,(x*Math.sin(angle)+b*Math.cos(angle))*p);
    }
    c.strokeStyle=['#66daff72','#51f7d679','#c687ff78','#ff99bc70'][Math.floor(k/7)];c.lineWidth=.91;c.stroke();
   }
   glow(c,0,0,r*.45,'#a0ffe1',.76);glow(c,0,0,r*.18,'#fffafb',.96);dot(0,0,2.4,'white');
   for(let j=0;j<depth;j++)ring(0,0,r*(1.2+j*.14),'#fee4ff70',.7);
   c.restore();
  }
  function draw(){
   if(!on||!bg||!frame||!width)return;
   c.setTransform(1,0,0,1,0,0);c.drawImage(bg,0,0);
   c.setTransform(ratio,0,0,ratio,width*ratio/2,height*ratio/2);
   const {graph:g,scores,total}=frame,r=radius,locations={},active=g.sources;
   const pulse=(clock-fly)/.92,lit=pulse>=0&&pulse<1;
   markers=E.labels.map((name,i)=>{
    const a=-Math.PI/2+i*tau/E.labels.length,xy=pos(r,a);
    locations['r'+i]=xy;
    return {...xy,name,i,a,hit:active.has(i),power:total?scores[i]/total:0};
   });
   for(const n of g.nodes)locations[n.key]=n.level?pos(r*(.28+n.level*.43/g.depth),n.a):{x:0,y:0};
   for(const {from,to,w,color,reader} of g.edges){
    const p=locations[from],q=locations[to],dx=q.x-p.x,dy=q.y-p.y;
    const boost=reader===picked,dim=picked>=0&&reader!=null&&!boost;
    const flow=reader==null?-.075:.16;
    const A={x:p.x+dx*.43+dy*flow,y:p.y+dy*.43-dx*flow};
    const B={x:q.x-dx*.39-dy*flow*.75,y:q.y-dy*.39+dx*flow*.75};
    c.save();c.globalAlpha=dim?.22:1;
    for(let i=-3;i<=3;i++){
     c.beginPath();c.moveTo(p.x,p.y);
     const bend=i*(.025+.016*w)*Math.cos(clock*.45+i*.48);
     c.bezierCurveTo(A.x+dy*bend,A.y-dx*bend,B.x+dy*bend,B.y-dx*bend,q.x,q.y);
     c.strokeStyle=color+(i?'52':'e8');c.lineWidth=i?.61:(boost?2.5:1)+w*1.6;c.stroke();
    }
    if(lit){
     const u=pulse,v=1-u,point=k=>v**3*p[k]+3*v*v*u*A[k]+3*u*u*v*B[k]+u**3*q[k];
     const x=point('x'),y=point('y');glow(c,x,y,12,color,.8);dot(x,y,1.9,'#fffcf2');
    }
    c.restore();
   }
   for(const n of g.nodes.slice(1)){
    const {x,y}=locations[n.key],tone=n.split==null?'#a6ffdd':'#ffd1a2';
    glow(c,x,y,24,tone,.5);dot(x,y,8,'#071827');ring(x,y,8,tone,1.1);
    if(n.split==null)dot(x,y,3,tone);else{c.save();c.translate(x,y);c.rotate(Math.PI/4);c.fillStyle=tone;c.fillRect(-3,-3,6,6);c.restore();}
   }
   core(r*(g.depth?.205:.33),g.depth,g.sources.size);
   for(const {x,y,i,name,hit,power,a} of markers){
    const hot=i===picked||hit,tone=palette[i],big=i===picked,rad=5+Math.sqrt(power)*6+(hot?2:0);
    glow(c,x,y,rad*2.55,tone,hot?.64:.21);dot(x,y,rad,'#081829');
    ring(x,y,rad,tone+'67',1.2);if(power)ring(x,y,rad,tone,2.5,-Math.PI/2,tau*power-Math.PI/2);
    if(big)ring(x,y,rad+5,'#fff',1.2);
    dot(x,y,hot?4:2,hot?tone:'#9aadc5');
    const side=Math.cos(a),narrow=width<620;
    if(!narrow){
     const tx=x+(Math.abs(side)<.2?0:Math.sign(side)*20),ty=y+(Math.abs(side)<.2?Math.sign(y)*24:Math.sin(a)*8);
     c.fillStyle=hot?tone:'#bccde1';c.font=(hot?'600 ':'500 ')+(width>730?13:12)+'px "Segoe UI",system-ui,sans-serif';
     c.textAlign=Math.abs(side)<.2?'center':side<0?'right':'left';c.textBaseline='middle';
     const space=c.textAlign==='center'?width/2:width/2-Math.abs(tx)-5;
     c.fillText(name,tx,ty,Math.max(24,space));
    }else{
     c.fillStyle=hot?tone:'#90abc4';c.textAlign='center';c.textBaseline='middle';c.font='11px Consolas,monospace';
     const p=pos(r+19,a);c.fillText(i+1,p.x,p.y);
    }
   }
  }
  function loop(now){
   if(!moving||!on||document.hidden)return;
   if(now-prev>(frame?.running?32:65)){clock+=Math.min(.1,(now-prev)/1000);prev=now;draw();}
   raf=requestAnimationFrame(loop);
  }
  function resume(){cancelAnimationFrame(raf);if(moving&&on&&!document.hidden)raf=requestAnimationFrame(loop);}
  const observer=new ResizeObserver(size);
  document.addEventListener('visibilitychange',resume);
  function hit(e){
   const b=canvas.getBoundingClientRect(),x=e.clientX-b.left-width/2,y=e.clientY-b.top-height/2;
   return markers.findIndex(m=>Math.hypot(x-m.x,y-m.y)<23);
  }
  canvas.onpointermove=e=>{canvas.style.cursor=hit(e)>=0?'pointer':'default';};
  canvas.onclick=e=>{const i=hit(e);if(i>=0)select(i);};
  return {
   show(m){moving=m;on=true;observer.observe(canvas);size();resume();},
   hide(){on=false;observer.disconnect();cancelAnimationFrame(raf);},
   set(info,index,changed){frame=info;picked=index;if(changed&&on&&moving)fly=clock;draw();}
  };
 }
 if(typeof module==='object'&&module.exports)module.exports={topology};else root.ArenaCanopy={scene,topology};
})(globalThis);
