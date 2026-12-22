'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),crypto=require('node:crypto');
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8').replace(/\r\n/g,'\n');
function rig(demo){
 const events={},nodes={};
 class Element{
  constructor(tag){this.children=[];this.tag=tag;this.dataset={};this.attrs={};this.classList={toggle:()=>{}};this.clientHeight=90;this.offsetTop=0;this.textContent='';}
  append(...items){this.children.push(...items);}
  appendChild(n){this.append(n);return n;}
  add(n){this.append(n);}
  replaceChildren(){this.children=[];}
  setAttribute(k,v){this.attrs[k]=v;}
  getAttribute(k){return this.attrs[k];}
  hasAttribute(k){return demo&&k==='data-demo';}
  addEventListener(type,f){this[type]=f;}
 }
 const get=id=>nodes[id]||(nodes[id]=new Element(id));
 get('lag').value=9;get('wait').value=18;get('outcome').value='ok';
 const host=get('defender-trace'),ctx={document:{getElementById:get,createElement:n=>new Element(n),createElementNS:(_,n)=>new Element(n)},Option:class extends Element{constructor(t){super("option");this.textContent=t}},fieldwork:{onEvent:f=>events.send=f,defenderCutLinks:async()=>{events.cut=true}},requestAnimationFrame:f=>f(),setTimeout(){},clearInterval(){},setInterval(f){events.tick=f;}};
 function all(n){return [n,...n.children.flatMap(all)];}
 return {ctx,host,events,get,find:cl=>all(host).find(e=>e.className==='dt-'+cl),text:()=>all(host).map(e=>e.textContent).join(' ')};
}
test('The interactive field guide runs six examples and the production cooldown rule with exact CSP hashes',()=>{
 const r=rig(true),html=read('Defender_Field_Guide.html');
 for(const tag of ['script','style']){
  const data=html.split('<'+tag+'>')[1].split('</'+tag+'>')[0];
  assert.ok(html.includes("'sha256-"+crypto.createHash('sha256').update(data).digest('base64')+"'"));
  if(tag==='script')vm.runInNewContext(data,r.ctx);
 }
 assert.match(r.text(),/sensitive/);assert.equal(r.find('choice').children.length,6);
 for(let i=0;i<6;i++){const menu=r.find('choice');menu.selectedIndex=i;menu.onchange();assert.ok(r.find('what').textContent.length>5);}
 assert.equal(r.get('seconds').textContent,'27 s');assert.match(r.get('decision').textContent,/9 more/);
 r.get('wait').value=31;r.get('wait').input();assert.equal(r.get('decision').textContent,'Open again');
 r.get('outcome').value='timeout';r.get('outcome').input();assert.match(r.get('decision').textContent,/54 more/);
});
test('Real message projection ignores raw data, limits history, follows live and requires two actions to disconnect',async()=>{
 const r=rig(false);
 vm.runInNewContext(read('defender-trace.js'),r.ctx);
 for(let i=0;i<136;i++)r.events.send({type:'defender-signal',value:'modelChecked'});
 r.events.send({type:'defender-signal',value:'echo'});assert.equal(r.host.dataset.tone,'red');
 r.events.send({type:'defender-signal',value:'unknown-private'});r.events.send({type:'habitat-step',value:{action:'unknown-private',ok:false}});
 assert.ok(!r.text().includes('unknown-private'));assert.equal(r.find('log').children.length,120);
 r.find('log').children[1].onclick();assert.equal(r.host.dataset.tone,'red');
 r.events.send({type:'defender-signal',value:'modelChecked'});assert.equal(r.host.dataset.tone,'red');
 r.find('bar').children.at(-1).onclick();assert.equal(r.host.dataset.tone,'mint');
 const cut=r.find('rail').children[0];await cut.onclick();assert.ok(!r.events.cut);await cut.onclick();assert.equal(r.events.cut,true);
});
test('One-time token entry rejects other senders and clears pending listeners',async()=>{
 const {EventEmitter}=require('node:events');
 const ipcMain=new EventEmitter();let wc,saves=0;
 const server={id:'public',transport:'http',url:'https://example.org/mcp',readOnly:true,authHeaderName:'Authorization',authScheme:'Bearer'};
 const manager={listServers:()=>[server],setServerSecret:id=>{saves++;return {id,hasSecret:true};}};
 class Modal extends EventEmitter{
   constructor(){super();wc=this.webContents=Object.assign(new EventEmitter(),{mainFrame:{},isDestroyed:()=>false,send(){},setWindowOpenHandler(){},session:{setPermissionCheckHandler(){},setPermissionRequestHandler(){}}});}
   setMenu(){}show(){}destroy(){this.emit('closed');}isDestroyed(){return false;}async loadFile(){}
 }
 const enter=()=>require('../token-window').enterToken({ipcMain,BrowserWindow:Modal,parent:{},manager,id:'public'});
 const open=enter();await Promise.resolve();
 ipcMain.emit('private-token-submit',{sender:{},senderFrame:wc.mainFrame},'synthetic');
 ipcMain.emit('private-token-submit',{sender:wc,senderFrame:{}},'synthetic');
 assert.equal(saves,0);
 ipcMain.emit('private-token-submit',{sender:wc,senderFrame:wc.mainFrame},'synthetic');
 assert.deepEqual(await open,{id:'public',hasSecret:true});assert.equal(saves,1);assert.equal(ipcMain.listenerCount('private-token-submit'),0);
 const cancel=enter();await Promise.resolve();ipcMain.emit('private-token-submit',{sender:wc,senderFrame:wc.mainFrame},null);
 assert.equal(await cancel,null);assert.equal(saves,1);
});
