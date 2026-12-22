'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {EventEmitter}=require('node:events');
const {UnitControlSession,feeOption,feeAmount}=require('../unit-control-surface');
const {publicSetup}=require('../payment-preparation');
const {insertField,fillOnly}=require('../field-submit');

// Public setup only. A clipped radio has a visible sibling label. The fee
// appears after selecting an amount, then changes after an asynchronous quote.
function fixture(nested){
 const field='<input type=text inputmode=decimal '+(nested?'id=custom_amount_box':'')+'>';
 const presets=[4,8,12,20,30,55,90].map(n=>
  '<input type=radio name=amount id=p'+n+' value='+n+'><label for=p'+n+'>$'+n+'</label>').join('');
 return `<!doctype html><style>
 input[type=radio]{position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip:rect(0,0,0,0)}
 label{display:inline-block;padding:10px}input:checked+label{background:#9ff}
 </style><form method=post>
 <div><input name=frequency type=radio id=once checked><label for=once>One-time</label>
 <input name=frequency type=radio id=monthly><label for=monthly>Monthly</label>
 <input name=frequency type=radio id=annual><label for=annual>Yearly</label></div>
 <div>${presets}<input type=radio name=amount value=Other id=other>
 <label for=other>Other${nested?field:''}</label>${nested?'':field}</div>
 <div id=cost hidden><input type=checkbox id=extra><label for=extra>Add <span id=quote>$0.29</span> to cover processing fees</label></div>
 <input type=radio id=wallet name=method><label for=wallet>Venmo</label>
 <button type=submit>Donate</button></form>
 <script>
 window.unexpected=[];
 const field=document.querySelector('[inputmode]'),otherChoice=document.querySelector('#other');
 otherChoice.addEventListener('change',()=>{document.querySelector('#cost').hidden=false});
 field.addEventListener('focus',()=>{otherChoice.checked=true});
 field.addEventListener('input',()=>{
   const updated=Math.max(0.29,Number(field.value)*0.04).toFixed(2);
   setTimeout(()=>{document.querySelector('#quote').textContent='$'+updated},410);
 });
 for(const type of ['click','input','change','submit'])document.addEventListener(type,e=>{
   if(e.target===otherChoice||e.target===field)return;
   e.preventDefault();unexpected.push(type);
 });
 </script>`;
}
if(process.env.ASTER_WALLET_BROWSER==='1')test('donation setup with clipped radios and a delayed quote',async t=>{
 const browser=await require('playwright').chromium.launch({headless:true,executablePath:process.env.CHROME});
 try{
  for(const nested of [true,false])for(const clipped of [false,true])await t.test(
   (nested?'text box inside the Other label':'unlabeled numeric text box')+(clipped?' with full-size clipped radios':''),async()=>{
   const url='https://fund.example.org/support',requests=[],reviews=[];
   const context=await browser.newContext({offline:true,serviceWorkers:'block'});
   try{
    await context.route('**/*',route=>{
     const requested=route.request().url();requests.push(requested);
     return requested===url?route.fulfill({contentType:'text/html',body:fixture(nested)}):route.abort();
    });
    const page=await context.newPage();await page.goto(url);
    if(clipped){
     await page.setViewportSize({width:590,height:800});
     await page.addStyleTag({content:'input[type=radio]{width:15px;height:15px;margin-left:-12px}'});
    }
    const cdp=await context.newCDPSession(page),worlds=new Map();
    const {frameTree}=await cdp.send('Page.getFrameTree');
    const wc=Object.assign(new EventEmitter(),{
     isDestroyed:()=>page.isClosed(),insertText:text=>page.keyboard.insertText(text),
     async executeJavaScriptInIsolatedWorld(world,[{code}],userGesture){
      assert.equal(userGesture,false);
      if(!worlds.has(world))worlds.set(world,(await cdp.send('Page.createIsolatedWorld',{
       frameId:frameTree.frame.id,worldName:'layout-'+world})).executionContextId);
      const result=await cdp.send('Runtime.evaluate',{contextId:worlds.get(world),expression:code,returnByValue:true,userGesture});
      if(result.exceptionDetails)throw Error(result.exceptionDetails.exception.description);
      return result.result.value;
     }
    });
    const current=()=>page.url()===url;
    const unit=new UnitControlSession({current,location:()=>({wc,view:page,url,preview:false}),
     guardChoices:true,destinations:()=>{},domains:()=>[],review:async name=>{reviews.push(name);return true;}});
    const setup=publicSetup('Please donate $23.25 once and cover processing fees. Venmo if possible.');
    const read=async()=>JSON.stringify(await unit.read());
    const evidence=async raw=>{
     setup.observe(raw,url,wc);
     const state=await unit.amountEvidence(setup.base);
     setup.recordAmount(wc,url,state);
     return state;
    };
    const advance=state=>setup.planAmount(wc,url,state,'click_control',{expected_label:'Venmo'},true);
    const first=await read(),state=await evidence(first);
    assert.equal(setup.needsAmount(wc,url),true,first);
    assert.equal(setup.feeChoice(wc,url),null);
    assert.deepEqual(state,{status:'blank',other:{number:11,expected_label:'Other'}});
    const other=advance(state);
    assert.equal(other.args.action,'click_control');
    const second=await unit.click(other.args,read);
    const empty=await evidence(second);
    assert.deepEqual(empty,{status:'blank',number:1},second);
    assert.match(setup.issue(wc,url),/empty/);
    assert.equal(setup.feeChoice(wc,url)?.expected_label,'Add $0.29 to cover processing fees');
    const fill=advance(empty);
    assert.deepEqual(fill.args,{action:'fill_field',number:1,text:'23.25'});
    const field=JSON.parse(second).fields[fill.args.number-1];
    assert.equal(field.label,'Text field');
    await page.focus('[inputmode]');
    const check=await insertField(wc,{field,url,current,search:false,text:fill.args.text,
     collectFieldsExpr:'function collectFields(){return Array.from(document.querySelectorAll("input[type=text]"))}'});
    assert.equal(check,'matched');
    const fresh=await setup.refreshQuote(fillOnly(await read(),check),current,read);
    assert.deepEqual(await evidence(fresh),{status:'matched',number:1});
    const choice=setup.feeChoice(wc,url);
    assert.equal(choice?.expected_label,'Add $0.93 to cover processing fees',fresh);
    assert.equal(choice.native,true);
    const applied=await unit.click({...choice,[feeOption]:true,[feeAmount]:setup.base,
     verify:{label:choice.expected_label,value:'true'}},read);
    assert.equal(JSON.parse(applied).unit_action.status,'observed');
    assert.deepEqual(await evidence(applied),{status:'matched',number:1});
    assert.equal(setup.issue(wc,url),'');
    assert.match(setup.receipt(wc,url),/Verified base amount \$23\.25.*\$0\.93.*Expected \$24\.18.*Total unverified/);
    assert.deepEqual(reviews,['Other',choice.expected_label]);
    assert.equal(await page.isChecked('#extra'),true);
    assert.equal(await page.isChecked('#other'),true);
    assert.equal(await page.inputValue('[inputmode]'),'23.25');
    assert.equal(await page.isChecked('#wallet'),false);
    assert.deepEqual(await page.evaluate(()=>window.unexpected),[]);
    assert.deepEqual(requests,[url]);
   }finally{await context.close();}
  });
 }finally{await browser.close();}
});
