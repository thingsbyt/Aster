'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {SiteGate}=require('../site-gate');
const {FrameAccess,HumanCheck,verificationWall,isWaitOnly}=require('../verification-help');
const {compactBrowseResult,PageStateDiffer}=require('../unit-ingest');
const url='https://www.ticketmaster.com/example/event/123';
const frame={kind:'verification',provider:'reCAPTCHA',domain:'www.google.com',pageHost:'www.ticketmaster.com'};
const shell={url,text:'One moment please...',controls:[],blocked_verification_frames:[frame]};
function setup(){
  let time=0;
  const wc={id:7,isDestroyed:()=>false,getURL:()=>url};
  const details={resourceType:'subFrame',method:'GET',webContents:wc,webContentsId:7,url:'https://www.google.com/recaptcha/api2/anchor?opaque=example',initiator:new URL(url).origin};
  const abort=new AbortController();
  const access=new FrameAccess(()=>time);
  const site=new SiteGate({list:()=>['ticketmaster.com'],ask:()=>false,verificationFrame:d=>access.allows(d.webContents,site,d,abort.signal)});
  access.observe(wc,details);
  const grant=()=>access.grant(wc,site,access.candidate(wc,site),abort.signal);
  return {wc,details,site,access,abort,grant,advance:()=>{time+=601000;}};
}
test('recorded interstitial and service error stop Unit, incidental frames and content stay usable',()=>{
  assert.ok(verificationWall('read_page',shell)?.transient);
  assert.ok(verificationWall('read_page',{url,title:'Your Browsing Activity Has Been Paused',text:'One moment please...'}));
  assert.ok(verificationWall('open_site',{url,text:"Almost there. Don't refresh the page...\n\nCould not connect to the reCAPTCHA service. Please check your internet connection."}));
  for(const p of [{...shell,text:'Select tickets',controls:[{}]},{url,text:shell.text},{url,title:'Help',text:'Learn what to do if your browsing activity has been paused.'},{...shell,offset:77},{...shell,text:'Choose seats and view the map'}])assert.equal(verificationWall('read_page',p),null);
  assert.equal(verificationWall('sandbox_run_python',shell),null);
});
test('host notices survive compaction and same-page deltas without transferring opaque URLs',()=>{
  const differ=new PageStateDiffer();
  const data={...shell,text:'Listing and policies '.repeat(130),blocked_verification_frames:[{...frame,url:'private-nonce'}]};
  let diff=false;
  for(let i=0;i<2;i++){
    const out=compactBrowseResult('read_page',JSON.stringify(data),{differ});
    assert.deepEqual(JSON.parse(out.text).blocked_verification_frames,[frame]);diff||=out.diffed;
    assert.ok(!out.text.includes('private-nonce'));
  }
  assert.ok(diff);
});
test('the two recorded sleep scripts do not require Python or user approval',()=>{
  assert.ok(isWaitOnly('import time; time.sleep(8); print("waited")'));
  assert.ok(isWaitOnly('import time\ntime.sleep(10)\nprint("done waiting")'));
  assert.ok(!isWaitOnly('import time\ntime.sleep(1)\nprint(5*9)'));
  assert.ok(!isWaitOnly('import time\nstart=time.time()\ntime.sleep(1)'));
});
test('only a confirmed provider frame for this tab, origin, task and time is eligible',async()=>{
  const {wc,details,site,access,abort,grant,advance}=setup();
  assert.equal(await site.decide(details),false);
  grant();assert.equal(await site.decide(details),true);
  assert.equal(site.allowed(details.url),false);
  assert.equal(site.isPaymentFrameAllowed(details.url,url),false);
  assert.equal(access.allows(wc,site,details,new AbortController().signal),false);
  assert.equal(await site.decide({...details,resourceType:'mainFrame'}),false);
  site.clearDenial('google.com');
  for(const patch of [{url:'https://www.google.com/search'},{url:'https://accounts.google.com/recaptcha/api2/anchor'},{method:'POST'},{webContents:{...wc}},{webContentsId:42},{initiator:'https://other.example'},{url:details.url.replace('https:','http:')}]){
    assert.equal(await site.decide({...details,...patch}),false,JSON.stringify(patch));
  }
  assert.equal(await site.decide(details),true);
  site.setTaskScope(['ticketmaster.com']);assert.equal(await site.decide(details),false);
  site.setTaskScope(null);site.setBlockNewSites(true);assert.equal(await site.decide(details),false);
  site.setBlockNewSites(false);advance();assert.equal(await site.decide(details),false);
  abort.abort();assert.equal(access.candidate(wc,site),null);
});
test('a changed top origin or stopped run invalidates the frame permission',async()=>{
  for(const why of ['abort','navigate','revoke']){
    const {wc,site,grant,details,access,abort}=setup();
    grant();
    if(why==='abort')abort.abort();
    if(why==='navigate')access.navigate(wc,'https://other.example/');
    if(why==='revoke')access.revoke(abort.signal,wc);
    assert.equal(await site.decide(details),false);
  }
});
test('a human decision requires a matching, live request and never solves the check',async()=>{
  let event,allowed=0;
  const gate=new HumanCheck(e=>event=e);
  const wait=gate.wait({signal:new AbortController().signal,host:frame.pageHost,frameHost:frame.domain,valid:()=>true,allow:()=>allowed++});
  const {id}=event;
  assert.throws(()=>gate.choose({id:'stale',action:'allow'}));assert.equal(allowed,0);
  gate.choose({id,action:'allow'});assert.equal(allowed,1);assert.ok(event.granted);
  assert.throws(()=>gate.choose({id,action:'allow'}));
  gate.choose({id,action:'resume'});assert.equal(await wait,'resume');assert.equal(event,null);
});
test('timeout, cancellation and user pause never grant a permission',async()=>{
  for(const action of ['timeout','abort','pause']){
    const controller=new AbortController();
    const gate=new HumanCheck(()=>{},10);
    const wait=gate.wait({signal:controller.signal,valid:()=>true,allow:()=>assert.fail()});
    if(action==='abort')controller.abort();
    if(action==='pause')gate.choose({id:gate.pending.id,action});
    assert.equal(await wait,'pause');assert.equal(gate.pending,null);
  }
});
