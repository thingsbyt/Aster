'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const http=require('node:http'),vm=require('node:vm');
const {ModelPort,discover}=require('../model-port');
const {DEFAULT_LOCAL_ENDPOINT}=require('../policy');

// Use real local listeners on OS-assigned ports. Never shadow a user's server.
async function fixture(t,host='127.0.0.1'){
 const f={ids:['small-1'],requests:[],status:200};
 const server=http.createServer((req,res)=>{
  f.requests.push([req.method,req.url]);
  res.setHeader('Content-Type','application/json');
  if(req.url==='/v1/models'){
   res.statusCode=f.status;
   return res.end(JSON.stringify({data:f.ids.map(id=>({id,context_length:32768}))}));
  }
  if(req.url==='/slots')return res.end('[{"n_ctx":16384}]');
  res.statusCode=404;res.end('{}');
 });
 await new Promise((resolve,reject)=>server.once('error',reject).listen({port:0,host,ipv6Only:true},resolve));
 t.after(()=>{server.closeAllConnections();server.close();});
 f.port=String(server.address().port);
 f.endpoint='http://'+(host==='::1'?'[::1]':host)+':'+f.port+'/v1';
 return f;
}
async function folder(t){
 const p=await fs.mkdtemp(path.join(os.tmpdir(),'aster-server-'));
 t.after(()=>fs.rm(p,{recursive:true,force:true}));
 return p;
}
test('custom port survives reboot and follows a replacement only after single-model discovery',async t=>{
 const f=await fixture(t),dir=await folder(t);
 const a=new ModelPort();await a.load(dir);
 const route=await a.connect(f.port);
 assert.equal(route.endpoint,f.endpoint);assert.equal(route.context,16384);
 assert.equal(route.model,f.ids[0]);
 f.ids=['other-local-model'];
 const b=new ModelPort();await b.load(dir);
 assert.equal((await b.connect(route.endpoint,undefined,true)).model,f.ids[0]);
 f.ids=['competing-one','competing-two'];
 await assert.rejects(b.connect(route.endpoint,undefined,true),/Saved model unavailable/);
 assert.equal(b.route.model,'other-local-model');
 assert.ok(f.requests.every(([verb,url])=>verb==='GET'&&['/v1/models','/v1/telemetry','/slots'].includes(url)));
});
test('explicit and older model selections stay pinned even when a server now offers one model',async t=>{
 const f=await fixture(t),dir=await folder(t);
 const a=new ModelPort();await a.load(dir);
 await a.connect({endpoint:f.port,id:f.ids[0],chatOnly:true,stream:false});
 const saved=await fs.readFile(a.file,'utf8');
 assert.ok(!JSON.parse(saved)[0].followSingle);
 f.ids=['another'];
 const b=new ModelPort();await b.load(dir);
 await assert.rejects(b.connect(f.endpoint,undefined,true),/Saved model unavailable/);
 assert.equal(b.route,null);
 assert.equal(await fs.readFile(a.file,'utf8'),saved);
 f.ids=['small-1'];
 const restored=await b.connect(f.endpoint);
 assert.equal(restored.pref.chatOnly,true);assert.equal(restored.pref.stream,false);
});
test('automatic model changes cannot overwrite a dormant conversation-only profile',async t=>{
 const f=await fixture(t),dir=await folder(t),port=new ModelPort();
 await port.load(dir);
 const pinned=await port.connect({endpoint:f.port,id:f.ids[0],chatOnly:true,stream:false,context:8192});
 f.ids=['automatic-replacement'];
 await port.connect({endpoint:f.port});
 const before=await fs.readFile(port.file,'utf8');
 const next=new ModelPort();await next.load(dir);
 f.ids=[pinned.model];
 await assert.rejects(next.connect(f.endpoint,undefined,true),/saved profile/);
 assert.equal(next.route,null);assert.equal(await fs.readFile(port.file,'utf8'),before);
 const restored=await next.connect(next.profiles.find(p=>p.id===pinned.model));
 assert.deepEqual(restored.pref,pinned.pref);
});
test('a bare port can find an IPv6-only listener without redirecting explicit IPv4 URLs',async t=>{
 let f;
 try{f=await fixture(t,'::1');}
 catch(e){
  if(['EAFNOSUPPORT','EADDRNOTAVAIL'].includes(e.code)){t.diagnostic('IPv6 loopback unavailable');return;}
  throw e;
 }
 // Refuse the simulated IPv4 side so a coincidentally occupied port never receives traffic.
 const request=(url,init)=>{
  if(new URL(url).hostname==='127.0.0.1')throw Object.assign(Error('Offline'),{code:'ECONNREFUSED'});
  assert.equal(new URL(url).origin,new URL(f.endpoint).origin);
  return fetch(url,init);
 };
 assert.equal((await discover(f.port,request)).endpoint,f.endpoint);
 const port=new ModelPort(request);
 assert.equal((await port.connect({endpoint:f.port})).endpoint,f.endpoint);
 const n=f.requests.length;
 await assert.rejects(port.connect('http://127.0.0.1:'+f.port+'/v1'),/No model list/);
 assert.equal(f.requests.length,n);
});
test('automatic first launch tries only loopback 8081, never follows HTTP errors, redirects or remote URLs',async()=>{
 const calls=[];
 const p=new ModelPort(async(url,init)=>{
  assert.equal(init.redirect,'error');assert.equal(init.body,undefined);
  calls.push(url);
  if(url.startsWith(DEFAULT_LOCAL_ENDPOINT))throw TypeError('Offline',{cause:{code:'ECONNREFUSED'}});
  if(url.endsWith('/models'))return Response.json({data:[{id:'example'}]});
  return new Response(null,{status:404});
 });
 assert.equal(DEFAULT_LOCAL_ENDPOINT,'http://127.0.0.1:8081/v1');
 assert.equal((await p.connect(DEFAULT_LOCAL_ENDPOINT,undefined,true)).endpoint,'http://[::1]:8081/v1');
 assert.deepEqual(calls.slice(0,2),[DEFAULT_LOCAL_ENDPOINT+'/models','http://[::1]:8081/v1/models']);
 const stopped=[];
 const failing=new ModelPort(async(url,init)=>{
  stopped.push(url);assert.equal(init.redirect,'error');return new Response(null,{status:503});
 });
 await assert.rejects(failing.connect('8081'),/503/);
 await assert.rejects(failing.connect('http://example.invalid:8081/v1'),/local/);
 assert.deepEqual(stopped,[DEFAULT_LOCAL_ENDPOINT+'/models']);
});
test('startup retries after warmup and never attempts a draft port or overwrites a live edit',async t=>{
 const f=await fixture(t),port=new ModelPort();
 const code=await fs.readFile(path.resolve(__dirname,'..','renderer.js'),'utf8');
 const nodes={},$=id=>nodes[id]??={value:'',classList:{add(){},remove(){}}};
 $('endpoint').value=f.port;
 let retry;
 const ui={$,taskRunning:false,previousMetrics:null,refreshModelMetrics(){},
  document:{querySelectorAll:()=>[]},CustomEvent:class{},window:{
   dispatchEvent(){},fieldwork:{connect:(address,auto)=>port.connect(address,undefined,auto)}},
  setTimeout(fn,ms){assert.equal(ms,15000);return retry=fn;},clearTimeout(){retry=null;}};
 vm.runInNewContext(code.slice(code.indexOf('let connectionRetry='),code.indexOf("$('connect').onclick=")),ui);
 f.status=503;
 await ui.connectModel(true);
 assert.match($('connection-label').textContent,/Waiting/);assert.equal($('settings').hidden,false);
 $('settings').hidden=true;
 await retry();assert.equal($('settings').hidden,true);
 $('endpoint').value='80';await retry();
 assert.equal(f.requests.length,2);
 $('endpoint').value=f.port;
 await ui.connectModel(true);f.status=200;
 const result=retry();
 $('endpoint').value='9001';
 await result;
 assert.equal(port.route.model,f.ids[0]);assert.equal(retry,null);
 assert.equal($('endpoint').value,'9001');assert.equal($('settings').hidden,false);
});
