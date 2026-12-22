'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {Wallet}=require('../wallet-handoff');
const {SiteGate}=require('../site-gate');
const {request}=require('../wallet-once');
const {plan}=require('../wallet-progress');
const {reader}=require('../visual-reader');
const {ModelPort}=require('../model-port');
const {boundary}=require('../defender-boundary');
const {SecretVault}=require('../secret-vault');
const {observe}=require('../visual-control');

test('small lettering is enlarged only after cropping. The original pixels must still match',async()=>{
 const sizes=[],clips=[];
 let shade=0;
 const wc={getZoomFactor:()=>1,capturePage:async clip=>{
  clips.push(clip);
  const bytes=Buffer.alloc(clip.width*clip.height*4);
  for(let i=0;i<bytes.length;i+=8)bytes[i]=255-shade;
  return {getSize:()=>clip,isEmpty:()=>false,toBitmap:()=>bytes,
   resize:size=>{sizes.push(size);return {toPNG:()=>Buffer.from('larger')};}};
 }};
 const result=await observe({wc,rect:[30,60,300,102],current:()=>true,verify:async()=>true,
  read:async png=>{assert.equal(png.toString(),'larger');return 'Venmo';}});
 assert.equal(result.name,'Venmo');
 shade++;
 assert.equal(await result.unchanged(),false);
 assert.deepEqual(sizes,[{width:540,height:84,quality:'best'}]);
 assert.deepEqual(clips,Array(3).fill({x:30,y:60,width:270,height:42}));
});

test('a scan destination can request a review, never an approval or a change of wallet',()=>{
 const page={},tab={},wallet={tab:()=>tab,page:()=>page,manualOnly:()=>false,owner:()=>1};
 for(const [s,provider] of [
  ['Get me to the Google Pay QR screen','Google Pay'],
  ['Take me all the way to the Venmo scan screen','Venmo'],
  ['Donate 34 dollars once with Apple Pay and show the QR code.','Apple Pay']
 ])assert.equal(plan(wallet,s)?.provider,provider,s);
 for(const text of ['do not open Google Pay','why did you click Venmo?', 'Compare Google Pay and Apple Pay QR screens',
  'show the QR for another site','explain how to open a Venmo QR code','inspect Apple Pay only','PayPal scan screen'])
  assert.equal(plan(wallet,text),null,text);
});

if(process.env.ASTER_WALLET_BROWSER==='1')test('actual isolated button images and model transport, simulated decisions',async t=>{
 const {chromium}=require('playwright'),{PNG}=require('pngjs');
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME});
 try{
  const nonPainting=['widget zero input','widget zero iframe','widget hidden iframe','widget hidden artwork'];
  for(const scenario of ['agree','unlabelled','mismatch','occluded','nearby field','overlap','repaint','cancel','stale','blank','image after prompt',
    'widget','widget conflicting aria','widget conflicting svg','widget wrong action','widget private',...nonPainting,'widget visible field',
    'graphic','graphic action conflict','graphic logo only','graphic ambiguous','graphic thumbnail','graphic hidden input',
    'graphic changed','graphic opt out','graphic outside wallet']){
   await t.test(scenario,async()=>{
    const widget=scenario.startsWith('widget');
    const graphic=scenario.startsWith('graphic');
    const provider=widget?'Apple Pay':'Google Pay',host='community.example.test',url='https://'+host+'/checkout?private_session';
    const ctx=await browser.newContext({offline:true});
    try{
     await ctx.route('**/*',r=>r.request().url()===url?r.fulfill({contentType:'text/html',body:
      '<!doctype html><style>button{position:fixed;top:120px;left:50px;width:230px;height:60px;color:white;background:black;font:24px Arial;border:none}</style>'+
      '<input type=password value="secret_fixture"><button type=button class="express-checkout">'+
      (scenario==='unlabelled'?'<svg width="190" height="40"><path fill="white" d="M15 8h140v14H15z"/></svg>':provider)+'</button>'}):r.abort());
     const page=await ctx.newPage();
     await page.goto(url);
     await page.evaluate(async s=>{
      window.actions=0;
      const b=document.querySelector('button');b.onclick=()=>window.actions++;
      if(s.startsWith('graphic')){
       const canvas=document.createElement('canvas');canvas.width=200;canvas.height=40;
       const g=canvas.getContext('2d');
       g.fillStyle='white';g.font='bold 16px Arial';
       g.fillText(s==='graphic logo only'?'Google Pay':(s==='graphic action conflict'?'Pay':'Continue')+' with Google Pay',4,26);
       const img=new Image();img.src=canvas.toDataURL();await img.decode();
       b.removeAttribute('class');b.replaceChildren(img);
       if(s!=='graphic outside wallet'){
        const slot=document.createElement('section');slot.className='express-checkout';
        b.before(slot);slot.appendChild(b);
       }
       if(s==='graphic thumbnail')img.width=32;
       if(s==='graphic ambiguous'){
        const copy=b.cloneNode(true);copy.style.top='190px';b.after(copy);
       }
       if(s==='graphic hidden input')b.insertAdjacentHTML('beforeend','<input type=hidden>');
      }
      if(s.startsWith('widget')){
       const host=document.createElement('apple-pay-button');
       host.setAttribute('type','donate');
       host.style.cssText='display:block;position:fixed;top:120px;left:50px;width:230px;height:60px';
       b.replaceWith(host);
       host.onclick=()=>window.actions++;
       const svgText=s==='widget conflicting svg'?'Donate with Venmo':s==='widget private'?'Account 8231':s==='widget wrong action'?'Subscribe with':'Donate with';
       const name=s==='widget conflicting aria'?'Google Pay':'Apple Pay';
       host.attachShadow({mode:'open'}).innerHTML='<div><button style="width:230px;height:60px;background:black" class="apple-pay-btn black" aria-label="Donate with '+name+'">'+
        '<span><svg aria-hidden="true" width="180" height="38"><defs><style>text{fill:white;font-size:18px}</style></defs>'+
        '<text x="3" y="26">'+svgText+'</text>'+'<path fill="white" d="M135 7h25v20h-25Z"/>'.repeat(60)+'</svg></span></button></div>';
       if(s==='widget hidden artwork'){
        host.shadowRoot.querySelector('button').insertAdjacentHTML('beforeend',
         '<span style="display:none"><svg aria-label="Account 8742"><title>Verification 8742</title></svg></span>');
       }
       if(['widget zero input','widget zero iframe','widget hidden iframe','widget visible field'].includes(s)){
        // The obstruction is inside the crop but invisible to elementFromPoint.
        // Geometry and paint checks must still reject the visible field.
        const other=document.createElement(s.endsWith('iframe')?'iframe':'input');
        if(other.localName==='input')other.value='secret_fixture';
        other.style.cssText='position:fixed;left:90px;top:140px;z-index:8;pointer-events:none;margin:0;border:0;padding:0;'+
         (s.includes('zero')?'width:0;height:0':'width:90px;height:20px');
        if(s==='widget hidden iframe')other.style.visibility='hidden';
        host.after(other);
        const r=other.getBoundingClientRect();
        if(r.left!==90||r.top!==140||r.width*r.height!==(s.includes('zero')?0:1800))throw Error('Invalid test overlap');
       }
      }
      if(s==='blank')b.style.color='black';
      if(s==='occluded')b.insertAdjacentHTML('afterend','<div style="position:fixed;top:120px;left:52px;background:white;width:40px;height:35px">hidden</div>');
      if(s==='overlap'||s==='nearby field')document.querySelector('input').style.cssText='position:fixed;pointer-events:none;z-index:5;left:60px;top:'+(s==='overlap'?126:189)+'px';
     },scenario);
     const session=await ctx.newCDPSession(page);
     const {frameTree}=await session.send('Page.getFrameTree');
     const {executionContextId}=await session.send('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'host'});
     let decisions=0,images=0,reads=0,live=true,raw;
     const buffers=[],log=[];
     const wc=Object.assign(new EventEmitter(),{id:1,mainFrame:{url,frames:[],origin:'https://'+host},getURL:()=>url,
      getZoomFactor:()=>1,isDestroyed:()=>false,isLoadingMainFrame:()=>false,focus(){},isFocused:()=>true,
      async executeJavaScriptInIsolatedWorld(_world,[{code}],gesture){
       const v=await session.send('Runtime.evaluate',{contextId:executionContextId,expression:code,returnByValue:true,userGesture:gesture});
       if(v.exceptionDetails)throw Error(v.exceptionDetails.exception?.description);
       return v.result.value;
      },
      async capturePage(clip){
       images++;
       assert.ok(clip.x>50&&clip.y>120&&clip.x+clip.width<280&&clip.y+clip.height<180);
       const png=await page.screenshot({clip}),bitmap=PNG.sync.read(png).data;
       buffers.push(bitmap);
       return {getSize:()=>clip,isEmpty:()=>false,toPNG(){raw=png;return png;},toBitmap:()=>bitmap};
      }});
     const wallet=new Wallet({tab:()=>wc,owner:()=>1,notices:()=>[],publish(){},
      gate:()=>new SiteGate({list:()=>[host],ask:async()=>false})});
     const p=wallet.page(wc);
     Object.assign(p,{provider,reference:provider,focus:provider,requested:true,status:scenario==='unlabelled'||graphic?'missing':'review'});
     wallet.manualPages.add(wc);
     const repaint=()=>page.evaluate(()=>document.querySelector('button').style.backgroundColor='blue');
     const port=new ModelPort(async(_url,wire)=>{
      const content=JSON.parse(wire.body).messages.at(-1).content;
      const png=Buffer.from(content[0].image_url.url.split(',')[1],'base64');
      assert.deepEqual(png,raw);
      assert.doesNotMatch(wire.body,/secret_fixture|private_session|community\.example/);
      reads++;
      if(scenario==='repaint')await repaint();
      if(scenario==='stale')live=false;
      if(graphic){
       assert.doesNotMatch(wire.body,/Continue/i);
       assert.match(wire.body,/brand\|action/);
      }
      const reply=graphic?provider+(scenario==='graphic logo only'?'':scenario==='graphic action conflict'?'|Pay':'|Continue'):
       scenario==='mismatch'?'Venmo':provider;
      return Response.json({choices:[{finish_reason:'stop',message:{role:'assistant',content:reply}}]});
     });
     port.route={endpoint:'http://127.0.0.1:8081/v1',model:'offline',pref:{},dialect:'openai'};
     port.beforeModel=boundary(new SecretVault()).beforeModel;
     const result=await request(wallet,'click '+provider)({current:()=>live,readButton:scenario==='graphic opt out'?null:reader(port),
      requiredLabel:widget?'donate':graphic?'continue':undefined,activity:m=>log.push(m),confirm:async()=>{
       decisions++;
       if(scenario==='image after prompt')await repaint();
       if(scenario==='graphic changed')await page.evaluate(()=>document.querySelector('img').style.opacity='.3');
       return scenario!=='cancel';
      }});
     const success=['agree','unlabelled','nearby field','widget','graphic',...nonPainting].includes(scenario);
     assert.equal(result.status==='sent',success,result.message);
     assert.equal(await page.evaluate(()=>window.actions),Number(success));
     assert.equal(decisions,Number(success||['cancel','image after prompt','graphic changed'].includes(scenario)));
     assert.equal(reads,Number(graphic?['graphic','graphic action conflict','graphic logo only','graphic changed'].includes(scenario):
      (!widget||success)&&!['overlap','occluded','blank'].includes(scenario)));
     if(['overlap','occluded','widget visible field'].includes(scenario))assert.equal(images,0);
     if(raw)assert.ok(raw.every(b=>b===0));
     assert.ok(buffers.every(b=>b.every(v=>v===0)));
     assert.doesNotMatch(JSON.stringify([log,result]),/secret_fixture|private_session|data:image/);
    }finally{await ctx.close();}
   });
  }
 }finally{await browser.close();}
});
