'use strict';
// Renderer cannot supply a URL. No raw values, paths or tokens cross IPC.
// This is an on-demand user view, never an agent tool or a saved report.
const {classifyBlockedFrame}=require('./unit-trap-radar');
// Reuse the provider directory solely to name host-level session evidence.
// No permission changes, raw URLs, form contents, or payment data.
function paymentClues(rows,filtered){
 const groups=new Map();
 for(const entry of [...rows,...filtered]){
  if(!/^[a-z0-9.-]{1,253}$/i.test(entry.dest))continue;
  const hit=classifyBlockedFrame({resourceType:'subFrame',url:'https://'+entry.dest+'/'});
  if(hit?.kind!=='payment')continue;
  const row=groups.get(hit.provider)||{provider:hit.provider,blocked:0,cookies:0};
  row.blocked+=entry.count||0;
  row.cookies+=(entry.reads||0)+(entry.writes||0);
  if(row.blocked||row.cookies)groups.set(hit.provider,row);
 }
 return [...groups.values()].slice(0,6);
}
async function inspect({tab,session,ledger,shield,current}){
 const url=tab.getURL();
 let u;
 try{u=new URL(url);}catch{}
 if(!u||!/^https?:$/.test(u.protocol)||u.username||u.password||tab.session!==session)throw Error('Open a regular website in this chat.');
 const host=u.hostname;
 const data=await session.cookies.get({url:u.origin+u.pathname});
 if(!current()||tab.isDestroyed()||tab.getURL()!==url)throw Error('The page changed. Inspect the current tab again.');
 const cookies=data.slice(0,120).map(c=>({
   name:/^[a-z0-9_.-]{1,48}$/i.test(c.name)&&!/[a-z0-9]{22}/i.test(c.name)?c.name:'[private name]',
   domain:String(c.domain||host).slice(0,253),secure:!!c.secure,httpOnly:!!c.httpOnly,
   lifetime:c.session?'Session':'Persistent'
 }));
 const rows=ledger.snapshot().rows.filter(r=>r.page===host).map(r=>({dest:r.destination,reason:r.reason,count:r.count}));
 const local=Array.from(shield.filtered.values()).filter(r=>r.page===host);
 const hints=local.reduce((sum,r)=>sum+(r.hints||0),0);
 const filtered=local.filter(r=>r.reads||r.writes).map(r=>({dest:r.dest,reads:r.reads,writes:r.writes}));
 return {host,cookies,count:data.length,rows,filtered,hints,payments:paymentClues(rows,filtered),isolate:!!shield.options.cookies};
}
module.exports={inspect,paymentClues};
