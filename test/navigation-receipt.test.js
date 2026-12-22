'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {create}=require('../navigation-receipt');
const {runUnitAgent}=require('../unit-loop');
const {RunControl}=require('../run-control');
const {stripImages,stripPriorPageImages}=require('../attachments');
const home='https://fixture.example/',detail=home+'item/42',tab={};
const reading=(page,extra={})=>({page,tab,ok:true,actionPage:home,
 resultText:JSON.stringify({url:page,text:'Main links: Item 42',title:'Main menu',...extra})});
test('an explicit address needs a current readable arrival, including requested route, search and fragment',()=>{
 const url=detail+'?lang=fr#spec',n=create('Please open '+url+'.');
 assert.ok(n.gap(url,tab));
 for(const bad of [home,detail,url.replace('fr','de'),url.replace('spec','other'),url.replace('https','http'),url.replace('example/','example.invalid/')]){
  n.observe('open_site',{},reading(bad,{requestedUrl:url}));
  assert.ok(n.gap(bad,tab),bad);
 }
 for(const extra of [{url:home},{text:''},{text:'Loading...'},{httpStatus:404},{title:'Page not found'},
     {access_denied:true},{readable:false},{verification_required:true}]){
  n.observe('read_page',{},reading(url,extra));
  assert.ok(n.gap(url,tab));
 }
 n.observe('read_page',{},reading(url));
 assert.equal(n.gap(url,tab),null);
 assert.equal(n.gap(url,{}).canRetry,false);
 assert.equal(n.gap(home,tab).canRetry,false);
 n.observe('read_page',{},reading(url,{access_denied:true}));
 assert.equal(n.gap(url,tab).canRetry,false);
});
test('named page identity excludes a matching menu link, search term and background result',()=>{
 const n=create('Take me to the item 42 page on fixture.example.');
 n.observe('read_sources_together',{},reading(detail));
 assert.ok(n.gap(home,tab));
 for(const page of [home,home+'?q=item+42',detail.replace('fixture.','other.')]){
  n.observe('read_page',{},reading(page));
  assert.ok(n.gap(page,tab));
 }
 n.observe('click_link',{},reading(detail));
 assert.equal(n.gap(detail,tab),null);
 n.reset('Go to the news page on fixture.example.');
 assert.ok(n.gap(detail,tab));
 n.observe('read_page',{},reading(home,{title:'News'}));
 assert.equal(n.gap(home,tab),null);
});
test('a named click requires a host result for the target, never a read, a model label or an uncertain dispatch',()=>{
 const args={expected_label:'Item 42'};
 for(const unit_action of [null,{status:'unverified',target:'Item 42'},{status:'dispatched',target:'Item 43'}]){
  const n=create('Could you please click the Item 42 button?');
  n.observe('read_page',args,reading(home));
  assert.ok(n.gap(home,tab));
  n.observe('click_control',args,reading(home,{unit_action}));
  assert.equal(n.gap(home,tab).canRetry,false);
 }
 const n=create('Click Item 42.');
 n.observe('click_control',args,reading(home,{unit_action:{target:'Item 42',status:'dispatched'}}));
 assert.equal(n.gap(home,tab),null);
 n.reset('Please click on the Item 42 link.');
 n.observe('read_page',{},reading(home,{links:[{number:2,text:'Item 42',href:detail}]}));
 n.observe('click_link',{number:2},reading(detail));
 assert.equal(n.gap(detail,tab),null);
 n.reset('Click Item 42.');
 n.observe('click_control',args,{...reading(home),ok:false,resultText:'The user declined this action.'});
 assert.equal(n.gap(home,tab).canRetry,false);
});
test('multi-step work, explanations and local file requests do not acquire a navigation obligation',()=>{
 for(const q of ['How do I go to the listings page?', 'Open a draft.', 'Open report.html',
   'Open fixture.example and summarize the latest press release.', 'Open the Payment frames panel',
   'Click Save and then read the page.', 'Do not click anything.', 'Stop.']){
  assert.equal(create(q).gap(home,tab),null,q);
 }
});
const open={action:'open_site',url:detail},read={action:'read_page'};
const fake='All done. I opened the page for you.',directions='You can click the Item 42 link.';
async function replay(goal,script,{start=home,afterLink,afterRead,changeTab=false}={}){
 const control=new RunControl(),tools=[],requests=[],saves=[],shots=[];
 let page=start,pending,activeTab=tab;
 const result=await runUnitAgent({control,activeSignal:control.signal,model:'offline',modelContext:131072,
  endpoint:'http://127.0.0.1:8081/v1',desktopTools:true,maxSteps:7,profileJson:'{}',history:[],
  pipWork:()=>{},cartTab:()=>activeTab,getViewUrl:()=>page,stripImages,stripPriorPageImages,
  event:()=>{},saveHistory:async h=>saves.push(structuredClone(h)),readCompletion:async r=>r.json(),
  observeControlMiss:async url=>{
   shots.push(url);pending={url,automatic:true,data:'data:image/png;base64,iVBORw0KGgo='};
   return {width:650,height:820,visibleControls:[]};
  },takePendingPageImage:()=>{const p=pending;pending=null;return p;},
  fetchFn:async(_,o)=>{
   requests.push(JSON.parse(o.body));const v=script.shift();assert.ok(v,'Unexpected extra inference');
   return Response.json(typeof v==='string'?{role:'assistant',content:v}:
    {role:'assistant',tool_calls:[{id:'b'+requests.length,type:'function',function:{name:'browse',arguments:JSON.stringify(v)}}]});
  },runLegacyTool:async(name,args)=>{
   tools.push(name);
   if(name==='open_site')page=args.url;
   if(name==='click_link'&&afterLink){
    page=detail;
    if(changeTab)activeTab={};
    return reading(page,afterLink).resultText;
   }
   if(name==='read_page'&&page===detail&&afterRead)return reading(page,afterRead).resultText;
   return reading(page,{links:[{number:1,text:'Item 42',href:detail}]}).resultText;
  }},goal);
 return {result,tools,requests,saves,shots};
}
const link={action:'click_link',number:1,expected_url:detail};
test('only a loading, exact, public arrival can request the read, never a repeated input',()=>{
 const goal='Open '+detail;
 const n=create(goal),wait={text:'Loading...'};
 n.observe('click_link',link,reading(detail,wait));
 assert.equal(n.gap(detail,tab).refresh,true);
 assert.equal(n.gap(detail,tab).canRetry,false);
 assert.equal(n.gap(detail,{}).refresh,false);
 assert.equal(n.gap(home,tab).refresh,false);
 n.reset('Open '+home);
 assert.equal(n.gap(detail,tab).refresh,false);
 for(const extra of [{httpStatus:503},{title:'Page not found'},{access_denied:true},{verification_required:true},
    {readable:false},{failure:'denied'},{unit_action:{status:'unverified'}}]){
  n.reset(goal);
  n.observe('click_link',link,reading(detail,{...wait,...extra}));
  assert.equal(n.gap(detail,tab).refresh,false,JSON.stringify(extra));
 }
 for(const op of ['click_control','visual_pointer','fill_field','select_option']){
  n.reset(goal);
  n.observe(op,{},reading(home));
  n.observe('click_link',link,reading(detail,wait));
  assert.equal(n.gap(detail,tab).refresh,false,op);
 }
 const privateUrl=home+'checkout?access_token=placeholder';
 n.reset('Open '+privateUrl);
 n.observe('click_link',link,reading(privateUrl,wait));
 assert.equal(n.gap(privateUrl,tab).refresh,false);
 n.reset('Open '+home+'another');
 n.observe('click_link',link,reading(detail,wait));
 assert.equal(n.gap(detail,tab).refresh,false);
});
test('a switched tab or error response retires the pending arrival without another read or click',async()=>{
 for(const options of [{changeTab:true,afterLink:{text:'Loading...'}},{afterLink:{text:'Loading...',httpStatus:404}}]){
  const r=await replay('Open '+detail,[read,link,fake],options);
  assert.deepEqual(r.tools,['read_page','click_link']);
  assert.equal(r.result.trace.status,'incomplete');
  assert.equal(r.requests.length,3);assert.deepEqual(r.shots,[]);
 }
});
test('a public destination still loading after a link gets one guarded read before reporting',async()=>{
 for(const loaded of [true,false]){
  const afterLink={text:'Loading...'},afterRead={text:loaded?'Product details':'Please wait'};
  const r=await replay('Please open '+detail,[read,link,fake,'Here is the result.'],{afterLink,afterRead});
  assert.deepEqual(r.tools,['read_page','click_link','read_page']);
  assert.equal(r.result.trace.status,loaded?'completed':'incomplete');
  assert.equal(r.requests.length,4);
  assert.equal(r.requests.at(-1).tool_choice,'none');
  assert.doesNotMatch(JSON.stringify(r.saves),/All done/);
  assert.deepEqual(r.shots,[]);
 }
});
test('a premature handoff on the home page gets one current visual and continues to the requested page',async()=>{
 const r=await replay('Go to the item 42 page on fixture.example.',[read,directions,open,'Item 42 is open.']);
 assert.deepEqual(r.tools,['read_page','open_site']);
 assert.deepEqual(r.shots,[home]);
 assert.equal(r.result.trace.status,'completed');
 assert.match(JSON.stringify(r.requests[2]),/data:image/);
 assert.doesNotMatch(JSON.stringify(r.saves),/data:image|You can click the Item 42/);
});
test('unverified completion on a blank tab gets one bounded correction and cannot count as success',async()=>{
 const goal='Open '+detail;
 for(const start of ['about:blank',home]){
  const r=await replay(goal,[fake,fake],{start});
  assert.equal(r.requests.length,2);
  assert.deepEqual(r.shots,[]);
  assert.equal(r.result.trace.status,'incomplete');
  assert.doesNotMatch(JSON.stringify(r.saves),/All done/);
 }
 const recovered=await replay(goal,[fake,open,'Item 42 is open.'],{start:'about:blank'});
 assert.equal(recovered.result.trace.status,'completed');
 assert.deepEqual(recovered.tools,['open_site']);
});
