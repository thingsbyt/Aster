'use strict';

// The coordinator waits while the team works. Let the local server allocate
// free slots for a group, including the idle coordinator slot. A server that
// does not advertise capacity handles its own queue.
async function scheduleTeam(items,slots,run){
 const width=Number.isInteger(slots)&&slots>0?Math.min(slots,items.length):items.length;
 const results=new Array(items.length);
 let next=0;
 async function consume(){
  while(next<items.length){
   const index=next++;
   results[index]=await run(items[index],index);
  }
 }
 await Promise.all(Array.from({length:width},consume));
 return results;
}
module.exports={scheduleTeam};
