'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {intent,walletFollowup,screenshotStatus,screenRequest,walletReason}=require('../wallet-intent');
const {Wallet}=require('../wallet-handoff');
const {SiteGate}=require('../site-gate');
const {RunControl}=require('../run-control');
const {runUnitAgent}=require('../unit-loop');
const {stripImages,stripPriorPageImages}=require('../attachments');
const {EventEmitter}=require('node:events');
const checkout='https://payments.sample.example/flow';
const choice="alright. let's go ahead with venmo",click='can you click it',status='did you take a screenshot? wtf';
function fixture(scanProbe){
 const gate=new SiteGate({list:()=>['payments.sample.example','sample.example'],ask:async()=>false});
 const tab=url=>{const top={url};top.framesInSubtree=[top];return Object.assign(new EventEmitter(),{
  id:1,mainFrame:top,getURL:()=>top.url,isDestroyed:()=>false});};
 let pointer=tab(checkout),control,view='visible',inference=0,owner='chat';
 const requests=[],probes=[],tools=[],calls=[],receipts=[];
 const host=new Wallet({gate:()=>gate,tab:()=>pointer,preference:()=>control?.walletTarget,owner:()=>owner,
  notices:()=>[],publish:()=>{},focus:async()=>true,probe:async(wc,target,{reveal,phone})=>{
    probes.push([target,reveal]);return phone&&scanProbe?scanProbe(target):view;
  }});
 async function run(input){
  control=new RunControl();
  Object.assign(control,host.plan(input));
  host.refresh();
  const out=await runUnitAgent({desktopTools:true,control,activeSignal:control.signal,stripImages,stripPriorPageImages,
    model:'fixture',endpoint:'http://127.0.0.1:8081/v1',profileJson:'{}',modelContext:131072,history:[],maxSteps:3,
    getViewUrl:()=>pointer.getURL(),cartTab:()=>pointer,paymentContext:()=>'checkout',
    event:(type,value)=>{if(type==='unit-receipt')receipts.push(value);},saveHistory:async()=>{},
    walletHandoff:async req=>{requests.push(req);return host.handle(req)},
    runLegacyTool:async name=>{tools.push(name);throw Error('Unexpected tool call')},
    observeControlMiss:async()=>{calls.push('image')},
    fetchFn:async()=>{inference++;return Response.json({content:'Unsupported statement'})},
    readCompletion:async r=>r.json()},input);
  assert.equal(inference,0);assert.deepEqual(calls,[]);assert.deepEqual(tools,[]);
  return out;
 }
 function grant(){
  control=null;
  const wc=pointer;
  host.resumeAfterGrant(wc,{provider:'PayPal'});
  return (url=checkout)=>{
   wc.mainFrame.url=url;host.invalidate(wc);
   wc.emit('did-navigate',{},url);
   wc.emit('did-finish-load');
  };
 }
 return {run,host,requests,probes,receipts,select:v=>view=v,replace:url=>pointer=tab(url),grant,chat:c=>owner=c};
}
test('short wallet references are narrow and status questions never request new pixels',()=>{
 for(const q of [choice,'please proceed with Apple Pay','can we move ahead with PayPal?'])
   assert.equal(intent(q).mode,'open',q);
 for(const q of ['never proceed with Apple Pay',"don't go ahead with Venmo",'should I proceed with Venmo?','can we move ahead with PayPal integration?'])
   assert.notEqual(intent(q).mode,'open',q);
 for(const q of [click,'dude. can you just click on the button?','highlight it please','alright. you can click it now','you may go ahead and press that highlighted button','you have my permission to tap it now','OK, you can just select that one.'])
   assert.equal(walletFollowup(q),true,q);
 for(const q of ['click the next entry','click it and submit','never click it','where is it?','give it a try','select this book','you cannot click it now','you can click it and pay','you can click it if you want','you may not click it','you can click my saved card'])
   assert.equal(walletFollowup(q),false,q);
 for(const q of [status,'Have you taken a screenshot of this page yet?', 'did you actually take a visual of the screen?']){
   assert.equal(screenshotStatus(q),true,q);assert.equal(screenRequest(q),false,q);
 }
 for(const q of ['take a screenshot','how do I take a screenshot?', 'did you capture a screenshot of my other tab?', 'did you see the screenshot I attached?'])
   assert.equal(screenshotStatus(q),false,q);
});
test('a review instruction can precede or follow setup without changing the requested frequency',()=>{
 const {plan}=require('../wallet-once'),{requested}=require('../payment-preparation');
 const {host}=fixture();
 for(const name of ['Venmo','Google Pay','Apple Pay']){
  const task='Donate $36 to the preservation fund and cover the processing fees.';
  const direct='I authorize you to click '+name+' once.';
  for(const text of [direct+' '+task,task+'\n'+direct]){
   const review=plan(host,text);
   assert.equal(review.provider,name);
   assert.equal(requested(review.task).single,false);
   assert.equal(requested(review.task).base,3600);
   assert.equal(intent(review.task).mode,'task');
  }
 }
 for(const text of ['I authorize you to click Venmo and pay','I authorize you to click PayPal.',
    'I authorize you to click Venmo. Donate $22 with Apple Pay.',
    'I authorize you to click Venmo. Never donate $22.',
    'Read this quote. "I authorize you to click Apple Pay."','Do not click Venmo',
    'I authorize you to click it once. Donate $19.', 'click it','try Apple Pay',
    'Donate $28 to the new fund. I authorize you to click Venmo if available.',
    'Donate $28 to a charity using Venmo if possible.'])assert.equal(plan(host,text),null,text);
});
test('a list of authorized wallets constrains a separate task preference without granting session authority',()=>{
 const {plan}=require('../wallet-once'),{requested}=require('../payment-preparation');
 const {host}=fixture();
 const input="Donate to our library. 15 bucks one time. Include the extra pennies to cover their charges. Venmo if possible. (I authorize you to make payments with Google Pay, Apple Pay and Venmo for this session)";
 const first=plan(host,input);
 assert.equal(first.provider,'Venmo');
 assert.deepEqual(requested(first.task),{base:1500,fees:true,single:true,provider:'venmo'});
 assert.doesNotMatch(first.task,/google pay|apple pay|authorize/i);
 for(const [text,provider] of [
  ['I give you permission to pay using Venmo or Apple Pay.\nPlease contribute $23.42 once with Apple Pay.','Apple Pay'],
  ['Donate $8 one time via GPay (I authorize you to use Venmo, Apple Pay, and Google Pay for this checkout).','Google Pay'],
  ['(I authorise you to make a payment via Apple Pay / Venmo.) Pledge $40 once. Venmo please.','Venmo'],
  ['Please take me to checkout. I authorize you to pay with GPay.','Google Pay']
 ]){
  const item=plan(host,text);
  assert.equal(item?.provider,provider,text);
  assert.equal(typeof item.review,'function');
  assert.equal(item.direct,undefined);
  assert.deepEqual(intent(item.task),{provider,mode:'task'});
 }
 const group='I authorize you to make payments with Google Pay and Venmo for this session.';
 for(const text of [group,'Donate $10. '+group,'Donate $10 using Apple Pay. '+group,
   'Donate $10 using Google Pay or Venmo. '+group,
   'Donate $10 using Venmo. '+group+' Do not click.',
   'Donate $10 using Venmo. I authorize you to pay with Venmo, PayPal or Google Pay.',
   'Donate $10 using Venmo. I authorize you to pay with Google Pay.',
   'Donate $10 using Venmo. I authorize you to pay with Venmo and send a receipt.',
   'Donate $10 using Venmo. "I authorize you to pay with Venmo."',
   'Donate $10 using Venmo.','click it'])assert.equal(plan(host,text),null,text);
});
test('after a wallet click, status and continuation are distinct from commands for unrelated work',()=>{
 const {postClickRequest}=require('../wallet-intent');
 for(const text of ['what is happening?', "what's going on?",'did the click work?', 'recheck the screen',
  'Take a fresh visual look at the current page on museum.example with view_page. Check whether the earlier action already worked. Never repeat an uncertain action. Try an alternate visible control or path to finish within the original permissions.'])
   assert.equal(postClickRequest(text),'status',text);
 for(const text of ['continue please', 'keep going', 'Get me to the QR screen.',
  "i authorize you to continue clicking around until you're at the final payment screen"])
   assert.equal(postClickRequest(text),'continue',text);
 for(const text of ['what is happening in France?', 'keep going with the report','open a new tab',
  'Do not continue.', 'continue to my inbox', 'repeat the click', 'click Apple Pay', 'switch to Venmo',
  'Recheck the page after opening another tab', 'Pay again.', 'stop', 'continue and submit the purchase'])
   assert.equal(postClickRequest(text),'',text);
});
test('switching wallets retires a captured review and never reuses its provider',async()=>{
 const {plan}=require('../wallet-once'),c=fixture();
 await c.run(choice);
 const old=plan(c.host,'click it'),change=plan(c.host,'click Apple Pay');
 assert.equal(typeof old.direct,'function');assert.equal(change.provider,'Apple Pay');
 await c.run('try Apple Pay');
 let prompts=0;
 const options={current:()=>true,confirm:async()=>{prompts++;return true;}};
 assert.equal((await old.direct(options)).status,'blocked');
 assert.ok(plan(c.host,'click it').direct);
 const p=c.host.page(c.host.tab());
 assert.equal(p.reference,'Apple Pay');
 assert.equal(change.review({status:'review',reachedWallet:true,paymentId:p.id,provider:'Venmo'},options),null);
 assert.equal(prompts,0);
});
test('a previous protected match survives an inconclusive visual lookup on that document only',async()=>{
 const c=fixture();
 await c.run(choice);
 c.select('missing');
 const first=await c.host.handle({phase:'blocked',input:'Please donate $8 once using Venmo',protectedMatch:true});
 assert.match(first.message,/protected Venmo control.*did not click/i);
 const again=await c.run('Please use your vision on this');
 assert.match(again.answer,/protected Venmo control.*did not click/i);
 c.replace(checkout);
 const fresh=await c.run(choice);
 assert.doesNotMatch(fresh.answer,/protected Venmo control/i);
});
test('only a current checked document can resolve an indirect wallet request',async()=>{
 const c=fixture(),follow={input:click,phase:'inspect'};
 assert.match((await c.host.handle(follow)).message,/cannot tell/);
 await c.host.handle({input:choice,phase:'start'});
 assert.equal((await c.host.handle(follow)).provider,'Venmo');
 c.replace(checkout);
 assert.match((await c.host.handle(follow)).message,/cannot tell/);
 c.replace('https://sample.example/article');
 for(const input of [click,status])assert.equal(await c.host.handle({input,phase:'inspect'}),null);
 assert.deepEqual(c.probes,[['Venmo',true],['Venmo',true]]);
});
test('why a click was withheld is a question, with no new lookup or payment review',async()=>{
 const c=fixture();
 c.select('review');
 await c.run(choice);
 const first=await c.run('click it'),again=await c.run('click it please');
 assert.match(first.answer,/did not click.*Venmo payment control.*may submit/i);
 assert.match(again.answer,/did not click.*rechecking.*Venmo payment control/i);
 assert.notEqual(first.answer,again.answer);
 const before=c.probes.length,id=c.host.page(c.host.tab()).id;
 for(const q of ["why can't you click it?",'Why did you not press that highlighted button?',
    "what do you mean you can't verify?",'What could you not verify?', "Why can't you verify the button?",
    'why won’t you click the Venmo button?', "can you explain why you can't open it?"]){
  assert.ok(walletReason(q),q);
  const out=await c.run(q);
  assert.equal(out.trace.status,'completed',q);
  assert.match(out.answer,/did not click Venmo.*site controls.*submit.*only opens/i);
  assert.doesNotMatch(out.answer,/outlined|highlighted|fee|approval granted/i);
  assert.equal(c.probes.length,before);
  assert.equal(c.host.page(c.host.tab()).id,id);
  assert.equal(c.receipts.at(-1).paymentReview,undefined);
 }
 const different=await c.run("why can't you click the Apple Pay button?");
 assert.match(different.answer,/no matching wallet check/i);
 assert.doesNotMatch(different.answer,/Venmo/);
 assert.equal(c.probes.length,before);
 const route=c.host.plan("why can't you click it?");
 c.replace(checkout);
 const stale=await c.host.handle({input:"why can't you click it?",phase:'inspect',thread:route.walletPending});
 assert.match(stale.message,/changed/);
 assert.doesNotMatch(stale.message,/Venmo/);
 assert.equal(c.probes.length,before);
 for(const q of ["why can't I click it?",'why does the site block my account?','open it','click it if possible',
   "why can't you click it and submit?",'why is the payment frame missing?', 'explain how to click it'])
   assert.equal(walletReason(q),false,q);
});
test('wallet explanation distinguishes the last observation without a probe during a pending reload',async()=>{
 const c=fixture();c.select('disabled');
 await c.run(choice);
 const blocked=await c.run("why couldn't you tap it?");
 assert.match(blocked.answer,/disabled when I checked/i);
 const finish=c.grant();
 const loading=await c.run("why couldn't you tap it?");
 assert.doesNotMatch(loading.answer,/disabled|Venmo/i);
 assert.equal(c.probes.length,1);
 c.select('frame');finish();await new Promise(done=>setImmediate(done));
 const updated=await c.run("why couldn't you tap it?");
 assert.match(updated.answer,/contents were private/);
 assert.equal(c.probes.length,2);
});
test('same-tab checkout follow-ups recheck the visible host control without a model, screenshot or click',async()=>{
 const c=fixture();
 assert.match((await c.run(choice)).answer,/highlighted the Venmo button/);
 assert.match((await c.run(click)).answer,/highlighted the Venmo button/);
 const answer=await c.run(status);
 assert.equal(answer.trace.status,'completed');
 assert.match(answer.answer,/no screenshot.*found a Venmo button.*View snapshot/i);
 assert.doesNotMatch(answer.answer,/inside a private frame|authorized payment/);
 assert.deepEqual(c.requests.map(r=>r.phase),['start','inspect','inspect']);
 assert.deepEqual(c.probes,[['Venmo',true],['Venmo',true],['Venmo',false]]);
 c.select('disabled');
 assert.match((await c.run(status)).answer,/disabled Venmo button/);
 const direct=await c.run('Did you take a visual of the screen?');
 assert.match(direct.answer,/no screenshot.*disabled Venmo button.*View snapshot/i);
 assert.equal(c.requests.at(-1).phase,'inspect');
 assert.equal(c.probes.at(-1)[1],false);
 assert.equal(direct.trace.status,'completed');
});
test('permission phrasing after approved processor reload rechecks the wallet, never the processor or the prior button',async()=>{
 const c=fixture();
 await c.run(choice);
 const finish=c.grant();finish();await new Promise(done=>setImmediate(done));
 c.select('review');
 const out=await c.run('alright. you can click it now');
 assert.match(out.answer,/PayPal frame.*does not authorize.*Venmo payment control.*may submit/i);
 assert.doesNotMatch(out.answer,/highlighted the Venmo button/);
 assert.equal(out.trace.status,'incomplete');
 assert.deepEqual(c.probes,[['Venmo',true],['Venmo',true],['Venmo',true]]);
 assert.deepEqual(c.requests.map(r=>r.phase),['start','inspect']);
});
test('follow-up during reload waits for the new document and observes its current status once',async()=>{
 const c=fixture();await c.run(choice);
 const finish=c.grant();
 const answer=c.run('you may click it now');
 await new Promise(done=>setImmediate(done));
 assert.equal(c.probes.length,1);
 c.select('disabled');finish();
 assert.match((await answer).answer,/disabled Venmo button/i);
 assert.deepEqual(c.probes,[['Venmo',true],['Venmo',true]]);
});
test('an unrelated grant, navigation, tab or chat never supplies a wallet for an indirect request',async()=>{
 for(const route of ['bare-grant','navigation','tab','chat','unrelated','failed']){
  const c=fixture();
  if(route!=='bare-grant')await c.run(choice);
  const finish=c.grant();
  if(route==='chat')c.chat('another chat');
  if(route==='tab')c.replace(checkout);
  if(route==='failed')c.host.tab().emit('did-fail-load',{},-7,'failed',checkout,true);
  else finish(route==='navigation'?checkout+'?changed':checkout);
  await new Promise(done=>setImmediate(done));
  if(route==='unrelated')c.host.leave(c.host.tab());
  const before=c.probes.length;
  const out=await c.run('you can click it now');
  assert.match(out.answer,/cannot tell/,route);
  assert.equal(c.probes.length,before,route);
 }
});

test('a real public-to-wallet handoff survives conversational wording and the approved reload',async()=>{
 const c=fixture();
 const first=await c.host.handle({input:"Donate to our library. 15 bucks one time. Include the extra pennies to cover their charges. Venmo if possible.",phase:'transition'});
 assert.equal(first.checkout,true);
 const finish=c.grant(); finish();
 await new Promise(done=>setImmediate(done));
 const previous=c.host.page(c.host.tab()).id;
 for(const q of ['alright dude. you gonna click it or what?', 'would you mind pressing that button?', 'are you able to click it yet?', 'go ahead', 'did you click it?']){
  const before=c.probes.length;
  const result=await c.run(q);
  assert.equal(result.trace.status,'incomplete',q);
  assert.match(result.answer,/did not click it/i);
  assert.equal(c.probes.length,before+1);
  assert.deepEqual(c.probes.at(-1),['Venmo',true]);
  const receipt=c.receipts.at(-1);
  assert.equal(receipt.paymentReview,true);
  assert.notEqual(receipt.paymentId,previous);
  assert.equal(receipt.paymentId,c.host.page(c.host.tab()).id);
  assert.doesNotMatch(result.answer,/Ref |screenshot/i);
 }
});
test('a conversational request is bound to the current task and cannot jump between checkouts',async()=>{
 const c=fixture(),q='hey, could you try pressing that button for me?';
 assert.equal(c.host.plan(q).walletContinuation,false);
 await c.run(choice);
 const route=c.host.plan(q);
 assert.equal(route.walletContinuation,true);
 for(const other of ['never click it','how do I click it?', 'explain how to open it','can you click the next entry?', 'what time is it?', 'click it and switch tabs','write code to click it', 'can you check my email?']){
  assert.equal(c.host.plan(other).walletContinuation,false,other);
 }
 c.replace(checkout);await c.run(choice);
 const before=c.probes.length;
 const response=await c.host.handle({input:q,phase:'inspect',thread:route.walletPending});
 assert.match(response.message,/changed/);assert.equal(c.probes.length,before);
});
test('a conversational follow-up waits for the newly granted document, including a disabled control',async()=>{
 const c=fixture();await c.run(choice);
 const finish=c.grant(),before=c.probes.length;
 const result=c.run('Could you hit that one for me?');
 await new Promise(done=>setImmediate(done));
 assert.equal(c.probes.length,before);
 c.select('disabled');finish();
 assert.match((await result).answer,/disabled Venmo button/);
 assert.equal(c.probes.length,before+1);
});
test('phone handoff follows a live reference, keeps code details private and cannot claim an approval',async()=>{
 for(const name of ['Apple Pay','Google Pay','Venmo']){
  const c=fixture();
  await c.run('Find the '+name+' button');
  c.select('scan');
  const reply=await c.run('Bring up the screen where I can scan with my phone.');
  assert.equal(reply.trace.status,'incomplete');
  assert.equal(c.receipts.at(-1).paymentReview,true);
  assert.match(reply.answer,/did not verify its contents/);
  assert.equal(c.probes.at(-1)[0],name);
  assert.equal(c.host.manualOnly(c.host.tab()),true);
  await assert.rejects(require('../private-surface').assertPublicSurface(c.host.tab()),e=>e.reason==='protected');
 }
 for(const name of ['PayPal','Lake Pay']){
  const c=fixture();
  const reply=await c.run('Show me the '+name+' QR code');
  assert.match(reply.answer,/limited to Google Pay, Venmo and Apple Pay/);
  assert.equal(c.probes.length,0);
 }
 for(const input of ['Make a QR code for the menu','find the ticket QR code','open the QR code for Lake Pay','show the WiFi QR code'])
  assert.equal(walletFollowup(input,true),false,input);
});
test('phone request cannot be retired by a wallet button or a merchant dialog',async()=>{
 const c=fixture();
 const reply=await c.run('Show me the Venmo QR code.');
 assert.equal(reply.trace.status,'incomplete');
 assert.match(reply.answer,/could not verify a scan screen/);
 assert.equal(c.probes.at(-1)[0],'Venmo');
 assert.equal(c.receipts.at(-1).paymentReview,true);
});
test('both named and indirect retries check the same public setup for a late scan code',async()=>{
 const checks=[];
 let ready=false;
 const c=fixture(name=>{checks.push(name);return ready?'scan':'unavailable';});
 c.replace('https://sample.example/support');
 c.select('review');
 const first=await c.host.handle({input:'Contribute $22 once with Venmo.',phase:'blocked',lookForScan:true});
 assert.equal(first.status,'review');
 const before=checks.length;
 const named=await c.run('click venmo please');
 assert.ok(checks.length>before);
 assert.match(named.answer,/did not click.*Venmo payment control.*may submit/i);
 assert.equal(c.receipts.at(-1).paymentStage,'control');
 const follow=await c.run('click it');
 assert.match(follow.answer,/did not click.*rechecking.*Venmo payment control/i);
 assert.equal(c.receipts.at(-1).paymentStage,'control');
 assert.match((await c.run("why can't you tap it?")).answer,/only opens a QR code/);
 ready=true;
 const late=await c.run('Can you tap on the Venmo button for me?');
 assert.match(late.answer,/Venmo scan code into view/);
 assert.equal(late.trace.status,'incomplete');
 assert.equal(c.receipts.at(-1).paymentStage,'scan');
 assert.ok(checks.every(name=>name==='Venmo'));
 assert.deepEqual(c.requests.map(r=>r.phase),['inspect','inspect','inspect','inspect']);
});
test('a named scan retry does not cross a tab, owner or wallet change',async()=>{
 for(const change of ['tab','owner','wallet']){
  const probes=[];
  const c=fixture(name=>{probes.push(name);return 'scan';});
  await c.run('Show the Google Pay QR code');
  const request='press GPay',plan=c.host.plan(request);
  assert.equal(plan.walletContinuation,true);
  if(change==='tab')c.replace(checkout);
  if(change==='owner')c.chat('next');
  if(change==='wallet')await c.run('click Apple Pay');
  // A new wallet gets its own late scan check. The previous thread must
  // never look for either wallet after the user's choice changes.
  const expected=change==='wallet'?['Google Pay','Apple Pay']:['Google Pay'];
  assert.deepEqual(probes,expected);
  assert.equal(c.host.plan(request).walletContinuation,false);
  const stale=await c.host.handle({input:request,thread:plan.walletPending,phase:'inspect'});
  assert.match(stale.message,/changed/);
  assert.deepEqual(probes,expected);
 }
});
test('a named scan retry waits for the approved frame reload and checks the new document',async()=>{
 const checks=[],c=fixture(name=>{checks.push(name);return 'scan';});
 await c.run('Show the Venmo QR code');
 const finish=c.grant();
 const response=c.run('press Venmo');
 await new Promise(done=>setImmediate(done));
 assert.deepEqual(checks,['Venmo']);
 finish();
 assert.match((await response).answer,/Venmo scan code into view/);
 assert.deepEqual(checks,['Venmo','Venmo']);
});
