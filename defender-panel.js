'use strict';
window.createDefenderPanel=function(){
const el=id=>document.getElementById(id);
const fmt=x=>Number(x).toLocaleString('en-US');
const node=(tag,text)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;return n;};
function svg(parent,tag,attrs){
  const item=document.createElementNS('http://www.w3.org/2000/svg',tag);
  for(const [k,v] of Object.entries(attrs))item.setAttribute(k,v);
  parent.append(item);return item;
}
const stages=[
  ['Observe','Learn the pace of a task, predict what happens next and register unexpected changes.'],
  ['Protect','Wake when a run stalls or a page looks dangerous. Check the evidence, pivot or ask for help.'],
  ['Experiment','Replay recent decisions against alternatives in isolated copies. Keep upgrades behind the existing safety checks.'],
  ['Anticipate','Use prior outcomes for similar tasks to choose a starting approach before the first action.'],
  ['Direct','Choose how to coordinate tools and specialists. Compare the result with standard guidance, then revise the policy.']
];
let portraitStage=null,selectedRun=null,portraitKey='';
const human=text=>String(text||'').replace(/([a-z])([A-Z])/g,'$1 $2').replaceAll('_',' ').toLowerCase();
function plotSensors(d){
  const host=el('dv-orbit'),data=d.sensors,stamp=JSON.stringify([d.stage,data]);
  if(stamp===portraitKey)return;
  portraitKey=stamp;host.replaceChildren();
  const s=svg(host,'svg',{viewBox:'-145 -124 290 248',role:'group','aria-label':'Defender sensory weights'});
  const tau=Math.PI*2,rad=tau/data.length,hi=Math.max(.00001,...data.map(x=>x.weight));
  const polar=(a,r)=>[Math.cos(a)*r,Math.sin(a)*r];
  const field=(a)=>{
    const index=((a+Math.PI/2+tau)%tau)/rad,lo=Math.floor(index),v=index-lo;
    const weight=(1-v)*data[lo%data.length].weight+v*data[(lo+1)%data.length].weight;
    return weight/hi;
  };
  for(const r of [40,79,112])svg(s,'circle',{r,fill:'none',stroke:'#83c1be','stroke-width':.5,opacity:.35,'stroke-dasharray':'2 4'});
  const core=svg(s,'g',{class:'dv-lines',fill:'none'});
  for(let j=0;j<38;j++){
    const z=j/37,pts=[];
    for(let k=0;k<180;k++){
      const a=k*tau/180,amp=field(a);
      const r=24+z*36+19*amp+Math.sin(a*(3+d.stage)+z*5.3)*(10+amp*13)+Math.cos(2*a-z*4)*5;
      const [x,y]=polar(a+z*.17,r);
      pts.push(x.toFixed(1)+','+y.toFixed(1));
    }
    svg(core,'path',{d:'M'+pts.join('L')+'Z',stroke:'hsl('+(164+78*z)+' 78% '+(67+9*z)+'%)','stroke-width':.76,opacity:.55});
  }
  const star=svg(s,'g',{class:'dv-star'});
  for(let i=0;i<8;i++)svg(star,'path',{d:'M0 -14 L3 -4 L0 0 L-3 -4 Z',fill:i%2?'#80cbbf':'#cfedea',transform:'rotate('+(i*45)+')'});
  svg(star,'circle',{r:3,fill:'#ffd486'});
  const label=el('dv-sensor');
  const reset=()=>label.textContent=data.length+' SENSORS  /  INPUT WEIGHTS';reset();
  data.forEach((item,i)=>{
    const a=i*rad-Math.PI/2,r=91+22*item.weight/hi,[cx,cy]=polar(a,r);
    const point=svg(s,'g',{class:'dv-point',tabindex:'0',role:'img','aria-label':human(item.name)+' '+item.weight.toFixed(3)});
    svg(point,'circle',{cx,cy,r:11,fill:'transparent'});
    svg(point,'circle',{cx,cy,r:1.2+item.weight/hi*1.65,fill:i%5?'#a5e6d6':'#ffcd82'});
    point.onfocus=point.onmouseenter=()=>label.textContent=human(item.name).toUpperCase()+'  /  '+item.weight.toFixed(3);
    point.onblur=point.onmouseleave=reset;
  });
}
function paintPortrait(d){
  const live=d.stage;
  plotSensors(d);
  el('dv-mode').textContent=(d.quarantined?'QUARANTINE':d.active?'IN SESSION':d.mode.toUpperCase())+'   /   STAGE 0'+live;
  el('dv-name').textContent=d.name;
  el('dv-note').textContent=d.mode==='off'?'Defender is paused.':d.quarantined?'Learning is suspended while Defender is in quarantine.':stages[live][1];
  for(const [id,v] of [['episodes',d.proof.episodes],['updates',d.updates],['generation',d.generation]])el('dv-'+id).textContent=fmt(v);
  if(el('dv-passport'))el('dv-passport').textContent=(d.id||'Private ID')+' / '+(d.chainValid?'Chain intact':'Check passport');
  const track=el('dv-track');
  const explain=()=>{
    const index=portraitStage??live;
    [...track.children].forEach((b,k)=>{b.dataset.phase=k<live?'earned':k===live?'current':'future';b.setAttribute('aria-pressed',String(k===index));});
    const active=index===live;
    const blurb=d.calibrated&&live===0&&d.automatic?'Calibration passed. A verified task can now activate Protector.':d.next;
    el('dv-explain').textContent=active?blurb:(index<live?'Earned / ':'Future / ')+stages[index][1];
  };
  if(!track.children.length)stages.forEach(([name],index)=>{
    const b=node('button');b.append(node('small','0'+index),node('span',name));track.append(b);
  });
  [...track.children].forEach((b,i)=>b.onclick=()=>{portraitStage=i;explain();});explain();
  const history=el('dv-history'),recent=d.recent;
  el('dv-length').textContent=recent.length?'Last '+recent.length:'';
  const max=Math.max(1,...recent.map(r=>r.steps));
  function describe(item){
    selectedRun=item?.id??null;
    for(const b of history.children)b.setAttribute('aria-pressed',String(b.dataset.run===selectedRun));
    el('dv-verdict').textContent=item?human(item.kind)+' / '+human(item.status)+' · '+item.steps+(item.full?' total steps · ':' replay steps · ')+(item.full&&item.steps!==item.replay?item.replay+' replayed · ':'')+item.friction+' with friction'+(item.draftMisses?' · '+item.draftMisses+' edit misses':'')+(item.verified===true?' · check passed':item.verified===false?' · check missed':''):'Run a task to see a review here.';
  }
  history.replaceChildren();
  for(const item of recent){
    const bar=node('button');bar.dataset.run=item.id;
    bar.title=human(item.kind)+' / '+item.status+' / '+item.steps+(item.full?' steps':' replay steps');
    bar.setAttribute('aria-label',bar.title);
    const graph=svg(bar,'svg',{height:'44',width:'100%',viewBox:'0 0 12 44',preserveAspectRatio:'none'});
    const h=4+Math.round(38*item.steps/max);
    svg(graph,'rect',{x:0,y:44-h,height:h,width:12,rx:2,fill:item.friction?'var(--speck)':'var(--mint)'});
    bar.onclick=()=>describe(item);history.append(bar);
  }
  describe(recent.find(r=>r.id===selectedRun)||recent.at(-1));
  const sup=d.supervision,checks=el('dv-checks');checks.replaceChildren();
  el('dv-rounds').textContent=sup.rounds+' comparisons';
  if(!sup.groups.length)checks.append(node('p',live<4?'Director is observing. Live comparisons begin at stage 4.':'Waiting for an eligible Director recommendation.'));
  for(const x of sup.groups){
    const title=human(x.family),v=x.verdict;
    checks.append(node('p',title+' / '+(x.cooldown?'paused for '+x.cooldown+' more results':x.guided+'/8 guided, '+x.base+'/8 standard')));
    if(v)checks.append(node('p','Last comparison / '+v.guidedWins+' vs '+v.baseWins+' passes. '+(v.reason==='continue'?'Monitoring continues.':'Paused for '+v.reason+'.')));
  }
  el('dv-actions').textContent='Action samples / '+d.actions.map(a=>human(a.name)+' '+a.samples).join(' · ');
}

return {paint:paintPortrait,reset(){portraitStage=null;selectedRun=null;}};
};
