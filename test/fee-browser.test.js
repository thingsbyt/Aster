'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {UnitControlSession,feeOption}=require('../unit-control-surface');
const {RunControl}=require('../run-control');
const {runUnitAgent}=require('../unit-loop');
const {Wallet}=require('../wallet-handoff');
const {SiteGate}=require('../site-gate');
const {stripImages,stripPriorPageImages}=require('../attachments');
const {requested,publicSetup}=require('../payment-preparation');
const {allowedToObserve}=require('../unit-visual-recovery');
const {insertField,fillOnly}=require('../field-submit');

// Browser actions use the production isolated control session. Only the pages,
// the approval responses and the model proposals are fixtures. No live payments.
const original="Donate to our library. 15 bucks one time. Include the extra pennies to cover their charges. Venmo if possible.";
const prompt="Please contribute $28.75 once, cover processing costs, and use Google Pay.";
const first="I'll generously add $0.60 to cover the transaction fees so you can keep 100% of my donation.";
const second="Include $0.83 to cover processing costs";
if(process.env.ASTER_WALLET_BROWSER==='1')test('native fee selection, abstention, and wallet readback through the actual control session',{timeout:90000},async t=>{
 const browser=await require('playwright').chromium.launch({headless:true,executablePath:process.env.CHROME});
 try{
 const sequence=['early fee','early wallet','wrong draft','no preset','explicit verify','label spacing','coordinates','moved box','unrelated point','mismatched verify','private neighbor','vision off'];
 sequence.push('filtered after progress');
 for(const variant of [...sequence,'original','other','site scan','stale total','preselected','race','missing amount','disabled','declined','dual purpose','new label','wrong type','reverted','marked','ambiguous']){
  await t.test(variant,async()=>{
   const ctx=await browser.newContext({offline:true,serviceWorkers:'block'}),urls=[],log=[];
   try{
    const flow=sequence.includes(variant);
    const exact=variant==='original'||flow,goal=exact?original:prompt,provider=exact?'Venmo':'Google Pay';
    const url=exact?'https://giving.example.org/w/index.php?title=Special%3ALandingPage':'https://charity.example.net/gift';
    const label=(exact?first:second)+(variant==='dual purpose'?' and agree to terms':'');
    const initial=flow?label.replace('$0.60','$0.35'):label;
    const checkbox='<input id="fees" type="'+(variant==='wrong type'?'radio':'checkbox')+'" '+
      (variant==='preselected'?'checked ':variant==='disabled'?'disabled ':variant==='marked'?'data-wallet="Other" ':'')+'>'+
      '<label for="fees">'+initial+'</label>';
    const total=variant==='stale total'?'Total $28.75':'';
    const html='<!doctype html><form name="giving"><label><input name=frequency type=radio checked>One-time</label>'+
     '<label><input name=frequency type=radio>Monthly</label>'+
     (flow?'<div>'+Array.from({length:8},(_,i)=>'<label><input type=radio name=amount>$'+(i+1)+'</label>').join('')+
      '<label><input type=radio name=amount id=other>Other</label></div>':'')+
     '<input id="gift_amount" type=number aria-label="Other" value="'+(flow?'':exact?15:28.75)+'">'+
     checkbox+(variant==='ambiguous'?'<label><input type=checkbox>Cover transaction fees of $1.00</label>':'')+
     '<output>'+total+'</output><button type="submit" class="paymentmethod">'+provider+'</button></form>'+
     (variant==='private neighbor'?'<input type="email" name="email" value="placeholder@example.invalid">':'')+
     '<script>window.changes=[];for(const name of ["click","input","change","submit"]){document.addEventListener(name,ev=>{if(ev.target.id==="other"||ev.target.id==="gift_amount")return;ev.preventDefault();changes.push(name);});}'+
     (flow?'gift_amount.oninput=()=>{if(other.checked&&gift_amount.value==="15")document.querySelector("label[for=fees]").textContent='+JSON.stringify(label)+'};':'')+
     (variant==='reverted'?'setInterval(()=>document.getElementById("fees").checked=false,10);':'')+'</script>';
    await ctx.route('**/*',r=>{urls.push(r.request().url());return r.request().url()===url?r.fulfill({body:html,contentType:'text/html'}):r.abort();});
    const page=await ctx.newPage();await page.goto(url);
    if(variant==='site scan')await page.evaluate(()=>{
     // Inert graphic. Tests only the host's layout and label check.
     const node=document.createElement('canvas');
     node.setAttribute('aria-label','Google Pay QR code');
     node.width=node.height=176;node.style.cssText='display:block;margin:1400px auto 400px';
     const g=node.getContext('2d');g.fillRect(10,10,150,150);g.clearRect(26,26,118,118);
     document.body.append(node);
    });
    const session=await ctx.newCDPSession(page),worlds=new Map();
    const {frameTree}=await session.send('Page.getFrameTree');
    const top={url,origin:new URL(url).origin,frames:[]};top.framesInSubtree=[top];
    const wc=Object.assign(new EventEmitter(),{id:2,mainFrame:top,getURL:()=>page.url(),isDestroyed:()=>page.isClosed(),isLoadingMainFrame:()=>false,
     async executeJavaScriptInIsolatedWorld(world,[{code}],gesture){
      assert.equal(gesture,false);
      if(!worlds.has(world))worlds.set(world,(await session.send('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'guard-'+world})).executionContextId);
      const res=await session.send('Runtime.evaluate',{contextId:worlds.get(world),expression:code,returnByValue:true,awaitPromise:true,userGesture:false});
      if(res.exceptionDetails)throw Error(res.exceptionDetails.exception?.description||'Bad control inspection');
      return res.result.value;
     }});
    let control=new RunControl(),reviews=0,otherClicks=0;
    wc.insertText=text=>page.keyboard.insertText(text);
    const gate=new SiteGate({list:()=>[new URL(url).hostname],ask:async()=>false});
    const host=new Wallet({tab:()=>wc,gate:()=>gate,owner:()=>1,preference:()=>control.walletTarget,notices:()=>[],publish:()=>{},focus:async()=>true});
    const unit=new UnitControlSession({current:()=>true,location:()=>({wc,view:top,url,preview:false}),guardChoices:!!requested(goal),
     destinations:()=>{},domains:()=>[],review:async(name,source,targets,options)=>{
      if(flow&&name==='Other'){otherClicks++;return true;}
      assert.equal(name,label);assert.equal(options.feeOption,true);reviews++;
      if(variant==='moved box')await page.evaluate(()=>document.querySelector('#fees').style.marginLeft='100px');
      if(variant==='race')await page.evaluate(()=>document.querySelector('#fees').checked=true);
      if(variant==='new label')await page.evaluate(()=>document.querySelector('label[for]').textContent='Recurring payment');
      return variant!=='declined';
     }});
    const read=async()=>JSON.stringify(await unit.read());
    const snapshot=JSON.parse(await read()),c=snapshot.controls.find(c=>c.text===initial);
    const currentGoal=variant==='missing amount'?goal.replace('$28.75','a gift'):goal;
    const setup=publicSetup(currentGoal);setup.observe(JSON.stringify(snapshot),url,wc);
    const confirmed=flow||['original','other','site scan','preselected','stale total','race','new label','declined','reverted'].includes(variant);
    if(!confirmed){
     assert.equal(setup.feeChoice(wc,url),null);assert.equal(reviews,0);
     if(variant==='marked'||variant==='disabled')assert.ok(c.disabled);
    }else{
     assert.equal(c?.feeOption,true,JSON.stringify(snapshot.controls));
     assert.equal(c.checked,variant==='preselected');
     assert.ok(snapshot.controls.find(x=>x.text===provider)?.unavailable==='protected');
     let point,pending,shots=0,used=0,feeRequests=0;
     const calls=flow?[{action:'open_site',url},{action:'click_control',number:11},
      {action:'click_control',number:11,expected_label:'Other'},{action:'fill_field',number:1,text:'15'}]:
      [{action:'read_page'},{action:'click_control',expected_label:provider}];
     const usePoint=['coordinates','moved box','unrelated point'].includes(variant);
     const invalid=['unrelated point','mismatched verify'].includes(variant);
     const giveFee=()=>usePoint?{action:'visual_pointer',pointer_action:'click',x:variant==='unrelated point'?point.x+175:point.x,y:point.y}:
      {action:'click_control',number:12,expected_label:variant==='label spacing'?label.replace('add ','add  ').replace("'",'\u2019'):label,
       verify:{label,value:variant==='mismatched verify'?'false':'true'}};
     if(variant==='early fee'||variant==='early wallet'){
      calls.splice(1,3,{action:'read_page',query:'fees'},{action:'click_control',number:11,expected_label:'Other'},
       {action:'click_control',expected_label:variant==='early fee'?initial:provider});
     }
     if(variant==='no preset'){
      calls.splice(1,3,{action:'click_control',expected_label:provider},{action:'click_control',expected_label:provider});
     }
     if(variant==='wrong draft')calls[3].text='10';
     if(flow)calls.push(giveFee);
     if(variant==='filtered after progress'){
      const wrong={action:'fill_field',number:7,text:'15'};
      calls.splice(1,4,{action:'visual_pointer',pointer_action:'click',x:10,y:10},wrong,
       calls[2],{action:'read_page',query:'Other'},wrong,'stop','stop');
     }
     if(invalid)calls.push(giveFee,giveFee);
     const run=async input=>{
      control=new RunControl();Object.assign(control,host.plan(input));host.refresh();
      return runUnitAgent({model:'fixture',endpoint:'http://127.0.0.1:8081/v1',modelContext:65536,desktopTools:true,control,activeSignal:control.signal,
       stripImages,stripPriorPageImages,profileJson:'{}',history:[],maxSteps:9,vision:variant!=='vision off',event:(k,v)=>log.push([k,v]),
       getViewUrl:()=>url,cartTab:()=>wc,paymentContext:()=>'',walletHandoff:data=>host.handle(data),
       amountEvidence:cents=>unit.amountEvidence(cents),
       ...(flow?{
        needsControlRead:()=>!unit.reading,
        observeControlMiss:async(at,confirmedAmount)=>{
         if(!confirmedAmount)return null;
         assert.equal(at,url);assert.equal(confirmedAmount,'15');
         assert.equal(await allowedToObserve(wc),false);
         assert.equal(await allowedToObserve(wc,'14'),false);
         if(!await allowedToObserve(wc,confirmedAmount))return null;
         const bytes=await page.screenshot({type:'png'});
         const size=page.viewportSize(),visibleControls=await unit.landmarks(wc,url,size);
         point=visibleControls?.labels.find(r=>r.label===label);assert.ok(point);
         assert.equal(await allowedToObserve(wc,confirmedAmount),true);
         shots++;pending={url,automatic:true,data:'data:image/png;base64,'+bytes.toString('base64')};
         return {...size,visibleControls};
        },
        takePendingPageImage:()=>{const image=pending;pending=null;return image;},
        resolveFeePoint:(args,choice)=>unit.resolveFeePoint(args,choice,page.viewportSize())
       }:{}),
       runLegacyTool:async(name,args)=>{
        if(name==='read_page'&&args.query)return JSON.stringify(await unit.read(0,args.query));
        if(name==='read_page'||name==='open_site')return read();
        if(name==='fill_field'){
         assert.equal(await page.isChecked('#other'),true);
         assert.equal(args.number,1);
         assert.equal(args.text,'15');assert.equal(args.submit,undefined);
         const marker=args[require('../field-submit').amountInput];
         assert.deepEqual(marker,{number:1,cents:1500,status:'blank'});
         await page.focus('#gift_amount');
         const fieldReadback=await insertField(wc,{field:{index:0,label:'Other'},url,
          collectFieldsExpr:'function collectFields(){return [document.querySelector("#gift_amount")]}',text:args.text,
          current:()=>page.url()===url,search:false});
         assert.equal(fieldReadback,'matched');
         return fillOnly(await read(),fieldReadback);
        }
        if(name==='visual_pointer')assert.fail('Never dispatch a raw pointer on the fee form');
        assert.equal(name,'click_control');
        if(args.expected_label===label){feeRequests++;assert.equal(args[feeOption],true);}
        return unit.click(args,read);
       },fetchFn:async(_,options)=>{
        const proposed=calls.shift();assert.ok(proposed,'Unexpected request to the model');
        if(JSON.stringify(JSON.parse(options.body).messages).includes('data:image/png'))used++;
         if(proposed==='stop')return Response.json({role:'assistant',content:'I could not finish.'});
        const args=typeof proposed==='function'?proposed():proposed;
        return Response.json({role:'assistant',content:'Fee automatically included. Now paying!',tool_calls:[{id:'step'+calls.length,type:'function',function:{name:'browse',arguments:JSON.stringify(args)}}]});
       },readCompletion:r=>r.json()},input);
     };
     const out=await run(currentGoal);
     assert.equal(out.trace.status,'incomplete');
     assert.doesNotMatch(JSON.stringify([out.history,log]),/automatically included|Now paying/);
     if(flow){
      assert.equal(otherClicks,1);
      assert.equal(await page.inputValue('#gift_amount'),'15');
      assert.equal(shots,['private neighbor','vision off'].includes(variant)?0:1,out.answer);
      assert.equal(used,shots);
      assert.doesNotMatch(JSON.stringify(out.history),/data:image/);
      assert.equal(feeRequests,invalid?0:1,out.answer);
      if(invalid||variant==='moved box'){
       assert.equal(await page.isChecked('#fees'),false);
       assert.doesNotMatch(out.answer,/outlined|highlighted|fee option selected/i);
       assert.equal(log.some(([k,v])=>k==='unit-receipt'&&v.paymentReview),false);
       assert.equal(host.manualOnly(wc),false);
      }else{
       assert.equal(await page.isChecked('#fees'),true,out.answer);
       assert.match(out.answer,/fee option selected.*0\.60.*Venmo payment control/i);
       assert.match(out.answer,/Verified base amount \$15\.00.*Expected \$15\.60.*Total unverified/);
       assert.equal(log.findLast(([k])=>k==='unit-receipt')[1].paymentStage,'control');
      }
     }
     assert.equal(reviews,variant==='preselected'||invalid?0:1,out.answer+' '+JSON.stringify(log).slice(-620));
     if(variant==='site scan'){
      assert.match(out.answer,/fee option selected.*Google Pay scan code/i);
      assert.equal(await page.isChecked('#fees'),true);
      const rect=await page.locator('canvas').boundingBox();
      assert.ok(rect.y>=0&&rect.y+rect.height<=page.viewportSize().height);
     }else if(['original','other','preselected'].includes(variant)){
      assert.match(out.answer,/fee option selected/i);
      assert.match(out.answer,new RegExp(provider+' payment control'));
      assert.match(out.answer,/total unverified/i);
      assert.equal(await page.isChecked('#fees'),true);
      assert.doesNotMatch(JSON.stringify(out.history),/Outcome unverified/);
      for(const phrase of ['click it','dude! you have to use your vision!!!!']){
       const reply=await run(phrase);
       assert.match(reply.answer,new RegExp(provider+' payment control'));
       assert.doesNotMatch(reply.answer,/found no|unverified click/);
      }
     }else if(flow)assert.ok(otherClicks);
     else if(variant==='stale total')assert.match(out.answer,/conflicts/);
     else {
      assert.match(out.answer,/verify|unchecked|changed|not approve|unable|unverified/i);
      assert.doesNotMatch(out.answer,/outlined|highlighted|fee option selected/i);
     }
    }
    assert.deepEqual(await page.evaluate(()=>window.changes),[]);
    assert.deepEqual(urls,[url]);
   }finally{await ctx.close();}
  });
 }
 }finally{await browser.close();}
});
