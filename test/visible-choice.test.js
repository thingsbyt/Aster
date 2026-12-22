'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {fixture,base}=require('./unit-control-dom-fixture.cjs');
const {UnitControlSession,visualRetry}=require('../unit-control-surface');
const {ErrandRecovery}=require('../unit-errand-recovery');
const {VisualRecoveryBudget}=require('../unit-visual-recovery');
const {RunControl}=require('../run-control');
const {runUnitAgent}=require('../unit-loop');
const label='Open details',args={expected_label:label},size={width:738,height:871};
function scene({onReview,visible=false}={}){
 const {doc,wc,el}=fixture(),view={},sent=[],approved=[];
 const target=el('button',{},label),other=el('button',{},label);
 doc.body.append(target,other);
 if(!visible)other.top=60000;
 target.onClick=()=>sent.push('main');other.onClick=()=>sent.push('other');
 const session=new UnitControlSession({current:()=>true,location:()=>({wc,view,url:base,preview:false}),domains:()=>[],
   destinations:()=>{},wait:async()=>{},review:async name=>{approved.push(name);return onReview?onReview(target):true;}});
 const snap=async()=>JSON.stringify(await session.read());
 const look=async()=>({...size,visibleControls:await session.landmarks(wc,base,size)});
 return {wc,view,doc,el,session,snap,look,sent,approved,target,other,click:a=>session.click(a,snap)};
}
const tap=v=>({toolName:'visual_pointer',toolArgs:{action:'click',x:v.x,y:v.y}});
async function arm(s){
 await s.snap();
 const err=await s.click(args).catch(e=>e);
 assert.equal(err.unitControlKind,'intent-conflict');assert.ok(err.unitAmbiguous);
 assert.deepEqual(s.sent,[]);assert.deepEqual(s.approved,[]);
 const r=new ErrandRecovery();r.begin(base,args,'intent-conflict');r.duplicate(base,args);
 const shot=await s.look();r.pixels(base,shot);return {r,v:shot.visibleControls?.choice};
}
test('the only visible repeated name becomes a checked one-use semantic target',async()=>{
 const s=scene(),{r,v}=await arm(s);assert.ok(v);
 const m=r.resolveChoice(tap(v),base);
 assert.equal(m.toolName,'click_control');
 assert.equal(r.before(m.toolName,m.toolArgs,base),null);
 const result=await s.click(m.toolArgs);
 assert.equal(r.click(base,m.toolArgs,result),'dispatched');
 assert.deepEqual(s.sent,['main']);assert.deepEqual(s.approved,[label]);
 await assert.rejects(s.click(m.toolArgs));assert.deepEqual(s.sent,['main']);
});
test('ordinary clicks, guessed numbers and serialized fields cannot confer a visual grant',async()=>{
 const s=scene(),{r,v}=await arm(s);
 assert.equal(r.resolveChoice(tap({...v,x:v.x+2}),base).toolName,'visual_pointer');
 assert.equal(r.resolveChoice(tap(v),base+'?other').toolName,'visual_pointer');
 const m=r.resolveChoice(tap(v),base);assert.ok(m.toolArgs[visualRetry]);
 await assert.rejects(s.click({...JSON.parse(JSON.stringify(m.toolArgs)),visualChoice:v}));
 assert.deepEqual(s.sent,[]);
});
test('two visible matches stay ambiguous, even with a numbered guess',async()=>{
 const s=scene({visible:true}),{r,v}=await arm(s);assert.equal(v,undefined);
 assert.ok(r.before('click_control',{...args,number:1},base));assert.deepEqual(s.sent,[]);
});
test('a target that moves during review, a fresh reading, or a second visible match cancels input',async()=>{
 for(const kind of ['move','reread','other','rename']){
   const s=scene({onReview:async t=>{
     if(kind==='move')t.top+=300;
     if(kind==='reread')await s.snap();
     if(kind==='other')s.other.top=200;
     if(kind==='rename')t.attrs['aria-label']='Change plan';
     return true;
   }});
   const {r,v}=await arm(s);await assert.rejects(s.click(r.resolveChoice(tap(v),base).toolArgs),undefined,kind);
   assert.deepEqual(s.sent,[]);
 }
});
test('review denial is final and no ambiguous choice is accepted with an outstanding value check',async()=>{
 const s=scene({onReview:()=>false}),{r,v}=await arm(s);
 assert.match(await s.click(r.resolveChoice(tap(v),base).toolArgs),/did not approve/);
 for(const options of [{sent:true},{denied:true},{verify:true}]){
  const k=new ErrandRecovery();k.begin(base,{...args,verify:options.verify?{label:'Value',value:'7'}:undefined},'intent-conflict',options);
  k.duplicate(base,args);k.pixels(base,{...size,visibleControls:{choice:v}});
  assert.equal(k.resolveChoice(tap(v),base).toolName,'visual_pointer');assert.ok(k.before('visual_pointer',tap(v).toolArgs,base));
 }
 assert.deepEqual(s.sent,[]);
});
test('only the typed pre-dispatch ambiguity is eligible for automatic inspection',()=>{
 const b=new VisualRecoveryBudget(),opts={name:'click_control',url:base,single:true,current:true};
 assert.equal(b.take({...opts,error:new Error('Several current controls have that exact name.')}),false);
 assert.equal(b.take({...opts,error:{unitControlKind:'intent-conflict'}}),false);
 const error={unitControlKind:'intent-conflict',unitAmbiguous:true};
 assert.equal(b.take({...opts,single:false,error}),false);
 assert.equal(b.take({...opts,error}),true);assert.equal(b.take({...opts,error}),false);
});

test('the production loop requests the image itself, then checks the selected control before dispatch',async()=>{
 const s=scene(),control=new RunControl(),invoked=[];
 let image=null,choice,step=0,auto=0,seen=false;
 const result=await runUnitAgent({endpoint:'http://127.0.0.1:5580/v1',model:'offline',control,activeSignal:control.signal,
  modelContext:131072,profileJson:'',history:[],getViewUrl:()=>base,viewPageSettleMs:0,event:()=>{},
  fetchFn:async(_,options)=>{
   const body=JSON.parse(options.body);seen||=JSON.stringify(body.messages).includes('data:image/png');
   step++;
   const action=step===1?{action:'read_page'}:step===2?{action:'click_control',...args}:step===3?
    {action:'visual_pointer',pointer_action:'click',x:choice.x,y:choice.y}:step===4?{action:'read_page'}:null;
   return Response.json(!action?{content:'The details are visible.'}:{role:'assistant',tool_calls:[
    {id:'step-'+step,type:'function',function:{name:'browse',arguments:JSON.stringify(action)}}]});
  },readCompletion:async r=>r.json(),
  observeControlMiss:async()=>{
   auto++;const shot=await s.look();choice=shot.visibleControls.choice;
   image={url:base,data:'data:image/png;base64,YWJj',automatic:true};return shot;
  },
  takePendingPageImage:()=>{const a=image;image=null;return a;},
  runLegacyTool:async(n,a)=>{
   invoked.push(n);
   if(n==='read_page')return s.snap();
   if(n==='click_control')return s.click(a);
   throw Error('Unexpected action '+n);
  }},'Open details and inspect the result.');
 assert.equal(auto,1);assert.ok(seen);assert.deepEqual(s.approved,[label]);assert.deepEqual(s.sent,['main']);
 assert.ok(!invoked.includes('visual_pointer'));assert.equal(result.trace.status,'completed',result.answer);
});
test('a stale screenshot is eligible once, and cannot exceed the shared budget',()=>{
 const {SnapshotRequired,ControlLookupMiss}=require('../unit-visual-recovery');
 const b=new VisualRecoveryBudget(),p={name:'visual_pointer',error:new SnapshotRequired(),url:base,single:true,current:true};
 assert.equal(b.take({...p,error:{name:'SnapshotRequired'}}),false);
 assert.equal(b.take({...p,current:false}),false);assert.equal(b.take(p),true);assert.equal(b.take(p),false);
 assert.equal(b.take({...p,name:'click_control',error:new ControlLookupMiss()}),true);
 assert.equal(b.take({...p,url:base+'/other'}),false);
});

test('a newly exposed action is distinguished from the previous disabled action',async()=>{
 const s=scene();
 s.other.attrs['aria-label']='Next section';
 s.target.onClick=()=>{s.target.disabled=true;s.doc.body.append(s.el('button',{},'Review results'));};
 await s.snap();
 const r=JSON.parse(await s.click(args));
 assert.equal(r.unit_action.target_disabled,true);
 assert.deepEqual(r.unit_action.new_controls,[r.controls.find(c=>c.text==='Review results').number]);
 assert.ok(r.controls.find(c=>c.text===label).disabled);
 assert.equal(r.unit_action.status,'dispatched');
});
