'use strict';
// Local, read-only pre-push check. Report paths and categories, never matches.
// Scope: the index and the branch being prepared for a normal HEAD push.
const {execFileSync}=require('node:child_process');
const path=require('node:path');
const {createHash}=require('node:crypto');
const reviewed=require('../test/privacy-fixtures.json');
const privateFile=/(?:^|\/)(?:\.env(?:\..*)?|\.npmrc|\.netrc|\.git-credentials|\.ssh|\.aws|id_ed25519|id_rsa|secret-vault\.json|secrets\.json|pip-state\.json|defender-journal\.json|private-profile\..*|aster-profiles\.json|Cookies|Local State|fieldwork-[^/]+\.json|mcp-servers\.json|Local Storage|Session Storage|user-data|[^/]+\.(?:log|pem|key|p12|pfx|lnk|db|sqlite[0-9]*|aster|gguf|safetensors|zip|dmg|exe|bundle))(?:\/|$)/i;
const rules=[
 ['private key',/-----BEGIN (?:OPENSSH |ENCRYPTED |EC |RSA |DSA |PGP )?PRIVATE KEY(?: BLOCK)?-----/],
 ['credential',/\b(?:github_pat_[a-z0-9_]{20,}|gh[pours]_[a-z0-9]{24,}|sk-(?:proj-|ant-|svcacct-)?[a-z0-9_-]{24,}|(?:sk|rk)_live_[a-z0-9]{14,}|(?:AKIA|ASIA)[A-Z0-9]{16}|AIza[0-9a-z_-]{32,}|xox[bapor]-[a-z0-9-]{16,}|hf_[a-z0-9]{23,}|npm_[a-z0-9]{28,}|glpat-[a-z0-9_-]{16,}|eyJ[a-z0-9_-]{10,}\.[a-z0-9_-]{10,}\.[a-z0-9_-]{10,})/i],
 ['embedded password',/\b(?:https?|postgres(?:ql)?|mongodb(?:\+srv)?|mysql|redis):\/\/[^\s"':/@]+:[^\s"'/@]{3,}@/i],
 ['authorization',/\bBearer\s+[a-z0-9.+=_/-]{24,}/i]
];
// The redaction tests contain deliberate dummy passwords and token shapes.
// Bind each reviewed set to its path and all matches, including duplicates.
// A new match in a test file is still a blocking finding.
function scan(file,body){
 const matches=[];
 for(const [label,pattern] of rules){
  for(const m of body.matchAll(new RegExp(pattern.source,pattern.flags+'g'))){
   matches.push([label,m[0]]);
  }
 }
 if(!matches.length)return {flags:[],count:0};
 const hash=createHash('sha256').update(JSON.stringify([file,matches])).digest('hex');
 if(file.startsWith('test/')&&Object.hasOwn(reviewed,file)&&reviewed[file]===hash)
  return {flags:[],count:matches.length};
 return {flags:[...new Set(matches.map(row=>row[0]))],count:0,hash};
}
function inspect(root){
 const git=(args,input)=>execFileSync('git',args,{cwd:root,input,windowsHide:true,maxBuffer:192*1024*1024,stdio:['pipe','pipe','pipe']});
 const items=new Map(),findings=new Set();
 function add(id,file){
  if(!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(id))throw Error('Invalid object');
  if(file&&privateFile.test(file))findings.add('private file or build output - '+JSON.stringify(file));
  if(!items.has(id))items.set(id,file||id.slice(0,10));
 }
 for(const line of git(['ls-files','--stage','-z']).toString().split('\0').filter(Boolean)){
  const tab=line.indexOf('\t');
  add(line.slice(0,tab).split(' ')[1],line.slice(tab+1));
 }
 for(const row of git(['rev-list','--objects','HEAD']).toString().trim().split('\n')){
  const [id,...parts]=row.split(' ');
  add(id,parts.join(' '));
 }
 const raw=git(['cat-file','--batch'],[...items.keys()].join('\n')+'\n');
 let offset=0,scanned=0,fixtures=0;
 for(const [id,file] of items){
  const end=raw.indexOf(10,offset);
  const [oid,type,size]=raw.toString('ascii',offset,end).split(' ');
  if(end<offset||id!==oid||!/^\d+$/.test(size))throw Error('Invalid batch');
  offset=end+1+Number(size);
  if(raw[offset++]!==10)throw Error('Truncated object');
  if(type==='tree')continue;
  const body=raw.toString('latin1',end+1,offset-1);
  const result=scan(file,body);
  fixtures+=result.count;
  for(const name of result.flags)findings.add(name+' - '+JSON.stringify(file));
  scanned++;
 }
 return {scanned,fixtures,findings:[...findings]};
}
if(require.main===module){
 try{
  const result=inspect(path.resolve(__dirname,'..'));
  for(const issue of result.findings)console.error(issue);
  console.log('Index and HEAD history checked. Objects:',result.scanned,'Reviewed test examples:',result.fixtures,'Flags:',result.findings.length);
  if(result.findings.length)process.exitCode=1;
 }catch{
  console.error('Review incomplete. Use a Git checkout with a commit and resolve missing or oversized objects before pushing.');
  process.exitCode=2;
 }
}
module.exports={inspect,scan};
