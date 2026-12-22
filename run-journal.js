'use strict';
// Keep only human-readable activity for the current chat. Never walk the
// whole page, including the private editor, feedback or unsent input fields.
function reviewRows(report) {
 const rows=[];
 const put=(label,parts,key)=>rows.push({label,text:parts.filter(t=>typeof t==='string'&&t.trim()).join(' / '),key});
 if(!report)return rows;
 put('Review',[report.stage,report.kind,report.outcome],'stage');
 for(const p of report.trace||[])if(p?.label)put('Review',[p.label,p.state,p.detail],'trace:'+p.label);
 for(const item of report.lines||[])if(item?.name)put('Check',[item.name,item.state,item.detail],'check:'+item.name);
 const s=report.experiment;
 if(s){
  put('Defender',[s.status,s.reason,s.detail],'study');
  for(const w of s.workers||[])if(w?.name)put('Specialist',[w.name,w.detail],'role:'+w.name);
 }
 return rows;
}
function createRunJournal(now=Date.now){
 let chat,rows,restored,last,running,dropped,meter,order,serial;
 let startedAt,meterAt;
 function usage(){
  const at=now(),age=Math.max(0,Math.floor((at-meterAt)/1000));
  if(age<3)return meter;
  const s=Math.max(0,Math.floor((at-startedAt)/1000));
  return 'Task elapsed '+Math.floor(s/60)+'m'+(s%60)+'s. Last meter sample '+age+'s ago. '+meter;
 }
 const roles={plan:'Adjusting the plan',recover:'Trying another route',evidence:'Checking evidence',
  check:'Comparing approaches',inspect:'Inspecting the page',observe:'Watching progress'};
 // A receipt key only locates a session-local message in the renderer.
 // Export the visibility notice without its internal reference.
 const displayNotice=text=>typeof text==='string'?text.replace(
   /Reply shown only on this device for this session\. Ref [a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\b/g,
   'Reply shown locally for this session. Content excluded from the full run.'):text;
 function reset(id,saved){
  chat=id;restored=!!saved;rows=[];last=new Map();running=false;dropped=0;meter='';
  order=new WeakMap();serial=0;
 }
 // Number newly appended transcript nodes once. A streaming answer may be
 // replaced and the review panel moves on every update, so raw child counts
 // cannot reliably put a check on the right side of the final answer.
 function mark(box){
  const fresh=[];
  for(let el=box.lastElementChild;el;el=el.previousElementSibling){
   if(!el.matches('.message,details.thought,.question-card,.saved-file-notice,details.draft-stream,.sandbox-visual-notice'))continue;
   if(order.has(el))break;
   fresh.push(el);
  }
  for(const el of fresh.reverse())order.set(el,++serial);
 }
 function event(type,v,box){
  if(!chat||v?.chatId&&v.chatId!==chat)return;
  const add=(label,text,key,note)=>{
   if(typeof text!=='string'||!text.trim()||key&&last.get(key)===text)return;
   if(rows.length>=16000){dropped++;return;}
   if(key)last.set(key,text);
   mark(box);
   rows.push({seq:++serial,label,text,...(note?{note}:{})});
  };
  if(type==='task-running'){
   running=!!v;
   if(running){last.clear();meter='';startedAt=now();}
   if(!running&&meter){add('Usage',usage());meter='';}
   add('Task',(running?'Started':'Ended')+' / '+new Date().toISOString());return;
  }
  if(type==='guardian-work'&&['director','defender'].includes(v?.role)&&Object.hasOwn(roles,v.kind))
   add(v.role==='defender'?'Defender':'Director',roles[v.kind],null,v.note);
  if(type==='tool-outcome'&&v)add('Tool',v.name+' / '+v.result,null,v.note);
  if(type==='run-decision'&&v)add('Decision',[v.gate,v.outcome,v.reason].filter(Boolean).join(' / '));
  if(type==='oversight'&&v){
   for(const row of reviewRows(v))add(row.label,row.text,row.key);
  }
  if(!running)return;
  if(type==='unit-meter'&&v?.footer){meter=v.footer;meterAt=now();}
  if(type==='unit-critic'&&v?.lastVerdict)add('Specialist',[v.lastVerdict,v.category,v.reason].filter(Boolean).join(' / '),'critic');
  if(type==='defender-signal'&&v!=='modelChecked')add('Defender',v);
  if(type==='status')add('Status',v,'status');
  if(type==='human-check'&&v)add('Decision','Human verification requested');
  if(type==='unit-verification-notice'&&Array.isArray(v))for(const n of v){
   if(n?.provider)add('Decision',[n.kind==='payment'?'Payment frame blocked':'Verification required',n.provider,n.domain].filter(Boolean).join(' / '),'notice:'+n.provider);
  }
  if(type==='unit-pointer-control'&&v?.active)add('Browser',[v.action,v.site].filter(Boolean).join(' / '));
  if(type==='unit-shield'&&v?.totalTraps>0)add('Defender','Traps neutralized this run: '+v.totalTraps,'shield');
  if(type==='unit-containment'&&v)add('Defender',['Containment',v.kind,v.reason].filter(Boolean).join(' / '));
  if(type==='agent-visual'&&v?.activity)add('Agent',v.label+' / '+v.activity,'agent:'+v.label);
  if(type==='unit-receipt'&&v){
   const payment=v.paymentStage==='checkout'?'checkout open':v.paymentStage==='provider'?'Wallet window visible':
    v.paymentStage==='control'?'wallet control located':v.paymentStage==='scan'?'scan code in view':'awaiting your payment review';
   add('Receipt',[v.paymentReview&&v.status==='incomplete'?payment:v.status,displayNotice(v.summary)].filter(Boolean).join(' / '));
   for(const item of v.verifiedResults||[])if(item?.summary)add('Result',[item.category,item.summary,item.source].filter(Boolean).join(' / '));
   for(const d of v.verificationDiscrepancies||[])add('Discrepancy',d?.message);
   for(const i of v.semanticVerification?.issues||[])add('Review',i?.concern);
   for(const b of v.specialistBallots||[])if(b?.name)add('Specialist','Eligible for review / '+b.name);
  }
 }
 function collect(box,id){
  if(!id||id!==chat)throw Error('Chat changed. Nothing copied.');
  mark(box);
  const timeline=rows.slice();
  for(const el of box.children){
   if(!order.has(el))continue;
   const seq=order.get(el),pick=selector=>el.querySelector(selector)?.textContent||'';
   const content=el.querySelector('.message-content');
   if(content){
    const label=el.classList.contains('user')?'You':el.classList.contains('activity')?'Activity':'Aster';
    if(!el.matches('.response-stream')&&!el.matches('.local-model-reply')){
     const text=content._originalText||content.textContent;
     timeline.push({seq,label,text:label==='Aster'?displayNotice(text):text});
    }
    if(el.matches('.response-stream'))timeline.push({seq,label:'Status',text:pick('.response-stream-note')||'Response still streaming'});
   }else if(el.matches('details.thought'))timeline.push({seq,label:'Model thinking',text:pick('div')});
   else if(el.matches('.question-card')){
    const choices=Array.from(el.querySelectorAll('.question-options button'),b=>b.textContent);
    timeline.push({seq,label:'Question',text:[pick('strong'),choices.length?'Options: '+choices.join(' | '):'',pick('small')].filter(Boolean).join('\n')});
   }else if(el.matches('.saved-file-notice'))timeline.push({seq,label:'Saved file',text:pick('.saved-file-bar span')});
   else if(el.matches('.sandbox-visual-notice'))timeline.push({seq,label:'Visual',text:pick('.sandbox-visual-meta')});
   else if(el.matches('details.draft-stream'))timeline.push({seq,label:'Draft',text:[pick('summary'),pick('.draft-stream-note'),pick('.draft-stream-code')].filter(Boolean).join('\n')});
  }
  const items=timeline.sort((a,b)=>a.seq-b.seq).map(({seq,...row})=>row);
  // A receipt and the final reply can arrive in either order. Printing
  // the same passage twice can create a false credential association at
  // the join. Preserve the full reply and status, and never collapse a
  // different summary, another speaker, or an earlier task.
  for(let i=0;i<items.length;i++){
   const row=items[i];
   if(row.label!=='Receipt')continue;
   const at=row.text.indexOf(' / ');
   if(at<1)continue;
   const summary=row.text.slice(at+3);
   const same=other=>other?.label==='Aster'&&other.text===summary;
   if(same(items[i-1])||same(items[i+1]))row.text=row.text.slice(0,at);
  }
  if(meter)items.push({label:'Usage',text:usage()});
  if(dropped)items.push({label:'Status',text:String(dropped)+' additional events exceeded the session limit.'});
  return {items,restored,partial:dropped>0};
 }
 return {reset,event,collect};
}
if(typeof module!=='undefined')module.exports={createRunJournal,reviewRows};
