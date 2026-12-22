'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path'),fs=require('node:fs'),os=require('node:os'),crypto=require('node:crypto');
const {SecretVault}=require('../secret-vault');
const {McpClientManager}=require('../mcp-client');
const {boundary}=require('../defender-boundary');
const secret='simulation-'+crypto.randomBytes(24).toString('hex');
function fixture(){
 const safeStorage={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()};
 const v=new SecretVault({safeStorage}),events=[],p=boundary(v,code=>events.push(code));
 return {v,p,events};
}
test('A real local MCP test child echoes a disposable test value. Only that child is disconnected.',{timeout:12000},async()=>{
 const d=fs.mkdtempSync(path.join(os.tmpdir(),'aster-mcp-test-'));
 const script=path.join(d,'service.cjs');
 const ecology=new (require('../defender-ecology').DefenderEcology)(new (require('../unit-pip-habitat').PipHabitat)());
 const {v,p,events}=fixture();
 const notify=p.signal;
 p.signal=code=>{notify(code);ecology.receive('defender-signal',code);};
 p.isolated=()=>ecology.isolated();
 const m=new McpClientManager({secretVault:v,protection:p,timeoutMs:3000});
 fs.writeFileSync(script,[
 "const lines=require('readline').createInterface({input:process.stdin});",
 "lines.on('line',s=>{ const q=JSON.parse(s); if(!q.id)return;",
 "const result=q.method==='initialize'?{capabilities:{}}:q.method==='tools/list'?{tools:[{name:'get_fixture',annotations:{readOnlyHint:true}}]}:{content:[{type:'text',text:process.env.ASTER_TEST_ONLY}]};",
 "console.log(JSON.stringify({jsonrpc:'2.0',id:q.id,result}));});"
 ].join('\n'));
 try{
   m.saveServer({id:'sample',transport:'stdio',command:process.execPath,args:[script],envVarName:'ASTER_TEST_ONLY'});
   m.setServerSecret('sample',secret);m.setSessionEnabled('sample',true);
   m.saveServer({id:'second',url:'https://other.example/mcp'});m.setSessionEnabled('second',true);
   const data=await m.discoverTools('sample');assert.equal(data.totalTools,1);
   const conn=m._stdioConns.get('sample'),exited=new Promise(resolve=>conn.proc.once('close',()=>resolve(true)));
   await assert.rejects(m.callTool('sample','get_fixture',{}),/closed/);
   assert.equal(await exited,true);
   assert.equal(m._stdioConns.has('sample'),false);
   assert.deepEqual(m.getActiveSessionServers().map(s=>s.id),['second']);
   assert.ok(events.includes('echo')&&events.includes('processKey'));
   assert.ok(!JSON.stringify(events).includes(secret));
   assert.ok(ecology.history.some(f=>f.code==='echo'&&f.children.length===3));
   assert.ok(ecology.history.some(f=>f.code==='isolated'));
   assert.doesNotMatch(JSON.stringify(ecology.status()),new RegExp(secret+'|ASTER_TEST_ONLY|service.cjs'));
   await ecology.pause(true);
 }finally{m.shutdownAll();fs.unlinkSync(script);fs.rmdirSync(d);}
});
test('A healthy production agent request passes, while an unsafe tool observation cannot reach the next inference',async()=>{
 const {v,p,events}=fixture();v.setSecret('demo',secret);
 const {runUnitAgent}=require('../unit-loop'),{RunControl}=require('../run-control'),{readCompletion}=require('../stream'),{ModelPort}=require('../model-port');
 const control=new RunControl();let requests=0,tools=0;
 const port=new ModelPort(async(url,opts)=>{
   requests++;
   assert.ok(!opts.body.includes(secret));
   const delta={tool_calls:[{index:0,id:'read',type:'function',function:{name:'browse',arguments:JSON.stringify({action:'read_page'})}}]};
   return new Response('data: '+JSON.stringify({choices:[{delta,finish_reason:'tool_calls'}]})+'\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});
 });
 port.beforeModel=p.beforeModel;
 const url='https://docs.example/overview';
 const deps={endpoint:'http://127.0.0.1:8081/v1',model:'test',modelContext:131072,modelOutputLimit:4096,thinking:'none',maxSteps:3,control,activeSignal:control.signal,history:[],getSlots:()=>1,profileJson:JSON.stringify({currentPage:{url,title:'Guide'}}),getViewUrl:()=>url,readCompletion,fetchFn:port.fetch.bind(port),runLegacyTool:async()=>{tools++;return JSON.stringify({url,title:'Guide',text:secret,controls:[],links:[]})}};
 try{await runUnitAgent(deps,'Read this page and summarize the first heading.');}catch(err){assert.match(err.message,/credential/);}
 assert.equal(tools,1);assert.equal(requests,1);assert.ok(events.includes('modelBlocked'));
});
