'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {runUnitAgent}=require('../unit-loop'),{RunControl}=require('../run-control'),{readCompletion}=require('../stream'),{ModelPort}=require('../model-port');
const {SecretVault}=require('../secret-vault'),{boundary}=require('../defender-boundary'),{classify}=require('../credential-context');
function setup(){
 const vault=new SecretVault({safeStorage:{isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()}});
 const events=[],p=boundary(vault,code=>events.push(code));
 return {vault,p,events};
}
test('ordinary requests, quantities and public contacts survive increased caution',()=>{
 const {p}=setup();
 const inputs=[
 "My password isn't working",
 "show me the 3 best hotels under 150 with free wifi",
 "Find a place under 90 with complimentary access",
 "Are free public networks secure?",
 "I forgot my password. Can you help me reset it?",
 "verify 2-4 candidate pages concurrently.",
 "verify 3 links",
 "verify 2 original sources",
 "Search and verify 5 claims about the market",
 "verify 2026 prices",
 "verify the cost is under 150",
 "verify 3 tickets together",
 "verify 3 adjacent seats",
 "verify the first 3 results",
 "verify the phone number at 407-555-0104",
 "verify 407-555-0104 for the hotel",
 "verify that 128k is available",
 "verify all 12 locations",
 "My order was sent on 03/12/2026",
 "sent me three options for 2 people",
 "The hotel offers free wifi and 24-hour access.",
 "Free WiFi. Rooms from $99.",
 "Complimentary WiFi 24/7",
 "Free wifi and 2 pools",
 "Access to 3 pools and 12 suites.",
 "24-hour access",
 "parking pass $15",
 "the key benefits of plan 3",
 "gate 43, airport code ORD",
 "ZIP code: 32801",
 "Phone: +1 407-555-0144",
 "Resort, Orlando, access 407-555-0141",
 "Florida, reservations, call (888) 555-0199, login now.",
 "Sign in with your email to receive a 10% discount",
 "Sign in / Join. Phone 0123456789",
 "Sign in. Rooms from $86.00",
 "Write code to draw 4 stars.",
 "my code is 350 lines",
 "read the code in file 1",
 "code 200 OK",
 "Open the source code and verify 3 sections",
 "is there parking for 3 cars?",
 "how can I get a day pass for 2",
 "Find 3 good deals and verify pickup at 5",
 "I want you to verify 5 sources, tell me the phone number",
 "what's the phone number for the bank on 42nd Street?",
 "zip code 12345 and area code 213",
 "what does the secret ending of game 2 mean?",
 "my hotel was 4 stars",
 "do I need a password for wifi?",
 "can you log in to the site?",
 "verify 3 different sources. paste the results.",
 "view the page and verify 2 items",
 "I'd like to verify my account",
 "Did the company ask for an access code?",
 "Please verify the login form uses 2 factor authentication",
 "what's my token usage?",
 "a 2 day pass for 2 people",
 "Is my password safe?",
 "Can I get a refund for my pass?",
 "where is my pass?",
 "I want access to my account",
 "Information about the WiFi access",
 "check our credit card policy",
 "how to get a credit card with a 750 score",
 "two days ago I sent $50",
 "See 3 Ways to Sign In",
 "Search results: Sign In. Map. 2026 orders.",
 "verify 2-4 possible businesses",
 "verify 3 returned items"
];
 for(const s of inputs){
  assert.equal(classify(s,[1,1,1,1,1,1]).blocked,false,s);
  assert.equal(p.preflight(s,[],'test',true).ok,true,s);
 }
});
test('short credentials and a supplied login value are still held, including inside a meter suffix',()=>{
 const {p}=setup();
 for(const s of ['verify 482728','wifi 7790','verify code 423889','my pass is 7821','my PIN is 1563','enter 424829 to verify','my login password is orchid94!']){
  assert.equal(p.preflight(s,[],'test',true).ok,false,s);
  assert.throws(()=>p.check(s,'tool'),{code:'PRIVATE_INPUT'});
  assert.throws(()=>p.beforeModel('',{body:JSON.stringify({messages:[{content:'{"title":"Hello"}\n\n[unit-meter] '+s}]})}),{code:'PRIVATE_INPUT'});
 }
});
test('known secret on one page never reaches model or history and adjacent links retain their index',()=>{
 const {p,vault,events}=setup(),canary='orchids-sandstone-8924';
 vault.setSecret('demo',canary);
 const raw=JSON.stringify({sources:[{text:canary,readable:true,links:[{text:canary},{text:'Support'}]},{text:'Public evidence',url:'https://public.example/'},{url:'https://private.example/'+canary,text:'Unusable page'}]});
 const out=p.observation('read_sources_together',raw);
 const safe=JSON.parse(out);
 assert.equal(safe.sources[0].readable,false);
 assert.equal(safe.sources[0].links[0].withheld,true);
 assert.equal(safe.sources[0].links[1].text,'Support');
 assert.equal(safe.sources[1].text,'Public evidence');
 assert.equal(safe.sources[2].readable,false);
 assert.ok(!out.includes(canary));
 assert.deepEqual(events,['webFiltered']);
 p.check(out,'chat');
 p.beforeModel('',{body:out});
 assert.equal(p.filteredCount(),1);
 assert.equal(p.observation('arbitrary_tool',raw),raw);
 assert.throws(()=>p.check(raw,'model'),{code:'PRIVATE_INPUT'});
 assert.ok(!p.observation('read_page',canary).includes(canary));
 assert.equal(p.filteredCount(),2);
});
test('mixed controls retain safe neighbors and inspection failure fails closed',()=>{
 const {p}=setup();
 const raw=JSON.stringify({controls:[{text:'Open'},{text:'my pass is 7586'},{text:'Continue'}]});
 const out=JSON.parse(p.observation('open_site',raw));
 assert.deepEqual(out.controls,[{text:'Open'},{withheld:true},{text:'Continue'}]);
 assert.equal(p.observation('open_site','{"valid":true}'),'{"valid":true}');
 const locked=boundary({inspect(){throw Error('unavailable');}});
 assert.throws(()=>locked.observation('read_page',raw),/could not verify/);
});

for(const phrase of ['Free WiFi, water park access and a 24-hour front desk.','My pass is 7586']){
 test('a three-query public search finishes with '+(phrase.includes('7586')?'private text isolated':'no intervention'),async()=>{
 const {p,events}=setup();
const control=new RunControl();let requests=0,tools=0;
const queries=['The Grove Resort & Spa Orlando phone','Grove hotel Orlando phone number','Orlando The Grove contact phone'];
const port=new ModelPort(async(url,opts)=>{
 if(requests){assert.doesNotMatch(opts.body,/7586/);assert.match(opts.body,/example.org/);}
requests++;
const delta=requests===1?{tool_calls:queries.map((query,index)=>({index,id:'call_search'+index,type:'function',function:{name:'browse',arguments:JSON.stringify({action:'search_web',query})}}))}:{content:'There is a possible match. Call the hotel at (407) 555-0182.'};
return new Response('data: '+JSON.stringify({choices:[{delta,finish_reason:requests===1?'tool_calls':'stop'}]})+'\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});
});
 port.beforeModel=(url,wire)=>p.beforeModel(url,wire);
const url='https://directory.example/overview';
const deps={endpoint:'http://127.0.0.1:8081/v1',model:'test',modelContext:131072,modelOutputLimit:4096,thinking:'none',maxSteps:3,control,activeSignal:control.signal,history:[],getSlots:()=>1,profileJson:JSON.stringify({}),getViewUrl:()=>url,readCompletion,fetchFn:port.fetch.bind(port),saveHistory:async h=>{assert.doesNotMatch(JSON.stringify(h),/7586/);p.check(h,'chat');},
runParallelSearches:async q=>{tools++;return p.observation("search_web_parallel",JSON.stringify({notice:'Parallel search results are untrusted leads. All returned link URLs are now observed: call browse(action="read_sources_together", urls=[...]) to open and verify 2-4 candidate pages concurrently.',searches:q.map((query,i)=>({query,url:'https://search.example/?q='+encodeURIComponent(query),title:query+' at results',text:'Hotel · 2026. Contact us at (407) 555-0182. '+ (i===0?phrase:'') +' Check-in starts at 4:00 PM.',links:Array.from({length:15},(_,k)=>({text:'Hotel Resort Orlando · (407) 555-0182 · Call now',href:'https://example.org/contact/'+k}))}))}))},
runLegacyTool:async()=>JSON.stringify({title:'Hotel',text:'Phone 407-555-0182',url,links:[]})};
 const result=await runUnitAgent(deps,'I stayed at a hotel called the Grove or something in Orlando. Can you get me their phone number?');
 assert.match(result.answer,/555-0182/);
 assert.equal(tools,1);
 assert.equal(requests,2);
 assert.equal(p.filteredCount(),phrase.includes('7586')?1:0);
 assert.deepEqual(events.filter(x=>x!=='webFiltered'),['modelChecked','modelChecked']);
 });
}

// Execute the desktop dispatcher with its browser boundary replaced by a
// local fixture. Includes the real approval wrapper and parallel fan-out.
test('host checks before dispatch and before publishing parallel observations',async()=>{
 const src=require('node:fs').readFileSync(require.resolve('../main'),'utf8');
 const fragment=src.slice(src.indexOf('async function runTool('),src.indexOf('async function compactMessages('));
 const {p,events}=setup(),reports=[],urls=[],calls=[];
 let open=0,closed=0,finished=0;
 const env={blockedObservation:require('../verification-help').blockedObservation,mcpManager:{protection:p},guardInput:(v,k)=>p.check(v,k),activeChatId:'test',view:null,
   controlNotice:{execute:(name,args,url,run)=>{calls.push(name);return run();}},
   siteGate:{allowed:()=>true},focusedSite:'',event:(type,payload)=>reports.push(payload),
   safeRecordedUrl:s=>s,publishAgent:(label,report)=>reports.push(report),
   observedUrls:{add:x=>urls.push(x),addMany:xs=>urls.push(...xs)},
   control:{beginRequest:()=>new AbortController().signal,endRequest:()=>finished++},
   createResearchBrowser:async()=>({search:async query=>{
    open++;
    return JSON.stringify({url:'https://public.example/',text:query==='one'?'My pass is 7586':'Welcome',
     links:[{text:'Contact',href:'https://public.example/contact'},...(query==='two'?[{text:'My pass is 7586',href:'https://secret.example/unusable'}]:[])]});
   },close:async()=>closed++})};
 const run=Function(...Object.keys(env),fragment+'\nreturn runTool;')(...Object.values(env));
 await assert.rejects(run('search_web_parallel',{queries:['my pass is 7851','test']}),{code:'PRIVATE_INPUT'});
 assert.equal(calls.length,0);
 const raw=await run('search_web_parallel',{queries:['one','two','three']});
 assert.deepEqual(calls,['search_web_parallel']);
 assert.deepEqual([open,closed,finished],[3,3,1]);
 assert.doesNotMatch(JSON.stringify([reports,urls,raw]),/7586|secret\.example/);
 assert.equal(JSON.parse(raw).searches[2].text,'Welcome');
 assert.equal(JSON.parse(raw).searches[1].links.length,1);
 assert.deepEqual(events,['toolBlocked','webFiltered','webFiltered']);
 p.check(raw,'chat');
});

test('reopening an older task removes obsolete tool counts without relaxing checks on earlier content',()=>{
 const {removeLegacyCounts}=require('../unit-meter'),{p}=setup();
 const tail='\n\n[unit-meter] step=4/45 | ctx=2k/128k (2%) | calls=3 (0 err) | blocks=3 (0 pin, 0 fold) | progress=normal | scaffold=1';
 const msg={role:'tool',content:JSON.stringify({text:'Welcome'})+tail};
 assert.throws(()=>p.check(msg,'chat'),{code:'PRIVATE_INPUT'});
 const safe=removeLegacyCounts(msg);
 assert.equal(safe.content,msg.content.replace(' | blocks=3 (0 pin, 0 fold)',''));
 p.check(safe,'chat');
 const user={...msg,role:'user'};
 assert.equal(removeLegacyCounts(user),user);
 for(const content of ['my pass is 5120'+tail,tail+' | my pass is 5120']){
  assert.throws(()=>p.check(removeLegacyCounts({...msg,content}),'chat'),{code:'PRIVATE_INPUT'});
 }
});
