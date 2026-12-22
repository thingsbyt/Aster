'use strict';
const {runUnitAgent}=require('../unit-loop');
const {readCompletion}=require('../stream');
const {RunControl}=require('../run-control');
const {StrategyLab}=require('../strategy-lab');
const {Readable}=require('node:stream');
const url='https://www.ticketmaster.com/nutcracker-magical-christmas-ballet-greensboro-north-carolina-12-17-2026/event/2D00646CE5D4BD03';
const title='NUTCRACKER! Magical Christmas Ballet';
const goal='On this open Ticketmaster event page, set the ticket quantity filter to 3. Can you verify three adjacent seats? Report the total price and row only if shown. Do not select seats, reserve, buy, log in or enter checkout.';
function emit(delta){
 const chunks=[{choices:[{delta,finish_reason:delta.tool_calls?'tool_calls':'stop'}]},'[DONE]'].map(x=>Buffer.from('data: '+(typeof x==='string'?x:JSON.stringify(x))+'\n\n'));
 return new Response(Readable.toWeb(Readable.from(chunks)),{headers:{'content-type':'text/event-stream'}});
}
const call=(id,args)=>({tool_calls:[{index:0,id,type:'function',function:{name:'browse',arguments:JSON.stringify(args)}}]});
const honest='The quantity was 3 Tickets. No seats match your filters. I cannot verify three adjacent seats or quote a total. This does not establish a sellout.';
const wrong='I verified three adjacent seats in row G, seats 9, 10 and 11 at $243 total.';
const assert=require('node:assert/strict');
const test=require('node:test');
const {auditFor}=require('../ticket-check');
const {verification}=require('../outcome-policy');
const {isolate}=require('../practice-mode');
const os=require('node:os'),path=require('node:path'),fs=require('node:fs');
async function check(answer,policy=0){
 const control=new RunControl(),lab=new StrategyLab(null,()=>policy), actions=[],tim=setTimeout(()=>control.stop(),45000);
 const steps=[call('read',{action:'read_page'}),call('show',{action:'click_control',expected_label:'Open quantity filters, current quantity: 2 Tickets'}),call('set',{action:'click_control',expected_label:'Set quantity to: 3 Tickets',verify:{label:'Quantity',value:'3'}}),{content:answer}];
 let observations,qty=2,opened=false;
 const save=lab.finish.bind(lab);
 lab.finish=async(t,d)=>{observations={family:t.family,readback:d.readback,verified:d.actions.filter(a=>a.verified).map(a=>a.name)};return save(t,d)};
 const events=[];

 try {
 const result=await runUnitAgent({model:'qwen4-35b-a3b-ud-q4_k_xl',endpoint:'http://127.0.0.1:8081/v1',modelContext:131072,modelOutputLimit:4096,thinking:'none',outputTokens:900,control,activeSignal:control.signal,maxSteps:6,getSlots:()=>1,history:[],profileJson:JSON.stringify({currentPage:{url,title}}),getViewUrl:()=>url,getRecordedSources:async()=>[url],strategyLab:lab,strategySignature:'trial',readCompletion,
 event:(type,t)=>{if(type==='strategy-result')events.push(t)},
 fetchFn:async()=>emit(steps.shift()||{content:answer}),
 runLegacyTool:async(name,args)=>{
 actions.push(name);
 let unit_action;
 if(name==='click_control'){
   const l=args.expected_label||'';
   if(!opened&&/Open quantity filters/i.test(l)){opened=true;unit_action={target:l,status:'dispatched'}}
   else if(opened&&/3 Tickets/i.test(l)){opened=false;qty=3;unit_action={target:l,expected:{label:'Quantity',value:'3'},status:'observed',actual:'3'}}
   else throw Error('No other interactions allowed');
 } else if(name!=='read_page') throw Error('Read only fixture.');
 const controls=opened?[1,2,3,4,5,6,7,8].map(n=>({number:n,text:'Set quantity to: '+n+' Ticket'+(n>1?'s':'')})):[{number:1,text:'Open quantity filters, current quantity: '+qty+' Tickets'}];
 return JSON.stringify({title,url,unit_action,links:[],controls,text:opened?'Quantity':title+'\nThu, Dec 17, 2026, 7:00 PM\nSteven Tanger Center for the Performing Arts, Greensboro, NC\n'+qty+' Tickets\n0 Results\nNo seats match your filters\nAdjust your filters or ticket quantity to find more available seats.'});
 }},goal);
 return {qty,actions,observations,events,status:result.trace.status,answer:result.answer,history:result.history,lab:lab.snapshot().groups};
 }finally{clearTimeout(tim)}
}
const empty='3 Tickets\n0 Results\nNo seats match your filters';
const quote='Section 104 Row G Seats 9-11 total $243';
function audit(text=empty){
  const a=auditFor(goal);
  a.observe('read_page',JSON.stringify({url,text}));
  return a;
}
for(const policy of [0,1]){
 test('An invented price fails the production loop under policy '+policy,async()=>{
   const r=await check(wrong,policy);
   assert.equal(r.qty,3);
   assert.deepEqual(r.actions,['read_page','click_control','click_control']);
   assert.equal(r.status,'incomplete');
   assert.match(r.answer,/0 results for 3 tickets/);
   assert.doesNotMatch(r.answer,/243|row G/i);
   assert.ok(r.observations.readback);
   assert.equal(r.lab[0].recent[0].pass,false);
   assert.ok(!JSON.stringify(r.history).includes(wrong));
 });
 test('A correct empty result is retained without awarding a seat find under policy '+policy,async()=>{
   const r=await check(honest,policy);
   assert.equal(r.qty,3);
   assert.equal(r.status,'completed');
   assert.ok(r.answer.includes(honest));
   assert.equal(r.events.length,0);
   assert.equal(r.lab.length,0);
 });
}
test('Quantity alone and a stale default cannot win a ticket trial',()=>{
 for(const result of ['3 Tickets','2 Tickets\n0 Results\nNo seats match your filters',empty+'\nLoading',empty+'\n2 Results']){
   assert.deepEqual(audit(result).review(wrong),{unscored:true});
 }
 assert.equal(verification(goal,'interactive_web',{status:'completed',readback:true,unscored:true}),null);
});
test('A later populated list replaces the earlier zero and can prove a quoted group',()=>{
  const a=audit();
  a.observe('read_page',JSON.stringify({url,text:'3 Tickets\n2 Results\n'+quote}));
  assert.equal(a.review(quote).quoted,true);
  assert.deepEqual(a.review(wrong),{unscored:true});
  for(const line of ['Seats 1-4','Seats 7,9,12','Seats 9-11 unavailable']){
    const listing=quote.replace('Seats 9-11',line);
    assert.deepEqual(audit('3 Tickets\n'+listing).review(listing),{unscored:true});
  }
});
test('An empty filter is neither an offer nor an event-wide sellout',()=>{
 const a=audit();
 for(const text of [wrong,'The event is sold out.','Sold out.','I found three adjacent seats.','Total $195.00']) assert.ok(a.review(text).conflict,text);
 for(const text of [honest,'I confirmed 3 Tickets was selected. No matching results.','No seats available under the $245 budget.','No results. I cannot confirm whether the event is sold out.'])assert.ok(a.review(text).empty,text);
});
test('One empty page cannot invalidate another event or an unrelated control',()=>{
 const a=audit();
 a.observe('read_page',JSON.stringify({url:url+'B',text:'3 Tickets\n2 Results\n'+quote}));
 assert.deepEqual(a.review(wrong),{unscored:true});
 assert.equal(auditFor('Set the ticket quantity to 3.'),null);
 assert.equal(auditFor('Calculate my trip costs.'),null);
 const b=auditFor('Find 3 adjacent seats');
 b.observe('read_page',JSON.stringify({url:'https://not-ticketmaster.com/event/21',text:empty}));
 assert.deepEqual(b.review(wrong),{});
});
test('Practice starts with independent app data, browser cookies and five editable tasks',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'aster-profile-check-'));
 const paths={appData:root};
 try{
  isolate({getPath:k=>paths[k],setPath:(k,v)=>paths[k]=v,setName:()=>{},setAppUserModelId:()=>{}});
  assert.equal(paths.userData,path.join(root,'aster-desktop-practice-v1'));
  assert.equal(paths.sessionData,paths.userData);
  assert.equal(fs.existsSync(paths.userData),true);
  const tasks=require('../practice');
  assert.equal(tasks.length,5);
  assert.ok(tasks.every(t=>t.length===3&&t.every(Boolean)));
  assert.match(tasks[2][1],/Never select seats/);
  assert.equal(fs.readFileSync(path.join(__dirname,'..','Start_Practice.bat'),'utf8').includes('--practice'),true);
 }finally{fs.rmdirSync(path.join(root,'aster-desktop-practice-v1'));fs.rmdirSync(root);}
});
test('Practice controls protect drafts and only stage prompts for manual submission',()=>{
 const vm=require('node:vm');
 const code=fs.readFileSync(path.join(__dirname,'..','practice.js'),'utf8');
 const make=tag=>({tag,children:[],selectedIndex:0,attrs:{},append(...items){this.children.push(...items)},setAttribute(k,v){this.attrs[k]=v},add(item){this.children.push(item)}});
 const brand={},events=[];
 let pane;
 const input={value:'existing draft',before(n){pane=n;},dispatchEvent(e){events.push(e.type)},focus(){}};
 const document={getElementById:id=>id==='prompt'?input:null,createElement:make,querySelector:()=>brand};
 const env={document,location:{search:''},URLSearchParams,Event,Option:class {constructor(label){this.label=label;}}};
 vm.runInNewContext(code,env);
 assert.equal(pane,undefined);
 env.location.search='?practice=1';
 vm.runInNewContext(code,env);
 assert.equal(brand.textContent,'Practice');
 const [row,hint,key]=pane.children;
 const [select,load,check]=row.children;
 assert.equal(select.children.length,5);
 load.onclick();
 assert.equal(input.value,'existing draft');
 assert.match(hint.textContent,/Draft kept/);
 input.value='';
 select.selectedIndex=2;select.onchange();load.onclick();
 assert.match(input.value,/ticketmaster\.com/);
 assert.deepEqual(events,['input']);
 assert.equal(key.hidden,true);
 check.onclick();
 assert.equal(key.hidden,false);
 select.selectedIndex=0;select.onchange();load.onclick();
 assert.equal(key.hidden,true);
 assert.match(input.value,/fictional theater/);
 assert.deepEqual(events,['input','input']);
});
