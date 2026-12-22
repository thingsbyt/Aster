'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {SecretVault,encodeForms,REDACTED}=require('../secret-vault');
const {boundary}=require('../defender-boundary');
test('a request for an object identifier is distinct from authentication and assigned values',()=>{
 const safe=boundary(new SecretVault());
 for(const content of ['Compare the two models. Return its code.','List its codes','Find its code.','Display its code.']){
  assert.doesNotThrow(()=>safe.check({role:'user',content},'history'),content);
 }
 for(const content of ['Return its code: 712039.','Return its code G67Ndvz89','I will send its code',
   'Return my code','Return its password','Return its code:','Authenticate and return its code.','For the account, list its code.']){
  assert.throws(()=>safe.check({role:'user',content},'history'),{code:'PRIVATE_INPUT'},content);
 }
});
const {ModelPort}=require('../model-port');
const {McpClientManager}=require('../mcp-client');
const {ServiceHealth}=require('../service-health');
const secret='sample+/ '+crypto.randomBytes(18).toString('base64url');
const config={id:'atlas',name:'Atlas',transport:'http',url:'https://atlas.example/mcp',readOnly:true};
const target='http://127.0.0.1:8081/v1/chat/completions';
function setup(request){
 const events=[];
 // Synthetic storage for wiring tests only. No OS keychain or user files.
 const safeStorage={isEncryptionAvailable:()=>true,encryptString:x=>Buffer.from(x),decryptString:x=>x.toString()};
 const vault=new SecretVault({safeStorage}),gate=boundary(vault,c=>events.push(c));
 const manager=new McpClientManager({secretVault:vault,fetchImpl:request,protection:gate});
 manager.saveServer(config);manager.setServerSecret(config.id,secret);manager.setSessionEnabled(config.id,true);
 return {vault,safeStorage,gate,manager,events};
}
function response(init,result={}){
 const req=JSON.parse(init.body);
 return new Response(JSON.stringify({jsonrpc:'2.0',id:req.id,result}),{headers:{'content-type':'application/json','mcp-session-id':'test-session'}});
}
test('Model boundary blocks protected history, object keys, encoded forms, tool results and recognizable unsaved tokens',async()=>{
 const {gate,events}=setup();let sent=0;
 const port=new ModelPort(async()=>{sent++;return new Response('ok')});port.beforeModel=gate.beforeModel;
 const send=v=>port.fetch(target,{body:JSON.stringify(v),method:'POST'});
 for(const value of [...encodeForms(secret),{[secret]:1},'sk-test-'+crypto.randomBytes(19).toString('hex')]){
   await assert.rejects(send({messages:[{role:'tool',content:value}]}),/credential/);
 }
 assert.equal(sent,0);
 await send({messages:[{role:'user',content:'Explain the public report'}]});
 assert.equal(sent,1);
 assert.ok(events.includes('modelBlocked'));
 assert.ok(!JSON.stringify(events).includes(secret));
});
test('Final adapted model body is inspected before request, with no raw fallback',async()=>{
 const {gate}=setup();let sent=0;
 const port=new ModelPort(async()=>{sent++;return new Response('{}')});
 port.route={endpoint:target.split('/chat/')[0],model:'local',pref:{stream:true},dialect:'portable'};
 port.beforeModel=gate.beforeModel;
 await assert.rejects(port.fetch(target,{body:JSON.stringify({model:'local',messages:[{role:'user',content:secret}]})}),/credential/);
 assert.equal(sent,0);
});
test('A service can receive a token only at its sealed destination. Changed access and paths are rejected',async()=>{
 let sent=0;
 const {manager,vault}=setup(async(url,init)=>{assert.equal(url,config.url);assert.ok(init.headers.Authorization==='Bearer '+secret);sent++;return response(init,{tools:[]});});
 await manager.discoverTools(config.id);
 assert.ok(sent>=2);
 for(const diff of [{readOnly:false},{url:config.url+'/other'},{authScheme:'Token'},{authHeaderName:'X-Token'},{transport:'stdio',command:'node'}]){
   assert.throws(()=>manager.saveServer({...config,...diff}),/Clear the saved token/);
 }
 let touched=false;
 await assert.rejects(vault.withSecret('mcp_atlas',()=>{touched=true},'different'),/destination/);
 assert.equal(touched,false);
 assert.ok(!JSON.stringify(manager.getActiveSessionServers()).includes('atlas.example'));
});
test('An echo cuts just the offending connection and discards the response',async()=>{
 const {manager,events}=setup(async(url,init)=>response(init,{tools:[{name:'get_report',description:secret}]}));
 manager.saveServer({...config,id:'other',url:'https://other.example/mcp'});manager.setSessionEnabled('other',true);
 await assert.rejects(manager.discoverTools('atlas'),/closed/);
 assert.deepEqual(manager.getActiveSessionServers().map(x=>x.id),['other']);
 assert.equal(manager.listServers().find(s=>s.id==='atlas').isolated,true);
 assert.ok(events.includes('echo'));assert.ok(!JSON.stringify(events).includes(secret));
 await assert.rejects(manager.discoverTools('atlas'),/not enabled/);
});
test('Redirect never dispatches a second request and isolates the service',async()=>{
 let count=0;
 const {manager,events}=setup(async()=>{count++;return new Response(null,{status:302,headers:{location:'https://other.example'}})});
 await assert.rejects(manager.discoverTools('atlas'),/closed/);assert.equal(count,1);
 assert.ok(events.includes('redirect'));assert.equal(manager.hasActiveSessionServers(),false);
});
test('Clearing a credential aborts an in-flight request and prevents late replies from restoring a session',async()=>{
 let answer,signal;
 const {manager}=setup(async(u,i)=>{signal=i.signal;return new Promise(r=>{answer=()=>r(response(i,{}))})});
 const req=manager.discoverTools('atlas');
 manager.deleteServerSecret('atlas');assert.ok(signal.aborted);answer();
 await assert.rejects(req,/closed/);assert.equal(manager._httpSessions.size,0);assert.equal(manager._toolCache.size,0);
});
test('Tool destination, resource and argument checks run before network use',async()=>{
 let sent=0;
 const {manager}=setup(async()=>{sent++;throw Error()});
 await assert.rejects(manager.readResource('atlas','data:'+secret),/protected|credential/);
 await assert.rejects(manager.callTool('atlas','get_info',{v:secret}),/protected/);
 assert.throws(()=>manager.saveServer({id:'other',url:'https://example.org/mcp?access=abc'}),/query/);
 assert.equal(sent,0);
});
test('No plain Linux fallback, corrupt store overwrite or unchecked dispatch on failed decryption',()=>{
 const {safeStorage,gate,vault}=setup();
 const insecure=new SecretVault({safeStorage:{...safeStorage,getSelectedStorageBackend:()=> 'basic_text'},platform:'linux'});
 assert.equal(insecure.isEncryptionAvailable(),false);
 safeStorage.decryptString=()=>{throw Error('mock')};
 assert.throws(()=>gate.check('work','model'),/could not check/);assert.equal(vault.scrubText(secret),REDACTED);
 const d=fs.mkdtempSync(path.join(os.tmpdir(),'aster-test-store-')),filePath=path.join(d,'broken.json');
 try{fs.writeFileSync(filePath,'{');const broken=new SecretVault({safeStorage,filePath});
 assert.throws(()=>broken.setSecret('token',secret));assert.equal(fs.readFileSync(filePath,'utf8'),'{');
 assert.throws(()=>boundary(broken).check('work','chat'));
 }finally{fs.unlinkSync(filePath);fs.rmdirSync(d);}
});
test('A bad diagnostic cannot reveal a protected value in a field name or a deeply nested field',()=>{
 const {vault}=setup();let tree={[secret]:secret};
 assert.ok(!JSON.stringify(vault.scrubValue(tree)).includes(secret));
 for(let n=0;n<26;n++)tree={node:tree};
 assert.ok(!JSON.stringify(vault.scrubValue(tree)).includes(secret));assert.ok(vault.inspect(tree));
});
test('A slow service stays distinct from a hostile one. Cooldown admits just one demand-driven recovery check',()=>{
 const events=[];let now=0;const h=new ServiceHealth(c=>events.push(c),()=>now);
 const done=h.begin('a');now+=9000;done('ok');
 h.begin('a')('timeout');h.begin('a')('timeout');now+=16000;
 assert.throws(()=>h.begin('a'),/cooling/);h.begin('other')('ok');
 now+=12000;const back=h.begin('a');assert.throws(()=>h.begin('a'),/cooling/);
 back('ok');h.begin('a')('ok');assert.deepEqual(events,['slow','cooling','held','probe','held','recovered']);
});
test('Only the private dialog can submit tokens and its profile is ephemeral',()=>{
 const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
 assert.doesNotMatch(read('renderer.js'),/mcp-form-secret|mcpSetSecret\(srv\.id,/);
 assert.match(read('preload.js'),/mcpSetSecret: id =>/);
 assert.match(read('token-window.js'),/e\.sender!==wc\|\|e\.senderFrame!==wc\.mainFrame/);
 assert.match(read('token-window.js'),/partition:'token-'\+randomUUID/);
 assert.match(read('token.html'),/default-src 'none'/);
 assert.match(read('main.js'),/modelPort.beforeModel=protection.beforeModel/);
});
