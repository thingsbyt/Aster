'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {assertPublicSurface}=require('../private-surface');
const {openSearchHome}=require('../search-navigation');
const home='https://duckduckgo.com/';
const store='https://www.lowes.com/';
const dom={merchantDOM:true};

function fixture(){
 const wc=new EventEmitter();
 const top={url:store};
 top.framesInSubtree=[top];
 const state={wc,top,url:store,probes:0,childProbes:0,loading:false,destroyed:false};
 const frame=(url='https://static.example.org/ad',value=false)=>({
  url,parent:top,executeJavaScript:async()=>{state.childProbes++;return value;}
 });
 state.frame=frame;
 Object.assign(wc,{mainFrame:top,getURL:()=>state.url,isDestroyed:()=>state.destroyed,
  isLoadingMainFrame:()=>state.loading,
  executeJavaScriptInIsolatedWorld:async id=>{assert.equal(id,988);state.probes++;return state.inspect(state);}
 });
 return state;
}
test('a late subframe only restarts the full privacy check for isolated merchant DOM',async()=>{
 for(const options of [dom,{}]){
  const s=fixture();
  s.inspect=({top,probes,wc})=>{
   if(probes===1){
    wc.emit('did-start-navigation',{isMainFrame:false});
    top.framesInSubtree.push(s.frame());
   }
   return false;
  };
  const p=assertPublicSurface(s.wc,options);
  if(options.merchantDOM){
   assert.deepEqual(await p,{embeddedWallet:false});
   assert.equal(s.probes,2);assert.equal(s.childProbes,1);
  }else{
   await assert.rejects(p,{reason:'changed'});assert.equal(s.probes,1);
  }
  assert.deepEqual(s.wc.eventNames(),[]);
 }
});
test('frame churn cannot mask a protected or inconclusive result or expose a newly inserted wallet',async()=>{
 for(const value of [true,undefined,null,'no',false]){
  const s=fixture();
  s.inspect=({top})=>{
   top.framesInSubtree.push(s.frame('https://static.example.org/',true));
   return value;
  };
  await assert.rejects(assertPublicSurface(s.wc,dom),{reason:typeof value==='boolean'?'protected':'unknown'});
  assert.equal(s.probes,value===false?2:1);
  assert.deepEqual(s.wc.eventNames(),[]);
 }
 const s=fixture();
 s.inspect=({probes,top})=>{
  if(probes===1)top.framesInSubtree.push(s.frame('https://applepay.cdn-apple.com/entry',true));
  return false;
 };
 assert.equal((await assertPublicSurface(s.wc,dom)).embeddedWallet,true);
 assert.equal(s.childProbes,0);
 await assert.rejects(assertPublicSurface(s.wc),{reason:'protected',paymentFrame:true});
});
test('a new document at the same URL invalidates all pending probes, including during backoff',async()=>{
 for(const f of [
  s=>s.url+='cart',
  s=>s.top.url+='checkout',
  s=>s.wc.mainFrame={...s.top},
  s=>s.loading=true,
  s=>s.destroyed=true,
  s=>s.wc.emit('did-start-navigation',{},store,false,true),
  s=>s.wc.emit('did-start-navigation',{},{isMainFrame:true}),
  s=>s.wc.emit('did-navigate',{},store,200),
  s=>s.wc.emit('render-process-gone'),
  s=>setImmediate(()=>s.wc.emit('did-navigate',{},store,200))
 ]){
  const s=fixture();
  s.inspect=()=>{s.top.framesInSubtree.push(s.frame());f(s);return false;};
  await assert.rejects(assertPublicSurface(s.wc,dom),{reason:'changed'});
  assert.equal(s.probes,1);
  assert.deepEqual(s.wc.eventNames(),[]);
 }
});
test('persistent churn is bounded, and an uncertain or timed out guard cannot be retried',async t=>{
 const s=fixture();
 s.inspect=()=>{s.top.framesInSubtree.push(s.frame());return false;};
 await assert.rejects(assertPublicSurface(s.wc,dom),{reason:'changed'});
 assert.equal(s.probes,3);
 assert.deepEqual(s.wc.eventNames(),[]);
 const hung=fixture();
 hung.inspect=()=>new Promise(()=>{});
 t.mock.timers.enable({apis:['setTimeout']});
 const blocked=assert.rejects(assertPublicSurface(hung.wc,dom),{reason:'timeout'});
 t.mock.timers.tick(2200);await blocked;
 assert.equal(hung.probes,1);assert.deepEqual(hung.wc.eventNames(),[]);
});

function search(run){
 const s=fixture();
 const abort=new AbortController();
 const gate={allowed:()=>true,inScope:()=>true,authDenied:()=>false,denied:new Set()};
 const opts={signal:abort.signal,current:w=>w===s.wc&&!s.switched,getTarget:()=>s.wc,gate,
  load:async url=>{s.loads++;assert.equal(url,home);return run(s);}
 };
 Object.assign(s,{opts,abort,gate,loads:0,
  commit:(url=home,code=200)=>{s.url=url;s.wc.emit('did-navigate',{},url,code);},
  fail:()=>{throw Error(" (-3) loading '"+store+"'");}
 });
 return s;
}
test('a late aborted previous page cannot cancel a newly committed approved search home',async()=>{
 for(const run of [
  s=>{s.commit();},
  s=>{s.commit();s.fail();},
  s=>{setImmediate(()=>s.commit());s.fail();},
  s=>{s.url=home;s.wc.emit('did-navigate',{},{url:home,httpResponseCode:200});throw Object.assign(Error('aborted'),{errno:-3});}
 ]){
  const s=search(run);
  await openSearchHome(s.opts);
  assert.equal(s.loads,1);assert.deepEqual(s.wc.eventNames(),[]);
 }
});
test('no stale home, switched tab, redirect, denial, aborted request or unrelated error can be counted as recovery',async()=>{
 for(const run of [
  s=>{s.commit('https://duckduckgo.com.evil.example/');},
  s=>{s.commit();throw Error('offline');},
  s=>{s.commit();s.gate.inScope=()=>false;s.fail();},
  s=>{s.commit();s.gate.allowed=()=>false;s.fail();},
  s=>{s.commit();s.gate.denied.add('duckduckgo.com');s.fail();},
  s=>{s.commit();s.abort.abort();s.fail();},
  s=>{s.commit();s.switched=true;s.fail();},
  s=>{s.commit();s.wc.emit('did-start-navigation',{isMainFrame:true});s.fail();},
  s=>{s.commit(home,403);s.fail();},
  s=>{s.commit(store);s.commit();s.fail();},
  s=>{s.commit();s.url=store;s.fail();}
 ]){
  const s=search(run);
  await assert.rejects(openSearchHome(s.opts));assert.equal(s.loads,1);
  assert.deepEqual(s.wc.eventNames(),[]);
 }
 const stale=search(s=>s.fail());stale.url=home;
 await assert.rejects(openSearchHome(stale.opts),/\(-3\)/);
 assert.equal(stale.loads,1);assert.deepEqual(stale.wc.eventNames(),[]);
});
