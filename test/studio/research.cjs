'use strict';
const {topics,choose}=require('./engine.cjs');
// Search category labels and known public landmarks only. No raw briefs or attachment data.
function subject(s){
 const landmark=[
 [/\b(?:istanbul|galata|karak[oö]y|bosphorus|İstanbul)\b/i,'Istanbul Galata Tower Karakoy waterfront architecture'],
 [/\b(?:venice|rialto)\b/i,'Venice Rialto canals architecture'],
 [/\b(?:paris|eiffel)\b/i,'Paris Haussmann architecture Eiffel Tower'],
 [/\b(?:tokyo|shibuya)\b/i,'Tokyo Shibuya street architecture'],
 [/\b(?:rome|colosseum)\b/i,'Rome historic architectural proportions'],
 [/\b(?:new york|manhattan)\b/i,'New York Manhattan street architecture']
 ].find(([test])=>test.test(s));return landmark?.[1]||topics[choose(s)];
}
async function gather(topic,{tool,check,signal,record}){
 const {searches=[]}=JSON.parse(await tool('search_web_parallel',{queries:[topic+' proportions materials',topic+' reference museum architecture details']}));
 signal.throwIfAborted();
 const targets=[],hosts=new Set();
 search:for(const group of searches)for(const link of group.links||[]){
  try{
   const u=new URL(link.href);
   if(u.protocol!=='https:'||u.username||u.password||hosts.has(u.hostname)||/duckduckgo\.com$|google\.com$|bing\.com$/i.test(u.hostname))continue;
   check(u.href);hosts.add(u.hostname);targets.push(u.href);
  }catch{continue;}
  if(targets.length===2)break search;
 }
 if(!targets.length)return [];
 const {pages=[]}=JSON.parse(await tool('read_sources_together',{urls:targets.slice(0,2)}));
 const facts=[];
 for(const page of pages){
  signal.throwIfAborted();
  if(!page.readable||!page.url||!page.text)continue;
  const terms=topic.toLowerCase().split(' ').filter(s=>s.length>=4);
  const rows=String(page.text).split(/\n+/).map(s=>s.trim()).filter(s=>s.length>=55);
  const score=s=>terms.filter(t=>s.toLowerCase().includes(t)).length;
  const row=rows.sort((a,b)=>score(b)-score(a)||b.length-a.length)[0];
  if(!row||!score(row))continue;
  const e={url:page.url,title:String(page.title||'').slice(0,140),quote:row.slice(0,790)};
  try{check(e);await record(e);facts.push(e);}catch{}
 }
 return facts;
}
module.exports={subject,gather};
