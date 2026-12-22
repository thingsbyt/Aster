'use strict';
// Entry used only by --unit-workbench-check. Local scripted completions; actual product UI, IPC, chat store and agent loop.
const http=require('node:http'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn,why){const deadline=Date.now()+6000;do{if(await fn())return;await delay(25);}while(Date.now()<deadline);throw Error('Timed out: '+why);}
const eos=(delta,reason='stop')=>'data: '+JSON.stringify({choices:[{delta,finish_reason:reason}]})+'\n\ndata: [DONE]\n\n';
const tool=(id,name,args)=>({tool_calls:[{index:0,id,function:{name,arguments:JSON.stringify(args)}}]});
async function fixture(){
 const turns=[];let recent=[],failed=false;const server=http.createServer(async(req,res)=>{try{
  if(req.method==='GET'&&req.url==='/v1/models'){res.setHeader('content-type','application/json');return res.end(JSON.stringify({data:[{id:'offline-ui-fixture',context_length:65536}]}));}
  if(req.method==='GET'&&req.url==='/v1/telemetry'){res.setHeader('content-type','application/json');return res.end(JSON.stringify({model:{id:'offline-ui-fixture'},rates:{answer_tok_s:31},work:{slots_effective:1,active:0,queued:0},recent}));}
  if(req.method!=='POST'||req.url!=='/v1/chat/completions'){res.writeHead(404);return res.end();}
  const chunks=[];let size=0;for await(const c of req){size+=c.length;if(size>512000)throw Error('Oversize fixture request');chunks.push(c);}
  const body=JSON.parse(Buffer.concat(chunks).toString());const t={body,res,closed:false};turns.push(t);
  res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-cache'});res.flushHeaders();res.write(': fixture paused for UI action\n\n');
  res.on('close',()=>{t.closed=!res.writableEnded;});
 }catch{failed=true;res.destroy();}});
 await new Promise((resolve,reject)=>server.listen(0,'127.0.0.1',resolve).on('error',reject));
 return {endpoint:`http://127.0.0.1:${server.address().port}/v1`,turns,wait:n=>until(()=>turns.length>=n,'model request '+n),reply(n,delta,reason){recent=[{id:'fixture-'+n,prompt_tokens:4096,reused:n===1?0:3000,output_tokens:31,prompt_ms:1500,decode_ms:1000,finish:reason||'stop'}];turns[n-1].res.end(eos(delta,reason));},close(){server.closeAllConnections();server.close();},ok:()=>!failed};
}
async function verify({win,root,f}){
 const wc=win.webContents,js=code=>wc.executeJavaScript(code),logged=[];wc.on('console-message',e=>{if(e.level==='error')logged.push(String(e.message));});
 const clickAction=async label=>{const code=`(()=>{const b=[...document.querySelectorAll('.unit-card-actions button')].find(x=>x.textContent===${JSON.stringify(label)}&&!x.disabled);if(!b)return false;b.click();return true;})()`;await until(()=>js(code),'available '+label+' button');};
 const state=()=>js('window.fieldwork.unitWorkbench()');const held=n=>f.turns[n-1].body.messages.find(m=>m.tool_call_id==='wb-source')?.content||'';
 const hasDirection=(n,d)=>f.turns[n-1].body.messages.some(m=>m.role==='user'&&typeof m.content==='string'&&m.content.includes(d));
 await until(()=>js("document.querySelector('#connection-label').innerText.includes('offline-ui-fixture') && !document.querySelector('#send').disabled"),'app connected to the isolated fixture');
 await js("document.querySelector('#prompt').value='Inspect the project note.';document.querySelector('#send').click();true");await f.wait(1);
 f.reply(1,tool('wb-source','evidence',{action:'read_project'}),'tool_calls');await f.wait(2);
 await until(()=>js("!document.querySelector('#unit-cockpit').hidden && !document.querySelector('#unit-steer-bar').hidden && document.querySelectorAll('.unit-card').length>0"),'visible cockpit and first card');
 await js("document.querySelector('#unit-workbench-toggle').click()");await clickAction('Pin');await until(async()=>!!(await state()).blocks[0].pinned,'pin receipt');
 assert.equal(await js("document.querySelector('#unit-speed').innerText"),'31 tok/s');
 // A completely transparent Windows smoke window can keep the initial compositor bitmap even though the DOM is current.
 const opacity=win.getOpacity();let image;const shot=path.join(root,'unit-workbench.png');try{
   win.setOpacity(0.03);win.showInactive();wc.invalidate();
   await until(()=>js("document.querySelector('.unit-card.pinned')?.getBoundingClientRect().height>0 && document.querySelector('#unit-workbench').hidden===false"),'open, painted pinned card');
   await js("Promise.race([new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true)))),new Promise(r=>setTimeout(()=>r(false),300))])");await delay(350);
   image=await wc.capturePage(undefined,{stayHidden:true,stayAwake:true});assert.ok(!image.isEmpty());await fs.writeFile(shot,image.toPNG());
 }finally{win.setOpacity(opacity);}
 await clickAction('Unpin');await until(async()=>!(await state()).blocks[0].pinned,'unpin receipt');await clickAction('Fold');await until(async()=>(await state()).pendingCurations===1,'fold queued during request');
 await js("document.querySelector('#unit-steer-input').value='Use the short summary.';document.querySelector('#unit-nudge-btn').click();true");await until(()=>js("document.querySelector('#messages').innerText.includes('[Next-turn nudge]')"),'nudge acknowledged');assert.equal(f.turns[1].closed,false);assert.equal(f.turns.length,2);
 f.reply(2,{content:'First pass.'});await f.wait(3);assert.match(held(3),/^\[Folded block b1/);assert.ok(hasDirection(3,'Use the short summary.'));
 await clickAction('Restore');await until(async()=>(await state()).pendingCurations===1,'restore queued');f.reply(3,tool('inspect3','context_curate',{action:'list'}),'tool_calls');await f.wait(4);assert.match(held(4),/WB_RECEIPT_MARK/);
 await clickAction('Prune');await until(async()=>(await state()).pendingCurations===1,'prune queued');f.reply(4,tool('inspect4','context_curate',{action:'list'}),'tool_calls');await f.wait(5);assert.match(held(5),/^\[Pruned block b1/);assert.doesNotMatch(held(5),/WB_RECEIPT_MARK/);
 await js("document.querySelector('#unit-steer-input').value='Use the revised goal.';document.querySelector('#unit-urgent-btn').click();true");await f.wait(6);assert.ok(hasDirection(6,'Use the revised goal.'));await until(()=>f.turns[4].closed,'urgent steering canceled old stream');
 f.reply(6,{content:'Fixture finished.'});await until(()=>js("document.querySelector('#messages').innerText.includes('Fixture finished.') && document.querySelector('#unit-steer-bar').hidden"),'completed answer in real renderer');
 const ended=await state();assert.equal(ended.running,false);assert.ok(await js("[...document.querySelectorAll('.unit-card-actions button')].every(x=>x.disabled)"));
 const denied=await js(`window.fieldwork.unitCurate({chatId:${JSON.stringify(ended.chatId)},runId:${JSON.stringify(ended.runId)},action:'restore',blockId:'b1'}).then(()=>false,()=>true)`);assert.ok(denied,'closed run must reject mutations');
 await js("document.querySelector('#new-chat').click();true");await until(async()=>{const s=await state();return s.chatId!==ended.chatId&&s.blocks.length===0;},'new chat isolation');await until(()=>js("document.querySelectorAll('.unit-card').length===0"),'old cards cleared');
 const {BrowserWindow}=require('electron');
 for(const approved of [true,false]){
   if(!approved){const prior=(await state()).chatId;await js("document.querySelector('#new-chat').click();true");await until(async()=>(await state()).chatId!==prior,'fresh decline chat');}
   const first=f.turns.length+1,name=approved?'fixture-accepted.txt':'fixture-declined.txt',content='Locally generated test line. No personal data.';
   await js(`document.querySelector('#prompt').value='Create a text file.';document.querySelector('#send').click();true`);await f.wait(first);
   f.reply(first,tool('draft-'+first,'draft',{action:'start_new',name,content}),'tool_calls');await f.wait(first+1);
   f.reply(first+1,{content:'The draft is ready to review.'});let review;
   await until(async()=>{review=BrowserWindow.getAllWindows().find(w=>w!==win&&w.getParentWindow()===win&&w.webContents.getURL().endsWith('/review.html'));return review&&await review.webContents.executeJavaScript(`document.querySelector('#detail').innerText.includes(${JSON.stringify(content)})&&document.querySelector('#message').innerText.includes(${JSON.stringify(name)})`);},'actual save-review dialog with fixture diff');
   const before=await js('window.fieldwork.getProject()');assert.equal(before._sandbox.length,0,'file must not exist before approval');
   await review.webContents.executeJavaScript(`document.querySelector('#${approved?'approve':'cancel'}').click();true`).catch(()=>{});
   await until(async()=>(await state()).running===false,'save review settled');const after=await js('window.fieldwork.getProject()');
   if(approved){assert.ok(after._sandbox.some(x=>x.name===name));assert.equal(await js(`window.fieldwork.readSandboxFile(${JSON.stringify(name)})`),content);}else{assert.equal(after._sandbox.length,0);}
   await until(()=>js(`document.querySelector('#messages').innerText.includes(${JSON.stringify(approved?'Verified file in this chat’s sandbox':'the file was not saved')}) && document.querySelector('#stop').hidden`),'honest delivery receipt');
 }
 assert.ok(!logged.some(x=>/Uncaught|ReferenceError|TypeError/.test(x)));assert.ok(f.ok());return {provider:'scripted loopback fixture; no model inference',requests:f.turns.length,passed:['telemetry strip','pin and unpin','fold reflected in next model input','restore original evidence','prune removes source text','soft nudge preserves active stream','urgent direction cancels old stream','completed run read only','new chat isolated','approved file bytes verified','decline leaves no file and no success claim'],screenshot:shot};
}
module.exports={fixture,verify};
