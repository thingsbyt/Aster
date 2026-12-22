'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
const {runRangeFeedback,rangeRequestReason}=require('../range-feedback');const {runVisualPointer}=require('../feedback-pointer');
const url='https://example.test/page',bounds={width:400,height:160},start={x:40,y:35};
const base=()=>({min:0,max:100,step:1,base:0,value:0,rtl:false,left:20,right:324,top:20,bottom:50});
function simulate(r,p,thumb=8){const x=Math.max(0,Math.min(1,(p.x-r.left-thumb)/(r.right-r.left-2*thumb)));let v=r.min+(r.rtl?1-x:x)*(r.max-r.min);if(r.step!==null)v=r.base+Math.round((v-r.base)/r.step)*r.step;return Math.max(r.min,Math.min(r.max,v));}
function env(args={}){
  const data={state:base(),sent:[],inspected:[],consumed:0,leased:true,automated:true,policy:true,inspectionHook:null,onInput:null,onReview:null};
  const target=Object.assign(new EventEmitter(),{getURL:()=>url,getZoomFactor:()=>1,focus(){},isDestroyed:()=>false,sendInputEvent(e){data.sent.push(e);if(e.modifiers?.includes('leftButtonDown')||e.type==='mouseDown')data.state.value=simulate(data.state,e);data.onInput?.(e);}});
  const view={getVisible:()=>true,getBounds:()=>bounds,webContents:target};const snap={at:Date.now(),view,url,width:bounds.width,height:bounds.height,image:bounds};
  const row=p=>({blocked:false,label:'Example control',tag:'INPUT',id:'',name:'',type:'range',frames:[],frameIds:[],node:1,control:1,formTarget:null,href:null,disabled:false,shadowHost:false,box:[20,20,324,50],range:{...data.state}});
  const options={snap,view,args:{action:'drag',x:start.x,y:start.y,end_x:87,end_y:35,target_value:76,duration_ms:100,...args},isPreview:false,siteGate:{allowed:()=>data.policy,inScope:()=>true,authDenied:()=>false},getAutoDomains:()=>data.automated?['example.test']:[],ownerValid:()=>data.leased,
    inspectFactory:()=>async ps=>{data.inspected.push(ps.map(p=>({...p})));return ps.map(p=>{const r=row(p);return data.inspectionHook?.(r,p)||r;});},
    capture:async()=>{},publish:()=>{},activity:()=>{},review:async(msg,detail)=>data.onReview?data.onReview(msg,detail):true,consume:()=>{data.consumed++;}};
  return {data,target,options,run:()=>runVisualPointer(options)};
}
const down=d=>d.sent.filter(e=>e.type==='mouseDown').length;
function prng(seed){return()=>{seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/0x100000000;};}
test('variable physical rail widths, RTL, nonzero min, and steps: fit from observed endpoints only',async()=>{
  const rng=prng(4117);let exercised=0;
  for(let i=0;i<96;i++){
    const r=base();r.left=10+Math.floor(39*rng());r.right=r.left+300+Math.floor(rng()*500);r.min=-32+Math.floor(48*rng());r.step=[.25,.5,1,2][i%4];r.max=r.min+50*r.step;r.base=r.min;r.value=r.min;r.rtl=!!(i%2);
    const requested=r.min+(10+Math.floor(35*rng()))*r.step,thumb=5+rng()*9;
    const out=await runRangeFeedback({requested,range:r,bounds:{width:900,height:120},start:{x:r.left+10,y:32},explicitEnd:{x:r.rtl?r.right-15:r.left+15,y:32},
      drag:async(a,b)=>{assert.ok(a.x>=r.left&&b.x<r.right&&b.x>=r.left);r.value=simulate(r,b,thumb);},observe:async()=>r.value});
    assert.equal(out.status,'matched',JSON.stringify(out));assert.equal(out.after,requested);assert.equal(out.first_after,out.attempts[0].after);assert.ok(out.attempts.length<=3);assert.equal(out.corrections,out.attempts.length-1);if(out.corrections)exercised++;
  }
  assert.equal(exercised,96);
});
test('native range mismatch is reported after at most three drags; no guessed success',async()=>{
  const r=base(),requested=80;const out=await runRangeFeedback({requested,range:r,start,bounds,explicitEnd:{x:80,y:35},drag:async()=>{},observe:async()=>0});assert.equal(out.status,'not_matched');assert.ok(out.attempts.length<=3);assert.equal(out.after,0);
});
test('unreachable numeric constraints and non-finite coercions are not silently rounded',()=>{const r=base();r.min=.1;r.max=1;r.step=.1;r.base=.1;assert.equal(rangeRequestReason(r,.3),null);assert.equal(rangeRequestReason(r,.35),'off_step');assert.equal(rangeRequestReason(r,0),'outside_range');assert.throws(()=>rangeRequestReason(r,'0.3'),/finite/);});
test('backend reports typed first and final observed values through actual pointer driver and one scoped approval',async()=>{
  const e=env();e.data.automated=false;let count=0;e.data.onReview=(msg,detail)=>{count++;assert.match(msg,/76/);assert.match(detail,/Up to 3 real drags/);return true;};
  const res=await e.run();assert.equal(count,1);assert.equal(res.before,0);assert.equal(res.after,76);assert.equal(res.status,'matched');assert.equal(res.requested,76);assert.ok(res.first_after!==76);assert.equal(res.corrections,res.attempts.length-1);assert.equal(down(e.data),res.attempts.length);assert.equal(e.data.consumed,1);assert.equal(res.min,0);assert.equal(res.max,100);assert.equal(res.step,1);assert.ok(res.attempts.every(x=>Object.values(x).every(Number.isFinite)));assert.ok(!JSON.stringify(res).includes('Example control'));assert.ok(!JSON.stringify(res).includes(url));
});
test('unsupported ranges and custom/frame targets are explicit and send zero events',async()=>{
  for(const kind of ['off_step','outside_range','not_on_same_range','unsupported_control','frame_unsupported']){
    const e=env();if(kind==='outside_range')e.options.args.target_value=1000;
    if(kind==='off_step')e.options.args.target_value=7.2;
    if(kind==='unsupported_control')e.data.inspectionHook=r=>({...r,range:null});
    if(kind==='frame_unsupported')e.data.inspectionHook=r=>({...r,frames:['https://example.test/child'],frameIds:[4],range:null});
    if(kind==='not_on_same_range')e.data.inspectionHook=(r,p)=>p.x===87?{...r,node:9}:r;
    const result=await e.run();assert.equal(result.status,'unsupported');assert.equal(result.reason,kind);assert.equal(down(e.data),0);assert.equal(result.corrections,0);
  }
});
test('already matched is observed without a fictitious drag or correction',async()=>{const e=env({target_value:0});const result=await e.run();assert.equal(result.status,'matched');assert.equal(result.first_after,null);assert.equal(result.after,0);assert.equal(result.attempts.length,0);assert.equal(down(e.data),0);});
for(const why of ['declined','sensitive','changed target after review','sensitive drag path','framed hold'])test(why+' is never pressed',async()=>{
  const e=env();if(why==='sensitive')e.data.inspectionHook=r=>({...r,blocked:true});
  if(why==='sensitive drag path')e.data.inspectionHook=(r,p)=>p.x>47&&p.x<81?{...r,blocked:true}:r;
  if(why==='framed hold'){e.options.args={action:'hold',x:40,y:35,duration_ms:110};e.data.inspectionHook=r=>({...r,frames:['https://example.test/child'],frameIds:[4]});}
  if(why==='changed target after review'){e.data.automated=false;e.data.onReview=()=>{e.data.inspectionHook=r=>({...r,node:99});return true;};}
  if(why==='declined'){e.data.automated=false;e.data.onReview=()=>false;assert.match(await e.run(),/not approve/);}else await assert.rejects(e.run(),/sensitive|changed|embedded frames/);
  assert.equal(down(e.data),0);
});
for(const why of ['site lost','auto action disabled','owner switched','node replaced','sensitive metadata changed','slider moved'])test('during active drag: '+why+' releases off-content and never starts a correction',async()=>{
  const e=env();e.data.onInput=evt=>{if(evt.type!=='mouseDown')return;
    if(why==='site lost')e.data.policy=false;if(why==='auto action disabled')e.data.automated=false;if(why==='owner switched')e.data.leased=false;
    if(why==='node replaced')e.data.inspectionHook=r=>({...r,node:99});if(why==='sensitive metadata changed')e.data.inspectionHook=r=>({...r,blocked:true});if(why==='slider moved')e.data.inspectionHook=r=>({...r,box:[40,20,345,50]});};
  await assert.rejects(e.run(),/changed|sensitive|stopped/);assert.equal(down(e.data),1);assert.equal(e.data.sent.at(-1).x,-1);assert.equal(e.data.sent.at(-1).type,'mouseUp');assert.equal(e.data.consumed,1);
});
