'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
const {runVisualPointer}=require('../feedback-pointer');const {END_ADJUST_LIMITS}=require('../pointer-control');
// A quantized affine rail reproduces the measured endpoint fractions without product
// knowledge of this fixture. Mirror, translate and change numeric units in the next test.
function fixture({rtl=false,left=0,min=0,step=1,behaviour='live'}={}){
  const w=452,url='https://range.test/a',bounds={width:left+w+30,height:90};
  const p=(x)=>left+(rtl?w-x:x),decode=x=>min+step*Math.round(100*((rtl?w-(x-left):x-left)-12.5)/430);
  const r={left,right:left+w,top:7,bottom:40,min,max:min+100*step,step,base:min,value:min+20*step,rtl};
  const s={events:[],strokes:[],guards:[],down:false,policy:true,consent:0,observedFine:false};
  const ac=new AbortController();let physicallyLast,queued;
  const target=Object.assign(new EventEmitter(),{getURL:()=>url,getZoomFactor:()=>1,isDestroyed:()=>false,focus(){},sendInputEvent(e){
    s.events.push({...e});const stroke=s.strokes.length,heldMove=e.modifiers?.includes('leftButtonDown');
    if(e.type==='mouseDown'){s.strokes.push([]);s.down=true;}
    if(e.type==='mouseDown'||heldMove){physicallyLast=e.x;queued=decode(e.x);s.strokes.at(-1).push(e.x);
      if(behaviour==='plateau'&&stroke===3&&s.observedFine){}else if(behaviour!=='releaseOnly'&&behaviour!=='stalled')r.value=queued;
      if(behaviour==='stalled')r.value=queued;
    }
    if(e.type==='mouseUp'){s.down=false;if(behaviour==='releaseOnly')r.value=queued;if(behaviour==='changedOnRelease'&&stroke===3&&e.x>=0)r.value=min+78*step;}
  }});
  const view={getVisible:()=>true,getBounds:()=>bounds,webContents:target},snap={view,url,width:bounds.width,height:bounds.height,image:bounds,at:Date.now()};
  const row=()=>({blocked:false,label:'Reading',tag:'INPUT',id:'',name:'',type:'range',frames:[],frameIds:[],node:8,control:8,formTarget:null,href:null,disabled:false,shadowHost:false,box:[left,7,left+w,40],range:{...r}});
  const opts={args:{action:'drag',x:p(98),y:26,end_x:p(196),end_y:26,target_value:min+80*step,duration_ms:100},snap,view,isPreview:false,
    siteGate:{allowed:()=>s.policy,inScope:()=>true,authDenied:()=>false},getAutoDomains:()=>[],ownerValid:()=>true,signal:ac.signal,
    review:async(_,detail)=>{s.consent++;assert.match(detail,/300 ms/);return true;},capture:async()=>{},publish(){},activity(){},consume(){},
    inspectFactory:()=>async ps=>{
      const fine=s.down&&s.strokes.length===3&&ps.length>1;
      if(fine){s.observedFine=true;s.guards.push(ps.map(p=>p.x));if(behaviour==='stop')ac.abort();if(behaviour==='permission')s.policy=false;}
      if(behaviour==='stalled'&&s.down&&s.strokes.length===3&&physicallyLast===p(354)&&ps.length===1)return new Promise(()=>{});
      return ps.map((pt,i)=>{const a=row();if(fine&&behaviour==='replacement'&&i===ps.length-1)a.node++;if(fine&&behaviour==='occluder'&&i===1)a.node=42;
        if(fine&&behaviour==='valueRace')a.range.value+=step;return a;});}};
  return {run:()=>runVisualPointer(opts),s,r,p,ac};
}
const threeReleased=s=>{assert.equal(s.consent,1);assert.equal(s.strokes.length,3);assert.equal(s.events.filter(e=>e.type==='mouseUp').length,3);assert.equal(s.down,false);};
test('regression: 43 -> 82 -> held 79, exact 80 verified only after final mouseUp; same 3 presses',async()=>{
  const f=fixture(),out=await f.run();threeReleased(f.s);assert.equal(out.before,20);assert.equal(out.first_after,43);assert.equal(out.after,80);assert.equal(out.corrections,2);assert.equal(out.status,'matched');
  assert.deepEqual(out.attempts.slice(0,2).map(x=>x.end_fraction),[196/452,363/452]);assert.deepEqual(out.held_samples.map(x=>x.value),[79,80]);assert.equal(out.held_samples[0].end_fraction,354/452);assert.equal(out.attempts.at(-1).end_fraction,357/452);assert.deepEqual(f.s.guards,[[354,355,356,357]]);assert.equal(f.s.events.at(-1).x,357);
});
test('the same correction generalizes to RTL, a translated rail, fractional values and nonzero minimum',async()=>{const f=fixture({rtl:true,min:-10,step:.125,left:41}),out=await f.run();threeReleased(f.s);assert.equal(out.requested,0);assert.equal(out.after,0);assert.equal(out.status,'matched');assert.deepEqual(out.held_samples.map(s=>s.value),[-.125,0]);assert.ok(f.s.guards[0].at(-1)<f.s.guards[0][0]);});
for(const behaviour of ['releaseOnly','changedOnRelease','plateau'])test(behaviour+': do not claim a held sample as the final result or spin on unchanged feedback',async()=>{
  const f=fixture({behaviour}),out=await f.run();threeReleased(f.s);assert.equal(out.status,'not_matched');assert.equal(out.after,behaviour==='changedOnRelease'?78:79);assert.equal(out.after,f.r.value);
  if(behaviour==='releaseOnly'){assert.deepEqual(out.held_samples.map(x=>x.value),[82]);assert.equal(f.s.guards.length,0);}if(behaviour==='changedOnRelease')assert.equal(out.held_samples.at(-1).value,80);if(behaviour==='plateau'){assert.equal(f.s.guards.length,1);assert.deepEqual(out.held_samples.map(x=>x.value),[79,79]);}
});
for(const behaviour of ['stop','permission','replacement','occluder','valueRace','stalled'])test(behaviour+' during final refinement cancels and cleans up without a fourth press',async()=>{
  const f=fixture({behaviour});await assert.rejects(f.run(),/stopped|changed|timed out/);threeReleased(f.s);assert.equal(f.s.events.at(-1).x,-1);assert.equal(f.s.strokes.at(-1).at(-1),354);
});
test('physical limits for final held refinement are explicit and separate from stroke budget',()=>{assert.deepEqual(END_ADJUST_LIMITS,{moves:4,stepPx:12,totalPx:24,ms:300});assert.ok(Object.isFrozen(END_ADJUST_LIMITS));});
