'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {SecretVault}=require('../secret-vault');
const {boundary}=require('../defender-boundary');
const {ModelPort,adapt}=require('../model-port');
const {selectKernelTools}=require('../unit-kernel-tools');
const {throttleKernelTools}=require('../unit-loop');
const desktop=require('../aster-tools');
const {GROUPS}=require('../credential-context');
const {modelJson}=require('../model-json');
const model='Qwen4',endpoint='http://127.0.0.1:8081/v1',target=endpoint+'/chat/completions';
const handbook=desktop.fieldGuide(false,require('../coding-sandbox').formatPythonCapabilities());
const request=tools=>({model,messages:[{role:'system',content:handbook},{role:'user',content:'Inspect the current result.'}],tools,tool_choice:'auto',stream:true});
function fixture(strict=false){
 const vault=new SecretVault(),events=[];
 const guard=boundary(vault,c=>events.push(c));
 if(strict)for(const k of GROUPS){
  const g=vault.contextGuard;
  assert.ok(g.vote(g.ticket(k),true).active);
 }
 return {vault,guard,events};
}
function legacy(){
 const src=fs.readFileSync(require.resolve('../main'),'utf8').replace(/\r\n/g,'\n');
 const start=src.indexOf('const tools = ['),end=src.indexOf('\n];',start);
 assert.ok(start>0&&end>start);
 return Function('quantities',src.slice(start,end+3)+'\nreturn tools;')(require('../quantity-worksheet'));
}
function catalog(state={}){
 return [...selectKernelTools(state),...desktop.tools];
}
const flags=[{}, {previewOpen:true}, {previewRecoverable:true}, {includeVerifyPreview:true}];
for(const strict of [false,true]){
 test('raw tool catalogs clear outgoing inspection without any filtering / '+(strict?'all caution groups':'default'),()=>{
  const {guard,events}=fixture(strict);
  const menus=[legacy()];
  for(const state of flags)for(const hasHostFolders of [false,true])for(const includeDelegate of [false,true])
   for(const mcp of [false,true])for(const useDesktop of [false,true]){
    const tools=selectKernelTools({...state,hasHostFolders,includeDelegate,activeMcpServers:mcp?[{id:'sample',readOnly:true}]:[]});
    if(useDesktop)tools.push(...desktop.tools);
    menus.push(tools);
   }
  menus.push(throttleKernelTools(catalog({previewOpen:true})),require('../genesis-speed').lean(catalog()));
  for(const tools of menus){
   const body=modelJson(request(tools)),wire={body};
   guard.check(body,'probe');
   guard.beforeModel(target,wire);
   assert.equal(wire.body,body);
  }
  assert.equal(events.length,menus.length);
  assert.ok(events.every(x=>x==='modelChecked'));
 });
}
test('a future contextual collision drops only affected help and dispatches one fully rechecked request across transports',async()=>{
 for(const dialect of ['qwen4','portable','passthrough','ollama']){
  const {guard,events}=fixture(),delivered=[];
  const port=new ModelPort(async(url,init)=>{delivered.push(init.body);return new Response('',{status:400});});
  port.beforeModel=guard.beforeModel;
  port.route={endpoint,model,dialect,pref:{stream:true,chatOnly:false}};
  const tools=structuredClone(catalog({previewOpen:true}));
  const preview=tools.find(x=>x.function.name==='verify_preview').function;
  const original=structuredClone(tools);
  preview.parameters.properties.key.description='Key for test_key/key.';
  const optional=tools.find(x=>x.function.name==='sandbox').function;
  optional.description='Recovery days: 2';
  const raw=request(tools),input={body:modelJson(raw)};
  assert.throws(()=>guard.check(input.body,'probe'),{code:'PRIVATE_INPUT'});
  await port.fetch(target,input);
  assert.equal(delivered.length,1);
  const expected=adapt(request(original),port.route);
  const expectedTools=expected.tools;
  delete expectedTools.find(x=>x.function.name==='verify_preview').function.parameters.properties.key.description;
  delete expectedTools.find(x=>x.function.name==='sandbox').function.description;
  const out=JSON.parse(delivered[0]);
  assert.deepEqual(out.tools,expectedTools);
  assert.deepEqual(out.messages,raw.messages);
  assert.deepEqual(events,['toolHelpWithheld','modelChecked']);
  assert.equal(input.body,modelJson(raw));
  guard.check(delivered[0],'probe');
 }
});
test('a contextual hit in user text, arguments, enums or tool results is never excused by a metadata collision',async()=>{
 const {guard,events}=fixture();
 let count=0;
 const port=new ModelPort(async()=>{count++;return new Response('unexpected');});
 port.beforeModel=guard.beforeModel;
 for(const inject of [
  w=>w.messages.push({role:'user',content:'my password is TEST_CANARY_123'}),
  w=>w.messages.push({role:'tool',content:'Recovery days: 2'}),
  w=>w.messages.push({role:'assistant',tool_calls:[{function:{name:'draft',arguments:JSON.stringify({description:'Key for test_key/key.'})}}]}),
  w=>w.tools[0].function.parameters.properties.action.enum.push('Key for test_key/key.'),
  w=>w.tools[0].function.parameters.properties.action.description='password=TEST_CANARY_123',
  w=>w.tools[0].function.name='Key for test_key/key.',
  w=>w.tools[0].function.parameters.properties.description={type:'string',default:'Key for test_key/key.'}
 ]){
  const w=request(structuredClone(catalog()));
  w.tools[0].function.description='Key for test_key/key.';
  inject(w);
  const body=modelJson(w),init={body};
  await assert.rejects(port.fetch(target,init),{code:'PRIVATE_INPUT'});
  assert.equal(init.body,body);
 }
 assert.equal(count,0);
 assert.equal(events.length,7);
 assert.ok(events.every(x=>x==='modelBlocked'));
});
test('fixed signatures, locked state, and ambiguous noncanonical bodies cannot be rewritten',()=>{
 const {guard,vault}=fixture(),w=request(structuredClone(catalog()));
 w.tools[1].function.description='Key for test_key/key.';
 const body=modelJson(w);
 for(const text of [' '+body,body.replace('Key for test_key/key.','api_key=SK_PRIVATE_TEST_321')]){
  const init={body:text};
  assert.throws(()=>guard.beforeModel(target,init),{code:'PRIVATE_INPUT'});
  assert.equal(init.body,text);
 }
 vault.locked=true;
 assert.throws(()=>guard.beforeModel(target,{body}),/could not check/);
});

test('registered vault contents cannot be treated as incidental help text',()=>{
 const safeStorage={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()};
 const vault=new SecretVault({safeStorage}),signals=[],guard=boundary(vault,x=>signals.push(x));
 const canary=require('node:crypto').randomBytes(22).toString('hex');
 vault.setSecret('trial',canary);
 const w=request(structuredClone(catalog({previewRecoverable:true})));
 w.tools[0].function.description='Key for test_key/key. '+canary;
 const body=modelJson(w),init={body};
 assert.throws(()=>guard.beforeModel(target,init),{code:'PRIVATE_INPUT'});
 assert.equal(init.body,body);
 assert.deepEqual(signals,['modelBlocked']);
});
