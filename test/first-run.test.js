'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawnSync}=require('node:child_process');
const {prepare}=require('../scripts/first-run.cjs');
const project=path.resolve(__dirname,'..');

function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),"Aster's first run & "));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:2}));
 const write=(name,body)=>{
  const file=path.join(root,name);
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,body);
 };
 const version='1.2.3';
 write('package.json',JSON.stringify({main:'main.js',dependencies:{example:'1.0.0'},devDependencies:{electron:version}}));
 write('package-lock.json',JSON.stringify({packages:{'node_modules/electron':{version},'node_modules/example':{version:'1.0.0'}}}));
 function packages(prefix=''){
  write(path.join(prefix,'node_modules/example/package.json'),JSON.stringify({version:'1.0.0'}));
  write(path.join(prefix,'node_modules/electron/package.json'),JSON.stringify({version}));
 }
 return {root,write,packages};
}
for(const [platform,binary] of [['win32','electron.exe'],['darwin','Electron.app/Contents/MacOS/Electron']]){
 test(platform+' installs pinned packages and the desktop runtime once, even for a checkout with spaces',t=>{
  const {root,write,packages}=fixture(t);
  const calls=[];
  const options={platform,execute:(cmd,args,cwd)=>{
   calls.push(cmd);
   const prefix=path.relative(root,cwd);
   if(cmd===process.execPath){
    assert.equal(args[0],path.join(cwd,'node_modules/electron/install.js'));
    write(path.join(prefix,'node_modules/electron/dist',binary),'installed');
    write(path.join(prefix,'node_modules/electron/dist/version'),'1.2.3');
   }else{
    assert.equal(cmd,platform==='win32'?'cmd.exe':'npm');
    assert.deepEqual(args.slice(-6),['ci','--include=dev','--include=optional','--ignore-scripts','--no-audit','--no-fund']);
    assert.notEqual(cwd,root);
    assert.deepEqual(fs.readFileSync(path.join(cwd,'package-lock.json')),fs.readFileSync(path.join(root,'package-lock.json')));
    packages(prefix);
   }
  }};
  prepare(root,options);prepare(root,options);
  assert.equal(calls.length,2);
  fs.unlinkSync(path.join(root,'node_modules/electron/dist',binary));
  prepare(root,options);
  assert.equal(calls.length,4);
  assert.equal(calls[3],process.execPath);
 });
}
test('an old Node, interrupted setup or missing runtime cannot erase existing files',t=>{
 const {root,write,packages}=fixture(t);
 const target='node_modules/example/notes';
 write(target,'keep');
 const options={platform:'win32',execute:()=>{throw Error('offline');}};
 assert.throws(()=>prepare(root,{...options,node:'20.0.0'}),/Node.js 24/);
 assert.throws(()=>prepare(root,options),/offline/);
 assert.equal(fs.readFileSync(path.join(root,target),'utf8'),'keep');
 assert.deepEqual(fs.readdirSync(path.join(root,'.tmp')),[]);
 packages();
 assert.throws(()=>prepare(root,{...options,execute:()=>{}}),/did not produce/);
 assert.equal(fs.readFileSync(path.join(root,target),'utf8'),'keep');
});
test('replacement of incomplete dependencies retains the original directory for recovery',t=>{
 const {root,write,packages}=fixture(t);
 write('node_modules/incomplete/notes','keep');
 prepare(root,{platform:'win32',execute:(cmd,args,cwd)=>{
  const prefix=path.relative(root,cwd);
  if(cmd===process.execPath){
   write(path.join(prefix,'node_modules/electron/dist/electron.exe'),'mock');
   write(path.join(prefix,'node_modules/electron/dist/version'),'1.2.3');
  }
  else packages(prefix);
 }});
 const [stage]=fs.readdirSync(path.join(root,'.tmp'));
 assert.equal(fs.readFileSync(path.join(root,'.tmp',stage,'previous/incomplete/notes'),'utf8'),'keep');
 assert.ok(fs.existsSync(path.join(root,'node_modules/electron/dist/electron.exe')));
});
test('a fresh npm ci needs only the matching Electron download',t=>{
 const {root,write,packages}=fixture(t);
 packages();
 let calls=0;
 const options={platform:'win32',execute:(cmd,args,cwd)=>{
  assert.equal(cwd,root);assert.equal(cmd,process.execPath);calls++;
  write('node_modules/electron/dist/electron.exe','new');
  write('node_modules/electron/dist/version','v1.2.3');
 }};
 prepare(root,options);prepare(root,options);
 assert.equal(calls,1);
});
for(const stale of ['electron package','electron runtime','direct dependency','transitive lock','native CPU']){
 test('restage a stale '+stale+' and preserve working files on failure',t=>{
  const {root,write,packages}=fixture(t);
  const dist='node_modules/electron/dist',binary=dist+'/Electron.app/Contents/MacOS/Electron';
  const lock=JSON.parse(fs.readFileSync(path.join(root,'package-lock.json'),'utf8'));
  const arm='node_modules/mock-native-arm64',intel='node_modules/mock-native-x64';
  lock.packages[arm]={version:'1.1.1',os:['darwin'],cpu:['arm64']};
  lock.packages[intel]={version:'1.1.1',os:['darwin'],cpu:['x64']};
  lock.packages['node_modules/util']={version:'1.0.0'};
  write('package-lock.json',JSON.stringify(lock));
  packages();
  write(binary,'previous');
  write(dist+'/version',stale==='electron runtime'?'0.1.2':'1.2.3');
  write((stale==='native CPU'?intel:arm)+'/package.json','{"version":"1.1.1"}');
  if(stale==='electron package')write('node_modules/electron/package.json','{"version":"0.1.2"}');
  if(stale==='direct dependency')write('node_modules/example/package.json','{"version":"0.0.1"}');
  if(stale==='transitive lock'){
   const old=structuredClone(lock);old.packages['node_modules/util'].version='0.9.0';
   write('node_modules/.package-lock.json',JSON.stringify(old));
  }
  let offline=true,calls=0;
  const options={platform:'darwin',arch:'arm64',execute:(cmd,args,cwd)=>{
   assert.notEqual(cwd,root);
   assert.equal(fs.readFileSync(path.join(root,binary),'utf8'),'previous');
   const prefix=path.relative(root,cwd);
   calls++;
   if(cmd==='npm'){
    packages(prefix);
    write(path.join(prefix,arm,'package.json'),'{"version":"1.1.1"}');
    write(path.join(prefix,'node_modules/.package-lock.json'),JSON.stringify(lock));
   }else{
    assert.equal(cmd,process.execPath);
    write(path.join(prefix,binary),'updated');
    if(offline)throw Error('interrupted download');
    write(path.join(prefix,dist,'version'),'1.2.3');
   }
  }};
  assert.throws(()=>prepare(root,options),/interrupted download/);
  assert.equal(fs.readFileSync(path.join(root,binary),'utf8'),'previous');
  offline=false;
  prepare(root,options);prepare(root,options);
  assert.equal(calls,4);
  assert.equal(fs.readFileSync(path.join(root,binary),'utf8'),'updated');
  const [stage]=fs.readdirSync(path.join(root,'.tmp'));
  assert.equal(fs.readFileSync(path.join(root,'.tmp',stage,'previous',binary.slice('node_modules/'.length)),'utf8'),'previous');
 });
}
test('source launchers preserve normal and isolated Practice choices',t=>{
 const {root,write,packages}=fixture(t);
 const windows=process.platform==='win32';
 for(const name of ['Aster','Practice']){
  for(const suffix of ['bat','command']){
   const file='Start_'+name+'.'+suffix;
   const contents=fs.readFileSync(path.join(project,file),'utf8');
   assert.doesNotMatch(contents,/no-sandbox|xattr|Gatekeeper|ExecutionPolicy|bypass/i);
   if(suffix==='command')assert.ok(contents.startsWith('#!/bin/sh\n')&&!contents.includes('\r'));
   write(file,contents);fs.chmodSync(path.join(root,file),0o755);
  }
 }
 packages();
 fs.mkdirSync(path.join(root,'scripts'));
 fs.copyFileSync(path.join(project,'scripts/first-run.cjs'),path.join(root,'scripts/first-run.cjs'));
 const runtime=windows?'node_modules/electron/dist/electron.exe':'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron';
 write('main.js',"console.log('LAUNCH='+JSON.stringify(process.argv.slice(2)));");
 write('node_modules/electron/dist/version','1.2.3');
 write(runtime,'#!/bin/sh\nexec node "$@"\n');
 if(windows)fs.copyFileSync(process.execPath,path.join(root,runtime));
 else fs.chmodSync(path.join(root,runtime),0o755);
 for(const name of ['Aster','Practice']){
  const file='Start_'+name+(windows?'.bat':'.command');
  const result=spawnSync(windows?'cmd.exe':'/bin/sh',windows?['/d','/c',file]:[file],{
   cwd:root,encoding:'utf8',timeout:10000,env:{...process.env,npm_config_offline:'true'}
  });
  assert.equal(result.status,0,result.stdout+result.stderr);
  assert.ok(result.stdout.includes('LAUNCH='+JSON.stringify(name==='Practice'?['--practice']:[])),result.stdout);
 }
});
