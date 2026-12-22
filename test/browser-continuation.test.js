'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { runUnitAgent } = require('../unit-loop');
const { RunControl } = require('../run-control');
const { ErrandRecovery } = require('../unit-errand-recovery');
const { BrowserProgress } = require('../browser-progress');
const home = 'https://fixture.example/', search = home+'search?q=blower', detail = home+'item/42';
const goal = 'Find me a battery powered leaf blower under 150 bucks with good ratings. It has to be available at their Kernersville location so I can pick it up right now.';
const read = (query='store') => ({action:'read_page',query});
const click = expected_label => ({action:'click_control',expected_label});
const view = {action:'view_page'};
const tap = y => ({action:'visual_pointer',pointer_action:'click',x:369,y});
const submit = {action:'fill_field',number:1,text:'battery powered blower',submit:true};
const store = click('Pickup or Delivery?');
const stale = () => Object.assign(Error('The surface was read again during this action. No input was sent.'),{unitControlKind:'intent-conflict'});
const fixture = (url, text, extra={}) => JSON.stringify({url,title:'Fixture tool shop',text,controls:[],...extra});
const stock = fixture(detail,'Battery leaf blower. Item #42. $129. Rated 4.6/5. Check other stores. Kernersville - 8 in stock. Pickup today.');
const success = 'Battery leaf blower #42 costs $129, 4.6/5. Kernersville shows 8 in stock for pickup today. Immediate readiness is not confirmed.';
async function replay(script, invoke, {input=goal,start=home,progress=false,...opts}={}) {
  let url=start, index=0, state='same';
  const control=new RunControl(), tools=[], events=[], requests=[];
  const deps={endpoint:'http://127.0.0.1:5580/v1',model:'offline',control,activeSignal:control.signal,
    modelContext:131072,profileJson:'',history:[],getViewUrl:()=>url,viewPageSettleMs:0,
    checkBrowserProgress:async()=>progress?{url,state}:null,
    fetchFn:async(_,o)=>{
      const body=JSON.parse(o.body);requests.push(body);
      if(body.tool_choice==='none')return Response.json({content:'I was unable to verify the remaining requirements.'});
      const t=script[index++];assert.ok(t,'unexpected model turn '+index);
      return Response.json(typeof t==='string'?{content:t}:{role:'assistant',tool_calls:[t].flat().map((a,i)=>({
        id:'call-'+index+'-'+i,type:'function',function:{name:'browse',arguments:JSON.stringify(a)}
      }))});
    },
    event:(k,v)=>{if(k==='activity')events.push(v);},readCompletion:async r=>r.json(),
    runLegacyTool:async(n,a)=>{
      tools.push(n);
      return invoke({n,a,url,go:u=>url=u,change:x=>state=x,i:tools.length});
    },...opts};
  const result=await runUnitAgent(deps,input);
  return {result,tools,events,requests,index};
}
test('an approved search replaces stale controls and the next page can be inspected and used',async()=>{
  const log=await replay([read(),store,submit,read(),click('Check other stores'),success],({n,a,url,go})=>{
    if(a.expected_label===store.expected_label)throw stale();
    if(n==='fill_field')go(search);
    if(n==='click_control'){go(detail);return stock;}
    return fixture(n==='fill_field'?search:url,'Search results: blower $129',{controls:[{number:4,text:'Check other stores'}]});
  });
  assert.deepEqual(log.tools,['read_page','click_control','fill_field','read_page','click_control']);
  assert.equal(log.result.trace.status,'completed',log.result.answer);
  assert.match(log.result.answer,/8 in stock/);
  assert.ok(log.events.some(x=>/fresh controls/i.test(x)));
});
const sequence=[view,read(),tap(191),view,tap(808),view,tap(550),view,read('Change Store'),click('Change Store'),tap(512),view];
test('12 browser observations trigger a route change, not a final answer',async()=>{
  const log=await replay([...sequence,read('pickup'),success],({i,n,url})=>{
    if(i===13)return stock;
    if(n==='view_page')return '{"width":738,"height":871}';
    if(n==='visual_pointer')return 'Click sent to the visible page.';
    return fixture(url,'Select a store to verify pickup',{controls:[{number:4,text:'Change Store'}]});
  },{start:detail,progress:true});
  assert.equal(log.tools.length,13,log.events.join('\n'));
  assert.equal(log.result.trace.status,'completed',log.result.answer);
  assert.ok(log.events.some(x=>/changing route/i.test(x)));
  assert.equal(log.requests.some(b=>b.tool_choice==='none'),false);
});

test('a failed control on a timetable does not cancel independent research',async()=>{
  const log=await replay([read('station'),click('Choose station'),'I could not safely activate the station button.',
    {action:'open_site',url:detail},read('ferry'),'The published ferry departure is 8:15 at Harbor Pier.'],
    ({n,url,go})=>{
      if(n==='click_control')throw stale();
      if(n==='open_site'){go(detail);url=detail;}
      return fixture(url,url===detail?'Harbor Pier ferry departs at 8:15':'Station finder',{links:[{number:1,text:'Harbor ferry schedule',url:detail}]});
    },{input:'Find the published Harbor Pier ferry departure on fixture.example.'});
  assert.equal(log.result.trace.status,'completed',log.result.answer);
  assert.match(log.result.answer,/8:15/);
  assert.equal(log.tools.filter(n=>n==='click_control').length,1);
  assert.doesNotMatch(JSON.stringify(log.result.history),/I could not safely activate|Director: The original task/);
});
test('desktop recovery leaves the route and final wording to the model',async()=>{
 const log=await replay([read('station'),click('Choose station'),'I could not safely activate the station button.',
   {action:'open_site',url:detail},read('ferry'),'The observed pier departure is at 8:15.'],({n,url,go})=>{
    if(n==='click_control')throw stale();
    if(n==='open_site'){go(detail);url=detail;}
    return fixture(url,url===detail?'Harbor Pier ferry departs at 8:15':'Station finder',{links:[{number:1,text:'Harbor ferry schedule',url:detail}]});
   },{input:'Find the published Harbor Pier ferry departure on fixture.example.',desktopTools:true});
 const wire=JSON.stringify(log.requests);
 assert.match(wire,/Reassess the evidence/);
 assert.doesNotMatch(wire,/Follow a relevant link from current results|Use a different allowed path now/);
 assert.equal(log.result.trace.status,'completed');
 assert.match(log.result.answer,/observed pier departure/);
 assert.equal(log.tools.filter(x=>x==='click_control').length,1);
});
test('a delayed URL transition needs a fresh inspection before it can accept input',()=>{
  const r=new ErrandRecovery();r.begin(home,store,'intent-conflict');
  assert.equal(r.submitted(home,fixture(home,'Searching')),false);
  assert.match(r.before('click_control',store,search),/read the current/i);
  assert.equal(r.before('read_page',{},search),null);
  r.inspected('read_page',search,{url:home,text:'stale'});
  assert.ok(r.pending);
  r.inspected('read_page',search,{url:search,text:'Results'});
  assert.equal(r.pending,null);
  assert.equal(r.lastVerified,null);
});
test('failed submission, changed origin, timeout and denied or sent checks do not unlock old clicks',()=>{
  for(const options of [{denied:true},{sent:true},{}, {expiry:true},{verify:true}]){
    const r=new ErrandRecovery(options.expiry?-1:1000);
    r.begin(home,{...store,...(options.verify?{verify:{label:'City',value:'X'}}:{})},'intent-conflict',options);
    assert.equal(r.submitted(search,'The user did not approve the input.'),false);
    assert.equal(r.submitted(search,{error:'declined',text:'',url:search}),false);
    if(Object.keys(options).length)assert.equal(r.submitted(search,fixture(search,'Results')),false);
    const other='https://unrelated.example/';
    assert.equal(r.submitted(other,fixture(other,'Results')),false);
    assert.ok(r.before('click_control',store,other));
  }
});
test('a receipt lost after dispatch is never treated as an unsent miss, including after navigation',()=>{
  const r=new ErrandRecovery();
  assert.equal(r.click(home,store,{unit_action:{target:store.expected_label,status:'unverified'}}),'unverified');
  assert.equal(r.pending.sent,true);
  assert.equal(r.submitted(search,fixture(search,'Results')),false);
  r.before('open_site',{},home);
  assert.ok(r.replayBlocked('click_control',store,search));
});
test('a pending form submission cancels queued clicks from the previous page',async()=>{
  const log=await replay([store,[submit,click('Stale #4')],read(),success],({n,a,go})=>{
    if(a.expected_label===store.expected_label)throw stale();
    go(detail);return stock;
  });
  assert.deepEqual(log.tools,['click_control','fill_field','read_page']);
  assert.equal(log.result.trace.status,'completed');
});
test('a new dialog near observation twelve is real progress',()=>{
  const m=new BrowserProgress();
  for(let i=0;i<12;i++)assert.equal(m.observe({name:i%2?'visual_pointer':'view_page',url:home,state:i<5?'page':i<10?'choice':'stores'}),null);
});
test('a blank local-model query means read the page, unrelated malformed inputs remain rejected',()=>{
  const {mapKernelCall}=require('../unit-kernel-tools');
  assert.deepEqual(mapKernelCall('browse',read('   ')).toolArgs,{});
  assert.equal(mapKernelCall('browse',read({})).kind,'error');
  assert.equal(mapKernelCall('browse',click('')).kind,'error');
});
test('screenshot hints use the visible dialog only and cannot invalidate a numbered observation',async()=>{
  const {fixture,base}=require('./unit-control-dom-fixture.cjs');
  const {UnitControlSession}=require('../unit-control-surface');
  const {doc,el,wc}=fixture(),view={};
  const panel=el('div',{role:'dialog','aria-label':'Stores'}),button=el('button',{},'Change Store');
  doc.body.append(el('button',{},'Background button'),panel);
  panel.append(button,el('input',{type:'password',value:'never-report'}));
  const s=new UnitControlSession({current:()=>true,location:()=>({view,wc,url:base,preview:false}),domains:()=>[],review:async()=>true,destinations:()=>{},wait:async()=>{}});
  const first=await s.read(),key=s.reading;
  const hints=await s.landmarks(wc,base,{width:738,height:871});
  assert.equal(hints.scope,'dialog');
  assert.deepEqual(hints.labels.map(r=>r.label),['Change Store']);
  assert.ok(hints.labels[0].y>=0&&hints.labels[0].y<871);
  assert.doesNotMatch(JSON.stringify(hints),/never-report/);
  assert.equal(s.reading,key);
  assert.equal(first.controls[0].text,'Change Store');
  assert.equal(await s.landmarks(wc,home,{width:738,height:871}),null);
});

const {BrowserPursuit}=require('../browser-pursuit');
test('inventory belongs to its card, including when counts come before store names',async()=>{
  const {fixture,base}=require('./unit-control-dom-fixture.cjs');
  const {UnitControlSession}=require('../unit-control-surface');
  const {doc,el,wc}=fixture(),view={};
  const panel=el('div',{role:'dialog','aria-label':'Other stores'});
  doc.body.append(panel);panel.append(el('h2',{},'Pickup by store'));
  for(const [city,n] of [['Mill',13],['Kernersville',6],['West',9]]){
    const row=el('section');row.append(el('div',{},'Ready today'),el('p',{},n+' in stock'),el('h5',{},city));panel.append(row);
  }
  const s=new UnitControlSession({current:()=>true,location:()=>({view,wc,url:base,preview:false})});
  const raw=await s.read();
  assert.equal(raw.stockRows?.length,3);
  const {compactBrowseResult}=require('../unit-ingest');
  const model=JSON.parse(compactBrowseResult('read_page',JSON.stringify(raw)).text);
  assert.match(model.stockRows[1],/6 in stock Kernersville/);
  const p=new BrowserPursuit(goal);p.observe('read_page',raw,true);
  assert.equal(p.stockCount,'6');
  assert.ok(p.conflict('Kernersville has 9 in stock.'));
  assert.equal(p.conflict('Kernersville has 6 in stock.'),'');
  assert.ok(p.conflict('You can pick it up right now.'));
  assert.equal(p.conflict('Pickup is available today. Immediate pickup is not confirmed.'),'');
});
test('another location, missing store, delivery or web snippets cannot complete pickup',()=>{
 for(const [url,txt] of [
 [search,'Kernersville 6 in stock. Ready now.'],[detail,'West Town 6 in stock.'],
 [detail,'Kernersville - unavailable for pickup. 6 in stock for delivery.'],
 [detail,'Kernersville 0 in stock.'],[detail,'Kernersville out of stock.'],
 [detail,'Kernersville. 13 in stock West Town 6 in stock East Town.']]){
  const p=new BrowserPursuit(goal);p.observe('read_page',fixture(url,txt),true);
  assert.equal(p.gap(success),'store',txt);
 }
});
test('an unsupported immediate pickup promise gets corrected and removed from history',async()=>{
 const log=await replay([read(),success+' You can pick it up right now.',success],()=>stock,{start:detail});
 assert.equal(log.index,3);
 assert.equal(log.result.trace.status,'completed');
 assert.doesNotMatch(JSON.stringify(log.result.history),/You can pick it up right now|Defender evidence check/);
});
test('a stubborn unsupported pickup claim is not delivered as success',async()=>{
 const claim='Kernersville has 8 in stock. You can pick it up right now.';
 const log=await replay([read(),claim,claim],()=>stock,{start:detail});
 assert.equal(log.result.trace.status,'incomplete');
 assert.doesNotMatch(log.result.answer,/You can pick it up right now/);
});
test('when one method fails, further progress is allowed but no unlimited recovery loop',async()=>{
 const log=await replay([read(),store,'I cannot continue.','I cannot continue.','I cannot continue.','I cannot continue.'],({n})=>{
   if(n==='click_control')throw stale();
   return fixture(home,'Search for an item');
 });
 assert.equal(log.result.trace.status,'incomplete');
 assert.equal(log.tools.length,2);
 assert.ok(log.index<7);
});
test('a rejected control cannot be revived by a task completion challenge',async()=>{
 const log=await replay([read(),store],({n})=>n==='click_control'?'The user did not approve this click. No input was sent.':fixture(home,'Shop'));
 assert.equal(log.result.trace.status,'incomplete');
 assert.equal(log.index,2);
 assert.equal(log.events.some(t=>/changing route/.test(t)),false);
});
test('a same-page replacement must be seen once with its exact name',()=>{
 const r=new ErrandRecovery();r.begin(home,store,'intent-conflict');
 r.inspected('read_page',home,{url:home,controls:[{text:'Open list'},{text:'Other'},{text:'Other'}],control_scope:{kind:'page'}});
 assert.ok(r.before('click_control',click('Imaginary'),home));
 assert.ok(r.before('click_control',click('Other'),home));
 assert.equal(r.before('click_control',click('Open list'),home),null);
 assert.equal(r.lastVerified,null);
});

test('same-day readiness never implies that it is time to leave now',()=>{
 const p=new BrowserPursuit(goal);p.observe('read_page',stock,true);
 assert.ok(p.conflict('You can head to the store (Store #982) right now and pick it up today.'));
 assert.match(p.qualify('8 in stock. Ready today.'),/did not confirm immediate/);
 assert.equal(p.qualify(success),success);
 const ready=new BrowserPursuit(goal);
 ready.observe('read_page',fixture(detail,'Kernersville. 8 in stock. Pickup ready now.'),true);
 assert.equal(ready.qualify('8 in stock. Pickup ready now.'),'8 in stock. Pickup ready now.');
});
