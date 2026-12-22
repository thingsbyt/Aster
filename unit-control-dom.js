'use strict';

// Serialized as a *fixed* program in a private Electron world. Page/model strings are
// data, never code or selectors. DOM references and approval leases stay in this world.
function controlDocument(op, args, cartRowProof, financialAction) {
  const fault=(kind,message)=>({failure:kind,message});
  if (location.href!==args.url) return fault('stale','The page URL changed.');
  // Passive visual hints must never replace a pending read or arm a click.
  let state=op==='landmarks'?{run:args.run,doc:document}:globalThis.__fieldworkUnitControls;
  if (op==='read' && (!state || state.run!==args.run || state.doc!==document)) {
    state={run:args.run,doc:document,reading:null,action:null,opener:null};
    Object.defineProperty(globalThis,'__fieldworkUnitControls',{value:state,writable:true,configurable:true});
  }
  if (!state || state.run!==args.run || state.doc!==document) return fault('stale','This is not the document that was read.');
  const attr=(e,k)=>e?.getAttribute(k)||'';
  const spaces=s=>String(s??'').replace(/\s+/gu,' ').trim();
  const key=s=>spaces(s).toLowerCase();
  const short=(s,max=150)=>{const t=spaces(s);return t.length<=max&&!/[\x00-\x1f\x7f]/.test(t)?t:'';};
  const is=(e,s)=>!!e?.matches(s),role=e=>key(attr(e,'role')).split(' ')[0];
  const known='button,input[type="button" i],input[type="submit" i],input[type="reset" i],input[type="radio" i],input[type="checkbox" i],summary,[role="button" i],[role="option" i],[role="menuitem" i],[role="menuitemcheckbox" i],[role="menuitemradio" i],[role="combobox" i],[role="radio" i],[role="checkbox" i],[role="switch" i],[role="tab" i],[aria-haspopup]:not([aria-haspopup="false"]),[aria-expanded][aria-controls],[popovertarget]';
  const valueControls=known +',input,select,textarea,output,[role="listbox" i],[role="menu" i],[role="radiogroup" i],[role="tablist" i],[role="slider" i],[role="spinbutton" i],[role="textbox" i]';
  let displayCache=new WeakMap();
  const parentHost=e=>e?(e.parentElement||(e.getRootNode&&e.getRootNode()!==document?e.getRootNode().host||null:null)):null;
  const deepContains=(container,node)=>{if(!container||!node)return false;if(container===node||container.contains?.(node))return true;let p=parentHost(node),hops=0;while(p&&hops++<24){if(p===container||container.contains?.(p))return true;p=parentHost(p);}return false;};
  const deepElementFromPoint=(x,y)=>{let el=document.elementFromPoint(x,y),depth=0;while(el&&el.shadowRoot&&depth++<8){const inner=el.shadowRoot.elementFromPoint?.(x,y);if(!inner||inner===el)break;el=inner;}return el;};
  function displayed(e){
    if(!e || !e.isConnected)return false;
    if(displayCache.has(e))return displayCache.get(e);
    const ancestry=[];let p=e,ok=true;
    for(;p;p=parentHost(p)){
      if(p.id==='__fieldwork-hands-overlay'){ok=false;break;}
      if(displayCache.has(p)){ok=displayCache.get(p);break;}
      ancestry.push(p);const c=getComputedStyle(p);
      if(p.hidden||p.inert||key(attr(p,'aria-hidden'))==='true'||c.display==='none'||c.visibility==='hidden'||c.visibility==='collapse'||c.opacity==='0'||c.contentVisibility==='hidden'){ok=false;break;}
    }
    for(const el of ancestry)displayCache.set(el,ok);return ok;
  }
  function visible(e){if(!displayed(e))return false;const r=e.getBoundingClientRect();return r.width>0&&r.height>0;}
  function nodes(root,selector){
    if(!root)return [];
    const out=[];const seen=new Set();const queue=[root];let rootsVisited=0;
    while(queue.length&&rootsVisited<600&&out.length<15005){
      const cur=queue.shift();rootsVisited++;
      for(const el of (cur.querySelectorAll?.(selector)||[])){
        if(el.id==='__fieldwork-hands-overlay'||seen.has(el))continue;
        seen.add(el);out.push(el);
        if(out.length>=15005)break;
      }
      if(out.length>=15005)break;
      // Bounded walk for open shadow roots so Web Component buttons/comboboxes surface cleanly.
      if(typeof document.createTreeWalker==='function'){
        const walker=document.createTreeWalker(cur,1);
        let n,scanned=0;
        while(scanned<2500&&queue.length<600&&(n=walker.nextNode())){
          scanned++;
          if(n.id==='__fieldwork-hands-overlay')continue;
          if(n.shadowRoot&&n.shadowRoot.mode==='open')queue.push(n.shadowRoot);
        }
      }else{
        let scanned=0;
        for(const n of (cur.querySelectorAll?.('*')||[])){
          if(++scanned>2500||queue.length>=600)break;
          if(n.id==='__fieldwork-hands-overlay')continue;
          if(n.shadowRoot&&n.shadowRoot.mode==='open')queue.push(n.shadowRoot);
        }
      }
    }
    return out;
  }
  function rendered(root, own=false, limit=1000000){
    if(!root||!displayed(root))return '';
    const parts=[],stack=[root];let size=0,clipped=false;
    while(stack.length&&size<limit){const n=stack.pop();if(n.nodeType===3){const s=n.nodeValue||'';if(s.length>limit-size)clipped=true;parts.push(s.slice(0,limit-size));size+=s.length;continue;}
      if(n.nodeType!==1||n.id==='__fieldwork-hands-overlay'||!displayed(n)||is(n,'script,style,noscript,template,iframe,frame,object,embed,textarea,input,[contenteditable="true" i]') || (own&&n!==root&&is(n,valueControls+',option,[role="menu" i],dialog,[role="dialog" i],[popover]')))continue;
      if(n!==root&&n.getClientRects&&n.getClientRects().length===0&&getComputedStyle(n).display!=='contents')continue;
      if(own&&is(n,'img[alt]')){const alt=attr(n,'alt');if(alt.length>limit-size)clipped=true;parts.push(alt.slice(0,limit-size));size+=alt.length;continue;}
      if(is(n,'p,div,li,br,section,article,h1,h2,h3,h4,h5,h6,button,label,output,tr,dt,dd')){parts.push('\n');size++;}
      const children=n.shadowRoot&&n.shadowRoot.mode==='open'?[...n.shadowRoot.childNodes,...n.childNodes]:n.childNodes;
      for(let i=children.length-1;i>=0;i--)stack.push(children[i]);
    }
    // A clipped accessible name is not an exact name, even if its inspected
    // prefix consists mostly of whitespace. Never bind the prefix as a control.
    return own&&(clipped||stack.length)?'\u0000':parts.join('').slice(0,limit);
  }
  function refs(e,k){return attr(e,k).trim().split(/\s+/u).filter(Boolean).slice(0,20).map(id=>document.getElementById(id)).filter(Boolean);}
  function labels(e){const labelled=refs(e,'aria-labelledby').filter(visible).map(n=>rendered(n,true,400)).join(' ');const native=[...(e.labels||[])].filter(visible).map(n=>rendered(n,true,400)).join(' ');return [labelled,attr(e,'aria-label'),native].map(spaces).filter(Boolean);}
  function name(e){const l=labels(e);return l[0]||spaces(e.tagName==='INPUT'&&/^(button|submit|reset)$/.test(e.type)?e.value:rendered(e,true,1000))||spaces(attr(e,'title'));}
  const sensitiveInputPattern=/passw|secret|credit[ -]?card|card[ -]?(?:number|num|details|security|expir)|\bcvv\b|\bcvc\b|\bcc-|social.?security|\bssn\b|one[ -]?time[ -]?(?:code|pass(?:word|code)?|pin|token)|verification[ -]?code|\botp\b|\bpin\b|\bcaptcha\b|\bfile\b/i;
  const sensitiveControlPattern=/passw|secret|card[ -]?(?:number|num|details|security)|\bcvv\b|\bcvc\b|\bcc-|social.?security|\bssn\b|one[ -]?time[ -]?(?:code|pass(?:word|code)?|pin|token)|verification[ -]?code|\botp\b|\bpin\b|\bcaptcha\b|\bfile\b/i;
  const paymentOrCommitPattern={test:value=>!!financialAction({},value)};
  function isValueInput(e){return !!e&&(e.tagName==='TEXTAREA'||e.tagName==='SELECT'||(e.tagName==='INPUT'&&!/^(button|submit|reset|radio|checkbox)$/i.test(e.type))||role(e)==='textbox');}
  function sensitive(e){
    if(!e)return false;
    const meta=[e.type,e.name,e.id,e.autocomplete,attr(e,'autocomplete'),attr(e,'placeholder'),...labels(e)].join(' ');
    if(isValueInput(e))return e.type==='password'||e.type==='file'||sensitiveInputPattern.test(meta);
    return sensitiveControlPattern.test(meta);
  }
  function safeValueCarrier(e){return !!e&&!sensitive(e)&&!e.isContentEditable&&!(e.tagName==='INPUT'&&!/^(text|search|number|date|range|checkbox|radio|button|submit|reset)$/i.test(e.type)) && !(is(e,'input,textarea,[role="textbox"]')&&/email|phone|address|tel(?:ephone)?\b|birth|user.?name/i.test([e.name,e.id,e.autocomplete,...labels(e)].join(' ')));}
  // Only actual native/ARIA structure, a live popover, or an expanded controller may
  // establish a scope. Neither arbitrary text nor a model-provided CSS path can do so.
  function surface(){
    const candidates=new Map(),active=document.activeElement;
    function add(e,kind,owner=null){if(!visible(e)||e===document.body||e===document.documentElement)return;const prev=candidates.get(e);candidates.set(e,{root:e,kind:prev?.kind||kind,owner:owner||prev?.owner||null,ambiguousOwner:!!(prev?.ambiguousOwner||(prev?.owner&&owner&&prev.owner!==owner))});}
    let cachedPageKnown=null;
    const getPageKnown=()=>{if(!cachedPageKnown)cachedPageKnown=nodes(document.body,known).filter(visible);return cachedPageKnown;};
    for(const e of nodes(document,'dialog[open],[role="dialog" i],[role="alertdialog" i],[aria-modal="true" i]')){
      if(!visible(e)||e===document.body||e===document.documentElement)continue;
      const hasInteractive=nodes(e,known+',a[href],input,select,textarea').some(visible);
      const textLen=rendered(e,false,400).trim().length;
      if(!hasInteractive&&textLen===0)continue;
      const isModal=is(e,':modal')||key(attr(e,'aria-modal'))==='true';
      const hasFocus=!!(active&&deepContains(e,active));
      if(!hasInteractive&&!isModal&&!hasFocus&&getPageKnown().some(n=>!deepContains(e,n)))continue;
      add(e,'dialog');
    }
    for(const e of nodes(document,'[popover]:popover-open'))add(e,'popover');
    for(const e of nodes(document,'[role="menu" i],[role="listbox" i]'))add(e,role(e));
    function isInlineAccordion(e,t){
      if(candidates.has(t))return false;
      if(is(t,'dialog,[popover]:popover-open,[aria-modal="true" i],[role="dialog" i],[role="alertdialog" i],[role="menu" i],[role="listbox" i],[role="tooltip" i]'))return false;
      const hasPopup=key(attr(e,'aria-haspopup'));
      if(hasPopup&&hasPopup!=='false')return false;
      const pos=key(getComputedStyle(t).position);
      if(pos==='fixed'||pos==='absolute')return false;
      if(e.closest('header,nav,[role="banner" i],[role="navigation" i]'))return true;
      const form=e.closest('form');
      if(form&&deepContains(form,t)){
        const formPeers=nodes(form,'input,select,textarea,button,[role="button" i]').filter(n=>n!==e&&visible(n)&&!deepContains(t,n));
        if(formPeers.length>0)return true;
      }
      if(e.closest('h1,h2,h3,h4,h5,h6,[role="heading" i]'))return true;
      if(is(t,'section,fieldset,article,[role="region" i]')&&(e.closest('main,aside,form')||t.closest('main,aside,form')))return true;
      const landmark=e.closest('main,aside');
      if(landmark&&deepContains(landmark,t)){
        const targetHasFormInputs=nodes(t,'input,select,textarea,label,fieldset,[role="checkbox" i],[role="radio" i],[role="switch" i],[role="combobox" i],[role="textbox" i],[role="slider" i],[role="spinbutton" i]').some(visible);
        if(targetHasFormInputs){
          const siblingControls=nodes(landmark,'input,select,textarea,button,[role="button" i]').filter(n=>n!==e&&visible(n)&&!deepContains(t,n));
          if(siblingControls.length>0)return true;
        }
      }
      // On real multi-control pages (with a <main> landmark or 3+ outside interactive controls),
      // a static/relative inline drawer without aria-haspopup (like Ticketmaster's "More Dates"
      // strip) is part of the page, not a foreground modal that should hide the rest of the page.
      if(nodes(document.body,'main,[role="main" i]').some(visible))return true;
      const outsidePeers=nodes(document.body,known).filter(n=>n!==e&&visible(n)&&!deepContains(t,n));
      if(outsidePeers.length>=3)return true;
      return false;
    }
    for(const e of nodes(document,'[aria-expanded="true" i][aria-controls],[aria-expanded="true" i][aria-owns],[popovertarget]')){
      // A modal may inert its opener. Bind the public relationship, but never read
      // that opener's now-hidden value. The baseline can only come from a visible read.
      if(!visible(e))continue;
      const targets=key(attr(e,'aria-expanded'))==='true'?[...refs(e,'aria-controls'),...refs(e,'aria-owns')]:[];const pop=e.popoverTargetElement;
      if(pop&&is(pop,':popover-open'))targets.push(pop);
      for(const t of targets)if(t!==e&&!t.contains(e)&&(candidates.has(t)||(!is(t,known)&&t.querySelector(known+',a[href]')&&!isInlineAccordion(e,t))))add(t,'expanded',e);
    }
    let pool=[...candidates.values()];const contains=(a,b)=>a!==b&&(a.root.contains(b.root)||(b.owner&&a.root.contains(b.owner)));
    const topDialog=pool.filter(c=>c.kind==='dialog'&&(is(c.root,':modal')||key(attr(c.root,'aria-modal'))==='true'));
    function choose(cands){if(cands.length<=1)return cands[0]||null;
      const focused=cands.filter(c=>active&&(c.root.contains(active)||c.owner===active));if(focused.length===1)return focused[0];
      const front=cands.filter(c=>{const r=c.root.getBoundingClientRect(),x=Math.max(0,Math.min(innerWidth-1,r.left+r.width/2)),y=Math.max(0,Math.min(innerHeight-1,r.top+r.height/2));return c.root.contains(document.elementFromPoint(x,y));});return front.length===1?front[0]:null;
    }
    if(topDialog.length){const d=choose(topDialog.filter(a=>!topDialog.some(b=>contains(a,b))));if(!d)return {root:null,owner:null,kind:'ambiguous'};pool=pool.filter(c=>c===d||contains(d,c));}
    if(!pool.length)return {root:document.body,owner:null,kind:'page'};
    if(!topDialog.length){
      // An already-focused, static list on the underlying document must not outrank
      // a native top-layer popover. Include nested/portal children controlled from it.
      let foreground=pool.filter(c=>c.kind==='popover');if(!foreground.length)foreground=pool.filter(c=>c.kind==='dialog');if(!foreground.length)foreground=pool.filter(c=>c.owner);
      if(foreground.length)pool=pool.filter(c=>foreground.some(p=>p===c||contains(p,c)));
    }
    // A passive list inside an open overlay is its content, not a second popup.
    // Include sibling labelled outputs in that same foreground, not the page behind it.
    pool=pool.filter(c=>!(['menu','listbox'].includes(c.kind)&&!c.owner&&pool.some(p=>['dialog','popover','expanded'].includes(p.kind)&&p.root.contains(c.root)&&p!==c)));
    // Permanent in-page sidebars/catalogs marked role="menu" or role="listbox" with no
    // expanded opener must not hijack page scope and hide page-level filters/toolbars.
    // Keep an unowned menu/listbox as a foreground surface only when it is a focused
    // floating overlay (fixed/absolute) or the sole interactive surface on the page.
    pool=pool.filter(c=>{
      if(!['menu','listbox'].includes(c.kind)||c.owner)return true;
      const pos=key(getComputedStyle(c.root).position);
      if((pos==='fixed'||pos==='absolute')&&active&&deepContains(c.root,active))return true;
      return !getPageKnown().some(n=>!deepContains(c.root,n));
    });
    if(!pool.length)return {root:document.body,owner:null,kind:'page'};
    const innermost=pool.filter(a=>!pool.some(b=>contains(a,b)));let selected=choose(innermost);
    // Explicitly opened/expanded widgets take precedence over a permanent, unrelated
    // listbox. Multiple unrelated open surfaces with no focus/front evidence fail closed.
    if(!selected){const open=innermost.filter(c=>c.owner||c.kind==='popover'||c.kind==='dialog');selected=choose(open);}
    if(!selected||selected.ambiguousOwner)return {root:null,owner:null,kind:'ambiguous'};
    return selected;
  }
  function scopeIdentity(sc){return [sc.kind==='page'?'':labels(sc.root||document.body)[0]||'',sc.owner?name(sc.owner):'',sc.owner?role(sc.owner):''].join('\n');}
  const sameScope=(a,b)=>a.root===b.root&&a.owner===b.owner&&a.kind===b.kind;
  function rowsIn(sc){if(!sc.root)return [];const sel=known+(sc.kind==='page'?'':',a[href]');const all=nodes(sc.root,sel);if(all.length>15000)throw Error('Too many controls for one safe observation.');
    const rows=all.filter(visible).map(node=>{const text=short(name(node));const visibleText=short(node.tagName==='INPUT'&&/^(button|submit|reset)$/.test(node.type)?node.value:rendered(node,true,1000));return {node,text,visibleText,role:role(node),type:node.type||'',tag:node.tagName};}).filter(r=>r.node instanceof HTMLElement);
    // A quantity proof is computed anew for every read, prepare and dispatch.
    // Keep any unlabeled buttons that acquire a precise, checked identity.
    if(cartRowProof)cartRowProof(sc,rows,{attr,visible,labels,rendered,key,spaces,parentHost,deepContains,nodes,sensitive,safeValueCarrier,interactivePolicy,paymentOrCommitPattern});
    return rows.filter(r=>r.text).map((r,i)=>({...r,number:i+1}));
  }
  const sameBinding=(a,b)=>!a.cartBinding&&!b.cartBinding||!!a.cartBinding&&!!b.cartBinding&&Object.keys(a.cartBinding).every(k=>a.cartBinding[k]===b.cartBinding[k]);
  let sensitiveForms=new WeakMap();
  // Use live native properties before ARIA. Mixed, absent and malformed
  // states are unknown. A checked attribute can describe the initial value.
  function choice(e){
    const native=e.tagName==='INPUT'&&/^(checkbox|radio)$/.test(e.type);
    const type=native?e.type:role(e);
    if(type!=='checkbox'&&type!=='radio')return null;
    const raw=native?(e.indeterminate?null:e.checked):key(attr(e,'aria-checked'));
    const checked=native?raw:raw==='true'?true:raw==='false'?false:null;
    return typeof checked==='boolean'?{type,checked}:{type};
  }
  const setup=op==='read'||op==='landmarks'?args.guardChoices===true:!!state.reading?.choices;
  function publicChoice(node,policy){
    const state=choice(node);
    if(!state||!safeValueCarrier(node))return null;
    const p=policy||interactivePolicy(node);
    if(!p.blocked)return state;
    // Expose only the option bit for non-sensitive native setup choices.
    // This never exposes a value or enables a disabled control.
    if(setup&&node.tagName==='INPUT'&&!p.privateForm&&
       (p.fee||state.type==='radio'&&/^(?:once|one[ -]time|monthly|yearly|annually|recurring)$/i.test(name(node))))return state;
    return null;
  }
  // A native label is a passive name for its one input, never a second
  // dispatch target. Other nested controls and active labels stay blocked.
  function passiveLabel(label,e){
    if(label?.tagName!=='LABEL'||e.tagName!=='INPUT'||!/^(checkbox|radio)$/.test(e.type)||
       label.control!==e||e.labels?.length!==1||e.labels[0]!==label||!visible(label)||
       label.parentElement?.closest('label,a,button,input,select,textarea,[role="button" i],[contenteditable]'))return false;
    const active=known+',a,label,input,select,textarea,[contenteditable],[tabindex],[role],iframe,object,embed';
    const handles=n=>n.hasAttribute('onclick')||typeof n.onclick==='function';
    if(handles(label)||is(label,known+',a,[contenteditable],[tabindex],[role]'))return false;
    const children=label.querySelectorAll('*');
    return children.length<=100&&Array.from(children).every(n=>!handles(n)&&(n===e||(!is(n,active)&&!n.shadowRoot)));
  }
  function currentChoices(rows){
    const result=[];
    for(const row of rows){
      const state=publicChoice(row.node,row.policy);
      if(state)result.push({node:row.node,text:row.text,...state});
    }
    return result;
  }
  function choicesChanged(before,rows){
    if(!before)return false;
    const fresh=currentChoices(rows);
    return fresh.length!==before.length||before.some((v,i)=>v.node!==fresh[i].node||v.text!==fresh[i].text||
      v.type!==fresh[i].type||v.checked!==fresh[i].checked);
  }
  function interactivePolicy(e){
    const form=e.form||e.closest('form'),a=e.closest('a[href]');
    const tag=e.tagName,interactiveAncestor=e.parentElement?.closest('button,input,textarea,select,label,[contenteditable="true" i]');
    const formTarget=form?(e.hasAttribute('formaction')?new URL(attr(e,'formaction'),document.baseURI).href:form.action):null;
    if(form&&!sensitiveForms.has(form))sensitiveForms.set(form,[...(form.elements||[])].some(el=>isValueInput(el)&&sensitive(el)));
    const risk=financialAction(e,name(e),e,setup);
    const privateForm=!!(form&&sensitiveForms.get(form));
    const fee=risk==='fee'&&!a&&!privateForm&&safeValueCarrier(e)&&!attr(e,'role')&&
      !e.hasAttribute('is')&&!e.hasAttribute('formaction')&&!e.hasAttribute('onclick')&&
      !e.hasAttribute('onchange')&&!e.hasAttribute('oninput')&&e.labels?.length<=1&&
      (!e.labels?.length||passiveLabel(e.labels[0],e));
    const disabled=!!e.disabled||is(e,':disabled,[aria-disabled="true" i]')||!!e.closest('[aria-disabled="true" i],fieldset:disabled,[inert]')||getComputedStyle(e).pointerEvents==='none';
    const protectedControl=!!risk&&!fee||(tag==='INPUT'&&!/^(button|submit|reset|checkbox|radio)$/i.test(e.type))||['SELECT','TEXTAREA','LABEL','IFRAME','OBJECT','EMBED'].includes(tag)||!!interactiveAncestor&&!passiveLabel(interactiveAncestor,e)||e.isContentEditable||sensitive(e)||!!(form&&sensitiveForms.get(form));
    const blocked=protectedControl||disabled;
    return {form,anchor:a,blocked,disabled,protectedControl,fee,privateForm,formTarget,href:a?a.href:null,formMethod:form?(attr(e,'formmethod')||form.method):null,formEncoding:form?(attr(e,'formenctype')||form.enctype):null,formWindow:form?(attr(e,'formtarget')||form.target):null,hrefWindow:a?a.target:null};
  }
  function samePolicy(a,b){return a&&b&&Object.keys(a).every(k=>a[k]===b[k]);}
  function rectCenter(node){
    const r=node.getBoundingClientRect();let l=Math.max(0,r.left),t=Math.max(0,r.top),right=Math.min(innerWidth,r.right),bottom=Math.min(innerHeight,r.bottom);
    for(let p=parentHost(node);p;p=parentHost(p)){const s=getComputedStyle(p);if(/hidden|clip|auto|scroll/.test(s.overflowX)){const q=p.getBoundingClientRect();l=Math.max(l,q.left);right=Math.min(right,q.right);}if(/hidden|clip|auto|scroll/.test(s.overflowY)){const q=p.getBoundingClientRect();t=Math.max(t,q.top);bottom=Math.min(bottom,q.bottom);}}
    if(right<=l||bottom<=t)return null;return {x:(l+right)/2,y:(t+bottom)/2,width:r.width,height:r.height};
  }
  function boundLabels(e){
    if(!e||e.tagName!=='INPUT'||!/^(radio|checkbox)$/i.test(e.type))return [];
    return [...(e.labels||[])].filter(lbl=>lbl&&lbl.tagName==='LABEL'&&visible(lbl));
  }
  // The visible part of a styled radio can be the text above a custom
  // amount box. Measure the text itself, never click the box or the label.
  function radioLabelPoint(e,label){
    const active=known+',a,select,textarea,iframe,object,embed,[onclick],[contenteditable],[inert],[data-wallet],[data-payment-method]';
    if(e.labels.length!==1||label.control!==e||label.form!==e.form||
       label.closest(active)||Array.from(label.querySelectorAll(active)).some(node=>node!==e)||
       label.onclick||label.shadowRoot||!document.createRange)return null;
    const mid=rectCenter(label);
    if(!mid)return null;
    const center=deepElementFromPoint(mid.x,mid.y);
    const field=center?.tagName==='INPUT'&&/^(text|number)$/.test(center.type);
    if(field){
      if(!e.form||center.form!==e.form||!safeValueCarrier(center)||financialAction(center,'',center,'amount')||
         !center.matches(':enabled:not([readonly],[role],[onclick],[aria-disabled="true" i])')||
         !label.contains(center)&&(center.parentElement!==label.parentElement||e.parentElement!==label.parentElement||
          !/^(decimal|numeric)$/.test(center.inputMode)&&center.type!=='number'))return null;
    }else if(center!==e&&(!label.contains(center)||center?.closest(active+',[tabindex]')))return null;
    const walker=document.createTreeWalker(label,4),range=document.createRange();
    for(let i=0,n;i<40&&(n=walker.nextNode());i++){
      const owner=n.parentElement;
      if(!spaces(n.data)||!visible(owner)||owner.closest(active+',input,[tabindex]'))continue;
      range.selectNodeContents(n);
      for(const r of Array.from(range.getClientRects()).slice(0,4)){
        const x=r.left+r.width/2,y=r.top+r.height/2;
        if(r.width>0&&r.height>0&&x>=0&&y>=0&&x<innerWidth&&y<innerHeight&&
           deepElementFromPoint(x,y)===owner)return {x:x/innerWidth,y:y/innerHeight};
      }
    }
    return null;
  }
  function safeRect(e){
    const pt=rectCenter(e);
    const lbls=boundLabels(e);
    const radio=setup&&e.tagName==='INPUT'&&e.type==='radio'&&lbls.length===1;
    if(pt){
      const hit=deepElementFromPoint(pt.x,pt.y);
      if(deepContains(e,hit)||(!radio&&lbls.some(lbl=>deepContains(lbl,hit))))return {x:pt.x/innerWidth,y:pt.y/innerHeight};
      if(radio&&deepContains(lbls[0],hit)&&passiveLabel(lbls[0],e))return {x:pt.x/innerWidth,y:pt.y/innerHeight};
    }
    if(radio){
      const style=getComputedStyle(e);
      if(!pt||pt.width<=4||pt.height<=4||style.clip&&style.clip!=='auto'||style.clipPath&&style.clipPath!=='none'||
         deepContains(lbls[0],deepElementFromPoint(pt.x,pt.y)))return radioLabelPoint(e,lbls[0]);
      return null;
    }
    if(lbls.length&&(!pt||pt.width<=4||pt.height<=4)){
      for(const lbl of lbls){
        const lpt=rectCenter(lbl);if(!lpt)continue;
        const lhit=deepElementFromPoint(lpt.x,lpt.y);
        if(deepContains(lbl,lhit)||deepContains(e,lhit))return {x:lpt.x/innerWidth,y:lpt.y/innerHeight};
      }
    }
    return null;
  }
  function ownedScope(sc,e){return sc.kind==='page'||deepContains(sc.root,e)||sc.owner===e||(state.opener?.surface===sc.root&&state.opener.node===e);}
  // Each sample is from one semantically identified, visible value carrier. Plain
  // body/nearby text, all options' text, and a supplied expected value are not samples.
  function measured(e,label,fuzzyPrefix=false){
    if(!visible(e)||!safeValueCarrier(e))return null;
    const k=key(label),names=labels(e),text=short(rendered(e,true,301),300),aria=short(attr(e,'aria-label'),300),rt=role(e);
    const tokens=fuzzyPrefix?k.split(/[^a-z0-9]+/u).filter(Boolean):[];
    const prefixMatches=p=>{const kp=key(p);if(kp===k)return true;if(!fuzzyPrefix||k.length<4)return false;if(kp.includes(k))return true;return tokens.length>=2&&tokens.every(t=>kp.includes(t));};
    const split=v=>{const m=/^(.{1,150}?)\s*(?::|：|\s[–—-]\s)\s*(.{1,150})$/u.exec(spaces(v));return m&&prefixMatches(m[1])?short(m[2]):null;};
    const dynamic=[split(aria),split(text)].filter(Boolean),matches=names.some(s=>key(s)===k)||key(name(e))===k||dynamic.length>0;
    if(!matches)return null;
    const values=[],put=v=>{const t=short(v,150);if(t&&!values.includes(t))values.push(t);};
    if(e.tagName==='SELECT'){if(e.multiple)return [];if(e.selectedIndex<0)return [''];const o=e.options[e.selectedIndex];if(o){put(o.textContent);put(o.value);}}
    else if(choice(e)){const state=publicChoice(e);if(typeof state?.checked==='boolean')put(String(state.checked));}
    else if(e.tagName==='INPUT'||e.tagName==='TEXTAREA'){if(e.value==='')values.push('');else put(e.value);}
    else if(e.tagName==='OUTPUT'){const visibleText=spaces(rendered(e,true,301));if(!visibleText)values.push('');else put(visibleText);}
    else if(['listbox','menu','radiogroup','tablist'].includes(rt)){
      const groups={listbox:['[role="listbox" i]','[role="option" i][aria-selected="true" i]'],menu:['[role="menu" i]','[role="menuitemradio" i][aria-checked="true" i],[role="menuitemcheckbox" i][aria-checked="true" i]'],radiogroup:['[role="radiogroup" i]','[role="radio" i][aria-checked="true" i]'],tablist:['[role="tablist" i]','[role="tab" i][aria-selected="true" i]']};
      const [owner,selector]=groups[rt],sels=nodes(e,selector).filter(n=>visible(n)&&n.closest(owner)===e);if(sels.length===1)put(name(sels[0]));else if(!sels.length)values.push('');
    }
    else {
      if(e.hasAttribute('aria-valuetext'))put(attr(e,'aria-valuetext'));if(e.hasAttribute('aria-valuenow'))put(attr(e,'aria-valuenow'));
      for(const a of ['aria-selected','aria-checked','aria-pressed'])if(/^(true|false|mixed)$/.test(attr(e,a)))put(attr(e,a));
      // An option is evidence of its own *explicit state*, never of a changed
      // parent value merely because its visible option text happens to match.
      if(!/^(option|menuitem|menuitemcheckbox|menuitemradio)$/.test(rt)){for(const v of dynamic)put(v);if(text&&key(text)!==k)put(text);}
    }
    return values;
  }
  function baseline(sc,verify){if(!verify||!sc.root)return null;
    const candidates=new Set(nodes(sc.root,valueControls));if(is(sc.root,valueControls))candidates.add(sc.root);if(sc.owner)candidates.add(sc.owner);if(state.opener?.surface===sc.root)candidates.add(state.opener.node);
    const collect=fuzzyPrefix=>{const samples=[];for(const e of candidates){if(!visible(e)||!safeValueCarrier(e)||(!sc.root.contains(e)&&!safeRect(e)))continue;const vals=measured(e,verify.label,fuzzyPrefix);if(vals!==null)samples.push({node:e,values:vals});if(samples.length>1)return {ambiguous:true};}return samples.length===1?samples[0]:null;};
    const exact=collect(false);
    if(exact)return exact;
    return collect(true);
  }
  const oldVisible=e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return r.width>0&&r.height>0&&s.visibility!=='hidden'&&s.display!=='none';};
  const fieldLabel=e=>spaces(attr(e,'aria-label')||e.placeholder||e.labels?.[0]?.textContent||e.name||attr(e,'title')||'Text field').slice(0,120);
  const legacyFields=()=>nodes(document,'input:not([type]),input[type="text" i],input[type="search" i],input[type="number" i],input[type="date" i],input[type="range" i],textarea').filter(oldVisible);
  // Never infer a base amount from a fee quote, a prompt or the value of
  // an inactive custom field. Only the comparison leaves this world.
  function amountState(sc,cents,fee){
    const read=state.reading;
    if(!read?.choices||!read.fields||sc.kind!=='page'||!sameScope(sc,read.sc)||window!==top||
       location.protocol!=='https:'||/(?:^|\/)(?:login|signin|sign-in|auth|checkout|payment|captcha|challenge)(?:\/|$)/i.test(location.pathname)||
       !Number.isSafeInteger(cents)||cents<=0||cents>99999999)return null;
    const fees=read.rows.filter(r=>r.policy.fee);
    if(fees.length>1||fee&&fees[0]?.node!==fee)return null;
    const base=fees[0];
    if(base&&(!visible(base.node)||!samePolicy(base.policy,interactivePolicy(base.node))))return null;
    const meta=e=>key([e.name,e.id,e.placeholder,attr(e,'title'),e.autocomplete,...labels(e)].join(' ').replace(/([a-z])([A-Z])/g,'$1 $2').replace(/[-_.:]+/g,' '));
    const amountHint=/\bamount\b|^(?:gift|contribution|donation|pledge)$/;
    const other=/^(?:other|custom)(?: amount)?$/i;
    const preset=s=>/^(?:\$\s*|usd\s+)(\d{1,6}(?:\.\d{1,2})?)$/i.exec(s)?.[1];
    const parse=s=>{
      if(!/^\d{1,6}(?:\.\d{1,2})?$/.test(s))return null;
      const [units,fraction='']=s.split('.');
      return +units*100+Number(fraction.padEnd(2,'0'));
    };
    const compare=s=>{
      if(s==='')return 'blank';
      const value=parse(s);
      return value===null?'unknown':value===cents?'matched':'mismatch';
    };
    const eligible=e=>e?.form instanceof HTMLFormElement&&(!base||e.form===base.node.form)&&
      e.form.contains(e)&&visible(e)&&safeValueCarrier(e)&&!interactivePolicy(e).privateForm&&
      !e.matches(':disabled,[aria-disabled="true" i],[is],[role],[readonly]')&&
      !/\b(?:code|card|pin|routing|account|bank|iban|credential|password|login|contact|phone|address|zip|postal|name|customer|member|birth|message|comment|note|reference|identifier|fee|fees|tip|tax|total|price|discount|balance|quantity)\b/.test(meta(e));
    const radios=nodes(sc.root,'input[type="radio" i]').filter(e=>visible(e)&&(preset(name(e))||other.test(name(e))||amountHint.test(key(e.name).replace(/[_-]/g,' '))));
    const selected=radios.filter(e=>e.checked);
    if(selected.length>1||radios.some(e=>e.form!==radios[0].form||e.name!==radios[0].name))return null;
    const active=selected[0];
    function alternative(){
      const custom=radios.filter(e=>other.test(name(e)));
      if(custom.length!==1||!custom[0].name||!eligible(custom[0]))return null;
      const row=read.rows.find(r=>r.node===custom[0]);
      if(!row||row.policy.blocked||!samePolicy(row.policy,interactivePolicy(row.node))||row.text!==name(row.node))return null;
      const missed=state.missedRadio;
      const exposed=missed&&missed.key!==read.key&&missed.node===row.node&&missed.number===row.number&&
        missed.text===row.text&&samePolicy(missed.policy,row.policy)&&!!safeRect(row.node);
      return {number:row.number,expected_label:row.text,...(exposed?{exposed:true}:{})};
    }
    if(radios.length&&!active){
      // Only a complete, genuinely unselected amount group may suggest Other.
      const first=radios[0],option=alternative();
      if(!option||!radios.some(e=>preset(name(e)))||!base&&!amountHint.test(key(first.name)))return null;
      const group=Array.from(first.form.elements).filter(e=>e.type==='radio'&&e.name===first.name);
      if(group.length!==radios.length||group.some(e=>e.checked||!radios.includes(e)||
         !read.choices.some(c=>c.node===e&&c.text===name(e)&&c.checked===false)))return null;
      return {status:'blank',other:option};
    }
    if(active){
      if(!eligible(active)||!read.choices.some(c=>c.node===active&&c.text===name(active)&&c.checked))return null;
      const amount=preset(name(active));
      if(amount){
        const explicit=attr(active,'value');
        if(explicit&&explicit!=='on'&&parse(explicit)!==parse(amount))return null;
        const status=compare(amount);
        return {status,node:active,other:status==='mismatch'?alternative():null};
      }
      if(!other.test(name(active)))return null;
    }
    const fields=legacyFields();
    const matches=fields.filter(e=>e.tagName==='INPUT'&&/^(text|number)$/.test(e.type)&&visible(e)&&
      (amountHint.test(meta(e))||other.test(name(e))||active&&!meta(e)&&/^(number|decimal|numeric)$/.test(e.inputMode||e.type)));
    if(matches.length!==1)return null;
    const node=matches[0];
    if(!eligible(node)||active&&active.form!==node.form||!base&&!active&&!amountHint.test(meta(node))||
       financialAction(node,'',node,'amount'))return null;
    const index=fields.indexOf(node),position=read.fields.findIndex(f=>f.node===node&&f.index===index&&f.form===node.form);
    if(position<0||read.fields[position].label!==fieldLabel(node)||node.validity.badInput)return null;
    return {status:compare(node.value),number:position+1,node};
  }
  if(op==='probe'){
    const a=state.action;if(!a||a.token!==args.token||!a.verify||!a.baseline)return {actual:null,changedMatch:false};
    const sc=surface(),e=a.baseline.node;
    if(!ownedScope(sc,e))return {actual:null,changedMatch:false};
    if(a.amount){
      const now=amountState(sc,args.cents,e);
      if(now?.status!=='matched'||now.node!==a.amount)return {actual:null,changedMatch:false};
    }
    const now=baseline(sc,a.verify);if(!now||now.node!==e)return {actual:null,changedMatch:false};
    const value=now.values.find(v=>key(v)===key(a.verify.value));return {actual:value??now.values[0]??null,changedMatch:!!value&&a.baseline.values.length>0&&!a.baseline.values.some(v=>key(v)===key(value))};
  }
  const sc=surface();
  if(op==='landmarks'){
    const labels=[],seen=new Set();
    const selector=known+(sc.kind==='page'?'':',a[href]');
    if(sc.root)for(const el of nodes(sc.root,selector).slice(0,600)){
      if(!(el instanceof HTMLElement)||!visible(el)||isValueInput(el)||el.tagName==='INPUT'||el.isContentEditable)continue;
      const r=el.getBoundingClientRect();
      if(r.bottom<0||r.right<0||r.top>=innerHeight||r.left>=innerWidth)continue;
      const pt=safeRect(el);
      if(!pt||interactivePolicy(el).blocked)continue;
      const label=short(name(el),96);
      if(!label||seen.has(label))continue;
      seen.add(label);labels.push({label,x:Math.floor(pt.x*args.width),y:Math.floor(pt.y*args.height)});
      if(labels.length>=14)break;
    }
    const read=globalThis.__fieldworkUnitControls?.reading;
    if(setup&&read?.choices&&read.key===args.key&&sc.kind==='page'&&sameScope(sc,read.sc)&&read.scopeIdentity===scopeIdentity(sc)){
      const active=read.rows.filter(r=>r.policy.fee&&!r.policy.blocked);
      if(active.length===1){
        const r=active[0],e=r.node,pt=e.isConnected&&visible(e)&&safeRect(e);
        if(pt&&!e.checked&&!e.indeterminate&&key(name(e))===key(r.text)&&samePolicy(r.policy,interactivePolicy(e))){
          const box=e.getBoundingClientRect(),scaleX=args.width/innerWidth,scaleY=args.height/innerHeight;
          const fee={number:r.number,x:Math.floor(pt.x*args.width),y:Math.floor(pt.y*args.height),
            left:Math.max(0,box.left*scaleX),right:Math.min(args.width,box.right*scaleX),
            top:Math.max(0,box.top*scaleY),bottom:Math.min(args.height,box.bottom*scaleY)};
          if(fee.right>fee.left&&fee.bottom>fee.top)
            return {scope:sc.kind,fee,labels:[{label:r.text,x:fee.x,y:fee.y},...labels.slice(0,13)]};
        }
      }
    }
    const wanted=key(args.focusLabel);
    // The private node list remains in the isolated world. Do not bind by label alone.
    if(wanted&&read&&args.key===read.key&&sameScope(sc,read.sc)&&read.scopeIdentity===scopeIdentity(sc)){
      const live=read.rows.filter(r=>key(r.text)===wanted&&r.node.isConnected&&visible(r.node)&&
        safeRect(r.node)&&key(name(r.node))===wanted);
      if(live.length===1){
        const r=live[0],pt=safeRect(r.node),policy=interactivePolicy(r.node);
        if(pt&&!policy.blocked&&samePolicy(policy,r.policy)){
          const choice={label:r.text,number:r.number,x:Math.floor(pt.x*args.width),y:Math.floor(pt.y*args.height)};
          return {scope:sc.kind,labels:[choice,...labels.filter(l=>key(l.label)!==wanted)].slice(0,14),choice};
        }
      }
    }
    return {scope:sc.kind,labels};
  }
  if(op==='read'){
    const old=state.opener;if(old?.previous===sc.root)state.opener=null;else if(old&&!old.surface&&sc.root&&sc.kind!=='page'){
      // Only attribute an opener to the surface it actually controls, or to a
      // focus-trapping overlay opened by that dispatch. No cached hidden-page text.
      const tied=sc.owner===old.node||sc.root===old.node.popoverTargetElement||refs(old.node,'aria-controls').includes(sc.root)||refs(old.node,'aria-owns').includes(sc.root);
      const openedOverlay=old.previous===document.body&&['dialog','popover'].includes(sc.kind)&&!old.node.hasAttribute('aria-controls');
      if(tied||openedOverlay||(sc.kind==='dialog'&&sc.root.contains(document.activeElement)))old.surface=sc.root;else state.opener=null;
    }else if(old?.surface!==sc.root)state.opener=null;
    const rows=rowsIn(sc);for(const row of rows)row.policy=interactivePolicy(row.node);
    state.reading={key:args.key,url:location.href,sc,scopeIdentity:scopeIdentity(sc),rows,armed:null,
      choices:args.guardChoices===true?currentChoices(rows):null};
    const root=sc.root;
    const findMainLandmark=r=>{
      if(!r)return null;
      const directs=nodes(r,'main,[role="main" i]').filter(visible);
      let bestDirect=null,bestDirectLen=-1;
      for(const cand of directs){
        const len=rendered(cand,false,6000).trim().length;
        if(len>bestDirectLen){bestDirect=cand;bestDirectLen=len;}
      }
      if(bestDirect&&bestDirectLen>=40)return bestDirect;
      let bestCand=null,bestCandLen=-1;
      for(const sel of ['#search','[data-component-type="s-search-results"]','#main-content','#main','article']){
        for(const cand of nodes(r,sel)){
          if(!visible(cand))continue;
          const len=rendered(cand,false,6000).trim().length;
          if(len>=120&&len>bestCandLen){bestCand=cand;bestCandLen=len;}
        }
      }
      if(bestCand)return bestCand;
      return bestDirect;
    };
    const detectedMain=sc.kind==='page'?findMainLandmark(root):null;
    const rootText=rendered(root).trim();
    let main=detectedMain,full=rootText;
    if(detectedMain&&visible(detectedMain)){
      const mainText=rendered(detectedMain).trim();
      let narrowMain=false;
      if(sc.kind==='page'&&rootText.length>mainText.length){
        const chromeNodes=nodes(root,'nav,header,footer,[role="navigation" i],[role="banner" i],[role="contentinfo" i]').filter(e=>visible(e)&&!deepContains(detectedMain,e)&&!deepContains(e,detectedMain));
        const topChrome=chromeNodes.filter(e=>!chromeNodes.some(other=>other!==e&&deepContains(other,e)));
        let chromeOutsideMain=0;
        for(const c of topChrome)chromeOutsideMain+=rendered(c,false,12000).trim().length;
        const outsideContent=Math.max(0,rootText.length-mainText.length-chromeOutsideMain);
        if(outsideContent>=350&&outsideContent>mainText.length*1.2)narrowMain=true;
      }
      if(narrowMain){main=null;full=rootText;}
      else{full=mainText;}
    }
    const rowPattern=text=>{
      const norm=key(text)
        .replace(/[$€£¥]\s*\d[\d,.]*/g,'#')
        .replace(/\b\d{1,2}:\d{2}(?:\s*(?:am|pm))?\b/g,'#')
        .replace(/\b[a-z]*\d+[a-z0-9.,-]*\b/g,'#');
      const tokens=norm.split(' ');
      if(tokens.length>=4){
        return tokens.map((tok,i)=>i>0&&/^[a-z]{1,2}[,.:;]?$/.test(tok)?'_':tok).join(' ');
      }
      return norm;
    };
    const deCrowd=list=>{
      const containerCounts=new Map();
      const rowContainer=new Map();
      for(const r of list){
        const item=r.node.closest?.('li,[role="listitem" i],[role="row" i],[role="option" i]');
        const c=item&&item.parentElement;
        if(c){rowContainer.set(r,c);containerCounts.set(c,(containerCounts.get(c)||0)+1);}
      }
      const patternCounts=new Map();
      const listSeen=new Map();
      const primary=[],deferred=[];
      for(const r of list){
        const pat=rowPattern(r.text);
        const pCount=(patternCounts.get(pat)||0)+1;
        patternCounts.set(pat,pCount);
        const c=rowContainer.get(r);
        const bigList=c&&(containerCounts.get(c)||0)>=10;
        const cCount=bigList?((listSeen.get(c)||0)+1):0;
        if(bigList)listSeen.set(c,cCount);
        if(pCount>4||(bigList&&cCount>6))deferred.push(r);
        else primary.push(r);
      }
      return {primary,deferred};
    };
    const q=key(args.query),exact=q?rows.filter(r=>key(r.text)===q):[];
    let hits;
    if(q){
      hits=[...exact,...rows.filter(r=>key(r.text)!==q&&key(r.text).includes(q))];
      if(!hits.length){
        const tokens=q.split(/[^a-z0-9]+/u).filter(Boolean);
        if(tokens.length>=2)hits=rows.filter(r=>{const k=key(r.text);return tokens.every(t=>k.includes(t));});
      }
      if(!hits.length&&['dialog','popover','expanded'].includes(sc.kind)&&rows.length<=12){
        hits=rows;
      }
    }else if(rows.length>35){
      if(main){
        const m=deCrowd(rows.filter(r=>deepContains(main,r.node)));
        const o=deCrowd(rows.filter(r=>!deepContains(main,r.node)));
        hits=[...m.primary,...o.primary,...m.deferred,...o.deferred];
      }else{
        const d=deCrowd(rows);
        hits=[...d.primary,...d.deferred];
      }
    }else{
      hits=rows;
    }
    if(!q&&hits.some(r=>r.cartRow))hits=[...hits.filter(r=>r.cartRow),...hits.filter(r=>!r.cartRow)];
    const controls=hits.slice(0,35).map(({number,text,node,cartRow,policy})=>{
      return {number,text,...publicChoice(node,policy),...(policy.fee&&!policy.blocked?{feeOption:true}:{}),...(cartRow?{cartRow}:{}),...(policy.blocked?{disabled:true,unavailable:policy.protectedControl?'protected':'disabled'}:{})};
    });
    const scopeLabel=sc.kind==='page'||!sc.root?'':short(labels(sc.root)[0]||'',150)||short(sc.owner&&visible(sc.owner)?name(sc.owner):'')||'';
    const links=[],images=[],seen=new Set();
    for(const e of [...nodes(main,'a[href]'),...nodes(root,'a[href]')]){if(links.length>=500)break;if(!visible(e))continue;const text=spaces(rendered(e,true,300)).slice(0,150)||short(attr(e,'aria-label'));const id=e.href+'|'+text;if(!text||seen.has(id))continue;seen.add(id);links.push({text,href:e.href,priority:e.closest('h1,h2,h3')||e.querySelector('h1,h2,h3')?2:0});}
    for(const e of nodes(root,'img')){if(images.length>=30)break;const r=e.getBoundingClientRect();if(visible(e)&&r.width>=80&&r.height>=60)images.push({url:e.currentSrc||e.src,alt:attr(e,'alt').slice(0,200),width:e.naturalWidth,height:e.naturalHeight});}
    // Field/menu dispatch remains on its audited legacy path. Preserve that path's
    // original *global* index (including open shadow roots), and never advertise one it cannot resolve safely.
    const fields=[],selects=[],comboboxes=[];
    const fieldNodes=legacyFields().slice(0,30);
    const fieldIndexByNode=new WeakMap();
    fieldNodes.forEach((e,index)=>{if(deepContains(root,e)&&visible(e)&&safeValueCarrier(e)){const label=fieldLabel(e);const extra=e.tagName==='INPUT'&&e.type==='range'?{type:'range',min:e.min||'',max:e.max||'',value:e.value||''}:{};fields.push({index,label,...extra});fieldIndexByNode.set(e,fields.length);}});
    // Retain renderer-local identities only. The host fill API uses the
    // filtered fields position, then its underlying global field index.
    if(setup)state.reading.fields=fields.map(({index,label})=>({index,label,node:fieldNodes[index],form:fieldNodes[index].form}));
    nodes(document,'select').filter(oldVisible).slice(0,30).forEach((e,index)=>{if(!deepContains(root,e)||!visible(e)||sensitive(e)||e.disabled||e.multiple)return;const label=spaces(attr(e,'aria-label')||e.labels?.[0]?.textContent?.replace(e.textContent,'')||e.name||'Select menu').slice(0,120);selects.push({index,label,options:[...e.options].slice(0,50).map((o,i)=>({number:i+1,text:spaces(o.textContent||'').slice(0,120),disabled:o.disabled||!!o.parentElement?.disabled,selected:o.selected}))});});
    const rowNumByNode=new WeakMap(rows.map(r=>[r.node,r.number]));
    for(const e of nodes(root,'[role="combobox" i],[aria-haspopup="listbox" i]')){
      if(comboboxes.length>=25)break;
      if(!visible(e)||sensitive(e))continue;
      const label=short(name(e)||attr(e,'placeholder')||attr(e,'name'),120);
      if(!label)continue;
      const val=safeValueCarrier(e)?spaces(e.tagName==='INPUT'?e.value:(attr(e,'aria-valuetext')||rendered(e,true,120))).slice(0,120):'';
      comboboxes.push({label,value:val&&key(val)!==key(label)?val:'',expanded:key(attr(e,'aria-expanded'))==='true',controlNumber:rowNumByNode.get(e)||null,fieldNumber:fieldIndexByNode.get(e)||null});
    }
    // Keep a store's heading and stock on one line only when the DOM actually
    // groups them. Never join adjacent cards or add text outside the visible read.
    const pageText=full.slice(args.offset,args.offset+6500);
    const stockRows=[];
    if(root&&/\bin stock\b/i.test(pageText)&&/\b(?:pickup|pick up|store|curbside)\b/i.test(pageText)){
      for(const h of nodes(root,'h2,h3,h4,h5,h6,[role="heading"]').slice(0,60)){
        if(!visible(h))continue;
        let card=parentHost(h);
        for(let depth=0;card&&card!==root&&depth<6;depth++,card=parentHost(card)){
          if(card.querySelectorAll('h2,h3,h4,h5,h6,[role="heading"]').length!==1)break;
          const row=rendered(card,false,700).trim();
          if(row.length>600)break;
          if(!/\bin stock\b/i.test(row))continue;
          if((row.match(/\bin stock\b/gi)||[]).length===1&&pageText.includes(row)){
            const line=spaces(row);
            if(!stockRows.includes(line))stockRows.push(line);
          }
          break;
        }
        if(stockRows.length>=12)break;
      }
    }
    return {url:location.href,title:String(document.title||'').slice(0,500),text:pageText,...(stockRows.length?{stockRows}:{}),total:full.length,controls,control_scope:{kind:sc.kind,label:scopeLabel,total:rows.length,truncated:controls.length<rows.length},links,images,fields,selects,...(comboboxes.length?{comboboxes}:{})};
  }
  const read=state.reading;
  if(!read||read.key!==args.key||read.url!==location.href||!sameScope(sc,read.sc)||read.scopeIdentity!==scopeIdentity(sc)||!sc.root)return fault('stale','The control surface changed or is ambiguous. Read it again.');
  if(op==='amount'){
    const proof=amountState(sc,args.cents);
    return proof?{status:proof.status,number:proof.number,other:proof.other}:{status:'unknown'};
  }
  const wanted=key(args.expected_label),rows=rowsIn(sc),matches=list=>{const primary=list.filter(r=>key(r.text)===wanted);if(primary.length)return primary;return list.filter(r=>r.visibleText&&key(r.visibleText)===wanted);};
  const closestLabels=(list,targetKey,limit=5)=>{
    if(!targetKey||!list.length)return [];
    const rawTokens=targetKey.split(/[^a-z0-9]+/u).filter(t=>t.length>=2||(t.length===1&&/[0-9]/.test(t)));
    const stem=t=>t.length>=4&&t.endsWith('s')?t.slice(0,-1):t;
    const tokens=[...new Set(rawTokens.map(stem))];
    const safeRows=[],scored=[],seenText=new Set();
    for(const r of list){
      if(!r||!r.text||interactivePolicy(r.node).blocked)continue;
      const rk=key(r.text);
      if(!rk||seenText.has(rk))continue;
      seenText.add(rk);
      safeRows.push(r);
      let score=0;
      if(rk.includes(targetKey))score=100-Math.min(40,Math.abs(rk.length-targetKey.length)/3);
      else if(targetKey.includes(rk)&&rk.length>=3)score=75;
      else if(tokens.length){
        let hits=0;
        for(const t of tokens)if(rk.includes(t))hits++;
        if(hits>0){
          const rTokens=rk.split(/[^a-z0-9]+/u).filter(t=>t.length>=2||(t.length===1&&/[0-9]/.test(t)));
          score=hits*20+(hits/tokens.length)*25+(hits/Math.max(rTokens.length,1))*10;
        }
      }
      if(score>0)scored.push({text:r.text,number:r.number,score});
    }
    if(scored.length){
      scored.sort((a,b)=>b.score-a.score||a.number-b.number);
      return scored.slice(0,limit);
    }
    return safeRows.length<=limit?safeRows.map(r=>({text:r.text,number:r.number})):[];
  };
  const closestHint=list=>{
    const near=closestLabels(list,wanted,5);
    if(!near.length)return '';
    return ' Closest visible controls in this surface: '+near.map(c=>JSON.stringify(c.text)).join(', ')+'. Retry click_control with an exact visible expected_label (omit number when unique), or call read_page(query=...).';
  };
  // A visual retry must identify the exact same, uniquely visible member of
  // a repeated label, from this reading. Never relax normal name/number lookup.
  const visual=args.visualChoice;
  const atCenter=(node,v)=>{
    const pt=safeRect(node);
    return pt&&Math.floor(pt.x*v.width)===v.x&&Math.floor(pt.y*v.height)===v.y;
  };
  const currentMatches=list=>{
    const all=matches(list);
    if(!visual)return all;
    const visibleRows=all.filter(r=>safeRect(r.node));
    if(visibleRows.length!==1||visibleRows[0].node!==read.rows[visual.number-1]?.node||
       !atCenter(visibleRows[0].node,visual)||Date.now()>visual.until)return [];
    return visibleRows;
  };
  const number=args.number,nWas=number==null?null:read.rows[number-1],nNow=number==null?null:rows[number-1];
  let was=visual?matches(read.rows).filter(r=>r.number===visual.number):matches(read.rows),now=currentMatches(rows);
  // Only an explicitly numbered, stable match can disambiguate disabled duplicates.
  // A protected sibling or a second actionable candidate remains a conflict.
  const originals=was;
  const uniqueEnabled=(target,candidates)=>!visual&&nWas&&target&&nWas.node===target.node&&
    originals.length>1&&originals.length===candidates.length&&originals.includes(nWas)&&
    candidates.includes(target)&&!nWas.policy.blocked&&candidates.every((row,i)=>{
     const pol=interactivePolicy(row.node);
     return row.node===originals[i].node&&samePolicy(pol,originals[i].policy)&&!pol.protectedControl&&
       (row===target?!pol.disabled:pol.disabled);
    });
  const narrowed=uniqueEnabled(nNow,now);
  if(narrowed){was=[nWas];now=[nNow];}
  // A real present but forbidden destination is never described as a recoverable miss.
  const policies=[...new Set([...now,nNow].filter(Boolean))].map(r=>interactivePolicy(r.node));
  if(policies.some(p=>p.protectedControl))return {...fault('policy','The control or its form is protected. No input was sent. Do not use a different input method.'),refusal:'protected',
    exactProtected:was.length===1&&now.length===1&&now[0].node===was[0].node&&key(now[0].text)===wanted&&
      key(was[0].text)===wanted&&(number==null||nWas===was[0]&&nNow===now[0])&&interactivePolicy(now[0].node).protectedControl};
  if(choicesChanged(read.choices,rows))return fault('intent-conflict','Choices changed. Read the page again. No input was sent.');
  if(policies.some(p=>p.disabled))return {...fault('policy','A matching control is disabled. No input was sent. Read current controls and check prerequisites. Only use a verified enabled control by its current number and exact name.'),refusal:'disabled'};
  if(!was.length&&!now.length&&!nWas&&!nNow){
    // A matching hidden/disabled control or another surface is a conflict, not
    // an invitation to send input by a less constrained mechanism.
    const outside=nodes(document,known+',a[href]').some(e=>(!deepContains(sc.root,e)||!visible(e))&&key(name(e))===wanted);
    return outside?fault('intent-conflict','The requested name is outside the active surface. No input was sent.'):fault('not-found','No control with that name was found in the current surface.'+closestHint(rows));
  }
  if(op==='prepare'&&!visual&&!args.verify&&was.length>1&&now.length===was.length&&
    (number==null||(was.includes(nWas)&&now.includes(nNow)&&nWas.node===nNow.node))&&
    now.every((r,i)=>r.node===was[i].node&&r.type===was[i].type&&r.role===was[i].role&&
      key(r.text)===wanted&&samePolicy(interactivePolicy(r.node),was[i].policy))){
    return {...fault('intent-conflict','Several current controls have that exact name. No input was sent.'),ambiguous:true};
  }
  if(was.length!==1||now.length!==1||was[0].node!==now[0].node||!sameBinding(was[0],now[0])||was[0].role!==now[0].role||was[0].type!==now[0].type||(number!=null&&(nWas!==was[0]||nNow!==now[0])))return fault('intent-conflict','The number and exact name do not identify one unchanged control in this surface. No input was sent.'+(!was.length&&!now.length?closestHint(rows):''));
  const target=now[0],policy=interactivePolicy(target.node);
  if(!target.cartRow&&/\/(?:cart|shopping-?cart|bag|basket)(?:[/.]|$)/i.test(new URL(location.href).pathname)&&
     (/^[+\-\u2212]$/.test(target.visibleText)||/^(?:[+\-\u2212]|minus|plus|(?:decrease|increase) quantity for (?:model|item|sku|product) .+ \(\d+ to \d+\))$/i.test(target.text)||
      /\b(?:increment|increase|plus)\b/i.test(target.text)&&/\b(?:decrement|decrease|minus)\b/i.test(target.text)))return fault('policy','There is no verified quantity direction and item. No click was sent.');
  if(target.cartRow&&(visual||key(target.text)!==wanted||target.cartRow.quantity===1&&target.cartRow.direction==='decrease'))return fault('policy','This item or quantity change is not available. No click was sent.');
  if(!samePolicy(policy,was[0].policy))return fault('policy','The control’s form or destination changed since it was read. No input was sent.');
  // Normal click arguments cannot select a fee. The host can bind one
  // confirmed public choice to one fresh read. Never fall back to a click.
  const onFee=()=>{
    const p=args.feePoint;
    if(!p)return true;
    if(Date.now()>p.until||p.number!==target.number||!policy.fee)return false;
    const x=(p.x+.5)*innerWidth/p.width,y=(p.y+.5)*innerHeight/p.height;
    const box=target.node.getBoundingClientRect();
    return x>=box.left&&x<box.right&&y>=box.top&&y<box.bottom&&deepElementFromPoint(x,y)===target.node;
  };
  const amount=policy.fee&&args.feeOption===true&&amountState(sc,args.cents,target.node);
  if(policy.fee||args.feeOption){
    if(amount?.status!=='matched')return fault('intent-conflict','The requested base amount could not be verified. No fee was selected.');
    if(!policy.fee||args.feeOption!==true||!read.choices||visual||number==null||!onFee()||
       target.node.checked!==false||target.node.indeterminate||sc.kind!=='page'||
       rows.filter(r=>r.type==='checkbox'&&interactivePolicy(r.node).fee).length!==1)
      return {...fault('policy','The fee option is no longer a unique unchecked choice. No input was sent.'),refusal:'protected'};
  }
  if(op==='prepare'){
    state.missedRadio=null;
    read.armed={token:args.token,node:target.node,policy,amount:amount?.node};
    return {target:target.text,feeOption:policy.fee,visibleText:target.visibleText||'',href:policy.href,formTarget:policy.formTarget,formMethod:policy.formMethod,point:safeRect(target.node)};
  }
  if(op!=='dispatch')return fault('policy','Unknown control operation.');
  const arm=read.armed;read.armed=null;
  if(!arm||arm.token!==args.token||arm.node!==target.node||arm.amount!==amount?.node||!samePolicy(policy,arm.policy))return fault('policy','The approved target, form or destination changed. No input was sent.');
  if(Date.now()>args.until)return fault('policy','The input authorisation expired. No click was sent.');
  if(!safeRect(target.node)){
    const labels=setup&&target.node.type==='radio'?boundLabels(target.node):[];
    const scroll=labels.length===1&&labels[0].control===target.node?labels[0]:target.node;
    scroll.scrollIntoView({block:scroll===target.node?'nearest':'center',inline:'nearest',behavior:'instant'});
  }
  displayCache=new WeakMap();sensitiveForms=new WeakMap();
  const last=rowsIn(sc),remaining=currentMatches(last);
  if(choicesChanged(read.choices,last))return fault('intent-conflict','Choices changed. Read the page again. No input was sent.');
  const finalMatches=narrowed?(uniqueEnabled(last[number-1],remaining)?[last[number-1]]:[]):remaining;
  if(finalMatches.length!==1||finalMatches[0].node!==target.node||!sameBinding(target,finalMatches[0])||finalMatches[0].role!==target.role||finalMatches[0].type!==target.type||(number!=null&&last[number-1]!==finalMatches[0]))return fault('intent-conflict','The approved name or position changed before input. No click was sent.');
  if(!sameScope(sc,surface())||read.scopeIdentity!==scopeIdentity(sc)||!visible(target.node)||!samePolicy(arm.policy,interactivePolicy(target.node)))
    return fault('policy','The approved surface, form or destination changed. No click was sent.');
  if(!safeRect(target.node)){
    if(setup&&sc.kind==='page'&&target.node.type==='radio'&&!args.verify&&!visual)
      state.missedRadio={key:read.key,node:target.node,policy,text:target.text,number:target.number};
    return {...fault('policy','The approved target is obscured. No click was sent.'),refusal:'obscured'};
  }
  let before=baseline(sc,args.verify);
  const opener=state.opener;
  if(!before&&args.verify&&opener?.surface===sc.root&&opener.readout?.node===opener.node&&opener.node.isConnected&&!safeRect(opener.node)){
    // The modal may obscure the controller. Its exact pre-open sample came from
    // an actual visible read, not from behind the current modal.
    const vk=key(args.verify.label);
    const vTokens=vk.split(/[^a-z0-9]+/u).filter(Boolean);
    const v=opener.readout.samples.find(x=>x.label===vk)||(vk.length>=4?opener.readout.samples.find(x=>x.label.includes(vk)||(vTokens.length>=2&&vTokens.every(t=>x.label.includes(t)))):null);
    if(v)before={node:opener.node,values:v.values};
  }
  state.action={token:args.token,verify:args.verify,amount:arm.amount,baseline:before?.ambiguous?null:before};
  const readoutLabels=new Set();
  for(const raw of [...labels(target.node),name(target.node)]){
    const k=key(raw);if(k)readoutLabels.add(k);
    const m=/^(.{1,150}?)\s*(?::|：|\s[–—-]\s)\s*(.{1,150})$/u.exec(spaces(raw));
    if(m&&key(m[1]))readoutLabels.add(key(m[1]));
  }
  const readout=safeValueCarrier(target.node)?{node:target.node,samples:[...readoutLabels].map(label=>({label,values:measured(target.node,label)||[]}))}:null;
  state.opener={node:target.node,previous:sc.root,surface:null,readout};
  // No await and no page/world-evaluated code between the final checks and input.
  if(Date.now()>args.until)return fault('policy','The input authorisation expired. No click was sent.');
  if(policy.fee){
    // Only set native checkedness. No click, input, change, or submission.
    if(!onFee()||target.node.checked||target.node.indeterminate||!(target.node instanceof HTMLInputElement))
      return fault('intent-conflict','The fee choice changed. Recheck it.');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'checked').set.call(target.node,true);
    return {sent:target.node.checked===true};
  }
  HTMLElement.prototype.click.call(target.node);
  return {sent:true};
}
module.exports={controlDocument};
