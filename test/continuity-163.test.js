'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {SecretVault}=require('../secret-vault'),{boundary}=require('../defender-boundary');
const {fullTranscript}=require('../run-copy');
const {recovery,screen}=require('../generated-privacy');
const {assertPublicSurface}=require('../private-surface');
const {RecentParallelSources}=require('../source-excerpt');
const {mapKernelCall}=require('../unit-kernel-tools');
function setup(){
 const v=new SecretVault(),p=boundary(v);
 return {v,p};
}
test('full run keeps independent public entries without treating a revision as a credential',()=>{
 const {v}=setup(),items=[{label:'Aster',text:'Unrelated public material.'},
  {label:'Activity',text:'Revision 3'},{label:'Status',text:'The key'},
  {label:'Aster',text:'Document complete.'}];
 assert.equal(v.contextGuard.checkTree('Activity: Revision 3\n\nStatus: The key').blocked,false);
 const r=fullTranscript({chat:{id:'test'},items},v);
 assert.equal(r.redactions,0);assert.match(r.text,/Revision 3/);assert.match(r.text,/The key/);
 assert.match(r.text,/Unrelated public material/);assert.match(r.text,/Document complete/);
 assert.ok(!v.inspect(r.text,true)&&!v.contextGuard.checkTree(r.text).blocked);
});
test('cross-entry credential, split introduction and accidental tool values stay out of the clipboard',()=>{
 const {v}=setup();
 const items=[{label:'You',text:'My password is'},{label:'Activity',text:'A revision was saved.'},
  {label:'You',text:'ZZCanaryRun'}, {label:'Activity',text:'4796'}, {label:'Status',text:'We need verification'},
  {label:'Draft',text:'api_key=PrivateExampleCanary'},{label:'Aster',text:'Public result preserved.'}];
 const r=fullTranscript({chat:{id:'c'},items},v);
 assert.doesNotMatch(r.text,/4796|ZZCanary|PrivateExampleCanary/);
 assert.match(r.text,/Public result preserved/);
 assert.ok(!v.contextGuard.checkTree(r.text).blocked);
});
test('isolated output still admits unrelated actions without treating an inspection error as a match',()=>{
 const {p}=setup(),call=(n,args)=>({id:n,type:'function',function:{name:'draft',arguments:JSON.stringify(args)}});
 const msg={role:'assistant',content:'',tool_calls:[call('a',{action:'edit',changes:[{replace:'password=Hidden1234'}]}),call('b',{action:'list'})]};
 const r=screen(msg,'tool_calls',p.check);
 assert.ok(r.notice&&!r.retry);
 assert.deepEqual(msg.tool_calls.map(c=>c.id),['b']);assert.doesNotMatch(JSON.stringify([r,msg]),/Hidden1234/);
 assert.throws(()=>screen(msg,'tool_calls',()=>{throw Error('vault unavailable');}),/vault unavailable/);
 const again=recovery(p.check,()=>{});
 const fail=()=>again({role:'assistant',content:'my password is BadExample123'},'stop');
 assert.ok(fail().retry&&fail().retry);
 assert.throws(fail,{code:'PRIVATE_OUTPUT'});
 assert.throws(()=>p.check('my password is BadExample123','input'),{code:'PRIVATE_INPUT'});
});
test('an uncertain page is distinct from a confirmed protected form and neither exposes data',async()=>{
 const frame={};frame.framesInSubtree=[frame];
 const wc={getURL:()=>'https://example.org/paper',mainFrame:frame,isDestroyed:()=>false};
 for(const [value,reason] of [[true,'protected'],[undefined,'unknown'],[null,'unknown']]){
  await assert.rejects(assertPublicSurface({...wc,executeJavaScriptInIsolatedWorld:async()=>value}),e=>
   e.reason===reason&&!/sign in|sign-in/i.test(e.message));
 }
 await assert.rejects(assertPublicSurface({...wc,executeJavaScriptInIsolatedWorld:async()=>{frame.framesInSubtree.push({});return false;}}),{reason:'changed'});
});
test('snapshot reader uses exact public results, permissions, chat and offsets even when there is no active tab',async()=>{
 const {p}=setup(),recentParallelSources=new RecentParallelSources();
 const url='https://example.org/Article',target='later section';
 const article={url,title:'A source',text:'x'.repeat(3500)+target,chatId:'a',parallel:true};
 recentParallelSources.record(article);
 const gate={inScope:()=>true,authDenied:()=>false,allowed:()=>true};
 const src=fs.readFileSync(require.resolve('../main.js'),'utf8');
 const fragment=src.slice(src.indexOf('async function runTool('),src.indexOf('async function compactMessages('));
 const env={mcpManager:{protection:p},guardInput:p.check,activeChatId:'a',control:null,view:null,normalView:null,
   publicUrl:u=>u,siteGate:gate,recentParallelSources,controlNotice:{execute:(n,a,u,run)=>run()}};
 const run=Function(...Object.keys(env),fragment+'\nreturn runTool;')(...Object.values(env));
 const mapped=mapKernelCall('browse',{action:'read_article',url,offset:3500});
 assert.deepEqual(mapped.toolArgs,{url,offset:3500});
 const page=JSON.parse(await run('read_article',mapped.toolArgs));
 assert.equal(page.text,target);assert.equal(page.nextOffset,null);
 await assert.rejects(run('read_article',{}),/No public article/);
 for(const other of [url.toLowerCase(),url+'/extra']){
  assert.equal(JSON.parse(await run('read_article',{url:other})).readable,false);
 }
 assert.equal(recentParallelSources.parallelArticle({url},'b',gate).readable,false);
 assert.throws(()=>recentParallelSources.parallelArticle({url},'a',{...gate,authDenied:()=>true}));
 assert.throws(()=>recentParallelSources.parallelArticle({url},'a',{...gate,inScope:()=>false}));
 assert.throws(()=>recentParallelSources.parallelArticle({url,offset:-3},'a',gate));
 recentParallelSources.record({...article,parallel:false});
 assert.equal(JSON.parse(await run('read_article',{url})).readable,false);
 gate.allowed=()=>false;
 await assert.rejects(run('read_article',{url}),/permissions/);
 const batch=mapKernelCall('browse',{action:'read_sources_together',urls:[url],offset:4});
 assert.deepEqual(batch.toolArgs,{urls:[url],offset:4});
});
