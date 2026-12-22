'use strict';
// Main process only. The user's words request a desktop review. They never
// confer a reusable permission on the model, a page, or a later task.
const {randomUUID}=require('node:crypto');
const {canonicalProvider,providerKey,walletDefaults,phoneWallets,clickCommand}=require('./wallet-intent');
const {WORLD,reviewProbe}=require('./wallet-locator');
const pixels=require('./visual-control');
const pending=new WeakSet(),history=new WeakMap();
const eligible=status=>['visible','found','review','review-found'].includes(status);
const blocked=(message='The wallet or page changed. I sent no click.')=>({status:'blocked',message});
// Only host-defined categories can reach activity or exported diagnostics.
const imageReason=new Map(Object.entries({
 hidden:'The checkout tab was not visible.',
 missing:'The wallet button disappeared.',
 multiple:'More than one matching button appeared.',
 unavailable:'The button was not accessible on the current tab.',
 disabled:'The wallet button was disabled.',
 changed:'The page or wallet control changed before capture.',
 scanChanged:'I could not rule out an existing scan screen.',
 target:'The target was not a single clickable button.',
 destination:'The form destination failed the site check.',
 size:'The control was not shaped like a wallet button.',
 zoom:'The page was pinch-zoomed.',
 clipped:'Too much of the button was outside the visible tab.',
 complex:'The page had too many controls to check safely.',
 field:'A field or private surface overlapped the button.',
 frame:'A frame overlapped the button.',
 editable:'The target was editable.',
 nested:'The button contained another interactive surface.',
 private:'The button area may include private information.',
 edge:'The edges of the button were obscured.',
 covered:'Another element covered the middle of the button.'
}));

// Runs in the isolated world. Retain node references locally while the
// native dialog is up. An explicit visual check can also return a bounded
// button interior to the host. No field value, DOM string or URL leaves the world.
function check(probe,args,step,activate,interior){
 const [,provider,,origin,lease,deadline,expected]=args;
 const key=Symbol.for('aster.wallet.once'),mark=Symbol.for('aster.wallet.marker');
 const old=globalThis[key];
 const stop=why=>step==='prepare'&&expected?.read?why:'changed';
 if(document.visibilityState!=='visible')return stop('hidden');
 if(step!=='prepare'&&(!old||old.lease!==lease||old.changed||old.doc!==document||
     old.url!==location.href||old.provider!==provider||Date.now()>=deadline))return 'changed';
 if(step==='commit')old.close();
 const scan=probe(...args.slice(0,6),[],[],true,false,'probe');
 if(scan!=='missing')return scan==='scan'||scan==='scan-below'?'scan':stop('scanChanged');
 const status=probe(...args.slice(0,6),[],[],false,true,'prepare',expected?.discover===true);
 if(!['visible','review'].includes(status))return stop(['below','review-below'].includes(status)?'clipped':status);
 const target=globalThis[mark];
 delete globalThis[mark];
 if(!target||target.lease!==lease||target.box||target.url!==location.href||
    target.kind==='visual'&&(!expected?.read||!interior))return 'changed';
 // A new checkout can quote different terms. A matching (or absent)
 // heading never grants permission. An explicit conflict vetoes the click.
 const capped=expected?.capped;
 const foreign=s=>/[€£¥₹₺₩₽₣₱฿]|(?:^|[^a-z])(?:[A-Z]|CA|AU|NZ|HK|SG|NT|MX)\$|\b(?:CAD|AUD|NZD|SGD|HKD|MXN|GBP|EUR|CHF|INR|TRY|CNY|RMB|JPY|BRL|ZAR|SEK|NOK|DKK|TWD|AED|KRW|PLN|IDR|PHP|RUB)\b/i.test(s);
 if(expected){
  let matchedPrice=false;
  if(capped&&(!expected.cents||!expected.once||!expected.verifiedBase&&!expected.checkout))return 'cap-unknown';
  const selectors='h1,h2,h3,[role=heading],output,dt,th'+(capped?',legend,[itemprop="price"],[itemprop="priceCurrency"]':'');
  for(const node of document.querySelectorAll(selectors)){
   if(!node.getClientRects().length||getComputedStyle(node).visibility!=='visible')continue;
   const label=(node.innerText||'').trim().replace(/\s+/g,' ');
   if(capped&&foreign(label))return 'cap-unknown';
   if(!/\b(?:total|amount due|due today|(?:payment|donation|order|gift|contribution) amount)\b/i.test(label)&&
      !(capped&&node.getAttribute('itemprop')==='price'))continue;
   const next=node.nextElementSibling;
   const priceLine=next?.getClientRects().length&&getComputedStyle(next).visibility==='visible'&&
    !next.querySelector('input,textarea,select,[contenteditable]')?(next.innerText||'').trim():'';
   const value=label+' '+(/^(?:dt|th)$/.test(node.localName)||/^(?:\$|USD\s*)\s*[\d,.]+(?:\s+(?:USD|monthly|annually|per month|yearly))?$/i.test(priceLine)?priceLine:'');
   if(capped&&(foreign(value)||/\b(?:weekly|quarterly|subscription|per (?:week|day|year))\b/i.test(value)))return 'cap-unknown';
   if(expected.once&&/\b(?:monthly|recurring|annually|per month|yearly)\b/i.test(value))return 'conflict';
   if(expected.cents)for(const price of value.matchAll(/(?:\$|USD\s*)\s*([\d,]+(?:\.\d+)?)/gi)){
    if(capped&&!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(price[1]))return 'cap-unknown';
    if(Math.round(Number(price[1].replaceAll(',',''))*100)!==expected.cents)return 'conflict';
    matchedPrice=true;
   }
  }
  if(capped&&expected.checkout&&!matchedPrice)return 'cap-unknown';
 }
 const e=target.e;
 // Some SDKs mount a pointer-styled element instead of a semantic button.
 // It must also pass the locator's brand, wording, uniqueness and hit tests.
 const styled=e.matches('div,span')&&getComputedStyle(e).cursor==='pointer'&&
   !e.matches('[role],[tabindex="-1"]')&&!e.querySelector('input,select,textarea,label,[tabindex],[contenteditable]')&&
   !e.closest('label,[contenteditable]')&&!e.shadowRoot;
 if(!(e instanceof HTMLElement)||!e.isConnected||e.isContentEditable||
    e.matches('textarea,select,input:not([type=submit i],[type=image i])')||
    !styled&&!e.matches('button,[role="button" i],apple-pay-button,google-pay-button,venmo-button,label,input[type="image" i],input[type="submit" i]')||
    e.closest('a,iframe,[inert]')||e.querySelector('a,iframe,button,[role="button" i]'))return stop('target');
 const control=e.localName==='label'?e.control:e;
 if(!control||control.matches(':disabled,[aria-disabled="true" i]')||
    control!==e&&(!control.matches('input[type="radio" i]')||control.checked))return stop('disabled');
 const host=e.getRootNode().host;
 const widgets='apple-pay-button,google-pay-button,venmo-button';
 const component=e.matches(widgets)?e:host?.matches(widgets)?host:null;
 let readAction=false;
 if(expected?.label){
  // A branded control must implement the action the user actually named.
  // A nearby wallet logo alone cannot substitute for that control.
  const clean=value=>String(value||'').replace(/\uf8ff/g,' Apple ').normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
  const action=clean(expected.label);
  const brand=value=>clean(value).replace(/[\s-]/g,'').replace(/^gpay$/,'googlepay')===args[0];
  const type=clean(component?.getAttribute('type'));
  const mismatch=step==='prepare'?'action-mismatch':'changed';
  if(type&&type!==action)return mismatch;
  let matched=type===action&&target.kind!=='visual';
  const aria=clean(e.getAttribute('aria-label'));
  const graphic=!!e.querySelector('svg,img')||!!component;
  const fragment=s=>s===''||clean(provider).split(' ').includes(s);
  for(const caption of [clean(e.innerText),aria,clean(component?.getAttribute('aria-label'))]){
   if(!caption||brand(caption))continue;
   if(caption===action){
    if(expected.read)matched=true;
    continue;
   }
   if(expected.read&&graphic&&fragment(caption))continue;
   // A vector logo completes the visible phrase. Require both the
   // component's action and its independent, fully branded accessible name.
   if(type===action&&e.querySelector('svg,img')&&['with','via','using'].some(word=>
      caption===action+' '+word&&aria.startsWith(caption+' ')&&brand(aria.slice(caption.length+1))))continue;
   const pair=/^(.+?) (?:with|via|using|for)(?: (.+))?$/.exec(caption);
   if(!pair||pair[1]!==action||!brand(pair[2])&&!(expected.read&&graphic&&fragment(pair[2]||'')))return mismatch;
   matched=true;
  }
  if(!matched){
   if(!expected.read||!expected.caption||!graphic)return mismatch;
   readAction=true;
  }
 }
 const form=control.form||e.closest('form')||component?.closest('form');
 const action=form?.getAttribute('action')||'';
 const url=new URL(action||location.href,document.baseURI);
 if(url.protocol!=='https:'||url.username||url.password||url.origin!==origin||
    control.hasAttribute('formaction')||control.hasAttribute('formtarget'))return stop('destination');
 const binding=[e,control,form,status,target.kind,readAction,control.type,control.name,url.href,styled,e.id,e.getAttribute('role'),
   form?.getAttribute('method'),form?.getAttribute('target'),e.getAttribute('aria-label')];
 if(component)binding.push(component,component.getAttribute('type'),e.getAttribute('type'),
  component.getAttribute('aria-label'),component.getAttribute('title'),component.shadowRoot);
 let crop;
 if(expected?.read){
  const diagnostic={};
  crop=interior(e,control,diagnostic);
  if(!crop)return stop(diagnostic.reason||'unavailable');
  binding.push(...crop);
 }else if(expected?.visual){
  const r=e.getBoundingClientRect();
  if(r.left<0||r.top<0||r.right>innerWidth||r.bottom>innerHeight||
     r.width<32||r.height<16||r.width>1024||r.height>180||
     e.matches('input')||Array.from(e.querySelectorAll('input')).some(field=>field!==control)||
     e.querySelector('select,textarea,[contenteditable],iframe,object,embed')||
     visualViewport?.scale!==1)return 'unavailable';
  // Exclude border, focus ring and surrounding private form content.
  crop=[Math.ceil(r.left+r.width*.12),Math.ceil(r.top+r.height*.14),
        Math.floor(r.right-r.width*.12),Math.floor(r.bottom-r.height*.14)];
  binding.push(...crop);
 }
 // Scripts can change .value or .checked without firing an event. Compare
 // public setup evidence again inside the very operation that can click.
 const setup=expected?.verifiedBase;
 const scope=setup?document:form;
 const caption=node=>Array.from(new Set([node.getAttribute('aria-label'),...Array.from(node.labels||[],label=>label.innerText)]
  .filter(Boolean).map(s=>s.trim().replace(/\s+/g,' ')))).join(' ');
 const cents=value=>/^\d{1,6}(?:\.\d{1,2})?$/.test(value)?Math.round(Number(value)*100):null;
 let preset=false,fee=false,frequency=false,custom=false,hasCustom=false;
 if(scope)for(const option of scope.querySelectorAll('input[type=checkbox i],input[type=radio i]')){
  if(binding.length>1024)return 'changed';
  binding.push(option,option.form,option.checked,option.disabled,option.name);
  if(!setup)continue;
  const label=caption(option);
  const other=option.type==='radio'&&/^(?:other|custom)(?: amount)?$/i.test(label);
  if(other)hasCustom=true;
  if(!option.checked)continue;
  if(capped&&foreign(label))return 'cap-unknown';
  if(capped&&!expected.fees&&option.type==='checkbox'&&/\b(?:fees?|charges?|costs?|tip|gratuity)\b/i.test(label))return 'cap-unknown';
  binding.push(label,option.value);
  if(option.type==='radio'){
   const price=/^(?:\$|USD\s+)\s*([\d.]+)$/i.exec(label);
   if(price){
    if(preset||cents(price[1])!==expected.base||option.value!=='on'&&cents(option.value)!==expected.base)return 'conflict';
    preset=true;
   }
   if(other)custom=true;
   if(/\b(?:once|one[ -]?(?:time|off)|single)\b/i.test(label))frequency=true;
   if(expected.once&&/\b(?:every (?:month|year|week)|monthly|weekly|recurring|annually|per (?:month|year|week)|yearly)\b/i.test(label))return 'conflict';
  }else if(expected.fees&&/\b(?:fees?|charges?|costs?)\b/i.test(label)){
   const quote=/(?:\$|USD\s+)\s*(\d+(?:\.\d+)?)/i.exec(label);
   if(capped&&!quote)return 'cap-unknown';
   if(fee||quote&&expected.cents&&cents(quote[1])!==expected.cents-expected.base)return 'conflict';
   fee=true;
  }
 }
 if(setup){
  if(expected.fees&&!fee||expected.once&&!frequency||preset&&custom||hasCustom&&!preset&&!custom)return 'conflict';
  if(!preset){
   const amounts=Array.from(document.querySelectorAll('input[type=text i],input[type=number i],input:not([type])')).filter(node=>{
    if(!node.form||!node.getClientRects().length||node.matches(':disabled,[readonly],[is],[role]')||
       !/^(?:off|on)?$/i.test(node.autocomplete))return false;
    const meta=[node.id,node.name,node.placeholder,node.title,caption(node)].join(' ').trim()
     .replace(/([a-z])([A-Z])/g,'$1 $2').replace(/[-_.:]+/g,' ');
    return (/\b(?:amount|contribution|gift|donation|pledge|other|custom)\b/i.test(meta)||
      custom&&!meta&&/^(number|decimal|numeric)$/.test(node.inputMode||node.type))&&
     !/\b(?:code|card|pin|routing|account|bank|iban|credential|password|login|contact|phone|address|zip|postal|name|customer|member|birth|message|comment|note|reference|identifier|fee|fees|tip|tax|total|price|discount|balance|quantity)\b/i.test(meta);
   });
   if(amounts.length!==1||cents(amounts[0].value)!==expected.base)return 'conflict';
   binding.push(amounts[0],amounts[0].form,amounts[0].name);
  }
 }
 if(step==='prepare'){
  old?.close();
  const markChanged=()=>{record.changed=true;};
  const close=()=>{
   for(const name of ['input','change','submit','click'])document.removeEventListener(name,markChanged,true);
   if(globalThis[key]===record)delete globalThis[key];
   clearTimeout(timer);
  };
  const record=globalThis[key]={doc:document,url:location.href,lease,provider,binding,close};
  for(const name of ['input','change','submit','click'])document.addEventListener(name,markChanged,true);
  const timer=setTimeout(close,Math.max(0,deadline-Date.now()));
  return readAction?{crop,readAction}:crop||'ready';
 }
 if(binding.length!==old.binding.length||binding.some((v,i)=>v!==old.binding[i])||Date.now()>=deadline)return 'changed';
 if(step==='verify')return 'ready';
 if(step!=='commit'||!activate)return 'changed';
 activate(e);
 return 'sent';
}
function activate(e){HTMLElement.prototype.click.call(e);}

// Explicit, local check for an empty SDK placeholder. Contrast alone never
// identifies a wallet, proves payment state or authorizes an input.
async function painted(wc,box){
 if(!Array.isArray(box)||box.length!==4||!box.every(n=>Number.isInteger(n)&&n>=0&&n<32768))return false;
 const zoom=wc.getZoomFactor();
 if(!(zoom>0&&zoom<=5))return false;
 const [x,y,right,bottom]=box.map((n,i)=>i<2?Math.ceil(n*zoom):Math.floor(n*zoom));
 const width=right-x,height=bottom-y;
 if(width<12||height<6||width>2048||height>460)return false;
 let timer,bytes;
 try{
  const image=await Promise.race([wc.capturePage({x,y,width,height}),
   new Promise(resolve=>{timer=setTimeout(()=>resolve(null),1800);})]);
  if(!image||image.isEmpty()||zoom!==wc.getZoomFactor())return false;
  const size=image.getSize();
  if(Math.abs(size.width-width)>1||Math.abs(size.height-height)>1)return false;
  const thumb=image.resize({width:96,height:32,quality:'good'});
  const scales=thumb.getScaleFactors?.()||[1];
  const scale=scales.includes(1)?1:scales[0];
  if(!(scale>=0.5&&scale<=5))return false;
  bytes=thumb.toBitmap({scaleFactor:scale});
  const stride=Math.round(96*scale)*4;
  if(bytes.length!==stride*Math.round(32*scale))return false;
  let edges=0;
  for(let i=4;i<bytes.length;i+=4){
   if(i%stride&&Math.abs(bytes[i]-bytes[i-4])+Math.abs(bytes[i+1]-bytes[i-3])+Math.abs(bytes[i+2]-bytes[i-2])>96)edges++;
  }
  return edges>=12*scale;
 }finally{clearTimeout(timer);bytes?.fill(0);}
}

// A command can ask for an image and a desktop review in one turn.
// Resolve pronouns only against a current, host-owned wallet reference.
function action(text){
 const cmd=clickCommand(text);
 if(!cmd)return null;
 const name=cmd.target.replace(/^it \(([^()]+)\)$/i,'$1');
 const reference=/^(?:it|that)$/i.test(name);
 const provider=reference?'':canonicalProvider(name);
 return reference||phoneWallets.includes(provider)?{provider,visual:cmd.visual}:null;
}
function request(wallet,text){
 const cmd=action(text);
 if(!cmd)return null;
 const wc=wallet.tab(),p=wallet.page(wc);
 const provider=cmd.provider||p?.reference;
 if(!p?.owner||!phoneWallets.includes(provider)||!wallet.manualOnly(wc)||!p.requested||
    p.reference!==provider||p.focus!==provider||p.provider!==provider)return null;
 const {id,seq,thread,pageHost:host}=p;
 let used=false;
 return async({current,confirm,arm,activity,preapproved,capped,settle,capDenial,charge,tracked=false,terms,checkoutTerms,requiredLabel,visual=cmd.visual,inspectOnly=false,readButton})=>{
  if(used||pending.has(wc))return blocked('This review is no longer active. No additional click was sent.');
  used=true;
  const valid=()=>current()&&!wc.isDestroyed()&&wc===wallet.tab()&&wallet.page(wc)===p&&
    wc.mainFrame.url===p.url&&!wc.isLoadingMainFrame?.()&&wallet.manualOnly(wc)&&p.owner===wallet.owner()&&
    p.id===id&&p.seq===seq&&p.thread===thread&&p.provider===provider&&p.reference===provider&&p.focus===provider;
  if(!valid())return blocked();
  if(wallet.focusPopup?.(wc,provider))return blocked('The '+provider+' window is already open. I brought it forward without another click.');
  const existing=history.get(wc)?.get(provider);
  if(existing)return blocked(existing.message+' No additional click was sent.');
  const scan={status:'scan',message:'A scan graphic labeled '+provider+' is already present. Check the details on your phone. I sent no click.'};
  if(['scan','scan-found'].includes(p.status))return scan;
  const discover=!!readButton&&(p.status==='missing'||!!checkoutTerms);
  if(!eligible(p.status)&&!(discover&&p.status==='missing')||p.popupBlocked)return blocked('I could not isolate one active '+provider+' button. I sent no click.');
  pending.add(wc);
  // Allow time for a person to review. Only commit receives user activation,
  // with its own short execution deadline and a final synchronous recheck.
  const deadline=Date.now()+5*60*1000,lease=randomUUID();
  const expired=()=>blocked('The five-minute desktop review expired. I sent no click. Ask again for a fresh review.');
  const lostFocus=()=>blocked('The merchant tab did not regain focus after confirmation. I sent no click.');
  const changed=()=>blocked('The button, form or a selection changed during review. I sent no click.');
  const args=[providerKey(provider),provider,walletDefaults.map(providerKey),new URL(p.url).origin,lease,deadline];
  const expected=checkoutTerms||terms;
  if(expected||requiredLabel||visual||readButton||capped?.())args.push({once:expected?.once===true,cents:expected?.cents,base:expected?.base,fees:expected?.fees,
   capped:capped?.()===true,checkout:!!checkoutTerms,
   verifiedBase:!checkoutTerms&&terms?.verifiedBase===true,label:requiredLabel,visual,read:!!readButton,discover,
   caption:typeof readButton?.caption==='function'});
  const conflict=()=>({...blocked(checkoutTerms?'The new checkout showed conflicting payment terms. I left it open and sent no additional click.':
    'The live payment details no longer match the setup. I sent no click. Recheck the amount, fee and frequency.'),conflict:true});
  const unknown=()=>blocked('I could not verify a one-time USD amount including fees against your wallet cap.'+
   (checkoutTerms?' I sent no further click.':' I sent no wallet click.'));
  const run=async step=>{
   const commit=step==='commit';
   if(commit)args[5]=Math.min(deadline,Date.now()+2000);
   const code='('+check.toString()+')('+reviewProbe.toString()+','+JSON.stringify(args)+','+JSON.stringify(step)+','+(commit?activate.toString():'null')+','+(readButton?pixels.interior.toString():'null')+')';
   let timer;
   try{return await Promise.race([wc.executeJavaScriptInIsolatedWorld(WORLD,[{code}],commit),
    new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Timeout')),2500);})]);}
   finally{clearTimeout(timer);}
  };
  let cleanup,stopWatch,attempted=false,sent=false,visualProof;
  try{
   let result=await run('prepare');
   // A frame grant can return before the layout has settled. Recheck
   // geometry only, before any capture, review, or dispatch. Never replay.
   if(valid()&&readButton&&checkoutTerms&&['clipped','size','edge','covered','hidden','unavailable'].includes(result)){
    activity?.(imageReason.get(result)+' Rechecking the visible checkout once. No click sent.');
    await new Promise(done=>setTimeout(done,350));
    if(!valid())return blocked();
    result=await run('prepare');
   }
   if(!valid())return blocked();
   if(result==='cap-unknown')return unknown();
   if(result==='conflict')return conflict();
   if(result==='scan')return scan;
   if(result==='action-mismatch')return blocked('The control did not match the requested "'+requiredLabel+'" action. I sent no click.');
   if(readButton){
    const rect=result?.readAction?result.crop:result;
    if(!Array.isArray(rect))return blocked((imageReason.get(result)||imageReason.get('unavailable'))+' No image went to the model. I sent no click.');
    activity?.('Checking a '+(rect[2]-rect[0])+' x '+(rect[3]-rect[1])+' crop inside the visible button.');
    const read=result.readAction?(png,current)=>readButton.caption(png,current,requiredLabel):readButton;
    visualProof=await pixels.observe({wc,rect,current:valid,verify:async()=>await run('verify')==='ready',read,activity});
    if(!valid()||visualProof.name==='stale')return changed();
    if(visualProof.name==='capture')return blocked('The visible button image was blank or capture failed. No image went to the model. I sent no click.');
    if(visualProof.name==='unavailable')return blocked('I could not read the button with the connected local vision model. I sent no click.');
    if(visualProof.name!==provider)return blocked('The local vision model could not confirm the requested '+provider+
     (result.readAction?' action':' control')+'. I sent no click.');
    if(discover)p.status='review';
    activity?.('Local vision identified '+provider+' on the current button. Rechecked the image and page.');
   }else if(visual){
    const seen=await painted(wc,result).catch(()=>false);
    if(!seen||!valid()||await run('verify')!=='ready'||!valid())
     return blocked('The '+provider+' button looked blank, changed or could not be captured. I sent no click.');
    activity?.('Checked the button image locally. Visible detail found. No image saved or shared.');
   }else if(result!=='ready')return blocked('I could not verify a single visible '+provider+' button. I sent no click.');
   if(inspectOnly)return {status:'gateway',message:'I found a separate '+provider+' control and checked its image locally. Say "continue" to review it.'};
   const signed=preapproved?.()===true;
   if(!signed)activity?.('Waiting for desktop confirmation of one '+provider+' click on '+host+'. Review expires in five minutes.');
   const start=Date.now();
  if(await confirm({provider,host,...(capped?.()?{charge,terms:expected}:{}),...(expected?.cents?{cents:expected.cents,once:expected.once===true}:{})})!==true)
    return capDenial?.()?blocked(capDenial()):{status:'cancelled',message:'Cancelled. I sent no wallet click.'};
   if(Date.now()>=deadline)return expired();
   if(!valid())return blocked();
   activity?.((signed||preapproved?.()?'':'Desktop confirmation received after '+Math.round((Date.now()-start)/1000)+'s. ')+
    'Rechecking the form and '+provider+' control.');
   wc.focus();
   for(let i=0;i<30&&valid()&&!wc.isFocused();i++)await new Promise(done=>setTimeout(done,40));
   if(Date.now()>=deadline)return expired();
   if(!valid())return blocked();
   if(!wc.isFocused())return lostFocus();
   const checked=await run('verify');
   if(checked==='cap-unknown')return unknown();
   if(checked==='conflict')return conflict();
   if(checked==='scan')return scan;
   if(Date.now()>=deadline)return expired();
   if(!valid())return blocked();
   if(!wc.isFocused())return lostFocus();
   if(checked!=='ready')return changed();
   if(visualProof&&(!await visualProof.unchanged()||!valid()))return changed();
   cleanup=arm?.(wc,valid);
   if(tracked)require('./private-surface').protectScanView(wc);
   else stopWatch=wallet.followInput?.(wc,current);
   if(Date.now()>=deadline)return expired();
   if(!valid())return blocked();
   if(!wc.isFocused())return lostFocus();
   attempted=true;
   const receipt=await run('commit');
   if(receipt==='cap-unknown'){attempted=false;return unknown();}
   if(receipt==='conflict'){attempted=false;return conflict();}
   if(['changed','scan','unavailable'].includes(receipt)){attempted=false;return receipt==='scan'?scan:changed();}
   sent=receipt==='sent';
  }catch{
   if(!attempted)return blocked('The desktop review could not finish. I sent no click.');
  }finally{
   pending.delete(wc);
   settle?.(charge,attempted);
   cleanup?.(sent);
   if(!attempted)stopWatch?.();
   if(!attempted&&!wc.isDestroyed()&&wc.mainFrame===p.frame){
    const code='(()=>{const r=globalThis[Symbol.for("aster.wallet.once")];if(r?.lease==='+JSON.stringify(lease)+')r.close();})()';
    try{void wc.executeJavaScriptInIsolatedWorld(WORLD,[{code}],false).catch(()=>{});}catch{}
   }
  }
  const receipt={provider,status:sent?'sent':'unknown',message:sent?
   'I clicked '+provider+' once on '+host+'. Check the site or wallet for the result. Payment and QR display are unverified.':
   'I lost contact during the '+provider+' click. It may have gone through. Check the site or wallet before continuing. I will not retry.'};
  if(!history.has(wc)){
   history.set(wc,new Map());
   wc.once('did-navigate',()=>history.delete(wc));
  }
  history.get(wc).set(provider,receipt);
  p.lastDispatch=receipt;
  if(!wc.isDestroyed()&&wallet.page(wc)===p)wallet.refresh();
  return receipt;
 };
}
// A leading or trailing standalone instruction follows this task only.
// Parse it separately so "click once" cannot change the payment frequency.
function plan(wallet,text,goal){
 if(typeof text!=='string'||text.length>4000)return null;
 const direct=request(wallet,text);
 if(direct)return {direct};
 const cmd=action(text);
 const parsed=require('./wallet-intent').reviewInstruction(cmd?.provider?'click '+cmd.provider:text)||goal;
 if(!parsed||!wallet.owner())return null;
 const {provider,task,single}=parsed;
 const owner=wallet.owner(),tab=wallet.tab(),start=single?wallet.page(tab):null;
 let used=false;
 return {task,provider,review(reply,options){
  if(used||owner!==wallet.owner()||!options.current()||reply.provider!==provider||
     !(eligible(reply.status)&&reply.reachedWallet||options.readButton&&reply.status==='missing')||!reply.paymentId)return null;
  const wc=wallet.tab(),page=wallet.page(wc);
  if(!page||page.id!==reply.paymentId||single&&(!start||wc!==tab||page!==start))return null;
  used=true;
  return request(wallet,'click '+provider)?.({...options,visual:cmd?.visual||options.visual});
 }};
}
module.exports={action,request,plan};
