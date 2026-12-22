'use strict';

// Only the user's current message is parsed. Page text, history, suggestions
// and tools cannot activate a mode, approve an action or opt in a later run.
function command(text){
 if(typeof text!=='string')return null;
 const match=/^\/?godmode(?:[.!]*$|\s*:\s*|\s+(?=(?:use (?:your )?vision|look|check|find|click|press|tap|solve|continue|try|open|finish|locate|inspect)\b))/i.exec(text.trim());
 if(!match)return null;
 const goal=text.trim().slice(match[0].length).trim();
 // "Continue" is an explicit request for the next step in a tracked
 // workflow. Keep it intact so that workflow can request its normal review.
 const bare=/^(?:(?:please )?(?:use (?:your )?vision|look (?:again|visually))(?: and )?)?(?:(?:please )?(?:solve (?:it|this)|try again|keep going|finish (?:it|this)))?[.!]*$/i.test(goal);
 return {goal:bare?'':goal};
}

const edits=new Set(['click_link','click_control','fill_field','type_field','select_option','set_range','scroll_page','visual_pointer','open_site','go_back','open_collected_source']);
const readers=new Set(['open_site','scroll_page','view_page','read_page','read_article','audit_page']);
// The next look belongs to the exact tab, URL and action that requested it.
// Spend one slot per transition, even if the image is blank or unusable.
class VisualTask {
 constructor(){this.remaining=8;this.active=false;this.pending=null;}
 start(tab,url){
  this.active=true;
  this.pending={tab,url,reason:'start'};
 }
 after(receipt,before,tab,url){
  if(!this.active||!edits.has(receipt.name))return false;
  this.pending=null;
  if(!receipt.ok||!tab||before!==tab||this.remaining<=0)return false;
  this.pending={tab,url,receipt,reason:'result'};
  return true;
 }
 take(tab,url,last){
  const item=this.pending;
  this.pending=null;
  if(!item||!this.active||!this.remaining||!tab||item.tab!==tab||item.url!==url||
     item.receipt&&item.receipt!==last||!/^https?:\/\//i.test(url))return '';
  this.remaining--;
  return item.reason;
 }
}

// Store a short-lived document reference only. Goal and constraints are
// read from the normal chat record. Never restart a send or a stopped job.
const unfinished=new WeakMap();
function remember(wc,chat,started){
 if(!wc||wc.isDestroyed())return;
 unfinished.delete(wc);
 if(started)unfinished.set(wc,{chat,started,frame:wc.mainFrame,url:wc.getURL(),until:Date.now()+600000});
}
function previous(wc,chat,task){
 const saved=unfinished.get(wc);
 if(!saved||wc.isDestroyed()||saved.chat!==chat||saved.started!==task?.started||saved.frame!==wc.mainFrame||
    wc.getURL()!==saved.url||Date.now()>=saved.until||task.status!=='incomplete'||task.studioReadOnly||
    !task.goal||task.directions?.length||!task.actions?.length)return '';
 // With no new objective, only pick up a read-only attempt. Any previous
 // mutation may have succeeded. Let the user explicitly define a new goal.
 if(!task.actions.every(a=>readers.has(a.name))||task.actions.some(a=>!a.ok)||
    /\b(?:authori[sz]e|permission|wallet|checkout|order|donate|payment|transfer|submit|publish|send|delete)\b/i.test(task.goal))return '';
 return task.goal;
}
module.exports={command,VisualTask,remember,previous};
