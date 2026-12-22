'use strict';

// Serialized with controlDocument into its isolated world. This is an
// observation only. No events, selectors from the model or frame access.
// A cart row is useful only if its item, value and direction all agree.
function cartRowProof(sc,rows,dom){
 const {attr,visible,labels,rendered,key,spaces,parentHost,deepContains,nodes,
  sensitive,safeValueCarrier,interactivePolicy,paymentOrCommitPattern}=dom;
 if(sc.kind!=='page'||!sc.root)return;
 const url=new URL(location.href);
 if(url.protocol!=='https:'||url.username||url.password||
    /(?:^|[/?#&=_-])(?:checkout|check-out|payment|billing|wallet|card|login|signin|orders?)(?:[/?#&=._-]|$)/i.test(url.pathname+url.search+url.hash)||
    !/\/(?:cart|shopping-?cart|bag|basket)(?:[/.]|$)/i.test(url.pathname))return;
 const qtyWord=/\b(?:quantity|qty|how many)\b/i;
 const words=x=>spaces(String(x||'').replace(/([a-z])([A-Z])/g,'$1 $2').replace(/[-_.:/#]+/g,' ')).toLowerCase();
 const meta=e=>[...labels(e),...['title','name','id','data-testid','data-test','data-qa','class'].map(a=>attr(e,a))].join(' ');
 const groupMeta=e=>[...labels(e),...['id','data-testid','data-test','class'].map(a=>attr(e,a))].join(' ');
 const positive=/\b(?:increase|increment|plus|add one)\b/i;
 const negative=/\b(?:decrease|decrement|minus|subtract|remove one)\b/i;
 const number=v=>/^[1-9]\d{0,2}$/.test(spaces(v))?Number(v):0;
 const marker=x=>{
  x=key(x);
  if(/^[-\u2212\u2013]$/.test(x))return -1;
  if(x==='+')return 1;
  const label=words(x),pos=positive.test(label),neg=negative.test(label);
  if(pos&&neg)return 0; // the common shared "increment or decrement number"
  return pos?1:neg?-1:0;
 };
 const blocked=/\b(?:buy|delete|submit|purchase|payment|checkout|subscribe|tip|donate|confirm|pay|billing|save|login|address|promo|wishlist|dismiss|cancel|close)\b/i;
 // Some steppers expose identical labels and only a painted +/- symbol.
 // Accept plain, axis-aligned marks with the expected solid arms and empty
 // corners. No screenshot, inferred orientation, CSS position or OCR.
 function signOfIcon(svg){
  if(typeof DOMPoint!=='function')return '';
  const shapes=[...svg.querySelectorAll('path,line,rect,polygon,polyline')];
  if(shapes.length<1||shapes.length>2||svg.querySelector('circle,ellipse,image,text,use,mask,clipPath,foreignObject'))return '';
  try{
   const parts=shapes.map(shape=>{
    const style=getComputedStyle(shape),box=shape.getBoundingClientRect();
    if(style.visibility!=='visible'||style.opacity==='0'||style.display==='none')return null;
    return {box,shape,matrix:shape.getScreenCTM().inverse(),fill:style.fill!=='none'&&style.fillOpacity!=='0',stroke:style.stroke!=='none'&&style.strokeOpacity!=='0'};
   });
   if(parts.includes(null))return '';
   const bound=(field,op)=>op(...parts.map(p=>p.box[field]));
   const l=bound('left',Math.min),t=bound('top',Math.min),w=bound('right',Math.max)-l,h=bound('bottom',Math.max)-t;
   if(w<5||w>100||h>w*1.2)return '';
   const paint=(x,y)=>parts.some(p=>{
    const pt=new DOMPoint(l+w*(.5+x),t+h*.5+w*y).matrixTransform(p.matrix);
    return p.fill&&p.shape.isPointInFill(pt)||p.stroke&&p.shape.isPointInStroke(pt);
   });
   const arm=[-.4,-.25,-.125,0,.125,.25,.4],sides=[-.35,-.2,.2,.35];
   if(!arm.every(x=>paint(x,0))||sides.some(x=>sides.some(y=>paint(x,y))))return '';
   if(h<=w*.25&&sides.every(y=>!paint(0,y)))return '-';
   if(h>=w*.85&&arm.every(y=>paint(0,y)))return '+';
  }catch{} // Unsupported graphic. No geometric evidence.
  return '';
 }
 function button(r){
  const e=r.node;
  if(!e.matches('button,[role="button" i],input[type="button" i]'))return 0;
  const p=interactivePolicy(e);
  if(p.protectedControl||p.requiresExplicitApproval||p.anchor||p.form&&e.type!=='button'||e.hasAttribute('formaction')||
    e.closest('[contenteditable="true" i]')||e.isContentEditable)return 0;
  const hints=[r.text,r.visibleText,...labels(e),attr(e,'title'),attr(e,'name'),attr(e,'id'),
    ...['data-icon','data-action','data-testid','data-test','data-qa','class'].map(k=>attr(e,k))];
  // A decorative SVG is normally aria-hidden. Only use markers on
  // actually painted nodes, never metadata of alternative hidden icons.
  const icons=[...e.querySelectorAll('svg,use,img,[data-icon],i')];
  if(icons.length>8)return 0;
  for(const icon of icons){
   let shown=true;
   for(let n=icon;n&&n!==e;n=parentHost(n)){
    const style=getComputedStyle(n);
    if(n.hidden||style.display==='none'||style.visibility==='hidden'||style.opacity==='0'){shown=false;break;}
   }
   if(!shown)continue;
   for(const k of ['data-icon','data-testid','data-test','aria-label','alt','title','class','id','name'])hints.push(attr(icon,k));
   const ref=attr(icon,'href')||attr(icon,'xlink:href');
   if(/^#[a-z0-9_-]+$/i.test(ref))hints.push(ref);
   if(icon.tagName.toLowerCase()==='svg')hints.push(icon.querySelector('title')?.textContent||'',signOfIcon(icon));
  }
  if(hints.some(t=>t.length>300||blocked.test(words(t))||paymentOrCommitPattern.test(t)))return 0;
  const signs=new Set(hints.map(marker).filter(Boolean));
  if(signs.size!==1)return 0;
  // Contradictory accessible names are refused, except for a neutral shared
  // label. Never infer either direction from the order of the two buttons.
  for(const t of [r.text,r.visibleText,...labels(e)]){
   if(!t||marker(t))continue;
   if(!/^(?:(?:increment|increase|plus) (?:or|and) (?:decrement|decrease|minus)|(?:decrement|decrease|minus) (?:or|and) (?:increment|increase|plus))(?: (?:number|quantity|qty|value))?$/.test(words(t))&&
      !/^(?:qty|quantity|stepper|number)$/.test(words(t)))return 0;
  }
  return [...signs][0];
 }
 const inputs=nodes(sc.root,'input,select,textarea,[role="spinbutton" i],[role="textbox" i],[contenteditable="true" i]').filter(visible);
 if(inputs.length>120||inputs.some(e=>sensitive(e)||!safeValueCarrier(e)&&e.tagName!=='SELECT'))return;
 // A number field in a mixed form is never sufficient. Require a quantity
 // label on the field or its immediate group, or an actual matching pair.
 const qtyInputs=inputs.filter(e=>qtyWord.test(words(meta(e)))||/\b(?:increment|decrement) (?:or|and) (?:decrement|increment)\b/.test(words(meta(e)))||e.type==='number'||e.matches('[role="spinbutton" i]')||
  e.matches('input')&&qtyWord.test(words(groupMeta(parentHost(e)))));
 if(qtyInputs.length>1)return;
 const field=qtyInputs[0];
 if(field&&(!safeValueCarrier(field)||!field.matches('input,[role="spinbutton" i]')||
   field.tagName==='INPUT'&&!['text','number'].includes(field.type)))return;
 const candidates=rows.filter(r=>r.node.matches('button,[role="button" i],input[type="button" i]'));
 if(candidates.length>400)return;
 const marked=candidates.filter(r=>qtyWord.test(words(r.text))||positive.test(words(r.text))||negative.test(words(r.text))||marker(r.visibleText));
 if(marked.length>20)return;
 const starts=field?[field]:marked.map(r=>r.node);
 const groups=new Set();
 for(const start of starts){
  let group=parentHost(start);
  for(let i=0;group&&group!==sc.root&&i<5;i++,group=parentHost(group)){
   const buttons=candidates.filter(r=>deepContains(group,r.node));
   if(!buttons.length)continue;
   if(buttons.length>2)break;
   const signed=buttons.map(button);
   if(!signed.includes(1))continue;
   if(signed.length===2&&!signed.includes(-1))continue;
   if(!field&&!qtyWord.test(words(groupMeta(group)))&&!buttons.some(r=>qtyWord.test(words(r.text))||positive.test(r.text)&&negative.test(r.text)))continue;
   groups.add(group);break;
  }
 }
 if(groups.size!==1)return;
 const group=[...groups][0];
 if(inputs.some(e=>e!==field&&deepContains(group,e)))return;
 if(blocked.test(words(groupMeta(group)))||field&&blocked.test(words(meta(field))))return;
 const buttons=candidates.filter(r=>deepContains(group,r.node));
 const dirs=buttons.map(button);
 if(!field&&buttons.length!==2)return;
 const hints=[];
 if(field){
  if(field.matches('input'))hints.push(number(field.value));
  if(field.hasAttribute('aria-valuenow'))hints.push(number(attr(field,'aria-valuenow')));
  if(field.hasAttribute('step')&&Number(attr(field,'step'))!==1)return;
  if(field.hasAttribute('min')&&Number(attr(field,'min'))>1)return;
 }else{
  const literal=spaces(rendered(group,true,120)).replace(/^(?:quantity|qty)\s*[:=]?\s*/i,'');
  hints.push(number(literal));
 }
 const quantity=hints[0];
 if(!quantity||hints.some(v=>v!==quantity)||buttons.length===1&&quantity!==1)return;
 if(!dirs.includes(1)||buttons.length===2&&!dirs.includes(-1))return;
 if(buttons.length===1&&!qtyWord.test(words(meta(field)+' '+groupMeta(group))))return;
 const full=rendered(sc.root,false,60000);
 if(full.length>=60000)return;
 const counts=[...full.matchAll(/\b(?:quantity|qty)\s*[:=x]?\s*([1-9]\d{0,2})\b/gi)];
 if(counts.some(m=>Number(m[1])!==quantity)||counts.length>1)return;
 const badge=/\b(?:cart|basket|bag)\s*(?:with|contains|has|:|\()?[\s]*([1-9]\d{0,2})\s*items?\b/i;
 for(const text of [full,...rows.map(r=>r.text)]){
  const found=badge.exec(text);if(found&&Number(found[1])!==quantity)return;
 }
 const data={model:['data-model','data-model-number'],sku:['data-sku','data-sku-id'],
  item:['data-item-id','data-item-number'],product:['data-product-id','data-product-number']};
 const collect=(s,ids)=>{
  const re=/\b(sku|model|item|product)\s*(?:(?:id|number|no\.?)\s*)?[:#]?\s*[:#]?\s*([a-z0-9][a-z0-9._-]{2,44})\b/gi;
  // Adjacent inline labels may render as "Item #123Model #AB4" even
  // though the browser separates them visually via CSS gaps.
  const separated=s.replace(/([a-z0-9])(?=(?:sku|model|item|product)\s*(?:id|number|no\.?)?\s*[:#])/gi,'$1 ');
  for(const m of separated.matchAll(re)){
   if(!/\d/.test(m[2]))continue;
   const k=m[1].toLowerCase();
   if(ids[k]&&key(ids[k])!==key(m[2]))return false;
   ids[k]=m[2];
  }
  return true;
 };
 const rowSelector='[data-cart-item],[data-cart-line],[data-line-item],[data-testid="cart-item" i],li,tr,article';
 const owner=group.closest(rowSelector);
 let row=group,identifiers={};
 for(let i=0;i<8&&row&&row!==sc.root;i++,row=parentHost(row)){
  if(row.matches('main,[role="main" i],header,nav,footer,aside'))return;
  const s=rendered(row,false,4000);
  if(s.length>=4000||!collect(s,identifiers))return;
  for(const [k,attrs] of Object.entries(data))for(const a of attrs){
   const value=spaces(attr(row,a));if(!value)continue;
   if(!/^[a-z0-9][a-z0-9._-]{2,44}$/i.test(value)||!/\d/.test(value)||
     identifiers[k]&&key(identifiers[k])!==key(value))return;
   identifiers[k]=value;
  }
  if(owner&&row===owner)break;
  if(!owner&&Object.keys(identifiers).length)break;
 }
 const kind=Object.keys(data).find(k=>identifiers[k]),id=identifiers[kind];
 if(!kind||!row||row===sc.root||owner&&owner!==row||!visible(row))return;
 // Reject conflicting item evidence, separate line containers, and offers
 // with their own quantity controls. Do not merge a second line by SKU.
 const others=nodes(sc.root,rowSelector).filter(e=>visible(e)&&!deepContains(e,row)&&!deepContains(row,e));
 if(others.length>200||others.some(e=>e.matches('[data-cart-item],[data-cart-line],[data-line-item],[data-testid="cart-item" i]')||
    /\b(?:sku|model|item|product)\s*[:#]/i.test(rendered(e,false,1500))))return;
 const all={...identifiers};
 if(!collect(full,all)||Object.keys(all).length!==Object.keys(identifiers).length)return;
 if(marked.some(r=>!deepContains(group,r.node)&&/\b(?:increment|decrement|increase quantity|decrease quantity)\b/i.test(r.text)))return;
 for(let i=0;i<buttons.length;i++){
  const r=buttons[i],direction=dirs[i]===1?'increase':'decrease';
  r.cartRow={kind,id,quantity,direction,identifiers};
  r.cartBinding={field,group,row,minus:buttons[dirs.indexOf(-1)]?.node,plus:buttons[dirs.indexOf(1)]?.node,
   original:r.text,signature:JSON.stringify(r.cartRow)};
  r.text=(dirs[i]===1?'Increase':'Decrease')+' quantity for '+kind+' '+id+' ('+quantity+' to '+(quantity+dirs[i])+')';
  r.visibleText='';
 }
}
module.exports={cartRowProof};
