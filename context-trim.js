// Keep the two most recent web observations intact for comparison. Older full results are archived before
// their in-context copies are shortened, and can be searched by the agent.
const WEB=new Set(['search_web','search_site','read_page','read_article','click_link','open_site','go_back']);
const {conversationSize}=require('./compaction');
function planWebTrim(messages,{minSize=0}={}){
 if(conversationSize(messages)<minSize)return [];
 const calls=new Map();for(const m of messages)for(const c of m.tool_calls||[])if(WEB.has(c.function?.name))calls.set(c.id,c.function.name);
 const web=messages.map((m,i)=>({m,i,name:calls.get(m.tool_call_id)})).filter(x=>x.m.role==='tool'&&x.name);
 return web.slice(0,-2).filter(x=>typeof x.m.content==='string'&&x.m.content.length>3500&&!x.m.content.startsWith('[Archived earlier page result]')).map(x=>({index:x.i,message:{...x.m},name:x.name}));
}
function applyWebTrim(messages,plan){for(const item of plan){const m=messages[item.index];if(m!==undefined&&m.content===item.message.content)m.content=`[Archived earlier page result] ${item.name}. Full text is stored in this chat's local archive; use search_archived_history and read_archived_history when exact details are needed.\n${item.message.content.slice(0,1000)}`;}}
module.exports={planWebTrim,applyWebTrim};
