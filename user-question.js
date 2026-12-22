const {randomUUID}=require('node:crypto');
class QuestionGate{
 constructor(){this.pending=null;}
 ask(question,options,signal,onEvent=()=>{}){
  return this.#open(question,options,signal,onEvent,false);
 }
 choose(question,options,signal,onEvent=()=>{}){
  return this.#open(question,options,signal,onEvent,true);
 }
 #open(question,options,signal,onEvent,optionsOnly){
  if(this.pending)throw new Error('A question is already waiting for an answer.');
  if(typeof question!=='string'||!question.trim()||question.length>1000)throw new Error('Enter a question under 1,000 characters.');
  if(!Array.isArray(options)||options.length>4||optionsOnly&&!options.length||
     options.some(x=>typeof x!=='string'||!x.trim()||x.length>180))throw new Error('Provide up to four short options.');
  const choices=options.map(x=>x.trim());
  if(new Set(choices.map(x=>x.toLowerCase())).size!==choices.length)throw new Error('Options must be distinct.');
  if(signal?.aborted)throw new Error('Task stopped.');
  const id=randomUUID();
  return new Promise((resolve,reject)=>{
   const finish=(answer,error)=>{
    if(this.pending?.id!==id)return;
    this.pending=null;
    signal?.removeEventListener('abort',abort);
    onEvent('user-question-resolved',{id,status:error?'stopped':'answered'});
    if(error)reject(error);else resolve({answer});
   };
   const abort=()=>finish(null,new Error('Task stopped.'));
   this.pending={id,finish,choices:optionsOnly?Object.freeze(choices):null};
   signal?.addEventListener('abort',abort,{once:true});
   onEvent('user-question',{id,question:question.trim(),options:[...choices],...(optionsOnly?{optionsOnly:true}:{})});
   if(signal?.aborted)abort();
  });
 }
 answer(id,text,index){
  if(!this.pending||this.pending.id!==id)throw new Error('This question is no longer waiting for an answer.');
  const {choices,finish}=this.pending;
  if(choices){
   if(!Number.isInteger(index)||index<0||index>=choices.length||text!==choices[index])
    throw new Error('Choose a button on the open question card.');
   return finish(choices[index],null);
  }
  if(typeof text!=='string'||!text.trim()||text.length>100000)throw new Error('Enter an answer under 100,000 characters.');
  finish(text.trim(),null);
 }
}
module.exports={QuestionGate};
