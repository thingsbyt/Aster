'use strict';
// Plan public setup from the user's request and isolated host evidence.
// All edits still go through the ordinary browser and permission checks.
const {preparation,intent}=require('./wallet-intent');
const norm=s=>String(s||'').toLowerCase().replace(/\u2019/g,"'").replace(/\s+/g,' ').trim();
const cost=/\b(?:fees?|processing costs?|transaction costs?|processing charges?|transaction charges?|charges?)\b/;
const include=/\b(?:add|cover|include|pay|take on|absorb|offset|pick up)\b.{0,92}\b(?:fees?|charges?|costs?)\b/;
const negative=/\b(?:no|without|skip|avoid|don't|do not|never|exclude)\b.{0,54}\b(?:fees?|charges?|costs?)\b/;
const once=/\b(?:once|one[ -]?(?:time|off)|single (?:gift|payment|donation|contribution))\b/;
const recurring=/\b(?:every (?:month|year|week)|monthly|weekly|yearly|recurring|annually|per (?:month|year|week))\b|\/(?:mo|month|year)\b/;
const feeLabel=s=>include.test(s)||cost.test(s)&&/\b(?:processing|transaction|extra|plus)\b/.test(s);
const optIn=s=>include.test(s)&&!negative.test(s)&&!recurring.test(s)&&
 !/\b(?:not|waive|remove|decline|cancel|subscribe|agree|terms|authorize|authorise|approve|submit|charge|checkout|confirm|pay|donate|and|or)\b|[&;]/.test(s);
function amount(s){
 // No currency conversions or guesses for multiple amounts.
 const values=[...s.matchAll(/(?:\$\s*|\busd\s+)(\d{1,6}(?:\.\d\d?)?)(?![\d.,]\d|\d)|\b(\d{1,6}(?:\.\d\d?)?)\s*(?:bucks?|usd|dollars?)\b/g)];
 if(values.length!==1)return null;
 if(/^(?:[\p{L}\p{N}_]|\s+(?:thousand|million|billion|k|grand)\b)/u.test(s.slice(values[0].index+values[0][0].length)))return null;
 const prefix=s.slice(0,values[0].index);
 if(/(?:\d[.,]|[-+\u2212]\s*|\d\s+(?:to|or)\s*)$/.test(prefix)||
    /^\s*(?:[-\u2013]|\bto\b|\bor\b)\s*\$?\d/.test(s.slice(values[0].index+values[0][0].length)))return null;
 const [units,cents='']=(values[0][1]||values[0][2]).split('.');
 return +units*100+Number(cents.padEnd(2,'0'));
}
const dollars=n=>'$'+(n/100).toFixed(2);
// A read can land between the field edit and a site's recalculation. Keep
// only a moving estimate of successful update latency in this process. It
// changes when to look, never which evidence is required to proceed.
function formObserver(now=()=>performance.now(),sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))){
 let latency=400; // milliseconds, shared across forms without site or user identifiers
 return async function settle(current,inspect,read){
  if(!current()||!inspect().waiting)return;
  const start=now(),deadline=start+Math.max(2000,Math.min(4000,4*latency));
  let delay=Math.min(350,latency/2),first=true;
  while(current()){
   const remaining=deadline-now();
   if(remaining<=0)return;
   await sleep(Math.ceil(Math.min(delay,remaining)));
   if(!current())return;
   await read(first);
   if(!current())return;
   const state=inspect();
   if(!state.waiting){
    if(state.ready||state.action)latency=Math.max(160,Math.min(1000,0.75*latency+0.25*(now()-start)));
    return;
   }
   first=false;
   delay=Math.min(550,delay*1.6);
  }
 };
}
const settleForm=formObserver();
function requested(text){
 const s=norm(text);
 if(!preparation(s)||!/\b(?:donat(?:e|ion)|contribut(?:e|ion)|pledge|gift|tip|payment)\b/.test(s))return null;
 const fees=include.test(s)&&!negative.test(s),single=once.test(s);
 if(!fees&&!single)return null;
 return {fees,single,base:amount(s),provider:norm(intent(s).provider)};
}
function publicSetup(text){
 const goal=requested(text);
 if(!goal)return null;
 let last=null,attempts=0,progress=0,filled=false,changedPreset=false;
 let pendingForm=null;
 const requestedValue=goal.base>0?dollars(goal.base).slice(1).replace(/\.00$/,''):'';
 const needsAmount=(tab,url)=>current(tab,url)&&last.guardAmount;
 const needLabel=()=>goal.base>0?dollars(goal.base):'a single requested amount';
 const guidance=(requestedValue?'The requested base amount is '+dollars(goal.base)+'. Keep it separate from the fee. Enter and verify that amount before choosing fees or a wallet. ':'')+'Check the requested frequency and amount on the public setup form. A quoted fee is not evidence that it is included. Read the checked state before and after any permitted change. Compare the displayed total with the next choice. Leave protected options to the user. Never submit or authorize payment.';
 function invalidate(){last=null;return '';}
 function current(tab,url){return !!last&&last.tab===tab&&(url===undefined||last.url===url);}
 function observe(raw,url,tab){
  if(!url||!/^https?:\/\//i.test(url))return invalidate();
  let page;
  try{page=JSON.parse(raw);}catch{return invalidate();}
  if(page?.url!==url||!Array.isArray(page.controls))return invalidate();
  const same=last&&last.url===url&&last.tab===tab;
  const next={url,tab,fees:null,extra:null,frequency:null,total:null};
  // Read-only evidence and permission to interact are separate. A protected
  // label may arrive without its type or state. Never infer a check from it.
  const controls=page.controls.filter(c=>c&&typeof c.text==='string');
  const unavailable=c=>c.disabled||c.unavailable;
  const feeControls=controls.filter(c=>feeLabel(norm(c.text)));
  const boxes=feeControls.filter(c=>c.type==='checkbox'||!c.type&&unavailable(c));
  next.ambiguousFee=feeControls.length>1;
  next.providerVisible=!!goal.provider&&controls.some(c=>c.unavailable==='protected'&&norm(c.text)===goal.provider);
  // Only a live host comparison can establish an amount on a real public
  // form. A model assertion, a quote, and the Other radio are insufficient.
  next.guardAmount=!!(pendingForm&&pendingForm.tab===tab&&pendingForm.url===url&&
    (!page.control_scope||page.control_scope.kind==='page'))||boxes.some(c=>c.feeOption===true)||Array.isArray(page.fields)&&
    (boxes.length>0||next.providerVisible&&controls.some(c=>c.type==='radio'&&once.test(norm(c.text))));
  // A targeted read can omit the selected frequency and fee. Keep one
  // coherent observation when the whole setup fits in the normal page read.
  next.completePage=page.control_scope?.kind==='page'&&page.control_scope.truncated===false;
  if(page.fields?.length===1&&typeof page.fields[0]?.label==='string')next.soleField=page.fields[0].label;
  if(next.guardAmount)pendingForm={url,tab,complete:next.completePage};
  next.amountStatus='unknown';
  const selected=controls.filter(c=>c.type==='radio'&&c.checked===true);
  if(boxes.length===1){
    const c=boxes[0];
    next.nativeFee=c.feeOption===true&&c.type==='checkbox'&&feeControls.length===1;
    if(next.nativeFee)next.feeLabel=c.text;
    next.blocked=!!unavailable(c);
    const label=norm(c.text);
    next.fees=c.type==='checkbox'&&typeof c.checked==='boolean'&&!negative.test(label)?c.checked:'unknown';
    if(!/\btotal\b/.test(label))next.extra=amount(label);
    if(goal.fees&&goal.base>0&&next.fees===false&&!next.blocked&&feeControls.length===1&&optIn(label)&&Number.isSafeInteger(c.number)&&c.number>0&&
       controls.filter(other=>other.number===c.number).length===1&&next.extra>0)
      next.candidate={number:c.number,expected_label:c.text,...(c.feeOption===true?{native:true}:{})};
  }else if(boxes.length)next.fees='unknown';
  const t=norm(page.text).slice(0,7500);
  const off=/\b(?:fees? (?:not included|excluded)|no fees? included)\b/.test(t),on=/(?<!\bno )\bfees? included\b/.test(t);
  if(off||on){
    if(off&&on||off&&next.fees===true||on&&next.fees===false)next.conflict=true;
    else if(!boxes.length){next.fees=on;next.textOnly=true;}
  }
  const totals=t.match(/\b(?:grand )?total(?: (?:amount|due|today|donation))?\s*[:=-]?\s*\$\s*\d+(?:\.\d{1,2})?(?![\d.,]\d)/g);
  if(totals?.length===1)next.total=amount(totals[0]);
  if(totals?.length>1){next.candidate=null;next.multipleTotals=true;}
  for(const c of selected){
   if(recurring.test(norm(c.text)))next.frequency='recurring';
   else if(once.test(norm(c.text))&&!next.frequency)next.frequency='once';
  }
  // A modal can hide the underlying checkboxes. Carry their last public
  // reading only on this same tab and URL. Never carry it to checkout.
  if(same&&['dialog','popover','expanded'].includes(page.control_scope?.kind)){
   if(next.fees===null&&!next.conflict){
    for(const key of ['fees','extra','blocked','textOnly','conflict'])next[key]=last[key];
   }
   if(!controls.some(c=>c.type==='radio'&&(recurring.test(norm(c.text))||once.test(norm(c.text)))))next.frequency=last.frequency;
   // Only a single public, non-recurring option can corroborate a total.
   // Never use a model-supplied label, checkout URL or a private form.
   const quotes=controls.filter(c=>!unavailable(c)).map(c=>norm(c.text)).filter(s=>once.test(s)&&!recurring.test(s)&&amount(s)!==null);
   if(!quotes.length&&!totals?.length&&next.fees===last.fees&&next.extra===last.extra&&next.frequency===last.frequency&&!next.conflict)next.total=last.total;
   if(!totals?.length&&!next.conflict&&next.total===null&&quotes.length===1&&goal.single&&next.frequency==='once'&&
      goal.fees&&next.fees===true&&next.extra>0&&goal.base!==null&&amount(quotes[0])===goal.base+next.extra)
    next.total=amount(quotes[0]);
  }
  last=next;
  const warning=issue(tab,url);
  if(warning)return warning;
  if(goal.fees&&next.fees===true)return feeNote()+(next.total!==null?' Displayed total '+dollars(next.total)+'.':' Confirm the final total separately.');
  return '';
 }
 // A suggestion for the ordinary user-reviewed control path only. Never
 // retain an actionable target through an overlay, tab change or re-read.
 function feeChoice(tab,url){
  if(!url||!current(tab,url)||!last.candidate||last.conflict||last.frequency==='recurring'||
     goal.single&&last.frequency!=='once'||last.total!==null&&goal.base!==last.total)return null;
  return {...last.candidate};
 }
 // The explicit user request owns the remaining setup, even if the model
 // returns prose after filling the field. Never infer permission from a
 // price label alone. The normal approval and live dispatch checks still run.
 function pendingFee(tab,url){
  const next=feeChoice(tab,url);
  if(!goal.single||!goal.fees||!next?.native||!needsAmount(tab,url)||!last.providerVisible||
     last.amountStatus!=='matched'||last.fees!==false||last.multipleTotals||last.blocked)return null;
  return {action:'click_control',number:next.number,expected_label:next.expected_label,
   verify:{label:next.expected_label,value:'true'}};
 }
 // Only the host may bind a proposed action to a specific, observed
 // checkbox. The live renderer still checks identity, scope, policy and state.
 function feeProposal(args,tab,url){
  const candidate=feeChoice(tab,url);
  if(!candidate?.native||!args)return false;
  const label=norm(candidate.expected_label);
  if(norm(args.expected_label)!==label||args.number!=null&&args.number!==candidate.number)return false;
  const verify=args.verify;
  return !verify||norm(verify.label)===label&&/^(?:true|checked|on|yes)$/.test(norm(verify.value));
 }
 function verifiedFill(args,raw,tab,url){
  if(!feeChoice(tab,url)?.native||amountIssue()||!goal.fees||!goal.base||args.submit===true)return '';
  const text=String(args.text??'');
  if(!/^\d{1,6}(?:\.\d{1,2})?$/.test(text)||amount('$'+text)!==goal.base)return '';
  try{return JSON.parse(raw).fieldReadback==='matched'?text:'';}catch{return '';}
 }
 // A successful text insertion can precede the site's price update.
 // If the pre-edit quote is still on screen, get a bounded fresh read.
 async function refreshQuote(raw,current,read,restoring=false){
  let page;
  try{page=JSON.parse(raw);}catch{return raw;}
  if(page?.fieldReadback!=='matched'||!current())return raw;
  if(page.url!==last.url||!Array.isArray(page.controls))throw Error('The fee check lost the original form.');
  const before=last.candidate?.expected_label||(restoring&&goal.fees&&last.feeLabel);
  const quote=()=>{
   const options=page.controls.filter(c=>c.feeOption===true);
   if(!goal.fees||options.length>1)return {};
   const label=options[0]?.text;
   // Restoration already watches for a missing or unpriced checkbox
   // alongside the rest of the form. Do not spend two waits on it.
   if(!label||!amount(norm(label)))return {waiting:!restoring};
   return label===before?{waiting:true}:{ready:true};
  };
  await settleForm(current,quote,async first=>{
   page=JSON.parse(await read(first));
   if(!current()||page.url!==last.url||!Array.isArray(page.controls))throw Error('The fee check lost the original form.');
   raw=JSON.stringify({...page,fieldReadback:'matched'});
  });
  if(!current())throw Error('The page changed during the fee check.');
  return raw;
 }
 function recordAmount(tab,url,evidence){
  if(!needsAmount(tab,url))return;
  last.amountStatus=goal.base>0&&['matched','mismatch','blank'].includes(evidence?.status)?evidence.status:'unknown';
  last.blankField=last.amountStatus==='blank'&&!evidence.other&&Number.isSafeInteger(evidence.number)&&
    evidence.number>0?evidence.number:null;
  const other=evidence?.other;
  last.blankChoice=last.amountStatus==='blank'&&Number.isSafeInteger(other?.number)&&other.number>0&&
    /^(?:other|custom)(?: amount)?$/i.test(other.expected_label)?{number:other.number,expected_label:other.expected_label}:null;
  // Each new verified milestone earns its own bounded recovery. A repeat
  // observation, a claimed click or an oscillating page cannot reset it.
  const stage=last.amountStatus==='matched'?2:last.blankField?1:0;
  if(stage>progress&&last.frequency==='once'&&!last.conflict){progress=stage;attempts=0;}
 }
 function pendingAmount(tab,url){
  if(filled||!goal.single||!goal.fees||!requestedValue||!needsAmount(tab,url)||
     !last.completePage||!last.providerVisible||!last.blankField||!feeChoice(tab,url)?.native)return null;
  return {action:'fill_field',number:last.blankField,text:requestedValue};
 }
 // The price depends on the base. A blank form may have no checkbox
 // or quote at all. Only the host's live evidence may authorize a fill.
 function restoreState(tab,url,terms){
  const blocked=(why,waiting=false)=>({issue:why+' No new wallet click was sent.',waiting});
  if(!needsAmount(tab,url)||!last.completePage)return blocked('I could not read the complete public form after going back.',current(tab,url)&&last.completePage);
  if(!last.providerVisible)return blocked('The requested wallet was missing from the public form.',true);
  if(last.conflict||last.multipleTotals||last.ambiguousFee)return blocked('The form showed conflicting fees or multiple totals.');
  if(!goal.single||last.frequency!=='once')return blocked('I could not verify the one-time selection after going back.');
  if(!requestedValue||terms?.once!==true||terms.base!==goal.base||terms.fees!==goal.fees||
     !Number.isSafeInteger(terms.cents)||terms.cents<terms.base)return blocked('The original payment details could not be verified.');
  if(goal.fees?(terms.cents===terms.base):(terms.cents!==terms.base||last.fees!==null&&last.fees!==false))
   return blocked('The fee selection differs from the original request.');
  if(goal.fees&&last.nativeFee&&(last.blocked||!optIn(norm(last.feeLabel))))
   return blocked('The fee checkbox is unavailable or includes other terms.');
  if(last.blankChoice&&!changedPreset&&!filled)
   return {action:{action:'click_control',...last.blankChoice}};
  if(last.blankField&&!filled)
   return {action:{action:'fill_field',number:last.blankField,text:requestedValue}};
  if(last.amountStatus!=='matched')return blocked(amountReason(),last.amountStatus==='unknown');
  if(goal.fees){
   if(last.blocked)return blocked('The site has disabled or protected the fee checkbox.',true);
   if(!last.nativeFee||typeof last.fees!=='boolean')return blocked('I could not verify one selectable fee checkbox and its state.',true);
   if(!(last.extra>0))return blocked('The site has not shown a positive fee for the verified amount.',true);
  }
  if(goal.fees&&last.extra!==terms.cents-terms.base)
   return {issue:'The current fee differs from the original quote. No new wallet click was sent.'};
  const fee=pendingFee(tab,url);
  if(fee)return {action:fee};
  if(issue(tab,url)||expectedTotal()!==terms.cents)return blocked('The fee selection or total could not be matched to the original payment.');
  return {ready:true};
 }
 function amountReason(){
  return last.amountStatus==='blank'?'The amount field is empty.':
    last.amountStatus==='mismatch'?'The selected amount differs from the request.':'I could not verify the base amount.';
 }
 function amountIssue(){
  if(!last.guardAmount||last.amountStatus==='matched')return '';
  return amountReason()+' Set and verify '+needLabel()+' before selecting fees or a wallet.';
 }
 // Resolve only a trusted amount field or a native choice associated with
 // that same form. Any changed plan retires the rest of the proposed batch.
 function planAmount(tab,url,evidence,name,args,advance,blankOnly=false,retryChoice=false){
  if(!needsAmount(tab,url))return null;
  recordAmount(tab,url,evidence);
  const fill=name==='fill_field',label=norm(args?.expected_label);
  const preset=name==='click_control'&&/^(?:\$\s*|usd\s+)\d+(?:\.\d\d?)?$/.test(label);
  if(preset&&amount(label)!==goal.base)return {issue:'That preset differs from the requested base amount. Choose '+needLabel()+' or the custom amount option.'};
  if(!advance&&!fill){
   if(name==='click_control'&&last.blankChoice&&args.number===last.blankChoice.number&&
      args.expected_label===last.blankChoice.expected_label)changedPreset=true;
   return null;
  }
  if(!requestedValue||goal.single&&last.frequency!=='once'||last.frequency==='recurring'||last.conflict)
   return {issue:'Verify a single requested base amount and the correct frequency first.'};
  const {status,number,other}=evidence||{};
  // A field cannot stand in for an inactive radio. An unsent click can
  // receive a new review only after the same native choice becomes visible.
  if(retryChoice&&fill&&other?.exposed&&status==='blank'&&!filled&&goal.single&&last.completePage&&
     last.soleField&&(args.number==null||args.number===1)&&(!args.expected_label||norm(args.expected_label)===norm(last.soleField))&&
     !args.submit&&/^\d{1,6}(?:\.\d{1,2})?$/.test(args.text)&&amount('$'+args.text)===goal.base){
   changedPreset=true;
   return {args:{action:'click_control',number:other.number,expected_label:other.expected_label},
    note:'The custom amount option is visible again. Rechecking it before filling the field.'};
  }
  if(blankOnly&&(!last.blankField||last.blankField!==args.number))
   return {issue:'The empty amount field changed. Check the current form before continuing.'};
  if(fill&&(args.submit||!Number.isSafeInteger(number)||args.number!=null&&args.number!==number||
      !/^\d{1,6}(?:\.\d{1,2})?$/.test(args.text)))return {issue:'Use the verified amount field only. Do not submit the form.'};
  if(status==='matched')return fill?{issue:'The requested base amount is already selected. Do not enter it again.'}:null;
  if(!fill&&['blank','mismatch'].includes(status)&&!changedPreset&&Number.isSafeInteger(other?.number)&&other.number>0&&
     /^(?:other|custom)(?: amount)?$/i.test(other.expected_label)){
    changedPreset=true;
    return {args:{action:'click_control',number:other.number,expected_label:other.expected_label},
     note:'Checking the custom amount option before entering the requested amount.'};
  }
  if(!filled&&(status==='blank'||fill&&status==='mismatch')&&Number.isSafeInteger(number)&&number>0){
   filled=true;
   return {args:{action:'fill_field',number,text:requestedValue,...(fill&&args.expected_label?{expected_label:args.expected_label}:{})},
    binding:{number,cents:goal.base,status},note:'Entering the requested base amount of '+needLabel()+' before checking fees.'};
  }
  return {issue:amountIssue()};
 }
 function feeNote(){
  const option=last.extra!==null?dollars(last.extra)+' fee option':'fee option';
  if(last.conflict)return 'The fee indicators disagree. Verify coverage on the form.';
  if(last.textOnly)return last.fees?'Page text says fees included.':'Page text says fees excluded.';
  if(last.fees===true)return 'Fee option selected on the public form'+(last.extra!==null?' ('+dollars(last.extra)+')':'')+'.';
  if(last.fees===false)return 'The '+option+' is unchecked.'+(last.blocked?' Aster cannot change it.':'');
  return last.blocked?'The '+option+' is unavailable to Aster. Its checked state is unverified.':'Fee coverage not verified.';
 }
 function expectedTotal(){
  if(goal.base===null)return null;
  if(!goal.fees)return goal.base;
  return last.fees===true&&!last.conflict&&last.extra!==null?goal.base+last.extra:null;
 }
 function issue(tab,url){
  if(!current(tab,url))return pendingForm?.tab===tab&&pendingForm?.url===url?'I could not verify the current amount and fee together.':'';
  if(goal.single&&last.frequency==='recurring')return 'The current frequency is recurring. Select and verify the one-time option first.';
  if(last.guardAmount){
   if(goal.single&&last.frequency!=='once')return 'The one-time option is unverified.';
   if(amountIssue())return amountIssue();
   if(goal.fees&&last.fees===null)return 'The requested fee option has not been verified.';
  }
  if(goal.fees&&(last.conflict||last.fees===false||last.fees==='unknown'))
   return feeNote()+(feeChoice(tab,url)?' Select it and verify the updated amounts before moving to a wallet.':'');
  const expected=expectedTotal();
  if(expected!==null&&last.total!==null&&expected!==last.total)
    return 'The displayed total '+dollars(last.total)+' conflicts with '+dollars(expected)+' from the requested amount and selected options. Recheck the public form.';
  return '';
 }
 function check(name,args,url,tab){
  if(!current(tab,url))return '';
  const label=norm(args?.expected_label);
  if(!['click_control','click_link','visual_pointer'].includes(name))return '';
  const decline=/^(?:no\b|decline\b|skip\b|without\b|keep (?:my |the )?(?:one|single))/.test(label);
  if(goal.single&&recurring.test(label)&&!decline)
   return 'This option is recurring. Choose the requested one-time option.';
  if(goal.fees&&feeLabel(label)&&!once.test(label)&&!decline){
   if(last.conflict||last.fees==='unknown'||last.blocked&&last.fees===false)return issue(tab,url);
   return last.fees===true?'Fee coverage is already on. Do not toggle it off.':'';
  }
  const advance=name==='visual_pointer'||once.test(label)&&amount(label)!==null||!!goal.provider&&label.includes(goal.provider)||
    /\b(?:proceed|continue|next|checkout|pay|wallet|confirm|donate|contribute|give|submit|review|paypal|venmo)\b/.test(label);
  if(!advance)return '';
  const warning=issue(tab,url);
  if(warning&&!(goal.single&&last.frequency==='recurring'&&once.test(label)&&amount(label)===null))return warning;
  if(goal.base===null)return '';
  const expected=expectedTotal(),exact=expected!==null;
  const quoted=amount(label);
  if(quoted!==null&&once.test(label)&&!recurring.test(label)&&
    (exact&&quoted!==expected||last.total!==null&&last.total!==quoted||goal.fees&&last.fees===true&&quoted<=goal.base||goal.fees&&last.fees===null&&quoted===goal.base)){
   return 'The one-time option shows '+dollars(quoted)+(last.total!==null?' while the public form showed '+dollars(last.total):exact?' while the expected amount is '+dollars(expected):' without a confirmed fee')+'. Recheck the amount, frequency and fee before proceeding.';
  }
  return '';
 }
 function receipt(tab,url){
  if(!current(tab,url))return '';
  const notes=[];
  if(goal.single)notes.push(last.frequency==='once'?'One-time selected on the public form.':
    last.frequency==='recurring'?'Recurring selected. Check the frequency.':'One-time frequency not verified.');
  if(last.guardAmount)notes.push(amountIssue()||'Verified base amount '+needLabel()+'.');
  if(goal.fees)notes.push(feeNote());
  if(last.total!==null){
    notes.push('Public total '+dollars(last.total)+'.');
    const expected=expectedTotal();
    if(expected!==null&&last.total!==expected)notes.push('This conflicts with the requested amount and options.');
  }else{
    if(last.guardAmount&&!amountIssue()&&goal.fees&&last.fees===true&&last.extra>0&&!last.conflict)
      notes.push('Expected '+dollars(goal.base+last.extra)+'.');
    notes.push('Total unverified.');
  }
  return notes.join(' ');
 }
 function summary(tab,url){
  if(current(tab,url)&&!amountIssue()&&!last.conflict&&goal.single&&last.frequency==='once'&&goal.fees&&last.fees===true&&
     goal.base!==null&&last.extra>0&&last.total===goal.base+last.extra)
   return 'One-time · '+dollars(goal.base)+' + '+dollars(last.extra)+' fee · Public total '+dollars(last.total)+'.';
  return receipt(tab,url);
 }
 return {guidance,observe,check,receipt,summary,issue,needsAmount,recordAmount,planAmount,refreshQuote,base:goal.base,
   constraints:(tab,url)=>needsAmount(tab,url)&&last.providerVisible?{...goal}:null,
   reviewTerms:(tab,url)=>current(tab,url)&&!issue(tab,url)?
     {once:goal.single&&last.frequency==='once',cents:expectedTotal(),base:goal.base,fees:goal.fees,
      verifiedBase:last.guardAmount&&last.amountStatus==='matched'}:null,
   readyForReview:(tab,url)=>current(tab,url)&&last.providerVisible&&!issue(tab,url)&&
     (!goal.single||last.frequency==='once')&&(!goal.fees||last.fees===true)&&
     (goal.base===null||last.amountStatus==='matched'||!goal.fees&&last.total===goal.base),
   pendingAmount,pendingFee,restoreState,settleForm,hasWallet:(tab,url)=>current(tab,url)&&last.providerVisible,
   keepFullRead:(tab,url)=>!!pendingForm?.complete&&pendingForm.tab===tab&&pendingForm.url===url&&!!issue(tab,url),
  feeChoice,feeProposal,verifiedFill,invalidate,canRecover:()=>++attempts<=2};
}
module.exports={publicSetup,requested,formObserver};
