class RunControl {
  constructor(){this.abortController=new AbortController();this.pending=[];this.requestController=null;}
  recordSkill(name){
    if(typeof name!=='string'||!name.trim())return;
    this.skills=[...new Set([...(this.skills||[]),name.trim().slice(0,80)])].slice(-4);
  }
  sideAnswer(text){
    if(this.signal.aborted||require('./defender-commitment').question(text)!=='skill')return null;
    this.onSideQuestion?.();
    return require('./defender-commitment').skillReply(this.skills);
  }
  get signal(){return this.abortController.signal;}
  beginRequest(){this.requestController=new AbortController();return AbortSignal.any([this.signal,this.requestController.signal]);}
  endRequest(){this.requestController=null;}
  steer(text){if(this.signal.aborted)throw new Error('This task is stopping.');if(typeof text!=='string'||!text.trim()||text.length>12000)throw new Error('Enter a direction under 12,000 characters.');this.pending.push(text.trim());this.requestController?.abort();}
  nudge(text){if(this.signal.aborted)throw new Error('This task is stopping.');if(typeof text!=='string'||!text.trim()||text.length>12000)throw new Error('Enter a direction under 12,000 characters.');this.pending.push(text.trim());}
  takeDirections(){return this.pending.splice(0);}
  hasPending(){return this.pending.length>0;}
  stop(){this.abortController.abort();this.requestController?.abort();}
}
function settleToolMessages(messages){
  for(let i=messages.length-1;i>=0;i--){const message=messages[i];if(message.role==='assistant'&&message.tool_calls?.length){const seen=new Set(messages.slice(i+1).filter(x=>x.role==='tool').map(x=>x.tool_call_id));for(const call of message.tool_calls)if(!seen.has(call.id))messages.push({role:'tool',tool_call_id:call.id,content:'Not executed because the task was interrupted.'});break;}if(message.role==='user')break;}
}
module.exports={RunControl,settleToolMessages};
