'use strict';
function host(url){
  try{const u=new URL(url);return ['http:','https:','ws:','wss:'].includes(u.protocol)?u.hostname:'';}catch{return '';}
}
class PrivacyLedger{
  constructor(limit=512){this.limit=limit;this.groups=new Map();this.total=0;this.overflow=0;}
  record(details,reason){
    const destination=host(details.url);
    if(!destination)return;
    let page='';
    try{page=host(details.webContents?.getURL?.());}catch{}
    page=page||host(details.initiatorOrigin)||host(details.referrer)||'Unknown site';
    const path=new URL(details.url).pathname;
    const hint=/(?:^|[\/_.-])(?:cookie[-_]?sync|user[-_]?(?:sync|match)|setuid)(?:[\/_.-]|$)/i.test(path);
    const category=hint?'Possible identifier matching':reason==='Pixel or beacon'?'Likely tracking signal':reason==='Tracker rule'?'Known tracker domain':'Site access policy';
    const key=JSON.stringify([page,destination,reason,category]);
    this.total++;
    let row=this.groups.get(key);
    if(!row){
      if(this.groups.size>=this.limit){this.overflow++;return;}
      row={page,destination,reason,category,count:0,scripts:0};this.groups.set(key,row);
    }
    row.count++;
    if(details.resourceType==='script')row.scripts++;
  }
  snapshot(){return {total:this.total,overflow:this.overflow,rows:Array.from(this.groups.values(),r=>({...r})).sort((a,b)=>b.count-a.count)};}
}
module.exports={PrivacyLedger};
