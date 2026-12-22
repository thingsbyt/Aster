'use strict';
// Offline replay dependencies: playwright, jpeg-js and a local Chromium executable.
const {chromium}=require('playwright'),assert=require('node:assert/strict');
const {verifyHtml}=require('../team-preview');
(async()=>{
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME||process.env.CHROMIUM_BINARY,
    args:['--enable-unsafe-swiftshader','--use-angle=swiftshader']});
  try{
    let runs=0;
    const check=async(html,ok,extra={})=>{
      const result=await verifyHtml(html,{browser,...extra});runs++;
      assert.equal(result.ok,ok,result.summary);
      if(result.ok){
        assert.ok(result.images.length>=1&&result.images.length<=2);
        for(const data of result.images)assert.match(data,/^data:image\/jpeg;base64,\/9j/);
      }
      assert.equal(browser.contexts().length,0);
      return result;
    };
    const doc=await check('<div>Standalone content</div><script>if(origin!=="null"||typeof require!=="undefined"||typeof process!=="undefined")throw Error("unsafe")</script>',true);
    assert.equal(doc.diagnostics.textChars,18);assert.equal(doc.images.length,1);
    assert.match((await check('<canvas width="300" height="200"></canvas>',false)).summary,/No visible/);
    assert.match((await check('<p>Visible</p><script>bogusSymbol()</script>',false)).summary,/ReferenceError/);
    const e=await check('<p>Visible</p><script>console.error("untrusted output text")</script>',false);
    assert.doesNotMatch(JSON.stringify(e),/untrusted output text/);
    const blocked=await check('<p>Visible</p><img src="https://unreachable.invalid/a.png"><script>fetch("http://127.0.0.1:8081/cannot").catch(()=>{})</script>',false);
    assert.match(blocked.summary,/Blocked|did not load/);
    assert.doesNotMatch(JSON.stringify(blocked),/unreachable|127\.0\.0\.1/);
    const dynamic=await check('<style>@keyframes move{from{left:0}to{left:85vw}}div{background:teal;width:150px;height:120px;position:absolute;animation:move 1.5s linear infinite}</style><div></div>',true,{expectMotion:true});
    assert.ok(dynamic.diagnostics.changedPercent>.02);
    assert.equal(dynamic.images.length,2);
    assert.match((await check('<p>still</p>',false,{expectMotion:true})).summary,/Expected motion/);
    const model=await check('<script src="/_vendor/three.min.js"></script><body><script>'+
      'const T=THREE,r=new T.WebGLRenderer({antialias:true});r.setSize(620,500);document.body.appendChild(r.domElement);'+
      'const s=new T.Scene(),c=new T.PerspectiveCamera(35,1.24,.1,35);c.position.z=6;'+
      's.add(new T.Mesh(new T.TorusGeometry(1,.2,16,64),new T.MeshNormalMaterial()));r.render(s,c)'+
      '</script>',true,{timeoutMs:30000});
    assert.ok(model.diagnostics.canvases===1&&model.diagnostics.edges>100);
    const controller=new AbortController();
    const pending=verifyHtml('<p>interrupt</p>',{browser,signal:controller.signal});
    setTimeout(()=>controller.abort(),160);
    await assert.rejects(pending,{name:'AbortError'});
    for(let i=0;browser.contexts().length&&i<50;i++)await new Promise(r=>setTimeout(r,40));
    assert.equal(browser.contexts().length,0);
    console.log(runs,'isolated Chromium document checks plus cancellation passed. No open contexts.');
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
