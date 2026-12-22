'use strict';
const crypto=require('node:crypto');
const fs=require('node:fs/promises');
const path=require('node:path');
const {trials}=require('./strategy-lab');
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const data=payload=>Buffer.from(require('./unit-partridge').canonicalStringify(payload),'utf8');
async function signingKey(folder){
  const file=path.join(folder,'cartridge-ed25519.pem');
  try{return crypto.createPrivateKey(await fs.readFile(file));}
  catch(e){if(e.code!=='ENOENT')throw e;}
  const {privateKey}=crypto.generateKeyPairSync('ed25519');
  try{await fs.writeFile(file,privateKey.export({format:'pem',type:'pkcs8'}),{flag:'wx',mode:0o600});return privateKey;}
  catch(e){if(e.code!=='EEXIST')throw e;return crypto.createPrivateKey(await fs.readFile(file));}
}
function evidence(groups){
  const best=new Map();
  for(const g of groups){
    if(g.state!=='promoted'||!g.ready||!Object.hasOwn(trials,g.family))continue;
    const entry={family:g.family,variant:g.variant===1?1:0,n:g.base.n,base:g.base.passes,alternative:g.alt.passes};
    if(!best.has(g.family)||best.get(g.family).n<entry.n)best.set(g.family,entry);
  }
  return [...best.values()].sort((a,b)=>a.family.localeCompare(b.family));
}
function seal(exported,groups,privateKey){
  if(privateKey.asymmetricKeyType!=='ed25519')throw Error('Invalid local signing key.');
  const {integrity,...payload}=JSON.parse(exported.json);
  const publicKey=crypto.createPublicKey(privateKey).export({format:'der',type:'spki'}).toString('hex');
  payload.relay={version:1,publicKey,strategies:evidence(groups)};
  const id=sha(data(payload));
  const signature=crypto.sign(null,Buffer.from(id,'hex'),privateKey).toString('hex');
  const signed={...payload,seal:{id,signature}};
  const bundle={...signed,integrity:{algorithm:'sha256',sha256:sha(data(signed))}};
  const verified=require('./unit-partridge').verifyPartridge(bundle);
  if(!verified.ok)throw Error('Privacy or safety check refused the export. '+verified.errors[0]);
  return {...exported,bundle,json:JSON.stringify(bundle,null,2),summary:{...exported.summary,...verified.summary.seal}};
}
function inspectSeal(bundle){
  if(!Object.hasOwn(bundle,'relay')&&!Object.hasOwn(bundle,'seal'))return null;
  const {integrity,seal,...payload}=bundle;
  const {publicKey,strategies,version}=payload.relay||{};
  const valid=version===1&&typeof publicKey==='string'&&/^[a-f0-9]{88}$/.test(publicKey)&&
    typeof seal?.signature==='string'&&/^[a-f0-9]{128}$/.test(seal.signature)&&Array.isArray(strategies)&&
    strategies.length<=Object.keys(trials).length&&new Set(strategies.map(s=>s.family)).size===strategies.length&&
    strategies.every(s=>typeof s.family==='string'&&Object.hasOwn(trials,s.family)&&[0,1].includes(s.variant)&&
      Object.keys(s).length===5&&[s.n,s.base,s.alternative].every(Number.isSafeInteger)&&s.n>=8&&s.n<=84&&s.base>=0&&s.alternative>s.base&&s.alternative<=s.n);
  if(!valid)throw Error('Invalid cartridge passport or strategy evidence.');
  const key=crypto.createPublicKey({key:Buffer.from(publicKey,'hex'),format:'der',type:'spki'});
  const id=sha(data(payload));
  if(key.asymmetricKeyType!=='ed25519'||seal.id!==id||
    !crypto.verify(null,Buffer.from(id,'hex'),key,Buffer.from(seal.signature,'hex')))throw Error('Invalid Ed25519 signature.');
  return {id,signer:sha(publicKey).slice(0,24),strategies:strategies.length};
}
module.exports={signingKey,seal,inspectSeal,evidence};
