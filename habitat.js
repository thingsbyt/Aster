'use strict';
// Project only controller and instrument readings. This view has no authority
// to execute a tool, change a policy or store a page, prompt or model output.
(function(root){
const palettes=['#83f0d8','#ffce82','#c9a2ff','#91c9ff','#ff9587'];
const names=['Defender','Director','Curiosity','Browser'];
const titles={
 CRUISE:'Stay the course',SPIKE_EFFORT:'Increase effort',SUMMON_CRITIC:'Request review',
 LOOK_EYES:'Inspect visually',FORAGE_LIBRARY:'Consult memory',BREAK_LOOP_PIVOT:'Change approach',
 PAUSE_FOR_USER:'Ask for help'
};
const description={
 CRUISE:'No change in strategy requested.',SPIKE_EFFORT:'Spend more reasoning effort on the next step.',
 SUMMON_CRITIC:'Ask a second pass to check the work.',LOOK_EYES:'Check the visible page for information that text may miss.',
 FORAGE_LIBRARY:'Look for relevant prior experience.',BREAK_LOOP_PIVOT:'Try a different route after stalled progress.',
 PAUSE_FOR_USER:'Return control to you before proceeding.'
};
const pretty=t=>String(t||'').replaceAll('_',' ').replace(/^\w/,c=>c.toUpperCase()).slice(0,65);
const n=v=>Number.isFinite(v)?Math.max(0,Math.min(1,v)):null;
function observer(onChange){
  let timeline=[],running=false,serial=0,base={},stepKey='',time=0;
  const push=(who,title,why,tag,alert=false,signal=null)=>{
    const frame={...base,seq:++serial,ms:Date.now()-time,who,title,why,tag,alert,signal};
    timeline.push(frame);if(timeline.length>240)timeline.shift();
    onChange(frame,timeline,running);
  };
  return ({type,value})=>{
    const v=value||{};
    if(type==='task-running'&&value){
      timeline=[];base={};stepKey='';running=true;serial=0;time=Date.now();
      push(0,'A new task begins','Waiting for the first tool or controller decision.','Started');return;
    }
    if(type==='defender-signal'&&root.DefenderTrace?.project(type,value)){
      if(!time)time=Date.now();
      const [tag,title,why]=root.DefenderTrace.item(value);
      push(0,title,why,tag,['Stopped','Isolated'].includes(tag));return;
    }
    if(!running)return;
    if(type==='habitat-director'){
      base.posture=pretty(v.appliedLabel||'Standard flow');
      const held=v.assignment==='holdout',rest=v.assignment==='rest';
      push(1,base.posture,v.shadowMode?'Observation only. The suggested approach was '+pretty(v.recommendedLabel)+'.':held?'Standard guidance is running as a comparison for this task.':rest?'A measured regression paused optional guidance for this group.':'Selected for '+pretty(v.taskKind||'this task')+'. Results are assessed separately.',v.shadowMode?'Shadow':held?'Holdout':rest?'Rest':'Selected');
    }
    if(type==='unit-pip'){
      const d=v.lastDecision;
      Object.assign(base,{energy:n(v.body?.energy),clarity:n(v.body?.clarity),surprise:n(v.mind?.surprise),
        mode:v.mode,updates:v.mind?.totalUpdates,safe:v.protection?.plasticity?.curiositySafeZone,
        frozen:v.protection?.plasticity?.frozen,stage:v.turchin?.stage,stuck:!!v.mind?.stuckActive});
      if(!d||!Number.isFinite(d.step))return;
      const key=[d.step,d.action,d.applied,d.awake].join('/');
      if(stepKey===key)return;
      stepKey=key;
      const wake=(d.wakeReasons||[]).slice(0,2).map(pretty).join(', ');
      const prefix=d.applied?'': 'Observed only. ';
      const cue=wake?' Triggered by '+wake.toLowerCase()+'.':v.infoGain?.circular?' Repeated observations returned to an earlier state.':v.infoGain?.lowGain?' Recent observations added little information.':'';
      push(0,titles[d.action]||pretty(d.action),prefix+(description[d.action]||'Controller decision recorded.')+cue,d.applied?'Applied':'Observed',!!d.withdrawalReflex,d.action);
    }
    if(type==='habitat-action'){
      const action={
        snap_eyes:['Captured the page','Defender took a visual reading of the current page.','LOOK_EYES'],
        metabolic_fold:['Compressed context','Defender folded an earlier block to make space. '+(v.savedTokens?'Estimated tokens freed '+v.savedTokens.toLocaleString()+'.':''),'FORAGE_LIBRARY'],
        circuit_pivot:['Changed direction','Defender responded to a repeated pattern by reducing effort and suggesting a different route.','BREAK_LOOP_PIVOT'],
        sandbox_throttle:['Paused tools','Defender temporarily restricted sandbox actions while reviewing risk.','PAUSE_FOR_USER'],
        empirical_nudge:['Sent a correction','Defender used past performance to guide the next step.','SPIKE_EFFORT']
      }[v.kind];
      if(Array.isArray(action))push(0,action[0],action[1],'Executed',false,action[2]);
    }
    if(type==='habitat-step'){
      const verification=v.action==='verification',issue=!v.ok;
      const web=/page|site|link|control|field|tab|search|browse|scroll/.test(v.action);
      const label=verification?'Verification detected':pretty(v.action);
      push(3,label,verification?'The page looks like a verification screen. Checking whether it needs your attention.':issue?'The tool did not complete successfully. Review the activity in chat.':v.verified?'Aster observed the requested change after the action.':web?'The browser returned a result. A successful read alone cannot confirm the task is done.':'The tool returned a result. Review the task receipt for independent checks.',verification?'Check':issue?'Failed':v.verified?'Verified':'Returned',issue);
    }
    if(type==='human-check'&&value)push(3,v.granted?'Frame allowed':'Waiting for you',v.granted?'A temporary permission was granted for this tab. You still handle the check.':'Aster has suspended retries. Return to the browser to handle verification.','Handoff',true);
    if(type==='habitat-curiosity'){
      base.proposal=!!v.proposed;
      push(2,v.proposed?'Lesson proposed':'Candidate evaluated',v.proposed?'A pattern passed the controller checks. Review the proposed lesson in Defender Observatory. It has not been accepted automatically.':'The episode produced a possible lesson. No new proposal was recorded.',v.proposed?'Proposed':'Reviewed');
    }
    if(type==='unit-receipt'){
      base.status=v.status;
      push(0,pretty(v.status),v.status==='paused_for_review'?'The task stopped for human review. No further tool calls are running.':'The task receipt lists '+(v.verifiedSteps?.length||0)+' recent verified steps. Check the deliverable before relying on the result.','Receipt',v.status!=='completed');
    }
    if(type==='task-running'&&!value){running=false;if(!base.status)push(0,'Run ended','No final Unit receipt was observed.','Ended');else onChange(timeline.at(-1),timeline,false);}
  };
}
const TAU=Math.PI*2;
function rand(seed){return ()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};}
function dot(c,x,y,r,color){c.fillStyle=color;c.beginPath();c.arc(x,y,r,0,TAU);c.fill();}
function glow(c,x,y,r,color,opacity=1){
  const g=c.createRadialGradient(x,y,0,x,y,r);g.addColorStop(0,color);g.addColorStop(1,color+'00');
  c.save();c.globalAlpha*=opacity;c.fillStyle=g;c.fillRect(x-r,y-r,2*r,2*r);c.restore();
}
function stroke(c,pts,color,width=1){
  c.strokeStyle=color;c.lineWidth=width;c.beginPath();
  for(const p of pts)c.lineTo(...p);c.stroke();
}
function ring(c,x,y,a,b,col,width=1,angle=0){
  c.beginPath();c.ellipse(x,y,a,b,angle,0,TAU);c.strokeStyle=col;c.lineWidth=width;c.stroke();
}
function backdrop(canvas){
  const c=canvas.getContext('2d'),R=rand(873);c.scale(canvas.width/960,canvas.height/540);
  const sky=c.createLinearGradient(0,0,0,540);
  for(const [i,col] of [[0,'#070d1c'],[.33,'#102a40'],[.52,'#1a4b58'],[.8,'#081c29'],[1,'#060e18']])sky.addColorStop(i,col);
  c.fillStyle=sky;c.fillRect(0,0,960,540);
  glow(c,460,215,300,'#64bbbf',.26);glow(c,813,151,214,'#8157aa',.21);
  for(let i=0;i<690;i++){
    const x=R()*960,y=R()*250;
    c.globalAlpha=R()*.64;dot(c,x,y,.2+R()*.9,'#e1fafb');
    if(i%39===0){glow(c,x,y,7,'#a9eaff',.7);stroke(c,[[x,y-3],[x,y+3]],'#d8f0ff',.7);}
  }
  c.globalAlpha=1;
  // Fine luminous ribbons weave through the upper atmosphere.
  for(let k=0;k<54;k++){
    const p=[];
    for(let x=-20;x<=980;x+=5)p.push([x,86+32*Math.sin(x*.009+k*.009)+Math.cos(x*.019+k*.04)*18+k*.83-x*.034]);
    stroke(c,p,k<25?'#65ffde09':'#8ebcfa0d',.9);
  }
  for(let j=0;j<4;j++){
    const p=[];let y=0;
    for(let x=-2;x<=965;x+=3){
      y=y*.93+R()*8-4;
      p.push([x,172+j*25+Math.sin(x*.014+j)*25+Math.cos(x*.033-j)*9+y-47*Math.pow(Math.abs(x-480)/480,1.3)]);
    }
    c.beginPath();p.forEach(p=>c.lineTo(...p));c.lineTo(966,300);c.lineTo(-2,300);c.closePath();c.fillStyle=['#1d475a','#153949','#102b3c','#0e2333'][j];c.fill();
    stroke(c,p,'#79e9ee38',1.1);
  }
  const lake=c.createLinearGradient(0,269,0,540);lake.addColorStop(0,'#123948');lake.addColorStop(1,'#07101b');
  c.fillStyle=lake;c.fillRect(0,269,960,271);
  glow(c,482,277,115,'#f8b971',.13);
  for(let i=0;i<2200;i++){
    const x=R()*960,y=269+R()*270,w=R()*(3+(y-269)*.12);
    c.globalAlpha=.02+R()*.14;stroke(c,[[x,y],[x+w,y]],Math.abs(x-480)<30+R()*50?'#ffcb97':'#85d3e3',.7+R());
  }c.globalAlpha=1;
  // Layered peninsulas, with contour lines and a seeded miniature forest.
  function shore(x,y,w,h,col,reverse){
    c.save();c.translate(x,y);c.scale(reverse?-1:1,1);
    for(let i=0;i<13;i++)ring(c,0,16,w*.78+i*5,h*.55+i*3,col+'21',.65);
    const ridge=(u,k)=>Math.cos(u*6+k*.009)*.12+Math.sin(u*14.3)*.05+Math.sin(u*32+k*.043)*.025;
    for(let k=0;k<70;k++){
      const a=1-k/85,p=[];
      for(let j=0;j<=170;j++){
        const u=j*TAU/170,b=a+ridge(u,k)*a;
        p.push([w*b*Math.cos(u)-k*.65,h*b*Math.sin(u)-k*.89]);
      }
      c.beginPath();p.forEach(t=>c.lineTo(...t));c.closePath();c.fillStyle=k<22?'#0a1825':k<46?'#0c2531':'#123541';c.fill();
      stroke(c,p,col+(k%6===0?'55':'14'),k%6===0?1.16:.58);
    }
    for(let i=0;i<225;i++){
      const t=R()*TAU,r=Math.sqrt(R())*.67;
      const px=Math.cos(t)*w*r-27,py=Math.sin(t)*h*r-30-20*(1-r),ht=(.5+R())*(5+(1-r)*15);
      if(px<-w*.34&&R()>.25){
        c.fillStyle='#081e29';c.beginPath();c.moveTo(px-ht*.19,py);c.lineTo(px,py-ht);c.lineTo(px+ht*.19,py);c.fill();
        stroke(c,[[px,py-ht],[px+ht*.19,py]],col+'55',.75);
      }else{const z=R()*1.3;dot(c,px,py,z,col+'80');if(i%13===0)glow(c,px,py,6,col,.5);}
    }
    c.restore();
  }
  shore(478,324,122,33,'#efbd79',false);
  shore(200,409,206,64,'#67ebc5',false);
  shore(792,403,180,60,'#b796f5',true);
  for(let j=0;j<2;j++)for(let k=0;k<25;k++){
    const p=[];for(let x=0;x<=965;x+=3)p.push([x,504+j*24+Math.cos(x*.012+j*2)*26+Math.sin(x*.022)*6+k*2]);
    c.beginPath();p.forEach(t=>c.lineTo(...t));c.lineTo(970,560);c.lineTo(-5,560);c.fillStyle='#071320';c.fill();stroke(c,p,'#28617166',.8);
  }
}
function ray(c,x,y,t,hit){
  c.save();c.translate(x,y);glow(c,0,2,112,'#38efdb',.22);
  for(let j=-8;j<=8;j++){
    const p=[];
    for(let k=0;k<45;k++){
      const a=k/44;p.push([j*1.6*(1-a)+Math.sin(a*6-t*1.4+j*.07)*a*15+12*a*a,4+a*(82+j*3)+4*Math.sin(j*8)]);
    }
    stroke(c,p,'#70ddc781',.92);
  }
  for(const sign of [-1,1]){
    for(let j=0;j<=39;j++){
      const p=[];
      for(let k=0;k<=54;k++){
        const u=k/54,s=Math.sin(u*Math.PI),amp=Math.sin(t*1.55-u*3.2);
        p.push([sign*(4+u*(96-j*.49)+s*7),-8-s*27+u*amp*24+j*(.47+s*.7)+9*u*u]);
      }
      stroke(c,p,j%7===0?'#ccfff0':'#58e2cc99',j%7===0?1.35:.83);
    }
  }
  for(let k=0;k<8;k++)ring(c,0,-5,8+k*1.9,24-k*.65,'#c2fff6a8',.8);
  glow(c,0,-5,27,'#d3fff4',.84);dot(c,0,-5,5,'#e1fffa');dot(c,0,-5,2,'#104148');
  if(hit)ring(c,0,0,123,82,'#acffe499',1.35);
  c.restore();
}
function compass(c,x,y,t,hit){
  c.save();c.translate(x,y);glow(c,0,0,124,'#ffae50',.2);
  for(let j=0;j<6;j++)ring(c,0,0,68,17+j*4,'#f9c5799c',.9,t*.21+j*Math.PI/3);
  for(let j=0;j<8;j++){
    const a=j*TAU/8+t*.16,u=Math.cos(a)*83,v=Math.sin(a)*83;
    dot(c,u,v,1.8,'#ffd688');if(j%2===0)glow(c,u,v,9,'#ffbc44',.4);
  }
  c.rotate(Math.sin(t*.48)*.16);
  for(let j=0;j<4;j++){
    c.rotate(Math.PI/2);c.fillStyle=j%2?'#ffe3a0':'#dda459';
    c.beginPath();c.moveTo(0,-45);c.lineTo(13,-3);c.lineTo(0,-9);c.lineTo(-13,-3);c.closePath();c.fill();
    stroke(c,[[0,-45],[0,-9]],'#fff6c5',1.5);
  }
  glow(c,0,0,24,'#fff0a8',.88);dot(c,0,0,7,'#fff6d1');
  if(hit)ring(c,0,0,96,96,'#ffdb9e99',1.3);c.restore();
}
function bloom(c,x,y,t,proposal,hit){
  c.save();c.translate(x,y);glow(c,0,0,96,'#b35ef7',.22);
  for(let i=0;i<9;i++){
    const p=[];for(let k=0;k<78;k++)p.push([Math.sin(k*.045+t*.65)*10+i-4,k*1.25]);
    stroke(c,p,'#ce8ef47f',.96);
  }
  const open=proposal?1:.68;
  for(let i=0;i<17;i++){
    c.save();c.rotate(i*2.4+t*.049);
    const size=(60-i*1.9+Math.sin(t+i)*2)*open;
    for(let k=0;k<6;k++)ring(c,0,-size*.65,size*.32-k*.83,size*.65,'#d1a2ff9a',.98);
    dot(c,0,-size*1.3,2,'#e3ccff');c.restore();
  }
  glow(c,0,0,26,'#ebcaff',.85);dot(c,0,0,5,'#fff8fc');
  if(hit)ring(c,0,0,90,90,'#d9bcff99',1.35);
  c.restore();
}
const places=[[214,232],[480,143],[760,235],[480,393]];
function scene(canvas){
  const bg=document.createElement('canvas');bg.width=1440;bg.height=810;backdrop(bg);
  const c=canvas.getContext('2d');canvas.width=1440;canvas.height=810;c.scale(1.5,1.5);
  const R=rand(11),dust=Array.from({length:90},()=>[R()*960,R()*285+123,R()*6,R()*1.5]);
  return function(t,f,sel,age){
    c.drawImage(bg,0,0,960,540);
    for(const [x,y,k,r] of dust){c.globalAlpha=.48+.41*Math.sin(t*.9+k);dot(c,x+6*Math.sin(t*.6+k),y+8*Math.cos(k+t*.4),r,k<2?'#fdd994':'#b7f9f5');}c.globalAlpha=1;
    const active=f?.who??0,col=f?.alert?palettes[4]:palettes[active];
    for(let i=0;i<3;i++){
      const [x,y]=places[i],path=[];
      for(let j=0;j<=65;j++){const a=j/65;path.push([x+(480-x)*a,y+(393-y)*a+78*Math.sin(a*Math.PI)]);}
      c.setLineDash([3,6]);stroke(c,path,palettes[i]+'69',1.3);c.setLineDash([]);
      if(f&&age<1.3&&(active===i||active===3)){
        const k=Math.min(65,Math.floor(age/1.3*65)),idx=active===3?65-k:k;
        glow(c,...path[idx],15,col,.88);dot(c,...path[idx],3,'#fffeef');
        stroke(c,path.slice(Math.max(0,idx-6),idx+1),col,1.7);
      }
    }
    for(let j=0;j<8;j++)ring(c,480,396,34+j*8,10+j*2.6,col+(j%2?'7b':'30'),.9);
    glow(c,480,393,46,col,.45);dot(c,480,393,6,col);
    // A detected signal changes the geometry for that decision. Faint, dashed
    // paths are recommendations only. Bright paths show applied directives.
    const phase=Math.min(1,age/1.8),wave=Math.sin(phase*Math.PI),signal=f?.signal;
    const ux=214+(signal==='BREAK_LOOP_PIVOT'?55*wave:0);
    const uy=232+7*Math.sin(t*.98)-(signal==='SPIKE_EFFORT'?43*wave:0);
    if(signal&&signal!=='CRUISE'){
      c.save();c.globalAlpha=f.tag==='Observed'?.52:.94;
      if(f.tag==='Observed')c.setLineDash([4,5]);
      if(signal==='LOOK_EYES'){
        const bx=456+Math.sin(phase*TAU)*65;
        c.beginPath();c.moveTo(ux,uy);c.lineTo(bx-50,417);c.lineTo(bx+50,417);c.closePath();
        c.fillStyle='#76f8e924';c.fill();c.strokeStyle='#71f4d1';c.stroke();
        ring(c,bx,417,50,13,'#82ffdf',2);
      }else if(signal==='PAUSE_FOR_USER'){
        for(const x of [-9,9])stroke(c,[[ux+x,uy-55],[ux+x,uy-84]],'#ffd197',7);
      }else if(signal==='FORAGE_LIBRARY'||signal==='SUMMON_CRITIC'){
        const target=signal==='FORAGE_LIBRARY'?[760,235]:[480,143];
        const path=Array.from({length:90},(_,i)=>[ux+(target[0]-ux)*i/89,uy+(target[1]-uy)*i/89-58*Math.sin(i/89*Math.PI)]);
        stroke(c,path,'#b6fbea',1.5);glow(c,...path[Math.round(phase*89)],18,'#ccfff3');
      }else for(let i=0;i<3;i++)ring(c,ux,uy,84+i*17+14*wave,45+i*15,'#82ffe088',1);
      c.restore();
    }
    if(f?.alert){
      for(let j=0;j<3;j++)ring(c,480,393,54+j*16+16*wave,20+j*6,'#ff948aaa',1.65);
    }
    ray(c,ux,uy,t,sel===0);
    c.save();c.translate(480,143);c.rotate(active===1?phase*Math.PI*.5:0);c.translate(-480,-143);
    compass(c,480,143+4*Math.cos(t*.8),t,sel===1);c.restore();
    bloom(c,760,235+4*Math.sin(t*.82),t,!!f?.proposal,sel===2);
  };
}

const percent=v=>v==null?'Waiting':Math.round(100*v)+'%';
function mount(host,{close,replay,summary,preview=false}={}){
  const add=(tag,cl,text,parent=host)=>{
    const e=document.createElement(tag);e.className='hv-'+cl;if(text!=null)e.textContent=text;parent.append(e);return e;
  };
  const btn=(text,cl,p,fn)=>{const e=add('button',cl,text,p);e.type='button';e.onclick=fn;return e;};
  host.classList.add('hv');
  const head=add('header','head'),name=add('div','name',null,head);
  add('span','spark','✳',name);add('strong','title','Habitat',name);
  const state=add('span','live','Standby',head);
  const motion=btn('Motion on','motion',head,()=>{animate=!animate;paint();});
  if(close){const b=btn('×','close',head,close);b.setAttribute('aria-label','Close Habitat');}
  const grid=add('div','grid'),world=add('div','world',null,grid);
  const cv=add('canvas','field',null,world);cv.setAttribute('aria-hidden','true');
  const top=add('div','sky',null,world);
  const stage=add('span','stage','',top),elapsed=add('span','clock','',top);
  const panel=add('section','panel',null,grid);
  const meta=add('div','meta',null,panel),actor=add('span','actor','',meta),tag=add('span','tag','',meta);
  const action=add('h2','action','',panel),why=add('p','why','',panel);
  const sensors=add('div','sensors',null,panel);
  const meters=['Energy','Clarity','Surprise'].map((name,i)=>{
    const row=add('div','meter',null,sensors),title=add('span','gauge',name,row),bar=add('div','bar',null,row),fill=add('div','fill',null,bar),value=add('b','value','',row);
    row.title=['Controller resource estimate. This is not GPU usage.','Controller estimate of how clear the current state is.','Prediction error recorded by Defender. Higher means less expected.'][i];
    return {fill,value};
  });
  const more=add('div','more',null,panel);add('span','caption','Recent activity',more);
  const list=add('div','list',null,panel);list.setAttribute('aria-label','Inspect the last four events');
  const strip=add('div','strip'),play=btn('Play','play',strip,()=>togglePlay());
  const track=add('div','track',null,strip),bars=add('div','bars',null,track),slider=add('input','slider',null,track);
  slider.type='range';slider.min='0';slider.step='1';slider.max='0';slider.setAttribute('aria-label','Scrub through recorded events');
  const count=add('span','count','0 / 0',strip);
  const follow=btn('Latest','follow',strip,()=>{pause();pinned=false;inspect=null;paint();});
  const end=add('div','end');
  add('span','legend',preview?'Recorded test run. No active model connection.':'Select a figure to inspect it. Scrub to review decisions.',end);
  const learning=add('span','learn','',end);
  let timeline=replay||[],live=false,idx=0,pinned=false,inspect=null,animate=!matchMedia('(prefers-reduced-motion: reduce)').matches,playing=null;
  let shown=false,draw=null,stamp=0,raf,lastPaint=0,lastFrame=null;
  const buttons=names.map((n,i)=>{
    const b=btn(n,'point',world,()=>{pause();inspect=inspect===i?null:i;paint();});
    b.style.setProperty('--actor',palettes[i]);b.dataset.place=String(i);
    b.setAttribute('aria-label','Inspect '+n);
    return b;
  });
  function locate(e){
    const rect=cv.getBoundingClientRect(),x=960*(e.clientX-rect.left)/rect.width,y=540*(e.clientY-rect.top)/rect.height;
    return places.findIndex(([cx,cy],i)=>((x-cx)/108)**2+((y-cy)/(i===3?42:87))**2<=1);
  }
  cv.onpointermove=e=>{cv.style.cursor=locate(e)<0?'default':'pointer';};
  cv.onclick=e=>{const i=locate(e);if(i>=0)buttons[i].click();};
  function pause(){if(playing)clearInterval(playing);playing=null;play.textContent='Play';}
  function togglePlay(){
    if(playing){pause();return;}
    if(timeline.length<2)return;
    if(!pinned||idx===timeline.length-1)idx=0;
    inspect=null;pinned=true;play.textContent='Pause';paint();
    playing=setInterval(()=>{if(idx>=timeline.length-1)pause();else{idx++;paint();}},1400);
  }
  function jump(i){pause();idx=i;pinned=true;inspect=null;paint();}
  slider.oninput=()=>jump(Number(slider.value));
  function animateScene(t){
    if(!shown||document.hidden)return;
    if(t-lastPaint>=55||!animate){
      lastPaint=t;
      draw(animate?t/1000:0,lastFrame,inspect,animate?(t-stamp)/1000:2);
    }
    if(animate)raf=requestAnimationFrame(animateScene);
  }
  document.addEventListener('visibilitychange',()=>{if(document.hidden){pause();cancelAnimationFrame(raf);}else if(shown)paint();});
  function paint(){
    if(!shown)return;
    if(!draw)draw=scene(cv);
    if(!pinned)idx=Math.max(0,timeline.length-1);
    idx=Math.max(0,Math.min(idx,timeline.length-1));
    const f=timeline[idx]||null,m=f||summary||{};
    const focus=inspect??f?.who??0;
    if(lastFrame!==f)stamp=performance.now();lastFrame=f;
    motion.textContent=animate?'Motion on':'Motion off';motion.setAttribute('aria-pressed',String(animate));
    state.textContent=preview?'Test replay':pinned?'Review':live?'Live':f?'Last task':'Standby';
    state.dataset.on=String(live&&!pinned);
    stage.textContent=(m.stage==null?'':('Stage '+m.stage+'   /   '))+(pretty(m.mode)||'Aster');
    const secs=Math.max(0,Math.floor((m.ms||0)/1000));
    elapsed.textContent=f?String(Math.floor(secs/60)).padStart(2,'0')+':'+String(secs%60).padStart(2,'0'):'';
    const col=f?.alert&&inspect===null?palettes[4]:palettes[focus];
    host.style.setProperty('--hc',col);
    buttons.forEach((b,i)=>{b.dataset.active=String(i===focus);b.setAttribute('aria-pressed',String(inspect===i));});
    actor.textContent=names[focus];
    const last=inspect===null?f:timeline.slice(0,idx+1).reverse().find(t=>t.who===inspect&&!['Receipt','Started','Ended'].includes(t.tag));
    tag.textContent=last?.tag||'Guide';
    const guide=[
      ['The watcher','Defender monitors changes in the task. An observed action is a recommendation. Applied means its control policy was enabled.'],
      ['The navigator','Director chooses a task strategy. Watch for a comparison run, a change of approach or a return to standard guidance.'],
      ['The seed','An unexpected result can become a lesson if the task recovers and passes the controller checks. A proposed lesson still needs review.'],
      ['The crossing','The pool marks tool results. An outgoing pulse is a controller event. A returning pulse is a tool result. Coral marks friction or a handoff.']
    ][focus];
    action.textContent=last?.title||guide[0];why.textContent=last?.why||guide[1];
    [m.energy,m.clarity,m.surprise].forEach((v,i)=>{
      meters[i].value.textContent=percent(v);
      meters[i].fill.style.width=(v||0)*100+'%';
      meters[i].fill.style.background=palettes[i];
    });
    learning.textContent=m.frozen?'Learning frozen':m.proposal?'Lesson awaiting review':m.safe===true?'Curiosity checks open':m.safe===false?'Curiosity on hold':m.updates!=null?m.updates+' controller updates':'';
    list.replaceChildren();
    if(!f)add('p','empty','Run a task in Unit to see its decisions here. Nothing runs just because this view is open.',list);
    for(let i=idx;i>=Math.max(0,idx-3)&&f;i--){
      const h=timeline[i];
      const row=btn('','item',list,()=>jump(i));
      row.style.setProperty('--actor',palettes[h.alert?4:h.who]);
      add('i','led','',row);add('span','item-name',h.title,row);add('span','number',String(h.seq).padStart(2,'0'),row);
      row.title=h.why;
    }
    slider.max=String(Math.max(0,timeline.length-1));slider.value=String(idx);
    slider.disabled=play.disabled=timeline.length<2;follow.disabled=!timeline.length;
    count.textContent=(f?idx+1:0)+' / '+timeline.length;
    bars.replaceChildren();
    timeline.forEach((v,i)=>{
      const b=add('i','tick','',bars);b.style.background=palettes[v.alert?4:v.who];b.style.opacity=i>idx?'.27':'.86';
      b.style.height=(v.alert?29:8+Math.round(19*(v.surprise??.18)))+'px';
    });
    track.style.setProperty('--pos',timeline.length<=1?'0%':100*idx/(timeline.length-1)+'%');
    cancelAnimationFrame(raf);lastPaint=-100;animateScene(performance.now());
  }
  return {
    show(initial){shown=true;if(initial)summary=initial;paint();},
    hide(){shown=false;pause();cancelAnimationFrame(raf);},
    update(frames,running){
      if(timeline!==frames){pinned=false;inspect=null;pause();}
      const anchor=pinned?lastFrame:null;
      timeline=frames;live=running;
      if(anchor)idx=Math.max(0,timeline.indexOf(anchor));
      if(!pinned)paint();
    },
    play:togglePlay
  };
}
root.AsterHabitat={observer,mount};
})(globalThis);
