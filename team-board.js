// A transient view of the coordinator's screened public briefs. Do not
// persist tasks or draft excerpts as part of Pip's numerical history.
(function(root){
'use strict';
const phases={
 planning:'Planning',dispatch:'Assigning',review:'Reviewing',assembly:'Assembling',preview:'Checking',
 revision:'Revising',verified:'Verified',unverified:'Unverified',failed:'Failed',cancelled:'Stopped'
};
const states={
 waiting:'Waiting',working:'Working',submitted:'Submitted',revising:'Revising',
 blocked:'Blocked',failed:'Failed',accepted:'Accepted'
};
const string=(s,n=4000)=>typeof s==='string'?s.trim().slice(0,n):'';
const number=n=>Number.isSafeInteger(n)&&n>=0?n:0;
const key=s=>string(s,160);
const own=(obj,k)=>typeof k==='string'&&Object.hasOwn(obj,k);
function summary(p){
 if(!p||typeof p!=='object')return '';
 if(p.enabled===false)return 'Learning is off.';
 if(!number(p.runs))return 'No completed team runs yet.';
 const quantity=(n,label)=>number(n)+' '+label+(n===1?'':'s');
 const counts=[number(p.verified)+' of '+quantity(p.runs,'run')+' verified',quantity(p.orderTrials,'measured scheduling trial'),
   quantity(p.repairs,'repair')];
 if(p.persistent===false)counts.push('Session only');
 return counts.join(' · ');
}
function next(previous,v,chat){
 const old=chat&&previous?.chatId===chat?previous:null;
 if(!chat||v?.chatId!==chat||!key(v.id))return old;
 const state=old?.id===key(v.id)?{...old,roles:new Map(old.roles)}:
   {chatId:chat,id:key(v.id),roles:new Map(),phase:'planning',brief:'',message:'',advice:'',memory:''};
 if(own(phases,v.phase))state.phase=v.phase;
 for(const k of ['brief','check','message','advice'])if(typeof v[k]==='string')state[k]=string(v[k],k==='brief'?10000:4000);
 if(v.pip)state.memory=summary(v.pip);
 if(Array.isArray(v.roles))for(const item of v.roles.slice(0,64)){
   const id=key(item?.id);if(!id)continue;
   const row={state:'waiting',revision:0,needs:[],...state.roles.get(id)};
   if(typeof item.revision==='number'&&item.revision<row.revision)continue;
   for(const k of ['role','task','deliverable','check'])if(typeof item[k]==='string')row[k]=string(item[k]);
   if(own(states,item.state))row.state=item.state;
   if(Array.isArray(item.needs))row.needs=[...new Set(item.needs.map(key).filter(Boolean))].slice(0,64);
   if(item.revision!=null)row.revision=number(item.revision);
   state.roles.set(id,row);
 }
 return state;
}
if(typeof module==='object'&&module.exports){module.exports={next,summary};return}
const doc=root.document,board=doc.getElementById('team-board');
if(!board)return;
function append(parent,tag,cls,txt){
 const el=doc.createElement(tag);
 if(cls)el.className=cls;
 if(txt)el.textContent=txt;
 parent.append(el);return el;
}
function put(el,s){
 const text=s||'';
 if(el.textContent!==text)el.textContent=text;
 el.hidden=!text;
}
const header=append(board,'summary','tb-header');
append(header,'span','tb-title','Team plan');
const phase=append(header,'span','tb-phase'),track=append(header,'span','tb-track');
track.setAttribute('aria-hidden','true');
const tally=append(header,'span','tb-tally');
const body=append(board,'div','tb-body');
const note=append(body,'div','tb-note');
note.setAttribute('role','status');
const brief=append(body,'details','tb-brief');
append(brief,'summary','','Shared brief');
const text=append(brief,'div','tb-copy');
const goal=append(brief,'div','tb-copy');
const team=append(body,'div','tb-list');
const learning=append(body,'div','tb-learn');
append(learning,'b','','Pip');
const advice=append(learning,'span'),memory=append(learning,'span','tb-memory');
function roleCard(){
 const wrap=append(team,'details','tb-role'),title=append(wrap,'summary');
 const line=append(title,'div','tb-line'),name=append(line,'b'),attempt=append(line,'span','tb-attempt'),badge=append(line,'span','tb-state');
 const needs=append(title,'span','tb-needs'),fields={};
 for(const [key,label] of [['task','Assignment'],['deliverable','Deliverable'],['check','Acceptance check']]){
   const item=append(wrap,'div','tb-field');
   append(item,'span','tb-label',label);fields[key]=append(item,'div','tb-copy');
 }
 const mark=append(track,'i');
 return {paint(row,roles){
   mark.dataset.state=wrap.dataset.state=row.state;
   put(name,row.role||'Specialist');put(badge,states[row.state]);
   put(attempt,row.revision?'Revision '+row.revision:'');
   put(needs,row.needs.length?'Needs '+row.needs.map(id=>roles.get(id)?.role||id).join(' + '):'');
   for(const [key,field] of Object.entries(fields)){
     put(field,row[key]);field.parentNode.hidden=field.hidden;
   }
 }};
}
const cards=new Map();
let current=null;
function clear(){
 current=null;board.hidden=true;board.open=false;brief.open=false;
 track.replaceChildren();team.replaceChildren();cards.clear();
 for(const el of [note,text,goal,advice,memory,tally,phase])put(el,'');
}
function update(value,owner){
 const state=next(current,value,owner);
 if(state===current)return;
 if(current?.id!==state?.id||current?.chatId!==owner)clear();
 if(!state)return;
 current=state;board.hidden=false;board.dataset.phase=state.phase;
 put(phase,phases[state.phase]);put(note,state.message);
 put(text,state.brief);put(goal,state.check?'Overall check · '+state.check:'');brief.hidden=text.hidden&&goal.hidden;
 const count=state.roles.size;
 put(tally,count?count+(count===1?' role':' roles'):'');
 for(const [id,row] of state.roles){
   if(!cards.has(id))cards.set(id,roleCard());
   cards.get(id).paint(row,state.roles);
 }
 team.hidden=!count;
 put(advice,state.advice);put(memory,state.memory);learning.hidden=advice.hidden&&memory.hidden;
}
root.asterTeamBoard={clear,update};
})(globalThis);
