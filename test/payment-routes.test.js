'use strict';
// Exercise the real host branches with a disposable renderer. No network or user data.
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const main=require.resolve('../main'),src=require('node:fs').readFileSync(main,'utf8');
const {fixture,base}=require('./unit-control-dom-fixture.cjs');
const {resolveSelectOptionTarget}=require('../unit-control-surface');
const slice=(a,b)=>{
 const start=src.indexOf(a),end=src.indexOf(b,start+1);assert.ok(start>=0&&end>start);return src.slice(start,end);
};
const helpers=slice('function requireAgentInput(','async function submitSearch(');
const routes=slice("  if (name === 'click_link') {","  if(name==='fill_field') {");
const site=(wc)=>{
 const ctx={view:{webContents:wc},previewView:null,control:null,controller:null,
  lastPage:base,lastControls:[],lastLinks:[],lastSelects:[],resolveSelectOptionTarget,
  currentUnitControls:()=>null,store:{list:()=>[]},sessionAutoApproveSiteAction:()=>true,
  require:require('node:module').createRequire(main),checkoutWallet:{manualOnly:()=>false},
  event:()=>{},reviewAction:()=>assert.fail('no approval can authorize a payment'),
  pageSnapshot:async()=>JSON.stringify({text:'receipt',links:[]}),showHandsOverlay:()=>{},captureAgent:async()=>{},
  waitForNavigation:async f=>f(),publicUrl:()=>{},checkRoute:()=>{},assertPublicSurface:async()=>({}),
  readWebPdf:()=>assert.fail('no retrieval after a refused link'),setTimeout:f=>f(),siteDomain:()=>new URL(base).hostname,
  executeWithFrameRetry:async f=>f(),isTransientRenderFrameError:()=>false,URL};
 const run=vm.runInNewContext(helpers+'(async function(name,args){'+routes+'})',ctx);
 return {ctx,run,search:ctx.enterSearch};
};
test('legacy button rechecks payment risk and document takeover just before dispatch',async()=>{
 for(const mode of ['marked','changed','manual','plain']){
  const {el,wc,doc,calls}=fixture(),{ctx,run}=site(wc),button=el('button',{},'Continue');
  doc.body.append(button);ctx.lastControls=[{index:0,text:'Continue'}];
  if(mode==='marked')button.attrs['data-wallet']='Orchid';
  ctx.captureAgent=async()=>{
   if(mode==='changed')button.attrs['data-payment-method']='Mosaic';
   if(mode==='manual')ctx.checkoutWallet.manualOnly=()=>true;
  };
  const action=run('click_control',{number:1});
  if(mode==='plain')await action;else await assert.rejects(action,/manual|merchant|payment|changed/);
  assert.equal(button.clicks,mode==='plain'?1:0);
  assert.ok(calls.every(c=>c.w===1072&&c.userGesture===false));
 }
});
test('payment anchors and option changes do not become alternate activation methods',async()=>{
 const {el,wc,doc}=fixture(),{ctx,run}=site(wc);
 const anchor=el('a',{href:'/pick','data-funding-source':'Orchid'},'Continue');
 const menu=el('select',{'aria-label':'Method'}),item=el('option',{'data-payment-provider':'Orchid'},'Continue');
 menu.append(item);doc.body.append(menu,anchor);
 ctx.lastLinks=[{text:'Continue',href:anchor.href}];
 wc.executeJavaScript=async()=>null;
 await assert.rejects(run('click_link',{number:1}),/manual review/);
 assert.equal(anchor.clicks,0);
 ctx.lastSelects=[{index:0,label:'Method',options:[{number:1,text:'Continue'}]}];
 await assert.rejects(run('select_option',{number:1,option:1}),/menu changed|payment/);
 assert.equal(menu.selectedIndex,undefined);
});
test('a payment button in a search form cannot be submitted by search or an Enter fallback',async()=>{
 const {el,wc,doc}=fixture(),{search}=site(wc),q=el('input',{type:'search',name:'q'});
 const form=el('form',{id:'lookup',action:'/search'}),button=el('button',{type:'submit',form:'lookup','data-wallet':'Orchid'},'Search');
 form.append(q);doc.body.append(form,button);q.focus=()=>{doc.activeElement=q};q.select=()=>{};
 wc.executeJavaScript=async()=>null;wc.insertText=async()=>{};wc.sendInputEvent=()=>assert.fail('No fallback');
 await assert.rejects(search(wc,'filter'),/withheld/);
 assert.equal(button.clicks,0);
 delete button.attrs['data-wallet'];
 await search(wc,'filter');
 assert.equal(button.clicks,1);
});
