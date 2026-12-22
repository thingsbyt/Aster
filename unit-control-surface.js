'use strict';

const {AsyncLocalStorage}=require('node:async_hooks');
const {randomUUID}=require('node:crypto');
const {cartSurface}=require('./browser-pursuit');
const {financialAction}=require('./payment-risk');
const {controlDocument}=require('./unit-control-dom');
const {cartRowProof}=require('./cart-row');
const {ControlLookupMiss}=require('./unit-visual-recovery');
const {autoApproveSiteAction}=require('./site-actions');
const feeOption=Symbol('public fee choice'),feeAmount=Symbol('requested base amount'),feePoint=Symbol('public checkbox position');
const visualRetry=Symbol('host visual retry');
const unitTools=new AsyncLocalStorage(); // available only down the Unit -> host tool call chain
const WORLD=1054;
const text=(s,n)=>typeof s==='string'&&!!s.trim()&&s.length<=n&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(s);
const norm=s=>String(s??'').trim().replace(/\s+/gu,' ').toLowerCase();
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function intentError(kind,detail){const err=kind==='not-found'?new ControlLookupMiss(detail):new Error(detail);err.unitControlKind=kind;return err;}
function answer(result){
  if(!result||typeof result!=='object')throw Error('No reliable browser observation was returned.');
  if(result.failure==='not-found'||result.failure==='intent-conflict'||result.failure==='stale')throw intentError(result.failure==='stale'?'intent-conflict':result.failure,result.message);
  if(result.failure)throw Object.assign(Error(result.message||'The requested input was refused.'),{exactProtected:result.exactProtected===true,controlRefusal:['disabled','protected','obscured'].includes(result.refusal)?result.refusal:'changed'});
  return result;
}
function parseClick(args){
  if(!text(args?.expected_label,150)||(args.number!==undefined&&(!Number.isSafeInteger(args.number)||args.number<1)))throw Error('An exact control name and an optional positive number are required.');
  const v=args.verify;if(v!==undefined && (!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!['label','value'].includes(k))||!text(v.label,150)||!text(v.value,100)))throw Error('Verification needs one named control and a bounded, exact value.');
  // Copy only declared strings/number; no renderer selector, script, status, result,
  // scope, URL, grant or receipt is accepted from the model.
  return {expected_label:args.expected_label,number:args.number,verify:v?{label:v.label,value:v.value}:null};
}
async function bounded(promise,ms){let timer;try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('The browser did not answer within the observation window.')),ms);})]);}finally{clearTimeout(timer);}}
async function evaluate(wc,op,args){
  const code='('+controlDocument.toString()+')('+JSON.stringify(op)+','+JSON.stringify(args)+','+cartRowProof.toString()+','+financialAction.toString()+')';
  // A private world, no page-overridden DOM methods, no user gesture elevation.
  return bounded(wc.executeJavaScriptInIsolatedWorld(WORLD,[{code}],false),op==='dispatch'?1800:2000);
}
const sameView=(a,b)=>a.wc===b.wc&&a.view===b.view&&a.preview===b.preview;
const emptyPage=url=>({notice:'Only the prior approved page identity is available; no current display was verified.',title:'',url,text:'',offset:0,total:0,nextOffset:null,links:[],images:[],controls:[],fields:[],selects:[],control_scope:{kind:'unavailable',label:'',total:0,truncated:false}});

class UnitControlSession {
  constructor({current,location,destinations,domains,review,capture,activity,wait=sleep,renderer=evaluate,inspectSurface,guardChoices=false}){
    Object.assign(this,{current,location,destinations,domains,review,capture,activity,wait,renderer,guardChoices});
    if(inspectSurface)this.renderer=async(wc,op,args)=>{
      if(['read','prepare','dispatch','probe','landmarks','amount'].includes(op))await inspectSurface(wc,{merchantDOM:op!=='landmarks',input:op==='prepare'||op==='dispatch'});
      return renderer(wc,op,args);
    };
    this.restrictedInputs=new WeakSet();this.run=randomUUID();this.reading=null;this.watch=null;
  }
  invoke(fn){return unitTools.run(this,fn);}
  here(){if(!this.current())throw Error('The task was stopped or redirected. No further input is permitted.');const p=this.location();if(!p?.wc||p.wc.isDestroyed()||!p.url)throw Error('No permitted current page is available.');return p;}
  assert(p,{url=true,ready=false}={}){const now=this.here();if(!sameView(p,now))throw Error('The active browser view changed. No further input is permitted.');if(url&&now.url!==p.url)throw intentError('intent-conflict','The source URL changed. Read the current page before choosing a control.');if(ready&&now.wc.isLoadingMainFrame?.())throw Error('Navigation is in progress. No input was sent.');return now;}
  watchPage(wc){
    if(this.watch?.wc===wc)return this.watch;
    this.detach();let epoch=0;const moved=(details,_url,_same,isMain)=>{if((details?.isMainFrame??isMain)!==false)epoch++;};
    this.watch={wc,get epoch(){return epoch;},moved};wc.on?.('did-start-navigation',moved);wc.on?.('render-process-gone',moved);return this.watch;
  }
  detach(){const w=this.watch;if(w){w.wc.removeListener?.('did-start-navigation',w.moved);w.wc.removeListener?.('render-process-gone',w.moved);}this.watch=null;this.reading=null;}
  async read(offset=0,query){
    if(!Number.isInteger(offset)||offset<0||offset>1000000||(query!==undefined&&!text(query,150)))throw Error('Choose a valid page offset and an optional short literal control name.');
    let initialView=null;
    for(let attempt=0;attempt<2;attempt++){
      const p=this.here();
      if(!initialView)initialView=p;
      else if(!sameView(initialView,p))throw Error('The active browser view changed. No further input is permitted.');
      const key=randomUUID(),watch=this.watchPage(p.wc),epoch=watch.epoch;this.reading=null;
      // No shared main-world fallback. A stale read never updates executable numbers.
      const raw=await this.renderer(p.wc,'read',{run:this.run,key,url:p.url,offset,query,...(this.guardChoices&&!p.preview?{guardChoices:true}:{})});
      let urlChanged=false;
      try{this.assert(p);}catch(err){
        if(err?.unitControlKind==='intent-conflict')urlChanged=true;
        else throw err;
      }
      const raced=urlChanged||watch.epoch!==epoch||raw?.failure==='stale'||(raw&&!raw.failure&&raw.url!==p.url);
      if(raced&&attempt===0){
        await this.wait(250);
        let waited=0;
        let now=this.here();
        if(!sameView(initialView,now))throw Error('The active browser view changed. No further input is permitted.');
        while(now.wc.isLoadingMainFrame?.()&&waited<1500){
          await this.wait(250);waited+=250;
          now=this.here();
          if(!sameView(initialView,now))throw Error('The active browser view changed. No further input is permitted.');
        }
        continue;
      }
      if(raced||!raw||raw.failure||raw.url!==p.url||!Array.isArray(raw.controls)||!raw.control_scope)throw Error('The current page could not be read safely.');
      this.reading={p,key,watch,epoch,cart:cartSurface(raw),names:new Set(raw.controls.filter(c=>!c.disabled).map(c=>norm(c.text)))};return raw;
    }
    throw Error('The current page could not be read safely.');
  }
  // This host-only comparison never returns a field value, even on a mismatch.
  async amountEvidence(cents){
    const reading=this.reading,unknown={status:'unknown'};
    if(!this.guardChoices||!reading||!Number.isSafeInteger(cents)||cents<=0||cents>99999999)return unknown;
    const {p,key,watch,epoch}=reading;
    if(p.preview||!/^https:\/\//i.test(p.url)||require('./private-surface').restricted(p.url))return unknown;
    const stale=()=>this.reading!==reading||watch.epoch!==epoch;
    try{
      this.assert(p,{ready:true});if(stale())return unknown;
      const result=await this.renderer(p.wc,'amount',{run:this.run,key,url:p.url,cents});
      this.assert(p,{ready:true});
      if(stale()||!['matched','blank','mismatch'].includes(result?.status))return unknown;
      const {status,number,other}=result;
      if((status==='mismatch'||status==='blank')&&Number.isSafeInteger(other?.number)&&other.number>0&&
         /^(?:other|custom)(?: amount)?$/i.test(other.expected_label)&&reading.names.has(norm(other.expected_label)))
        return {status,other:{number:other.number,expected_label:other.expected_label,...(other.exposed===true?{exposed:true}:{})}};
      return Number.isSafeInteger(number)&&number>0&&number<=30?{status,number}:{status};
    }catch{return unknown;}
  }
  async publicDestination(wc,url,link){
    // On a mixed surface never dispatch a page-world link handler. Require
    // the same visible, public destination in a fresh isolated reading.
    const p=this.here(),before=this.reading;
    const stale=()=>intentError('intent-conflict','The link changed. Read the current controls again. No input was sent.');
    if(!before||p.wc!==wc||p.url!==url||p.preview||!sameView(before.p,p)||before.p.url!==url||before.watch.epoch!==before.epoch)throw stale();
    const dest=new URL(link.href);
    if(dest.protocol!=='https:'||dest.origin!==new URL(url).origin||dest.username||dest.password||
      require('./private-surface').restricted(dest.href))throw Error('This link needs a separate permitted public destination. No click was sent.');
    const fresh=await this.read(0);
    this.assert(p,{ready:true});
    if(before.watch.epoch!==before.epoch||!fresh.links?.some(a=>a.href===link.href&&a.text===link.text))throw stale();
    this.destinations(p,[dest.href]);
    return dest.href;
  }
  async landmarks(wc,url,{width,height}){
  if(![width,height].every(n=>Number.isSafeInteger(n)&&n>0&&n<=16384))return null;
  const p=this.here();
  if(p.wc!==wc||p.url!==url||p.preview)return null;
  const watch=this.watchPage(wc),epoch=watch.epoch;
  this.visual=null;
  const reading=this.reading;
  this.feeVisual=null;
  const hints=await this.renderer(wc,'landmarks',{run:this.run,url,width,height,key:reading?.key,focusLabel:this.duplicateLabel,guardChoices:this.guardChoices===true});
  this.assert(p,{ready:true});
  if(watch.epoch!==epoch||!Array.isArray(hints?.labels)||!hints.labels.length)return null;
  if(hints.fee&&this.guardChoices&&reading&&reading===this.reading&&reading.watch===watch&&reading.epoch===epoch&&
     sameView(p,reading.p)&&reading.p.url===url)this.feeVisual={reading,box:hints.fee,width,height,until:Date.now()+30000};
  if(hints.choice&&reading&&reading===this.reading&&reading.epoch===epoch&&
    reading.watch===watch&&sameView(p,reading.p)&&reading.p.url===url&&this.duplicateLabel&&
    norm(hints.choice.label)===norm(this.duplicateLabel)){
    this.visual={reading,choice:{...hints.choice,width,height,until:Date.now()+60000}};
  }
  return {scope:hints.scope,labels:hints.labels,...(this.visual?{choice:hints.choice}:{})};
 }
 resolveFeePoint(args,choice,image){
  const frame=this.feeVisual;
  if(!frame||frame.reading!==this.reading||frame.reading.watch.epoch!==frame.reading.epoch||
     Date.now()>frame.until||args?.action!=='click'||!Number.isInteger(args.x)||!Number.isInteger(args.y)||
     image?.width!==frame.width||image?.height!==frame.height||!choice?.native||frame.box.number!==choice.number)return null;
  const {x,y}=args,{box,width,height,until}=frame;
  if(x+.5<box.left||y+.5<box.top||x+.5>=box.right||y+.5>=box.bottom)return null;
  return {number:box.number,x,y,width,height,until};
 }
 async click(args,snapshot){
    const request=parseClick(args),p=this.here(),hadReading=!!this.reading;
    if(!hadReading)await this.read(0); // genuine initial miss may request a safety-screened observation
    const reading=this.reading;
    if(!reading||!sameView(reading.p,p)||reading.p.url!==p.url)throw intentError('intent-conflict','The tab or source URL changed since observation. Read it again.');
    const call={run:this.run,key:reading.key,url:p.url,token:randomUUID(),...request};
    if(args[feeOption]===true&&this.guardChoices&&!p.preview&&hadReading){
      if(!Number.isSafeInteger(args[feeAmount])||args[feeAmount]<=0||args[feeAmount]>99999999)
        throw intentError('intent-conflict','The requested amount needs verification before selecting a fee.');
      call.feeOption=true;call.cents=args[feeAmount];
      if(args[feePoint])call.feePoint=args[feePoint];
    }
    this.feeVisual=null;
    const visual=this.visual;
    this.visual=null;this.duplicateLabel=null;
    if(args[visualRetry]){
      const choice=visual?.choice;
      if(!choice||visual.reading!==reading||Date.now()>choice.until||request.verify||
        norm(choice.label)!==norm(request.expected_label)||choice.number!==request.number||
        choice.x!==args[visualRetry].x||choice.y!==args[visualRetry].y)
        throw intentError('intent-conflict','That visual match expired. Inspect the current view. No input was sent.');
      call.visualChoice=choice;
    }
    const guard=()=>{this.assert(p,{ready:true});if(this.reading!==reading||reading.watch.epoch!==reading.epoch)throw intentError('intent-conflict','The surface was read again during this action. No input was sent.');};
    guard();const prepared=await this.renderer(p.wc,'prepare',call);guard();
    if(prepared?.failure==='intent-conflict'&&prepared.ambiguous===true&&!p.preview&&!request.verify&&!call.visualChoice){
      this.duplicateLabel=request.expected_label;
      const err=intentError('intent-conflict',prepared.message);
      err.unitAmbiguous=true;
      throw err;
    }
    if(prepared?.failure==='policy')this.restrictedInputs.add(p.wc);
    const info=answer(prepared);
    if(!hadReading&&request.number!==undefined)throw intentError('intent-conflict','No numbered reading existed for this action. Read the current controls first.');
    if(!!info.feeOption!==!!call.feeOption)throw Error('Fee option changed. No input was sent.');
    const exactPrimary=text(info.target,150)&&norm(info.target)===norm(request.expected_label);
    const exactVisibleAlias=!exactPrimary&&text(info.target,150)&&text(info.visibleText,150)&&norm(info.visibleText)===norm(request.expected_label);
    if(!exactPrimary&&!exactVisibleAlias)throw Error('The browser did not establish the exact target name.');
    const aliasField=exactVisibleAlias?{alias:info.visibleText}:{};
    const targets=[...new Set([info.formTarget,info.href].filter(u=>u!=null))];
    // Refuse old inspector results that used to allow a payment button after a prompt.
    if(info.requiresExplicitApproval){this.restrictedInputs.add(p.wc);throw Object.assign(Error('Use the merchant control yourself. No input was sent.'),{controlRefusal:'protected'});}
    const check=()=>{guard();this.destinations(p,targets);};
    const auto=()=>!reading.cart&&(p.preview?targets.every(u=>new URL(u).protocol==='fieldwork-preview:'&&new URL(u).host==='project'):autoApproveSiteAction(p.url,this.domains())&&targets.every(u=>autoApproveSiteAction(p.url,this.domains(),u)));
    check();const automatic=auto();
    if(!automatic){
      this.activity?.('Requesting approval to click "'+info.target+'"');
      if(!await this.review(info.target,p.url,targets,info.feeOption?{feeOption:true}:reading.cart?{cartReview:true}:{})){this.restrictedInputs.add(p.wc);return 'The user did not approve this click. No input was sent.';}
    }
    else this.activity?.('Automatically approved on-site click: '+info.target);
    check();await this.capture?.(p,info.target,info.point);check();
    if(automatic&&!auto())throw Error('Site action permission changed. No input was sent.');
    // No awaits between the last host policy/owner check and the private renderer
    // dispatch; its own short-lived one-use grant rechecks document/surface/node/form.
    let sent;try{sent=await this.renderer(p.wc,'dispatch',{...call,until:Date.now()+650});}
    catch{return JSON.stringify({...emptyPage(p.url),unit_action:{target:info.target,...aliasField,expected:request.verify,status:'unverified',actual:null}});}
    if(sent?.failure==='policy')this.restrictedInputs.add(p.wc);
    answer(sent);if(sent.sent!==true)throw Error('The browser did not confirm dispatch. No retry was made.');
    let status=request.verify?'unverified':'dispatched',actual=null,ok=false;
    try{
      // Bounded read-only settling; one input only. The final two samples must agree.
      // Navigation can produce a fresh page, but never a match on a substituted field.
      if(!request.verify){
        await this.wait(220);
        let now=this.assert(p,{url:false});
        if(!now.wc.isLoadingMainFrame?.()&&now.url===p.url&&reading.watch.epoch===reading.epoch){
          await this.wait(240);
          now=this.assert(p,{url:false});
        }
        let waited=0;
        while(now.wc.isLoadingMainFrame?.()&&waited<4500){
          await this.wait(250);waited+=250;
          now=this.assert(p,{url:false});
        }
        if(now.url!==p.url||reading.watch.epoch!==reading.epoch)await this.wait(300);
      }else{
        const waits=[60,110,170,240,330,420];
        let streak=0,lastValue=null;
        for(const delay of waits){await this.wait(delay);const now=this.assert(p,{url:false});
          if(now.wc.isLoadingMainFrame?.()){streak=0;actual=null;continue;}
          if(now.url!==p.url)break;
          const sample=await this.renderer(p.wc,'probe',call);
          if(!sample||sample.failure||this.assert(p,{url:false}).url!==p.url||reading.watch.epoch!==reading.epoch){actual=null;streak=0;break;}
          actual=text(sample.actual,150)?sample.actual:null;
          const matched=sample.changedMatch===true&&actual!==null&&norm(actual)===norm(request.verify.value);
          streak=matched?(lastValue===actual?streak+1:1):0;lastValue=actual;
          if(streak>=2){ok=true;break;}
        }
      }
      const now=this.assert(p,{url:false});if(now.wc.isLoadingMainFrame?.())throw Error('Navigation is still in progress.');
      const page=JSON.parse(await snapshot());this.assert(now);
      // Take the decisive evidence *after* the final page snapshot too. A temporary
      // change, a different document, or a replacement node does not earn credit.
      if(request.verify&&now.url===p.url&&reading.watch.epoch===reading.epoch){const final=await this.renderer(p.wc,'probe',call);this.assert(now);actual=text(final?.actual,150)?final.actual:null;ok=ok&&!!final?.changedMatch&&reading.watch.epoch===reading.epoch&&norm(actual)===norm(request.verify.value);}
      else {ok=false;actual=null;}
      if(ok)status='observed';
      // Expose changes as indices only. These are observations, never authorizations.
      const delta={};
      if(!request.verify&&now.url===p.url&&reading.watch.epoch===reading.epoch&&Array.isArray(page.controls)){
        const added=page.controls.filter(c=>!c.disabled&&!reading.names.has(norm(c.text))).map(c=>c.number).filter(Number.isSafeInteger);
        if(added.length&&added.length<=5)delta.new_controls=added;
        if(page.controls.some(c=>c.disabled&&norm(c.text)===norm(info.target)))delta.target_disabled=true;
      }
      return JSON.stringify({...page,unit_action:{target:info.target,...aliasField,expected:request.verify,status,actual,...delta}});
    }catch{return JSON.stringify({...emptyPage(p.url),unit_action:{target:info.target,...aliasField,expected:request.verify,status,actual:null}});}
  }
}
function resolveSelectOptionTarget({ number, option, lastSelects, lastPage, currentUrl }) {
  if (!lastPage || lastPage !== currentUrl) {
    throw new ControlLookupMiss('The page URL changed since the last read. Call browse(action="read_page") before calling select_option.');
  }
  const menus = Array.isArray(lastSelects) ? lastSelects : [];
  if (menus.length === 0) {
    throw new ControlLookupMiss('This page currently has 0 visible native <select> menus. Custom dropdowns, quantity pickers, and filters are controls, not native selects—call browse(action="read_page", query=...) and use click_control with the exact visible label instead.');
  }
  const validList = menus.slice(0, 8).map((m, i) => `${i + 1}: ${JSON.stringify(m.label || 'Select menu')}`).join(', ');
  let n;
  if (number === undefined || number === null) {
    if (menus.length === 1) {
      n = 1;
    } else {
      throw new ControlLookupMiss(`This page has ${menus.length} native <select> menus; pass integer "number". Valid menus: ${validList}.`);
    }
  } else if (!Number.isInteger(number) || number < 1 || number > menus.length) {
    throw new ControlLookupMiss(`Invalid select menu number ${number}; valid menus on this page: ${validList}.`);
  } else {
    n = number;
  }
  const menu = menus[n - 1];
  const opts = Array.isArray(menu.options) ? menu.options : [];
  const item = opts.find(x => x.number === option);
  if (!item || item.disabled) {
    const avail = opts.filter(x => !x.disabled).slice(0, 10).map(x => `${x.number}: ${JSON.stringify(x.text)}`).join(', ');
    throw new Error(`Option ${option} is not available in "${menu.label || 'Select menu'}". Available options: ${avail || 'none'}.`);
  }
  return { number: n, menu, item };
}
function resolveFillFieldTarget({ number, expected_label, lastFields, lastPage, currentUrl }) {
  if (!lastPage || lastPage !== currentUrl) {
    throw new Error('The page URL changed; call read_page before selecting a field.');
  }
  const fields = Array.isArray(lastFields) ? lastFields : [];
  if (fields.length === 0) {
    throw new Error('This page currently has 0 visible text fields. Click a visible Search/filter trigger control (such as a dialog button) or use search_site, then call read_page again.');
  }
  const validList = fields.slice(0, 8).map((f, i) => `${i + 1}: ${JSON.stringify(f.label || 'Text field')}`).join(', ');
  let n;
  if (number === undefined || number === null) {
    if (typeof expected_label === 'string' && expected_label.trim()) {
      const wanted = norm(expected_label);
      const exact = fields
        .map((f, i) => ({ f, num: i + 1 }))
        .filter(({ f }) => norm(f.label) === wanted);
      if (exact.length === 1) {
        n = exact[0].num;
      } else {
        throw new Error(`No unique text field matched ${JSON.stringify(expected_label)}; valid visible fields on this page: ${validList}.`);
      }
    } else if (fields.length === 1) {
      n = 1;
    } else {
      throw new Error(`This page has ${fields.length} visible text fields; pass integer "number" (or exact "expected_label"). Valid fields: ${validList}.`);
    }
  } else if (!Number.isInteger(number) || number < 1 || number > fields.length) {
    throw new Error(`Invalid field number ${number}; valid visible field numbers on this page are 1..${fields.length} (${validList}). Call read_page to inspect available fields.`);
  } else {
    n = number;
  }
  const field = fields[n - 1];
  if (typeof expected_label === 'string' && expected_label.trim() && norm(field.label || '') !== norm(expected_label)) {
    const e = new Error('Field number and label disagree. Re-read the page and choose the intended field by exact label. Available: ' + validList);
    e.unitControlKind = 'intent-conflict';
    throw e;
  }
  return { number: n, field };
}
module.exports={feeOption,feeAmount,feePoint,visualRetry,UnitControlSession,currentUnitControls:()=>unitTools.getStore(),WORLD,resolveSelectOptionTarget,resolveFillFieldTarget};
