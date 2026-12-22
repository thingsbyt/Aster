let timerPaused=false;
function renderTimer(state){
  const bar=document.getElementById('timer-bar');
  const text=document.getElementById('timer-text');
  const btn=document.getElementById('timer-pause');
  if(!bar||!text||!btn)return;
  if(!state||!state.enabled){bar.hidden=true;return;}
  bar.hidden=false;
  timerPaused=!!state.paused;
  bar.classList.toggle('paused',timerPaused);
  bar.classList.toggle('urgent',!timerPaused&&typeof state.remainingSec==='number'&&state.remainingSec<=10);
  if(timerPaused){
    text.textContent=`Timer paused at ${state.remainingSec}s · waiting for your decision (never auto-approves)`;
    btn.textContent='Resume timer';
  }else{
    text.textContent=`Auto-skipping in ${state.remainingSec}s if you’re away · never auto-approves`;
    btn.textContent='Pause timer';
  }
}
window.review.onData(data=>{
  document.documentElement.dataset.theme=data.theme==='light'?'light':'dark';
  document.title=data.title;
  document.getElementById('message').textContent=data.message;
  document.getElementById('detail').textContent=data.detail;
  document.getElementById('approve').textContent=data.approve;
  document.getElementById('cancel').textContent=data.cancelLabel||'Cancel';
  document.getElementById('approve-session').hidden=!data.allowSession;
  document.getElementById('stop-task').hidden=!data.allowStop;
  const blockBtn=document.getElementById('block-new-sites');
  if(blockBtn){
    blockBtn.hidden=!data.allowBlockNewSites;
    if(data.blockNewSitesLabel)blockBtn.textContent=data.blockNewSitesLabel;
  }
  if(data.timerState)renderTimer(data.timerState);
});
window.review.onTimer(renderTimer);
document.getElementById('cancel').onclick=()=>window.review.decide(false);
document.getElementById('approve').onclick=()=>window.review.decide(true);
document.getElementById('approve-session').onclick=()=>window.review.decide('session');
document.getElementById('block-new-sites').onclick=()=>window.review.decide('block-new-sites');
document.getElementById('stop-task').onclick=()=>window.review.decide('stop');
document.getElementById('timer-pause').onclick=()=>window.review.timerAction(timerPaused?'resume':'pause');
