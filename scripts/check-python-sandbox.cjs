'use strict';
// Standalone WSL smoke check. No model, network, user profile or host workspace.
const assert=require('node:assert/strict');
const {runPython,PYTHON_LIMITS}=require('../coding-sandbox');
const {runWorkspace}=require('../sandbox-workspace');
const probe=[
 'import resource,json',
 'print(json.dumps([resource.getrlimit(resource.RLIMIT_AS),resource.getrlimit(resource.RLIMIT_CPU)]))'
].join('\n');
const expected=[PYTHON_LIMITS.addressSpaceBytes,PYTHON_LIMITS.cpuSeconds].map(v=>[v,v]);
function verify(res){
 if(res.exitCode!==0)throw Error('WSL Python failed ('+res.exitCode+'). '+(res.stderr||res.stdout||'').replace(/\0/g,'').trim().slice(0,300));
 assert.deepEqual(JSON.parse(res.stdout),expected);
}
(async()=>{
 verify(await runPython(probe));
 console.log('Temporary Python limits verified. Checking a 22-second workspace run...');
 const started=Date.now();
 const result=await runWorkspace(probe+'\nimport time, pathlib\ntime.sleep(22)\npathlib.Path("result.txt").write_text("ok")',[]);
 verify(result);
 assert.ok(Date.now()-started>=21000);
 assert.equal(result.files[0]?.name,'result.txt');
 assert.equal(Buffer.from(result.files[0].data,'base64').toString(),'ok');
 console.log('Workspace limits and file round trip passed after the previous timeout.');
})().catch(e=>{console.error(e.message);process.exitCode=1;});
