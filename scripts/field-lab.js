(function(){
 const by=id=>document.getElementById(id);
 function run(){
   let now=0;const events=[],s=new ServiceHealth(c=>events.push(c),()=>now);
   const lag=Number(by('lag').value),wait=Number(by('wait').value);
   by('lagout').textContent=lag+' s';by('waitout').textContent=wait+' s';
   const ok=s.begin('service');now+=lag*1000;ok('ok');
   const timeout=()=>{const t=s.begin('service');now+=45000;t('timeout');};
   timeout();timeout();
   const seconds=(s.states.get('service').until-now)/1000;
   now+=wait*1000;
   try{
     const t=s.begin('service');now+=1000;
     t(by('outcome').value);
   }catch(error){if(!String(error.message).includes('cooling'))throw error;}
   const last=events.at(-1),left=(s.states.get('service').until-now)/1000;
   by('seconds').textContent=seconds+' s';
   const result=by('decision');
   result.textContent=last==='held'?'Held for '+left+' more seconds':last==='recovered'?'Open again':'Paused for '+left+' more seconds';
   by('explain').textContent=last==='held'?'No request was sent in this simulation. The next action arrived before the pause ended.':last==='recovered'?'One requested check succeeded. Defender cleared the timeout streak without extending permissions.':'The check timed out again. Defender lengthened the pause for this service only.';
   by('simsteps').replaceChildren();
   for(const step of events){
     const n=document.createElement('li');n.textContent=DefenderTrace.item(step)[1];by('simsteps').append(n);
   }
 }
 for(const id of ['wait','lag','outcome'])by(id).addEventListener('input',run);
 run();
})();
