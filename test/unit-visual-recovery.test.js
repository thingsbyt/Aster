'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {ControlLookupMiss,VisualRecoveryBudget,unsupportedImage,allowedToObserve}=require('../unit-visual-recovery');
const {fixture}=require('./unit-control-dom-fixture.cjs');
const {runUnitAgent}=require('../unit-loop'),{RunControl}=require('../run-control');
const {stripImages,stripPriorPageImages}=require('../attachments');
const url='https://fixture.example/ordinary', image='data:image/png;base64,iVBORw0KGgo=';
const call=(n,action,args={})=>({role:'assistant',tool_calls:[{id:'c'+n,type:'function',function:{name:'browse',arguments:JSON.stringify({action,...args})}}]});
const pictures=body=>body.messages.flatMap(m=>Array.isArray(m.content)?m.content.filter(p=>p.type==='image_url'):[]);
function setup({miss=new ControlLookupMiss('No numbered control'),unsupported=false}={}){
 let frame=null,looks=0;const sent=[],actions=[],events=[];const control=new RunControl();
 const turns=unsupported?[call(1,'click_control',{number:1,expected_label:'Open settings'}),null,{content:'Not visually verified.'}]:[call(1,'click_control',{number:1,expected_label:'Open settings'}),call(2,'read_page'),{content:'No action was inferred from a picture.'}];
 const deps={endpoint:'http://127.0.0.1:8080/v1',model:'local-fixture',modelContext:131072,control,activeSignal:control.signal,profileJson:'',history:[],readCompletion:async r=>r.json(),stripImages,stripPriorPageImages,event:(...e)=>events.push(e),getViewUrl:()=>url,
 fetchFn:async(_u,r)=>{const i=sent.length;sent.push(JSON.parse(r.body));if(unsupported&&i===1)return new Response(JSON.stringify({error:{message:'model does not support image input'}}),{status:400});assert.ok(turns[i]);return Response.json({role:'assistant',...turns[i]});},
 runLegacyTool:async name=>{if(name==='click_control')throw miss;return '{}';},recordTaskAction:async(...a)=>actions.push(a),observeControlMiss:async()=>{looks++;frame={automatic:true,url,data:image};return {width:300,height:200};},takePendingPageImage:()=>{const f=frame;frame=null;return f;}};
 return {run:()=>runUnitAgent(deps,'Inspect the visible control.'),sent,actions,events,looks:()=>looks};
}
test('a genuine host lookup miss provides one screenshot then retires its pixels; failed action remains failed',async()=>{const c=setup(),end=await c.run();assert.equal(c.looks(),1);assert.equal(pictures(c.sent[1]).length,1);assert.equal(pictures(c.sent[2]).length,0);assert.equal(JSON.stringify(end.history).includes('data:image'),false);assert.deepEqual(c.actions[0].slice(0,2),['click_control',false]);});
test('a denial, a permission change, or lookalike page error never causes a visual retry',async()=>{for(const msg of ['The user declined this click.','Sensitive target blocked','No numbered control']){const c=setup({miss:new Error(msg)});await c.run();assert.equal(c.looks(),0);assert.equal(c.sent.some(b=>pictures(b).length),false);}});
test('unsupported automatic screenshot recovers to text once and makes no coordinate claim',async()=>{const c=setup({unsupported:true});await c.run();assert.equal(c.sent.length,3);assert.equal(pictures(c.sent[2]).length,0);assert.match(JSON.stringify(c.sent[2].messages),/rejected this screenshot/);assert.equal(c.looks(),1);});
test('automatic vision has a per-run budget, cannot act on a different page, and never grants a click',()=>{const b=new VisualRecoveryBudget(),base={name:'click_control',error:new ControlLookupMiss('missing'),url,single:true,current:true};for(const x of [{single:false},{current:false},{name:'fill_field'},{name:'visual_pointer'}])assert.equal(b.take({...base,...x}),false);assert.equal(b.take(base),true);assert.equal(b.take(base),false);assert.equal(b.take({...base,url:url+'/b'}),true);assert.equal(b.take({...base,url:url+'/c'}),false);assert.equal(unsupportedImage(403,'image unsupported'),false);});

test('allowedToObserve permits public search/filter queries while strictly blocking passwords, payment fields, PII, auth URLs, textareas, and iframes',async()=>{
 // 1. Public search input (type="search") with query -> allowed
 {
  const f=fixture(),{el,doc,loc,wc}=f;
  loc.pathname='/search';
  const q=el('input',{type:'search','aria-label':'Search opportunities',value:'organ-on-a-chip lung'});
  doc.body.append(q);
  assert.equal(await allowedToObserve(wc),true);
 }
 // 2. Public GET search form with "Other terms" text input (ClinicalTrials.gov pattern) -> allowed
 {
  const f=fixture(),{el,doc,loc,wc}=f;
  loc.pathname='/';
  const form=el('form',{method:'get'});
  const terms=el('input',{type:'text','aria-label':'Other terms',value:'lung organoid OR airway organoid OR bioprinting'});
  const btn=el('button',{type:'submit'},'Search');
  form.append(terms,btn);doc.body.append(form);
  assert.equal(await allowedToObserve(wc),true);
 }
 // 3. Combobox search input with query -> allowed
 {
  const f=fixture(),{el,doc,loc,wc}=f;
  loc.pathname='/discover';
  doc.body.append(el('input',{type:'text',role:'combobox',placeholder:'Artist, Event or Venue',value:'Raleigh concerts'}));
  assert.equal(await allowedToObserve(wc),true);
 }
 // 4. Sensitive password / payment / auth pages / visible iframes / textareas / PII / generic text -> strictly blocked
 const blockedCases=[
  ['password field (even empty)',({el,doc})=>doc.body.append(el('input',{type:'password',name:'pass'}))],
  ['payment CVV field (even empty)',({el,doc})=>doc.body.append(el('input',{type:'text',name:'cvv',placeholder:'Security code'}))],
  ['login pathname',({loc})=>{loc.pathname='/auth/login';}],
  ['checkout pathname',({loc})=>{loc.pathname='/checkout/shipping';}],
  ['visible iframe',({el,doc})=>doc.body.append(el('iframe',{src:'https://third.example/embed'}))],
  ['filled textarea',({el,doc})=>doc.body.append(el('textarea',{name:'comments',value:'Private note'}))],
  ['filled email input',({el,doc})=>doc.body.append(el('input',{type:'email',name:'email',value:'user@example.com'}))],
  ['email typed into search box',({el,doc})=>doc.body.append(el('input',{type:'search',value:'alice@private.org'}))],
  ['API key typed into search box',({el,doc})=>doc.body.append(el('input',{type:'search',value:'sk-1234567890abcdef12345'}))],
  ['generic non-search text input with value',({el,doc})=>doc.body.append(el('input',{type:'text',name:'custom_entry',value:'Some personal text'}))]
 ];
 for(const [label,setupCase] of blockedCases){
  const f=fixture();
  f.loc.pathname='/search';
  setupCase(f);
  assert.equal(await allowedToObserve(f.wc),false,`Expected allowedToObserve=false for: ${label}`);
 }
});
