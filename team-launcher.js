'use strict';
window.bindTeamLauncher=function({state,submit,connect}){
 const by=id=>document.getElementById('team-'+id);
 const dlg=by('dialog'),form=by('form'),mode=by('mode'),brief=by('brief');
 const api=window.fieldwork;
 let chat=null,unavailable='';
 const rows=[1,2,3].map(n=>{
  const row=document.createElement('div'),role=document.createElement('input'),task=document.createElement('input');
  const label=document.createElement('label');
  label.htmlFor='team-task-'+n;
  label.textContent='Assignment '+n+(n===3?' (optional)':'');
  role.maxLength=80;
  role.placeholder='Role (optional)';
  role.setAttribute('aria-label','Role '+n);
  task.required=n!==3;
  task.id=label.htmlFor;
  row.append(label,role,task);
  by('rows').append(row);
  return {role,task};
 });
 function error(text){
  by('error').textContent=text;
  by('error').hidden=!text;
 }
 function modeChanged(){
  const web=mode.value==='research';
  by('access').textContent=web?
   'Each researcher gets one question and a separate read-only browser. Site permissions still apply. Include the subject in each question.':
   'Each specialist gets the brief and one assignment. Aster combines their proposals. Specialists cannot browse, edit files or run code.';
  by('context').hidden=web&&!brief.value.trim();
  for(const {role,task} of rows){
   role.hidden=web;
   task.maxLength=web?1500:1800;
   task.placeholder=web?'Self-contained research question':'What should this person do?';
  }
  error(unavailable);
 }
 by('open').onclick=async()=>{
  const current=state();
  if(!current.connected){connect();return;}
  if(!current.ready)return;
  chat=current.chat;
  unavailable=current.attached?'Remove attachments before starting a team. Use text for the brief.':'';
  by('start').disabled=!!unavailable;
  const draft=current.draft.trim();
  brief.value=draft;
  try{
   const team=window.asterTeamRequest.parse(draft);
   if(team){
    mode.value=team.tasks?'research':'specialists';
    brief.value=team.context||'';
    (team.tasks||team.assignments).forEach((a,i)=>{
     rows[i].role.value=a.role||'';
     rows[i].task.value=a.task||a;
    });
   }
  }catch{}
  modeChanged();
  by('capacity').textContent='Two or three assignments. The model server controls concurrency.';
  dlg.showModal();
  api.setOverlayOpen?.(true)?.catch(()=>{});
  const status=await api.asterStatus?.().catch(()=>null);
  if(!dlg.open||chat!==current.chat)return;
  if(status?.route?.pref?.chatOnly){
   unavailable='Choose a model with tool use enabled before starting a team.';
   by('start').disabled=true;
   error(unavailable);
  }
  const slots=status?.route?.slots;
  if(Number.isInteger(slots)&&slots>0)by('capacity').textContent=slots===1?
   'One model slot. Assignments will run one at a time.':
   slots+' model slots. Up to '+Math.min(slots,3)+' assignments can run at once.';
 };
 mode.onchange=modeChanged;
 by('cancel').onclick=()=>dlg.close();
 dlg.onclose=()=>{
  form.reset();
  chat=null;
  api.setOverlayOpen?.(false)?.catch(()=>{});
 };
 form.onsubmit=e=>{
  e.preventDefault();
  const now=state();
  if(unavailable||!now.ready||now.chat!==chat||now.attached||!now.connected){
   error(unavailable||'The chat changed. Reopen Team in the active chat.');
   return;
  }
  if(mode.value==='research'&&brief.value.trim()){
   error('Clear the shared brief and put the subject in each question. This keeps private context out of web research.');
   brief.focus();
   return;
  }
  const jobs=rows.map(({role,task})=>({role:role.value,task:task.value}));
  if(!jobs[2].task.trim()&&(mode.value==='research'||!jobs[2].role.trim()))jobs.pop();
  if(jobs.some(job=>!job.task.trim())){error('Enter an assignment for each team member.');return;}
  try{
   const text=window.asterTeamRequest.format(mode.value,jobs,brief.value);
   dlg.close();
   submit(text);
  }catch(err){error(err.message);}
 };
};
