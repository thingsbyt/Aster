'use strict';
const {privateMatch}=require('./generated-privacy');
const withheld='An earlier observation was withheld. Never infer permission, success or a need to repeat input from missing context. Check the current public state first.';
// Work on detached model context only. The transcript, evidence, current input,
// attachments, policy and permission state are outside this repair path.
function restore(rows,guard,notify){
 const copy=structuredClone(rows);
 if(!guard||!privateMatch(guard,copy,'probe'))return copy;
 // A single previously accepted result may no longer pass, for example
 // after the credential vault changes. Preserve call ids and sequence.
 let changed=0;
 for(const row of copy){
  if(row?.role!=='tool'||!privateMatch(guard,row,'probe'))continue;
  row.content=withheld;changed++;
 }
 if(!changed||privateMatch(guard,copy,'probe')){
  // Never split an invocation from its response or selectively edit user
  // directions. Omit entire affected historical turns from model context.
  const safe=[],turns=[];
  for(const msg of copy){
   if(!turns.length||msg?.role==='user')turns.push([]);
   turns.at(-1).push(msg);
  }
  for(const turn of turns){
   if(!privateMatch(guard,turn,'probe'))safe.push(...turn);
   else {safe.push({role:'assistant',content:withheld});changed++;}
  }
  if(!changed)guard(copy,'history');
  guard(safe,'history');
  notify('Defender kept an earlier private turn out of model context. Check the visible transcript before resuming an action.');
  return safe;
 }
 guard(copy,'history');
 notify('A private tool result was left out of the model context. Other messages are available.');
 return copy;
}
// The current user message is immutable. Discard only optional host-supplied
// context when that context would poison this or later requests.
function context(original,augmented,guard,notify){
 if(!guard)return augmented;
 const message=content=>({role:'user',content});
 guard(message(original),'history');
 if(original===augmented||!privateMatch(guard,message(augmented),'probe'))return augmented;
 notify('Defender omitted a private page or project note. Your message is unchanged.');
 return original;
}
module.exports={restore,context};
