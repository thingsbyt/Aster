'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const {mapKernelCall}=require('../unit-kernel-tools');
const {resolveFillFieldTarget}=require('../unit-control-surface');
const source=fs.readFileSync(require.resolve('../main'),'utf8');
const begin=source.indexOf("if(name==='fill_field') {");
const end=source.indexOf("if (name === 'list_files')",begin);
assert.ok(begin>=0&&end>begin);
const helpers=source.slice(source.indexOf('function requireAgentInput('),source.indexOf('async function enterSearch('));
const branch=helpers+'(async function run(name,args){'+source.slice(begin,end)+'})';
const url='https://fixture.example/project';
async function fill(wc,{label='Text field',auto=true,submit=true,text='15',approve=false,binding,amountEvidence}={}){
 const events=[],prompts=[];
 const run=vm.runInNewContext(branch,{
  require:id=>{assert.ok(['./field-submit','./payment-risk'].includes(id));return require('../'+id)},checkoutWallet:{manualOnly:()=>false},
  currentUnitControls:()=>({amountEvidence}),view:{webContents:wc},controller:null,control:null,resolveFillFieldTarget,lastFields:[{index:0,label}],lastPage:url,
  previewView:null,store:{list:()=>({})},sessionAutoApproveSiteAction:()=>auto,
  reviewAction:async(_,message)=>{prompts.push(message);return {decision:approve}},
  event:(_,msg)=>events.push(msg),captureAgent:async()=>{},showHandsOverlay:()=>{},
  pageSnapshot:async()=>JSON.stringify({notice:'Merchant',controls:[{number:1,label:'Choice B'}]}),
  setTimeout:f=>f()
 });
 const args={number:1,text,submit};
 if(binding)args[require('../field-submit').amountInput]=binding;
 const raw=await run('fill_field',args);
 return {events,prompts,raw};
}
function fixture({search=false,second=false,post=false,change,stealFocus=false,endpoint='/lookup'}={}){
 const submissions=[],typed=[];
 const button=name=>({tagName:'BUTTON',type:'submit',innerText:name,getAttribute:()=>'',getClientRects:()=>[{}],matches:()=>false});
 const b=button(search?'Search':'Credit card');
 const form={action:url.replace('/project',endpoint),method:post?'post':'get',isConnected:true,getAttribute:()=>''};
 const visible={getBoundingClientRect:()=>({width:80,height:28,left:0,top:0})};
 const a={...visible,tagName:'INPUT',type:search?'search':'text',isConnected:true,name:search?'q':'',
  form,focus:()=>{doc.activeElement=stealFocus?null:a},blur:()=>{doc.activeElement=null},select:()=>{},getAttribute:()=>'',getRootNode:()=>doc};
 form.elements=[a,b,...(second?[button('Wallet')]:[])];
 const doc={querySelector:()=>null,querySelectorAll:s=>s.includes('image')?[]:[a]};
 class HTMLFormElement {requestSubmit(btn){submissions.push(btn)}}
 const host=vm.createContext({document:doc,HTMLFormElement,URL,innerWidth:800,innerHeight:600,
  getComputedStyle:()=>({visibility:'visible',display:'block'}),location:new URL(url)});
 host.window=host;host.top=host;
 const wc={getURL:()=>url,isDestroyed:()=>false,
  executeJavaScript:async code=>vm.runInContext(code,host),
  executeJavaScriptInIsolatedWorld:async(world,args,gesture)=>{
   assert.ok([1069,1072].includes(world));assert.equal(gesture,false);return vm.runInContext(args[0].code,host);
  },
  insertText:async t=>{typed.push(t);a.value=t;change?.({form,doc,a,b,button});},
  sendInputEvent:()=>assert.fail('No implicit Enter')
 };
 return {wc,typed,submissions,b};
}
test('an amount fill cannot choose the first method, submit or send Enter even when auto-approved',async()=>{
 for(const data of [{second:true},{post:true},{search:true,second:true},{search:true,post:true},{search:true,endpoint:'/payment'}]){
  const f=fixture(data),{raw}=await fill(f.wc,{label:data.search?'q':'Text field'});
  assert.deepEqual(f.typed,['15']);assert.equal(f.submissions.length,0);
  assert.match(JSON.parse(raw).notice,/No submit action/);
  assert.equal(JSON.parse(raw).controls[0].label,'Choice B');
 }
 const declined=fixture({second:true});
 const {prompts}=await fill(declined.wc,{auto:false});
 assert.equal(prompts.length,1);assert.match(prompts[0],/^Fill .Text field.\?$/);assert.equal(declined.typed.length,0);
});
test('a bound public amount must still match at review and focus before inserting',async()=>{
 const binding={status:'blank',number:1,cents:1870},base={text:'18.70',submit:false,auto:false,approve:true,binding};
 for(const changeAt of [1,2,3,4]){
  const f=fixture({second:true});
  let checks=0;
  const action=fill(f.wc,{...base,amountEvidence:async cents=>{
   assert.equal(cents,binding.cents);
   return ++checks===changeAt?{status:'mismatch',number:1}:binding;
  }});
  if(changeAt<4)await assert.rejects(action,/amount field changed/);
  else assert.equal((await action).prompts.length,1);
  assert.deepEqual(f.typed,changeAt<4?[]:['18.70']);assert.deepEqual(f.submissions,[]);
 }
 for(const change of [{text:'28.70'},{submit:true},{binding:{...binding,number:2}}]){
  const f=fixture({second:true});
  await assert.rejects(fill(f.wc,{...base,amountEvidence:async()=>binding,...change}),/amount field changed/);
  assert.deepEqual(f.typed,[]);assert.deepEqual(f.submissions,[]);
 }
});
test('search submit requires an explicit request and the same verified form, field, target and submitter',async()=>{
 const good=fixture({search:true});
 await fill(good.wc,{label:'q',text:'planets'});
 assert.deepEqual(good.submissions,[good.b]);
 const ordinary=fixture({search:true});
 await fill(ordinary.wc,{label:'q',submit:false});
 assert.deepEqual(ordinary.submissions,[]);
 for(const change of [
  ({form})=>form.action='https://other.example/search',
  ({form})=>form.action='https://fixture.example/other',
  ({doc})=>doc.activeElement=null,
  ({form,button})=>form.elements[1]=button('Search'),
  ({b})=>b.innerText='Place order',
  ({b})=>b.matches=()=>true,
  ({form})=>form.noValidate=true,
  ({a})=>a.isConnected=false
 ]){
  const f=fixture({search:true,change});
  const {raw}=await fill(f.wc,{label:'q'});
  assert.match(JSON.parse(raw).notice,/No submit action/);
  assert.equal(f.submissions.length,0);
 }
});
test('malformed mixed markup never becomes a pointer action and returns a corrective hint',()=>{
 const bad=mapKernelCall('browse',{action:'visual_pointer\n</parameter>\n<parameter=action>\nclick',x:1,y:2});
 assert.equal(bad.kind,'error');assert.equal(bad.code,'invalid_schema');
 assert.match(bad.message,/pointer_action/);assert.doesNotMatch(bad.message,/parameter=action/);
 const good=mapKernelCall('browse',{action:'visual_pointer',pointer_action:'click',x:1,y:2});
 assert.equal(good.toolName,'visual_pointer');
});
test('focus drift cancels insertion and rejected fills never submit or expose field values',async()=>{
 const stolen=fixture({stealFocus:true});
 await assert.rejects(fill(stolen.wc),/focus changed/);
 assert.deepEqual(stolen.typed,[]);
 for(const [state,change] of [
  ['different',({a})=>{a.value='unrelated_fixture_text'}],
  ['invalid',({a})=>{a.validity={valid:false}}],
  ['inactive',({a})=>{a.closest=s=>s==='label'?{control:{type:'radio',checked:false}}:null}],
  ['changed',({a})=>{a.isConnected=false}]
 ]){
  const f=fixture({search:true,change});
  const {raw}=await fill(f.wc,{label:'q'});
  assert.equal(JSON.parse(raw).fieldReadback,state);
  assert.deepEqual(f.submissions,[]);
  assert.doesNotMatch(raw,/unrelated_fixture_text/);
 }
});
if(process.env.ASTER_FIELD_CHROMIUM==='1')test('offline browser replays a payment chooser, a changed button and an explicit search',async()=>{
 const {chromium}=require('playwright');
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME||undefined});
 try{
  const context=await browser.newContext({offline:true,serviceWorkers:'block'}),p=await context.newPage();
  await p.route('**/*',route=>route.request().url()===url?route.fulfill({contentType:'text/html',body:'<!doctype html><body></body>'}):route.abort());
  await p.goto(url);
  const wc={getURL:()=>p.url(),isDestroyed:()=>p.isClosed(),executeJavaScript:code=>p.evaluate(code),
   executeJavaScriptInIsolatedWorld:(id,args)=>p.evaluate(args[0].code),insertText:text=>p.keyboard.insertText(text)};
  for(const [field,button,expected] of [
   ['<input>','<button>Credit card</button><button>Wallet</button>',0],
   ['<input type="search" name="q">','<button>Search</button>',1],
   ['<input type="search" name="q">','<button formaction="/pay">Search</button>',0],
   ['<input type="search" name="q">','<button data-wallet="Relay">Search</button>',0],
   ['<input type="search" name="q" oninput="this.nextElementSibling.innerText=\'Confirm\'">','<button>Search</button>',0]
  ]){
   await p.setContent('<form action="/lookup">'+field+button+'</form><script>window.submits=window.clicks=0;document.querySelector("form").onsubmit=e=>{e.preventDefault();window.submits++};document.addEventListener("click",()=>window.clicks++);</script>');
   await fill(wc,{label:field.includes('search')?'q':'Text field'});
   assert.deepEqual(await p.evaluate(()=>[document.querySelector('input').value,window.submits,window.clicks]),['15',expected,0]);
  }
 }finally{await browser.close()}
});

if(process.env.ASTER_FIELD_CHROMIUM==='1')test('native insertion commits a reactive field, checks the settled value, and never chooses another control',async()=>{
 const {chromium}=require('playwright');
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME||undefined});
 try{
  const ctx=await browser.newContext({offline:true,serviceWorkers:'block'}),p=await ctx.newPage();
  await p.route('**/*',route=>route.request().url()===url?route.fulfill({contentType:'text/html',body:'<!doctype html><body></body>'}):route.abort());
  await p.goto(url);
  const wc={getURL:()=>p.url(),isDestroyed:()=>p.isClosed(),executeJavaScript:code=>p.evaluate(code),
   executeJavaScriptInIsolatedWorld:(id,args)=>p.evaluate(args[0].code),insertText:text=>p.keyboard.insertText(text)};
  const page=(markup,extra='')=>p.setContent('<form>'+markup+'<button>Next</button></form><script>'+
   'var input=document.getElementById("f");window.tally={change:0,input:0,blur:0,submit:0,click:0};'+
   'for(const k in tally)document.addEventListener(k,e=>{tally[k]++;if(k==="submit")e.preventDefault()},true);'+
   'input.addEventListener("change",()=>window.total=Number(input.value)*2);'+extra+'</script>');
  async function probe(expected){
   const {raw}=await fill(wc,{submit:false});
   assert.equal(JSON.parse(raw).fieldReadback,expected);
   const t=await p.evaluate(()=>window.tally);
   assert.equal(t.click,0);assert.equal(t.submit,0);
   return t;
  }
  await page('<input id=f type=number min=1>');
  assert.deepEqual(await probe('matched'),{input:1,change:1,blur:1,submit:0,click:0});
  assert.equal(await p.evaluate(()=>window.total),30);
  await page('<input type=radio aria-controls=f><input id=f>');
  await probe('inactive');
  assert.equal(await p.locator('[type=radio]').isChecked(),false);
  await page('<input id=f>','input.oninput=()=>setTimeout(()=>input.value="",60)');
  await probe('different');
  await page('<input id=f>','input.onchange=()=>input.setCustomValidity("Do not forward fixture")');
  await probe('invalid');
  await page('<input id=f>','input.oninput=()=>input.replaceWith(input.cloneNode())');
  await probe('changed');
  await page('<input id=f role=combobox aria-autocomplete=list>');
  assert.equal((await probe('matched')).blur,0);
  await page('<input id=f>','input.onfocus=()=>document.querySelector("button").focus()');
  await assert.rejects(fill(wc,{submit:false}),/focus changed/);
  assert.equal(await p.locator('#f').inputValue(),'');
 }finally{await browser.close()}
});
