'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const {EventEmitter}=require('node:events');
const sandbox=require('../coding-sandbox');
const {formatSandboxFailure}=require('../sandbox-workspace');
function isolatedRunner(){
 const calls=[],timers=new Set();let now=0;
 function spawn(file,args,opts){
  const child=new EventEmitter();
  child.stdin=new EventEmitter();child.stdin.end=data=>{child.payload=data;};
  child.stdout=new EventEmitter();child.stderr=new EventEmitter();
  child.kill=()=>{child.killed=true;child.emit('close',null);};
  calls.push({file,args,opts,child});return child;
 }
 const context={module:{exports:{}},require:name=>name==='node:child_process'?{spawn}:name==='./desktop-platform'?require('../desktop-platform'):require(name),
  Buffer,process:{platform:'win32',env:{}},AbortController,
  setTimeout(fn,ms){const t={fn,at:now+ms};timers.add(t);return t;},clearTimeout(t){timers.delete(t);}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../coding-sandbox'),'utf8'),context);
 return {run:context.module.exports.runPython,calls,timers,advance(ms){now+=ms;for(const t of timers)if(t.at<=now)t.fn();}};
}
test('Both WSL launch paths set 4 GiB, 120 CPU seconds, 180 elapsed and preserve other limits',async()=>{
 for(const extended of [false,true]){
  const h=isolatedRunner(),done=h.run('print(1)',{extended}),{file,args,child}=h.calls[0];
  assert.match(file,/wsl\.exe$/);
  assert.deepEqual(Array.from(args.slice(0,7)),['-e','/usr/bin/timeout','--kill-after=2s','180s','/usr/bin/prlimit','--cpu=120','--as=4294967296']);
  for(const flag of ['--nproc=512','--nofile=64','--fsize=16777216','--unshare-all','--clearenv','--die-with-parent','67108864','--tmpfs','-I'])assert.ok(args.includes(flag),flag);
  assert.ok(args.at(-1).includes('seccomp_load'));
  h.advance(21000);assert.ok(!child.killed);
  h.advance(161000);assert.ok(!child.killed);
  child.stdout.emit('data',Buffer.from('1'));child.emit('close',0);
  assert.equal((await done).stdout,'1');assert.equal(h.timers.size,0);
 }
});
test('Watchdog and Stop both terminate work and clear the host timer',async()=>{
 const h=isolatedRunner(),ctrl=new AbortController();
 const first=h.run('print(1)',{signal:ctrl.signal});h.advance(45000);ctrl.abort();
 await assert.rejects(first,/stopped/i);assert.equal(h.calls[0].child.killed,true);assert.equal(h.timers.size,0);
 const second=h.run('print(2)');h.advance(189999);assert.ok(!h.calls[1].child.killed);
 h.advance(1);await assert.rejects(second,/sandbox timed out/i);assert.equal(h.calls[1].child.killed,true);assert.equal(h.timers.size,0);
});
test('The approval prompts, model and failure messages share resource limits',()=>{
 const source=fs.readFileSync(path.resolve(__dirname,'../main.js'),'utf8');
 assert.equal((source.match(/Per run - \$\{PYTHON_LIMIT_DESCRIPTION\}/g)||[]).length,2);
 for(const line of [sandbox.formatPythonCapabilities(null),sandbox.formatPythonCapabilities({probed:true,installed:['numpy']}),formatSandboxFailure(137,''),formatSandboxFailure(124,'')]){
   assert.match(line,/4 GiB address space, 120 seconds of CPU time, 180 seconds elapsed/);
 }
});
