'use strict';
// electron test/arcade-window-check.cjs [--fixture]
// This runs hidden in a fresh throwaway profile. It does not open Aster.
const {app}=require('electron');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const assert=require('node:assert/strict');
const {setTimeout:wait}=require('node:timers/promises');
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'aster-arcade-check-'));
app.setPath('userData',profile);app.setPath('sessionData',profile);
const fixture=process.argv.includes('--fixture');
const base=fixture?profile:path.dirname(__dirname);
if(fixture){
  fs.copyFileSync(path.join(__dirname,'..','game-window.js'),path.join(base,'game-window.js'));
  fs.writeFileSync(path.join(base,'pip-arcade.css'),'body{color:rgb(10,20,30)}');
  fs.writeFileSync(path.join(base,'pip-core.js'),'globalThis.PipCore={};');
  fs.writeFileSync(path.join(base,'pip-arcade.html'),
    '<!doctype html><link rel=stylesheet href=pip-arcade.css><script src=pip-core.js></script><body><iframe sandbox="allow-scripts" srcdoc="<p>Local guest</p>"></iframe>');
}
const arcade=require(path.join(base,'game-window.js'));
app.whenReady().then(async()=>{
  const win=await arcade.openArcade({show:false});
  assert.equal(await arcade.openArcade({show:false}),win);
  assert.equal(win.isVisible(),false);
  const wc=win.webContents;
  if(typeof wc.getLastWebPreferences==='function'){
    const flags=wc.getLastWebPreferences();
    assert.ok(flags.sandbox&&flags.contextIsolation&&!flags.nodeIntegration);
  }
  const status=await wc.executeJavaScript(
    '({preload:typeof fieldwork,node:typeof require,pip:typeof PipCore,style:document.styleSheets.length,origin:location.href})'
  );
  console.log('Pip Arcade host',JSON.stringify(status));
  assert.equal(status.preload,'undefined');
  assert.equal(status.node,'undefined');
  assert.equal(status.origin,arcade.page);
  assert.equal(status.pip,'object');
  assert.ok(status.style>0);
  if(fixture){
    const frame=wc.mainFrame.frames.find(frame=>frame.url==='about:srcdoc');
    assert.ok(frame);
    assert.equal(await frame.executeJavaScript('typeof require'), 'undefined');
    assert.equal(await frame.executeJavaScript('globalThis.origin'),'null');
    await frame.executeJavaScript("location.href='about:blank#test';true");
    await wait(100);
    assert.equal(frame.url,'about:srcdoc');
  }
  // Test local persistence across window closure without touching a real profile.
  await wc.executeJavaScript('localStorage.setItem("arcade-check","1")');
  win.destroy();
  const again=await arcade.openArcade({show:false});
  assert.equal(await again.webContents.executeJavaScript('localStorage.getItem("arcade-check")'),'1');
  again.destroy();
  console.log('Pip Arcade window checks passed.');
  app.exit(0);
}).catch(err=>{console.error(err);app.exit(1)});
app.on('window-all-closed',()=>{});
