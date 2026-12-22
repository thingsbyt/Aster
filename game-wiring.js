// Live view of the policy, projected from public readings and actual input.
// Tactic arcs show estimated success given the trial's original features.
(function(root){
'use strict';
const mint='#7cf2c2',lilac='#b6a2ff',coral='#ff806e',ink='#0c111c',white='#edf6ff';
const muted='#95a6c0',quiet='#647591',dim='#34435b',tau=2*Math.PI;
const cap=s=>s?s[0].toUpperCase()+s.slice(1):'';
const pct=p=>Number.isFinite(p)?Math.round(Math.min(1,Math.max(0,p))*100)+'%':'-';
const keyName=code=>({ArrowLeft:'\u2190',ArrowRight:'\u2192',ArrowUp:'\u2191',ArrowDown:'\u2193',
  Escape:'Esc',ShiftLeft:'Shift',ShiftRight:'Shift'}[code]||code.replace(/^(?:Key|Digit)/,''));
function read(data){
  const {reading:s,controls={},decision,report}=data;
  const watching=!data.playing&&Array.isArray(data.demonstration);
  const live=watching||!!data.playing&&!!decision&&!decision.stop;
  const imitation=live&&!watching&&!!decision?.imitation;
  const lesson=watching||imitation;
  const t=live&&!lesson?(decision.timing||decision.trial):null,rows=report?.rows||[];
  const codes=watching?data.demonstration:live?decision.codes||[]:[];
  const signals=t?.signals||[];
  const options=rows.filter(r=>t&&r.skill===t.skill&&r.signals.length===signals.length&&r.signals.every(v=>signals.includes(v)));
  const arms=options.map(o=>({arm:o.arm,p:o.arm===t.arm?t.estimate:o.p,active:o.arm===t.arm}));
  const shift=decision?.shift,spatial=t?.skill==='route';
  const count=s?.objects?.filter(o=>o.kind!=='unknown').length||0;
  const inputs=[
    {text:s?.player?'Player':'No player',present:!!s?.player,active:(lesson||!!t)&&!!s?.player},
    {text:s?count+' object'+(count===1?'':'s'):'Objects',present:count>0,active:(lesson||spatial)&&count>0},
    lesson?{text:'Contrast',present:!!s?.pixels?.length,active:!!s?.pixels?.length&&!s?.player&&!s?.objects?.length}:
      {text:shift?pct(shift.fraction)+' move':'Motion',present:!!shift,active:!!t&&!spatial&&!!shift}
  ];
  const wait=s?.phase==='menu'||s?.phase==='over',m=controls||{};
  const keys=Array.from(new Set([...codes,...(wait?[m.start,m.restart]:[]),m.left,m.right,m.up,m.down,m.action].filter(Boolean)))
    .slice(0,5).sort((a,b)=>{
      const order=[m.left,m.right,m.up,m.down,m.action,m.start,m.restart];return order.indexOf(a)-order.indexOf(b)
    }).map(k=>({code:k,active:codes.includes(k)}));
  if(lesson)arms.push({arm:imitation?'Recall':codes.length?'Your move':'Waiting',active:!!codes.length});
  else if(!arms.length&&live&&codes.length)arms.push({arm:s?.phase==='over'?'Replay':'Start',active:true});
  const outcome=watching?'':decision?.event||'',time=watching?0:decision?.lastEvent||0;
  // A skill may have two rows with the same arm. Infer only from the actual
  // graded event, including inverted opponent counts, never the active row.
  const label=outcome.split(' / ')[1]||'';
  const success=label==='win'||/^opponent -/.test(label)||(!/^opponent /.test(label)&&label.includes('+'));
  const result=success?mint:label==='loss'||/[+-]/.test(label)?coral:lilac;
  return {live:live&&!!s,inputs,arms,keys,lesson,skill:watching?'observe':imitation?'imitate':t?.skill||(live?(s?.phase==='waiting'?'waiting':'start'):'idle'),
    gate:t?(signals.join(' ')||(spatial?'clear':shift?'quiet':'base')):s?.phase||'waiting',
    source:watching?'your turn':imitation?'example':t?.reason||'',outcome,time,result,trial:!!t,seen:!!s};
}
function mount(canvas){
  const c=canvas.getContext('2d'),reduced=root.matchMedia('(prefers-reduced-motion: reduce)');
  let state=read({}),pulses=[],lastSend=-Infinity,feedback=-Infinity,raf=0,prevDraw=-Infinity;
  const font='system-ui,"Segoe UI",sans-serif';
  function draw(now){
    const W=canvas.clientWidth,H=canvas.clientHeight;
    if(!W||!H)return;
    const ratio=Math.min(3,root.devicePixelRatio||1);
    if(canvas.width!==Math.round(W*ratio))canvas.width=Math.round(W*ratio);
    if(canvas.height!==Math.round(H*ratio))canvas.height=Math.round(H*ratio);
    const scale=Math.min(W/340,H/176);
    if(!scale)return;
    c.setTransform(ratio*scale,0,0,ratio*scale,0,0);
    const w=W/scale,h=H/scale,y=(h-24)/2,x=w*.339,choice=w*.602,output=w-31,sense=62;
    const upper=y*.61,lower=y*1.39,floor=h-35;
    c.globalAlpha=1;c.fillStyle=ink;c.fillRect(0,0,w,h);
    c.lineCap='round';c.lineJoin='round';c.textBaseline='middle';
    const z=Math.max(.92,Math.min(1.07,1/scale));
    function text(str,tx,ty,color,size=11,weight=560,align='center',limit=200){
      c.font=weight+' '+(size*z)+'px '+font;c.textAlign=align;c.fillStyle=color;c.fillText(str,tx,ty,limit);
    }
    function stroke(color,width=1){
      c.strokeStyle=color;c.lineWidth=width;c.stroke();
    }
    function circle(cx,cy,r,fill,outline,width){
      c.beginPath();c.arc(cx,cy,r,0,tau);
      if(fill){c.fillStyle=fill;c.fill()}
      if(outline)stroke(outline,width);
    }
    function aura(cx,cy,size,color,alpha){
      const g=c.createRadialGradient(cx,cy,0,cx,cy,size);
      g.addColorStop(0,color);g.addColorStop(1,color+'00');
      c.globalAlpha=alpha;c.fillStyle=g;c.fillRect(cx-size,cy-size,2*size,2*size);c.globalAlpha=1;
    }
    function line(a,b,d,e,color,width=1){
      c.beginPath();c.moveTo(a,b);c.lineTo(d,e);stroke(color,width);
    }
    function star(cx,cy,color,r){
      aura(cx,cy,r*3,color,.45);
      line(cx-r,cy,cx+r,cy,color,.6);line(cx,cy-r,cx,cy+r,color,.6);
      circle(cx,cy,r*.48,white);
    }
    function wire(ax,ay,bx,by,color,on,leg,predicate){
      const half=(ax+bx)/2;
      c.beginPath();c.moveTo(ax,ay);c.bezierCurveTo(half,ay,half,by,bx,by);
      stroke(on?color+'8a':'#28354b',on?1.6:1);
      for(const signal of pulses){
        if(!predicate(signal.data))continue;
        const t=(now-signal.at-leg*98)/124;
        if(t<0||t>1)continue;
        // Evaluate the same cubic used for the wire, leaving a short trail.
        const point=u=>{
          const v=1-u;
          return [v*v*v*ax+3*u*v*half+u*u*u*bx,ay+(by-ay)*u*u*(3-2*u)];
        };
        const end=point(t),tail=point(Math.max(0,t-.17));
        line(...tail,...end,color,2);star(...end,color,3.35);
      }
    }
    const {inputs,arms,keys,trial,live,gate,skill,time,outcome,result}=state;
    const lit=live&&arms.some(a=>a.active);
    const feedbackAge=now-feedback;
    const recent=outcome&&now-time<1800;
    const current=arms.find(a=>a.active);
    const age=now-lastSend;
    // One luminous fiber for each active sense, plus a double ring for
    // the two candidate actions. Radius and opacity reflect the estimate.
    const angle=lit&&!reduced.matches?now*.00075:0;
    const a=arms.find(r=>r.active)?.p??.5;
    aura(x,y,78,lilac,lit?.15:.055);
    aura(choice,lit&&arms[0]?.active?upper:lower,58,mint,lit?.09:0);
    c.save();c.globalCompositeOperation='lighter';
    for(let l=0;l<3;l++){
      const color=[mint,'#89bbff','#c38fff'][l],strength=inputs[l].active?.63:.09;
      for(let j=0;j<7;j++){
        c.beginPath();
        const alpha=(.85-j*.074)*strength;
        for(let k=0;k<=110;k++){
          const t=k*tau/110;
          const u=t+angle+l*2.094;
          const wave=Math.cos(3*t+angle*1.4+l*1.8+j*.13);
          const r=27+a*8+j*1.3+wave*(3+j*.52);
          const xp=x+r*Math.cos(u)*1.16;
          const yp=y+r*(Math.sin(u)*.76+Math.cos(u*2+angle)*.19);
          if(k===0)c.moveTo(xp,yp);else c.lineTo(xp,yp);
          if((k+j)%11===0){
            c.fillStyle=color;c.globalAlpha=alpha;c.fillRect(xp-.55,yp-.55,1.1,1.1);
          }
        }
        c.globalAlpha=alpha*.61;stroke(color,.52);
      }
    }
    c.restore();
    for(let i=0;i<2;i++)aura(x,y+(i?26:-26),23,ink,.89);
    for(const [cx,name] of [[34,'SENSE'],[x,'SKILL'],[choice,state.lesson?'EXAMPLE':'TACTIC / EST.'],[output,'KEYS']])
      text(name,cx,12,muted,9.6,710);
    // A feedback path is only energized by a change in the scored event.
    const pad=keys.length<=3?Math.min(30,y*.4):20;
    const startX=output,startY=y+Math.max(0,keys.length-1)*pad/2+9;
    const returnX=x,returnY=y+38;
    c.beginPath();c.moveTo(startX,startY);c.lineTo(startX,floor-7);c.quadraticCurveTo(startX,floor,startX-7,floor);
    c.lineTo(returnX+7,floor);c.quadraticCurveTo(returnX,floor,returnX,floor-7);c.lineTo(returnX,returnY);
    stroke(recent?result+'aa':dim,1.15);
    const ret=recent?result:quiet;
    line(returnX-3,returnY+4,returnX,returnY,ret);line(returnX,returnY,returnX+3,returnY+4,ret);
    if(feedbackAge>=0&&feedbackAge<615&&!reduced.matches){
      const t=feedbackAge/615;star(startX-7+(returnX-startX+14)*t,floor,result,4);
    }
    inputs.forEach((v,i)=>{
      const sy=y+(i-1)*y*.49;
      wire(sense,sy,x,y,mint,v.active,0,d=>d.inputs[i].active);
      text(v.text,sense-9,sy,v.present?white:muted,10.45,580,'right',sense-14);
      if(v.active)aura(sense,sy,11,mint,.26);
      circle(sense,sy,3.75,v.active?mint:ink,v.present?mint:quiet,1.2);
    });
    const alternatives=arms.length?arms:[{arm:'Ready',active:false}];
    const ay=i=>alternatives.length===1?y:i===0?upper:lower;
    const ky=i=>y+(i-(keys.length-1)/2)*pad;
    alternatives.forEach((o,i)=>{
      wire(x,y,choice,ay(i),lilac,o.active,1,d=>d.arms.some(a=>a.active&&a.arm===o.arm));
      keys.forEach((k,j)=>wire(choice,ay(i),output-20,ky(j),mint,k.active&&o.active,2,
        d=>d.arms.some(a=>a.active&&a.arm===o.arm)&&d.keys.some(v=>v.code===k.code&&v.active)));
    });
    if(lit&&age>=98&&age<=230&&!reduced.matches){
      const f=(age-98)/132;c.globalAlpha=1-f;circle(x,y,15+f*7,null,lilac,1.25);c.globalAlpha=1;
    }
    circle(x,y,15,ink,lit?lilac:dim,1.45);
    circle(x,y,10,lit?'#342c56':'#1b263c',lit?'#8271b4':dim,.95);
    if(lit){aura(x,y,18,lilac,.24);star(x,y,lilac,6.2)}
    else circle(x,y,3,quiet);
    text(cap(skill),x,y-26,lit?white:muted,12.25,680,'center',62);
    text(gate,x,y+26,lit?lilac:muted,10.5,600,'center',66);
    alternatives.forEach((o,i)=>{
      const cy=ay(i),on=o.active;
      if(on)aura(choice,cy,21,lilac,.25);
      circle(choice,cy,10.5,ink,on?'#504969':dim,2);
      if(Number.isFinite(o.p)){
        c.beginPath();c.arc(choice,cy,10.5,-tau/4,tau*(o.p-.25));stroke(on?lilac:muted,2.5);
      }
      circle(choice,cy,4.5,on?lilac:dim);
      if(on)circle(choice,cy,2,white);
      const label=cap(o.arm)+(Number.isFinite(o.p)?' '+pct(o.p):'');
      text(label,choice,cy+(i===0?-18:18),on?white:muted,11,670,'center',86);
    });
    keys.forEach((k,j)=>{
      const cy=ky(j),on=k.active;
      const name=keyName(k.code),arrow=k.code.startsWith('Arrow');
      if(on)aura(output,cy,25,mint,.17);
      c.beginPath();c.roundRect(output-20,cy-8.4,40,16.8,5);
      c.fillStyle=on?mint:'#151f32';c.fill();stroke(on?mint:dim);
      text(name,output,cy-.3,on?ink:muted,arrow?14:10.4,730,'center',35);
    });
    if(!keys.length)text('None',output,y,muted,10.5);
    const summary=outcome?cap(outcome):state.lesson?(skill==='imitate'?'Following your example':'Watching mapped controls'):trial?'Awaiting outcome':state.seen?'No active trial':'Waiting for game';
    circle(11,h-14,2.6,outcome?result:quiet);
    text(summary,20,h-14,outcome?result:muted,10.9,590,'left',w-125);
    const mode=state.source||(live?'starting':'standby');
    text(mode.toUpperCase(),w-9,h-14,current?lilac:quiet,9.5,700,'right',92);
  }
  function frame(now){
    raf=0;
    pulses=reduced.matches?[]:pulses.filter(p=>now-p.at<=335);
    const moving=!reduced.matches&&(pulses.length||now-feedback<620);
    if(!moving||now-prevDraw>=26){draw(now);prevDraw=now}
    if(moving)raf=root.requestAnimationFrame(frame);
  }
  function repaint(){if(!raf)raf=root.requestAnimationFrame(frame)}
  function update(data={}){
    const previous=state,now=performance.now();
    state=read(data);
    if(!state.live||reduced.matches){pulses=[];feedback=lastSend=-Infinity}
    else{
      if(state.time&&state.outcome&&state.time!==previous.time&&now-state.time<600)feedback=state.time;
      if(state.arms.some(a=>a.active)&&now-lastSend>=162){
        lastSend=now;pulses.push({at:now,data:state});
      }
    }
    const a=state.arms.find(v=>v.active);
    const desc=[...state.inputs.filter(i=>i.present).map(i=>i.text),state.skill,
      a?cap(a.arm)+(Number.isFinite(a.p)?' estimated success '+pct(a.p):''):'',
      state.keys.filter(k=>k.active).map(k=>k.code).join(' '),state.outcome].filter(Boolean).join('. ');
    if(canvas.getAttribute('aria-label')!==desc)canvas.setAttribute('aria-label',desc);
    repaint();
  }
  const observer=new ResizeObserver(repaint);observer.observe(canvas);
  reduced.addEventListener('change',repaint);repaint();
  return {update,destroy(){
    observer.disconnect();reduced.removeEventListener('change',repaint);
    if(raf)root.cancelAnimationFrame(raf);
  }};
}
if(typeof module!=='undefined'&&module.exports)module.exports={read};
else root.GameWiring={mount};
})(globalThis);
