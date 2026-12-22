'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {randomUUID}=require('node:crypto');
const records=require('./private-record');
const {fencedRecord}=require('./credential-guard');

const SECRET_TOKEN_PATTERNS = [
  /\b(?:password|passwd|passphrase|pwd|one[-_ ]time[-_ ](?:code|password)|otp|api[ _-]?key|access[ _-]?token|client[ _-]?secret)["']?\s*(?:[:=]\s*|\s+is\s+)(?:"[^"\r\n]+"|'[^'\r\n]+'|[^\s"',}]+)/gi,
  /\b(?:authorization\s*:\s*basic\s+[a-z0-9+/=]{8,}|(?:AKIA|ASIA)[A-Z0-9]{16})\b/gi,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
  /-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----[\s\S]*?(?:-----END (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----|$)/g,
  /\bhttps?:\/\/[^\/\s:@]{1,120}:[^\/\s@]{1,240}@/gi,
  /\b(?:access_token|refresh_token|api_key|client_secret)\s*[:=]\s*["']?[A-Za-z0-9._~+\/=-]{14,}/gi,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
  /\bsk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{16,}\b/g,
  /\bxox[baprs]-[A-Za-z0-9-]{14,}\b/g,
  /\bAIza[0-9A-Za-z_-]{25,}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}\b/gi
];

const REDACTED = '[REDACTED_SECRET]';

function sanitizeHandle(raw) {
  const clean = String(raw || '').trim().toLowerCase().replace(/[^a-z0-9._-]/g, '');
  if (!clean || clean.length > 64) {
    throw new Error('Secret handle must be 1 to 64 safe characters.');
  }
  return clean;
}

function encodeForms(secret) {
  if (typeof secret !== 'string' || !secret) return [];
  const forms = new Set([secret,JSON.stringify(secret).slice(1,-1)]);
  const encoded=encodeURIComponent(secret.toWellFormed());
  forms.add(encoded.replace(/%[A-F0-9]{2}/g,v=>v.toLowerCase()));
  forms.add(encoded.replace(/%20/g,'+'));
  forms.add(Buffer.from(secret).toString('base64url'));
  forms.add(Buffer.from(secret).toString('hex'));
  try {
    const urlEncoded = encodeURIComponent(secret);
    if (urlEncoded) forms.add(urlEncoded);
  } catch {}
  try {
    const b64 = Buffer.from(secret, 'utf8').toString('base64');
    if (b64 && b64.length >= 8) {
      forms.add(b64);
      const unpadded = b64.replace(/=+$/, '');
      if (unpadded.length >= 8) forms.add(unpadded);
    }
  } catch {}
  return [...forms];
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Random handles only. Neither the user's label nor the type goes on disk in
// the clear. A separate authenticated record type cannot be used as MCP auth.
const personal=key=>typeof key==='string'&&/^private_[a-f0-9]{32}$/.test(key);
const recordType=key=>(personal(key)?'personal/':'mcp/')+key;
function privateValue({kind,label,value}={}){
  if(typeof label!=='string'||!label.trim()||label.length>40||/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(label)||
    typeof value!=='string'||value.length>1024||/[\x00-\x1f\x7f]/.test(value))throw Error('Invalid private entry.');
  if(kind==='password'){
    if(value.trim().length<4)throw Error('Invalid private entry.');
  }else{
    const digits=value.replace(/[ -]/g,'');
    if(!/^\d+$/.test(digits)||!(kind==='ssn'&&digits.length===9||kind==='card'&&digits.length>=12&&digits.length<=19))
      throw Error('Invalid private entry.');
  }
  return {scope:'personal',kind,label:label.trim(),value};
}
function scanForms({value,kind}){
  const forms=encodeForms(value);
  const longestFirst=(a,b)=>b.length-a.length;
  if(kind==='ssn'||kind==='card'){
    const digits=value.replace(/[ -]/g,'');
    if(digits!==value)forms.push(...encodeForms(digits));
    forms.sort(longestFirst);
    forms.push(new RegExp(digits.split('').join('[ .\\t\\u00A0\\u202F-]*'),'g'));
  }else if(kind==='password'){
    // A short word must still be held when pasted, but not as a fragment
    // of unrelated prose or a longer identifier. Keep service checks intact.
    if(value!==value.trim())forms.push(...encodeForms(value.trim()));
    return forms.sort(longestFirst).map(form=>form.length<9&&/^[\p{L}\p{N}]+$/u.test(form)?
      new RegExp('(?<![\\p{L}\\p{N}_])'+escapeRegExp(form)+'(?![\\p{L}\\p{N}_])','gu'):form);
  }
  return forms;
}
const matches=(text,forms)=>forms.some(x=>typeof x==='string'?text.includes(x):x.test(text));

class SecretVault {
  constructor({ filePath = null, safeStorage = null, platform=process.platform } = {}) {
    this.platform=platform;
    this.filePath = filePath ? path.resolve(String(filePath)) : null;
    this.safeStorage = safeStorage || null;
    this._records = new Map(); // handle -> { ciphertext: base64, updatedAt: iso }
    this.locked=false;
    this._load();
  }

  isEncryptionAvailable(){return !this.locked&&records.available(this.safeStorage,this.platform);}

  _load() {
    if (!this.filePath) return;
    try {
      if (!fs.existsSync(this.filePath)) return;
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      if (!raw || typeof raw !== 'object' || raw.version !== 2 || !raw.entries || typeof raw.entries !== 'object'||Array.isArray(raw.entries)) {
        throw Error('Invalid vault');
      }
      for (const [handle, entry] of Object.entries(raw.entries)) {
        if (!entry || typeof entry.ciphertext !== 'string' || !entry.ciphertext.trim()) throw Error('Invalid entry');
        try {
          const cleanHandle = sanitizeHandle(handle);
          if(cleanHandle!==handle||this._records.has(cleanHandle))throw Error('Invalid key');
          this._records.set(cleanHandle, {
            ciphertext: entry.ciphertext,
            updatedAt: typeof entry.updatedAt === 'string' ? entry.updatedAt : new Date().toISOString()
          });
        } catch {throw Error('Invalid vault entry');}
      }
    } catch {
      this.locked=true;this._records.clear();
    }
  }

  _persist() {
    if (!this.filePath) return;
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true });
    const entries = Object.create(null);
    for (const [handle, rec] of this._records.entries()) {
      entries[handle] = { ciphertext: rec.ciphertext, updatedAt: rec.updatedAt };
    }
    records.atomic(this.filePath,{version:2,encryption:'AES-256-GCM+safeStorage',entries});
  }

  setSecret(handle, plaintext, scope='') {
    const cleanHandle = sanitizeHandle(handle);
    if(personal(cleanHandle))throw Error('Reserved handle.');
    if (typeof plaintext !== 'string' || !plaintext.trim()) {
      throw new Error('Secret value cannot be empty.');
    }
    if (plaintext.length > 8192) {
      throw new Error('Secret value exceeds maximum allowed length.');
    }
    if (!this.isEncryptionAvailable()) {
      throw new Error('OS credential encryption (Electron safeStorage) is unavailable. Refusing to store secrets in plaintext.');
    }
    if(plaintext.trim().length<8)throw Error('A service credential must contain at least 8 characters.');
    return this._commit(cleanHandle,{scope,value:plaintext.trim()});
  }

  _commit(cleanHandle,data) {
    const record=records.seal(this.safeStorage,recordType(cleanHandle),data);
    const ciphertext=Buffer.from(JSON.stringify(record)).toString('base64');
    const proof=this._open(cleanHandle,{ciphertext});
    if(proof.scope!==data.scope||proof.value!==data.value||proof.label!==data.label||proof.kind!==data.kind)
      throw Error('Cannot confirm encrypted write.');
    const updatedAt = new Date().toISOString();
    const prior=this._records.get(cleanHandle);
    this._records.set(cleanHandle, { ciphertext, updatedAt });
    try{this._persist();}catch{if(prior)this._records.set(cleanHandle,prior);else this._records.delete(cleanHandle);throw Error('Could not commit encrypted credential.');}
    // Write-only contract: never return plaintext back to caller/UI.
    return { handle: cleanHandle, configured: true, updatedAt };
  }

  hasSecret(handle) {
    try {
      const key=sanitizeHandle(handle);
      return !personal(key)&&this._records.has(key);
    } catch {
      return false;
    }
  }

  deleteSecret(handle) {
    const cleanHandle = sanitizeHandle(handle);
    if(personal(cleanHandle))throw Error('Reserved handle.');
    return this._remove(cleanHandle);
  }

  _remove(cleanHandle) {
    if(this.locked)throw Error('Vault locked. Original file preserved.');
    const prior=this._records.get(cleanHandle);
    const existed = this._records.delete(cleanHandle);
    if(existed)try{this._persist();}catch{this._records.set(cleanHandle,prior);throw Error('Could not clear encrypted credential.');}
    return existed;
  }

  listHandles() {
    return [...this._records].filter(([key])=>!personal(key)).map(([handle,rec])=>({
      handle,
      configured: true,
      updatedAt: rec.updatedAt
    }));
  }

  // Host only. Only the isolated private-entry modal can request these
  // operations. No chat renderer, service or tool gets a value or a label.
  listPrivateEntries(){
    if(!this.filePath||!this.isEncryptionAvailable())throw Error('Private storage unavailable.');
    const entries=[];
    for(const [id,rec] of this._records)if(personal(id)){
      const {kind,label}=this._open(id,rec);
      entries.push({id,kind,label});
    }
    return entries;
  }
  savePrivateEntry(data){
    const item=privateValue(data);
    if(this.listPrivateEntries().some(e=>e.kind===item.kind&&e.label.toLowerCase()===item.label.toLowerCase())||
      matches(item.label,scanForms(item))||this.inspect(item.label,true))throw Error('Choose another label.');
    this._commit('private_'+randomUUID().replaceAll('-',''),item);
  }
  _privateEntry(id){
    if(!personal(id)||!this._records.has(id))throw Error('Unknown private entry.');
    return this._open(id,this._records.get(id));
  }
  forgetPrivateEntry(id){
    this._privateEntry(id);
    return this._remove(id);
  }

  /**
   * Internal host-only credential injection helper.
   * Never expose this over IPC or to any LLM tool.
   */
  _open(key,rec){
    if(!this.isEncryptionAvailable())throw Error('Protected storage unavailable. Request stopped.');
    try{
      const bytes=Buffer.from(rec.ciphertext,'base64');
      if(bytes.toString('base64')!==rec.ciphertext)throw Error();
      const data=records.unseal(this.safeStorage,recordType(key),JSON.parse(bytes.toString('utf8')));
      if(personal(key))return privateValue(data);
      const {scope,value}=data;
      if(typeof scope!=='string'||typeof value!=='string'||value.length<8)throw Error();
      return {scope,value};
    }catch{throw Error('Cannot verify encrypted credential. Request stopped.');}
  }
  async withSecret(handle, fn, expectedScope=''){
    const key=sanitizeHandle(handle), rec=this._records.get(key);
    if(!rec||personal(key))throw Error('No encrypted secret stored for this service.');
    const {scope,value}=this._open(key,rec);
    if(scope!==expectedScope)throw Error('Credential destination changed. Clear and re-enter the token after verifying the service.');
    return await fn(value);
  }
  // No persistent plaintext index. Decrypt only one record at a time per scan.
  _scan(fn){
    if(this.locked)throw Error('Vault unreadable. Original file preserved. Request stopped.');
    for(const [key,rec] of this._records){
      if(fn(scanForms(this._open(key,rec))))return true;
    }
    return false;
  }
  containsVaultSecret(text){
    return this._scan(forms=>typeof text==='string'&&matches(text,forms));
  }
  inspect(value,patterns=false){
    if(this.locked)throw Error('Vault is locked.');
    if(!patterns&&!this._records.size)return false;
    // Decode JSON strings before inspection. Field names and values both count.
    const wire=typeof value==='string'?value:JSON.stringify(value);
    if(!wire)return false;
    let parsed=fencedRecord(value)?.value||value;
    if(typeof value==='string'&&/^\s*[\[{" ]/.test(value)){try{parsed=JSON.parse(value);}catch{}}
    const stack=[parsed],parts=[wire];let count=0;
    while(stack.length){
      if(++count>250000)throw Error('Too many fields for credential check.');
      const v=stack.pop();
      if(typeof v==='string'){
        if(v!==wire){
          parts.push(v);
          // The serialized request can itself contain a fenced reply.
          const record=fencedRecord(v);
          if(record)stack.push(record.value);
        }
      }
      else if(v&&typeof v==='object'){
        for(const k of Object.keys(v)){parts.push(k);stack.push(v[k]);}
      }
    }
    const hay=parts.join('\n');
    return this.containsVaultSecret(hay)||(patterns&&SECRET_TOKEN_PATTERNS.some(re=>{
      re.lastIndex=0;const hit=re.test(hay);re.lastIndex=0;return hit;
    }));
  }
  scrubText(text){
    if(typeof text!=='string'||!text)return String(text||'');
    try{if(this.contextGuard?.checkTree(text).blocked)return REDACTED;}catch{return REDACTED;}
    return this.maskKnown(text);
  }
  // First stage only. A context and whole-value check is still required.
  maskKnown(text){
    let out=text;
    try{this._scan(forms=>{for(const form of forms)out=out.replaceAll(form,REDACTED);});}
    catch{return REDACTED;}
    for(const re of SECRET_TOKEN_PATTERNS)out=out.replace(re,REDACTED);
    return out;
  }
  scrubValue(value,depth=0){
    if(depth>18)return REDACTED;
    if(typeof value==='string')return this.scrubText(value);
    if(Array.isArray(value))return value.map(v=>this.scrubValue(v,depth+1));
    if(value&&typeof value==='object'){
      return Object.fromEntries(Object.entries(value).map(([k,v])=>[this.scrubText(k),this.scrubValue(v,depth+1)]));
    }
    return value;
  }
}

module.exports = {
  SecretVault,
  REDACTED,
  sanitizeHandle,
  encodeForms
};
