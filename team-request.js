'use strict';

// The same grammar drives the composer and the main-process input check.
// Only a user's original request can start a team, never model output,
// a previous conversation, text from a page or a pasted attachment.
(function(){
 const key=s=>s.replace(/\s+/g,' ').trim().toLowerCase();
 function parse(text){
  if(typeof text!=='string'||!/^\/team(?:\s|$)/i.test(text))return null;
  const [header,...lines]=text.replace(/\r\n?/g,'\n').split('\n');
  const mode=header.trim().toLowerCase().match(/^\/team (specialists|research)$/)?.[1];
  if(!mode)throw Error('Choose Team to assign two or three specialists or researchers.');
  const breakAt=lines.findIndex(line=>!line.trim());
  const rows=(breakAt===-1?lines:lines.slice(0,breakAt)).map(line=>line.trim());
  const context=breakAt===-1?'':lines.slice(breakAt+1).join('\n').trim();
  if(rows.length<2||rows.length>3)throw Error('Enter two or three assignments, one per line.');
  if(context.length>10000)throw Error('Shorten the shared brief to 10,000 characters or fewer.');
  const assignments=rows.map((line,i)=>{
   const bar=mode==='research'?-1:line.indexOf('|');
   const role=bar<0?'Specialist '+(i+1):line.slice(0,bar).trim();
   const task=line.slice(bar+1).trim();
   if(!role||role.length>80||role.includes(':'))throw Error('Use short role names without colons.');
   if(!task||task.length>(mode==='research'?1500:1800))throw Error('Give each team member a short, complete assignment.');
   return {role,task};
  });
  if(new Set(assignments.map(a=>key(a.role))).size!==rows.length)throw Error('Choose a different name for each role.');
  if(new Set(assignments.map(a=>key(a.task))).size!==rows.length)throw Error('Give each team member a different assignment.');
  if(mode==='research'){
   if(context)throw Error('Include the subject in each research question. Researchers receive only their own question.');
   return {action:'research_team',tasks:assignments.map(a=>a.task)};
  }
  return {action:'spawn_specialists',assignments,context:context||'Work independently on your assignment. Aster will combine the reports.'};
 }
 function format(mode,rows,brief){
  const lines=rows.map(({role,task},i)=>{
   if(mode!=='research'&&role.includes('|'))throw Error('Remove the vertical bar from the role name.');
   return mode==='research'?task.trim():(role.trim()||'Specialist '+(i+1))+' | '+task.trim();
  });
  const text=['/team '+mode,...lines].join('\n')+(brief.trim()?'\n\n'+brief.trim():'');
  parse(text);
  return text;
 }
 if(typeof module==='object'&&module.exports)module.exports={parse,format};
 else window.asterTeamRequest={parse,format};
})();
