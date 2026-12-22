'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const pkg=require('../package.json'),lock=require('../package-lock.json');
const {sources,selected,dependencies,runtimeAsset}=require('../scripts/stage-windows.cjs');
const root=path.join(__dirname,'..');
test('source checkout, runtime and handbook identify one release',()=>{
 assert.equal(pkg.version,require('../aster-handbook').version);
 assert.equal(pkg.version,lock.version);
 assert.equal(lock.packages[''].version,pkg.version);
 for(const key of ['dependencies','devDependencies','engines','license'])assert.deepEqual(pkg[key],lock.packages[''][key]);
 assert.equal(pkg.devDependencies.electron,lock.packages['node_modules/electron'].version);
 assert.ok(pkg.private);
});
test('both distributions include helpers, local pages, course data, and licenses',()=>{
 const files=new Set(sources());
 for(const n of ['index.html','desktop-platform.js','main.js','preload.js','transfer.html','transfer-preload.js',
  'transfer-window.js','scripts/local-encoder.py','scripts/arc-training.json','scripts/ARC-LICENSE.txt',
  'LICENSE','THIRD_PARTY.md','assets/MediaPipe-LICENSE.txt','scripts/ARC-NOTICE.md',
  'LICENSE-DeskDive.txt','vendor/THREE-LICENSE.txt','arena-practice.json','vendor/three.min.js','pip-field-worker.js',
  pkg.build.win.icon,pkg.build.mac.icon])assert.ok(files.has(n),n);
 assert.equal(new Set([...files].map(f=>f.toLowerCase())).size,files.size);
 for(const name of files){
  if(!name.endsWith('.js'))continue;
  const text=fs.readFileSync(path.join(root,name),'utf8');
  for(const m of text.matchAll(/\brequire(?:\.resolve)?\(['"](\.\/[\w./-]+)['"]\)/g)){
   const dependency=m[1].slice(2);
   if(fs.existsSync(path.join(root,dependency+'.js')))assert.ok(files.has(dependency+'.js'),name+' needs '+dependency);
   if(fs.existsSync(path.join(root,dependency+'.json')))assert.ok(files.has(dependency+'.json'),name+' needs '+dependency);
  }
 }
 for(const n of ['credentials.aster','fieldwork-chats.json','secrets.json','pip-state.json','test/example.js','drafts/example.html','Start_Aster.bat','debug.log','.env','.git/config'])assert.equal(selected(n),false,n);
});
test('production dependencies include the native PDF backend for the target CPU only',()=>{
 for(const [platform,cpu] of [['win32','x64'],['darwin','arm64'],['darwin','x64']]){
  const deps=dependencies(platform,cpu).map(p=>p.name);
  assert.ok(!deps.includes('node_modules/electron'));
  for(const name of Object.keys(pkg.dependencies))assert.ok(deps.includes('node_modules/'+name));
  const native=deps.filter(n=>n.startsWith('node_modules/@napi-rs/canvas-'));
  assert.equal(native.length,1);
  assert.ok(native[0].includes(platform+'-'+cpu));
 }
});
const {target,checkEnvironment,nativeHeader,checkCanvas,digest}=require('../scripts/build-check.cjs');
test('native installer jobs build separate CPU packages, manual runs cannot release, version tags can only draft',()=>{
 const yaml=fs.readFileSync(path.join(root,'.github/workflows/desktop.yml'),'utf8');
 const [build,draft]=yaml.split('\n  draft:\n');
 assert.match(build,/^on:\n  workflow_dispatch:\n  push:\n    branches: \[main\]\n    tags: \['v\*'\]\n    paths:\n/m);
 const paths=build.split('    paths:\n')[1].split('\npermissions:')[0].split('\n');
 for(const file of ['.github/workflows/desktop.yml','package.json','package-lock.json','scripts/build-check.cjs','scripts/stage-windows.cjs'])
  assert.ok(paths.includes('      - '+file),file);
 assert.match(build,/^permissions:\n  contents: read\njobs:/m);
 assert.doesNotMatch(build,/contents: write|pull_request|write-all|gh release|GH_TOKEN/);
 assert.match(build,/windows-2025[\s\S]*profile.cjs save[\s\S]*macos-\d+\n\s+cpu: arm64[\s\S]*macos-\d+-intel\n\s+cpu: x64[\s\S]*profile.cjs load/);
 assert.equal((build.match(/npm ci --include=optional/g)||[]).length,2);
 assert.match(build,/prepare darwin-\$\{\{ matrix\.cpu \}\}/);
 const pack=pkg.scripts['pack:mac'];
 assert.match(pack,/electron-builder@[\d.]+ -- electron-builder --mac dmg --publish never$/);
 assert.doesNotMatch(pack,/--(?:arm64|x64)/);
 assert.match(pkg.scripts['dist:win'],/build-check\.cjs prepare win32-x64 .*electron-builder@[\d.]+ .*--publish never && node scripts\/build-check\.cjs verify$/);
 assert.match(pkg.scripts['dist:mac'],/build-check\.cjs prepare darwin && npm run pack:mac && node scripts\/build-check\.cjs verify$/);
 assert.match(build,/npm run pack:mac[\s\S]*run: node scripts\/build-check\.cjs verify[\s\S]*name: Aster-Mac-/);
 assert.match(draft,/if: github\.event_name == 'push' && startsWith\(github\.ref, 'refs\/tags\/v'\)/);
 assert.match(draft,/needs: \[windows, mac\]/);
 assert.match(draft,/contents: write/);
 assert.doesNotMatch(draft,/checkout@|npm |gh release (?:edit|upload)|--draft=false|--publish/);
 assert.match(draft,/gh release create "\$GITHUB_REF_NAME" --verify-tag --draft/);
 assert.match(draft,/cmp - SHA256SUMS\.txt/);
 assert.equal(pkg.build.nsis.oneClick,true);
 assert.equal(pkg.build.nsis.perMachine,false);
 assert.equal(pkg.build.mac.identity,'-');
 assert.ok(pkg.build.dmg.contents.some(item=>item.type==='link'&&item.path==='/Applications'));
 for(const [os,arch,filename] of [['win32','x64','Aster-Windows-x64.exe'],['darwin','arm64','Aster-Mac-arm64.dmg'],['darwin','x64','Aster-Mac-x64.dmg']]){
  const t=target(os,arch),config=os==='darwin'?pkg.build.dmg:pkg.build.nsis;
  assert.equal(t.name,filename);
  assert.equal(config.artifactName.replace('$'+'{arch}',arch),filename);
  assert.ok(draft.includes(filename));
  assert.throws(()=>checkEnvironment(t,os+'-wrong',{}),/Wrong build host/);
  checkEnvironment(t,os,{GITHUB_EVENT_NAME:'push',GITHUB_REF:'refs/heads/main'});
  assert.throws(()=>checkEnvironment(t,os,{GITHUB_EVENT_NAME:'push',GITHUB_REF:'refs/heads/other'}),/tag/);
  assert.throws(()=>checkEnvironment(t,os,{GITHUB_EVENT_NAME:'push',GITHUB_REF:'refs/tags/vother'}),/tag/);
  checkEnvironment(t,os,{GITHUB_EVENT_NAME:'push',GITHUB_REF:'refs/tags/v'+pkg.version});
  checkEnvironment(t,os,{GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REF:'refs/heads/main'});
 }
});
test('PE and Mach-O architecture checks reject truncated, malformed and wrong-CPU binaries',async()=>{
 const win=target('win32','x64'),apple=target('darwin','arm64'),intel=target('darwin','x64');
 const pe=Buffer.alloc(192),mac=Buffer.alloc(128);
 pe.write('MZ');pe.writeUInt32LE(128,60);pe.write('PE',128);pe.writeUInt16LE(0x8664,132);
 assert.ok(nativeHeader(pe,win));
 assert.ok(!nativeHeader(pe.subarray(0,130),win));
 pe.writeUInt32LE(0xffffffff,60);assert.ok(!nativeHeader(pe,win));
 mac.writeUInt32LE(0xfeedfacf);mac.writeUInt32LE(0x0100000c,4);
 assert.ok(nativeHeader(mac,apple));assert.ok(!nativeHeader(mac,intel));
 mac.writeUInt32LE(0x01000007,4);
 assert.ok(nativeHeader(mac,intel));assert.ok(!nativeHeader(mac,apple));
 assert.ok(!nativeHeader(mac,win));assert.ok(!nativeHeader(pe,apple));
 assert.throws(()=>target('win32','arm64'));assert.throws(()=>target('darwin','ia32'));
 assert.equal(await digest(__filename),require('node:crypto').createHash('sha256').update(fs.readFileSync(__filename)).digest('hex'));
});
if(['win32','darwin'].includes(process.platform)){
 test('installed PDF canvas is the actual locked backend for the current CPU',()=>{
  checkCanvas(root,target());
  const other=process.platform==='win32'?target('darwin','x64'):target('win32','x64');
  assert.throws(()=>checkCanvas(root,other),/Expected just/);
 });
}

test('Windows staging excludes diagnostic files, other executable files and the Electron demo',()=>{
 for(const n of ['debug.log','resources/default_app.asar','other.exe','locales/note.txt','secret.json'])assert.equal(runtimeAsset(n),false,n);
 for(const n of ['electron.exe','icudtl.dat','locales/en-US.pak','LICENSE','v8_context_snapshot.bin'])assert.equal(runtimeAsset(n),true,n);
});

test('the packaged launch check needs a real window receipt from an isolated profile',()=>{
 const {smoke}=require('../scripts/build-check.cjs');
 assert.throws(()=>smoke('Aster',()=>''),/receipt/);
 assert.throws(()=>smoke('Aster',()=>{throw Error('startup failed');}),/startup failed/);
 smoke('Aster',(file,args,options)=>{
  assert.equal(file,'Aster');
  assert.deepEqual(args,['--smoke']);
  assert.equal(options.env.ELECTRON_RUN_AS_NODE,undefined);
  assert.ok(options.timeout>0);
  return 'Fieldwork window loaded';
 });
});
