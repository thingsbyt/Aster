'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {EventEmitter}=require('node:events');
const {UnitControlSession,feeOption,feeAmount}=require('../unit-control-surface');

if(process.env.ASTER_WALLET_BROWSER==='1')test('only current public amount evidence can prepare a fee',async t=>{
 const browser=await require('playwright').chromium.launch({headless:true,executablePath:process.env.CHROME});
 try{
  const ctx=await browser.newContext({offline:true,serviceWorkers:'block'}),url='https://museum.example.org/contribute';
  await ctx.route('**/*',r=>r.request().url()===url?r.fulfill({body:'<!doctype html><body></body>',contentType:'text/html'}):r.abort());
  const page=await ctx.newPage();await page.goto(url);
  const cdp=await ctx.newCDPSession(page);
  const {frameTree}=await cdp.send('Page.getFrameTree');
  const {executionContextId:contextId}=await cdp.send('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'guard'});
  const wc=Object.assign(new EventEmitter(),{isDestroyed:()=>false,
   async executeJavaScriptInIsolatedWorld(_, [{code}],userGesture){
    assert.equal(userGesture,false);
    const r=await cdp.send('Runtime.evaluate',{contextId,expression:code,returnByValue:true,userGesture});
    if(r.exceptionDetails)throw Error(r.exceptionDetails.exception.description);
    return r.result.value;
   }});
  let approve;
  const unit=new UnitControlSession({current:()=>true,location:()=>({wc,url,view:page,preview:false}),destinations:()=>{},domains:()=>[],
   guardChoices:true,review:()=>approve(),wait:async()=>{}});
  const label='Add $0.74 to cover processing fees';
  const fee='<label><input id="fee" type=checkbox>'+label+'</label>';
  const amount='<input type=text id="gift_amount" inputmode=decimal>';
  const group='<label><input type=radio name=amount value=7 checked>$7</label><label><input type=radio name=amount id=custom>Other</label>';
  async function read(body){
   await page.evaluate(html=>document.body.innerHTML=html,body);
   return unit.read();
  }
  const verify=async result=>assert.deepEqual(await unit.amountEvidence(1850),result);
  await t.test('blank, wrong and matching custom field use the filtered field number',async()=>{
   const s=await read('<input name="phone"><input type=search><form>'+amount+fee+'</form>');
   assert.equal(s.fields[1].index,2);
   await verify({status:'blank',number:2});
   await page.fill('#gift_amount','7.10');await verify({status:'mismatch',number:2});
   await page.fill('#gift_amount','18.5');await verify({status:'matched',number:2});
   await page.evaluate(()=>document.querySelector('[type=search]').remove());await verify({status:'unknown'});
  });
  await t.test('active preset takes precedence over stale text, Other must be selected',async()=>{
   await read('<form>'+group+amount+fee+'</form>');
   await page.fill('#gift_amount','18.50');
   await verify({status:'mismatch',other:{number:2,expected_label:'Other'}});
   assert.deepEqual(await unit.amountEvidence(700),{status:'matched'});
   await page.check('#custom');await verify({status:'unknown'});
   await unit.read();await verify({status:'matched',number:1});
  });
  await t.test('unselected amount group offers one Other choice, never a hidden or disabled one',async()=>{
   const empty=group.replace(' checked','');
   await read('<form>'+empty+amount+fee+'</form>');
   await verify({status:'blank',other:{number:2,expected_label:'Other'}});
   for(const html of [empty.replace('id=custom','id=custom hidden'),empty.replace('id=custom','id=custom disabled'),
     empty+'<input type=radio name=amount hidden checked>',empty+'<label><input type=radio name=amount>Custom</label>']){
    await read('<form>'+html+amount+fee+'</form>');await verify({status:'unknown'});
   }
  });
  await t.test('standalone amount field excludes unrelated controls and private values',async()=>{
   const form='<form method=post><label><input type=radio name=donation_frequency checked>Once</label>'+
    '<input type=hidden name=amount value=317.20><input type=email name=email value="sample@example.invalid">'+
    '<label>Contribution amount <input id=amount_other type=text inputmode=decimal value=18.50></label></form>';
   const readout=await read(form);
   assert.doesNotMatch(JSON.stringify(readout),/317\.20|sample@example|18\.50/);
   await verify({status:'matched',number:1});
   for(const replacement of ['name=amount_contact','autocomplete=cc-number','name=amount_phone','hidden']){
    await read(form.replace('id=amount_other',replacement));await verify({status:'unknown'});
   }
  });
  await t.test('absent fee does not prevent an unambiguous read',async()=>{
   await read('<form>'+amount+'</form>');await verify({status:'blank',number:1});
  });
  await t.test('multiple fields, mismatched forms, conflicting presets and private fields stay unknown',async()=>{
   for(const body of [amount+'<input type=number name="pledge">',amount+'</form><form>',amount+'<input type=password>',
     '<input type=text name=amount autocomplete="cc-number">','<input type=text name="bank_amount">',group.replace('value=7','value=20')]){
    await read('<form>'+body+fee+'</form>');await verify({status:'unknown'});
   }
  });
  await t.test('changing or replacing the field after approval invalidates the fee operation',async()=>{
   const input=amount.replace('input ','input value="18.50" ');
   const args={expected_label:label,number:1,verify:{label,value:'true'},[feeOption]:true,[feeAmount]:1850};
   for(const change of [e=>e.value='19',e=>e.replaceWith(e.cloneNode())]){
    await read('<form>'+input+fee+'</form>');await verify({status:'matched',number:1});
    let approved=false;
    approve=async()=>{approved=true;await page.locator('#gift_amount').evaluate(change);return true;};
    await assert.rejects(unit.click(args,()=>unit.read()));assert.ok(approved);assert.equal(await page.isChecked('#fee'),false);
   }
   await read('<form>'+input+fee+'</form>');
   approve=async()=>true;
   await assert.rejects(unit.click({...args,[feeAmount]:undefined,cents:1850},()=>unit.read()));
   const result=await unit.click(args,async()=>JSON.stringify(await unit.read()));
   assert.equal(JSON.parse(result).unit_action.status,'observed');assert.equal(await page.isChecked('#fee'),true);
  });
 }finally{await browser.close();}
});
