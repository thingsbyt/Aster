'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {fixture,base}=require('./unit-control-dom-fixture.cjs');
const {UnitControlSession,currentUnitControls,WORLD}=require('../unit-control-surface');
const {ControlLookupMiss}=require('../unit-visual-recovery');
function harness(f,o={}){let live=true,wc=f.wc,view={},auto=true,reviewed=0;const session=new UnitControlSession({
 current:()=>live,location:()=>({view,wc,url:f.loc.href,preview:false}),domains:()=>auto?['fixture.example']:[],destinations:(_p,urls)=>{for(const u of urls)if(!['fixture.example','second.example'].includes(new URL(u).hostname))throw Error('Destination not permitted.');},
 review:async(...a)=>{reviewed++;return o.review?o.review(...a):true;},capture:async(...a)=>o.capture?.(...a),wait:async(ms)=>o.wait?.(ms)});
 const read=q=>session.read(0,q),click=(q,n,v)=>session.click({expected_label:q,...(n===undefined?{}:{number:n}),...(v===undefined?{}:{verify:v})},async()=>JSON.stringify(await read())).then(s=>{try{return JSON.parse(s);}catch{return s;}});
 return {session,read,click,reviewed:()=>reviewed,stop:()=>{live=false;},swap:()=>{view={};},revoke:()=>{auto=false;}};
}
const conflict=e=>!(e instanceof ControlLookupMiss)&&e.unitControlKind==='intent-conflict';
const absent=e=>e instanceof ControlLookupMiss&&e.unitControlKind==='not-found';
const policy=e=>!(e instanceof ControlLookupMiss)&&e.unitControlKind===undefined;
test('live native and ARIA choices report current boolean state without form values',async()=>{
 const f=fixture(),{el,doc}=f,h=harness(f);
 const once=el('input',{type:'radio','aria-label':'Once',value:'internal-token'});
 const fee=el('input',{type:'checkbox','aria-label':'Cover processing fees $0.60',checked:'',value:'internal-fee'});
 once.checked=true;fee.checked=false;fee.onClick=()=>{fee.checked=!fee.checked;};
 const monthly=el('div',{role:'radio','aria-checked':'false'},'Monthly');
 const extra=el('button',{role:'checkbox','aria-checked':'true'},'Extra');
 const mixed=el('div',{role:'checkbox','aria-checked':'mixed'},'Choose all');
 const unknown=el('div',{role:'checkbox','aria-checked':'bad-state'},'Unknown');
 const disabled=el('input',{type:'checkbox','aria-label':'Disabled'});disabled.checked=true;disabled.disabled=true;
 doc.body.append(once,fee,monthly,extra,mixed,unknown,disabled);
 const p=await h.read();
 assert.deepEqual(p.controls,[
  {number:1,text:'Once',type:'radio',checked:true},
  {number:2,text:'Cover processing fees $0.60',type:'checkbox',checked:false},
  {number:3,text:'Monthly',type:'radio',checked:false},
  {number:4,text:'Extra',type:'checkbox',checked:true},
  {number:5,text:'Choose all',type:'checkbox'},
  {number:6,text:'Unknown',type:'checkbox'},
  {number:7,text:'Disabled',disabled:true,unavailable:'disabled'}
 ]);
 assert.doesNotMatch(JSON.stringify(p),/internal-token|internal-fee|bad-state/);
 const label=p.controls[1].text,r=await h.click(label,2,{label,value:'true'});
 assert.equal(r.unit_action.status,'observed');assert.equal(r.controls[1].checked,true);
 fee.indeterminate=true;assert.equal(Object.hasOwn((await h.read()).controls[1],'checked'),false);
});
test('passive native label permits only its one bound public choice',async()=>{
 for(const variant of ['normal','radio','other','inline','listener','second','payment','secret','outside']){
  const f=fixture(),{el,doc}=f,h=harness(f);
  const form=el('form'),wrapper=el('label',{for:'fee'},'Cover fees');
  const fee=el('input',{type:variant==='radio'?'radio':'checkbox',id:'fee',value:'hidden-value'});
  wrapper.control=fee;fee.checked=false;fee.onClick=()=>{fee.checked=true;};
  wrapper.append(fee);form.append(wrapper);doc.body.append(form);
  if(variant==='other')wrapper.control=el('input',{type:'checkbox'});
  if(variant==='inline')wrapper.attrs.onclick='submit()';
  if(variant==='listener')wrapper.onclick=()=>{};
  if(variant==='second')wrapper.append(el('button',{},'Another control'));
  if(variant==='payment')form.append(el('input',{autocomplete:'cc-number'}));
  if(variant==='secret')form.append(el('input',{type:'password'}));
  if(variant==='outside'){const link=el('a',{href:'/next'});form.append(link);link.append(wrapper);}
  const p=await h.read();
  if(variant==='normal'||variant==='radio'){
   assert.equal(p.controls[0].checked,false);
   const after=await h.click('Cover fees');assert.equal(after.controls[0].checked,true);assert.equal(fee.clicks,1);
  }else{
   assert.equal(p.controls[0].unavailable,'protected',variant);
   assert.equal(Object.hasOwn(p.controls[0],'checked'),false);
   await assert.rejects(h.click('Cover fees'),policy);
   assert.equal(fee.clicks,0);
  }
  assert.equal(wrapper.clicks,0);assert.doesNotMatch(JSON.stringify(p),/hidden-value/);
 }
});
test('guarded reads reject a different choice before prepare, approval or final dispatch',async()=>{
 const {controlDocument}=require('../unit-control-dom');
 for(const phase of ['prepare','dispatch','scroll']){
  const f=fixture(),{el,doc}=f,fee=el('input',{type:'checkbox','aria-label':'Fee'}),go=el('button',{},'Continue');
  fee.checked=true;doc.body.append(fee,go);
  const run=async op=>f.wc.executeJavaScriptInIsolatedWorld(WORLD,[{code:'('+controlDocument.toString()+')('+JSON.stringify(op)+','+JSON.stringify({
   url:f.loc.href,run:'run',key:'read',offset:0,guardChoices:true,token:'token',until:Date.now()+600,expected_label:'Continue',query:'Continue'
  })+',undefined,'+require('../payment-risk').financialAction.toString()+')'}]);
  assert.deepEqual((await run('read')).controls,[{number:2,text:'Continue'}]);
  if(phase!=='prepare')assert.equal((await run('prepare')).target,'Continue');
  if(phase==='scroll'){doc.hit=fee;go.onScroll=()=>{fee.checked=false;doc.hit=null;};}
  else fee.checked=false;
  const result=await run(phase==='prepare'?'prepare':'dispatch');
  assert.equal(result.failure,'intent-conflict',phase);assert.match(result.message,/Choices changed/);
  assert.equal(go.clicks,0);
 }
});
function menuFixture(){const f=fixture(),{el,doc}=f;const background=el('button',{},'Unrelated listing');doc.body.append(background,el('a',{href:'/behind'},'Secret background link'),el('p',{},'Background prose'),el('input',{'aria-label':'Background field'}));
 const opener=el('button',{'aria-label':'Open settings','aria-controls':'menu','aria-expanded':'false'}),surface=el('div',{id:'menu',popover:'','aria-label':'Visible settings'}),output=el('output',{'aria-label':'Current band'},'Before');surface.hidden=true;doc.body.append(opener,surface);const list=el('div',{role:'listbox','aria-label':'Bands'});surface.append(output,list,el('span',{'aria-label':'Current band'},'After'));
 const rows=Array.from({length:52},(_,i)=>el('div',{role:'option','aria-selected':'false'},'Band '+(i+1)));list.append(...rows);opener.onClick=()=>{surface.hidden=false;surface.popoverOpen=true;opener.attrs['aria-expanded']='true';};return {...f,background,opener,surface,output,list,rows};}
test('foreground before budgets; query recovers exact names and original numbers beyond 35 without revealing any background array or text',async()=>{const f=menuFixture(),h=harness(f);await h.read();const opened=await h.click('Open settings');assert.equal(opened.unit_action.status,'dispatched');assert.equal(opened.unit_action.expected,null);assert.equal(opened.unit_action.actual,null);assert.deepEqual(opened.control_scope,{kind:'popover',label:'Visible settings',total:52,truncated:true});assert.equal(opened.controls.length,35);assert.doesNotMatch(JSON.stringify(opened),/Unrelated listing|Secret background|Background prose|Background field/);const searched=await h.read('band   49');assert.deepEqual(searched.controls,[{number:49,text:'Band 49'}]);f.rows[48].onClick=()=>{f.output.value='After';};const result=await h.click(' band\n49 ',49,{label:'Current band',value:'After'});assert.deepEqual(result.unit_action,{target:'Band 49',expected:{label:'Current band',value:'After'},actual:'After',status:'observed'});assert.equal(f.rows[48].clicks,1);assert.ok(f.calls.length>5&&f.calls.every(x=>x.w===WORLD&&x.userGesture===false));});
test('valid wrong number, partial name, duplicate name, stale number and replaced node are conflicts; a genuinely absent out-of-range target is a visual miss',async()=>{const f=fixture(),{doc,el}=f,h=harness(f),a=el('button',{},'Member 12'),b=el('button',{},'Member 1');doc.body.append(a,b);await h.read();await assert.rejects(h.click('Member 1',1),conflict);await assert.rejects(h.click('Member',1),conflict);await assert.rejects(h.click('Nowhere',99),absent);const dup=el('button',{},'Member 1');doc.body.append(dup);await assert.rejects(h.click('Member 1',2),conflict);dup.remove();doc.body.append(a);await assert.rejects(h.click('Member 1',2),conflict);await h.read();const repl=el('button',{},'Member 1');b.remove();doc.body.append(repl);await assert.rejects(h.click('Member 1'),conflict);assert.deepEqual([a.clicks,b.clicks,dup.clicks,repl.clicks,h.reviewed()],[0,0,0,0,0]);});
test('initial missing control remains a genuine observation miss, not permission to guess a present number',async()=>{const f=fixture(),a=f.el('button',{},'Choice');f.doc.body.append(a);let h=harness(f);await assert.rejects(h.click('Absent',99),absent);h=harness(f);await assert.rejects(h.click('Choice',1),conflict);assert.equal(a.clicks,0);});
test('active scope owner, role or surface changes and a matching name in the background never dispatch or trigger visual fallback',async()=>{for(const mutate of ['owner','surface','role','background']){const f=menuFixture(),h=harness(f);await h.read();await h.click('Open settings');if(mutate==='owner')f.opener.attrs['aria-expanded']='false';if(mutate==='surface'){f.surface.popoverOpen=false;f.surface.hidden=true;}if(mutate==='role')f.rows[2].attrs.role='button';await assert.rejects(h.click(mutate==='background'?'Unrelated listing':'Band 3'),conflict);assert.equal(f.rows[2].clicks+f.background.clicks,0);}});
test('stale labelled source/form, replacement target, ambiguity, pointer obstruction, Stop and takeover during capture send zero clicks',async()=>{for(const mode of ['name','form','replace','duplicate','obscure','stop','swap','revoke','url']){const f=fixture(),form=f.el('form',{action:'/old'}),a=f.el('button',{type:'submit'},'Apply');f.doc.body.append(form);form.append(a);let h=harness(f,{capture:()=>{if(mode==='name')a.setText('Different');if(mode==='form')form.attrs.action='/changed';if(mode==='replace'){a.remove();form.append(f.el('button',{type:'submit'},'Apply'));}if(mode==='duplicate')form.append(f.el('button',{},'Apply'));if(mode==='obscure')f.doc.hit=form;if(mode==='stop')h.stop();if(mode==='swap')h.swap();if(mode==='revoke')h.revoke();if(mode==='url')f.loc.href=base+'?moved';}});await h.read();await assert.rejects(h.click('Apply'));assert.equal(a.clicks,0,mode);assert.equal(form.children.reduce((s,e)=>s+e.clicks,0),0,mode);}});
test('sensitive and forbidden form destinations cannot become lookup misses; other approved origins still need explicit review even for a label-only click',async()=>{for(const mode of ['sensitive','outside','declined','approve','changedBefore']){const f=fixture(),form=f.el('form',{action:mode==='outside'?'https://outside.example/send':'https://second.example/send'}),b=f.el('button',{type:'submit'},'Confirm');f.doc.body.append(form);form.append(b);if(mode==='sensitive')form.append(f.el('input',{type:'password'}));const h=harness(f,{review:()=>mode!=='declined'});await h.read();if(mode==='changedBefore')form.attrs.action='/new';if(['sensitive','outside','changedBefore'].includes(mode)){await assert.rejects(h.click('Confirm'),policy);assert.equal(h.reviewed(),0);}else if(mode==='declined'){assert.match(await h.click('Confirm'),/did not approve/);assert.equal(h.reviewed(),1);}else{assert.equal((await h.click('Confirm')).unit_action.status,'dispatched');assert.equal(h.reviewed(),1);}assert.equal(b.clicks,mode==='approve'?1:0);}});
test('changed value must belong to one named visible carrier; pre-existing values, arbitrary page text, partially matched values, hidden or replaced nodes do not prove it',async()=>{for(const mode of ['unchanged','incidental','hidden','replace','partial','shortLived','multiple','different-control','navigated']){const f=menuFixture(),h=harness(f);f.opener.onClick();if(mode==='unchanged')f.output.value='After';if(mode==='multiple')f.surface.append(f.el('output',{'aria-label':'Current band'},'Other'));await h.read();f.rows[0].onClick=()=>{if(mode==='hidden'){f.output.value='After';f.output.hidden=true;}if(mode==='replace'){f.output.remove();f.surface.append(f.el('output',{'aria-label':'Current band'},'After'));}if(mode==='partial')f.output.value='After more';if(mode==='incidental')f.surface.append(f.el('p',{},'Current band: After'));if(mode==='multiple'||mode==='shortLived')f.output.value='After';if(mode==='different-control')f.surface.append(f.el('output',{'aria-label':'Unrelated'},'After'));if(mode==='navigated')f.loc.href=base+'?next';};let count=0;if(mode==='shortLived')h.session.wait=async()=>{if(++count===2)f.output.value='Before';};const r=await h.click('Band 1',1,{label:'Current band',value:'After'});assert.equal(r.unit_action.status,'unverified',mode);if(['incidental','different-control','shortLived'].includes(mode))assert.equal(r.unit_action.actual,'Before');assert.equal(f.rows[0].clicks,1);}});
test('a semantically named option registers an explicit selected transition, not its own text as evidence',async()=>{for(const value of ['true','Item']){const f=fixture(),li=f.el('div',{role:'listbox'}),e=f.el('button',{role:'option','aria-selected':'false'},'Item');li.append(e);f.doc.body.append(li);e.onClick=()=>{e.attrs['aria-selected']='true';};const h=harness(f);await h.read();const r=await h.click('Item',1,{label:'Item',value});assert.equal(r.unit_action.status,value==='true'?'observed':'unverified');assert.equal(r.unit_action.actual,'true');}});
test('a declarative aria-controls/expanded container focuses an otherwise unmarked chooser, while an ARIA-hidden subtree never supplies a visible name or readback',async()=>{const f=fixture(),{doc,el}=f,a=el('button',{'aria-expanded':'true','aria-controls':'choices'},'Options'),d=el('div',{id:'choices'}),c=el('button',{},'Alpha'),h1=el('span',{'aria-hidden':'true'},'Hidden suffix');doc.body.append(el('button',{},'Background'),a,d);d.append(c);c.append(h1);const h=harness(f);const s=await h.read();assert.equal(s.control_scope.kind,'expanded');assert.deepEqual(s.controls,[{number:1,text:'Alpha'}]);assert.doesNotMatch(s.text,/Hidden suffix/);assert.equal((await h.click('Alpha')).unit_action.status,'dispatched');assert.equal(c.clicks,1);});
test('private run state is opt-in along exactly the Unit async call chain; args cannot declare an observed result',async()=>{const f=fixture(),h=harness(f);assert.equal(currentUnitControls(),undefined);await h.session.invoke(async()=>{await Promise.resolve();assert.equal(currentUnitControls(),h.session);});assert.equal(currentUnitControls(),undefined);f.doc.body.append(f.el('button',{},'Choice'));await h.read();const r=JSON.parse(await h.session.click({expected_label:'Choice',unit_action:{status:'observed',actual:'forged'},actual:'forged',status:'observed'},async()=>JSON.stringify(await h.read())));assert.deepEqual(r.unit_action,{target:'Choice',expected:null,status:'dispatched',actual:null});});

test('foreground native popover with its own named listbox reads only its selected option; a pre-existing matching option or a forged background value does not count',async()=>{
 for(const applies of [true,false]){const f=fixture(),{el,doc}=f;const old=el('div',{role:'listbox','aria-label':'Unrelated choices'}),oldOpt=el('div',{role:'option'},'Private background option');old.append(oldOpt);doc.activeElement=oldOpt;
 const pop=el('div',{popover:'',role:'listbox','aria-label':'Current theme'}),blue=el('div',{role:'option','aria-selected':'true'},'Blue'),green=el('div',{role:'option','aria-selected':'false'},'Green');pop.popoverOpen=true;pop.append(blue,green);doc.body.append(old,pop,el('output',{'aria-label':'Current theme'},'Green'));
 green.onClick=()=>{if(applies){blue.attrs['aria-selected']='false';green.attrs['aria-selected']='true';}};
 const h=harness(f),s=await h.read();assert.equal(s.control_scope.kind,'popover');assert.doesNotMatch(JSON.stringify(s),/Private background/);const result=await h.click('Green',2,{label:'Current theme',value:'Green'});assert.equal(result.unit_action.actual,applies?'Green':'Blue');assert.equal(result.unit_action.status,applies?'observed':'unverified');}}
);
test('a closing popup may prove an obscured opener value only from its observed pre-open state and a fresh visible read on the identical opener',async()=>{for(const changes of [true,false]){const f=fixture(),{el,doc}=f;const opener=el('button',{'aria-label':'Display','aria-expanded':'false','aria-controls':'swatches'},'Light'),pop=el('div',{id:'swatches',role:'dialog','aria-label':'Display choices'}),d=el('button',{},'Dark');pop.hidden=true;pop.append(d);doc.body.append(opener,pop);opener.onClick=()=>{pop.hidden=false;opener.attrs['aria-expanded']='true';doc.hit=d;};d.onClick=()=>{pop.hidden=true;opener.attrs['aria-expanded']='false';doc.hit=null;if(changes)opener.setText('Dark');};const h=harness(f);await h.read();await h.click('Display');const r=await h.click('Dark',1,{label:'Display',value:'Dark'});assert.equal(r.unit_action.status,changes?'observed':'unverified');assert.equal(r.unit_action.actual,changes?'Dark':'Light');}});
test('compound label:value opener verifies cleanly after closing dialog even without aria-controls',async()=>{for(const changes of [true,false]){const f=fixture(),{el,doc}=f;const opener=el('button',{'aria-label':'Open quantity filters, current quantity: 2 Tickets'},'2 Tickets'),pop=el('div',{role:'dialog','aria-label':'Quantity'}),three=el('button',{},'Set quantity to: 3 Tickets');pop.hidden=true;pop.append(three);doc.body.append(opener,pop);opener.onClick=()=>{pop.hidden=false;doc.hit=three;};three.onClick=()=>{pop.hidden=true;doc.hit=null;if(changes){opener.attrs['aria-label']='Open quantity filters, current quantity: 3 Tickets';opener.setText('3 Tickets');}};const h=harness(f);await h.read();await h.click('Open quantity filters, current quantity: 2 Tickets');const r=await h.click('Set quantity to: 3 Tickets',undefined,{label:'Open quantity filters, current quantity',value:'3 Tickets'});assert.equal(r.unit_action.status,changes?'observed':'unverified');assert.equal(r.unit_action.actual,changes?'3 Tickets':'2 Tickets');}});
test('too-long names are not truncated into valid short targets; two expanded owners of one chooser fail closed',async()=>{const f=fixture(),{el,doc}=f;const long=el('button',{},'Apply'+' '.repeat(2000)+'something else');doc.body.append(long);const h=harness(f);let r=await h.read();assert.equal(r.controls.length,0);await assert.rejects(h.click('Apply'),absent);assert.equal(long.clicks,0);const a=el('button',{'aria-expanded':'true','aria-controls':'pane'},'One'),b=el('button',{'aria-expanded':'true','aria-controls':'pane'},'Two'),panel=el('div',{id:'pane'}),choice=el('button',{},'Here');panel.append(choice);doc.body.append(a,b,panel);r=await h.read();assert.equal(r.control_scope.kind,'ambiguous');assert.deepEqual(r.controls,[]);await assert.rejects(h.click('Here'),conflict);});
test('a main-frame navigation away and back to the very same URL invalidates the original lease; no listener survives disposal',async()=>{const {EventEmitter}=require('node:events'),f=fixture(),events=new EventEmitter();f.wc.on=events.on.bind(events);f.wc.removeListener=events.removeListener.bind(events);const b=f.el('button',{},'Forward');f.doc.body.append(b);const h=harness(f,{capture:()=>{events.emit('did-start-navigation',{isMainFrame:true});events.emit('did-start-navigation',{isMainFrame:true});}});await h.read();assert.equal(events.listenerCount('did-start-navigation'),1);await assert.rejects(h.click('Forward'),conflict);assert.equal(b.clicks,0);h.session.detach();assert.equal(events.listenerCount('did-start-navigation'),0);});
test('crowded pages prioritize main-landmark controls with original numbers and surface number/date fields and ARIA comboboxes',async()=>{const f=fixture(),{el,doc}=f;const nav=el('nav',{});for(let i=1;i<=40;i++)nav.append(el('button',{},'Nav '+i));const main=el('main',{});main.append(el('p',{},'Primary product catalog and trip controls with plenty of visible text so the landmark qualifies cleanly.'));const actionBtn=el('button',{},'Select\n  Flight');const minPrice=el('input',{type:'number','aria-label':'Minimum\n price'});const departDate=el('input',{type:'date','aria-label':'Depart date'});const combo=el('div',{role:'combobox','aria-label':'Cabin class','aria-expanded':'false','aria-valuetext':'Economy'},'Economy');main.append(actionBtn,minPrice,departDate,combo);doc.body.append(nav,main);const h=harness(f),r=await h.read();assert.equal(r.controls[0].text,'Select Flight');assert.equal(r.controls[0].number,41);assert.deepEqual(r.fields.map(x=>x.label),['Minimum price','Depart date']);assert.equal(r.comboboxes.length,1);assert.equal(r.comboboxes[0].label,'Cabin class');assert.equal(r.comboboxes[0].value,'Economy');assert.equal(r.comboboxes[0].controlNumber,42);const clicked=await h.click('Select Flight',41);assert.equal(clicked.unit_action.status,'dispatched');assert.equal(actionBtn.clicks,1);});
test('crowded pages de-crowd repetitive list-item controls so toolbar/filter/quantity controls stay visible with original 1-based numbers',async()=>{
 const f=fixture(),{el,doc}=f;
 const topBar=el('header',{});
 const qtyBtn=el('button',{},'Open quantity filters, current quantity: 2 Tickets');
 const feesBtn=el('button',{},'Show prices with fees');
 topBar.append(qtyBtn,feesBtn);
 const main=el('main',{});
 main.append(el('p',{},'Available tickets and filters for upcoming concert seats in Raleigh North Carolina with interactive controls.'));
 const list=el('ul',{});
 const rowLetters=['AA','BB','CC','DD','EE','FF','GG','HH','JJ','KK'];
 for(let i=0;i<40;i++){
  const li=el('li',{});
  li.append(el('button',{},`Select Standard Admission, section ${100+i}, row ${rowLetters[i%rowLetters.length]}, $${75+i}.55`));
  list.append(li);
 }
 const sortBtn=el('button',{},'Sort by Lowest Price');
 const filtersBtn=el('button',{},'Filters');
 main.append(list,sortBtn,filtersBtn);
 doc.body.append(topBar,main);
 const h=harness(f),r=await h.read();
 assert.equal(r.controls.length,35);
 const byText=new Map(r.controls.map(c=>[c.text,c.number]));
 assert.equal(byText.get('Sort by Lowest Price'),43);
 assert.equal(byText.get('Filters'),44);
 assert.equal(byText.get('Open quantity filters, current quantity: 2 Tickets'),1);
 assert.equal(byText.get('Show prices with fees'),2);
 assert.ok(r.controls.some(c=>c.text.startsWith('Select Standard Admission, section 100')&&c.number===3));
 const clickedQty=await h.click('Open quantity filters, current quantity: 2 Tickets',1);
 assert.equal(clickedQty.unit_action.status,'dispatched');
 assert.equal(qtyBtn.clicks,1);
 const clickedFilters=await h.click('Filters',44);
 assert.equal(clickedFilters.unit_action.status,'dispatched');
 assert.equal(filtersBtn.clicks,1);
});
test('large semantic lists with distinct item titles still keep trailing pagination and filter controls visible',async()=>{
 const f=fixture(),{el,doc}=f;
 const main=el('main',{});
 main.append(el('p',{},'Event search results listing dozens of unique concerts with distinct artist titles and trailing pagination controls.'));
 const ul=el('ul',{});
 for(let i=1;i<=38;i++){
  const li=el('li',{});
  li.append(el('button',{},`Artist Alpha${String.fromCharCode(65+(i%26))} Tour Stop ${i}`));
  ul.append(li);
 }
 const nextBtn=el('button',{},'Next Page');
 const dateFilter=el('button',{},'Filter by Date');
 main.append(ul,nextBtn,dateFilter);
 doc.body.append(main);
 const h=harness(f),r=await h.read();
 assert.equal(r.controls.length,35);
 const byText=new Map(r.controls.map(c=>[c.text,c.number]));
 assert.equal(byText.get('Next Page'),39);
 assert.equal(byText.get('Filter by Date'),40);
 const clickedNext=await h.click('Next Page',39);
 assert.equal(clickedNext.unit_action.status,'dispatched');
 assert.equal(nextBtn.clicks,1);
});
test('unowned permanent role=menu or role=listbox sidebars stay in page scope so page-level quantity and filter toolbars remain visible',async()=>{
 const f=fixture(),{el,doc}=f;
 const toolbar=el('div',{});
 const qtyBtn=el('button',{},'Open quantity filters, current quantity: 2 Tickets');
 const filtersBtn=el('button',{},'Filters');
 toolbar.append(qtyBtn,filtersBtn);
 const main=el('main',{});
 main.append(el('p',{},'Event page with an always-open ticket list sidebar and page-level quantity and filter toolbar controls.'));
 const ticketList=el('div',{role:'menu','aria-label':'Ticket List'});
 for(let i=0;i<40;i++){
  ticketList.append(el('button',{},`Select Standard Admission, section ${110+i}, row AA $${70+i}.00`));
 }
 main.append(ticketList);
 doc.body.append(toolbar,main);
 const h=harness(f),r=await h.read();
 assert.equal(r.control_scope.kind,'page');
 const byText=new Map(r.controls.map(c=>[c.text,c.number]));
 assert.equal(byText.get('Open quantity filters, current quantity: 2 Tickets'),1);
 assert.equal(byText.get('Filters'),2);
 assert.ok(r.controls.some(c=>c.text.startsWith('Select Standard Admission, section 110')));
 const clicked=await h.click('Open quantity filters, current quantity: 2 Tickets',1);
 assert.equal(clicked.unit_action.status,'dispatched');
 assert.equal(qtyBtn.clicks,1);
});
test('focused floating unowned role=listbox overlay still captures foreground scope',async()=>{
 const f=fixture(),{el,doc}=f;
 doc.body.append(el('button',{},'Background toolbar'));
 const floating=el('div',{role:'listbox','aria-label':'Quick picks'});
 floating.style={position:'absolute'};
 const opt1=el('button',{role:'option','aria-selected':'false'},'3 Tickets');
 const opt2=el('button',{role:'option','aria-selected':'false'},'4 Tickets');
 floating.append(opt1,opt2);
 doc.body.append(floating);
 doc.activeElement=opt1;
 const h=harness(f),r=await h.read();
 assert.equal(r.control_scope.kind,'listbox');
 assert.deepEqual(r.controls.map(c=>c.text),['3 Tickets','4 Tickets']);
});
test('label-only click_control survives async SPA hydration shifting control numbers while still binding the exact same unchanged node',async()=>{
 const f=fixture(),{el,doc}=f;
 const qtyBtn=el('button',{},'Open quantity filters, current quantity: 2 Tickets');
 const holder=el('div',{});
 holder.append(qtyBtn);
 doc.body.append(holder);
 const h=harness(f);
 const r=await h.read();
 assert.deepEqual(r.controls,[{number:1,text:'Open quantity filters, current quantity: 2 Tickets'}]);
 // Simulate async hydration inserting controls earlier in DOM before click_control runs
 const newHeader=el('header',{});
 newHeader.append(el('button',{},'Hydrated Nav 1'),el('button',{},'Hydrated Nav 2'));
 doc.body.childNodes.unshift(newHeader);
 newHeader.parentElement=doc.body;
 // Omitting number still binds the exact unchanged node cleanly without false intent-conflict
 const clicked=await h.click('Open quantity filters, current quantity: 2 Tickets');
 assert.equal(clicked.unit_action.status,'dispatched');
 assert.equal(qtyBtn.clicks,1);
});
test('narrow main landmark wrapping only a filter sidebar falls back to full body so SPA search results and controls are visible, while normal nav chrome stays excluded',async()=>{
 // Case 1: SPA search page (like SAM.gov) where <main> only wraps a narrow filter sidebar and results live in a sibling div
 const f1=fixture(),{el:el1,doc:doc1}=f1;
 const filters=el1('main',{});
 filters.append(el1('p',{},'Filter By Status Active Inactive Dates Notice Type'));
 filters.append(el1('button',{},'Status Active'));
 const results=el1('div',{id:'results-pane'});
 for(let i=1;i<=12;i++){
  results.append(el1('p',{},`Opportunity ${i}: Translational Centers Using Microphysiological Systems and Organ-on-a-Chip Airway Models — Solicitation RFA-2026-0${i}, Open through Jan 29, 2027.`));
  results.append(el1('a',{href:`/opp/${i}`},`Open Opportunity ${i}`));
 }
 const nextBtn=el1('button',{},'Next Page');
 results.append(nextBtn);
 doc1.body.append(filters,results);
 const h1=harness(f1),r1=await h1.read();
 assert.match(r1.text,/Translational Centers Using Microphysiological Systems/);
 assert.ok(r1.links.some(l=>l.text==='Open Opportunity 1'));
 assert.ok(r1.controls.some(c=>c.text==='Next Page'));

 // Case 2: Normal page where outside text is purely <nav> + <header> + <footer> chrome keeps <main> cleanly
 const f2=fixture(),{el:el2,doc:doc2}=f2;
 const nav=el2('nav',{});
 nav.append(el2('p',{},'Sitewide Navigation Menu Links '.repeat(25)));
 const footer=el2('footer',{});
 footer.append(el2('p',{},'Copyright Legal Privacy Footer Boilerplate '.repeat(20)));
 const main=el2('main',{});
 main.append(el2('p',{},'Primary article body with real verified grant details and solicitation requirements for researchers.'));
 doc2.body.append(nav,main,footer);
 const h2=harness(f2),r2=await h2.read();
 assert.match(r2.text,/Primary article body/);
 assert.doesNotMatch(r2.text,/Sitewide Navigation Menu Links/);
 assert.doesNotMatch(r2.text,/Copyright Legal Privacy Footer/);
});
test('multiple main landmarks pick the richest visible main landmark automatically',async()=>{
 const f=fixture(),{el,doc}=f;
 const shellMain=el('main',{});
 shellMain.append(el('p',{},'Skip to content banner navigation header text here.'));
 const contentMain=el('div',{role:'main'});
 contentMain.append(el('p',{},'Detailed Funding Opportunity Announcement: Microphysiological Systems for Infectious Diseases, Award Ceiling $7,000,000, Closing Date January 29, 2027.'));
 doc.body.append(shellMain,contentMain);
 const h=harness(f),r=await h.read();
 assert.match(r.text,/Award Ceiling \$7,000,000/);
 assert.doesNotMatch(r.text,/Skip to content banner/);
});
test('UnitControlSession.read retries once safely when an SPA replaceState races with page read, and fails closed on persistent race or disallowed redirect',async()=>{
 const {EventEmitter}=require('node:events');
 // Case 1: SPA replaceState during attempt 1 settles cleanly on attempt 2
 {
  const f=fixture(),{el,doc,loc}=f,events=new EventEmitter();
  f.wc.on=events.on.bind(events);f.wc.removeListener=events.removeListener.bind(events);
  const btn=el('button',{},'Apply Filter');
  doc.body.append(el('p',{},'Hydrated grants page content.'),btn);
  let calls=0;
  const origExec=f.wc.executeJavaScriptInIsolatedWorld.bind(f.wc);
  f.wc.executeJavaScriptInIsolatedWorld=async(w,src,ug)=>{
   calls++;
   if(calls===1){
    loc.href=base+'?hydrated=1';
    events.emit('did-start-navigation',{isMainFrame:true});
   }
   return origExec(w,src,ug);
  };
  const h=harness(f);
  const r=await h.read();
  assert.equal(calls,2);
  assert.equal(r.url,base+'?hydrated=1');
  assert.equal(r.controls[0].text,'Apply Filter');
  const clicked=await h.click('Apply Filter');
  assert.equal(clicked.unit_action.status,'dispatched');
  assert.equal(btn.clicks,1);
 }

 // Case 2: Persistent race across both attempts fails closed without setting reading lease
 {
  const f=fixture(),{el,doc,loc}=f,events=new EventEmitter();
  f.wc.on=events.on.bind(events);f.wc.removeListener=events.removeListener.bind(events);
  doc.body.append(el('button',{},'Unstable'));
  let n=0;
  const origExec=f.wc.executeJavaScriptInIsolatedWorld.bind(f.wc);
  f.wc.executeJavaScriptInIsolatedWorld=async(w,src,ug)=>{
   loc.href=base+'?race='+(++n);
   events.emit('did-start-navigation',{isMainFrame:true});
   return origExec(w,src,ug);
  };
  const h=harness(f);
  await assert.rejects(h.read(),/could not be read safely/);
  assert.equal(n,2);
  assert.equal(h.session.reading,null);
 }

 // Case 3: Redirect to a disallowed page during retry fails closed immediately
 {
  const f=fixture(),{el,doc,loc}=f;
  doc.body.append(el('button',{},'Action'));
  let n=0;
  const origExec=f.wc.executeJavaScriptInIsolatedWorld.bind(f.wc);
  f.wc.executeJavaScriptInIsolatedWorld=async(w,src,ug)=>{
   if(++n===1)loc.href='https://blocked.example/evil';
   return origExec(w,src,ug);
  };
  const session=new UnitControlSession({
   current:()=>true,
   location:()=>{if(loc.href.includes('blocked.example'))throw Error('The source page is not permitted for this task.');return {view:{},wc:f.wc,url:loc.href,preview:false};},
   domains:()=>['fixture.example'],destinations:()=>{},review:async()=>true,wait:async()=>{}
  });
  await assert.rejects(session.read(0),/not permitted/);
  assert.equal(n,1);
  assert.equal(session.reading,null);
 }
});

test('read_page(query) matches punctuation-separated labels by token and keeps small dialog controls visible on 0-hit queries',async()=>{
 const f=fixture(),{el,doc}=f;
 const dialog=el('div',{role:'dialog','aria-modal':'true','aria-label':'What You Need To Know'});
 dialog.append(el('button',{},'Close'),el('button',{},'Accept & Continue'));
 doc.body.append(el('button',{},'Background Button'),dialog);
 const h=harness(f);
 // Punctuation-stripped query "Accept Continue" matches "Accept & Continue" via token fallback
 const byTokens=await h.read('Accept Continue');
 assert.equal(byTokens.control_scope.kind,'dialog');
 assert.deepEqual(byTokens.controls.map(c=>c.text),['Accept & Continue']);
 // Broad miss query "popup" on a small blocking dialog still exposes the dialog's visible controls
 const byMiss=await h.read('popup');
 assert.equal(byMiss.control_scope.kind,'dialog');
 assert.deepEqual(byMiss.controls.map(c=>c.text),['Close','Accept & Continue']);
});

test('click_control verify matches unique compound prefix substrings (e.g. quantity filters -> Open quantity filters, current quantity: 3 Tickets)',async()=>{
 const f=fixture(),{el,doc}=f;
 const opener=el('button',{'aria-label':'Open quantity filters, current quantity: 2 Tickets'},'2 Tickets');
 const pop=el('div',{role:'dialog','aria-label':'Quantity'});
 const opt3=el('button',{},'Set quantity to: 3 Tickets');
 pop.hidden=true;
 pop.append(opt3);
 opener.onClick=()=>{pop.hidden=false;doc.hit=opt3;};
 opt3.onClick=()=>{opener.attrs['aria-label']='Open quantity filters, current quantity: 3 Tickets';opener.setText('3 Tickets');pop.hidden=true;doc.hit=null;};
 doc.body.append(opener,pop);
 const h=harness(f);
 await h.read();
 const openRes=await h.click('Open quantity filters, current quantity: 2 Tickets');
 assert.equal(openRes.unit_action.status,'dispatched');
 const setRes=await h.click('Set quantity to: 3 Tickets',undefined,{label:'quantity filters',value:'3 Tickets'});
 assert.equal(setRes.unit_action.status,'observed');
 assert.equal(setRes.unit_action.actual,'3 Tickets');
});

test('inline static form accordion (e.g. More Filters) keeps page scope so sibling Search/submit controls remain visible and clickable',async()=>{
 const f=fixture(),{el,doc}=f;
 const form=el('form',{method:'get'});
 const terms=el('input',{type:'text','aria-label':'Other terms'});
 const toggle=el('button',{type:'button','aria-expanded':'true','aria-controls':'more-filters'},'More Filters');
 const panel=el('div',{id:'more-filters'});
 panel.style.position='static';
 const recruiting=el('input',{type:'checkbox','aria-label':'Recruiting'});
 const clearFilters=el('button',{type:'button'},'Reset Filters');
 panel.append(recruiting,clearFilters);
 const searchBtn=el('button',{type:'submit'},'Search');
 form.append(terms,toggle,panel,searchBtn);
 doc.body.append(form);
 const h=harness(f);
 const r=await h.read();
 assert.equal(r.control_scope.kind,'page');
 assert.ok(r.controls.some(c=>c.text==='Search'),'Search button must remain visible in page scope');
 assert.ok(r.controls.some(c=>c.text==='Reset Filters'),'Expanded inline accordion controls must also remain visible');
 const clicked=await h.click('Search');
 assert.equal(clicked.unit_action.status,'dispatched');
 assert.equal(searchBtn.clicks,1);
});

test('inline static SPA accordion inside main (without form wrapper) and heading accordions stay in page scope, while floating or haspopup overlays still isolate foreground scope',async()=>{
 // Case 1: SPA main-landmark filter accordion without <form>
 {
  const f=fixture(),{el,doc}=f;
  const main=el('main',{});
  main.append(el('p',{},'Search active clinical studies across conditions, interventions, and recruitment status.'));
  const terms=el('input',{type:'text','aria-label':'Other terms'});
  const toggle=el('button',{type:'button','aria-expanded':'true','aria-controls':'adv-filters'},'More Filters');
  const panel=el('div',{id:'adv-filters'});
  panel.style.position='relative';
  panel.append(el('input',{type:'checkbox','aria-label':'Phase 1'}),el('button',{type:'button'},'Clear'));
  const searchBtn=el('button',{type:'button'},'Search');
  main.append(terms,toggle,panel,searchBtn);
  doc.body.append(main);
  const h=harness(f),r=await h.read();
  assert.equal(r.control_scope.kind,'page');
  assert.ok(r.controls.some(c=>c.text==='Search'));
 }
 // Case 2: WAI-ARIA heading accordion stays in page scope
 {
  const f=fixture(),{el,doc}=f;
  const h3=el('h3',{});
  const toggle=el('button',{'aria-expanded':'true','aria-controls':'faq-1'},'Eligibility');
  h3.append(toggle);
  const panel=el('div',{id:'faq-1'});
  panel.append(el('button',{},'See details'));
  const submitBtn=el('button',{},'Apply Now');
  doc.body.append(h3,panel,submitBtn);
  const h=harness(f),r=await h.read();
  assert.equal(r.control_scope.kind,'page');
  assert.ok(r.controls.some(c=>c.text==='Apply Now'));
 }
 // Case 3: Genuine floating overlay (position: absolute) inside a form still isolates foreground scope
 {
  const f=fixture(),{el,doc}=f;
  const form=el('form',{});
  const opener=el('button',{'aria-expanded':'true','aria-controls':'floating-menu'},'Sort By');
  const menu=el('div',{id:'floating-menu'});
  menu.style.position='absolute';
  menu.append(el('button',{},'Newest First'));
  const searchBtn=el('button',{type:'submit'},'Search');
  form.append(opener,menu,searchBtn);
  doc.body.append(form);
  const h=harness(f),r=await h.read();
  assert.equal(r.control_scope.kind,'expanded');
  assert.deepEqual(r.controls.map(c=>c.text),['Newest First']);
 }
 // Case 4: aria-haspopup chooser inside a form still isolates foreground scope
 {
  const f=fixture(),{el,doc}=f;
  const form=el('form',{});
  const opener=el('button',{'aria-haspopup':'menu','aria-expanded':'true','aria-controls':'popup-choices'},'Options');
  const menu=el('div',{id:'popup-choices'});
  menu.append(el('button',{},'Export CSV'));
  const searchBtn=el('button',{type:'submit'},'Search');
  form.append(opener,menu,searchBtn);
  doc.body.append(form);
  const h=harness(f),r=await h.read();
  assert.equal(r.control_scope.kind,'expanded');
  assert.deepEqual(r.controls.map(c=>c.text),['Export CSV']);
 }
});

test('click_control miss fails closed with zero clicks and surfaces up to 5 closest safe visible labels in the active surface only',async()=>{
 const f=fixture(),{el,doc}=f;
 const qtyBtn=el('button',{},'Open quantity filters, current quantity: 2 Tickets');
 const ticketTypes=el('button',{},'Ticket Types');
 const twoSeats=el('button',{},'2 Tickets Standard');
 const priceBtn=el('button',{},'Price');
 const disabledBtn=el('button',{},'2 Tickets Disabled');
 disabledBtn.disabled=true;
 const hiddenBtn=el('button',{},'2 Tickets Hidden');
 hiddenBtn.hidden=true;
 const secretForm=el('form',{});
 secretForm.append(el('input',{type:'password'}),el('button',{type:'submit'},'2 Tickets Password Submit'));
 doc.body.append(qtyBtn,ticketTypes,twoSeats,priceBtn,disabledBtn,hiddenBtn,secretForm);
 const h=harness(f);
 await h.read();
 // Label-only miss throws ControlLookupMiss (not-found) with closest safe matches, never clicks, never leaks disabled/hidden/sensitive controls
 await assert.rejects(h.click('2 Tickets'),err=>{
  assert.ok(absent(err));
  assert.match(err.message,/Open quantity filters, current quantity: 2 Tickets/);
  assert.match(err.message,/2 Tickets Standard/);
  assert.match(err.message,/Ticket Types/);
  assert.doesNotMatch(err.message,/Disabled|Hidden|Password Submit/);
  return true;
 });
 // Numbered partial-label miss stays intent-conflict and still surfaces closest visible labels
 await assert.rejects(h.click('2 Tickets',1),err=>{
  assert.ok(conflict(err));
  assert.match(err.message,/Open quantity filters, current quantity: 2 Tickets/);
  return true;
 });
 // Background controls are never leaked when a foreground dialog is active
 const dialog=el('div',{role:'dialog','aria-label':'Notice'});
 dialog.append(el('button',{},'Accept & Continue'),el('button',{},'Learn More'));
 doc.body.append(dialog);
 await h.read();
 await assert.rejects(h.click('2 Tickets'),err=>{
  assert.ok(absent(err));
  assert.match(err.message,/Accept & Continue/);
  assert.doesNotMatch(err.message,/Open quantity filters/);
  return true;
 });
 assert.equal(qtyBtn.clicks+twoSeats.clicks+ticketTypes.clicks,0);
});

test('unit-control-dom scans open Shadow DOM for native <select> menus',async()=>{
 const f=fixture(),{el,doc}=f;
 const host=el('div',{id:'qty-widget'});
 const sr=host.attachShadow({mode:'open'});
 const sel=el('select',{'aria-label':'Quantity'});
 const opt1=el('option',{value:'2'},'2 Tickets');
 const opt2=el('option',{value:'3'},'3 Tickets');
 sel.append(opt1,opt2);
 sr.append(sel);
 doc.body.append(host);
 const h=harness(f);
 const r=await h.read();
 assert.equal(r.selects.length,1);
 assert.equal(r.selects[0].label,'Quantity');
 assert.deepEqual(r.selects[0].options.map(o=>o.text),['2 Tickets','3 Tickets']);
});

test('resolveSelectOptionTarget gives explicit diagnostics for URL change, 0 native menus, multi-menu list, unavailable option, and defaults single menu when number is omitted',()=>{
 const {resolveSelectOptionTarget}=require('../unit-control-surface');
 const url='https://www.ticketmaster.com/event/123';
 // URL mismatch
 assert.throws(
  ()=>resolveSelectOptionTarget({number:1,option:1,lastSelects:[],lastPage:'https://other.example/',currentUrl:url}),
  err=>err instanceof ControlLookupMiss&&/page URL changed/i.test(err.message)
 );
 // 0 native selects -> directs model to read_page/click_control for custom dropdowns
 assert.throws(
  ()=>resolveSelectOptionTarget({number:1,option:3,lastSelects:[],lastPage:url,currentUrl:url}),
  err=>err instanceof ControlLookupMiss&&/0 visible native <select> menus/i.test(err.message)&&/click_control/i.test(err.message)
 );
 // Single native select -> omitting number defaults to menu #1
 const oneMenu=[{index:0,label:'Quantity',options:[{number:1,text:'1 Ticket',disabled:false},{number:2,text:'2 Tickets',disabled:false},{number:3,text:'3 Tickets',disabled:false}]}];
 const resolved=resolveSelectOptionTarget({number:undefined,option:3,lastSelects:oneMenu,lastPage:url,currentUrl:url});
 assert.equal(resolved.number,1);
 assert.equal(resolved.menu.label,'Quantity');
 assert.equal(resolved.item.text,'3 Tickets');
 // Multiple native selects -> omitting number or passing out-of-range lists valid menus
 const twoMenus=[...oneMenu,{index:1,label:'Sort By',options:[{number:1,text:'Lowest Price',disabled:false}]}];
 assert.throws(
  ()=>resolveSelectOptionTarget({number:undefined,option:1,lastSelects:twoMenus,lastPage:url,currentUrl:url}),
  err=>err instanceof ControlLookupMiss&&/1: "Quantity"/.test(err.message)&&/2: "Sort By"/.test(err.message)
 );
 assert.throws(
  ()=>resolveSelectOptionTarget({number:5,option:1,lastSelects:twoMenus,lastPage:url,currentUrl:url}),
  err=>err instanceof ControlLookupMiss&&/Invalid select menu number 5/.test(err.message)&&/1: "Quantity"/.test(err.message)
 );
 // Invalid option number lists available options
 assert.throws(
  ()=>resolveSelectOptionTarget({number:1,option:9,lastSelects:oneMenu,lastPage:url,currentUrl:url}),
  err=>/Option 9 is not available/.test(err.message)&&/3: "3 Tickets"/.test(err.message)
 );
});

test('Phase 1: non-floating expanded header/page drawers like Ticketmaster More Dates stay in page scope without hiding toolbar or listings',async()=>{
 const f=fixture(),{el,doc}=f;
 const header=el('header',{});
 const moreDatesBtn=el('button',{'aria-expanded':'true','aria-controls':'more-dates-drawer'},'More Dates');
 const moreDatesPanel=el('div',{id:'more-dates-drawer'});
 moreDatesPanel.append(el('button',{},'Sat Dec 19'),el('button',{},'Sun Dec 20'));
 header.append(moreDatesBtn,moreDatesPanel);

 const main=el('main',{});
 const qtyBtn=el('button',{'aria-label':'Open quantity filters, current quantity: 2 Tickets'},'2 Tickets');
 const priceBtn=el('button',{},'Price');
 const listingBtn=el('button',{},'Sec 338 Row K $53.75');
 main.append(qtyBtn,priceBtn,listingBtn);
 doc.body.append(header,main);

 const h=harness(f);
 const r=await h.read();
 assert.equal(r.control_scope.kind,'page','Non-floating header drawer must not hijack page control_scope');
 assert.ok(r.controls.some(c=>c.text==='Open quantity filters, current quantity: 2 Tickets'),'Quantity filter must remain visible');
 assert.ok(r.controls.some(c=>c.text==='Sec 338 Row K $53.75'),'Listings must remain visible');
});

test('Phase 2: click_control accepts exact unique visible-text alias when aria-label differs, while ambiguous or partial labels still fail closed',async()=>{
 const f=fixture(),{el,doc}=f;
 const qtyBtn=el('button',{'aria-label':'Open quantity filters, current quantity: 2 Tickets'},'2 Tickets');
 const dupA=el('button',{'aria-label':'First info button'},'Info');
 const dupB=el('button',{'aria-label':'Second info button'},'Info');
 doc.body.append(qtyBtn,dupA,dupB);
 const h=harness(f);
 await h.read();

 // Exact primary aria-label match keeps 4-key unit_action without alias
 const primaryRes=await h.click('Open quantity filters, current quantity: 2 Tickets');
 assert.equal(qtyBtn.clicks,1);
 assert.equal(primaryRes.unit_action.target,'Open quantity filters, current quantity: 2 Tickets');
 assert.equal('alias' in primaryRes.unit_action,false);

 // Exact unique visible-text alias succeeds cleanly and records alias
 const aliasRes=await h.click('2 Tickets');
 assert.equal(qtyBtn.clicks,2);
 assert.equal(aliasRes.unit_action.target,'Open quantity filters, current quantity: 2 Tickets');
 assert.equal(aliasRes.unit_action.alias,'2 Tickets');

 // Ambiguous visible text ("Info" matches 2 buttons) fails closed with 0 clicks
 await assert.rejects(h.click('Info'),err=>conflict(err));
 assert.equal(dupA.clicks+dupB.clicks,0);

 // Partial substring ("Tickets") still fails closed with 0 clicks
 await assert.rejects(h.click('Tickets'),err=>absent(err));
 assert.equal(qtyBtn.clicks,2);
});

test('empty or passive zero-control role=dialog shells never hijack page scope or blank read_page, while real modals still isolate foreground',async()=>{
 const f=fixture(),{el,doc}=f;
 const main=el('main',{});
 const heading=el('h2',{},'Apple 16-Inch MacBook Pro 128GB Unified Memory $7,699.99');
 const prodLink=el('a',{href:'/dp/B0H4HYD6PX'},'Apple 16-Inch MacBook Pro 128GB Unified Memory');
 const sortBtn=el('button',{},'Sort by: Featured');
 main.append(heading,prodLink,sortBtn);
 const emptyModal=el('div',{role:'dialog','aria-modal':'true','aria-label':'Empty Portal'});
 const passiveToast=el('div',{role:'dialog','aria-label':'Cart Status'},'0 items');
 doc.body.append(main,emptyModal,passiveToast);

 const h=harness(f);
 const r=await h.read();
 assert.equal(r.control_scope.kind,'page','Empty/passive dialog shells must not hijack control_scope');
 assert.ok(r.text.includes('128GB Unified Memory'),'Page text must stay readable');
 assert.ok(r.links.some(l=>l.href.includes('/dp/B0H4HYD6PX')),'Product links must remain visible');
 assert.ok(r.controls.some(c=>c.text==='Sort by: Featured'),'Page controls must remain visible');

 // A real interactive dialog still takes foreground scope and hides background controls
 const realDialog=el('div',{role:'dialog','aria-modal':'true','aria-label':'Confirm Region'});
 realDialog.append(el('p',{},'Choose your shipping region to continue.'),el('button',{},'Continue'));
 doc.body.append(realDialog);
 const rModal=await h.read();
 assert.equal(rModal.control_scope.kind,'dialog');
 assert.deepEqual(rModal.controls,[{number:1,text:'Continue'}]);
 assert.doesNotMatch(rModal.text,/128GB Unified Memory/);
});

test('donation/checkout form with One-time and Credit/debit card buttons does not poison harmless controls; payment buttons require manual handling while password/card/CVV/OTP inputs stay hard-blocked',async()=>{
 const f=fixture(),{el,doc}=f;
 const form=el('form',{action:'/donate'});
 const oneTime=el('input',{type:'radio',name:'frequency','aria-label':'One-time'});
 const monthly=el('input',{type:'radio',name:'frequency','aria-label':'Monthly'});
 const otherBtn=el('button',{type:'button'},'Other');
 const amountInput=el('input',{type:'text','aria-label':'Amount'});
 const cardMethodBtn=el('button',{type:'submit'},'Donate by credit/debit card');
 const applePayBtn=el('button',{type:'submit'},'Apple Pay');
 form.append(oneTime,monthly,otherBtn,amountInput,cardMethodBtn,applePayBtn);
 doc.body.append(form);

 const reviewCalls=[];
 let approvePayment=false;
 const h=harness(f,{
  review:(label,url,targets,opts)=>{reviewCalls.push({label,url,targets,opts});return approvePayment;}
 });
 await h.read();

 // 1. Harmless frequency/amount controls are NOT poisoned by One-time or Credit/debit card labels
 const otherRes=await h.click('Other');
 assert.equal(otherRes.unit_action.status,'dispatched');
 assert.equal(otherBtn.clicks,1);
 assert.equal(reviewCalls.length,0,'Harmless Other button should still auto-approve on an auto-approved domain');

 const oneTimeRes=await h.click('One-time');
 assert.equal(oneTimeRes.unit_action.status,'dispatched');
 assert.equal(oneTime.clicks,1);
 assert.equal(reviewCalls.length,0,'One-time frequency radio is not an OTP field');

 // 2. A review answer, even one that always allows a press, cannot authorize payment input.
 for(const allow of [false,true]){
  approvePayment=allow;
  await assert.rejects(h.click('Apple Pay'),policy);
  await assert.rejects(h.click('Donate by credit/debit card'),policy);
  assert.equal(applePayBtn.clicks,0);
  assert.equal(cardMethodBtn.clicks,0);
  assert.equal(reviewCalls.length,0);
 }

 // 3. Any real password / card-number / CVV / one-time-code input still hard-blocks the form with zero review prompts
 for(const badInput of [
  {type:'password'},
  {type:'text',autocomplete:'cc-number'},
  {type:'text',name:'cvv'},
  {type:'text',autocomplete:'one-time-code'}
 ]){
  const sf=fixture();
  const badForm=sf.el('form',{action:'/pay'});
  badForm.append(sf.el('input',badInput),sf.el('button',{type:'submit'},'Pay Now'));
  sf.doc.body.append(badForm);
  const sh=harness(sf,{review:()=>true});
  await sh.read();
  await assert.rejects(sh.click('Pay Now'),policy);
  assert.equal(sh.reviewed(),0,'Form with secret/card/CVV/OTP input must stay hard-blocked with zero review prompts');
 }
});

test('resolveFillFieldTarget and kernel fill_field allow omitting number when 1 field exists or expected_label matches uniquely',()=>{
 const {resolveFillFieldTarget}=require('../unit-control-surface');
 const {mapKernelCall}=require('../unit-kernel-tools');
 const url='https://donate.wikimedia.org/';

 // Kernel accepts fill_field without number
 const mappedSingle=mapKernelCall('browse',{action:'fill_field',text:'80'});
 assert.equal(mappedSingle.kind,'legacy');
 assert.equal(mappedSingle.toolName,'fill_field');
 assert.deepEqual(mappedSingle.toolArgs,{text:'80'});

 const mappedLabeled=mapKernelCall('browse',{action:'fill_field',expected_label:'Amount',text:'80',submit:true});
 assert.equal(mappedLabeled.kind,'legacy');
 assert.deepEqual(mappedLabeled.toolArgs,{text:'80',expected_label:'Amount',submit:true});

 // Single field defaults to field #1 when number is omitted
 const oneField=[{index:0,label:'Text field'}];
 const r1=resolveFillFieldTarget({number:undefined,lastFields:oneField,lastPage:url,currentUrl:url});
 assert.equal(r1.number,1);
 assert.equal(r1.field.label,'Text field');

 // Multiple fields resolve by exact expected_label or fail with diagnostic listing valid fields
 const twoFields=[{index:0,label:'Search'},{index:1,label:'Amount'}];
 const r2=resolveFillFieldTarget({number:undefined,expected_label:'amount',lastFields:twoFields,lastPage:url,currentUrl:url});
 assert.equal(r2.number,2);
 assert.equal(r2.field.label,'Amount');

 assert.throws(
  ()=>resolveFillFieldTarget({number:undefined,lastFields:twoFields,lastPage:url,currentUrl:url}),
  /1: "Search".*2: "Amount"/
 );
});


test('only a stable numbered enabled sibling can disambiguate a disabled duplicate through dispatch',async()=>{
 for(const change of [false,true]){
  const f=fixture(),a=f.el('button',{},'Choose'),b=f.el('button',{},'Choose');a.disabled=true;
  f.doc.body.append(a,b);const h=harness(f,{review:()=>{if(change)a.disabled=false;return true;}});
  h.revoke();const page=await h.read();assert.equal(page.controls[0].unavailable,'disabled');
  await assert.rejects(h.click('Choose'),e=>e.controlRefusal==='disabled');
  if(change)await assert.rejects(h.click('Choose',2));else await h.click('Choose',2);
  assert.equal(a.clicks,0);assert.equal(b.clicks,Number(!change));
 }
});
