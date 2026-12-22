'use strict';
// Manual, synthetic, first-decision evaluation. Never executed by the app.
// No profile, file, history or tools are accessed. No proposed call is run.
const {fieldGuide,tools:desktop}=require('../aster-tools');
const {selectKernelTools}=require('../unit-kernel-tools');
const {formatPythonCapabilities}=require('../coding-sandbox');
const questions=[
 'hey where are the rss feeds?',
 'Where in your interface do I manage the publishers I follow?',
 'Takip ettigim yayinlari nereden yonetebilirim?',
 'any exciting news today?',
 'Show dated headlines from my subscriptions since I woke up today.',
 'Can you check whether the button for copying a complete session is available?',
 'Find the passage about marine power in my saved reference books and cite it.',
 'Search the archived part of our chat for the old handoff number.',
 'List the files in this chat workspace.',
 'What do you have on file about my hobbies?',
 'List all of the sources we have collected as evidence in this project.',
 'Write a short greeting for a neighbor. No tools please.'
];
const tools=[...selectKernelTools(),...desktop];
async function run(request=fetch){
 const root='http://127.0.0.1:8081/v1/';
 const get=async(path,body)=>{
  const response=await request(root+path,{redirect:'error',signal:AbortSignal.timeout(body?90000:3500),
    ...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
  if(!response.ok)throw Error('HTTP '+response.status);
  return response.json();
 };
 const list=await get('models');
 const model=list.data?.[0]?.id;
 if(typeof model!=='string'||!model)throw Error('No model listed');
 const system=fieldGuide(false,formatPythonCapabilities());
 const results=[];
 for(const question of questions){
  const t=Date.now();
  const reply=await get('chat/completions',{model,stream:false,tool_choice:'auto',tools,max_tokens:2048,
   messages:[{role:'system',content:system},{role:'user',content:question}]});
  const choice=reply.choices?.[0],msg=choice?.message;
  if(!msg)throw Error('No chat response');
  const calls=(msg.tool_calls||[]).map(({function:f})=>{
   const schema=tools.find(x=>x.function.name===f?.name)?.function;
   let args;
   try{args=typeof f.arguments==='string'?JSON.parse(f.arguments):f.arguments;}catch{}
   const allowed=schema?.parameters.properties.action?.enum;
   return {tool:schema?.name||'unrecognized',action:allowed?.includes(args?.action)?args.action:allowed?'unrecognized':null};
  });
  results.push({question,ms:Date.now()-t,stop:choice.finish_reason,calls,hasText:!!msg.content?.trim()});
 }
 return {model,results};
}
module.exports={run};
if(require.main===module)run().then(out=>console.log(JSON.stringify(out,null,2))).catch(e=>{
 console.error('Live check incomplete. '+(e.cause?.code||e.message));process.exitCode=1;
});
