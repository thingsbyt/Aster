'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {execFileSync}=require('node:child_process');
const {inspect,scan}=require('../scripts/check-upload.cjs');
const reviewed=require('./privacy-fixtures.json');
test('reviewed fixture matches are bound to their path and exact contents',()=>{
 for(const name of Object.keys(reviewed)){
  const input=fs.readFileSync(path.join(__dirname,'..',name),'latin1');
  assert.ok(scan(name,input).count>0,name);
  assert.ok(scan('example.js',input).flags.length>0);
  assert.ok(scan(name,input+input).flags.length>0);
 }
});
test('a staged export and a token deleted in a later commit are detected without echoing their content',t=>{
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'aster-git-'));
 t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
 const git=(...args)=>execFileSync('git',['-c','user.name=Aster Test','-c','user.email=test@localhost.invalid',
  '-c','commit.gpgsign=false','-c','core.hooksPath='+path.join(tmp,'empty'),...args],{cwd:tmp,stdio:'pipe'});
 git('init','-q');
 const token='ghp_'+'x'.repeat(36);
 fs.writeFileSync(path.join(tmp,'demo.txt'),token);
 git('add','demo.txt');git('commit','-qm','first');
 fs.writeFileSync(path.join(tmp,'demo.txt'),'clean');
 git('add','demo.txt');git('commit','-qm','second');
 fs.writeFileSync(path.join(tmp,'backup.aster'),'simulation');
 git('add','-f','backup.aster');
 const report=inspect(tmp);
 assert.equal(report.findings.length,2);
 assert.ok(report.findings.some(row=>row.includes('backup.aster')));
 assert.ok(report.findings.some(row=>row.includes('demo.txt')));
 assert.equal(JSON.stringify(report).includes(token),false);
});
