'use strict';
// Outbound display and inbound trust have different destinations.
// The only raw copy sent by this helper goes to the owning desktop chat.
// The opaque receipt carries no authority and cannot retrieve any content.
const {randomUUID}=require('node:crypto');
function localReply(chatId,current,emit){
 return text=>{
  if(!chatId||typeof text!=='string'||!text.trim()||current()!==chatId)return null;
  const key=randomUUID();
  const receipt='Reply shown only on this device for this session. Ref '+key;
  emit('local-model-reply',{chatId,receipt,text});
  return receipt;
 };
}
module.exports={localReply};
