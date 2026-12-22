'use strict';
const {randomUUID}=require('node:crypto');

const allowed=[0,15,30,60,120,300];
const progressSeconds=value=>allowed.includes(value)?value:60;
const actions={
 read_page:'Read the current page',read_sources_together:'Read public sources',
 open_site:'Opened a page',view_page:'Inspected a page',search_web:'Ran a search',web_search:'Ran a search',
 record_evidence:'Recorded a citation',inspect_work:'Inspected the draft',draft_start_new:'Started a draft',
 draft_patch:'Edited the draft',preview_test_key:'Tested a control',read_file:'Read a file',
 draft_preview:'Opened the preview',draft_read:'Read the draft',draft_edit:'Edited the draft',
 preview_evaluate:'Checked the live preview',preview_errors:'Checked the preview console',
 sandbox_save_draft:'Saved a draft',run_python:'Ran Python',search_web_parallel:'Searched multiple queries'
};
const phases={planning:'Planning the work',dispatch:'Assigning specialists',review:'Reviewing contributions',
 assembly:'Assembling the result',preview:'Checking the result',revision:'Revising the result'};

// One clock per run. No completion requests, screen grabs or transcript reads.
// Only project known states and counters. Never relay arbitrary event text.
class TaskProgress{
 constructor({chatId,seconds,startedAt,send,current,evidence,now=Date.now,clock=globalThis,unit=1000}){
  Object.assign(this,{chatId,startedAt,send,current,evidence,clock,unit,now});
  this.runId=randomUUID();this.seq=this.done=this.verified=this.failed=this.unconfirmed=0;
  this.roles=new Map();this.setSeconds(seconds);
 }
 setSeconds(value){
  this.clock.clearInterval(this.timer);this.timer=null;
  const seconds=progressSeconds(value);
  if(!seconds){this.signature=null;return;}
  if(this.stopped)return;
  this.timer=this.clock.setInterval(()=>{try{this.tick();}catch{/* Optional UI must never interrupt work. */}},seconds*this.unit);
  this.timer.unref?.();
 }
 stop(){
  this.stopped=true;this.clock.clearInterval(this.timer);this.timer=null;
 }
 observe(type,value){
  if(this.stopped||value?.chatId&&value.chatId!==this.chatId)return;
  if(type==='tool-outcome'&&value?.chatId===this.chatId){
   const result=value.result;
   if(result==='returned'||result==='verified'){
    this.done++;if(result==='verified')this.verified++;
    this.action=Object.hasOwn(actions,value.name)?actions[value.name]:'';
   }else if(result==='unconfirmed'){this.unconfirmed++;this.action='';}
   else if(typeof result==='string'&&result.startsWith('failed')){this.failed++;this.action='';}
  }else if(type==='oversight'&&Array.isArray(value?.lines)){
   this.revision=Number.isSafeInteger(value.revision)&&value.revision>0?value.revision:0;
   const check=(name,state)=>value.lines.some(row=>row?.name===name&&row.state===state);
   this.preview=check('Visual issue needs recheck','missing')?'Visual check needs another pass':
    check('Current preview','missing')?'Preview needs repair':check('Critic passed current view','seen')?'Visual check passed':
    check('Current preview','pending')?'Waiting for a new preview':check('Current preview','seen')?'Preview opened':'';
  }else if(type==='research-batch'){
   this.batch=value?.kind==='search'?'Searching for sources':value?.kind==='read'?'Reading sources in parallel':'';
  }else if(type==='team-board'&&value?.chatId===this.chatId){
   if(value.id!==this.teamId){this.teamId=value.id;this.roles.clear();}
   if(value.phase)this.phase=Object.hasOwn(phases,value.phase)?phases[value.phase]:'';
   if(Array.isArray(value.roles))for(const r of value.roles.slice(0,64)){
    if(r?.id&&r.state&&(this.roles.has(r.id)||this.roles.size<64))this.roles.set(r.id,r.state);
   }
  }
 }
 tick(){
  if(!this.timer||this.stopped||!this.current())return;
  const {source,image,count=0}=this.evidence()||{};
  const parts=[],states=[...this.roles.values()];
  if(this.batch||this.phase)parts.push(this.batch||this.phase);
  if(states.length){
   const active=states.filter(s=>s==='working'||s==='revising').length;
   const accepted=states.filter(s=>s==='accepted').length;
   parts.push(accepted+' of '+states.length+' assignments accepted'+(active?', '+active+' in progress':''));
  }
  if(count)parts.push(count+(count===1?' source collected':' sources collected'));
  if(this.revision)parts.push(this.revision+(this.revision===1?' draft change':' draft changes'));
  if(this.preview)parts.push(this.preview);
  if(this.done)parts.push(this.done+(this.done===1?' step run':' steps run')+(this.verified?', '+this.verified+' verified':''));
  if(this.failed)parts.push(this.failed+(this.failed===1?' failed attempt':' failed attempts'));
  if(this.unconfirmed)parts.push(this.unconfirmed+' unconfirmed');
  if(this.action&&!this.batch&&!this.phase&&!(this.preview&&/preview/.test(this.action)))parts.push(this.action);
  const blurb=parts.length?parts.join(' · '):'Still working. No results to show yet.';
  const signature=JSON.stringify([blurb,source,image?.id]);
  if(this.signature===signature)return;
  this.send({chatId:this.chatId,runId:this.runId,seq:++this.seq,elapsedMs:Math.max(0,this.now()-this.startedAt),
    blurb,...(source&&{source}),...(image&&{image})});
  this.signature=signature;
 }
}
module.exports={TaskProgress,progressSeconds};
