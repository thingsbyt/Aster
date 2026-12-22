'use strict';
// Host-only inspection of the frequency choice that can follow wallet
// selection. Only the quoted cents and a closed status leave this world.
const {WORLD}=require('./wallet-locator');

function inspect(url,expected,mode,lease,limit,activate){
 const key=Symbol.for('aster.wallet.frequency'),old=globalThis[key];
 const changed={status:'changed'},ambiguous={status:'ambiguous'};
 if(mode==='cancel'){
  if(old?.lease===lease)old.close();
  return changed;
 }
 if(mode==='commit'){
  if(!old||old.lease!==lease)return changed;
  old.close(); // Consume even when the second inspection fails.
  if(old.document!==document||old.url!==url||old.expected!==expected||Date.now()>=old.until)return changed;
 }
 const current=()=>top===window&&location.href===url&&document.visibilityState==='visible'&&
   document.readyState!=='loading'&&Date.now()<limit;
 if(!current())return changed;
 const norm=s=>s.toLowerCase().replace(/[\u2010-\u2014]/g,'-').replace(/\u2019/g,"'").replace(/\s+/g,' ').trim();
 const once=/\b(?:once|one[ -]?(?:time|off)|single (?:gift|donation|contribution|payment))\b/;
 const repeat=/\b(?:monthly|weekly|yearly|annually|recurring|(?:per|every|each) (?:week|month|year))\b|\/(?:mo|month|week|year)\b/;
 const modal='dialog[open],[role="dialog" i],[role="alertdialog" i],[aria-modal="true" i],[popover]:popover-open';
 const controls='button,[role="button" i],a';
 const blocked=':disabled,[disabled],[hidden],[inert],[aria-disabled="true" i],[aria-hidden="true" i],[aria-busy="true" i],[contenteditable]';
 const fields='iframe,object,embed,input:not([type="hidden" i]),textarea,select,[contenteditable],[role="textbox" i]';
 function shown(e){
  if(!e.isConnected||e.closest(blocked)||!e.checkVisibility({opacityProperty:true,visibilityProperty:true}))return false;
  const r=e.getBoundingClientRect();
  if(r.width<8||r.height<8||r.left<0||r.top<0||r.right>innerWidth||r.bottom>innerHeight)return false;
  for(const u of [.2,.5,.8])for(const v of [.25,.75,.5]){
   if(!e.contains(document.elementFromPoint(r.left+r.width*u,r.top+r.height*v)))return false;
  }
  return true;
 }
 const nodes=document.querySelectorAll(controls);
 if(nodes.length>600)return changed;
 const matches=[],alternatives=[];
 for(const e of nodes){
  if(!(e instanceof HTMLElement)||!e.getClientRects().length)continue;
  let root=e.closest(modal);
  if(!root)for(let el=e.parentElement;el&&el!==document.body;el=el.parentElement){
   if(getComputedStyle(el).position==='fixed'){root=el;break;}
  }
  if(!root||!root.checkVisibility({opacityProperty:true,visibilityProperty:true}))continue;
  const label=norm(e.innerText);
  if(once.test(label))matches.push({e,root,label});
  else if(repeat.test(label)&&shown(e))alternatives.push({e,root,label});
 }
 if(!matches.length)return alternatives.length?ambiguous:{status:'missing'};
 if(matches.length!==1)return ambiguous;
 const {e,root,label}=matches[0],other=alternatives.find(a=>a.root===root);
 const form=e.form||e.closest('form');
 // A frequency dialog may keep a separate editor for the alternative
 // amount in a display:none sibling. Never open it or inspect its value.
 const activeField=[...root.querySelectorAll(fields)].some(field=>{
  if(!field.matches('input[type="number"],input[type="text"][inputmode="decimal"]')||field.form)return true;
  for(let parent=field.parentElement;parent&&parent!==root;parent=parent.parentElement){
   if(!parent.contains(e)&&!parent.contains(other?.e||null)&&getComputedStyle(parent).display==='none')return false;
  }
  return true;
 });
 if(!other||!shown(e)||repeat.test(label)||label.length>160||activeField||
    e.parentElement?.closest(controls+',label')||e.querySelector(controls+',label,'+fields)||
    e.matches('[formaction],[formtarget],[download],[target],[aria-labelledby],a[href]:not([href="#"]),[type="reset" i]')||
    form&&(e.type!=='button'||form.querySelector(fields))||
    e.querySelector('[aria-label],[aria-labelledby],[title],svg,img')||
    norm(e.textContent)!==label||['aria-label','title'].some(k=>e.hasAttribute(k)&&norm(e.getAttribute(k))!==label))return ambiguous;
 // Require a positive statement of the one-time amount. Ignore a polite
 // refusal of the upsell only as a prefix. No bare "No" or final approval.
 const amount=/(?:\$\s*|\busd\s+)(\d{1,6})(?:\.(\d{1,2}))?(?![\d.,]\d|\w)|\b(\d{1,6})(?:\.(\d{1,2}))?\s+usd\b/;
 const m=amount.exec(label);
 if(!m)return ambiguous;
 const words=label.replace(amount,' ').replace(/^no[, ]+(?:thanks|thank you)\b/,'').replace(once,' ');
 if(words.replace(/\b(?:i'll|i|will|would|like|to|just|only|please|continue|proceed|with|keep|my|the|original|as|a|make|give|donate|contribute|gift|contribution|of|donation|payment|instead|total)\b/g,'').replace(/[\s,.!]/g,''))return ambiguous;
 const cents=Number(m[1]||m[3])*100+Number((m[2]||m[4]||'').padEnd(2,'0'));
 if(!cents||expected!==null&&expected!==cents||!current())return ambiguous;
 const binding=[e,root,label,cents,other.e,other.label,form,e.type,e.getAttribute('href')];
 if(mode==='prepare'){
  old?.close();
  const close=()=>{
   clearTimeout(timer);
   for(const event of ['click','input','change','submit'])document.removeEventListener(event,close,true);
   if(globalThis[key]?.close===close)delete globalThis[key];
  };
  const timer=setTimeout(close,60000);
  globalThis[key]={lease,document,url,expected,until:Date.now()+60000,binding,close};
  for(const event of ['click','input','change','submit'])document.addEventListener(event,close,true);
 }else if(mode==='commit'){
  if(binding.some((v,i)=>v!==old.binding[i])||!current()||!activate)return changed;
  activate(e);
  return {status:'sent'};
 }
 return {status:'choice',cents};
}
function press(e){HTMLElement.prototype.click.call(e);}
async function choice(wc,expectedCents,mode='probe',lease=''){
 const changed={status:'changed'};
 if(!['probe','prepare','commit','cancel'].includes(mode)||
   mode!=='probe'&&(typeof lease!=='string'||!/^[a-z0-9-]{1,100}$/i.test(lease))||
   expectedCents!==null&&(!Number.isSafeInteger(expectedCents)||expectedCents<=0))return changed;
 let timer,attempt=false;
 try{
  if(!wc||wc.isDestroyed()||wc.isLoadingMainFrame?.())return changed;
  const frame=wc.mainFrame,url=wc.getURL(),u=new URL(url);
  if(frame?.url!==url||u.protocol!=='https:'||u.username||u.password||u.port)return changed;
  const commit=mode==='commit';
  if(commit&&!wc.isFocused())return changed;
  const args=[url,expectedCents,mode,lease,Date.now()+1800].map(v=>JSON.stringify(v)).join(',');
  const code='('+inspect.toString()+')('+args+','+(commit?press.toString():'null')+')';
  attempt=commit;
  const result=await Promise.race([wc.executeJavaScriptInIsolatedWorld(WORLD,[{code}],commit),
   new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Expired')),2200);})]);
  if(!commit&&(wc.isDestroyed()||wc.mainFrame!==frame||wc.getURL()!==url||wc.isLoadingMainFrame?.()))return changed;
  if(!commit&&result?.status==='choice'&&Number.isSafeInteger(result.cents)&&result.cents>0&&
    (expectedCents===null||result.cents===expectedCents))return {status:'choice',cents:result.cents};
  if(['missing','changed','ambiguous'].includes(result?.status)||commit&&result?.status==='sent')return {status:result.status};
 }catch{}finally{clearTimeout(timer);}
 return attempt?{status:'unknown'}:changed;
}
module.exports={choice};
