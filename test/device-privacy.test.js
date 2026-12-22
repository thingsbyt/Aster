'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {minimize,limitResponse}=require('../device-privacy');
const {Shield}=require('../aster-shield');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
test('high detail client hints are removed without suppressing image negotiation or payment context',()=>{
 const keep={'Sec-CH-UA':'Example','Sec-CH-UA-Platform':'Windows','Sec-CH-UA-Mobile':'?0',Origin:'https://store.test',Cookie:'cart=1',DPR:'2',Width:'800',Accept:'*/*'};
 const headers={...keep};
 const remove=['SEC-CH-UA-ARCH','Sec-CH-UA-Full-Version-List','Sec-CH-UA-Bitness','sec-ch-ua-platform-version',
 'Sec-CH-UA-Model','Sec-CH-UA-WoW64','Sec-CH-UA-Full-Version','Sec-CH-UA-Form-Factors','Device-Memory',
 'Sec-CH-Device-Memory','rtt','Downlink','ect'];
 for(const h of remove)headers[h]='test';
 assert.equal(minimize(headers),remove.length);assert.deepEqual(headers,keep);
});
test('critical hint challenges cannot re-request blocked data, unrelated policy and CSP remain intact',()=>{
 const h={'Accept-CH':['Sec-CH-UA-Model, Width','DPR, Downlink'],'critical-ch':['ECT, Sec-CH-UA-Bitness'],
  'permissions-POLICY':['camera=(), geolocation=(), payment=(self "https://pay.example")'],
  'Content-Security-Policy':["frame-ancestors 'none'"],'Set-Cookie':['cart=example']};
 const original=h['permissions-POLICY'][0];
 assert.ok(limitResponse(h,'subFrame'));
 assert.deepEqual(h['Accept-CH'],['Width, DPR']);assert.equal(h['critical-ch'],undefined);
 assert.equal(h['permissions-POLICY'][0],original);
 assert.match(h['permissions-POLICY'][1],/ch-ua-high-entropy-values=\(\)/);
 assert.deepEqual(h['Content-Security-Policy'],["frame-ancestors 'none'"]);
 assert.deepEqual(h['Set-Cookie'],['cart=example']);
 const other={'Accept-CH':['Sec-CH-UA-Model'],'Critical-CH':['Device-Memory, DPR']};
 limitResponse(other,'image');assert.deepEqual(other,{'Accept-CH':[''],'Critical-CH':['DPR']});
});
test('device reduction remains separate from tracker, signal and cookie switches',()=>{
 const hooks={},shield=new Shield();
 shield.install({webRequest:new Proxy({},{get:(_,k)=>fn=>hooks[k]=fn})},()=>false);
 function apply(name,data){let r;hooks[name](data,res=>r=res);return r;}
 const d={id:7,url:'https://store.test/',resourceType:'mainFrame',requestHeaders:{'Sec-CH-UA-Model':'x',Cookie:'cart=1'},responseHeaders:{'Set-Cookie':['cart=1']}};
 assert.deepEqual(apply('onBeforeSendHeaders',d).requestHeaders,{Cookie:'cart=1'});
 assert.equal(shield.count.hints,1);
 assert.deepEqual(apply('onHeadersReceived',d).responseHeaders['Set-Cookie'],['cart=1']);
 shield.options.devices=false;
 assert.deepEqual(apply('onBeforeSendHeaders',d).requestHeaders,d.requestHeaders);
 assert.deepEqual(apply('onHeadersReceived',d),{});
 assert.equal(shield.count.hints,1);
});
test('preload exposes two switches only, preserves ordinary WebGL and works without optional APIs',async()=>{
 for(const flags of [{signals:false,devices:false},{signals:true,devices:false},{signals:false,devices:true},{signals:true,devices:true}]){
  let called=0;
  const realm=vm.createContext({});
  vm.runInContext('class Navigator{get hardwareConcurrency(){return 24}};this.navigator=new Navigator();this.WebGLRenderingContext=class{getExtension(s){return s}getSupportedExtensions(){return ["WEBGL_debug_renderer_info","other"]}};this.gl=new WebGLRenderingContext()',realm);
  const bridge={executeInMainWorld({args,func}){
   called++;assert.equal(JSON.stringify(args),JSON.stringify([flags.signals,flags.devices]));
   vm.runInContext('('+func.toString()+')(...'+JSON.stringify(args)+')',realm);
  }};
  vm.runInNewContext(fs.readFileSync(path.resolve(__dirname,'../privacy-preload.js'),'utf8'),{require:n=>{
   assert.equal(n,'electron');return {contextBridge:bridge,ipcRenderer:{sendSync:k=>{assert.equal(k,'privacy-page-settings');return flags;}}};
  }});
  assert.equal(called,Number(flags.signals||flags.devices));
  assert.equal(realm.navigator.hardwareConcurrency,flags.devices?8:24);
  assert.equal(!!realm.navigator.globalPrivacyControl,flags.signals);
  assert.equal(realm.gl.getExtension('other'),'other');
  assert.equal(realm.gl.getExtension('WEBGL_debug_renderer_info')===null,flags.devices);
  assert.equal(realm.gl.getSupportedExtensions().length,flags.devices?1:2);
  assert.equal(realm.ipcRenderer,undefined);
 }
});
test('inspection explains processor filtering with host-level evidence only',async()=>{
 const {inspect}=require('../site-inspector'),{PrivacyLedger}=require('../privacy-ledger');
 const ledger=new PrivacyLedger(),shield=new Shield();
 const session={cookies:{get:async()=>[]}};
 const tab={session,getURL:()=>'https://shop.test/cart?secret=synthetic',isDestroyed:()=>false};
 const d={webContents:tab,url:'https://applepay.cdn-apple.com/session/hidden?key=synthetic'};
 ledger.record(d,'Site policy');
 shield.track(d,'writes',2);shield.track(d,'reads',1);shield.track(d,'hints',3);
 const fake={webContents:tab,url:'https://applepay.cdn-apple.com.example.net/other'};
 ledger.record(fake,'Site policy');
 const data=await inspect({tab,session,ledger,shield,current:()=>true});
 assert.deepEqual(data.payments,[{provider:'Apple Pay',blocked:1,cookies:3}]);
 assert.equal(data.hints,3);assert.doesNotMatch(JSON.stringify(data),/synthetic|hidden|secret=/);
 assert.equal(shield.options.cookies,true);
});
