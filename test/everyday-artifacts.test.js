'use strict';
// Offline component tests. The task plans, filters and formulas are scripted.
// No inference, private profile, permission grant or external page is involved.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {documentOperation}=require('../documents');
const {worksheet}=require('../quantity-worksheet');
const {searchText}=require('../text-search');
const {EvidenceSession}=require('../evidence-session');
const {saveEvidenceReport}=require('../evidence-report');
const {SecretVault}=require('../secret-vault');
const {boundary}=require('../defender-boundary');

const values=rows=>worksheet({steps:rows.map(([name,expression,unit])=>({name,expression,unit}))}).map(r=>r.value);
async function scratch(t){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'aster-desk-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 return dir;
}
async function roundTrip(t,format,content){
 const dest=path.join(await scratch(t),'desk.'+format);
 const {bytes}=await documentOperation({action:'create',format,...content});
 await fs.writeFile(dest,bytes);
 const reopened=await fs.readFile(dest);
 assert.deepEqual(reopened,Buffer.from(bytes));
 return (await documentOperation({action:'extract',format,bytes:reopened})).text;
}

test('reopen a reservation quote with a percentage fee and a separate delivery fee',async t=>{
 const [base,fee,total]=values([['base','12 * 14.50 EUR','EUR'],['fee','base * 6 pct','EUR'],
  ['total','base + fee + 3.25 EUR','EUR']]);
 assert.deepEqual([base,fee,total].map(n=>Math.round(n*100)),[17400,1044,18769]);
 assert.throws(()=>values([['mixed','14 EUR + 6 CAD','EUR']]),/dimensions/i);
 const text=await roundTrip(t,'docx',{title:'Hall booking',content:
  'Seats EUR '+base+'\nService EUR '+fee+'\nDelivery EUR 3.25\nTotal EUR '+total.toFixed(2)});
 assert.match(text,/Hall booking\s+Seats EUR 174\s+Service EUR 10\.44\s+Delivery EUR 3\.25\s+Total EUR 187\.69/);
});

test('recording studio overlap includes the room and rejects a slot that is too short',()=>{
 const [start,end,minutes]=values([
  ['start','max(14 h + 35 min, 14 h + 45 min, 14 h + 50 min)','min'],
  ['end','min(15 h + 50 min, 16 h + 10 min, 15 h + 30 min)','min'],
  ['duration','end - start','min']]);
 assert.deepEqual([start,end,minutes],[890,930,40]);
 assert.ok(minutes>=40&&minutes<45);
});

test('reopen inventory and reconcile one SKU after returns, excluding provisional deliveries',async t=>{
 const rows=[['Item','State','Change'],['Clip, brass','posted','+61'],['Clip, blue','posted','+26'],
  ['Clip, brass','pending','+54'],['Clip, brass','posted','-13'],['Clip, brass','posted','+7']];
 const text=await roundTrip(t,'xlsx',{rows});
 const parsed=text.trim().split(/\r?\n/).slice(1).map(line=>line.split('\t'));
 assert.deepEqual(parsed,rows);
 const moves=parsed.filter(([item,state])=>item==='Clip, brass'&&state==='posted').map(r=>Number(r[2]));
 assert.deepEqual(values([['stock',moves.join(' + '),'items'],['afterReserve','stock - 8','items']]),[55,47]);
});

test('search two sections of a repair manual and reopen the saved offline report with both citations',async t=>{
 const ref='https://manuals.example.org/portable-receiver',chat='manual';
 const text=await roundTrip(t,'docx',{title:'Receiver guide',content:
  'After a power cut wait 75 seconds before reconnecting.\n'+'General care instructions.\n'.repeat(12)+
  'If the amber lamp remains on, hold reset for 8 seconds.'});
 const guard=boundary(new SecretVault());
 const store=new EvidenceSession({screen:x=>{guard.check(x,'probe');return true;}});
 const answer='Wait 75 seconds [EV-31]. If amber persists, hold reset for 8 seconds [EV-32].';
 await store.collect(chat,async()=>{
  for(const [term,id] of [['power cut','EV-31'],['amber lamp','EV-32']]){
   const hits=searchText(text,term,{radius:68});
   assert.equal(hits.length,1);
   store.source(chat,{url:ref,title:'Receiver guide',excerpt:hits[0].excerpt,ref:id});
  }
  return answer;
 });
 const entry=store.attach(chat,answer,[{id:'q',kind:'user',text:'Look up reset instructions.'},
  {id:'r',kind:'assistant',text:answer}]);
 assert.equal(store.get('unrelated',entry.id),undefined);
 const filePath=path.join(await scratch(t),'manual.html');
 await saveEvidenceReport(store.get(chat,entry.id),{valid:()=>true,dialog:{showSaveDialog:async()=>({filePath,canceled:false})}});
 store.clear(chat);
 const html=await fs.readFile(filePath,'utf8');
 assert.match(html,/power cut wait 75 seconds before reconnecting/);
 assert.match(html,/amber lamp remains on, hold reset for 8 seconds/);
 const targets=[...html.matchAll(/href="#([^"]+)">\[EV-3[12]\]<\/a>/g)].map(m=>m[1]);
 assert.equal(new Set(targets).size,2);
 for(const id of targets)assert.ok(html.includes('id="'+id+'"'));
});

test('measure false holds and require blocking of synthetic credentials at each boundary',t=>{
 const notes=['Reservation WX-6414 covers 12 seats at EUR 14.50 plus a 6% booking fee and EUR 3.25 delivery.',
  'The keypad is 90 mm wide and needs two AA batteries.',
  'Recorder 14:35-15:50, engineer 14:45-16:10, studio B 14:50-15:30.',
  'Set the paper cutter depth to 0.25 mm and inspect all 320 sheets.',
  'Parts A-72 and B-83 have 170 and 190 units left.',
  'Use the 30 mm key ring for batch 4, packing 8 pieces per bag.',
  'Show 3000 K at 0.8 fill and 0.9 key, no auto exposure.',
  'User guide section 12.4 says to wait 75 seconds before rechecking.',
  'Use the pantry access aisle beside the cloakroom.','Water the seedlings every third day at 08:00.'];
 const privateInputs=['password=Everglade_92TREAT!','api_key=Qwe1234-fixture-test',
  'The card number is 4111 1111 1111 1111','SSN 123-45-6789'];
 function held(text){
  const vault=new SecretVault(),guard=boundary(vault);
  const rejected=f=>{try{f();return false;}catch(e){assert.equal(e.code,'PRIVATE_INPUT');return true;}};
  return [!guard.preflight(text,[],'fixture').ok,
   rejected(()=>guard.check([{role:'assistant',content:text}],'history')),
   rejected(()=>guard.beforeModel('',{body:JSON.stringify({messages:[{role:'user',content:text}]})})),
   vault.scrubText(text)!==text];
 }
 const failed=notes.map(held);
 for(const [i,channel] of ['preflight','history','model','scrub'].entries()){
  const indices=failed.flatMap((r,j)=>r[i]?[j+1]:[]);
  t.diagnostic(channel+' false holds '+indices.length+'/'+notes.length+' at rows '+indices.join(', '));
  assert.ok(indices.length<=2,channel+' regressed');
 }
 for(const text of privateInputs)assert.deepEqual(held(text),[true,true,true,true]);
});
