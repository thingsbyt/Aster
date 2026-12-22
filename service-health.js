'use strict';
// Session only. No prompts, arguments, responses or credentials.
// Recovery is demand driven. Nothing here dispatches a retry or changes permissions.
class ServiceHealth {
 constructor(signal,clock=Date.now,supervise=null){this.supervise=supervise;this.states=new Map();this.signal=signal;this.now=clock;}
 notify(code,s){
   this.signal(code);
   try{return this.supervise?.(code,s.ticket)===true;}catch{return false;}
 }
 begin(id){
   let s=this.states.get(id);
   if(!s){s={ticket:{},failures:0,until:0,probing:false,samples:0,mean:0,epoch:0};this.states.set(id,s);}
   const start=this.now();
   if(s.until>start||s.probing){
     this.notify('held',s);throw Error('This service is cooling down. Do not repeat the request. Try again later.');
   }
   if(s.until){s.probing=true;this.notify('probe',s);}
   const at=s.epoch;
   let done=false;
   return (outcome)=>{
     if(done)return;done=true;
     if(at!==s.epoch||s!==this.states.get(id))return;
     const elapsed=Math.max(0,this.now()-start);
     if(outcome==='ok'){
       if(s.probing||s.failures)this.notify('recovered',s);
       s.mean=s.samples?0.8*s.mean+0.2*elapsed:elapsed;
       s.samples++;s.failures=0;s.until=0;s.probing=false;
     }else if(outcome==='timeout'){
       s.probing=false;s.failures++;
       if(s.failures>=2){
         const base=Math.max(15000,Math.min(45000,Math.ceil(s.mean*3)));
         s.until=this.now()+Math.min(120000,base*(2**Math.min(3,s.failures-2)));
         s.epoch++;
         // One extra 15s after repeated failed probes, within the original ceiling.
         if(this.notify('cooling',s))s.until=Math.min(this.now()+120000,s.until+15000);
       }else this.notify('slow',s);
     }else if(s.probing){s.probing=false;s.until=this.now()+15000;s.epoch++;}
   };
 }
 clear(id){this.states.delete(id);}
}
module.exports={ServiceHealth};
