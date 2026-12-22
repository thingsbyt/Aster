'use strict';
(function(root){
const questions={
 proof:'Does early evidence predict a smooth third step?',
 start:'Does the first action predict the third?',
 steady:'Do two clean actions predict the next one?'
};
const short={start:'First action',proof:'Early evidence',steady:'Two clean actions'};
const decisions={test:'Confirming',adopt:'Adopted',keep:'Kept',withdraw:'Withdrawn',observe:'Watching'};
const objective={accuracy:'Accuracy',effort:'Fewer steps',study:'Study only'};
const rationale={
 accuracy:'Prefer the recovery strategy with a higher verified completion rate.',
 effort:'When completion rates are close, favor fewer steps after a failed attempt.',
 study:'Score predictions quietly. Ecology makes no recovery interventions.'
};
function draw(canvas,state,motion){
 const g=canvas.getContext('2d'),w=canvas.width,h=canvas.height,r=145,x=w/2,y=h/2;
 const chosen=state.champion||state.challenger;
 const color=state.history.at(-1)?.event==='withdraw'?'#ff987a':state.champion?'#7ff0c2':'#c7a6ff';
 g.clearRect(0,0,w,h);g.save();g.translate(x,y);
 const glow=g.createRadialGradient(0,0,30,0,0,r*1.55);
 glow.addColorStop(0,color+'1a');glow.addColorStop(1,color+'00');g.fillStyle=glow;g.fillRect(-x,-y,w,h);
 g.globalCompositeOperation='lighter';
 const turn=Math.PI*2;
 for(let i=0;i<70;i++){
    const k=i/70;
    g.lineWidth=i%10?1.15:1.65;g.strokeStyle=i%10?color+'25':color+'83';g.beginPath();
    for(let j=0;j<=240;j++){
       const a=turn*j/240;
       const radial=r*(.83+.13*Math.sin((chosen?6:5)*a+k*3+motion)+.044*Math.cos(12*a-2*motion)+.32*k);
       g.lineTo(radial*Math.cos(a+k*.44),radial*Math.sin(a+k*.44));
    }
    g.closePath();g.stroke();
 }
 const n=state.n===0&&state.total>0?state.window:state.n;
 for(let i=0;i<state.window;i++){
   const angle=-Math.PI/2+i*turn/state.window;
   g.beginPath();g.strokeStyle=i<n?color:'#264550';g.lineWidth=i<n?6:3;
   g.arc(0,0,212,angle+.035,angle+turn/12-.035);g.stroke();
 }
 g.restore();
}
function mount(host,{add,btn,demo,guide}){
 const main=add('div','study',host),hero=add('section','hero',main),dial=add('div','dial',hero);
 const canvas=add('canvas','bloom',dial);canvas.width=canvas.height=472;canvas.setAttribute('aria-hidden','true');
 const label=add('div','center',dial),total=add('strong','total',label);add('span','sub',label,'SCORED');
 const intro=add('div','intro',hero),tag=add('div','tag',intro),question=add('h2','question',intro),hint=add('p','detail',intro);
 const signals=add('div','signals',main);
 const block=add('div','history',main),line=add('div','passhead',block);
 add('strong','label',line,'Forecast error');add('span','foot',line,'Lower is better');
 const chart=add('div','graph',block);
 const explain=add('p','job',block);
 const side=add('section','panel',host),story=add('div','study-story',side),event=add('div','tag',story);
 const title=add('h2','title',story),info=add('p','detail',story);
 const choice=add('div','objective',side);
 add('span','tag',choice,'Learning objective');
 const controls=add('div','pills',choice);
 const modes=Object.entries(objective).map(([key,name])=>{
   const b=btn(name,'goal',controls,rationale[key],()=>guide(key));
   b.dataset.goal=key;return b;
 });
 const description=add('p','job',choice),rows=add('dl','rows',side);
 let raf=0,lastPaint=-200,current=null,moving=false,selected=null,lastBatch=0;
 const tick=ts=>{
   if(!moving||!current)return;
   if(ts-lastPaint>75){lastPaint=ts;draw(canvas,current,ts*.00048);}
   raf=requestAnimationFrame(tick);
 };
 function hide(){main.hidden=side.hidden=true;cancelAnimationFrame(raf);moving=false;current=null;selected=null;}
 function render(f,move,live,follow){
   const s=f.inquiry;if(!s)return;
   main.hidden=side.hidden=false;current=s;moving=move;
   cancelAnimationFrame(raf);draw(canvas,s,move?performance.now()*.00048:0);if(move)raf=requestAnimationFrame(tick);
   total.textContent=String(s.total);
   tag.textContent='Study '+String(1+Math.floor(s.total/12)).padStart(2,'0')+'   /   '+s.n+' of 12';
   if(s.total>0&&s.n===0)tag.textContent='Study '+String(s.total/12).padStart(2,'0')+'   /   12 of 12';
   question.textContent=questions[s.question];
   hint.textContent='After two actions, compare three predictions with the usual success rate. Score each against action three.';
   signals.replaceChildren();
   for(const [k,v] of Object.entries(short)){
     const unit=add('div','signal',signals);
     unit.dataset.on=k===s.champion?'chosen':k===s.challenger?'test':'';
     add('b','signal-title',unit,v);
     add('span','foot',unit,k===s.champion?'In use':k===s.challenger?'Confirming':'Observing');
     unit.title=questions[k];
   }
   const history=s.history;
   const last=history.at(-1);
   if(lastBatch!==last?.batch){selected=null;lastBatch=last?.batch;}
   const item=history.find(h=>h.batch===selected)||last;
   chart.replaceChildren();
   const error=n=>(100*n).toFixed(1);
   function inspect(h){
     selected=h.batch;
     for(const x of chart.children)x.setAttribute('aria-pressed',String(x.dataset.batch===String(h.batch)));
     explain.textContent='Study '+h.batch+' / '+short[h.topic]+' scored '+error(h.score)+' vs '+error(h.base)+' for the usual rate. '+decisions[h.event]+'.';
   }
   if(item){
     const max=Math.max(.25,...history.flatMap(h=>[h.base,h.score]));
     for(const h of history){
       const b=btn('','batch',chart,'Inspect study '+h.batch,()=>inspect(h));b.dataset.batch=h.batch;
       const bars=add('span','twin',b);
       for(const k of ['base','score']){
         const bar=add('i','bar-'+k,bars);
         bar.style.height=Math.max(2,Math.round(h[k]/max*87))+'%';
         if(k==='score')bar.dataset.worse=String(h.score>h.base);
       }
       add('span','foot',b,'S'+String(h.batch).padStart(2,'0'));
     }
     inspect(item);
   }else{
     add('div','empty-study',chart,'Waiting for '+(12-s.n)+' more eligible tasks');
     explain.textContent='Only scored tasks with at least three actions count. Sensitive or interrupted work is excluded.';
   }
   chart.title='Mean squared probability error multiplied by 100. Gray shows the reference. Colored bars show the candidate.';
   const record=root.EcologyCopy[f.code]||root.EcologyCopy.ready;
   event.textContent=(demo?'Rehearsal':follow?'Current study':'Replay')+'  /  '+s.generation+' adopted';
   title.textContent=record[0];info.textContent=record[1];
   const lock=demo||live.running||!follow;
   modes.forEach(b=>{b.disabled=lock;b.setAttribute('aria-pressed',String(s.goal===b.dataset.goal));});
   description.textContent=rationale[s.goal]+(demo?' Replay only.':lock?' Change this on Live between tasks.':'');
   rows.replaceChildren();
   const row=(a,b)=>{add('dt','key',rows,a);add('dd','val',rows,b);};
   row('Using',s.champion?short[s.champion]:'Usual rate');
   row('Reversals',s.rollbacks);
   row('Forecast at step 2',s.estimate==null?'Awaiting sample':s.estimate+'%');
   row('Recovery hints',!f.available||f.mode==='observe'||s.goal==='study'?'Observe only':!f.learning?'Fixed':s.policy.chance+'% of trials');
   row('Hint / control',s.policy.h.n+' / '+s.policy.c.n);
   row('Data',f.learning?'Adaptive':'Paused or fixed');
 }
 hide();return {hide,render};
}
root.InquiryView={mount};
})(globalThis);
