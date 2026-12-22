const http=require('node:http'),fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const delay=n=>new Promise(r=>setTimeout(r,n));
async function serve(respond){
  const calls=[];
  const srv=http.createServer(async(req,res)=>{
    res.setHeader('Content-Type','application/json');
    if(req.url==='/v1/models')return res.end(JSON.stringify({data:[{id:'Qwen4-35B-A3B / test fixture',context_length:131072},{id:'Atlas-test-model',context_length:32768}]}));
    if(req.url==='/v1/telemetry')return res.end(JSON.stringify({work:{slots_effective:1,active:0,queued:0},recent:[]}));
    if(req.url==='/v1/chat/completions'){
      let s='';for await(const chunk of req)s+=chunk;
      const body=JSON.parse(s);calls.push(body);
      const msg=body.messages.at(-1);
      const task=body.messages.filter(m=>m.role==='user').at(-1)?.content||'';
      const ab=typeof task==='string'?task.match(/(\d+)\s*\*\s*(\d+)\s*\+\s*(\d+)/):null;
      const expr=ab?ab[0]:'17 * 19 + 3';
      const source=body.messages.some(m=>m.role==='user'&&String(m.content).includes('dispatch board'));
      const line=JSON.stringify(body.messages).match(/Active dispatch: K\d+ is the confirmed clearance for the evening route\./)?.[0];
      const call=(name,args)=>({tool_calls:[{index:0,id:'src'+calls.length,type:'function',function:{name,arguments:JSON.stringify(args)}}]});
      const delta=respond?.(body,call)??(source?(!line?call('browse',{action:'read_page'}):!body.messages.some(m=>m.role==='tool'&&m.content.includes('EV-01'))?call('evidence',{action:'record',excerpt:line,note:'Confirmed evening route'}):{content:line.match(/K\d+/)[0]+' EV-01'}):msg.role==='tool'?{content:'Result '+(ab?Number(ab[1])*Number(ab[2])+Number(ab[3]):326)}:
        body.tools?.length?{content:null,tool_calls:[{id:'calc1',type:'function',index:0,function:{name:'sandbox',arguments:JSON.stringify({action:'calculate',steps:[{name:'total',expression:expr,unit:'1'}]})}}]}:{content:'Ready for test'});
      const finish_reason=delta.tool_calls?'tool_calls':'stop';
      const obj={choices:[body.stream?{delta,finish_reason}:{message:delta,finish_reason}],usage:{prompt_tokens:500,completion_tokens:30,total_tokens:530}};
      if(body.stream)res.setHeader('Content-Type','text/event-stream');
      return res.end(body.stream?'data: '+JSON.stringify(obj)+'\n\ndata: [DONE]\n\n':JSON.stringify(obj));
    }
    res.writeHead(404);res.end('{}');
  });
  await new Promise((resolve,reject)=>srv.on('error',reject).listen(0,'127.0.0.1',resolve));
  return {calls,endpoint:'http://127.0.0.1:'+srv.address().port+'/v1',close:()=>srv.close()};
}
async function verify(win,fixture,app){
  const js=expr=>win.webContents.executeJavaScript(expr);
  const shot=async(name)=>{await delay(250);const dst=app.getPath('userData');await fs.mkdir(dst,{recursive:true});await fs.writeFile(path.join(dst,name+'.png'),(await win.webContents.capturePage()).toPNG());};
  const wait=async expr=>{for(let i=0;i<120;i++){if(await js(expr))return;await delay(100);}throw Error('Timeout '+expr);};
  const click=id=>js('document.getElementById('+JSON.stringify(id)+').click();true');
  await wait("document.getElementById('dot').classList.contains('connected')");
  await shot('home');
  await js('window.openAsterArena();true');
  await wait("document.querySelector('.ar-live-ready')");
  assert.equal(await js("document.querySelector('.ar-canopy').width>100"),true);
  await js("document.querySelectorAll('.ar-tab')[3].click();true");
  await wait("document.querySelector('.ar-growth-ready')");
  assert.equal(await js("document.querySelectorAll('.ar-module').length===6 && document.querySelector('.ar-orbit').width>100"),true);
  await js("document.querySelector('.ar-labtop button').click();true");
  await wait("document.querySelector('.ar-m0').textContent.includes('Defender')");
  await js("document.querySelector('.ar-labtop button').click();document.querySelector('.ar-m3').click();document.querySelector('.ar-tab').click();true");
  await wait("document.querySelector('#hab-dialog').open && document.querySelector('.ar-choice')");
  await js("document.querySelector('.ar-choice').click();true");
  await wait("document.querySelectorAll('.ar-done').length===1");
  await js("Array.from(document.querySelectorAll('.ar-tab')).find(b=>b.textContent==='Growth').click();true");
  await wait("document.querySelector('.ar-growth-ready')");
  assert.equal(await js("window.fieldwork.genesis('growth-status').then(x=>typeof x.learning==='boolean')"),true);
  await js("document.querySelector('#hab-dialog').close();true");
  console.log('ARENA NATIVE PASS');
  await click('aster-habitat');
  await wait("document.querySelector('#hab-dialog').open");
  await js("document.querySelector('.ec-switch').click();true");
  await wait("document.querySelector('.ec-title').textContent.length>0");
  await js("document.querySelector('.ec-recall').click();true");
  await wait("document.querySelector('.ec-recall').textContent==='Resume'");
  assert.equal(await js("window.fieldwork.ecologyStatus().then(x=>x.current.paused)"),true);
  await js("document.querySelector('.ec-recall').click();true");
  await wait("document.querySelector('.ec-recall').textContent==='Recall'");
  await js("document.querySelector('.ec-back').click();document.querySelector('.hv-close').click();true");
  await wait("!document.querySelector('#hab-dialog').open");
  console.log('Ecology pause and resume confirmed by desktop supervisor');
  console.log('Isolated desktop ready',app.getPath('userData'));
  assert.match(app.getPath('userData'),/aster-smoke-profile/);
  await click('aster-models');await wait("document.querySelector('#port-model').options.length===2");
  await js("document.getElementById('port-model').value='Atlas-test-model';document.getElementById('port-stream').checked=false;");
  await click('port-connect');
  await wait("document.getElementById('connection-label').textContent.includes('Atlas-test-model')");
  await click('hub-close');await js("document.getElementById('prompt').value='Calculate 17 * 19 + 3.'");
  await click('send');
  await wait("document.getElementById('messages').innerText.includes('326') && document.getElementById('stop').hidden");
  await click('aster-lab');await wait("!!document.querySelector('.trial-card')");
  await shot('trial');
  const lab=await js('window.fieldwork.asterStatus().then(s=>s.lab)');
  assert.equal(lab.groups.length,1);
  assert.equal(lab.groups[0].base.passes+lab.groups[0].alt.passes,1);
  await js("document.querySelector('#aster-dialog [data-hub=bench]').click();document.getElementById('bench-size').value='1';true");
  await click('bench-go');await wait("document.querySelectorAll('.bench-row .positive').length===2");
  assert.equal(await js("window.fieldwork.asterStatus().then(s=>s.lab.groups[0].recent.length)"),1);
  console.log('ASTER UI PASS / isolated Electron, model switch, calculator, live ledger, paired benchmark');
}
module.exports={verify,serve};
