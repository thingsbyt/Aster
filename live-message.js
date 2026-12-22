'use strict';
const {statusQuestion,progressQuestion}=require('./attachment-edit');
const {question,stopOnly}=require('./defender-commitment');

// All three desktop inputs use the same decision before touching the running
// model or an open question. The decision itself never yields to another run.
function halt(text){
 if(stopOnly(text))return true;
 if(typeof text!=='string'||text.length>12000)return false;
 const value=text.trim().replace(/[’]/g,"'").replace(/\s+/g,' ');
 const pause=/^(?:(?:please|actually|now)[, ]+)*(?:(?:can|could|would) you (?:please )?)?(?:(?:pause|stop|cancel|abort|wait|hold on)(?: (?:it|this|for me|the task|this task|the run|for now|a sec(?:ond)?|a moment|until i (?:say so|reply|return)))?|(?:don't|do not) (?:continue|proceed|go on|do anything else))(?:[, ]+(?:now|please|for now))?[.!?]*$/i;
 if(pause.test(value))return true;
 const mark=value.lastIndexOf('?',value.length-2);
 if(mark<0)return false;
 const first=value.slice(0,mark+1);
 return pause.test(value.slice(mark+1).trim())&&
  (statusQuestion(first)||progressQuestion(first)||!!question(first));
}
function classify(text){
 if(halt(text))return 'stop';
 if(statusQuestion(text))return 'status';
 const kind=question(text);
 return kind||(progressQuestion(text)?'explain':'direction');
}

function handleLiveMessage({control,text,gate,channel,summary,isCurrent=()=>true,stop=()=>control.stop(),event=()=>{}}){
 if(!control)throw Error('The task has ended. Send your message normally.');
 if(control.signal.aborted)return {steered:true,status:'This task is stopping.'};
 const command=require('./godmode').command(text);
 const kind=classify(command?.goal||text);
 if(kind==='stop'){
  stop();
  return {steered:true,status:'Stopping the current task.'};
 }
 if(kind==='skill'){
  const answer=control.sideAnswer(command?.goal||text);
  return {steered:true,status:answer};
 }
 if(kind==='status'||(kind==='explain'&&gate?.pending)){
  control.onSideQuestion?.();
  return Promise.resolve(summary()).then(status=>({
    steered:true,status:control.signal.aborted?'This task is stopping.':
     !isCurrent()?'That run has ended. Check its final message.':status
  }));
 }
 if(gate?.pending){
  if(command)throw Error('Godmode does not answer a pending question. Complete the open question first.');
  if(channel==='queued'||channel==='urgent')throw Error('Answer the open question in its own card. A steering note is not an approval.');
  gate.answer(gate.pending.id,text);
  return {steered:true,answered:true};
 }
 if(channel==='queued'){
  control.nudge(text);
  event('activity','Direction queued for the next turn. Current generation was not interrupted.');
  return {ok:true,mode:'next_turn'};
 }
 control.steer(text);
 event('status',channel==='urgent'?'Redirecting now.':'Updating direction.');
 return channel==='urgent'?{ok:true,mode:'urgent'}:{steered:true};
}
module.exports={handleLiveMessage,classify,halt};
