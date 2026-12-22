'use strict';
// A completion check for a single requested destination or named click.
// Never constructs an action, chooses a control, or supplies authority. The
// target and latest reading live only in this turn and never enter a cue.
const {restricted}=require('./private-surface');
const words=s=>String(s||'').toLowerCase().match(/[\p{L}\p{N}]+/gu)||[];
const label=s=>String(s||'').trim().replace(/^["'\u2018\u201c]|["'\u2019\u201d]$/g,'').replace(/\s+/g,' ').toLowerCase();
const liveTools=new Set(['open_site','open_tab','open_collected_source','switch_tab','go_back',
 'click_link','click_control','read_page','read_article','scroll_page']);
function url(s){
 try{
  const u=new URL(s);
  if(/^https?:$/.test(u.protocol)&&!u.username&&!u.password)return u;
 }catch{}
}
function intent(value){
 const s=String(value||'').trim();
 if(s.length>480||/[<>\n;]/.test(s))return;
 const match=/^(?:(?:please|hey|just|now|actually|ok|okay|can you|could you|would you|go ahead and)[,\s]+)*(open|go to|navigate to|take me to|bring me to|visit|click(?: on)?)\s+(.+)$/i.exec(s);
 if(!match)return;
 const command=match[1].toLowerCase(),target=match[2].trim().replace(/[.!?]+$/,'').replace(/,? (?:please|for me|thanks)$/i,'').trim();
 // Keep multi-part requests, explanations and internal tools on their own paths.
 if(!target||/[.!?]\s|,\s/.test(target)||/(?:^|\s)(?:then|and|instead|without|before|after|don't|do not|unless|how to|tell me|ask me|in the sandbox|in the preview|draft|handbook|settings|workspace|panel|preview|arcade)(?:\s|$)/i.test(target))return;
 if(command.startsWith('click')){
  const name=label(target.replace(/^(?:the|on the) /i,'').replace(/ (?:button|link|control)$/i,''));
  if(name&&!/^(?:it|this|that|visible|here|there|first|last|next one)$/.test(name))return {click:name};
  return;
 }
 const host=/(?:^|\s)(?:https?:\/\/[^\s]+|(?:[a-z0-9-]+\.)+[a-z]{2,}(?:[/:?#][^\s]*)?)$/i.exec(target);
 const address=host?.[0].trim(),scheme=/^https?:\/\//i.test(address);
 const to=address&&url(scheme?address:'https://'+address);
 if(address&&!to||!scheme&&/^[^/]+\.(?:html?|json|txt|md|js|py|pdf|png|jpe?g|zip)$/i.test(target))return;
 if(!to&&command==='open'&&!/\b(?:page|site|website|webpage|url|link)\b/i.test(target))return;
 const name=target.slice(0,host?.index??target.length).replace(/ (?:on|at|from)$/i,'')
  .replace(/^(?:(?:the|this|that|a) )+/i,'').replace(/(?:^| )(?:(?:web ?)?(?:page|site)|link|url)$/i,'');
 if(!to&&!name)return;
 return {to,scheme,exact:!!address&&(scheme||/[/?#]/.test(address)),terms:words(name)};
}
function arrived(goal,u,reading){
 const to=goal.to;
 if(to){
  const host=x=>x.host.replace(/^www\./,'');
  if(host(u)!==host(to)||(goal.scheme&&to.protocol==='https:'&&u.protocol!=='https:'))return false;
  if(goal.exact&&(to.pathname.replace(/\/$/,'')!==u.pathname.replace(/\/$/,'')||
     to.search&&u.search!==to.search||to.hash&&u.hash!==to.hash))return false;
 }
 if(!goal.terms.length)return true;
 // A matching link or menu entry on the starting page is not an arrival.
 // Match the page's own identity, excluding search queries and body text.
 const identity=new Set(words(u.hostname+' '+u.pathname+' '+String(reading.title||'').slice(0,400)));
 return goal.terms.every(t=>identity.has(t));
}
function contentState(reading){
 const text=String(reading.text||'').trim(),title=String(reading.title||'').trim();
 if(Number(reading.httpStatus)>=400||/^(?:(?:error )?(?:404|410|50[0-4])\b|page not found\b|site can.t be reached\b)/i.test(title))return 'failed';
 if(/^(?:(?:error )?(?:404|410|50[0-4])\s*[-: ]\s*)?(?:page not found|not found|service unavailable|bad gateway|internal server error)[.!]?$/i.test(text))return 'failed';
 if(reading.controls?.length||reading.links?.length||reading.fields?.length)return 'ready';
 return !text||/^(?:please wait|loading(?: (?:the )?page)?)[\s.\u2026]*$/i.test(text)?'pending':'ready';
}
function create(input){
 let goal,last,stop,clicked;
 function reset(request){
  goal=intent(request);last=null;stop=clicked=false;
 }
 reset(input);
 return {reset,
  observe(name,args,{ok,verified,resultText,actionPage,page,tab}){
   if(!goal)return;
   const firstLink=name==='click_link'&&!stop;
   if(/^(?:click_control|click_link|fill_field|select_option|visual_pointer|type_field|set_range)$/.test(name)||
       /^(?:The user (?:did not approve|declined)|Defender withheld|Permission denied|Human verification required)/i.test(String(resultText).trim()))stop=true;
   if(!liveTools.has(name))return;
   const prior=last;last=null;
   if(!ok)return;
   let reading;try{reading=JSON.parse(resultText);}catch{return;}
   const u=url(page);
   if(!u||reading?.url!==page||reading.access_denied||reading.error||reading.failure||reading.readable===false||reading.verification_required){
    if(reading?.access_denied||reading?.verification_required)stop=true;
    return;
   }
   if(goal.click){
    const act=reading.unit_action;
    if(name==='click_control'&&['observed','dispatched'].includes(act?.status)&&
       (!args?.verify||verified===true)&&[act.target,act.alias].some(t=>label(t)===goal.click))clicked=true;
    if(name==='click_link'&&prior?.link&&prior.tab===tab&&prior.page===actionPage&&prior.link.number===args?.number&&
       prior.link.href===(reading.requestedUrl||page))clicked=true;
   }
   const state=contentState(reading),matches=!goal.click&&arrived(goal,u,reading);
   // The link already navigated. Only its new document may need a read.
   // Never retry the click or infer arrival from the address alone.
   const refresh=firstLink&&state==='pending'&&matches&&goal.exact&&actionPage!==page&&
    (!reading.unit_action||['dispatched','observed'].includes(reading.unit_action.status));
   const links=goal.click&&Array.isArray(reading.links)?reading.links.filter(x=>label(x?.text)===goal.click):[];
   last={page,tab,link:links.length===1?links[0]:null,met:state==='ready'&&matches,refresh};
  },
  gap(page,tab){
   if(!goal||clicked)return null;
   const current=!!last&&last.page===page&&last.tab===tab;
   if(current&&last.met)return null;
   const canRetry=!stop&&!restricted(page)&&(!last||current);
   return {canRetry,hasRead:current,refresh:!!(current&&tab&&last.refresh&&!restricted(page)),
    note:goal.click?'I could not verify a click on the requested control.':'I could not verify the requested destination in the active tab.',
    cue:(goal.click?'There is no matching click result yet. Check the named control on the live page.':
      'The active page has not been verified as the requested destination. Check the current address and page, then finish the requested navigation if needed.')+
      ' Directions alone do not complete this task. Use existing permissions only. Never repeat an input that may have been sent. Report a concrete blocker if you cannot proceed.'};
  }};
}
module.exports={create};
