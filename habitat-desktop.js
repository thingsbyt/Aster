'use strict';
(()=>{
  const api=window.fieldwork,open=document.getElementById('aster-habitat'),dialog=document.getElementById('hab-dialog'),pulse=document.getElementById('hab-pulse');
  const habitat=AsterHabitat.mount(dialog,{close:()=>dialog.close()});
  const stage=document.createElement('section'),toggle=document.createElement('button');
  stage.hidden=true;stage.setAttribute('aria-label','Defender Ecology');dialog.append(stage);
  toggle.className='ec-switch';toggle.type='button';toggle.textContent='Ecology';
  toggle.title='Inspect Defender specialists, replay their decisions or recall them';
  dialog.querySelector('.hv-motion').before(toggle);
  const exit=()=>{
    ecology.hide();stage.hidden=true;dialog.classList.remove('ec-open');
    if(dialog.open){habitat.show();toggle.focus({preventScroll:true});}
  };
  const ecology=EcologyView.mount(stage,{api,exit});
  const room=document.createElement('section'),play=document.createElement('button');
  room.hidden=true;dialog.append(room);
  play.type='button';play.className='ar-switch';play.textContent='Arena';
  play.title='Teach Aster your replay preferences, watch training and compare model advice';
  toggle.before(play);
  const leave=()=>{
    arena.hide();room.hidden=true;dialog.classList.remove('ar-open');
    if(dialog.open){habitat.show();play.focus({preventScroll:true});}
  };
  const arena=AsterArena.mount(room,{api,exit:leave,close:()=>dialog.close()});
  play.onclick=()=>{
    habitat.hide();room.hidden=false;dialog.classList.add('ar-open');dialog.scrollTop=0;
    arena.show();room.querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
  };
  dialog.addEventListener('close',()=>{if(!dialog.open)leave()});
  toggle.onclick=()=>{
    habitat.hide();stage.hidden=false;dialog.classList.add('ec-open');dialog.scrollTop=0;
    ecology.show();stage.querySelector('.ec-back').focus({preventScroll:true});
  };
  dialog.addEventListener('close',()=>{if(!dialog.open)exit()});
  const icon=open.querySelector('canvas').getContext('2d');
  const paint=(who,alert)=>{
    icon.clearRect(0,0,48,48);
    const colors=['#83e4cd','#efc57d','#b595ed','#9fc4ea'];
    icon.save();icon.translate(24,24);
    for(let i=0;i<3;i++){
      icon.strokeStyle=colors[i];icon.lineWidth=who===i?3:1.7;icon.beginPath();icon.ellipse(0,0,21,8,Math.PI*i/3,0,Math.PI*2);icon.stroke();
    }
    icon.fillStyle=alert?'#ff8977':colors[who]||colors[0];icon.beginPath();icon.arc(0,0,5,0,Math.PI*2);icon.fill();icon.restore();
  };
  paint(-1,false);
  const receive=AsterHabitat.observer((frame,timeline,running)=>{
    habitat.update(timeline,running);paint(frame.who,frame.alert);
    arena.observe(timeline,running);
    pulse.textContent=running?(frame.alert?'Check':frame.tag==='Executed'?'Acted':['Watch','Plan','Learn','Tool'][frame.who]):'Replay';
    open.title=frame.title+' · '+frame.tag+' · Open Habitat';
  });
  api.onEvent(data=>{
    arena.receive(data);
    if(data.type==='ecology-frame'){
      ecology.receive(data.value);
      const n=data.value.children.length;
      toggle.textContent=n?'Ecology ('+n+')':'Ecology';
      return;
    }
    receive(data);
    if(dialog.open&&(data.type==='human-check'&&data.value||data.type==='user-question'&&data.value))dialog.close();
  });
  let opening=false;
  const covered=()=>document.getElementById('aster-dialog').open||document.getElementById('guide-dialog').open||!document.getElementById('sites-modal').hidden||!document.getElementById('visual-lightbox').hidden;
  const showHabitat=async(direct=false)=>{
    if(opening||dialog.open||covered())return;
    opening=true;
    try{
      await api.setOverlayOpen(true);
      if(covered())return;
      // A previous close event may still be queued when switching views.
      if(!room.hidden)leave();
      if(!stage.hidden)exit();
      dialog.showModal();if(direct)play.click();else{habitat.show();dialog.querySelector('.hv-close').focus({preventScroll:true});}
    }catch(e){if(dialog.open)dialog.close();else api.setOverlayOpen(covered()).catch(()=>{});}
    finally{opening=false;}
  };
  open.onclick=()=>showHabitat();
  window.openAsterArena=()=>showHabitat(true);
  dialog.addEventListener('close',()=>{if(dialog.open)return;habitat.hide();api.setOverlayOpen(covered()).catch(()=>{});open.focus({preventScroll:true});});
  dialog.addEventListener('click',e=>{
    if(e.target!==dialog)return;
    const b=dialog.getBoundingClientRect();
    if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)dialog.close();
  });
})();
