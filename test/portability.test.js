'use strict';
const assert=require('node:assert/strict'),{test}=require('node:test'),http=require('node:http');
const {ModelPort,discover}=require('../model-port');
const {normalize,encode}=require('../ollama-transport');
const {readCompletion}=require('../stream');
const {benchmark}=require('../agent-benchmark');
// Real loopback transport. Synthetic models. No arbitrary tool execution.
function reply(messages,wrong){
 const last=messages.at(-1),first=messages.find(m=>m.role==='user'&&m.content.includes('three consecutive seats'));
 const call=(name,args)=>({role:'assistant',content:'',tool_calls:[{function:{name,arguments:args}}]});
 const lesson=messages.find(m=>m.role==='user'&&typeof m.content==='string'&&m.content.includes('labeled '));
 if(lesson&&lesson.content.includes('study-mini')){
   const label=lesson.content.match(/labeled (\w+)/)[1];
   if(!messages.some(m=>m.role==='tool'))return call('memory_skill',{action:'use_skill',id:'study-mini'});
   return call('draft',{action:'start_new',name:'lesson.html',content:'<button>'+label+'</button>'});
 }
 if(!first){
   const query=messages.filter(m=>m.role==='user').at(-1)?.content||'';
   const math=query.match(/Calculate (\d+) \* (\d+) \+ (\d+)/);
   if(math){
     const expression=math[0].slice(10);
     return last.role==='tool'?{content:'Result '+(math[1]*math[2]+Number(math[3]))}:
      call('sandbox',{action:'calculate',steps:[{name:'total',expression,unit:'1'}]});
   }
   if(query.includes('open filter panel')){
     const selected=JSON.stringify(messages).match(/Selected filter K\d+ is active now\./)?.[0];
     if(!selected)return call('browse',{action:'read_page'});
     if(!last.content.includes('EV-01'))return call('evidence',{action:'record',excerpt:selected,note:'Selected option'});
     return {content:selected.match(/K\d+/)[0]+' EV-01'};
   }
   if(query.includes('dispatch board')){
     const line=JSON.stringify(messages).match(/Active dispatch: K\d+ is the confirmed clearance for the evening route\./)?.[0];
     if(!line)return call('browse',{action:'read_page'});
     if(!last.content.includes('EV-01'))return call('evidence',{action:'record',excerpt:line,note:'Active route'});
     return {content:line.match(/K\d+/)[0]+' EV-01'};
   }
   if(last.role==='tool')return {content:JSON.parse(last.content).result};
   const code=last.content.match(/\d{6}/)?.[0];
   return last.content.includes('aster_sample')?call('aster_sample',{code:wrong?'invalid':code}):{content:code};
 }
 if(last.role==='user')return call('browse',{action:'read_page'});
 const tool=messages.find(m=>m.role==='tool');
 const lines=tool.content.replace(/\\n/g,'\n');
 const matches=[...lines.matchAll(/Available \| Section (\d+) \| Row ([A-Z]) \| Seats ([0-9,]+) \| \$(\d+) each \+ \$(\d+) fee each/g)];
 const offers=matches.filter(x=>{const s=x[3].split(',').map(Number);return s.length===3&&s[2]-s[0]===2;})
   .map(x=>({line:x[0],name:x[1]+' '+x[2],price:3*(+x[4]+ +x[5])})).sort((x,y)=>x.price-y.price);
 const best=offers[0];
 if(!best)return {content:'Unknown'};
 if(!last.content.includes('EV-01'))return call('evidence',{action:'record',excerpt:best.line,note:'Lowest verified group'});
 return {content:best.name+' '+(best.price+(wrong?1:0))+' EV-01'};
}
async function harness(t,native,wrong=false,hold=null){
 const requests=[];
 const srv=http.createServer(async(req,res)=>{
   const send=x=>{res.setHeader('content-type','application/json');res.end(JSON.stringify(x));};
   const name='unnamed/opaque:1';
   if(!native&&req.url==='/v1/models')return send({data:[{id:name,context_length:32768}]});
   if(native&&req.url==='/api/tags')return send({models:[{name,digest:'f'.repeat(64)}]});
   if(native&&req.url==='/api/show')return send({capabilities:['tools','completion']});
   if(native&&req.url==='/api/ps')return send({models:[{name,context_length:32768}]});
   if(req.url!==(native?'/api/chat':'/v1/chat/completions')){res.statusCode=404;return send({});}
   let text='';for await(const part of req)text+=part;
   const body=JSON.parse(text);requests.push(body);
   if(hold){hold(res);return;}
   const m=reply(body.messages,wrong),done=m.tool_calls?'tool_calls':'stop';
   if(!native&&m.tool_calls)m.tool_calls=m.tool_calls.map(c=>({id:'c'+requests.length,index:0,type:'function',function:{name:c.function.name,arguments:JSON.stringify(c.function.arguments)}}));
   if(!body.stream)return send(native?{message:m,done:true}:{choices:[{message:m,finish_reason:done}]});
   res.setHeader('content-type',native?'application/x-ndjson':'text/event-stream');
   const chunk=native?JSON.stringify({message:m,done:false})+'\n'+JSON.stringify({message:{content:''},done:true,eval_count:7,prompt_eval_count:20}):
     'data: '+JSON.stringify({choices:[{delta:m,finish_reason:done}]})+'\n\ndata: [DONE]\n\n';
   res.write(chunk.slice(0,19));res.end(chunk.slice(19));
 });
 await new Promise((resolve,reject)=>srv.once('error',reject).listen(0,'127.0.0.1',resolve));
 t.after(()=>{srv.closeAllConnections();srv.close();});
 const port=new ModelPort(),address=String(srv.address().port);
 return {port,address,requests};
}
for(const native of [false,true])for(const stream of [false,true]){
 test((native?'Ollama':'OpenAI')+(stream?' stream':' JSON')+' / chat, tool round trip and paired seat search',async t=>{
   const {port,address,requests}=await harness(t,native);
   const route=await port.connect({endpoint:address,stream});assert.equal(requests.length,0);
   assert.equal(route.dialect,native?'ollama':'portable');assert.equal(route.context,32768);
   const inspected=[];port.beforeModel=(url,init)=>inspected.push([url,JSON.parse(init.body)]);
   const check=await port.check();
   for(const key of ['chat','tools','receipt'])assert.equal(check[key],'verified',JSON.stringify(check));
   assert.equal(check.stream,stream?'stream':'buffered');assert.equal(requests.length,3);
   if(native)assert.equal(requests.at(-1).messages.at(-1).tool_name,'aster_sample');
   const r=await benchmark({port,pairs:3,suite:'seats',seed:20385});
   assert.ok(r.rows.every(x=>x.pass&&x.checked),JSON.stringify(r.rows));
   assert.equal(inspected.length,requests.length);assert.ok(inspected.every(([url])=>url.endsWith(native?'/api/chat':'/v1/chat/completions')));
   assert.ok(requests.every(b=>!b.id_slot&&!b.reasoning_effort&&!b.chat_template_kwargs));
   if(native)assert.ok(requests.every(b=>b.options&&b.max_tokens===undefined));
 });
}
test('Qwen ability checks reach the transport through the production Defender boundary',async()=>{
 const {boundary}=require('../defender-boundary'),{SecretVault}=require('../secret-vault');
 const requests=[];
 const port=new ModelPort((url,wire)=>{
   const body=JSON.parse(wire.body);
   requests.push(body);
   const message=reply(body.messages);
   return Response.json({choices:[{message,finish_reason:message.tool_calls?'tool_calls':'stop'}]});
 });
 port.route={endpoint:'http://127.0.0.1:8081/v1',model:'Qwen4-local',dialect:'qwen4',pref:{stream:false}};
 port.beforeModel=boundary(new SecretVault()).beforeModel;
 const check=await port.check();
 for(const key of ['chat','tools','receipt'])assert.equal(check[key],'verified',JSON.stringify(check));
 assert.equal(requests.length,3);
 assert.ok(requests.every(x=>x.reasoning_effort==='none'));
 assert.throws(()=>port.beforeModel('',{body:JSON.stringify({messages:[
   {role:'user',content:'My one-time password is 384209.'}
 ]})}),{code:'PRIVATE_INPUT'});
});
test('chat success and an incorrect call stay distinct. Wrong fee fails all pairs even with genuine excerpts',async t=>{
 const {port,address,requests}=await harness(t,true,true);await port.connect({endpoint:address,dialect:'ollama'});
 const c=await port.check();assert.equal(c.chat,'verified');assert.equal(c.tools,'unclear');assert.equal(c.receipt,'unknown');
 assert.equal(requests.length,2);
 const report=await benchmark({port,pairs:1,suite:'seats',seed:142});
 assert.ok(report.rows.every(r=>r.checked&&r.reason==='answer'&&!r.pass),JSON.stringify(report.rows));
});
test('native adapter rejects remote images, orphan results, incomplete streams and unknown arguments',async()=>{
 assert.throws(()=>encode({messages:[{role:'user',content:[{type:'image_url',image_url:{url:'https://untrusted.example'}}]}]}),/embedded/);
 const image=encode({model:'one',messages:[{role:'user',content:[{type:'text',text:'look'},{type:'image_url',image_url:{url:'data:image/png;base64,aW1n'}}]}]});
 assert.deepEqual(image.messages[0].images,['aW1n']);
 assert.throws(()=>encode({messages:[{role:'tool',content:'result'}]}),/lost/);
 assert.throws(()=>encode({messages:[{tool_calls:[{function:{name:'bad',arguments:'[]'}}]}]}),/arguments/);
 await assert.rejects(readCompletion(await normalize(new Response('{"message":{"content":"hello"},"done":false}\n'),true)),/Incomplete/);
 await assert.rejects(discover({endpoint:'https://external.example',dialect:'ollama'}),/local/);
});
test('native chat only sends one synthetic request and a failed vault check prevents dispatch',async t=>{
 const {port,address,requests}=await harness(t,true);await port.connect({endpoint:address,dialect:'ollama',chatOnly:true});
 const c=await port.check();assert.equal(c.requests,1);assert.equal(c.tools,'off');
 port.beforeModel=()=>{throw Error('protected');};const d=await port.check();assert.equal(d.chat,'failed');assert.equal(requests.length,1);
});
test('check cancellation never changes the model or starts background retries',async t=>{
 const {port,address,requests}=await harness(t,true);const r=await port.connect(address);
 const ac=new AbortController();ac.abort();await assert.rejects(port.check(ac.signal),/cancelled/);
 assert.equal(port.route,r);assert.equal(requests.length,0);assert.equal(port.checking,false);
});

test('same six-run field check passes both transports with matching seed and progress',async t=>{
 for(const native of [false,true]){
  const {port,address}=await harness(t,native);await port.connect(address);
  const events=[];
  const r=await benchmark({port,pairs:1,suite:'field',onProgress:x=>events.push(x)});
  assert.equal(r.passed,6,JSON.stringify(r.rows));assert.equal(r.seed,748533);
  assert.deepEqual(events.map(x=>x.done),[0,1,2,3,4,5]);assert.ok(events.every(x=>x.total===6));
 }
});

test('Genesis full 100-check course uses the real Unit loop, isolated HTTP fixture and does not learn',async t=>{
 const {Station}=require('../genesis-control'),{Genesis}=require('../genesis-lab');
 const {port,address,requests}=await harness(t,false);
 await port.connect({endpoint:address,stream:true});
 const policy=()=>({learn:true,act:true}),lab=new Genesis({policy}),key=()=> 'fixture',events=[];
 const station=new Station({lab,key,policy,port,project:()=>null,busy:()=>false,focus:()=> 'math',event:(k,v)=>events.push([k,v])});
 await station.run('course',100);
 const snap=await station.snapshot(),report=snap.report;
 assert.equal(report.total,100);
 assert.equal(report.passed,100,JSON.stringify(report.rows.filter(r=>!r.pass).slice(0,5)));
 assert.equal(new Set(report.rows.map(r=>r.seed)).size,52);
 assert.equal(snap.study.stats.runs,0);assert.ok(!JSON.stringify(report).includes('lesson.html'));
 assert.deepEqual(report.arms.map(a=>a.n),[48,48]);assert.ok(requests.length>=264);
 assert.equal(events.at(-1)[0],'genesis-idle');
 await station.run('learn',1);const after=await station.snapshot();
 assert.equal(after.study.next.n,1);assert.equal(after.study.next.wins,0);
 assert.ok(requests.slice(-4).some(b=>b.messages.some(m=>m.role==='user'&&m.content.includes(after.study.next.cue))));
 assert.ok(!requests.slice(-4).some(b=>b.messages[0].content.includes(after.study.next.cue)));
});
test('real background scheduler runs all five isolated practice families over HTTP with a synthetic model',async t=>{
 const {Station}=require('../genesis-control'),{Genesis}=require('../genesis-lab');
 const {port,address,requests}=await harness(t,false);
 await port.connect({endpoint:address,stream:true});
 const policy=()=>({learn:true,act:false}),key=()=> 'self-study';let now=1797180541000;
 const clock=()=>now,lab=new Genesis({policy,clock});
 const s=new Station({lab,key,policy,port,project:()=>null,busy:()=>false,focus:()=> 'auto',event:()=>{}});
 const school=s.teach({clock,probe:async()=>({free:true,slots:1})});
 for(const topic of ['browser','build','source','math','seats']){
   await lab.notice(lab.start(key(),topic),{topic,why:'miss',failed:true});
   now+=181000;
   const r=await school.tick();assert.equal(r?.topic,topic,JSON.stringify(school.info()));
   assert.equal(r.base,1,topic);assert.equal(r.hint,1,topic);
   assert.equal(r.wins,0);assert.equal(r.stage,'exploring');
   assert.ok(requests.some(b=>b.messages.find(m=>m.role==='user'&&m.content.includes(r.cue))));
 }
 assert.equal(s.current,null);assert.equal(lab.snapshot(key()).stats.runs,0);
 assert.ok(requests.every(b=>!b.messages[0].content.includes('Optional strategy, subject')));
});

test('a new foreground task closes a stalled practice response over real HTTP and does not count the unfinished test',{timeout:8000},async t=>{
 const {Station}=require('../genesis-control'),{Genesis}=require('../genesis-lab');
 const {promise:entered,resolve:enter}=Promise.withResolvers();
 const {promise:closed,resolve:close}=Promise.withResolvers();
 const {port,address,requests}=await harness(t,false,false,res=>{
   res.once('close',close);res.writeHead(200,{'content-type':'text/event-stream'});
   res.write('data: ');enter();
 });
 await port.connect({endpoint:address,stream:true});
 const policy=()=>({learn:true,act:false}),key=()=> 'priority',lab=new Genesis({policy});
 const s=new Station({lab,key,policy,port,project:()=>null,busy:()=>false,focus:()=> 'math',event:()=>{}});
 const school=s.teach({idle:0,probe:async()=>({free:true,slots:1})});
 await lab.notice(lab.start(key(),'math'),{topic:'math',why:'miss',failed:true});
 const running=school.tick();await entered;
 assert.ok(s.current.auto);
 await s.yieldToTask();await running;await closed;
 assert.equal(s.current,null);assert.equal(requests.length,1);
 assert.equal(lab.snapshot(key()).experiments.length,0);
 assert.equal(school.info().spent,1);
});
